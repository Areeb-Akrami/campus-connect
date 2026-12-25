import type { Express } from 'express';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { tutorRequest } from './privateDeployment';

const maxChars = 1200;

// Gnani sends base64 audio_chunk (or JSON chunk) events followed by a complete/completed event.
export function gnaniWav(body: string) {
  const chunks: Buffer[] = [];
  let complete = false;
  for (const event of body.split(/\r?\n\r?\n/)) {
    const type = /^event:\s*(\w+)/m.exec(event)?.[1];
    const data = /^data:[ \t]*(.+)$/m.exec(event)?.[1]?.trim();
    if (type === 'error') {
      throw new Error(data ? `Gnani synthesis error: ${data.slice(0, 140)}` : 'Gnani synthesis failed.');
    }
    if (type === 'completed' || type === 'complete') complete = true;
    if (type === 'chunk' && data) {
      const part = JSON.parse(data);
      if (part.audio) chunks.push(Buffer.from(part.audio, 'base64'));
    }
    if (type === 'audio_chunk' && data) chunks.push(Buffer.from(data, 'base64'));
  }
  const audio = Buffer.concat(chunks);
  if (!complete || audio.length <= 44 || audio.toString('ascii', 0, 4) !== 'RIFF' ||
      audio.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Gnani returned an incomplete or non-WAV audio stream.');
  }
  // Streaming PCM headers can have zero or placeholder sizes.
  audio.writeUInt32LE(audio.length - 8, 4);
  for (let i = 12; i + 8 <= audio.length;) {
    if (audio.toString('ascii', i, i + 4) === 'data') {
      audio.writeUInt32LE(audio.length - i - 8, i + 4);
      return audio;
    }
    const size = audio.readUInt32LE(i + 4);
    i += 8 + size + size % 2;
  }
  throw new Error('Gnani audio stream missing PCM data chunk.');
}

function classifyGnaniUpstreamError(status: number, bodyText: string) {
  const lower = bodyText.toLowerCase();
  if (status === 401 || status === 403) {
    return { status: 502, code: 'GNANI_AUTH_FAILED', error: 'Gnani API key was rejected (HTTP ' + status + '). Check GNANI_API_KEY on the server.' };
  }
  if (status === 402 || /credit|balance|insufficient|quota|billing/.test(lower)) {
    return { status: 429, code: 'GNANI_CREDITS_EXHAUSTED', error: 'Gnani credits or quota are exhausted. Add credits or use free browser voice.' };
  }
  if (status === 429) {
    return { status: 429, code: 'GNANI_RATE_LIMITED', error: 'Gnani rate limit reached. Wait a moment or use free browser voice.' };
  }
  return {
    status: 502,
    code: 'GNANI_UPSTREAM_ERROR',
    error: `Gnani TTS returned HTTP ${status}. Use free browser voice or retry shortly.`,
  };
}

