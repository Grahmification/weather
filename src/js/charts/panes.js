// @ts-check
// Chart groups shared by the detail and ensemble pages: a card with stacked panes sharing one time
// axis (day labels on the top pane, am/pm times on the bottom, one crosshair across all) and a legend.

import { Chart, DAY_ROW, cssVar, themeColors, crosshair, groupHover, dayLabels, timeScale } from './chartkit.js';
import { fmtDateTime, num } from '../core/format.js';

/** Fixed y-axis width so stacked panes line up exactly. */
const Y_WIDTH = 62;

// ---------------------------------------------------------------------------
// Chart plugins

/** Wind direction arrows along the wind pane's zero line (pointing where the wind blows to). */
const windArrows = {
  id: 'windArrows',
  /** @param {any} chart */
  afterDatasetsDraw(chart) {
    const ds = chart.data.datasets.find((/** @type {any} */ d) => d.$dirs);
    if (!ds) return;
    const x = chart.scales.x;
    const { left, right } = chart.chartArea;
    const py = chart.scales.y.getPixelForValue(0);
    const ctx = chart.ctx;
    ctx.save();
    ctx.fillStyle = cssVar('--text-secondary');
    let last = -Infinity;
    ds.data.forEach((/** @type {any} */ p, /** @type {number} */ i) => {
      const dir = ds.$dirs[i];
      if (dir === null || dir === undefined) return;
      const px = x.getPixelForValue(p.x);
      if (px < left + 6 || px > right - 6 || px - last < 22) return;
      last = px;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(((dir + 180) * Math.PI) / 180); // arrow drawn pointing up; rotate to "blowing towards"
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(4.5, 3);
      ctx.lineTo(0, 0.5);
      ctx.lineTo(-4.5, 3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    });
    ctx.restore();
  },
};

/** A labelled horizontal reference line (e.g. 0 °C), set via options.plugins.refLine. */
const refLine = {
  id: 'refLine',
  /** @param {any} chart @param {any} _args @param {any} opts */
  beforeDatasetsDraw(chart, _args, opts) {
    if (!opts || opts.value === undefined || opts.value === null) return;
    const y = chart.scales.y;
    if (opts.value < y.min || opts.value > y.max) return;
    const py = y.getPixelForValue(opts.value);
    const { left, right } = chart.chartArea;
    const ctx = chart.ctx;
    ctx.save();
    ctx.strokeStyle = cssVar('--wx-ref');
    ctx.lineWidth = 1.25;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(left, py);
    ctx.lineTo(right, py);
    ctx.stroke();
    if (opts.label) {
      ctx.setLineDash([]);
      ctx.fillStyle = cssVar('--wx-ref');
      ctx.font = '11px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.fillText(opts.label, left + 4, py - 3);
    }
    ctx.restore();
  },
};

// ---------------------------------------------------------------------------
// Chart groups

/**
 * @typedef {Object} PaneSpec
 * Dataset extras read here: $color, $unit, $decimals, $short, $extra(i), $label(i) (whole tooltip line),
 * $noTooltip, $noLegend, $kind (legend swatch), $legendColor, $dirs (wind arrows).
 * @property {any[]} datasets
 * @property {string} yTitle
 * @property {number} [height]
 * @property {number} [min]
 * @property {number} [max]
 * @property {boolean} [beginAtZero]
 * @property {boolean} [stacked]
 * @property {'line' | 'bar'} [type]
 * @property {{ value: number, label?: string }} [ref]
 * @property {number} [step]   Fixed y tick step
 */

/**
 * A card with a title, stacked panes sharing the time axis, and a clickable legend.
 * @param {HTMLElement} container
 * @param {string} title
 * @param {PaneSpec[]} panes
 * @param {number[]} xs
 * @param {string} [note]
 * @param {HTMLElement} [controls] Shown under the title
 * @returns {any[]} The charts created (destroy them before re-rendering)
 */
export function addGroup(container, title, panes, xs, note, controls) {
  const panesWithData = panes.filter((p) => p.datasets.length);
  if (!panesWithData.length) return [];

  const card = document.createElement('section');
  card.className = 'chart-card detail-group';
  const h = document.createElement('h3');
  h.textContent = title;
  if (note) {
    const n = document.createElement('span');
    n.className = 'chart-note';
    n.textContent = ` ${note}`;
    h.append(n);
  }
  card.append(h);
  if (controls) card.append(controls);

  const group = { x: /** @type {number | null} */ (null), charts: /** @type {any[]} */ ([]) };
  const c = themeColors();
  const mobile = matchMedia('(max-width: 600px)').matches;

  panesWithData.forEach((pane, idx) => {
    const isTop = idx === 0;
    const isBottom = idx === panesWithData.length - 1;
    const box = document.createElement('div');
    box.className = 'pane-box';
    const base = pane.height || 240;
    box.style.height = `${(mobile ? Math.round(base * 0.85) : base) + (isTop ? DAY_ROW : 0) + (isBottom ? 22 : 0)}px`;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `${title}: ${pane.yTitle}`);
    box.append(canvas);
    card.append(box);

    const chart = new Chart(canvas, {
      type: pane.type || 'line',
      data: { datasets: pane.datasets },
      plugins: [crosshair, groupHover, dayLabels, windArrows, refLine],
      options: {
        animation: false,
        responsive: true,
        maintainAspectRatio: false,
        parsing: false,
        normalized: true,
        interaction: { mode: 'index', intersect: false },
        layout: { padding: { top: isTop ? DAY_ROW : 4, right: 8 } },
        scales: {
          x: { ...timeScale(xs[0], xs[xs.length - 1], { labels: isBottom }), stacked: !!pane.stacked },
          y: {
            stacked: !!pane.stacked,
            beginAtZero: !!pane.beginAtZero,
            min: pane.min,
            max: pane.max,
            afterFit: (/** @type {any} */ scale) => {
              scale.width = Y_WIDTH;
            },
            title: { display: true, text: pane.yTitle, color: c.text, font: { size: 11 } },
            ticks: { color: c.text, font: { size: 11 }, maxTicksLimit: pane.height && pane.height < 150 ? 4 : 8, stepSize: pane.step },
            grid: { color: c.grid },
            border: { display: false },
          },
        },
        plugins: {
          legend: { display: false },
          dayLabels: { display: isTop },
          refLine: pane.ref || {},
          tooltip: {
            backgroundColor: c.surface,
            titleColor: c.primary,
            bodyColor: c.primary,
            borderColor: c.border,
            borderWidth: 1,
            padding: 8,
            boxWidth: 10,
            boxHeight: 10,
            filter: (/** @type {any} */ item) => item.raw.y !== null && !item.dataset.$noTooltip,
            callbacks: {
              title: (/** @type {any[]} */ items) => (items.length ? fmtDateTime(items[0].raw.x) : ''),
              label: (/** @type {any} */ item) => {
                const d = item.dataset;
                if (d.$label) return d.$label(item.dataIndex);
                const extra = d.$extra ? d.$extra(item.dataIndex) : '';
                return `${d.$short || d.label}: ${num(item.raw.y, d.$decimals ?? 1)} ${d.$unit || ''}${extra}`;
              },
              labelColor: (/** @type {any} */ item) => ({
                borderColor: item.dataset.$color,
                backgroundColor: item.dataset.$color,
              }),
            },
          },
        },
      },
    });
    chart.$group = group;
    group.charts.push(chart);
  });

  card.append(groupLegend(group.charts));
  container.append(card);
  return group.charts;
}

