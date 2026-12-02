# Model grids and grid cells

Notes behind the comparison map's **Grid cells** toggle (`src/js/map/grid.js`, `grid` in `MODELS` in `config.js`). Researched and checked on 2026-11-30.

## What a grid cell is

Each model produces forecasts on a fixed grid. A point forecast is the value for one grid cell, so the forecast covers that cell's area (about 2.5–25 km across), not the exact point you clicked. Grid points are fixed, so the cell is almost never centred on the clicked point. SpotWX shows the same offset.

## Which cell Open-Meteo uses

- Every forecast response includes `latitude`/`longitude`: the **centre of the grid cell used**. It can be several km from the requested point (GFS at Saskatoon: about 6.8 km).
- **A multi-model request reports only one cell centre** (the first model's). That's why the comparison page asks for each model's cell separately (`fetchGridCell` in `api.js`: one variable, one hour, cached per point). The requests only happen while the toggle is on.
- **Default `cell_selection=land`:** Open-Meteo picks a nearby land cell with a similar elevation, which isn't always the nearest cell (mostly matters near lakes and coasts). `cell_selection=nearest` gives the strictly nearest cell. We use the default everywhere, so the cell drawn is the one the charts use.
- **`elevation`** in the response comes from Open-Meteo's own 90 m terrain data, not the model's terrain, and is the same for every model (486 m at Saskatoon). Open-Meteo adjusts temperatures to that height.

## Why some cells look rotated

A regional model wants evenly sized cells over its area, which a plain lat/lon grid can't give (cells narrow towards the pole). So each regional model lays a regular grid on its own projection. That grid lines up with true north only along one central line and tilts more away from it. A cell is a square in the model's projection; converted back to lat/lon (and drawn on the web map, which keeps angles) it looks rotated.

- **Lambert conformal (RRFS 3km, HRRR):** aligned with north only along the central meridian, 97.5°W. Elsewhere the tilt is about sin(38.5°) × the longitude difference ≈ 0.62 × Δlon: about 6° at Saskatoon, 16° at Vancouver, 21° the other way at Halifax.
- **Rotated lat/lon (HRDPS, RDPS, RRFS-NA):** the grid's "north pole" is moved (all three poles are in central Asia) so the grid's equator, where cells are most even, runs through North America. Grid north points at that moved pole.
- **Plain lat/lon (GDPS, GFS, ECMWF):** no tilt. Cells are narrower east–west than north–south at high latitudes.

Approximate tilt at Saskatoon (+ = clockwise from north): HRDPS +6.5°, RRFS-NA +5°, RRFS 3km / HRRR −6°, RDPS −12°, global models 0°.

## Where the parameters come from

Each dataset's `https://api.open-meteo.com/data/<meta>/static/meta.json` (the file we already read for run times; `<meta>` is `ModelDef.meta`) has a `crs_wkt` field with the projection and a `BBOX`. Things to know:

- **`BBOX` isn't a lat/lon box.** It's the lat/lon of the grid's south-west and north-east corners. HRDPS gives 39.6°N 133.6°W to 47.9°N 40.7°W, yet covers Saskatoon at 52°N.
- **Rotated pole sign conventions differ between datasets.** The grid's north pole is `(o_lat_p, lon_0 + 180)` for HRDPS and `(−o_lat_p, lon_0)` for RDPS and RRFS-NA. I picked the reading that puts the SW and NE corners symmetric about the rotated equator.
- **`meta.json` has no grid spacing.** I measured it from cell centres the API returns for many nearby points: neighbouring centres differ by whole multiples of the spacing.

| Model | Projection | Parameters (our `grid`) | Spacing | Advertised |
|---|---|---|---|---|
| HRDPS | rotated lat/lon | pole 36.0885°N, 65.305°E | 0.0225° | 2.5 km |
| RDPS | rotated lat/lon | pole 31.758286°N, 87.596985°E | **0.0903°** (~10.0 km) | 10 km |
| RRFS-NA | rotated lat/lon | pole 34.999992°N, 67.0°E | **0.1083°** (~12 km) | 13 km |
| RRFS 3km | Lambert conformal, sphere R = 6371229 m | tangent at 38.5°N, central meridian 97.5°W | 3000 m | 3 km |
| HRRR | same grid as RRFS 3km | same | 3000 m | 3 km |
| GDPS | lat/lon | — | 0.15° | 15 km |
| GFS | Gaussian lat/lon | — | 0.1171875° lon, ~0.11715° lat (Gaussian latitudes are almost even) | 13 km |
| ECMWF | lat/lon | — | 0.25° | 25 km |

The sidebar badges still show the advertised resolution (RRFS-NA "13km").

## How the outline is drawn

`cellPolygon(grid, lat, lon)` in `grid.js` takes the cell centre from the API, converts it into the model's projection, makes a square of the grid spacing around it, and converts the corners back, with 4 points per edge so the edges follow the projection. No grid origin is needed because the centre comes from the API. The projection maths is hand-written (rotated pole with vectors; spherical Lambert conformal); no library.

## Checks done

- **Lattice:** cell centres from the API sit on a regular grid in each projection: positions relative to the SW corner are whole multiples of the spacing, with a tiny constant offset.
- **Point in cell:** with `cell_selection=nearest`, the requested point fell inside the computed cell every time. Python version: 8/8 per regional model plus the global models near Saskatoon. Browser code: 92/92 random points around Saskatoon, Vancouver, Halifax, Montréal, New York and Whitehorse, across all 8 models.
- **Visual:** with all models ticked at Saskatoon, the tilts on the map match the table above.

## Coverage notes

- RRFS 3km / HRRR end at about **52.4°N at Saskatoon's longitude**, about 30 km north of the city. Points further north return "No data is available for this location".
- Drawing each model's whole coverage outline would also be possible: trace the rectangle between the BBOX corners in the model's projection. Not built.
