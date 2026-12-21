import type {
  ExtractedExamQuestion,
  SubjectAnswerFormatType,
  SubjectChatAnswerPayload,
  SubjectChatAnswerSection,
  SubjectChatCitation,
  SubjectChatCoverageVerification,
  SubjectChatbotAnswerMode,
  SubjectExtractedDiagram,
  SubjectResourceKind,
  SubjectResourcePageChunk,
  SubjectSchemeBucketCategory,
  SubjectSchemeBucketExcerpt,
  SubjectSchemePointBucket,
  SubjectSchemeQuestionEntry,
  SubjectUploadedResource,
} from '../types/campus';
import {
  GENERIC_ACADEMIC_WORDS,
  STOP_WORDS,
  computeLightweightTextEmbedding,
  cosineSimilarity,
  extractDomainKeywords,
  isGenericKeyword,
  normalizeChatbotSubjectCode,
  resourceBelongsToSubject,
  resourceIsReady,
  resourceVisibleToUser,
} from './subjectChatbotShared';
import {
  buildStructuredTextbookVtuSections,
  isFrontOrBackMatterPage,
  retrieveCompleteTextbookSections,
  verifyAndCleanTextbookAnswerSections,
  type RetrievedTextbookBundle,
} from './textbookIntelligence';

export {
  computeLightweightTextEmbedding,
  cosineSimilarity,
  extractDomainKeywords,
  normalizeChatbotSubjectCode,
  resourceBelongsToSubject,
  resourceIsReady,
  resourceVisibleToUser,
};

export const CHATBOT_MODE_LABELS: Record<SubjectChatbotAnswerMode, string> = {
  combined: 'Combined VTU Exam Answer',
  scheme_only: 'Scheme of Evaluation Only',
  textbook_only: 'Textbook-Based Answer',
  notes_only: 'Lecturer Notes Answer',
  quick_revision: 'Quick Revision',
  detailed_learning: 'Detailed Learning',
};

export interface ParsedStudentQuery {
  rawQuery: string;
  normalizedQuery: string;
  keywords: string[];
  explicitMarks: number | null;
  explicitQuestionRef: string | null;
  asksForProsCons: boolean;
  asksForDiagram: boolean;
  asksForComparison: boolean;
  asksForStepsOrPhases: boolean;
}

export interface RankedSchemeMatch {
  entry: SubjectSchemeQuestionEntry;
  score: number;
  matchedByQuestionNumber: boolean;
  matchedKeywords: string[];
}

export interface RankedResourcePassage {
  chunk: SubjectResourcePageChunk;
  resource: SubjectUploadedResource;
  score: number;
  matchedKeywords: string[];
}

export interface RankedDiagramMatch {
  diagram: SubjectExtractedDiagram;
  score: number;
  matchedKeywords: string[];
}

/**
 * Normalizes a question reference such as "Q2(b)", "Q. 2 b", "2(b)" -> "2b".
 */
export function normalizeQuestionRef(ref: string): string | null {
  const m = String(ref || '').match(/(?:q\.?\s*)?(\d{1,2})\s*[\.\(\s]*([a-e])\)?/i);
  if (!m) return null;
  return `${m[1]}${m[2].toLowerCase()}`;
}

/**
 * Parses a student's query for explicit marks, question number, and structural intent.
 */
export function parseStudentQuery(
  rawQuery: string,
  requestedMarks?: number | null
): ParsedStudentQuery {
  const trimmed = String(rawQuery || '').trim();
  const normalizedQuery = trimmed.toLowerCase().replace(/\s+/g, ' ');

  let explicitMarks: number | null =
    typeof requestedMarks === 'number' && Number.isFinite(requestedMarks) && requestedMarks > 0
      ? Math.round(requestedMarks)
      : null;

  if (!explicitMarks) {
    const marksMatch = normalizedQuery.match(/\b(2|4|5|6|7|8|10|12)\s*(?:marks?|m)\b/i);
    if (marksMatch) {
      explicitMarks = Number(marksMatch[1]);
    }
  }

  let explicitQuestionRef: string | null = null;
  const qRefMatch = trimmed.match(/\b(?:q(?:uestion)?\.?\s*)(\d{1,2})\s*[\.\(\s]*([a-e])\)?\b/i);
  if (qRefMatch) {
    explicitQuestionRef = `${qRefMatch[1]}${qRefMatch[2].toLowerCase()}`;
  }

  const keywords = extractDomainKeywords(trimmed);
  const asksForProsCons =
    /\b(pros?\s+and\s+cons?|advantages?\s+and\s+disadvantages?|merits?\s+and\s+demerits?|limitations?|drawbacks?|critics?)\b/i.test(
      normalizedQuery
    );
  const asksForDiagram =
    /\b(draw|sketch|diagram|figure|fig\.?|architecture|flowchart|block\s+diagram|illustrate|model|life\s*cycle|sdlc|process)\b/i.test(
      normalizedQuery
    );
  const asksForComparison =
    /\b(compare|comparison|contrast|difference|differences|versus|vs\.?|distinguish)\b/i.test(
      normalizedQuery
    );
  const asksForStepsOrPhases =
    /\b(phases?|stages?|steps?|activities|tasks?|framework|process|lifecycle|life\s*cycle|workflow)\b/i.test(
      normalizedQuery
    );

  return {
    rawQuery: trimmed,
    normalizedQuery,
    keywords,
    explicitMarks,
    explicitQuestionRef,
    asksForProsCons,
    asksForDiagram,
    asksForComparison,
    asksForStepsOrPhases,
  };
}

/**
 * Matches a student query against indexed VTU Scheme of Evaluation entries
 * strictly scoped to the active subject. Uses strict topic specificity so
 * generic nouns ("model", "process") never trigger a false Scheme match.
 */
function matchesIdentifiers(parsed: ParsedStudentQuery, text:string) {
  const ids = parsed.normalizedQuery.match(/\b(?:ipv[46]|tcp|udp|icmp|hdlc|bgp|ospf|ftp|smtp|http|https|dns|dhcp|ssh|crc|arp|nat|imap4?|pop3?)\b/g) || [];
  return !ids.length || ids.some(id=>new RegExp('\\b'+id+'\\b','i').test(text));
}

