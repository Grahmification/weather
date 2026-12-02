// Weekly check that the site's data sources still work (run by .github/workflows/check-sources.yml).
// Reads the model, ensemble and map-layer lists from the site's own config, so it stays in sync.
// Fails (exit code 1) if a source errors, returns no data, or its newest data is over a week old.
// Run it locally with: node .github/scripts/check-sources.mjs
globalThis.window = {}; // geomet.js reads Leaflet from window.L; this script doesn't need it
const { MODELS, ENSEMBLES } = await import('../../src/js/core/config.js');
const { FILL_LAYERS, WIND_LAYER, WMS_URL, parseTimes } = await import('../../src/js/data/geomet.js');

const PLACE = 'latitude=49.28&longitude=-123.12'; // Vancouver: inside every model's coverage
const MAX_AGE_DAYS = 7;
const now = Date.now();
const problems = [];

/** Fetch a URL and return the response body (JSON or text), or throw with the HTTP status. */
async function get(url, as = 'json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return as === 'json' ? res.json() : res.text();
}

/** Record a problem if `time` (ms) is more than a week ago. */
function checkAge(label, what, time) {
  const days = (now - time) / 86_400_000;
  if (!(days <= MAX_AGE_DAYS)) problems.push(`${label}: ${what} is ${days.toFixed(1)} days old`);
  return `${what} ${new Date(time).toISOString().slice(0, 16)}Z`;
}

/** Check one Open-Meteo dataset: its latest run is recent, and a temperature request returns numbers. */
async function checkOpenMeteo(label, host, meta, model) {
  try {
    const info = await get(`https://${host}/data/${meta}/static/meta.json`);
    const run = checkAge(label, 'latest run', info.last_run_initialisation_time * 1000);
    const data = await get(`https://${host}/v1/${host.startsWith('ensemble') ? 'ensemble' : 'forecast'}?${PLACE}&hourly=temperature_2m&forecast_days=2&models=${model}`);
    const values = data.hourly?.temperature_2m ?? [];
    if (!values.some((v) => typeof v === 'number')) problems.push(`${label}: no temperature data`);
    console.log(`  ${label}: ${run}, ${values.filter((v) => typeof v === 'number').length} hours of data`);
  } catch (err) {
    problems.push(`${label}: ${err.message}`);
  }
}

/** Check one GeoMet layer: it still exists and its newest time is recent. */
async function checkLayer(name) {
  try {
    const xml = await get(`${WMS_URL}?service=WMS&version=1.3.0&request=GetCapabilities&layer=${name}`, 'text');
    const dim = /<Dimension[^>]*name="time"[^>]*>([^<]+)</.exec(xml);
    if (!dim) return problems.push(`GeoMet ${name}: layer or its time list is missing`);
    const times = parseTimes(dim[1]);
    console.log(`  ${name}: ${checkAge(`GeoMet ${name}`, 'newest time', times[times.length - 1])}`);
  } catch (err) {
    problems.push(`GeoMet ${name}: ${err.message}`);
  }
}

console.log('Forecast models');
for (const m of MODELS) await checkOpenMeteo(m.label, 'api.open-meteo.com', m.meta, m.id);
console.log('Ensembles');
for (const e of ENSEMBLES) await checkOpenMeteo(e.label, 'ensemble-api.open-meteo.com', e.meta, e.id);
console.log('GeoMet map layers');
for (const part of [...FILL_LAYERS, WIND_LAYER].flatMap((l) => l.parts ?? [])) await checkLayer(part.name);

if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  for (const p of problems) console.log(`::error::${p}`); // shown as annotations on the GitHub run page
  process.exit(1);
}
console.log('\nAll data sources OK.');
