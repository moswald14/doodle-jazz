// SPDX-License-Identifier: GPL-3.0-only
// Real composer/renderer output; no audio device, browser or private data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DJComposer, DJRenderer, djMakeBank } from '../jazz-core.mjs';
import { DJ_GENRES } from '../jazz-genres.mjs';

const players = ['piano', 'bass', 'drums'];
const soloOff = { sax: false, singer: false, pianoSolos: false, bassSolos: false, drumFills: false };
const player = event => event.role === 'drums' ? 'drums' : event.instrument === 'bass' ? 'bass'
  : ['piano', 'accordion'].includes(event.instrument) ? 'piano' : null;
const onset = event => JSON.stringify([event.instrument, event.role, event.note, event.beat, event.time]);
const harmony = { maj9: [0,4,7,11,14], m9: [0,3,7,10,14], '13': [0,4,7,10,14,21], '7': [0,4,7,10],
  '7♭9': [0,4,7,10,13], 'ø7': [0,3,6,10], '6/9': [0,4,7,9,14], m6: [0,3,7,9], '9': [0,4,7,10,14] };
const neutralInfo = ({ featuredPlayer, ...info }) => info;
let bank;
const getBank = () => bank ??= djMakeBank(8000);

test('neutral score stays identical across 2432 pre-change bars, including solos, genres and meters', () => {
  const hash = createHash('sha256'); let bars = 0;
  const record = composer => {
    const bar = composer.nextBar(); bar.info = neutralInfo(bar.info); hash.update(JSON.stringify(bar)); bars++;
  };
  for (const style of Object.keys(DJ_GENRES)) for (const beatsPerBar of [2,3,4,5,6,7]) for (const seed of [7,717]) {
    const composer = new DJComposer({ style, beatsPerBar, seed, tempo: 112, singer: true, sax: true, bassSolos: true });
    for (let index = 0; index < 16; index++) record(composer);
  }
  const composer = new DJComposer({ seed: 717, tempo: 112, sax: true, singer: true, bassSolos: true });
  for (let index = 0; index < 128; index++) record(composer);
  assert.equal(bars, 2432);
  assert.equal(hash.digest('hex'), '57c1764d17f2f80e54cb685bd2d192fd0b4a090a334796b79b2c85e57572a34d');
});

test('each featured player gains chord-aware activity with quieter support, at slow/fast tempos in every genre and meter', () => {
  for (const style of Object.keys(DJ_GENRES)) for (const beatsPerBar of [2,3,4,5,6,7]) for (const tempo of [55,180]) for (const featuredPlayer of players) {
    const config = { ...soloOff, style, beatsPerBar, tempo, seed: 717 };
    const normal = new DJComposer(config), featured = new DJComposer({ ...config, featuredPlayer });
    const counts = Object.fromEntries(players.map(role => [role, [0, 0]]));
    const energy = Object.fromEntries(players.map(role => [role, [0, 0]]));
    for (let index = 0; index < 12; index++) {
      const a = normal.nextBar(), b = featured.nextBar(), existing = new Set(a.events.map(onset));
      assert.equal(b.info.featuredPlayer, featuredPlayer);
      assert.deepEqual(b.info.chords, a.info.chords); assert.equal(b.duration, a.duration);
      for (const [column, bar] of [a,b].entries()) for (const event of bar.events) {
        const role = player(event); if (role) { counts[role][column]++; energy[role][column] += event.velocity; }
      }
      for (const event of b.events.filter(event => !existing.has(onset(event)))) {
        assert.equal(player(event), featuredPlayer);
        assert(event.time >= 0 && event.time + event.duration <= b.duration + 1e-8);
        assert(event.velocity > 0 && event.velocity <= .5);
        if (featuredPlayer !== 'drums') {
          const chord = b.info.chords.findLast(chord => chord.beat <= event.beat);
          assert(harmony[chord.quality].some(interval => (chord.root + interval - event.note) % 12 === 0));
          assert(event.note >= (featuredPlayer === 'bass' ? 33 : 60)); assert(event.note <= (featuredPlayer === 'bass' ? 55 : 84));
          if (featuredPlayer === 'piano' && b.info.phraseRole === 'cadence') {
            const tail = event.instrument === 'accordion' ? .07 : .23;
            assert(event.time + event.duration + tail <= (beatsPerBar - 1) * 60 / tempo);
          }
        }
      }
    }
    assert(counts[featuredPlayer][1] > counts[featuredPlayer][0], `${style}/${beatsPerBar}/${tempo}: ${featuredPlayer} adds notes`);
    for (const role of players.filter(role => role !== featuredPlayer)) {
      assert.equal(counts[role][1], counts[role][0], role + ' retains its underlying rhythm');
      assert(energy[role][1] < energy[role][0], role + ' gives the featured player dynamic space');
    }
    assert(counts[featuredPlayer][1] - counts[featuredPlayer][0] <= 12 * (featuredPlayer === 'drums' ? 4 : 2));
  }
});

