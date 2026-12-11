// Writes emission-zones.json: low and zero emission zones (milieuzones, ZE-zones, LEZ) in the
// Netherlands, Belgium, Germany and Luxembourg from OpenStreetMap, as simplified outlines with the tags that say who may
// enter. Detour only tells the driver that a stop or the route lies inside one and names it: the
// rules per vehicle (fuel, Euro class, date of first registration, exemptions) are too varied and
// too often changed to apply from map tags, so the driver is pointed to the zone's own page.
//
//   node scripts/emission-zones.mjs emission-zones.json NL=nl.geojsonseq BE=be.geojsonseq
//
// The inputs are `osmium export` output of the FILTERS cut (scripts/emission-zones.sh). Areas only:
// a zone mapped as a line or point has no inside to test.
import { readFileSync, writeFileSync } from "node:fs";

export const FILTERS = ["wr/boundary=low_emission_zone"];

/** Outline points closer than this to the simplified line are dropped (metres). */
export const SIMPLIFY_METERS = 15;
/** Tags kept for the app: the name, where to read the rules, and the rule tags themselves. */
const KEEP = /^(name|name:(nl|fr|de|en)|website|url|operator|start_date|end_date|access|low_emission_zone(:.*)?|zero_emission_zone(:.*)?|zone:.*|motor_vehicle(:.*)?|hgv(:.*)?|goods(:.*)?|motorcar(:.*)?)$/;

function toMeters(lat0) {
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  return ([lon, lat]) => [lon * kx, lat * 110_574];
}

/** Douglas-Peucker on one closed ring, in local metres; keeps the ring closed and at least 4 points. */
export function simplifyRing(ring, tolerance = SIMPLIFY_METERS) {
  if (ring.length <= 4) return ring;
  const m = toMeters(ring[0][1]);
  const pts = ring.map(m);
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[ring.length - 1] = 1;
  const stack = [[0, ring.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let worst = -1, at = -1;
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > tolerance) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  const out = ring.filter((_, i) => keep[i]);
  if (out.length >= 4) return out;
  // A ring simplified to a sliver keeps its three farthest-apart points.
  const step = Math.floor((ring.length - 1) / 3);
  return [ring[0], ring[step], ring[2 * step], ring[0]];
}

const round = (n) => Math.round(n * 1e5) / 1e5;

/** A rule tag: who may or may not enter (`motor_vehicle:conditional`, `hgv:conditional`, ...). */
const RULE = /^(motor_vehicle|hgv|goods|motorcar|access)(:.*)?$|^(low|zero)_emission_zone:/;
/**
 * A name that says what the area is, in Dutch, French, English or German. German zones are
 * "Umweltzone ..." with `access=green_sticker_germany` and no other rule tag (Berlin, Köln: 11
 * December 2026), so without "umwelt" here the weekly run kept 3 German zones of dozens.
 */
const ZONE_NAME = /milieu|emissie|émission|emission|umwelt|\blez\b|\bze-?zone/i;
/** A zone for mopeds only (Amsterdam's, a campus's): not something a van needs to hear about. */
const MOPEDS_ONLY = /brom|snorfiets|cyclomoteur|moped/i;

/**
 * One zone from one GeoJSON feature, or null when it is not an area or not one a van driver needs:
 * a zone for mopeds only, or one with no rule, no website and a name that doesn't say it is a zone
 * (measured 10 December 2026: "Gebouw D", a building from 1974, and an outline without any tags).
 */
export function zone(feature, country) {
  const g = feature.geometry;
  const polygons = g?.type === "Polygon" ? [g.coordinates] : g?.type === "MultiPolygon" ? g.coordinates : null;
  if (!polygons) return null;
  const p = feature.properties ?? {};
  const tags = Object.fromEntries(Object.entries(p).filter(([k]) => KEEP.test(k)));
  const name = String(p.name ?? "");
  if (MOPEDS_ONLY.test(name)) return null;
  if (!Object.keys(tags).some((k) => RULE.test(k)) && !tags.website && !ZONE_NAME.test(name)) return null;
  // Outer rings only: a hole in a zone (a through road left out) is too small to matter at stop level.
  const rings = polygons.map((poly) => simplifyRing(poly[0]).map(([lon, lat]) => [round(lon), round(lat)]));
  return { id: `${String(p["@type"] ?? p.type ?? "x")[0]}${p["@id"] ?? p.id}`, country, name: p.name ?? null, tags, rings };
}

export function build(inputs) {
  const zones = [];
  // The country boundaries overlap a little at a border: a zone there is kept once, the first time.
  const seen = new Set();
  for (const [country, text] of inputs) {
    for (const line of text.split("\n")) {
      const t = line.replace(/^\x1e/, "").trim();
      if (!t) continue;
      const z = zone(JSON.parse(t), country);
      if (z && !seen.has(z.id)) { seen.add(z.id); zones.push(z); }
    }
  }
  zones.sort((a, b) => a.id.localeCompare(b.id));
  return { countries: inputs.map(([c]) => c), zones };
}

/** A short measurement of what the zones carry, for the run's summary. */
export function report(file) {
  const tagCount = {};
  for (const z of file.zones) for (const k of Object.keys(z.tags)) tagCount[k] = (tagCount[k] ?? 0) + 1;
  const lines = [`${file.zones.length} zones`];
  for (const c of file.countries) {
    const here = file.zones.filter((z) => z.country === c);
    lines.push(`${c}: ${here.length}: ${here.map((z) => z.name ?? z.id).join("; ")}`);
  }
  lines.push("tags: " + Object.entries(tagCount).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", "));
  lines.push(`points: ${file.zones.reduce((n, z) => n + z.rings.reduce((m, r) => m + r.length, 0), 0)}`);
  return lines.join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [out, ...args] = process.argv.slice(2);
  const inputs = args.map((a) => { const [c, f] = a.split("="); return [c, readFileSync(f, "utf8")]; });
  const file = build(inputs);
  writeFileSync(out, JSON.stringify(file) + "\n");
  console.log(report(file));
  for (const z of file.zones) console.log(`${z.id} ${z.name}: ${JSON.stringify(z.tags)}`);
}
