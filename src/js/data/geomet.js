// @ts-check
// MSC GeoMet (Environment and Climate Change Canada) WMS layers for the map page:
// layer definitions, time dimensions from GetCapabilities, and flicker-free time frames.
// Verified 2026-11-30: one layer per GetMap request (comma lists are rejected), no combined
// rain/snow radar layer exists, CORS open,
// tiles and capabilities cached for 6 min, unknown times return an XML error (blank tile).

const L = /** @type {any} */ (window).L;

export const WMS_URL = 'https://geo.weather.gc.ca/geomet';
// Short form for the map's attribution box; the Layers panel's (?) tip spells it out in full.
export const ATTRIBUTION =
  '&copy; <a href="https://eccc-msc.github.io/open-data/licence/readme_en/" title="Environment and Climate Change Canada">ECCC</a>';

/**
 * @typedef {Object} WmsPart  One WMS layer
 * @property {string} name
 * @property {string} style
 *
 * @typedef {Object} OverlayDef
 * @property {string} key
 * @property {string} label
 * @property {string} source     Shown under the label, e.g. "Radar · last 3 h"
 * @property {WmsPart[]} parts   Drawn together at the same time
 * @property {string} timesFrom  Layer whose GetCapabilities gives the times for all parts
 * @property {boolean} hourly    Model layer (snaps to the nearest hour inside the radar period)
 * @property {string} [model]    Model name for model layers, e.g. "HRDPS" (shown with the run time)
 * @property {string} [coverage] Radar: inverted coverage layer (greys out areas without radar)
 * @property {string} [emptyText] Blank means "none": the legend shows this instead of its colour
 *   bar when nothing is drawn in view
 * @property {number} zIndex     Stacking order within the overlay pane
 * @property {Legend} [legend]   Colour bar drawn by the page (GeoMet's legend images are too tall)
 *
 * @typedef {Object} Legend
 * @property {string} title
 * @property {string[]} [colors]  Discrete: one colour per bin, low to high
 * @property {number[]} [bounds]  Discrete: lower edge of each bin (the last bin is open-ended)
 * @property {[number, string][]} [stops] Continuous: [value, colour] gradient stops, low to high
 * @property {number[]} [labels]  Continuous: values to label
 */

// Legend colours were sampled from GeoMet's GetLegendGraphic images (2026-11-30). If GeoMet
// changes a style, re-sample them (or compare against legendUrl()).

/** Radar-Rain_Dis-14colors / Radar-Snow_Dis-14colors (same colours, different bins). */
const RADAR_COLORS = ['#98cbfe', '#0098fe', '#00fe66', '#00cb00', '#009800', '#006600', '#fefe00', '#fecb00', '#fe9800', '#fe6600', '#fe0000', '#fe0298', '#9833cb', '#660098'];

