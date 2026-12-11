import { test } from "node:test";
import assert from "node:assert/strict";
import { build, simplifyRing, zone } from "./emission-zones.mjs";

const square = [[5.10, 52.08], [5.10, 52.10], [5.101, 52.1], [5.13, 52.1], [5.13, 52.08], [5.10, 52.08]];

test("simplify drops a point on a straight edge and keeps the ring closed", () => {
  const out = simplifyRing(square);
  assert.equal(out.length, 5);
  assert.deepEqual(out[0], out.at(-1));
});

test("a zone keeps its name and rule tags, not the rest", () => {
  const z = zone({ type: "Feature", geometry: { type: "Polygon", coordinates: [square] },
    properties: { "@type": "relation", "@id": 42, name: "Milieuzone Utrecht", boundary: "low_emission_zone",
      "low_emission_zone:type": "diesel", website: "https://example.nl", note: "x" } }, "NL");
  assert.equal(z.id, "r42");
  assert.equal(z.name, "Milieuzone Utrecht");
  assert.deepEqual(Object.keys(z.tags).sort(), ["low_emission_zone:type", "name", "website"]);
  assert.equal(z.rings.length, 1);
  assert.equal(zone({ geometry: { type: "LineString", coordinates: square } }, "NL"), null);
});

test("build reads a GeoJSON text sequence per country", () => {
  const f = (id) => "\x1e" + JSON.stringify({ type: "Feature", geometry: { type: "MultiPolygon", coordinates: [[square], [square]] }, properties: { "@type": "way", "@id": id, name: `Milieuzone ${id}` } });
  const out = build([["NL", f(2) + "\n" + f(1) + "\n"], ["BE", ""]]);
  assert.deepEqual(out.countries, ["NL", "BE"]);
  assert.deepEqual(out.zones.map((z) => z.id), ["w1", "w2"]);
  assert.equal(out.zones[0].rings.length, 2);
  const twice = build([["NL", f(3)], ["DE", f(3)]]);
  assert.deepEqual(twice.zones.map((z) => [z.id, z.country]), [["w3", "NL"]]);
});

test("a zone for mopeds only, or one that doesn't say it is a zone, is left out", () => {
  const f = (properties) => zone({ type: "Feature", geometry: { type: "Polygon", coordinates: [square] }, properties: { "@type": "way", "@id": 1, ...properties } }, "NL");
  assert.equal(f({ name: "Milieuzone Amsterdam brom- en snorfietsen", website: "https://x.nl" }), null);
  assert.equal(f({ name: "Gebouw D", start_date: "1974" }), null);
  assert.equal(f({}), null);
  assert.ok(f({ name: "Milieuzone Eindhoven", start_date: "2021-01-01" }));
  assert.ok(f({ "hgv:conditional": "no @ (fuel=diesel AND emissions<euro_6)" }));
  assert.ok(f({ name: "Lage-emissiezone Gent" }));
  assert.ok(f({ name: "Zone de basses émissions Bruxelles" }));
  // Germany: an "Umweltzone" with only access=green_sticker_germany (Berlin), or a bare name (Bonn).
  const berlin = f({ name: "Umweltzone Berlin", access: "green_sticker_germany", note: "Sehr ungenau" });
  assert.ok(berlin);
  assert.deepEqual(berlin.tags, { name: "Umweltzone Berlin", access: "green_sticker_germany" });
  assert.ok(f({ name: "Umweltzone Bonn", start_date: "2010-01-01" }));
});
