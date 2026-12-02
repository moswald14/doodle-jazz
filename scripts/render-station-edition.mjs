// SPDX-License-Identifier: GPL-3.0-only
// node scripts/render-station-edition.mjs SETTINGS_URL sleepy|uppy YYYY-MM-DD OUTPUT
// Set FFMPEG to an executable path if it is not on PATH. JAZZ_WORKERS controls CPU use.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync,
  renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { DJRenderer, djMakeBank } from '../jazz-core.mjs';
import { loadJazzRecordings } from '../jazz-acoustic.mjs';
import { readJazzSettingsLink } from '../jazz-share.mjs';
import { djShuffleSettings, jazzCurrentMoodMix, jazzMoodStationFits, jazzStageTitle } from '../jazz-settings.mjs';
import { validateJazzArrangement } from '../jazz-radio-contract.mjs';

const rate = 44100, chapterSeconds = 300, chapterCount = 36, joinFrames = rate;
const chapterFrames = rate * chapterSeconds;
const bandOnly = Object.freeze({ singer: false, sax: false, pianoSolos: false, bassSolos: false,
  drumFills: false, featuredPlayer: 'none', voice: false });

export function makeEdition(stationUrl, mood, date) {
  if (!['sleepy', 'uppy'].includes(mood)) throw new Error('Select sleepy or uppy.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date + 'T12:00:00Z').toISOString().slice(0, 10) !== date)
    throw new Error('Use an ISO calendar date.');
  const station = readJazzSettingsLink(stationUrl);
  if (!station || station.drumSource !== 'band') throw new Error('A Doodle Jazz settings link with band drums is required.');
  const chapters = [];
  let settings = { ...station, ...bandOnly, mood, shuffleMinutes: 5, shuffleMode: 'random' };
  for (let i = 0; i < chapterCount; i++) {
    const seed = createHash('sha256').update([new URL(stationUrl).search, date, mood, i].join('|')).digest().readUInt32LE() || 1;
    const mix = i === 0
      ? (jazzMoodStationFits(settings, mood) ? {} : jazzCurrentMoodMix(settings, seed))
      : djShuffleSettings(settings, seed, { varyKey: station.shuffleKey, varyMeter: station.shuffleMeter });
    settings = { ...settings, ...mix, ...bandOnly };
    assert(jazzMoodStationFits(settings, mood));
    chapters.push({ start: i * chapterSeconds, seconds: chapterSeconds, seed,
      title: jazzStageTitle(settings, seed), settings: { ...settings } });
  }
  return { version: 1, date, mood, stationUrl, rate, seconds: chapterCount * chapterSeconds, chapters };
}

function decodeLocal(_context, part) {
  const channels = part === 'drums' ? 2 : 1;
  const source = fileURLToPath(new URL('../sounds/' + part + '.flac', import.meta.url));
  const pcm = execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-nostdin', '-i', source,
    '-ar', String(rate), '-ac', String(channels), '-f', 'f32le', 'pipe:1'], { windowsHide: true, maxBuffer: 64 << 20 });
  const values = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
  const length = values.length / channels;
  const audio = Array.from({ length: channels }, (_, c) => {
    if (channels === 1) return values;
    const track = new Float32Array(length);
    for (let i = 0; i < length; i++) track[i] = values[i * channels + c];
    return track;
  });
  return { sampleRate: rate, length, numberOfChannels: channels, getChannelData: c => audio[c] };
}

function writeAll(fd, bytes) {
  let offset = 0;
  while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset);
}

function renderChapter(bank, chapter, dir, isLast) {
  const { settings: s, seed } = chapter;
  const engine = new DJRenderer(rate, bank, { ...validateJazzArrangement(s), seed,
    style: s.style, tempo: s.tempo, swing: s.swing / 100 }, event => {
    if (event.solo || event.soloStarted || event.saxPickup || event.singer || event.featuredPlayer && event.featuredPlayer !== 'none')
      throw new Error('A featured or vocal part entered the ensemble.');
  });
  const levels = Object.fromEntries(['piano','bass','drums'].map(role => [role, s.trackMutes[role] ? 0 : s[role] / 100]));
  engine.configure({ levels });
  const wet = s.room / 100 * .24, master = s.volume <= 100 ? (s.volume / 100) ** 1.7 : s.volume / 100;
  const delayL = new Float32Array(Math.round(rate * .043)), delayR = new Float32Array(Math.round(rate * .061));
  let cursorL = 0, cursorR = 0, energy = 0, peak = 0;
  const total = chapterFrames + (isLast ? 0 : joinFrames);
  const block = 16384, left = new Float32Array(block), right = new Float32Array(block), bytes = Buffer.allocUnsafe(block * 4);
  const fd = openSync(join(dir, chapter.start + '.pcm'), 'wx');
  try {
    for (let first = 0; first < total; first += block) {
      const n = Math.min(block, total - first);
      engine.render(left.subarray(0, n), right.subarray(0, n));
      for (let i = 0; i < n; i++) {
        const dl = delayL[cursorL], dr = delayR[cursorR];
        delayL[cursorL] = left[i] + dr * .28; delayR[cursorR] = right[i] + dl * .28;
        if (++cursorL === delayL.length) cursorL = 0;
        if (++cursorR === delayR.length) cursorR = 0;
        const frame = first + i;
        let gain = master;
        if (chapter.start === 0 && frame < rate * .45) gain *= frame / (rate * .45);
        if (isLast && total - frame < rate * 3) gain *= (total - frame - 1) / (rate * 3);
        const l = (left[i] + dl * wet) * gain, r = (right[i] + dr * wet) * gain;
        peak = Math.max(peak, Math.abs(l), Math.abs(r)); energy += l * l + r * r;
        bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, l)) * 32767), i * 4);
        bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, r)) * 32767), i * 4 + 2);
      }
      writeAll(fd, bytes.subarray(0, n * 4));
    }
  } finally { closeSync(fd); }
  const rms = Math.sqrt(energy / (2 * total));
  assert(Number.isFinite(peak) && peak > .005 && peak < 1 && rms > .001, 'Invalid or clipped ensemble audio.');
  return { start: chapter.start, peak, rms, frames: total, soloEvents: 0 };
}

