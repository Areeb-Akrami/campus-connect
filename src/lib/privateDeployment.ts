import express, {type Express,type Request} from 'express';
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import { deleteNeonSession, getNeonSession, isNeonConfigured, saveNeonSession } from './neonDb';

const form = (failed=false)=>'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<title>Unlock Campus Connect</title><style>body{font:16px system-ui;background:#f5f5ef;color:#1c332c;display:grid;min-height:95vh;place-items:center}main{background:white;max-width:24rem;padding:2rem;border-radius:1rem}input,button{box-sizing:border-box;font:inherit;width:100%;padding:.85rem;border:1px solid #9eafa7;border-radius:.5rem;margin:.65rem 0}button{background:#175845;color:white;cursor:pointer}</style>'+
  '<main><small>PRIVATE WORKSPACE</small><h1>Campus Connect</h1><form method="post" action="/_access">'+
  (failed?'<p role="alert">Could not unlock this workspace. Check the password.</p>':'')+
  '<label>Workspace password<input name="password" type="password" autocomplete="current-password" required></label><button>Unlock workspace</button></form></main></html>';

const digest = (s:string)=>createHash('sha256').update(s).digest();
const cookieName = '__Host-campus';
const ttl = 12*60*60*1000;

// This instance belongs to one trusted owner. All demo profiles share its data.
export function privateDeployment(app:Express, env=process.env, accounts=false) {
  if (env.NODE_ENV!=='production') return;
  const origin=env.CAMPUS_ORIGIN?.trim();
  const password=env.CAMPUS_ACCESS_PASSWORD;
  if (!origin || !origin.startsWith('https://') || new URL(origin).origin!==origin ||
      !password || password.trim().length<20)
    throw new Error('Set CAMPUS_ORIGIN to the exact HTTPS origin and CAMPUS_ACCESS_PASSWORD to a private password of 20+ characters.');
  const expected=digest(password);
  const sessions=new Map<string,{expiry:number;userId?:string}>();
  const failures:number[]=[];
  app.disable('x-powered-by');
  app.get('/healthz',(_req,res)=>res.set('X-Campus-Release',process.env.RENDER_GIT_COMMIT || 'local').type('text').send('ok'));
  app.use((req,res,next)=>{
    res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
      'X-Frame-Options':'SAMEORIGIN','Referrer-Policy':'same-origin',
      'Permissions-Policy':'microphone=(self), camera=()'});
    if (req.headers.host?.toLowerCase()!==new URL(origin).host ||
        (!req.secure && req.get('x-forwarded-proto')!=='https')) return res.sendStatus(403);
    if (req.method!=='GET' && req.method!=='HEAD' && req.get('origin')!==origin) return res.sendStatus(403);
    for(const [key,session] of sessions) if (session.expiry<=Date.now()) sessions.delete(key);
    next();
  });
  if(!accounts)app.post('/_access',express.urlencoded({extended:false,limit:'2kb'}),(req,res)=>{
    while (failures.length && failures[0]<Date.now()-60000) failures.shift();
    if (failures.length>=10) return res.status(429).type('text').send('Try again in a minute.');
    if (typeof req.body?.password!=='string' || !timingSafeEqual(expected,digest(req.body.password))) {
      failures.push(Date.now());
      return res.status(401).type('html').send(form(true));
    }
    const token=randomBytes(32).toString('hex');
    const session={expiry:Date.now()+ttl};
    sessions.set(token,session);
    if(isNeonConfigured()) void saveNeonSession(token,undefined,session.expiry);
    res.cookie(cookieName,token,{secure:true,httpOnly:true,sameSite:'strict',path:'/',maxAge:ttl});
    res.redirect(303,'/');
  });
  app.use(async (req,res,next)=>{
    const token=req.headers.cookie?.match(/(?:^|;\s*)__Host-campus=([a-f0-9]{64})(?:;|$)/)?.[1];
    if(accounts && req.method==='POST' && ['/api/auth/login','/api/auth/register'].includes(req.path)){
      const session:{expiry:number;userId?:string}={expiry:Date.now()+ttl};
      res.locals.session=session;
      res.locals.startSession=()=>{
        if(token){
          sessions.delete(token);
          if(isNeonConfigured()) void deleteNeonSession(token);
        }
        const fresh=randomBytes(32).toString('hex');
        sessions.set(fresh,session);
        if(isNeonConfigured()) void saveNeonSession(fresh,session.userId,session.expiry);
        res.cookie(cookieName,fresh,{secure:true,httpOnly:true,sameSite:'strict',path:'/',maxAge:ttl});
      };
      return next();
    }
    if(accounts && !req.path.toLowerCase().startsWith('/api') && ['GET','HEAD'].includes(req.method))return next();
    let activeSession = token ? sessions.get(token) : undefined;
    if(token && (!activeSession || activeSession.expiry<=Date.now()) && isNeonConfigured()){
      const restored = await getNeonSession(token);
      if(restored){
        activeSession = restored;
        sessions.set(token, activeSession);
      }
    }
    if (!token || !activeSession || activeSession.expiry<=Date.now()) {
      if(accounts)return res.status(401).json({error:'Sign in to continue.'});
      if(req.method==='GET' && req.accepts(['html','json'])==='html' && !req.path.startsWith('/api/'))
        return res.status(401).type('html').send(form());
      return res.status(401).json({error:'Unlock Campus Connect again by refreshing this page.'});
    }
    res.locals.workspace=true;
    res.locals.session=activeSession;
    if (req.method==='POST' && req.path==='/_lock') {
      sessions.delete(token);
      if(isNeonConfigured()) void deleteNeonSession(token);
      res.clearCookie(cookieName,{secure:true,httpOnly:true,sameSite:'strict',path:'/'});
      return res.redirect(303,'/');
    }
    next();
  });
}

