// @ts-check
// Weather map page: GeoMet radar and HRDPS layers on one timeline (radar for the past 3 h,
// then HRDPS forecast hours). Clicking the map offers "Compare models here".

import { DEFAULT_VIEW, LOCATION_ZOOM } from './config.js';
import { fmtCoords } from './format.js';
import { settings, saveSettings } from './settings.js';
import { locationFromUrl, initSearch } from './location.js';
import { $, pageHref, initInfoTip } from './page.js';
import { addRecenterButton, compactAttribution } from './map.js';
import {
  FILL_LAYERS,
  WIND_LAYER,
  TimedOverlay,
  fetchLayerTimes,
  wmsLayer,
} from './geomet.js';
import { scanVisible } from './tilescan.js';

const L = /** @type {any} */ (window).L;

/** @typedef {import('./geomet.js').OverlayDef} OverlayDef */
/** @typedef {import('./geomet.js').LayerTimes} LayerTimes */

const HOUR = 3600 * 1000;
const RADAR_TIMES = 'RADAR_1KM_RRAI';
const REFRESH_MS = 5 * 60 * 1000;
const FRAME_MS = { radar: 450, hourly: 800 };
const END_PAUSE_MS = 1500;

const el = {
  compare: /** @type {HTMLAnchorElement} */ ($('compare-link')),
  panel: $('map-panel'),
  panelToggle: /** @type {HTMLButtonElement} */ ($('map-panel-toggle')),
  fillList: $('fill-list'),
  overlayList: $('overlay-list'),
  opacity: /** @type {HTMLInputElement} */ ($('opacity')),
  note: $('layer-note'),
  legend: $('map-legend'),
  timebar: $('timebar'),
  slider: /** @type {HTMLInputElement} */ ($('time-slider')),
  track: $('time-track'),
  zones: $('time-zones'),
  ticks: $('time-ticks'),
  nowLine: $('now-line'),
  play: /** @type {HTMLButtonElement} */ ($('play')),
  back: /** @type {HTMLButtonElement} */ ($('step-back')),
  fwd: /** @type {HTMLButtonElement} */ ($('step-fwd')),
  now: /** @type {HTMLButtonElement} */ ($('now')),
  timeMain: $('time-main'),
  timeSub: $('time-sub'),
  mapStatus: $('map-status'),
};

// ---------------------------------------------------------------------------
// State

/** The forecast point we came from (marker + "Compare models" link). */
const point = locationFromUrl() || settings.lastLocation;

/** Times per GeoMet layer name. */
/** @type {Map<string, LayerTimes & { set: Set<number> }>} */
const layerTimes = new Map();
/** @type {Map<string, string>} layer name -> error message */
const layerErrors = new Map();

/** Timeline steps (UTC ms). */
/** @type {number[]} */
let steps = [];
let idx = 0;
let playing = false;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let playTimer;

/** @type {OverlayDef | null} */
let fillDef = FILL_LAYERS.find((d) => d.key === settings.mapLayer) || (settings.mapLayer === 'none' ? null : FILL_LAYERS[0]);

// ---------------------------------------------------------------------------
// Map

const map = L.map('wxmap', { worldCopyJump: true, zoomSnap: 0.5 });
/** Start view, and where the recenter button goes back to. */
const homeView = () =>
  point
    ? { center: /** @type {[number, number]} */ ([point.lat, point.lon]), zoom: 7 }
    : { center: DEFAULT_VIEW.center, zoom: DEFAULT_VIEW.zoom + 1 };
map.setView(homeView().center, homeView().zoom);
addRecenterButton(map, homeView);
compactAttribution(map);

L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 18,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

// Overlays get their own pane: the dark-mode filter on the base tile pane must not recolour them.
map.createPane('wx');
map.getPane('wx').style.zIndex = '350';

const dark = matchMedia('(prefers-color-scheme: dark)').matches;
/** Radar coverage mask (latest time; it barely changes), or null. */
/** @type {any} */
let coverage = null;

/** @type {TimedOverlay | null} */
let fill = null;
/** @type {TimedOverlay | null} */
let wind = null;

/** Legend message instead of the colour bar when nothing is drawn in view, or null. */
/** @type {'empty' | 'no-coverage' | null} */
let emptyState = null;

if (point) L.marker([point.lat, point.lon], { keyboard: false, title: point.name || 'Forecast point' }).addTo(map);

