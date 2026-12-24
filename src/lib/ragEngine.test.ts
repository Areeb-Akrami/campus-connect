import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkDocumentPages,
  computeSimpleHash,
  getAdditionalTopicChunks,
  parseRagQuery,
  resolveActiveTopicFromPage,
  retrieveEvidence,
  verifyCitations,
} from './ragEngine';
import { shouldUseTextbookForTutor, tutorContext } from './conversationalHelper';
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

test('tutor navigation, figure/example/section parsing, and context handling work across turns', () => {
  const next = parseRagQuery('next page', { currentPdfPage: 15, totalPdfPages: 100 });
  assert.equal(next.intent, 'exact_pdf_page');
  assert.equal(next.requestedPdfPage, 16);
  assert.equal(next.isNavigationCommand, true);

  const prev = parseRagQuery('go back a page', { currentPdfPage: 15, totalPdfPages: 100 });
  assert.equal(prev.requestedPdfPage, 14);
  assert.equal(prev.isNavigationCommand, true);

  const fig = parseRagQuery('open Figure 11.11');
  assert.equal(fig.requestedFigureLabel, 'Figure 11.11');

  const ex = parseRagQuery('Explain Example 23.1');
  assert.equal(ex.requestedExampleLabel, 'Example 23.1');

  const sec = parseRagQuery('section 23.2.3');
  assert.equal(sec.requestedSectionNumber, '23.2.3');

  // Academic topic questions MUST search the textbook; greetings skip lookup
  const topicCtx = tutorContext([], 'Explain the waterfall model');
  assert.equal(shouldUseTextbookForTutor('Explain the waterfall model', topicCtx, true), true);
  assert.equal(shouldUseTextbookForTutor('Hi', tutorContext([], 'Hi'), true), false);

  // Follow-up after page jump resets older topic so "this topic" reads the newly opened page
  const afterJump = tutorContext(
    [
      { question: 'Explain network topologies', answer: 'Topologies are...', citedPages: [48, 49] },
      { question: 'open page 15', answer: 'Opened page 15.', citedPages: [15] },
    ],
    'Explain the main things from this topic'
  );
  assert.equal(afterJump.activeTopicQuery, null);
  assert.equal(afterJump.refersToCurrentPage, true);

  // Deepening follow-up carries active topic and cited pages
  const deeper = tutorContext(
    [{ question: 'Explain the waterfall model', answer: 'Plan-driven...', citedPages: [15, 16] }],
    'Give me an example and continue'
  );
  assert.equal(deeper.isDeepeningFollowUp, true);
  assert.deepEqual(deeper.previouslyCitedPages, [15, 16]);
  assert.ok(deeper.searchQuery.includes('waterfall'));
});

test('resolveActiveTopicFromPage strips figure labels and getAdditionalTopicChunks advances past synthetic PDF Page chapters', () => {
  const synthDoc = {
    id: 'synth-notes',
    title: 'Sample Notes',
    totalPdfPages: 3,
    pages: [
      {
        pdfPage: 1,
        printedPage: 1,
        printedLabel: '1',
        pageType: 'content' as const,
        chapter: 'PDF Page 1',
        section: 'Waterfall Model',
        passages: [
          {
            id: 'p1',
            heading: 'Figure 5: Waterfall Model',
            text: 'The waterfall model is a sequential plan-driven software process model.',
            contentType: 'prose' as const,
          },
        ],
      },
      {
        pdfPage: 2,
        printedPage: 2,
        printedLabel: '2',
        pageType: 'content' as const,
        chapter: 'PDF Page 2',
        section: 'Integration Testing',
        passages: [
          {
            id: 'p2',
            heading: 'Integration and system testing',
            text: 'Individual program units are integrated and tested as a complete system.',
            contentType: 'prose' as const,
          },
        ],
      },
      {
        pdfPage: 3,
        printedPage: 3,
        printedLabel: '3',
        pageType: 'content' as const,
        chapter: 'PDF Page 3',
        section: 'Incremental Development',
        passages: [
          {
            id: 'p3',
            heading: 'Incremental development',
            text: 'Incremental development interleaves specification, development, and validation.',
            contentType: 'prose' as const,
          },
        ],
      },
    ],
  };

  const topic = resolveActiveTopicFromPage(synthDoc, 1);
  assert.ok(topic.includes('waterfall'));
  assert.ok(!/\bfigure\b/i.test(topic));

  const existing = new Set(chunkDocumentPages(synthDoc.id, synthDoc.pages.slice(0, 2)).map((c) => c.chunkId));
  const extra = getAdditionalTopicChunks(synthDoc, [1, 2], existing, new Set([1, 2]), 2);
  assert.equal(extra.length, 1);
  assert.equal(extra[0].pdfPage, 3);
});
