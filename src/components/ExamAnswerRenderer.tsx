import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Image as ImageIcon,
  Layers,
  Maximize2,
  RotateCcw,
  Terminal,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ExtractedFigure } from '../types/campus';

interface ExamAnswerRendererProps {
  content: string;
  figures?: ExtractedFigure[];
  onJumpToPage?: (pdfPage: number, figure?: ExtractedFigure) => void;
}

type Block =
  | { type: 'h1'; text: string }
  | { type: 'h2'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'h4'; text: string }
  | { type: 'figure'; figureId: string }
  | { type: 'layers'; rows: Array<{ name: string; detail: string; pdu?: string }> }
  | { type: 'diagram'; title?: string; code: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'tip'; title: string; body: string }
  | { type: 'hr' }
  | { type: 'p'; text: string };

const LAYER_PALETTES = [
  {
    bg: 'bg-indigo-50/90 dark:bg-indigo-950/55',
    border: 'border-indigo-300/90 dark:border-indigo-700/70',
    numBg: 'bg-indigo-600 dark:bg-indigo-500 text-white',
    title: 'text-indigo-950 dark:text-indigo-100',
    pdu: 'text-indigo-700 dark:text-indigo-300',
  },
  {
    bg: 'bg-sky-50/90 dark:bg-sky-950/55',
    border: 'border-sky-300/90 dark:border-sky-700/70',
    numBg: 'bg-sky-600 dark:bg-sky-500 text-white',
    title: 'text-sky-950 dark:text-sky-100',
    pdu: 'text-sky-700 dark:text-sky-300',
  },
  {
    bg: 'bg-teal-50/90 dark:bg-teal-950/55',
    border: 'border-teal-300/90 dark:border-teal-700/70',
    numBg: 'bg-teal-600 dark:bg-teal-500 text-white',
    title: 'text-teal-950 dark:text-teal-100',
    pdu: 'text-teal-700 dark:text-teal-300',
  },
  {
    bg: 'bg-emerald-50/90 dark:bg-emerald-950/55',
    border: 'border-emerald-300/90 dark:border-emerald-700/70',
    numBg: 'bg-emerald-600 dark:bg-emerald-500 text-white',
    title: 'text-emerald-950 dark:text-emerald-100',
    pdu: 'text-emerald-700 dark:text-emerald-300',
  },
  {
    bg: 'bg-amber-50/90 dark:bg-amber-950/50',
    border: 'border-amber-300/90 dark:border-amber-700/70',
    numBg: 'bg-amber-600 dark:bg-amber-500 text-white',
    title: 'text-amber-950 dark:text-amber-100',
    pdu: 'text-amber-800 dark:text-amber-300',
  },
  {
    bg: 'bg-orange-50/90 dark:bg-orange-950/50',
    border: 'border-orange-300/90 dark:border-orange-700/70',
    numBg: 'bg-orange-600 dark:bg-orange-500 text-white',
    title: 'text-orange-950 dark:text-orange-100',
    pdu: 'text-orange-800 dark:text-orange-300',
  },
  {
    bg: 'bg-rose-50/90 dark:bg-rose-950/50',
    border: 'border-rose-300/90 dark:border-rose-700/70',
    numBg: 'bg-rose-600 dark:bg-rose-500 text-white',
    title: 'text-rose-950 dark:text-rose-100',
    pdu: 'text-rose-800 dark:text-rose-300',
  },
];

