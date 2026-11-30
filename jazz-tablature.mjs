// SPDX-License-Identifier: GPL-3.0-only
import { finishNotation, notationElement, notationStep, stepsPerBeat } from './jazz-notation.mjs?v=3';

// Open-string MIDI pitches and labels, in the order shown on the page.
const guitar = { tuning: [64, 59, 55, 50, 45, 40], strings: ['e', 'B', 'G', 'D', 'A', 'E'], maxFret: 22 };
const bass = { tuning: [43, 38, 33, 28], strings: ['G', 'D', 'A', 'E'], maxFret: 20 };
export const jazzTabStrings = { guitar: guitar.strings, bass: bass.strings };
const drumRows = [
  ['ride', 'Ride'], ['hat', 'Hi-hat'], ['foot', 'Pedal'], ['snare', 'Snare'],
  ['stick', 'Rim'], ['brush', 'Brush'], ['sweep', 'Sweep'], ['kick', 'Kick']
];

function fingerNotes(pitches, { tuning, maxFret }, priorPosition) {
  const notes = [...pitches].map(([pitch, required]) => {
    const shifts = required ? [0] : [0, -12, 12, -24];
    const options = shifts.flatMap(shift => tuning.flatMap((open, string) => {
      const note = pitch + shift, fret = note - open;
      return fret < 0 || fret > maxFret ? [] : [{ string, fret, note, cost: Math.abs(shift) * 10 + fret / 2 }];
    }));
    return { required, options };
  }).sort((a, b) => Number(b.required) - Number(a.required));
  const held = [];
  let best = { cost: Infinity, frets: [], position: priorPosition };

  // Keep the melody and bass at their sounding pitches. Prefer exact chord tones,
  // with octave changes available when those tones do not fit a single hand position.
  function search(index, strings, low, high, cost) {
    if (cost >= best.cost) return;
    if (index === notes.length) {
      const position = high ? low : priorPosition;
      const score = cost + Math.abs(priorPosition - position) * 2 + (high ? (high - low) * 4 : 0);
      if (score < best.cost) best = { cost: score, position, frets: held.slice() };
      return;
    }
    for (const choice of notes[index].options) {
      const used = 1 << choice.string, { fret, note } = choice;
      if (strings & used || held.some(current => current.note === note)) continue;
      const nextLow = fret ? Math.min(low, fret) : low, nextHigh = Math.max(high, fret);
      if (nextHigh - nextLow > 4) continue;
      held.push(choice);
      search(index + 1, strings | used, nextLow, nextHigh, cost + choice.cost);
      held.pop();
    }
    if (!notes[index].required) search(index + 1, strings, low, high, cost + 1600);
  }
  search(0, 0, Infinity, 0, 0);
  return best;
}

function writeFrets(onsets, instrument) {
  let position = 3;
  return onsets.map(pitches => {
    if (!pitches.size) return [];
    const hand = fingerNotes(pitches, instrument, position);
    position = hand.position;
    return hand.frets;
  });
}

export function writeJazzTab(notes, beats) {
  const steps = beats * stepsPerBeat;
  const guitarNotes = Array.from({ length: steps }, () => new Map());
  const bassNotes = Array.from({ length: steps }, () => new Map());
  const drums = Array.from({ length: steps }, () => new Set());
  for (const event of notes) {
    const at = notationStep(event.beat, steps);
    if (event.role === 'drums') {
      drums[at].add(event.instrument);
      continue;
    }
    const pitches = (event.role === 'bass' ? bassNotes : guitarNotes)[at];
    if (Number.isInteger(event.note)) {
      pitches.set(event.note, event.role !== 'piano' || pitches.get(event.note) === true);
    }
  }
  return { guitar: writeFrets(guitarNotes, guitar), bass: writeFrets(bassNotes, bass), drums };
}

export function drawJazzTabMeasure(mount, info, { printWidth = 0 } = {}) {
  const { beatsPerBar: beats, beatOnly } = info;
  const tab = writeJazzTab(info.scoreNotes, beats);
  const left = 66, rowHeight = 17;
  const stepWidth = Math.max(23, (printWidth - left - 12) / tab.drums.length);
  const right = left + tab.drums.length * stepWidth;
  const stepX = tab.drums.map((_, at) => left + (at + .5) * stepWidth);
  const width = right + 12;
  const svg = notationElement('svg', { class: 'notation-tablature' });
  const labels = notationElement('g', { class: 'notation-labels' });
  const beatY = beatOnly ? 23 : 44;
  labels.append(notationElement('text', { class: 'notation-tab-timing', x: 12, y: beatY }, beats + '/4'));
  for (let beat = 0; beat < beats; beat++) {
    labels.append(notationElement('text', {
      class: 'notation-tab-timing', x: stepX[beat * stepsPerBeat], y: beatY, 'text-anchor': 'middle'
    }, String(beat + 1)));
  }
  let top = beatY + 24;

  function drawPart(name, rows, hits, detail) {
    const group = notationElement('g', { 'data-tab-part': name.toLowerCase() });
    const first = top + 17, last = first + (rows.length - 1) * rowHeight;
    group.append(notationElement('text', { class: 'notation-tab-title', x: 12, y: top }, name));
    if (detail) group.append(notationElement('text', { class: 'notation-tab-timing', x: left + 8, y: top }, detail));
    for (let at = 0; at <= stepX.length; at++) {
      const x = left + at * stepWidth;
      group.append(notationElement('line', {
        class: at % stepsPerBeat ? 'notation-tab-grid' : 'notation-tab-bar',
        x1: x, x2: x, y1: first - 6, y2: last + 6
      }));
    }
    rows.forEach((text, row) => {
      const y = first + row * rowHeight;
      group.append(notationElement('text', { class: 'notation-tab-string', x: 12, y }, text),
        notationElement('line', { class: 'notation-tab-stave', x1: left, x2: right, y1: y, y2: y }));
    });
    hits.forEach((entries, at) => {
      for (const { string, fret } of entries) group.append(notationElement('text', {
        class: 'notation-tab-fret', x: stepX[at], y: first + string * rowHeight
      }, String(fret)));
    });
    svg.append(group);
    top = last + 35;
  }

  if (!beatOnly) {
    drawPart('Guitar', guitar.strings, tab.guitar, 'from piano');
    drawPart('Bass', bass.strings, tab.bass);
  }
  const rows = info.beatmapName ? [['beatmap', 'Hits']] : drumRows;
  drawPart('Drums', rows.map(([, label]) => label), tab.drums.map(hits => rows.flatMap(([piece], string) =>
    hits.has(piece) ? [{ string, fret: '×' }] : [])));
  mount.append(svg);
  return finishNotation(svg, info, { width, height: top - 18, labels, stepX, cursorTop: beatY + 5, chordY: 23,
    description: beatOnly ? 'drum tablature' : 'guitar and bass tablature with drum hits' });
}