// Small pans/zooms may not load new tiles, so re-check what's in view after any move.
map.on('moveend', scheduleEmptyCheck);

const popup = L.popup({ maxWidth: 240 });
map.on('click', (/** @type {any} */ e) => {
  const { lat, lng } = e.latlng.wrap();
  openComparePopup(lat, lng, '');
});

/**
 * @param {number} lat
 * @param {number} lon
 * @param {string} name
 */
function openComparePopup(lat, lon, name) {
  const box = document.createElement('div');
  box.className = 'compare-popup';
  const title = document.createElement('div');
  title.className = 'muted small-text';
  title.textContent = name ? `${name} · ${fmtCoords(lat, lon)}` : fmtCoords(lat, lon);
  const link = document.createElement('a');
  link.className = 'btn small';
  link.href = pageHref('./', { lat, lon, name });
  link.textContent = 'Compare models here →';
  box.append(title, link);
  popup.setLatLng([lat, lon]).setContent(box).openOn(map);
}

if (point) el.compare.href = pageHref('./', point);

initSearch(
  /** @type {HTMLInputElement} */ ($('search')),
  /** @type {HTMLUListElement} */ ($('search-results')),
  (loc) => {
    map.setView([loc.lat, loc.lon], Math.max(map.getZoom(), LOCATION_ZOOM - 2));
    openComparePopup(loc.lat, loc.lon, loc.name);
  },
);

// ---------------------------------------------------------------------------
// Times

async function loadTimes() {
  const names = [...new Set([...FILL_LAYERS, WIND_LAYER].map((d) => d.timesFrom))];
  const results = await Promise.allSettled(names.map((n) => fetchLayerTimes(n)));
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      layerTimes.set(names[i], { ...r.value, set: new Set(r.value.times) });
      layerErrors.delete(names[i]);
    } else if (!layerTimes.has(names[i])) {
      layerErrors.set(names[i], /** @type {Error} */ (r.reason).message || 'Could not reach GeoMet.');
    }
  });
  if (results.every((r) => r.status === 'rejected') && !layerTimes.size) {
    throw new Error('Could not load map times from GeoMet. Check your internet connection.');
  }
}

/** Radar frames, then model hours after the last radar frame. */
function buildSteps() {
  const radar = layerTimes.get(RADAR_TIMES)?.times || [];
  const hourly = new Set();
  for (const d of [...FILL_LAYERS, WIND_LAYER]) {
    if (d.hourly) layerTimes.get(d.timesFrom)?.times.forEach((t) => hourly.add(t));
  }
  const radarEnd = radar.length ? radar[radar.length - 1] : Math.floor(Date.now() / HOUR) * HOUR - 1;
  const future = [...hourly].filter((t) => t > radarEnd);
  return [...radar, ...future].sort((a, b) => a - b);
}

/**
 * The time a layer should show for timeline step t, or null if it has no data then.
 * Model layers snap to the nearest hour (within 30 min) during the 6-minute radar period.
 * @param {OverlayDef} def
 * @param {number} t
 */
function validTime(def, t) {
  const lt = layerTimes.get(def.timesFrom);
  if (!lt) return null;
  if (lt.set.has(t)) return t;
  if (def.hourly) {
    const h = Math.round(t / HOUR) * HOUR;
    if (Math.abs(h - t) <= HOUR / 2 && lt.set.has(h)) return h;
  }
  return null;
}

function latestRadarIndex() {
  const radar = layerTimes.get(RADAR_TIMES)?.times || [];
  if (radar.length) return steps.indexOf(radar[radar.length - 1]);
  const now = Date.now();
  const i = steps.findIndex((t) => t >= now);
  return i === -1 ? steps.length - 1 : Math.max(0, i - 1);
}

/** Last step the user can move to: radar stops at its last frame, model layers use the whole timeline. */
function lastAllowedIndex() {
  const radar = layerTimes.get(RADAR_TIMES)?.times || [];
  if (fillDef && !fillDef.hourly && radar.length) return steps.indexOf(radar[radar.length - 1]);
  return steps.length - 1;
}

async function refresh() {
  const t = steps[idx];
  const wasLatest = idx === latestRadarIndex();
  try {
    await loadTimes();
  } catch {
    return; // keep the current timeline; try again next time
  }
  syncRefTimes();
  steps = buildSteps();
  if (wasLatest && !playing) idx = latestRadarIndex();
  else idx = Math.min(nearestIndex(t), lastAllowedIndex());
  renderAll();
}

