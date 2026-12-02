// @ts-check
// Pixel scan of loaded map tiles: is anything drawn (or left transparent) in the part of a
// layer that's on screen? Used to tell "nothing here" apart from "not loaded yet".
// Tiles must be CORS-readable (requested with crossOrigin), or the scan gives up (null).

const CELL = 8; // tiles are summarised as a grid of CELL x CELL pixel blocks
const ALPHA_MIN = 128; // data styles are 0 or 255; the coverage mask has soft edges

/** @type {WeakMap<HTMLImageElement, { n: number, drawn: Uint8Array, clear: Uint8Array }>} */
const tileGrids = new WeakMap();
/** @type {CanvasRenderingContext2D | null} */
let scanCtx = null;

/**
 * Per-block summary of a tile: any drawn pixel / any transparent pixel. Computed once per tile.
 * @param {HTMLImageElement} img
 */
function tileGrid(img) {
  let grid = tileGrids.get(img);
  if (grid) return grid;
  const size = img.naturalWidth;
  const n = Math.ceil(size / CELL);
  if (!scanCtx) {
    const canvas = document.createElement('canvas');
    scanCtx = canvas.getContext('2d', { willReadFrequently: true });
  }
  const ctx = /** @type {CanvasRenderingContext2D} */ (scanCtx);
  ctx.canvas.width = size;
  ctx.canvas.height = img.naturalHeight;
  ctx.clearRect(0, 0, size, img.naturalHeight);
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, size, img.naturalHeight).data; // throws if not CORS-readable
  const drawn = new Uint8Array(n * n);
  const clear = new Uint8Array(n * n);
  for (let y = 0; y < img.naturalHeight; y++) {
    const row = Math.floor(y / CELL) * n;
    for (let x = 0; x < size; x++) {
      const cell = row + Math.floor(x / CELL);
      if (data[(y * size + x) * 4 + 3] >= ALPHA_MIN) drawn[cell] = 1;
      else clear[cell] = 1;
    }
  }
  grid = { n, drawn, clear };
  tileGrids.set(img, grid);
  return grid;
}

/**
 * Whether the loaded tiles of these layers draw anything (and leave anything transparent)
 * inside the map's viewport. Null if there's nothing to go on (no tiles in view, or the
 * pixels can't be read).
 * @param {any[]} layers Leaflet tile layers
 * @param {HTMLElement} container Map container
 * @returns {{ drawn: boolean, clear: boolean } | null}
 */
export function scanVisible(layers, container) {
  const view = container.getBoundingClientRect();
  let drawn = false;
  let clear = false;
  let seen = 0;
  try {
    for (const layer of layers) {
      const root = layer.getContainer?.();
      if (!root) continue;
      for (const img of /** @type {NodeListOf<HTMLImageElement>} */ (root.querySelectorAll('img.leaflet-tile-loaded'))) {
        const r = img.getBoundingClientRect();
        const left = Math.max(r.left, view.left);
        const right = Math.min(r.right, view.right);
        const top = Math.max(r.top, view.top);
        const bottom = Math.min(r.bottom, view.bottom);
        if (right <= left || bottom <= top || !img.naturalWidth) continue;
        seen++;
        const grid = tileGrid(img);
        // Viewport part of the tile, in grid cells.
        const scale = grid.n / r.width;
        const x0 = Math.max(0, Math.floor((left - r.left) * scale));
        const x1 = Math.min(grid.n, Math.ceil((right - r.left) * scale));
        const y0 = Math.max(0, Math.floor((top - r.top) * scale));
        const y1 = Math.min(grid.n, Math.ceil((bottom - r.top) * scale));
        for (let y = y0; y < y1 && !(drawn && clear); y++) {
          for (let x = x0; x < x1; x++) {
            drawn ||= grid.drawn[y * grid.n + x] === 1;
            clear ||= grid.clear[y * grid.n + x] === 1;
          }
        }
        if (drawn && clear) return { drawn, clear };
      }
    }
  } catch {
    return null; // tainted canvas: tile wasn't served with CORS headers
  }
  return seen ? { drawn, clear } : null;
}
