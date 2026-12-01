// SPDX-License-Identifier: GPL-3.0-only
import { DJ_NOTES, DJ_STYLES, DJRandom, djClamp, djMakeBank } from './jazz-core.mjs?v=17';
import { genreMeter } from './jazz-genres.mjs?v=2';
import { loadJazzRecordings } from './jazz-acoustic.mjs?v=3';
import { JAZZ_MAX_VOLUME, JAZZ_MOODS, JAZZ_OPENING_MIX_FIELDS, JAZZ_PART_STYLE_FIELDS, JAZZ_SHUFFLE_FIELDS, JAZZ_SHUFFLE_MODES,
  djShuffleSettings, djTimeSeed, jazzCurrentMoodMix, jazzInstrumentGenres, jazzMood, jazzMoodStationFits,
  jazzShuffleMinutes, jazzStageGenre, jazzStageTitle } from './jazz-settings.mjs?v=13';
import { makeJazzSettingsLink, readJazzSettingsLink } from './jazz-share.mjs?v=9';
import { makeJazzStationLink, readJazzStationLink } from './jazz-station-link.mjs?v=8';
import { createJazzStations } from './jazz-stations.mjs?v=10';
import { createJazzBandUI } from './jazz-band-ui.mjs?v=13';
import { createJazzAnnouncer, createJazzVoiceSettings } from './jazz-announcer.mjs?v=7';
import { createJazzBroadcast } from './jazz-broadcast.mjs?v=4';
import { makeJazzScatBank } from './jazz-scat.mjs';
import { createJazzSheetMusic } from './jazz-sheet-music.mjs?v=6';
import { parseJazzDotVoice } from './jazz-dot-voices.mjs';
import { JAZZ_DEFAULT_SETTINGS, validateJazzArrangement } from './jazz-radio-contract.mjs?v=6';
import { chordReceipt, encodeJazzWave, loadLearnedProgressions, loadSavedGroove, readLegacyProgressions, savePassage, showPassages } from './jazz-library.mjs?v=9';
import { createListenerCounter } from './listener-analytics.mjs';
import { BEATMAP_BYTE_LIMIT } from './beatmap/band-beatmap.mjs';
import { prepareBeatmap } from './beatmap/render-request.mjs?v=9';
import { loadBeatmapProjects } from './beatmap/live-project.mjs';

