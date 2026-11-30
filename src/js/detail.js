// @ts-check
// Single-model detail page (model.html?model=<id>&lat=&lon=&name=).
// SpotWX-style chart groups: each group is a stack of panes sharing one time axis
// (day labels on the top pane, am/pm times on the bottom pane, one crosshair across all).

import { MODELS, TIER_LABELS, FEATURES, RANGES } from './config.js';
import { fetchModelDetail } from './api.js';
import { settings, saveSettings } from './settings.js';
import { toMs, fmtDateTime, fmtCoords, num } from './format.js';
import { Chart, DAY_ROW, cssVar, themeColors, dotStyle, crosshair, groupHover, dayLabels, timeScale } from './chartkit.js';
import { segmented, lineKey } from './charts.js';

/** Fixed y-axis width so stacked panes line up exactly. */
const Y_WIDTH = 62;

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

const params = new URLSearchParams(location.search);
const model = MODELS.find((m) => m.id === params.get('model')) || null;
const lat = Number(params.get('lat'));
const lon = Number(params.get('lon'));
const placeName = (params.get('name') || '').slice(0, 100);
const validPoint = params.has('lat') && params.has('lon') && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/** @type {import('./api.js').ModelDetail | null} */
let detail = null;
/** @type {any[]} */
let charts = [];

// ---------------------------------------------------------------------------
// Header, controls, loading

function renderHeader() {
  if (!model) return;
  const title = $('model-title');
  title.replaceChildren(lineKey(model), document.createTextNode(` ${model.label} `));
  const agency = document.createElement('span');
  agency.className = 'muted detail-agency';
  agency.textContent = model.agency;
  title.append(agency);

  const facts = $('model-facts');
  facts.replaceChildren();
  for (const text of [TIER_LABELS[model.tier], `${model.range} forecast`, `${model.res} grid`]) {
    const b = document.createElement('span');
    b.className = 'model-badge';
    b.textContent = text;
    facts.append(b);
  }
  if (detail) {
    for (const f of FEATURES.filter((x) => detail && detail.vars[x.variable])) {
      const icon = document.createElement('span');
      icon.className = `feat feat-${f.variable}`;
      icon.textContent = f.icon;
      icon.title = `Provides ${f.name}`;
      facts.append(icon);
    }
  }
  $('model-about').textContent = model.about;

  $('loc-name').textContent = placeName || fmtCoords(lat, lon);
  const meta = [fmtCoords(lat, lon)];
  if (detail) meta.push(`grid elevation ${Math.round(detail.elevation)} m`, `times in ${detail.tzAbbr}`);
  $('loc-meta').textContent = meta.join(' · ');

  const back = new URLSearchParams({ lat: lat.toFixed(4), lon: lon.toFixed(4) });
  if (placeName) back.set('name', placeName);
  /** @type {HTMLAnchorElement} */ ($('compare-link')).href = `./?${back}`;
  document.title = `${model.label} · ${placeName || fmtCoords(lat, lon)} · Point Forecast`;
}

function renderUnits() {
  $('units-control').replaceChildren(
    segmented(
      [
        ['metric', 'Metric'],
        ['imperial', 'Imperial'],
      ],
      settings.units,
      (v) => {
        saveSettings({ units: /** @type {'metric' | 'imperial'} */ (v) });
        renderUnits();
        load();
      },
      'Units',
    ),
  );
}

function renderRange() {
  if (!detail) return;
  const totalDays = detail.times.length / 24;
  /** @type {[string, string][]} */
  const options = RANGES.filter((d) => d < totalDays).map((d) => [String(d), `${d} days`]);
  options.push(['all', `All (${Math.round(totalDays * 10) / 10} days)`]);
  const current = options.some(([v]) => v === settings.detailRange) ? settings.detailRange : 'all';
  $('range-control').replaceChildren(
    segmented(
      options,
      current,
      (v) => {
        saveSettings({ detailRange: v });
        renderRange();
        renderCharts();
      },
      'Forecast range',
    ),
  );
}

/**
 * @param {string} msg
 * @param {boolean} [isError]
 * @param {boolean} [retryable] Show a Retry button with the error
 */
function setStatus(msg, isError = false, retryable = true) {
  const el = $('status');
  el.replaceChildren();
  el.hidden = !msg;
  el.classList.toggle('error', isError);
  if (!msg) return;
  el.append(document.createTextNode(msg));
  if (isError && retryable && model && validPoint) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Retry';
    retry.addEventListener('click', load);
    el.append(' ', retry);
  }
}

