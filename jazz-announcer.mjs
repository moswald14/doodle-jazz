// SPDX-License-Identifier: GPL-3.0-only
const defaultSignoff = 'This is Chad with Doodle Jazz.';
const newsCadences = [0, 1, 2, 4];

function localEnglishVoices(speech) {
  return speech?.getVoices().filter(voice => voice.localService && /^en\b/i.test(voice.lang)) ?? [];
}

function speechParts(text) {
  const limit = 96, parts = [];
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

export function createJazzVoiceSettings() {
  const key = 'doodle-jazz-announcer-v1';
  const $ = id => document.getElementById(id);
  const voice = $('announce-voice'), volume = $('announce-volume'), signoff = $('announce-signoff');
  const news = $('announce-news-every'), spots = $('announce-spots'), oneLiners = $('announce-one-liners');
  let stored;
  try { stored = JSON.parse(localStorage.getItem(key)); } catch {}
  const settings = {
    voice: typeof stored?.voice === 'string' ? stored.voice.slice(0, 256) : '',
    volume: Number.isInteger(stored?.volume) && stored.volume >= 0 && stored.volume <= 100 ? stored.volume : 100,
    signoff: typeof stored?.signoff === 'string' ? stored.signoff.slice(0, 100) : defaultSignoff,
    newsEvery: newsCadences.includes(stored?.newsEvery) ? stored.newsEvery : stored?.news === true ? 1 : 0,
    spots: stored?.spots !== false,
    oneLiners: stored?.oneLiners !== false
  };
  const speech = window.speechSynthesis;
  function populate() {
    const options = localEnglishVoices(speech);
    voice.replaceChildren(new Option('Device default', ''), ...options.map(item => new Option(item.name, item.voiceURI)));
    voice.value = options.some(item => item.voiceURI === settings.voice) ? settings.voice : '';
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
  news.value = settings.newsEvery;
  spots.checked = settings.spots;
  oneLiners.checked = settings.oneLiners;
  voice.addEventListener('change', () => save('voice', voice.value));
  volume.addEventListener('input', () => {
    save('volume', Number(volume.value));
    $('announce-volume-value').textContent = settings.volume + '%';
  });
  signoff.addEventListener('input', () => save('signoff', signoff.value.slice(0, 100)));
  news.addEventListener('change', () => {
    const cadence = Number(news.value);
    if (newsCadences.includes(cadence)) save('newsEvery', cadence);
  });
  spots.addEventListener('change', () => save('spots', spots.checked));
  oneLiners.addEventListener('change', () => save('oneLiners', oneLiners.checked));
  return settings;
}

export function createJazzAnnouncer({ getContext, volume, selectedVoice = () => '', signoff = () => '', onStatus, onResumeFailure }) {
  const speech = window.speechSynthesis;
  let active = null;
  speech?.getVoices();

  async function finish(job, message = '', cancelSpeech = false) {
    if (active !== job || job.finishing) return;
    job.finishing = true;
    clearTimeout(job.timeout);
    clearTimeout(job.next);
    if (cancelSpeech) speech.cancel();
    await job.suspended.catch(() => {});
    if (active !== job) return;
    const ctx = job.context;
    if (ctx && ctx === getContext() && ctx.state !== 'running' && ctx.state !== 'closed') {
      try { await ctx.resume(); } catch { /* The transport can resume after a browser interruption. */ }
    }
    if (active !== job) return;
    active = null;
    onStatus(message, false);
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
      utterance.rate = .96;
      function settle(error) {
        if (active !== job || job.finishing || job.utterance !== utterance) return;
        job.utterance = null;
        clearTimeout(job.timeout);
        if (!error) job.next = setTimeout(() => speakPart(job, index + 1), 45);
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

  function say(text, { preview = false, caption = '' } = {}) {
    const ctx = getContext(), gain = volume(preview);
    if (active || (!preview && ctx?.state !== 'running')) return false;
    if (!gain) {
      if (preview) onStatus('Turn up the output and voice volumes to preview.', false);
      return false;
    }
    const voices = localEnglishVoices(speech), chosen = selectedVoice();
    const voice = voices.find(candidate => candidate.voiceURI === chosen) ?? voices.find(candidate => candidate.default) ?? voices[0];
    if (!voice) {
      onStatus('Announcer needs an installed English voice.', false);
      return false;
    }
    const copy = text.trim(), closing = signoff().trim().replace(/^[.!?\s]+/u, '');
    const joined = closing && copy ? copy + (/[.!?]$/.test(copy) ? ' ' : '. ') + closing : copy;
    const parts = speechParts(joined);
    if (!parts.length) return false;
    const job = { context: ctx?.state === 'running' ? ctx : null, parts, voice, gain: Math.min(1, gain) };
    active = job;
    job.suspended = Promise.resolve().then(() => { if (active === job) return job.context?.suspend(); });
    onStatus(caption || (preview ? 'Previewing voice…' : ''), true);
    job.suspended.then(() => speakPart(job, 0)).catch(() => void finish(job, 'The announcer could not speak.', true));
    return true;
  }

  return {
    say,
    speaking: () => Boolean(active),
    holds: ctx => Boolean(ctx && active?.context === ctx),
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
      clearTimeout(job.timeout);
      clearTimeout(job.next);
      speech.cancel();
      onStatus('', false);
    }
  };
}
