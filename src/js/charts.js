// @ts-check
// Multi-model Chart.js charts. One line (or bar group) per model.
// Colour = model (agency family), line style = tier (high-res / regional / global).

import { MODELS, FEATURES } from './config.js';
import { toMs, fmtHour, fmtDateTime, num } from './format.js';
import { Chart, HOUR, DAY_ROW, cssVar, themeColors, dotStyle, crosshair, groupHover, dayLabels, timeScale } from './chartkit.js';

/** @type {any[]} */
let instances = [];

/**
 * @typedef {import('./api.js').Forecast} Forecast
 *
 * @typedef {Object} ChartOptions
 * @property {number} rangeDays
 * @property {Set<string>} hidden                  Model ids toggled off
 * @property {'accumulated' | 'hourly'} precipMode
 * @property {'metric' | 'imperial'} units
 * @property {(mode: 'accumulated' | 'hourly') => void} onPrecipMode
 */

/** @param {import('./config.js').ModelDef} m */
export function modelColor(m) {
  return cssVar(`--model-${m.color}`);
}

/** Line style per tier: high-res thick solid, regional medium solid, global dashed. */
const TIER_STYLE = {
  high: { width: 2.5, dash: [] },
  regional: { width: 1.75, dash: [] },
  global: { width: 1.75, dash: [6, 4] },
};

/**
 * Small legend key that mirrors the model's line (colour + tier style).
 * @param {import('./config.js').ModelDef} m
 */
export function lineKey(m) {
  const key = document.createElement('span');
  key.className = 'line-key';
  key.dataset.tier = m.tier;
  key.style.setProperty('--c', modelColor(m));
  return key;
}

// ---------------------------------------------------------------------------
// Highlighting: hovering a model chip highlights that model in every chart; hovering near a
// line highlights it in that chart. Other models fade.

/** Model highlighted from outside the charts (chip hover), or null. */
let chipHighlight = /** @type {string | null} */ (null);

/** @param {string | null} id */
export function highlightModel(id) {
  chipHighlight = id;
  instances.forEach((c) => applyHighlight(c, id));
}

/**
 * @param {any} chart
 * @param {string | null} id
 */
function applyHighlight(chart, id) {
  if (chart.$highlight === id) return;
  chart.$highlight = id;
  for (const d of chart.data.datasets) {
    const faded = id !== null && d.model !== id;
    const c = faded ? `${d.$color}26` : d.$color; // 26 = ~15% alpha
    d.borderColor = c;
    d.backgroundColor = c;
    d.order = id !== null && d.model === id ? -1 : 0; // draw highlighted model on top
  }
  chart.update('none');
}

/** Highlights the line nearest the pointer (within a few pixels) in the hovered chart. */
const hoverHighlight = {
  id: 'hoverHighlight',
  /** @param {any} chart @param {any} args */
  afterEvent(chart, args) {
    if (chipHighlight !== null) return; // chip hover wins
    const e = args.event;
    if (e.type === 'mouseout') {
      applyHighlight(chart, null);
      return;
    }
    if (e.type !== 'mousemove') return;
    const near = chart.getElementsAtEventForMode(e, 'nearest', { intersect: false, axis: 'xy' }, false);
    let id = null;
    if (near.length) {
      const el = near[0].element;
      if (Math.hypot(el.x - e.x, el.y - e.y) <= 12) id = chart.data.datasets[near[0].datasetIndex].model;
    }
    applyHighlight(chart, id);
  },
};

/**
 * Render all charts into the container, replacing previous ones.
 * @param {HTMLElement} container
 * @param {Forecast} fc
 * @param {ChartOptions} opts
 */
