// Writes parking-garages.json: car parks with a roof (multi-storey and underground) in the
// Netherlands, Belgium, Germany and Luxembourg with their maximum vehicle height where known, so a van driver can see
// which garage near a stop the van fits in. Places from OpenStreetMap (the same osmium cut as
// rest-parkings.json, which keeps every amenity=parking), heights from OSM's `maxheight` and from
// the RDW's Open Data Parkeren (CC0: the municipalities' own register). Where both give a height
// the lower one is used: a garage that is said to be too low is not one to try.
//
// Usage: node scripts/parking-garages.mjs out.json NL=nl.geojsonseq BE=be.geojsonseq [rdw-dir]
// where rdw-dir holds the RDW tables as Socrata JSON: area.json (PARKEERGEBIED, usage GARAGEP),
// geometry.json (GEOMETRIE GEBIED), geo.json (GEO Parkeer Garages), spec.json (SPECIFICATIES
// PARKEERGEBIED) and names.json (GEBIED).

import { createReadStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { centreOf, distanceTo, metersBetween, outerRings } from "./rest-parkings.mjs";

export const MIN_GARAGES = { NL: 500, BE: 150, DE: 1500, LU: 50 };
/** An RDW garage joins an OSM garage within this distance of its outline. */
export const MATCH_METERS = 150;
/** Heights outside this range are typing errors or placeholders (the RDW has many "1.00 m"). */
export const MIN_HEIGHT = 1.5;
export const MAX_HEIGHT = 4.5;

const round6 = (v) => Math.round(v * 1e6) / 1e6;
const GARAGE = new Set(["multi-storey", "underground"]);

/**
 * OSM's `maxheight` in metres, for the forms seen on signs: "2.1", "2,10", "2.1 m", "210 cm",
 * "6'6\"". Null for "default", "none", "below_default" and anything else.
 */
export function heightMeters(value) {
  if (value == null) return null;
  const s = String(value).trim().toLowerCase();
  let m;
  let h = null;
  if ((m = /^(\d+(?:[.,]\d+)?)\s*(m)?$/.exec(s))) h = Number(m[1].replace(",", "."));
  else if ((m = /^(\d+)\s*cm$/.exec(s))) h = Number(m[1]) / 100;
  else if ((m = /^(\d+)\s*'\s*(?:(\d+)\s*")?$/.exec(s))) h = (Number(m[1]) * 12 + Number(m[2] ?? 0)) * 0.0254;
  if (h === null || !Number.isFinite(h)) return null;
  // A whole number like "210" is centimetres written without the unit.
  if (h >= 100 && h <= 450) h /= 100;
  return h >= MIN_HEIGHT && h <= MAX_HEIGHT ? Math.round(h * 100) / 100 : null;
}

/** The RDW's `maximumvehicleheight` (centimetres) in metres, or null when 0, missing or implausible. */
export function rdwHeight(value) {
  const cm = Number(value);
  if (!Number.isFinite(cm) || cm <= 0) return null;
  const h = cm / 100;
  return h >= MIN_HEIGHT && h <= MAX_HEIGHT ? h : null;
}

/** A WKT POINT as [lon, lat], or null. */
export function wktPoint(wkt) {
  const m = /^\s*POINT\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)/i.exec(String(wkt ?? ""));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** First outer ring of WKT POLYGON / MULTIPOLYGON as [[lon, lat], ...], or null. */
export function wktRing(wkt) {
  const m = /\(\(\s*([^()]+?)\s*\)/.exec(String(wkt ?? ""));
  if (!m) return null;
  const ring = m[1].split(",").map((p) => p.trim().split(/\s+/).map(Number)).filter((p) => p.length >= 2 && p.every(Number.isFinite));
  return ring.length >= 3 ? ring : null;
}

/** Keeps OSM car parks with a roof, by key; a closed way's area version wins over its line. */
export class GarageCollector {
  constructor() { this.garages = new Map(); }
  add(f) {
    const t = f?.properties;
    if (!t || !f.geometry || t.amenity !== "parking" || !GARAGE.has(t.parking)) return;
    if (t.access === "private" || t.access === "no") return;
    const key = `${String(t["@type"] ?? "x")[0]}${t["@id"]}`;
    const area = outerRings(f.geometry).length > 0;
    const old = this.garages.get(key);
    if (!old || (area && !old.area)) this.garages.set(key, { key, tags: t, geometry: f.geometry, area });
  }
  addLine(raw) {
    const line = raw.replace(/^\u001e/, "").trim();
    if (!line) return;
    try { this.add(JSON.parse(line)); } catch { /* skipped */ }
  }
}

/**
 * The RDW's garages that are valid on [today] (yyyymmdd), each with a position (the centre of its
 * outline, or the GEO table's point) and a height. Garages without a position are dropped.
 */
export function rdwGarages(t, today) {
  const valid = (end) => !end || String(end).slice(0, 8) >= today;
  const k = (r) => `${r.areamanagerid}|${r.areaid}`;
  const names = new Map(t.names.filter((r) => valid(r.enddatearea)).map((r) => [k(r), r.areadesc]));
  const height = new Map(t.spec.filter((r) => valid(r.enddatespecifications)).map((r) => [k(r), r]));
  const where = new Map();
  for (const r of t.geo) {
    const lat = Number(r.location?.latitude), lon = Number(r.location?.longitude);
    if (valid(r.enddataarea) && Number.isFinite(lat) && Number.isFinite(lon) && lat !== 0) where.set(k(r), [lon, lat]);
  }
  for (const r of t.geometry) {
    if (!valid(r.enddatearea)) continue;
    const ring = wktRing(r.areageometryastext);
    const c = ring ? centreOf({ type: "Polygon", coordinates: [ring.concat([ring[0]])] }) : wktPoint(r.areageometryastext);
    if (c && Number.isFinite(c[0]) && Number.isFinite(c[1])) where.set(k(r), c);
  }
  // A garage is one the area table calls GARAGEP, or one in the GEO garage table (whose ids the
  // area table doesn't always carry).
  const garages = new Map(t.area.filter((a) => a.usageid === "GARAGEP").map((a) => [k(a), a]));
  for (const r of t.geo) if (!garages.has(k(r))) garages.set(k(r), { ...r, areaname: r.areadesc });
  const out = [];
  for (const a of garages.values()) {
    const at = where.get(k(a));
    if (!at) continue;
    const spec = height.get(k(a));
    const capacity = Number(spec?.capacity);
    out.push({
      key: k(a), at, name: names.get(k(a)) ?? a.areaname ?? null,
      height: rdwHeight(spec?.maximumvehicleheight),
      capacity: Number.isInteger(capacity) && capacity > 0 && capacity < 20000 ? capacity : null,
    });
  }
  return out;
}

/** Joins the RDW's garages onto OSM's and returns the places for the file, sorted by id. */
export function build(collector, rdw = []) {
  const items = [];
  for (const g of collector.garages.values()) {
    const centre = centreOf(g.geometry);
    if (!centre || !Number.isFinite(centre[0]) || !Number.isFinite(centre[1])) continue;
    const t = g.tags;
    const p = { id: g.key, lat: round6(centre[1]), lon: round6(centre[0]) };
    if (t.name) p.name = String(t.name);
    const h = heightMeters(t.maxheight ?? t["maxheight:physical"]);
    if (h !== null) { p.maxHeight = h; p.heightFrom = "OSM"; }
    if (t.parking === "underground") p.underground = true;
    if (t.fee === "yes") p.fee = true; else if (t.fee === "no") p.fee = false;
    const cap = Number(t.capacity);
    if (Number.isInteger(cap) && cap > 0 && cap < 20000) p.capacity = cap;
    items.push({ p, rings: outerRings(g.geometry), centre });
  }
  let joined = 0, alone = 0;
  for (const r of rdw) {
    let best = null, bestD = MATCH_METERS;
    for (const it of items) {
      if (Math.abs(it.centre[1] - r.at[1]) > 0.01 || Math.abs(it.centre[0] - r.at[0]) > 0.02) continue;
      const d = distanceTo(r.at, it.rings, it.centre);
      if (d <= bestD) { best = it; bestD = d; }
    }
    if (best) {
      joined++;
      const p = best.p;
      if (r.height !== null && (p.maxHeight === undefined || r.height < p.maxHeight)) { p.maxHeight = r.height; p.heightFrom = "RDW"; }
      if (!p.name && r.name) p.name = r.name;
      if (p.capacity === undefined && r.capacity !== null) p.capacity = r.capacity;
    } else {
      alone++;
      const p = { id: `rdw:${r.key}`, lat: round6(r.at[1]), lon: round6(r.at[0]) };
      if (r.name) p.name = r.name;
      if (r.height !== null) { p.maxHeight = r.height; p.heightFrom = "RDW"; }
      if (r.capacity !== null) p.capacity = r.capacity;
      items.push({ p, rings: [], centre: r.at });
    }
  }
  const places = items.map((i) => i.p).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { places, joined, alone };
}

/** Today as yyyymmdd, UTC. */
const today = () => new Date().toISOString().slice(0, 10).replace(/-/g, "");

async function main(argv) {
  const out = argv[0] ?? "parking-garages.json";
  const inputs = argv.slice(1).filter((a) => /^[A-Z]{2}=/.test(a));
  const rdwDir = argv.slice(1).find((a) => !/^[A-Z]{2}=/.test(a));
  const collector = new GarageCollector();
  const countries = [];
  for (const arg of inputs) {
    const [country, path] = arg.split("=");
    const before = collector.garages.size;
    const rl = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
    for await (const line of rl) collector.addLine(line);
    const n = collector.garages.size - before;
    console.log(`${country}: ${n} garages in OSM, ${[...collector.garages.values()].slice(before).filter((g) => heightMeters(g.tags.maxheight ?? g.tags["maxheight:physical"]) !== null).length} with a height`);
    if (n < (MIN_GARAGES[country] ?? 1)) { console.log(`${country}: fewer than ${MIN_GARAGES[country]}, the existing file is kept.`); process.exit(1); }
    countries.push(country);
  }
  let rdw = [];
  if (rdwDir) {
    const read = (f) => JSON.parse(readFileSync(`${rdwDir}/${f}`, "utf8"));
    rdw = rdwGarages({ area: read("area.json"), geometry: read("geometry.json"), geo: read("geo.json"), spec: read("spec.json"), names: read("names.json") }, today());
    console.log(`RDW: ${rdw.length} garages with a position, ${rdw.filter((r) => r.height !== null).length} with a height`);
  }
  const { places, joined, alone } = build(collector, rdw);
  console.log(`RDW: ${joined} joined an OSM garage, ${alone} kept on their own`);
  console.log(`${places.length} garages, ${places.filter((p) => p.maxHeight !== undefined).length} with a height (${places.filter((p) => p.heightFrom === "RDW").length} from the RDW)`);
  const previous = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : null;
  if (previous && JSON.stringify(previous.places) === JSON.stringify(places)) { console.log("No change since the last file."); return; }
  const file = {
    about: "Multi-storey and underground car parks in the Netherlands, Belgium, Germany and Luxembourg with their maximum vehicle height where known. Places: © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright). Heights where heightFrom is RDW: RDW Open Data Parkeren (CC0).",
    countries,
    places,
  };
  writeFileSync(out, JSON.stringify(file).replace(/},\{/g, "},\n{") + "\n");
  console.log(`Wrote ${out}.`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main(process.argv.slice(2));
