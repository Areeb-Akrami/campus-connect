import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import type { DocumentChunk } from '../types/campus.ts';

export const DEFAULT_VECTOR_DIM = 384;
const VECTORS_DIR = path.resolve(process.cwd(), '.data', 'vectors');

export interface QdrantConfig {
  url: string | null;
  apiKey: string | null;
  collection: string;
}

export interface QdrantHealthStatus {
  configured: boolean;
  online: boolean;
  url: string | null;
  collection: string;
  pointCount?: number;
  error?: string;
}

export interface VectorSearchHit {
  chunk: DocumentChunk;
  score: number;
  source: 'qdrant' | 'local_vector_cache';
}

interface LocalVectorRecord {
  pointId: string;
  vector: number[];
  chunk: DocumentChunk;
}

interface CachedVectorFile {
  sig: string;
  records: LocalVectorRecord[];
}

const localVectorCache = new Map<string, CachedVectorFile>();

export function getQdrantConfig(): QdrantConfig {
  const rawUrl = (process.env.QDRANT_URL || '').trim().replace(/\/+$/, '');
  const rawKey = (process.env.QDRANT_API_KEY || '').trim();
  const collection = (process.env.QDRANT_COLLECTION || 'campusconnect_chunks').trim() || 'campusconnect_chunks';
  return {
    url: rawUrl || null,
    apiKey: rawKey || null,
    collection,
  };
}

function qdrantHeaders(apiKey: string | null): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...(apiKey ? { 'api-key': apiKey } : {}),
  };
}

/**
 * Converts any string chunkId into a deterministic valid UUIDv4-formatted string
 * required by Qdrant point IDs.
 */
