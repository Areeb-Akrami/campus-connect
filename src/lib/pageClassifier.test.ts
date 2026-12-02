import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyPdfPageType,
  collapseSpacedHeading,
  isExerciseOrQuizPage,
  isForbiddenFigureTypeOrCaption,
  normalizeTextbookText,
} from './pageClassifier.ts';
import {
  retrieveMatchingFigures,
  sanitizeDocumentFigures,
  validateStageAFigure,
} from './diagramExtractor.ts';
import type { AcademicDocument, ExtractedFigure } from '../types/campus.ts';

test('pageClassifier rejects Table of Contents, Brief Contents, Preface, Index, Cover, and Copyright pages', () => {
  assert.equal(collapseSpacedHeading('B R I E F   C O N T E N T S'), 'BRIEF CONTENTS');
  assert.equal(collapseSpacedHeading('P R E FAC E'), 'PREFACE');

  const briefContents = classifyPdfPageType({
    pdfPage: 8,
    totalPages: 1269,
    text: 'B R I E F   C O N T E N T S\nChapter 1 Introduction 1\nChapter 11 Data Link Control 299\nChapter 23 Introduction to Transport Layer 709',
  });
  assert.equal(briefContents.pageType, 'toc');
  assert.equal(briefContents.isNonContent, true);

  const detailedContents = classifyPdfPageType({
    pdfPage: 21,
    totalPages: 1269,
    text: 'xx CONTENTS\n23.2.1 Simple Protocol 705\n23.2.2 Stop-and-Wait Protocol 708\n23.2.3 Go-Back-N Protocol 713\n23.2.4 Selective-Repeat Protocol 721',
  });
  assert.equal(detailedContents.pageType, 'toc');
  assert.equal(detailedContents.isNonContent, true);

  const preface = classifyPdfPageType({
    pdfPage: 32,
    totalPages: 1269,
    text: 'PREFACE xxxi\nThis book introduces data communications and networking for undergraduate engineering students.',
  });
  assert.equal(preface.pageType, 'preface');
  assert.equal(preface.isNonContent, true);

  const indexPage = classifyPdfPageType({
    pdfPage: 1242,
    totalPages: 1269,
    text: 'INDEX 1203\nGo-Back-N ARQ, 713–720\nSelective-Repeat ARQ, 721–726\nStop-and-Wait, 301, 708',
  });
  assert.equal(indexPage.pageType, 'index');
  assert.equal(indexPage.isNonContent, true);

  const cover = classifyPdfPageType({
    pdfPage: 1,
    totalPages: 1269,
    text: 'Data Communications and Networking\nFifth Edition\nBehrouz A. Forouzan\nMcGraw-Hill',
  });
  assert.equal(cover.pageType, 'cover');
  assert.equal(cover.isNonContent, true);

  const contentPage = classifyPdfPageType({
    pdfPage: 755,
    totalPages: 1269,
    text: '716 PART V TRANSPORT LAYER\nFigure 23.26 Receive window for Go-Back-N\nIn the Go-Back-N protocol, the receive window is an abstract concept defining an imaginary box of size 1 with one single variable Rn.',
  });
  assert.equal(contentPage.pageType, 'content');
  assert.equal(contentPage.isNonContent, false);
});

test('normalizeTextbookText repairs split-hyphen italics from textbook PDFs and detects exercise pages', () => {
  assert.equal(normalizeTextbookText('Figure 23.26 Receive window for Go-Back- N'), 'Figure 23.26 Receive window for Go-Back-N');
  assert.equal(normalizeTextbookText('Selective- Repeat protocol and Stop-and- Wait'), 'Selective-Repeat protocol and Stop-and-Wait');
  assert.equal(
    isExerciseOrQuizPage('REVIEW QUESTIONS\nQ11-10 Referring to Figure 11.12...\nQ11-11 Explain...\nQ11-12 Compare...'),
    true
  );
  assert.equal(
    isExerciseOrQuizPage('Figure 23.29 shows an example of Go-Back-N where packet 1 is lost and retransmitted.'),
    false
  );
});

