// @ts-check
// Ensemble page (ensemble.html?ens=<id>&lat=&lon=&name=), styled after SpotWX's GEPS page:
// one card per variable showing the control run, the median, and 25–75% / min–max bands of all members.

import { ENSEMBLES } from '../core/config.js';
import { fetchEnsemble } from '../data/api.js';
import { settings, saveSettings } from '../core/settings.js';
import { toMs, fmtCoords, num } from '../core/format.js';
import { cssVar, dotStyle } from '../charts/chartkit.js';
import { addGroup } from '../charts/panes.js';
import { locationFromUrl } from '../core/location.js';
import { $, segmented, badge, setStatus, renderUnits, renderRangeAll, rangeHours, renderPlace, pageHref, latestRequest } from '../core/page.js';
import { points, wxColor, accumulate, unitFor } from '../charts/series.js';

/** @typedef {import('../charts/panes.js').PaneSpec} PaneSpec */

/** The location from the URL (null if missing or invalid). */
const point = locationFromUrl();

/** The ensemble from the URL, else the last one shown. */
let def =
  ENSEMBLES.find((e) => e.id === new URLSearchParams(location.search).get('ens')) ||
  ENSEMBLES.find((e) => e.id === settings.ensemble) ||
  ENSEMBLES[0];

/** @type {import('../data/api.js').EnsembleData | null} */
let data = null;
/** @type {any[]} */
let charts = [];
const newRequest = latestRequest();

// ---------------------------------------------------------------------------
// Header, controls, loading

function renderHeader() {
  const title = $('ens-title');
  title.replaceChildren(document.createTextNode(`${def.label} `));
  const agency = document.createElement('span');
  agency.className = 'muted detail-agency';
  agency.textContent = `${def.agency} ensemble`;
  title.append(agency);

  $('ens-facts').replaceChildren(badge(`${def.members} members`), badge(`${def.range} forecast`), badge(`${def.res} grid`));
  $('ens-about').textContent = def.about;

  $('ens-control').replaceChildren(
    segmented(
      ENSEMBLES.map((e) => [e.id, e.label]),
      def.id,
      (v) => {
        def = ENSEMBLES.find((e) => e.id === v) || def;
        saveSettings({ ensemble: def.id });
        const q = new URLSearchParams(location.search);
        q.set('ens', def.id);
        history.replaceState(null, '', `?${q}`);
        data = null;
        renderHeader();
        load();
      },
      'Ensemble',
    ),
  );

  if (!point) return;
  renderPlace(point, data);
  /** @type {HTMLAnchorElement} */ ($('compare-link')).href = pageHref('./', point);
  document.title = `${def.label} · ${point.name || fmtCoords(point.lat, point.lon)} · Weather Forecast`;
}

function renderRange() {
  if (!data) $('range-control').replaceChildren();
  else renderRangeAll(data.times.length, 'ensembleRange', renderCharts);
}

async function load() {
  if (!point) return;
  const isLatest = newRequest();
  setStatus(data ? '' : `Loading the ${def.label} ensemble (${def.members} members)…`);
  $('ens-charts').classList.add('loading');
  try {
    const result = await fetchEnsemble(point.lat, point.lon, def.id, settings.units);
    if (!isLatest()) return;
    data = result;
    setStatus('');
    renderHeader();
    renderRange();
    renderCharts();
  } catch (e) {
    if (!isLatest()) return;
    const err = /** @type {Error & { retryable?: boolean }} */ (e);
    setStatus(err.message || 'Something went wrong loading the ensemble.', {
      error: true,
      onRetry: err.retryable !== false ? load : undefined,
    });
  } finally {
    if (isLatest()) $('ens-charts').classList.remove('loading');
  }
}

// ---------------------------------------------------------------------------
// Statistics

/**
 * Min, quartiles, median and max across members for each hour (null where under half the members have data).
 * @param {(number | null)[][]} series One array per member
 */
