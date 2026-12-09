// SPDX-License-Identifier: GPL-3.0-only
// Opt-in real Chromium smoke, outside the unit-test glob. Start the repository:
//   python -m http.server 8766 --bind 127.0.0.1
// Then: node tests/personal-room-browser.mjs
// Optional: DJ_SMOKE_BASE_URL, DJ_SMOKE_ARTIFACT_DIR, CODEX_PRIMARY_RUNTIME_NODE_MODULES.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';

const require = createRequire(import.meta.url);
const { chromium } = process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES
  ? require(resolve(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, 'playwright')) : require('playwright');
const base = process.env.DJ_SMOKE_BASE_URL || 'http://127.0.0.1:8766/';
const artifacts = process.env.DJ_SMOKE_ARTIFACT_DIR || resolve(tmpdir(), 'doodlejazz-personal-smoke');
await mkdir(artifacts, { recursive: true });
let browser;
try { browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] }); }
catch (error) {
  await writeFile(resolve(artifacts, 'report.json'), JSON.stringify({ base, passed: false, blocked: true,
    reason: 'Chromium could not launch. Install Playwright Chromium before running this opt-in check.', error: error.message }, null, 2) + '\n');
  throw error;
}
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'America/New_York' });
const page = await context.newPage();
page.setDefaultTimeout(15000);
const report = { base, startedAt: new Date().toISOString(), steps: [], pageErrors: [], localFailures: [], blockedExternal: [] };
page.on('pageerror', error => report.pageErrors.push(error.message));
page.on('response', response => {
  if (response.url().startsWith(new URL(base).origin) && response.status() >= 400) {
    report.localFailures.push({ url: response.url(), status: response.status() });
  }
});
// Keep this local test from contacting analytics or third-party services.
await context.route('**/*', route => {
  const url = route.request().url();
  if (url.startsWith(new URL(base).origin) || /^(blob:|data:)/.test(url)) return route.continue();
  report.blockedExternal.push(url); return route.abort();
});
await page.addInitScript(() => {
  const observations = window.__djSmoke = { worklets: [], scenes: [], applied: [], info: [], contexts: [] };
  const NativeContext = window.AudioContext;
  window.AudioContext = class extends NativeContext {
    constructor(...args) { super(...args); observations.contexts.push(this); }
  };
  const NativeWorklet = window.AudioWorkletNode;
  window.AudioWorkletNode = class extends NativeWorklet {
    constructor(...args) {
      super(...args);
      observations.worklets.push(args[1]);
      const nativePost = this.port.postMessage.bind(this.port);
      this.port.postMessage = (...values) => {
        if (values[0]?.scene) observations.scenes.push(structuredClone(values[0].scene));
        return nativePost(...values);
      };
      this.port.addEventListener('message', ({ data }) => {
        if (data.sceneApplied) observations.applied.push(data.sceneApplied);
        if (data.tempo) {
          observations.info.push({ tempo: data.tempo, style: data.style, bar: data.bar, at: performance.now() });
          if (observations.info.length > 200) observations.info.shift();
        }
      });
      this.port.start();
    }
  };
});
const step = async (name, run) => {
  process.stdout.write(`Checking ${name}…\n`);
  const value = await run(); report.steps.push({ name, passed: true, ...(value ? { detail: value } : {}) });
};
const panel = async name => {
  await page.locator(`[data-panel="${name}"]`).click();
  assert.equal(await page.locator(`#panel-${name}`).isVisible(), true);
};
const range = async (id, value) => page.locator(`#${id}`).evaluate((input, value) => {
  input.value = String(value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}, value);
const latestScene = () => page.evaluate(() => window.__djSmoke.scenes.at(-1));
const waitScene = async id => {
  await page.waitForFunction(id => window.__djSmoke.applied.includes(id), id, { timeout: 45000 });
};
const readWavs = () => page.evaluate(async () => {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open('doodle-jazz-moments', 1);
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  const records = await new Promise((resolve, reject) => {
    const request = database.transaction('moments', 'readonly').objectStore('moments').getAll();
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  database.close();
  return Promise.all(records.map(async record => {
    const buffer = await record.audio.arrayBuffer(), view = new DataView(buffer);
    const text = (start, end) => String.fromCharCode(...new Uint8Array(buffer, start, end - start));
    let sum = 0, peak = 0, nonzero = 0;
    for (let offset = 44; offset < buffer.byteLength; offset += 2) {
      const sample = view.getInt16(offset, true) / 32768;
      sum += sample * sample; peak = Math.max(peak, Math.abs(sample)); if (sample) nonzero++;
    }
    return { id: record.id, duration: record.duration, context: record.context, settings: record.settings,
      bytes: buffer.byteLength, riff: text(0, 4), wave: text(8, 12), format: view.getUint16(20, true),
      channels: view.getUint16(22, true), sampleRate: view.getUint32(24, true), bits: view.getUint16(34, true),
      pcmSeconds: (buffer.byteLength - 44) / view.getUint32(28, true), peak, nonzero,
      rms: Math.sqrt(sum / ((buffer.byteLength - 44) / 2)) };
  }));
});

try {
  await step('module boot and desktop UI', async () => {
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.locator('[data-mode="mirror"]').waitFor();
    assert.equal(await page.locator('[data-mode="mirror"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#heart-simulate').isChecked(), false);
    assert.equal(await page.locator('#moment-save').isDisabled(), true);
    assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.localFailures, []);
    await page.screenshot({ path: resolve(artifacts, 'desktop.png'), fullPage: true });
  });
  await step('real AudioWorklet playback and non-silent persisted WAV', async () => {
    // Turn off optional speech through its real preference control for stable audio capture.
    await page.locator('#voice-updates').uncheck();
    await page.locator('#play').click();
    await page.waitForFunction(() => document.querySelector('#play-text').textContent === 'Pause jazz');
    await page.waitForFunction(() => Number(document.querySelector('#signal').value) > 0.0001, null, { timeout: 25000 });
    await panel('moments');
    await page.waitForFunction(() => !document.querySelector('#moment-save').disabled);
    await page.waitForTimeout(3400);
    await page.locator('#moment-save').click();
    await page.waitForFunction(() => document.querySelector('#moment-count').textContent === '1');
    const [wav] = await readWavs();
    assert.equal(wav.riff, 'RIFF'); assert.equal(wav.wave, 'WAVE'); assert.equal(wav.format, 1);
    assert.equal(wav.channels, 2); assert.equal(wav.bits, 16);
    assert(wav.duration >= 3 && wav.duration <= 20, `Unexpected capture duration: ${wav.duration}`);
    assert(Math.abs(wav.duration - wav.pcmSeconds) < 1 / wav.sampleRate);
    assert(wav.rms > 0.0001 && wav.peak > 0.001 && wav.nonzero > 1000, 'Saved PCM must contain real audible signal');
    const worklets = await page.evaluate(() => window.__djSmoke.worklets);
    assert(worklets.includes('doodle-jazz-moment-capture'));
    assert(worklets.some(name => name === 'doodle-jazz-buffered' || name === 'doodle-jazz-live'));
    return { ...wav, worklets };
  });
  await step('reload, list, exact replay and WAV download', async () => {
    const [before] = await readWavs();
    await page.reload({ waitUntil: 'networkidle' }); await panel('moments');
    await page.waitForFunction(() => document.querySelector('#moment-count').textContent === '1');
    assert.equal((await readWavs())[0].id, before.id);
    await page.locator('#moments-list').getByRole('button', { name: 'Replay', exact: true }).click();
    await page.waitForFunction(() => {
      const audio = document.querySelector('#moments-list audio');
      return audio && !audio.paused && audio.currentTime > .1 && audio.readyState >= 2;
    });
    const replay = await page.locator('#moments-list audio').evaluate(audio => ({ duration: audio.duration, src: audio.src }));
    assert(replay.src.startsWith('blob:')); assert(Math.abs(replay.duration - before.duration) < .03);
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#moments-list').getByRole('button', { name: 'Download WAV', exact: true }).click();
    const download = await downloadPromise; assert(download.suggestedFilename().endsWith('.wav'));
    await download.saveAs(resolve(artifacts, 'saved-moment.wav'));
    return { duration: replay.duration, persistedId: before.id };
  });
  await step('More like this restores the saved musical context', async () => {
    await page.locator('[data-mode="dream"]').click();
    await page.locator('#moments-list').getByRole('button', { name: 'More like this', exact: true }).click();
    assert.equal(await page.locator('[data-mode="mirror"]').getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('#personal-status').textContent(), /fresh variation/i);
    assert.equal(await page.locator('#moments-list audio').evaluate(audio => audio.paused), true);
    await page.locator('#play').click();
    await page.waitForFunction(() => document.querySelector('#play-text').textContent === 'Pause jazz');
  });
  await step('taste sliders reach the live band at a phrase boundary', async () => {
    await panel('taste');
    for (const [key, value] of Object.entries({ energy: 84, density: 78, repetition: 36, harmony: 88, syncopation: 82 })) {
      await range('taste-' + key, value);
    }
    await page.locator('#personal-name').fill('Browser smoke station');
    await page.locator('#personal-apply').click();
    const scene = await latestScene();
    assert.equal(scene.composition.style, 'bebop'); assert.equal(scene.composition.tempo, 139);
    assert.deepEqual(scene.composition.personality, { density: 78, repetition: 36, harmony: 88, syncopation: 82 });
    await waitScene(scene.id);
    await page.waitForFunction(() => window.__djSmoke.info.some(info => info.style === 'bebop' && info.tempo === 139), null, { timeout: 15000 });
    await page.locator('[data-mode="dream"]').click();
    const dream = await latestScene(); assert(dream.composition.tempo <= 76); assert(dream.composition.personality.density < 40);
    await waitScene(dream.id);
    await page.locator('[data-mode="mirror"]').click();
    return { mirror: scene.composition, dream: dream.composition };
  });
  await step('favorites CSV tags produce a reviewable taste suggestion', async () => {
    await page.locator('#favorites-file').setInputFiles({ name: 'smoke-favorites.csv', mimeType: 'text/csv',
      buffer: Buffer.from('title,artist,tags\nSilent Lantern,Smoke Artist,"calm,sparse,simple"\nSoft Windows,Smoke Artist,"calm,sparse"\n') });
    await page.waitForFunction(() => document.querySelector('#favorites-summary').textContent.startsWith('2 favorites'));
    await page.locator('#favorites-suggest').click();
    assert(Number(await page.locator('#taste-energy').inputValue()) < 84);
    assert(Number(await page.locator('#taste-density').inputValue()) < 78);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('doodle-jazz-personal-v1')));
    assert.equal(saved.favorites.length, 2); assert.equal(saved.profiles.mirror.energy, 84);
    assert.match(await page.locator('#personal-status').textContent(), /review|apply/i);
    return { favorites: saved.favorites.length, suggestedEnergy: await page.locator('#taste-energy').inputValue() };
  });
  await step('saved daily routine takes over when enabled', async () => {
    await panel('routine');
    await page.locator('#routine-zone').fill('UTC'); await page.locator('#routine-zone-save').click();
    const times = await page.evaluate(() => {
      const now = new Date(), minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
      const format = value => { const m = (value + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
      return { start: format(minutes - 20), end: format(minutes + 20) };
    });
    await page.locator('#routine-label').fill('Smoke routine');
    await page.locator('#routine-start').fill(times.start); await page.locator('#routine-end').fill(times.end);
    await page.locator('#routine-mode').selectOption('dream');
    await page.locator('#routine-add').getByRole('button', { name: 'Add routine', exact: true }).click();
    await page.locator('#routine-enabled').check();
    assert.match(await page.locator('#routine-list').textContent(), /Smoke routine/);
    assert.match(await page.locator('#routine-status').textContent(), /Smoke routine/);
    assert.equal(await page.locator('[data-mode="dream"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('doodle-jazz-personal-v1')).routines.length), 1);
    await page.locator('#routine-enabled').uncheck(); await page.locator('[data-mode="mirror"]').click();
  });
  await step('explicit simulator, fresh updates, off restoration and privacy', async () => {
    await panel('pulse');
    assert.equal(await page.locator('#heart-simulate').isChecked(), false);
    await page.locator('#panel-pulse summary').click();
    await range('heart-sim-bpm', 140); await page.locator('#heart-simulate').check();
    assert.match(await page.locator('#heart-status').textContent(), /SIMULATED.*140 BPM/);
    assert.equal(await page.locator('#heart-status').getAttribute('data-source'), 'simulated');
    const adjusted = await latestScene(); assert(adjusted.composition.tempo < 139); assert(adjusted.composition.personality.density < 78);
    await range('heart-sim-bpm', 60);
    await page.waitForFunction(() => /SIMULATED/.test(document.querySelector('#heart-status').textContent)
      && !/140 BPM/.test(document.querySelector('#heart-status').textContent), null, { timeout: 7000 });
    const freshStatus = await page.locator('#heart-status').textContent();
    await page.locator('#heart-simulate').uncheck();
    assert.match(await page.locator('#heart-status').textContent(), /No sensor connected/);
    assert.equal(await page.locator('#heart-status').getAttribute('data-source'), 'off');
    const restored = await latestScene(); assert.equal(restored.composition.tempo, 139); assert.equal(restored.composition.personality.density, 78);
    const persisted = await page.evaluate(() => localStorage.getItem('doodle-jazz-personal-v1'));
    assert(!/heartReadings|timestamp|referenceBpm|simulated|140 BPM/.test(persisted));
    return { adjustedTempo: adjusted.composition.tempo, restoredTempo: restored.composition.tempo, freshStatus };
  });
  await step('390 px mobile panels have no horizontal overflow', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const name of ['taste', 'moments', 'routine', 'pulse']) {
      await panel(name);
      const layout = await page.evaluate(() => ({ width: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth,
        overflow: [...document.querySelectorAll('body *')].filter(el => el.getClientRects().length
          && el.getBoundingClientRect().right > innerWidth + 1).map(el => ({ tag: el.tagName, id: el.id, className: String(el.className) })).slice(0, 12) }));
      assert(layout.scroll <= layout.width + 1, `${name} overflow: ${JSON.stringify(layout)}`);
    }
    await panel('taste'); await page.screenshot({ path: resolve(artifacts, 'mobile.png'), fullPage: true });
  });
  assert.deepEqual(report.pageErrors, [], 'No unhandled browser errors');
  assert.deepEqual(report.localFailures, [], 'No failed local resources');
  report.passed = true;
  process.stdout.write(`PASS: ${report.steps.length} integrated checks. Artifacts: ${artifacts}\n`);
} catch (error) {
  report.passed = false; report.failure = error.stack || String(error);
  report.visibleStatus = await page.locator('#status').textContent().catch(() => '');
  report.personalStatus = await page.locator('#personal-status').textContent().catch(() => '');
  await page.screenshot({ path: resolve(artifacts, 'failure.png'), fullPage: true }).catch(() => {});
  process.stderr.write(`${report.failure}\nStatuses: ${report.visibleStatus} | ${report.personalStatus}\n`);
  process.exitCode = 1;
} finally {
  await writeFile(resolve(artifacts, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
