import type {
  EvaluationSchemeDoc,
  ExamIntelligenceState,
  ExamPrepTask,
  ExamSourceProvider,
  GeneratedPaperModuleSection,
  GeneratedPracticePaper,
  ImportantQuestionInsight,
  PyqPaper,
  PyqQuestionItem,
  RepeatedQuestionCluster,
  UpcomingExamItem,
} from '../types/campus';

export interface SubjectExamMeta {
  subjectCode: string;
  vtuCode: string;
  subjectTitle: string;
  semester: number;
  scheme: '2022 Scheme' | '2021 Scheme' | '2018 Scheme';
  modules: Record<1 | 2 | 3 | 4 | 5, string>;
  vtuCircleUrl: string;
  vtuSyncUrl: string;
}

export const EXAM_SUBJECT_CATALOG: SubjectExamMeta[] = [
  {
    subjectCode: 'CS503',
    vtuCode: 'BCS502',
    subjectTitle: 'Computer Networks',
    semester: 5,
    scheme: '2022 Scheme',
    modules: {
      1: 'Data Communications & Network Models',
      2: 'Data Link Layer & Error / Flow Control',
      3: 'Network Layer & Routing Algorithms',
      4: 'Transport Layer & Congestion Control',
      5: 'Application Layer & Network Security',
    },
    vtuCircleUrl: 'https://vtucircle.com/bcs502-computer-networks-vtu-question-papers/',
    vtuSyncUrl: 'https://vtusync.in/vtu-bcs502-computer-networks-scheme-of-evaluation/',
  },
  {
    subjectCode: 'CS501',
    vtuCode: 'BCS501',
    subjectTitle: 'Database Management Systems',
    semester: 5,
    scheme: '2022 Scheme',
    modules: {
      1: 'Introduction & ER Modeling',
      2: 'Relational Model & SQL Queries',
      3: 'Storage Structures & B+ Tree Indexing',
      4: 'Schema Refinement & Normalization',
      5: 'Transaction Processing, Concurrency & Recovery',
    },
    vtuCircleUrl: 'https://vtucircle.com/bcs501-database-management-systems-vtu-question-papers/',
    vtuSyncUrl: 'https://vtusync.in/vtu-bcs501-dbms-scheme-of-evaluation/',
  },
  {
    subjectCode: 'CS502',
    vtuCode: 'BCS503',
    subjectTitle: 'Operating Systems Internals',
    semester: 5,
    scheme: '2022 Scheme',
    modules: {
      1: 'OS Architecture & Process Management',
      2: 'CPU Scheduling & Threading',
      3: 'Process Synchronization & Deadlocks',
      4: 'Virtual Memory, Paging & TLB',
      5: 'File Systems & Mass Storage Scheduling',
    },
    vtuCircleUrl: 'https://vtucircle.com/bcs503-operating-systems-vtu-question-papers/',
    vtuSyncUrl: 'https://vtusync.in/vtu-bcs503-operating-systems-scheme-of-evaluation/',
  },
];

export const ALLOWED_SOURCE_HOSTS: Record<ExamSourceProvider, string[]> = {
  vtu_circle: ['vtucircle.com', 'www.vtucircle.com'],
  vtu_sync: ['vtusync.in', 'www.vtusync.in'],
};

const PRIVATE_IP_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^0\./,
  /^::1$/,
  /^\[::1\]$/,
  /^fc/i,
  /^fd/i,
  /^fe80/i,
];

/**
 * Strictly validates outbound VTU source URLs.
 * PYQs may ONLY be fetched from VTU Circle; Schemes of Evaluation ONLY from VTU Sync.
 */
export function validateExamSourceUrl(
  source: ExamSourceProvider,
  rawUrl: string
): { valid: boolean; normalizedUrl?: string; error?: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Source URL cannot be empty.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid URL format.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only HTTPS source URLs are permitted.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (PRIVATE_IP_PATTERNS.some((rx) => rx.test(host))) {
    return { valid: false, error: 'Private or loopback hostnames are blocked.' };
  }

  const allowed = ALLOWED_SOURCE_HOSTS[source];
  if (!allowed || !allowed.includes(host)) {
    const label = source === 'vtu_circle' ? 'VTU Circle (vtucircle.com)' : 'VTU Sync (vtusync.in)';
    return {
      valid: false,
      error: `Host "${host}" is not authorized. Only ${label} is allowed for this source.`,
    };
  }

  return { valid: true, normalizedUrl: parsed.toString() };
}

export function getSubjectExamMeta(subjectCode: string): SubjectExamMeta {
  return (
    EXAM_SUBJECT_CATALOG.find(
      (s) => s.subjectCode.toUpperCase() === subjectCode.toUpperCase() || s.vtuCode.toUpperCase() === subjectCode.toUpperCase()
    ) || EXAM_SUBJECT_CATALOG[0]
  );
}

// ---------- Text Normalization & Semantic Clustering ----------

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'to', 'for', 'and', 'or', 'with', 'on', 'by', 'from', 'as', 'at', 'is', 'are',
  'explain', 'describe', 'discuss', 'illustrate', 'elaborate', 'define', 'write', 'short', 'note', 'notes',
  'neat', 'diagram', 'labelled', 'labeled', 'sketch', 'suitable', 'example', 'examples', 'detail', 'briefly',
  'compare', 'contrast', 'differentiate', 'between', 'what', 'how', 'why', 'list', 'mention', 'state', 'show',
  'using', 'its', 'their', 'various', 'different', 'advantages', 'disadvantages', 'working', 'mechanism',
  'algorithm', 'protocol', 'architecture', 'model', 'system', 'concept', 'structure', 'process', 'give',
]);

