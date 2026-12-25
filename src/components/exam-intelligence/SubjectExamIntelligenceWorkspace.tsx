import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Flame,
  History,
  Layers,
  Loader2,
  MessageSquareText,
  Plus,
  RefreshCw,
  Repeat2,
  Search,
  Sparkles,
} from 'lucide-react';
import type {
  ImportantPriorityTier,
  RepeatedMatchType,
  SubjectAnalysisDataset,
  SubjectCatalogEntry,
  SubjectMatchedScheme,
  SubjectPaperRecord,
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
import { AddMissingPaperModal } from './AddMissingPaperModal';
import { SubjectAnalyticsPanel } from './SubjectAnalyticsPanel';
import { SubjectPaperGeneratorPanel } from './SubjectPaperGeneratorPanel';
import { SubjectAiChatbotPanel } from './SubjectAiChatbotPanel';

export type SubjectWorkspaceTab =
  | 'overview'
  | 'papers'
  | 'ai-analysis'
  | 'important'
  | 'repeated'
  | 'analytics'
  | 'generator'
  | 'chatbot';

interface SubjectExamIntelligenceWorkspaceProps {
  subjectCode: string;
  activeTab: SubjectWorkspaceTab;
  onSelectSubject: (code: string) => void;
  onSelectTab: (tab: SubjectWorkspaceTab) => void;
}

const QUICK_SUBJECTS = [
  { code: 'BCS501', label: 'BCS501' },
  { code: 'BCS502', label: 'BCS502' },
  { code: 'BCS503', label: 'BCS503' },
  { code: 'BCS403', label: 'BCS403' },
  { code: 'BCS302', label: 'BCS302' },
];

const WORKSPACE_TABS: Array<{
  id: SubjectWorkspaceTab;
  label: string;
  icon: React.ReactNode;
}> = [
  { id: 'overview', label: 'Subject Overview', icon: <Layers className="h-3.5 w-3.5" /> },
  { id: 'papers', label: 'All Question Papers', icon: <FileText className="h-3.5 w-3.5" /> },
  { id: 'ai-analysis', label: 'AI Analysis', icon: <Sparkles className="h-3.5 w-3.5" /> },
  { id: 'important', label: 'Important Questions', icon: <Flame className="h-3.5 w-3.5" /> },
  { id: 'repeated', label: 'Repeated Questions', icon: <Repeat2 className="h-3.5 w-3.5" /> },
  { id: 'analytics', label: 'Question Analysis', icon: <BarChart3 className="h-3.5 w-3.5" /> },
  { id: 'generator', label: 'AI Paper Generator', icon: <FileSpreadsheet className="h-3.5 w-3.5" /> },
  { id: 'chatbot', label: 'Subject AI Chatbot', icon: <MessageSquareText className="h-3.5 w-3.5" /> },
];

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Not analyzed yet';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function paperStatusLabel(status: SubjectPaperRecord['processingStatus']): {
  label: string;
  toneClass: string;
} {
  switch (status) {
    case 'analyzed':
      return { label: 'Analyzed', toneClass: 'text-[#1B5E4B] dark:text-[#34A07D]' };
    case 'scanned_unreadable':
      return { label: 'Scanned PDF (No Text Layer)', toneClass: 'text-[#B45309] dark:text-[#F59E0B]' };
    case 'subject_mismatch':
      return { label: 'Excluded · Subject Mismatch', toneClass: 'text-[#B91C1C] dark:text-[#F87171]' };
    case 'download_failed':
      return { label: 'Download Failed', toneClass: 'text-[#B91C1C] dark:text-[#F87171]' };
    case 'extraction_failed':
      return { label: 'Extraction Failed', toneClass: 'text-[#B91C1C] dark:text-[#F87171]' };
    default:
      return { label: 'Pending Analysis', toneClass: 'text-[#57534E] dark:text-[#A1A1AA]' };
  }
}

function priorityTone(tier: ImportantPriorityTier): string {
  switch (tier) {
    case 'very_high':
      return 'text-[#B91C1C] dark:text-[#F87171]';
    case 'high':
      return 'text-[#B45309] dark:text-[#F59E0B]';
    case 'medium':
      return 'text-[#1B5E4B] dark:text-[#34A07D]';
    default:
      return 'text-[#57534E] dark:text-[#A1A1AA]';
  }
}

export const SubjectExamIntelligenceWorkspace: React.FC<
  SubjectExamIntelligenceWorkspaceProps
