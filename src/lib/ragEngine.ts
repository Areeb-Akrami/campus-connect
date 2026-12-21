import type {
  AcademicDocument,
  DocumentChunk,
  RagCitation,
  RagQueryResolution,
  TextbookPage,
} from '../types/campus.ts';
import {
  classifyPdfPageType,
  isExerciseOrQuizPage,
  isNonContentPageType,
  normalizeTextbookText,
} from './pageClassifier.ts';

const STOP_WORDS = new Set([
  'the', 'is', 'at', 'which', 'on', 'a', 'an', 'and', 'or', 'for', 'of', 'to',
  'in', 'with', 'about', 'explain', 'summarize', 'describe', 'what', 'how',
  'why', 'does', 'do', 'are', 'from', 'this', 'that', 'me', 'please', 'can',
  'you', 'page', 'pages', 'printed', 'pdf', 'book', 'chapter', 'section',
  'hi', 'hello', 'hey', 'ok', 'okay', 'yes', 'no', 'thanks', 'thank',
]);

export function computeSimpleHash(content: string): string {
  let h1 = 0xdeadbeef ^ content.length;
  let h2 = 0x41c6ce57 ^ content.length;
  for (let i = 0; i < content.length; i++) {
    const ch = content.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(16, '0');
}

export function chunkDocumentPages(
  documentId: string,
  pages: TextbookPage[],
  embeddingModelVersion = 'all-MiniLM-L6-v2:v1'
): DocumentChunk[] {
  const chunks: DocumentChunk[] = [];
  let seq = 1;

  for (const page of pages) {
    for (const passage of page.passages) {
      const tableText = passage.tableRows
        ? '\n' + passage.tableRows.map((row) => row.join(' | ')).join('\n')
        : '';
      const diagramText = passage.diagramCaption ? `\n[Diagram: ${passage.diagramCaption}]` : '';

      chunks.push({
        chunkId: `${documentId}-c${seq++}`,
        documentId,
        pdfPage: page.pdfPage,
        printedPage: page.printedPage,
        printedLabel: page.printedLabel,
        chapter: page.chapter,
        section: page.section,
        heading: passage.heading || page.section,
        contentType: passage.contentType,
        passageId: passage.id,
        text: `${passage.text}${tableText}${diagramText}`.trim(),
        diagramUrl: passage.diagramUrl,
        embeddingModelVersion,
      });
    }
  }

  return chunks;
}

export function parseRagQuery(rawQuery: string): RagQueryResolution {
  const query = rawQuery.trim();
  const lower = query.toLowerCase();

  // 1. Explicit printed page request (e.g., "printed page 53", "book page numbered 53")
  const printedMatch = lower.match(
    /(?:printed|book|textbook)\s+page(?:\s+numbered)?\s+(\d{1,4})/
  );
  if (printedMatch) {
    const printedNum = Number(printedMatch[1]);
    return {
      intent: 'exact_printed_page',
      requestedPrintedPage: printedNum,
      resolutionSummary: `Resolved to exact printed textbook page ${printedNum}`,
    };
  }

  // 2. Page range request (e.g., "pages 66-69", "pages 66 to 68")
  const rangeMatch = lower.match(/pages?\s+(\d{1,4})\s*(?:-|–|to)\s*(\d{1,4})/);
  if (rangeMatch) {
    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    return {
      intent: 'page_range',
      requestedRange: [lo, hi],
      resolutionSummary: `Resolved to PDF page range ${lo}–${hi}`,
    };
  }

  // 3. Explicit PDF/generic page request (e.g., "Explain page 67", "PDF page 67", "p. 67")
  const pdfPageMatch = lower.match(/(?:pdf\s+)?(?:page|p\.)\s*(\d{1,4})/);
  if (pdfPageMatch) {
    const pdfNum = Number(pdfPageMatch[1]);
    return {
      intent: 'exact_pdf_page',
      requestedPdfPage: pdfNum,
      resolutionSummary: `Resolved to exact PDF page ${pdfNum}`,
    };
  }

  // 4. Chapter request (e.g., "Summarize chapter 4")
  const chapterMatch = lower.match(/chapter\s+(\d{1,2})/);
  if (chapterMatch) {
    const chapterNum = chapterMatch[1];
    return {
      intent: 'chapter',
      requestedChapter: `Chapter ${chapterNum}`,
      resolutionSummary: `Filtered corpus to Chapter ${chapterNum}`,
    };
  }

  // 5. Diagram request
  if (/(diagram|figure|flowchart|schematic|illustration|graph|circuit)/.test(lower)) {
    return {
      intent: 'diagram',
      resolutionSummary: 'Prioritized visual diagram and figure captions',
    };
  }

  // 6. Semantic / topic search
  return {
    intent: 'semantic',
    resolutionSummary: 'Hybrid lexical & semantic retrieval across indexed chunks',
  };
}

function tokenize(text: string): string[] {
  const base = normalizeTextbookText(text)
    .toLowerCase()
    .replace(/[^a-z0-9+\-/\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));

  const expanded: string[] = [];
  for (const tok of base) {
    expanded.push(tok);
    if (tok.includes('/') || tok.includes('-')) {
      for (const part of tok.split(/[/-]+/)) {
        if (part.length > 1 && !STOP_WORDS.has(part)) {
          expanded.push(part);
        }
      }
    }
  }
  return Array.from(new Set(expanded));
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scoreChunk(
  chunk: DocumentChunk,
  queryTokens: string[],
  boostDiagram: boolean,
  normalizedQueryLower = ''
): number {
  if (queryTokens.length === 0) return 0;
  const headingLower = normalizeTextbookText(chunk.heading).toLowerCase();
  const chapterLower = normalizeTextbookText(chunk.chapter).toLowerCase();
  const bodyLower = normalizeTextbookText(chunk.text).toLowerCase();

  let score = 0;
  for (const token of queryTokens) {
    const esc = escapeRegex(token);
    // Use word boundary for tokens <= 4 chars to prevent short substrings (e.g. "hi") matching inside unrelated words (e.g. "switching")
    const testPattern = token.length <= 4 ? new RegExp(`\\b${esc}\\b`, 'i') : new RegExp(esc, 'i');
    if (testPattern.test(headingLower)) score += 3.0;
    if (testPattern.test(chapterLower)) score += 1.5;
    if (testPattern.test(bodyLower)) {
      const matchPattern = token.length <= 4 ? new RegExp(`\\b${esc}\\b`, 'gi') : new RegExp(esc, 'gi');
      const occurrences = (bodyLower.match(matchPattern) || []).length;
      if (occurrences > 0) {
        score += Math.min(3.5, 1.2 + occurrences * 0.45);
      }
    }
  }

  // Exact key-phrase boost for multi-word computer networking concepts
  const keyPhrases = [
    'go-back-n',
    'selective-repeat',
    'stop-and-wait',
    'distance-vector',
    'link-state',
    'dijkstra',
    'bellman-ford',
    'osi model',
    'osi reference',
    'mesh topology',
    'star topology',
    'bus topology',
    'ring topology',
  ];
  for (const phrase of keyPhrases) {
    if (normalizedQueryLower.includes(phrase)) {
      if (headingLower.includes(phrase) || bodyLower.includes(phrase)) {
        score += 4.5;
      }
    }
  }

  if (boostDiagram && (chunk.contentType === 'diagram' || Boolean(chunk.diagramUrl))) {
    score += 4.5;
  }

  // Penalize end-of-chapter homework / practice question listings relative to primary chapter explanations
  if (isExerciseOrQuizPage(chunk.text)) {
    score *= 0.45;
  }

  return Number((score / Math.max(1, queryTokens.length)).toFixed(3));
}

export interface RetrievalResult {
  resolution: RagQueryResolution;
  chunks: DocumentChunk[];
  citations: RagCitation[];
}

export function retrieveEvidence(
  query: string,
  activeDocument: Pick<AcademicDocument, 'id' | 'title' | 'pages' | 'totalPdfPages'>,
  currentPdfPage?: number
): RetrievalResult {
  const resolution = parseRagQuery(query);
  const allChunks = chunkDocumentPages(activeDocument.id, activeDocument.pages);
  const queryTokens = tokenize(query);

  let matched: Array<{ chunk: DocumentChunk; score: number }> = [];

  if (resolution.intent === 'exact_pdf_page' && resolution.requestedPdfPage !== undefined) {
    const exact = allChunks.filter((c) => c.pdfPage === resolution.requestedPdfPage);
    if (exact.length === 0) {
      return {
        resolution: {
          ...resolution,
          pageNotFound: true,
          resolutionSummary: `PDF page ${resolution.requestedPdfPage} is not indexed in "${activeDocument.title}".`,
        },
        chunks: [],
        citations: [],
      };
    }
    matched = exact.map((chunk) => ({ chunk, score: 1.0 }));
  } else if (
    resolution.intent === 'exact_printed_page' &&
    resolution.requestedPrintedPage !== undefined
  ) {
    const exact = allChunks.filter((c) => c.printedPage === resolution.requestedPrintedPage);
    if (exact.length === 0) {
      return {
        resolution: {
          ...resolution,
          pageNotFound: true,
          resolutionSummary: `Printed page ${resolution.requestedPrintedPage} has no verified mapping in "${activeDocument.title}".`,
        },
        chunks: [],
        citations: [],
      };
    }
    matched = exact.map((chunk) => ({ chunk, score: 1.0 }));
  } else if (resolution.intent === 'page_range' && resolution.requestedRange) {
    const [lo, hi] = resolution.requestedRange;
    const inRange = allChunks.filter((c) => c.pdfPage >= lo && c.pdfPage <= hi);
    if (inRange.length === 0) {
      return {
        resolution: {
          ...resolution,
          pageNotFound: true,
          resolutionSummary: `No indexed pages found in range ${lo}–${hi} for "${activeDocument.title}".`,
        },
        chunks: [],
        citations: [],
      };
    }
    matched = inRange.slice(0, 6).map((chunk) => ({ chunk, score: 0.95 }));
  } else if (resolution.intent === 'chapter' && resolution.requestedChapter) {
    const needle = resolution.requestedChapter.toLowerCase();
    const inChapter = allChunks.filter((c) => c.chapter.toLowerCase().includes(needle));
    matched = inChapter.slice(0, 6).map((chunk) => ({ chunk, score: 0.92 }));
  } else {
    const boostDiagram = resolution.intent === 'diagram';
    const normalizedQueryLower = normalizeTextbookText(query).toLowerCase();
    // Exclude non-content pages (Table of Contents, Brief Contents, Preface, Index, Cover, Copyright, Bibliography)
    const nonContentPages = new Set<number>();
    for (const page of activeDocument.pages) {
      if (isNonContentPageType(page.pageType)) {
        nonContentPages.add(page.pdfPage);
      } else if (!page.pageType) {
        const pageText = page.passages
          .map((p) => `${p.heading ? `${p.heading}\n` : ''}${p.text}`)
          .join('\n');
        const cls = classifyPdfPageType({
          pdfPage: page.pdfPage,
          totalPages: activeDocument.totalPdfPages || activeDocument.pages.length,
          text: pageText,
          section: page.section,
          chapter: page.chapter,
        });
        if (cls.isNonContent) nonContentPages.add(page.pdfPage);
      }
    }

    const contentChunks = allChunks.filter((c) => !nonContentPages.has(c.pdfPage));
    const searchPool = contentChunks.length > 0 ? contentChunks : allChunks;

    const scored = searchPool
      .map((chunk) => {
        let s = scoreChunk(chunk, queryTokens, boostDiagram, normalizedQueryLower);
        // Gentle boost if user asks "explain this page" or "this diagram" while viewing a page
        if (
          currentPdfPage &&
          chunk.pdfPage === currentPdfPage &&
          /(this page|current page|this diagram|here|above)/.test(query.toLowerCase())
        ) {
          s += 3.5;
        }
        return { chunk, score: s };
      })
      .filter((entry) => entry.score > 0.2)
      .sort((a, b) => b.score - a.score);

    matched = scored.slice(0, 6);

    // For broad exam-prediction or chapter-overview queries with no direct topic token hits,
    // pull the currently viewed page plus representative indexed chunks so citations stay grounded.
    if (
      matched.length === 0 &&
      /\b(vtu|exam|predict|prediction|important|expected|likely|question|questions|summarize|summary|overview|quiz|revise|revision|marks?)\b/i.test(
        query
      )
    ) {
      const currentPageChunks = currentPdfPage
        ? allChunks.filter((c) => c.pdfPage === currentPdfPage)
        : [];
      const remaining = allChunks.filter((c) => c.pdfPage !== currentPdfPage);
      const combined = [...currentPageChunks, ...remaining].slice(0, 5);
      matched = combined.map((chunk, idx) => ({
        chunk,
        score: Number((0.9 - idx * 0.05).toFixed(2)),
      }));
    }
  }

  const chunks = matched.map((m) => m.chunk);
  const citations: RagCitation[] = matched.map(({ chunk, score }) => ({
    chunkId: chunk.chunkId,
    documentId: activeDocument.id,
    documentTitle: activeDocument.title,
    pdfPage: chunk.pdfPage,
    printedPage: chunk.printedPage,
    printedLabel: chunk.printedLabel,
    passageId: chunk.passageId,
    heading: chunk.heading,
    excerpt: chunk.text.length > 180 ? `${chunk.text.slice(0, 177).trim()}...` : chunk.text,
    score,
  }));

  return { resolution, chunks, citations };
}

export function verifyCitations(
  citations: RagCitation[],
  retrievedChunks: DocumentChunk[]
): RagCitation[] {
  const validChunkIds = new Set(retrievedChunks.map((c) => c.chunkId));
  return citations.filter((citation) => validChunkIds.has(citation.chunkId));
}

export function formatEvidenceBlock(chunks: DocumentChunk[]): string {
  return chunks
    .map((c) => {
      const printedPart = c.printedLabel ? ` | Printed Page: ${c.printedLabel}` : ' | Printed Page: unmapped';
      return `<document_evidence chunk_id="${c.chunkId}" pdf_page="${c.pdfPage}"${printedPart} chapter="${c.chapter}" heading="${c.heading}">
${c.text}
</document_evidence>`;
    })
    .join('\n\n');
}
