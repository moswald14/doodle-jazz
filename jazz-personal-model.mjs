// SPDX-License-Identifier: GPL-3.0-only
// Personal musical choices. These rules describe music, not a listener's health.
import { DJ_GENRES, genreMeter } from './jazz-genres.mjs?v=2';

export const PERSONAL_MODES = Object.freeze(['mirror', 'complement', 'dream', 'discovery']);
export const PERSONAL_MODE_LABELS = Object.freeze({ mirror: 'Mirror', complement: 'Complement', dream: 'Dream', discovery: 'Discovery' });
export const PERSONAL_PROFILE_FIELDS = Object.freeze(['energy', 'density', 'repetition', 'harmony', 'syncopation']);
export const DEFAULT_PERSONAL_PROFILE = Object.freeze({ name: 'My station', energy: 50, density: 45, repetition: 70, harmony: 60, syncopation: 55 });
export const MAX_FAVORITES_IMPORT = 1000;
export const MAX_FAVORITES_BYTES = 1024 * 1024;
export const MAX_ROUTINES = 32;

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const field = (object, key) => isObject(object) && own(object, key) ? object[key] : undefined;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const integer = (n, lo = 0, hi = 100) => Math.round(clamp(n, lo, hi));
const boundedText = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

export function personalMode(value) {
  return PERSONAL_MODES.includes(value) ? value : 'mirror';
}

export function validatePersonalProfile(value = {}) {
  if (!isObject(value)) throw new TypeError('Choose a valid musical taste profile.');
  const result = { ...DEFAULT_PERSONAL_PROFILE };
  if (own(value, 'name')) {
    if (typeof value.name !== 'string' || value.name.length > 200) throw new TypeError('Use a short station name.');
    result.name = boundedText(value.name, 48) || DEFAULT_PERSONAL_PROFILE.name;
  }
  for (const key of PERSONAL_PROFILE_FIELDS) {
    if (!own(value, key)) continue;
    if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || value[key] < 0 || value[key] > 100) {
      throw new RangeError('Musical taste controls must be between 0 and 100.');
    }
    result[key] = Math.round(value[key]);
  }
  return result;
}

function randomFromSeed(seed) {
  let state = Number.isInteger(seed) ? seed >>> 0 : 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ state >>> 15, state | 1);
    x ^= x + Math.imul(x ^ x >>> 7, x | 61);
    return ((x ^ x >>> 14) >>> 0) / 4294967296;
  };
}

