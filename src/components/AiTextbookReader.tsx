import React, { useEffect, useRef, useState } from 'react';
import type { PaperIndex, PaperQuestion } from '../lib/paperQuestions';
import { readPaperAnswers, wantsAllAnswers } from '../lib/paperBatch';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bookmark,
  BookMarked,
  BookOpen,
  Copy,
  Download,
  FileUp,
  Mic,
  MicOff,
  Moon,
  Send,
  Sun,
  Volume2,
  Globe,
  Image as ImageIcon,
  X,
} from 'lucide-react';
import { useCampus } from '../context/CampusContext';
import type { AcademicDocument, AnswerMode, ChatMessage, ExamMarks, RagCitation } from '../types/campus';
import { TextbookCanvas } from './TextbookCanvas';
import type { PdfHighlight } from '../types/campus';
import { ReaderStudyPack } from './ReaderStudyPack';
import { sanitizePdfFilename } from '../lib/pdfDownloadHelper';
import { ExamAnswerRenderer } from './ExamAnswerRenderer';
import { PdfUploadModal } from './PdfUploadModal';
import { useTutorVoice } from './useTutorVoice';
import { TutorAvatar } from './TutorAvatar';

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

function ImageChip({ file }: {file: File}) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return url ? <img src={url} alt="" className="h-8 w-8 rounded object-cover" /> : null;
}

export const AiTextbookReader: React.FC = () => {
  const { docId } = useParams();
  const { state } = useCampus();
  const doc = docId
    ? state.documents.find(d => d.id === docId)
    : state.documents.find(d => d.hasPdfFile) || state.documents[0];
  if (!doc) return <p className="p-6">Textbook unavailable. <a href="/student">Return to portal</a></p>;
  return <Reader key={doc.id} activeDoc={doc} />;
};

