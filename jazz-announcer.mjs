// SPDX-License-Identifier: GPL-3.0-only
export function createJazzAnnouncer({ getContext, volume, onStatus, onResumeFailure }) {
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
    if (ctx === getContext() && ctx.state !== 'running' && ctx.state !== 'closed') {
      try { await ctx.resume(); } catch { /* The transport can resume after a browser interruption. */ }
    }
    if (active !== job) return;
    active = null;
    onStatus(message, false);
    if (ctx === getContext() && ctx.state !== 'running') onResumeFailure();
  }

  function say(text) {
    const ctx = getContext(), gain = volume();
    if (active || !gain || ctx?.state !== 'running') return;
    const voice = speech?.getVoices().find(candidate => candidate.localService && /^en\b/i.test(candidate.lang));
    if (!voice) {
      onStatus('Announcer needs an installed English voice.', false);
      return;
    }
    const job = { context: ctx };
    active = job;
    job.suspended = Promise.resolve().then(() => { if (active === job) return ctx.suspend(); });
    onStatus('', true);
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
    holds: ctx => active !== null && active.context === ctx,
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
