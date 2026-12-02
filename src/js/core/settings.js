// @ts-check
// Persisted user settings (localStorage).

import { RANGES, MODELS, ENSEMBLES } from './config.js';

const KEY = 'wx.settings';

/**
 * @typedef {Object} Location
 * @property {number} lat
 * @property {number} lon
 * @property {string} name
 *
 * @typedef {Object} Settings
 * @property {'metric' | 'imperial'} units
 * @property {number} rangeDays
 * @property {'accumulated' | 'hourly'} precipMode
 * @property {string[]} hiddenModels
 * @property {string[]} defaultsApplied Models whose `defaultHidden` has been applied once
 * @property {string} detailRange   Detail page: '2' | '5' | '10' | 'all'
 * @property {string} ensemble      Ensemble page: last ensemble ID shown
 * @property {string} ensembleRange Ensemble page: '2' | '5' | '10' | 'all'
 * @property {Location | null} lastLocation
 * @property {string} mapLayer      Map page fill layer key, or 'none'
 * @property {boolean} mapWind      Map page wind arrows
 * @property {number} mapOpacity    Map page overlay opacity (0.2–1)
 * @property {boolean} gridCells    Comparison map: outline each ticked model's grid cell
 */

/** @type {Settings} */
const DEFAULTS = {
  units: 'metric',
  rangeDays: 5,
  precipMode: 'accumulated',
  hiddenModels: [],
  defaultsApplied: [],
  detailRange: 'all',
  ensemble: 'gem_global_ensemble',
  ensembleRange: 'all',
  lastLocation: null,
  mapLayer: 'radar-rain',
  mapWind: false,
  mapOpacity: 0.8,
  gridCells: false,
};

/** @returns {Settings} */
function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    const s = { ...DEFAULTS, ...raw };
    if (s.units !== 'metric' && s.units !== 'imperial') s.units = DEFAULTS.units;
    if (!RANGES.includes(s.rangeDays)) s.rangeDays = DEFAULTS.rangeDays;
    if (s.precipMode !== 'accumulated' && s.precipMode !== 'hourly') s.precipMode = DEFAULTS.precipMode;
    if (!Array.isArray(s.hiddenModels)) s.hiddenModels = [];
    if (!Array.isArray(s.defaultsApplied)) s.defaultsApplied = [];
    // Hide `defaultHidden` models once (also for existing saved settings); after that the
    // user's own toggles win.
    for (const m of MODELS) {
      if (!m.defaultHidden || s.defaultsApplied.includes(m.id)) continue;
      if (!s.hiddenModels.includes(m.id)) s.hiddenModels = [...s.hiddenModels, m.id];
      s.defaultsApplied = [...s.defaultsApplied, m.id];
    }
    if (typeof s.mapLayer !== 'string') s.mapLayer = DEFAULTS.mapLayer;
    s.mapWind = !!s.mapWind;
    s.gridCells = !!s.gridCells;
    if (!(s.mapOpacity >= 0.2 && s.mapOpacity <= 1)) s.mapOpacity = DEFAULTS.mapOpacity;
    if (s.detailRange !== 'all' && !RANGES.map(String).includes(s.detailRange)) s.detailRange = 'all';
    if (!ENSEMBLES.some((e) => e.id === s.ensemble)) s.ensemble = DEFAULTS.ensemble;
    if (s.ensembleRange !== 'all' && !RANGES.map(String).includes(s.ensembleRange)) s.ensembleRange = 'all';
    return s;
  } catch {
    return { ...DEFAULTS, hiddenModels: MODELS.filter((m) => m.defaultHidden).map((m) => m.id) };
  }
}

export const settings = load();

/**
 * Update and persist settings.
 * @param {Partial<Settings>} patch
 */
export function saveSettings(patch) {
  Object.assign(settings, patch);
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Storage full or disabled: settings just won't persist.
  }
}