async function load() {
  if (!model || !validPoint) return;
  setStatus(detail ? '' : 'Loading forecast…');
  $('detail-charts').classList.add('loading');
  try {
    detail = await fetchModelDetail(lat, lon, model.id, settings.units);
    setStatus('');
    renderHeader();
    renderRange();
    renderCharts();
  } catch (e) {
    const err = /** @type {Error & { retryable?: boolean }} */ (e);
    setStatus(err.message || 'Something went wrong loading the forecast.', true, err.retryable !== false);
  } finally {
    $('detail-charts').classList.remove('loading');
  }
}

// ---------------------------------------------------------------------------
// Chart plugins specific to the detail page

/** Wind direction arrows along the top of the wind pane (pointing where the wind blows to). */
const windArrows = {
  id: 'windArrows',
  /** @param {any} chart */
  afterDatasetsDraw(chart) {
    const ds = chart.data.datasets.find((/** @type {any} */ d) => d.$dirs);
    if (!ds) return;
    const x = chart.scales.x;
    const { top, left, right } = chart.chartArea;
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
      ctx.translate(px, top + 10);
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
 */
function addGroup(container, title, panes, xs, note) {
  const panesWithData = panes.filter((p) => p.datasets.length);
  if (!panesWithData.length) return;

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
    charts.push(chart);
  });

  card.append(groupLegend(group.charts));
  container.append(card);
}

/**
 * Clickable legend for a group: toggles each series in its pane (like SpotWX's legend).
 * @param {any[]} groupCharts
 */
function groupLegend(groupCharts) {
  const legend = document.createElement('div');
  legend.className = 'detail-legend';
  for (const chart of groupCharts) {
    chart.data.datasets.forEach((/** @type {any} */ d, /** @type {number} */ i) => {
      if (d.$noLegend) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'legend-item';
      b.setAttribute('aria-pressed', String(chart.isDatasetVisible(i)));
      const sw = document.createElement('span');
      sw.className = 'legend-swatch';
      sw.dataset.kind = d.$kind || 'line';
      sw.style.setProperty('--c', d.$color);
      b.append(sw, document.createTextNode(d.label));
      b.addEventListener('click', () => {
        const visible = !chart.isDatasetVisible(i);
        chart.setDatasetVisibility(i, visible);
        chart.update('none');
        b.setAttribute('aria-pressed', String(visible));
      });
      legend.append(b);
    });
  }
  return legend;
}

function destroyCharts() {
  charts.forEach((c) => c.destroy());
  charts = [];
}

