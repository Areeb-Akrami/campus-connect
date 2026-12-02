import React, { useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileText,
  FileUp,
  LayoutDashboard,
  Loader2,
  RefreshCw,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useCampus } from '../context/CampusContext';
import { validateAssignmentInput } from '../lib/learningLogic';
import {
  formatFileSize,
  hasPdfMagicBytes,
  INVALID_PDF_FORMAT_MESSAGE,
  validatePdfFileMeta,
} from '../lib/pdfValidation';
import { PortalShell, type NavItem } from './PortalShell';

type PipelineStage = 'idle' | 'uploading' | 'extracting' | 'indexing' | 'done' | 'error';

export const TeacherPortal: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { state, currentUser, refreshState, showToast } = useCampus();

  const activeTab = searchParams.get('tab') || 'overview';
  const setActiveTab = (tab: string) => setSearchParams({ tab });

  // PDF-only document ingestion state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [docSubjectId, setDocSubjectId] = useState(state.subjects[0]?.id || 'sub-cs501');
  const [docCategory, setDocCategory] = useState<'textbook' | 'lecture_notes' | 'presentation'>('textbook');
  const [docOffset, setDocOffset] = useState(0);
  const [selectedPdf, setSelectedPdf] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pipelineStage, setPipelineStage] = useState<PipelineStage>('idle');
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadResult, setUploadResult] = useState<{
    docId: string;
    title: string;
    totalPages: number;
    ocrPages: number;
    failedPages: number[];
    chunkCount: number;
    ocrNotice?: string;
  } | null>(null);
  const [retryingDocId, setRetryingDocId] = useState<string | null>(null);

  // VTU Subject Textbook & Lecturer Notes upload state (feeds Subject AI Chatbot)
  const [vtuResCode, setVtuResCode] = useState('BCS501');
  const [vtuResKind, setVtuResKind] = useState<'textbook' | 'lecture_notes'>('textbook');
  const [vtuResTitle, setVtuResTitle] = useState('');
  const [vtuResAuthor, setVtuResAuthor] = useState('');
  const [vtuResFile, setVtuResFile] = useState<File | null>(null);
  const [vtuResUploading, setVtuResUploading] = useState(false);
  const [vtuResResult, setVtuResResult] = useState<string | null>(null);
  const [vtuResError, setVtuResError] = useState<string | null>(null);

  // Assignment creation state
  const [asgnTitle, setAsgnTitle] = useState('');
  const [asgnDesc, setAsgnDesc] = useState('');
  const [asgnSubjectId, setAsgnSubjectId] = useState(state.subjects[0]?.id || 'sub-cs501');
  const [asgnDue, setAsgnDue] = useState('2026-12-03');
  const [asgnMaxMarks, setAsgnMaxMarks] = useState(25);
  const [asgnErrors, setAsgnErrors] = useState<Record<string, string>>({});

  // Grading draft state
  const [gradeDrafts, setGradeDrafts] = useState<Record<string, { marks: string; feedback: string }>>({});

  // Announcement AI Intelligence state
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annPriority, setAnnPriority] = useState<'auto' | 'low' | 'medium' | 'critical'>('auto');
  const [annAudience, setAnnAudience] = useState('CSE-5A · CSE-5B');
  const [annSummary, setAnnSummary] = useState('');
  const [annReason, setAnnReason] = useState('');
  const [aiAssisting, setAiAssisting] = useState(false);

  const teacherDocs = state.documents.filter(
    (d) => d.ownerId === currentUser.id || currentUser.role === 'admin'
  );
  const failedDocsCount = teacherDocs.filter((d) => d.ingestionJob.failedPages.length > 0).length;
  const ungradedSubs = state.submissions.filter((s) => s.status !== 'graded');

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: 'documents', label: 'Textbooks & Indexing', icon: <BookOpen className="h-4 w-4" />, badge: failedDocsCount },
    { id: 'assignments', label: 'Assignments & Grading', icon: <ClipboardCheck className="h-4 w-4" />, badge: ungradedSubs.length },
    { id: 'announcements', label: 'Announcements', icon: <Bell className="h-4 w-4" /> },
    { id: 'roster', label: 'Classes & Roster', icon: <Users className="h-4 w-4" /> },
  ];

  const clearSelectedPdf = () => {
    setSelectedPdf(null);
    setUploadError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const validateAndSelectPdf = async (file: File | undefined | null) => {
    setUploadResult(null);
    if (!file) return;

    const metaCheck = validatePdfFileMeta({
      fileName: file.name,
      mimeType: file.type,
      size: file.size,
    });
    if (!metaCheck.valid) {
      setSelectedPdf(null);
      setUploadError(metaCheck.error || INVALID_PDF_FORMAT_MESSAGE);
      setPipelineStage('error');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    // Verify authentic PDF header bytes (%PDF-) so disguised .txt/.md files are rejected immediately
    try {
      const headerBuffer = await file.slice(0, 1024).arrayBuffer();
      if (!hasPdfMagicBytes(new Uint8Array(headerBuffer))) {
        setSelectedPdf(null);
        setUploadError(INVALID_PDF_FORMAT_MESSAGE);
        setPipelineStage('error');
        if (fileInputRef.current) fileInputRef.current.value = '';
        return;
      }
    } catch {
      setSelectedPdf(null);
      setUploadError('Unable to read the selected PDF file. Please choose another PDF.');
      setPipelineStage('error');
      return;
    }

    setUploadError(null);
    setPipelineStage('idle');
    setSelectedPdf(file);
    if (!docTitle.trim()) {
      setDocTitle(file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '));
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    await validateAndSelectPdf(e.target.files?.[0]);
  };

  const handleDropPdf = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    await validateAndSelectPdf(e.dataTransfer.files?.[0]);
  };

  const handleUploadDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError(null);
    setUploadResult(null);

    if (!selectedPdf) {
      setUploadError('Please select a PDF document (.pdf) to upload.');
      setPipelineStage('error');
      return;
    }

    const metaCheck = validatePdfFileMeta({
      fileName: selectedPdf.name,
      mimeType: selectedPdf.type,
      size: selectedPdf.size,
    });
    if (!metaCheck.valid) {
      setUploadError(metaCheck.error || INVALID_PDF_FORMAT_MESSAGE);
      setPipelineStage('error');
      return;
    }

    const parseJsonResponse = async (
      res: Response,
      fallbackStage: string
    ): Promise<{
      ok: boolean;
      status: number;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      payload: any;
    }> => {
      const text = await res.text();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let payload: any = {};
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        const statusHint =
          res.status === 413
            ? 'Upload chunk exceeded gateway size limit (HTTP 413). Please retry.'
            : res.status === 504 || res.status === 502
              ? `PDF ${fallbackStage} timed out on the server (HTTP ${res.status}). Please retry or try a smaller PDF.`
              : `PDF ${fallbackStage} failed with HTTP ${res.status}. Please try again.`;
        payload = { error: statusHint };
      }
      return { ok: res.ok, status: res.status, payload };
    };

    setPipelineStage('uploading');
    setUploadPercent(0);

    try {
      // Read the first 1024 bytes so the server can validate %PDF- magic bytes before receiving chunks
      const headerBytes = new Uint8Array(await selectedPdf.slice(0, 1024).arrayBuffer());
      let headerBinary = '';
      for (let i = 0; i < headerBytes.length; i++) {
        headerBinary += String.fromCharCode(headerBytes[i]);
      }
      const headerBase64 = btoa(headerBinary);

      // Step 1: Initialize chunked upload session
      const initRes = await fetch('/api/documents/upload/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerId: currentUser.id,
          fileName: selectedPdf.name,
          mimeType: selectedPdf.type || 'application/pdf',
          fileSize: selectedPdf.size,
          headerBase64,
          title:
            docTitle.trim() || selectedPdf.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '),
          subjectId: docSubjectId,
          category: docCategory,
          printedPageOffset: docOffset,
          sharedClassIds: ['cls-cse-5a', 'cls-cse-5b'],
        }),
      });
      const initParsed = await parseJsonResponse(initRes, 'upload initialization');
      if (!initParsed.ok) {
        const errMsg = initParsed.payload?.error || 'Unable to initialize PDF upload.';
        setUploadError(errMsg);
        setPipelineStage('error');
        showToast(errMsg);
        return;
      }

      const uploadId = String(initParsed.payload.uploadId);
      const chunkSize = Number(initParsed.payload.chunkSize) || 4 * 1024 * 1024;
      const totalBytes = selectedPdf.size;

      // Step 2: Stream sequential 4 MB binary chunks (stays safely under Cloud Run's 32 MB limit)
      let offset = 0;
      while (offset < totalBytes) {
        const end = Math.min(offset + chunkSize, totalBytes);
        const chunkBlob = selectedPdf.slice(offset, end);

        const chunkRes = await fetch(`/api/documents/upload/${encodeURIComponent(uploadId)}/chunk`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-owner-id': currentUser.id,
          },
          body: chunkBlob,
        });
        const chunkParsed = await parseJsonResponse(chunkRes, 'upload transfer');
        if (!chunkParsed.ok) {
          const errMsg = chunkParsed.payload?.error || 'PDF chunk upload failed.';
          setUploadError(errMsg);
          setPipelineStage('error');
          showToast(errMsg);
          return;
        }

        offset = end;
        setUploadPercent(Math.min(100, Math.round((offset / totalBytes) * 100)));
      }

      // Step 3: Trigger page-by-page extraction, OCR fallback, and RAG indexing
      setUploadPercent(100);
      setPipelineStage('extracting');

      const completeRes = await fetch(
        `/api/documents/upload/${encodeURIComponent(uploadId)}/complete`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ownerId: currentUser.id }),
        }
      );
      const responseData = await parseJsonResponse(completeRes, 'extraction and indexing');

      if (!responseData.ok) {
        const errMsg = responseData.payload?.error || 'PDF upload and extraction failed.';
        setUploadError(errMsg);
        setPipelineStage('error');
        showToast(errMsg);
        return;
      }

      setPipelineStage('indexing');
      await refreshState();
      setPipelineStage('done');

      const doc = responseData.payload.document;
      const figCount = Number(responseData.payload.figureCount) || doc.figures?.length || 0;
      setUploadResult({
        docId: doc.id,
        title: doc.title,
        totalPages: doc.totalPdfPages,
        ocrPages: doc.ingestionJob.ocrPages,
        failedPages: doc.ingestionJob.failedPages || [],
        chunkCount: responseData.payload.chunkCount ?? doc.chunkCount ?? doc.pages.length,
        ocrNotice: responseData.payload.ocrNotice,
      });

      setDocTitle('');
      clearSelectedPdf();
      showToast(
        `Indexed "${doc.title}" (${doc.totalPdfPages} PDF pages · ${figCount} original diagram${figCount === 1 ? '' : 's'} ready in AI Reader).`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'PDF upload failed.';
      setUploadError(msg);
      setPipelineStage('error');
      showToast(msg);
    }
  };

  const handleRetryFailedPages = async (docId: string) => {
    setRetryingDocId(docId);
    try {
      const res = await fetch(`/api/documents/${docId}/retry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actorId: currentUser.id }),
      });
      const data = await res.json();
      if (res.ok) {
        await refreshState();
        if (data.remainingFailedPages?.length > 0) {
          showToast(
            data.ocrNotice ||
              `Recovered ${data.recoveredPages} page(s); ${data.remainingFailedPages.length} page(s) still awaiting OCR.`
          );
        } else {
          showToast('Failed OCR pages re-processed and marked ready.');
        }
      } else {
        showToast(data.error || 'Unable to retry OCR pages.');
      }
    } finally {
      setRetryingDocId(null);
    }
  };

  const handleToggleClassAccess = async (docId: string, classId: string, currentIds: string[]) => {
    const next = currentIds.includes(classId)
      ? currentIds.filter((c) => c !== classId)
      : [...currentIds, classId];
    const res = await fetch(`/api/documents/${docId}/access`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actorId: currentUser.id, sharedClassIds: next }),
    });
    if (res.ok) {
      await refreshState();
      showToast('Updated class document access.');
    }
  };

  const handleDeleteDocument = async (docId: string, title: string) => {
    const res = await fetch(`/api/documents/${docId}?actorId=${encodeURIComponent(currentUser.id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      await refreshState();
      showToast(`Deleted "${title}".`);
    }
  };

  const handleUploadVtuSubjectResource = async (e: React.FormEvent) => {
    e.preventDefault();
    setVtuResError(null);
    setVtuResResult(null);
    const code = vtuResCode.trim().toUpperCase();
    if (!code || !/^[A-Z0-9]{4,12}$/.test(code)) {
      setVtuResError('Enter a valid VTU subject code (e.g., BCS501, BCS502, BCS503).');
      return;
    }
    if (!vtuResFile) {
      setVtuResError('Select a PDF (.pdf) or PowerPoint (.pptx) file to upload.');
      return;
    }
    setVtuResUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', vtuResFile);
      formData.append('actorId', currentUser.id);
      formData.append('kind', vtuResKind);
      if (vtuResTitle.trim()) formData.append('title', vtuResTitle.trim());
      if (vtuResAuthor.trim()) formData.append('author', vtuResAuthor.trim());

      const res = await fetch(
        `/api/exam-intelligence/subject/${encodeURIComponent(code)}/resources/upload`,
        {
          method: 'POST',
          body: formData,
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Upload failed.');
      }
      const r = data.resource;
      const msg = `Indexed "${r.title}" for ${r.subjectCode} (${r.pageCount} pages/slides · ${r.diagrams?.length || 0} original diagrams ready in Subject AI Chatbot).`;
      setVtuResResult(msg);
      setVtuResTitle('');
      setVtuResAuthor('');
      setVtuResFile(null);
      showToast(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to upload subject resource.';
      setVtuResError(msg);
      showToast(msg);
    } finally {
      setVtuResUploading(false);
    }
  };

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateAssignmentInput({
      title: asgnTitle,
      description: asgnDesc,
      dueDate: asgnDue,
      maxMarks: Number(asgnMaxMarks),
    });
    if (!check.valid) {
      setAsgnErrors(check.errors);
      return;
    }
    setAsgnErrors({});
    const res = await fetch('/api/assignments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        teacherId: currentUser.id,
        subjectId: asgnSubjectId,
        classId: 'cls-cse-5a',
        title: asgnTitle,
        description: asgnDesc,
        dueDate: asgnDue,
        maxMarks: Number(asgnMaxMarks),
      }),
    });
    if (res.ok) {
      await refreshState();
      setAsgnTitle('');
      setAsgnDesc('');
      showToast('Published assignment and notified enrolled students.');
    }
  };

  const handleGradeSubmission = async (subId: string) => {
    const draft = gradeDrafts[subId];
    if (!draft || draft.marks === '') {
      showToast('Enter marks before saving grade.');
      return;
    }
    const res = await fetch(`/api/submissions/${subId}/grade`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        teacherId: currentUser.id,
        marksAwarded: Number(draft.marks),
        feedback: draft.feedback || 'Evaluated against course rubric.',
      }),
    });
    if (res.ok) {
      await refreshState();
      showToast('Saved grade and feedback.');
    }
  };

  const handleAiAnnouncementAssist = async () => {
    if (!annBody.trim()) {
      showToast('Draft your announcement text first.');
      return;
    }
    setAiAssisting(true);
    try {
      const res = await fetch('/api/ai/announcement-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: annTitle, body: annBody }),
      });
      const data = await res.json();
      if (res.ok) {
        if (data.suggestedPriority) setAnnPriority(data.suggestedPriority);
        if (data.suggestedAudience) setAnnAudience(data.suggestedAudience);
        if (data.summary) setAnnSummary(data.summary);
        if (data.reason) setAnnReason(data.reason);
        showToast(
          `AI classified as ${String(data.suggestedPriority || 'medium').toUpperCase()} priority.`
        );
      }
    } finally {
      setAiAssisting(false);
    }
  };

  const handlePublishAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annBody.trim()) {
      showToast('Enter both announcement title and body.');
      return;
    }
    const res = await fetch('/api/announcements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authorId: currentUser.id,
        title: annTitle,
        body: annBody,
        priority: annPriority,
        targetAudience: annAudience,
        aiSummary: annSummary,
        classificationReason: annReason,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      await refreshState();
      setAnnTitle('');
      setAnnBody('');
      setAnnSummary('');
      setAnnReason('');
      const isCrit = data.announcement?.priority === 'critical';
      showToast(
        isCrit
          ? 'Published as CRITICAL — real-time push alert dispatched!'
          : `Announcement published (${String(data.announcement?.priority || 'low').toUpperCase()} priority).`
      );
    }
  };

  return (
    <PortalShell
      portalTitle="Teacher Portal"
      role="teacher"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      headerAction={
        <button
          type="button"
          onClick={() => setActiveTab('documents')}
          className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3.5 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10] whitespace-nowrap"
        >
          Upload PDF Textbook
        </button>
      }
    >
      {/* FACULTY OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-8">
          <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-6">
            <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA]">
              Faculty Command Desk · Department of Computer Science & Engineering
            </p>
            <h1 className="mt-1 font-editorial text-3xl sm:text-4xl font-medium">
              {currentUser.fullName}
            </h1>
          </div>

          {/* Crisp Operational Metrics Row (Flat hairline borders, tabular numerals) */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[
              { label: 'Owned Resources', value: String(teacherDocs.length), note: 'Indexed for RAG' },
              { label: 'Pending Grading', value: String(ungradedSubs.length), note: 'Student submissions' },
              { label: 'OCR Attention', value: String(failedDocsCount), note: 'Docs with failed pages' },
              { label: 'Assigned Subjects', value: String(state.subjects.length), note: 'Semester V' },
            ].map((m) => (
              <div
                key={m.label}
                className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4"
              >
                <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">{m.label}</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums">{m.value}</p>
                <p className="mt-1 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">{m.note}</p>
              </div>
            ))}
          </div>

          {/* Document Processing Monitor */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-editorial text-xl font-medium">Document Ingestion Monitor</h2>
              <button
                type="button"
                onClick={() => setActiveTab('documents')}
                className="text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
              >
                Manage library
              </button>
            </div>
            <div className="overflow-x-auto rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5E2DC] dark:border-[#26292E] text-[#57534E] dark:text-[#A1A1AA]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Document</th>
                    <th className="px-4 py-3 font-medium text-right">Indexed Pages</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                  {teacherDocs.map((doc) => {
                    const hasFailed = doc.ingestionJob.failedPages.length > 0;
                    return (
                      <tr key={doc.id}>
                        <td className="px-4 py-3.5">
                          <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                            {doc.subjectCode}
                          </span>
                          <p className="text-sm font-medium text-[#18181B] dark:text-[#F4F4F5]">{doc.title}</p>
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums">
                          {doc.ingestionJob.processedPages} / {doc.ingestionJob.totalPages}
                        </td>
                        <td className="px-4 py-3.5">
                          {hasFailed ? (
                            <span className="inline-flex items-center gap-1.5 font-medium text-[#B45309] dark:text-[#F59E0B]">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              Failed pages: {doc.ingestionJob.failedPages.join(', ')}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 font-medium text-[#1B5E4B] dark:text-[#34A07D]">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Ready ({doc.ingestionJob.ocrPages} OCR)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          {hasFailed ? (
                            <button
                              type="button"
                              onClick={() => handleRetryFailedPages(doc.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#B45309]/40 px-2.5 py-1.5 text-xs font-semibold text-[#B45309] dark:text-[#F59E0B] hover:bg-[#B45309]/10 whitespace-nowrap"
                            >
                              <RefreshCw className="h-3 w-3" />
                              Retry Failed Pages
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => navigate(`/reader/${doc.id}`)}
                              className="font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline whitespace-nowrap"
                            >
                              Inspect in AI Reader →
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TEXTBOOKS & DOCUMENT PIPELINE */}
      {activeTab === 'documents' && (
        <div className="space-y-8">
          <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
            <h1 className="font-editorial text-3xl font-medium">Textbooks & Document Pipeline</h1>
            <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
              Upload PDF textbooks with page-exact text extraction, OCR fallback for scanned pages, SHA-256 duplicate detection, and class-level access control.
            </p>
          </div>

          <form
            onSubmit={handleUploadDocument}
            className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-5"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FileUp className="h-4 w-4 text-[#1B5E4B] dark:text-[#34A07D]" />
                <h2 className="text-sm font-semibold">Upload PDF Textbook</h2>
              </div>
              <span className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                PDF only (.pdf) · Max 100 MB
              </span>
            </div>

            {/* PDF-Only Dropzone & File Picker */}
            <div>
              <label htmlFor="doc-file" className="block text-xs font-medium">
                Upload PDF Textbook
              </label>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDropPdf}
                className={`mt-1.5 rounded-xl border border-dashed p-5 transition-colors ${
                  dragActive
                    ? 'border-[#1B5E4B] dark:border-[#34A07D] bg-[#E8F2EE]/50 dark:bg-[#1B5E4B]/15'
                    : 'border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10]'
                }`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-2 text-[#1B5E4B] dark:text-[#34A07D]">
                      <FileText className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                        Drop a PDF textbook here or browse from your device
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                        Preserves exact PDF page numbers, extracts text page-by-page, and runs OCR automatically on scanned pages.
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0">
                    <input
                      ref={fileInputRef}
                      id="doc-file"
                      type="file"
                      accept=".pdf,application/pdf"
                      onChange={handleFilePick}
                      className="sr-only"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={
                        pipelineStage === 'uploading' ||
                        pipelineStage === 'extracting' ||
                        pipelineStage === 'indexing'
                      }
                      className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-3.5 py-2 text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5] hover:border-[#1B5E4B] dark:hover:border-[#34A07D] transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      {selectedPdf ? 'Replace PDF' : 'Choose PDF File'}
                    </button>
                  </div>
                </div>

                {/* Selected PDF Filename & Size */}
                {selectedPdf && (
                  <div
                    data-testid="selected-pdf-summary"
                    className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-[#1B5E4B]/30 dark:border-[#34A07D]/30 bg-[#FFFFFF] dark:bg-[#15171A] px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FileText className="h-4 w-4 shrink-0 text-[#1B5E4B] dark:text-[#34A07D]" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                          {selectedPdf.name}
                        </p>
                        <p className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                          PDF Document · {formatFileSize(selectedPdf.size)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={clearSelectedPdf}
                      aria-label="Remove selected PDF"
                      className="rounded-md p-1 text-[#57534E] hover:text-[#B91C1C]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label htmlFor="doc-title" className="block text-xs font-medium">
                  Textbook / Material Title
                </label>
                <input
                  id="doc-title"
                  type="text"
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  placeholder="Auto-filled from PDF filename, or customize title..."
                  className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label htmlFor="doc-subject" className="block text-xs font-medium">
                  Subject
                </label>
                <select
                  id="doc-subject"
                  value={docSubjectId}
                  onChange={(e) => setDocSubjectId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                >
                  {state.subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} · {s.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="doc-cat" className="block text-xs font-medium">
                  Category
                </label>
                <select
                  id="doc-cat"
                  value={docCategory}
                  onChange={(e) =>
                    setDocCategory(e.target.value as 'textbook' | 'lecture_notes' | 'presentation')
                  }
                  className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                >
                  <option value="textbook">Textbook</option>
                  <option value="lecture_notes">Lecture Notes</option>
                  <option value="presentation">Presentation</option>
                </select>
              </div>
              <div>
                <label htmlFor="doc-offset" className="block text-xs font-medium">
                  Front-matter offset (PDF page vs. printed page)
                </label>
                <input
                  id="doc-offset"
                  type="number"
                  min={0}
                  max={80}
                  value={docOffset}
                  onChange={(e) => setDocOffset(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>

            {/* Inline Validation / Corruption / Encryption / Duplicate Error */}
            {uploadError && (
              <div
                role="alert"
                data-testid="pdf-upload-error"
                className="flex items-start gap-2.5 rounded-lg border border-[#B91C1C]/35 bg-[#B91C1C]/8 px-3.5 py-2.5 text-xs text-[#B91C1C] dark:text-[#FCA5A5]"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{uploadError}</span>
              </div>
            )}

            {/* Staged Upload, Extraction & Indexing Progress */}
            {(pipelineStage === 'uploading' ||
              pipelineStage === 'extracting' ||
              pipelineStage === 'indexing') && (
              <div
                data-testid="pdf-pipeline-progress"
                className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-4 space-y-3"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-2 font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1B5E4B] dark:text-[#34A07D]" />
                    {pipelineStage === 'uploading' && 'Step 1/3 · Uploading PDF to ingestion pipeline...'}
                    {pipelineStage === 'extracting' && 'Step 2/3 · Extracting pages & running OCR fallback for scanned pages...'}
                    {pipelineStage === 'indexing' && 'Step 3/3 · Indexing page-aware chunks into RAG corpus...'}
                  </span>
                  <span className="font-mono text-[11px] text-[#1B5E4B] dark:text-[#34A07D] tabular-nums">
                    {pipelineStage === 'uploading'
                      ? `${uploadPercent}%`
                      : pipelineStage === 'extracting'
                        ? 'Parsing PDF'
                        : 'Indexing'}
                  </span>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E5E2DC] dark:bg-[#26292E]">
                  <div
                    style={{
                      width:
                        pipelineStage === 'uploading'
                          ? `${Math.max(8, Math.round(uploadPercent * 0.45))}%`
                          : pipelineStage === 'extracting'
                            ? '75%'
                            : '94%',
                    }}
                    className="h-full rounded-full bg-[#1B5E4B] dark:bg-[#34A07D] transition-all duration-300"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                  <span className="text-[#1B5E4B] dark:text-[#34A07D]">1. Upload</span>
                  <span
                    className={
                      pipelineStage === 'extracting' || pipelineStage === 'indexing'
                        ? 'text-[#1B5E4B] dark:text-[#34A07D]'
                        : 'text-[#57534E] dark:text-[#A1A1AA]'
                    }
                  >
                    2. Extract & OCR
                  </span>
                  <span
                    className={
                      pipelineStage === 'indexing'
                        ? 'text-[#1B5E4B] dark:text-[#34A07D]'
                        : 'text-[#57534E] dark:text-[#A1A1AA]'
                    }
                  >
                    3. RAG Indexing
                  </span>
                </div>
              </div>
            )}

            {/* Post-Ingestion Result Summary */}
            {uploadResult && pipelineStage === 'done' && (
              <div
                data-testid="pdf-upload-success"
                className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-[#1B5E4B]/35 bg-[#E8F2EE]/70 dark:bg-[#1B5E4B]/20 px-4 py-3 text-xs"
              >
                <div className="space-y-0.5">
                  <p className="inline-flex items-center gap-1.5 font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                    <CheckCircle2 className="h-4 w-4" />
                    Indexed “{uploadResult.title}”
                  </p>
                  <p className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                    {uploadResult.totalPages} PDF page{uploadResult.totalPages === 1 ? '' : 's'} ·{' '}
                    {uploadResult.chunkCount} RAG chunks · {uploadResult.ocrPages} OCR page
                    {uploadResult.ocrPages === 1 ? '' : 's'}
                    {uploadResult.failedPages.length > 0
                      ? ` · Failed pages: ${uploadResult.failedPages.join(', ')}`
                      : ''}
                  </p>
                  {uploadResult.ocrNotice && (
                    <p className="text-[11px] text-[#B45309] dark:text-[#F59E0B]">
                      {uploadResult.ocrNotice}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => navigate(`/reader/${uploadResult.docId}`)}
                  className="shrink-0 font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline whitespace-nowrap"
                >
                  Open in AI Reader →
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={
                !selectedPdf ||
                pipelineStage === 'uploading' ||
                pipelineStage === 'extracting' ||
                pipelineStage === 'indexing'
              }
              className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] disabled:opacity-55 transition-colors"
            >
              {pipelineStage === 'uploading'
                ? `Uploading PDF (${uploadPercent}%)...`
                : pipelineStage === 'extracting'
                  ? 'Extracting PDF Pages...'
                  : pipelineStage === 'indexing'
                    ? 'Indexing for Page-Aware RAG...'
                    : 'Upload & Index PDF Textbook'}
            </button>
          </form>

          {/* VTU Subject Exam Chatbot Resource Upload (Textbooks & Lecturer Notes PDF/PPTX) */}
          <form
            onSubmit={handleUploadVtuSubjectResource}
            data-testid="vtu-subject-resource-upload-form"
            className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">
                  Upload VTU Subject Textbook or Lecturer Notes (Subject AI Chatbot)
                </h2>
                <p className="mt-0.5 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                  Attach prescribed textbooks (.pdf) or lecturer slides/handouts (.pdf, .pptx) to any VTU subject code (e.g., BCS501). Original diagrams and page references are extracted automatically.
                </p>
              </div>
              <span className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                PDF / PPTX · Max 60 MB
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label htmlFor="vtu-res-code" className="block text-xs font-medium">
                  VTU Subject Code
                </label>
                <input
                  id="vtu-res-code"
                  type="text"
                  value={vtuResCode}
                  onChange={(e) => setVtuResCode(e.target.value.toUpperCase())}
                  placeholder="BCS501"
                  className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 font-mono text-xs uppercase"
                />
              </div>
              <div>
                <label htmlFor="vtu-res-kind" className="block text-xs font-medium">
                  Resource Type
                </label>
                <select
                  id="vtu-res-kind"
                  value={vtuResKind}
                  onChange={(e) => setVtuResKind(e.target.value as 'textbook' | 'lecture_notes')}
                  className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                >
                  <option value="textbook">Prescribed Textbook</option>
                  <option value="lecture_notes">Lecturer Notes / Slides</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="vtu-res-title" className="block text-xs font-medium">
                  Resource Title
                </label>
                <input
                  id="vtu-res-title"
                  type="text"
                  value={vtuResTitle}
                  onChange={(e) => setVtuResTitle(e.target.value)}
                  placeholder="e.g., Software Engineering (Pressman) or Module 1 Notes"
                  className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="vtu-res-author" className="block text-xs font-medium">
                  Author / Faculty Name (Optional)
                </label>
                <input
                  id="vtu-res-author"
                  type="text"
                  value={vtuResAuthor}
                  onChange={(e) => setVtuResAuthor(e.target.value)}
                  placeholder="e.g., Roger S. Pressman / Prof. Ananya Rao"
                  className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label htmlFor="vtu-res-file" className="block text-xs font-medium">
                  Select File (.pdf or .pptx)
                </label>
                <input
                  id="vtu-res-file"
                  type="file"
                  accept=".pdf,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                  onChange={(e) => setVtuResFile(e.target.files?.[0] || null)}
                  className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-1.5 text-xs"
                />
              </div>
            </div>

            {vtuResError && (
              <p role="alert" className="text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
                {vtuResError}
              </p>
            )}
            {vtuResResult && (
              <p className="text-xs font-medium text-[#1B5E4B] dark:text-[#34A07D]">
                {vtuResResult}
              </p>
            )}

            <button
              type="submit"
              disabled={vtuResUploading || !vtuResFile}
              className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] disabled:opacity-50"
            >
              {vtuResUploading ? 'Extracting Text & Original Diagrams…' : 'Upload to Subject AI Chatbot'}
            </button>
          </form>

          {/* Owned Resource Table with Class Sharing & Delete */}
          <div className="space-y-3">
            {teacherDocs.map((doc) => (
              <div
                key={doc.id}
                className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                      <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">{doc.subjectCode}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono uppercase">PDF</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{doc.fileSizeLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">SHA-256 {doc.contentHash.slice(0, 12)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {doc.ingestionJob.processedPages}/{doc.ingestionJob.totalPages} pages
                      </span>
                      {doc.ingestionJob.ocrPages > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{doc.ingestionJob.ocrPages} OCR</span>
                        </>
                      )}
                      {doc.studyPack && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                            Study Pack Ready
                          </span>
                        </>
                      )}
                    </div>
                    <h3 className="mt-1 font-editorial text-xl font-medium">{doc.title}</h3>
                    {doc.originalFileName && (
                      <p className="mt-0.5 font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                        {doc.originalFileName}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {doc.ingestionJob.failedPages.length > 0 && (
                      <button
                        type="button"
                        disabled={retryingDocId === doc.id}
                        onClick={() => handleRetryFailedPages(doc.id)}
                        className="rounded-lg border border-[#B45309]/40 px-3 py-1.5 text-xs font-semibold text-[#B45309] dark:text-[#F59E0B] disabled:opacity-50"
                      >
                        {retryingDocId === doc.id
                          ? 'Retrying OCR...'
                          : `Retry ${doc.ingestionJob.failedPages.length} Failed Pages`}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => navigate(`/reader/${doc.id}?view=studypack`)}
                      className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]"
                    >
                      Summary & Quiz
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/reader/${doc.id}`)}
                      className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-semibold"
                    >
                      Open Reader
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${doc.title}`}
                      onClick={() => handleDeleteDocument(doc.id, doc.title)}
                      className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] p-1.5 text-[#57534E] hover:text-[#B91C1C]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-[#E5E2DC] dark:border-[#26292E] pt-3 text-xs">
                  <span className="font-medium text-[#57534E] dark:text-[#A1A1AA]">Authorized Classes:</span>
                  {state.classes.map((cls) => {
                    const checked = doc.sharedClassIds.includes(cls.id);
                    return (
                      <label key={cls.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleClassAccess(doc.id, cls.id, doc.sharedClassIds)}
                          className="accent-[#1B5E4B]"
                        />
                        <span className="font-mono">{cls.code}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ASSIGNMENTS & GRADING WORKBENCH */}
      {activeTab === 'assignments' && (
        <div className="space-y-8">
          <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
            <h1 className="font-editorial text-3xl font-medium">Assignments & Grading</h1>
            <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
              Publish coursework and grade student submissions with structured rubric feedback.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Create Assignment */}
            <form
              onSubmit={handleCreateAssignment}
              className="lg:col-span-5 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-3 h-fit"
            >
              <h2 className="font-editorial text-lg font-medium">Create Assignment</h2>
              <div>
                <label htmlFor="asgn-sub" className="block text-xs font-medium">Subject</label>
                <select
                  id="asgn-sub"
                  value={asgnSubjectId}
                  onChange={(e) => setAsgnSubjectId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                >
                  {state.subjects.map((s) => (
                    <option key={s.id} value={s.id}>{s.code} · {s.title}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="asgn-title" className="block text-xs font-medium">Title</label>
                <input
                  id="asgn-title"
                  type="text"
                  value={asgnTitle}
                  onChange={(e) => setAsgnTitle(e.target.value)}
                  placeholder="e.g., Latch Crabbing Deadlock Analysis"
                  className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                />
                {asgnErrors.title && <p className="mt-1 text-xs text-[#B91C1C]">{asgnErrors.title}</p>}
              </div>
              <div>
                <label htmlFor="asgn-desc" className="block text-xs font-medium">Instructions</label>
                <textarea
                  id="asgn-desc"
                  rows={3}
                  value={asgnDesc}
                  onChange={(e) => setAsgnDesc(e.target.value)}
                  placeholder="Reference required textbook pages and deliverables..."
                  className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                />
                {asgnErrors.description && <p className="mt-1 text-xs text-[#B91C1C]">{asgnErrors.description}</p>}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="asgn-due" className="block text-xs font-medium">Due date</label>
                  <input
                    id="asgn-due"
                    type="date"
                    value={asgnDue}
                    onChange={(e) => setAsgnDue(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="asgn-marks" className="block text-xs font-medium">Max marks</label>
                  <input
                    id="asgn-marks"
                    type="number"
                    min={1}
                    max={500}
                    value={asgnMaxMarks}
                    onChange={(e) => setAsgnMaxMarks(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] py-2 text-xs font-semibold text-white dark:text-[#0D0E10]"
              >
                Publish Assignment
              </button>
            </form>

            {/* Grading Queue */}
            <div className="lg:col-span-7 space-y-4">
              <h2 className="font-editorial text-lg font-medium">Student Submissions ({state.submissions.length})</h2>
              {state.submissions.map((sub) => {
                const asgn = state.assignments.find((a) => a.id === sub.assignmentId);
                const draft = gradeDrafts[sub.id] || {
                  marks: sub.marksAwarded !== undefined ? String(sub.marksAwarded) : '',
                  feedback: sub.feedback || '',
                };
                return (
                  <div
                    key={sub.id}
                    className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                        {sub.studentName} · <span className="font-mono text-[#1B5E4B] dark:text-[#34A07D]">{asgn?.subjectCode}</span>
                      </span>
                      <span className="font-mono text-[#57534E] tabular-nums">
                        {sub.status === 'graded' ? `Graded ${sub.marksAwarded}/${asgn?.maxMarks}` : 'Awaiting Grade'}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-[#57534E]">{asgn?.title}</p>
                    <p className="rounded-lg bg-[#F7F6F2] dark:bg-[#0D0E10] p-3 text-xs leading-relaxed">
                      {sub.submissionText}
                    </p>
                    {(sub.fileName || sub.attachmentUrl) && (
                      <div className="space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[#57534E] dark:text-[#A1A1AA]">
                          <span className="inline-flex items-center gap-1.5 font-mono">
                            <FileText className="h-3.5 w-3.5 text-[#1B5E4B] dark:text-[#34A07D]" />
                            {sub.fileName}
                          </span>
                          {sub.attachmentUrl && (
                            <a
                              href={sub.attachmentUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                            >
                              View {sub.attachmentMimeType === 'application/pdf' ? 'PDF' : 'Image'}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                        {sub.attachmentUrl && sub.attachmentMimeType?.startsWith('image/') && (
                          <img
                            src={sub.attachmentUrl}
                            alt={sub.fileName || 'Student submission attachment'}
                            className="max-h-48 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] object-contain"
                          />
                        )}
                      </div>
                    )}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                      <input
                        type="number"
                        placeholder={`Marks / ${asgn?.maxMarks ?? 20}`}
                        aria-label={`Marks for ${sub.studentName}`}
                        value={draft.marks}
                        onChange={(e) =>
                          setGradeDrafts((prev) => ({ ...prev, [sub.id]: { ...draft, marks: e.target.value } }))
                        }
                        className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 text-xs font-mono"
                      />
                      <input
                        type="text"
                        placeholder="Written feedback..."
                        aria-label={`Feedback for ${sub.studentName}`}
                        value={draft.feedback}
                        onChange={(e) =>
                          setGradeDrafts((prev) => ({ ...prev, [sub.id]: { ...draft, feedback: e.target.value } }))
                        }
                        className="sm:col-span-2 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handleGradeSubmission(sub.id)}
                        className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10]"
                      >
                        Save Grade
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ANNOUNCEMENTS WITH AI INTELLIGENCE */}
      {activeTab === 'announcements' && (
        <div className="space-y-6">
          <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
            <h1 className="font-editorial text-3xl font-medium">Announcements & AI Intelligence</h1>
            <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
              Draft announcements and use AI to suggest priority labels, audience targeting, and concise summaries before publishing.
            </p>
          </div>

          <form
            onSubmit={handlePublishAnnouncement}
            className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-4"
          >
            <input
              type="text"
              value={annTitle}
              onChange={(e) => setAnnTitle(e.target.value)}
              placeholder="Announcement headline..."
              aria-label="Announcement headline"
              className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-sm"
            />
            <textarea
              rows={3}
              value={annBody}
              onChange={(e) => setAnnBody(e.target.value)}
              placeholder="Write full details for your students..."
              aria-label="Announcement body"
              className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <select
                aria-label="Announcement priority"
                value={annPriority}
                onChange={(e) =>
                  setAnnPriority(e.target.value as 'auto' | 'low' | 'medium' | 'critical')
                }
                className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
              >
                <option value="auto">Priority: Auto-Classify (AI)</option>
                <option value="low">Priority: Low</option>
                <option value="medium">Priority: Medium</option>
                <option value="critical">Priority: Critical (Real-Time Push)</option>
              </select>
              <input
                type="text"
                value={annAudience}
                onChange={(e) => setAnnAudience(e.target.value)}
                aria-label="Target audience"
                className="sm:col-span-2 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
              />
            </div>

            {annPriority === 'critical' && (
              <div className="rounded-lg border border-[#B91C1C]/35 bg-[#FEE2E2]/40 dark:bg-[#450A0A]/30 p-3 text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
                <strong>Critical Push Mode:</strong> Publishing will automatically broadcast a live Web Push notification to connected students (+ Telegram / Email if configured in <code>.env</code>).
              </div>
            )}

            {(annSummary || annReason) && (
              <div className="rounded-lg bg-[#E8F2EE]/70 dark:bg-[#1B5E4B]/20 p-3 text-xs space-y-1">
                {annSummary && (
                  <p>
                    <span className="font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                      AI Summary:{' '}
                    </span>
                    <span>{annSummary}</span>
                  </p>
                )}
                {annReason && (
                  <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                    <strong>Classification Reason:</strong> {annReason}
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={aiAssisting}
                onClick={handleAiAnnouncementAssist}
                className="rounded-lg border border-[#1B5E4B] dark:border-[#34A07D] px-4 py-2 text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]"
              >
                {aiAssisting ? 'Analyzing...' : 'AI Suggest Priority & Summary'}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-xs font-semibold text-white dark:text-[#0D0E10]"
              >
                Publish Announcement
              </button>
            </div>
          </form>

          {/* Recent Announcements & Push Telemetry */}
          <div className="divide-y divide-[#E5E2DC] dark:divide-[#26292E] rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A]">
            {state.announcements.slice(0, 6).map((ann) => {
              const pNorm =
                ann.priority === 'critical' || ann.priority === 'urgent'
                  ? 'Critical'
                  : ann.priority === 'medium' || ann.priority === 'important'
                    ? 'Medium'
                    : 'Low';
              return (
                <div key={ann.id} className="p-4 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`font-mono font-semibold uppercase ${
                        pNorm === 'Critical'
                          ? 'text-[#B91C1C] dark:text-[#F87171]'
                          : pNorm === 'Medium'
                            ? 'text-[#B45309] dark:text-[#F59E0B]'
                            : 'text-[#1B5E4B] dark:text-[#34A07D]'
                      }`}
                    >
                      {pNorm}
                    </span>
                    <span className="text-[#57534E] dark:text-[#A1A1AA]">· {ann.targetAudience}</span>
                    {ann.classificationReason && (
                      <span className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                        · {ann.classificationReason}
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-semibold">{ann.title}</p>
                  {ann.pushChannels && ann.pushChannels.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1 text-[11px] font-mono">
                      {ann.pushChannels.map((ch) => (
                        <span
                          key={ch.channel}
                          title={ch.detail}
                          className={`rounded px-2 py-0.5 ${
                            ch.status === 'sent'
                              ? 'bg-[#E8F3EF] text-[#1B5E4B] dark:bg-[#102E25] dark:text-[#34A07D]'
                              : 'bg-[#EFECE5] text-[#57534E] dark:bg-[#1D2025] dark:text-[#A1A1AA]'
                          }`}
                        >
                          {ch.channel}: {ch.status}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* CLASSES & ENROLLED ROSTER */}
      {activeTab === 'roster' && (
        <div className="space-y-6">
          <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
            <h1 className="font-editorial text-3xl font-medium">Classes & Enrolled Students</h1>
            <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
              Active Semester V cohorts assigned to your courses.
            </p>
          </div>
          <div className="overflow-x-auto rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E2DC] dark:border-[#26292E] text-[#57534E]">
                <tr>
                  <th className="px-4 py-3 font-medium">Roll Number</th>
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium">Email</th>
                  <th className="px-4 py-3 font-medium">Section</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                {state.users
                  .filter((u) => u.role === 'student')
                  .map((stu) => (
                    <tr key={stu.id}>
                      <td className="px-4 py-3 font-mono font-medium">{stu.rollOrEmployeeId}</td>
                      <td className="px-4 py-3 text-sm font-medium">{stu.fullName}</td>
                      <td className="px-4 py-3 text-[#57534E] dark:text-[#A1A1AA]">{stu.email}</td>
                      <td className="px-4 py-3 font-mono">{stu.semesterLabel || 'CSE-5A'}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </PortalShell>
  );
};
