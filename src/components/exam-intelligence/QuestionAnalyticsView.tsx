import React, { useMemo } from 'react';
import { computeExamAnalytics } from '../../lib/examIntelligence';
import type { PyqPaper } from '../../types/campus';

interface QuestionAnalyticsViewProps {
  papers: PyqPaper[];
  selectedSubject: string;
}

export const QuestionAnalyticsView: React.FC<QuestionAnalyticsViewProps> = ({
  papers,
  selectedSubject,
}) => {
  const analytics = useMemo(
    () => computeExamAnalytics(papers, selectedSubject),
    [papers, selectedSubject]
  );

  const maxModuleMarks = Math.max(1, ...analytics.byModule.map((m) => m.totalMarks));
  const maxYearQuestions = Math.max(1, ...analytics.byYear.map((y) => y.questionCount));
  const maxMarksBucketCount = Math.max(1, ...analytics.byMarksBucket.map((b) => b.count));

  return (
    <div className="space-y-6">
      <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
        <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA]">
          Exam Intelligence · Quantitative PYQ Distribution
        </p>
        <h1 className="mt-1 font-editorial text-3xl font-medium">Question Analytics</h1>
        <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
          Module-wise weightage, year-wise question frequency, mark allocation breakdown, and module × year coverage.
        </p>
      </div>

      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Analyzed Papers</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {analytics.totalPapers}
          </p>
          <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            VTU Circle archive
          </p>
        </div>
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Total Questions</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {analytics.totalQuestions}
          </p>
          <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            Across Modules 1–5
          </p>
        </div>
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Recurring Clusters</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#1B5E4B] dark:text-[#34A07D]">
            {analytics.repeatedTopicCount}
          </p>
          <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            Asked in 2+ sessions
          </p>
        </div>
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Avg Marks / Question</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {analytics.avgMarksPerQuestion}M
          </p>
          <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
            VTU part allocation
          </p>
        </div>
      </div>

      {/* Main Charts Row: Module-wise Frequency + Year-wise Trend */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Module-Wise Marks & Question Frequency Chart */}
        <section className="lg:col-span-7 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#E5E2DC] dark:border-[#26292E]">
            <div>
              <h2 className="font-editorial text-xl font-medium">Module-Wise Frequency & Weightage</h2>
              <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                Cumulative historical marks and question count per VTU syllabus module.
              </p>
            </div>
            <span className="font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
              Modules 1–5
            </span>
          </div>

          <div className="mt-5 space-y-4">
            {analytics.byModule.map((mod) => {
              const barPct = Math.max(4, Math.round((mod.totalMarks / maxModuleMarks) * 100));
              return (
                <div key={mod.moduleNumber} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-medium text-[#18181B] dark:text-[#F4F4F5] truncate">
                      <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D] mr-1.5">
                        M{mod.moduleNumber}
                      </span>
                      {mod.moduleTitle}
                    </span>
                    <span className="font-mono text-[#57534E] dark:text-[#A1A1AA] shrink-0 tabular-nums">
                      {mod.questionCount} Qs · {mod.totalMarks}M ({mod.sharePercent}%)
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-[#EFECE5] dark:bg-[#1D2025] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#1B5E4B] dark:bg-[#34A07D] transition-all duration-300"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Year-Wise Question Volume SVG Bar Chart */}
        <section className="lg:col-span-5 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 flex flex-col justify-between">
          <div className="pb-4 border-b border-[#E5E2DC] dark:border-[#26292E]">
            <h2 className="font-editorial text-xl font-medium">Year-Wise Frequency Trend</h2>
            <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
              Indexed questions and cumulative marks across examination years.
            </p>
          </div>

          <div className="mt-5 flex-1 flex items-end justify-around gap-3 min-h-[180px] pt-4">
            {analytics.byYear.map((yr) => {
              const heightPct = Math.max(16, Math.round((yr.questionCount / maxYearQuestions) * 100));
              return (
                <div key={yr.year} className="flex flex-1 flex-col items-center gap-2">
                  <span className="font-mono text-xs font-semibold tabular-nums text-[#18181B] dark:text-[#F4F4F5]">
                    {yr.questionCount}
                  </span>
                  <div className="w-full max-w-[44px] h-32 flex items-end rounded-md bg-[#F7F6F2] dark:bg-[#0D0E10] p-1">
                    <div
                      className="w-full rounded-sm bg-[#1B5E4B] dark:bg-[#34A07D] transition-all duration-300"
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <div className="text-center">
                    <p className="font-mono text-xs font-semibold tabular-nums">{yr.year}</p>
                    <p className="font-mono text-[10px] text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                      {yr.totalMarks}M
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Mark Allocation Distribution */}
          <div className="mt-5 pt-4 border-t border-[#E5E2DC] dark:border-[#26292E]">
            <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA] mb-2.5">
              Marks Split Distribution
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              {analytics.byMarksBucket.map((b) => (
                <div key={b.marks} className="space-y-1">
                  <div className="flex justify-between font-mono text-xs tabular-nums">
                    <span>{b.marks} Marks</span>
                    <span className="text-[#57534E] dark:text-[#A1A1AA]">
                      {b.count} ({b.sharePercent}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#EFECE5] dark:bg-[#1D2025] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#C47C2B]"
                      style={{ width: `${Math.round((b.count / maxMarksBucketCount) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Module × Year Coverage Matrix */}
      <section className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5E2DC] dark:border-[#26292E]">
          <h2 className="font-editorial text-xl font-medium">Module × Year Coverage Matrix</h2>
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
            Direct question count and marks weightage per module across every indexed VTU session.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E2DC] dark:border-[#26292E] text-[#57534E] dark:text-[#A1A1AA]">
              <tr>
                <th className="px-4 py-3 font-medium">Module</th>
                {analytics.uniqueYears.map((yr) => (
                  <th key={yr} className="px-4 py-3 font-mono font-medium text-center tabular-nums">
                    {yr}
                  </th>
                ))}
                <th className="px-4 py-3 font-medium text-right">Total Marks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
              {analytics.byModule.map((mod) => (
                <tr key={mod.moduleNumber}>
                  <td className="px-4 py-3 font-medium">
                    <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D] mr-2">
                      M{mod.moduleNumber}
                    </span>
                    {mod.moduleTitle}
                  </td>
                  {analytics.uniqueYears.map((yr) => {
                    const cell = analytics.moduleYearMatrix[mod.moduleNumber]?.[yr] || {
                      count: 0,
                      marks: 0,
                    };
                    const intensity =
                      cell.count >= 2
                        ? 'bg-[#1B5E4B]/15 dark:bg-[#34A07D]/20 text-[#1B5E4B] dark:text-[#34A07D] font-semibold'
                        : cell.count === 1
                          ? 'bg-[#EFECE5]/70 dark:bg-[#1D2025] text-[#18181B] dark:text-[#F4F4F5]'
                          : 'text-[#57534E]/50 dark:text-[#A1A1AA]/40';
                    return (
                      <td key={yr} className="px-4 py-2.5 text-center font-mono tabular-nums">
                        <span className={`inline-block min-w-[64px] rounded-md px-2 py-1 ${intensity}`}>
                          {cell.count > 0 ? `${cell.count}Q · ${cell.marks}M` : '—'}
                        </span>
                      </td>
                    );
                  })}
                  <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                    {mod.totalMarks}M
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
