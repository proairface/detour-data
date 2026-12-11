import { test } from "node:test";
import assert from "node:assert/strict";
import { excelDay, readBulletin, sheetPath, WEEKS_KEPT } from "./oil-bulletin.mjs";
import { withCountries } from "./fuel-prices.mjs";

// The shape of the real file (11 December 2026): a header row of codes, a row of names, a row of
// units, then one row per week, newest first, the date as an Excel day number.
const strings = ["Date", "BE_price_with_tax_euro95", "BE_price_with_tax_diesel", "BE_price_with_tax_LPG", "CTR", "BE_", "1000 l", "Euro-super 95 &amp; more"];
const stringsXml = `<sst>${strings.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`;
const s = (col, row, i) => `<c r="${col}${row}" t="s"><v>${i}</v></c>`;
const n = (col, row, v) => `<c r="${col}${row}"><v>${v}</v></c>`;
const sheet = (rows) => `<worksheet><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r(i + 1)}</row>`).join("")}</sheetData></worksheet>`;
const header = (r) => s("A", r, 0) + s("B", r, 4) + s("D", r, 1) + s("E", r, 2) + s("F", r, 3);
const week = (day, e95, diesel, lpg) => (r) => n("A", r, day) + s("B", r, 5) + n("D", r, e95) + n("E", r, diesel) + (lpg === undefined ? "" : n("F", r, lpg));

test("Excel day numbers", () => {
  assert.equal(excelDay("46363"), "2026-12-07");
  assert.equal(excelDay("Date"), null);
  assert.equal(excelDay("46363.5"), null);
  assert.equal(excelDay("12"), null);
});

test("columns are found by code, weeks come out ascending, per litre, misreads as null", () => {
  const xml = sheet([header, (r) => s("D", r, 7), (r) => s("D", r, 6), week(46363, 1698.62, 2121.42, 1003), week(46356, 1680.78, 99999, undefined), week(46349, "", "", "")]);
  const out = readBulletin(xml, stringsXml, "2026-12-11", ["BE"]);
  assert.deepEqual(out, { BE: { days: ["2026-11-30", "2026-12-07"], euro95: [1.681, 1.699], diesel: [null, 2.121], lpg: [null, 1.003] } });
});

test("a missing country or a stale bulletin is refused", () => {
  const xml = sheet([header, week(46363, 1698.62, 2121.42, 1003)]);
  assert.throws(() => readBulletin(xml, stringsXml, "2026-12-11", ["DE"]), /no column DE_price_with_tax_euro95/);
  assert.throws(() => readBulletin(xml, stringsXml, "2027-01-30", ["BE"]), /days old/);
});

test("only the last WEEKS_KEPT weeks are kept", () => {
  const rows = [header];
  for (let i = 0; i < WEEKS_KEPT + 5; i++) rows.push(week(46363 - 7 * i, 1700, 2100, 1000));
  const out = readBulletin(sheet(rows), stringsXml, "2026-12-11", ["BE"]);
  assert.equal(out.BE.days.length, WEEKS_KEPT);
  assert.equal(out.BE.days.at(-1), "2026-12-07");
});

test("the sheet is found by its name through the workbook", () => {
  const wb = '<workbook><sheets><sheet name="Prices wo taxes" sheetId="3" r:id="rId2"/><sheet name="Prices with taxes" sheetId="2" r:id="rId1"/></sheets></workbook>';
  const rels = '<Relationships><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId1" Target="worksheets/sheet9.xml"/></Relationships>';
  assert.equal(sheetPath(wb, rels), "xl/worksheets/sheet9.xml");
  assert.throws(() => sheetPath(wb, rels, "Nope"), /no sheet/);
});

test("the countries go next to the Dutch series, which stays where older apps read it", () => {
  const file = withCountries({ source: "CBS 80416ned", days: ["2026-12-09"], euro95: [1.9] }, { BE: { days: ["2026-12-07"], euro95: [1.7], diesel: [2.1], lpg: [1] } });
  assert.deepEqual(file.euro95, [1.9]);
  assert.equal(file.countries.BE.lookBackDays, 14);
  assert.deepEqual(file.countries.BE.euro95, [1.7]);
});