> = ({ subjectCode, activeTab, onSelectSubject, onSelectTab }) => {
  const { currentUser, showToast } = useCampus();

  // Subject selector state
  const [subjects, setSubjects] = useState<SubjectCatalogEntry[]>([]);
  const [subjectQuery, setSubjectQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const selectorRef = useRef<HTMLDivElement | null>(null);

  // Active subject dataset
  const [dataset, setDataset] = useState<SubjectAnalysisDataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoAnalyzedRef = useRef<Set<string>>(new Set());
  const loadSeqRef = useRef(0);

  // Modals & PDF download state
  const [uploadOpen, setUploadOpen] = useState(false);
  const [viewerTarget, setViewerTarget] = useState<PdfViewerDocumentTarget | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Per-tab filters & expansions
  const [expandedPaperId, setExpandedPaperId] = useState<string | null>(null);
  const [expandedImportantId, setExpandedImportantId] = useState<string | null>(null);
  const [expandedClusterId, setExpandedClusterId] = useState<string | null>(null);
  const [priorityFilter, setPriorityFilter] = useState<'all' | ImportantPriorityTier>('all');
  const [importantModuleFilter, setImportantModuleFilter] = useState<string>('ALL');
  const [repeatedMatchFilter, setRepeatedMatchFilter] = useState<'all' | RepeatedMatchType>('all');
  const [repeatedModuleFilter, setRepeatedModuleFilter] = useState<string>('ALL');
  const [analysisSearch, setAnalysisSearch] = useState('');
  const [analysisModuleFilter, setAnalysisModuleFilter] = useState<string>('ALL');
  const [analysisPaperFilter, setAnalysisPaperFilter] = useState<string>('ALL');

  // Close subject search dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (selectorRef.current && !selectorRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  async function safeReadJson<T = Record<string, unknown>>(
    res: Response,
    actionLabel: string
  ): Promise<{ ok: boolean; data: T | null; errorMessage?: string }> {
    const raw = await res.text().catch(() => '');
    if (!raw.trim()) {
      return {
        ok: false,
        data: null,
        errorMessage: res.ok
          ? `${actionLabel} returned an empty response from the server.`
          : `${actionLabel} failed (HTTP ${res.status || 'error'}). The server may be restarting or busy — please retry.`,
      };
    }
    try {
      const parsed = JSON.parse(raw) as T & { error?: string };
      if (!res.ok) {
        return { ok: false, data: parsed, errorMessage: parsed?.error || `${actionLabel} failed (HTTP ${res.status}).` };
      }
      return { ok: true, data: parsed };
    } catch {
      return {
        ok: false,
        data: null,
        errorMessage: `${actionLabel} received an unexpected non-JSON response (HTTP ${res.status}).`,
      };
    }
  }

  // Fetch available VTU subjects list
  const fetchSubjects = useCallback(async (search: string) => {
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      const res = await fetch(`/api/exam-intelligence/subjects?${params.toString()}`);
      const parsed = await safeReadJson<{ subjects?: SubjectCatalogEntry[] }>(res, 'Subject catalog');
      if (!parsed.ok || !parsed.data) return;
      setSubjects(Array.isArray(parsed.data.subjects) ? parsed.data.subjects : []);
    } catch {
      // Keep existing list on transient error
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchSubjects(subjectQuery);
    }, 180);
    return () => clearTimeout(timer);
  }, [subjectQuery, fetchSubjects]);

  // Trigger complete subject analysis on the backend
  const runCompleteAnalysis = useCallback(
    async (code: string, triggerReason: string, silentToast = false) => {
      const seq = loadSeqRef.current;
      setAnalyzing(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/exam-intelligence/subject/${encodeURIComponent(code)}/analyze`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ triggerReason }),
          }
        );
        const parsed = await safeReadJson<{ dataset?: SubjectAnalysisDataset; error?: string }>(
          res,
          `${code} analysis`
        );
        if (!parsed.ok || !parsed.data?.dataset) {
          throw new Error(parsed.errorMessage || `Failed to analyze ${code}.`);
        }
        const nextDataset = parsed.data.dataset;
        if (loadSeqRef.current !== seq) return;
        setDataset(nextDataset);
        void fetchSubjects(subjectQuery);
        if (!silentToast) {
          showToast(
            `${nextDataset.subjectCode} Analysis V${nextDataset.currentVersion}: ${nextDataset.analytics.totalPapersAnalyzed}/${nextDataset.analytics.totalPapersAvailable} papers analyzed (${nextDataset.analytics.totalQuestionsExtracted} questions).`
          );
        }
      } catch (err) {
        if (loadSeqRef.current !== seq) return;
        const msg = err instanceof Error ? err.message : `Analysis failed for ${code}.`;
        setError(msg);
        showToast(msg);
      } finally {
        if (loadSeqRef.current === seq) setAnalyzing(false);
      }
    },
    [fetchSubjects, showToast, subjectQuery]
  );

  // Load dataset whenever subjectCode changes
  const loadSubjectDataset = useCallback(
    async (code: string) => {
      const seq = ++loadSeqRef.current;
      const normalized = code.trim().toUpperCase();
      setLoading(true);
      setAnalyzing(false);
      setError(null);
      // Clear stale subject dataset immediately so switching subjects never flashes the previous subject title
      setDataset((prev) => (prev && prev.normalizedCode === normalized ? prev : null));
      setExpandedPaperId(null);
      setExpandedImportantId(null);
      setExpandedClusterId(null);
      setAnalysisPaperFilter('ALL');
      setAnalysisModuleFilter('ALL');
      setAnalysisSearch('');
      setPriorityFilter('all');
      setImportantModuleFilter('ALL');
      setRepeatedMatchFilter('all');
      setRepeatedModuleFilter('ALL');

      try {
        const res = await fetch(`/api/exam-intelligence/subject/${encodeURIComponent(code)}`);
        const parsed = await safeReadJson<{ dataset?: SubjectAnalysisDataset; error?: string }>(
          res,
          `Loading ${code}`
        );
        if (loadSeqRef.current !== seq) return;
        if (!parsed.ok || !parsed.data?.dataset) {
          throw new Error(parsed.errorMessage || `Could not load subject ${code}.`);
        }
        const loaded = parsed.data.dataset;
        setDataset(loaded);
        setLoading(false);

        // Automatically run initial V1 collection analysis once when opening an unanalyzed subject with papers
        if (
          loaded.status === 'not_analyzed' &&
          loaded.papers.length > 0 &&
          !autoAnalyzedRef.current.has(loaded.normalizedCode)
        ) {
          autoAnalyzedRef.current.add(loaded.normalizedCode);
          await runCompleteAnalysis(
            loaded.subjectCode,
            'Initial full-collection subject analysis',
            true
          );
        }
      } catch (err) {
        if (loadSeqRef.current !== seq) return;
        setLoading(false);
        setError(err instanceof Error ? err.message : `Unable to load ${code}.`);
      }
    },
    [runCompleteAnalysis]
  );

  useEffect(() => {
    void loadSubjectDataset(subjectCode);
  }, [subjectCode, loadSubjectDataset]);

  // Open paper PDF in built-in PDF.js canvas modal
  const openPaperPdf = (paper: SubjectPaperRecord) => {
    setViewerTarget({
      title: `${paper.subjectCode} — ${paper.paperTitle}`,
      subtitle: `${paper.scheme} · ${paper.examSession} · ${paper.paperTypeLabel}`,
      sourceLabel: paper.sourceLabel,
      sourcePageUrl: paper.sourcePageUrl,
      pdfUrl: paper.pdfUrl,
      downloadFileName: sanitizePdfFilename(paper.downloadFileName),
    });
  };

  const openSchemePdf = (schemeDoc: SubjectMatchedScheme) => {
    setViewerTarget({
      title: `${schemeDoc.subjectCode} — ${schemeDoc.subjectName} (Scheme of Evaluation)`,
      subtitle: `${schemeDoc.scheme} · ${schemeDoc.examSession}`,
      sourceLabel: 'VTU Sync',
      sourcePageUrl: schemeDoc.sourcePageUrl,
      pdfUrl: schemeDoc.pdfUrl,
      downloadFileName: sanitizePdfFilename(schemeDoc.downloadFileName),
    });
  };

  const handleDownloadPaper = async (paper: SubjectPaperRecord) => {
    if (downloadingId) return;
    setDownloadingId(paper.id);
    try {
      const separator = paper.pdfUrl.includes('?') ? '&' : '?';
      const result = await downloadVerifiedPdf({
        url: `${paper.pdfUrl}${separator}download=1`,
        fileName: sanitizePdfFilename(paper.downloadFileName),
        expectedSha256: paper.sha256,
      });
      showToast(`Downloaded verified PDF: ${result.fileName} (${formatBytes(result.byteLength)})`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : `Failed to download ${paper.subjectCode} PDF.`);
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDownloadScheme = async (schemeDoc: SubjectMatchedScheme) => {
    if (downloadingId) return;
    setDownloadingId(schemeDoc.id);
    try {
      const separator = schemeDoc.pdfUrl.includes('?') ? '&' : '?';
      const result = await downloadVerifiedPdf({
        url: `${schemeDoc.pdfUrl}${separator}download=1`,
        fileName: sanitizePdfFilename(schemeDoc.downloadFileName),
        expectedSha256: schemeDoc.sha256,
      });
      showToast(`Downloaded verified scheme PDF: ${result.fileName} (${formatBytes(result.byteLength)})`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : `Failed to download scheme PDF.`);
    } finally {
      setDownloadingId(null);
    }
  };

  const paperById = useMemo(() => {
    const map = new Map<string, SubjectPaperRecord>();
    for (const p of dataset?.papers || []) map.set(p.id, p);
    return map;
  }, [dataset?.papers]);

  const filteredImportant = useMemo(() => {
    if (!dataset) return [];
    return dataset.importantQuestions.filter((item) => {
      if (priorityFilter !== 'all' && item.priorityTier !== priorityFilter) return false;
      if (
        importantModuleFilter !== 'ALL' &&
        String(item.moduleNumber ?? 0) !== importantModuleFilter
      ) {
        return false;
      }
      return true;
    });
  }, [dataset, priorityFilter, importantModuleFilter]);

  const filteredRepeated = useMemo(() => {
    if (!dataset) return [];
    return dataset.repeatedClusters.filter((cluster) => {
      if (repeatedMatchFilter !== 'all' && cluster.matchType !== repeatedMatchFilter) return false;
      if (
        repeatedModuleFilter !== 'ALL' &&
        String(cluster.moduleNumber ?? 0) !== repeatedModuleFilter
      ) {
        return false;
      }
      return true;
    });
  }, [dataset, repeatedMatchFilter, repeatedModuleFilter]);

  const filteredExtracted = useMemo(() => {
    if (!dataset) return [];
    const q = analysisSearch.trim().toLowerCase();
    return dataset.extractedQuestions.filter((item) => {
      if (analysisPaperFilter !== 'ALL' && item.paperId !== analysisPaperFilter) return false;
      if (
        analysisModuleFilter !== 'ALL' &&
        String(item.moduleNumber ?? 0) !== analysisModuleFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.text.toLowerCase().includes(q) ||
        item.concepts.some((c) => c.toLowerCase().includes(q)) ||
        item.questionPattern.toLowerCase().includes(q) ||
        item.examSession.toLowerCase().includes(q)
      );
    });
  }, [dataset, analysisSearch, analysisModuleFilter, analysisPaperFilter]);

  const priorityCounts = useMemo(() => {
    const counts: Record<ImportantPriorityTier, number> = {
      very_high: 0,
      high: 0,
      medium: 0,
      additional_practice: 0,
    };
    for (const item of dataset?.importantQuestions || []) {
      counts[item.priorityTier] += 1;
    }
    return counts;
  }, [dataset?.importantQuestions]);

  const handleChooseSubject = (code: string) => {
    setDropdownOpen(false);
    setSubjectQuery('');
    if (code.toUpperCase() !== subjectCode.toUpperCase()) {
      onSelectSubject(code.toUpperCase());
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Central Subject Selector */}
      <header className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA]">
              Exam Intelligence · Unified Subject-Wise Engine
            </p>
            <h1 className="mt-1 font-editorial text-3xl sm:text-4xl font-medium tracking-tight">
              Subject Exam Intelligence
            </h1>
            <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
              One central subject dataset powering Important Questions, Repeated Questions, Question Analysis, and AI Paper Generation from every indexed & uploaded paper.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              disabled={!dataset}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3.5 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Missing Paper
            </button>
            <button
              type="button"
              onClick={() =>
                void runCompleteAnalysis(
                  subjectCode,
                  `Manual full-collection reanalysis requested by ${currentUser.fullName}`
                )
              }
              disabled={analyzing || loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-3.5 py-2 text-xs font-semibold hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-50 whitespace-nowrap"
            >
              {analyzing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {analyzing
                ? 'Analyzing Collection…'
                : dataset && dataset.currentVersion > 0
                  ? 'Re-Analyze All Papers'
                  : 'Analyze All Papers'}
            </button>
          </div>
        </div>

        {/* Searchable Subject Selector Bar */}
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4 space-y-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div ref={selectorRef} className="relative flex-1 max-w-2xl">
              <label htmlFor="central-subject-search" className="sr-only">
                Select or search VTU subject by code or name
              </label>
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#57534E]" />
              <input
                id="central-subject-search"
                type="text"
                value={subjectQuery}
                onFocus={() => setDropdownOpen(true)}
                onChange={(e) => {
                  setSubjectQuery(e.target.value);
                  setDropdownOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && subjectQuery.trim()) {
                    e.preventDefault();
                    const topMatch = subjects[0];
                    if (topMatch) {
                      handleChooseSubject(topMatch.subjectCode);
                    } else if (/^[A-Za-z0-9]{4,12}$/.test(subjectQuery.trim())) {
                      handleChooseSubject(subjectQuery.trim().toUpperCase());
                    }
                  } else if (e.key === 'Escape') {
                    setDropdownOpen(false);
                  }
                }}
                placeholder={`Selected: ${dataset?.subjectCode || subjectCode}${dataset ? ` — ${dataset.subjectName}` : ''} · Search any VTU subject code (e.g., BCS501, BCS502, BCS503)…`}
                className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] pl-9 pr-3 py-2 text-xs focus:border-[#1B5E4B] focus:outline-none"
              />

              {dropdownOpen && subjects.length > 0 && (
                <div
                  role="listbox"
                  aria-label="Available VTU subjects"
                  className="absolute left-0 right-0 z-30 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] shadow-lg divide-y divide-[#E5E2DC] dark:divide-[#26292E]"
                >
                  {subjects.slice(0, 35).map((item) => {
                    const isCurrent = item.subjectCode.toUpperCase() === subjectCode.toUpperCase();
                    return (
                      <button
                        key={item.subjectCode}
                        type="button"
                        role="option"
                        aria-selected={isCurrent}
                        onClick={() => handleChooseSubject(item.subjectCode)}
                        className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 text-xs transition-colors ${
                          isCurrent
                            ? 'bg-[#EFECE5] dark:bg-[#1D2025]'
                            : 'hover:bg-[#F7F6F2] dark:hover:bg-[#0D0E10]'
                        }`}
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                            {item.subjectCode}
                          </span>
                          <span className="mx-1.5 text-[#57534E]">—</span>
                          <span className="font-medium text-[#18181B] dark:text-[#F4F4F5]">
                            {item.subjectName}
                          </span>
                          <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                            {item.branch}
                            {item.semester ? ` · Sem ${item.semester}` : ''}
                            {item.schemes.length > 0 ? ` · ${item.schemes.join(', ')}` : ''}
                          </p>
                        </div>
                        <div className="text-right font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] shrink-0 tabular-nums">
                          <p>
                            {item.pyqCount + item.uploadedCount} PYQs · {item.schemeCount} Schemes
                          </p>
                          <p className="text-[#1B5E4B] dark:text-[#34A07D]">
                            {item.analysisVersion > 0
                              ? `Analysis V${item.analysisVersion}`
                              : 'Ready to analyze'}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Quick Subject Shortcuts */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#57534E] dark:text-[#A1A1AA] mr-1">
                Quick Switch:
              </span>
              {QUICK_SUBJECTS.map((q) => {
                const active = q.code === subjectCode.toUpperCase();
                return (
                  <button
                    key={q.code}
                    type="button"
                    onClick={() => handleChooseSubject(q.code)}
                    className={`rounded-md px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#1B5E4B] text-white dark:bg-[#34A07D] dark:text-[#0D0E10]'
                        : 'border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5]'
                    }`}
                  >
                    {q.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Subject Context Line */}
          {dataset && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5E2DC] dark:border-[#26292E] text-xs">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                  {dataset.subjectCode}
                </span>
                <span className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                  {dataset.subjectName}
                </span>
                <span aria-hidden="true" className="text-[#57534E]">·</span>
                <span className="text-[#57534E] dark:text-[#A1A1AA]">{dataset.branch}</span>
                {dataset.semester !== null && (
                  <>
                    <span aria-hidden="true" className="text-[#57534E]">·</span>
                    <span className="font-mono text-[#57534E] dark:text-[#A1A1AA]">
                      Sem {dataset.semester}
                    </span>
                  </>
                )}
                <span aria-hidden="true" className="text-[#57534E]">·</span>
                <span className="text-[#57534E] dark:text-[#A1A1AA]">{dataset.primaryScheme}</span>
              </div>

              <div className="font-mono text-xs tabular-nums text-[#57534E] dark:text-[#A1A1AA]">
                <span className="font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                  {dataset.subjectCode} Analysis V{dataset.currentVersion}
                </span>
                <span className="mx-1.5">·</span>
                <span>Updated {formatDateTime(dataset.lastAnalyzedAt)}</span>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Active Analysis Progress Banner */}
      {analyzing && (
        <div
          role="status"
          className="rounded-xl border border-[#1B5E4B]/35 bg-[#1B5E4B]/5 dark:bg-[#34A07D]/10 px-5 py-3.5 flex items-center gap-3 text-xs"
        >
          <Loader2 className="h-4 w-4 animate-spin text-[#1B5E4B] dark:text-[#34A07D] shrink-0" />
          <div>
            <p className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">
              Running Complete Subject-Wise Collection Analysis for {subjectCode}…
            </p>
            <p className="text-[#57534E] dark:text-[#A1A1AA]">
              Validating PDFs, verifying subject isolation, extracting structured questions, clustering repeats, scoring priority, and matching VTU Sync evaluation schemes.
            </p>
          </div>
        </div>
      )}

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#B91C1C]/35 bg-[#FEF2F2] dark:bg-[#2A1517] px-5 py-4 flex items-start justify-between gap-4 text-xs"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-[#B91C1C] dark:text-[#F87171] shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-[#991B1B] dark:text-[#FCA5A5]">
                Subject Analysis Error
              </p>
              <p className="mt-0.5 text-[#7F1D1D] dark:text-[#FECACA]">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadSubjectDataset(subjectCode)}
            className="rounded-lg border border-[#B91C1C]/35 px-3 py-1.5 font-medium text-[#991B1B] dark:text-[#FCA5A5] shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && !dataset ? (
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-12 text-center space-y-2">
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#1B5E4B] dark:text-[#34A07D]" />
          <p className="text-sm font-medium">Loading complete {subjectCode} paper collection…</p>
        </div>
      ) : dataset ? (
        <>
          {/* Unified Subject Analysis Summary Metrics */}
          <section
            aria-label="Subject analysis summary metrics"
            data-testid="subject-analysis-summary"
            className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
          >
            <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-3.5">
              <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">Total Papers</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                {dataset.analytics.totalPapersAvailable}
              </p>
              <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                {dataset.papers.filter((p) => p.origin === 'student_upload').length} student upload(s)
              </p>
            </div>

            <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-3.5">
              <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">Analyzed Papers</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#1B5E4B] dark:text-[#34A07D]">
                {dataset.analytics.totalPapersAnalyzed}
              </p>
              <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                {dataset.analytics.totalPapersFailed > 0
                  ? `${dataset.analytics.totalPapersFailed} excluded/unreadable`
                  : 'All readable analyzed'}
              </p>
            </div>

            <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-3.5">
              <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">Extracted Questions</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                {dataset.analytics.totalQuestionsExtracted}
              </p>
              <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                Across {dataset.analytics.uniqueSessions.length} session(s)
              </p>
            </div>

            <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-3.5">
              <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">Repeated Clusters</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                {dataset.repeatedClusters.length}
              </p>
              <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                Semantic & exact groups
              </p>
            </div>

            <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-3.5">
              <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">Important Questions</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">
                {dataset.importantQuestions.length}
              </p>
              <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                {priorityCounts.very_high} very high priority
              </p>
            </div>

            <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-3.5">
              <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">Analysis Version</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#1B5E4B] dark:text-[#34A07D]">
                V{dataset.currentVersion}
              </p>
              <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                {dataset.schemes.length > 0
                  ? `${dataset.schemes.length} VTU Sync scheme(s)`
                  : 'Scheme not found'}
              </p>
            </div>
          </section>

          {/* 8-Tab Workspace Navigation (horizontally scrollable on narrow viewports) */}
          <nav
            role="tablist"
            aria-label="Subject Exam Intelligence sections"
            className="flex items-center gap-1 overflow-x-auto rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-1.5"
          >
            {WORKSPACE_TABS.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => onSelectTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    selected
                      ? 'bg-[#1B5E4B] text-white dark:bg-[#34A07D] dark:text-[#0D0E10]'
                      : 'text-[#57534E] dark:text-[#A1A1AA] hover:bg-[#F7F6F2] dark:hover:bg-[#1D2025] hover:text-[#18181B] dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* ==================== TAB 1: SUBJECT OVERVIEW ==================== */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div className="grid gap-6 lg:grid-cols-12">
                {/* Paper Collection Coverage & Status */}
                <section className="lg:col-span-7 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] pb-3">
                    <div>
                      <h2 className="font-editorial text-xl font-medium">
                        Paper Collection & Integrity Report
                      </h2>
                      <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                        Complete audit of every {dataset.subjectCode} paper included or excluded from Analysis V{dataset.currentVersion}.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectTab('papers')}
                      className="text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline whitespace-nowrap"
                    >
                      Inspect all papers →
                    </button>
                  </div>

                  {dataset.papers.length === 0 ? (
                    <div className="py-6 text-center space-y-2">
                      <p className="text-sm font-medium">
                        No VTU Circle papers are indexed for {dataset.subjectCode} yet.
                      </p>
                      <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                        Use Add Missing Paper to upload a {dataset.subjectCode} PDF and initialize the centralized analysis engine.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                      {dataset.papers.map((p) => {
                        const status = paperStatusLabel(p.processingStatus);
                        return (
                          <div
                            key={p.id}
                            className="py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                                <span className="font-mono font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                                  {p.examSession}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{p.scheme}</span>
                                <span aria-hidden="true">·</span>
                                <span>{p.sourceLabel}</span>
                              </div>
                              <p className="mt-0.5 text-xs font-medium truncate">
                                {p.paperTitle}
                              </p>
                              {p.processingNote && p.processingStatus !== 'analyzed' && (
                                <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                                  {p.processingNote}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-3 shrink-0 text-xs">
                              <span className={`font-medium ${status.toneClass}`}>
                                {status.label}
                                {p.processingStatus === 'analyzed'
                                  ? ` (${p.extractedQuestionCount}Q)`
                                  : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => openPaperPdf(p)}
                                aria-label={`Preview ${p.paperTitle}`}
                                className="rounded-md border border-[#E5E2DC] dark:border-[#26292E] px-2.5 py-1 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
                              >
                                Preview
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* VTU Sync Schemes of Evaluation */}
                <section className="lg:col-span-5 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-4">
                  <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-3">
                    <h2 className="font-editorial text-xl font-medium">
                      VTU Sync Scheme of Evaluation
                    </h2>
                    <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                      Official marking schemes matched by subject code for priority & paper validation.
                    </p>
                  </div>

                  {dataset.schemes.length === 0 ? (
                    <div className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-4 space-y-1.5 text-xs">
                      <p className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                        Evaluation Scheme Not Found
                      </p>
                      <p className="text-[#57534E] dark:text-[#A1A1AA] leading-relaxed">
                        No VTU Sync Scheme of Evaluation PDF is currently indexed for {dataset.subjectCode}. Marking weights are derived strictly from extracted question papers without inventing rubric splits.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {dataset.schemes.map((sc) => (
                        <div
                          key={sc.id}
                          className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-3.5 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-mono text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                                {sc.subjectCode} · {sc.examSession}
                              </p>
                              <p className="text-xs font-medium truncate">{sc.fileName}</p>
                              <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                                {sc.scheme}
                                {sc.pageCount ? ` · ${sc.pageCount} pages` : ''}
                                {sc.isScannedPdf
                                  ? ' · Image-scanned scheme PDF (previewable)'
                                  : sc.extractedRubricCount > 0
                                    ? ` · ${sc.extractedRubricCount} rubric cues indexed`
                                    : ''}
                              </p>
                            </div>
                          </div>

                          {sc.rubricSnippets.length > 0 && (
                            <ul className="space-y-1 border-t border-[#E5E2DC] dark:border-[#26292E] pt-2 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                              {sc.rubricSnippets.slice(0, 3).map((snip, i) => (
                                <li key={i} className="truncate">
                                  · {snip}
                                </li>
                              ))}
                            </ul>
                          )}

                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => openSchemePdf(sc)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
                            >
                              <Eye className="h-3 w-3" />
                              Preview Scheme
                            </button>
                            <button
                              type="button"
                              disabled={downloadingId === sc.id}
                              onClick={() => void handleDownloadScheme(sc)}
                              className="inline-flex items-center gap-1 rounded-md bg-[#1B5E4B] dark:bg-[#34A07D] px-2.5 py-1 text-xs font-semibold text-white dark:text-[#0D0E10]"
                            >
                              <Download className="h-3 w-3" />
                              Download
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {/* Top Highlights + Version History */}
              <div className="grid gap-6 lg:grid-cols-12">
                {/* Top Important Questions Preview */}
                <section className="lg:col-span-6 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-3">
                  <div className="flex items-center justify-between border-b border-[#E5E2DC] dark:border-[#26292E] pb-3">
                    <h2 className="font-editorial text-xl font-medium">
                      Top High-Priority Topics
                    </h2>
                    <button
                      type="button"
                      onClick={() => onSelectTab('important')}
                      className="text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                    >
                      View all ({dataset.importantQuestions.length}) →
                    </button>
                  </div>
                  {dataset.importantQuestions.length === 0 ? (
                    <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                      No prioritized questions extracted yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                      {dataset.importantQuestions.slice(0, 4).map((imp) => (
                        <div key={imp.id} className="py-3 space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className={`font-semibold ${priorityTone(imp.priorityTier)}`}>
                              {imp.priorityLabel}
                            </span>
                            <span className="font-mono text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                              {imp.moduleNumber ? `M${imp.moduleNumber} · ` : ''}
                              {imp.frequency}× · Score {imp.priorityScore}
                            </span>
                          </div>
                          <p className="text-sm font-medium">{imp.topic}</p>
                          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA] line-clamp-2">
                            {imp.representativeQuestion}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Analysis Version History */}
                <section className="lg:col-span-6 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-3">
                  <div className="flex items-center justify-between border-b border-[#E5E2DC] dark:border-[#26292E] pb-3">
                    <div className="flex items-center gap-2">
                      <History className="h-4 w-4 text-[#1B5E4B] dark:text-[#34A07D]" />
                      <h2 className="font-editorial text-xl font-medium">
                        Versioned Analysis History
                      </h2>
                    </div>
                    <span className="font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                      {dataset.versionHistory.length} snapshot(s)
                    </span>
                  </div>
                  {dataset.versionHistory.length === 0 ? (
                    <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                      Run Analyze All Papers to record Analysis V1.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                      {dataset.versionHistory.slice(0, 6).map((v) => (
                        <div key={v.version} className="py-3 space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                              {dataset.subjectCode} Analysis V{v.version}
                            </span>
                            <span className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                              {formatDateTime(v.analyzedAt)}
                            </span>
                          </div>
                          <p className="font-medium text-[#18181B] dark:text-[#F4F4F5]">
                            {v.triggerReason}
                          </p>
                          <p className="text-[#57534E] dark:text-[#A1A1AA]">{v.changesSummary}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* ==================== TAB 2: ALL QUESTION PAPERS ==================== */}
          {activeTab === 'papers' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-5 py-3.5 text-xs">
                <div>
                  <p className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                    All Retrieved Question Papers for {dataset.subjectCode} ({dataset.papers.length})
                  </p>
                  <p className="text-[#57534E] dark:text-[#A1A1AA]">
                    Includes every indexed VTU Circle paper and student-uploaded paper. Expand any analyzed paper to inspect its extracted questions.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10] whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Missing Paper
                </button>
              </div>

              {dataset.papers.length === 0 ? (
                <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-8 text-center text-sm text-[#57534E]">
                  No question papers found for {dataset.subjectCode}. Upload a missing PDF to begin analysis.
                </div>
              ) : (
                <div
                  data-testid="subject-papers-list"
                  className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] divide-y divide-[#E5E2DC] dark:divide-[#26292E]"
                >
                  {dataset.papers.map((paper) => {
                    const status = paperStatusLabel(paper.processingStatus);
                    const isExpanded = expandedPaperId === paper.id;
                    const paperQuestions = dataset.extractedQuestions.filter(
                      (q) => q.paperId === paper.id
                    );

                    return (
                      <article key={paper.id} className="p-4 sm:p-5 space-y-3">
                        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                              <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                                {paper.subjectCode}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {paper.year ? `${paper.year} · ` : ''}
                                {paper.examSession}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{paper.scheme}</span>
                              <span aria-hidden="true">·</span>
                              <span>{paper.paperTypeLabel}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-[#18181B] dark:text-[#F4F4F5]">
                                {paper.sourceLabel}
                              </span>
                            </div>

                            <h3 className="font-editorial text-lg font-medium leading-snug">
                              {paper.paperTitle}
                            </h3>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                              <span className={`inline-flex items-center gap-1 font-medium ${status.toneClass}`}>
                                {paper.processingStatus === 'analyzed' ? (
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                ) : paper.processingStatus === 'pending' ? (
                                  <Clock className="h-3.5 w-3.5" />
                                ) : (
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                )}
                                {status.label}
                                {paper.extractedQuestionCount > 0
                                  ? ` · ${paper.extractedQuestionCount} questions extracted`
                                  : ''}
                              </span>
                              {paper.pageCount && (
                                <>
                                  <span aria-hidden="true" className="text-[#57534E]">·</span>
                                  <span className="font-mono text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                                    {paper.pageCount}p
                                    {paper.fileSizeBytes ? `, ${formatBytes(paper.fileSizeBytes)}` : ''}
                                  </span>
                                </>
                              )}
                              {paper.uploadedBy && (
                                <>
                                  <span aria-hidden="true" className="text-[#57534E]">·</span>
                                  <span className="text-[#57534E] dark:text-[#A1A1AA]">
                                    Uploaded by {paper.uploadedBy}
                                  </span>
                                </>
                              )}
                            </div>

                            {paper.processingNote && paper.processingStatus !== 'analyzed' && (
                              <p className="text-xs text-[#57534E] dark:text-[#A1A1AA] pt-0.5">
                                {paper.processingNote}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {paperQuestions.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setExpandedPaperId(isExpanded ? null : paper.id)}
                                aria-expanded={isExpanded}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-2.5 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] whitespace-nowrap"
                              >
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                )}
                                {paperQuestions.length} Questions
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openPaperPdf(paper)}
                              aria-label={`Preview PDF for ${paper.paperTitle}`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] whitespace-nowrap"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Preview PDF
                            </button>
                            <button
                              type="button"
                              disabled={downloadingId === paper.id}
                              onClick={() => void handleDownloadPaper(paper)}
                              aria-label={`Download PDF for ${paper.paperTitle}`}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-50 whitespace-nowrap"
                            >
                              {downloadingId === paper.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Download className="h-3.5 w-3.5" />
                              )}
                              Download PDF
                            </button>
                          </div>
                        </div>

                        {isExpanded && paperQuestions.length > 0 && (
                          <div className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-4 space-y-2.5">
                            <p className="font-mono text-[11px] font-semibold text-[#57534E] dark:text-[#A1A1AA]">
                              Extracted Questions from {paper.examSession} ({paperQuestions.length})
                            </p>
                            <div className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                              {paperQuestions.map((q) => (
                                <div key={q.id} className="py-2 flex items-start justify-between gap-4 text-xs">
                                  <div className="space-y-0.5">
                                    <p className="leading-relaxed">
                                      <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D] mr-2">
                                        {q.questionNumber}
                                      </span>
                                      {q.text}
                                    </p>
                                    <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                                      {q.moduleNumber ? `Module ${q.moduleNumber}` : 'Unmapped Module'}
                                      {' · '}
                                      {q.questionPattern}
                                      {q.concepts.length > 0 ? ` · Concepts: ${q.concepts.slice(0, 3).join(', ')}` : ''}
                                    </p>
                                  </div>
                                  <span className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] shrink-0 tabular-nums">
                                    {q.marks !== null ? `${q.marks}M` : '—'}
                                    {q.bloomLevel ? ` · ${q.bloomLevel}` : ''}
                                    {q.courseOutcome ? ` · ${q.courseOutcome}` : ''}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* ==================== TAB 3: AI ANALYSIS (EXTRACTED REPOSITORY) ==================== */}
          {activeTab === 'ai-analysis' && (
            <section className="space-y-5">
              <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-editorial text-xl font-medium">
                      Centralized Extracted Question Repository — {dataset.subjectCode} V{dataset.currentVersion}
                    </h2>
                    <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                      Single source of truth extracted from all {dataset.analytics.totalPapersAnalyzed} verified {dataset.subjectCode} papers.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                    Showing {filteredExtracted.length} of {dataset.extractedQuestions.length} questions
                  </span>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#57534E]" />
                    <input
                      type="search"
                      value={analysisSearch}
                      onChange={(e) => setAnalysisSearch(e.target.value)}
                      placeholder="Filter extracted questions or concepts…"
                      aria-label="Filter extracted questions"
                      className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] pl-8 pr-3 py-1.5 text-xs"
                    />
                  </div>
                  <select
                    value={analysisModuleFilter}
                    onChange={(e) => setAnalysisModuleFilter(e.target.value)}
                    aria-label="Filter extracted questions by module"
                    className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-1.5 text-xs"
                  >
                    <option value="ALL">All Modules</option>
                    <option value="1">Module 1</option>
                    <option value="2">Module 2</option>
                    <option value="3">Module 3</option>
                    <option value="4">Module 4</option>
                    <option value="5">Module 5</option>
                  </select>
                  <select
                    value={analysisPaperFilter}
                    onChange={(e) => setAnalysisPaperFilter(e.target.value)}
                    aria-label="Filter extracted questions by paper"
                    className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-1.5 text-xs"
                  >
                    <option value="ALL">All Analyzed Papers</option>
                    {dataset.papers
                      .filter((p) => p.processingStatus === 'analyzed')
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.examSession} · {p.paperTitle} ({p.extractedQuestionCount}Q)
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                {filteredExtracted.length === 0 ? (
                  <p className="p-8 text-center text-xs text-[#57534E] dark:text-[#A1A1AA]">
                    No extracted questions match your active filter.
                  </p>
                ) : (
                  filteredExtracted.slice(0, 120).map((q) => (
                    <div key={q.id} className="p-4 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                          <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                            {q.questionNumber}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{q.moduleNumber ? `Module ${q.moduleNumber}` : 'General'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{q.examSession}</span>
                          <span aria-hidden="true">·</span>
                          <span>{q.questionPattern}</span>
                          {q.paperOrigin === 'student_upload' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                                Student Upload
                              </span>
                            </>
                          )}
                        </div>
                        <p className="text-sm leading-relaxed">{q.text}</p>
                        {q.concepts.length > 0 && (
                          <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                            Concepts: {q.concepts.join(' · ')}
                          </p>
                        )}
                      </div>
                      <div className="font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] shrink-0 tabular-nums">
                        {q.marks !== null ? `${q.marks}M` : '—'}
                        {q.bloomLevel ? ` · ${q.bloomLevel}` : ''}
                        {q.courseOutcome ? ` · ${q.courseOutcome}` : ''}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          )}

          {/* ==================== TAB 4: IMPORTANT QUESTIONS ==================== */}
          {activeTab === 'important' && (
            <section className="space-y-5">
              <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-editorial text-xl font-medium">
                      Important Questions — {dataset.subjectCode} Analysis V{dataset.currentVersion}
                    </h2>
                    <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                      Evidence-backed priority ranking calculated across all {dataset.analytics.totalPapersAnalyzed} analyzed {dataset.subjectCode} papers. Historical evidence is separated from AI prediction guidance.
                    </p>
                  </div>
                  <select
                    value={importantModuleFilter}
                    onChange={(e) => setImportantModuleFilter(e.target.value)}
                    aria-label="Filter important questions by module"
                    className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-1.5 text-xs"
                  >
                    <option value="ALL">All Modules</option>
                    <option value="1">Module 1</option>
                    <option value="2">Module 2</option>
                    <option value="3">Module 3</option>
                    <option value="4">Module 4</option>
                    <option value="5">Module 5</option>
                  </select>
                </div>

                {/* 4-Tier Filter Bar */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: `All (${dataset.importantQuestions.length})` },
                      { id: 'very_high', label: `Very High Priority (${priorityCounts.very_high})` },
                      { id: 'high', label: `High Priority (${priorityCounts.high})` },
                      { id: 'medium', label: `Medium Priority (${priorityCounts.medium})` },
                      {
                        id: 'additional_practice',
                        label: `Additional Practice (${priorityCounts.additional_practice})`,
                      },
                    ] as const
                  ).map((tier) => (
                    <button
                      key={tier.id}
                      type="button"
                      onClick={() => setPriorityFilter(tier.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                        priorityFilter === tier.id
                          ? 'bg-[#1B5E4B] text-white dark:bg-[#34A07D] dark:text-[#0D0E10]'
                          : 'border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] text-[#57534E] dark:text-[#A1A1AA]'
                      }`}
                    >
                      {tier.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredImportant.length === 0 ? (
                <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-8 text-center text-xs text-[#57534E]">
                  No important questions match your current filter.
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredImportant.map((item) => {
                    const isOpen = expandedImportantId === item.id;
                    return (
                      <article
                        key={item.id}
                        className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1 flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 text-xs">
                              <span className={`font-semibold ${priorityTone(item.priorityTier)}`}>
                                {item.priorityLabel}
                              </span>
                              <span aria-hidden="true" className="text-[#57534E]">·</span>
                              <span className="font-mono text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                                Score {item.priorityScore}/100
                              </span>
                              {item.moduleNumber && (
                                <>
                                  <span aria-hidden="true" className="text-[#57534E]">·</span>
                                  <span className="font-mono text-[#57534E] dark:text-[#A1A1AA]">
                                    Module {item.moduleNumber}
                                  </span>
                                </>
                              )}
                              {item.averageMarks !== null && (
                                <>
                                  <span aria-hidden="true" className="text-[#57534E]">·</span>
                                  <span className="font-mono text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                                    Avg {item.averageMarks}M
                                  </span>
                                </>
                              )}
                              <span aria-hidden="true" className="text-[#57534E]">·</span>
                              <span className="font-mono text-[#1B5E4B] dark:text-[#34A07D] tabular-nums">
                                Asked {item.frequency}×
                                {item.yearsAsked.length > 0 ? ` (${item.yearsAsked.join(', ')})` : ''}
                              </span>
                            </div>

                            <h3 className="font-editorial text-xl font-medium">{item.topic}</h3>
                            <p className="text-sm leading-relaxed text-[#18181B] dark:text-[#F4F4F5]">
                              {item.representativeQuestion}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => setExpandedImportantId(isOpen ? null : item.id)}
                            aria-expanded={isOpen}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] shrink-0"
                          >
                            {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                            {item.relatedQuestions.length} Source Q(s)
                          </button>
                        </div>

                        {/* Clear separation of Historical Evidence vs AI Prediction */}
                        <div className="grid gap-3 md:grid-cols-2 pt-2 border-t border-[#E5E2DC] dark:border-[#26292E] text-xs">
                          <div className="rounded-lg bg-[#F7F6F2] dark:bg-[#0D0E10] p-3 space-y-1">
                            <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[#1B5E4B] dark:text-[#34A07D]">
                              Historical Evidence
                            </p>
                            <p className="text-[#18181B] dark:text-[#F4F4F5] leading-relaxed">
                              {item.historicalEvidence}
                            </p>
                            <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                              Why important: {item.whyImportant}
                            </p>
                          </div>

                          <div className="rounded-lg bg-[#F7F6F2] dark:bg-[#0D0E10] p-3 space-y-1">
                            <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[#B45309] dark:text-[#F59E0B]">
                              AI Exam Prediction & Scheme Alignment
                            </p>
                            <p className="text-[#18181B] dark:text-[#F4F4F5] leading-relaxed">
                              {item.aiPredictionNote}
                            </p>
                            <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA] inline-flex items-center gap-1">
                              <FileCheck2 className="h-3 w-3 shrink-0" />
                              {item.schemeReference || 'Evaluation Scheme Not Found'}
                            </p>
                          </div>
                        </div>

                        {isOpen && (
                          <div className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-3.5 space-y-2">
                            <p className="font-mono text-[11px] font-semibold text-[#57534E] dark:text-[#A1A1AA]">
                              Related Historical Questions ({item.relatedQuestions.length})
                            </p>
                            <div className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                              {item.relatedQuestions.map((occ) => {
                                const srcPaper = paperById.get(occ.paperId);
                                return (
                                  <div
                                    key={occ.questionId}
                                    className="py-2 flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between text-xs"
                                  >
                                    <div>
                                      <p className="font-mono text-[11px] text-[#1B5E4B] dark:text-[#34A07D]">
                                        {occ.examSession}
                                        {occ.year ? ` (${occ.year})` : ''} · {occ.questionNumber}
                                        {occ.marks !== null ? ` · ${occ.marks}M` : ''}
                                        {occ.moduleNumber ? ` · M${occ.moduleNumber}` : ''}
                                      </p>
                                      <p className="mt-0.5 leading-relaxed">{occ.text}</p>
                                    </div>
                                    {srcPaper && (
                                      <button
                                        type="button"
                                        onClick={() => openPaperPdf(srcPaper)}
                                        className="text-[11px] font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline shrink-0 whitespace-nowrap"
                                      >
                                        Preview Source PDF
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* ==================== TAB 5: REPEATED QUESTIONS ==================== */}
          {activeTab === 'repeated' && (
            <section className="space-y-5">
              <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-editorial text-xl font-medium">
                      Repeated Questions — {dataset.subjectCode} Analysis V{dataset.currentVersion}
                    </h2>
                    <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                      Exact, rephrased, semantic, and core-concept question clusters detected across all {dataset.analytics.totalPapersAnalyzed} analyzed {dataset.subjectCode} papers.
                    </p>
                  </div>
                  <select
                    value={repeatedModuleFilter}
                    onChange={(e) => setRepeatedModuleFilter(e.target.value)}
                    aria-label="Filter repeated questions by module"
                    className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-1.5 text-xs"
                  >
                    <option value="ALL">All Modules</option>
                    <option value="1">Module 1</option>
                    <option value="2">Module 2</option>
                    <option value="3">Module 3</option>
                    <option value="4">Module 4</option>
                    <option value="5">Module 5</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: `All Clusters (${dataset.repeatedClusters.length})` },
                      { id: 'exact', label: 'Exact Repeat' },
                      { id: 'rephrased', label: 'Rephrased Question' },
                      { id: 'semantic', label: 'Semantically Repeated' },
                      { id: 'same_concept', label: 'Same Core Concept' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setRepeatedMatchFilter(m.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                        repeatedMatchFilter === m.id
                          ? 'bg-[#1B5E4B] text-white dark:bg-[#34A07D] dark:text-[#0D0E10]'
                          : 'border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] text-[#57534E] dark:text-[#A1A1AA]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredRepeated.length === 0 ? (
                <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-8 text-center text-xs text-[#57534E]">
                  No repeated question clusters match this filter. Upload additional {dataset.subjectCode} papers to detect more cross-year repeats.
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredRepeated.map((cluster) => {
                    const isExpanded = expandedClusterId === cluster.id || filteredRepeated.length <= 5;
                    return (
                      <article
                        key={cluster.id}
                        className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1 flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                              <span className="font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                                {cluster.matchTypeLabel}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono font-semibold text-[#18181B] dark:text-[#F4F4F5] tabular-nums">
                                Repeated {cluster.frequency}× across {cluster.distinctPapers} paper(s)
                              </span>
                              {cluster.moduleNumber && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono">Module {cluster.moduleNumber}</span>
                                </>
                              )}
                              {cluster.averageMarks !== null && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    Avg {cluster.averageMarks}M
                                  </span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {Math.round(cluster.similarityScore * 100)}% similarity
                              </span>
                            </div>

                            <h3 className="font-editorial text-xl font-medium">
                              {cluster.canonicalTopic}
                            </h3>
                            <p className="text-sm leading-relaxed">
                              {cluster.representativeQuestion}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setExpandedClusterId(
                                expandedClusterId === cluster.id ? null : cluster.id
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] shrink-0"
                          >
                            {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                            {cluster.occurrences.length} Historical Versions
                          </button>
                        </div>

                        {isExpanded && (
                          <div className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-3.5 divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                            {cluster.occurrences.map((occ) => {
                              const srcPaper = paperById.get(occ.paperId);
                              return (
                                <div
                                  key={occ.questionId}
                                  className="py-2.5 first:pt-0 last:pb-0 flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between text-xs"
                                >
                                  <div className="space-y-0.5 flex-1">
                                    <div className="flex flex-wrap items-center gap-x-2 font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                                      <span className="font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                                        {occ.examSession}
                                        {occ.year ? ` (${occ.year})` : ''}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span>{occ.questionNumber}</span>
                                      {occ.marks !== null && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span>{occ.marks}M</span>
                                        </>
                                      )}
                                      {occ.moduleNumber && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span>Module {occ.moduleNumber}</span>
                                        </>
                                      )}
                                      {occ.paperOrigin === 'student_upload' && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span className="text-[#1B5E4B] dark:text-[#34A07D]">
                                            Student Upload
                                          </span>
                                        </>
                                      )}
                                    </div>
                                    <p className="leading-relaxed text-[#18181B] dark:text-[#F4F4F5]">
                                      {occ.text}
                                    </p>
                                  </div>
                                  {srcPaper && (
                                    <button
                                      type="button"
                                      onClick={() => openPaperPdf(srcPaper)}
                                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline shrink-0 whitespace-nowrap"
                                    >
                                      <Eye className="h-3 w-3" />
                                      Preview PDF
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* ==================== TAB 6: QUESTION ANALYSIS ==================== */}
          {activeTab === 'analytics' && <SubjectAnalyticsPanel dataset={dataset} />}

          {/* ==================== TAB 7: AI PAPER GENERATOR ==================== */}
          {activeTab === 'generator' && (
            <SubjectPaperGeneratorPanel
              dataset={dataset}
              onDatasetUpdated={(updated) => setDataset(updated)}
              onToast={showToast}
            />
          )}

          {/* ==================== TAB 8: SUBJECT AI CHATBOT ==================== */}
          {activeTab === 'chatbot' && (
            <SubjectAiChatbotPanel
              subjectCode={dataset.subjectCode}
              subjectName={dataset.subjectName}
              onOpenPdf={setViewerTarget}
              onToast={showToast}
            />
          )}
        </>
      ) : null}

      {/* Student Missing Question Paper Upload Modal */}
      {dataset && (
        <AddMissingPaperModal
          open={uploadOpen}
          subjectCode={dataset.subjectCode}
          subjectName={dataset.subjectName}
          currentVersion={dataset.currentVersion}
          studentId={currentUser.id}
          onClose={() => setUploadOpen(false)}
          onUploaded={(updatedDataset, message) => {
            setDataset(updatedDataset);
            void fetchSubjects(subjectQuery);
            showToast(message);
          }}
          onSwitchSubject={(nextCode) => handleChooseSubject(nextCode)}
        />
      )}

      {/* Built-in PDF.js Canvas Viewer Modal */}
      <PdfCanvasViewerModal
        document={viewerTarget}
        onClose={() => setViewerTarget(null)}
      />
    </div>
  );
};
