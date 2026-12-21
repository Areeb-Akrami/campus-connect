import { useEffect, useState } from 'react';
import { useCampus } from '../../context/CampusContext';
import type {SubjectExtractedDiagram,SubjectSchemeQuestionEntry} from '../../types/campus';

type Evaluation = {
  schemeSource:string; awardedMarks:number; maxMarks:number; percentage:number; modelUsed:string; transcribedAnswer:string;
  schemeMatch:{matched:boolean;sourceLabel:string;questionNumber?:string;examSession?:string;pdfPage?:number;
    pdfUrl?:string;marksBreakdown?:string;schemeModificationNote?:string;officialPoints?:string[]};
  criterionBreakdown:{criterion:string;maxMarks:number;awardedMarks:number;status:string;comment:string}[];
  missingPoints:string[];improvementTips:string[];
  diagramCheck:{required:boolean;detectedInStudentSheet:boolean;feedback:string;referenceDiagram?:SubjectExtractedDiagram};
};
const panel='rounded-2xl border border-stone-400/30 bg-white dark:bg-[#15171A] p-5 space-y-4';
const field='block w-full mt-1.5 rounded-lg border border-stone-400/40 p-2.5 font-normal bg-transparent';
const section='text-xs font-semibold tracking-wide text-emerald-800 dark:text-emerald-300';