export function chunkIdToUuid(chunkId: string): string {
  const hex = crypto.createHash('sha256').update(chunkId).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/**
 * Deterministic 384-dim L2-normalized FNV-1a feature-hashed embedding fallback
 * when external embedding APIs are offline or rate-limited.
 */
export function computeDeterministic384Embedding(text: string, dims = DEFAULT_VECTOR_DIM): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  if (tokens.length === 0) return vec;

  const features: Array<{ term: string; weight: number }> = [];
  for (let i = 0; i < tokens.length; i += 1) {
    features.push({ term: tokens[i], weight: 1.0 });
    if (i < tokens.length - 1) {
      features.push({ term: `${tokens[i]} ${tokens[i + 1]}`, weight: 1.5 });
    }
  }

  for (const { term, weight } of features) {
    let h = 2166136261;
    for (let i = 0; i < term.length; i += 1) {
      h ^= term.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % dims;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  }

  let normSq = 0;
  for (let i = 0; i < dims; i += 1) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < dims; i += 1) {
      if (vec[i] !== 0) vec[i] = Number((vec[i] / norm).toFixed(6));
    }
  }
  return vec;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export async function generateTextEmbedding384(
  text: string,
  geminiClient: GoogleGenAI | null
): Promise<{ vector: number[]; modelVersion: string }> {
  const clean = String(text || '').trim().slice(0, 6000);
  if (!clean) {
    return {
      vector: new Array<number>(DEFAULT_VECTOR_DIM).fill(0),
      modelVersion: 'local-fnv1a-384:v1',
    };
  }

  if (geminiClient) {
    try {
      const resp = await Promise.race([
        geminiClient.models.embedContent({
          model: 'gemini-embedding-001',
          contents: clean,
          config: { outputDimensionality: DEFAULT_VECTOR_DIM },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Gemini embedding timed out')), 8000)
        ),
      ]);
      const values = resp.embeddings?.[0]?.values;
      if (Array.isArray(values) && values.length === DEFAULT_VECTOR_DIM) {
        return { vector: values, modelVersion: 'gemini-embedding-001:384' };
      }
    } catch {
      // Fall back to deterministic embedding
    }
  }

  return {
    vector: computeDeterministic384Embedding(clean, DEFAULT_VECTOR_DIM),
    modelVersion: 'local-fnv1a-384:v1',
  };
}

export async function generateBatchEmbeddings384(
  texts: string[],
  geminiClient: GoogleGenAI | null
): Promise<{ vectors: number[][]; modelVersion: string }> {
  if (texts.length === 0) {
    return { vectors: [], modelVersion: 'local-fnv1a-384:v1' };
  }

  if (geminiClient) {
    try {
      const allVectors: number[][] = [];
      for (let i = 0; i < texts.length; i += 20) {
        const slice = texts.slice(i, i + 20).map((t) => String(t || '').trim().slice(0, 4000) || ' ');
        const resp = await Promise.race([
          geminiClient.models.embedContent({
            model: 'gemini-embedding-001',
            contents: slice,
            config: { outputDimensionality: DEFAULT_VECTOR_DIM },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Gemini batch embedding timed out')), 15000)
          ),
        ]);
        const embs = resp.embeddings || [];
        if (embs.length !== slice.length || embs.some((e) => e.values?.length !== DEFAULT_VECTOR_DIM)) {
          throw new Error('Unexpected Gemini batch embedding shape');
        }
        for (const e of embs) {
          allVectors.push(e.values!);
        }
      }
      return { vectors: allVectors, modelVersion: 'gemini-embedding-001:384' };
    } catch {
      // Fall back cleanly to deterministic 384-dim embeddings
    }
  }

  return {
    vectors: texts.map((t) => computeDeterministic384Embedding(t, DEFAULT_VECTOR_DIM)),
    modelVersion: 'local-fnv1a-384:v1',
  };
}

export async function checkQdrantHealth(): Promise<QdrantHealthStatus> {
  const cfg = getQdrantConfig();
  if (!cfg.url) {
    return {
      configured: false,
      online: false,
      url: null,
      collection: cfg.collection,
      error: 'QDRANT_URL not set (using local .data/vectors cosine fallback).',
    };
  }

  try {
    const colRes = await fetch(`${cfg.url}/collections/${encodeURIComponent(cfg.collection)}`, {
      method: 'GET',
      headers: qdrantHeaders(cfg.apiKey),
      signal: AbortSignal.timeout(2500),
    });

    if (colRes.ok) {
      const data = (await colRes.json()) as {
        result?: { points_count?: number };
      };
      return {
        configured: true,
        online: true,
        url: cfg.url,
        collection: cfg.collection,
        pointCount: data.result?.points_count ?? 0,
      };
    }

    const pingRes = await fetch(`${cfg.url}/collections`, {
      method: 'GET',
      headers: qdrantHeaders(cfg.apiKey),
      signal: AbortSignal.timeout(2500),
    });
    return {
      configured: true,
      online: pingRes.ok,
      url: cfg.url,
      collection: cfg.collection,
      pointCount: 0,
      error: pingRes.ok ? undefined : `Qdrant returned HTTP ${pingRes.status}`,
    };
  } catch (err) {
    return {
      configured: true,
      online: false,
      url: cfg.url,
      collection: cfg.collection,
      error: err instanceof Error ? err.message : 'Qdrant unreachable',
    };
  }
}

async function ensureQdrantCollection(cfg: QdrantConfig): Promise<boolean> {
  if (!cfg.url) return false;
  try {
    const checkRes = await fetch(`${cfg.url}/collections/${encodeURIComponent(cfg.collection)}`, {
      method: 'GET',
      headers: qdrantHeaders(cfg.apiKey),
      signal: AbortSignal.timeout(3000),
    });
    if (checkRes.ok) return true;

    const createRes = await fetch(`${cfg.url}/collections/${encodeURIComponent(cfg.collection)}`, {
      method: 'PUT',
      headers: qdrantHeaders(cfg.apiKey),
      body: JSON.stringify({
        vectors: {
          size: DEFAULT_VECTOR_DIM,
          distance: 'Cosine',
        },
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!createRes.ok) return false;

    // Create payload indexes for fast filtered retrieval by documentId & subjectCode
    for (const field of ['documentId', 'subjectCode']) {
      await fetch(`${cfg.url}/collections/${encodeURIComponent(cfg.collection)}/index`, {
        method: 'PUT',
        headers: qdrantHeaders(cfg.apiKey),
        body: JSON.stringify({ field_name: field, field_schema: 'keyword' }),
        signal: AbortSignal.timeout(3000),
      }).catch(() => undefined);
    }
    return true;
  } catch {
    return false;
  }
}

function getLocalVectorPath(documentId: string): string | null {
  if (!/^[a-zA-Z0-9._-]+$/.test(documentId)) return null;
  return path.join(VECTORS_DIR, `${documentId}.json`);
}

/**
 * Ensures a fast local 384-dim cosine vector cache exists for `documentId`
 * without blocking on hundreds of remote embedding API requests for large books.
 */
export function ensureLocalVectorIndex(params: {
  documentId: string;
  subjectCode: string;
  chunks: DocumentChunk[];
}): { built: boolean; count: number } {
  if (params.chunks.length === 0) return { built: false, count: 0 };
  const vecPath = getLocalVectorPath(params.documentId);
  if (!vecPath) return { built: false, count: 0 };

  try {
    if (fs.existsSync(vecPath)) {
      const stat = fs.statSync(vecPath);
      const cached = localVectorCache.get(params.documentId);
      const sig = `${stat.mtimeMs}:${stat.size}`;
      if (cached && cached.sig === sig && cached.records.length === params.chunks.length) {
        return { built: false, count: cached.records.length };
      }
      // Peek cached count if not in memory yet
      const raw = JSON.parse(fs.readFileSync(vecPath, 'utf-8')) as {
        records?: LocalVectorRecord[];
      };
      const existing = raw.records || [];
      if (existing.length === params.chunks.length) {
        if (stat.size <= 8 * 1024 * 1024) {
          localVectorCache.clear();
          localVectorCache.set(params.documentId, { sig, records: existing });
        }
        return { built: false, count: existing.length };
      }
    }

    fs.mkdirSync(VECTORS_DIR, { recursive: true });
    const modelVersion = 'local-fnv1a-384:v1';
    const records: LocalVectorRecord[] = params.chunks.map((chunk) => ({
      pointId: chunkIdToUuid(chunk.chunkId),
      vector: computeDeterministic384Embedding(
        `${chunk.heading}\n${chunk.chapter}\n${chunk.text}`,
        DEFAULT_VECTOR_DIM
      ),
      chunk: { ...chunk, embeddingModelVersion: modelVersion },
    }));

    fs.writeFileSync(
      vecPath,
      JSON.stringify({
        documentId: params.documentId,
        subjectCode: params.subjectCode,
        modelVersion,
        updatedAt: new Date().toISOString(),
        records,
      }),
      'utf-8'
    );
    const stat = fs.statSync(vecPath);
    // Keep at most 1 small vector file (<= 8 MB) cached in RAM to stay comfortably under 500 MB RSS
    if (stat.size <= 8 * 1024 * 1024) {
      localVectorCache.clear();
      localVectorCache.set(params.documentId, {
        sig: `${stat.mtimeMs}:${stat.size}`,
        records,
      });
    } else {
      localVectorCache.clear();
    }
    return { built: true, count: records.length };
  } catch (err) {
    console.warn('Local vector cache ensure warning:', err);
    return { built: false, count: 0 };
  }
}

/**
 * Generates 384-dim embeddings for document/slide chunks, caches them in `.data/vectors/`,
 * and upserts them into Qdrant when `QDRANT_URL` is available.
 */
export async function upsertDocumentChunksToQdrant(params: {
  documentId: string;
  subjectCode: string;
  chunks: DocumentChunk[];
  geminiClient: GoogleGenAI | null;
}): Promise<{
  indexedCount: number;
  qdrantSynced: boolean;
  modelVersion: string;
}> {
  if (params.chunks.length === 0) {
    return { indexedCount: 0, qdrantSynced: false, modelVersion: 'local-fnv1a-384:v1' };
  }

  const texts = params.chunks.map((c) => `${c.heading}\n${c.chapter}\n${c.text}`);
  const { vectors, modelVersion } = await generateBatchEmbeddings384(texts, params.geminiClient);

  const localRecords: LocalVectorRecord[] = params.chunks.map((chunk, idx) => ({
    pointId: chunkIdToUuid(chunk.chunkId),
    vector: vectors[idx],
    chunk: { ...chunk, embeddingModelVersion: modelVersion },
  }));

  // Persist local vector cache so semantic vector search always works offline/fallback
  try {
    fs.mkdirSync(VECTORS_DIR, { recursive: true });
    const vecPath = getLocalVectorPath(params.documentId);
    if (vecPath) {
      fs.writeFileSync(
        vecPath,
        JSON.stringify({
          documentId: params.documentId,
          subjectCode: params.subjectCode,
          modelVersion,
          updatedAt: new Date().toISOString(),
          records: localRecords,
        }),
        'utf-8'
      );
    }
  } catch (err) {
    console.warn('Local vector cache write warning:', err);
  }

  // Upsert into Qdrant if configured and reachable
  const cfg = getQdrantConfig();
  let qdrantSynced = false;
  if (cfg.url && (await ensureQdrantCollection(cfg))) {
    try {
      let allOk = true;
      for (let i = 0; i < localRecords.length; i += 64) {
        const batch = localRecords.slice(i, i + 64);
        const upsertRes = await fetch(
          `${cfg.url}/collections/${encodeURIComponent(cfg.collection)}/points?wait=true`,
          {
            method: 'PUT',
            headers: qdrantHeaders(cfg.apiKey),
            body: JSON.stringify({
              points: batch.map((rec) => ({
                id: rec.pointId,
                vector: rec.vector,
                payload: {
                  ...rec.chunk,
                  subjectCode: params.subjectCode,
                },
              })),
            }),
            signal: AbortSignal.timeout(12000),
          }
        );
        if (!upsertRes.ok) {
          allOk = false;
          break;
        }
      }
      qdrantSynced = allOk;
    } catch {
      qdrantSynced = false;
    }
  }

  return {
    indexedCount: localRecords.length,
    qdrantSynced,
    modelVersion,
  };
}

/**
 * Queries Qdrant (with automatic local vector-cache cosine fallback) for semantic PDF/slide chunks.
 */
export async function searchDocumentVectors(params: {
  query: string;
  documentId: string;
  limit?: number;
  localChunks?: DocumentChunk[];
  geminiClient: GoogleGenAI | null;
}): Promise<VectorSearchHit[]> {
  const limit = Math.max(1, Math.min(20, params.limit ?? 6));

  const cfg = getQdrantConfig();
  const embedding = cfg.url || !params.localChunks
    ? await generateTextEmbedding384(params.query, params.geminiClient)
    : undefined;
  if (cfg.url) {
    try {
      const { vector } = embedding!;
      const searchRes = await fetch(
        `${cfg.url}/collections/${encodeURIComponent(cfg.collection)}/points/search`,
        {
          method: 'POST',
          headers: qdrantHeaders(cfg.apiKey),
          body: JSON.stringify({
            vector,
            limit,
            with_payload: true,
            filter: {
              must: [{ key: 'documentId', match: { value: params.documentId } }],
            },
          }),
          signal: AbortSignal.timeout(4000),
        }
      );
      if (searchRes.ok) {
        const data = (await searchRes.json()) as {
          result?: Array<{ score?: number; payload?: DocumentChunk }>;
        };
        const hits = (data.result || [])
          .filter((item) => item.payload && typeof item.payload.chunkId === 'string')
          .map((item) => ({
            chunk: item.payload!,
            score: Number((item.score ?? 0).toFixed(4)),
            source: 'qdrant' as const,
          }));
        if (hits.length > 0) return hits;
      }
    } catch {
      // Fall back to local vector cache
    }
  }

  // Keep only the best hits instead of materializing a whole book of JS vectors.
  if (params.localChunks) {
    const queryVector = computeDeterministic384Embedding(params.query);
    const hits: VectorSearchHit[] = [];
    for (let i = 0; i < params.localChunks.length; i++) {
      if (i && i % 100 === 0) await new Promise<void>(resolve => setImmediate(resolve));
      const chunk = params.localChunks[i];
      const vector = computeDeterministic384Embedding([chunk.heading, chunk.chapter, chunk.text].join('\n'));
      const score = Number(cosineSimilarity(queryVector, vector).toFixed(4));
      if (score <= 0.15 || (hits.length === limit && score <= hits[limit-1].score)) continue;
      hits.push({chunk,score,source:'local_vector_cache'});
      hits.sort((a,b) => b.score-a.score);
      if (hits.length > limit) hits.pop();
    }
    return hits;
  }

  const { vector } = embedding!;
  // Local vector cache cosine fallback (in-memory cached by mtime+size)
  const vecPath = getLocalVectorPath(params.documentId);
  if (!vecPath || !fs.existsSync(vecPath)) return [];

  try {
    const stat = fs.statSync(vecPath);
    const sig = `${stat.mtimeMs}:${stat.size}`;
    let records: LocalVectorRecord[];
    const cached = localVectorCache.get(params.documentId);
    if (cached && cached.sig === sig) {
      records = cached.records;
    } else {
      const raw = JSON.parse(fs.readFileSync(vecPath, 'utf-8')) as {
        records?: LocalVectorRecord[];
      };
      records = raw.records || [];
      if (stat.size <= 8 * 1024 * 1024) {
        localVectorCache.clear();
        localVectorCache.set(params.documentId, { sig, records });
      }
    }
    return records
      .map((rec) => ({
        chunk: rec.chunk,
        score: Number(cosineSimilarity(vector, rec.vector).toFixed(4)),
        source: 'local_vector_cache' as const,
      }))
      .filter((h) => h.score > 0.15)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  } catch {
    return [];
  }
}

export async function deleteDocumentVectors(documentId: string): Promise<void> {
  const vecPath = getLocalVectorPath(documentId);
  try {
    if (vecPath && fs.existsSync(vecPath)) fs.unlinkSync(vecPath);
  } catch {
    // Ignore local cleanup errors
  }

  const cfg = getQdrantConfig();
  if (!cfg.url) return;
  try {
    await fetch(
      `${cfg.url}/collections/${encodeURIComponent(cfg.collection)}/points/delete?wait=true`,
      {
        method: 'POST',
        headers: qdrantHeaders(cfg.apiKey),
        body: JSON.stringify({
          filter: {
            must: [{ key: 'documentId', match: { value: documentId } }],
          },
        }),
        signal: AbortSignal.timeout(4000),
      }
    );
  } catch {
    // Ignore remote delete errors
  }
}
