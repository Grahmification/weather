// @ts-check
// App entry point: wires the map, location sources, presets, settings, and charts.

import { MODELS, MODEL_FILTERS, RANGES, TIER_LABELS, FEATURES } from './config.js';
import { fetchForecast, fetchGridCell, fetchRunInfo } from './api.js';
import { fmtCoords, fmtAge, fmtAgeShort, fmtDateTime, fmtClock } from './format.js';
import { settings, saveSettings } from './settings.js';
import { initMap, setMarker, setGridCells, addGridCellToggle } from './map.js';
import { locationFromUrl, writeUrl, getBrowserLocation, initSearch } from './location.js';
import {
  listPresets,
  getDefaultPreset,
  addPreset,
  renamePreset,
  removePreset,
  toggleDefault,
  exportPresets,
  importPresets,
  onPresetsChange,
} from './presets.js';
import { renderCharts, segmented, lineKey, highlightModel, modelColor } from './charts.js';
import { cellPolygon } from './grid.js';

/** @typedef {import('./settings.js').Location} Location */
/** @typedef {import('./api.js').Forecast} Forecast */

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

const el = {
  prompt: $('prompt'),
  content: $('forecast-content'),
  locName: $('loc-name'),
  locMeta: $('loc-meta'),
  savePreset: /** @type {HTMLButtonElement} */ ($('save-preset')),
  status: $('status'),
  rangeControl: $('range-control'),
  modelList: $('model-list'),
  sidebar: $('sidebar'),
  sidebarToggle: /** @type {HTMLButtonElement} */ ($('sidebar-toggle')),
  sidebarKeys: $('sidebar-keys'),
  charts: $('charts'),
  search: /** @type {HTMLInputElement} */ ($('search')),
  searchResults: /** @type {HTMLUListElement} */ ($('search-results')),
  geolocate: /** @type {HTMLButtonElement} */ ($('geolocate')),
  unitsControl: $('units-control'),
  presetsMenu: /** @type {HTMLDetailsElement} */ ($('presets-menu')),
  presetsList: $('presets-list'),
  exportPresets: $('export-presets'),
  importPresets: $('import-presets'),
  importFile: /** @type {HTMLInputElement} */ ($('import-file')),
  mapsLink: /** @type {HTMLAnchorElement} */ ($('maps-link')),
  ensLink: /** @type {HTMLAnchorElement} */ ($('ens-link')),
};

/** @type {Location | null} */
let current = null;
/** @type {Forecast | null} */
let forecast = null;
let requestId = 0;

// ---------------------------------------------------------------------------
// Location selection and loading

/**
 * @param {Location} loc
 * @param {{ pan?: boolean }} [opts]
 */
function selectLocation(loc, opts = {}) {
  current = { lat: loc.lat, lon: loc.lon, name: loc.name || '' };
  setMarker(current.lat, current.lon, opts.pan !== false);
  setGridCells([]); // the old point's cells; redrawn once the new forecast is in
  writeUrl(current, !!current.name);
  el.mapsLink.search = location.search; // open the map page at this location
  el.ensLink.search = location.search; // and the ensemble page
  saveSettings({ lastLocation: current });
  el.prompt.hidden = true;
  el.content.hidden = false;
  renderHeader();
  load();
}

async function load() {
  if (!current) return;
  const id = ++requestId;
  el.content.classList.add('loading');
  setStatus(forecast ? '' : 'Loading forecast…');
  try {
    const fc = await fetchForecast(current.lat, current.lon, settings.units);
    if (id !== requestId) return;
    forecast = fc;
    setStatus('');
    render();
  } catch (e) {
    if (id !== requestId) return;
    // Don't leave a different location's forecast on screen under this location's name.
    if (forecast && !sameLocation(forecast, current)) clearForecast();
    setStatus(/** @type {Error} */ (e).message || 'Something went wrong loading the forecast.', true);
  } finally {
    if (id === requestId) el.content.classList.remove('loading');
  }
}

/**
 * Whether a forecast was fetched for this location (API snaps to a grid point, so
 * compare the requested coordinates we stored alongside it).
 * @param {Forecast} fc
 * @param {Location} loc
 */
function sameLocation(fc, loc) {
  return fc.requestedLat === loc.lat && fc.requestedLon === loc.lon;
}

function clearForecast() {
  forecast = null;
  el.charts.replaceChildren();
  el.modelList.replaceChildren();
  el.rangeControl.replaceChildren();
  el.sidebarKeys.replaceChildren();
  renderHeader();
}

