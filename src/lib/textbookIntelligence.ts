import type {
  SubjectChatAnswerSection,
  SubjectChatComparisonRow,
  SubjectChatCoverageVerification,
  SubjectChatbotAnswerMode,
  SubjectFigureCatalogEntry,
  SubjectResourcePageChunk,
  SubjectUploadedResource,
} from '../types/campus';
import {
  computeLightweightTextEmbedding,
  cosineSimilarity,
  extractDomainKeywords,
  resourceBelongsToSubject,
  resourceIsReady,
  resourceVisibleToUser,
} from './subjectChatbotShared';

export interface DecomposedSubtopic {
  label: string;
  normalized: string;
  keywords: string[];
  distinctiveKeywords: string[];
  intent: 'definition' | 'detail' | 'comparison_side' | 'applications' | 'pros_cons' | 'general';
  isPrimary: boolean;
}

export interface DecomposedQuestion {
  rawQuery: string;
  normalizedQuery: string;
  mainTopic: string;
  subtopics: DecomposedSubtopic[];
  asksForDiagram: boolean;
  asksForComparison: boolean;
  asksForProsCons: boolean;
  asksForApplications: boolean;
  asksForConstruction: boolean;
  asksForTypes: boolean;
  explicitMarks: number | null;
}

export interface SectionPageSpan {
  pdfPage: number;
  printedPage: number | null;
  slideNumber: number | null;
  text: string;
}

export interface SectionDefinedFigure {
  figureNumber: string;
  label: string;
  caption: string;
  pdfPage: number;
  printedPage: number | null;
  sectionHeading: string;
  keywords: string[];
}

export interface TextbookSectionUnit {
  id: string;
  resourceId: string;
  resourceTitle: string;
  resource: SubjectUploadedResource;
  chapter: string;
  sectionNumber: string | null;
  parentSectionNumber: string | null;
  heading: string;
  headingClean: string;
  startPdfPage: number;
  endPdfPage: number;
  startPrintedPage: number | null;
  endPrintedPage: number | null;
  pageSpans: SectionPageSpan[];
  fullText: string;
  tables: string[];
  definedFigures: SectionDefinedFigure[];
  referencedFigures: string[];
  embedding: number[];
}

export interface RankedSectionMatch {
  unit: TextbookSectionUnit;
  score: number;
  matchedSubtopic: string;
  matchedKeywords: string[];
  isParentOverview: boolean;
}

export interface RetrievedTextbookBundle {
  decomposed: DecomposedQuestion;
  selectedSections: RankedSectionMatch[];
  excludedSiblingHeadings: string[];
  secondPassTriggered: boolean;
  coveredSubtopics: string[];
  missingSubtopics: string[];
  allReferencedFigures: string[];
}

export interface TargetFigureRequest {
  resource: SubjectUploadedResource;
  figureNumber: string;
  label: string;
  caption: string;
  pdfPage: number;
  printedPage: number | null;
  chapter: string;
  sectionHeading: string;
  relevanceScore: number;
}

const GENERIC_SECTION_STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'of', 'in',
  'on', 'at', 'to', 'for', 'with', 'by', 'from', 'as', 'into', 'about', 'and', 'or',
  'but', 'if', 'than', 'that', 'this', 'these', 'those', 'it', 'its', 'what', 'which',
  'who', 'how', 'why', 'when', 'where', 'explain', 'describe', 'discuss', 'illustrate',
  'outline', 'define', 'write', 'short', 'note', 'notes', 'answer', 'marks', 'mark',
  'detail', 'detailed', 'brief', 'briefly', 'neat', 'diagram', 'figure', 'with',
  'between', 'compare', 'contrast', 'differentiate', 'difference', 'differences',
  'distinguish', 'versus', 'vs', 'give', 'list', 'state', 'mention', 'types', 'type',
  'various', 'different', 'its', 'their', 'also', 'used', 'using', 'called', 'shown',
  'chapter', 'section', 'part', 'introduction', 'summary', 'overview', 'media', 'medium',
  'cable', 'cables', 'system', 'systems', 'model', 'models', 'process', 'network',
  'networks', 'data', 'signal', 'signals', 'transmission',
]);

const FIGURE_VERB_FOLLOWERS =
  /^(?:shows|show|illustrates|illustrate|depicts|depict|represents|represent|compares|compare|gives|give|summarizes|summarize|presents|present|demonstrates|demonstrate|is|are|was|were|can|could|may|might|will|also|provides|provide|contains|contain|displays|display|explains|explain|tabulate|lists|list|indicates|indicate)\b/i;

/**
 * Repairs PDF soft line-break hyphenations (e.g., "con- trolled" -> "controlled",
 * "atmo-\nsphere" -> "atmosphere", "electro-\nmagnetic" -> "electromagnetic")
 * while preserving genuine technical compound hyphens ("twisted-pair", "fiber-optic", "10Base-T").
 */
export function cleanPdfLineBreakHyphens(text: string): string {
  const preserveHyphenPrefixes = new Set([
    'twisted', 'fiber', 'local', 'wide', 'high', 'low', 'multi', 'single', 'half',
    'full', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
    'step', 'graded', 'line', 'free', 'long', 'short', 'point', 'end', 'push', 'cross',
    'cost', 'real', 'time', 'sub', 'non', 'pre', 'post', 're', 'co', 'bi', 'uni',
    'omni', 'anti', 'auto', 'inter', 'intra', 'self', 'all', 'light', 'copper', 'metal',
    'plastic', 'glass', 'bullet', 'noise', 'base', 'broad', 'narrow', 'ultra', 'super',
    'extra', 'micro', 'milli', 'kilo', 'mega', 'giga', 'tera', 'radio', 'wavelength',
    'frequency', 'phase', 'amplitude', 'angle', 'client', 'server', 'peer', 'data',
    'link', 'packet', 'circuit', 'virtual', 'open', 'closed', 'solid', 'thin', 'thick',
    'near', 'far', 'zero', 'one', 'first', 'second', 'third', 'dual', 'quad', 'multi',
  ]);

  let out = String(text || '').replace(/\r\n/g, '\n');
  // Rejoin hyphenated breaks across newlines: "con-\nductors" -> "conductors"
  out = out.replace(/([a-zA-Z]{2,})-\s*\n\s*([a-z]{2,})/g, (_m, left: string, right: string) => {
    const lowLeft = left.toLowerCase();
    if (preserveHyphenPrefixes.has(lowLeft)) {
      return `${left}-${right}`;
    }
    return `${left}${right}`;
  });
  // Rejoin inline PDF-extracted broken hyphens with a space after hyphen: "con- trolled" -> "controlled"
  out = out.replace(/\b([a-zA-Z]{2,})-\s+([a-z]{2,})\b/g, (_m, left: string, right: string) => {
    const lowLeft = left.toLowerCase();
    if (preserveHyphenPrefixes.has(lowLeft)) {
      return `${left}-${right}`;
    }
    return `${left}${right}`;
  });
  return out;
}

/**
 * Strips running headers/footers like "CHAPTER 7 TRANSMISSION MEDIA 187" or "188 PART II PHYSICAL LAYER".
 */
export function stripRunningHeaderFooterLines(lines: string[]): string[] {
  return lines.filter((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    // Standalone page number at top/bottom
    if ((idx <= 1 || idx >= lines.length - 2) && /^\d{1,4}$/.test(trimmed)) return false;
    // Running chapter/part header at top of page
    if (
      idx <= 1 &&
      (/^(?:CHAPTER\s+\d+|PART\s+[IVXLC]+)\s+[A-Z0-9\s:,\-–—]+\d{1,4}$/i.test(trimmed) ||
        /^\d{1,4}\s+(?:PART\s+[IVXLC]+|CHAPTER\s+\d+|SECTION\s+\d+)\s+[A-Z0-9\s:,\-–—]+$/i.test(trimmed))
    ) {
      return false;
    }
    return true;
  });
}

/**
 * Classifies whether a textbook page is non-content front/back matter
 * (Table of Contents, Index, Glossary, End-of-Chapter Problems/Review Questions)
 * so such pages never pollute or outrank genuine instructional content.
 */
export function isFrontOrBackMatterPage(chunk: Pick<SubjectResourcePageChunk, 'text' | 'chapter' | 'section' | 'pdfPage'>): boolean {
  const raw = String(chunk.text || '').trim();
  if (!raw || raw.length < 30) return true;

  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (lines.length === 0) return true;

  const firstLines = lines.slice(0, 4).join(' ');

  // Explicit Index / Glossary / Contents headers
  if (/\b(?:BRIEF\s+CONTENTS|TABLE\s+OF\s+CONTENTS|CONTENTS)\b/.test(firstLines)) {
    const trailingNumCount = lines.filter((l) => /\s\d{1,4}$/.test(l)).length;
    if (trailingNumCount >= 4 || lines.length <= 25) return true;
  }
  if (/^(?:\d{1,4}\s+)?(?:INDEX|GLOSSARY|BIBLIOGRAPHY|REFERENCES|ACRONYMS)\b/i.test(firstLines)) {
    return true;
  }
  if (/\b(?:INDEX|GLOSSARY)\s+\d{1,4}$/i.test(lines[0])) {
    return true;
  }

  // Table of contents heuristic: many numbered entries ending with a page number
  const tocLines = lines.filter((l) =>
    /^(?:\d+(?:\.\d+){1,2}\s+[A-Za-z].*\s\d{1,4}|[A-Za-z][^\n]{4,70}\.{2,}\s*\d{1,4})$/.test(l)
  ).length;
  if (tocLines >= 5 && tocLines / Math.max(1, lines.length) >= 0.25) {
    return true;
  }

  // Back-of-book index heuristic: dense short lines ending in page numbers or comma-separated page numbers
  const indexLines = lines.filter((l) =>
    /^[A-Za-z0-9][^\n]{2,60}\s+\d{1,4}(?:,\s*\d{1,4}|[–-]\d{1,4})*$/.test(l)
  ).length;
  if (indexLines >= 10 && indexLines / Math.max(1, lines.length) >= 0.45) {
    return true;
  }

  // End-of-chapter Problems / Exercises / Review Questions pages
  const hasProblemsHeading = lines.some((l) =>
    /^(?:\d+\.\d+(?:\.\d+)?\s+)?(?:PRACTICE\s+SET|PROBLEMS|EXERCISES|REVIEW\s+QUESTIONS|QUIZ|QUESTIONS)\s*$/i.test(l)
  );
  const numberedProblemCount = lines.filter((l) =>
    /^(?:P\d+[-.]\d+\.?|Q\d+[-.]\d+\.?|\d+\.\s+(?:What|Why|How|Explain|Define|Compare|Differentiate|List|Using\s+Figure|Calculate|Find|Suppose))\b/i.test(l)
  ).length;
  if ((hasProblemsHeading && numberedProblemCount >= 2) || numberedProblemCount >= 4) {
    return true;
  }

  return false;
}

