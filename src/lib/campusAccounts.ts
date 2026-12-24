import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Express, Response } from 'express';
import type { CampusStateSnapshot, UserProfile } from '../types/campus';
import { canAccessDocument } from './learningLogic';
import { enrollNeonAccount, getNeonAccount, hasNeonAccount, isNeonConfigured } from './neonDb';

const derive = promisify(scrypt);
export class CampusAccounts {
  db: DatabaseSync;
  constructor(file:string) {
    this.db=new DatabaseSync(file);
    this.db.exec('CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, salt TEXT NOT NULL, verifier BLOB NOT NULL); CREATE TABLE IF NOT EXISTS snapshot(id INTEGER PRIMARY KEY, body TEXT NOT NULL)');
  }
  read(){
    return this.db.prepare('SELECT body FROM snapshot WHERE id=1').get()?.body as string|undefined;
  }
  save(state:CampusStateSnapshot){
    this.db.prepare('INSERT OR REPLACE INTO snapshot VALUES (1,?)').run(JSON.stringify(state));
  }
  async hasAccount(id:string){
    if(isNeonConfigured()){
      try { if(await hasNeonAccount(id)) return true; } catch { /* fall back to local sqlite */ }
    }
    return !!this.db.prepare('SELECT id FROM accounts WHERE id=?').get(id);
  }
  async enroll(id:string,password:string){
    const salt=randomBytes(16).toString('hex');
    const hash=await derive(password,salt,64) as Buffer;
    this.db.prepare('INSERT OR REPLACE INTO accounts VALUES (?,?,?)').run(id,salt,hash);
    if(isNeonConfigured()){
      await enrollNeonAccount(id,salt,hash);
    }
  }
  async verify(id:string,password:string){
    let row=this.db.prepare('SELECT salt,verifier FROM accounts WHERE id=?').get(id) as {salt:string;verifier:Uint8Array}|undefined;
    if(!row && isNeonConfigured()){
      try {
        const neonRow=await getNeonAccount(id);
        if(neonRow) row={salt:neonRow.salt,verifier:neonRow.verifier};
      } catch { /* fall through */ }
    }
    const hash=await derive(password,String(row?.salt || 'missing'),64) as Buffer;
    return !!row && timingSafeEqual(hash,row.verifier as Uint8Array);
  }
}

export function visibleState(state:CampusStateSnapshot,user:UserProfile):CampusStateSnapshot {
  if(user.role==='admin')return state;
  const documents=state.documents.filter(d=>canAccessDocument(user,d));
  const assignments=state.assignments.filter(a=>user.role==='teacher'?a.teacherId===user.id:user.classIds.includes(a.classId));
  return {...state,documents,assignments,users:state.users.filter(u=>u.id===user.id ||
    (user.role==='teacher' && u.role==='student' && u.classIds.some(c=>user.classIds.includes(c)))),
    submissions:state.submissions.filter(s=>s.studentId===user.id || (user.role==='teacher' && assignments.some(a=>a.id===s.assignmentId))),
    flashcards:state.flashcards.filter(f=>!f.documentId || documents.some(d=>d.id===f.documentId)),
    savedExplanations:state.savedExplanations.filter(s=>s.ownerId===user.id),
    auditLogs:[],announcements:state.announcements.map(({pushChannels,...a})=>a)};
}

export async function protectAccounts(app:Express,store:CampusAccounts,state:CampusStateSnapshot) {
  const admin=state.users.find(u=>u.role==='admin' && u.status==='active');
  if(!admin) throw Error('Missing campus administrator');
  if(!await store.hasAccount(admin.id)){
    const pw=process.env.CAMPUS_ADMIN_PASSWORD;
    if(!pw || pw.trim().length<20 || pw===process.env.CAMPUS_ACCESS_PASSWORD) throw Error('Set a separate CAMPUS_ADMIN_PASSWORD of at least 20 characters.');
    await store.enroll(admin.id,pw);
  }
  const attempts:number[]=[];
  function signin(res:Response,user:UserProfile) {
    res.locals.session.userId=user.id;
    res.locals.startSession();
    res.json({user});
  }
  app.post('/api/auth/login',async(req,res)=>{
    if(!res.locals.startSession)return res.sendStatus(403);
    while(attempts.length && attempts[0]<Date.now()-60000)attempts.shift();
    if(attempts.length>=20)return res.status(429).json({error:'Please wait one minute.'});
    attempts.push(Date.now());
    const user=state.users.find(u=>u.email.toLowerCase()===String(req.body?.email||'').trim().toLowerCase());
    const pw=req.body?.password;
    if(typeof pw!=='string'|| pw.length>512 || !await store.verify(user?.id||'',pw) || !user)
      return res.status(401).json({error:'Invalid email or password.'});
    if(user.status!=='active')return res.status(403).json({error:'Account pending approval or suspended.'});
    signin(res,user);
  });
  app.use('/api',(req,res,next)=>{
    if(req.path==='/auth/register' && req.method==='POST')return next();
    const user=state.users.find(u=>u.id===res.locals.session.userId && u.status==='active');
    if(!user)return res.status(401).json({error:'Sign in first.'});
    res.locals.user=user;
    const deny=()=>res.status(403).json({error:'Access denied.'});
    const p=req.path.toLowerCase();
    if(p.includes('//') || /%(?:2f|5c|2e)/i.test(p))return deny();
    if(/^\/(admin|vectors)(\/|$)/.test(p) && user.role!=='admin')return deny();
    if(user.role==='student' && (/^\/(announcements|assignments|ai\/announcement-assist)\/?$/.test(p) || p.endsWith('/grade')))return deny();
    for(const k of ['userId','actorId','ownerId','authorId','studentId','teacherId']){
      if(k==='teacherId' && p.startsWith('/admin/'))continue;
      if([req.body?.[k],req.query[k]].some(v=>v!=null && v!==user.id))return deny();
    }
    req.headers['x-owner-id']=req.headers['x-actor-id']=user.id;
    const docId=p.startsWith('/documents/upload/')?null:req.path.match(/^\/documents\/([^/]+)/i)?.[1]||req.body?.documentId;
    if(docId && !state.documents.some(d=>d.id===docId && canAccessDocument(user,d)))return deny();
    const sub=req.path.match(/^\/submissions\/([^/]+)/i)?.[1];
    if(sub && !visibleState(state,user).submissions.some(s=>s.id===sub))return deny();
    const assignment=req.path.match(/^\/assignments\/([^/]+)\/submit/i)?.[1];
    if(assignment && !state.assignments.some(a=>a.id===assignment && user.classIds.includes(a.classId)))return deny();
    if(p.startsWith('/doubts/') && req.body){req.body.authorRole=user.role;req.body.authorName=user.fullName;}
    next();
  });
}