/**
 * @param {string} msg
 * @param {boolean} [isError]
 */
function setStatus(msg, isError = false) {
  el.status.replaceChildren();
  el.status.hidden = !msg;
  el.status.classList.toggle('error', isError);
  if (!msg) return;
  el.status.append(document.createTextNode(msg));
  if (isError) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Retry';
    retry.addEventListener('click', load);
    el.status.append(' ', retry);
  }
}

// ---------------------------------------------------------------------------
// Rendering

function renderHeader() {
  if (!current) return;
  el.locName.textContent = current.name || fmtCoords(current.lat, current.lon);
  const parts = [fmtCoords(current.lat, current.lon)];
  if (forecast) {
    parts.push(`grid elevation ${Math.round(forecast.elevation)} m`);
    parts.push(`times in ${forecast.tzAbbr}`);
  }
  el.locMeta.textContent = parts.join(' · ');
  const saved = findPresetAt(current.lat, current.lon);
  el.savePreset.disabled = !!saved;
  el.savePreset.textContent = saved ? 'Saved' : 'Save location';
}

function render() {
  if (!forecast) return;
  renderHeader();
  renderControls();
  renderForecastBody();
}

function renderForecastBody() {
  if (!forecast) return;
  const fc = forecast;
  if (!Object.keys(fc.models).length) {
    el.charts.replaceChildren();
    setStatus('No model data is available for this location.', true);
    return;
  }
  updateGridCells();
  renderCharts(el.charts, fc, {
    rangeDays: settings.rangeDays,
    hidden: new Set(settings.hiddenModels),
    precipMode: settings.precipMode,
    units: settings.units,
    onPrecipMode: (mode) => {
      saveSettings({ precipMode: mode });
      renderForecastBody();
    },
  });
}

let cellRequest = 0;

/**
 * Outline the grid cell of every ticked model with data here (when the map toggle is on).
 * Each model's cell centre needs its own small request; they're cached per point.
 * @param {boolean} [fit] Zoom the map to the cells
 */
async function updateGridCells(fit = false) {
  const id = ++cellRequest;
  if (!settings.gridCells || !forecast || !current) {
    setGridCells([]);
    return;
  }
  const { lat, lon } = current;
  const hidden = new Set(settings.hiddenModels);
  const models = MODELS.filter((m) => forecast?.models[m.id] && !hidden.has(m.id));
  const centres = await Promise.all(models.map((m) => fetchGridCell(m.id, lat, lon)));
  if (id !== cellRequest) return; // superseded by a newer location or toggle
  /** @type {import('./map.js').CellShape[]} */
  const cells = [];
  models.forEach((m, i) => {
    const c = centres[i];
    if (c) cells.push({ polygon: cellPolygon(m.grid, c[0], c[1]), color: modelColor(m), label: `${m.label} grid cell (${m.res})` });
  });
  setGridCells(cells, fit);
}

