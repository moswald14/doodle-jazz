// SPDX-License-Identifier: GPL-3.0-only
// Real settings/link/station/player code; in-process DOM and audio boundaries.
// No browser automation, network calls, audio output or personal storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash, webcrypto } from 'node:crypto';
import vm from 'node:vm';
import * as settings from '../jazz-settings.mjs';
import { DJ_GENRES as DJ_STYLES, genreMeter } from '../jazz-genres.mjs';
import { DJ_NOTES, DJRandom, djClamp } from '../jazz-core.mjs';
import { JAZZ_DEFAULT_SETTINGS, validateJazzArrangement, validateRadioSettings } from '../jazz-radio-contract.mjs';
import { decodeJazzNumber, encodeJazzNumber, makeJazzSettingsLink, readJazzSettingsLink } from '../jazz-share.mjs';
import { makeJazzStationLink, readJazzStationLink, normalizeStationName, stationCode } from '../jazz-station-link.mjs';

const address = 'https://example.invalid/doodle-jazz/';
const prefsKey = 'doodle-jazz-browser-v1', stationsKey = 'doodle-jazz-stations-v1';
const playback = { volume: 73, muted: false, night: true, neverStop: false, voice: false,
  shuffleMinutes: 0, shuffleMode: 'random', shuffleKey: false, shuffleMeter: false,
  trackMutes: { piano: false, bass: false, drums: false } };
const plain = value => JSON.parse(JSON.stringify(value));
const flush = () => new Promise(resolve => setImmediate(resolve));
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const withoutImports = source => source.replace(/^import\s[\s\S]*?;\r?\n/gm, '');
const stationSource = withoutImports(await readFile(new URL('../jazz-stations.mjs', import.meta.url), 'utf8'))
  .replaceAll(/^export /gm, '');
const playerSource = withoutImports(await readFile(new URL('../jazz-player.mjs', import.meta.url), 'utf8'))
  .replaceAll('import.meta.url', JSON.stringify(new URL('../jazz-player.mjs', import.meta.url).href))
  .replace('void (async () => {', 'globalThis.ready = (async () => {');

test('Balanced keeps the original seeded mixes for an existing arrangement and reads older share codes', async () => {
  const rows = [];
  for (let seed = 0; seed < 64; seed++) for (const style of Object.keys(DJ_STYLES)) {
    const current = { style, tempo: 112, beatsPerBar: 4, bassSolos: true, keyRoot: 'auto', phraseBars: 'genre' };
    const options = { keepDrums: !!(seed & 1), varyKey: !!(seed & 2), varyMeter: !!(seed & 4) };
    const original = settings.djShuffleSettings(current, seed, options);
    assert.deepEqual(settings.djShuffleSettings({ ...current, mood: 'balanced' }, seed, options), original);
    assert.equal(original.featuredPlayer, 'none');
    const { featuredPlayer, ...previousFields } = original;
    rows.push(previousFields);
  }
  // Captured from the pre-mood implementation across every genre and option.
  assert.equal(createHash('sha256').update(JSON.stringify(rows)).digest('hex'),
    '8f2dc42dd7318ad2d984c44b900c146cdaaaaa66eb34f34be9636f237e0f9d32');
  const current = { ...JAZZ_DEFAULT_SETTINGS, ...playback };
  assert.equal(current.bassSolos, false);
  const link = makeJazzSettingsLink(address, current, 'band');
  assert.equal(makeJazzSettingsLink(address, { ...current, mood: 'sleepy' }, 'band'), link);
  const legacy = makeJazzSettingsLink(address, { ...current, bassSolos: true }, 'band');
  assert.equal(new URL(legacy).search.startsWith('?J1'), true);
  assert.equal(readJazzSettingsLink(legacy).bassSolos, true);
  assert.equal(readJazzSettingsLink(link).bassSolos, false);
  assert.equal((await readJazzStationLink(await makeJazzStationLink(address, current, 73, [], 'Existing station'))).settings.tempo, 112);
  assert.deepEqual(readJazzSettingsLink(link), readJazzSettingsLink(makeJazzSettingsLink(address, { ...current, mood: 'uppy' }, 'band')));
});

