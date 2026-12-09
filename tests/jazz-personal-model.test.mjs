// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PERSONAL_PROFILE, PERSONAL_MODES, validatePersonalProfile, derivePersonalMix, parseFavoritesImport,
  summarizeFavoriteTags, exportPersonalProfile, importPersonalProfile, validateRoutines, getActiveRoutine,
  validTimeZone, smoothHeartReadings, heartMusicAdjustment } from '../jazz-personal-model.mjs';
import { parseHeartRateMeasurement, createHeartSensor } from '../jazz-heart-sensor.mjs';
import { JAZZ_DEFAULT_SETTINGS, validateRadioSettings } from '../jazz-radio-contract.mjs';

test('taste validation excludes inherited and unrelated personal data', () => {
  const input = Object.assign(Object.create({ energy: 99, name: 'inherited' }), { harmony: 84, rawHeartRate: 180 });
  assert.deepEqual(validatePersonalProfile(input), { ...DEFAULT_PERSONAL_PROFILE, harmony: 84 });
  assert.throws(() => validatePersonalProfile({ energy: NaN }));
  assert.throws(() => validatePersonalProfile({ density: '80' }));
  assert.throws(() => validatePersonalProfile({ repetition: 101 }));
  const polluted = JSON.parse('{"__proto__":{"polluted":true},"energy":80,"name":"My room"}');
  assert.equal(validatePersonalProfile(polluted).energy, 80);
  assert.equal({}.polluted, undefined);
  const exported = JSON.parse(exportPersonalProfile({ ...DEFAULT_PERSONAL_PROFILE, heartRate: 120, calendar: ['private'], favorites: ['private'] }));
  assert.deepEqual(Object.keys(exported), ['format', 'version', 'profile']);
  assert.deepEqual(importPersonalProfile(JSON.stringify(exported)), DEFAULT_PERSONAL_PROFILE);
  assert.throws(() => importPersonalProfile('{"version":9,"format":"doodle-jazz-profile","profile":{}}'));
});

test('interpretations are deterministic musical changes with distinct calm and complementary behavior', () => {
  const profile = { name: 'Riffs', energy: 90, density: 85, repetition: 92, harmony: 78, syncopation: 80 };
  const before = structuredClone(profile), existing = { ...JAZZ_DEFAULT_SETTINGS };
  const mirror = derivePersonalMix(profile, 'mirror', existing);
  const calm = derivePersonalMix(profile, 'dream', existing);
  const inverse = derivePersonalMix(profile, 'complement', existing);
  assert(calm.tempo < mirror.tempo && calm.drums < mirror.drums && calm.room > mirror.room);
  assert(calm.personality.density < mirror.personality.density);
  assert.equal(calm.personality.harmony, mirror.personality.harmony);
  assert.equal(inverse.personality.syncopation, mirror.personality.syncopation);
  assert.equal(inverse.personality.harmony, mirror.personality.harmony);
  assert.equal(calm.sax, false); assert.equal(calm.pianoSolos, false); assert.equal(calm.drumFills, false);
  for (const mode of PERSONAL_MODES) for (const value of [0, 50, 100]) {
    const p = { energy: value, density: value, repetition: value, harmony: value, syncopation: value };
    const mix = derivePersonalMix(p, mode, existing, { seed: 57 });
    assert.deepEqual(mix, derivePersonalMix(p, mode, existing, { seed: 57 }));
    assert.doesNotThrow(() => validateRadioSettings({ ...existing, ...mix }));
    assert(Object.values(mix.personality).every(n => n >= 0 && n <= 100));
  }
  assert.deepEqual(derivePersonalMix(profile, 'manual', existing), {});
  assert.deepEqual(derivePersonalMix(profile, 'off', existing), {});
  assert.deepEqual(profile, before); assert.deepEqual(existing, JAZZ_DEFAULT_SETTINGS);
});

test('favorite imports parse quoted CSV and merge duplicates without deriving audio traits from names', () => {
  const csv = '\ufefftitle,artist,tags\r\n"Calm, heavy riff","A ""Quoted"" Name",\r\nOther,B,catchy;syncopated\r\nother,b,energetic\r\n';
  const result = parseFavoritesImport(csv);
  assert.equal(result.records.length, 2); assert.equal(result.duplicates, 1);
  assert.equal(result.records[0].title, 'Calm, heavy riff');
  assert.equal(result.records[0].artist, 'A "Quoted" Name');
  assert.deepEqual(summarizeFavoriteTags([result.records[0]]).profile, DEFAULT_PERSONAL_PROFILE);
  const suggestion = summarizeFavoriteTags(result.records);
  assert.equal(suggestion.evidenceCount, 1);
  assert(suggestion.profile.repetition > DEFAULT_PERSONAL_PROFILE.repetition);
  assert(suggestion.profile.syncopation > DEFAULT_PERSONAL_PROFILE.syncopation);
  assert.equal(suggestion.confidence, 'user-described');
  const listen = parseFavoritesImport('{"payload":{"listens":[{"track_metadata":{"track_name":"One","artist_name":"Two"},"listened_at":10}]}}');
  assert.deepEqual(listen.records, [{ title: 'One', artist: 'Two', tags: [] }]);
  assert(!JSON.stringify(listen).includes('listened_at'));
});

