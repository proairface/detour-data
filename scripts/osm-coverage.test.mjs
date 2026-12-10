// Run with `node --test scripts/*.test.mjs`. The features below are written by hand in the shape
// `osmium export -f geojsonseq -a type,id` gives (one GeoJSON feature per line, RS in front).
import { test } from "node:test";
import assert from "node:assert/strict";
import { heightMeters, isSimpleHours, measure, parseGeojsonSeq, report } from "./osm-coverage.mjs";

const line = (props) => `\u001e${JSON.stringify({ type: "Feature", geometry: { type: "Point", coordinates: [5, 52] }, properties: props })}`;

const SEQ = [
  line({ "@type": "node", "@id": 1, amenity: "fuel", opening_hours: "24/7", brand: "Shell", "fuel:diesel": "yes" }),
  line({ "@type": "way", "@id": 2, amenity: "fuel", opening_hours: "Mo-Fr 06:00-22:00; Sa,Su 08:00-22:00" }),
  line({ "@type": "node", "@id": 3, amenity: "fuel", opening_hours: "Mo-Fr 06:00-21:00, Sa 08:00-21:00" }),
  line({ "@type": "node", "@id": 4, amenity: "fuel" }),
  line({ "@type": "way", "@id": 5, highway: "rest_area", toilets: "yes" }),
  line({ "@type": "way", "@id": 6, highway: "services" }),
  line({ "@type": "way", "@id": 7, amenity: "parking", hgv: "designated", fee: "no", "capacity:hgv": "40" }),
  line({ "@type": "way", "@id": 8, amenity: "parking", hgv: "no" }),
  line({ "@type": "way", "@id": 9, amenity: "parking", parking: "multi-storey", maxheight: "1.9" }),
  line({ "@type": "way", "@id": 10, amenity: "parking", parking: "underground", maxheight: "default" }),
  line({ "@type": "way", "@id": 11, amenity: "parking", parking: "street_side", access: "delivery", "access:conditional": "no @ (19:00-07:00)" }),
  line({ "@type": "way", "@id": 12, highway: "residential", "parking:right:restriction": "loading_only" }),
  line({ "@type": "node", "@id": 13, amenity: "loading_dock" }),
  "not json",
  "",
].join("\n");

test("reads osmium's GeoJSON sequence and skips a broken line", () => {
  assert.equal(parseGeojsonSeq(SEQ).length, 13);
});

test("a closed way osmium writes as a line and as an area counts once", () => {
  const props = { "@type": "way", "@id": 9, amenity: "parking", parking: "multi-storey" };
  const seq = [
    `\u001e${JSON.stringify({ type: "Feature", geometry: { type: "LineString", coordinates: [] }, properties: props })}`,
    `\u001e${JSON.stringify({ type: "Feature", geometry: { type: "MultiPolygon", coordinates: [] }, properties: props })}`,
  ].join("\n");
  assert.equal(parseGeojsonSeq(seq).length, 1);
});

test("simple opening hours: 24/7 and days with times; a comma between day groups is not", () => {
  assert.ok(isSimpleHours("24/7"));
  assert.ok(isSimpleHours("Mo-Fr 06:00-22:00; Sa,Su 08:00-22:00"));
  assert.ok(isSimpleHours("Mo-Sa 07:00-12:00,13:00-18:00; Su off"));
  assert.ok(!isSimpleHours("Mo-Fr 06:00-21:00, Sa 08:00-21:00"));
  assert.ok(!isSimpleHours("06:00-23:00"));
  assert.ok(!isSimpleHours(undefined));
});

test("a height counts only as plain metres", () => {
  assert.equal(heightMeters("1.9"), 1.9);
  assert.equal(heightMeters("2,10 m"), 2.1);
  assert.equal(heightMeters("default"), null);
  assert.equal(heightMeters("6'6\""), null);
  assert.equal(heightMeters("0"), null);
});

test("counts each category", () => {
  const m = measure(parseGeojsonSeq(SEQ));
  assert.deepEqual(m.fuel, { total: 4, opening_hours: 3, always: 1, simple: 2, brand: 1, diesel: 1, lpg: 0, adblue: 0, hgvDiesel: 0 });
  assert.equal(m.rest.restAreas, 1);
  assert.equal(m.rest.restAreasWithToilets, 1);
  assert.equal(m.rest.services, 1);
  assert.equal(m.rest.truckParking, 1);
  assert.equal(m.rest.capacityHgv, 1);
  assert.equal(m.rest.noHgv, 1);
  assert.deepEqual(m.garage, { total: 2, maxheight: 2, usableHeight: 1, under2_1: 1, fee: 0, capacity: 0 });
  assert.deepEqual(m.loading, { deliveryParking: 1, loadingOnlyStreets: 1, withTimes: 1, loadingDocks: 1 });
});

test("the report has a column per country and percentages", () => {
  const m = measure(parseGeojsonSeq(SEQ));
  const md = report({ NL: m, BE: m }, "2026-12-10");
  assert.match(md, /\| \| NL \| BE \|/);
  assert.match(md, /\| `opening_hours` \| 3 \(75%\) \| 3 \(75%\) \|/);
  assert.match(md, /Measured 2026-12-10/);
});
