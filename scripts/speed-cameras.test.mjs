// Run with `node --test scripts/*.test.mjs`. The Overpass answer below is written by hand from
// Overpass's documented [out:json] format; since December 2026 the weekly run reads osmium's OPL
// instead, which fromOpl turns into the same shape. The parser it pins was then run on a real answer, the
// first workflow run (5 December 2026, overpass-api.de): 3984 elements gave 2628 cameras, 256 of
// them section controls (214 with an end, 199 with a speed), 1650 with a speed and 771 with a
// direction (degrees, or "both"). (Overpass is no longer asked.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { FILTERS, fromOpl, parseOverpass, speedKmh } from "./speed-cameras.mjs";

const ANSWER = {
  version: 0.6,
  osm3s: { timestamp_osm_base: "2026-12-05T00:00:00Z" },
  elements: [
    { type: "node", id: 1, lat: 52.3601234, lon: 4.8901234, tags: { highway: "speed_camera", maxspeed: "50", direction: "90" } },
    { type: "node", id: 2, lat: 52.37, lon: 4.9, tags: { highway: "speed_camera" } },
    { type: "node", id: 3, lat: 52.38, lon: 4.91, tags: { highway: "speed_camera", maxspeed: "NL:urban" } },
    { type: "node", id: 4, lat: 52.39, lon: 4.92, tags: { highway: "speed_camera" } },
    {
      type: "relation", id: 10, tags: { type: "enforcement", enforcement: "maxspeed", maxspeed: "70" },
      members: [{ type: "node", ref: 2, role: "device", lat: 52.37, lon: 4.9 }, { type: "node", ref: 99, role: "from", lat: 52.369, lon: 4.899 }],
    },
    {
      type: "relation", id: 11, tags: { type: "enforcement", enforcement: "average_speed", maxspeed: "100" },
      members: [
        { type: "node", ref: 4, role: "device", lat: 52.39, lon: 4.92 },
        { type: "node", ref: 40, role: "from", lat: 52.391, lon: 4.921 },
        { type: "node", ref: 41, role: "to", lat: 52.45, lon: 4.99 },
      ],
    },
    { type: "relation", id: 12, tags: { type: "enforcement", enforcement: "average_speed" }, members: [] },
  ],
};

test("speeds: plain numbers and mph, nothing else", () => {
  assert.equal(speedKmh("50"), 50);
  assert.equal(speedKmh("30 mph"), 48);
  assert.equal(speedKmh("NL:urban"), null);
  assert.equal(speedKmh(undefined), null);
});

test("an Overpass answer: fixed cameras, a relation's speed, a section control replacing its device", () => {
  assert.deepEqual(parseOverpass(ANSWER), [
    { id: "n1", lat: 52.360123, lon: 4.890123, kind: "FIXED", maxspeed: 50, direction: "90" },
    { id: "n2", lat: 52.37, lon: 4.9, kind: "FIXED", maxspeed: 70 },
    { id: "n3", lat: 52.38, lon: 4.91, kind: "FIXED" },
    { id: "r11", lat: 52.391, lon: 4.921, kind: "SECTION", end: [52.45, 4.99], maxspeed: 100 },
  ]);
  assert.deepEqual(parseOverpass({ remark: "runtime error" }), []);
});

test("osmium's OPL reads into the same answer: tags, escapes, members with their positions", () => {
  const opl = [
    "n1 v3 dV c5 t2026-01-01T00:00:00Z i1 uA Thighway=speed_camera,maxspeed=50,direction=90 x4.8901234 y52.3601234",
    "n2 v1 dV c5 t2026-01-01T00:00:00Z i1 uA Thighway=speed_camera x4.9 y52.37",
    "n3 v1 dV c5 t2026-01-01T00:00:00Z i1 uA Thighway=speed_camera,maxspeed=NL:urban,name=A%20%B x4.91 y52.38",
    "n4 v1 dV c5 t2026-01-01T00:00:00Z i1 uA Thighway=speed_camera x4.92 y52.39",
    "n40 v1 dV c5 t2026-01-01T00:00:00Z i1 uA Thighway=traffic_signals x4.921 y52.391",
    "n41 v1 dV c5 t2026-01-01T00:00:00Z i1 uA T x4.99 y52.45",
    "n99 v1 dV c5 t2026-01-01T00:00:00Z i1 uA T x4.899 y52.369",
    "r10 v1 dV c5 t2026-01-01T00:00:00Z i1 uA Ttype=enforcement,enforcement=maxspeed,maxspeed=70 Mn2@device,n99@from",
    "r11 v1 dV c5 t2026-01-01T00:00:00Z i1 uA Ttype=enforcement,enforcement=average_speed,maxspeed=100 Mn4@device,n40@from,n41@to,w7@",
    "r12 v1 dV c5 t2026-01-01T00:00:00Z i1 uA Ttype=enforcement,enforcement=average_speed M",
    "n5 broken",
    "",
  ].join("\n");
  const answer = fromOpl(opl);
  assert.equal(answer.elements.find((e) => e.id === 3).tags.name, "A B");
  assert.equal(answer.elements.some((e) => e.id === 40 && e.type === "node"), false);
  assert.deepEqual(parseOverpass(answer), parseOverpass(ANSWER));
  assert.deepEqual(fromOpl("garbage\nx1 y2"), { elements: [] });
});

test("the cut keeps camera nodes and enforcement relations", () => {
  assert.deepEqual(FILTERS, ["n/highway=speed_camera", "r/type=enforcement"]);
});
