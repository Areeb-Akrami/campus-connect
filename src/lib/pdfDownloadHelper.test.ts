import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseContentDispositionFilename,
  sanitizePdfFilename,
  validatePdfBinary,
} from './pdfDownloadHelper';

test('validatePdfBinary accepts a genuine complete PDF binary', () => {
  const validPdfStr =
    '%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
    '2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n' +
    'trailer\n<< /Root 1 0 R >>\n%%EOF\n';
  const bytes = new TextEncoder().encode(validPdfStr);
  const res = validatePdfBinary(bytes);
  assert.equal(res.valid, true);
});

test('validatePdfBinary rejects HTML error pages, JSON payloads, and truncated PDFs', () => {
  const htmlBytes = new TextEncoder().encode('<!DOCTYPE html><html><body>Error 403 Forbidden' + ' '.repeat(120) + '</body></html>');
  const htmlRes = validatePdfBinary(htmlBytes);
  assert.equal(htmlRes.valid, false);
  assert.match(htmlRes.reason || '', /HTML page/i);

  const jsonBytes = new TextEncoder().encode('{"error":"Unable to fetch PDF from source","status":502' + ' '.repeat(100) + '}');
  const jsonRes = validatePdfBinary(jsonBytes);
  assert.equal(jsonRes.valid, false);
  assert.match(jsonRes.reason || '', /JSON error/i);

  const truncatedBytes = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n' + 'x'.repeat(120));
  const truncRes = validatePdfBinary(truncatedBytes);
  assert.equal(truncRes.valid, false);
  assert.match(truncRes.reason || '', /truncated|%%EOF/i);

  const tinyRes = validatePdfBinary(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]));
  assert.equal(tinyRes.valid, false);
});

test('sanitizePdfFilename produces safe .pdf filenames and parseContentDispositionFilename extracts quoted names', () => {
  assert.equal(sanitizePdfFilename('BAD402 / DEC-2025:JAN-2026'), 'BAD402_DEC-2025_JAN-2026.pdf');
  assert.equal(sanitizePdfFilename('sch_1bphys202.pdf'), 'sch_1bphys202.pdf');
  assert.equal(sanitizePdfFilename(''), 'vtu-document.pdf');
  assert.equal(
    parseContentDispositionFilename('attachment; filename="BAD702_DEC-2025_JAN-2026_PYQ.pdf"'),
    'BAD702_DEC-2025_JAN-2026_PYQ.pdf'
  );
});
