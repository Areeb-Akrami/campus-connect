import type { Express } from 'express';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { tutorRequest } from './privateDeployment';

const maxChars = 1200;

// Gnani sends base64 audio_chunk events followed by a completed event.
export function gnaniWav(body: string) {
  const chunks: Buffer[] = [];
  let complete = false;
  for (const event of body.split(/\r?\n\r?\n/)) {
    const type = /^event:\s*(\w+)/m.exec(event)?.[1];
    const data = /^data:[ \t]*(.+)$/m.exec(event)?.[1]?.trim();
    if (type === 'error') throw new Error('Synthesis failed');
    if (type === 'completed' || type === 'complete') complete = true;
    if (type === 'chunk' && data) {
      const part = JSON.parse(data);
      if (part.audio) chunks.push(Buffer.from(part.audio, 'base64'));
    }
    if (type === 'audio_chunk' && data) chunks.push(Buffer.from(data, 'base64'));
  }
  const audio = Buffer.concat(chunks);
  if (!complete || audio.length <= 44 || audio.toString('ascii', 0, 4) !== 'RIFF' ||
      audio.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Incomplete audio');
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
  throw new Error('Missing audio data');
}

export function registerGnani(app: Express) {
  const folder = process.env.NODE_ENV==='production' ? path.resolve('.data','gnani') : path.join(homedir(), '.campusconnect', 'gnani');
  const cache = new Map<string, Buffer>();
  let busy = false;
  app.post(['/api/tutor/gnani', '/api/tutor/transcribe'], async (req, res) => {
    if (!tutorRequest(req,res.locals.workspace) || !req.is('application/json')) return res.sendStatus(403);
    res.set('Cache-Control', 'no-store');
    const key = process.env.GNANI_API_KEY?.trim();
    if (!key) return res.sendStatus(503);
    if (req.path.endsWith('/transcribe')) {
      const encoded = req.body?.audio;
      if (typeof encoded !== 'string' || encoded.length > 1500000) return res.sendStatus(400);
      const wav = Buffer.from(encoded, 'base64');
      if (wav.length < 1000 || wav.toString('ascii', 0, 4) !== 'RIFF') return res.sendStatus(400);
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
        if (!result.ok) return res.sendStatus(result.status === 429 ? 429 : 502);
        const data = await result.json() as { transcript?: string };
        return res.json({ text: data.transcript?.trim() || '' });
      } catch { return res.sendStatus(502); }
    }
    const text = req.body?.text;
    if (typeof text !== 'string' || !text.trim() || text.length > maxChars) return res.sendStatus(400);
    const id = createHash('sha256').update(text).digest('hex');
    const hit = cache.get(id);
    if (hit) return res.type('audio/wav').send(hit);
    if (busy) return res.sendStatus(409);
    busy = true;
    try {
      mkdirSync(folder, { recursive: true });
      const file = path.join(folder, new Date().toISOString().slice(0, 10) + '.count');
      let used = 0;
      try { used = Number(readFileSync(file, 'utf8')); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      if (!Number.isInteger(used) || used < 0) return res.sendStatus(503);
      // Count attempts before sending. No automatic retries, including after timeouts.
      writeFileSync(file, String(used + 1));
      const upstream = await fetch('https://api.vachana.ai/api/v1/tts/sse', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { 'Content-Type': 'application/json', 'X-API-Key-ID': key },
        body: JSON.stringify({ text, voice: 'Yashvi', model: 'timbre-v2.5', language: 'en-IN',
          speed: 1, audio_config: { sample_rate: 48000, container: 'wav' } }),
      });
      if (!upstream.ok) return res.sendStatus(502);
      const audio = gnaniWav(await upstream.text());
      if (cache.size >= 6) cache.delete(cache.keys().next().value!);
      cache.set(id, audio);
      return res.type('audio/wav').send(audio);
    } catch {
      return res.sendStatus(502);
    } finally {
      busy = false;
    }
  });
}

