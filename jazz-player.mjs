// SPDX-License-Identifier: GPL-3.0-only
import { DJ_NOTES, DJ_STYLES, DJRandom, djClamp, djMakeBank } from './jazz-core.mjs?v=10';
import { loadJazzRecordings } from './jazz-acoustic.mjs?v=2';
import { JAZZ_SHUFFLE_FIELDS, djShuffleSettings, djTimeSeed } from './jazz-settings.mjs?v=2';
import { makeJazzSettingsLink, readJazzSettingsLink } from './jazz-share.mjs?v=2';
import { createJazzCastUI } from './jazz-cast.mjs';
import { createJazzBandUI } from './jazz-band-ui.mjs?v=7';
import { createJazzNamingUI } from './jazz-name-ui.mjs?v=4';
import { createJazzBeatmapUI } from './jazz-beatmap-ui.mjs?v=10';
import { createJazzSheetMusic } from './jazz-sheet-music.mjs?v=2';
import { parseJazzDotVoice } from './jazz-dot-voices.mjs';
import { JAZZ_DEFAULT_SETTINGS, validateJazzArrangement } from './jazz-radio-contract.mjs';
import { chordReceipt, downloadReceipt, encodeJazzWave, loadLearnedProgressions, loadSavedGroove, readLegacyProgressions, rememberNamedProgression, savePassage, showPassages, syncPassage } from './jazz-library.mjs?v=4';
import { connectJazzChain, jazzChainConnected } from './jazz-site.mjs?v=3';
import { BEATMAP_BYTE_LIMIT } from './beatmap/band-beatmap.mjs';
import { prepareBeatmap } from './beatmap/render-request.mjs?v=9';
import { tickAt } from './core.mjs';

