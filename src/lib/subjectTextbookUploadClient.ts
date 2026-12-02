import type {
  SubjectResourceInventory,
  SubjectResourceProcessingStatus,
  SubjectResourceSummaryItem,
} from '../types/campus';
import { formatFileSize } from './pdfValidation';
import { validateSelectedPdfFile } from './pdfUploadClient';

export interface ParsedApiResponse<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  isJson: boolean;
  data: T | null;
  errorMessage: string | null;
  errorCode?: string;
}

export interface TextbookPipelineProgress {
  status: SubjectResourceProcessingStatus;
  progress: number;
  stageLabel: string;
  processedPages?: number;
  totalPages?: number;
  resourceId?: string;
  errorMessage?: string;
}

/**
 * Pure parser for API responses that strictly checks Content-Type before parsing JSON,
 * guaranteeing HTML proxy errors (413, 502, 504, 404, 500) are NEVER surfaced as raw
 * `Unexpected token '<'` JSON syntax errors.
 */
export function parseApiResponseText<T = Record<string, unknown>>(params: {
  ok: boolean;
  status: number;
  contentType: string;
  bodyText: string;
  contextLabel: string;
}): ParsedApiResponse<T> {
  const { ok, status, contentType, bodyText, contextLabel } = params;
  const trimmed = (bodyText || '').trim();
  const declaresJson = /\bjson\b/i.test(contentType || '');
  const looksLikeHtml = /^<!doctype\s+html|^<html\b|^<head\b|^<body\b/i.test(trimmed);

  if (!looksLikeHtml && (declaresJson || trimmed.startsWith('{') || trimmed.startsWith('['))) {
    try {
      const parsed = (trimmed ? JSON.parse(trimmed) : {}) as T & {
        error?: string;
        code?: string;
      };
      if (ok) {
        return {
          ok: true,
          status,
          isJson: true,
          data: parsed,
          errorMessage: null,
        };
      }
      return {
        ok: false,
        status,
        isJson: true,
        data: parsed,
        errorCode: typeof parsed?.code === 'string' ? parsed.code : undefined,
        errorMessage:
          typeof parsed?.error === 'string' && parsed.error.trim()
            ? parsed.error.trim()
            : `${contextLabel} failed (HTTP ${status}).`,
      };
    } catch {
      // Fall through to safe non-JSON diagnostic message
    }
  }

  // Non-JSON / HTML response returned by gateway, proxy, or fallback route
  let errorMessage: string;
  if (status === 413) {
    errorMessage =
      'Upload chunk exceeded server size limit (HTTP 413). Please retry with a valid PDF under 100 MB.';
  } else if (status === 502 || status === 503 || status === 504) {
    errorMessage = `The server gateway timed out during ${contextLabel} (HTTP ${status}). Please wait a moment and retry.`;
  } else if (status === 401 || status === 403) {
    errorMessage = `Your session is not authorized for ${contextLabel} (HTTP ${status}). Please verify your active account and try again.`;
  } else if (status === 404) {
    errorMessage = `The ${contextLabel} endpoint returned HTTP 404. Please refresh CampusConnect and try again.`;
  } else if (looksLikeHtml) {
    errorMessage = `Server returned an unexpected HTML error page during ${contextLabel} (HTTP ${status}). Please retry in a moment.`;
  } else {
    errorMessage = `${contextLabel} failed with an unexpected server response (HTTP ${status}). Please try again.`;
  }

  return {
    ok: false,
    status,
    isJson: false,
    data: null,
    errorCode: looksLikeHtml ? 'UNEXPECTED_HTML_RESPONSE' : 'NON_JSON_RESPONSE',
    errorMessage,
  };
}

/**
 * Safely reads and validates JSON from a Fetch Response without ever throwing raw SyntaxError.
 */
