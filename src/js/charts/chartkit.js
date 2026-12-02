// @ts-check
// Shared Chart.js building blocks for the comparison page and the single-model detail page:
// SpotWX-style time axis (am/pm below, day row above, minor gridlines), crosshair, theme colours.

import { fmtHour, fmtWeekday, fmtMonthDay, isMidnight } from '../core/format.js';

export const Chart = /** @type {any} */ (window).Chart;

export const HOUR = 3600 * 1000;
export const DAY = 24 * HOUR;

/** Space reserved above the plot for the day-label row. */
export const DAY_ROW = 20;

/** Read a CSS custom property from :root. */
export function cssVar(/** @type {string} */ name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Current theme colours used by chart chrome. */
export function themeColors() {
  return {
    text: cssVar('--text-secondary'),
    primary: cssVar('--text-primary'),
    grid: cssVar('--grid'),
    gridMinor: cssVar('--grid-minor'),
    axis: cssVar('--axis'),
    surface: cssVar('--surface'),
    border: cssVar('--border'),
  };
}

/**
 * Hollow-dot size for a time range: smaller dots at longer ranges keep lines readable.
 * @param {number} days
 */
export function dotStyle(days) {
  return days <= 2 ? { r: 2.5, w: 1.5 } : days <= 5 ? { r: 1.8, w: 1.2 } : { r: 1.2, w: 1 };
}

/**
 * Vertical hairline at the hovered time. Charts sharing a `$group` object (stacked panes)
 * draw it at the same x in every pane.
 */
export const crosshair = {
  id: 'crosshair',
  /** @param {any} chart */
  afterDatasetsDraw(chart) {
    let x = chart.$group ? chart.$group.x : null;
    if (x === null || x === undefined) {
      const active = chart.tooltip && chart.tooltip.getActiveElements ? chart.tooltip.getActiveElements() : [];
      if (!active.length) return;
      x = active[0].element.x;
    }
    const { top, bottom, left, right } = chart.chartArea;
    if (x < left || x > right) return;
    const ctx = chart.ctx;
    ctx.save();
    ctx.strokeStyle = cssVar('--axis');
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.stroke();
    ctx.restore();
  },
};

/**
 * Stacked panes: share the hover position so the crosshair spans all panes.
 * Attach with `chart.$group = group` on each pane of a group.
 */
export const groupHover = {
  id: 'groupHover',
  /** @param {any} chart @param {any} args */
  afterEvent(chart, args) {
    const g = chart.$group;
    if (!g) return;
    const e = args.event;
    const next = e.type === 'mouseout' ? null : e.type === 'mousemove' ? e.x : g.x;
    if (next === g.x) return;
    g.x = next;
    for (const c of g.charts) if (c !== chart) c.draw();
  },
};

/**
 * Day row above the plot (SpotWX style): a short tick at each local midnight and
 * "Mon Nov 30" to its right. Uses "Mon 30" on narrow charts, and skips labels that don't fit.
 * Disable per chart with `options.plugins.dayLabels.display = false`.
 */
export const dayLabels = {
  id: 'dayLabels',
  /** @param {any} chart @param {any} _args @param {any} options */
  afterDraw(chart, _args, options) {
    if (options && options.display === false) return;
    const x = chart.scales.x;
    const { left, right, top } = chart.chartArea;
    const ctx = chart.ctx;
    const primary = cssVar('--text-primary');
    const secondary = cssVar('--text-secondary');
    const axis = cssVar('--axis');
    const y = top - 6;
    ctx.save();
    ctx.textBaseline = 'alphabetic';
    const bold = '600 12px system-ui, -apple-system, "Segoe UI", sans-serif';
    const normal = '12px system-ui, -apple-system, "Segoe UI", sans-serif';
    /** @param {string} wd @param {string} date */
    const widthOf = (wd, date) => {
      ctx.font = bold;
      const w1 = ctx.measureText(wd + ' ').width;
      ctx.font = normal;
      return { w1, total: w1 + ctx.measureText(date).width };
    };
    // One label format for the whole chart, so days don't mix "Tue Dec 1" and "Wed 2".
    const dayPx = x.getPixelForValue(x.min + DAY) - x.getPixelForValue(x.min);
    const useLong = widthOf('Wed', 'Sep 30').total <= dayPx - 8;
    let lastEnd = -Infinity;
    for (let d = Math.floor(x.min / DAY) * DAY; d <= x.max; d += DAY) {
      const startPx = d < x.min ? left : x.getPixelForValue(d);
      const endPx = Math.min(right, x.getPixelForValue(d + DAY));
      if (d >= x.min) {
        ctx.strokeStyle = axis;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(startPx, top - DAY_ROW + 2);
        ctx.lineTo(startPx, top);
        ctx.stroke();
      }
      const tx = startPx + 4;
      const wd = fmtWeekday(d);
      const date = useLong ? fmtMonthDay(d) : String(new Date(d).getUTCDate());
      const { w1, total } = widthOf(wd, date);
      // Skip a label that doesn't fit its day (e.g. a short partial first day) or would overlap.
      if (tx + total > endPx - 2 || tx < lastEnd) continue;
      ctx.font = bold;
      ctx.fillStyle = primary;
      ctx.fillText(wd + ' ', tx, y);
      ctx.font = normal;
      ctx.fillStyle = secondary;
      ctx.fillText(date, tx + w1, y);
      lastEnd = tx + total + 4;
    }
    ctx.restore();
  },
};

/**
 * Time x-axis: am/pm labels below the plot, unlabelled minor gridlines, stronger line at
 * midnight. Spacing adapts to the chart width so labels never collide.
 * @param {number} lo  first time (pseudo-UTC ms)
 * @param {number} hi  last time
 * @param {{ labels?: boolean, offset?: boolean }} [opts]  labels: false hides the time labels
 *        (upper panes of a stacked group), offset: true for bar charts
 */
export function timeScale(lo, hi, opts = {}) {
  const c = themeColors();
  return {
    type: 'linear',
    min: lo,
    max: hi,
    offset: !!opts.offset,
    afterBuildTicks: (/** @type {any} */ scale) => {
      const pxPerHour = Math.max(100, scale.chart.width - 60) / Math.max(1, (hi - lo) / HOUR);
      // Multi-day steps keep labels at midnight when a day is too narrow (e.g. 16 days on a phone).
      const steps = [1, 2, 3, 6, 12, 24, 48, 72, 96];
      const major = steps.find((h) => h * pxPerHour >= 44) || 96;
      const minor = steps.find((h) => major % h === 0 && h * pxPerHour >= 7) || major;
      const ticks = [];
      for (let t = Math.ceil(lo / (minor * HOUR)) * minor * HOUR; t <= hi; t += minor * HOUR) {
        ticks.push({ value: t, isMajor: t % (major * HOUR) === 0 });
      }
      scale.ticks = ticks;
    },
    ticks: {
      display: opts.labels !== false,
      color: c.text,
      maxRotation: 0,
      autoSkip: false,
      font: { size: 11 },
      callback: (/** @type {number} */ v, /** @type {number} */ i, /** @type {any[]} */ ticks) =>
        ticks[i] && ticks[i].isMajor ? fmtHour(v) : '',
    },
    grid: {
      color: (/** @type {any} */ ctx) =>
        !ctx.tick ? c.grid : isMidnight(ctx.tick.value) ? c.axis : ctx.tick.isMajor ? c.grid : c.gridMinor,
      drawTicks: false,
      // Bar datasets otherwise shift gridlines half a step, misaligning them with the time labels.
      offset: false,
    },
    border: { color: c.axis },
  };
}
