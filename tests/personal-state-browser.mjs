// SPDX-License-Identifier: GPL-3.0-only
// Opt-in: start a static server at the repository root, then run:
//   node tests/personal-state-browser.mjs [http://127.0.0.1:8766]
// Requires Playwright and its Chromium browser. This is deliberately outside *.test.mjs.
// It imports the real personal UI, model, and Bluetooth adapter; only the player,
// physical sensor, and wall clock are controlled by the fixture.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); }
catch { throw new Error('Install Playwright to run the optional personal-state browser regressions.'); }

const base = new URL(process.argv[2] || process.env.DOODLEJAZZ_TEST_URL || 'http://127.0.0.1:8766/');
if (!base.pathname.endsWith('/')) base.pathname += '/';
const fixtureUrl = new URL('__personal_state_fixture__.html', base).href;
const initialTime = '2026-12-07T10:00:00.000Z'; // Monday; every routine below names its time zone explicitly.
const routine = { id: 'day', label: 'Daytime Dream', days: [1], start: '09:00', end: '15:00', mode: 'dream', enabled: true };
const clone = value => JSON.parse(JSON.stringify(value));
let browser, failures = 0, passed = 0;

async function fixture({ preferences = {}, bluetooth = 'immediate', deferStop = false } = {}) {
  const context = await browser.newContext({ timezoneId: 'UTC' });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route(fixtureUrl, route => route.fulfill({ contentType: 'text/html', body:
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>Personal state regression</title><body><main id="personal-room"></main></body></html>' }));
  await page.goto(fixtureUrl);
  await page.evaluate(async ({ baseUrl, preferences, bluetooth, deferStop, initialTime }) => {
    // Advancing time does not run interval callbacks. A separate tick/wake models
    // a suspended tab accurately, rather than replaying every missed timer.
    const NativeDate = Date;
    let now = NativeDate.parse(initialTime), intervalId = 0;
    const intervals = new Map();
    class FixtureDate extends NativeDate {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    }
    globalThis.Date = FixtureDate;
    globalThis.setInterval = (callback, delay, ...args) => {
      const id = ++intervalId; intervals.set(id, () => callback(...args)); return id;
    };
    globalThis.clearInterval = id => intervals.delete(id);
    const clock = {
      set(value) { now = typeof value === 'number' ? value : NativeDate.parse(value); },
      advance(ms) { now += ms; },
      tick() { for (const callback of [...intervals.values()]) callback(); },
      wake() { document.dispatchEvent(new Event('visibilitychange')); }
    };

    const ble = { requests: [], notifications: false, pendingRequest: null, pendingStop: null };
    const characteristic = new EventTarget();
    characteristic.properties = { read: false };
    characteristic.startNotifications = async () => { ble.notifications = true; return characteristic; };
    characteristic.stopNotifications = () => {
      if (!deferStop) { ble.notifications = false; return Promise.resolve(characteristic); }
      return new Promise(resolve => { ble.pendingStop = () => {
        ble.notifications = false; ble.pendingStop = null; resolve(characteristic);
      }; });
    };
    const device = new EventTarget();
    device.name = 'Fixture heart-rate sensor';
    device.gatt = {
      connected: false,
      async connect() {
        this.connected = true;
        return { async getPrimaryService(service) {
          if (service !== 'heart_rate') throw new Error('Unexpected Bluetooth service: ' + service);
          return { async getCharacteristic(name) {
            if (name !== 'heart_rate_measurement') throw new Error('Unexpected Bluetooth characteristic: ' + name);
            return characteristic;
          } };
        } };
      },
      disconnect() { this.connected = false; device.dispatchEvent(new Event('gattserverdisconnected')); }
    };
    ble.emit = bpm => {
      characteristic.value = new DataView(Uint8Array.of(6, bpm).buffer);
      characteristic.dispatchEvent(new Event('characteristicvaluechanged'));
    };
    ble.rejectRequest = () => {
      if (!ble.pendingRequest) throw new Error('No pending Bluetooth request.');
      const pending = ble.pendingRequest; ble.pendingRequest = null;
      pending.reject(new DOMException('Fixture request cancelled', 'NotFoundError'));
    };
    ble.finishStop = () => {
      if (!ble.pendingStop) throw new Error('No pending notification shutdown.');
      ble.pendingStop();
    };
    Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: {
      requestDevice(options) {
        ble.requests.push(structuredClone(options));
        return bluetooth === 'deferred'
          ? new Promise((resolve, reject) => { ble.pendingRequest = { resolve, reject }; })
          : Promise.resolve(device);
      }
    } });

    const [{ createJazzPersonalRoom }, { DEFAULT_PERSONAL_PROFILE, PERSONAL_MODES }, { JAZZ_DEFAULT_SETTINGS }] = await Promise.all([
      import(new URL('jazz-personal-ui.mjs', baseUrl)),
      import(new URL('jazz-personal-model.mjs', baseUrl)),
      import(new URL('jazz-radio-contract.mjs', baseUrl))
    ]);
    const saved = { version: 1, mode: 'mirror', profiles: Object.fromEntries(PERSONAL_MODES.map(mode => [mode, { ...DEFAULT_PERSONAL_PROFILE }])),
      likes: {}, favorites: [], routines: [], routineEnabled: false, timeZone: 'UTC', intent: 'rest', ...preferences };
    localStorage.setItem('doodle-jazz-personal-v1', JSON.stringify(saved));
    let settings = { ...JAZZ_DEFAULT_SETTINGS, trackMutes: { piano: false, bass: false, drums: false }, personality: null };
    const calls = [];
    const bridge = {
      root: document.getElementById('personal-room'), sharedInitial: false,
      getSettings: () => structuredClone(settings), getTrackName: () => 'Fixture tune',
      applyMix(patch, label, likes, metadata) {
        settings = { ...settings, ...structuredClone(patch) };
        calls.push({ type: 'apply', patch: structuredClone(patch), metadata: structuredClone(metadata), label, at: Date.now() });
      },
      restoreManual(snapshot) {
        settings = structuredClone(snapshot);
        calls.push({ type: 'restore', settings: structuredClone(settings), at: Date.now() });
      },
      pause: async () => {}, setContextLikes() {}, capture: async () => ({ duration: 1, removed: [] })
    };
    const room = createJazzPersonalRoom(bridge);
    globalThis.__personalFixture = {
      room, clock, ble, calls,
      settings: () => structuredClone(settings),
      saved: () => JSON.parse(localStorage.getItem('doodle-jazz-personal-v1')),
      manualEdit(patch) { settings = { ...settings, ...structuredClone(patch) }; room.manualChange(); }
    };
  }, { baseUrl: base.href, preferences, bluetooth, deferStop, initialTime });
  return { page, context, errors };
}

const state = page => page.evaluate(() => ({
  mode: __personalFixture.room.mode, settings: __personalFixture.settings(), calls: __personalFixture.calls,
  saved: __personalFixture.saved(), heartSource: document.getElementById('heart-status').dataset.source,
  heartStatus: document.getElementById('heart-status').textContent,
  simulated: document.getElementById('heart-simulate').checked
}));

async function wakeAt(page, time) {
  await page.evaluate(time => { __personalFixture.clock.set(time); __personalFixture.clock.wake(); }, time);
}

async function connect(page) {
  await page.locator('[data-panel="pulse"]').click();
  await page.locator('#heart-connect').click();
  await page.waitForFunction(() => __personalFixture.ble.notifications && !document.getElementById('heart-disconnect').disabled);
}

async function simulate(page, bpm = 144) {
  await page.locator('[data-panel="pulse"]').click();
  const details = page.locator('#panel-pulse details');
  if (!await details.evaluate(node => node.open)) await details.locator('summary').click();
  await page.locator('#heart-sim-bpm').evaluate((input, value) => {
    input.value = value; input.dispatchEvent(new Event('input', { bubbles: true }));
  }, String(bpm));
  await page.locator('#heart-simulate').check();
}

// Let all promise reactions from a completed mock Bluetooth operation settle.
// The fixture preserves native setTimeout; this advances no musical wall time.
const flushTasks = page => page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));

