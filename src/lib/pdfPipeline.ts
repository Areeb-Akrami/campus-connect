import crypto from 'crypto';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { PDFDocument } from 'pdf-lib';
import { readOcrSubset, loadPdfJsLazy, extractPdfPagesFromBufferViaPython } from './pdfRuntime.ts';
import {
  hasPdfMagicBytes,
  INVALID_PDF_FORMAT_MESSAGE,
  validatePdfFileMeta,
} from './pdfValidation.ts';
import { inspectPdfPageGraphics } from './diagramExtractor.ts';
import { classifyPdfPageType } from './pageClassifier.ts';
import type { TextbookPage, TextbookPageType, TextbookPassage } from '../types/campus.ts';

export type PdfErrorCode =
  | 'INVALID_FORMAT'
  | 'EMPTY_PDF'
  | 'PASSWORD_PROTECTED'
  | 'CORRUPTED_PDF'
  | 'UNSUPPORTED_PDF';

export class PdfPipelineError extends Error {
  code: PdfErrorCode;
  statusCode: number;

  constructor(code: PdfErrorCode, message: string, statusCode = 400) {
    super(message);
    this.name = 'PdfPipelineError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function computeSha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  height: number;
  hasEOL?: boolean;
}

/**
 * Reconstructs natural reading lines and paragraphs from pdfjs text items
 * while preserving original vertical gaps and heading structure.
 */
function reconstructPageText(items: unknown[]): string {
  const positioned: PositionedTextItem[] = [];

  for (const raw of items) {
    if (!raw || typeof raw !== 'object' || !('str' in raw)) continue;
    const item = raw as {
      str?: string;
      transform?: number[];
      height?: number;
      hasEOL?: boolean;
    };
    const str = item.str ?? '';
    if (!str) continue;
    const transform = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
    positioned.push({
      str,
      x: Number(transform[4]) || 0,
      y: Number(transform[5]) || 0,
      height: Math.abs(Number(item.height) || Number(transform[3]) || 10),
      hasEOL: Boolean(item.hasEOL),
    });
  }

  if (positioned.length === 0) return '';

  // Group items that share roughly the same Y baseline (within 3pt tolerance)
  const lines: Array<{ y: number; height: number; items: PositionedTextItem[] }> = [];
  for (const item of positioned) {
    const existing = lines.find((line) => Math.abs(line.y - item.y) <= 3);
    if (existing) {
      existing.items.push(item);
      existing.height = Math.max(existing.height, item.height);
    } else {
      lines.push({ y: item.y, height: item.height, items: [item] });
    }
  }

  // Sort top-to-bottom (higher Y first in PDF coordinate space)
  lines.sort((a, b) => b.y - a.y);

  const paragraphs: string[] = [];
  let currentParagraph: string[] = [];
  let prevY: number | null = null;
  let prevHeight = 12;

  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    const lineText = line.items
      .map((it) => it.str)
      .join(' ')
      .replace(/\s{2,}/g, ' ')
      .trim();

    if (!lineText) continue;

    if (prevY !== null) {
      const gap = prevY - line.y;
      if (gap > Math.max(18, prevHeight * 1.65) && currentParagraph.length > 0) {
        paragraphs.push(currentParagraph.join('\n'));
        currentParagraph = [];
      }
    }

    currentParagraph.push(lineText);
    prevY = line.y;
    prevHeight = line.height || 12;
  }

  if (currentParagraph.length > 0) {
    paragraphs.push(currentParagraph.join('\n'));
  }

  return paragraphs.join('\n\n').trim();
}

/**
 * Detects a printed page number from a standalone running header or footer line,
 * or falls back to applying the configured front-matter offset.
 */
