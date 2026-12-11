// Builds the Overpass query that scripts/osm-download.sh falls back to when neither Geofabrik nor
// openstreetmap.fr hands out a country extract. It asks for exactly the objects the cut scripts read
// (the FILTERS of rest-parkings.mjs, emission-zones.mjs and osm-coverage.mjs, so the three cannot
// drift apart from it), with every node and way they reference, as OSM XML that osmium turns into a
// small .osm.pbf the rest of the run reads like a Geofabrik extract.
//
// Usage: node scripts/overpass-query.mjs NL|BE

import { FILTERS as REST } from "./rest-parkings.mjs";
import { FILTERS as ZONES } from "./emission-zones.mjs";
import { FILTERS as COVERAGE } from "./osm-coverage.mjs";

/**
 * The country as Overpass knows it, and a box around its European part: the area alone would bring
 * in Bonaire, Sint Eustatius and Saba, which Geofabrik's Netherlands extract leaves out.
 * Box order is Overpass's: south, west, north, east.
 */
export const COUNTRIES = {
  NL: { iso: "NL", box: [50.7, 3.2, 53.7, 7.3] },
  BE: { iso: "BE", box: [49.45, 2.5, 51.55, 6.45] },
};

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
export function overpassStatements(filter, area, box) {
  const m = /^([nwr]+)\/([^=!\s]+)=([^=\s]+)$/.exec(filter);
  if (!m) throw new Error(`cannot translate filter for Overpass: ${filter}`);
  const [, types, key, values] = m;
  const list = values.split(",");
  const tag = list.length === 1
    ? `["${key}"="${list[0].replace(/"/g, '\\"')}"]`
    : `["${key}"~"^(${list.map(regexValue).join("|")})$"]`;
  return [...types].map((t) => `${TYPES[t]}${tag}(area.${area})(${box.join(",")});`);
}

/** Every filter the cut scripts use, once. */
export function allFilters() {
  return [...new Set([...REST, ...ZONES, ...COVERAGE])];
}

/** The whole query for one country. */
export function overpassQuery(country, timeoutSeconds = 1800) {
  const c = COUNTRIES[country];
  if (!c) throw new Error(`unknown country: ${country}`);
  const statements = allFilters().flatMap((f) => overpassStatements(f, "c", c.box));
  return [
    `[out:xml][timeout:${timeoutSeconds}][maxsize:4000000000];`,
    `area["ISO3166-1"="${c.iso}"]["admin_level"="2"]->.c;`,
    "(",
    ...statements.map((s) => "  " + s),
    ");",
    // Ways need their nodes and relations their members, or osmium cannot build their shapes.
    "(._;>;);",
    "out meta;",
  ].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(overpassQuery(process.argv[2]));
}
