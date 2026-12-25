import {readFile} from 'node:fs/promises';
import {extractPdfPagesWithOcr} from './pdfPipeline.ts';

process.once('message',async (input:{file:string,fileName:string,title:string,printedPageOffset:number})=>{
  try {
    const result=await extractPdfPagesWithOcr(await readFile(input.file),{
      ...input,geminiClient:null,maxInlineOcrPages:0,
      onPage:(page,total)=>process.send?.({page,total})
    });
    process.send?.({result},()=>process.disconnect());
  } catch(error){
    process.send?.({error:error instanceof Error?error.message:'Extraction failed'},()=>process.disconnect());
  }
});
