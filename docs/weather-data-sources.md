# Weather Data Sources for a SpotWX-like Static Site

Research notes, 2026-11-29. Claims were checked by live requests and official docs/terms on 2026-11-30 unless marked otherwise.

## How SpotWX gets its data

SpotWX does not use a weather API. It downloads raw numerical weather prediction (NWP) model output (GRIB2 files), decodes it server-side, and extracts point time series when you click the map. Outputs are "not adjusted by any humans" (SpotWX FAQ).

Models named in the [SpotWX FAQ](https://spotwx.com/en/faq.html):

- **Environment and Climate Change Canada (ECCC):** HRDPS (Continental and 1 km West), RDPS, GDPS, GEPS
- **NOAA:** NAM, GFS, RAP, HRRR, SREF

The [About page](https://spotwx.com/en/about.html) also mentions SCRIBE and UMOS.

> **Update (2026-11-30):** NCEP retired the **NAM, SREF, HREF and HiresW** on 2026-11-03 ([SCN 26-47](https://www.weather.gov/media/notification/pdf_2026/scn26-47_Updated_Retirement_of_NAM_SREF_HREF_HiresW_NAM_MOS_aac.pdf)), replacing them with **RRFS** and the **REFS** ensemble ([SCN 26-48](https://www.weather.gov/media/notification/pdf_2026/scn26-048_Updated_RRFS_and_REFS_Implementation.aaf.pdf)). HRRR continues for now. The SpotWX FAQ list above predates this.

A static site can't do this processing (multi-GB files, no server), but it can call APIs that have already done it.

## Sources at a glance

| Source | Model comparison | Coverage | Works in a static site | Effort | Licence catch |
|---|---|---|---|---|---|
| Open-Meteo | ✅ many models | Global | ✅ easily | Low | Free tier non-commercial; CC BY 4.0 |
| MSC GeoMet | ✅ Canadian only | Canada / global (GDPS) | ⚠️ one request per variable per time step | Medium | ECCC licence, attribution |
| NWS api.weather.gov | ❌ | US only | ✅ | Low | None |
| MET Norway | ❌ | Global | ⚠️ allowed for low-volume sites only | Low | CC BY 4.0, caching rules |
| Own pipeline (cron → static JSON) | ✅ anything | Fixed points only | ✅ (pre-built) | High | None |

## Open-Meteo — https://open-meteo.com/

**Verified:**
- Free, no API key, accepts browser requests (`Access-Control-Allow-Origin: *`).
- Free tier is **non-commercial only** ([terms](https://open-meteo.com/en/terms)). Ads or subscriptions would count as commercial.
- Free limits ([pricing](https://open-meteo.com/en/pricing)): 600/min, 5,000/hour, 10,000/day, 300,000/month. The monthly limit is not enforced yet. Paid plans (Standard, Professional, Enterprise) are listed without prices.
- Licence: CC BY 4.0 (attribution required).
- `&models=` selects specific models. A multi-model request returns keys like `temperature_2m_gem_hrdps_continental`. Invalid model IDs return HTTP 400.
- Also has Ensemble, Historical, Marine and Air Quality APIs.

**Not officially documented:** rate limits being per client IP. That comes from the creator's [Hacker News comment](https://news.ycombinator.com/item?id=46591888), not the docs. If true, a client-side site spreads the load across visitors.

**Pros:** most models in one place, a full time series in one request, simple JSON.
**Cons:** third-party dependency (small team), processed/interpolated data, not every variable for every model, possible slight delay after new model runs.

Example:

```js
const url = "https://api.open-meteo.com/v1/forecast?latitude=49.28&longitude=-123.12" +
  "&hourly=temperature_2m,precipitation,wind_speed_10m" +
  "&models=gem_hrdps_continental,gfs_seamless,ecmwf_ifs025";
const data = await fetch(url).then(r => r.json());
// data.hourly.temperature_2m_gem_hrdps_continental, ..._gfs_seamless, etc.
```

## MSC GeoMet (ECCC) — https://geo.weather.gc.ca/geomet

**Verified:**
- Free, no key, accepts browser requests.
- WMS GetFeatureInfo returns point values, but only for **single TIME values**. Time ranges aren't supported ([WMS docs](https://eccc-msc.github.io/open-data/msc-geomet/wms_en/), confirmed from a search excerpt), so a time series needs one request per variable per time step.
- Licence: [ECCC Data Servers End-use Licence](https://eccc-msc.github.io/open-data/licence/readme_en/). Attribution: "Data Source: Environment and Climate Change Canada".

**Not verified:** whether the newer `api.weather.gc.ca` (OGC API) offers easy point/time-series access to model forecasts. It's live and accepts browser requests, but no HRDPS endpoint was found.

**Request count estimate (mine, not measured):** HRDPS 48 h hourly × 6 variables ≈ 288 requests per click, and hundreds more with RDPS and GDPS added. That would be slow, especially on mobile, and a lot of load on a government service. You'd also need to parse the large GetCapabilities XML to find layer names and available times.

**Where it works well:** map overlays as image tiles (HRDPS precipitation, temperature or wind fields, radar, warnings) and single values, such as the current value under the cursor.

## NWS — https://api.weather.gov

**Verified:**
- US only (a Vancouver point returns 404). Free, no key, accepts browser requests.
- Two-step lookup: `/points/{lat},{lon}`, then the forecast URL from that response ([docs](https://www.weather.gov/documentation/services-web-api)).
- Docs: "A User Agent is required to identify your application." Browser JavaScript can't set User-Agent, but requests work anyway.

**Not verified from docs:** that forecasts are forecaster-edited NDFD grids (widely known, but the docs only say they are "created at each NWS Weather Forecast Office").

**Pros:** official, the best single forecast for the US, includes alerts.
**Cons:** no individual models, so no model comparison. Has a history of intermittent outages (from memory, not checked).

## MET Norway — https://api.met.no

**Verified ([terms](https://api.met.no/doc/TermsOfService)):**
- CC BY 4.0, attribution required.
- Requires an identifying User-Agent "if possible". Respect `Expires` and use `If-Modified-Since`.
- "Browsers and mobile apps should not contact the API directly" (recommends a proxy), **but** "Low-volume websites and mobile apps may use simple cross-origin Javascript requests". CORS preflight requests are not supported.
- Returns a single blended forecast with no model selection.

**Pros:** high quality worldwide, very good in the Nordic countries.
**Cons:** no model comparison, and browser use is discouraged beyond low volume.

## Raw GRIB2 (for your own pipeline)

- **NOAA:** NOMADS and AWS Open Data (`noaa-gfs-bdp-pds`, `noaa-hrrr-bdp-pds`) publish `.idx` index files alongside the GRIB2 files.
- **ECMWF open data** (`data.ecmwf.int`): index files are named **`.index`**, not `.idx`. Licence CC BY 4.0.
- **ECCC MSC Datamart** (`dd.weather.gc.ca/<YYYYMMDD>/WXO-DD/model_hrdps/...`): HRDPS GRIB2 is available, but **no index files** were found.
- Using index files for HTTP byte-range downloads (fetching only the fields you need) is a well-known technique but was **not tested**.

**Pros of your own pipeline:** full control, raw model data, no third-party limits.
**Cons:** much more work to build and maintain; fixed locations only; data only as fresh as the schedule; limited by CI minutes and storage.

## Recommendation

- **Forecast tables and charts:** Open-Meteo. It includes the HRDPS, RDPS and GDPS models along with GFS, HRRR, ECMWF and others, all in one request.
- **Map overlays:** GeoMet WMS layers (radar, HRDPS fields, warnings) on Leaflet or MapLibre.
- Keep the site non-commercial, or budget for an Open-Meteo paid plan.
- Add your own GRIB2 pipeline only if you outgrow Open-Meteo.