/** @param {number} t */
function nearestIndex(t) {
  let best = 0;
  steps.forEach((s, i) => {
    if (Math.abs(s - t) < Math.abs(steps[best] - t)) best = i;
  });
  return best;
}

function syncRefTimes() {
  for (const o of [fill, wind]) {
    if (o) o.setRefTime(layerTimes.get(o.def.timesFrom)?.refTime ?? null);
  }
}

// ---------------------------------------------------------------------------
// Layers

function setFill(/** @type {OverlayDef | null} */ def) {
  fill?.destroy();
  fill = def ? new TimedOverlay(map, def, 'wx', settings.mapOpacity, onTilesChanged) : null;
  fillDef = def;
  if (coverage) map.removeLayer(coverage);
  coverage = def?.coverage
    ? wmsLayer(
        { name: def.coverage, style: dark ? 'Radar-Coverage_Inv-DarkGray' : 'Radar-Coverage_Inv-LightGray' },
        { pane: 'wx', zIndex: 4, opacity: 0.55 },
      )
    : null;
  coverage?.on('load', scheduleEmptyCheck);
  setEmptyState(null);
  saveSettings({ mapLayer: def ? def.key : 'none' });
  syncRefTimes();
}

function setWind(/** @type {boolean} */ on) {
  wind?.destroy();
  wind = on ? new TimedOverlay(map, WIND_LAYER, 'wx', 1, onTilesChanged) : null;
  saveSettings({ mapWind: on });
  syncRefTimes();
}

/** Show every active layer at the current step; resolves once their tiles have loaded. */
function applyTime() {
  const t = steps[idx];
  /** @type {Promise<void>[]} */
  const loads = [];
  for (const o of [fill, wind]) {
    if (!o) continue;
    const vt = t === undefined ? null : validTime(o.def, t);
    if (vt === null) o.hide();
    else loads.push(o.show(vt));
  }
  if (coverage && fill) {
    // Only grey out no-radar areas while radar is actually showing.
    if (t !== undefined && validTime(fill.def, t) !== null) coverage.addTo(map);
    else map.removeLayer(coverage);
  }
  onTilesChanged();
  return Promise.all(loads);
}

/** The visible tiles changed (new time, layer, or a load started/finished). */
function onTilesChanged() {
  renderMapStatus();
  scheduleEmptyCheck();
}

const LOADING_DELAY_MS = 300; // quick loads (e.g. preloaded frames during playback) don't show it
const LOADING_MIN_MS = 600; // once shown, stay up this long so it doesn't blink
/** @type {ReturnType<typeof setTimeout> | undefined} */
let loadingTimer;
let loadingShownAt = 0;

/** "Loading map data…" while the visible tiles are still arriving, or a note if some failed. */
function renderMapStatus() {
  const states = [fill, wind].filter((o) => o !== null).map((o) => o.status());
  const loading = states.some((s) => s.loading);
  const failed = states.some((s) => s.failed);
  const showingLoading = !el.mapStatus.hidden && el.mapStatus.dataset.state === 'loading';
  if (loading) {
    if (showingLoading) {
      clearTimeout(loadingTimer); // cancel a pending min-time hide
      loadingTimer = undefined;
    } else if (loadingTimer === undefined) {
      loadingTimer = setTimeout(() => {
        loadingTimer = undefined;
        loadingShownAt = Date.now();
        showMapStatus('loading', 'Loading map data…');
      }, LOADING_DELAY_MS);
    }
    return;
  }
  clearTimeout(loadingTimer);
  loadingTimer = undefined;
  const remaining = showingLoading ? loadingShownAt + LOADING_MIN_MS - Date.now() : 0;
  if (remaining > 0) {
    loadingTimer = setTimeout(renderMapStatus, remaining);
    return;
  }
  if (failed) showMapStatus('error', "Some map tiles didn't load");
  else el.mapStatus.hidden = true;
}

const EMPTY_CHECK_DELAY_MS = 300; // let Leaflet prune old-zoom tiles, and batch quick changes
/** @type {ReturnType<typeof setTimeout> | undefined} */
let emptyTimer;

function scheduleEmptyCheck() {
  clearTimeout(emptyTimer);
  emptyTimer = setTimeout(checkEmpty, EMPTY_CHECK_DELAY_MS);
}

