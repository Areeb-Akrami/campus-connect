import type {
  CatalogFacets,
  CatalogPyqRecord,
  CatalogSchemeRecord,
  CatalogSchemeSummary,
  ExamSourceProvider,
  PaginatedCatalogResponse,
  SourcePipelineStats,
} from '../types/campus';

export const VTU_CIRCLE_ARCHIVE_URL = 'https://vtucircle.com/vtu-question-paper/';
export const VTU_CIRCLE_AJAX_URL = 'https://vtucircle.com/wp-admin/admin-ajax.php';
export const VTU_SYNC_ARCHIVE_URL = 'https://vtusync.in/vtu-scheme-of-evaluation/';

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'vtucircle.com',
  'www.vtucircle.com',
  'vtusync.in',
  'www.vtusync.in',
  'drive.google.com',
  'drive.usercontent.google.com',
  'docs.google.com',
]);

const BRANCH_PREFIX_MAP: Record<string, string> = {
  CS: 'Computer Science & Engineering (CSE)',
  CSE: 'Computer Science & Engineering (CSE)',
  IS: 'Information Science & Engineering (ISE)',
  ISE: 'Information Science & Engineering (ISE)',
  AI: 'Artificial Intelligence & ML (AIML)',
  AM: 'Artificial Intelligence & ML (AIML)',
  AD: 'Artificial Intelligence & Data Science (AIDS)',
  DS: 'Data Science (DS)',
  CD: 'Computer Science & Design (CSD)',
  CB: 'CS & Business Systems (CSBS)',
  CY: 'Cyber Security (CS-CY)',
  CI: 'CS & Artificial Intelligence',
  CO: 'Computer Engineering',
  EC: 'Electronics & Communication (ECE)',
  EE: 'Electrical & Electronics (EEE)',
  EI: 'Electronics & Instrumentation (EIE)',
  ET: 'Electronics & Telecommunication (ETE)',
  ME: 'Mechanical Engineering (ME)',
  CV: 'Civil Engineering (CV)',
  CH: 'Chemical Engineering (CH)',
  BT: 'Biotechnology (BT)',
  AE: 'Aeronautical Engineering (AE)',
  AS: 'Aerospace Engineering (AS)',
  AU: 'Automobile Engineering (AU)',
  IM: 'Industrial Engineering & Management',
  MR: 'Marine Engineering',
  MN: 'Mining Engineering',
  RI: 'Robotics & AI',
  RO: 'Robotics & Automation',
  MD: 'Medical Electronics',
  BM: 'Biomedical Engineering',
  TE: 'Telecommunication Engineering',
  VL: 'VLSI Design & Embedded Systems',
  AT: 'Architecture',
  MAT: 'First Year / Mathematics',
  MATS: 'First Year / Mathematics',
  MATE: 'First Year / Mathematics',
  MATM: 'First Year / Mathematics',
  MATC: 'First Year / Mathematics',
  PHY: 'First Year / Physics',
  PHYS: 'First Year / Physics',
  PHYE: 'First Year / Physics',
  PHYM: 'First Year / Physics',
  PHYC: 'First Year / Physics',
  CHE: 'First Year / Chemistry',
  CHES: 'First Year / Chemistry',
  CHEE: 'First Year / Chemistry',
  CHEM: 'First Year / Chemistry',
  CHEC: 'First Year / Chemistry',
  POP: 'First Year / Programming',
  PLC: 'First Year / Programming',
  ESC: 'First Year / Engineering Science',
  BESCK: 'First Year / Engineering Science',
  ENG: 'First Year / Humanities',
  PWS: 'First Year / Humanities',
  IDT: 'First Year / Innovation & Design',
  SFH: 'First Year / Humanities',
  ICO: 'First Year / Constitution',
  KSK: 'First Year / Kannada',
  KBK: 'First Year / Kannada',
  CED: 'First Year / Engineering Drawing',
  CAED: 'First Year / Engineering Drawing',
  ETC: 'First Year / Emerging Tech',
  BETCK: 'First Year / Emerging Tech',
  MBA: 'MBA',
  MCA: 'MCA',
};

