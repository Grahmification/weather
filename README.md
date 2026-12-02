# Weather Forecast

A static, SpotWX-style multi-model weather site. Click the map, search for a place, or use your location to compare forecasts from HRDPS, RDPS, GDPS, RRFS, HRRR, GFS and ECMWF side by side.

There's no backend and no build step: plain HTML, CSS and JavaScript (ES modules). Leaflet and Chart.js load from jsDelivr with pinned versions and SRI hashes.

## Run locally

Double-click `run.bat` (Windows). It serves the `src` folder and opens your browser.

Or run it manually. ES modules don't load from `file://`, so serve `src` over HTTP:

```sh
python -m http.server 8000 --directory src
```

Then open http://localhost:8000. VS Code's Live Server extension also works: open `src/index.html` and click **Go Live**.

## Features

- Multi-model charts: temperature, precipitation (accumulated or bars), wind with gust dots, cloud cover, sea-level pressure
- Freezing level ❄ chart, and a cloud base ☁ pane under cloud cover, from the models that provide them
- Pinned sidebar (bottom drawer on phones) with the range selector and model list: forecast length/resolution badges, ❄/☁ icons, hover descriptions, hover-to-highlight. Models without data at the point are greyed out.
- **Single-model detail page** (`model.html`): click a model in the sidebar (the checkbox still toggles it). SpotWX-style stacked panes sharing one time axis, in this order:
  1. Temperature, humidity & sun: temp, dew point, feels like, plus wet bulb and 925/850 hPa temps (hidden by default; legends show each level's typical height); RH and solar radiation panes below.
  2. Precipitation & clouds: hourly bars split rain/snow, running totals, cloud cover pane below.
  3. Clouds: High / Middle / Low layer panes, then a height pane (cloud base, cloud top, freezing level) and visibility, where the model provides them.
  4. Wind & pressure: 10 m wind area, gust dots, 925/850 hPa winds, direction arrows; pressure pane below.
  5. Instability (CAPE, lifted index).

  Clickable legends toggle series.
- **Weather map page** (`maps.html`, the "Maps" button): Environment and Climate Change Canada GeoMet layers on one timeline, with radar for the last 3 h, then HRDPS forecast hours to +48 h. Layers: radar rain or snow, HRDPS precipitation rate, cloud cover and temperature, plus optional wind arrows. Play/step controls, opacity, legends. Click the map, then "Compare models here" to go back to the comparison for that spot.
- 2 / 5 / 10-day range, metric/imperial units, times in the location's local time zone
- Place search, browser geolocation, shareable `?lat=&lon=&name=` URLs
- Saved location presets (stored in your browser) with a default location and JSON export/import
- Follows the system light/dark theme

## Files

| Path | Purpose |
|---|---|
| `src/index.html` | Comparison page shell and CDN scripts |
| `src/model.html` | Single-model detail page |
| `src/maps.html` | Weather map page (GeoMet radar and HRDPS layers) |
| `src/css/base.css` | Cascade layer order, theme tokens (light/dark), element defaults, utilities |
| `src/css/components.css` | Shared UI: buttons, segmented control, top bar, status line, badges, info tip, footer |
| `src/css/charts.css` | Chart cards, line keys and chart legends |
| `src/css/map.css` | Leaflet theming and controls (unlayered so it can override leaflet.css) |
| `src/css/pages/compare.css` | Comparison page: map size, presets menu, sidebar and model list |
| `src/css/pages/detail.css` | Detail and ensemble pages: header, run line, controls |
| `src/css/pages/maps.css` | Weather map page: layers panel, legend, timebar |
| `src/ensemble.html` | Ensemble page |
| `src/js/pages/compare.js` | Comparison page (`index.html`): map, location, presets, charts |
| `src/js/pages/model.js` | Single-model detail page (`model.html`) |
| `src/js/pages/ensemble.js` | Ensemble page (`ensemble.html`) |
| `src/js/pages/maps.js` | Weather map page (`maps.html`) |
| `src/js/core/config.js` | Model list, variables, defaults |
| `src/js/core/settings.js` | Persisted settings |
| `src/js/core/format.js` | Time and value formatting |
| `src/js/core/page.js` | Page building blocks shared by all pages: status line, units/range controls, links between pages |
| `src/js/core/location.js` | URL params, geolocation, search box |
| `src/js/core/presets.js` | Saved locations, export/import |
| `src/js/core/runinfo.js` | Model run age rules |
| `src/js/data/api.js` | Open-Meteo forecast and geocoding requests and parsing; Nominatim reverse geocoding |
| `src/js/data/geomet.js` | GeoMet WMS layers, time dimensions, flicker-free frames |
| `src/js/charts/chartkit.js` | Shared chart pieces: time axis, day labels, crosshair |
| `src/js/charts/charts.js` | Comparison charts |
| `src/js/charts/panes.js` | Stacked chart groups for the detail and ensemble pages |
| `src/js/charts/series.js` | Chart series helpers |
| `src/js/map/map.js` | Leaflet map |
| `src/js/map/grid.js` | Model grid cell outlines |
| `src/js/map/timeline.js` | Map timeline: radar frames then model hours, per-layer valid times |
| `src/js/map/legend.js` | Colour-bar legend for map layers |
| `src/js/map/tilescan.js` | Reads loaded map tiles' pixels to tell "nothing in view" from "not loaded" |

`run.bat` starts the local server. Background notes are in `docs/`: `weather-data-sources.md` (research behind the data sources) and `model-grids.md` (model grids and how the grid-cell outlines were checked).

## Data and attribution

- Weather data: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). The free API is for **non-commercial use** only.
- Model data from Environment and Climate Change Canada, NOAA and ECMWF.
- Map overlays: Data Source: [Environment and Climate Change Canada](https://eccc-msc.github.io/open-data/licence/readme_en/) (MSC GeoMet).
- Map tiles © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
- Names for points picked on the map: [Nominatim](https://nominatim.org/) (OpenStreetMap data, about one request per second allowed).
