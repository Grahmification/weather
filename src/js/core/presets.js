// @ts-check
// Saved location presets: localStorage storage, default location, export/import.

const KEY = 'wx.presets';

/**
 * @typedef {Object} Preset
 * @property {string} id
 * @property {string} name
 * @property {number} lat
 * @property {number} lon
 *
 * @typedef {Object} PresetStore
 * @property {Preset[]} presets
 * @property {string | null} defaultId
 */

/** @returns {PresetStore} */
function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && Array.isArray(raw.presets)) {
      const presets = raw.presets.filter(isValidPreset);
      const defaultId = presets.some((p) => p.id === raw.defaultId) ? raw.defaultId : null;
      return { presets, defaultId };
    }
  } catch {
    // fall through
  }
  return { presets: [], defaultId: null };
}

const store = load();

/** @type {Set<() => void>} */
const listeners = new Set();

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // ignore
  }
  listeners.forEach((fn) => fn());
}

/** @param {() => void} fn */
export function onPresetsChange(fn) {
  listeners.add(fn);
}

/** @param {any} p */
function isValidPreset(p) {
  return (
    p &&
    typeof p.id === 'string' &&
    typeof p.name === 'string' &&
    p.name.trim() !== '' &&
    typeof p.lat === 'number' &&
    typeof p.lon === 'number' &&
    p.lat >= -90 &&
    p.lat <= 90 &&
    p.lon >= -180 &&
    p.lon <= 180
  );
}

function newId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/** @returns {Preset[]} */
export function listPresets() {
  return store.presets.slice();
}

export function getDefaultPreset() {
  return store.presets.find((p) => p.id === store.defaultId) || null;
}

/**
 * @param {string} name
 * @param {number} lat
 * @param {number} lon
 */
export function addPreset(name, lat, lon) {
  const p = { id: newId(), name: name.trim(), lat: round(lat), lon: round(lon) };
  store.presets.push(p);
  persist();
  return p;
}

/**
 * @param {string} id
 * @param {string} name
 */
export function renamePreset(id, name) {
  const p = store.presets.find((x) => x.id === id);
  if (p && name.trim()) {
    p.name = name.trim();
    persist();
  }
}

/** @param {string} id */
export function removePreset(id) {
  store.presets = store.presets.filter((p) => p.id !== id);
  if (store.defaultId === id) store.defaultId = null;
  persist();
}

/**
 * Toggle default: setting the current default again clears it.
 * @param {string} id
 */
export function toggleDefault(id) {
  store.defaultId = store.defaultId === id ? null : id;
  persist();
}

/** Download presets as a JSON file. */
export function exportPresets() {
  const payload = {
    format: 'wx-presets',
    version: 1,
    defaultId: store.defaultId,
    presets: store.presets,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'weather-presets.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Import presets from JSON text. Merges, skipping entries at the same coordinates as an
 * existing preset. Imported default is applied only if there is no current default.
 * @param {string} text
 * @returns {{ added: number, skipped: number }}
 */
export function importPresets(text) {
  /** @type {any} */
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  const incoming = Array.isArray(data) ? data : data && data.presets;
  if (!Array.isArray(incoming)) throw new Error('No presets found in that file.');

  let added = 0;
  let skipped = 0;
  for (const raw of incoming) {
    const candidate = { ...raw, id: typeof raw?.id === 'string' ? raw.id : newId() };
    if (!isValidPreset(candidate)) {
      skipped++;
      continue;
    }
    const dup = store.presets.some((p) => p.lat === round(candidate.lat) && p.lon === round(candidate.lon));
    if (dup) {
      skipped++;
      continue;
    }
    const idTaken = store.presets.some((p) => p.id === candidate.id);
    const p = {
      id: idTaken ? newId() : candidate.id,
      name: String(candidate.name).trim().slice(0, 100),
      lat: round(candidate.lat),
      lon: round(candidate.lon),
    };
    store.presets.push(p);
    if (!store.defaultId && data && data.defaultId === raw.id) store.defaultId = p.id;
    added++;
  }
  persist();
  return { added, skipped };
}

/** @param {number} v */
function round(v) {
  return Math.round(v * 1e4) / 1e4;
}