test('neutral feature stars preserve the exact J1–J8 URLs and read earlier settings and station formats', async () => {
  const original = { ...JAZZ_DEFAULT_SETTINGS, ...playback, bassSolos: true };
  delete original.featuredPlayer;
  // Captured from the writer before adding the feature-star field.
  const legacy = [
    [{}, 'J1dldeQ3MyQHR'],
    [{ style: 'waltz' }, 'J2DGNbOeOjZVCb'],
    [{ pianoStyle: 'cool' }, 'J33mrr0ssEqqwrC'],
    [{ shuffleMinutes: 5 }, 'J4IwLH4QNCGGkCk'],
    [{ volume: 110, shuffleMode: 'mixed' }, 'J510RqLIH5PfsDjF'],
    [{ singer: true }, 'J683akkMBaj9HTBs'],
    [{ sax: true }, 'J7G7BVUiNBSIYwNd'],
    [{ bassSolos: false }, 'J824vU3xizTeOVX2z']
  ];
  for (const [patch, code] of legacy) {
    const current = { ...original, ...patch }, link = address + '?' + code;
    assert.equal(makeJazzSettingsLink(address, current, 'band'), link);
    assert.equal(makeJazzSettingsLink(address, { ...current, featuredPlayer: 'none' }, 'band'), link);
    assert.equal(readJazzSettingsLink(link).featuredPlayer, 'none');
  }
  const olderJSON = address + '?settings=' + encodeURIComponent(JSON.stringify({ ...original, version: 1, drumSource: 'band' }));
  assert.equal(readJazzSettingsLink(olderJSON).featuredPlayer, 'none');
  const s1 = 'S1439604c6c08fd1be0c81d2dd692e602fhcpXE3DFMDYLCjWA9E8H5OXFGgLowlQ';
  const s2 = 'S2qwL73EqFdeESoxc2IbggBeuyjy7xAKiC2AG';
  const compressed = 'S22un8GnBxwiSgTmioR2hNlmBySf5ORoqAXWsGo08hR2DxptDKA6GY0x0wjx9UuBL7HmWGotaLvxfPhYJnfuFPOClHolhK75jDEaaJzizsglAqrSnuaquULsASRdIzXNiNRHBqezFYkAPBG50n0AcVT10MMrxOtGuYepJtHFrmBuRme0stHunokXsZbdZ7z';
  for (const code of [s1, s2, compressed]) {
    const station = await readJazzStationLink(address + '?' + code);
    assert.equal(station.settings.featuredPlayer, 'none');
    assert.equal(station.seed, 73); assert.equal(station.name, 'Old');
    assert.equal(station.progressions.length, code === compressed ? 32 : 0);
  }
  assert.equal(await makeJazzStationLink(address, original, 73, [], 'Old'), address + '?' + s2);
  assert.equal(await makeJazzStationLink(address, { ...original, featuredPlayer: 'none' }, 73, [], 'Old'), address + '?' + s2);
});

function stationPayload(link) {
  let number = decodeJazzNumber(new URL(link).search.slice(3));
  const bytes = [];
  while (number > 1n) { bytes.unshift(Number(number & 255n)); number >>= 8n; }
  assert.equal(number, 1n);
  return bytes.slice(8);
}

test('each single feature star round-trips in settings and S2 stations without changing the other choices', async () => {
  const original = { ...JAZZ_DEFAULT_SETTINGS, ...playback, style: 'modal', pianoStyle: 'cool', bassStyle: 'manouche',
    beatPattern: 'swing', keyRoot: 9, beatsPerBar: 7, phraseBars: 8, singer: true, sax: true,
    pianoSolos: false, bassSolos: true, drumFills: false, shuffleMinutes: 15, shuffleMode: 'mixed',
    shuffleKey: true, shuffleMeter: true, trackMutes: { piano: false, bass: true, drums: false } };
  const before = plain(original);
  for (const featuredPlayer of ['none', 'piano', 'bass', 'drums']) {
    const current = { ...original, featuredPlayer }, link = makeJazzSettingsLink(address + '?old=1#old', current, 'band');
    const decoded = readJazzSettingsLink(link);
    assert.equal(new URL(link).search.startsWith('?J9'), featuredPlayer !== 'none');
    assert.equal(new URL(link).hash, '');
    assert.equal(decoded.featuredPlayer, featuredPlayer);
    for (const [key, value] of Object.entries(current)) assert.deepEqual(decoded[key], value, key);
    const saved = await readJazzStationLink(await makeJazzStationLink(address, current, 0xffffffff, [], 'One star'));
    assert.deepEqual(saved.settings, decoded);
    assert.equal(saved.seed, 0xffffffff); assert.equal(saved.name, 'One star');
  }
  assert.deepEqual(original, before);
});

