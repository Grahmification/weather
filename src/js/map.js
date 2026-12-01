// @ts-check
// Leaflet map: base tiles, marker, click handling.

import { DEFAULT_VIEW, LOCATION_ZOOM } from './config.js';

const L = /** @type {any} */ (window).L;

/** @type {any} */
let map;
/** @type {any} */
let marker = null;
/** @type {any} Grid cell outlines (layer group), created on first use */
let cellLayer = null;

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

/**
 * @typedef {Object} CellShape
 * @property {[number, number][]} polygon
 * @property {string} color
 * @property {string} label  Tooltip text
 */

/**
 * Draw model grid cells (replacing any drawn before). Pass [] to clear.
 * @param {CellShape[]} cells
 * @param {boolean} [fit] Zoom so every cell is in view
 */
export function setGridCells(cells, fit = false) {
  if (!cellLayer) cellLayer = L.featureGroup().addTo(map);
  cellLayer.clearLayers();
  // Biggest first, so smaller cells stay on top where you can hover them.
  const sorted = cells
    .map((c) => ({ c, size: L.latLngBounds(c.polygon).getNorthEast().distanceTo(L.latLngBounds(c.polygon).getSouthWest()) }))
    .sort((a, b) => b.size - a.size);
  for (const { c } of sorted) {
    L.polygon(c.polygon, { color: c.color, weight: 2, fillColor: c.color, fillOpacity: 0.08 })
      .bindTooltip(c.label, { sticky: true })
      .addTo(cellLayer);
  }
  if (fit && cells.length) map.fitBounds(cellLayer.getBounds(), { padding: [24, 24], maxZoom: 13 });
}

/**
 * Checkbox in the map corner for showing model grid cells.
 * @param {boolean} checked
 * @param {(on: boolean) => void} onChange
 */
export function addGridCellToggle(checked, onChange) {
  const Control = L.Control.extend({
    options: { position: 'topright' },
    onAdd() {
      const label = L.DomUtil.create('label', 'leaflet-bar map-toggle');
      label.title = 'Outline the grid cell each ticked model uses for this point';
      const box = L.DomUtil.create('input', '', label);
      box.type = 'checkbox';
      box.checked = checked;
      label.append(' Grid cells');
      L.DomEvent.disableClickPropagation(label);
      box.addEventListener('change', () => onChange(box.checked));
      return label;
    },
  });
  new Control().addTo(map);
}