export function renderCharts(container, fc, opts) {
  destroyCharts();
  container.replaceChildren();

  const n = Math.min(fc.times.length, opts.rangeDays * 24);
  const xs = fc.times.slice(0, n).map(toMs);
  const models = MODELS.filter((m) => fc.models[m.id] && !opts.hidden.has(m.id));
  const u = fc.units;
  const precipDecimals = opts.units === 'imperial' ? 2 : 1;
  // Hollow dots at every data point, shrinking at longer ranges so 8 models stay readable.
  const surface = cssVar('--surface');
  const dot = dotStyle(opts.rangeDays);

  /** @param {string} id @param {string} v */
  const values = (id, v) => (fc.models[id][v] || []).slice(0, n);

  /** @param {(number | null)[]} vals */
  const points = (vals) => xs.map((x, i) => ({ x, y: vals[i] ?? null }));

  /** @param {import('./config.js').ModelDef} m */
  const lineDataset = (m, /** @type {(number | null)[]} */ vals, extra = {}) => ({
    label: m.label,
    data: points(vals),
    $color: modelColor(m),
    borderColor: modelColor(m),
    backgroundColor: modelColor(m),
    borderWidth: TIER_STYLE[m.tier].width,
    borderDash: TIER_STYLE[m.tier].dash,
    pointRadius: dot.r,
    pointBorderWidth: dot.w,
    // Follows the line colour (scriptable, so highlight fading also reaches cached points).
    pointBorderColor: (/** @type {any} */ ctx) => ctx.dataset.borderColor,
    pointBackgroundColor: surface,
    pointHoverRadius: dot.r + 2,
    pointHoverBorderWidth: dot.w + 0.5,
    pointHitRadius: 0,
    // Smooth curves that never overshoot the data (cloud stays <= 100%, totals never dip).
    cubicInterpolationMode: 'monotone',
    spanGaps: false,
    model: m.id,
    kind: 'main',
    ...extra,
  });

  /**
   * Data only some models provide (cloud base, freezing level), or null when no shown model
   * has it. `note` names the models that do.
   * @param {string} variable
   * @param {string} title
   */
  const feature = (variable, title) => {
    const f = FEATURES.find((x) => x.variable === variable);
    const withData = models.filter((m) => fc.models[m.id][variable]);
    if (!withData.length) return null;
    return {
      title: `${title} ${f ? f.icon : ''}`.trim(),
      note: `from ${withData.map((m) => m.label).join(', ')}`,
      unit: u[variable] || 'm',
      datasets: withData.map((m) => lineDataset(m, values(m.id, variable))),
      decimals: 0,
      xs,
      rangeDays: opts.rangeDays,
    };
  };

  // 1. Temperature
  addChart(container, {
    title: 'Temperature',
    unit: u.temperature_2m,
    datasets: models.map((m) => lineDataset(m, values(m.id, 'temperature_2m'))),
    decimals: 1,
    xs,
    rangeDays: opts.rangeDays,
  });

  // 2. Precipitation (accumulated lines or hourly bars)
  const precipUnit = u.precipitation || (opts.units === 'imperial' ? 'in' : 'mm');
  // Bars are bucketed so they stay readable over longer ranges.
  const bucketHours = opts.rangeDays <= 2 ? 3 : opts.rangeDays <= 5 ? 6 : 12;
  /** @param {(number | null)[]} vals */
  const bucketed = (vals) => {
    const size = bucketHours * HOUR;
    /** @type {Map<number, { sum: number, count: number }>} */
    const buckets = new Map();
    xs.forEach((x, i) => {
      // Open-Meteo precipitation at hour t is the sum over the preceding hour (t-1 to t).
      const key = Math.floor((x - HOUR) / size);
      const b = buckets.get(key) || { sum: 0, count: 0 };
      const v = vals[i];
      if (v !== null && v !== undefined) {
        b.sum += v;
        b.count++;
      }
      buckets.set(key, b);
    });
    return [...buckets].map(([key, b]) => ({ x: key * size + size / 2, y: b.count ? b.sum : null }));
  };
  /** @type {{ model: import('./config.js').ModelDef, total: number, hours: number }[]} */
  const totals = [];
  const precipSets = models.map((m) => {
    const vals = values(m.id, 'precipitation');
    let sum = 0;
    let hours = 0;
    const cum = vals.map((v) => {
      if (v === null || v === undefined) return null;
      sum += v;
      hours++;
      return sum;
    });
    if (hours) totals.push({ model: m, total: sum, hours });
    if (opts.precipMode === 'hourly') {
      return {
        type: 'bar',
        label: m.label,
        data: bucketed(vals),
        bucketHours,
        $color: modelColor(m),
        backgroundColor: modelColor(m),
        borderWidth: 0,
        borderRadius: 2,
        grouped: true,
        barPercentage: 1,
        categoryPercentage: 0.9,
        model: m.id,
        kind: 'main',
      };
    }
    return lineDataset(m, cum);
  });
  const precipCard = addChart(container, {
    title:
      opts.precipMode === 'hourly'
        ? `Precipitation (per ${bucketHours} h)`
        : 'Precipitation (accumulated)',
    unit: precipUnit,
    datasets: precipSets,
    decimals: precipDecimals,
    xs,
    rangeDays: opts.rangeDays,
    beginAtZero: true,
    type: opts.precipMode === 'hourly' ? 'bar' : 'line',
  });
  precipCard.header.append(
    segmented(
      [
        ['accumulated', 'Accumulated'],
        ['hourly', 'Bars'],
      ],
      opts.precipMode,
      (v) => opts.onPrecipMode(/** @type {'accumulated' | 'hourly'} */ (v)),
      'Precipitation chart style',
    ),
  );
  precipCard.card.append(precipTotals(totals, precipUnit, precipDecimals));

  // 3. Cloud cover, with a cloud base pane below when a shown model has it (RRFS only)
  const base = feature('cloud_base', 'Cloud base');
  addChart(container, {
    title: base ? `Cloud cover & ${base.title.toLowerCase()}` : 'Cloud cover',
    note: base ? `base ${base.note}` : undefined,
    unit: base ? '' : '%', // with two panes, the units are in the pane titles
    yTitle: base ? 'Cover (%)' : undefined,
    datasets: models.map((m) => lineDataset(m, values(m.id, 'cloud_cover'))),
    decimals: 0,
    tipUnit: '%',
    xs,
    rangeDays: opts.rangeDays,
    min: 0,
    max: 100,
    sub: base ? { ...base, yTitle: `Base (${base.unit})` } : undefined,
  });

  // 5. Wind speed (lines) + gusts (unconnected dots, like SpotWX)
  const windSets = [];
  for (const m of models) {
    windSets.push(lineDataset(m, values(m.id, 'wind_speed_10m')));
    if (fc.models[m.id].wind_gusts_10m) {
      windSets.push(
        lineDataset(m, values(m.id, 'wind_gusts_10m'), {
          showLine: false,
          pointRadius: dot.r + 0.5,
          pointHoverRadius: 0,
          kind: 'gust',
        }),
      );
    }
  }
  addChart(container, {
    title: 'Wind speed (lines) & gusts (dots)',
    unit: u.wind_speed_10m,
    datasets: windSets,
    decimals: 0,
    xs,
    rangeDays: opts.rangeDays,
    beginAtZero: true,
  });

  // 6. Freezing level (some models only)
  const freezing = feature('freezing_level_height', 'Freezing level');
  if (freezing) addChart(container, freezing);

  // 7. Pressure
  addChart(container, {
    title: 'Sea-level pressure',
    unit: u.pressure_msl || 'hPa',
    datasets: models.map((m) => lineDataset(m, values(m.id, 'pressure_msl'))),
    decimals: 1,
    xs,
    rangeDays: opts.rangeDays,
  });
}