/** Returns only musical settings. Off/manual explicitly leave the current band alone. */
export function derivePersonalMix(profile, mode, existingSettings = {}, { seed = 1 } = {}) {
  if (mode === 'off' || mode === 'manual') return {};
  if (!PERSONAL_MODES.includes(mode)) throw new TypeError('Choose Mirror, Complement, Dream or Discovery.');
  const taste = validatePersonalProfile(profile);
  let { energy, density, repetition, harmony, syncopation } = taste;
  const random = randomFromSeed(seed);
  if (mode === 'complement') {
    energy = 100 - energy;
    // Contrast the energy and space while preserving harmonic and rhythmic identity.
    density = integer(25 + (100 - density) * .4);
    repetition = integer(Math.max(60, repetition));
  } else if (mode === 'dream') {
    energy = integer(8 + energy * .18);
    density = integer(10 + density * .25);
    repetition = integer(Math.max(72, repetition));
    syncopation = integer(syncopation * .55);
  } else if (mode === 'discovery') {
    energy = integer(energy + (random() * 2 - 1) * 24);
    density = integer(density + (random() * 2 - 1) * 20);
    harmony = integer(harmony + (random() * 2 - 1) * 18);
    syncopation = integer(syncopation + (random() * 2 - 1) * 22);
    repetition = integer(repetition * .65);
  }

  let style;
  if (mode === 'dream') style = harmony >= 70 ? 'modal' : 'cool';
  else if (energy < 30) style = harmony > 70 ? 'modal' : 'cool';
  else if (energy > 76 && harmony > 65) style = 'bebop';
  else if (syncopation > 72) style = energy > 65 ? 'latin' : 'funk';
  else if (syncopation > 55 && energy < 65) style = 'bossa';
  else if (energy < 45) style = 'blues';
  else style = 'swing';
  if (mode === 'discovery') {
    const options = energy < 40 ? ['cool', 'modal', 'blues'] : energy > 70 ? ['swing', 'bebop', 'manouche', 'latin'] : ['bossa', 'funk', 'waltz', 'secondline'];
    const alternatives = options.filter(candidate => candidate !== existingSettings.style);
    style = alternatives[Math.floor(random() * alternatives.length)] || style;
  }

  const tempo = mode === 'dream' ? integer(55 + energy * .62, 55, 76) : integer(60 + energy * .94, 55, 156);
  const quiet = mode === 'dream';
  const solo = !quiet && energy > 58 && density > 40;
  return {
    style, tempo,
    swing: DJ_GENRES[style].straight ? 50 : integer(56 + syncopation * .12, 50, 72),
    room: quiet ? 64 : integer(50 - energy * .28, 18, 62),
    piano: quiet ? 68 : integer(73 + density * .16),
    bass: quiet ? 70 : integer(78 + energy * .08),
    drums: quiet ? integer(18 + density * .3, 15, 32) : integer(27 + energy * .38 + density * .12, 22, 80),
    pianoStyle: 'genre', bassStyle: 'genre', beatPattern: 'genre',
    beatsPerBar: genreMeter(style),
    phraseBars: [4, 8, 16, 32, 'genre'].includes(existingSettings.phraseBars) ? existingSettings.phraseBars : 'genre',
    keyRoot: existingSettings.keyRoot === 'auto' || Number.isInteger(existingSettings.keyRoot) && existingSettings.keyRoot >= 0 && existingSettings.keyRoot <= 11 ? existingSettings.keyRoot : 'auto',
    beatOnly: false, singer: false, sax: !quiet && energy > 40 && density > 40,
    pianoSolos: solo, bassSolos: false, drumFills: solo,
    featuredPlayer: 'none', favorLikes: true,
    personality: { density, repetition, harmony, syncopation }
  };
}

function parseCsv(text) {
  const rows = [], row = [];
  let cell = '', quoted = false, closedQuote = false;
  const finishCell = () => { row.push(cell); cell = ''; closedQuote = false; };
  const finishRow = () => {
    finishCell();
    if (row.some(value => value.trim())) rows.push(row.splice(0)); else row.length = 0;
    if (rows.length > MAX_FAVORITES_IMPORT + 1) throw new RangeError(`Import up to ${MAX_FAVORITES_IMPORT} favorites at a time.`);
  };
  for (let at = 0; at < text.length; at++) {
    const ch = text[at];
    if (quoted) {
      if (ch === '"' && text[at + 1] === '"') { cell += '"'; at++; }
      else if (ch === '"') { quoted = false; closedQuote = true; }
      else cell += ch;
    } else if (ch === '"') {
      if (cell.trim() || closedQuote) throw new Error('The CSV contains a misplaced quote.');
      cell = ''; quoted = true;
    } else if (ch === ',') finishCell();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[at + 1] === '\n') at++;
      finishRow();
    } else if (closedQuote && ch.trim()) throw new Error('The CSV contains text after a quoted field.');
    else if (!closedQuote) cell += ch;
    if (row.length > 40 || cell.length > 20000) throw new RangeError('The CSV fields are too large.');
  }
  if (quoted) throw new Error('The CSV has an unfinished quoted field.');
  if (cell || row.length || closedQuote) finishRow();
  if (!rows.length) return [];
  const headers = rows.shift().map(value => value.replace(/^\ufeff/, '').trim().toLowerCase().replace(/[ -]+/g, '_'));
  const titleAt = headers.findIndex(value => ['title', 'track', 'track_name', 'name', 'song'].includes(value));
  const artistAt = headers.findIndex(value => ['artist', 'artist_name', 'artists'].includes(value));
  const tagsAt = headers.findIndex(value => ['tags', 'my_tags', 'preference_tags'].includes(value));
  if (titleAt < 0) throw new Error('The CSV needs a title, track or track_name column. Optional columns: artist and tags.');
  return rows.map(values => ({ title: values[titleAt], artist: artistAt < 0 ? '' : values[artistAt], tags: tagsAt < 0 ? [] : values[tagsAt] }));
}

