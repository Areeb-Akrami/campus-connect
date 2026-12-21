import { useEffect, useRef, useState } from 'react';
import type {VivaQuestion} from '../lib/labViva';

type Session={programSummary:string;programContext:string;vivaQuestions:VivaQuestion[];modelUsed:string;language:string};
type Grade={scoreOutOf10:number;verdict:string;whatWasRight:string[];whatWasMissed:string[];
  examinerModelAnswer:string;followUpQuestion:string;modelUsed:string;aiSource:string};
interface Dictation {
  lang:string; start():void; abort():void;
  onresult:(e:{results:ArrayLike<ArrayLike<{transcript:string}>>})=>void;
  onerror:()=>void; onend:()=>void;
}
const panel='rounded-2xl border border-stone-400/30 p-5 bg-white dark:bg-[#15171A] space-y-4 min-w-0';
const field='mt-1.5 block w-full rounded-lg border border-stone-400/40 bg-transparent px-3 py-2.5 text-sm';
const primary='rounded-lg py-2.5 px-4 font-semibold bg-emerald-800 text-white disabled:opacity-50';
const secondary='rounded-lg border border-stone-400/40 px-3 py-2 text-xs font-semibold hover:underline disabled:opacity-50';
const eyebrow='text-xs font-semibold tracking-wide text-emerald-800 dark:text-emerald-300';

