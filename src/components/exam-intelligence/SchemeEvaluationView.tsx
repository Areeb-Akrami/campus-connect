import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  FilterX,
  Loader2,
  Search,
  Sparkles,
} from 'lucide-react';
import type {
  CatalogSchemeRecord,
  EvaluationSchemeDoc,
  PaginatedCatalogResponse,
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

interface SchemeEvaluationViewProps {
  schemes?: EvaluationSchemeDoc[];
  selectedSubject?: string;
  onAnalyzeSubject?: (subjectCode: string) => void;
}

const PAGE_SIZE = 24;

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SchemeEvaluationView: React.FC<SchemeEvaluationViewProps> = ({
  schemes: structuredRubrics = [],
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
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);

  const [catalog, setCatalog] = useState<PaginatedCatalogResponse<CatalogSchemeRecord> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewerTarget, setViewerTarget] = useState<PdfViewerDocumentTarget | null>(null);
  const [showRubricNotes, setShowRubricNotes] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchSchemes = useCallback(async () => {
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
      if (statusFilter !== 'ALL') params.set('status', statusFilter);

      const res = await fetch(`/api/exam-intelligence/schemes?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load VTU Sync schemes of evaluation.');
      }
      setCatalog(data as PaginatedCatalogResponse<CatalogSchemeRecord>);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load VTU Sync schemes of evaluation.');
    } finally {
      setLoading(false);
    }
  }, [page, debouncedSearch, branch, semester, scheme, year, session, statusFilter]);

  useEffect(() => {
    void fetchSchemes();
  }, [fetchSchemes]);

  const resetFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setBranch('ALL');
    setSemester('ALL');
    setScheme('ALL');
    setYear('ALL');
    setSession('ALL');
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
    statusFilter !== 'ALL';

  const openSchemePdf = (doc: CatalogSchemeRecord) => {
    setViewerTarget({
      title: `${doc.subjectCode} — ${doc.subjectName}`,
      subtitle: `${doc.scheme} · ${doc.examSession}${doc.semester ? ` · Sem ${doc.semester}` : ''}`,
      sourceLabel: 'VTU Sync',
      sourcePageUrl: doc.sourcePageUrl,
      pdfUrl: `/api/exam-intelligence/pdf/scheme/${encodeURIComponent(doc.id)}`,
      downloadFileName: sanitizePdfFilename(doc.fileName || `${doc.subjectCode}_Scheme.pdf`),
    });
  };

  const handleDownloadScheme = async (doc: CatalogSchemeRecord) => {
    if (downloadingId) return;
    setDownloadingId(doc.id);
    try {
      const safeName = sanitizePdfFilename(doc.fileName || `${doc.subjectCode}_Scheme.pdf`);
      const res = await downloadVerifiedPdf({
        url: `/api/exam-intelligence/pdf/scheme/${encodeURIComponent(doc.id)}?download=1`,
        fileName: safeName,
        expectedSha256: doc.sha256,
      });
      showToast(`Downloaded verified PDF: ${res.fileName} (${formatBytes(res.byteLength)})`);
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : `Unable to download scheme PDF for ${doc.subjectCode}.`
      );
    } finally {
      setDownloadingId(null);
    }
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
          Exam Intelligence · Complete Archive · Source: VTU Sync
        </p>
        <h1 className="mt-1 font-editorial text-3xl font-medium">Scheme of Evaluation</h1>
        <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
          Browse all official VTU Schemes of Evaluation indexed from VTU Sync across 2025, 2022, 2021, and 2018 schemes, exam sessions, and branches, with built-in PDF.js canvas preview and original PDF downloads.
        </p>
      </div>

      {/* Honest Pipeline Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Schemes Discovered</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {stats ? stats.documentsDiscovered.toLocaleString() : '—'}
          </p>
          <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            {stats ? `${stats.subjectsDiscovered} unique subjects` : 'Loading archive'}
          </p>
        </div>

        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Matching Schemes</p>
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
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Evaluation Source</p>
          <p className="mt-1.5 text-base font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
            VTU Sync
          </p>
          <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            {stats?.sourcePagesDiscovered
              ? `${stats.sourcePagesDiscovered} exam sections crawled`
              : 'Exclusive scheme source'}
          </p>
        </div>
      </div>

      {/* Multi-Axis Filters */}
      <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4 space-y-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#57534E]" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search evaluation scheme by subject code (e.g. 1BPHYS202, BCS502, 21CS52, 18ME43), filename, branch, or session..."
              aria-label="Search VTU Sync schemes of evaluation"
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

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <select
            value={branch}
            onChange={(e) => {
              setBranch(e.target.value);
              setPage(1);
            }}
            aria-label="Filter schemes by branch"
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
            aria-label="Filter schemes by semester"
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
            aria-label="Filter schemes by academic scheme"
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
            aria-label="Filter schemes by year"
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
            aria-label="Filter schemes by exam session"
            className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Exam Sessions</option>
            {(facets?.sessions || []).map((sess) => (
              <option key={sess} value={sess}>
                {sess}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter schemes by verification status"
            className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Schemes</option>
            <option value="verified">Cached &amp; Verified PDFs</option>
          </select>
        </div>
      </div>

      {/* Main Scheme Catalog */}
      {loading && !catalog ? (
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-10 text-center space-y-2">
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#1B5E4B] dark:text-[#34A07D]" />
          <p className="text-sm font-medium">Loading complete VTU Sync Scheme of Evaluation catalog…</p>
        </div>
      ) : error ? (
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-8 text-center space-y-3">
          <AlertCircle className="mx-auto h-6 w-6 text-[#B91C1C]" />
          <p className="text-sm font-medium">{error}</p>
          <button
            type="button"
            onClick={() => void fetchSchemes()}
            className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10]"
          >
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-8 text-center space-y-3">
          <p className="text-sm font-medium">No VTU Sync evaluation schemes match your active filters.</p>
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
              Showing {rangeStart}–{rangeEnd} of {total.toLocaleString()} VTU Sync evaluation schemes (Page {page} of {totalPages})
            </span>
            {loading && (
              <span className="inline-flex items-center gap-1.5 text-[#1B5E4B] dark:text-[#34A07D]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Updating results…
              </span>
            )}
          </div>

          <div
            data-testid="scheme-catalog-list"
            className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] divide-y divide-[#E5E2DC] dark:divide-[#26292E]"
          >
            {items.map((doc) => {
              const pdfUrl = `/api/exam-intelligence/pdf/scheme/${encodeURIComponent(doc.id)}`;
              return (
                <article
                  key={doc.id}
                  className="p-4 sm:p-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                      <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                        {doc.subjectCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{doc.scheme}</span>
                      {doc.semester !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">Sem {doc.semester}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{doc.examSession}</span>
                      <span aria-hidden="true">·</span>
                      <span>{doc.sourceLabel}</span>
                    </div>

                    <h2 className="font-editorial text-lg font-medium leading-snug">
                      {doc.subjectName} — Scheme of Evaluation
                    </h2>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                      <span className="font-mono">{doc.fileName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{doc.branch}</span>
                      <span aria-hidden="true">·</span>
                      {doc.downloadStatus === 'verified' ? (
                        <span className="inline-flex items-center gap-1 text-[#1B5E4B] dark:text-[#34A07D] font-medium">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Verified PDF
                          {doc.pageCount ? ` (${doc.pageCount}p` : ''}
                          {doc.fileSizeBytes ? `, ${formatBytes(doc.fileSizeBytes)})` : doc.pageCount ? ')' : ''}
                        </span>
                      ) : doc.downloadStatus === 'failed' ? (
                        <span className="inline-flex items-center gap-1 text-[#B91C1C] dark:text-[#F87171]">
                          <AlertCircle className="h-3.5 w-3.5" />
                          {doc.failureReason || 'PDF temporarily unavailable'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" />
                          Ready for PDF.js preview
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {onAnalyzeSubject && doc.subjectCode && doc.subjectCode !== 'UNMAPPED' && (
                      <button
                        type="button"
                        onClick={() => onAnalyzeSubject(doc.subjectCode)}
                        aria-label={`Analyze subject ${doc.subjectCode}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B5E4B]/35 dark:border-[#34A07D]/35 px-2.5 py-1.5 text-xs font-medium text-[#1B5E4B] dark:text-[#34A07D] hover:bg-[#1B5E4B]/5 dark:hover:bg-[#34A07D]/10 whitespace-nowrap"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Analyze {doc.subjectCode}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openSchemePdf(doc)}
                      aria-label={`Preview evaluation scheme PDF for ${doc.subjectCode} ${doc.examSession}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] whitespace-nowrap"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Preview PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadScheme(doc)}
                      disabled={downloadingId === doc.id}
                      aria-label={`Download evaluation scheme PDF for ${doc.subjectCode}`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-55 whitespace-nowrap"
                    >
                      {downloadingId === doc.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      {downloadingId === doc.id ? 'Verifying…' : 'Download PDF'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <nav
              aria-label="Scheme of Evaluation pagination"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-4 py-3 text-xs"
            >
              <span className="font-mono tabular-nums text-[#57534E] dark:text-[#A1A1AA]">
                Page {page} of {totalPages} · {total.toLocaleString()} total schemes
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

      {/* Collapsible Step-Wise Rubric Reference Notes (Preserves Existing Sem V Rubric Breakdowns) */}
      {structuredRubrics.length > 0 && (
        <section className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowRubricNotes((prev) => !prev)}
            aria-expanded={showRubricNotes}
            className="flex w-full items-center justify-between px-5 py-3.5 text-left hover:bg-[#F7F6F2] dark:hover:bg-[#1D2025]"
          >
            <div>
              <h2 className="font-editorial text-lg font-medium">
                Annotated Step-Wise Rubric Checkpoints ({structuredRubrics.length} Sem V References)
              </h2>
              <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                Expand to review extracted step-wise marking splits and evaluator diagram weightage checkpoints.
              </p>
            </div>
            <ChevronDown
              className={`h-4 w-4 text-[#57534E] transition-transform ${showRubricNotes ? 'rotate-180' : ''}`}
            />
          </button>

          {showRubricNotes && (
            <div className="border-t border-[#E5E2DC] dark:border-[#26292E] divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
              {structuredRubrics.map((doc) => (
                <div key={doc.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-editorial text-base font-medium">
                      <span className="font-mono text-xs text-[#1B5E4B] dark:text-[#34A07D] mr-2">
                        {doc.vtuCode}
                      </span>
                      {doc.subjectTitle} ({doc.examSession} {doc.year})
                    </h3>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    {doc.criteria.map((crit) => (
                      <div
                        key={crit.id}
                        className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-3.5 space-y-2"
                      >
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                          <span className="font-semibold">
                            Q.{crit.questionNumber} · M{crit.moduleNumber}: {crit.topic}
                          </span>
                          <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D] shrink-0">
                            {crit.totalMarks}M
                          </span>
                        </div>
                        <ul className="space-y-1 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                          {crit.keyExpectedPoints.map((kp, i) => (
                            <li key={i} className="flex items-start gap-1.5">
                              <CheckSquare className="h-3 w-3 text-[#1B5E4B] dark:text-[#34A07D] shrink-0 mt-0.5" />
                              <span>{kp}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Built-in PDF.js Canvas Viewer Modal (Zero iframe — works in Microsoft Edge & Chrome) */}
      <PdfCanvasViewerModal
        document={viewerTarget}
        onClose={() => setViewerTarget(null)}
      />
    </div>
  );
};