/**
 * Clickable legend for a group: toggles each series (like SpotWX's legend). Series with the same
 * label in several panes (e.g. the ensemble's "Median") share one entry that toggles them all.
 * @param {any[]} groupCharts
 */
function groupLegend(groupCharts) {
  const legend = document.createElement('div');
  legend.className = 'detail-legend';
  /** @type {Map<string, { d: any, items: [any, number][] }>} */
  const entries = new Map();
  for (const chart of groupCharts) {
    chart.data.datasets.forEach((/** @type {any} */ d, /** @type {number} */ i) => {
      if (d.$noLegend) return;
      const entry = entries.get(d.label) || { d, items: [] };
      entry.items.push([chart, i]);
      entries.set(d.label, entry);
    });
  }
  for (const [label, { d, items }] of entries) {
    const [firstChart, firstIdx] = items[0];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'legend-item';
    b.setAttribute('aria-pressed', String(firstChart.isDatasetVisible(firstIdx)));
    const sw = document.createElement('span');
    sw.className = 'legend-swatch';
    sw.dataset.kind = d.$kind || 'line';
    sw.style.setProperty('--c', d.$legendColor || d.$color);
    b.append(sw, document.createTextNode(label));
    b.addEventListener('click', () => {
      const visible = !firstChart.isDatasetVisible(firstIdx);
      for (const [chart, i] of items) {
        chart.setDatasetVisibility(i, visible);
        chart.update('none');
      }
      b.setAttribute('aria-pressed', String(visible));
    });
    legend.append(b);
  }
  return legend;
}
