import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  Bell,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2, FlaskConical,
  ClipboardList,
  ExternalLink,
  FileSearch,
  FileSpreadsheet,
  FileText,
  FileUp,
  Flame,
  LayoutDashboard,
  MessageSquare,
  Paperclip,
  Repeat2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useCampus } from '../context/CampusContext';
import { canAccessDocument } from '../lib/learningLogic';
import { ExamIntelligenceHub, type ExamIntelligenceTabId } from './ExamIntelligenceHub';
import { LabVivaPracticeView } from './LabVivaPracticeView';
import { PdfUploadModal } from './PdfUploadModal';
import { PortalShell, type NavItem, type NavSection } from './PortalShell';

export const StudentPortal: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { state, currentUser, refreshState, showToast } = useCampus();

  const activeTab = searchParams.get('tab') || 'overview';
  const setActiveTab = (tab: string) => setSearchParams({ tab });

  // Library filters & student PDF textbook upload modal
  const [libSearch, setLibSearch] = useState('');
  const [libCategory, setLibCategory] = useState<'all' | 'textbook' | 'lecture_notes'>('all');
  const [uploadModalOpen, setUploadModalOpen] = useState(false);

  // Assignment submission state
  const [submittingAssignmentId, setSubmittingAssignmentId] = useState<string | null>(null);
  const [submissionText, setSubmissionText] = useState('');
  const [submissionFile, setSubmissionFile] = useState<File | null>(null);
  const [submissionUploading, setSubmissionUploading] = useState(false);

  // Doubt exchange state (anonymous for students)
  const [doubtSubject, setDoubtSubject] = useState('CS501');
  const [doubtTitle, setDoubtTitle] = useState('');
  const [doubtBody, setDoubtBody] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  const authorizedDocs = useMemo(
    () => state.documents.filter((d) => canAccessDocument(currentUser, d)),
    [state.documents, currentUser]
  );

  const filteredDocs = useMemo(() => {
    return authorizedDocs.filter((doc) => {
      const matchesCat = libCategory === 'all' || doc.category === libCategory;
      const q = libSearch.trim().toLowerCase();
      const matchesQ =
        !q ||
        doc.title.toLowerCase().includes(q) ||
        doc.subjectCode.toLowerCase().includes(q) ||
        doc.author.toLowerCase().includes(q);
      return matchesCat && matchesQ;
    });
  }, [authorizedDocs, libCategory, libSearch]);

  const unreadNotifCount = state.notifications.filter((n) => !n.isRead).length;

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: 'library', label: 'Subjects & Library', icon: <BookOpen className="h-4 w-4" /> },
    { id: 'lab-viva', label: 'Lab & Viva Practice', icon: <FlaskConical className="h-4 w-4" /> },
    { id: 'assignments', label: 'Assignments', icon: <ClipboardList className="h-4 w-4" />, badge: state.assignments.length },
    { id: 'doubts', label: 'Doubt Exchange', icon: <MessageSquare className="h-4 w-4" /> },
    { id: 'announcements', label: 'Announcements', icon: <Bell className="h-4 w-4" />, badge: unreadNotifCount },
  ];

  const examIntelligenceNavItems: NavItem[] = [
    {
      id: 'exam-subject',
      label: 'Subject Intelligence',
      icon: <Sparkles className="h-4 w-4" />,
    },
    {
      id: 'exam-pyq',
      label: 'PYQ Explorer',
      icon: <FileSearch className="h-4 w-4" />,
      badge: state.examIntelligence.syncSources.vtu_circle.itemsCount || undefined,
    },
    { id: 'exam-repeated', label: 'Repeated Questions', icon: <Repeat2 className="h-4 w-4" /> },
    { id: 'exam-analytics', label: 'Question Analytics', icon: <BarChart3 className="h-4 w-4" /> },
    { id: 'exam-important', label: 'Important Questions', icon: <Flame className="h-4 w-4" /> },
    {
      id: 'exam-schemes',
      label: 'Scheme of Evaluation',
      icon: <ClipboardCheck className="h-4 w-4" />,
      badge: state.examIntelligence.syncSources.vtu_sync.itemsCount || undefined,
    },
    { id: 'exam-generator', label: 'AI Paper Generator', icon: <FileSpreadsheet className="h-4 w-4" /> },
    { id: 'exam-evaluator', label: 'Answer Evaluator', icon: <FileCheck2 className="h-4 w-4" /> },
    { id: 'exam-planner', label: 'Exam Prep Planner', icon: <CalendarClock className="h-4 w-4" /> },
  ];

  const navSections: NavSection[] = [
    { id: 'academics', items: navItems },
    { id: 'exam-intelligence', title: 'Exam Intelligence', items: examIntelligenceNavItems },
  ];

  const isExamIntelligenceTab = (tab: string): tab is ExamIntelligenceTabId =>
    tab === 'exam-subject' ||
    tab === 'exam-pyq' ||
    tab === 'exam-repeated' ||
    tab === 'exam-analytics' ||
    tab === 'exam-important' ||
    tab === 'exam-schemes' ||
    tab === 'exam-evaluator' ||
    tab === 'exam-generator' ||
    tab === 'exam-planner';

  const handleAssignmentSubmit = async (assignmentId: string) => {
    if (!submissionText.trim() && !submissionFile) {
      showToast('Enter submission notes or attach a PDF / image before submitting.');
      return;
    }
    setSubmissionUploading(true);
    try {
      const formData = new FormData();
      formData.append('studentId', currentUser.id);
      formData.append('submissionText', submissionText.trim());
      if (submissionFile) {
        formData.append('file', submissionFile);
      }

      const res = await fetch(`/api/assignments/${assignmentId}/submit`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Submission failed.');
        return;
      }
      await refreshState();
      setSubmittingAssignmentId(null);
      setSubmissionText('');
      setSubmissionFile(null);
      showToast('Assignment submitted successfully.');
    } catch {
      showToast('Network error while uploading submission.');
    } finally {
      setSubmissionUploading(false);
    }
  };

  const handleCreateDoubt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doubtTitle.trim() || !doubtBody.trim()) {
      showToast('Enter both a doubt title and question details.');
      return;
    }
    const res = await fetch('/api/doubts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subjectCode: doubtSubject,
        title: doubtTitle,
        body: doubtBody,
      }),
    });
    if (res.ok) {
      await refreshState();
      setDoubtTitle('');
      setDoubtBody('');
      showToast('Posted anonymously with AI-suggested textbook reference.');
    }
  };

  const handleReplyDoubt = async (doubtId: string) => {
    const body = (replyDrafts[doubtId] || '').trim();
    if (!body) return;
    const isFaculty = currentUser.role === 'teacher' || currentUser.role === 'admin';
    const res = await fetch(`/api/doubts/${doubtId}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authorName: isFaculty ? currentUser.fullName : 'Anonymous Student',
        authorRole: currentUser.role,
        body,
      }),
    });
    if (res.ok) {
      await refreshState();
      setReplyDrafts((prev) => ({ ...prev, [doubtId]: '' }));
      showToast('Reply added to discussion.');
    }
  };

  return (
    <PortalShell
      portalTitle="Student Portal"
      role="student"
      navItems={navItems}
      navSections={navSections}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      headerAction={
        <button
          type="button"
          onClick={() => navigate('/reader/doc-dbms-internals?page=67')}
          className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3.5 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] transition-colors whitespace-nowrap"
        >
          Resume PDF p.67
        </button>
      }
    >
      {/* OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-10">
          {/* Editorial Welcome & Priority Strip */}
          <div className="flex flex-col gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] pb-6 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA]">
                {currentUser.semesterLabel || 'Semester V · CSE-5A'} · Academic Year 2026–2027
              </p>
              <h1 className="mt-1 font-editorial text-3xl sm:text-4xl font-medium tracking-tight">
                Good morning, {currentUser.fullName.split(' ')[0]}
              </h1>
            </div>
            <div className="flex items-center gap-5 text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
              <span>{state.subjects.length} Enrolled Subjects</span>
              <span aria-hidden="true">·</span>
              <span>{state.assignments.length} Active Assignments</span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
            {/* Left 8 Columns: Attention Queue + Subjects Table */}
            <div className="lg:col-span-8 space-y-10">
              <section aria-labelledby="attention-heading">
                <div className="flex items-center justify-between">
                  <h2 id="attention-heading" className="font-editorial text-xl font-medium">
                    What needs attention next
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('assignments')}
                    className="text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                  >
                    All assignments
                  </button>
                </div>

                <div className="mt-4 divide-y divide-[#E5E2DC] dark:divide-[#26292E] rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A]">
                  {state.assignments.slice(0, 2).map((asgn) => {
                    const mySub = state.submissions.find(
                      (s) => s.assignmentId === asgn.id && s.studentId === currentUser.id
                    );
                    return (
                      <div key={asgn.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                            <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                              {asgn.subjectCode}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">Due {asgn.dueDate}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{asgn.maxMarks} marks</span>
                          </div>
                          <p className="mt-1 text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                            {asgn.title}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          {mySub ? (
                            <span className="text-xs font-medium text-[#1B5E4B] dark:text-[#34A07D]">
                              {mySub.status === 'graded' ? `Graded ${mySub.marksAwarded}/${asgn.maxMarks}` : 'Submitted'}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveTab('assignments');
                                setSubmittingAssignmentId(asgn.id);
                              }}
                              className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-semibold hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] whitespace-nowrap"
                            >
                              Submit work
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Enrolled Subjects Table */}
              <section aria-labelledby="subjects-heading">
                <div className="flex items-center justify-between">
                  <h2 id="subjects-heading" className="font-editorial text-xl font-medium">
                    Enrolled Subjects
                  </h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('library')}
                    className="text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                  >
                    Open Learning Library
                  </button>
                </div>

                <div className="mt-4 overflow-x-auto rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A]">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[#E5E2DC] dark:border-[#26292E] text-xs text-[#57534E] dark:text-[#A1A1AA]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Subject</th>
                        <th className="px-4 py-3 font-medium">Faculty</th>
                        <th className="px-4 py-3 font-medium text-right">Syllabus</th>
                        <th className="px-4 py-3 font-medium text-right">Textbook</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                      {state.subjects.map((sub) => {
                        const doc = authorizedDocs.find((d) => d.subjectId === sub.id);
                        return (
                          <tr key={sub.id} className="hover:bg-[#F7F6F2]/70 dark:hover:bg-[#0D0E10]/50">
                            <td className="px-4 py-3.5">
                              <span className="font-mono text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                                {sub.code}
                              </span>
                              <p className="font-medium text-[#18181B] dark:text-[#F4F4F5]">
                                {sub.title}
                              </p>
                            </td>
                            <td className="px-4 py-3.5 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                              {sub.teacherName}
                            </td>
                            <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums">
                              {sub.progressPercent}%
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              {doc ? (
                                <div className="inline-flex items-center gap-3 justify-end">
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/reader/${doc.id}?view=studypack`)}
                                    className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA] hover:text-[#1B5E4B] hover:underline whitespace-nowrap"
                                  >
                                    Summary &amp; Quiz
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/reader/${doc.id}`)}
                                    className="text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline whitespace-nowrap"
                                  >
                                    Read with AI →
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs text-[#57534E]">—</span>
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

            {/* Right 4 Columns: Announcements + Saved AI Notes */}
            <div className="lg:col-span-4 space-y-8">
              <section aria-labelledby="recent-ann-heading">
                <h2 id="recent-ann-heading" className="font-editorial text-xl font-medium">
                  Campus Announcements
                </h2>
                <div className="mt-4 divide-y divide-[#E5E2DC] dark:divide-[#26292E] border-y border-[#E5E2DC] dark:border-[#26292E]">
                  {state.announcements.slice(0, 3).map((ann) => (
                    <article key={ann.id} className="py-4">
                      <div className="flex items-center gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                        <span
                          className={
                            ann.priority === 'urgent'
                              ? 'font-semibold text-[#B91C1C] dark:text-[#F87171]'
                              : ann.priority === 'important'
                                ? 'font-semibold text-[#B45309] dark:text-[#F59E0B]'
                                : ''
                          }
                        >
                          {ann.priority === 'important' ? 'Important' : ann.priority === 'urgent' ? 'Urgent' : 'Notice'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{ann.targetAudience}</span>
                      </div>
                      <h3 className="mt-1 text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                        {ann.title}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-[#57534E] dark:text-[#A1A1AA]">
                        {ann.aiSummary || ann.body}
                      </p>
                    </article>
                  ))}
                </div>
              </section>

              <section aria-labelledby="saved-notes-heading">
                <h2 id="saved-notes-heading" className="font-editorial text-xl font-medium">
                  Saved AI Explanations
                </h2>
                <div className="mt-4 space-y-3">
                  {state.savedExplanations.slice(0, 3).map((note) => (
                    <div
                      key={note.id}
                      className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4"
                    >
                      <p className="font-mono text-[11px] text-[#1B5E4B] dark:text-[#34A07D] tabular-nums">
                        PDF p.{note.pdfPage}
                        {note.printedLabel ? ` · Printed p.${note.printedLabel}` : ''}
                      </p>
                      <h3 className="mt-1 text-sm font-semibold">{note.title}</h3>
                      <p className="mt-1 line-clamp-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                        {note.content}
                      </p>
                      <button
                        type="button"
                        onClick={() => navigate(`/reader/${note.documentId}?page=${note.pdfPage}`)}
                        className="mt-2.5 text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                      >
                        Jump to page →
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </div>
        </div>
      )}

      {/* SUBJECTS & LEARNING LIBRARY */}
      {activeTab === 'library' && (
        <div className="space-y-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
            <div>
              <h1 className="font-editorial text-3xl font-medium">Learning Library</h1>
              <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
                Class-authorized textbooks and lecture packs indexed for page-aware AI retrieval.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setUploadModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3.5 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] transition-colors whitespace-nowrap"
              >
                <FileUp className="h-3.5 w-3.5" />
                Upload PDF Textbook
              </button>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#57534E]" />
                <input
                  type="search"
                  value={libSearch}
                  onChange={(e) => setLibSearch(e.target.value)}
                  placeholder="Search textbooks..."
                  aria-label="Search learning library"
                  className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] py-2 pl-9 pr-3 text-xs focus:border-[#1B5E4B] focus:outline-none"
                />
              </div>
              <div className="flex rounded-lg bg-[#EFECE5] dark:bg-[#1D2025] p-1">
                {(['all', 'textbook', 'lecture_notes'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setLibCategory(cat)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      libCategory === cat
                        ? 'bg-[#FFFFFF] dark:bg-[#15171A] text-[#18181B] dark:text-[#F4F4F5]'
                        : 'text-[#57534E] dark:text-[#A1A1AA]'
                    }`}
                  >
                    {cat === 'all' ? 'All' : cat === 'textbook' ? 'Textbooks' : 'Notes'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="divide-y divide-[#E5E2DC] dark:divide-[#26292E] rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A]">
            {filteredDocs.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#57534E]">
                No authorized documents match your filter.
              </div>
            ) : (
              filteredDocs.map((doc) => (
                <div key={doc.id} className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                      <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                        {doc.subjectCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{doc.moduleName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{doc.totalPdfPages} PDF pages</span>
                      {doc.figures && doc.figures.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-[#1B5E4B] dark:text-[#34A07D]">
                            {doc.figures.length} original diagrams
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="uppercase font-mono">{doc.fileType}</span>
                    </div>
                    <h2 className="mt-1 font-editorial text-xl font-medium text-[#18181B] dark:text-[#F4F4F5]">
                      {doc.title}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                      {doc.author} · Uploaded by {doc.ownerName}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(`/reader/${doc.id}`)}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] transition-colors whitespace-nowrap shrink-0"
                  >
                    Open in AI Reader
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ASSIGNMENTS */}
      {activeTab === 'assignments' && (
        <div className="space-y-6">
          <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
            <h1 className="font-editorial text-3xl font-medium">Assignments & Submissions</h1>
            <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
              Review grading rubrics, submit coursework, and track faculty feedback.
            </p>
          </div>

          <div className="space-y-5">
            {state.assignments.map((asgn) => {
              const mySub = state.submissions.find(
                (s) => s.assignmentId === asgn.id && s.studentId === currentUser.id
              );
              const isExpanded = submittingAssignmentId === asgn.id;

              return (
                <article
                  key={asgn.id}
                  className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                        <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                          {asgn.subjectCode}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">Due {asgn.dueDate}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{asgn.maxMarks} marks</span>
                        <span aria-hidden="true">·</span>
                        <span>{asgn.teacherName}</span>
                      </div>
                      <h2 className="mt-1.5 font-editorial text-xl font-medium">{asgn.title}</h2>
                      <p className="mt-2 text-sm leading-relaxed text-[#57534E] dark:text-[#A1A1AA]">
                        {asgn.description}
                      </p>
                    </div>

                    <div className="shrink-0">
                      {mySub?.status === 'graded' ? (
                        <span className="font-mono text-sm font-semibold text-[#1B5E4B] dark:text-[#34A07D] tabular-nums">
                          {mySub.marksAwarded} / {asgn.maxMarks} Graded
                        </span>
                      ) : mySub ? (
                        <span className="text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                          Submitted (v{mySub.version})
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSubmittingAssignmentId(isExpanded ? null : asgn.id)}
                          className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3.5 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] whitespace-nowrap"
                        >
                          {isExpanded ? 'Cancel' : 'Upload Submission'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Rubric Breakdown */}
                  <div className="mt-4 border-t border-[#E5E2DC] dark:border-[#26292E] pt-3">
                    <p className="text-xs font-semibold text-[#57534E] dark:text-[#A1A1AA]">Grading Rubric</p>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
                      {asgn.rubric.map((r) => (
                        <div key={r.criterion} className="flex items-center justify-between border-b border-[#E5E2DC]/60 dark:border-[#26292E] pb-1">
                          <span className="text-[#18181B] dark:text-[#F4F4F5]">{r.criterion}</span>
                          <span className="font-mono text-[#57534E] tabular-nums">{r.maxPoints} pts</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {mySub && (
                    <div className="mt-4 rounded-lg bg-[#F7F6F2] dark:bg-[#0D0E10] p-3.5 text-xs space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                          Your Submission · {mySub.fileName}
                        </p>
                        {mySub.attachmentUrl && (
                          <a
                            href={mySub.attachmentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                          >
                            View {mySub.attachmentMimeType === 'application/pdf' ? 'PDF' : 'Image'}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                      {mySub.attachmentUrl && mySub.attachmentMimeType?.startsWith('image/') && (
                        <img
                          src={mySub.attachmentUrl}
                          alt={mySub.fileName || 'Submitted attachment'}
                          className="max-h-48 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] object-contain"
                        />
                      )}
                      <p className="text-[#57534E] dark:text-[#A1A1AA]">{mySub.submissionText}</p>
                      {mySub.feedback && (
                        <p className="border-t border-[#E5E2DC] dark:border-[#26292E] pt-2 text-[#1B5E4B] dark:text-[#34A07D]">
                          Faculty Feedback: {mySub.feedback}
                        </p>
                      )}
                    </div>
                  )}

                  {isExpanded && (
                    <div className="mt-4 space-y-3 border-t border-[#E5E2DC] dark:border-[#26292E] pt-4">
                      <div>
                        <label className="block text-xs font-medium" htmlFor={`sub-file-${asgn.id}`}>
                          Attach PDF or Image (optional · PDF, PNG, JPG, WEBP up to 20 MB)
                        </label>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <label
                            htmlFor={`sub-file-${asgn.id}`}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-[#1B5E4B]/50 dark:border-[#34A07D]/50 bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
                          >
                            <Paperclip className="h-3.5 w-3.5 text-[#1B5E4B] dark:text-[#34A07D]" />
                            <span>{submissionFile ? 'Change File' : 'Choose PDF or Image'}</span>
                          </label>
                          <input
                            id={`sub-file-${asgn.id}`}
                            type="file"
                            accept=".pdf,application/pdf,image/png,image/jpeg,image/webp"
                            onChange={(e) => setSubmissionFile(e.target.files?.[0] || null)}
                            className="sr-only"
                          />
                          {submissionFile && (
                            <div className="inline-flex items-center gap-2 rounded-lg bg-[#E8F2EE] dark:bg-[#1B5E4B]/25 px-2.5 py-1.5 text-xs text-[#1B5E4B] dark:text-[#34A07D]">
                              <FileText className="h-3.5 w-3.5" />
                              <span className="max-w-[220px] truncate font-medium">
                                {submissionFile.name}
                              </span>
                              <span className="font-mono text-[11px] opacity-80">
                                ({(submissionFile.size / 1024).toFixed(0)} KB)
                              </span>
                              <button
                                type="button"
                                onClick={() => setSubmissionFile(null)}
                                aria-label="Remove selected file"
                                className="hover:opacity-75"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-medium" htmlFor={`sub-text-${asgn.id}`}>
                          Submission notes / solution summary
                        </label>
                        <textarea
                          id={`sub-text-${asgn.id}`}
                          rows={3}
                          value={submissionText}
                          onChange={(e) => setSubmissionText(e.target.value)}
                          placeholder="Summarize your implementation, benchmark results, or written answer..."
                          className="mt-1 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={submissionUploading}
                        onClick={() => handleAssignmentSubmit(asgn.id)}
                        className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] disabled:opacity-60"
                      >
                        {submissionUploading ? 'Uploading...' : 'Confirm Submission'}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* CAMPUS DOUBT EXCHANGE (ANONYMOUS) */}
      {activeTab === 'doubts' && (
        <div className="space-y-8">
          <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
            <h1 className="font-editorial text-3xl font-medium">Campus Doubt Exchange</h1>
            <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
              Ask academic questions anonymously and receive automatic textbook citations alongside peer and verified faculty answers.
            </p>
          </div>

          <form
            onSubmit={handleCreateDoubt}
            className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Ask a new academic doubt</h2>
              <span className="text-[11px] font-medium text-[#1B5E4B] dark:text-[#34A07D]">
                Anonymous Posting · Your name is hidden
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <select
                aria-label="Subject for doubt"
                value={doubtSubject}
                onChange={(e) => setDoubtSubject(e.target.value)}
                className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
              >
                {state.subjects.map((s) => (
                  <option key={s.id} value={s.code}>
                    {s.code} · {s.title}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={doubtTitle}
                onChange={(e) => setDoubtTitle(e.target.value)}
                placeholder="Concise question title..."
                aria-label="Doubt title"
                className="sm:col-span-3 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
              />
            </div>
            <textarea
              rows={2}
              value={doubtBody}
              onChange={(e) => setDoubtBody(e.target.value)}
              placeholder="Explain what concept or textbook page is unclear..."
              aria-label="Doubt details"
              className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
            />
            <button
              type="submit"
              className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-xs font-semibold text-white dark:text-[#0D0E10]"
            >
              Post Anonymously
            </button>
          </form>

          <div className="space-y-4">
            {state.doubts.map((d) => (
              <article
                key={d.id}
                className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                  <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">{d.subjectCode}</span>
                  <span aria-hidden="true">·</span>
                  <span>Asked by Anonymous Student</span>
                  <span aria-hidden="true">·</span>
                  <span>{d.isResolved ? 'Verified Answer' : 'Open Discussion'}</span>
                </div>
                <h3 className="mt-1.5 font-editorial text-lg font-medium">{d.title}</h3>
                <p className="mt-1.5 text-sm text-[#57534E] dark:text-[#A1A1AA]">{d.body}</p>

                {d.aiSuggestedCitation && (
                  <div className="mt-3 flex flex-col gap-1 rounded-lg bg-[#F7F6F2] dark:bg-[#0D0E10] p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <span className="font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                        AI Textbook Reference · PDF p.{d.aiSuggestedCitation.pdfPage}
                      </span>
                      <p className="mt-0.5 text-[#57534E] dark:text-[#A1A1AA]">{d.aiSuggestedCitation.excerpt}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        navigate(`/reader/${d.aiSuggestedCitation!.documentId}?page=${d.aiSuggestedCitation!.pdfPage}`)
                      }
                      className="font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline whitespace-nowrap shrink-0"
                    >
                      Verify page →
                    </button>
                  </div>
                )}

                {d.replies.length > 0 && (
                  <div className="mt-4 space-y-2 border-t border-[#E5E2DC] dark:border-[#26292E] pt-3">
                    {d.replies.map((rep) => (
                      <div key={rep.id} className="text-xs">
                        <div className="flex items-center gap-1.5 font-semibold">
                          <span>{rep.isVerified ? rep.authorName : 'Anonymous Student'}</span>
                          {rep.isVerified && (
                            <span className="inline-flex items-center gap-1 text-[#1B5E4B] dark:text-[#34A07D]">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Faculty Verified
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[#57534E] dark:text-[#A1A1AA] leading-relaxed">{rep.body}</p>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-4 flex gap-2">
                  <input
                    type="text"
                    value={replyDrafts[d.id] || ''}
                    onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [d.id]: e.target.value }))}
                    placeholder="Add an anonymous peer reply..."
                    aria-label={`Reply to ${d.title}`}
                    className="flex-1 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => handleReplyDoubt(d.id)}
                    className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-semibold hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
                  >
                    Reply
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {/* ANNOUNCEMENTS & NOTIFICATIONS */}
      {activeTab === 'announcements' && (
        <div className="space-y-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
            <div>
              <h1 className="font-editorial text-3xl font-medium">Announcements & Notifications</h1>
              <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
                Course updates, exam schedules, and Critical real-time push alerts targeted to your classes.
              </p>
            </div>
            {typeof Notification !== 'undefined' && (
              <button
                type="button"
                onClick={async () => {
                  const perm = await Notification.requestPermission();
                  showToast(
                    perm === 'granted'
                      ? 'Desktop Web Push enabled for Critical announcements!'
                      : 'Browser notification permission not granted (in-app alerts remain active).'
                  );
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B5E4B] dark:border-[#34A07D] px-3 py-1.5 text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D] whitespace-nowrap shrink-0"
              >
                <Bell className="h-3.5 w-3.5" />
                {Notification.permission === 'granted' ? 'Web Push Active' : 'Enable Desktop Web Push'}
              </button>
            )}
          </div>
          <div className="divide-y divide-[#E5E2DC] dark:divide-[#26292E] rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A]">
            {state.announcements.map((ann) => {
              const pNorm =
                ann.priority === 'critical' || ann.priority === 'urgent'
                  ? 'Critical'
                  : ann.priority === 'medium' || ann.priority === 'important'
                    ? 'Medium'
                    : 'Low';
              return (
                <article key={ann.id} className="p-5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                    <span
                      className={`font-semibold uppercase ${
                        pNorm === 'Critical'
                          ? 'text-[#B91C1C] dark:text-[#F87171]'
                          : pNorm === 'Medium'
                            ? 'text-[#B45309] dark:text-[#F59E0B]'
                            : 'text-[#1B5E4B] dark:text-[#34A07D]'
                      }`}
                    >
                      {pNorm}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{ann.targetAudience}</span>
                    <span aria-hidden="true">·</span>
                    <span>{ann.authorName}</span>
                  </div>
                  <h2 className="mt-1.5 font-editorial text-xl font-medium">{ann.title}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#57534E] dark:text-[#A1A1AA]">
                    {ann.body}
                  </p>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {activeTab === 'lab-viva' && <LabVivaPracticeView />}
      {/* EXAM INTELLIGENCE MODULE (Standalone Student Section) */}
      {isExamIntelligenceTab(activeTab) && (
        <ExamIntelligenceHub
          activePage={activeTab}
          onSelectPage={(next) => setActiveTab(next)}
        />
      )}

      <PdfUploadModal
        open={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        onUploaded={(uploaded) => {
          setUploadModalOpen(false);
          navigate(`/reader/${uploaded.document.id}?page=1`);
        }}
      />
    </PortalShell>
  );
};