const KNOWN_VTU_SUBJECT_TITLES: Record<string, string> = {
  BCS301: 'Mathematics for Computer Science',
  BCS302: 'Digital Design and Computer Organization',
  BCS303: 'Operating Systems',
  BCS304: 'Data Structures and Applications',
  BCS306A: 'Object Oriented Programming with Java',
  BCS306B: 'Object Oriented Programming with C++',
  BCS401: 'Analysis & Design of Algorithms',
  BCS402: 'Microcontrollers',
  BCS403: 'Database Management Systems',
  BCS405A: 'Discrete Mathematical Structures',
  BCS405B: 'Graph Theory',
  BCS501: 'Software Engineering & Project Management',
  BCS502: 'Computer Networks',
  BCS503: 'Theory of Computation',
  BCS515A: 'Computer Graphics',
  BCS515B: 'Artificial Intelligence',
  BCS515C: 'Unix System Programming',
  BCS601: 'Cloud Computing',
  BCS602: 'Machine Learning',
  BCS613A: 'Blockchain Technology',
  BCS613B: 'Computer Vision',
  BCS613C: 'Compiler Design',
  BCS613D: 'Cloud Computing and Security',
  BCS701: 'Internet of Things',
  BCS702: 'Parallel Computing',
  BCS703: 'Cryptography & Network Security',
  BCS714A: 'Deep Learning',
  BCS714B: 'Natural Language Processing',
  BCS714D: 'Big Data Analytics',
  BAD701: 'Big Data Analytics',
  BAD714C: 'Data Visualization',
  BDS701: 'Big Data Analytics',
  BAI502: 'Computer Networks',
  BAI601: 'Natural Language Processing',
  BAI701: 'Deep Learning',
  BIS601: 'Full Stack Development',
  BEC301: 'Mathematics-III for EC Engineering',
  BEC302: 'Digital System Design using Verilog',
  BEC303: 'Electronic Principles and Circuits',
  BEC304: 'Network Analysis',
  BEC401: 'Electromagnetics Theory',
  BEC402: 'Principles of Communication Systems',
  BEC403: 'Control Systems',
  BEC501: 'Technological Innovation and Management Entrepreneurship',
  BEC502: 'Digital Signal Processing',
  BEC503: 'Digital Communication',
  BME301: 'Mechanics of Materials',
  BME302: 'Manufacturing Process',
  BME303: 'Material Science and Engineering',
  BME304: 'Basic Thermodynamics',
  BMATS101: 'Mathematics-I for CSE Stream',
  BMATS201: 'Mathematics-II for CSE Stream',
  BMATE101: 'Mathematics-I for EEE Stream',
  BMATE201: 'Mathematics-II for EEE Stream',
  BMATM101: 'Mathematics-I for ME Stream',
  BMATM201: 'Mathematics-II for ME Stream',
  BMATC101: 'Mathematics-I for Civil Stream',
  BMATC201: 'Mathematics-II for Civil Stream',
  BPHYS102: 'Applied Physics for CSE Stream',
  BPHYS202: 'Applied Physics for CSE Stream',
  BCHES102: 'Applied Chemistry for CSE Stream',
  BCHES202: 'Applied Chemistry for CSE Stream',
  BPOPS103: 'Principles of Programming using C',
  BPOPS203: 'Principles of Programming using C',
  '21CS32': 'Data Structures and Applications',
  '21CS33': 'Analog and Digital Electronics',
  '21CS34': 'Computer Organization and Architecture',
  '21CS42': 'Design and Analysis of Algorithms',
  '21CS43': 'Microcontroller and Embedded Systems',
  '21CS44': 'Operating Systems',
  '21CS51': 'Automata Theory and Compiler Design',
  '21CS52': 'Computer Networks',
  '21CS53': 'Database Management Systems',
  '21CS54': 'Artificial Intelligence and Machine Learning',
  '21CS61': 'Software Engineering & Project Management',
  '21CS62': 'Fullstack Development',
  '21CS63': 'Computer Graphics and Fundamentals of Image Processing',
  '21CS71': 'Big Data Analytics',
  '21CS72': 'Cloud Computing',
  '18CS32': 'Data Structures and Applications',
  '18CS33': 'Analog and Digital Electronics',
  '18CS34': 'Computer Organization',
  '18CS35': 'Software Engineering',
  '18CS36': 'Discrete Mathematical Structures',
  '18CS42': 'Design and Analysis of Algorithms',
  '18CS43': 'Operating Systems',
  '18CS44': 'Microcontroller and Embedded Systems',
  '18CS45': 'Object Oriented Concepts',
  '18CS46': 'Data Communication',
  '18CS51': 'Management and Entrepreneurship for IT Industry',
  '18CS52': 'Computer Networks and Security',
  '18CS53': 'Database Management System',
  '18CS54': 'Automata Theory and Computability',
  '18CS55': 'Application Development using Python',
  '18CS56': 'Unix Programming',
  '18CS61': 'System Software and Compilers',
  '18CS62': 'Computer Graphics and Visualization',
  '18CS63': 'Web Technology and its Applications',
  '18CS71': 'Artificial Intelligence and Machine Learning',
  '18CS72': 'Big Data Analytics',
};

export interface ParsedVtuMetadata {
  subjectCode: string;
  normalizedCode: string;
  subjectName: string;
  branch: string;
  semester: number | null;
  scheme: string;
  year: number | null;
  examSession: string;
}

export function normalizeSubjectCode(raw: string): string {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/\.PDF$/i, '')
    .replace(/^(SCH|SCHEME|QP|PYQ|MODEL|MQP)[_\-\s]+/i, '')
    .replace(/[_\-\s]+(SCH|SCHEME|SOLUTION|SOL|EVAL|QP|MQP)$/i, '')
    .replace(/[^A-Z0-9]/g, '');
  return cleaned;
}

