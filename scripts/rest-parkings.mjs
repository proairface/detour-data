// Writes rest-parkings.json: places along the road where a van or truck driver can stop for a break
// or the night, in the Netherlands, Belgium, Germany and Luxembourg. Run weekly by .github/workflows/rest-parkings.yml;
// Detour (app and web) reads the file and finds the places along a route itself.
//
// Where it comes from:
// - OpenStreetMap, from a country extract (scripts/osm-download.sh) cut down and clipped to
//   boundaries/ by scripts/rest-parkings.sh:
//   `highway=rest_area`, `highway=services`, and `amenity=parking` with `hgv=yes/designated`.
//   A truck parking inside a rest area or services is folded into that place. Toilets, showers,
//   fuel and food inside a place's outline count as its facilities.
// - Road operators' truck parking tables (DATEX II 2), for the number of truck spaces, which
//   OpenStreetMap has for 3 to 5% of truck parkings (coverage-report.md):
//   - NDW's current table (CC0), fetched each run: 8 sites, with live occupancy elsewhere.
//   - sources/truck-parkings-datex.json, extracted once by `--extract` from two old tables that do
//     not change: AWV's Flemish table of November 2021 (CC BY, transportdata.be) and NDW's Dutch
//     table of July 2016 (the EU access point's copy, data.europa.eu dataset `etpa`).
//   A table's site joins the OSM place within MATCH_METERS of it. A site no OSM place is near is
//   left out, unless it comes from NDW's current table: an old table can list a parking that has
//   since gone.
//
// Usage:
//   node scripts/rest-parkings.mjs out.json NL=nl.geojsonseq BE=be.geojsonseq DE=... LU=... [ndw-table.xml]
//   node scripts/rest-parkings.mjs --extract out.json AWV:2021=awv.xml NDW:2016=ndw-2016.xml
// Exits non-zero, leaving the existing file alone, when a country gives implausibly few places.
import { createReadStream, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";

/** The `osmium tags-filter` expressions the workflow uses; kept here so a test pins them. */
export const FILTERS = [
  "nwr/highway=rest_area,services",
  "nwr/amenity=parking",
  "nwr/amenity=fuel,toilets,shower,restaurant,fast_food,cafe",
];
/** Fewer places than this in one country means a broken extract, not a real week. */
export const MIN_PLACES = { NL: 300, BE: 150, DE: 800, LU: 80 };
/** A table's site this close to an OSM place (or inside its outline) belongs to it. */
export const MATCH_METERS = 150;
const FOOD = new Set(["restaurant", "fast_food", "cafe"]);

const round6 = (v) => Math.round(v * 1e6) / 1e6;

// ---------- Geometry (small areas, so a flat projection around the point is good enough) ----------

const M_PER_DEG = 111_320;

export function metersBetween(a, b) {
  const kx = M_PER_DEG * Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180);
  return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * M_PER_DEG);
}

/** Outer rings of a GeoJSON geometry, as lists of [lon, lat]. Empty for a point or a line. */
export function outerRings(geometry) {
  if (geometry?.type === "Polygon") return [geometry.coordinates[0]];
  if (geometry?.type === "MultiPolygon") return geometry.coordinates.map((p) => p[0]);
  return [];
}

/** The centre of a geometry, [lon, lat]: a ring's area centroid, a line's middle vertex, or the point. */
export function centreOf(geometry) {
  if (!geometry) return null;
  if (geometry.type === "Point") return geometry.coordinates;
  const rings = outerRings(geometry);
  if (rings.length) {
    let best = null;
    for (const ring of rings) {
      let a = 0, cx = 0, cy = 0;
      for (let i = 0; i < ring.length - 1; i++) {
        const [x0, y0] = ring[i], [x1, y1] = ring[i + 1];
        const f = x0 * y1 - x1 * y0;
        a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
      }
      if (a === 0) continue;
      if (!best || Math.abs(a) > Math.abs(best.a)) best = { a, c: [cx / (3 * a), cy / (3 * a)] };
    }
    if (best) return best.c;
  }
  const line = geometry.type === "LineString" ? geometry.coordinates : geometry.type === "MultiLineString" ? geometry.coordinates[0] : null;
  return line?.length ? line[Math.floor(line.length / 2)] : null;
}

function inRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Metres from p to the outline of `rings` (0 inside), or to `centre` when there is no outline. */
export function distanceTo(p, rings, centre) {
  if (!rings.length) return metersBetween(p, centre);
  let best = Infinity;
  for (const ring of rings) {
    if (inRing(p, ring)) return 0;
    const kx = M_PER_DEG * Math.cos((p[1] * Math.PI) / 180);
    for (let i = 0; i < ring.length - 1; i++) {
      const ax = (ring[i][0] - p[0]) * kx, ay = (ring[i][1] - p[1]) * M_PER_DEG;
      const bx = (ring[i + 1][0] - p[0]) * kx, by = (ring[i + 1][1] - p[1]) * M_PER_DEG;
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (-ax * dx - ay * dy) / len2));
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}

