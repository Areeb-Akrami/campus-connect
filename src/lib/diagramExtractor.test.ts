import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { extractPdfPagesWithOcr } from './pdfPipeline.ts';
import {
  attachExtractedFiguresToPages,
  extractFiguresForDocumentPages,
  injectMissingFiguresIntoAnswer,
  removeDocumentFiguresDir,
  retrieveMatchingFigures,
} from './diagramExtractor.ts';
import type { AcademicDocument } from '../types/campus.ts';

/**
 * Generates a realistic multi-page Computer Networks textbook PDF containing
 * genuine vector graphics diagrams (nodes, links, layer boxes, arrows, bit headers)
 * and original textbook captions.
 */
async function buildSampleComputerNetworksPdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  // Page 1: Network Topologies (Mesh + Star stacked on one page)
  const p1 = pdf.addPage([595, 842]);
  p1.drawText('Chapter 1: Physical Layer & Network Topologies', { x: 50, y: 795, size: 14, font: bold });
  p1.drawText('1.1 Mesh and Star Network Topologies', { x: 50, y: 770, size: 12, font: bold });
  p1.drawText(
    'Physical topology describes the geometric arrangement of links and communicating stations in a network.',
    { x: 50, y: 748, size: 10, font }
  );

  // Figure 1.1: Mesh Topology (4 fully connected nodes with links)
  const meshNodes = [
    { x: 180, y: 690, label: 'Node A' },
    { x: 400, y: 690, label: 'Node B' },
    { x: 180, y: 560, label: 'Node C' },
    { x: 400, y: 560, label: 'Node D' },
  ];
  for (let i = 0; i < meshNodes.length; i++) {
    for (let j = i + 1; j < meshNodes.length; j++) {
      p1.drawLine({
        start: { x: meshNodes[i].x, y: meshNodes[i].y },
        end: { x: meshNodes[j].x, y: meshNodes[j].y },
        thickness: 1.5,
        color: rgb(0.11, 0.37, 0.29),
      });
    }
  }
  for (const n of meshNodes) {
    p1.drawRectangle({
      x: n.x - 32,
      y: n.y - 16,
      width: 64,
      height: 32,
      color: rgb(0.91, 0.96, 0.94),
      borderColor: rgb(0.11, 0.37, 0.29),
      borderWidth: 1.5,
    });
    p1.drawText(n.label, { x: n.x - 18, y: n.y - 4, size: 9, font: bold });
  }
  p1.drawText('Figure 1.1: Mesh Topology (Fully Connected Point-to-Point Links)', {
    x: 130,
    y: 515,
    size: 10,
    font: bold,
  });

  // Prose between Figure 1.1 and Figure 1.2
  p1.drawText(
    'In a star topology, each station connects directly via a dedicated point-to-point link to a central hub or switch.',
    { x: 50, y: 472, size: 10, font }
  );

  // Figure 1.2: Star Topology
  const hub = { x: 295, y: 345 };
  const starStations = [
    { x: 170, y: 415, label: 'PC-1' },
    { x: 420, y: 415, label: 'PC-2' },
    { x: 170, y: 275, label: 'PC-3' },
    { x: 420, y: 275, label: 'PC-4' },
  ];
  for (const st of starStations) {
    p1.drawLine({
      start: hub,
      end: { x: st.x, y: st.y },
      thickness: 1.5,
      color: rgb(0.15, 0.38, 0.72),
    });
    p1.drawRectangle({
      x: st.x - 28,
      y: st.y - 14,
      width: 56,
      height: 28,
      color: rgb(0.93, 0.96, 1),
      borderColor: rgb(0.15, 0.38, 0.72),
      borderWidth: 1.5,
    });
    p1.drawText(st.label, { x: st.x - 12, y: st.y - 4, size: 9, font: bold });
  }
  p1.drawRectangle({
    x: hub.x - 42,
    y: hub.y - 18,
    width: 84,
    height: 36,
    color: rgb(0.15, 0.38, 0.72),
    borderColor: rgb(0.08, 0.22, 0.45),
    borderWidth: 1.5,
  });
  p1.drawText('Central Hub', { x: hub.x - 28, y: hub.y - 4, size: 9, font: bold, color: rgb(1, 1, 1) });
  p1.drawText('Figure 1.2: Star Topology with Central Hub/Switch', {
    x: 165,
    y: 230,
    size: 10,
    font: bold,
  });
  p1.drawText('1', { x: 295, y: 36, size: 10, font });

  // Page 2: Bus and Ring Topologies
  const p2 = pdf.addPage([595, 842]);
  p2.drawText('Chapter 1: Physical Layer & Network Topologies', { x: 50, y: 795, size: 14, font: bold });
  p2.drawText('1.2 Bus and Ring Network Topologies', { x: 50, y: 770, size: 12, font: bold });
  p2.drawText(
    'A bus topology uses a single shared backbone cable with terminators at both ends and drop lines to stations.',
    { x: 50, y: 745, size: 10, font }
  );

  // Figure 1.3: Bus Topology
  p2.drawLine({ start: { x: 110, y: 635 }, end: { x: 485, y: 635 }, thickness: 3, color: rgb(0.65, 0.25, 0.08) });
  p2.drawRectangle({ x: 90, y: 625, width: 20, height: 20, color: rgb(0.65, 0.25, 0.08) });
  p2.drawRectangle({ x: 485, y: 625, width: 20, height: 20, color: rgb(0.65, 0.25, 0.08) });
  for (const [idx, bx] of [165, 295, 425].entries()) {
    p2.drawLine({ start: { x: bx, y: 635 }, end: { x: bx, y: 585 }, thickness: 1.5, color: rgb(0.3, 0.3, 0.3) });
    p2.drawRectangle({
      x: bx - 32,
      y: 555,
      width: 64,
      height: 30,
      color: rgb(1, 0.96, 0.91),
      borderColor: rgb(0.65, 0.25, 0.08),
      borderWidth: 1.5,
    });
    p2.drawText(`Host ${idx + 1}`, { x: bx - 16, y: 566, size: 9, font: bold });
  }
  p2.drawText('Figure 1.3: Bus Topology with Backbone Cable and Terminators', {
    x: 135,
    y: 515,
    size: 10,
    font: bold,
  });

  p2.drawText(
    'In a ring topology, each station connects to exactly two neighbors forming a closed unidirectional signal loop.',
    { x: 50, y: 472, size: 10, font }
  );

  // Figure 1.4: Ring Topology
  p2.drawCircle({
    x: 295,
    y: 345,
    size: 72,
    borderColor: rgb(0.45, 0.18, 0.65),
    borderWidth: 2,
  });
  for (const rNode of [
    { x: 295, y: 417, label: 'R1' },
    { x: 367, y: 345, label: 'R2' },
    { x: 295, y: 273, label: 'R3' },
    { x: 223, y: 345, label: 'R4' },
  ]) {
    p2.drawRectangle({
      x: rNode.x - 22,
      y: rNode.y - 14,
      width: 44,
      height: 28,
      color: rgb(0.96, 0.92, 1),
      borderColor: rgb(0.45, 0.18, 0.65),
      borderWidth: 1.5,
    });
    p2.drawText(rNode.label, { x: rNode.x - 8, y: rNode.y - 4, size: 9, font: bold });
  }
  p2.drawText('Figure 1.4: Ring Topology with Point-to-Point Repeaters', {
    x: 150,
    y: 225,
    size: 10,
    font: bold,
  });
  p2.drawText('2', { x: 295, y: 36, size: 10, font });

  // Page 3: OSI Reference Model
  const p3 = pdf.addPage([595, 842]);
  p3.drawText('Chapter 2: Network Models — OSI and TCP/IP', { x: 50, y: 795, size: 14, font: bold });
  p3.drawText(
    'The ISO OSI 7-layer reference model partitions network communication into seven modular protocol layers.',
    { x: 50, y: 760, size: 10, font }
  );
  const osiLayers = [
    '7. Application Layer (HTTP, DNS, SMTP)',
    '6. Presentation Layer (TLS, Compression)',
    '5. Session Layer (Dialog Control, Sync)',
    '4. Transport Layer (TCP, UDP — Segments)',
    '3. Network Layer (IP, Routing — Packets)',
    '2. Data Link Layer (Ethernet, MAC — Frames)',
    '1. Physical Layer (Bits, Signaling, Media)',
  ];
  osiLayers.forEach((label, idx) => {
    const ly = 680 - idx * 46;
    p3.drawRectangle({
      x: 120,
      y: ly,
      width: 355,
      height: 36,
      color: rgb(0.93, 0.97, 0.95),
      borderColor: rgb(0.11, 0.37, 0.29),
      borderWidth: 1.5,
    });
    p3.drawText(label, { x: 145, y: ly + 13, size: 10, font: bold });
  });
  p3.drawText('Figure 2.1: ISO OSI Seven-Layer Reference Model Architecture', {
    x: 130,
    y: 360,
    size: 10,
    font: bold,
  });
  p3.drawText('3', { x: 295, y: 36, size: 10, font });

  return Buffer.from(await pdf.save());
}