/** Colour-fill layers: one at a time (radio buttons). */
/** @type {OverlayDef[]} */
export const FILL_LAYERS = [
  // Rain and snow are two conversions of the same radar echoes (not complementary), so they're
  // separate choices, like the Rain/Snow toggle on weather.gc.ca.
  {
    key: 'radar-rain',
    label: 'Radar: rain',
    source: 'mm/h · last 3 h, every 6 min',
    parts: [{ name: 'RADAR_1KM_RRAI', style: 'Radar-Rain_Dis-14colors' }],
    timesFrom: 'RADAR_1KM_RRAI',
    coverage: 'RADAR_COVERAGE_RRAI.INV',
    legend: {
      title: 'Radar: rain (mm/h)',
      colors: RADAR_COLORS,
      bounds: [0.1, 1, 2, 4, 8, 12, 16, 24, 32, 50, 64, 100, 125, 200],
    },
    emptyText: 'No precipitation in view',
    hourly: false,
    zIndex: 3,
  },
  {
    key: 'radar-snow',
    label: 'Radar: snow',
    source: 'cm/h · last 3 h, every 6 min',
    parts: [{ name: 'RADAR_1KM_RSNO', style: 'Radar-Snow_Dis-14colors' }],
    timesFrom: 'RADAR_1KM_RSNO',
    coverage: 'RADAR_COVERAGE_RSNO.INV',
    legend: {
      title: 'Radar: snow (cm/h)',
      colors: RADAR_COLORS,
      bounds: [0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 7.5, 10, 20],
    },
    emptyText: 'No precipitation in view',
    hourly: false,
    zIndex: 3,
  },
  {
    key: 'precip',
    label: 'Precipitation rate',
    source: 'HRDPS 2.5 km · hourly to +48 h',
    parts: [{ name: 'HRDPS.CONTINENTAL_RT', style: 'PRECIPPRTMMH' }],
    timesFrom: 'HRDPS.CONTINENTAL_RT',
    legend: {
      title: 'HRDPS precipitation rate (mm/h)',
      colors: ['#00007f', '#0000e7', '#007efd', '#19fce4', '#98fd65', '#fde400', '#fd6500', '#e70000', '#7f0000'],
      bounds: [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 20, 50],
    },
    emptyText: 'No precipitation in view',
    model: 'HRDPS',
    hourly: true,
    zIndex: 2,
  },
  {
    key: 'cloud',
    label: 'Cloud cover',
    source: 'HRDPS 2.5 km · hourly to +48 h',
    parts: [{ name: 'HRDPS.CONTINENTAL_NT', style: 'CLOUD' }],
    timesFrom: 'HRDPS.CONTINENTAL_NT',
    legend: {
      title: 'HRDPS total cloud cover (%)',
      stops: [
        [0, '#1e1e1e'],
        [100, '#f0f0f0'],
      ],
      labels: [0, 25, 50, 75, 100],
    },
    model: 'HRDPS',
    hourly: true,
    zIndex: 2,
  },
  {
    key: 'temp',
    label: 'Temperature (2 m)',
    source: 'HRDPS 2.5 km · hourly to +48 h',
    parts: [{ name: 'HRDPS.CONTINENTAL_TT', style: 'TEMPERATURE-LINEAR' }],
    timesFrom: 'HRDPS.CONTINENTAL_TT',
    legend: {
      title: 'HRDPS temperature (°C)',
      stops: [
        [-40, '#00007f'], [-35, '#0000b4'], [-30, '#0000ec'], [-25, '#003cfc'], [-20, '#008ffd'],
        [-15, '#00e3fd'], [-10, '#33fc86'], [-5, '#77fc86'], [0, '#b7fd46'], [5, '#fbfe03'],
        [10, '#fdbd00'], [15, '#fd7900'], [20, '#fd3200'], [25, '#ee0000'], [30, '#b60000'],
        [35, '#7f0000'], [40, '#560000'],
      ],
      labels: [-40, -30, -20, -10, 0, 10, 20, 30, 40],
    },
    model: 'HRDPS',
    hourly: true,
    zIndex: 2,
  },
];

/** Wind arrows: a checkbox overlay drawn above any fill. */
/** @type {OverlayDef} */
export const WIND_LAYER = {
  key: 'wind',
  label: 'Wind arrows (10 m)',
  source: 'HRDPS 2.5 km · km/h',
  parts: [{ name: 'HRDPS.CONTINENTAL_UU', style: 'WINDARROWKMH' }],
  timesFrom: 'HRDPS.CONTINENTAL_UU',
  model: 'HRDPS',
  hourly: true,
  zIndex: 10,
};

/**
 * @typedef {Object} LayerTimes
 * @property {number[]} times        Valid times (UTC ms), ascending
 * @property {string | null} refTime Model run (ISO) for model layers, else null
 */

/**
 * Read the time (and model run) dimension of one layer from GetCapabilities.
 * @param {string} layer
 * @returns {Promise<LayerTimes>}
 */
