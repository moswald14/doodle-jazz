// SPDX-License-Identifier: GPL-3.0-only
import { JAZZ_DEFAULT_SETTINGS, validateRadioSettings } from './jazz-radio-contract.mjs?v=7';

export const MOMENT_SECONDS = 20;
export const MAX_MOMENTS = 12;
export const MAX_MOMENT_BYTES = 64 * 1024 * 1024;
const DATABASE = 'doodle-jazz-moments';
const STORE = 'moments';
const FORMAT = 'doodle-jazz-moment-v1';
const MODULE = new URL('./jazz-moment-capture-worklet.mjs?v=1', import.meta.url);
const modes = new Set(['manual', 'mirror', 'complement', 'inverse', 'dream', 'discovery', 'sleepy', 'focus', 'uppy', 'balanced']);
const contexts = new WeakMap();

const safeText = (value, fallback, limit) => typeof value === 'string' && value.trim()
  ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, limit) : fallback;
const boundedNumber = (value, low, high) => Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : undefined;
const validId = id => typeof id === 'string' && /^[a-z0-9-]{1,80}$/i.test(id);

/** Retain music preferences only. In particular, never copy a raw context object. */
export function sanitizeMomentMetadata({ name, settings, profile, context } = {}) {
  const source = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
  const normalized = validateRadioSettings({ ...JAZZ_DEFAULT_SETTINGS, ...source });
  if (source.trackMutes && typeof source.trackMutes === 'object') {
    normalized.trackMutes = Object.fromEntries(['piano', 'bass', 'drums'].map(role => [role, source.trackMutes[role] === true]));
  }
  for (const field of ['hookStrength', 'melodyDensity', 'harmonicColor']) {
    if (Number.isFinite(source[field])) normalized[field] = boundedNumber(source[field], 0, 100);
  }
  if (source.personality && typeof source.personality === 'object' && !Array.isArray(source.personality)) {
    normalized.personality = {};
    for (const field of ['density', 'repetition', 'harmony', 'syncopation']) {
      if (Number.isFinite(source.personality[field])) normalized.personality[field] = boundedNumber(source.personality[field], 0, 100);
    }
  }
  const taste = {};
  if (profile && typeof profile === 'object' && !Array.isArray(profile)) {
    for (const field of ['energy', 'warmth', 'complexity', 'density', 'syncopation', 'familiarity', 'novelty',
      'repetition', 'hookStrength', 'melodyDensity', 'harmonicColor', 'rhythm', 'harmony']) {
      if (Number.isFinite(profile[field])) taste[field] = boundedNumber(profile[field], 0, 100);
    }
    if (modes.has(profile.mode)) taste.mode = profile.mode;
  }
  return {
    name: safeText(name, 'A DoodleJazz moment', 80),
    settings: normalized,
    profile: taste,
    context: modes.has(context) ? context : 'manual'
  };
}

