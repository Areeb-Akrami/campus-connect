import fs from 'fs';
import path from 'path';
import { getMemorySnapshot, waitForMemoryHeadroom } from './memoryGuard.ts';
import { isNeonConfigured, loadNeonJobs, upsertNeonJob } from './neonDb.ts';

export type BackgroundJobKind = 'pdf_ingest' | 'subject_analyze' | 'scheme_index';
export type BackgroundJobStatus = 'queued' | 'running' | 'paused_memory' | 'completed' | 'failed';

export interface DurableJobRecord {
  jobId: string;
  kind: BackgroundJobKind;
  targetId: string;
  ownerId?: string;
  label: string;
  sha256?: string;
  status: BackgroundJobStatus;
  stage: string;
  processed: number;
  total: number;
  nextPage: number;
  attempts: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

const JOBS_DIR = path.resolve(process.cwd(), '.data');
const JOBS_FILE = path.join(JOBS_DIR, 'jobs.json');
const MAX_STORED_JOBS = 100;

type JobHandler = (
  job: DurableJobRecord,
  checkpoint: (patch: Partial<DurableJobRecord>) => void
) => Promise<void>;

const handlers = new Map<BackgroundJobKind, JobHandler>();
const jobs = new Map<string, DurableJobRecord>();
let loaded = false;
let pumpRunning = false;
let activeJobId: string | null = null;
let resumeTimer: ReturnType<typeof setTimeout> | null = null;

function ensureLoadedSync(): void {
  if (loaded) return;
  loaded = true;
  try {
    if (fs.existsSync(JOBS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(JOBS_FILE, 'utf8')) as DurableJobRecord[];
      if (Array.isArray(parsed)) {
        for (const rec of parsed.slice(-MAX_STORED_JOBS)) {
          if (rec && rec.jobId && rec.kind && rec.targetId) {
            if (rec.status === 'running') {
              rec.status = 'queued';
              rec.stage = `Resuming from checkpoint (${rec.processed}/${rec.total || '?'})…`;
            }
            jobs.set(rec.jobId, rec);
          }
        }
      }
    }
  } catch {
    // Start cleanly if jobs file was unreadable
  }
}

/**
 * Hydrates durable job checkpoints from Neon PostgreSQL (cc_jobs) so jobs survive
 * ephemeral container restarts/redeploys on Render.
 */
export async function hydrateJobsFromNeon(): Promise<number> {
  ensureLoadedSync();
  if (!isNeonConfigured()) return 0;
  const rows = await loadNeonJobs(MAX_STORED_JOBS);
  let merged = 0;
  for (const row of rows) {
    const existing = jobs.get(row.jobId);
    if (!existing || row.updatedAt > existing.updatedAt) {
      const status: BackgroundJobStatus =
        row.status === 'running' ? 'queued' : (row.status as BackgroundJobStatus);
      jobs.set(row.jobId, {
        jobId: row.jobId,
        kind: row.kind as BackgroundJobKind,
        targetId: row.targetId,
        ownerId: row.ownerId,
        label: row.label,
        sha256: row.sha256,
        status,
        stage: row.status === 'running' ? `Resuming from checkpoint (${row.processed}/${row.total || '?'})…` : row.stage,
        processed: row.processed,
        total: row.total,
        nextPage: row.nextPage,
        attempts: row.attempts,
        error: row.error,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
      merged++;
    }
  }
  if (merged > 0) persistJobsLocal();
  return merged;
}

function persistJobsLocal(): void {
  try {
    fs.mkdirSync(JOBS_DIR, { recursive: true });
    const all = Array.from(jobs.values()).slice(-MAX_STORED_JOBS);
    const tmp = `${JOBS_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all), 'utf8');
    fs.renameSync(tmp, JOBS_FILE);
  } catch {
    // Non-fatal local backup error
  }
}

function persistJob(job: DurableJobRecord): void {
  persistJobsLocal();
  if (isNeonConfigured()) {
    void upsertNeonJob(job);
  }
}

export function toPublicJobView(job: DurableJobRecord) {
  return {
    jobId: job.jobId,
    kind: job.kind,
    targetId: job.targetId,
    label: job.label,
    status: job.status,
    stage: job.stage,
    processed: job.processed,
    total: job.total,
    nextPage: job.nextPage,
    attempts: job.attempts,
    error: job.error ? job.error.slice(0, 240) : undefined,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

export function registerJobHandler(kind: BackgroundJobKind, handler: JobHandler): void {
  handlers.set(kind, handler);
}

export function getJob(jobId: string): DurableJobRecord | null {
  ensureLoadedSync();
  return jobs.get(jobId) || null;
}

export function listJobs(filter?: { kind?: BackgroundJobKind; targetId?: string; ownerId?: string }): DurableJobRecord[] {
  ensureLoadedSync();
  return Array.from(jobs.values())
    .filter(
      (j) =>
        (!filter?.kind || j.kind === filter.kind) &&
        (!filter?.targetId || j.targetId === filter.targetId) &&
        (!filter?.ownerId || j.ownerId === filter.ownerId)
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function enqueueDurableJob(params: {
  kind: BackgroundJobKind;
  targetId: string;
  ownerId?: string;
  label: string;
  sha256?: string;
  total?: number;
  startPage?: number;
}): DurableJobRecord {
  ensureLoadedSync();
  for (const existing of jobs.values()) {
    if (
      existing.kind === params.kind &&
      (existing.targetId === params.targetId || (params.sha256 && existing.sha256 === params.sha256)) &&
      (existing.status === 'queued' || existing.status === 'running' || existing.status === 'paused_memory')
    ) {
      return existing;
    }
  }

  const now = new Date().toISOString();
  const job: DurableJobRecord = {
    jobId: `job-${params.kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    kind: params.kind,
    targetId: params.targetId,
    ownerId: params.ownerId,
    label: params.label,
    sha256: params.sha256,
    status: 'queued',
    stage: 'Queued for background processing',
    processed: 0,
    total: params.total || 0,
    nextPage: params.startPage || 1,
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  };
  jobs.set(job.jobId, job);

  if (jobs.size > MAX_STORED_JOBS) {
    const oldestDone = Array.from(jobs.values())
      .filter((j) => j.status === 'completed' || j.status === 'failed')
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    while (jobs.size > MAX_STORED_JOBS && oldestDone.length > 0) {
      const drop = oldestDone.shift()!;
      jobs.delete(drop.jobId);
    }
  }

  persistJob(job);
  schedulePump(50);
  return job;
}

export function resumePendingJobs(): void {
  ensureLoadedSync();
  for (const j of jobs.values()) {
    if (j.status === 'paused_memory') {
      j.status = 'queued';
      j.updatedAt = new Date().toISOString();
      persistJob(j);
    }
  }
  schedulePump(1000);
}

function schedulePump(delayMs: number): void {
  if (resumeTimer) return;
  resumeTimer = setTimeout(() => {
    resumeTimer = null;
    void pumpQueue();
  }, delayMs);
}

async function pumpQueue(): Promise<void> {
  if (pumpRunning) return;
  ensureLoadedSync();
  pumpRunning = true;

  try {
    while (true) {
      const next = Array.from(jobs.values())
        .filter((j) => j.status === 'queued' || j.status === 'paused_memory')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
      if (!next) break;

      const handler = handlers.get(next.kind);
      if (!handler) {
        next.status = 'failed';
        next.error = `No handler registered for job kind "${next.kind}".`;
        next.updatedAt = new Date().toISOString();
        persistJob(next);
        continue;
      }

      const hasHeadroom = await waitForMemoryHeadroom(3000);
      if (!hasHeadroom) {
        const snap = getMemorySnapshot();
        next.status = 'paused_memory';
        next.stage = `Paused safely under memory pressure (${snap.rssMB} MB / ${snap.hardLimitMB} MB hard threshold)`;
        next.updatedAt = new Date().toISOString();
        persistJob(next);
        schedulePump(5000);
        break;
      }

      activeJobId = next.jobId;
      next.status = 'running';
      next.attempts += 1;
      next.updatedAt = new Date().toISOString();
      persistJob(next);

      const checkpoint = (patch: Partial<DurableJobRecord>) => {
        Object.assign(next, patch, { updatedAt: new Date().toISOString() });
        persistJob(next);
      };

      try {
        await handler(next, checkpoint);
        if (getJob(next.jobId)?.status === 'running') {
          next.status = 'completed';
          next.stage = next.stage || 'Complete';
          next.updatedAt = new Date().toISOString();
          persistJob(next);
        } else if (getJob(next.jobId)?.status === 'paused_memory') {
          schedulePump(4000);
          break;
        }
      } catch (err) {
        next.status = 'failed';
        next.error = err instanceof Error ? err.message : String(err);
        next.stage = 'Failed';
        next.updatedAt = new Date().toISOString();
        persistJob(next);
      } finally {
        activeJobId = null;
      }
    }
  } finally {
    pumpRunning = false;
  }
}

export function getQueueStats() {
  ensureLoadedSync();
  const list = Array.from(jobs.values());
  return {
    activeJobId,
    concurrency: 1,
    durableBackend: isNeonConfigured() ? 'neon_postgres+local' : 'local_json',
    queued: list.filter((j) => j.status === 'queued').length,
    running: list.filter((j) => j.status === 'running').length,
    pausedMemory: list.filter((j) => j.status === 'paused_memory').length,
    completed: list.filter((j) => j.status === 'completed').length,
    failed: list.filter((j) => j.status === 'failed').length,
  };
}
