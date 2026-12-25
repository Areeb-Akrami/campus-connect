import {
  hasPdfMagicBytes,
  INVALID_PDF_FORMAT_MESSAGE,
  validatePdfFileMeta,
} from './pdfValidation';
import type { AcademicDocument, ExtractedFigure } from '../types/campus';

export type UploadPipelineStage =
  | 'idle'
  | 'uploading'
  | 'extracting'
  | 'indexing'
  | 'done'
  | 'error';

export interface PdfUploadSuccess {
  document: AcademicDocument;
  chunkCount: number;
  figureCount: number;
  figures: ExtractedFigure[];
  ocrPages: number;
  failedPages: number[];
  ocrNotice?: string;
}

export async function validateSelectedPdfFile(
  file: File
): Promise<{ valid: true } | { valid: false; error: string }> {
  const metaCheck = validatePdfFileMeta({
    fileName: file.name,
    mimeType: file.type,
    size: file.size,
  });
  if (!metaCheck.valid) {
    return { valid: false, error: metaCheck.error || INVALID_PDF_FORMAT_MESSAGE };
  }

  try {
    const headerBuffer = await file.slice(0, 1024).arrayBuffer();
    if (!hasPdfMagicBytes(new Uint8Array(headerBuffer))) {
      return { valid: false, error: INVALID_PDF_FORMAT_MESSAGE };
    }
  } catch {
    return {
      valid: false,
      error: 'Unable to read the selected PDF file. Please choose another PDF.',
    };
  }

  return { valid: true };
}

async function parseJsonResponse(
  res: Response,
  stageLabel: string
): Promise<{
  ok: boolean;
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: any;
}> {
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let payload: any = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    const statusHint =
      res.status === 413
        ? 'Upload chunk exceeded gateway size limit (HTTP 413). Please retry.'
        : res.status === 504 || res.status === 502
          ? `PDF ${stageLabel} timed out on the server (HTTP ${res.status}). Please retry or try a smaller PDF.`
          : `PDF ${stageLabel} failed with HTTP ${res.status}. Please try again.`;
    payload = { error: statusHint };
  }
  return { ok: res.ok, status: res.status, payload };
}

/**
 * Uploads a PDF textbook to the CampusConnect backend using sequential 4 MB binary chunks
 * (supporting up to 100 MB behind 32 MB ingress proxies), triggering page-by-page text
 * extraction, OCR fallback, original diagram extraction, and searchable RAG indexing.
 */
export async function awaitTextbookIndex(uploadId:string,ownerId:string,onPage?:(page:number,total:number)=>void){
  const complete = () => fetch(
    `/api/documents/upload/${encodeURIComponent(uploadId)}/complete`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerId: ownerId }),
    }
  );
  let completeParsed = await parseJsonResponse(await complete(), 'extraction and diagram indexing');
  while(completeParsed.status===202){
    onPage?.(Number(completeParsed.payload.page),Number(completeParsed.payload.total));
    await new Promise(resolve=>setTimeout(resolve,2000));
    completeParsed=await parseJsonResponse(await complete(),'indexing');
  }
  return completeParsed;
}

export async function uploadPdfTextbookChunked(params: {
  file: File;
  ownerId: string;
  title?: string;
  author?: string;
  restoreDocumentId?: string;
  subjectId: string;
  category?: AcademicDocument['category'];
  printedPageOffset?: number;
  sharedClassIds?: string[];
  onStageChange?: (stage: UploadPipelineStage) => void;
  onPage?: (page:number,total:number)=>void;
  onProgress?: (percent: number) => void;
}): Promise<PdfUploadSuccess> {
  const validation = await validateSelectedPdfFile(params.file);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  params.onStageChange?.('uploading');
  params.onProgress?.(0);

  const headerBytes = new Uint8Array(await params.file.slice(0, 1024).arrayBuffer());
  let headerBinary = '';
  for (let i = 0; i < headerBytes.length; i++) {
    headerBinary += String.fromCharCode(headerBytes[i]);
  }
  const headerBase64 = btoa(headerBinary);

  const resolvedTitle =
    (params.title || '').trim() ||
    params.file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();

  const initRes = await fetch('/api/documents/upload/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ownerId: params.ownerId,
      fileName: params.file.name,
      mimeType: params.file.type || 'application/pdf',
      fileSize: params.file.size,
      headerBase64,
      title: resolvedTitle,
      restoreDocumentId: params.restoreDocumentId,
      author: (params.author || '').trim(),
      subjectId: params.subjectId,
      category: params.category || 'textbook',
      printedPageOffset: Math.max(0, Number(params.printedPageOffset) || 0),
      sharedClassIds: params.sharedClassIds || [],
    }),
  });

  const initParsed = await parseJsonResponse(initRes, 'upload initialization');
  if (!initParsed.ok) {
    throw new Error(initParsed.payload?.error || 'Unable to initialize PDF upload.');
  }

  const uploadId = String(initParsed.payload.uploadId);
  const chunkSize = Number(initParsed.payload.chunkSize) || 4 * 1024 * 1024;
  const totalBytes = params.file.size;

  let offset = 0;
  while (offset < totalBytes) {
    const end = Math.min(offset + chunkSize, totalBytes);
    const chunkBlob = params.file.slice(offset, end);

    const chunkRes = await fetch(`/api/documents/upload/${encodeURIComponent(uploadId)}/chunk`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-owner-id': params.ownerId,
      },
      body: chunkBlob,
    });
    const chunkParsed = await parseJsonResponse(chunkRes, 'upload transfer');
    if (!chunkParsed.ok) {
      throw new Error(chunkParsed.payload?.error || 'PDF chunk upload failed.');
    }

    offset = end;
    params.onProgress?.(Math.min(100, Math.round((offset / totalBytes) * 100)));
  }

  params.onProgress?.(100);
  params.onStageChange?.('extracting');

  const completeParsed=await awaitTextbookIndex(uploadId,params.ownerId,params.onPage);
  if (!completeParsed.ok) {
    throw new Error(
      completeParsed.payload?.error ||
        'PDF extraction failed. Check that the file is a valid, unlocked PDF.'
    );
  }

  params.onStageChange?.('indexing');
  const data = completeParsed.payload;
  const doc = data.document as AcademicDocument;

  params.onStageChange?.('done');

  return {
    document: doc,
    chunkCount: Number(data.chunkCount) || doc.chunkCount || 0,
    figureCount: Number(data.figureCount) || doc.figures?.length || 0,
    figures: Array.isArray(data.figures) ? data.figures : doc.figures || [],
    ocrPages: Number(data.ocrPages) || doc.ingestionJob?.ocrPages || 0,
    failedPages: Array.isArray(data.failedPages) ? data.failedPages : [],
    ocrNotice: data.ocrNotice,
  };
}