/** Encode the captured samples themselves, rather than trying to regenerate a seed. */
export function encodeMomentWav(left, right, rate) {
  if (!(left instanceof Float32Array) || !(right instanceof Float32Array) || left.length !== right.length
    || !Number.isInteger(rate) || rate < 8000 || rate > 192000 || !left.length
    || left.length > rate * MOMENT_SECONDS + 1) throw new Error('This audio moment is invalid.');
  const dataBytes = left.length * 4;
  const buffer = new ArrayBuffer(44 + dataBytes), view = new DataView(buffer);
  const text = (at, value) => { for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, dataBytes + 36, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 2, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 4, true);
  view.setUint16(32, 4, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, dataBytes, true);
  const pcm = sample => {
    const value = Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0;
    return Math.round(value * (value < 0 ? 32768 : 32767));
  };
  for (let i = 0, at = 44; i < left.length; i++, at += 4) {
    view.setInt16(at, pcm(left[i]), true);
    view.setInt16(at + 2, pcm(right[i]), true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

/** IDs to remove in the same transaction as the new record. */
export function momentsToPrune(records, incomingBytes) {
  if (!Number.isSafeInteger(incomingBytes) || incomingBytes <= 44 || incomingBytes > MAX_MOMENT_BYTES) {
    throw new Error('This moment is too large to save.');
  }
  const ordered = records.slice().sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id));
  let count = ordered.length + 1;
  let size = ordered.reduce((total, row) => total + (Number.isSafeInteger(row.bytes) ? row.bytes : 0), incomingBytes);
  const removed = [];
  for (const row of ordered) {
    if (count <= MAX_MOMENTS && size <= MAX_MOMENT_BYTES) break;
    removed.push(row.id); count--; size -= row.bytes || 0;
  }
  return removed;
}

function databaseError(error) {
  if (error?.name === 'QuotaExceededError') return new Error('Your browser is out of room. Download or delete a saved moment and try again.');
  return error instanceof Error ? error : new Error('Your browser could not save this moment locally.');
}

function openDatabase() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('This browser cannot save moments locally.'));
  return new Promise((resolve, reject) => {
    let finished = false, request;
    const fail = error => {
      if (finished) return;
      finished = true; clearTimeout(timer); reject(databaseError(error));
    };
    const timer = setTimeout(() => fail(new Error('Local moment storage did not respond. Try again after closing other DoodleJazz tabs.')), 6000);
    try { request = indexedDB.open(DATABASE, 1); }
    catch (error) { fail(error); return; }
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onblocked = () => fail(new Error('Close your other DoodleJazz tabs and try saving this moment again.'));
    request.onerror = () => fail(request.error);
    request.onsuccess = () => {
      if (finished) { request.result.close(); return; }
      finished = true; clearTimeout(timer);
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}

async function useStore(mode, perform) {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      let result, failure;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = transaction.onerror = () => reject(databaseError(failure ?? transaction.error));
      try {
        perform(transaction.objectStore(STORE), value => { result = value; }, error => {
          failure = error; transaction.abort();
        });
      } catch (error) { failure = error; transaction.abort(); }
    });
  } finally { database.close(); }
}

function publicRecord(record) {
  const { id, createdAt, duration, sampleRate, bytes, format } = record;
  return { id, createdAt, duration, sampleRate, bytes, format, ...sanitizeMomentMetadata(record) };
}

async function saveMoment(record) {
  return useStore('readwrite', (store, done, fail) => {
    const records = [], cursor = store.openCursor();
    cursor.onsuccess = () => {
      if (cursor.result) {
        const value = cursor.result.value;
        records.push({ id: value.id, createdAt: value.createdAt, bytes: value.audio?.size || value.bytes || 0 });
        cursor.result.continue();
        return;
      }
      try {
        const removed = momentsToPrune(records, record.audio.size);
        for (const id of removed) store.delete(id);
        store.add(record);
        done({ ...publicRecord(record), removed });
      } catch (error) { fail(error); }
    };
  });
}

export function listMoments() {
  return useStore('readonly', (store, done) => {
    const records = [], request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        done(records.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
        return;
      }
      const value = cursor.value;
      try {
        if (value.format === FORMAT && value.audio instanceof Blob) records.push(publicRecord(value));
      } catch { /* A malformed old entry does not hide other recordings. */ }
      cursor.continue();
    };
  });
}

export function getMoment(id) {
  if (!validId(id)) return Promise.reject(new Error('Choose a saved moment.'));
  return useStore('readonly', (store, done, fail) => {
    const request = store.get(id);
    request.onsuccess = () => {
      const record = request.result;
      if (!record || record.format !== FORMAT || !(record.audio instanceof Blob)) {
        fail(new Error('This saved moment is no longer available.')); return;
      }
      try { done({ ...publicRecord(record), audio: record.audio }); }
      catch (error) { fail(error); }
    };
  });
}

export async function getMomentBlob(id) { return (await getMoment(id)).audio; }

export function deleteMoment(id) {
  if (!validId(id)) return Promise.reject(new Error('Choose a saved moment.'));
  return useStore('readwrite', (store, done) => { store.delete(id); done(true); });
}

export async function downloadMoment(id) {
  const record = await getMoment(id);
  const url = URL.createObjectURL(record.audio);
  try {
    const link = document.createElement('a');
    const title = record.name.normalize('NFKD').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'DoodleJazz-moment';
    link.href = url; link.download = title + '.wav';
    link.click();
  } finally { setTimeout(() => URL.revokeObjectURL(url), 30000); }
}

