import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkDocumentPages,
  computeSimpleHash,
  parseRagQuery,
  retrieveEvidence,
  verifyCitations,
} from './ragEngine';
import { SEED_DOCUMENTS } from '../data/seedData';

const dbmsBook = SEED_DOCUMENTS[0];

test('parseRagQuery distinguishes exact PDF page vs printed page vs chapter', () => {
  const pdfQ = parseRagQuery('Explain page 67');
  assert.equal(pdfQ.intent, 'exact_pdf_page');
  assert.equal(pdfQ.requestedPdfPage, 67);

  const printedQ = parseRagQuery('Explain the printed page numbered 53');
  assert.equal(printedQ.intent, 'exact_printed_page');
  assert.equal(printedQ.requestedPrintedPage, 53);

  const rangeQ = parseRagQuery('Generate exam questions from pages 66-69');
  assert.equal(rangeQ.intent, 'page_range');
  assert.deepEqual(rangeQ.requestedRange, [66, 69]);

  const chapterQ = parseRagQuery('Summarize chapter 4');
  assert.equal(chapterQ.intent, 'chapter');
  assert.equal(chapterQ.requestedChapter, 'Chapter 4');
});

test('retrieveEvidence returns exact PDF page 67 without drifting to another page', () => {
  const result = retrieveEvidence('Explain page 67', dbmsBook);
  assert.equal(result.resolution.pageNotFound, undefined);
  assert.ok(result.chunks.length > 0);
  for (const chunk of result.chunks) {
    assert.equal(chunk.pdfPage, 67);
    assert.equal(chunk.printedPage, 53);
  }
});

test('retrieveEvidence resolves printed page 54 to PDF page 68 (B+ Tree diagram)', () => {
  const result = retrieveEvidence('Explain printed page 54', dbmsBook);
  assert.ok(result.chunks.length > 0);
  assert.equal(result.chunks[0].pdfPage, 68);
  assert.equal(result.chunks[0].printedPage, 54);
});

test('retrieveEvidence never silently substitutes an unrelated page when requested page is missing', () => {
  const result = retrieveEvidence('Explain page 999', dbmsBook);
  assert.equal(result.resolution.pageNotFound, true);
  assert.equal(result.chunks.length, 0);
  assert.equal(result.citations.length, 0);
});

test('verifyCitations rejects fabricated citations not present in retrieved chunks', () => {
  const chunks = chunkDocumentPages(dbmsBook.id, dbmsBook.pages);
  const realChunk = chunks[0];
  const verified = verifyCitations(
    [
      {
        chunkId: realChunk.chunkId,
        documentId: dbmsBook.id,
        documentTitle: dbmsBook.title,
        pdfPage: realChunk.pdfPage,
        printedPage: realChunk.printedPage,
        printedLabel: realChunk.printedLabel,
        passageId: realChunk.passageId,
        heading: realChunk.heading,
        excerpt: 'Real excerpt',
        score: 1,
      },
      {
        chunkId: 'fabricated-chunk-999',
        documentId: dbmsBook.id,
        documentTitle: dbmsBook.title,
        pdfPage: 12,
        printedPage: 1,
        printedLabel: '1',
        passageId: 'fake',
        heading: 'Fake',
        excerpt: 'Hallucinated',
        score: 0.9,
      },
    ],
    [realChunk]
  );

  assert.equal(verified.length, 1);
  assert.equal(verified[0].chunkId, realChunk.chunkId);
});

test('computeSimpleHash is deterministic for duplicate detection', () => {
  assert.equal(computeSimpleHash('B+ Tree Index'), computeSimpleHash('B+ Tree Index'));
  assert.notEqual(computeSimpleHash('B+ Tree Index'), computeSimpleHash('Hash Index'));
});
