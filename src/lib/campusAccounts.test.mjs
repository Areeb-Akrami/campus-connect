import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

test('production sign-in, approval, role isolation, assignment workflow and persistent state',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'campus-account-test-'));
  process.chdir(dir);
  const origin='https://campusconnect.areebakrami.me';
  const password=randomUUID(), adminPass=randomUUID(), access=randomUUID();
  Object.assign(process.env,{NODE_ENV:'production',CAMPUS_ORIGIN:origin,CAMPUS_ACCESS_PASSWORD:access,CAMPUS_ADMIN_PASSWORD:adminPass});
  const {startServer}=await import('../../server.ts');
  const app=await startServer();
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  function client(){
    let cookie='';
    return (path,body,status=200,method=body?'POST':'GET')=>new Promise((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port:server.address().port,path,method,headers:{
        host:new URL(origin).host,origin,'X-Forwarded-Proto':'https',cookie,'Content-Type':typeof body==='string'?'application/x-www-form-urlencoded':'application/json'}},res=>{
        const fresh=res.headers['set-cookie']?.[0];if(fresh)cookie=fresh.split(';')[0];
        let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>{
          if(res.statusCode!==status)return reject(new Error(path+' expected '+status+' received '+res.statusCode));
          resolve(res.headers['content-type']?.includes('json')?JSON.parse(text):text);
        });
      });
      req.on('error',reject);req.end(typeof body==='string'?body:JSON.stringify(body));
    });
  }
  const student=client(),teacher=client(),admin=client();
  await student('/api/state',undefined,401);
  const register='/api/auth/register',login='/api/auth/login';
  const user={fullName:'Student Test',email:'student@example.org',password,invitation:access};
  await student(register,{...user,invitation:''},403);
  const {user:s}=await student(register,user,201);
  const faculty={...user,fullName:'Teacher Test',email:'teacher@example.org',requestedRole:'teacher'};
  const {user:f}=await teacher(register,faculty,201);
  await teacher(login,faculty,403);
  await admin(login,{email:'maya.sen@campus.edu',password},401);
  const {user:a}=await admin(login,{email:'maya.sen@campus.edu',password:adminPass});
  const approve={actorId:a.id,status:'active'};
  await student('/api/admin/users/'+f.id,approve,403,'PATCH');
  await admin('/api/admin/users/'+f.id,approve,200,'PATCH');
  await teacher(login,faculty);
  const {assignment}=await teacher('/api/assignments',{teacherId:f.id,title:'Test assignment',description:'Write an algorithm.',dueDate:'2030-01-01'},201);
  const {submission}=await student('/api/assignments/'+assignment.id+'/submit',{studentId:s.id,submissionText:'My solution'},201);
  const grade='/api/submissions/'+submission.id+'/grade';
  await student(grade,{teacherId:f.id,marksAwarded:15},403);
  await teacher(grade,{teacherId:f.id,marksAwarded:15});
  const state=(await student('/api/state')).state;
  assert.equal(state.users.length,1);
  assert.equal(state.submissions[0].marksAwarded,15);
  await student('/api/ai/ask',{documentId:'missing',query:'Hello'},403);
  const {CampusAccounts}=await import('./campusAccounts.ts');
  const db=new CampusAccounts(join(dir,'.data','campus.sqlite'));
  assert.ok(await db.verify(s.id,password));
  assert.equal(JSON.parse(db.read()).submissions[0].marksAwarded,15);
  assert.ok(!db.read().includes(password));db.db.close();
  await student('/_lock',{},303);
  await student('/api/state',undefined,401);
});