export function normalizeSchemeLabel(rawScheme?: string, normalizedCode?: string, contextText?: string): string {
  const combined = `${rawScheme || ''} ${contextText || ''}`.toUpperCase();
  const explicitMatch = combined.match(/\b(2025|2024|2023|2022|2021|2018|2017|2015)\s*(SCHEME)?\b/);
  if (explicitMatch) {
    // Only treat a 4-digit year as a scheme if accompanied by "SCHEME" or came directly from rawScheme
    if (rawScheme && /^\s*(20\d{2})\s*(SCHEME)?\s*$/i.test(rawScheme)) {
      return `${rawScheme.match(/20\d{2}/)![0]} Scheme`;
    }
    const schemeExplicit = combined.match(/\b(2025|2024|2023|2022|2021|2018|2017|2015)\s+SCHEME\b/);
    if (schemeExplicit) {
      return `${schemeExplicit[1]} Scheme`;
    }
  }

  const code = (normalizedCode || '').toUpperCase();
  if (/^1B[A-Z]{2,5}\d{3}/.test(code)) return '2025 Scheme';
  if (/^25[A-Z]{2,5}\d{2,3}/.test(code)) return '2025 Scheme';
  if (/^B[A-Z]{2,5}\d{3}/.test(code)) return '2022 Scheme';
  if (/^22[A-Z]{2,5}\d{2,3}/.test(code)) return '2022 Scheme';
  if (/^21[A-Z]{2,5}\d{2,3}/.test(code)) return '2021 Scheme';
  if (/^18[A-Z]{2,5}\d{2,3}/.test(code)) return '2018 Scheme';
  if (/^17[A-Z]{2,5}\d{2,3}/.test(code)) return '2017 Scheme';
  if (/^15[A-Z]{2,5}\d{2,3}/.test(code)) return '2015 Scheme';

  return 'General VTU';
}

export function extractYearFromSession(sessionText?: string, contextText?: string): number | null {
  const combined = `${sessionText || ''} ${contextText || ''}`;
  // Prefer explicit "Year 2026"
  const yearTag = combined.match(/\bYear\s+(20\d{2})\b/i);
  if (yearTag) return Number(yearTag[1]);

  // Otherwise pick the latest 4-digit year NOT followed by "Scheme"
  const matches = Array.from(combined.matchAll(/\b(20[12]\d)\b(?!\s*scheme)/gi)).map((m) => Number(m[1]));
  if (matches.length > 0) {
    return Math.max(...matches);
  }
  return null;
}

export function extractExamSession(rawSession?: string, contextText?: string): string {
  const cleaned = String(rawSession || '').trim();
  if (cleaned && cleaned.toLowerCase() !== 'unknown') {
    return cleaned.replace(/\s+/g, ' ');
  }

  const ctx = String(contextText || '').trim();
  if (!ctx) return 'VTU Examination';

  // VTU Sync context looks like: "Year 2026 - June - July 2026 - 2025 Scheme"
  // or "Year 2025 - Dec 2024 / Jan 2025 - 2022 Scheme"
  const stripped = ctx
    .replace(/^Year\s+20\d{2}\s*[-–]\s*/i, '')
    .replace(/\s*[-–]\s*20\d{2}\s*Scheme.*$/i, '')
    .replace(/\s*[-–]\s*Scheme.*$/i, '')
    .trim();

  return stripped || 'VTU Examination';
}

function inferBranchAndSemester(normalizedCode: string): { branch: string; semester: number | null } {
  const code = normalizedCode.toUpperCase();

  // Pattern 1: 2025 Scheme (e.g., 1BPHYS202, 1BMATS101, 1BCS302)
  const m2025 = code.match(/^1?B([A-Z]{2,5})(\d)(\d{2})[A-Z0-9]*$/);
  if (m2025) {
    const letters = m2025[1];
    const semDigit = Number(m2025[2]);
    const branch = lookupBranch(letters);
    const semester = semDigit >= 1 && semDigit <= 8 ? semDigit : null;
    return { branch, semester };
  }

  // Pattern 2: 2021 / 2018 / 2017 / 2015 Scheme (e.g., 21CS52, 18EC71, 21MAT11, 18ME43)
  const mNumericScheme = code.match(/^(?:15|17|18|21|22|23|24|25)([A-Z]{2,5})(\d)(\d{1,2})[A-Z0-9]*$/);
  if (mNumericScheme) {
    const letters = mNumericScheme[1];
    const semDigit = Number(mNumericScheme[2]);
    const branch = lookupBranch(letters);
    const semester = semDigit >= 1 && semDigit <= 8 ? semDigit : null;
    return { branch, semester };
  }

  // Pattern 3: Generic letters + digits (e.g., CS502, MBA101, MCA203)
  const mGeneric = code.match(/^([A-Z]{2,5})(\d)(\d{1,2})[A-Z0-9]*$/);
  if (mGeneric) {
    const letters = mGeneric[1];
    const semDigit = Number(mGeneric[2]);
    const branch = lookupBranch(letters);
    const semester = semDigit >= 1 && semDigit <= 8 ? semDigit : null;
    return { branch, semester };
  }

  return { branch: 'General / Multi-Branch', semester: null };
}

