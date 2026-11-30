// SPDX-License-Identifier: GPL-3.0-only
export const stepsPerBeat = 4;
const figures = [
  [16, 'w'], [12, 'h', 1], [8, 'h'], [6, 'q', 1],
  [4, 'q'], [3, '8', 1], [2, '8'], [1, '16']
];
const pitches = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'];
const drumHeads = {
  ride: 'f/5/x2', hat: 'g/5/x2', foot: 'd/4/x2', kick: 'f/4',
  stick: 'b/4/x2', snare: 'c/5', brush: 'c/5', sweep: 'a/4/x2', beatmap: 'b/4/x2'
};
const staves = [
  { clef: 'treble', voices: ['melody', 'right'] },
  { clef: 'bass', voices: ['left'] },
  { clef: 'bass', voices: ['bass'], label: 'Bass' },
  { clef: 'percussion', voices: ['drums'], label: 'Drums' }
];
const midiKey = note => pitches[note % 12] + '/' + (Math.floor(note / 12) - 1);
export const notationStep = (beat, total) => Math.min(total - 1, Math.max(0, Math.round(beat * stepsPerBeat)));

// Quantize written time while preserving each pitch and the start of each chord.
// Swing, piano rolls and drum timing variations remain in the audio.
export function writeJazzMeasure(notes, beatsPerBar) {
  const total = beatsPerBar * stepsPerBeat;
  const tracks = { melody: new Map(), right: new Map(), left: new Map(), bass: new Map(), drums: new Map() };
  for (const event of notes) {
    const at = notationStep(event.beat, total), drums = event.role === 'drums';
    const role = event.role === 'piano' ? event.note >= 60 ? 'right' : 'left' : event.role;
    const head = drums ? drumHeads[event.instrument] : event.note;
    if (head === undefined || !Object.hasOwn(tracks, role)) continue;
    const track = tracks[role], hit = track.get(at) ?? { heads: new Set(), length: 0 };
    const length = drums ? stepsPerBeat - at % stepsPerBeat : Math.round(event.length * stepsPerBeat);
    hit.heads.add(head);
    hit.length = Math.max(hit.length, length, 1);
    track.set(at, hit);
  }
  return Object.fromEntries(Object.entries(tracks).map(([role, track]) => {
    const written = [];
    const starts = [...track.keys()].sort((a, b) => a - b);
    let at = 0;
    function write(until, keys = []) {
      let continuation = false;
      while (at < until) {
        const [steps, duration, dots = 0] = figures.find(([steps, , dots]) =>
          steps <= until - at && at % (dots ? steps * 2 / 3 : steps) === 0 &&
          (keys.length || !dots));
        written.push({ at, steps, duration, dots, keys, continuation });
        at += steps;
        continuation = keys.length > 0;
      }
    }
    starts.forEach((start, index) => {
      const { heads, length } = track.get(start);
      const keys = role === 'drums' ? [...heads] : [...heads].sort((a, b) => a - b).map(midiKey);
      write(start);
      write(Math.min(start + length, starts[index + 1] ?? total), keys);
    });
    write(total);
    return [role, written];
  }));
}

function makeVoice(VF, written, role, clef, beats, ties) {
  const rests = { treble: 'b/4', bass: 'd/3', percussion: 'b/4' };
  const ticks = [];
  for (const { keys, duration, dots, continuation } of written) {
    if (role === 'right' && !keys.length) {
      ticks.push(new VF.GhostNote(duration));
      continue;
    }
    const note = new VF.StaveNote({
      clef, keys: keys.length ? keys : [rests[clef]], duration: duration + (keys.length ? '' : 'r'), dots,
      autoStem: role !== 'right' && role !== 'melody',
      stemDirection: role === 'right' ? VF.Stem.DOWN : VF.Stem.UP
    });
    if (dots) VF.Dot.buildAndAttach([note], { all: true });
    if (continuation) {
      const indices = keys.map((_, i) => i);
      ties.push(new VF.StaveTie({ firstNote: ticks.at(-1), lastNote: note, firstIndexes: indices, lastIndexes: indices }));
    }
    ticks.push(note);
  }
  return new VF.Voice({ numBeats: beats, beatValue: 4 }).addTickables(ticks);
}

export function notationElement(tag, attributes, text) {
  const item = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) item.setAttribute(name, value);
  if (text) item.textContent = text;
  return item;
}

