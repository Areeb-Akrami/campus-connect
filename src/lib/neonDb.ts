import pg from 'pg';
import type { CampusStateSnapshot } from '../types/campus.ts';
import { createHash } from 'node:crypto';

const { Pool } = pg;

export interface NeonHealthStatus {
  configured: boolean;
  connected: boolean;
  database?: string;
  serverVersion?: string;
  hasSnapshot?: boolean;
  counts?: {
    users: number;
    documents: number;
    assignments: number;
    submissions: number;
    doubts: number;
    announcements: number;
    storageObjects: number;
  };
  error?: string;
}

export interface StorageObjectRecord {
  objectKey: string;
  bucket: string;
  contentType: string;
  sizeBytes: number;
  provider: 's3' | 'local';
  localPath?: string | null;
}

let pool: pg.Pool | null = null;
let poolUrl: string | null = null;
let schemaReady = false;

// Coalesced serialized write queue so synchronous persistState() calls never race or block HTTP responses
let queuedState: CampusStateSnapshot | null = null;
let activeWrite: Promise<void> | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let lastSyncError: string | null = null;
let lastSyncedAt: string | null = null;

export function getDatabaseUrl(): string | null {
  const url = (process.env.DATABASE_URL || '').trim();
  return url || null;
}

export function isNeonConfigured(): boolean {
  return Boolean(getDatabaseUrl());
}

export function getNeonSyncStatus() {
  return {
    configured: isNeonConfigured(),
    schemaReady,
    lastSyncedAt,
    lastSyncError,
    pendingWrite: Boolean(queuedState || activeWrite || debounceTimer),
  };
}

export function getNeonPool(): pg.Pool | null {
  const url = getDatabaseUrl();
  if (!url) return null;
  if (pool && poolUrl === url) return pool;

  const isLocal = /^postgres(?:ql)?:\/\/[^/]*(?:localhost|127\.0\.0\.1)\b/i.test(url);
  pool = new Pool({
    connectionString: url,
    max: 6,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    ...(isLocal ? {} : { ssl: { rejectUnauthorized: true } }),
  });
  pool.on('error', (err) => {
    lastSyncError = err.message;
    console.warn('[NeonDB] Idle client error:', err.message);
  });
  poolUrl = url;
  schemaReady = false;
  return pool;
}

