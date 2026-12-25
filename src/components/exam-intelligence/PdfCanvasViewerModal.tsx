import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  ShieldCheck,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  downloadVerifiedPdf,
  validatePdfBinary,
} from '../../lib/pdfDownloadHelper';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfViewerDocumentTarget {
  title: string;
  subtitle: string;
  sourceLabel:
    | 'VTU Circle'
    | 'VTU Sync'
    | 'Student Upload'
    | 'Prescribed Textbook'
    | 'Student Textbook'
    | 'Lecturer Notes'
    | 'Slides';
  sourcePageUrl?: string;
  pdfUrl: string;
  downloadFileName: string;
  initialPage?: number;
}

interface PdfCanvasViewerModalProps {
  document: PdfViewerDocumentTarget | null;
  onClose: () => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.75;
const ZOOM_STEP = 0.2;

export const PdfCanvasViewerModal: React.FC<PdfCanvasViewerModalProps> = ({
  document: docTarget,
  onClose,
}) => {
  const modalRootRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadingTaskRef = useRef<pdfjsLib.PDFDocumentLoadingTask | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const verifiedPdfBytesRef = useRef<Uint8Array | null>(null);
  const fullSha256Ref = useRef<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [renderingPage, setRenderingPage] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(1.1);
  const [fitToWidth, setFitToWidth] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [sha256Prefix, setSha256Prefix] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [containerWidth, setContainerWidth] = useState(820);

  // Measure available canvas container width for Fit to Width
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !docTarget) return;
    const updateWidth = () => {
      const nextWidth = Math.max(320, el.clientWidth - 48);
      setContainerWidth(nextWidth);
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [docTarget, isFullscreen]);

