// SPDX-License-Identifier: GPL-3.0-only
import { JAZZ_DEFAULT_SETTINGS, validateRadioSettings } from './jazz-radio-contract.mjs?v=7';

const STORAGE = 'doodle-jazz-radio-streams-v1';
export const MAX_RADIO_STREAMS = 12;
export const RADIO_HOSTS = Object.freeze({ Icecast: 'https://icecast.org/', AzuraCast: 'https://www.azuracast.com/' });
export function radioHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('Use a complete HTTPS address.');
  let url;
  try { url = new URL(value.trim()); } catch { throw new Error('Use a complete HTTPS address.'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use HTTPS without embedded account credentials.');
  return url.href;
}
export function validateRadioStream(value) {
  const name = typeof value?.name === 'string' ? value.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 72) : '';
  if (!name) throw new Error('Give this stream a name.');
  const homepage = value.homepage == null || typeof value.homepage === 'string' && !value.homepage.trim() ? '' : radioHttpsUrl(value.homepage);
  return { name, url: radioHttpsUrl(value.url), homepage };
}
export function makeBroadcasterSetup(settings, stationLink) {
  const source = settings && typeof settings === 'object' ? settings : {};
  const music = validateRadioSettings({ ...JAZZ_DEFAULT_SETTINGS, ...source });
  if (source.personality && typeof source.personality === 'object') {
    music.personality = Object.fromEntries(['density', 'repetition', 'harmony', 'syncopation']
      .filter(key => Number.isFinite(source.personality[key])).map(key => [key, Math.max(0, Math.min(100, source.personality[key]))]));
  }
  return { format: 'doodle-jazz-broadcast-setup-v1', createdAt: new Date().toISOString(),
    stationPage: radioHttpsUrl(stationLink), settings: music, streamUrl: null,
    status: 'No broadcast server connected',
    nextStep: 'Feed DoodleJazz audio into an encoder and a stream server. Share its direct audio URL so listeners hear the same broadcast.',
    hosting: { ...RADIO_HOSTS } };
}

