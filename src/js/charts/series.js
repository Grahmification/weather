// @ts-check
// Helpers for building chart series, shared by the comparison, detail and ensemble pages.

import { cssVar } from './chartkit.js';

/** @typedef {(number | null)[]} Values */

/**
 * Pair values with their times as Chart.js points (missing values become gaps).
 * @param {number[]} xs
 * @param {Values} vals
 */
export function points(xs, vals) {
  return xs.map((x, i) => ({ x, y: vals[i] ?? null }));
}

/**
 * Weather colour from the stylesheet (--wx-<name>).
 * @param {string} name
 */
export function wxColor(name) {
  return cssVar(`--wx-${name}`);
}

/**
 * Running total (gaps stay gaps). Precipitation at hour t is the sum for t−1→t.
 * @param {Values} vals
 */
export function accumulate(vals) {
  let acc = 0;
  return vals.map((v) => (v === null || v === undefined ? null : (acc += v)));
}

/** Unit to show when the API doesn't give one (e.g. a variable that's all null): [metric, imperial]. */
/** @type {Record<string, [string, string]>} */
const FALLBACK_UNITS = {
  temperature_2m: ['°C', '°F'],
  dew_point_2m: ['°C', '°F'],
  wind_speed_10m: ['km/h', 'mph'],
  wind_gusts_10m: ['km/h', 'mph'],
  precipitation: ['mm', 'in'],
  snowfall: ['cm', 'in'],
  pressure_msl: ['hPa', 'hPa'],
  // Open-Meteo returns heights in feet when imperial units are requested.
  freezing_level_height: ['m', 'ft'],
  cloud_base: ['m', 'ft'],
};

/**
 * Unit label for a variable: the API's, else the usual one for the unit system.
 * @param {Record<string, string>} units Unit labels from the API response
 * @param {string} variable
 * @param {'metric' | 'imperial'} system
 */
export function unitFor(units, variable, system) {
  if (units[variable]) return units[variable];
  const f = FALLBACK_UNITS[variable];
  return f ? f[system === 'imperial' ? 1 : 0] : '';
}
