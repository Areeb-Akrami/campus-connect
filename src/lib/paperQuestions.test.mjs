import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { indexPaper } from './paperQuestions.ts';
import { readStudentFiles } from './studentFiles.ts';

test('keeps repeated questions separate and skips guide metadata', () => {
  const {questions} = indexPaper([
    '1. TCP/IP (Module 1) — 5/5 papers, up to 10 marks.',
    'QUESTION SHORTLIST\nModule 1\n1. Explain TCP.\n5/5 papers | Highest printed marks: 10\nModule 2\n1. Define CRC.\n2/5 papers',
    'Degree Examination, July 2025\nModule – 1\nQ.1 a. Define TCP.\n06 L1 CO1\nb. Explain IP. 04 L2 CO1',
  ],3);
  assert.deepEqual(questions.map(q=>q.text),['Explain TCP.', 'Define CRC.', 'Define TCP.', 'Explain IP.']);
  assert.equal(questions[2].label,'July 2025 · Module 1 · Q1a');
  assert.equal(questions[3].marks,4);
});

test('keeps nested numerical inputs and carries subpart numbering across pages', () => {
  const {questions,unreadable} = indexPaper([
    'Module-3\nQ. 05 a An ISP has 16.12.64.0/20.\na. Find the range.\nb. Show allocation.\nL1,L2,L3 2, 3 7',
    'Page 02 of 02\nb Define routing. L1,L2 2, 3 6', ''
  ],3);
  assert.equal(questions.length,2);
  assert.match(questions[0].text,/16\.12\.64\.0\/20.*Show allocation\./);
  assert.equal(questions[1].label,'Module 3 · Q5b');
  assert.deepEqual(unreadable,[3]);
});

test('reads real PDF bytes and preserves duplicate numbers with distinct pages',async () => {
  const doc=await PDFDocument.create();
  for (const text of ['Q1(a) A packet has 8 bits. How many bytes?', 'Q1(a) What is TCP?'])
    doc.addPage().drawText(text,{x:30,y:500});
  const [file]=await readStudentFiles(null,[{originalname:'exam.pdf',mimetype:'application/pdf',
    buffer:Buffer.from(await doc.save())}],undefined,undefined,true);
  const [first,second]=file.paper.questions;
  assert.equal(first.text,'A packet has 8 bits. How many bytes?');
  assert.equal(second.page,2);
  assert.equal(first.label,second.label);
  assert.notEqual(first.id,second.id);
});
