import { test } from "node:test";
import assert from "node:assert/strict";
import { allFilters, overpassQuery, overpassStatements, COUNTRIES } from "./overpass-query.mjs";

const box = [1, 2, 3, 4];

test("a single value becomes an exact tag match, once per object type", () => {
  assert.deepEqual(overpassStatements("wr/boundary=low_emission_zone", "c", box), [
    'way["boundary"="low_emission_zone"](area.c)(1,2,3,4);',
    'relation["boundary"="low_emission_zone"](area.c)(1,2,3,4);',
  ]);
});

test("several values become an anchored regular expression", () => {
  assert.deepEqual(overpassStatements("n/highway=rest_area,services", "c", box), [
    'node["highway"~"^(rest_area|services)$"](area.c)(1,2,3,4);',
  ]);
});

test("a key with colons stays one key", () => {
  assert.deepEqual(overpassStatements("w/parking:both:restriction=loading_only", "c", box), [
    'way["parking:both:restriction"="loading_only"](area.c)(1,2,3,4);',
  ]);
});

test("regular expression characters in a value are escaped", () => {
  const [s] = overpassStatements("n/name=a.b,c", "c", box);
  assert.equal(s, 'node["name"~"^(a\\\\.b|c)$"](area.c)(1,2,3,4);');
});

test("a filter shape this cannot translate is refused, not dropped", () => {
  for (const f of ["amenity=fuel", "nwr/amenity", "nwr/amenity!=fuel", "x/amenity=fuel", "nwr/a=b=c"]) {
    assert.throws(() => overpassStatements(f, "c", box), /cannot translate/, f);
  }
});

test("every filter of the cut scripts translates", () => {
  const filters = allFilters();
  assert.ok(filters.length >= 5);
  for (const f of filters) assert.ok(overpassStatements(f, "c", box).length >= 1, f);
});

test("the query covers each filter, keeps to the European box and asks for referenced objects", () => {
  for (const country of Object.keys(COUNTRIES)) {
    const q = overpassQuery(country);
    assert.match(q, /^\[out:xml\]/);
    assert.ok(q.includes(`area["ISO3166-1"="${country}"]["admin_level"="2"]->.c;`));
    assert.ok(q.includes(`(${COUNTRIES[country].box.join(",")});`));
    assert.ok(q.includes("(._;>;);"));
    assert.ok(q.includes('relation["boundary"="low_emission_zone"]'));
    assert.ok(q.includes('way["amenity"="parking"]'));
    assert.ok(q.trimEnd().endsWith("out meta;"));
  }
  assert.throws(() => overpassQuery("DE"), /unknown country/);
});
