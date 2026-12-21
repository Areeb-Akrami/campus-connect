import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Check,
  GraduationCap,
  Moon,
  ShieldCheck,
  Sun,
  UserCheck,
} from 'lucide-react';
import { ASSET_PATHS } from '../data/seedData';
import { useCampus } from '../context/CampusContext';
import { BrandMark } from './BrandMark';
import { AuthModal } from './AuthModal';

const DEMO_QUERIES = [
  {
    id: 'pdf67',
    label: 'Explain page 67',
    resolution: 'Exact PDF page 67 · Printed page 53',
    citation: 'Database System Internals · PDF p.67 · Printed p.53',
    heading: '4.2 Structural Invariants of a B+ Tree of Order n',
    summary:
      'Internal B+ Tree nodes store only routing keys and child page pointers—never full data rows. Fitting 200–500 keys per 8 KB page keeps tree height to 3–4 disk reads even at 100 million records, while linked leaf sibling pointers enable sequential range scans.',
    targetPage: 67,
  },
  {
    id: 'printed54',
    label: 'Explain printed page 54',
    resolution: 'Mapped Printed p.54 → PDF page 68 (offset +14)',
    citation: 'Database System Internals · PDF p.68 · Printed p.54',
    heading: 'Figure 4.3: B+ Tree Index Structure & Disk Mapping',
    summary:
      'Root keys K20, K40, K60 partition the key space across Level-2 internal nodes down to sorted leaf blocks linked sequentially. Leaf splits copy up the smallest key of the new right leaf into the parent rather than pushing it up.',
    targetPage: 68,
  },
  {
    id: 'latch69',
    label: 'How does latch crabbing work?',
    resolution: 'Hybrid retrieval · PDF page 69 · Printed page 55 (OCR)',
    citation: 'Database System Internals · PDF p.69 · Printed p.55',
    heading: '4.4 Latch Crabbing Protocol',
    summary:
      'During concurrent inserts, a thread latches the child page before releasing the parent latch—and releases the parent only when the child is "safe" (has spare capacity so it cannot propagate a split upward).',
    targetPage: 69,
  },
];