export function destroyCharts() {
  instances.forEach((c) => c.destroy());
  instances = [];
}

/**
 * @typedef {Object} ChartSpec
 * @property {string} title
 * @property {string} unit
 * @property {string} [note]   Small muted text after the title
 * @property {any[]} datasets
 * @property {number} decimals
 * @property {number[]} xs
 * @property {number} rangeDays
 * @property {boolean} [beginAtZero]
 * @property {number} [min]
 * @property {number} [max]
 * @property {'line' | 'bar'} [type]
 * @property {string} [yTitle]  Y-axis title (used on stacked panes)
 * @property {string} [tipUnit] Tooltip unit when it differs from `unit`
 * @property {ChartSpec} [sub]  Shorter pane stacked below, sharing the time axis
 */

/** Fixed y-axis width in stacked cards so the panes line up exactly. */
const Y_WIDTH = 62;

/**
 * Create a chart card and its Chart.js instance(s): one chart, or a chart plus a `sub` pane.
 * @param {HTMLElement} container
 * @param {ChartSpec} spec
 */
function addChart(container, spec) {
  const card = document.createElement('section');
  card.className = 'chart-card';
  const header = document.createElement('div');
  header.className = 'chart-header';
  const h = document.createElement('h3');
  h.textContent = spec.title;
  const unit = document.createElement('span');
  unit.className = 'chart-unit';
  unit.textContent = spec.unit ? `(${spec.unit})` : '';
  h.append(' ', unit);
  if (spec.note) {
    const note = document.createElement('span');
    note.className = 'chart-note';
    note.textContent = spec.note;
    h.append(' ', note);
  }
  header.append(h);
  card.append(header);
  container.append(card);

  const group = spec.sub ? { x: /** @type {number | null} */ (null), charts: /** @type {any[]} */ ([]) } : null;
  const chart = addPane(card, 'chart-box', spec, { top: true, bottom: !spec.sub, group });
  if (spec.sub) addPane(card, 'chart-box chart-sub', spec.sub, { top: false, bottom: true, group });
  return { card, header, chart };
}

/**
 * One Chart.js pane inside a card.
 * @param {HTMLElement} card
 * @param {string} boxClass
 * @param {ChartSpec} spec
 * @param {{ top: boolean, bottom: boolean, group: { x: number | null, charts: any[] } | null }} pos
 *        top: draws the day row; bottom: draws the time labels; group: stacked panes sharing a crosshair
 */
