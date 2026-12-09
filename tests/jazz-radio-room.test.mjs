// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import test from 'node:test';
import { radioHttpsUrl, validateRadioStream, makeBroadcasterSetup } from '../jazz-radio-room.mjs';

test('radio accepts direct HTTPS links and rejects credentials and executable or insecure schemes', () => {
  assert.equal(radioHttpsUrl(' https://radio.example/live.mp3 '), 'https://radio.example/live.mp3');
  for (const value of ['http://radio.example/live', 'javascript:alert(1)', 'data:audio/wav;base64,AA',
    'https://user:password@radio.example/live', '//radio.example/live', '', {}, 'https://radio.example/' + 'a'.repeat(2048)]) {
    assert.throws(() => radioHttpsUrl(value), /HTTPS/);
  }
});

test('stored stream records have bounded names and only explicit stream fields', () => {
  assert.deepEqual(validateRadioStream({ name: ' My radio ', url: 'https://radio.example/live', homepage: ' https://radio.example ', token: 'private' }),
    { name: 'My radio', url: 'https://radio.example/live', homepage: 'https://radio.example/' });
  assert.equal(validateRadioStream({ name: 'x'.repeat(200), url: 'https://radio.example' }).name.length, 72);
  assert.throws(() => validateRadioStream({ name: ' ', url: 'https://radio.example' }), /name/);
  assert.throws(() => validateRadioStream({ name: 'Radio', url: 'https://radio.example', homepage: 'http://radio.example' }), /HTTPS/);
  assert.throws(() => validateRadioStream({ name: 'Radio', url: 'https://radio.example', homepage: { url: 'https://radio.example' } }), /HTTPS/);
});

test('broadcast setup includes music but excludes raw profile, health, calendar, history and credentials', () => {
  const setup = makeBroadcasterSetup({ tempo: 88, style: 'cool', heartRate: 115,
    personality: { density: 30, repetition: 75, harmony: 70, syncopation: 45, heartRate: 115 },
    profile: { name: 'Private profile', energy: 30 }, calendar: ['Private appointment'],
    listeningHistory: ['Private favorite'], accessToken: 'private-secret' }, 'https://moswald14.github.io/doodle-jazz/?J123');
  assert.equal(setup.settings.tempo, 88);
  assert.equal(setup.settings.style, 'cool');
  assert.deepEqual(setup.settings.personality, { density: 30, repetition: 75, harmony: 70, syncopation: 45 });
  assert.equal(setup.streamUrl, null);
  assert.match(setup.status, /No broadcast server/);
  assert.equal(setup.stationPage, 'https://moswald14.github.io/doodle-jazz/?J123');
  const serialized = JSON.stringify(setup);
  for (const privateKey of ['heartRate', 'profile', 'calendar', 'listeningHistory', 'accessToken', 'private-secret']) {
    assert(!serialized.includes(privateKey), privateKey);
  }
});
