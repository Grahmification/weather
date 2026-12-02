// @ts-check
// Static configuration: models, variables, defaults.

/**
 * @typedef {'high' | 'regional' | 'global'} Tier
 *
 * @typedef {{ type: 'latlon', dlat: number, dlon: number }
 *   | { type: 'rotated', pole: [number, number], d: number }
 *   | { type: 'lambert', lat1: number, lon0: number, d: number }} GridDef
 *   latlon:  plain lat/lon grid, spacing in degrees.
 *   rotated: rotated lat/lon grid; `pole` is the grid's north pole (lat, lon), spacing in rotated degrees.
 *   lambert: Lambert conformal conic, tangent at `lat1`, central meridian `lon0`, spacing in metres.
 *   Parameters come from each dataset's meta.json `crs_wkt`; spacings were measured from the API's
 *   cell centres (2026-11-30). Notes: docs/model-grids.md.
 *
 * @typedef {Object} ModelDef
 * @property {string} id      Open-Meteo model ID
 * @property {string} meta    Open-Meteo dataset name for run-time metadata (/data/<meta>/static/meta.json).
 *                            Not the same as the API ID; names from open-meteo.com/en/docs/model-updates.
 * @property {string} label   Short display name
 * @property {string} agency  ECCC / NOAA / ECMWF
 * @property {string} range   Forecast length, short form (sidebar badge)
 * @property {string} res     Grid spacing, short form (sidebar badge)
 * @property {string} about   Plain-English description (hover text)
 * @property {string} color   Colour key, maps to CSS var --model-<color>
 * @property {Tier} tier      Resolution class; sets the line style (see TIER_STYLE in charts.js)
 * @property {boolean} [defaultHidden] Starts unticked on the comparison charts
 * @property {boolean} [superseded] Left out of the quick-filter chips (except All); a newer model replaces it
 * @property {GridDef} grid   The model's grid as Open-Meteo serves it, for drawing grid cells (see grid.js)
 */

/**
 * Models shown, grouped by agency, high-res first.
 * Colour = agency family (ECCC cool, NOAA warm, ECMWF purple); line style = tier.
 * Colours are validated so models in the same tier stay distinguishable (incl. colour-blind).
 * IDs verified with live Open-Meteo requests on 2026-11-30; ranges/resolutions from observed
 * data and Open-Meteo's docs.
 * @type {ModelDef[]}
 */