function renderControls() {
  if (!forecast) return;
  const fc = forecast;

  el.rangeControl.replaceChildren(
    segmented(
      RANGES.map((d) => [String(d), `${d} days`]),
      String(settings.rangeDays),
      (v) => {
        saveSettings({ rangeDays: Number(v) });
        renderControls();
        renderForecastBody();
      },
      'Forecast range',
    ),
  );

  // Model list, grouped by tier (High-res / Regional / Global). Models without data at this
  // point stay listed (greyed) so the list is always the same and easy to learn.
  el.modelList.replaceChildren(modelFilters(fc));
  el.sidebarKeys.replaceChildren();
  const hidden = new Set(settings.hiddenModels);
  for (const tier of /** @type {const} */ (['high', 'regional', 'global'])) {
    const group = document.createElement('div');
    group.className = 'model-group';
    const label = document.createElement('div');
    label.className = 'model-group-label';
    label.textContent = TIER_LABELS[tier];
    group.append(label);

    for (const m of MODELS.filter((x) => x.tier === tier)) {
      const data = fc.models[m.id];
      const shown = !!data && !hidden.has(m.id);
      const row = document.createElement('div');
      row.className = 'model-row';
      row.classList.toggle('unavailable', !data);

      // Checkbox: show/hide the model on the charts.
      const check = document.createElement('button');
      check.type = 'button';
      check.className = 'model-check';
      check.disabled = !data;
      check.setAttribute('aria-pressed', String(shown));
      check.setAttribute('aria-label', `Show ${m.label} on the charts`);

      // Rest of the row: opens the single-model detail page in a new tab.
      const link = document.createElement(data ? 'a' : 'span');
      link.className = 'model-link';
      if (data && current && link instanceof HTMLAnchorElement) {
        const q = new URLSearchParams({ model: m.id, lat: current.lat.toFixed(4), lon: current.lon.toFixed(4) });
        if (current.name) q.set('name', current.name);
        link.href = `model.html?${q}`;
        link.target = '_blank';
        link.rel = 'noopener';
      }
      const name = document.createElement('span');
      name.className = 'model-name';
      name.textContent = m.label;
      const badge = document.createElement('span');
      badge.className = 'model-badge';
      badge.textContent = data ? `${m.range}/${m.res}` : 'no data here';
      if (data) {
        badge.dataset.model = m.id;
        badge.append(runIndicator());
      }
      link.append(lineKey(m), name, badge);

      const features = data ? FEATURES.filter((f) => data[f.variable]) : [];
      for (const f of features) {
        const icon = document.createElement('span');
        icon.className = `feat feat-${f.variable}`;
        icon.textContent = f.icon;
        icon.setAttribute('aria-hidden', 'true');
        link.append(icon);
      }
      link.title = [
        `${m.label} (${m.agency}): ${m.range} forecast, ${m.res} grid.`,
        m.about,
        ...features.map((f) => `${f.icon} Provides ${f.name}.`),
        data ? 'Click for a detailed view of this model (opens a new tab).' : 'No data at this location.',
      ]
        .filter(Boolean)
        .join('\n');
      row.append(check, link);

      if (data) {
        // Hover or focus a model to highlight it in every chart.
        row.addEventListener('mouseenter', () => highlightModel(m.id));
        row.addEventListener('mouseleave', () => highlightModel(null));
        for (const el_ of [check, link]) {
          el_.addEventListener('focus', () => highlightModel(m.id));
          el_.addEventListener('blur', () => highlightModel(null));
        }
        check.addEventListener('click', () => {
          highlightModel(null); // toggling hides/shows the model; don't leave others faded
          const h = new Set(settings.hiddenModels);
          if (h.has(m.id)) h.delete(m.id);
          else h.add(m.id);
          saveSettings({ hiddenModels: [...h] });
          renderControls();
          renderForecastBody();
        });
      }
      group.append(row);
      if (shown) el.sidebarKeys.append(lineKey(m));
    }
    el.modelList.append(group);
  }
  paintRuns();
}

// ---------------------------------------------------------------------------
// Model run age (sidebar badges)

/** @type {Map<string, import('./api.js').RunInfo>} Latest run per model ID */
const runs = new Map();
const RING_R = 4;

/** Fetch every model's latest run (cached 10 min in api.js), then repaint the badges. */
function refreshRuns() {
  for (const m of MODELS) {
    fetchRunInfo(m.meta).then((r) => {
      if (!r) return;
      runs.set(m.id, r);
      paintRuns();
    });
  }
}

/**
 * Run state from the latest run's times.
 * fill: how far we are from this run's publication to the next one's (0–1).
 * Overdue: the next run is over an hour late. Stale: the detail page's "may be out of date" rule.
 * @param {import('./api.js').RunInfo} r
 */
function runState(r) {
  const now = Date.now() / 1000;
  const sincePublished = now - r.available;
  const stale = now - r.init > 2 * r.interval + 6 * 3600;
  const overdue = !stale && sincePublished > r.interval + 3600;
  return { now, fill: Math.min(1, Math.max(0, sincePublished / r.interval)), overdue, stale };
}

/** Placeholder ring + age inside a badge; paintRuns() fills them in once the run is known. */
function runIndicator() {
  const wrap = document.createElement('span');
  wrap.className = 'run-age';
  wrap.hidden = true;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('class', 'run-ring');
  svg.setAttribute('aria-hidden', 'true');
  for (const cls of ['run-ring-track', 'run-ring-fill']) {
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', '6');
    c.setAttribute('cy', '6');
    c.setAttribute('r', String(RING_R));
    c.setAttribute('class', cls);
    c.setAttribute('pathLength', '100');
    svg.append(c);
  }
  const text = document.createElement('span');
  wrap.append(svg, text);
  return wrap;
}

