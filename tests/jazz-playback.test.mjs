// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import test from 'node:test';
import { DJComposer, djMakeBank } from '../jazz-core.mjs';
import { createChadLines } from '../jazz-chad.mjs';

test('one soloist at a time has four bars, with two minutes between starts', () => {
  const composer = new DJComposer({ seed: 847, style: 'swing', tempo: 160, sax: true, singer: false, phraseBars: 16 });
  const featured = [];
  let active;
  while (composer.playedSeconds < 740) {
    const seconds = composer.playedSeconds;
    if (seconds > 80 && seconds < 84) composer.configure({ newSet: true, seed: 876, tempo: 120 });
    const { info, events } = composer.nextBar();
    if (info.soloStarted) {
      if (featured.length) assert(seconds - featured.at(-1).seconds >= 120);
      else assert(seconds >= 120 && seconds <= 128);
      active = { seconds, name: info.solo, bars: 0 };
      featured.push(active);
    }
    if (info.solo) {
      assert.equal(info.solo, active.name);
      active.bars++;
      assert(events.some(e => info.solo === 'sax' ? e.instrument === 'sax' :
        info.solo === 'piano' ? e.instrument === 'piano' && e.role === 'melody' : e.role === 'drums'));
    }
    assert.equal(info.bassSolos, false);
  }
  assert.deepEqual(featured.slice(0, 4).map(({ name }) => name), ['sax', 'piano', 'drums', 'sax']);
  assert(featured.every(({ bars }) => bars === 4));
});

test('learned phrases sometimes sit inside the ordinary chorus', () => {
  const chords = Array.from({ length: 8 }, (_, root) => ({ root, quality: 'm9' }));
  const like = { style: 'swing', tonic: 0, chords, weight: 100 };
  let chorusesWithLikes = 0;
  for (let seed = 1; seed <= 96; seed++) {
    const composer = new DJComposer({ seed: Math.imul(seed, 2654435761) >>> 0, style: 'swing', keyRoot: 0, phraseBars: 16, favoriteProgressions: [like] });
    const flags = Array.from({ length: 16 }, () => composer.nextBar().info.fromFavorite);
    if (flags.some(Boolean)) {
      chorusesWithLikes++;
      assert.deepEqual(flags, [...Array(8).fill(false), ...Array(8).fill(true)]);
    }
  }
  assert(chorusesWithLikes > 0 && chorusesWithLikes < 48);
  const optedOut = new DJComposer({ style: 'swing', favorLikes: false, favoriteProgressions: [like] });
  assert(Array.from({ length: 40 }, () => optedOut.nextBar().info.fromFavorite).every(value => !value));
});

globalThis.sampleRate = 48000;
let Processor, messages;
globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage: value => messages.push(value) }; } };
globalThis.registerProcessor = (_, implementation) => { Processor = implementation; };
await import('../jazz-worklet.mjs');
const JazzProcessor = Processor;
await import('../jazz-buffer-output.mjs');
const BufferedJazzOutput = Processor;

test('the arrangement sends only bounded chord progressions as it plays', () => {
  messages = [];
  const jazz = new JazzProcessor({ processorOptions: { bank: djMakeBank(), config: { seed: 77, tempo: 160 } } });
  const stereo = [[new Float32Array(3072), new Float32Array(3072)]];
  for (let i = 0; i < 500; i++) jazz.process([], stereo);
  const likes = messages.filter(message => message.like);
  assert(likes.length > 8);
  assert.equal(likes.at(-1).like.chords.length, 8);
  assert(likes.every(message => message.like.chords.length <= 8 && !('scoreNotes' in message) && !('passage' in message)));
  assert(!('ring' in jazz));
  assert.deepEqual(likes.at(-1).like.chords.at(-1), {
    root: likes.at(-1).chordRoot, quality: likes.at(-1).chordQuality
  });
});

test('the output coasts across six seconds of renderer delay and eases into silence when exhausted', () => {
  messages = [];
  const output = new BufferedJazzOutput();
  const returned = [];
  output.port.onmessage({ data: { rendererPort: { postMessage: data => returned.push(data) } } });
  for (let i = 0; i < output.capacity; i++) {
    const left = new Float32Array(4096).fill(.2), right = new Float32Array(4096).fill(.4);
    output.receive({ left, right, events: i === 0 ? [{ frame: 64, data: { beat: 1 } }] : [] });
  }
  assert.equal(messages.some(message => message.beat === 1), false);
  const left = new Float32Array(128), right = new Float32Array(128);
  output.process([], [[left, right]]);
  assert(left[0] < .001 && left.at(-1) > .04);
  assert(messages.some(message => message.beat === 1));
  for (let i = 1; i < 2250; i++) {
    output.process([], [[left, right]]);
    assert(left.at(-1) > .04 && right.at(-1) > .08);
  }
  assert.equal(output.underruns, 0);
  while (!output.buffering) output.process([], [[left, right]]);
  assert.equal(left.at(-1), 0);
  assert.equal(output.underruns, 1);
  assert.equal(returned.length, output.capacity);
});

test('the longer Android buffer holds its musical position and coasts through ten seconds of renderer delay', () => {
  messages = [];
  const output = new BufferedJazzOutput({ processorOptions: { bufferSeconds: 12, startSeconds: 4, refillSeconds: 6 } });
  output.port.onmessage({ data: { rendererPort: { postMessage() {} } } });
  const block = () => ({ left: new Float32Array(4096).fill(.2), right: new Float32Array(4096).fill(.4), events: [] });
  for (let i = 0; i < 46; i++) output.receive(block());
  assert.equal(output.buffering, true);
  output.receive(block());
  assert.equal(output.buffering, false);
  for (let i = output.count; i < output.capacity; i++) output.receive(block());

  const left = new Float32Array(128), right = new Float32Array(128);
  const queued = output.queued;
  output.port.onmessage({ data: { holdPlayback: true } });
  output.process([], [[left, right]]);
  assert.equal(output.queued, queued);
  assert.equal(output.frame, 0);
  assert.equal(left.at(-1), 0);

  output.port.onmessage({ data: { holdPlayback: false } });
  for (let i = 0; i < 3750; i++) output.process([], [[left, right]]);
  assert(left.at(-1) > .1 && right.at(-1) > .2);
  assert.equal(output.underruns, 0);
});

test('Chad gets a full range of distinct lines before repeating', () => {
  const next = createChadLines();
  const heard = Array.from({ length: 47 }, next);
  assert.equal(new Set(heard).size, heard.length);
  let previous = heard.at(-1);
  for (let i = 0; i < 200; i++) {
    const line = next();
    assert.notEqual(line, previous);
    previous = line;
  }
});

test('a late refill recovers smoothly after the output has started fading', () => {
  messages = [];
  const output = new BufferedJazzOutput();
  output.port.onmessage({ data: { rendererPort: { postMessage() {} } } });
  const block = () => ({ left: new Float32Array(4096).fill(.5), right: new Float32Array(4096).fill(.5), events: [] });
  for (let i = 0; i < 32; i++) output.receive(block());
  const left = new Float32Array(128), right = new Float32Array(128);
  while (output.queued > 256) output.process([], [[left, right]]);
  const before = left.at(-1);
  assert(before > 0 && before < .25);
  output.receive(block());
  output.process([], [[left, right]]);
  assert(left[0] > before && left[0] - before < .002, 'refill caused a step from ' + before + ' to ' + left[0]);
  assert.equal(output.underruns, 0);
});