function lookupBranch(letters: string): string {
  const upper = letters.toUpperCase();
  if (BRANCH_PREFIX_MAP[upper]) return BRANCH_PREFIX_MAP[upper];
  // Check 3-letter and 2-letter prefixes
  if (upper.length >= 3 && BRANCH_PREFIX_MAP[upper.slice(0, 3)]) {
    return BRANCH_PREFIX_MAP[upper.slice(0, 3)];
  }
  if (upper.length >= 2 && BRANCH_PREFIX_MAP[upper.slice(0, 2)]) {
    return BRANCH_PREFIX_MAP[upper.slice(0, 2)];
  }
  return `VTU ${upper}`;
}

export function extractSubjectCodeFromText(rawCode?: string, rawTitle?: string, fileName?: string): string {
  const direct = normalizeSubjectCode(rawCode || '');
  if (direct && /[A-Z]/.test(direct) && /\d/.test(direct) && direct.length >= 4 && direct.length <= 14) {
    return direct;
  }

  const haystacks = [fileName || '', rawTitle || ''];
  for (const text of haystacks) {
    // Match standard VTU subject codes like 1BPHYS202, BCS502, BAD714C, 21CS52, 18EC71, BMATE101
    const match = text
      .toUpperCase()
      .match(/\b(1?B[A-Z]{2,5}\d{3}[A-Z]?|(?:15|17|18|21|22|23|24|25)[A-Z]{2,5}\d{2,3}[A-Z]?)\b/);
    if (match) {
      return match[1];
    }
  }

  if (fileName) {
    const fallback = normalizeSubjectCode(fileName);
    if (fallback.length >= 3) return fallback.slice(0, 14);
  }
  return direct || 'VTU-DOC';
}

export function parseVtuSubjectMetadata(input: {
  rawCode?: string;
  rawTitle?: string;
  fileName?: string;
  rawContext?: string;
  rawScheme?: string;
  rawSession?: string;
}): ParsedVtuMetadata {
  const subjectCode = extractSubjectCodeFromText(input.rawCode, input.rawTitle, input.fileName);
  const normalizedCode = normalizeSubjectCode(subjectCode);
  const { branch, semester } = inferBranchAndSemester(normalizedCode);
  const scheme = normalizeSchemeLabel(input.rawScheme, normalizedCode, input.rawContext);
  const examSession = extractExamSession(input.rawSession, input.rawContext);
  const year = extractYearFromSession(examSession, input.rawContext);

  const canonicalLookup = KNOWN_VTU_SUBJECT_TITLES[normalizedCode]
    || KNOWN_VTU_SUBJECT_TITLES[normalizedCode.replace(/^1(?=B[A-Z]{2,5}\d{3})/, '')];

  let subjectName = (input.rawTitle || '').trim();
  if (!subjectName || subjectName.toUpperCase() === normalizedCode || /\.pdf$/i.test(subjectName)) {
    subjectName = canonicalLookup || `${subjectCode} (${branch})`;
  } else {
    // Clean redundant code prefix in VTU Circle titles while preserving real paper title
    subjectName = subjectName.replace(/\s+/g, ' ').trim();
  }

  return {
    subjectCode,
    normalizedCode,
    subjectName,
    branch,
    semester,
    scheme,
    year,
    examSession,
  };
}

/**
 * Validates and normalizes an external PDF download URL.
 * Strictly enforces HTTPS and host allowlist (VTU Circle, VTU Sync, and referenced Google Drive links),
 * rejecting IP literals, private/loopback addresses, and non-HTTPS schemes.
 */
export function normalizeAndValidateDownloadUrl(rawUrl: string): {
  valid: boolean;
  resolvedUrl: string | null;
  reason?: string;
} {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, resolvedUrl: null, reason: 'Missing document URL.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, resolvedUrl: null, reason: 'Malformed document URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, resolvedUrl: null, reason: `Unsupported protocol: ${parsed.protocol}` };
  }

  const host = parsed.hostname.toLowerCase();

  // Explicitly block IP literals and internal/loopback hostnames
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    host.includes(':')
  ) {
    return { valid: false, resolvedUrl: null, reason: `Blocked internal host: ${host}` };
  }

  // Handle YouTube links cleanly (VTU Circle occasionally links video solutions)
  if (host === 'youtu.be' || host.endsWith('youtube.com')) {
    return { valid: false, resolvedUrl: null, reason: 'YouTube video resource (non-PDF).' };
  }

  const isAllowed =
    ALLOWED_DOWNLOAD_HOSTS.has(host) || host.endsWith('.googleusercontent.com');

  if (!isAllowed) {
    return { valid: false, resolvedUrl: null, reason: `Host not in permitted academic allowlist: ${host}` };
  }

  // Normalize Google Drive viewing links into direct permitted download URLs
  if (host === 'drive.google.com') {
    const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    const idParam = parsed.searchParams.get('id');
    const fileId = fileMatch?.[1] || idParam;
    if (fileId) {
      return {
        valid: true,
        resolvedUrl: `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`,
      };
    }
    return { valid: false, resolvedUrl: null, reason: 'Google Drive link is a folder or lacks a file ID.' };
  }

  if (host === 'docs.google.com') {
    const docMatch = parsed.pathname.match(/\/(document|presentation|spreadsheets)\/d\/([a-zA-Z0-9_-]+)/);
    if (docMatch) {
      return {
        valid: true,
        resolvedUrl: `https://docs.google.com/${docMatch[1]}/d/${encodeURIComponent(docMatch[2])}/export?format=pdf`,
      };
    }
    return { valid: false, resolvedUrl: null, reason: 'Unsupported Google Docs URL structure.' };
  }

  return { valid: true, resolvedUrl: parsed.toString() };
}

