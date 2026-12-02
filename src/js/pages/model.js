// @ts-check
// Single-model detail page (model.html?model=<id>&lat=&lon=&name=).
// SpotWX-style chart groups: each group is a stack of panes sharing one time axis
// (day labels on the top pane, am/pm times on the bottom pane, one crosshair across all).

import { MODELS, TIER_LABELS, FEATURES } from '../core/config.js';
import { fetchModelDetail, fetchRunInfo } from '../data/api.js';
import { settings } from '../core/settings.js';
import { toMs, fmtCoords, fmtDateTime, fmtAge, num } from '../core/format.js';
import { cssVar, dotStyle } from '../charts/chartkit.js';
import { lineKey } from '../charts/charts.js';
import { addGroup } from '../charts/panes.js';
import { locationFromUrl } from '../core/location.js';
import { $, badge, setStatus, renderUnits, renderRangeAll, rangeHours, renderPlace, pageHref, latestRequest, initInfoTip } from '../core/page.js';
import { points, wxColor as col, accumulate, unitFor } from '../charts/series.js';
import { runState, localMs, fmtRunStart } from '../core/runinfo.js';

/** @typedef {import('../charts/panes.js').PaneSpec} PaneSpec */
/** @typedef {import('../data/api.js').ModelDetail} ModelDetail */
/** @typedef {(number | null)[]} Values */
/** @typedef {{ title: string, panes: PaneSpec[], note?: string }} GroupSpec */

const model = MODELS.find((m) => m.id === new URLSearchParams(location.search).get('model')) || null;
/** The location from the URL (null if missing or invalid). */
const point = locationFromUrl();

/** @type {ModelDetail | null} */
let detail = null;
/** @type {any[]} */
let charts = [];
/** @type {import('../data/api.js').RunInfo | null} */
let runInfo = null;
const newRequest = latestRequest();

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
  facts.replaceChildren(badge(TIER_LABELS[model.tier]), badge(`${model.range} forecast`), badge(`${model.res} grid`));
  const vars = detail ? detail.vars : {};
  for (const f of FEATURES.filter((x) => vars[x.variable])) {
    const icon = document.createElement('span');
    icon.className = `feat feat-${f.variable}`;
    icon.textContent = f.icon;
    icon.title = `Provides ${f.name}`;
    facts.append(icon);
  }
  $('model-about').textContent = model.about;

  if (!point) return;
  renderPlace(point, detail);
  /** @type {HTMLAnchorElement} */ ($('compare-link')).href = pageHref('./', point);
  document.title = `${model.label} · ${point.name || fmtCoords(point.lat, point.lon)} · Weather Forecast`;
}

function renderRange() {
  if (detail) renderRangeAll(detail.times.length, 'detailRange', renderCharts);
}

/**
 * "Model run 7 h ago · published 3 h ago", flagging a run that's well overdue. The (i) tip gives the
 * exact times in the location's time zone (like the charts) and explains run vs published.
 */
function renderRun() {
  const el = $('model-run');
  if (!runInfo || !detail || !model) {
    el.hidden = true;
    return;
  }
  const r = runInfo;
  const { now, stale } = runState(r);
  const tz = detail.tzAbbr;
  const text = $('model-run-text');
  text.replaceChildren(`Model run ${fmtAge(now - r.init)} ago · published ${fmtAge(now - r.available)} ago`);
  if (stale) {
    const warn = document.createElement('span');
    warn.className = 'run-stale';
    warn.textContent = ' · may be out of date';
    text.append(warn);
  }
  /** @param {string} label @param {string} value */
  const row = (label, value) => {
    const p = document.createElement('p');
    const b = document.createElement('strong');
    b.textContent = label;
    p.append(b, ` ${value}`);
    return p;
  };
  const why = document.createElement('p');
  why.textContent =
    "The run time is when the model's forecast starts, from the weather observed at that hour. " +
    "Running the model and processing its output takes a few hours, so it's published later. " +
    `${model.label} starts a new run every ${Math.round(r.interval / 3600)} h.`;
  $('run-info-text').replaceChildren(
    row('Run started:', fmtRunStart(r, detail.utcOffset, tz)),
    row('Published:', `${fmtDateTime(localMs(r.available, detail.utcOffset))} ${tz}`),
    why,
  );
  el.hidden = false;
}

async function load() {
  if (!model || !point) return;
  const isLatest = newRequest();
  // Run time loads alongside the forecast and never blocks it.
  fetchRunInfo(model.meta).then((r) => {
    runInfo = r;
    renderRun();
  });
  setStatus(detail ? '' : 'Loading forecast…');
  $('detail-charts').classList.add('loading');
  try {
    const result = await fetchModelDetail(point.lat, point.lon, model.id, settings.units);
    if (!isLatest()) return; // a newer load (e.g. a units change) has started
    detail = result;
    setStatus('');
    renderHeader();
    renderRun();
    renderRange();
    renderCharts();
  } catch (e) {
    if (!isLatest()) return;
    const err = /** @type {Error & { retryable?: boolean }} */ (e);
    setStatus(err.message || 'Something went wrong loading the forecast.', {
      error: true,
      onRetry: err.retryable !== false ? load : undefined,
    });
  } finally {
    if (isLatest()) $('detail-charts').classList.remove('loading');
  }
}

