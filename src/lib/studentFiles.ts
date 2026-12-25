import path from 'node:path';
import { indexPaper, type PaperIndex } from './paperQuestions';
import { extractPdfPagesFromBufferViaPython, loadPdfJsLazy } from './pdfRuntime';

export interface StudentFile {
  name: string;
  mimeType: string;
  dataBase64?: string;
  extractedText?: string;
  paper?: PaperIndex;
}

export const maxFileBytes = 15 * 1024 * 1024;
const formats: Record<string, string[]> = {
  pdf: ['application/pdf'], png: ['image/png'], jpg: ['image/jpeg'], jpeg: ['image/jpeg'], webp: ['image/webp'],
  txt: ['text/plain'], md: ['text/markdown', 'text/x-markdown'], csv: ['text/csv', 'application/vnd.ms-excel'],
  json: ['application/json', 'text/json'], py: ['text/x-python','application/x-python-code'],
  c: ['text/x-c','text/x-csrc'], cpp: ['text/x-c++src','text/x-c++','text/x-c'], java: ['text/x-java-source','text/x-java'],
  js: ['text/javascript','application/javascript'], ts: ['text/typescript','application/typescript','video/mp2t'],
  sql: ['application/sql','text/sql','application/x-sql'], html: ['text/html'],
};
async function pdfText(bytes: Buffer, indexQuestions: boolean) {
  const maxPages = indexQuestions ? 150 : 60;
  try {
    const pyOut = await extractPdfPagesFromBufferViaPython(bytes, maxPages, false);
    let text = '';
    const pages: string[] = [];
    for (const item of pyOut.pages) {
      if (text.length >= (indexQuestions ? 400000 : 24000)) break;
      const line = item.text.trim();
      pages.push(line);
      if (line) text += '\n[Attachment page ' + item.pdfPage + '] ' + line;
    }
    return { extractedText: text.slice(0, 24000), paper: indexQuestions ? indexPaper(pages, pyOut.totalPages) : undefined };
  } catch {
    // Fall back to lazy pdfjs-dist only when PyMuPDF subprocess isn't available
  }
  const { getDocument } = await loadPdfJsLazy();
  const task = getDocument({
    data: new Uint8Array(bytes), useSystemFonts: false, stopAtErrors: true,
    standardFontDataUrl: path.resolve('node_modules/pdfjs-dist/standard_fonts').replaceAll('\\','/') + '/',
  });
  try {
    const pdf = await task.promise;
    let text = '';
    const pages: string[] = [];
    for (let n = 1; n <= Math.min(pdf.numPages, indexQuestions ? 150 : 60) && text.length < (indexQuestions ? 400000 : 24000); n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const line = content.items.map((i: unknown) => (i && typeof i === 'object' && 'str' in i) ? String((i as { str: string }).str) + ((i as { hasEOL?: boolean }).hasEOL ? '\n' : ' ') : '').join('').trim();
      pages.push(line);
      if (line) text += '\n[Attachment page ' + n + '] ' + line;
      page.cleanup();
    }
    return {extractedText:text.slice(0, 24000), paper:indexQuestions ? indexPaper(pages,pdf.numPages) : undefined};
  } finally { await task.destroy(); }
}

export async function readStudentFiles(input: unknown, uploads: Express.Multer.File[], screenshot?: string, limit = maxFileBytes, indexQuestions = false) {
  const items = input ?? [];
  if (!Array.isArray(items) || items.length + uploads.length + Number(!!screenshot) > 3)
    throw new Error('Attach up to three files.');
  const files: StudentFile[] = [];
  if (screenshot) {
    const header = Buffer.from(screenshot.slice(0, 16), 'base64');
    const ext = header[0] === 255 ? 'jpg' : header[0] === 82 ? 'webp' : 'png';
    items.push({ name: 'screenshot.' + ext, mimeType: formats[ext][0], dataBase64: screenshot });
  }
  const list = items.map(item => {
    const data = item?.dataBase64;
    if (typeof data !== 'string' || data.length > Math.ceil(limit/3)*4 || Buffer.from(data,'base64').toString('base64') !== data)
      throw new Error('Invalid or oversized file encoding.');
    return { originalname: item.name, mimetype: item.mimeType, buffer: Buffer.from(data,'base64') };
  });
  for (const {originalname: name, mimetype, buffer} of [...list, ...uploads]) {
    if (typeof name !== 'string' || /[\\/\x00-\x1f]/.test(name) || name.length > 240 || !buffer.length || buffer.length > limit)
      throw new Error('Invalid file name, empty file or size limit exceeded.');
    const ext = path.extname(name).slice(1).toLowerCase();
    const allowed = formats[ext];
    const mime = typeof mimetype === 'string' ? mimetype.toLowerCase().split(';')[0] : '';
    if (!Array.isArray(allowed) || !mime) throw new Error('Unsupported attachment type.');
    const binary = allowed[0].startsWith('image/') || ext === 'pdf';
    if (!allowed.includes(mime) && (binary || !['text/plain','application/octet-stream'].includes(mime)))
      throw new Error('File type does not match the extension.');
    if (binary) {
      const valid = ext === 'pdf' ? buffer.subarray(0,5).toString() === '%PDF-'
        : ext === 'png' ? buffer.subarray(0,8).toString('hex') === '89504e470d0a1a0a' && buffer.subarray(12,16).toString() === 'IHDR'
        : ext === 'webp' ? buffer.subarray(0,4).toString() === 'RIFF' && buffer.subarray(8,12).toString() === 'WEBP'
        : buffer.subarray(0,3).toString('hex') === 'ffd8ff';
      if (!valid) throw new Error('Invalid PDF or image signature.');
      let details: Partial<StudentFile> = {};
      if (ext === 'pdf') {
        try { details = await pdfText(buffer,indexQuestions); }
        catch { throw new Error('Cannot read this PDF. Use an unlocked, valid PDF.'); }
      }
      files.push({ name, mimeType: allowed[0], dataBase64: buffer.toString('base64'), ...details });
    } else {
      let text: string;
      try { text = new TextDecoder('utf-8',{fatal:true}).decode(buffer); }
      catch { throw new Error('Use UTF-8 text for notes and code.'); }
      if (!text.trim() || /[\x00-\x08\x0e-\x1f]/.test(text)) throw new Error('Invalid or empty text file.');
      files.push({ name, mimeType: allowed[0], extractedText: text.slice(0,24000) + (text.length > 24000 ? '\n[Text truncated]' : '') });
    }
  }
  return files;
}
