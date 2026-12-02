export interface PdfBinaryValidationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Validates that a binary Uint8Array is a genuine, non-truncated PDF file:
 * 1. Minimum valid size (>= 100 bytes).
 * 2. Begins strictly with "%PDF-" at byte offset 0 (rejecting HTML/JSON error pages).
 * 3. Contains a trailing "%%EOF" marker within the last 2048 bytes (rejecting truncated downloads).
 */
export function validatePdfBinary(bytes: Uint8Array): PdfBinaryValidationResult {
  if (!bytes || bytes.byteLength < 100) {
    return {
      valid: false,
      reason: `PDF binary is empty or too small (${bytes?.byteLength ?? 0} bytes).`,
    };
  }

  // Check exact %PDF- signature at offset 0: 0x25 0x50 0x44 0x46 0x2D
  const isPdfHeader =
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d;

  if (!isPdfHeader) {
    const snippet = new TextDecoder('latin1')
      .decode(bytes.subarray(0, Math.min(64, bytes.byteLength)))
      .trim();
    if (/^<!doctype|^<html/i.test(snippet)) {
      return {
        valid: false,
        reason: 'Server returned an HTML page instead of a PDF file.',
      };
    }
    if (snippet.startsWith('{') || snippet.startsWith('[')) {
      return {
        valid: false,
        reason: 'Server returned a JSON error payload instead of a PDF file.',
      };
    }
    return {
      valid: false,
      reason: 'File does not start with a valid %PDF- signature.',
    };
  }

  // Verify %%EOF marker in trailing 2048 bytes to catch truncated streams
  const tailStart = Math.max(0, bytes.byteLength - 2048);
  const tailText = new TextDecoder('latin1').decode(bytes.subarray(tailStart));
  if (!tailText.includes('%%EOF')) {
    return {
      valid: false,
      reason: 'PDF file appears truncated (missing %%EOF trailer).',
    };
  }

  return { valid: true };
}

/**
 * Produces a clean, safe Windows/macOS/Linux filename ending in .pdf.
 */
export function sanitizePdfFilename(rawName: string, fallback = 'vtu-document.pdf'): string {
  const base = String(rawName || '')
    .replace(/[\\/:*?"<>|\r\n]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_.-]+|[_-]+$/g, '');

  const chosen = base || fallback;
  const withExt = chosen.toLowerCase().endsWith('.pdf') ? chosen : `${chosen}.pdf`;
  return withExt.slice(0, 140);
}

/**
 * Extracts filename from a Content-Disposition header if present.
 */
export function parseContentDispositionFilename(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const utf8Match = headerValue.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ''));
    } catch {
      // Fallback to standard filename
    }
  }
  const plainMatch = headerValue.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)/i);
  const raw = plainMatch?.[1] || plainMatch?.[2];
  return raw ? raw.trim().replace(/^"|"$/g, '') : null;
}

async function computeBrowserSha256Hex(bytes: Uint8Array): Promise<string | null> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      // Copy into a standalone ArrayBuffer so TypeScript & WebCrypto handle subarray views cleanly
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Non-secure context fallback
  }
  return null;
}

export interface DownloadVerifiedPdfOptions {
  url: string;
  fileName: string;
  preloadedBytes?: Uint8Array | null;
  expectedSha256?: string | null;
}

export interface DownloadVerifiedPdfResult {
  ok: true;
  fileName: string;
  byteLength: number;
  sha256?: string;
}

/**
 * Downloads a PDF using binary Fetch -> Content-Type + %PDF- + %%EOF + SHA-256 verification
 * -> Blob(application/pdf) -> ObjectURL download -> automatic cleanup.
 * Guarantees the browser never saves an HTML error page or JSON response as a corrupted .pdf file.
 */
export async function downloadVerifiedPdf(
  options: DownloadVerifiedPdfOptions
): Promise<DownloadVerifiedPdfResult> {
  let bytes: Uint8Array;
  let resolvedName = sanitizePdfFilename(options.fileName);
  let serverSha = options.expectedSha256 || null;

  if (options.preloadedBytes && options.preloadedBytes.byteLength > 0) {
    bytes = options.preloadedBytes;
  } else {
    const res = await fetch(options.url, {
      method: 'GET',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/pdf',
      },
    });

    if (!res.ok) {
      let detail = `Download failed (HTTP ${res.status}).`;
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        try {
          const payload = (await res.json()) as { error?: string };
          if (payload?.error) detail = payload.error;
        } catch {
          // Keep HTTP status message
        }
      }
      throw new Error(detail);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/pdf') && !contentType.includes('application/octet-stream')) {
      throw new Error(
        `Unexpected response type "${contentType || 'unknown'}". Expected application/pdf.`
      );
    }

    const headerFileName =
      res.headers.get('x-pdf-filename') ||
      parseContentDispositionFilename(res.headers.get('content-disposition'));
    if (headerFileName) {
      resolvedName = sanitizePdfFilename(headerFileName, resolvedName);
    }

    serverSha = res.headers.get('x-pdf-sha256') || serverSha;
    const expectedLengthHeader = res.headers.get('content-length');
    const contentEncoding = res.headers.get('content-encoding');

    const arrayBuffer = await res.arrayBuffer();
    bytes = new Uint8Array(arrayBuffer);

    if (expectedLengthHeader && !contentEncoding) {
      const expectedLength = Number(expectedLengthHeader);
      if (Number.isFinite(expectedLength) && expectedLength > 0 && bytes.byteLength !== expectedLength) {
        throw new Error(
          `Incomplete PDF download: received ${bytes.byteLength} of ${expectedLength} bytes.`
        );
      }
    }
  }

  const integrity = validatePdfBinary(bytes);
  if (!integrity.valid) {
    throw new Error(integrity.reason || 'Downloaded file failed PDF integrity validation.');
  }

  let verifiedSha: string | undefined;
  if (serverSha && /^[a-f0-9]{64}$/i.test(serverSha)) {
    const actualSha = await computeBrowserSha256Hex(bytes);
    if (actualSha) {
      if (actualSha.toLowerCase() !== serverSha.toLowerCase()) {
        throw new Error('Downloaded PDF failed SHA-256 checksum verification.');
      }
      verifiedSha = actualSha;
    }
  }

  // Create a clean standalone ArrayBuffer slice for the PDF Blob
  const exactCopy = new Uint8Array(bytes.byteLength);
  exactCopy.set(bytes);
  const blob = new Blob([exactCopy.buffer], { type: 'application/pdf' });
  const objectUrl = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = resolvedName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  // Give the browser download manager plenty of time to finish reading the Blob before revoking
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 30_000);

  return {
    ok: true,
    fileName: resolvedName,
    byteLength: bytes.byteLength,
    sha256: verifiedSha || serverSha || undefined,
  };
}
