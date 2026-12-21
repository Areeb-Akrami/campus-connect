import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileCheck2,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  MessageSquareText,
  Plus,
  RefreshCw,
  Replace,
  Send,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import { useCampus } from '../../context/CampusContext';
import type {
  SubjectChatAnswerPayload,
  SubjectChatCitation,
  SubjectChatMessage,
  SubjectChatbotAnswerMode,
  SubjectExtractedDiagram,
  SubjectResourceInventory,
  SubjectResourceSummaryItem,
} from '../../types/campus';
import type { PdfViewerDocumentTarget } from './PdfCanvasViewerModal';
import { sanitizePdfFilename } from '../../lib/pdfDownloadHelper';
import { formatFileSize } from '../../lib/pdfValidation';
import {
  pollStudentTextbookUntilComplete,
  retryStudentTextbookProcessing,
  safeParseApiJson,
  type TextbookPipelineProgress,
  uploadStudentTextbookChunked,
} from '../../lib/subjectTextbookUploadClient';

interface SubjectAiChatbotPanelProps {
  subjectCode: string;
  subjectName: string;
  onOpenPdf: (target: PdfViewerDocumentTarget) => void;
  onToast: (message: string) => void;
}

const ANSWER_MODES: Array<{
  id: SubjectChatbotAnswerMode;
  label: string;
  shortDesc: string;
}> = [
  {
    id: 'combined',
    label: 'Auto VTU Answer',
    shortDesc: 'Follows Scheme of Evaluation if matched; switches to Textbook VTU format otherwise',
  },
  {
    id: 'scheme_only',
    label: 'Scheme of Evaluation Only',
    shortDesc: 'Official VTU marking points, marks split & original scheme diagram',
  },
  {
    id: 'textbook_only',
    label: 'Textbook Answer',
    shortDesc: 'Structured VTU exam explanation strictly from official & personal textbooks',
  },
  {
    id: 'notes_only',
    label: 'Lecturer Notes',
    shortDesc: 'Classroom slides & faculty handouts only',
  },
  {
    id: 'quick_revision',
    label: 'Quick Revision',
    shortDesc: 'Concise high-yield revision points',
  },
  {
    id: 'detailed_learning',
    label: 'Detailed Learning',
    shortDesc: 'Full 8–10 mark conceptual expansion',
  },
];

const MARKS_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: null, label: 'Auto Marks' },
  { value: 2, label: '2 Marks' },
  { value: 5, label: '5 Marks' },
  { value: 6, label: '6 Marks' },
  { value: 8, label: '8 Marks' },
  { value: 10, label: '10 Marks' },
];

function appendViewerQuery(pdfUrl: string, userId?: string): string {
  if (!userId || !pdfUrl) return pdfUrl;
  if (!pdfUrl.includes('/api/exam-intelligence/subject/')) return pdfUrl;
  const separator = pdfUrl.includes('?') ? '&' : '?';
  return `${pdfUrl}${separator}userId=${encodeURIComponent(userId)}`;
}