/** Update every badge's ring and age from `runs` (also keeps "x h" current on an open page). */
function paintRuns() {
  for (const badge of el.modelList.querySelectorAll('.model-badge[data-model]')) {
    const id = /** @type {HTMLElement} */ (badge).dataset.model || '';
    const r = runs.get(id);
    const wrap = /** @type {HTMLElement | null} */ (badge.querySelector('.run-age'));
    if (!r || !wrap) continue;
    const s = runState(r);
    wrap.hidden = false;
    wrap.classList.toggle('overdue', s.overdue);
    wrap.classList.toggle('stale', s.stale);
    const fill = /** @type {SVGElement} */ (wrap.querySelector('.run-ring-fill'));
    fill.setAttribute('stroke-dasharray', `${(s.fill * 100).toFixed(1)} 100`);
    /** @type {HTMLElement} */ (wrap.lastElementChild).textContent = fmtAgeShort(s.now - r.init);
    const m = MODELS.find((x) => x.id === id);
    if (m) wrap.title = runText(m);
  }
}

/**
 * Hover text for a model's run, in the location's time zone like the charts.
 * @param {import('./config.js').ModelDef} m
 */
function runText(m) {
  const r = runs.get(m.id);
  if (!r) return '';
  const s = runState(r);
  const off = forecast ? forecast.utcOffset : 0;
  const tz = forecast ? forecast.tzAbbr : 'UTC';
  /** @param {number} t */
  const local = (t) => (t + off) * 1000;
  const utcHour = String(new Date(r.init * 1000).getUTCHours()).padStart(2, '0');
  const next = r.available + r.interval - s.now;
  return [
    `Model run: ${fmtDateTime(local(r.init))} ${tz} (${utcHour} UTC), ${fmtAge(s.now - r.init)} ago.`,
    `Published ${fmtClock(local(r.available))} ${tz} (${fmtAge(s.now - r.available)} ago). New runs every ${Math.round(r.interval / 3600)} h.`,
    s.stale
      ? 'May be out of date: no newer run for a long time.'
      : next >= 0
        ? `Next run expected in about ${fmtAge(next)}.`
        : `Next run is ${fmtAge(-next)} later than usual.`,
  ].join('\n');
}

/**
 * Quick-filter chips (All / agency / tier). A chip ticks exactly its models and unticks the rest.
 * It shows as pressed only while the ticked models (among those with data here) match it, so a
 * manual tick turns the selection back into "custom" with no chip pressed.
 * @param {Forecast} fc
 */
function modelFilters(fc) {
  const wrap = document.createElement('div');
  wrap.className = 'model-filters';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', 'Quick model filters');
  const hidden = new Set(settings.hiddenModels);
  const available = MODELS.filter((m) => fc.models[m.id]);
  for (const row of MODEL_FILTERS) {
    const line = document.createElement('div');
    line.className = 'model-filter-row';
    for (const f of row) {
      const here = available.filter(f.match);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'model-filter';
      b.textContent = f.label;
      b.title = here.length ? f.title : `${f.title} (none have data here)`;
      b.disabled = !here.length;
      b.setAttribute('aria-pressed', String(!!here.length && available.every((m) => f.match(m) === !hidden.has(m.id))));
      b.addEventListener('click', () => {
        saveSettings({ hiddenModels: MODELS.filter((m) => !f.match(m)).map((m) => m.id) });
        renderControls();
        renderForecastBody();
      });
      line.append(b);
    }
    wrap.append(line);
  }
  return wrap;
}

// ---------------------------------------------------------------------------
// Units

