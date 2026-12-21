import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { parseExamMarkdown } from '../components/ExamAnswerRenderer';
import type { AcademicDocument, ChatMessage } from '../types/campus';

const green = rgb(.08,.34,.27);
const ink = rgb(.12,.16,.2);
const grey = rgb(.32,.37,.42);
const rule = rgb(.82,.86,.85);
const pale = rgb(.94,.97,.96);
const margin = 46, width = 503, bottom = 54, top = 780;
const plain = (s:string) => s.replace(/\*\*(.+?)\*\*/g,'$1').replace(/\x60([^\x60]+)\x60/g,'$1')
  .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,'$1 ($2)').replace(/<br\s*\/?>/gi,' ');

type ChatDiagram = {id:string;imageUrl:string;caption:string;pdfPage:number;printedLabel?:string};
export async function createAnswerPdf(book: Pick<AcademicDocument,'id'|'title'|'subjectCode'>, messages:(ChatMessage & {chatDiagrams?:ChatDiagram[]})[]) {
  const pdf = await PDFDocument.create();
  const section = book.id.startsWith('subject:') ? 'Super Intelligence' : 'Answer Generator';
  pdf.setTitle(book.title + ' — '+section);
  pdf.setCreator('Campus Connect');
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.Courier);
  const charset = new Set(normal.getCharacterSet());
  const native = (str:string) => Array.from(str).every(c=>charset.has(c.codePointAt(0)!));
  // Standard PDF fonts cannot encode all math symbols or non-Latin scripts.
  // Use browser font shaping for just those lines; ordinary text stays selectable.
  let canvas:HTMLCanvasElement|undefined;
  function context(font:PDFFont,size:number) {
    canvas ??= document.createElement('canvas');
    const ctx=canvas.getContext('2d')!;
    ctx.font=(font===bold?'bold ':'') + size*3 + 'px ' + (font===mono?'monospace':'Arial, sans-serif');
    return ctx;
  }
  function wrap(text:string,font:PDFFont,size:number,max:number) {
    const widthOf=(s:string)=>native(s) ? font.widthOfTextAtSize(s,size) : context(font,size).measureText(s).width/3;
    const lines:string[]=[];
    for(const raw of text.replace(/\t/g,'    ').replace(/\r/g,'').split('\n')) {
      let line='';
      for(const word of raw.match(/\S+| +/g) || []) {
        if(widthOf(line+word)<=max){line+=word;continue;}
        if(line.trim()){lines.push(line.trimEnd());line='';}
        if(!word.trim()) continue;
        for(const c of word) {
          if(widthOf(line+c)>max){lines.push(line);line='';}
          line+=c;
        }
      }
      lines.push(line.trimEnd());
    }
    return lines;
  }
  let page=pdf.addPage([595,842]);
  let y=top;
  let number=0, missingFigures=0;
  function reserve(height:number) {
    if(y-height<bottom){page=pdf.addPage([595,842]);y=top;}
  }
  async function draw(s:string,x:number,baseline:number,font:PDFFont,size:number,color=ink) {
    if(!s) return;
    if(native(s)){page.drawText(s,{x,y:baseline,font,size,color});return;}
    const w=Math.ceil(context(font,size).measureText(s).width)+8;
    canvas!.width=w; canvas!.height=Math.ceil(size*5);
    const ctx=context(font,size);
    ctx.fillStyle='rgb('+[color.red,color.green,color.blue].map(v=>Math.round(v*255)).join(',')+')';
    ctx.fillText(s,3,size*3.6);
    const image=await pdf.embedPng(canvas!.toDataURL('image/png'));
    page.drawImage(image,{x:x-1,y:baseline+size*1.2-image.height/3,width:w/3,height:image.height/3});
  }
  async function paragraph(text:string,size=11,font=normal,color=ink,indent=0,gap=6) {
    const step=Math.ceil(size*1.48);
    for(const line of wrap(text,font,size,width-indent-2)){
      reserve(step);
      await draw(line,margin+indent,y-size,font,size,color);
      y-=step;
    }
    y-=gap;
  }
  async function table(headers:string[],rows:string[][]) {
    const cols=Math.max(headers.length,...rows.map(r=>r.length),1);
    if(cols>7) {
      for(const row of rows) {
        for(const [i,value] of row.entries()) await paragraph(plain((headers[i]||String(i+1))+': '+value),10);
        y-=6;
      }
      return;
    }
    const cell=width/cols;
    async function row(values:string[],header:boolean) {
      const font=header?bold:normal;
      const columns=values.map(v=>wrap(plain(v),font,9,cell-16));
      const count=Math.max(1,...columns.map(c=>c.length));
      if(count*14+10<top-bottom) reserve(count*14+10);
      for(let i=0;i<count;){
        reserve(24);
        const take=Math.min(count-i,Math.floor((y-bottom-10)/14));
        const h=take*14+10;
        for(let c=0;c<cols;c++) {
          const x=margin+c*cell;
          page.drawRectangle({x,y:y-h,width:cell,height:h,color:header?pale:rgb(1,1,1),borderWidth:.5,borderColor:rule});
          for(let j=0;j<take;j++) await draw(columns[c]?.[i+j]||'',x+7,y-15-j*14,font,9,header?green:ink);
        }
        i+=take;y-=h;
      }
    }
    reserve(65);
    await row(headers,true);
    for(const values of rows) await row(values,false);
    y-=12;
  }
  await paragraph(book.title,20,bold,green);
  const count=messages.filter(m=>m.role==='user').length;
  await paragraph(book.subjectCode+'   /   '+count+(count===1?' question':' questions')+'   /   '+new Date().toLocaleDateString('en-GB',{dateStyle:'medium'}),10,normal,grey);
  for(const msg of messages) {
    if(msg.id.startsWith('welcome-')) continue;
    if(msg.role==='user'){
      reserve(108);
      y-=10;
      page.drawRectangle({x:margin,y:y-23,width,height:23,color:pale});
      const mode=msg.mode==='vtu_exam'?'VTU EXAM ANSWER':(msg.mode||'').replaceAll('_',' ').toUpperCase();
      await draw(['QUESTION '+(++number),mode,msg.marks?msg.marks+' MARKS':''].filter(Boolean).join('   /   '),margin+8,y-15,bold,9,green);
      y-=32;
      await paragraph(msg.text,13,bold);
      for(const f of msg.attachments||[]) await paragraph('Attachment: '+f.name,9,normal,grey);
      continue;
    }
    reserve(65);
    await paragraph(msg.id.startsWith('err-')?'RESPONSE ERROR':'ANSWER '+number,9,bold,green);
    const shown=new Set<string>();
    async function figure(id:string) {
      if(shown.has(id))return;
      shown.add(id);
      const chat=msg.chatDiagrams?.find(f=>f.id===id);
      const f=chat || msg.figures?.find(f=>f.id===id && f.documentId===book.id);
      try {
        if(!f) throw new Error();
        const url=new URL(f.imageUrl,location.origin);
        if(url.origin!==location.origin || !(chat ? /^\/api\/exam-intelligence\/chatbot-assets\/[a-f0-9]{16,64}\/[\w.-]+$/.test(url.pathname)
          : url.pathname.startsWith('/api/documents/'+encodeURIComponent(book.id)+'/figures/'))) throw new Error();
        const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(7000)});
        if(!res.ok) throw new Error();
        const buffer=await res.arrayBuffer();
        const image=new Uint8Array(buffer)[0]===255 ? await pdf.embedJpg(buffer) : await pdf.embedPng(buffer);
        const scale=Math.min(width/image.width,325/image.height,1);
        const w=image.width*scale,h=image.height*scale;
        reserve(h+56);
        page.drawImage(image,{x:margin+(width-w)/2,y:y-h,width:w,height:h});
        y-=h+6;
      } catch {
        missingFigures++;
        await paragraph('Diagram unavailable',10,bold,grey);
      }
      if(f) await paragraph(f.caption+' · PDF p.'+f.pdfPage+(f.printedLabel?' · Printed p.'+f.printedLabel:''),9,normal,grey);
    }
    for(const b of parseExamMarkdown(msg.text)) {
      switch(b.type) {
        case 'figure': await figure(b.figureId);break;
        case 'table': await table(b.headers,b.rows);break;
        case 'layers': await table(['Layer','Description','PDU'],b.rows.map(r=>[r.name,r.detail,r.pdu||'']));break;
        case 'diagram':
          if(b.title) await paragraph(b.title,10,bold,green);
          reserve(Math.min(700,wrap(b.code,mono,9,width-14).length*14));
          await paragraph(b.code,9,mono,ink,12);break;
        case 'tip':
          reserve(52);await paragraph(plain(b.title),11,bold,green);
          await paragraph(plain(b.body),11,normal,ink,12);break;
        case 'hr': y-=6;break;
        case 'ul': case 'ol':
          for(const [i,item] of b.items.entries()) await paragraph((b.type==='ul'?'•  ':(i+1)+'.  ')+plain(item),11,normal,ink,10,3);
          y-=4;break;
        case 'p': await paragraph(plain(b.text));break;
        default:
          reserve(55);y-=4;
          await paragraph(plain(b.text),b.type==='h1'?15:b.type==='h2'?13:12,bold,green);
      }
    }
    for(const f of msg.figures||[]) await figure(f.id);
    for(const f of msg.chatDiagrams||[]) await figure(f.id);
    if(msg.aiNotice) await paragraph(msg.aiNotice,9,normal,grey);
    const sources=new Set((msg.citations||[]).filter(c=>c.documentId===book.id).map(c=>
      'PDF p.'+c.pdfPage+(c.printedLabel?' · Printed p.'+c.printedLabel:'')+' — '+c.heading));
    for(const c of msg.webCitations||[]) sources.add(c.title+' — '+c.url);
    if(sources.size){
      reserve(44);
      await paragraph('SOURCES',9,bold,green);
      for(const s of sources) await paragraph(s,9,normal,grey,0,3);
    }
  }
  for(const [i,p] of pdf.getPages().entries()) {
    p.drawText('CAMPUS CONNECT     /     '+section.toUpperCase(),{font:bold,size:9,color:green,x:margin,y:809});
    for(const h of [796,42])p.drawLine({start:{x:margin,y:h},end:{x:margin+width,y:h},color:rule,thickness:.8});
    p.drawText('Page '+(i+1)+' of '+pdf.getPageCount(),{x:margin,y:26,font:normal,size:9,color:grey});
  }
  return {bytes:await pdf.save(),missingFigures};
}