  // Load PDF bytes via backend proxy (never embeds an iframe, so Edge/Chrome never block it)
  useEffect(() => {
    if (!docTarget) return;
    let cancelled = false;
    const abortController = new AbortController();

    const loadPdf = async () => {
      setLoading(true);
      setError(null);
      setDownloadError(null);
      setNumPages(0);
      setCurrentPage(1);
      setPageInput('1');
      setSha256Prefix(null);
      verifiedPdfBytesRef.current = null;
      fullSha256Ref.current = null;

      if (loadingTaskRef.current) {
        try {
          await loadingTaskRef.current.destroy();
        } catch {
          // Ignore destroy errors
        }
        loadingTaskRef.current = null;
      }
      pdfDocRef.current = null;

      try {
        // Use HTTP Range loading directly through PDF.js so large PDFs render page 1 promptly without buffering the whole file in RAM
        const loadingTask = pdfjsLib.getDocument({
          url: docTarget.pdfUrl,
          withCredentials: true,
          useSystemFonts: true,
          disableAutoFetch: true,
          disableStream: true,
          rangeChunkSize: 262144,
        });
        loadingTaskRef.current = loadingTask;
        const pdf = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy();
          return;
        }

        pdfDocRef.current = pdf;
        setNumPages(pdf.numPages);
        const startPage = Math.max(
          1,
          Math.min(pdf.numPages, Math.floor(docTarget.initialPage || 1))
        );
        setCurrentPage(startPage);
        setPageInput(String(startPage));
      } catch (rangeErr) {
        if (cancelled || (rangeErr instanceof Error && rangeErr.name === 'AbortError')) return;
        // Fallback for endpoints that do not support byte ranges or return structured JSON errors
        try {
          const res = await fetch(docTarget.pdfUrl, {
            signal: abortController.signal,
            credentials: 'same-origin',
            headers: { Accept: 'application/pdf' },
          });
          if (!res.ok) {
            let detail = `Unable to load PDF (HTTP ${res.status}).`;
            try {
              const errJson = await res.json();
              if (errJson?.error) detail = String(errJson.error);
            } catch {
              // Non-JSON response
            }
            throw new Error(detail);
          }

          const contentType = (res.headers.get('content-type') || '').toLowerCase();
          if (!contentType.includes('application/pdf') && !contentType.includes('application/octet-stream')) {
            throw new Error(`Unexpected response type (${contentType || 'unknown'}). Expected a PDF file.`);
          }

          const shaHeader = res.headers.get('X-PDF-SHA256');
          if (shaHeader && !cancelled) {
            fullSha256Ref.current = shaHeader;
            setSha256Prefix(shaHeader.slice(0, 12));
          }

          const arrayBuffer = await res.arrayBuffer();
          if (cancelled) return;

          const preservedBytes = new Uint8Array(arrayBuffer.slice(0));
          const check = validatePdfBinary(preservedBytes);
          if (!check.valid) {
            throw new Error(check.reason || 'Retrieved file is not a valid PDF document.');
          }
          verifiedPdfBytesRef.current = preservedBytes;

          const loadingTask = pdfjsLib.getDocument({
            data: new Uint8Array(arrayBuffer),
            useSystemFonts: true,
          });
          loadingTaskRef.current = loadingTask;
          const pdf = await loadingTask.promise;
          if (cancelled) {
            await loadingTask.destroy();
            return;
          }

          pdfDocRef.current = pdf;
          setNumPages(pdf.numPages);
          const startPage = Math.max(
            1,
            Math.min(pdf.numPages, Math.floor(docTarget.initialPage || 1))
          );
          setCurrentPage(startPage);
          setPageInput(String(startPage));
        } catch (err) {
          if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
          setError(
            err instanceof Error
              ? err.message
              : 'Unable to render this PDF inside CampusConnect.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadPdf();

    return () => {
      cancelled = true;
      abortController.abort();
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore cancellation errors
        }
        renderTaskRef.current = null;
      }
    };
  }, [docTarget, reloadNonce]);

  // Cleanup PDF loading task on unmount
  useEffect(() => {
    return () => {
      if (loadingTaskRef.current) {
        void loadingTaskRef.current.destroy();
        loadingTaskRef.current = null;
      }
      pdfDocRef.current = null;
    };
  }, []);

  // Render active page onto HiDPI HTML5 <canvas>
  useEffect(() => {
    const pdf = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (!pdf || !canvas || numPages === 0 || loading || error) return;

    let cancelled = false;

    const renderPage = async () => {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore cancel error
        }
        renderTaskRef.current = null;
      }

      setRenderingPage(true);
      try {
        const page = await pdf.getPage(currentPage);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const effectiveScale = fitToWidth
          ? Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, containerWidth / baseViewport.width))
          : zoom;

        if (fitToWidth && Math.abs(effectiveScale - zoom) > 0.02) {
          setZoom(Number(effectiveScale.toFixed(2)));
        }

        const viewport = page.getViewport({ scale: effectiveScale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, viewport.width, viewport.height);

        const task = page.render({
          canvasContext: ctx,
          viewport,
          canvas,
        });
        renderTaskRef.current = task;
        await task.promise;
        ctx.restore();
      } catch (err) {
        if (
          !cancelled &&
          err instanceof Error &&
          err.name !== 'RenderingCancelledException'
        ) {
          setError(`Failed to render page ${currentPage}: ${err.message}`);
        }
      } finally {
        if (!cancelled) setRenderingPage(false);
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
    };
  }, [currentPage, numPages, zoom, fitToWidth, containerWidth, loading, error]);

  const goToPage = useCallback(
    (next: number) => {
      if (numPages <= 0) return;
      const clamped = Math.max(1, Math.min(numPages, next));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
    },
    [numPages]
  );

  const handleZoomIn = useCallback(() => {
    setFitToWidth(false);
    setZoom((prev) => Math.min(MAX_ZOOM, Number((prev + ZOOM_STEP).toFixed(2))));
  }, []);

  const handleZoomOut = useCallback(() => {
    setFitToWidth(false);
    setZoom((prev) => Math.max(MIN_ZOOM, Number((prev - ZOOM_STEP).toFixed(2))));
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    const nextState = !isFullscreen;
    setIsFullscreen(nextState);
    try {
      if (nextState && modalRootRef.current?.requestFullscreen) {
        await modalRootRef.current.requestFullscreen();
      } else if (!nextState && document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Sandboxed iframe may disallow native Fullscreen API; modal fills 100vw x 100vh cleanly via CSS fallback
    }
  }, [isFullscreen]);

  // Sync Escape & Arrow keyboard navigation
  useEffect(() => {
    if (!docTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key === 'Escape') {
        if (isFullscreen) {
          setIsFullscreen(false);
        } else {
          onClose();
        }
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        goToPage(currentPage + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        goToPage(currentPage - 1);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleZoomIn();
      } else if (e.key === '-') {
        e.preventDefault();
        handleZoomOut();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [docTarget, currentPage, goToPage, handleZoomIn, handleZoomOut, isFullscreen, onClose]);

  const handleDownloadPdf = useCallback(async () => {
    if (!docTarget || downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const downloadUrl = docTarget.pdfUrl.includes('?')
        ? `${docTarget.pdfUrl}&download=1`
        : `${docTarget.pdfUrl}?download=1`;

      await downloadVerifiedPdf({
        url: downloadUrl,
        fileName: docTarget.downloadFileName,
        preloadedBytes: verifiedPdfBytesRef.current,
        expectedSha256: fullSha256Ref.current,
      });
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : 'Unable to download verified PDF.'
      );
    } finally {
      setDownloading(false);
    }
  }, [docTarget, downloading]);

  if (!docTarget) return null;

  return (
    <div
      ref={modalRootRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${docTarget.title} PDF Viewer`}
      data-testid="pdf-canvas-viewer-modal"
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/65 ${
        isFullscreen ? 'p-0' : 'p-2 sm:p-5'
      }`}
    >
      <div
        className={`flex flex-col border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] shadow-2xl overflow-hidden ${
          isFullscreen ? 'h-full w-full rounded-none' : 'h-[92vh] w-full max-w-6xl rounded-xl'
        }`}
      >
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E2DC] dark:border-[#26292E] px-4 sm:px-5 py-3 bg-[#FFFFFF] dark:bg-[#15171A]">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
              <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                {docTarget.sourceLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{docTarget.subtitle}</span>
              {sha256Prefix && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#1B5E4B] dark:text-[#34A07D]">
                    <ShieldCheck className="h-3 w-3" />
                    SHA-256 {sha256Prefix}
                  </span>
                </>
              )}
            </div>
            <h3 className="mt-0.5 truncate font-editorial text-base sm:text-lg font-medium">
              {docTarget.title}
            </h3>
            {downloadError && (
              <p className="mt-1 text-xs text-[#B91C1C] dark:text-[#F87171]">
                {downloadError}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleDownloadPdf()}
              disabled={downloading || loading}
              data-testid="modal-download-pdf-btn"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-55 whitespace-nowrap"
            >
              {downloading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {downloading ? 'Downloading…' : 'Download PDF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close PDF viewer"
              className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] p-1.5 text-[#57534E] dark:text-[#A1A1AA] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Viewer Controls Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-4 py-2 text-xs">
          {/* Page Navigation */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => goToPage(currentPage - 1)}
              disabled={loading || numPages <= 1 || currentPage <= 1}
              aria-label="Previous PDF page"
              className="inline-flex items-center gap-1 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-45"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </button>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = parseInt(pageInput, 10);
                if (!Number.isNaN(parsed)) goToPage(parsed);
              }}
              className="flex items-center gap-1.5 px-1"
            >
              <span className="text-[#57534E] dark:text-[#A1A1AA]">Page</span>
              <input
                type="text"
                inputMode="numeric"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ''))}
                onBlur={() => {
                  const parsed = parseInt(pageInput, 10);
                  if (!Number.isNaN(parsed)) {
                    goToPage(parsed);
                  } else {
                    setPageInput(String(currentPage));
                  }
                }}
                aria-label="Current page number"
                disabled={numPages === 0}
                className="w-11 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-1.5 py-1 text-center font-mono tabular-nums"
              />
              <span className="font-mono tabular-nums text-[#57534E] dark:text-[#A1A1AA]">
                of {numPages || '—'}
              </span>
            </form>

            <button
              type="button"
              onClick={() => goToPage(currentPage + 1)}
              disabled={loading || numPages <= 1 || currentPage >= numPages}
              aria-label="Next PDF page"
              className="inline-flex items-center gap-1 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-45"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Zoom, Fit-to-Width & Fullscreen */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={loading || numPages === 0 || zoom <= MIN_ZOOM}
              aria-label="Zoom out"
              className="rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-1.5 hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-45"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span
              data-testid="pdf-zoom-readout"
              className="w-12 text-center font-mono font-medium tabular-nums"
            >
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={handleZoomIn}
              disabled={loading || numPages === 0 || zoom >= MAX_ZOOM}
              aria-label="Zoom in"
              className="rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-1.5 hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-45"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setFitToWidth((prev) => !prev)}
              disabled={loading || numPages === 0}
              aria-pressed={fitToWidth}
              className={`rounded-md border px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                fitToWidth
                  ? 'border-[#1B5E4B] bg-[#1B5E4B]/10 text-[#1B5E4B] dark:border-[#34A07D] dark:bg-[#34A07D]/15 dark:text-[#34A07D]'
                  : 'border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]'
              }`}
            >
              Fit to Width
            </button>

            <button
              type="button"
              onClick={() => void handleToggleFullscreen()}
              aria-label={isFullscreen ? 'Exit full screen' : 'Enter full screen'}
              className="inline-flex items-center gap-1 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] whitespace-nowrap"
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Exit Full</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Full Screen</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Canvas Viewport */}
        <div
          ref={scrollContainerRef}
          className="relative flex-1 overflow-auto bg-[#E8E5DE] dark:bg-[#0B0C0E] p-4 sm:p-6 flex flex-col items-center"
        >
          {loading && (
            <div className="my-auto flex flex-col items-center gap-3 text-center max-w-sm">
              <Loader2 className="h-7 w-7 animate-spin text-[#1B5E4B] dark:text-[#34A07D]" />
              <p className="text-sm font-medium">Retrieving &amp; verifying PDF document…</p>
              <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                Fetching through CampusConnect’s verified cache and rendering directly via PDF.js.
              </p>
            </div>
          )}

          {!loading && error && (
            <div className="my-auto max-w-md rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-6 text-center space-y-3">
              <AlertCircle className="mx-auto h-7 w-7 text-[#B91C1C] dark:text-[#F87171]" />
              <h4 className="font-editorial text-lg font-medium">PDF Preview Unavailable</h4>
              <p className="text-xs text-[#57534E] dark:text-[#A1A1AA] leading-relaxed">{error}</p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3.5 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Preview
                </button>
                {docTarget.sourcePageUrl && /^https:\/\//i.test(docTarget.sourcePageUrl) && (
                  <a
                    href={docTarget.sourcePageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3.5 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
                  >
                    Open {docTarget.sourceLabel} Archive
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </div>
          )}

          {!loading && !error && numPages > 0 && (
            <div className="relative shadow-lg bg-white rounded-sm">
              <canvas
                ref={canvasRef}
                data-testid="pdf-canvas-element"
                data-page={currentPage}
                data-total-pages={numPages}
                className="block"
              />
              {renderingPage && (
                <div className="absolute inset-0 flex items-center justify-center bg-white/50">
                  <Loader2 className="h-5 w-5 animate-spin text-[#1B5E4B]" />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
