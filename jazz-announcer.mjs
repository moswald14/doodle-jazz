// SPDX-License-Identifier: GPL-3.0-only
const defaultSignoff = 'This is Chad with Doodle Jazz.';
const deviceDefault = 'device-default';

function offlineVoice() {
  const synthesize = window.doodleJazzAndroid?.synthesize ?? window.doodleJazzDesktopVoice;
  return typeof synthesize === 'function' ? synthesize : null;
}

function localEnglishVoices(speech) {
  return speech?.getVoices().filter(voice => voice.localService && /^en\b/i.test(voice.lang)) ?? [];
}

function speechParts(text) {
  const limit = 170, parts = [];
  for (let sentence of text.trim().split(/(?<=[.!?])\s+/u)) {
    while (sentence.length > limit) {
      const split = sentence.lastIndexOf(' ', limit);
      const end = split > 0 ? split : limit;
      parts.push(sentence.slice(0, end));
      sentence = sentence.slice(end).trimStart();
    }
    if (!sentence) continue;
    const last = parts.at(-1);
    if (last && last.length + 1 + sentence.length <= limit) parts[parts.length - 1] = last + ' ' + sentence;
    else parts.push(sentence);
  }
  return parts;
}

export function createJazzVoiceSettings(browserVoice = null) {
  const key = 'doodle-jazz-announcer-v1';
  const $ = id => document.getElementById(id);
  const voice = $('announce-voice'), volume = $('announce-volume'), signoff = $('announce-signoff');
  const news = $('announce-news'), spots = $('announce-spots'), oneLiners = $('announce-one-liners');
  let stored;
  try { stored = JSON.parse(localStorage.getItem(key)); } catch {}
  const settings = {
    voice: typeof stored?.voice === 'string' ? stored.voice.slice(0, 256) : '',
    volume: Number.isInteger(stored?.volume) && stored.volume >= 0 && stored.volume <= 100 ? stored.volume : 100,
    signoff: typeof stored?.signoff === 'string' ? stored.signoff.slice(0, 100) : defaultSignoff,
    news: stored?.news !== false,
    spots: stored?.spots !== false,
    oneLiners: stored?.oneLiners !== false
  };
  const speech = window.speechSynthesis;
  const bridge = offlineVoice();
  const local = bridge ?? browserVoice;
  const localLabel = bridge
    ? (window.doodleJazzAndroid ? 'Android voice (offline)' : 'Piper Joe (offline)')
    : 'Piper Joe';
  function populate() {
    const options = localEnglishVoices(speech);
    const fallback = new Option('Device default', local ? deviceDefault : '');
    const choices = local ? [new Option(localLabel, ''), fallback] : [fallback];
    voice.replaceChildren(...choices, ...options.map(item => new Option(item.name, item.voiceURI)));
    voice.value = local && settings.voice === deviceDefault || options.some(item => item.voiceURI === settings.voice) ? settings.voice : '';
  }
  function save(field, value) {
    settings[field] = value;
    try { localStorage.setItem(key, JSON.stringify(settings)); } catch {}
  }
  populate();
  speech?.addEventListener?.('voiceschanged', populate);
  volume.value = settings.volume;
  $('announce-volume-value').textContent = settings.volume + '%';
  signoff.value = settings.signoff;
  news.checked = settings.news;
  spots.checked = settings.spots;
  oneLiners.checked = settings.oneLiners;
  voice.addEventListener('change', () => save('voice', voice.value));
  volume.addEventListener('input', () => {
    save('volume', Number(volume.value));
    $('announce-volume-value').textContent = settings.volume + '%';
  });
  signoff.addEventListener('input', () => save('signoff', signoff.value.slice(0, 100)));
  news.addEventListener('change', () => save('news', news.checked));
  spots.addEventListener('change', () => save('spots', spots.checked));
  oneLiners.addEventListener('change', () => save('oneLiners', oneLiners.checked));
  return settings;
}

