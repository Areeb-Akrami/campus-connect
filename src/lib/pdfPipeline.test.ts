import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  computeSha256Hex,
  extractPdfPagesWithOcr,
  PdfPipelineError,
} from './pdfPipeline.ts';
import {
  formatFileSize,
  hasPdfMagicBytes,
  INVALID_PDF_FORMAT_MESSAGE,
  validatePdfFileMeta,
} from './pdfValidation.ts';
import { retrieveEvidence } from './ragEngine.ts';
import type { AcademicDocument } from '../types/campus.ts';

async function createMultiPagePdfBuffer(pageTexts: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (const text of pageTexts) {
    const page = doc.addPage([612, 792]);
    if (text.trim()) {
      const lines = text.split('\n');
      let y = 740;
      for (const line of lines) {
        if (line.trim()) {
          page.drawText(line, { x: 50, y, size: 12, font });
        }
        y -= 18;
      }
    }
  }

  const bytes = await doc.save();
  return Buffer.from(bytes);
}

test('PDF validation rejects .txt, .md, and non-PDF MIME types with exact required error message', () => {
  const txtCheck = validatePdfFileMeta({
    fileName: 'lecture_notes.txt',
    mimeType: 'text/plain',
    size: 1024,
  });
  assert.equal(txtCheck.valid, false);
  assert.equal(txtCheck.error, INVALID_PDF_FORMAT_MESSAGE);

  const mdCheck = validatePdfFileMeta({
    fileName: 'chapter1.md',
    mimeType: 'text/markdown',
    size: 2048,
  });
  assert.equal(mdCheck.valid, false);
  assert.equal(mdCheck.error, INVALID_PDF_FORMAT_MESSAGE);

  const disguisedMime = validatePdfFileMeta({
    fileName: 'fake.pdf',
    mimeType: 'text/plain',
    size: 512,
  });
  assert.equal(disguisedMime.valid, false);
  assert.equal(disguisedMime.error, INVALID_PDF_FORMAT_MESSAGE);

  const validMeta = validatePdfFileMeta({
    fileName: 'Database_Internals.pdf',
    mimeType: 'application/pdf',
    size: 75 * 1024 * 1024, // 75 MB allowed under 100 MB limit
  });
  assert.equal(validMeta.valid, true);

  const oversizedMeta = validatePdfFileMeta({
    fileName: 'Huge_Textbook.pdf',
    mimeType: 'application/pdf',
    size: 101 * 1024 * 1024, // 101 MB exceeds 100 MB limit
  });
  assert.equal(oversizedMeta.valid, false);
  assert.equal(oversizedMeta.error, 'PDF exceeds the maximum allowed size of 100 MB.');
});

test('hasPdfMagicBytes rejects plain text renamed to .pdf', () => {
  const fakePdf = Buffer.from('# Chapter 1\nNot really a PDF file.', 'utf-8');
  assert.equal(hasPdfMagicBytes(fakePdf), false);

  const realHeader = Buffer.from('%PDF-1.7\n1 0 obj', 'utf-8');
  assert.equal(hasPdfMagicBytes(realHeader), true);
});