test('J9 maximum settings fit twelve packed bytes and bounded uncompressed stations without using the compression marker', async t => {
  const maximum = { style: 'manouche', tempo: 180, swing: 72, room: 100, piano: 100, bass: 100, drums: 100,
    volume: 110, beatsPerBar: 7, phraseBars: 32, keyRoot: 11, beatPattern: 'manouche', pianoStyle: 'manouche', bassStyle: 'manouche',
    beatOnly: true, favorLikes: true, muted: true, night: true, neverStop: true, voice: true,
    trackMutes: { piano: true, bass: true, drums: true }, shuffleMinutes: 60, shuffleMode: 'mixed',
    singer: true, shuffleKey: true, shuffleMeter: true, sax: true, pianoSolos: true, bassSolos: true, drumFills: true, featuredPlayer: 'drums' };
  const link = makeJazzSettingsLink(address, maximum, 'band'), code = new URL(link).search.slice(1);
  assert.match(code, /^J9[0-9A-Za-z]{16}$/);
  const decoded = readJazzSettingsLink(link);
  for (const [key, value] of Object.entries(maximum)) assert.deepEqual(decoded[key], value, key);
  assert.throws(() => readJazzSettingsLink(address + '?J9' + encodeJazzNumber(decodeJazzNumber(code.slice(2)) + 1n)), /Invalid settings code/);
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'CompressionStream');
  Object.defineProperty(globalThis, 'CompressionStream', { configurable: true, value: undefined });
  t.after(() => descriptor ? Object.defineProperty(globalThis, 'CompressionStream', descriptor) : delete globalThis.CompressionStream);
  const favorites = Array.from({ length: 32 }, (_, index) => ({ style: 'manouche', tonic: index % 12, weight: index + 1,
    chords: Array.from({ length: 8 }, (_, chord) => ({ root: chord, quality: 'maj9' })) }));
  const name = '界'.repeat(48), stationLink = await makeJazzStationLink(address, maximum, 0xffffffff, favorites, name);
  assert(stationCode.test(new URL(stationLink).search.slice(1)));
  const payload = stationPayload(stationLink);
  assert.equal(payload[0], 0x8c); assert.equal(payload.length, 514);
  const station = await readJazzStationLink(stationLink);
  assert.deepEqual(station.settings, decoded); assert.deepEqual(station.progressions, favorites); assert.equal(station.name, name);
});

test('compressed J9 stations retain the feature star and malformed feature selections fail closed', async () => {
  const favorites = Array.from({ length: 32 }, () => ({ style: 'swing', tonic: 0, weight: 3,
    chords: [{ root: 0, quality: 'maj9' }, { root: 2, quality: 'm9' }, { root: 7, quality: '13' }] }));
  for (const featuredPlayer of ['piano', 'bass', 'drums']) {
    const current = { ...JAZZ_DEFAULT_SETTINGS, ...playback, featuredPlayer };
    const link = await makeJazzStationLink(address, current, 73, favorites, 'Compressed star');
    assert.equal(stationPayload(link)[0], 0x80);
    const station = await readJazzStationLink(link);
    assert.equal(station.settings.featuredPlayer, featuredPlayer); assert.deepEqual(station.progressions, favorites);
  }
  for (const featuredPlayer of ['sax', 'piano,bass', ['piano', 'bass'], { piano: true }, 1]) {
    const current = { ...JAZZ_DEFAULT_SETTINGS, ...playback, featuredPlayer };
    assert.throws(() => makeJazzSettingsLink(address, current, 'band'));
    await assert.rejects(makeJazzStationLink(address, current, 73, []));
  }
  for (const code of ['J9', 'J9_', 'J9' + 'z'.repeat(17)]) assert.throws(() => readJazzSettingsLink(address + '?' + code));
});