test('malformed, oversized and unsupported favorite files fail explicitly', () => {
  for (const input of ['', '{bad', '{}', 'artist,tags\nSomeone,calm', 'title,artist\n"unfinished,x', 'title,artist\n"ok"junk,x']) {
    assert.throws(() => parseFavoritesImport(input));
  }
  assert.throws(() => parseFavoritesImport('a'.repeat(1024 * 1024 + 1)));
  assert.throws(() => parseFavoritesImport(JSON.stringify(Array.from({ length: 1001 }, (_, i) => ({ title: `Song ${i}` })))));
  const value = parseFavoritesImport('[null,{}, {"title":"Safe","__proto__":{"polluted":1},"token":"secret"}]');
  assert.equal(value.skipped, 2); assert.equal({}.polluted, undefined);
  assert.deepEqual(value.records, [{ title: 'Safe', artist: '', tags: [] }]);
});

test('explicit rich, simple and sparse tags change only the described musical factors', () => {
  for (const [tag, factor, direction] of [['RICH', 'harmony', 1], ['simple', 'harmony', -1], ['sparse', 'density', -1]]) {
    const suggestion = summarizeFavoriteTags([{ title: 'A favorite', artist: 'A musician', tags: [tag] }]);
    assert.equal(suggestion.evidenceCount, 1);
    assert.equal(suggestion.confidence, 'user-described');
    assert((suggestion.profile[factor] - DEFAULT_PERSONAL_PROFILE[factor]) * direction > 0);
    for (const other of ['energy', 'density', 'repetition', 'harmony', 'syncopation']) {
      if (other !== factor) assert.equal(suggestion.profile[other], DEFAULT_PERSONAL_PROFILE[other]);
    }
  }
  const namesOnly = summarizeFavoriteTags([{ title: 'Rich and sparse', artist: 'Simple', tags: ['piano'] }]);
  assert.equal(namesOnly.evidenceCount, 0);
  assert.deepEqual(namesOnly.profile, DEFAULT_PERSONAL_PROFILE);
});

const night = [{ id: 'night', label: 'Night', days: [1], start: '22:00', end: '02:00', mode: 'dream', enabled: true }];
test('routines use start-day semantics overnight and exclusive end boundaries', () => {
  assert(getActiveRoutine(night, new Date('2026-12-07T23:00:00Z'), 'UTC'));
  assert(getActiveRoutine(night, new Date('2026-12-08T01:59:00Z'), 'UTC'));
  assert.equal(getActiveRoutine(night, new Date('2026-12-08T02:00:00Z'), 'UTC'), null);
  assert.equal(getActiveRoutine(night, new Date('2026-12-07T01:00:00Z'), 'UTC'), null);
  assert.equal(getActiveRoutine([{ ...night[0], enabled: false }], new Date('2026-12-07T23:00:00Z'), 'UTC'), null);
  assert(validTimeZone('America/New_York')); assert(!validTimeZone('not/a/zone'));
  assert.throws(() => validateRoutines([{ ...night[0], start: '24:00' }]));
  assert.throws(() => validateRoutines([{ ...night[0], end: '22:00' }]));
  assert.throws(() => validateRoutines([{ ...night[0], days: [7] }]));
  assert.throws(() => validateRoutines([night[0], night[0]]));
});

test('routines follow local wall time across spring-forward and repeated autumn hour', () => {
  const spring = [{ id: 'spring', days: [0], start: '01:30', end: '03:30', mode: 'dream' }];
  assert(getActiveRoutine(spring, new Date('2026-03-08T06:45:00Z'), 'America/New_York'));
  assert(getActiveRoutine(spring, new Date('2026-03-08T07:15:00Z'), 'America/New_York'));
  assert.equal(getActiveRoutine(spring, new Date('2026-03-08T07:30:00Z'), 'America/New_York'), null);
  const autumn = [{ id: 'fall', days: [0], start: '01:00', end: '02:00', mode: 'mirror' }];
  assert(getActiveRoutine(autumn, new Date('2026-11-01T05:30:00Z'), 'America/New_York'));
  assert(getActiveRoutine(autumn, new Date('2026-11-01T06:30:00Z'), 'America/New_York'));
  assert.equal(getActiveRoutine(autumn, new Date('2026-11-01T07:00:00Z'), 'America/New_York'), null);
  const perZone = [{ ...autumn[0], timeZone: 'America/New_York' }];
  assert(getActiveRoutine(perZone, new Date('2026-11-01T05:30:00Z'), 'UTC'));
});

