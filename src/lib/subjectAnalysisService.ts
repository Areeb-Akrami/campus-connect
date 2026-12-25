import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI, Type } from '@google/genai';
import { PDFDocument } from 'pdf-lib';
import { extractPdfLinesFromBufferViaPython, loadPdfJsLazy } from './pdfRuntime';
import type {
  ExtractedExamQuestion,
  SubjectAnalysisDataset,
  SubjectAnalysisProgress,
  SubjectAnalysisVersionEntry,
  SubjectCatalogEntry,
  SubjectGeneratedPaper,
  SubjectMatchedScheme,
  SubjectPaperRecord,
} from '../types/campus';
import {
  normalizeSchemeLabel,
  normalizeSubjectCode,
  parseVtuSubjectMetadata,
} from './examCatalogLogic';
import {
  getAllCatalogRecords,
  getCatalogRecordsForSubject,
  getVerifiedCatalogPdf,
} from './examCatalogService';
import {
  buildGroundedSubjectPaper,
  buildSubjectImportantQuestions,
  checkSubjectCodeMatch,
  cleanVtuPdfText,
  clusterSubjectQuestions,
  computeSubjectQuestionAnalytics,
  detectPdfHeaderMetadata,
  parseVtuQuestionPaperText,
  type GroundedPaperGenerationOptions,
} from './subjectAnalysisLogic';

const BASE_DIR = path.resolve(process.cwd(), '.data', 'exam-intelligence');
const PDF_STORE_DIR = path.join(BASE_DIR, 'pdfs');
const ANALYSES_DIR = path.join(BASE_DIR, 'analyses');
const EXTRACTIONS_DIR = path.join(BASE_DIR, 'extractions');
const UPLOADS_DIR = path.join(BASE_DIR, 'student-uploads');

const MAX_STUDENT_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB cap for individual exam paper PDF

interface CachedPdfExtraction {
  sha256: string;
  extractorVersion?: number;
  pageCount: number;
  extractedAt: string;
  rawText: string;
  isScanned: boolean;
}

const LINE_EXTRACTOR_VERSION = 2;

interface StoredStudentUploadPaper {
  id: string;
  subjectCode: string;
  normalizedCode: string;
  subjectName: string;
  paperTitle: string;
  year: number | null;
  examSession: string;
  scheme: string;
  paperType: string;
  paperTypeLabel: string;
  uploadedBy: string;
  uploadedAt: string;
  sha256: string;
  cachedPdfFile: string;
  fileSizeBytes: number;
  pageCount: number;
  originalFileName: string;
  detectedSubjectCode: string | null;
  detectedSubjectTitle: string | null;
}

const activeAnalysisProgress = new Map<string, SubjectAnalysisProgress>();
const activeAnalysisPromises = new Map<string, Promise<SubjectAnalysisDataset>>();