void (async () => {
  const $ = id => document.getElementById(id), storageKey = 'doodle-jazz-browser-v1';
  const parts = ['piano', 'bass', 'drums'];
  const guestPlayers = [['tenor-sax', 'sax'], ['scat-singer', 'singer']];
  const leadSwitches = [['piano-solos', 'pianoSolos'], ['bass-solos', 'bassSolos'], ['drum-fills', 'drumFills'], ...guestPlayers];
  const soloLabels = { sax: 'Tenor sax solo', piano: 'Piano solo', bass: 'Bass solo', scat: 'Scat solo' };
  const leadLabels = { scat: 'Scat singer', bass: 'Bass reply' };
  const pianoPhrases = { call: 'Piano call', repeat: 'Piano repeats', answer: 'Piano reply', cadence: 'Piano cadence' };
  const chordCells = Array.from({ length: 8 }, () => $('chord-trail').appendChild(document.createElement('li')));
  const defaults = { ...JAZZ_DEFAULT_SETTINGS, sax: true, volume: 45, muted: false, night: false, neverStop: false,
    voice: true, mood: 'balanced', shuffleMinutes: 0, shuffleMode: 'random', shuffleKey: false, shuffleMeter: false,
    trackMutes: { piano: false, bass: false, drums: false } };
  const prefs = { ...defaults, trackMutes: { ...defaults.trackMutes } };
  let favoriteProgressions = readLegacyProgressions();
  let grooveMemory = [], grooveMemoryRevision = 0, grooveMemoryReady = Promise.resolve();
  let assignments = {};
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey));
    if (stored && typeof stored === 'object') {
      if (Object.hasOwn(DJ_STYLES, stored.style)) prefs.style = stored.style;
      for (const [id, lo, hi] of [['tempo',55,180],['swing',50,72],['volume',0,JAZZ_MAX_VOLUME],['room',0,100],['piano',0,100],['bass',0,100],['drums',0,100]]) {
        if (Number.isFinite(stored[id])) prefs[id] = Math.round(djClamp(stored[id], lo, hi));
      }
      for (const id of ['muted', 'night', 'neverStop', 'voice', 'shuffleKey', 'shuffleMeter']) if (typeof stored[id] === 'boolean') prefs[id] = stored[id];
      prefs.shuffleMinutes = jazzShuffleMinutes(stored.shuffleMinutes, prefs.neverStop);
      if (JAZZ_SHUFFLE_MODES.includes(stored.shuffleMode)) prefs.shuffleMode = stored.shuffleMode;
      prefs.mood = jazzMood(stored.mood);
      for (const id of parts) if (typeof stored.trackMutes?.[id] === 'boolean') prefs.trackMutes[id] = stored.trackMutes[id];
      Object.assign(prefs, validateJazzArrangement({ sax: defaults.sax, ...stored }));
    }
  } catch (_) { /* Playback also works when browser storage is unavailable. */ }
  let sharedStation, sharedSource, invalidSettingsLink = false;
  try {
    sharedStation = await readJazzStationLink(location.href);
    const shared = sharedStation?.settings ?? readJazzSettingsLink(location.href);
    if (shared) {
      const { drumSource, ...settings } = shared;
      sharedSource = drumSource;
      Object.assign(prefs, settings);
    }
    if (sharedStation) favoriteProgressions = sharedStation.progressions;
  } catch { invalidSettingsLink = true; }
  let activeStation = sharedStation;
  let openingSeed = djTimeSeed();
  let nextMixedStation = true;
  try {
    const stored = sharedStation ? null : JSON.parse(localStorage.getItem('jazz-player-voices'));
    if (stored) for (const part of parts) if (stored[part]) assignments[part] = parseJazzDotVoice(stored[part]);
  } catch {}
  const save = () => { if (!sharedSource) try { localStorage.setItem(storageKey, JSON.stringify(prefs)); } catch {} };
  const openingOverrides = new Set();
  let context = null, node = null, master = null, wet = null, analyser = null, bank = null;
  let recordings = {}, scatBank;
  let state = 'idle', busy = false, sessionToken = 0, meterData;
  const listenerCounter = createListenerCounter(() =>
    state === 'playing' && context?.state === 'running' && !prefs.muted && prefs.volume > 0 && outputRms() > 0.00003);
  let pendingChange = false;
  let lastInfo = null;
  let pendingShuffle = null, previousSettings = null, announceScene = null;
  let nextShuffleAt, capturePending = false, chordHistory = [];
  const drumSourceKey = 'doodle-jazz-drum-source-v1';
  let drumSelection = { beatmap: null, beatmapRevision: 0 };
  const sheetMusic = createJazzSheetMusic();
  const voiceSettings = createJazzVoiceSettings();
  const announcer = createJazzAnnouncer({
    getContext: () => state === 'playing' ? context : null,
    volume: preview => (preview || prefs.voice) && !prefs.muted ? prefs.volume * voiceSettings.volume / 10000 : 0,
    selectedVoice: () => voiceSettings.voice,
    signoff: () => voiceSettings.signoff,
    onStatus(message, speaking) {
      $('voice-status').textContent = message;
      $('announce-preview').disabled = speaking;
      broadcast.speaking(speaking);
      updateLiveLabel();
      const holding = announcer.holds(context);
      sheetMusic.state(holding ? 'paused' : state);
      if (holding) $('signal').value = 0;
    },
    onResumeFailure() {
      paintState('paused');
      notice('Press Resume jazz to continue after the announcement.');
    }
  });
  const broadcast = createJazzBroadcast({ announcer, settings: voiceSettings,
    enabled: () => state === 'playing' && prefs.voice && !prefs.muted && prefs.volume > 0 && voiceSettings.volume > 0 });
  const getStation = () => ({
    info: lastInfo,
    beatmap: Boolean(drumSelection.beatmap || lastInfo?.rememberedGrooveId),
    learning: { patterns: favoriteProgressions.length }
  });
  const band = createJazzBandUI({
    getSettings: () => prefs,
    getStation,
    changeSettings(patch) {
      if (!node && Object.hasOwn(patch, 'beatsPerBar')) openingOverrides.add('beatsPerBar');
      if (!node && JAZZ_PART_STYLE_FIELDS.some(field => Object.hasOwn(patch, field))) openingOverrides.add('style');
      if (Object.hasOwn(patch, 'beatPattern')) selectBandDrums();
      Object.assign(prefs, validateJazzArrangement({ ...prefs, ...patch }));
      paintPrefs();
      save();
      composition(patch);
    }
  });
  function playbackBank() {
    scatBank ??= makeJazzScatBank(bank.rate);
    const voices = { ...bank, scat: scatBank, sax: recordings.sax ?? bank.accordion };
    for (const part of ['piano', 'bass']) if (!assignments[part] && recordings[part]) voices[part] = recordings[part];
    if (!assignments.drums && recordings.drums) voices.drumKit = recordings.drums;
    if (assignments.piano) delete voices.accordion;
    return voices;
  }
  function prepareBank(voices) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./jazz-voice-worker.mjs?v=3', import.meta.url), { type: 'module' });
      const timer = setTimeout(() => finish(null, 'The sound took too long to prepare. Try a simpler sound.'), 20000);
      function finish(result, error) {
        clearTimeout(timer);
        worker.terminate();
        if (error) reject(new Error(error));
        else resolve(result);
      }
      worker.onmessage = ({ data }) => finish(data.bank, data.error);
      worker.onerror = () => finish(null, 'This browser could not prepare the Dot Wave sound.');
      worker.postMessage(voices);
    });
  }
  function paintBand() {
    band.paint(getStation(), prefs, state === 'starting');
  }

  async function openSavedDrums() {
    let source = sharedSource;
    if (!source) try { source = localStorage.getItem(drumSourceKey); } catch {}
    if (source !== 'beatmap') return;
    const { draft, applied } = loadBeatmapProjects();
    const choices = [
      draft && { project: draft, program: draft.editor?.jazzProgram === true },
      applied, { project: null, program: false }
    ];
    for (const option of choices) if (option) {
      try {
        const map = await prepareBeatmap({ action: 'band', ...option });
        if (!drumSelection.beatmapRevision) {
          drumSelection = { beatmap: map, beatmapRevision: 1 };
          paintBand();
        }
        return;
      } catch {}
    }
  }

  function selectBandDrums() {
    if (!drumSelection.beatmap && !lastInfo?.rememberedGrooveId) return;
    drumSelection = { beatmap: null, beatmapRevision: drumSelection.beatmapRevision + 1 };
    if (!sharedSource) try { localStorage.setItem(drumSourceKey, 'band'); } catch {}
    node?.port.postMessage(drumSelection);
  }
  async function prepareSavedDrums(id, groove) {
    const map = await prepareBeatmap({ action: 'band', project: groove.project, program: groove.program });
    return { id, map, startIndex: groove.startIndex };
  }

  async function prepareGrooveMemory(progressions, revision) {
    const choices = [], existing = new Map(grooveMemory.map(source => [source.id, source]));
    const ids = [...new Set(progressions.map(entry => entry.grooveId).filter(Boolean))].slice(0, 4);
    let bytes = 0;
    for (const id of ids) {
      try {
        let source = existing.get(id);
        if (!source) {
          const groove = await loadSavedGroove(id);
          if (groove) source = await prepareSavedDrums(id, groove);
        }
        if (revision !== grooveMemoryRevision) return;
        if (!source) continue;
        const size = source.map.samples.reduce((sum, sample) => sum + sample.byteLength, 0);
        if (bytes + size > BEATMAP_BYTE_LIMIT) continue;
        bytes += size;
        choices.push(source);
      } catch { /* An unavailable groove does not prevent the other favorites from playing. */ }
    }
    if (revision !== grooveMemoryRevision) return;
    grooveMemory = choices;
    node?.port.postMessage({ grooveMemory });
  }

  function learn(progressions, favorite) {
    if (activeStation) {
      if (!favorite) return;
      const matches = entry => entry.style === favorite.style && entry.tonic === favorite.tonic &&
        entry.chords.length === favorite.chords.length &&
        entry.chords.every((chord, i) => chord.root === favorite.chords[i].root && chord.quality === favorite.chords[i].quality);
      const previous = favoriteProgressions.find(matches);
      const next = { ...favorite, weight: Math.min(100, (previous?.weight ?? 0) + 1) };
      favoriteProgressions = [next, ...favoriteProgressions.filter(entry => entry !== previous)].slice(0, 32);
    } else favoriteProgressions = progressions;
    node?.port.postMessage({ composition: { favoriteProgressions } });
    grooveMemoryReady = prepareGrooveMemory(favoriteProgressions, ++grooveMemoryRevision);
    paintBand();
  }

  async function playSavedGroove(entry) {
    const groove = entry.receipt.groove, token = sessionToken;
    const startup = play({ savedGroove: true }); // Resume from the button gesture before waiting for the drum renderer.
    const source = grooveMemory.find(selection => selection.id === entry.id) || await prepareSavedDrums(entry.id, groove);
    await startup;
    if (!node || token !== sessionToken || state !== 'playing') throw new Error('Start Jazz to play this groove with the band.');
    const anchor = entry.receipt.chords[4];
    const tonic = entry.progression?.tonic ?? DJ_NOTES.indexOf(anchor.key.split(' ')[0]);
    const progression = { style: anchor.style, tonic, chords: entry.receipt.chords.map(({ root, quality }) => ({ root, quality })) };
    const beatOnly = entry.receipt.rhythmOnly === true;
    const arrangement = validateJazzArrangement({ ...groove, beatOnly, phraseBars: 8, keyRoot: progression.tonic,
      favorLikes: prefs.favorLikes });
    Object.assign(prefs, { style: progression.style, tempo: groove.tempo, swing: Math.round(groove.swing * 100),
      ...arrangement });
    paintPrefs();
    save();
    pendingShuffle = null;
    announceScene = null;
    paintShuffle();
    node.port.postMessage({ playGroove: { source, progression, tempo: groove.tempo, swing: groove.swing,
      ...arrangement } });
    $('library-status').textContent = `${groove.project.name} starts on the next bar.`;
  }
  function bandAnnouncement(info, previous, scene) {
    if (!prefs.voice || !previous) return [];
    const changes = ['pianoStyle', 'bassStyle', 'drumStyle'];
    const lines = changes.flatMap((field, index) => {
      if ((index === 2 && info.beatmapName) || (index !== 2 && info.beatOnly)) return [];
      if (info[field] === previous?.[field] && !(index === 2 && previous?.beatmapName)) return [];
      return [parts[index] + ' switches to ' + DJ_STYLES[info[field]].label + '.'];
    });
    if (scene?.station?.name) lines.unshift('You’re tuned to ' + scene.station.name + '.');
    else if (scene || info.style !== previous.style) lines.unshift('Now playing ' + $('track-name').textContent + '.');
    if (info.beatOnly && !previous?.beatOnly) lines.unshift('Here comes a drum break.');
    if (info.beatsPerBar !== previous?.beatsPerBar) lines.push(info.beatsPerBar + ' beats per bar.');
    if (info.phraseBars !== previous?.phraseBars) lines.push((info.phraseBars === 'genre' ? info.bars : info.phraseBars) + ' bars per phrase.');
    if (!info.beatOnly && (scene || info.keyRoot !== previous?.keyRoot)) lines.push('The key is ' + info.key.replace('♭', ' flat') + '.');
    if (info.singer !== previous.singer && !info.beatOnly) lines.push(info.singer ? 'Our scat singer joins the band.' : 'The singer is taking five.');
    if (!info.beatOnly && (info.sax !== previous.sax || info.sax && previous.beatOnly)) {
      lines.push(info.sax ? 'The tenor sax joins the band.' : 'The sax is taking five.');
    }
    if (scene) lines.push('The tempo is ' + prefs.tempo + ' beats per minute.');
    return lines;
  }
  function paintKeepsakes() {
    const haveChord = state === 'playing' && chordHistory.length > 0;
    const like = $('dig-this');
    like.disabled = !haveChord || chordHistory.length < 5 || capturePending;
    like.title = capturePending ? 'Saving the groove…' : like.disabled
      ? 'Play four chords to save a groove' : 'Save the recording, sheet music, and tabs';
    const recent = lastInfo?.beatOnly ? [] : chordHistory;
    for (const [index, cell] of chordCells.entries()) {
      const chord = recent[index]?.chord;
      cell.textContent = chord ?? '—';
      if (chord) cell.removeAttribute('aria-hidden'); else cell.setAttribute('aria-hidden', 'true');
      if (chord && index === recent.length - 1) cell.setAttribute('aria-current', 'true'); else cell.removeAttribute('aria-current');
    }
  }
  async function keepPassage({ chords, groove, score, samples, sampleRate }) {
    const receipt = chordReceipt(chords, sampleRate);
    if (groove) receipt.groove = groove;
    const audio = encodeJazzWave(samples, sampleRate);
    try {
      const anchor = chords[4];
      if (anchor.beatOnly) Object.assign(receipt, { rhythmOnly: true, tonic: anchor.tonic });
      const matches = chord => !chord.beatOnly && chord.style === anchor.style && chord.tonic === anchor.tonic && chord.set === anchor.set;
      let from = 4, to = 5;
      while (from > 0 && matches(chords[from - 1])) from--;
      while (to < chords.length && matches(chords[to])) to++;
      const candidate = anchor.beatOnly ? null : {
        style: anchor.style, tonic: anchor.tonic,
        chords: (groove ? chords : chords.slice(from, to)).map(({ root, quality }) => ({ root, quality }))
      };
      const { entry, progressions } = await savePassage(receipt, audio, candidate, score);
      learn(progressions, entry.progression);
      notice('Saved the recording, sheet music, and tabs' + (groove ? ' with the beatMAP.' : '.'));
      void showPassages(playSavedGroove);
    } catch (error) {
      notice(error.message || 'This passage could not be saved in your browser.', true);
    } finally {
      capturePending = false;
      paintKeepsakes();
      paintBand();
    }
  }
  function notice(text, error = false) { $('status').textContent = text; $('status').classList.toggle('error', error); }
  function updateLiveLabel() {
    $('live-label').textContent = state === 'playing' ? (announcer.holds(context) ? 'ON THE MIC' : 'ON & ON')
      : state === 'paused' ? 'TAKING FIVE' : state === 'starting' ? 'TUNING UP' : 'TAKE A SEAT';
  }
  function paintShuffle() {
    $('shuffle-settings').disabled = state === 'starting' || Boolean(pendingShuffle);
  }
  function paintLeadSwitches() {
    for (const [id, field] of leadSwitches) {
      $(id).checked = prefs[field];
      $(id).disabled = prefs.beatOnly && field !== 'drumFills';
    }
    $('sax-solo').disabled = state !== 'playing' || !prefs.sax || prefs.beatOnly;
  }
  function setShuffleDeadline(seconds = lastInfo?.seconds ?? 0) {
    nextShuffleAt = prefs.shuffleMinutes ? seconds + prefs.shuffleMinutes * 60 : Infinity;
  }
  function paintState(next) {
    const changed = state !== next;
    state = next;
    sheetMusic.state(announcer.holds(context) && next === 'playing' ? 'paused' : next);
    const playing = next === 'playing';
    if (changed) {
      if (playing) listenerCounter?.start();
      else listenerCounter?.stop();
    }
    document.body.classList.toggle('playing', playing);
    document.body.dataset.audioState = next;
    $('play-text').textContent = playing ? 'Pause jazz' : next === 'starting' ? 'Warming up…' : next === 'paused' ? 'Resume jazz' : 'Play jazz';
    $('play').setAttribute('aria-label', $('play-text').textContent);
    $('play-icon').innerHTML = playing ? '<path d="M5 3h3v14H5Zm7 0h3v14h-3Z"/>' : '<path d="M5 2.7L17 10 5 17.3Z"/>';
    $('play').disabled = next === 'starting' || playing && prefs.neverStop;
    $('stop').disabled = next === 'idle' || prefs.neverStop;
    updateLiveLabel();
    paintShuffle();
    paintLeadSwitches();
    if (!playing) { $('signal').value = 0; document.querySelectorAll('.beat-dots i').forEach(e => e.classList.remove('active')); }
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : next === 'paused' ? 'paused' : 'none';
    paintBand();
    paintKeepsakes();
  }
  function paintPrefs() {
    for (const id of ['volume', 'tempo', 'swing', 'room', 'piano', 'bass', 'drums']) $(id).value = prefs[id];
    for (const id of ['volume', 'swing', 'room', 'piano', 'bass', 'drums']) $(id + '-value').textContent = prefs[id] + '%';
    $('tempo-value').textContent = prefs.tempo + ' BPM';
    $('tempo').setAttribute('aria-valuetext', prefs.tempo + ' beats per minute');
    document.documentElement.classList.toggle('night', prefs.night);
    $('night').setAttribute('aria-pressed', prefs.night);
    $('mute').setAttribute('aria-pressed', prefs.muted);
    $('mute').setAttribute('aria-label', prefs.muted ? 'Unmute jazz' : 'Mute jazz');
    $('never-stop').setAttribute('aria-pressed', prefs.neverStop);
    $('never-stop-status').textContent = prefs.neverStop ? 'Playback locked' : '';
    $('shuffle-interval').value = prefs.shuffleMinutes;
    $('shuffle-mode').value = prefs.shuffleMode;
    $('shuffle-mode').disabled = !prefs.shuffleMinutes;
    $('mood').value = prefs.mood;
    $('shuffle-key').checked = prefs.shuffleKey;
    $('shuffle-meter').checked = prefs.shuffleMeter;
    paintLeadSwitches();
    $('voice-updates').checked = prefs.voice;
    paintBand();
    document.querySelectorAll('[data-mute]').forEach(e => {
      const role = e.dataset.mute, muted = prefs.trackMutes[role];
      e.setAttribute('aria-pressed', muted); e.setAttribute('aria-label', (muted ? 'Unmute ' : 'Mute ') + role);
      e.title = e.getAttribute('aria-label'); e.textContent = muted ? 'Unmute' : 'Mute';
    });
    if (!context) {
      paintStage(prefs, activeStation?.seed ?? openingSeed);
      const pianoStyle = prefs.pianoStyle === 'genre' ? prefs.style : prefs.pianoStyle;
      const keyboard = pianoStyle === 'polka' && !assignments.piano ? 'Accordion' : 'Piano';
      $('track-info').textContent = prefs.beatOnly ? 'Drums' : [keyboard, 'upright bass', 'drums',
        ...(prefs.sax ? ['tenor sax'] : []), ...(prefs.singer ? ['scat singer'] : [])].join(' · ');
      $('chord').textContent = '—';
      $('phrase-cue').hidden = true;
    }
  }
  function paintStage(settings, seed = settings.seed) {
    const genre = jazzStageGenre(settings), title = settings.namedTitle || jazzStageTitle(settings, seed);
    if ($('player').dataset.genre !== genre) $('player').dataset.genre = genre;
    if ($('track-name').textContent !== title) $('track-name').textContent = title;
    const name = title.slice(0, 48).trimEnd();
    if ($('station-name').placeholder !== name) $('station-name').placeholder = name;
  }
  function sendLevels() {
    const levels = {};
    for (const role of ['piano', 'bass', 'drums']) levels[role] = prefs.trackMutes[role] ? 0 : prefs[role] / 100;
    node?.port.postMessage({ levels });
  }
  function masterVolume() {
    const volume = prefs.volume / 100;
    const level = volume <= 1 ? Math.pow(volume, 1.7) : volume;
    if (context && master) master.gain.setTargetAtTime(prefs.muted ? 0 : level * 1.25, context.currentTime, 0.025);
    if (prefs.muted || !prefs.volume) announcer.cancel();
  }
  function composition(change) {
    node?.port.postMessage({ composition: change });
    if (node) { pendingChange = true; notice('The trio will pick up your changes on the next bar.'); }
  }
  function makeRoom(ctx) {
    const length = Math.floor(ctx.sampleRate * 1.05), impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    const rng = new DJRandom(31415);
    for (let channel = 0; channel < 2; channel++) {
      const samples = impulse.getChannelData(channel); let smooth = 0;
      for (let i = 0; i < length; i++) {
        smooth += ((rng.next() * 2 - 1) - smooth) * 0.45;
        samples[i] = smooth * Math.pow(1 - i / length, 3.5) * (i < ctx.sampleRate * 0.015 ? i / (ctx.sampleRate * 0.015) : 1);
      }
    }
    const convolver = ctx.createConvolver(); convolver.buffer = impulse; return convolver;
  }
  function receive(info, token) {
    if (token !== sessionToken || !context) return;
    if (info.grooveError) { $('library-status').textContent = info.grooveError; return; }
    if (info.beatmapError) { notice(info.beatmapError, true); return; }
    if (info.sceneApplied) {
      if (info.sceneApplied === pendingShuffle?.id) {
        const { station, bandDrumRevision, label } = pendingShuffle;
        announceScene = pendingShuffle;
        pendingShuffle = null; pendingChange = false;
        if (station) applyStation(station, bandDrumRevision);
        paintShuffle();
        wet?.gain.setTargetAtTime(prefs.room / 100 * 0.45, context.currentTime, 0.12);
        notice(station ? label + ' is on the air.' : 'The trio has picked up your new settings.');
      }
      return;
    }
    if (info.passage) { void keepPassage(info.passage); return; }
    if (info.captureError) {
      capturePending = false;
      notice(info.captureError, true);
      paintKeepsakes();
      return;
    }
    if (!Number.isInteger(info.chordIndex)) return;
    sheetMusic.receive(info);
    const previouslyPlaying = lastInfo;
    lastInfo = info;
    if (info.beat === 0) {
      paintStage(info);
      if (info.tonic !== previouslyPlaying?.tonic || info.beatsPerBar !== previouslyPlaying?.beatsPerBar ||
        info.rememberedGrooveId !== previouslyPlaying?.rememberedGrooveId) paintBand();
      if (announceScene?.timed) setShuffleDeadline(info.seconds);
      broadcast.tick(info.seconds, {
        lines: bandAnnouncement(info, previouslyPlaying, announceScene),
        setChanged: Boolean(announceScene), atHead: !info.solo && info.phraseRole === 'call'
      });
      announceScene = null;
    }
    if (chordHistory.at(-1)?.index !== info.chordIndex) {
      chordHistory.push({
        index: info.chordIndex, chord: info.chord, root: info.chordRoot, quality: info.chordQuality,
        style: info.style, key: info.key, frame: Math.round(info.seconds * context.sampleRate)
      });
      if (chordHistory.length > 8) chordHistory.shift();
      paintKeepsakes();
    }
    if (state === 'playing' && info.seconds >= nextShuffleAt && !$('shuffle-settings').disabled) void timedShuffle(info.seconds);
    if (pendingChange && !pendingShuffle && info.beat === 0 && info.style === prefs.style && info.tempo === prefs.tempo && Math.abs(info.swing - prefs.swing / 100) < 0.001) {
      pendingChange = false;
      notice('The trio is finding a new way. Stay awhile.');
    }
    $('chord').textContent = info.beatOnly ? 'BEAT' : info.chord;
    const cue = $('phrase-cue');
    const phrase = pianoPhrases[info.phraseRole] ?? '';
    const keyboardPhrase = info.keyboard === 'accordion' && !assignments.piano ? phrase.replace('Piano', 'Accordion') : phrase;
    const pickup = info.saxPickup && info.beat === info.beatsPerBar - 1 ? 'Sax pickup' : null;
    const fill = info.drumFill && info.beat === info.beatsPerBar - 1 ? 'Drum fill' : null;
    cue.textContent = soloLabels[info.solo] ?? pickup ?? fill ?? (info.beatOnly ? 'Drum break' : leadLabels[info.lead] ?? keyboardPhrase);
    cue.hidden = false;
    const beatLabel = info.beatmapName ? ` · ${info.beatmapName} ${info.beatmapFinished ? 'finished' : `M${info.beatmapMeasure}`}` : '';
    const keyLabel = info.beatOnly ? '' : info.key + ' · ';
    $('track-info').textContent = (info.fromFavorite ? 'Saved progression · ' : '') + keyLabel + info.tempo + ' BPM' + beatLabel;
    $('position').textContent = 'BAR ' + info.bar + '/' + info.bars + ' · CHORUS ' + info.chorus;
    const s = Math.floor(info.seconds), h = Math.floor(s / 3600);
    $('elapsed').textContent = (h ? h + ':' : '') + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    if (document.querySelector('.beat-dots').children.length !== info.beatsPerBar) paintBand();
    document.querySelectorAll('.beat-dots i').forEach((e, i) => e.classList.toggle('active', state === 'playing' && i === info.beat));
  }
  function applyOpeningMix(seed) {
    const keepStyle = openingOverrides.has('style') || jazzInstrumentGenres(prefs).some(genre => genre !== prefs.style);
    const fields = JAZZ_OPENING_MIX_FIELDS.filter(field => !openingOverrides.has(field) && (field !== 'style' || !keepStyle));
    if (!fields.length) return;
    const settings = djShuffleSettings(keepStyle ? prefs : { mood: prefs.mood }, seed);
    const useGenreMeter = !openingOverrides.has('beatsPerBar') && prefs.beatsPerBar === genreMeter(prefs.style);
    for (const field of fields) prefs[field] = settings[field];
    if (useGenreMeter) prefs.beatsPerBar = genreMeter(prefs.style);
    $('shuffle-info').textContent = '';
    paintPrefs();
  }

  async function play({ savedGroove = false } = {}) {
    if (busy || state === 'playing') return;
    busy = true;
    announcer.cancel(false);
    const token = sessionToken;
    const freshSeed = djTimeSeed();
    try {
      if (context) {
        await context.resume();
        if (token !== sessionToken) return;
        if (context.state !== 'running') throw new Error('Playback was interrupted. Press Resume jazz to try again.');
        paintState('playing'); notice('Settle in. The music keeps going until you stop it.');
        return;
      }
      sheetMusic.reset();
      broadcast.reset();
      paintState('starting'); notice('Getting the trio together…');
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) throw new Error('Open Doodle Jazz in a current version of Chrome, Edge, Firefox or Safari.');
      const ctx = new Audio({ latencyHint: 'playback' }); context = ctx;
      // Resume directly from the Play gesture before any asynchronous preparation.
      await ctx.resume();
      if (token !== sessionToken) return;
      if (!ctx.audioWorklet) throw new Error('Open the HTTPS address for Doodle Jazz, then press Play.');
      const recordingLoad = loadJazzRecordings(ctx, recordings);
      await ctx.audioWorklet.addModule(new URL('./jazz-worklet.mjs?v=19', import.meta.url));
      if (token !== sessionToken) return;
      if (!bank && parts.some(part => assignments[part])) {
        try { bank = await prepareBank(assignments); }
        catch { assignments = {}; }
      }
      await initialDrums;
      await initialMemory;
      await grooveMemoryReady;
      const readyRecordings = await recordingLoad;
      if (token !== sessionToken) return;
      recordings = readyRecordings;
      bank ||= djMakeBank();
      const seed = activeStation?.seed ?? freshSeed;
      if (!savedGroove && !sharedSource && !activeStation) applyOpeningMix(seed);
      node = new AudioWorkletNode(ctx, 'doodle-jazz', { numberOfInputs: 0, numberOfOutputs: 1,
        outputChannelCount: [2], processorOptions: { bank: playbackBank(), ...drumSelection, grooveMemory, config: {
          ...validateJazzArrangement(prefs), seed, style: prefs.style, tempo: prefs.tempo, swing: prefs.swing / 100, favoriteProgressions
        } } });
      node.port.onmessage = e => receive(e.data, token);
      node.onprocessorerror = () => { if (token === sessionToken) { stop(); notice('The trio was interrupted. Press Play jazz to start a fresh session.', true); } };
      master = ctx.createGain(); master.gain.value = 0;
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -12; compressor.knee.value = 10; compressor.ratio.value = 3;
      compressor.attack.value = 0.006; compressor.release.value = 0.18;
      analyser = ctx.createAnalyser(); analyser.fftSize = 512; meterData = new Float32Array(analyser.fftSize);
      const room = makeRoom(ctx); wet = ctx.createGain(); wet.gain.value = prefs.room / 100 * 0.45;
      const dry = ctx.createGain(); dry.gain.value = 0.92;
      node.connect(dry).connect(compressor); node.connect(room).connect(wet).connect(compressor);
      compressor.connect(analyser).connect(master).connect(ctx.destination);
      sendLevels(); masterVolume();
      ctx.onstatechange = () => {
        if (token !== sessionToken || ctx !== context) return;
        if (state === 'playing' && ctx.state !== 'running' && !announcer.holds(ctx)) {
          paintState('paused');
          notice('Playback paused. Press Resume jazz when you are ready.');
        }
      };
      if ('mediaSession' in navigator) {
        if ('MediaMetadata' in window) navigator.mediaSession.metadata = new MediaMetadata({ title: 'Doodle Jazz', artist: 'Doodleverse', album: 'The everlasting trio' });
      }
      openingOverrides.clear();
      paintState('playing'); notice('Settle in. The music keeps going until you stop it.');
    } catch (error) {
      if (token === sessionToken) { stop(); notice(error.message || 'Could not start playback. Reload Doodle Jazz, then press Play.', true); }
    } finally { busy = false; }
  }
  async function pause() {
    if (busy || !context || state !== 'playing' || prefs.neverStop) return;
    busy = true;
    try {
      announcer.cancel(false);
      const ctx = context; await ctx.suspend();
      if (ctx === context) { paintState('paused'); notice('Taking five. Resume whenever you like.'); }
    } catch (_) { notice('Could not pause. Use Stop to end this session.', true); }
    finally { busy = false; }
  }
  function stop() {
    sessionToken++;
    pendingShuffle = null;
    announceScene = null;
    lastInfo = null;
    openingSeed = djTimeSeed();
    setShuffleDeadline(0);
    chordHistory = [];
    capturePending = false;
    announcer.cancel(false);
    broadcast.reset();
    const old = context;
    if (node) { node.port.onmessage = null; node.port.close(); node.disconnect(); }
    context = node = master = wet = analyser = null;
    pendingChange = false;
    if (old && old.state !== 'closed') { old.onstatechange = null; old.close().catch(() => {}); }
    paintState('idle'); paintPrefs(); $('elapsed').textContent = '00:00'; $('position').textContent = 'THE ROOM IS YOURS';
    notice('The room is quiet. Come back anytime.');
  }
  $('play').addEventListener('click', () => state === 'playing' ? pause() : play());
  const stopPlayback = () => { if (!prefs.neverStop) stop(); };
  $('stop').addEventListener('click', stopPlayback);
  $('never-stop').addEventListener('click', () => {
    prefs.neverStop = !prefs.neverStop;
    if (prefs.neverStop && !prefs.shuffleMinutes) {
      prefs.shuffleMinutes = 60;
      setShuffleDeadline();
    }
    paintPrefs();
    paintState(state);
    save();
    if (prefs.neverStop && state !== 'playing') void play();
  });
  $('shuffle-interval').addEventListener('change', () => {
    prefs.shuffleMinutes = jazzShuffleMinutes(Number($('shuffle-interval').value), prefs.neverStop);
    setShuffleDeadline();
    $('shuffle-mode').disabled = !prefs.shuffleMinutes;
    save();
  });
  $('shuffle-mode').addEventListener('change', () => {
    if (!JAZZ_SHUFFLE_MODES.includes($('shuffle-mode').value)) return;
    prefs.shuffleMode = $('shuffle-mode').value;
    nextMixedStation = true;
    setShuffleDeadline();
    save();
  });
  $('mood').addEventListener('change', () => {
    const mood = jazzMood($('mood').value);
    $('mood').value = mood;
    if (mood === prefs.mood) return;
    prefs.mood = mood;
    setShuffleDeadline();
    save();
    if (mood === 'balanced') {
      notice('Balanced leaves your mix as it is and opens the full range for future shuffles.');
      return;
    }
    previousSettings = musicalSettings();
    // Choosing a mood changes the current feel, retaining the station's chart,
    // players, beatMAP, key and meter. It never requests a new set or seed.
    applySettings({ ...previousSettings, ...jazzCurrentMoodMix(prefs, djTimeSeed()) },
      JAZZ_MOODS[mood].label + ' mix');
    $('undo-shuffle').hidden = false;
  });
  $('voice-updates').addEventListener('change', () => {
    prefs.voice = $('voice-updates').checked;
    save();
    if (prefs.voice) $('voice-status').textContent = 'Speaks when the band changes.';
    else announcer.cancel();
  });
  $('announce-preview').addEventListener('click', () => {
    announcer.say('You’re listening to Doodle Jazz.', { preview: true });
  });
  $('announce-volume').addEventListener('input', () => {
    if (!voiceSettings.volume) announcer.cancel();
  });
  for (const [id, field] of [['shuffle-key', 'shuffleKey'], ['shuffle-meter', 'shuffleMeter']]) $(id).addEventListener('change', () => {
    prefs[field] = $(id).checked;
    save();
  });
  for (const [id, field] of leadSwitches) $(id).addEventListener('change', () => {
    prefs[field] = $(id).checked;
    if (!node) paintPrefs();
    else paintLeadSwitches();
    save();
    composition({ [field]: prefs[field] });
  });
  $('sax-solo').addEventListener('click', () => {
    if (!node || state !== 'playing' || !prefs.sax || prefs.beatOnly) return;
    node.port.postMessage({ cueSaxSolo: true });
    notice('The tenor sax solos at the next phrase.');
  });
  $('dig-this').addEventListener('click', () => {
    if (!node || capturePending || state !== 'playing') return;
    capturePending = true;
    notice('Saving this passage. Keep listening for the last few chords.');
    paintKeepsakes();
    node.port.postMessage({ capture: true });
  });
  function newSet() {
    if (node) queueScene('The new set', { newSet: true, seed: djTimeSeed() });
    else {
      openingSeed = djTimeSeed();
      paintPrefs();
      notice('A fresh improvisation is ready. Press Play jazz.');
    }
  }
  $('new-set').addEventListener('click', newSet);
  const musicalSettings = () => Object.fromEntries(JAZZ_SHUFFLE_FIELDS.map(key => [key, prefs[key]]));
  function queueScene(label, change = {}, station = null, timed = false) {
    const settings = station?.settings ?? prefs;
    const levels = Object.fromEntries(parts.map(role => [role, settings.trackMutes[role] ? 0 : settings[role] / 100]));
    const id = crypto.randomUUID(), bandDrumRevision = station ? drumSelection.beatmapRevision + 1 : undefined;
    pendingShuffle = { id, label, station, bandDrumRevision, timed: timed || pendingShuffle?.timed };
    paintShuffle();
    const { style, tempo, swing } = settings;
    const composition = { ...validateJazzArrangement(settings), style, tempo, swing: swing / 100, ...change };
    node.port.postMessage({ scene: { id, composition, levels, bandDrumRevision } });
    notice(label + (state === 'paused' ? ' starts at the next phrase after you resume.' : ' starts at the next phrase.'));
  }
  function applyStation(station, bandDrumRevision) {
    activeStation = station;
    favoriteProgressions = station.progressions;
    grooveMemoryReady = prepareGrooveMemory(favoriteProgressions, ++grooveMemoryRevision);
    drumSelection = { beatmap: null, beatmapRevision: bandDrumRevision };
    Object.assign(prefs, validateJazzArrangement(station.settings),
      Object.fromEntries(JAZZ_SHUFFLE_FIELDS.map(key => [key, station.settings[key]])),
      { trackMutes: { ...station.settings.trackMutes } });
    previousSettings = null;
    $('undo-shuffle').hidden = true;
    $('shuffle-info').textContent = '';
    paintStationName();
    paintPrefs();
  }
  function openStation(station, timed = false) {
    const label = 'Station “' + station.name + '”';
    if (node) {
      queueScene(label, { newSet: true, seed: station.seed, favoriteProgressions: station.progressions }, station, timed);
    } else {
      applyStation(station, drumSelection.beatmapRevision + 1);
      if (state === 'idle') notice(label + ' is ready. Press Play jazz.');
    }
  }
  function paintShuffleInfo(label) {
    const genreName = choice => DJ_STYLES[choice === 'genre' ? prefs.style : choice].label;
    const drums = drumSelection.beatmap ? 'Saved beatMAP' : genreName(prefs.beatPattern);
    $('shuffle-info').textContent = [label, prefs.tempo + ' BPM', 'Piano ' + genreName(prefs.pianoStyle),
      'Bass ' + genreName(prefs.bassStyle), 'Drums ' + drums].join(' · ');
  }
  function applySettings(settings, label, timed = false) {
    for (const key of JAZZ_SHUFFLE_FIELDS) prefs[key] = settings[key];
    paintPrefs(); save();
    paintShuffleInfo(label);
    if (node) queueScene(label, {}, null, timed);
    else {
      for (const key of JAZZ_SHUFFLE_FIELDS) openingOverrides.add(key);
      notice(label + ' is ready. Press Play jazz.');
    }
  }
  function shuffleBand(timed = false) {
    previousSettings = musicalSettings();
    const shuffled = djShuffleSettings(prefs, djTimeSeed(), {
      keepDrums: getStation().beatmap, varyKey: prefs.shuffleKey, varyMeter: prefs.shuffleMeter, tonic: lastInfo?.tonic
    });
    applySettings(shuffled, shuffled.label, timed);
    $('undo-shuffle').hidden = false;
  }
  $('shuffle-settings').addEventListener('click', () => shuffleBand());
  async function timedShuffle(seconds) {
    setShuffleDeadline(seconds);
    const mode = prefs.shuffleMode, mood = prefs.mood, deadline = nextShuffleAt, token = sessionToken;
    if (mode !== 'random' && (mode === 'stations' || nextMixedStation)) {
      const station = await stations.next(activeStation?.name, { accepts: station => jazzMoodStationFits(station.settings, mood) });
      if (token !== sessionToken || state !== 'playing' || pendingShuffle || deadline !== nextShuffleAt || mode !== prefs.shuffleMode || mood !== prefs.mood) return;
      if (station) {
        openStation(station, true);
        nextMixedStation = false;
        return;
      }
      if (mode === 'stations') {
        notice(mood === 'balanced' ? 'Save a station to use Auto-shuffle for saved stations.' :
          'No saved station fits this mood. Save one at this mood’s tempo, choose Balanced, or shuffle random mixes.');
        return;
      }
    }
    nextMixedStation = true;
    shuffleBand(true);
  }
  $('undo-shuffle').addEventListener('click', () => {
    if (!previousSettings) return;
    applySettings(previousSettings, 'Your previous settings'); previousSettings = null; $('undo-shuffle').hidden = true;
  });
  async function copyLink(label, buildLink) {
    const field = $('settings-link'), status = $('settings-link-status');
    let link;
    try {
      link = await buildLink();
    } catch {
      status.textContent = 'Could not make the ' + label.toLowerCase() + ' link.';
      return;
    }
    const share = document.querySelector('.jazz-share-options');
    share.open = false;
    field.value = link;
    try {
      await navigator.clipboard.writeText(link);
      field.hidden = true;
      status.textContent = label + ' link copied.';
      share.querySelector('summary').focus({ preventScroll: true });
    } catch {
      field.hidden = false;
      field.focus();
      field.select();
      status.textContent = 'Copy the selected ' + label.toLowerCase() + ' link.';
    }
  }
  $('copy-settings').addEventListener('click', () =>
    void copyLink('Settings', async () => {
      await initialDrums;
      return makeJazzSettingsLink(location.href, prefs, drumSelection.beatmap ? 'beatmap' : 'band');
    }));
  function stationLink(name = activeStation?.name || $('station-name').placeholder) {
    const seed = lastInfo?.seed ?? activeStation?.seed ?? openingSeed;
    const settings = { ...prefs, trackMutes: { ...prefs.trackMutes } };
    return initialMemory.then(() => makeJazzStationLink(location.href, settings, seed, favoriteProgressions, name));
  }
  $('copy-station').addEventListener('click', () => void copyLink('Station', () => stationLink()));
  $('mute').addEventListener('click', () => { prefs.muted = !prefs.muted; masterVolume(); paintPrefs(); save(); });
  $('night').addEventListener('click', () => { prefs.night = !prefs.night; paintPrefs(); save(); });
  for (const id of ['volume', 'tempo', 'swing', 'room', 'piano', 'bass', 'drums']) $(id).addEventListener('input', () => {
    if (!node && id !== 'volume') openingOverrides.add(id);
    prefs[id] = Number($(id).value); paintPrefs(); save();
    if (id === 'volume') masterVolume();
    else if (id === 'room' && context) wet?.gain.setTargetAtTime(prefs.room / 100 * 0.45, context.currentTime, 0.05);
    else if (id === 'tempo') composition({ tempo: prefs.tempo });
    else if (id === 'swing') composition({ swing: prefs.swing / 100 });
    else sendLevels();
  });
  document.querySelectorAll('[data-style]').forEach(button => button.addEventListener('click', () => {
    if (!node) for (const key of ['style', 'tempo', 'swing']) openingOverrides.add(key);
    const useGenreMeter = (node || !openingOverrides.has('beatsPerBar')) && prefs.beatsPerBar === genreMeter(prefs.style);
    prefs.style = button.dataset.style;
    if (useGenreMeter) prefs.beatsPerBar = genreMeter(prefs.style);
    prefs.tempo = DJ_STYLES[prefs.style].tempo; prefs.swing = Math.round(DJ_STYLES[prefs.style].swing * 100);
    const genres = { pianoStyle: 'genre', bassStyle: 'genre', beatPattern: 'genre' };
    Object.assign(prefs, genres);
    $('shuffle-info').textContent = '';
    paintPrefs(); save();
    composition({ style: prefs.style, tempo: prefs.tempo, swing: prefs.swing / 100, beatsPerBar: prefs.beatsPerBar, ...genres });
    if (!node) notice(DJ_STYLES[prefs.style].name + ' is ready. Press Play jazz.');
  }));
  document.querySelectorAll('[data-mute]').forEach(button => button.addEventListener('click', () => {
    const role = button.dataset.mute; prefs.trackMutes[role] = !prefs.trackMutes[role];
    sendLevels(); paintPrefs(); save();
  }));
  window.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || /INPUT|TEXTAREA|SELECT|BUTTON|SUMMARY/.test(event.target.tagName) || event.target.isContentEditable) return;
    if (event.code === 'Space') { event.preventDefault(); state === 'playing' ? pause() : play(); }
    else if (event.key.toLowerCase() === 'm') $('mute').click();
    else if (event.key.toLowerCase() === 'n') newSet();
  });
  if ('mediaSession' in navigator) for (const [action, handler] of [['play', play], ['pause', pause], ['stop', stopPlayback], ['nexttrack', newSet]]) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch (_) {}
  }
  window.addEventListener('pagehide', stop);
  function outputRms() {
    if (!analyser) return 0;
    analyser.getFloatTimeDomainData(meterData);
    let square = 0;
    for (const sample of meterData) square += sample * sample;
    return Math.sqrt(square / meterData.length) * master.gain.value;
  }
  function meterTick() {
    if (state === 'playing' && context?.state === 'running' && analyser && !document.hidden) {
      const rms = outputRms();
      $('signal').value = Math.min(1, rms * 9);
      $('signal').setAttribute('aria-valuetext', rms < 0.00001 ? 'Quiet' : Math.round(20 * Math.log10(rms)) + ' decibels');
    }
    requestAnimationFrame(meterTick);
  }
  $('chord-library').hidden = false;
  setShuffleDeadline(0);
  const initialDrums = openSavedDrums();
  const initialMemory = sharedStation ? Promise.resolve() : loadLearnedProgressions().then(learn, () => {});
  const stations = createJazzStations({ buildLink: stationLink, openStation });
  function paintStationName() {
    const name = activeStation?.name || '';
    $('stations-heading').textContent = name;
    $('stations-heading').title = name;
    $('stations-heading').hidden = !name;
  }
  paintStationName();
  void showPassages(playSavedGroove);
  paintPrefs(); paintState('idle'); requestAnimationFrame(meterTick);
  if (sharedStation) notice((sharedStation.name ? 'Station “' + sharedStation.name + '” loaded.' : 'Shared station loaded.') + ' Press Play jazz to start.');
  else if (sharedSource) notice('Shared settings loaded. Press Play jazz to start.');
  if (invalidSettingsLink) notice('This settings link could not be loaded. Press Play jazz to start with your usual settings.', true);
})();