export function detectPrintedPage(
  pdfPage: number,
  rawText: string,
  printedPageOffset: number
): { printedPage: number | null; printedLabel: string | null } {
  if (printedPageOffset > 0) {
    if (pdfPage <= printedPageOffset) {
      return { printedPage: null, printedLabel: null };
    }
    const num = pdfPage - printedPageOffset;
    return { printedPage: num, printedLabel: String(num) };
  }

  const lines = rawText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const candidates = [lines[0], lines[1], lines[lines.length - 1]].filter(Boolean);
  for (const candidate of candidates) {
    const standalone = candidate.match(/^(?:page\s*)?(\d{1,4})$/i);
    if (standalone) {
      const parsed = Number(standalone[1]);
      if (parsed > 0 && parsed < 5000) {
        return { printedPage: parsed, printedLabel: String(parsed) };
      }
    }
    const headerTail = candidate.match(/^(?:chapter\s+\d+\b.+|part\s+[ivx]+\b.+)\s+(\d{1,4})$/i);
    if (headerTail) {
      const parsed = Number(headerTail[1]);
      if (parsed > 0 && parsed < 5000) {
        return { printedPage: parsed, printedLabel: String(parsed) };
      }
    }
    const headerHead = candidate.match(/^(\d{1,4})\s+(?:part\s+[ivx]+\b|chapter\s+\d+\b)/i);
    if (headerHead) {
      const parsed = Number(headerHead[1]);
      if (parsed > 0 && parsed < 5000) {
        return { printedPage: parsed, printedLabel: String(parsed) };
      }
    }
  }

  return { printedPage: pdfPage, printedLabel: String(pdfPage) };
}

export function buildPassagesFromText(pdfPage: number, text: string): {
  chapter: string | null;
  section: string;
  passages: TextbookPassage[];
} {
  const blocks = text
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length === 0) {
    return {
      chapter: null,
      section: `Page ${pdfPage}`,
      passages: [
        {
          id: `pdf-p${pdfPage}-1`,
          heading: `Page ${pdfPage}`,
          contentType: 'prose',
          text: 'Blank or divider page preserved to maintain exact PDF page numbering.',
        },
      ],
    };
  }

  let detectedChapter: string | null = null;
  for (const block of blocks.slice(0, 3)) {
    const firstLine = block.split('\n')[0].trim();
    if (/^chapter\s+\d+/i.test(firstLine) || /^unit\s+\d+/i.test(firstLine)) {
      detectedChapter = firstLine.slice(0, 96);
      break;
    }
  }

  const firstHeadingCandidate = blocks[0].split('\n')[0].trim();
  const section =
    firstHeadingCandidate.length <= 90
      ? firstHeadingCandidate
      : `${firstHeadingCandidate.slice(0, 84)}...`;

  const passages: TextbookPassage[] = [];
  let seq = 1;

  for (let i = 0; i < blocks.length; i++) {
    let block = blocks[i];
    // If a short standalone single-line heading precedes a body block, attach them cleanly
    if (
      !block.includes('\n') &&
      block.length <= 86 &&
      i + 1 < blocks.length &&
      blocks[i + 1].length > 20
    ) {
      block = `${block}\n${blocks[i + 1]}`;
      i++;
    }

    // Split oversized paragraphs (~1200 chars) into page-bound chunks so citations stay crisp
    const pieces =
      block.length > 1200 ? block.match(/.{1,1100}(?:\s|$)/gs) || [block] : [block];

    for (const piece of pieces) {
      const trimmed = piece.trim();
      if (!trimmed) continue;
      const lines = trimmed.split('\n');
      const hasInlineHeading = lines.length > 1 && lines[0].length <= 86;
      const heading = hasInlineHeading
        ? lines[0].trim()
        : i === 0 && seq === 1
          ? section
          : undefined;
      const body = hasInlineHeading ? lines.slice(1).join(' ').trim() : trimmed;
      const isEquation =
        body.length < 220 &&
        /[=≤≥<>±∑∫√]/.test(body) &&
        !/[.!?]\s+[A-Z]/.test(body);
      const isDefinition = /^(definition|theorem|lemma|corollary|invariant)\b/i.test(
        heading || body
      );

      passages.push({
        id: `pdf-p${pdfPage}-${seq++}`,
        heading,
        contentType: isEquation ? 'equation' : isDefinition ? 'definition' : 'prose',
        text: body || trimmed,
      });
    }
  }

  return { chapter: detectedChapter, section, passages };
}

async function extractSinglePagePdfBase64(
  buffer: Buffer,
  pdfPageNumber: number,
  cachedSrcDoc?: PDFDocument
): Promise<string> {
  const srcDoc = cachedSrcDoc ?? (await PDFDocument.load(buffer, { ignoreEncryption: false }));
  const singlePageDoc = await PDFDocument.create();
  const [copiedPage] = await singlePageDoc.copyPages(srcDoc, [pdfPageNumber - 1]);
  singlePageDoc.addPage(copiedPage);
  const bytes = await singlePageDoc.save();
  return Buffer.from(bytes).toString('base64');
}

