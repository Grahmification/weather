// @ts-check
// Model run age: one set of rules for the comparison sidebar badges and the detail page header.

import { fmtDateTime } from './format.js';

/** @typedef {import('../data/api.js').RunInfo} RunInfo */

/**
 * Run state from the latest run's times.
 * fill: how far we are from this run's publication to the next one's (0–1).
 * stale: no newer run for two update intervals plus a typical publishing delay ("may be out of date").
 * overdue: not stale, but the next run is over an hour late.
 * @param {RunInfo} r
 */
export function runState(r) {
  const now = Date.now() / 1000;
  const sincePublished = now - r.available;
  const stale = now - r.init > 2 * r.interval + 6 * 3600;
  const overdue = !stale && sincePublished > r.interval + 3600;
  return { now, fill: Math.min(1, Math.max(0, sincePublished / r.interval)), overdue, stale };
}

/**
 * Unix seconds -> pseudo-UTC ms in the location's time zone (for the fmt* helpers).
 * @param {number} t
 * @param {number} utcOffset Seconds
 */
export function localMs(t, utcOffset) {
  return (t + utcOffset) * 1000;
}

/**
 * Run start, e.g. "Sun Nov 29, 5pm PST (00 UTC)".
 * @param {RunInfo} r
 * @param {number} utcOffset Seconds
 * @param {string} tz Time zone abbreviation
 */
export function fmtRunStart(r, utcOffset, tz) {
  const utcHour = String(new Date(r.init * 1000).getUTCHours()).padStart(2, '0');
  return `${fmtDateTime(localMs(r.init, utcOffset))} ${tz} (${utcHour} UTC)`;
}
