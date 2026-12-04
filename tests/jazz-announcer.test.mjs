// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { createJazzAnnouncer } from '../jazz-announcer.mjs';

test('Android voices and the band share one active output across announcements', async t => {
  const wave = new ArrayBuffer(44), decoded = { duration: 1 };
  const holds = [];
  let startedWithBandHeld = false;
  const voice = {
    connect(node) { return node; },
    disconnect() {},
    stop() {},
    start() { startedWithBandHeld = holds.at(-1) === true; }
  };
  const band = {
    state: 'running',
    async suspend() { this.state = 'suspended'; },
    async decodeAudioData(data) {
      assert.equal(data, wave);
      return decoded;
    },
    createBufferSource() { return voice; },
    createGain() { return { gain: {}, connect() {}, disconnect() {} }; }
  };
  globalThis.window = {
    doodleJazzAndroid: { synthesize: async () => wave },
    AudioContext: class { constructor() { assert.fail('Playing the voice should reuse the band output'); } }
  };
  const announcer = createJazzAnnouncer({
    getContext: () => band,
    volume: () => 0.5,
    onStatus() {},
    setBandHold(ctx, holding) {
      assert.equal(ctx, band);
      holds.push(holding);
    },
    onResumeFailure() { assert.fail('The band should resume after the announcement'); }
  });
  t.after(() => {
    announcer.cancel(false);
    delete globalThis.window;
  });

  assert.equal(announcer.say('Here comes the next set.'), true);
  await flush();
  assert.equal(voice.buffer, decoded);
  assert.equal(startedWithBandHeld, true);
  assert.equal(band.state, 'running');
  assert.equal(announcer.holds(band), true);

  voice.onended();
  await flush();
  assert.deepEqual(holds, [true, false]);
  assert.equal(band.state, 'running');
  assert.equal(announcer.speaking(), false);
});
