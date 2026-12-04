// SPDX-License-Identifier: GPL-3.0-only
const workerURL = new URL('./jazz-piper-worker.js?v=1', import.meta.url);

export function createWebPiper() {
  if (!globalThis.isSecureContext || typeof Worker !== 'function' ||
      typeof WebAssembly !== 'object' || typeof DecompressionStream !== 'function') return null;

  let worker, pending, sequence = 0;
  function settle(job, error, audio) {
    if (pending !== job) return;
    pending = null;
    clearTimeout(job.timer);
    job.signal.removeEventListener('abort', job.abort);
    if (error) {
      worker?.terminate();
      worker = null;
      job.reject(error);
    } else job.resolve(audio);
  }

  function connect() {
    const current = new Worker(workerURL, { name: 'Doodle Jazz Piper Joe' });
    current.onmessage = ({ data }) => {
      const job = pending;
      if (worker !== current || !job || data?.id !== job.id) return;
      if (!(data.samples instanceof Float32Array) || data.sampleRate !== 22050 ||
          !data.samples.length || data.samples.length > data.sampleRate * 60) {
        settle(job, new Error('Piper Joe returned no playable speech.'));
      } else settle(job, null, data);
    };
    const failed = () => {
      if (worker !== current) return;
      if (pending) settle(pending, new Error('Piper Joe could not load.'));
      else { current.terminate(); worker = null; }
    };
    current.onerror = failed;
    current.onmessageerror = failed;
    return current;
  }

  return async function synthesize(text, signal) {
    signal.throwIfAborted();
    if (pending) throw new Error('Piper Joe is already preparing speech.');
    const firstUse = !worker;
    worker ??= connect();
    return new Promise((resolve, reject) => {
      const job = { id: ++sequence, signal, resolve, reject };
      pending = job;
      job.abort = () => settle(job, signal.reason ?? new Error('Voice preparation was canceled.'));
      job.timer = setTimeout(() => settle(job, new Error('Piper Joe timed out.')), firstUse ? 90000 : 30000);
      signal.addEventListener('abort', job.abort, { once: true });
      try { worker.postMessage({ id: job.id, text }); }
      catch (error) { settle(job, error); }
    });
  };
}