function renderUnits() {
  el.unitsControl.replaceChildren(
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

// ---------------------------------------------------------------------------
// Presets

/**
 * @param {number} lat
 * @param {number} lon
 */
function findPresetAt(lat, lon) {
  return listPresets().find((p) => Math.abs(p.lat - lat) < 1e-4 && Math.abs(p.lon - lon) < 1e-4) || null;
}

function renderPresets() {
  const presets = listPresets();
  const def = getDefaultPreset();
  el.presetsList.replaceChildren();
  if (!presets.length) {
    const li = document.createElement('li');
    li.className = 'muted presets-empty';
    li.textContent = 'No saved locations yet. Pick a location and use "Save location".';
    el.presetsList.append(li);
  }
  for (const p of presets) {
    const li = document.createElement('li');
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'preset-name';
    go.textContent = p.name;
    go.title = fmtCoords(p.lat, p.lon);
    go.addEventListener('click', () => {
      el.presetsMenu.open = false;
      selectLocation({ lat: p.lat, lon: p.lon, name: p.name });
    });

    const star = iconButton(def && def.id === p.id ? '★' : '☆', 'Set as default location');
    star.setAttribute('aria-pressed', String(!!def && def.id === p.id));
    star.classList.add('star');
    star.addEventListener('click', () => toggleDefault(p.id));

    const rename = iconButton('✎', 'Rename');
    rename.addEventListener('click', () => {
      const name = prompt('Rename location', p.name);
      if (name && name.trim()) renamePreset(p.id, name);
    });

    const del = iconButton('✕', 'Delete');
    del.addEventListener('click', () => {
      if (confirm(`Delete "${p.name}"?`)) removePreset(p.id);
    });

    li.append(go, star, rename, del);
    el.presetsList.append(li);
  }
}

/**
 * @param {string} symbol
 * @param {string} label
 */
function iconButton(symbol, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'icon-btn';
  b.textContent = symbol;
  b.title = label;
  b.setAttribute('aria-label', label);
  return b;
}

// ---------------------------------------------------------------------------
// Startup

function init() {
  initMap('map', (lat, lon) => selectLocation({ lat, lon, name: '' }, { pan: false }));
  addGridCellToggle(settings.gridCells, (on) => {
    saveSettings({ gridCells: on });
    updateGridCells(true);
  });

  initSearch(el.search, el.searchResults, (loc) => selectLocation(loc));

  el.geolocate.addEventListener('click', async () => {
    el.geolocate.disabled = true;
    try {
      const pos = await getBrowserLocation();
      selectLocation({ lat: pos.lat, lon: pos.lon, name: '' });
    } catch (e) {
      alert(/** @type {Error} */ (e).message);
    } finally {
      el.geolocate.disabled = false;
    }
  });

  el.savePreset.addEventListener('click', () => {
    if (!current) return;
    const suggested = current.name || fmtCoords(current.lat, current.lon);
    const name = prompt('Name for this location', suggested);
    if (!name || !name.trim()) return;
    addPreset(name, current.lat, current.lon);
    current.name = name.trim();
    writeUrl(current, true);
    saveSettings({ lastLocation: current });
    renderHeader();
  });

  el.exportPresets.addEventListener('click', () => exportPresets());
  el.importPresets.addEventListener('click', () => el.importFile.click());
  el.importFile.addEventListener('change', async () => {
    const file = el.importFile.files && el.importFile.files[0];
    el.importFile.value = '';
    if (!file) return;
    try {
      const { added, skipped } = importPresets(await file.text());
      alert(`Imported ${added} location${added === 1 ? '' : 's'}${skipped ? `, skipped ${skipped} (duplicates or invalid)` : ''}.`);
    } catch (e) {
      alert(/** @type {Error} */ (e).message);
    }
  });

  // Phone layout: the sidebar is a bottom bar that opens into a drawer.
  /** @param {boolean} open */
  const setDrawer = (open) => {
    el.sidebar.classList.toggle('open', open);
    el.sidebarToggle.setAttribute('aria-expanded', String(open));
  };
  el.sidebarToggle.addEventListener('click', () => setDrawer(!el.sidebar.classList.contains('open')));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setDrawer(false);
  });
  document.addEventListener('click', (e) => {
    // composedPath() still includes elements re-rendered during the click (e.g. a toggled model row).
    if (el.sidebar.classList.contains('open') && !e.composedPath().includes(el.sidebar)) {
      setDrawer(false);
    }
  });

  // Close the presets menu when clicking elsewhere.
  document.addEventListener('click', (e) => {
    if (el.presetsMenu.open && !e.composedPath().includes(el.presetsMenu)) {
      el.presetsMenu.open = false;
    }
  });

  onPresetsChange(() => {
    renderPresets();
    renderHeader();
  });
  renderPresets();
  renderUnits();

  // Re-render charts with the new palette when the OS theme changes.
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => render());

  // Model run ages: fetch now, then refresh each minute (requests are cached for 10 minutes).
  refreshRuns();
  setInterval(() => {
    refreshRuns();
    paintRuns();
  }, 60 * 1000);

  const start = locationFromUrl() || getDefaultPreset() || settings.lastLocation;
  if (start) selectLocation({ lat: start.lat, lon: start.lon, name: start.name || '' });
}

init();
