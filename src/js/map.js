// @ts-check
// Leaflet map: base tiles, marker, click handling.

import { DEFAULT_VIEW, LOCATION_ZOOM } from './config.js';

const L = /** @type {any} */ (window).L;

/** @type {any} */
let map;
/** @type {any} */
let marker = null;

/**
 * @param {string} elementId
 * @param {(lat: number, lon: number) => void} onClick
 */
export function initMap(elementId, onClick) {
  map = L.map(elementId, { worldCopyJump: true }).setView(DEFAULT_VIEW.center, DEFAULT_VIEW.zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  map.on('click', (/** @type {any} */ e) => {
    const { lat, lng } = e.latlng.wrap();
    onClick(lat, lng);
  });
}

/**
 * Place the marker; optionally pan/zoom to it.
 * @param {number} lat
 * @param {number} lon
 * @param {boolean} pan
 */
export function setMarker(lat, lon, pan) {
  if (!marker) marker = L.marker([lat, lon], { keyboard: false }).addTo(map);
  else marker.setLatLng([lat, lon]);
  if (pan) map.setView([lat, lon], Math.max(map.getZoom(), LOCATION_ZOOM));
}

/** Call after layout changes so Leaflet recomputes its size. */
export function refreshMapSize() {
  if (map) map.invalidateSize();
}