test('moods are deterministic, varied, bounded and keep excluded controls and musical options intact', () => {
  for (const mood of ['sleepy', 'focus', 'uppy']) {
    const tempos = new Set();
    for (const style of Object.keys(DJ_STYLES)) for (let seed = 0; seed < 64; seed++) {
      const current = { ...JAZZ_DEFAULT_SETTINGS, ...playback, style, mood, tempo: mood === 'focus' ? 98 : 112,
        phraseBars: 8, keyRoot: 9, beatOnly: true };
      const before = plain(current), mix = settings.djShuffleSettings(current, seed, { keepDrums: true });
      assert.deepEqual(mix, settings.djShuffleSettings(current, seed, { keepDrums: true }));
      assert.deepEqual(current, before);
      assert(settings.jazzMoodStationFits(mix, mood));
      assert.equal(validateRadioSettings(mix).tempo, mix.tempo);
      assert.equal(mix.beatOnly, true); assert.equal(mix.phraseBars, 8); assert.equal(mix.keyRoot, 9);
      assert.equal(mix.beatPattern, current.beatPattern);
      if (DJ_STYLES[style].straight) assert.equal(mix.swing, 50);
      assert(mix.drums > 0 && mix.drums <= (mix.piano + mix.bass) * .44);
      if (mood === 'sleepy') { assert(mix.drums <= 43); assert(mix.swing >= 62 || mix.swing === 50); }
      if (mood === 'uppy') assert(mix.drums >= 62);
      for (const key of ['volume', 'muted', 'night', 'neverStop', 'voice', 'trackMutes', 'shuffleMinutes']) assert(!Object.hasOwn(mix, key));
      tempos.add(mix.tempo);
    }
    assert(tempos.size >= (mood === 'focus' ? 7 : 18), mood + ' has bounded variety');
  }
  assert.equal(settings.jazzMood('unknown'), 'balanced');
  assert.equal(settings.jazzMoodStationFits({ tempo: 140 }, 'sleepy'), false);
  assert.equal(settings.jazzMoodStationFits({ tempo: 64 }, 'sleepy'), true);
});

test('Focus moves a continuing mix in small steps', () => {
  let current = { ...JAZZ_DEFAULT_SETTINGS, tempo: 98, room: 32, piano: 82, bass: 86, drums: 58, swing: 63, mood: 'focus' };
  for (let seed = 0; seed < 150; seed++) {
    const next = settings.djShuffleSettings(current, seed);
    for (const field of ['tempo', 'room', 'piano', 'bass', 'drums']) assert(Math.abs(next[field] - current[field]) <= 3, field);
    assert(Math.abs(next.swing - current.swing) <= 1);
    current = { ...next, mood: 'focus' };
  }
});