export function AnswerEvaluatorView({initialCode}:{initialCode:string}) {
  const {state,currentUser}=useCampus();
  const codes=[...new Set([initialCode,...state.subjects.map(s=>s.code),...state.documents.map(d=>d.subjectCode),
    ...state.examIntelligence.evaluationSchemes.map(s=>s.subjectCode)])].filter(Boolean).sort();
  const [code,setCode]=useState(initialCode);
  const [entries,setEntries]=useState<SubjectSchemeQuestionEntry[]>([]);
  const [status,setStatus]=useState('');
  const [question,setQuestion]=useState('');
  const [id,setId]=useState('');
  const [file,setFile]=useState<File>();
  const [preview,setPreview]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [report,setReport]=useState<Evaluation>();
  const url='/api/exam-intelligence/subject/'+encodeURIComponent(code);
  useEffect(()=>{
    const controller=new AbortController();
    setStatus('Checking the indexed schemes…');setEntries([]);
    fetch(url+'/evaluator-questions',{signal:controller.signal}).then(async r=>{
      if(!r.ok) throw new Error();
      const rows=await r.json();
      if(controller.signal.aborted)return;
      setEntries(rows);
      setStatus(rows.length ? 'Select the exact exam session or type a question.' : 'No indexed official scheme entries found. Paste your rubric or use a general estimate.');
    }).catch(()=>{if(!controller.signal.aborted)setStatus('Scheme index unavailable.');});
    return ()=>controller.abort();
  },[url]);
  useEffect(()=>{
    if(!file){setPreview('');return;}
    const src=URL.createObjectURL(file); setPreview(src);
    return ()=>URL.revokeObjectURL(src);
  },[file]);
  const match=report?.schemeMatch;
  const diagram=report?.diagramCheck.referenceDiagram;
  const studentPreview=preview && file && (file.type==='application/pdf'
    ? <iframe title="Submitted answer PDF" className="h-72 w-full rounded" src={preview}/>
    : <img src={preview} className="max-h-72 w-full rounded object-contain" alt="Your answer sheet"/>);
  return <section className="space-y-5 text-sm">
    <header><div className={section}>EXAM INTELLIGENCE</div><h1 className="text-2xl font-semibold">Answer Evaluator</h1>
      <p className="mt-1 opacity-75">Practice feedback only. Review the transcription before relying on the marks.</p></header>
    <div className="grid gap-5 xl:grid-cols-[minmax(0,4fr)_minmax(0,5fr)] items-start">
      <form className={panel} onChangeCapture={()=>{setReport(undefined);setError('');}} onSubmit={async e=>{
        e.preventDefault();
        const data=new FormData(e.currentTarget);
        if(!file)data.delete('answerSheet');
        if(!file && !String(data.get('typedAnswer')).trim())return setError('Type your answer or add an answer sheet.');
        data.set('schemeId',id);data.set('userId',currentUser.id);
        setBusy(true);setError('');setReport(undefined);
        try{
          const r=await fetch(url+'/evaluate-answer',{method:'POST',body:data});
          const result=await r.json();
          if(!r.ok)throw new Error(result.error);
          setReport(result);
        }catch(e){setError(e instanceof Error?e.message:'Could not grade this submission.');}
        finally{setBusy(false);}
      }}>
        <fieldset disabled={busy} className="space-y-4 min-w-0">
          <div className="grid grid-cols-2 gap-3">
            <label>Subject<select className={field} value={code} onChange={e=>{setCode(e.target.value);setId('');setQuestion('');setFile(undefined);}}>
              {codes.map(c=><option key={c}>{c}</option>)}</select></label>
            <label>Marks if unmatched<input type="number" className={field} min={1} max={100} name="requestedMarks" placeholder="Default 10"/></label>
          </div>
          <p className="text-xs opacity-75">{status}</p>
          <div className="flex flex-wrap gap-1.5 max-h-36 overflow-auto">
            {entries.map(q=><button key={q.id} type="button" title={q.questionText} aria-pressed={id===q.id}
              className="rounded-lg px-2.5 py-2 text-xs border border-stone-400/30 aria-pressed:bg-emerald-800 aria-pressed:text-white hover:underline"
              onClick={()=>{setQuestion(q.questionText);setId(q.id);setReport(undefined);setError('');}}>
              {q.questionNumber} · {q.examSession} · {q.totalMarks}M</button>)}
          </div>
          <label className="block">Question<textarea className={field} name="questionQuery" required maxLength={2000}
            value={question} placeholder="Question text or number" onChange={e=>{setQuestion(e.target.value);setId('');}}/></label>
          <div key={code} className="space-y-3">
            <label className="block">Your answer<textarea className={field} rows={5} maxLength={24000} name="typedAnswer" placeholder="Type here or upload your work below"/></label>
            <label className="block">Answer sheet · PDF, PNG, JPG or WebP, up to 20 MB
              <input className={field} type="file" name="answerSheet" accept=".pdf,.png,.jpg,.jpeg,.webp"
                onChange={e=>{const f=e.target.files?.[0];if(f && (f.size>20*1024*1024 || !['application/pdf','image/jpeg','image/png','image/webp'].includes(f.type))){
                  e.target.value='';setFile(undefined);setError('Select a supported file up to 20 MB.');return;}setFile(f);}}/></label>
            {studentPreview}
            <label className="block">Your rubric if no official match (optional)<textarea name="customRubric" maxLength={8000} className={field}/></label>
          </div>
          <p className="text-xs opacity-75">Work is sent to the configured AI providers. Remove personal details before uploading.</p>
          <button className="rounded-lg bg-emerald-800 text-white w-full py-3 font-semibold disabled:opacity-60">{busy?'Reading and grading…':'Evaluate answer'}</button>
        </fieldset>
        {error && <p role="alert">{error}</p>}
      </form>
      <div className={panel} aria-live="polite">
        {!report || !match ? <><h2 className="font-semibold text-lg">Evaluation report</h2>
          <p>{busy?'Checking your response against the available evidence…':'Choose a scheme question to see its marking criteria after grading. Unmatched responses are clearly labeled.'}</p></> :
          <>
            <p className={section}>{match.sourceLabel}</p>
            <div className="flex items-center justify-between"><strong className="text-3xl">{report.awardedMarks} / {report.maxMarks}</strong>
              <span className="rounded-full bg-emerald-500/15 px-3 py-1">{report.percentage}%</span></div>
            {match.matched && <div className="space-y-1">
              <a href={match.pdfUrl+'#page='+match.pdfPage} target="_blank" rel="noreferrer" className="underline">{match.examSession} · {match.questionNumber} · PDF p.{match.pdfPage}</a>
              <p>{match.marksBreakdown}</p><p>{match.schemeModificationNote}</p>
              <details><summary>Official marking points</summary>{match.officialPoints?.map((p,i)=><p key={i}>{p}</p>)}</details>
            </div>}
            <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th>Criterion</th><th>Marks</th><th>Status</th></tr></thead>
              <tbody>{report.criterionBreakdown.map((r,i)=><tr key={i} className="align-top border-t border-stone-400/25">
                <td className="py-3 pr-3"><b>{r.criterion}</b><p>{r.comment}</p></td><td className="py-3 pr-3 whitespace-nowrap">{r.awardedMarks}/{r.maxMarks}</td><td className="capitalize py-3">{r.status}</td></tr>)}</tbody></table></div>
            {(['missingPoints','improvementTips'] as const).map(k=><div key={k}><h3 className={section}>{k==='missingPoints'?'Missing examiner keywords & points':'Improvement tips'}</h3>
              <ul className="list-disc pl-5">{report[k].map((item,i)=><li key={i}>{item}</li>)}</ul>{!report[k].length && 'None flagged.'}</div>)}
            <h3 className={section}>Diagram verification · {report.diagramCheck.required?'Required':'Optional'}</h3>
            <p>{report.diagramCheck.detectedInStudentSheet?'Drawing detected. ':'No drawing confirmed. '}{report.diagramCheck.feedback}</p>
            {diagram && <div className="grid gap-3 sm:grid-cols-2"><div>Your work{studentPreview || <p>Typed response</p>}</div>
              <figure>Scheme reference<img src={diagram.imageUrl} alt={diagram.title}/><figcaption>{diagram.caption}</figcaption></figure></div>}
            <details><summary>Review transcription</summary><p className="whitespace-pre-wrap break-words">{report.transcribedAnswer}</p></details>
            <small>AI assessment · {report.modelUsed}</small>
          </>}
      </div>
    </div>
  </section>;
}
