// Run with `node --test scripts/*.test.mjs`. The features below are written by hand in the shape
// osmium's `export -f geojsonseq -a type,id` gives (checked against osmium 1.16 on a hand-made map,
// see README.md); the DATEX II records are cut from the real tables (NDW's of April 2026 and AWV's
// of November 2021), with fields left out that the parser does not read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FILTERS, OsmCollector, addLine, build, centreOf, distanceTo, maxstayMinutes, parseDatex, spaces } from "./rest-parkings.mjs";

// A rest area 100 m x 100 m east of (5.0, 52.0), drawn closed (so osmium writes it twice).
const SQUARE = [[5.0, 52.0], [5.00146, 52.0], [5.00146, 52.0009], [5.0, 52.0009], [5.0, 52.0]];
const feature = (type, id, geometry, tags) => ({ type: "Feature", geometry, properties: { "@type": type, "@id": id, ...tags } });
const point = (lon, lat) => ({ type: "Point", coordinates: [lon, lat] });

function collect(features) {
  const c = new OsmCollector();
  for (const f of features) addLine(c, "\u001e" + JSON.stringify(f));
  return c;
}

const OSM = [
  feature("way", 1, { type: "LineString", coordinates: SQUARE }, { highway: "rest_area", name: "De Lucht" }),
  feature("way", 1, { type: "MultiPolygon", coordinates: [[SQUARE]] }, { highway: "rest_area", name: "De Lucht" }),
  // A truck parking inside the rest area: folded into it.
  feature("node", 2, point(5.0007, 52.0004), { amenity: "parking", hgv: "designated", capacity: "12", "capacity:hgv": "12", fee: "no" }),
  // A car parking with hgv=no inside it: not a place, and it does not close the rest area to trucks.
  feature("node", 3, point(5.0003, 52.0003), { amenity: "parking", hgv: "no" }),
  // Toilets inside, a restaurant 2 km away.
  feature("node", 4, point(5.001, 52.0006), { amenity: "toilets" }),
  feature("node", 5, point(5.03, 52.0), { amenity: "restaurant" }),
  // A truck parking on its own, with an hourly limit.
  feature("node", 6, point(5.2, 52.1), { amenity: "parking", hgv: "yes", maxstay: "2 hours", fee: "yes" }),
  // Services as a point, closed to trucks.
  feature("node", 7, point(5.4, 52.2), { highway: "services", hgv: "no" }),
];

test("the osmium filters are the ones the shell script passes", () => {
  assert.deepEqual(FILTERS, [
    "nwr/highway=rest_area,services",
    "nwr/amenity=parking",
    "nwr/amenity=fuel,toilets,shower,restaurant,fast_food,cafe",
  ]);
});

test("a closed way written as a line and as an area is one place, and the area wins", () => {
  const c = collect(OSM);
  assert.equal(c.areas.size, 2);
  assert.equal(c.areas.get("w1").area, true);
  assert.equal(c.parkings.size, 2, "only hgv=yes/designated parkings are kept");
});

test("geometry: the centre of a square, inside is 0 m, outside is the distance to the edge", () => {
  const [lon, lat] = centreOf({ type: "Polygon", coordinates: [SQUARE] });
  assert.ok(Math.abs(lon - 5.00073) < 1e-5 && Math.abs(lat - 52.00045) < 1e-5);
  assert.equal(distanceTo([5.0005, 52.0005], [SQUARE], [lon, lat]), 0);
  const d = distanceTo([5.00146 + 0.000731, 52.0005], [SQUARE], [lon, lat]);
  assert.ok(Math.abs(d - 50) < 1, `about 50 m east of the edge, got ${d}`);
});

test("build: folds the truck parking into the rest area and finds its toilets", () => {
  const { places } = build(collect(OSM));
  assert.equal(places.length, 3);
  const rest = places.find((p) => p.id === "w1");
  assert.equal(rest.kind, "REST_AREA");
  assert.equal(rest.name, "De Lucht");
  assert.equal(rest.hgv, true);
  assert.equal(rest.truckSpaces, 12);
  assert.equal(rest.truckSpacesFrom, "OSM");
  assert.equal(rest.fee, false);
  assert.equal(rest.toilets, true);
  assert.equal(rest.food, undefined, "the restaurant is 2 km away");
  const truck = places.find((p) => p.id === "n6");
  assert.deepEqual(truck, { id: "n6", lat: 52.1, lon: 5.2, kind: "TRUCK_PARKING", hgv: true, fee: true, maxstayMinutes: 120 });
  const services = places.find((p) => p.id === "n7");
  assert.equal(services.kind, "SERVICES");
  assert.equal(services.hgv, false);
});

