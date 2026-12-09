// SPDX-License-Identifier: GPL-3.0-only
import { DEFAULT_PERSONAL_PROFILE, PERSONAL_MODES, PERSONAL_MODE_LABELS, PERSONAL_PROFILE_FIELDS,
  derivePersonalMix, validatePersonalProfile, parseFavoritesImport, summarizeFavoriteTags,
  exportPersonalProfile, importPersonalProfile, validateRoutines, getActiveRoutine,
  heartMusicAdjustment, localTimeZone, validTimeZone } from './jazz-personal-model.mjs?v=1';
import { createHeartSensor } from './jazz-heart-sensor.mjs?v=1';
import { listMoments, getMoment, deleteMoment, downloadMoment } from './jazz-moments.mjs?v=1';
import { validateJazzProgression } from './jazz-name-contract.mjs?v=4';
import { DJ_GENRES } from './jazz-genres.mjs?v=2';

const KEY = 'doodle-jazz-personal-v1';
const descriptions = {
  mirror: 'Keep the qualities you love.',
  complement: 'A different energy, a familiar soul.',
  dream: 'More space. A softer landing.',
  discovery: 'Follow your taste somewhere new.'
};
const controlLabels = {
  energy: ['Energy', 'Easygoing', 'Lively'],
  density: ['Notes & space', 'Room to breathe', 'Fuller band'],
  repetition: ['Catchiness', 'Wandering', 'Returning hooks'],
  harmony: ['Harmony', 'Simple & warm', 'Rich & colorful'],
  syncopation: ['Rhythm', 'On the beat', 'Offbeat & playful']
};
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const copy = value => JSON.parse(JSON.stringify(value));
const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const action = (label, callback) => {
  const button = element('button', label);
  button.type = 'button'; button.addEventListener('click', callback); return button;
};
function readState() {
  const result = { version: 1, mode: 'mirror', profiles: {}, likes: {}, favorites: [],
    routines: [], routineEnabled: false, timeZone: localTimeZone(), intent: 'rest' };
  for (const mode of PERSONAL_MODES) result.profiles[mode] = { ...DEFAULT_PERSONAL_PROFILE };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved?.version !== 1) return result;
    if (PERSONAL_MODES.includes(saved.mode) || saved.mode === 'manual') result.mode = saved.mode;
    for (const mode of PERSONAL_MODES) {
      if (saved.profiles?.[mode]) result.profiles[mode] = validatePersonalProfile(saved.profiles[mode]);
      result.likes[mode] = (Array.isArray(saved.likes?.[mode]) ? saved.likes[mode] : []).slice(0, 32).flatMap(item => {
        try {
          if (!Object.hasOwn(DJ_GENRES, item.style) || !Number.isInteger(item.tonic) || item.tonic < 0 || item.tonic > 11) return [];
          return [{ style: item.style, tonic: item.tonic, chords: validateJazzProgression(item.chords),
            weight: clamp(Number.isInteger(item.weight) ? item.weight : 1, 1, 100) }];
        } catch { return []; }
      });
    }
    result.routines = validateRoutines(saved.routines ?? []);
    result.routineEnabled = saved.routineEnabled === true;
    if (validTimeZone(saved.timeZone)) result.timeZone = saved.timeZone;
    if (['rest', 'focus', 'exercise'].includes(saved.intent)) result.intent = saved.intent;
    if (Array.isArray(saved.favorites)) result.favorites = parseFavoritesImport(JSON.stringify(saved.favorites)).records;
  } catch { /* A bad or unavailable saved preference must not prevent playback. */ }
  return result;
}

