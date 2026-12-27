import type {
  AcademicDocument,
  DocumentChunk,
  ExtractedFigure,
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
  'in', 'with', 'about', 'explain', 'summarize', 'summary', 'describe', 'what', 'whats',
  'how', 'why', 'does', 'do', 'did', 'are', 'was', 'were', 'been', 'be', 'from',
  'this', 'that', 'these', 'those', 'me', 'my', 'our', 'your', 'please', 'can', 'could',
  'would', 'should', 'will', 'shall', 'may', 'might', 'you', 'we', 'they', 'them', 'it', 'its',
  'page', 'pages', 'printed', 'pdf', 'book', 'textbook', 'chapter', 'section', 'module',
  'unit', 'topic', 'topics', 'hi', 'hello', 'hey', 'ok', 'okay', 'yes', 'no', 'thanks', 'thank',
  'teach', 'learn', 'understand', 'main', 'things', 'thing', 'concept', 'concepts', 'key',
  'important', 'core', 'point', 'points', 'idea', 'ideas', 'overview', 'basics', 'basic',
  'simple', 'simply', 'terms', 'term', 'tell', 'give', 'show', 'open', 'jump', 'turn', 'go',
  'move', 'navigate', 'next', 'previous', 'prev', 'back', 'forward', 'here', 'there',
  'current', 'currently', 'mean', 'means', 'meaning', 'more', 'detail', 'details', 'detailed',
  'elaborate', 'clarify', 'continue', 'again', 'walk', 'through', 'step', 'steps', 'one',
  'just', 'like', 'also', 'help', 'study', 'revise', 'revision', 'review', 'want', 'need',
  'know', 'really', 'all', 'some', 'any', 'into', 'out', 'up', 'down', 'over', 'after', 'before',
  'work', 'works', 'working', 'used', 'using', 'use', 'make', 'makes', 'get', 'gets', 'let',
  'read', 'cover', 'covered', 'focus', 'short', 'brief', 'briefly', 'complete', 'full', 'notes',
  'note', 'there', 'their', 'where', 'when', 'who', 'whom', 'whose', 'have', 'has', 'had',
  'not', 'but', 'if', 'then', 'than', 'so', 'such', 'very', 'much', 'many', 'most', 'part',
  'parts', 'stuff', 'something', 'anything', 'everything', 'actual', 'actually',
  'example', 'examples', 'worked', 'real', 'world', 'scenario', 'scenarios', 'analogy', 'analogies',
  'illustration', 'illustrations', 'case',
]);

// Tokens that should NEVER be stripped by lightweight stemming
const NO_STEM_TOKENS = new Set([
  'dns', 'osi', 'tcp', 'udp', 'ip', 'ipv4', 'ipv6', 'arq', 'fsm', 'gbn', 'sr',
  'lan', 'wan', 'man', 'pan', 'mac', 'llc', 'dlc', 'arp', 'rarp', 'icmp', 'igmp',
  'rip', 'ospf', 'bgp', 'http', 'https', 'ftp', 'smtp', 'pop', 'imap', 'ssh', 'tls',
  'ssl', 'sql', 'dbms', 'acid', 'bcnf', '2pl', 'wal', 'aries', 'tlb', 'lru', 'fifo',
  'os', 'cpu', 'io', 'ram', 'rom', 'utp', 'stp', 'bnc', 'rj45', 'csma', 'cd', 'ca',
  'crc', 'hdlc', 'ppp', 'vlan', 'wlan', 'wifi', 'nat', 'dhcp', 'snmp', 'mime', 'dns',
  'sdlc', 'xp', 'qfd', 'cocomo', 'ieee', 'iso', 'uml', 'df', 'dfd', 'er', 'eer',
  'bus', 'mesh', 'star', 'ring', 'tree', 'bias', 'loss', 'class', 'pass', 'mass',
]);

