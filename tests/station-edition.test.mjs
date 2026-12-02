// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import test from 'node:test';
import { DJComposer } from '../jazz-core.mjs';
import { makeEdition } from '../scripts/render-station-edition.mjs';
import { makeJazzSettingsLink, readJazzSettingsLink } from '../jazz-share.mjs';
import { jazzMoodStationFits } from '../jazz-settings.mjs';

const link = 'https://example.invalid/jazz/?J82ihWzLSOfIItdXE';
const date = '2026-12-02';

test('each edition starts at the station and makes 36 repeatable five-minute arrangements', () => {
  for (const mood of ['sleepy', 'uppy']) {
    const plan = makeEdition(link, mood, date), opening = plan.chapters[0].settings;
    assert.equal(plan.seconds, 10800);
    assert.deepEqual(plan.chapters.map(c => c.start), Array.from({ length: 36 }, (_, i) => i * 300));
    assert.equal(new Set(plan.chapters.map(c => c.seed)).size, 36);
    assert.deepEqual(makeEdition(link, mood, date), plan);
    assert.notEqual(makeEdition(link, mood, '2026-12-03').chapters[0].seed, plan.chapters[0].seed);
    assert.deepEqual([opening.pianoStyle, opening.bassStyle, opening.beatPattern, opening.beatsPerBar],
      ['blues', 'genre', 'secondline', 3]);
    if (mood === 'uppy') assert.equal(opening.tempo, 130);
    assert(plan.chapters.every(c => c.settings.keyRoot === 1 && c.seconds === 300 && jazzMoodStationFits(c.settings, mood)));
    assert(new Set(plan.chapters.map(c => c.settings.beatsPerBar)).size > 1);
  }
});

test('the edition cannot acquire a feature or a vocal part even when its source enables them', () => {
  const on = { ...readJazzSettingsLink(link), featuredPlayer: 'piano', voice: true, sax: true,
    singer: true, bassSolos: true, pianoSolos: true, drumFills: true };
  const enabled = makeJazzSettingsLink(link, on, 'band');
  for (const c of makeEdition(enabled, 'uppy', date).chapters) {
    const s = c.settings;
    assert.equal(s.voice, false); assert.equal(s.featuredPlayer, 'none');
    const composer = new DJComposer({ ...s, seed: c.seed, swing: s.swing / 100 });
    while (composer.playedSeconds < c.seconds + 1) {
      const { info, events } = composer.nextBar();
      assert(!info.solo && !info.soloStarted && !info.saxPickup);
      assert(!events.some(e => e.instrument === 'scat' || e.instrument === 'sax'));
    }
  }
});
