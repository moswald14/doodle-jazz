// SPDX-License-Identifier: GPL-3.0-only
import { validateRadioSettings } from './jazz-radio-contract.mjs';

const parameter = 'settings';
const playback = ['muted', 'night', 'neverStop', 'voice'];
const parts = ['piano', 'bass', 'drums'];

function validateSettings(value) {
  if (value?.version !== 1) throw new Error('Unknown settings link version.');
  const settings = validateRadioSettings(value);
  if (!Number.isInteger(value.volume) || value.volume < 0 || value.volume > 100 ||
      !['beatmap', 'band'].includes(value.drumSource) ||
      playback.some(key => typeof value[key] !== 'boolean') ||
      parts.some(key => typeof value.trackMutes?.[key] !== 'boolean')) {
    throw new Error('Invalid playback settings.');
  }

  return {
    ...settings,
    // Preserve the browser slider even in a genre that normally starts straight.
    swing: value.swing,
    volume: value.volume,
    ...Object.fromEntries(playback.map(key => [key, value[key]])),
    trackMutes: Object.fromEntries(parts.map(key => [key, value.trackMutes[key]])),
    drumSource: value.drumSource
  };
}

export function readJazzSettingsLink(address) {
  const value = new URL(address).searchParams.get(parameter);
  if (value === null) return null;
  if (value.length > 2048) throw new Error('This settings link is too large.');
  return validateSettings(JSON.parse(value));
}

export function makeJazzSettingsLink(address, prefs, drumSource) {
  const version = 1;
  const settings = validateSettings({ ...prefs, version, drumSource });
  const url = new URL(address);
  url.search = '';
  url.hash = '';
  url.searchParams.set(parameter, JSON.stringify({ version, ...settings }));
  return url.href;
}
