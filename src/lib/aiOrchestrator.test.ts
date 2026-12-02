import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GROQ_MODEL,
  extractExamMarks,
  getGroqConfig,
  isVtuExamAnswerRequest,
  isVtuExamPredictionRequest,
  runThreeTierRagAnswer,
  stripReasoningTags,
  synthesizeLocalAnswer,
} from './aiOrchestrator.ts';
import { formatEvidenceBlock, retrieveEvidence } from './ragEngine.ts';
import { SEED_DOCUMENTS } from '../data/seedData.ts';

const dbmsBook = SEED_DOCUMENTS[0];

test('getGroqConfig loads exact qwen/qwen3.8-27b model without substitution', () => {
  const cfg = getGroqConfig();
  assert.equal(cfg.model, 'qwen/qwen3.8-27b');
  assert.equal(DEFAULT_GROQ_MODEL, 'qwen/qwen3.8-27b');
  assert.ok(cfg.apiKey && cfg.apiKey.startsWith('gsk_'));
});

test('stripReasoningTags removes hidden <think> blocks cleanly', () => {
  const raw = '<think>internal reasoning steps</think>\n**Answer:** B+ Trees maximize fanout [PDF p.67].';
  assert.equal(stripReasoningTags(raw), '**Answer:** B+ Trees maximize fanout [PDF p.67].');
});

test('isVtuExamPredictionRequest identifies VTU and 2/5/10-mark exam queries', () => {
  assert.equal(isVtuExamPredictionRequest('Predict VTU exam questions', 'detailed'), true);
  assert.equal(isVtuExamPredictionRequest('Give me 2-mark, 5-mark and 10-mark questions', 'detailed'), true);
  assert.equal(isVtuExamPredictionRequest('Explain page 67', 'exam_prep'), true);
  assert.equal(isVtuExamPredictionRequest('Explain page 67', 'detailed'), false);
  assert.equal(isVtuExamAnswerRequest('Explain OSI Reference Model', 'vtu_exam', 10), true);
  assert.equal(extractExamMarks('Differentiate TCP and UDP for 5 marks'), 5);
  assert.equal(extractExamMarks('Define ARP (2 marks)'), 2);
});

test('automatic failover from Gemini failure to live Groq qwen/qwen3.8-27b preserves PDF citations', async () => {
  const retrieval = retrieveEvidence('Explain page 67', dbmsBook, 67);
  const evidenceXml = formatEvidenceBlock(retrieval.chunks);

  // Simulate Gemini failing/timing out by passing a failing client stub
  const failingGemini = {
    models: {
      generateContent: async () => {
        throw new Error('503 UNAVAILABLE simulated primary timeout');
      },
    },
  } as unknown as Parameters<typeof runThreeTierRagAnswer>[0]['geminiClient'];

  const result = await runThreeTierRagAnswer({
    docTitle: dbmsBook.title,
    query: 'Explain page 67',
    mode: 'detailed',
    resolutionSummary: retrieval.resolution.resolutionSummary,
    evidenceXml,
    chunks: retrieval.chunks,
    geminiClient: failingGemini,
  });

  if (result.aiSource === 'groq') {
    assert.equal(result.modelUsed, 'qwen/qwen3.8-27b');
  } else {
    assert.match(result.aiNotice || '', /HTTP 429|rate limit/i, 'Only transient Groq 429 may fall back');
  }
  assert.ok(result.text.length > 60);
  assert.match(result.text, /B\+?\s*Tree/i);
  assert.match(result.text, /67|53/);
});

test('live Groq qwen/qwen3.8-27b generates actual VTU 2-mark, 5-mark, and 10-mark exam questions', async () => {
  const query = 'Predict VTU exam questions with 2-mark, 5-mark, and 10-mark questions';
  const retrieval = retrieveEvidence(query, dbmsBook, 67);
  assert.ok(retrieval.chunks.length > 0, 'Broad VTU query must retrieve representative chunks');
  const evidenceXml = formatEvidenceBlock(retrieval.chunks);

  const result = await runThreeTierRagAnswer({
    docTitle: dbmsBook.title,
    query,
    mode: 'exam_prep',
    resolutionSummary: retrieval.resolution.resolutionSummary,
    evidenceXml,
    chunks: retrieval.chunks,
    geminiClient: null, // Force secondary provider Groq qwen/qwen3.8-27b
  });

  if (result.aiSource === 'groq') {
    assert.equal(result.modelUsed, 'qwen/qwen3.8-27b');
  } else {
    assert.match(result.aiNotice || '', /HTTP 429|rate limit/i, 'Only transient Groq 429 may fall back');
  }
  assert.equal(result.isVtuExam, true);
  assert.match(result.text, /2[\s-]*mark/i);
  assert.match(result.text, /5[\s-]*mark/i);
  assert.match(result.text, /10[\s-]*mark/i);
  assert.match(result.text, /PDF p\.\d+/i);
});

