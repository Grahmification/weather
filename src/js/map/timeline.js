// @ts-check
// The map page's timeline: radar frames for the past few hours, then model hours after the last
// radar frame. Built from each layer's GetCapabilities times; no DOM, no Leaflet.

/** @typedef {import('../data/geomet.js').OverlayDef} OverlayDef */
/** @typedef {import('../data/geomet.js').LayerTimes} LayerTimes */

export const HOUR = 3600 * 1000;

export class Timeline {
  /**
   * @param {Map<string, LayerTimes>} layerTimes Times per GeoMet layer name (copied)
   * @param {string} radarLayer Layer whose times are the radar frames
   * @param {OverlayDef[]} defs Every layer that can be shown; hourly ones add forecast steps
   * @param {number} [now]
   */
  constructor(layerTimes = new Map(), radarLayer = '', defs = [], now = Date.now()) {
    /** @type {Map<string, LayerTimes & { set: Set<number> }>} */
    this.layers = new Map([...layerTimes].map(([name, lt]) => [name, { ...lt, set: new Set(lt.times) }]));
    /** Radar frame times (UTC ms), ascending; empty if radar times are unavailable. */
    this.radar = this.layers.get(radarLayer)?.times || [];
    /** Last radar frame, or null. */
    this.radarEnd = this.radar.length ? this.radar[this.radar.length - 1] : null;

    const hourly = new Set();
    for (const d of defs) {
      if (d.hourly) this.layers.get(d.timesFrom)?.times.forEach((t) => hourly.add(t));
    }
    const cutoff = this.radarEnd ?? Math.floor(now / HOUR) * HOUR - 1;
    const future = [...hourly].filter((t) => t > cutoff);
    /** Timeline steps (UTC ms), ascending. */
    /** @type {number[]} */
    this.steps = [...this.radar, ...future].sort((a, b) => a - b);
  }

  /** Model run (ISO) of a layer's times, or null. */
  refTime(/** @type {OverlayDef} */ def) {
    return this.layers.get(def.timesFrom)?.refTime ?? null;
  }

  /** Does the layer have its own data at exactly time t (no hourly snapping)? */
  has(/** @type {OverlayDef} */ def, /** @type {number} */ t) {
    return !!this.layers.get(def.timesFrom)?.set.has(t);
  }

  /** Is t a radar frame? */
  isRadar(/** @type {number} */ t) {
    return this.radar.includes(t);
  }

  /**
   * The time a layer should show for step t, or null if it has no data then.
   * Model layers snap to the nearest hour (within 30 min) during the 6-minute radar period.
   * @param {OverlayDef} def
   * @param {number} t
   */
  validTime(def, t) {
    const lt = this.layers.get(def.timesFrom);
    if (!lt) return null;
    if (lt.set.has(t)) return t;
    if (def.hourly) {
      const h = Math.round(t / HOUR) * HOUR;
      if (Math.abs(h - t) <= HOUR / 2 && lt.set.has(h)) return h;
    }
    return null;
  }

  /** Index of the latest radar frame, or of the last step before now without radar. */
  latestIndex(now = Date.now()) {
    if (this.radarEnd !== null) return this.steps.indexOf(this.radarEnd);
    const i = this.steps.findIndex((t) => t >= now);
    return i === -1 ? this.steps.length - 1 : Math.max(0, i - 1);
  }

  /**
   * Last step the user can move to with this fill layer: radar stops at its last frame,
   * model layers (or none) use the whole timeline.
   * @param {OverlayDef | null} fillDef
   */
  lastIndexFor(fillDef) {
    if (fillDef && !fillDef.hourly && this.radarEnd !== null) return this.steps.indexOf(this.radarEnd);
    return this.steps.length - 1;
  }

  /** Index of the step closest to t (0 if t is undefined). */
  nearestIndex(/** @type {number | undefined} */ t) {
    if (t === undefined) return 0;
    let best = 0;
    this.steps.forEach((s, i) => {
      if (Math.abs(s - t) < Math.abs(this.steps[best] - t)) best = i;
    });
    return best;
  }

  /** Fractional step index for time t (interpolated between steps, clamped). */
  indexAt(/** @type {number} */ t) {
    const { steps } = this;
    if (!steps.length || t <= steps[0]) return 0;
    const last = steps.length - 1;
    if (t >= steps[last]) return last;
    let i = 0;
    while (steps[i + 1] < t) i++;
    return i + (t - steps[i]) / (steps[i + 1] - steps[i]);
  }
}
