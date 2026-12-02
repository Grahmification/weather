// @ts-check
// Model grid cell outlines. Each model's grid is regular in its own projection, so a cell is a
// square there; we convert its corners back to lat/lon. That's why regional cells look rotated.
// Background and how the parameters were checked: docs/model-grids.md.

/** @typedef {import('../core/config.js').GridDef} GridDef */
/** @typedef {[number, number]} LatLon */
/** @typedef {[number, number, number]} Vec */

const RAD = Math.PI / 180;
const EARTH_RADIUS = 6371229; // the sphere the NOAA Lambert grids use (metres)
const EDGE_STEPS = 4; // points per cell edge, so edges follow the projection

/**
 * Outline of the grid cell centred on (lat, lon) (the API's reported cell centre).
 * @param {GridDef} grid
 * @param {number} lat
 * @param {number} lon
 * @returns {LatLon[]}
 */
export function cellPolygon(grid, lat, lon) {
  if (grid.type === 'latlon') {
    const a = grid.dlat / 2;
    const b = grid.dlon / 2;
    return [[lat - a, lon - b], [lat - a, lon + b], [lat + a, lon + b], [lat + a, lon - b]];
  }
  const proj = grid.type === 'rotated' ? rotated(grid.pole) : lambert(grid.lat1, grid.lon0);
  const [cx, cy] = proj.forward(lat, lon);
  const h = grid.d / 2;
  /** @type {[number, number][]} */
  const corners = [[cx - h, cy - h], [cx + h, cy - h], [cx + h, cy + h], [cx - h, cy + h]];
  /** @type {LatLon[]} */
  const out = [];
  corners.forEach(([x0, y0], i) => {
    const [x1, y1] = corners[(i + 1) % 4];
    for (let s = 0; s < EDGE_STEPS; s++) {
      const t = s / EDGE_STEPS;
      out.push(proj.inverse(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t));
    }
  });
  return out;
}

/** @param {number} lat @param {number} lon @returns {Vec} */
function vec(lat, lon) {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD)];
}

/** @param {Vec} a @param {Vec} b */
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** @param {Vec} v @returns {LatLon} */
const toLatLon = (v) => [Math.asin(Math.max(-1, Math.min(1, v[2]))) / RAD, Math.atan2(v[1], v[0]) / RAD];

/**
 * Rotated lat/lon. x = rotated longitude, y = rotated latitude (degrees). The direction of x
 * doesn't matter here: cells are squares centred on a grid point either way.
 * @param {LatLon} pole The grid's north pole in geographic coordinates
 */
function rotated(pole) {
  const p = vec(pole[0], pole[1]);
  // e1: towards the geographic north pole, perpendicular to p; e2 completes the basis.
  /** @type {Vec} */
  let e1 = [-p[2] * p[0], -p[2] * p[1], 1 - p[2] * p[2]];
  const m = Math.hypot(...e1);
  e1 = [e1[0] / m, e1[1] / m, e1[2] / m];
  /** @type {Vec} */
  const e2 = [p[1] * e1[2] - p[2] * e1[1], p[2] * e1[0] - p[0] * e1[2], p[0] * e1[1] - p[1] * e1[0]];
  return {
    /** @param {number} lat @param {number} lon @returns {[number, number]} */
    forward(lat, lon) {
      const v = vec(lat, lon);
      return [Math.atan2(dot(v, e2), -dot(v, e1)) / RAD, Math.asin(dot(v, p)) / RAD];
    },
    /** @param {number} x @param {number} y @returns {LatLon} */
    inverse(x, y) {
      const cy = Math.cos(y * RAD);
      const a = cy * Math.cos(x * RAD);
      const b = cy * Math.sin(x * RAD);
      const c = Math.sin(y * RAD);
      return toLatLon([-a * e1[0] + b * e2[0] + c * p[0], -a * e1[1] + b * e2[1] + c * p[1], -a * e1[2] + b * e2[2] + c * p[2]]);
    },
  };
}

/**
 * Lambert conformal conic on a sphere, tangent at lat1 (one standard parallel). Metres, with the
 * cone's apex at (0, 0); only differences matter, so no false origin is needed.
 * @param {number} lat1
 * @param {number} lon0
 */
function lambert(lat1, lon0) {
  const n = Math.sin(lat1 * RAD);
  const F = (Math.cos(lat1 * RAD) * Math.tan(Math.PI / 4 + (lat1 * RAD) / 2) ** n) / n;
  return {
    /** @param {number} lat @param {number} lon @returns {[number, number]} */
    forward(lat, lon) {
      const rho = (EARTH_RADIUS * F) / Math.tan(Math.PI / 4 + (lat * RAD) / 2) ** n;
      const theta = n * (lon - lon0) * RAD;
      return [rho * Math.sin(theta), -rho * Math.cos(theta)];
    },
    /** @param {number} x @param {number} y @returns {LatLon} */
    inverse(x, y) {
      const rho = Math.sign(n) * Math.hypot(x, y);
      const theta = Math.atan2(x, -y);
      const lat = 2 * Math.atan((EARTH_RADIUS * F / rho) ** (1 / n)) - Math.PI / 2;
      return [lat / RAD, lon0 + theta / n / RAD];
    },
  };
}
