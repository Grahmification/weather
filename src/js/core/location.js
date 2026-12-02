// @ts-check
// Location sources: URL params, browser geolocation, place search box.

import { searchPlaces } from '../data/api.js';

/**
 * @typedef {import('./settings.js').Location} Location
 */

/**
 * Read ?lat=&lon=&name= from the URL.
 * @returns {Location | null}
 */
export function locationFromUrl() {
  const p = new URLSearchParams(location.search);
  const lat = Number(p.get('lat'));
  const lon = Number(p.get('lon'));
  if (!p.has('lat') || !p.has('lon') || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon, name: (p.get('name') || '').slice(0, 100) };
}

/**
 * Write the current location to the URL without adding history entries.
 * @param {Location} loc
 * @param {boolean} includeName
 */
export function writeUrl(loc, includeName) {
  const p = new URLSearchParams();
  p.set('lat', loc.lat.toFixed(4));
  p.set('lon', loc.lon.toFixed(4));
  if (includeName && loc.name) p.set('name', loc.name);
  history.replaceState(null, '', `${location.pathname}?${p}`);
}

/**
 * Ask the browser for the user's position.
 * @returns {Promise<{ lat: number, lon: number }>}
 */
export function getBrowserLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation is not supported by this browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      (err) => {
        const msg =
          err.code === err.PERMISSION_DENIED
            ? 'Location permission was denied.'
            : 'Could not determine your location.';
        reject(new Error(msg));
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 5 * 60 * 1000 },
    );
  });
}

/**
 * Wire up the search box with debounced suggestions.
 * @param {HTMLInputElement} input
 * @param {HTMLUListElement} list
 * @param {(loc: Location) => void} onPick
 */
export function initSearch(input, list, onPick) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @type {AbortController | null} */
  let inflight = null;
  /** @type {import('../data/api.js').Place[]} */
  let results = [];
  let active = -1;

  const close = () => {
    list.hidden = true;
    list.replaceChildren();
    input.setAttribute('aria-expanded', 'false');
    active = -1;
  };

  /** @param {import('../data/api.js').Place} r */
  const pick = (r) => {
    close();
    input.value = '';
    input.blur();
    onPick({ lat: r.lat, lon: r.lon, name: r.name });
  };

  const render = () => {
    list.replaceChildren();
    if (!results.length) {
      const li = document.createElement('li');
      li.className = 'search-empty';
      li.textContent = 'No places found';
      list.append(li);
    }
    results.forEach((r, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.id = `search-opt-${i}`;
      li.className = i === active ? 'active' : '';
      const name = document.createElement('span');
      name.textContent = r.name;
      const detail = document.createElement('small');
      detail.textContent = r.detail;
      li.append(name, detail);
      li.addEventListener('mousedown', (e) => {
        e.preventDefault(); // keep focus so blur doesn't close before click
        pick(r);
      });
      list.append(li);
    });
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (active >= 0) input.setAttribute('aria-activedescendant', `search-opt-${active}`);
    else input.removeAttribute('aria-activedescendant');
  };

  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) {
      close();
      return;
    }
    timer = setTimeout(async () => {
      inflight?.abort();
      inflight = new AbortController();
      try {
        results = await searchPlaces(q, inflight.signal);
        active = results.length ? 0 : -1;
        render();
      } catch (e) {
        if (/** @type {Error} */ (e).name !== 'AbortError') close();
      }
    }, 250);
  });

  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!results.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
      render();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (results[active]) pick(results[active]);
    } else if (e.key === 'Escape') {
      close();
    }
  });

  input.addEventListener('blur', () => setTimeout(close, 100));
}