test("build: table sites join a place within 150 m; a current table's lone site stays, an old one's goes", () => {
  const site = (id, lon, lat, trucks, extra = {}) => ({ id, name: `Site ${id}`, lat, lon, trucks, free: true, toilets: false, shower: false, fuel: false, food: false, ...extra });
  const tables = [
    { from: "NDW", current: true, sites: [site("NL-12_1", 5.21, 52.1, 40, { shower: true }), site("NL-12_2", 5.9, 52.9, 80)] },
    { from: "NDW 2016", current: false, sites: [site("NL-12_3", 5.4005, 52.2, 25, { fuel: true }), site("NL-12_4", 5.7, 52.7, 9), site("NL-12_5", 5.0005, 52.0005, 30)] },
  ];
  const { places, counts } = build(collect(OSM), tables);
  assert.deepEqual(counts["NDW"], { sites: 2, joined: 0, alone: 2 });
  assert.deepEqual(counts["NDW 2016"], { sites: 3, joined: 2, alone: 0 });
  // NL-12_1 is 680 m from n6: too far, but a current site stays on its own.
  const lone = places.find((p) => p.id === "datex:NL-12_1");
  assert.equal(lone.truckSpaces, 40);
  assert.equal(lone.truckSpacesFrom, "NDW");
  assert.equal(lone.ndw, "NL-12_1");
  assert.equal(lone.shower, true);
  assert.equal(lone.fee, false);
  // The old site 34 m from the services point joins it: spaces, fuel, and its name.
  const services = places.find((p) => p.id === "n7");
  assert.equal(services.truckSpaces, 25);
  assert.equal(services.truckSpacesFrom, "NDW 2016");
  assert.equal(services.fuel, true);
  assert.equal(services.name, "Site NL-12_3");
  assert.equal(services.hgv, false, "OSM's hgv=no is not overruled by an old table");
  assert.equal(services.ndw, undefined, "only the current table links live occupancy");
  // The old site inside the rest area: OSM already counts its spaces, and OSM is newer.
  assert.equal(places.find((p) => p.id === "w1").truckSpaces, 12);
  assert.ok(!places.some((p) => p.id === "datex:NL-12_4"), "an old site with no place nearby is left out");
});

