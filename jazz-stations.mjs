// SPDX-License-Identifier: GPL-3.0-only
import { normalizeStationName, readJazzStationLink, stationCode } from './jazz-station-link.mjs?v=6';

const storageKey = 'doodle-jazz-stations-v1';

function readStations() {
  try {
    const stations = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(stations)) return stations.filter(entry => typeof entry?.name === 'string' &&
      entry.name.length > 0 && entry.name.length <= 48 && typeof entry.code === 'string' && stationCode.test(entry.code));
  } catch {}
  return [];
}

export function createJazzStations(buildLink) {
  const form = document.getElementById('station-save');
  const nameField = document.getElementById('station-name');
  const save = document.getElementById('station-save-button');
  const list = document.getElementById('saved-stations');
  const choices = document.getElementById('station-choice');
  const open = document.getElementById('station-open');
  const status = document.getElementById('station-status');

  function stationURL(code) {
    const url = new URL(location.pathname, location.href);
    url.search = code;
    return url.href;
  }

  function updateLink() {
    if (stationCode.test(choices.value)) open.href = stationURL(choices.value);
    else open.removeAttribute('href');
  }

  function render(selected = choices.value) {
    const stations = readStations();
    choices.replaceChildren(...stations.map(entry => new Option(entry.name, entry.code)));
    if (stations.some(entry => entry.code === selected)) choices.value = selected;
    list.hidden = !stations.length;
    updateLink();
  }

  choices.addEventListener('change', updateLink);
  window.addEventListener('storage', event => { if (event.key === storageKey) render(); });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    try {
      const name = normalizeStationName(nameField.value);
      if (!name) throw new Error('Enter a station name.');
      const code = new URL(await buildLink(name)).search.slice(1);
      const stations = readStations();
      if (stations.some(entry => entry.name.toLowerCase() === name.toLowerCase())) {
        throw new Error('That name is already in use. Choose another name.');
      }
      localStorage.setItem(storageKey, JSON.stringify([...stations, { name, code }]));
      render(code);
      status.textContent = 'Saved “' + name + '” in this browser.';
      form.reset();
    } catch (error) {
      status.textContent = error.message || 'The station could not be saved in this browser.';
    } finally { save.disabled = false; }
  });
  render();
  return {
    async next(currentName) {
      const stations = readStations();
      const current = stations.findIndex(entry => entry.name === currentName);
      for (let i = 1; i <= stations.length; i++) {
        const entry = stations[(current + i) % stations.length];
        try { return await readJazzStationLink(stationURL(entry.code)); } catch { /* Skip a damaged saved link. */ }
      }
      return null;
    }
  };
}