async function fixture(t, { stored = {}, entries = [], url = address, lastStation } = {}) {
  const elements = new Map(), selectors = new Map(), events = new Map(), worklets = [], copied = [], rotations = [];
  const storage = new Map([[prefsKey, JSON.stringify({ ...playback, ...stored })], [stationsKey, JSON.stringify(entries)]]);
  if (lastStation) storage.set('doodle-jazz-active-station', lastStation);
  let hold = false, release;
  class Element {
    constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.listeners = new Map(); this.attributes = new Map();
      this.dataset = {}; this.style = {}; this._value = null; this.textContent = ''; this.hidden = false; this.disabled = false;
      this.classList = { add() {}, remove() {}, toggle() {} }; }
    get value() { return this._value ?? this.children[0]?.value ?? ''; } set value(value) { this._value = String(value); }
    get selectedOptions() { return this.children.filter(option => option.value === this.value); }
    appendChild(child) { this.children.push(child); return child; } append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; this._value = null; }
    setAttribute(key, value) { this.attributes.set(key, String(value)); } getAttribute(key) { return this.attributes.get(key) ?? null; }
    removeAttribute(key) { this.attributes.delete(key); } focus() {} select() {} reset() {}
    querySelector() { return new Element(); }
    addEventListener(name, handler) { const handlers = this.listeners.get(name) ?? []; handlers.push(handler); this.listeners.set(name, handlers); }
    async fire(name, extra = {}) { await Promise.all((this.listeners.get(name) ?? []).map(handler => handler({ target: this, button: 0, preventDefault() {}, ...extra }))); await flush(); }
  }
  for (const match of html.matchAll(/<([a-z][\w-]*)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const element = new Element(match[1]); element.id = match[2]; elements.set(element.id, element);
    const value = /\bvalue="([^"]*)"/.exec(match[0]); if (value) element.value = value[1];
  }
  for (const match of html.matchAll(/<select\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    for (const option of match[2].matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)) {
      const child = new Element('option'); child.value = option[1]; child.textContent = option[2]; elements.get(match[1]).append(child);
    }
  }
  const generic = selector => { if (!selectors.has(selector)) selectors.set(selector, new Element()); return selectors.get(selector); };
  generic('.beat-dots').children = Array.from({ length: 4 }, () => new Element('i'));
  const styleButtons = Object.keys(DJ_STYLES).map(style => { const button = new Element('button'); button.dataset.style = style; return button; });
  const muteButtons = ['piano', 'bass', 'drums'].map(part => { const button = new Element('button'); button.dataset.mute = part; return button; });
  const document = { body: new Element('body'), documentElement: new Element('html'), hidden: false,
    getElementById(id) { assert(elements.has(id), 'Shipped page contains #' + id); return elements.get(id); }, createElement: tag => new Element(tag),
    querySelector: generic, querySelectorAll: selector => selector === '[data-style]' ? styleButtons : selector === '[data-mute]' ? muteButtons : generic('.beat-dots').children };
  const audioNode = () => ({ connect(node) { return node; }, disconnect() {}, gain: { value: 0, setTargetAtTime(value) { this.value = value; } } });
  class AudioContext {
    constructor() { this.state = 'suspended'; this.sampleRate = 240; this.currentTime = 0; this.destination = audioNode(); this.audioWorklet = { addModule: async () => {} }; }
    async resume() { this.state = 'running'; } async suspend() { this.state = 'suspended'; } async close() { this.state = 'closed'; }
    createGain() { return audioNode(); } createConvolver() { return audioNode(); }
    createBuffer(channels, length) { return { getChannelData: () => new Float32Array(length) }; }
    createAnalyser() { return { ...audioNode(), getFloatTimeDomainData: array => array.fill(0) }; }
    createDynamicsCompressor() { return { ...audioNode(), ...Object.fromEntries(['threshold', 'knee', 'ratio', 'attack', 'release'].map(key => [key, { value: 0 }])) }; }
  }
  class AudioWorkletNode {
    constructor(ctx, name, options) { Object.assign(this, audioNode()); this.options = options; this.messages = [];
      this.port = { postMessage: value => this.messages.push(plain(value)), close() {} }; worklets.push(this); }
  }
  const noop = () => {};
  const context = vm.createContext({ ...settings, DJ_STYLES, DJ_NOTES, DJRandom, djClamp, genreMeter, JAZZ_DEFAULT_SETTINGS, validateJazzArrangement,
    makeJazzSettingsLink, readJazzSettingsLink, makeJazzStationLink, normalizeStationName, stationCode,
    readJazzStationLink: async value => { if (hold && new URL(value).search.startsWith('?S')) { hold = false; await new Promise(resolve => release = resolve); } return readJazzStationLink(value); },
    document, location: new URL(url), localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    window: { AudioContext, addEventListener: (name, handler) => events.set(name, handler) }, AudioWorkletNode,
    Option: class extends Element { constructor(text, value) { super('option'); this.textContent = text; this.value = value; } },
    navigator: { clipboard: { writeText: async value => copied.push(value) } }, crypto: webcrypto,
    djMakeBank: () => ({ rate: 240, piano: [], bass: [], drums: {} }), loadJazzRecordings: async () => ({}),
    createListenerCounter: () => ({ start: noop, stop: noop }), createJazzBandUI: () => ({ paint: noop }),
    createJazzVoiceSettings: () => ({ volume: 70 }), createJazzAnnouncer: () => ({ holds: () => false, cancel: noop, say: noop }),
    createJazzBroadcast: () => ({ speaking: noop, tick: noop, reset: noop }),
    createJazzAudioPath: async (context, processorOptions) => new AudioWorkletNode(context, 'doodle-jazz-live', { processorOptions }),
    makeJazzScatBank: () => [], readLegacyProgressions: () => [], loadLearnedProgressions: async () => [],
    loadBeatmapProjects: () => ({}), showEarlierRecordings: noop, requestAnimationFrame: noop,
    setTimeout, clearTimeout, URL, Float32Array, console
  });
  vm.runInContext(stationSource, context);
  const createStations = context.createJazzStations;
  context.createJazzStations = options => {
    const stations = createStations(options), next = stations.next;
    return { ...stations, next(...args) {
      const result = next.apply(stations, args);
      rotations.push(result);
      return result;
    } };
  };
  vm.runInContext(playerSource, context); await context.ready; await flush();
  t.after(() => events.get('pagehide')?.());
  return { field: id => elements.get(id), worklets, copied, storage,
    async change(id, value) { const field = elements.get(id); field.value = value; await field.fire('change'); },
    async input(id, value) { const field = elements.get(id); field.value = value; await field.fire('input'); },
    click: id => elements.get(id).fire('click'),
    chooseGenre: genre => styleButtons.find(button => button.dataset.style === genre).fire('click'),
    prefs: () => JSON.parse(storage.get(prefsKey)),
    scenes: () => worklets.flatMap(node => node.messages.filter(message => message.scene).map(message => message.scene)),
    async settleRotation() {
      const result = rotations.at(-1); assert(result, 'Timed station lookup started');
      // Station checksums use asynchronous Web Crypto. Await the actual public
      // lookup promise instead of guessing how many event-loop turns it needs.
      let timer;
      try { await Promise.race([result, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Timed station lookup did not finish.')), 5000);
      })]); } finally { clearTimeout(timer); }
      await flush();
    },
    emit(seconds, fields = {}) { const node = worklets.at(-1), config = node.options.processorOptions.config;
      node.port.onmessage({ data: { ...config, chordIndex: Math.floor(seconds), seconds, beat: 0, chord: 'Cmaj9', chordRoot: 0, chordQuality: 'maj9',
        key: 'C major', tonic: 0, bar: 1, bars: 32, chorus: 1, phraseRole: 'call', pianoStyle: config.style, bassStyle: config.style, drumStyle: config.style, ...fields } }); },
    ack(scene) { worklets.at(-1).port.onmessage({ data: { sceneApplied: scene.id } }); },
    holdStationRead() { hold = true; }, releaseStationRead() { assert(release); release(); }
  };
}