async function submit(path:string,body:FormData|object) {
  const response=await fetch('/api/lab-viva/'+path,{method:'POST',signal:AbortSignal.timeout(65000),
    ...(body instanceof FormData ? {body} : {headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  const data=await response.json();
  if(!response.ok) throw new Error(data.error || 'Please retry.');
  return data;
}

export function LabVivaPracticeView(){
  const [session,setSession]=useState<Session>();
  const [index,setIndex]=useState(0);
  const [cross,setCross]=useState('');
  const [answer,setAnswer]=useState('');
  const [grade,setGrade]=useState<Grade>();
  const [scores,setScores]=useState<number[]>([]);
  const [reveal,setReveal]=useState(false);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [listening,setListening]=useState(false);
  const mic=useRef<Dictation|null>(null);
  const speaking=useRef(false);
  const browser=window as Window & {SpeechRecognition?:new()=>Dictation;webkitSpeechRecognition?:new()=>Dictation};
  const Recognition=browser.SpeechRecognition || browser.webkitSpeechRecognition;
  const q=session?.vivaQuestions[index];
  const prompt=cross || q?.question;
  const total=session?.vivaQuestions.length || 0;
  function silence(){
    const active=mic.current;
    mic.current=null; active?.abort();
    if(speaking.current) window.speechSynthesis?.cancel();
    speaking.current=false;
  }
  useEffect(()=>()=>silence(),[]);
  function reset(){
    silence(); setListening(false);setAnswer(''); setGrade(undefined); setCross('');setReveal(false);setError('');
  }
  function dictate(){
    silence();
    if(listening || !Recognition){setListening(false);return;}
    const voice=new Recognition();
    mic.current=voice;
    voice.lang='en-IN';
    voice.onresult=e=>{if(mic.current===voice)setAnswer(old=>(old+' '+e.results[0][0].transcript).trim());};
    voice.onend=()=>{if(mic.current===voice){mic.current=null;setListening(false);}};
    voice.onerror=()=>{if(mic.current===voice){setError('Dictation unavailable. Type your answer below.');voice.onend();}};
    try{setListening(true);voice.start();}catch{voice.onerror();}
  }
  async function gradeAnswer(){
    if(!session || !q || !answer.trim() || busy)return;
    silence();setListening(false);setBusy('grading');setError('');
    try{
      const result:Grade=await submit('evaluate',{programContext:session.programContext,question:prompt,
        expectedKeyPoints:cross?[]:q.expectedKeyPoints,studentAnswer:answer});
      setGrade(result); setScores(prev=>[...prev,result.scoreOutOf10]);
    }catch(e){setError(e instanceof Error?e.message:'Grading failed.');}
    finally{setBusy('');}
  }
  return <section className="space-y-5 text-sm">
    <header className="flex flex-wrap justify-between gap-3 items-center">
      <div><p className={eyebrow}>ACADEMICS</p><h1 className="text-2xl font-semibold">Lab &amp; Viva Practice</h1></div>
        <div className="rounded-xl bg-emerald-600/10 px-4 py-2 tabular-nums">
        Session score <strong>{scores.reduce((a,b)=>a+b,0).toFixed(1)} / {scores.length*10}</strong> · {scores.length} graded</div>
    </header>
    {error && <p role="alert" className="rounded-lg bg-amber-500/10 p-3">{error}</p>}
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,4fr)_minmax(0,5fr)]">
      <form className={panel} onSubmit={async e=>{
        e.preventDefault();
        const data=new FormData(e.currentTarget);
        const file=data.get('file') as File;
        if(!file.name)data.delete('file');
        if(file.size>20*1024*1024)return setError('Upload a file up to 20 MB.');
        if(!file.name && !String(data.get('code')).trim())return setError('Paste your program or upload a file.');
        setBusy('generating');setError('');silence();setListening(false);
        try{
          const result=await submit('generate',data);
          reset();setSession(result);setScores([]);setIndex(0);
        }catch(e){setError(e instanceof Error?e.message:'Generation failed.');}
        finally{setBusy('');}
      }}>
        <fieldset disabled={!!busy} className="space-y-4 min-w-0">
          <h2 className="text-lg font-semibold">Your experiment</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Title<input className={field} name="title" placeholder="Optional" maxLength={200}/></label>
            <label>Language<input className={field} name="language" placeholder="Auto-detect" maxLength={60}/></label>
          </div>
          <label className="block">Lab manual, code or screenshot
            <input className={field} name="file" type="file" accept=".c,.cpp,.py,.java,.js,.ts,.sql,.html,.txt,.md,.pdf,.png,.jpg,.jpeg,.webp"/></label>
          <label className="block">Program or experiment notes
            <textarea className={field+' font-mono'} name="code" rows={9} maxLength={24000} spellCheck={false} placeholder="Paste your actual source or procedure…"/></label>
          <div className="grid grid-cols-[1fr_6rem] gap-3">
            <label>Focus<select name="focus" className={field}>
              <option value="all">All topics</option><option value="logic">Program logic</option>
              <option value="complexity">Complexity</option><option value="edge_cases">Edge cases</option>
              <option value="viva_mix">Mixed viva</option></select></label>
            <label>Questions<input name="count" type="number" className={field} defaultValue={5} min={1} max={8} required/></label>
          </div>
          <p className="text-xs opacity-75">Up to 20 MB. AI providers analyze your submission without running it. Remove secrets first. Generating starts a new session.</p>
          <button className={primary+' w-full'}>{busy==='generating'?'Preparing your viva…':'Generate Live Viva Questions'}</button>
        </fieldset>
      </form>
      <div className={panel} aria-live="polite">
        {!session ? <><h2 className="text-lg font-semibold">Viva examiner</h2>
          <p>Submit an experiment to practice one question at a time. You can answer a follow-up before moving on.</p></> : <>
          <div className="flex justify-between flex-wrap gap-2"><span className={eyebrow}>{session.language} · {session.modelUsed}</span>
            {q && <span>Question {index+1} of {total}</span>}</div>
          <progress max={total} value={index} className="w-full h-1.5 accent-emerald-700"/>
          <details><summary className="cursor-pointer font-semibold">Algorithm &amp; Complexity Quick Brief</summary>
            <p className="mt-2 whitespace-pre-wrap break-words">{session.programSummary}</p></details>
          {q ? <>
            <p className={eyebrow}>{cross?'Cross-question':q.category.replaceAll('_',' ')+' · '+q.difficulty}
              {!cross && q.codeLineRef && ' · '+q.codeLineRef}</p>
            <h2 className="text-lg font-semibold">{prompt}</h2>
            <div className="flex gap-2 flex-wrap">
              {window.speechSynthesis && <button className={secondary} disabled={!!busy || listening} onClick={()=>{
                silence(); speaking.current=true; window.speechSynthesis.speak(new SpeechSynthesisUtterance(prompt));
              }}>Read question aloud</button>}
              {Recognition && !grade && <button className={secondary} disabled={!!busy} onClick={dictate}>{listening?'Stop dictation':'Dictate answer'}</button>}
              {!cross && !grade && !reveal && <button className={secondary} onClick={()=>setReveal(true)}>Reveal key points</button>}
            </div>
            {!cross && (reveal || grade) && <ul className="list-disc pl-5">{q.expectedKeyPoints.map((s,i)=><li key={i}>{s}</li>)}</ul>}
            <textarea className={field} rows={4} aria-label="Viva answer" placeholder="Explain your reasoning…" disabled={!!grade || !!busy}
              value={answer} maxLength={8000} onChange={e=>setAnswer(e.target.value)}/>
            {!grade ? <button disabled={!answer.trim()||!!busy} className={primary} onClick={gradeAnswer}>
              {busy==='grading'?'Reviewing…':'Submit Answer for Examiner Grading'}</button> : <>
              <div className="rounded-xl bg-emerald-500/10 p-4 space-y-2">
                <b>{grade.scoreOutOf10}/10 · {grade.verdict}</b><p className="text-xs">{grade.modelUsed} · Practice estimate, review against your program.</p>
                <p><b>Correct </b>{grade.whatWasRight.join(' · ') || 'None identified'}</p>
                <p><b>Missing </b>{grade.whatWasMissed.join(' · ') || 'None identified'}</p>
                <p><b>Model answer </b>{grade.examinerModelAnswer}</p>
              </div>
              <p><b>Follow-up </b>{grade.followUpQuestion}</p>
              <button disabled={!!busy} className={secondary} onClick={()=>{reset();setCross(grade.followUpQuestion);}}>Answer follow-up</button>
            </>}
            <button className={secondary+' ml-2'} disabled={!!busy} onClick={()=>{reset();setIndex(index+1);}}>
              {index+1===total?'Finish session':grade || cross?'Next question':'Skip question'}</button>
          </> : <><h2 className="text-lg font-semibold">Session complete</h2><p>Only submitted answers and follow-ups count toward your score.</p>
            <button className={secondary} onClick={()=>{reset();setIndex(0);setScores([]);}}>Practice again</button></>}
        </>}
      </div>
    </div>
  </section>;
}
