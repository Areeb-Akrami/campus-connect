import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bookmark,
  BookMarked,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileUp,
  HelpCircle,
  List,
  Loader2,
  Mic,
  MicOff,
  Moon,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Sun,
  Volume2,
  ZoomIn,
  ZoomOut,
  Globe,
  Image as ImageIcon,
  X,
} from 'lucide-react';
import { useCampus } from '../context/CampusContext';
import type { AnswerMode, ChatMessage, DocumentStudyPack, ExamMarks, RagCitation } from '../types/campus';
import { isConversationalQuery } from '../lib/conversationalHelper';
import { ExamAnswerRenderer } from './ExamAnswerRenderer';
import { PdfUploadModal } from './PdfUploadModal';

const ANSWER_MODES: Array<{ id: AnswerMode; label: string }> = [
  { id: 'vtu_exam', label: 'VTU Exam Answer' },
  { id: 'detailed', label: 'Detailed' },
  { id: 'beginner', label: 'Beginner' },
  { id: 'technical', label: 'Technical' },
  { id: 'examples', label: 'Examples' },
  { id: 'pros_cons', label: 'Pros & Cons' },
  { id: 'exam_prep', label: 'Predict Questions' },
  { id: 'diagram', label: 'Diagram' },
];

const EXAM_MARKS_OPTIONS: ExamMarks[] = [2, 5, 10];