export async function safeParseApiJson<T = Record<string, unknown>>(
  res: Response,
  contextLabel: string
): Promise<ParsedApiResponse<T>> {
  const contentType = res.headers.get('content-type') || '';
  let bodyText = '';
  try {
    bodyText = await res.text();
  } catch {
    return {
      ok: false,
      status: res.status,
      isJson: false,
      data: null,
      errorCode: 'RESPONSE_READ_FAILED',
      errorMessage: `Network connection was interrupted while reading ${contextLabel} response.`,
    };
  }

  const parsed = parseApiResponseText<T>({
    ok: res.ok,
    status: res.status,
    contentType,
    bodyText,
    contextLabel,
  });

  if (!parsed.isJson) {
    console.warn(`[CampusConnect API] Non-JSON response during ${contextLabel}`, {
      status: res.status,
      contentType,
      snippet: bodyText.slice(0, 120),
    });
  }

  return parsed;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function pollStudentTextbookUntilComplete(params: {
  subjectCode: string;
  resourceId: string;
  userId: string;
  onProgress?: (update: TextbookPipelineProgress) => void;
  onInventoryUpdate?: (inventory: SubjectResourceInventory) => void;
  maxWaitMs?: number;
}): Promise<{
  resource: SubjectResourceSummaryItem;
  inventory?: SubjectResourceInventory;
}> {
  const startedAt = Date.now();
  const maxWaitMs = params.maxWaitMs ?? 10 * 60 * 1000; // Up to 10 minutes for huge 1000-page books

  while (Date.now() - startedAt < maxWaitMs) {
    const res = await fetch(
      `/api/exam-intelligence/subject/${encodeURIComponent(params.subjectCode)}/student-textbooks/${encodeURIComponent(params.resourceId)}/status?userId=${encodeURIComponent(params.userId)}`
    );
    const parsed = await safeParseApiJson<{
      resource: SubjectResourceSummaryItem;
      inventory?: SubjectResourceInventory;
    }>(res, 'textbook status check');

    if (!parsed.ok || !parsed.data?.resource) {
      throw new Error(parsed.errorMessage || 'Could not check textbook processing status.');
    }

    const resource = parsed.data.resource;
    if (parsed.data.inventory) {
      params.onInventoryUpdate?.(parsed.data.inventory);
    }

    params.onProgress?.({
      status: resource.processingStatus,
      progress:
        typeof resource.processingProgress === 'number'
          ? resource.processingProgress
          : resource.processingStatus === 'ready'
            ? 100
            : 25,
      stageLabel:
        resource.processingStageLabel ||
        (resource.processingStatus === 'extracting'
          ? 'Extracting text, tables, and original diagrams…'
          : resource.processingStatus === 'indexing'
            ? 'Indexing pages and semantic vectors…'
            : resource.processingStatus === 'ready'
              ? 'Ready for Subject AI Chatbot'
              : 'Queued for processing…'),
      processedPages: resource.processedPages,
      totalPages: resource.totalPages,
      resourceId: resource.id,
      errorMessage: resource.processingError,
    });

    if (resource.processingStatus === 'ready' || resource.processingStatus === 'failed') {
      return { resource, inventory: parsed.data.inventory };
    }

    await sleep(650);
  }

  throw new Error(
    'Processing is still running in the background. Your PDF is safely saved — check Subject Resources shortly.'
  );
}

/**
 * Uploads a personal student textbook PDF using sequential 4 MB binary chunks (supporting up to 100 MB
 * reliably behind 32 MiB reverse proxies) and polls real backend processing states:
 * Uploading -> Uploaded -> Extracting -> Indexing -> Ready (or Failed).
 */
export async function uploadStudentTextbookChunked(params: {
  subjectCode: string;
  actorId: string;
  file: File;
  title?: string;
  author?: string;
  replaceResourceId?: string;
  onProgress?: (update: TextbookPipelineProgress) => void;
  onInventoryUpdate?: (inventory: SubjectResourceInventory) => void;
}): Promise<{
  resource: SubjectResourceSummaryItem;
  inventory?: SubjectResourceInventory;
}> {
  const validation = await validateSelectedPdfFile(params.file);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  params.onProgress?.({
    status: 'uploading',
    progress: 2,
    stageLabel: `Validating PDF (${formatFileSize(params.file.size)}) and initializing upload…`,
  });

  // Encode first 1 KB to verify %PDF- signature on server during /init before sending chunks
  const headerBytes = new Uint8Array(await params.file.slice(0, 1024).arrayBuffer());
  let headerBinary = '';
  for (let i = 0; i < headerBytes.length; i += 1) {
    headerBinary += String.fromCharCode(headerBytes[i]);
  }
  const headerBase64 = btoa(headerBinary);

  const initRes = await fetch(
    `/api/exam-intelligence/subject/${encodeURIComponent(params.subjectCode)}/student-textbooks/init`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actorId: params.actorId,
        fileName: params.file.name,
        mimeType: params.file.type || 'application/pdf',
        fileSize: params.file.size,
        headerBase64,
        title: (params.title || '').trim(),
        author: (params.author || '').trim(),
        replaceResourceId: params.replaceResourceId || undefined,
      }),
    }
  );
  const initParsed = await safeParseApiJson<{
    uploadId: string;
    chunkSize: number;
  }>(initRes, 'textbook upload initialization');

  if (!initParsed.ok || !initParsed.data?.uploadId) {
    throw new Error(initParsed.errorMessage || 'Could not initialize personal textbook upload.');
  }

  const uploadId = initParsed.data.uploadId;
  const chunkSize = Number(initParsed.data.chunkSize) || 4 * 1024 * 1024;
  const totalBytes = params.file.size;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / chunkSize));

  let offset = 0;
  let chunkNumber = 0;
  while (offset < totalBytes) {
    chunkNumber += 1;
    const end = Math.min(offset + chunkSize, totalBytes);
    const chunkBlob = params.file.slice(offset, end);

    const chunkRes = await fetch(
      `/api/exam-intelligence/subject/${encodeURIComponent(params.subjectCode)}/student-textbooks/${encodeURIComponent(uploadId)}/chunk`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-actor-id': params.actorId,
        },
        body: chunkBlob,
      }
    );
    const chunkParsed = await safeParseApiJson<{ ok: boolean; receivedBytes: number }>(
      chunkRes,
      `textbook chunk ${chunkNumber}/${totalChunks}`
    );

    if (!chunkParsed.ok) {
      throw new Error(
        chunkParsed.errorMessage || `Failed uploading chunk ${chunkNumber} of ${totalChunks}.`
      );
    }

    offset = end;
    const uploadPct = Math.min(100, Math.round((offset / totalBytes) * 100));
    params.onProgress?.({
      status: 'uploading',
      progress: uploadPct,
      stageLabel: `Uploading PDF (${uploadPct}% · ${formatFileSize(offset)} / ${formatFileSize(totalBytes)})`,
    });
  }

  // Finalize upload on disk and kick off real background extraction + indexing
  const completeRes = await fetch(
    `/api/exam-intelligence/subject/${encodeURIComponent(params.subjectCode)}/student-textbooks/${encodeURIComponent(uploadId)}/complete`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actorId: params.actorId }),
    }
  );
  const completeParsed = await safeParseApiJson<{
    resource: SubjectResourceSummaryItem;
    inventory: SubjectResourceInventory;
  }>(completeRes, 'textbook upload finalization');

  if (!completeParsed.ok || !completeParsed.data?.resource) {
    throw new Error(completeParsed.errorMessage || 'Could not finalize personal textbook upload.');
  }

  if (completeParsed.data.inventory) {
    params.onInventoryUpdate?.(completeParsed.data.inventory);
  }

  const savedResource = completeParsed.data.resource;
  params.onProgress?.({
    status: 'uploaded',
    progress: 12,
    stageLabel: 'Uploaded — starting PDF text, table, and original diagram extraction…',
    resourceId: savedResource.id,
  });

  // Poll real backend processing milestones until Ready or Failed
  return pollStudentTextbookUntilComplete({
    subjectCode: params.subjectCode,
    resourceId: savedResource.id,
    userId: params.actorId,
    onProgress: params.onProgress,
    onInventoryUpdate: params.onInventoryUpdate,
  });
}

/**
 * Triggers re-extraction & re-indexing on an already-saved personal textbook PDF without re-uploading.
 */
export async function retryStudentTextbookProcessing(params: {
  subjectCode: string;
  resourceId: string;
  actorId: string;
}): Promise<{
  resource: SubjectResourceSummaryItem;
  inventory?: SubjectResourceInventory;
}> {
  const res = await fetch(
    `/api/exam-intelligence/subject/${encodeURIComponent(params.subjectCode)}/student-textbooks/${encodeURIComponent(params.resourceId)}/retry`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actorId: params.actorId }),
    }
  );
  const parsed = await safeParseApiJson<{
    resource: SubjectResourceSummaryItem;
    inventory?: SubjectResourceInventory;
  }>(res, 'textbook retry processing');

  if (!parsed.ok || !parsed.data?.resource) {
    throw new Error(parsed.errorMessage || 'Could not restart textbook processing.');
  }

  return parsed.data;
}