(() => {
  const $ = id => document.getElementById(id), storageKey = 'doodle-jazz-browser-v1';
  const parts = ['piano', 'bass', 'drums'];
  const pianoPhrases = { call: 'Piano call', repeat: 'Piano repeats', answer: 'Piano reply', cadence: 'Piano cadence' };
  const chordCells = Array.from({ length: 8 }, () => $('chord-trail').appendChild(document.createElement('li')));
  const defaults = { ...JAZZ_DEFAULT_SETTINGS, volume: 45, muted: false, night: false, neverStop: false,
    voice: false, trackMutes: { piano: false, bass: false, drums: false } };
  const prefs = { ...defaults, trackMutes: { ...defaults.trackMutes } };
  let favoriteProgressions = readLegacyProgressions();
  let grooveMemory = [], grooveMemoryRevision = 0, grooveMemoryReady = Promise.resolve();
  let assignments = {};
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey));
    if (stored && typeof stored === 'object') {
      if (Object.hasOwn(DJ_STYLES, stored.style)) prefs.style = stored.style;
      for (const [id, lo, hi] of [['tempo',55,180],['swing',50,72],['volume',0,100],['room',0,100],['piano',0,100],['bass',0,100],['drums',0,100]]) {
        if (Number.isFinite(stored[id])) prefs[id] = Math.round(djClamp(stored[id], lo, hi));
      }
      for (const id of ['muted', 'night', 'neverStop', 'voice']) if (typeof stored[id] === 'boolean') prefs[id] = stored[id];
      for (const id of parts) if (typeof stored.trackMutes?.[id] === 'boolean') prefs.trackMutes[id] = stored.trackMutes[id];
      Object.assign(prefs, validateJazzArrangement(stored));
    }
  } catch (_) { /* Playback also works when browser storage is unavailable. */ }
  let sharedSource, invalidSettingsLink = false;
  try {
    const shared = readJazzSettingsLink(location.href);
    if (shared) {
      const { drumSource, ...settings } = shared;
      sharedSource = drumSource;
      Object.assign(prefs, settings);
    }
  } catch { invalidSettingsLink = true; }
  try {
    const stored = JSON.parse(localStorage.getItem('jazz-player-voices'));
    if (stored) for (const part of parts) if (stored[part]) assignments[part] = parseJazzDotVoice(stored[part]);
  } catch {}
  const save = () => { if (!sharedSource) try { localStorage.setItem(storageKey, JSON.stringify(prefs)); } catch {} };
  const openingOverrides = new Set();
  let context = null, node = null, master = null, wet = null, analyser = null, bank = null;
  let recordings = {};
  let state = 'idle', busy = false, sessionToken = 0, meterData;
  let pendingChange = false;
  let lastInfo = null;
  let pendingShuffle = null, previousSettings = null;
  let nextShuffleAt = 3600, capturePending = false, chordHistory = [];
  let voiceBusy = false, lastVoiceAt = null, voiceError = null;
  const snapshots = new Map();
  let drumSelection = { beatmap: null, beatmapRevision: 0 }, previewingBeatmap = false;
  const sheetMusic = createJazzSheetMusic();
  const beatmap = createJazzBeatmapUI({
    sharedSource,
    choose(prepared, revision) {
      const sourceChanged = Boolean(prepared) !== Boolean(drumSelection.beatmap);
      drumSelection = { beatmap: prepared, beatmapRevision: revision };
      node?.port.postMessage(drumSelection);
      if (sourceChanged) {
        paintBand();
        naming.playbackChanged();
      }
    },
    preview(active) {
      if (active === previewingBeatmap) return;
      previewingBeatmap = active;
      masterVolume();
    },
    isStarted: () => Boolean(node)
  });
  const naming = createJazzNamingUI({
    getPlayback: () => ({ session: sessionToken, state, beatmap: Boolean(drumSelection.beatmap || lastInfo?.rememberedGrooveId), info: state === 'playing' ? lastInfo : null }),
    getSnapshot: () => new Promise((resolve, reject) => {
      if (!node || state !== 'playing') { reject(new Error('Play Jazz before naming this set.')); return; }
      const id = crypto.randomUUID();
      const timeout = setTimeout(() => {
        snapshots.delete(id);
        reject(new Error('Let the trio play for a moment, then try again.'));
      }, 3000);
      snapshots.set(id, { resolve, reject, timeout });
      node.port.postMessage({ nameSnapshot: id });
    }),
    applyResult(id, result, info) {
      node?.port.postMessage({ jazzPart: { requestId: id, result, targetSet: info.set, targetSeed: info.seed } });
    },
    async rememberResult(id, musicalContext, result) {
      learn(await rememberNamedProgression(id, musicalContext, result));
    }
  });
  const casting = createJazzCastUI({ getPlayback: () => state, getSource: () => {
    if (!context || !analyser || state !== 'playing') throw new Error('Play Jazz before casting.');
    const sourceNode = analyser, destination = context.createMediaStreamDestination();
    sourceNode.connect(destination);
    return { stream: destination.stream, release() { try { sourceNode.disconnect(destination); } catch {} } };
  } });
  const getStation = () => ({
    running: state === 'playing',
    info: lastInfo,
    beatmap: Boolean(drumSelection.beatmap || lastInfo?.rememberedGrooveId),
    voice: prefs.voice,
    learning: { patterns: favoriteProgressions.length, likes: favoriteProgressions.reduce((sum, entry) => sum + entry.weight, 0) },
    playerVoices: { parts: assignments, recordings },
    voiceStatus: { busy: voiceBusy, currentStage: voiceBusy, lastSuccessAt: lastVoiceAt, error: voiceError }
  });
  const band = createJazzBandUI({
    getSettings: () => prefs,
    getStation,
    changeSettings(patch) {
      Object.assign(prefs, validateJazzArrangement({ ...prefs, ...patch }));
      paintPrefs();
      save();
      composition(patch);
    },
    request: async () => ({ assignments }),
    async action(name, data) {
      if (name === 'voice-test') {
        announce('You are listening to Doodle Jazz. The Doodle Clock color is ' + spokenColor());
        return;
      }
      if (name === 'player-voice') {
        const next = { ...assignments, [data.part]: data.voice ? parseJazzDotVoice(data.voice) : null };
        const nextBank = await prepareBank(next);
        try { localStorage.setItem('jazz-player-voices', JSON.stringify(next)); }
        catch { throw new Error('Browser storage is unavailable. The original voice assignment was kept.'); }
        assignments = next;
        bank = nextBank;
        node?.port.postMessage({ bank: playbackBank() });
      }
    }
  });
  const chainForm = $('doodlechain-connect');
  if (chainForm) {
    $('doodlechain-status').textContent = jazzChainConnected ? 'Doodlechain paired.' : 'Pair your Keeper to sign saved grooves.';
    chainForm.addEventListener('submit', async event => {
      event.preventDefault();
      const button = chainForm.querySelector('button');
      const status = $('doodlechain-status');
      button.disabled = true;
      status.textContent = 'Checking your Keeper…';
      try {
        await connectJazzChain($('doodlechain-address').value.trim());
        status.textContent = 'Doodlechain paired. New saves will be signed. Open your shelf to sign earlier saves.';
        await showPassages(playSavedGroove);
      } catch (error) {
        status.textContent = error instanceof TypeError ? 'The Jazz-only address could not be reached.' : error.message;
      } finally { button.disabled = false; }
    });
  }
  function playbackBank() {
    const voices = { ...bank };
    for (const part of ['piano', 'bass']) if (!assignments[part] && recordings[part]) voices[part] = recordings[part];
    if (!assignments.drums && recordings.drums) voices.drumKit = recordings.drums;
    return voices;
  }
  function prepareBank(voices) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./jazz-voice-worker.mjs', import.meta.url), { type: 'module' });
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

  function learn(progressions) {
    favoriteProgressions = progressions;
    node?.port.postMessage({ composition: { favoriteProgressions } });
    grooveMemoryReady = prepareGrooveMemory(progressions, ++grooveMemoryRevision);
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
    Object.assign(prefs, { style: progression.style, tempo: groove.tempo, swing: Math.round(groove.swing * 100),
      beatsPerBar: groove.beatsPerBar, phraseBars: 8, keyRoot: progression.tonic, beatOnly });
    paintPrefs();
    save();
    pendingShuffle = null;
    node.port.postMessage({ playGroove: { source, progression, tempo: groove.tempo, swing: groove.swing, beatsPerBar: groove.beatsPerBar, beatOnly } });
    $('library-status').textContent = `${groove.project.name} starts on the next bar.`;
  }
  function spokenColor() { return tickAt().color.slice(1).split('').join(' '); }
  function paintClock() {
    const { color } = tickAt();
    $('clock-swatch').style.backgroundColor = color;
    $('clock-color').textContent = color;
  }
  function announce(text) {
    if (!prefs.voice || previewingBeatmap || prefs.muted || !prefs.volume || !('speechSynthesis' in window)) return;
    const spokenVoice = speechSynthesis.getVoices().find(voice => voice.localService && /^en\b/i.test(voice.lang));
    if (!spokenVoice) {
      voiceError = 'This browser has no installed English speaking voice.';
      paintBand();
      return;
    }
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = spokenVoice;
    utterance.volume = prefs.volume / 100;
    utterance.rate = 0.92;
    voiceBusy = true;
    voiceError = null;
    utterance.onend = () => { voiceBusy = false; lastVoiceAt = Date.now(); paintBand(); };
    utterance.onerror = event => {
      voiceBusy = false;
      if (!['canceled', 'interrupted'].includes(event.error)) voiceError = 'The browser could not play this voice.';
      paintBand();
    };
    speechSynthesis.speak(utterance);
    paintBand();
  }
  function paintKeepsakes() {
    const haveChord = state === 'playing' && chordHistory.length > 0;
    $('dig-this').disabled = !haveChord || chordHistory.length < 5 || capturePending;
    $('chord-receipt').disabled = !haveChord;
    const recent = lastInfo?.beatOnly ? [] : chordHistory;
    for (const [index, cell] of chordCells.entries()) {
      const chord = recent[index]?.chord;
      cell.textContent = chord ?? '—';
      if (chord) cell.removeAttribute('aria-hidden'); else cell.setAttribute('aria-hidden', 'true');
      if (chord && index === recent.length - 1) cell.setAttribute('aria-current', 'true'); else cell.removeAttribute('aria-current');
    }
  }
  async function keepPassage({ chords, groove, samples, sampleRate }) {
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
      const { entry, progressions } = await savePassage(receipt, audio, candidate);
      learn(progressions);
      const status = $('dig-status');
      status.textContent = groove ? 'Saved the beatMAP and eight chords.' : candidate ? 'Saved eight chords.' : 'Beat saved in your shelf.';
      void showPassages(playSavedGroove);
      if (jazzChainConnected) {
        void syncPassage(entry).then(learned => {
          status.textContent = learned || receipt.rhythmOnly ? 'Saved and signed on Doodlechain.' : 'Doodlechain signed the passage. Retry band memory in your shelf.';
          void showPassages(playSavedGroove);
        }, error => { status.textContent = error.message || 'Saved in your shelf. Use Save to Doodlechain to retry.'; });
      } else status.textContent += ' Doodlechain is disconnected.';
    } catch (error) {
      $('dig-status').textContent = error.message || 'This passage could not be saved in your browser.';
    } finally {
      capturePending = false;
      paintKeepsakes();
      paintBand();
    }
  }
  function notice(text, error = false) { $('status').textContent = text; $('status').classList.toggle('error', error); }
  function paintState(next) {
    state = next;
    sheetMusic.state(next);
    const playing = next === 'playing';
    document.body.classList.toggle('playing', playing);
    document.body.dataset.audioState = next;
    $('play-text').textContent = playing ? 'Pause jazz' : next === 'starting' ? 'Warming up…' : next === 'paused' ? 'Resume jazz' : 'Play jazz';
    $('play').setAttribute('aria-label', $('play-text').textContent);
    $('play-icon').innerHTML = playing ? '<path d="M5 3h3v14H5Zm7 0h3v14h-3Z"/>' : '<path d="M5 2.7L17 10 5 17.3Z"/>';
    $('play').disabled = next === 'starting' || playing && prefs.neverStop;
    $('stop').disabled = next === 'idle' || prefs.neverStop;
    $('live-label').textContent = playing ? 'ON & ON' : next === 'paused' ? 'TAKING FIVE' : next === 'starting' ? 'TUNING UP' : 'TAKE A SEAT';
    if (!playing) { $('signal').value = 0; document.querySelectorAll('.beat-dots i').forEach(e => e.classList.remove('active')); }
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : next === 'paused' ? 'paused' : 'none';
    naming.playbackChanged();
    paintBand();
    paintKeepsakes();
    casting.playbackChanged();
  }
  function paintPrefs() {
    for (const id of ['volume', 'tempo', 'swing', 'room', 'piano', 'bass', 'drums']) $(id).value = prefs[id];
    for (const id of ['volume', 'swing', 'room', 'piano', 'bass', 'drums']) $(id + '-value').textContent = prefs[id] + '%';
    $('tempo-value').textContent = prefs.tempo + ' BPM';
    $('tempo').setAttribute('aria-valuetext', prefs.tempo + ' beats per minute');
    document.documentElement.classList.toggle('night', prefs.night);
    beatmap.theme(prefs.night);
    $('night').setAttribute('aria-pressed', prefs.night);
    $('night').setAttribute('aria-label', prefs.night ? 'Brighten the room' : 'Dim the room');
    $('mute').setAttribute('aria-pressed', prefs.muted);
    $('mute').setAttribute('aria-label', prefs.muted ? 'Unmute jazz' : 'Mute jazz');
    document.querySelectorAll('[data-style]').forEach(e => e.setAttribute('aria-pressed', e.dataset.style === prefs.style));
    $('never-stop').setAttribute('aria-pressed', prefs.neverStop);
    $('never-stop-status').textContent = prefs.neverStop ? 'Playback locked · the trio shuffles every hour.' : '';
    $('voice-updates').checked = prefs.voice;
    paintBand();
    document.querySelectorAll('[data-mute]').forEach(e => {
      const role = e.dataset.mute, muted = prefs.trackMutes[role];
      e.setAttribute('aria-pressed', muted); e.setAttribute('aria-label', (muted ? 'Unmute ' : 'Mute ') + role);
      e.title = e.getAttribute('aria-label'); e.textContent = muted ? '+' : '−';
    });
    if (!context) {
      $('player').dataset.genre = prefs.style;
      $('track-name').textContent = DJ_STYLES[prefs.style].name;
      $('track-info').textContent = 'Piano, upright bass & drums';
      $('chord').textContent = '—';
      $('phrase-cue').hidden = true;
    }
  }
  function sendLevels() {
    const levels = {};
    for (const role of ['piano', 'bass', 'drums']) levels[role] = prefs.trackMutes[role] ? 0 : prefs[role] / 100;
    node?.port.postMessage({ levels });
  }
  function masterVolume() {
    const silent = prefs.muted || previewingBeatmap;
    if (context && master) master.gain.setTargetAtTime(silent ? 0 : Math.pow(prefs.volume / 100, 1.7) * 1.25, context.currentTime, previewingBeatmap ? 0.004 : 0.025);
    if (silent || !prefs.volume) window.speechSynthesis?.cancel();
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
    if (Object.hasOwn(info, 'beatmapPlayhead')) { beatmap.playhead(info.beatmapPlayhead); return; }
    if (info.grooveError) { $('library-status').textContent = info.grooveError; return; }
    if (info.nameSnapshot) {
      const pending = snapshots.get(info.nameSnapshot);
      if (pending) {
        clearTimeout(pending.timeout);
        snapshots.delete(info.nameSnapshot);
        if (info.context) pending.resolve(info.context);
        else pending.reject(new Error('Let the trio play for a moment, then try again.'));
      }
      return;
    }
    if (info.partApplied || info.partRejected) {
      naming.receive(info);
      return;
    }
    if (info.beatmapError) { beatmap.error(info.beatmapError, info.beatmapRevision); return; }
    if (info.beatmapApplied) { beatmap.playing(info.beatmapApplied, info.beatmapRevision); return; }
    if (info.sceneApplied) {
      if (info.sceneApplied === pendingShuffle) {
        pendingShuffle = null; pendingChange = false;
        wet?.gain.setTargetAtTime(prefs.room / 100 * 0.45, context.currentTime, 0.12);
        notice('The trio has picked up your new settings.');
        announce('The trio is now playing ' + DJ_STYLES[prefs.style].name + ' at ' + prefs.tempo + ' beats per minute. The Doodle Clock color is ' + spokenColor());
      }
      return;
    }
    if (info.passage) { void keepPassage(info.passage); return; }
    if (info.captureError) {
      capturePending = false;
      $('dig-status').textContent = info.captureError;
      paintKeepsakes();
      return;
    }
    if (!Number.isInteger(info.chordIndex)) return;
    sheetMusic.receive(info);
    naming.receive(info);
    const previouslyPlaying = lastInfo;
    lastInfo = info;
    if (info.style !== previouslyPlaying?.style) $('player').dataset.genre = info.style;
    if (info.beat === 0 && info.rememberedGrooveId !== previouslyPlaying?.rememberedGrooveId) {
      if (info.rememberedGrooveId) beatmap.remembered(info.beatmapName);
      else if (!info.beatmapName) beatmap.bandPlaying();
      paintBand();
      naming.playbackChanged();
    }
    if (info.beatmapFinished && (!previouslyPlaying?.beatmapFinished || previouslyPlaying.beatmapRevision !== info.beatmapRevision)) {
      if (info.rememberedGrooveId) beatmap.remembered(info.beatmapName, true);
      else beatmap.finished(info.beatmapName, info.beatmapRevision);
    }
    if (!previouslyPlaying || previouslyPlaying.set !== info.set) naming.playbackChanged();
    if (chordHistory.at(-1)?.index !== info.chordIndex) {
      chordHistory.push({
        index: info.chordIndex, chord: info.chord, root: info.chordRoot, quality: info.chordQuality,
        style: info.style, key: info.key, frame: Math.round(info.seconds * context.sampleRate)
      });
      if (chordHistory.length > 8) chordHistory.shift();
      paintKeepsakes();
    }
    if (prefs.neverStop && info.seconds >= nextShuffleAt) {
      nextShuffleAt = info.seconds + 3600;
      $('shuffle-settings').click();
    }
    if (pendingChange && !pendingShuffle && info.beat === 0 && info.style === prefs.style && info.tempo === prefs.tempo && Math.abs(info.swing - prefs.swing / 100) < 0.001) {
      pendingChange = false;
      notice('The trio is finding a new way. Stay awhile.');
    }
    $('chord').textContent = info.beatOnly ? 'BEAT' : info.chord;
    $('track-name').textContent = info.namedTitle || DJ_STYLES[info.style].name;
    const cue = $('phrase-cue');
    cue.textContent = info.beatOnly ? 'Drum break' : info.lead === 'bass' ? 'Bass reply' : pianoPhrases[info.phraseRole];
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
    const fields = JAZZ_SHUFFLE_FIELDS.filter(field => !openingOverrides.has(field));
    if (!fields.length) return;
    const settings = djShuffleSettings({}, seed);
    for (const field of fields) prefs[field] = settings[field];
    $('shuffle-info').textContent = '';
    paintPrefs();
  }

  async function play({ savedGroove = false } = {}) {
    if (busy || state === 'playing') return;
    busy = true;
    const token = sessionToken;
    try {
      if (context) {
        await context.resume();
        if (token !== sessionToken) return;
        if (context.state !== 'running') throw new Error('Playback was interrupted. Press Resume jazz to try again.');
        paintState('playing'); notice('Settle in. The music keeps going until you stop it.');
        return;
      }
      const seed = djTimeSeed();
      sheetMusic.reset();
      paintState('starting'); notice('Getting the trio together…');
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) throw new Error('Open Doodle Jazz in a current version of Chrome, Edge, Firefox or Safari.');
      const ctx = new Audio({ latencyHint: 'playback' }); context = ctx;
      // Resume directly from the Play gesture before any asynchronous preparation.
      await ctx.resume();
      if (token !== sessionToken) return;
      if (!ctx.audioWorklet) throw new Error('Open the HTTPS address for Doodle Jazz, then press Play.');
      const recordingLoad = loadJazzRecordings(ctx, recordings);
      await ctx.audioWorklet.addModule(new URL('./jazz-worklet.mjs?v=11', import.meta.url));
      if (token !== sessionToken) return;
      if (!bank && parts.some(part => assignments[part])) {
        try { bank = await prepareBank(assignments); }
        catch (error) { $('dot-voice-status').textContent = error.message + ' Playing the original trio voices.'; }
      }
      await beatmap.ready();
      await initialMemory;
      await grooveMemoryReady;
      const readyRecordings = await recordingLoad;
      if (token !== sessionToken) return;
      recordings = readyRecordings;
      bank ||= djMakeBank();
      if (!savedGroove && !sharedSource) applyOpeningMix(seed);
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
        if (state === 'playing' && ctx.state !== 'running') {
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
      const ctx = context; await ctx.suspend();
      if (ctx === context) { paintState('paused'); notice('Taking five. Resume whenever you like.'); }
    } catch (_) { notice('Could not pause. Use Stop to end this session.', true); }
    finally { busy = false; }
  }
  function stop() {
    sessionToken++;
    void casting.stop(); pendingShuffle = null;
    lastInfo = null;
    for (const pending of snapshots.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error('Play Jazz before naming this set.'));
    }
    snapshots.clear();
    nextShuffleAt = 3600;
    chordHistory = [];
    capturePending = false;
    $('dig-status').textContent = 'Let four chords play, then save a moment you love.';
    window.speechSynthesis?.cancel();
    const old = context;
    if (node) { node.port.onmessage = null; node.port.close(); node.disconnect(); }
    context = node = master = wet = analyser = null;
    pendingChange = false;
    if (old && old.state !== 'closed') { old.onstatechange = null; old.close().catch(() => {}); }
    beatmap.stopped();
    paintState('idle'); paintPrefs(); $('elapsed').textContent = '00:00'; $('position').textContent = 'THE ROOM IS YOURS';
    notice('The room is quiet. Come back anytime.');
  }
  $('play').addEventListener('click', () => state === 'playing' ? pause() : play());
  const stopPlayback = () => { if (!prefs.neverStop) stop(); };
  $('stop').addEventListener('click', stopPlayback);
  $('never-stop').addEventListener('click', () => {
    prefs.neverStop = !prefs.neverStop;
    nextShuffleAt = (lastInfo?.seconds || 0) + 3600;
    paintPrefs();
    paintState(state);
    save();
    if (prefs.neverStop && state !== 'playing') void play();
  });
  $('voice-updates').addEventListener('change', () => {
    prefs.voice = $('voice-updates').checked;
    save();
    if (prefs.voice) announce('The Doodle Jazz announcer is on. The Doodle Clock color is ' + spokenColor());
    else window.speechSynthesis?.cancel();
    paintBand();
  });
  $('dig-this').addEventListener('click', () => {
    if (!node || capturePending || state !== 'playing') return;
    capturePending = true;
    $('dig-status').textContent = 'Saving this passage. Keep listening for the last few chords.';
    paintKeepsakes();
    node.port.postMessage({ capture: true });
  });
  $('chord-receipt').addEventListener('click', () => {
    if (context && chordHistory.length) downloadReceipt(chordReceipt(chordHistory, context.sampleRate));
  });
  function newSet() {
    if (node) queueScene('The new set', { newSet: true, seed: djTimeSeed() });
    else notice('A fresh improvisation is ready. Press Play jazz.');
  }
  $('new-set').addEventListener('click', newSet);
  const musicalSettings = () => Object.fromEntries(JAZZ_SHUFFLE_FIELDS.map(key => [key, prefs[key]]));
  function queueScene(label, change = {}) {
    const levels = Object.fromEntries(parts.map(role => [role, prefs.trackMutes[role] ? 0 : prefs[role] / 100]));
    pendingShuffle = crypto.randomUUID();
    const composition = { style: prefs.style, tempo: prefs.tempo, swing: prefs.swing / 100, ...change };
    node.port.postMessage({ scene: { id: pendingShuffle, composition, levels } });
    notice(label + ' will join at the end of this phrase.');
  }
  function applySettings(settings, label) {
    for (const key of JAZZ_SHUFFLE_FIELDS) prefs[key] = settings[key];
    paintPrefs(); save(); $('shuffle-info').textContent = label + ' · ' + prefs.tempo + ' BPM';
    if (node) queueScene(label);
    else {
      for (const key of JAZZ_SHUFFLE_FIELDS) openingOverrides.add(key);
      notice(label + ' is ready. Press Play jazz.');
    }
  }
  $('shuffle-settings').addEventListener('click', () => {
    previousSettings = musicalSettings();
    const shuffled = djShuffleSettings(prefs, djTimeSeed()); applySettings(shuffled, shuffled.label);
    $('undo-shuffle').hidden = false;
  });
  $('undo-shuffle').addEventListener('click', () => {
    if (!previousSettings) return;
    applySettings(previousSettings, 'Your previous settings'); previousSettings = null; $('undo-shuffle').hidden = true;
  });
  $('copy-settings').addEventListener('click', async () => {
    const field = $('settings-link'), status = $('settings-link-status');
    try {
      field.value = makeJazzSettingsLink(location.href, prefs, beatmap.source);
    } catch {
      status.textContent = 'Could not make a link for these settings.';
      return;
    }
    try {
      await navigator.clipboard.writeText(field.value);
      field.hidden = true;
      status.textContent = 'Settings link copied.';
    } catch {
      field.hidden = false;
      field.focus();
      field.select();
      status.textContent = 'Copy the selected settings link.';
    }
  });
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
    prefs.style = button.dataset.style;
    prefs.tempo = DJ_STYLES[prefs.style].tempo; prefs.swing = Math.round(DJ_STYLES[prefs.style].swing * 100);
    paintPrefs(); save(); composition({ style: prefs.style, tempo: prefs.tempo, swing: prefs.swing / 100 });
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
  window.addEventListener('pagehide', () => { naming.dispose(); stop(); });
  window.addEventListener('pageshow', event => { if (event.persisted) naming.resume(); });
  function meterTick() {
    if (state === 'playing' && analyser && !document.hidden) {
      analyser.getFloatTimeDomainData(meterData);
      let square = 0; for (const sample of meterData) square += sample * sample;
      const rms = Math.sqrt(square / meterData.length) * master.gain.value;
      $('signal').value = Math.min(1, rms * 9);
      $('signal').setAttribute('aria-valuetext', rms < 0.00001 ? 'Quiet' : Math.round(20 * Math.log10(rms)) + ' decibels');
    }
    requestAnimationFrame(meterTick);
  }
  $('radio-tools').hidden = false;
  $('chord-library').hidden = false;
  paintClock();
  setInterval(paintClock, 1000);
  const initialMemory = loadLearnedProgressions().then(learn, () => {});
  void showPassages(playSavedGroove);
  paintPrefs(); paintState('idle'); requestAnimationFrame(meterTick);
  if (sharedSource) notice('Shared settings loaded. Press Play jazz to start.');
  if (invalidSettingsLink) notice('This settings link could not be loaded. Press Play jazz to start with your usual settings.', true);
})();
