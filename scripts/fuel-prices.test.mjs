import { test } from "node:test";
import assert from "node:assert/strict";
import { build, columns, day, DAYS_KEPT } from "./fuel-prices.mjs";

const props = { value: [
  { Type: "TimeDimension", Key: "Perioden", Title: "Perioden" },
  { Type: "Topic", Key: "BenzineEuro95_1", Title: "Benzine Euro95" },
  { Type: "Topic", Key: "Diesel_2", Title: "Diesel" },
  { Type: "Topic", Key: "Lpg_3", Title: "LPG" },
] };

test("columns are found by title", () => {
  assert.deepEqual(columns(props), { euro95: "BenzineEuro95_1", diesel: "Diesel_2", lpg: "Lpg_3" });
  assert.throws(() => columns({ value: props.value.slice(0, 3) }), /lpg/);
});

test("only real single days are read", () => {
  assert.equal(day("20261209"), "2026-12-09");
  assert.equal(day("2026-12-09"), "2026-12-09");
  assert.equal(day("2026MM12"), null);
  assert.equal(day("20260230"), null);
  assert.equal(day(null), null);
});

test("build keeps days in order, drops misreads and refuses a stale feed", () => {
  const rows = [
    { Perioden: "20261208", BenzineEuro95_1: 1.955, Diesel_2: "1,712", Lpg_3: 0.889 },
    { Perioden: "20261207", BenzineEuro95_1: 1.95, Diesel_2: 1.7, Lpg_3: null },
    { Perioden: "20261209", BenzineEuro95_1: 99, Diesel_2: -1, Lpg_3: "x" },
    { Perioden: "2026MM12", BenzineEuro95_1: 1.9, Diesel_2: 1.6, Lpg_3: 0.8 },
  ];
  const out = build(props, rows, "2026-12-10");
  assert.deepEqual(out.days, ["2026-12-07", "2026-12-08"]);
  assert.deepEqual(out.euro95, [1.95, 1.955]);
  assert.deepEqual(out.diesel, [1.7, 1.712]);
  assert.deepEqual(out.lpg, [null, 0.889]);
  assert.throws(() => build(props, rows, "2027-02-01"), /days old/);
  assert.throws(() => build(props, [], "2026-12-10"), /no daily prices/);
});

test("only the last DAYS_KEPT days are kept", () => {
  const rows = [];
  for (let i = 0; i < DAYS_KEPT + 30; i++) {
    const d = new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "");
    rows.push({ Perioden: d, BenzineEuro95_1: 1.9, Diesel_2: 1.7, Lpg_3: 0.9 });
  }
  const last = rows.at(-1).Perioden;
  const out = build(props, rows, `${last.slice(0, 4)}-${last.slice(4, 6)}-${last.slice(6)}`);
  assert.equal(out.days.length, DAYS_KEPT);
  assert.equal(out.days.at(-1).replaceAll("-", ""), last);
});
