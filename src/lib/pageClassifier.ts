import type { TextbookPageType } from '../types/campus.ts';

/**
 * Normalizes textbook PDF text quirks such as hyphenated italics spacing
 * ("Go-Back- N" -> "Go-Back-N", "Selective- Repeat" -> "Selective-Repeat")
 * and collapses excess whitespace for consistent matching.
 */
export function normalizeTextbookText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/go[\s-]*back[\s-]+n\b/gi, 'Go-Back-N')
    .replace(/selective[\s-]+repeat\b/gi, 'Selective-Repeat')
    .replace(/stop[\s-]+and[\s-]+wait\b/gi, 'Stop-and-Wait')
    .replace(/distance[\s-]+vector\b/gi, 'Distance-Vector')
    .replace(/link[\s-]+state\b/gi, 'Link-State')
    .replace(/([a-zA-Z])-\s+([a-zA-Z])\b/g, '$1-$2');
}

/**
 * Collapses decorative letter-spaced headings common in printed textbooks
 * (e.g. "B R I E F   C O N T E N T S" -> "BRIEF CONTENTS", "P R E FAC E" -> "PREFACE").
 */
export function collapseSpacedHeading(line: string): string {
  const trimmed = line.trim();
  if (!trimmed) return '';
  // Detect lines where many short uppercase tokens (1-3 chars) are space-separated
  const tokens = trimmed.split(/\s+/);
  const shortUpper = tokens.filter((t) => /^[A-Z]{1,3}$/.test(t));
  if (tokens.length >= 4 && shortUpper.length / tokens.length >= 0.7) {
    // Preserve word breaks where multiple spaces existed; otherwise collapse closely spaced uppercase letters
    const groups = trimmed.split(/\s{2,}/);
    if (groups.length > 1) {
      return groups.map((g) => g.replace(/\s+/g, '')).join(' ');
    }
    return trimmed.replace(/\s+/g, '');
  }
  return trimmed;
}

export interface PageClassificationResult {
  pageType: TextbookPageType;
  isNonContent: boolean;
  reason: string;
}

const NON_CONTENT_PAGE_TYPES = new Set<TextbookPageType>([
  'cover',
  'copyright',
  'toc',
  'preface',
  'index',
  'bibliography',
  'blank',
  'chapter_opener',
]);

export function isNonContentPageType(pageType?: TextbookPageType): boolean {
  return Boolean(pageType && NON_CONTENT_PAGE_TYPES.has(pageType));
}

/**
 * Classifies a textbook PDF page so Contents, Brief Contents, Preface, Index,
 * Book Cover, Copyright, Bibliography, and Blank pages are explicitly rejected
 * from diagram extraction and non-exact-page RAG retrieval.
 */