async function station(name, tempo, mix = {}) {
  const current = { ...JAZZ_DEFAULT_SETTINGS, ...playback, tempo, piano: 71, bass: 87, drums: 52, keyRoot: 5, ...mix };
  const link = await makeJazzStationLink(address, current, tempo * 17, [], name);
  return { name, code: new URL(link).search.slice(1), station: await readJazzStationLink(link) };
}

test('the shipped selector defaults old preferences to Balanced and persists only valid mood choices', async t => {
  const f = await fixture(t, { stored: { mood: 'invalid', tempo: 163 } });
  assert.equal(f.field('mood').value, 'balanced');
  assert.deepEqual(f.field('mood').children.map(option => option.value), ['balanced', 'sleepy', 'focus', 'uppy']);
  await f.change('mood', 'sleepy'); assert.equal(f.prefs().mood, 'sleepy'); assert(Number(f.field('tempo').value) <= 82);
  await f.input('tempo', 163); assert.equal(f.field('tempo').value, '163');
  assert.equal(f.worklets.length, 0, 'Choosing a mood never starts audio');
});

test('fresh mixes follow each mood, while pre-Play tempo edits and Resume remain exact', async t => {
  for (const mood of ['sleepy', 'focus', 'uppy']) {
    const f = await fixture(t, { stored: { mood } }); await f.click('play');
    assert.equal(f.worklets.length, 1); assert(settings.jazzMoodStationFits(f.worklets[0].options.processorOptions.config, mood));
    const count = f.worklets[0].messages.length; await f.click('play'); await f.click('play');
    assert.equal(f.worklets.length, 1); assert.equal(f.worklets[0].messages.length, count);
  }
  const f = await fixture(t); await f.change('mood', 'sleepy'); await f.input('tempo', 167); await f.click('play');
  assert.equal(f.worklets[0].options.processorOptions.config.tempo, 167);
  assert(f.worklets[0].messages.find(message => message.levels).levels.drums <= .43);
  assert.equal(f.field('volume').value, String(playback.volume));
});

