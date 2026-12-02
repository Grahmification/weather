// @ts-check
// Leaflet map: base tiles, marker, click handling.

import { DEFAULT_VIEW, LOCATION_ZOOM } from '../core/config.js';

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
 * @param {() => Promise<void>} onLocate "Use my location" button; resolves when done
 */
export function initMap(elementId, onClick, onLocate) {
  map = L.map(elementId, { worldCopyJump: true }).setView(DEFAULT_VIEW.center, DEFAULT_VIEW.zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  map.on('click', (/** @type {any} */ e) => {
    const { lat, lng } = e.latlng.wrap();
    onClick(lat, lng);
  });

  addRecenterButton(map, () =>
    marker
      ? { center: [marker.getLatLng().lat, marker.getLatLng().lng], zoom: LOCATION_ZOOM }
      : { center: DEFAULT_VIEW.center, zoom: DEFAULT_VIEW.zoom }, onLocate);
  compactAttribution(map);
}

/**
 * Trim the attribution box: drop Leaflet's own credit (optional), and on narrow screens
 * collapse the required credits behind an (i) button that toggles them (CSS does the hiding).
 * @param {any} target Leaflet map
 */
export function compactAttribution(target) {
  target.attributionControl.setPrefix(false);
  const Control = L.Control.extend({
    options: { position: 'bottomright' },
    onAdd() {
      const btn = L.DomUtil.create('button', 'attrib-toggle');
      btn.type = 'button';
      btn.textContent = 'i';
      btn.setAttribute('aria-label', 'Map credits');
      btn.setAttribute('aria-expanded', 'false');
      L.DomEvent.disableClickPropagation(btn);
      btn.addEventListener('click', () => {
        const open = target.getContainer().classList.toggle('attrib-open');
        btn.setAttribute('aria-expanded', String(open));
      });
      return btn;
    },
  });
  new Control().addTo(target);
}

/** Map pin, the same shape as the location marker: "back to my point". */
const RECENTER_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" ' +
  'stroke-linejoin="round" aria-hidden="true"><path d="M8 15s-5-5.1-5-8.6a5 5 0 0 1 10 0C13 9.9 8 15 8 15z"/>' +
  '<circle cx="8" cy="6.4" r="1.7"/></svg>';

/** Crosshair, the usual "find me" symbol. */
const LOCATE_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" ' +
  'stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="4.5"/>' +
  '<path d="M8 1v2.5M8 12.5V15M1 8h2.5M12.5 8H15"/><circle cx="8" cy="8" r="1.2" fill="currentColor" stroke="none"/></svg>';

/**
 * Icon buttons under the zoom buttons: recenter (back to the home view) and, if onLocate is
 * given, "Use my location". Call after the map is created so they stack below the zoom control.
 * @param {any} target Leaflet map
 * @param {() => { center: [number, number], zoom: number }} getHome
 * @param {() => Promise<void>} [onLocate] Resolves when done; the button is disabled meanwhile
 */
export function addRecenterButton(target, getHome, onLocate) {
  const Control = L.Control.extend({
    options: { position: 'topleft' },
    onAdd() {
      const bar = L.DomUtil.create('div', 'leaflet-bar recenter-control');
      L.DomEvent.disableClickPropagation(bar);
      barButton(bar, 'Recenter map', RECENTER_ICON, () => {
        const { center, zoom } = getHome();
        target.setView(center, zoom);
      });
      if (onLocate) {
        let busy = false;
        const btn = barButton(bar, 'Use my location', LOCATE_ICON, async () => {
          if (busy) return;
          busy = true;
          btn.classList.add('leaflet-disabled');
          btn.setAttribute('aria-disabled', 'true');
          try {
            await onLocate();
          } finally {
            busy = false;
            btn.classList.remove('leaflet-disabled');
            btn.removeAttribute('aria-disabled');
          }
        });
      }
      return bar;
    },
  });
  new Control().addTo(target);
}

/**
 * One icon button in a Leaflet bar.
 * @param {HTMLElement} bar
 * @param {string} label
 * @param {string} icon SVG markup
 * @param {() => void} onClick
 * @returns {HTMLAnchorElement}
 */
function barButton(bar, label, icon, onClick) {
  const btn = L.DomUtil.create('a', 'recenter-btn', bar);
  btn.href = '#';
  btn.setAttribute('role', 'button');
  btn.title = label;
  btn.setAttribute('aria-label', label);
  btn.innerHTML = icon;
  L.DomEvent.on(btn, 'click', (/** @type {Event} */ e) => {
    L.DomEvent.preventDefault(e);
    onClick();
  });
  return btn;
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
 */
export function setGridCells(cells) {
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