// ---------- OpenStreetMap ----------

const yes = (v) => v === "yes" || v === "designated";

/** A whole number of spaces, or null ("approx. 20", "-1" and the like are not used). */
export function spaces(value) {
  const m = /^\s*(\d{1,4})\s*$/.exec(value ?? "");
  return m ? Number(m[1]) : null;
}

/** OpenStreetMap's `maxstay` in minutes, for the plain forms ("2 hours", "30 min", "1 day"); null otherwise. */
export function maxstayMinutes(value) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(minutes?|mins?|hours?|hrs?|h|days?)\s*$/i.exec(value ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const minutes = unit.startsWith("d") ? n * 1440 : unit.startsWith("h") ? n * 60 : n;
  return minutes > 0 && minutes <= 14 * 1440 ? Math.round(minutes) : null;
}

/**
 * Sorts osmium's exported features into what `build` needs. osmium writes a closed way with area
 * tags twice, as a LineString and as a MultiPolygon; the area wins, so facilities can be found
 * inside it. Features are `{ type: "Feature", geometry, properties }` with `@type` and `@id`.
 */
export class OsmCollector {
  constructor() {
    this.areas = new Map(); // rest areas and services, by OSM key
    this.parkings = new Map(); // truck parkings
    this.facilities = []; // { at: [lon, lat], kind }
  }

  add(f) {
    const t = f?.properties;
    if (!t || !f.geometry) return;
    const key = `${String(t["@type"] ?? "x")[0]}${t["@id"]}`;
    const area = outerRings(f.geometry).length > 0;
    if (t.highway === "rest_area" || t.highway === "services") {
      const old = this.areas.get(key);
      if (!old || (area && !old.area)) this.areas.set(key, { key, tags: t, geometry: f.geometry, area });
    } else if (t.amenity === "parking") {
      if (!yes(t.hgv)) return;
      const old = this.parkings.get(key);
      if (!old || (area && !old.area)) this.parkings.set(key, { key, tags: t, geometry: f.geometry, area });
    } else if (t.amenity) {
      const kind = t.amenity === "fuel" ? "fuel" : t.amenity === "toilets" ? "toilets" : t.amenity === "shower" ? "shower" : FOOD.has(t.amenity) ? "food" : null;
      const at = kind && centreOf(f.geometry);
      if (at) this.facilities.push({ at, kind });
    }
  }
}

/** Reads one osmium GeoJSON text sequence line by line (an optional RS in front); broken lines are skipped. */
export function addLine(collector, raw) {
  const line = raw.replace(/^\u001e/, "").trim();
  if (!line) return;
  try { collector.add(JSON.parse(line)); } catch { /* skipped */ }
}

function placeFromOsm(item, kind) {
  const t = item.tags;
  const centre = centreOf(item.geometry);
  if (!centre || !Number.isFinite(centre[0]) || !Number.isFinite(centre[1])) return null;
  const p = { id: item.key, lat: round6(centre[1]), lon: round6(centre[0]), kind };
  if (t.name) p.name = String(t.name);
  if (yes(t.hgv)) p.hgv = true;
  else if (t.hgv === "no") p.hgv = false;
  const trucks = spaces(t["capacity:hgv"]) ?? (kind === "TRUCK_PARKING" && t.hgv === "designated" ? spaces(t.capacity) : null);
  if (trucks !== null) { p.truckSpaces = trucks; p.truckSpacesFrom = "OSM"; }
  if (t.fee === "yes") p.fee = true; else if (t.fee === "no") p.fee = false;
  if (t.toilets === "yes") p.toilets = true;
  if (t.shower === "yes") p.shower = true;
  if (t.overnight === "yes") p.overnight = true; else if (t.overnight === "no") p.overnight = false;
  const stay = maxstayMinutes(t.maxstay);
  if (stay !== null) p.maxstayMinutes = stay;
  const rings = outerRings(item.geometry);
  return { place: p, rings, centre, box: boxOf(rings) };
}

/** [minLon, minLat, maxLon, maxLat] of the rings, or null. */
function boxOf(rings) {
  if (!rings.length) return null;
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of rings) for (const [x, y] of r) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return b;
}

const inBox = (p, b) => b && p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];

// ---------- DATEX II truck parking tables ----------

