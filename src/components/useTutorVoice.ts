import { useCallback, useEffect, useRef, useState } from 'react';
import { LocalTutor } from './localTutor';
import { lessonMic } from './lessonMic';

interface Recognition {
  lang: string;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start(): void;
  abort(): void;
}
type RecognitionConstructor = new () => Recognition;

function spokenChunks(text: string) {
  const plain = text
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
    .replace(/```[\s\S]*?```/g, ' See the example on screen. ')
    .replace(/\[\[?\s*TEXTBOOK_FIGURE:[^\]]+\]\]?|\[(?:PDF p\.|Web:)[^\]]+\]/gi, '')
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^[|:\t -]+$/gm, '')
    .replace(/^\s*(?:#+|[-*•]|\d+\.)\s+/gm, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\|/g, ', ')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/([.!?])\.+/g, '$1')
    .replace(/\s+/g, ' ').trim();

  // Keep utterances short for engines that stall on long passages.
  const chunks: string[] = [];
  let chunk = '';
  for (const word of plain.match(/\S{1,160}/gu) || []) {
    if (chunk && (chunk.length + word.length > 160 || /[.!?]$/.test(chunk))) {
      chunks.push(chunk);
      chunk = '';
    }
    chunk = chunk ? chunk + ' ' + word : word;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

export function useTutorVoice(scope: string, setQuestion: React.Dispatch<React.SetStateAction<string>>) {
  const [playing, setPlaying] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [notice, setNotice] = useState('');
  const speech = useRef<SpeechSynthesisUtterance | null>(null);
  const mic = useRef<Recognition | null>(null);
  const recorder = useRef<AbortController | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [services,setServices] = useState<{avatar:boolean;gnani:boolean;iceServers:RTCIceServer[]}>({avatar:false,gnani:false,iceServers:[]});
  const canGnani = window.isSecureContext && services.gnani && !!window.AudioContext;
  const canRecord = canGnani && !!navigator.mediaDevices?.getUserMedia;
  const timeout = useRef<number | undefined>(undefined);
  const browser = window as Window & {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  const RecognitionApi = browser.SpeechRecognition || browser.webkitSpeechRecognition;
  const browserSpeech = !!window.speechSynthesis && !!window.SpeechSynthesisUtterance;
  const canUseLocal = services.avatar && window.isSecureContext && !!window.RTCPeerConnection;
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<LocalTutor | null>(null);
  const localEnabled = useRef(false);
  const [local, setLocal] = useState(false);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const turn = useRef(0);
  const activeLocal = useRef(false);
  const [hasKokoro, setHasKokoro] = useState(false);
  const [preferKokoro, setPreferKokoro] = useState(!browserSpeech);
  const [installedVoices, setInstalledVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoice, setSelectedVoice] = useState('browser');
  useEffect(() => {
    if (!browserSpeech) return;
    const synth = window.speechSynthesis;
    const refresh = () => {
      const available = synth.getVoices().filter(v => v.localService && /^en\b/i.test(v.lang));
      setInstalledVoices(available);
      setSelectedVoice(old => available.some(v => v.voiceURI === old) ? old : 'browser');
    };
    refresh();
    synth.addEventListener('voiceschanged', refresh);
    return () => synth.removeEventListener('voiceschanged', refresh);
  }, [browserSpeech]);
  const kokoro = hasKokoro && preferKokoro;
  const audio = useRef<AudioContext | null>(null);
  const lessonAudio = useRef<AudioContext | null>(null);
  const releaseLesson = useCallback(()=>{
    const context = lessonAudio.current;
    lessonAudio.current=null;
    if(context && context.state!=='closed') void context.close().catch(()=>{});
  },[]);
  function prepareLesson() {
    if(!window.AudioContext || lessonAudio.current) return;
    try {
      // Unlock playback during the tap, before awaiting transcription and AI.
      const context = lessonAudio.current = new AudioContext();
      void context.resume().catch(releaseLesson);
    } catch { releaseLesson(); }
  }
  const synthesis = useRef<AbortController | null>(null);
  const supported = browserSpeech || local || kokoro || canGnani;

  useEffect(() => {
    if (!window.isSecureContext) return;
    const controller = new AbortController();
    fetch('/api/tutor/capabilities',{signal:controller.signal}).then(async res=>{
      if(res.ok) setServices(await res.json());
    }).catch(()=>{});
    fetch('/api/tutor/voice', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ check: true }), signal: controller.signal,
    }).then(response => {
      if (!controller.signal.aborted) setHasKokoro(response.status === 204);
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  const disconnect = useCallback(() => {
    session.current?.close();
    session.current = null;
    setConnected(false);
    setConnecting(false);
    activeLocal.current = false;
  }, []);

  const stop = useCallback(() => {
    turn.current++;
    recorder.current?.abort();
    recorder.current = null;
    setTranscribing(false);
    synthesis.current?.abort();
    synthesis.current = null;
    if (audio.current) void audio.current.close().catch(() => {});
    audio.current = null;
    if (activeLocal.current) disconnect();
    window.clearTimeout(timeout.current);
    if (speech.current) {
      speech.current = null;
      try { window.speechSynthesis.cancel(); } catch { /* engine disconnected */ }
    }
    const active = mic.current;
    mic.current = null;
    try { active?.abort(); } catch { /* already ended */ }
    setPlaying(null);
    setSpeaking(false);
    setListening(false);
    setNotice('');
  }, [disconnect]);

  useEffect(() => {
    const release = () => {
      stop();
      releaseLesson();
      disconnect();
      localEnabled.current = false;
      setLocal(false);
    };
    window.addEventListener('pagehide', release);
    return () => {
      window.removeEventListener('pagehide', release);
      release();
    };
  }, [scope, stop, disconnect, releaseLesson]);

  function fallback() {
    stop();
    disconnect();
    localEnabled.current = false;
    setLocal(false);
    setNotice(browserSpeech
      ? 'Local video unavailable. Replay with browser speech or read above.'
      : 'Local video unavailable. Read the answer above.');
  }

  async function connect() {
    if (!video.current) throw new Error('Video unavailable');
    setConnecting(true);
    const client: LocalTutor = new LocalTutor(video.current, () => {
      if (session.current === client) fallback();
    },services.iceServers);
    session.current = client;
    await client.connect();
    if (session.current === client) {
      setConnecting(false);
      setConnected(true);
    }
    return client;
  }

  async function toggleLocal() {
    stop();
    disconnect();
    localEnabled.current = !localEnabled.current;
    setLocal(localEnabled.current);
    if (!localEnabled.current) return;
    const current = turn.current;
    activeLocal.current = true;
    try {
      await connect();
      if (current === turn.current) activeLocal.current = false;
    } catch {
      if (current === turn.current) fallback();
    }
  }

  async function playGnani(id: string, text: string, conversation = false) {
    stop();
    const current = turn.current;
    const controller = new AbortController();
    synthesis.current = controller;
    const script = spokenChunks(text).join(' ');
    const excerpt = script.length > 1200 ? script.slice(0, 1197).replace(/\s+\S*$/, '') + '…' : script;
    if (!excerpt) return;
    setPlaying(id);
    let message = 'Gnani unavailable. Use Play latest reply for free speech.';
    try {
      const useVideo = localEnabled.current;
      activeLocal.current = useVideo;
      const client = useVideo ? session.current ?? await connect() : null;
      if (current !== turn.current) return;
      const context = client ? null : lessonAudio.current ?? new AudioContext();
      audio.current = context === lessonAudio.current ? null : context;
      if (context && context.state !== 'running') {
        await Promise.race([context.resume(),new Promise(resolve=>setTimeout(resolve,1200))]);
        if (String(context.state)!=='running') throw new Error('Playback blocked');
      }
      controller.signal.throwIfAborted();
      const response = await fetch('/api/tutor/gnani', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: excerpt }), signal: controller.signal,
      });
      if (response.status === 503) message = 'Gnani needs a server key. Free playback is available.';
      if (response.status === 429) message = 'Gnani usage limit reached. Use free playback.';
      if (!response.ok) {
        try {
          const errData = await response.json() as { error?: string };
          if (errData?.error) message = errData.error;
        } catch {
          if (response.status === 403) message = 'Session expired. Refresh and sign in again to play Gnani audio.';
          else if (response.status === 409) message = 'Audio is already generating. Wait a second and tap Replay.';
        }
        throw new Error(message);
      }
      const bytes = await response.arrayBuffer();
      controller.signal.throwIfAborted();
      if (client) {
        await client.speak([], () => setSpeaking(true), bytes);
      } else if (context) {
        const source = context.createBufferSource();
        source.buffer = await context.decodeAudioData(bytes);
        controller.signal.throwIfAborted();
        source.connect(context.destination);
        setSpeaking(true);
        await new Promise<void>(resolve => {
          source.onended = () => resolve();
          controller.signal.addEventListener('abort', () => {
            source.onended=null;
            try { source.stop(); } catch {}
            resolve();
          }, { once: true });
          source.start();
        });
      }
      if (current === turn.current) {
        activeLocal.current = false;
        stop();
        if (script !== excerpt) setNotice('Gnani preview finished. Free playback reads the full answer.');
      }
    } catch {
      if (current !== turn.current) return;
      stop();
      if (conversation && browserSpeech) {
        void play(id, text);
        return;
      }
      setNotice(message);
    }
  }

  async function play(id: string, text: string) {
    stop();
    const chunks = spokenChunks(text);
    function failed() {
      stop();
      setNotice('Audio unavailable. Read the answer above or try Replay.');
    }
    if (!chunks.length) return failed();
    setPlaying(id);
    if (localEnabled.current) {
      const current = turn.current;
      activeLocal.current = true;
      try {
        const client = session.current ?? await connect();
        if (current !== turn.current) return;
        await client.speak(chunks, () => {
          if (current === turn.current) setSpeaking(true);
        });
        if (current === turn.current) {
          activeLocal.current = false;
          setPlaying(null);
          setSpeaking(false);
        }
      } catch {
        if (current === turn.current) fallback();
      }
      return;
    }
    let firstBrowserChunk = 0;
    if (kokoro) {
      const current = turn.current;
      const controller = new AbortController();
      synthesis.current = controller;
      const queue: Promise<void>[] = [];
      try {
        const context = new AudioContext();
        audio.current = context;
        if (context.state !== 'running') {
          void context.resume().catch(() => {});
          await new Promise(resolve => window.setTimeout(resolve, 250));
          if (context.state as string !== 'running') throw new Error('Playback blocked');
        }
        let end = 0;
        for (const [index, chunk] of chunks.entries()) {
          // Prepare one phrase ahead, keeping long textbook answers bounded.
          if (queue.length === 2) await queue.shift();
          controller.signal.throwIfAborted();
          const request = new AbortController();
          const cancel = () => request.abort();
          controller.signal.addEventListener('abort', cancel, { once: true });
          const remaining = Math.max(0, end - context.currentTime);
          const limit = window.setTimeout(cancel, browserSpeech ? 2500 + remaining * 1000 : 15000);
          let buffer: AudioBuffer;
          try {
            const response = await fetch('/api/tutor/voice', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text: chunk }), signal: request.signal,
            });
            if (!response.ok) throw new Error('Kokoro unavailable');
            buffer = await context.decodeAudioData(await response.arrayBuffer());
          } finally {
            window.clearTimeout(limit);
            controller.signal.removeEventListener('abort', cancel);
          }
          controller.signal.throwIfAborted();
          const source = context.createBufferSource();
          source.buffer = buffer;
          source.connect(context.destination);
          const start = Math.max(end, context.currentTime);
          end = start + buffer.duration + 0.12;
          source.start(start);
          queue.push(new Promise<void>(resolve => {
            const cancel = () => resolve();
            controller.signal.addEventListener('abort', cancel, { once: true });
            source.onended = () => {
              controller.signal.removeEventListener('abort', cancel);
              firstBrowserChunk = Math.max(firstBrowserChunk, index + 1);
              resolve();
            };
          }));
          setSpeaking(true);
        }
        await Promise.all(queue);
        if (current === turn.current) stop();
        return;
      } catch {
        // Finish any phrase already playing before switching voices.
        await Promise.all(queue);
        if (current !== turn.current) return;
        controller.abort();
        synthesis.current = null;
        if (audio.current) void audio.current.close().catch(() => {});
        audio.current = null;
        setSpeaking(false);
        if (browserSpeech) {
          setPreferKokoro(false);
          setNotice('Kokoro was slow or unavailable. Switched to browser speech.');
        }
      }
    }
    if (!browserSpeech) return failed();
    function next(index: number) {
      try {
        const synth = window.speechSynthesis;
        const utterance = new SpeechSynthesisUtterance(chunks[index]);
        const voices = synth.getVoices().filter(v => /^en\b/i.test(v.lang));
        const voice = voices.find(v => v.localService && v.voiceURI === selectedVoice)
          || voices.find(v => v.localService && /^en-IN$/i.test(v.lang))
          || voices.find(v => v.localService && v.default)
          || voices.find(v => v.localService)
          || voices.find(v => /natural|neural|enhanced|premium/i.test(v.name))
          || voices.find(v => v.default) || voices[0];
        if (voice) utterance.voice = voice;
        utterance.lang = voice?.lang || 'en-US';
        utterance.rate = 0.98;
        speech.current = utterance;
        utterance.onstart = utterance.onboundary = () => {
          if (speech.current === utterance) setSpeaking(true);
        };
        utterance.onerror = () => { if (speech.current === utterance) failed(); };
        utterance.onend = () => {
          if (speech.current !== utterance) return;
          window.clearTimeout(timeout.current);
          speech.current = null;
          setSpeaking(false);
          if (index + 1 < chunks.length) next(index + 1);
          else setPlaying(null);
        };
        timeout.current = window.setTimeout(failed, 30000);
        synth.speak(utterance);
      } catch { failed(); }
    }
    next(firstBrowserChunk);
  }

  function toggleMic(submit?: (words: string) => void, onFailure?: () => void) {
    const wasListening = !!mic.current || !!recorder.current;
    stop();
    if (wasListening) return;
    if (canRecord) {
      const controller = new AbortController();
      recorder.current = controller;
      setListening(true);
      void lessonMic(controller.signal, () => setTranscribing(true),lessonAudio.current).then(words => {
        if (controller.signal.aborted) return;
        stop();
        if (submit) submit(words);
        else {
          setQuestion(previous => [previous.trim(), words].filter(Boolean).join(' '));
          setNotice('Review your question, then press Send.');
        }
      }).catch(error => {
        if (controller.signal.aborted) return;
        stop();
        onFailure?.();
        const reasons: Record<string, string> = {
          NotAllowedError: 'Microphone access was blocked. Allow microphone access for this site in your browser.',
          NotFoundError: 'No microphone was found. Connect a microphone and try again.',
          NotReadableError: 'The microphone is busy or unavailable. Check your Windows input device.',
          NotSupportedError: 'This browser cannot record audio here. Open this page in Edge or Chrome.',
        };
        setNotice(reasons[error?.name] || error?.message || 'Recording failed. Try again or type below.');
      });
      return;
    }
    if (!RecognitionApi) return;
    function failed(reason = 'no-speech') {
      stop();
      onFailure?.();
      setNotice(reason === 'no-speech' ? 'No speech detected. Try again closer to the microphone.'
        : reason === 'not-allowed' ? 'Microphone blocked. Allow access for this site.'
        : 'Browser dictation unavailable. Check your microphone permissions or type below.');
    }
    try {
      const recognition = new RecognitionApi();
      mic.current = recognition;
      recognition.lang = submit ? 'en-IN' : 'en-US';
      recognition.onresult = event => {
        if (mic.current !== recognition) return;
        const words = event.results[0]?.[0]?.transcript.trim();
        if (!words) return failed();
        stop();
        if (submit) {
          submit(words);
          return;
        }
        setQuestion(previous => [previous.trim(), words].filter(Boolean).join(' '));
        setNotice('Review your question, then press Send.');
      };
      recognition.onerror = event => {
        if (mic.current === recognition) failed(event.error);
      };
      recognition.onend = () => {
        if (mic.current === recognition) failed();
      };
      setListening(true);
      recognition.start();
    } catch { failed('unavailable'); }
  }

  return { playing, speaking, listening, notice, play, playGnani, stop, toggleMic, supported,
    canGnani,prepareLesson,releaseLesson,
    canRecord, canDictate: canRecord || !!RecognitionApi, transcribing, video, local, connecting, connected, canUseLocal, toggleLocal, kokoro,
    canChooseVoice: browserSpeech && (hasKokoro || installedVoices.length > 0),
    hasKokoro, installedVoices, selectedVoice,
    chooseVoice(value: string) {
      stop();
      setPreferKokoro(value === 'kokoro');
      if (value !== 'kokoro') setSelectedVoice(value);
    } };
}
