// @ts-check
// Open-Meteo forecast + geocoding requests and response parsing.

import { MODELS, HOURLY_VARS, DETAIL_VARS, ENSEMBLE_VARS, FORECAST_DAYS, CACHE_MS } from './config.js';
import { nowLocalHour } from './format.js';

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

/** @type {Map<string, { at: number, data: Forecast }>} */
const cache = new Map();

/** @type {Map<string, { at: number, data: any }>} */
const detailCache = new Map();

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

/**
 * Fetch all models and variables for a point in one request.
 * @param {number} lat
 * @param {number} lon
 * @param {Units} units
 * @returns {Promise<Forecast>}
 */
export async function fetchForecast(lat, lon, units) {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)},${units}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return { ...hit.data, requestedLat: lat, requestedLon: lon };

  const params = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    hourly: HOURLY_VARS.join(','),
    models: MODELS.map((m) => m.id).join(','),
    forecast_days: String(FORECAST_DAYS),
    timezone: 'auto',
  });
  applyUnits(params, units);
  const json = await requestJson(params);

  const data = parseForecast(json);
  cache.set(key, { at: Date.now(), data });
  return { ...data, requestedLat: lat, requestedLon: lon };
}

/**
 * GET the forecast endpoint and return JSON, turning failures into readable ApiErrors.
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

/** @param {URLSearchParams} params @param {Units} units */
function applyUnits(params, units) {
  if (units === 'imperial') {
    params.set('temperature_unit', 'fahrenheit');
    params.set('wind_speed_unit', 'mph');
    params.set('precipitation_unit', 'inch');
  }
}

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

/**
 * Everything one model provides for the detail page (its full forecast range).
 * @param {number} lat
 * @param {number} lon
 * @param {string} modelId
 * @param {Units} units
 * @returns {Promise<ModelDetail>}
 */
export async function fetchModelDetail(lat, lon, modelId, units) {
  const key = `detail:${modelId},${lat.toFixed(3)},${lon.toFixed(3)},${units}`;
  const hit = detailCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

  const params = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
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

  const hourly = json.hourly || {};
  /** @type {string[]} */
  const allTimes = hourly.time || [];
  const now = nowLocalHour(json.utc_offset_seconds || 0);
  let start = allTimes.findIndex((t) => t >= now);
  if (start < 0) start = allTimes.length;
  // End at the model's last hour with a temperature (forecast_days=16 pads shorter models with nulls).
  const temps = hourly.temperature_2m || [];
  let end = temps.length;
  while (end > start && (temps[end - 1] === null || temps[end - 1] === undefined)) end--;

  /** @type {Record<string, (number | null)[]>} */
  const vars = {};
  /** @type {Record<string, string>} */
  const units_ = {};
  for (const v of DETAIL_VARS) {
    const arr = hourly[v];
    if (!Array.isArray(arr)) continue;
    const sliced = arr.slice(start, end);
    if (sliced.some((x) => x !== null)) {
      vars[v] = sliced;
      const u = (json.hourly_units || {})[v];
      if (u && u !== 'undefined') units_[v] = UNIT_LABELS[u] || u;
    }
  }
  if (!vars.temperature_2m) throw new ApiError('This model has no data at this location.');

  const data = {
    lat: json.latitude,
    lon: json.longitude,
    elevation: json.elevation,
    tzAbbr: json.timezone_abbreviation,
    utcOffset: json.utc_offset_seconds || 0,
    times: allTimes.slice(start, end),
    vars,
    units: units_,
  };
  detailCache.set(key, { at: Date.now(), data });
  return data;
}

/**
 * @typedef {Object} RunInfo
 * @property {number} init      Latest run's start (initialisation) time, Unix seconds
 * @property {number} available When Open-Meteo finished publishing that run, Unix seconds
 * @property {number} interval  Seconds between runs
 */

/** @type {Map<string, { at: number, data: RunInfo }>} */
const runCache = new Map();

