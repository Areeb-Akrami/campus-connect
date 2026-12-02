import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import type {
  CatalogPyqRecord,
  CatalogSchemeRecord,
  ExamCatalogSyncMode,
  ExamSourceProvider,
  ExamSyncHistoryEntry,
  PaginatedCatalogResponse,
  SourcePipelineStats,
} from '../types/campus';
import {
  computeSourceStats,
  filterAndPaginateCatalog,
  isPermittedRedirectUrl,
  mapVtuCircleAjaxItem,
  mapVtuSyncRawItem,
  matchSchemeForPyq,
  normalizeAndValidateDownloadUrl,
  parseVtuSubjectMetadata,
  parseVtuSyncHtml,
  toSchemeSummary,
  VTU_CIRCLE_AJAX_URL,
  VTU_CIRCLE_ARCHIVE_URL,
  VTU_SYNC_ARCHIVE_URL,
  type CatalogQueryFilters,
  type VtuCircleAjaxItem,
} from './examCatalogLogic';

const CATALOG_DIR = path.resolve(process.cwd(), '.data', 'exam-intelligence');
const CATALOG_FILE = path.join(CATALOG_DIR, 'catalog.json');
const PDF_STORE_DIR = path.join(CATALOG_DIR, 'pdfs');

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 CampusConnectAcademicSync/2.0';

const MAX_PDF_BYTES = 60 * 1024 * 1024; // 60 MB safety cap per individual exam PDF
const REQUEST_TIMEOUT_MS = 25_000;

interface PersistedCatalogData {
  version: number;
  pyqs: CatalogPyqRecord[];
  schemes: CatalogSchemeRecord[];
  sourceMeta: {
    vtu_circle: {
      sourcePagesDiscovered: number;
      lastSuccessfulSyncAt: string | null;
      lastMessage: string;
    };
    vtu_sync: {
      sourcePagesDiscovered: number;
      lastSuccessfulSyncAt: string | null;
      lastMessage: string;
    };
  };
  syncHistory: ExamSyncHistoryEntry[];
}

interface ActiveWorkerState {
  inProgress: boolean;
  mode: ExamCatalogSyncMode | null;
  processed: number;
  total: number;
}

const workerState: Record<ExamSourceProvider, ActiveWorkerState> = {
  vtu_circle: { inProgress: false, mode: null, processed: 0, total: 0 },
  vtu_sync: { inProgress: false, mode: null, processed: 0, total: 0 },
};

let catalogCache: PersistedCatalogData | null = null;
let autoDiscoveryAttempted = false;
let activeSyncLock: Promise<{
  dashboard: AdminExamDashboardPayload;
  summaryMessage: string;
}> | null = null;
let autoRefreshTimer: ReturnType<typeof setInterval> | null = null;

function ensureStorageDirs(): void {
  fs.mkdirSync(CATALOG_DIR, { recursive: true });
  fs.mkdirSync(PDF_STORE_DIR, { recursive: true });
}

function createEmptyCatalog(): PersistedCatalogData {
  return {
    version: 2,
    pyqs: [],
    schemes: [],
    sourceMeta: {
      vtu_circle: {
        sourcePagesDiscovered: 0,
        lastSuccessfulSyncAt: null,
        lastMessage: 'Ready to crawl VTU Circle question paper archive.',
      },
      vtu_sync: {
        sourcePagesDiscovered: 0,
        lastSuccessfulSyncAt: null,
        lastMessage: 'Ready to crawl VTU Sync scheme of evaluation archive.',
      },
    },
    syncHistory: [],
  };
}

function loadCatalog(): PersistedCatalogData {
  if (catalogCache) return catalogCache;
  ensureStorageDirs();
  if (fs.existsSync(CATALOG_FILE)) {
    try {
      const raw = fs.readFileSync(CATALOG_FILE, 'utf8');
      const parsed = JSON.parse(raw) as PersistedCatalogData;
      if (parsed && Array.isArray(parsed.pyqs) && Array.isArray(parsed.schemes)) {
        catalogCache = parsed;
        return catalogCache;
      }
    } catch (err) {
      console.error('Failed to read exam catalog store, starting fresh:', err);
    }
  }
  catalogCache = createEmptyCatalog();
  return catalogCache;
}