export function createJazzPersonalRoom(bridge) {
  const root = bridge.root;
  if (!root) return null;
  const state = readState();
  let activeMode = bridge.sharedInitial ? 'manual' : state.mode;
  let manualUntil = bridge.sharedInitial ? Date.now() + 3600000 : 0;
  let activeRoutine = null, lastRoutineKey = null, discoverySeed = Date.now() >>> 0;
  let heartSource = 'off', heartReadings = [], heartConnected = false, lastPulseApply = 0, lastPulseKey = 'false:0:0';
  let heartSourceRevision = 0;
  let saving = false, replayUrl = null, replayAudio = null, playbackState = 'idle', captureReady = false;
  let manualSnapshot = bridge.getSettings(), appliedProfile = null, appliedMode = 'manual';
  let discoveryBase = copy(manualSnapshot);
  const $ = id => root.querySelector('#' + id);
  const status = (message, error = false) => {
    $('personal-status').textContent = message;
    $('personal-status').classList.toggle('error', error);
  };
  const persist = () => {
    try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
    catch { status('Your changes work for this visit, but this browser could not save them.', true); return false; }
  };
  root.innerHTML = [
    '<div class="personal-heading"><div><p class="room-eyebrow">YOUR KIND OF JAZZ</p><h2>A little more you.</h2></div>',
    '<button type="button" id="personal-manual">Manual mix</button></div>',
    '<div class="personal-modes" id="personal-modes" aria-label="Personal listening mode"></div>',
    '<p id="personal-summary" class="personal-summary"></p>',
    '<p id="personal-status" class="personal-status" role="status" aria-live="polite"></p>',
    '<nav class="personal-nav" aria-label="Personal station tools">',
    '<button type="button" data-panel="taste" aria-pressed="true" aria-controls="panel-taste">Your taste</button>',
    '<button type="button" data-panel="moments" aria-pressed="false" aria-controls="panel-moments">Saved moments <span id="moment-count">0</span></button>',
    '<button type="button" data-panel="routine" aria-pressed="false" aria-controls="panel-routine">Rhythm of your day</button>',
    '<button type="button" data-panel="pulse" aria-pressed="false" aria-controls="panel-pulse">Watch & pulse</button>',
    '</nav>',
    '<section id="panel-taste" class="personal-panel" aria-label="Your musical taste">',
    '<div class="personal-two"><div><h3>Make it feel like you</h3><p>These choices shape the original notes, chords, and rhythms the band plays.</p>',
    '<label class="personal-field">Station name<input id="personal-name" type="text" maxlength="48" autocomplete="off"></label>',
    '<div id="personal-sliders"></div><div class="personal-actions"><button type="button" class="personal-primary" id="personal-apply">Apply my taste</button>',
    '<button type="button" id="personal-surprise">New discovery</button></div>',
    '<p class="personal-small">Each mode remembers its own taste settings and liked progressions. Changes arrive at a phrase boundary.</p></div>',
    '<div class="personal-import"><h3>Bring your favorites</h3><p>Import a CSV or JSON list from a service that permits you to use it, or add your own picks. Your list stays in this browser.</p>',
    '<label class="personal-field">Favorites file<input id="favorites-file" type="file" accept=".csv,.json,text/csv,application/json"></label>',
    '<p class="personal-small">Columns: title, artist, tags. Tags such as calm, energetic, simple, rich, sparse, or syncopated can suggest taste settings. Song names alone do not reveal their sound.</p>',
    '<form id="favorite-add" class="personal-form"><label>Song<input id="favorite-title" maxlength="200" required></label>',
    '<label>Artist<input id="favorite-artist" maxlength="200"></label><label>Feel or style tags<input id="favorite-tags" maxlength="300" placeholder="calm, piano, sparse"></label>',
    '<button type="submit">Add favorite</button></form><p id="favorites-summary" class="personal-small"></p>',
    '<ol id="favorites-preview"></ol><div class="personal-actions"><button type="button" id="favorites-suggest">Suggest taste from tags</button>',
    '<button type="button" id="favorites-clear">Clear list</button></div>',
    '<details class="personal-details"><summary>Move your taste to another device</summary><p>Export contains only your station name and five taste controls.</p>',
    '<button type="button" id="profile-export">Export taste</button><label class="personal-field">Import taste<input type="file" id="profile-import" accept=".json,application/json"></label></details>',
    '<p class="personal-small">Direct Spotify, Apple Music, and YouTube account connections are not enabled. File imports do not copy or remix recordings.</p></div></div></section>',
    '<section id="panel-moments" class="personal-panel" aria-label="Saved musical moments" hidden>',
    '<div class="personal-section-head"><div><h3>Keep the good part.</h3><p>Save up to the last 20 seconds of the music you actually heard. Replay the recording, download a WAV, or ask for more like it.</p></div>',
    '<button type="button" id="moment-save" class="personal-primary" disabled>Save this moment</button></div>',
    '<p class="personal-small">Stored on this device. Keeps the latest 12 clips, up to 64 MiB. Download anything you want to keep permanently.</p>',
    '<div id="moments-list"></div></section>',
    '<section id="panel-routine" class="personal-panel" aria-label="Daily music routines" hidden>',
    '<h3>A soundtrack for your day</h3><p>Choose when your personal modes take over. Routines run while this page is open and awake.</p>',
    '<label class="personal-check"><input type="checkbox" id="routine-enabled">Follow my daily routine</label>',
    '<div class="personal-actions"><label class="personal-field">Time zone<input id="routine-zone" type="text" spellcheck="false" placeholder="America/New_York"></label>',
    '<button type="button" id="routine-zone-save">Set time zone</button><button type="button" id="routine-resume">Resume routine now</button></div>',
    '<p id="routine-status" class="personal-small" role="status"></p><div id="routine-list"></div>',
    '<form id="routine-add" class="personal-form routine-form"><label>Routine name<input id="routine-label" maxlength="60" required placeholder="Evening wind-down"></label>',
    '<label>Start<input id="routine-start" type="time" required value="21:00"></label><label>End<input id="routine-end" type="time" required value="23:00"></label>',
    '<label>Mode<select id="routine-mode"><option value="dream">Dream</option><option value="mirror">Mirror</option><option value="complement">Complement</option><option value="discovery">Discovery</option></select></label>',
    '<fieldset id="routine-days"><legend>Days</legend></fieldset><button type="submit">Add routine</button></form>',
    '<p class="personal-small">A manual mode or mix change takes priority for one hour. For overlapping routines, the first listed wins. Overnight routines belong to the day they start. Calendar account access is not connected.</p></section>',
    '<section id="panel-pulse" class="personal-panel" aria-label="Optional heart-rate music control" hidden>',
    '<h3>Let the music move with you</h3><p>Optional heart-rate input makes small changes to pace and space. You choose the purpose; a pulse reading does not tell us your mood.</p>',
    '<div class="personal-actions"><button type="button" id="heart-connect">Connect heart-rate sensor</button><button type="button" id="heart-disconnect" disabled>Disconnect</button>',
    '<label class="personal-field">Listening purpose<select id="heart-intent"><option value="rest">Unwind</option><option value="focus">Focus</option><option value="exercise">Move</option></select></label>',
    '<label class="personal-field">Your reference pulse<input type="number" id="heart-reference" min="50" max="140" value="80"></label></div>',
    '<p id="heart-status" class="pulse-state" role="status" aria-live="polite">No sensor connected. Your chosen mix plays normally.</p>',
    '<p class="personal-small">Connect a Bluetooth device that shares the standard heart-rate service. Many smartwatches, including some Galaxy models, need a phone bridge; a direct watch connection is not guaranteed.</p>',
    '<details class="personal-details"><summary>Try the pulse simulator</summary><label class="personal-check"><input type="checkbox" id="heart-simulate">Use simulated readings</label>',
    '<label class="personal-field">Simulated pulse <output id="heart-sim-value">80 BPM</output><input id="heart-sim-bpm" type="range" min="45" max="160" value="80"></label>',
    '<p class="personal-small">Simulation is labeled throughout and never saved as sensor data.</p></details>',
    '<p class="personal-small">Pulse samples stay in memory for this visit. Disconnected, stale, or unavailable readings restore your chosen mix. Volume stays under your control.</p></section>'
  ].join('');
  for (const mode of PERSONAL_MODES) {
    const button = action('', () => chooseMode(mode));
    button.dataset.mode = mode; button.className = 'personal-mode personal-mode-' + mode;
    button.append(element('strong', PERSONAL_MODE_LABELS[mode]), element('span', descriptions[mode]));
    $('personal-modes').append(button);
  }
  for (const [key, [label, lo, hi]] of Object.entries(controlLabels)) {
    const group = element('label', undefined, 'personal-slider');
    group.htmlFor = 'taste-' + key;
    const heading = element('span', label); const output = element('output');
    output.id = 'taste-' + key + '-value'; output.htmlFor = 'taste-' + key; heading.append(output);
    const input = element('input'); input.type = 'range'; input.min = '0'; input.max = '100'; input.id = 'taste-' + key;
    input.addEventListener('input', () => { output.textContent = input.value; });
    const ends = element('span', undefined, 'slider-ends'); ends.append(element('span', lo), element('span', hi));
    group.append(heading, input, ends); $('personal-sliders').append(group);
  }
  ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].forEach((day, index) => {
    const label = element('label'), check = element('input');
    check.type = 'checkbox'; check.value = index; check.checked = true;
    label.append(check, document.createTextNode(day)); $('routine-days').append(label);
  });
  root.querySelectorAll('[data-panel]').forEach(button => button.addEventListener('click', () => {
    root.querySelectorAll('[data-panel]').forEach(tab => tab.setAttribute('aria-pressed', tab === button));
    root.querySelectorAll('.personal-panel').forEach(panel => { panel.hidden = panel.id !== 'panel-' + button.dataset.panel; });
  }));
  const editingMode = () => PERSONAL_MODES.includes(activeMode) ? activeMode : 'mirror';
  function paintDraft(profile) {
    $('personal-name').value = profile.name;
    for (const key of PERSONAL_PROFILE_FIELDS) {
      $('taste-' + key).value = profile[key]; $('taste-' + key + '-value').textContent = profile[key];
    }
  }
  function paintMode() {
    root.querySelectorAll('[data-mode]').forEach(button => button.setAttribute('aria-pressed', button.dataset.mode === activeMode));
    $('personal-manual').setAttribute('aria-pressed', activeMode === 'manual');
    const profile = state.profiles[editingMode()];
    paintDraft(profile);
    $('personal-summary').textContent = activeMode === 'manual'
      ? 'Manual mix · the band follows the controls below.'
      : PERSONAL_MODE_LABELS[activeMode] + ' · ' + profile.name + ' · ' + descriptions[activeMode];
  }
  function applySound(reason) {
    if (activeMode === 'manual') return;
    const profile = state.profiles[activeMode];
    const patch = derivePersonalMix(profile, activeMode, activeMode === 'discovery' ? discoveryBase : bridge.getSettings(), { seed: discoverySeed });
    const adjustment = pulseAdjustment();
    if (adjustment.active) {
      patch.tempo = clamp(Math.round(patch.tempo + adjustment.energyDelta * .45), 55, 180);
      patch.personality.density = clamp(patch.personality.density + adjustment.densityDelta, 0, 100);
    }
    bridge.applyMix(patch, reason || PERSONAL_MODE_LABELS[activeMode], state.likes[activeMode] || [],
      { profile: copy(profile), context: activeMode });
    appliedProfile = copy(profile); appliedMode = activeMode;
  }
  function holdRoutine() {
    if (state.routineEnabled) manualUntil = Date.now() + 3600000;
    lastRoutineKey = null;
  }
  function chooseMode(mode) {
    if (mode === 'discovery') { discoverySeed = Date.now() >>> 0; discoveryBase = bridge.getSettings(); }
    if (activeMode === 'manual' && mode !== 'manual') manualSnapshot = bridge.getSettings();
    activeMode = state.mode = mode; holdRoutine(); persist(); paintMode();
    if (mode === 'manual') { bridge.restoreManual(manualSnapshot); appliedProfile = null; appliedMode = 'manual'; }
    else applySound(PERSONAL_MODE_LABELS[mode]);
    status(mode === 'manual' ? 'Manual controls are in charge.' : 'Your ' + PERSONAL_MODE_LABELS[mode].toLowerCase() + ' mix is ready. Press Play jazz if the band is stopped.');
    paintRoutineStatus();
  }
  $('personal-manual').addEventListener('click', () => chooseMode('manual'));
  $('personal-apply').addEventListener('click', () => {
    const mode = editingMode(), profile = { name: $('personal-name').value };
    for (const key of PERSONAL_PROFILE_FIELDS) profile[key] = Number($('taste-' + key).value);
    state.profiles[mode] = validatePersonalProfile(profile);
    activeMode = state.mode = mode; holdRoutine(); const saved = persist(); paintMode(); applySound('Your taste');
    if (saved) status('Taste saved for ' + PERSONAL_MODE_LABELS[mode] + '. The band will bring it into the next phrase.');
  });
  $('personal-surprise').addEventListener('click', () => chooseMode('discovery'));
  function paintFavorites() {
    $('favorites-summary').textContent = state.favorites.length + (state.favorites.length === 1 ? ' favorite' : ' favorites') + ' on this device · explicit tags guide suggestions.';
    $('favorites-preview').replaceChildren(...state.favorites.slice(-5).map(item =>
      element('li', item.title + (item.artist ? ' — ' + item.artist : '') + (item.tags.length ? ' · ' + item.tags.join(', ') : ''))));
    $('favorites-suggest').disabled = !state.favorites.length; $('favorites-clear').disabled = !state.favorites.length;
  }
  function addFavorites(records) {
    const result = parseFavoritesImport(JSON.stringify([...state.favorites, ...records]));
    state.favorites = result.records; const saved = persist(); paintFavorites();
    if (saved) status('Favorites saved locally. Review the tags, then suggest a taste profile when you are ready.');
  }
  $('favorites-file').addEventListener('change', async event => {
    const file = event.target.files?.[0]; if (!file) return;
    try {
      if (file.size > 1048576) throw new Error('Choose a file smaller than 1 MiB.');
      const result = parseFavoritesImport(await file.text(), { format: file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json' });
      addFavorites(result.records);
      if (result.warnings.length) status(result.warnings.join(' '));
    } catch (error) { status(error.message, true); }
    finally { event.target.value = ''; }
  });
  $('favorite-add').addEventListener('submit', event => {
    event.preventDefault();
    try {
      addFavorites([{ title: $('favorite-title').value, artist: $('favorite-artist').value,
        tags: $('favorite-tags').value.split(',').map(tag => tag.trim()).filter(Boolean) }]);
      event.target.reset();
    } catch (error) { status(error.message, true); }
  });
  $('favorites-clear').addEventListener('click', () => { state.favorites = []; persist(); paintFavorites(); status('Favorites removed from this device. Your taste controls are unchanged.'); });
  $('favorites-suggest').addEventListener('click', () => {
    const mode = editingMode(), suggestion = summarizeFavoriteTags(state.favorites, state.profiles[mode]);
    if (suggestion.evidenceCount) paintDraft(suggestion.profile);
    status(suggestion.explanation + (suggestion.evidenceCount ? ' Review the controls and press Apply my taste.' : ''));
  });
  function downloadText(text, name) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = element('a'); link.href = url; link.download = name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $('profile-export').addEventListener('click', () => downloadText(exportPersonalProfile(state.profiles[editingMode()]), 'DoodleJazz-Taste.json'));
  $('profile-import').addEventListener('change', async event => {
    try {
      const file = event.target.files?.[0]; if (!file) return;
      if (file.size > 16384) throw new Error('This taste file is too large.');
      paintDraft(importPersonalProfile(await file.text()));
      status('Taste imported. Review it and press Apply my taste.');
    } catch (error) { status(error.message, true); }
    finally { event.target.value = ''; }
  });
  function stopReplay() {
    replayAudio?.pause(); replayAudio = null;
    if (replayUrl) URL.revokeObjectURL(replayUrl); replayUrl = null;
  }
  async function refreshMoments() {
    try {
      const records = await listMoments(); $('moment-count').textContent = records.length;
      const list = $('moments-list'); list.replaceChildren();
      if (!records.length) list.append(element('p', 'Your first good part is waiting. Start the band, let it play, and save a moment.', 'personal-empty'));
      for (const item of records) {
        const row = element('article', undefined, 'moment-card');
        const info = element('div'); info.append(element('h4', item.name),
          element('p', Math.round(item.duration) + ' sec · ' + new Date(item.createdAt).toLocaleString() + ' · ' + item.context, 'personal-small'));
        const controls = element('div', undefined, 'personal-actions');
        controls.append(action('Replay', async () => {
          try {
            const record = await getMoment(item.id); stopReplay(); await bridge.pause();
            replayUrl = URL.createObjectURL(record.audio); replayAudio = element('audio');
            replayAudio.controls = true; replayAudio.src = replayUrl; replayAudio.preload = 'auto';
            list.querySelectorAll('audio').forEach(audio => audio.remove()); row.append(replayAudio);
            await replayAudio.play(); status('Playing the saved recording. Press Play jazz to return to the live band.');
          } catch (error) { status(error.message, true); }
        }), action('More like this', () => {
          stopReplay(); holdRoutine();
          if (item.profile && PERSONAL_MODES.includes(item.context)) {
            activeMode = state.mode = item.context; state.profiles[activeMode] = validatePersonalProfile(item.profile);
            discoverySeed = Date.now() >>> 0; persist(); paintMode(); applySound('More like your saved moment');
          } else {
            activeMode = state.mode = 'manual'; paintMode(); persist();
            bridge.applyMix(item.settings, 'More like your saved moment');
          }
          status('A fresh variation is ready. Press Play jazz to hear it; Replay plays the exact recording.');
        }), action('Download WAV', () => void downloadMoment(item.id).catch(error => status(error.message, true))),
        action('Delete', async () => {
          try { stopReplay(); await deleteMoment(item.id); await refreshMoments(); status('Moment deleted from this device.'); }
          catch (error) { status(error.message, true); }
        }));
        row.append(info, controls); list.append(row);
      }
    } catch (error) { $('moments-list').replaceChildren(element('p', error.message, 'personal-small')); }
  }
  async function saveMoment() {
    if (saving) return false;
    saving = true; paintCapture();
    try {
      const result = await bridge.capture({ name: bridge.getTrackName() || state.profiles[editingMode()].name,
        profile: appliedProfile, context: appliedMode });
      await refreshMoments();
      status('Saved ' + Math.round(result.duration) + ' seconds of the music you heard.' + (result.removed.length ? ' The oldest clip was retired to keep storage bounded.' : ''));
      return true;
    } catch (error) { status(error.message || 'This moment could not be saved.', true); return false; }
    finally { saving = false; paintCapture(); }
  }
  function paintCapture() { $('moment-save').disabled = playbackState !== 'playing' || !captureReady || saving; }
  $('moment-save').addEventListener('click', () => void saveMoment());
  function paintRoutineStatus() {
    if (!state.routineEnabled) $('routine-status').textContent = 'Routine is off. Your selected mode stays in charge.';
    else if (manualUntil > Date.now()) $('routine-status').textContent = 'Manual choice until ' + new Date(manualUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + '. Resume the routine whenever you like.';
    else $('routine-status').textContent = activeRoutine ? activeRoutine.label + ' · ' + activeRoutine.reason : 'No routine is active. Your selected mode is playing.';
  }
  function routineTick(force = false) {
    const next = state.routineEnabled && manualUntil <= Date.now() ? getActiveRoutine(state.routines, new Date(), state.timeZone) : null;
    activeRoutine = next;
    const key = next ? next.id + ':' + next.mode : null;
    if ((key !== lastRoutineKey || force) && manualUntil <= Date.now()) {
      const nextMode = next?.mode ?? state.mode;
      if (nextMode !== activeMode || force && next) {
        activeMode = nextMode; paintMode();
        if (activeMode === 'manual') {
          bridge.restoreManual(manualSnapshot); appliedProfile = null; appliedMode = 'manual';
        }
        else applySound(next ? next.label : 'Your selected mode');
      }
    }
    lastRoutineKey = key; paintRoutineStatus();
  }
  function paintRoutines() {
    $('routine-enabled').checked = state.routineEnabled; $('routine-zone').value = state.timeZone;
    $('routine-list').replaceChildren(...state.routines.map(routine => {
      const row = element('div', undefined, 'routine-row');
      const days = routine.days.map(day => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]).join(', ');
      row.append(element('p', routine.label + ' · ' + routine.start + '–' + routine.end + ' · ' + PERSONAL_MODE_LABELS[routine.mode] + ' · ' + days),
        action('Remove', () => {
          state.routines = state.routines.filter(item => item.id !== routine.id); persist(); paintRoutines(); routineTick(true);
        }));
      return row;
    }));
  }
  $('routine-enabled').addEventListener('change', () => {
    state.routineEnabled = $('routine-enabled').checked; manualUntil = 0; persist(); routineTick(true);
  });
  $('routine-resume').addEventListener('click', () => { manualUntil = 0; routineTick(true); status('Your routine can take over at the next phrase.'); });
  $('routine-zone-save').addEventListener('click', () => {
    if (!validTimeZone($('routine-zone').value.trim())) { status('Enter a valid time zone, such as America/New_York.', true); return; }
    state.timeZone = $('routine-zone').value.trim(); persist(); routineTick(true); status('Routine time zone saved.');
  });
  $('routine-add').addEventListener('submit', event => {
    event.preventDefault();
    try {
      state.routines = validateRoutines([...state.routines, { id: crypto.randomUUID(), enabled: true,
        label: $('routine-label').value, start: $('routine-start').value, end: $('routine-end').value, mode: $('routine-mode').value,
        days: Array.from($('routine-days').querySelectorAll('input:checked'), input => Number(input.value)) }]);
      persist(); paintRoutines(); routineTick(true); $('routine-label').value = ''; status('Routine saved on this device.');
    } catch (error) { status(error.message, true); }
  });
  function pulseAdjustment() {
    return heartMusicAdjustment(heartReadings, { now: Date.now(), connected: heartConnected,
      enabled: heartSource !== 'off', intent: state.intent, referenceBpm: Number($('heart-reference').value) || 80 });
  }
  function pulseTick(force = false) {
    if (heartSource === 'simulated') {
      heartReadings.push({ bpm: Number($('heart-sim-bpm').value), timestamp: Date.now(), contact: true });
      heartReadings = heartReadings.slice(-18);
    }
    const adjustment = pulseAdjustment();
    const sourceLabel = heartSource === 'simulated' ? 'SIMULATED' : 'LIVE SENSOR';
    $('heart-status').textContent = heartSource === 'off' ? (sensor.supported
      ? 'No sensor connected. Your chosen mix plays normally.'
      : 'This browser cannot connect a Bluetooth heart-rate sensor. You can still use every music mode or try the simulator.')
      : adjustment.active ? sourceLabel + ' · ' + adjustment.bpm + ' BPM smoothed · ' + (activeMode === 'manual' ? 'Choose a personal mode to adapt the band.' : adjustment.reason)
      : sourceLabel + ' · ' + adjustment.reason + ' Your chosen mix plays normally.';
    $('heart-status').dataset.source = heartSource;
    const key = [adjustment.active, adjustment.energyDelta, adjustment.densityDelta].join(':');
    const staleTransition = !adjustment.active && lastPulseKey.startsWith('true:');
    if (activeMode !== 'manual' && key !== lastPulseKey && (force || staleTransition || Date.now() - lastPulseApply >= 30000)) {
      lastPulseApply = Date.now(); lastPulseKey = key; applySound(adjustment.active ? 'Your pulse-aware mix' : 'Your chosen mix');
    }
  }
  const sensor = createHeartSensor({
    onReading(reading) { heartReadings.push(reading); heartReadings = heartReadings.slice(-30); pulseTick(); },
    onState(next) {
      if (heartSource === 'bluetooth') heartConnected = next.status === 'connected';
      $('heart-disconnect').disabled = next.status !== 'connected';
      if (next.status === 'disconnected' && heartSource === 'bluetooth') { heartSource = 'off'; heartReadings = []; pulseTick(true); }
      if (next.status === 'unsupported') $('heart-connect').disabled = true;
      if (next.error) status(next.error, true);
    }
  });
  $('heart-connect').disabled = !sensor.supported;
  if (!sensor.supported) $('heart-status').textContent = 'This browser cannot connect a Bluetooth heart-rate sensor. You can still use every music mode or try the simulator.';
  $('heart-connect').addEventListener('click', async () => {
    const revision = ++heartSourceRevision;
    $('heart-simulate').checked = false; heartSource = 'bluetooth'; heartReadings = [];
    try { await sensor.connect(); if (revision === heartSourceRevision) pulseTick(true); }
    catch (error) {
      if (revision !== heartSourceRevision) return;
      heartSource = 'off'; heartConnected = false; pulseTick(true); status(error.message || 'No heart-rate sensor connected.', true);
    }
  });
  $('heart-disconnect').addEventListener('click', () => {
    heartSourceRevision++; sensor.disconnect(); heartSource = 'off'; heartConnected = false; heartReadings = []; pulseTick(true);
  });
  $('heart-simulate').addEventListener('change', () => {
    heartSourceRevision++;
    sensor.disconnect(); heartReadings = []; heartSource = $('heart-simulate').checked ? 'simulated' : 'off';
    heartConnected = heartSource === 'simulated'; pulseTick(true);
  });
  $('heart-sim-bpm').addEventListener('input', () => { $('heart-sim-value').textContent = $('heart-sim-bpm').value + ' BPM'; });
  $('heart-intent').value = state.intent;
  $('heart-intent').addEventListener('change', () => { state.intent = $('heart-intent').value; persist(); pulseTick(true); });
  $('heart-reference').addEventListener('change', () => { $('heart-reference').value = clamp(Number($('heart-reference').value) || 80, 50, 140); pulseTick(true); });
  paintMode(); paintFavorites(); paintRoutines(); void refreshMoments();
  if (activeMode !== 'manual') applySound(PERSONAL_MODE_LABELS[activeMode]);
  routineTick();
  const timer = setInterval(() => { routineTick(); pulseTick(); }, 5000);
  const visibility = () => { if (!document.hidden) { routineTick(); pulseTick(); } };
  document.addEventListener('visibilitychange', visibility);
  return {
    get mode() { return activeMode; },
    onPlaybackState(next) { playbackState = next; if (next === 'playing') stopReplay(); paintCapture(); },
    onCaptureReady(ready) { captureReady = ready; paintCapture(); },
    manualChange(settings = bridge.getSettings()) {
      manualSnapshot = copy(settings);
      holdRoutine();
      if (activeMode !== 'manual') {
        activeMode = state.mode = 'manual'; appliedProfile = null; appliedMode = 'manual';
        persist(); paintMode();
      }
      paintRoutineStatus();
    },
    async onLike(target, contextMode = activeMode) {
      if (!PERSONAL_MODES.includes(contextMode)) return false;
      const likes = state.likes[contextMode] ||= [];
      const chords = validateJazzProgression(target.chords);
      const key = JSON.stringify([target.style, target.tonic, chords]);
      const prior = likes.find(item => JSON.stringify([item.style, item.tonic, item.chords]) === key);
      if (prior) prior.weight = Math.min(100, prior.weight + 1);
      else likes.unshift({ style: target.style, tonic: target.tonic, chords, weight: 1 });
      state.likes[contextMode] = likes.slice(0, 32);
      const saved = persist();
      if (contextMode === activeMode) bridge.setContextLikes(state.likes[contextMode]);
      if (saved) status('Progression saved for ' + PERSONAL_MODE_LABELS[contextMode] + '.');
      return true;
    },
    saveMoment,
    destroy() { clearInterval(timer); document.removeEventListener('visibilitychange', visibility); sensor.disconnect(); stopReplay(); }
  };
}