const tag = (xml, name) => new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?${name}>`).exec(xml)?.[1]?.trim();
const tagsAll = (xml, name) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([^<]*)</(?:\\w+:)?${name}>`, "g"))].map((m) => m[1].trim());
const block = (xml, name) => new RegExp(`<(?:\\w+:)?${name}[\\s>][\\s\\S]*?</(?:\\w+:)?${name}>`).exec(xml)?.[0] ?? "";
const blocks = (xml, name) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}[\\s>][\\s\\S]*?</(?:\\w+:)?${name}>`, "g"))].map((m) => m[0]);
const unescape = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/**
 * The parking sites in one DATEX II (version 2) parking table: `{ id, name, lat, lon, trucks,
 * free, toilets, shower, fuel, food }`. `trucks` adds up the groups of spaces for lorries (null
 * when the table gives none); a site with no usable position is skipped.
 */
export function parseDatex(xml) {
  const out = [];
  for (const rec of blocks(String(xml ?? ""), "parkingRecord")) {
    const id = /<(?:\w+:)?parkingRecord[^>]*\sid="([^"]+)"/.exec(rec)?.[1];
    const loc = block(rec, "parkingLocation");
    const lat = Number(tag(loc, "latitude")), lon = Number(tag(loc, "longitude"));
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) continue;
    const name = tagsAll(block(rec, "parkingName"), "value").find((v) => v) ?? null;
    let trucks = null;
    for (const g of blocks(rec, "groupOfParkingSpaces")) {
      if (!/<(?:\w+:)?vehicleType>lorry</.test(g)) continue;
      const n = spaces(tag(g, "parkingNumberOfSpaces"));
      if (n !== null) trucks = (trucks ?? 0) + n;
    }
    const equipment = new Set(tagsAll(rec, "equipmentType"));
    const services = new Set(tagsAll(rec, "serviceFacilityType"));
    const free = tag(rec, "freeOfCharge");
    out.push({
      id,
      name: name ? unescape(name) : null,
      lat: round6(lat),
      lon: round6(lon),
      trucks,
      free: free === "true" ? true : free === "false" ? false : null,
      toilets: equipment.has("toilet"),
      shower: equipment.has("shower"),
      fuel: services.has("petrolStation"),
      food: services.has("restaurant") || services.has("restaurantSelfService") || services.has("cafe"),
    });
  }
  return out;
}

// ---------- Building the file ----------

/**
 * The places, from what `OsmCollector` gathered for one or more countries and the table sites.
 * `tables` is a list of `{ from, current, sites }` in order of trust: the first table that has a
 * site near a place gives its truck spaces. `current` marks a table whose sites stay in without an
 * OSM place nearby.
 */
export function build(collector, tables = []) {
  const entries = [];
  for (const item of collector.areas.values()) {
    const e = placeFromOsm(item, item.tags.highway === "services" ? "SERVICES" : "REST_AREA");
    if (e) entries.push(e);
  }
  // A truck parking inside a rest area or services is part of it, not a place of its own.
  const areas = entries.filter((e) => e.rings.length);
  for (const item of collector.parkings.values()) {
    const e = placeFromOsm(item, "TRUCK_PARKING");
    if (!e) continue;
    const parent = areas.find((a) => inBox(e.centre, a.box) && distanceTo(e.centre, a.rings, a.centre) === 0);
    if (!parent) { entries.push(e); continue; }
    const p = parent.place;
    if (p.hgv !== false) p.hgv = true;
    if (e.place.truckSpaces !== undefined && p.truckSpaces === undefined) { p.truckSpaces = e.place.truckSpaces; p.truckSpacesFrom = "OSM"; }
    else if (e.place.truckSpaces !== undefined && p.truckSpacesFrom === "OSM") p.truckSpaces += e.place.truckSpaces;
    if (p.fee === undefined && e.place.fee !== undefined) p.fee = e.place.fee;
    for (const k of ["toilets", "shower", "overnight", "maxstayMinutes"]) if (p[k] === undefined && e.place[k] !== undefined) p[k] = e.place[k];
  }
  // Facilities inside a place's outline.
  for (const f of collector.facilities) {
    for (const a of areas) {
      if (inBox(f.at, a.box) && distanceTo(f.at, a.rings, a.centre) === 0) a.place[f.kind] = true;
    }
  }
  // Table sites: each joins its nearest place within MATCH_METERS.
  const taken = new Set();
  const counts = {};
  for (const table of tables) {
    const c = (counts[table.from] = { sites: table.sites.length, joined: 0, alone: 0 });
    for (const s of table.sites) {
      const at = [s.lon, s.lat];
      let best = null, bestD = Infinity;
      for (const e of entries) {
        if (Math.abs(e.centre[1] - s.lat) > 0.02 || Math.abs(e.centre[0] - s.lon) > 0.03) continue;
        const d = distanceTo(at, e.rings, e.centre);
        if (d < bestD) { bestD = d; best = e; }
      }
      if (best && bestD <= MATCH_METERS) {
        c.joined++;
        joinSite(best.place, s, table, taken);
      } else if (table.current) {
        c.alone++;
        const p = { id: `datex:${s.id}`, lat: s.lat, lon: s.lon, kind: "TRUCK_PARKING", hgv: true };
        if (s.name) p.name = s.name;
        joinSite(p, s, table, taken);
        entries.push({ place: p, rings: [], centre: at, box: null });
      }
    }
  }
  const places = entries.map((e) => e.place).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { places, counts };
}

function joinSite(p, s, table, taken) {
  if (table.current && s.id.startsWith("NL-12_")) p.ndw = s.id;
  // A count already in OSM is newer than an old table's; NDW's current table beats both.
  const osmCount = p.truckSpacesFrom === "OSM" && !table.current;
  if (!taken.has(p.id) && !osmCount && s.trucks !== null && s.trucks > 0) {
    p.truckSpaces = s.trucks;
    p.truckSpacesFrom = table.from;
    taken.add(p.id);
  }
  if (!p.name && s.name) p.name = s.name;
  p.hgv = p.hgv === false ? false : true;
  if (p.fee === undefined && s.free !== null) p.fee = !s.free;
  for (const k of ["toilets", "shower", "fuel", "food"]) if (s[k]) p[k] = true;
}

// ---------- Command line ----------

async function readSeq(path, collector) {
  const rl = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const line of rl) addLine(collector, line);
}

async function main(argv) {
  if (argv[0] === "--extract") {
    // One-off: the old tables, cut down to the fields `build` uses, for sources/.
    const out = argv[1];
    const tables = argv.slice(2).map((a) => {
      const [from, path] = a.split("=");
      return { from: from.replace(":", " "), sites: parseDatex(readFileSync(path, "utf8")) };
    });
    writeFileSync(out, JSON.stringify({ about: "Truck parking sites from road operators' DATEX II tables, cut down by scripts/rest-parkings.mjs --extract. See README.md for where each table came from and its licence.", tables }).replace(/},\{/g, "},\n{") + "\n");
    tables.forEach((t) => console.log(`${t.from}: ${t.sites.length} sites, ${t.sites.filter((s) => s.trucks).length} with truck spaces`));
    return;
  }
  const out = argv[0] ?? "rest-parkings.json";
  const inputs = argv.slice(1).filter((a) => /^[A-Z]{2}=/.test(a));
  const ndwPath = argv.slice(1).find((a) => !/^[A-Z]{2}=/.test(a));
  const countries = [];
  const collector = new OsmCollector();
  for (const arg of inputs) {
    const [country, path] = arg.split("=");
    const before = collector.areas.size + collector.parkings.size;
    await readSeq(path, collector);
    const n = collector.areas.size + collector.parkings.size - before;
    console.log(`${country}: ${n} rest areas, services and truck parkings in OSM`);
    if (n < (MIN_PLACES[country] ?? 1)) { console.log(`${country}: fewer than ${MIN_PLACES[country]}, the existing file is kept.`); process.exit(1); }
    countries.push(country);
  }
  const tables = [];
  if (ndwPath) tables.push({ from: "NDW", current: true, sites: parseDatex(readFileSync(ndwPath, "utf8")) });
  const old = JSON.parse(readFileSync(new URL("../sources/truck-parkings-datex.json", import.meta.url), "utf8"));
  for (const t of old.tables) tables.push({ from: t.from, current: false, sites: t.sites });
  const { places, counts } = build(collector, tables);
  for (const [from, c] of Object.entries(counts)) console.log(`${from}: ${c.sites} sites, ${c.joined} joined an OSM place, ${c.alone} kept on their own`);
  console.log(`${places.length} places, ${places.filter((p) => p.truckSpaces).length} with truck spaces, ${places.filter((p) => p.hgv === false).length} closed to trucks`);
  const previous = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : null;
  if (previous && JSON.stringify(previous.places) === JSON.stringify(places)) { console.log("No change since the last file."); return; }
  const file = {
    about: "Rest areas, services and truck parkings in the Netherlands, Belgium, Germany and Luxembourg. Places: © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright). Truck spaces where truckSpacesFrom says so: NDW (CC0) and Agentschap Wegen en Verkeer (AWV, CC BY).",
    countries,
    places,
  };
  writeFileSync(out, JSON.stringify(file, null, 0).replace(/},\{/g, "},\n{") + "\n");
  console.log(`Wrote ${out}.`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main(process.argv.slice(2));