function normalizeTags(tags) {
  const array = Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(/[;|,]/) : [];
  return [...new Set(array.filter(tag => typeof tag === 'string').map(tag => boundedText(tag, 40).toLowerCase()).filter(Boolean))].slice(0, 12);
}

/** Import labels only. Titles and artist names are never converted into audio features. */
export function parseFavoritesImport(text, { format = 'auto' } = {}) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_FAVORITES_BYTES) {
    throw new RangeError('Choose a JSON or CSV file smaller than 1 MB.');
  }
  const clean = text.replace(/^\ufeff/, '').trim();
  if (!clean) throw new Error('That favorites file is empty.');
  if (!['auto', 'json', 'csv'].includes(format)) throw new Error('Choose JSON or CSV favorites.');
  let raw;
  if (format === 'json' || format === 'auto' && /^[\[{]/.test(clean)) {
    let parsed;
    try { parsed = JSON.parse(clean); } catch { throw new Error('That file is not valid JSON.'); }
    raw = Array.isArray(parsed) ? parsed : field(parsed, 'favorites') ?? field(parsed, 'tracks') ?? field(parsed, 'listens') ?? field(field(parsed, 'payload'), 'listens');
    if (!Array.isArray(raw)) throw new Error('Use a JSON array of favorites, or an object with a favorites, tracks or listens array.');
  } else raw = parseCsv(clean);
  if (raw.length > MAX_FAVORITES_IMPORT) throw new RangeError(`Import up to ${MAX_FAVORITES_IMPORT} favorites at a time.`);
  const unique = new Map();
  let skipped = 0, duplicates = 0;
  for (const value of raw) {
    if (!isObject(value)) { skipped++; continue; }
    const metadata = field(value, 'track_metadata');
    const title = boundedText(field(value, 'title') ?? field(value, 'track_name') ?? field(value, 'track') ?? field(value, 'name') ?? field(metadata, 'track_name'), 180);
    const artist = boundedText(field(value, 'artist') ?? field(value, 'artist_name') ?? field(metadata, 'artist_name'), 140);
    if (!title) { skipped++; continue; }
    const tags = normalizeTags(field(value, 'my_tags') ?? field(value, 'preference_tags') ?? field(value, 'tags'));
    const key = `${title.toLocaleLowerCase('en-US')}\0${artist.toLocaleLowerCase('en-US')}`;
    if (unique.has(key)) {
      duplicates++;
      const earlier = unique.get(key);
      earlier.tags = [...new Set([...earlier.tags, ...tags])].slice(0, 12);
    } else unique.set(key, { title, artist, tags });
  }
  if (!unique.size) throw new Error('No readable track titles were found in that file.');
  return {
    records: [...unique.values()], duplicates, skipped, source: 'file',
    warnings: ['Song titles and artist names are catalog information, not measured audio features. Only explicit musical tags can suggest taste settings.']
  };
}

const TAG_HINTS = Object.freeze({
  calm: { energy: 20, density: 25 }, gentle: { energy: 25, density: 30 }, sleepy: { energy: 10, density: 20 },
  ambient: { energy: 15, density: 20, repetition: 80 }, relaxed: { energy: 25, density: 35 },
  energetic: { energy: 90 }, upbeat: { energy: 80 }, driving: { energy: 85, repetition: 75 },
  sparse: { density: 20 }, spacious: { density: 20 }, dense: { density: 85 }, busy: { density: 80 },
  catchy: { repetition: 85 }, hooks: { repetition: 85 }, riff: { repetition: 80 }, repetitive: { repetition: 90 },
  adventurous: { repetition: 30, harmony: 80 }, complex: { harmony: 85 }, rich: { harmony: 85 }, 'rich harmony': { harmony: 85 },
  colorful: { harmony: 80 }, simple: { harmony: 25 }, syncopated: { syncopation: 85 },
  groove: { syncopation: 70, repetition: 75 }, steady: { syncopation: 25, repetition: 80 }
});

export function summarizeFavoriteTags(records, profile = DEFAULT_PERSONAL_PROFILE) {
  if (!Array.isArray(records) || records.length > MAX_FAVORITES_IMPORT) throw new TypeError('Choose a bounded favorites list.');
  const result = validatePersonalProfile(profile), values = Object.fromEntries(PERSONAL_PROFILE_FIELDS.map(key => [key, []]));
  let evidenceCount = 0;
  for (const record of records) {
    const hints = normalizeTags(field(record, 'tags')).filter(tag => own(TAG_HINTS, tag)).map(tag => TAG_HINTS[tag]);
    if (!hints.length) continue;
    evidenceCount++;
    // Each recording contributes at most one vote per factor, even with repeated tags.
    for (const key of PERSONAL_PROFILE_FIELDS) {
      const matching = hints.filter(hint => own(hint, key)).map(hint => hint[key]);
      if (matching.length) values[key].push(matching.reduce((a, b) => a + b, 0) / matching.length);
    }
  }
  for (const key of PERSONAL_PROFILE_FIELDS) if (values[key].length) {
    result[key] = integer((result[key] * 2 + values[key].reduce((a, b) => a + b, 0)) / (values[key].length + 2));
  }
  return {
    profile: result, evidenceCount, confidence: evidenceCount ? 'user-described' : 'none',
    explanation: evidenceCount
      ? `Suggested from explicit musical tags on ${evidenceCount} favorite${evidenceCount === 1 ? '' : 's'}. Review the sliders; no recording audio was analyzed.`
      : 'These favorites have no recognized musical tags. Your taste settings are unchanged; describe the musical qualities you like with the sliders.'
  };
}

export function exportPersonalProfile(profile) {
  return JSON.stringify({ format: 'doodle-jazz-profile', version: 1, profile: validatePersonalProfile(profile) }, null, 2);
}

export function importPersonalProfile(text) {
  if (typeof text !== 'string' || text.length > 16000) throw new Error('Choose a small DoodleJazz profile file.');
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error('That profile file is not valid JSON.'); }
  if (field(parsed, 'format') !== 'doodle-jazz-profile' || field(parsed, 'version') !== 1 || !isObject(field(parsed, 'profile'))) {
    throw new Error('Choose a supported DoodleJazz profile file.');
  }
  return validatePersonalProfile(parsed.profile);
}

