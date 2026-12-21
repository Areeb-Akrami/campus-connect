import test from 'node:test';
import assert from 'node:assert/strict';
import {lessonMic} from './lessonMic.ts';

for (const sampleRate of [44100,48000]) test('phone audio at '+sampleRate+' Hz becomes 16 kHz mono WAV',async t=>{
  const old=Object.getOwnPropertyDescriptor(navigator,'mediaDevices');
  let released=false;
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>({
    getTracks:()=>[{stop(){released=true;}}]
  })}});
  const oldWindow=globalThis.window;
  globalThis.window=globalThis;
  t.after(()=>{
    globalThis.window=oldWindow;
    if(old) Object.defineProperty(navigator,'mediaDevices',old);
    else delete navigator.mediaDevices;
  });
  const processor={disconnect(){},connect(){queueMicrotask(()=>{
    for(let i=0;i<30 && processor.onaudioprocess;i++) {
      processor.onaudioprocess({inputBuffer:{getChannelData:()=>new Float32Array(sampleRate/10).fill(i<5?0.1:0)}});
    }
  })}};
  const context={sampleRate,state:'running',resume:async()=>{},createMediaStreamSource:()=>({connect(){},disconnect(){}}),createScriptProcessor:()=>processor};
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    assert.equal(url,'/api/tutor/transcribe');
    const bytes=Buffer.from(JSON.parse(opts.body).audio,'base64');
    assert.equal(bytes.readUInt32LE(24),16000);
    assert.equal(bytes.readUInt16LE(22),1);
    assert.equal(bytes.length,44+16000*2*1.5);
    assert.ok(released);
    return Response.json({text:'Sample question'});
  });
  assert.equal(await lessonMic(new AbortController().signal,()=>{},context),'Sample question');
});
