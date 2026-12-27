import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { AcademicDocument, PdfHighlight } from '../types/campus';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type Box = NonNullable<PdfHighlight['bbox']>;
const clean = (s:string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');

// Keep a character offset for each PDF.js span, including words split over lines.
async function citationBox(p:pdfjsLib.PDFPageProxy, snippet:string, heading?:string): Promise<Box | undefined> {
  const view = p.getViewport({scale:1});
  const {items} = await p.getTextContent();
  let pageText = '';
  const spans = [];
  for (const item of items) {
    if (!('str' in item) || !item.width) continue;
    const start = pageText.length;
    pageText += clean(item.str);
    if (pageText.length > start) spans.push({start,end:pageText.length,item});
  }
  const full = clean(snippet);
  // OCR punctuation or table layout can break the full excerpt. Only use unique real substrings.
  const needle = [full,full.slice(0,60),full.slice(-60),clean(heading || '')]
    .find(s=>s.length>=4 && pageText.includes(s) && pageText.indexOf(s)===pageText.lastIndexOf(s));
  if (!needle) return;
  const start = pageText.indexOf(needle);
  if (start < 0) return;
  const points = [];
  for (const span of spans) {
    if (span.end <= start || span.start >= start + needle.length) continue;
    const {transform:[a,b,c,d,x,y], width} = span.item;
    const scale = width / Math.hypot(a,b);
    if (!Number.isFinite(scale)) continue;
    for (const t of [0,scale]) for (const h of [0,1]) {
      points.push(view.convertToViewportPoint(x+a*t+c*h,y+b*t+d*h));
    }
  }
  if (!points.length) return;
  const xs = points.map(pt => Math.max(0,Math.min(1000,pt[0]*1000/view.width)));
  const ys = points.map(pt => Math.max(0,Math.min(1000,pt[1]*1000/view.height)));
  return [Math.min(...ys),Math.min(...xs),Math.max(...ys),Math.max(...xs)];
}

function rect([top,left,bottom,right]:Box) {
  return {top:top/10+'%',left:left/10+'%',height:(bottom-top)/10+'%',width:(right-left)/10+'%'};
}
function point(e:React.PointerEvent<HTMLDivElement>) {
  const r=e.currentTarget.getBoundingClientRect();
  const unit=(v:number)=>Math.min(1000,Math.max(0,1000*v));
  return [unit((e.clientY-r.top)/r.height),unit((e.clientX-r.left)/r.width)];
}
function selection(a:number[],b:number[]): Box {
  return [Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])];
}

