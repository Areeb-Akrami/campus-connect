import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Loader2,
  Printer,
} from 'lucide-react';
import type {
  SubjectAnalysisDataset,
  SubjectGeneratedPaper,
  SubjectGeneratedPaperMode,
} from '../../types/campus';

interface SubjectPaperGeneratorPanelProps {
  dataset: SubjectAnalysisDataset;
  onDatasetUpdated: (dataset: SubjectAnalysisDataset) => void;
  onToast: (msg: string) => void;
}

const MODE_OPTIONS: Array<{
  id: SubjectGeneratedPaperMode;
  label: string;
  description: string;
}> = [
  {
    id: 'model',
    label: 'Complete Model Question Paper',
    description: 'Full 100-mark VTU structure (Modules 1–5 with Q1 OR Q2 pairs) calibrated from historical patterns.',
  },
  {
    id: 'predicted',
    label: 'Predicted Question Paper',
    description: 'Prioritizes highest-frequency recurring concepts and recent VTU examination trends.',
  },
  {
    id: 'module_wise',
    label: 'Module-Wise Question Paper',
    description: 'Targeted assessment covering your selected syllabus modules.',
  },
  {
    id: 'custom',
    label: 'Custom Practice Paper',
    description: 'Custom modules, marks target, and optional concept focus filter.',
  },
  {
    id: 'important_revision',
    label: 'Important Revision Paper',
    description: 'Concentrated high-priority exam revision sheet built from Very High & High Priority topics.',
  },
];

