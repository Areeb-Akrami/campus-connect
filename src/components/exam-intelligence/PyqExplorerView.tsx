import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  FilterX,
  Loader2,
  Search,
  Sparkles,
  Video,
} from 'lucide-react';
import type {
  CatalogPyqRecord,
  PaginatedCatalogResponse,
  PyqPaper,
} from '../../types/campus';
import { useCampus } from '../../context/CampusContext';
import {
  downloadVerifiedPdf,
  sanitizePdfFilename,
} from '../../lib/pdfDownloadHelper';
import {
  PdfCanvasViewerModal,
  type PdfViewerDocumentTarget,
} from './PdfCanvasViewerModal';

interface PyqExplorerViewProps {
  papers?: PyqPaper[];
  selectedSubject?: string;
  onAnalyzeSubject?: (subjectCode: string) => void;
}

const PAGE_SIZE = 24;

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const PyqExplorerView: React.FC<PyqExplorerViewProps> = ({
  onAnalyzeSubject,
}) => {
  const { showToast } = useCampus();
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [branch, setBranch] = useState('ALL');
  const [semester, setSemester] = useState('ALL');
  const [scheme, setScheme] = useState('ALL');
  const [year, setYear] = useState('ALL');
  const [session, setSession] = useState('ALL');
  const [paperType, setPaperType] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);

  const [catalog, setCatalog] = useState<PaginatedCatalogResponse<CatalogPyqRecord> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewerTarget, setViewerTarget] = useState<PdfViewerDocumentTarget | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('pageSize', String(PAGE_SIZE));
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (branch !== 'ALL') params.set('branch', branch);
      if (semester !== 'ALL') params.set('semester', semester);
      if (scheme !== 'ALL') params.set('scheme', scheme);
      if (year !== 'ALL') params.set('year', year);
      if (session !== 'ALL') params.set('session', session);
      if (paperType !== 'ALL') params.set('paperType', paperType);
      if (statusFilter !== 'ALL') params.set('status', statusFilter);

      const res = await fetch(`/api/exam-intelligence/pyqs?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load VTU Circle PYQ archive.');
      }
      setCatalog(data as PaginatedCatalogResponse<CatalogPyqRecord>);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load VTU Circle question papers.');
    } finally {
      setLoading(false);
    }
  }, [page, debouncedSearch, branch, semester, scheme, year, session, paperType, statusFilter]);

  useEffect(() => {
    void fetchCatalog();
  }, [fetchCatalog]);

  const resetFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setBranch('ALL');
    setSemester('ALL');
    setScheme('ALL');
    setYear('ALL');
    setSession('ALL');
    setPaperType('ALL');
    setStatusFilter('ALL');
    setPage(1);
  };

  const hasActiveFilters =
    Boolean(debouncedSearch) ||
    branch !== 'ALL' ||
    semester !== 'ALL' ||
    scheme !== 'ALL' ||
    year !== 'ALL' ||
    session !== 'ALL' ||
    paperType !== 'ALL' ||
    statusFilter !== 'ALL';

  const openPyqPdf = (paper: CatalogPyqRecord) => {
    const safeName = sanitizePdfFilename(
      `${paper.subjectCode}_${paper.examSession}_PYQ.pdf`
    );
    setViewerTarget({
      title: `${paper.subjectCode} — ${paper.paperTitle}`,
      subtitle: `${paper.scheme} · ${paper.examSession}${paper.semester ? ` · Sem ${paper.semester}` : ''}`,
      sourceLabel: 'VTU Circle',
      sourcePageUrl: paper.sourcePageUrl,
      pdfUrl: `/api/exam-intelligence/pdf/pyq/${encodeURIComponent(paper.id)}`,
      downloadFileName: safeName,
    });
  };

  const handleDownloadPyq = async (paper: CatalogPyqRecord) => {
    if (downloadingId) return;
    setDownloadingId(paper.id);
    try {
      const safeName = sanitizePdfFilename(
        `${paper.subjectCode}_${paper.examSession}_PYQ.pdf`
      );
      const res = await downloadVerifiedPdf({
        url: `/api/exam-intelligence/pdf/pyq/${encodeURIComponent(paper.id)}?download=1`,
        fileName: safeName,
        expectedSha256: paper.sha256,
      });
      showToast(`Downloaded verified PDF: ${res.fileName} (${formatBytes(res.byteLength)})`);
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : `Unable to download PDF for ${paper.subjectCode}.`
      );
    } finally {
      setDownloadingId(null);
    }
  };

  const openMatchedSchemePdf = (paper: CatalogPyqRecord) => {
    if (!paper.matchedScheme) return;
    const ms = paper.matchedScheme;
    setViewerTarget({
      title: `${ms.subjectCode} — Scheme of Evaluation (${ms.examSession})`,
      subtitle: `${ms.scheme} · Matched for ${paper.subjectCode}`,
      sourceLabel: 'VTU Sync',
      sourcePageUrl: ms.sourcePageUrl,
      pdfUrl: `/api/exam-intelligence/pdf/scheme/${encodeURIComponent(ms.id)}`,
      downloadFileName: ms.fileName || `${ms.subjectCode}_Scheme.pdf`,
    });
  };

  const stats = catalog?.stats;
  const facets = catalog?.facets;
  const items = catalog?.items || [];
  const total = catalog?.total || 0;
  const totalPages = catalog?.totalPages || 1;
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(total, page * PAGE_SIZE);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
        <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA]">
          Exam Intelligence · Complete Archive · Source: VTU Circle
        </p>
        <h1 className="mt-1 font-editorial text-3xl font-medium">PYQ Explorer</h1>
        <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
          Browse all VTU previous year, model, and important question papers indexed from VTU Circle across every branch, semester, scheme, and exam session, with built-in PDF.js viewing and VTU Sync evaluation scheme matching.
        </p>
      </div>

      {/* Accurate Pipeline Summary Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Papers Discovered</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {stats ? stats.documentsDiscovered.toLocaleString() : '—'}
          </p>
          <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            {stats ? `${stats.subjectsDiscovered} subjects` : 'Loading archive'}
          </p>
        </div>

        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Matching Results</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {catalog ? total.toLocaleString() : '—'}
          </p>
          <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            {hasActiveFilters ? 'Filtered view' : 'Complete archive'}
          </p>
        </div>

        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Verified PDFs Cached</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#1B5E4B] dark:text-[#34A07D]">
            {stats ? stats.pdfsVerified.toLocaleString() : '—'}
          </p>
          <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            On-demand fetch ready
          </p>
        </div>

        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Indexed Records</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {stats ? stats.pdfsIndexed.toLocaleString() : '—'}
          </p>
          <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            {stats ? `${stats.pendingProcessing} queued · ${stats.failedDownloads} failed` : '—'}
          </p>
        </div>

        <div className="col-span-2 sm:col-span-1 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Archive Source</p>
          <p className="mt-1.5 text-base font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
            VTU Circle
          </p>
          <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            {stats?.sourcePagesDiscovered
              ? `${stats.sourcePagesDiscovered} archive pages crawled`
              : 'Exclusive PYQ source'}
          </p>
        </div>
      </div>

      {/* Multi-Axis Search & Filter Panel */}
      <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4 space-y-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#57534E]" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by VTU subject code (e.g. BCS502, 21CS52, 18EC42), subject name, branch, or session..."
              aria-label="Search all VTU Circle question papers"
              className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] pl-9 pr-3 py-2 text-xs focus:border-[#1B5E4B] focus:outline-none"
            />
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-2 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] whitespace-nowrap shrink-0"
            >
              <FilterX className="h-3.5 w-3.5" />
              Reset Filters
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-7">
          <select
            value={branch}
            onChange={(e) => {
              setBranch(e.target.value);
              setPage(1);
            }}
            aria-label="Filter PYQs by branch"
            className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Branches</option>
            {(facets?.branches || []).map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            value={semester}
            onChange={(e) => {
              setSemester(e.target.value);
              setPage(1);
            }}
            aria-label="Filter PYQs by semester"
            className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Semesters</option>
            {(facets?.semesters || []).map((s) => (
              <option key={s} value={String(s)}>
                Semester {s}
              </option>
            ))}
          </select>

          <select
            value={scheme}
            onChange={(e) => {
              setScheme(e.target.value);
              setPage(1);
            }}
            aria-label="Filter PYQs by academic scheme"
            className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Schemes</option>
            {(facets?.schemes || []).map((sc) => (
              <option key={sc} value={sc}>
                {sc}
              </option>
            ))}
          </select>

          <select
            value={year}
            onChange={(e) => {
              setYear(e.target.value);
              setPage(1);
            }}
            aria-label="Filter PYQs by exam year"
            className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 text-xs font-mono"
          >
            <option value="ALL">All Years</option>
            {(facets?.years || []).map((yr) => (
              <option key={yr} value={String(yr)}>
                {yr}
              </option>
            ))}
          </select>

          <select
            value={session}
            onChange={(e) => {
              setSession(e.target.value);
              setPage(1);
            }}
            aria-label="Filter PYQs by exam session"
            className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Sessions</option>
            {(facets?.sessions || []).map((sess) => (
              <option key={sess} value={sess}>
                {sess}
              </option>
            ))}
          </select>

          <select
            value={paperType}
            onChange={(e) => {
              setPaperType(e.target.value);
              setPage(1);
            }}
            aria-label="Filter PYQs by paper type"
            className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Paper Types</option>
            {(facets?.paperTypes || []).map((pt) => (
              <option key={pt.value} value={pt.value}>
                {pt.label}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter PYQs by PDF availability"
            className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Resources</option>
            <option value="pdf_only">PDF Papers Only</option>
            <option value="verified">Cached &amp; Verified PDFs</option>
          </select>
        </div>
      </div>

      {/* Loading / Error / Results List */}
      {loading && !catalog ? (
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-10 text-center space-y-2">
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#1B5E4B] dark:text-[#34A07D]" />
          <p className="text-sm font-medium">Loading complete VTU Circle PYQ catalog…</p>
        </div>
      ) : error ? (
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-8 text-center space-y-3">
          <AlertCircle className="mx-auto h-6 w-6 text-[#B91C1C]" />
          <p className="text-sm font-medium">{error}</p>
          <button
            type="button"
            onClick={() => void fetchCatalog()}
            className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10]"
          >
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-8 text-center space-y-3">
          <p className="text-sm font-medium">No VTU Circle question papers match your active filters.</p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
            >
              Reset All Filters
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
            <span className="font-mono tabular-nums">
              Showing {rangeStart}–{rangeEnd} of {total.toLocaleString()} VTU Circle papers (Page {page} of {totalPages})
            </span>
            {loading && (
              <span className="inline-flex items-center gap-1.5 text-[#1B5E4B] dark:text-[#34A07D]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Updating results…
              </span>
            )}
          </div>

          <div
            data-testid="pyq-catalog-list"
            className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] divide-y divide-[#E5E2DC] dark:divide-[#26292E]"
          >
            {items.map((paper) => {
              const isPdf = paper.sourceType === 'pdf' && paper.downloadStatus !== 'non_pdf';
              const pdfUrl = `/api/exam-intelligence/pdf/pyq/${encodeURIComponent(paper.id)}`;
              const safeDownloadName = `${paper.subjectCode}_${paper.examSession.replace(/[^A-Za-z0-9_-]+/g, '_')}_PYQ.pdf`;

              return (
                <article
                  key={paper.id}
                  className="p-4 sm:p-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                      <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                        {paper.subjectCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{paper.scheme}</span>
                      {paper.semester !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">Sem {paper.semester}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{paper.examSession}</span>
                      <span aria-hidden="true">·</span>
                      <span>{paper.paperTypeLabel}</span>
                    </div>

                    <h2 className="font-editorial text-lg font-medium leading-snug">
                      {/^(previous year paper|previous paper|model question paper|model paper|important question|important questions|question bank)$/i.test(
                        paper.paperTitle.trim()
                      )
                        ? `${paper.subjectCode} — ${paper.branch} (${paper.paperTypeLabel})`
                        : paper.paperTitle}
                    </h2>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                      <span>{paper.branch}</span>
                      <span aria-hidden="true">·</span>

                      {paper.downloadStatus === 'verified' ? (
                        <span className="inline-flex items-center gap-1 text-[#1B5E4B] dark:text-[#34A07D] font-medium">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Verified PDF
                          {paper.pageCount ? ` (${paper.pageCount}p` : ''}
                          {paper.fileSizeBytes ? `, ${formatBytes(paper.fileSizeBytes)})` : paper.pageCount ? ')' : ''}
                        </span>
                      ) : paper.downloadStatus === 'non_pdf' ? (
                        <span className="inline-flex items-center gap-1 text-[#B45309] dark:text-[#F59E0B] font-medium">
                          <Video className="h-3.5 w-3.5" />
                          Video Solution Link (Non-PDF)
                        </span>
                      ) : paper.downloadStatus === 'failed' ? (
                        <span className="inline-flex items-center gap-1 text-[#B91C1C] dark:text-[#F87171]">
                          <AlertCircle className="h-3.5 w-3.5" />
                          {paper.failureReason || 'PDF temporarily unavailable'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" />
                          Ready for PDF.js preview
                        </span>
                      )}

                      <span aria-hidden="true">·</span>

                      {/* Automatic VTU Sync Scheme of Evaluation Match */}
                      {paper.matchedScheme ? (
                        <button
                          type="button"
                          onClick={() => openMatchedSchemePdf(paper)}
                          className="inline-flex items-center gap-1 font-medium text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                        >
                          <FileCheck2 className="h-3.5 w-3.5" />
                          Matched VTU Sync Scheme ({paper.matchedScheme.examSession})
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#78716C] dark:text-[#71717A]">
                          <FileText className="h-3.5 w-3.5" />
                          Evaluation Scheme Not Found
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {onAnalyzeSubject && paper.subjectCode && paper.subjectCode !== 'UNMAPPED' && (
                      <button
                        type="button"
                        onClick={() => onAnalyzeSubject(paper.subjectCode)}
                        aria-label={`Analyze all papers for ${paper.subjectCode}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B5E4B]/35 dark:border-[#34A07D]/35 px-2.5 py-1.5 text-xs font-medium text-[#1B5E4B] dark:text-[#34A07D] hover:bg-[#1B5E4B]/5 dark:hover:bg-[#34A07D]/10 whitespace-nowrap"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Analyze {paper.subjectCode}
                      </button>
                    )}
                    {isPdf ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openPyqPdf(paper)}
                          aria-label={`Preview PDF for ${paper.subjectCode} ${paper.paperTitle}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Preview PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDownloadPyq(paper)}
                          disabled={downloadingId === paper.id}
                          aria-label={`Download PDF for ${paper.subjectCode} ${paper.paperTitle}`}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-55 whitespace-nowrap"
                        >
                          {downloadingId === paper.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          {downloadingId === paper.id ? 'Verifying…' : 'Download PDF'}
                        </button>
                      </>
                    ) : /^https:\/\//i.test(paper.originalPdfUrl) ? (
                      <a
                        href={paper.originalPdfUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] whitespace-nowrap"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open Video Link
                      </a>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>

          {/* Pagination Controls */}
          {totalPages > 1 && (
            <nav
              aria-label="PYQ Explorer pagination"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-4 py-3 text-xs"
            >
              <span className="font-mono tabular-nums text-[#57534E] dark:text-[#A1A1AA]">
                Page {page} of {totalPages} · {total.toLocaleString()} total papers
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-45"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-45"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </nav>
          )}
        </div>
      )}

      {/* Built-in PDF.js Canvas Viewer Modal (Zero iframe — works in Microsoft Edge & Chrome) */}
      <PdfCanvasViewerModal
        document={viewerTarget}
        onClose={() => setViewerTarget(null)}
      />
    </div>
  );
};