/**
 * Precipitation layers: is anything drawn in view? Checked once the visible tiles have loaded;
 * until then the legend keeps its last state. For radar, blank areas only mean "none" where the
 * radar can see, so a view entirely outside coverage says so instead.
 */
function checkEmpty() {
  if (!fill || !fill.def.emptyText) return setEmptyState(null);
  const status = fill.status();
  const coverageOn = coverage && map.hasLayer(coverage);
  if (status.loading || (coverageOn && coverage.isLoading())) return; // re-run when loaded
  const layers = fill.visibleLayers();
  if (status.failed || !layers) return setEmptyState(null);
  const data = scanVisible(layers, map.getContainer());
  if (!data || data.drawn) return setEmptyState(null);
  if (coverageOn) {
    const mask = scanVisible([coverage], map.getContainer());
    if (!mask) return setEmptyState(null);
    if (!mask.clear) return setEmptyState('no-coverage'); // greyed out everywhere in view
  }
  setEmptyState('empty');
}

function setEmptyState(/** @type {'empty' | 'no-coverage' | null} */ state) {
  emptyState = state;
  const msg = el.legend.querySelector('.legend-empty');
  el.legend.classList.toggle('is-empty', state !== null);
  if (msg) msg.textContent = state === 'no-coverage' ? 'Outside radar coverage' : state ? fillDef?.emptyText ?? '' : '';
}

function showMapStatus(/** @type {'loading' | 'error'} */ state, /** @type {string} */ text) {
  el.mapStatus.dataset.state = state;
  el.mapStatus.textContent = text;
  el.mapStatus.hidden = false;
}

// ---------------------------------------------------------------------------
// Rendering

const fmtTime = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  hour12: true,
  minute: '2-digit',
  timeZoneName: 'short',
});

/** "in 3 h", "24 min ago", "now" */
function relative(/** @type {number} */ t) {
  const mins = Math.round((t - Date.now()) / 60000);
  if (Math.abs(mins) < 3) return 'now';
  const abs = Math.abs(mins);
  const text = abs < 90 ? `${abs} min` : `${Math.round(abs / 60)} h`;
  return mins > 0 ? `in ${text}` : `${text} ago`;
}

/** "00Z run" from an ISO reference time. */
function runLabel(/** @type {string | null | undefined} */ ref) {
  return ref ? `HRDPS ${ref.slice(11, 13)}Z run` : 'HRDPS';
}

function renderAll() {
  renderLayerList();
  renderTimebar();
  renderNoteAndLegend();
  applyTime();
}

function renderTimebar() {
  const t = steps[idx];
  el.slider.max = String(Math.max(0, steps.length - 1));
  el.slider.value = String(idx);
  el.slider.disabled = steps.length < 2;
  renderScale();
  el.back.disabled = idx <= 0;
  el.fwd.disabled = idx >= lastAllowedIndex();

  if (t === undefined) {
    el.timeMain.textContent = 'No map times available';
    el.timeSub.textContent = '';
    return;
  }
  const isRadarTime = !!layerTimes.get(RADAR_TIMES)?.set.has(t);
  el.timeMain.textContent = fmtTime.format(t);
  const primary = fillDef || (wind ? WIND_LAYER : null);
  let source;
  if (primary && !primary.hourly) source = 'Radar';
  else if (primary) {
    const vt = validTime(primary, t);
    source = runLabel(layerTimes.get(primary.timesFrom)?.refTime);
    if (vt !== null && vt !== t) source += ` · valid ${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: true }).format(vt)}`;
  } else source = isRadarTime ? 'Radar period' : 'Forecast';
  el.timeSub.textContent = `${source} · ${relative(t)}`;
}

// ---------------------------------------------------------------------------
// Timeline axis: hour ticks, labels, midnight/day marks, Radar/Forecast zones, a Now line.
// The slider is index-based, which makes it two linear time zones: 6-minute radar frames
// (wide, easy to scrub), then forecast hours.

/** Slider thumb width in px; must match .time-slider thumb CSS so ticks line up. */
const THUMB = 16;

/** Fractional slider index for time t (interpolated between steps, clamped). */
function indexAt(/** @type {number} */ t) {
  if (!steps.length || t <= steps[0]) return 0;
  const last = steps.length - 1;
  if (t >= steps[last]) return last;
  let i = 0;
  while (steps[i + 1] < t) i++;
  return i + (t - steps[i]) / (steps[i + 1] - steps[i]);
}

