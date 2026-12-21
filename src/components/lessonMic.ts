// Collect a single utterance. Silence never generates a transcription request.
export async function lessonMic(signal: AbortSignal, transcribing: () => void, shared?:AudioContext|null) {
  const context = shared ?? new AudioContext();
  let stream: MediaStream | undefined;
  const release = () => {
    stream?.getTracks().forEach(track => track.stop());
    if (!shared && context.state !== 'closed') void context.close().catch(() => {});
  };
  signal.addEventListener('abort', release, { once: true });
  try {
    await Promise.race([context.resume(),new Promise(resolve=>setTimeout(resolve,1500))]);
    if(context.state!=='running') throw new Error('Tap the voice button again to enable audio.');
    signal.throwIfAborted();
    stream = await navigator.mediaDevices.getUserMedia({ audio: {
      echoCancellation: true, noiseSuppression: true, autoGainControl: true,
    } });
    signal.throwIfAborted();
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(4096, 1, 1);
    // Phones commonly use 44.1 or 48 kHz. Keep the WAV at 16 kHz across blocks.
    let phase=0, sum=0, count=0;
    const samples = new Int16Array(16000 * 30);
    let length = 0, lastVoice = 0, voiced = 0, peak = 0;
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => finish(false), 33000);
      const finish = (ok: boolean) => {
        clearTimeout(timer);
        processor.onaudioprocess = null;
        source.disconnect();
        processor.disconnect();
        source.disconnect();
        if (ok) resolve();
        else reject(new Error(peak === 0
          ? 'No microphone signal. Check mute and the selected input device, or try Edge or Chrome.'
          : 'Speech was too quiet or short. Move closer and ask again.'));
      };
      signal.addEventListener('abort', () => finish(false), { once: true });
      processor.onaudioprocess = event => {
        const block = event.inputBuffer.getChannelData(0);
        let energy = 0;
        for (const sample of block) {
          energy += sample * sample;
          phase+=16000;
          sum+=sample;
          count++;
          if(phase>=context.sampleRate) {
            if(length<samples.length) samples[length++]=Math.max(-1,Math.min(1,sum/count))*32767;
            phase-=context.sampleRate;
            sum=count=0;
          }
        }
        const rms = Math.sqrt(energy / block.length);
        peak = Math.max(peak, rms);
        if (rms > 0.005) {
          lastVoice = length;
          voiced++;
        }
        if (voiced >= 2 && length - lastVoice > 14400) finish(true);
        else if (length >= samples.length || (voiced < 2 && length >= 16000 * 12)) finish(voiced >= 2);
      };
      source.connect(processor);
      processor.connect(context.destination);
    });
    release();
    signal.throwIfAborted();
    transcribing();
    const bytes = new Uint8Array(44 + length * 2);
    const view = new DataView(bytes.buffer);
    bytes.set(new TextEncoder().encode('RIFF    WAVEfmt '));
    view.setUint32(4, bytes.length - 8, true);
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, 16000, true);
    view.setUint32(28, 32000, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    bytes.set(new TextEncoder().encode('data'), 36);
    view.setUint32(40, length * 2, true);
    bytes.set(new Uint8Array(samples.buffer, 0, length * 2), 44);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const response = await fetch('/api/tutor/transcribe', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio: btoa(binary) }), signal,
    });
    if (!response.ok) throw new Error('Gnani could not transcribe the question. Check your credits or type below.');
    const result = await response.json();
    if (!result.text) throw new Error('No words recognized. Try again closer to the microphone.');
    return result.text as string;
  } finally {
    signal.removeEventListener('abort', release);
    release();
  }
}