export function validTimeZone(value) {
  if (typeof value !== 'string' || value.length > 80 || !value) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }).format(0); return true; } catch { return false; }
}

export function localTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

const timeMinutes = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
  ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : null;

export function validateRoutines(value) {
  if (!Array.isArray(value) || value.length > MAX_ROUTINES) throw new TypeError(`Use up to ${MAX_ROUTINES} daily routines.`);
  const ids = new Set();
  return value.map((entry, index) => {
    if (!isObject(entry)) throw new TypeError('Choose a valid daily routine.');
    const start = field(entry, 'start'), end = field(entry, 'end');
    if (timeMinutes(start) === null || timeMinutes(end) === null || start === end) throw new Error('Choose different start and end times using HH:MM.');
    const days = field(entry, 'days');
    if (!Array.isArray(days) || !days.length || days.length > 7 || days.some(day => !Number.isInteger(day) || day < 0 || day > 6)) {
      throw new Error('Choose at least one valid weekday for each routine.');
    }
    const mode = field(entry, 'mode');
    if (!PERSONAL_MODES.includes(mode)) throw new Error('Choose a listening mode for each routine.');
    const id = field(entry, 'id') ?? `routine-${index + 1}`;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || ids.has(id)) throw new Error('Each routine needs its own valid identifier.');
    ids.add(id);
    const enabled = field(entry, 'enabled') ?? true;
    if (typeof enabled !== 'boolean') throw new Error('Choose whether this routine is enabled.');
    const timeZone = field(entry, 'timeZone');
    if (timeZone !== undefined && !validTimeZone(timeZone)) throw new Error('Choose a valid time zone.');
    return { id, label: boundedText(field(entry, 'label'), 48) || PERSONAL_MODE_LABELS[mode],
      days: [...new Set(days)].sort((a, b) => a - b), start, end, mode, enabled,
      ...(timeZone === undefined ? {} : { timeZone }) };
  });
}