test('featured activity does not add solos or compete with any scheduled soloist', () => {
  for (const featuredPlayer of players) {
    const config = { seed: 717, tempo: 180, sax: true, singer: true, pianoSolos: true, bassSolos: true, drumFills: true };
    const normal = new DJComposer(config), featured = new DJComposer({ ...config, featuredPlayer }), heard = new Set();
    for (let index = 0; index < 512; index++) {
      const a = normal.nextBar(), b = featured.nextBar();
      assert.equal(b.info.soloStarted, a.info.soloStarted); assert.equal(b.info.solo, a.info.solo);
      if (a.info.solo) { heard.add(a.info.solo); assert.deepEqual(b.events, a.events); }
    }
    assert.deepEqual([...heard].sort(), ['bass','drums','piano','sax','scat']);
  }
});

test('turning the star off resumes the original future score without resetting a key, seed or set', () => {
  for (const featuredPlayer of players) {
    const normal = new DJComposer({ seed: 717, keyRoot: 5 }), featured = new DJComposer({ seed: 717, keyRoot: 5, featuredPlayer });
    for (let index = 0; index < 12; index++) { normal.nextBar(); featured.nextBar(); }
    featured.configure({ featuredPlayer: 'none' });
    for (let index = 0; index < 20; index++) {
      const a = normal.nextBar(), b = featured.nextBar();
      assert.deepEqual(b, a); assert.equal(b.info.featuredPlayer, 'none');
    }
  }
});

test('beat-only suppresses pitched emphasis and a taken drum track retains its exact arrangement', () => {
  for (const featuredPlayer of players) {
    const config = { ...soloOff, seed: 717, beatOnly: true }, a = new DJComposer(config), b = new DJComposer({ ...config, featuredPlayer });
    let extra = 0;
    for (let index = 0; index < 12; index++) {
      const normal = a.nextBar(), featured = b.nextBar(); assert(featured.events.every(event => event.role === 'drums'));
      if (featuredPlayer === 'drums') extra += featured.events.length - normal.events.length;
      else assert.deepEqual(featured.events, normal.events);
    }
    if (featuredPlayer === 'drums') assert(extra > 0);
  }
  const normal = new DJComposer({ seed: 717 }), featured = new DJComposer({ seed: 717, featuredPlayer: 'drums' });
  for (let index = 0; index < 16; index++) assert.deepEqual(featured.nextBar({ drumTrackTaken: true }).events, normal.nextBar({ drumTrackTaken: true }).events);
});

test('renderer applies stars at ordinary bar and scene boundaries while retaining player mutes', () => {
  const renderer = new DJRenderer(8000, getBank(), { ...soloOff, seed: 717, tempo: 180 });
  const render = count => { const left = new Float32Array(count), right = new Float32Array(count); renderer.render(left, right); return left; };
  renderer.configure({ levels: { piano: 0, bass: 0, drums: 0 } }); render(1000);
  renderer.configure({ composition: { featuredPlayer: 'bass' } }); assert.equal(renderer.info.featuredPlayer, 'none');
  render(Math.ceil(renderer.nextBar - renderer.frame)); assert.equal(renderer.info.featuredPlayer, 'none');
  render(1); assert.equal(renderer.info.featuredPlayer, 'bass'); assert.equal(renderer.info.seed, 717); assert.equal(renderer.info.set, 1);
  renderer.configure({ scene: { id: 'featured-scene', composition: { style: 'swing', tempo: 180, swing: .64, featuredPlayer: 'piano' },
    levels: { piano: 0, bass: 0, drums: 0 } } });
  assert.equal(renderer.info.featuredPlayer, 'bass');
  for (let index = 0; index < 4 && renderer.info.featuredPlayer !== 'piano'; index++) render(Math.ceil(renderer.nextBar - renderer.frame) + 1);
  assert.equal(renderer.info.featuredPlayer, 'piano');
  const quiet = render(8000); assert(quiet.every(sample => Math.abs(sample) < 1e-7));
  assert.deepEqual(renderer.targets, { piano: 0, bass: 0, drums: 0 });
});

test('custom beatMAP playback is unchanged when the drum star is selected', () => {
  const map = { name: 'Fixture groove', loop: true, samples: [new Float32Array([0,.4,-.2,0])],
    bars: [[{ at: 0, sample: 0, level: .5 }, { at: .6, sample: 0, level: .3 }]], order: [0] };
  const render = featuredPlayer => {
    const renderer = new DJRenderer(8000, getBank(), { ...soloOff, seed: 717, featuredPlayer });
    renderer.configure({ beatmap: map, beatmapRevision: 1 });
    const left = new Float32Array(24000), right = new Float32Array(24000); renderer.render(left, right);
    assert.equal(renderer.info.beatmapName, map.name); return { left, right };
  };
  assert.deepEqual(render('drums'), render('none'));
});

test('featured rendering remains finite and within the existing voice and sample limits', () => {
  for (const featuredPlayer of players) {
    const renderer = new DJRenderer(8000, getBank(), { ...soloOff, seed: 717, style: 'funk', beatsPerBar: 7, tempo: 180, featuredPlayer });
    for (let index = 0; index < 20; index++) {
      const left = new Float32Array(2048), right = new Float32Array(2048); renderer.render(left, right);
      assert(left.every(sample => Number.isFinite(sample) && Math.abs(sample) <= .800001));
      assert(right.every(sample => Number.isFinite(sample) && Math.abs(sample) <= .800001));
    }
    assert(renderer.maxVoices > 0 && renderer.maxVoices <= 72);
  }
});