export function stemToken(raw: string): string {
  const t = raw.toLowerCase();
  if (t.length <= 3 || NO_STEM_TOKENS.has(t) || /^\d/.test(t)) return t;
  if (t.length > 5 && t.endsWith('ies')) return `${t.slice(0, -3)}y`;
  if (t.length > 5 && t.endsWith('sses')) return t.slice(0, -2);
  if (t.length > 6 && t.endsWith('tions')) return `${t.slice(0, -4)}te`;
  if (t.length > 5 && t.endsWith('tion')) return `${t.slice(0, -3)}te`;
  if (t.length > 6 && t.endsWith('ments')) return t.slice(0, -5);
  if (t.length > 5 && t.endsWith('ment')) return t.slice(0, -4);
  if (t.length > 5 && t.endsWith('ing')) {
    const base = t.slice(0, -3);
    if (base.length >= 3 && base[base.length - 1] === base[base.length - 2]) {
      return base.slice(0, -1);
    }
    return base;
  }
  if (t.length > 5 && t.endsWith('ied')) return `${t.slice(0, -3)}y`;
  if (t.length > 4 && (t.endsWith('ches') || t.endsWith('shes') || t.endsWith('xes') || t.endsWith('zes'))) {
    return t.slice(0, -2);
  }
  if (t.length > 4 && t.endsWith('es') && /[sxz]$/.test(t.slice(0, -2))) return t.slice(0, -2);
  if (t.length > 4 && t.endsWith('s') && !t.endsWith('ss') && !t.endsWith('us') && !t.endsWith('is')) {
    return t.slice(0, -1);
  }
  if (t.length > 4 && t.endsWith('ed') && !t.endsWith('eed')) return t.slice(0, -2);
  return t;
}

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
  embeddingModelVersion = 'all-MiniLM-L6-v2:v1',
  includePage?: (page: TextbookPage) => boolean
): DocumentChunk[] {
  const chunks: DocumentChunk[] = [];
  let seq = 1;

  for (const page of pages) {
    if (includePage && !includePage(page)) {
      seq += page.passages.length;
      continue;
    }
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

export interface ExtendedRagResolution extends RagQueryResolution {
  requestedFigureLabel?: string;
  requestedExampleLabel?: string;
  requestedSectionNumber?: string;
  isNavigationCommand?: boolean;
}

export interface ParseRagQueryOptions {
  currentPdfPage?: number;
  totalPdfPages?: number;
}

export function parseRagQuery(
  rawQuery: string,
  options?: ParseRagQueryOptions
): ExtendedRagResolution {
  const query = rawQuery.trim();
  const lower = query.toLowerCase();
  const cur = options?.currentPdfPage;
  const maxPage = options?.totalPdfPages;

  // 0a. Relative page navigation ("next page", "turn the page", "previous page", "go back a page")
  if (
    /^(?:please\s+)?(?:go\s+to\s+(?:the\s+)?|open\s+(?:the\s+)?|show\s+(?:me\s+)?(?:the\s+)?|turn\s+(?:to\s+)?(?:the\s+)?|move\s+(?:to\s+)?(?:the\s+)?)?next\s+page\b/i.test(lower) ||
    /^(?:go\s+forward|move\s+forward|next\s+one|turn\s+the\s+page)(?:\s+please)?[?.! ]*$/i.test(lower)
  ) {
    const base = typeof cur === 'number' && cur >= 1 ? cur : 1;
    const target = typeof maxPage === 'number' && maxPage >= 1 ? Math.min(maxPage + 1, base + 1) : base + 1;
    return {
      intent: 'exact_pdf_page',
      requestedPdfPage: target,
      isNavigationCommand: true,
      resolutionSummary: `Resolved relative navigation to next PDF page ${target}`,
    };
  }
  if (
    /^(?:please\s+)?(?:go\s+(?:back\s+)?to\s+(?:the\s+)?|open\s+(?:the\s+)?|show\s+(?:me\s+)?(?:the\s+)?|turn\s+(?:back\s+)?to\s+(?:the\s+)?|move\s+back\s+to\s+(?:the\s+)?)?(?:previous|prev|prior)\s+page\b/i.test(lower) ||
    /^(?:go\s+back|back)\s+(?:a\s+|one\s+)?page(?:\s+please)?[?.! ]*$/i.test(lower)
  ) {
    const base = typeof cur === 'number' && cur >= 1 ? cur : 1;
    const target = Math.max(0, base - 1);
    return {
      intent: 'exact_pdf_page',
      requestedPdfPage: target,
      isNavigationCommand: true,
      resolutionSummary: `Resolved relative navigation to previous PDF page ${target}`,
    };
  }

  // 1. Explicit printed page request (e.g., "printed page 53", "book page numbered 53")
  const printedMatch = lower.match(
    /(?:printed|book|textbook)\s+page(?:\s+numbered)?\s+(\d{1,4})/
  );
  if (printedMatch) {
    const printedNum = Number(printedMatch[1]);
    return {
      intent: 'exact_printed_page',
      requestedPrintedPage: printedNum,
      isNavigationCommand: /^(?:go|open|jump|show|turn|take|move)\b/i.test(lower),
      resolutionSummary: `Resolved to exact printed textbook page ${printedNum}`,
    };
  }

  // 2. Page range request (e.g., "pages 66-69", "pages 66 to 68", "pp. 66-69")
  const rangeMatch = lower.match(/(?:pages?|pp\.?)\s*(\d{1,4})\s*(?:-|–|to)\s*(\d{1,4})/);
  if (rangeMatch) {
    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    return {
      intent: 'page_range',
      requestedRange: [lo, hi],
      isNavigationCommand: /^(?:go|open|jump|show|turn|take|move)\b/i.test(lower),
      resolutionSummary: `Resolved to PDF page range ${lo}–${hi}`,
    };
  }

  // 3. Explicit PDF/generic page request (e.g., "Explain page 67", "PDF page 67", "p. 67", "go to 67")
  const pdfPageMatch =
    lower.match(/(?:pdf\s+)?(?:page|pg\.?|p\.)\s*(\d{1,4})\b/) ||
    lower.match(/^(?:please\s+)?(?:go\s+to|open|jump\s+to|turn\s+to|show\s+me|take\s+me\s+to)\s+(?:pdf\s+)?(\d{1,4})\b[?.! ]*$/);
  if (pdfPageMatch) {
    const pdfNum = Number(pdfPageMatch[1]);
    return {
      intent: 'exact_pdf_page',
      requestedPdfPage: pdfNum,
      isNavigationCommand: /^(?:please\s+)?(?:go|open|jump|show|turn|take|move)\b/i.test(lower),
      resolutionSummary: `Resolved to exact PDF page ${pdfNum}`,
    };
  }

  // 4. Chapter request (e.g., "Summarize chapter 4", "open chapter 11")
  const chapterMatch = lower.match(/\bchapter\s+(\d{1,2})\b/);
  if (chapterMatch) {
    const chapterNum = chapterMatch[1];
    return {
      intent: 'chapter',
      requestedChapter: `Chapter ${chapterNum}`,
      isNavigationCommand: /^(?:please\s+)?(?:go|open|jump|show|turn|take|move)\b/i.test(lower),
      resolutionSummary: `Filtered corpus to Chapter ${chapterNum}`,
    };
  }

  // 4b. Explicit figure reference ("Figure 11.11", "Fig. 5", "open fig 23.23")
  const figMatch = query.match(/\b(?:figure|fig\.?)\s*(\d+(?:\.\d+)*)\b/i);
  if (figMatch) {
    return {
      intent: 'diagram',
      requestedFigureLabel: `Figure ${figMatch[1]}`,
      isNavigationCommand: /^(?:please\s+)?(?:go|open|jump|show|turn|take|move)\b/i.test(lower),
      resolutionSummary: `Located Figure ${figMatch[1]} in textbook`,
    };
  }

  // 4c. Explicit example reference ("Example 23.1", "Example 1.2")
  const exMatch = query.match(/\bexample\s+(\d+(?:\.\d+)*)\b/i);
  if (exMatch) {
    return {
      intent: 'semantic',
      requestedExampleLabel: `Example ${exMatch[1]}`,
      isNavigationCommand: /^(?:please\s+)?(?:go|open|jump|show|turn|take|move)\b/i.test(lower),
      resolutionSummary: `Located Example ${exMatch[1]} in textbook`,
    };
  }

  // 4d. Explicit section reference ("section 23.2.3", "topic 1.2.4", "open 11.2")
  const secMatch =
    query.match(/\b(?:section|sec\.?|topic)\s*(\d+(?:\.\d+)+)\b/i) ||
    query.match(/^(?:please\s+)?(?:go\s+to|open|jump\s+to|explain|teach)\s+(\d+(?:\.\d+)+)\b/i);
  if (secMatch) {
    return {
      intent: 'semantic',
      requestedSectionNumber: secMatch[1],
      isNavigationCommand: /^(?:please\s+)?(?:go|open|jump|show|turn|take|move)\b/i.test(lower),
      resolutionSummary: `Located section ${secMatch[1]} in textbook`,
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

function tokenizeRaw(text: string): string[] {
  const base = normalizeTextbookText(text)
    .toLowerCase()
    .replace(/[^a-z0-9+\-/\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));

  const expanded: string[] = [];
  for (const tok of base) {
    const trimmedTok = tok.replace(/^[/-]+|[/-]+$/g, '');
    if (!trimmedTok || trimmedTok.length <= 1 || STOP_WORDS.has(trimmedTok)) continue;
    expanded.push(trimmedTok);
    if (trimmedTok.includes('/') || trimmedTok.includes('-')) {
      for (const part of trimmedTok.split(/[/-]+/)) {
        if (part.length > 1 && !STOP_WORDS.has(part)) {
          expanded.push(part);
        }
      }
    }
  }
  return Array.from(new Set(expanded));
}

function tokenizeForIndex(text: string): Set<string> {
  const out = new Set<string>();
  const words = normalizeTextbookText(text)
    .toLowerCase()
    .replace(/[^a-z0-9+\-/\s]/g, ' ')
    .split(/\s+/);
  for (const w of words) {
    const clean = w.replace(/^[/-]+|[/-]+$/g, '');
    if (clean.length <= 1) continue;
    out.add(clean);
    const stem = stemToken(clean);
    if (stem.length > 1) out.add(stem);
    if (clean.includes('/') || clean.includes('-')) {
      for (const part of clean.split(/[/-]+/)) {
        if (part.length <= 1) continue;
        out.add(part);
        out.add(stemToken(part));
      }
    }
  }
  return out;
}

function buildQueryPhrases(rawQuery: string): string[] {
  const cleaned = normalizeTextbookText(rawQuery)
    .toLowerCase()
    .replace(/[^a-z0-9+\-\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = cleaned.split(' ').filter((w) => w.length > 1 && !STOP_WORDS.has(w));
  const phrases: string[] = [];
  for (let i = 0; i < words.length - 1; i++) {
    const bi = `${words[i]} ${words[i + 1]}`;
    if (bi.length >= 6) phrases.push(bi);
    if (i < words.length - 2) {
      const tri = `${words[i]} ${words[i + 1]} ${words[i + 2]}`;
      if (tri.length >= 10) phrases.push(tri);
    }
  }
  // Preserve hyphenated technical tokens such as "go-back-n", "stop-and-wait", "b+ tree"
  const hyphenMatches = cleaned.match(/\b[a-z0-9]+(?:-[a-z0-9]+)+\b/g) || [];
  for (const hm of hyphenMatches) {
    if (hm.length >= 5) phrases.push(hm);
  }
  return Array.from(new Set(phrases));
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isExerciseOrProblemChunk(chunk: DocumentChunk): boolean {
  const head = normalizeTextbookText(`${chunk.heading} ${chunk.text.slice(0, 140)}`);
  if (
    /^\s*(?:P\d+-\d+\.|Q\d+-\d+\.|E\d+-\d+\.|Problem\s+\d+|Exercise\s+\d+|Review\s+Questions?|Practice\s+Set|Questions?\s+for\s+Review|End[\s-]of[\s-]Chapter)/i.test(
      head
    )
  ) {
    return true;
  }
  return isExerciseOrQuizPage(chunk.text);
}

function isProblemsPage(page: TextbookPage): boolean {
  const fullText = page.passages
    .map((p) => `${p.heading || ''}\n${p.text || ''}`)
    .join('\n');
  const norm = normalizeTextbookText(fullText);
  const numberedProblemCount = (norm.match(/(?:^|\n|\s)[PQE]\d+-\d+\./g) || []).length;
  if (numberedProblemCount >= 2) return true;
  if (
    /(?:^|\n)\s*(?:review\s+questions|practice\s+set|exercises?|problems?|questions\s+for\s+review)\s*(?:$|\n)/im.test(
      norm
    )
  ) {
    return true;
  }
  return isExerciseOrQuizPage(fullText);
}

function isExampleChunk(chunk: DocumentChunk): boolean {
  const head = `${chunk.heading} ${chunk.text.slice(0, 160)}`;
  return /\b(?:example\s+\d+(?:\.\d+)*|for\s+example\b|worked\s+example|case\s+study|suppose\s+(?:we|a|that)\b)/i.test(
    head
  );
}

function isPrimaryDefinitionOrSectionHeading(chunk: DocumentChunk): boolean {
  return /^\s*(?:\d+(?:\.\d+)+\s+[A-Z]|Figure\s+\d+(?:\.\d+)*|Definition\b)/i.test(chunk.heading);
}

function normalizeHyphenSpacing(text: string): string {
  return normalizeTextbookText(text)
    .toLowerCase()
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSyntheticChapterLabel(chNorm: string): boolean {
  return !chNorm || /^(?:pdf\s+)?page\s+\d+$/i.test(chNorm) || /^module\s*$/i.test(chNorm);
}

function isSameLogicalChapter(a: string, b: string): boolean {
  if (isSyntheticChapterLabel(a) || isSyntheticChapterLabel(b)) return true;
  if (a.length < 6 || b.length < 6) return true;
  return a === b;
}

interface CachedChunkIndex {
  signature: string;
  chunks: DocumentChunk[];
  nonContentPages: Set<number>;
  exercisePages: Set<number>;
  contentChunks: DocumentChunk[];
  pageByNum: Map<number, TextbookPage>;
  chunksByPage: Map<number, DocumentChunk[]>;
  chunkMeta: Map<
    string,
    {
      headingNorm: string;
      chapterNorm: string;
      bodyNorm: string;
      headingTokens: string;
      bodyTokens: string;
      isExercise: boolean;
      isExample: boolean;
    }
  >;
  stemDf: Map<string, number>;
  totalContentPages: number;
}

const chunkIndexCache = new Map<string, CachedChunkIndex>();

function computeDocSignature(doc: Pick<AcademicDocument, 'id' | 'pages' | 'totalPdfPages'>): string {
  let passageCount = 0;
  let lastLen = 0;
  for (const p of doc.pages) {
    passageCount += p.passages.length;
    if (p.passages.length > 0) {
      lastLen = p.passages[p.passages.length - 1].text.length;
    }
  }
  return `${doc.id}:${doc.totalPdfPages}:${doc.pages.length}:${passageCount}:${lastLen}`;
}

function getOrBuildChunkIndex(
  doc: Pick<AcademicDocument, 'id' | 'title' | 'pages' | 'totalPdfPages'>,
  selected?: Set<number>
): CachedChunkIndex {
  const sig = computeDocSignature(doc) + (selected ? ':' + [...selected].join(',') : '');
  const cached = chunkIndexCache.get(doc.id);
  if (cached && cached.signature === sig) return cached;

  // Evict the previous large book before building its replacement.
  if (doc.pages.length > 200 || [...chunkIndexCache.values()].some(item => item.pageByNum.size > 200)) {
    chunkIndexCache.clear();
  }
  const chunks = chunkDocumentPages(doc.id, doc.pages, undefined, selected ? page => selected.has(page.pdfPage) : undefined);
  const pageByNum = new Map<number, TextbookPage>();
  const chunksByPage = new Map<number, DocumentChunk[]>();
  const nonContentPages = new Set<number>();
  const exercisePages = new Set<number>();

  for (const page of doc.pages) {
    if (selected && !selected.has(page.pdfPage)) continue;
    pageByNum.set(page.pdfPage, page);
    if (isProblemsPage(page)) {
      exercisePages.add(page.pdfPage);
    }
    if (isNonContentPageType(page.pageType)) {
      nonContentPages.add(page.pdfPage);
    } else if (!page.pageType) {
      const pageText = page.passages
        .map((p) => `${p.heading ? `${p.heading}\n` : ''}${p.text}`)
        .join('\n');
      const cls = classifyPdfPageType({
        pdfPage: page.pdfPage,
        totalPages: doc.totalPdfPages || doc.pages.length,
        text: pageText,
        section: page.section,
        chapter: page.chapter,
      });
      if (cls.isNonContent) nonContentPages.add(page.pdfPage);
    }
  }

  const chunkMeta = new Map<string, CachedChunkIndex['chunkMeta'] extends Map<string, infer V> ? V : never>();
  // Chunks are emitted in page order. Keep just one page's unique tokens for IDF.
  const stemDf = new Map<string, number>();
  const pageTokens = new Set<string>();
  let activePage: number | undefined;
  let contentPageCount = 0;

  for (const chunk of chunks) {
    const existingList = chunksByPage.get(chunk.pdfPage);
    if (existingList) existingList.push(chunk);
    else chunksByPage.set(chunk.pdfPage, [chunk]);

    const headingNorm = normalizeHyphenSpacing(chunk.heading);
    const chapterNorm = normalizeHyphenSpacing(chunk.chapter);
    const bodyNorm = normalizeHyphenSpacing(chunk.text);
    const headingTokens = tokenizeForIndex(`${chunk.heading} ${chunk.section}`);
    const bodyTokens = tokenizeForIndex(`${chunk.heading} ${chunk.text}`);

    chunkMeta.set(chunk.chunkId, {
      headingNorm,
      chapterNorm,
      bodyNorm,
      // Space delimiters preserve whole-token lookup without thousands of retained Sets.
      headingTokens: ' ' + [...headingTokens].join(' ') + ' ',
      bodyTokens: ' ' + [...bodyTokens].join(' ') + ' ',
      isExercise: isExerciseOrProblemChunk(chunk),
      isExample: isExampleChunk(chunk),
    });

    if (!nonContentPages.has(chunk.pdfPage)) {
      if (chunk.pdfPage !== activePage) {
        pageTokens.clear();
        activePage = chunk.pdfPage;
        contentPageCount++;
      }
      for (const token of bodyTokens) {
        if (pageTokens.has(token)) continue;
        pageTokens.add(token);
        stemDf.set(token, (stemDf.get(token) || 0) + 1);
      }
    }
  }

  const contentChunks = chunks.filter((c) => !nonContentPages.has(c.pdfPage));
  const totalContentPages = Math.max(1, contentPageCount);

  const built: CachedChunkIndex = {
    signature: sig,
    chunks,
    nonContentPages,
    exercisePages,
    contentChunks: contentChunks.length > 0 ? contentChunks : chunks,
    pageByNum,
    chunksByPage,
    chunkMeta,
    stemDf,
    totalContentPages,
  };

  if (chunkIndexCache.size >= 2) {
    const oldest = chunkIndexCache.keys().next().value;
    if (oldest) chunkIndexCache.delete(oldest);
  }
  chunkIndexCache.set(doc.id, built);
  return built;
}

// Scan all page text before building costly token metadata. Keep original
// page numbers and passage IDs, including the pages around strong matches.
function shortlist(pages: TextbookPage[], query: string, current?: number) {
  const terms = [...new Set(tokenizeRaw(query).map(stemToken))].filter(t => t.length > 1);
  if (!terms.length || terms.length > 24) return;
  const phrases = buildQueryPhrases(query).slice(0, 8);
  const ranked = [];
  for (const page of pages) {
    if (isNonContentPageType(page.pageType)) continue;
    const body = page.passages.map(p => [p.heading, p.text, p.diagramCaption, p.tableRows?.join(' ')].join(' ')).join(' ').toLowerCase();
    let score = 0;
    for (const term of terms) if (body.includes(term)) score++;
    if (!score) continue;
    for (const phrase of phrases) if (body.includes(phrase)) score += 4;
    ranked.push({page:page.pdfPage, score});
  }
  if (!ranked.length) return;
  ranked.sort((a,b) => b.score - a.score);
  const selected = new Set<number>();
  if (current) selected.add(current);
  for (const {page} of ranked.slice(0,32)) selected.add(page);
  for (const {page} of ranked.slice(0,8)) {
    selected.add(page - 1);
    selected.add(page + 1);
  }
  return selected;
}

function getIdf(index: CachedChunkIndex, token: string): number {
  if (index.totalContentPages <= 4) return 1.25;
  const stem = stemToken(token);
  const df = Math.max(index.stemDf.get(token) || 0, index.stemDf.get(stem) || 0);
  if (df === 0) return 1.0;
  return Math.max(0.35, Math.log((index.totalContentPages + 1) / (df + 0.5)) + 0.35);
}

function countOccurrences(haystack: string, token: string): number {
  const esc = escapeRegex(token);
  const pat = token.length <= 4 ? new RegExp(`\\b${esc}\\b`, 'gi') : new RegExp(esc, 'gi');
  return (haystack.match(pat) || []).length;
}

function compilePhraseTests(queryPhrases: string[]) {
  const tests: Array<(text: string) => boolean> = [];
  for (const phrase of queryPhrases) {
    const parts = phrase.split(/[\s-]+/).filter(Boolean).map(escapeRegex);
    if (parts.length === 0) continue;
    const pat = new RegExp(`\\b${parts.join('[\\s-]+')}\\b`, 'i');
    // Match singular/plural variant of the last word too (e.g. "network topologies" -> "network topology")
    const lastPart = phrase.split(/[\s-]+/).filter(Boolean).at(-1) || '';
    const lastStem = stemToken(lastPart);
    const stemParts = parts.slice(0, -1).concat(lastStem ? [escapeRegex(lastStem) + '[a-z]{0,3}'] : []);
    const stemPat = stemParts.length >= 2 ? new RegExp(`\\b${stemParts.join('[\\s-]+')}\\b`, 'i') : null;
    const testPat = (txt: string) => pat.test(txt) || Boolean(stemPat && stemPat.test(txt));
    tests.push(testPat);
  }
  return tests;
}

function scoreChunk(
  chunk: DocumentChunk,
  queryTokens: string[],
  phraseTests: ReturnType<typeof compilePhraseTests>,
  index: CachedChunkIndex,
  boostDiagram: boolean,
  asksComparison: boolean,
  asksExercise: boolean,
  asksExample: boolean,
  normalizedQueryLower = ''
): number {
  if (queryTokens.length === 0) return 0;
  const meta = index.chunkMeta.get(chunk.chunkId);
  if (!meta) return 0;

  const isVisionDiagramChunk = chunk.contentType === 'diagram';
  let totalWeight = 0;
  let score = 0;
  let matchedDistinct = 0;

  for (const token of queryTokens) {
    const stem = stemToken(token);
    const idf = getIdf(index, token);
    totalWeight += idf;

    const inHeadingExact = meta.headingTokens.includes(' ' + token + ' ');
    const inHeadingStem = !inHeadingExact && stem.length > 1 && meta.headingTokens.includes(' ' + stem + ' ');
    const inBodyExact = meta.bodyTokens.includes(' ' + token + ' ');
    const inBodyStem = !inBodyExact && stem.length > 1 && meta.bodyTokens.includes(' ' + stem + ' ');
    const inChapter =
      meta.chapterNorm.includes(token) || (stem.length > 3 && meta.chapterNorm.includes(stem));

    let tokenScore = 0;
    if (inHeadingExact) tokenScore += 4.2;
    else if (inHeadingStem) tokenScore += 3.5;

    if (inChapter) tokenScore += 1.2;

    if (inBodyExact || inBodyStem) {
      const needle = inBodyExact ? token : stem;
      const occurrences = countOccurrences(meta.bodyNorm, needle);
      // Dampen generic AI-generated diagram descriptions slightly on conceptual queries
      const bodyWeight = isVisionDiagramChunk && !boostDiagram ? 0.6 : 1.0;
      tokenScore += Math.min(3.8, 1.3 + occurrences * 0.48) * bodyWeight;
    }

    if (tokenScore > 0) {
      matchedDistinct++;
      score += tokenScore * idf;
    }
  }

  // Reward multi-term coverage so a chunk covering BOTH "network" AND "topology" beats one mentioning only "network"
  if (queryTokens.length >= 2 && matchedDistinct > 1) {
    const coverageRatio = matchedDistinct / queryTokens.length;
    score *= 1 + coverageRatio * 0.65;
  }

  // Dynamic phrase / hyphenated-term boost (subject-agnostic across all textbooks)
  for (const testPat of phraseTests) {
    if (testPat(meta.headingNorm)) {
      score += 7.5;
    } else if ((!isVisionDiagramChunk || boostDiagram) && testPat(meta.bodyNorm)) {
      score += 4.2;
    } else if (testPat(meta.chapterNorm)) {
      score += 2.2;
    }
  }

  // Boost primary section/figure definitions slightly over generic prose or "versus" comparison pages
  if (isPrimaryDefinitionOrSectionHeading(chunk) && matchedDistinct >= 1) {
    score *= 1.18;
  }
  if (!asksComparison && /\b(?:versus|vs\.?)\b/i.test(chunk.heading) && matchedDistinct >= 1) {
    score *= 0.72;
  }
  if (asksExample && meta.isExample && matchedDistinct >= 1) {
    score *= 1.35;
  }

  // Boost diagrams when visual intent is requested
  if (boostDiagram && (chunk.contentType === 'diagram' || Boolean(chunk.diagramUrl))) {
    score += 4.5;
  }

  // Penalize end-of-chapter problems, homework, exercises, and problem pages unless explicitly asked
  if (!asksExercise && (meta.isExercise || index.exercisePages.has(chunk.pdfPage))) {
    score *= 0.22;
  }
  if (/^\s*summary\b|\bkey\s+terms\b|\bpractice\s+set\b/i.test(chunk.heading)) {
    score *= 0.55;
  }

  // Tiny exact-query match boost for multi-word titles
  if (normalizedQueryLower.length >= 5 && meta.headingNorm.includes(normalizedQueryLower)) {
    score += 5.0;
  }

  return Number((score / Math.max(1, totalWeight)).toFixed(3));
}

/**
 * Resolves the main topic/heading of the currently opened PDF page so deictic prompts
 * like "Explain the main things from this topic" read the actual active topic from the book.
 */
export function resolveActiveTopicFromPage(
  doc: Pick<AcademicDocument, 'id' | 'title' | 'pages' | 'totalPdfPages'> & {
    figures?: ExtractedFigure[];
  },
  pdfPage: number
): string {
  const page = doc.pages.find((p) => p.pdfPage === pdfPage);
  if (!page) return '';

  const parts: string[] = [];
  const section = normalizeTextbookText(page.section || '').trim();
  const isNoisyHeader =
    !section ||
    /^page\s+\d+$/i.test(section) ||
    /^bcs\d+$/i.test(section) ||
    /^pdf\s+page\s+\d+$/i.test(section) ||
    /\bpart\s+[ivx]+\b/i.test(section) && section.length < 36;

  if (!isNoisyHeader) parts.push(section.slice(0, 120));

  for (const ps of page.passages.slice(0, 4)) {
    const h = normalizeTextbookText(ps.heading || '').trim();
    if (h && h.length >= 4 && h.length <= 120 && !/^page\s+\d+$/i.test(h)) {
      parts.push(h);
    }
    if (ps.diagramCaption) {
      parts.push(normalizeTextbookText(ps.diagramCaption).slice(0, 100));
    }
  }

  if (doc.figures && doc.figures.length > 0) {
    for (const f of doc.figures.filter((fig) => fig.pdfPage === pdfPage).slice(0, 2)) {
      if (f.caption) parts.push(normalizeTextbookText(f.caption).slice(0, 100));
    }
  }

  const combined = Array.from(new Set(parts))
    .join(' ')
    // Strip figure/table/example numbering labels so deictic lookups search by topic, not "Figure 5"
    .replace(/\b(?:figure|fig\.?|table|example|section|sec\.?)\s*\d+(?:\.\d+)*\b/gi, ' ');
  const tokens = tokenizeRaw(combined).slice(0, 6);
  return tokens.join(' ');
}

export interface RetrievalOptions {
  boundedSearch?: boolean;
  maxChunks?: number;
  expandAdjacentPages?: boolean;
  excludePagesForExpansion?: number[];
}

export interface RetrievalResult {
  vectorCandidates?: DocumentChunk[];
  resolution: ExtendedRagResolution;
  chunks: DocumentChunk[];
  citations: RagCitation[];
}

export function retrieveEvidence(
  query: string,
  activeDocument: Pick<AcademicDocument, 'id' | 'title' | 'pages' | 'totalPdfPages'> & {
    figures?: ExtractedFigure[];
  },
  currentPdfPage?: number,
  options?: RetrievalOptions
): RetrievalResult {
  const maxChunks = options?.maxChunks ?? 6;
  const expandAdjacentPages = Boolean(options?.expandAdjacentPages);
  const excludeSet = new Set(options?.excludePagesForExpansion || []);

  const resolution = parseRagQuery(query, {
    currentPdfPage,
    totalPdfPages: activeDocument.totalPdfPages || activeDocument.pages.length,
  });
  // Explicit page requests need no global vocabulary or scoring metadata.
  const exact = ['exact_pdf_page','exact_printed_page','page_range'].includes(resolution.intent);
  const selected = options?.boundedSearch && resolution.intent === 'semantic' && activeDocument.pages.length > 200
    ? shortlist(activeDocument.pages, query, currentPdfPage) : undefined;
  const index = exact ? undefined : getOrBuildChunkIndex(activeDocument, selected);
  const allChunks = index?.chunks ?? chunkDocumentPages(activeDocument.id, activeDocument.pages, undefined, page => {
    if (resolution.intent === 'exact_pdf_page') return page.pdfPage === resolution.requestedPdfPage;
    if (resolution.intent === 'exact_printed_page') return page.printedPage === resolution.requestedPrintedPage;
    const range = resolution.requestedRange;
    return !!range && page.pdfPage >= range[0] && page.pdfPage <= range[1];
  });
  const queryTokens = tokenizeRaw(query);
  const queryPhrases = buildQueryPhrases(query);
  const asksComparison = /\b(compare|comparison|versus|vs\.?|difference|differences|differentiate|distinguish|contrast)\b/i.test(
    query
  );
  const asksExercise = /\b([pqe]\d+-\d+|problem|exercise|review\s+question|homework|practice\s+set)\b/i.test(
    query
  );
  const asksExample = /\b(example|examples|worked\s+example|real[\s-]world|illustration|case\s+study)\b/i.test(
    query
  );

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
    matched = inRange.slice(0, Math.max(6, maxChunks)).map((chunk) => ({ chunk, score: 0.95 }));
  } else if (!index) {
    return {resolution,chunks:[],citations:[]};
  } else if (resolution.intent === 'chapter' && resolution.requestedChapter) {
    const needle = resolution.requestedChapter.toLowerCase();
    const inChapter = index.contentChunks.filter((c) => c.chapter.toLowerCase().includes(needle));
    if (inChapter.length === 0) {
      return {
        resolution: {
          ...resolution,
          pageNotFound: true,
          resolutionSummary: `${resolution.requestedChapter} could not be located in "${activeDocument.title}".`,
        },
        chunks: [],
        citations: [],
      };
    }
    matched = inChapter.slice(0, Math.max(6, maxChunks)).map((chunk) => ({ chunk, score: 0.92 }));
  } else if (resolution.requestedFigureLabel) {
    const figNumMatch = resolution.requestedFigureLabel.match(/(\d+(?:\.\d+)*)/);
    const figPat = figNumMatch
      ? new RegExp(`\\b(?:figure|fig\\.?)\\s*${escapeRegex(figNumMatch[1])}(?![0-9.])`, 'i')
      : null;
    const matchedPages = new Set<number>();
    for (const f of activeDocument.figures || []) {
      if (figPat && (figPat.test(f.figureNumber || '') || figPat.test(f.caption || ''))) {
        matchedPages.add(f.pdfPage);
      }
    }
    if (figPat) {
      for (const c of index.contentChunks) {
        if (figPat.test(c.heading) || figPat.test(c.text)) {
          matchedPages.add(c.pdfPage);
        }
      }
    }
    if (matchedPages.size === 0) {
      return {
        resolution: {
          ...resolution,
          pageNotFound: true,
          resolutionSummary: `${resolution.requestedFigureLabel} was not found in "${activeDocument.title}".`,
        },
        chunks: [],
        citations: [],
      };
    }
    const sortedPages = Array.from(matchedPages).sort((a, b) => a - b);
    const targetPage = sortedPages[0];
    const targetChunks = index.chunksByPage.get(targetPage) || [];
    matched = targetChunks.slice(0, maxChunks).map((chunk) => ({ chunk, score: 0.98 }));
    resolution.resolutionSummary = `Located ${resolution.requestedFigureLabel} on PDF p.${targetPage}`;
  } else if (resolution.requestedExampleLabel) {
    const exNum = resolution.requestedExampleLabel.match(/(\d+(?:\.\d+)*)/)?.[1];
    const exPat = exNum
      ? new RegExp(`\\bexample\\s+${escapeRegex(exNum)}(?![0-9.])`, 'i')
      : null;
    const hits = exPat
      ? index.contentChunks.filter((c) => exPat.test(c.heading) || exPat.test(c.text))
      : [];
    if (hits.length > 0) {
      const targetPage = hits[0].pdfPage;
      const pageChunks = index.chunksByPage.get(targetPage) || hits;
      matched = pageChunks.slice(0, maxChunks).map((chunk) => ({ chunk, score: 0.97 }));
      resolution.resolutionSummary = `Located ${resolution.requestedExampleLabel} on PDF p.${targetPage}`;
    }
  } else if (resolution.requestedSectionNumber) {
    const secPat = new RegExp(`(?:^|\\s)${escapeRegex(resolution.requestedSectionNumber)}(?![0-9.])`);
    const headingHits = index.contentChunks.filter(
      (c) => secPat.test(c.heading) || secPat.test(c.section)
    );
    if (headingHits.length > 0) {
      const targetPage = headingHits[0].pdfPage;
      const anchorChunks = index.chunksByPage.get(targetPage) || headingHits;
      matched = anchorChunks.slice(0, maxChunks).map((chunk) => ({ chunk, score: 0.96 }));
      resolution.resolutionSummary = `Located section ${resolution.requestedSectionNumber} on PDF p.${targetPage}`;
    }
  }

  // General semantic / IDF-ranked retrieval across the ENTIRE uploaded textbook
  if (matched.length === 0 && index) {
    const boostDiagram = resolution.intent === 'diagram';
    const normalizedQueryLower = normalizeHyphenSpacing(query);
    const hasDeicticPageRef =
      /\b(this\s+page|current\s+page|this\s+diagram|this\s+topic|this\s+section|this\s+concept|on\s+this\s+page|here|above)\b/i.test(
        query
      );

    // If the user asks about "this topic" / "this page" with minimal topic words, inspect the active page's topic
    let effectiveTokens = queryTokens;
    let effectivePhrases = queryPhrases;
    if (hasDeicticPageRef && currentPdfPage && queryTokens.length <= 2) {
      const pageTopic = resolveActiveTopicFromPage(activeDocument, currentPdfPage);
      if (pageTopic) {
        effectiveTokens = Array.from(new Set([...queryTokens, ...tokenizeRaw(pageTopic)]));
        effectivePhrases = Array.from(new Set([...queryPhrases, ...buildQueryPhrases(pageTopic)]));
      }
    }

    // Score matching figures across the ENTIRE document so diagram pages rank accurately
    const figBonusByPage = new Map<number, number>();
    if (activeDocument.figures && effectiveTokens.length > 0) {
      for (const fig of activeDocument.figures) {
        if (index.nonContentPages.has(fig.pdfPage)) continue;
        // Prefer caption + figure number + subject + keywords (skip noisy long prose descriptions unless visual query)
        const figText = normalizeHyphenSpacing(
          boostDiagram
            ? `${fig.figureNumber || ''} ${fig.caption} ${fig.subject || ''} ${fig.description} ${(fig.keywords || []).join(' ')}`
            : `${fig.figureNumber || ''} ${fig.caption} ${fig.subject || ''} ${(fig.keywords || []).join(' ')}`
        );
        const figTokens = tokenizeForIndex(figText);
        let figHitWeight = 0;
        for (const tok of effectiveTokens) {
          const st = stemToken(tok);
          if (figTokens.has(tok) || figTokens.has(st)) {
            figHitWeight += getIdf(index, tok);
          }
        }
        if (figHitWeight > 0) {
          figBonusByPage.set(
            fig.pdfPage,
            Math.max(figBonusByPage.get(fig.pdfPage) || 0, Math.min(3.5, figHitWeight * 0.65))
          );
        }
      }
    }

    const phraseTests = compilePhraseTests(effectivePhrases);
    const scored = index.contentChunks
      .map((chunk) => {
        let s = scoreChunk(
          chunk,
          effectiveTokens,
          phraseTests,
          index,
          boostDiagram,
          asksComparison,
          asksExercise,
          asksExample,
          normalizedQueryLower
        );
        const figBonus = figBonusByPage.get(chunk.pdfPage) || 0;
        if (figBonus > 0 && s > 0) {
          s += figBonus * (boostDiagram ? 1.4 : 0.65);
        }
        // Boost currently viewed page when user explicitly references "this page" / "this topic" / "here"
        if (currentPdfPage && chunk.pdfPage === currentPdfPage && hasDeicticPageRef) {
          s += 4.0;
        }
        // In non-exercise queries, keep problem pages heavily suppressed even after phrase/fig bonuses
        if (!asksExercise && (index.exercisePages.has(chunk.pdfPage) || index.chunkMeta.get(chunk.chunkId)?.isExercise)) {
          s *= 0.3;
        }
        // Slight preference for unread pages when a follow-up requests additional material
        if (excludeSet.size > 0 && excludeSet.has(chunk.pdfPage)) {
          s *= 0.8;
        }
        return { chunk, score: Number(s.toFixed(3)) };
      })
      .filter((entry) => entry.score > 0.25)
      .sort((a, b) => b.score - a.score);

    // Pick diverse top pages while preserving the highest-scoring anchor chunk at index 0
    const picked: Array<{ chunk: DocumentChunk; score: number }> = [];
    const seenIds = new Set<string>();
    const countByPage = new Map<number, number>();

    const initialLimit = expandAdjacentPages ? Math.max(4, Math.min(6, maxChunks)) : maxChunks;
    for (const item of scored) {
      if (picked.length >= initialLimit) break;
      const pc = countByPage.get(item.chunk.pdfPage) || 0;
      // Allow up to 2 top hits on the primary anchor page, 1-2 per other page for breadth
      const maxPerPage = picked.length === 0 || item.chunk.pdfPage === picked[0]?.chunk.pdfPage ? 3 : 2;
      if (pc >= maxPerPage) continue;
      picked.push(item);
      seenIds.add(item.chunk.chunkId);
      countByPage.set(item.chunk.pdfPage, pc + 1);
    }

    matched = picked;

    // Expand anchor page + adjacent continuation pages (same chapter) to capture complete paragraphs, diagrams & examples
    if (expandAdjacentPages && matched.length > 0 && matched.length < maxChunks) {
      const anchorChunk = matched[0].chunk;
      const anchorChapter = normalizeHyphenSpacing(anchorChunk.chapter || '').slice(0, 32);
      const expansionPages = [anchorChunk.pdfPage, anchorChunk.pdfPage + 1, anchorChunk.pdfPage - 1, anchorChunk.pdfPage + 2];

      // Priority 1: include diagram & example chunks on the anchor page and adjacent continuation pages
      for (const pageNo of expansionPages) {
        if (matched.length >= maxChunks) break;
        if (index.nonContentPages.has(pageNo)) continue;
        const pageChunks = index.chunksByPage.get(pageNo) || [];
        if (pageChunks.length === 0) continue;
        if (pageNo !== anchorChunk.pdfPage && anchorChapter.length >= 6) {
          const chNorm = normalizeHyphenSpacing(pageChunks[0].chapter || '').slice(0, 32);
          if (!isSameLogicalChapter(anchorChapter, chNorm)) continue;
        }
        for (const ch of pageChunks) {
          if (matched.length >= maxChunks) break;
          if (seenIds.has(ch.chunkId)) continue;
          const m = index.chunkMeta.get(ch.chunkId);
          if (!m || m.isExercise) continue;
          const isHighValue =
            ch.contentType === 'diagram' ||
            Boolean(ch.diagramUrl) ||
            ch.contentType === 'definition' ||
            ch.contentType === 'table' ||
            ch.contentType === 'equation' ||
            m.isExample;
          if (isHighValue) {
            matched.push({ chunk: ch, score: Number((matched[0].score * 0.85).toFixed(3)) });
            seenIds.add(ch.chunkId);
          }
        }
      }

      // Priority 2: fill remaining budget with core prose paragraphs from anchor page + immediate next page
      for (const pageNo of [anchorChunk.pdfPage, anchorChunk.pdfPage + 1]) {
        if (matched.length >= maxChunks) break;
        if (index.nonContentPages.has(pageNo)) continue;
        const pageChunks = index.chunksByPage.get(pageNo) || [];
        for (const ch of pageChunks) {
          if (matched.length >= maxChunks) break;
          if (seenIds.has(ch.chunkId)) continue;
          const m = index.chunkMeta.get(ch.chunkId);
          if (!m || m.isExercise) continue;
          if (ch.text.trim().length >= 30) {
            matched.push({ chunk: ch, score: Number((matched[0].score * 0.75).toFixed(3)) });
            seenIds.add(ch.chunkId);
          }
        }
      }
    }

    // If user is asking about "this topic"/"this page" with zero lexical hits, stay grounded on the open page
    if (matched.length === 0 && hasDeicticPageRef && currentPdfPage) {
      const currentPageChunks = (index.chunksByPage.get(currentPdfPage) || []).filter(
        (c) => c.text.trim().length > 0 && !/No embedded text layer|Blank or divider page/i.test(c.text)
      );
      if (currentPageChunks.length > 0) {
        matched = currentPageChunks.slice(0, maxChunks).map((chunk, idx) => ({
          chunk,
          score: Number((0.92 - idx * 0.02).toFixed(2)),
        }));
      }
    }

    // Broad exam-prediction / overview fallback with no direct topic hits
    if (
      matched.length === 0 &&
      /\b(vtu|exam|predict|prediction|important|expected|likely|question|questions|summarize|summary|overview|quiz|revise|revision|marks?)\b/i.test(
        query
      )
    ) {
      const currentPageChunks = currentPdfPage
        ? allChunks.filter((c) => c.pdfPage === currentPdfPage)
        : [];
      const remaining = index.contentChunks.filter((c) => c.pdfPage !== currentPdfPage);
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

  return { resolution, chunks, citations, ...(options?.boundedSearch && index ? {vectorCandidates:index.chunks} : {}) };
}

export function verifyCitations(
  citations: RagCitation[],
  retrievedChunks: DocumentChunk[]
): RagCitation[] {
  const validChunkIds = new Set(retrievedChunks.map((c) => c.chunkId));
  return citations.filter((citation) => validChunkIds.has(citation.chunkId));
}

/**
 * Retrieves additional unread chunks from pages adjacent to previously cited pages
 * in the same chapter/topic so deepening follow-ups ("continue", "example", "more")
 * always bring in fresh textbook material instead of repeating prior excerpts.
 */
export function getAdditionalTopicChunks(
  activeDocument: Pick<AcademicDocument, 'id' | 'title' | 'pages' | 'totalPdfPages'> & {
    figures?: ExtractedFigure[];
  },
  anchorPages: number[],
  excludeChunkIds: Set<string>,
  excludePages: Set<number>,
  limit = 4
): DocumentChunk[] {
  if (anchorPages.length === 0 || limit <= 0) return [];
  const index = getOrBuildChunkIndex(activeDocument);
  const maxAnchor = Math.max(...anchorPages);
  const minAnchor = Math.min(...anchorPages);
  const anchorChunk = (index.chunksByPage.get(maxAnchor) || [])[0];
  const anchorChapter = normalizeHyphenSpacing(anchorChunk?.chapter || '').slice(0, 32);

  const candidatePages = [
    maxAnchor + 1,
    maxAnchor + 2,
    maxAnchor + 3,
    minAnchor - 1,
    ...anchorPages,
  ];
  const seenPages = new Set<number>();
  const added: DocumentChunk[] = [];

  for (const pn of candidatePages) {
    if (added.length >= limit) break;
    if (seenPages.has(pn) || pn < 1 || index.nonContentPages.has(pn)) continue;
    seenPages.add(pn);
    const pageChunks = index.chunksByPage.get(pn) || [];
    if (pageChunks.length === 0) continue;
    if (!anchorPages.includes(pn) && anchorChapter.length >= 6) {
      const chNorm = normalizeHyphenSpacing(pageChunks[0].chapter || '').slice(0, 32);
      if (!isSameLogicalChapter(anchorChapter, chNorm)) continue;
    }
    if (!anchorPages.includes(pn) && index.exercisePages.has(pn)) continue;

    // On unread continuation pages, always grab chunks. On previously cited pages, only fill in remaining slots.
    const isUnreadPage = !excludePages.has(pn);
    const sorted = [...pageChunks]
      .filter((c) => !excludeChunkIds.has(c.chunkId) && c.text.trim().length >= 30)
      .sort((a, b) => {
        const ma = index.chunkMeta.get(a.chunkId);
        const mb = index.chunkMeta.get(b.chunkId);
        const rank = (c: DocumentChunk, m: typeof ma) =>
          (m?.isExample ? 4 : 0) +
          (c.contentType === 'diagram' || c.diagramUrl ? 3 : 0) +
          (c.contentType === 'definition' || c.contentType === 'table' || c.contentType === 'equation' ? 2 : 0) +
          (isUnreadPage ? 2 : 0) -
          (m?.isExercise ? 10 : 0);
        return rank(b, mb) - rank(a, ma);
      });

    for (const c of sorted) {
      if (added.length >= limit) break;
      const m = index.chunkMeta.get(c.chunkId);
      if (m?.isExercise) continue;
      added.push(c);
      excludeChunkIds.add(c.chunkId);
    }
  }

  return added;
}

export function formatEvidenceBlock(chunks: DocumentChunk[]): string {
  return chunks
    .map((c) => {
      const printedPart = c.printedLabel
        ? ` | Printed Page: ${c.printedLabel}`
        : ' | Printed Page: unmapped';
      const typePart = c.contentType ? ` content_type="${c.contentType}"` : '';
      return `<document_evidence chunk_id="${c.chunkId}" pdf_page="${c.pdfPage}"${printedPart}${typePart} chapter="${c.chapter}" heading="${c.heading}">
${c.text}
</document_evidence>`;
    })
    .join('\n\n');
}