test('diagram extractor detects candidate pages, crops original multi-figure PNGs, and isolates documents', async () => {
  const pdfBuffer = await buildSampleComputerNetworksPdf();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-diag-test-'));
  const pdfPath = path.join(tmpDir, 'cn-test.pdf');
  const docId = `doc-test-${Date.now()}`;
  fs.writeFileSync(pdfPath, pdfBuffer);

  try {
    const extracted = await extractPdfPagesWithOcr(pdfBuffer, {
      fileName: 'cn-test.pdf',
      mimeType: 'application/pdf',
      title: 'Computer Networks Test Textbook',
      geminiClient: null,
    });

    assert.equal(extracted.totalPages, 3);
    assert.deepEqual(extracted.diagramCandidatePages, [1, 2, 3]);

    const figResult = await extractFiguresForDocumentPages({
      docId,
      pdfPath,
      pdfBuffer,
      pages: extracted.pages,
      targetPages: extracted.diagramCandidatePages,
      geminiClient: null,
    });

    // Should extract all 5 original figures: Mesh (1.1), Star (1.2), Bus (1.3), Ring (1.4), OSI (2.1)
    assert.equal(figResult.figures.length, 5, `Expected 5 extracted figures, got ${figResult.figures.length}`);

    for (const fig of figResult.figures) {
      assert.equal(fig.documentId, docId);
      assert.ok(fig.width >= 100 && fig.height >= 70, `Cropped dimensions too small: ${fig.width}x${fig.height}`);
      const pngOnDisk = path.join(process.cwd(), '.data', 'figures', docId, `${fig.id}.png`);
      assert.ok(fs.existsSync(pngOnDisk), `Expected PNG on disk at ${pngOnDisk}`);
      const stat = fs.statSync(pngOnDisk);
      assert.ok(stat.size > 1000, `PNG looks empty (${stat.size} bytes)`);
    }

    attachExtractedFiguresToPages(extracted.pages, figResult.figures);
    assert.ok(extracted.pages[0].passages.some((p) => p.contentType === 'diagram' && p.diagramUrl));

    const mockDoc: AcademicDocument = {
      id: docId,
      ownerId: 'usr-student-1',
      ownerName: 'Test Student',
      subjectId: 'sub-cs503',
      subjectCode: 'CS503',
      semesterNumber: 5,
      moduleName: 'Student PDF Upload',
      title: 'Computer Networks Test Textbook',
      author: 'Test Author',
      edition: 'PDF · 3 pages',
      category: 'textbook',
      fileType: 'pdf',
      contentHash: extracted.sha256,
      fileSizeLabel: '12 KB',
      totalPdfPages: 3,
      printedPageOffset: 0,
      sharedClassIds: [],
      allowDownload: true,
      version: 1,
      ingestionJob: {
        id: 'job-1',
        documentId: docId,
        status: 'ready',
        totalPages: 3,
        processedPages: 3,
        ocrPages: 0,
        failedPages: [],
        updatedAt: new Date().toISOString(),
      },
      pages: extracted.pages,
      figures: figResult.figures,
      diagramCandidatePages: extracted.diagramCandidatePages,
      visuallyProcessedPages: figResult.processedPages,
      createdAt: new Date().toISOString(),
    };

    // Querying all four network topologies must return all 4 topology figures (Mesh, Star, Bus, Ring)
    const topoFigures = retrieveMatchingFigures(
      'Explain the four types of network topologies with diagrams',
      mockDoc,
      []
    );
    assert.equal(topoFigures.length, 4, `Expected 4 topology figures, got ${topoFigures.length}`);
    const topoCaptions = topoFigures.map((f) => f.caption.toLowerCase()).join(' | ');
    assert.match(topoCaptions, /mesh/);
    assert.match(topoCaptions, /star/);
    assert.match(topoCaptions, /bus/);
    assert.match(topoCaptions, /ring/);

    // Querying OSI must return Figure 2.1 (OSI Reference Model)
    const osiFigures = retrieveMatchingFigures(
      'Explain the OSI 7-Layer Reference Model with diagram',
      mockDoc,
      []
    );
    assert.equal(osiFigures.length, 1);
    assert.match(osiFigures[0].caption, /OSI/i);
    assert.equal(osiFigures[0].pdfPage, 3);

    // Document isolation: a different textbook with zero figures must NEVER receive CN figures
    const otherDoc: AcademicDocument = { ...mockDoc, id: 'doc-other-book', figures: [] };
    const leaked = retrieveMatchingFigures('Explain the four types of network topologies', otherDoc, []);
    assert.equal(leaked.length, 0);

    // Inline injection must place missing figure tokens right under their matching headings
    const draftAnswer = [
      '# Network Topologies',
      '',
      '## 1. Introduction',
      'Overview of physical topologies.',
      '',
      '### 2.1 Mesh Topology',
      '- Dedicated point-to-point links.',
      '',
      '### 2.2 Star Topology',
      '- Central hub coordinates traffic.',
    ].join('\n');

    const injected = injectMissingFiguresIntoAnswer(draftAnswer, topoFigures.slice(0, 2));
    assert.ok(injected.includes(`[[TEXTBOOK_FIGURE:${topoFigures[0].id}]]`));
    assert.ok(injected.includes(`[[TEXTBOOK_FIGURE:${topoFigures[1].id}]]`));
    assert.ok(
      injected.indexOf('### 2.1 Mesh Topology') <
        injected.indexOf(`[[TEXTBOOK_FIGURE:${topoFigures[0].id}]]`)
    );
    assert.ok(
      injected.indexOf('### 2.2 Star Topology') <
        injected.indexOf(`[[TEXTBOOK_FIGURE:${topoFigures[1].id}]]`)
    );
  } finally {
    removeDocumentFiguresDir(docId);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