const CONCEPT_SYNONYMS: Array<[RegExp, string]> = [
  [/go[\s-]*back[\s-]*n|\bgbn\b/gi, 'gobackn arq slidingwindow'],
  [/selective[\s-]*repeat|\bsr\s+arq\b/gi, 'selectiverepeat arq slidingwindow'],
  [/stop[\s-]*and[\s-]*wait/gi, 'stopandwait arq flowcontrol'],
  [/\bosi\b|open\s+systems?\s+interconnection/gi, 'osi layers reference'],
  [/tcp\s*\/\s*ip|tcpip/gi, 'tcpip suite layers'],
  [/distance[\s-]*vector|bellman[\s-]*ford|\brip\b/gi, 'distancevector routing bellmanford'],
  [/link[\s-]*state|dijkstra|\bospf\b/gi, 'linkstate dijkstra routing'],
  [/congestion\s+control|slow\s+start|aimd|additive\s+increase|tahoe|reno/gi, 'tcp congestion slowstart aimd'],
  [/three[\s-]*way\s+handshake|tcp\s+connection\s+(establishment|termination)/gi, 'tcp handshake connection'],
  [/\bcsma\s*\/\s*cd\b|carrier\s+sense/gi, 'csmacd ethernet collision'],
  [/\bdns\b|domain\s+name\s+system/gi, 'dns hierarchy resolution'],
  [/\bhttp\b|\bsmtp\b|application\s+layer/gi, 'http smtp application'],
  [/b\+\s*tree|b[\s-]*plus[\s-]*tree/gi, 'bplustree indexing balanced'],
  [/\b3nf\b|\bbcnf\b|normal\s+form|normalization/gi, 'normalization bcnf functionaldependency'],
  [/\bacid\b|transaction\s+states?|serializability/gi, 'acid transaction serializability'],
  [/two[\s-]*phase\s+locking|\b2pl\b|strict\s+2pl|concurrency\s+control/gi, 'twopl concurrency locking'],
  [/\baries\b|write[\s-]*ahead\s+log|\bwal\b|crash\s+recovery/gi, 'aries wal recovery'],
  [/\ber\b\s+diagram|entity[\s-]*relationship|enhanced\s+er|\beer\b/gi, 'erdiagram cardinality modeling'],
  [/relational\s+algebra|sql\s+join|nested\s+queries/gi, 'relationalalgebra sql queries'],
  [/banker'?s?\s+algorithm|deadlock\s+(avoidance|detection|prevention)/gi, 'bankers deadlock safety'],
  [/\btlb\b|translation\s+lookaside|multi[\s-]*level\s+paging|page\s+table/gi, 'tlb paging virtualmemory'],
  [/page\s+replacement|\blru\b|optimal\s+page|belady/gi, 'pagereplacement lru faults'],
  [/cpu\s+scheduling|round\s+robin|\bsjf\b|\bsrtf\b|gantt\s+chart/gi, 'cpuscheduling sjf roundrobin'],
  [/producer[\s-]*consumer|semaphore|critical\s+section|dining\s+philosopher/gi, 'synchronization semaphore criticalsection'],
  [/disk\s+scheduling|\bscan\b|\bc-scan\b|\bsstf\b/gi, 'diskscheduling scan sstf'],
];

export function extractSemanticTokens(text: string, tags: string[] = [], keywords: string[] = []): Set<string> {
  let normalized = `${text} ${tags.join(' ')} ${keywords.join(' ')}`.toLowerCase();
  for (const [pattern, replacement] of CONCEPT_SYNONYMS) {
    normalized = normalized.replace(pattern, ` ${replacement} `);
  }
  const rawTokens = normalized
    .replace(/[^a-z0-9+\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  return new Set(rawTokens);
}

export function computeTokenSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  const jaccard = union > 0 ? intersection / union : 0;
  const overlapCoeff = intersection / Math.min(a.size, b.size);
  return Number((jaccard * 0.55 + overlapCoeff * 0.45).toFixed(3));
}

interface FlatQuestionEntry {
  paper: PyqPaper;
  question: PyqQuestionItem;
  tokens: Set<string>;
}

/**
 * Semantically groups questions asked across multiple VTU years for a subject (or all subjects).
 */
export function clusterRepeatedQuestions(
  papers: PyqPaper[],
  options?: { subjectCode?: string; minFrequency?: number; similarityThreshold?: number }
): RepeatedQuestionCluster[] {
  const subjectFilter = options?.subjectCode && options.subjectCode !== 'ALL' ? options.subjectCode : null;
  const minFrequency = options?.minFrequency ?? 2;
  const threshold = options?.similarityThreshold ?? 0.44;

  const filteredPapers = subjectFilter
    ? papers.filter((p) => p.subjectCode === subjectFilter)
    : papers;

  const entries: FlatQuestionEntry[] = [];
  for (const paper of filteredPapers) {
    for (const q of paper.questions) {
      entries.push({
        paper,
        question: q,
        tokens: extractSemanticTokens(q.text, q.topicTags, q.keywords),
      });
    }
  }

  interface MutableCluster {
    subjectCode: string;
    moduleNumber: 1 | 2 | 3 | 4 | 5;
    moduleTitle: string;
    primaryTopic: string;
    seedTokens: Set<string>;
    items: FlatQuestionEntry[];
    simSum: number;
  }

  const clusters: MutableCluster[] = [];

  for (const entry of entries) {
    let bestCluster: MutableCluster | null = null;
    let bestSim = 0;

    for (const c of clusters) {
      if (c.subjectCode !== entry.paper.subjectCode) continue;
      if (c.moduleNumber !== entry.question.moduleNumber) continue;

      const primaryTagMatch =
        entry.question.topicTags[0] &&
        c.primaryTopic.toLowerCase() === entry.question.topicTags[0].toLowerCase();

      const sim = computeTokenSimilarity(c.seedTokens, entry.tokens);
      const effectiveSim = primaryTagMatch ? Math.max(sim, 0.88) : sim;

      if (effectiveSim >= threshold && effectiveSim > bestSim) {
        bestSim = effectiveSim;
        bestCluster = c;
      }
    }

    if (bestCluster) {
      bestCluster.items.push(entry);
      bestCluster.simSum += bestSim;
      for (const tok of entry.tokens) {
        if (bestCluster.seedTokens.size < 26) bestCluster.seedTokens.add(tok);
      }
    } else {
      clusters.push({
        subjectCode: entry.paper.subjectCode,
        moduleNumber: entry.question.moduleNumber,
        moduleTitle: entry.question.moduleTitle,
        primaryTopic: entry.question.topicTags[0] || entry.question.moduleTitle,
        seedTokens: new Set(entry.tokens),
        items: [entry],
        simSum: 1,
      });
    }
  }

  const result: RepeatedQuestionCluster[] = [];

  for (const c of clusters) {
    const distinctPaperYears = Array.from(new Set(c.items.map((i) => i.paper.year))).sort((a, b) => b - a);
    if (c.items.length < minFrequency) continue;

    // Sort variants newest first
    const sortedItems = [...c.items].sort((a, b) => b.paper.year - a.paper.year);
    const totalMarks = sortedItems.reduce((sum, item) => sum + item.question.marks, 0);
    const maxMarks = Math.max(...sortedItems.map((item) => item.question.marks));

    result.push({
      id: `rep-${c.subjectCode.toLowerCase()}-m${c.moduleNumber}-${c.primaryTopic.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}`,
      subjectCode: c.subjectCode,
      moduleNumber: c.moduleNumber,
      moduleTitle: c.moduleTitle,
      canonicalTopic: c.primaryTopic,
      representativeQuestion: sortedItems[0].question.text,
      yearsAsked: distinctPaperYears,
      frequency: sortedItems.length,
      averageMarks: Number((totalMarks / sortedItems.length).toFixed(1)),
      maxMarks,
      similarityScore: Number((c.simSum / sortedItems.length).toFixed(2)),
      variants: sortedItems.map((item) => ({
        paperId: item.paper.id,
        year: item.paper.year,
        examSession: item.paper.examSession,
        vtuCode: item.paper.vtuCode,
        questionNumber: `${item.question.questionNumber}${item.question.subPart}`,
        marks: item.question.marks,
        bloomLevel: item.question.bloomLevel,
        text: item.question.text,
      })),
    });
  }

  return result.sort((a, b) => {
    if (b.frequency !== a.frequency) return b.frequency - a.frequency;
    if (b.averageMarks !== a.averageMarks) return b.averageMarks - a.averageMarks;
    return (b.yearsAsked[0] || 0) - (a.yearsAsked[0] || 0);
  });
}

// ---------- Module-wise & Year-wise Analytics ----------

export interface ModuleAnalyticsRow {
  moduleNumber: 1 | 2 | 3 | 4 | 5;
  moduleTitle: string;
  questionCount: number;
  totalMarks: number;
  avgMarks: number;
  sharePercent: number;
}

export interface YearAnalyticsRow {
  year: number;
  paperCount: number;
  questionCount: number;
  totalMarks: number;
}

export interface MarksBucketRow {
  marks: number;
  count: number;
  sharePercent: number;
}

export interface ExamAnalyticsSummary {
  totalPapers: number;
  totalQuestions: number;
  uniqueYears: number[];
  repeatedTopicCount: number;
  avgMarksPerQuestion: number;
  byModule: ModuleAnalyticsRow[];
  byYear: YearAnalyticsRow[];
  byMarksBucket: MarksBucketRow[];
  moduleYearMatrix: Record<number, Record<number, { count: number; marks: number }>>;
}

export function computeExamAnalytics(
  papers: PyqPaper[],
  subjectCode: string
): ExamAnalyticsSummary {
  const filtered =
    subjectCode && subjectCode !== 'ALL'
      ? papers.filter((p) => p.subjectCode === subjectCode)
      : papers;

  const meta = subjectCode && subjectCode !== 'ALL' ? getSubjectExamMeta(subjectCode) : null;

  const allQuestions: Array<{ paper: PyqPaper; q: PyqQuestionItem }> = [];
  for (const paper of filtered) {
    for (const q of paper.questions) {
      allQuestions.push({ paper, q });
    }
  }

  const totalQuestions = allQuestions.length;
  const totalMarksAll = allQuestions.reduce((s, item) => s + item.q.marks, 0);
  const uniqueYears = Array.from(new Set(filtered.map((p) => p.year))).sort((a, b) => a - b);

  const byModule: ModuleAnalyticsRow[] = ([1, 2, 3, 4, 5] as const).map((m) => {
    const items = allQuestions.filter((item) => item.q.moduleNumber === m);
    const totalMarks = items.reduce((s, item) => s + item.q.marks, 0);
    const count = items.length;
    const moduleTitle = meta ? meta.modules[m] : `Module ${m}`;
    return {
      moduleNumber: m,
      moduleTitle,
      questionCount: count,
      totalMarks,
      avgMarks: count > 0 ? Number((totalMarks / count).toFixed(1)) : 0,
      sharePercent: totalQuestions > 0 ? Math.round((count / totalQuestions) * 100) : 0,
    };
  });

  const byYear: YearAnalyticsRow[] = uniqueYears.map((yr) => {
    const yrPapers = filtered.filter((p) => p.year === yr);
    const yrQuestions = allQuestions.filter((item) => item.paper.year === yr);
    return {
      year: yr,
      paperCount: yrPapers.length,
      questionCount: yrQuestions.length,
      totalMarks: yrQuestions.reduce((s, item) => s + item.q.marks, 0),
    };
  });

  const marksMap = new Map<number, number>();
  for (const item of allQuestions) {
    marksMap.set(item.q.marks, (marksMap.get(item.q.marks) || 0) + 1);
  }
  const byMarksBucket: MarksBucketRow[] = Array.from(marksMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([marks, count]) => ({
      marks,
      count,
      sharePercent: totalQuestions > 0 ? Math.round((count / totalQuestions) * 100) : 0,
    }));

  const moduleYearMatrix: Record<number, Record<number, { count: number; marks: number }>> = {};
  for (const m of [1, 2, 3, 4, 5]) {
    moduleYearMatrix[m] = {};
    for (const yr of uniqueYears) {
      const cellItems = allQuestions.filter((item) => item.q.moduleNumber === m && item.paper.year === yr);
      moduleYearMatrix[m][yr] = {
        count: cellItems.length,
        marks: cellItems.reduce((s, item) => s + item.q.marks, 0),
      };
    }
  }

  const repeatedClusters = clusterRepeatedQuestions(filtered, { subjectCode, minFrequency: 2 });

  return {
    totalPapers: filtered.length,
    totalQuestions,
    uniqueYears,
    repeatedTopicCount: repeatedClusters.length,
    avgMarksPerQuestion: totalQuestions > 0 ? Number((totalMarksAll / totalQuestions).toFixed(1)) : 0,
    byModule,
    byYear,
    byMarksBucket,
    moduleYearMatrix,
  };
}

// ---------- Evidence-Based Important Questions Engine ----------

export function computeImportantQuestions(
  papers: PyqPaper[],
  schemes: EvaluationSchemeDoc[],
  subjectCode?: string
): ImportantQuestionInsight[] {
  const clusters = clusterRepeatedQuestions(papers, {
    subjectCode: subjectCode && subjectCode !== 'ALL' ? subjectCode : undefined,
    minFrequency: 1,
  });

  const relevantSchemes =
    subjectCode && subjectCode !== 'ALL'
      ? schemes.filter((s) => s.subjectCode === subjectCode)
      : schemes;

  const latestYear = Math.max(2025, ...papers.map((p) => p.year));

  const insights: ImportantQuestionInsight[] = clusters.map((cluster) => {
    const mostRecentYear = cluster.yearsAsked[0] || 2021;
    const recencyBonus = Math.max(0, 18 - (latestYear - mostRecentYear) * 4.5);
    const freqScore = Math.min(50, cluster.frequency * 13);
    const marksScore = Math.min(20, cluster.averageMarks * 2.1);

    // Check Scheme of Evaluation rubric alignment
    const topicTokens = extractSemanticTokens(cluster.canonicalTopic, [], []);
    let matchedRubricHint: string | undefined;
    for (const scheme of relevantSchemes) {
      if (scheme.subjectCode !== cluster.subjectCode) continue;
      for (const crit of scheme.criteria) {
        if (crit.moduleNumber !== cluster.moduleNumber) continue;
        const critTokens = extractSemanticTokens(crit.topic, [], crit.keyExpectedPoints);
        if (computeTokenSimilarity(topicTokens, critTokens) >= 0.32) {
          const stepSummary = crit.steps.map((s) => `${s.step} (${s.marks}M)`).join(' + ');
          matchedRubricHint = `${scheme.examSession} ${scheme.year} Scheme: ${stepSummary}`;
          break;
        }
      }
      if (matchedRubricHint) break;
    }

    const schemeBonus = matchedRubricHint ? 12 : 0;
    const rawScore = Math.min(99, Math.round(freqScore + recencyBonus + marksScore + schemeBonus));

    const priorityTier: ImportantQuestionInsight['priorityTier'] =
      rawScore >= 78 ? 'critical' : rawScore >= 58 ? 'high' : 'moderate';

    // Find linked textbook doc/page from any variant's source question
    let linkedDocumentId: string | undefined;
    let linkedPdfPage: number | undefined;
    for (const paper of papers) {
      if (paper.subjectCode !== cluster.subjectCode) continue;
      const matchQ = paper.questions.find(
        (q) => q.moduleNumber === cluster.moduleNumber && q.topicTags[0] === cluster.canonicalTopic && q.linkedDocumentId
      );
      if (matchQ) {
        linkedDocumentId = matchQ.linkedDocumentId;
        linkedPdfPage = matchQ.linkedPdfPage;
        break;
      }
    }

    const yearsText = cluster.yearsAsked.join(', ');
    const evidenceSummary = `Asked ${cluster.frequency}× across ${yearsText} · Avg ${cluster.averageMarks}M${
      matchedRubricHint ? ' · Verified in VTU Sync Scheme' : ''
    }`;

    return {
      id: `imp-${cluster.id}`,
      subjectCode: cluster.subjectCode,
      moduleNumber: cluster.moduleNumber,
      moduleTitle: cluster.moduleTitle,
      topic: cluster.canonicalTopic,
      representativeQuestion: cluster.representativeQuestion,
      priorityTier,
      priorityScore: rawScore,
      frequency: cluster.frequency,
      yearsAsked: cluster.yearsAsked,
      averageMarks: cluster.averageMarks,
      schemeAligned: Boolean(matchedRubricHint),
      schemeRubricHint: matchedRubricHint,
      evidenceSummary,
      linkedDocumentId,
      linkedPdfPage,
    };
  });

  return insights.sort((a, b) => {
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    return b.frequency - a.frequency;
  });
}

// ---------- Exam Preparation Schedule Generator ----------

export function generateExamPrepSchedule(params: {
  upcomingExams: UpcomingExamItem[];
  importantQuestions: ImportantQuestionInsight[];
  dailyHours: number;
  referenceDateIso?: string;
}): ExamPrepTask[] {
  const { upcomingExams, importantQuestions, dailyHours } = params;
  if (upcomingExams.length === 0) return [];

  const clampedHours = Math.max(1, Math.min(10, Math.round(dailyHours || 3)));
  const dailyMinutesBudget = clampedHours * 60;
  const startDate = params.referenceDateIso ? new Date(`${params.referenceDateIso}T00:00:00Z`) : new Date();
  startDate.setUTCHours(0, 0, 0, 0);

  const sortedExams = [...upcomingExams].sort((a, b) => a.examDateIso.localeCompare(b.examDateIso));

  // Build weighted topic backlog prioritized by nearest exam date & evidence priority score
  interface BacklogTopic {
    exam: UpcomingExamItem;
    insight: ImportantQuestionInsight;
    durationMinutes: number;
    urgencyRank: number;
  }

  const backlog: BacklogTopic[] = [];
  sortedExams.forEach((exam, examIdx) => {
    const subjectInsights = importantQuestions
      .filter((i) => i.subjectCode === exam.subjectCode)
      .slice(0, 6);

    subjectInsights.forEach((insight, topicIdx) => {
      const durationMinutes = insight.priorityTier === 'critical' ? 75 : insight.priorityTier === 'high' ? 60 : 45;
      backlog.push({
        exam,
        insight,
        durationMinutes,
        urgencyRank: examIdx * 100 + topicIdx * 10 - insight.priorityScore,
      });
    });
  });

  backlog.sort((a, b) => a.urgencyRank - b.urgencyRank);

  const tasks: ExamPrepTask[] = [];
  let currentDayOffset = 0;
  let minutesUsedToday = 0;
  const maxDays = 14;

  const formatDayLabel = (d: Date, offset: number): string => {
    const weekday = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    return offset === 0 ? `Day 1 · ${weekday}` : `Day ${offset + 1} · ${weekday}`;
  };

  for (const item of backlog) {
    if (minutesUsedToday + item.durationMinutes > dailyMinutesBudget && minutesUsedToday > 0) {
      currentDayOffset += 1;
      minutesUsedToday = 0;
    }
    if (currentDayOffset >= maxDays) break;

    const slotDate = new Date(startDate.getTime() + currentDayOffset * 86400000);
    const dateIso = slotDate.toISOString().slice(0, 10);

    // Ensure study task stays before or on the exam date if possible
    tasks.push({
      id: `prep-${item.exam.subjectCode.toLowerCase()}-m${item.insight.moduleNumber}-${tasks.length + 1}`,
      subjectCode: item.exam.subjectCode,
      vtuCode: item.exam.vtuCode,
      moduleNumber: item.insight.moduleNumber,
      topic: item.insight.topic,
      dateIso,
      dayLabel: formatDayLabel(slotDate, currentDayOffset),
      durationMinutes: item.durationMinutes,
      priority: item.insight.priorityTier,
      sourceReason: `${item.insight.evidenceSummary} · Exam on ${item.exam.examDateIso}`,
      completed: false,
      linkedDocumentId: item.insight.linkedDocumentId,
      linkedPdfPage: item.insight.linkedPdfPage,
    });
    minutesUsedToday += item.durationMinutes;
  }

  return tasks;
}

// ---------- Local Deterministic VTU Paper Synthesizer (Tier-3 Fallback & Grounding Helper) ----------

export function buildLocalVtuPracticePaper(params: {
  subjectCode: string;
  paperType: 'vtu_100' | 'ia_50' | 'module_focus';
  selectedModules?: Array<1 | 2 | 3 | 4 | 5>;
  includeAnswerKey: boolean;
  pyqPapers: PyqPaper[];
  evaluationSchemes: EvaluationSchemeDoc[];
}): GeneratedPracticePaper {
  const meta = getSubjectExamMeta(params.subjectCode);
  const subjectPapers = params.pyqPapers.filter((p) => p.subjectCode === meta.subjectCode);
  const subjectSchemes = params.evaluationSchemes.filter((s) => s.subjectCode === meta.subjectCode);

  const modulesToInclude: Array<1 | 2 | 3 | 4 | 5> =
    params.paperType === 'vtu_100'
      ? [1, 2, 3, 4, 5]
      : params.paperType === 'ia_50'
        ? (params.selectedModules && params.selectedModules.length >= 2
            ? params.selectedModules.slice(0, 3)
            : [1, 2, 3])
        : (params.selectedModules && params.selectedModules.length > 0
            ? params.selectedModules
            : [2, 3]);

  const sections: GeneratedPaperModuleSection[] = [];

  const getRubricHint = (moduleNum: number, topic: string): string => {
    for (const scheme of subjectSchemes) {
      const crit = scheme.criteria.find(
        (c) => c.moduleNumber === moduleNum && c.topic.toLowerCase().includes(topic.toLowerCase().split(' ')[0])
      );
      if (crit) {
        return crit.steps.map((s) => `${s.step} (${s.marks}M)`).join(' · ');
      }
    }
    return 'Definition & core concept (2M) · Neat labelled diagram (3M) · Stepwise working & example (3–5M)';
  };

  if (params.paperType === 'vtu_100') {
    // Authentic VTU 100 Marks pattern: 5 Modules, Q1 OR Q2 ... Q9 OR Q10, each 20 marks (e.g., 10+10 or 8+6+6)
    modulesToInclude.forEach((modNum, idx) => {
      const modQuestions = subjectPapers.flatMap((p) => p.questions.filter((q) => q.moduleNumber === modNum));
      const uniqueByTopic: PyqQuestionItem[] = [];
      const seenTopics = new Set<string>();
      for (const q of modQuestions) {
        const key = (q.topicTags[0] || q.text.slice(0, 28)).toLowerCase();
        if (!seenTopics.has(key)) {
          seenTopics.add(key);
          uniqueByTopic.push(q);
        }
      }

      const pick = (i: number, fallbackText: string, fallbackTopic: string, marks: number, bloom: 'L1' | 'L2' | 'L3' | 'L4') => {
        const q = uniqueByTopic[i % Math.max(1, uniqueByTopic.length)];
        const text = q ? q.text : fallbackText;
        const topic = q?.topicTags[0] || fallbackTopic;
        return {
          text,
          marks,
          bloomLevel: q?.bloomLevel || bloom,
          expectedKey: params.includeAnswerKey ? getRubricHint(modNum, topic) : undefined,
        };
      };

      const qNumA = `Q.${idx * 2 + 1}`;
      const qNumB = `Q.${idx * 2 + 2}`;

      sections.push({
        moduleNumber: modNum,
        moduleTitle: meta.modules[modNum],
        optionA: {
          questionNumber: qNumA,
          parts: [
            { label: 'a)', ...pick(0, `Explain the core architecture and principles of ${meta.modules[modNum]} with a neat diagram.`, meta.modules[modNum], 10, 'L2') },
            { label: 'b)', ...pick(1, `Analyze a practical engineering scenario in ${meta.modules[modNum]} and compare trade-offs.`, meta.modules[modNum], 10, 'L3') },
          ],
        },
        optionB: {
          questionNumber: qNumB,
          parts: [
            { label: 'a)', ...pick(2, `Illustrate the key protocol / algorithm workflow in ${meta.modules[modNum]} step by step.`, meta.modules[modNum], 8, 'L2') },
            { label: 'b)', ...pick(3, `Differentiate the primary mechanisms used in ${meta.modules[modNum]} with a comparison table.`, meta.modules[modNum], 6, 'L3') },
            { label: 'c)', ...pick(4, `Write concise technical notes on performance bottlenecks in ${meta.modules[modNum]}.`, meta.modules[modNum], 6, 'L2') },
          ],
        },
      });
    });

    return {
      id: `gen-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      subjectCode: meta.subjectCode,
      vtuCode: meta.vtuCode,
      subjectTitle: meta.subjectTitle,
      scheme: meta.scheme,
      paperType: 'vtu_100',
      title: `${meta.vtuCode} ${meta.subjectTitle} — Model VTU Examination Paper (100 Marks)`,
      totalMarks: 100,
      durationMinutes: 180,
      includeAnswerKey: params.includeAnswerKey,
      createdAt: new Date().toISOString(),
      aiSource: 'local_engine',
      modelUsed: 'VTU Pattern Synthesis Engine',
      sections,
    };
  }

  // IA 50 Marks or Module Focus (exact 50 marks)
  const targetTotal = 50;
  const perSectionMarks = modulesToInclude.length === 2 ? [25, 25] : modulesToInclude.length === 3 ? [20, 15, 15] : [50];

  modulesToInclude.forEach((modNum, idx) => {
    const modMarks = perSectionMarks[idx] ?? Math.floor(targetTotal / modulesToInclude.length);
    const modQuestions = subjectPapers.flatMap((p) => p.questions.filter((q) => q.moduleNumber === modNum));
    const q1 = modQuestions[0];
    const q2 = modQuestions[1] || modQuestions[0];
    const q3 = modQuestions[2] || modQuestions[0];
    const q4 = modQuestions[3] || modQuestions[1] || modQuestions[0];

    const splitA = Math.ceil(modMarks * 0.55);
    const splitB = modMarks - splitA;

    sections.push({
      moduleNumber: modNum,
      moduleTitle: meta.modules[modNum],
      optionA: {
        questionNumber: `Q.${idx * 2 + 1}`,
        parts: [
          {
            label: 'a)',
            text: q1?.text || `Explain key concepts of ${meta.modules[modNum]} with a neat labelled diagram.`,
            marks: splitA,
            bloomLevel: q1?.bloomLevel || 'L2',
            expectedKey: params.includeAnswerKey ? getRubricHint(modNum, q1?.topicTags[0] || meta.modules[modNum]) : undefined,
          },
          {
            label: 'b)',
            text: q2?.text || `Illustrate working steps and engineering example for ${meta.modules[modNum]}.`,
            marks: splitB,
            bloomLevel: q2?.bloomLevel || 'L3',
            expectedKey: params.includeAnswerKey ? getRubricHint(modNum, q2?.topicTags[0] || meta.modules[modNum]) : undefined,
          },
        ],
      },
      optionB: {
        questionNumber: `Q.${idx * 2 + 2}`,
        parts: [
          {
            label: 'a)',
            text: q3?.text || `Compare the mechanisms used in ${meta.modules[modNum]} using a structured table.`,
            marks: splitA,
            bloomLevel: q3?.bloomLevel || 'L3',
            expectedKey: params.includeAnswerKey ? getRubricHint(modNum, q3?.topicTags[0] || meta.modules[modNum]) : undefined,
          },
          {
            label: 'b)',
            text: q4?.text || `Analyze design trade-offs and advantages in ${meta.modules[modNum]}.`,
            marks: splitB,
            bloomLevel: q4?.bloomLevel || 'L4',
            expectedKey: params.includeAnswerKey ? getRubricHint(modNum, q4?.topicTags[0] || meta.modules[modNum]) : undefined,
          },
        ],
      },
    });
  });

  const computedTotal = sections.reduce(
    (sum, s) => sum + s.optionA.parts.reduce((ps, p) => ps + p.marks, 0),
    0
  );

  return {
    id: `gen-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    subjectCode: meta.subjectCode,
    vtuCode: meta.vtuCode,
    subjectTitle: meta.subjectTitle,
    scheme: meta.scheme,
    paperType: params.paperType,
    title:
      params.paperType === 'ia_50'
        ? `${meta.vtuCode} ${meta.subjectTitle} — Internal Assessment Practice Paper (${computedTotal} Marks)`
        : `${meta.vtuCode} ${meta.subjectTitle} — Module Focus Practice Paper (${computedTotal} Marks)`,
    totalMarks: computedTotal,
    durationMinutes: 90,
    includeAnswerKey: params.includeAnswerKey,
    createdAt: new Date().toISOString(),
    aiSource: 'local_engine',
    modelUsed: 'VTU Pattern Synthesis Engine',
    sections,
  };
}

// ---------- Initial Curated VTU Circle PYQs & VTU Sync Evaluation Schemes ----------

export function createInitialPyqPapers(): PyqPaper[] {
  return [
    // ================= COMPUTER NETWORKS (CS503 / BCS502) — 4 Years =================
    {
      id: 'pyq-bcs502-2025-feb',
      subjectCode: 'CS503',
      vtuCode: 'BCS502',
      subjectTitle: 'Computer Networks',
      semester: 5,
      scheme: '2022 Scheme',
      year: 2025,
      examSession: 'Jan/Feb',
      source: 'vtu_circle',
      sourceLabel: 'VTU Circle',
      sourceUrl: 'https://vtucircle.com/bcs502-computer-networks-jan-feb-2025-question-paper/',
      pdfFileName: 'vtu-circle-bcs502-2025-janfeb.pdf',
      totalMarks: 100,
      durationMinutes: 180,
      fetchedAt: '2026-11-18T08:30:00Z',
      questions: [
        {
          id: 'cn25-1a',
          questionNumber: '1',
          subPart: 'a',
          moduleNumber: 1,
          moduleTitle: 'Data Communications & Network Models',
          marks: 10,
          bloomLevel: 'L2',
          text: 'Explain the OSI seven-layer reference model with a neat labelled diagram and compare it with the TCP/IP protocol suite.',
          topicTags: ['OSI Reference Model & TCP/IP'],
          keywords: ['osi', 'seven layers', 'tcp/ip', 'encapsulation'],
        },
        {
          id: 'cn25-1b',
          questionNumber: '1',
          subPart: 'b',
          moduleNumber: 1,
          moduleTitle: 'Data Communications & Network Models',
          marks: 10,
          bloomLevel: 'L2',
          text: 'Discuss guided and unguided transmission media along with network topologies (Mesh, Star, Bus, Ring) and their trade-offs.',
          topicTags: ['Network Topologies & Transmission Media'],
          keywords: ['topologies', 'star', 'mesh', 'transmission media'],
        },
        {
          id: 'cn25-3a',
          questionNumber: '3',
          subPart: 'a',
          moduleNumber: 2,
          moduleTitle: 'Data Link Layer & Error / Flow Control',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain the working of the Go-Back-N (GBN) ARQ protocol with sender and receiver sliding window diagrams, including lost frame retransmission.',
          topicTags: ['Go-Back-N ARQ Protocol'],
          keywords: ['go-back-n', 'gbn', 'arq', 'sliding window', 'retransmission'],
        },
        {
          id: 'cn25-3b',
          questionNumber: '3',
          subPart: 'b',
          moduleNumber: 2,
          moduleTitle: 'Data Link Layer & Error / Flow Control',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Illustrate Stop-and-Wait ARQ and Selective Repeat ARQ protocols. Compare window size constraints and buffer requirements.',
          topicTags: ['Selective Repeat & Stop-and-Wait ARQ'],
          keywords: ['selective repeat', 'stop-and-wait', 'arq', 'window size'],
        },
        {
          id: 'cn25-5a',
          questionNumber: '5',
          subPart: 'a',
          moduleNumber: 3,
          moduleTitle: 'Network Layer & Routing Algorithms',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain Distance Vector Routing (Bellman-Ford) algorithm and illustrate the count-to-infinity problem with split horizon mitigation.',
          topicTags: ['Distance Vector Routing & Count-to-Infinity'],
          keywords: ['distance vector', 'bellman-ford', 'count-to-infinity', 'rip'],
        },
        {
          id: 'cn25-5b',
          questionNumber: '5',
          subPart: 'b',
          moduleNumber: 3,
          moduleTitle: 'Network Layer & Routing Algorithms',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Apply Dijkstra Link State Routing algorithm to compute the shortest-path tree for a 6-node weighted graph and show each iteration table.',
          topicTags: ['Link State Routing & Dijkstra'],
          keywords: ['link state', 'dijkstra', 'ospf', 'shortest path'],
        },
        {
          id: 'cn25-7a',
          questionNumber: '7',
          subPart: 'a',
          moduleNumber: 4,
          moduleTitle: 'Transport Layer & Congestion Control',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain TCP congestion control phases (Slow Start, Congestion Avoidance, Fast Retransmit, and Fast Recovery) with cwnd vs RTT graph.',
          topicTags: ['TCP Congestion Control (Slow Start & AIMD)'],
          keywords: ['tcp', 'congestion control', 'slow start', 'aimd', 'cwnd'],
        },
        {
          id: 'cn25-7b',
          questionNumber: '7',
          subPart: 'b',
          moduleNumber: 4,
          moduleTitle: 'Transport Layer & Congestion Control',
          marks: 10,
          bloomLevel: 'L2',
          text: 'Draw the TCP segment header format and explain the three-way handshake connection establishment and four-way termination.',
          topicTags: ['TCP Header & Three-Way Handshake'],
          keywords: ['tcp header', 'three-way handshake', 'syn', 'ack', 'fin'],
        },
        {
          id: 'cn25-9a',
          questionNumber: '9',
          subPart: 'a',
          moduleNumber: 5,
          moduleTitle: 'Application Layer & Network Security',
          marks: 10,
          bloomLevel: 'L2',
          text: 'Explain DNS hierarchical namespace, recursive vs iterative name resolution, and resource record types with a neat diagram.',
          topicTags: ['DNS Hierarchy & Name Resolution'],
          keywords: ['dns', 'recursive', 'iterative', 'resource records'],
        },
        {
          id: 'cn25-9b',
          questionNumber: '9',
          subPart: 'b',
          moduleNumber: 5,
          moduleTitle: 'Application Layer & Network Security',
          marks: 10,
          bloomLevel: 'L2',
          text: 'Compare persistent and non-persistent HTTP connections and explain SMTP mail transfer stages with message format.',
          topicTags: ['HTTP & SMTP Application Protocols'],
          keywords: ['http', 'persistent', 'smtp', 'application layer'],
        },
      ],
    },
    {
      id: 'pyq-bcs502-2024-jul',
      subjectCode: 'CS503',
      vtuCode: 'BCS502',
      subjectTitle: 'Computer Networks',
      semester: 5,
      scheme: '2022 Scheme',
      year: 2024,
      examSession: 'Jun/Jul',
      source: 'vtu_circle',
      sourceLabel: 'VTU Circle',
      sourceUrl: 'https://vtucircle.com/bcs502-computer-networks-jun-jul-2024-question-paper/',
      pdfFileName: 'vtu-circle-bcs502-2024-junjul.pdf',
      totalMarks: 100,
      durationMinutes: 180,
      fetchedAt: '2026-11-18T08:30:00Z',
      questions: [
        {
          id: 'cn24-1a',
          questionNumber: '1',
          subPart: 'a',
          moduleNumber: 1,
          moduleTitle: 'Data Communications & Network Models',
          marks: 8,
          bloomLevel: 'L2',
          text: 'Describe the functions of each layer in the OSI reference model and map them against the TCP/IP five-layer architecture.',
          topicTags: ['OSI Reference Model & TCP/IP'],
          keywords: ['osi', 'layers', 'tcp/ip', 'reference model'],
        },
        {
          id: 'cn24-2a',
          questionNumber: '2',
          subPart: 'a',
          moduleNumber: 2,
          moduleTitle: 'Data Link Layer & Error / Flow Control',
          marks: 10,
          bloomLevel: 'L3',
          text: 'With a neat timeline diagram, explain Go-Back-N ARQ protocol when frame 2 is lost during transmission for window size N = 4.',
          topicTags: ['Go-Back-N ARQ Protocol'],
          keywords: ['go-back-n', 'gbn', 'arq', 'lost frame', 'window'],
        },
        {
          id: 'cn24-2b',
          questionNumber: '2',
          subPart: 'b',
          moduleNumber: 2,
          moduleTitle: 'Data Link Layer & Error / Flow Control',
          marks: 8,
          bloomLevel: 'L2',
          text: 'Explain CSMA/CD random access protocol flow diagram used in IEEE 802.3 Ethernet and derive minimum frame size condition.',
          topicTags: ['CSMA/CD & Ethernet MAC'],
          keywords: ['csma/cd', 'collision', 'ethernet', 'backoff'],
        },
        {
          id: 'cn24-5a',
          questionNumber: '5',
          subPart: 'a',
          moduleNumber: 3,
          moduleTitle: 'Network Layer & Routing Algorithms',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain Link State Routing using Dijkstra shortest-path algorithm and compare it against Distance Vector Routing.',
          topicTags: ['Link State Routing & Dijkstra'],
          keywords: ['link state', 'dijkstra', 'distance vector', 'routing'],
        },
        {
          id: 'cn24-6a',
          questionNumber: '6',
          subPart: 'a',
          moduleNumber: 4,
          moduleTitle: 'Transport Layer & Congestion Control',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Illustrate TCP Slow Start, Congestion Avoidance (AIMD), and Fast Recovery behavior when triple duplicate ACKs occur.',
          topicTags: ['TCP Congestion Control (Slow Start & AIMD)'],
          keywords: ['tcp', 'slow start', 'aimd', 'triple duplicate ack', 'congestion'],
        },
        {
          id: 'cn24-7b',
          questionNumber: '7',
          subPart: 'b',
          moduleNumber: 4,
          moduleTitle: 'Transport Layer & Congestion Control',
          marks: 8,
          bloomLevel: 'L2',
          text: 'Explain TCP three-way handshake connection setup and graceful connection release with state sequence diagram.',
          topicTags: ['TCP Header & Three-Way Handshake'],
          keywords: ['tcp', 'three-way handshake', 'connection setup', 'fin'],
        },
        {
          id: 'cn24-9a',
          questionNumber: '9',
          subPart: 'a',
          moduleNumber: 5,
          moduleTitle: 'Application Layer & Network Security',
          marks: 8,
          bloomLevel: 'L2',
          text: 'Explain DNS architecture and differentiate recursive query resolution from iterative resolution with a diagram.',
          topicTags: ['DNS Hierarchy & Name Resolution'],
          keywords: ['dns', 'iterative', 'recursive', 'resolver'],
        },
      ],
    },
    {
      id: 'pyq-21cs52-2023-aug',
      subjectCode: 'CS503',
      vtuCode: '21CS52',
      subjectTitle: 'Computer Networks',
      semester: 5,
      scheme: '2021 Scheme',
      year: 2023,
      examSession: 'Jul/Aug',
      source: 'vtu_circle',
      sourceLabel: 'VTU Circle',
      sourceUrl: 'https://vtucircle.com/21cs52-computer-networks-jul-aug-2023-question-paper/',
      pdfFileName: 'vtu-circle-21cs52-2023-julaug.pdf',
      totalMarks: 100,
      durationMinutes: 180,
      fetchedAt: '2026-11-18T08:30:00Z',
      questions: [
        {
          id: 'cn23-1a',
          questionNumber: '1',
          subPart: 'a',
          moduleNumber: 1,
          moduleTitle: 'Data Communications & Network Models',
          marks: 8,
          bloomLevel: 'L2',
          text: 'Explain the layers of the OSI model and how data encapsulation happens from Application layer down to Physical layer.',
          topicTags: ['OSI Reference Model & TCP/IP'],
          keywords: ['osi', 'encapsulation', 'layers'],
        },
        {
          id: 'cn23-3a',
          questionNumber: '3',
          subPart: 'a',
          moduleNumber: 2,
          moduleTitle: 'Data Link Layer & Error / Flow Control',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain Go-Back-N ARQ protocol with sender window, receiver window, cumulative acknowledgements, and timeout recovery.',
          topicTags: ['Go-Back-N ARQ Protocol'],
          keywords: ['go-back-n', 'sliding window', 'cumulative ack', 'arq'],
        },
        {
          id: 'cn23-3b',
          questionNumber: '3',
          subPart: 'b',
          moduleNumber: 2,
          moduleTitle: 'Data Link Layer & Error / Flow Control',
          marks: 8,
          bloomLevel: 'L2',
          text: 'Differentiate between Stop-and-Wait ARQ, Go-Back-N ARQ, and Selective Repeat ARQ in terms of window size and efficiency.',
          topicTags: ['Selective Repeat & Stop-and-Wait ARQ'],
          keywords: ['selective repeat', 'stop-and-wait', 'efficiency'],
        },
        {
          id: 'cn23-5a',
          questionNumber: '5',
          subPart: 'a',
          moduleNumber: 3,
          moduleTitle: 'Network Layer & Routing Algorithms',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain Distance Vector Routing algorithm with routing table updates and discuss the two-node loop / count-to-infinity issue.',
          topicTags: ['Distance Vector Routing & Count-to-Infinity'],
          keywords: ['distance vector', 'count-to-infinity', 'routing table'],
        },
        {
          id: 'cn23-7a',
          questionNumber: '7',
          subPart: 'a',
          moduleNumber: 4,
          moduleTitle: 'Transport Layer & Congestion Control',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain TCP Congestion Control policy including Slow Start, Congestion Avoidance, and Tahoe vs Reno reaction to packet loss.',
          topicTags: ['TCP Congestion Control (Slow Start & AIMD)'],
          keywords: ['tcp', 'congestion', 'tahoe', 'reno', 'slow start'],
        },
        {
          id: 'cn23-9a',
          questionNumber: '9',
          subPart: 'a',
          moduleNumber: 5,
          moduleTitle: 'Application Layer & Network Security',
          marks: 8,
          bloomLevel: 'L2',
          text: 'Explain HTTP request/response message formats and differentiate persistent vs non-persistent HTTP.',
          topicTags: ['HTTP & SMTP Application Protocols'],
          keywords: ['http', 'request', 'response', 'persistent'],
        },
      ],
    },
    {
      id: 'pyq-18cs52-2022-feb',
      subjectCode: 'CS503',
      vtuCode: '18CS52',
      subjectTitle: 'Computer Networks',
      semester: 5,
      scheme: '2018 Scheme',
      year: 2022,
      examSession: 'Jan/Feb',
      source: 'vtu_circle',
      sourceLabel: 'VTU Circle',
      sourceUrl: 'https://vtucircle.com/18cs52-computer-networks-jan-feb-2022-question-paper/',
      pdfFileName: 'vtu-circle-18cs52-2022-janfeb.pdf',
      totalMarks: 100,
      durationMinutes: 180,
      fetchedAt: '2026-11-18T08:30:00Z',
      questions: [
        {
          id: 'cn22-3a',
          questionNumber: '3',
          subPart: 'a',
          moduleNumber: 2,
          moduleTitle: 'Data Link Layer & Error / Flow Control',
          marks: 8,
          bloomLevel: 'L3',
          text: 'Explain Go-Back-N ARQ sliding window mechanism and justify why sender window size must be less than 2^m.',
          topicTags: ['Go-Back-N ARQ Protocol'],
          keywords: ['go-back-n', 'window size', '2^m', 'arq'],
        },
        {
          id: 'cn22-4b',
          questionNumber: '4',
          subPart: 'b',
          moduleNumber: 2,
          moduleTitle: 'Data Link Layer & Error / Flow Control',
          marks: 8,
          bloomLevel: 'L2',
          text: 'Explain CSMA/CD persistence methods and binary exponential backoff algorithm with flowchart.',
          topicTags: ['CSMA/CD & Ethernet MAC'],
          keywords: ['csma/cd', 'exponential backoff', 'collision detection'],
        },
        {
          id: 'cn22-5a',
          questionNumber: '5',
          subPart: 'a',
          moduleNumber: 3,
          moduleTitle: 'Network Layer & Routing Algorithms',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain Link State Routing and trace Dijkstra shortest-path calculation on a weighted topology.',
          topicTags: ['Link State Routing & Dijkstra'],
          keywords: ['link state', 'dijkstra', 'shortest path'],
        },
        {
          id: 'cn22-7a',
          questionNumber: '7',
          subPart: 'a',
          moduleNumber: 4,
          moduleTitle: 'Transport Layer & Congestion Control',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain TCP congestion window evolution during Slow Start and AIMD Congestion Avoidance.',
          topicTags: ['TCP Congestion Control (Slow Start & AIMD)'],
          keywords: ['tcp', 'cwnd', 'slow start', 'aimd'],
        },
        {
          id: 'cn22-9a',
          questionNumber: '9',
          subPart: 'a',
          moduleNumber: 5,
          moduleTitle: 'Application Layer & Network Security',
          marks: 8,
          bloomLevel: 'L2',
          text: 'Describe how DNS resolves domain names using root, TLD, and authoritative name servers.',
          topicTags: ['DNS Hierarchy & Name Resolution'],
          keywords: ['dns', 'root', 'tld', 'authoritative'],
        },
      ],
    },

    // ================= DBMS (CS501 / BCS501) — 3 Years =================
    {
      id: 'pyq-bcs501-2025-feb',
      subjectCode: 'CS501',
      vtuCode: 'BCS501',
      subjectTitle: 'Database Management Systems',
      semester: 5,
      scheme: '2022 Scheme',
      year: 2025,
      examSession: 'Jan/Feb',
      source: 'vtu_circle',
      sourceLabel: 'VTU Circle',
      sourceUrl: 'https://vtucircle.com/bcs501-dbms-jan-feb-2025-question-paper/',
      pdfFileName: 'vtu-circle-bcs501-2025-janfeb.pdf',
      totalMarks: 100,
      durationMinutes: 180,
      fetchedAt: '2026-11-18T08:30:00Z',
      questions: [
        {
          id: 'db25-1a',
          questionNumber: '1',
          subPart: 'a',
          moduleNumber: 1,
          moduleTitle: 'Introduction & ER Modeling',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain three-schema architecture of DBMS and design an ER diagram for a University Library system showing cardinality and weak entities.',
          topicTags: ['ER Modeling & Three-Schema Architecture'],
          keywords: ['three-schema', 'er diagram', 'cardinality', 'weak entity'],
          linkedDocumentId: 'doc-dbms-internals',
          linkedPdfPage: 66,
        },
        {
          id: 'db25-3a',
          questionNumber: '3',
          subPart: 'a',
          moduleNumber: 2,
          moduleTitle: 'Relational Model & SQL Queries',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain Relational Algebra operations (Selection, Projection, Natural Join, Division) with suitable SQL query equivalents.',
          topicTags: ['Relational Algebra & SQL Joins'],
          keywords: ['relational algebra', 'join', 'division', 'sql'],
          linkedDocumentId: 'doc-dbms-internals',
          linkedPdfPage: 66,
        },
        {
          id: 'db25-5a',
          questionNumber: '5',
          subPart: 'a',
          moduleNumber: 3,
          moduleTitle: 'Storage Structures & B+ Tree Indexing',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain B+ Tree index structure with a neat labelled diagram and trace insertion and leaf-node splitting for order p = 4.',
          topicTags: ['B+ Tree Structure & Node Splitting'],
          keywords: ['b+ tree', 'leaf split', 'indexing', 'fanout'],
          linkedDocumentId: 'doc-dbms-internals',
          linkedPdfPage: 67,
        },
        {
          id: 'db25-7a',
          questionNumber: '7',
          subPart: 'a',
          moduleNumber: 4,
          moduleTitle: 'Schema Refinement & Normalization',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Define 1NF, 2NF, 3NF, and BCNF. Illustrate lossless-join and dependency-preserving decomposition with an example.',
          topicTags: ['Normalization (3NF & BCNF)'],
          keywords: ['normalization', '3nf', 'bcnf', 'functional dependency'],
        },
        {
          id: 'db25-9a',
          questionNumber: '9',
          subPart: 'a',
          moduleNumber: 5,
          moduleTitle: 'Transaction Processing, Concurrency & Recovery',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain ACID properties, conflict serializability precedence graph, and Strict Two-Phase Locking (2PL) protocol.',
          topicTags: ['ACID & Two-Phase Locking (2PL)'],
          keywords: ['acid', 'serializability', '2pl', 'concurrency'],
          linkedDocumentId: 'doc-dbms-internals',
          linkedPdfPage: 68,
        },
        {
          id: 'db25-9b',
          questionNumber: '9',
          subPart: 'b',
          moduleNumber: 5,
          moduleTitle: 'Transaction Processing, Concurrency & Recovery',
          marks: 10,
          bloomLevel: 'L2',
          text: 'Explain ARIES crash recovery algorithm (Analysis, Redo, Undo phases) and Write-Ahead Logging (WAL) protocol.',
          topicTags: ['ARIES Recovery & Write-Ahead Logging'],
          keywords: ['aries', 'wal', 'redo', 'undo', 'recovery'],
          linkedDocumentId: 'doc-dbms-internals',
          linkedPdfPage: 68,
        },
      ],
    },
    {
      id: 'pyq-bcs501-2024-jul',
      subjectCode: 'CS501',
      vtuCode: 'BCS501',
      subjectTitle: 'Database Management Systems',
      semester: 5,
      scheme: '2022 Scheme',
      year: 2024,
      examSession: 'Jun/Jul',
      source: 'vtu_circle',
      sourceLabel: 'VTU Circle',
      sourceUrl: 'https://vtucircle.com/bcs501-dbms-jun-jul-2024-question-paper/',
      pdfFileName: 'vtu-circle-bcs501-2024-junjul.pdf',
      totalMarks: 100,
      durationMinutes: 180,
      fetchedAt: '2026-11-18T08:30:00Z',
      questions: [
        {
          id: 'db24-1a',
          questionNumber: '1',
          subPart: 'a',
          moduleNumber: 1,
          moduleTitle: 'Introduction & ER Modeling',
          marks: 8,
          bloomLevel: 'L2',
          text: 'Explain the three-schema architecture and data independence. Construct an ER diagram for a Company database.',
          topicTags: ['ER Modeling & Three-Schema Architecture'],
          keywords: ['three-schema', 'data independence', 'er diagram'],
        },
        {
          id: 'db24-5a',
          questionNumber: '5',
          subPart: 'a',
          moduleNumber: 3,
          moduleTitle: 'Storage Structures & B+ Tree Indexing',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Compare B-Tree and B+ Tree indexes. Show how range queries and node splitting operate in a B+ Tree.',
          topicTags: ['B+ Tree Structure & Node Splitting'],
          keywords: ['b+ tree', 'range query', 'node splitting'],
          linkedDocumentId: 'doc-dbms-internals',
          linkedPdfPage: 67,
        },
        {
          id: 'db24-7a',
          questionNumber: '7',
          subPart: 'a',
          moduleNumber: 4,
          moduleTitle: 'Schema Refinement & Normalization',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain Armstrong axioms and normalize a given relation up to BCNF showing functional dependencies.',
          topicTags: ['Normalization (3NF & BCNF)'],
          keywords: ['bcnf', '3nf', 'normalization', 'armstrong'],
        },
        {
          id: 'db24-9a',
          questionNumber: '9',
          subPart: 'a',
          moduleNumber: 5,
          moduleTitle: 'Transaction Processing, Concurrency & Recovery',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain Two-Phase Locking (Basic, Strict, Rigorous 2PL) and how deadlock prevention uses Wait-Die and Wound-Wait.',
          topicTags: ['ACID & Two-Phase Locking (2PL)'],
          keywords: ['2pl', 'strict 2pl', 'wait-die', 'concurrency'],
        },
        {
          id: 'db24-10b',
          questionNumber: '10',
          subPart: 'b',
          moduleNumber: 5,
          moduleTitle: 'Transaction Processing, Concurrency & Recovery',
          marks: 8,
          bloomLevel: 'L2',
          text: 'Describe Write-Ahead Logging (WAL) and the three passes of ARIES crash recovery.',
          topicTags: ['ARIES Recovery & Write-Ahead Logging'],
          keywords: ['aries', 'wal', 'crash recovery'],
        },
      ],
    },
    {
      id: 'pyq-21cs53-2023-aug',
      subjectCode: 'CS501',
      vtuCode: '21CS53',
      subjectTitle: 'Database Management Systems',
      semester: 5,
      scheme: '2021 Scheme',
      year: 2023,
      examSession: 'Jul/Aug',
      source: 'vtu_circle',
      sourceLabel: 'VTU Circle',
      sourceUrl: 'https://vtucircle.com/21cs53-dbms-jul-aug-2023-question-paper/',
      pdfFileName: 'vtu-circle-21cs53-2023-julaug.pdf',
      totalMarks: 100,
      durationMinutes: 180,
      fetchedAt: '2026-11-18T08:30:00Z',
      questions: [
        {
          id: 'db23-3a',
          questionNumber: '3',
          subPart: 'a',
          moduleNumber: 2,
          moduleTitle: 'Relational Model & SQL Queries',
          marks: 8,
          bloomLevel: 'L3',
          text: 'Explain Relational Algebra join operations (Inner, Left Outer, Right Outer, Division) with examples.',
          topicTags: ['Relational Algebra & SQL Joins'],
          keywords: ['relational algebra', 'outer join', 'division'],
        },
        {
          id: 'db23-5a',
          questionNumber: '5',
          subPart: 'a',
          moduleNumber: 3,
          moduleTitle: 'Storage Structures & B+ Tree Indexing',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain B+ Tree indexing architecture, internal vs leaf pointers, and key insertion splitting.',
          topicTags: ['B+ Tree Structure & Node Splitting'],
          keywords: ['b+ tree', 'leaf pointers', 'splitting'],
          linkedDocumentId: 'doc-dbms-internals',
          linkedPdfPage: 67,
        },
        {
          id: 'db23-7a',
          questionNumber: '7',
          subPart: 'a',
          moduleNumber: 4,
          moduleTitle: 'Schema Refinement & Normalization',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Differentiate 3NF and BCNF with an example relation and demonstrate lossless decomposition.',
          topicTags: ['Normalization (3NF & BCNF)'],
          keywords: ['3nf', 'bcnf', 'lossless decomposition'],
        },
        {
          id: 'db23-9a',
          questionNumber: '9',
          subPart: 'a',
          moduleNumber: 5,
          moduleTitle: 'Transaction Processing, Concurrency & Recovery',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain transaction state diagram, ACID properties, and Two-Phase Locking protocol for serializable schedules.',
          topicTags: ['ACID & Two-Phase Locking (2PL)'],
          keywords: ['acid', 'transaction states', '2pl'],
        },
      ],
    },

    // ================= OPERATING SYSTEMS (CS502 / BCS503) — 3 Years =================
    {
      id: 'pyq-bcs503-2025-feb',
      subjectCode: 'CS502',
      vtuCode: 'BCS503',
      subjectTitle: 'Operating Systems Internals',
      semester: 5,
      scheme: '2022 Scheme',
      year: 2025,
      examSession: 'Jan/Feb',
      source: 'vtu_circle',
      sourceLabel: 'VTU Circle',
      sourceUrl: 'https://vtucircle.com/bcs503-operating-systems-jan-feb-2025-question-paper/',
      pdfFileName: 'vtu-circle-bcs503-2025-janfeb.pdf',
      totalMarks: 100,
      durationMinutes: 180,
      fetchedAt: '2026-11-18T08:30:00Z',
      questions: [
        {
          id: 'os25-1a',
          questionNumber: '1',
          subPart: 'a',
          moduleNumber: 1,
          moduleTitle: 'OS Architecture & Process Management',
          marks: 10,
          bloomLevel: 'L2',
          text: 'Explain Process Control Block (PCB) and the 5-state process lifecycle transition diagram with system calls fork() and exec().',
          topicTags: ['Process States & PCB'],
          keywords: ['pcb', 'process states', 'fork', 'context switch'],
        },
        {
          id: 'os25-3a',
          questionNumber: '3',
          subPart: 'a',
          moduleNumber: 2,
          moduleTitle: 'CPU Scheduling & Threading',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Compute average waiting time and turnaround time using Gantt charts for Preemptive SJF (SRTF) and Round Robin (q = 3ms) CPU scheduling.',
          topicTags: ['CPU Scheduling (SJF & Round Robin)'],
          keywords: ['cpu scheduling', 'sjf', 'round robin', 'gantt chart'],
        },
        {
          id: 'os25-5a',
          questionNumber: '5',
          subPart: 'a',
          moduleNumber: 3,
          moduleTitle: 'Process Synchronization & Deadlocks',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain Banker’s Algorithm for deadlock avoidance with Need matrix and safety sequence verification on a 5-process snapshot.',
          topicTags: ['Deadlock Avoidance & Banker Algorithm'],
          keywords: ['banker', 'deadlock', 'safety sequence', 'need matrix'],
        },
        {
          id: 'os25-5b',
          questionNumber: '5',
          subPart: 'b',
          moduleNumber: 3,
          moduleTitle: 'Process Synchronization & Deadlocks',
          marks: 10,
          bloomLevel: 'L2',
          text: 'Solve the Bounded-Buffer Producer-Consumer synchronization problem using Semaphores and explain mutual exclusion requirements.',
          topicTags: ['Semaphores & Producer-Consumer Problem'],
          keywords: ['semaphore', 'producer-consumer', 'critical section'],
        },
        {
          id: 'os25-7a',
          questionNumber: '7',
          subPart: 'a',
          moduleNumber: 4,
          moduleTitle: 'Virtual Memory, Paging & TLB',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain Multi-Level Paging hardware with Translation Lookaside Buffer (TLB) and calculate Effective Access Time (EAT).',
          topicTags: ['Multi-Level Paging & TLB'],
          keywords: ['tlb', 'multi-level paging', 'effective access time', 'virtual memory'],
        },
        {
          id: 'os25-7b',
          questionNumber: '7',
          subPart: 'b',
          moduleNumber: 4,
          moduleTitle: 'Virtual Memory, Paging & TLB',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Compare FIFO, Optimal, and LRU page replacement algorithms on a reference string and explain Belady’s anomaly.',
          topicTags: ['Page Replacement (LRU, Optimal & FIFO)'],
          keywords: ['page replacement', 'lru', 'optimal', 'belady'],
        },
        {
          id: 'os25-9a',
          questionNumber: '9',
          subPart: 'a',
          moduleNumber: 5,
          moduleTitle: 'File Systems & Mass Storage Scheduling',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Compare SSTF, SCAN, and C-SCAN disk scheduling algorithms by computing total head movement for a cylinder request queue.',
          topicTags: ['Disk Scheduling (SSTF, SCAN & C-SCAN)'],
          keywords: ['disk scheduling', 'scan', 'c-scan', 'sstf'],
        },
      ],
    },
    {
      id: 'pyq-bcs503-2024-jul',
      subjectCode: 'CS502',
      vtuCode: 'BCS503',
      subjectTitle: 'Operating Systems Internals',
      semester: 5,
      scheme: '2022 Scheme',
      year: 2024,
      examSession: 'Jun/Jul',
      source: 'vtu_circle',
      sourceLabel: 'VTU Circle',
      sourceUrl: 'https://vtucircle.com/bcs503-operating-systems-jun-jul-2024-question-paper/',
      pdfFileName: 'vtu-circle-bcs503-2024-junjul.pdf',
      totalMarks: 100,
      durationMinutes: 180,
      fetchedAt: '2026-11-18T08:30:00Z',
      questions: [
        {
          id: 'os24-3a',
          questionNumber: '3',
          subPart: 'a',
          moduleNumber: 2,
          moduleTitle: 'CPU Scheduling & Threading',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Draw Gantt charts and evaluate SJF, Priority, and Round Robin CPU scheduling algorithms for five arriving processes.',
          topicTags: ['CPU Scheduling (SJF & Round Robin)'],
          keywords: ['cpu scheduling', 'sjf', 'round robin', 'turnaround'],
        },
        {
          id: 'os24-5a',
          questionNumber: '5',
          subPart: 'a',
          moduleNumber: 3,
          moduleTitle: 'Process Synchronization & Deadlocks',
          marks: 10,
          bloomLevel: 'L3',
          text: 'State the four Coffman deadlock conditions and apply Banker’s algorithm to determine if a system state is safe.',
          topicTags: ['Deadlock Avoidance & Banker Algorithm'],
          keywords: ['deadlock', 'coffman', 'banker', 'safe state'],
        },
        {
          id: 'os24-7a',
          questionNumber: '7',
          subPart: 'a',
          moduleNumber: 4,
          moduleTitle: 'Virtual Memory, Paging & TLB',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain demand paging with TLB address translation diagram and solve an Effective Memory Access Time problem.',
          topicTags: ['Multi-Level Paging & TLB'],
          keywords: ['tlb', 'paging', 'effective access time'],
        },
        {
          id: 'os24-7b',
          questionNumber: '7',
          subPart: 'b',
          moduleNumber: 4,
          moduleTitle: 'Virtual Memory, Paging & TLB',
          marks: 8,
          bloomLevel: 'L3',
          text: 'Compute page faults using LRU and Optimal page replacement algorithms for 3 and 4 page frames.',
          topicTags: ['Page Replacement (LRU, Optimal & FIFO)'],
          keywords: ['lru', 'optimal', 'page faults'],
        },
      ],
    },
    {
      id: 'pyq-21cs44-2023-aug',
      subjectCode: 'CS502',
      vtuCode: '21CS44',
      subjectTitle: 'Operating Systems Internals',
      semester: 5,
      scheme: '2021 Scheme',
      year: 2023,
      examSession: 'Jul/Aug',
      source: 'vtu_circle',
      sourceLabel: 'VTU Circle',
      sourceUrl: 'https://vtucircle.com/21cs44-operating-systems-jul-aug-2023-question-paper/',
      pdfFileName: 'vtu-circle-21cs44-2023-julaug.pdf',
      totalMarks: 100,
      durationMinutes: 180,
      fetchedAt: '2026-11-18T08:30:00Z',
      questions: [
        {
          id: 'os23-5a',
          questionNumber: '5',
          subPart: 'a',
          moduleNumber: 3,
          moduleTitle: 'Process Synchronization & Deadlocks',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain Banker’s safety and resource-request algorithms for deadlock avoidance with an illustrative allocation table.',
          topicTags: ['Deadlock Avoidance & Banker Algorithm'],
          keywords: ['banker', 'deadlock avoidance', 'resource request'],
        },
        {
          id: 'os23-7a',
          questionNumber: '7',
          subPart: 'a',
          moduleNumber: 4,
          moduleTitle: 'Virtual Memory, Paging & TLB',
          marks: 10,
          bloomLevel: 'L3',
          text: 'Explain hierarchical multi-level paging and TLB hit-ratio impact on memory access latency.',
          topicTags: ['Multi-Level Paging & TLB'],
          keywords: ['multi-level paging', 'tlb', 'hit ratio'],
        },
        {
          id: 'os23-9a',
          questionNumber: '9',
          subPart: 'a',
          moduleNumber: 5,
          moduleTitle: 'File Systems & Mass Storage Scheduling',
          marks: 8,
          bloomLevel: 'L3',
          text: 'Illustrate FCFS, SSTF, and SCAN disk head scheduling and compare seek-time efficiency.',
          topicTags: ['Disk Scheduling (SSTF, SCAN & C-SCAN)'],
          keywords: ['disk scheduling', 'sstf', 'scan'],
        },
      ],
    },
  ];
}

export function createInitialEvaluationSchemes(): EvaluationSchemeDoc[] {
  return [
    {
      id: 'sch-bcs502-2025-feb',
      subjectCode: 'CS503',
      vtuCode: 'BCS502',
      subjectTitle: 'Computer Networks',
      scheme: '2022 Scheme',
      year: 2025,
      examSession: 'Jan/Feb',
      source: 'vtu_sync',
      sourceLabel: 'VTU Sync',
      sourceUrl: 'https://vtusync.in/vtu-bcs502-computer-networks-jan-feb-2025-scheme-of-evaluation/',
      pdfFileName: 'vtu-sync-bcs502-2025-janfeb-scheme.pdf',
      totalPages: 14,
      fetchedAt: '2026-11-18T08:35:00Z',
      criteria: [
        {
          id: 'crit-cn25-1a',
          questionNumber: '1a',
          moduleNumber: 1,
          topic: 'OSI Reference Model & TCP/IP',
          totalMarks: 10,
          diagramMarks: 3,
          steps: [
            { step: 'Neat labelled 7-layer OSI architecture diagram', marks: 3 },
            { step: 'Layer-by-layer responsibility summary (Physical to Application)', marks: 4 },
            { step: 'Structured comparison table with TCP/IP suite (4 points)', marks: 3 },
          ],
          keyExpectedPoints: [
            'Encapsulation & header addition order',
            'Mapping of Session + Presentation into TCP/IP Application layer',
            'Protocol examples at each layer (Ethernet, IP, TCP/UDP, HTTP/DNS)',
          ],
        },
        {
          id: 'crit-cn25-3a',
          questionNumber: '3a',
          moduleNumber: 2,
          topic: 'Go-Back-N ARQ Protocol',
          totalMarks: 10,
          diagramMarks: 3,
          steps: [
            { step: 'Sender (Sf, Sn, Ssize < 2^m) & Receiver (Rn) window diagram', marks: 3 },
            { step: 'Timeline diagram illustrating lost frame and cumulative ACK', marks: 3 },
            { step: 'Timeout retransmission of all unacknowledged frames & pros/cons', marks: 4 },
          ],
          keyExpectedPoints: [
            'Sender window size strictly <= 2^m - 1 to avoid sequence wrap ambiguity',
            'Receiver window size = 1 (discards out-of-order frames)',
            'Single timer maintained for the oldest outstanding frame Sf',
          ],
        },
        {
          id: 'crit-cn25-5a',
          questionNumber: '5a',
          moduleNumber: 3,
          topic: 'Distance Vector Routing & Count-to-Infinity',
          totalMarks: 10,
          diagramMarks: 2,
          steps: [
            { step: 'Bellman-Ford equation Dx(y) = min_v { c(x,v) + Dv(y) }', marks: 3 },
            { step: 'Stepwise routing table exchange diagram', marks: 2 },
            { step: 'Count-to-infinity illustration + Split Horizon / Poison Reverse', marks: 5 },
          ],
          keyExpectedPoints: [
            'Neighbor-only periodic vector exchanges',
            'Good news travels fast, bad news travels slow',
            'Split horizon suppresses advertising routes back to next-hop source',
          ],
        },
        {
          id: 'crit-cn25-7a',
          questionNumber: '7a',
          moduleNumber: 4,
          topic: 'TCP Congestion Control (Slow Start & AIMD)',
          totalMarks: 10,
          diagramMarks: 3,
          steps: [
            { step: 'Labelled cwnd vs RTT sawtooth graph (Slow Start, ssthresh, AIMD)', marks: 3 },
            { step: 'Slow Start exponential growth & Congestion Avoidance linear growth', marks: 4 },
            { step: 'Fast Retransmit (3 dup ACKs) & Fast Recovery (ssthresh = cwnd/2)', marks: 3 },
          ],
          keyExpectedPoints: [
            'Timeout resets cwnd = 1 MSS and sets ssthresh = cwnd/2',
            'Triple duplicate ACK triggers TCP Reno Fast Recovery without dropping cwnd to 1',
          ],
        },
        {
          id: 'crit-cn25-9a',
          questionNumber: '9a',
          moduleNumber: 5,
          topic: 'DNS Hierarchy & Name Resolution',
          totalMarks: 10,
          diagramMarks: 3,
          steps: [
            { step: 'Root -> TLD -> Authoritative hierarchy diagram', marks: 3 },
            { step: 'Recursive vs Iterative resolution sequence explanation', marks: 4 },
            { step: 'DNS Resource Records (A, AAAA, NS, CNAME, MX)', marks: 3 },
          ],
          keyExpectedPoints: [
            'UDP port 53 for standard queries, TCP for zone transfers',
            'TTL-based caching at local DNS resolvers reduces latency',
          ],
        },
      ],
    },
    {
      id: 'sch-bcs502-2024-jul',
      subjectCode: 'CS503',
      vtuCode: 'BCS502',
      subjectTitle: 'Computer Networks',
      scheme: '2022 Scheme',
      year: 2024,
      examSession: 'Jun/Jul',
      source: 'vtu_sync',
      sourceLabel: 'VTU Sync',
      sourceUrl: 'https://vtusync.in/vtu-bcs502-computer-networks-jun-jul-2024-scheme-of-evaluation/',
      pdfFileName: 'vtu-sync-bcs502-2024-junjul-scheme.pdf',
      totalPages: 12,
      fetchedAt: '2026-11-18T08:35:00Z',
      criteria: [
        {
          id: 'crit-cn24-5a',
          questionNumber: '5a',
          moduleNumber: 3,
          topic: 'Link State Routing & Dijkstra',
          totalMarks: 10,
          diagramMarks: 2,
          steps: [
            { step: 'Link-state advertisement (LSA) flooding explanation', marks: 3 },
            { step: 'Dijkstra iteration table (N\', D(v), p(v))', marks: 5 },
            { step: 'Shortest-path tree diagram & O(n^2) complexity', marks: 2 },
          ],
          keyExpectedPoints: [
            'Global topology knowledge via reliable flooding',
            'Compare convergence speed with Distance Vector routing',
          ],
        },
        {
          id: 'crit-cn24-7b',
          questionNumber: '7b',
          moduleNumber: 4,
          topic: 'TCP Header & Three-Way Handshake',
          totalMarks: 8,
          diagramMarks: 3,
          steps: [
            { step: 'SYN -> SYN+ACK -> ACK sequence diagram with seq/ack numbers', marks: 3 },
            { step: 'Graceful 4-way FIN/ACK termination explanation', marks: 3 },
            { step: 'Key TCP flags (SYN, ACK, FIN, RST, PSH, URG)', marks: 2 },
          ],
          keyExpectedPoints: [
            'ISN selection & SYN consumes 1 sequence number',
            'TIME_WAIT state prevents delayed duplicate segments',
          ],
        },
      ],
    },
    {
      id: 'sch-bcs501-2025-feb',
      subjectCode: 'CS501',
      vtuCode: 'BCS501',
      subjectTitle: 'Database Management Systems',
      scheme: '2022 Scheme',
      year: 2025,
      examSession: 'Jan/Feb',
      source: 'vtu_sync',
      sourceLabel: 'VTU Sync',
      sourceUrl: 'https://vtusync.in/vtu-bcs501-dbms-jan-feb-2025-scheme-of-evaluation/',
      pdfFileName: 'vtu-sync-bcs501-2025-janfeb-scheme.pdf',
      totalPages: 16,
      fetchedAt: '2026-11-18T08:35:00Z',
      criteria: [
        {
          id: 'crit-db25-5a',
          questionNumber: '5a',
          moduleNumber: 3,
          topic: 'B+ Tree Structure & Node Splitting',
          totalMarks: 10,
          diagramMarks: 4,
          steps: [
            { step: 'Internal vs Leaf node structure & doubly linked leaf pointers diagram', marks: 4 },
            { step: 'Stepwise insertion trace showing leaf split & middle-key copy-up', marks: 4 },
            { step: 'Comparison with B-Tree for range scans & disk I/O fanout', marks: 2 },
          ],
          keyExpectedPoints: [
            'All data pointers reside solely at leaf level',
            'Copy-up on leaf split vs push-up on internal node split',
          ],
        },
        {
          id: 'crit-db25-7a',
          questionNumber: '7a',
          moduleNumber: 4,
          topic: 'Normalization (3NF & BCNF)',
          totalMarks: 10,
          diagramMarks: 0,
          steps: [
            { step: 'Formal definitions of 1NF, 2NF, 3NF, BCNF with FD conditions', marks: 4 },
            { step: 'Worked decomposition removing partial & transitive dependencies', marks: 4 },
            { step: 'Lossless-join & dependency-preservation verification', marks: 2 },
          ],
          keyExpectedPoints: [
            'BCNF requires LHS X to be a superkey for every non-trivial X -> Y',
            '3NF allows Y to be a prime attribute',
          ],
        },
        {
          id: 'crit-db25-9a',
          questionNumber: '9a',
          moduleNumber: 5,
          topic: 'ACID & Two-Phase Locking (2PL)',
          totalMarks: 10,
          diagramMarks: 2,
          steps: [
            { step: 'ACID properties with concrete banking/transfer examples', marks: 3 },
            { step: 'Precedence graph construction for conflict serializability', marks: 3 },
            { step: 'Growing & Shrinking phases of Strict 2PL (diagram + cascading rollback prevention)', marks: 4 },
          ],
          keyExpectedPoints: [
            'Acyclic precedence graph guarantees conflict serializability',
            'Strict 2PL holds exclusive locks until commit/abort',
          ],
        },
      ],
    },
    {
      id: 'sch-bcs503-2025-feb',
      subjectCode: 'CS502',
      vtuCode: 'BCS503',
      subjectTitle: 'Operating Systems Internals',
      scheme: '2022 Scheme',
      year: 2025,
      examSession: 'Jan/Feb',
      source: 'vtu_sync',
      sourceLabel: 'VTU Sync',
      sourceUrl: 'https://vtusync.in/vtu-bcs503-operating-systems-jan-feb-2025-scheme-of-evaluation/',
      pdfFileName: 'vtu-sync-bcs503-2025-janfeb-scheme.pdf',
      totalPages: 15,
      fetchedAt: '2026-11-18T08:35:00Z',
      criteria: [
        {
          id: 'crit-os25-5a',
          questionNumber: '5a',
          moduleNumber: 3,
          topic: 'Deadlock Avoidance & Banker Algorithm',
          totalMarks: 10,
          diagramMarks: 0,
          steps: [
            { step: 'Need = Max - Allocation matrix computation', marks: 3 },
            { step: 'Iterative Work & Finish safety algorithm trace', marks: 5 },
            { step: 'Explicit valid safe sequence conclusion', marks: 2 },
          ],
          keyExpectedPoints: [
            'Check Need_i <= Work before marking Finish[i] = true',
            'Update Work = Work + Allocation_i at each step',
          ],
        },
        {
          id: 'crit-os25-7a',
          questionNumber: '7a',
          moduleNumber: 4,
          topic: 'Multi-Level Paging & TLB',
          totalMarks: 10,
          diagramMarks: 3,
          steps: [
            { step: 'Logical-to-physical address translation diagram with TLB', marks: 3 },
            { step: 'Two-level page table structure & space savings calculation', marks: 3 },
            { step: 'Effective Access Time formula: EAT = α(t + m) + (1-α)(t + 2m)', marks: 4 },
          ],
          keyExpectedPoints: [
            'Distinguish TLB lookup time vs main memory cycle time',
            'Explain TLB flush / ASID on context switch',
          ],
        },
      ],
    },
  ];
}

export function createInitialExamIntelligenceState(): ExamIntelligenceState {
  const pyqPapers = createInitialPyqPapers();
  const evaluationSchemes = createInitialEvaluationSchemes();
  const upcomingExams: UpcomingExamItem[] = [
    {
      id: 'exam-bcs502',
      subjectCode: 'CS503',
      vtuCode: 'BCS502',
      subjectTitle: 'Computer Networks',
      examDateIso: '2026-12-08',
      targetScore: 88,
      notes: 'Focus on Go-Back-N diagrams, Dijkstra trace & TCP congestion graphs.',
    },
    {
      id: 'exam-bcs501',
      subjectCode: 'CS501',
      vtuCode: 'BCS501',
      subjectTitle: 'Database Management Systems',
      examDateIso: '2026-12-12',
      targetScore: 90,
      notes: 'Prioritize B+ Tree insertion splits, BCNF decomposition & Strict 2PL.',
    },
    {
      id: 'exam-bcs503',
      subjectCode: 'CS502',
      vtuCode: 'BCS503',
      subjectTitle: 'Operating Systems Internals',
      examDateIso: '2026-12-16',
      targetScore: 85,
      notes: 'Practice Banker safety traces, TLB EAT formulas & CPU Gantt charts.',
    },
  ];

  const importantQuestions = computeImportantQuestions(pyqPapers, evaluationSchemes);
  const prepPlanTasks = generateExamPrepSchedule({
    upcomingExams,
    importantQuestions,
    dailyHours: 3,
    referenceDateIso: '2026-11-22',
  });

  const initialPracticePaper = buildLocalVtuPracticePaper({
    subjectCode: 'CS503',
    paperType: 'vtu_100',
    includeAnswerKey: true,
    pyqPapers,
    evaluationSchemes,
  });

  return {
    pyqPapers,
    evaluationSchemes,
    generatedPapers: [initialPracticePaper],
    upcomingExams,
    prepPlanTasks,
    syncSources: {
      vtu_circle: {
        source: 'vtu_circle',
        sourceLabel: 'VTU Circle',
        contentType: 'Previous Year Question Papers (PYQs)',
        allowedHosts: ALLOWED_SOURCE_HOSTS.vtu_circle,
        baseUrl: 'https://vtucircle.com',
        status: 'synced',
        lastSyncedAt: '2026-11-18T08:30:00Z',
        itemsCount: pyqPapers.length,
        lastSyncMessage: `Indexed ${pyqPapers.length} VTU Circle PYQ papers across BCS502, BCS501, and BCS503.`,
        liveFetchAttempted: true,
        liveFetchSucceeded: true,
      },
      vtu_sync: {
        source: 'vtu_sync',
        sourceLabel: 'VTU Sync',
        contentType: 'Schemes of Evaluation',
        allowedHosts: ALLOWED_SOURCE_HOSTS.vtu_sync,
        baseUrl: 'https://vtusync.in',
        status: 'synced',
        lastSyncedAt: '2026-11-18T08:35:00Z',
        itemsCount: evaluationSchemes.length,
        lastSyncMessage: `Indexed ${evaluationSchemes.length} VTU Sync Scheme of Evaluation PDFs with step-wise marking rubrics.`,
        liveFetchAttempted: true,
        liveFetchSucceeded: true,
      },
    },
    syncHistory: [
      {
        id: 'sync-init-2',
        source: 'vtu_sync',
        sourceLabel: 'VTU Sync',
        actorName: 'Dr. Maya Sen',
        subjectFilter: 'ALL',
        status: 'synced',
        itemsSynced: evaluationSchemes.length,
        message: 'Verified VTU Sync Scheme of Evaluation rubrics for Semester V subjects.',
        timestamp: '2026-11-18T08:35:00Z',
      },
      {
        id: 'sync-init-1',
        source: 'vtu_circle',
        sourceLabel: 'VTU Circle',
        actorName: 'Dr. Maya Sen',
        subjectFilter: 'ALL',
        status: 'synced',
        itemsSynced: pyqPapers.length,
        message: 'Verified VTU Circle PYQ archive for Semester V (2022–2025 sessions).',
        timestamp: '2026-11-18T08:30:00Z',
      },
    ],
  };
}