export const AiTextbookReader: React.FC = () => {
  const { docId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { state, currentUser, theme, toggleTheme, refreshState, showToast } = useCampus();

  const activeDoc = useMemo(() => {
    return state.documents.find((d) => d.id === docId) || state.documents[0];
  }, [state.documents, docId]);

  const initialPageParam = Number(searchParams.get('page'));
  const [activePdfPage, setActivePdfPage] = useState<number>(() => {
    if (initialPageParam && activeDoc.pages.some((p) => p.pdfPage === initialPageParam)) {
      return initialPageParam;
    }
    return activeDoc.pages[1]?.pdfPage ?? activeDoc.pages[0]?.pdfPage ?? 1;
  });

  const [highlightedPassageId, setHighlightedPassageId] = useState<string | null>(null);
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [showOutline, setShowOutline] = useState<boolean>(true);
  const [docSearch, setDocSearch] = useState<string>('');
  const [splitPercent, setSplitPercent] = useState<number>(48);
  const [mobilePane, setMobilePane] = useState<'reader' | 'ai'>('reader');

  const [answerMode, setAnswerMode] = useState<AnswerMode>('vtu_exam');
  const [examMarks, setExamMarks] = useState<ExamMarks>(10);
  const [question, setQuestion] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [listening, setListening] = useState<boolean>(false);
  const [uploadModalOpen, setUploadModalOpen] = useState<boolean>(false);
  const [rightPaneTab, setRightPaneTab] = useState<'chat' | 'studypack'>(() =>
    searchParams.get('view') === 'studypack' ? 'studypack' : 'chat'
  );
  const [studyPackSubTab, setStudyPackSubTab] = useState<'summary' | 'glossary' | 'quiz'>('summary');
  const [studyPackData, setStudyPackData] = useState<DocumentStudyPack | undefined>(
    activeDoc.studyPack
  );
  const [studyPackLoading, setStudyPackLoading] = useState<boolean>(false);
  const [quizSelections, setQuizSelections] = useState<Record<string, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState<boolean>(false);
  const [providerInfo, setProviderInfo] = useState<{
    ollamaOnline: boolean;
    geminiOnline: boolean;
    activeModel: string;
  }>({ ollamaOnline: false, geminiOnline: false, activeModel: 'Checking AI…' });
  const [attachedImageBase64, setAttachedImageBase64] = useState<string | null>(null);
  const [attachedImagePreview, setAttachedImagePreview] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const buildWelcomeMessage = (doc: typeof activeDoc): ChatMessage => {
    const figureCount = doc.figures?.length || 0;
    const figureNote =
      figureCount > 0
        ? ` **${figureCount} original textbook diagram${figureCount === 1 ? '' : 's'}** are indexed and will be inserted directly into matching answers.`
        : '';
    return {
      id: `welcome-${doc.id}`,
      role: 'assistant',
      text: `Ready in **VTU Exam Answer** mode with **"${doc.title}"** as primary reference.${figureNote} Ask any examination question and pick **2, 5, or 10 Marks** to generate complete university exam notes with original textbook diagrams, comparison tables, examples, and exam tips — or ask about an exact PDF/printed page.`,
      followUps:
        figureCount > 0
          ? [
              'Explain the four types of network topologies with diagrams',
              'Explain the OSI 7-Layer Reference Model with diagram',
              `Explain page ${doc.pages[0]?.pdfPage ?? 1}`,
              'Predict VTU exam questions (2, 5 & 10 marks)',
            ]
          : [
              'Explain the OSI 7-Layer Reference Model with a neat diagram and layer functions',
              'Differentiate between TCP and UDP with a neat comparison table',
              `Explain page ${doc.pages[1]?.pdfPage ?? doc.pages[0]?.pdfPage ?? 1}`,
              'Predict VTU exam questions (2, 5 & 10 marks)',
            ],
      createdAt: new Date().toISOString(),
    };
  };

  const [messages, setMessages] = useState<ChatMessage[]>(() => [buildWelcomeMessage(activeDoc)]);
  const lastDocIdRef = useRef<string>(activeDoc.id);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<boolean>(false);

  useEffect(() => {
    setStudyPackData(activeDoc.studyPack);
    setQuizSelections({});
    setQuizSubmitted(false);
  }, [activeDoc.id, activeDoc.studyPack]);

  useEffect(() => {
    if (searchParams.get('view') === 'studypack') {
      setRightPaneTab('studypack');
    }
  }, [searchParams]);

  const fetchOrGenerateStudyPack = async (force = false) => {
    setStudyPackLoading(true);
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(activeDoc.id)}/study-pack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      if (res.ok) {
        const data = (await res.json()) as { studyPack?: DocumentStudyPack };
        if (data.studyPack) {
          setStudyPackData(data.studyPack);
          await refreshState();
        }
      } else {
        showToast('Unable to generate Study Pack for this document.');
      }
    } catch {
      showToast('Network error while generating Study Pack.');
    } finally {
      setStudyPackLoading(false);
    }
  };

  useEffect(() => {
    if (rightPaneTab === 'studypack' && !studyPackData && !studyPackLoading) {
      void fetchOrGenerateStudyPack(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rightPaneTab, activeDoc.id]);

  useEffect(() => {
    if (lastDocIdRef.current !== activeDoc.id) {
      lastDocIdRef.current = activeDoc.id;
      setMessages([buildWelcomeMessage(activeDoc)]);
      setHighlightedPassageId(null);
    }
    const requested = Number(searchParams.get('page'));
    if (requested && activeDoc.pages.some((p) => p.pdfPage === requested)) {
      setActivePdfPage(requested);
    } else if (!activeDoc.pages.some((p) => p.pdfPage === activePdfPage)) {
      setActivePdfPage(activeDoc.pages[0]?.pdfPage ?? 1);
    }
  }, [activeDoc, searchParams]);

  // Fetch active AI provider status
  useEffect(() => {
    fetch('/api/ai/providers')
      .then((r) => r.json())
      .then((data) => {
        if (data.health) {
          const isOllama = data.health.ollama?.available;
          const isGemini = data.health.gemini?.available;
          const topProvider = data.health.activePriority?.[0];
          const label = topProvider === 'gemini'
            ? `Gemini (${data.health.gemini.defaultModel})`
            : isOllama
              ? `Local Ollama (${data.health.ollama.defaultTextModel})`
              : 'Local Rule Engine';
          setProviderInfo({
            ollamaOnline: Boolean(isOllama),
            geminiOnline: Boolean(isGemini),
            activeModel: label,
          });
        }
      })
      .catch(() => {
        setProviderInfo({ ollamaOnline: false, geminiOnline: false, activeModel: 'Local Rule Engine' });
      });
  }, []);

  // Resizable split pane drag handlers (desktop)
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!draggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const next = ((e.clientX - rect.left) / rect.width) * 100;
      setSplitPercent(Math.max(36, Math.min(68, next)));
    };
    const onUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const currentPageIndex = Math.max(
    0,
    activeDoc.pages.findIndex((p) => p.pdfPage === activePdfPage)
  );
  const currentPageObj = activeDoc.pages[currentPageIndex] || activeDoc.pages[0];

  const matchingSearchPages = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    if (!q) return [];
    return activeDoc.pages.filter((p) =>
      p.passages.some(
        (ps) =>
          ps.text.toLowerCase().includes(q) ||
          (ps.heading && ps.heading.toLowerCase().includes(q))
      )
    );
  }, [activeDoc, docSearch]);

  const jumpToPdfPage = (pdfPage: number, passageId?: string | null) => {
    setActivePdfPage(pdfPage);
    const pageObj = activeDoc.pages.find((p) => p.pdfPage === pdfPage);
    const resolvedPassageId =
      passageId ||
      pageObj?.passages.find((ps) => ps.contentType === 'diagram')?.id ||
      pageObj?.passages[0]?.id ||
      null;
    setHighlightedPassageId(resolvedPassageId);
    setMobilePane('reader');
    showToast(
      `Opened PDF p.${pdfPage}${pageObj?.printedLabel ? ` · Printed p.${pageObj.printedLabel}` : ''}`
    );
    if (resolvedPassageId) {
      window.setTimeout(() => {
        const el = document.getElementById(`passage-${resolvedPassageId}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 80);
    }
  };

  const jumpToCitation = (citation: RagCitation) => {
    if (citation.documentId !== activeDoc.id) {
      navigate(`/reader/${citation.documentId}?page=${citation.pdfPage}`);
    }
    jumpToPdfPage(citation.pdfPage, citation.passageId);
  };

  const askQuestion = async (
    promptText: string,
    overrideMode?: AnswerMode,
    overrideMarks?: ExamMarks
  ) => {
    const trimmed = promptText.trim();
    if (!trimmed || loading) return;

    const isPredictPrompt = /\b(predict\s+vtu|important\s+questions?|question\s+paper)\b/i.test(
      trimmed
    );
    const isConversational = isConversationalQuery(trimmed);
    const chosenMode: AnswerMode =
      overrideMode || (isConversational ? 'detailed' : isPredictPrompt ? 'exam_prep' : answerMode);
    const chosenMarks: ExamMarks | undefined =
      !isConversational && chosenMode === 'vtu_exam' ? overrideMarks || examMarks : undefined;

    const userMsg: ChatMessage = {
      id: `usr-${Date.now()}`,
      role: 'user',
      text: trimmed,
      mode: isConversational ? undefined : chosenMode,
      marks: isConversational ? undefined : chosenMarks,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setQuestion('');
    setLoading(true);
    setMobilePane('ai');

    try {
      const res = await fetch('/api/ai/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId: activeDoc.id,
          query: trimmed,
          mode: chosenMode,
          marks: chosenMarks,
          currentPdfPage: activePdfPage,
          userScreenshotBase64: attachedImageBase64 || undefined,
        }),
      });
      setAttachedImageBase64(null);
      setAttachedImagePreview(null);
      const data = await res.json();
      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            text: data.error || 'Unable to reach CampusConnect AI right now.',
            createdAt: new Date().toISOString(),
          },
        ]);
        return;
      }

      const isConvResp = Boolean(data.isConversational || isConversational);
      const assistantMsg: ChatMessage = {
        id: `ai-${Date.now()}`,
        role: 'assistant',
        text: data.text,
        mode: isConvResp ? undefined : chosenMode,
        marks: isConvResp ? undefined : (data.marks !== undefined ? data.marks : chosenMarks),
        citations: data.citations || [],
        figures: data.figures || [],
        figureDiagnostics: data.figureDiagnostics,
        resolution: data.resolution,
        followUps: data.followUps || [],
        aiSource: data.aiSource,
        modelUsed: data.modelUsed,
        aiNotice: data.aiNotice,
        webCitations: data.webCitations,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);

      // Automatically align highlighted passage if exact page was resolved
      if (data.citations?.[0]) {
        setActivePdfPage(data.citations[0].pdfPage);
        setHighlightedPassageId(data.citations[0].passageId);
      } else if (data.figures?.[0]) {
        setActivePdfPage(data.figures[0].pdfPage);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          text: 'Network error while querying CampusConnect AI. Verify the server is running.',
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveExplanation = async (msg: ChatMessage) => {
    const primary = msg.citations?.[0];
    try {
      const res = await fetch('/api/saved-explanations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId: activeDoc.id,
          documentTitle: activeDoc.title,
          pdfPage: primary?.pdfPage ?? activePdfPage,
          printedLabel: primary?.printedLabel ?? currentPageObj?.printedLabel ?? null,
          title: primary?.heading || `Notes on PDF p.${activePdfPage}`,
          content: msg.text,
          citations: msg.citations || [],
        }),
      });
      if (res.ok) {
        await refreshState();
        showToast('Saved explanation to Revision Notes.');
      }
    } catch {
      showToast('Could not save explanation.');
    }
  };

  const handleCopy = (text: string) => {
    navigator.clipboard?.writeText(text);
    showToast('Copied answer to clipboard.');
  };

  const handleSpeak = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      showToast('Speech synthesis is unavailable in this browser.');
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.replace(/\*\*/g, ''));
    utterance.rate = 1.02;
    window.speechSynthesis.speak(utterance);
    showToast('Reading explanation aloud.');
  };

  const toggleVoiceInput = () => {
    const SpeechRec =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Voice recognition is unavailable in this browser; type your question instead.');
      return;
    }
    if (listening) {
      setListening(false);
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const recognition = new (SpeechRec as any)();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    setListening(true);
    recognition.onresult = (event: { results: Array<Array<{ transcript: string }>> }) => {
      const spoken = event.results?.[0]?.[0]?.transcript || '';
      if (spoken) setQuestion(spoken);
      setListening(false);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognition.start();
  };

  const backPortalRoute =
    currentUser.role === 'teacher'
      ? '/teacher'
      : currentUser.role === 'admin'
        ? '/admin'
        : '/student';

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#F7F6F2] dark:bg-[#0D0E10] text-[#18181B] dark:text-[#F4F4F5]">
      {/* Reader Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            onClick={() => navigate(backPortalRoute)}
            aria-label="Return to portal"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-2 py-1.5 sm:px-2.5 text-xs font-medium text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5] whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Portal</span>
          </button>

          <label htmlFor="reader-doc-select" className="sr-only">
            Select textbook
          </label>
          <select
            id="reader-doc-select"
            value={activeDoc.id}
            onChange={(e) => {
              setHighlightedPassageId(null);
              navigate(`/reader/${e.target.value}`);
            }}
            className="min-w-0 flex-1 max-w-[140px] sm:max-w-sm truncate rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2 sm:px-2.5 py-1.5 text-xs sm:text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5] focus:border-[#1B5E4B] focus:outline-none"
          >
            {state.documents.map((d) => (
              <option key={d.id} value={d.id}>
                {d.subjectCode} · {d.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Mobile Dedicated View Switcher */}
          <div className="flex rounded-lg bg-[#EFECE5] dark:bg-[#1D2025] p-0.5 lg:hidden">
            <button
              type="button"
              onClick={() => setMobilePane('reader')}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                mobilePane === 'reader'
                  ? 'bg-[#FFFFFF] dark:bg-[#15171A] text-[#18181B] dark:text-[#F4F4F5]'
                  : 'text-[#57534E] dark:text-[#A1A1AA]'
              }`}
            >
              Textbook
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('ai')}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                mobilePane === 'ai'
                  ? 'bg-[#FFFFFF] dark:bg-[#15171A] text-[#1B5E4B] dark:text-[#34A07D]'
                  : 'text-[#57534E] dark:text-[#A1A1AA]'
              }`}
            >
              AI Tutor
            </button>
          </div>

          <button
            type="button"
            onClick={() => setUploadModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] transition-colors whitespace-nowrap shrink-0"
          >
            <FileUp className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Upload PDF Textbook</span>
            <span className="sm:hidden">Upload</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
            className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] p-2 text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5]"
          >
            {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* Main Workspace: Desktop Resizable Split / Mobile Dedicated Full-Height Tabs */}
      <div ref={containerRef} className="flex min-h-0 flex-1 overflow-hidden">
        {/* LEFT PANE: PDF Textbook Viewer */}
        <section
          aria-label="Textbook document viewer"
          style={{ width: undefined }}
          className={`${
            mobilePane === 'reader' ? 'flex' : 'hidden'
          } lg:flex min-h-0 flex-1 flex-col border-r border-[#E5E2DC] dark:border-[#26292E]`}
          data-testid="reader-pdf-pane"
        >
          {/* Reader Controls Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] bg-[#EFECE5]/60 dark:bg-[#121417] px-3 py-2 text-xs">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowOutline((v) => !v)}
                aria-label="Toggle page thumbnails and outline"
                className={`rounded-md p-1.5 transition-colors ${
                  showOutline
                    ? 'bg-[#FFFFFF] dark:bg-[#1D2025] text-[#1B5E4B] dark:text-[#34A07D]'
                    : 'text-[#57534E] dark:text-[#A1A1AA] hover:bg-[#FFFFFF]/60'
                }`}
              >
                <List className="h-4 w-4" />
              </button>

              <button
                type="button"
                disabled={currentPageIndex <= 0}
                onClick={() => setActivePdfPage(activeDoc.pages[currentPageIndex - 1].pdfPage)}
                aria-label="Previous indexed page"
                className="rounded-md p-1.5 text-[#57534E] hover:bg-[#FFFFFF] dark:text-[#A1A1AA] dark:hover:bg-[#1D2025] disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <span className="font-mono font-medium text-[#18181B] dark:text-[#F4F4F5] tabular-nums whitespace-nowrap">
                PDF p.{currentPageObj?.pdfPage}
                {currentPageObj?.printedLabel ? ` · Printed p.${currentPageObj.printedLabel}` : ''}
              </span>

              <button
                type="button"
                disabled={currentPageIndex >= activeDoc.pages.length - 1}
                onClick={() => setActivePdfPage(activeDoc.pages[currentPageIndex + 1].pdfPage)}
                aria-label="Next indexed page"
                className="rounded-md p-1.5 text-[#57534E] hover:bg-[#FFFFFF] dark:text-[#A1A1AA] dark:hover:bg-[#1D2025] disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative hidden sm:block">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#57534E]" />
                <input
                  type="search"
                  value={docSearch}
                  onChange={(e) => setDocSearch(e.target.value)}
                  placeholder="Find in textbook..."
                  aria-label="Search inside textbook"
                  className="w-40 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#0D0E10] py-1 pl-8 pr-2 text-xs text-[#18181B] dark:text-[#F4F4F5] focus:border-[#1B5E4B] focus:outline-none"
                />
              </div>

              <div className="hidden sm:flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setZoomPercent((z) => Math.max(85, z - 10))}
                  aria-label="Zoom out"
                  className="rounded-md p-1.5 text-[#57534E] hover:bg-[#FFFFFF] dark:text-[#A1A1AA] dark:hover:bg-[#1D2025]"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="font-mono text-[11px] tabular-nums w-9 text-center">
                  {zoomPercent}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoomPercent((z) => Math.min(130, z + 10))}
                  aria-label="Zoom in"
                  className="rounded-md p-1.5 text-[#57534E] hover:bg-[#FFFFFF] dark:text-[#A1A1AA] dark:hover:bg-[#1D2025]"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {docSearch.trim() && (
            <div className="flex flex-wrap items-center gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] bg-[#E8F2EE]/60 dark:bg-[#1B5E4B]/15 px-4 py-1.5 text-xs">
              <span className="text-[#57534E] dark:text-[#A1A1AA]">
                Matches ({matchingSearchPages.length}):
              </span>
              {matchingSearchPages.length === 0 ? (
                <span>No indexed passage matches “{docSearch}”.</span>
              ) : (
                matchingSearchPages.map((p) => (
                  <button
                    key={p.pdfPage}
                    type="button"
                    onClick={() => setActivePdfPage(p.pdfPage)}
                    className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline tabular-nums"
                  >
                    PDF p.{p.pdfPage}
                  </button>
                ))
              )}
            </div>
          )}

          {/* Outline Sidebar + Rendered Paper Folio */}
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {showOutline && (
              <aside className="hidden sm:flex w-48 shrink-0 flex-col overflow-y-auto border-r border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-3">
                <p className="px-1 text-[11px] font-semibold text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                  Indexed Pages ({activeDoc.pages.length})
                  {activeDoc.figures && activeDoc.figures.length > 0
                    ? ` · ${activeDoc.figures.length} Figures`
                    : ''}
                </p>
                <div className="mt-2 space-y-1.5">
                  {activeDoc.pages.map((p) => {
                    const selected = p.pdfPage === currentPageObj?.pdfPage;
                    return (
                      <button
                        key={p.pdfPage}
                        type="button"
                        onClick={() => {
                          setActivePdfPage(p.pdfPage);
                          setHighlightedPassageId(null);
                        }}
                        className={`w-full rounded-lg border p-2.5 text-left transition-colors ${
                          selected
                            ? 'border-[#1B5E4B] dark:border-[#34A07D] bg-[#FFFFFF] dark:bg-[#15171A]'
                            : 'border-[#E5E2DC] dark:border-[#26292E] bg-transparent hover:bg-[#FFFFFF]/70 dark:hover:bg-[#15171A]/60'
                        }`}
                      >
                        <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                          <span className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                            PDF {p.pdfPage}
                          </span>
                          <span className="text-[#57534E] dark:text-[#A1A1AA]">
                            {p.printedLabel ? `p.${p.printedLabel}` : '—'}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-[#57534E] dark:text-[#A1A1AA]">
                          {p.section}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </aside>
            )}

            {/* Authentic Textbook Folio Canvas */}
            <div className="flex-1 overflow-y-auto bg-[#EFECE5]/45 dark:bg-[#090A0C] p-4 sm:p-8">
              {currentPageObj ? (
                <article
                  style={{ fontSize: `${zoomPercent}%` }}
                  className="mx-auto max-w-2xl rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-6 sm:p-10 shadow-xs"
                >
                  {/* Running folio header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] pb-3 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                    <span className="font-medium truncate">{currentPageObj.chapter}</span>
                    <span className="font-mono tabular-nums whitespace-nowrap">
                      PDF Page {currentPageObj.pdfPage}
                      {currentPageObj.printedLabel ? ` · Printed ${currentPageObj.printedLabel}` : ''}
                      {currentPageObj.ocrApplied ? ' · OCR Verified' : ''}
                    </span>
                  </div>

                  <h1 className="mt-6 font-editorial text-2xl font-medium text-[#18181B] dark:text-[#F4F4F5]">
                    {currentPageObj.section}
                  </h1>

                  <div className="mt-6 space-y-6">
                    {currentPageObj.passages.map((passage) => {
                      const isHighlighted = highlightedPassageId === passage.id;
                      return (
                        <div
                          key={passage.id}
                          id={`passage-${passage.id}`}
                          data-highlighted={isHighlighted ? 'true' : 'false'}
                          className={`rounded-lg transition-colors ${
                            isHighlighted
                              ? 'bg-[#E8F2EE] dark:bg-[#1B5E4B]/25 p-4 ring-1 ring-[#1B5E4B] dark:ring-[#34A07D]'
                              : ''
                          }`}
                        >
                          {isHighlighted && (
                            <p className="mb-1.5 font-mono text-[11px] font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                              Cited Supporting Passage · PDF p.{currentPageObj.pdfPage}
                            </p>
                          )}

                          {passage.heading && (
                            <h2 className="font-sans text-base font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                              {passage.heading}
                            </h2>
                          )}

                          {passage.contentType === 'equation' ? (
                            <div className="mt-2.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-4 font-mono text-[0.86em] leading-relaxed text-[#18181B] dark:text-[#F4F4F5]">
                              {passage.text}
                            </div>
                          ) : passage.contentType === 'definition' ? (
                            <div className="mt-2.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2]/75 dark:bg-[#0D0E10]/70 p-4 text-[0.94em] leading-relaxed text-[#18181B] dark:text-[#F4F4F5]">
                              {passage.text}
                            </div>
                          ) : (
                            <p className="mt-2 text-[0.95em] leading-[1.7] text-[#27272A] dark:text-[#D4D4D8]">
                              {passage.text}
                            </p>
                          )}

                          {passage.tableRows && (
                            <div className="mt-3 overflow-x-auto rounded-lg border border-[#E5E2DC] dark:border-[#26292E]">
                              <table className="w-full text-left text-[0.84em]">
                                <thead className="bg-[#F7F6F2] dark:bg-[#0D0E10] text-[#18181B] dark:text-[#F4F4F5]">
                                  <tr>
                                    {passage.tableRows[0].map((col) => (
                                      <th key={col} className="px-3 py-2 font-semibold">
                                        {col}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                                  {passage.tableRows.slice(1).map((row, idx) => (
                                    <tr key={idx}>
                                      {row.map((cell, cIdx) => (
                                        <td
                                          key={cIdx}
                                          className={`px-3 py-2 ${
                                            cIdx === 0
                                              ? 'font-medium text-[#18181B] dark:text-[#F4F4F5]'
                                              : 'text-[#57534E] dark:text-[#A1A1AA]'
                                          }`}
                                        >
                                          {cell}
                                        </td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}

                          {passage.diagramUrl && (
                            <figure className="mt-4 overflow-hidden rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-3">
                              <img
                                src={passage.diagramUrl}
                                alt={passage.diagramCaption || passage.heading || 'Textbook schematic'}
                                referrerPolicy="no-referrer"
                                className="w-full rounded object-contain"
                              />
                              <figcaption className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                                <span>{passage.diagramCaption}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    askQuestion(
                                      `Explain the diagram on PDF page ${currentPageObj.pdfPage}`,
                                      'diagram'
                                    )
                                  }
                                  className="font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline whitespace-nowrap"
                                >
                                  Explain this diagram →
                                </button>
                              </figcaption>
                            </figure>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Page footer */}
                  <div className="mt-10 flex items-center justify-between border-t border-[#E5E2DC] dark:border-[#26292E] pt-3 font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                    <span>{activeDoc.author}</span>
                    <span>{currentPageObj.printedLabel ?? currentPageObj.pdfPage}</span>
                  </div>
                </article>
              ) : (
                <div className="py-20 text-center text-sm text-[#57534E]">
                  Select an indexed page to begin reading.
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Desktop Drag Resize Handle */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize textbook and AI assistant panels"
          onPointerDown={() => {
            draggingRef.current = true;
          }}
          className="hidden lg:flex w-1.5 cursor-col-resize items-center justify-center bg-transparent hover:bg-[#1B5E4B]/20 transition-colors"
        >
          <span className="h-10 w-0.5 rounded-full bg-[#E5E2DC] dark:bg-[#26292E]" />
        </div>

        {/* RIGHT PANE: CampusConnect AI VTU Exam & Page-Aware Research Assistant */}
        <section
          aria-label="CampusConnect AI Textbook Assistant"
          style={{ width: typeof window !== 'undefined' && window.innerWidth >= 1024 ? `${100 - splitPercent}%` : undefined }}
          className={`${
            mobilePane === 'ai' ? 'flex' : 'hidden'
          } lg:flex min-h-0 w-full lg:w-[52%] lg:min-w-[380px] lg:max-w-[780px] shrink-0 flex-col bg-[#FFFFFF] dark:bg-[#15171A]`}
          data-testid="reader-ai-pane"
        >
          {/* Mode Selector Bar */}
          <div className="border-b border-[#E5E2DC] dark:border-[#26292E] px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <BookOpen className="h-4 w-4 shrink-0 text-[#1B5E4B] dark:text-[#34A07D]" />
                <h2 className="font-sans text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5] truncate">
                  CampusConnect AI
                </h2>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="inline-flex rounded-lg bg-[#EFECE5] dark:bg-[#0D0E10] p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setRightPaneTab('chat')}
                    className={`rounded-md px-2.5 py-1 transition-colors ${
                      rightPaneTab === 'chat'
                        ? 'bg-[#FFFFFF] dark:bg-[#1B5E4B] text-[#1B5E4B] dark:text-white shadow-xs'
                        : 'text-[#57534E] dark:text-[#A1A1AA]'
                    }`}
                  >
                    AI Tutor
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightPaneTab('studypack')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors ${
                      rightPaneTab === 'studypack'
                        ? 'bg-[#FFFFFF] dark:bg-[#1B5E4B] text-[#1B5E4B] dark:text-white shadow-xs'
                        : 'text-[#57534E] dark:text-[#A1A1AA]'
                    }`}
                  >
                    <Sparkles className="h-3 w-3" />
                    Study Pack
                  </button>
                </div>
                <div className="hidden sm:flex items-center gap-1.5 font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2 py-0.5 rounded-full border border-[#E5E2DC] dark:border-[#26292E]">
                  <span className={`inline-block h-1.5 w-1.5 rounded-full ${providerInfo.ollamaOnline ? 'bg-emerald-500 animate-pulse' : providerInfo.geminiOnline ? 'bg-blue-500' : 'bg-amber-500'}`} />
                  <span>{providerInfo.activeModel}</span>
                </div>
              </div>
            </div>

            {rightPaneTab === 'chat' ? (
              <>
                <div className="mt-2.5 flex gap-1 overflow-x-auto pb-0.5" role="group" aria-label="Explanation mode">
                  {ANSWER_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setAnswerMode(m.id)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        answerMode === m.id
                          ? 'bg-[#1B5E4B] dark:bg-[#34A07D] text-white dark:text-[#0D0E10]'
                          : 'bg-[#F7F6F2] dark:bg-[#0D0E10] text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {answerMode === 'vtu_exam' && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E2DC]/80 dark:border-[#26292E] pt-2.5">
                    <span className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA]">
                      Exam Marks Weightage
                    </span>
                    <div
                      role="group"
                      aria-label="VTU exam marks weightage"
                      className="inline-flex items-center gap-1 rounded-lg bg-[#EFECE5] dark:bg-[#0D0E10] p-0.5"
                    >
                      {EXAM_MARKS_OPTIONS.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setExamMarks(m)}
                          className={`rounded-md px-2.5 py-1 text-xs font-semibold tabular-nums transition-colors whitespace-nowrap shrink-0 ${
                            examMarks === m
                              ? 'bg-[#FFFFFF] dark:bg-[#1B5E4B] text-[#1B5E4B] dark:text-[#FFFFFF] shadow-xs'
                              : 'text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5]'
                          }`}
                        >
                          {m} Marks
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <div className="flex gap-1">
                  {([
                    { id: 'summary', label: '1-Page Summary', icon: BookOpen },
                    { id: 'glossary', label: 'Glossary', icon: BookMarked },
                    { id: 'quiz', label: 'Practice Quiz', icon: HelpCircle },
                  ] as const).map((sub) => {
                    const Icon = sub.icon;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setStudyPackSubTab(sub.id)}
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                          studyPackSubTab === sub.id
                            ? 'bg-[#1B5E4B] dark:bg-[#34A07D] text-white dark:text-[#0D0E10]'
                            : 'bg-[#F7F6F2] dark:bg-[#0D0E10] text-[#57534E] dark:text-[#A1A1AA]'
                        }`}
                      >
                        <Icon className="h-3 w-3" />
                        {sub.label}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={studyPackLoading}
                  onClick={() => void fetchOrGenerateStudyPack(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-[#E5E2DC] dark:border-[#26292E] px-2 py-1 text-[11px] font-medium text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${studyPackLoading ? 'animate-spin' : ''}`} />
                  Regenerate
                </button>
              </div>
            )}
          </div>

          {rightPaneTab === 'studypack' ? (
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4" data-testid="study-pack-pane">
              {studyPackLoading && !studyPackData ? (
                <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-8 text-center">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-[#1B5E4B] dark:text-[#34A07D]" />
                  <p className="mt-2 text-xs font-medium">
                    Generating 1-page summary, terminology glossary, and practice quiz for "{activeDoc.title}"…
                  </p>
                </div>
              ) : studyPackData ? (
                <>
                  <div className="flex items-center justify-between text-[11px] font-mono text-[#57534E] dark:text-[#A1A1AA]">
                    <span>Auto-generated Study Pack · {studyPackData.modelUsed}</span>
                    <span>
                      {studyPackData.summaryBullets.length} bullets · {studyPackData.glossary.length} terms · {studyPackData.quizQuestions.length} quiz Qs
                    </span>
                  </div>

                  {studyPackSubTab === 'summary' && (
                    <div className="space-y-2.5">
                      <h3 className="font-editorial text-lg font-medium">1-Page Key Revision Summary</h3>
                      <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2]/70 dark:bg-[#0D0E10]/70 p-4 space-y-2.5">
                        {studyPackData.summaryBullets.map((bullet, idx) => {
                          const pageMatch = bullet.match(/\[p\.(\d+)\]/i);
                          const pNum = pageMatch ? Number(pageMatch[1]) : null;
                          return (
                            <div key={idx} className="flex items-start gap-2.5 text-sm leading-relaxed">
                              <span className="mt-1 font-mono text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                                {idx + 1}.
                              </span>
                              <div className="flex-1">
                                <span>{bullet.replace(/\s*\[p\.\d+\]/gi, '')}</span>
                                {pNum && (
                                  <button
                                    type="button"
                                    onClick={() => jumpToPdfPage(pNum)}
                                    className="ml-2 inline-flex items-center rounded bg-[#E8F3EF] dark:bg-[#102E25] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                                  >
                                    PDF p.{pNum}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {studyPackSubTab === 'glossary' && (
                    <div className="space-y-2.5">
                      <h3 className="font-editorial text-lg font-medium">Key Terminology Glossary</h3>
                      <div className="grid grid-cols-1 gap-2.5">
                        {studyPackData.glossary.map((item, idx) => (
                          <div
                            key={idx}
                            className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2]/70 dark:bg-[#0D0E10]/70 p-3.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                                {item.term}
                              </span>
                              {item.pdfPage && (
                                <button
                                  type="button"
                                  onClick={() => jumpToPdfPage(item.pdfPage!)}
                                  className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] hover:text-[#1B5E4B] hover:underline"
                                >
                                  PDF p.{item.pdfPage}
                                </button>
                              )}
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-[#18181B] dark:text-[#E4E4E7]">
                              {item.definition}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {studyPackSubTab === 'quiz' && (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="font-editorial text-lg font-medium">Practice Quiz</h3>
                        {quizSubmitted && (
                          <span className="font-mono text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                            Score:{' '}
                            {studyPackData.quizQuestions.filter(
                              (q) => quizSelections[q.id] === q.correctIndex
                            ).length}
                            /{studyPackData.quizQuestions.length}
                          </span>
                        )}
                      </div>

                      {studyPackData.quizQuestions.map((q, qIdx) => {
                        const selected = quizSelections[q.id];
                        return (
                          <div
                            key={q.id}
                            className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2]/70 dark:bg-[#0D0E10]/70 p-4 space-y-2.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-sm font-semibold">
                                Q{qIdx + 1}. {q.question}
                              </p>
                              {q.pdfPage && (
                                <button
                                  type="button"
                                  onClick={() => jumpToPdfPage(q.pdfPage!)}
                                  className="shrink-0 font-mono text-[11px] text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                                >
                                  p.{q.pdfPage}
                                </button>
                              )}
                            </div>

                            <div className="space-y-1.5">
                              {q.options.map((opt, optIdx) => {
                                const isChosen = selected === optIdx;
                                const isCorrect = q.correctIndex === optIdx;
                                let optionCls =
                                  'border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A]';
                                if (quizSubmitted) {
                                  if (isCorrect) {
                                    optionCls =
                                      'border-[#1B5E4B] bg-[#E8F3EF] dark:bg-[#102E25] text-[#1B5E4B] dark:text-[#34A07D] font-medium';
                                  } else if (isChosen && !isCorrect) {
                                    optionCls =
                                      'border-[#B91C1C] bg-[#FEE2E2]/50 dark:bg-[#450A0A]/40 text-[#B91C1C] dark:text-[#FCA5A5]';
                                  }
                                } else if (isChosen) {
                                  optionCls =
                                    'border-[#1B5E4B] dark:border-[#34A07D] bg-[#E8F3EF]/60 dark:bg-[#102E25]/60';
                                }

                                return (
                                  <button
                                    key={optIdx}
                                    type="button"
                                    disabled={quizSubmitted}
                                    onClick={() =>
                                      setQuizSelections((prev) => ({ ...prev, [q.id]: optIdx }))
                                    }
                                    className={`w-full text-left rounded-lg border px-3 py-2 text-xs transition-colors flex items-center justify-between gap-2 ${optionCls}`}
                                  >
                                    <span>
                                      <strong className="font-mono mr-1.5">
                                        {String.fromCharCode(65 + optIdx)}.
                                      </strong>
                                      {opt}
                                    </span>
                                    {quizSubmitted && isCorrect && (
                                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                    )}
                                  </button>
                                );
                              })}
                            </div>

                            {quizSubmitted && (
                              <p className="text-xs text-[#57534E] dark:text-[#A1A1AA] border-t border-[#E5E2DC] dark:border-[#26292E] pt-2">
                                <strong>Explanation:</strong> {q.explanation}
                              </p>
                            )}
                          </div>
                        );
                      })}

                      <div className="flex items-center gap-2">
                        {!quizSubmitted ? (
                          <button
                            type="button"
                            onClick={() => setQuizSubmitted(true)}
                            disabled={
                              Object.keys(quizSelections).length < studyPackData.quizQuestions.length
                            }
                            className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] disabled:opacity-50"
                          >
                            Check Answers ({Object.keys(quizSelections).length}/
                            {studyPackData.quizQuestions.length})
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setQuizSelections({});
                              setQuizSubmitted(false);
                            }}
                            className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-4 py-2 text-xs font-semibold"
                          >
                            Retake Quiz
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              ) : null}
            </div>
          ) : (
          <>
          {/* Conversation Stream */}
          <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
            {messages.map((msg) => (
              <div key={msg.id} className={msg.role === 'user' ? 'flex justify-end' : ''}>
                {msg.role === 'user' ? (
                  <div className="max-w-[85%] rounded-xl bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2.5 text-sm text-white dark:text-[#0D0E10]">
                    <p>{msg.text}</p>
                    {msg.mode && (
                      <p className="mt-1 text-[11px] opacity-85 tabular-nums">
                        {msg.mode === 'vtu_exam'
                          ? `VTU Exam Answer · ${msg.marks ?? 10} Marks`
                          : `Mode: ${msg.mode.replace('_', ' ')}`}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2]/70 dark:bg-[#0D0E10]/70 p-4">
                    {(msg.resolution || msg.marks || msg.aiSource) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#1B5E4B] dark:text-[#34A07D] tabular-nums">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span>{msg.resolution?.resolutionSummary}</span>
                          {msg.aiSource && (
                            <span className="inline-flex items-center gap-1 rounded bg-[#EFECE5] dark:bg-[#1D2025] px-1.5 py-0.5 text-[10px] font-medium text-[#57534E] dark:text-[#A1A1AA]">
                              <span className={`inline-block h-1.5 w-1.5 rounded-full ${
                                msg.aiSource === 'ollama' ? 'bg-emerald-500' : msg.aiSource === 'gemini' ? 'bg-blue-500' : msg.aiSource === 'groq' ? 'bg-amber-500' : 'bg-gray-400'
                              }`} />
                              {msg.aiSource === 'ollama' ? `Ollama (${msg.modelUsed || 'qwen2.5:7b'})` : msg.aiSource === 'gemini' ? `Gemini (${msg.modelUsed || 'hydrogen'})` : msg.aiSource === 'groq' ? `Groq (${msg.modelUsed})` : msg.aiSource === 'conversational_guide' ? 'Guide' : 'Rule Engine'}
                            </span>
                          )}
                        </div>
                        {msg.marks && (
                          <span className="font-semibold whitespace-nowrap">
                            VTU {msg.marks}-Mark Answer
                          </span>
                        )}
                      </div>
                    )}

                    <ExamAnswerRenderer
                      content={msg.text}
                      figures={msg.figures}
                      onJumpToPage={(pdfPage) => jumpToPdfPage(pdfPage)}
                    />

                    {msg.aiNotice && (
                      <p className="rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-3 py-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                        {msg.aiNotice}
                      </p>
                    )}

                    {msg.webCitations && msg.webCitations.length > 0 && (
                      <div className="rounded-lg border border-[#3B82F6]/30 bg-[#3B82F6]/5 p-2.5 text-xs">
                        <div className="flex items-center gap-1.5 font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
                          <Globe className="h-3.5 w-3.5" />
                          <span>Online Knowledge Citations</span>
                        </div>
                        <div className="mt-1.5 space-y-1">
                          {msg.webCitations.map((wc, i) => (
                            <a
                              key={i}
                              href={wc.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block text-[11px] text-[#2563EB] dark:text-[#93C5FD] hover:underline"
                            >
                              [{wc.title}]: {wc.snippet.slice(0, 140)}…
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    {msg.citations && msg.citations.length > 0 && (
                      <div className="border-t border-[#E5E2DC] dark:border-[#26292E] pt-3">
                        <p className="text-[11px] font-semibold text-[#57534E] dark:text-[#A1A1AA]">
                          Verified Source Citations (click to jump & highlight)
                        </p>
                        <div className="mt-2 space-y-1.5">
                          {msg.citations.map((cit) => (
                            <button
                              key={cit.chunkId}
                              type="button"
                              onClick={() => jumpToCitation(cit)}
                              className="flex w-full items-start justify-between gap-2 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-3 py-2 text-left hover:border-[#1B5E4B] dark:hover:border-[#34A07D] transition-colors"
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                                  {cit.heading}
                                </span>
                                <span className="mt-0.5 block line-clamp-1 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                                  {cit.excerpt}
                                </span>
                              </span>
                              <span className="shrink-0 font-mono text-[11px] font-semibold text-[#1B5E4B] dark:text-[#34A07D] tabular-nums whitespace-nowrap">
                                PDF p.{cit.pdfPage}
                                {cit.printedLabel ? ` · Pr. ${cit.printedLabel}` : ''}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {!msg.id.startsWith('welcome-') && (
                      <div className="flex flex-wrap items-center gap-3 border-t border-[#E5E2DC] dark:border-[#26292E] pt-2.5 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                        <button
                          type="button"
                          onClick={() => handleSaveExplanation(msg)}
                          className="inline-flex items-center gap-1 hover:text-[#18181B] dark:hover:text-[#F4F4F5]"
                        >
                          <Bookmark className="h-3.5 w-3.5" />
                          Save note
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopy(msg.text)}
                          className="inline-flex items-center gap-1 hover:text-[#18181B] dark:hover:text-[#F4F4F5]"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copy
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSpeak(msg.text)}
                          className="inline-flex items-center gap-1 hover:text-[#18181B] dark:hover:text-[#F4F4F5]"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          Listen
                        </button>
                      </div>
                    )}

                    {msg.followUps && msg.followUps.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {msg.followUps.map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => askQuestion(f)}
                            className="rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 text-xs text-[#18181B] dark:text-[#F4F4F5] hover:border-[#1B5E4B] dark:hover:border-[#34A07D] transition-colors text-left"
                          >
                            {f}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-4 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                {answerMode === 'vtu_exam'
                  ? `Drafting complete ${examMarks}-mark VTU examination answer with diagrams & tables...`
                  : 'Retrieving page-exact chunks and verifying citations...'}
              </div>
            )}
          </div>

          {/* Prompt Composer + Voice Tutor + Diagram Upload */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              askQuestion(question);
            }}
            className="border-t border-[#E5E2DC] dark:border-[#26292E] p-3"
          >
            {attachedImagePreview && (
              <div className="mb-2 flex items-center gap-2 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-1.5 px-2.5 w-fit">
                <img src={attachedImagePreview} alt="Diagram preview" className="h-8 w-8 object-cover rounded border" />
                <span className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Attached diagram image</span>
                <button
                  type="button"
                  onClick={() => { setAttachedImageBase64(null); setAttachedImagePreview(null); }}
                  className="text-[#A1A1AA] hover:text-[#B91C1C] ml-1"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    const reader = new FileReader();
                    reader.onload = () => {
                      const res = reader.result as string;
                      setAttachedImagePreview(res);
                      const b64 = res.split(',')[1] || res;
                      setAttachedImageBase64(b64);
                    };
                    reader.readAsDataURL(file);
                  }
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Attach diagram screenshot or photo"
                className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] p-2.5 text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5] transition-colors"
              >
                <ImageIcon className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={toggleVoiceInput}
                aria-label={listening ? 'Stop voice input' : 'Ask with voice tutor'}
                className={`rounded-lg border p-2.5 transition-colors ${
                  listening
                    ? 'border-[#B91C1C] bg-[#B91C1C]/10 text-[#B91C1C]'
                    : 'border-[#E5E2DC] dark:border-[#26292E] text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5]'
                }`}
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={
                  answerMode === 'vtu_exam'
                    ? `Paste VTU exam question (${examMarks} Marks) e.g. "Explain twisted-pair cable"`
                    : 'Ask e.g. "Explain page 67" or "Explain twisted-pair cable"'
                }
                aria-label="Ask CampusConnect AI about this textbook"
                className="flex-1 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-sm text-[#18181B] dark:text-[#F4F4F5] focus:border-[#1B5E4B] focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading || (!question.trim() && !attachedImageBase64)}
                aria-label="Send question"
                className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] p-2.5 text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-45 transition-colors"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
          </form>
          </>
          )}
        </section>
      </div>

      <PdfUploadModal
        open={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        onUploaded={(uploaded) => {
          setUploadModalOpen(false);
          navigate(`/reader/${uploaded.document.id}?page=1`);
        }}
      />
    </div>
  );
};
