// SPDX-License-Identifier: GPL-3.0-only
// Exercise the generated score and rendered audio without private listener data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DJComposer, DJRenderer, djMakeBank, validateJazzPersonality } from '../jazz-core.mjs';
import { DJ_GENRES } from '../jazz-genres.mjs';

const soloOff = { sax: false, singer: false, pianoSolos: false, bassSolos: false, drumFills: false };
const balanced = { density: 50, repetition: 50, harmony: 50, syncopation: 50 };
const score = (personality, count = 32, config = {}) => {
  const composer = new DJComposer({ ...soloOff, seed: 717, ...config, personality: { ...balanced, ...personality } });
  return Array.from({ length: count }, () => composer.nextBar());
};
const notes = (bars, role) => bars.flatMap(bar => bar.events.filter(event => event.role === role));
let bank;
const getBank = () => bank ??= djMakeBank(8000);

test('personality validates finite bounded controls, supplies missing defaults and copies input', () => {
  assert.equal(validateJazzPersonality(), null);
  assert.equal(validateJazzPersonality(null), null);
  const input = { density: 25.5, repetition: 100, privateLabel: 'not a composition field' };
  const valid = validateJazzPersonality(input);
  assert.deepEqual(valid, { ...balanced, density: 25.5, repetition: 100 });
  input.density = 99;
  assert.equal(valid.density, 25.5);
  for (const malformed of [false, 50, '50', [], new Date(), { density: -1 }, { density: 101 },
    { repetition: NaN }, { harmony: Infinity }, { syncopation: '25' }, { density: undefined }]) {
    assert.throws(() => validateJazzPersonality(malformed), /Invalid jazz personality/);
    assert.throws(() => new DJComposer({ personality: malformed }), /Invalid jazz personality/);
  }
});

test('null personality retains the exact original score and metadata in every genre', () => {
  for (const style of Object.keys(DJ_GENRES)) {
    const plain = new DJComposer({ seed: 717, style, sax: true, singer: true });
    const disabled = new DJComposer({ seed: 717, style, sax: true, singer: true, personality: null });
    assert.equal(Object.hasOwn(plain.config, 'personality'), false);
    for (let index = 0; index < 32; index++) {
      const original = plain.nextBar(), actual = disabled.nextBar();
      assert.deepEqual(actual, original);
      assert.equal(Object.hasOwn(actual.info, 'personality'), false);
    }
  }
});

test('density creates audible space or activity while keeping bass, harmony and meter', () => {
  const sparse = score({ density: 0 }), full = score({ density: 100 });
  for (const role of ['melody', 'piano', 'drums']) {
    assert(notes(sparse, role).length < notes(full, role).length, role + ' gains activity');
  }
  for (let index = 0; index < sparse.length; index++) {
    assert.equal(sparse[index].duration, full[index].duration);
    assert.deepEqual(sparse[index].info.chords, full[index].info.chords);
    for (const bar of [sparse[index], full[index]]) {
      assert(bar.events.some(event => event.role === 'bass' && event.beat === 0));
      assert(bar.events.some(event => event.role === 'melody'));
      assert(bar.events.some(event => event.role === 'drums'));
    }
  }
});

test('syncopation moves melody and accompaniment attacks onto or between beats', () => {
  const straight = score({ syncopation: 0 }), offbeat = score({ syncopation: 100 });
  for (const role of ['melody', 'piano']) {
    assert(notes(straight, role).every(event => Number.isInteger(event.beat)));
    assert(notes(offbeat, role).every(event => !Number.isInteger(event.beat)));
  }
  assert(notes(offbeat, 'bass').some(event => event.beat === 0));
});

test('harmony changes played color tones without replacing the underlying progression', () => {
  const simple = score({ harmony: 0 }), colorful = score({ harmony: 100 });
  assert.deepEqual(simple.map(bar => bar.info.chords), colorful.map(bar => bar.info.chords));
  assert.notDeepEqual(notes(simple, 'piano').map(event => event.note), notes(colorful, 'piano').map(event => event.note));
  assert.notDeepEqual(notes(simple, 'melody').map(event => event.note), notes(colorful, 'melody').map(event => event.note));
  const shells = { maj9: [4, 7, 11], '7': [4, 7, 10], m9: [3, 7, 10], '13': [4, 7, 10], '6/9': [4, 7, 9] };
  let extensions = 0;
  for (const [collection, plain] of [[simple, true], [colorful, false]]) for (const bar of collection) {
    for (const event of bar.events.filter(event => event.role === 'piano')) {
      const chord = bar.info.chords.findLast(chord => chord.beat <= event.beat);
      const isShell = shells[chord.quality].some(tone => (chord.root + tone - event.note) % 12 === 0);
      if (plain) assert(isShell);
      else if (!isShell) extensions++;
    }
  }
  assert(extensions > 0, 'richer settings introduce ninths or thirteenths');
});

