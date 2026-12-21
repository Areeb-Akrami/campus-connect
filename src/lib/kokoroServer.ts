import type { Express } from 'express';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { tutorRequest } from './privateDeployment';

export function registerKokoro(app: Express) {
  const root = process.env.KOKORO_HOME || path.join(homedir(), 'Downloads', 'KokoroVoiceBenchmark');
  const python = process.env.KOKORO_PYTHON || (process.platform==='win32'
    ? path.join(root,'env','Scripts','python.exe') : path.join(root,'env','bin','python'));
  const script = path.resolve('local-tutor', 'voice.py');
  let worker: ChildProcessWithoutNullStreams | undefined;
  let pending: ((data?: string) => void) | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;

  function shutdown() {
    clearTimeout(idle);
    const old = worker;
    worker = undefined;
    old?.kill();
    pending?.();
  }

  function start() {
    const child = spawn(python, ['-I', '-B', script], { cwd: root, windowsHide: true });
    worker = child;
    child.stderr.resume();
    const failed = () => { if (worker === child) shutdown(); };
    child.on('error', failed);
    child.on('exit', failed);
    child.stdin.on('error', failed);
    createInterface({ input: child.stdout }).on('line', line => {
      if (worker === child) pending?.(line);
    });
    return child;
  }

  app.post('/api/tutor/voice', (req, res) => {
    if (!tutorRequest(req,res.locals.workspace) || !req.is('application/json')) {
      return res.sendStatus(403);
    }
    if (![python, script, path.join(root, 'kokoro-v1.0.int8.onnx'),
      path.join(root, 'voices-v1.0.bin')].every(file => existsSync(file))) return res.sendStatus(503);
    if (req.body?.check === true) return res.sendStatus(204);
    const text = req.body?.text;
    if (typeof text !== 'string' || !text.trim() || text.length > 400) return res.sendStatus(400);
    if (pending) return res.sendStatus(429);
    clearTimeout(idle);
    const child = worker ?? start();
    const timeout = setTimeout(shutdown, 45000);
    const cancel = () => { if (!res.writableEnded) shutdown(); };
    res.once('close', cancel);
    pending = data => {
      clearTimeout(timeout);
      pending = undefined;
      res.off('close', cancel);
      if (worker) idle = setTimeout(shutdown, 120000);
      if (res.destroyed) return;
      const wav = Buffer.from(data || '', 'base64');
      if (wav.toString('ascii', 0, 4) !== 'RIFF') {
        res.sendStatus(503);
        return;
      }
      res.set('Cache-Control', 'no-store').type('audio/wav').send(wav);
    };
    child.stdin.write(JSON.stringify(text) + '\n');
  });
}

