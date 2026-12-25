import fs from 'node:fs';
import { once } from 'node:events';
import type {Request,Response} from 'express';
import {GetObjectCommand} from '@aws-sdk/client-s3';
import {pipeline} from 'node:stream/promises';
import type {Readable} from 'node:stream';
import {getNeonPool} from './neonDb.ts';
import {getS3Client,getS3Bucket,putObjectAsset} from './objectStorage.ts';

const partSize=1024*1024;

export async function saveOriginalPdf(id:string,file:string){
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
  const size=Number((await pool.query('SELECT size_bytes FROM cc_original_pdfs WHERE id=$1',[id])).rows[0]?.size_bytes);
  if(!size)return res.sendStatus(404);
  const start=match?(match[1]?Number(match[1]):Math.max(0,size-Number(match[2]))):0;
  const end=match?.[1] && match[2]?Math.min(size-1,Number(match[2])):size-1;
  if(start>end || start>=size)return res.set('Content-Range','bytes */'+size).sendStatus(416);
  res.status(match?206:200).set('Content-Length',String(end-start+1));
  if(match)res.set('Content-Range',`bytes ${start}-${end}/${size}`);
  if(req.method==='HEAD')return res.end();
  for(let part=Math.floor(start/partSize);part<=Math.floor(end/partSize) && !res.destroyed;part++){
    const bytes:Buffer|undefined=(await pool.query('SELECT bytes FROM cc_original_pdf_parts WHERE id=$1 AND part=$2',[id,part])).rows[0]?.bytes;
    if(!bytes)throw Error('Missing PDF storage part.');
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