/** First matching routine wins. Overnight intervals belong to their start day. */
export function getActiveRoutine(routines, date = new Date(), timeZone = localTimeZone()) {
  const moment = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(moment.getTime()) || !validTimeZone(timeZone)) return null;
  const validated = validateRoutines(routines), zoneParts = new Map();
  for (const routine of validated) {
    if (!routine.enabled) continue;
    const zone = routine.timeZone || timeZone;
    if (!zoneParts.has(zone)) {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(moment);
      const get = type => parts.find(part => part.type === type)?.value;
      zoneParts.set(zone, { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
        minute: Number(get('hour')) % 24 * 60 + Number(get('minute')) });
    }
    const { day, minute } = zoneParts.get(zone), start = timeMinutes(routine.start), end = timeMinutes(routine.end);
    const active = start < end
      ? routine.days.includes(day) && minute >= start && minute < end
      : routine.days.includes(day) && minute >= start || routine.days.includes((day + 6) % 7) && minute < end;
    if (active) return { ...routine, activeTimeZone: zone, reason: `${routine.label}: ${routine.start}–${routine.end} (${zone})` };
  }
  return null;
}

export function smoothHeartReadings(readings, { now = Date.now(), maxAgeMs = 90000 } = {}) {
  const clock = now instanceof Date ? now.getTime() : now;
  const freshness = Number.isFinite(maxAgeMs) ? clamp(maxAgeMs, 1000, 600000) : 90000;
  const inactive = reason => ({ active: false, bpm: null, ageMs: null, samples: 0, reason });
  if (!Array.isArray(readings) || !Number.isFinite(clock)) return inactive('No usable heart-rate reading.');
  const bounded = readings.slice(-120);
  const lastContactReport = bounded.filter(reading => isObject(reading)
    && Number.isFinite(reading.timestamp ?? reading.at) && (reading.timestamp ?? reading.at) <= clock)
    .sort((a, b) => (a.timestamp ?? a.at) - (b.timestamp ?? b.at)).at(-1);
  if (lastContactReport?.contact === false) return inactive('Sensor contact is not detected; following your routine.');
  const valid = bounded.filter(reading => isObject(reading) && typeof reading.bpm === 'number'
    && Number.isFinite(reading.bpm) && reading.bpm >= 30 && reading.bpm <= 220
    && Number.isFinite(reading.timestamp ?? reading.at) && (reading.timestamp ?? reading.at) <= clock
    && reading.contact !== false);
  if (!valid.length) return inactive('No usable heart-rate reading.');
  valid.sort((a, b) => (a.timestamp ?? a.at) - (b.timestamp ?? b.at));
  const latestAt = valid.at(-1).timestamp ?? valid.at(-1).at;
  const ageMs = clock - latestAt;
  if (ageMs > freshness) return { ...inactive('Heart-rate reading is stale; following your routine.'), ageMs };
  const recent = valid.filter(reading => clock - (reading.timestamp ?? reading.at) <= freshness).slice(-9);
  const sorted = recent.map(reading => reading.bpm).sort((a, b) => a - b);
  const trimmed = sorted.length >= 5 ? sorted.slice(1, -1) : sorted;
  const bpm = Math.round(trimmed.reduce((a, b) => a + b, 0) / trimmed.length);
  return { active: true, bpm, ageMs, samples: recent.length, reason: 'Recent sensor readings are available.' };
}

/** A small arrangement nudge, never a diagnosis or a target heart rate. */
export function heartMusicAdjustment(readings, { now = Date.now(), maxAgeMs = 90000, enabled = true, connected = true,
  intent = 'focus', referenceBpm = 80 } = {}) {
  const none = reason => ({ active: false, bpm: null, ageMs: null, energyDelta: 0, densityDelta: 0, reason });
  if (!enabled) return none('Heart-rate influence is off.');
  if (!connected) return none('Sensor disconnected; following your routine.');
  const sample = smoothHeartReadings(readings, { now, maxAgeMs });
  if (!sample.active) return { ...sample, energyDelta: 0, densityDelta: 0 };
  const reference = Number.isFinite(referenceBpm) ? clamp(referenceBpm, 50, 140) : 80;
  const difference = clamp((sample.bpm - reference) / 8, -8, 8);
  const exercise = intent === 'exercise';
  const energyDelta = exercise ? Math.round(clamp(difference, -4, 8)) : -Math.round(Math.max(0, difference));
  const densityDelta = exercise ? Math.round(energyDelta / 2) : -Math.round(Math.max(0, difference) * .75);
  return { ...sample, energyDelta: energyDelta || 0, densityDelta: densityDelta || 0,
    reason: exercise ? 'Small activity-based musical adjustment.' : 'A gentle arrangement adjustment for your chosen listening intent.' };
}