/** Pixel x within the track for time t. */
function xAt(/** @type {number} */ t, /** @type {number} */ width) {
  const max = Math.max(1, steps.length - 1);
  return THUMB / 2 + (indexAt(t) / max) * (width - THUMB);
}

const fmtHourShort = new Intl.DateTimeFormat(undefined, { hour: 'numeric', hour12: true });
const fmtWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
/** "10pm" (compact, like the chart axes). */
const hourLabel = (/** @type {number} */ t) => fmtHourShort.format(t).replace(/\s/g, '').toLowerCase();

let scaleKey = '';

function renderScale() {
  const width = el.track.clientWidth;
  const radar = layerTimes.get(RADAR_TIMES)?.times || [];
  const radarEnd = radar.length ? radar[radar.length - 1] : -Infinity;
  const max = Math.max(1, steps.length - 1);
  // With a radar layer the forecast zone is off limits: greyed out, and goTo() stops at radarEnd.
  const locked = lastAllowedIndex() < steps.length - 1;
  el.track.classList.toggle('radar-only', locked);
  // Radar zone shading on the track (fraction of the index range).
  const pf = radar.length ? steps.indexOf(radarEnd) / max : 0;
  el.slider.style.setProperty('--pf', String(pf));
  renderNow(width);

  const key = `${width}|${steps.length}|${steps[0]}|${steps[steps.length - 1]}|${radarEnd}|${locked}`;
  if (key === scaleKey || !steps.length || !width) return;
  scaleKey = key;

  // Label every k hours per zone, so labels stay >= ~42 px apart.
  const pxPerStep = (width - THUMB) / max;
  /** @param {number} hourPx */
  const every = (hourPx) => [1, 2, 3, 6, 12, 24].find((k) => k * hourPx >= 42) || 24;
  const radarEvery = every(pxPerStep * (radar.length > 1 ? HOUR / (radar[1] - radar[0]) : 1));
  const forecastEvery = every(pxPerStep);

  const ticks = document.createDocumentFragment();
  let lastRight = -Infinity;
  for (const t of steps) {
    if (t % HOUR !== 0) continue;
    const x = xAt(t, width);
    const d = new Date(t);
    const midnight = d.getHours() === 0 && d.getMinutes() === 0;
    const k = t <= radarEnd ? radarEvery : forecastEvery;
    const tick = document.createElement('span');
    const off = locked && t > radarEnd ? ' off' : '';
    tick.className = (midnight ? 'tick day' : 'tick') + off;
    tick.style.left = `${x}px`;
    ticks.append(tick);
    if (!midnight && d.getHours() % k !== 0) continue;
    const text = midnight ? fmtWeekday.format(t) : hourLabel(t);
    const w = text.length * 6.5 + 4;
    if (x - w / 2 < lastRight + 4 || x + w / 2 > width + 2) continue;
    tick.classList.add('major');
    const label = document.createElement('span');
    label.className = (midnight ? 'tick-label day' : 'tick-label') + off;
    label.style.left = `${Math.max(w / 2, x)}px`;
    label.textContent = text;
    ticks.append(label);
    lastRight = x + w / 2;
  }
  el.ticks.replaceChildren(ticks);

  // Zone captions above the track.
  const zones = document.createDocumentFragment();
  if (radar.length) {
    const r = document.createElement('span');
    r.className = 'zone-label';
    r.style.left = `${THUMB / 2}px`;
    r.textContent = 'Radar';
    zones.append(r);
  }
  const f = document.createElement('span');
  f.className = locked ? 'zone-label end off' : 'zone-label end';
  f.textContent = 'Forecast';
  if (locked) f.title = 'Radar has no forecast. Pick a model layer to see forecast hours.';
  zones.append(f);
  const now = document.createElement('span');
  now.id = 'now-label';
  now.className = 'now-label';
  now.textContent = 'Now';
  zones.append(now);
  el.zones.replaceChildren(zones);
  renderNow(width);
}

/** Position the Now line and label (called on every render and each minute). */
function renderNow(/** @type {number} */ width = el.track.clientWidth) {
  const now = Date.now();
  const show = steps.length > 1 && now >= steps[0] && now <= steps[steps.length - 1] && width > 0;
  el.nowLine.hidden = !show;
  const label = document.getElementById('now-label');
  if (label) label.hidden = !show;
  if (!show) return;
  const x = xAt(now, width);
  el.nowLine.style.left = `${x}px`;
  if (label) label.style.left = `${x}px`;
}

