import type {StudentFile} from './studentFiles';
import {practiceJson} from './aiProviderManager';

export const focuses=['all','logic','complexity','edge_cases','viva_mix'];
const categories=['concept','code_walkthrough','complexity','edge_case','modification'];
const string=(v:unknown):v is string=>typeof v==='string' && !!v.trim();
const strings=(v:unknown):v is string[]=>Array.isArray(v)&&v.every(string);
export interface VivaQuestion {
  id:string; category:string; difficulty:string; question:string; expectedKeyPoints:string[]; codeLineRef?:string;
}
export async function generateViva(input:{code:string;title:string;language:string;focus:string;count:number},file?:StudentFile) {
  const material=[input.code,file?.extractedText].filter(Boolean).join('\n');
  const result=await practiceJson(
    'Examine ONLY the supplied lab program, experiment or manual. Infer the language if unspecified. Return JSON {language:string,programSummary:string,vivaQuestions:[{category,difficulty,question,expectedKeyPoints:string[],codeLineRef?:string}]}. Explain logic, key functions, time and space costs if applicable, sample I/O and pitfalls. Generate exactly count distinct viva questions on the requested focus. Use concept, code_walkthrough, complexity, edge_case or modification categories and easy, medium or hard difficulty. Only include line references for visible source lines. Return {} if unreadable.',
    input, data=>{
      if(!string(data?.programSummary) || !Array.isArray(data.vivaQuestions) || data.vivaQuestions.length!==input.count ||
        new Set(data.vivaQuestions.map((q:any)=>q.question)).size!==input.count) return null;
      const questions:VivaQuestion[]=[];
      for(const q of data.vivaQuestions) {
        if(!categories.includes(q.category)||!['easy','medium','hard'].includes(q.difficulty)||
          !string(q.question)||!strings(q.expectedKeyPoints)||!q.expectedKeyPoints.length) return null;
        questions.push({id:String(questions.length+1),question:q.question,expectedKeyPoints:q.expectedKeyPoints,
          category:q.category,difficulty:q.difficulty,codeLineRef:string(q.codeLineRef)?q.codeLineRef:undefined});
      }
      return {language:string(data.language)?data.language:input.language,programSummary:data.programSummary,vivaQuestions:questions};
    },file);
  if(result) return {...result,programContext:result.programSummary+'\n'+material.slice(0,24000)};
  if(!material.trim()) return null;
  // Offline practice is literal source recall only, never invented algorithm analysis.
  const lines=material.split('\n');
  const questions:VivaQuestion[]=[];
  for(const [i,line] of lines.entries()) {
    const token=line.match(/[a-zA-Z_]\w{2,}/g)?.sort((a,b)=>b.length-a.length)[0];
    if(!token || line.length>300 || questions.length>=input.count) continue;
    questions.push({id:String(i+1),category:'code_walkthrough',difficulty:'easy',codeLineRef:String(i+1),
      question:'Restore the missing token on line '+(i+1)+': '+line.replace(token,'____'),expectedKeyPoints:[token]});
  }
  return questions.length ? {language:input.language,programContext:material,aiSource:'local',modelUsed:'Source recall',
    programSummary:lines.length+' lines. Providers unavailable. Only source recall is available, without focus or complexity analysis.',vivaQuestions:questions} : null;
}

export interface VivaSubmission {programContext:string;question:string;expectedKeyPoints:string[];studentAnswer:string}
export async function gradeViva(input:VivaSubmission) {
  const result=await practiceJson('Solve only the current question by tracing the supplied source before grading. Source code takes precedence over summary. An empty expectedKeyPoints list means derive criteria from the current cross-question. Accept equivalent reasoning and concise correct answers. Award 10 if the answer covers the question completely. Do not penalize omitted details that were not asked. List only actual errors or required omissions in whatWasMissed, not optional improvements. Return {examinerModelAnswer:string,whatWasRight:string[],whatWasMissed:string[],scoreOutOf10:number,followUpQuestion:string}. Ask one new targeted cross-question based on the response.',
    input,d=>{
      if(!Number.isFinite(d?.scoreOutOf10)||d.scoreOutOf10<0||d.scoreOutOf10>10||!strings(d.whatWasRight)||!strings(d.whatWasMissed)||
        !string(d.examinerModelAnswer)||!string(d.followUpQuestion)) return null;
      return {scoreOutOf10:d.scoreOutOf10,whatWasRight:d.whatWasRight,whatWasMissed:d.whatWasMissed,
        examinerModelAnswer:d.examinerModelAnswer,followUpQuestion:d.followUpQuestion};
    });
  const keys=input.expectedKeyPoints;
  if(!result && !keys.length) return null;
  const found=keys.filter(k=>input.studentAnswer.toLowerCase().includes(k.toLowerCase()));
  const missing=keys.filter(k=>!found.includes(k));
  const grade=result || {aiSource:'local',modelUsed:'Literal key-point overlap only',scoreOutOf10:Math.round(10*found.length/keys.length),
    whatWasRight:found,whatWasMissed:missing,examinerModelAnswer:keys.join('\n'),
    followUpQuestion:'How would you demonstrate “'+(missing[0] || found[0])+'” using your submission?'};
  const n=grade.scoreOutOf10;
  return {...grade,verdict:n>=9?'Excellent':n>=7?'Good':n>0?'Needs Improvement':'Incorrect'};
}