function subjectPaperToMarkdown(paper: SubjectGeneratedPaper, includeKey: boolean): string {
  const lines: string[] = [
    `# ${paper.title}`,
    `**Subject:** ${paper.subjectCode} — ${paper.subjectName} | **Scheme:** ${paper.scheme} | **Max Marks:** ${paper.totalMarks} | **Duration:** ${paper.durationMinutes} mins`,
    `**Grounded Basis:** Analysis V${paper.analysisVersion} (${paper.sourcePaperCount} analyzed papers, ${paper.sourceQuestionCount} questions)`,
    `**Scheme Validation:** ${paper.schemeValidationNote}`,
    '',
    '> Note: Answer ONE full question from each module.',
    '',
  ];
  for (const sec of paper.sections) {
    lines.push(`## Module ${sec.moduleNumber}: ${sec.moduleTitle}`);
    lines.push(`### ${sec.optionA.questionNumber}`);
    for (const p of sec.optionA.parts) {
      lines.push(`- **${p.label}** ${p.text} *(${p.marks} Marks, ${p.bloomLevel} — ${p.historicalBasis})*`);
      if (includeKey && p.expectedKey) lines.push(`  - *Evaluation Guidance:* ${p.expectedKey}`);
    }
    if (sec.optionB) {
      lines.push('');
      lines.push('**OR**');
      lines.push('');
      lines.push(`### ${sec.optionB.questionNumber}`);
      for (const p of sec.optionB.parts) {
        lines.push(`- **${p.label}** ${p.text} *(${p.marks} Marks, ${p.bloomLevel} — ${p.historicalBasis})*`);
        if (includeKey && p.expectedKey) lines.push(`  - *Evaluation Guidance:* ${p.expectedKey}`);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

export const SubjectPaperGeneratorPanel: React.FC<SubjectPaperGeneratorPanelProps> = ({
  dataset,
  onDatasetUpdated,
  onToast,
}) => {
  const [mode, setMode] = useState<SubjectGeneratedPaperMode>('model');
  const [selectedModules, setSelectedModules] = useState<Array<1 | 2 | 3 | 4 | 5>>([1, 2, 3]);
  const [targetMarks, setTargetMarks] = useState<number>(50);
  const [customTopicFocus, setCustomTopicFocus] = useState<string>('');
  const [includeAnswerKey, setIncludeAnswerKey] = useState<boolean>(true);
  const [showKey, setShowKey] = useState<boolean>(true);
  const [generating, setGenerating] = useState<boolean>(false);
  const [activePaperId, setActivePaperId] = useState<string | null>(
    dataset.generatedPapers[0]?.id || null
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setActivePaperId(dataset.generatedPapers[0]?.id || null);
  }, [dataset.normalizedCode, dataset.generatedPapers.length]);

  const activePaper = useMemo(
    () =>
      dataset.generatedPapers.find((p) => p.id === activePaperId) ||
      dataset.generatedPapers[0] ||
      null,
    [dataset.generatedPapers, activePaperId]
  );

  const toggleModule = (m: 1 | 2 | 3 | 4 | 5) => {
    setSelectedModules((prev) => {
      if (prev.includes(m)) {
        return prev.length > 1 ? prev.filter((x) => x !== m) : prev;
      }
      return [...prev, m].sort((a, b) => a - b) as Array<1 | 2 | 3 | 4 | 5>;
    });
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    try {
      const res = await fetch(
        `/api/exam-intelligence/subject/${encodeURIComponent(dataset.subjectCode)}/generate-paper`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode,
            selectedModules:
              mode === 'model' || mode === 'predicted' ? [1, 2, 3, 4, 5] : selectedModules,
            targetMarks: mode === 'custom' || mode === 'module_wise' ? targetMarks : undefined,
            includeAnswerKey,
            customTopicFocus: mode === 'custom' ? customTopicFocus : undefined,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        onToast(data.error || 'Could not generate grounded question paper.');
        return;
      }
      if (data.dataset) {
        onDatasetUpdated(data.dataset);
      }
      if (data.paper?.id) {
        setActivePaperId(data.paper.id);
      }
      onToast(
        `Generated ${data.paper?.modeLabel || 'VTU Paper'} (${data.paper?.totalMarks || 100}M) from ${dataset.subjectCode} Analysis V${data.paper?.analysisVersion ?? dataset.currentVersion}.`
      );
    } catch {
      onToast('Network error while generating question paper.');
    } finally {
      setGenerating(false);
    }
  };

  const handleCopy = async () => {
    if (!activePaper) return;
    try {
      await navigator.clipboard.writeText(subjectPaperToMarkdown(activePaper, showKey));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      onToast('Copied grounded VTU paper to clipboard.');
    } catch {
      onToast('Clipboard unavailable in this browser context.');
    }
  };

  const handleExport = () => {
    if (!activePaper) return;
    const blob = new Blob([subjectPaperToMarkdown(activePaper, showKey)], {
      type: 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activePaper.subjectCode.toLowerCase()}-${activePaper.mode}-v${activePaper.analysisVersion}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const currentModeInfo = MODE_OPTIONS.find((m) => m.id === mode) || MODE_OPTIONS[0];

  return (
    <div className="space-y-6">
      {/* Grounded Generator Configuration */}
      <form
        onSubmit={handleGenerate}
        className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5E2DC] dark:border-[#26292E] pb-4">
          <div>
            <h2 className="font-editorial text-2xl font-medium">
              AI Question Paper Generator — {dataset.subjectCode}
            </h2>
            <p className="mt-1 text-xs text-[#57534E] dark:text-[#A1A1AA]">
              Strictly powered by <strong className="text-[#18181B] dark:text-[#F4F4F5]">{dataset.subjectCode} Analysis V{dataset.currentVersion}</strong> ({dataset.analytics.totalPapersAnalyzed} analyzed papers · {dataset.analytics.totalQuestionsExtracted} extracted questions · {dataset.repeatedClusters.length} repeated clusters).
            </p>
          </div>
          <span className="font-mono text-xs text-[#1B5E4B] dark:text-[#34A07D] tabular-nums">
            {dataset.schemes.length > 0
              ? `${dataset.schemes.length} VTU Sync Scheme(s) Integrated`
              : 'Standard VTU Structure (No Scheme Indexed)'}
          </span>
        </div>

        {/* Mode Selector */}
        <div>
          <p className="text-xs font-medium mb-2">Paper Generation Mode</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {MODE_OPTIONS.map((opt) => {
              const active = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMode(opt.id)}
                  className={`rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors ${
                    active
                      ? 'border-[#1B5E4B] bg-[#1B5E4B] text-white dark:border-[#34A07D] dark:bg-[#34A07D] dark:text-[#0D0E10]'
                      : 'border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] text-[#18181B] dark:text-[#F4F4F5] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
            {currentModeInfo.description}
          </p>
        </div>

        {/* Module & Custom Options */}
        {(mode === 'module_wise' || mode === 'custom' || mode === 'important_revision') && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 pt-1">
            <div>
              <p className="text-xs font-medium mb-1.5">Select Modules</p>
              <div className="flex flex-wrap gap-1.5">
                {([1, 2, 3, 4, 5] as const).map((m) => {
                  const active = selectedModules.includes(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => toggleModule(m)}
                      className={`rounded-md border px-2.5 py-1 text-xs font-mono font-medium ${
                        active
                          ? 'border-[#1B5E4B] bg-[#1B5E4B] text-white dark:border-[#34A07D] dark:bg-[#34A07D] dark:text-[#0D0E10]'
                          : 'border-[#E5E2DC] dark:border-[#26292E] text-[#57534E] dark:text-[#A1A1AA]'
                      }`}
                    >
                      M{m}
                    </button>
                  );
                })}
              </div>
            </div>

            {(mode === 'module_wise' || mode === 'custom') && (
              <div>
                <label htmlFor="subj-gen-marks" className="block text-xs font-medium mb-1.5">
                  Target Total Marks
                </label>
                <select
                  id="subj-gen-marks"
                  value={targetMarks}
                  onChange={(e) => setTargetMarks(Number(e.target.value))}
                  className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-1.5 text-xs font-mono"
                >
                  <option value={40}>40 Marks</option>
                  <option value={50}>50 Marks (Internal Assessment)</option>
                  <option value={60}>60 Marks</option>
                  <option value={100}>100 Marks (Full Semester)</option>
                </select>
              </div>
            )}

            {mode === 'custom' && (
              <div>
                <label htmlFor="subj-gen-focus" className="block text-xs font-medium mb-1.5">
                  Topic Focus Keywords (optional)
                </label>
                <input
                  id="subj-gen-focus"
                  type="text"
                  value={customTopicFocus}
                  onChange={(e) => setCustomTopicFocus(e.target.value)}
                  placeholder="e.g., Scrum, ISO 12207, Waterfall"
                  className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-1.5 text-xs"
                />
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E5E2DC] dark:border-[#26292E]">
          <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={includeAnswerKey}
              onChange={(e) => setIncludeAnswerKey(e.target.checked)}
              className="h-4 w-4 rounded accent-[#1B5E4B]"
            />
            Include marking & evaluation key guidance
          </label>

          <button
            type="submit"
            disabled={generating || dataset.analytics.totalQuestionsExtracted === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-50 whitespace-nowrap"
          >
            {generating ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Generating from V{dataset.currentVersion}…
              </>
            ) : (
              <>
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Generate {currentModeInfo.label}
              </>
            )}
          </button>
        </div>
      </form>

      {/* Generated Paper Display */}
      {activePaper && (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Paper Version History List */}
          <aside className="lg:col-span-4 space-y-3">
            <p className="text-xs font-semibold text-[#57534E] dark:text-[#A1A1AA]">
              Generated Papers for {dataset.subjectCode} ({dataset.generatedPapers.length})
            </p>
            <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
              {dataset.generatedPapers.map((p) => {
                const isSelected = p.id === activePaper.id;
                const isOutdated = p.analysisVersion < dataset.currentVersion;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setActivePaperId(p.id)}
                    className={`w-full p-3.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-[#EFECE5]/80 dark:bg-[#1D2025]'
                        : 'hover:bg-[#F7F6F2] dark:hover:bg-[#0D0E10]'
                    }`}
                  >
                    <p className="font-mono text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D] tabular-nums">
                      V{p.analysisVersion} · {p.totalMarks}M · {p.sourcePaperCount} Papers
                    </p>
                    <p className="mt-1 text-sm font-medium">{p.modeLabel}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                      {new Date(p.createdAt).toLocaleString()}
                      {isOutdated ? ` · Newer V${dataset.currentVersion} available` : ''}
                    </p>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Formatted VTU Exam Paper Sheet */}
          <section className="lg:col-span-8 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] px-5 py-3 bg-[#F7F6F2]/70 dark:bg-[#0D0E10]/60">
              <span className="font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                {activePaper.subjectCode} · Analysis V{activePaper.analysisVersion} · {activePaper.totalMarks}M
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {activePaper.includeAnswerKey && (
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 text-xs font-medium"
                  >
                    {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    {showKey ? 'Hide Key' : 'Show Key'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 text-xs font-medium"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  Copy
                </button>
                <button
                  type="button"
                  onClick={handleExport}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 text-xs font-medium"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 text-xs font-medium"
                >
                  <Printer className="h-3.5 w-3.5" />
                  Print
                </button>
              </div>
            </div>

            <div className="p-6 space-y-6">
              <div className="text-center border-b border-[#E5E2DC] dark:border-[#26292E] pb-4 space-y-1">
                <p className="font-mono text-[11px] uppercase tracking-wider text-[#57534E] dark:text-[#A1A1AA]">
                  {activePaper.modeLabel} · {activePaper.scheme}
                </p>
                <h3 className="font-editorial text-2xl font-medium">
                  {activePaper.subjectCode} — {activePaper.subjectName}
                </h3>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1 font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                  <span>Time: {Math.round((activePaper.durationMinutes / 60) * 10) / 10} Hours</span>
                  <span aria-hidden="true">·</span>
                  <span>Max. Marks: {activePaper.totalMarks}</span>
                  <span aria-hidden="true">·</span>
                  <span>Dataset V{activePaper.analysisVersion}</span>
                </div>
                <p className="pt-2 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                  {activePaper.groundingSummary}
                </p>
                <p className="text-[11px] text-[#1B5E4B] dark:text-[#34A07D] inline-flex items-center gap-1 justify-center">
                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                  {activePaper.schemeValidationNote}
                </p>
              </div>

              <div className="space-y-6">
                {activePaper.sections.map((sec) => (
                  <div key={sec.moduleNumber} className="space-y-3">
                    <div className="flex items-center justify-between border-b border-[#E5E2DC] dark:border-[#26292E] pb-1.5">
                      <h4 className="font-mono text-xs font-semibold uppercase tracking-wider text-[#1B5E4B] dark:text-[#34A07D]">
                        Module {sec.moduleNumber} · {sec.moduleTitle}
                      </h4>
                      <span className="font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                        {sec.optionA.parts.reduce((s, p) => s + p.marks, 0)} Marks
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      <p className="font-mono text-xs font-semibold">{sec.optionA.questionNumber}</p>
                      {sec.optionA.parts.map((part, idx) => (
                        <div key={idx} className="pl-3 space-y-1">
                          <div className="flex items-start justify-between gap-4">
                            <p className="text-sm leading-relaxed">
                              <span className="font-mono font-semibold mr-2">{part.label}</span>
                              {part.text}
                            </p>
                            <span className="font-mono text-xs font-semibold text-[#57534E] dark:text-[#A1A1AA] shrink-0 tabular-nums">
                              {part.marks}M · {part.bloomLevel}
                            </span>
                          </div>
                          <p className="pl-6 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                            {part.isPredicted ? 'Predicted from recurring trend · ' : 'Historical basis · '}
                            {part.historicalBasis}
                          </p>
                          {showKey && part.expectedKey && (
                            <p className="pl-6 text-xs text-[#1B5E4B] dark:text-[#34A07D]">
                              Key: {part.expectedKey}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>

                    {sec.optionB && (
                      <>
                        <div className="flex items-center gap-3 py-1">
                          <div className="h-px flex-1 bg-[#E5E2DC] dark:bg-[#26292E]" />
                          <span className="font-mono text-[11px] font-semibold text-[#57534E] dark:text-[#A1A1AA]">
                            OR
                          </span>
                          <div className="h-px flex-1 bg-[#E5E2DC] dark:bg-[#26292E]" />
                        </div>

                        <div className="space-y-2.5">
                          <p className="font-mono text-xs font-semibold">{sec.optionB.questionNumber}</p>
                          {sec.optionB.parts.map((part, idx) => (
                            <div key={idx} className="pl-3 space-y-1">
                              <div className="flex items-start justify-between gap-4">
                                <p className="text-sm leading-relaxed">
                                  <span className="font-mono font-semibold mr-2">{part.label}</span>
                                  {part.text}
                                </p>
                                <span className="font-mono text-xs font-semibold text-[#57534E] dark:text-[#A1A1AA] shrink-0 tabular-nums">
                                  {part.marks}M · {part.bloomLevel}
                                </span>
                              </div>
                              <p className="pl-6 text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                                {part.isPredicted ? 'Predicted from recurring trend · ' : 'Historical basis · '}
                                {part.historicalBasis}
                              </p>
                              {showKey && part.expectedKey && (
                                <p className="pl-6 text-xs text-[#1B5E4B] dark:text-[#34A07D]">
                                  Key: {part.expectedKey}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