export function createJazzMoments({ seconds = MOMENT_SECONDS, timeoutMs = 5000 } = {}) {
  const duration = Math.max(1, Math.min(MOMENT_SECONDS, Number(seconds) || MOMENT_SECONDS));
  let context = null, source = null, tap = null, sink = null, generation = 0, nextRequest = 0, saving = false;
  let stateListener = null;
  const pending = new Map();

  function detach() {
    generation++;
    for (const item of pending.values()) {
      clearTimeout(item.timer); item.reject(new Error('Playback stopped before the moment was captured.'));
    }
    pending.clear();
    if (stateListener && context) context.removeEventListener('statechange', stateListener);
    if (source && tap) try { source.disconnect(tap); } catch {}
    if (tap) { tap.port.onmessage = null; tap.port.close(); tap.disconnect(); }
    sink?.disconnect();
    context = source = tap = sink = stateListener = null;
  }

  async function attach(ctx, sourceNode) {
    detach();
    const revision = generation;
    if (!ctx?.audioWorklet || typeof globalThis.AudioWorkletNode !== 'function' || !sourceNode?.connect) {
      throw new Error('This browser cannot capture audio moments. Your jazz can still play.');
    }
    let loading = contexts.get(ctx);
    if (!loading) {
      loading = ctx.audioWorklet.addModule(MODULE).catch(error => { contexts.delete(ctx); throw error; });
      contexts.set(ctx, loading);
    }
    await loading;
    if (revision !== generation || ctx.state === 'closed') throw new Error('Playback stopped before moment capture was ready.');
    context = ctx; source = sourceNode;
    try {
      tap = new AudioWorkletNode(ctx, 'doodle-jazz-moment-capture', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
        channelCount: 2, channelCountMode: 'explicit', processorOptions: { seconds: duration }
      });
      sink = ctx.createGain(); sink.gain.value = 0;
      tap.port.onmessage = ({ data }) => {
        if (data?.type !== 'snapshot') return;
        const item = pending.get(data.requestId);
        if (!item) return;
        pending.delete(data.requestId); clearTimeout(item.timer);
        item.resolve(data);
      };
      tap.onprocessorerror = () => detach();
      source.connect(tap); tap.connect(sink).connect(ctx.destination);
      stateListener = () => { if (ctx.state === 'closed') detach(); };
      ctx.addEventListener('statechange', stateListener);
      return true;
    } catch (error) { detach(); throw error; }
  }

  async function captureMoment(metadata = {}) {
    if (!tap || !context || context.state !== 'running') throw new Error('Play some jazz before saving a moment.');
    if (saving) throw new Error('The previous moment is still being saved.');
    const info = sanitizeMomentMetadata(metadata);
    saving = true;
    try {
      const requestId = ++nextRequest;
      const snapshot = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(requestId); reject(new Error('The audio moment could not be captured. Try again while the music is playing.'));
        }, Math.max(500, Math.min(15000, timeoutMs)));
        pending.set(requestId, { resolve, reject, timer });
        try { tap.port.postMessage({ type: 'snapshot', requestId }); }
        catch (error) { pending.delete(requestId); clearTimeout(timer); reject(error); }
      });
      const { left, right, sampleRate: rate } = snapshot;
      if (!(left instanceof Float32Array) || !(right instanceof Float32Array) || left.length < rate) {
        throw new Error('Let the band play for a second before saving a moment.');
      }
      let peak = 0;
      for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]) || 0, Math.abs(right[i]) || 0);
      if (peak < 0.00003) throw new Error('There is no audible jazz in the recent buffer. Unmute the band and try again.');
      const audio = encodeMomentWav(left, right, rate);
      const id = globalThis.crypto?.randomUUID?.() ?? 'moment-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
      return await saveMoment({ ...info, id, format: FORMAT, createdAt: new Date().toISOString(),
        duration: left.length / rate, sampleRate: rate, bytes: audio.size, audio });
    } finally { saving = false; }
  }

  return { attach, detach, captureMoment, get available() { return Boolean(tap && context?.state === 'running'); } };
}