export function registerGnani(app: Express) {
  const folder = process.env.NODE_ENV === 'production'
    ? path.resolve('.data', 'gnani')
    : path.join(homedir(), '.campusconnect', 'gnani');
  const cache = new Map<string, Buffer>();
  let busy = false;

  app.post(['/api/tutor/gnani', '/api/tutor/transcribe'], async (req, res) => {
    if (!tutorRequest(req, res.locals.workspace)) {
      return res.status(403).json({ code: 'FORBIDDEN', error: 'Session expired or origin mismatch. Please refresh and sign in again.' });
    }
    if (!req.is('application/json')) {
      return res.status(400).json({ code: 'INVALID_CONTENT_TYPE', error: 'Expected application/json request.' });
    }
    res.set('Cache-Control', 'no-store');
    const key = process.env.GNANI_API_KEY?.trim();
    if (!key) {
      return res.status(503).json({ code: 'GNANI_KEY_MISSING', error: 'GNANI_API_KEY is not configured on the server.' });
    }

    if (req.path.endsWith('/transcribe')) {
      const encoded = req.body?.audio;
      if (typeof encoded !== 'string' || encoded.length > 1500000) {
        return res.status(400).json({ code: 'INVALID_AUDIO', error: 'Audio recording is invalid or too large.' });
      }
      const wav = Buffer.from(encoded, 'base64');
      if (wav.length < 1000 || wav.toString('ascii', 0, 4) !== 'RIFF') {
        return res.status(400).json({ code: 'INVALID_AUDIO_FORMAT', error: 'Microphone recording is not a valid WAV file.' });
      }
      const form = new FormData();
      form.append('audio_file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'question.wav');
      form.append('language_code', 'en-IN');
      form.append('preferred_language', 'en-IN');
      form.append('format', 'transcribe');
      try {
        const result = await fetch('https://api.vachana.ai/stt/v3', {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
          headers: { 'X-API-Key-ID': key }, body: form,
        });
        if (!result.ok) {
          const errBody = await result.text().catch(() => '');
          const classified = classifyGnaniUpstreamError(result.status, errBody);
          return res.status(classified.status).json({ code: classified.code, error: classified.error });
        }
        const data = await result.json() as { transcript?: string };
        return res.json({ text: data.transcript?.trim() || '' });
      } catch (err) {
        const isTimeout = err instanceof Error && err.name === 'TimeoutError';
        return res.status(isTimeout ? 504 : 502).json({
          code: isTimeout ? 'GNANI_STT_TIMEOUT' : 'GNANI_STT_FAILED',
          error: isTimeout ? 'Voice transcription timed out. Please try speaking again.' : 'Voice transcription service unreachable.',
        });
      }
    }

    const text = req.body?.text;
    if (typeof text !== 'string' || !text.trim() || text.length > maxChars) {
      return res.status(400).json({ code: 'INVALID_TEXT', error: 'Text to speak must be 1–1200 characters.' });
    }
    const id = createHash('sha256').update(text).digest('hex');
    const hit = cache.get(id);
    if (hit) {
      res.set('Content-Length', String(hit.length));
      res.set('X-Gnani-Audio-Bytes', String(hit.length));
      return res.type('audio/wav').send(hit);
    }
    if (busy) {
      return res.status(409).json({ code: 'GNANI_BUSY', error: 'Audio synthesis is already running. Wait a moment and tap Replay.' });
    }
    busy = true;
    try {
      mkdirSync(folder, { recursive: true });
      const file = path.join(folder, new Date().toISOString().slice(0, 10) + '.count');
      let used = 0;
      try { used = Number(readFileSync(file, 'utf8')); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      if (!Number.isInteger(used) || used < 0) used = 0;
      // Count attempts before sending. No automatic retries, including after timeouts.
      writeFileSync(file, String(used + 1));
      const upstream = await fetch('https://api.vachana.ai/api/v1/tts/sse', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { 'Content-Type': 'application/json', 'X-API-Key-ID': key },
        body: JSON.stringify({
          text, voice: 'Yashvi', model: 'timbre-v2.5', language: 'en-IN',
          speed: 1, audio_config: { sample_rate: 48000, container: 'wav' },
        }),
      });
      if (!upstream.ok) {
        const errBody = await upstream.text().catch(() => '');
        const classified = classifyGnaniUpstreamError(upstream.status, errBody);
        return res.status(classified.status).json({ code: classified.code, error: classified.error });
      }
      const audio = gnaniWav(await upstream.text());
      if (cache.size >= 4) cache.delete(cache.keys().next().value!);
      cache.set(id, audio);
      res.set('Content-Length', String(audio.length));
      res.set('X-Gnani-Audio-Bytes', String(audio.length));
      return res.type('audio/wav').send(audio);
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'TimeoutError';
      const msg = err instanceof Error ? err.message : 'Unable to synthesize speech audio.';
      return res.status(isTimeout ? 504 : 502).json({
        code: isTimeout ? 'GNANI_TTS_TIMEOUT' : 'GNANI_TTS_ERROR',
        error: isTimeout ? 'Gnani TTS timed out. Use free browser voice or retry.' : msg,
      });
    } finally {
      busy = false;
    }
  });
}
