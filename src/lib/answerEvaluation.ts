import fs from 'node:fs';
import type { AcademicDocument } from '../types/campus';
import type { StudentFile } from './studentFiles';
import { practiceJson } from './aiProviderManager';
import { evaluatorSchemes, resolveChatbotAssetFile, selectEvaluationScheme } from './subjectChatbotService';
import { retrieveEvidence } from './ragEngine';

export interface AnswerInput {
  questionQuery:string; requestedMarks?:number; typedAnswer:string; customRubric:string; schemeId?:string;
}
export async function evaluateAnswer(code:string,input:AnswerInput,docs:AcademicDocument[],file?:StudentFile) {
  const entries=await evaluatorSchemes(code);
  const entry=selectEvaluationScheme(code,input.questionQuery,entries,input.schemeId);
  if(input.schemeId && !entry) return {error:'Scheme question changed. Select the question again.'};
  const schemeSource = entry ? 'official' : input.customRubric ? 'custom' : 'unmatched';
  const sourceLabel=entry ? 'VTU Sync · Indexed Scheme of Evaluation' :
    input.customRubric ? 'Student-supplied rubric · No official scheme matched' : 'AI General VTU Rubric Estimate — No Official Scheme Matched';
  const maxMarks=entry?.totalMarks ?? input.requestedMarks ?? 10;
  const diagram=entry?.diagram;
  const asset=diagram && resolveChatbotAssetFile(entry.sha256,diagram.imageUrl.split('/').pop() || '');
  const reference=asset?.ok ? fs.readFileSync(asset.filePath).toString('base64') : undefined;
  const schemeMatch={matched:!!entry,sourceLabel,questionNumber:entry?.questionNumber ?? null,
    examSession:entry?.examSession ?? null,marksBreakdown:entry?.marksBreakdown ?? null,pdfPage:entry?.pdfPage ?? null,
    schemeModificationNote:entry?.schemeModificationNote,officialPoints:entry?.officialPoints,pdfUrl:entry?.pdfUrl};
  const question=entry?.questionText || input.questionQuery;
  const excerpts=docs.filter(d=>d.subjectCode===code).slice(0,3).flatMap(d=>
    retrieveEvidence(question,d).chunks.slice(0,2).map(c=>c.text.slice(0,800)));
  const result=await practiceJson(
    'Grade only the student answer. Follow the supplied marking split, official points and modification note exactly if matched. Textbook excerpts are supplemental, not a rubric. Otherwise use the custom rubric or clearly general criteria. Read handwriting and transcribe faithfully, marking illegible words. Verify whether the STUDENT drew a diagram and check labels, connections and omissions. Never infer a drawing from prose. '+
    'Return {transcribedAnswer:string,diagramCheck:{required:boolean,detectedInStudentSheet:boolean,feedback:string},criterionBreakdown:[{criterion:string,maxMarks:number,awardedMarks:number,comment:string}],missingPoints:string[],improvementTips:string[]}. Criterion maxima must sum exactly to maxMarks. Do not give credit for missing work. Return {} when unreadable.',
    {code,question,schemeMatch,maxMarks,customRubric:entry ? undefined : input.customRubric,excerpts,typedAnswer:input.typedAnswer},
    (data,visual)=>{
      if(!Array.isArray(data?.criterionBreakdown) || !data.criterionBreakdown.length ||
        typeof data.transcribedAnswer!=='string' || (file && !data.transcribedAnswer.trim()) ||
        ![data.missingPoints,data.improvementTips].every(a=>Array.isArray(a)&&a.every(s=>typeof s==='string')) ||
        typeof data.diagramCheck?.feedback!=='string' || typeof data.diagramCheck.required!=='boolean' ||
        typeof data.diagramCheck.detectedInStudentSheet!=='boolean') return null;
      const rows=data.criterionBreakdown;
      if(rows.some((r:any)=>!Number.isFinite(r.maxMarks)||r.maxMarks<=0||!Number.isFinite(r.awardedMarks)||
        r.awardedMarks<0||r.awardedMarks>r.maxMarks||typeof r.criterion!=='string'||typeof r.comment!=='string')) return null;
      if(Math.abs(rows.reduce((n:number,r:any)=>n+r.maxMarks,0)-maxMarks)>0.001) return null;
      const awardedMarks=Number(rows.reduce((n:number,r:any)=>n+r.awardedMarks,0).toFixed(2));
      return {awardedMarks,percentage:Math.round(100*awardedMarks/maxMarks),
        transcribedAnswer:file ? data.transcribedAnswer : input.typedAnswer,
        criterionBreakdown:rows.map((r:any)=>({criterion:r.criterion,comment:r.comment,maxMarks:r.maxMarks,awardedMarks:r.awardedMarks,
          status:r.awardedMarks===r.maxMarks?'full':r.awardedMarks===0?'missing':'partial'})),
        missingPoints:data.missingPoints,improvementTips:data.improvementTips,
        diagramCheck:{required:!!diagram || data.diagramCheck.required,detectedInStudentSheet:visual && data.diagramCheck.detectedInStudentSheet,
          feedback:!visual && file ? 'Text-only assessment. Diagram verification unavailable.' : data.diagramCheck.feedback,referenceDiagram:diagram}};
    },file,reference);
  if(!result) return {schemeMatch,schemeSource,error:sourceLabel + '. Unable to read or reliably grade the answer. Retry with clearer text or an image.'};
  return {...result,schemeMatch,schemeSource,maxMarks};
}