function readExact(fd, buffer, count = buffer.length) {
  let read = 0;
  while (read < count) {
    const n = readSync(fd, buffer, read, count - read, null);
    if (!n) throw new Error('Incomplete chapter audio.');
    read += n;
  }
}

function stitch(plan, stage) {
  const size = plan.seconds * rate * 4, header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36 + size, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 4, 28); header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(size, 40);
  const fd = openSync(join(stage, 'music.wav'), 'wx');
  const buffer = Buffer.alloc(1 << 20), tail = Buffer.alloc(joinFrames * 4), head = Buffer.alloc(tail.length);
  try {
    writeAll(fd, header);
    for (const c of plan.chapters) {
      const chapter = openSync(join(stage, c.start + '.pcm'), 'r');
      try {
        let remaining = chapterFrames * 4;
        if (c.start > 0) {
          readExact(chapter, head);
          for (let i = 0; i < joinFrames; i++) {
            const blend = .5 - .5 * Math.cos(Math.PI * i / (joinFrames - 1));
            for (const offset of [i * 4, i * 4 + 2])
              head.writeInt16LE(Math.round(tail.readInt16LE(offset) * (1 - blend) + head.readInt16LE(offset) * blend), offset);
          }
          writeAll(fd, head); remaining -= head.length;
        }
        while (remaining) {
          const n = Math.min(buffer.length, remaining);
          readExact(chapter, buffer, n); writeAll(fd, buffer.subarray(0, n)); remaining -= n;
        }
        if (c.start + c.seconds < plan.seconds) readExact(chapter, tail);
      } finally { closeSync(chapter); }
    }
  } finally { closeSync(fd); }
  assert.equal(statSync(join(stage, 'music.wav')).size, size + 44);
}

async function run(station, mood, date, dest) {
  const plan = makeEdition(station, mood, date), output = resolve(dest);
  mkdirSync(output, { recursive: true });
  const receipt = join(output, 'chapters.json'), master = join(output, 'music.wav');
  if (existsSync(receipt) && existsSync(master)) {
    const saved = JSON.parse(readFileSync(receipt, 'utf8'));
    assert.deepEqual(saved.chapters, plan.chapters, 'Output belongs to another edition.');
    assert.equal(statSync(master).size, 44 + plan.seconds * rate * 4);
    return;
  }
  const lock = join(output, '.rendering'), lockFd = openSync(lock, 'wx');
  let stage;
  const active = [];
  try {
    stage = mkdtempSync(join(output, '.session-'));
    const count = Number(process.env.JAZZ_WORKERS || Math.min(6, Math.max(1, availableParallelism() - 2)));
    if (!Number.isInteger(count) || count < 1 || count > chapterCount) throw new Error('Invalid JAZZ_WORKERS.');
    const details = [];
    await Promise.all(Array.from({ length: count }, (_, index) => new Promise((ok, fail) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { stage, chapters: plan.chapters.filter((_, i) => i % count === index) } });
      active.push(worker); worker.on('message', detail => {
        details.push(detail); console.log(mood + ' ' + details.length + '/' + chapterCount);
      });
      worker.once('error', fail); worker.once('exit', code => code === 0 ? ok() : fail(new Error('Renderer exited ' + code)));
    })));
    assert.equal(details.length, chapterCount); stitch(plan, stage);
    writeFileSync(join(stage, 'chapters.json'), JSON.stringify({ ...plan, checks: details.sort((a,b) => a.start-b.start) }, null, 2));
    renameSync(join(stage, 'music.wav'), master);
    renameSync(join(stage, 'chapters.json'), receipt);
  } finally {
    await Promise.allSettled(active.map(w => w.terminate()));
    if (stage) rmSync(stage, { recursive: true, force: true });
    closeSync(lockFd); rmSync(lock);
  }
}

if (!isMainThread) {
  const recordings = await loadJazzRecordings(null, { sax: [] }, decodeLocal);
  for (const part of ['piano','bass','drums']) assert(recordings[part], 'Missing recorded ' + part);
  const bank = Object.assign(djMakeBank(), { piano: recordings.piano, bass: recordings.bass, drumKit: recordings.drums });
  for (const c of workerData.chapters)
    parentPort.postMessage(renderChapter(bank, c, workerData.stage, c.start + c.seconds === chapterCount * chapterSeconds));
} else if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 6) throw new Error('Use SETTINGS_URL sleepy|uppy YYYY-MM-DD OUTPUT.');
  await run(...process.argv.slice(2));
}