export function TextbookCanvas({ doc, page, jump, highlight, dismiss, onSnip }: {
  highlight: PdfHighlight | null; dismiss: () => void; onSnip?: (file:File,box:Box)=>void;
  doc: AcademicDocument; page: number; jump: (n: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const [rendered,setRendered] = useState<number>();
  const [snip,setSnip] = useState(false);
  const origin = useRef<number[] | null>(null);
  const [drag,setDrag] = useState<Box>();
  const [textBox,setTextBox] = useState<Box>();
  const marker = useRef<HTMLDivElement>(null);
  const cancel = () => { origin.current=null; setDrag(undefined); setSnip(false); };
  useEffect(() => {
    cancel();
    const escape = (e:KeyboardEvent) => { if(e.key === 'Escape') cancel(); };
    window.addEventListener('keydown',escape);
    return () => window.removeEventListener('keydown',escape);
  },[page,onSnip === undefined]);
  const finish = (e:React.PointerEvent<HTMLDivElement>) => {
    const canvas=surface.current?.querySelector('canvas');
    if (!canvas || !origin.current || !onSnip || rendered !== page) return cancel();
    const box=selection(origin.current,point(e));
    cancel();
    const [y,x,b,r]=box.map((n,i)=>Math.round(n*(i%2 ? canvas.width : canvas.height)/1000));
    if(r-x<4 || b-y<4) return;
    const crop=document.createElement('canvas');
    crop.width=r-x; crop.height=b-y;
    crop.getContext('2d')!.drawImage(canvas,x,y,r-x,b-y,0,0,r-x,b-y);
    const bytes=Uint8Array.from(atob(crop.toDataURL('image/png').split(',')[1]),c=>c.charCodeAt(0));
    onSnip(new File([bytes],'Snip-page-'+page+'.png',{type:'image/png'}),box);
  };
  const [pdf, setPdf] = useState<pdfjsLib.PDFDocumentProxy>();
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState('');
  const [width, setWidth] = useState(0);
  const [fit, setFit] = useState<'width'|'page'|null>('width');
  const [zoom, setZoom] = useState(100);
  const [outline, setOutline] = useState(false);
  const [query, setQuery] = useState('');
  const total = pdf?.numPages || doc.totalPdfPages;
  const indexed = doc.pages.find(p => p.pdfPage === page);
  const label = indexed?.printedLabel ?? indexed?.printedPage;
  const [matches,setMatches]=useState<number[]>([]);
  const [searching,setSearching]=useState(false);
  const [pagesSearched,setPagesSearched]=useState(0);
  const [searchError,setSearchError]=useState('');
  const [searchQuery,setSearchQuery]=useState('');
  useEffect(()=>{
    let cancelled=false;
    setMatches([]);
    setPagesSearched(0);
    setSearchError('');
    if(!pdf || !searchQuery){setSearching(false);return}
    setSearching(true);
    void (async()=>{
      try{
        const needle=searchQuery.toLowerCase();
        const found:number[]=[];
        for(let n=1;n<=pdf.numPages && !cancelled;n++){
          const p=await pdf.getPage(n);
          if(cancelled)break;
          try {
            const text=(await p.getTextContent()).items.map(item=>'str' in item?item.str:'').join(' ');
            if(text.toLowerCase().includes(needle))found.push(n);
          } finally {
            p.cleanup();
          }
          if(!cancelled && (n%12===0 || n===pdf.numPages)){
            setMatches([...found]);
            setPagesSearched(n);
            await new Promise(resolve=>setTimeout(resolve,0));
          }
        }
      }catch{if(!cancelled)setSearchError('Search stopped before all pages were checked.')}
      finally{if(!cancelled)setSearching(false)}
    })();
    return ()=>{cancelled=true};
  },[pdf,searchQuery]);
  useEffect(() => {
    setPdf(undefined);
    setError('');
    setMissing(false);
    let disposed = false;
    const task = pdfjsLib.getDocument({
      url: '/api/documents/' + encodeURIComponent(doc.id) + '/pdf',
      cMapUrl:"/api/pdf-viewer-assets/cmaps/",cMapPacked:true,standardFontDataUrl:"/api/pdf-viewer-assets/standard_fonts/",
      wasmUrl:"/api/pdf-viewer-assets/wasm/",iccUrl:"/api/pdf-viewer-assets/iccs/",
      disableAutoFetch: true, disableStream: true, rangeChunkSize: 524288,
    });
    task.promise.then(file => { if (!disposed) setPdf(file); }).catch(e => {
      if (disposed) return;
      if (e.status === 404 || e.name === 'MissingPDFException') setMissing(true);
      else setError('Could not open the original PDF. Check the file and reload.');
    });
    return () => { disposed = true; void task.destroy().catch(() => {}); };
  }, [doc.id, doc.hasPdfFile]);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    host.current?.scrollTo(0, 0);
  }, [page]);
  useEffect(() => {
    if (!pdf || !width || !host.current) return;
    const target = surface.current;
    if (!target) return;
    setRendered(undefined);
    setDrag(undefined);
    origin.current=null;
    let disposed = false;
    let task: pdfjsLib.RenderTask | undefined;
    setError('');
    const canvas = document.createElement('canvas');
    canvas.className = 'mx-auto shadow-md block max-w-none';
    canvas.setAttribute('aria-label', 'PDF p.' + page);
    target.replaceChildren(canvas);
    void pdf.getPage(page).then(async p => {
      if (disposed) return;
      const native=p.getViewport({scale:1});
      const fitWidth=Math.max(1,width-16)/native.width;
      const availableHeight=Math.max(1,(host.current?.clientHeight ?? 0)-16);
      const scale=(fit==='page'?Math.min(fitWidth,availableHeight/native.height):fit==='width'?fitWidth:1)*zoom/100;
      const css = p.getViewport({ scale });
      // Cap RGBA backing storage at 24 MiB on narrow screens and 48 MiB on desktop.
      const maxPixels = (window.innerWidth < 1024 ? 6 : 12) * 1024 * 1024;
      const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(maxPixels / (css.width * css.height)), 8192/css.width, 8192/css.height);
      const viewport = p.getViewport({ scale: scale * dpr });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.style.width = css.width + 'px';
      canvas.style.height = css.height + 'px';
      task = p.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport });
      await task.promise;
      if (!disposed) { setRendered(page); p.cleanup(); }
    }).catch(() => { if (!disposed) setError('Unable to display PDF p.' + page); });
    return () => { disposed = true; task?.cancel(); canvas.remove(); canvas.width=canvas.height=0; };
  }, [pdf, page, fit, width, zoom]);

  useEffect(() => {
    let stopped=false;
    setTextBox(undefined);
    if (pdf && rendered===page && highlight?.pdfPage===page && highlight.querySnippet && !highlight.bbox) {
      const snippet=highlight.querySnippet;
      void pdf.getPage(page).then(p=>citationBox(p,snippet,highlight.heading)).then(box=>{
        if(!stopped) setTextBox(box);
      }).catch(()=>{});
    }
    return ()=>{ stopped=true; };
  },[pdf,page,rendered,highlight]);
  const box = rendered===page && highlight?.pdfPage===page ? highlight.bbox ?? textBox : undefined;
  useEffect(()=>{ if(box) marker.current?.scrollIntoView({block:'center',inline:'nearest'}); },[box,highlight]);
  const go = (n: number) => {
    if (Number.isInteger(n) && n >= 1 && n <= total) jump(n);
  };
  const step = (by:number) => page+by;
  const thumbStart=Math.min(Math.max(1,page-4),Math.max(1,total-8));
  const thumbPages=Array.from({length:Math.min(total,9)},(_,i)=>thumbStart+i);
  return <>
    <div className="flex flex-wrap items-center gap-2 border-b border-stone-300/40 p-2 text-xs [&_button]:rounded-md [&_button]:border [&_button]:border-stone-400/40 [&_button]:px-2 [&_button]:py-1.5 [&_button:disabled]:opacity-40">
      <button aria-pressed={outline} onClick={() => setOutline(!outline)}>Pages</button>
      {onSnip && !missing && <button disabled={rendered!==page} aria-pressed={snip}
        className="aria-pressed:bg-emerald-700 aria-pressed:text-white" onClick={()=>snip ? cancel() : setSnip(true)}>
        {snip ? 'Cancel snip (Esc)' : 'Snip Region'}</button>}
      <button aria-label="Previous page" disabled={page<=1} onClick={() => go(step(-1)!)}>←</button>
      <label>PDF p. <input key={page} type="number" min={1} max={total} defaultValue={page}
        className="w-16 rounded border border-stone-400/50 p-1" aria-label="PDF page"
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        onBlur={e => { go(e.target.valueAsNumber); e.target.value = String(page); }} /> / {total}</label>
      <button aria-label="Next page" disabled={page>=total} onClick={() => go(step(1)!)}>→</button>
      <label>Printed p. <input key={`${page}-printed`} aria-label="Printed page" className="w-14 rounded border border-stone-400/50 p-1"
        defaultValue={label ?? ''} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}
        onBlur={e=>{const value=e.target.value.trim().toLowerCase();const exact=doc.pages.find(p=>String(p.printedLabel??p.printedPage).toLowerCase()===value);
          if(value && exact)go(exact.pdfPage);else if(/^\d+$/.test(value) && doc.printedPageOffset!=null)go(Number(value)+doc.printedPageOffset);
          e.target.value=String(label??'');}}/></label>
      <button aria-label="Zoom out" disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}>−</button>
      {zoom}%
      <button aria-label="Zoom in" disabled={zoom >= 400} onClick={() => setZoom(zoom + 25)}>+</button>
      {!missing && <button aria-pressed={fit==='width' && zoom===100} className="aria-pressed:bg-emerald-700 aria-pressed:text-white"
        onClick={() => { setFit('width'); setZoom(100); }}>Fit to width</button>}
      <button disabled={!pdf} aria-pressed={fit==='page' && zoom===100}
        onClick={()=>{setFit('page');setZoom(100)}}>Fit page</button>
      <form className="flex min-w-0 flex-1 gap-1" onSubmit={e=>{e.preventDefault();setSearchQuery(query.trim())}}>
        <input type="search" className="min-w-0 flex-1 rounded border border-stone-400/40 p-1.5" placeholder="Find in original PDF"
          aria-label="Find in textbook" value={query} onChange={e=>{setQuery(e.target.value);setSearchQuery('')}}/>
        <button disabled={!pdf}>Find</button>
      </form>
    </div>
    {searchQuery && <div className="flex gap-2 overflow-x-auto p-2 text-xs shrink-0">
      {searching && <><span role="status" className="whitespace-nowrap">Searching {pagesSearched}/{total}</span>
        <button type="button" onClick={()=>setSearchQuery('')}>Stop</button></>}
      {searchError && <span role="status">{searchError}</span>}
      {!searching && !searchError && !matches.length && 'No text matches in the original PDF.'}
      {matches.map(n=><button className="whitespace-nowrap underline" key={n} onClick={()=>go(n)}>PDF p.{n}</button>)}
    </div>}
    <div className="flex min-h-0 flex-1">
      {outline && pdf && <aside aria-label="Page thumbnails" className="w-1/3 max-w-40 overflow-auto border-r border-stone-400/30 p-2 text-xs">
        {thumbPages.map(n=><button key={n} aria-current={page===n} className="mb-2 block w-full rounded p-1 aria-[current=true]:bg-emerald-600/15"
          onClick={()=>go(n)}><Thumbnail pdf={pdf} page={n}/>PDF p.{n}</button>)}
      </aside>}
      <div className="relative min-w-0 flex-1 bg-stone-400/10 flex flex-col">
        {error && <p role="alert" className="p-3 text-sm">{error}</p>}
        {!pdf && !missing && !error && <p className="p-3 text-sm">Opening original PDF…</p>}
        {missing && <p className="p-2 text-xs">The original PDF is unavailable. A campus administrator can restore the matching file. The tutor can still answer from the index.</p>}
        <div ref={host} className="min-h-0 flex-1 overflow-auto p-2" style={{ scrollbarGutter: 'stable' }}>
          {!missing && <div className="relative mx-auto w-fit">
            <div ref={surface}/>
            {snip && rendered===page && <div className="absolute inset-0 cursor-crosshair touch-none select-none"
              onPointerDown={e=>{if(!e.isPrimary || e.button!==0)return; e.currentTarget.setPointerCapture(e.pointerId); origin.current=point(e);}}
              onPointerMove={e=>{if(e.isPrimary && origin.current)setDrag(selection(origin.current,point(e)));}}
              onPointerUp={e=>{if(e.isPrimary)finish(e);}} onPointerCancel={cancel}>
              {drag && <div className="absolute border-2 border-sky-600 bg-sky-400/20" style={rect(drag)}/>}
            </div>}
            {!snip && box && <div ref={marker} className="absolute border-2 border-amber-600 bg-yellow-300/20 ring-1 ring-white" style={rect(box)}>
              <span className="pointer-events-none absolute inset-0 motion-safe:animate-pulse bg-yellow-300/25"/>
              <button className="absolute top-0 whitespace-nowrap rounded bg-amber-900 px-2 py-1 text-xs text-white"
                style={box[1]>500 ? {right:0} : {left:0}} onClick={dismiss} aria-label="Dismiss highlight">
                {highlight?.label} · PDF p.{page} ×</button>
            </div>}
          </div>}

        </div>
      </div>
    </div>
  </>;
}


function Thumbnail({pdf,page}:{pdf:pdfjsLib.PDFDocumentProxy;page:number}){
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    let cancelled=false;
    let task:pdfjsLib.RenderTask|undefined;
    void pdf.getPage(page).then(p=>{
      const canvas=ref.current;
      if(cancelled || !canvas)return;
      const viewport=p.getViewport({scale:96 / p.getViewport({scale:1}).width});
      canvas.width=Math.ceil(viewport.width);
      canvas.height=Math.ceil(viewport.height);
      task=p.render({canvas,viewport});
      return task.promise.finally(()=>p.cleanup());
    }).catch(()=>{});
    const canvas=ref.current;
    return ()=>{cancelled=true;task?.cancel();if(canvas)canvas.width=canvas.height=0};
  },[pdf,page]);
  return <canvas ref={ref} aria-hidden="true" className="mx-auto max-w-full bg-white"/>;
}