async function runGeminiOcrOnPage(
  ai: GoogleGenAI,
  singlePageBase64: string,
  pdfPageNumber: number,
  preferredModel = 'gemini-4-hydrogen'
): Promise<{ ok: boolean; text?: string; isBlank?: boolean; error?: string }> {
  const attempts: Array<{ model: string; thinking?: ThinkingLevel }> = [
    {
      model: preferredModel,
      thinking: preferredModel.startsWith('gemini-4-') ? ThinkingLevel.LOW : undefined,
    },
    { model: 'gemini-3.1-flash-lite' },
  ];

  const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> =>
    Promise.race([
      promise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`OCR request timed out after ${ms}ms`)), ms)
      ),
    ]);

  let lastError = 'OCR service unavailable';

  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: attempt.model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: 'application/pdf',
                  data: singlePageBase64,
                },
              },
              {
                text: `Perform strict verbatim OCR transcription of PDF page ${pdfPageNumber}. Return only the visible headings, paragraphs, formulas, and table text in reading order separated by blank lines. Do not invent or extrapolate content. If the page is genuinely blank with no readable text or diagram labels, respond with exactly: [BLANK_PAGE]`,
              },
            ],
          },
          config: attempt.thinking
            ? { thinkingConfig: { thinkingLevel: attempt.thinking } }
            : undefined,
        }),
        9000
      );

      const raw = (response.text || '').trim();
      if (!raw) continue;
      if (raw === '[BLANK_PAGE]') {
        return { ok: true, isBlank: true, text: '' };
      }
      return { ok: true, text: raw };
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
      if (i < attempts.length - 1) {
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }

  return { ok: false, error: lastError };
}

export interface PdfExtractionOptions {
  fileName: string;
  mimeType?: string;
  title: string;
  printedPageOffset?: number;
  geminiClient: GoogleGenAI | null;
  model?: string;
  /** Optional subset of 1-indexed PDF pages to re-process during OCR retry */
  targetPages?: number[];
  /** Cap inline OCR attempts per request to avoid HTTP timeouts on huge scanned books */
  onPage?: (page:number,total:number)=>void;
  maxInlineOcrPages?: number;
}

export interface PdfExtractionResult {
  totalPages: number;
  processedPages: number;
  ocrPages: number;
  failedPages: number[];
  pages: TextbookPage[];
  diagramCandidatePages: number[];
  sha256: string;
  ocrNotice?: string;
}

/**
 * Validates and extracts a real PDF buffer page-by-page using pdfjs-dist,
 * preserving exact PDF page numbers and running Gemini OCR fallback on
 * scanned or low-text pages.
 */
