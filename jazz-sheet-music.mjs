// SPDX-License-Identifier: GPL-3.0-only
import { drawJazzMeasure } from './jazz-notation.mjs?v=2';
import { drawJazzTabMeasure } from './jazz-tablature.mjs';

const barsOnPage = 4;
const waiting = 'Play jazz to see the score.';

function loadNotation() {
  if (window.VexFlow) return document.fonts.ready.then(() => window.VexFlow);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('./vendor/vexflow-bravura.js', import.meta.url).href;
    script.onload = async () => {
      await document.fonts.ready;
      if (window.VexFlow) resolve(window.VexFlow);
      else reject(new Error('The notation renderer did not load.'));
    };
    script.onerror = () => { script.remove(); reject(new Error('The notation renderer could not be reached.')); };
    document.head.append(script);
  });
}

export function createJazzSheetMusic() {
  const panel = document.getElementById('sheet-music');
  const strip = document.getElementById('notation-strip');
  const status = document.getElementById('notation-status');
  const follow = document.getElementById('notation-follow');
  const print = document.getElementById('notation-print');
  const printTitle = panel.querySelector('.notation-print-title');
  const viewButtons = panel.querySelectorAll('[data-notation-view]');
  const figures = new Map();
  let view = 'sheet';
  let measures = [], engine = null, loading = false, failed = false;
  let active = null, playing = false, printing = false;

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
    const card = document.createElement('figure');
    card.className = 'notation-measure';
    card.dataset.barIndex = info.barIndex;
    const caption = document.createElement('figcaption');
    const title = document.createElement('strong');
    title.textContent = 'Measure ' + info.bar;
    const details = document.createElement('span');
    const pulse = info.swing > .505 ? ' · Swing eighths' : '';
    const notes = info.beatmapName ? ' · beatMAP hits' : '';
    details.textContent = (info.beatOnly ? 'Drum break' : info.key) + ' · ' + info.tempo + ' BPM' + pulse + notes;
    caption.append(title, details);
    const mount = document.createElement('div');
    card.append(caption, mount);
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
    if (!panel.open || printing || !measures.length || failed) return;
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
      for (const [index, figure] of figures) if (index < measures[0].barIndex) {
        figure.card.remove();
        figures.delete(index);
      }
      for (const measure of measures) if (!figures.has(measure.barIndex)) {
        figures.set(measure.barIndex, draw(measure));
      }
      status.hidden = true;
      print.disabled = false;
      showBeat();
    } catch (error) { reportError(error); }
  }

  function reportError(error) {
    console.error('Doodle Jazz could not draw the score.', error);
    loading = false;
    failed = true;
    status.hidden = false;
    status.textContent = 'The score could not be displayed. Close and reopen Live sheet music to retry.';
  }

  function clearFigures() {
    figures.clear();
    strip.replaceChildren();
    strip.hidden = true;
    status.textContent = waiting;
    status.hidden = false;
    print.disabled = true;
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
    printTitle.textContent = view === 'tab' ? 'Doodle Jazz · Tablature' : 'Doodle Jazz · Live sheet music';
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
  print.addEventListener('click', () => {
    printing = true;
    document.body.classList.add('printing-jazz-score');
    window.print();
  });
  window.addEventListener('afterprint', () => {
    if (!printing) return;
    printing = false;
    document.body.classList.remove('printing-jazz-score');
    paint();
  });

  return {
    receive(info) {
      active = { bar: info.barIndex, beat: info.beat };
      if (info.scoreNotes) {
        measures.push(info);
        if (measures.length > barsOnPage) measures.shift();
        paint();
      } else if (panel.open && !printing) showBeat();
    },
    state(value) {
      playing = value === 'playing';
      if (panel.open && !printing) showBeat();
    },
    reset() {
      measures = [];
      active = null;
      clearFigures();
    }
  };
}