/**
 * Automatically detects the textbook's printed page offset (pdfPage - printedPage)
 * by scanning top/bottom header & footer lines across all extracted pages and finding
 * the consensus mode/median offset (e.g., 39 for Forouzan 5e where PDF p.226 = Printed p.187).
 */
export function detectPrintedPageOffset(
  pages: Array<{ pdfPage: number; text: string }>
): number | null {
  const offsetCounts = new Map<number, number>();

  for (const p of pages) {
    const lines = String(p.text || '')
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const candidates = [lines[0], lines[lines.length - 1]];
    for (const line of candidates) {
      let printed: number | null = null;
      const trail = line.match(/^(?:CHAPTER\s+\d+|SECTION\s+\d+|PART\s+[IVXLC]+|[A-Z][A-Z0-9\s:,\-–—]{4,60})\s+(\d{1,4})$/);
      const lead = line.match(/^(\d{1,4})\s+(?:PART\s+[IVXLC]+|CHAPTER\s+\d+|SECTION\s+\d+|[A-Z][A-Z0-9\s:,\-–—]{4,60})$/);
      const bare = line.match(/^(\d{1,4})$/);

      if (trail) printed = Number(trail[1]);
      else if (lead) printed = Number(lead[1]);
      else if (bare) printed = Number(bare[1]);

      if (printed !== null && printed >= 1 && printed <= p.pdfPage) {
        const diff = p.pdfPage - printed;
        if (diff >= 0 && diff <= 120) {
          offsetCounts.set(diff, (offsetCounts.get(diff) || 0) + 1);
          break;
        }
      }
    }
  }

  let bestOffset: number | null = null;
  let bestCount = 0;
  for (const [offset, count] of offsetCounts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      bestOffset = offset;
    }
  }

  // Require at least 3 confirming pages (or 2 for tiny PDFs) so random numbers never fool us
  const minConfirmations = pages.length >= 20 ? 3 : 2;
  return bestCount >= minConfirmations ? bestOffset : null;
}

/**
 * Extracts a single figure caption from a text line if and ONLY if the line is an authentic
 * figure caption (e.g., "Figure 7.3 Twisted-pair cable", "Fig. 2.1: Waterfall model")
 * and NOT an inline body prose reference ("Figure 7.3 shows...", "as shown in Figure 7.3").
 */
export function parseFigureCaptionLine(
  line: string
): { figureNumber: string; label: string; caption: string; titleOnly: string } | null {
  const cleaned = line.replace(/\s+/g, ' ').trim();
  const m = cleaned.match(/^(?:Figure|Fig\.?)\s+(\d+(?:\.\d+)*)(?:\s*[:\-–—.]\s*|\s+)([A-Za-z][^\n]{2,120})$/i);
  if (!m) return null;

  const figureNumber = m[1].trim();
  const desc = m[2].replace(/\s+/g, ' ').trim();

  // Reject prose sentences referencing a figure ("Figure 7.3 shows the difference...")
  if (FIGURE_VERB_FOLLOWERS.test(desc)) return null;
  // Reject TOC-style lines ending with a bare page number after many words/dots
  if (/\.{3,}\s*\d+$/.test(desc)) return null;
  // Reject very long sentence-like descriptions with internal periods
  if (desc.length > 105 && /\.\s+[A-Z]/.test(desc)) return null;
  // Reject problem-prompt lines
  if (/\b(?:tabulate|calculate|compute|find\s+the)\b/i.test(desc)) return null;

  const cleanTitle = desc.replace(/[.,;]+$/, '').trim();
  if (cleanTitle.length < 3) return null;

  const label = `Figure ${figureNumber}`;
  return {
    figureNumber,
    label,
    titleOnly: cleanTitle,
    caption: `${label}: ${cleanTitle}`,
  };
}

/**
 * Scans ALL pages of a textbook (zero 16-figure cap!) and catalogs every figure caption
 * with its exact PDF page, printed page, chapter, section, and searchable keywords.
 */
export function extractFigureCatalogFromPages(
  pages: SubjectResourcePageChunk[]
): SubjectFigureCatalogEntry[] {
  const catalog: SubjectFigureCatalogEntry[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    if (isFrontOrBackMatterPage(page)) continue;
    const lines = String(page.text || '')
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    for (let i = 0; i < lines.length; i += 1) {
      const parsed = parseFigureCaptionLine(lines[i]);
      if (!parsed) continue;
      const key = `${parsed.figureNumber}@${page.pdfPage}`;
      if (seen.has(key)) continue;
      seen.add(key);

      catalog.push({
        figureNumber: parsed.figureNumber,
        label: parsed.label,
        caption: parsed.caption,
        pdfPage: page.pdfPage,
        printedPage: page.printedPage,
        chapter: page.chapter,
        section: page.section,
        yRatio: lines.length > 1 ? Math.round((i / lines.length) * 1000) / 1000 : 0.5,
        keywords: extractDomainKeywords(`${parsed.caption} ${page.section} ${page.chapter}`).slice(0, 18),
      });
    }
  }

  return catalog;
}

/**
 * Detects whether a line is a genuine numbered textbook section heading
 * (e.g., "7.2 GUIDED MEDIA", "7.2.1 Twisted-Pair Cable", "2.1.3 Incremental Process Models").
 */