export const LandingPage: React.FC = () => {
  const navigate = useNavigate();
  const { theme, toggleTheme, switchRolePreview, state } = useCampus();
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [activeDemo, setActiveDemo] = useState(DEMO_QUERIES[0]);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const openPortal = (role: 'student' | 'teacher' | 'admin') => {
    if(import.meta.env.PROD){setAuthMode('login');setAuthOpen(true);return;}
    switchRolePreview(role);
    navigate(`/${role}`);
  };

  return (
    <div className="min-h-screen bg-[#F7F6F2] dark:bg-[#0D0E10] text-[#18181B] dark:text-[#F4F4F5]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2]/95 dark:bg-[#0D0E10]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <a href="#top" className="focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1B5E4B]">
            <BrandMark />
          </a>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-7 text-sm font-medium text-[#57534E] dark:text-[#A1A1AA]">
            <a href="#ai-reader" className="hover:text-[#18181B] dark:hover:text-[#F4F4F5] transition-colors whitespace-nowrap shrink-0">
              AI Reader
            </a>
            <a href="#portals" className="hover:text-[#18181B] dark:hover:text-[#F4F4F5] transition-colors whitespace-nowrap shrink-0">
              Portals
            </a>
            <a href="#learning-tools" className="hover:text-[#18181B] dark:hover:text-[#F4F4F5] transition-colors whitespace-nowrap shrink-0">
              Study Tools
            </a>
            <a href="#architecture" className="hover:text-[#18181B] dark:hover:text-[#F4F4F5] transition-colors whitespace-nowrap shrink-0">
              Architecture
            </a>
          </nav>
          {import.meta.env.PROD && <form method="post" action="/_lock">
            <button type="submit" className="text-xs font-semibold underline">Lock workspace</button>
          </form>}

          <button
            type="button"
            onClick={() => {
              setAuthMode('login');
              setAuthOpen(true);
            }}
            className="rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-4 py-2 text-sm font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] transition-colors whitespace-nowrap shrink-0"
          >
            Sign in
          </button>
        </div>
      </header>

      <main id="top">
        {/* Editorial Hero Section */}
        <section className="mx-auto max-w-6xl px-6 pt-12 pb-16 lg:pt-16 lg:pb-20">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-stretch">
            <div className="flex flex-col justify-between lg:col-span-6">
              <div>
                <p className="text-sm font-medium text-[#1B5E4B] dark:text-[#34A07D]">
                  Intelligent Academic Ecosystem
                </p>
                <h1 className="mt-4 font-editorial text-[clamp(2.35rem,4.2vw,3.75rem)] font-medium leading-[1.08] tracking-tight text-[#18181B] dark:text-[#F4F4F5]">
                  Your entire academic world, connected.
                </h1>
                <p className="mt-5 max-w-xl text-base leading-relaxed text-[#57534E] dark:text-[#A1A1AA]">
                  One connected campus for students, faculty, and college administrators—anchored by a
                  page-aware AI textbook reader that retrieves exact PDF and printed pages with
                  verifiable source citations.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => navigate('/reader/doc-dbms-internals')}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#1B5E4B] dark:bg-[#34A07D] px-5 py-3 text-sm font-semibold text-white dark:text-[#0D0E10] hover:bg-[#14493A] dark:hover:bg-[#2B8A6B] transition-colors whitespace-nowrap"
                  >
                    Open AI Textbook Reader
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('register');
                      setAuthOpen(true);
                    }}
                    className="inline-flex items-center gap-2 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] px-5 py-3 text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] transition-colors whitespace-nowrap"
                  >
                    Student registration
                  </button>
                </div>
              </div>

              <div className="mt-10 border-t border-[#E5E2DC] dark:border-[#26292E] pt-5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                <span className="whitespace-nowrap">{state.documents.length} Indexed Textbooks</span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">{state.departments.length} Departments</span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">PDF & Printed Page Mapping</span>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-72 sm:h-96 lg:h-full min-h-[340px] overflow-hidden rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#EFECE5] dark:bg-[#15171A]">
                {!heroImgFailed ? (
                  <img
                    src={ASSET_PATHS.heroLibrary}
                    alt="Sunlit university reading hall with limestone walls and oak study tables"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center p-8 text-center">
                    <BookOpen className="h-10 w-10 text-[#1B5E4B] dark:text-[#34A07D]" />
                    <p className="mt-3 font-editorial text-xl">CampusConnect Reading Hall</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Milestone Preview Launcher Strip */}
          <div className="mt-10 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-4 sm:p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="lg:max-w-xs shrink-0">
                <p className="text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                  Interactive Workspace Previews
                </p>
                <p className="mt-0.5 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                  Inspect all four live portals with seeded Semester V data.
                </p>
              </div>
              <div className="flex flex-wrap lg:flex-nowrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => openPortal('student')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-2 text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] transition-colors whitespace-nowrap shrink-0"
                >
                  <GraduationCap className="h-3.5 w-3.5 text-[#1B5E4B] dark:text-[#34A07D]" />
                  Student Portal
                </button>
                <button
                  type="button"
                  onClick={() => openPortal('teacher')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-2 text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] transition-colors whitespace-nowrap shrink-0"
                >
                  <UserCheck className="h-3.5 w-3.5 text-[#1B5E4B] dark:text-[#34A07D]" />
                  Teacher Portal
                </button>
                <button
                  type="button"
                  onClick={() => openPortal('admin')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-2 text-xs font-semibold text-[#18181B] dark:text-[#F4F4F5] hover:bg-[#EFECE5] dark:hover:bg-[#1D2025] transition-colors whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-[#1B5E4B] dark:text-[#34A07D]" />
                  Admin Portal
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/reader/doc-dbms-internals')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B5E4B]/40 dark:border-[#34A07D]/40 bg-[#E8F2EE] dark:bg-[#1B5E4B]/20 px-3 py-2 text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:bg-[#1B5E4B] hover:text-white dark:hover:bg-[#34A07D] dark:hover:text-[#0D0E10] transition-colors whitespace-nowrap shrink-0"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  AI Textbook Reader
                </button>
                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2DC] dark:border-[#26292E] px-3 py-2 text-xs font-medium text-[#57534E] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#F4F4F5] transition-colors whitespace-nowrap shrink-0"
                >
                  {theme === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
                  {theme === 'light' ? 'Dark' : 'Light'}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Flagship AI Textbook Assistant Showcase */}
        <section id="ai-reader" className="border-t border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] py-16 lg:py-20">
          <div className="mx-auto max-w-6xl px-6">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                01. CampusConnect AI · Page-Aware RAG
              </p>
              <h2 className="mt-2 font-editorial text-3xl sm:text-4xl font-medium tracking-tight">
                Ask about any page, diagram, or printed folio—never guess where an answer came from.
              </h2>
              <p className="mt-3 text-base text-[#57534E] dark:text-[#A1A1AA]">
                Textbooks with 2,000+ pages are indexed preserving exact PDF page numbers separately from
                printed book numbering, equations, tables, and visual schematics.
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="lg:col-span-5 flex flex-col justify-between space-y-6">
                <div className="space-y-2" role="tablist" aria-label="Sample page-aware queries">
                  {DEMO_QUERIES.map((q) => {
                    const active = activeDemo.id === q.id;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setActiveDemo(q)}
                        className={`w-full rounded-lg border px-4 py-3.5 text-left transition-colors ${
                          active
                            ? 'border-[#1B5E4B] dark:border-[#34A07D] bg-[#F7F6F2] dark:bg-[#0D0E10]'
                            : 'border-[#E5E2DC] dark:border-[#26292E] hover:bg-[#F7F6F2]/70 dark:hover:bg-[#0D0E10]/50'
                        }`}
                      >
                        <p className="text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                          “{q.label}”
                        </p>
                        <p className="mt-1 font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                          {q.resolution}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => navigate(`/reader/doc-dbms-internals?page=${activeDemo.targetPage}`)}
                  className="inline-flex w-fit items-center gap-2 text-sm font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline"
                >
                  Open this page in the live AI Reader
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>

              <div className="lg:col-span-7 rounded-xl border border-[#E5E2DC] dark:border-[#26292E] bg-[#F7F6F2] dark:bg-[#0D0E10] p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E2DC] dark:border-[#26292E] pb-3 text-xs text-[#57534E] dark:text-[#A1A1AA]">
                  <span className="font-mono tabular-nums">{activeDemo.citation}</span>
                  <span>Verified Evidence Retrieval</span>
                </div>

                <h3 className="mt-5 font-editorial text-xl font-medium text-[#18181B] dark:text-[#F4F4F5]">
                  {activeDemo.heading}
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-[#57534E] dark:text-[#A1A1AA]">
                  {activeDemo.summary}
                </p>

                {activeDemo.targetPage === 68 && (
                  <div className="mt-5 overflow-hidden rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] p-2">
                    <img
                      src={ASSET_PATHS.bPlusTreeDiagram}
                      alt="B+ Tree database index structure and disk mapping schematic"
                      referrerPolicy="no-referrer"
                      className="h-48 w-full object-contain"
                    />
                  </div>
                )}

                <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E2DC] dark:border-[#26292E] pt-4 text-xs">
                  <span className="text-[#57534E] dark:text-[#A1A1AA]">
                    Prompt-injection hardened · Untrusted document data isolated
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate(`/reader/doc-dbms-internals?page=${activeDemo.targetPage}`)}
                    className="font-mono font-medium text-[#1B5E4B] dark:text-[#34A07D] hover:underline tabular-nums"
                  >
                    Jump to PDF p.{activeDemo.targetPage} →
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Three Distinct Portals — Clean Editorial Columns (Not Generic Cards) */}
        <section id="portals" className="mx-auto max-w-6xl px-6 py-16 lg:py-20">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
              02. Role-Dedicated Workspaces
            </p>
            <h2 className="mt-2 font-editorial text-3xl sm:text-4xl font-medium tracking-tight">
              Three distinct workspaces built on one permissions architecture.
            </h2>
          </div>

          <div className="mt-10 divide-y divide-[#E5E2DC] dark:divide-[#26292E] border-y border-[#E5E2DC] dark:border-[#26292E]">
            {[
              {
                index: '01',
                title: 'Student Portal',
                role: 'student' as const,
                summary:
                  'Focused daily briefing showing enrolled subjects, upcoming assignment deadlines, authorized textbooks, spaced-repetition flashcards, and interactive concept graphs.',
                highlights: ['Smart Study Planner', 'SM-2 Revision Centre', 'Campus Doubt Exchange'],
              },
              {
                index: '02',
                title: 'Teacher Portal',
                role: 'teacher' as const,
                summary:
                  'Dedicated faculty command desk for uploading textbooks, monitoring page-by-page OCR indexing, retrying failed pages, managing class access, and rubric-based grading.',
                highlights: ['SHA-256 Deduplicated Upload', 'Failed-Page OCR Retry', 'AI Announcement Review'],
              },
              {
                index: '03',
                title: 'Administrator Portal',
                role: 'admin' as const,
                summary:
                  'Institutional governance console for verifying faculty accounts, organizing departments, semesters, and classes, auditing platform activity, and configuring AI models.',
                highlights: ['Teacher Verification Queue', 'Department & Class Registry', 'Immutable Audit Trail'],
              },
            ].map((portal) => (
              <div
                key={portal.index}
                className="grid grid-cols-1 gap-4 py-7 lg:grid-cols-12 lg:items-center"
              >
                <div className="lg:col-span-3 flex items-baseline gap-3">
                  <span className="font-mono text-xs text-[#57534E] dark:text-[#A1A1AA] tabular-nums">
                    {portal.index}.
                  </span>
                  <h3 className="font-editorial text-2xl font-medium text-[#18181B] dark:text-[#F4F4F5]">
                    {portal.title}
                  </h3>
                </div>
                <div className="lg:col-span-6">
                  <p className="text-sm leading-relaxed text-[#57534E] dark:text-[#A1A1AA]">
                    {portal.summary}
                  </p>
                  <p className="mt-2.5 text-xs text-[#18181B] dark:text-[#F4F4F5]">
                    {portal.highlights.join('  ·  ')}
                  </p>
                </div>
                <div className="lg:col-span-3 lg:text-right">
                  <button
                    type="button"
                    onClick={() => openPortal(portal.role)}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1B5E4B] dark:text-[#34A07D] hover:underline whitespace-nowrap"
                  >
                    Preview {portal.title.split(' ')[0]} view
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Unique AI Learning Ecosystem Summary */}
        <section id="learning-tools" className="border-t border-[#E5E2DC] dark:border-[#26292E] bg-[#FFFFFF] dark:bg-[#15171A] py-16">
          <div className="mx-auto max-w-6xl px-6">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <p className="text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                  03. Intelligent Study Ecosystem
                </p>
                <h2 className="mt-2 font-editorial text-3xl font-medium tracking-tight">
                  From reading a page to retaining it for finals.
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-[#57534E] dark:text-[#A1A1AA]">
                  Every study tool connects directly back to verified textbook passages so students
                  never practice out-of-syllabus material.
                </p>
              </div>
              <div className="lg:col-span-8 grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2">
                {[
                  {
                    name: 'Smart Study Planner',
                    desc: 'Balances upcoming assignment deadlines and weak chapters across daily study blocks.',
                  },
                  {
                    name: 'AI Revision Memory (SM-2)',
                    desc: 'Schedules spaced-repetition flashcards linked directly to source PDF pages.',
                  },
                  {
                    name: 'Interactive Knowledge Graph',
                    desc: 'Maps prerequisite concepts and chapter dependencies across enrolled subjects.',
                  },
                  {
                    name: 'Campus Doubt Exchange',
                    desc: 'Pairs peer and verified faculty answers with automatic textbook citations.',
                  },
                  {
                    name: 'Exam Preparation Coach',
                    desc: 'Generates topic-wise multiple-choice practice grounded in indexed chapters.',
                  },
                  {
                    name: 'Voice AI Tutor',
                    desc: 'Speak questions aloud and listen to page-grounded explanations hands-free.',
                  },
                ].map((tool) => (
                  <div key={tool.name} className="border-t border-[#E5E2DC] dark:border-[#26292E] pt-4">
                    <h3 className="text-sm font-semibold text-[#18181B] dark:text-[#F4F4F5]">
                      {tool.name}
                    </h3>
                    <p className="mt-1.5 text-sm text-[#57534E] dark:text-[#A1A1AA]">{tool.desc}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Architecture & Security Transparency */}
        <section id="architecture" className="mx-auto max-w-6xl px-6 py-16">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <p className="text-xs font-semibold text-[#1B5E4B] dark:text-[#34A07D]">
                04. Security & Data Architecture
              </p>
              <h2 className="mt-2 font-editorial text-3xl font-medium tracking-tight">
                PostgreSQL, pgvector, and strict row-level isolation.
              </h2>
            </div>
            <div className="lg:col-span-7 space-y-3 text-sm text-[#57534E] dark:text-[#A1A1AA]">
              {[
                '36-table Supabase PostgreSQL + pgvector (384-dim all-MiniLM-L6-v2) migration ready in supabase/migrations/.',
                'Row Level Security enforces student-only public signup, verified-teacher document ownership, and class-scoped textbook retrieval.',
                'Server-side Google Gemini integration keeps credentials isolated from browser bundles and treats document chunks as untrusted data.',
                'Zero Firebase dependencies—clean greenfield architecture designed for cost-efficient scaling.',
              ].map((line) => (
                <div key={line} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#1B5E4B] dark:text-[#34A07D]" />
                  <span>{line}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E5E2DC] dark:border-[#26292E] py-8">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-6 sm:flex-row sm:items-center sm:justify-between text-xs text-[#57534E] dark:text-[#A1A1AA]">
          <div className="flex items-center gap-3">
            <BrandMark />
            <span aria-hidden="true">·</span>
            <span>One connected campus. Smarter learning.</span>
          </div>
          <div className="flex items-center gap-5">
            <button type="button" onClick={() => openPortal('student')} className="hover:text-[#18181B] dark:hover:text-[#F4F4F5]">
              Student
            </button>
            <button type="button" onClick={() => openPortal('teacher')} className="hover:text-[#18181B] dark:hover:text-[#F4F4F5]">
              Teacher
            </button>
            <button type="button" onClick={() => openPortal('admin')} className="hover:text-[#18181B] dark:hover:text-[#F4F4F5]">
              Admin
            </button>
            <button type="button" onClick={() => navigate('/reader/doc-dbms-internals')} className="hover:text-[#18181B] dark:hover:text-[#F4F4F5]">
              AI Reader
            </button>
          </div>
        </div>
      </footer>

      <AuthModal
        open={authOpen}
        initialMode={authMode}
        onClose={() => setAuthOpen(false)}
      />
    </div>
  );
};
