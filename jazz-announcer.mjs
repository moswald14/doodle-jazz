// SPDX-License-Identifier: GPL-3.0-only
function localEnglishVoices(speech) {
  return speech?.getVoices().filter(voice => voice.localService && /^en\b/i.test(voice.lang)) ?? [];
}

export function createJazzVoiceSettings() {
  const key = 'doodle-jazz-announcer-v1';
  const $ = id => document.getElementById(id);
  const voice = $('announce-voice'), volume = $('announce-volume'), clock = $('announce-clock'), signoff = $('announce-signoff');
  let stored;
  try { stored = JSON.parse(localStorage.getItem(key)); } catch {}
  const settings = {
    voice: typeof stored?.voice === 'string' ? stored.voice.slice(0, 256) : '',
    volume: Number.isInteger(stored?.volume) && stored.volume >= 0 && stored.volume <= 100 ? stored.volume : 100,
    clock: stored?.clock !== false,
    signoff: typeof stored?.signoff === 'string' ? stored.signoff.slice(0, 100) : ''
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
  clock.checked = settings.clock;
  signoff.value = settings.signoff;
  voice.addEventListener('change', () => save('voice', voice.value));
  volume.addEventListener('input', () => {
    save('volume', Number(volume.value));
    $('announce-volume-value').textContent = settings.volume + '%';
  });
  clock.addEventListener('change', () => save('clock', clock.checked));
  signoff.addEventListener('input', () => save('signoff', signoff.value.slice(0, 100)));
  return settings;
}

export function createJazzAnnouncer({ getContext, volume, selectedVoice = () => '', onStatus, onResumeFailure }) {
  const speech = window.speechSynthesis;
  let active = null;
  speech?.getVoices();

  async function finish(job, message = '', cancelSpeech = false) {
    if (active !== job || job.finishing) return;
    job.finishing = true;
    clearTimeout(job.timeout);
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

  function say(text, { preview = false } = {}) {
    const ctx = getContext(), gain = volume(preview);
    if (active || (!preview && ctx?.state !== 'running')) return;
    if (!gain) {
      if (preview) onStatus('Turn up the output and voice volumes to preview.', false);
      return;
    }
    const voices = localEnglishVoices(speech), chosen = selectedVoice();
    const voice = voices.find(candidate => candidate.voiceURI === chosen) ?? voices.find(candidate => candidate.default) ?? voices[0];
    if (!voice) {
      onStatus('Announcer needs an installed English voice.', false);
      return;
    }
    const job = { context: ctx?.state === 'running' ? ctx : null };
    active = job;
    job.suspended = Promise.resolve().then(() => { if (active === job) return job.context?.suspend(); });
    onStatus(preview ? 'Previewing voice…' : '', true);
    job.suspended.then(() => {
      if (active !== job || job.finishing) return;
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.volume = gain;
      utterance.rate = .96;
      utterance.onend = () => void finish(job);
      utterance.onerror = ({ error }) => void finish(job, ['canceled', 'interrupted'].includes(error)
        ? '' : 'The announcer could not speak.');
      job.timeout = setTimeout(() => void finish(job, 'The announcer timed out.', true), 22000);
      speech.speak(utterance);
    }).catch(() => void finish(job, 'The announcer could not speak.', true));
  }

  return {
    say,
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
      speech.cancel();
      onStatus('', false);
    }
  };
}