export const MODELS = [
  {
    id: 'gem_hrdps_continental', meta: 'cmc_gem_hrdps', label: 'HRDPS', agency: 'ECCC', range: '2d', res: '2.5km', color: 'hrdps', tier: 'high',
    grid: { type: 'rotated', pole: [36.0885, 65.305], d: 0.0225 },
    about: "Environment Canada's high-resolution model. Best Canadian detail for terrain and coast over the next 2 days.",
  },
  {
    id: 'gem_regional', meta: 'cmc_gem_rdps_10km', label: 'RDPS', agency: 'ECCC', range: '3.5d', res: '10km', color: 'rdps', tier: 'regional',
    grid: { type: 'rotated', pole: [31.758286, 87.596985], d: 0.0903 },
    about: "Environment Canada's regional model for North America.",
  },
  {
    id: 'gem_global', meta: 'cmc_gem_gdps_15km', label: 'GDPS', agency: 'ECCC', range: '10d', res: '15km', color: 'gdps', tier: 'global',
    grid: { type: 'latlon', dlat: 0.15, dlon: 0.15 },
    about: "Environment Canada's global model.",
  },
  {
    id: 'ncep_rrfs_conus', meta: 'ncep_rrfs_conus', label: 'RRFS 3km', agency: 'NOAA', range: '3.5d', res: '3km', color: 'rrfs3', tier: 'high',
    grid: { type: 'lambert', lat1: 38.5, lon0: -97.5, d: 3000 },
    about: "NOAA's new high-resolution model (replaced the NAM in Nov 2026). Covers the US and southern Canada.",
  },
  {
    id: 'gfs_hrrr', meta: 'ncep_hrrr_conus', label: 'HRRR', agency: 'NOAA', range: '2d', res: '3km', color: 'hrrr', tier: 'high',
    defaultHidden: true, // RRFS 3km is its replacement; HRRR stays available for comparison
    superseded: true,
    grid: { type: 'lambert', lat1: 38.5, lon0: -97.5, d: 3000 },
    about: "NOAA's rapid-refresh high-resolution model, updated hourly. Covers the US and southern Canada. Being replaced by RRFS.",
  },
  {
    id: 'ncep_rrfs_north_america', meta: 'ncep_rrfs_north_america', label: 'RRFS-NA', agency: 'NOAA', range: '3.5d', res: '13km', color: 'rrfsna', tier: 'regional',
    grid: { type: 'rotated', pole: [34.999992, 67.0], d: 0.1083 },
    about: "NOAA's RRFS over all of North America, including northern Canada.",
  },
  // gfs_global = pure GFS. (gfs_seamless swaps in HRRR wherever HRRR exists, duplicating it.)
  {
    id: 'gfs_global', meta: 'ncep_gfs013', label: 'GFS', agency: 'NOAA', range: '16d', res: '13km', color: 'gfs', tier: 'global',
    grid: { type: 'latlon', dlat: 0.11715, dlon: 0.1171875 },
    about: "NOAA's global model. Longest range here.",
  },
  {
    id: 'ecmwf_ifs025', meta: 'ecmwf_ifs025', label: 'ECMWF', agency: 'ECMWF', range: '15d', res: '25km', color: 'ecmwf', tier: 'global',
    defaultHidden: true,
    grid: { type: 'latlon', dlat: 0.25, dlon: 0.25 },
    about: 'The European global model. Often the most reliable for the big-picture pattern.',
  },
];

/** Labels for the sidebar groups. */
export const TIER_LABELS = { high: 'High-res', regional: 'Regional', global: 'Global' };

/**
 * @typedef {Object} ModelFilter
 * @property {string} key
 * @property {string} label
 * @property {string} title  Hover text
 * @property {(m: ModelDef) => boolean} match
 */

/**
 * Quick-filter chips above the comparison sidebar's model list: one click ticks exactly these models.
 * Superseded models (HRRR) are only included by All.
 * @type {ModelFilter[][]} Rows of chips: agencies, then tiers
 */
export const MODEL_FILTERS = [
  [
    { key: 'all', label: 'All', title: 'Show every model', match: () => true },
    ...['ECCC', 'NOAA', 'ECMWF'].map((agency) => ({
      key: agency.toLowerCase(),
      label: agency,
      title: `Show only ${agency} models`,
      match: (/** @type {ModelDef} */ m) => m.agency === agency && !m.superseded,
    })),
  ],
  /** @type {Tier[]} */ (['high', 'regional', 'global']).map((tier) => ({
    key: tier,
    label: TIER_LABELS[tier],
    title: `Show only ${TIER_LABELS[tier].toLowerCase()} models`,
    match: (/** @type {ModelDef} */ m) => m.tier === tier && !m.superseded,
  })),
];

/** Optional data some models provide; shown as icon badges and as their own charts. */
export const FEATURES = [
  { variable: 'cloud_base', icon: '☁', name: 'cloud base height' },
  { variable: 'freezing_level_height', icon: '❄', name: 'freezing level' },
];

/** Hourly variables requested from Open-Meteo. */
export const HOURLY_VARS = [
  'temperature_2m',
  'dew_point_2m',
  'relative_humidity_2m',
  'precipitation',
  'snowfall',
  'precipitation_probability',
  'wind_speed_10m',
  'wind_gusts_10m',
  'wind_direction_10m',
  'cloud_cover',
  'pressure_msl',
  'freezing_level_height',
  'cape',
  'visibility',
  'cloud_base', // RRFS only (verified)
];

