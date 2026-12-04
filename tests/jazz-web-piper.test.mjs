// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

test('Piper Joe renders new announcements through the actual browser worker using local assets', async () => {
  const root = new URL('../', import.meta.url);
  const origin = 'https://jazz.example';
  const vendor = '/vendor/piper-joe/v1/';
  const fetches = [], messages = [];
  function local(url) {
    const asset = new URL(url);
    assert.equal(asset.origin, origin);
    assert(asset.pathname.startsWith(vendor));
    return new URL('.' + asset.pathname, root);
  }
  const worker = createContext({
    URL, Response, DecompressionStream, TextDecoder, TextEncoder, atob, performance, crypto,
    setTimeout, clearTimeout, WorkerGlobalScope: class {},
    location: new URL('/jazz-piper-worker.js', origin),
    postMessage: data => messages.push(data),
    importScripts(...scripts) {
      for (const script of scripts) runInContext(readFileSync(local(script), 'utf8'), worker);
    },
    async fetch(url) {
      fetches.push(String(url));
      return new Response(await readFile(local(url)));
    },
    console,
  });
  worker.self = worker;
  runInContext(await readFile(new URL('./jazz-piper-worker.js', root), 'utf8'), worker);

  for (const [index, text] of [
    'You’re listening to Doodle Jazz. This is Chad with Doodle Jazz.',
    'A library in Detroit turned its rooftop into a new garden this weekend, with room for neighbors to grow food.',
  ].entries()) {
    await worker.onmessage({ data: { id: index + 1, text } });
    const { id, samples, sampleRate } = messages.at(-1);
    assert.equal(id, index + 1);
    assert.equal(sampleRate, 22050);
    assert(samples.length > sampleRate);
    assert(samples.every(sample => Number.isFinite(sample) && Math.abs(sample) <= .90001));
    assert(samples.some(sample => Math.abs(sample) >= .05));
    assert.equal(Math.abs(samples[0]), 0);
    assert.equal(Math.abs(samples.at(-1)), 0);
  }
  assert.equal(new Set(fetches).size, 5);
  assert.equal(fetches.length, 5, 'the second line reuses the loaded engine and model');
});
