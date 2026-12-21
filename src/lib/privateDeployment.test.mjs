import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {once} from 'node:events';
import express from 'express';
import {privateDeployment,registerAvatar} from './privateDeployment.ts';
import {registerGnani} from './gnani.ts';
import {registerKokoro} from './kokoroServer.ts';

test('production requires a private password and exact HTTPS origin',()=>{
  assert.throws(()=>privateDeployment(express(),{NODE_ENV:'production'}));
  assert.throws(()=>privateDeployment(express(),{NODE_ENV:'production',CAMPUS_ORIGIN:'http://campus.test',CAMPUS_ACCESS_PASSWORD:'x'.repeat(32)}));
});

test('private mobile deployment protects state, voice, downloads and avatar signalling', async t=>{
  const origin='https://campus.test';
  const password='test-only-private-workspace';
  const saved={...process.env};
  Object.assign(process.env,{NODE_ENV:'production',CAMPUS_ORIGIN:origin,CAMPUS_ACCESS_PASSWORD:password,
    CAMPUS_AVATAR:'1',GNANI_API_KEY:'fake-test-only',KOKORO_HOME:'./missing-models-test'});
  const app=express();
  privateDeployment(app);
  app.use(express.json());
  registerGnani(app);
  registerKokoro(app);
  registerAvatar(app);
  app.get('/api/state',(_req,res)=>res.json({private:true}));
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();process.env=saved;});
  function send(path,body='',headers={}){
    return new Promise((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port:server.address().port,path,method:body?'POST':'GET',
        headers:{Host:'campus.test','X-Forwarded-Proto':'https',Origin:origin,
          'Content-Type':path==='/_access'?'application/x-www-form-urlencoded':'application/json',...headers}},res=>{
        let text='';res.on('data',b=>text+=b);res.on('end',()=>resolve({text,headers:res.headers,status:res.statusCode}));
      });
      req.on('error',reject);req.end(body);
    });
  }
  const upstream=[];
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    upstream.push(String(url));
    if(String(url).includes('/stt/')) return Response.json({transcript:'Test question'});
    assert.equal(opts.headers.Origin,'http://localhost:'+(process.env.PORT||3000));
    return Response.json({speaking:false});
  });
  assert.equal((await send('/healthz')).status,200);
  assert.equal((await send('/api/state')).status,401);
  assert.equal((await send('/api/documents/example/pdf')).status,401);
  assert.equal((await send('/api/tutor/gnani','{}')).status,401);
  assert.equal((await send('/_access','password=incorrect')).status,401);
  const login=await send('/_access','password='+password);
  assert.equal(login.status,303);
  const value=login.headers['set-cookie'][0];
  for (const prop of ['Secure','HttpOnly','SameSite=Strict']) assert.ok(value.includes(prop));
  const auth={cookie:value.split(';')[0]};
  assert.equal((await send('/api/state','',auth)).status,200);
  assert.equal((await send('/api/state','',{...auth,'X-Forwarded-Proto':'http'})).status,403);
  assert.equal((await send('/api/tutor/gnani','{}',{...auth,Origin:'https://other.test'})).status,403);
  assert.equal((await send('/api/tutor/voice','{"check":true}',auth)).status,503);
  assert.equal(upstream.length,0);
  const wav=Buffer.alloc(1600);wav.write('RIFF');
  const result=await send('/api/tutor/transcribe',JSON.stringify({audio:wav.toString('base64')}),auth);
  assert.equal(JSON.parse(result.text).text,'Test question');
  const avatar={...auth,'X-Campus-Tutor':'1'};
  assert.equal((await send('/api/tutor/avatar/unlisted','{}',avatar)).status,400);
  assert.equal((await send('/api/tutor/avatar/status','{}',avatar)).status,200);
  assert.equal(upstream[1],'http://127.0.0.1:8010/status');
  assert.equal((await send('/_lock','{}',auth)).status,303);
  assert.equal((await send('/api/state','',auth)).status,401);
});
