import test from 'node:test';
import assert from 'node:assert/strict';
import { readPaperAnswers, wantsAllAnswers } from './paperBatch.ts';

test('recognizes student shorthand without taking over list or specific-question requests',()=>{
  for(const text of ['all ans according to vtu','give answers to all questions','answer them all','solve the full pdf','answer each question'])
    assert.equal(wantsAllAnswers(text),true,text);
  for(const text of ['list all questions','answer Q1(a)','solve all questions on page 12','answer only module 1','what is TCP?'])
    assert.equal(wantsAllAnswers(text),false,text);
});

async function collect(response,answers) {
  for await(const reply of readPaperAnswers(response)) answers.push(reply.text);
}
test('preserves order across arbitrary response chunks and multibyte characters',async()=>{
  const data=new TextEncoder().encode('{"text":"A → B"}\n{"text":"second"}\n');
  const answers=[];
  await collect(new Response(new ReadableStream({start(c){
    for(const b of data)c.enqueue(Uint8Array.of(b));
    c.close();
  }})),answers);
  assert.deepEqual(answers,['A → B','second']);
});
test('keeps completed responses without counting failed or interrupted entries',async()=>{
  for(const tail of ['{"text":"offline","aiSource":"local_engine"}\n','{"text":"cut','{"error":"failed"}\n']){
    const answers=[];
    await assert.rejects(collect(new Response('{"text":"first"}\n'+tail),answers));
    assert.deepEqual(answers,['first']);
  }
});