/**
 * Latest model run for an Open-Meteo dataset (see ModelDef.meta). Resolves to null on any failure;
 * this is extra information, so it never blocks the page.
 * @param {string} meta
 * @returns {Promise<RunInfo | null>}
 */
export async function fetchRunInfo(meta) {
  const hit = runCache.get(meta);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  try {
    const res = await fetch(`${META_URL}/${encodeURIComponent(meta)}/static/meta.json`);
    if (!res.ok) return null;
    const json = await res.json();
    const data = {
      init: Number(json.last_run_initialisation_time),
      available: Number(json.last_run_availability_time),
      interval: Number(json.update_interval_seconds),
    };
    if (!(data.init > 0 && data.available > 0 && data.interval > 0)) return null;
    runCache.set(meta, { at: Date.now(), data });
    return data;
  } catch {
    return null;
  }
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
    const params = new URLSearchParams({
      latitude: lat.toFixed(4),
      longitude: lon.toFixed(4),
      models: model,
      hourly: 'temperature_2m',
      forecast_hours: '1',
    });
    hit = requestJson(params)
      .then((json) => (Number.isFinite(json.latitude) && Number.isFinite(json.longitude)
        ? /** @type {[number, number]} */ ([json.latitude, json.longitude])
        : null))
      .catch(() => null);
    hit.then((r) => { if (!r) cellCache.delete(key); }); // retry failures next time
    cellCache.set(key, hit);
  }
  return hit;
}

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
export async function fetchEnsemble(lat, lon, ensembleId, units) {
  const key = `${ensembleId},${lat.toFixed(3)},${lon.toFixed(3)},${units}`;
  const hit = ensembleCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

  const params = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    hourly: ENSEMBLE_VARS.join(','),
    models: ensembleId,
    forecast_days: '16',
    timezone: 'auto',
  });
  applyUnits(params, units);
  const json = await requestJson(params, ENSEMBLE_URL);

  const hourly = json.hourly || {};
  /** @type {string[]} */
  const allTimes = hourly.time || [];
  const now = nowLocalHour(json.utc_offset_seconds || 0);
  let start = allTimes.findIndex((t) => t >= now);
  if (start < 0) start = allTimes.length;

  /** @type {EnsembleData['members']} */
  const members = {};
  /** @type {Record<string, string>} */
  const units_ = {};
  for (const v of ENSEMBLE_VARS) {
    const keys = Object.keys(hourly).filter((k) => k === v || k.startsWith(`${v}_member`));
    const arrs = keys.map((k) => /** @type {(number | null)[]} */ (hourly[k]).slice(start)).filter((a) => a.some((x) => x !== null));
    if (!arrs.length) continue;
    members[v] = arrs;
    const u = (json.hourly_units || {})[v];
    if (u && u !== 'undefined') units_[v] = UNIT_LABELS[u] || u;
  }
  if (!members.temperature_2m) throw new ApiError('This ensemble has no data at this location.', { retryable: false });

  const data = {
    elevation: json.elevation,
    tzAbbr: json.timezone_abbreviation,
    times: allTimes.slice(start),
    members,
    units: units_,
  };
  ensembleCache.set(key, { at: Date.now(), data });
  return data;
}

/**
 * Split model-suffixed keys ("temperature_2m_gfs_hrrr") into a per-model structure, drop
 * models that are absent or all-null, and trim hours before the current local hour.
 * @param {any} json
 * @returns {Forecast}
 */
function parseForecast(json) {
  const hourly = json.hourly || {};
  const hourlyUnits = json.hourly_units || {};
  /** @type {string[]} */
  const allTimes = hourly.time || [];

  const now = nowLocalHour(json.utc_offset_seconds || 0);
  let start = allTimes.findIndex((t) => t >= now);
  if (start < 0) start = allTimes.length;
  const times = allTimes.slice(start);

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
        const u = hourlyUnits[k];
        if (u && u !== 'undefined' && !units[v]) units[v] = UNIT_LABELS[u] || u;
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
    times,
    units,
    models,
    missing,
  };
}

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