test('manual and timed random shuffles honor mood at the existing phrase boundary, and Undo stays exact', async t => {
  const f = await fixture(t, { stored: { mood: 'uppy', shuffleMinutes: 5 } }); await f.input('tempo', 99); await f.click('play');
  await f.click('shuffle-settings'); const shuffled = f.scenes().at(-1);
  assert(settings.jazzMoodStationFits(shuffled.composition, 'uppy')); assert.equal(f.worklets.length, 1);
  f.ack(shuffled); await f.click('undo-shuffle'); assert.equal(f.scenes().at(-1).composition.tempo, 99);
  f.ack(f.scenes().at(-1)); await f.change('mood', 'sleepy'); f.ack(f.scenes().at(-1)); f.emit(300); await flush();
  assert(settings.jazzMoodStationFits(f.scenes().at(-1).composition, 'sleepy'));
  assert.equal(f.prefs().volume, playback.volume); assert.deepEqual(f.prefs().trackMutes, playback.trackMutes);
});

test('timed station rotation filters by mood while exact manual station recall keeps its saved tempo and seed', async t => {
  const bright = await station('Bright station', 144), quiet = await station('Quiet station', 66);
  const entries = [bright, quiet].map(({ name, code }) => ({ name, code }));
  const f = await fixture(t, { entries, stored: { mood: 'sleepy', shuffleMode: 'stations', shuffleMinutes: 5 } });
  await f.click('play'); f.emit(300); await f.settleRotation();
  const scene = f.scenes().at(-1); assert(scene); assert.equal(scene.composition.tempo, 66);
  assert.equal(scene.composition.seed, quiet.station.seed); assert.equal(scene.composition.keyRoot, 5);
  f.ack(scene); assert.equal(f.field('mood').value, 'sleepy'); assert.equal(f.field('shuffle-mode').value, 'stations');
  f.field('station-choice').value = bright.code; await f.click('station-open');
  assert.equal(f.scenes().at(-1).composition.tempo, 144); assert.equal(f.scenes().at(-1).composition.seed, bright.station.seed);
  f.ack(f.scenes().at(-1)); assert.equal(f.field('mood').value, 'sleepy');
  assert.equal(f.field('tempo').value, '144'); assert.equal(f.field('piano').value, '71');
});

test('fresh starts and random shuffles cannot introduce Polka', () => {
  for (const mood of Object.keys(settings.JAZZ_MOODS)) for (let seed = 0; seed < 256; seed++) {
    assert.equal(settings.jazzMixUsesPolka(settings.djShuffleSettings({ mood }, seed)), false);
    const mix = settings.djShuffleSettings({ style: 'swing', pianoStyle: 'bossa', bassStyle: 'latin', beatPattern: 'funk', mood }, seed);
    assert.equal(settings.jazzMixUsesPolka(mix), false);
  }
});

test('Polka is skipped at startup and in automatic station choices, but still plays when chosen directly', async t => {
  const polka = await station('Dance hall', 132, { style: 'polka', beatsPerBar: 2 });
  const polkaPart = await station('Accordion quartet', 112, { pianoStyle: 'polka' });
  const swing = await station('Swing station', 116);
  const entries = [polka, polkaPart, swing].map(({ name, code }) => ({ name, code }));
  const f = await fixture(t, { entries, lastStation: polka.code, stored: {
    style: 'polka', beatsPerBar: 2, pianoStyle: 'polka', shuffleMode: 'stations', shuffleMinutes: 5
  } });
  await f.click('play');
  assert.equal(settings.jazzMixUsesPolka(f.worklets[0].options.processorOptions.config), false);
  await f.click('next-station');
  await f.settleRotation();
  assert.equal(f.scenes().at(-1).composition.seed, swing.station.seed);
  f.ack(f.scenes().at(-1));

  f.emit(300);
  await f.settleRotation();
  assert.equal(f.scenes().at(-1).composition.seed, swing.station.seed);
  f.ack(f.scenes().at(-1));
  f.field('station-choice').value = polka.code;
  await f.click('station-open');
  assert.equal(f.scenes().at(-1).composition.style, 'polka');
  assert.equal(f.scenes().at(-1).composition.seed, polka.station.seed);

  const manual = await fixture(t, { stored: { shuffleMode: 'random', shuffleMinutes: 5 } });
  await manual.chooseGenre('polka');
  await manual.click('play');
  assert.equal(manual.worklets[0].options.processorOptions.config.style, 'polka');
  manual.emit(300);
  assert.equal(settings.jazzMixUsesPolka(manual.scenes().at(-1).composition), false);
  const shared = await fixture(t, { url: address + '?' + polkaPart.code });
  await shared.click('play');
  assert.equal(shared.worklets[0].options.processorOptions.config.pianoStyle, 'polka');
});