new ResizeObserver(() => renderScale()).observe(el.track);
new ResizeObserver(() => {
  el.timebar.parentElement?.style.setProperty('--timebar-h', `${el.timebar.offsetHeight}px`);
  fitLegendLabels();
}).observe(el.timebar);
setInterval(() => {
  renderNow();
  if (steps.length) renderTimebar(); // keeps "5 min ago" current
}, 60 * 1000);

/**
 * @param {OverlayDef} def
 * @param {string} type
 * @param {boolean} checked
 * @param {(on: boolean) => void} onChange
 */
function layerRow(def, type, checked, onChange) {
  const label = document.createElement('label');
  label.className = 'layer-row';
  const input = document.createElement('input');
  input.type = type;
  input.name = type === 'radio' ? 'fill' : def.key;
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  const text = document.createElement('span');
  const name = document.createElement('span');
  name.className = 'layer-name';
  name.textContent = def.label;
  const src = document.createElement('small');
  src.className = 'muted';
  src.textContent = def.source;
  text.append(name, src);
  label.append(input, text);
  const t = steps[idx];
  const err = layerErrors.get(def.timesFrom);
  const off = err ? true : t !== undefined && validTime(def, t) === null;
  label.classList.toggle('no-data', off);
  label.title = err ? `Unavailable: ${err}` : off ? 'No data at the selected time' : '';
  return label;
}

function renderLayerList() {
  el.fillList.replaceChildren(
    ...FILL_LAYERS.map((def) =>
      layerRow(def, 'radio', fillDef?.key === def.key, (on) => {
        if (!on) return;
        setFill(def);
        afterLayerChange();
      }),
    ),
    noneRow(),
  );
  el.overlayList.replaceChildren(
    layerRow(WIND_LAYER, 'checkbox', !!wind, (on) => {
      setWind(on);
      afterLayerChange();
    }),
  );
}

function noneRow() {
  const label = document.createElement('label');
  label.className = 'layer-row';
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'fill';
  input.checked = !fillDef;
  input.addEventListener('change', () => {
    if (!input.checked) return;
    setFill(null);
    afterLayerChange();
  });
  const name = document.createElement('span');
  name.className = 'layer-name';
  name.textContent = 'None';
  label.append(input, name);
  return label;
}

function afterLayerChange() {
  // Radar only exists in the past: jump there if the chosen time has no radar.
  const t = steps[idx];
  if (fillDef && !fillDef.hourly && t !== undefined && validTime(fillDef, t) === null) idx = latestRadarIndex();
  if (playing) restartPlay();
  renderAll();
}

function renderNoteAndLegend() {
  const t = steps[idx];
  el.note.replaceChildren();
  let msg = '';
  if (fillDef && layerErrors.get(fillDef.timesFrom)) msg = `${fillDef.label} is unavailable right now.`;
  else if (fillDef && t !== undefined && validTime(fillDef, t) === null) {
    msg = fillDef.hourly
      ? `${fillDef.label} has no data at this time.`
      : 'Radar only covers the last 3 hours.';
    if (!fillDef.hourly) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn small';
      b.textContent = 'Back to now';
      b.addEventListener('click', jumpToNow);
      el.note.append(document.createTextNode(`${msg} `), b);
    }
  }
  if (msg && !el.note.childNodes.length) el.note.textContent = msg;
  el.note.hidden = !msg;

  renderLegend();
}

/** Colour bar for the fill layer, floating above the timebar. */
function renderLegend() {
  const lg = fillDef?.legend;
  el.legend.hidden = !lg;
  const key = fillDef ? fillDef.key : '';
  if (!lg || el.legend.dataset.key === key) return;
  el.legend.dataset.key = key;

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
  // Shown in place of the bar and labels when nothing is drawn in view (same box height).
  const empty = document.createElement('div');
  empty.className = 'legend-empty';
  const body = document.createElement('div');
  body.className = 'legend-body';
  body.append(bar, labels, empty);
  el.legend.replaceChildren(title, body);
  setEmptyState(emptyState);
  fitLegendLabels();
}