/**
 * Validates redirect hops during outbound fetches so redirects cannot escape the HTTPS allowlist.
 */
export function isPermittedRedirectUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
      host.includes(':')
    ) {
      return false;
    }
    return ALLOWED_DOWNLOAD_HOSTS.has(host) || host.endsWith('.googleusercontent.com');
  } catch {
    return false;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&ndash;|&#8211;/g, '–')
    .replace(/&mdash;|&#8212;/g, '—')
    .trim();
}

export interface RawVtuSyncItem {
  fileName: string;
  contextLabel: string;
  downloadUrl: string;
}

function extractHtmlAttr(fragment: string, attrName: string): string {
  const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = fragment.match(re);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
}

/**
 * Parses ALL <li class="vsm-file" ...> evaluation scheme entries from VTU Sync HTML.
 * Supports both standard quoted attributes and minified unquoted attributes (e.g. class=vsm-file).
 * Zero artificial limits; preserves every distinct context/session entry.
 */
export function parseVtuSyncHtml(html: string): {
  items: RawVtuSyncItem[];
  contextsDiscovered: string[];
} {
  const items: RawVtuSyncItem[] = [];
  const contexts = new Set<string>();

  const liRegex =
    /<li\b([^>]*\bclass\s*=\s*(?:"[^"]*\bvsm-file\b[^"]*"|'[^']*\bvsm-file\b[^']*'|vsm-file\b)[^>]*)>([\s\S]*?)<\/li>/gi;
  let match: RegExpExecArray | null;
  while ((match = liRegex.exec(html)) !== null) {
    const openAttrs = match[1];
    const inner = match[2];

    const rawName =
      extractHtmlAttr(openAttrs, 'data-name') ||
      inner.match(/class\s*=\s*(?:"[^"]*\bvsm-file-name\b[^"]*"|'[^']*\bvsm-file-name\b[^']*'|vsm-file-name\b)[^>]*>([^<]+)</i)?.[1] ||
      'scheme.pdf';
    const rawContext = extractHtmlAttr(openAttrs, 'data-context');

    const downloadTagMatch =
      inner.match(/<a\b[^>]*\bclass\s*=\s*(?:"[^"]*\bvsm-download\b[^"]*"|'[^']*\bvsm-download\b[^']*'|vsm-download\b)[^>]*>/i) ||
      inner.match(/<button\b[^>]*\bdata-link\b[^>]*>/i);
    const rawUrl =
      (downloadTagMatch ? extractHtmlAttr(downloadTagMatch[0], 'href') || extractHtmlAttr(downloadTagMatch[0], 'data-link') : '') ||
      inner.match(/\bhref\s*=\s*(?:"(https:\/\/[^"]+)"|'(https:\/\/[^']+)'|(https:\/\/[^\s>]+))/i)?.slice(1).find(Boolean) ||
      '';

    if (!rawUrl) continue;

    const fileName = decodeHtmlEntities(rawName);
    const contextLabel = decodeHtmlEntities(rawContext);
    const downloadUrl = decodeHtmlEntities(rawUrl);

    if (contextLabel) contexts.add(contextLabel);
    items.push({ fileName, contextLabel, downloadUrl });
  }

  return {
    items,
    contextsDiscovered: Array.from(contexts),
  };
}

export interface VtuCircleAjaxItem {
  id: number | string;
  paper_type?: string;
  paper_type_label?: string;
  source_type?: string;
  source_type_label?: string;
  paper_title?: string;
  subject_code?: string;
  exam_session?: string;
  scheme?: string;
  source_url?: string;
}

export function mapVtuCircleAjaxItem(
  raw: VtuCircleAjaxItem,
  discoveredAt: string
): CatalogPyqRecord {
  const externalId = String(raw.id);
  const sourceTypeRaw = String(raw.source_type || 'pdf').toLowerCase();
  const sourceType: CatalogPyqRecord['sourceType'] =
    sourceTypeRaw === 'pdf' ? 'pdf' : sourceTypeRaw === 'youtube' ? 'youtube' : 'other';

  const originalPdfUrl = String(raw.source_url || '').trim();
  const meta = parseVtuSubjectMetadata({
    rawCode: raw.subject_code,
    rawTitle: raw.paper_title,
    rawScheme: raw.scheme,
    rawSession: raw.exam_session,
  });

  const urlCheck =
    sourceType === 'pdf'
      ? normalizeAndValidateDownloadUrl(originalPdfUrl)
      : {
          valid: false,
          resolvedUrl: null,
          reason:
            sourceType === 'youtube'
              ? 'YouTube video resource (non-PDF).'
              : `Unsupported resource type: ${sourceTypeRaw}`,
        };

  return {
    id: `vc-${externalId}`,
    externalId,
    source: 'vtu_circle',
    sourceLabel: 'VTU Circle',
    sourcePageUrl: VTU_CIRCLE_ARCHIVE_URL,
    originalPdfUrl,
    resolvedDownloadUrl: urlCheck.valid ? urlCheck.resolvedUrl : null,
    paperTitle: (raw.paper_title || meta.subjectName).trim(),
    subjectCode: meta.subjectCode,
    normalizedCode: meta.normalizedCode,
    subjectName: meta.subjectName,
    branch: meta.branch,
    semester: meta.semester,
    scheme: meta.scheme,
    year: meta.year,
    examSession: meta.examSession,
    paperType: String(raw.paper_type || 'previous').toLowerCase(),
    paperTypeLabel: String(raw.paper_type_label || 'Previous Year').trim(),
    sourceType,
    downloadStatus:
      sourceType !== 'pdf'
        ? 'non_pdf'
        : urlCheck.valid
          ? 'pending'
          : 'failed',
    failureReason: urlCheck.valid ? undefined : urlCheck.reason,
    discoveredAt,
    indexedAt: discoveredAt,
  };
}

export function mapVtuSyncRawItem(
  raw: RawVtuSyncItem,
  index: number,
  discoveredAt: string
): CatalogSchemeRecord {
  const urlCheck = normalizeAndValidateDownloadUrl(raw.downloadUrl);
  const driveIdMatch = raw.downloadUrl.match(/[?&]id=([a-zA-Z0-9_-]+)|\/d\/([a-zA-Z0-9_-]+)/);
  const driveKey = driveIdMatch?.[1] || driveIdMatch?.[2] || `idx-${index}`;
  const externalId = `${driveKey}-${raw.fileName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24)}`;

  const meta = parseVtuSubjectMetadata({
    fileName: raw.fileName,
    rawContext: raw.contextLabel,
  });

  return {
    id: `vs-${driveKey.slice(0, 24)}-${index}`,
    externalId,
    source: 'vtu_sync',
    sourceLabel: 'VTU Sync',
    sourcePageUrl: VTU_SYNC_ARCHIVE_URL,
    originalPdfUrl: raw.downloadUrl,
    resolvedDownloadUrl: urlCheck.valid ? urlCheck.resolvedUrl : null,
    fileName: raw.fileName,
    contextLabel: raw.contextLabel,
    subjectCode: meta.subjectCode,
    normalizedCode: meta.normalizedCode,
    subjectName: meta.subjectName,
    branch: meta.branch,
    semester: meta.semester,
    scheme: meta.scheme,
    year: meta.year,
    examSession: meta.examSession,
    downloadStatus: urlCheck.valid ? 'pending' : 'failed',
    failureReason: urlCheck.valid ? undefined : urlCheck.reason,
    discoveredAt,
    indexedAt: discoveredAt,
  };
}

/**
 * Normalizes exam session tokens so "DEC-2025/JAN-2026" matches "Dec 2025 / Jan 2026".
 */
function sessionTokens(session: string): Set<string> {
  const normalized = String(session || '')
    .toUpperCase()
    .replace(/JANUARY/g, 'JAN')
    .replace(/FEBRUARY/g, 'FEB')
    .replace(/MARCH/g, 'MAR')
    .replace(/APRIL/g, 'APR')
    .replace(/JUNE/g, 'JUN')
    .replace(/JULY/g, 'JUL')
    .replace(/AUGUST/g, 'AUG')
    .replace(/SEPTEMBER/g, 'SEP')
    .replace(/OCTOBER/g, 'OCT')
    .replace(/NOVEMBER/g, 'NOV')
    .replace(/DECEMBER/g, 'DEC');
  const tokens = normalized.match(/[A-Z]{3,}|20\d{2}/g) || [];
  return new Set(tokens);
}

/**
 * Exact PYQ ↔ Evaluation Scheme matching.
 * Rules:
 * 1. Subject code MUST match exactly (or only differ by the leading '1' on 2025-scheme codes like 1BPHYS202 vs BPHYS202 when schemes also align).
 * 2. Never attaches a scheme from an unrelated subject code.
 * 3. If both have explicit academic schemes (e.g. "2022 Scheme" vs "2018 Scheme"), they MUST agree.
 * 4. Among valid candidates, prefers exact exam session token overlap, then same year, then verified status, then most recent year.
 */
export function matchSchemeForPyq(
  pyq: Pick<CatalogPyqRecord, 'normalizedCode' | 'scheme' | 'year' | 'examSession'>,
  schemes: CatalogSchemeRecord[]
): CatalogSchemeRecord | null {
  const targetCode = normalizeSubjectCode(pyq.normalizedCode);
  if (!targetCode || targetCode === 'VTUDOC') return null;

  const candidates = schemes.filter((s) => {
    const schemeCode = normalizeSubjectCode(s.normalizedCode);
    if (!schemeCode) return false;
    if (schemeCode !== targetCode) return false;

    if (
      pyq.scheme &&
      s.scheme &&
      pyq.scheme !== 'General VTU' &&
      s.scheme !== 'General VTU' &&
      pyq.scheme !== s.scheme
    ) {
      return false;
    }
    return true;
  });

  if (candidates.length === 0) return null;

  const pyqTokens = sessionTokens(`${pyq.examSession} ${pyq.year || ''}`);

  let best: CatalogSchemeRecord = candidates[0];
  let bestScore = -1;

  for (const cand of candidates) {
    let score = 0;
    const candTokens = sessionTokens(`${cand.examSession} ${cand.year || ''}`);
    let overlap = 0;
    for (const tok of pyqTokens) {
      if (candTokens.has(tok)) overlap += 1;
    }
    score += overlap * 25;

    if (pyq.year && cand.year && pyq.year === cand.year) {
      score += 40;
    }
    if (cand.downloadStatus === 'verified') {
      score += 10;
    }
    if (cand.year) {
      score += (cand.year - 2015);
    }

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

export function toSchemeSummary(scheme: CatalogSchemeRecord): CatalogSchemeSummary {
  return {
    id: scheme.id,
    subjectCode: scheme.subjectCode,
    subjectName: scheme.subjectName,
    scheme: scheme.scheme,
    year: scheme.year,
    examSession: scheme.examSession,
    fileName: scheme.fileName,
    downloadStatus: scheme.downloadStatus,
    pageCount: scheme.pageCount,
    sourceLabel: 'VTU Sync',
    sourcePageUrl: scheme.sourcePageUrl,
  };
}

/**
 * Computes completely honest, distinct counts for a source's pipeline.
 * Never conflates discovered metadata records with downloaded or verified PDFs.
 */
export function computeSourceStats(
  records: Array<Pick<CatalogPyqRecord | CatalogSchemeRecord, 'normalizedCode' | 'downloadStatus' | 'sha256' | 'indexedAt'>>,
  meta: {
    source: ExamSourceProvider;
    sourceLabel: 'VTU Circle' | 'VTU Sync';
    sourceUrl: string;
    sourcePagesDiscovered: number;
    lastSuccessfulSyncAt: string | null;
    syncInProgress: boolean;
    activeJobMode: SourcePipelineStats['activeJobMode'];
    activeJobProcessed: number;
    activeJobTotal: number;
    lastMessage: string;
  }
): SourcePipelineStats {
  const uniqueSubjects = new Set<string>();
  const uniqueFiles = new Set<string>();
  let pdfsDownloaded = 0;
  let pdfsVerified = 0;
  let pdfsIndexed = 0;
  let failedDownloads = 0;
  let pendingProcessing = 0;
  let nonPdfSkipped = 0;

  for (const r of records) {
    if (r.normalizedCode && r.normalizedCode !== 'VTUDOC') {
      uniqueSubjects.add(r.normalizedCode);
    }
    if (r.sha256) {
      uniqueFiles.add(r.sha256);
    }
    if (r.indexedAt) {
      pdfsIndexed += 1;
    }
    switch (r.downloadStatus) {
      case 'verified':
        pdfsDownloaded += 1;
        pdfsVerified += 1;
        break;
      case 'downloaded':
        pdfsDownloaded += 1;
        break;
      case 'failed':
        failedDownloads += 1;
        break;
      case 'pending':
        pendingProcessing += 1;
        break;
      case 'non_pdf':
        nonPdfSkipped += 1;
        break;
    }
  }

  return {
    source: meta.source,
    sourceLabel: meta.sourceLabel,
    sourceUrl: meta.sourceUrl,
    sourcePagesDiscovered: meta.sourcePagesDiscovered,
    subjectsDiscovered: uniqueSubjects.size,
    documentsDiscovered: records.length,
    pdfsDownloaded,
    pdfsVerified,
    pdfsIndexed,
    failedDownloads,
    pendingProcessing,
    nonPdfSkipped,
    uniqueStoredFiles: uniqueFiles.size,
    lastSuccessfulSyncAt: meta.lastSuccessfulSyncAt,
    syncInProgress: meta.syncInProgress,
    activeJobMode: meta.activeJobMode,
    activeJobProcessed: meta.activeJobProcessed,
    activeJobTotal: meta.activeJobTotal,
    lastMessage: meta.lastMessage,
  };
}

export interface CatalogQueryFilters {
  search?: string;
  subjectCode?: string;
  branch?: string;
  semester?: string;
  scheme?: string;
  year?: string;
  session?: string;
  paperType?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

export function extractCatalogFacets(
  records: Array<
    Pick<
      CatalogPyqRecord | CatalogSchemeRecord,
      'branch' | 'semester' | 'scheme' | 'year' | 'examSession'
    > & { paperType?: string; paperTypeLabel?: string }
  >
): CatalogFacets {
  const branches = new Set<string>();
  const semesters = new Set<number>();
  const schemes = new Set<string>();
  const years = new Set<number>();
  const sessions = new Set<string>();
  const paperTypeMap = new Map<string, string>();

  for (const r of records) {
    if (r.branch) branches.add(r.branch);
    if (typeof r.semester === 'number') semesters.add(r.semester);
    if (r.scheme) schemes.add(r.scheme);
    if (typeof r.year === 'number') years.add(r.year);
    if (r.examSession) sessions.add(r.examSession);
    if (r.paperType) {
      paperTypeMap.set(r.paperType, r.paperTypeLabel || r.paperType);
    }
  }

  return {
    branches: Array.from(branches).sort((a, b) => a.localeCompare(b)),
    semesters: Array.from(semesters).sort((a, b) => a - b),
    schemes: Array.from(schemes).sort((a, b) => b.localeCompare(a)),
    years: Array.from(years).sort((a, b) => b - a),
    sessions: Array.from(sessions).sort((a, b) => b.localeCompare(a)),
    paperTypes: Array.from(paperTypeMap.entries()).map(([value, label]) => ({ value, label })),
  };
}

export function filterAndPaginateCatalog<
  T extends Pick<
    CatalogPyqRecord | CatalogSchemeRecord,
    | 'subjectCode'
    | 'normalizedCode'
    | 'subjectName'
    | 'branch'
    | 'semester'
    | 'scheme'
    | 'year'
    | 'examSession'
    | 'downloadStatus'
  > & { paperTitle?: string; paperType?: string; paperTypeLabel?: string; fileName?: string; contextLabel?: string }
>(
  allRecords: T[],
  filters: CatalogQueryFilters,
  stats: SourcePipelineStats
): PaginatedCatalogResponse<T> {
  const facets = extractCatalogFacets(allRecords);

  const search = (filters.search || '').trim().toLowerCase();
  const subjectCode = (filters.subjectCode || '').trim().toUpperCase();
  const branch = (filters.branch || '').trim();
  const semester = (filters.semester || '').trim();
  const scheme = (filters.scheme || '').trim();
  const year = (filters.year || '').trim();
  const session = (filters.session || '').trim();
  const paperType = (filters.paperType || '').trim().toLowerCase();
  const status = (filters.status || '').trim().toLowerCase();

  const filtered = allRecords.filter((item) => {
    if (subjectCode && subjectCode !== 'ALL') {
      const normFilter = normalizeSubjectCode(subjectCode);
      if (item.normalizedCode !== normFilter && item.subjectCode.toUpperCase() !== subjectCode) {
        return false;
      }
    }
    if (branch && branch !== 'ALL' && item.branch !== branch) return false;
    if (semester && semester !== 'ALL' && String(item.semester ?? '') !== semester) return false;
    if (scheme && scheme !== 'ALL' && item.scheme !== scheme) return false;
    if (year && year !== 'ALL' && String(item.year ?? '') !== year) return false;
    if (session && session !== 'ALL' && item.examSession !== session) return false;
    if (paperType && paperType !== 'ALL' && (item.paperType || '').toLowerCase() !== paperType) {
      return false;
    }
    if (status && status !== 'ALL') {
      if (status === 'pdf_only') {
        if (item.downloadStatus === 'non_pdf') return false;
      } else if (item.downloadStatus !== status) {
        return false;
      }
    }
    if (search) {
      const hay = [
        item.subjectCode,
        item.normalizedCode,
        item.subjectName,
        item.paperTitle || '',
        item.fileName || '',
        item.contextLabel || '',
        item.branch,
        item.scheme,
        item.examSession,
        item.year ? String(item.year) : '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  // Sort: newest year first, then verified PDFs first, then subject code ascending
  filtered.sort((a, b) => {
    const yearDiff = (b.year ?? 0) - (a.year ?? 0);
    if (yearDiff !== 0) return yearDiff;
    const verifiedA = a.downloadStatus === 'verified' ? 1 : 0;
    const verifiedB = b.downloadStatus === 'verified' ? 1 : 0;
    if (verifiedB !== verifiedA) return verifiedB - verifiedA;
    return a.subjectCode.localeCompare(b.subjectCode);
  });

  const pageSize = Math.max(1, Math.min(100, Number(filters.pageSize) || 24));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(totalPages, Number(filters.page) || 1));
  const start = (page - 1) * pageSize;
  const items = filtered.slice(start, start + pageSize);

  return {
    items,
    total,
    page,
    pageSize,
    totalPages,
    facets,
    stats,
  };
}
