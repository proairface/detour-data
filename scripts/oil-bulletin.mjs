// Reads the European Commission's Weekly Oil Bulletin (prices history, sheet "Prices with taxes")
// for the countries Detour drives in besides the Netherlands, whose daily series comes from the CBS
// (fuel-prices.mjs). The bulletin gives each member state's average pump price with all taxes, for
// the Monday of each week, in euro per 1000 litres. Reuse is allowed with the source acknowledged
// ("Reproduction is authorised provided the source is acknowledged", in the file itself).
//
// The workflow unzips the .xlsx (an .xlsx is a zip of XML files) and hands this the sheet and the
// shared strings. Columns are found by their code in the first row ("BE_price_with_tax_euro95"),
// not by position, so a country added to the sheet does not shift what is read.
import { readFileSync } from "node:fs";

export const BULLETIN_COUNTRIES = ["BE", "DE", "LU"];
const PRODUCTS = { euro95: "euro95", diesel: "diesel", lpg: "LPG" };
/** Weekly points kept: about the same span as the CBS's 400 days. */
export const WEEKS_KEPT = 58;
/** A series whose newest week is older than this is refused: the bulletin stopped. */
export const MAX_AGE_DAYS = 28;
const MIN_PRICE = 0.3;
const MAX_PRICE = 5;

const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** The shared strings of an .xlsx, in order. */
export function sharedStrings(xml) {
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => decode(m[1].replace(/<[^>]+>/g, "")));
}

/** One row's cells as { column letters: text }. */
function cells(rowXml, strings) {
  const out = {};
  for (const m of rowXml.matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, col, attrs, inner] = m;
    const v = /<v>([\s\S]*?)<\/v>/.exec(inner ?? "")?.[1];
    if (v === undefined) continue;
    out[col] = /t="s"/.test(attrs) ? (strings[Number(v)] ?? "") : decode(v);
  }
  return out;
}

/** An Excel day number (days since 1899-12-30) as "yyyy-mm-dd", or null when it is not one. */
export function excelDay(text) {
  const n = Number(text);
  if (!Number.isInteger(n) || n < 36526 || n > 73050) return null; // 2000 to 2100
  return new Date((n - 25569) * 86_400_000).toISOString().slice(0, 10);
}

const perLitre = (text) => {
  const n = Number(text) / 1000;
  return text !== undefined && text !== "" && Number.isFinite(n) && n >= MIN_PRICE && n <= MAX_PRICE ? Math.round(n * 1000) / 1000 : null;
};

/**
 * { BE: { days, euro95, diesel, lpg }, ... } from the sheet: days ascending, the last WEEKS_KEPT
 * weeks, a price per litre or null. Throws when a country's column is missing or its newest week
 * is older than MAX_AGE_DAYS, so last week's file stays.
 */
export function readBulletin(sheetXml, stringsXml, today, countries = BULLETIN_COUNTRIES) {
  const strings = sharedStrings(stringsXml);
  const rows = [...sheetXml.matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)].map((m) => cells(m[1], strings));
  if (rows.length === 0) throw new Error("no rows in the sheet");
  const header = rows[0];
  const columnOf = Object.fromEntries(Object.entries(header).map(([col, code]) => [code.trim(), col]));
  const out = {};
  for (const c of countries) {
    const cols = Object.fromEntries(Object.entries(PRODUCTS).map(([name, code]) => {
      const col = columnOf[`${c}_price_with_tax_${code}`];
      if (!col) throw new Error(`no column ${c}_price_with_tax_${code}`);
      return [name, col];
    }));
    const byDay = new Map();
    for (const row of rows.slice(1)) {
      const d = excelDay(row.A);
      if (!d) continue;
      const entry = Object.fromEntries(Object.entries(cols).map(([name, col]) => [name, perLitre(row[col])]));
      if (Object.values(entry).some((v) => v !== null)) byDay.set(d, entry);
    }
    const days = [...byDay.keys()].sort().slice(-WEEKS_KEPT);
    if (days.length === 0) throw new Error(`${c}: no prices`);
    const age = (Date.parse(today) - Date.parse(days.at(-1))) / 86_400_000;
    if (age > MAX_AGE_DAYS) throw new Error(`${c}: newest week ${days.at(-1)} is ${age} days old`);
    out[c] = { days };
    for (const name of Object.keys(PRODUCTS)) out[c][name] = days.map((d) => byDay.get(d)[name]);
  }
  return out;
}

export const SHEET = "Prices with taxes";

/** The path, inside the unzipped .xlsx, of the sheet named [name], found through the workbook. */
export function sheetPath(workbookXml, relsXml, name = SHEET) {
  const sheet = [...workbookXml.matchAll(/<sheet [^>]*>/g)].map((m) => m[0]).find((t) => decode(/name="([^"]*)"/.exec(t)?.[1] ?? "") === name);
  const id = sheet && /r:id="([^"]*)"/.exec(sheet)?.[1];
  const rel = id && [...relsXml.matchAll(/<Relationship [^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`Id="${id}"`));
  const target = rel && /Target="([^"]*)"/.exec(rel)?.[1];
  if (!target) throw new Error(`no sheet "${name}" in the workbook`);
  return `xl/${target.replace(/^\/?xl\//, "")}`;
}

export function readBulletinFiles(dir, today) {
  const read = (f) => readFileSync(`${dir}/${f}`, "utf8");
  const sheet = sheetPath(read("xl/workbook.xml"), read("xl/_rels/workbook.xml.rels"));
  return readBulletin(read(sheet), read("xl/sharedStrings.xml"), today);
}
