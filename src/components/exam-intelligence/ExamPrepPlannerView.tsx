import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Circle,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useCampus } from '../../context/CampusContext';
import { EXAM_SUBJECT_CATALOG } from '../../lib/examIntelligence';
import type { ExamPrepTask, UpcomingExamItem } from '../../types/campus';

interface ExamPrepPlannerViewProps {
  upcomingExams: UpcomingExamItem[];
  prepPlanTasks: ExamPrepTask[];
}

export const ExamPrepPlannerView: React.FC<ExamPrepPlannerViewProps> = ({
  upcomingExams,
  prepPlanTasks,
}) => {
  const navigate = useNavigate();
  const { refreshState, showToast } = useCampus();

  const [subjectCode, setSubjectCode] = useState('CS503');
  const [examDateIso, setExamDateIso] = useState('2026-12-18');
  const [targetScore, setTargetScore] = useState(88);
  const [notes, setNotes] = useState('');
  const [dailyHours, setDailyHours] = useState(3);
  const [busy, setBusy] = useState(false);

  const completedCount = useMemo(
    () => prepPlanTasks.filter((t) => t.completed).length,
    [prepPlanTasks]
  );
  const progressPct =
    prepPlanTasks.length > 0 ? Math.round((completedCount / prepPlanTasks.length) * 100) : 0;

  const groupedByDay = useMemo(() => {
    const groups = new Map<string, { dayLabel: string; dateIso: string; tasks: ExamPrepTask[] }>();
    for (const task of prepPlanTasks) {
      const existing = groups.get(task.dateIso);
      if (existing) {
        existing.tasks.push(task);
      } else {
        groups.set(task.dateIso, {
          dayLabel: task.dayLabel,
          dateIso: task.dateIso,
          tasks: [task],
        });
      }
    }
    return Array.from(groups.values());
  }, [prepPlanTasks]);

  const handleSaveExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!examDateIso) {
      showToast('Choose a valid upcoming exam date.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/exam-intelligence/upcoming-exams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subjectCode, examDateIso, targetScore, notes }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Could not save exam date.');
        return;
      }
      await refreshState();
      setNotes('');
      showToast('Updated upcoming exam timetable.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteExam = async (examId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/exam-intelligence/upcoming-exams/${examId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        await refreshState();
        showToast('Removed exam from timetable.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateSchedule = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/exam-intelligence/prep-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dailyHours }),
      });
      if (res.ok) {
        await refreshState();
        showToast(`Generated ${dailyHours}h/day exam countdown schedule from high-priority topics.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTask = async (taskId: string) => {
    const res = await fetch('/api/exam-intelligence/prep-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toggleTaskId: taskId }),
    });
    if (res.ok) {
      await refreshState();
    }
  };

  const priorityLabelClass = (p: ExamPrepTask['priority']) => {
    if (p === 'critical') return 'text-[#B91C1C] dark:text-[#F87171]';
    if (p === 'high') return 'text-[#C47C2B] dark:text-[#FBBF24]';
    return 'text-[#1B5E4B] dark:text-[#34A07D]';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
        <div className="max-w-xl">
          <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA]">
            Exam Intelligence · Countdown Revision Orchestration
          </p>
          <h1 className="mt-1 font-editorial text-3xl font-medium">Exam Preparation Planner</h1>
          <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
            Build a personalized day-by-day study schedule sequenced by upcoming VTU exam dates and evidence-ranked high-priority topics.
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0">
          <label
            htmlFor="prep-hours"
            className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA] whitespace-nowrap shrink-0"
          >
            Daily Budget:
          </label>
          <select
            id="prep-hours"
            value={dailyHours}
            onChange={(e) => setDailyHours(Number(e.target.value))}
            className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-3 py-1.5 text-xs font-mono shrink-0"
          >
            {[2, 3, 4, 5, 6].map((h) => (
              <option key={h} value={h}>
                {h} hrs / day
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy || upcomingExams.length === 0}
            onClick={handleRegenerateSchedule}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-3.5 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Generate Study Schedule
          </button>
        </div>
      </div>

      {/* Upcoming Exam Dates + Add Form */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="lg:col-span-7 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E5E2DC] dark:border-[#26292E] flex items-center justify-between">
            <h2 className="font-editorial text-xl font-medium">Upcoming VTU Exam Timetable</h2>
            <span className="font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
              {upcomingExams.length} scheduled
            </span>
          </div>

          {upcomingExams.length === 0 ? (
            <div className="p-6 text-sm text-[#57534E] dark:text-[#A1A1AA]">
              No upcoming exams added yet. Add your exam dates to build a prioritized revision plan.
            </div>
          ) : (
            <div className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
              {upcomingExams.map((exam) => (
                <div key={exam.id} className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                        {exam.vtuCode}
                      </span>
                      <span aria-hidden="true" className="text-[#57534E]">·</span>
                      <span className="font-mono font-semibold tabular-nums">{exam.examDateIso}</span>
                      <span aria-hidden="true" className="text-[#57534E]">·</span>
                      <span className="font-mono text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                        Target {exam.targetScore}%
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-semibold">{exam.subjectTitle}</p>
                    {exam.notes && (
                      <p className="mt-0.5 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                        {exam.notes}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteExam(exam.id)}
                    aria-label={`Remove ${exam.subjectTitle} exam`}
                    className="rounded-lg p-1.5 text-[#57534E] hover:text-[#B91C1C] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <form
          onSubmit={handleSaveExam}
          className="lg:col-span-5 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-3.5"
        >
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-[#1B5E4B] dark:text-[#34A07D]" />
            <h2 className="font-editorial text-xl font-medium">Add / Update Exam Date</h2>
          </div>

          <div>
            <label htmlFor="exam-subject" className="block text-xs font-medium mb-1">
              Subject
            </label>
            <select
              id="exam-subject"
              value={subjectCode}
              onChange={(e) => setSubjectCode(e.target.value)}
              className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
            >
              {EXAM_SUBJECT_CATALOG.map((s) => (
                <option key={s.subjectCode} value={s.subjectCode}>
                  {s.vtuCode} · {s.subjectTitle}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="exam-date" className="block text-xs font-medium mb-1">
                Exam Date
              </label>
              <input
                id="exam-date"
                type="date"
                value={examDateIso}
                onChange={(e) => setExamDateIso(e.target.value)}
                className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="exam-target" className="block text-xs font-medium mb-1">
                Target Score (%)
              </label>
              <input
                id="exam-target"
                type="number"
                min={40}
                max={100}
                value={targetScore}
                onChange={(e) => setTargetScore(Number(e.target.value))}
                className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>

          <div>
            <label htmlFor="exam-notes" className="block text-xs font-medium mb-1">
              Focus Note (Optional)
            </label>
            <input
              id="exam-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Revise Module 2 diagrams & Module 4 numericals"
              className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#1B5E4B] dark:border-[#34A07D] px-3.5 py-2 text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:bg-[#1B5E4B] hover:text-white dark:hover:bg-[#34A07D] dark:hover:text-[#0D0E10] transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            Save Exam Date
          </button>
        </form>
      </div>

      {/* Day-by-Day Study Schedule */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-editorial text-2xl font-medium">Prioritized Revision Schedule</h2>
            <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
              Sequenced automatically by earliest upcoming exam and highest VTU evidence priority.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
              {completedCount}/{prepPlanTasks.length} completed ({progressPct}%)
            </span>
            <div className="w-28 h-2 rounded-full bg-[#EFECE5] dark:bg-[#1D2025] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#1B5E4B] dark:bg-[#34A07D] transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
          {groupedByDay.map((day) => (
            <div key={day.dateIso} className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <p className="font-mono text-xs font-semibold uppercase tracking-wider text-[#1B5E4B] dark:text-[#34A07D]">
                  {day.dayLabel}
                </p>
                <span className="font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                  {day.tasks.reduce((s, t) => s + t.durationMinutes, 0)} mins total
                </span>
              </div>

              <div className="divide-y divide-[#E5E2DC] dark:divide-[#26292E] rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10]">
                {day.tasks.map((task) => (
                  <div key={task.id} className="p-3.5 flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => handleToggleTask(task.id)}
                      aria-label={`Mark ${task.topic} as ${task.completed ? 'incomplete' : 'completed'}`}
                      className="flex items-start gap-3 text-left flex-1 min-w-0"
                    >
                      <span className="mt-0.5 shrink-0 text-[#1B5E4B] dark:text-[#34A07D]">
                        {task.completed ? (
                          <CheckCircle2 className="h-4 w-4" />
                        ) : (
                          <Circle className="h-4 w-4 text-[#57534E]" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                            {task.vtuCode} · M{task.moduleNumber}
                          </span>
                          <span aria-hidden="true" className="text-[#57534E]">·</span>
                          <span className={`font-semibold uppercase ${priorityLabelClass(task.priority)}`}>
                            {task.priority}
                          </span>
                          <span aria-hidden="true" className="text-[#57534E]">·</span>
                          <span className="font-mono text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                            {task.durationMinutes} min
                          </span>
                        </div>
                        <p
                          className={`mt-1 text-sm font-medium ${
                            task.completed ? 'line-through text-[#57534E]' : ''
                          }`}
                        >
                          {task.topic}
                        </p>
                        <p className="mt-0.5 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                          {task.sourceReason}
                        </p>
                      </div>
                    </button>

                    {task.linkedDocumentId && (
                      <button
                        type="button"
                        onClick={() =>
                          navigate(`/reader/${task.linkedDocumentId}?page=${task.linkedPdfPage || 1}`)
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 text-xs font-medium shrink-0 whitespace-nowrap"
                      >
                        <BookOpen className="h-3 w-3" />
                        Open PDF
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
