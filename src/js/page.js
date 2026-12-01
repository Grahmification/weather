// @ts-check
// Page building blocks shared by the comparison, detail, ensemble and map pages:
// element lookup, the status line, units / range controls, the location header, and links between pages.

import { RANGES } from './config.js';
import { settings, saveSettings } from './settings.js';
import { fmtCoords } from './format.js';

/** @typedef {import('./settings.js').Location} Location */

/** @param {string} id */
export const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/**
 * Small segmented button group.
 * @param {[string, string][]} options  [value, label]
 * @param {string} current
 * @param {(value: string) => void} onChange
 * @param {string} ariaLabel
 */
export function segmented(options, current, onChange, ariaLabel) {
  const group = document.createElement('div');
  group.className = 'segmented';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', ariaLabel);
  for (const [value, label] of options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('aria-pressed', String(value === current));
    b.addEventListener('click', () => {
      if (value !== current) onChange(value);
    });
    group.append(b);
  }
  return group;
}

/**
 * Small badge (range, resolution, tier…).
 * @param {string} text
 */
export function badge(text) {
  const b = document.createElement('span');
  b.className = 'model-badge';
  b.textContent = text;
  return b;
}

/**
 * Show a message in the #status line (hidden when empty). Errors get a Retry button when `onRetry` is given.
 * @param {string} msg
 * @param {{ error?: boolean, onRetry?: () => void }} [opts]
 */
export function setStatus(msg, { error = false, onRetry } = {}) {
  const el = $('status');
  el.replaceChildren();
  el.hidden = !msg;
  el.classList.toggle('error', error);
  if (!msg) return;
  el.append(document.createTextNode(msg));
  if (error && onRetry) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Retry';
    retry.addEventListener('click', onRetry);
    el.append(' ', retry);
  }
}

/**
 * Metric / Imperial toggle in #units-control. Saves the choice, then calls onChange (to reload).
 * @param {() => void} onChange
 */
export function renderUnits(onChange) {
  const group = segmented(
    [
      ['metric', 'Metric'],
      ['imperial', 'Imperial'],
    ],
    settings.units,
    (v) => {
      saveSettings({ units: /** @type {'metric' | 'imperial'} */ (v) });
      renderUnits(onChange);
      onChange();
    },
    'Units',
  );
  // Phones show the short label (°C / °F) to keep the top bar on one row.
  const short = ['°C', '°F'];
  group.querySelectorAll('button').forEach((b, i) => {
    const long = b.textContent || '';
    const longEl = document.createElement('span');
    longEl.className = 'label-long';
    longEl.textContent = long;
    const shortEl = document.createElement('span');
    shortEl.className = 'label-short';
    shortEl.textContent = short[i];
    b.replaceChildren(longEl, shortEl);
    b.setAttribute('aria-label', long);
  });
  $('units-control').replaceChildren(group);
}

/**
 * Range control in #range-control for pages that show a model's whole run: 2/5/10 days (those
 * shorter than the data) plus "All (x days)". The choice is saved under `key`.
 * @param {number} hours Hours of data available
 * @param {'detailRange' | 'ensembleRange'} key
 * @param {() => void} onChange
 */
export function renderRangeAll(hours, key, onChange) {
  const totalDays = hours / 24;
  /** @type {[string, string][]} */
  const options = RANGES.filter((d) => d < totalDays).map((d) => [String(d), `${d} days`]);
  options.push(['all', `All (${Math.round(totalDays * 10) / 10} days)`]);
  const current = options.some(([v]) => v === settings[key]) ? settings[key] : 'all';
  $('range-control').replaceChildren(
    segmented(
      options,
      current,
      (v) => {
        saveSettings({ [key]: v });
        renderRangeAll(hours, key, onChange);
        onChange();
      },
      'Forecast range',
    ),
  );
}

/**
 * Hours to show for a saved range ('all' or a number of days).
 * @param {number} total Hours available
 * @param {string} range
 */
export function rangeHours(total, range) {
  return range === 'all' ? total : Math.min(total, Number(range) * 24);
}

/**
 * Location header: #loc-name and #loc-meta (coordinates, plus grid elevation and time zone once loaded).
 * @param {Location} loc
 * @param {{ elevation: number, tzAbbr: string } | null} data
 */
export function renderPlace(loc, data) {
  $('loc-name').textContent = loc.name || 'Dropped pin'; // the coordinates are on the line below
  const meta = [fmtCoords(loc.lat, loc.lon)];
  if (data) meta.push(`grid elevation ${Math.round(data.elevation)} m`, `times in ${data.tzAbbr}`);
  $('loc-meta').textContent = meta.join(' · ');
}

/**
 * (?)/(i) tip: hover and focus open it via CSS; a tap on the button toggles it for touch screens,
 * and a tap elsewhere or Escape closes it.
 * @param {HTMLElement} tip The .info-tip element
 */
export function initInfoTip(tip) {
  tip.querySelector('button')?.addEventListener('click', () => tip.classList.toggle('open'));
  document.addEventListener('click', (e) => {
    if (!e.composedPath().includes(tip)) tip.classList.remove('open');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') tip.classList.remove('open');
  });
}

/**
 * Link to a page of the site at a location, e.g. pageHref('model.html', loc, { model: 'gfs_global' }).
 * @param {string} page './' for the comparison page
 * @param {{ lat: number, lon: number, name?: string }} loc
 * @param {Record<string, string>} [extra] Leading query parameters
 */
export function pageHref(page, loc, extra = {}) {
  const q = new URLSearchParams({ ...extra, lat: loc.lat.toFixed(4), lon: loc.lon.toFixed(4) });
  if (loc.name) q.set('name', loc.name);
  return `${page}?${q}`;
}

/**
 * Guard against out-of-order responses: each call starts a request and returns a function that
 * says whether it's still the latest one.
 */
export function latestRequest() {
  let n = 0;
  return () => {
    const id = ++n;
    return () => id === n;
  };
}