/** Everything requested for the single-model detail page. */
export const DETAIL_VARS = [
  'temperature_2m',
  'dew_point_2m',
  'apparent_temperature',
  'wet_bulb_temperature_2m',
  'temperature_925hPa',
  'temperature_850hPa',
  'geopotential_height_925hPa', // height of the 925 hPa level (for labels)
  'geopotential_height_850hPa',
  'relative_humidity_2m',
  'precipitation',
  'rain',
  'showers',
  'snowfall',
  'cloud_cover',
  'cloud_cover_low',
  'cloud_cover_mid',
  'cloud_cover_high',
  'wind_speed_10m',
  'wind_gusts_10m',
  'wind_direction_10m',
  'wind_speed_925hPa',
  'wind_speed_850hPa',
  'pressure_msl',
  'freezing_level_height',
  'cloud_base',
  'cloud_top', // RRFS only (verified)
  'visibility', // RRFS, HRRR, GFS (verified)
  'cape',
  'lifted_index',
  'shortwave_radiation',
];

/** Range selector options, in days. */
/**
 * @typedef {Object} EnsembleDef
 * @property {string} id       Open-Meteo Ensemble API model ID
 * @property {string} meta     Open-Meteo dataset name for run-time metadata (/data/<meta>/static/meta.json)
 * @property {string} label
 * @property {string} agency
 * @property {number} members  Including the control run
 * @property {string} range    Forecast length, short form
 * @property {string} res      Grid spacing, short form
 * @property {string} about    Plain-English description
 */

/**
 * Ensembles on the ensemble page. IDs, member counts and variables verified live 2026-11-30.
 * Not used: ncep_rrfs_conus_ensemble (accepted but all nulls everywhere); ncep_gefs025 ends at ~10 days
 * (ncep_gefs_seamless continues with the 0.5° run to 16 days). Open-Meteo has no REPS.
 * @type {EnsembleDef[]}
 */
export const ENSEMBLES = [
  {
    id: 'gem_global_ensemble', meta: 'cmc_gem_geps', label: 'GEPS', agency: 'ECCC', members: 21, range: '16d', res: '25km',
    about: "Environment Canada's global ensemble: a control run plus 20 runs with slightly different starting conditions. Updated every 12 hours.",
  },
  {
    id: 'ncep_gefs_seamless', meta: 'ncep_gefs025', label: 'GEFS', agency: 'NOAA', members: 31, range: '16d', res: '25–50km',
    about: "NOAA's global ensemble: a control run plus 30 perturbed runs (0.25° for 10 days, then 0.5°). Updated every 6 hours.",
  },
  {
    id: 'ecmwf_ifs025_ensemble', meta: 'ecmwf_ifs025_ensemble', label: 'ECMWF ENS', agency: 'ECMWF', members: 51, range: '15d', res: '25km',
    about: "ECMWF's ensemble: a control run plus 50 perturbed runs. Updated every 6 hours.",
  },
];

/**
 * Ensemble page variables. Missing ones are skipped per ensemble: GEPS has no gusts, and only GEFS has
 * freezing level.
 */
export const ENSEMBLE_VARS = [
  'temperature_2m', 'dew_point_2m', 'precipitation', 'snowfall', 'wind_speed_10m', 'wind_gusts_10m',
  'cloud_cover', 'pressure_msl', 'freezing_level_height',
];

export const RANGES = [2, 5, 10];

/** Days requested from the API (one extra so 10 full days remain after trimming past hours). */
export const FORECAST_DAYS = 11;

/** Initial map view: Canada. */
export const DEFAULT_VIEW = { center: /** @type {[number, number]} */ ([57, -96]), zoom: 3 };

/** Zoom used when jumping to a chosen location. */
export const LOCATION_ZOOM = 9;

/** Forecast cache lifetime. */
export const CACHE_MS = 10 * 60 * 1000;
