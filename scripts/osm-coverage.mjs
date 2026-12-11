// Writes coverage-report.md: how much OpenStreetMap knows, per country, about the places Detour's
// plan for fuel stations, rest parking and city parking needs (docs/BRANDSTOF-PARKEREN-PLAN.md in
// Detour). Run by .github/workflows/osm-coverage.yml on Geofabrik's country extracts, after
// `osmium tags-filter` and `osmium export -f geojsonseq` have cut them down to these objects.
// It only measures; the data files themselves come later, once the numbers say they are worth it.
//
// Usage: node scripts/osm-coverage.mjs out.md NL=nl.geojsonseq BE=be.geojsonseq
import { readFileSync, writeFileSync } from "node:fs";

/** The `osmium tags-filter` expressions the workflow uses; kept here so a test pins them. */
export const FILTERS = [
  "nwr/amenity=fuel",
  "nwr/highway=rest_area,services",
  "nwr/amenity=parking",
  "nwr/amenity=loading_dock",
  "w/parking:both:restriction=loading_only",
  "w/parking:left:restriction=loading_only",
  "w/parking:right:restriction=loading_only",
];

/**
 * Reads osmium's GeoJSON text sequence: one feature per line, an optional RS (0x1E) in front.
 * osmium writes a closed way with area tags twice, as a LineString and as a MultiPolygon, both
 * with the same `@type` and `@id`; each OSM object is kept once.
 */
export function parseGeojsonSeq(text) {
  const out = [];
  const seen = new Set();
  for (const raw of text.split("\n")) {
    const line = raw.replace(/^\u001e/, "").trim();
    if (!line) continue;
    try {
      const f = JSON.parse(line);
      if (!f || f.type !== "Feature" || !f.properties) continue;
      const key = `${f.properties["@type"]}/${f.properties["@id"]}`;
      if (f.properties["@id"] !== undefined && seen.has(key)) continue;
      seen.add(key);
      out.push(f.properties);
    } catch {
      // A broken line is skipped; the counts in the report show if many were.
    }
  }
  return out;
}

const RESTRICTION_KEYS = ["parking:both:restriction", "parking:left:restriction", "parking:right:restriction"];
const SIMPLE_HOURS =
  /^(24\/7|((Mo|Tu|We|Th|Fr|Sa|Su|PH)(-(Mo|Tu|We|Th|Fr|Sa|Su))?(,(Mo|Tu|We|Th|Fr|Sa|Su|PH)(-(Mo|Tu|We|Th|Fr|Sa|Su))?)* (\d\d:\d\d-\d\d:\d\d(,\d\d:\d\d-\d\d:\d\d)*|off|closed)(; ?)?)+)$/;

/** True for the `opening_hours` forms a small parser handles: `24/7`, or days followed by times. */
export function isSimpleHours(value) {
  return SIMPLE_HOURS.test(String(value ?? "").trim());
}

/** A `maxheight` in metres, or null when it isn't a plain number of metres ("default", "2'6\"", "none"). */
export function heightMeters(value) {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(m)?\s*$/.exec(value ?? "");
  if (!m) return null;
  const v = Number(m[1].replace(",", "."));
  return v > 0 && v < 10 ? v : null;
}

/** Counts per category. Each argument is the `properties` of one exported feature. */
export function measure(features) {
  const has = (list, f) => list.filter(f).length;
  const fuel = features.filter((p) => p.amenity === "fuel");
  const hours = fuel.filter((p) => "opening_hours" in p);
  const rest = features.filter((p) => p.highway === "rest_area");
  const services = features.filter((p) => p.highway === "services");
  const parking = features.filter((p) => p.amenity === "parking");
  const truck = parking.filter((p) => p.hgv === "yes" || p.hgv === "designated");
  const garage = parking.filter((p) => p.parking === "multi-storey" || p.parking === "underground");
  const heights = garage.map((p) => heightMeters(p.maxheight)).filter((v) => v !== null);
  const loadingStreet = features.filter((p) => RESTRICTION_KEYS.some((k) => p[k] === "loading_only"));
  const delivery = parking.filter((p) => p.access === "delivery");
  return {
    fuel: {
      total: fuel.length,
      opening_hours: hours.length,
      always: has(hours, (p) => String(p.opening_hours).trim() === "24/7"),
      simple: has(hours, (p) => isSimpleHours(p.opening_hours)),
      brand: has(fuel, (p) => "brand" in p),
      diesel: has(fuel, (p) => "fuel:diesel" in p),
      lpg: has(fuel, (p) => "fuel:lpg" in p),
      adblue: has(fuel, (p) => "fuel:adblue" in p),
      hgvDiesel: has(fuel, (p) => "fuel:HGV_diesel" in p),
    },
    rest: {
      restAreas: rest.length,
      restAreasWithToilets: has(rest, (p) => "toilets" in p),
      services: services.length,
      truckParking: truck.length,
      fee: has(truck, (p) => "fee" in p),
      capacity: has(truck, (p) => "capacity" in p),
      capacityHgv: has(truck, (p) => "capacity:hgv" in p),
      maxstay: has(truck, (p) => "maxstay" in p),
      facilities: has(truck, (p) => "toilets" in p || "shower" in p),
      overnight: has(parking, (p) => "overnight" in p),
      noHgv: has(parking, (p) => p.hgv === "no"),
    },
    garage: {
      total: garage.length,
      maxheight: has(garage, (p) => "maxheight" in p),
      usableHeight: heights.length,
      under2_1: heights.filter((v) => v < 2.1).length,
      fee: has(garage, (p) => "fee" in p),
      capacity: has(garage, (p) => "capacity" in p),
    },
    loading: {
      deliveryParking: delivery.length,
      loadingOnlyStreets: loadingStreet.length,
      withTimes: has([...delivery, ...loadingStreet], (p) => Object.keys(p).some((k) => k.includes("conditional"))),
      loadingDocks: has(features, (p) => p.amenity === "loading_dock"),
    },
  };
}