export const SubjectAiChatbotPanel: React.FC<SubjectAiChatbotPanelProps> = ({
  subjectCode,
  subjectName,
  onOpenPdf,
  onToast,
}) => {
  const { currentUser } = useCampus();
  const normalizedCode = subjectCode.trim().toUpperCase();

  // Strictly isolated per-subject chat threads (zero cross-subject leakage)
  const [threadsBySubject, setThreadsBySubject] = useState<Record<string, SubjectChatMessage[]>>({});
  const [inventory, setInventory] = useState<SubjectResourceInventory | null>(null);
  const [loadingInventory, setLoadingInventory] = useState(true);
  const [inventoryError, setInventoryError] = useState<string | null>(null);
  const [resourcesExpanded, setResourcesExpanded] = useState(false);
  const [removed,setRemoved] = useState<Record<string,string[]>>({});
  const excluded = removed[normalizedCode] || [];
  const sources = inventory ? [
    ...inventory.schemes.map(s=>({...s,title:'Scheme · '+s.examSession+' · '+s.indexedQuestions+' indexed questions'})),
    ...inventory.textbooks,...inventory.lectureNotes
  ] : [];
  function toggleSource(id:string) {
    if (preferredTextbookId===id) setPreferredTextbookId('');
    setRemoved(prev=>({...prev,[normalizedCode]:excluded.includes(id) ? excluded.filter(x=>x!==id) : [...excluded,id]}));
  }

  const [mode, setMode] = useState<SubjectChatbotAnswerMode>('combined');
  const [requestedMarks, setRequestedMarks] = useState<number | null>(null);
  const [preferredTextbookId, setPreferredTextbookId] = useState<string>('');
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [attachedScreenshotBase64, setAttachedScreenshotBase64] = useState<string | null>(null);
  const [attachedScreenshotPreview, setAttachedScreenshotPreview] = useState<string | null>(null);
  const screenshotInputRef = useRef<HTMLInputElement>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [zoomedDiagram, setZoomedDiagram] = useState<SubjectExtractedDiagram | null>(null);

  // Student Personal Textbook Upload / Replace Modal State
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [replaceTarget, setReplaceTarget] = useState<SubjectResourceSummaryItem | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadAuthor, setUploadAuthor] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadPipeline, setUploadPipeline] = useState<TextbookPipelineProgress | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const messages = threadsBySubject[normalizedCode] || [];
  const [exporting,setExporting] = useState(false);
  async function downloadChat(rows:SubjectChatMessage[],format:string) {
    setExporting(true);
    try {
      const data = rows.map(m=>{
        const a=m.answer;
        const text = a ? [a.answerFormatLabel,a.statusNotice,
          a.composedAnswer || a.sections.map(s=>[
            '## '+s.heading,s.sourceTag,
            ...s.bullets.flatMap(b=>['- '+(b.lead ? '**'+b.lead+'** — ' : '')+b.text,b.expansion]),
            ...(s.comparisonRows||[]).map(r=>[r.aspect,r.left,r.right].join(' | '))
          ].filter(Boolean).join('\n')).join('\n\n'),
          a.diagramFallbackNotice,
          ...a.citations.map(c=>'[S'+c.index+'] '+c.title+' — '+c.subtitle)
        ].filter(Boolean).join('\n\n') : m.text;
        return {id:m.id,role:m.role,text,createdAt:m.createdAt,chatDiagrams:a?.diagrams};
      });
      let blob:Blob;
      if (format==='pdf') {
        const {createAnswerPdf}=await import('../../lib/answerPdf');
        const result=await createAnswerPdf({id:'subject:'+normalizedCode,subjectCode:normalizedCode,
          title:inventory?.subjectName || subjectName || normalizedCode},data);
        blob=new Blob([new Uint8Array(result.bytes)],{type:'application/pdf'});
        if(result.missingFigures) onToast('Some diagrams could not be included. Check the page references.');
      } else {
        const text=data.map(m=>(m.role==='user'?'# Question':'# Answer')+'\n\n'+m.text).join('\n\n');
        blob=new Blob([format==='txt'?text.replace(/^#+ /gm,'').replaceAll('**',''):text],{type:'text/plain;charset=utf-8'});
      }
      const link=document.createElement('a');
      link.href=URL.createObjectURL(blob);
      link.download=normalizedCode+'-Super-Intelligence-'+Date.now()+'.'+format;
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    } catch { onToast('Could not export this chat. Try a text download.'); }
    finally { setExporting(false); }
  }
  function downloads(rows:SubjectChatMessage[],label:string) {
    return <select aria-label={label} value="" disabled={exporting || sending} className="max-w-full rounded border border-stone-400/40 bg-transparent p-1.5 text-xs"
      onChange={e=>void downloadChat(rows,e.target.value)}>
      <option value="" disabled>{exporting?'Preparing…':label}</option>
      <option value="pdf">PDF with diagrams</option><option value="txt">Plain text</option><option value="md">Markdown</option>
    </select>;
  }

  const loadInventory = useCallback(
    async (code: string, options?: { silent?: boolean }) => {
      if (!options?.silent) {
        setLoadingInventory(true);
        setInventoryError(null);
      }
      try {
        const qs = currentUser?.id
          ? `?userId=${encodeURIComponent(currentUser.id)}`
          : '';
        const res = await fetch(
          `/api/exam-intelligence/subject/${encodeURIComponent(code)}/resources${qs}`
        );
        const parsed = await safeParseApiJson<{ inventory?: SubjectResourceInventory }>(
          res,
          `${code} resource loading`
        );
        if (!parsed.ok || !parsed.data?.inventory) {
          throw new Error(parsed.errorMessage || `Unable to load resources for ${code}.`);
        }
        const nextInv = parsed.data.inventory;
        setInventory(nextInv);
        setPreferredTextbookId((prev) =>
          prev &&
          nextInv.textbooks.some((t) => t.id === prev && t.processingStatus === 'ready')
            ? prev
            : ''
        );
      } catch (err) {
        if (!options?.silent) {
          setInventoryError(
            err instanceof Error ? err.message : `Failed to load resources for ${code}.`
          );
          setInventory(null);
        }
      } finally {
        if (!options?.silent) {
          setLoadingInventory(false);
        }
      }
    },
    [currentUser?.id]
  );

  useEffect(() => {
    setResourcesExpanded(false);
    setZoomedDiagram(null);
    setPreferredTextbookId('');
    setUploadModalOpen(false);
    setReplaceTarget(null);
    setUploadPipeline(null);
    setUploadError(null);
    void loadInventory(normalizedCode);
  }, [normalizedCode, loadInventory]);

  // Keep inventory live whenever any personal textbook is still extracting/indexing in background
  const hasProcessingTextbooks = Boolean(
    inventory?.studentTextbooks.some(
      (tb) =>
        tb.processingStatus === 'uploading' ||
        tb.processingStatus === 'uploaded' ||
        tb.processingStatus === 'extracting' ||
        tb.processingStatus === 'indexing'
    )
  );

  useEffect(() => {
    if (!hasProcessingTextbooks || uploading) return;
    const timer = window.setInterval(() => {
      void loadInventory(normalizedCode, { silent: true });
    }, 1500);
    return () => window.clearInterval(timer);
  }, [hasProcessingTextbooks, uploading, normalizedCode, loadInventory]);

  useEffect(() => {
    if (messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [messages.length, sending]);

  const openAddTextbookModal = (existingToReplace: SubjectResourceSummaryItem | null = null) => {
    setReplaceTarget(existingToReplace);
    setUploadTitle(existingToReplace ? existingToReplace.title : '');
    setUploadAuthor(existingToReplace ? existingToReplace.author : '');
    setUploadFile(null);
    setUploadPipeline(null);
    setUploadError(null);
    setUploadModalOpen(true);
  };

  const handleStudentTextbookSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser?.id) {
      setUploadError('Sign in to upload a personal textbook.');
      return;
    }
    if (!uploadFile) {
      setUploadError('Select a PDF (.pdf) textbook file first.');
      return;
    }
    if (!uploadFile.name.toLowerCase().endsWith('.pdf')) {
      setUploadError('Only valid PDF (.pdf) textbook files are supported.');
      return;
    }

    setUploading(true);
    setUploadError(null);
    setUploadPipeline({
      status: 'uploading',
      progress: 0,
      stageLabel: 'Preparing chunked PDF upload…',
    });

    try {
      const outcome = await uploadStudentTextbookChunked({
        subjectCode: normalizedCode,
        actorId: currentUser.id,
        file: uploadFile,
        title: uploadTitle.trim() || undefined,
        author: uploadAuthor.trim() || undefined,
        replaceResourceId: replaceTarget?.id,
        onProgress: (update) => {
          setUploadPipeline(update);
        },
        onInventoryUpdate: (nextInv) => {
          setInventory(nextInv);
        },
      });

      if (outcome.inventory) {
        setInventory(outcome.inventory);
      } else {
        await loadInventory(normalizedCode, { silent: true });
      }

      if (outcome.resource.processingStatus === 'failed') {
        setUploadError(
          outcome.resource.processingError ||
            'PDF saved safely, but text/diagram indexing failed. Use Retry Processing in Subject Resources without re-uploading.'
        );
        setResourcesExpanded(true);
        return;
      }

      if (outcome.resource.id && outcome.resource.processingStatus === 'ready') {
        setPreferredTextbookId(outcome.resource.id);
      }
      setUploadModalOpen(false);
      setReplaceTarget(null);
      setUploadFile(null);
      setUploadPipeline(null);
      setResourcesExpanded(true);
      onToast(
        replaceTarget
          ? `Replaced personal textbook "${outcome.resource.title}" for ${normalizedCode} (${outcome.resource.pageCount} pages indexed).`
          : `Indexed personal textbook "${outcome.resource.title}" for ${normalizedCode} (${outcome.resource.pageCount} pages, ${outcome.resource.diagramsCount} original figures).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Textbook upload failed.';
      setUploadError(msg);
      setUploadPipeline((prev) =>
        prev
          ? { ...prev, status: 'failed', errorMessage: msg }
          : { status: 'failed', progress: 0, stageLabel: 'Upload failed', errorMessage: msg }
      );
    } finally {
      setUploading(false);
    }
  };

  const handleRetryStudentTextbook = async (tb: SubjectResourceSummaryItem) => {
    if (!currentUser?.id || !tb.canManage) return;
    setRetryingId(tb.id);
    try {
      const started = await retryStudentTextbookProcessing({
        subjectCode: normalizedCode,
        resourceId: tb.id,
        actorId: currentUser.id,
      });
      if (started.inventory) {
        setInventory(started.inventory);
      }
      onToast(`Restarted indexing for "${tb.title}" using the saved PDF.`);

      const finished = await pollStudentTextbookUntilComplete({
        subjectCode: normalizedCode,
        resourceId: tb.id,
        userId: currentUser.id,
        onInventoryUpdate: (nextInv) => setInventory(nextInv),
      });
      if (finished.inventory) {
        setInventory(finished.inventory);
      }
      if (finished.resource.processingStatus === 'ready') {
        onToast(
          `Personal textbook "${finished.resource.title}" is now Ready (${finished.resource.pageCount} pages indexed).`
        );
      } else if (finished.resource.processingStatus === 'failed') {
        onToast(
          finished.resource.processingError ||
            `Indexing failed again for "${finished.resource.title}".`
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to retry textbook processing.');
    } finally {
      setRetryingId(null);
    }
  };

  const handleDeleteStudentTextbook = async (tb: SubjectResourceSummaryItem) => {
    if (!currentUser?.id || !tb.canManage) return;
    setDeletingId(tb.id);
    try {
      const res = await fetch(
        `/api/exam-intelligence/subject/${encodeURIComponent(normalizedCode)}/student-textbooks/${encodeURIComponent(tb.id)}?actorId=${encodeURIComponent(currentUser.id)}`,
        { method: 'DELETE' }
      );
      const parsed = await safeParseApiJson<{
        deletedTitle?: string;
        inventory?: SubjectResourceInventory;
      }>(res, 'personal textbook removal');
      if (!parsed.ok || !parsed.data?.inventory) {
        throw new Error(parsed.errorMessage || 'Could not remove personal textbook.');
      }
      setInventory(parsed.data.inventory);
      if (preferredTextbookId === tb.id) {
        setPreferredTextbookId('');
      }
      onToast(`Removed personal textbook "${parsed.data.deletedTitle || tb.title}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove personal textbook.');
    } finally {
      setDeletingId(null);
    }
  };

  const sendQuestion = useCallback(
    async (
      rawPrompt: string,
      overrideMode?: SubjectChatbotAnswerMode,
      overrideMarks?: number | null
    ) => {
      const trimmed = rawPrompt.trim();
      if (!trimmed || sending) return;

      const activeMode = overrideMode || mode;
      const activeMarks = overrideMarks !== undefined ? overrideMarks : requestedMarks;
      const targetSubject = normalizedCode;

      const userMsg: SubjectChatMessage = {
        id: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        text: trimmed,
        mode: activeMode,
        requestedMarks: activeMarks,
        createdAt: new Date().toISOString(),
      };

      setThreadsBySubject((prev) => ({
        ...prev,
        [targetSubject]: [...(prev[targetSubject] || []), userMsg],
      }));
      setInputText('');
      setSending(true);

      try {
        const res = await fetch(
          `/api/exam-intelligence/subject/${encodeURIComponent(targetSubject)}/chat`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              query: trimmed,
              mode: activeMode,
              requestedMarks: activeMarks,
              userId: currentUser?.id,
              preferredTextbookId: preferredTextbookId || null,
              excludedSourceIds:excluded,
              userScreenshotBase64: attachedScreenshotBase64 || undefined,
            }),
          }
        );
        setAttachedScreenshotBase64(null);
        setAttachedScreenshotPreview(null);
        const parsed = await safeParseApiJson<{ answer?: SubjectChatAnswerPayload }>(
          res,
          `${targetSubject} chatbot answer`
        );
        if (!parsed.ok || !parsed.data?.answer) {
          throw new Error(parsed.errorMessage || 'Could not generate answer.');
        }

        const answer = parsed.data.answer;
        const assistantMsg: SubjectChatMessage = {
          id: `ast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          text: answer.plainTextSummary,
          mode: answer.mode,
          requestedMarks: answer.targetMarks,
          answer,
          aiSource: answer.aiSource,
          modelUsed: answer.modelUsed,
          createdAt: answer.createdAt,
        };

        setThreadsBySubject((prev) => ({
          ...prev,
          [targetSubject]: [...(prev[targetSubject] || []), assistantMsg],
        }));
      } catch (err) {
        const errMsg =
          err instanceof Error ? err.message : 'Unable to reach Subject AI Chatbot backend.';
        const fallbackMsg: SubjectChatMessage = {
          id: `err-${Date.now()}`,
          role: 'assistant',
          text: errMsg,
          createdAt: new Date().toISOString(),
        };
        setThreadsBySubject((prev) => ({
          ...prev,
          [targetSubject]: [...(prev[targetSubject] || []), fallbackMsg],
        }));
        onToast(errMsg);
      } finally {
        setSending(false);
      }
    },
    [currentUser?.id, mode, normalizedCode, onToast, preferredTextbookId, requestedMarks, sending, removed, attachedScreenshotBase64]
  );

  const handleCopyAnswer = async (msgId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(msgId);
      onToast('Copied VTU exam answer to clipboard.');
      setTimeout(() => setCopiedId((prev) => (prev === msgId ? null : prev)), 2000);
    } catch {
      onToast('Clipboard access blocked in preview.');
    }
  };

  const handleOpenCitationPdf = (cit: SubjectChatCitation) => {
    if (!cit.pdfUrl) {
      onToast(`No PDF viewer available for ${cit.title}.`);
      return;
    }
    onOpenPdf({
      title: cit.title,
      subtitle: cit.subtitle,
      sourceLabel: cit.sourceLabel,
      pdfUrl: appendViewerQuery(cit.pdfUrl, currentUser?.id),
      downloadFileName: sanitizePdfFilename(cit.downloadFileName || `${normalizedCode}_source.pdf`),
      initialPage: cit.pdfPage || 1,
    });
  };

  const handleOpenDiagramSourcePdf = (diagram: SubjectExtractedDiagram) => {
    if (!diagram.sourcePdfUrl) {
      onToast('This diagram comes from a PowerPoint slide deck without a PDF copy.');
      return;
    }
    onOpenPdf({
      title: diagram.sourceTitle,
      subtitle: `${diagram.caption}${diagram.sourceSession ? ` · ${diagram.sourceSession}` : ''} · PDF Page ${diagram.pdfPage}`,
      sourceLabel: diagram.sourceLabel,
      pdfUrl: appendViewerQuery(diagram.sourcePdfUrl, currentUser?.id),
      downloadFileName: sanitizePdfFilename(
        diagram.downloadFileName || `${normalizedCode}_diagram_source.pdf`
      ),
      initialPage: diagram.pdfPage || 1,
    });
  };

  const handleRegenerateLast = (assistantIdx: number, answerMsg?: SubjectChatMessage) => {
    const targetMode = answerMsg?.mode || mode;
    const targetMarks =
      answerMsg?.requestedMarks !== undefined ? answerMsg.requestedMarks : requestedMarks;
    for (let i = assistantIdx - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'user') {
        void sendQuestion(messages[i].text, targetMode, targetMarks);
        return;
      }
    }
  };

  const renderInlineWithCitations = (text: string, citations: SubjectChatCitation[]) => {
    const parts = text.split(/(\*\*[^*]+\*\*|\[(?:S?\d+(?:\s*,\s*S?\d+)*)\]|\[general\])/gi);
    return parts.map((part, idx) => {
      if (!part) return null;
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong key={idx} className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (/^\[general\]$/i.test(part)) {
        return (
          <span
            key={idx}
            className="mx-0.5 inline-flex items-center rounded border border-[#E5E2DC] dark:border-[#26292E] bg-[#EFECE5] dark:bg-[#1D2025] px-1 py-0.2 font-mono text-[10px] text-[#57534E] dark:text-[#A1A1AA]"
          >
            general
          </span>
        );
      }
      if (/^\[S?\d+(?:\s*,\s*S?\d+)*\]$/i.test(part)) {
        const nums = Array.from(part.matchAll(/S?(\d+)/gi)).map((m) => Number(m[1]));
        return (
          <span key={idx} className="inline-flex items-center gap-0.5 align-baseline">
            {nums.map((citNum, ci) => {
              const cit = citations.find((c) => c.index === citNum);
              return (
                <button
                  key={`${citNum}-${ci}`}
                  type="button"
                  disabled={!cit}
                  onClick={() => cit && handleOpenCitationPdf(cit)}
                  title={
                    cit ? `${cit.sourceLabel} · ${cit.title} (p.${cit.pdfPage || 1})` : `Reference S${citNum}`
                  }
                  className="mx-0.5 inline-flex items-center rounded bg-[#1B5E4B]/10 dark:bg-[#34A07D]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:bg-[#1B5E4B]/20 dark:hover:bg-[#34A07D]/25 disabled:opacity-60"
                >
                  [S{citNum}]
                </button>
              );
            })}
          </span>
        );
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  const splitComposedForDiagram = (
    markdown: string
  ): { beforeDiagram: string; afterDiagram: string } => {
    const lines = markdown.split(/\r?\n/);
    // Place inline diagram right after the diagram-reference line or description intro before numbered phases
    let splitIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (
        /^(?:As shown|As illustrated|Referring to|Figure|Diagram|\d+\.)/i.test(lines[i].trim()) &&
        i > 0
      ) {
        if (/^\d+\.\s+/.test(lines[i].trim())) {
          splitIdx = i;
          break;
        }
        if (/^(?:As shown|As illustrated|Referring to)/i.test(lines[i].trim())) {
          splitIdx = i + 1;
          break;
        }
      }
    }
    if (splitIdx <= 0 || splitIdx >= lines.length) {
      const firstBlank = lines.findIndex((l, i) => i > 0 && !l.trim());
      if (firstBlank > 0 && firstBlank < lines.length - 2) {
        return {
          beforeDiagram: lines.slice(0, firstBlank).join('\n'),
          afterDiagram: lines.slice(firstBlank + 1).join('\n'),
        };
      }
      return { beforeDiagram: markdown, afterDiagram: '' };
    }
    return {
      beforeDiagram: lines.slice(0, splitIdx).join('\n').trim(),
      afterDiagram: lines.slice(splitIdx).join('\n').trim(),
    };
  };

  const renderComposedMarkdown = (markdown: string, citations: SubjectChatCitation[]) => {
    const lines = markdown.split(/\r?\n/);
    return (
      <div className="space-y-2.5 text-xs sm:text-[13px] leading-relaxed text-[#18181B] dark:text-[#E4E4E7]">
        {lines.map((rawLine, li) => {
          const line = rawLine.trim();
          if (!line) return null;
          const hMatch = line.match(/^#{2,4}\s+(.+)$/);
          if (hMatch) {
            return (
              <h4
                key={li}
                className="font-editorial text-sm sm:text-base font-medium text-[#18181B] dark:text-[#F4F4F5] pt-2 border-b border-[#E5E2DC] dark:border-[#26292E] pb-1"
              >
                {renderInlineWithCitations(hMatch[1], citations)}
              </h4>
            );
          }
          const numMatch = line.match(/^(\d+)\.\s+(.+)$/);
          if (numMatch) {
            return (
              <div key={li} className="flex items-start gap-2 pl-1">
                <span className="font-mono text-[11px] font-semibold text-[#1B5E4B] dark:text-[#34A07D] mt-0.5 shrink-0">
                  {numMatch[1]}.
                </span>
                <span>{renderInlineWithCitations(numMatch[2], citations)}</span>
              </div>
            );
          }
          const bulMatch = line.match(/^[-*•]\s+(.+)$/);
          if (bulMatch) {
            return (
              <div key={li} className="flex items-start gap-2 pl-1">
                <span
                  aria-hidden="true"
                  className="mt-2 h-1.5 w-1.5 rounded-full bg-[#1B5E4B] dark:bg-[#34A07D] shrink-0"
                />
                <span>{renderInlineWithCitations(bulMatch[1], citations)}</span>
              </div>
            );
          }
          return <p key={li}>{renderInlineWithCitations(line, citations)}</p>;
        })}
      </div>
    );
  };

  const renderDiagramFigureCard = (diag: SubjectExtractedDiagram) => (
    <figure
      key={diag.id}
      data-testid="chatbot-diagram-card"
      className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] overflow-hidden flex flex-col"
    >
      {diag.displayRole && (
        <div
          className={`px-3 py-1.5 text-[11px] font-semibold border-b border-[#E5E2DC] dark:border-[#26292E] flex items-center justify-between gap-2 ${
            diag.conflictsWithPrimary
              ? 'bg-[#FEF3C7]/60 dark:bg-[#451A03]/30 text-[#92400E] dark:text-[#FBBF24]'
              : 'bg-[#F7F6F2] dark:bg-[#0D0E10] text-[#1B5E4B] dark:text-[#34A07D]'
          }`}
        >
          <span>{diag.displayRole}</span>
          <span className="font-mono text-[10px] opacity-80">{diag.sourceLabel}</span>
        </div>
      )}
      <div className="bg-white p-3 flex items-center justify-center border-b border-[#E5E2DC] dark:border-[#26292E]">
        <img
          src={diag.imageUrl}
          alt={`${diag.caption} — extracted from ${diag.sourceTitle}, Page ${diag.pdfPage}`}
          className="max-h-72 w-auto max-w-full object-contain cursor-zoom-in"
          onClick={() => setZoomedDiagram(diag)}
        />
      </div>
      <figcaption className="p-3.5 space-y-2 text-xs flex-1 flex flex-col justify-between">
        <div className="space-y-0.5">
          <p className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">{diag.caption}</p>
          <p className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            {diag.sourceLabel} · {diag.sourceTitle}
            {diag.sourceSession ? ` (${diag.sourceSession})` : ''}
            {' · '}
            {diag.slideNumber ? `Slide ${diag.slideNumber}` : `PDF Page ${diag.pdfPage}`}
            {diag.printedPage ? ` (Printed p.${diag.printedPage})` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => setZoomedDiagram(diag)}
            className="inline-flex items-center gap-1 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1 text-[11px] font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
          >
            <ZoomIn className="h-3 w-3" />
            Zoom Diagram
          </button>
          <a download={'diagram-p'+diag.pdfPage+'.'+diag.imageUrl.split('.').pop()} href={diag.imageUrl} className="text-xs underline">Download diagram</a>
          {diag.sourcePdfUrl && (
            <button
              type="button"
              onClick={() => handleOpenDiagramSourcePdf(diag)}
              data-testid="open-diagram-source-pdf-btn"
              className="inline-flex items-center gap-1 rounded-md bg-[#1B5E4B] dark:bg-[#34A07D] px-2.5 py-1 text-[11px] font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B]"
            >
              <ExternalLink className="h-3 w-3" />
              Open Source PDF (Page {diag.pdfPage})
            </button>
          )}
        </div>
      </figcaption>
    </figure>
  );

  const renderCitationsGrid = (citations: SubjectChatCitation[], itemBgClass: string) => (
    <div className="grid gap-2 sm:grid-cols-2">
      {citations.map((cit) => (
        <div key={cit.id} className="flex min-w-0 flex-col gap-1">
        <button
          key={cit.id}
          type="button"
          onClick={() => handleOpenCitationPdf(cit)}
          disabled={!cit.pdfUrl}
          className={`rounded-lg border border-[#E5E2DC] dark:border-[#26292E] ${itemBgClass} p-3 text-left text-xs hover:border-[#1B5E4B] dark:hover:border-[#34A07D] transition-colors disabled:opacity-75 disabled:cursor-default space-y-1`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
              [S{cit.index}] · {cit.sourceLabel}
            </span>
            {cit.pdfUrl && (
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#1B5E4B] dark:text-[#34A07D]">
                Open p.{cit.pdfPage || 1}
                <ExternalLink className="h-3 w-3" />
              </span>
            )}
          </div>
          <p className="font-medium text-[#18181B] dark:text-[#F4F4F5] truncate">{cit.title}</p>
          <p className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] truncate">
            {cit.subtitle}
          </p>
        </button>
        <div className="flex flex-wrap gap-3 px-2 text-xs underline">
          {cit.pdfUrl && <a href={appendViewerQuery(cit.pdfUrl,currentUser?.id)} download={cit.downloadFileName || 'source.pdf'}>Download source PDF</a>}
          {sources.filter(s=>s.pdfUrl && s.pdfUrl===cit.pdfUrl).map(s=><button key={s.id} type="button" onClick={()=>toggleSource(s.id)}>
            {excluded.includes(s.id)?'Restore source':'Exclude from next answers'}
          </button>)}
        </div>
        </div>
      ))}
    </div>
  );

  const activeModeObj = ANSWER_MODES.find((m) => m.id === mode) || ANSWER_MODES[0];

  return (
    <div
      data-testid="subject-ai-chatbot-panel"
      data-subject-code={normalizedCode}
      className="space-y-5"
    >
      {/* Active Subject Resource Context & Personal Textbook Actions */}
      <section className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
              <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                {normalizedCode}
              </span>
              <span aria-hidden="true">·</span>
              <span>Active Subject Context</span>
              {inventory?.semester && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">Sem {inventory.semester}</span>
                </>
              )}
              {inventory?.primaryScheme && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{inventory.primaryScheme}</span>
                </>
              )}
            </div>
            <h2 className="mt-1 font-editorial text-2xl font-medium">
              Subject AI Chatbot — {inventory?.subjectName || subjectName}
            </h2>
            <p className="mt-0.5 text-xs text-[#57534E] dark:text-[#A1A1AA]">
              Follows the official VTU Scheme of Evaluation when matched, or switches cleanly to Textbook-Based VTU format — with exact original extracted diagrams.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="add-student-textbook-btn"
              onClick={() => openAddTextbookModal(null)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Textbook</span>
            </button>
            <button
              type="button"
              data-testid="toggle-subject-resources-btn"
              onClick={() => setResourcesExpanded((v) => !v)}
              aria-expanded={resourcesExpanded}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
            >
              <Layers className="h-3.5 w-3.5 text-[#1B5E4B] dark:text-[#34A07D]" />
              <span>{resourcesExpanded ? 'Hide Resources' : 'Subject Resources'}{excluded.length ? ' · '+excluded.length+' excluded':''}</span>
              {resourcesExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
            {messages.some(m=>m.answer) && downloads(messages,'Download full chat')}
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setThreadsBySubject((prev) => ({ ...prev, [normalizedCode]: [] }));
                  onToast(`Cleared ${normalizedCode} conversation.`);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-medium text-[#57534E] dark:text-[#A1A1AA] hover:text-[#B91C1C]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Automatically Detected Resource Strip */}
        {loadingInventory ? (
          <div className="flex items-center gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1B5E4B] dark:text-[#34A07D]" />
            <span>Detecting Schemes of Evaluation, Textbooks, Lecturer Notes &amp; Original Diagrams for {normalizedCode}…</span>
          </div>
        ) : inventoryError ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] dark:bg-[#2A1517] px-3.5 py-2.5 text-xs text-[#991B1B] dark:text-[#FCA5A5]">
            <span>{inventoryError}</span>
            <button
              type="button"
              onClick={() => void loadInventory(normalizedCode)}
              className="underline font-semibold"
            >
              Retry
            </button>
          </div>
        ) : inventory ? (
          <div
            data-testid="chatbot-resource-counts"
            className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 pt-1"
          >
            {[
              {
                label: 'VTU Schemes',
                value: inventory.counts.schemes,
                sub: `${inventory.counts.schemeEntriesIndexed} Qs indexed`,
              },
              {
                label: 'Official Textbooks',
                value: inventory.counts.officialTextbooks,
                sub: inventory.counts.officialTextbooks > 0 ? 'Faculty / Admin' : 'None uploaded yet',
              },
              {
                label: 'My Textbooks',
                value: inventory.counts.studentTextbooks,
                sub:
                  inventory.counts.studentTextbooks > 0
                    ? 'Private to your account'
                    : 'Use + Add Textbook',
              },
              {
                label: 'Lecturer Notes',
                value: inventory.counts.lectureNotes,
                sub: inventory.counts.lectureNotes > 0 ? 'PDF / PPTX indexed' : 'None uploaded yet',
              },
              {
                label: 'Original Diagrams',
                value: inventory.counts.originalDiagrams,
                sub: 'Exact source extracts',
              },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2"
              >
                <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">{item.label}</p>
                <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#18181B] dark:text-[#F4F4F5]">
                  {item.value}
                </p>
                <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA] truncate">
                  {item.sub}
                </p>
              </div>
            ))}
          </div>
        ) : null}

        {/* Expandable 4-Category Resource Library */}
        {resourcesExpanded && inventory && (
          <div
            data-testid="chatbot-resource-library"
            className="grid gap-4 border-t border-[#E5E2DC] dark:border-[#26292E] pt-4 lg:grid-cols-2 text-xs"
          >
            {/* Category A: Official VTU Schemes of Evaluation */}
            <div className="space-y-2 lg:col-span-2">
              <strong>Sources for this chat</strong>
              <p>Uncheck a source to leave it out of future answers. Regenerate to update an earlier answer. Files stay in your library.</p>
              {sources.map(s=><div key={s.id} className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2"><input type="checkbox" checked={!excluded.includes(s.id)} onChange={()=>toggleSource(s.id)}/>{s.title}</label>
                {s.pdfUrl && <a className="shrink-0 underline" href={appendViewerQuery(s.pdfUrl,currentUser?.id)} download={s.downloadFileName}>Download PDF</a>}
              </div>)}
            </div>
            <div className="space-y-2">
              <h3 className="font-semibold text-[#1B5E4B] dark:text-[#34A07D] flex items-center gap-1.5">
                <FileCheck2 className="h-3.5 w-3.5" />
                Official VTU Schemes of Evaluation ({inventory.schemes.length})
              </h3>
              {inventory.schemes.length === 0 ? (
                <p className="text-[#57534E] dark:text-[#A1A1AA]">
                  No VTU Sync Scheme of Evaluation indexed for {normalizedCode}.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {inventory.schemes.map((sc) => (
                    <li
                      key={sc.id}
                      className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-medium truncate">{sc.examSession}</p>
                        <p className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] truncate">
                          {sc.fileName} · {sc.indexedQuestions} Qs · {sc.diagramsCount} figs
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenPdf({
                            title: `${normalizedCode} — Scheme of Evaluation (${sc.examSession})`,
                            subtitle: `${sc.scheme} · ${sc.fileName}`,
                            sourceLabel: 'VTU Sync',
                            pdfUrl: sc.pdfUrl,
                            downloadFileName: sanitizePdfFilename(sc.downloadFileName),
                            initialPage: 1,
                          })
                        }
                        className="shrink-0 font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                      >
                        Open
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Category B: Teacher / Admin Official Textbooks (Read-Only for Students) */}
            <div className="space-y-2">
              <h3 className="font-semibold text-[#18181B] dark:text-[#F4F4F5] flex items-center gap-1.5">
                <BookOpen className="h-3.5 w-3.5 text-[#1B5E4B] dark:text-[#34A07D]" />
                Teacher / Admin Official Textbooks ({inventory.officialTextbooks.length})
              </h3>
              {inventory.officialTextbooks.length === 0 ? (
                <p className="text-[#57534E] dark:text-[#A1A1AA]">
                  No official textbook uploaded by faculty for {normalizedCode} yet.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {inventory.officialTextbooks.map((tb) => {
                    const isPreferred = preferredTextbookId === tb.id;
                    return (
                      <li
                        key={tb.id}
                        data-testid="official-textbook-item"
                        className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-medium truncate">{tb.title}</p>
                          <p className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] truncate">
                            Official · {tb.pageCount} pages · {tb.diagramsCount} figs · {tb.uploadedBy}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setPreferredTextbookId(isPreferred ? '' : tb.id)
                            }
                            className={`text-[11px] font-medium ${
                              isPreferred
                                ? 'text-[#1B5E4B] dark:text-[#34A07D] font-semibold'
                                : 'text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B]'
                            }`}
                          >
                            {isPreferred ? 'Preferred ✓' : 'Set Preferred'}
                          </button>
                          {tb.pdfUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenPdf({
                                  title: tb.title,
                                  subtitle: `${normalizedCode} · Prescribed Textbook`,
                                  sourceLabel: 'Prescribed Textbook',
                                  pdfUrl: appendViewerQuery(tb.pdfUrl!, currentUser?.id),
                                  downloadFileName: sanitizePdfFilename(tb.downloadFileName),
                                  initialPage: 1,
                                })
                              }
                              className="font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                            >
                              Preview
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Category C: Student Personal Textbooks (Private, Replaceable & Removable) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-[#18181B] dark:text-[#F4F4F5] flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-[#1B5E4B] dark:text-[#34A07D]" />
                  My Personal Textbooks ({inventory.studentTextbooks.length})
                </h3>
                <button
                  type="button"
                  onClick={() => openAddTextbookModal(null)}
                  className="font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                >
                  + Add Textbook
                </button>
              </div>
              {inventory.studentTextbooks.length === 0 ? (
                <p className="text-[#57534E] dark:text-[#A1A1AA]">
                  Upload your own {normalizedCode} PDF textbook directly here. Private to your student account.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {inventory.studentTextbooks.map((tb) => {
                    const isPreferred = preferredTextbookId === tb.id;
                    const status = tb.processingStatus || 'ready';
                    const isReady = status === 'ready';
                    const isFailed = status === 'failed';
                    const isBusy =
                      status === 'uploading' ||
                      status === 'uploaded' ||
                      status === 'extracting' ||
                      status === 'indexing';
                    const statusLabel =
                      status === 'ready'
                        ? 'Ready'
                        : status === 'failed'
                          ? 'Failed'
                          : status === 'extracting'
                            ? 'Extracting'
                            : status === 'indexing'
                              ? 'Indexing'
                              : status === 'uploaded'
                                ? 'Uploaded'
                                : 'Uploading';
                    return (
                      <li
                        key={tb.id}
                        data-testid="student-textbook-item"
                        data-processing-status={status}
                        className="rounded-lg border border-[#1B5E4B]/25 dark:border-[#34A07D]/30 bg-[#F7F6F2] dark:bg-[#0D0E10] p-2.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="font-medium truncate">{tb.title}</p>
                              <span
                                data-testid="student-textbook-status"
                                className={`font-mono text-[10px] font-semibold uppercase tracking-wide shrink-0 ${
                                  isReady
                                    ? 'text-[#1B5E4B] dark:text-[#34A07D]'
                                    : isFailed
                                      ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                                      : 'text-[#B45309] dark:text-[#FBBF24]'
                                }`}
                              >
                                {statusLabel}
                              </span>
                            </div>
                            <p className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] truncate">
                              {isReady
                                ? `Private · ${tb.pageCount} pages · ${tb.diagramsCount} figs${tb.author ? ` · ${tb.author}` : ''}`
                                : tb.processingStageLabel || `Status: ${statusLabel}`}
                            </p>
                          </div>
                          {tb.pdfUrl && (
                            <button
                              type="button"
                              data-testid="preview-student-textbook-btn"
                              onClick={() =>
                                onOpenPdf({
                                  title: tb.title,
                                  subtitle: `${normalizedCode} · My Personal Textbook (Private)`,
                                  sourceLabel: 'Student Textbook',
                                  pdfUrl: appendViewerQuery(tb.pdfUrl!, currentUser?.id),
                                  downloadFileName: sanitizePdfFilename(tb.downloadFileName),
                                  initialPage: 1,
                                })
                              }
                              className="shrink-0 font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                            >
                              Preview
                            </button>
                          )}
                        </div>

                        {isBusy && (
                          <div className="space-y-1">
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E5E2DC] dark:bg-[#26292E]">
                              <div
                                className="h-full bg-[#1B5E4B] dark:bg-[#34A07D] transition-all duration-300"
                                style={{
                                  width: `${Math.max(8, Math.min(100, tb.processingProgress ?? 15))}%`,
                                }}
                              />
                            </div>
                            <p className="font-mono text-[10px] text-[#57534E] dark:text-[#A1A1AA]">
                              {tb.processingStageLabel || 'Processing PDF in background…'}
                              {tb.totalPages && tb.totalPages > 0
                                ? ` (${tb.processedPages || 0}/${tb.totalPages} pages)`
                                : ''}
                            </p>
                          </div>
                        )}

                        {isFailed && tb.processingError && (
                          <p className="rounded-md border border-[#B91C1C]/25 bg-[#FEF2F2] dark:bg-[#2A1517] px-2.5 py-1.5 text-[11px] text-[#991B1B] dark:text-[#FCA5A5]">
                            {tb.processingError}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px]">
                          {isReady && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreferredTextbookId(isPreferred ? '' : tb.id)
                              }
                              className={`inline-flex items-center gap-1 ${
                                isPreferred
                                  ? 'font-semibold text-[#1B5E4B] dark:text-[#34A07D]'
                                  : 'text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B]'
                              }`}
                            >
                              <Star className="h-3 w-3" />
                              {isPreferred ? 'Preferred Textbook' : 'Set Preferred'}
                            </button>
                          )}
                          {tb.canManage && isFailed && (
                            <button
                              type="button"
                              data-testid="retry-student-textbook-btn"
                              disabled={retryingId === tb.id}
                              onClick={() => void handleRetryStudentTextbook(tb)}
                              className="inline-flex items-center gap-1 font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`h-3 w-3 ${retryingId === tb.id ? 'animate-spin' : ''}`}
                              />
                              {retryingId === tb.id ? 'Retrying…' : 'Retry Processing'}
                            </button>
                          )}
                          {tb.canManage && (
                            <>
                              <button
                                type="button"
                                data-testid="replace-student-textbook-btn"
                                disabled={isBusy}
                                onClick={() => openAddTextbookModal(tb)}
                                className="inline-flex items-center gap-1 text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] disabled:opacity-50"
                              >
                                <Replace className="h-3 w-3" />
                                Replace
                              </button>
                              <button
                                type="button"
                                data-testid="remove-student-textbook-btn"
                                disabled={deletingId === tb.id}
                                onClick={() => void handleDeleteStudentTextbook(tb)}
                                className="inline-flex items-center gap-1 text-[#B91C1C] hover:underline disabled:opacity-50"
                              >
                                <Trash2 className="h-3 w-3" />
                                {deletingId === tb.id ? 'Removing…' : 'Remove'}
                              </button>
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Category D: Lecturer Notes */}
            <div className="space-y-2">
              <h3 className="font-semibold text-[#18181B] dark:text-[#F4F4F5] flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-[#1B5E4B] dark:text-[#34A07D]" />
                Lecturer Notes ({inventory.lectureNotes.length})
              </h3>
              {inventory.lectureNotes.length === 0 ? (
                <p className="text-[#57534E] dark:text-[#A1A1AA]">
                  No lecturer notes uploaded for {normalizedCode} yet.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {inventory.lectureNotes.map((nt) => (
                    <li
                      key={nt.id}
                      className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-medium truncate">{nt.title}</p>
                        <p className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] truncate">
                          {nt.fileType.toUpperCase()} · {nt.pageCount} pages/slides · {nt.diagramsCount} figs
                        </p>
                      </div>
                      {nt.pdfUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenPdf({
                              title: nt.title,
                              subtitle: `${normalizedCode} · Lecturer Notes`,
                              sourceLabel: 'Lecturer Notes',
                              pdfUrl: appendViewerQuery(nt.pdfUrl!, currentUser?.id),
                              downloadFileName: sanitizePdfFilename(nt.downloadFileName),
                              initialPage: 1,
                            })
                          }
                          className="shrink-0 font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                        >
                          Preview
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Mode Selector + Preferred Textbook + Marks Selector */}
      <section
        aria-label="Answer mode, preferred textbook and marks configuration"
        className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-3.5 sm:p-4 space-y-3"
      >
        <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center xl:justify-between">
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="radiogroup"
            aria-label="Chatbot answer mode"
          >
            {ANSWER_MODES.map((m) => {
              const active = mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setMode(m.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#1B5E4B] text-white dark:bg-[#34A07D] dark:text-[#0D0E10]'
                      : 'border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5]'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {inventory && inventory.textbooks.length > 0 && (
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="chatbot-preferred-textbook"
                  className="text-[11px] font-medium text-[#57534E] dark:text-[#A1A1AA] whitespace-nowrap"
                >
                  Textbook:
                </label>
                <select
                  id="chatbot-preferred-textbook"
                  data-testid="preferred-textbook-select"
                  value={preferredTextbookId}
                  onChange={(e) => setPreferredTextbookId(e.target.value)}
                  className="max-w-[210px] truncate rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 text-xs"
                >
                  <option value="">Auto (All Available)</option>
                  {inventory.officialTextbooks
                    .filter((t) => t.processingStatus === 'ready' && !excluded.includes(t.id))
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        Official: {t.title}
                      </option>
                    ))}
                  {inventory.studentTextbooks
                    .filter((t) => t.processingStatus === 'ready' && !excluded.includes(t.id))
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        My Book: {t.title}
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <label
                htmlFor="chatbot-marks-select"
                className="text-[11px] font-medium text-[#57534E] dark:text-[#A1A1AA] whitespace-nowrap"
              >
                Marks:
              </label>
              <select
                id="chatbot-marks-select"
                value={requestedMarks === null ? 'auto' : String(requestedMarks)}
                onChange={(e) =>
                  setRequestedMarks(e.target.value === 'auto' ? null : Number(e.target.value))
                }
                className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 font-mono text-xs"
              >
                {MARKS_OPTIONS.map((opt) => (
                  <option key={opt.label} value={opt.value === null ? 'auto' : String(opt.value)}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
          Active mode: <strong className="text-[#18181B] dark:text-[#F4F4F5]">{activeModeObj.label}</strong> — {activeModeObj.shortDesc}.
        </p>
      </section>

      {/* Main Conversation Workspace */}
      <section className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] overflow-hidden flex flex-col">
        {/* Scrollable Chat History */}
        <div
          data-testid="chatbot-messages-list"
          className="p-4 sm:p-6 space-y-6 min-h-[340px] max-h-[72vh] overflow-y-auto"
        >
          {messages.length === 0 ? (
            <div className="py-6 max-w-3xl mx-auto space-y-5">
              <div className="space-y-1.5">
                <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                  <MessageSquareText className="h-4 w-4" />
                  {normalizedCode} Subject AI Exam Tutor
                </p>
                <h3 className="font-editorial text-2xl font-medium">
                  Ask any {normalizedCode} VTU exam question
                </h3>
                <p className="text-xs text-[#57534E] dark:text-[#A1A1AA] leading-relaxed">
                  When a matching VTU Scheme of Evaluation exists, I follow its exact marking structure and expand each official point from your textbooks and lecturer notes. When no scheme matches, I automatically switch to a clean Textbook-Based VTU answer format with exact original figures.
                </p>
              </div>

              {/* Suggested Subject-Specific Prompts */}
              <div className="space-y-2">
                <p className="text-[11px] font-medium uppercase tracking-wider text-[#57534E] dark:text-[#A1A1AA]">
                  Suggested {normalizedCode} Questions
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(inventory?.suggestedPrompts || [
                    `Explain the key concepts of ${normalizedCode} for 8 marks.`,
                  ]).map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendQuestion(prompt)}
                      className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3.5 py-2.5 text-left text-xs font-medium text-[#18181B] dark:text-[#F4F4F5] hover:border-[#1B5E4B] dark:hover:border-[#34A07D] transition-colors"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-2xl rounded-xl bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-3 text-xs text-white dark:text-[#0D0E10] space-y-1">
                      <p className="font-medium leading-relaxed">{msg.text}</p>
                      <p className="font-mono text-[10px] opacity-80">
                        {normalizedCode} · {ANSWER_MODES.find((m) => m.id === msg.mode)?.label || 'Auto VTU Answer'}
                        {msg.requestedMarks ? ` · ${msg.requestedMarks} Marks` : ''}
                      </p>
                    </div>
                  </div>
                );
              }

              const ans = msg.answer;
              if (!ans) {
                return (
                  <div
                    key={msg.id}
                    className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] dark:bg-[#2A1517] p-4 text-xs text-[#991B1B] dark:text-[#FCA5A5]"
                  >
                    {msg.text}
                  </div>
                );
              }

              return (
                <article
                  key={msg.id}
                  data-testid="chatbot-answer-card"
                  data-format-type={ans.answerFormatType}
                  className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-4 sm:p-5 space-y-5"
                >
                  {/* Dynamic Answer Header */}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between border-b border-[#E5E2DC] dark:border-[#26292E] pb-3.5">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-[#57534E] dark:text-[#A1A1AA]">
                        <span className="font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                          {ans.subjectCode}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          data-testid="answer-format-label"
                          className="font-semibold text-[#18181B] dark:text-[#F4F4F5]"
                        >
                          {ans.answerFormatLabel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{ans.targetMarks} Marks</span>
                        {ans.matchedScheme && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#1B5E4B] dark:text-[#34A07D]">
                              {ans.matchedScheme.questionNumber} ({ans.matchedScheme.examSession})
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="font-editorial text-xl font-medium text-[#18181B] dark:text-[#F4F4F5]">
                        {ans.questionHeading}
                      </h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {downloads(messages.slice(Math.max(0,idx-1),idx+1),'Download answer')}
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyAnswer(
                            msg.id,
                            ans.composedAnswer
                              ? `${ans.questionHeading}\n\n${ans.composedAnswer}`
                              : ans.plainTextSummary
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 text-[11px] font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
                      >
                        {copiedId === msg.id ? (
                          <>
                            <Check className="h-3 w-3 text-[#1B5E4B]" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copy
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => handleRegenerateLast(idx, msg)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 text-[11px] font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-50"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Regenerate
                      </button>
                    </div>
                  </div>

                  {/* COMPOSED VTU EXAM ANSWER FIRST (with inline 1-2 primary diagrams) */}
                  {ans.composedAnswer ? (
                    (() => {
                      const split = splitComposedForDiagram(ans.composedAnswer);
                      return (
                        <div className="space-y-4">
                          <div
                            data-testid="chatbot-composed-answer"
                            className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4 sm:p-5 space-y-4"
                          >
                            {renderComposedMarkdown(split.beforeDiagram, ans.citations)}

                            {ans.diagrams.length > 0 && (
                              <div data-testid="chatbot-original-diagrams" className="space-y-2.5 pt-1">
                                <h4 className="text-xs font-semibold uppercase tracking-wider text-[#1B5E4B] dark:text-[#34A07D] flex items-center gap-1.5">
                                  <ImageIcon className="h-3.5 w-3.5" />
                                  Diagram{ans.diagrams.length > 1 ? 's' : ''}
                                </h4>
                                <div className="grid gap-4 lg:grid-cols-2">
                                  {ans.diagrams.map((diag) => renderDiagramFigureCard(diag))}
                                </div>
                              </div>
                            )}

                            {split.afterDiagram && renderComposedMarkdown(split.afterDiagram, ans.citations)}
                          </div>

                          {ans.diagramFallbackNotice && (
                            <div className="rounded-lg border border-[#B45309]/30 bg-[#FEF3C7]/40 dark:bg-[#451A03]/25 px-3.5 py-2.5 text-xs text-[#92400E] dark:text-[#FBBF24] flex items-start gap-2">
                              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                              <span>{ans.diagramFallbackNotice}</span>
                            </div>
                          )}

                          {/* Collapsed Scheme of Evaluation & Official Expected Points */}
                          {ans.sections.length > 0 && (
                            <details
                              data-testid="chatbot-scheme-collapsed"
                              className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-4 py-3"
                            >
                              <summary className="cursor-pointer select-none text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5] flex items-center justify-between">
                                <span>
                                  VTU Scheme of Evaluation &amp; Official Expected Points
                                  {ans.matchedScheme ? ` (${ans.matchedScheme.questionNumber})` : ''}
                                </span>
                                <span className="font-mono text-[11px] text-[#1B5E4B] dark:text-[#34A07D]">
                                  {ans.matchedScheme?.marksBreakdown}
                                </span>
                              </summary>
                              <div className="space-y-3 pt-3 border-t border-[#E5E2DC] dark:border-[#26292E] mt-2.5">
                                {ans.sections.map((sec) => (
                                  <div key={sec.id} data-section-kind={sec.kind} className="space-y-2">
                                    <h5 className="text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                                      {sec.heading}
                                    </h5>
                                    <ul className="space-y-2 text-xs text-[#18181B] dark:text-[#E4E4E7]">
                                      {sec.bullets.map((b, bi) => (
                                        <li key={bi} className="space-y-1">
                                          <div>
                                            {b.lead && <strong>{b.lead}: </strong>}
                                            {b.text}
                                          </div>
                                          {b.expansion && (
                                            <div className="ml-3 rounded bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                                              <p>{b.expansion}</p>
                                              {b.expansionSource && (
                                                <p className="font-mono text-[10px] text-[#1B5E4B] dark:text-[#34A07D]">
                                                  {b.expansionSource}
                                                </p>
                                              )}
                                            </div>
                                          )}
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                ))}
                              </div>
                            </details>
                          )}

                          {/* Collapsed Extra Diagrams (3rd+) */}
                          {ans.extraDiagrams && ans.extraDiagrams.length > 0 && (
                            <details
                              data-testid="chatbot-more-diagrams-collapsed"
                              className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-4 py-3"
                            >
                              <summary className="cursor-pointer select-none text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                                More diagrams ({ans.extraDiagrams.length})
                              </summary>
                              <div className="grid gap-4 lg:grid-cols-2 pt-3 border-t border-[#E5E2DC] dark:border-[#26292E] mt-2.5">
                                {ans.extraDiagrams.map((diag) => renderDiagramFigureCard(diag))}
                              </div>
                            </details>
                          )}

                          {/* Collapsed Source References */}
                          {ans.citations.length > 0 && (
                            <details
                              data-testid="chatbot-citations-collapsed"
                              className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-4 py-3"
                            >
                              <summary className="cursor-pointer select-none text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                                Source References ({ans.citations.length})
                              </summary>
                              <div
                                data-testid="chatbot-citations-list"
                                className="pt-3 border-t border-[#E5E2DC] dark:border-[#26292E] mt-2.5"
                              >
                                {renderCitationsGrid(ans.citations, 'bg-[#F7F6F2] dark:bg-[#0D0E10]')}
                              </div>
                            </details>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <>
                      {/* NON-COMPOSED MODES (Scheme Only, Textbook-Based, Lecturer Notes, Insufficient) */}
                      {ans.diagrams.length > 0 && (
                        <div data-testid="chatbot-original-diagrams" className="space-y-3">
                          <h4 className="text-xs font-semibold uppercase tracking-wider text-[#1B5E4B] dark:text-[#34A07D] flex items-center gap-1.5">
                            <ImageIcon className="h-3.5 w-3.5" />
                            Exact Original Diagram{ans.diagrams.length > 1 ? 's' : ''}
                          </h4>
                          <div className="grid gap-4 lg:grid-cols-2">
                            {ans.diagrams.map((diag) => renderDiagramFigureCard(diag))}
                          </div>
                        </div>
                      )}

                      {ans.extraDiagrams && ans.extraDiagrams.length > 0 && (
                        <details
                          data-testid="chatbot-more-diagrams-collapsed"
                          className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-4 py-3"
                        >
                          <summary className="cursor-pointer select-none text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                            More diagrams ({ans.extraDiagrams.length})
                          </summary>
                          <div className="grid gap-4 lg:grid-cols-2 pt-3 border-t border-[#E5E2DC] dark:border-[#26292E] mt-2.5">
                            {ans.extraDiagrams.map((diag) => renderDiagramFigureCard(diag))}
                          </div>
                        </details>
                      )}

                      {ans.diagramFallbackNotice && (
                        <div className="rounded-lg border border-[#B45309]/30 bg-[#FEF3C7]/40 dark:bg-[#451A03]/25 px-3.5 py-2.5 text-xs text-[#92400E] dark:text-[#FBBF24] flex items-start gap-2">
                          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                          <span>{ans.diagramFallbackNotice}</span>
                        </div>
                      )}

                      {/* Dynamic Answer Sections (Scheme Only OR Textbook-Based / Notes VTU) */}
                      <div className="space-y-4">
                        {ans.sections.map((sec) => (
                          <div
                            key={sec.id}
                            data-section-kind={sec.kind}
                            className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4 space-y-3"
                          >
                            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] pb-2">
                              <h4 className="font-editorial text-base font-medium text-[#18181B] dark:text-[#F4F4F5]">
                                {sec.heading}
                              </h4>
                              <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-mono text-[#57534E] dark:text-[#A1A1AA]">
                                {sec.sourceTag && (
                                  <span className="text-[#1B5E4B] dark:text-[#34A07D] font-medium">
                                    {sec.sourceTag}
                                  </span>
                                )}
                                {sec.sourceTag && sec.marksAllocation && <span aria-hidden="true">·</span>}
                                {sec.marksAllocation && <span>{sec.marksAllocation}</span>}
                              </div>
                            </div>

                            <ul className="space-y-3 text-xs leading-relaxed text-[#18181B] dark:text-[#E4E4E7]">
                              {sec.bullets.map((b, bi) => (
                                <li key={bi} className="space-y-1.5">
                                  <div className="flex items-start gap-2">
                                    <span
                                      aria-hidden="true"
                                      className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[#1B5E4B] dark:bg-[#34A07D] shrink-0"
                                    />
                                    <span>
                                      {b.lead && (
                                        <strong className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                                          {b.lead}:{' '}
                                        </strong>
                                      )}
                                      {b.text}
                                    </span>
                                  </div>
                                  {b.expansion && (
                                    <div className="ml-3.5 rounded-lg bg-[#F7F6F2] dark:bg-[#0D0E10] border border-[#E5E2DC] dark:border-[#26292E] px-3 py-2 text-xs text-[#27272A] dark:text-[#D4D4D8] space-y-1">
                                      <p>{b.expansion}</p>
                                      {b.expansionSource && (
                                        <p className="font-mono text-[10px] text-[#1B5E4B] dark:text-[#34A07D]">
                                          {b.expansionSource}
                                        </p>
                                      )}
                                    </div>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>

                      {ans.citations.length > 0 && (
                        <div
                          data-testid="chatbot-citations-list"
                          className="space-y-2 border-t border-[#E5E2DC] dark:border-[#26292E] pt-3.5"
                        >
                          <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#57534E] dark:text-[#A1A1AA]">
                            Source References
                          </h4>
                          {renderCitationsGrid(ans.citations, 'bg-[#FFFFFF] dark:bg-[#15171A]')}
                        </div>
                      )}
                    </>
                  )}

                  {/* Concise Notice ONLY for Case C (no textbook) or Case E (neither source) */}
                  {ans.statusNotice && (
                    <div
                      data-testid="chatbot-status-notice"
                      className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]"
                    >
                      <span>{ans.statusNotice}</span>
                      <button
                        type="button"
                        onClick={() => openAddTextbookModal(null)}
                        className="inline-flex items-center gap-1 font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline shrink-0"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Textbook
                      </button>
                    </div>
                  )}

                  {/* Follow-up Suggestions */}
                  {ans.followUpSuggestions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] text-[#57534E] dark:text-[#A1A1AA] mr-1">
                        Follow-up:
                      </span>
                      {ans.followUpSuggestions.map((fup) => (
                        <button
                          key={fup}
                          type="button"
                          disabled={sending}
                          onClick={() => {
                            const nextMode: SubjectChatbotAnswerMode = /scheme of evaluation/i.test(fup)
                              ? 'scheme_only'
                              : /quick revision/i.test(fup)
                                ? 'quick_revision'
                                : /lecturer notes/i.test(fup)
                                  ? 'notes_only'
                                  : /10-mark/i.test(fup)
                                    ? 'detailed_learning'
                                    : mode;
                            const nextMarks = /10-mark/i.test(fup)
                              ? 10
                              : /5 marks/i.test(fup)
                                ? 5
                                : requestedMarks;
                            setMode(nextMode);
                            setRequestedMarks(nextMarks);
                            void sendQuestion(fup, nextMode, nextMarks);
                          }}
                          className="rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 text-[11px] font-medium hover:border-[#1B5E4B] dark:hover:border-[#34A07D] transition-colors"
                        >
                          {fup}
                        </button>
                      ))}
                    </div>
                  )}
                </article>
              );
            })
          )}

          {sending && (
            <div
              role="status"
              className="rounded-xl border border-[#1B5E4B]/30 bg-[#1B5E4B]/5 dark:bg-[#34A07D]/10 px-4 py-3 flex items-center gap-3 text-xs"
            >
              <Loader2 className="h-4 w-4 animate-spin text-[#1B5E4B] dark:text-[#34A07D] shrink-0" />
              <div>
                <p className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                  Generating grounded {normalizedCode} VTU answer…
                </p>
                <p className="text-[#57534E] dark:text-[#A1A1AA]">
                  Checking Scheme of Evaluation, expanding from active textbooks &amp; notes, and loading original figures.
                </p>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Sticky Question Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendQuestion(inputText);
          }}
          className="border-t border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-3.5 sm:p-4"
        >
          {attachedScreenshotPreview && (
            <div className="mb-2 flex items-center gap-2 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-1.5 px-2.5 w-fit">
              <img src={attachedScreenshotPreview} alt="Screenshot preview" className="h-8 w-8 object-cover rounded border" />
              <span className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Attached diagram / textbook screenshot</span>
              <button
                type="button"
                onClick={() => { setAttachedScreenshotBase64(null); setAttachedScreenshotPreview(null); }}
                className="text-[#A1A1AA] hover:text-[#B91C1C] ml-1"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <label htmlFor="subject-chatbot-input" className="sr-only">
            Ask a {normalizedCode} VTU exam question
          </label>
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
            <input
              ref={screenshotInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  const reader = new FileReader();
                  reader.onload = () => {
                    const res = reader.result as string;
                    setAttachedScreenshotPreview(res);
                    const b64 = res.split(',')[1] || res;
                    setAttachedScreenshotBase64(b64);
                  };
                  reader.readAsDataURL(file);
                }
              }}
            />
            <button
              type="button"
              onClick={() => screenshotInputRef.current?.click()}
              title="Attach diagram screenshot or photo"
              className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-2.5 text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5] transition-colors shrink-0"
            >
              <ImageIcon className="h-4 w-4" />
            </button>
            <textarea
              id="subject-chatbot-input"
              rows={2}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendQuestion(inputText);
                }
              }}
              placeholder={`Ask ${normalizedCode} exam questions (e.g., "Explain the Waterfall Model along with its pros and cons for 8 marks.")…`}
              disabled={sending}
              className="flex-1 resize-none rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-3.5 py-2.5 text-xs focus:border-[#1B5E4B] focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={sending || (!inputText.trim() && !attachedScreenshotBase64)}
              data-testid="chatbot-send-btn"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2.5 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-50 whitespace-nowrap"
            >
              {sending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span>{sending ? 'Answering…' : 'Ask Chatbot'}</span>
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            <span className="inline-flex items-center gap-1">
              <Sparkles className="h-3 w-3 text-[#1B5E4B] dark:text-[#34A07D]" />
              Grounded in {normalizedCode} Schemes, Official &amp; Personal Textbooks, Notes &amp; Original Figures
            </span>
            <span className="font-mono">Enter to send · Shift+Enter for new line</span>
          </div>
        </form>
      </section>

      {/* Student Personal Textbook Upload / Replace Modal */}
      {uploadModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={replaceTarget ? 'Replace personal textbook' : 'Add personal textbook'}
          data-testid="student-textbook-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => !uploading && setUploadModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#E5E2DC] dark:border-[#26292E] px-5 py-3.5">
              <div>
                <p className="font-mono text-[11px] font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                  {normalizedCode} · PRIVATE STUDENT TEXTBOOK
                </p>
                <h3 className="font-editorial text-xl font-medium">
                  {replaceTarget ? `Replace "${replaceTarget.title}"` : 'Add Personal Textbook'}
                </h3>
              </div>
              <button
                type="button"
                disabled={uploading}
                onClick={() => setUploadModalOpen(false)}
                aria-label="Close textbook upload dialog"
                className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] p-1.5 text-[#57534E] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleStudentTextbookSubmit} className="p-5 space-y-4 text-xs">
              <div className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3.5 py-2.5 flex items-start gap-2 text-[#57534E] dark:text-[#A1A1AA]">
                <Lock className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#1B5E4B] dark:text-[#34A07D]" />
                <span>
                  Auto-linked to <strong className="text-[#18181B] dark:text-[#F4F4F5]">{normalizedCode} — {inventory?.subjectName || subjectName}</strong>. Visible only to your account and never modifies official faculty textbooks.
                </span>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="student-tb-file" className="block font-medium text-[#18181B] dark:text-[#F4F4F5]">
                  Textbook PDF File (.pdf, up to 100 MB) *
                </label>
                <input
                  id="student-tb-file"
                  data-testid="student-textbook-file-input"
                  type="file"
                  accept="application/pdf,.pdf"
                  disabled={uploading}
                  onChange={(e) => {
                    const picked = e.target.files?.[0] || null;
                    setUploadFile(picked);
                    setUploadError(null);
                    if (picked && !uploadTitle.trim()) {
                      setUploadTitle(
                        picked.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim()
                      );
                    }
                  }}
                  className="block w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs file:mr-3 file:rounded-md file:border-0 file:bg-[#1B5E4B] file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-white"
                />
                {uploadFile && (
                  <p className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                    Selected: {uploadFile.name} ({formatFileSize(uploadFile.size)})
                  </p>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="student-tb-title" className="block font-medium text-[#18181B] dark:text-[#F4F4F5]">
                    Textbook Title
                  </label>
                  <input
                    id="student-tb-title"
                    data-testid="student-textbook-title-input"
                    type="text"
                    value={uploadTitle}
                    disabled={uploading}
                    onChange={(e) => setUploadTitle(e.target.value)}
                    placeholder="e.g., Computer Networking 5th Edition"
                    className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#0D0E10] px-3 py-2 text-xs focus:border-[#1B5E4B] focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="student-tb-author" className="block font-medium text-[#18181B] dark:text-[#F4F4F5]">
                    Author (Optional)
                  </label>
                  <input
                    id="student-tb-author"
                    data-testid="student-textbook-author-input"
                    type="text"
                    value={uploadAuthor}
                    disabled={uploading}
                    onChange={(e) => setUploadAuthor(e.target.value)}
                    placeholder="e.g., Kurose & Ross"
                    className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#0D0E10] px-3 py-2 text-xs focus:border-[#1B5E4B] focus:outline-none"
                  />
                </div>
              </div>

              {uploadError && (
                <div
                  data-testid="student-textbook-upload-error"
                  className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] dark:bg-[#2A1517] px-3 py-2 text-xs text-[#991B1B] dark:text-[#FCA5A5]"
                >
                  {uploadError}
                </div>
              )}

              {uploading && uploadPipeline && (
                <div
                  data-testid="student-textbook-upload-progress"
                  data-pipeline-stage={uploadPipeline.status}
                  className="rounded-lg border border-[#1B5E4B]/25 dark:border-[#34A07D]/30 bg-[#F7F6F2] dark:bg-[#0D0E10] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-2 font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span className="capitalize">{uploadPipeline.status}</span>
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[#57534E] dark:text-[#A1A1AA]">
                      {uploadPipeline.progress}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E5E2DC] dark:bg-[#26292E]">
                    <div
                      className="h-full bg-[#1B5E4B] dark:bg-[#34A07D] transition-all duration-300"
                      style={{ width: `${Math.max(4, Math.min(100, uploadPipeline.progress))}%` }}
                    />
                  </div>
                  <p className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                    {uploadPipeline.stageLabel}
                  </p>
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#57534E] dark:text-[#A1A1AA] pt-0.5">
                    {(['uploading', 'uploaded', 'extracting', 'indexing', 'ready'] as const).map(
                      (st) => {
                        const order = ['uploading', 'uploaded', 'extracting', 'indexing', 'ready'];
                        const activeIdx = order.indexOf(uploadPipeline.status);
                        const stepIdx = order.indexOf(st);
                        const reached = activeIdx >= stepIdx;
                        return (
                          <span
                            key={st}
                            className={
                              reached
                                ? 'font-semibold text-[#1B5E4B] dark:text-[#34A07D]'
                                : 'opacity-60'
                            }
                          >
                            {st.charAt(0).toUpperCase() + st.slice(1)}
                          </span>
                        );
                      }
                    )}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E5E2DC] dark:border-[#26292E]">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => setUploadModalOpen(false)}
                  className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3.5 py-2 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading || !uploadFile}
                  data-testid="submit-student-textbook-btn"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-50"
                >
                  {uploading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {uploading
                      ? uploadPipeline?.status === 'uploading'
                        ? `Uploading (${uploadPipeline.progress}%)…`
                        : uploadPipeline?.status === 'extracting'
                          ? 'Extracting PDF…'
                          : uploadPipeline?.status === 'indexing'
                            ? 'Indexing…'
                            : 'Processing…'
                      : replaceTarget
                        ? 'Replace Textbook'
                        : 'Upload & Index'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full-Resolution Original Diagram Lightbox Modal */}
      {zoomedDiagram && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Zoomed diagram: ${zoomedDiagram.caption}`}
          data-testid="diagram-zoom-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setZoomedDiagram(null)}
        >
          <div
            className="max-h-[92vh] w-full max-w-5xl rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] overflow-hidden flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#E5E2DC] dark:border-[#26292E] px-5 py-3">
              <div className="min-w-0">
                <h3 className="font-editorial text-lg font-medium truncate">
                  {zoomedDiagram.caption}
                </h3>
                <p className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] truncate">
                  {zoomedDiagram.sourceLabel} · {zoomedDiagram.sourceTitle}
                  {zoomedDiagram.sourceSession ? ` (${zoomedDiagram.sourceSession})` : ''} · Page{' '}
                  {zoomedDiagram.pdfPage}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {zoomedDiagram.sourcePdfUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = zoomedDiagram;
                      setZoomedDiagram(null);
                      handleOpenDiagramSourcePdf(target);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open Source PDF (Page {zoomedDiagram.pdfPage})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setZoomedDiagram(null)}
                  aria-label="Close diagram preview"
                  className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] p-1.5 text-[#57534E] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-white p-6 flex items-center justify-center">
              <img
                src={zoomedDiagram.imageUrl}
                alt={zoomedDiagram.caption}
                className="max-w-full h-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