function renderCharts() {
  if (!detail) return;
  const d = detail;
  destroyCharts();
  const container = $('detail-charts');
  container.replaceChildren();

  const total = d.times.length;
  const n = settings.detailRange === 'all' ? total : Math.min(total, Number(settings.detailRange) * 24);
  const xs = d.times.slice(0, n).map(toMs);
  const dot = dotStyle(n / 24);
  const surface = cssVar('--surface');
  const imperial = settings.units === 'imperial';
  /** @param {string} k */
  const V = (k) => (d.vars[k] ? d.vars[k].slice(0, n) : null);
  /** @param {string} k @param {string} fallback */
  const U = (k, fallback) => d.units[k] || fallback;
  /** @param {string} name */
  const col = (name) => cssVar(`--wx-${name}`);
  /** @param {(number | null)[]} vals */
  const pts = (vals) => xs.map((x, i) => ({ x, y: vals[i] ?? null }));

  /**
   * Line series with SpotWX-style hollow dots.
   * @param {string} label
   * @param {(number | null)[] | null} vals
   * @param {string} color
   * @param {string} unit
   * @param {Record<string, any>} [extra]
   */
  const line = (label, vals, color, unit, extra = {}) =>
    vals && {
      label,
      data: pts(vals),
      $color: color,
      $unit: unit,
      $decimals: 1,
      $kind: extra.borderDash ? 'dash' : 'line',
      borderColor: color,
      backgroundColor: color,
      borderWidth: 2,
      pointRadius: dot.r,
      pointBorderWidth: dot.w,
      pointBorderColor: color,
      pointBackgroundColor: surface,
      pointHoverRadius: dot.r + 2,
      pointHitRadius: 0,
      cubicInterpolationMode: 'monotone',
      spanGaps: false,
      ...extra,
    };

  /**
   * Filled area series (SpotWX areaspline).
   * @param {string} label
   * @param {(number | null)[] | null} vals
   * @param {string} color
   * @param {string} unit
   * @param {Record<string, any>} [extra]
   */
  const area = (label, vals, color, unit, extra = {}) =>
    vals &&
    line(label, vals, color, unit, {
      fill: 'origin',
      backgroundColor: `${color}40`,
      $kind: 'area',
      ...extra,
    });

  /** @param {any[]} list */
  const present = (list) => list.filter(Boolean);
  const tUnit = U('temperature_2m', imperial ? '°F' : '°C');
  const wUnit = U('wind_speed_10m', imperial ? 'mph' : 'km/h');
  const pUnit = U('precipitation', imperial ? 'in' : 'mm');
  const sUnit = U('snowfall', imperial ? 'in' : 'cm');

  // Pressure levels: label with the level's typical height over the shown range, and give the
  // exact height for the hovered hour in the tooltip. (Heights vary with the weather.)
  /** @param {number} m */
  const fmtHeight = (m) => (imperial ? `${Math.round((m * 3.28084) / 10) * 10} ft` : `${Math.round(m / 10) * 10} m`);
  /** @param {'925hPa' | '850hPa'} level @param {string} what */
  const levelLabel = (level, what) => {
    const hts = (V(`geopotential_height_${level}`) || []).filter((h) => h !== null);
    const name = `${level.replace('hPa', ' hPa')}${what}`;
    if (!hts.length) return name;
    const avg = hts.reduce((a, b) => a + (b ?? 0), 0) / hts.length;
    return `${name} (~${fmtHeight(avg)})`;
  };
  /** @param {'925hPa' | '850hPa'} level */
  const levelExtra = (level) => {
    const hts = V(`geopotential_height_${level}`);
    return (/** @type {number} */ i) => (hts && hts[i] !== null ? ` at ${fmtHeight(hts[i] ?? 0)}` : '');
  };

  // 1. Temperature & humidity -------------------------------------------------
  addGroup(
    container,
    'Temperature & humidity',
    [
      {
        yTitle: `Temperature (${tUnit})`,
        ref: { value: imperial ? 32 : 0, label: imperial ? '32°F' : '0°C' },
        datasets: present([
          line('Temp', V('temperature_2m'), col('temp'), tUnit, { borderWidth: 3 }),
          // Diamonds (like SpotWX) so dew point stays distinct from temp for red-green colour blindness.
          line('Dew point', V('dew_point_2m'), col('dew'), tUnit, { pointStyle: 'rectRot', pointRadius: dot.r + 0.75 }),
          line('Feels like', V('apparent_temperature'), col('feels'), tUnit, { borderWidth: 1.5 }),
          // Hidden by default; click the legend to show.
          line('Wet bulb', V('wet_bulb_temperature_2m'), col('wetbulb'), tUnit, { borderWidth: 1.5, pointRadius: 0, hidden: true }),
          line(levelLabel('925hPa', ''), V('temperature_925hPa'), col('upper1'), tUnit, { borderWidth: 1.5, borderDash: [6, 4], pointRadius: 0, hidden: true, $short: '925 hPa', $extra: levelExtra('925hPa') }),
          line(levelLabel('850hPa', ''), V('temperature_850hPa'), col('upper2'), tUnit, { borderWidth: 1.5, borderDash: [2, 3], pointRadius: 0, hidden: true, $short: '850 hPa', $extra: levelExtra('850hPa') }),
        ]),
      },
      {
        yTitle: 'RH (%)',
        height: 110,
        min: 0,
        max: 100,
        datasets: present([area('Relative humidity', V('relative_humidity_2m'), col('rh'), '%', { $decimals: 0 })]),
      },
    ],
    xs,
  );

  // 2. Precipitation & clouds -------------------------------------------------
  const precip = V('precipitation');
  const rainH = V('rain');
  const showers = V('showers');
  const snowCm = V('snowfall');
  if (precip) {
    // Rain = rain + showers (liquid). Snow bar = remaining water equivalent, so the stacked bar
    // height equals the model's total precipitation for the hour.
    const rainLiquid = precip.map((p, i) => (p === null ? null : (rainH?.[i] ?? 0) + (showers?.[i] ?? 0)));
    const snowWater = precip.map((p, i) => (p === null ? null : Math.max(0, p - (rainLiquid[i] ?? 0))));
    let tr = 0;
    let ts = 0;
    const totalRain = rainLiquid.map((v) => (v === null ? null : (tr += v)));
    const totalSnow = (snowCm || []).map((v) => (v === null ? null : (ts += v)));
    const pDec = imperial ? 2 : 1;
    const bar = (/** @type {string} */ label, /** @type {(number|null)[]} */ vals, /** @type {string} */ color, extra = {}) => ({
      type: 'bar',
      label,
      data: pts(vals),
      $color: color,
      $unit: pUnit,
      $decimals: pDec,
      $kind: 'bar',
      backgroundColor: color,
      borderWidth: 0,
      barPercentage: 1,
      categoryPercentage: 0.85,
      stack: 'hourly',
      ...extra,
    });
    addGroup(
      container,
      'Precipitation & clouds',
      [
        {
          yTitle: `Precip (${pUnit}${snowCm ? ` / ${sUnit} snow` : ''})`,
          stacked: true,
          beginAtZero: true,
          datasets: present([
            bar('Rain (hourly)', rainLiquid, col('rain')),
            bar('Snow (hourly, water equiv.)', snowWater, col('snow'), {
              $extra: (/** @type {number} */ i) => (snowCm && snowCm[i] ? ` (${num(snowCm[i], 1)} ${sUnit} of snow)` : ''),
            }),
            line('Total rain', totalRain, col('rain'), pUnit, {
              stack: 'tr',
              $decimals: pDec,
              borderWidth: 2,
              pointRadius: 0,
              fill: 'origin',
              backgroundColor: `${col('rain')}1f`,
              $kind: 'area',
            }),
            snowCm &&
              line('Total snow', totalSnow, col('snow-line'), sUnit, {
                stack: 'ts',
                borderWidth: 2,
                pointRadius: 0,
                fill: 'origin',
                backgroundColor: `${col('snow')}33`,
                $kind: 'area',
              }),
          ]),
        },
        {
          yTitle: 'Cloud (%)',
          height: 110,
          min: 0,
          max: 100,
          datasets: present([
            area('Cloud cover', V('cloud_cover'), col('cloud'), '%', { pointRadius: 0, backgroundColor: `${col('cloud')}80`, $decimals: 0 }),
          ]),
        },
      ],
      xs,
      imperial ? '' : 'Snow totals in cm, everything else in mm',
    );
  }

  // 3. Clouds (SpotWX "Clouds" chart) -----------------------------------------
  // High / Middle / Low layers as thin grey panes, then a height pane (cloud base, cloud top,
  // freezing level), then visibility. Height/visibility panes only appear where the model has data.
  const hUnit = U('cloud_base', U('freezing_level_height', imperial ? 'ft' : 'm'));
  /** @param {string} label @param {string} variable */
  const layerPane = (label, variable) => ({
    yTitle: label,
    height: 52,
    min: 0,
    max: 100,
    step: 50,
    datasets: present([
      area(`${label} cloud`, V(variable), col('cloud'), '%', {
        pointRadius: 0,
        borderColor: col('cloud-line'),
        backgroundColor: `${col('cloud')}99`,
        $color: col('cloud'),
        $decimals: 0,
      }),
    ]),
  });
  // Base/top are reported as 0 when there's no cloud; leave gaps there (like SpotWX) instead.
  const totalCloud = V('cloud_cover');
  /** @param {(number | null)[] | null} vals */
  const whenCloudy = (vals) => vals && vals.map((v, i) => (totalCloud && (totalCloud[i] ?? 0) < 5 ? null : v));
  // The model also reports a 0 m top under a real base; a top at/below the base isn't physical.
  const baseVals = V('cloud_base');
  const cloudTop = whenCloudy(
    (V('cloud_top') || null) &&
      /** @type {(number | null)[]} */ (V('cloud_top')).map((t, i) =>
        t === null || t <= 0 || (baseVals && baseVals[i] !== null && t <= (baseVals[i] ?? 0)) ? null : t,
      ),
  );
  const visRaw = V('visibility');
  const visKm = visRaw && visRaw.map((v) => (v === null ? null : imperial ? v / 5280 : v / 1000));
  addGroup(
    container,
    'Clouds',
    [
      layerPane('High', 'cloud_cover_high'),
      layerPane('Middle', 'cloud_cover_mid'),
      layerPane('Low', 'cloud_cover_low'),
      {
        yTitle: `Height (${hUnit})`,
        height: 150,
        beginAtZero: true,
        datasets: present([
          line('Cloud base', whenCloudy(V('cloud_base')), col('cloudbase'), hUnit, { $decimals: 0, borderWidth: 1.75 }),
          line('Cloud top', cloudTop, col('cloudbase'), hUnit, {
            $decimals: 0,
            borderWidth: 1.75,
            borderDash: [6, 4],
            pointStyle: 'triangle',
            pointRadius: dot.r + 1,
          }),
          line('Freezing level ❄', V('freezing_level_height'), col('freeze'), U('freezing_level_height', hUnit), {
            $short: 'Freezing level',
            $decimals: 0,
          }),
        ]),
      },
      {
        yTitle: `Visibility (${imperial ? 'mi' : 'km'})`,
        height: 80,
        beginAtZero: true,
        datasets: present([line('Visibility', visKm, col('vis'), imperial ? 'mi' : 'km', { $decimals: 1, pointRadius: 0 })]),
      },
    ],
    xs,
  );

  // 4. Wind & pressure ---------------------------------------------------------
  const dirs = V('wind_direction_10m');
  addGroup(
    container,
    'Wind & pressure',
    [
      {
        yTitle: `Wind (${wUnit})`,
        beginAtZero: true,
        datasets: present([
          area('10 m wind', V('wind_speed_10m'), col('wind'), wUnit, {
            $decimals: 0,
            $dirs: dirs,
            $extra: (/** @type {number} */ i) => (dirs && dirs[i] !== null ? ` from ${Math.round(dirs[i] ?? 0)}°` : ''),
          }),
          line('Gusts', V('wind_gusts_10m'), col('gust'), wUnit, { showLine: false, pointRadius: dot.r + 0.75, $decimals: 0, $kind: 'dot' }),
          line(levelLabel('925hPa', ' wind'), V('wind_speed_925hPa'), col('upper1'), wUnit, { borderWidth: 1.5, borderDash: [6, 4], pointRadius: 0, $decimals: 0, $short: '925 hPa wind', $extra: levelExtra('925hPa') }),
          line(levelLabel('850hPa', ' wind'), V('wind_speed_850hPa'), col('upper2'), wUnit, { borderWidth: 1.5, borderDash: [2, 3], pointRadius: 0, $decimals: 0, $short: '850 hPa wind', $extra: levelExtra('850hPa') }),
        ]),
      },
      {
        yTitle: 'Pressure (hPa)',
        height: 120,
        datasets: present([line('Sea-level pressure', V('pressure_msl'), col('pressure'), 'hPa', { pointRadius: 0 })]),
      },
    ],
    xs,
    'Arrows show where the wind is blowing to',
  );

  // 5. Extras (only where the model provides them) ---------------------------
  addGroup(
    container,
    'Instability',
    [
      {
        yTitle: 'CAPE (J/kg)',
        height: 160,
        beginAtZero: true,
        datasets: present([area('CAPE', V('cape'), col('cape'), 'J/kg', { $decimals: 0 })]),
      },
      {
        yTitle: 'Lifted index',
        height: 120,
        ref: { value: 0 },
        datasets: present([line('Lifted index', V('lifted_index'), col('li'), '', { $decimals: 1 })]),
      },
    ],
    xs,
    'Higher CAPE / negative lifted index = more potential for thunderstorms',
  );

  addGroup(
    container,
    'Solar radiation',
    [
      {
        yTitle: 'Shortwave (W/m²)',
        height: 150,
        beginAtZero: true,
        datasets: present([area('Shortwave radiation', V('shortwave_radiation'), col('sun'), 'W/m²', { $decimals: 0, pointRadius: 0 })]),
      },
    ],
    xs,
  );
}

// ---------------------------------------------------------------------------
// Startup

function init() {
  renderUnits();
  if (!model || !validPoint) {
    $('model-title').textContent = 'Model not found';
    setStatus('This link is missing a valid model or location. Go back to the comparison page and click a model.', true);
    return;
  }
  renderHeader();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => renderCharts());
  load();
}

init();
