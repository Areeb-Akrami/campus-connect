import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Loader2,
  Printer,
} from 'lucide-react';
import { useCampus } from '../../context/CampusContext';
import { EXAM_SUBJECT_CATALOG } from '../../lib/examIntelligence';
import type { GeneratedPracticePaper } from '../../types/campus';

interface PaperGeneratorViewProps {
  generatedPapers: GeneratedPracticePaper[];
  selectedSubject: string;
}

function paperToMarkdown(paper: GeneratedPracticePaper, includeKey: boolean): string {
  const lines: string[] = [
    `# ${paper.title}`,
    `**VTU Code:** ${paper.vtuCode} | **Scheme:** ${paper.scheme} | **Max Marks:** ${paper.totalMarks} | **Duration:** ${paper.durationMinutes} mins`,
    '',
    '> Note: Answer ONE full question from each module.',
    '',
  ];
  for (const sec of paper.sections) {
    lines.push(`## Module ${sec.moduleNumber}: ${sec.moduleTitle}`);
    lines.push(`### ${sec.optionA.questionNumber}`);
    for (const p of sec.optionA.parts) {
      lines.push(`- **${p.label}** ${p.text} *(${p.marks} Marks, ${p.bloomLevel})*`);
      if (includeKey && p.expectedKey) lines.push(`  - *Marking Key:* ${p.expectedKey}`);
    }
    if (sec.optionB) {
      lines.push('');
      lines.push('**OR**');
      lines.push('');
      lines.push(`### ${sec.optionB.questionNumber}`);
      for (const p of sec.optionB.parts) {
        lines.push(`- **${p.label}** ${p.text} *(${p.marks} Marks, ${p.bloomLevel})*`);
        if (includeKey && p.expectedKey) lines.push(`  - *Marking Key:* ${p.expectedKey}`);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

export const PaperGeneratorView: React.FC<PaperGeneratorViewProps> = ({
  generatedPapers,
  selectedSubject,
}) => {
  const { refreshState, showToast } = useCampus();

  const defaultSubject = selectedSubject === 'ALL' ? 'CS503' : selectedSubject;
  const [subjectCode, setSubjectCode] = useState<string>(defaultSubject);
  const [paperType, setPaperType] = useState<'vtu_100' | 'ia_50' | 'module_focus'>('vtu_100');
  const [selectedModules, setSelectedModules] = useState<Array<1 | 2 | 3 | 4 | 5>>([1, 2, 3]);
  const [includeAnswerKey, setIncludeAnswerKey] = useState<boolean>(true);
  const [showKey, setShowKey] = useState<boolean>(true);
  const [generating, setGenerating] = useState<boolean>(false);
  const [activePaperId, setActivePaperId] = useState<string | null>(generatedPapers[0]?.id || null);
  const [copied, setCopied] = useState(false);

  const activePaper = useMemo(
    () => generatedPapers.find((p) => p.id === activePaperId) || generatedPapers[0] || null,
    [generatedPapers, activePaperId]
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
      const res = await fetch('/api/exam-intelligence/generate-paper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectCode,
          paperType,
          selectedModules: paperType === 'vtu_100' ? [1, 2, 3, 4, 5] : selectedModules,
          includeAnswerKey,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Could not generate practice paper.');
        return;
      }
      await refreshState();
      if (data.paper?.id) {
        setActivePaperId(data.paper.id);
      }
      showToast(`Generated ${data.paper?.totalMarks || 100}-mark VTU practice paper.`);
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!activePaper) return;
    try {
      await navigator.clipboard.writeText(paperToMarkdown(activePaper, showKey));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      showToast('Copied formatted VTU practice paper to clipboard.');
    } catch {
      showToast('Clipboard access unavailable in this browser context.');
    }
  };

  const handleDownloadMarkdown = () => {
    if (!activePaper) return;
    const blob = new Blob([paperToMarkdown(activePaper, showKey)], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activePaper.vtuCode.toLowerCase()}-${activePaper.paperType}-practice.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-[#E5E2DC] dark:border-[#26292E] pb-5">
        <p className="text-xs font-medium text-[#57534E] dark:text-[#A1A1AA]">
          Exam Intelligence · Authentic VTU Pattern Synthesis
        </p>
        <h1 className="mt-1 font-editorial text-3xl font-medium">AI Question Paper Generator</h1>
        <p className="mt-1 text-sm text-[#57534E] dark:text-[#A1A1AA]">
          Generate VTU-format practice papers (Module 1–5 with internal Q1 OR Q2 choice pairs, Bloom levels, and optional marking keys) calibrated from VTU Circle PYQs and VTU Sync rubrics.
        </p>
      </div>

      {/* Configuration Form */}
      <form
        onSubmit={handleGenerate}
        className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-5 space-y-4"
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="gen-subject" className="block text-xs font-medium mb-1.5">
              Subject
            </label>
            <select
              id="gen-subject"
              value={subjectCode}
              onChange={(e) => setSubjectCode(e.target.value)}
              className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-medium"
            >
              {EXAM_SUBJECT_CATALOG.map((s) => (
                <option key={s.subjectCode} value={s.subjectCode}>
                  {s.vtuCode} · {s.subjectTitle}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="gen-format" className="block text-xs font-medium mb-1.5">
              Paper Pattern
            </label>
            <select
              id="gen-format"
              value={paperType}
              onChange={(e) => setPaperType(e.target.value as 'vtu_100' | 'ia_50' | 'module_focus')}
              className="w-full rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] px-3 py-2 text-xs font-medium"
            >
              <option value="vtu_100">VTU Semester Exam (100 Marks · Modules 1–5)</option>
              <option value="ia_50">Internal Assessment (50 Marks · 2–3 Modules)</option>
              <option value="module_focus">Targeted Module Drill (50 Marks)</option>
            </select>
          </div>

          <div className="flex flex-col justify-end">
            <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer py-2">
              <input
                type="checkbox"
                checked={includeAnswerKey}
                onChange={(e) => setIncludeAnswerKey(e.target.checked)}
                className="h-4 w-4 rounded accent-[#1B5E4B]"
              />
              Include VTU Sync-style marking key hints
            </label>
          </div>
        </div>

        {paperType !== 'vtu_100' && (
          <div>
            <p className="text-xs font-medium mb-2">Select Modules to Cover</p>
            <div className="flex flex-wrap gap-2">
              {([1, 2, 3, 4, 5] as const).map((m) => {
                const active = selectedModules.includes(m);
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => toggleModule(m)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-mono font-medium transition-colors ${
                      active
                        ? 'border-[#1B5E4B] bg-[#1B5E4B] text-white dark:border-[#34A07D] dark:bg-[#34A07D] dark:text-[#0D0E10]'
                        : 'border-[#E5E2DC] dark:border-[#26292E] text-[#57534E] dark:text-[#A1A1AA]'
                    }`}
                  >
                    Module {m}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E5E2DC] dark:border-[#26292E]">
          <p className="text-xs text-[#57534E] dark:text-[#A1A1AA]">
            Generates balanced VTU OR-choice question pairs grounded in recurring exam patterns.
          </p>
          <button
            type="submit"
            disabled={generating}
            className="inline-flex items-center gap-2 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-xs font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] disabled:opacity-60 whitespace-nowrap"
          >
            {generating ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Generating Paper...
              </>
            ) : (
              <>
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Generate Practice Paper
              </>
            )}
          </button>
        </div>
      </form>

      {/* Saved Papers Selector + Active Exam Paper Sheet */}
      {generatedPapers.length > 0 && activePaper && (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Paper History Sidebar */}
          <aside className="lg:col-span-4 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#57534E] dark:text-[#A1A1AA]">
              Generated Papers ({generatedPapers.length})
            </h2>
            <div className="rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] divide-y divide-[#E5E2DC] dark:divide-[#26292E]">
              {generatedPapers.map((p) => {
                const selected = p.id === activePaper.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setActivePaperId(p.id)}
                    className={`w-full p-3.5 text-left transition-colors ${
                      selected
                        ? 'bg-[#EFECE5]/70 dark:bg-[#1D2025]'
                        : 'hover:bg-[#F7F6F2] dark:hover:bg-[#0D0E10]'
                    }`}
                  >
                    <p className="font-mono text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D] tabular-nums">
                      {p.vtuCode} · {p.totalMarks}M · {p.sections.length} Modules
                    </p>
                    <p className="mt-1 text-sm font-medium line-clamp-1">{p.subjectTitle}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-[#57534E] dark:text-[#A1A1AA]">
                      {new Date(p.createdAt).toLocaleDateString()} · {p.paperType === 'vtu_100' ? 'Full VTU' : p.paperType === 'ia_50' ? 'IA 50M' : 'Module Drill'}
                    </p>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Formatted Exam Question Paper Sheet */}
          <section className="lg:col-span-8 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] overflow-hidden">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] px-5 py-3 bg-[#F7F6F2]/70 dark:bg-[#0D0E10]/60">
              <span className="font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                {activePaper.vtuCode} · {activePaper.totalMarks} Marks · {activePaper.durationMinutes} mins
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
                  onClick={handleCopyMarkdown}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-2.5 py-1 text-xs font-medium"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  Copy
                </button>
                <button
                  type="button"
                  onClick={handleDownloadMarkdown}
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

            {/* VTU Formal Exam Paper Layout */}
            <div className="p-6 space-y-6">
              <div className="text-center border-b border-[#E5E2DC] dark:border-[#26292E] pb-4 space-y-1">
                <p className="font-mono text-[11px] uppercase tracking-wider text-[#57534E] dark:text-[#A1A1AA]">
                  VTU Practice Examination Paper · {activePaper.scheme}
                </p>
                <h2 className="font-editorial text-2xl font-medium">
                  {activePaper.vtuCode} — {activePaper.subjectTitle}
                </h2>
                <div className="flex flex-wrap items-center justify-center gap-4 pt-1 font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                  <span>Time: {Math.round((activePaper.durationMinutes / 60) * 10) / 10} Hours</span>
                  <span>·</span>
                  <span>Max. Marks: {activePaper.totalMarks}</span>
                </div>
                <p className="pt-2 text-xs italic text-[#57534E] dark:text-[#A1A1AA]">
                  Note: Answer ONE full question from each module. Neat labelled diagrams carry marks.
                </p>
              </div>

              <div className="space-y-6">
                {activePaper.sections.map((sec) => (
                  <div key={sec.moduleNumber} className="space-y-3">
                    <div className="flex items-center justify-between border-b border-[#E5E2DC] dark:border-[#26292E] pb-1.5">
                      <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-[#1B5E4B] dark:text-[#34A07D]">
                        Module {sec.moduleNumber} · {sec.moduleTitle}
                      </h3>
                      <span className="font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                        {sec.optionA.parts.reduce((s, p) => s + p.marks, 0)} Marks
                      </span>
                    </div>

                    {/* Option A */}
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
                          {showKey && part.expectedKey && (
                            <p className="pl-6 text-xs text-[#1B5E4B] dark:text-[#34A07D]">
                              Key: {part.expectedKey}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* OR Divider + Option B */}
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