function addPane(card, boxClass, spec, { top, bottom, group }) {
  const box = document.createElement('div');
  box.className = boxClass;
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `${spec.title} chart`);
  box.append(canvas);
  card.append(box);

  const { text, grid, surface, primary, border } = themeColors();
  const xs = spec.xs;
  const tipUnit = spec.tipUnit ?? spec.unit;

  const chart = new Chart(canvas, {
    type: spec.type || 'line',
    data: { datasets: spec.datasets },
    plugins: group ? [crosshair, groupHover, dayLabels, hoverHighlight] : [crosshair, dayLabels, hoverHighlight],
    options: {
      animation: false,
      responsive: true,
      maintainAspectRatio: false,
      parsing: false,
      normalized: true,
      interaction: { mode: 'index', intersect: false },
      layout: { padding: { right: 4, top: top ? DAY_ROW : 4 } },
      scales: {
        x: timeScale(xs[0], xs[xs.length - 1], { offset: spec.type === 'bar', labels: bottom }),
        y: {
          beginAtZero: !!spec.beginAtZero,
          min: spec.min,
          max: spec.max,
          afterFit: group
            ? (/** @type {any} */ scale) => {
                scale.width = Y_WIDTH;
              }
            : undefined,
          title: { display: !!spec.yTitle, text: spec.yTitle, color: text, font: { size: 11 } },
          ticks: { color: text, font: { size: 11 }, maxTicksLimit: top ? 9 : 5 },
          grid: { color: grid },
          border: { display: false },
        },
      },
      plugins: {
        legend: { display: false },
        dayLabels: { display: top },
        tooltip: {
          backgroundColor: surface,
          titleColor: primary,
          bodyColor: primary,
          borderColor: border,
          borderWidth: 1,
          padding: 8,
          usePointStyle: true,
          boxWidth: 14,
          boxHeight: 2,
          filter: (/** @type {any} */ item) => item.raw.y !== null && item.dataset.kind !== 'gust',
          callbacks: {
            title: (/** @type {any[]} */ items) => {
              if (!items.length) return '';
              const b = items[0].dataset.bucketHours;
              if (b) {
                // Bucketed bar: x is the bucket centre; show the period it covers.
                const start = items[0].raw.x - (b * HOUR) / 2;
                return `${fmtDateTime(start)}–${fmtHour(start + b * HOUR)}`;
              }
              return fmtDateTime(items[0].raw.x);
            },
            label: (/** @type {any} */ item) => {
              let s = `${num(item.raw.y, spec.decimals)} ${tipUnit}  ${item.dataset.label}`;
              const gust = item.chart.data.datasets.find(
                (/** @type {any} */ d) => d.kind === 'gust' && d.model === item.dataset.model,
              );
              if (gust) {
                const g = gust.data[item.dataIndex];
                if (g && g.y !== null) s += ` (gust ${num(g.y, spec.decimals)})`;
              }
              return s;
            },
            // Each line in its model's colour ($color: unfaded even while another model is highlighted).
            labelTextColor: (/** @type {any} */ item) => item.dataset.$color || primary,
            labelPointStyle: () => ({ pointStyle: 'line', rotation: 0 }),
            labelColor: (/** @type {any} */ item) => ({
              borderColor: item.dataset.borderColor || item.dataset.backgroundColor,
              backgroundColor: item.dataset.borderColor || item.dataset.backgroundColor,
              borderWidth: 2,
            }),
          },
        },
      },
    },
  });
  if (group) {
    chart.$group = group;
    group.charts.push(chart);
  }
  instances.push(chart);
  chart.$highlight = null;
  if (chipHighlight !== null) applyHighlight(chart, chipHighlight);
  return chart;
}

/**
 * Small segmented button group.
 * @param {[string, string][]} options  [value, label]
 * @param {string} current
 * @param {(value: string) => void} onChange
 * @param {string} ariaLabel
 */
export function segmented(options, current, onChange, ariaLabel) {
  const group = document.createElement('div');
  group.className = 'segmented';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', ariaLabel);
  for (const [value, label] of options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('aria-pressed', String(value === current));
    b.addEventListener('click', () => {
      if (value !== current) onChange(value);
    });
    group.append(b);
  }
  return group;
}

/**
 * Totals line under the precipitation chart.
 * @param {{ model: import('./config.js').ModelDef, total: number, hours: number }[]} totals
 * @param {string} unit
 * @param {number} decimals
 */
function precipTotals(totals, unit, decimals) {
  const p = document.createElement('div');
  p.className = 'precip-totals';
  const label = document.createElement('span');
  label.className = 'muted';
  label.textContent = 'Totals:';
  p.append(label);
  for (const t of totals) {
    const item = document.createElement('span');
    item.className = 'total-item';
    const key = lineKey(t.model);
    const name = document.createElement('span');
    name.className = 'muted';
    name.textContent = t.model.label;
    const value = document.createElement('strong');
    value.textContent = `${num(t.total, decimals)} ${unit}`;
    const hrs = document.createElement('span');
    hrs.className = 'muted';
    hrs.textContent = `/ ${t.hours} h`;
    item.append(key, value, name, hrs);
    p.append(item);
  }
  return p;
}