test('extractPdfPagesWithOcr extracts multi-page PDF preserving exact PDF page numbers and works with page-aware RAG', async () => {
  const pdfBuffer = await createMultiPagePdfBuffer([
    'Preface and Table of Contents\n\nThis textbook covers distributed storage engines and recovery protocols.',
    'Chapter 2: Write-Ahead Logging\n\nEvery page modification must append a redo and undo record to stable log storage before flushing dirty pages.',
    'Chapter 2: ARIES Recovery Algorithm\n\nARIES executes three sequential passes: Analysis, Redo, and Undo to restore consistency after crashes.',
  ]);

  const result = await extractPdfPagesWithOcr(pdfBuffer, {
    fileName: 'ARIES_Recovery_Textbook.pdf',
    mimeType: 'application/pdf',
    title: 'ARIES Recovery Textbook',
    printedPageOffset: 1,
    geminiClient: null,
  });

  assert.equal(result.totalPages, 3);
  assert.equal(result.processedPages, 3);
  assert.equal(result.failedPages.length, 0);
  assert.equal(result.sha256.length, 64);
  assert.equal(result.sha256, computeSha256Hex(pdfBuffer));

  // Verify exact 1-indexed PDF page structure and printed offset mapping
  assert.equal(result.pages[0].pdfPage, 1);
  assert.equal(result.pages[0].printedPage, null); // front matter
  assert.equal(result.pages[1].pdfPage, 2);
  assert.equal(result.pages[1].printedPage, 1);
  assert.equal(result.pages[2].pdfPage, 3);
  assert.equal(result.pages[2].printedPage, 2);

  // Verify page-aware RAG retrieval works immediately on the extracted pages
  const mockDoc: AcademicDocument = {
    id: 'doc-test-pdf',
    ownerId: 'fac-arjun',
    ownerName: 'Dr. Arjun Mehta',
    subjectId: 'sub-cs501',
    subjectCode: 'CS501',
    semesterNumber: 5,
    moduleName: 'Faculty PDF Upload',
    title: 'ARIES Recovery Textbook',
    author: 'Dr. Arjun Mehta',
    edition: 'PDF · 3 pages',
    category: 'textbook',
    fileType: 'pdf',
    originalFileName: 'ARIES_Recovery_Textbook.pdf',
    contentHash: result.sha256,
    fileSizeLabel: formatFileSize(pdfBuffer.length),
    totalPdfPages: result.totalPages,
    printedPageOffset: 1,
    sharedClassIds: ['cls-cse-5a'],
    allowDownload: true,
    version: 1,
    ingestionJob: {
      id: 'job-1',
      documentId: 'doc-test-pdf',
      status: 'ready',
      totalPages: result.totalPages,
      processedPages: result.processedPages,
      ocrPages: 0,
      failedPages: [],
      updatedAt: new Date().toISOString(),
    },
    pages: result.pages,
    createdAt: new Date().toISOString(),
  };

  const pdfPageQuery = retrieveEvidence('Explain page 3', mockDoc);
  assert.ok(pdfPageQuery.chunks.length > 0);
  assert.equal(pdfPageQuery.chunks[0].pdfPage, 3);
  assert.match(
    pdfPageQuery.chunks.map((c) => `${c.heading} ${c.text}`).join(' '),
    /ARIES executes three sequential passes/i
  );

  const printedPageQuery = retrieveEvidence('Explain printed page 1', mockDoc);
  assert.ok(printedPageQuery.chunks.length > 0);
  assert.equal(printedPageQuery.chunks[0].pdfPage, 2);
  assert.match(
    printedPageQuery.chunks.map((c) => `${c.heading} ${c.text}`).join(' '),
    /Write-Ahead Logging|stable log storage/i
  );
});

test('extractPdfPagesWithOcr detects scanned / blank-text PDF pages and queues them for OCR retry when OCR is unavailable', async () => {
  const scannedPdfBuffer = await createMultiPagePdfBuffer([
    'Chapter 1: Normal Text Layer\n\nThis first page contains embedded digital PDF text.',
    '', // Simulates a scanned image-only page with no extractable text layer
  ]);

  const result = await extractPdfPagesWithOcr(scannedPdfBuffer, {
    fileName: 'Scanned_Course_Pack.pdf',
    mimeType: 'application/pdf',
    title: 'Scanned Course Pack',
    printedPageOffset: 0,
    geminiClient: null,
  });

  assert.equal(result.totalPages, 2);
  assert.equal(result.processedPages, 1);
  assert.deepEqual(result.failedPages, [2]);
  assert.equal(result.pages.length, 2);
  assert.equal(result.pages[1].pdfPage, 2);
});

test('extractPdfPagesWithOcr rejects corrupted PDF with meaningful CORRUPTED_PDF error', async () => {
  const corruptedBuffer = Buffer.from('%PDF-1.7\n%corrupted binary payload without xref or trailer', 'utf-8');

  await assert.rejects(
    async () => {
      await extractPdfPagesWithOcr(corruptedBuffer, {
        fileName: 'corrupted.pdf',
        mimeType: 'application/pdf',
        title: 'Corrupted',
        geminiClient: null,
      });
    },
    (err: unknown) => {
      assert.ok(err instanceof PdfPipelineError);
      assert.equal(err.code, 'CORRUPTED_PDF');
      assert.match(err.message, /corrupted or unreadable/i);
      return true;
    }
  );
});

test('extractPdfPagesWithOcr rejects renamed .txt file disguised as .pdf', async () => {
  const fakePdf = Buffer.from('Plain text pretending to be a PDF', 'utf-8');

  await assert.rejects(
    async () => {
      await extractPdfPagesWithOcr(fakePdf, {
        fileName: 'disguised.pdf',
        mimeType: 'application/pdf',
        title: 'Disguised',
        geminiClient: null,
      });
    },
    (err: unknown) => {
      assert.ok(err instanceof PdfPipelineError);
      assert.equal(err.code, 'INVALID_FORMAT');
      assert.equal(err.message, INVALID_PDF_FORMAT_MESSAGE);
      return true;
    }
  );
});
