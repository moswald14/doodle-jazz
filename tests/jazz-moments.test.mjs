// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  encodeMomentWav, sanitizeMomentMetadata, momentsToPrune, MAX_MOMENT_BYTES,
  listMoments, createJazzMoments
} from '../jazz-moments.mjs';

let CaptureProcessor;
globalThis.sampleRate = 8000;
globalThis.AudioWorkletProcessor = class {
  constructor() { this.port = { postMessage() {} }; }
};
globalThis.registerProcessor = (_, implementation) => { CaptureProcessor = implementation; };
const { StereoMomentRing } = await import('../jazz-moment-capture-worklet.mjs');

test('captured WAVs preserve stereo order, duration and PCM bounds', async () => {
  const left = new Float32Array([-1, 1, 2, NaN]);
  const right = new Float32Array([0.5, -0.5, -2, Infinity]);
  const audio = encodeMomentWav(left, right, 48000);
  assert.equal(audio.type, 'audio/wav');
  const buffer = await audio.arrayBuffer(), bytes = new Uint8Array(buffer), view = new DataView(buffer);
  const tag = (start, count) => String.fromCharCode(...bytes.subarray(start, start + count));
  assert.equal(tag(0, 4), 'RIFF');
  assert.equal(tag(8, 4), 'WAVE');
  assert.equal(tag(36, 4), 'data');
  assert.equal(view.getUint32(4, true) + 8, audio.size);
  assert.equal(view.getUint16(22, true), 2);
  assert.equal(view.getUint32(24, true), 48000);
  assert.equal(view.getUint32(28, true), 48000 * 4);
  assert.equal(view.getUint32(40, true), 16);
  assert.deepEqual(Array.from({ length: 8 }, (_, i) => view.getInt16(44 + i * 2, true)),
    [-32768, 16384, 32767, -16384, 32767, -32768, 0, 0]);
  assert.throws(() => encodeMomentWav(left, new Float32Array(3), 48000), /invalid/);
  assert.throws(() => encodeMomentWav(new Float32Array(8000 * 21), new Float32Array(8000 * 21), 8000), /invalid/);
});

test('rolling capture keeps the most recent audio in chronological order after wrapping', () => {
  const ring = new StereoMomentRing(8000, 1);
  const first = Float32Array.from({ length: 7000 }, (_, i) => i);
  ring.push(first, first.map(value => -value));
  const second = Float32Array.from({ length: 3000 }, (_, i) => i + 7000);
  ring.push(second, second.map(value => -value));
  const result = ring.snapshot();
  assert.equal(ring.left.length, 8000);
  assert.equal(result.left.length, 8000);
  assert.equal(result.left[0], 2000);
  assert.equal(result.left.at(-1), 9999);
  assert.equal(result.right[0], -2000);
  assert.equal(result.right.at(-1), -9999);
  ring.push(new Float32Array(8000).fill(0.25));
  assert.equal(result.left[0], 2000, 'a later write must not mutate a saved snapshot');
  assert.equal(ring.snapshot().right[0], 0.25, 'mono input is duplicated safely');
});

test('partial moments contain only captured frames and the tap adds no audible output', () => {
  const capture = new CaptureProcessor({ processorOptions: { seconds: 20 } });
  const input = new Float32Array(128).fill(0.25);
  const out = [new Float32Array(128).fill(1), new Float32Array(128).fill(1)];
  capture.process([[input]], [out]);
  let message, transferred;
  capture.port.postMessage = (value, buffers) => { message = value; transferred = buffers; };
  capture.port.onmessage({ data: { type: 'snapshot', requestId: 6 } });
  assert.equal(message.requestId, 6);
  assert.equal(message.left.length, 128);
  assert.equal(message.right[10], 0.25);
  assert.equal(message.sampleRate, 8000);
  assert.equal(transferred[0], message.left.buffer);
  assert(out.every(channel => channel.every(value => value === 0)));
  assert.equal(capture.ring.left.length, 8000 * 20);
});

test('moment metadata retains musical choices but strips health, history, calendar and credentials', () => {
  const result = sanitizeMomentMetadata({
    name: 'Evening\u0000 idea',
    settings: { tempo: 80, voice: true, heartRate: 131, calendar: { title: 'Private meeting' },
      personality: { density: 20, repetition: 80, harmony: 60, syncopation: 30, heartRate: 131 },
      trackMutes: { piano: true, bass: false, drums: false, heartRate: 140 }, token: 'private' },
    profile: { energy: 25, complexity: 70, mode: 'dream', heartRate: 131, listens: ['private track'],
      calendar: { title: 'Private meeting' }, token: 'private' },
    context: { heartRate: 131, calendar: 'Private meeting' }
  });
  assert.equal(result.name, 'Evening idea');
  assert.equal(result.settings.tempo, 80);
  assert.equal(result.settings.trackMutes.piano, true);
  assert.deepEqual(result.settings.personality, { density: 20, repetition: 80, harmony: 60, syncopation: 30 });
  assert.deepEqual(result.profile, { energy: 25, complexity: 70, mode: 'dream' });
  assert.equal(result.context, 'manual');
  assert(!JSON.stringify(result).includes('private'));
  assert(!JSON.stringify(result).includes('heartRate'));
  assert(!JSON.stringify(result).includes('calendar'));
});

test('retention bounds both count and byte size, removing oldest entries first', () => {
  const entries = Array.from({ length: 12 }, (_, i) => ({ id: String(i), createdAt: String(i).padStart(2, '0'), bytes: 1000 }));
  assert.deepEqual(momentsToPrune(entries, 1000), ['0']);
  assert.deepEqual(momentsToPrune([
    { id: 'old', createdAt: '2026-01-01', bytes: MAX_MOMENT_BYTES / 2 },
    { id: 'new', createdAt: '2026-02-01', bytes: MAX_MOMENT_BYTES / 2 }
  ], 1000), ['old']);
  assert.deepEqual(momentsToPrune([], 1000), []);
  assert.throws(() => momentsToPrune([], MAX_MOMENT_BYTES + 1), /too large/);
});

test('unavailable local storage is an explicit error, never an empty successful save', async () => {
  assert.equal(globalThis.indexedDB, undefined);
  await assert.rejects(listMoments(), /cannot save moments locally/);
});

test('detaching capture rejects pending snapshots and disconnects only its own tap', async () => {
  let tap, closed = false, disconnected;
  globalThis.AudioWorkletNode = class {
    constructor() { tap = this; this.port = { postMessage() {}, close() { closed = true; } }; }
    connect(node) { return node; }
    disconnect() {}
  };
  const context = {
    state: 'running', audioWorklet: { async addModule() {} }, destination: {},
    createGain() { return { gain: {}, connect() { return this; }, disconnect() {} }; },
    addEventListener() {}, removeEventListener() {}
  };
  const source = { connect() {}, disconnect(node) { disconnected = node; } };
  const moments = createJazzMoments();
  await moments.attach(context, source);
  assert.equal(moments.available, true);
  const pending = moments.captureMoment();
  const rejected = assert.rejects(pending, /Playback stopped/);
  moments.detach();
  await rejected;
  assert.equal(moments.available, false);
  assert.equal(disconnected, tap);
  assert.equal(closed, true);
});
