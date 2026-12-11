// Writes speed-cameras.json: the fixed speed cameras and section controls in the Netherlands and
// Belgium, from OpenStreetMap. Run weekly by .github/workflows/rest-parkings.yml, from the same
// country extracts as the rest stops (scripts/osm-download.sh), cut down to the FILTERS below and
// clipped to boundaries/ by scripts/speed-cameras.sh. Detour reads the file (app and web) and matches
// cameras along a route itself, so nothing asks a server while a driver is on the road.
//
// Until December 2026 this asked the Overpass API directly; that failed on every server for days
// in a row (504s and error pages), and with it the weekly file.
//
// Netherlands and Belgium only, on purpose: in Germany a driver may not use a device that warns of
// speed cameras (StVO § 23 (1c)), and Luxembourg is not asked for.
//
// What OpenStreetMap holds (OSM wiki, Key:highway=speed_camera and Relation:enforcement): a camera
// is a node `highway=speed_camera`, often with `maxspeed` and sometimes `direction`; an enforcement
// relation (`type=enforcement`) ties a `device` to the road with `from`/`to` members, and
// `enforcement=average_speed` marks a section control.
//
// Usage: node scripts/speed-cameras.mjs out.json NL=nl.opl BE=be.opl
// Exits non-zero, leaving the existing file alone, when the cut has implausibly few cameras (a
// broken extract must not wipe last week's file).
import { readFileSync, writeFileSync, existsSync } from "node:fs";

export const COUNTRIES = ["NL", "BE"];
/** osmium tags-filter expressions for the cut; tags-filter adds the nodes a relation refers to. */
export const FILTERS = ["n/highway=speed_camera", "r/type=enforcement"];
/** Fewer than this many cameras in the whole cut means a broken extract, not a real week. */
export const MIN_CAMERAS = 50;

/** A `maxspeed` value in km/h, or null for anything that isn't a plain number (`NL:urban`, `signals`). */
export function speedKmh(value) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(mph)?\s*$/.exec(value ?? "");
  if (!m) return null;
  return Math.round(Number(m[1]) * (m[2] ? 1.609344 : 1));
}

const round6 = (v) => Math.round(v * 1e6) / 1e6;

/** OPL's escapes: %<hex code point>% for a character that would break the line. */
function unescapeOpl(v) {
  return v.replace(/%([0-9a-fA-F]+)%/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

function oplTags(field) {
  const tags = {};
  if (!field) return tags;
  for (const kv of field.split(",")) {
    const i = kv.indexOf("=");
    if (i > 0) tags[unescapeOpl(kv.slice(0, i))] = unescapeOpl(kv.slice(i + 1));
  }
  return tags;
}

/**
 * Reads `osmium cat -f opl` output into the shape of an Overpass `[out:json]` answer with `out geom`
 * (nodes with lat/lon and tags, relations with members carrying their node's position), so one
 * parser serves both. Lines it cannot read are skipped.
 */
export function fromOpl(text) {
  const nodes = new Map();
  const relations = [];
  for (const line of String(text).split("\n")) {
    const parts = line.trim().split(" ");
    const head = parts[0] ?? "";
    const id = Number(head.slice(1));
    if (!Number.isFinite(id) || id <= 0) continue;
    const field = (c) => parts.find((p) => p[0] === c)?.slice(1) ?? "";
    if (head[0] === "n") {
      const lon = Number(field("x")), lat = Number(field("y"));
      if (!field("x") || !field("y") || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      nodes.set(id, { type: "node", id, lat, lon, tags: oplTags(field("T")) });
    } else if (head[0] === "r") {
      const members = field("M").split(",").filter(Boolean).map((m) => {
        const at = m.indexOf("@");
        const t = { n: "node", w: "way", r: "relation" }[m[0]];
        return { type: t, ref: Number(m.slice(1, at < 0 ? undefined : at)), role: at < 0 ? "" : unescapeOpl(m.slice(at + 1)) };
      });
      relations.push({ type: "relation", id, tags: oplTags(field("T")), members });
    }
  }
  for (const r of relations) {
    for (const m of r.members) {
      const n = m.type === "node" ? nodes.get(m.ref) : undefined;
      if (n) { m.lat = n.lat; m.lon = n.lon; }
    }
  }
  // Only the cameras stand on their own, as in the Overpass answer: the other nodes are there as a
  // relation's members (a "from" or "to" is often a traffic light or a distance marker).
  const cameras = [...nodes.values()].filter((n) => n.tags.highway === "speed_camera");
  return { elements: [...cameras, ...relations] };
}

/**
 * The cameras in one Overpass `[out:json]` answer (or fromOpl's copy of one): `{ id, lat, lon, kind, maxspeed?, direction? }`,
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

function main(argv) {
  const out = argv[0] ?? "speed-cameras.json";
  const inputs = argv.slice(1).filter((a) => /^[A-Z]{2}=/.test(a)).map((a) => a.split("="));
  const elements = new Map();
  for (const [country, path] of inputs) {
    const { elements: here } = fromOpl(readFileSync(path, "utf8"));
    // A section control across a border is in both cuts, each knowing the positions of the members
    // inside its own boundary: the copy that knows more of them is kept.
    const known = (el) => (el.members ?? []).filter((m) => m.lat !== undefined).length;
    for (const el of here) {
      const key = `${el.type}${el.id}`;
      const before = elements.get(key);
      if (!before || known(el) > known(before)) elements.set(key, el);
    }
    console.log(`${country}: ${here.filter((e) => e.type === "node" && e.tags.highway === "speed_camera").length} camera nodes, ${here.filter((e) => e.type === "relation").length} enforcement relations`);
  }
  const cameras = parseOverpass({ elements: [...elements.values()] });
  console.log(`${cameras.length} cameras (${cameras.filter((c) => c.kind === "SECTION").length} section controls)`);
  if (cameras.length < MIN_CAMERAS) { console.log(`fewer than ${MIN_CAMERAS} cameras; the existing file is kept.`); process.exit(1); }
  const previous = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : null;
  if (previous && JSON.stringify(previous.cameras) === JSON.stringify(cameras)) { console.log("No change since the last file."); return; }
  const file = {
    about: "Fixed speed cameras and section controls in the Netherlands and Belgium, from OpenStreetMap. © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).",
    // The week the extract was read; the extracts carry no single data date that every source gives.
    osmDataOf: new Date().toISOString().slice(0, 10),
    countries: inputs.map(([c]) => c),
    cameras,
  };
  writeFileSync(out, JSON.stringify(file, null, 0).replace(/},\{/g, "},\n{") + "\n");
  console.log(`Wrote ${out}.`);
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2));
