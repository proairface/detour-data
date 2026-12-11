import { test } from "node:test";
import assert from "node:assert/strict";
import { allFilters, boundaryRings, overpassQuery, overpassStatements, tiles, TILE_DEGREES } from "./overpass-query.mjs";

const box = [1, 2, 3, 4];

test("a single value becomes an exact tag match, once per object type", () => {
  assert.deepEqual(overpassStatements("wr/boundary=low_emission_zone", box), [
    'way["boundary"="low_emission_zone"](1,2,3,4);',
    'relation["boundary"="low_emission_zone"](1,2,3,4);',
  ]);
});

test("several values become an anchored regular expression", () => {
  assert.deepEqual(overpassStatements("n/highway=rest_area,services", box), [
    'node["highway"~"^(rest_area|services)$"](1,2,3,4);',
  ]);
});

test("a key with colons stays one key", () => {
  assert.deepEqual(overpassStatements("w/parking:both:restriction=loading_only", box), [
    'way["parking:both:restriction"="loading_only"](1,2,3,4);',
  ]);
});

test("regular expression characters in a value are escaped", () => {
  const [s] = overpassStatements("n/name=a.b,c", box);
  assert.equal(s, 'node["name"~"^(a\\\\.b|c)$"](1,2,3,4);');
});

test("a filter shape this cannot translate is refused, not dropped", () => {
  for (const f of ["amenity=fuel", "nwr/amenity", "nwr/amenity!=fuel", "x/amenity=fuel", "nwr/a=b=c"]) {
    assert.throws(() => overpassStatements(f, box), /cannot translate/, f);
  }
});

test("every filter of the cut scripts translates", () => {
  const filters = allFilters();
  assert.ok(filters.length >= 5);
  for (const f of filters) assert.ok(overpassStatements(f, box).length >= 1, f);
});

test("the query covers each filter in its box and asks for referenced objects", () => {
  const q = overpassQuery([52, 5, 52.5, 5.5]);
  assert.match(q, /^\[out:xml\]/);
  assert.ok(!q.includes("area."));
  assert.ok(q.includes('relation["boundary"="low_emission_zone"](52,5,52.5,5.5);'));
  assert.ok(q.includes('way["amenity"="parking"](52,5,52.5,5.5);'));
  assert.ok(q.includes("(._;>;);"));
  assert.ok(q.trimEnd().endsWith("out meta;"));
});

test("tiles cover a boundary and leave out boxes that miss it", () => {
  // Two islands on the diagonal of a 2 by 2 grid: the other two boxes lie outside.
  const sq = (x, y) => [[x, y], [x + 0.8, y], [x + 0.8, y + 0.8], [x, y + 0.8], [x, y]];
  assert.deepEqual(tiles([sq(0.1, 0.1), sq(1.1, 1.1)], 1), [[0, 0, 1, 1], [1, 1, 2, 2]]);
  // A box the border only clips at its edge, with no corner inside, is still found.
  const thin = [[0.2, 0.2], [0.8, 0.2], [0.8, 1.3], [0.2, 1.3], [0.2, 0.2]];
  assert.deepEqual(tiles([thin], 1), [[0, 0, 1, 1], [1, 0, 2, 1]]);
});

test("every country with a boundary has a tile size, and its tiles lie around it", () => {
  for (const [country, step] of Object.entries(TILE_DEGREES)) {
    const t = tiles(boundaryRings(country), step);
    assert.ok(t.length > 0, country);
    for (const [s, w, n, e] of t) assert.ok(n - s === step && e - w === step, country);
  }
});