function renderInline(text: string): React.ReactNode {
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\$(?!\d+(?:[.,]\d+)?\b)[^$\n]{1,64}\$|\*[^*\n]+\*)/g;
  const parts = text.split(tokenRegex);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-[#EFECE5] dark:bg-[#1D2025] px-1.5 py-0.5 font-mono text-[0.86em] text-[#1B5E4B] dark:text-[#34A07D]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
      const expr = part
        .slice(1, -1)
        .replace(/\\times/g, '×')
        .replace(/\\le/g, '≤')
        .replace(/\\ge/g, '≥')
        .replace(/\\lceil/g, '⌈')
        .replace(/\\rceil/g, '⌉')
        .replace(/\\log/g, 'log')
        .replace(/\\text\{([^}]+)\}/g, '$1');
      return (
        <code
          key={idx}
          className="rounded bg-[#EFECE5]/80 dark:bg-[#1D2025] px-1.5 py-0.5 font-mono text-[0.86em] text-[#18181B] dark:text-[#E4E4E7]"
        >
          {expr}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={idx} className="italic text-[#27272A] dark:text-[#E4E4E7]">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function buildAsciiFromLayers(
  rows: Array<{ name: string; detail: string; pdu?: string }>
): string {
  const width = 56;
  const top = `+${'-'.repeat(width)}+`;
  const lines: string[] = [];
  rows.forEach((row, idx) => {
    const label = row.pdu ? `${row.name}  [${row.pdu}]` : row.name;
    const truncatedLabel = label.length > width - 4 ? `${label.slice(0, width - 5)}…` : label;
    const truncatedDetail =
      row.detail.length > width - 4 ? `${row.detail.slice(0, width - 5)}…` : row.detail;
    lines.push(top);
    lines.push(`|  ${truncatedLabel.padEnd(width - 2)}|`);
    if (truncatedDetail) {
      lines.push(`|  ${truncatedDetail.padEnd(width - 2)}|`);
    }
    lines.push(top);
    if (idx < rows.length - 1) {
      lines.push(`${' '.repeat(Math.floor(width / 2) - 1)}│ ▲`);
      lines.push(`${' '.repeat(Math.floor(width / 2) - 1)}▼ │`);
    }
  });
  return lines.join('\n');
}

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false;
  return /^\|?[\s:-]+(\|[\s:-]+)+\|?$/.test(trimmed);
}

/**
 * Pre-processes raw answer text so that every [[TEXTBOOK_FIGURE:id]] token
 * appears on its own dedicated line. Ollama sometimes places the token inline
 * within a paragraph or multiple tokens on a single line.
 */
function isolateFigureTokens(raw: string): string {
  if (!raw) return '';
  // 1. Strip bullet dashes or bold/italic markers wrapped directly around the figure token
  let text = raw.replace(
    /(?:^|\n)\s*[-*•]?\s*[*_]{0,2}(\[\[\s*TEXTBOOK_FIGURE:\s*[a-zA-Z0-9._-]+\s*\]\])[*_]{0,2}/g,
    '\n\n$1\n\n'
  );

  // 2. Ensure every [[TEXTBOOK_FIGURE:...]] is on its own dedicated line surrounded by newlines
  text = text.replace(
    /(\[\[\s*TEXTBOOK_FIGURE:\s*[a-zA-Z0-9._-]+\s*\]\])/g,
    '\n\n$1\n\n'
  );

  return text;
}

