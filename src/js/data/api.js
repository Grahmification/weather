// @ts-check
// Open-Meteo forecast + geocoding requests and response parsing.

import { MODELS, HOURLY_VARS, DETAIL_VARS, ENSEMBLE_VARS, FORECAST_DAYS, CACHE_MS } from '../core/config.js';
import { nowLocalHour } from '../core/format.js';

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const ENSEMBLE_URL = 'https://ensemble-api.open-meteo.com/v1/ensemble';
const META_URL = 'https://api.open-meteo.com/data';
const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';

/**
 * @typedef {'metric' | 'imperial'} Units
 *
 * @typedef {Object} Forecast
 * @property {number} lat            Grid point latitude used by the API
 * @property {number} lon
 * @property {number} elevation      Metres
 * @property {string} timezone       e.g. "America/Vancouver"
 * @property {string} tzAbbr         e.g. "PST"
 * @property {number} utcOffset      Seconds east of UTC
 * @property {string[]} times        Local wall-clock hour strings, starting at the current hour
 * @property {Record<string, string>} units   Unit label per variable
 * @property {Record<string, Record<string, (number | null)[]>>} models
 *           Available models only: model id -> variable -> values (aligned with times)
 * @property {string[]} missing      Model ids with no data at this point
 * @property {number} [requestedLat] Coordinates that were requested (the API snaps to a grid point)
 * @property {number} [requestedLon]
 */

/** Friendlier labels for some Open-Meteo unit strings. */
/** @type {Record<string, string>} */
const UNIT_LABELS = { 'mp/h': 'mph', inch: 'in' };

export class ApiError extends Error {
  /**
   * @param {string} message
   * @param {{ retryable?: boolean }} [opts] retryable: false when trying again can't help
   */
  constructor(message, { retryable = true } = {}) {
    super(message);
    this.retryable = retryable;
  }
}

// ---------------------------------------------------------------------------
// Shared helpers

/**
 * Return a cached result younger than CACHE_MS, else load and cache it (null results aren't cached).
 * @template T
 * @param {Map<string, { at: number, data: T }>} store
 * @param {string} key
 * @param {() => Promise<T>} load
 * @returns {Promise<T>}
 */
async function cached(store, key, load) {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  const data = await load();
  if (data !== null) store.set(key, { at: Date.now(), data });
  return data;
}

/**
 * Query parameters for a point (4 decimals is ~10 m).
 * @param {number} lat
 * @param {number} lon
 * @param {Record<string, string>} rest
 */
function pointParams(lat, lon, rest) {
  return new URLSearchParams({ latitude: lat.toFixed(4), longitude: lon.toFixed(4), ...rest });
}

/** @param {URLSearchParams} params @param {Units} units */
function applyUnits(params, units) {
  if (units === 'imperial') {
    params.set('temperature_unit', 'fahrenheit');
    params.set('wind_speed_unit', 'mph');
    params.set('precipitation_unit', 'inch');
  }
}

/**
 * GET an Open-Meteo endpoint and return JSON, turning failures into readable ApiErrors.
 * @param {URLSearchParams} params
 * @param {string} [base] Endpoint (forecast by default)
 */
async function requestJson(params, base = FORECAST_URL) {
  let res;
  try {
    res = await fetch(`${base}?${params}`);
  } catch {
    throw new ApiError('Could not reach Open-Meteo. Check your internet connection.');
  }
  if (res.status === 429) {
    throw new ApiError('Open-Meteo rate limit reached. Please wait a minute and try again.');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json || json.error) {
    const reason = json && json.reason ? `: ${json.reason}` : '';
    throw new ApiError(`Open-Meteo returned an error (HTTP ${res.status})${reason}`);
  }
  return json;
}

/**
 * Hourly data, all its times, and the index of the current local hour (earlier hours get dropped).
 * @param {any} json
 * @returns {{ hourly: Record<string, any>, allTimes: string[], start: number }}
 */
function fromNow(json) {
  const hourly = json.hourly || {};
  /** @type {string[]} */
  const allTimes = hourly.time || [];
  const now = nowLocalHour(json.utc_offset_seconds || 0);
  let start = allTimes.findIndex((t) => t >= now);
  if (start < 0) start = allTimes.length;
  return { hourly, allTimes, start };
}