// ---------------------------------------------------------------------------
// Charts

function destroyCharts() {
  charts.forEach((c) => c.destroy());
  charts = [];
}

function renderCharts() {
  if (!detail) return;
  destroyCharts();
  const container = $('detail-charts');
  container.replaceChildren();
  const c = chartContext(detail);
  for (const build of [temperatureGroup, precipGroup, cloudGroup, windGroup, instabilityGroup]) {
    const g = build(c);
    if (g) charts.push(...addGroup(container, g.title, g.panes, c.xs, g.note));
  }
}

/** @param {any[]} list Datasets, with null for series the model doesn't have */
const present = (list) => list.filter(Boolean);

/**
 * What the chart groups need: the shown hours, the model's values for them, units, and series builders.
 * @param {ModelDetail} d
 */
function chartContext(d) {
  const n = rangeHours(d.times.length, settings.detailRange);
  const xs = d.times.slice(0, n).map(toMs);
  const dot = dotStyle(n / 24);
  const surface = cssVar('--surface');
  const imperial = settings.units === 'imperial';
  /** @param {string} k @returns {Values | null} */
  const V = (k) => (d.vars[k] ? d.vars[k].slice(0, n) : null);
  /** @param {string} v */
  const U = (v) => unitFor(d.units, v, settings.units);
  /** @param {Values} vals */
  const pts = (vals) => points(xs, vals);

  /**
   * Line series with SpotWX-style hollow dots (null when the model doesn't have the variable).
   * @param {string} label
   * @param {Values | null} vals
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
   * @param {Values | null} vals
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

  return { xs, dot, imperial, V, U, pts, line, area, levelLabel, levelExtra };
}

/** @typedef {ReturnType<typeof chartContext>} Ctx */

/**
 * 1. Temperature, humidity & solar radiation.
 * @param {Ctx} c
 * @returns {GroupSpec}
 */
function temperatureGroup({ imperial, V, U, line, area, dot, levelLabel, levelExtra }) {
  const tUnit = U('temperature_2m');
  return {
    title: 'Temperature, humidity & sun',
    panes: [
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
      {
        yTitle: 'Solar (W/m²)',
        height: 110,
        beginAtZero: true,
        datasets: present([area('Shortwave radiation', V('shortwave_radiation'), col('sun'), 'W/m²', { $decimals: 0, pointRadius: 0 })]),
      },
    ],
  };
}

/**
 * 2. Precipitation & clouds: hourly rain/snow bars, running totals, and total cloud cover.
 * @param {Ctx} c
 * @returns {GroupSpec | null}
 */
function precipGroup({ imperial, V, U, pts, line, area }) {
  const precip = V('precipitation');
  if (!precip) return null;
  const rainH = V('rain');
  const showers = V('showers');
  const snowCm = V('snowfall');
  const pUnit = U('precipitation');
  const sUnit = U('snowfall');
  const pDec = imperial ? 2 : 1;

  // Rain = rain + showers (liquid). Snow bar = remaining water equivalent, so the stacked bar
  // height equals the model's total precipitation for the hour.
  const rainLiquid = precip.map((p, i) => (p === null ? null : (rainH?.[i] ?? 0) + (showers?.[i] ?? 0)));
  const snowWater = precip.map((p, i) => (p === null ? null : Math.max(0, p - (rainLiquid[i] ?? 0))));

  /** @param {string} label @param {Values} vals @param {string} color @param {Record<string, any>} [extra] */
  const bar = (label, vals, color, extra = {}) => ({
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

  return {
    title: 'Precipitation & clouds',
    note: imperial ? '' : 'Snow totals in cm, everything else in mm',
    panes: [
      {
        yTitle: `Precip (${pUnit}${snowCm ? ` / ${sUnit} snow` : ''})`,
        stacked: true,
        beginAtZero: true,
        datasets: present([
          bar('Rain (hourly)', rainLiquid, col('rain')),
          bar('Snow (hourly, water equiv.)', snowWater, col('snow'), {
            $extra: (/** @type {number} */ i) => (snowCm && snowCm[i] ? ` (${num(snowCm[i], 1)} ${sUnit} of snow)` : ''),
          }),
          line('Total rain', accumulate(rainLiquid), col('rain'), pUnit, {
            stack: 'tr',
            $decimals: pDec,
            borderWidth: 2,
            pointRadius: 0,
            fill: 'origin',
            backgroundColor: `${col('rain')}1f`,
            $kind: 'area',
          }),
          snowCm &&
            line('Total snow', accumulate(snowCm), col('snow-line'), sUnit, {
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
  };
}

/**
 * 3. Clouds (SpotWX "Clouds" chart): High / Middle / Low layers as thin grey panes, then a height pane
 * (cloud base, cloud top, freezing level), then visibility. Panes only appear where the model has data.
 * @param {Ctx} c
 * @returns {GroupSpec}
 */
function cloudGroup({ imperial, V, U, line, area, dot }) {
  const hUnit = V('cloud_base') ? U('cloud_base') : U('freezing_level_height');
  /** @param {string} label @param {string} variable @returns {PaneSpec} */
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
  /** @param {Values | null} vals */
  const whenCloudy = (vals) => vals && vals.map((v, i) => (totalCloud && (totalCloud[i] ?? 0) < 5 ? null : v));
  // The model also reports a 0 m top under a real base; a top at/below the base isn't physical.
  const baseVals = V('cloud_base');
  const topVals = V('cloud_top');
  const cloudTop = whenCloudy(
    topVals &&
      topVals.map((t, i) => (t === null || t <= 0 || (baseVals && baseVals[i] !== null && t <= (baseVals[i] ?? 0)) ? null : t)),
  );
  // Visibility comes in m (metric) or ft (imperial); show km or miles.
  const visRaw = V('visibility');
  const visUnit = imperial ? 'mi' : 'km';
  const vis = visRaw && visRaw.map((v) => (v === null ? null : imperial ? v / 5280 : v / 1000));

  return {
    title: 'Clouds',
    panes: [
      layerPane('High', 'cloud_cover_high'),
      layerPane('Middle', 'cloud_cover_mid'),
      layerPane('Low', 'cloud_cover_low'),
      {
        yTitle: `Height (${hUnit})`,
        height: 150,
        beginAtZero: true,
        datasets: present([
          line('Cloud base', whenCloudy(baseVals), col('cloudbase'), hUnit, { $decimals: 0, borderWidth: 1.75 }),
          line('Cloud top', cloudTop, col('cloudbase'), hUnit, {
            $decimals: 0,
            borderWidth: 1.75,
            borderDash: [6, 4],
            pointStyle: 'triangle',
            pointRadius: dot.r + 1,
          }),
          line('Freezing level ❄', V('freezing_level_height'), col('freeze'), U('freezing_level_height'), {
            $short: 'Freezing level',
            $decimals: 0,
          }),
        ]),
      },
      {
        yTitle: `Visibility (${visUnit})`,
        height: 80,
        beginAtZero: true,
        datasets: present([line('Visibility', vis, col('vis'), visUnit, { $decimals: 1, pointRadius: 0 })]),
      },
    ],
  };
}

/**
 * 4. Wind & pressure: 10 m wind with direction arrows, gusts, upper-level winds, sea-level pressure.
 * @param {Ctx} c
 * @returns {GroupSpec}
 */
function windGroup({ V, U, line, area, dot, levelLabel, levelExtra }) {
  const wUnit = U('wind_speed_10m');
  const dirs = V('wind_direction_10m');
  return {
    title: 'Wind & pressure',
    note: 'Arrows show where the wind is blowing to',
    panes: [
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
          line(levelLabel('925hPa', ' wind'), V('wind_speed_925hPa'), col('upper1'), wUnit, { borderWidth: 1.5, borderDash: [6, 4], pointRadius: 0, hidden: true, $decimals: 0, $short: '925 hPa wind', $extra: levelExtra('925hPa') }),
          line(levelLabel('850hPa', ' wind'), V('wind_speed_850hPa'), col('upper2'), wUnit, { borderWidth: 1.5, borderDash: [2, 3], pointRadius: 0, hidden: true, $decimals: 0, $short: '850 hPa wind', $extra: levelExtra('850hPa') }),
        ]),
      },
      {
        yTitle: 'Pressure (hPa)',
        height: 120,
        datasets: present([line('Sea-level pressure', V('pressure_msl'), col('pressure'), 'hPa', { pointRadius: 0 })]),
      },
    ],
  };
}

/**
 * 5. Instability (only where the model provides it).
 * @param {Ctx} c
 * @returns {GroupSpec}
 */
function instabilityGroup({ V, line, area }) {
  return {
    title: 'Instability',
    note: 'Higher CAPE / negative lifted index = more potential for thunderstorms',
    panes: [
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
  };
}

// ---------------------------------------------------------------------------
// Startup

function init() {
  renderUnits(load);
  if (!model || !point) {
    $('model-title').textContent = 'Model not found';
    setStatus('This link is missing a valid model or location. Go back to the comparison page and click a model.', { error: true });
    return;
  }
  renderHeader();
  initInfoTip($('run-info'));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => renderCharts());
  setInterval(renderRun, 60 * 1000); // keep "x h ago" current on a page left open
  load();
}

init();
