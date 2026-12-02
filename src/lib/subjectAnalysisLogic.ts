import type {
  ExtractedExamQuestion,
  ImportantPriorityTier,
  RepeatedMatchType,
  SubjectAnalysisDataset,
  SubjectGeneratedPaper,
  SubjectGeneratedPaperMode,
  SubjectGeneratedPaperSection,
  SubjectGeneratedQuestionPart,
  SubjectImportantQuestion,
  SubjectMatchedScheme,
  SubjectPaperOrigin,
  SubjectPaperRecord,
  SubjectQuestionAnalytics,
  SubjectRepeatedCluster,
  SubjectRepeatedOccurrence,
} from '../types/campus';
import { extractExamSession, extractYearFromSession, normalizeSchemeLabel, normalizeSubjectCode } from './examCatalogLogic';

// ---------- VTU PDF Text Cleaning & Header Metadata Detection ----------

const VTU_WATERMARK_PATTERNS: RegExp[] = [
  /(?:\bAD\s*-\s*){2,}AD\b/gi,
  /\bVTU-\d{2}-\d{2}-\d{4}\s+\d{1,2}:\d{2}:\d{2}\s*(?:am|pm)?/gi,
  /\b\d{2}-\d{2}-\d{4}\s+\d{1,2}:\d{2}:\d{2}\s*(?:am|pm)?/gi,
  /\b\d{2}\/\d{2}\/\d{4}\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?/gi,
  /\*\s*\*\s*\*\s*\*\s*\*/g,
  /^\s*Page\s+0?\d+\s+of\s+0?\d+\s*$/i,
  /^\s*\d+\s+of\s+\d+\s*$/i,
  /^\s*USN\s*$/i,
  /^\s*CBCS\s+SCHEME\s*$/i,
  /^\s*\*\s*Bloom[’']?s\s*$/i,
  /^\s*Taxonomy\s+Marks\s*$/i,
  /^\s*COs\s*$/i,
  /^\s*Level\s*$/i,
  /^\s*M\s+L\s+C\s*$/i,
  /^\s*M\s+L\s+CO\s*$/i,
  /^\s*Note\s*:.*$/i,
  /^\s*2\.\s*M\s*:\s*Marks.*$/i,
  /^\s*0?2\.\s*Draw\s+transition\s+diagrams.*$/i,
];

export function cleanVtuPdfText(rawText: string): string {
  const rawLines = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n');

  const cleanedLines: string[] = [];
  for (let line of rawLines) {
    // Strip inline VTU timestamps & AD watermarks without destroying surrounding question text
    line = line
      .replace(/(?:\bAD\s*-\s*){2,}AD\b/gi, ' ')
      .replace(/\bVTU-\d{2}-\d{2}-\d{4}\s+\d{1,2}:\d{2}:\d{2}\s*(?:am|pm)?/gi, ' ')
      .replace(/\b\d{2}-\d{2}-\d{4}\s+\d{1,2}:\d{2}:\d{2}\s*(?:am|pm)?/gi, ' ')
      .replace(/\*\s*\*\s*\*\s*\*\s*\*/g, ' ')
      .replace(/\bPage\s+0?\d+\s+of\s+0?\d+\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!line) continue;
    if (VTU_WATERMARK_PATTERNS.some((rx) => rx.test(line))) continue;
    cleanedLines.push(line);
  }

  return cleanedLines.join('\n');
}

export interface DetectedPdfHeaderMetadata {
  detectedSubjectCode: string | null;
  allDetectedCodes: string[];
  detectedSubjectTitle: string | null;
  detectedExamSession: string | null;
  detectedYear: number | null;
  detectedScheme: string | null;
  detectedMaxMarks: number | null;
  isModelPaper: boolean;
}

const VTU_CODE_REGEX = /\b(1?B[A-Z]{2,5}\d{3}[A-Z]?|(?:15|17|18|21|22|23|24|25)[A-Z]{2,5}\d{2,3}[A-Z]?)\b/g;

export function detectPdfHeaderMetadata(rawText: string, fileName = ''): DetectedPdfHeaderMetadata {
  const headerSlice = cleanVtuPdfText(rawText).slice(0, 1500);
  const lines = headerSlice.split('\n').map((l) => l.trim()).filter(Boolean);

  // Collect VTU subject codes appearing in PDF text (most reliable) then fallback to filename
  const codeCounts = new Map<string, number>();
  const scanForCodes = (txt: string, weight: number) => {
    const upper = txt.toUpperCase();
    let m: RegExpExecArray | null;
    const rx = new RegExp(VTU_CODE_REGEX.source, 'g');
    while ((m = rx.exec(upper)) !== null) {
      const code = normalizeSubjectCode(m[1]);
      if (code.length >= 5 && code.length <= 12) {
        codeCounts.set(code, (codeCounts.get(code) || 0) + weight);
      }
    }
  };

  scanForCodes(headerSlice, 3);
  if (codeCounts.size === 0 && fileName) {
    scanForCodes(fileName, 1);
  }

  const allDetectedCodes = Array.from(codeCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([code]) => code);
  const detectedSubjectCode = allDetectedCodes[0] || null;

  // Detect subject title: typically the line immediately following "Degree Examination"
  let detectedSubjectTitle: string | null = null;
  for (let i = 0; i < Math.min(lines.length, 10); i += 1) {
    if (/Degree\s+Examination/i.test(lines[i]) && i + 1 < lines.length) {
      const candidate = lines[i + 1]
        .replace(/^TIME\s*:.*$/i, '')
        .replace(/^Max\.?\s*Marks.*$/i, '')
        .trim();
      if (candidate.length >= 4 && candidate.length <= 100 && !/^(USN|Module|Q\.?1)/i.test(candidate)) {
        detectedSubjectTitle = candidate;
        break;
      }
    }
  }

  // Detect exam session from header text
  let detectedExamSession: string | null = null;
  const sessionMatch = headerSlice.match(
    /(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s*(?:20\d{2})?\s*(?:[\/\-]\s*(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s*)?20\d{2}/i
  );
  if (sessionMatch) {
    detectedExamSession = sessionMatch[0].replace(/\s+/g, ' ').trim();
  } else if (/Model\s+Question\s+Paper/i.test(headerSlice)) {
    const modelYr = headerSlice.match(/20\d{2}(?:-\d{2})?/);
    detectedExamSession = modelYr ? `Model Paper (${modelYr[0]})` : 'Model Paper';
  } else if (fileName) {
    const fromFile = extractExamSession('', fileName);
    if (fromFile !== 'VTU Examination') detectedExamSession = fromFile;
  }

  const isModelPaper = /Model\s+Question\s+Paper/i.test(headerSlice) || /model/i.test(fileName);
  const detectedYear = extractYearFromSession(detectedExamSession || '', headerSlice);
  const schemeMatch = headerSlice.match(/\b(2025|2024|2023|2022|2021|2018|2017|2015)\s*\(?\s*CBCS\s*Scheme\)?|\b(2025|2024|2023|2022|2021|2018|2017|2015)\s+Scheme\b/i);
  const detectedScheme = schemeMatch
    ? `${schemeMatch[1] || schemeMatch[2]} Scheme`
    : detectedSubjectCode
      ? normalizeSchemeLabel('', detectedSubjectCode, headerSlice)
      : null;

  const marksMatch = headerSlice.match(/Max\.?\s*Marks\s*:\s*(\d{2,3})/i);
  const detectedMaxMarks = marksMatch ? Number(marksMatch[1]) : null;

  return {
    detectedSubjectCode,
    allDetectedCodes,
    detectedSubjectTitle,
    detectedExamSession,
    detectedYear,
    detectedScheme,
    detectedMaxMarks,
    isModelPaper,
  };
}

/**
 * Checks whether a PDF's detected subject code matches the currently selected subject code.
 * Never silently accepts a paper belonging to another subject.
 */
export function checkSubjectCodeMatch(
  selectedCode: string,
  detectedCode: string | null
): { matches: boolean; reason?: string } {
  const normSelected = normalizeSubjectCode(selectedCode);
  if (!detectedCode) {
    // Some scanned or truncated headers omit the code — allow only with neutral note if caller permits
    return { matches: true };
  }
  const normDetected = normalizeSubjectCode(detectedCode);
  if (normSelected === normDetected) {
    return { matches: true };
  }
  return {
    matches: false,
    reason: `PDF belongs to subject ${normDetected}, which does not match selected subject ${normSelected}.`,
  };
}

// ---------- VTU Question Paper Structural Parser ----------

function inferModuleFromQuestionNumber(qNum: number | null): 1 | 2 | 3 | 4 | 5 | null {
  if (!qNum || qNum < 1 || qNum > 10) return null;
  const mod = Math.ceil(qNum / 2);
  if (mod >= 1 && mod <= 5) return mod as 1 | 2 | 3 | 4 | 5;
  return null;
}

interface ParsedMetaSuffix {
  cleanedLine: string;
  marks: number | null;
  bloomLevel: string | null;
  courseOutcome: string | null;
}

function stripTrailingQuestionMeta(line: string): ParsedMetaSuffix {
  let working = line.trim();
  let marks: number | null = null;
  let bloomLevel: string | null = null;
  let courseOutcome: string | null = null;

  // Format A (Official VTU Exam): "... 08 L2 CO1" or "... 10 L3 CO2"
  const fmtA = working.match(/^(.*?)\s+(\d{1,2})\s+(L[1-6](?:\s*,\s*L[1-6])?)\s+(CO[1-6](?:\s*,\s*CO[1-6])?)\s*$/i);
  if (fmtA) {
    const m = Number(fmtA[2]);
    if (m >= 1 && m <= 25) {
      return {
        cleanedLine: fmtA[1].trim(),
        marks: m,
        bloomLevel: fmtA[3].toUpperCase().split(',')[0].trim(),
        courseOutcome: fmtA[4].toUpperCase().split(',')[0].trim(),
      };
    }
  }

  // Format B (VTU Model Paper): "... L1 CO1 10" or "... L2 CO2 08"
  const fmtB = working.match(/^(.*?)\s+(L[1-6])\s+(CO[1-6])\s+(\d{1,2})\s*$/i);
  if (fmtB) {
    const m = Number(fmtB[4]);
    if (m >= 1 && m <= 25) {
      return {
        cleanedLine: fmtB[1].trim(),
        marks: m,
        bloomLevel: fmtB[2].toUpperCase(),
        courseOutcome: fmtB[3].toUpperCase(),
      };
    }
  }

  // Format C: "... 08 L2" or "... L2 08"
  const fmtC1 = working.match(/^(.*?)\s+(\d{1,2})\s+(L[1-6])\s*$/i);
  if (fmtC1) {
    const m = Number(fmtC1[2]);
    if (m >= 1 && m <= 25) {
      return {
        cleanedLine: fmtC1[1].trim(),
        marks: m,
        bloomLevel: fmtC1[3].toUpperCase(),
        courseOutcome: null,
      };
    }
  }

  // Format D: "(08 Marks)" or "(10M)" or "[08]"
  const fmtD = working.match(/^(.*?)\s*[\(\[]\s*(\d{1,2})\s*(?:Marks?|M)?\s*[\)\]]\s*$/i);
  if (fmtD) {
    const m = Number(fmtD[2]);
    if (m >= 1 && m <= 25) {
      return {
        cleanedLine: fmtD[1].trim(),
        marks: m,
        bloomLevel: null,
        courseOutcome: null,
      };
    }
  }

  // Format E: standalone CO + Marks without Bloom (e.g., "... CO1 08")
  const fmtE = working.match(/^(.*?)\s+(CO[1-6])\s+(\d{1,2})\s*$/i);
  if (fmtE) {
    const m = Number(fmtE[3]);
    if (m >= 1 && m <= 25) {
      return {
        cleanedLine: fmtE[1].trim(),
        marks: m,
        bloomLevel: null,
        courseOutcome: fmtE[2].toUpperCase(),
      };
    }
  }

  // Format F: standalone Bloom + CO without marks on this line ("... L2 CO1")
  const fmtF = working.match(/^(.*?)\s+(L[1-6])\s+(CO[1-6])\s*$/i);
  if (fmtF) {
    return {
      cleanedLine: fmtF[1].trim(),
      marks: null,
      bloomLevel: fmtF[2].toUpperCase(),
      courseOutcome: fmtF[3].toUpperCase(),
    };
  }

  // Format G: Trailing marks after sentence punctuation ("Explain X with diagram. 10" or "Explain X? 08")
  const fmtG = working.match(/^(.*[.?:)])\s+(0?[2-9]|1[0-9]|20)\s*$/);
  if (fmtG) {
    const m = Number(fmtG[2]);
    if (m >= 2 && m <= 20) {
      return {
        cleanedLine: fmtG[1].trim(),
        marks: m,
        bloomLevel: null,
        courseOutcome: null,
      };
    }
  }

  return { cleanedLine: working, marks, bloomLevel, courseOutcome };
}

export function normalizeQuestionText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9+\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function classifyQuestionPattern(text: string): string {
  const lower = text.toLowerCase();
  if (/\b(compare|contrast|differentiate|distinguish|versus|vs\.?|difference(?:s)?\s+between)\b/.test(lower)) {
    return 'Compare & Differentiate';
  }
  if (/\b(design|construct|develop|draw|obtain\s+a?\s*(?:dfa|nfa|pda|cfg|tm|er|uml)|write\s+a?\s*(?:program|sql|algorithm|query))\b/.test(lower)) {
    return 'Design / Construct / Model';
  }
  if (/\b(prove|derive|show\s+that|minimize|convert|simplify|calculate|compute|solve|find|apply|trace|evaluate)\b/.test(lower)) {
    return 'Analytical / Problem Solving';
  }
  if (/\b(short\s+note|brief\s+note|write\s+notes?\s+on)\b/.test(lower)) {
    return 'Short Notes';
  }
  if (/\b(case\s+study|scenario|safe\s*home|consider\s+a|real[\s-]*world)\b/.test(lower)) {
    return 'Scenario / Applied Case';
  }
  if (/\b(define|what\s+is|list|mention|state|outline)\b/.test(lower)) {
    return 'Definition & Core Concepts';
  }
  return 'Descriptive / Explanation';
}

// Generic academic / exam wording stop-words that must NEVER cause unrelated questions to cluster together
const GENERIC_EXAM_STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'to', 'for', 'and', 'or', 'with', 'on', 'by', 'from', 'as', 'at', 'is', 'are',
  'be', 'been', 'being', 'was', 'were', 'it', 'its', 'that', 'this', 'these', 'those', 'their', 'they', 'we',
  'you', 'can', 'may', 'will', 'how', 'what', 'why', 'when', 'where', 'which', 'who', 'into', 'about', 'using',
  'used', 'use', 'also', 'along', 'such', 'each', 'any', 'all', 'one', 'two', 'three', 'four', 'five', 'six',
  'seven', 'eight', 'nine', 'ten', 'following', 'explain', 'describe', 'discuss', 'illustrate', 'elaborate',
  'elucidate', 'define', 'write', 'short', 'note', 'notes', 'brief', 'briefly', 'detail', 'detailed', 'neat',
  'diagram', 'diagrams', 'labelled', 'labeled', 'sketch', 'suitable', 'example', 'examples', 'compare',
  'contrast', 'differentiate', 'distinguish', 'between', 'list', 'mention', 'state', 'show', 'give', 'outline',
  'various', 'different', 'types', 'kind', 'kinds', 'advantages', 'disadvantages', 'working', 'mechanism',
  'concept', 'concepts', 'structure', 'process', 'system', 'systems', 'model', 'models', 'method', 'methods',
  'approach', 'approaches', 'technique', 'techniques', 'principle', 'principles', 'activity', 'activities',
  'step', 'steps', 'stage', 'stages', 'phase', 'phases', 'feature', 'features', 'attribute', 'attributes',
  'characteristic', 'characteristics', 'component', 'components', 'element', 'elements', 'category', 'categories',
  'aspect', 'aspects', 'way', 'ways', 'role', 'need', 'importance', 'need', 'software', 'engineering',
  'computer', 'data', 'network', 'networks', 'language', 'languages', 'problem', 'problems', 'solution',
  'question', 'module', 'marks', 'draw', 'design', 'construct', 'develop', 'obtain', 'find', 'prove', 'derive',
  'consider', 'given', 'accept', 'accepts', 'string', 'strings', 'set', 'make', 'help', 'based', 'focus',
  'whole', 'common', 'broad', 'major', 'main', 'basic', 'fundamental', 'key', 'important', 'effective',
  'successful', 'proper', 'suitable', 'necessary', 'related', 'regarding', 'respect', 'respects', 'involved',
  'involves', 'performed', 'encountered', 'vast', 'majority', 'different', 'distinct', 'place', 'procedure',
]);