test('sensor input ignores stale, implausible, future and lost-contact readings', () => {
  const now = 200000;
  assert.equal(smoothHeartReadings([{ bpm: 80, timestamp: 0 }], { now }).active, false);
  for (const sample of [{ bpm: 999, timestamp: now }, { bpm: 80, timestamp: now + 1 }, { bpm: 90, timestamp: now, contact: false }]) {
    assert.equal(smoothHeartReadings([sample], { now }).active, false);
  }
  const readings = [80, 82, 84, 86, 180].map((bpm, i) => ({ bpm, timestamp: now - (5 - i) * 1000 }));
  assert.equal(smoothHeartReadings(readings, { now }).bpm, 84);
  assert.equal(smoothHeartReadings([...readings, { bpm: 0, timestamp: now, contact: false }], { now }).active, false);
  const rest = heartMusicAdjustment([{ bpm: 180, timestamp: now }], { now, intent: 'rest' });
  assert(rest.energyDelta >= -8 && rest.energyDelta <= 0); assert(rest.densityDelta < 0);
  const exercise = heartMusicAdjustment([{ bpm: 180, timestamp: now }], { now, intent: 'exercise' });
  assert(exercise.energyDelta > 0 && exercise.energyDelta <= 8);
  for (const options of [{ enabled: false }, { connected: false }, { now: now + 1000000 }]) {
    const result = heartMusicAdjustment(readings, { now, ...options });
    assert.equal(result.active, false); assert.equal(result.energyDelta, 0); assert.equal(result.densityDelta, 0);
  }
});

test('Bluetooth heart-rate flags decode 8/16-bit rates, contact and optional fields', () => {
  assert.deepEqual(parseHeartRateMeasurement(Uint8Array.of(0, 77)), { bpm: 77, contact: null, contactSupported: false, energyExpended: null, rrIntervalsMs: [] });
  const wide = parseHeartRateMeasurement(Uint8Array.of(1 | 4 | 2 | 8 | 16, 44, 1, 9, 0, 0, 4, 0, 2));
  assert.equal(wide.bpm, 300); assert.equal(wide.contact, true); assert.equal(wide.energyExpended, 9);
  assert.deepEqual(wide.rrIntervalsMs, [1000, 500]);
  assert.equal(parseHeartRateMeasurement(Uint8Array.of(4, 70)).contact, false);
  const larger = Uint8Array.of(255, 0, 81, 255);
  assert.equal(parseHeartRateMeasurement(new DataView(larger.buffer, 1, 2)).bpm, 81);
  for (const value of [null, Uint8Array.of(1, 80), Uint8Array.of(8, 80), Uint8Array.of(16, 80, 1)]) assert.throws(() => parseHeartRateMeasurement(value));
});

test('Bluetooth connection requests only heart-rate service and cleans up on disconnect', async () => {
  const events = new Map(), deviceEvents = new Map(), readings = [], states = [];
  let request, notifications = 0, disconnected = 0;
  const characteristic = {
    properties: { read: false }, value: new DataView(Uint8Array.of(0, 88).buffer),
    addEventListener(name, fn) { events.set(name, fn); }, removeEventListener(name) { events.delete(name); },
    async startNotifications() { notifications++; }, async stopNotifications() { notifications--; }
  };
  const device = { name: 'Test heart sensor', addEventListener(name, fn) { deviceEvents.set(name, fn); }, removeEventListener(name) { deviceEvents.delete(name); },
    gatt: { connected: false, async connect() { this.connected = true; return { async getPrimaryService(name) {
      assert.equal(name, 'heart_rate'); return { async getCharacteristic(id) { assert.equal(id, 'heart_rate_measurement'); return characteristic; } };
    } }; }, disconnect() { this.connected = false; disconnected++; } } };
  const sensor = createHeartSensor({ bluetooth: { async requestDevice(options) { request = options; return device; } }, onReading: value => readings.push(value), onState: value => states.push(value) });
  assert.equal(sensor.getState().status, 'disconnected'); assert.equal(request, undefined);
  await sensor.connect();
  assert.deepEqual(request, { filters: [{ services: ['heart_rate'] }] });
  assert.equal(sensor.getState().status, 'connected'); assert.equal(notifications, 1);
  events.get('characteristicvaluechanged')({ target: characteristic });
  assert.equal(readings[0].bpm, 88); assert.equal(readings[0].source, 'bluetooth');
  assert.deepEqual(Object.keys(readings[0]), ['bpm', 'contact', 'timestamp', 'source']);
  await sensor.disconnect();
  assert.equal(sensor.getState().status, 'disconnected'); assert.equal(events.size, 0); assert.equal(deviceEvents.size, 0);
  assert.equal(notifications, 0); assert.equal(disconnected, 1);
  const unsupported = createHeartSensor({ bluetooth: null });
  assert.equal(unsupported.supported, false); await assert.rejects(unsupported.connect(), /does not support/);
});
