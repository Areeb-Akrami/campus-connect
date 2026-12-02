import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, BookOpen, CheckCircle2, FileSpreadsheet } from 'lucide-react';
import { computeImportantQuestions } from '../../lib/examIntelligence';
import type { EvaluationSchemeDoc, PyqPaper } from '../../types/campus';

interface ImportantQuestionsViewProps {
  papers: PyqPaper[];
  schemes: EvaluationSchemeDoc[];
  selectedSubject: string;
  onJumpToGenerator: () => void;
}

export const ImportantQuestionsView: React.FC<ImportantQuestionsViewProps> = ({
  papers,
  schemes,
  selectedSubject,
  onJumpToGenerator,
}) => {
  const navigate = useNavigate();
  const [tierFilter, setTierFilter] = useState<'all' | 'critical' | 'high' | 'moderate'>('all');

  const insights = useMemo(
    () => computeImportantQuestions(papers, schemes, selectedSubject),
    [papers, schemes, selectedSubject]
  );

  const filtered = useMemo(
    () => (tierFilter === 'all' ? insights : insights.filter((i) => i.priorityTier === tierFilter)),
    [insights, tierFilter]
  );

  const counts = useMemo(
    () => ({
      critical: insights.filter((i) => i.priorityTier === 'critical').length,
      high: insights.filter((i) => i.priorityTier === 'high').length,
      moderate: insights.filter((i) => i.priorityTier === 'moderate').length,
    }),
    [insights]
  );

  const tierTextClass = (tier: 'critical' | 'high' | 'moderate') => {
    if (tier === 'critical') return 'text-[#B91C1C] dark:text-[#F87171]';
    if (tier === 'high') return 'text-[#C47C2B] dark:text-[#FBBF24]';
    return 'text-[#1B5E4B] dark:text-[#34A07D]';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
        <div>
          <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA]">
            Exam Intelligence · Evidence-Based Priority Ranking
          </p>
          <h1 className="mt-1 font-editorial text-3xl font-medium">Important Questions</h1>
          <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
            Topics ranked strictly by multi-year VTU Circle frequency, recent session appearance, marks weightage, and VTU Sync evaluation rubric alignment.
          </p>
        </div>

        <div className="flex rounded-lg bg-[#EFECE5] dark:bg-[#1D2025] p-1 self-start lg:self-auto">
          {([
            { id: 'all', label: `All (${insights.length})` },
            { id: 'critical', label: `Critical (${counts.critical})` },
            { id: 'high', label: `High (${counts.high})` },
            { id: 'moderate', label: `Moderate (${counts.moderate})` },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTierFilter(tab.id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                tierFilter === tab.id
                  ? 'bg-[#FFFFFF] dark:bg-[#15171A] text-[#18181B] dark:text-[#F4F4F5]'
                  : 'text-[#57534E] dark:text-[#A1A1AA]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Transparent Methodology Strip */}
      <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-[#57534E] dark:text-[#A1A1AA]">
        <span>
          <strong className="text-[#18181B] dark:text-[#F4F4F5]">Priority Score Formula:</strong> Multi-year repeat frequency (50%) · Recency weight (18%) · Avg marks weightage (20%) · VTU Sync rubric alignment (12%).
        </span>
        <button
          type="button"
          onClick={onJumpToGenerator}
          className="inline-flex items-center gap-1.5 font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline whitespace-nowrap"
        >
          Practice in Paper Generator
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Ranked Priority List */}
      <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
        {filtered.map((item, idx) => (
          <article key={item.id} className="p-5 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                  #{idx + 1}
                </span>
                <span aria-hidden="true" className="text-[#57534E]">·</span>
                <span className={`font-semibold uppercase tracking-wide ${tierTextClass(item.priorityTier)}`}>
                  {item.priorityTier} Priority
                </span>
                <span aria-hidden="true" className="text-[#57534E]">·</span>
                <span className="font-mono font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                  {item.subjectCode} · Module {item.moduleNumber}
                </span>
                <span aria-hidden="true" className="text-[#57534E]">·</span>
                <span className="font-mono text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                  {item.evidenceSummary}
                </span>
              </div>

              <h2 className="font-editorial text-xl font-medium">{item.topic}</h2>
              <p className="text-sm leading-relaxed text-[#57534E] dark:text-[#A1A1AA]">
                {item.representativeQuestion}
              </p>

              {item.schemeRubricHint && (
                <div className="pt-1 flex items-start gap-2 text-xs text-[#1B5E4B] dark:text-[#34A07D]">
                  <CheckCircle2 className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <span>{item.schemeRubricHint}</span>
                </div>
              )}
            </div>

            <div className="flex sm:flex-col items-center sm:items-end justify-between gap-3 shrink-0 sm:min-w-[140px]">
              <div className="text-left sm:text-right">
                <p className="text-[11px] text-[#57534E] dark:text-[#A1A1AA]">Evidence Index</p>
                <p className="font-mono text-2xl font-semibold tabular-nums text-[#18181B] dark:text-[#F4F4F5]">
                  {item.priorityScore}
                  <span className="text-xs font-normal text-[#57534E] dark:text-[#A1A1AA]">/100</span>
                </p>
              </div>

              <div className="flex items-center gap-2">
                {item.linkedDocumentId ? (
                  <button
                    type="button"
                    onClick={() =>
                      navigate(`/reader/${item.linkedDocumentId}?page=${item.linkedPdfPage || 1}`)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] whitespace-nowrap"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    Read Textbook
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onJumpToGenerator}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-1.5 text-xs font-medium hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Generate Practice
                  </button>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
};