export function matchSchemeEntries(
  parsed: ParsedStudentQuery,
  entries: SubjectSchemeQuestionEntry[],
  activeSubjectCode: string
): RankedSchemeMatch[] {
  const scoped = entries.filter((e) =>
    resourceBelongsToSubject(e.subjectCode, activeSubjectCode)
  );
  if (scoped.length === 0) return [];

  const ranked: RankedSchemeMatch[] = [];

  for (const entry of scoped) {
    const entryRef = normalizeQuestionRef(entry.questionNumber);
    const matchedByQuestionNumber = Boolean(
      parsed.explicitQuestionRef && entryRef && parsed.explicitQuestionRef === entryRef
    );
    if (parsed.explicitQuestionRef && !matchedByQuestionNumber) continue;
    if (!matchesIdentifiers(parsed,entry.questionText+' '+entry.officialPoints.join(' '))) continue;
    const year = parsed.rawQuery.match(/\b20\d\d\b/g);
    if (year && parsed.explicitQuestionRef && !year.some(y=>entry.examSession.includes(y))) continue;

    const haystack = [
      entry.questionText,
      entry.officialPoints.join(' '),
      entry.keywords.join(' '),
      entry.diagram?.caption || '',
      entry.diagram?.title || '',
    ]
      .join(' ')
      .toLowerCase();

    const entryKeywords = new Set([
      ...entry.keywords.map((k) => k.toLowerCase()),
      ...extractDomainKeywords(entry.questionText),
    ]);

    const distinctiveQueryUnigrams = parsed.keywords.filter(
      (kw) => !kw.includes(' ') && !isGenericKeyword(kw)
    );

    let topicScore = 0;
    let specificMatchCount = 0;
    const matchedKeywords: string[] = [];

    for (const kw of parsed.keywords) {
      const isBigram = kw.includes(' ');
      const isGeneric = isGenericKeyword(kw);
      if (entryKeywords.has(kw)) {
        topicScore += isGeneric ? (isBigram ? 5 : 2) : isBigram ? 24 : 12;
        if (!isGeneric) specificMatchCount += 1;
        matchedKeywords.push(kw);
      } else if (haystack.includes(kw)) {
        topicScore += isGeneric ? (isBigram ? 3 : 1) : isBigram ? 16 : 7;
        if (!isGeneric) specificMatchCount += 1;
        matchedKeywords.push(kw);
      }
    }

    if (!matchedByQuestionNumber) {
      if (distinctiveQueryUnigrams.length > 0) {
        if (specificMatchCount === 0 || topicScore < 12) continue;
      } else if (topicScore < 16) {
        continue;
      }
    }

    const topic = distinctiveQueryUnigrams.filter(k=>!/^(q\d+|20\d\d|question|ref|only)$/.test(k));
    const titleWords = new Set(extractDomainKeywords(entry.questionText));
    if (titleWords.has('format') && (titleWords.has('packet') || titleWords.has('segment'))) {
      titleWords.add('header');
      titleWords.add('fields');
    }
    if (/\btcp\s*\/\s*ip\b/i.test(parsed.rawQuery) && !/\btcp\s*\/\s*ip\b/i.test(entry.questionText)) continue;
    if (/\bcongestion\b/i.test(parsed.rawQuery) && !titleWords.has('congestion')) continue;
    const common = topic.filter(k=>titleWords.has(k)).length;
    if (!matchedByQuestionNumber && topic.length && common === 0) continue;
    if (!matchedByQuestionNumber && topic.length >= 3 && common < 2) continue;
    if (!matchedByQuestionNumber && topic.includes('header') && !titleWords.has('header')) continue;
    let score = topicScore + (matchedByQuestionNumber ? 60 : 0) + common * 16;

    if (
      parsed.asksForProsCons &&
      /\b(pros|cons|advantages|disadvantages|critics|limitations)\b/i.test(
        `${entry.questionText} ${entry.marksBreakdown}`
      )
    ) {
      score += 12;
    }

    if (parsed.explicitMarks && entry.totalMarks === parsed.explicitMarks) {
      score += 6;
    }

    if (/2025|2026/.test(entry.examSession)) {
      score += 2;
    }

    ranked.push({
      entry,
      score,
      matchedByQuestionNumber,
      matchedKeywords: Array.from(new Set(matchedKeywords)),
    });
  }

  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

/**
 * Retrieves relevant pages/slides from Official Textbooks, Student Textbooks, or Lecturer Notes
 * strictly scoped to the active subject and visible to the active user.
 * Applies a preference boost when `preferredTextbookId` is selected.
 */
export function retrieveSubjectPassages(
  parsed: ParsedStudentQuery,
  resources: SubjectUploadedResource[],
  activeSubjectCode: string,
  options?: {
    kindFilter?: SubjectResourceKind;
    extraKeywords?: string[];
    preferredTextbookId?: string | null;
    viewerId?: string | null;
    viewerRole?: string | null;
    maxResults?: number;
  }
): RankedResourcePassage[] {
  const scopedResources = resources.filter(
    (r) =>
      resourceIsReady(r) &&
      resourceBelongsToSubject(r.subjectCode, activeSubjectCode) &&
      resourceVisibleToUser(r, options?.viewerId, options?.viewerRole) &&
      (!options?.kindFilter || r.kind === options.kindFilter)
  );
  if (scopedResources.length === 0) return [];

  const queryKeywords = Array.from(
    new Set([
      ...parsed.keywords,
      ...(options?.extraKeywords || []).map((k) => k.toLowerCase()),
    ])
  );
  const queryEmbedding = computeLightweightTextEmbedding(
    `${parsed.rawQuery} ${(options?.extraKeywords || []).join(' ')}`
  );
  const primarySet = new Set(parsed.keywords);
  const results: RankedResourcePassage[] = [];

  for (const resource of scopedResources) {
    const isPreferred = Boolean(
      options?.preferredTextbookId && resource.id === options.preferredTextbookId
    );
    for (const chunk of resource.pages) {
      if (isFrontOrBackMatterPage(chunk)) continue;
      const headingText = `${chunk.chapter} ${chunk.section} ${resource.title}`.toLowerCase();
      const tablesText = Array.isArray(chunk.tables) && chunk.tables.length > 0 ? `\n${chunk.tables.join('\n')}` : '';
      const bodyText = `${chunk.text}${tablesText}`.toLowerCase();
      let score = 0;
      let specificHits = 0;
      const matchedKeywords: string[] = [];

      for (const kw of queryKeywords) {
        if (!kw || kw.length < 2) continue;
        const isPrimary = primarySet.has(kw);
        const isBigram = kw.includes(' ');
        const isGeneric = isGenericKeyword(kw);
        const weight = isPrimary
          ? isGeneric
            ? isBigram
              ? 4
              : 2
            : isBigram
              ? 20
              : 10
          : isGeneric
            ? 1
            : isBigram
              ? 8
              : 4;

        if (headingText.includes(kw)) {
          score += weight * 1.6;
          if (!isGeneric) specificHits += 1;
          matchedKeywords.push(kw);
        } else if (bodyText.includes(kw)) {
          score += weight;
          if (!isGeneric) specificHits += 1;
          matchedKeywords.push(kw);
        }
      }

      if (specificHits === 0 || score < 10 || !matchesIdentifiers(parsed,bodyText)) continue;

      if (chunk.embedding && chunk.embedding.length === queryEmbedding.length) {
        const sim = cosineSimilarity(queryEmbedding, chunk.embedding);
        if (sim > 0.15) {
          score += Math.round(sim * 14 * 10) / 10;
        }
      }

      if (isPreferred) score += 10;

      results.push({
        chunk,
        resource,
        score,
        matchedKeywords: Array.from(new Set(matchedKeywords)),
      });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, options?.maxResults ?? 4);
}

/**
 * Selects only topic-relevant ORIGINAL diagrams extracted directly from source documents.
 * Priority when Scheme matched: Scheme Diagram -> Textbook Diagram -> Lecturer Notes Diagram.
 * Priority when NO Scheme matched: Textbook Diagram (preferring selected textbook) -> Lecturer Notes Diagram.
 */
export function selectRelevantOriginalDiagrams(
  parsed: ParsedStudentQuery,
  activeSubjectCode: string,
  matchedScheme: SubjectSchemeQuestionEntry | null,
  allCandidateDiagrams: SubjectExtractedDiagram[],
  mode: SubjectChatbotAnswerMode,
  preferredTextbookResourceTitle?: string | null
): RankedDiagramMatch[] {
  const scoped = allCandidateDiagrams.filter((d) =>
    resourceBelongsToSubject(d.subjectCode, activeSubjectCode)
  );

  const modeAllowed = scoped.filter((d) => {
    if (d.sourceKind==='scheme' && d.id!==matchedScheme?.diagram?.id) return false;
    if (mode === 'scheme_only') return d.sourceKind === 'scheme';
    if (mode === 'textbook_only') return d.sourceKind === 'textbook';
    if (mode === 'notes_only') return d.sourceKind === 'lecture_notes';
    if (!matchedScheme) return d.sourceKind !== 'scheme';
    return true;
  });

  const ranked: RankedDiagramMatch[] = [];
  const seenUrls = new Set<string>();

  for (const diagram of modeAllowed) {
    if (diagram.isFullPageFallback || !matchesIdentifiers(parsed,diagram.caption+' '+diagram.title)) continue;
    if (seenUrls.has(diagram.imageUrl)) continue;
    seenUrls.add(diagram.imageUrl);

    const hay = [
      diagram.title,
      diagram.caption,
      diagram.chapter || '',
      diagram.keywords.join(' '),
      diagram.topicTags.join(' '),
    ]
      .join(' ')
      .toLowerCase();

    let relevanceScore = 0;
    let specificHits = 0;
    const matchedKeywords: string[] = [];

    const isMatchedSchemeDiagram = Boolean(
      matchedScheme?.diagram && matchedScheme.diagram.id === diagram.id
    );
    if (isMatchedSchemeDiagram) {
      relevanceScore += 55;
      specificHits += 2;
    }

    for (const kw of parsed.keywords) {
      const isBigram = kw.includes(' ');
      const isGeneric = isGenericKeyword(kw);
      if (diagram.topicTags.some((t) => t.toLowerCase() === kw)) {
        relevanceScore += isGeneric ? 3 : isBigram ? 28 : 16;
        if (!isGeneric) specificHits += 1;
        matchedKeywords.push(kw);
      } else if (diagram.keywords.some((k) => k.toLowerCase() === kw)) {
        relevanceScore += isGeneric ? 2 : isBigram ? 22 : 12;
        if (!isGeneric) specificHits += 1;
        matchedKeywords.push(kw);
      } else if (hay.includes(kw)) {
        relevanceScore += isGeneric ? 2 : isBigram ? 16 : 7;
        if (!isGeneric) specificHits += 1;
        matchedKeywords.push(kw);
      }
    }

    if (specificHits === 0 || relevanceScore < 14) continue;

    let priorityBonus = 0;
    if (matchedScheme) {
      priorityBonus =
        diagram.sourceKind === 'scheme'
          ? 14
          : diagram.sourceKind === 'textbook'
            ? 8
            : 4;
    } else {
      priorityBonus = diagram.sourceKind === 'textbook' ? 12 : 6;
    }

    if (
      preferredTextbookResourceTitle &&
      diagram.sourceKind === 'textbook' &&
      diagram.sourceTitle === preferredTextbookResourceTitle
    ) {
      priorityBonus += 6;
    }

    ranked.push({
      diagram,
      score: relevanceScore + priorityBonus,
      matchedKeywords: Array.from(new Set(matchedKeywords)),
    });
  }

  ranked.sort((a, b) => b.score - a.score);

  const selected: RankedDiagramMatch[] = [];
  const usedKinds = new Set<string>();
  for (const item of ranked) {
    if (selected.length >= 6) break;
    // Allow one per sourceKind first, then additional diverse candidates for "More diagrams"
    if (usedKinds.has(item.diagram.sourceKind) && selected.length < 2) continue;
    usedKinds.add(item.diagram.sourceKind);
    selected.push(item);
  }
  return selected;
}

const KNOWN_MODEL_PHASE_PROFILES: Array<{
  author: string;
  authorPattern: RegExp;
  phases: string[];
}> = [
  {
    author: 'Pressman',
    authorPattern: /\bpressman\b/i,
    phases: ['Communication', 'Planning', 'Modeling', 'Construction', 'Deployment'],
  },
  {
    author: 'Sommerville',
    authorPattern: /\bsommerville\b/i,
    phases: [
      'Requirements Definition',
      'System and Software Design',
      'Implementation and Unit Testing',
      'Integration and System Testing',
      'Operation and Maintenance',
    ],
  },
];

/**
 * Extracts phase names and optional model/author attribution from a diagram's metadata
 * (and optional related text such as matched scheme points).
 */
export function extractDiagramPhaseNames(
  diagram: SubjectExtractedDiagram,
  relatedText = ''
): { modelAuthor?: string; phases: string[] } {
  const combined = `${diagram.title} ${diagram.caption} ${diagram.sourceTitle} ${diagram.keywords.join(' ')} ${diagram.topicTags.join(' ')} ${relatedText}`;
  const lower = combined.toLowerCase();
  const isWaterfallTopic = /\b(waterfall|classic\s+life\s*cycle|sequential\s+model)\b/i.test(
    `${diagram.title} ${diagram.caption} ${diagram.topicTags.join(' ')} ${relatedText}`
  );

  for (const profile of KNOWN_MODEL_PHASE_PROFILES) {
    let fullPhraseHits = 0;
    let headHits = 0;
    for (const p of profile.phases) {
      const pLower = p.toLowerCase();
      if (lower.includes(pLower)) {
        fullPhraseHits += 1;
        headHits += 1;
      } else {
        const head = pLower.split(/\s+and\s+|\s+/)[0];
        if (head.length >= 5 && lower.includes(head)) {
          headHits += 1;
        }
      }
    }
    const matched =
      fullPhraseHits >= 3 ||
      (isWaterfallTopic &&
        (headHits >= 2 || (profile.authorPattern.test(combined) && headHits >= 1)));
    if (matched) {
      return { modelAuthor: profile.author, phases: [...profile.phases] };
    }
  }

  // Fallback: extract arrow/comma-separated list from "showing A, B, C and D" or "A -> B -> C"
  const showingMatch = `${diagram.caption} ${diagram.title}`.match(
    /(?:showing|phases?|stages?|steps?)\s*(?::|of)?\s*([A-Z][A-Za-z0-9 &/-]{4,160})/i
  );
  if (showingMatch) {
    const rawList = showingMatch[1]
      .split(/\s*(?:->|→|,|\band\b)\s*/i)
      .map((s) => s.replace(/[().:;]+$/g, '').trim())
      .filter((s) => s.length >= 3 && s.length <= 45);
    if (rawList.length >= 3) {
      return { phases: Array.from(new Set(rawList)).slice(0, 7) };
    }
  }

  return { phases: [] };
}

/**
 * Checks whether two diagrams use conflicting terminology/phase sets (e.g. Pressman vs Sommerville).
 */
export function doDiagramPhasesConflict(
  primaryMeta: { modelAuthor?: string; phases: string[] },
  secondMeta: { modelAuthor?: string; phases: string[] }
): boolean {
  if (
    primaryMeta.modelAuthor &&
    secondMeta.modelAuthor &&
    primaryMeta.modelAuthor !== secondMeta.modelAuthor
  ) {
    return true;
  }
  if (primaryMeta.phases.length < 2 || secondMeta.phases.length < 2) {
    return false;
  }
  const toSet = (items: string[]) =>
    new Set(
      items
        .flatMap((p) => p.toLowerCase().split(/[^a-z0-9]+/))
        .filter((w) => w.length >= 4 && !STOP_WORDS.has(w))
    );
  const a = toSet(primaryMeta.phases);
  const b = toSet(secondMeta.phases);
  if (a.size === 0 || b.size === 0) return false;
  let overlap = 0;
  for (const tok of a) {
    if (b.has(tok)) overlap += 1;
  }
  const jaccard = overlap / (a.size + b.size - overlap);
  return jaccard < 0.45;
}

function getDefaultDiagramSlotLabel(diagram: SubjectExtractedDiagram): string {
  if (diagram.sourceKind === 'scheme') return 'Scheme Diagram';
  if (diagram.sourceKind === 'textbook') {
    return diagram.sourceLabel === 'Student Textbook' ? 'Student Textbook Diagram' : 'Textbook Diagram';
  }
  return diagram.sourceLabel === 'Slides' ? 'Slides Diagram' : 'Lecturer Notes Diagram';
}

/**
 * Rejoins soft-wrapped PDF lines into complete sentences and filters out bare chapter/figure headings.
 */
function splitPassageSentences(text: string): string[] {
  const rawLines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const isBareHeading = (line: string): boolean => {
    if (/^(?:chapter|module|unit)\s+\d+/i.test(line)) return true;
    if (line.length < 90 && /^\d+\.\d+(?:\.\d+)?\s+[A-Z]/.test(line) && !/[.!?]$/.test(line)) {
      return true;
    }
    if (/^(?:figure|fig\.?)\s*\d/i.test(line)) return true;
    if (line.length < 75 && /:$/.test(line) && !/\b(is|are|was|were|includes?|provides?|covers?|combines?)\b/i.test(line)) {
      return true;
    }
    return false;
  };

  const startsNewBlock = (line: string): boolean =>
    /^[-•*→]\s*/.test(line) ||
    /^\d+[\.\)]\s+[A-Z]/.test(line) ||
    /^(?:example|note|advantages?|disadvantages?|problems?|key\s+principles?)\b/i.test(line);

  const mergedBlocks: string[] = [];
  for (const line of rawLines) {
    if (isBareHeading(line)) continue;
    const cleaned = line.replace(/^[-•*→]\s*/, '');
    if (
      mergedBlocks.length > 0 &&
      !startsNewBlock(line) &&
      !/[.!?]$/.test(mergedBlocks[mergedBlocks.length - 1])
    ) {
      mergedBlocks[mergedBlocks.length - 1] = `${mergedBlocks[mergedBlocks.length - 1]} ${cleaned}`;
    } else {
      mergedBlocks.push(cleaned);
    }
  }

  return mergedBlocks
    .flatMap((block) => block.split(/(?<=[.!?])\s+(?=[A-Z0-9])/))
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 28 && s.length <= 460);
}

