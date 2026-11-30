// SPDX-License-Identifier: GPL-3.0-only
import { jazzSettingsCodeLength, makeJazzSettingsLink, readJazzSettingsLink } from './jazz-share.mjs?v=4';
import { validateJazzProgression } from './jazz-name-contract.mjs?v=4';

const prefix = 'S1';
const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const digestLength = 32;
const maxFavorites = 32;
// These indexes are part of the station link format.
const styles = ['swing', 'blues', 'bossa', 'bebop', 'cool', 'modal', 'latin', 'funk',
  'polka', 'waltz', 'secondline', 'manouche'];
const qualities = ['maj9', 'm9', '13', '7', '7♭9', 'ø7', '6/9', 'm6', '9'];
const invalid = () => new Error('Invalid Jazz station link.');
export const stationCode = /^S1[0-9a-f]{32}[0-9A-Za-z]{1,720}$/;

export function normalizeStationName(value) {
  if (typeof value !== 'string') throw new Error('Enter a station name.');
  const name = value.trim().normalize('NFC');
  if (name.length > 48 || /\p{Cc}/u.test(name)) throw new Error('Use a station name of up to 48 characters.');
  return name;
}

function encode(bytes) {
  let number = 1n; // Retain leading zero bytes.
  for (const byte of bytes) number = (number << 8n) | BigInt(byte);
  let result = '';
  for (; number; number /= 62n) result = alphabet[Number(number % 62n)] + result;
  return result;
}

function decode(code) {
  let number = 0n;
  for (const char of code) number = number * 62n + BigInt(alphabet.indexOf(char));
  const bytes = [];
  while (number >= 256n) {
    bytes.push(Number(number & 255n));
    number >>= 8n;
  }
  if (number !== 1n) throw invalid();
  return bytes.reverse();
}

async function digest(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes)));
  return Array.from(hash.subarray(0, digestLength / 2), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function makeJazzStationLink(address, settings, seed, favorites, name = '') {
  if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff) throw invalid();
  const url = new URL(makeJazzSettingsLink(address, settings, 'band'));
  const settingsCode = Array.from(url.search.slice(1), char => char.charCodeAt(0));
  const progressions = favorites.slice(0, maxFavorites);
  const bytes = [settingsCode.length, ...settingsCode, seed >>> 24, seed >>> 16 & 255, seed >>> 8 & 255, seed & 255, progressions.length];
  for (const { style, tonic, chords, weight = 1 } of progressions) {
    const genre = styles.indexOf(style);
    if (genre < 0 || !Number.isInteger(tonic) || tonic < 0 || tonic > 11 ||
        !Number.isInteger(weight) || weight < 1 || weight > 100) throw invalid();
    const progression = validateJazzProgression(chords);
    bytes.push(genre * 16 + tonic, weight, progression.length);
    for (const { root, quality } of progression) bytes.push(root * 16 + qualities.indexOf(quality));
  }
  const title = new TextEncoder().encode(normalizeStationName(name));
  if (title.length) bytes.push(title.length, ...title);
  url.search = prefix + await digest(bytes) + encode(bytes);
  return url.href;
}

export async function readJazzStationLink(address) {
  const url = new URL(address);
  const code = [...url.searchParams.keys()].find(key => key.startsWith(prefix));
  if (!code) return null;
  if (!stationCode.test(code)) throw invalid();
  const payload = code.slice(prefix.length + digestLength), bytes = decode(payload);
  if (encode(bytes) !== payload || await digest(bytes) !== code.slice(prefix.length, prefix.length + digestLength)) throw invalid();
  let offset = 0;
  const next = () => {
    if (offset >= bytes.length) throw invalid();
    return bytes[offset++];
  };
  const size = next();
  if (size < 3 || size > jazzSettingsCodeLength) throw invalid();
  url.search = String.fromCharCode(...Array.from({ length: size }, next));
  const settings = readJazzSettingsLink(url);
  const seed = (next() << 24 | next() << 16 | next() << 8 | next()) >>> 0, count = next();
  if (!settings || settings.drumSource !== 'band' || !seed || count > maxFavorites) throw invalid();
  const progressions = [];
  for (let i = 0; i < count; i++) {
    const header = next(), style = styles[header >> 4], tonic = header & 15;
    const weight = next(), length = next();
    if (!style || tonic > 11 || weight < 1 || weight > 100 || length < 1 || length > 8) throw invalid();
    const chords = Array.from({ length }, () => {
      const chord = next();
      return { root: chord >> 4, quality: qualities[chord & 15] };
    });
    progressions.push({ style, tonic, weight, chords: validateJazzProgression(chords) });
  }
  let name = '';
  if (offset < bytes.length) {
    const titleLength = next();
    if (!titleLength || titleLength !== bytes.length - offset) throw invalid();
    const title = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes.slice(offset)));
    name = normalizeStationName(title);
    if (!name || name !== title) throw invalid();
  }
  return { settings, seed, progressions, name };
}