export function finishNotation(svg, info, { width, height, labels, stepX, cursorTop, description, chordY = 28 }) {
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Measure ' + info.bar + ' in ' + info.beatsPerBar + '/4, ' + description);
  svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  if (!info.beatOnly) for (const chord of info.chords) {
    labels.append(notationElement('text', {
      class: 'notation-chord', x: stepX[notationStep(chord.beat, stepX.length)], y: chordY
    }, chord.text));
  }
  const cursor = notationElement('line', { class: 'notation-cursor', x1: 0, x2: 0,
    y1: cursorTop, y2: height - 9, 'aria-hidden': 'true' });
  svg.append(labels, cursor);
  return { cursor, beatX: stepX.filter((_, step) => step % stepsPerBeat === 0), width };
}

export function drawJazzMeasure(VF, mount, info) {
  const { beatsPerBar: beats, scoreNotes, beatOnly } = info;
  const parts = beatOnly ? staves.slice(-1) : staves;
  const layout = writeJazzMeasure(scoreNotes, beats);
  const x = 67, margin = 14, baseWidth = 132 + beats * 68, rowHeight = 94;
  const renderer = new VF.Renderer(mount, VF.Renderer.Backends.SVG);
  const ctx = renderer.getContext();
  ctx.setFillStyle('#203b31');
  ctx.setStrokeStyle('#35483c');
  const ties = [], beams = [];
  const systems = parts.map(({ clef, voices, label }, i) => {
    const stave = new VF.Stave(x, 50 + i * rowHeight, baseWidth - x - margin).addClef(clef);
    if (i === 0) stave.addTimeSignature(beats + '/4');
    const notation = voices.map(role => makeVoice(VF, layout[role], role, clef, beats, ties));
    if (clef !== 'percussion') VF.Accidental.applyAccidentals(notation, 'C');
    for (const voice of notation) {
      beams.push(...VF.Beam.generateBeams(voice.getTickables(), {
        groups: [new VF.Fraction(1, 4)], maintainStemDirections: true
      }));
    }
    return { stave, notation, label };
  });
  const first = systems[0].stave, last = systems.at(-1).stave;
  const start = Math.max(...systems.map(({ stave }) => stave.getNoteStartX())) + 4;
  const gridNotes = Array.from({ length: beats * stepsPerBeat }, () => new VF.GhostNote('16').setStave(first));
  const anchor = new VF.Voice({ numBeats: beats, beatValue: 4 }).addTickables(gridNotes);
  const formatter = new VF.Formatter();
  for (const { notation } of systems) formatter.joinVoices(notation);
  const voices = [...systems.flatMap(({ notation }) => notation), anchor];
  const width = Math.max(baseWidth, Math.ceil(start + formatter.preCalculateMinTotalWidth(voices) + 36));
  renderer.resize(width, parts.length * rowHeight + 142);
  const ink = ctx.openGroup();
  for (const { stave } of systems) {
    stave.setWidth(width - x - margin).setNoteStartX(start).setContext(ctx).draw();
  }
  if (!beatOnly) {
    new VF.StaveConnector(first, systems[1].stave).setType('brace').setContext(ctx).draw();
    new VF.StaveConnector(first, last).setType('singleLeft').setContext(ctx).draw();
    new VF.StaveConnector(first, last).setType('singleRight').setContext(ctx).draw();
  }
  formatter.format(voices, width - start - 29, { context: ctx });
  for (const { stave, notation } of systems) for (const voice of notation) voice.draw(ctx, stave);
  for (const beam of beams) beam.setContext(ctx).draw();
  for (const tie of ties) tie.setContext(ctx).draw();
  ctx.closeGroup();
  const extent = ink.getBBox();
  const top = beatOnly ? 14 : 42;
  const shift = top - extent.y;
  const height = Math.ceil(top + extent.height + margin);
  ink.setAttribute('transform', 'translate(0 ' + shift + ')');

  const svg = mount.querySelector('svg');
  mount.style.removeProperty('width');
  svg.style.removeProperty('width');
  svg.style.removeProperty('height');
  const labels = notationElement('g', { class: 'notation-labels' });
  for (const { label, stave } of systems) if (label) {
    labels.append(notationElement('text', { x: 11, y: stave.getYForLine(2) + shift + 3 }, label));
  }
  if (!beatOnly) labels.append(notationElement('text', { x: 11, y: first.getYForLine(2) + shift + rowHeight / 2 + 3 }, 'Piano'));
  return finishNotation(svg, info, { width, height, labels,
    stepX: gridNotes.map(ghost => ghost.getAbsoluteX()), cursorTop: top - 5,
    description: beatOnly ? 'drums' : 'piano, bass and drums' });
}
