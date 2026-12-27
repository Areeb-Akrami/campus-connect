import fs from 'node:fs';
import { once } from 'node:events';
import type {Request,Response} from 'express';
import {GetObjectCommand} from '@aws-sdk/client-s3';
import {pipeline} from 'node:stream/promises';
import type {Readable} from 'node:stream';
import {getNeonPool} from './neonDb.ts';
import {getS3Client,getS3Bucket,putObjectAsset} from './objectStorage.ts';

const partSize=1024*1024;
const MAX_CACHED_PARTS=3; // Strictly bounded <= 3 MB LRU to eliminate repeated Neon round-trips on Range requests
const MAX_CACHED_SIZES=100;
const partCache=new Map<string,Buffer>();
const sizeCache=new Map<string,number>();

function setCachedSize(id:string,size:number){
  if(sizeCache.size>=MAX_CACHED_SIZES)sizeCache.delete(sizeCache.keys().next().value!);
  sizeCache.set(id,size);
}

function getCachedPart(key:string){
  const hit=partCache.get(key);
  if(hit){partCache.delete(key);partCache.set(key,hit)}
  return hit;
}

function setCachedPart(key:string,bytes:Buffer){
  if(partCache.has(key))partCache.delete(key);
  else if(partCache.size>=MAX_CACHED_PARTS)partCache.delete(partCache.keys().next().value!);
  partCache.set(key,bytes);
}

function evictDocCache(id:string){
  sizeCache.delete(id);
  const prefix=id+':';
  for(const k of partCache.keys())if(k.startsWith(prefix))partCache.delete(k);
}

// PDF.js often requests overlapping ranges. Share the database read and bound
// simultaneous decoding of PostgreSQL binary data across all viewers.
const inFlight = new Map<string, Promise<Buffer>>();
const waiting: Array<() => void> = [];
let activeReads = 0;
async function loadPart(id:string, part:number):Promise<Buffer>{
  const key = id+':'+part;
  const cached = getCachedPart(key);
  if(cached)return cached;
  const pending = inFlight.get(key);
  if(pending)return pending;
  const read = (async()=>{
    if(activeReads >= 2)await new Promise<void>(resolve=>waiting.push(resolve));
    else activeReads++;
    try {
      const pool=getNeonPool();
      if(!pool)throw Error('PDF storage is unavailable.');
      // Avoid the default bytea hex format, which doubles wire and string sizes.
      const row=(await pool.query("SELECT encode(bytes,'base64') AS data FROM cc_original_pdf_parts WHERE id=$1 AND part=$2",[id,part])).rows[0];
      if(!row)throw Error('Missing PDF storage part.');
      const bytes=Buffer.from(row.data,'base64');
      setCachedPart(key,bytes);
      return bytes;
    }finally{
      const next=waiting.shift();
      if(next)next();else activeReads--;
    }
  })();
  inFlight.set(key,read);
  try{return await read}finally{inFlight.delete(key)}
}

export async function saveOriginalPdf(id:string,file:string){
  evictDocCache(id);
  if(getS3Client()){
    await putObjectAsset({key:'documents/'+id+'.pdf',body:fs.createReadStream(file),localPath:file,contentType:'application/pdf'});
    return;
  }
  const pool=getNeonPool();
  if(!pool){
    if(process.env.RENDER==='true')throw Error('Configure persistent PDF storage before accepting uploads.');
    return;
  }
  const connection=await pool.connect();
  try{
    const size=(await fs.promises.stat(file)).size;
    await connection.query('BEGIN');
    await connection.query('INSERT INTO cc_original_pdfs (id,size_bytes) VALUES ($1,$2) ON CONFLICT (id) DO UPDATE SET size_bytes=EXCLUDED.size_bytes',[id,size]);
    await connection.query('DELETE FROM cc_original_pdf_parts WHERE id=$1',[id]);
    let part=0;
    const fileHandle=await fs.promises.open(file);
    try{
      for(let offset=0;offset<size;offset+=partSize){
        const bytes=Buffer.allocUnsafe(Math.min(size-offset,partSize));
        const {bytesRead}=await fileHandle.read(bytes,0,bytes.length,offset);
        if(bytesRead!==bytes.length)throw Error('PDF changed during storage.');
        await connection.query('INSERT INTO cc_original_pdf_parts(id,part,bytes) VALUES($1,$2,$3)',[id,part++,bytes]);
      }
    }finally{await fileHandle.close()}
    await connection.query('COMMIT');
  }catch(error){await connection.query('ROLLBACK');throw error}
  finally{connection.release()}
}

export async function deleteOriginalPdf(id:string){
  evictDocCache(id);
  await getNeonPool()?.query('DELETE FROM cc_original_pdfs WHERE id=$1',[id]);
}

export async function serveStoredOriginal(req:Request,res:Response,id:string){
  const s3=getS3Client();
  const range=req.get('Range');
  const match=range?.match(/^bytes=(\d*)-(\d*)$/);
  if(range && (!match || (!match[1] && !match[2])))return res.sendStatus(416);
  if(s3){
    try{
      const object=await s3.send(new GetObjectCommand({Bucket:getS3Bucket(),Key:'documents/'+id+'.pdf',Range:range}));
      if(!object.Body)return res.sendStatus(404);
      res.status(object.ContentRange?206:200);
      if(object.ContentRange)res.set('Content-Range',object.ContentRange);
      if(object.ContentLength!=null)res.set('Content-Length',String(object.ContentLength));
      if(req.method==='HEAD'){(object.Body as Readable).destroy();return res.end()}
      await pipeline(object.Body as Readable,res);
      return;
    }catch(error){
      if(res.headersSent || res.destroyed)return;
      const status=(error as {$metadata?:{httpStatusCode?:number}}).$metadata?.httpStatusCode;
      if(status===416)return res.sendStatus(416);
      if(status!==404)throw error;
    }
  }
  const pool=getNeonPool();
  if(!pool)return res.sendStatus(404);
  let size=sizeCache.get(id)||0;
  if(!size){
    size=Number((await pool.query('SELECT size_bytes FROM cc_original_pdfs WHERE id=$1',[id])).rows[0]?.size_bytes);
    if(size)setCachedSize(id,size);
  }
  if(!size)return res.sendStatus(404);
  const start=match?(match[1]?Number(match[1]):Math.max(0,size-Number(match[2]))):0;
  const end=match?.[1] && match[2]?Math.min(size-1,Number(match[2])):size-1;
  if(start>end || start>=size)return res.set('Content-Range','bytes */'+size).sendStatus(416);
  res.set('ETag',`"pdf-${id}-${size}"`);
  res.status(match?206:200).set('Content-Length',String(end-start+1));
  if(match)res.set('Content-Range',`bytes ${start}-${end}/${size}`);
  if(req.method==='HEAD')return res.end();
  for(let part=Math.floor(start/partSize);part<=Math.floor(end/partSize) && !res.destroyed;part++){
    const bytes=await loadPart(id,part);
    if(res.destroyed)return;
    const offset=part*partSize;
    if(!res.write(bytes.subarray(Math.max(0,start-offset),end-offset+1))){
      const controller=new AbortController();
      const cancel=()=>controller.abort();
      res.once('close',cancel);
      try{if(!res.destroyed)await once(res,'drain',{signal:controller.signal})}
      finally{res.off('close',cancel)}
    }
  }
  if(!res.destroyed)res.end();
}