export async function initNeonSchema(): Promise<boolean> {
  const p = getNeonPool();
  if (!p) return false;
  if (schemaReady) return true;

  const client = await p.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS cc_original_pdfs (
        id TEXT PRIMARY KEY, size_bytes INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cc_original_pdf_parts (
        id TEXT REFERENCES cc_original_pdfs(id) ON DELETE CASCADE,
        part INTEGER NOT NULL, bytes BYTEA NOT NULL, PRIMARY KEY(id,part)
      );

      CREATE TABLE IF NOT EXISTS campus_snapshot (
        id INTEGER PRIMARY KEY,
        body JSONB NOT NULL,
        content_sha256 TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS campus_accounts (
        id TEXT PRIMARY KEY,
        salt TEXT NOT NULL,
        verifier BYTEA NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS campus_sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT,
        expiry BIGINT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS cc_jobs (
        job_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        target_id TEXT NOT NULL,
        owner_id TEXT,
        label TEXT NOT NULL,
        sha256 TEXT,
        status TEXT NOT NULL,
        stage TEXT NOT NULL,
        processed INTEGER NOT NULL DEFAULT 0,
        total INTEGER NOT NULL DEFAULT 0,
        next_page INTEGER NOT NULL DEFAULT 1,
        attempts INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cc_users (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL,
        role TEXT NOT NULL,
        status TEXT NOT NULL,
        department_id TEXT,
        semester_label TEXT,
        roll_or_employee_id TEXT,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS cc_documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        subject_id TEXT,
        subject_code TEXT,
        owner_id TEXT,
        category TEXT,
        total_pdf_pages INTEGER NOT NULL DEFAULT 0,
        has_pdf_file BOOLEAN NOT NULL DEFAULT FALSE,
        storage_key TEXT,
        payload_meta JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS cc_assignments (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        subject_id TEXT,
        class_id TEXT,
        teacher_id TEXT,
        due_date TEXT,
        max_marks NUMERIC,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS cc_submissions (
        id TEXT PRIMARY KEY,
        assignment_id TEXT NOT NULL,
        student_id TEXT NOT NULL,
        student_name TEXT NOT NULL,
        status TEXT NOT NULL,
        marks_awarded NUMERIC,
        file_name TEXT,
        storage_key TEXT,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS cc_doubts (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        subject_code TEXT,
        is_resolved BOOLEAN NOT NULL DEFAULT FALSE,
        reply_count INTEGER NOT NULL DEFAULT 0,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS cc_announcements (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        priority TEXT NOT NULL,
        author_name TEXT,
        published_at TEXT,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS cc_storage_objects (
        object_key TEXT PRIMARY KEY,
        bucket TEXT NOT NULL,
        content_type TEXT NOT NULL,
        size_bytes BIGINT NOT NULL DEFAULT 0,
        provider TEXT NOT NULL,
        local_path TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    schemaReady = true;
    lastSyncError = null;
    return true;
  } catch (err) {
    lastSyncError = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    client.release();
  }
}

export async function loadSnapshotFromNeon(): Promise<CampusStateSnapshot | null> {
  const p = getNeonPool();
  if (!p) return null;
  await initNeonSchema();
  const res = await p.query<{ body: CampusStateSnapshot }>(
    'SELECT body FROM campus_snapshot WHERE id = 1'
  );
  if (!res.rows[0]?.body) return null;
  return res.rows[0].body;
}

async function deleteMissingIds(
  client: pg.PoolClient,
  table: string,
  keepIds: string[]
): Promise<void> {
  if (keepIds.length === 0) {
    await client.query(`DELETE FROM ${table}`);
    return;
  }
  await client.query(`DELETE FROM ${table} WHERE NOT (id = ANY($1::text[]))`, [keepIds]);
}

async function syncRelationalTables(
  client: pg.PoolClient,
  state: CampusStateSnapshot
): Promise<void> {
  // Users
  const users = state.users || [];
  await deleteMissingIds(client, 'cc_users', users.map((u) => u.id));
  for (const u of users) {
    await client.query(
      `INSERT INTO cc_users (id, full_name, email, role, status, department_id, semester_label, roll_or_employee_id, payload, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,NOW())
       ON CONFLICT (id) DO UPDATE SET
         full_name = EXCLUDED.full_name,
         email = EXCLUDED.email,
         role = EXCLUDED.role,
         status = EXCLUDED.status,
         department_id = EXCLUDED.department_id,
         semester_label = EXCLUDED.semester_label,
         roll_or_employee_id = EXCLUDED.roll_or_employee_id,
         payload = EXCLUDED.payload,
         updated_at = NOW()`,
      [
        u.id,
        u.fullName,
        u.email,
        u.role,
        u.status,
        u.departmentId || null,
        u.semesterLabel || null,
        u.rollOrEmployeeId || null,
        JSON.stringify(u),
      ]
    );
  }

  // Documents (lightweight metadata in mirror table; full pages/figures remain in campus_snapshot)
  const docs = state.documents || [];
  await deleteMissingIds(client, 'cc_documents', docs.map((d) => d.id));
  for (const d of docs) {
    const { pages: _pages, ...metaOnly } = d;
    const storageKey = d.hasPdfFile ? `documents/${d.id}.pdf` : null;
    await client.query(
      `INSERT INTO cc_documents (id, title, subject_id, subject_code, owner_id, category, total_pdf_pages, has_pdf_file, storage_key, payload_meta, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,NOW())
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         subject_id = EXCLUDED.subject_id,
         subject_code = EXCLUDED.subject_code,
         owner_id = EXCLUDED.owner_id,
         category = EXCLUDED.category,
         total_pdf_pages = EXCLUDED.total_pdf_pages,
         has_pdf_file = EXCLUDED.has_pdf_file,
         storage_key = EXCLUDED.storage_key,
         payload_meta = EXCLUDED.payload_meta,
         updated_at = NOW()`,
      [
        d.id,
        d.title,
        d.subjectId || null,
        d.subjectCode || null,
        d.ownerId || null,
        d.category || null,
        d.totalPdfPages || 0,
        Boolean(d.hasPdfFile),
        storageKey,
        JSON.stringify({
          ...metaOnly,
          pageCount: Array.isArray(d.pages) ? d.pages.length : 0,
          figureCount: Array.isArray(d.figures) ? d.figures.length : 0,
        }),
      ]
    );
  }

  // Assignments
  const assignments = state.assignments || [];
  await deleteMissingIds(client, 'cc_assignments', assignments.map((a) => a.id));
  for (const a of assignments) {
    await client.query(
      `INSERT INTO cc_assignments (id, title, subject_id, class_id, teacher_id, due_date, max_marks, payload, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,NOW())
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         subject_id = EXCLUDED.subject_id,
         class_id = EXCLUDED.class_id,
         teacher_id = EXCLUDED.teacher_id,
         due_date = EXCLUDED.due_date,
         max_marks = EXCLUDED.max_marks,
         payload = EXCLUDED.payload,
         updated_at = NOW()`,
      [
        a.id,
        a.title,
        a.subjectId || null,
        a.classId || null,
        a.teacherId || null,
        a.dueDate || null,
        a.maxMarks ?? null,
        JSON.stringify(a),
      ]
    );
  }

  // Submissions
  const submissions = state.submissions || [];
  await deleteMissingIds(client, 'cc_submissions', submissions.map((s) => s.id));
  for (const s of submissions) {
    const ext =
      s.attachmentMimeType === 'image/png'
        ? '.png'
        : s.attachmentMimeType === 'image/jpeg'
          ? '.jpg'
          : s.attachmentMimeType === 'image/webp'
            ? '.webp'
            : '.pdf';
    const storageKey = s.attachmentUrl ? `submissions/${s.id}${ext}` : null;
    await client.query(
      `INSERT INTO cc_submissions (id, assignment_id, student_id, student_name, status, marks_awarded, file_name, storage_key, payload, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,NOW())
       ON CONFLICT (id) DO UPDATE SET
         assignment_id = EXCLUDED.assignment_id,
         student_id = EXCLUDED.student_id,
         student_name = EXCLUDED.student_name,
         status = EXCLUDED.status,
         marks_awarded = EXCLUDED.marks_awarded,
         file_name = EXCLUDED.file_name,
         storage_key = EXCLUDED.storage_key,
         payload = EXCLUDED.payload,
         updated_at = NOW()`,
      [
        s.id,
        s.assignmentId,
        s.studentId,
        s.studentName,
        s.status,
        s.marksAwarded ?? null,
        s.fileName || null,
        storageKey,
        JSON.stringify(s),
      ]
    );
  }

  // Doubts (always anonymized for students)
  const doubts = state.doubts || [];
  await deleteMissingIds(client, 'cc_doubts', doubts.map((d) => d.id));
  for (const d of doubts) {
    await client.query(
      `INSERT INTO cc_doubts (id, title, subject_code, is_resolved, reply_count, payload, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,NOW())
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         subject_code = EXCLUDED.subject_code,
         is_resolved = EXCLUDED.is_resolved,
         reply_count = EXCLUDED.reply_count,
         payload = EXCLUDED.payload,
         updated_at = NOW()`,
      [
        d.id,
        d.title,
        d.subjectCode || null,
        Boolean(d.isResolved),
        Array.isArray(d.replies) ? d.replies.length : 0,
        JSON.stringify(d),
      ]
    );
  }

  // Announcements
  const announcements = state.announcements || [];
  await deleteMissingIds(client, 'cc_announcements', announcements.map((a) => a.id));
  for (const a of announcements) {
    await client.query(
      `INSERT INTO cc_announcements (id, title, priority, author_name, published_at, payload, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,NOW())
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         priority = EXCLUDED.priority,
         author_name = EXCLUDED.author_name,
         published_at = EXCLUDED.published_at,
         payload = EXCLUDED.payload,
         updated_at = NOW()`,
      [
        a.id,
        a.title,
        a.priority,
        a.authorName || null,
        a.publishedAt || null,
        JSON.stringify(a),
      ]
    );
  }
}

export async function saveSnapshotToNeonNow(state: CampusStateSnapshot): Promise<void> {
  const p = getNeonPool();
  if (!p) return;
  await initNeonSchema();

  const bodyJson = JSON.stringify(state);
  const sha = createHash('sha256').update(bodyJson).digest('hex');

  const client = await p.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO campus_snapshot (id, body, content_sha256, updated_at)
       VALUES (1, $1::jsonb, $2, NOW())
       ON CONFLICT (id) DO UPDATE SET
         body = EXCLUDED.body,
         content_sha256 = EXCLUDED.content_sha256,
         updated_at = NOW()`,
      [bodyJson, sha]
    );
    await syncRelationalTables(client, state);
    await client.query('COMMIT');
    lastSyncedAt = new Date().toISOString();
    lastSyncError = null;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    lastSyncError = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    client.release();
  }
}

async function drainNeonWriteQueue(): Promise<void> {
  if (activeWrite) return activeWrite;
  activeWrite = (async () => {
    while (queuedState) {
      const next = queuedState;
      queuedState = null;
      try {
        await saveSnapshotToNeonNow(next);
      } catch (err) {
        console.warn('[NeonDB] Snapshot sync warning:', err instanceof Error ? err.message : err);
      }
    }
  })().finally(() => {
    activeWrite = null;
  });
  return activeWrite;
}

/**
 * Schedules a non-blocking, coalesced write of the current state snapshot to Neon PostgreSQL.
 */
export function scheduleNeonSnapshotSave(state: CampusStateSnapshot, delayMs = 250): void {
  if (!isNeonConfigured()) return;
  queuedState = state;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void drainNeonWriteQueue();
  }, delayMs);
}

/**
 * Flushes any queued Neon DB write immediately (used on graceful shutdown and tests).
 */
export async function flushNeonWrites(): Promise<void> {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  await drainNeonWriteQueue();
}

export async function upsertStorageObjectRecord(rec: StorageObjectRecord): Promise<void> {
  const p = getNeonPool();
  if (!p) return;
  try {
    await initNeonSchema();
    await p.query(
      `INSERT INTO cc_storage_objects (object_key, bucket, content_type, size_bytes, provider, local_path, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,NOW())
       ON CONFLICT (object_key) DO UPDATE SET
         bucket = EXCLUDED.bucket,
         content_type = EXCLUDED.content_type,
         size_bytes = EXCLUDED.size_bytes,
         provider = EXCLUDED.provider,
         local_path = EXCLUDED.local_path,
         updated_at = NOW()`,
      [rec.objectKey, rec.bucket, rec.contentType, rec.sizeBytes, rec.provider, rec.localPath || null]
    );
  } catch (err) {
    console.warn('[NeonDB] Storage metadata upsert warning:', err instanceof Error ? err.message : err);
  }
}

export async function deleteStorageObjectRecord(objectKey: string): Promise<void> {
  const p = getNeonPool();
  if (!p) return;
  try {
    await initNeonSchema();
    await p.query('DELETE FROM cc_storage_objects WHERE object_key = $1', [objectKey]);
  } catch {
    // Ignore metadata cleanup errors
  }
}

export async function hasNeonAccount(id: string): Promise<boolean> {
  const p = getNeonPool();
  if (!p) return false;
  await initNeonSchema();
  const res = await p.query('SELECT 1 FROM campus_accounts WHERE id = $1', [id]);
  return Boolean(res.rowCount && res.rowCount > 0);
}

export async function enrollNeonAccount(id: string, salt: string, verifier: Buffer): Promise<void> {
  const p = getNeonPool();
  if (!p) return;
  await initNeonSchema();
  await p.query(
    `INSERT INTO campus_accounts (id, salt, verifier)
     VALUES ($1,$2,$3)
     ON CONFLICT (id) DO NOTHING`,
    [id, salt, verifier]
  );
}

export async function getNeonAccount(
  id: string
): Promise<{ salt: string; verifier: Buffer } | null> {
  const p = getNeonPool();
  if (!p) return null;
  await initNeonSchema();
  const res = await p.query<{ salt: string; verifier: Buffer }>(
    'SELECT salt, verifier FROM campus_accounts WHERE id = $1',
    [id]
  );
  return res.rows[0] || null;
}

export async function saveNeonSession(token: string, userId: string | undefined, expiry: number): Promise<void> {
  const p = getNeonPool();
  if (!p) return;
  try {
    await initNeonSchema();
    await p.query(
      `INSERT INTO campus_sessions (token, user_id, expiry, updated_at)
       VALUES ($1,$2,$3,NOW())
       ON CONFLICT (token) DO UPDATE SET
         user_id = EXCLUDED.user_id,
         expiry = EXCLUDED.expiry,
         updated_at = NOW()`,
      [token, userId || null, expiry]
    );
  } catch (err) {
    console.warn('[NeonDB] Session save warning:', err instanceof Error ? err.message : err);
  }
}

export async function getNeonSession(token: string): Promise<{ userId?: string; expiry: number } | null> {
  const p = getNeonPool();
  if (!p) return null;
  try {
    await initNeonSchema();
    const res = await p.query<{ user_id: string | null; expiry: string }>(
      'SELECT user_id, expiry FROM campus_sessions WHERE token = $1',
      [token]
    );
    const row = res.rows[0];
    if (!row) return null;
    const expiry = Number(row.expiry);
    if (!Number.isFinite(expiry) || expiry <= Date.now()) {
      void deleteNeonSession(token);
      return null;
    }
    return { userId: row.user_id || undefined, expiry };
  } catch {
    return null;
  }
}

export async function deleteNeonSession(token: string): Promise<void> {
  const p = getNeonPool();
  if (!p) return;
  try {
    await initNeonSchema();
    await p.query('DELETE FROM campus_sessions WHERE token = $1', [token]);
  } catch {
    // ignore cleanup errors
  }
}

export interface NeonJobRow {
  jobId: string;
  kind: string;
  targetId: string;
  ownerId?: string;
  label: string;
  sha256?: string;
  status: string;
  stage: string;
  processed: number;
  total: number;
  nextPage: number;
  attempts: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export async function upsertNeonJob(job: NeonJobRow): Promise<void> {
  const p = getNeonPool();
  if (!p) return;
  try {
    await initNeonSchema();
    await p.query(
      `INSERT INTO cc_jobs (job_id, kind, target_id, owner_id, label, sha256, status, stage, processed, total, next_page, attempts, error, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (job_id) DO UPDATE SET
         status = EXCLUDED.status,
         stage = EXCLUDED.stage,
         processed = EXCLUDED.processed,
         total = EXCLUDED.total,
         next_page = EXCLUDED.next_page,
         attempts = EXCLUDED.attempts,
         error = EXCLUDED.error,
         updated_at = EXCLUDED.updated_at`,
      [
        job.jobId,
        job.kind,
        job.targetId,
        job.ownerId || null,
        job.label,
        job.sha256 || null,
        job.status,
        job.stage,
        job.processed,
        job.total,
        job.nextPage,
        job.attempts,
        job.error || null,
        job.createdAt,
        job.updatedAt,
      ]
    );
  } catch (err) {
    console.warn('[NeonDB] Job checkpoint warning:', err instanceof Error ? err.message : err);
  }
}

export async function loadNeonJobs(limit = 100): Promise<NeonJobRow[]> {
  const p = getNeonPool();
  if (!p) return [];
  try {
    await initNeonSchema();
    const res = await p.query<{
      job_id: string;
      kind: string;
      target_id: string;
      owner_id: string | null;
      label: string;
      sha256: string | null;
      status: string;
      stage: string;
      processed: number;
      total: number;
      next_page: number;
      attempts: number;
      error: string | null;
      created_at: Date | string;
      updated_at: Date | string;
    }>('SELECT * FROM cc_jobs ORDER BY updated_at DESC LIMIT $1', [limit]);
    return res.rows.map((r) => ({
      jobId: r.job_id,
      kind: r.kind,
      targetId: r.target_id,
      ownerId: r.owner_id || undefined,
      label: r.label,
      sha256: r.sha256 || undefined,
      status: r.status,
      stage: r.stage,
      processed: Number(r.processed || 0),
      total: Number(r.total || 0),
      nextPage: Number(r.next_page || 1),
      attempts: Number(r.attempts || 0),
      error: r.error || undefined,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    }));
  } catch {
    return [];
  }
}

export async function checkNeonHealth(): Promise<NeonHealthStatus> {
  const p = getNeonPool();
  if (!p) {
    return {
      configured: false,
      connected: false,
      error: 'DATABASE_URL not set (using local .data/campusconnect.json fallback).',
    };
  }
  try {
    await initNeonSchema();
    const meta = await p.query<{ db: string; version: string }>(
      'SELECT current_database() AS db, version() AS version'
    );
    const snap = await p.query<{ ok: number }>('SELECT 1 AS ok FROM campus_snapshot WHERE id = 1');
    const counts = await p.query<{
      users: string;
      documents: string;
      assignments: string;
      submissions: string;
      doubts: string;
      announcements: string;
      storage_objects: string;
    }>(`
      SELECT
        (SELECT COUNT(*) FROM cc_users) AS users,
        (SELECT COUNT(*) FROM cc_documents) AS documents,
        (SELECT COUNT(*) FROM cc_assignments) AS assignments,
        (SELECT COUNT(*) FROM cc_submissions) AS submissions,
        (SELECT COUNT(*) FROM cc_doubts) AS doubts,
        (SELECT COUNT(*) FROM cc_announcements) AS announcements,
        (SELECT COUNT(*) FROM cc_storage_objects) AS storage_objects
    `);
    const row = counts.rows[0];
    return {
      configured: true,
      connected: true,
      database: meta.rows[0]?.db,
      serverVersion: meta.rows[0]?.version?.split(' ').slice(0, 2).join(' '),
      hasSnapshot: Boolean(snap.rowCount && snap.rowCount > 0),
      counts: {
        users: Number(row?.users || 0),
        documents: Number(row?.documents || 0),
        assignments: Number(row?.assignments || 0),
        submissions: Number(row?.submissions || 0),
        doubts: Number(row?.doubts || 0),
        announcements: Number(row?.announcements || 0),
        storageObjects: Number(row?.storage_objects || 0),
      },
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function closeNeonPool(): Promise<void> {
  await flushNeonWrites();
  if (pool) {
    await pool.end().catch(() => undefined);
    pool = null;
    poolUrl = null;
    schemaReady = false;
  }
}