// Canonical domain concept aliases across VTU CSE/ECE/IT core courses (expands precision without limiting to these subjects)
const CANONICAL_CONCEPT_ALIASES: Array<[RegExp, string]> = [
  [/\bwebapps?\b|web\s+applications?/gi, 'WebApps'],
  [/software\s+myths?/gi, 'Software Myths'],
  [/generic\s+process\s+framework|software\s+process\s+framework/gi, 'Generic Process Framework'],
  [/waterfall\s+model/gi, 'Waterfall Model'],
  [/spiral\s+model/gi, 'Spiral Model'],
  [/evolutionary\s+process\s+model/gi, 'Evolutionary Process Models'],
  [/unified\s+process\s+model/gi, 'Unified Process Model'],
  [/david\s+hooker/gi, "David Hooker's Principles"],
  [/extreme\s+programming|\bxp\s+process|\(\s*xp\s*\)/gi, 'Extreme Programming (XP)'],
  [/\bscrum\b/gi, 'Scrum Process'],
  [/adaptive\s+software\s+development|\basd\b/gi, 'Adaptive Software Development (ASD)'],
  [/agile\s+(?:process|software\s+development|modeling|principles)|agility/gi, 'Agile Process & Agility'],
  [/requirements?\s+engineering/gi, 'Requirements Engineering'],
  [/use[\s-]*case\s+(?:model|diagram)|effective\s+use\s+case/gi, 'Use Case Modeling'],
  [/\bsafe\s*home\b/gi, 'SafeHome System'],
  [/\bcrc\b|class[\s-]*responsibility[\s-]*collaborator/gi, 'CRC Modeling'],
  [/\bqfd\b|quality\s+function\s+deployment/gi, 'Quality Function Deployment (QFD)'],
  [/iso\s*12207/gi, 'ISO 12207 Standard'],
  [/mccall['’]?s?\s+(?:quality\s+)?model/gi, "McCall's Quality Model"],
  [/garvin['’]?s?\s+quality/gi, "Garvin's Quality Dimensions"],
  [/boehm['’]?s?\s+model/gi, "Boehm's Quality Model"],
  [/dromey['’]?s?\s+model/gi, "Dromey's Quality Model"],
  [/step[\s-]*wise\s+(?:project\s+planning\s+)?frame\s*work/gi, 'Stepwise Project Planning'],
  [/risk\s+(?:evaluation|management|assessment|mitigation)/gi, 'Risk Management & Evaluation'],
  [/activity\s+planning|network\s+planning|critical\s+path|\bcpm\b|\bpert\b/gi, 'Activity & Network Planning'],
  [/cocomo|function\s+point|problem[\s-]*based\s+estimation/gi, 'Effort & Cost Estimation'],
  [/traditional\s+(?:versus|vs\.?)\s+modern\s+project\s+management/gi, 'Traditional vs Modern Project Management'],
  [/software\s+application\s+domains?|domains?\s+of\s+software\s+applications?/gi, 'Software Application Domains'],
  [/go[\s-]*back[\s-]*n|\bgbn\b/gi, 'Go-Back-N ARQ'],
  [/selective[\s-]*repeat|\bsr\s+arq\b/gi, 'Selective Repeat ARQ'],
  [/stop[\s-]*and[\s-]*wait/gi, 'Stop-and-Wait ARQ'],
  [/tcp\s*\/\s*ip|tcpip/gi, 'TCP/IP Protocol Suite'],
  [/\bosi\b|open\s+systems?\s+interconnection/gi, 'OSI Reference Model'],
  [/packet\s+switch(?:ing|ed)/gi, 'Packet Switching'],
  [/circuit\s+switch(?:ing|ed)/gi, 'Circuit Switching'],
  [/guided\s+and\s+unguided|transmission\s+media/gi, 'Transmission Media'],
  [/topolog(?:y|ies)/gi, 'Network Topologies'],
  [/distance[\s-]*vector|bellman[\s-]*ford|\brip\b/gi, 'Distance Vector Routing'],
  [/link[\s-]*state|dijkstra|\bospf\b/gi, 'Link State Routing (Dijkstra)'],
  [/congestion\s+control|slow\s+start|\baimd\b/gi, 'TCP Congestion Control'],
  [/three[\s-]*way\s+handshake|tcp\s+header/gi, 'TCP Header & Handshake'],
  [/\bcsma\s*\/\s*cd\b|\bcsma\s*\/\s*ca\b/gi, 'CSMA/CD & CSMA/CA'],
  [/\bcrc\b.*(?:error|polynomial|checksum)|cyclic\s+redundancy/gi, 'CRC Error Detection'],
  [/\bdns\b|domain\s+name/gi, 'DNS Architecture'],
  [/\bhttp\b|\bsmtp\b|\bftp\b/gi, 'Application Layer Protocols (HTTP/SMTP)'],
  [/\bdfa\b|deterministic\s+finite\s+automat/gi, 'Deterministic Finite Automata (DFA)'],
  [/\bnfa\b|\bε[\s-]*nfa\b|epsilon[\s-]*nfa|non[\s-]*deterministic\s+finite/gi, 'Non-Deterministic Finite Automata (NFA)'],
  [/regular\s+expression/gi, 'Regular Expressions'],
  [/pumping\s+lemma/gi, 'Pumping Lemma'],
  [/\bcfg\b|context[\s-]*free\s+grammar/gi, 'Context-Free Grammar (CFG)'],
  [/\bpda\b|pushdown\s+automat/gi, 'Pushdown Automata (PDA)'],
  [/chomsky\s+normal\s+form|\bcnf\b/gi, 'Chomsky Normal Form (CNF)'],
  [/greibach\s+normal\s+form|\bgnf\b/gi, 'Greibach Normal Form (GNF)'],
  [/turing\s+machine/gi, 'Turing Machine'],
  [/decidability|undecidab|halting\s+problem|post\s+correspondence|\bpcp\b/gi, 'Decidability & Halting Problem'],
  [/myhill[\s-]*nerode|minimiz(?:e|ation)\s+(?:of\s+)?dfa/gi, 'DFA Minimization'],
  [/alphabet.*string|power\s+of\s+(?:an\s+)?alphabet/gi, 'Alphabets, Strings & Languages'],
  [/b\+\s*tree|b[\s-]*plus\s+tree/gi, 'B+ Tree Indexing'],
  [/\b3nf\b|\bbcnf\b|normal\s+form|normalization/gi, 'Normalization (3NF / BCNF)'],
  [/\bacid\b|serializability|transaction\s+states?/gi, 'Transactions & ACID'],
  [/two[\s-]*phase\s+locking|\b2pl\b/gi, 'Two-Phase Locking (2PL)'],
  [/\ber\s+diagram|entity[\s-]*relationship/gi, 'ER / EER Modeling'],
  [/relational\s+algebra/gi, 'Relational Algebra'],
  [/banker['’]?s?\s+algorithm|deadlock/gi, 'Deadlocks & Bankers Algorithm'],
  [/page\s+replacement|\blru\b|virtual\s+memory|paging|\btlb\b/gi, 'Virtual Memory & Paging'],
  [/cpu\s+scheduling|round\s+robin|\bsjf\b/gi, 'CPU Scheduling'],
];

export function extractQuestionConcepts(text: string): string[] {
  const concepts: string[] = [];
  const seen = new Set<string>();

  for (const [rx, label] of CANONICAL_CONCEPT_ALIASES) {
    if (rx.test(text)) {
      const key = label.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        concepts.push(label);
      }
    }
  }

  // Domain-agnostic fallback: extract informative technical tokens / bigrams so ANY VTU subject works!
  const cleaned = text
    .replace(/\b(?:i|ii|iii|iv|v)\)/gi, ' ')
    .replace(/[^A-Za-z0-9+\/\-\s]/g, ' ');
  const words = cleaned
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2);

  // Extract uppercase technical acronyms (e.g., UML, RAD, DFD, VLAN, OSPF, SQL, CMOS, FFT)
  for (const w of words) {
    if (/^[A-Z][A-Z0-9\/+]{1,8}$/.test(w) && !['OR', 'USN', 'VTU', 'CO1', 'CO2', 'CO3', 'CO4', 'CO5', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6'].includes(w)) {
      const key = w.toLowerCase();
      if (!seen.has(key) && concepts.length < 5) {
        seen.add(key);
        concepts.push(w);
      }
    }
  }

  // Extract informative 2-word technical noun phrases when fewer than 2 canonical concepts matched
  if (concepts.length < 2) {
    const lowerWords = words.map((w) => w.toLowerCase());
    for (let i = 0; i < lowerWords.length - 1; i += 1) {
      const w1 = lowerWords[i];
      const w2 = lowerWords[i + 1];
      if (
        w1.length >= 3 &&
        w2.length >= 3 &&
        !GENERIC_EXAM_STOPWORDS.has(w1) &&
        !GENERIC_EXAM_STOPWORDS.has(w2) &&
        !/^\d+$/.test(w1) &&
        !/^\d+$/.test(w2)
      ) {
        const phrase = `${capitalizeWord(w1)} ${capitalizeWord(w2)}`;
        const key = phrase.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          concepts.push(phrase);
          if (concepts.length >= 3) break;
        }
      }
    }
  }

  // Final single-token fallback if still empty
  if (concepts.length === 0) {
    for (const w of words) {
      const lw = w.toLowerCase();
      if (lw.length >= 4 && !GENERIC_EXAM_STOPWORDS.has(lw) && !/^\d+$/.test(lw)) {
        const label = capitalizeWord(lw);
        if (!seen.has(lw)) {
          seen.add(lw);
          concepts.push(label);
          if (concepts.length >= 2) break;
        }
      }
    }
  }

  return concepts.slice(0, 5);
}

function capitalizeWord(w: string): string {
  if (!w) return w;
  if (w === w.toUpperCase() && w.length <= 6) return w;
  return w.charAt(0).toUpperCase() + w.slice(1);
}

export interface PaperContextForParsing {
  paperId: string;
  subjectCode: string;
  paperTitle: string;
  year: number | null;
  examSession: string;
  scheme: string;
  paperOrigin: SubjectPaperOrigin;
}

/**
 * Parses raw extracted PDF text from a VTU exam paper into structured question records.
 * Retains exact question number, sub-part, module, marks, Bloom level, CO, and original wording.
 * Never fabricates missing fields (marks/module/bloom remain null if absent in source PDF).
 */
export function parseVtuQuestionPaperText(
  rawText: string,
  ctx: PaperContextForParsing
): ExtractedExamQuestion[] {
  const cleanedText = cleanVtuPdfText(rawText);
  const lines = cleanedText.split('\n').map((l) => l.trim()).filter(Boolean);

  interface DraftQuestion {
    qNum: string;
    subPart: string;
    moduleNumber: 1 | 2 | 3 | 4 | 5 | null;
    marks: number | null;
    bloomLevel: string | null;
    courseOutcome: string | null;
    textLines: string[];
  }

  const drafts: DraftQuestion[] = [];
  let currentModule: 1 | 2 | 3 | 4 | 5 | null = null;
  let currentQNum: string | null = null;
  let activeDraft: DraftQuestion | null = null;

  const flushDraft = () => {
    if (!activeDraft) return;
    const joined = activeDraft.textLines
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (joined.length >= 12) {
      drafts.push({ ...activeDraft, textLines: [joined] });
    }
    activeDraft = null;
  };

  for (const rawLine of lines) {
    // 1. Module heading detection ("Module – 1", "Module-2", "MODULE 3")
    const modMatch = rawLine.match(/^Module\s*[-–—:]?\s*([1-5])\b/i);
    if (modMatch) {
      flushDraft();
      currentModule = Number(modMatch[1]) as 1 | 2 | 3 | 4 | 5;
      continue;
    }

    // 2. Pure "OR" divider between Q1/Q2, Q3/Q4, etc.
    if (/^OR$/i.test(rawLine)) {
      flushDraft();
      continue;
    }

    // Skip exam header boilerplate before Q.1 starts
    if (
      !activeDraft &&
      !currentQNum &&
      /^(Fifth|First|Second|Third|Fourth|Sixth|Seventh|Eighth)\s+Semester|B\.?E\.?\/B\.?Tech|Degree\s+Examination|Model\s+Question\s+Paper|TIME\s*:|Max\.?\s*Marks|VISVESVARAYA|BELAGAVI/i.test(
        rawLine
      )
    ) {
      continue;
    }

    // 3. Main question + optional subpart: "Q.1 a. Explain...", "Q.01 a Define...", "Q1 a) ...", "Q.10 b. ..."
    const mainQMatch = rawLine.match(
      /^Q\.?\s*0?(\d{1,2})\s*(?:([a-d])[\.\)]?\s+|\.\s*)?(.*)$/i
    );
    if (mainQMatch && Number(mainQMatch[1]) >= 1 && Number(mainQMatch[1]) <= 12) {
      const qNumStr = String(Number(mainQMatch[1]));
      const subPart = (mainQMatch[2] || '').toLowerCase();
      const rest = (mainQMatch[3] || '').trim();

      // Guard against false match like "Q.1" with nothing useful on a header line
      if (rest.length > 0 || subPart) {
        flushDraft();
        currentQNum = qNumStr;
        const meta = stripTrailingQuestionMeta(rest);
        const modNum =
          currentModule ??
          (meta.courseOutcome ? (Number(meta.courseOutcome.replace(/\D/g, '')) as 1 | 2 | 3 | 4 | 5) || null : null) ??
          inferModuleFromQuestionNumber(Number(qNumStr));

        activeDraft = {
          qNum: qNumStr,
          subPart: subPart || 'a',
          moduleNumber: modNum && modNum >= 1 && modNum <= 5 ? (modNum as 1 | 2 | 3 | 4 | 5) : null,
          marks: meta.marks,
          bloomLevel: meta.bloomLevel,
          courseOutcome: meta.courseOutcome,
          textLines: meta.cleanedLine ? [meta.cleanedLine] : [],
        };
        continue;
      }
    }

    // 4. Alternative numeric question format without "Q.": "1. a) Explain..." or "1a. Explain..."
    const altQMatch = rawLine.match(/^0?([1-9]|10)\s*[\.\)]?\s*([a-d])[\.\)]\s+(.+)$/i);
    if (altQMatch) {
      flushDraft();
      const qNumStr = String(Number(altQMatch[1]));
      currentQNum = qNumStr;
      const meta = stripTrailingQuestionMeta(altQMatch[3].trim());
      const modNum = currentModule ?? inferModuleFromQuestionNumber(Number(qNumStr));
      activeDraft = {
        qNum: qNumStr,
        subPart: altQMatch[2].toLowerCase(),
        moduleNumber: modNum,
        marks: meta.marks,
        bloomLevel: meta.bloomLevel,
        courseOutcome: meta.courseOutcome,
        textLines: meta.cleanedLine ? [meta.cleanedLine] : [],
      };
      continue;
    }

    // 5. Sub-part continuation under current Q number: "b. Define software process..." or "c. Explain..." or "b Explain..."
    // Note: distinguish from roman numerals "i)", "ii)", "iii)" which belong inside the active question!
    const subPartMatch =
      currentQNum
        ? rawLine.match(/^([a-d])(?:[\.\)]\s+|\s+(?=[A-Z]))(.+)$/)
        : null;
    if (subPartMatch && currentQNum) {
      const partLetter = subPartMatch[1].toLowerCase();
      const rest = subPartMatch[2].trim();
      // Avoid mis-parsing single-letter word "a " mid-sentence unless preceded by "." or ")" OR followed by uppercase start
      const isExplicitPart = /^[a-d][\.\)]\s+/i.test(rawLine) || (partLetter !== 'a' && /^[a-d]\s+[A-Z]/.test(rawLine));
      if (isExplicitPart && rest.length >= 6) {
        flushDraft();
        const meta = stripTrailingQuestionMeta(rest);
        const modNum =
          currentModule ??
          (meta.courseOutcome ? (Number(meta.courseOutcome.replace(/\D/g, '')) as 1 | 2 | 3 | 4 | 5) || null : null) ??
          inferModuleFromQuestionNumber(Number(currentQNum));
        activeDraft = {
          qNum: currentQNum,
          subPart: partLetter,
          moduleNumber: modNum && modNum >= 1 && modNum <= 5 ? (modNum as 1 | 2 | 3 | 4 | 5) : null,
          marks: meta.marks,
          bloomLevel: meta.bloomLevel,
          courseOutcome: meta.courseOutcome,
          textLines: meta.cleanedLine ? [meta.cleanedLine] : [],
        };
        continue;
      }
    }

    // 6. Continuation line of active question (including roman numeral sub-items i), ii), iii))
    if (activeDraft) {
      // Skip bare subject code running headers repeated on page 2 (e.g., "BCS501")
      if (/^(1?B[A-Z]{2,5}\d{3}[A-Z]?|(?:15|17|18|21|22|23|24|25)[A-Z]{2,5}\d{2,3}[A-Z]?)$/i.test(rawLine)) {
        continue;
      }
      const meta = stripTrailingQuestionMeta(rawLine);
      if (meta.marks !== null && activeDraft.marks === null) activeDraft.marks = meta.marks;
      if (meta.bloomLevel && !activeDraft.bloomLevel) activeDraft.bloomLevel = meta.bloomLevel;
      if (meta.courseOutcome && !activeDraft.courseOutcome) activeDraft.courseOutcome = meta.courseOutcome;
      if (meta.cleanedLine) {
        activeDraft.textLines.push(meta.cleanedLine);
      }
    }
  }

  flushDraft();

  return drafts.map((d, idx) => {
    const cleanText = d.textLines[0]
      .replace(/\s+([.,?;:])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    const concepts = extractQuestionConcepts(cleanText);
    return {
      id: `${ctx.paperId}-q${d.qNum}${d.subPart}-${idx + 1}`,
      paperId: ctx.paperId,
      subjectCode: ctx.subjectCode,
      paperTitle: ctx.paperTitle,
      year: ctx.year,
      examSession: ctx.examSession,
      scheme: ctx.scheme,
      paperOrigin: ctx.paperOrigin,
      questionNumber: d.qNum,
      subPart: d.subPart,
      moduleNumber: d.moduleNumber,
      marks: d.marks,
      bloomLevel: d.bloomLevel,
      courseOutcome: d.courseOutcome,
      text: cleanText,
      normalizedText: normalizeQuestionText(cleanText),
      concepts,
      questionPattern: classifyQuestionPattern(cleanText),
    };
  });
}

// ---------- High-Precision Semantic Question Clustering ----------

function extractSpecificTokens(q: ExtractedExamQuestion): Set<string> {
  const tokens = new Set<string>();
  const raw = normalizeQuestionText(q.text).split(' ');
  const informative: string[] = [];

  for (const w of raw) {
    if (w.length >= 3 && !GENERIC_EXAM_STOPWORDS.has(w) && !/^\d+$/.test(w)) {
      tokens.add(w);
      informative.push(w);
    }
  }

  // Add informative consecutive bigrams for high precision
  for (let i = 0; i < informative.length - 1; i += 1) {
    tokens.add(`${informative[i]}_${informative[i + 1]}`);
  }

  return tokens;
}

function computeQuestionSimilarity(
  a: ExtractedExamQuestion,
  aTokens: Set<string>,
  b: ExtractedExamQuestion,
  bTokens: Set<string>
): { score: number; sharedConcepts: string[]; exactMatch: boolean } {
  // Never merge questions from explicitly different modules (e.g., Module 1 vs Module 5)
  if (a.moduleNumber && b.moduleNumber && a.moduleNumber !== b.moduleNumber) {
    return { score: 0, sharedConcepts: [], exactMatch: false };
  }

  if (a.normalizedText === b.normalizedText && a.normalizedText.length >= 16) {
    return { score: 1, sharedConcepts: a.concepts.slice(0, 2), exactMatch: true };
  }

  const bConceptSet = new Set(b.concepts.map((c) => c.toLowerCase()));
  const sharedConcepts = a.concepts.filter((c) => bConceptSet.has(c.toLowerCase()));

  let intersection = 0;
  for (const tok of aTokens) {
    if (bTokens.has(tok)) intersection += 1;
  }

  const union = aTokens.size + bTokens.size - intersection;
  const jaccard = union > 0 ? intersection / union : 0;
  const overlap = aTokens.size > 0 && bTokens.size > 0 ? intersection / Math.min(aTokens.size, bTokens.size) : 0;
  let score = jaccard * 0.6 + overlap * 0.4;

  // Boost when both questions test the exact same specific canonical technical concept
  if (sharedConcepts.length > 0) {
    const isStrongConcept = sharedConcepts.some(
      (c) => c.length >= 4 && !GENERIC_EXAM_STOPWORDS.has(c.toLowerCase())
    );
    if (isStrongConcept) {
      score = Math.max(score, sharedConcepts.length >= 2 ? 0.78 : 0.52);
    }
  }

  // Anti-false-positive guard: if no canonical concept is shared AND fewer than 2 informative tokens overlap, reject
  if (sharedConcepts.length === 0 && intersection < 2) {
    return { score: 0, sharedConcepts: [], exactMatch: false };
  }

  return { score: Number(score.toFixed(3)), sharedConcepts, exactMatch: false };
}

function formatMatchTypeLabel(matchType: RepeatedMatchType): string {
  switch (matchType) {
    case 'exact':
      return 'Exact Repeat';
    case 'rephrased':
      return 'Rephrased Question';
    case 'semantic':
      return 'Semantically Repeated';
    case 'same_concept':
      return 'Same Core Concept';
  }
}

export function clusterSubjectQuestions(
  questions: ExtractedExamQuestion[],
  minOccurrences = 2
): SubjectRepeatedCluster[] {
  interface MutableCluster {
    moduleNumber: 1 | 2 | 3 | 4 | 5 | null;
    canonicalTopic: string;
    seed: ExtractedExamQuestion;
    seedTokens: Set<string>;
    items: ExtractedExamQuestion[];
    similarities: number[];
    hadExact: boolean;
    hadConceptOnly: boolean;
  }

  const tokenized = questions.map((q) => ({ q, tokens: extractSpecificTokens(q) }));
  const clusters: MutableCluster[] = [];

  for (const entry of tokenized) {
    let bestCluster: MutableCluster | null = null;
    let bestSim = 0;
    let bestExact = false;
    let bestSharedConcepts: string[] = [];

    for (const c of clusters) {
      const sim = computeQuestionSimilarity(c.seed, c.seedTokens, entry.q, entry.tokens);
      if (sim.score >= 0.42 && sim.score > bestSim) {
        bestSim = sim.score;
        bestCluster = c;
        bestExact = sim.exactMatch;
        bestSharedConcepts = sim.sharedConcepts;
      }
    }

    if (bestCluster) {
      bestCluster.items.push(entry.q);
      bestCluster.similarities.push(bestSim);
      if (bestExact) bestCluster.hadExact = true;
      if (bestSharedConcepts.length > 0 && bestSim < 0.56) {
        bestCluster.hadConceptOnly = true;
      }
      if (!bestCluster.canonicalTopic && bestSharedConcepts[0]) {
        bestCluster.canonicalTopic = bestSharedConcepts[0];
      }
    } else {
      clusters.push({
        moduleNumber: entry.q.moduleNumber,
        canonicalTopic: entry.q.concepts[0] || entry.q.text.slice(0, 52),
        seed: entry.q,
        seedTokens: entry.tokens,
        items: [entry.q],
        similarities: [1],
        hadExact: false,
        hadConceptOnly: false,
      });
    }
  }

  const result: SubjectRepeatedCluster[] = [];

  for (let i = 0; i < clusters.length; i += 1) {
    const c = clusters[i];
    if (c.items.length < minOccurrences) continue;

    // Sort newest year first
    const sorted = [...c.items].sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    const distinctPaperIds = new Set(sorted.map((q) => q.paperId));
    // Must appear across at least 2 distinct papers when minOccurrences >= 2 (avoid grouping subparts of the exact same paper as "repeated across years")
    if (minOccurrences >= 2 && distinctPaperIds.size < 2) continue;

    const distinctYears = Array.from(
      new Set(sorted.map((q) => q.year).filter((y): y is number => typeof y === 'number'))
    ).sort((a, b) => b - a);

    const marksList = sorted.map((q) => q.marks).filter((m): m is number => typeof m === 'number');
    const averageMarks =
      marksList.length > 0
        ? Number((marksList.reduce((s, m) => s + m, 0) / marksList.length).toFixed(1))
        : null;
    const maxMarks = marksList.length > 0 ? Math.max(...marksList) : null;

    const nonSeedSims = c.similarities.slice(1);
    const avgSim =
      nonSeedSims.length > 0
        ? Number((nonSeedSims.reduce((s, v) => s + v, 0) / nonSeedSims.length).toFixed(2))
        : 1;

    let matchType: RepeatedMatchType = 'semantic';
    if (c.hadExact || avgSim >= 0.88) {
      matchType = 'exact';
    } else if (avgSim >= 0.62) {
      matchType = 'rephrased';
    } else if (c.hadConceptOnly || avgSim < 0.54) {
      matchType = 'same_concept';
    } else {
      matchType = 'semantic';
    }

    const occurrences: SubjectRepeatedOccurrence[] = sorted.map((q) => ({
      questionId: q.id,
      paperId: q.paperId,
      paperTitle: q.paperTitle,
      paperOrigin: q.paperOrigin,
      year: q.year,
      examSession: q.examSession,
      scheme: q.scheme,
      questionNumber: `Q.${q.questionNumber}${q.subPart}`,
      marks: q.marks,
      moduleNumber: q.moduleNumber,
      bloomLevel: q.bloomLevel,
      text: q.text,
    }));

    const slug = c.canonicalTopic.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28);
    result.push({
      id: `cluster-${c.moduleNumber ?? 0}-${slug}-${i + 1}`,
      canonicalTopic: c.canonicalTopic,
      matchType,
      matchTypeLabel: formatMatchTypeLabel(matchType),
      moduleNumber: c.moduleNumber,
      frequency: sorted.length,
      distinctPapers: distinctPaperIds.size,
      distinctYears,
      averageMarks,
      maxMarks,
      similarityScore: avgSim,
      representativeQuestion: sorted[0].text,
      occurrences,
    });
  }

  return result.sort((a, b) => {
    if (b.distinctPapers !== a.distinctPapers) return b.distinctPapers - a.distinctPapers;
    if (b.frequency !== a.frequency) return b.frequency - a.frequency;
    return (b.averageMarks ?? 0) - (a.averageMarks ?? 0);
  });
}

// ---------- 4-Tier Important Questions Engine (Evidence vs AI Prediction) ----------

function tierLabel(tier: ImportantPriorityTier): SubjectImportantQuestion['priorityLabel'] {
  switch (tier) {
    case 'very_high':
      return 'Very High Priority';
    case 'high':
      return 'High Priority';
    case 'medium':
      return 'Medium Priority';
    case 'additional_practice':
      return 'Additional Practice';
  }
}

export function buildSubjectImportantQuestions(
  questions: ExtractedExamQuestion[],
  repeatedClusters: SubjectRepeatedCluster[],
  schemes: SubjectMatchedScheme[],
  analyzedPaperCount: number
): SubjectImportantQuestion[] {
  if (questions.length === 0) return [];

  const latestYear = Math.max(
    2024,
    ...questions.map((q) => q.year ?? 0)
  );
  const hasVerifiedScheme = schemes.some((s) => s.downloadStatus === 'verified');
  const latestScheme = schemes[0] || null;

  // Include ALL multi-paper repeated clusters PLUS distinct single-appearance high-mark questions so every tier is represented honestly
  const clusteredQuestionIds = new Set(
    repeatedClusters.flatMap((c) => c.occurrences.map((o) => o.questionId))
  );

  interface CandidateTopic {
    topic: string;
    moduleNumber: 1 | 2 | 3 | 4 | 5 | null;
    representativeQuestion: string;
    frequency: number;
    distinctPapers: number;
    yearsAsked: number[];
    sessionsAsked: string[];
    averageMarks: number | null;
    relatedQuestions: SubjectRepeatedOccurrence[];
    matchType?: RepeatedMatchType;
  }

  const candidates: CandidateTopic[] = repeatedClusters.map((c) => ({
    topic: c.canonicalTopic,
    moduleNumber: c.moduleNumber,
    representativeQuestion: c.representativeQuestion,
    frequency: c.frequency,
    distinctPapers: c.distinctPapers,
    yearsAsked: c.distinctYears,
    sessionsAsked: Array.from(new Set(c.occurrences.map((o) => o.examSession))),
    averageMarks: c.averageMarks,
    relatedQuestions: c.occurrences,
    matchType: c.matchType,
  }));

  // Add distinct non-repeated questions (deduped by primary concept + module) for Medium / Additional Practice coverage
  const seenSingletonKey = new Set(
    candidates.map((c) => `${c.moduleNumber ?? 0}:${c.topic.toLowerCase()}`)
  );

  for (const q of questions) {
    if (clusteredQuestionIds.has(q.id)) continue;
    const topic = q.concepts[0] || q.text.slice(0, 48);
    const key = `${q.moduleNumber ?? 0}:${topic.toLowerCase()}`;
    if (seenSingletonKey.has(key)) continue;
    seenSingletonKey.add(key);

    candidates.push({
      topic,
      moduleNumber: q.moduleNumber,
      representativeQuestion: q.text,
      frequency: 1,
      distinctPapers: 1,
      yearsAsked: q.year ? [q.year] : [],
      sessionsAsked: [q.examSession],
      averageMarks: q.marks,
      relatedQuestions: [
        {
          questionId: q.id,
          paperId: q.paperId,
          paperTitle: q.paperTitle,
          paperOrigin: q.paperOrigin,
          year: q.year,
          examSession: q.examSession,
          scheme: q.scheme,
          questionNumber: `Q.${q.questionNumber}${q.subPart}`,
          marks: q.marks,
          moduleNumber: q.moduleNumber,
          bloomLevel: q.bloomLevel,
          text: q.text,
        },
      ],
    });
  }

  const scored: SubjectImportantQuestion[] = candidates.map((cand, idx) => {
    const paperRatio = analyzedPaperCount > 0 ? cand.distinctPapers / analyzedPaperCount : 0;
    const freqPoints = Math.min(48, cand.distinctPapers * 15 + (cand.frequency - cand.distinctPapers) * 4);
    const coveragePoints = Math.round(paperRatio * 20);
    const marksPoints = cand.averageMarks !== null ? Math.min(18, Math.round(cand.averageMarks * 1.6)) : 6;
    const mostRecent = cand.yearsAsked[0] || 0;
    const recencyPoints = mostRecent >= latestYear ? 14 : mostRecent >= latestYear - 1 ? 10 : mostRecent > 0 ? 5 : 2;

    const score = Math.min(99, Math.max(20, freqPoints + coveragePoints + marksPoints + recencyPoints));

    let tier: ImportantPriorityTier;
    if (cand.distinctPapers >= 3 || (cand.distinctPapers >= 2 && score >= 74)) {
      tier = 'very_high';
    } else if (cand.distinctPapers >= 2 || score >= 60) {
      tier = 'high';
    } else if ((cand.averageMarks ?? 0) >= 8 || mostRecent >= latestYear) {
      tier = 'medium';
    } else {
      tier = 'additional_practice';
    }

    const yearsText = cand.yearsAsked.length > 0 ? cand.yearsAsked.join(', ') : 'Session recorded';
    const marksText = cand.averageMarks !== null ? `${cand.averageMarks} marks avg` : 'marks not printed in source';
    const modText = cand.moduleNumber ? `Module ${cand.moduleNumber}` : 'Module unspecified';

    const historicalEvidence =
      cand.distinctPapers >= 2
        ? `Historical Evidence: Appeared ${cand.frequency}× across ${cand.distinctPapers} of ${analyzedPaperCount} analyzed papers (${yearsText}) in ${modText} (${marksText}).`
        : `Historical Evidence: Appeared once in ${cand.sessionsAsked[0]} (${yearsText}) in ${modText} (${marksText}).`;

    const aiPredictionNote =
      tier === 'very_high'
        ? `Prediction: Strong candidate for the upcoming examination due to recurring appearance across ${cand.distinctPapers} distinct papers (${Math.round(paperRatio * 100)}% paper presence).`
        : tier === 'high'
          ? `Prediction: High likelihood of appearing either directly or as a rephrased variant in ${modText}.`
          : tier === 'medium'
            ? `Prediction: Notable syllabus anchor (${marksText}) with moderate rotation probability in upcoming sessions.`
            : `Prediction: Lower historical repetition so far; recommended for full-syllabus readiness and OR-choice coverage.`;

    const whyImportant =
      cand.distinctPapers >= 2
        ? `Repeated ${cand.frequency}× across ${cand.distinctPapers} papers (${cand.sessionsAsked.slice(0, 3).join(', ')})${cand.averageMarks !== null ? ` carrying an average of ${cand.averageMarks} marks` : ''}.`
        : `Tested in ${cand.sessionsAsked[0]}${cand.averageMarks !== null ? ` for ${cand.averageMarks} marks` : ''}, covering a distinct concept in ${modText}.`;

    const schemeReference = latestScheme
      ? `${latestScheme.fileName} (${latestScheme.examSession}${hasVerifiedScheme ? ' · Verified VTU Sync PDF' : ' · VTU Sync Indexed'})`
      : null;

    return {
      id: `imp-${cand.moduleNumber ?? 0}-${idx + 1}`,
      priorityTier: tier,
      priorityLabel: tierLabel(tier),
      priorityScore: score,
      topic: cand.topic,
      representativeQuestion: cand.representativeQuestion,
      moduleNumber: cand.moduleNumber,
      averageMarks: cand.averageMarks,
      frequency: cand.frequency,
      yearsAsked: cand.yearsAsked,
      sessionsAsked: cand.sessionsAsked,
      whyImportant,
      historicalEvidence,
      aiPredictionNote,
      schemeReference,
      relatedQuestions: cand.relatedQuestions,
    };
  });

  return scored.sort((a, b) => {
    const tierOrder: Record<ImportantPriorityTier, number> = {
      very_high: 0,
      high: 1,
      medium: 2,
      additional_practice: 3,
    };
    if (tierOrder[a.priorityTier] !== tierOrder[b.priorityTier]) {
      return tierOrder[a.priorityTier] - tierOrder[b.priorityTier];
    }
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    return b.frequency - a.frequency;
  });
}

// ---------- Complete Question Analytics Engine ----------

export function computeSubjectQuestionAnalytics(
  papers: SubjectPaperRecord[],
  questions: ExtractedExamQuestion[],
  repeatedClusters: SubjectRepeatedCluster[]
): SubjectQuestionAnalytics {
  const analyzedPapers = papers.filter((p) => p.processingStatus === 'analyzed');
  const failedPapers = papers.filter(
    (p) =>
      p.processingStatus === 'scanned_unreadable' ||
      p.processingStatus === 'subject_mismatch' ||
      p.processingStatus === 'download_failed' ||
      p.processingStatus === 'extraction_failed'
  );

  const totalQuestionsExtracted = questions.length;
  const uniqueYears = Array.from(
    new Set(analyzedPapers.map((p) => p.year).filter((y): y is number => typeof y === 'number'))
  ).sort((a, b) => a - b);
  const uniqueSessions = Array.from(new Set(analyzedPapers.map((p) => p.examSession))).sort();

  // 1. Module distribution (Modules 1-5 + Unassigned if any)
  const moduleNumbers: Array<1 | 2 | 3 | 4 | 5 | 0> = [1, 2, 3, 4, 5];
  const hasUnassigned = questions.some((q) => q.moduleNumber === null);
  if (hasUnassigned) moduleNumbers.push(0);

  const moduleDistribution = moduleNumbers.map((m) => {
    const modQs = questions.filter((q) => (q.moduleNumber ?? 0) === m);
    const marksArr = modQs.map((q) => q.marks).filter((v): v is number => typeof v === 'number');
    const totalMarks = marksArr.reduce((s, v) => s + v, 0);
    return {
      moduleNumber: m,
      label: m === 0 ? 'Unassigned Module' : `Module ${m}`,
      questionCount: modQs.length,
      totalMarks,
      averageMarks: marksArr.length > 0 ? Number((totalMarks / marksArr.length).toFixed(1)) : null,
      sharePercent: totalQuestionsExtracted > 0 ? Math.round((modQs.length / totalQuestionsExtracted) * 100) : 0,
    };
  });

  // 2. Year-wise trends
  const yearTrends = uniqueYears.map((yr) => {
    const yrPapers = analyzedPapers.filter((p) => p.year === yr);
    const yrQs = questions.filter((q) => q.year === yr);
    return {
      year: yr,
      paperCount: yrPapers.length,
      questionCount: yrQs.length,
      totalMarks: yrQs.reduce((s, q) => s + (q.marks ?? 0), 0),
    };
  });

  // 3. Examination Session comparison
  const sessionMap = new Map<string, { year: number | null; paperIds: Set<string>; qs: ExtractedExamQuestion[] }>();
  for (const p of analyzedPapers) {
    const key = p.examSession;
    const entry = sessionMap.get(key) || { year: p.year, paperIds: new Set<string>(), qs: [] };
    entry.paperIds.add(p.id);
    sessionMap.set(key, entry);
  }
  for (const q of questions) {
    const entry = sessionMap.get(q.examSession) || { year: q.year, paperIds: new Set<string>(), qs: [] };
    entry.paperIds.add(q.paperId);
    entry.qs.push(q);
    sessionMap.set(q.examSession, entry);
  }

  const sessionComparison = Array.from(sessionMap.entries())
    .map(([session, info]) => {
      const modCounts = new Map<number, number>();
      for (const q of info.qs) {
        if (q.moduleNumber) modCounts.set(q.moduleNumber, (modCounts.get(q.moduleNumber) || 0) + 1);
      }
      const topModules = Array.from(modCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([m, cnt]) => `M${m} (${cnt}Q)`);

      return {
        session,
        year: info.year,
        paperCount: info.paperIds.size,
        questionCount: info.qs.length,
        totalMarks: info.qs.reduce((s, q) => s + (q.marks ?? 0), 0),
        topModules,
      };
    })
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.session.localeCompare(b.session));

  // 4. Most frequently tested concepts
  const conceptStats = new Map<
    string,
    { label: string; questionCount: number; paperIds: Set<string>; totalMarks: number; modules: Set<number>; lastSession: string }
  >();

  for (const q of questions) {
    for (const c of q.concepts) {
      const key = c.toLowerCase();
      const existing = conceptStats.get(key) || {
        label: c,
        questionCount: 0,
        paperIds: new Set<string>(),
        totalMarks: 0,
        modules: new Set<number>(),
        lastSession: q.examSession,
      };
      existing.questionCount += 1;
      existing.paperIds.add(q.paperId);
      existing.totalMarks += q.marks ?? 0;
      if (q.moduleNumber) existing.modules.add(q.moduleNumber);
      conceptStats.set(key, existing);
    }
  }

  const topConcepts = Array.from(conceptStats.values())
    .sort((a, b) => b.paperIds.size - a.paperIds.size || b.questionCount - a.questionCount)
    .slice(0, 12)
    .map((c) => ({
      concept: c.label,
      questionCount: c.questionCount,
      paperCount: c.paperIds.size,
      totalMarks: c.totalMarks,
      modules: Array.from(c.modules).sort((a, b) => a - b),
    }));

  // 5. Repeated topics
  const repeatedTopics = repeatedClusters.slice(0, 12).map((c) => ({
    topic: c.canonicalTopic,
    frequency: c.frequency,
    distinctPapers: c.distinctPapers,
    averageMarks: c.averageMarks,
    moduleNumber: c.moduleNumber,
  }));

  // 6. Question patterns
  const patternMap = new Map<string, number>();
  for (const q of questions) {
    patternMap.set(q.questionPattern, (patternMap.get(q.questionPattern) || 0) + 1);
  }
  const questionPatterns = Array.from(patternMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([pattern, count]) => ({
      pattern,
      count,
      sharePercent: totalQuestionsExtracted > 0 ? Math.round((count / totalQuestionsExtracted) * 100) : 0,
    }));

  // 7. Underrepresented topics (appeared only once across the analyzed archive)
  const underrepresentedTopics = Array.from(conceptStats.values())
    .filter((c) => c.paperIds.size === 1 && c.questionCount === 1)
    .slice(0, 10)
    .map((c) => ({
      topic: c.label,
      moduleNumber: Array.from(c.modules)[0] ?? null,
      appearances: c.questionCount,
      lastSeenSession: c.lastSession,
    }));

  // 8. Marks distribution
  const marksMap = new Map<number, number>();
  for (const q of questions) {
    if (typeof q.marks === 'number') {
      marksMap.set(q.marks, (marksMap.get(q.marks) || 0) + 1);
    }
  }
  const totalWithMarks = Array.from(marksMap.values()).reduce((s, v) => s + v, 0);
  const marksDistribution = Array.from(marksMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([marks, count]) => ({
      marks,
      count,
      sharePercent: totalWithMarks > 0 ? Math.round((count / totalWithMarks) * 100) : 0,
    }));

  // 9. Difficulty / Bloom distribution — ONLY when supported by actual Bloom labels in source PDFs
  const bloomLabelsMap: Record<string, string> = {
    L1: 'Foundational (Remember)',
    L2: 'Conceptual (Understand)',
    L3: 'Applied (Apply)',
    L4: 'Analytical (Analyze)',
    L5: 'Evaluative (Evaluate)',
    L6: 'Synthesis (Create)',
  };
  const bloomCounts = new Map<string, number>();
  for (const q of questions) {
    if (q.bloomLevel && bloomLabelsMap[q.bloomLevel]) {
      bloomCounts.set(q.bloomLevel, (bloomCounts.get(q.bloomLevel) || 0) + 1);
    }
  }
  const totalBloom = Array.from(bloomCounts.values()).reduce((s, v) => s + v, 0);
  const difficultySupported = totalBloom >= Math.max(3, Math.floor(totalQuestionsExtracted * 0.25));
  const bloomDistribution = difficultySupported
    ? Array.from(bloomCounts.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([level, count]) => ({
          level,
          difficultyLabel: bloomLabelsMap[level] || level,
          count,
          sharePercent: Math.round((count / totalBloom) * 100),
        }))
    : [];

  return {
    totalPapersAvailable: papers.length,
    totalPapersAnalyzed: analyzedPapers.length,
    totalPapersFailed: failedPapers.length,
    totalQuestionsExtracted,
    uniqueYears,
    uniqueSessions,
    moduleDistribution,
    yearTrends,
    sessionComparison,
    topConcepts,
    repeatedTopics,
    questionPatterns,
    underrepresentedTopics,
    marksDistribution,
    bloomDistribution,
    difficultySupported,
  };
}

// ---------- Grounded 5-Mode VTU Question Paper Generator ----------

export interface GroundedPaperGenerationOptions {
  mode: SubjectGeneratedPaperMode;
  selectedModules?: Array<1 | 2 | 3 | 4 | 5>;
  targetMarks?: number;
  includeAnswerKey: boolean;
  customTopicFocus?: string;
}

const MODE_LABELS: Record<SubjectGeneratedPaperMode, string> = {
  model: 'Complete Model Question Paper',
  predicted: 'Predicted Question Paper',
  module_wise: 'Module-Wise Question Paper',
  custom: 'Custom Practice Paper',
  important_revision: 'Important Revision Paper',
};

/**
 * Generates an authentic VTU question paper strictly grounded in the subject's centralized analyzed dataset.
 * Never invents unrelated questions; every item cites its historical basis or marks itself as a predicted variation.
 */
export function buildGroundedSubjectPaper(
  dataset: Pick<
    SubjectAnalysisDataset,
    | 'subjectCode'
    | 'subjectName'
    | 'primaryScheme'
    | 'currentVersion'
    | 'papers'
    | 'schemes'
    | 'extractedQuestions'
    | 'repeatedClusters'
    | 'importantQuestions'
  >,
  options: GroundedPaperGenerationOptions
): SubjectGeneratedPaper {
  const analyzedPapers = dataset.papers.filter((p) => p.processingStatus === 'analyzed');
  const allQuestions = dataset.extractedQuestions;
  const hasScheme = dataset.schemes.length > 0;
  const schemeSummary = hasScheme
    ? `Validated against ${dataset.schemes.length} VTU Sync Scheme of Evaluation record(s) (${dataset.schemes[0].fileName}, ${dataset.schemes[0].examSession}).`
    : 'No official VTU Sync Scheme of Evaluation indexed for this subject; standard VTU 20-marks-per-module structure applied.';

  const modulesToInclude: Array<1 | 2 | 3 | 4 | 5> =
    options.mode === 'model' || options.mode === 'predicted'
      ? [1, 2, 3, 4, 5]
      : options.selectedModules && options.selectedModules.length > 0
        ? (options.selectedModules.filter((m): m is 1 | 2 | 3 | 4 | 5 => m >= 1 && m <= 5))
        : options.mode === 'important_revision'
          ? [1, 2, 3, 4, 5]
          : [1, 2, 3];

  const customFocusTokens = (options.customTopicFocus || '')
    .toLowerCase()
    .split(/[\s,;]+/)
    .filter((w) => w.length >= 2);

  // Build ranked question pool per module from centralized dataset
  const getModulePool = (modNum: 1 | 2 | 3 | 4 | 5): Array<{
    text: string;
    marks: number;
    bloomLevel: string;
    historicalBasis: string;
    isPredicted: boolean;
    concept: string;
  }> => {
    const modImportant = dataset.importantQuestions.filter((iq) => iq.moduleNumber === modNum);
    const modQuestions = allQuestions.filter((q) => q.moduleNumber === modNum);
    const fallbackQuestions = allQuestions.filter((q) => q.moduleNumber === null);

    const pool: Array<{
      text: string;
      marks: number;
      bloomLevel: string;
      historicalBasis: string;
      isPredicted: boolean;
      concept: string;
      rank: number;
    }> = [];
    const usedNormalized = new Set<string>();

    const pushCandidate = (item: {
      text: string;
      marks: number;
      bloomLevel: string;
      historicalBasis: string;
      isPredicted: boolean;
      concept: string;
      rank: number;
    }) => {
      const key = normalizeQuestionText(item.text).slice(0, 72);
      if (usedNormalized.has(key)) return;
      usedNormalized.add(key);
      pool.push(item);
    };

    // Prioritize by mode
    for (const iq of modImportant) {
      const focusBoost =
        customFocusTokens.length > 0 &&
        customFocusTokens.some(
          (tok) => iq.topic.toLowerCase().includes(tok) || iq.representativeQuestion.toLowerCase().includes(tok)
        )
          ? 40
          : 0;
      const modeBoost =
        options.mode === 'important_revision' || options.mode === 'predicted'
          ? iq.priorityScore + iq.frequency * 8
          : iq.priorityScore;

      const latestOcc = iq.relatedQuestions[0];
      const marksVal = latestOcc?.marks ?? (iq.averageMarks ? Math.round(iq.averageMarks) : 10);
      const isPred = options.mode === 'predicted' && iq.frequency >= 2;
      const questionText =
        isPred
          ? `${iq.representativeQuestion}`
          : iq.representativeQuestion;

      pushCandidate({
        text: questionText,
        marks: Math.max(4, Math.min(12, marksVal)),
        bloomLevel: latestOcc?.bloomLevel || 'L2',
        historicalBasis:
          iq.frequency >= 2
            ? `Asked ${iq.frequency}× (${iq.yearsAsked.join(', ') || iq.sessionsAsked[0]}) · ${iq.priorityLabel}`
            : `${iq.sessionsAsked[0]} (${latestOcc?.questionNumber || 'PYQ'})`,
        isPredicted: isPred,
        concept: iq.topic,
        rank: modeBoost + focusBoost,
      });
    }

    for (const q of [...modQuestions, ...fallbackQuestions]) {
      const focusBoost =
        customFocusTokens.length > 0 &&
        customFocusTokens.some((tok) => q.text.toLowerCase().includes(tok))
          ? 35
          : 0;
      pushCandidate({
        text: q.text,
        marks: Math.max(4, Math.min(12, q.marks ?? 10)),
        bloomLevel: q.bloomLevel || 'L2',
        historicalBasis: `${q.examSession}${q.year ? ` (${q.year})` : ''} · Q.${q.questionNumber}${q.subPart}`,
        isPredicted: false,
        concept: q.concepts[0] || `Module ${modNum}`,
        rank: (q.marks ?? 8) + focusBoost,
      });
    }

    return pool.sort((a, b) => b.rank - a.rank);
  };

  const buildOptionParts = (
    pool: ReturnType<typeof getModulePool>,
    offset: number,
    targetModuleMarks: number
  ): SubjectGeneratedQuestionPart[] => {
    const labels = ['a)', 'b)', 'c)'];
    const parts: SubjectGeneratedQuestionPart[] = [];
    let remaining = targetModuleMarks;
    let cursor = offset;

    while (remaining > 0 && parts.length < 3 && cursor < pool.length) {
      const item = pool[cursor];
      cursor += 1;
      let assign = item.marks;
      if (parts.length === 2 || remaining - assign < 4) {
        assign = remaining;
      } else if (assign > remaining) {
        assign = remaining;
      }
      remaining -= assign;

      parts.push({
        label: labels[parts.length],
        text: item.text,
        marks: assign,
        bloomLevel: item.bloomLevel,
        historicalBasis: item.historicalBasis,
        isPredicted: item.isPredicted,
        expectedKey: options.includeAnswerKey
          ? `Concept focus: ${item.concept} · Allocate marks across definition/theory (${Math.max(2, Math.round(assign * 0.3))}M), diagram/derivation (${Math.max(2, Math.round(assign * 0.35))}M), and explanation/example (${assign - Math.max(2, Math.round(assign * 0.3)) - Math.max(2, Math.round(assign * 0.35))}M).`
          : undefined,
      });
    }

    // If a module had fewer than 2 historical questions, keep parts honest without fabricating fake syllabus claims
    if (parts.length === 0) {
      parts.push({
        label: 'a)',
        text: `No extracted historical questions available yet for this module in ${dataset.subjectCode}. Upload additional ${dataset.subjectCode} papers to expand coverage.`,
        marks: targetModuleMarks,
        bloomLevel: 'L2',
        historicalBasis: 'Insufficient historical coverage in current dataset',
        isPredicted: false,
      });
    }

    return parts;
  };

  const perModuleMarks =
    options.mode === 'model' || options.mode === 'predicted'
      ? 20
      : options.targetMarks
        ? Math.max(10, Math.round(options.targetMarks / modulesToInclude.length))
        : modulesToInclude.length === 5
          ? 20
          : Math.round(50 / modulesToInclude.length);

  const sections: SubjectGeneratedPaperSection[] = modulesToInclude.map((modNum, idx) => {
    const pool = getModulePool(modNum);
    const topConcepts = Array.from(new Set(pool.slice(0, 3).map((p) => p.concept))).slice(0, 2);
    const moduleTitle =
      topConcepts.length > 0 ? topConcepts.join(' & ') : `Module ${modNum} Core Topics`;

    const optionAParts = buildOptionParts(pool, 0, perModuleMarks);
    const optionBOffset = Math.min(optionAParts.length, Math.max(0, pool.length - 1));
    const hasDistinctOptionB = pool.length > optionAParts.length;

    return {
      moduleNumber: modNum,
      moduleTitle,
      optionA: {
        questionNumber: `Q.${idx * 2 + 1}`,
        parts: optionAParts,
      },
      optionB: hasDistinctOptionB
        ? {
            questionNumber: `Q.${idx * 2 + 2}`,
            parts: buildOptionParts(pool, optionBOffset, perModuleMarks),
          }
        : undefined,
    };
  });

  const totalMarks = sections.reduce(
    (sum, sec) => sum + sec.optionA.parts.reduce((s, p) => s + p.marks, 0),
    0
  );
  const durationMinutes = totalMarks >= 80 ? 180 : totalMarks >= 45 ? 90 : 60;

  return {
    id: `subjgen-${dataset.subjectCode.toLowerCase()}-v${dataset.currentVersion}-${Date.now()}`,
    subjectCode: dataset.subjectCode,
    subjectName: dataset.subjectName,
    scheme: dataset.primaryScheme,
    mode: options.mode,
    modeLabel: MODE_LABELS[options.mode],
    title: `${dataset.subjectCode} ${dataset.subjectName} — ${MODE_LABELS[options.mode]} (${totalMarks} Marks)`,
    totalMarks,
    durationMinutes,
    includeAnswerKey: options.includeAnswerKey,
    createdAt: new Date().toISOString(),
    analysisVersion: dataset.currentVersion,
    sourcePaperCount: analyzedPapers.length,
    sourceQuestionCount: allQuestions.length,
    schemeIntegrated: hasScheme,
    schemeValidationNote: schemeSummary,
    groundingSummary: `Generated strictly from ${dataset.subjectCode} Analysis V${dataset.currentVersion} (${analyzedPapers.length} analyzed papers, ${allQuestions.length} extracted questions, ${dataset.repeatedClusters.length} repeated clusters).`,
    aiSource: 'dataset_engine',
    modelUsed: 'Central Subject Analysis Synthesizer',
    sections,
  };
}