export function createJazzRadioRoom({ root, getSettings, getStationLink, pauseBand = () => {}, onStatus = () => {} }) {
  if (!root?.replaceChildren) throw new Error('A World Radio container is required.');
  const listeners = [], objectUrls = new Set();
  let streams = [], activeUrl = '', destroyed = false, playRequest = 0;
  const node = (tag, text, className) => { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
  const listen = (el, event, handler) => { el.addEventListener(event, handler); listeners.push(() => el.removeEventListener(event, handler)); };
  const button = text => { const el = node('button', text); el.type = 'button'; return el; };
  const heading = node('h2', 'World Radio');
  const intro = node('p', 'Keep a personal jazz station here, or tune into a public audio stream you choose.', 'radio-room-intro');
  const grid = node('div', '', 'radio-room-grid'), publicCard = node('section'), ownCard = node('section');
  publicCard.append(node('h3', 'Tune into a stream'), node('p', 'Add a direct HTTPS audio URL from a station. Your saved list stays on this device.'));
  const form = node('form', '', 'radio-room-form');
  function field(label, type, placeholder, required = false) {
    const wrapper = node('label', label), input = node('input');
    input.type = type; input.placeholder = placeholder; input.required = required; input.maxLength = type === 'url' ? 2048 : 72;
    wrapper.append(input); form.append(wrapper); return input;
  }
  const name = field('Station name', 'text', 'Name your stream', true);
  const streamUrl = field('Direct audio URL', 'url', 'https://your-station.example/stream', true);
  const homepage = field('Homepage (optional)', 'url', 'https://your-station.example');
  const add = button('Save stream'); add.type = 'submit'; form.append(add);
  const list = node('ul', '', 'radio-room-streams'), audio = node('audio');
  audio.controls = true; audio.preload = 'none'; audio.hidden = true; audio.setAttribute('aria-label', 'Public radio stream');
  const playing = node('p', '', 'radio-room-playing');
  publicCard.append(form, list, playing, audio);
  ownCard.append(node('h3', 'Share your DoodleJazz station'), node('p', 'Your band is generated on this device. A station link opens its musical recipe; it does not synchronize a live broadcast.'));
  const copy = button('Copy my station link'), setup = button('Download broadcaster setup');
  const actions = node('div', '', 'radio-room-actions'); actions.append(copy, setup);
  const fallback = node('input'); fallback.type = 'url'; fallback.readOnly = true; fallback.hidden = true; fallback.setAttribute('aria-label', 'Your DoodleJazz station link');
  ownCard.append(actions, fallback, node('strong', 'No broadcast server connected'),
    node('p', 'For a shared broadcast, one running audio source and a stream server deliver the same performance to everyone. The setup download contains musical settings and your public station link.'));
  const hosts = node('div', '', 'radio-room-hosts');
  for (const [title, href] of Object.entries(RADIO_HOSTS)) { const link = node('a', title); link.href = href; link.target = '_blank'; link.rel = 'noopener noreferrer'; hosts.append(link); }
  ownCard.append(hosts, node('p', 'Hosting software, server operation and directory listing are separate steps.', 'radio-room-small'));
  const status = node('p', '', 'radio-room-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  grid.append(publicCard, ownCard); root.classList.add('jazz-radio-room'); root.replaceChildren(heading, intro, grid, status);
  const say = message => { if (destroyed) return; status.textContent = message; onStatus(message); };
  function persist() { try { localStorage.setItem(STORAGE, JSON.stringify(streams)); return true; } catch { return false; } }
  function pause() { playRequest++; audio.pause(); }
  function stopStream() { pause(); audio.removeAttribute('src'); audio.load(); audio.hidden = true; playing.textContent = ''; activeUrl = ''; }
  async function tune(stream) {
    const request = ++playRequest;
    try {
      await pauseBand();
      if (destroyed || request !== playRequest) return;
      activeUrl = stream.url; audio.src = stream.url; audio.hidden = false;
      playing.textContent = 'Public stream: ' + stream.name;
      try { await audio.play(); } catch { if (request === playRequest) say('Press Play in the radio controls to start this stream.'); }
    } catch { say('Pause the jazz band before starting this stream.'); }
  }
  function refresh() {
    list.replaceChildren();
    if (!streams.length) { list.append(node('li', 'Your stream shelf is empty. Add a station above.', 'radio-room-empty')); return; }
    for (const stream of streams) {
      const row = node('li'), title = node('div', '', 'radio-room-stream-title');
      title.append(node('strong', stream.name), node('small', new URL(stream.url).hostname));
      const play = button('Listen'), remove = button('Remove');
      play.setAttribute('aria-label', 'Listen to ' + stream.name); remove.setAttribute('aria-label', 'Remove ' + stream.name);
      play.addEventListener('click', () => void tune(stream));
      remove.addEventListener('click', () => {
        if (activeUrl === stream.url) stopStream();
        streams = streams.filter(item => item.url !== stream.url);
        const saved = persist(); refresh(); say(saved ? 'Stream removed.' : 'Removed for this session only; browser storage is unavailable.');
      });
      row.append(title, play, remove);
      if (stream.homepage) { const link = node('a', 'Website'); link.href = stream.homepage; link.target = '_blank'; link.rel = 'noopener noreferrer'; row.append(link); }
      list.append(row);
    }
  }
  listen(form, 'submit', event => {
    event.preventDefault();
    try {
      const entry = validateRadioStream({ name: name.value, url: streamUrl.value, homepage: homepage.value });
      const previous = streams.filter(stream => stream.url !== entry.url);
      if (previous.length >= MAX_RADIO_STREAMS) throw new Error('Keep up to 12 streams. Remove one before adding another.');
      streams = [entry, ...previous]; const saved = persist(); form.reset(); refresh();
      say(saved ? 'Stream saved. Choose Listen when you are ready.' : 'Available for this session only; browser storage is unavailable.');
    } catch (error) { say(error.message); }
  });
  listen(audio, 'play', () => { Promise.resolve().then(pauseBand).catch(() => { pause(); say('Pause the jazz band before playing this stream.'); }); });
  listen(audio, 'playing', () => say('Playing the selected public stream.'));
  listen(audio, 'waiting', () => say('Buffering the public stream…'));
  listen(audio, 'error', () => say('This stream could not play. Check its direct audio URL, format and availability.'));
  listen(copy, 'click', async () => {
    try {
      const link = radioHttpsUrl(await getStationLink());
      if (destroyed) return;
      try { await navigator.clipboard.writeText(link); fallback.hidden = true; say('Station link copied.'); }
      catch { fallback.value = link; fallback.hidden = false; fallback.focus(); fallback.select(); say('Copy the selected station link.'); }
    } catch (error) { say(error.message || 'The station link could not be created.'); }
  });
  listen(setup, 'click', async () => {
    try {
      const data = makeBroadcasterSetup(getSettings(), await getStationLink());
      if (destroyed) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' })); objectUrls.add(url);
      const link = node('a'); link.href = url; link.download = 'DoodleJazz-Broadcaster-Setup.json'; link.click();
      setTimeout(() => { URL.revokeObjectURL(url); objectUrls.delete(url); }, 30000);
      say('Broadcaster setup downloaded. A running source and stream server are still required.');
    } catch (error) { say(error.message || 'Broadcaster setup could not be downloaded.'); }
  });
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE) || '[]');
    if (Array.isArray(stored)) for (const item of stored.slice(0, MAX_RADIO_STREAMS)) {
      try { const entry = validateRadioStream(item); if (!streams.some(stream => stream.url === entry.url)) streams.push(entry); } catch {}
    }
  } catch { say('Browser storage is unavailable. Streams can still be used in this session.'); }
  refresh();
  return { pause, refresh, destroy() { destroyed = true; stopStream(); listeners.forEach(remove => remove()); objectUrls.forEach(url => URL.revokeObjectURL(url)); objectUrls.clear(); root.replaceChildren(); } };
}