export async function fetchLayerTimes(layer) {
  const params = new URLSearchParams({ service: 'WMS', version: '1.3.0', request: 'GetCapabilities', layer });
  const res = await fetch(`${WMS_URL}?${params}`);
  if (!res.ok) throw new Error(`GeoMet returned HTTP ${res.status}`);
  const xml = new DOMParser().parseFromString(await res.text(), 'text/xml');
  /** @param {string} name */
  const dim = (name) => xml.querySelector(`Dimension[name="${name}"]`);
  const time = dim('time');
  if (!time) throw new Error(`GeoMet has no time information for ${layer}`);
  const ref = dim('reference_time');
  return { times: parseTimes(time.textContent || ''), refTime: ref ? ref.getAttribute('default') : null };
}

/**
 * Expand a WMS time dimension: "start/end/PT6M" intervals and/or comma-separated times.
 * @param {string} text
 * @returns {number[]}
 */
export function parseTimes(text) {
  /** @type {number[]} */
  const out = [];
  for (const item of text.trim().split(',')) {
    const [a, b, p] = item.trim().split('/');
    if (!b) {
      const t = Date.parse(a);
      if (Number.isFinite(t)) out.push(t);
      continue;
    }
    const start = Date.parse(a);
    const end = Date.parse(b);
    const step = parsePeriod(p || '');
    if (!Number.isFinite(start) || !Number.isFinite(end) || !step) continue;
    for (let t = start; t <= end && out.length < 5000; t += step) out.push(t);
  }
  return [...new Set(out)].sort((x, y) => x - y);
}

/** ISO 8601 duration (days/hours/minutes/seconds) to ms, or 0. */
function parsePeriod(/** @type {string} */ p) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(p);
  if (!m) return 0;
  const [, d, h, min, s] = m.map((x) => Number(x || 0));
  return (((d * 24 + h) * 60 + min) * 60 + s) * 1000;
}

/** GeoMet's own legend image for one WMS layer/style (reference for the colour bars). */
export function legendUrl(/** @type {WmsPart} */ part) {
  const params = new URLSearchParams({
    service: 'WMS',
    version: '1.3.0',
    request: 'GetLegendGraphic',
    sld_version: '1.1.0',
    layer: part.name,
    style: part.style,
    format: 'image/png',
    lang: 'en',
  });
  return `${WMS_URL}?${params}`;
}

/**
 * Plain (untimed) WMS tile layer, e.g. the radar coverage mask (latest time).
 * @param {WmsPart} part
 * @param {Record<string, any>} [opts]
 */
export function wmsLayer(part, opts = {}) {
  return L.tileLayer.wms(WMS_URL, {
    layers: part.name,
    styles: part.style,
    format: 'image/png',
    transparent: true,
    version: '1.3.0',
    tileSize: 512, // 4x fewer requests than 256 px tiles
    crossOrigin: 'anonymous', // lets tilescan.js read the pixels (GeoMet allows any origin)
    attribution: ATTRIBUTION,
    ...opts,
  });
}

/**
 * @typedef {Object} Frame  One time's tile layers
 * @property {any[]} layers
 * @property {Promise<void>} ready Tiles loaded (or LOAD_TIMEOUT passed)
 * @property {Set<any>} loading Layers still fetching tiles
 * @property {number} errors Tiles that failed in the latest load
 */

const MAX_CACHED = 8;
const LOAD_TIMEOUT = 4000;

/**
 * One overlay over time. Each time gets its own set of tile layers; a new time is loaded
 * invisibly and swapped in once its tiles arrive, so animation doesn't flash blank tiles.
 */
export class TimedOverlay {
  /**
   * @param {any} map
   * @param {OverlayDef} def
   * @param {string} pane
   * @param {number} opacity
   * @param {() => void} [onStatus] Called when the visible frame starts or finishes loading tiles
   */
  constructor(map, def, pane, opacity, onStatus) {
    this.map = map;
    this.onStatus = onStatus;
    this.def = def;
    this.pane = pane;
    this.opacity = opacity;
    /** @type {string | null} */
    this.refTime = null;
    /** @type {Map<number, Frame>} */
    this.frames = new Map();
    /** @type {number | null} */
    this.current = null;
    // Panning or zooming makes every cached frame refetch tiles; keep only the visible one.
    this.onMove = () => this.trim(0);
    map.on('movestart', this.onMove);
  }

