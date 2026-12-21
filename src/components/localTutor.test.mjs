// node --experimental-transform-types --test src/components/localTutor.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalTutor } from './localTutor.ts';

// Simulate a phrase entirely between status samples. No media or network access.
async function withSilentPolls(seconds, check) {
  const original = { fetch, window: globalThis.window };
  let pollsAfterPhrase = 0;
  let queued = false;
  const video = { async play() {} };
  globalThis.window = globalThis;
  globalThis.RTCPeerConnection = class {
    iceGatheringState = 'complete';
    connectionState = 'connected';
    addTransceiver() {}
    async createOffer() { return { sdp: 'offer' }; }
    async setLocalDescription(description) { this.localDescription = description; }
    async setRemoteDescription() {
      for (const kind of ['audio', 'video']) this.ontrack({ track: { kind } });
    }
    close() {}
  };
  globalThis.MediaStream = class {
    tracks = [];
    addTrack(track) { this.tracks.push(track); }
    getTracks() { return this.tracks; }
  };
  globalThis.fetch = async url => {
    if (url.endsWith('/phrase')) queued = true;
    if (url.endsWith('/status') && queued) pollsAfterPhrase++;
    return { ok: true, json: async () => ({ token: 'test', sdp: 'answer', seconds, speaking: false }) };
  };

  const tutor = new LocalTutor(video, () => assert.fail('Unexpected connection failure'));
  try {
    await tutor.connect();
    await check(tutor, video);
    assert.ok(pollsAfterPhrase > 0);
  } finally {
    tutor.close();
    Object.assign(globalThis, original);
    delete globalThis.RTCPeerConnection;
    delete globalThis.MediaStream;
  }
}

test('80 ms speech can finish between 150 ms status polls without a false failure', () =>
  withSilentPolls(0.08, async (tutor, video) => {
    let starts = 0;
    await tutor.speak(['Hi'], () => {
      assert.equal(video.muted, false);
      starts++;
    });
    assert.equal(starts, 1);
    assert.equal(video.muted, true);
  }));

test('a longer silent reply still reports missing speech', () =>
  withSilentPolls(0.6, async tutor => {
    await assert.rejects(tutor.speak(['Hello there'], () => assert.fail()), /No speech detected/);
  }));

