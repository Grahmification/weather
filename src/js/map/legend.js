// @ts-check
// Colour-bar legend for a map layer: discrete bins or a continuous gradient, with value labels
// that hide when they'd overlap. Can show a message in place of the bar (same box height).

/** @typedef {import('../data/geomet.js').Legend} Legend */

export class ColorLegend {
  /** @param {HTMLElement} el Container (styled by .legend-* rules in css/pages/maps.css) */
  constructor(el) {
    this.el = el;
    /** Key of the legend currently built, so unchanged legends aren't rebuilt. */
    /** @type {string | null} */
    this.key = null;
    /** @type {string | null} */
    this.emptyText = null;
  }

  /**
   * Show a layer's legend, or hide the box if it has none.
   * @param {Legend | null | undefined} lg
   * @param {string} key Identifies the legend; it's only rebuilt when this changes
   */
  set(lg, key) {
    this.el.hidden = !lg;
    if (!lg || this.key === key) return;
    this.key = key;

    const title = document.createElement('div');
    title.className = 'legend-title';
    title.textContent = lg.title;
    const bar = document.createElement('div');
    bar.className = 'legend-bar';
    const labels = document.createElement('div');
    labels.className = 'legend-labels';

    /** @param {number} v @param {number} frac 0..1 along the bar */
    const addLabel = (v, frac) => {
      const span = document.createElement('span');
      span.textContent = String(v);
      span.style.left = `${frac * 100}%`;
      if (frac >= 0.99) span.className = 'end'; // right-align so it stays inside the box
      labels.append(span);
    };

    if (lg.colors && lg.bounds) {
      // Discrete bins: equal-width swatches, each labelled with its lower edge.
      const n = lg.colors.length;
      for (const c of lg.colors) {
        const sw = document.createElement('span');
        sw.style.background = c;
        bar.append(sw);
      }
      lg.bounds.forEach((v, i) => addLabel(v, i / n));
    } else if (lg.stops) {
      const lo = lg.stops[0][0];
      const span = lg.stops[lg.stops.length - 1][0] - lo;
      const grad = lg.stops.map(([v, c]) => `${c} ${((v - lo) / span) * 100}%`).join(', ');
      bar.style.background = `linear-gradient(to right, ${grad})`;
      for (const v of lg.labels || []) addLabel(v, (v - lo) / span);
    }
    // Shown in place of the bar and labels by setEmpty().
    const empty = document.createElement('div');
    empty.className = 'legend-empty';
    const body = document.createElement('div');
    body.className = 'legend-body';
    body.append(bar, labels, empty);
    this.el.replaceChildren(title, body);
    this.setEmpty(this.emptyText);
    this.fitLabels();
  }

  /**
   * Show a message instead of the colour bar (e.g. nothing drawn in view), or null for the bar.
   * @param {string | null} text
   */
  setEmpty(text) {
    this.emptyText = text;
    this.el.classList.toggle('is-empty', text !== null);
    const msg = this.el.querySelector('.legend-empty');
    if (msg) msg.textContent = text ?? '';
  }

  /** Hide labels that would overlap their left neighbour (narrow screens). Call after resizes. */
  fitLabels() {
    if (this.el.hidden) return; // nothing to measure
    const spans = /** @type {HTMLElement[]} */ ([...this.el.querySelectorAll('.legend-labels span')]);
    spans.forEach((s) => (s.style.visibility = ''));
    let lastRight = -Infinity;
    for (const s of spans) {
      const r = s.getBoundingClientRect();
      if (r.left < lastRight + 3) s.style.visibility = 'hidden';
      else lastRight = r.right;
    }
  }
}