  /**
   * @param {number} t
   * @returns {Frame}
   */
  frame(t) {
    let f = this.frames.get(t);
    if (f) {
      // Re-insert so the Map's order stays least-recently-used first.
      this.frames.delete(t);
      this.frames.set(t, f);
      return f;
    }
    const time = new Date(t).toISOString().replace('.000Z', 'Z');
    const layers = this.def.parts.map((part) =>
      wmsLayer(part, {
        time,
        ...(this.refTime ? { dim_reference_time: this.refTime } : {}),
        pane: this.pane,
        zIndex: this.def.zIndex,
        opacity: 0,
      }),
    );
    const ready = Promise.all(
      layers.map(
        (layer) =>
          new Promise((resolve) => {
            layer.once('load', resolve);
            setTimeout(resolve, LOAD_TIMEOUT); // don't stall playback on a slow tile
          }),
      ),
    ).then(() => {});
    /** @type {Frame} */
    const frame = { layers, ready, loading: new Set(), errors: 0 };
    // Track tile loading for the status indicator. Leaflet fires these again after a pan or
    // zoom, and 'load' also fires when the remaining tiles errored rather than arrived.
    for (const layer of layers) {
      layer.on('loading', () => {
        if (!frame.loading.size) frame.errors = 0;
        frame.loading.add(layer);
        if (this.current === t) this.onStatus?.();
      });
      layer.on('tileerror', () => frame.errors++);
      layer.on('load', () => {
        frame.loading.delete(layer);
        if (this.current === t) this.onStatus?.();
      });
    }
    layers.forEach((layer) => layer.addTo(this.map));
    f = frame;
    this.frames.set(t, f);
    this.trim(MAX_CACHED);
    return f;
  }

  /**
   * Show time t once its tiles have loaded (the previous frame stays up until then).
   * @param {number} t
   */
  async show(t) {
    this.current = t;
    const f = this.frame(t);
    this.onStatus?.();
    await f.ready;
    if (this.current !== t) return; // a newer request superseded this one
    for (const [ft, other] of this.frames) {
      for (const layer of other.layers) layer.setOpacity(ft === t ? this.opacity : 0);
    }
  }

  /**
   * Tile status of the visible frame: still loading, and/or some tiles failed.
   * @returns {{ loading: boolean, failed: boolean }}
   */
  status() {
    const f = this.current !== null ? this.frames.get(this.current) : undefined;
    return { loading: !!f?.loading.size, failed: !!f && !f.loading.size && f.errors > 0 };
  }

  /** Tile layers of the visible frame, or null if hidden. */
  visibleLayers() {
    return this.current !== null ? this.frames.get(this.current)?.layers ?? null : null;
  }

  /** Start loading time t in the background. */
  preload(/** @type {number} */ t) {
    this.frame(t);
  }

  /** @param {number} opacity */
  setOpacity(opacity) {
    this.opacity = opacity;
    const f = this.current !== null ? this.frames.get(this.current) : null;
    if (f) f.layers.forEach((layer) => layer.setOpacity(opacity));
  }

  /** Model run changed: drop frames from the old run. */
  setRefTime(/** @type {string | null} */ ref) {
    if (ref === this.refTime) return;
    this.refTime = ref;
    this.trim(0, true);
  }

  /**
   * Remove cached frames (oldest first) until at most `keep` hidden frames remain.
   * @param {number} keep
   * @param {boolean} [all] also remove the visible frame
   */
  trim(keep, all = false) {
    const hidden = [...this.frames.keys()].filter((t) => all || t !== this.current);
    for (const t of hidden.slice(0, Math.max(0, hidden.length - keep))) {
      this.frames.get(t)?.layers.forEach((layer) => this.map.removeLayer(layer));
      this.frames.delete(t);
    }
  }

  /** Hide the overlay without forgetting the current time (e.g. no data at that time). */
  hide() {
    this.current = null;
    for (const f of this.frames.values()) f.layers.forEach((layer) => layer.setOpacity(0));
  }

  destroy() {
    this.trim(0, true);
    this.map.off('movestart', this.onMove);
  }
}
