// SPDX-License-Identifier: GPL-3.0-only
import { jazzStaffExtent, notationElement, notationStep, prepareJazzStaves, writtenJazzPulse } from './jazz-notation.mjs?v=3';
import { jazzTabStrings, writeJazzTab } from './jazz-tablature.mjs?v=3';

const pageWidth = 1260, staffLeft = 67, margin = 10;
const available = pageWidth - staffLeft - margin;
const pitchedRows = [8, 89, 243, 380];
const percussionRows = [8];
const stringSpacing = 12;

function groupMeasures(VF, measures, barsPerSystem) {
  const systems = [];
  let row = [], used = 0;
  for (const info of measures) {
    const first = row[0]?.info;
    const sameStaves = first && first.beatsPerBar === info.beatsPerBar &&
      first.beatOnly === info.beatOnly && first.key === info.key;
    const prepare = opening => {
      const staves = prepareJazzStaves(VF, info, info.beatOnly ? percussionRows : pitchedRows, opening);
      return { staves, info, width: Math.ceil(Math.max(staves.minWidth, staves.inset + info.beatsPerBar * 42 + 17)) };
    };
    let bar = sameStaves && row.length < barsPerSystem ? prepare(false) : null;
    if (!bar || used + bar.width > available) {
      row = [];
      systems.push(row);
      used = 0;
      bar = prepare(true);
    }
    row.push(bar);
    used += bar.width;
  }
  return systems;
}

function drawTabs(svg, name, part, bars, top, end) {
  const group = notationElement('g', { class: 'notation-print-tab', 'data-tab-part': part });
  const strings = jazzTabStrings[part];
  const bottom = top + (strings.length - 1) * stringSpacing;
  group.append(
    notationElement('text', { class: 'notation-print-label', x: 5, y: top + 4 }, name),
    notationElement('text', { class: 'notation-print-label', x: 5, y: top + 17 }, 'TAB')
  );
  for (const [index, string] of strings.entries()) {
    const y = top + index * stringSpacing;
    group.append(
      notationElement('text', { class: 'notation-tab-string', x: staffLeft - 10, y }, string),
      notationElement('line', { class: 'notation-tab-stave', x1: staffLeft, x2: end, y1: y, y2: y })
    );
  }
  for (const x of [staffLeft, ...bars.map(bar => bar.x + bar.width)]) {
    group.append(notationElement('line', { class: 'notation-tab-bar', x1: x, x2: x, y1: top, y2: bottom }));
  }
  for (const bar of bars) {
    const notes = notationElement('g', { 'data-bar-index': bar.info.barIndex });
    bar.tab[part].forEach((frets, step) => {
      for (const { string, fret } of frets) notes.append(notationElement('text', {
        class: 'notation-tab-fret', x: bar.stepX[step], y: top + string * stringSpacing
      }, String(fret)));
    });
    group.append(notes);
  }
  svg.append(group);
  return bottom;
}

function description(info) {
  return [info.beatOnly ? 'Drum break' : info.key, info.tempo + ' BPM', writtenJazzPulse(info)].filter(Boolean).join(' · ');
}