function spread(series) {
  const len = series[0]?.length || 0;
  /** @type {Record<'min' | 'p25' | 'med' | 'p75' | 'max', (number | null)[]>} */
  const out = { min: [], p25: [], med: [], p75: [], max: [] };
  for (let i = 0; i < len; i++) {
    const vals = /** @type {number[]} */ (series.map((s) => s[i]).filter((v) => v !== null && v !== undefined)).sort((a, b) => a - b);
    if (!vals.length || vals.length < series.length / 2) {
      for (const k of /** @type {const} */ (['min', 'p25', 'med', 'p75', 'max'])) out[k].push(null);
      continue;
    }
    /** @param {number} p */
    const q = (p) => {
      const pos = (vals.length - 1) * p;
      const lo = Math.floor(pos);
      return vals[lo] + (vals[Math.min(lo + 1, vals.length - 1)] - vals[lo]) * (pos - lo);
    };
    out.min.push(vals[0]);
    out.p25.push(q(0.25));
    out.med.push(q(0.5));
    out.p75.push(q(0.75));
    out.max.push(vals[vals.length - 1]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Charts

function destroyCharts() {
  charts.forEach((c) => c.destroy());
  charts = [];
}

function renderCharts() {
  if (!data) return;
  const d = data;
  destroyCharts();
  const container = $('ens-charts');
  container.replaceChildren();

  const n = rangeHours(d.times.length, settings.ensembleRange);
  const xs = d.times.slice(0, n).map(toMs);
  const dot = dotStyle(n / 24);
  const surface = cssVar('--surface');
  const primary = cssVar('--text-primary');
  const imperial = settings.units === 'imperial';
  const col = wxColor;
  /** @param {string} v @returns {(number | null)[][]} */
  const members = (v) => (d.members[v] || []).map((arr) => arr.slice(0, n));
  /** @param {(number | null)[]} vals */
  const pts = (vals) => points(xs, vals);
  /** @param {string} v */
  const U = (v) => unitFor(d.units, v, settings.units);

  /**
   * Datasets in draw order (first = on top): control, median, 25–75% band, min–max band.
   * @param {(number | null)[][]} series One array per member, control first
   * @param {string} color
   * @param {string} unit
   * @param {number} dec
   */
  const ensembleDatasets = (series, color, unit, dec) => {
    const s = spread(series);
    /** @param {number | null} v */
    const f = (v) => num(v, dec);
    const base = { cubicInterpolationMode: 'monotone', spanGaps: false, pointHitRadius: 0, $unit: unit, $decimals: dec };
    /**
     * Two datasets: an invisible lower edge, then the upper edge filled down to it.
     * @param {string} label @param {(number | null)[]} lo @param {(number | null)[]} hi
     * @param {string} alpha Hex alpha of the fill @param {string} swatchAlpha Hex alpha of the legend swatch
     */
    const band = (label, lo, hi, alpha, swatchAlpha) => [
      { ...base, label: `${label} (low)`, data: pts(lo), borderWidth: 0, pointRadius: 0, pointHoverRadius: 0, fill: false, $noLegend: true, $noTooltip: true },
      {
        ...base,
        label,
        data: pts(hi),
        borderWidth: 0,
        pointRadius: 0,
        pointHoverRadius: 0,
        fill: '-1', // fill down to the band's lower edge (the dataset before this one)
        backgroundColor: `${color}${alpha}`,
        $color: color,
        $legendColor: `${color}${swatchAlpha}`,
        $kind: 'area',
        $label: (/** @type {number} */ i) => `${label}: ${f(lo[i])} – ${f(hi[i])} ${unit}`,
      },
    ];
    return [
      {
        ...base,
        label: 'Control',
        data: pts(series[0] || []),
        borderColor: primary,
        backgroundColor: primary,
        borderWidth: 1.75,
        pointRadius: 0,
        $color: primary,
      },
      {
        ...base,
        label: 'Median',
        data: pts(s.med),
        borderColor: color,
        backgroundColor: color,
        borderWidth: 2,
        borderDash: [2, 3],
        pointRadius: dot.r,
        pointBorderWidth: dot.w,
        pointBorderColor: color,
        pointBackgroundColor: surface,
        $color: color,
        $kind: 'dash',
      },
      ...band('25–75%', s.p25, s.p75, '73', 'cc'),
      ...band('Min–max', s.min, s.max, '2e', '59'),
    ];
  };

  /**
   * One SpotWX-style card for a variable (skipped when the ensemble doesn't provide it).
   * @param {string} title
   * @param {(number | null)[][]} series
   * @param {string} color
   * @param {string} unit
   * @param {number} dec
   * @param {Partial<PaneSpec>} [pane]
   */
  const card = (title, series, color, unit, dec, pane = {}) => {
    if (!series.length) return;
    charts.push(
      ...addGroup(container, title, [{ yTitle: `${title} (${unit})`, height: 220, datasets: ensembleDatasets(series, color, unit, dec), ...pane }], xs),
    );
  };

  const tUnit = U('temperature_2m');
  const pUnit = U('precipitation');
  const sUnit = U('snowfall');
  const wUnit = U('wind_speed_10m');
  const gUnit = U('wind_gusts_10m');
  const prUnit = U('pressure_msl');
  const fUnit = U('freezing_level_height');
  const freezeRef = { value: imperial ? 32 : 0, label: imperial ? '32°F' : '0°C' };

  card('Temperature', members('temperature_2m'), col('temp'), tUnit, 1, { ref: freezeRef, height: 260 });
  card('Dew point', members('dew_point_2m'), col('dew'), U('dew_point_2m'), 1, { ref: freezeRef });
  // Running totals: the API spreads each 3-hourly total evenly over its hours, so hourly sums match
  // the native totals (verified).
  card('Total precipitation', members('precipitation').map(accumulate), col('rain'), pUnit, imperial ? 2 : 1, { beginAtZero: true, yTitle: `Precip (${pUnit})` });
  // Snow only where some member has any (an empty chart says nothing).
  const snow = members('snowfall').map(accumulate);
  if (snow.some((s) => s.some((v) => (v ?? 0) > 0))) {
    card('Total snow', snow, col('snow-line'), sUnit, 1, { beginAtZero: true, yTitle: `Snow (${sUnit})` });
  }
  card('Wind speed', members('wind_speed_10m'), col('wind'), wUnit, 0, { beginAtZero: true, yTitle: `Wind (${wUnit})` });
  card('Wind gusts', members('wind_gusts_10m'), col('gust'), gUnit, 0, { beginAtZero: true, yTitle: `Gusts (${gUnit})` });
  card('Cloud cover', members('cloud_cover'), col('cloud-line'), '%', 0, { min: 0, max: 100, height: 160, yTitle: 'Cloud (%)' });
  card('Sea-level pressure', members('pressure_msl'), col('pressure'), prUnit, 1, { yTitle: `Pressure (${prUnit})` });
  card('Freezing level', members('freezing_level_height'), col('freeze'), fUnit, 0, { beginAtZero: true, yTitle: `Height (${fUnit})` });
}

// ---------------------------------------------------------------------------
// Startup

function init() {
  renderUnits(load);
  renderHeader();
  if (!point) {
    setStatus('This link is missing a valid location. Go back to the comparison page and click Ensembles.', { error: true });
    return;
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => renderCharts());
  load();
}

init();