function Reader({ activeDoc }: {activeDoc: AcademicDocument}) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { state, currentUser, theme, toggleTheme, refreshState, showToast } = useCampus();
  const initialPageParam = Number(searchParams.get('page'));
  const [activePdfPage, setActivePdfPage] = useState(() =>
    Number.isInteger(initialPageParam) && initialPageParam >= 1 && initialPageParam <= activeDoc.totalPdfPages
      ? initialPageParam : activeDoc.pages[0]?.pdfPage ?? 1);

  const [highlightedPassageId, setHighlightedPassageId] = useState<string | null>(null);
  const [splitPercent, setSplitPercent] = useState<number>(48);
  const [mobilePane, setMobilePane] = useState<'reader' | 'ai'>('reader');

  const [generatorMode, setAnswerMode] = useState<AnswerMode>('vtu_exam');
  const [examMarks, setExamMarks] = useState<ExamMarks>(10);
  const [question, setQuestion] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [exporting, setExporting] = useState(false);
  const [readReplies, setReadReplies] = useState(false);
  const autoplay = useRef(false);
  const request = useRef<AbortController | null>(null);
  const latest = useRef<HTMLDivElement>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState<boolean>(false);
  const [rightPaneTab, setRightPaneTab] = useState<'chat' | 'generator' | 'studypack'>(() =>
    searchParams.get('view') === 'studypack' ? 'studypack' : 'chat'
  );
  const tutor = rightPaneTab === 'chat';
  const answerMode = tutor ? 'tutor' : generatorMode;
  const [providerInfo, setProviderInfo] = useState<{
    ollamaOnline: boolean;
    geminiOnline: boolean;
    activeModel: string;
  }>({ ollamaOnline: false, geminiOnline: false, activeModel: 'Checking AI…' });
  const [files, setFiles] = useState<File[]>([]);
  const pdf = !tutor && files.length === 1 && /\.pdf$/i.test(files[0].name) ? files[0] : undefined;
  const [paper,setPaper] = useState<{file:File; index?:PaperIndex; error?:string}>();
  const [filter,setFilter] = useState('');
  const [expanded,setExpanded] = useState(true);
  const [batch,setBatch] = useState<{done:number; running:boolean; notice:string; marks:ExamMarks}>();
  const index = pdf && paper?.file === pdf ? paper.index : undefined;
  const paperError = pdf && paper?.file === pdf ? paper.error : undefined;
  useEffect(() => {
    setPaper(undefined); setFilter(''); setExpanded(true); setBatch(undefined);
    if (!pdf) return;
    const controller = new AbortController();
    const form = new FormData();
    form.append('documentId',activeDoc.id);
    form.append('attachedFiles',pdf);
    void fetch('/api/ai/paper-questions',{method:'POST',body:form,signal:controller.signal})
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        if (!controller.signal.aborted) setPaper({file:pdf,index:data});
      }).catch(error => {
        if (!controller.signal.aborted) setPaper({file:pdf,error:error.message || 'Could not read the PDF.'});
      });
    return () => controller.abort();
  },[pdf,activeDoc.id]);
  const matches = index?.questions.filter(q => {
    const normalize = (s:string) => s.toLowerCase().replace(/[().\s]/g,'');
    return normalize('Page '+q.page+' p.'+q.page+' '+q.label+' '+q.text).includes(normalize(filter));
  });
  const [activeHighlight,setActiveHighlight] = useState<PdfHighlight|null>(null);
  const [snip,setSnip] = useState<{file:File; page:number; bbox:NonNullable<PdfHighlight['bbox']>}>();
  const composer = useRef<HTMLInputElement>(null);
  const capture = (file:File,bbox:NonNullable<PdfHighlight['bbox']>) => {
    if (files.length && !snip) return showToast('Remove other files before asking about one region.');
    if (file.size > 15*1024*1024) return showToast('Select a smaller region (15 MB maximum).');
    if (lessonActive.current) endLesson();
    setSnip({file,page:activePdfPage,bbox});
    setFiles([file]); setMobilePane('ai');
    requestAnimationFrame(()=>composer.current?.focus());
  };
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [tutorMessages, setTutorMessages] = useState<ChatMessage[]>(() => [{
    id: 'welcome-tutor', role:'assistant', createdAt:new Date().toISOString(),
    text: 'What would you like to understand? Ask me a question, share your notes, or start a voice lesson.',
    followUps: ['Explain this page in simple terms', 'Quiz me on this page, one question at a time'],
  }]);
  const [generatorMessages, setGeneratorMessages] = useState<ChatMessage[]>(() => [{
    id:'welcome-generator', role:'assistant', createdAt:new Date().toISOString(),
    text:'Choose an answer format, then enter a question or attach a question paper. For a textbook answer, include a topic or PDF page.',
  }]);
  const [messages,setMessages] = tutor ? [tutorMessages,setTutorMessages] as const : [generatorMessages,setGeneratorMessages] as const;
  const questionCount = generatorMessages.filter(m => m.role === 'user').length;
  async function downloadConversation() {
    if (!questionCount || exporting || loading) return;
    setExporting(true);
    try {
      const { createAnswerPdf } = await import('../lib/answerPdf');
      const { bytes, missingFigures } = await createAnswerPdf(activeDoc, generatorMessages);
      const link = document.createElement('a');
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
      link.href = url;
      link.download = sanitizePdfFilename(`${activeDoc.subjectCode}-Answers-${activeDoc.title.slice(0,80)}-${new Date().toISOString().slice(0,10)}`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      if (missingFigures) showToast('PDF created. Unavailable diagrams are marked with their page references.');
    } catch {
      showToast('Could not export this chat. Please try again.');
    } finally {
      setExporting(false);
    }
  }
  const visiblePane = window.matchMedia('(min-width: 1024px)').matches ? 'desktop' : mobilePane;
  const voice = useTutorVoice(`${activeDoc.id}:${rightPaneTab}:${visiblePane}`, setQuestion);
  const { listening } = voice;
  const [lesson, setLesson] = useState(false);
  const lessonActive = useRef(false);

  function endLesson() {
    lessonActive.current = false;
    setLesson(false);
    voice.stop();
    voice.releaseLesson();
    if (loading) {
      request.current?.abort();
      setLoading(false);
    }
  }

  function listenForQuestion() {
    voice.toggleMic(words => {
      if (!lessonActive.current) return;
      if (/^(stop|end lesson|stop lesson|goodbye)[.!?]*$/i.test(words)) return endLesson();
      void askQuestion(words, 'tutor');
    }, endLesson);
  }

  useEffect(() => {
    if (!lesson || loading || listening || voice.playing || voice.connecting) return;
    const timer = window.setTimeout(() => {
      if (lessonActive.current) listenForQuestion();
    }, 400);
    return () => window.clearTimeout(timer);
  }, [lesson, loading, listening, voice.playing, voice.connecting, messages]);

  useEffect(() => {
    const hide = () => {
      if (document.hidden && lessonActive.current) endLesson();
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  });

  useEffect(() => {
    if (lessonActive.current) endLesson();
  }, [activeDoc.id, rightPaneTab, visiblePane]);
  const latestReply = messages.at(-1);
  useEffect(() => {
    setLoading(false);
    setQuestion('');
    setFiles([]);
    return () => request.current?.abort();
  }, [activeDoc.id]);

  useEffect(() => {
    autoplay.current = readReplies && rightPaneTab === 'chat' &&
      (mobilePane === 'ai' || window.matchMedia('(min-width: 1024px)').matches);
  }, [readReplies, rightPaneTab, mobilePane]);

  useEffect(() => {
    if (messages.length > 1) latest.current?.scrollIntoView({ block: 'start' });
  }, [messages]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<boolean>(false);


  useEffect(() => {
    if (searchParams.get('view') === 'studypack') {
      setRightPaneTab('studypack');
    }
  }, [searchParams]);

  useEffect(() => {
    if (Number.isInteger(initialPageParam) && initialPageParam >= 1 && initialPageParam <= activeDoc.totalPdfPages)
      setActivePdfPage(initialPageParam);
  }, [initialPageParam, activeDoc.totalPdfPages]);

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

  const currentPageObj = activeDoc.pages.find(p => p.pdfPage === activePdfPage);

  const jumpToPdfPage = (pdfPage: number, passageId?: string | null) => {
    setActiveHighlight(null);
    if (!Number.isInteger(pdfPage) || pdfPage < 1 || pdfPage > activeDoc.totalPdfPages) return;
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
    if (citation.documentId !== activeDoc.id) return;
    jumpToPdfPage(citation.pdfPage, citation.passageId);
    const figure=activeDoc.figures?.find(f=>f.pdfPage===citation.pdfPage &&
      f.caption && (f.caption===citation.heading || citation.excerpt.includes(f.caption)));
    setActiveHighlight(figure ? {pdfPage:citation.pdfPage,bbox:figure.bbox,label:'Cited figure'} :
      {pdfPage:citation.pdfPage,querySnippet:citation.excerpt || citation.heading,heading:citation.heading,label:'Cited text'});
  };

  async function answerPaper(prompt = '', confirmed = false) {
    if (!pdf || loading) return;
    if (!index) return showToast(paperError || 'Still reading the PDF. Send again when the question list appears.');
    const total = index.questions.length;
    if (!total) return showToast('No questions were detected. Try a text PDF or send a screenshot of the question.');
    let done = batch?.done ?? 0;
    if (done === total) return showToast('All detected questions already have responses in this chat.');
    const marks = batch?.marks ?? (/\b2\s*marks?\b/i.test(prompt) ? 2 : /\b5\s*marks?\b/i.test(prompt) ? 5 : /\b10\s*marks?\b/i.test(prompt) ? 10 : examMarks);
    setQuestion(''); setExpanded(false);
    if (!confirmed && (total > 10 || index.unreadable.length || index.processed < index.total || batch)) {
      setBatch({done,marks,running:false,notice:'One AI request per question. This can take time and use provider quota.'});
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setBatch({done,marks,running:true,notice:''});
    let notice = '';
    try {
      while (done < total && !controller.signal.aborted) {
        const first = done;
        const form = new FormData();
        form.append('documentId',activeDoc.id);
        form.append('mode','vtu_exam');
        form.append('marks',String(marks));
        form.append('paperQuestionId',index.questions[first].id);
        form.append('paperBatch','yes');
        form.append('attachedFiles',pdf);
        const response = await fetch('/api/ai/ask',{method:'POST',body:form,signal:controller.signal});
        for await (const reply of readPaperAnswers(response)) {
          if (controller.signal.aborted) break;
          const q = index.questions[done];
          if (!q || q.id !== reply.questionId) throw new Error('Question order changed. Check the PDF before continuing.');
          const id = Date.now() + '-' + done;
          const createdAt = new Date().toISOString();
          const source = 'Attachment p.' + q.page + ' · ' + q.label;
          setGeneratorMessages(prev=>[...prev,
            {id:'usr-'+id,role:'user',mode:'vtu_exam',marks,createdAt,text:source+'\n'+q.text,
              attachments:[{name:pdf.name,mimeType:pdf.type,sizeBytes:pdf.size}]},
            {id:'ai-'+id,role:'assistant',mode:'vtu_exam',marks,createdAt,text:reply.text,
              aiSource:reply.aiSource,modelUsed:reply.modelUsed}
          ]);
          done++;
          setBatch({done,marks,running:true,notice:''});
        }
        if (done === first) throw new Error('No response received. Resume to retry.');
      }
    } catch (error) {
      notice = error instanceof Error ? error.message : 'Connection interrupted.';
    } finally {
      setLoading(false);
      setBatch({done,marks,running:false,notice:done === total ? 'Finished. Download the full chat below the answers.' :
        controller.signal.aborted ? 'Paused. Keep this PDF attached to resume.' : notice});
    }
  }

  const askQuestion = async (
    promptText: string,
    overrideMode?: AnswerMode,
    overrideMarks?: ExamMarks,
    selected?: PaperQuestion
  ) => {
    if (pdf && !selected && wantsAllAnswers(promptText)) return answerPaper(promptText);
    if (pdf && !selected && !promptText.trim()) {
      if (!index) return showToast(paperError || 'Finding questions in your PDF…');
      if (index.questions.length === 1) selected = index.questions[0];
      else {
        setExpanded(true);
        return showToast('Choose a question or type what you want to ask about this PDF.');
      }
    }
    if (selected) promptText = 'Attachment p.' + selected.page + ' · ' + selected.label + '\n' + selected.text;
    const trimmed = promptText.trim() || (files.length ? 'Explain and analyze the attached file(s) clearly.' : '');
    if (!trimmed || loading) return;
    voice.stop();
    const controller = new AbortController();
    request.current = controller;
    const history = messages.slice(-16).flatMap((reply, index, recent) => {
      const previous = recent[index - 1];
      if (previous?.role !== 'user' || !reply.id.startsWith('ai-')) return [];
      const citedPages = Array.from(
        new Set([
          ...(reply.citations?.map((c) => c.pdfPage) || []),
          ...(reply.figures?.map((f) => f.pdfPage) || []),
        ])
      ).slice(0, 12);
      return [
        {
          question: previous.text.slice(0, 400),
          answer: reply.text.slice(0, 1200),
          ...(citedPages.length > 0 ? { citedPages } : {}),
        },
      ];
    });

    const chosenMode = tutor ? 'tutor' : overrideMode || generatorMode;
    const chosenMarks = chosenMode === 'vtu_exam' ? overrideMarks || examMarks : undefined;

    const userMsg: ChatMessage = {
      id: `usr-${Date.now()}`,
      role: 'user',
      text: trimmed,
      attachments: files.map(f => ({name:f.name,mimeType:f.type,sizeBytes:f.size})),
      mode: tutor ? undefined : chosenMode,
      marks: chosenMarks,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    if (!selected) setQuestion('');
    setMobilePane('ai');
    if (selected) setExpanded(false);
    else setFiles([]);
    setSnip(undefined);
    setLoading(true);

    try {
      const payload = {documentId:activeDoc.id, query:trimmed, history:selected ? [] : history, paperQuestionId:selected?.id, liveLesson:lessonActive.current,
        mode:chosenMode, marks:chosenMarks, currentPdfPage:snip?.page ?? activePdfPage, snipBbox:snip?.bbox};
      const form = new FormData();
      for (const [name,value] of Object.entries(payload)) {
        if (value !== undefined) form.append(name, typeof value === 'string' ? value : JSON.stringify(value));
      }
      for (const file of files) form.append('attachedFiles',file);
      const res = await fetch('/api/ai/ask', {
        signal: controller.signal, method:'POST',
        headers: files.length ? undefined : {'Content-Type':'application/json'},
        body: files.length ? form : JSON.stringify(payload),
      });
      const data = await res.json();
      if (controller.signal.aborted) return;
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

      const isConvResp = Boolean(data.isConversational);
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
        aiSource: isConvResp ? undefined : data.aiSource,
        modelUsed: data.modelUsed,
        aiNotice: data.aiNotice,
        webCitations: data.webCitations,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
      if (lessonActive.current) {
        if (voice.canGnani && assistantMsg.text.length <= 1200) void voice.playGnani(assistantMsg.id, assistantMsg.text, true);
        else void voice.play(assistantMsg.id, assistantMsg.text);
      } else if (tutor && autoplay.current) voice.play(assistantMsg.id, assistantMsg.text);

      // Automatically open the resolved textbook page and highlight the cited passage or figure
      const targetPage =
        (Number.isInteger(data.targetPdfPage) && data.targetPdfPage >= 1 ? data.targetPdfPage : undefined) ??
        data.citations?.[0]?.pdfPage ??
        data.figures?.[0]?.pdfPage;
      if (targetPage) {
        setActivePdfPage(targetPage);
        const primaryCitation =
          data.citations?.find((c: RagCitation) => c.pdfPage === targetPage) || data.citations?.[0];
        const primaryFigure = data.figures?.find((f: { pdfPage?: number }) => f.pdfPage === targetPage);
        if (primaryCitation) {
          setHighlightedPassageId(primaryCitation.passageId);
        }
        if (primaryFigure?.bbox) {
          setActiveHighlight({
            pdfPage: primaryFigure.pdfPage || targetPage,
            bbox: primaryFigure.bbox,
            label: primaryFigure.caption || 'Cited figure',
          });
        } else if (primaryCitation) {
          setActiveHighlight({
            pdfPage: primaryCitation.pdfPage,
            querySnippet: primaryCitation.excerpt || primaryCitation.heading,
            heading: primaryCitation.heading,
            label: 'Cited text',
          });
        } else {
          setActiveHighlight(null);
        }
      }
    } catch {
      if (controller.signal.aborted) return;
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
      if (!controller.signal.aborted) setLoading(false);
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
        showToast('Saved explanation to Saved Notes.');
      }
    } catch {
      showToast('Could not save explanation.');
    }
  };

  const handleCopy = (text: string) => {
    navigator.clipboard?.writeText(text);
    showToast('Copied answer to clipboard.');
  };

  const backPortalRoute =
    currentUser.role === 'teacher'
      ? '/teacher'
      : currentUser.role === 'admin'
        ? '/admin'
        : '/student';

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#F7F6F2] dark:bg-[#0D0E10] text-[#18181B] dark:text-[#F4F4F5]">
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
          } lg:flex min-h-0 min-w-0 flex-1 flex-col border-r border-[#E5E2DC] dark:border-[#26292E]`}
          data-testid="reader-pdf-pane"
        >
          <TextbookCanvas doc={activeDoc} page={activePdfPage} jump={jumpToPdfPage}
            highlight={activeHighlight} dismiss={()=>setActiveHighlight(null)}
            onSnip={rightPaneTab==='studypack' || loading ? undefined : capture}>
              {currentPageObj ? (
                <article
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
                                  onClick={() => {
                                    setRightPaneTab('chat');
                                    setMobilePane('ai');
                                    setQuestion(`Explain the diagram on PDF page ${currentPageObj.pdfPage}`);
                                  }}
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
                  PDF p.{activePdfPage} has no indexed text.
                </div>
              )}
          </TextbookCanvas>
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
            <nav className="flex flex-wrap items-center gap-1 text-xs font-semibold" aria-label="Learning tools">
              {(['chat','generator','studypack'] as const).map((tab,i) =>
                <button key={tab} type="button" disabled={batch?.running} aria-pressed={rightPaneTab === tab}
                  className="rounded-lg px-2 py-2 hover:bg-emerald-500/10 aria-pressed:bg-[#1B5E4B] aria-pressed:text-white"
                  onClick={() => {
                    if (tab === rightPaneTab) return;
                    if (lessonActive.current) endLesson();
                    voice.stop();
                    setQuestion(''); setFiles([]); setSnip(undefined); setRightPaneTab(tab);
                  }}>{['AI Tutor','Answer Generator','Study Pack'][i]}</button>)}
              {tutor && <span className="ml-auto text-[10px] opacity-70">{providerInfo.geminiOnline ? 'Gemini' : providerInfo.activeModel}</span>}
            </nav>
            {rightPaneTab === 'generator' && (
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
            )}
          </div>

          {rightPaneTab === 'studypack' ? (
            <ReaderStudyPack doc={activeDoc} page={activePdfPage} jump={jumpToPdfPage} />
          ) : (
          <>
          {/* Conversation Stream */}
          <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
            {messages.map((msg) => (
              <div key={msg.id} ref={msg === messages.at(-1) ? latest : null} className={msg.role === 'user' ? 'flex justify-end' : ''}>
                {msg.role === 'user' ? (
                  <div className="max-w-[85%] rounded-xl bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2.5 text-sm text-white dark:text-[#0D0E10]">
                    <p>{msg.text}</p>
                    {msg.attachments?.map((file,i) => <div key={i} className="mt-1 break-all text-xs opacity-90">📎 {file.name}</div>)}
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
                      onJumpToPage={(pdfPage,figure) => {
                        jumpToPdfPage(pdfPage);
                        if (figure?.documentId===activeDoc.id && figure.bbox)
                          setActiveHighlight({pdfPage,bbox:figure.bbox,label:'Cited figure'});
                      }}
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
                          Textbook sources · Select a passage to open its PDF page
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
                                {cit.printedLabel ? ` · Printed p.${cit.printedLabel}` : ''}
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
                        {tutor && <button
                          type="button"
                          onClick={() => voice.playing === msg.id ? voice.stop() : voice.play(msg.id, msg.text)}
                          disabled={!voice.supported}
                          className="inline-flex items-center gap-1 hover:text-[#18181B] dark:hover:text-[#F4F4F5]"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          {voice.playing === msg.id ? 'Stop' : 'Replay'}
                        </button>}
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

            {loading && !batch?.running && (
              <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-4 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                {answerMode === 'vtu_exam'
                  ? `Drafting complete ${examMarks}-mark VTU examination answer with diagrams & tables...`
                  : 'Retrieving page-exact chunks and verifying citations...'}
              </div>
            )}
          </div>

          {!tutor && questionCount > 0 && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-stone-400/25 px-4 py-2 text-xs">
              <span className="opacity-75">Full chat · {questionCount} {questionCount === 1 ? 'question' : 'questions'}</span>
              <button type="button" onClick={downloadConversation} disabled={loading || exporting}
                className="inline-flex items-center gap-2 rounded-lg bg-[#1B5E4B] px-3 py-2 font-semibold text-white hover:bg-[#14493A] disabled:opacity-50">
                <Download size={15} />{exporting ? 'Preparing PDF…' : 'Download full chat PDF'}
              </button>
            </div>
          )}
          {/* Prompt Composer + Voice Tutor + Diagram Upload */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              askQuestion(question);
            }}
            className="max-h-[50%] overflow-y-auto shrink-0 border-t border-[#E5E2DC] dark:border-[#26292E] p-3"
          >
            {tutor && <div className="mb-2 flex items-center gap-3 text-xs">
              {!voice.local && <TutorAvatar speaking={voice.speaking} listening={listening} />}
              <video
                ref={voice.video}
                playsInline
                aria-label="AI-generated tutor video"
                className={voice.local && voice.connected
                  ? 'w-2/5 max-w-60 max-h-[25vh] rounded-xl bg-black object-contain'
                  : 'hidden'}
              />
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                {voice.canDictate && (
                  <>
                    <button type="button" disabled={!lesson && (loading || listening || !!voice.playing || !!question.trim())}
                      className="rounded-md bg-[#1B5E4B] px-3 py-2 text-white disabled:opacity-50"
                      onClick={() => {
                        if (lesson) return endLesson();
                        voice.prepareLesson();
                        lessonActive.current = true;
                        setLesson(true);
                        listenForQuestion();
                      }}>
                      {lesson ? 'End lesson' : 'Start voice lesson'}
                    </button>
                    {lesson && voice.playing && (
                      <button type="button" onClick={listenForQuestion} className="font-semibold underline">Interrupt and speak</button>
                    )}
                    <span>{lesson ? 'Pause after your question. Say “end lesson” to finish.' : voice.canRecord ? 'Gnani processes your microphone audio and replies using credits.' : 'Uses browser dictation and speech.'}</span>
                  </>
                )}
                {voice.canUseLocal && !lesson && (
                  <button type="button" aria-pressed={voice.local} onClick={voice.toggleLocal}
                    className="rounded-md border border-current px-2 py-1 font-semibold text-[#1B5E4B] dark:text-[#65C49C]">
                    {voice.local ? 'Disconnect video' : 'Connect video tutor'}
                  </button>
                )}
                <span role="status" className="w-full font-medium">
                  {voice.transcribing ? 'Transcribing…' : listening ? 'Listening…' : voice.connecting ? 'Connecting to AIAvatar…'
                    : voice.speaking ? 'Speaking…' : voice.playing ? 'Starting audio…'
                    : voice.notice || (loading ? 'Preparing your answer…' : voice.connected
                      ? 'AI video connected · Kokoro English' : voice.local
                        ? 'Local video selected · Connects on playback' : 'Ask me about your textbook')}
                </span>
                {!lesson && (voice.supported ? (
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={readReplies} onChange={event => {
                      setReadReplies(event.target.checked);
                      if (!event.target.checked && voice.playing) voice.stop();
                    }} />
                    Read replies aloud
                  </label>
                ) : <span>Audio unavailable. Replies appear in the chat.</span>)}
                {!lesson && voice.canChooseVoice && !voice.local && (
                  <select aria-label="Tutor voice" className="max-w-full rounded border bg-white dark:bg-[#15171A] p-1"
                    value={voice.kokoro ? 'kokoro' : voice.selectedVoice}
                    onChange={event => voice.chooseVoice(event.target.value)}>
                    <option value="browser">Browser voice (fast)</option>
                    {voice.installedVoices.map(v => (
                      <option key={v.voiceURI} value={v.voiceURI}>{v.name} · {v.lang} · Local</option>
                    ))}
                    {voice.hasKokoro && <option value="kokoro">Kokoro English</option>}
                  </select>
                )}
                {voice.playing ? (
                  <button type="button" className="font-semibold underline" onClick={voice.stop}>Stop playback</button>
                ) : voice.supported && !listening && latestReply?.id.startsWith('ai-') && (
                  <button type="button" className="inline-flex items-center gap-1 font-semibold underline"
                    onClick={() => voice.play(latestReply.id, latestReply.text)}>
                    <Volume2 className="size-4" /> Play latest reply
                  </button>
                )}
                {voice.canGnani && !voice.playing && !listening && latestReply?.id.startsWith('ai-') && (
                  <div className="w-full">
                    <button type="button" className="font-semibold underline"
                      onClick={() => voice.playGnani(latestReply.id, latestReply.text)}>
                      Gnani voice preview
                    </button>
                    <span> · Sends up to 1,200 characters to Gnani. Uses credits.</span>
                  </div>
                )}
                {!voice.canDictate && <span>Use HTTPS and allow microphone access, or type your question.</span>}
              </div>
            </div>}
            {files.length > 0 && <div className="mb-2 flex flex-wrap gap-1">
              {files.map((file,i) => <div key={i} className="flex max-w-full items-center gap-2 rounded-lg border border-stone-400/40 p-2 text-xs">
                {file.type.startsWith('image/') ? <ImageChip file={file} /> : <b>{file.name.split('.').pop()?.toUpperCase()}</b>}
                <span className="truncate">{file===snip?.file ? 'Snipped Region · PDF p.'+snip.page : file.name}</span>
                <span className="whitespace-nowrap">{Math.ceil(file.size / 1024)} KB</span>
                <button type="button" disabled={batch?.running} aria-label={'Remove ' + file.name} onClick={() => {setSnip(undefined);setFiles(prev => prev.filter((_,j) => i !== j));}}><X size={15}/></button>
              </div>)}
              <small className="w-full">{pdf ? 'Single and bulk answers send each question’s page to AI. Other requests send the full PDF.' : 'Sent with this question to AI providers. Text previews cover up to 24,000 characters per file.'}</small>
            </div>}
            {pdf && <div className="mb-2 rounded-lg border border-stone-400/40 p-2 text-xs">
              {!index ? <span role="status">{paperError || 'Finding questions in your PDF…'}</span> : <>
                {index.processed < index.total && <p>Checked the first {index.processed} of {index.total} pages.</p>}
                {!!index.unreadable.length && <p>No readable text on pages {index.unreadable.join(', ')}. Try a clear screenshot.</p>}
                {!index.questions.length ? <p>No clear questions detected. Type the question and page below.</p> : <>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    {batch && <span role="status" className="flex-1">
                      <b>VTU · {batch.marks} marks · {batch.done}/{index.questions.length} responses</b>
                      <br/>{batch.running ? 'Working on question '+Math.min(batch.done+1,index.questions.length)+'…' : batch.notice}
                    </span>}
                    {batch?.running ?
                      <button type="button" className="rounded border px-3 py-2" onClick={()=>request.current?.abort()}>Pause</button>
                      : batch?.done !== index.questions.length &&
                      <button type="button" className="rounded bg-[#1B5E4B] px-3 py-2 font-semibold text-white" disabled={loading}
                        onClick={()=>answerPaper('',!!batch)}>
                        {batch ? batch.done ? 'Resume' : 'Start '+index.questions.length+' answers' : 'Answer all '+index.questions.length+' · VTU'}
                      </button>}
                  </div>
                  <button type="button" className="font-bold" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
                    {index.questions.length} questions detected · {expanded ? 'Hide' : 'Show questions'}
                  </button>
                  {expanded && <>
                    <input type="search" className="my-2 w-full rounded border border-stone-400/50 bg-transparent p-2" placeholder="Search by topic, Q1(a), module or page" aria-label="Search PDF questions"
                      value={filter} onChange={e=>setFilter(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/>
                    <div className="max-h-44 overflow-y-auto divide-y divide-stone-400/30">
                      {!matches?.length && <p>No matches. Try a different term or check the original paper.</p>}
                      {matches?.map(q=><button key={q.id} type="button" disabled={loading}
                        onClick={()=>askQuestion('',undefined,undefined,q)}
                        className="block w-full p-2 text-left hover:bg-sky-500/10 disabled:opacity-50">
                        <b className="block text-sky-700 dark:text-sky-300">Answer · p.{q.page} · {q.label}{q.marks ? ' · '+q.marks+' marks' : ''}</b>
                        {q.text}
                      </button>)}
                    </div>
                  </>}
                </>}
              </>}
            </div>}
            <div className="flex items-center gap-2">
              <input ref={fileInputRef} type="file" multiple className="hidden"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv,.json,.py,.c,.cpp,.java,.js,.ts"
                onChange={e => {
                  const batch = [...files,...Array.from(e.target.files || [])];
                  e.target.value = '';
                  if (batch.length > 3 || batch.some(f => !f.size || f.size > 15*1024*1024))
                    return showToast('Attach up to three nonempty files, 15 MB each.');
                  setFiles(batch);
                }} />
              <button
                type="button"
                disabled={!!snip || batch?.running} onClick={() => fileInputRef.current?.click()}
                title="Attach files (up to 3, 15 MB each)"
                className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] p-2.5 text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5] transition-colors"
              >
                <ImageIcon className="h-4 w-4" />
              </button>
              {tutor && <button
                type="button"
                onClick={() => lesson ? (listening ? endLesson() : listenForQuestion()) : voice.toggleMic()}
                disabled={!voice.canDictate || loading}
                aria-label={listening ? 'Stop voice input' : voice.canRecord ? 'Dictate question with Gnani' : 'Dictate question'}
                title={listening ? 'Stop voice input' : voice.canRecord ? 'Dictate with Gnani (uses credits), then press Send' : 'Dictate question'}
                className={`rounded-lg border p-2.5 transition-colors ${
                  listening
                    ? 'border-[#B91C1C] bg-[#B91C1C]/10 text-[#B91C1C]'
                    : 'border-[#E5E2DC] dark:border-[#26292E] text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5]'
                }`}
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>}
              <input
                type="text"
                ref={composer}
                value={question}
                style={{ minWidth: 0 }}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={snip ? 'Ask about this snip...' :
                  answerMode === 'vtu_exam'
                    ? `Paste VTU exam question (${examMarks} Marks) e.g. "Explain twisted-pair cable"`
                    : 'Ask a question or follow up…'
                }
                aria-label="Ask CampusConnect AI about this textbook"
                className="flex-1 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-sm text-[#18181B] dark:text-[#F4F4F5] focus:border-[#1B5E4B] focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading || (!question.trim() && !files.length)}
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
