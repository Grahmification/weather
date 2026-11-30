# Plan: Static Multi-Model Weather Site (Open-Meteo + Leaflet)

A SpotWX-style site: click a point (or search, or pick a preset) and compare forecasts from the models most relevant to Canada. Fully static, with no build step, hosted on GitHub Pages later. See `weather-data-sources.md` for the research behind these choices.

## Decisions

| Topic | Decision |
|---|---|
| Stack | Plain HTML/CSS/JS (ES modules), libraries from a CDN with **pinned versions**. `// @ts-check` + JSDoc for editor type-checking. |
| Hosting | GitHub Pages (later). Git is **not** set up yet. |
| Map | Leaflet + OpenStreetMap tiles |
| Charts | Chart.js (+ a date adapter for time axes) |
| Data | Open-Meteo Forecast API (forecasts), Open-Meteo Geocoding API (search) |
| Layout | Map on top (~40% of the screen), forecast below; responsive / mobile-first |
| Display | Multi-model charts + SpotWX-style hourly table (one model per tab) |
| Range | Selectable 2 / 5 / 10 days; short-range models end where their data ends |
| Units | Metric default, toggle to imperial (°F, mph, in); saved in localStorage |
| Time zone | Location's local time (`timezone=auto`), abbreviation shown |
| Theme | Follow the system light/dark setting (`prefers-color-scheme`) |
| Location input | Map click, place search, browser geolocation, lat/lon in the URL, saved presets |
| Presets | localStorage + export/import as a JSON file |
| Testing | Serve locally, drive in Chrome via DevTools: click points, check charts, check console for errors, emulate mobile and dark mode |
| GeoMet overlays | Phase 2 ✅: separate map page (radar + HRDPS fields) |
| Ensembles | Phase 3 |

## Models (v1)

All the models most relevant to Canada. All IDs below were **checked with live requests on 2026-11-30** (Vancouver, Whitehorse, Iqaluit).

| Model | Open-Meteo ID | Coverage | Observed range |
|---|---|---|---|
| HRDPS 2.5 km | `gem_hrdps_continental` | Canada | ~48 h |
| RDPS 10 km | `gem_regional` | North America | ~84 h |
| GDPS 15 km | `gem_global` | Global | 10 days |
| RRFS North America (0.11° ≈ 13 km) | `ncep_rrfs_north_america` | North America incl. the North | ~84 h |
| RRFS CONUS 3 km | `ncep_rrfs_conus` | US + southern Canada strip | ~84 h |
| HRRR 3 km | `gfs_hrrr` | US + southern Canada strip | ~48 h |
| GFS | `gfs_global` | Global | 16 days |
| ECMWF IFS 0.25° | `ecmwf_ifs025` | Global | ~15 days |

**GFS ID (changed 2026-11-30):** `gfs_seamless` was replaced by `gfs_global`. The "seamless" version substitutes HRRR wherever HRRR exists (identical for all 66 HRRR precipitation hours at Vancouver), which duplicated HRRR in the short range.

**Colours and line styles (2026-11-30):** colour = agency family (ECCC cool: blue/teal/green; NOAA warm: red/orange/gold/pink; ECMWF purple). Line style = tier: high-res thick solid, regional medium solid, global dashed. Colours were validated (all pairs, colour-blind simulation) within each tier, in light and dark mode. Hovering a model chip or a line highlights that model. Wind gusts are drawn as unconnected dots.

**Sidebar and model info (2026-11-30):** model chips were replaced by a pinned right sidebar (a bottom bar and drawer below 900 px) holding the range selector and a model list grouped High-res / Regional / Global. Each row has a range/resolution badge, ❄ (freezing level: RRFS 3km, RRFS-NA, HRRR, GFS) and ☁ (cloud base: RRFS 3km, RRFS-NA only) icons computed from the actual data, and a plain-English hover description. Freezing level and cloud base charts were added. Open-Meteo has no cloud base for the GEM, HRRR, GFS or ECMWF models (verified).

**Single-model detail page (2026-11-30):** `model.html?model=&lat=&lon=&name=` opens in a new tab from the sidebar (the checkbox still toggles visibility). SpotWX-style groups of stacked panes sharing one time axis (fixed y-axis width keeps panes aligned; one crosshair across panes). Rain vs snow comes from Open-Meteo `rain`+`showers` vs `snowfall`; freezing rain/ice pellets aren't available from any model (verified), so they're not shown. Full model range by default, with 2/5/10-day buttons.