function normalizeForDuplicateCheck(text: string): { cleaned: string; tokens: Set<string> } {
  const cleaned = text
    .replace(/\(\s*\d+(?:\.\d+)?\s*(?:marks?|m)\s*\)/gi, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = new Set(
    cleaned.split(' ').filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
  );
  return { cleaned, tokens };
}

/**
 * Returns true if candidate sentence is identical or near-identical to reference text
 * without contributing meaningful new information.
 */
export function isNearDuplicateSentence(reference: string, candidate: string): boolean {
  const a = normalizeForDuplicateCheck(reference);
  const b = normalizeForDuplicateCheck(candidate);
  if (!a.cleaned || !b.cleaned) return false;
  if (a.cleaned === b.cleaned) return true;
  if (a.tokens.size === 0 || b.tokens.size === 0) return false;

  let overlap = 0;
  for (const t of a.tokens) {
    if (b.tokens.has(t)) overlap += 1;
  }
  const novelInCandidate = Array.from(b.tokens).filter((t) => !a.tokens.has(t));
  if (b.cleaned.length <= a.cleaned.length && a.cleaned.includes(b.cleaned)) return true;
  if (b.cleaned.includes(a.cleaned) && novelInCandidate.length < 4) return true;

  const jaccard = overlap / (a.tokens.size + b.tokens.size - overlap);
  const containB = overlap / b.tokens.size;
  return (jaccard >= 0.72 || containB >= 0.85) && novelInCandidate.length < 4;
}

function hasWholeKeyword(textLower: string, kw: string): boolean {
  const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(textLower);
}

/**
 * Finds the best textbook/notes sentence(s) that specifically expand a single official
 * Scheme of Evaluation keyword or marking point, rejecting near-duplicates and weak single-word matches.
 */
export function findExpansionForSchemePoint(
  officialPoint: string,
  passages: RankedResourcePassage[],
  usedSentences: Set<string>,
  maxSentences = 2
): { text: string; sourceLabel: string } | null {
  if (passages.length === 0) return null;
  const cleanPt = officialPoint.replace(/\(\s*\d+(?:\.\d+)?\s*(?:marks?|m)\s*\)/gi, '').trim();
  const pointKeywords = extractDomainKeywords(cleanPt);
  const specificPointKws = pointKeywords.filter(
    (kw) => !kw.includes(' ') && !GENERIC_ACADEMIC_WORDS.has(kw) && !STOP_WORDS.has(kw) && kw.length >= 4
  );
  const specificBigramKws = pointKeywords.filter((kw) => kw.includes(' '));
  if (specificPointKws.length === 0 && specificBigramKws.length === 0) return null;

  const candidates: Array<{
    sentence: string;
    score: number;
    sourceLabel: string;
  }> = [];

  for (const match of passages) {
    const sentences = splitPassageSentences(match.chunk.text);
    const pageInfo =
      match.chunk.slideNumber !== null
        ? `${match.resource.title}, Slide ${match.chunk.slideNumber}`
        : match.chunk.printedPage !== null
          ? `${match.resource.title}, Printed p.${match.chunk.printedPage} (PDF p.${match.chunk.pdfPage})`
          : `${match.resource.title}, PDF p.${match.chunk.pdfPage}`;

    for (const sentence of sentences) {
      if (usedSentences.has(sentence)) continue;
      if (isNearDuplicateSentence(officialPoint, sentence)) continue;

      const low = sentence.toLowerCase();
      let score = 0;
      let specificHits = 0;
      let hasBigramHit = false;
      for (const kw of pointKeywords) {
        const isBigram = kw.includes(' ');
        const isGeneric =
          !isBigram && (GENERIC_ACADEMIC_WORDS.has(kw) || STOP_WORDS.has(kw) || kw.length < 4);
        if (hasWholeKeyword(low, kw)) {
          score += isBigram ? 12 : isGeneric ? 1 : 6;
          if (!isGeneric) specificHits += 1;
          if (isBigram) hasBigramHit = true;
        }
      }
      const isShortTopicPoint = specificPointKws.length <= 2;
      const meetsRelevance =
        (hasBigramHit && score >= 12) ||
        (specificHits >= 2 && score >= 12) ||
        (isShortTopicPoint && specificHits >= 1 && score >= 6);
      if (meetsRelevance) {
        candidates.push({ sentence, score, sourceLabel: pageInfo });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const chosen = candidates.slice(0, maxSentences);
  if (chosen.length === 0) return null;
  for (const c of chosen) usedSentences.add(c.sentence);

  return {
    text: chosen.map((c) => c.sentence).join(' '),
    sourceLabel: chosen[0].sourceLabel,
  };
}

/**
 * Extracts crisp top sentences from textbook or lecturer notes passages for normal VTU format.
 */
function extractRankedSentencesFromPassages(
  passages: RankedResourcePassage[],
  keywords: string[],
  maxCount: number,
  excludeSet?: Set<string>
): Array<{ sentence: string; section: string; sourceTag: string }> {
  const scored: Array<{
    sentence: string;
    section: string;
    sourceTag: string;
    score: number;
    order: number;
  }> = [];
  let order = 0;

  for (const match of passages) {
    const sentences = splitPassageSentences(match.chunk.text);
    const loc =
      match.chunk.slideNumber !== null
        ? `Slide ${match.chunk.slideNumber}`
        : match.chunk.printedPage !== null
          ? `Printed p.${match.chunk.printedPage} / PDF p.${match.chunk.pdfPage}`
          : `PDF p.${match.chunk.pdfPage}`;
    for (const sentence of sentences) {
      if (excludeSet?.has(sentence)) continue;
      const low = sentence.toLowerCase();
      let score = 0;
      for (const kw of keywords) {
        if (low.includes(kw)) score += kw.includes(' ') ? 6 : 2;
      }
      scored.push({
        sentence,
        section: match.chunk.section || match.chunk.chapter,
        sourceTag: `${match.resource.title} (${loc})`,
        score,
        order: order++,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  const picked = scored.slice(0, maxCount).sort((a, b) => a.order - b.order);
  if (excludeSet) {
    for (const p of picked) excludeSet.add(p.sentence);
  }
  return picked.map(({ sentence, section, sourceTag }) => ({
    sentence,
    section,
    sourceTag,
  }));
}

export function getResourceCitationLabel(
  resource: SubjectUploadedResource
): 'Prescribed Textbook' | 'Student Textbook' | 'Lecturer Notes' | 'Slides' {
  if (resource.fileType === 'pptx' || resource.fileType === 'ppt') return 'Slides';
  if (resource.kind === 'lecture_notes') return 'Lecturer Notes';
  return resource.visibility === 'student_private'
    ? 'Student Textbook'
    : 'Prescribed Textbook';
}

const DIAGRAM_POINT_RE =
  /\b(fig(?:ure)?|diagram|schematic|flowchart|sketch|block\s+diagram|architecture\s+diagram|neat\s+(?:sketch|diagram)|schematic\s+representation)\b/i;
const CONS_POINT_RE =
  /\b(disadvantages?|cons|drawbacks?|limitations?|weakness(?:es)?|demerits?|difficult|rarely|must\s+have|unable|not\s+available|until\s+late|blocking|wait\s+for|inflexible|costly|risk|problem|challenge|cannot|hard\s+to|unsuitable)\b/i;
const PROS_POINT_RE =
  /\b(advantages?|pros|merits?|benefits?|strengths?|simple|easy\s+to|well[- ]defined|clear\s+milestones?|suited\s+for|works\s+well|disciplined)\b/i;

/**
 * Classifies an official Scheme of Evaluation marking point into a rubric bucket category.
 */
export function classifySchemePoint(point: string): SubjectSchemeBucketCategory {
  if (DIAGRAM_POINT_RE.test(point)) return 'diagram';
  if (CONS_POINT_RE.test(point)) return 'cons';
  if (PROS_POINT_RE.test(point)) return 'pros';
  return 'description';
}

function parseMarksLabelCategory(label: string): SubjectSchemeBucketCategory {
  const low = label.toLowerCase();
  if (/\b(diagram|fig|figure|sketch|flowchart|schematic)\b/.test(low)) return 'diagram';
  if (/\b(pros|advantages?|merits?|benefits?|strengths?)\b/.test(low)) return 'pros';
  if (/\b(cons|disadvantages?|demerits?|drawbacks?|limitations?|weakness)\b/.test(low)) return 'cons';
  if (/\b(description|explanation|working|phases?|steps?|definition|overview|architecture|concept|principle|comparison|types?)\b/.test(low)) {
    return 'description';
  }
  return 'other';
}

/**
 * Parses a Scheme entry's `marksBreakdown` string into rubric buckets and maps every
 * `officialPoint` into its matching bucket, flagging empty expected buckets as `missingFromScheme`.
 */
export function bucketSchemePoints(entry: SubjectSchemeQuestionEntry): SubjectSchemePointBucket[] {
  const breakdown = (entry.marksBreakdown || '').trim();
  const parsedSegments: Array<{ label: string; marks: number }> = [];

  // Match labelled mark segments such as "Description: 4 Marks, Pros and Cons: 4 Marks"
  const segRegex = /([A-Za-z][A-Za-z &/+-]{1,45}?)\s*[:=-]\s*(\d+(?:\.\d+)?)\s*(?:marks?|m\b)?/gi;
  let match: RegExpExecArray | null;
  while ((match = segRegex.exec(breakdown)) !== null) {
    const rawLabel = match[1].replace(/^[\s,(]+|[\s,)]+$/g, '').trim();
    const marks = Number(match[2]);
    if (rawLabel && Number.isFinite(marks) && marks > 0) {
      parsedSegments.push({ label: rawLabel, marks });
    }
  }

  const buckets: SubjectSchemePointBucket[] = [];
  const pushBucket = (
    label: string,
    category: SubjectSchemeBucketCategory,
    allocatedMarks: number | null
  ) => {
    buckets.push({
      id: `bucket-${category}-${buckets.length + 1}`,
      label,
      category,
      allocatedMarks,
      schemePoints: [],
      missingFromScheme: false,
      retrievedExcerpts: [],
    });
  };

  for (const seg of parsedSegments) {
    const low = seg.label.toLowerCase();
    const hasPros = /\b(pros|advantages?|merits?|benefits?)\b/.test(low);
    const hasCons = /\b(cons|disadvantages?|demerits?|drawbacks?|limitations?)\b/.test(low);
    if (hasPros && hasCons) {
      const halfMarks = Math.round((seg.marks / 2) * 10) / 10;
      pushBucket('Pros', 'pros', halfMarks);
      pushBucket('Cons', 'cons', halfMarks);
    } else {
      pushBucket(seg.label, parseMarksLabelCategory(seg.label), seg.marks);
    }
  }

  if (buckets.length === 0) {
    pushBucket('Description', 'description', entry.totalMarks || null);
  }

  for (const pt of entry.officialPoints) {
    const ptCategory = classifySchemePoint(pt);
    let target = buckets.find((b) => b.category === ptCategory);
    if (!target && ptCategory === 'diagram') {
      pushBucket('Diagram', 'diagram', null);
      target = buckets[buckets.length - 1];
    }
    if (!target && ptCategory === 'other') {
      target = buckets.find((b) => b.category === 'description') || buckets[0];
    }
    if (!target) {
      const displayLabel =
        ptCategory === 'pros'
          ? 'Pros'
          : ptCategory === 'cons'
            ? 'Cons'
            : ptCategory === 'diagram'
              ? 'Diagram'
              : 'Description';
      pushBucket(displayLabel, ptCategory, null);
      target = buckets[buckets.length - 1];
    }
    target.schemePoints.push(pt);
  }

  // Flag expected rubric buckets that have zero official marking points in the scheme
  for (const bucket of buckets) {
    if (bucket.schemePoints.length === 0) {
      bucket.missingFromScheme = true;
    }
  }

  return buckets;
}

const BUCKET_CATEGORY_SIGNAL_TERMS: Record<SubjectSchemeBucketCategory, string[]> = {
  diagram: ['diagram', 'figure', 'phases', 'flow', 'model', 'stages'],
  description: ['phases', 'steps', 'process', 'definition', 'working', 'sequential'],
  pros: ['advantage', 'advantages', 'simple', 'easy', 'milestone', 'well-defined', 'suited', 'merit', 'benefit'],
  cons: ['disadvantage', 'disadvantages', 'limitation', 'drawback', 'difficult', 'rarely', 'blocking', 'wait', 'late'],
  other: [],
};

export interface RankedBucketCorpusEntry {
  passageId: string;
  chunk: SubjectResourcePageChunk;
  resource: SubjectUploadedResource;
  passageText: string;
  tokens: string[];
  tf: Map<string, number>;
  headingLower: string;
  bodyLower: string;
}

function tokenizeBm25(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function segmentChunkForBucketRetrieval(chunk: SubjectResourcePageChunk): string[] {
  const normalized = chunk.text.replace(
    /\s+(?=(?:Advantages?|Disadvantages?|Limitations?|Drawbacks?|Pros|Cons)\s*(?:of\b|:))/gi,
    '\n\n'
  );
  const paragraphs = normalized
    .split(/\n{2,}|(?=\r?\n\s*(?:\d+[\.\)]|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\s*:))/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length >= 35);
  if (paragraphs.length > 0 && paragraphs.every((p) => p.length <= 750)) {
    return paragraphs.slice(0, 10);
  }
  const sentences = splitPassageSentences(normalized);
  if (sentences.length <= 3) {
    const compact = normalized.replace(/\s+/g, ' ').trim();
    return compact.length >= 35 ? [compact] : [];
  }
  const windows: string[] = [];
  for (let i = 0; i < sentences.length; i += 2) {
    const windowText = sentences.slice(i, i + 3).join(' ').trim();
    if (windowText.length >= 35) windows.push(windowText);
  }
  return windows.slice(0, 10);
}

/**
 * Builds an indexed passage corpus across scoped ready resources for BM25 + semantic bucket retrieval.
 */
export function buildBucketPassageCorpus(resources: SubjectUploadedResource[]): {
  entries: RankedBucketCorpusEntry[];
  df: Map<string, number>;
  avgdl: number;
} {
  const entries: RankedBucketCorpusEntry[] = [];
  const df = new Map<string, number>();
  let totalLen = 0;

  for (const resource of resources) {
    for (const chunk of resource.pages) {
      if (isFrontOrBackMatterPage(chunk)) continue;
      const segments = segmentChunkForBucketRetrieval(chunk);
      const headingLower = `${chunk.chapter} ${chunk.section} ${resource.title}`.toLowerCase();
      segments.forEach((passageText, segIdx) => {
        const tokens = tokenizeBm25(`${chunk.section || chunk.chapter} ${passageText}`);
        if (tokens.length === 0) return;
        const tf = new Map<string, number>();
        for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
        for (const uniq of tf.keys()) df.set(uniq, (df.get(uniq) || 0) + 1);
        totalLen += tokens.length;
        entries.push({
          passageId: `${chunk.id}::seg${segIdx}`,
          chunk,
          resource,
          passageText,
          tokens,
          tf,
          headingLower,
          bodyLower: passageText.toLowerCase(),
        });
      });
    }
  }

  return {
    entries,
    df,
    avgdl: entries.length > 0 ? totalLen / entries.length : 40,
  };
}

export const MIN_BUCKET_RELEVANCE_SCORE = 4.5;

/**
 * Retrieves 2-4 strictly relevant passages for one rubric bucket using Okapi BM25 + cosine similarity
 * (using dense embeddings when provided, falling back to 64-dim FNV-1a vectors), enforcing a minimum cutoff.
 */
export function retrieveBucketPassages(params: {
  topicQuery: string;
  bucket: SubjectSchemePointBucket;
  primaryPhases?: string[];
  corpus: ReturnType<typeof buildBucketPassageCorpus>;
  queryEmbedding?: number[];
  chunkEmbeddings?: Map<string, number[]>;
  preferredTextbookId?: string | null;
  maxResults?: number;
  minScoreCutoff?: number;
}): Array<SubjectSchemeBucketExcerpt & { chunkId: string; resourceId: string; citationKey: string }> {
  const {
    topicQuery,
    bucket,
    primaryPhases = [],
    corpus,
    queryEmbedding: providedQueryEmbedding,
    chunkEmbeddings,
    preferredTextbookId,
    maxResults = 3,
    minScoreCutoff = providedQueryEmbedding ? MIN_BUCKET_RELEVANCE_SCORE : 3.0,
  } = params;

  if (corpus.entries.length === 0) return [];

  const topicKeywords = extractDomainKeywords(topicQuery);
  const specificTopicTerms = topicKeywords.filter((k) => !isGenericKeyword(k));
  const categoryTerms = BUCKET_CATEGORY_SIGNAL_TERMS[bucket.category] || [];
  const queryText = [
    topicQuery,
    bucket.label,
    bucket.schemePoints.join(' '),
    bucket.category === 'description' || bucket.category === 'diagram' ? primaryPhases.join(' ') : '',
    bucket.missingFromScheme ? categoryTerms.join(' ') : '',
  ]
    .filter(Boolean)
    .join(' ');

  const queryTokens = Array.from(new Set(tokenizeBm25(queryText)));
  const bucketSpecificTerms = Array.from(
    new Set([
      ...extractDomainKeywords(`${bucket.label} ${bucket.schemePoints.join(' ')}`).filter(
        (k) => !isGenericKeyword(k)
      ),
      ...categoryTerms,
    ])
  );

  const hashQueryVec = computeLightweightTextEmbedding(queryText);
  const N = corpus.entries.length;
  const k1 = 1.4;
  const b = 0.75;

  const scored: Array<{
    entry: RankedBucketCorpusEntry;
    score: number;
  }> = [];

  for (const entry of corpus.entries) {
    // Reject verbatim/near-duplicate repetitions of scheme points when expanding non-empty points
    if (
      bucket.schemePoints.some((sp) => isNearDuplicateSentence(sp, entry.passageText)) &&
      entry.passageText.length < 220
    ) {
      continue;
    }

    const topicText = `${entry.headingLower} ${entry.bodyLower}`;
    let topicHits = 0;
    for (const tk of specificTopicTerms) {
      if (topicText.includes(tk)) topicHits += tk.includes(' ') ? 2 : 1;
    }
    if (specificTopicTerms.length > 0 && topicHits === 0) continue;

    // BM25 accumulation
    let bm25 = 0;
    for (const qt of queryTokens) {
      const freq = entry.tf.get(qt) || 0;
      if (freq === 0) continue;
      const docFreq = corpus.df.get(qt) || 1;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const tfNorm = (freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (entry.tokens.length / corpus.avgdl)));
      const termWeight = specificTopicTerms.includes(qt) ? 1.35 : 1.0;
      bm25 += idf * tfNorm * termWeight;
    }

    // Category / bucket point affinity bonus
    let bucketSignalHits = 0;
    for (const bt of bucketSpecificTerms) {
      if (entry.bodyLower.includes(bt) || entry.headingLower.includes(bt)) {
        bucketSignalHits += 1;
      }
    }

    // Dense embedding similarity when available; fallback to 64-dim FNV-1a
    let semanticScore = 0;
    const denseChunkVec = chunkEmbeddings?.get(entry.chunk.id) || entry.chunk.embedding;
    if (
      providedQueryEmbedding &&
      denseChunkVec &&
      providedQueryEmbedding.length === denseChunkVec.length &&
      denseChunkVec.length >= 128
    ) {
      const sim = cosineSimilarity(providedQueryEmbedding, denseChunkVec);
      if (sim > 0.25) semanticScore = sim * 8;
    } else {
      const hashChunkVec = computeLightweightTextEmbedding(entry.passageText);
      const sim = cosineSimilarity(hashQueryVec, hashChunkVec);
      if (sim > 0.22) semanticScore = sim * 3.5;
    }

    const preferredBoost =
      preferredTextbookId && entry.resource.id === preferredTextbookId ? 0.6 : 0;
    const categoryBoost = Math.min(bucketSignalHits, 3) * 0.9;
    const totalScore = Math.round((bm25 + semanticScore + categoryBoost + preferredBoost) * 100) / 100;

    // For missing buckets (e.g. missing Pros), insist on at least one category signal or strong dense match
    if (
      bucket.missingFromScheme &&
      (bucket.category === 'pros' || bucket.category === 'cons') &&
      bucketSignalHits === 0 &&
      semanticScore < 3.6
    ) {
      continue;
    }

    if (totalScore >= minScoreCutoff) {
      scored.push({ entry, score: totalScore });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  const chosen: typeof scored = [];
  const seenText = new Set<string>();
  for (const item of scored) {
    if (chosen.length >= maxResults) break;
    const isDup = chosen.some((c) => isNearDuplicateSentence(c.entry.passageText, item.entry.passageText));
    if (isDup || seenText.has(item.entry.passageText)) continue;
    seenText.add(item.entry.passageText);
    chosen.push(item);
  }

  return chosen.map(({ entry, score }) => ({
    citationIndex: 0,
    sourceLabel: getResourceCitationLabel(entry.resource),
    sourceTitle: entry.resource.title,
    pdfPage: entry.chunk.pdfPage,
    printedPage: entry.chunk.printedPage,
    slideNumber: entry.chunk.slideNumber,
    section: entry.chunk.section || entry.chunk.chapter,
    text: entry.passageText,
    score,
    chunkId: entry.chunk.id,
    resourceId: entry.resource.id,
    citationKey: `${entry.resource.id}::p${entry.chunk.pdfPage}`,
  }));
}

export interface SchemeCoverageCheckResult {
  covered: boolean;
  coveredPoints: string[];
  missingPoints: string[];
  coverageRatio: number;
}

/**
 * Verifies that composed scheme-aligned answer prose preserves all mandatory official scheme points.
 */
export function validateSchemeCoverage(
  composedText: string,
  entry: SubjectSchemeQuestionEntry
): SchemeCoverageCheckResult {
  const cleanAnswer = composedText.toLowerCase();
  if (!cleanAnswer.trim()) {
    return {
      covered: false,
      coveredPoints: [],
      missingPoints: [...entry.officialPoints],
      coverageRatio: 0,
    };
  }

  const answerSentences = splitPassageSentences(composedText);
  const coveredPoints: string[] = [];
  const missingPoints: string[] = [];

  for (const point of entry.officialPoints) {
    const cleanPoint = point.replace(/\(\s*\d+(?:\.\d+)?\s*(?:marks?|m)\s*\)/gi, '').trim();
    const kws = extractDomainKeywords(cleanPoint).filter((k) => !isGenericKeyword(k));
    const singleTokens = tokenizeBm25(cleanPoint).filter((w) => w.length >= 4);
    const checkTerms = Array.from(new Set([...kws, ...singleTokens]));

    let termHits = 0;
    for (const term of checkTerms) {
      if (cleanAnswer.includes(term)) termHits += 1;
    }

    const ptVec = computeLightweightTextEmbedding(cleanPoint);
    let maxSim = cosineSimilarity(ptVec, computeLightweightTextEmbedding(composedText));
    for (const sent of answerSentences) {
      const sim = cosineSimilarity(ptVec, computeLightweightTextEmbedding(sent));
      if (sim > maxSim) maxSim = sim;
    }

    const minHitsRequired = checkTerms.length >= 4 ? 2 : 1;
    const ratio = checkTerms.length > 0 ? termHits / checkTerms.length : 1;
    const isCovered =
      (termHits >= minHitsRequired && (ratio >= 0.35 || termHits >= 3)) ||
      (maxSim >= 0.42 && termHits >= 1);

    if (isCovered) {
      coveredPoints.push(point);
    } else {
      missingPoints.push(point);
    }
  }

  const total = entry.officialPoints.length || 1;
  return {
    covered: missingPoints.length === 0,
    coveredPoints,
    missingPoints,
    coverageRatio: Math.round((coveredPoints.length / total) * 100) / 100,
  };
}

function cleanSchemePointProse(point: string): string {
  return point
    .replace(/\(\s*\d+(?:\.\d+)?\s*(?:marks?|m)\s*\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.]?$/, '.');
}

function extractSentencesWithCitations(
  excerpts: SubjectSchemeBucketExcerpt[],
  maxSentences: number,
  exclude = new Set<string>(),
  categoryFilter?: SubjectSchemeBucketCategory
): string[] {
  const out: string[] = [];
  for (const ex of excerpts) {
    const sents = splitPassageSentences(ex.text);
    for (const s of sents) {
      if (out.length >= maxSentences) break;
      if (exclude.has(s)) continue;
      if (s.length < 28) continue;
      if (/^(?:advantages?|disadvantages?|pros|cons|limitations?|drawbacks?)\s*(?:of\b[^.]*)?[.!:]*$/i.test(s.trim())) {
        continue;
      }
      if (categoryFilter === 'pros' && CONS_POINT_RE.test(s) && !PROS_POINT_RE.test(s)) {
        continue;
      }
      if (categoryFilter === 'cons' && PROS_POINT_RE.test(s) && !CONS_POINT_RE.test(s)) {
        continue;
      }
      exclude.add(s);
      const citeTag = ex.citationIndex > 0 ? ` [S${ex.citationIndex}]` : '';
      out.push(`${s.replace(/[.!?]+$/, '')}.${citeTag}`);
    }
    if (out.length >= maxSentences) break;
  }
  return out;
}

/**
 * Deterministic flowing VTU topper-style prose builder used both as initial structure and when
 * the LLM composition step is unavailable or fails coverage verification.
 */
export function composeDeterministicSchemeAnswer(params: {
  questionHeading: string;
  targetMarks: number;
  schemeEntry: SubjectSchemeQuestionEntry;
  buckets: SubjectSchemePointBucket[];
  primaryDiagram?: SubjectExtractedDiagram;
  mode: SubjectChatbotAnswerMode;
}): string {
  const { schemeEntry, buckets, primaryDiagram, targetMarks, mode } = params;
  const isCompact = mode === 'quick_revision' || targetMarks <= 2;
  const usedSentences = new Set<string>();
  const lines: string[] = [];

  const descBucket = buckets.find((b) => b.category === 'description');
  const diagBucket = buckets.find((b) => b.category === 'diagram');
  const prosBucket = buckets.find((b) => b.category === 'pros');
  const consBucket = buckets.find((b) => b.category === 'cons');
  const otherBuckets = buckets.filter(
    (b) => !['diagram', 'description', 'pros', 'cons'].includes(b.category)
  );

  const primaryPhases = primaryDiagram?.phaseNames || [];
  const introSource =
    descBucket?.retrievedExcerpts[0] || diagBucket?.retrievedExcerpts[0] || buckets.flatMap((b) => b.retrievedExcerpts)[0];
  const introFirstSent = introSource ? splitPassageSentences(introSource.text)[0] : '';
  const introCite = introSource && introSource.citationIndex > 0 ? ` [S${introSource.citationIndex}]` : '';

  if (introFirstSent) {
    usedSentences.add(introFirstSent);
    lines.push(`${introFirstSent.replace(/[.!?]+$/, '')}.${introCite}`);
  } else {
    lines.push(
      `The concept addressed in **${schemeEntry.questionNumber}** (${schemeEntry.totalMarks} Marks) follows the structured syllabus framework prescribed by VTU.`
    );
  }
  lines.push('');

  // Diagram + Description section
  if (primaryDiagram || descBucket || diagBucket) {
    const descMarks = descBucket?.allocatedMarks
      ? ` (${descBucket.allocatedMarks} Marks)`
      : '';
    lines.push(`### Description${descMarks}`);
    if (primaryDiagram) {
      const refLabel = primaryDiagram.displayRole || primaryDiagram.title;
      lines.push(
        `As shown in the **${refLabel}**${primaryDiagram.modelAuthor ? ` (${primaryDiagram.modelAuthor})` : ''}, the core stages and structure are summarized below.`
      );
    }
    if (diagBucket) {
      for (const pt of diagBucket.schemePoints) {
        const cleaned = cleanSchemePointProse(pt);
        if (
          !primaryPhases.length ||
          !/\b(?:schematic|diagram|fig(?:ure)?)\b/i.test(cleaned)
        ) {
          lines.push(cleaned);
        }
      }
    }

    if (primaryPhases.length > 0) {
      const descExcerpts = [
        ...(descBucket?.retrievedExcerpts || []),
        ...(diagBucket?.retrievedExcerpts || []),
        ...buckets.flatMap((b) => b.retrievedExcerpts),
      ];
      lines.push('');
      primaryPhases.forEach((phase, idx) => {
        const phaseLow = phase.toLowerCase().split(/\s+/)[0];
        let phaseDetail = '';
        let citeTag = '';
        for (const ex of descExcerpts) {
          if (!ex.text.toLowerCase().includes(phaseLow)) continue;
          const matchingSent = splitPassageSentences(ex.text).find(
            (s) =>
              s.toLowerCase().includes(phaseLow) &&
              !usedSentences.has(s) &&
              !/\bwaterfall\s+model\s+diagram\b/i.test(s)
          );
          if (matchingSent) {
            usedSentences.add(matchingSent);
            phaseDetail = matchingSent.replace(/[.!?]+$/, '') + '.';
            citeTag = ex.citationIndex > 0 ? ` [S${ex.citationIndex}]` : '';
            break;
          }
        }
        lines.push(
          phaseDetail
            ? `${idx + 1}. **${phase}**: ${phaseDetail}${citeTag}`
            : `${idx + 1}. **${phase}**: Carries forward validated deliverables from the previous stage [general].`
        );
      });
    }

    if (descBucket && descBucket.schemePoints.length > 0) {
      lines.push('');
      for (const pt of descBucket.schemePoints) {
        lines.push(`- ${cleanSchemePointProse(pt)}`);
      }
    }

    const extraDescLines = extractSentencesWithCitations(
      descBucket?.retrievedExcerpts || diagBucket?.retrievedExcerpts || [],
      isCompact ? 1 : 2,
      usedSentences
    );
    if (extraDescLines.length > 0 && primaryPhases.length === 0) {
      lines.push('');
      lines.push(...extraDescLines.map((l) => `- ${l}`));
    }
    lines.push('');
  }

  // Advantages (Pros) section
  if (prosBucket) {
    const prosMarks = prosBucket.allocatedMarks ? ` (${prosBucket.allocatedMarks} Marks)` : '';
    lines.push(`### Advantages${prosMarks}`);
    if (prosBucket.schemePoints.length > 0) {
      for (const pt of prosBucket.schemePoints) {
        lines.push(`- ${cleanSchemePointProse(pt)}`);
      }
    }
    const proExcerpts = extractSentencesWithCitations(
      prosBucket.retrievedExcerpts,
      isCompact ? 2 : 3,
      usedSentences,
      'pros'
    );
    if (proExcerpts.length > 0) {
      for (const line of proExcerpts) lines.push(`- ${line}`);
    } else if (prosBucket.schemePoints.length === 0) {
      lines.push(
        '- Simple, linear, and easy to understand and manage for teams with clear roles [general].'
      );
      lines.push(
        '- Enforces clear milestones and documentation discipline at each completed stage [general].'
      );
      lines.push(
        '- Works well when requirements are stable, unambiguous, and well understood upfront [general].'
      );
    }
    lines.push('');
  }

  // Disadvantages (Cons) section
  if (consBucket) {
    const consMarks = consBucket.allocatedMarks ? ` (${consBucket.allocatedMarks} Marks)` : '';
    lines.push(`### Disadvantages${consMarks}`);
    for (const pt of consBucket.schemePoints) {
      lines.push(`- ${cleanSchemePointProse(pt)}`);
    }
    const conExcerpts = extractSentencesWithCitations(
      consBucket.retrievedExcerpts,
      isCompact ? 1 : 2,
      usedSentences,
      'cons'
    );
    for (const line of conExcerpts) lines.push(`- ${line}`);
    lines.push('');
  }

  for (const ob of otherBuckets) {
    const m = ob.allocatedMarks ? ` (${ob.allocatedMarks} Marks)` : '';
    lines.push(`### ${ob.label}${m}`);
    for (const pt of ob.schemePoints) lines.push(`- ${cleanSchemePointProse(pt)}`);
    const extra = extractSentencesWithCitations(ob.retrievedExcerpts, isCompact ? 1 : 2, usedSentences);
    for (const line of extra) lines.push(`- ${line}`);
    lines.push('');
  }

  lines.push('**Conclusion:** '+cleanSchemePointProse(params.schemeEntry.officialPoints.at(-1) || params.schemeEntry.questionText));

  return lines.join('\n').trim();
}

export interface BuildGroundedAnswerParams {
  subjectCode: string;
  subjectName: string;
  query: string;
  mode: SubjectChatbotAnswerMode;
  requestedMarks?: number | null;
  preferredTextbookId?: string | null;
  viewerId?: string | null;
  viewerRole?: string | null;
  schemeEntries: SubjectSchemeQuestionEntry[];
  uploadedResources: SubjectUploadedResource[];
  pyqQuestions: ExtractedExamQuestion[];
  allDiagrams: SubjectExtractedDiagram[];
  preRetrievedBundle?: RetrievedTextbookBundle | null;
  priorityExtractedDiagrams?: SubjectExtractedDiagram[];
  bucketEmbeddings?: {
    queryEmbeddingsByBucket: Record<string, number[]>;
    chunkEmbeddings?: Map<string, number[]>;
  };
}

/**
 * Dynamic Answer-Format Engine:
 * - CASE A: Matching Scheme of Evaluation exists -> follow actual Scheme format, marks distribution,
 *           and official marking points, expanding each point using the Textbook & Lecturer Notes.
 * - CASE B/D: No matching Scheme exists -> switch automatically to Normal Textbook-Based VTU Answer Format
 *             using full-section textbook retrieval, sibling-contamination pruning, structured subsections,
 *             comparison tables, Quick Revision condensation, and exact original extracted diagrams.
 * - CASE C: Matching Scheme exists, no Textbook available -> follow Scheme directly + honest notice.
 * - CASE E: Neither Scheme nor Textbook/Notes available -> honest insufficiency notice, zero fake citations.
 */
export function buildGroundedSubjectAnswer(
  params: BuildGroundedAnswerParams
): SubjectChatAnswerPayload {
  const {
    subjectCode,
    subjectName,
    query,
    mode,
    requestedMarks,
    preferredTextbookId,
    viewerId,
    viewerRole,
    schemeEntries,
    uploadedResources,
    allDiagrams,
    preRetrievedBundle,
    priorityExtractedDiagrams,
    bucketEmbeddings,
  } = params;

  const parsed = parseStudentQuery(query, requestedMarks);

  // Filter resources strictly by readiness, active subject, AND user privacy (student_private only visible to owner)
  const visibleSubjectResources = uploadedResources.filter(
    (r) =>
      resourceIsReady(r) &&
      resourceBelongsToSubject(r.subjectCode, subjectCode) &&
      resourceVisibleToUser(r, viewerId, viewerRole)
  );
  const preferredResource = preferredTextbookId
    ? visibleSubjectResources.find((r) => r.id === preferredTextbookId) || null
    : null;

  // Step 1: Match Scheme of Evaluation (except in textbook_only or notes_only modes)
  const allowScheme =
    mode === 'combined' ||
    mode === 'scheme_only' ||
    mode === 'quick_revision' ||
    mode === 'detailed_learning';
  const schemeMatches = allowScheme
    ? matchSchemeEntries(parsed, schemeEntries, subjectCode)
    : [];
  const ambiguous = parsed.explicitQuestionRef && schemeMatches.length > 1 &&
    schemeMatches[0].score - schemeMatches[1].score < 10 &&
    schemeMatches[0].entry.questionText !== schemeMatches[1].entry.questionText;
  const primaryScheme = ambiguous ? null : schemeMatches[0]?.entry || null;
  const secondarySchemes = schemeMatches.slice(1, 3).map((m) => m.entry);

  // Marks: When scheme matched, preserve official scheme marks unless student explicitly asked for another mark weight
  const targetMarks =
    parsed.explicitMarks ||
    primaryScheme?.totalMarks ||
    (mode === 'quick_revision' ? 5 : 8);

  const schemeExpansionKeywords = primaryScheme
    ? extractDomainKeywords(
        `${primaryScheme.questionText} ${primaryScheme.officialPoints.join(' ')}`
      )
    : [];

  // Step 2: Full-Textbook Section-Aware Retrieval (with sibling exclusion + Pass-2 subtopic recovery)
  const allowTextbook = mode !== 'scheme_only' && mode !== 'notes_only';
  const textbookBundle: RetrievedTextbookBundle | null = allowTextbook
    ? preRetrievedBundle ||
      retrieveCompleteTextbookSections({
        rawQuery: primaryScheme && parsed.explicitQuestionRef ? primaryScheme.questionText : query,
        requestedMarks: targetMarks,
        resources: visibleSubjectResources,
        activeSubjectCode: subjectCode,
        kindFilter: 'textbook',
        preferredTextbookId,
        viewerId,
        viewerRole,
        extraKeywords: schemeExpansionKeywords,
      })
    : null;

  if (textbookBundle) textbookBundle.selectedSections = textbookBundle.selectedSections.filter(
    m=>matchesIdentifiers(parsed,m.unit.fullText));
  // Also keep ranked textbook page passages for inline Scheme point expansion or fallback
  const textbookPassages: RankedResourcePassage[] = allowTextbook
    ? textbookBundle && textbookBundle.selectedSections.length > 0
      ? textbookBundle.selectedSections.flatMap((sm) =>
          sm.unit.pageSpans.map((span) => ({
            chunk: {
              id: `${sm.unit.resourceId}-p${span.pdfPage}`,
              resourceId: sm.unit.resourceId,
              resourceKind: sm.unit.resource.kind,
              resourceTitle: sm.unit.resourceTitle,
              chapter: sm.unit.chapter,
              section: sm.unit.heading,
              pdfPage: span.pdfPage,
              printedPage: span.printedPage,
              slideNumber: span.slideNumber,
              text: span.text,
            },
            resource: sm.unit.resource,
            score: sm.score,
            matchedKeywords: sm.matchedKeywords,
          }))
        )
      : retrieveSubjectPassages(parsed, visibleSubjectResources, subjectCode, {
          kindFilter: 'textbook',
          extraKeywords: schemeExpansionKeywords,
          preferredTextbookId,
          viewerId,
          viewerRole,
          maxResults: mode === 'detailed_learning' ? 5 : 4,
        })
    : [];

  // Step 3: Retrieve Lecturer Notes passages
  const allowNotes = mode !== 'scheme_only' && mode !== 'textbook_only';
  const notesPassages = allowNotes
    ? retrieveSubjectPassages(parsed, visibleSubjectResources, subjectCode, {
        kindFilter: 'lecture_notes',
        extraKeywords: schemeExpansionKeywords,
        viewerId,
        viewerRole,
        maxResults: mode === 'notes_only' ? 4 : 3,
      })
    : [];

  // Step 4: Select relevant EXACT ORIGINAL diagrams (prioritizing on-demand extracted figures from retrieved sections!)
  const visibleResourceIds = new Set(visibleSubjectResources.map((r) => r.id));
  const visibleDiagrams = allDiagrams.filter((d) => {
    if (!resourceBelongsToSubject(d.subjectCode, subjectCode)) return false;
    if (d.sourceKind === 'scheme') return true;
    return visibleSubjectResources.some(
      (r) =>
        visibleResourceIds.has(r.id) &&
        (r.diagrams.some((rd) => rd.id === d.id) || r.title === d.sourceTitle)
    );
  });

  const rankedDiagrams = selectRelevantOriginalDiagrams(
    parsed,
    subjectCode,
    primaryScheme,
    visibleDiagrams,
    mode,
    preferredResource?.title || null
  );

  // Prioritize diagrams cleanly: Primary = Scheme (if matched) -> Best Textbook -> Notes/Slides -> More diagrams
  const candidatePool: SubjectExtractedDiagram[] = [];
  const seenCandUrls = new Set<string>();
  const addCandidate = (diag: SubjectExtractedDiagram | undefined) => {
    if (!diag || diag.isFullPageFallback || seenCandUrls.has(diag.imageUrl)) return;
    if (!resourceBelongsToSubject(diag.subjectCode, subjectCode)) return;
    if (mode === 'scheme_only' && diag.sourceKind !== 'scheme') return;
    if (mode === 'textbook_only' && diag.sourceKind !== 'textbook') return;
    if (mode === 'notes_only' && diag.sourceKind !== 'lecture_notes') return;
    seenCandUrls.add(diag.imageUrl);
    candidatePool.push(diag);
  };

  if (primaryScheme?.diagram && mode !== 'textbook_only' && mode !== 'notes_only') {
    addCandidate(primaryScheme.diagram);
  }
  if (Array.isArray(priorityExtractedDiagrams)) {
    for (const d of priorityExtractedDiagrams) {
      if (d.sourceKind === 'textbook') addCandidate(d);
    }
  }
  for (const r of rankedDiagrams) {
    if (r.diagram.sourceKind === 'textbook') addCandidate(r.diagram);
  }
  if (Array.isArray(priorityExtractedDiagrams)) {
    for (const d of priorityExtractedDiagrams) {
      addCandidate(d);
    }
  }
  for (const r of rankedDiagrams) {
    addCandidate(r.diagram);
  }

  const schemeRelatedText = primaryScheme
    ? `${primaryScheme.questionText} ${primaryScheme.officialPoints.join(' ')}`
    : '';
  const mainDiagramCap = mode === 'scheme_only' ? 1 : 2;
  const enrichedCandidates = candidatePool.map((diag, idx) => {
    const meta = extractDiagramPhaseNames(
      diag,
      idx === 0 && diag.sourceKind === 'scheme' ? schemeRelatedText : ''
    );
    return { diag, meta };
  });

  const selectedDiagrams: SubjectExtractedDiagram[] = [];
  const extraDiagrams: SubjectExtractedDiagram[] = [];

  if (enrichedCandidates.length > 0) {
    const primaryItem = enrichedCandidates[0];
    selectedDiagrams.push({
      ...primaryItem.diag,
      displayRole: getDefaultDiagramSlotLabel(primaryItem.diag),
      modelAuthor: primaryItem.meta.modelAuthor,
      phaseNames: primaryItem.meta.phases,
      conflictsWithPrimary: false,
    });

    for (let i = 1; i < enrichedCandidates.length; i++) {
      const item = enrichedCandidates[i];
      const conflicts = doDiagramPhasesConflict(primaryItem.meta, item.meta);
      if (selectedDiagrams.length < mainDiagramCap) {
        selectedDiagrams.push({
          ...item.diag,
          displayRole: conflicts
            ? `Alternative version: ${item.meta.modelAuthor || item.diag.sourceTitle} (${item.diag.sourceLabel})`
            : getDefaultDiagramSlotLabel(item.diag),
          modelAuthor: item.meta.modelAuthor,
          phaseNames: item.meta.phases,
          conflictsWithPrimary: conflicts,
        });
      } else {
        extraDiagrams.push({
          ...item.diag,
          displayRole: `${item.meta.modelAuthor ? `${item.meta.modelAuthor} · ` : ''}${item.diag.sourceLabel}`,
          modelAuthor: item.meta.modelAuthor,
          phaseNames: item.meta.phases,
          conflictsWithPrimary: conflicts,
        });
      }
    }
  }

  let diagramFallbackNotice: string | undefined;
  if (selectedDiagrams.length === 0 && parsed.asksForDiagram) {
    diagramFallbackNotice = `No original extracted diagram matching this topic was found in the indexed ${subjectCode} sources. CampusConnect does not draw or fabricate replacement diagrams.`;
  }

  // Step 5: Dynamic Format Selection (Cases A, B, C, D, E)
  let sections: SubjectChatAnswerSection[] = [];
  const citations: SubjectChatCitation[] = [];
  const citationIndexByKey = new Map<string, number>();
  let citationIdx = 1;
  let answerFormatType: SubjectAnswerFormatType = 'insufficient_sources';
  let answerFormatLabel = 'Insufficient Academic Material';
  let statusNotice: string | undefined;
  let coverageVerification: SubjectChatCoverageVerification | undefined;
  let schemeBuckets: SubjectSchemePointBucket[] | undefined;
  let composedAnswer: string | undefined;

  const ensureChunkCitation = (
    resource: SubjectUploadedResource,
    chunk: SubjectResourcePageChunk,
    sourceKind: 'textbook' | 'lecture_notes'
  ): number => {
    const key = `${resource.id}::p${chunk.pdfPage}`;
    const existing = citationIndexByKey.get(key);
    if (existing !== undefined) return existing;
    const loc =
      chunk.slideNumber !== null
        ? `Slide ${chunk.slideNumber}`
        : chunk.printedPage !== null
          ? `Printed p.${chunk.printedPage} · PDF Page ${chunk.pdfPage}`
          : `PDF Page ${chunk.pdfPage}`;
    const assignedIndex = citationIdx++;
    citationIndexByKey.set(key, assignedIndex);
    citations.push({
      id: `cit-${sourceKind}-${chunk.id}`,
      index: assignedIndex,
      sourceKind,
      sourceLabel: getResourceCitationLabel(resource),
      title: resource.title,
      subtitle: `${chunk.chapter}${chunk.section ? ` · ${chunk.section}` : ''} · ${loc}`,
      pdfPage: chunk.pdfPage,
      printedPage: chunk.printedPage,
      slideNumber: chunk.slideNumber,
      section: chunk.section || chunk.chapter,
      excerpt: chunk.text.slice(0, 220).replace(/\s+/g, ' ').trim(),
      pdfUrl: resource.pdfUrl,
      downloadFileName: resource.downloadFileName,
    });
    return assignedIndex;
  };

  const pushPassageCitations = (passages: RankedResourcePassage[], sourceKind: 'textbook' | 'lecture_notes') => {
    for (const m of passages) {
      ensureChunkCitation(m.resource, m.chunk, sourceKind);
    }
  };

  // ==================== CASE A & CASE C: MATCHING SCHEME OF EVALUATION EXISTS ====================
  if (primaryScheme) {
    const hasExpansionSources = textbookPassages.length > 0 || notesPassages.length > 0;
    const isSchemeOnlyMode = mode === 'scheme_only';

    if (isSchemeOnlyMode) {
      answerFormatType = 'scheme_aligned';
      answerFormatLabel = `Official VTU Scheme of Evaluation (${primaryScheme.questionNumber} · ${primaryScheme.examSession})`;
    } else if (hasExpansionSources) {
      answerFormatType = 'scheme_aligned';
      answerFormatLabel = `Scheme-Aligned VTU Answer (${primaryScheme.questionNumber} · ${primaryScheme.marksBreakdown})`;
    } else {
      // CASE C: Scheme exists, textbook unavailable
      answerFormatType = 'scheme_only_no_textbook';
      answerFormatLabel = `Official VTU Scheme Answer (${primaryScheme.questionNumber} · Textbook Expansion Unavailable)`;
      statusNotice = `Detailed textbook expansion is unavailable because no matching ${subjectCode} textbook is currently indexed for this topic. You can upload your textbook directly using "+ Add Textbook" above.`;
    }

    // Official Scheme Header & Marks Split (follows actual Scheme structure — no forced generic intro)
    const rubricBullets: SubjectChatAnswerSection['bullets'] = [
      {
        lead: 'Official Question',
        text: `${primaryScheme.questionNumber} (${primaryScheme.examSession} · ${primaryScheme.scheme}): ${primaryScheme.questionText}`,
      },
      {
        lead: 'Official Marks Distribution',
        text: `${primaryScheme.totalMarks} Marks — ${primaryScheme.marksBreakdown}`,
      },
    ];
    if (primaryScheme.schemeModificationNote) {
      rubricBullets.push({
        lead: 'BOE Approved Scheme Modification',
        text: primaryScheme.schemeModificationNote,
      });
    }

    sections.push({
      id: 'sec-scheme-rubric',
      kind: 'scheme_rubric',
      heading: `VTU Scheme of Evaluation — ${primaryScheme.questionNumber} (${primaryScheme.totalMarks} Marks)`,
      sourceTag: `VTU Sync · ${primaryScheme.examSession} · PDF Page ${primaryScheme.pdfPage}`,
      marksAllocation: primaryScheme.marksBreakdown,
      bullets: rubricBullets,
    });

    // Preserve exact official marking points in official order, expanding each point INLINE from textbook/notes!
    const usedExpansionSentences = new Set<string>();
    const combinedExpansionPassages = [...textbookPassages, ...notesPassages];
    const expansionLimit = mode === 'quick_revision' ? 1 : mode === 'detailed_learning' ? 3 : 2;

    const expandedPointBullets: SubjectChatAnswerSection['bullets'] = primaryScheme.officialPoints.map(
      (officialPt, idx) => {
        if (isSchemeOnlyMode || combinedExpansionPassages.length === 0) {
          return {
            lead: `Expected Point ${idx + 1}`,
            text: officialPt,
          };
        }
        const exp = findExpansionForSchemePoint(
          officialPt,
          combinedExpansionPassages,
          usedExpansionSentences,
          expansionLimit
        );
        return {
          lead: `Expected Point ${idx + 1}`,
          text: officialPt,
          expansion: exp?.text,
          expansionSource: exp?.sourceLabel,
        };
      }
    );

    sections.push({
      id: 'sec-scheme-expanded-points',
      kind: 'scheme_expanded_points',
      heading: isSchemeOnlyMode
        ? 'Official Scheme Expected Points'
        : hasExpansionSources
          ? 'Official Expected Points (Expanded from Textbook & Notes)'
          : 'Official Scheme Expected Points',
      sourceTag: primaryScheme.fileName,
      marksAllocation: primaryScheme.marksBreakdown,
      bullets: expandedPointBullets,
    });

    // Scheme citation first
    citations.push({
      id: `cit-scheme-${primaryScheme.id}`,
      index: citationIdx++,
      sourceKind: 'scheme',
      sourceLabel: 'VTU Sync',
      title: `VTU Scheme of Evaluation — ${subjectCode} (${primaryScheme.examSession})`,
      subtitle: `${primaryScheme.questionNumber} · ${primaryScheme.totalMarks} Marks (${primaryScheme.marksBreakdown}) · PDF Page ${primaryScheme.pdfPage}`,
      pdfPage: primaryScheme.pdfPage,
      section: primaryScheme.questionNumber,
      excerpt: primaryScheme.officialPoints.slice(0, 3).join(' · '),
      pdfUrl: primaryScheme.pdfUrl,
      downloadFileName: primaryScheme.downloadFileName,
    });

    const fields = !isSchemeOnlyMode && textbookBundle && /\b(fields?|header|packet format)\b/i.test(query+' '+primaryScheme.questionText)
      ? buildStructuredTextbookVtuSections({bundle:textbookBundle,targetMarks,mode}).find(s=>s.id.startsWith('sec-fields-'))
      : undefined;
    if (fields) {
      const matching = textbookPassages.filter(p=>fields.bullets.some(b=>b.lead && p.chunk.text.includes(b.lead) && p.chunk.text.includes(b.text.slice(0,20))));
      pushPassageCitations(matching.length ? matching : textbookPassages.slice(0,2),'textbook');
      composedAnswer = [
        '### Official scheme · '+primaryScheme.totalMarks+' marks [S1]',
        primaryScheme.marksBreakdown,
        ...primaryScheme.officialPoints.map(p=>'- '+p),
        '### '+fields.heading+' '+citations.slice(1).map(c=>'[S'+c.index+']').join(' '),
        ...fields.bullets.map(b=>'- **'+b.lead+'** — '+b.text),
      ].join('\n\n');
      for (const b of expandedPointBullets) { delete b.expansion; delete b.expansionSource; }
    } else if (!isSchemeOnlyMode) {
      // Bucket scheme points by rubric & run per-bucket BM25 + semantic retrieval with strict cutoff
      const buckets = bucketSchemePoints(primaryScheme);
      const eligibleBucketResources = visibleSubjectResources.filter((r) => {
        if (r.kind === 'textbook' && !allowTextbook) return false;
        if (r.kind === 'lecture_notes' && !allowNotes) return false;
        return r.kind === 'textbook' || r.kind === 'lecture_notes';
      });
      const corpus = buildBucketPassageCorpus(eligibleBucketResources);
      const primaryPhases = selectedDiagrams[0]?.phaseNames || [];

      for (const bucket of buckets) {
        const retrieved = retrieveBucketPassages({
          topicQuery: `${parsed.rawQuery} ${primaryScheme.questionText}`,
          bucket,
          primaryPhases,
          corpus,
          queryEmbedding: bucketEmbeddings?.queryEmbeddingsByBucket[bucket.id],
          chunkEmbeddings: bucketEmbeddings?.chunkEmbeddings,
          preferredTextbookId,
          maxResults: mode === 'detailed_learning' ? 4 : mode === 'quick_revision' ? 2 : 3,
        });
        bucket.retrievedExcerpts = retrieved.filter(ex=>matchesIdentifiers(parsed,ex.text)).map((ex) => {
          const matchedEntry = corpus.entries.find(
            (e) => e.chunk.id === ex.chunkId && e.resource.id === ex.resourceId
          );
          const citIndex = matchedEntry
            ? ensureChunkCitation(
                matchedEntry.resource,
                matchedEntry.chunk,
                matchedEntry.resource.kind === 'lecture_notes' ? 'lecture_notes' : 'textbook'
              )
            : 0;
          return {
            citationIndex: citIndex,
            sourceLabel: ex.sourceLabel,
            sourceTitle: ex.sourceTitle,
            pdfPage: ex.pdfPage,
            printedPage: ex.printedPage,
            slideNumber: ex.slideNumber,
            section: ex.section,
            text: ex.text,
            score: ex.score,
          };
        });
      }

      if (citations.length <= 1) {
        pushPassageCitations(textbookPassages.slice(0, 2), 'textbook');
        pushPassageCitations(notesPassages.slice(0, 2), 'lecture_notes');
      }

      schemeBuckets = buckets;
      if (hasExpansionSources) {
        composedAnswer = composeDeterministicSchemeAnswer({
          questionHeading: `${primaryScheme.questionNumber}: ${primaryScheme.questionText} (${targetMarks} Marks)`,
          targetMarks,
          schemeEntry: primaryScheme,
          buckets,
          primaryDiagram: selectedDiagrams[0],
          mode,
        });
      }
    }
  } else if (mode === 'notes_only' && notesPassages.length > 0) {
    // ==================== LECTURER NOTES MODE ====================
    answerFormatType = 'notes_based';
    answerFormatLabel = `Lecturer Notes Answer (${targetMarks} Marks)`;
    const noteSentences = extractRankedSentencesFromPassages(
      notesPassages,
      parsed.keywords,
      targetMarks <= 2 ? 3 : targetMarks <= 6 ? 5 : 8
    );

    sections.push({
      id: 'sec-notes-direct',
      kind: 'lecturer_notes',
      heading: `Lecturer Notes Explanation (${targetMarks} Marks)`,
      sourceTag: notesPassages[0].resource.title,
      marksAllocation: `${targetMarks} Marks`,
      bullets: noteSentences.map((n) => ({
        lead: n.section,
        text: n.sentence,
      })),
    });
    pushPassageCitations(notesPassages, 'lecture_notes');
  } else if (
    (textbookBundle && textbookBundle.selectedSections.length > 0) ||
    textbookPassages.length > 0 ||
    notesPassages.length > 0
  ) {
    // ==================== CASE B & CASE D: NO MATCHING SCHEME -> COMPLETE TEXTBOOK-BASED VTU FORMAT ====================
    const hasStructuredBundle = Boolean(
      textbookBundle && textbookBundle.selectedSections.length > 0
    );
    const usingTextbook = hasStructuredBundle || textbookPassages.length > 0;
    answerFormatType = usingTextbook ? 'textbook_vtu' : 'notes_based';
    answerFormatLabel = usingTextbook
      ? mode === 'quick_revision'
        ? `Quick Revision — Textbook-Based (${targetMarks} Marks · No Matching Scheme Found)`
        : `Textbook-Based VTU Answer (${targetMarks} Marks · No Matching Scheme Found)`
      : `Lecturer Notes VTU Answer (${targetMarks} Marks · No Matching Scheme Found)`;

    const shortPassage = textbookBundle?.selectedSections.length===1 &&
      textbookBundle.selectedSections[0].unit.fullText.length<850 &&
      !/\bfields?\b/i.test(query);
    if (hasStructuredBundle && textbookBundle && !shortPassage) {
      // Build full section-aware VTU answer (8-mark detailed OR 5-mark Quick Revision OR Comparison Table)
      const builtSections = buildStructuredTextbookVtuSections({
        bundle: textbookBundle,
        targetMarks,
        mode,
      });

      // Run 6-point Coverage Verification & Sibling-Contamination Pruning
      const verified = verifyAndCleanTextbookAnswerSections({
        sections: builtSections,
        bundle: textbookBundle,
      });
      sections = verified.sections;
      coverageVerification = verified.verification;

      // Optional Lecturer Notes supplement (in combined/detailed mode only, never in textbook_only or quick_revision)
      if (notesPassages.length > 0 && mode !== 'textbook_only' && mode !== 'quick_revision') {
        const noteExtras = extractRankedSentencesFromPassages(notesPassages, parsed.keywords, 2);
        if (noteExtras.length > 0) {
          sections.push({
            id: 'sec-tb-notes-supplement',
            kind: 'lecturer_notes',
            heading: 'Classroom Notes Highlights',
            sourceTag: notesPassages[0].resource.title,
            bullets: noteExtras.map((n) => ({
              lead: n.section,
              text: n.sentence,
            })),
          });
        }
      }

      // Accurate citations mapped to the exact retrieved sections & page ranges (Printed + PDF pages!)
      const seenSecCit = new Set<string>();
      for (const sm of textbookBundle.selectedSections) {
        const u = sm.unit;
        const key = `${u.resourceId}:${u.heading}:${u.startPdfPage}-${u.endPdfPage}`;
        if (seenSecCit.has(key)) continue;
        seenSecCit.add(key);

        const pdfRange =
          u.startPdfPage === u.endPdfPage
            ? `PDF Page ${u.startPdfPage}`
            : `PDF Pages ${u.startPdfPage}–${u.endPdfPage}`;
        const printedRange =
          u.startPrintedPage !== null && u.endPrintedPage !== null
            ? u.startPrintedPage === u.endPrintedPage
              ? `Printed p.${u.startPrintedPage} · `
              : `Printed pp.${u.startPrintedPage}–${u.endPrintedPage} · `
            : '';

        citations.push({
          id: `cit-textbook-${u.id}`,
          index: citationIdx++,
          sourceKind: 'textbook',
          sourceLabel: getResourceCitationLabel(u.resource),
          title: u.resourceTitle,
          subtitle: `${u.chapter} · ${u.heading} · ${printedRange}${pdfRange}`,
          pdfPage: u.startPdfPage,
          printedPage: u.startPrintedPage,
          slideNumber: null,
          section: u.heading,
          excerpt: u.fullText.slice(0, 260).replace(/\s+/g, ' ').trim(),
          pdfUrl: u.resource.pdfUrl,
          downloadFileName: u.resource.downloadFileName,
        });
      }
      if (mode !== 'textbook_only') pushPassageCitations(notesPassages, 'lecture_notes');
    } else {
      const primaryPassages = usingTextbook ? textbookPassages : notesPassages;
      const primarySourceTitle = primaryPassages[0].resource.title;
      const used = new Set<string>();

      const mainPointBudget =
        mode === 'quick_revision' || targetMarks <= 2
          ? 3
          : targetMarks <= 5
            ? 4
            : targetMarks <= 6
              ? 5
              : targetMarks <= 8
                ? 6
                : 8;

      const allRanked = extractRankedSentencesFromPassages(
        primaryPassages,
        parsed.keywords,
        mainPointBudget + 4,
        used
      );

      const defItem =
        allRanked.find((s) =>
          /\b(is a|refers to|defined as|suggests|represents|provides|process|approach|model)\b/i.test(
            s.sentence
          )
        ) || allRanked[0];

      if (defItem) {
        sections.push({
          id: 'sec-tb-definition',
          kind: 'textbook_definition',
          heading: '1. Definition & Introduction',
          sourceTag: primarySourceTitle,
          bullets: [{ text: defItem.sentence }],
        });
      }

      const exampleItems = allRanked.filter(
        (s) =>
          s !== defItem &&
          /\b(for example|e\.g\.|such as|consider|instance|case study|table)\b/i.test(s.sentence)
      );
      const exampleSet = new Set(exampleItems.map((e) => e.sentence));
      const explanationItems = allRanked
        .filter((s) => s !== defItem && !exampleSet.has(s.sentence))
        .slice(0, mainPointBudget);
      const closing = targetMarks>=6 && explanationItems.length>1 ? explanationItems.pop() : undefined;

      if (explanationItems.length > 0) {
        sections.push({
          id: 'sec-tb-explanation',
          kind: 'textbook_explanation',
          heading: `2. Detailed Explanation (${targetMarks}-Mark Depth)`,
          sourceTag: primarySourceTitle,
          marksAllocation: `${targetMarks} Marks`,
          bullets: explanationItems.map((item, idx) => ({
            lead: `Point ${idx + 1} (${item.section})`,
            text: item.sentence,
          })),
        });
      }

      if (exampleItems.length > 0 && targetMarks >= 5) {
        sections.push({
          id: 'sec-tb-examples',
          kind: 'textbook_examples',
          heading: '3. Examples & Applications (from Textbook)',
          sourceTag: primarySourceTitle,
          bullets: exampleItems.slice(0, 2).map((ex) => ({
            lead: ex.section,
            text: ex.sentence,
          })),
        });
      }

      if (closing) sections.push({id:'sec-conclusion',kind:'textbook_conclusion',heading:'Conclusion',
        sourceTag:primarySourceTitle,bullets:[{text:closing.sentence}]});
      if (usingTextbook) pushPassageCitations(textbookPassages, 'textbook');
      if (mode !== 'textbook_only') pushPassageCitations(notesPassages, 'lecture_notes');
    }
  } else {
    // ==================== CASE E: NEITHER SCHEME NOR TEXTBOOK/NOTES AVAILABLE ====================
    answerFormatType = 'insufficient_sources';
    answerFormatLabel = 'Academic Source Unavailable';
    statusNotice = `No matching Scheme of Evaluation entry, Textbook passage, or Lecturer Notes content was found in ${subjectCode} for "${parsed.rawQuery}".`;

    sections.push({
      id: 'sec-insufficient',
      kind: 'notice',
      heading: `Insufficient Verified Material in ${subjectCode}`,
      bullets: [
        {
          lead: 'Strict Academic Grounding',
          text: `CampusConnect could not verify this answer against ${subjectCode}'s indexed VTU Scheme of Evaluation, Textbooks, or Lecturer Notes, and will not fabricate citations or pull content from other subjects.`,
        },
        {
          lead: 'How to Resolve',
          text: `Click "+ Add Textbook" above to upload your ${subjectCode} textbook PDF privately, or ask about a topic covered in the indexed ${subjectCode} Scheme of Evaluation.`,
        },
      ],
    });
  }

  // Append original diagram citations at the end of source references
  for (const diag of selectedDiagrams) {
    citations.push({
      id: `cit-diag-${diag.id}`,
      index: citationIdx++,
      sourceKind: 'diagram',
      sourceLabel: diag.sourceLabel,
      title: `Original Diagram: ${diag.caption || diag.title}`,
      subtitle: `${diag.sourceTitle}${diag.sourceSession ? ` (${diag.sourceSession})` : ''} · ${diag.slideNumber ? `Slide ${diag.slideNumber}` : `PDF Page ${diag.pdfPage}`}`,
      pdfPage: diag.pdfPage,
      printedPage: diag.printedPage,
      slideNumber: diag.slideNumber,
      excerpt: diag.extractionNote,
      pdfUrl: diag.sourcePdfUrl,
      downloadFileName: diag.downloadFileName,
    });
  }

  if (primaryScheme && primaryScheme.totalMarks!==targetMarks) {
    statusNotice = 'Official scheme: '+primaryScheme.totalMarks+' marks. The '+targetMarks+'-mark version is a study adaptation. '+(statusNotice||'');
  }
  if (ambiguous) statusNotice = 'Several schemes use this question number. Select one exam session in Sources or include the question wording.';
  const questionHeading = primaryScheme
    ? `${primaryScheme.questionNumber}: ${primaryScheme.questionText} (${targetMarks} Marks)`
    : /\b\d+\s*marks?\b/i.test(parsed.rawQuery) ? parsed.rawQuery : `${parsed.rawQuery} (${targetMarks} Marks)`;

  // Build crisp copyable plain-text output
  const plainLines: string[] = [
    `${subjectCode} — ${subjectName}`,
    questionHeading,
    `Format: ${answerFormatLabel}`,
    '',
  ];
  if (composedAnswer) {
    plainLines.push(composedAnswer, '');
  } else {
    for (const sec of sections) {
      plainLines.push(`## ${sec.heading}`);
      if (sec.comparisonRows && sec.comparisonRows.length > 0 && sec.comparisonHeaders) {
        plainLines.push(`| Feature | ${sec.comparisonHeaders[0]} | ${sec.comparisonHeaders[1]} |`);
        for (const row of sec.comparisonRows) {
          plainLines.push(`| ${row.aspect} | ${row.left} | ${row.right} |`);
        }
      } else {
        for (const b of sec.bullets) {
          plainLines.push(b.lead ? `- ${b.lead}: ${b.text}` : `- ${b.text}`);
          if (b.expansion) {
            plainLines.push(`  Textbook Expansion: ${b.expansion}`);
          }
        }
      }
      plainLines.push('');
    }
  }
  if (citations.length > 0) {
    plainLines.push('## Source References');
    for (const c of citations) {
      plainLines.push(`[S${c.index}] ${c.title} — ${c.subtitle}`);
    }
  }

  const followUpSuggestions: string[] = [];
  if (primaryScheme && mode !== 'scheme_only') {
    followUpSuggestions.push(`Show only the Scheme of Evaluation points for ${primaryScheme.questionNumber}`);
  }
  if (mode !== 'quick_revision' && answerFormatType !== 'insufficient_sources') {
    followUpSuggestions.push(`Summarize this for Quick Revision (5 marks)`);
  }
  if (answerFormatType !== 'insufficient_sources' && targetMarks !== 10 && mode !== 'detailed_learning') {
    followUpSuggestions.push(`Expand this answer for 10 marks`);
  }

  return {
    subjectCode: normalizeChatbotSubjectCode(subjectCode),
    subjectName,
    mode,
    modeLabel: CHATBOT_MODE_LABELS[mode],
    answerFormatType,
    answerFormatLabel,
    targetMarks,
    questionHeading,
    matchedScheme: primaryScheme
      ? {
          questionNumber: primaryScheme.questionNumber,
          questionText: primaryScheme.questionText,
          examSession: primaryScheme.examSession,
          scheme: primaryScheme.scheme,
          totalMarks: primaryScheme.totalMarks,
          marksBreakdown: primaryScheme.marksBreakdown,
          pdfPage: primaryScheme.pdfPage,
          fileName: primaryScheme.fileName,
          pdfUrl: primaryScheme.pdfUrl,
          downloadFileName: primaryScheme.downloadFileName,
          officialPoints: primaryScheme.officialPoints,
          schemeModificationNote: primaryScheme.schemeModificationNote,
        }
      : null,
    secondarySchemeMatches: secondarySchemes.map((s) => ({
      questionNumber: s.questionNumber,
      examSession: s.examSession,
      totalMarks: s.totalMarks,
      pdfPage: s.pdfPage,
      pdfUrl: s.pdfUrl,
      downloadFileName: s.downloadFileName,
    })),
    composedAnswer,
    primaryDiagram: selectedDiagrams[0],
    schemeBuckets,
    sections,
    diagrams: selectedDiagrams,
    extraDiagrams: extraDiagrams.length > 0 ? extraDiagrams : undefined,
    diagramFallbackNotice,
    statusNotice,
    citations,
    followUpSuggestions: followUpSuggestions.slice(0, 3),
    plainTextSummary: plainLines.join('\n').trim(),
    aiSource: 'grounded_engine',
    modelUsed: 'CampusConnect Dynamic Scheme + Textbook Engine',
    createdAt: new Date().toISOString(),
    coverageVerification,
  };
}