function drawSystem(VF, mount, bars, fullWidth) {
  const firstInfo = bars[0].info;
  const { beatOnly } = firstInfo;
  const baseWidth = bars.reduce((sum, bar) => sum + bar.width, 0);
  const beats = bars.reduce((sum, bar) => sum + bar.info.beatsPerBar, 0);
  const extraPerBeat = Math.min(fullWidth ? Infinity : 14, Math.max(0, available - baseWidth) / beats);
  const width = Math.max(pageWidth, staffLeft + baseWidth + margin);
  const renderer = new VF.Renderer(mount, VF.Renderer.Backends.SVG);
  renderer.resize(width, beatOnly ? 180 : 520);
  const ctx = renderer.getContext();
  ctx.setFillStyle('#171717');
  ctx.setStrokeStyle('#262626');

  ctx.openGroup().setAttribute('class', 'notation-print-staves');
  let x = staffLeft;
  for (const bar of bars) {
    bar.x = x;
    bar.width += extraPerBeat * bar.info.beatsPerBar;
    bar.stepX = bar.staves.draw(ctx, x, bar.width);
    if (!beatOnly) bar.tab = writeJazzTab(bar.info.scoreNotes, bar.info.beatsPerBar);
    x += bar.width;
  }
  ctx.closeGroup();

  const svg = mount.querySelector('svg');
  mount.style.removeProperty('width');
  svg.style.removeProperty('width');
  svg.style.removeProperty('height');
  const opening = bars[0].staves.systems.map(({ stave }) => stave);
  let y = beatOnly ? 34 : 53;
  const centers = opening.map((stave, index) => {
    const staffs = bars.map(bar => bar.staves.systems[index]);
    const extents = staffs.map(staff => jazzStaffExtent(VF, staff));
    const top = Math.min(...extents.map(extent => extent.top));
    const bottom = Math.max(...extents.map(extent => extent.bottom));
    const offset = y - top;
    for (const staff of staffs) staff.layer.setAttribute('transform', 'translate(0 ' + offset + ')');
    stave.setY(stave.getY() + offset);
    y += bottom - top + 5;
    if (!beatOnly && index === 1) y = drawTabs(svg, 'Guitar', 'guitar', bars, y + 9, x) + 12;
    if (!beatOnly && index === 2) y = drawTabs(svg, 'Bass', 'bass', bars, y + 9, x) + 12;
    return stave.getYForLine(2) + 4;
  });
  if (!beatOnly) {
    new VF.StaveConnector(opening[0], opening[1]).setType('brace').setContext(ctx).draw();
    new VF.StaveConnector(opening[0], opening.at(-1)).setType('singleLeft').setContext(ctx).draw();
  }
  const height = Math.ceil(y + 5);
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Measures ' + bars.map(({ info }) => info.bar).join(', ') +
    (beatOnly ? ', drums' : ', keys and guitar tab, bass and bass tab, drums'));

  const labels = notationElement('g', { class: 'notation-print-labels' });
  labels.append(notationElement('text', { class: 'notation-print-meta', x: 5, y: 12 },
    description(firstInfo) + (bars.some(({ info }) => info.beatmapName) ? ' · beatMAP hits' : '')));
  if (!beatOnly) {
    labels.append(
      notationElement('text', { class: 'notation-print-label', x: 5, y: (centers[0] + centers[1]) / 2 }, 'Keys'),
      notationElement('text', { class: 'notation-print-label', x: 5, y: centers[2] }, 'Bass')
    );
  }
  labels.append(notationElement('text', { class: 'notation-print-label', x: 5, y: centers.at(-1) }, 'Drums'));
  for (const [index, { info, stepX }] of bars.entries()) {
    const prior = bars[index - 1]?.info;
    const partial = info.firstBeat !== undefined && (info.firstBeat > 0 || info.endBeat < info.beatsPerBar);
    const range = partial ? ' · ' + (info.firstBeat + 1 === info.endBeat
      ? 'beat ' + info.endBeat : 'beats ' + (info.firstBeat + 1) + '–' + info.endBeat) : '';
    const pace = prior && prior.tempo !== info.tempo ? ' · ' + info.tempo + ' BPM' : '';
    labels.append(notationElement('text', { class: 'notation-print-bar-label', 'data-bar-index': info.barIndex,
      x: stepX[0], y: beatOnly ? 26 : 29 }, 'M' + info.bar + range + pace));
    if (!beatOnly) for (const chord of info.chords) {
      labels.append(notationElement('text', { class: 'notation-chord',
        x: stepX[notationStep(chord.beat, stepX.length)], y: 44 }, chord.text));
    }
  }
  svg.append(labels);
}

export function drawJazzPrintScore(VF, page, measures, { barsPerSystem = 4, fullWidth = false } = {}) {
  for (const bars of groupMeasures(VF, measures, barsPerSystem)) {
    const system = document.createElement('div');
    system.className = 'notation-print-system';
    page.append(system);
    drawSystem(VF, system, bars, fullWidth);
  }
}
