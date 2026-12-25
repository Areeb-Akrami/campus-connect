import fs from 'fs';
import path from 'path';
import type { AcademicDocument, ExtractedFigure } from '../types/campus.ts';
import { getDocumentFiguresDir } from './diagramExtractor.ts';
import { cropCaptionedFigureViaPython } from './pdfRuntime.ts';

export interface FigureRepairResult {
  checked: number;
  repaired: Array<{ docId: string; figureId: string; pdfPage: number; figureNumber: string; width: number; height: number }>;
  skipped: number;
  errors: Array<{ docId: string; figureId: string; reason: string }>;
}

function readPngDimensions(filePath: string): { width: number; height: number } | null {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(24);
      const bytes = fs.readSync(fd, buf, 0, 24, 0);
      if (bytes < 24 || buf.toString('ascii', 1, 4) !== 'PNG' || buf.toString('ascii', 12, 16) !== 'IHDR') {
        return null;
      }
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function extractFigureNumber(fig: ExtractedFigure): string | null {
  const fromField = (fig.figureNumber || '').match(/(\d+(?:\.\d+)*)/);
  if (fromField) return fromField[1];
  const fromCaption = (fig.caption || '').match(/\b(?:figure|fig\.?)\s*(\d+(?:\.\d+)*)/i);
  return fromCaption ? fromCaption[1] : null;
}

/**
 * Repeatable, safe migration that detects missing or miscropped textbook figures
 * (for example wide prose-paragraph strips where a rule-bracketed diagram exists)
 * and regenerates them directly from the original PDF using PyMuPDF.
 */
export async function repairMiscroppedFigures(params: {
  documents: AcademicDocument[];
  uploadsDir: string;
  onlyDocId?: string;
  onlyPdfPage?: number;
  dryRun?: boolean;
}): Promise<FigureRepairResult> {
  const result: FigureRepairResult = { checked: 0, repaired: [], skipped: 0, errors: [] };

  for (const doc of params.documents) {
    if (params.onlyDocId && doc.id !== params.onlyDocId) continue;
    const pdfPath = path.join(params.uploadsDir, `${doc.id}.pdf`);
    if (!fs.existsSync(pdfPath)) continue;
    const figDir = getDocumentFiguresDir(doc.id);
    fs.mkdirSync(figDir, { recursive: true });

    for (const fig of doc.figures || []) {
      if (params.onlyPdfPage && fig.pdfPage !== params.onlyPdfPage) continue;
      const figNum = extractFigureNumber(fig);
      if (!figNum) {
        result.skipped++;
        continue;
      }
      result.checked++;

      const pngPath = path.join(figDir, `${fig.id}.png`);
      const curDims = fs.existsSync(pngPath) ? readPngDimensions(pngPath) : null;
      const aspectRatio = curDims && curDims.height > 0 ? curDims.width / curDims.height : 0;
      const looksSuspicious =
        !curDims ||
        curDims.width < 120 ||
        curDims.height < 140 ||
        aspectRatio > 3.2;

      if (!looksSuspicious && !params.onlyPdfPage) {
        result.skipped++;
        continue;
      }

      const tmpPng = path.join(figDir, `.repair-${fig.id}-${Date.now()}.png`);
      try {
        const ok = await cropCaptionedFigureViaPython(pdfPath, fig.pdfPage, figNum, tmpPng);
        if (!ok) {
          result.skipped++;
          continue;
        }
        const newDims = readPngDimensions(tmpPng);
        if (!newDims || newDims.width < 120 || newDims.height < 100) {
          fs.unlinkSync(tmpPng);
          result.skipped++;
          continue;
        }

        const heightImproved = !curDims || newDims.height >= curDims.height * 1.25;
        if (!heightImproved && curDims && curDims.height >= 140) {
          fs.unlinkSync(tmpPng);
          result.skipped++;
          continue;
        }

        if (!params.dryRun) {
          fs.renameSync(tmpPng, pngPath);
          fig.width = newDims.width;
          fig.height = newDims.height;
        } else {
          fs.unlinkSync(tmpPng);
        }

        result.repaired.push({
          docId: doc.id,
          figureId: fig.id,
          pdfPage: fig.pdfPage,
          figureNumber: figNum,
          width: newDims.width,
          height: newDims.height,
        });
      } catch (err) {
        try { if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng); } catch { /* ignore */ }
        result.errors.push({
          docId: doc.id,
          figureId: fig.id,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  return result;
}
