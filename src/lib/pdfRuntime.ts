import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import {fileURLToPath} from 'node:url';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const HELPER_PATH = fileURLToPath(new URL('./pdfHelper.py', import.meta.url));

let cachedPythonCmd: string | null = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cachedPdfJs: any = null;

export async function resolvePythonBinary(): Promise<string> {
  if (cachedPythonCmd) return cachedPythonCmd;
  for (const candidate of process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']) {
    try {
      await execFileAsync(candidate, ['-c', 'import pymupdf, PIL'], { timeout: 6000 });
      cachedPythonCmd = candidate;
      return candidate;
    } catch {
      // try next candidate
    }
  }
  throw new Error('Python PyMuPDF runtime unavailable.');
}

/**
 * Lazy-loads pdfjs-dist ONLY when Python/PyMuPDF cannot handle a request.
 * Avoids the ~183 MB permanent startup RSS cost observed when importing pdfjs-dist eagerly.
 */
export async function loadPdfJsLazy() {
  if (!cachedPdfJs) {
    cachedPdfJs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return cachedPdfJs;
}

export interface PyPdfPageBatchItem {
  pdfPage: number;
  text: string;
  imageCount: number;
  vectorPathCount: number;
}

export async function getPdfInfoViaPython(
  pdfPath: string
): Promise<{ totalPages: number; isEncrypted: boolean }> {
  const py = await resolvePythonBinary();
  const { stdout } = await execFileAsync(py, [HELPER_PATH, 'info', pdfPath], {
    timeout: 15000,
    maxBuffer: 2 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim()) as { totalPages: number; isEncrypted: boolean };
}

export async function extractPdfBatchViaPython(
  pdfPath: string,
  startPage: number,
  endPage: number,
  includeGraphics = true
): Promise<{ totalPages: number; pages: PyPdfPageBatchItem[] }> {
  const py = await resolvePythonBinary();
  const { stdout } = await execFileAsync(
    py,
    [HELPER_PATH, 'extract_batch', pdfPath, String(startPage), String(endPage), includeGraphics ? '1' : '0'],
    {
      timeout: 60000,
      maxBuffer: 24 * 1024 * 1024,
    }
  );
  return JSON.parse(stdout.trim()) as { totalPages: number; pages: PyPdfPageBatchItem[] };
}

/**
 * Convenience wrapper for extracting from a Buffer using a short-lived temp file,
 * immediately deleting the temp file on exit so neither disk nor Node RAM grows.
 */
export async function extractPdfPagesFromBufferViaPython(
  buffer: Buffer,
  maxPages = 1500,
  includeGraphics = false
): Promise<{ totalPages: number; pages: PyPdfPageBatchItem[] }> {
  const tmpFile = path.join(os.tmpdir(), `cc-pypdf-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.pdf`);
  fs.writeFileSync(tmpFile, buffer);
  try {
    const info = await getPdfInfoViaPython(tmpFile);
    if (info.isEncrypted) {
      throw new Error('PASSWORD_PROTECTED');
    }
    const targetEnd = Math.min(info.totalPages, maxPages);
    const pages: PyPdfPageBatchItem[] = [];
    const batchSize = 25;
    for (let start = 1; start <= targetEnd; start += batchSize) {
      const end = Math.min(targetEnd, start + batchSize - 1);
      const batch = await extractPdfBatchViaPython(tmpFile, start, end, includeGraphics);
      pages.push(...batch.pages);
      await new Promise<void>((r) => setImmediate(r));
    }
    return { totalPages: info.totalPages, pages };
  } finally {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup error
    }
  }
}

export async function extractPdfLinesFromBufferViaPython(
  buffer: Buffer,
  maxPages = 12
): Promise<{ totalPages: number; pages: PyPdfPageBatchItem[] }> {
  const tmpFile = path.join(os.tmpdir(), `cc-pylines-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.pdf`);
  fs.writeFileSync(tmpFile, buffer);
  try {
    const info = await getPdfInfoViaPython(tmpFile);
    if (info.isEncrypted) {
      throw new Error('PASSWORD_PROTECTED');
    }
    const py = await resolvePythonBinary();
    const targetEnd = Math.min(info.totalPages, maxPages);
    const { stdout } = await execFileAsync(
      py,
      [HELPER_PATH, 'extract_lines', tmpFile, '1', String(targetEnd)],
      {
        timeout: 45000,
        maxBuffer: 24 * 1024 * 1024,
      }
    );
    return JSON.parse(stdout.trim()) as { totalPages: number; pages: PyPdfPageBatchItem[] };
  } finally {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup error
    }
  }
}

export async function renderSinglePageToPngBase64(
  pdfPath: string,
  pageNum: number,
  dpi = 150
): Promise<string | null> {
  const tmpPng = path.join(os.tmpdir(), `cc-page-${process.pid}-${Date.now()}-${pageNum}.png`);
  try {
    const py = await resolvePythonBinary();
    await execFileAsync(py, [HELPER_PATH, 'render', pdfPath, String(pageNum), tmpPng, String(dpi)], {
      timeout: 25000,
    });
    if (!fs.existsSync(tmpPng)) return null;
    return fs.readFileSync(tmpPng).toString('base64');
  } catch {
    return null;
  } finally {
    try {
      if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng);
    } catch {
      // ignore
    }
  }
}

export async function cropCaptionedFigureViaPython(
  pdfPath: string,
  pageNum: number,
  figureNumber: string,
  outPng: string
): Promise<boolean> {
  try {
    const py = await resolvePythonBinary();
    const { stdout } = await execFileAsync(
      py,
      [HELPER_PATH, 'figure', pdfPath, String(pageNum), figureNumber, outPng],
      { timeout: 25000 }
    );
    const trimmed = stdout.trim();
    if (!trimmed) return false;
    return fs.existsSync(outPng) && fs.statSync(outPng).size > 1024;
  } catch {
    return false;
  }
}


export async function extractPageWords(pdfPath: string, page: number) {
  const {stdout} = await execFileAsync(await resolvePythonBinary(), [
    HELPER_PATH, 'words', pdfPath, String(page)
  ], {timeout: 30000, maxBuffer: 4 * 1024 * 1024});
  return JSON.parse(stdout) as {
    width: number;
    height: number;
    words: Array<[number,number,number,number,string]>;
  };
}

export async function readOcrSubset(pdfPath: string, pages: number[]) {
  const {stdout} = await execFileAsync(await resolvePythonBinary(), [
    HELPER_PATH, 'subset', pdfPath, pages.join(',')
  ], {encoding:'buffer', timeout: 60000, maxBuffer: 16 * 1024 * 1024});
  return stdout;
}
