import { test } from "node:test";
import assert from "node:assert/strict";
import { build, station } from "./fuel-stations.mjs";

const point = (id, lon, lat, tags) => ({ type: "Feature", geometry: { type: "Point", coordinates: [lon, lat] }, properties: { "@type": "node", "@id": id, ...tags } });
const area = (id, lon, lat, tags) => {
  const d = 0.0002;
  const ring = [[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d], [lon - d, lat - d]];
  return { type: "Feature", geometry: { type: "MultiPolygon", coordinates: [[ring]] }, properties: { "@type": "way", "@id": id, ...tags } };
};
const seq = (...fs) => fs.map((f) => "\u001e" + JSON.stringify(f)).join("\n");

test("a station keeps brand, hours and only the fuels OSM states", () => {
  const s = station(point(1, 5.1, 52.1, { amenity: "fuel", brand: "Shell", name: "Shell", opening_hours: "24/7", "fuel:diesel": "yes", "fuel:lpg": "no", automated: "yes" }), "NL");
  assert.deepEqual(s, { id: "n1", country: "NL", lat: 52.1, lon: 5.1, brand: "Shell", hours: "24/7", diesel: true, lpg: false, unstaffed: true, _area: false });
  assert.equal(station(point(2, 5, 52, { amenity: "fuel", access: "private" }), "NL"), null);
  assert.equal(station(point(3, 5, 52, { amenity: "parking" }), "NL"), null);
});

test("a point inside an area station is the same station, its tags fill the gaps", () => {
  const { file, counts } = build([["NL", seq(
    area(10, 5.1, 52.1, { amenity: "fuel", brand: "BP" }),
    point(11, 5.1001, 52.1, { amenity: "fuel", opening_hours: "Mo-Fr 06:00-22:00" }),
    point(12, 5.2, 52.2, { amenity: "fuel" }),
  ) + "\nnot json\n"]], {});
  assert.deepEqual(counts, { NL: 2 });
  assert.deepEqual(file.stations.map((s) => s.id), ["n12", "w10"]);
  assert.equal(file.stations[1].hours, "Mo-Fr 06:00-22:00");
  assert.equal("_area" in file.stations[0], false);
});

test("too few stations means a broken extract", () => {
  assert.throws(() => build([["NL", seq(point(1, 5, 52, { amenity: "fuel" }))]]), /NL: only 1/);
});

test("a station in two countries' overlapping boundaries is kept once, under the first country", () => {
  const both = point(20, 6.0, 51.0, { amenity: "fuel" });
  const { file, counts } = build([["NL", seq(both)], ["DE", seq(both, point(21, 7, 51, { amenity: "fuel" }))]], {});
  assert.deepEqual(counts, { NL: 1, DE: 1 });
  assert.deepEqual(file.stations.map((s) => [s.id, s.country]), [["n20", "NL"], ["n21", "DE"]]);
});
