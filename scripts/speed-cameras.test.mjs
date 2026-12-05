// Run with `node --test scripts/*.test.mjs`. The Overpass answer below is written by hand from
// Overpass's documented [out:json] format. The parser it pins was then run on a real answer, the
// first workflow run (5 December 2026, overpass-api.de): 3984 elements gave 2628 cameras, 256 of
// them section controls (214 with an end, 199 with a speed), 1650 with a speed and 771 with a
// direction (degrees, or "both"). Each run keeps Overpass's own answer as the `overpass-answer`
// artifact, for a fixture cut from a real answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { overpassQuery, parseOverpass, speedKmh } from "./speed-cameras.mjs";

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

test("the query covers both countries, cameras and enforcement relations", () => {
  const q = overpassQuery();
  assert.match(q, /area\["ISO3166-1"="NL"\]\["admin_level"="2"\]->\.a0;area\["ISO3166-1"="BE"\]/);
  assert.match(q, /node\["highway"="speed_camera"\]\(area\.a0\);node\["highway"="speed_camera"\]\(area\.a1\);/);
  assert.match(q, /\.r out geom;$/);
});
