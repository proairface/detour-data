// Writes speed-cameras.json: the fixed speed cameras and section controls in the Netherlands and
// Belgium, from OpenStreetMap through the Overpass API. Run weekly by
// .github/workflows/speed-cameras.yml; Detour reads the file (app and web) and matches cameras
// along a route itself, so nothing asks Overpass while a driver is on the road.
//
// What OpenStreetMap holds (OSM wiki, Key:highway=speed_camera and Relation:enforcement): a camera
// is a node `highway=speed_camera`, often with `maxspeed` and sometimes `direction`; an enforcement
// relation (`type=enforcement`) ties a `device` to the road with `from`/`to` members, and
// `enforcement=average_speed` marks a section control.
//
// Usage: node scripts/speed-cameras.mjs [out.json] [raw.json]
// Exits non-zero, leaving the existing file alone, when no Overpass server gives a usable answer or
// the answer has implausibly few cameras (a half-loaded mirror must not wipe last week's file).
import { readFileSync, writeFileSync, existsSync } from "node:fs";

export const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
export const COUNTRIES = ["NL", "BE"];
/** Fewer than this many cameras in the whole answer means a broken answer, not a real week. */
export const MIN_CAMERAS = 50;
const USER_AGENT = "Detour/1 (weekly speed-camera list; github.com/proairface/detour-data)";

export function overpassQuery(countries = COUNTRIES) {
  const areas = countries.map((c, i) => `area["ISO3166-1"="${c}"]["admin_level"="2"]->.a${i};`).join("");
  const each = (sel) => countries.map((_, i) => `${sel}(area.a${i});`).join("");
  return `[out:json][timeout:180];${areas}(${each('node["highway"="speed_camera"]')})->.c;(${each('relation["type"="enforcement"]')})->.r;.c out body;.r out geom;`;
}

/** A `maxspeed` value in km/h, or null for anything that isn't a plain number (`NL:urban`, `signals`). */
export function speedKmh(value) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(mph)?\s*$/.exec(value ?? "");
  if (!m) return null;
  return Math.round(Number(m[1]) * (m[2] ? 1.609344 : 1));
}

const round6 = (v) => Math.round(v * 1e6) / 1e6;

/**
 * The cameras in one Overpass `[out:json]` answer: `{ id, lat, lon, kind, maxspeed?, direction? }`,
 * kind "FIXED" for a camera node, "SECTION" for the start of a section control, which also carries
 * `end: [lat, lon]` when its relation has a `to` member. A camera that is a section control's device
 * appears once, as the section; a fixed one takes its relation's speed when the node has none.
 */
export function parseOverpass(json) {
  const elements = Array.isArray(json?.elements) ? json.elements : [];
  const byNode = new Map();
  for (const el of elements) {
    if (el.type !== "node" || !Number.isFinite(el.lat) || !Number.isFinite(el.lon)) continue;
    const t = el.tags ?? {};
    const cam = { id: `n${el.id}`, lat: round6(el.lat), lon: round6(el.lon), kind: "FIXED" };
    const speed = speedKmh(t.maxspeed);
    if (speed) cam.maxspeed = speed;
    if (t.direction) cam.direction = String(t.direction);
    byNode.set(el.id, cam);
  }
  const sections = [];
  for (const el of elements) {
    if (el.type !== "relation") continue;
    const t = el.tags ?? {};
    const members = Array.isArray(el.members) ? el.members : [];
    const point = (role) => {
      const m = members.find((x) => x.role === role && x.type === "node" && Number.isFinite(x.lat) && Number.isFinite(x.lon));
      return m ? [round6(m.lat), round6(m.lon)] : null;
    };
    const speed = speedKmh(t.maxspeed);
    const deviceRef = members.find((x) => x.role === "device" && x.type === "node")?.ref;
    if (t.enforcement === "average_speed") {
      const from = point("from") ?? point("device");
      if (!from) continue;
      const s = { id: `r${el.id}`, lat: from[0], lon: from[1], kind: "SECTION" };
      const to = point("to");
      if (to) s.end = to;
      if (speed) s.maxspeed = speed;
      sections.push(s);
      if (deviceRef !== undefined) byNode.delete(deviceRef);
    } else if (t.enforcement === "maxspeed" && deviceRef !== undefined) {
      const cam = byNode.get(deviceRef);
      if (cam && !cam.maxspeed && speed) cam.maxspeed = speed;
    }
  }
  return [...byNode.values(), ...sections].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

async function ask(server, query) {
  const res = await fetch(server, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT },
    body: "data=" + encodeURIComponent(query),
    signal: AbortSignal.timeout(240_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status}: ${text.slice(0, 200)}`);
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`not JSON: ${text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").slice(0, 200)}`); }
  if (json.remark && !json.elements?.length) throw new Error(json.remark.slice(0, 200));
  return json;
}

async function main() {
  const out = process.argv[2] ?? "speed-cameras.json";
  const rawOut = process.argv[3];
  const query = overpassQuery();
  for (const server of OVERPASS) {
    const host = new URL(server).host;
    let json;
    try { json = await ask(server, query); } catch (e) { console.log(`${host}: ${e.message}`); continue; }
    const cameras = parseOverpass(json);
    console.log(`${host}: ${json.elements.length} elements, ${cameras.length} cameras (${cameras.filter((c) => c.kind === "SECTION").length} section controls), OSM data of ${json.osm3s?.timestamp_osm_base ?? "?"}`);
    if (cameras.length < MIN_CAMERAS) { console.log(`${host}: fewer than ${MIN_CAMERAS} cameras, not used`); continue; }
    if (rawOut) writeFileSync(rawOut, JSON.stringify(json));
    const previous = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : null;
    if (previous && JSON.stringify(previous.cameras) === JSON.stringify(cameras)) { console.log("No change since the last file."); return; }
    const file = {
      about: "Fixed speed cameras and section controls in the Netherlands and Belgium, from OpenStreetMap. © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).",
      osmDataOf: json.osm3s?.timestamp_osm_base ?? null,
      countries: COUNTRIES,
      cameras,
    };
    writeFileSync(out, JSON.stringify(file, null, 0).replace(/},\{/g, "},\n{") + "\n");
    console.log(`Wrote ${out}.`);
    return;
  }
  console.log("No Overpass server gave a usable answer; the existing file is kept.");
  process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