/**
 * Display label for an Open-Meteo unit string, or null when there's none (all-null variables report "undefined").
 * @param {string | undefined} u
 */
function unitLabel(u) {
  return u && u !== 'undefined' ? UNIT_LABELS[u] || u : null;
}

// ---------------------------------------------------------------------------
// Comparison page: all models

/** @type {Map<string, { at: number, data: Forecast }>} */
const forecastCache = new Map();

/**
 * Fetch all models and variables for a point in one request.
 * @param {number} lat
 * @param {number} lon
 * @param {Units} units
 * @returns {Promise<Forecast>}
 */
export async function fetchForecast(lat, lon, units) {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)},${units}`;
  const data = await cached(forecastCache, key, async () => {
    const params = pointParams(lat, lon, {
      hourly: HOURLY_VARS.join(','),
      models: MODELS.map((m) => m.id).join(','),
      forecast_days: String(FORECAST_DAYS),
      timezone: 'auto',
    });
    applyUnits(params, units);
    return parseForecast(await requestJson(params));
  });
  return { ...data, requestedLat: lat, requestedLon: lon };
}

/**
 * Split model-suffixed keys ("temperature_2m_gfs_hrrr") into a per-model structure, drop
 * models that are absent or all-null, and trim hours before the current local hour.
 * @param {any} json
 * @returns {Forecast}
 */
function parseForecast(json) {
  const { hourly, allTimes, start } = fromNow(json);
  const hourlyUnits = json.hourly_units || {};

  /** @type {Forecast['models']} */
  const models = {};
  /** @type {string[]} */
  const missing = [];
  /** @type {Record<string, string>} */
  const units = {};

  for (const m of MODELS) {
    /** @type {Record<string, (number | null)[]>} */
    const vars = {};
    let hasData = false;
    for (const v of HOURLY_VARS) {
      const k = `${v}_${m.id}`;
      const arr = hourly[k];
      if (!Array.isArray(arr)) continue;
      const sliced = arr.slice(start);
      if (sliced.some((x) => x !== null)) {
        vars[v] = sliced;
        if (v === 'temperature_2m') hasData = true;
        const u = unitLabel(hourlyUnits[k]);
        if (u && !units[v]) units[v] = u;
      }
    }
    if (hasData) models[m.id] = vars;
    else missing.push(m.id);
  }

  return {
    lat: json.latitude,
    lon: json.longitude,
    elevation: json.elevation,
    timezone: json.timezone,
    tzAbbr: json.timezone_abbreviation,
    utcOffset: json.utc_offset_seconds || 0,
    times: allTimes.slice(start),
    units,
    models,
    missing,
  };
}

// ---------------------------------------------------------------------------
// Detail page: one model

/**
 * @typedef {Object} ModelDetail
 * @property {number} lat
 * @property {number} lon
 * @property {number} elevation
 * @property {string} tzAbbr
 * @property {number} utcOffset                      Seconds
 * @property {string[]} times                         From the current hour to the model's last hour
 * @property {Record<string, (number | null)[]>} vars Variables with any data (aligned with times)
 * @property {Record<string, string>} units
 */

/** @type {Map<string, { at: number, data: ModelDetail }>} */
const detailCache = new Map();

/**
 * Everything one model provides for the detail page (its full forecast range).
 * @param {number} lat
 * @param {number} lon
 * @param {string} modelId
 * @param {Units} units
 * @returns {Promise<ModelDetail>}
 */
export function fetchModelDetail(lat, lon, modelId, units) {
  const key = `${modelId},${lat.toFixed(3)},${lon.toFixed(3)},${units}`;
  return cached(detailCache, key, async () => {
    const params = pointParams(lat, lon, {
      hourly: DETAIL_VARS.join(','),
      models: modelId,
      forecast_days: '16',
      timezone: 'auto',
    });
    applyUnits(params, units);
    let json;
    try {
      json = await requestJson(params);
    } catch (e) {
      if (/No data is available/i.test(/** @type {Error} */ (e).message)) {
        throw new ApiError('This model has no data at this location (it does not cover this area).', {
          retryable: false,
        });
      }
      throw e;
    }

    const { hourly, allTimes, start } = fromNow(json);
    // End at the model's last hour with a temperature (forecast_days=16 pads shorter models with nulls).
    const temps = hourly.temperature_2m || [];
    let end = temps.length;
    while (end > start && (temps[end - 1] === null || temps[end - 1] === undefined)) end--;

    /** @type {Record<string, (number | null)[]>} */
    const vars = {};
    /** @type {Record<string, string>} */
    const unitLabels = {};
    for (const v of DETAIL_VARS) {
      const arr = hourly[v];
      if (!Array.isArray(arr)) continue;
      const sliced = arr.slice(start, end);
      if (sliced.some((x) => x !== null)) {
        vars[v] = sliced;
        const u = unitLabel((json.hourly_units || {})[v]);
        if (u) unitLabels[v] = u;
      }
    }
    if (!vars.temperature_2m) throw new ApiError('This model has no data at this location.');

    return {
      lat: json.latitude,
      lon: json.longitude,
      elevation: json.elevation,
      tzAbbr: json.timezone_abbreviation,
      utcOffset: json.utc_offset_seconds || 0,
      times: allTimes.slice(start, end),
      vars,
      units: unitLabels,
    };
  });
}

// ---------------------------------------------------------------------------
// Model runs and grid cells

/**
 * @typedef {Object} RunInfo
 * @property {number} init      Latest run's start (initialisation) time, Unix seconds
 * @property {number} available When Open-Meteo finished publishing that run, Unix seconds
 * @property {number} interval  Seconds between runs
 */

/** @type {Map<string, { at: number, data: RunInfo | null }>} */
const runCache = new Map();

/**
 * Latest model run for an Open-Meteo dataset (see ModelDef.meta). Resolves to null on any failure;
 * this is extra information, so it never blocks the page.
 * @param {string} meta
 * @returns {Promise<RunInfo | null>}
 */
export function fetchRunInfo(meta) {
  return cached(runCache, meta, async () => {
    try {
      const res = await fetch(`${META_URL}/${encodeURIComponent(meta)}/static/meta.json`);
      if (!res.ok) return null;
      const json = await res.json();
      const data = {
        init: Number(json.last_run_initialisation_time),
        available: Number(json.last_run_availability_time),
        interval: Number(json.update_interval_seconds),
      };
      return data.init > 0 && data.available > 0 && data.interval > 0 ? data : null;
    } catch {
      return null;
    }
  });
}

/** @type {Map<string, Promise<[number, number] | null>>} */
const cellCache = new Map();

/**
 * Centre of the grid cell a model uses for this point. A multi-model request reports only one
 * model's cell, so this asks for each model separately (one hour of one variable). Uses the API's
 * default cell selection, the same as fetchForecast. Resolves to null on any failure.
 * @param {string} model
 * @param {number} lat
 * @param {number} lon
 * @returns {Promise<[number, number] | null>}
 */
export function fetchGridCell(model, lat, lon) {
  const key = `${model},${lat.toFixed(4)},${lon.toFixed(4)}`;
  let hit = cellCache.get(key);
  if (!hit) {
    hit = requestJson(pointParams(lat, lon, { models: model, hourly: 'temperature_2m', forecast_hours: '1' }))
      .then((json) => (Number.isFinite(json.latitude) && Number.isFinite(json.longitude)
        ? /** @type {[number, number]} */ ([json.latitude, json.longitude])
        : null))
      .catch(() => null);
    hit.then((r) => { if (!r) cellCache.delete(key); }); // retry failures next time
    cellCache.set(key, hit);
  }
  return hit;
}

// ---------------------------------------------------------------------------
// Ensemble page

/**
 * @typedef {Object} EnsembleData
 * @property {number} elevation
 * @property {string} tzAbbr
 * @property {string[]} times                            Local wall-clock hours from the current hour
 * @property {Record<string, (number | null)[][]>} members  variable -> one array per member (control first)
 * @property {Record<string, string>} units
 */

/** @type {Map<string, { at: number, data: EnsembleData }>} */
const ensembleCache = new Map();

/**
 * All members of one ensemble for a point (Open-Meteo Ensemble API).
 * Keys come back as `temperature_2m` (control) and `temperature_2m_member01`… for a single model.
 * @param {number} lat
 * @param {number} lon
 * @param {string} ensembleId
 * @param {Units} units
 * @returns {Promise<EnsembleData>}
 */
export function fetchEnsemble(lat, lon, ensembleId, units) {
  const key = `${ensembleId},${lat.toFixed(3)},${lon.toFixed(3)},${units}`;
  return cached(ensembleCache, key, async () => {
    const params = pointParams(lat, lon, {
      hourly: ENSEMBLE_VARS.join(','),
      models: ensembleId,
      forecast_days: '16',
      timezone: 'auto',
    });
    applyUnits(params, units);
    const json = await requestJson(params, ENSEMBLE_URL);
    const { hourly, allTimes, start } = fromNow(json);

    /** @type {EnsembleData['members']} */
    const members = {};
    /** @type {Record<string, string>} */
    const unitLabels = {};
    for (const v of ENSEMBLE_VARS) {
      const keys = Object.keys(hourly).filter((k) => k === v || k.startsWith(`${v}_member`));
      const arrs = keys
        .map((k) => /** @type {(number | null)[]} */ (hourly[k]).slice(start))
        .filter((a) => a.some((x) => x !== null));
      if (!arrs.length) continue;
      members[v] = arrs;
      const u = unitLabel((json.hourly_units || {})[v]);
      if (u) unitLabels[v] = u;
    }
    if (!members.temperature_2m) throw new ApiError('This ensemble has no data at this location.', { retryable: false });

    return {
      elevation: json.elevation,
      tzAbbr: json.timezone_abbreviation,
      times: allTimes.slice(start),
      members,
      units: unitLabels,
    };
  });
}

// ---------------------------------------------------------------------------
// Place search

/**
 * @typedef {Object} Place
 * @property {string} name
 * @property {string} detail   Province/state and country
 * @property {number} lat
 * @property {number} lon
 */

/**
 * Place name search via the Open-Meteo geocoding API.
 * @param {string} query
 * @param {AbortSignal} [signal]
 * @returns {Promise<Place[]>}
 */
export async function searchPlaces(query, signal) {
  const params = new URLSearchParams({ name: query, count: '6', language: 'en', format: 'json' });
  const res = await fetch(`${GEOCODE_URL}?${params}`, { signal });
  if (!res.ok) throw new ApiError(`Search failed (HTTP ${res.status})`);
  const json = await res.json();
  return (json.results || []).map((/** @type {any} */ r) => ({
    name: r.name,
    detail: [r.admin1, r.country].filter(Boolean).join(', '),
    lat: r.latitude,
    lon: r.longitude,
  }));
}

// ---------------------------------------------------------------------------
// Reverse geocoding (name a point picked on the map or from the device location)

const REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse';

/** Nominatim allows about one request per second. */
const REVERSE_GAP_MS = 1100;
let lastReverseAt = 0;

/** @type {Map<string, string | null>} */
const reverseCache = new Map();

/**
 * A short name for the area containing a point, from OpenStreetMap Nominatim: the city, town
 * or village it's in, else the rural municipality/county and province/state. Null if there's
 * nothing useful (e.g. open water) or the lookup fails.
 * @param {number} lat
 * @param {number} lon
 * @returns {Promise<string | null>}
 */
export async function reverseGeocode(lat, lon) {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  if (reverseCache.has(key)) return reverseCache.get(key) ?? null;

  const wait = lastReverseAt + REVERSE_GAP_MS - Date.now();
  lastReverseAt = Date.now() + Math.max(0, wait);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));

  try {
    const params = new URLSearchParams({
      format: 'jsonv2',
      lat: lat.toFixed(4),
      lon: lon.toFixed(4),
      zoom: '14', // village level; the address fields below pick the settlement
      'accept-language': 'en',
    });
    const res = await fetch(`${REVERSE_URL}?${params}`);
    if (!res.ok) return null;
    const a = (await res.json()).address;
    let name = null;
    if (a) {
      const settlement = a.city || a.town || a.village || a.hamlet;
      const area = a.municipality || a.county || a.state_district;
      if (settlement) name = settlement;
      else if (area) name = [area, a.state].filter(Boolean).join(', ');
      else if (a.state) name = a.state;
    }
    reverseCache.set(key, name);
    return name;
  } catch {
    return null; // network errors aren't cached, so a later pick can try again
  }
}
