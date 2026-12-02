export const INVALID_PDF_FORMAT_MESSAGE =
  'Invalid file format. Please upload a PDF document only.';

export const MAX_PDF_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB

export interface PdfMetaValidationInput {
  fileName: string;
  mimeType?: string;
  size: number;
}

export interface PdfValidationResult {
  valid: boolean;
  error?: string;
  code?: string;
}

const ALLOWED_PDF_MIME_TYPES = new Set([
  'application/pdf',
  'application/x-pdf',
  'application/octet-stream', // Allowed only when extension is .pdf and magic bytes match %PDF-
]);

/**
 * Validates filename extension, MIME type, and file size for PDF-only ingestion.
 * Strictly rejects .txt, .md, .doc, .docx, images, and any non-PDF format.
 */
export function validatePdfFileMeta(input: PdfMetaValidationInput): PdfValidationResult {
  const trimmedName = (input.fileName || '').trim();
  const lowerName = trimmedName.toLowerCase();

  if (!lowerName.endsWith('.pdf')) {
    return { valid: false, error: INVALID_PDF_FORMAT_MESSAGE };
  }

  const normalizedMime = (input.mimeType || '').trim().toLowerCase();
  if (normalizedMime && !ALLOWED_PDF_MIME_TYPES.has(normalizedMime)) {
    return { valid: false, error: INVALID_PDF_FORMAT_MESSAGE };
  }

  if (!Number.isFinite(input.size) || input.size <= 0) {
    return {
      valid: false,
      error: 'The selected PDF file is empty. Please upload a valid PDF document.',
    };
  }

  if (input.size > MAX_PDF_SIZE_BYTES) {
    return {
      valid: false,
      code: 'FILE_TOO_LARGE',
      error: `PDF exceeds the maximum allowed size of ${Math.round(MAX_PDF_SIZE_BYTES / (1024 * 1024))} MB.`,
    };
  }

  return { valid: true };
}

/**
 * Checks the PDF specification magic header (`%PDF-`) within the first 1024 bytes.
 * Catches renamed .txt/.md files disguised with a .pdf extension.
 */
export function hasPdfMagicBytes(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < 5) return false;
  const limit = Math.min(bytes.length - 4, 1024);
  for (let i = 0; i < limit; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