test('strong repetition brings back the original hook across choruses with answers and cadences', () => {
  const familiar = new DJComposer({ ...soloOff, seed: 717, phraseBars: 8, personality: { ...balanced, repetition: 100 } });
  const exploring = new DJComposer({ ...soloOff, seed: 717, phraseBars: 8, personality: { ...balanced, repetition: 0 } });
  const motifs = new Set(), calls = [], answers = [], cadences = [];
  let original;
  for (let index = 0; index < 64; index++) {
    const bar = familiar.nextBar(); exploring.nextBar();
    if (bar.info.phraseRole === 'call') {
      original ??= { motif: [...familiar.motif], rhythm: [...familiar.phrase.rhythm], anchor: familiar.phrase.anchor };
      assert.deepEqual(familiar.motif, original.motif);
      assert.deepEqual(familiar.phrase.rhythm, original.rhythm);
      assert.equal(familiar.phrase.anchor, original.anchor);
      motifs.add(JSON.stringify(exploring.motif));
    }
    const lead = bar.events.filter(event => event.role === 'melody');
    if (bar.info.bar === 1) calls.push(lead.map(event => [event.note, event.beat]));
    if (bar.info.phraseRole === 'answer') answers.push(lead.map(event => [event.note, event.beat]));
    if (bar.info.phraseRole === 'cadence') cadences.push(lead);
  }
  assert(motifs.size > 1, 'low repetition develops different contours');
  assert(calls.length >= 8);
  assert.deepEqual(calls.at(-1), calls[0], 'the original played hook returns after several choruses');
  assert(answers.some(answer => JSON.stringify(answer) !== JSON.stringify(calls[0])));
  assert(cadences.every(lead => lead.length <= 2 && lead.every(event => event.beat <= 1.5)));
});

test('composition updates are copied and invalid preferences cannot replace a pending update', () => {
  const composer = new DJComposer({ seed: 717 });
  const change = { density: 18, repetition: 91 };
  composer.configure({ personality: change });
  const pending = composer.pending;
  change.density = 100;
  assert.throws(() => composer.configure({ personality: { harmony: -1 } }), /Invalid jazz personality/);
  assert.equal(composer.pending, pending);
  assert.equal(composer.config.personality, undefined);
  composer.nextBar();
  assert.deepEqual(composer.config.personality, { ...balanced, density: 18, repetition: 91 });
  composer.configure({ personality: null }); composer.nextBar();
  assert.equal(composer.config.personality, null);
});

test('renderer carries validated personality through bar and phrase scenes and preserves mutes', () => {
  const renderer = new DJRenderer(8000, getBank(), { ...soloOff, seed: 717, tempo: 180 });
  const render = count => { const left = new Float32Array(count), right = new Float32Array(count); renderer.render(left, right); return left; };
  const nextBar = () => render(Math.ceil(renderer.nextBar - renderer.frame) + 1);
  renderer.configure({ levels: { piano: 0, bass: 0, drums: 0 } }); render(1);
  renderer.configure({ composition: { personality: { density: 20 } } });
  assert.equal(renderer.composer.config.personality, undefined);
  nextBar();
  assert.equal(renderer.composer.config.personality.density, 20);
  const personality = { ...balanced, repetition: 100, syncopation: 70 };
  const scene = { id: 'personality-scene', composition: { style: 'swing', tempo: 180, swing: .64, personality },
    levels: { piano: 0, bass: 0, drums: 0 } };
  renderer.configure({ scene });
  const queued = renderer.pendingScene;
  renderer.configure({ scene: { ...scene, id: 'invalid-scene', composition: { ...scene.composition, personality: { density: 500 } } } });
  assert.equal(renderer.pendingScene, queued);
  personality.repetition = 0;
  for (let index = 0; index < 4 && renderer.pendingScene; index++) nextBar();
  assert.equal(renderer.pendingScene, null);
  assert.equal(renderer.composer.config.personality.repetition, 100);
  assert.equal(renderer.composer.config.personality.syncopation, 70);
  assert.equal(Object.hasOwn(renderer.info, 'personality'), false);
  assert.deepEqual(renderer.targets, { piano: 0, bass: 0, drums: 0 });
  assert(render(8000).every(sample => Math.abs(sample) < 1e-7));
});

test('personality remains deterministic and bounded across every genre, extreme controls and meters', () => {
  for (const style of Object.keys(DJ_GENRES)) for (const beatsPerBar of [2, 3, 4, 5, 6, 7]) for (const extreme of [0, 100]) {
    const personality = Object.fromEntries(Object.keys(balanced).map(key => [key, extreme]));
    const config = { style, beatsPerBar, tempo: extreme ? 180 : 55, seed: 717, singer: true, sax: true, bassSolos: true, personality };
    const a = new DJComposer(config), b = new DJComposer(config);
    for (let index = 0; index < 32; index++) {
      const bar = a.nextBar(); assert.deepEqual(bar, b.nextBar());
      assert(bar.events.length < 100);
      for (const event of bar.events) {
        assert(Number.isFinite(event.time) && event.time >= 0 && event.time < bar.duration);
        assert(Number.isFinite(event.duration) && event.duration >= 0);
        assert(event.beat >= 0 && event.beat < beatsPerBar);
        assert(Number.isFinite(event.velocity) && event.velocity > 0 && event.velocity <= 1);
        assert(Number.isFinite(event.note) && event.note >= 0 && event.note <= 127);
      }
    }
  }
});

test('dense colored rendering stays finite within the existing voice and sample limits', () => {
  const renderer = new DJRenderer(8000, getBank(), { seed: 717, style: 'funk', beatsPerBar: 7, tempo: 180,
    personality: { density: 100, repetition: 100, harmony: 100, syncopation: 100 } });
  for (let index = 0; index < 24; index++) {
    const left = new Float32Array(2048), right = new Float32Array(2048); renderer.render(left, right);
    assert(left.every(sample => Number.isFinite(sample) && Math.abs(sample) <= .800001));
    assert(right.every(sample => Number.isFinite(sample) && Math.abs(sample) <= .800001));
  }
  assert(renderer.maxVoices > 0 && renderer.maxVoices <= 72);
});