const pct = (part, whole) => (whole ? `${Math.round((100 * part) / whole)}%` : "-");

/** The Markdown report: one table per category, one column per country. */
export function report(byCountry, when) {
  const cc = Object.keys(byCountry);
  const head = `| | ${cc.join(" | ")} |\n|---|${cc.map(() => "---").join("|")}|`;
  const row = (label, get, whole) =>
    `| ${label} | ${cc
      .map((c) => {
        const m = byCountry[c];
        const v = get(m);
        return whole ? `${v} (${pct(v, whole(m))})` : `${v}`;
      })
      .join(" | ")} |`;
  return [
    "# OpenStreetMap coverage",
    "",
    `Measured ${when} by \`scripts/osm-coverage.mjs\` on the week's OpenStreetMap download (\`scripts/osm-download.sh\`). Each OSM object counts once;`,
    "a station mapped both as a point and as an area is two objects and counts twice. Data © OpenStreetMap",
    "contributors, ODbL 1.0.",
    "",
    "## Fuel stations (`amenity=fuel`)",
    "",
    head,
    row("stations", (m) => m.fuel.total),
    row("`opening_hours`", (m) => m.fuel.opening_hours, (m) => m.fuel.total),
    row("...`24/7`", (m) => m.fuel.always, (m) => m.fuel.total),
    row("...simple form (days and times)", (m) => m.fuel.simple, (m) => m.fuel.total),
    row("`brand`", (m) => m.fuel.brand, (m) => m.fuel.total),
    row("`fuel:diesel`", (m) => m.fuel.diesel, (m) => m.fuel.total),
    row("`fuel:lpg`", (m) => m.fuel.lpg, (m) => m.fuel.total),
    row("`fuel:adblue`", (m) => m.fuel.adblue, (m) => m.fuel.total),
    row("`fuel:HGV_diesel`", (m) => m.fuel.hgvDiesel, (m) => m.fuel.total),
    "",
    "## Rest and truck parking",
    "",
    head,
    row("`highway=rest_area`", (m) => m.rest.restAreas),
    row("...with `toilets`", (m) => m.rest.restAreasWithToilets, (m) => m.rest.restAreas),
    row("`highway=services`", (m) => m.rest.services),
    row("parking with `hgv=yes/designated`", (m) => m.rest.truckParking),
    row("...`fee`", (m) => m.rest.fee, (m) => m.rest.truckParking),
    row("...`capacity`", (m) => m.rest.capacity, (m) => m.rest.truckParking),
    row("...`capacity:hgv`", (m) => m.rest.capacityHgv, (m) => m.rest.truckParking),
    row("...`maxstay`", (m) => m.rest.maxstay, (m) => m.rest.truckParking),
    row("...`toilets` or `shower`", (m) => m.rest.facilities, (m) => m.rest.truckParking),
    row("any parking with `overnight`", (m) => m.rest.overnight),
    row("parking with `hgv=no`", (m) => m.rest.noHgv),
    "",
    "## Parking garages (`parking=multi-storey/underground`)",
    "",
    head,
    row("garages", (m) => m.garage.total),
    row("`maxheight`", (m) => m.garage.maxheight, (m) => m.garage.total),
    row("...a plain height in metres", (m) => m.garage.usableHeight, (m) => m.garage.total),
    row("...below 2.10 m", (m) => m.garage.under2_1, (m) => m.garage.total),
    row("`fee`", (m) => m.garage.fee, (m) => m.garage.total),
    row("`capacity`", (m) => m.garage.capacity, (m) => m.garage.total),
    "",
    "## Loading and unloading",
    "",
    head,
    row("parking with `access=delivery`", (m) => m.loading.deliveryParking),
    row("streets with `parking:*:restriction=loading_only`", (m) => m.loading.loadingOnlyStreets),
    row("...either with times (`*conditional`)", (m) => m.loading.withTimes),
    row("`amenity=loading_dock` (company docks)", (m) => m.loading.loadingDocks),
    "",
  ].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [out, ...inputs] = process.argv.slice(2);
  const byCountry = {};
  for (const arg of inputs) {
    const [cc, file] = arg.split("=");
    const features = parseGeojsonSeq(readFileSync(file, "utf8"));
    if (features.length < 100) {
      console.error(`${cc}: only ${features.length} objects in ${file}; the extract looks broken`);
      process.exit(1);
    }
    byCountry[cc] = measure(features);
  }
  writeFileSync(out, report(byCountry, new Date().toISOString().slice(0, 10)));
  console.log(`wrote ${out}`);
}
