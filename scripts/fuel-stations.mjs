// Writes fuel-stations.json: fuel stations in the Netherlands, Belgium, Germany and Luxembourg from
// OpenStreetMap, with
// their brand, the fuels OSM lists and the raw `opening_hours`. Detour lists the stations along the
// route and says whether each is open when the van gets there; the opening hours are parsed in the
// app (`:shared` OpeningHours), so this file keeps the text as mapped.
//
//   node scripts/fuel-stations.mjs fuel-stations.json NL=nl.geojsonseq BE=be.geojsonseq DE=... LU=...
//
// The inputs are the rest-parkings cut (scripts/rest-parkings.sh), which already holds every
// `amenity=fuel`. A station mapped both as a point and as an area is kept once: the area wins, and a
// point inside or within 30 m of a kept area is dropped.
import { createReadStream, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { centreOf, metersBetween, outerRings } from "./rest-parkings.mjs";

/** Fewer stations than this in one country means a broken extract, not a real week. */
export const MIN_STATIONS = { NL: 2500, BE: 1500, DE: 9000, LU: 150 };
const SAME_STATION_METERS = 30;
const round6 = (v) => Math.round(v * 1e6) / 1e6;
const yes = (v) => v === "yes";
const no = (v) => v === "no";

/** One station from one osmium feature, or null when it is not a usable fuel station. */
export function station(feature, country) {
  const t = feature?.properties;
  if (!t || t.amenity !== "fuel" || !feature.geometry) return null;
  if (t.access === "private" || t.access === "no" || t.disused === "yes") return null;
  const at = centreOf(feature.geometry);
  if (!at || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) return null;
  const s = { id: `${String(t["@type"] ?? "x")[0]}${t["@id"]}`, country, lat: round6(at[1]), lon: round6(at[0]) };
  const brand = t.brand ?? t.operator;
  if (brand) s.brand = String(brand);
  if (t.name && t.name !== brand) s.name = String(t.name);
  if (t.opening_hours) s.hours = String(t.opening_hours).slice(0, 200);
  // Fuels: true or false when OSM says so, absent when it doesn't (most stations say nothing).
  const fuels = { diesel: t["fuel:diesel"], hgvDiesel: t["fuel:HGV_diesel"], adblue: t["fuel:adblue"], lpg: t["fuel:lpg"], cng: t["fuel:cng"] };
  for (const [k, v] of Object.entries(fuels)) {
    if (yes(v)) s[k] = true;
    else if (no(v)) s[k] = false;
  }
  if (yes(t.hgv)) s.hgv = true;
  else if (no(t.hgv)) s.hgv = false;
  if (yes(t.automated) || t.self_service === "only") s.unstaffed = true;
  s._area = outerRings(feature.geometry).length > 0;
  return s;
}

export function build(inputs, minimum = MIN_STATIONS) {
  const out = [];
  const counts = {};
  // Each country is clipped to its own boundary, and those overlap by a few hundred metres at a
  // border: a station there is kept once, under the country read first.
  const seen = new Set();
  for (const [country, text] of inputs) {
    const areas = [];
    const points = [];
    for (const raw of typeof text === "string" ? text.split("\n") : text) {
      const line = raw.replace(/^\u001e/, "").trim();
      if (!line) continue;
      let f;
      try { f = JSON.parse(line); } catch { continue; }
      const s = station(f, country);
      if (!s) continue;
      (s._area ? areas : points).push(s);
    }
    const byId = new Map();
    for (const s of areas) byId.set(s.id, s);
    // A point within 30 m of an area station is the same station mapped twice.
    for (const p of points) {
      if (byId.has(p.id)) continue;
      const twin = areas.find((a) => Math.abs(a.lat - p.lat) < 0.001 && Math.abs(a.lon - p.lon) < 0.002 &&
        metersBetween([a.lon, a.lat], [p.lon, p.lat]) <= SAME_STATION_METERS);
      if (twin) {
        for (const k of ["brand", "name", "hours", "diesel", "hgvDiesel", "adblue", "lpg", "cng", "hgv", "unstaffed"]) if (twin[k] === undefined && p[k] !== undefined) twin[k] = p[k];
        continue;
      }
      byId.set(p.id, p);
    }
    const here = [...byId.values()].filter((st) => !seen.has(st.id));
    for (const st of here) seen.add(st.id);
    counts[country] = here.length;
    if (here.length < (minimum[country] ?? 0)) throw new Error(`${country}: only ${here.length} fuel stations`);
    out.push(...here);
  }
  for (const s of out) delete s._area;
  out.sort((a, b) => a.id.localeCompare(b.id));
  return { file: { countries: inputs.map(([c]) => c), stations: out }, counts };
}

export function report({ file, counts }) {
  const n = file.stations.length;
  const share = (pred) => `${Math.round((100 * file.stations.filter(pred).length) / Math.max(1, n))}%`;
  return [
    `${n} fuel stations: ${Object.entries(counts).map(([c, k]) => `${c} ${k}`).join(", ")}`,
    `with opening hours ${share((s) => s.hours)}, 24/7 ${share((s) => s.hours === "24/7")}, brand ${share((s) => s.brand)}`,
    `diesel yes ${share((s) => s.diesel === true)}, no ${share((s) => s.diesel === false)}; adblue ${share((s) => s.adblue === true)}; lpg ${share((s) => s.lpg === true)}; HGV diesel ${share((s) => s.hgvDiesel === true)}`,
  ].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [out, ...args] = process.argv.slice(2);
  // Read line by line, keeping only the fuel stations: Germany's cut of every object the OSM files
  // use is larger than the biggest string Node can hold (11 December 2026, ERR_STRING_TOO_LONG).
  const inputs = [];
  for (const a of args) {
    const [c, f] = a.split("=");
    const lines = [];
    for await (const line of createInterface({ input: createReadStream(f), crlfDelay: Infinity })) {
      if (line.includes('"amenity":"fuel"')) lines.push(line);
    }
    inputs.push([c, lines]);
  }
  const result = build(inputs);
  writeFileSync(out, JSON.stringify(result.file) + "\n");
  console.log(report(result));
}