export function createJazzAnnouncer({ getContext, volume, selectedVoice = () => '', signoff = () => '',
  onStatus, onResumeFailure, fadeOut = () => {}, fadeIn = () => {}, setBandHold = null, browserVoice = null }) {
  const speech = window.speechSynthesis;
  const local = offlineVoice() ?? browserVoice;
  const inBrowser = Boolean(browserVoice && local === browserVoice);
  const onAndroid = Boolean(window.doodleJazzAndroid);
  const voiceName = onAndroid ? 'Android voice' : 'Piper Joe';
  let active = null, voiceContext;
  speech?.getVoices();

  function unlock(standaloneAndroid = false) {
    if ((!inBrowser && !standaloneAndroid) || selectedVoice()) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    try {
      // This output stays available while the band's separate clock is paused.
      voiceContext ??= new Context({ latencyHint: 'playback' });
      if (voiceContext.state !== 'running') void voiceContext.resume().catch(() => {});
    } catch { /* A device voice can still be used if this output is unavailable. */ }
  }

  function clearPlayback(job, cancelSpeech) {
    clearTimeout(job.timeout);
    clearTimeout(job.next);
    job.abort?.abort();
    if (job.audio) {
      job.audio.onended = job.audio.onerror = null;
      job.audio.pause();
      job.audio.removeAttribute('src');
      URL.revokeObjectURL(job.url);
    }
    if (job.source) {
      job.source.onended = null;
      try { job.source.stop(); } catch { /* Playback may not have started. */ }
      job.source.disconnect();
      job.outputGain.disconnect();
    }
    if (cancelSpeech && job.utterance) speech?.cancel();
  }

  async function finish(job, message = '', cancelSpeech = false) {
    if (active !== job || job.finishing) return;
    job.finishing = true;
    clearPlayback(job, cancelSpeech);
    await job.suspended.catch(() => {});
    if (active !== job) return;
    const ctx = job.holding ? job.context : null;
    if (ctx && ctx === getContext()) setBandHold?.(ctx, false);
    if (ctx && ctx === getContext() && ctx.state !== 'running' && ctx.state !== 'closed') {
      try { await ctx.resume(); } catch { /* The transport can resume after a browser interruption. */ }
    }
    if (active !== job) return;
    if (ctx && ctx === getContext() && ctx.state === 'running') fadeIn(ctx);
    active = null;
    onStatus(message || job.result || '', false);
    if (ctx && ctx === getContext() && ctx.state !== 'running') onResumeFailure();
  }

  function speakPart(job, index, retries = 1) {
    if (active !== job || job.finishing) return;
    if (index === job.parts.length) { void finish(job); return; }
    try {
      const utterance = new SpeechSynthesisUtterance(job.parts[index]);
      job.utterance = utterance;
      utterance.voice = job.voice;
      utterance.lang = job.voice.lang;
      utterance.volume = job.gain;
      utterance.rate = .92;
      function settle(error) {
        if (active !== job || job.finishing || job.utterance !== utterance) return;
        job.utterance = null;
        clearTimeout(job.timeout);
        if (!error) job.next = setTimeout(() => speakPart(job, index + 1), 85);
        else if (retries && ['interrupted', 'canceled', 'audio-busy'].includes(error)) {
          job.next = setTimeout(() => speakPart(job, index, retries - 1), 120);
        } else void finish(job, 'The announcer could not finish speaking.');
      }
      utterance.onend = () => settle();
      utterance.onerror = ({ error }) => settle(error || 'speech-error');
      // Some device voices stop long utterances. Give each short part its own watchdog.
      job.timeout = setTimeout(() => void finish(job, 'The announcer timed out.', true), 20000);
      speech.speak(utterance);
    } catch { void finish(job, 'The announcer could not speak.', true); }
  }

  function hold(job, caption) {
    job.holding = Boolean(job.context);
    job.suspended = Promise.resolve().then(async () => {
      if (active !== job || !job.context) return;
      await fadeOut(job.context);
      if (active !== job || job.finishing || job.context !== getContext()) return;
      if (setBandHold) setBandHold(job.context, true);
      else await job.context.suspend();
    });
    onStatus(caption, true);
    return job.suspended;
  }

  function playDeviceVoice(job, caption) {
    if (!job.voice) {
      void finish(job, 'Announcer needs an installed English voice.');
      return;
    }
    hold(job, caption).then(() => speakPart(job, 0)).catch(() => void finish(job, 'The announcer could not speak.', true));
  }

  async function playOfflineVoice(job, text, caption, preview) {
    let rendered, buffer;
    const output = onAndroid && setBandHold && job.context ? job.context : voiceContext;
    try {
      rendered = await local(text, job.abort.signal);
      if (active !== job || job.finishing) return;
      if (onAndroid || inBrowser) {
        if (output?.state !== 'running') throw new Error('Voice playback is unavailable.');
        if (onAndroid) {
          // A WebView media element would compete with the band service for Android audio focus.
          buffer = await output.decodeAudioData(rendered);
        } else {
          buffer = output.createBuffer(1, rendered.samples.length, rendered.sampleRate);
          buffer.copyToChannel(rendered.samples, 0);
        }
      }
    } catch {
      if (active !== job || job.finishing) return;
      const message = voiceName + ' could not prepare this announcement.';
      if (!job.voice) { void finish(job, message); return; }
      job.result = message + ' Used the device voice.';
      playDeviceVoice(job, message + ' Using the device voice…');
      return;
    }
    if (active !== job || job.finishing) return;
    const gain = volume(preview);
    if (!gain) { void finish(job); return; }
    try {
      const ended = () => void finish(job, preview ? voiceName + (inBrowser ? ' played on this device.' : ' played offline.') : '');
      if (buffer) {
        const outputGain = output.createGain();
        const source = output.createBufferSource();
        source.buffer = buffer;
        outputGain.gain.value = Math.min(1, gain);
        job.source = source;
        job.outputGain = outputGain;
        source.connect(outputGain).connect(output.destination);
        source.onended = ended;
      } else {
        job.url = URL.createObjectURL(new Blob([rendered], { type: 'audio/wav' }));
        const audio = job.audio = new Audio(job.url);
        audio.volume = Math.min(1, gain);
        audio.onended = ended;
        audio.onerror = () => void finish(job, voiceName + ' could not play.');
      }
      await hold(job, caption || 'Chad · ' + voiceName);
      if (active !== job || job.finishing) return;
      job.timeout = setTimeout(() => void finish(job, 'The announcer timed out.'), 65000);
      if (job.source) job.source.start();
      else await job.audio.play();
    } catch { void finish(job, voiceName + ' could not play.'); }
  }

  function say(text, { preview = false, caption = '' } = {}) {
    const ctx = getContext(), gain = volume(preview);
    if (active || (!preview && ctx?.state !== 'running')) return false;
    if (!gain) {
      if (preview) onStatus('Turn up the output and voice volumes to preview.', false);
      return false;
    }
    const voices = localEnglishVoices(speech), chosen = selectedVoice();
    const voice = voices.find(candidate => candidate.voiceURI === chosen) ?? voices.find(candidate => candidate.default) ?? voices[0];
    const useLocal = local && !chosen;
    if (!voice && !useLocal) {
      onStatus('Announcer needs an installed English voice.', false);
      return false;
    }
    const copy = text.trim(), closing = signoff().trim().replace(/^[.!?\s]+/u, '');
    const joined = closing && copy ? copy + (/[.!?]$/.test(copy) ? ' ' : '. ') + closing : copy;
    const parts = speechParts(joined);
    if (!parts.length) return false;
    const job = { context: ctx?.state === 'running' ? ctx : null, parts, voice,
      gain: Math.min(1, gain), suspended: Promise.resolve(), holding: false };
    active = job;
    if (useLocal) {
      unlock(onAndroid && (!setBandHold || !job.context));
      job.abort = new AbortController();
      onStatus('Preparing ' + voiceName + '…', true);
      void playOfflineVoice(job, joined, caption, preview);
    } else playDeviceVoice(job, caption || (preview ? 'Previewing voice…' : ''));
    return true;
  }

  return {
    say,
    unlock,
    speaking: () => Boolean(active),
    holds: ctx => Boolean(ctx && active?.holding && active.context === ctx),
    cancel(resume = true) {
      if (!active) {
        onStatus('', false);
        return;
      }
      if (resume) {
        void finish(active, '', true);
        return;
      }
      // Pause or Stop owns the transport now. Late speech callbacks are ignored.
      const job = active;
      active = null;
      clearPlayback(job, true);
      if (job.holding && job.context === getContext()) setBandHold?.(job.context, false);
      onStatus('', false);
    }
  };
}