test('Stage A validator rejects book covers, logos, TOC crops, and whole-page fallback crops', () => {
  assert.equal(
    isForbiddenFigureTypeOrCaption('book_cover', 'Data Communications AND Networking').forbidden,
    true
  );
  assert.equal(
    isForbiddenFigureTypeOrCaption('logo', 'Mc Graw Hill Connect Learn Succeed').forbidden,
    true
  );
  assert.equal(
    isForbiddenFigureTypeOrCaption('textbook_diagram', 'xx CONTENTS — Textbook Figure (PDF p.21)').forbidden,
    true
  );

  // Reject whole-page crop
  const wholePage = validateStageAFigure({
    isTechnicalDiagram: true,
    figureType: 'technical_diagram',
    caption: 'Chapter 20 Unicast Routing',
    description: 'Whole page scan',
    bbox: [50, 50, 920, 900],
  });
  assert.equal(wholePage.valid, false);

  // Accept genuine cropped figure
  const genuine = validateStageAFigure({
    isTechnicalDiagram: true,
    figureType: 'protocol_sequence',
    caption: 'Figure 23.29 Example of Go-Back-N packet transmission and retransmission',
    description: 'Sequence timeline showing lost packet 1 and retransmission in Go-Back-N ARQ.',
    bbox: [180, 140, 560, 820],
    figureNumber: 'Figure 23.29',
  });
  assert.equal(genuine.valid, true);
});