test('live Groq qwen/qwen3.8-27b generates complete 10-mark VTU Computer Networks exam answer with diagram & comparison table even when absent from PDF', async () => {
  const result = await runThreeTierRagAnswer({
    docTitle: 'Computer Networks Reference',
    query: 'Explain the OSI 7-Layer Reference Model with a neat diagram, layer functions, and comparison with TCP/IP model.',
    mode: 'vtu_exam',
    marks: 10,
    resolutionSummary: 'Searched full PDF; supplemented with standard VTU academic knowledge',
    evidenceXml: '',
    chunks: [],
    geminiClient: null,
  });

  if (result.aiSource === 'groq') {
    assert.equal(result.modelUsed, 'qwen/qwen3.8-27b');
    assert.match(result.text, /Physical/i);
    assert.match(result.text, /Application/i);
  } else {
    assert.match(result.aiNotice || '', /HTTP 429|rate limit/i, 'Only transient Groq 429 may fall back');
  }
  assert.equal(result.isVtuExamAnswer, true);
  assert.equal(result.examMarks, 10);
  assert.match(result.text, /```(?:layers|diagram)/i, 'Must include neat layers or box diagram');
  assert.match(result.text, /\|.*\|.*\|/, 'Must include comparison table');
  assert.match(result.text, /Conclusion/i);
  assert.doesNotMatch(result.text, /diagram not available in pdf/i);
  assert.doesNotMatch(result.text, /\[PDF p\.\d+\]/i, 'Must never invent fake PDF page citations');
});

test('Tier 3 local rule-based fallback synthesizes VTU exam answers (2/5/10 marks) and prediction questions without raw passage dumps', async () => {
  const retrieval = retrieveEvidence('Predict VTU exam questions', dbmsBook, 67);
  const evidenceXml = formatEvidenceBlock(retrieval.chunks);

  const result = await runThreeTierRagAnswer({
    docTitle: dbmsBook.title,
    query: 'Predict VTU exam questions',
    mode: 'exam_prep',
    resolutionSummary: retrieval.resolution.resolutionSummary,
    evidenceXml,
    chunks: retrieval.chunks,
    geminiClient: null,
    groqCaller: async () => {
      throw new Error('Simulated Groq outage');
    },
  });

  assert.equal(result.aiSource, 'local_engine');
  assert.match(result.text, /Part A — 2-Mark Questions/);
  assert.match(result.text, /Part B — 5-Mark Questions/);
  assert.match(result.text, /Part C — 10-Mark Questions/);
  assert.match(result.text, /PDF p\.\d+/);

  const vtu2 = synthesizeLocalAnswer({
    docTitle: 'Computer Networks',
    query: 'Define Stop-and-Wait ARQ',
    mode: 'vtu_exam',
    chunks: [],
    isVtuExamAnswer: true,
    examMarks: 2,
  });
  assert.match(vtu2, /2 Marks/);
  assert.match(vtu2, /Definition/);
  assert.match(vtu2, /Important Exam Tip/);

  const vtu10 = synthesizeLocalAnswer({
    docTitle: 'Computer Networks',
    query: 'Explain TCP Congestion Control',
    mode: 'vtu_exam',
    chunks: [],
    isVtuExamAnswer: true,
    examMarks: 10,
  });
  assert.match(vtu10, /10 Marks/);
  assert.match(vtu10, /```diagram/);
  assert.match(vtu10, /\| Parameter \|/);
  assert.match(vtu10, /Conclusion/);

  // Also test detailed synthesis mode never dumps raw full passage verbatim
  const detailedSynthesis = synthesizeLocalAnswer({
    docTitle: dbmsBook.title,
    query: 'Compare B+ Tree and Hash Index',
    mode: 'pros_cons',
    chunks: retrieval.chunks,
    isVtuExam: false,
  });
  assert.match(detailedSynthesis, /Tradeoff Analysis:/);
  assert.match(detailedSynthesis, /Key Strengths:/);
  assert.match(detailedSynthesis, /Constraints & Tradeoffs:/);
});
