import { useEffect, useRef, useState, type ReactNode } from 'react';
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

export function TextbookCanvas({ doc, page, jump, children, highlight, dismiss, onSnip }: {
  highlight: PdfHighlight | null; dismiss: () => void; onSnip?: (file:File,box:Box)=>void;
  doc: AcademicDocument; page: number; jump: (n: number) => void; children: ReactNode;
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
  const [fit, setFit] = useState(true);
  const [zoom, setZoom] = useState(100);
  const [outline, setOutline] = useState(false);
  const [query, setQuery] = useState('');
  const total = pdf?.numPages || doc.totalPdfPages;
  const indexed = doc.pages.find(p => p.pdfPage === page);
  const label = indexed?.printedLabel ?? indexed?.printedPage;
  const matches = query.trim() ? doc.pages.filter(p =>
    [p.section, p.chapter, ...p.passages.flatMap(x => [x.heading, x.text, x.diagramCaption, x.tableRows?.flat().join(' ')])]
      .join(' ').toLowerCase().includes(query.trim().toLowerCase())) : [];
  useEffect(() => {
    setPdf(undefined);
    setError('');
    if (doc.hasPdfFile === false) {
      setMissing(true);
      return;
    }
    setMissing(false);
    let disposed = false;
    const task = pdfjsLib.getDocument({
      url: '/api/documents/' + encodeURIComponent(doc.id) + '/pdf',
      disableAutoFetch: true, disableStream: true, rangeChunkSize: 131072,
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
      const scale = (fit ? width / p.getViewport({ scale: 1 }).width : 1) * zoom / 100;
      const css = p.getViewport({ scale });
      const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(32000000 / (css.width * css.height)));
      const viewport = p.getViewport({ scale: scale * dpr });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.style.width = css.width + 'px';
      canvas.style.height = css.height + 'px';
      task = p.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport });
      await task.promise;
      if (!disposed) { setRendered(page); p.cleanup(); }
    }).catch(() => { if (!disposed) setError('Unable to display PDF p.' + page); });
    return () => { disposed = true; task?.cancel(); canvas.remove(); };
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
  const step = (by: number) => missing
    ? doc.pages.filter(p => (p.pdfPage - page) * by > 0).at(by > 0 ? 0 : -1)?.pdfPage
    : page + by;
  return <>
    <div className="flex flex-wrap items-center gap-2 border-b border-stone-300/40 p-2 text-xs [&_button]:rounded-md [&_button]:border [&_button]:border-stone-400/40 [&_button]:px-2 [&_button]:py-1.5 [&_button:disabled]:opacity-40">
      <button aria-pressed={outline} onClick={() => setOutline(!outline)}>Pages</button>
      {onSnip && !missing && <button disabled={rendered!==page} aria-pressed={snip}
        className="aria-pressed:bg-emerald-700 aria-pressed:text-white" onClick={()=>snip ? cancel() : setSnip(true)}>
        {snip ? 'Cancel snip (Esc)' : 'Snip Region'}</button>}
      <button aria-label="Previous page" disabled={!step(-1)} onClick={() => go(step(-1)!)}>←</button>
      <label>PDF p. <input key={page} type="number" min={1} max={total} defaultValue={page}
        className="w-16 rounded border border-stone-400/50 p-1" aria-label="PDF page"
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        onBlur={e => { go(e.target.valueAsNumber); e.target.value = String(page); }} /> / {total}</label>
      <button aria-label="Next page" disabled={!step(1) || step(1)! > total} onClick={() => go(step(1)!)}>→</button>
      {label != null && <span>Printed p.{label}</span>}
      <button aria-label="Zoom out" disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}>−</button>
      {zoom}%
      <button aria-label="Zoom in" disabled={zoom >= 400} onClick={() => setZoom(zoom + 25)}>+</button>
      {!missing && <button aria-pressed={fit} className="aria-pressed:bg-emerald-700 aria-pressed:text-white"
        onClick={() => { setFit(zoom === 100 ? !fit : true); setZoom(100); }}>Fit to width</button>}
      <input type="search" className="min-w-32 flex-1 rounded border border-stone-400/40 p-1.5" placeholder="Find in textbook..."
        aria-label="Find in textbook" value={query} onChange={e => setQuery(e.target.value)} />
    </div>
    {query.trim() && <div className="flex gap-2 overflow-x-auto p-2 text-xs shrink-0">
      {matches.length ? matches.map(p => <button className="whitespace-nowrap underline" key={p.pdfPage}
        onClick={() => go(p.pdfPage)}>PDF p.{p.pdfPage}</button>) : 'No indexed text matches.'}
    </div>}
    <div className="flex min-h-0 flex-1">
      {outline && <aside className="w-1/3 max-w-48 overflow-auto border-r border-stone-400/30 p-2 text-xs">
        {doc.pages.map(p => <button key={p.pdfPage} aria-current={page === p.pdfPage}
          className="mb-1 block w-full rounded p-2 text-left aria-[current=true]:bg-emerald-600/15 hover:underline"
          onClick={() => go(p.pdfPage)}>PDF p.{p.pdfPage} · {p.section || p.chapter}
          {p.passages.some(x => x.diagramCaption) && ' · Figure'}</button>)}
      </aside>}
      <div className="relative min-w-0 flex-1 bg-stone-400/10 flex flex-col">
        {error && <p role="alert" className="p-3 text-sm">{error}</p>}
        {!pdf && !missing && !error && <p className="p-3 text-sm">Opening original PDF…</p>}
        {missing && <p className="p-2 text-xs">No original PDF is stored for this document. Showing indexed text only.</p>}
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
          {missing && <div style={{fontSize: zoom + '%'}}>{children}</div>}
        </div>
      </div>
    </div>
  </>;
}
