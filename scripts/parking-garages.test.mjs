import { test } from "node:test";
import assert from "node:assert/strict";
import { GarageCollector, build, heightMeters, rdwGarages, rdwHeight, wktPoint, wktRing } from "./parking-garages.mjs";

const feature = (id, props, geometry = { type: "Point", coordinates: [4.9, 52.37] }) =>
  ({ type: "Feature", geometry, properties: { "@type": "way", "@id": id, amenity: "parking", ...props } });
const square = (lon, lat, d = 0.0005) => ({ type: "MultiPolygon", coordinates: [[[[lon, lat], [lon + d, lat], [lon + d, lat + d], [lon, lat + d], [lon, lat]]]] });

test("heights as written on signs and in OSM", () => {
  assert.equal(heightMeters("2.1"), 2.1);
  assert.equal(heightMeters("2,10"), 2.1);
  assert.equal(heightMeters("1.90 m"), 1.9);
  assert.equal(heightMeters("210 cm"), 2.1);
  assert.equal(heightMeters("210"), 2.1);
  assert.equal(heightMeters("6'6\""), 1.98);
  for (const v of ["default", "none", "below_default", "1.0", "9", "", undefined, "-2", "2.1;2.3"]) assert.equal(heightMeters(v), null, String(v));
});

test("the RDW's heights are centimetres, and 0 or a placeholder is unknown", () => {
  assert.equal(rdwHeight("210"), 2.1);
  assert.equal(rdwHeight("0"), null);
  assert.equal(rdwHeight("100"), null);
  assert.equal(rdwHeight(undefined), null);
  assert.equal(rdwHeight("abc"), null);
});

test("WKT points and polygons", () => {
  assert.deepEqual(wktPoint("POINT (6.6054 53.1741)"), [6.6054, 53.1741]);
  assert.deepEqual(wktRing("MULTIPOLYGON (((1 2, 3 4, 5 6, 1 2)))"), [[1, 2], [3, 4], [5, 6], [1, 2]]);
  assert.equal(wktRing("POINT (1 2)"), null);
  assert.equal(wktPoint("junk"), null);
});

test("only car parks with a roof that the public may use, the area version of a closed way", () => {
  const c = new GarageCollector();
  c.add(feature(1, { parking: "multi-storey" }, { type: "LineString", coordinates: [[4.9, 52.37], [4.901, 52.37]] }));
  c.add(feature(1, { parking: "multi-storey" }, square(4.9, 52.37)));
  c.add(feature(2, { parking: "surface" }));
  c.add(feature(3, { parking: "underground", access: "private" }));
  c.add(feature(4, { parking: "underground" }));
  c.addLine("{broken");
  assert.deepEqual([...c.garages.keys()], ["w1", "w4"]);
  assert.equal(c.garages.get("w1").area, true);
});

test("an RDW garage joins the OSM garage it lies in; the lower height wins", () => {
  const c = new GarageCollector();
  c.add(feature(1, { parking: "multi-storey", maxheight: "2.3", name: "OSM name" }, square(4.9, 52.37)));
  c.add(feature(2, { parking: "underground", fee: "yes" }, square(5.0, 52.0)));
  const { places, joined, alone } = build(c, [
    { key: "1|A", at: [4.9002, 52.3702], name: "RDW name", height: 2.1, capacity: 300 },
    { key: "1|B", at: [5.0002, 52.0002], name: "Only RDW name", height: null, capacity: null },
    { key: "1|C", at: [6.0, 53.0], name: "Far away", height: 1.9, capacity: 50 },
  ]);
  assert.equal(joined, 2);
  assert.equal(alone, 1);
  const w1 = places.find((p) => p.id === "w1");
  assert.equal(w1.maxHeight, 2.1);
  assert.equal(w1.heightFrom, "RDW");
  assert.equal(w1.name, "OSM name");
  assert.equal(w1.capacity, 300);
  const w2 = places.find((p) => p.id === "w2");
  assert.equal(w2.name, "Only RDW name");
  assert.equal(w2.maxHeight, undefined);
  assert.equal(w2.underground, true);
  assert.equal(w2.fee, true);
  const lone = places.find((p) => p.id === "rdw:1|C");
  assert.deepEqual([lone.lat, lone.lon, lone.maxHeight, lone.heightFrom], [53, 6, 1.9, "RDW"]);
});

test("a higher RDW height does not replace a lower OSM one", () => {
  const c = new GarageCollector();
  c.add(feature(1, { parking: "multi-storey", maxheight: "1.9" }, square(4.9, 52.37)));
  const { places } = build(c, [{ key: "1|A", at: [4.9002, 52.3702], name: null, height: 2.2, capacity: null }]);
  assert.equal(places[0].maxHeight, 1.9);
  assert.equal(places[0].heightFrom, "OSM");
});

test("RDW tables: only rows valid today, positions from outline, point or GEO table", () => {
  const rows = rdwGarages({
    area: [
      { areamanagerid: "1", areaid: "A", usageid: "GARAGEP" },
      { areamanagerid: "1", areaid: "B", usageid: "GARAGEP" },
      { areamanagerid: "1", areaid: "C", usageid: "BETAALDP" },
      { areamanagerid: "1", areaid: "D", usageid: "GARAGEP" },
    ],
    geometry: [
      { areamanagerid: "1", areaid: "A", areageometryastext: "POLYGON ((4 52, 4.001 52, 4.001 52.001, 4 52.001, 4 52))" },
      { areamanagerid: "1", areaid: "B", areageometryastext: "POINT (5 51)", enddatearea: "20200101" },
      { areamanagerid: "1", areaid: "C", areageometryastext: "POINT (5 51)" },
    ],
    geo: [{ areamanagerid: "2", areaid: "E", areadesc: "Garage E", location: { latitude: "51.5", longitude: "5.5" } }],
    spec: [
      { areamanagerid: "1", areaid: "A", maximumvehicleheight: "200", capacity: "400" },
      { areamanagerid: "2", areaid: "E", maximumvehicleheight: "0" },
    ],
    names: [{ areamanagerid: "1", areaid: "A", areadesc: "Garage A" }],
  }, "20261210");
  assert.deepEqual(rows.map((r) => r.key).sort(), ["1|A", "2|E"]);
  const a = rows.find((r) => r.key === "1|A");
  assert.equal(a.name, "Garage A");
  assert.equal(a.height, 2);
  assert.equal(a.capacity, 400);
  assert.ok(Math.abs(a.at[0] - 4.0005) < 1e-7 && Math.abs(a.at[1] - 52.0005) < 1e-7);
  const e = rows.find((r) => r.key === "2|E");
  assert.deepEqual([e.name, e.height, e.at], ["Garage E", null, [5.5, 51.5]]);
});