test('Stage B retrieval enforces cross-topic precision, purges TOC/cover crops, and returns 0 figures when no match exists', () => {
  const mkFig = (overrides: Partial<ExtractedFigure>): ExtractedFigure => ({
    id: overrides.id || 'fig-1',
    documentId: 'doc-forouzan',
    pdfPage: overrides.pdfPage || 755,
    printedPage: overrides.printedPage || 716,
    printedLabel: String(overrides.printedPage || 716),
    figureNumber: overrides.figureNumber || 'Figure 23.26',
    caption: overrides.caption || 'Figure 23.26 Receive window for Go-Back-N',
    subject: overrides.subject || 'Go-Back-N receive window',
    description: overrides.description || 'Sliding receive window for Go-Back-N ARQ protocol.',
    chapterContext: overrides.chapterContext || 'CHAPTER 23 INTRODUCTION TO TRANSPORT LAYER',
    surroundingText: overrides.surroundingText || 'Go-Back-N protocol uses a receive window of size 1.',
    pageType: 'content',
    figureType: overrides.figureType || 'protocol_sequence',
    keywords: overrides.keywords || ['go-back-n', 'receive window', 'arq'],
    imageUrl: `/api/documents/doc-forouzan/figures/${overrides.id || 'fig-1'}.png`,
    width: 720,
    height: 410,
    bbox: overrides.bbox || [180, 140, 480, 820],
    source: 'gemini_vision',
    verifiedStageA: true,
    createdAt: new Date().toISOString(),
  });

  const figures: ExtractedFigure[] = [
    // Polluting TOC & cover figures that must be purged
    mkFig({
      id: 'fig-toc',
      pdfPage: 21,
      caption: 'xx CONTENTS — Textbook Figure (PDF p.21)',
      figureType: 'textbook_diagram',
      bbox: [124, 135, 847, 666],
    }),
    mkFig({
      id: 'fig-cover',
      pdfPage: 1,
      caption: 'Data Communications AND Networking',
      figureType: 'book_cover',
      bbox: [101, 547, 891, 963],
    }),
    // Real chapter figures
    mkFig({
      id: 'fig-gbn',
      pdfPage: 755,
      figureNumber: 'Figure 23.26',
      caption: 'Figure 23.26 Receive window for Go-Back-N',
      subject: 'Go-Back-N ARQ receive window',
      description: 'Receive window diagram for Go-Back-N sliding window ARQ.',
      keywords: ['go-back-n', 'gbn', 'receive window', 'arq'],
    }),
    mkFig({
      id: 'fig-sr',
      pdfPage: 761,
      figureNumber: 'Figure 23.32',
      caption: 'Figure 23.32 Send window for Selective-Repeat protocol',
      subject: 'Selective-Repeat ARQ send window',
      description: 'Send window diagram for Selective-Repeat ARQ.',
      keywords: ['selective-repeat', 'send window', 'arq'],
    }),
    mkFig({
      id: 'fig-saw',
      pdfPage: 750,
      figureNumber: 'Figure 23.21',
      caption: 'Figure 23.21 FSMs for the Stop-and-Wait protocol',
      subject: 'Stop-and-Wait ARQ finite state machine',
      description: 'Sender and receiver FSM diagram for Stop-and-Wait protocol.',
      keywords: ['stop-and-wait', 'fsm', 'arq'],
    }),
    mkFig({
      id: 'fig-tcpip',
      pdfPage: 84,
      figureNumber: 'Figure 2.12',
      caption: 'Figure 2.12 TCP/IP and OSI model',
      subject: 'TCP/IP and OSI seven-layer model comparison',
      description: 'Comparison between the 7-layer OSI model and TCP/IP suite.',
      figureType: 'layered_architecture',
      keywords: ['osi', 'tcp/ip', 'layered architecture'],
    }),
    mkFig({
      id: 'fig-dijkstra',
      pdfPage: 646,
      figureNumber: 'Figure 20.10',
      caption: 'Figure 20.10 Least-cost tree formation using Dijkstra algorithm',
      subject: 'Dijkstra shortest path least-cost tree',
      description: 'Step-by-step formation of least-cost tree in Dijkstra algorithm.',
      figureType: 'routing_graph',
      keywords: ['dijkstra', 'least-cost tree', 'shortest path'],
    }),
    mkFig({
      id: 'fig-dv',
      pdfPage: 639,
      figureNumber: 'Figure 20.4',
      caption: 'Figure 20.4 The distance vector corresponding to a tree',
      subject: 'Distance-vector routing table and Bellman-Ford tree',
      description: 'Distance vector routing cost table for node A.',
      figureType: 'routing_graph',
      keywords: ['distance-vector', 'bellman-ford', 'routing'],
    }),
  ];

  // Sanitization purges TOC and cover
  const sanitized = sanitizeDocumentFigures(figures, 'doc-forouzan');
  assert.equal(sanitized.some((f) => f.id === 'fig-toc' || f.id === 'fig-cover'), false);

  const fakeDoc = {
    id: 'doc-forouzan',
    title: 'Data Communications and Networking 5th Ed',
    figures,
    pages: [],
  } as unknown as AcademicDocument;

  // Go-Back-N returns ONLY fig-gbn (never TOC, never Selective-Repeat, never Stop-and-Wait)
  const gbn = retrieveMatchingFigures('Explain the Go-Back-N (GBN) ARQ Protocol.', fakeDoc, []);
  assert.deepEqual(gbn.map((f) => f.id), ['fig-gbn']);

  // Stop-and-Wait returns ONLY fig-saw (never TCP/IP, never Go-Back-N)
  const saw = retrieveMatchingFigures('Explain Stop-and-Wait ARQ.', fakeDoc, []);
  assert.deepEqual(saw.map((f) => f.id), ['fig-saw']);

  // Dijkstra returns ONLY fig-dijkstra (never Distance Vector)
  const dijk = retrieveMatchingFigures("Explain Dijkstra's Shortest Path Algorithm.", fakeDoc, []);
  assert.deepEqual(dijk.map((f) => f.id), ['fig-dijkstra']);

  // Distance Vector returns ONLY fig-dv (never Dijkstra)
  const dv = retrieveMatchingFigures('Explain Distance Vector Routing.', fakeDoc, []);
  assert.deepEqual(dv.map((f) => f.id), ['fig-dv']);

  // Negative case: topic absent from textbook figures MUST return 0 figures
  const absent = retrieveMatchingFigures('Explain Quantum Key Distribution BB84 Protocol.', fakeDoc, []);
  assert.equal(absent.length, 0);
});