function ensureDirs(): void {
  fs.mkdirSync(PDF_STORE_DIR, { recursive: true });
  fs.mkdirSync(ANALYSES_DIR, { recursive: true });
  fs.mkdirSync(EXTRACTIONS_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function assertValidSubjectCode(rawCode: string): string {
  const norm = normalizeSubjectCode(rawCode);
  if (!norm || !/^[A-Z0-9]{3,16}$/.test(norm)) {
    throw new Error('Invalid VTU subject code.');
  }
  return norm;
}

function resolveConfinedPath(baseDir: string, fileName: string): string {
  const safeBase = path.resolve(baseDir);
  const resolved = path.resolve(safeBase, fileName);
  if (!resolved.startsWith(safeBase + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  return resolved;
}

function resolveCachedPdfPath(cachedPdfFile?: string): string | null {
  if (!cachedPdfFile || !/^[a-f0-9]{64}\.pdf$/.test(cachedPdfFile)) return null;
  try {
    return resolveConfinedPath(PDF_STORE_DIR, cachedPdfFile);
  } catch {
    return null;
  }
}

function readJsonSafe<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDirs();
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
  fs.renameSync(tmp, filePath);
}

function loadStudentUploads(normalizedCode: string): StoredStudentUploadPaper[] {
  ensureDirs();
  const filePath = resolveConfinedPath(UPLOADS_DIR, `${normalizedCode}.json`);
  const parsed = readJsonSafe<StoredStudentUploadPaper[]>(filePath);
  return Array.isArray(parsed) ? parsed : [];
}

function saveStudentUploads(normalizedCode: string, uploads: StoredStudentUploadPaper[]): void {
  ensureDirs();
  const filePath = resolveConfinedPath(UPLOADS_DIR, `${normalizedCode}.json`);
  writeJsonAtomic(filePath, uploads);
}

function loadPersistedAnalysis(normalizedCode: string): SubjectAnalysisDataset | null {
  ensureDirs();
  const filePath = resolveConfinedPath(ANALYSES_DIR, `${normalizedCode}.json`);
  return readJsonSafe<SubjectAnalysisDataset>(filePath);
}

function savePersistedAnalysis(dataset: SubjectAnalysisDataset): void {
  ensureDirs();
  const filePath = resolveConfinedPath(ANALYSES_DIR, `${dataset.normalizedCode}.json`);
  writeJsonAtomic(filePath, dataset);
}

function loadCachedExtraction(sha256: string): CachedPdfExtraction | null {
  if (!/^[a-f0-9]{64}$/.test(sha256)) return null;
  ensureDirs();
  const filePath = resolveConfinedPath(EXTRACTIONS_DIR, `${sha256}.json`);
  return readJsonSafe<CachedPdfExtraction>(filePath);
}

function saveCachedExtraction(extraction: CachedPdfExtraction): void {
  if (!/^[a-f0-9]{64}$/.test(extraction.sha256)) return;
  ensureDirs();
  const filePath = resolveConfinedPath(EXTRACTIONS_DIR, `${extraction.sha256}.json`);
  writeJsonAtomic(filePath, extraction);
}

/**
 * Extracts structured reading-order lines from a PDF binary buffer using pdfjs-dist.
 * Caches by SHA-256 so unchanged PDFs are never re-parsed unnecessarily.
 */
async function extractStructuredPdfText(
  buffer: Buffer,
  sha256: string,
  options?: { maxPages?: number; forceReextract?: boolean }
): Promise<CachedPdfExtraction> {
  if (!options?.forceReextract) {
    const cached = loadCachedExtraction(sha256);
    if (cached && cached.extractorVersion === LINE_EXTRACTOR_VERSION) return cached;
  }

  const maxPages = options?.maxPages ?? 12;
  try {
    const pyOut = await extractPdfLinesFromBufferViaPython(buffer, maxPages);
    const rawText = pyOut.pages.map((p) => p.text.trim()).filter(Boolean).join('\n').trim();
    const cleanedLen = cleanVtuPdfText(rawText).replace(/\s+/g, '').length;
    const extraction: CachedPdfExtraction = {
      sha256,
      extractorVersion: LINE_EXTRACTOR_VERSION,
      pageCount: pyOut.totalPages,
      extractedAt: new Date().toISOString(),
      rawText,
      isScanned: cleanedLen < 80,
    };
    saveCachedExtraction(extraction);
    return extraction;
  } catch {
    // Fall back to lazy pdfjs-dist only if PyMuPDF runtime is unavailable
  }

  const pdfjsLib = await loadPdfJsLazy();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
  });

  try {
    const doc = await loadingTask.promise;
    const pageCount = doc.numPages;
    const pagesToRead = Math.min(pageCount, options?.maxPages ?? 12);
    const pageTexts: string[] = [];

    for (let p = 1; p <= pagesToRead; p += 1) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const lines: Array<{ y: number; items: Array<{ x: number; str: string }> }> = [];

      for (const raw of tc.items as Array<{ str?: string; transform?: number[] }>) {
        if (!raw || typeof raw.str !== 'string' || !raw.str.trim()) continue;
        const x = Array.isArray(raw.transform) ? Number(raw.transform[4]) || 0 : 0;
        const y = Array.isArray(raw.transform) ? Number(raw.transform[5]) || 0 : 0;
        const existing = lines.find((l) => Math.abs(l.y - y) <= 3.5);
        if (existing) {
          existing.items.push({ x, str: raw.str });
        } else {
          lines.push({ y, items: [{ x, str: raw.str }] });
        }
      }

      lines.sort((a, b) => b.y - a.y);
      const renderedLines = lines.map((l) => {
        l.items.sort((a, b) => a.x - b.x);
        return l.items.map((it) => it.str).join(' ').replace(/\s+/g, ' ').trim();
      });
      pageTexts.push(renderedLines.filter(Boolean).join('\n'));
    }

    const rawText = pageTexts.join('\n').trim();
    const cleanedLen = cleanVtuPdfText(rawText).replace(/\s+/g, '').length;
    const extraction: CachedPdfExtraction = {
      sha256,
      pageCount,
      extractedAt: new Date().toISOString(),
      rawText,
      isScanned: cleanedLen < 80,
    };

    saveCachedExtraction(extraction);
    return extraction;
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

/**
 * Lists all VTU subjects indexed across VTU Circle PYQs, VTU Sync Schemes, and student uploads.
 */
export async function listAvailableSubjects(searchQuery = ''): Promise<SubjectCatalogEntry[]> {
  ensureDirs();
  const { pyqs, schemes } = await getAllCatalogRecords();
  const map = new Map<
    string,
    {
      subjectCode: string;
      normalizedCode: string;
      subjectName: string;
      branch: string;
      semester: number | null;
      schemes: Set<string>;
      pyqCount: number;
      uploadedCount: number;
      schemeCount: number;
    }
  >();

  const ensureEntry = (meta: {
    subjectCode: string;
    normalizedCode: string;
    subjectName: string;
    branch: string;
    semester: number | null;
    scheme: string;
  }) => {
    if (!meta.normalizedCode || meta.normalizedCode === 'VTUDOC') return null;
    let entry = map.get(meta.normalizedCode);
    if (!entry) {
      entry = {
        subjectCode: meta.subjectCode,
        normalizedCode: meta.normalizedCode,
        subjectName: meta.subjectName,
        branch: meta.branch,
        semester: meta.semester,
        schemes: new Set<string>(),
        pyqCount: 0,
        uploadedCount: 0,
        schemeCount: 0,
      };
      map.set(meta.normalizedCode, entry);
    } else if (
      entry.subjectName.includes('(') &&
      !meta.subjectName.includes('(') &&
      !/^Previous Year Paper|Model Set|Important Question/i.test(meta.subjectName)
    ) {
      entry.subjectName = meta.subjectName;
    }
    if (meta.scheme) entry.schemes.add(meta.scheme);
    return entry;
  };

  for (const p of pyqs) {
    const parsed = parseVtuSubjectMetadata({ rawCode: p.subjectCode, rawScheme: p.scheme });
    const entry = ensureEntry({
      subjectCode: p.subjectCode,
      normalizedCode: p.normalizedCode,
      subjectName: parsed.subjectName,
      branch: p.branch,
      semester: p.semester,
      scheme: p.scheme,
    });
    if (entry) entry.pyqCount += 1;
  }

  for (const s of schemes) {
    const entry = ensureEntry({
      subjectCode: s.subjectCode,
      normalizedCode: s.normalizedCode,
      subjectName: s.subjectName,
      branch: s.branch,
      semester: s.semester,
      scheme: s.scheme,
    });
    if (entry) entry.schemeCount += 1;
  }

  // Include any student uploads directory counts
  if (fs.existsSync(UPLOADS_DIR)) {
    for (const file of fs.readdirSync(UPLOADS_DIR)) {
      if (!file.endsWith('.json')) continue;
      const code = file.replace(/\.json$/i, '');
      const uploads = loadStudentUploads(code);
      if (uploads.length === 0) continue;
      const entry = ensureEntry({
        subjectCode: uploads[0].subjectCode,
        normalizedCode: code,
        subjectName: uploads[0].subjectName,
        branch: parseVtuSubjectMetadata({ rawCode: code }).branch,
        semester: parseVtuSubjectMetadata({ rawCode: code }).semester,
        scheme: uploads[0].scheme,
      });
      if (entry) entry.uploadedCount = uploads.length;
    }
  }

  // Attach persisted analysis versions & question counts
  const q = searchQuery.trim().toLowerCase();
  const entries: SubjectCatalogEntry[] = [];

  for (const item of map.values()) {
    // Only surface subjects that have at least 1 PYQ or student upload (or match explicit search query)
    if (item.pyqCount + item.uploadedCount === 0 && !q) continue;

    const persisted = loadPersistedAnalysis(item.normalizedCode);
    const subjectName = persisted?.subjectName || item.subjectName;

    if (q) {
      const hay = `${item.subjectCode} ${item.normalizedCode} ${subjectName} ${item.branch} sem ${item.semester ?? ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    entries.push({
      subjectCode: item.subjectCode,
      normalizedCode: item.normalizedCode,
      subjectName,
      branch: item.branch,
      semester: item.semester,
      schemes: Array.from(item.schemes),
      pyqCount: item.pyqCount,
      uploadedCount: item.uploadedCount,
      schemeCount: item.schemeCount,
      analysisVersion: persisted?.currentVersion ?? 0,
      lastAnalyzedAt: persisted?.lastAnalyzedAt ?? null,
      extractedQuestionCount: persisted?.extractedQuestions.length ?? 0,
    });
  }

  return entries.sort((a, b) => {
    // Exact code prefix match first when searching
    if (q) {
      const aStarts = a.normalizedCode.toLowerCase().startsWith(q) ? 1 : 0;
      const bStarts = b.normalizedCode.toLowerCase().startsWith(q) ? 1 : 0;
      if (bStarts !== aStarts) return bStarts - aStarts;
    }
    if (b.pyqCount + b.uploadedCount !== a.pyqCount + a.uploadedCount) {
      return b.pyqCount + b.uploadedCount - (a.pyqCount + a.uploadedCount);
    }
    return a.subjectCode.localeCompare(b.subjectCode);
  });
}

function buildLivePaperInventory(
  normalizedCode: string,
  catalogPyqs: Awaited<ReturnType<typeof getCatalogRecordsForSubject>>['pyqs'],
  studentUploads: StoredStudentUploadPaper[],
  prevPapersById: Map<string, SubjectPaperRecord>
): SubjectPaperRecord[] {
  const parsedMeta = parseVtuSubjectMetadata({ rawCode: normalizedCode });
  const records: SubjectPaperRecord[] = [];

  for (const p of catalogPyqs) {
    const prev = prevPapersById.get(p.id);
    const safeSession = p.examSession.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_|_$/g, '');
    records.push({
      id: p.id,
      subjectCode: p.subjectCode,
      normalizedCode: p.normalizedCode,
      subjectName: parsedMeta.subjectName,
      paperTitle:
        /^Previous Year Paper$/i.test(p.paperTitle)
          ? `${p.subjectCode} — ${p.examSession} (${p.paperTypeLabel})`
          : p.paperTitle,
      year: p.year,
      examSession: p.examSession,
      scheme: p.scheme,
      paperType: p.paperType,
      paperTypeLabel: p.paperTypeLabel,
      origin: 'vtu_circle',
      sourceLabel: 'VTU Circle',
      sourcePageUrl: p.sourcePageUrl,
      sha256: p.sha256 || prev?.sha256,
      fileSizeBytes: p.fileSizeBytes || prev?.fileSizeBytes,
      pageCount: p.pageCount || prev?.pageCount,
      pdfUrl: `/api/exam-intelligence/pdf/pyq/${encodeURIComponent(p.id)}`,
      downloadFileName: `${p.subjectCode}_${safeSession || 'VTU'}_PYQ.pdf`,
      processingStatus:
        prev?.processingStatus ||
        (p.downloadStatus === 'failed' || p.downloadStatus === 'non_pdf' ? 'download_failed' : 'pending'),
      processingNote: prev?.processingNote || p.failureReason,
      detectedSubjectCode: prev?.detectedSubjectCode,
      detectedSubjectTitle: prev?.detectedSubjectTitle,
      extractedQuestionCount: prev?.extractedQuestionCount ?? 0,
      extractedAt: prev?.extractedAt,
    });
  }

  for (const u of studentUploads) {
    const prev = prevPapersById.get(u.id);
    records.push({
      id: u.id,
      subjectCode: u.subjectCode,
      normalizedCode: u.normalizedCode,
      subjectName: u.subjectName,
      paperTitle: u.paperTitle,
      year: u.year,
      examSession: u.examSession,
      scheme: u.scheme,
      paperType: u.paperType,
      paperTypeLabel: u.paperTypeLabel,
      origin: 'student_upload',
      sourceLabel: 'Student Upload',
      uploadedBy: u.uploadedBy,
      uploadedAt: u.uploadedAt,
      sha256: u.sha256,
      fileSizeBytes: u.fileSizeBytes,
      pageCount: u.pageCount,
      pdfUrl: `/api/exam-intelligence/subject/${encodeURIComponent(normalizedCode)}/pdf/${encodeURIComponent(u.id)}`,
      downloadFileName: u.originalFileName || `${u.subjectCode}_${u.examSession.replace(/[^A-Za-z0-9]+/g, '_')}.pdf`,
      processingStatus: prev?.processingStatus || 'pending',
      processingNote: prev?.processingNote,
      detectedSubjectCode: u.detectedSubjectCode,
      detectedSubjectTitle: u.detectedSubjectTitle,
      extractedQuestionCount: prev?.extractedQuestionCount ?? 0,
      extractedAt: prev?.extractedAt,
    });
  }

  return records.sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.id.localeCompare(b.id));
}

function buildLiveSchemeInventory(
  catalogSchemes: Awaited<ReturnType<typeof getCatalogRecordsForSubject>>['schemes'],
  prevSchemesById: Map<string, SubjectMatchedScheme>
): SubjectMatchedScheme[] {
  return catalogSchemes
    .map((s) => {
      const prev = prevSchemesById.get(s.id);
      return {
        id: s.id,
        subjectCode: s.subjectCode,
        subjectName: s.subjectName,
        fileName: s.fileName,
        scheme: s.scheme,
        year: s.year,
        examSession: s.examSession,
        downloadStatus: s.downloadStatus,
        pageCount: s.pageCount || prev?.pageCount,
        sha256: s.sha256 || prev?.sha256,
        pdfUrl: `/api/exam-intelligence/pdf/scheme/${encodeURIComponent(s.id)}`,
        downloadFileName: s.fileName.replace(/[^A-Za-z0-9._-]/g, '_'),
        sourcePageUrl: s.sourcePageUrl,
        isScannedPdf: prev?.isScannedPdf ?? true,
        extractedRubricCount: prev?.extractedRubricCount ?? 0,
        rubricSnippets: prev?.rubricSnippets ?? [],
      };
    })
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
}

/**
 * Retrieves the complete subject workspace dataset (all papers + matched schemes + persisted analysis if any).
 */
export async function getSubjectDataset(rawCode: string): Promise<SubjectAnalysisDataset> {
  const normalizedCode = assertValidSubjectCode(rawCode);
  const { pyqs, schemes } = await getCatalogRecordsForSubject(normalizedCode);
  const studentUploads = loadStudentUploads(normalizedCode);
  const persisted = loadPersistedAnalysis(normalizedCode);
  const parsedMeta = parseVtuSubjectMetadata({ rawCode: normalizedCode });

  const prevPapersById = new Map((persisted?.papers || []).map((p) => [p.id, p]));
  const prevSchemesById = new Map((persisted?.schemes || []).map((s) => [s.id, s]));

  const papers = buildLivePaperInventory(normalizedCode, pyqs, studentUploads, prevPapersById);
  const matchedSchemes = buildLiveSchemeInventory(schemes, prevSchemesById);

  const analyzedCount = papers.filter((p) => p.processingStatus === 'analyzed').length;
  const mismatchCount = papers.filter((p) => p.processingStatus === 'subject_mismatch').length;
  const scannedCount = papers.filter((p) => p.processingStatus === 'scanned_unreadable').length;
  const failedOtherCount = papers.filter(
    (p) => p.processingStatus === 'download_failed' || p.processingStatus === 'extraction_failed'
  ).length;
  const excludedParts: string[] = [];
  if (mismatchCount > 0) excludedParts.push(`${mismatchCount} wrong-subject`);
  if (scannedCount > 0) excludedParts.push(`${scannedCount} scanned/unreadable`);
  if (failedOtherCount > 0) excludedParts.push(`${failedOtherCount} failed`);
  const honestStage =
    persisted && persisted.currentVersion > 0
      ? excludedParts.length > 0
        ? `Partial analysis V${persisted.currentVersion}: ${analyzedCount}/${papers.length} analyzed (${excludedParts.join(', ')})`
        : `Analysis V${persisted.currentVersion} complete (${analyzedCount}/${papers.length} analyzed)`
      : 'Ready to analyze';

  const liveProgress: SubjectAnalysisProgress = activeAnalysisProgress.get(normalizedCode) || {
    inProgress: false,
    stage: honestStage,
    processedPapers: analyzedCount,
    totalPapers: papers.length,
  };

  if (persisted) {
    // Reconcile paper/scheme counts in case new papers exist
    const analytics = computeSubjectQuestionAnalytics(
      papers,
      persisted.extractedQuestions,
      persisted.repeatedClusters
    );
    return {
      ...persisted,
      papers,
      schemes: matchedSchemes,
      analytics,
      progress: liveProgress,
      status: liveProgress.inProgress ? 'analyzing' : persisted.status,
    };
  }

  return {
    subjectCode: pyqs[0]?.subjectCode || schemes[0]?.subjectCode || normalizedCode,
    normalizedCode,
    subjectName: parsedMeta.subjectName,
    branch: parsedMeta.branch,
    semester: parsedMeta.semester,
    primaryScheme: pyqs[0]?.scheme || schemes[0]?.scheme || parsedMeta.scheme,
    currentVersion: 0,
    lastAnalyzedAt: null,
    status: liveProgress.inProgress ? 'analyzing' : 'not_analyzed',
    progress: liveProgress,
    papers,
    schemes: matchedSchemes,
    extractedQuestions: [],
    repeatedClusters: [],
    importantQuestions: [],
    analytics: computeSubjectQuestionAnalytics(papers, [], []),
    versionHistory: [],
    generatedPapers: [],
  };
}

/**
 * Runs the centralized subject-wise analysis pipeline across EVERY matching paper for the selected subject
 * (all VTU Circle PYQs + all student-uploaded papers + matching VTU Sync Schemes of Evaluation).
 * Reuses per-SHA-256 cached extractions for unchanged PDFs, while always regenerating complete subject-level
 * repeated clusters, important questions, analytics, and versioned snapshot.
 */
export async function analyzeSubjectCollection(
  rawCode: string,
  options?: { triggerReason?: string; forceReextract?: boolean }
): Promise<SubjectAnalysisDataset> {
  const normalizedCode = assertValidSubjectCode(rawCode);

  const inFlight = activeAnalysisPromises.get(normalizedCode);
  if (inFlight && !options?.forceReextract) {
    return inFlight;
  }

  const runPromise = (async (): Promise<SubjectAnalysisDataset> => {
    const { pyqs, schemes } = await getCatalogRecordsForSubject(normalizedCode);
    const studentUploads = loadStudentUploads(normalizedCode);
    const prevDataset = loadPersistedAnalysis(normalizedCode);
    const parsedMeta = parseVtuSubjectMetadata({ rawCode: normalizedCode });

    const prevPapersById = new Map((prevDataset?.papers || []).map((p) => [p.id, p]));
    const prevSchemesById = new Map((prevDataset?.schemes || []).map((s) => [s.id, s]));

    const papers = buildLivePaperInventory(normalizedCode, pyqs, studentUploads, prevPapersById);
    const matchedSchemes = buildLiveSchemeInventory(schemes, prevSchemesById);

    const setProgress = (stage: string, processedPapers: number, currentPaperLabel?: string) => {
      activeAnalysisProgress.set(normalizedCode, {
        inProgress: true,
        stage,
        processedPapers,
        totalPapers: papers.length,
        currentPaperLabel,
      });
    };

    setProgress('Retrieving and verifying question paper PDFs…', 0);

    const allExtractedQuestions: ExtractedExamQuestion[] = [];
    let resolvedSubjectTitle = prevDataset?.subjectName || parsedMeta.subjectName;
    let processedCount = 0;

    for (const paper of papers) {
      setProgress(
        `Extracting questions (${processedCount + 1}/${papers.length})…`,
        processedCount,
        `${paper.paperTitle} · ${paper.examSession}`
      );

      let pdfBuffer: Buffer | null = null;
      let sha256 = paper.sha256 || '';

      if (paper.origin === 'vtu_circle') {
        const fetched = await getVerifiedCatalogPdf('pyq', paper.id);
        if (fetched.ok === false) {
          paper.processingStatus = 'download_failed';
          paper.processingNote = fetched.error;
          paper.extractedQuestionCount = 0;
          processedCount += 1;
          continue;
        }
        pdfBuffer = fetched.buffer;
        sha256 = fetched.sha256;
        paper.sha256 = sha256;
        paper.pageCount = fetched.pageCount;
        paper.fileSizeBytes = fetched.buffer.length;
      } else {
        const uploadMeta = studentUploads.find((u) => u.id === paper.id);
        const safePath = resolveCachedPdfPath(uploadMeta?.cachedPdfFile);
        if (!uploadMeta || !safePath || !fs.existsSync(safePath)) {
          paper.processingStatus = 'download_failed';
          paper.processingNote = 'Uploaded PDF file could not be located in persistent storage.';
          paper.extractedQuestionCount = 0;
          processedCount += 1;
          continue;
        }
        pdfBuffer = fs.readFileSync(safePath);
        sha256 = uploadMeta.sha256;
        paper.sha256 = sha256;
        paper.pageCount = uploadMeta.pageCount;
        paper.fileSizeBytes = pdfBuffer.length;
      }

      try {
        const extraction = await extractStructuredPdfText(pdfBuffer, sha256, {
          maxPages: 10,
          forceReextract: options?.forceReextract,
        });

        paper.pageCount = extraction.pageCount;
        paper.extractedAt = extraction.extractedAt;

        if (extraction.isScanned) {
          paper.processingStatus = 'scanned_unreadable';
          paper.processingNote = `Scanned/image-only PDF (${extraction.pageCount} page${extraction.pageCount === 1 ? '' : 's'}) without a selectable text layer; excluded from text extraction to avoid fabricated questions.`;
          paper.extractedQuestionCount = 0;
          processedCount += 1;
          continue;
        }

        const headerMeta = detectPdfHeaderMetadata(extraction.rawText, paper.downloadFileName);
        paper.detectedSubjectCode = headerMeta.detectedSubjectCode;
        paper.detectedSubjectTitle = headerMeta.detectedSubjectTitle;

        // Strict content-level subject isolation (catches real misfiled VTU Circle PDFs like vc-500!)
        const subjectCheck = checkSubjectCodeMatch(normalizedCode, headerMeta.detectedSubjectCode);
        if (!subjectCheck.matches) {
          paper.processingStatus = 'subject_mismatch';
          paper.processingNote = `${subjectCheck.reason} Excluded from ${normalizedCode} analysis to maintain strict subject isolation.`;
          paper.extractedQuestionCount = 0;
          processedCount += 1;
          continue;
        }

        if (
          headerMeta.detectedSubjectTitle &&
          headerMeta.detectedSubjectTitle.length >= 6 &&
          (resolvedSubjectTitle.includes('(') || resolvedSubjectTitle === normalizedCode)
        ) {
          resolvedSubjectTitle = headerMeta.detectedSubjectTitle;
        }

        const questions = parseVtuQuestionPaperText(extraction.rawText, {
          paperId: paper.id,
          subjectCode: normalizedCode,
          paperTitle: paper.paperTitle,
          year: paper.year ?? headerMeta.detectedYear,
          examSession: paper.examSession,
          scheme: paper.scheme,
          paperOrigin: paper.origin,
        });

        if (questions.length === 0) {
          paper.processingStatus = 'extraction_failed';
          paper.processingNote =
            'Selectable text was found, but standard VTU question numbering (Q.1–Q.10) could not be parsed cleanly from this document.';
          paper.extractedQuestionCount = 0;
          processedCount += 1;
          continue;
        }

        paper.processingStatus = 'analyzed';
        paper.processingNote = `Extracted ${questions.length} structured question${questions.length === 1 ? '' : 's'} across ${extraction.pageCount} page${extraction.pageCount === 1 ? '' : 's'}.`;
        paper.extractedQuestionCount = questions.length;
        allExtractedQuestions.push(...questions);
      } catch (err) {
        paper.processingStatus = 'extraction_failed';
        paper.processingNote =
          err instanceof Error ? `PDF text extraction error: ${err.message}` : 'PDF text extraction failed.';
        paper.extractedQuestionCount = 0;
      }

      processedCount += 1;
    }

    // Retrieve & verify matching VTU Sync Schemes of Evaluation (up to 4 latest schemes)
    setProgress('Integrating VTU Sync Schemes of Evaluation…', processedCount);
    for (const scheme of matchedSchemes.slice(0, 4)) {
      try {
        const fetched = await getVerifiedCatalogPdf('scheme', scheme.id);
        if (fetched.ok) {
          scheme.downloadStatus = 'verified';
          scheme.pageCount = fetched.pageCount;
          scheme.sha256 = fetched.sha256;
          const schemeText = await extractStructuredPdfText(fetched.buffer, fetched.sha256, {
            maxPages: 4,
            forceReextract: false,
          });
          scheme.isScannedPdf = schemeText.isScanned;
          if (!schemeText.isScanned) {
            const rubricLines = cleanVtuPdfText(schemeText.rawText)
              .split('\n')
              .filter((l) => /\b(\d+\s*M|\d+\s*Marks?|Q\.?\d+|Module)/i.test(l) && l.length >= 12)
              .slice(0, 12);
            scheme.rubricSnippets = rubricLines;
            scheme.extractedRubricCount = rubricLines.length;
          } else {
            scheme.rubricSnippets = [];
            scheme.extractedRubricCount = 0;
          }
        }
      } catch {
        // Keep honest scheme status if VTU Sync upstream is unavailable
      }
    }

    // Run centralized subject-level synthesis over the COMPLETE question dataset
    setProgress('Computing repeated clusters, priority tiers & analytics…', processedCount);

    const analyzedPapers = papers.filter((p) => p.processingStatus === 'analyzed');
    const failedPapers = papers.filter((p) => p.processingStatus !== 'analyzed' && p.processingStatus !== 'pending');

    const repeatedClusters = clusterSubjectQuestions(allExtractedQuestions, 2);
    const importantQuestions = buildSubjectImportantQuestions(
      allExtractedQuestions,
      repeatedClusters,
      matchedSchemes,
      analyzedPapers.length
    );
    const analytics = computeSubjectQuestionAnalytics(papers, allExtractedQuestions, repeatedClusters);

    const nextVersion = (prevDataset?.currentVersion ?? 0) + 1;
    const nowIso = new Date().toISOString();

    const prevAnalyzedCount = prevDataset?.versionHistory[0]?.analyzedPaperCount ?? 0;
    const prevQCount = prevDataset?.versionHistory[0]?.extractedQuestionCount ?? 0;
    const prevClusterCount = prevDataset?.versionHistory[0]?.repeatedClusterCount ?? 0;

    let changesSummary = `Initial V1 baseline built from ${analyzedPapers.length} analyzed paper(s) (${allExtractedQuestions.length} questions, ${repeatedClusters.length} repeated clusters).`;
    if (nextVersion > 1) {
      const pDelta = analyzedPapers.length - prevAnalyzedCount;
      const qDelta = allExtractedQuestions.length - prevQCount;
      const cDelta = repeatedClusters.length - prevClusterCount;
      const sign = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
      changesSummary = `Reanalyzed complete ${normalizedCode} collection: ${sign(pDelta)} paper(s), ${sign(qDelta)} questions, ${sign(cDelta)} repeated clusters compared to V${nextVersion - 1}.`;
    }

    const versionEntry: SubjectAnalysisVersionEntry = {
      version: nextVersion,
      analyzedAt: nowIso,
      totalPapersAvailable: papers.length,
      analyzedPaperCount: analyzedPapers.length,
      failedPaperCount: failedPapers.length,
      extractedQuestionCount: allExtractedQuestions.length,
      repeatedClusterCount: repeatedClusters.length,
      importantQuestionCount: importantQuestions.length,
      sourcePaperIds: analyzedPapers.map((p) => p.id),
      failedPaperIds: failedPapers.map((p) => p.id),
      triggerReason: options?.triggerReason || (nextVersion === 1 ? 'Initial subject analysis' : 'Complete collection reanalysis'),
      changesSummary,
    };

    const mismatchCount = papers.filter((p) => p.processingStatus === 'subject_mismatch').length;
    const scannedCount = papers.filter((p) => p.processingStatus === 'scanned_unreadable').length;
    const failedOtherCount = papers.filter(
      (p) => p.processingStatus === 'download_failed' || p.processingStatus === 'extraction_failed'
    ).length;
    const excludedParts: string[] = [];
    if (mismatchCount > 0) excludedParts.push(`${mismatchCount} wrong-subject`);
    if (scannedCount > 0) excludedParts.push(`${scannedCount} scanned/unreadable`);
    if (failedOtherCount > 0) excludedParts.push(`${failedOtherCount} failed`);

    const dataset: SubjectAnalysisDataset = {
      subjectCode: papers[0]?.subjectCode || matchedSchemes[0]?.subjectCode || normalizedCode,
      normalizedCode,
      subjectName: resolvedSubjectTitle,
      branch: parsedMeta.branch,
      semester: parsedMeta.semester,
      primaryScheme: papers[0]?.scheme || matchedSchemes[0]?.scheme || parsedMeta.scheme,
      currentVersion: nextVersion,
      lastAnalyzedAt: nowIso,
      status: failedPapers.length > 0 && analyzedPapers.length > 0 ? 'partial' : 'ready',
      progress: {
        inProgress: false,
        stage:
          excludedParts.length > 0
            ? `Partial analysis V${nextVersion}: ${analyzedPapers.length}/${papers.length} analyzed (${excludedParts.join(', ')})`
            : `Analysis V${nextVersion} complete (${analyzedPapers.length}/${papers.length} analyzed)`,
        processedPapers: analyzedPapers.length,
        totalPapers: papers.length,
      },
      papers,
      schemes: matchedSchemes,
      extractedQuestions: allExtractedQuestions,
      repeatedClusters,
      importantQuestions,
      analytics,
      versionHistory: [versionEntry, ...(prevDataset?.versionHistory || [])].slice(0, 20),
      generatedPapers: prevDataset?.generatedPapers || [],
    };

    savePersistedAnalysis(dataset);
    return dataset;
  })();

  activeAnalysisPromises.set(normalizedCode, runPromise);
  try {
    return await runPromise;
  } finally {
    activeAnalysisPromises.delete(normalizedCode);
    activeAnalysisProgress.delete(normalizedCode);
  }
}

export interface StudentUploadResult {
  ok: true;
  uploadedPaper: SubjectPaperRecord;
  dataset: SubjectAnalysisDataset;
  message: string;
}

export interface StudentUploadError {
  ok: false;
  status: number;
  code:
    | 'INVALID_PDF'
    | 'FILE_TOO_LARGE'
    | 'DUPLICATE_PAPER'
    | 'SUBJECT_MISMATCH'
    | 'EXTRACTION_FAILED';
  error: string;
  detectedSubjectCode?: string | null;
  detectedSubjectTitle?: string | null;
  selectedSubjectCode?: string;
}

/**
 * Student Upload ("Add Missing Question Paper"):
 * 1. Validates PDF binary (%PDF-, %%EOF, pdf-lib parse, size limit)
 * 2. Extracts text & identifies subject code, year, session, scheme
 * 3. Rejects with explicit SUBJECT_MISMATCH if PDF belongs to another subject
 * 4. Checks SHA-256 and paper-level duplicates
 * 5. Persists original PDF immutably (never overwrites existing PDFs)
 * 6. Triggers COMPLETE subject reanalysis across ALL papers (previous + new upload), bumping version V(n) -> V(n+1)!
 */
export async function uploadMissingSubjectPaper(params: {
  selectedSubjectCode: string;
  fileBuffer: Buffer;
  originalFileName: string;
  uploadedBy: string;
  examSessionHint?: string;
  yearHint?: number | null;
  schemeHint?: string;
  paperTypeLabelHint?: string;
}): Promise<StudentUploadResult | StudentUploadError> {
  const normalizedCode = assertValidSubjectCode(params.selectedSubjectCode);

  if (!params.fileBuffer || params.fileBuffer.length < 100) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PDF',
      error: 'Uploaded file is empty or too small to be a valid PDF question paper.',
    };
  }
  if (params.fileBuffer.length > MAX_STUDENT_UPLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      code: 'FILE_TOO_LARGE',
      error: 'Uploaded PDF exceeds the 25 MB limit for individual question papers.',
    };
  }

  // Verify %PDF- header + %%EOF trailer
  const head = params.fileBuffer.subarray(0, 32).toString('latin1');
  const sigOffset = head.indexOf('%PDF-');
  if (sigOffset === -1) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PDF',
      error: 'Uploaded file is not a valid PDF document (missing %PDF- signature).',
    };
  }
  const alignedBuf = sigOffset > 0 ? params.fileBuffer.subarray(sigOffset) : params.fileBuffer;
  const tail = alignedBuf.subarray(Math.max(0, alignedBuf.length - 2048)).toString('latin1');
  if (!tail.includes('%%EOF')) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PDF',
      error: 'Uploaded PDF appears truncated or corrupted (missing %%EOF trailer).',
    };
  }

  // Verify structural readability with pdf-lib
  let pageCount = 1;
  try {
    const pdfDoc = await PDFDocument.load(alignedBuf, { ignoreEncryption: true, updateMetadata: false });
    pageCount = pdfDoc.getPageCount();
    if (pageCount < 1) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_PDF',
        error: 'Uploaded PDF contains zero readable pages.',
      };
    }
  } catch {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PDF',
      error: 'Uploaded PDF could not be opened due to corrupted structure or unsupported encryption.',
    };
  }

  const sha256 = crypto.createHash('sha256').update(alignedBuf).digest('hex');

  // Check exact SHA-256 duplicates across VTU Circle catalog + existing student uploads for this subject
  const currentDataset = await getSubjectDataset(normalizedCode);
  const hashDuplicate = currentDataset.papers.find((p) => p.sha256 && p.sha256 === sha256);
  if (hashDuplicate) {
    return {
      ok: false,
      status: 409,
      code: 'DUPLICATE_PAPER',
      error: `Duplicate paper detected (identical SHA-256 ${sha256.slice(0, 12)}…) — already exists in ${normalizedCode} as "${hashDuplicate.paperTitle}" (${hashDuplicate.examSession}).`,
    };
  }

  // Extract full text & verify subject ownership
  let extraction: CachedPdfExtraction;
  try {
    extraction = await extractStructuredPdfText(alignedBuf, sha256, { maxPages: 12, forceReextract: true });
  } catch (err) {
    return {
      ok: false,
      status: 422,
      code: 'EXTRACTION_FAILED',
      error: `Could not extract text from uploaded PDF: ${err instanceof Error ? err.message : 'Unknown error'}.`,
    };
  }

  if (extraction.isScanned) {
    return {
      ok: false,
      status: 422,
      code: 'EXTRACTION_FAILED',
      error:
        'Uploaded PDF appears to be an image-only scan without a selectable text layer. Please upload a text-selectable VTU question paper PDF and retry.',
    };
  }

  const headerMeta = detectPdfHeaderMetadata(extraction.rawText, params.originalFileName);
  const subjectCheck = checkSubjectCodeMatch(normalizedCode, headerMeta.detectedSubjectCode);
  if (!subjectCheck.matches) {
    return {
      ok: false,
      status: 422,
      code: 'SUBJECT_MISMATCH',
      error: `Subject Mismatch: This PDF belongs to ${headerMeta.detectedSubjectCode}${
        headerMeta.detectedSubjectTitle ? ` (${headerMeta.detectedSubjectTitle})` : ''
      }, not the currently selected subject ${normalizedCode}. Switch to ${headerMeta.detectedSubjectCode} to upload it there.`,
      detectedSubjectCode: headerMeta.detectedSubjectCode,
      detectedSubjectTitle: headerMeta.detectedSubjectTitle,
      selectedSubjectCode: normalizedCode,
    };
  }

  const examSession =
    (params.examSessionHint || '').trim() ||
    headerMeta.detectedExamSession ||
    'Student Uploaded Session';
  const year =
    typeof params.yearHint === 'number' && params.yearHint >= 2010 && params.yearHint <= 2035
      ? params.yearHint
      : headerMeta.detectedYear;
  const scheme =
    (params.schemeHint || '').trim() ||
    headerMeta.detectedScheme ||
    normalizeSchemeLabel('', normalizedCode, extraction.rawText);
  const paperTypeLabel =
    (params.paperTypeLabelHint || '').trim() ||
    (headerMeta.isModelPaper ? 'Model Paper' : 'Previous Paper');

  const parsedQuestions = parseVtuQuestionPaperText(extraction.rawText, {
    paperId: 'preview-check',
    subjectCode: normalizedCode,
    paperTitle: params.originalFileName,
    year,
    examSession,
    scheme,
    paperOrigin: 'student_upload',
  });

  if (parsedQuestions.length === 0) {
    return {
      ok: false,
      status: 422,
      code: 'EXTRACTION_FAILED',
      error:
        'Readable PDF text was found, but no VTU question items (e.g., Q.1 a., Q.2 b.) could be extracted. Verify that the uploaded PDF is a valid question paper and retry.',
    };
  }

  // Paper-level duplicate check: if >= 80% of extracted normalized questions already exist in a single paper of this subject
  if (currentDataset.extractedQuestions.length > 0) {
    const newNormSet = new Set(parsedQuestions.map((q) => q.normalizedText));
    const byPaperId = new Map<string, Set<string>>();
    for (const q of currentDataset.extractedQuestions) {
      const set = byPaperId.get(q.paperId) || new Set<string>();
      set.add(q.normalizedText);
      byPaperId.set(q.paperId, set);
    }
    for (const [existingPaperId, existingSet] of byPaperId.entries()) {
      let overlap = 0;
      for (const txt of newNormSet) {
        if (existingSet.has(txt)) overlap += 1;
      }
      const ratio = overlap / Math.max(1, newNormSet.size);
      if (ratio >= 0.8) {
        const matchPaper = currentDataset.papers.find((p) => p.id === existingPaperId);
        return {
          ok: false,
          status: 409,
          code: 'DUPLICATE_PAPER',
          error: `Duplicate question paper content detected (${Math.round(ratio * 100)}% identical questions to "${matchPaper?.paperTitle || existingPaperId}").`,
        };
      }
    }
  }

  // Store original PDF immutably by SHA-256 (never overwrite existing files)
  ensureDirs();
  const cachedPdfFile = `${sha256}.pdf`;
  const targetPdfPath = resolveCachedPdfPath(cachedPdfFile);
  if (!targetPdfPath) {
    return {
      ok: false,
      status: 500,
      code: 'EXTRACTION_FAILED',
      error: 'Unable to compute safe persistent storage path for uploaded PDF.',
    };
  }
  if (!fs.existsSync(targetPdfPath)) {
    const tmpPath = `${targetPdfPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, alignedBuf);
    fs.renameSync(tmpPath, targetPdfPath);
  }

  const parsedMeta = parseVtuSubjectMetadata({ rawCode: normalizedCode });
  const uploadId = `stu-${normalizedCode.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const cleanTitle =
    params.originalFileName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() ||
    `${normalizedCode} — ${examSession}`;

  const newUpload: StoredStudentUploadPaper = {
    id: uploadId,
    subjectCode: normalizedCode,
    normalizedCode,
    subjectName: headerMeta.detectedSubjectTitle || currentDataset.subjectName || parsedMeta.subjectName,
    paperTitle: `${cleanTitle} (${examSession})`,
    year,
    examSession,
    scheme,
    paperType: headerMeta.isModelPaper ? 'model' : 'previous',
    paperTypeLabel,
    uploadedBy: params.uploadedBy || 'Student',
    uploadedAt: new Date().toISOString(),
    sha256,
    cachedPdfFile,
    fileSizeBytes: alignedBuf.length,
    pageCount,
    originalFileName: path.basename(params.originalFileName).replace(/[^A-Za-z0-9._-]/g, '_'),
    detectedSubjectCode: headerMeta.detectedSubjectCode,
    detectedSubjectTitle: headerMeta.detectedSubjectTitle,
  };

  const existingUploads = loadStudentUploads(normalizedCode);
  existingUploads.unshift(newUpload);
  saveStudentUploads(normalizedCode, existingUploads);

  // CRITICAL REQUIREMENT: Rerun COMPLETE subject analysis across ALL papers (previous + uploaded)!
  const updatedDataset = await analyzeSubjectCollection(normalizedCode, {
    triggerReason: `Student uploaded missing paper: ${newUpload.paperTitle} (${parsedQuestions.length} questions extracted)`,
    forceReextract: false,
  });

  const uploadedPaperRecord =
    updatedDataset.papers.find((p) => p.id === uploadId) || updatedDataset.papers[0];

  return {
    ok: true,
    uploadedPaper: uploadedPaperRecord,
    dataset: updatedDataset,
    message: `Added "${newUpload.paperTitle}" (${parsedQuestions.length} questions) and regenerated ${normalizedCode} Analysis V${updatedDataset.currentVersion} across all ${updatedDataset.analytics.totalPapersAnalyzed} analyzed papers.`,
  };
}

/**
 * Serves a student-uploaded PDF binary safely from persistent SHA-256 storage.
 */
export function getStudentUploadedPdf(
  rawCode: string,
  paperId: string
):
  | { ok: true; buffer: Buffer; fileName: string; sha256: string; pageCount: number }
  | { ok: false; status: number; error: string } {
  let normalizedCode: string;
  try {
    normalizedCode = assertValidSubjectCode(rawCode);
  } catch {
    return { ok: false, status: 400, error: 'Invalid subject code.' };
  }

  const uploads = loadStudentUploads(normalizedCode);
  const record = uploads.find((u) => u.id === paperId);
  if (!record) {
    return { ok: false, status: 404, error: 'Uploaded question paper not found.' };
  }

  const safePath = resolveCachedPdfPath(record.cachedPdfFile);
  if (!safePath || !fs.existsSync(safePath)) {
    return { ok: false, status: 404, error: 'Stored PDF binary not found on disk.' };
  }

  const buffer = fs.readFileSync(safePath);
  if (buffer.length < 100 || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    return { ok: false, status: 502, error: 'Stored PDF failed signature verification.' };
  }

  return {
    ok: true,
    buffer,
    fileName: record.originalFileName || `${record.subjectCode}_${record.id}.pdf`,
    sha256: record.sha256,
    pageCount: record.pageCount,
  };
}

/**
 * Generates an AI/dataset-grounded VTU Question Paper strictly from the subject's centralized analyzed dataset.
 * Never operates independently of the central subject analysis engine!
 */
export async function generateSubjectPaper(params: {
  subjectCode: string;
  options: GroundedPaperGenerationOptions;
  geminiClient: GoogleGenAI | null;
}): Promise<{ paper: SubjectGeneratedPaper; dataset: SubjectAnalysisDataset }> {
  const normalizedCode = assertValidSubjectCode(params.subjectCode);
  let dataset = await getSubjectDataset(normalizedCode);

  // Always ensure the subject's complete paper collection has been analyzed first
  if (dataset.currentVersion === 0 || dataset.extractedQuestions.length === 0) {
    dataset = await analyzeSubjectCollection(normalizedCode, {
      triggerReason: 'Auto-triggered before grounded AI Paper Generation',
    });
  }

  const basePaper = buildGroundedSubjectPaper(dataset, params.options);

  // If server-side Gemini API is configured and mode is 'predicted' or 'model', enrich question variations while preserving VTU structure & exact marks
  if (params.geminiClient && dataset.extractedQuestions.length >= 4 && (params.options.mode === 'predicted' || params.options.mode === 'custom')) {
    try {
      const topRepeatedSummary = dataset.repeatedClusters
        .slice(0, 12)
        .map((c) => `[M${c.moduleNumber ?? '?'}] ${c.canonicalTopic} (asked ${c.frequency}x, avg ${c.averageMarks ?? 10}M): ${c.representativeQuestion}`)
        .join('\n');

      const prompt = [
        `You are a VTU examination paper setter for ${dataset.subjectCode} — ${dataset.subjectName} (${dataset.primaryScheme}).`,
        `Based ONLY on the following historically extracted questions from ${dataset.analytics.totalPapersAnalyzed} real papers (Analysis V${dataset.currentVersion}):`,
        topRepeatedSummary,
        `Refine the question wording of the following structured JSON sections for a "${basePaper.modeLabel}" while keeping the EXACT same module numbers, optionA/optionB structure, part counts, and marks values.`,
        `Current sections JSON:`,
        JSON.stringify(basePaper.sections),
      ].join('\n\n');

      const response = await params.geminiClient.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    moduleNumber: { type: Type.INTEGER },
                    moduleTitle: { type: Type.STRING },
                    optionA: {
                      type: Type.OBJECT,
                      properties: {
                        questionNumber: { type: Type.STRING },
                        parts: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              label: { type: Type.STRING },
                              text: { type: Type.STRING },
                              marks: { type: Type.INTEGER },
                              bloomLevel: { type: Type.STRING },
                              historicalBasis: { type: Type.STRING },
                              isPredicted: { type: Type.BOOLEAN },
                              expectedKey: { type: Type.STRING },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });

      const parsed = JSON.parse((response.text || '{}').trim()) as {
        sections?: SubjectGeneratedPaper['sections'];
      };
      if (Array.isArray(parsed.sections) && parsed.sections.length === basePaper.sections.length) {
        // Merge refined optionA wording while preserving deterministic optionB and exact marks integrity
        basePaper.sections = basePaper.sections.map((sec, idx) => {
          const aiSec = parsed.sections?.[idx];
          if (aiSec && aiSec.optionA && Array.isArray(aiSec.optionA.parts) && aiSec.optionA.parts.length === sec.optionA.parts.length) {
            return {
              ...sec,
              moduleTitle: aiSec.moduleTitle || sec.moduleTitle,
              optionA: {
                ...sec.optionA,
                parts: sec.optionA.parts.map((origPart, pIdx) => ({
                  ...origPart,
                  text: aiSec.optionA.parts[pIdx]?.text?.trim() || origPart.text,
                  expectedKey: params.options.includeAnswerKey
                    ? aiSec.optionA.parts[pIdx]?.expectedKey?.trim() || origPart.expectedKey
                    : undefined,
                })),
              },
            };
          }
          return sec;
        });
        basePaper.aiSource = 'gemini';
        basePaper.modelUsed = 'gemini-4-hydrogen (Grounded on Central Analysis)';
      }
    } catch {
      // Gracefully retain deterministic dataset-grounded paper
    }
  }

  dataset.generatedPapers = [basePaper, ...(dataset.generatedPapers || [])].slice(0, 12);
  savePersistedAnalysis(dataset);

  return { paper: basePaper, dataset };
}