export function parseExamMarkdown(raw: string): Block[] {
  const lines = isolateFigureTokens(raw).replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Inline original extracted textbook figure token: [[TEXTBOOK_FIGURE:fig-p2-1]]
    const figureTokenMatch = trimmed.match(/^\[\[\s*TEXTBOOK_FIGURE:\s*([a-zA-Z0-9._-]+)\s*\]\]$/);
    if (figureTokenMatch) {
      blocks.push({ type: 'figure', figureId: figureTokenMatch[1] });
      i++;
      continue;
    }

    // Fenced blocks: ```layers, ```diagram, ```ascii, ```text, ```
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().toLowerCase();
      const bodyLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        bodyLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing ```

      if (lang === 'layers' || lang === 'layer-stack' || lang === 'stack') {
        const rows = bodyLines
          .map((l) => l.trim())
          .filter((l) => l && !/^[-|:\s]+$/.test(l))
          .map((l) => {
            const parts = l.split('|').map((p) => p.trim());
            return {
              name: parts[0] || l,
              detail: parts[1] || '',
              pdu: parts[2] || undefined,
            };
          });
        if (rows.length > 0) {
          blocks.push({ type: 'layers', rows });
        }
      } else {
        const code = bodyLines.join('\n').replace(/^\n+|\n+$/g, '');
        if (code) {
          blocks.push({
            type: 'diagram',
            title:
              lang && lang !== 'text' && lang !== 'ascii' && lang !== 'diagram'
                ? lang.toUpperCase()
                : undefined,
            code,
          });
        }
      }
      continue;
    }

    // Horizontal rule
    if (/^[-*_]{3,}$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // Unescape any backslash-escaped headings (e.g. \####, \###, \##, \#)
    const unescapedLine = trimmed.replace(/^\\+(#{1,6}\s+)/, '$1');

    // Headings
    if (unescapedLine.startsWith('#### ')) {
      blocks.push({ type: 'h4', text: unescapedLine.slice(5).trim() });
      i++;
      continue;
    }
    if (unescapedLine.startsWith('### ')) {
      blocks.push({ type: 'h3', text: unescapedLine.slice(4).trim() });
      i++;
      continue;
    }
    if (unescapedLine.startsWith('## ')) {
      const headingText = unescapedLine.slice(3).trim();
      // Detect Important Exam Tip section and collect its paragraph(s) into a clean callout card
      if (/important\s+exam\s+tip|exam\s+tip/i.test(headingText)) {
        const tipLines: string[] = [];
        i++;
        while (
          i < lines.length &&
          !lines[i].trim().replace(/^\\+(#{1,6}\s+)/, '$1').startsWith('#') &&
          !lines[i].trim().startsWith('```')
        ) {
          if (lines[i].trim()) tipLines.push(lines[i].trim());
          i++;
        }
        blocks.push({
          type: 'tip',
          title: headingText.replace(/^\d+\.\s*/, ''),
          body: tipLines.join('\n'),
        });
        continue;
      }
      blocks.push({ type: 'h2', text: headingText });
      i++;
      continue;
    }
    if (unescapedLine.startsWith('# ')) {
      blocks.push({ type: 'h1', text: unescapedLine.slice(2).trim() });
      i++;
      continue;
    }

    // Markdown pipe tables
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = parseTableRow(trimmed);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      if (headers.length > 0 && rows.length > 0) {
        blocks.push({ type: 'table', headers, rows });
        continue;
      }
    }

    // Single-line **Important Exam Tip:** paragraph
    if (/^\*\*(?:Important\s+)?Exam\s+Tip:?\*\*/i.test(trimmed)) {
      blocks.push({
        type: 'tip',
        title: 'Important Exam Tip',
        body: trimmed.replace(/^\*\*(?:Important\s+)?Exam\s+Tip:?\*\*\s*/i, ''),
      });
      i++;
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, '').trim());
        i++;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, '').trim());
        i++;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Regular paragraph (merge consecutive plain lines)
    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().replace(/^\\+(#{1,6}\s+)/, '$1').startsWith('#') &&
      !lines[i].trim().startsWith('```') &&
      !/^\[\[\s*TEXTBOOK_FIGURE:\s*[a-zA-Z0-9._-]+\s*\]\]$/.test(lines[i].trim()) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^[-*_]{3,}$/.test(lines[i].trim()) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: 'p', text: paraLines.join(' ') });
  }

  return blocks;
}