test('Regression: body-chapter Acknowledgments are not Preface, Table X.Y rejected, OSI/Topologies stay tight', () => {
  // Body chapter page mentioning ARQ "Acknowledgments" MUST NOT be classified as Preface
  const arqAckPage = classifyPdfPageType({
    pdfPage: 343,
    totalPages: 1269,
    text: '304 PART III DATA-LINK LAYER\nSequence Numbers and Acknowledgments\nIn Stop-and-Wait ARQ, acknowledgments confirm safe delivery of each frame.',
  });
  assert.equal(arqAckPage.pageType, 'content');
  assert.equal(arqAckPage.isNonContent, false);

  // Plain pseudocode Table X.Y must be rejected by Stage A
  assert.equal(
    isForbiddenFigureTypeOrCaption('flowchart_algorithm', "Table 20.2 Dijkstra's Algorithm (continued)").forbidden,
    true
  );

  const mkFig = (overrides: Partial<ExtractedFigure>): ExtractedFigure => ({
    id: overrides.id || 'fig-x',
    documentId: 'doc-forouzan',
    pdfPage: overrides.pdfPage || 49,
    printedPage: overrides.printedPage || 10,
    printedLabel: String(overrides.printedPage || 10),
    figureNumber: overrides.figureNumber || 'Figure 1.4',
    caption: overrides.caption || 'Figure 1.4 A fully connected mesh topology',
    subject: overrides.subject || 'Mesh network topology',
    description: overrides.description || 'Mesh topology connecting five stations.',
    chapterContext: 'CHAPTER 1 INTRODUCTION',
    surroundingText: '',
    pageType: 'content',
    figureType: overrides.figureType || 'network_topology',
    keywords: overrides.keywords || ['topology', 'mesh'],
    imageUrl: `/api/documents/doc-forouzan/figures/${overrides.id || 'fig-x'}.png`,
    width: 720,
    height: 360,
    bbox: [180, 140, 480, 820],
    source: 'gemini_vision',
    verifiedStageA: true,
    createdAt: new Date().toISOString(),
  });

  const doc = {
    id: 'doc-forouzan',
    title: 'Forouzan 5th Ed',
    figures: [
      mkFig({ id: 'fig-mesh', pdfPage: 49, caption: 'Figure 1.4 A fully connected mesh topology', subject: 'Mesh topology' }),
      mkFig({ id: 'fig-star', pdfPage: 49, caption: 'Figure 1.5 A star topology connecting four stations', subject: 'Star topology' }),
      mkFig({ id: 'fig-bus', pdfPage: 50, caption: 'Figure 1.6 A bus topology connecting three stations', subject: 'Bus topology' }),
      mkFig({ id: 'fig-ring', pdfPage: 51, caption: 'Figure 1.7 A ring topology connecting six stations', subject: 'Ring topology' }),
      mkFig({
        id: 'fig-internetwork',
        pdfPage: 54,
        figureNumber: 'Figure 1.11',
        caption: 'Figure 1.11 An internetwork made of two LANs and one point-to-point WAN',
        subject: 'Internetwork of two LANs and WAN',
        description: 'Two LANs connected via routers and a point-to-point WAN.',
        figureType: 'network_topology',
      }),
      mkFig({
        id: 'fig-osi',
        pdfPage: 83,
        figureNumber: 'Figure 2.11',
        caption: 'Figure 2.11 The OSI model',
        subject: 'Seven-layer OSI model',
        description: 'Seven-layer OSI architecture stack from Physical to Application layer.',
        figureType: 'layered_architecture',
      }),
      mkFig({
        id: 'fig-sonet',
        pdfPage: 443,
        figureNumber: 'Figure 14.15',
        caption: 'Figure 14.15 SONET layers compared with OSI',
        subject: 'SONET layers compared with OSI layers',
        description: 'Comparison between SONET optical layers and OSI physical/data-link layers.',
        figureType: 'layered_architecture',
      }),
    ],
    pages: [],
  } as unknown as AcademicDocument;

  const topos = retrieveMatchingFigures('Explain the four network topologies.', doc, []);
  assert.deepEqual(
    topos.map((f) => f.id),
    ['fig-mesh', 'fig-star', 'fig-bus', 'fig-ring']
  );

  const osi = retrieveMatchingFigures('Explain the OSI Reference Model.', doc, []);
  assert.deepEqual(osi.map((f) => f.id), ['fig-osi']);
});