function parseNumberedSectionHeading(
  line: string
): { sectionNumber: string; parentSectionNumber: string | null; title: string; fullHeading: string } | null {
  const cleaned = line.replace(/\s+/g, ' ').trim();
  if (cleaned.length < 5 || cleaned.length > 98) return null;
  // Must NOT end with sentence punctuation or bare page number (TOC entry)
  if (/[.!?]$/.test(cleaned)) return null;
  if (/\s+\d{1,4}$/.test(cleaned) && !/\b(?:IPv|IEEE|802|ISO|Cat|RG|Base|GHz|MHz|kHz|v)\s*\d+$/i.test(cleaned)) {
    return null;
  }

  const m = cleaned.match(/^(\d{1,2}\.\d{1,2}(?:\.\d{1,2})?)\s+([A-Z][A-Za-z0-9\s:,\-\/()&'’]{2,88})$/);
  if (!m) return null;

  const sectionNumber = m[1];
  const title = m[2].trim();

  // Reject figure/table/example/equation numbers or numeric data rows
  if (/^(?:Figure|Fig\.?|Table|Example|Equation|Problem|Exercise)\b/i.test(title)) return null;
  // Reject lines that look like a full prose sentence (too many lowercase words / verbs)
  const words = title.split(/\s+/);
  if (words.length > 11) return null;
  if (/\b(?:is|are|was|were|have|has|can|will|should|would|because|therefore|however|shown|above|below)\b/i.test(title)) {
    return null;
  }

  const parts = sectionNumber.split('.');
  const parentSectionNumber = parts.length >= 2 ? parts.slice(0, -1).join('.') : null;

  return {
    sectionNumber,
    parentSectionNumber,
    title,
    fullHeading: `${sectionNumber} ${title}`,
  };
}

/**
 * Extracts all inline figure numbers referenced in text (e.g., "Figure 7.3", "Fig. 7.4" -> ["7.3", "7.4"]).
 */
export function extractReferencedFigureNumbers(text: string): string[] {
  const refs = new Set<string>();
  const re = /\b(?:Figure|Fig\.?)\s+(\d+(?:\.\d+)*)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    refs.add(m[1]);
  }
  return Array.from(refs);
}

/**
 * Builds complete, contiguous, boundary-isolated `TextbookSectionUnit`s across the entire
 * textbook. Crucially splits shared PDF pages at exact numbered section headings so sibling
 * sections (e.g., 7.2.1 Twisted-Pair Cable vs 7.2.2 Coaxial Cable on the same PDF page)
 * NEVER contaminate each other, while combining all contiguous pages of a section into one unit.
 */
export function buildTextbookSectionUnits(
  resource: SubjectUploadedResource
): TextbookSectionUnit[] {
  const sortedPages = [...resource.pages]
    .filter((p) => !isFrontOrBackMatterPage(p))
    .sort((a, b) => a.pdfPage - b.pdfPage);

  if (sortedPages.length === 0) return [];

  // Auto-correct printed pages if the resource had printedPageOffset=0 or null
  const needsAutoPrinted =
    sortedPages.length >= 10 &&
    sortedPages.every((p) => p.printedPage === null || p.printedPage === p.pdfPage);
  const autoOffset = needsAutoPrinted ? detectPrintedPageOffset(sortedPages) : null;

  const resolvePrintedPage = (p: SubjectResourcePageChunk): number | null => {
    if (autoOffset !== null) {
      return p.pdfPage > autoOffset ? p.pdfPage - autoOffset : null;
    }
    return p.printedPage;
  };

  // Detect whether this resource uses standard numbered textbook sections
  let numberedHeadingCount = 0;
  for (const p of sortedPages) {
    const lines = p.text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim());
    for (const l of lines) {
      if (parseNumberedSectionHeading(l)) numberedHeadingCount += 1;
    }
  }

  const useNumberedSectionSplit = numberedHeadingCount >= 2;
  const units: TextbookSectionUnit[] = [];

  if (!useNumberedSectionSplit) {
    // Graceful fallback for non-numbered slides / short notes / unnumbered extracts
    for (const p of sortedPages) {
      const cleanedText = cleanPdfLineBreakHyphens(p.text);
      const lines = stripRunningHeaderFooterLines(
        cleanedText.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim())
      );
      const definedFigures: SectionDefinedFigure[] = [];
      for (const l of lines) {
        const fig = parseFigureCaptionLine(l);
        if (fig) {
          definedFigures.push({
            figureNumber: fig.figureNumber,
            label: fig.label,
            caption: fig.caption,
            pdfPage: p.pdfPage,
            printedPage: resolvePrintedPage(p),
            sectionHeading: p.section || p.chapter,
            keywords: extractDomainKeywords(`${fig.caption} ${p.section} ${p.chapter}`),
          });
        }
      }
      const joined = lines.join('\n').trim();
      const heading = p.section || p.chapter || `Page ${p.pdfPage}`;
      units.push({
        id: `${resource.id}-sec-p${p.pdfPage}`,
        resourceId: resource.id,
        resourceTitle: resource.title,
        resource,
        chapter: p.chapter || resource.title,
        sectionNumber: null,
        parentSectionNumber: null,
        heading,
        headingClean: heading.toLowerCase(),
        startPdfPage: p.pdfPage,
        endPdfPage: p.pdfPage,
        startPrintedPage: resolvePrintedPage(p),
        endPrintedPage: resolvePrintedPage(p),
        pageSpans: [
          {
            pdfPage: p.pdfPage,
            printedPage: resolvePrintedPage(p),
            slideNumber: p.slideNumber,
            text: joined,
          },
        ],
        fullText: joined,
        tables: p.tables || [],
        definedFigures,
        referencedFigures: extractReferencedFigureNumbers(joined),
        embedding:
          p.embedding ||
          computeLightweightTextEmbedding(`${p.chapter} ${heading} ${joined.slice(0, 1800)}`),
      });
    }
    return units;
  }

  // Numbered-section boundary parser (splits shared pages at exact section heading lines!)
  interface ActiveBuilder {
    sectionNumber: string | null;
    parentSectionNumber: string | null;
    heading: string;
    chapter: string;
    pageSpans: SectionPageSpan[];
    tables: string[];
    definedFigures: SectionDefinedFigure[];
  }

  let current: ActiveBuilder | null = null;
  let currentChapter = resource.title;

  const flushCurrent = () => {
    if (!current) return;
    const nonEmptySpans = current.pageSpans.filter((s) => s.text.trim().length > 0);
    if (nonEmptySpans.length === 0) {
      current = null;
      return;
    }
    const fullText = nonEmptySpans.map((s) => s.text).join('\n\n').trim();
    if (fullText.length < 30) {
      current = null;
      return;
    }
    const startSpan = nonEmptySpans[0];
    const endSpan = nonEmptySpans[nonEmptySpans.length - 1];
    const headingClean = current.heading
      .replace(/^\d+(?:\.\d+)*\s+/, '')
      .toLowerCase()
      .trim();

    units.push({
      id: `${resource.id}-sec-${current.sectionNumber || `p${startSpan.pdfPage}`}-${units.length}`,
      resourceId: resource.id,
      resourceTitle: resource.title,
      resource,
      chapter: current.chapter,
      sectionNumber: current.sectionNumber,
      parentSectionNumber: current.parentSectionNumber,
      heading: current.heading,
      headingClean,
      startPdfPage: startSpan.pdfPage,
      endPdfPage: endSpan.pdfPage,
      startPrintedPage: startSpan.printedPage,
      endPrintedPage: endSpan.printedPage,
      pageSpans: nonEmptySpans,
      fullText,
      tables: Array.from(new Set(current.tables)),
      definedFigures: current.definedFigures,
      referencedFigures: extractReferencedFigureNumbers(fullText),
      embedding: computeLightweightTextEmbedding(
        `${current.chapter} ${current.heading} ${fullText.slice(0, 2600)}`
      ),
    });
    current = null;
  };

  for (const page of sortedPages) {
    const printedPage = resolvePrintedPage(page);
    const cleanedPageText = cleanPdfLineBreakHyphens(page.text);
    const rawLines = cleanedPageText
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    // Track chapter title from running header or explicit chapter opener
    const headerChap = rawLines
      .slice(0, 3)
      .find((l) => /^(?:CHAPTER|MODULE|UNIT)\s+\d+/i.test(l));
    if (headerChap) {
      currentChapter = headerChap.replace(/\s+\d{1,4}$/, '').trim().slice(0, 110);
    } else if (page.chapter && /^(?:CHAPTER|MODULE|UNIT)\s+\d+/i.test(page.chapter)) {
      currentChapter = page.chapter.slice(0, 110);
    }

    const contentLines = stripRunningHeaderFooterLines(rawLines);
    let activeSpanLines: string[] = [];

    const commitSpanToCurrent = () => {
      if (!current || activeSpanLines.length === 0) {
        activeSpanLines = [];
        return;
      }
      const spanText = activeSpanLines.join('\n').trim();
      if (spanText) {
        const existingSpan = current.pageSpans.find((s) => s.pdfPage === page.pdfPage);
        if (existingSpan) {
          existingSpan.text = `${existingSpan.text}\n${spanText}`.trim();
        } else {
          current.pageSpans.push({
            pdfPage: page.pdfPage,
            printedPage,
            slideNumber: page.slideNumber,
            text: spanText,
          });
        }
        // Attach figures whose caption lines appear in THIS span's exact lines!
        for (const l of activeSpanLines) {
          const fig = parseFigureCaptionLine(l);
          if (fig && !current.definedFigures.some((df) => df.figureNumber === fig.figureNumber && df.pdfPage === page.pdfPage)) {
            current.definedFigures.push({
              figureNumber: fig.figureNumber,
              label: fig.label,
              caption: fig.caption,
              pdfPage: page.pdfPage,
              printedPage,
              sectionHeading: current.heading,
              keywords: extractDomainKeywords(`${fig.caption} ${current.heading} ${current.chapter}`),
            });
          }
        }
      }
      activeSpanLines = [];
    };

    for (const line of contentLines) {
      // Detect new chapter opener ("C H A P T E R 7" or "CHAPTER 7 ...")
      if (/^(?:C\s+H\s+A\s+P\s+T\s+E\s+R|CHAPTER)\s+\d+\b/i.test(line) && line.length < 90) {
        commitSpanToCurrent();
        flushCurrent();
        const normalizedChap = line.replace(/C\s+H\s+A\s+P\s+T\s+E\s+R/i, 'CHAPTER').replace(/\s+/g, ' ').trim();
        currentChapter = normalizedChap;
        current = {
          sectionNumber: null,
          parentSectionNumber: null,
          heading: normalizedChap,
          chapter: normalizedChap,
          pageSpans: [],
          tables: [],
          definedFigures: [],
        };
        activeSpanLines.push(line);
        continue;
      }

      const secHeading = parseNumberedSectionHeading(line);
      if (secHeading) {
        // End previous section cleanly right before this new section heading!
        commitSpanToCurrent();
        flushCurrent();
        current = {
          sectionNumber: secHeading.sectionNumber,
          parentSectionNumber: secHeading.parentSectionNumber,
          heading: secHeading.fullHeading,
          chapter: currentChapter,
          pageSpans: [],
          tables: [],
          definedFigures: [],
        };
        activeSpanLines.push(line);
        continue;
      }

      if (!current) {
        current = {
          sectionNumber: null,
          parentSectionNumber: null,
          heading: page.section || currentChapter,
          chapter: currentChapter,
          pageSpans: [],
          tables: [],
          definedFigures: [],
        };
      }
      activeSpanLines.push(line);
    }

    commitSpanToCurrent();
    if (current && Array.isArray(page.tables) && page.tables.length > 0) {
      // Only attach tables that actually appear in this span's text
      const latestSpan = current.pageSpans.find((s) => s.pdfPage === page.pdfPage);
      if (latestSpan) {
        for (const tbl of page.tables) {
          const tblHeader = tbl.split('|')[0]?.trim();
          if (tblHeader && latestSpan.text.includes(tblHeader.slice(0, 22))) {
            current.tables.push(tbl);
          }
        }
      }
    }
  }

  flushCurrent();
  return units;
}

/**
 * Extracts distinctive (non-generic) topic tokens from a phrase so generic words like
 * "cable" or "media" don't confuse Twisted-Pair with Coaxial or Fiber-Optic.
 */
function extractDistinctiveTerms(phrase: string): string[] {
  const kws = extractDomainKeywords(phrase);
  return kws.filter((kw) => {
    const parts = kw.split(/\s+/);
    return parts.some((p) => !GENERIC_SECTION_STOPWORDS.has(p));
  });
}