export async function extractPdfPagesWithOcr(
  buffer: Buffer,
  options: PdfExtractionOptions
): Promise<PdfExtractionResult> {
  const metaCheck = validatePdfFileMeta({
    fileName: options.fileName,
    mimeType: options.mimeType,
    size: buffer.length,
  });
  if (!metaCheck.valid) {
    throw new PdfPipelineError(
      metaCheck.error === INVALID_PDF_FORMAT_MESSAGE ? 'INVALID_FORMAT' : 'EMPTY_PDF',
      metaCheck.error || INVALID_PDF_FORMAT_MESSAGE,
      400
    );
  }

  if (!hasPdfMagicBytes(buffer)) {
    throw new PdfPipelineError('INVALID_FORMAT', INVALID_PDF_FORMAT_MESSAGE, 400);
  }

  const sha256 = computeSha256Hex(buffer);

  // Try fast, low-memory PyMuPDF subprocess first (avoids ~183 MB permanent pdfjs-dist RSS bloat in Node)
  let pyPages: Array<{ pdfPage: number; text: string; imageCount: number; vectorPathCount: number }> | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let pdfDoc: any = null;
  let totalPages = 0;

  try {
    const pyOut = await extractPdfPagesFromBufferViaPython(buffer, 2000, true);
    totalPages = pyOut.totalPages;
    pyPages = pyOut.pages;
  } catch (pyErr: unknown) {
    if (pyErr instanceof Error && pyErr.message === 'PASSWORD_PROTECTED') {
      throw new PdfPipelineError(
        'PASSWORD_PROTECTED',
        'This PDF is password-protected. Please remove the password protection and upload an unlocked PDF.',
        422
      );
    }
    // Fall back to lazy-loaded pdfjs-dist only if PyMuPDF runtime is unavailable
    try {
      const pdfjsLib = await loadPdfJsLazy();
      const loadingTask = pdfjsLib.getDocument({
        data: new Uint8Array(buffer),
        useSystemFonts: true,
        disableFontFace: true,
        verbosity: 0,
      });
      pdfDoc = await loadingTask.promise;
      totalPages = Number(pdfDoc.numPages || 0);
    } catch (err: unknown) {
      const errName = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
      const errMsg = err instanceof Error ? err.message : String(err);

      if (errName === 'PasswordException' || /password|encrypted/i.test(errMsg)) {
        throw new PdfPipelineError(
          'PASSWORD_PROTECTED',
          'This PDF is password-protected. Please remove the password protection and upload an unlocked PDF.',
          422
        );
      }
      if (
        errName === 'InvalidPDFException' ||
        errName === 'FormatError' ||
        errName === 'MissingPDFException' ||
        /invalid pdf|corrupt|xref|unexpected end|stream must have data/i.test(errMsg)
      ) {
        throw new PdfPipelineError(
          'CORRUPTED_PDF',
          'This PDF appears corrupted or unreadable. Please re-export the PDF and try again.',
          422
        );
      }
      throw new PdfPipelineError(
        'UNSUPPORTED_PDF',
        `Unable to parse this PDF document (${errMsg.slice(0, 120)}).`,
        422
      );
    }
  }

  if (totalPages <= 0) {
    throw new PdfPipelineError(
      'EMPTY_PDF',
      'This PDF contains zero pages and cannot be indexed.',
      422
    );
  }

  const printedOffset = Math.max(0, Number(options.printedPageOffset) || 0);
  const pageNumbersToExtract =
    options.targetPages && options.targetPages.length > 0
      ? options.targetPages.filter((n) => n >= 1 && n <= totalPages)
      : Array.from({ length: totalPages }, (_, idx) => idx + 1);

  const maxInlineOcr = options.maxInlineOcrPages ?? (totalPages > 50 ? 4 : 6);
  let ocrAttempts = 0;
  let ocrPages = 0;
  let processedPages = 0;
  const failedPages: number[] = [];
  const captionedDiagramPages: number[] = [];
  const generalDiagramPages: number[] = [];
  const pages: TextbookPage[] = [];
  let runningChapter = `Chapter 1: ${options.title}`;
  let ocrNotice: string | undefined;
  let cachedPdfLibDoc: PDFDocument | null = null;

  try {
    for (const pdfPageNum of pageNumbersToExtract) {
      options.onPage?.(pdfPageNum,totalPages);
      let extractedText = '';
      let hasDiagramSignal = false;
      let hasExplicitCaption = false;
      let hasEmbeddedImage = false;
      let pageType: TextbookPageType = 'content';
      const pyItem = pyPages ? pyPages.find((it) => it.pdfPage === pdfPageNum) : undefined;
      if (pyItem) {
        extractedText = pyItem.text.trim();
        const pageClass = classifyPdfPageType({
          pdfPage: pdfPageNum,
          totalPages,
          text: extractedText,
        });
        pageType = pageClass.pageType;
        hasEmbeddedImage = pyItem.imageCount > 0;
        const captionHit = /(?:^|\n)\s*(?:Figure|Fig\.?)\s*\d+(?:\.\d+)*\b/i.test(extractedText);
        hasExplicitCaption = !pageClass.isNonContent && captionHit;
        hasDiagramSignal =
          !pageClass.isNonContent &&
          (captionHit || pyItem.imageCount > 0 || pyItem.vectorPathCount >= 18);
      } else {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let page: any = null;
        try {
          page = await pdfDoc.getPage(pdfPageNum);
          const textContent = await page.getTextContent();
          extractedText = reconstructPageText(textContent.items || []);
          const graphicSignals = await inspectPdfPageGraphics(
            page,
            pdfPageNum,
            extractedText,
            totalPages
          );
          hasEmbeddedImage = graphicSignals.imageCount > 0;
          hasDiagramSignal = graphicSignals.hasDiagramSignal;
          hasExplicitCaption = graphicSignals.captionLines.length > 0;
        } finally {
          if (page && typeof page.cleanup === 'function') {
            page.cleanup();
          }
        }
      }
      let ocrApplied = false;

      // Scanned / image-only page detection: trigger OCR fallback when native text layer is sparse
      if (extractedText.replace(/\s+/g, '').length < 20) {
        if (options.geminiClient && ocrAttempts < maxInlineOcr) {
          ocrAttempts++;
          try {
            if (!cachedPdfLibDoc) {
              cachedPdfLibDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
            }
            const singlePageB64 = await extractSinglePagePdfBase64(
              buffer,
              pdfPageNum,
              cachedPdfLibDoc
            );
            const ocrResult = await runGeminiOcrOnPage(
              options.geminiClient,
              singlePageB64,
              pdfPageNum,
              options.model || 'gemini-4-hydrogen'
            );
            if (ocrResult.ok) {
              ocrApplied = true;
              ocrPages++;
              extractedText = ocrResult.isBlank
                ? ''
                : (ocrResult.text || '').trim();
            } else {
              failedPages.push(pdfPageNum);
              ocrNotice =
                ocrResult.error ||
                'OCR fallback deferred for scanned pages; use Retry Failed Pages to re-process.';
            }
          } catch (ocrErr: unknown) {
            failedPages.push(pdfPageNum);
            ocrNotice =
              ocrErr instanceof Error
                ? ocrErr.message
                : 'Scanned page OCR failed; use Retry Failed Pages.';
          }
        } else {
          failedPages.push(pdfPageNum);
          ocrNotice = options.geminiClient
            ? `Additional scanned pages queued for background OCR (processed first ${maxInlineOcr} scanned pages inline).`
            : 'Scanned page detected with no extractable text layer. Add a Gemini API key or retry OCR when available.';
        }
      }

      const isFailed = failedPages.includes(pdfPageNum);
      if (!isFailed) {
        processedPages++;
      }

      // Classify page type AFTER OCR runs so scanned pages aren't permanently stuck as 'blank'
      if (isFailed) {
        pageType = 'content';
      } else {
        const postClass = classifyPdfPageType({
          pdfPage: pdfPageNum,
          totalPages,
          text: extractedText,
        });
        pageType = postClass.pageType;
        if (!postClass.isNonContent && (hasDiagramSignal || hasEmbeddedImage || /\b(?:figure|fig\.?|diagram)\b/i.test(extractedText))) {
          if (hasExplicitCaption || /^(?:figure|fig\.?)\s*\d+/im.test(extractedText)) {
            captionedDiagramPages.push(pdfPageNum);
          } else {
            generalDiagramPages.push(pdfPageNum);
          }
        }
      }

      const printed = detectPrintedPage(pdfPageNum, extractedText, printedOffset);
      const structured = isFailed
        ? {
            chapter: null,
            section: `Scanned Page ${pdfPageNum} (OCR Pending)`,
            passages: [
              {
                id: `pdf-p${pdfPageNum}-ocr-pending`,
                heading: `PDF Page ${pdfPageNum} · Awaiting OCR Retry`,
                contentType: 'prose' as const,
                text: 'No embedded text layer was found on this scanned PDF page. Click "Retry Failed Pages" in the Teacher Portal to run OCR extraction.',
              },
            ],
          }
        : buildPassagesFromText(pdfPageNum, extractedText);

      if (structured.chapter) {
        runningChapter = structured.chapter;
      }

      pages.push({
        pdfPage: pdfPageNum,
        printedPage: printed.printedPage,
        printedLabel: printed.printedLabel,
        chapter: structured.chapter || runningChapter,
        section: structured.section,
        pageType,
        ocrApplied,
        passages: structured.passages,
      });
    }
  } finally {
    if (pdfDoc && typeof pdfDoc.destroy === 'function') {
      await pdfDoc.destroy().catch(() => undefined);
    }
  }

  // Prioritize pages with explicit "Figure X.Y" captions ahead of general visual pages
  const diagramCandidatePages = [...captionedDiagramPages, ...generalDiagramPages];

  return {
    totalPages,
    processedPages,
    ocrPages,
    failedPages,
    pages,
    diagramCandidatePages,
    sha256,
    ocrNotice,
  };
}

