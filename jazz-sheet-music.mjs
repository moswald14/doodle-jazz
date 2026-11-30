// SPDX-License-Identifier: GPL-3.0-only
import { drawJazzMeasure, writtenJazzPulse } from './jazz-notation.mjs?v=3';
import { drawJazzTabMeasure } from './jazz-tablature.mjs?v=3';
import { drawJazzPrintScore } from './jazz-print-score.mjs?v=2';
import { scorePosition } from './jazz-score-clip.mjs';

const waiting = 'Play jazz to see the score.';
const livePrintLimit = 12;
let pendingNotation;

function loadNotation() {
  if (window.VexFlow) return document.fonts.ready.then(() => window.VexFlow);
  pendingNotation ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('./vendor/vexflow-bravura.js', import.meta.url).href;
    script.onload = async () => {
      await document.fonts.ready;
      if (window.VexFlow) resolve(window.VexFlow);
      else reject(new Error('The notation renderer did not load.'));
    };
    script.onerror = () => { script.remove(); reject(new Error('The notation renderer could not be reached.')); };
    document.head.append(script);
  }).finally(() => { pendingNotation = null; });
  return pendingNotation;
}

function measureCard(info) {
  const card = document.createElement('figure');
  card.className = 'notation-measure';
  card.dataset.barIndex = info.barIndex;
  const caption = document.createElement('figcaption');
  const label = document.createElement('strong');
  label.textContent = 'Measure ' + info.bar;
  const details = document.createElement('span');
  const feel = writtenJazzPulse(info);
  const pulse = feel && feel !== 'Straight eighths' ? ' · ' + feel : '';
  const notes = info.beatmapName ? ' · beatMAP hits' : '';
  const partial = info.firstBeat !== undefined && (info.firstBeat !== 0 || info.endBeat !== info.beatsPerBar)
    ? ' · ' + (info.firstBeat + 1 === info.endBeat ? 'Beat ' + info.endBeat : 'Beats ' + (info.firstBeat + 1) + '–' + info.endBeat) : '';
  details.textContent = (info.beatOnly ? 'Drum break' : info.key) + ' · ' + info.tempo + ' BPM' + pulse + notes + partial;
  caption.append(label, details);
  const mount = document.createElement('div');
  card.append(caption, mount);
  return { card, mount };
}

async function printNotation(title, measures, tabsOnly) {
  const VF = tabsOnly ? null : await loadNotation();
  if (document.body.classList.contains('printing-jazz-score')) return;
  const page = document.createElement('section');
  page.className = 'notation-print-page';
  document.body.append(page);
  const clean = () => {
    page.remove();
    document.body.classList.remove('printing-jazz-score');
  };
  try {
    const mid = Math.ceil(measures.length / 2);
    const sides = measures.length > 1 ? [measures.slice(0, mid), measures.slice(mid)] : [measures];
    for (const [index, side] of sides.entries()) {
      const sheet = document.createElement('section');
      sheet.className = 'notation-print-sheet';
      const heading = document.createElement('header');
      heading.className = 'notation-page-heading';
      const name = document.createElement('h2');
      name.className = 'notation-print-title';
      name.textContent = title;
      const number = document.createElement('span');
      number.textContent = sides.length > 1 ? ['Front', 'Back'][index] : '';
      heading.append(name, number);
      const grid = document.createElement('div');
      grid.className = tabsOnly ? 'notation-print-tab-grid' : 'notation-print-rows';
      grid.classList.toggle('notation-one-column', tabsOnly && side.length <= 2);
      sheet.append(heading, grid);
      page.append(sheet);
      if (tabsOnly) {
        const printWidth = side.length <= 2 ? 800 : side.length <= 4 ? 450 : 610;
        for (const measure of side) {
          const { card, mount } = measureCard(measure);
          grid.append(card);
          drawJazzTabMeasure(mount, measure, { printWidth });
        }
      } else drawJazzPrintScore(VF, grid, side, { barsPerSystem: Math.ceil(side.length / 3), fullWidth: true });
    }
    document.body.classList.add('printing-jazz-score');
    window.addEventListener('afterprint', clean, { once: true });
    window.print();
  } catch (error) {
    window.removeEventListener('afterprint', clean);
    clean();
    throw error;
  }
}