function saveCatalog(data: PersistedCatalogData): void {
  ensureStorageDirs();
  const tmpFile = `${CATALOG_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data), 'utf8');
  fs.renameSync(tmpFile, CATALOG_FILE);
}

/**
 * Resolves a cached PDF path safely using strict SHA-256 filename regex + directory confinement.
 */
function resolveSafeCachedPdfPath(cachedPdfFile?: string): string | null {
  if (!cachedPdfFile || !/^[a-f0-9]{64}\.pdf$/.test(cachedPdfFile)) {
    return null;
  }
  const resolved = path.resolve(PDF_STORE_DIR, cachedPdfFile);
  if (!resolved.startsWith(PDF_STORE_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function normalizeAndVerifyPdfBuffer(rawBuf: Buffer): {
  valid: boolean;
  buffer?: Buffer;
  reason?: string;
} {
  if (rawBuf.length < 100) {
    return { valid: false, reason: 'Downloaded file is empty or too small to be a valid PDF.' };
  }
  const head = rawBuf.subarray(0, Math.min(32, rawBuf.length)).toString('latin1');
  const sigOffset = head.indexOf('%PDF-');
  if (sigOffset === -1) {
    return { valid: false, reason: 'Downloaded response is not a valid PDF file (missing %PDF- header).' };
  }
  // Ensure stored PDF always starts at exact byte offset 0 with %PDF- (required by Windows PDF viewers)
  const alignedBuf = sigOffset > 0 ? rawBuf.subarray(sigOffset) : rawBuf;

  const tailStart = Math.max(0, alignedBuf.length - 2048);
  const tail = alignedBuf.subarray(tailStart).toString('latin1');
  if (!tail.includes('%%EOF')) {
    return { valid: false, reason: 'Downloaded PDF appears truncated (missing %%EOF trailer).' };
  }

  return { valid: true, buffer: alignedBuf };
}

function isPdfBuffer(buf: Buffer): boolean {
  return normalizeAndVerifyPdfBuffer(buf).valid;
}

async function parseAndCountPdfPages(buf: Buffer): Promise<{ parseable: boolean; pageCount: number }> {
  try {
    const doc = await PDFDocument.load(buf, { ignoreEncryption: true, updateMetadata: false });
    const count = doc.getPageCount();
    if (count > 0) return { parseable: true, pageCount: count };
  } catch {
    // Some encrypted or older VTU scanned PDFs still open cleanly in PDF.js/Acrobat;
    // verify core PDF object markers (/Pages or /Root or /ObjStm) before accepting
    const latin = buf.toString('latin1');
    const hasStructure = /\/(Pages|Root|ObjStm)\b/.test(latin);
    if (hasStructure) {
      const matches = latin.match(/\/Type\s*\/Page\b(?!s)/g);
      return { parseable: true, pageCount: matches ? Math.max(1, matches.length) : 1 };
    }
    return { parseable: false, pageCount: 0 };
  }
  const matches = buf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g);
  return { parseable: true, pageCount: matches ? Math.max(1, matches.length) : 1 };
}

/**
 * Fetches an external URL while strictly verifying every redirect hop against the HTTPS allowlist.
 */
async function fetchAllowedWithRedirects(
  startUrl: string,
  maxRedirects = 6
): Promise<{ ok: boolean; status: number; buffer?: Buffer; contentType?: string; error?: string }> {
  let currentUrl = startUrl;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    if (!isPermittedRedirectUrl(currentUrl)) {
      return { ok: false, status: 403, error: `Blocked outbound URL outside permitted allowlist.` };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const resp = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/pdf,text/html,application/json,*/*;q=0.8',
        },
      });
      clearTimeout(timer);

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location) {
          return { ok: false, status: resp.status, error: `Redirect without Location header (HTTP ${resp.status}).` };
        }
        const nextUrl = new URL(location, currentUrl).toString();
        if (!isPermittedRedirectUrl(nextUrl)) {
          return {
            ok: false,
            status: 403,
            error: `Redirect target blocked by allowlist (${new URL(nextUrl).hostname}).`,
          };
        }
        currentUrl = nextUrl;
        continue;
      }

      if (!resp.ok) {
        return {
          ok: false,
          status: resp.status,
          error: `Source returned HTTP ${resp.status} ${resp.statusText || ''}`.trim(),
        };
      }

      const contentLength = Number(resp.headers.get('content-length') || 0);
      if (contentLength > MAX_PDF_BYTES) {
        return {
          ok: false,
          status: 413,
          error: `PDF exceeds maximum permitted size (${Math.round(contentLength / (1024 * 1024))} MB).`,
        };
      }

      const arrayBuf = await resp.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      if (buffer.length > MAX_PDF_BYTES) {
        return { ok: false, status: 413, error: 'Downloaded file exceeds maximum size limit.' };
      }

      return {
        ok: true,
        status: resp.status,
        buffer,
        contentType: resp.headers.get('content-type') || '',
      };
    } catch (err) {
      clearTimeout(timer);
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? `Request timed out after ${Math.round(REQUEST_TIMEOUT_MS / 1000)}s.`
          : err instanceof Error
            ? err.message
            : 'Network request failed.';
      return { ok: false, status: 502, error: msg };
    }
  }

  return { ok: false, status: 508, error: 'Too many redirects while fetching document.' };
}

/**
 * Downloads, validates (%PDF- header + page count), computes SHA-256, and deduplicates
 * the binary PDF file in persistent storage (.data/exam-intelligence/pdfs/<sha256>.pdf).
 */
async function downloadAndVerifyPdfRecord(
  record: CatalogPyqRecord | CatalogSchemeRecord
): Promise<{ ok: boolean; buffer?: Buffer; error?: string }> {
  if (record.downloadStatus === 'non_pdf') {
    return { ok: false, error: record.failureReason || 'Resource is not a PDF document.' };
  }

  // If already verified and file exists on disk, return cached buffer immediately
  const existingPath = resolveSafeCachedPdfPath(record.cachedPdfFile);
  if (record.downloadStatus === 'verified' && existingPath && fs.existsSync(existingPath)) {
    const buf = fs.readFileSync(existingPath);
    if (isPdfBuffer(buf)) {
      return { ok: true, buffer: buf };
    }
  }

  const urlCheck = normalizeAndValidateDownloadUrl(record.originalPdfUrl);
  if (!urlCheck.valid || !urlCheck.resolvedUrl) {
    record.downloadStatus = 'failed';
    record.failureReason = urlCheck.reason || 'Invalid or unauthorized download URL.';
    return { ok: false, error: record.failureReason };
  }
  record.resolvedDownloadUrl = urlCheck.resolvedUrl;

  let fetchResult = await fetchAllowedWithRedirects(urlCheck.resolvedUrl);

  // If Google Drive returns a virus-scan confirmation HTML page, extract its uuid/confirm token and retry once
  if (fetchResult.ok && fetchResult.buffer && !isPdfBuffer(fetchResult.buffer)) {
    const textPreview = fetchResult.buffer.subarray(0, 8192).toString('utf8');
    if (textPreview.includes('download-form') && textPreview.includes('drive.usercontent.google.com')) {
      const actionMatch = textPreview.match(/action="(https:\/\/drive\.usercontent\.google\.com\/download[^"]*)"/i);
      const idMatch = textPreview.match(/name="id"\s+value="([^"]+)"/i);
      const uuidMatch = textPreview.match(/name="uuid"\s+value="([^"]+)"/i);
      if (idMatch) {
        const confirmUrl = new URL(actionMatch?.[1] || 'https://drive.usercontent.google.com/download');
        confirmUrl.searchParams.set('id', idMatch[1]);
        confirmUrl.searchParams.set('export', 'download');
        confirmUrl.searchParams.set('confirm', 't');
        if (uuidMatch) confirmUrl.searchParams.set('uuid', uuidMatch[1]);
        fetchResult = await fetchAllowedWithRedirects(confirmUrl.toString());
      }
    }
  }

  if (!fetchResult.ok || !fetchResult.buffer) {
    record.downloadStatus = 'failed';
    record.failureReason = fetchResult.error || `Failed to download PDF (HTTP ${fetchResult.status}).`;
    return { ok: false, error: record.failureReason };
  }

  const pdfCheck = normalizeAndVerifyPdfBuffer(fetchResult.buffer);
  if (!pdfCheck.valid || !pdfCheck.buffer) {
    const preview = fetchResult.buffer.subarray(0, 512).toString('utf8');
    let reason = pdfCheck.reason || 'Downloaded response is not a valid PDF file (missing %PDF- header).';
    if (/accounts\.google\.com|ServiceLogin|Sign in/i.test(preview)) {
      reason = 'Google Drive document requires authentication or restricted access.';
    } else if (/Page not found|404|Sorry, the file you have requested does not exist/i.test(preview)) {
      reason = 'Source file no longer exists on Google Drive (404).';
    } else if (/quota exceeded|too many users have viewed or downloaded/i.test(preview)) {
      reason = 'Google Drive download quota temporarily exceeded.';
    }
    record.downloadStatus = 'failed';
    record.failureReason = reason;
    return { ok: false, error: reason };
  }

  const verifiedBuffer = pdfCheck.buffer;
  const parsedInfo = await parseAndCountPdfPages(verifiedBuffer);
  if (!parsedInfo.parseable) {
    record.downloadStatus = 'failed';
    record.failureReason = 'Downloaded PDF failed structural integrity parsing.';
    return { ok: false, error: record.failureReason };
  }

  const sha256 = crypto.createHash('sha256').update(verifiedBuffer).digest('hex');
  const cachedPdfFile = `${sha256}.pdf`;
  const targetPath = resolveSafeCachedPdfPath(cachedPdfFile);
  if (!targetPath) {
    record.downloadStatus = 'failed';
    record.failureReason = 'Invalid storage path computed for SHA-256 hash.';
    return { ok: false, error: record.failureReason };
  }

  ensureStorageDirs();
  // Deduplicated storage by SHA-256: write once if not already present on disk
  if (!fs.existsSync(targetPath)) {
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, verifiedBuffer);
    fs.renameSync(tmpPath, targetPath);
  }

  const pageCount = parsedInfo.pageCount;
  const nowIso = new Date().toISOString();

  record.sha256 = sha256;
  record.cachedPdfFile = cachedPdfFile;
  record.fileSizeBytes = verifiedBuffer.length;
  record.pageCount = pageCount;
  record.downloadStatus = 'verified';
  record.failureReason = undefined;
  record.downloadedAt = record.downloadedAt || nowIso;
  record.verifiedAt = nowIso;
  record.indexedAt = nowIso;

  return { ok: true, buffer: verifiedBuffer };
}

/**
 * Crawls ALL cursor pages of https://vtucircle.com/vtu-question-paper/ via its public wp-admin/admin-ajax.php
 * action=vc_vtu_qp_list endpoint (zero artificial limits).
 */
async function discoverAllVtuCirclePyqs(): Promise<{
  items: CatalogPyqRecord[];
  pagesCrawled: number;
  totalReportedBySource: number;
}> {
  const rootFetch = await fetchAllowedWithRedirects(VTU_CIRCLE_ARCHIVE_URL);
  if (!rootFetch.ok || !rootFetch.buffer) {
    throw new Error(`Unable to reach VTU Circle (${rootFetch.error || `HTTP ${rootFetch.status}`}).`);
  }

  const html = rootFetch.buffer.toString('utf8');
  const nonceMatch = html.match(/VCVTUQP\s*=\s*\{[^}]*"nonce"\s*:\s*"([^"]+)"/);
  if (!nonceMatch) {
    throw new Error('Could not locate VTU Circle archive token on vtucircle.com/vtu-question-paper/.');
  }
  const nonce = nonceMatch[1];

  const discoveredAt = new Date().toISOString();
  const seenIds = new Set<string>();
  const collected: CatalogPyqRecord[] = [];
  let cursor: string | number | null = null;
  let pagesCrawled = 1; // Root page counted
  let totalReportedBySource = 0;

  // Safety upper bound of 120 cursor pages (up to 3,600+ items) while naturally stopping at has_more=false
  for (let pageIdx = 0; pageIdx < 120; pageIdx += 1) {
    const ajaxUrl = new URL(VTU_CIRCLE_AJAX_URL);
    ajaxUrl.searchParams.set('action', 'vc_vtu_qp_list');
    ajaxUrl.searchParams.set('nonce', nonce);
    ajaxUrl.searchParams.set('limit', '30');
    ajaxUrl.searchParams.set('type', 'all');
    if (cursor !== null && cursor !== '') {
      ajaxUrl.searchParams.set('cursor', String(cursor));
    }

    const pageRes = await fetchAllowedWithRedirects(ajaxUrl.toString());
    if (!pageRes.ok || !pageRes.buffer) {
      throw new Error(
        `VTU Circle pagination failed on page ${pageIdx + 1}: ${pageRes.error || `HTTP ${pageRes.status}`}`
      );
    }

    const json = JSON.parse(pageRes.buffer.toString('utf8')) as {
      success?: boolean;
      data?: {
        items?: VtuCircleAjaxItem[];
        has_more?: boolean;
        next_cursor?: string | number | null;
        counts?: { all?: number };
      };
    };

    if (!json.success || !json.data) {
      throw new Error(`Unexpected response from VTU Circle archive API on page ${pageIdx + 1}.`);
    }

    pagesCrawled += 1;
    if (typeof json.data.counts?.all === 'number') {
      totalReportedBySource = json.data.counts.all;
    }

    const batch = Array.isArray(json.data.items) ? json.data.items : [];
    for (const rawItem of batch) {
      const mapped = mapVtuCircleAjaxItem(rawItem, discoveredAt);
      if (!seenIds.has(mapped.id)) {
        seenIds.add(mapped.id);
        collected.push(mapped);
      }
    }

    if (!json.data.has_more || json.data.next_cursor === null || json.data.next_cursor === undefined || batch.length === 0) {
      break;
    }
    cursor = json.data.next_cursor;
  }

  return {
    items: collected,
    pagesCrawled,
    totalReportedBySource: totalReportedBySource || collected.length,
  };
}

/**
 * Crawls ALL evaluation schemes from https://vtusync.in/vtu-scheme-of-evaluation/ (zero artificial limits).
 */
async function discoverAllVtuSyncSchemes(): Promise<{
  items: CatalogSchemeRecord[];
  pagesCrawled: number;
}> {
  const rootFetch = await fetchAllowedWithRedirects(VTU_SYNC_ARCHIVE_URL);
  if (!rootFetch.ok || !rootFetch.buffer) {
    throw new Error(`Unable to reach VTU Sync (${rootFetch.error || `HTTP ${rootFetch.status}`}).`);
  }

  const html = rootFetch.buffer.toString('utf8');
  const parsed = parseVtuSyncHtml(html);
  const discoveredAt = new Date().toISOString();

  // Deduplicate identical (originalPdfUrl + contextLabel) while preserving every distinct exam session/scheme entry
  const seenKeys = new Set<string>();
  const collected: CatalogSchemeRecord[] = [];
  parsed.items.forEach((raw, idx) => {
    const dedupeKey = `${raw.downloadUrl}|${raw.contextLabel}|${raw.fileName}`.toLowerCase();
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    collected.push(mapVtuSyncRawItem(raw, idx, discoveredAt));
  });

  return {
    items: collected,
    // 1 archive index page + all discovered exam session × scheme category sections
    pagesCrawled: 1 + parsed.contextsDiscovered.length,
  };
}

function relinkAllPyqSchemes(catalog: PersistedCatalogData): void {
  for (const pyq of catalog.pyqs) {
    const matched = matchSchemeForPyq(pyq, catalog.schemes);
    pyq.matchedSchemeId = matched ? matched.id : null;
  }
}

function mergePreservingDownloadState<T extends CatalogPyqRecord | CatalogSchemeRecord>(
  existingList: T[],
  discoveredList: T[],
  incrementalOnly: boolean
): { merged: T[]; newlyAdded: number } {
  const existingByKey = new Map<string, T>();
  for (const item of existingList) {
    const key =
      item.source === 'vtu_circle'
        ? item.id
        : `${item.originalPdfUrl}|${(item as CatalogSchemeRecord).contextLabel}`.toLowerCase();
    existingByKey.set(key, item);
  }

  let newlyAdded = 0;
  const result: T[] = [];
  const seenResultKeys = new Set<string>();

  for (const fresh of discoveredList) {
    const key =
      fresh.source === 'vtu_circle'
        ? fresh.id
        : `${fresh.originalPdfUrl}|${(fresh as CatalogSchemeRecord).contextLabel}`.toLowerCase();

    const prev = existingByKey.get(key);
    if (prev) {
      // Preserve verified download state, SHA-256, file size, page count while refreshing metadata
      const mergedItem: T = {
        ...fresh,
        id: prev.id,
        downloadStatus: prev.downloadStatus,
        failureReason: prev.failureReason,
        sha256: prev.sha256,
        cachedPdfFile: prev.cachedPdfFile,
        fileSizeBytes: prev.fileSizeBytes,
        pageCount: prev.pageCount,
        discoveredAt: prev.discoveredAt,
        downloadedAt: prev.downloadedAt,
        verifiedAt: prev.verifiedAt,
        indexedAt: prev.indexedAt || fresh.indexedAt,
      };
      result.push(mergedItem);
      seenResultKeys.add(key);
    } else {
      newlyAdded += 1;
      result.push(fresh);
      seenResultKeys.add(key);
    }
  }

  if (incrementalOnly) {
    for (const [key, prev] of existingByKey.entries()) {
      if (!seenResultKeys.has(key)) {
        result.push(prev);
      }
    }
  }

  return { merged: result, newlyAdded };
}

/**
 * Runs a controlled concurrent worker pool to download & verify PDFs in persistent storage,
 * periodically checkpointing catalog.json so live Admin Dashboard polling shows real progress.
 */
async function runBackgroundVerificationQueue(
  source: ExamSourceProvider,
  mode: ExamCatalogSyncMode,
  targetIds: string[],
  maxBatchCount?: number
): Promise<void> {
  if (workerState[source].inProgress) return;
  const catalog = loadCatalog();
  const list = source === 'vtu_circle' ? catalog.pyqs : catalog.schemes;
  const idSet = new Set(targetIds);
  const queue = list.filter((item) => idSet.has(item.id));
  const boundedQueue = typeof maxBatchCount === 'number' ? queue.slice(0, maxBatchCount) : queue;

  if (boundedQueue.length === 0) return;

  workerState[source] = {
    inProgress: true,
    mode,
    processed: 0,
    total: boundedQueue.length,
  };

  const CONCURRENCY = 6;
  let cursor = 0;
  let verifiedInRun = 0;
  let failedInRun = 0;

  const worker = async () => {
    while (cursor < boundedQueue.length) {
      const idx = cursor;
      cursor += 1;
      const item = boundedQueue[idx];
      const res = await downloadAndVerifyPdfRecord(item);
      if (res.ok) {
        verifiedInRun += 1;
      } else {
        failedInRun += 1;
      }
      workerState[source].processed += 1;

      if (workerState[source].processed % 10 === 0) {
        saveCatalog(catalog);
      }
    }
  };

  try {
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, boundedQueue.length) }, () => worker()));
    relinkAllPyqSchemes(catalog);
    catalog.sourceMeta[source].lastMessage =
      `${source === 'vtu_circle' ? 'VTU Circle' : 'VTU Sync'}: ` +
      `Verified ${verifiedInRun} PDFs in latest batch (${failedInRun} failed). ` +
      `Total discovered: ${list.length}.`;
    saveCatalog(catalog);
  } finally {
    workerState[source] = {
      inProgress: false,
      mode: null,
      processed: 0,
      total: 0,
    };
  }
}

export function getSourcePipelineStats(source: ExamSourceProvider): SourcePipelineStats {
  const catalog = loadCatalog();
  const records = source === 'vtu_circle' ? catalog.pyqs : catalog.schemes;
  const meta = catalog.sourceMeta[source];
  const worker = workerState[source];

  return computeSourceStats(records, {
    source,
    sourceLabel: source === 'vtu_circle' ? 'VTU Circle' : 'VTU Sync',
    sourceUrl: source === 'vtu_circle' ? VTU_CIRCLE_ARCHIVE_URL : VTU_SYNC_ARCHIVE_URL,
    sourcePagesDiscovered: meta.sourcePagesDiscovered,
    lastSuccessfulSyncAt: meta.lastSuccessfulSyncAt,
    syncInProgress: worker.inProgress,
    activeJobMode: worker.mode,
    activeJobProcessed: worker.processed,
    activeJobTotal: worker.total,
    lastMessage: meta.lastMessage,
  });
}

/**
 * Ensures initial discovery has populated the persistent catalog on first access if empty.
 */
export async function ensureInitialCatalogDiscovered(): Promise<void> {
  const catalog = loadCatalog();
  if ((catalog.pyqs.length > 0 && catalog.schemes.length > 0) || autoDiscoveryAttempted) {
    return;
  }
  autoDiscoveryAttempted = true;
  try {
    await runExamCatalogSync({
      target: 'all',
      mode: 'full',
      actorName: 'System Startup Sync',
      waitForInitialBatch: 12,
    });
  } catch (err) {
    console.error('Automatic initial VTU catalog discovery encountered an error:', err);
  }
}

const DEFAULT_AUTO_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

function isCatalogSourceStale(lastSyncIso: string | null, maxAgeMs: number): boolean {
  if (!lastSyncIso) return true;
  const parsed = Date.parse(lastSyncIso);
  if (!Number.isFinite(parsed)) return true;
  return Date.now() - parsed >= maxAgeMs;
}

/**
 * Checks if VTU Circle / VTU Sync data is empty or stale (> 24h old) and triggers an
 * automatic incremental sync in the background, plus schedules a recurring 24h refresh.
 */
export function startAutoCatalogRefreshScheduler(
  intervalMs = DEFAULT_AUTO_SYNC_INTERVAL_MS
): void {
  const runIfStale = () => {
    const catalog = loadCatalog();
    const isEmpty = catalog.pyqs.length === 0 || catalog.schemes.length === 0;
    const isStale =
      isEmpty ||
      isCatalogSourceStale(catalog.sourceMeta.vtu_circle.lastSuccessfulSyncAt, intervalMs) ||
      isCatalogSourceStale(catalog.sourceMeta.vtu_sync.lastSuccessfulSyncAt, intervalMs);

    if (!isStale || activeSyncLock) return;

    autoDiscoveryAttempted = true;
    void runExamCatalogSync({
      target: 'all',
      mode: isEmpty ? 'full' : 'incremental',
      actorName: 'Auto-Sync Scheduler',
      waitForInitialBatch: 0,
    }).catch((err) => {
      console.warn('Background VTU auto-sync skipped or failed:', err instanceof Error ? err.message : err);
    });
  };

  setTimeout(runIfStale, 4000).unref?.();
  if (!autoRefreshTimer) {
    autoRefreshTimer = setInterval(runIfStale, intervalMs);
    autoRefreshTimer.unref?.();
  }
}

export async function queryPyqCatalog(
  filters: CatalogQueryFilters
): Promise<PaginatedCatalogResponse<CatalogPyqRecord>> {
  await ensureInitialCatalogDiscovered();
  const catalog = loadCatalog();
  const stats = getSourcePipelineStats('vtu_circle');
  const pageResult = filterAndPaginateCatalog(catalog.pyqs, filters, stats);

  // Hydrate matchedScheme summaries only for the returned page
  const schemeById = new Map(catalog.schemes.map((s) => [s.id, s]));
  pageResult.items = pageResult.items.map((pyq) => {
    const matched = pyq.matchedSchemeId ? schemeById.get(pyq.matchedSchemeId) : matchSchemeForPyq(pyq, catalog.schemes);
    return {
      ...pyq,
      matchedSchemeId: matched ? matched.id : null,
      matchedScheme: matched ? toSchemeSummary(matched) : null,
    };
  });

  return pageResult;
}

export async function querySchemeCatalog(
  filters: CatalogQueryFilters
): Promise<PaginatedCatalogResponse<CatalogSchemeRecord>> {
  await ensureInitialCatalogDiscovered();
  const catalog = loadCatalog();
  const stats = getSourcePipelineStats('vtu_sync');
  return filterAndPaginateCatalog(catalog.schemes, filters, stats);
}

export async function getAllCatalogRecords(): Promise<{
  pyqs: CatalogPyqRecord[];
  schemes: CatalogSchemeRecord[];
}> {
  await ensureInitialCatalogDiscovered();
  const catalog = loadCatalog();
  return {
    pyqs: catalog.pyqs,
    schemes: catalog.schemes,
  };
}

export async function getCatalogRecordsForSubject(subjectCode: string): Promise<{
  pyqs: CatalogPyqRecord[];
  schemes: CatalogSchemeRecord[];
}> {
  await ensureInitialCatalogDiscovered();
  const catalog = loadCatalog();
  const target = subjectCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const pyqs = catalog.pyqs.filter((p) => p.normalizedCode === target);
  const schemes = catalog.schemes.filter((s) => s.normalizedCode === target);
  return { pyqs, schemes };
}

/**
 * On-demand PDF retrieval for the built-in PDF.js Canvas Viewer and Download button.
 * Serves from persistent SHA-256 PDF cache when available, or downloads, verifies, caches,
 * and updates catalog status immediately.
 */
export async function getVerifiedCatalogPdf(
  kind: 'pyq' | 'scheme',
  id: string
): Promise<
  | { ok: true; buffer: Buffer; fileName: string; sha256: string; pageCount: number; subjectCode: string }
  | { ok: false; status: number; error: string }
> {
  if (!id || !/^[a-zA-Z0-9_-]{3,80}$/.test(id)) {
    return { ok: false, status: 400, error: 'Invalid document identifier.' };
  }

  const catalog = loadCatalog();
  const record =
    kind === 'pyq'
      ? catalog.pyqs.find((p) => p.id === id)
      : catalog.schemes.find((s) => s.id === id);

  if (!record) {
    return { ok: false, status: 404, error: 'Document not found in Exam Intelligence catalog.' };
  }

  if (record.downloadStatus === 'non_pdf') {
    return {
      ok: false,
      status: 422,
      error: record.failureReason || 'This resource is not a downloadable PDF document.',
    };
  }

  const res = await downloadAndVerifyPdfRecord(record);
  saveCatalog(catalog);

  if (!res.ok || !res.buffer) {
    return {
      ok: false,
      status: 502,
      error: res.error || 'Could not retrieve or verify PDF from authorized source.',
    };
  }

  const safeCode = record.subjectCode.replace(/[^A-Za-z0-9_-]/g, '');
  const safeSession = record.examSession.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_|_$/g, '');
  const fileName =
    kind === 'scheme' && 'fileName' in record && record.fileName
      ? record.fileName.replace(/[^A-Za-z0-9._-]/g, '_')
      : `${safeCode}_${safeSession || 'VTU'}_${kind === 'pyq' ? 'PYQ' : 'Scheme'}.pdf`;

  return {
    ok: true,
    buffer: res.buffer,
    fileName,
    sha256: record.sha256 || '',
    pageCount: record.pageCount || 1,
    subjectCode: record.subjectCode,
  };
}

export interface AdminExamDashboardPayload {
  stats: {
    vtu_circle: SourcePipelineStats;
    vtu_sync: SourcePipelineStats;
  };
  failedDownloads: Array<{
    id: string;
    source: ExamSourceProvider;
    sourceLabel: 'VTU Circle' | 'VTU Sync';
    subjectCode: string;
    title: string;
    examSession: string;
    reason: string;
    originalPdfUrl: string;
  }>;
  syncHistory: ExamSyncHistoryEntry[];
}

export function getAdminExamDashboard(): AdminExamDashboardPayload {
  const catalog = loadCatalog();
  const failedPyqs = catalog.pyqs
    .filter((p) => p.downloadStatus === 'failed')
    .map((p) => ({
      id: p.id,
      source: 'vtu_circle' as const,
      sourceLabel: 'VTU Circle' as const,
      subjectCode: p.subjectCode,
      title: p.paperTitle,
      examSession: p.examSession,
      reason: p.failureReason || 'Download failed.',
      originalPdfUrl: p.originalPdfUrl,
    }));

  const failedSchemes = catalog.schemes
    .filter((s) => s.downloadStatus === 'failed')
    .map((s) => ({
      id: s.id,
      source: 'vtu_sync' as const,
      sourceLabel: 'VTU Sync' as const,
      subjectCode: s.subjectCode,
      title: s.fileName,
      examSession: s.examSession,
      reason: s.failureReason || 'Download failed.',
      originalPdfUrl: s.originalPdfUrl,
    }));

  return {
    stats: {
      vtu_circle: getSourcePipelineStats('vtu_circle'),
      vtu_sync: getSourcePipelineStats('vtu_sync'),
    },
    failedDownloads: [...failedPyqs, ...failedSchemes].slice(0, 100),
    syncHistory: catalog.syncHistory.slice(0, 30),
  };
}

export async function runExamCatalogSync(options: {
  target: ExamSourceProvider | 'all';
  mode: ExamCatalogSyncMode;
  actorName: string;
  waitForInitialBatch?: number;
}): Promise<{
  dashboard: AdminExamDashboardPayload;
  summaryMessage: string;
}> {
  if (activeSyncLock) {
    return activeSyncLock;
  }
  const job = executeExamCatalogSync(options).finally(() => {
    activeSyncLock = null;
  });
  activeSyncLock = job;
  return job;
}

async function executeExamCatalogSync(options: {
  target: ExamSourceProvider | 'all';
  mode: ExamCatalogSyncMode;
  actorName: string;
  waitForInitialBatch?: number;
}): Promise<{
  dashboard: AdminExamDashboardPayload;
  summaryMessage: string;
}> {
  const catalog = loadCatalog();
  const targets: ExamSourceProvider[] =
    options.target === 'all' ? ['vtu_circle', 'vtu_sync'] : [options.target];

  const messages: string[] = [];

  for (const source of targets) {
    const label = source === 'vtu_circle' ? 'VTU Circle' : 'VTU Sync';

    if (options.mode === 'full' || options.mode === 'incremental') {
      if (source === 'vtu_circle') {
        const discovered = await discoverAllVtuCirclePyqs();
        const { merged, newlyAdded } = mergePreservingDownloadState(
          catalog.pyqs,
          discovered.items,
          options.mode === 'incremental'
        );
        catalog.pyqs = merged;
        catalog.sourceMeta.vtu_circle = {
          sourcePagesDiscovered: discovered.pagesCrawled,
          lastSuccessfulSyncAt: new Date().toISOString(),
          lastMessage: `Discovered ${merged.length} VTU Circle papers across ${discovered.pagesCrawled} archive pages (${newlyAdded} new).`,
        };
        messages.push(catalog.sourceMeta.vtu_circle.lastMessage);
      } else {
        const discovered = await discoverAllVtuSyncSchemes();
        const { merged, newlyAdded } = mergePreservingDownloadState(
          catalog.schemes,
          discovered.items,
          options.mode === 'incremental'
        );
        catalog.schemes = merged;
        catalog.sourceMeta.vtu_sync = {
          sourcePagesDiscovered: discovered.pagesCrawled,
          lastSuccessfulSyncAt: new Date().toISOString(),
          lastMessage: `Discovered ${merged.length} VTU Sync evaluation schemes across ${discovered.pagesCrawled} exam sections (${newlyAdded} new).`,
        };
        messages.push(catalog.sourceMeta.vtu_sync.lastMessage);
      }
    } else if (options.mode === 'rebuild_index') {
      const list = source === 'vtu_circle' ? catalog.pyqs : catalog.schemes;
      let verifiedOnDisk = 0;
      let missingOnDisk = 0;

      for (const item of list) {
        const reparsed = parseVtuSubjectMetadata({
          rawCode: item.subjectCode,
          rawTitle: 'paperTitle' in item ? item.paperTitle : undefined,
          fileName: 'fileName' in item ? item.fileName : undefined,
          rawContext: 'contextLabel' in item ? item.contextLabel : undefined,
          rawScheme: item.scheme,
          rawSession: item.examSession,
        });
        item.subjectCode = reparsed.subjectCode;
        item.normalizedCode = reparsed.normalizedCode;
        item.branch = reparsed.branch;
        item.semester = reparsed.semester;
        item.scheme = reparsed.scheme;
        item.year = reparsed.year;
        item.examSession = reparsed.examSession;
        item.indexedAt = new Date().toISOString();

        if (item.downloadStatus === 'verified') {
          const safePath = resolveSafeCachedPdfPath(item.cachedPdfFile);
          if (safePath && fs.existsSync(safePath)) {
            verifiedOnDisk += 1;
          } else {
            missingOnDisk += 1;
            item.downloadStatus = 'pending';
            item.cachedPdfFile = undefined;
            item.sha256 = undefined;
          }
        }
      }

      catalog.sourceMeta[source].lastSuccessfulSyncAt = new Date().toISOString();
      catalog.sourceMeta[source].lastMessage = `Rebuilt ${label} index across ${list.length} records (${verifiedOnDisk} cached PDFs verified on disk${missingOnDisk > 0 ? `, ${missingOnDisk} queued for re-download` : ''}).`;
      messages.push(catalog.sourceMeta[source].lastMessage);
    }

    relinkAllPyqSchemes(catalog);
    saveCatalog(catalog);

    // Queue PDF downloads according to mode
    if (options.mode !== 'rebuild_index') {
      const list = source === 'vtu_circle' ? catalog.pyqs : catalog.schemes;
      const targetIds =
        options.mode === 'retry_failed'
          ? list.filter((i) => i.downloadStatus === 'failed').map((i) => i.id)
          : list.filter((i) => i.downloadStatus === 'pending').map((i) => i.id);

      if (targetIds.length > 0) {
        // Synchronously verify an initial wave (default 12 PDFs) so verified counts rise immediately,
        // then continue downloading remaining pending PDFs in background without blocking HTTP!
        const initialWaveCount = Math.min(options.waitForInitialBatch ?? 12, targetIds.length);
        const initialWaveIds = targetIds.slice(0, initialWaveCount);
        const remainingIds = targetIds.slice(initialWaveCount);

        await runBackgroundVerificationQueue(source, options.mode, initialWaveIds, initialWaveCount);

        if (remainingIds.length > 0) {
          // Process next batch asynchronously in background (bounded to 120 per trigger for polite crawling;
          // every other discovered PDF also downloads & caches instantly on-demand when clicked)
          const bgBatch = remainingIds.slice(0, 120);
          void runBackgroundVerificationQueue(source, options.mode, bgBatch, bgBatch.length);
        }
      } else if (options.mode === 'retry_failed') {
        catalog.sourceMeta[source].lastMessage = `No failed ${label} downloads to retry.`;
        messages.push(catalog.sourceMeta[source].lastMessage);
      }
    }

    const updatedStats = getSourcePipelineStats(source);
    catalog.syncHistory.unshift({
      id: `catsync-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      source,
      sourceLabel: label,
      actorName: options.actorName,
      subjectFilter: options.mode.toUpperCase(),
      status: updatedStats.failedDownloads > 0 && updatedStats.pdfsVerified === 0 ? 'partial' : 'synced',
      itemsSynced: updatedStats.documentsDiscovered,
      message: `${options.mode.replace('_', ' ').toUpperCase()}: ${updatedStats.documentsDiscovered} discovered · ${updatedStats.pdfsVerified} verified PDFs · ${updatedStats.pendingProcessing} pending · ${updatedStats.failedDownloads} failed.`,
      timestamp: new Date().toISOString(),
    });
    catalog.syncHistory = catalog.syncHistory.slice(0, 30);
    saveCatalog(catalog);
  }

  return {
    dashboard: getAdminExamDashboard(),
    summaryMessage: messages.join(' '),
  };
}