export function tutorRequest(req:Request, unlocked:boolean) {
  if (process.env.NODE_ENV==='production') return unlocked && req.get('origin')===process.env.CAMPUS_ORIGIN?.trim();
  const host=req.headers.host;
  return !!host && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) &&
    req.headers.origin==='http://'+host &&
    ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '');
}

// Only the known commands can reach the optional loopback media worker.
export function registerAvatar(app:Express) {
  const hosted=process.env.NODE_ENV==='production';
  const avatar=!hosted || process.env.CAMPUS_AVATAR==='1';
  app.get('/api/tutor/capabilities',(_req,res)=>res.json({
    avatar,gnani:!!process.env.GNANI_API_KEY?.trim(),
    iceServers:avatar && hosted && process.env.CAMPUS_TURN_URL ? [{
      urls:process.env.CAMPUS_TURN_URL,username:process.env.CAMPUS_TURN_USER,credential:process.env.CAMPUS_TURN_PASSWORD
    }] : []
  }));
  app.post('/api/tutor/avatar/:command',express.raw({type:'audio/wav',limit:'5mb'}),async(req,res)=>{
    if(!avatar || !tutorRequest(req,res.locals.workspace)) return res.sendStatus(403);
    const command=req.params.command;
    const binary=command==='audio';
    if(!['offer','audio','phrase','status','close'].includes(command) ||
       !req.is(binary?'audio/wav':'application/json') || req.get('X-Campus-Tutor')!=='1') return res.sendStatus(400);
    try {
      const response=await fetch('http://127.0.0.1:8010/'+command,{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(command==='phrase'?60000:15000),
        headers:{'Origin':'http://localhost:'+(process.env.PORT || 3000),'X-Campus-Tutor':'1',
          'X-Tutor-Session':req.get('X-Tutor-Session') || '','Content-Type':binary?'audio/wav':'application/json'},
        body:binary ? req.body : JSON.stringify(req.body)
      });
      if(!response.ok) return res.sendStatus(response.status);
      return res.set('Cache-Control','no-store').json(await response.json());
    } catch {return res.sendStatus(503);}
  });
}