**Detail page Clouds chart (2026-11-30):** modelled on SpotWX's HRRR "Clouds" chart. High / Middle / Low panes (grey areas), then a height pane (cloud base and top: RRFS only; freezing level: RRFS, HRRR, GFS) and a visibility pane (RRFS, HRRR, GFS). This replaces the separate freezing level / cloud base chart. Ceiling isn't available from any model on Open-Meteo. RRFS reports cloud top as 0 m with no cloud (or under a real base), so the chart leaves gaps for a top at/below the base and when total cloud is under 5%.

**Retired NOAA models (not used):** NCEP retired the **NAM**, **SREF**, **HREF** and **HiresW** on 2026-11-03 (NWS SCN 26-47), replaced by **RRFS** (deterministic) and **REFS** (ensemble) (SCN 26-48). Open-Meteo's `ncep_nam_conus` still accepts requests but now returns all nulls. **HRRR** is still running, but Open-Meteo's docs say it "discontinues with future RRFSv2 release". Keep it for now and expect to drop it.

**Out-of-coverage behaviour (verified):** in a multi-model request, a model that doesn't cover the point is simply **missing from the response** (no `…_gfs_hrrr` keys). A single-model request instead fails with an error, "No data is available for this location". The site hides a model if its keys are missing **or** all its values are null (covers retired or stale feeds like NAM).

Optional later additions: DWD ICON, UK Met Office global, ECMWF AIFS (`ecmwf_aifs025_single`, responds live).

## Variables

