import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { SEED_DOCUMENTS } from '../data/seedData';
import { chunkDocumentPages, retrieveEvidence } from './ragEngine';
import { searchDocumentVectors } from './qdrantVectorStore';

test('large-book search finds a topic near the end and keeps its original id', () => {
  const seed = SEED_DOCUMENTS[0];
  const pages = Array.from({length:300}, (_, i) => ({
    ...seed.pages[0], pdfPage:i+1, pageType:'content' as const,
    passages:[{...seed.pages[0].passages[0], id:'p'+i, heading:'Networks',
      text:i === 291 ? 'TCP flow control prevents receiver overflow.' : 'An unrelated network topic.'}]
  }));
  const result = retrieveEvidence('What is TCP flow control?', {...seed, pages, totalPdfPages:300}, 1, {boundedSearch:true});
  assert.equal(result.chunks[0].chunkId, seed.id + '-c292');
  assert.ok(result.vectorCandidates && result.vectorCandidates.length < 50);
});

test('selective page retrieval preserves original passage identifiers', () => {
  const book = SEED_DOCUMENTS[0];
  const all = chunkDocumentPages(book.id, book.pages);
  const target = all.filter(chunk => chunk.pdfPage === 68);
  assert.ok(target.length && target[0] !== all[0]);
  for (const question of ['Explain PDF page 68', 'Explain printed page 54']) {
    const result = retrieveEvidence(question, book);
    assert.deepEqual(result.chunks.map(c => c.chunkId), target.map(c => c.chunkId));
  }
});

test('bounded local vector search retains the strongest late hit', async () => {
  const old = process.env.QDRANT_URL;
  process.env.QDRANT_URL = '';
  try {
    const template = chunkDocumentPages('test', SEED_DOCUMENTS[0].pages)[0];
    const localChunks = Array.from({length: 250}, (_, i) => ({
      ...template, chunkId: String(i), heading: '', chapter: '',
      text: i === 249 ? 'packet switching' : 'packet routing'
    }));
    const hits = await searchDocumentVectors({
      query:'packet switching', documentId:'test', limit:2, localChunks, geminiClient:null
    });
    assert.equal(hits.length, 2);
    assert.equal(hits[0].chunk.chunkId, '249');
  } finally {
    if (old === undefined) delete process.env.QDRANT_URL;
    else process.env.QDRANT_URL = old;
  }
});

test('memory-paused uploads resume at the saved checkpoint without a restart', async () => {
  const original = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'cc-queue-'));
  const env = process.env;
  try {
    process.chdir(dir);
    process.env = {...env, DATABASE_URL:'', MEMORY_HARD_LIMIT_MB:'9999'};
    const queue = await import('./jobQueue.ts');
    let attempts = 0;
    queue.registerJobHandler('pdf_ingest', async (job, checkpoint) => {
      if (++attempts === 1) checkpoint({status:'paused_memory', nextPage:79});
      else assert.equal(job.nextPage, 79);
    });
    const job = queue.enqueueDurableJob({kind:'pdf_ingest',targetId:'memory-test',label:'test'});
    const until = Date.now() + 10000;
    while (Date.now() < until && queue.getJob(job.jobId)?.status !== 'completed') {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(queue.getJob(job.jobId)?.status, 'completed');
    assert.equal(attempts, 2);
  } finally {
    process.env = env;
    process.chdir(original);
    rmSync(dir, {recursive:true, force:true});
  }
});
