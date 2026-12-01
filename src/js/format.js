// @ts-check
// Time and value formatting helpers.
//
// Open-Meteo returns times as local wall-clock strings for the location ("2026-11-29T14:00",
// with timezone=auto). We treat these as if they were UTC ("pseudo-UTC" milliseconds) so all
// formatting with getUTC* methods shows the location's local time regardless of the viewer's
// own time zone. No date library needed.

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Local time string -> pseudo-UTC milliseconds.
 * @param {string} t e.g. "2026-11-29T14:00"
 */
export function toMs(t) {
  return Date.parse(t + ':00Z');
}

/**
 * Current location-local time as an hour string comparable with API times.
 * @param {number} utcOffsetSeconds
 */
export function nowLocalHour(utcOffsetSeconds) {
  return new Date(Date.now() + utcOffsetSeconds * 1000).toISOString().slice(0, 13) + ':00';
}

/**
 * 12-hour clock label, e.g. "6pm", "12am".
 * @param {number} ms
 */
export function fmtHour(ms) {
  const h = new Date(ms).getUTCHours();
  return `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;
}

/**
 * 12-hour clock with minutes, e.g. "3:26am".
 * @param {number} ms
 */
export function fmtClock(ms) {
  const d = new Date(ms);
  const h = d.getUTCHours();
  return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
}

/**
 * Rough age, e.g. "45 min", "7 h", "2 days".
 * @param {number} seconds
 */
export function fmtAge(seconds) {
  const min = Math.max(0, Math.round(seconds / 60));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} days`;
}

/** Compact age for badges: "45m", "5h", "3d". @param {number} seconds */
export function fmtAgeShort(seconds) {
  const min = Math.max(0, Math.round(seconds / 60));
  if (min < 60) return `${min}m`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

/** @param {number} ms  e.g. "Mon" */
export function fmtWeekday(ms) {
  return WEEKDAYS[new Date(ms).getUTCDay()];
}

/** @param {number} ms  e.g. "Nov 30" */
export function fmtMonthDay(ms) {
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** @param {number} ms  e.g. "Mon Nov 30, 2pm" */
export function fmtDateTime(ms) {
  return `${fmtWeekday(ms)} ${fmtMonthDay(ms)}, ${fmtHour(ms)}`;
}

/** @param {number} ms */
export function isMidnight(ms) {
  return new Date(ms).getUTCHours() === 0;
}

/**
 * Format a number with a fixed number of decimals, or an em dash for missing values.
 * @param {number | null | undefined} v
 * @param {number} [decimals]
 */
export function num(v, decimals = 0) {
  if (v === null || v === undefined || Number.isNaN(v)) return '–';
  const s = v.toFixed(decimals);
  return s === '-0' || /^-0\.0+$/.test(s) ? s.slice(1) : s;
}

/**
 * Coordinates for display, e.g. "49.281, -123.120".
 * @param {number} lat
 * @param {number} lon
 */
export function fmtCoords(lat, lon) {
  return `${lat.toFixed(3)}, ${lon.toFixed(3)}`;
}