async function run(name, options, check) {
  let instance;
  try {
    instance = await fixture(options);
    await check(instance.page);
    assert.deepEqual(instance.errors, [], 'The fixture must not produce uncaught browser errors.');
    passed++; console.log('PASS ' + name);
  } catch (error) {
    failures++; console.error('FAIL ' + name + '\n' + (error.stack || error));
  } finally {
    if (instance) {
      await instance.page.evaluate(() => __personalFixture.room.destroy()).catch(() => {});
      await instance.context.close();
    } else await Promise.all(browser.contexts().map(context => context.close()));
  }
}

try {
  const response = await fetch(new URL('jazz-personal-ui.mjs', base), { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('The static server returned HTTP ' + response.status + ' for jazz-personal-ui.mjs.');
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });

  await run('manual override resumes the same routine after a sleeping tab wakes',
    { preferences: { routines: [routine], routineEnabled: true } }, async page => {
      assert.equal((await state(page)).mode, 'dream');
      await page.locator('[data-mode="mirror"]').click();
      assert.equal((await state(page)).mode, 'mirror');
      // No intervening interval callback is allowed to clear lastRoutineKey.
      await wakeAt(page, '2026-12-07T11:01:00Z');
      const actual = await state(page);
      assert.equal(actual.mode, 'dream');
      assert.equal(actual.calls.at(-1).metadata.context, 'dream');
    });

  await run('each manual edit extends the hold and the latest manual mix is restored',
    { preferences: { mode: 'manual', routines: [routine], routineEnabled: true } }, async page => {
      await page.evaluate(() => __personalFixture.manualEdit({ tempo: 111, room: 30 }));
      await wakeAt(page, '2026-12-07T10:59:00Z');
      await page.evaluate(() => __personalFixture.manualEdit({ tempo: 131, room: 44 }));
      await wakeAt(page, '2026-12-07T11:01:00Z');
      assert.equal((await state(page)).mode, 'manual', 'The second edit must extend the first hold.');
      assert.equal((await state(page)).settings.tempo, 131);
      await wakeAt(page, '2026-12-07T12:00:00Z');
      assert.equal((await state(page)).mode, 'dream');
      await wakeAt(page, '2026-12-07T15:00:00Z');
      const actual = await state(page);
      assert.equal(actual.mode, 'manual');
      assert.equal(actual.settings.tempo, 131); assert.equal(actual.settings.room, 44);
      assert.equal(actual.calls.at(-1).type, 'restore');
    });

  await run('Discovery keeps its genre and meter through pulse changes and stale fallback',
    { preferences: { mode: 'discovery' } }, async page => {
      const baseline = (await state(page)).calls.at(-1).patch;
      await page.evaluate(() => { __personalFixture.clock.advance(5000); __personalFixture.clock.tick(); });
      await connect(page);
      await page.evaluate(() => __personalFixture.ble.emit(128));
      let actual = await state(page);
      assert(actual.settings.tempo < baseline.tempo, 'A live reading should make an audible bounded change.');
      await page.evaluate(() => { __personalFixture.clock.advance(35000); __personalFixture.ble.emit(160); });
      await page.evaluate(() => { __personalFixture.clock.advance(91000); __personalFixture.clock.wake(); });
      actual = await state(page);
      assert(actual.calls.filter(call => call.type === 'apply').length >= 4);
      for (const call of actual.calls.filter(call => call.type === 'apply')) {
        assert.equal(call.patch.style, baseline.style); assert.equal(call.patch.beatsPerBar, baseline.beatsPerBar);
      }
      assert.equal(actual.settings.tempo, baseline.tempo);
      assert.equal(actual.settings.personality.density, baseline.personality.density);
      assert.match(actual.heartStatus, /stale/i);
    });

  await run('a tag suggestion stays a draft during automatic pulse updates until Apply',
    { preferences: { favorites: [{ title: 'A tagged favorite', artist: 'Fixture', tags: ['energetic', 'rich', 'dense'] }] } }, async page => {
      const baseline = (await state(page)).saved.profiles.mirror;
      await page.locator('#favorites-suggest').click();
      const draft = await page.evaluate(() => Object.fromEntries(['energy', 'density', 'repetition', 'harmony', 'syncopation']
        .map(key => [key, Number(document.getElementById('taste-' + key).value)])));
      assert(draft.energy > baseline.energy && draft.harmony > baseline.harmony);
      await simulate(page);
      let actual = await state(page);
      assert.deepEqual(actual.saved.profiles.mirror, baseline);
      assert.deepEqual(actual.calls.at(-1).metadata.profile, baseline);
      await page.locator('[data-panel="taste"]').click();
      await page.locator('#personal-apply').click();
      actual = await state(page);
      assert.deepEqual(actual.calls.at(-1).metadata.profile, { ...baseline, ...draft });
      assert.deepEqual(actual.saved.profiles.mirror, { ...baseline, ...draft });
    });

  await run('a profile import stays a draft during automatic pulse updates until Apply', {}, async page => {
    const baseline = (await state(page)).saved.profiles.mirror;
    const imported = { ...clone(baseline), name: 'Imported draft', energy: 91, density: 82, harmony: 88 };
    await page.locator('#profile-import').setInputFiles({ name: 'taste.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ format: 'doodle-jazz-profile', version: 1, profile: imported })) });
    await page.waitForFunction(() => document.getElementById('personal-status').textContent.startsWith('Taste imported.'));
    await simulate(page);
    let actual = await state(page);
    assert.deepEqual(actual.saved.profiles.mirror, baseline);
    assert.deepEqual(actual.calls.at(-1).metadata.profile, baseline);
    await page.locator('[data-panel="taste"]').click();
    await page.locator('#personal-apply').click();
    actual = await state(page);
    assert.deepEqual(actual.saved.profiles.mirror, imported);
    assert.deepEqual(actual.calls.at(-1).metadata.profile, imported);
  });

  await run('a cancelled pending Bluetooth connection cannot replace a newer simulator choice',
    { bluetooth: 'deferred' }, async page => {
      await page.locator('[data-panel="pulse"]').click();
      await page.locator('#heart-connect').click();
      await page.waitForFunction(() => Boolean(__personalFixture.ble.pendingRequest));
      await simulate(page);
      await page.evaluate(() => __personalFixture.ble.rejectRequest());
      await flushTasks(page);
      const actual = await state(page);
      assert.equal(actual.heartSource, 'simulated'); assert.equal(actual.simulated, true);
      assert.match(actual.heartStatus, /SIMULATED.*BPM smoothed/);
      assert(actual.calls.at(-1).patch.tempo < actual.calls[0].patch.tempo);
    });

  await run('late notification shutdown cannot disconnect the simulator', { deferStop: true }, async page => {
    await connect(page);
    await page.evaluate(() => __personalFixture.ble.emit(120));
    await simulate(page, 160);
    await page.waitForFunction(() => Boolean(__personalFixture.ble.pendingStop));
    await page.evaluate(() => __personalFixture.ble.finishStop());
    await flushTasks(page);
    await page.evaluate(() => { __personalFixture.clock.advance(35000); __personalFixture.clock.tick(); });
    const actual = await state(page);
    assert.equal(actual.heartSource, 'simulated'); assert.equal(actual.simulated, true);
    assert.match(actual.heartStatus, /SIMULATED.*160 BPM smoothed/);
    assert.doesNotMatch(actual.heartStatus, /disconnected/i);
  });
} catch (error) {
  failures++; console.error('Unable to run personal-state browser regressions: ' + (error.stack || error));
} finally {
  await browser?.close();
}

console.log(`Personal state browser regressions: ${passed} passed, ${failures} failed.`);
process.exitCode = failures ? 1 : 0;