test("parseDatex reads the real tables' records", () => {
  const ndw = `<d2LogicalModel xmlns="http://datex2.eu/schema/2/2_0"><payloadPublication><parkingTable><parkingRecord id="NL-12_421" version="2" xsi:type="InterUrbanParkingSite"><parkingName><values><value lang="nl">Truckstop Venlo</value></values></parkingName><parkingLocation xsi:type="Point"><pointByCoordinates><pointCoordinates><latitude>51.39038</latitude><longitude>6.108905</longitude></pointCoordinates></pointByCoordinates></parkingLocation><tariffsAndPayment><freeOfCharge>false</freeOfCharge></tariffsAndPayment><parkingEquipmentOrServiceFacility equipmentOrServiceFacilityIndex="1"><parkingEquipmentOrServiceFacility xsi:type="ServiceFacility"><availability>available</availability><serviceFacilityType>restaurant</serviceFacilityType></parkingEquipmentOrServiceFacility></parkingEquipmentOrServiceFacility><parkingEquipmentOrServiceFacility equipmentOrServiceFacilityIndex="6"><parkingEquipmentOrServiceFacility xsi:type="Equipment"><availability>available</availability><equipmentType>toilet</equipmentType></parkingEquipmentOrServiceFacility></parkingEquipmentOrServiceFacility><groupOfParkingSpaces groupIndex="0"><parkingSpaceBasics xsi:type="GroupOfParkingSpaces"><assignedParkingAmongOthers><vehicleCharacteristics><vehicleType>lorry</vehicleType></vehicleCharacteristics></assignedParkingAmongOthers><parkingNumberOfSpaces>390</parkingNumberOfSpaces></parkingSpaceBasics></groupOfParkingSpaces><groupOfParkingSpaces groupIndex="1"><parkingSpaceBasics xsi:type="GroupOfParkingSpaces"><onlyAssignedParking><vehicleCharacteristics><vehicleCharacteristicsExtension><vehicleCharacteristicsExtended><loadType2>refrigeratedGoods</loadType2></vehicleCharacteristicsExtended></vehicleCharacteristicsExtension></vehicleCharacteristics></onlyAssignedParking><parkingNumberOfSpaces>12</parkingNumberOfSpaces></parkingSpaceBasics></groupOfParkingSpaces></parkingRecord></parkingTable></payloadPublication></d2LogicalModel>`;
  assert.deepEqual(parseDatex(ndw), [{ id: "NL-12_421", name: "Truckstop Venlo", lat: 51.39038, lon: 6.108905, trucks: 390, free: false, toilets: true, shower: false, fuel: false, food: true }]);
  const awv = `<d2LogicalModel xmlns="http://datex2.eu/schema/2/2_0"><parkingRecord xsi:type="InterUrbanParkingSite" id="c001" version="3">
    <parkingName><values><value lang="DUTCH">E40 Heverlee Luik - Brussel</value></values></parkingName>
    <parkingNumberOfSpaces>270</parkingNumberOfSpaces>
    <parkingLocation xsi:type="Point"><pointByCoordinates><pointCoordinates><latitude>50.85463</latitude><longitude>4.6570096</longitude></pointCoordinates></pointByCoordinates></parkingLocation>
    <tariffsAndPayment><freeOfCharge>true</freeOfCharge></tariffsAndPayment>
    <parkingEquipmentOrServiceFacility equipmentOrServiceFacilityIndex="3"><parkingEquipmentOrServiceFacility xsi:type="ServiceFacility"><serviceFacilityType>petrolStation</serviceFacilityType></parkingEquipmentOrServiceFacility></parkingEquipmentOrServiceFacility>
    <groupOfParkingSpaces groupIndex="0"><parkingSpaceBasics xsi:type="GroupOfParkingSpaces"><assignedParkingAmongOthers><vehicleCharacteristics><vehicleType>car</vehicleType></vehicleCharacteristics></assignedParkingAmongOthers><parkingNumberOfSpaces>230</parkingNumberOfSpaces></parkingSpaceBasics></groupOfParkingSpaces>
    <groupOfParkingSpaces groupIndex="1"><parkingSpaceBasics xsi:type="GroupOfParkingSpaces"><assignedParkingAmongOthers><vehicleCharacteristics><vehicleType>lorry</vehicleType></vehicleCharacteristics></assignedParkingAmongOthers><parkingNumberOfSpaces>34</parkingNumberOfSpaces></parkingSpaceBasics></groupOfParkingSpaces>
  </parkingRecord></d2LogicalModel>`;
  assert.deepEqual(parseDatex(awv), [{ id: "c001", name: "E40 Heverlee Luik - Brussel", lat: 50.85463, lon: 4.65701, trucks: 34, free: true, toilets: false, shower: false, fuel: true, food: false }]);
});

test("parseDatex skips a record without a usable position, and junk gives nothing", () => {
  const rec = (lat, lon) => `<parkingRecord id="x"><parkingLocation><latitude>${lat}</latitude><longitude>${lon}</longitude></parkingLocation></parkingRecord>`;
  assert.deepEqual(parseDatex(rec("abc", "4")), []);
  assert.deepEqual(parseDatex(rec("95", "4")), []);
  assert.deepEqual(parseDatex(rec("0", "0")), []);
  assert.equal(parseDatex(rec("51", "4")).length, 1);
  assert.deepEqual(parseDatex(""), []);
  assert.deepEqual(parseDatex(null), []);
});

test("spaces and maxstay take the plain forms only", () => {
  assert.equal(spaces("12"), 12);
  assert.equal(spaces(" 40 "), 40);
  for (const v of ["approx. 20", "-1", "12;14", "", undefined]) assert.equal(spaces(v), null, String(v));
  assert.equal(maxstayMinutes("2 hours"), 120);
  assert.equal(maxstayMinutes("30 min"), 30);
  assert.equal(maxstayMinutes("1 day"), 1440);
  assert.equal(maxstayMinutes("1.5 h"), 90);
  for (const v of ["unlimited", "Mo-Fr 2 hours", "0 min", "99 days", undefined]) assert.equal(maxstayMinutes(v), null, String(v));
});

test("a broken line is skipped, not fatal", () => {
  const c = new OsmCollector();
  addLine(c, "{not json");
  addLine(c, "");
  addLine(c, JSON.stringify({ type: "Feature", properties: { highway: "rest_area" } }));
  assert.equal(c.areas.size, 0);
});