function createNotationViewer(panel, { limit, saved = false }) {
  const strip = panel.querySelector('.notation-strip');
  const status = panel.querySelector('[data-notation-status]');
  const follow = panel.querySelector('[data-notation-follow]');
  const printButtons = panel.querySelectorAll('[data-notation-print]');
  const viewButtons = panel.querySelectorAll('[data-notation-view]');
  const figures = new Map();
  let view = 'sheet';
  let measures = [], engine = null, loading = false, failed = false;
  let active = null, playing = false, printing = false;
  function paintPrintButtons() {
    for (const button of printButtons) button.disabled = printing || !figures.size;
  }

  function showBeat() {
    const current = active && figures.get(active.bar);
    for (const figure of figures.values()) {
      const live = playing && figure === current;
      figure.card.classList.toggle('notation-current', live);
      if (live) {
        figure.card.setAttribute('aria-current', 'step');
        figure.card.dataset.beat = active.beat + 1;
        const x = figure.beatX[active.beat];
        figure.cursor.setAttribute('x1', x);
        figure.cursor.setAttribute('x2', x);
      } else {
        figure.card.removeAttribute('aria-current');
        delete figure.card.dataset.beat;
      }
    }
    if (playing && current && follow.getAttribute('aria-pressed') === 'true') {
      const left = current.card.offsetLeft, right = left + current.card.offsetWidth;
      const viewWidth = strip.clientWidth, viewRight = strip.scrollLeft + viewWidth;
      if (right - left <= viewWidth) {
        if (left < strip.scrollLeft) strip.scrollLeft = left;
        else if (right > viewRight) strip.scrollLeft = right - viewWidth;
      } else {
        const x = left + current.beatX[active.beat] * current.card.clientWidth / current.width;
        if (x < strip.scrollLeft + 30 || x > viewRight - 35) {
          strip.scrollLeft = Math.max(0, x - viewWidth * 0.28);
        }
      }
    }
  }

  function draw(info) {
    const { card, mount } = measureCard(info);
    strip.append(card);
    try {
      const geometry = view === 'tab' ? drawJazzTabMeasure(mount, info) : drawJazzMeasure(engine, mount, info);
      card.classList.toggle('notation-compact', info.beatsPerBar <= 4);
      card.style.setProperty('--measure-width', geometry.width + 'px');
      return { card, ...geometry };
    } catch (error) {
      card.remove();
      throw error;
    }
  }

  function paint() {
    if (!panel.open || !measures.length || failed) return;
    if (view === 'sheet' && !engine) {
      if (loading) return;
      loading = true;
      status.hidden = false;
      status.textContent = 'Preparing the score…';
      loadNotation().then(renderer => {
        engine = renderer;
        loading = false;
        paint();
      }).catch(error => {
        loading = false;
        if (view === 'sheet') reportError(error);
      });
      return;
    }
    try {
      strip.hidden = false;
      const recent = measures.slice(-limit);
      for (const [index, figure] of figures) if (index < recent[0].barIndex) {
        figure.card.remove();
        figures.delete(index);
      }
      for (const measure of recent) if (!figures.has(measure.barIndex)) {
        figures.set(measure.barIndex, draw(measure));
      }
      status.hidden = true;
      paintPrintButtons();
      showBeat();
    } catch (error) { reportError(error); }
  }

  function reportError(error) {
    console.error('Doodle Jazz could not draw the score.', error);
    loading = false;
    failed = true;
    status.hidden = false;
    status.textContent = 'The score could not be displayed. Close and reopen it to retry.';
  }

  function clearFigures() {
    figures.clear();
    strip.replaceChildren();
    strip.hidden = true;
    status.textContent = saved ? 'Preparing the score…' : waiting;
    status.hidden = false;
    paintPrintButtons();
    failed = false;
  }

  panel.addEventListener('toggle', () => {
    if (!panel.open) return;
    failed = false;
    paint();
  });
  for (const button of viewButtons) button.addEventListener('click', () => {
    const chosen = button.dataset.notationView;
    if (chosen === view) return;
    const firstVisible = [...figures.values()].find(({ card }) => card.offsetLeft + card.offsetWidth > strip.scrollLeft);
    view = chosen;
    for (const option of viewButtons) option.setAttribute('aria-pressed', option === button);
    clearFigures();
    paint();
    if (firstVisible && (!playing || follow.getAttribute('aria-pressed') !== 'true')) {
      const replacement = figures.get(Number(firstVisible.card.dataset.barIndex));
      if (replacement) strip.scrollLeft = replacement.card.offsetLeft;
    }
  });
  follow.addEventListener('click', () => {
    follow.setAttribute('aria-pressed', follow.getAttribute('aria-pressed') !== 'true');
    showBeat();
  });
  for (const print of printButtons) print.addEventListener('click', async () => {
    if (printing || !measures.length) return;
    printing = true;
    paintPrintButtons();
    try {
      const tabsOnly = print.dataset.notationPrint === 'tabs';
      const title = tabsOnly ? 'Doodle Jazz · Tablature' : saved ? 'Doodle Jazz · Saved groove' : 'Doodle Jazz · Score & tablature';
      await printNotation(title, [...measures], tabsOnly);
    } catch (error) {
      console.error('Doodle Jazz could not prepare the print layout.', error);
      status.hidden = false;
      status.textContent = 'The print layout could not be prepared. Try again.';
    } finally {
      printing = false;
      paintPrintButtons();
    }
  });

  return {
    receive(info) {
      active = { bar: info.barIndex, beat: info.beat };
      if (info.scoreNotes) {
        measures.push(info);
        if (measures.length > livePrintLimit) measures.shift();
        paint();
      } else if (panel.open) showBeat();
    },
    state(value) {
      playing = value === 'playing';
      if (panel.open) showBeat();
    },
    reset() {
      measures = [];
      active = null;
      clearFigures();
    },
    setMeasures(value) {
      measures = value;
      paint();
    },
    setPlayhead(position, replaying) {
      active = position;
      playing = replaying;
      if (panel.open) showBeat();
    }
  };
}

export function createJazzSheetMusic() {
  return createNotationViewer(document.getElementById('sheet-music'), { limit: 4 });
}

export function createSavedJazzScore(score, audio) {
  const panel = document.getElementById('saved-score-template').content.firstElementChild.cloneNode(true);
  const viewer = createNotationViewer(panel, { limit: score.measures.length, saved: true });
  viewer.setMeasures(score.measures);
  const sync = () => viewer.setPlayhead(scorePosition(score, audio.currentTime), !audio.paused && !audio.ended);
  for (const type of ['timeupdate', 'play', 'pause', 'seeked', 'ended']) audio.addEventListener(type, sync);
  panel.addEventListener('toggle', sync);
  return panel;
}