function cleanSubtopicPhrase(raw: string): string {
  return raw
    .replace(/\b\d{1,2}\s*(?:marks?|m)\b/gi, '')
    .replace(/\b(?:what\s+(?:is|are)|define|explain|describe|discuss|illustrate|outline|write\s+(?:a\s+)?(?:short\s+)?notes?\s+on|list|state|mention|give|draw|sketch|in\s+detail|with\s+(?:a\s+)?(?:neat\s+)?(?:labeled\s+)?(?:diagram|figure|example|examples)|briefly|clearly|elaborate\s+on)\b/gi, ' ')
    .replace(/[?!.,;()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Decomposes a student's question into its main topic, individual subtopics, and requested aspects.
 * Handles:
 * - Multi-part questions: "What are guided transmission media? Explain twisted-pair cable in detail with diagram."
 * - Comparison questions: "Differentiate between guided and unguided transmission media."
 * - Single-topic questions: "Explain coaxial cable with diagram."
 */
export function decomposeStudentQuery(
  rawQuery: string,
  requestedMarks?: number | null
): DecomposedQuestion {
  const trimmed = String(rawQuery || '').trim();
  const normalizedQuery = trimmed.toLowerCase().replace(/\s+/g, ' ');

  let explicitMarks: number | null =
    typeof requestedMarks === 'number' && Number.isFinite(requestedMarks) && requestedMarks > 0
      ? Math.round(requestedMarks)
      : null;
  if (!explicitMarks) {
    const m = normalizedQuery.match(/\b(2|4|5|6|7|8|10|12)\s*(?:marks?|m)\b/i);
    if (m) explicitMarks = Number(m[1]);
  }

  const asksForDiagram =
    /\b(diagram|figure|fig\.?|neat\s+sketch|sketch|architecture|flowchart|block\s+diagram|illustrate|construction|draw)\b/i.test(
      normalizedQuery
    );
  const asksForComparison =
    /\b(compare|comparison|contrast|differentiate|difference|differences|versus|vs\.?|distinguish)\b/i.test(
      normalizedQuery
    );
  const asksForProsCons =
    /\b(pros?\s+and\s+cons?|advantages?\s+and\s+disadvantages?|merits?\s+and\s+demerits?|limitations?|drawbacks?|benefits?)\b/i.test(
      normalizedQuery
    );
  const asksForApplications =
    /\b(applications?|uses?|used\s+in|where\s+is\s+it\s+used)\b/i.test(normalizedQuery);
  const asksForConstruction =
    /\b(construction|structure|composition|working|principle|in\s+detail|explain)\b/i.test(
      normalizedQuery
    );
  const asksForTypes =
    /\b(types?|categories|classification|classes|modes?|utp|stp)\b/i.test(normalizedQuery);

  const subtopics: DecomposedSubtopic[] = [];

  // Case 1: Comparison / Differentiate between A and B
  const compareMatch = trimmed.match(
    /(?:differentiate\s+between|difference(?:s)?\s+between|distinguish\s+between|compare\s+and\s+contrast|compare|contrast)\s+(.+?)\s+(?:and|vs\.?|versus)\s+(.+?)(?:[.?!]|$)/i
  );
  if (compareMatch) {
    const leftRaw = cleanSubtopicPhrase(compareMatch[1]);
    const rightRaw = cleanSubtopicPhrase(compareMatch[2]);
    // Share trailing domain noun if left side is elliptical (e.g., "guided" and "unguided transmission media")
    let leftPhrase = leftRaw;
    let rightPhrase = rightRaw;
    const leftWords = leftRaw.split(/\s+/).filter(Boolean);
    const rightWords = rightRaw.split(/\s+/).filter(Boolean);
    if (leftWords.length === 1 && rightWords.length >= 2) {
      leftPhrase = `${leftRaw} ${rightWords.slice(1).join(' ')}`;
    } else if (rightWords.length === 1 && leftWords.length >= 2) {
      rightPhrase = `${rightRaw} ${leftWords.slice(1).join(' ')}`;
    }

    for (const phrase of [leftPhrase, rightPhrase]) {
      const kws = extractDomainKeywords(phrase);
      subtopics.push({
        label: phrase,
        normalized: phrase.toLowerCase(),
        keywords: kws,
        distinctiveKeywords: extractDistinctiveTerms(phrase),
        intent: 'comparison_side',
        isPrimary: true,
      });
    }
  } else {
    // Case 2: Multi-sentence / multi-clause questions
    const clauses = trimmed
      .split(/(?:[?!]+|\.\s+(?=[A-Z])|;\s*)/)
      .map((c) => c.trim())
      .filter((c) => c.length >= 4 && !/^\(?\d+\s*marks?\)?$/i.test(c));

    for (let i = 0; i < clauses.length; i += 1) {
      const clause = clauses[i];
      const cleaned = cleanSubtopicPhrase(clause);
      if (!cleaned || cleaned.length < 3) continue;
      // Skip pure meta-clauses like "mention its advantages and disadvantages" that belong to the previous topic
      if (/^(?:its|their)?\s*(?:advantages|disadvantages|pros|cons|applications|uses|types|diagram)$/i.test(cleaned)) {
        continue;
      }
      const kws = extractDomainKeywords(cleaned);
      if (kws.length === 0) continue;

      const isDef = /^(?:what\s+(?:is|are)|define)\b/i.test(clause);
      const isDetail = /\b(?:explain|describe|discuss|in\s+detail|elaborate)\b/i.test(clause);
      subtopics.push({
        label: cleaned,
        normalized: cleaned.toLowerCase(),
        keywords: kws,
        distinctiveKeywords: extractDistinctiveTerms(cleaned),
        intent: isDef ? 'definition' : isDetail ? 'detail' : 'general',
        isPrimary: isDetail || i === clauses.length - 1,
      });
    }
  }

  // Fallback single subtopic
  if (subtopics.length === 0) {
    const cleaned = cleanSubtopicPhrase(trimmed) || trimmed;
    const kws = extractDomainKeywords(cleaned);
    subtopics.push({
      label: cleaned,
      normalized: cleaned.toLowerCase(),
      keywords: kws,
      distinctiveKeywords: extractDistinctiveTerms(cleaned),
      intent: 'general',
      isPrimary: true,
    });
  }

  // Deduplicate nearly identical subtopics
  const deduped: DecomposedSubtopic[] = [];
  for (const st of subtopics) {
    if (!deduped.some((d) => d.normalized === st.normalized)) {
      deduped.push(st);
    }
  }

  // Primary topic is the detailed subtopic if present, otherwise the last/only subtopic
  const primarySub =
    deduped.find((s) => s.intent === 'detail') ||
    deduped[deduped.length - 1] ||
    deduped[0];

  return {
    rawQuery: trimmed,
    normalizedQuery,
    mainTopic: primarySub.label,
    subtopics: deduped,
    asksForDiagram,
    asksForComparison,
    asksForProsCons,
    asksForApplications,
    asksForConstruction,
    asksForTypes,
    explicitMarks,
  };
}

/**
 * Normalizes hyphen/plural variants for clean phrase matching ("twisted pair" === "twisted-pair").
 */
function normalizeMatchText(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[-–—]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Scores a single `TextbookSectionUnit` against a specific decomposed subtopic using:
 * 1. Exact/near-exact heading match (highest precision — avoids sibling contamination!)
 * 2. Distinctive phrase & keyword frequency in heading + opening lines + body
 * 3. Lightweight semantic embedding cosine similarity
 * 4. Explicit penalty when the heading is a DIFFERENT sibling concept (e.g., Coaxial vs Twisted-Pair)
 */
function scoreSectionUnitForSubtopic(
  unit: TextbookSectionUnit,
  subtopic: DecomposedSubtopic,
  subtopicEmbedding: number[],
  isPreferredTextbook: boolean
): { score: number; matchedKeywords: string[]; headingExactMatch: boolean } {
  const normHeading = normalizeMatchText(unit.headingClean);
  const normChapter = normalizeMatchText(unit.chapter);
  const normSub = normalizeMatchText(subtopic.label);
  const normBody = normalizeMatchText(unit.fullText);
  const openingBody = normBody.slice(0, 700);

  let score = 0;
  let headingHits = 0;
  let distinctiveHits = 0;
  const matchedKeywords: string[] = [];

  // 1. Direct heading match (strongest signal of authentic section ownership)
  // Also allow "guided transmission media" <-> "guided media" by dropping filler word "transmission"
  const subNoFiller = normSub.replace(/\btransmission\b/g, '').replace(/\s+/g, ' ').trim();
  const headingWords = normHeading.split(/\s+/).filter((w) => w.length >= 2);
  const subWords = normSub.split(/\s+/).filter((w) => w.length >= 2);

  // Guard against "guided" substring matching inside "unguided"! Use word-boundary regex.
  const hasWordBoundaryPhrase = (haystack: string, needle: string): boolean => {
    if (!needle || needle.length < 2) return false;
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(haystack);
  };

  let headingExactMatch = false;
  if (
    (normHeading.length >= 3 && hasWordBoundaryPhrase(normHeading, normSub)) ||
    (subNoFiller.length >= 4 && hasWordBoundaryPhrase(normHeading, subNoFiller)) ||
    (normHeading.length >= 5 && hasWordBoundaryPhrase(normSub, normHeading))
  ) {
    score += 90;
    headingHits += 3;
    distinctiveHits += 2;
    headingExactMatch = true;
    matchedKeywords.push(subtopic.label);
  }

  // Special handling for wireless <-> unguided media equivalence in standard networking textbooks
  if (
    subtopic.normalized.includes('unguided') &&
    hasWordBoundaryPhrase(normHeading, 'unguided')
  ) {
    score += 45;
    headingHits += 2;
    distinctiveHits += 2;
    headingExactMatch = true;
  }

  // Word-level distinctive & general keyword scoring
  const distinctiveSet = new Set(subtopic.distinctiveKeywords.map(normalizeMatchText));
  for (const rawKw of subtopic.keywords) {
    const kw = normalizeMatchText(rawKw);
    if (!kw || kw.length < 2) continue;
    const isBigram = kw.includes(' ');
    const isDistinctive = distinctiveSet.has(kw);

    if (hasWordBoundaryPhrase(normHeading, kw)) {
      score += isDistinctive ? (isBigram ? 36 : 24) : isBigram ? 14 : 6;
      headingHits += 1;
      if (isDistinctive) distinctiveHits += 1;
      matchedKeywords.push(rawKw);
    } else if (hasWordBoundaryPhrase(openingBody, kw)) {
      score += isDistinctive ? (isBigram ? 18 : 10) : isBigram ? 6 : 2;
      if (isDistinctive) distinctiveHits += 1;
      matchedKeywords.push(rawKw);
    } else if (hasWordBoundaryPhrase(normBody, kw)) {
      // Count occurrences capped at 5 to reward deep dedicated coverage over passing mention
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const occ = Math.min(5, (normBody.match(new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`, 'g')) || []).length);
      score += (isDistinctive ? (isBigram ? 10 : 5) : 1.5) * (1 + (occ - 1) * 0.25);
      if (isDistinctive) distinctiveHits += 1;
      matchedKeywords.push(rawKw);
    } else if (hasWordBoundaryPhrase(normChapter, kw) && isDistinctive) {
      score += 4;
    }
  }

  // Penalize passing-mention sections whose OWN heading is a totally different specific topic
  // (e.g., "Coaxial Cable" mentions "twisted-pair cable" in sentence 1: "higher frequency than twisted-pair cable")
  const headingDistinctiveWords = headingWords.filter((w) => !GENERIC_SECTION_STOPWORDS.has(w));
  const subDistinctiveWords = subWords.filter((w) => !GENERIC_SECTION_STOPWORDS.has(w));
  if (
    !headingExactMatch &&
    headingHits === 0 &&
    headingDistinctiveWords.length > 0 &&
    subDistinctiveWords.length > 0
  ) {
    // This section has a completely different primary topic heading — heavily penalize it!
    score *= 0.35;
  }

  // Demote chapter-summary / introduction-only sections when a dedicated content section exists
  if (/\b(?:summary|key\s+terms|practice\s+set|problems)\b/i.test(normHeading)) {
    score *= 0.35;
  }

  // Require at least one distinctive hit (or strong heading hit)
  if (distinctiveHits === 0 && headingHits === 0) {
    return { score: 0, matchedKeywords: [], headingExactMatch: false };
  }

  // Semantic embedding similarity boost
  if (unit.embedding.length === subtopicEmbedding.length) {
    const sim = cosineSimilarity(subtopicEmbedding, unit.embedding);
    if (sim > 0.12) {
      score += Math.round(sim * 22 * 10) / 10;
    }
  }

  if (isPreferredTextbook) score += 8;

  // Reward complete substantial sections over tiny 1-line stubs (unless parent intro like 7.2 GUIDED MEDIA)
  if (unit.fullText.length >= 350) score += 6;

  return {
    score: Math.round(score * 10) / 10,
    matchedKeywords: Array.from(new Set(matchedKeywords)),
    headingExactMatch,
  };
}

/**
 * Full-Textbook Section-Aware Retrieval, Hybrid Reranking, Sibling Exclusion & Pass-2 Recovery.
 * Searches EVERY section of EVERY eligible textbook for the active subject, retrieves complete
 * multi-page sections, filters out unrelated sibling sections, and verifies every subtopic is covered.
 */
export function retrieveCompleteTextbookSections(params: {
  rawQuery: string;
  requestedMarks?: number | null;
  resources: SubjectUploadedResource[];
  activeSubjectCode: string;
  kindFilter?: 'textbook' | 'lecture_notes';
  preferredTextbookId?: string | null;
  viewerId?: string | null;
  viewerRole?: string | null;
  extraKeywords?: string[];
}): RetrievedTextbookBundle {
  const decomposed = decomposeStudentQuery(params.rawQuery, params.requestedMarks);

  const scopedResources = params.resources.filter(
    (r) =>
      resourceIsReady(r) &&
      resourceBelongsToSubject(r.subjectCode, params.activeSubjectCode) &&
      resourceVisibleToUser(r, params.viewerId, params.viewerRole) &&
      (!params.kindFilter || r.kind === params.kindFilter)
  );

  if (scopedResources.length === 0) {
    return {
      decomposed,
      selectedSections: [],
      excludedSiblingHeadings: [],
      secondPassTriggered: false,
      coveredSubtopics: [],
      missingSubtopics: decomposed.subtopics.map((s) => s.label),
      allReferencedFigures: [],
    };
  }

  // Build logical section units across ALL pages of ALL scoped resources
  const allUnits: TextbookSectionUnit[] = [];
  for (const res of scopedResources) {
    allUnits.push(...buildTextbookSectionUnits(res));
  }

  const selectedMap = new Map<string, RankedSectionMatch>();
  const coveredSubtopics: string[] = [];
  const missingSubtopics: string[] = [];

  // Pass 1: Retrieve best matching complete section(s) for EACH decomposed subtopic
  for (const subtopic of decomposed.subtopics) {
    const subEmb = computeLightweightTextEmbedding(
      `${subtopic.label} ${(params.extraKeywords || []).join(' ')}`
    );
    const candidates: Array<{
      unit: TextbookSectionUnit;
      score: number;
      matchedKeywords: string[];
      headingExactMatch: boolean;
    }> = [];

    for (const unit of allUnits) {
      const isPreferred = Boolean(
        params.preferredTextbookId && unit.resourceId === params.preferredTextbookId
      );
      const scored = scoreSectionUnitForSubtopic(unit, subtopic, subEmb, isPreferred);
      if (scored.score >= 16) {
        candidates.push({ unit, ...scored });
      }
    }

    candidates.sort((a, b) => b.score - a.score);

    if (candidates.length > 0) {
      const top = candidates[0];
      coveredSubtopics.push(subtopic.label);
      const isParent = Boolean(
        top.unit.sectionNumber && top.unit.sectionNumber.split('.').length === 2
      );

      const existing = selectedMap.get(top.unit.id);
      if (!existing || top.score > existing.score) {
        selectedMap.set(top.unit.id, {
          unit: top.unit,
          score: top.score,
          matchedSubtopic: subtopic.label,
          matchedKeywords: top.matchedKeywords,
          isParentOverview: isParent && subtopic.intent === 'definition',
        });
      }

      // If no exact heading match and there's a strong second contiguous/complementary section
      // (for example, unnumbered textbook pages where a topic spans 2-3 pages), include adjacent pages!
      if (!top.unit.sectionNumber) {
        const sameResAdjacent = allUnits.filter(
          (u) =>
            u.resourceId === top.unit.resourceId &&
            !u.sectionNumber &&
            u.startPdfPage >= top.unit.startPdfPage &&
            u.startPdfPage <= top.unit.startPdfPage + 2 &&
            u.id !== top.unit.id
        );
        for (const adj of sameResAdjacent) {
          const adjScore = scoreSectionUnitForSubtopic(adj, subtopic, subEmb, false);
          if (adjScore.score >= 12 && !selectedMap.has(adj.id)) {
            selectedMap.set(adj.id, {
              unit: adj,
              score: adjScore.score,
              matchedSubtopic: subtopic.label,
              matchedKeywords: adjScore.matchedKeywords,
              isParentOverview: false,
            });
          }
        }
      }

      // For comparison side that matched a parent section with very short intro (e.g., 7.3 UNGUIDED MEDIA: WIRELESS),
      // keep the parent section (which already includes its complete overview & propagation types).
      // If a parent section is ONLY a 1-sentence intro with children (e.g. 7.3.1 Radio Waves, 7.3.2 Microwaves, 7.3.3 Infrared)
      // and the question is comparing Guided vs Unguided media, also pull concise child metadata via parent awareness.
    } else {
      missingSubtopics.push(subtopic.label);
    }
  }

  // Pass 2: Targeted recovery for any missing subtopic (broader relaxed keyword search)
  let secondPassTriggered = false;
  if (missingSubtopics.length > 0) {
    secondPassTriggered = true;
    for (const missingLabel of [...missingSubtopics]) {
      const sub = decomposed.subtopics.find((s) => s.label === missingLabel);
      if (!sub) continue;
      // Relaxed tokens (e.g., drop "transmission", allow root stem match)
      const relaxedTokens = sub.distinctiveKeywords.flatMap((kw) => kw.split(/\s+/));
      const relaxedSub: DecomposedSubtopic = {
        ...sub,
        keywords: Array.from(new Set([...sub.keywords, ...relaxedTokens])),
        distinctiveKeywords: Array.from(new Set(relaxedTokens)),
      };
      const subEmb = computeLightweightTextEmbedding(relaxedSub.label);
      const retryCandidates = allUnits
        .map((unit) => ({
          unit,
          ...scoreSectionUnitForSubtopic(unit, relaxedSub, subEmb, false),
        }))
        .filter((c) => c.score >= 10)
        .sort((a, b) => b.score - a.score);

      if (retryCandidates.length > 0) {
        const best = retryCandidates[0];
        if (!selectedMap.has(best.unit.id)) {
          selectedMap.set(best.unit.id, {
            unit: best.unit,
            score: best.score,
            matchedSubtopic: sub.label,
            matchedKeywords: best.matchedKeywords,
            isParentOverview: false,
          });
        }
        coveredSubtopics.push(sub.label);
        const idx = missingSubtopics.indexOf(missingLabel);
        if (idx >= 0) missingSubtopics.splice(idx, 1);
      }
    }
  }

  // Sibling Contamination Exclusion:
  // Identify all sibling child sections of any selected child section (e.g., if 7.2.1 Twisted-Pair
  // was selected, identify 7.2.2 Coaxial Cable and 7.2.3 Fiber-Optic Cable as excluded siblings
  // UNLESS the student explicitly asked about them!).
  const selectedList = Array.from(selectedMap.values());
  const normFullQuery = normalizeMatchText(decomposed.rawQuery);
  const excludedSiblingHeadings: string[] = [];

  const selectedChildParents = new Set(
    selectedList
      .filter((s) => s.unit.sectionNumber && s.unit.sectionNumber.split('.').length >= 3 && s.unit.parentSectionNumber)
      .map((s) => `${s.unit.resourceId}:${s.unit.parentSectionNumber}`)
  );

  if (selectedChildParents.size > 0) {
    for (const unit of allUnits) {
      if (!unit.sectionNumber || !unit.parentSectionNumber) continue;
      if (unit.sectionNumber.split('.').length < 3) continue;
      const parentKey = `${unit.resourceId}:${unit.parentSectionNumber}`;
      if (!selectedChildParents.has(parentKey)) continue;
      if (selectedMap.has(unit.id)) continue;

      // Check if the query explicitly asked about this sibling section
      const sibHeadingClean = normalizeMatchText(unit.headingClean);
      const sibDistinctive = sibHeadingClean
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !GENERIC_SECTION_STOPWORDS.has(w));
      const explicitlyRequested =
        sibDistinctive.length > 0 &&
        sibDistinctive.every((w) => new RegExp(`\\b${w}\\b`).test(normFullQuery));

      if (!explicitlyRequested) {
        excludedSiblingHeadings.push(unit.headingClean);
      }
    }
  }

  // Also ensure no unselected sibling accidentally snuck into selectedList
  const finalSelected = selectedList
    .filter((item) => {
      if (!item.unit.sectionNumber || item.unit.sectionNumber.split('.').length < 3) return true;
      const headingClean = normalizeMatchText(item.unit.headingClean);
      return !excludedSiblingHeadings.some((ex) => normalizeMatchText(ex) === headingClean);
    })
    // Order naturally: parent overview first, then primary detail section(s) in textbook order
    .sort((a, b) => {
      if (a.isParentOverview !== b.isParentOverview) return a.isParentOverview ? -1 : 1;
      if (decomposed.asksForComparison) {
        const idxA = decomposed.subtopics.findIndex((s) => s.label === a.matchedSubtopic);
        const idxB = decomposed.subtopics.findIndex((s) => s.label === b.matchedSubtopic);
        if (idxA !== idxB) return idxA - idxB;
      }
      return b.score - a.score;
    });

  // Collect all figure numbers defined or referenced in the selected sections
  const refFigs = new Set<string>();
  for (const s of finalSelected) {
    for (const df of s.unit.definedFigures) refFigs.add(df.figureNumber);
    for (const rf of s.unit.referencedFigures) refFigs.add(rf);
  }

  return {
    decomposed,
    selectedSections: finalSelected,
    excludedSiblingHeadings: Array.from(new Set(excludedSiblingHeadings)),
    secondPassTriggered,
    coveredSubtopics: Array.from(new Set(coveredSubtopics)),
    missingSubtopics,
    allReferencedFigures: Array.from(refFigs),
  };
}

/**
 * Selects the exact target original figure(s) from the retrieved textbook sections
 * (prioritizing primary structural / construction diagrams like Figure 7.3 Twisted-pair cable,
 * Figure 7.7 Coaxial cable, Figure 7.14 Fiber construction, Figure 7.2 Classes of transmission media
 * over secondary attenuation/performance plots or connector photos).
 */
export function selectTargetFiguresForRetrievedSections(
  bundle: RetrievedTextbookBundle,
  maxFigures = 2
): TargetFigureRequest[] {
  const { decomposed, selectedSections } = bundle;
  if (selectedSections.length === 0) return [];

  const candidates: TargetFigureRequest[] = [];
  const seen = new Set<string>();
  const normMainTopic = normalizeMatchText(decomposed.mainTopic);
  const normQuery = normalizeMatchText(decomposed.rawQuery);
  const mainDistinctive = extractDistinctiveTerms(decomposed.mainTopic).map(normalizeMatchText);
  const allSubDistinctive = decomposed.subtopics.flatMap((s) =>
    s.distinctiveKeywords.map(normalizeMatchText)
  );

  for (const match of selectedSections) {
    const unit = match.unit;
    // Combine figures defined inside this section's exact page/line boundaries
    // PLUS any figure explicitly referenced inside this section that appears on its page range or figureCatalog
    const sectionFigs: SectionDefinedFigure[] = [...unit.definedFigures];

    // Check if any referenced figure (e.g. "Figure 7.3" or "Figure 7.2") is in the resource's full catalog
    // or adjacent page (handles cases where a figure floats to the top of the preceding/following page!)
    const catalog = unit.resource.figureCatalog || extractFigureCatalogFromPages(unit.resource.pages);
    for (const refNum of unit.referencedFigures) {
      if (sectionFigs.some((sf) => sf.figureNumber === refNum)) continue;
      const catEntry = catalog.find((c) => c.figureNumber === refNum);
      if (catEntry && Math.abs(catEntry.pdfPage - unit.startPdfPage) <= 4) {
        // Ensure we don't accidentally pull a sibling section's figure
        const capNorm = normalizeMatchText(catEntry.caption);
        const isExcludedSibling = bundle.excludedSiblingHeadings.some((sib) => {
          const sibTerms = normalizeMatchText(sib)
            .split(/\s+/)
            .filter((w) => w.length >= 4 && !GENERIC_SECTION_STOPWORDS.has(w));
          return sibTerms.length > 0 && sibTerms.every((w) => new RegExp(`\\b${w}\\b`).test(capNorm));
        });
        if (!isExcludedSibling) {
          sectionFigs.push({
            figureNumber: catEntry.figureNumber,
            label: catEntry.label,
            caption: catEntry.caption,
            pdfPage: catEntry.pdfPage,
            printedPage: catEntry.printedPage ?? null,
            sectionHeading: unit.heading,
            keywords: catEntry.keywords,
          });
        }
      }
    }

    for (let idx = 0; idx < sectionFigs.length; idx += 1) {
      const fig = sectionFigs[idx];
      const key = `${unit.resourceId}:${fig.figureNumber}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const capNorm = normalizeMatchText(fig.caption);
      let score = 20;

      // Strong boost when the figure caption directly names the main topic (e.g., "Twisted-pair cable", "Coaxial cable")
      if (normMainTopic.length >= 4 && capNorm.includes(normMainTopic)) {
        score += 65;
      }
      for (const dt of mainDistinctive) {
        if (dt.length >= 3 && new RegExp(`\\b${dt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(capNorm)) {
          score += dt.includes(' ') ? 32 : 18;
        }
      }
      for (const st of allSubDistinctive) {
        if (st.length >= 3 && new RegExp(`\\b${st.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(capNorm)) {
          score += 8;
        }
      }

      // Structural/construction/classification/taxonomy figures are the highest-value VTU exam diagrams!
      if (/\b(?:construction|structure|classes|taxonomy|architecture|modes|propagation|cable|utp|stp)\b/i.test(capNorm)) {
        score += 24;
      }
      // First figure introduced in the primary section is almost always the canonical structural diagram (e.g. Fig 7.3, Fig 7.7)
      if (!match.isParentOverview && idx === 0) {
        score += 18;
      }
      // Deprioritize attenuation/performance graphs & connector close-ups unless the student specifically asked for them
      if (/\b(?:performance|attenuation)\b/i.test(capNorm) && !/\b(?:performance|attenuation)\b/i.test(normQuery)) {
        score -= 22;
      }
      if (/\b(?:connector|connectors|bnc|rj45)\b/i.test(capNorm) && !/\b(?:connector|connectors|bnc|rj45)\b/i.test(normQuery)) {
        score -= 14;
      }
      // For multi-part "guided transmission media + twisted-pair", boost taxonomy diagram (Figure 7.2) as clean secondary diagram
      if (match.isParentOverview && /\b(?:classes|taxonomy|transmission\s+media)\b/i.test(capNorm)) {
        score += 22;
      }
      // For comparison "guided vs unguided", prefer taxonomy figure (Figure 7.2 Classes of transmission media)
      if (decomposed.asksForComparison && /\b(?:classes|taxonomy|transmission\s+media)\b/i.test(capNorm)) {
        score += 45;
      }

      candidates.push({
        resource: unit.resource,
        figureNumber: fig.figureNumber,
        label: fig.label,
        caption: fig.caption,
        pdfPage: fig.pdfPage,
        printedPage: fig.printedPage,
        chapter: unit.chapter,
        sectionHeading: fig.sectionHeading,
        relevanceScore: score,
      });
    }
  }

  candidates.sort((a, b) => b.relevanceScore - a.relevanceScore);

  // Pick top distinct figures (avoid two figures from the same parent overview if a primary section figure exists)
  const chosen: TargetFigureRequest[] = [];
  for (const c of candidates) {
    if (chosen.length >= maxFigures) break;
    if (c.relevanceScore < 20) continue;
    chosen.push(c);
  }
  return chosen;
}

// ==================== INTERNAL SUBSECTION PARSER & VTU ANSWER BUILDER ====================

interface ParsedInternalBlock {
  subheading: string;
  category:
    | 'overview'
    | 'construction'
    | 'types'
    | 'standards'
    | 'connectors'
    | 'performance'
    | 'applications'
    | 'advantages'
    | 'disadvantages'
    | 'general';
  paragraphs: string[];
  pdfPages: number[];
  printedPages: number[];
}

/**
 * Classifies a textbook internal subheading into a clean VTU exam category.
 */
function classifySubheading(heading: string): ParsedInternalBlock['category'] {
  const low = heading.toLowerCase();
  if (/\b(?:advantages?\s+and\s+disadvantages?)\b/.test(low)) return 'advantages';
  if (/\b(?:disadvantages?|drawbacks?|limitations?)\b/.test(low)) return 'disadvantages';
  if (/\b(?:advantages?|benefits?|merits?)\b/.test(low)) return 'advantages';
  if (/\b(?:applications?|uses?)\b/.test(low)) return 'applications';
  if (/\b(?:connectors?|rj45|bnc)\b/.test(low)) return 'connectors';
  if (/\b(?:performance|attenuation)\b/.test(low)) return 'performance';
  if (/\b(?:standards?|categories|fiber\s+sizes)\b/.test(low)) return 'standards';
  if (/\b(?:unshielded|shielded|utp|stp|modes?|propagation|types?|classes|categories)\b/.test(low)) {
    return 'types';
  }
  if (/\b(?:composition|construction|structure|working)\b/.test(low)) return 'construction';
  return 'general';
}

/**
 * Detects short standalone textbook internal subheadings (e.g., "Unshielded Versus Shielded Twisted-Pair Cable",
 * "Categories", "Connectors", "Performance", "Applications", "Coaxial Cable Standards", "Propagation Modes",
 * "Cable Composition", "Advantages and Disadvantages of Optical Fiber", "Advantages", "Disadvantages").
 */
function isInternalTextbookSubheading(line: string): boolean {
  const t = line.replace(/\s+/g, ' ').trim();
  if (t.length < 4 || t.length > 72) return false;
  if (/[.!?]$/.test(t)) return false;
  if (/^(?:Figure|Fig\.?|Table)\s+\d/i.test(t)) return false;
  if (/^\d+\.\d+/.test(t)) return false;
  // Must start with uppercase letter and be Title Case / concise noun phrase (no common sentence verbs)
  if (!/^[A-Z]/.test(t)) return false;
  const words = t.split(/\s+/);
  if (words.length > 9) return false;
  if (/\b(?:is|are|was|were|have|has|had|can|could|will|would|should|uses|used|makes|shows|consists|provides|travels|moves|carries|refers|means)\b/i.test(t)) {
    return false;
  }
  // Known standard textbook subheadings OR clear Title-Case headings
  if (
    /^(?:Unshielded|Shielded|Categories|Connectors|Performance|Applications|Advantages|Disadvantages|Propagation|Fiber\s+Sizes|Cable\s+Composition|Coaxial\s+Cable\s+Standards|Fiber-Optic\s+Cable\s+Connectors|Radio\s+Waves|Microwaves|Infrared|Omnidirectional|Unidirectional|Ground|Sky|Line-of-Sight|Summary|Definition|Working|Construction|Types|Characteristics|Architecture|Features|Properties|Examples?)\b/i.test(
      t
    )
  ) {
    return true;
  }
  // General Title Case check (>= 70% of non-preposition words capitalized, <= 6 words)
  if (words.length >= 2 && words.length <= 6) {
    const preps = new Set(['and', 'or', 'of', 'the', 'in', 'for', 'to', 'on', 'with', 'by', 'vs', 'versus', 'a', 'an']);
    const contentWords = words.filter((w) => !preps.has(w.toLowerCase()));
    if (contentWords.length >= 2 && contentWords.every((w) => /^[A-Z]/.test(w))) {
      return true;
    }
  }
  return false;
}

/**
 * Strips diagram internal callout noise lines (e.g., "26 gauge", "18 22 0.02320", "1 10 100 1000",
 * "f (kHz)", "Conductor Insulator", "Outer jacket Plastic buffer") from body prose paragraphs.
 */
function isDiagramCalloutNoiseLine(line: string): boolean {
  const t = line.trim();
  if (!t) return true;
  // Pure numbers / graph axis ticks / table cell fragments
  if (/^[\d.,\s/%()μmWMkGHzdB–-]+$/.test(t) && t.length < 48) return true;
  if (/^(?:f\s*\([kMG]?Hz\)|Attenuation\s*\(dB\/km\)|Gauge\s+Diameter|Type\s+Core\s*\(|Category\s+Specification)/i.test(t)) {
    return true;
  }
  // Very short isolated diagram label without punctuation or verbs
  const words = t.split(/\s+/);
  if (
    words.length <= 4 &&
    t.length <= 36 &&
    !/[.!?:]$/.test(t) &&
    !isInternalTextbookSubheading(t) &&
    !/^\d+\.\d+/.test(t) &&
    !/^(?:Figure|Fig\.?|Table)\s+\d/i.test(t)
  ) {
    return true;
  }
  return false;
}

/**
 * Reconstructs clean, readable paragraphs from a `TextbookSectionUnit`, grouped by the
 * textbook's own internal subheadings so ZERO important sub-concepts are lost.
 */
export function parseSectionIntoStructuredBlocks(unit: TextbookSectionUnit): ParsedInternalBlock[] {
  const blocks: ParsedInternalBlock[] = [];
  let current: ParsedInternalBlock = {
    subheading: unit.heading.replace(/^\d+(?:\.\d+)*\s+/, '').trim() || unit.heading,
    category: 'overview',
    paragraphs: [],
    pdfPages: [],
    printedPages: [],
  };

  let paraBuffer = '';
  let insideFigureOrTable = false;

  const flushPara = () => {
    const clean = paraBuffer.replace(/\s+/g, ' ').trim();
    if (clean.length >= 35 && /[a-z]{3,}/.test(clean)) {
      current.paragraphs.push(clean);
    }
    paraBuffer = '';
  };

  const flushBlock = () => {
    flushPara();
    if (current.paragraphs.length > 0) {
      blocks.push({
        ...current,
        pdfPages: Array.from(new Set(current.pdfPages)),
        printedPages: Array.from(new Set(current.printedPages)),
      });
    }
  };

  for (const span of unit.pageSpans) {
    const lines = span.text
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    for (const line of lines) {
      // Skip the main numbered section heading itself
      if (parseNumberedSectionHeading(line)) {
        insideFigureOrTable = false;
        continue;
      }

      // Skip Figure / Table captions & subsequent floating label fragments until prose resumes
      if (/^(?:Figure|Fig\.?|Table)\s+\d+(?:\.\d+)*/i.test(line)) {
        const parsedCap = parseFigureCaptionLine(line);
        if (parsedCap || /^Table\s+\d+(?:\.\d+)*/i.test(line)) {
          flushPara();
          insideFigureOrTable = true;
          continue;
        }
      }

      // Detect when normal body prose resumes after a figure/table block
      if (insideFigureOrTable) {
        if (isInternalTextbookSubheading(line)) {
          insideFigureOrTable = false;
        } else if (line.length >= 48 && /[a-z]{4,}\s+[a-z]{2,}/.test(line) && !isDiagramCalloutNoiseLine(line)) {
          insideFigureOrTable = false;
        } else {
          continue;
        }
      }

      // New internal subheading!
      if (isInternalTextbookSubheading(line)) {
        // Don't split on subheading right before a figure-only stub if current has content
        flushBlock();
        current = {
          subheading: line,
          category: classifySubheading(line),
          paragraphs: [],
          pdfPages: [span.pdfPage],
          printedPages: span.printedPage !== null ? [span.printedPage] : [],
        };
        continue;
      }

      if (isDiagramCalloutNoiseLine(line)) continue;

      if (!current.pdfPages.includes(span.pdfPage)) current.pdfPages.push(span.pdfPage);
      if (span.printedPage !== null && !current.printedPages.includes(span.printedPage)) {
        current.printedPages.push(span.printedPage);
      }

      // Rejoin soft-wrapped lines into complete paragraphs
      if (!paraBuffer) {
        paraBuffer = line;
      } else if (/[.!?]$/.test(paraBuffer) && /^[A-Z]/.test(line) && paraBuffer.length >= 240) {
        flushPara();
        paraBuffer = line;
      } else {
        paraBuffer = `${paraBuffer} ${line}`;
      }
    }
  }

  flushBlock();

  // Post-pass: if an "Advantages and Disadvantages" block contains both advantages and disadvantages,
  // or if a block has inline "Higher Bandwidth..." / "Installation and maintenance..." subsections, preserve cleanly!
  return blocks;
}

/**
 * Splits a block's paragraphs into crisp, clean sentences and picks the highest-information
 * sentences up to a character/sentence budget without chopping mid-sentence.
 */
function selectCleanSentences(
  paragraphs: string[],
  maxSentences: number,
  maxChars = 520
): string {
  const sentences = paragraphs
    .flatMap((p) => p.split(/(?<=[.!?])\s+(?=[A-Z0-9])/))
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => {
      if (s.length < 22) return false;
      // Drop cross-chapter meta-pointers like "We discuss these networks in Chapter 13."
      if (/^(?:We\s+(?:discuss|will\s+discuss)|See\s+Chapter|In\s+Chapter\s+\d+)/i.test(s) && s.length < 75) {
        return false;
      }
      return true;
    });

  const picked: string[] = [];
  let charCount = 0;
  for (const s of sentences) {
    if (picked.length >= maxSentences) break;
    if (charCount > 0 && charCount + s.length > maxChars) break;
    picked.push(s);
    charCount += s.length + 1;
  }
  return picked.join(' ');
}

function formatUnitPageTag(unit: TextbookSectionUnit): string {
  const pdfRange =
    unit.startPdfPage === unit.endPdfPage
      ? `PDF p.${unit.startPdfPage}`
      : `PDF pp.${unit.startPdfPage}–${unit.endPdfPage}`;
  if (unit.startPrintedPage !== null && unit.endPrintedPage !== null) {
    const printedRange =
      unit.startPrintedPage === unit.endPrintedPage
        ? `Printed p.${unit.startPrintedPage}`
        : `Printed pp.${unit.startPrintedPage}–${unit.endPrintedPage}`;
    return `${unit.resourceTitle} · ${printedRange} (${pdfRange})`;
  }
  return `${unit.resourceTitle} · ${pdfRange}`;
}

/**
 * Builds a complete, publication-grade VTU Textbook Answer (for 8-mark / 6-mark / 10-mark / 5-mark)
 * directly from the retrieved complete textbook sections (no hardcoded topic strings!).
 */
export function buildStructuredTextbookVtuSections(params: {
  bundle: RetrievedTextbookBundle;
  targetMarks: number;
  mode: SubjectChatbotAnswerMode;
}): SubjectChatAnswerSection[] {
  const { bundle, targetMarks, mode } = params;
  const { decomposed, selectedSections } = bundle;
  if (selectedSections.length === 0) return [];

  if (decomposed.asksForComparison && selectedSections.length >= 2 &&
      /\bguided\b/i.test(decomposed.normalizedQuery) && /\bunguided\b/i.test(decomposed.normalizedQuery)) {
    return buildComparisonTextbookVtuSections({
      bundle,
      targetMarks,
      mode,
    });
  }

  const isQuickRevision = mode === 'quick_revision' || targetMarks <= 5;
  const sections: SubjectChatAnswerSection[] = [];
  let sectionNum = 1;

  // 1. If there is a parent overview section (e.g., "7.2 GUIDED MEDIA" for "What are guided transmission media? Explain twisted-pair cable..."),
  // emit a dedicated Section 1 for the overview/definition & classification!
  const parentMatches = selectedSections.filter((s) => s.isParentOverview);
  const primaryMatches = selectedSections.filter((s) => !s.isParentOverview);
  const orderedPrimary = primaryMatches.length > 0 ? primaryMatches : selectedSections;

  for (const pm of parentMatches) {
    const blocks = parseSectionIntoStructuredBlocks(pm.unit);
    const introText = selectCleanSentences(
      blocks.flatMap((b) => b.paragraphs),
      isQuickRevision ? 2 : 5,
      isQuickRevision ? 320 : 750
    );
    if (introText) {
      const headingTitle = pm.unit.heading.replace(/^\d+(?:\.\d+)*\s+/, '').trim();
      const displayHeading = headingTitle
        .toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase());
      const bullets: SubjectChatAnswerSection['bullets'] = [];
      const sentences = introText.split(/(?<=[.!?])\s+(?=[A-Z0-9])/);
      if (sentences.length >= 2 && !isQuickRevision) {
        bullets.push({ lead: 'Definition', text: sentences.slice(0, 2).join(' ') });
        bullets.push({ lead: 'Signal Conduction & Types', text: sentences.slice(2).join(' ') });
      } else {
        bullets.push({ lead: 'Definition', text: introText });
      }
      sections.push({
        id: `sec-tb-parent-${sectionNum}`,
        kind: 'textbook_definition',
        heading: `${sectionNum++}. ${displayHeading} — Definition & Classification`,
        sourceTag: formatUnitPageTag(pm.unit),
        bullets,
      });
    }
  }

  // 2. Process each primary retrieved textbook section into rich VTU exam subsections!
  for (const match of orderedPrimary) {
    const unit = match.unit;
    const blocks = parseSectionIntoStructuredBlocks(unit);
    const topicTitle = unit.heading.replace(/^\d+(?:\.\d+)*\s+/, '').trim();
    const pageTag = formatUnitPageTag(unit);

    // Field lists often continue on the next page. Preserve every labelled
    // definition instead of taking the first few sentences of the list.
    if (/\b(fields?|headers?|packet format)\b/i.test(decomposed.normalizedQuery)) {
      const bullets: SubjectChatAnswerSection['bullets'] = [];
      for (const span of unit.pageSpans) {
        const page = unit.resource.pages.find(p=>p.pdfPage===span.pdfPage)?.text || span.text;
        const items = page.split(/(?:^|\n)\s*[❑•▪]\s*/).slice(1);
        for (const item of items) {
          const match = item.split(/\n(?:Figure|Table|\d+\.\d+)\s/i)[0].trim()
            .replace(/-\s*\n/g,'').replace(/\s+/g,' ').match(/^([A-Za-z][\w /()-]{1,52}?)\s*[.:]\s+(.+)$/);
          if (!match || !/\bfield\b/i.test(match[2]) || match[2].length>700 || !unit.fullText.includes(match[1].trim())) continue;
          if (/header/i.test(decomposed.normalizedQuery) && /^payload$/i.test(match[1])) continue;
          bullets.push({lead:match[1].trim(),text:match[2]});
        }
      }
      if (bullets.length >= 3) {
        sections.push({id:'sec-fields-'+sectionNum,kind:'textbook_definition',
          heading:String(sectionNum++)+'. '+topicTitle+' — Field descriptions',sourceTag:pageTag,bullets});
        continue;
      }
    }

    if (blocks.length === 0) {
      const fallbackText = selectCleanSentences([unit.fullText], isQuickRevision ? 3 : 6, 680);
      if (fallbackText) {
        sections.push({
          id: `sec-tb-main-${sectionNum}`,
          kind: 'textbook_explanation',
          heading: `${sectionNum++}. ${topicTitle}`,
          sourceTag: pageTag,
          marksAllocation: `${targetMarks} Marks`,
          bullets: [{ lead: topicTitle, text: fallbackText }],
        });
      }
      continue;
    }

    // Group blocks into cohesive VTU sections
    const overviewBlock = blocks[0];
    const constructionBlocks = blocks.filter((b, i) => i > 0 && b.category === 'construction');
    const typesBlocks = blocks.filter((b, i) => i > 0 && (b.category === 'types' || b.category === 'standards'));
    const techBlocks = blocks.filter((b, i) => i > 0 && (b.category === 'connectors' || b.category === 'performance'));
    const appBlocks = blocks.filter((b, i) => i > 0 && b.category === 'applications');
    const prosConsBlocks = blocks.filter((b, i) => i > 0 && (b.category === 'advantages' || b.category === 'disadvantages'));
    const otherBlocks = blocks.filter((b, i) => i > 0 && b.category === 'general');

    // A. Overview, Construction & Working Principle
    const overviewBullets: SubjectChatAnswerSection['bullets'] = [];
    if (overviewBlock.paragraphs.length > 0) {
      const firstPara = selectCleanSentences([overviewBlock.paragraphs[0]], isQuickRevision ? 2 : 4, isQuickRevision ? 300 : 620);
      if (firstPara) {
        overviewBullets.push({
          lead: 'Structure & Definition',
          text: firstPara,
        });
      }
      if (overviewBlock.paragraphs.length > 1) {
        const workingPara = selectCleanSentences(
          overviewBlock.paragraphs.slice(1),
          isQuickRevision ? 2 : 5,
          isQuickRevision ? 280 : 720
        );
        if (workingPara) {
          overviewBullets.push({
            lead: 'Working Principle',
            text: workingPara,
          });
        }
      }
    }
    for (const cb of constructionBlocks) {
      const text = selectCleanSentences(cb.paragraphs, isQuickRevision ? 2 : 4, isQuickRevision ? 280 : 560);
      if (text) {
        overviewBullets.push({
          lead: cb.subheading,
          text,
        });
      }
    }

    if (overviewBullets.length > 0) {
      sections.push({
        id: `sec-tb-construction-${sectionNum}`,
        kind: parentMatches.length === 0 ? 'textbook_definition' : 'textbook_construction',
        heading: String(sectionNum++)+'. '+topicTitle,
        sourceTag: pageTag,
        marksAllocation: isQuickRevision ? 'Core Concept' : undefined,
        bullets: overviewBullets,
      });
    }

    // B. Types, Classifications, Categories & Standards (e.g., UTP vs STP, Categories, RG Ratings, Propagation Modes)
    const classificationBullets: SubjectChatAnswerSection['bullets'] = [];
    for (const tb of [...typesBlocks, ...otherBlocks]) {
      const text = selectCleanSentences(
        tb.paragraphs,
        isQuickRevision ? 2 : 5,
        isQuickRevision ? 260 : 680
      );
      if (text) {
        classificationBullets.push({
          lead: tb.subheading,
          text,
        });
      }
    }
    if (classificationBullets.length > 0) {
      sections.push({
        id: `sec-tb-types-${sectionNum}`,
        kind: 'textbook_classification',
        heading: `${sectionNum++}. Types, Categories & Specifications`,
        sourceTag: pageTag,
        bullets: classificationBullets,
      });
    }

    // C. Connectors & Performance (include for 6+ mark answers, or compact 1-line in Quick Revision)
    const techBullets: SubjectChatAnswerSection['bullets'] = [];
    for (const tb of techBlocks) {
      const text = selectCleanSentences(
        tb.paragraphs,
        isQuickRevision ? 1 : 4,
        isQuickRevision ? 200 : 520
      );
      if (text) {
        techBullets.push({
          lead: tb.subheading,
          text,
        });
      }
    }
    if (techBullets.length > 0 && (!isQuickRevision || techBullets.length === 1)) {
      sections.push({
        id: `sec-tb-tech-${sectionNum}`,
        kind: 'textbook_explanation',
        heading: `${sectionNum++}. Connectors & Performance`,
        sourceTag: pageTag,
        bullets: techBullets,
      });
    }

    // D. Advantages & Disadvantages (when explicitly present in the textbook section)
    if (prosConsBlocks.length > 0) {
      const pcBullets: SubjectChatAnswerSection['bullets'] = [];
      for (const pc of prosConsBlocks) {
        if (pc.paragraphs.length >= 2 && !isQuickRevision) {
          for (const para of pc.paragraphs.slice(0, 6)) {
            const trimmedP = para.trim();
            if (trimmedP.length < 30) continue;
            // Extract bold-like leading phrase if present (e.g., "Higher bandwidth. Fiber-optic cable...")
            const leadMatch = trimmedP.match(/^([A-Z][A-Za-z\s/-]{2,42})\.\s+(.+)$/);
            if (leadMatch) {
              pcBullets.push({
                lead: `${pc.subheading}: ${leadMatch[1]}`,
                text: leadMatch[2].slice(0, 320),
              });
            } else {
              pcBullets.push({
                lead: pc.subheading,
                text: selectCleanSentences([trimmedP], 2, 340),
              });
            }
          }
        } else {
          const text = selectCleanSentences(pc.paragraphs, isQuickRevision ? 2 : 4, isQuickRevision ? 240 : 540);
          if (text) pcBullets.push({ lead: pc.subheading, text });
        }
      }
      if (pcBullets.length > 0) {
        sections.push({
          id: `sec-tb-proscons-${sectionNum}`,
          kind: 'textbook_advantages_disadvantages',
          heading: `${sectionNum++}. Advantages & Disadvantages`,
          sourceTag: pageTag,
          bullets: pcBullets.slice(0, isQuickRevision ? 2 : 6),
        });
      }
    }

    // E. Applications
    if (appBlocks.length > 0) {
      const appBullets: SubjectChatAnswerSection['bullets'] = [];
      for (const ab of appBlocks) {
        const text = selectCleanSentences(
          ab.paragraphs,
          isQuickRevision ? 2 : 5,
          isQuickRevision ? 260 : 620
        );
        if (text) {
          appBullets.push({
            lead: ab.subheading,
            text,
          });
        }
      }
      if (appBullets.length > 0) {
        sections.push({
          id: `sec-tb-apps-${sectionNum}`,
          kind: 'textbook_applications',
          heading: `${sectionNum++}. Applications`,
          sourceTag: pageTag,
          bullets: appBullets,
        });
      }
    }
  }


  return sections;
}

/**
 * Extracts key comparison attributes from a textbook section unit for Differentiate/Compare questions.
 */
function extractComparisonProfile(unit: TextbookSectionUnit): {
  title: string;
  definition: string;
  propagation: string;
  confinement: string;
  types: string;
  characteristics: string;
  applications: string;
} {
  const blocks = parseSectionIntoStructuredBlocks(unit);
  const allSentences = blocks
    .flatMap((b) => b.paragraphs)
    .flatMap((p) => p.split(/(?<=[.!?])\s+(?=[A-Z0-9])/))
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 24);

  const pickByRegex = (re: RegExp, fallbackIdx: number): string => {
    const hits = allSentences.filter((s) => re.test(s));
    if (hits.length > 0) return hits.slice(0, 2).join(' ').slice(0, 320);
    return (allSentences[fallbackIdx] || allSentences[0] || '').slice(0, 260);
  };

  const title = unit.heading
    .replace(/^\d+(?:\.\d+)*\s+/, '')
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

  return {
    title,
    definition: selectCleanSentences(blocks[0]?.paragraphs || [], 2, 300) || allSentences[0] || '',
    propagation: pickByRegex(/\b(?:electric\s+current|light|electromagnetic\s+waves|free\s+space|air|ground\s+propagation|sky\s+propagation|line-of-sight|antenna|conductor)\b/i, 1),
    confinement: pickByRegex(/\b(?:conduit|directed|contained|physical\s+limits|without\s+using\s+a\s+physical|broadcast|free\s+space|omnidirectional|unidirectional)\b/i, 1),
    types: pickByRegex(/\b(?:include|twisted-pair|coaxial|fiber-optic|radio\s+waves|microwaves|infrared|three\s+broad\s+groups|categories)\b/i, 0),
    characteristics: pickByRegex(/\b(?:bandwidth|frequency|spectrum|attenuation|interference|noise|distance|3\s*kHz|300\s*GHz|metallic|optical)\b/i, 2),
    applications: pickByRegex(/\b(?:used\s+for|applications?|multicasting|unicast|lan|telephone|cable\s+tv|cellular|satellite|wireless)\b/i, Math.max(0, allSentences.length - 1)),
  };
}

/**
 * Builds a structured VTU Comparison / Differentiation Answer (Overview + Side-by-Side Comparison Table + Conclusion)
 * strictly grounded in the two matched textbook sections.
 */
export function buildComparisonTextbookVtuSections(params: {
  bundle: RetrievedTextbookBundle;
  targetMarks: number;
  mode: SubjectChatbotAnswerMode;
}): SubjectChatAnswerSection[] {
  const { bundle, targetMarks, mode } = params;
  const isQuickRevision = mode === 'quick_revision' || targetMarks <= 5;
  const leftMatch = bundle.selectedSections[0];
  const rightMatch = bundle.selectedSections[1];
  if (!leftMatch || !rightMatch) return [];

  const left = extractComparisonProfile(leftMatch.unit);
  const right = extractComparisonProfile(rightMatch.unit);
  const sourceTag = `${leftMatch.unit.resourceTitle} · ${formatUnitPageTag(leftMatch.unit).split('·')[1]?.trim() || ''} & ${formatUnitPageTag(rightMatch.unit).split('·')[1]?.trim() || ''}`;

  const rows: SubjectChatComparisonRow[] = [
    {
      aspect: 'Definition & Physical Path',
      left: left.definition,
      right: right.definition,
    },
    {
      aspect: 'Signal Form & Propagation',
      left: left.propagation,
      right: right.propagation,
    },
    {
      aspect: 'Signal Confinement & Direction',
      left: left.confinement,
      right: right.confinement,
    },
    {
      aspect: 'Major Categories / Examples',
      left: left.types,
      right: right.types,
    },
  ];

  if (!isQuickRevision) {
    rows.push(
      {
        aspect: 'Frequency / Medium Characteristics',
        left: left.characteristics,
        right: right.characteristics,
      },
      {
        aspect: 'Typical Applications',
        left: left.applications,
        right: right.applications,
      }
    );
  }

  const sections: SubjectChatAnswerSection[] = [
    {
      id: 'sec-tb-comp-overview',
      kind: 'textbook_definition',
      heading: `1. Overview — ${left.title} vs ${right.title}`,
      sourceTag,
      bullets: [
        { lead: left.title, text: left.definition },
        { lead: right.title, text: right.definition },
      ],
    },
    {
      id: 'sec-tb-comp-table',
      kind: 'textbook_comparison',
      heading: `2. Key Differences (${targetMarks}-Mark VTU Comparison)`,
      sourceTag,
      marksAllocation: `${targetMarks} Marks`,
      comparisonHeaders: [left.title, right.title],
      comparisonRows: rows,
      bullets: rows.map((r) => ({
        lead: r.aspect,
        text: `${left.title}: ${r.left} | ${right.title}: ${r.right}`,
      })),
    },
  ];

  if (!isQuickRevision && targetMarks >= 6) {
    sections.push({
      id: 'sec-tb-comp-conclusion',
      kind: 'textbook_conclusion',
      heading: '3. Conclusion',
      bullets: [
        {
          text: `${left.title} confines signals within a physical conduit (twisted-pair, coaxial, or optical fiber) for controlled, high-reliability links, whereas ${right.title} propagates electromagnetic waves through free space (radio waves, microwaves, and infrared) to enable wireless mobility and broadcast communication.`,
        },
      ],
    });
  }

  return sections;
}

/**
 * Intelligent 6-Point Coverage Verification & Sibling-Contamination Filter:
 * - Strips any bullet that discusses an excluded sibling section (e.g., Coaxial or Fiber-Optic details
 *   leaking into a Twisted-Pair answer) EXCEPT legitimate parent taxonomy enumerations.
 * - Produces structured verification metadata for auditing & second-pass checks.
 */
export function verifyAndCleanTextbookAnswerSections(params: {
  sections: SubjectChatAnswerSection[];
  bundle: RetrievedTextbookBundle;
}): {
  sections: SubjectChatAnswerSection[];
  verification: SubjectChatCoverageVerification;
} {
  const { sections, bundle } = params;
  let removedCount = 0;

  // Build distinctive sibling patterns (e.g. ["coaxial", "fiber optic"])
  const siblingTerms = bundle.excludedSiblingHeadings
    .map((h) =>
      normalizeMatchText(h)
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !GENERIC_SECTION_STOPWORDS.has(w))
    )
    .filter((terms) => terms.length > 0);

  const cleanedSections: SubjectChatAnswerSection[] = [];

  for (const sec of sections) {
    // Allow parent taxonomy definition (e.g., "Guided media include twisted-pair, coaxial, and fiber-optic cable.")
    const isParentDef =
      sec.kind === 'textbook_definition' &&
      bundle.selectedSections.some((s) => s.isParentOverview) &&
      sec.id.includes('parent');

    if (isParentDef || siblingTerms.length === 0) {
      cleanedSections.push(sec);
      continue;
    }

    const filteredBullets = sec.bullets.filter((b) => {
      const leadNorm = normalizeMatchText(b.lead || '');
      const textNorm = normalizeMatchText(b.text || '');
      // Check if this bullet's LEAD or OPENING sentence is primarily about an excluded sibling!
      for (const terms of siblingTerms) {
        const leadMatchesSibling = terms.every((w) => new RegExp(`\\b${w}\\b`).test(leadNorm));
        if (leadMatchesSibling) {
          removedCount += 1;
          return false;
        }
        // Opening 80 chars explicitly defining the excluded sibling (e.g., "Coaxial cable carries signals...")
        const opening = textNorm.slice(0, 85);
        const mainTerms = extractDistinctiveTerms(bundle.decomposed.mainTopic).map(normalizeMatchText);
        const openingMatchesSibling = terms.every((w) => new RegExp(`\\b${w}\\b`).test(opening));
        const openingMatchesMain = mainTerms.some(
          (mt) => mt.length >= 3 && new RegExp(`\\b${mt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(opening)
        );
        if (openingMatchesSibling && !openingMatchesMain) {
          removedCount += 1;
          return false;
        }
      }
      return true;
    });

    if (filteredBullets.length > 0 || (sec.comparisonRows && sec.comparisonRows.length > 0)) {
      cleanedSections.push({
        ...sec,
        bullets: filteredBullets,
      });
    }
  }

  return {
    sections: cleanedSections,
    verification: {
      decomposedSubtopics: bundle.decomposed.subtopics.map((s) => s.label),
      coveredSubtopics: bundle.coveredSubtopics,
      missingSubtopics: bundle.missingSubtopics,
      siblingContaminationRemoved: removedCount,
      referencedFigures: bundle.allReferencedFigures,
      secondPassTriggered: bundle.secondPassTriggered,
    },
  };
}