export function classifyPdfPageType(params: {
  pdfPage: number;
  totalPages?: number;
  text: string;
  section?: string;
  chapter?: string;
}): PageClassificationResult {
  const rawText = (params.text || '').trim();
  const compactLen = rawText.replace(/\s+/g, '').length;

  if (compactLen < 25) {
    return {
      pageType: 'blank',
      isNonContent: true,
      reason: 'Blank or near-empty page with insufficient readable content',
    };
  }

  const lines = rawText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const firstLines = lines.slice(0, 8);
  const collapsedHeaderBlock = [
    params.section || '',
    ...firstLines.map((l) => collapseSpacedHeading(l)),
  ]
    .join('\n')
    .toUpperCase();

  // 1. Explicit Table of Contents / Brief Contents / List of Figures
  if (
    /\b(BRIEF\s*CONTENTS|TABLE\s+OF\s+CONTENTS|LIST\s+OF\s+FIGURES|LIST\s+OF\s+TABLES|DETAILED\s+CONTENTS)\b/i.test(
      collapsedHeaderBlock
    ) ||
    /^(?:[ivxlcdm]+\s+)?CONTENTS(?:\s+[ivxlcdm]+)?$/im.test(collapsedHeaderBlock) ||
    /\b(?:[ivxlcdm]{1,6}\s+CONTENTS|CONTENTS\s+[ivxlcdm]{1,6})\b/i.test(collapsedHeaderBlock)
  ) {
    return {
      pageType: 'toc',
      isNonContent: true,
      reason: 'Table of Contents / Brief Contents page',
    };
  }

  // Structural TOC heuristic: many lines listing sections/chapters followed by trailing page numbers or dotted leaders
  const tocNumberedLineCount = lines.filter(
    (l) =>
      /\.{3,}\s*\d{1,4}\s*$/.test(l) ||
      /^(?:CHAPTER\s+\d+|PART\s+[IVX]+|\d+\.\d+(?:\.\d+)?\s+[A-Z]).*\s+\d{1,4}\s*$/i.test(l)
  ).length;
  const hasFigureCaption = /(?:^|\n)\s*(?:Figure|Fig\.?)\s+\d+\.\d+/i.test(rawText);
  if (tocNumberedLineCount >= 5 && !hasFigureCaption) {
    return {
      pageType: 'toc',
      isNonContent: true,
      reason: `Detected ${tocNumberedLineCount} numbered TOC/outline rows ending in page numbers`,
    };
  }

  // 2. Preface / Foreword / Acknowledgments / About the Author (front-matter only; prevents ARQ "Acknowledgments" in body chapters!)
  const maxFrontMatterPage = params.totalPages
    ? Math.min(60, Math.ceil(params.totalPages * 0.12))
    : 45;
  const isFrontMatterRange = params.pdfPage <= maxFrontMatterPage;
  if (
    /^(?:[ivxlcdm]+\s+)?(?:PREFACE|FOREWORD|ABOUT\s+THE\s+AUTHOR|TO\s+THE\s+INSTRUCTOR|TO\s+THE\s+STUDENT|PEDAGOGICAL\s+FEATURES)(?:\s+[ivxlcdm]+)?$/im.test(
      collapsedHeaderBlock
    ) ||
    (isFrontMatterRange &&
      /\b(PREFACE|FOREWORD|ACKNOWLEDGMENTS?|ACKNOWLEDGEMENTS?|ABOUT\s+THE\s+AUTHOR|TO\s+THE\s+INSTRUCTOR|TO\s+THE\s+STUDENT|WALKTHROUGH|PEDAGOGICAL\s+FEATURES)\b/i.test(
        collapsedHeaderBlock
      ))
  ) {
    return {
      pageType: 'preface',
      isNonContent: true,
      reason: 'Front-matter Preface / Foreword / Acknowledgments page',
    };
  }

  // 3. Subject Index / Glossary / Acronyms (especially near end of book or with explicit INDEX header)
  if (
    /^(?:SUBJECT\s+|AUTHOR\s+)?INDEX(?:\s+\d{1,4})?$/im.test(collapsedHeaderBlock) ||
    /^\d{1,4}\s+INDEX$/im.test(collapsedHeaderBlock) ||
    /\b(GLOSSARY|ACRONYMS\s+AND\s+ABBREVIATIONS|LIST\s+OF\s+ACRONYMS)\b/i.test(collapsedHeaderBlock)
  ) {
    return {
      pageType: 'index',
      isNonContent: true,
      reason: 'Back-matter Index / Glossary / Acronyms page',
    };
  }

  const indexEntryLines = lines.filter((l) =>
    /^[A-Za-z0-9()/\-'\s]{2,48},\s*\d{1,4}(?:\s*[–\-]\s*\d{1,4})?(?:,\s*\d{1,4})*/.test(l)
  ).length;
  if (
    indexEntryLines >= 8 &&
    (!params.totalPages || params.pdfPage > Math.floor(params.totalPages * 0.78))
  ) {
    return {
      pageType: 'index',
      isNonContent: true,
      reason: `Back-matter Index page (${indexEntryLines} index entry lines)`,
    };
  }

  // 4. Bibliography / References
  if (
    /^(?:REFERENCES|BIBLIOGRAPHY|FURTHER\s+READING)(?:\s+\d{1,4})?$/im.test(collapsedHeaderBlock) ||
    /^\d{1,4}\s+(?:REFERENCES|BIBLIOGRAPHY)$/im.test(collapsedHeaderBlock)
  ) {
    return {
      pageType: 'bibliography',
      isNonContent: true,
      reason: 'Bibliography / References page',
    };
  }

  // 5. Copyright / Publisher Imprint / ISBN
  if (
    params.pdfPage <= 10 &&
    /(?:ISBN\s*[\d\-X]{9,}|Library\s+of\s+Congress|All\s+rights\s+reserved|Published\s+by\s+McGraw|Printed\s+in\s+the\s+United\s+States|Copyright\s*©|©\s*\d{4})/i.test(
      rawText
    )
  ) {
    return {
      pageType: 'copyright',
      isNonContent: true,
      reason: 'Copyright / Publisher imprint page',
    };
  }

  // 6. Book Cover / Half-Title / Title Page (first few pages with branding & no real body figures)
  const sentenceCount = (rawText.match(/[.!?]\s+[A-Z]/g) || []).length;
  if (
    params.pdfPage <= 5 &&
    !hasFigureCaption &&
    (sentenceCount <= 2 ||
      /(?:Fifth\s+Edition|Fourth\s+Edition|Third\s+Edition|Second\s+Edition|McGraw-Hill|Pearson|Wiley|Addison-Wesley|Forouzan\s+Networking\s+Series|Connect\s+Learn\s+Succeed)/i.test(
        rawText
      ))
  ) {
    return {
      pageType: 'cover',
      isNonContent: true,
      reason: 'Book cover / title / publisher series page',
    };
  }

  // 7. Pure Part / Chapter Opener divider with minimal prose and no figure
  if (
    !hasFigureCaption &&
    compactLen < 320 &&
    /^(?:PART\s+[IVX0-9]+|CHAPTER\s+\d+|UNIT\s+\d+)/i.test(collapsedHeaderBlock) &&
    sentenceCount <= 1
  ) {
    return {
      pageType: 'chapter_opener',
      isNonContent: true,
      reason: 'Chapter or Part divider page without diagrams',
    };
  }

  return {
    pageType: 'content',
    isNonContent: false,
    reason: 'Academic textbook content page',
  };
}

/**
 * Detects end-of-chapter Review Questions, Practice Sets, and Problem pages
 * so retrieval prioritizes primary conceptual/diagram pages over homework references.
 */
export function isExerciseOrQuizPage(text: string): boolean {
  const normalized = text.trim();
  const questionMarkerCount = (normalized.match(/\b[QP]\d{1,2}-\d{1,2}\b/g) || []).length;
  if (questionMarkerCount >= 3) return true;
  if (
    /(?:^|\n)\s*(?:REVIEW\s+QUESTIONS|PRACTICE\s+SET|EXERCISES|PROBLEMS|END-OF-CHAPTER\s+MATERIALS|QUIZ\s+QUESTIONS)\b/i.test(
      normalized.slice(0, 600)
    )
  ) {
    return true;
  }
  return false;
}

const FORBIDDEN_FIGURE_TYPE_RE =
  /\b(book[_\s-]*cover|cover|logo|publisher|brand|branding|table[_\s-]*of[_\s-]*contents|brief[_\s-]*contents|contents|preface|index|glossary|bibliography|copyright|dedication|acknowledgment|non[_\s-]*diagram|text[_\s-]*block|text[_\s-]*only|paragraph|heading|headings|decorative|watermark|header|footer|page[_\s-]*scan|full[_\s-]*page|pseudocode|code[_\s-]*listing|plain[_\s-]*table|text[_\s-]*table)\b/i;

const FORBIDDEN_CAPTION_RE =
  /(?:\b(?:B\s*R\s*I\s*E\s*F\s+C\s*O\s*N\s*T\s*E\s*N\s*T\s*S|BRIEF\s+CONTENTS|TABLE\s+OF\s+CONTENTS|P\s*R\s*E\s*F\s*A\s*C\s*E|P\s*R\s*E\s*FAC\s*E|PREFACE|FOREWORD|ACKNOWLEDGMENTS?|MCGRAW[\s-]*HILL|CONNECT\s+LEARN\s+SUCCEED|COPYRIGHT|ALL\s+RIGHTS\s+RESERVED|BOOK\s+COVER)\b|^(?:[ivxlcdm]+\s+)?CONTENTS\b|\bCONTENTS\s+[ivxlcdm]+\b|^INDEX(?:\s+\d+)?\b|^(?:Figure\s+)?Table\s+\d+(?:\.\d+)+\b|—\s*Textbook\s+Figure\s*\(PDF\s+p\.\d+\))/i;

/**
 * Stage A hard gate checking whether a candidate figure's type, caption, or description
 * represents a forbidden non-diagram element (TOC, cover, logo, preface, index, whole-page fallback).
 */
export function isForbiddenFigureTypeOrCaption(
  figureType: string,
  caption: string,
  description = ''
): { forbidden: boolean; reason?: string } {
  const collapsedCaption = collapseSpacedHeading(caption);
  if (FORBIDDEN_FIGURE_TYPE_RE.test(figureType || '')) {
    return {
      forbidden: true,
      reason: `Rejected non-diagram figure type "${figureType}"`,
    };
  }
  if (FORBIDDEN_CAPTION_RE.test(caption) || FORBIDDEN_CAPTION_RE.test(collapsedCaption)) {
    return {
      forbidden: true,
      reason: `Rejected non-diagram caption "${caption.slice(0, 80)}"`,
    };
  }
  if (
    /\b(front\s+cover|book\s+cover|corporate\s+logo|publisher\s+logo|table\s+of\s+contents|brief\s+contents|subject\s+index|preface\s+page)\b/i.test(
      description
    )
  ) {
    return {
      forbidden: true,
      reason: `Rejected non-diagram description "${description.slice(0, 80)}"`,
    };
  }
  return { forbidden: false };
}
