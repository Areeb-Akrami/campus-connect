import { useEffect, useRef, useState } from 'react';
import type { AcademicDocument, DocumentStudyPack, StudyPackQuizQuestion } from '../types/campus';

type Result = {scopeLabel: string; modelUsed: string; notice?: string; summaryBullets?: string[]; questions?: StudyPackQuizQuestion[]};
type Tab = 'summary' | 'glossary' | 'quiz';
const action = 'rounded-lg bg-[#1B5E4B] px-3 py-2 text-white disabled:opacity-50';
const secondary = 'rounded-lg border border-stone-400/50 px-2.5 py-1.5 hover:underline';

export function ReaderStudyPack({doc, page, jump}: {doc:AcademicDocument; page:number; jump:(n:number)=>void}) {
  const [tab,setTab] = useState<Tab>('summary');
  const [pack,setPack] = useState(doc.studyPack);
  const [mode,setMode] = useState<'full'|'topic'|'page'>('full');
  const [topic,setTopic] = useState('');
  const [range,setRange] = useState(String(page));
  const [quizRange,setQuizRange] = useState('');
  const [summary,setSummary] = useState<Result>();
  const [quiz,setQuiz] = useState<Result>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [quizSelections,setQuizSelections] = useState<Record<string,number>>({});
  const [quizSubmitted,setQuizSubmitted] = useState(false);
  const request = useRef<AbortController | null>(null);
  const reset = () => { setQuizSubmitted(false); setQuizSelections({}); };
  const indexed = new Map(doc.pages.map(p => [p.pdfPage,p]));
  const cite = (n?:number) => {
    if (!n || !indexed.has(n)) return null;
    const printed = indexed.get(n)?.printedLabel ?? indexed.get(n)?.printedPage;
    return <button type="button" className="mx-1 inline-block rounded bg-emerald-500/10 px-2 py-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:underline"
      onClick={() => jump(n)}>PDF p.{n}{printed != null ? ' · Printed p.' + printed : ''}</button>;
  };
  async function generate(kind: 'study-pack'|'summary'|'quiz', force=false) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError('');
    if (kind !== 'summary') { reset(); setQuiz(undefined); }
    if (kind !== 'quiz') setSummary(undefined);
    try {
      const body = kind === 'summary' ? {mode,topic,pageRange:range} : kind === 'quiz' ? {pageRange:quizRange} : {force};
      const res = await fetch('/api/documents/' + encodeURIComponent(doc.id) + '/' + kind, {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body), signal:controller.signal,
      });
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (!res.ok) throw new Error(data.notice || data.error || 'Generation failed.');
      if (kind === 'study-pack') setPack(data.studyPack as DocumentStudyPack);
      else if (kind === 'quiz') setQuiz(data);
      else setSummary(data);
    } catch(e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Request failed.');
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }
  useEffect(() => {
    if (!doc.studyPack) void generate('study-pack');
    return () => request.current?.abort();
  }, [doc.id]);
  const result = tab === 'summary' ? summary : tab === 'quiz' ? quiz : undefined;
  const full = tab === 'glossary' || (tab === 'summary' ? mode === 'full' : !quizRange.trim());
  const questions = (full ? pack?.quizQuestions : quiz?.questions)?.filter(q => q.options.length === 4 && q.pdfPage && indexed.has(q.pdfPage)) || [];
  const bullets = summary?.summaryBullets || (full ? pack?.summaryBullets : undefined) || [];
  const score = questions.filter(q => q.correctIndex === quizSelections[q.id]).length;
  const current = (n:string) => {
    if (tab === 'quiz') { setQuizRange(n); setQuiz(undefined); reset(); }
    else { setRange(n); setSummary(undefined); }
    setError('');
  };
  const label = tab === 'quiz' && !full ? 'Generate Quiz' : full ? 'Regenerate full book' : mode === 'page' ? 'Summarize Page' : 'Summarize Topic';
  return <div className="min-h-0 flex-1 overflow-auto space-y-4 p-4 text-sm" data-testid="study-pack-pane">
    <nav className="flex flex-wrap gap-1 border-b border-stone-400/30 pb-2">
      {(['summary','glossary','quiz'] as const).map((id,i) => <button key={id} aria-pressed={tab === id}
        className="rounded-md p-2 text-xs font-semibold aria-pressed:bg-emerald-600/15" onClick={() => {setTab(id);setError('');}}>
        {['1-Page Summary','Glossary','Practice Quiz'][i]}</button>)}
    </nav>
    <form className="flex flex-wrap items-center gap-2 text-xs" onSubmit={e => {
      e.preventDefault();
      if (!busy) void generate(full ? 'study-pack' : tab === 'quiz' ? 'quiz' : 'summary',full);
    }}>
      {tab === 'summary' && <div className="flex w-full gap-1">
        {(['full','topic','page'] as const).map((id,i) => <button key={id} type="button" disabled={busy} aria-pressed={mode === id}
          className={secondary + ' aria-pressed:border-emerald-600 aria-pressed:font-bold'}
          onClick={() => {setMode(id);setSummary(undefined);setError('');}}>{['Full Book','By Topic','By Page'][i]}</button>)}
      </div>}
      {tab === 'summary' && mode === 'topic' && <input required disabled={busy} maxLength={240} value={topic}
        className="flex-1 min-w-40 rounded-lg border border-stone-400/50 p-2" placeholder="Enter topic, e.g. Go-Back-N ARQ"
        onChange={e => {setTopic(e.target.value);setSummary(undefined);setError('');}} />}
      {(tab === 'quiz' || (tab === 'summary' && mode === 'page')) && <>
        <input disabled={busy} aria-label="PDF page or range" value={tab === 'quiz' ? quizRange : range}
          className="flex-1 min-w-32 rounded-lg border border-stone-400/50 p-2" placeholder={tab === 'quiz' ? 'Full book or 55-57' : '55 or 55-57'}
          onChange={e => current(e.target.value)} />
        <button type="button" className={secondary} disabled={busy} onClick={() => current(String(page))}>Use current page (p.{page})</button>
        {tab === 'quiz' && !full && <button type="button" disabled={busy} className={secondary} onClick={() => current('')}>Full Book</button>}
      </>}
      <button disabled={busy} className={action}>{busy ? 'Generating…' : label}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {!busy && !error && (result || (full && pack)) && <>
      <div className="text-xs opacity-80">{result?.scopeLabel || 'Full book'} · {result?.modelUsed || pack?.modelUsed}</div>
      <p role="status">{result?.notice || (full ? pack?.notice : '')}</p>
      {tab === 'summary' && <ul className="list-disc pl-5 space-y-3">{bullets.map((b,i) =>
        <li key={i}>{b.split(/\[(?:PDF\s*)?p(?:age)?\.?\s*(\d+)\]/gi).map((part,j) =>
          <span key={j}>{j%2 ? cite(Number(part)) : part}</span>)}</li>)}</ul>}
      {tab === 'glossary' && (pack?.glossary.length ? pack.glossary.map((item,i) => <div key={i}>
        <strong>{item.term}</strong> {cite(item.pdfPage)}<p>{item.definition}</p></div>) : <p>No verified glossary terms available.</p>)}
      {tab === 'quiz' && (questions.length ? <>
        {quizSubmitted && <strong role="status">Score: {score}/{questions.length}</strong>}
        {questions.map((q,i) => <fieldset key={q.id} className="space-y-1.5">
          <legend className="mb-2 font-semibold">{i+1}. {q.question}</legend>
          {q.options.map((option,j) => <button disabled={quizSubmitted} key={j} aria-pressed={quizSelections[q.id] === j}
            className={secondary + ' w-full text-left ' + (quizSubmitted && j === q.correctIndex ? 'bg-emerald-500/20' :
              quizSelections[q.id] === j ? quizSubmitted ? 'bg-red-500/15' : 'bg-sky-500/15' : '')}
            onClick={() => setQuizSelections(prev => ({...prev,[q.id]:j}))}>{String.fromCharCode(65+j)}. {option}</button>)}
          {quizSubmitted && <p className="text-xs leading-6">Answer {String.fromCharCode(65+q.correctIndex)} · {q.explanation} {cite(q.pdfPage)}</p>}
        </fieldset>)}
        <button className={action} disabled={Object.keys(quizSelections).length < questions.length}
          onClick={() => quizSubmitted ? reset() : setQuizSubmitted(true)}>{quizSubmitted ? 'Retake Quiz' : 'Check Answers'}</button>
      </> : !result?.notice && <p>No verified questions available for this scope.</p>)}
    </>}
  </div>;
}
