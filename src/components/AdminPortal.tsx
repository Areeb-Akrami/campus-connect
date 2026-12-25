import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpen,
  Building2,
  Check,
  Database,
  FileText,
  Layers,
  LayoutDashboard,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Trash2,
  Upload,
  UserX,
  Users,
} from 'lucide-react';
import { useCampus } from '../context/CampusContext';
import { PortalShell, type NavItem } from './PortalShell';
import type {
  ExamCatalogSyncMode,
  ExamSourceProvider,
  ExamSyncHistoryEntry,
  SourcePipelineStats,
} from '../types/campus';

interface AdminExamDashboardData {
  stats: {
    vtu_circle: SourcePipelineStats;
    vtu_sync: SourcePipelineStats;
  };
  failedDownloads: Array<{
    id: string;
    source: ExamSourceProvider;
    sourceLabel: 'VTU Circle' | 'VTU Sync';
    subjectCode: string;
    title: string;
    examSession: string;
    reason: string;
    originalPdfUrl: string;
  }>;
  syncHistory: ExamSyncHistoryEntry[];
}

export const AdminPortal: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { state, currentUser, refreshState, showToast } = useCampus();

  const activeTab = searchParams.get('tab') || 'overview';
  const setActiveTab = (tab: string) => setSearchParams({ tab });

  const [userFilter, setUserFilter] = useState<'all' | 'pending_verification' | 'teacher' | 'student'>('all');

  // New department form
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');
  const [deptBranch, setDeptBranch] = useState('');
  const [deptHead, setDeptHead] = useState('');

  // Subject management & bulk upload
  const [subjectFormMode, setSubjectFormMode] = useState<'single' | 'bulk'>('single');
  const [subCode, setSubCode] = useState('');
  const [subTitle, setSubTitle] = useState('');
  const [subDeptId, setSubDeptId] = useState(state.departments[0]?.id || 'dept-cse');
  const [subSemester, setSubSemester] = useState(5);
  const [subCredits, setSubCredits] = useState(4);
  const [subTeacherId, setSubTeacherId] = useState(
    state.users.find((u) => u.role === 'teacher' && u.status === 'active')?.id || 'teacher-arjun'
  );
  const [subDescription, setSubDescription] = useState('');
  const [subModules, setSubModules] = useState('');
  const [bulkSubjectText, setBulkSubjectText] = useState('');
  const [submittingSubject, setSubmittingSubject] = useState(false);

  // Platform settings draft
  const [genModel, setGenModel] = useState(state.settings.generationModel);
  const [embedModel, setEmbedModel] = useState(state.settings.embeddingModel);
  const [ocrEngine, setOcrEngine] = useState(state.settings.ocrEngine);
  const [vectorHealth, setVectorHealth] = useState<{
    configured: boolean;
    online: boolean;
    collection: string;
    pointCount?: number;
    error?: string;
  } | null>(null);
  const [syncingVectors, setSyncingVectors] = useState(false);

  // Admin-only VTU Circle / VTU Sync pipeline dashboard state
  const [examDashboard, setExamDashboard] = useState<AdminExamDashboardData | null>(null);
  const [loadingExamDash, setLoadingExamDash] = useState(false);
  const [activeSyncAction, setActiveSyncAction] = useState<string | null>(null);

  const loadExamDashboard = useCallback(async () => {
    if (currentUser.role !== 'admin') return;
    try {
      const res = await fetch(
        `/api/admin/exam-intelligence/dashboard?actorId=${encodeURIComponent(currentUser.id)}`
      );
      if (res.ok) {
        const data = (await res.json()) as AdminExamDashboardData;
        setExamDashboard(data);
      }
    } catch {
      // Ignore transient poll errors
    } finally {
      setLoadingExamDash(false);
    }
  }, [currentUser.id, currentUser.role]);

  useEffect(() => {
    if (activeTab !== 'settings') return;
    fetch('/api/vectors/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setVectorHealth(data);
      })
      .catch(() => undefined);
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== 'exam-sources' || currentUser.role !== 'admin') return;
    setLoadingExamDash(true);
    void loadExamDashboard();
  }, [activeTab, currentUser.role, loadExamDashboard]);

  // Poll live while any background verification worker is active
  const anyWorkerActive = Boolean(
    examDashboard?.stats.vtu_circle.syncInProgress ||
      examDashboard?.stats.vtu_sync.syncInProgress
  );

  useEffect(() => {
    if (activeTab !== 'exam-sources' || !anyWorkerActive) return;
    const timer = setInterval(() => {
      void loadExamDashboard();
    }, 3000);
    return () => clearInterval(timer);
  }, [activeTab, anyWorkerActive, loadExamDashboard]);

  const pendingTeachers = state.users.filter((u) => u.status === 'pending_verification');
  const totalIndexedPages = state.documents.reduce(
    (sum, d) => sum + d.ingestionJob.processedPages,
    0
  );

  const filteredUsers = state.users.filter((u) => {
    if (userFilter === 'all') return true;
    if (userFilter === 'pending_verification') return u.status === 'pending_verification';
    return u.role === userFilter;
  });

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: 'users', label: 'Users & Verification', icon: <Users className="h-4 w-4" />, badge: pendingTeachers.length },
    { id: 'structure', label: 'Academic Structure', icon: <Building2 className="h-4 w-4" /> },
    { id: 'exam-sources', label: 'Exam Sources & Sync', icon: <Database className="h-4 w-4" /> },
    { id: 'audit', label: 'Audit Logs', icon: <FileText className="h-4 w-4" /> },
    { id: 'settings', label: 'Platform Settings', icon: <Settings className="h-4 w-4" /> },
  ];

  const handleUpdateUser = async (userId: string, status: 'active' | 'suspended') => {
    const res = await fetch(`/api/admin/users/${userId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actorId: currentUser.id, status }),
    });
    if (res.ok) {
      await refreshState();
      showToast(status === 'active' ? 'Account verified and activated.' : 'Account suspended.');
    }
  };

  const handleAddDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deptCode.trim() || !deptName.trim()) {
      showToast('Enter both department code and name.');
      return;
    }
    const res = await fetch('/api/admin/departments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actorId: currentUser.id,
        code: deptCode,
        name: deptName,
        branch: deptBranch,
        headName: deptHead,
      }),
    });
    if (res.ok) {
      await refreshState();
      setDeptCode('');
      setDeptName('');
      setDeptBranch('');
      setDeptHead('');
      showToast('Created new academic department and logged audit event.');
    }
  };

  const parseBulkSubjectsInput = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return [];

    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        const list: unknown[] = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.subjects)
            ? parsed.subjects
            : [parsed];
        return list
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item) => ({
            code: String(item.code || ''),
            title: String(item.title || item.name || ''),
            semesterNumber: Number(item.semesterNumber ?? item.semester) || 5,
            credits: Number(item.credits) || 4,
            departmentCode: String(item.departmentCode || item.department || item.departmentId || ''),
            teacherName: String(item.teacherName || item.teacher || ''),
            description: String(item.description || ''),
            modules:
              typeof item.modules === 'string' || Array.isArray(item.modules)
                ? item.modules
                : '',
          }));
      } catch {
        return [];
      }
    }

    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const rows: Array<{
      code: string;
      title: string;
      semesterNumber: number;
      credits: number;
      departmentCode: string;
      teacherName: string;
      description: string;
      modules: string;
    }> = [];

    for (let i = 0; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => c.trim().replace(/^["']|["']$/g, ''));
      if (i === 0 && cols[0]?.toLowerCase() === 'code' && cols[1]?.toLowerCase().includes('title')) {
        continue;
      }
      if (!cols[0] || !cols[1]) continue;
      rows.push({
        code: cols[0],
        title: cols[1],
        semesterNumber: Number(cols[2]) || 5,
        credits: Number(cols[3]) || 4,
        departmentCode: cols[4] || '',
        teacherName: cols[5] || '',
        description: cols[6] || '',
        modules: cols[7] || '',
      });
    }
    return rows;
  };

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subCode.trim() || !subTitle.trim()) {
      showToast('Enter both subject code and title.');
      return;
    }
    setSubmittingSubject(true);
    try {
      const selectedTeacher = state.users.find((u) => u.id === subTeacherId);
      const res = await fetch('/api/admin/subjects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actorId: currentUser.id,
          code: subCode,
          title: subTitle,
          departmentId: subDeptId,
          semesterNumber: subSemester,
          credits: subCredits,
          teacherId: subTeacherId,
          teacherName: selectedTeacher?.fullName || '',
          description: subDescription,
          modules: subModules,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Unable to add subject.');
        return;
      }
      await refreshState();
      setSubCode('');
      setSubTitle('');
      setSubDescription('');
      setSubModules('');
      showToast(`Added subject ${data.subject.code} — ${data.subject.title}.`);
    } finally {
      setSubmittingSubject(false);
    }
  };

  const handleBulkFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setBulkSubjectText(text);
    e.target.value = '';
  };

  const handleBulkUploadSubjects = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseBulkSubjectsInput(bulkSubjectText);
    if (parsed.length === 0) {
      showToast('Paste CSV rows (code, title) or valid JSON array first.');
      return;
    }
    setSubmittingSubject(true);
    try {
      const res = await fetch('/api/admin/subjects/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actorId: currentUser.id,
          subjects: parsed,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'No new subjects could be uploaded.');
        return;
      }
      await refreshState();
      setBulkSubjectText('');
      const skippedNote =
        data.skipped?.length > 0 ? ` (${data.skipped.length} skipped as duplicates)` : '';
      showToast(`Uploaded ${data.added.length} subject(s)${skippedNote}.`);
    } finally {
      setSubmittingSubject(false);
    }
  };

  const handleDeleteSubject = async (subjectId: string, code: string) => {
    const res = await fetch(
      `/api/admin/subjects/${encodeURIComponent(subjectId)}?actorId=${encodeURIComponent(currentUser.id)}`,
      { method: 'DELETE' }
    );
    if (res.ok) {
      await refreshState();
      showToast(`Removed subject ${code}.`);
    } else {
      const data = await res.json().catch(() => ({}));
      showToast(data.error || 'Unable to remove subject.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/admin/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actorId: currentUser.id,
        settings: {
          generationModel: genModel,
          embeddingModel: embedModel,
          ocrEngine,
        },
      }),
    });
    if (res.ok) {
      await refreshState();
      showToast('Saved platform AI and ingestion settings.');
    }
  };

  const handleRunCatalogSync = async (
    target: ExamSourceProvider | 'all',
    mode: ExamCatalogSyncMode
  ) => {
    const actionKey = `${target}:${mode}`;
    setActiveSyncAction(actionKey);
    try {
      const res = await fetch('/api/admin/exam-intelligence/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actorId: currentUser.id,
          target,
          mode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Exam source synchronization failed.');
        return;
      }
      if (data.dashboard) {
        setExamDashboard(data.dashboard as AdminExamDashboardData);
      } else {
        await loadExamDashboard();
      }
      await refreshState();
      showToast(data.result?.message || 'Synchronized exam archive and recorded audit entry.');
    } finally {
      setActiveSyncAction(null);
    }
  };

  return (
    <PortalShell
      portalTitle="Administrator Portal"
      role="admin"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      headerAction={
        pendingTeachers.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              setUserFilter('pending_verification');
              setActiveTab('users');
            }}
            className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3.5 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10] whitespace-nowrap"
          >
            {pendingTeachers.length} Pending Faculty
          </button>
        ) : undefined
      }
    >
      {/* INSTITUTIONAL OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-8">
          <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-6">
            <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA]">
              Institutional Governance · Academic Year 2026–2027
            </p>
            <h1 className="mt-1 font-editorial text-3xl sm:text-4xl font-medium">
              Campus Operations Console
            </h1>
          </div>

          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[
              { label: 'Total Accounts', value: String(state.users.length), note: `${pendingTeachers.length} pending review` },
              { label: 'Departments & Subjects', value: `${state.departments.length} / ${state.subjects.length}`, note: `${state.subjects.length} subjects · ${state.classes.length} classes` },
              { label: 'Indexed Corpus', value: totalIndexedPages.toLocaleString(), note: 'PDF pages in RAG' },
              { label: 'Audit Events', value: String(state.auditLogs.length), note: 'Immutable log' },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4"
              >
                <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">{stat.label}</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums">{stat.value}</p>
                <p className="mt-1 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">{stat.note}</p>
              </div>
            ))}
          </div>

          {/* Pending Faculty Verification Action List */}
          <section className="space-y-3">
            <h2 className="font-editorial text-xl font-medium">Teacher Verification Queue</h2>
            <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
              {pendingTeachers.length === 0 ? (
                <div className="p-6 text-sm text-[#57534E] dark:text-[#A1A1AA] flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#1B5E4B] dark:text-[#34A07D]" />
                  All faculty accounts are verified. Students can register with an invitation. Faculty registrations require approval.
                </div>
              ) : (
                pendingTeachers.map((u) => (
                  <div key={u.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-semibold">{u.fullName}</p>
                      <p className="text-xs text-[#57534E] dark:text-[#A1A1AA] font-mono">
                        {u.email} · {u.rollOrEmployeeId}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleUpdateUser(u.id, 'active')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3.5 py-1.5 text-xs font-semibold text-white dark:text-[#0D0E10]"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Verify & Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => handleUpdateUser(u.id, 'suspended')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-medium text-[#B91C1C]"
                      >
                        <UserX className="h-3.5 w-3.5" />
                        Suspend
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* USER MANAGEMENT & VERIFICATION */}
      {activeTab === 'users' && (
        <div className="space-y-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
            <div>
              <h1 className="font-editorial text-3xl font-medium">Users & Role Verification</h1>
              <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
                Approve faculty credentials and manage account status across departments.
              </p>
            </div>
            <div className="flex rounded-lg bg-[#EFECE5] dark:bg-[#1D2025] p-1">
              {([
                { id: 'all', label: 'All' },
                { id: 'pending_verification', label: 'Pending' },
                { id: 'teacher', label: 'Teachers' },
                { id: 'student', label: 'Students' },
              ] as const).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setUserFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    userFilter === tab.id
                      ? 'bg-[#FFFFFF] dark:bg-[#15171A] text-[#18181B] dark:text-[#F4F4F5]'
                      : 'text-[#57534E] dark:text-[#A1A1AA]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E2DC] dark:border-[#26292E] text-[#57534E]">
                <tr>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">ID</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Governance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                {filteredUsers.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3.5">
                      <p className="text-sm font-medium">{u.fullName}</p>
                      <p className="text-[#57534E] dark:text-[#A1A1AA]">{u.email}</p>
                    </td>
                    <td className="px-4 py-3.5 font-mono">{u.rollOrEmployeeId}</td>
                    <td className="px-4 py-3.5 capitalize font-medium">{u.role}</td>
                    <td className="px-4 py-3.5">
                      <span
                        className={
                          u.status === 'active'
                            ? 'font-medium text-[#1B5E4B] dark:text-[#34A07D]'
                            : u.status === 'pending_verification'
                              ? 'font-medium text-[#B45309] dark:text-[#F59E0B]'
                              : 'font-medium text-[#B91C1C] dark:text-[#F87171]'
                        }
                      >
                        {u.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      {u.role !== 'admin' && (
                        u.status !== 'active' ? (
                          <button
                            type="button"
                            onClick={() => handleUpdateUser(u.id, 'active')}
                            className="font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                          >
                            Approve / Activate
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleUpdateUser(u.id, 'suspended')}
                            className="font-medium text-[#B91C1C] hover:underline"
                          >
                            Suspend
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ACADEMIC STRUCTURE */}
      {activeTab === 'structure' && (
        <div className="space-y-10">
          <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
            <h1 className="font-editorial text-3xl font-medium">Academic Structure</h1>
            <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
              Configure engineering departments, branches, active classes, and semester subjects.
            </p>
          </div>

          {/* SEMESTER SUBJECTS (SINGLE ADD + BULK CSV/JSON UPLOAD) */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-[#1B5E4B] dark:text-[#34A07D]" />
                <h2 className="font-editorial text-xl font-medium">
                  Semester Subjects ({state.subjects.length})
                </h2>
              </div>
              <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                Subjects added here immediately appear in Teacher Textbook Upload, Assignments, and Student Portals.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="lg:col-span-7 overflow-x-auto rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] h-fit">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E5E2DC] dark:border-[#26292E] text-[#57534E]">
                    <tr>
                      <th className="px-4 py-3 font-medium">Code</th>
                      <th className="px-4 py-3 font-medium">Subject & Modules</th>
                      <th className="px-4 py-3 font-medium">Sem / Credits</th>
                      <th className="px-4 py-3 font-medium">Faculty</th>
                      <th className="px-4 py-3 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                    {state.subjects.map((sub) => {
                      const dept = state.departments.find((d) => d.id === sub.departmentId);
                      return (
                        <tr key={sub.id}>
                          <td className="px-4 py-3.5 align-top">
                            <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                              {sub.code}
                            </span>
                            {dept && (
                              <p className="mt-0.5 text-[10px] font-mono text-[#57534E] dark:text-[#A1A1AA]">
                                {dept.code}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3.5">
                            <p className="text-sm font-medium">{sub.title}</p>
                            <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA] line-clamp-1">
                              {sub.description}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 font-mono whitespace-nowrap tabular-nums">
                            Sem {sub.semesterNumber} · {sub.credits} Cr
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">{sub.teacherName}</td>
                          <td className="px-4 py-3.5 text-right">
                            <button
                              type="button"
                              onClick={() => void handleDeleteSubject(sub.id, sub.code)}
                              title={`Remove ${sub.code}`}
                              aria-label={`Remove ${sub.code}`}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[#B91C1C] hover:bg-[#B91C1C]/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="lg:col-span-5 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-4 h-fit">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-editorial text-lg font-medium">Add / Upload Subjects</h3>
                  <div className="flex rounded-lg bg-[#EFECE5] dark:bg-[#1D2025] p-0.5 text-[11px] font-medium">
                    <button
                      type="button"
                      onClick={() => setSubjectFormMode('single')}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
                        subjectFormMode === 'single'
                          ? 'bg-[#FFFFFF] dark:bg-[#15171A] text-[#18181B] dark:text-[#F4F4F5]'
                          : 'text-[#57534E] dark:text-[#A1A1AA]'
                      }`}
                    >
                      <Plus className="h-3 w-3" />
                      Single
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubjectFormMode('bulk')}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
                        subjectFormMode === 'bulk'
                          ? 'bg-[#FFFFFF] dark:bg-[#15171A] text-[#18181B] dark:text-[#F4F4F5]'
                          : 'text-[#57534E] dark:text-[#A1A1AA]'
                      }`}
                    >
                      <Upload className="h-3 w-3" />
                      Bulk CSV / JSON
                    </button>
                  </div>
                </div>

                {subjectFormMode === 'single' ? (
                  <form onSubmit={handleAddSubject} className="space-y-3">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      <input
                        type="text"
                        value={subCode}
                        onChange={(e) => setSubCode(e.target.value)}
                        placeholder="Code (e.g. BCS504)"
                        aria-label="Subject code"
                        className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-mono"
                      />
                      <input
                        type="text"
                        value={subTitle}
                        onChange={(e) => setSubTitle(e.target.value)}
                        placeholder="Subject Title (e.g. Software Engineering)"
                        aria-label="Subject title"
                        className="sm:col-span-2 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      <select
                        value={subDeptId}
                        onChange={(e) => setSubDeptId(e.target.value)}
                        aria-label="Subject department"
                        className="col-span-2 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                      >
                        {state.departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.code} — {d.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={subSemester}
                        onChange={(e) => setSubSemester(Number(e.target.value))}
                        aria-label="Semester number"
                        title="Semester"
                        placeholder="Sem"
                        className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-mono"
                      />
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={subCredits}
                        onChange={(e) => setSubCredits(Number(e.target.value))}
                        aria-label="Subject credits"
                        title="Credits"
                        placeholder="Credits"
                        className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-mono"
                      />
                    </div>

                    <select
                      value={subTeacherId}
                      onChange={(e) => setSubTeacherId(e.target.value)}
                      aria-label="Assigned faculty"
                      className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                    >
                      {state.users
                        .filter((u) => u.role === 'teacher')
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            Faculty: {t.fullName}
                          </option>
                        ))}
                    </select>

                    <input
                      type="text"
                      value={subDescription}
                      onChange={(e) => setSubDescription(e.target.value)}
                      placeholder="Short syllabus description (optional)"
                      aria-label="Subject description"
                      className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                    />

                    <input
                      type="text"
                      value={subModules}
                      onChange={(e) => setSubModules(e.target.value)}
                      placeholder="Modules comma-separated (optional, e.g. Agile, SDLC, Testing)"
                      aria-label="Subject modules"
                      className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                    />

                    <button
                      type="submit"
                      disabled={submittingSubject}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] py-2 text-xs font-semibold text-white dark:text-[#0D0E10] disabled:opacity-55"
                    >
                      {submittingSubject ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                      Add Subject
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleBulkUploadSubjects} className="space-y-3">
                    <label className="flex cursor-pointer items-center justify-between rounded-lg border border-dashed border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2.5 text-xs hover:border-[#1B5E4B]">
                      <span className="text-[#57534E] dark:text-[#A1A1AA]">
                        Choose a <span className="font-mono">.csv</span> or <span className="font-mono">.json</span> file
                      </span>
                      <span className="rounded bg-[#EFECE5] dark:bg-[#1D2025] px-2 py-1 font-medium text-[#18181B] dark:text-[#F4F4F5]">
                        Browse File
                      </span>
                      <input
                        type="file"
                        accept=".csv,.json,text/csv,application/json"
                        onChange={(e) => void handleBulkFilePick(e)}
                        className="sr-only"
                      />
                    </label>

                    <textarea
                      rows={5}
                      value={bulkSubjectText}
                      onChange={(e) => setBulkSubjectText(e.target.value)}
                      placeholder={`Paste CSV lines (code, title, semester, credits, dept):\nBCS501, Software Engineering & Project Management, 5, 4, CSE\nBCS504, Theory of Computation, 5, 4, CSE\nBCS515B, Artificial Intelligence, 5, 3, CSE`}
                      aria-label="Bulk subjects CSV or JSON"
                      className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-[11px] font-mono"
                    />

                    <div className="flex items-center justify-between text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                      <span>
                        Detected:{' '}
                        <strong className="font-mono text-[#18181B] dark:text-[#F4F4F5]">
                          {parseBulkSubjectsInput(bulkSubjectText).length}
                        </strong>{' '}
                        subject(s)
                      </span>
                      <span>Format: code, title, sem, credits, dept</span>
                    </div>

                    <button
                      type="submit"
                      disabled={submittingSubject}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] py-2 text-xs font-semibold text-white dark:text-[#0D0E10] disabled:opacity-55"
                    >
                      {submittingSubject ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" />
                      )}
                      Upload Subjects
                    </button>
                  </form>
                )}
              </div>
            </div>
          </section>

          {/* ENGINEERING DEPARTMENTS */}
          <section className="space-y-4">
            <h2 className="font-editorial text-xl font-medium">
              Engineering Departments ({state.departments.length})
            </h2>
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="lg:col-span-7 overflow-x-auto rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5E2DC] dark:border-[#26292E] text-[#57534E]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Code</th>
                    <th className="px-4 py-3 font-medium">Department & Branch</th>
                    <th className="px-4 py-3 font-medium">Head</th>
                    <th className="px-4 py-3 font-medium text-right">Students</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                  {state.departments.map((d) => (
                    <tr key={d.id}>
                      <td className="px-4 py-3.5 font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                        {d.code}
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="text-sm font-medium">{d.name}</p>
                        <p className="text-[#57534E] dark:text-[#A1A1AA]">{d.branch}</p>
                      </td>
                      <td className="px-4 py-3.5">{d.headName}</td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums">{d.studentCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <form
              onSubmit={handleAddDepartment}
              className="lg:col-span-5 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-3 h-fit"
            >
              <h2 className="font-editorial text-lg font-medium">Add Department</h2>
              <input
                type="text"
                value={deptCode}
                onChange={(e) => setDeptCode(e.target.value)}
                placeholder="Code (e.g., AI)"
                aria-label="Department code"
                className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-mono"
              />
              <input
                type="text"
                value={deptName}
                onChange={(e) => setDeptName(e.target.value)}
                placeholder="Department Name"
                aria-label="Department name"
                className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={deptBranch}
                onChange={(e) => setDeptBranch(e.target.value)}
                placeholder="Degree Branch (e.g., B.Tech Data Science)"
                aria-label="Engineering branch"
                className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={deptHead}
                onChange={(e) => setDeptHead(e.target.value)}
                placeholder="Department Head"
                aria-label="Department head"
                className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
              />
              <button
                type="submit"
                className="w-full rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] py-2 text-xs font-semibold text-white dark:text-[#0D0E10]"
              >
                Create Department
              </button>
            </form>
            </div>
          </section>
        </div>
      )}

      {/* IMMUTABLE AUDIT LOGS */}
      {activeTab === 'audit' && (
        <div className="space-y-6">
          <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
            <h1 className="font-editorial text-3xl font-medium">Audit Logs</h1>
            <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
              Chronological security and academic governance trail across CampusConnect.
            </p>
          </div>
          <div className="overflow-x-auto rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E2DC] dark:border-[#26292E] text-[#57534E]">
                <tr>
                  <th className="px-4 py-3 font-medium">Timestamp</th>
                  <th className="px-4 py-3 font-medium">Actor</th>
                  <th className="px-4 py-3 font-medium">Action</th>
                  <th className="px-4 py-3 font-medium">Target</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                {state.auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#57534E] tabular-nums whitespace-nowrap">
                      {log.timestamp.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="px-4 py-3 font-medium whitespace-nowrap">
                      {log.actorName} <span className="text-[#57534E] capitalize">({log.actorRole})</span>
                    </td>
                    <td className="px-4 py-3 font-mono text-[#1B5E4B] dark:text-[#34A07D] whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="px-4 py-3 text-[#57534E] dark:text-[#A1A1AA]">{log.target}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PLATFORM AI & RAG SETTINGS */}
      {activeTab === 'settings' && (
        <div className="space-y-6 max-w-2xl">
          <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
            <h1 className="font-editorial text-3xl font-medium">Platform Settings</h1>
            <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
              Configure active AI generation models, vector embeddings, and OCR engines.
            </p>
          </div>
          <form
            onSubmit={handleSaveSettings}
            className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-6 space-y-4"
          >
            <div>
              <label htmlFor="cfg-gen" className="block text-xs font-medium">Configured Gemini model (answers show the model used)</label>
              <select
                id="cfg-gen"
                value={genModel}
                onChange={(e) => setGenModel(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-mono"
              >
                <option value="gemini-4-hydrogen">gemini-4-hydrogen (Balanced RAG Speed & Quality)</option>
                <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Lowest Latency)</option>
              </select>
            </div>
            <div className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-3 text-xs space-y-1">
              <p className="font-medium text-[#18181B] dark:text-[#F4F4F5]">Automatic Failover Chain (Backend Managed)</p>
              <p className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                1. Gemini API → 2. Groq (qwen/qwen3.8-27b) → 3. Local Rule-Based Synthesis Engine
              </p>
            </div>
            <div>
              <label htmlFor="cfg-embed" className="block text-xs font-medium">Embedding Model (pgvector 384-dim)</label>
              <select
                id="cfg-embed"
                value={embedModel}
                onChange={(e) => setEmbedModel(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-mono"
              >
                <option value="sentence-transformers/all-MiniLM-L6-v2">sentence-transformers/all-MiniLM-L6-v2 (384-dim)</option>
                <option value="BAAI/bge-small-en-v1.5">BAAI/bge-small-en-v1.5 (384-dim)</option>
              </select>
            </div>
            <div>
              <label htmlFor="cfg-ocr" className="block text-xs font-medium">Scanned PDF OCR Engine</label>
              <select
                id="cfg-ocr"
                value={ocrEngine}
                onChange={(e) => setOcrEngine(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-mono"
              >
                <option value="PaddleOCR v3">PaddleOCR v3</option>
                <option value="Tesseract 5">Tesseract 5</option>
              </select>
            </div>
            <button
              type="submit"
              className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-xs font-semibold text-white dark:text-[#0D0E10]"
            >
              Save Platform Settings
            </button>
          </form>

          {/* Qdrant Vector Database Status & Sync */}
          <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-editorial text-lg font-medium">Qdrant Vector Database (384-dim RAG)</h2>
                <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                  Semantic vector indexing using Gemini embeddings (<code>gemini-embedding-001</code>) with automatic local vector fallback.
                </p>
              </div>
              <span
                className={`font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded ${
                  vectorHealth?.online
                    ? 'bg-[#E6F4EF] text-[#1B5E4B] dark:bg-[#102E25] dark:text-[#34A07D]'
                    : 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#451A03] dark:text-[#FBBF24]'
                }`}
              >
                {vectorHealth?.online ? 'QDRANT ONLINE' : 'LOCAL VECTOR FALLBACK'}
              </span>
            </div>
            <div className="text-xs text-[#57534E] dark:text-[#A1A1AA] font-mono space-y-1">
              <p>Collection: {vectorHealth?.collection || 'campusconnect_chunks'}</p>
              {vectorHealth?.online ? (
                <p>Indexed Vector Points in Qdrant: {vectorHealth.pointCount ?? 0}</p>
              ) : (
                <p>{vectorHealth?.error || 'Set QDRANT_URL in .env (e.g. http://localhost:6333 or Qdrant Cloud) to sync externally.'}</p>
              )}
            </div>
            <button
              type="button"
              disabled={syncingVectors}
              onClick={async () => {
                setSyncingVectors(true);
                try {
                  const res = await fetch('/api/vectors/sync-all', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ actorId: currentUser.id }),
                  });
                  const data = await res.json();
                  if (res.ok) {
                    if (data.health) setVectorHealth(data.health);
                    await refreshState();
                    showToast(
                      `Indexed ${data.totalVectors} chunks across ${data.totalDocuments} documents (Qdrant docs: ${data.qdrantDocsSynced}).`
                    );
                  } else {
                    showToast(data.error || 'Vector sync failed.');
                  }
                } finally {
                  setSyncingVectors(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B5E4B] dark:border-[#34A07D] px-3.5 py-2 text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D] disabled:opacity-55"
            >
              {syncingVectors ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Sync All Documents to Vector Store
            </button>
          </div>
        </div>
      )}

      {/* ADMIN-ONLY EXAM SOURCE SYNCHRONIZATION (VTU CIRCLE PYQs & VTU SYNC SCHEMES) */}
      {activeTab === 'exam-sources' && (
        <div className="space-y-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
            <div>
              <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA]">
                Administrator Governance · Strictly Separated from Student Dashboard
              </p>
              <h1 className="mt-1 font-editorial text-3xl font-medium">Exam Sources &amp; Synchronization</h1>
              <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
                Full archive ingestion, SHA-256 PDF verification, and index management for VTU Circle (PYQs) and VTU Sync (Schemes of Evaluation).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={activeSyncAction !== null}
                onClick={() => void handleRunCatalogSync('all', 'full')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3.5 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-55 whitespace-nowrap"
              >
                {activeSyncAction === 'all:full' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Full Sync Both Sources
              </button>
              <button
                type="button"
                disabled={activeSyncAction !== null}
                onClick={() => void handleRunCatalogSync('all', 'rebuild_index')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-3 py-2 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-55 whitespace-nowrap"
              >
                <Layers className="h-3.5 w-3.5" />
                Rebuild All Indexes
              </button>
            </div>
          </div>

          {loadingExamDash && !examDashboard ? (
            <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-8 text-center">
              <Loader2 className="mx-auto h-5 w-5 animate-spin text-[#1B5E4B]" />
              <p className="mt-2 text-xs text-[#57534E]">Loading pipeline telemetry…</p>
            </div>
          ) : (
            <>
              {/* Source Pipeline Cards */}
              <div className="grid gap-5 xl:grid-cols-2">
                {([
                  examDashboard?.stats.vtu_circle,
                  examDashboard?.stats.vtu_sync,
                ].filter(Boolean) as SourcePipelineStats[]).map((src) => {
                  const isCircle = src.source === 'vtu_circle';
                  return (
                    <section
                      key={src.source}
                      data-testid={`admin-source-card-${src.source}`}
                      className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-mono text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                              {src.sourceLabel} · {isCircle ? 'Exclusive PYQ Source' : 'Exclusive Scheme Source'}
                            </p>
                            <h2 className="mt-0.5 font-editorial text-xl font-medium">
                              {isCircle ? 'Previous Year Question Papers (PYQs)' : 'Schemes of Evaluation'}
                            </h2>
                            <p className="mt-0.5 font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] break-all">
                              {src.sourceUrl}
                            </p>
                          </div>
                          <span
                            className={`font-mono text-[11px] font-semibold uppercase px-2 py-0.5 rounded ${
                              src.syncInProgress
                                ? 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#451A03] dark:text-[#FBBF24]'
                                : 'bg-[#E6F4EF] text-[#1B5E4B] dark:bg-[#102E25] dark:text-[#34A07D]'
                            }`}
                          >
                            {src.syncInProgress
                              ? `VERIFYING ${src.activeJobProcessed}/${src.activeJobTotal}`
                              : src.pendingProcessing || src.failedDownloads ? 'INCOMPLETE' : 'READY'}
                          </span>
                        </div>

                        {/* Honest, Separate Pipeline Counts */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                          {[
                            { label: 'Source Pages', value: src.sourcePagesDiscovered },
                            { label: 'Subjects Found', value: src.subjectsDiscovered },
                            { label: isCircle ? 'PYQs Discovered' : 'Schemes Discovered', value: src.documentsDiscovered },
                            { label: 'PDFs Downloaded', value: src.pdfsDownloaded },
                            { label: 'PDFs Verified', value: src.pdfsVerified },
                            { label: 'Catalog entries indexed', value: src.pdfsIndexed },
                            { label: 'Pending Queue', value: src.pendingProcessing },
                            { label: 'Failed Downloads', value: src.failedDownloads },
                          ].map((metric) => (
                            <div
                              key={metric.label}
                              className="rounded-lg bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2.5"
                            >
                              <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">{metric.label}</p>
                              <p className="mt-0.5 font-mono text-base font-semibold tabular-nums">
                                {metric.value.toLocaleString()}
                              </p>
                            </div>
                          ))}
                        </div>

                        <div className="text-xs space-y-1 text-[#57534E] dark:text-[#A1A1AA]">
                          <p>
                            <strong className="text-[#18181B] dark:text-[#F4F4F5]">Unique SHA-256 Files Cached:</strong>{' '}
                            <span className="font-mono tabular-nums">{src.uniqueStoredFiles.toLocaleString()}</span>
                            {src.nonPdfSkipped > 0 && (
                              <>
                                {' · '}
                                <strong className="text-[#18181B] dark:text-[#F4F4F5]">Non-PDF Skipped:</strong>{' '}
                                <span className="font-mono tabular-nums">{src.nonPdfSkipped}</span>
                              </>
                            )}
                          </p>
                          <p>
                            <strong className="text-[#18181B] dark:text-[#F4F4F5]">Last Successful Sync:</strong>{' '}
                            <span className="font-mono tabular-nums">
                              {src.lastSuccessfulSyncAt
                                ? new Date(src.lastSuccessfulSyncAt).toLocaleString()
                                : 'Not yet synced'}
                            </span>
                          </p>
                          <p className="leading-relaxed">{src.lastMessage}</p>
                        </div>
                      </div>

                      {/* Admin Sync Action Controls */}
                      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#E5E2DC] dark:border-[#26292E]">
                        <button
                          type="button"
                          disabled={activeSyncAction !== null}
                          onClick={() => void handleRunCatalogSync(src.source, 'full')}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-55"
                        >
                          {activeSyncAction === `${src.source}:full` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          Full Sync
                        </button>

                        <button
                          type="button"
                          disabled={activeSyncAction !== null}
                          onClick={() => void handleRunCatalogSync(src.source, 'incremental')}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-2 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-55"
                        >
                          {activeSyncAction === `${src.source}:incremental` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          Incremental Sync
                        </button>

                        <button
                          type="button"
                          disabled={activeSyncAction !== null}
                          onClick={() => void handleRunCatalogSync(src.source, 'retry_failed')}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-2 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-55"
                        >
                          {activeSyncAction === `${src.source}:retry_failed` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="h-3.5 w-3.5" />
                          )}
                          Retry Failed ({src.failedDownloads})
                        </button>

                        <button
                          type="button"
                          disabled={activeSyncAction !== null}
                          onClick={() => void handleRunCatalogSync(src.source, 'rebuild_index')}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-2 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] disabled:opacity-55"
                        >
                          {activeSyncAction === `${src.source}:rebuild_index` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Layers className="h-3.5 w-3.5" />
                          )}
                          Rebuild Index
                        </button>
                      </div>
                    </section>
                  );
                })}
              </div>

              {/* Failed Downloads Inspection Panel */}
              {examDashboard && examDashboard.failedDownloads.length > 0 && (
                <section className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] overflow-hidden">
                  <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E5E2DC] dark:border-[#26292E]">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-[#B91C1C]" />
                      <h2 className="font-editorial text-lg font-medium">
                        Inaccessible / Failed Downloads ({examDashboard.failedDownloads.length})
                      </h2>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#E5E2DC] dark:border-[#26292E] text-[#57534E] dark:text-[#A1A1AA]">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">Source</th>
                          <th className="px-4 py-2.5 font-medium">Code</th>
                          <th className="px-4 py-2.5 font-medium">Document</th>
                          <th className="px-4 py-2.5 font-medium">Failure Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                        {examDashboard.failedDownloads.slice(0, 20).map((item) => (
                          <tr key={item.id}>
                            <td className="px-4 py-2.5 font-mono whitespace-nowrap">{item.sourceLabel}</td>
                            <td className="px-4 py-2.5 font-mono font-semibold whitespace-nowrap">{item.subjectCode}</td>
                            <td className="px-4 py-2.5 max-w-xs truncate">{item.title}</td>
                            <td className="px-4 py-2.5 text-[#B91C1C] dark:text-[#F87171]">{item.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Sync Audit History Table */}
              <section className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E5E2DC] dark:border-[#26292E]">
                  <h2 className="font-editorial text-xl font-medium">Synchronization History</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E2DC] dark:border-[#26292E] text-[#57534E] dark:text-[#A1A1AA]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Source</th>
                        <th className="px-4 py-3 font-medium">Mode</th>
                        <th className="px-4 py-3 font-medium">Initiated By</th>
                        <th className="px-4 py-3 font-medium">Summary</th>
                        <th className="px-4 py-3 font-medium text-right">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                      {(examDashboard?.syncHistory.length
                        ? examDashboard.syncHistory
                        : state.examIntelligence.syncHistory
                      ).map((entry) => (
                        <tr key={entry.id}>
                          <td className="px-4 py-3 font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D] whitespace-nowrap">
                            {entry.sourceLabel}
                          </td>
                          <td className="px-4 py-3 font-mono whitespace-nowrap">{entry.subjectFilter}</td>
                          <td className="px-4 py-3 whitespace-nowrap">{entry.actorName}</td>
                          <td className="px-4 py-3 text-[#57534E] dark:text-[#A1A1AA]">{entry.message}</td>
                          <td className="px-4 py-3 font-mono text-right text-[#57534E] dark:text-[#A1A1AA] whitespace-nowrap tabular-nums">
                            {new Date(entry.timestamp).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      )}
    </PortalShell>
  );
};
