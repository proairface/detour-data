// Builds the Overpass queries that scripts/osm-download.sh falls back to when no source hands out a
// country extract. It asks for exactly the objects the cut scripts read
// (the FILTERS of rest-parkings.mjs, emission-zones.mjs, osm-coverage.mjs and speed-cameras.mjs, so
// they cannot drift apart from it), with every node and way they reference, as OSM XML that osmium turns into a
// small .osm.pbf the rest of the run reads like a Geofabrik extract.
//
// The country is asked for in boxes (tiles), each a query of its own; osm-download.sh merges them.
//
// Usage: node scripts/overpass-query.mjs tiles <country>   (one "south,west,north,east" per line)
//        node scripts/overpass-query.mjs query <south,west,north,east>

import { readFileSync } from "node:fs";
import { FILTERS as REST } from "./rest-parkings.mjs";
import { FILTERS as ZONES } from "./emission-zones.mjs";
import { FILTERS as COVERAGE } from "./osm-coverage.mjs";
import { FILTERS as CAMERAS } from "./speed-cameras.mjs";

/**
 * Tile size in degrees per country. One query per country timed out on every server (504) on
 * 11 December 2026; small boxes each stay well inside a server's limits. Germany's are larger only to
 * keep the number of requests down (71 boxes).
 */
export const TILE_DEGREES = { netherlands: 0.5, belgium: 0.5, luxembourg: 0.5, germany: 1 };

/** The outer rings of boundaries/<country>.geojson, as [lon, lat] points. */
export function boundaryRings(country) {
  const g = JSON.parse(readFileSync(new URL(`../boundaries/${country}.geojson`, import.meta.url), "utf8")).geometry;
  const polygons = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  return polygons.map((p) => p[0]);
}

function inside([x, y], ring) {
  let yes = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) yes = !yes;
  }
  return yes;
}

/**
 * The boxes (south, west, north, east) of a grid over the boundary that touch it: a box with a
 * corner or its centre inside, or with a boundary point inside it. The boundary points lie at most
 * a few hundred metres apart, so a box the border only clips is still found.
 */
export function tiles(rings, step) {
  const lons = rings.flat().map((p) => p[0]), lats = rings.flat().map((p) => p[1]);
  const snap = (v) => Math.floor(v / step) * step;
  const out = [];
  const r = (v) => Math.round(v * 1000) / 1000;
  for (let s = snap(Math.min(...lats)); s < Math.max(...lats); s += step) {
    for (let w = snap(Math.min(...lons)); w < Math.max(...lons); w += step) {
      const n = s + step, e = w + step;
      const probes = [[w, s], [e, s], [w, n], [e, n], [(w + e) / 2, (s + n) / 2]];
      const touches = rings.some((ring) => probes.some((p) => inside(p, ring)) ||
        ring.some(([x, y]) => x >= w && x <= e && y >= s && y <= n));
      if (touches) out.push([r(s), r(w), r(n), r(e)]);
    }
  }
  return out;
}

const TYPES = { n: "node", w: "way", r: "relation" };

/** Escapes a value for an Overpass regular expression inside double quotes. */
function regexValue(v) {
  return v.replace(/[\\^$.|?*+()[\]{}]/g, (c) => "\\\\" + c).replace(/"/g, '\\"');
}

/**
 * Turns one osmium tags-filter expression ("nwr/amenity=fuel,parking", "w/key=value") into Overpass
 * statements, one per object type. Throws on a shape this does not know, so a new kind of filter in
 * one of the cut scripts fails the tests instead of silently asking Overpass for nothing.
 */
export function overpassStatements(filter, box) {
  const m = /^([nwr]+)\/([^=!\s]+)=([^=\s]+)$/.exec(filter);
  if (!m) throw new Error(`cannot translate filter for Overpass: ${filter}`);
  const [, types, key, values] = m;
  const list = values.split(",");
  const tag = list.length === 1
    ? `["${key}"="${list[0].replace(/"/g, '\\"')}"]`
    : `["${key}"~"^(${list.map(regexValue).join("|")})$"]`;
  return [...types].map((t) => `${TYPES[t]}${tag}(${box.join(",")});`);
}

/** Every filter the cut scripts use, once. */
export function allFilters() {
  return [...new Set([...REST, ...ZONES, ...COVERAGE, ...CAMERAS])];
}

/**
 * The query for one box. No country area: osm-cut.sh clips the result to boundaries/ like any other
 * source, so a box may reach over a border.
 */
export function overpassQuery(box, timeoutSeconds = 600) {
  const statements = allFilters().flatMap((f) => overpassStatements(f, box));
  return [
    `[out:xml][timeout:${timeoutSeconds}][maxsize:1000000000];`,
    "(",
    ...statements.map((s) => "  " + s),
    ");",
    // Ways need their nodes and relations their members, or osmium cannot build their shapes.
    "(._;>;);",
    "out meta;",
  ].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [what, arg] = process.argv.slice(2);
  if (what === "tiles") {
    if (!TILE_DEGREES[arg]) throw new Error(`no tile size for ${arg}`);
    for (const t of tiles(boundaryRings(arg), TILE_DEGREES[arg])) console.log(t.join(","));
  } else if (what === "query") {
    console.log(overpassQuery(arg.split(",").map(Number)));
  } else {
    throw new Error("usage: overpass-query.mjs tiles <country> | query <south,west,north,east>");
  }
}
