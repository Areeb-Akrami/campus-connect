import React from 'react';
import type { SubjectAnalysisDataset } from '../../types/campus';

interface SubjectAnalyticsPanelProps {
  dataset: SubjectAnalysisDataset;
}

export const SubjectAnalyticsPanel: React.FC<SubjectAnalyticsPanelProps> = ({ dataset }) => {
  const { analytics } = dataset;
  const maxModuleMarks = Math.max(1, ...analytics.moduleDistribution.map((m) => m.totalMarks));
  const maxModuleQs = Math.max(1, ...analytics.moduleDistribution.map((m) => m.questionCount));
  const maxYearQs = Math.max(1, ...analytics.yearTrends.map((y) => y.questionCount));
  const maxPatternCount = Math.max(1, ...analytics.questionPatterns.map((p) => p.count));
  const maxConceptQs = Math.max(1, ...analytics.topConcepts.map((c) => c.questionCount));

  if (analytics.totalQuestionsExtracted === 0) {
    return (
      <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-8 text-center">
        <p className="text-sm font-medium">
          No extracted questions available yet for {dataset.subjectCode}.
        </p>
        <p className="mt-1 text-xs text-[#57534E] dark:text-[#A1A1AA]">
          Run the central subject analysis or upload a text-readable {dataset.subjectCode} question paper PDF to compute quantitative analytics.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Grounding Banner */}
      <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
        <span>
          Calculated strictly from <strong className="text-[#18181B] dark:text-[#F4F4F5]">{dataset.subjectCode} Analysis V{dataset.currentVersion}</strong> ({analytics.totalPapersAnalyzed} analyzed papers · {analytics.totalQuestionsExtracted} extracted questions).
        </span>
        <span className="font-mono tabular-nums">
          {analytics.uniqueYears.length > 0 ? `Years: ${analytics.uniqueYears.join(', ')}` : 'Sessions indexed'}
        </span>
      </div>

      {/* Row 1: Module-Wise Frequency & Marks + Year-Wise Trend */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="lg:col-span-7 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#E5E2DC] dark:border-[#26292E]">
            <div>
              <h2 className="font-editorial text-xl font-medium">
                Module-Wise Question Frequency & Marks Distribution
              </h2>
              <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                Extracted question counts and cumulative marks per syllabus module across all analyzed {dataset.subjectCode} papers.
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-4">
            {analytics.moduleDistribution.map((mod) => {
              const barPct =
                mod.totalMarks > 0
                  ? Math.max(5, Math.round((mod.totalMarks / maxModuleMarks) * 100))
                  : Math.max(4, Math.round((mod.questionCount / maxModuleQs) * 100));
              return (
                <div key={mod.moduleNumber} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-medium text-[#18181B] dark:text-[#F4F4F5]">
                      {mod.label}
                    </span>
                    <span className="font-mono text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                      {mod.questionCount} Qs ({mod.sharePercent}%) · {mod.totalMarks}M
                      {mod.averageMarks !== null ? ` · Avg ${mod.averageMarks}M` : ''}
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-[#EFECE5] dark:bg-[#1D2025] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#1B5E4B] dark:bg-[#34A07D]"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Year-Wise Trends + Marks Split */}
        <section className="lg:col-span-5 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 flex flex-col justify-between">
          <div className="pb-4 border-b border-[#E5E2DC] dark:border-[#26292E]">
            <h2 className="font-editorial text-xl font-medium">Year-Wise Trends</h2>
            <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
              Extracted question volume and cumulative marks by examination year.
            </p>
          </div>

          {analytics.yearTrends.length > 0 ? (
            <div className="mt-5 flex-1 flex items-end justify-around gap-3 min-h-[168px] pt-4">
              {analytics.yearTrends.map((yr) => {
                const hPct = Math.max(16, Math.round((yr.questionCount / maxYearQs) * 100));
                return (
                  <div key={yr.year} className="flex flex-1 flex-col items-center gap-2">
                    <span className="font-mono text-xs font-semibold tabular-nums">
                      {yr.questionCount}Q
                    </span>
                    <div className="w-full max-w-[46px] h-28 flex items-end rounded-md bg-[#F7F6F2] dark:bg-[#0D0E10] p-1">
                      <div
                        className="w-full rounded-sm bg-[#1B5E4B] dark:bg-[#34A07D]"
                        style={{ height: `${hPct}%` }}
                      />
                    </div>
                    <div className="text-center">
                      <p className="font-mono text-xs font-semibold tabular-nums">{yr.year}</p>
                      <p className="font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                        {yr.paperCount}P · {yr.totalMarks}M
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="py-8 text-xs text-center text-[#57534E] dark:text-[#A1A1AA]">
              No explicit examination year metadata available in analyzed papers.
            </p>
          )}

          {/* Marks Distribution */}
          {analytics.marksDistribution.length > 0 && (
            <div className="mt-5 pt-4 border-t border-[#E5E2DC] dark:border-[#26292E]">
              <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA] mb-2">
                Marks Allocation Split
              </p>
              <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                {analytics.marksDistribution.slice(0, 6).map((b) => (
                  <div
                    key={b.marks}
                    className="flex items-center justify-between rounded-lg bg-[#F7F6F2] dark:bg-[#0D0E10] px-2.5 py-1.5"
                  >
                    <span>{b.marks} Marks</span>
                    <span className="text-[#57534E] dark:text-[#A1A1AA]">
                      {b.count} ({b.sharePercent}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Row 2: Most Frequently Tested Concepts + Question Patterns & Difficulty */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="lg:col-span-6 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5">
          <div className="pb-4 border-b border-[#E5E2DC] dark:border-[#26292E]">
            <h2 className="font-editorial text-xl font-medium">Most Frequently Tested Concepts</h2>
            <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
              Core concepts ranked by appearance across distinct {dataset.subjectCode} papers.
            </p>
          </div>
          <div className="mt-4 space-y-3">
            {analytics.topConcepts.map((c) => (
              <div key={c.concept} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-medium truncate">{c.concept}</span>
                  <span className="font-mono text-[#57534E] dark:text-[#A1A1AA] shrink-0 tabular-nums">
                    {c.questionCount}Q · {c.paperCount}P
                    {c.modules.length > 0 ? ` · M${c.modules.join(',M')}` : ''}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[#EFECE5] dark:bg-[#1D2025] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#1B5E4B] dark:bg-[#34A07D]"
                    style={{ width: `${Math.max(8, Math.round((c.questionCount / maxConceptQs) * 100))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="lg:col-span-6 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-5">
          <div>
            <div className="pb-3 border-b border-[#E5E2DC] dark:border-[#26292E]">
              <h2 className="font-editorial text-xl font-medium">Question Patterns & Bloom Difficulty</h2>
              <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                Recurring examination framing styles and verified Bloom taxonomy levels.
              </p>
            </div>
            <div className="mt-4 space-y-2.5">
              {analytics.questionPatterns.map((p) => (
                <div key={p.pattern} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">{p.pattern}</span>
                    <span className="font-mono text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                      {p.count} ({p.sharePercent}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#EFECE5] dark:bg-[#1D2025] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#C47C2B]"
                      style={{ width: `${Math.max(8, Math.round((p.count / maxPatternCount) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-[#E5E2DC] dark:border-[#26292E]">
            <h3 className="text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5] mb-2">
              Cognitive Difficulty (Bloom Taxonomy)
            </h3>
            {analytics.difficultySupported && analytics.bloomDistribution.length > 0 ? (
              <div className="grid grid-cols-2 gap-2">
                {analytics.bloomDistribution.map((b) => (
                  <div
                    key={b.level}
                    className="rounded-lg bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between font-mono tabular-nums">
                      <span className="font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                        {b.level}
                      </span>
                      <span>
                        {b.count} ({b.sharePercent}%)
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                      {b.difficultyLabel}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
                Bloom taxonomy level indicators (L1–L6) were not consistently printed across enough source papers to support a difficulty distribution.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Row 3: Examination Session Comparison Table */}
      <section className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5E2DC] dark:border-[#26292E]">
          <h2 className="font-editorial text-xl font-medium">Comparison Across Examination Sessions</h2>
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
            Question counts, marks totals, and dominant syllabus modules per examination session.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E5E2DC] dark:border-[#26292E] text-[#57534E] dark:text-[#A1A1AA]">
              <tr>
                <th className="px-4 py-3 font-medium">Examination Session</th>
                <th className="px-4 py-3 font-medium text-right">Year</th>
                <th className="px-4 py-3 font-medium text-right">Papers</th>
                <th className="px-4 py-3 font-medium text-right">Questions</th>
                <th className="px-4 py-3 font-medium text-right">Total Marks</th>
                <th className="px-4 py-3 font-medium">Heaviest Modules</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
              {analytics.sessionComparison.map((row) => (
                <tr key={row.session} className="hover:bg-[#F7F6F2]/70 dark:hover:bg-[#0D0E10]/50">
                  <td className="px-4 py-3 font-medium">{row.session}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {row.year ?? '—'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{row.paperCount}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{row.questionCount}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{row.totalMarks}M</td>
                  <td className="px-4 py-3 font-mono text-[#57534E] dark:text-[#A1A1AA]">
                    {row.topModules.length > 0 ? row.topModules.join(' · ') : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Row 4: Repeated Topics & Underrepresented Topics */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5">
          <h2 className="font-editorial text-xl font-medium">Repeated Topics</h2>
          <p className="mt-0.5 text-xs text-[#57534E] dark:text-[#A1A1AA]">
            Concepts recurring across multiple analyzed papers.
          </p>
          {analytics.repeatedTopics.length === 0 ? (
            <p className="mt-4 text-xs text-[#57534E] dark:text-[#A1A1AA]">
              Analyze at least 2 distinct papers for repeated topic clusters to emerge.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
              {analytics.repeatedTopics.map((rt) => (
                <div key={rt.topic} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <span className="font-medium truncate">{rt.topic}</span>
                  <span className="font-mono text-[#1B5E4B] dark:text-[#34A07D] shrink-0 tabular-nums">
                    {rt.frequency}× across {rt.distinctPapers}P
                    {rt.moduleNumber ? ` · M${rt.moduleNumber}` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5">
          <h2 className="font-editorial text-xl font-medium">Underrepresented Topics</h2>
          <p className="mt-0.5 text-xs text-[#57534E] dark:text-[#A1A1AA]">
            Concepts that appeared only once in the analyzed archive — watch for syllabus rotation.
          </p>
          {analytics.underrepresentedTopics.length === 0 ? (
            <p className="mt-4 text-xs text-[#57534E] dark:text-[#A1A1AA]">
              No single-appearance topics detected.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
              {analytics.underrepresentedTopics.map((ut) => (
                <div key={ut.topic} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <span className="font-medium truncate">{ut.topic}</span>
                  <span className="font-mono text-[#57534E] dark:text-[#A1A1AA] shrink-0 tabular-nums">
                    {ut.moduleNumber ? `M${ut.moduleNumber} · ` : ''}
                    Seen in {ut.lastSeenSession}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
