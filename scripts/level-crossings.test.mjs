// Run with `node --test scripts/`.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CLOSE_BEFORE_SECONDS, MAX_DWELL_SECONDS, OPEN_AFTER_SECONDS, closureOf, crossingsOnShape, csvLine, gridOf, hourly, median,
  pickDates, publicCrossings, seconds,
} from "./level-crossings.mjs";

test("CSV lines keep quoted commas, and GTFS times may pass midnight", () => {
  assert.deepEqual(csvLine('1,"Den Haag, Centraal",,3'), ["1", "Den Haag, Centraal", "", "3"]);
  assert.equal(seconds("25:01:30"), 90090);
});

test("only public crossings in use that close the road are kept", () => {
  const base = { IN_GEBRUIK: "Ja", LEVENSCYCLUS_STATUS: "Bestaand", KARAKTER: "Openbare overweg", OVERWEG_TYPE: "AHOB", LATITUDE: 52.1, LONGITUDE: 5.1, PUIC: "a", LOCATIEAANDUIDING: " Eykmanlaan ", WOONPLAATS: "Utrecht", AANTAL_SPOREN: 5 };
  const kept = publicCrossings([
    { attributes: base },
    { attributes: { ...base, PUIC: "planned", LEVENSCYCLUS_STATUS: "Definitief ontwerp" } },
    { attributes: { ...base, PUIC: "private", KARAKTER: "Niet-openbare overweg, bijvoorbeeld particulier" } },
    { attributes: { ...base, PUIC: "no-barrier", OVERWEG_TYPE: "Geen" } },
    { attributes: { ...base, PUIC: "unused", IN_GEBRUIK: "Nee" } },
  ]);
  assert.deepEqual(kept, [{ id: "a", name: "Eykmanlaan", place: "Utrecht", type: "AHOB", tracks: 5, lat: 52.1, lon: 5.1 }]);
});

test("a shape finds the crossing it runs over and the track's bearing there, not one 100 m away", () => {
  const crossings = [{ lat: 52.005, lon: 5.0 }, { lat: 52.005, lon: 5.0015 }];
  // A track running due north along 5.0 E, distances in metres.
  const shape = [[52.0, 5.0, 0], [52.01, 5.0, 1113]];
  const hits = crossingsOnShape(shape, gridOf(crossings));
  assert.deepEqual([...hits.keys()], [0]);
  assert.equal(hits.get(0).rail, 0);
  assert.ok(Math.abs(hits.get(0).along - 556) < 2);
});

test("a train closes the crossing around its passing, and a short stop nearby holds it, a long one not", () => {
  const stops = [
    { along: 0, arrive: 1000, depart: 1060 },
    { along: 10_000, arrive: 1600, depart: 1600 },
  ];
  // Halfway: passes at 1060 + 270 = 1330.
  assert.deepEqual(closureOf(stops, 5_000), [1330 - CLOSE_BEFORE_SECONDS, 1330 + OPEN_AFTER_SECONDS]);
  // 100 m after the first station: closed from before its 60 s stop.
  const near = closureOf(stops, 100);
  assert.equal(near[0], 1000 - CLOSE_BEFORE_SECONDS);
  // A train turning there for 20 minutes: only the last MAX_DWELL_SECONDS count.
  const long = closureOf([{ along: 0, arrive: 0, depart: 1200 }, stops[1]], 100);
  assert.equal(long[0], 1200 - MAX_DWELL_SECONDS - CLOSE_BEFORE_SECONDS);
  assert.equal(closureOf(stops, 20_000), null);
});

test("hourly: overlapping closures merge, the average wait follows from their lengths, midnight wraps", () => {
  // One 60 s closure: closed 60 s; arriving at a random moment, waiting 60²/2/3600 = 0.5 s on average.
  assert.equal(hourly([[3600, 3660]]).closed[1], 60);
  // Two trains 30 s apart are one 90 s closure, not 120 s.
  const two = hourly([[7200, 7260], [7230, 7290]]);
  assert.equal(two.closed[2], 90);
  assert.equal(two.wait[2], Math.round(90 ** 2 / 2 / 3600));
  // A long closure across the hour: the part before the hour waits for its real end.
  const across = hourly([[3500, 3700]]);
  assert.deepEqual([across.closed[0], across.closed[1]], [100, 100]);
  assert.equal(across.wait[0], Math.round(((200 ** 2 - 100 ** 2) / 2) / 3600));
  // A trip past midnight (GTFS 24:00:30) lands in hour 0.
  assert.equal(hourly([[86_400 + 10, 86_400 + 70]]).closed[0], 60);
});

test("dates: every Tuesday to Thursday, Saturday and Sunday in three weeks that has trains", () => {
  const today = new Date(Date.UTC(2026, 11, 5)); // a Saturday
  const trips = new Map(["20261206", "20261208", "20261209", "20261210", "20261211", "20261212", "20261214"].map((d) => [d, 10]));
  const d = pickDates(today, trips);
  assert.deepEqual(d.weekday, ["20261208", "20261209", "20261210"]);
  assert.deepEqual(d.saturday, ["20261212"]);
  assert.deepEqual(d.sunday, ["20261206"]);
  assert.equal(median([5, 1, 9]), 5);
  assert.equal(median([0, 320, 341]), 320);
});