test('saved-stations mode waits honestly when none fit; mixed mode uses a mood-guided random mix', async t => {
  const bright = await station('Bright only', 144), entries = [{ name: bright.name, code: bright.code }];
  for (const shuffleMode of ['stations', 'mixed']) {
    const f = await fixture(t, { entries, stored: { mood: 'sleepy', shuffleMode, shuffleMinutes: 5 } });
    await f.click('play'); f.emit(300); await f.settleRotation();
    if (shuffleMode === 'stations') { assert.equal(f.scenes().length, 0); assert.match(f.field('status').textContent, /No saved station fits/); }
    else assert(settings.jazzMoodStationFits(f.scenes().at(-1).composition, 'sleepy'));
    assert.equal(f.prefs().shuffleMode, shuffleMode);
  }
});

test('changing mood discards a station choice that was still being decoded', async t => {
  const quiet = await station('Slow read', 66), f = await fixture(t, { entries: [{ name: quiet.name, code: quiet.code }],
    stored: { mood: 'sleepy', shuffleMode: 'stations', shuffleMinutes: 5 } });
  await f.click('play'); f.holdStationRead(); f.emit(300); await flush();
  await f.change('mood', 'uppy'); f.releaseStationRead(); await f.settleRotation();
  assert.equal(f.scenes().length, 1); assert(settings.jazzMoodStationFits(f.scenes()[0].composition, 'uppy'));
  assert.equal(f.scenes()[0].composition.seed, undefined); assert.equal(f.field('mood').value, 'uppy');
});

test('choosing a mood changes feel at a phrase without replacing the station, players, key, meter or seed', async t => {
  const current = { ...JAZZ_DEFAULT_SETTINGS, ...playback, tempo: 144, pianoStyle: 'cool', bassStyle: 'modal', beatPattern: 'funk',
    keyRoot: 5, beatsPerBar: 5, phraseBars: 8 };
  const url = await makeJazzStationLink(address, current, 717, [], 'Keep this station');
  const f = await fixture(t, { url }); await f.click('play'); await f.change('mood', 'sleepy');
  const scene = f.scenes().at(-1); assert(settings.jazzMoodStationFits(scene.composition, 'sleepy'));
  for (const field of ['style', 'pianoStyle', 'bassStyle', 'beatPattern', 'keyRoot', 'beatsPerBar', 'phraseBars']) assert.equal(scene.composition[field], current[field]);
  for (const field of ['newSet', 'seed', 'favoriteProgressions']) assert.equal(scene.composition[field], undefined);
  assert.equal(f.worklets.length, 1); assert.equal(f.worklets[0].options.processorOptions.config.seed, 717);
  f.ack(scene); assert.equal(f.field('stations-heading').textContent, 'Keep this station');
  const tempo = f.field('tempo').value; await f.change('mood', 'balanced');
  assert.equal(f.scenes().length, 1); assert.equal(f.field('tempo').value, tempo);
  await f.input('tempo', 170); assert.equal(f.worklets[0].messages.at(-1).composition.tempo, 170);
});

test('older shared settings and station links bypass mood shaping on exact recall', async t => {
  const current = { ...JAZZ_DEFAULT_SETTINGS, ...playback, tempo: 149 };
  for (const url of [makeJazzSettingsLink(address, current, 'band'), await makeJazzStationLink(address, current, 189, [], 'Original')]) {
    const f = await fixture(t, { url, stored: { mood: 'sleepy' } }); await f.click('play');
    assert.equal(f.worklets[0].options.processorOptions.config.tempo, 149);
    assert.equal(f.field('mood').value, 'sleepy'); assert.equal(f.field('drums').value, String(current.drums));
  }
});
