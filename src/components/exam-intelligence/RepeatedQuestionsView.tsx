import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Repeat2 } from 'lucide-react';
import { clusterRepeatedQuestions } from '../../lib/examIntelligence';
import type { PyqPaper } from '../../types/campus';

interface RepeatedQuestionsViewProps {
  papers: PyqPaper[];
  selectedSubject: string;
}

export const RepeatedQuestionsView: React.FC<RepeatedQuestionsViewProps> = ({
  papers,
  selectedSubject,
}) => {
  const [minFrequency, setMinFrequency] = useState<2 | 3>(2);
  const [moduleFilter, setModuleFilter] = useState<number>(0);
  const [expandedClusterId, setExpandedClusterId] = useState<string | null>(null);

  const clusters = useMemo(() => {
    const all = clusterRepeatedQuestions(papers, {
      subjectCode: selectedSubject,
      minFrequency,
    });
    return moduleFilter === 0 ? all : all.filter((c) => c.moduleNumber === moduleFilter);
  }, [papers, selectedSubject, minFrequency, moduleFilter]);

  const topFrequency = clusters.length > 0 ? clusters[0].frequency : 0;
  const activeExpanded =
    expandedClusterId && clusters.some((c) => c.id === expandedClusterId)
      ? expandedClusterId
      : clusters[0]?.id || null;

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
        <div>
          <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA]">
            Exam Intelligence · Semantic Multi-Year Clustering
          </p>
          <h1 className="mt-1 font-editorial text-3xl font-medium">Repeated Questions</h1>
          <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
            Semantically equivalent questions grouped across previous VTU Circle examination years.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg bg-[#EFECE5] dark:bg-[#1D2025] p-1">
            {([2, 3] as const).map((freq) => (
              <button
                key={freq}
                type="button"
                onClick={() => setMinFrequency(freq)}
                className={`rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap ${
                  minFrequency === freq
                    ? 'bg-[#FFFFFF] dark:bg-[#15171A] text-[#18181B] dark:text-[#F4F4F5]'
                    : 'text-[#57534E] dark:text-[#A1A1AA]'
                }`}
              >
                Asked {freq}+ Years
              </button>
            ))}
          </div>

          <select
            value={moduleFilter}
            onChange={(e) => setModuleFilter(Number(e.target.value))}
            aria-label="Filter repeated questions by module"
            className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-3 py-1.5 text-xs"
          >
            <option value={0}>All Modules (1–5)</option>
            {[1, 2, 3, 4, 5].map((m) => (
              <option key={m} value={m}>
                Module {m}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Repeated Question Clusters</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">{clusters.length}</p>
        </div>
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Highest Repeat Count</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#1B5E4B] dark:text-[#34A07D]">
            {topFrequency > 0 ? `${topFrequency}×` : '—'}
          </p>
        </div>
        <div className="col-span-2 sm:col-span-1 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">Average Weightage</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
            {clusters.length > 0
              ? `${(clusters.reduce((s, c) => s + c.averageMarks, 0) / clusters.length).toFixed(1)}M`
              : '—'}
          </p>
        </div>
      </div>

      {/* Clusters List */}
      {clusters.length === 0 ? (
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-8 text-center">
          <p className="text-sm font-medium">
            No topics appeared {minFrequency}+ times under the selected module filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setMinFrequency(2);
              setModuleFilter(0);
            }}
            className="mt-3 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]"
          >
            Show All Repeated Clusters
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
          {clusters.map((cluster) => {
            const isOpen = activeExpanded === cluster.id;
            return (
              <article key={cluster.id} className="p-5">
                <button
                  type="button"
                  onClick={() => setExpandedClusterId(isOpen ? null : cluster.id)}
                  aria-expanded={isOpen}
                  className="flex w-full items-start justify-between gap-4 text-left"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="mt-1 text-[#57534E] dark:text-[#A1A1AA] shrink-0">
                      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                        <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                          {cluster.subjectCode} · Module {cluster.moduleNumber}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Asked {cluster.frequency}× ({cluster.yearsAsked.join(', ')})
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Avg {cluster.averageMarks}M (Max {cluster.maxMarks}M)
                        </span>
                      </div>
                      <h2 className="mt-1 font-editorial text-xl font-medium">
                        {cluster.canonicalTopic}
                      </h2>
                      <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA] line-clamp-2">
                        {cluster.representativeQuestion}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    <div className="inline-flex items-center gap-1 font-mono text-sm font-semibold text-[#1B5E4B] dark:text-[#34A07D] tabular-nums">
                      <Repeat2 className="h-3.5 w-3.5" />
                      {cluster.frequency}×
                    </div>
                    <p className="mt-0.5 font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                      {Math.round(cluster.similarityScore * 100)}% match
                    </p>
                  </div>
                </button>

                {isOpen && (
                  <div className="mt-4 pl-7">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#57534E] dark:text-[#A1A1AA] mb-2">
                      Historical Question Variations ({cluster.variants.length})
                    </p>
                    <div className="rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
                      {cluster.variants.map((variant, idx) => (
                        <div key={`${variant.paperId}-${variant.questionNumber}-${idx}`} className="p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-mono font-semibold text-[#18181B] dark:text-[#F4F4F5] tabular-nums">
                              {variant.examSession} {variant.year} · {variant.vtuCode} · Q.{variant.questionNumber}
                            </span>
                            <span className="font-mono text-[#1B5E4B] dark:text-[#34A07D] tabular-nums">
                              {variant.marks} Marks · {variant.bloomLevel}
                            </span>
                          </div>
                          <p className="mt-1.5 text-sm leading-relaxed text-[#57534E] dark:text-[#A1A1AA]">
                            {variant.text}
                          </p>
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
    </div>
  );
};
