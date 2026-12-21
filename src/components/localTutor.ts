const endpoint = '/api/tutor/avatar';
const speechPollMs = 150;
const wait = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));
let closing: Promise<unknown> = Promise.resolve();

async function post(action: string, body: object, signal?: AbortSignal) {
  const res = await fetch(endpoint + '/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Campus-Tutor': '1' },
    credentials: 'same-origin',
    redirect: 'error',
    body: JSON.stringify(body),
    signal,
    keepalive: action === 'close',
  });
  if (!res.ok) throw new Error('Local tutor unavailable');
  return res.json();
}

export class LocalTutor {
  private readonly peer: RTCPeerConnection;
  private readonly stream = new MediaStream();
  private readonly controller = new AbortController();
  private token?: string;
  private heartbeat?: number;
  private lastStatus = 0;
  private transmitting = false;
  private voiced = false;
  private lastVoice = 0;
  private queuedUntil = 0;
  private onSpeech?: () => void;

  constructor(private video: HTMLVideoElement, private onFailure: () => void, iceServers: RTCIceServer[] = []) {
    this.peer = new RTCPeerConnection({ iceServers });
  }

  private async request(action: string, data = {}, timeout = 15000) {
    const timer = window.setTimeout(() => this.fail(), timeout);
    try {
      const result = await post(action, { ...data, token: this.token }, this.controller.signal);
      this.controller.signal.throwIfAborted();
      return result;
    } finally {
      window.clearTimeout(timer);
    }
  }

  private fail() {
    if (this.controller.signal.aborted) return;
    this.close();
    this.onFailure();
  }

  async connect() {
    const pc = this.peer;
    await Promise.race([closing, wait(2000)]);
    this.controller.signal.throwIfAborted();
    pc.addTransceiver('audio', { direction: 'recvonly' });
    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.ontrack = ({ track }) => {
      this.stream.addTrack(track);
      track.onended = () => this.fail();
    };
    pc.onconnectionstatechange = () => {
      if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) this.fail();
    };
    const timeout = window.setTimeout(() => this.fail(), 25000);
    try {
      await pc.setLocalDescription(await pc.createOffer());
      while (pc.iceGatheringState !== 'complete') {
        this.controller.signal.throwIfAborted();
        await wait(50);
      }
      const answer = await this.request('offer', { sdp: pc.localDescription?.sdp });
      this.token = answer.token;
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
      while (pc.connectionState !== 'connected' || this.stream.getTracks().length < 2) {
        this.controller.signal.throwIfAborted();
        await wait(50);
      }
      this.controller.signal.throwIfAborted();
      this.video.srcObject = this.stream;
      this.video.muted = true;
      await this.video.play();
      this.poll();
    } finally {
      window.clearTimeout(timeout);
    }
  }

  private async poll() {
    this.heartbeat = undefined;
    try {
      const { speaking } = await this.request('status', {}, 5000);
      this.lastStatus = performance.now();
      if (speaking && this.transmitting) this.markSpeech(this.lastStatus);
      this.heartbeat = window.setTimeout(() => this.poll(), this.transmitting ? speechPollMs : 3000);
    } catch { this.fail(); }
  }

  private markSpeech(until: number) {
    this.lastVoice = Math.max(this.lastVoice, until);
    if (this.voiced) return;
    this.voiced = true;
    this.onSpeech?.();
  }

  async speak(chunks: string[], onSpeech: () => void, wav?: ArrayBuffer) {
    this.controller.signal.throwIfAborted();
    this.transmitting = true;
    this.voiced = false;
    this.lastVoice = 0;
    this.queuedUntil = 0;
    this.onSpeech = onSpeech;
    if (this.heartbeat !== undefined) {
      window.clearTimeout(this.heartbeat);
      void this.poll();
    }
    this.video.muted = false;
    await this.video.play();
    let durationMs = 0;
    for (const text of wav ? [''] : chunks) {
      const { seconds } = wav ? await this.sendAudio(wav) : await this.request('phrase', { text }, 65000);
      if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 45) throw new Error('Invalid audio');
      durationMs += seconds * 1000;
      this.queuedUntil = Math.max(performance.now(), this.queuedUntil) + seconds * 1000;
    }
    // A whole reply can fit between two polls. Only in that case use the
    // server's accepted duration and let the receiver drain past the expected end.
    if (durationMs > 0 && durationMs <= speechPollMs) this.markSpeech(this.queuedUntil);
    // Never start another audio source while the WebRTC receiver is draining.
    while (true) {
      this.controller.signal.throwIfAborted();
      const now = performance.now();
      if (now > this.queuedUntil + 15000) throw new Error('Playback timed out');
      if (this.lastStatus >= this.queuedUntil && now - this.lastVoice > 550) break;
      await wait(100);
    }
    if (!this.voiced) throw new Error('No speech detected');
    this.transmitting = false;
    this.video.muted = true;
    this.onSpeech = undefined;
  }

  private async sendAudio(wav: ArrayBuffer) {
    const res = await fetch(endpoint + '/audio', {
      method: 'POST', body: wav, signal: this.controller.signal, redirect: 'error',
      headers: { 'Content-Type': 'audio/wav', 'X-Campus-Tutor': '1', 'X-Tutor-Session': this.token! },
    });
    if (!res.ok) throw new Error('Could not play voice through avatar');
    return res.json();
  }

  close() {
    this.controller.abort();
    window.clearTimeout(this.heartbeat);
    if (this.video.srcObject === this.stream) {
      this.video.muted = true;
      this.video.srcObject = null;
    }
    this.peer.onconnectionstatechange = null;
    this.peer.close();
    if (this.token) {
      closing = post('close', { token: this.token }).catch(() => {});
      this.token = undefined;
    }
  }
}