/** Hide labels that would overlap their left neighbour (narrow screens). */
function fitLegendLabels() {
  if (el.legend.hidden) return; // nothing to measure
  const spans = [...el.legend.querySelectorAll('.legend-labels span')];
  spans.forEach((s) => (/** @type {HTMLElement} */ (s).style.visibility = ''));
  let lastRight = -Infinity;
  for (const s of spans) {
    const r = s.getBoundingClientRect();
    if (r.left < lastRight + 3) /** @type {HTMLElement} */ (s).style.visibility = 'hidden';
    else lastRight = r.right;
  }
}

function showError(/** @type {string} */ msg) {
  el.note.replaceChildren(document.createTextNode(`${msg} `));
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn small';
  b.textContent = 'Retry';
  b.addEventListener('click', start);
  el.note.append(b);
  el.note.classList.add('error');
  el.note.hidden = false;
  el.timeMain.textContent = 'Map times unavailable';
  el.timeSub.textContent = '';
}

// ---------------------------------------------------------------------------
// Playback

/** Steps where the main layer has its own data (radar frames, or model hours). */
function playFrames() {
  const def = fillDef || (wind ? WIND_LAYER : null);
  if (!def) return [];
  const set = layerTimes.get(def.timesFrom)?.set;
  if (!set) return [];
  return steps.map((t, i) => (set.has(t) ? i : -1)).filter((i) => i >= 0);
}

function setPlaying(/** @type {boolean} */ on) {
  playing = on;
  clearTimeout(playTimer);
  el.play.textContent = on ? '❚❚' : '▶';
  el.play.setAttribute('aria-label', on ? 'Pause' : 'Play');
  if (on) tick();
}

function restartPlay() {
  setPlaying(false);
  setPlaying(true);
}

async function tick() {
  if (!playing) return;
  const frames = playFrames();
  if (frames.length < 2) {
    setPlaying(false);
    return;
  }
  let pos = frames.findIndex((i) => i > idx);
  if (pos === -1) pos = 0;
  idx = frames[pos];
  renderTimebar();
  renderLayerList();
  renderNoteAndLegend();
  const shownAt = idx;
  await applyTime();
  if (!playing || idx !== shownAt) return;
  // Start fetching the next frame while this one is on screen.
  const next = steps[frames[(pos + 1) % frames.length]];
  for (const o of [fill, wind]) {
    const vt = o ? validTime(o.def, next) : null;
    if (o && vt !== null) o.preload(vt);
  }
  const def = fillDef || WIND_LAYER;
  const delay = pos === frames.length - 1 ? END_PAUSE_MS : def.hourly ? FRAME_MS.hourly : FRAME_MS.radar;
  playTimer = setTimeout(tick, delay);
}

function jumpToNow() {
  setPlaying(false);
  idx = latestRadarIndex();
  renderAll();
}

/** @param {number} i */
function goTo(i) {
  setPlaying(false);
  idx = Math.max(0, Math.min(lastAllowedIndex(), i));
  renderAll();
}

el.play.addEventListener('click', () => setPlaying(!playing));
el.back.addEventListener('click', () => goTo(idx - 1));
el.fwd.addEventListener('click', () => goTo(idx + 1));
el.now.addEventListener('click', jumpToNow);
el.slider.addEventListener('input', () => goTo(Number(el.slider.value)));

el.opacity.value = String(settings.mapOpacity);
el.opacity.addEventListener('input', () => {
  const v = Number(el.opacity.value);
  saveSettings({ mapOpacity: v });
  fill?.setOpacity(v);
});

// Layers panel: always open on wide screens, a toggle on phones.
el.panelToggle.addEventListener('click', () => {
  const open = !el.panel.classList.contains('open');
  el.panel.classList.toggle('open', open);
  el.panelToggle.setAttribute('aria-expanded', String(open));
});
document.addEventListener('click', (e) => {
  if (el.panel.classList.contains('open') && !e.composedPath().includes(el.panel)) {
    el.panel.classList.remove('open');
    el.panelToggle.setAttribute('aria-expanded', 'false');
  }
});

// Data-source (?) tip.
initInfoTip($('source-info'));

// ---------------------------------------------------------------------------
// Start

async function start() {
  el.note.classList.remove('error');
  el.note.hidden = true;
  try {
    await loadTimes();
  } catch (e) {
    showError(/** @type {Error} */ (e).message);
    return;
  }
  steps = buildSteps();
  idx = latestRadarIndex();
  setFill(fillDef);
  setWind(settings.mapWind);
  renderAll();
}

start();
setInterval(refresh, REFRESH_MS);