Requested as `hourly=` (exact names to verify; some models don't provide all of them, so missing values are hidden per model):

- Temperature & moisture: `temperature_2m`, `dew_point_2m`, `relative_humidity_2m`
- Precipitation: `precipitation`, `snowfall`, `precipitation_probability` (few models)
- Wind: `wind_speed_10m`, `wind_gusts_10m`, `wind_direction_10m`
- Cloud & pressure: `cloud_cover`, `pressure_msl`
- Other: `freezing_level_height`, `cape`, `visibility`

### Charts (all models, one line per model, consistent colour per model)
1. Temperature (°C/°F)
2. Precipitation, with a toggle between:
   - **Accumulated** (default): cumulative lines per model, with the total in the legend.
   - **Hourly**: grouped per-hour bars per model.
3. Wind speed (solid) + gusts (dashed)
4. Cloud cover (%)
5. Sea-level pressure (hPa)

Clicking a legend entry hides that model (built into Chart.js). Charts share the same time axis, with day boundaries marked.

### Table (one model at a time, tabs per model)
Columns: local time, temperature, dew point, RH, precipitation, snowfall, wind direction (arrow + compass) / speed / gust, cloud, pressure, freezing level, CAPE. Sticky header and time column, horizontal scroll on mobile, day separator rows. Empty columns are hidden.

Row spacing: **hourly for the first 48 h, then 3-hourly** (similar to SpotWX). For 3-hourly rows, precipitation and snowfall are summed over the 3 hours and gusts are the maximum. Other values are taken at that hour.

## Data fetching

- **One request per location**: all models + all variables, `forecast_days=10`, `timezone=auto`, plus unit params (`temperature_unit`, `wind_speed_unit`, `precipitation_unit`). The 2/5/10-day selector trims the data in the browser, so changing the range doesn't re-fetch.
- Response keys are suffixed per model (e.g. `temperature_2m_gem_hrdps_continental`). These are parsed into `{ model -> { variable -> values[] } }`.
- In-memory cache keyed by rounded lat/lon + units, valid for about 10 minutes.
- Error states: network failure, HTTP 400 (bad model/variable name), rate limit (HTTP 429). Show a friendly message rather than a blank page.
- Open-Meteo may count a large multi-model request as several "calls" against the 10k/day free limit (unverified). That's fine for personal and low-traffic use.

## Location handling

- **Startup order:** URL params (`?lat=&lon=&name=`) → the user's **default location** (if set) → last viewed location (localStorage) → map centred on Canada with a "click the map or search" prompt.
- **Default location:** any saved preset can be marked as the default (a ★ toggle in the presets menu; only one at a time). It's stored with the presets and included in export/import.
- **Map click:** marker + fetch; updates the URL with `history.replaceState` so it's shareable and bookmarkable.
- **Search:** debounced input → `geocoding-api.open-meteo.com/v1/search?name=…&count=5` → dropdown (name, province/state, country).
- **Geolocation:** "My location" button (`navigator.geolocation`; works on localhost and HTTPS, which GitHub Pages provides).
- **Presets:** "Save" next to the location name (default name from search or rounded coordinates, editable). The presets dropdown in the header supports select, rename, delete and set-as-default, plus Export (downloads `weather-presets.json`) and Import (file picker, with validation that it's a list of `{name, lat, lon}` with valid ranges; merge, skipping duplicates).

## File structure

```
src/                    everything that gets published
  index.html            page shell, CDN script/style tags (pinned versions)
  css/style.css         layout, responsive rules, light/dark via prefers-color-scheme
  js/main.js            startup, wires modules together, app state
  js/config.js          model list (id, label, colour, coverage), variables, defaults
  js/api.js             Open-Meteo forecast + geocoding requests, response parsing, cache
  js/map.js             Leaflet map, marker, click handling
  js/charts.js          Chart.js chart creation/update, range trimming
  js/location.js        URL params, geolocation, search box
  js/presets.js         localStorage presets, export/import
  js/settings.js        units toggle, range selector, persisted settings
  .nojekyll             tells GitHub Pages to serve files as-is
run.bat                 starts a local server for src/ and opens the browser
README.md               how to run locally, data attribution
PLAN.md, weather-data-sources.md   planning notes
```

## Attribution (footer)
- Weather data: Open-Meteo.com (CC BY 4.0), with model data from ECCC, NOAA and ECMWF
- Map: © OpenStreetMap contributors
- Phase 2: "Data Source: Environment and Climate Change Canada" for GeoMet layers

## Local development
Double-click `run.bat`, or run `python -m http.server 8000 --directory src` → http://localhost:8000 (ES modules don't load from `file://`). VS Code Live Server also works (open `src/index.html`).

## Milestones

### Phase 1: core site (v1) ✅ done 2026-11-30

Built and browser-tested (desktop and 390 px mobile, light and dark). Changes from the plan:
- **Table view removed** (user preference, 2026-11-30). The sections below that describe the table are kept for reference only. Charts are one per row, full width (260 px tall on wide screens).
- **Model toggles:** one shared row of model chips above the charts (applies to all charts) instead of per-chart legend clicks.
- **Precipitation bars:** bars are summed into **3 h / 6 h / 12 h** periods for the 2 / 5 / 10-day ranges (8 models × hourly bars was unreadable). The toggle is labelled "Accumulated / Bars".
- **Pinned versions:** Leaflet 1.9.4, Chart.js 4.6.2 (with SRI hashes). No Chart.js date adapter needed: times are handled as location-local "pseudo-UTC" values.
- **Geolocation:** the success path was tested with a stubbed browser API (automated Chrome can't answer the permission prompt), and the error path was tested for real.

Original checklist:
1. Scaffold: `index.html`, CSS layout, Leaflet map centred on Canada, footer attribution.
2. `config.js` + `api.js`: **first verify variable names per model with live requests**, then fetch and parse the multi-model response (handle missing model keys).
3. Map click → fetch → location header (name + coordinates).
4. Charts (5 charts, model colours, legend toggling, range selector).
5. Table with model tabs, empty-column hiding, mobile scrolling.
6. Units toggle (refetch) + time zone display.
7. Search, geolocation, URL params, last-location memory.
8. Presets: save/rename/delete, export/import.
9. Loading/error states, dark mode polish, mobile check.
10. Verify in Chrome: Vancouver (all models), Toronto, Whitehorse/Iqaluit (HRRR/RRFS CONUS hidden), imperial units, 2/5/10-day ranges, preset export → import round trip, mobile emulation, dark mode, no console errors.

### Phase 2: GeoMet overlays ✅ done 2026-11-30

Built as a **separate page**, `maps.html` (user decision), linked from a "Maps" button on the comparison page. Both pages use the same tab and pass the location in the URL. Clicking the map offers "Compare models here".
- **One timeline** (user decision): radar frames for the last 3 h (6 min), then HRDPS hours after the last radar frame (to +48 h). In the radar period, HRDPS layers snap to the nearest hour (within 30 min) and the label says "valid …". Layers with no data at the selected time are greyed out in the list.
- **Layers** (verified against GetCapabilities 2026-11-30):
  - `RADAR_1KM_RRAI` (rain, style `Radar-Rain_Dis-14colors`) and `RADAR_1KM_RSNO` (snow, `Radar-Snow_Dis-14colors`) are **two conversions of the same echoes, not complementary**. Stacking them hides one and caused seams, so they're separate radio choices (like weather.gc.ca's Rain/Snow toggle). No combined precipitation-type radar layer exists.
  - Each radar layer has its own inverted coverage mask (`RADAR_COVERAGE_RRAI.INV` / `RSNO.INV`, latest time, no TIME param).
  - HRDPS: `HRDPS.CONTINENTAL_RT` (instantaneous precipitation rate, `PRECIPPRTMMH`, mm/h, starts at +1 h), `_NT` (`CLOUD`), `_TT` (`TEMPERATURE-LINEAR`), `_UU` (`WINDARROWKMH`, a checkbox overlay). Requests pin `dim_reference_time` to the run in GetCapabilities.
- **GeoMet facts:** one layer per GetMap (comma lists are rejected); CORS open; tiles and capabilities `max-age=360`; an unknown TIME returns an XML exception with HTTP 200 (a blank tile). Full GetCapabilities is ~40 MB, so request it per layer (`&layer=`).
- **Frames:** `TimedOverlay` (geomet.js) keeps one tile layer set per time, loads new times invisibly and swaps them in on `load` (4 s timeout). It caches 8 frames, dropped on pan/zoom. Tiles are 512 px. Capabilities refresh every 5 min.
- **Timeline axis** (user request): the index-based slider is two linear zones, with radar 6-min frames (~40% of the width, easy to scrub) then forecast hours. It shows hour ticks; labels every 1/2/3/6/12 h per zone (whatever fits ≥ 42 px); bold weekday labels at local midnight; "Radar"/"Forecast" captions; a shaded radar part of the track; and a red **Now** badge and line, interpolated between steps and updated each minute. The custom slider thumb is 16 px (`THUMB` in maps.js), which must match the CSS so ticks align.
- **Legends** (user request): GeoMet's GetLegendGraphic PNGs are ~490 px tall and unreadable when scaled, so the page draws its own compact colour bar (floating bottom-left, above the timebar). It's discrete bins for radar and precipitation rate, gradients for temperature and cloud. Colours were sampled from GeoMet's legend images on 2026-11-30 and live in each layer's `legend` spec in geomet.js; re-sample if GeoMet changes a style (`legendUrl()` gives the reference image).
- Map page settings persist: `mapLayer`, `mapWind`, `mapOpacity`. Times are shown in the browser's time zone.

### Phase 3: ensembles
- Open-Meteo Ensemble API: GEPS (and possibly GEFS / ECMWF ENS / RRFS ensemble; SREF is retired) spread charts for temperature and precipitation (median + percentile bands).
- **Built (2026-11-30): a dedicated `ensemble.html` page.** It opens in a new tab from the comparison sidebar.
  - **Layout:** SpotWX GEPS-page style, one card per variable, each showing control, median, 25–75% and min–max.
  - **Picker:** GEPS / GEFS / ECMWF ENS.
  - **No deterministic model lines.**
  - **History:** a first version put ensemble bands on the detail page behind the model's line. Deterministic models (especially HRDPS/RDPS vs GEPS) often sat outside the bands because of resolution and physics differences, so the user chose a separate page.
  - **Not available:** the RRFS ensemble is all nulls on Open-Meteo, and REPS isn't there.

### Phase 4: publish
- ~~`git init`~~ done (local repo: `main` + `dev`). Create the GitHub repo and push.
- The site lives in `src/`, and GitHub Pages' simple "deploy from branch" mode only serves the repo root or `/docs`. Instead, add a small GitHub Actions workflow (`actions/upload-pages-artifact` with `path: src`, then `actions/deploy-pages`) and set Pages' source to "GitHub Actions". Still no build step.
- Confirm the site stays non-commercial (Open-Meteo free tier terms).

## Open items / to verify during build
- ~~Variable names per model~~ verified 2026-11-30. GEM and ECMWF lack freezing level and visibility; precipitation probability is only available for some models. The table hides empty columns.
- ~~Pinned CDN versions~~ done (see Phase 1).
- ~~Python for the local server~~ available.