const LayerDiagramCard: React.FC<{
  rows: Array<{ name: string; detail: string; pdu?: string }>;
}> = ({ rows }) => {
  const [asciiMode, setAsciiMode] = useState(false);
  const [copied, setCopied] = useState(false);

  const asciiText = buildAsciiFromLayers(rows);

  const handleCopy = () => {
    navigator.clipboard?.writeText(asciiText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <figure className="my-3.5 overflow-hidden rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#121417]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#181B20] px-3 py-2 text-[11px]">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[#18181B] dark:text-[#F4F4F5]">
          <Layers className="h-3.5 w-3.5 text-[#1B5E4B] dark:text-[#34A07D]" />
          Layered Architecture Diagram ({rows.length} Layers)
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAsciiMode((v) => !v)}
            className="inline-flex items-center gap-1 rounded border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#0D0E10] px-2 py-0.5 text-[11px] font-medium text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5] whitespace-nowrap"
          >
            <Terminal className="h-3 w-3" />
            {asciiMode ? 'Visual Layers' : 'Handwritten Box View'}
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#0D0E10] px-2 py-0.5 text-[11px] font-medium text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5] whitespace-nowrap"
          >
            {copied ? <Check className="h-3 w-3 text-[#1B5E4B]" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Copied' : 'Copy ASCII'}
          </button>
        </div>
      </div>

      {asciiMode ? (
        <pre className="overflow-x-auto bg-[#FBFBF9] dark:bg-[#0B0C0E] p-3.5 font-mono text-[11.5px] leading-[1.45] text-[#18181B] dark:text-[#E4E4E7]">
          {asciiText}
        </pre>
      ) : (
        <div className="p-3.5">
          <div className="mx-auto max-w-lg space-y-1">
            {rows.map((row, idx) => {
              const palette = LAYER_PALETTES[idx % LAYER_PALETTES.length];
              const layerNum = rows.length - idx;
              return (
                <React.Fragment key={`${row.name}-${idx}`}>
                  <div
                    className={`flex items-center justify-between gap-2.5 rounded-md border px-3 py-2 ${palette.bg} ${palette.border}`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[11px] font-semibold tabular-nums ${palette.numBg}`}
                      >
                        {layerNum}
                      </span>
                      <div className="min-w-0">
                        <p className={`text-xs font-semibold leading-snug ${palette.title}`}>
                          {row.name}
                        </p>
                        {row.detail && (
                          <p className="text-[11px] leading-snug text-[#52525B] dark:text-[#D4D4D8]">
                            {row.detail}
                          </p>
                        )}
                      </div>
                    </div>
                    {row.pdu && (
                      <span
                        className={`shrink-0 font-mono text-[10.5px] font-semibold tabular-nums whitespace-nowrap ${palette.pdu}`}
                      >
                        {row.pdu}
                      </span>
                    )}
                  </div>
                  {idx < rows.length - 1 && (
                    <div
                      aria-hidden="true"
                      className="flex justify-center py-0.5 font-mono text-[10px] leading-none text-[#71717A] dark:text-[#A1A1AA] select-none"
                    >
                      ↓ ↑
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      )}
    </figure>
  );
};

const BoxDiagramCard: React.FC<{ title?: string; code: string }> = ({ title, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <figure className="my-3.5 overflow-hidden rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#121417]">
      <div className="flex items-center justify-between gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#181B20] px-3 py-1.5 text-[11px]">
        <span className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">
          {title ? `${title} Diagram` : 'Exam Diagram (Handwritten-Ready Layout)'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#0D0E10] px-2 py-0.5 text-[11px] font-medium text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5] whitespace-nowrap"
        >
          {copied ? <Check className="h-3 w-3 text-[#1B5E4B]" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto bg-[#FBFBF9] dark:bg-[#0B0C0E] p-3.5 font-mono text-[11.5px] leading-[1.45] text-[#18181B] dark:text-[#E4E4E7]">
        {code}
      </pre>
    </figure>
  );
};

const OriginalTextbookFigureCard: React.FC<{
  figure: ExtractedFigure;
  onJumpToPage?: (pdfPage: number, figure?: ExtractedFigure) => void;
}> = ({ figure, onJumpToPage }) => {
  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    if (!zoomOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomOpen]);

  // Never display a confirmed non-diagram or broken image as an Original Textbook Figure.
  // Note: verifiedStageB may be absent when Gemini Vision is offline; that is acceptable —
  // Stage A geometric + caption verification is sufficient for rendering.
  if (figure.verifiedStageA === false || imageFailed) {
    return null;
  }

  return (
    <>
      <figure
        data-testid={`extracted-figure-${figure.id}`}
        className="my-3.5 overflow-hidden rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#121417]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#181B20] px-3 py-2 text-[11px]">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-[#18181B] dark:text-[#F4F4F5]">
            <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#1B5E4B] dark:text-[#34A07D]" />
            <span className="truncate">Verified Original Textbook Figure</span>
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[10.5px] text-[#57534E] dark:text-[#A1A1AA] tabular-nums whitespace-nowrap">
              PDF Page {figure.pdfPage}
              {figure.printedLabel ? ` · Printed Page ${figure.printedLabel}` : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                setZoomScale(1);
                setZoomOpen(true);
              }}
              aria-label={`Zoom diagram ${figure.caption}`}
              className="inline-flex items-center gap-1 rounded border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#0D0E10] px-2 py-0.5 text-[11px] font-medium text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5] whitespace-nowrap"
            >
              <Maximize2 className="h-3 w-3" />
              Zoom
            </button>
          </div>
        </div>

        {/* Crisp white textbook paper backdrop preserves original ink & vector colors in both light and dark modes */}
        <div className="flex justify-center bg-white p-3 sm:p-4">
          <img
            src={figure.imageUrl}
            alt={figure.caption}
            loading="eager"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            onClick={() => {
              if (onJumpToPage) return onJumpToPage(figure.pdfPage,figure);
              setZoomScale(1);
              setZoomOpen(true);
            }}
            className="max-h-[380px] w-auto max-w-full cursor-zoom-in rounded object-contain"
          />
        </div>

        <figcaption className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2]/70 dark:bg-[#15171A] px-3 py-2 text-xs">
          <span className="font-medium text-[#18181B] dark:text-[#F4F4F5]">
            {figure.caption}
          </span>
          {onJumpToPage && (
            <button
              type="button"
              onClick={() => onJumpToPage(figure.pdfPage,figure)}
              className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline whitespace-nowrap shrink-0"
            >
              <BookOpen className="h-3 w-3" />
              Open PDF Page {figure.pdfPage} →
            </button>
          )}
        </figcaption>
      </figure>

      {zoomOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Zoomed textbook diagram: ${figure.caption}`}
          className="fixed inset-0 z-50 flex flex-col bg-black/80 p-4 backdrop-blur-xs"
          onClick={() => setZoomOpen(false)}
        >
          <div
            className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 rounded-t-xl border border-[#26292E] bg-[#15171A] px-4 py-3 text-xs text-[#F4F4F5]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <p className="truncate font-semibold">{figure.caption}</p>
              <p className="font-mono text-[11px] text-[#A1A1AA] tabular-nums">
                PDF Page {figure.pdfPage}
                {figure.printedLabel ? ` · Printed Page ${figure.printedLabel}` : ''} · {figure.width}×{figure.height}px
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setZoomScale((s) => Math.max(0.5, Number((s - 0.25).toFixed(2))))}
                aria-label="Zoom out diagram"
                className="rounded-md border border-[#26292E] bg-[#0D0E10] p-1.5 text-[#D4D4D8] hover:text-white"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="w-12 text-center font-mono text-[11px] tabular-nums">
                {Math.round(zoomScale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoomScale((s) => Math.min(2.5, Number((s + 0.25).toFixed(2))))}
                aria-label="Zoom in diagram"
                className="rounded-md border border-[#26292E] bg-[#0D0E10] p-1.5 text-[#D4D4D8] hover:text-white"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoomScale(1)}
                aria-label="Reset diagram zoom"
                className="rounded-md border border-[#26292E] bg-[#0D0E10] p-1.5 text-[#D4D4D8] hover:text-white"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoomOpen(false)}
                aria-label="Close zoom preview"
                className="ml-1 rounded-md border border-[#26292E] bg-[#0D0E10] p-1.5 text-[#D4D4D8] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div
            className="mx-auto flex flex-1 w-full max-w-5xl items-center justify-center overflow-auto rounded-b-xl border-x border-b border-[#26292E] bg-white p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={figure.imageUrl}
              alt={figure.caption}
              referrerPolicy="no-referrer"
              style={{ transform: `scale(${zoomScale})`, transformOrigin: 'center center' }}
              className="max-h-full max-w-full object-contain transition-transform duration-150"
            />
          </div>
        </div>
      )}
    </>
  );
};

export const ExamAnswerRenderer: React.FC<ExamAnswerRendererProps> = ({
  content,
  figures = [],
  onJumpToPage,
}) => {
  const blocks = parseExamMarkdown(content);
  const figureMap = new Map(figures.map((f) => [f.id, f]));
  const renderedFigureIds = new Set<string>();

  return (
    <div className="space-y-3 text-[13.5px] leading-[1.68] text-[#27272A] dark:text-[#D4D4D8]">
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'h1':
            return (
              <h1
                key={idx}
                className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-2 font-editorial text-lg font-semibold leading-snug text-[#18181B] dark:text-[#F4F4F5]"
              >
                {renderInline(block.text)}
              </h1>
            );
          case 'h2':
            return (
              <h2
                key={idx}
                className="pt-1.5 font-sans text-sm font-semibold text-[#1B5E4B] dark:text-[#34A07D]"
              >
                {renderInline(block.text)}
              </h2>
            );
          case 'h3':
            return (
              <h3
                key={idx}
                className="pt-0.5 font-sans text-[13px] font-semibold text-[#18181B] dark:text-[#F4F4F5]"
              >
                {renderInline(block.text)}
              </h3>
            );
          case 'h4':
            return (
              <h4
                key={idx}
                className="pt-1 font-sans text-xs font-bold uppercase tracking-wider text-[#18181B] dark:text-[#E4E4E7]"
              >
                {renderInline(block.text)}
              </h4>
            );
          case 'figure': {
            const cleanId = block.figureId.replace(/\.png$/i, '');
            // Prevent duplicate renderings of the exact same figure card in one answer
            if (renderedFigureIds.has(cleanId)) return null;

            const matchedFigure =
              figureMap.get(block.figureId) ||
              figureMap.get(cleanId) ||
              figures.find((f) => f.id === cleanId || f.id.startsWith(cleanId));

            if (!matchedFigure) return null;
            renderedFigureIds.add(cleanId);

            // Ensure valid imageUrl fallback
            const resolvedFigure: ExtractedFigure = {
              ...matchedFigure,
              imageUrl:
                matchedFigure.imageUrl ||
                (matchedFigure.documentId
                  ? `/api/documents/${matchedFigure.documentId}/figures/${matchedFigure.id}.png`
                  : ''),
            };

            return (
              <OriginalTextbookFigureCard
                key={`${block.figureId}-${idx}`}
                figure={resolvedFigure}
                onJumpToPage={onJumpToPage}
              />
            );
          }
          case 'layers':
            return <LayerDiagramCard key={idx} rows={block.rows} />;
          case 'diagram':
            return <BoxDiagramCard key={idx} title={block.title} code={block.code} />;
          case 'table':
            return (
              <div
                key={idx}
                className="my-3 overflow-x-auto rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#121417]"
              >
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#181B20] text-[#18181B] dark:text-[#F4F4F5]">
                    <tr>
                      {block.headers.map((header, hIdx) => (
                        <th key={hIdx} className="px-3 py-2 font-semibold whitespace-nowrap">
                          {renderInline(header)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                    {block.rows.map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className={
                          rIdx % 2 === 1 ? 'bg-[#F7F6F2]/55 dark:bg-[#15171A]/60' : ''
                        }
                      >
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className={`px-3 py-2 align-top tabular-nums ${
                              cIdx === 0
                                ? 'font-medium text-[#18181B] dark:text-[#F4F4F5]'
                                : 'text-[#3F3F46] dark:text-[#D4D4D8]'
                            }`}
                          >
                            {renderInline(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'ul':
            return (
              <ul key={idx} className="list-disc space-y-1.5 pl-5">
                {block.items.map((item, iIdx) => (
                  <li key={iIdx} className="leading-[1.6]">
                    {renderInline(item)}
                  </li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={idx} className="list-decimal space-y-1.5 pl-5 tabular-nums">
                {block.items.map((item, iIdx) => (
                  <li key={iIdx} className="leading-[1.6]">
                    {renderInline(item)}
                  </li>
                ))}
              </ol>
            );
          case 'tip':
            return (
              <div
                key={idx}
                className="mt-3 rounded-lg border border-[#1B5E4B]/30 dark:border-[#34A07D]/35 bg-[#E8F2EE]/70 dark:bg-[#1B5E4B]/15 p-3.5"
              >
                <p className="text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                  {block.title}
                </p>
                <div className="mt-1 space-y-1 text-xs leading-relaxed text-[#18181B] dark:text-[#E4E4E7]">
                  {block.body.split('\n').map((line, lIdx) => (
                    <p key={lIdx}>{renderInline(line.replace(/^[-*•]\s+/, ''))}</p>
                  ))}
                </div>
              </div>
            );
          case 'hr':
            return (
              <hr key={idx} className="my-2 border-[#E5E2DC] dark:border-[#26292E]" />
            );
          case 'p':
          default:
            return (
              <p key={idx} className="leading-[1.68]">
                {renderInline(block.text)}
              </p>
            );
        }
      })}
    </div>
  );
};