export interface BatchOcrPageResult {
  pdfPage: number;
  page: TextbookPage;
  hasDiagram: boolean;
  ok: boolean;
}

/**
 * Fast multi-page batch OCR using Gemini Vision/PDF understanding.
 * Transcribes up to 8-12 scanned pages in a single API call so 100+ page scanned
 * notes/textbooks index cleanly in seconds instead of timing out 1 page at a time.
 */
export async function ocrScannedPageBatch(params: {
  ai: GoogleGenAI;
  pdfBuffer?: Buffer;
  pdfPath?: string;
  pdfPages: number[];
  totalPages: number;
  printedPageOffset?: number;
  srcDoc?: PDFDocument;
}): Promise<BatchOcrPageResult[]> {
  if (params.pdfPages.length === 0) return [];
  const mappedPages = params.pdfPages.filter(p => p >= 1 && p <= params.totalPages);
  if (!mappedPages.length) return [];
  let subBase64: string;
  if (params.pdfPath) {
    subBase64 = (await readOcrSubset(params.pdfPath, mappedPages)).toString('base64');
  } else {
    if (!params.pdfBuffer && !params.srcDoc) throw new Error('Missing OCR source');
    const srcDoc = params.srcDoc ?? await PDFDocument.load(params.pdfBuffer!);
    const subDoc = await PDFDocument.create();
    const pages = await subDoc.copyPages(srcDoc, mappedPages.map(page => page - 1));
    for (const page of pages) subDoc.addPage(page);
    subBase64 = Buffer.from(await subDoc.save()).toString('base64');
  }
  const prompt = `This attached PDF contains exactly ${mappedPages.length} pages in sequence (index 1 to ${mappedPages.length}).
For EACH page in order from 1 to ${mappedPages.length}, return a JSON object with:
- pageIndex: integer (1 to ${mappedPages.length})
- isBlank: boolean (true only if the page has zero readable text and zero diagrams)
- hasDiagram: boolean (true if the page contains any diagram, flowchart, architecture, graph, circuit, or figure)
- text: string (verbatim headings, bullet points, definitions, figure captions like "Figure 5: The Waterfall Model", and key body text in reading order)

Return ONLY a valid JSON array of ${mappedPages.length} objects.`;

  try {
    const resp = await Promise.race([
      params.ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: {
          parts: [
            { inlineData: { mimeType: 'application/pdf', data: subBase64 } },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
        },
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Batch OCR timed out')), 45000)
      ),
    ]);

    const raw = (resp.text || '').trim();
    const parsed = JSON.parse(raw) as Array<{
      pageIndex?: number;
      isBlank?: boolean;
      hasDiagram?: boolean;
      text?: string;
    }>;

    const byIndex = new Map<number, (typeof parsed)[number]>();
    if (Array.isArray(parsed)) {
      parsed.forEach((entry, idx) => {
        const key = Number(entry?.pageIndex) || idx + 1;
        byIndex.set(key, entry);
      });
    }

    const printedOffset = Math.max(0, Number(params.printedPageOffset) || 0);
    const results: BatchOcrPageResult[] = [];

    for (let i = 0; i < mappedPages.length; i++) {
      const pdfPageNum = mappedPages[i];
      const item = byIndex.get(i + 1);
      if (!item) continue;

      const text = item.isBlank ? '' : String(item.text || '').trim();
      const printed = detectPrintedPage(pdfPageNum, text, printedOffset);
      const structured = buildPassagesFromText(pdfPageNum, text);
      const cls = classifyPdfPageType({
        pdfPage: pdfPageNum,
        totalPages: params.totalPages,
        text,
      });

      results.push({
        pdfPage: pdfPageNum,
        hasDiagram: Boolean(item.hasDiagram) && !cls.isNonContent,
        ok: true,
        page: {
          pdfPage: pdfPageNum,
          printedPage: printed.printedPage,
          printedLabel: printed.printedLabel,
          chapter: structured.chapter || `PDF Page ${pdfPageNum}`,
          section: structured.section,
          pageType: cls.pageType,
          ocrApplied: true,
          passages: structured.passages,
        },
      });
    }
    return results;
  } catch (err) {
    console.warn('Batch OCR error:', err instanceof Error ? err.message : err);
    return [];
  }
}
