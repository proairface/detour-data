// Writes fuel-prices.json: the CBS's national average pump prices per day (table 80416ned, CC BY 4.0)
// for Euro 95, diesel and LPG, over the last DAYS_KEPT days, and under `countries` the weekly averages
// for Belgium, Germany and Luxembourg from the European Commission's Weekly Oil Bulletin
// (oil-bulletin.mjs). Detour uses them to bring a driver's own,
// older fill price up to date (the price moved since), never as a price at a particular station.
//
//   node scripts/fuel-prices.mjs fuel-prices.json [--bulletin <unzipped xlsx dir>] <dataProperties.json> <typedDataSet.json>...
//
// The two inputs are the table's own OData v3 answers (DataProperties, and TypedDataSet, possibly in
// pages). The columns are found by their title, not by a fixed key, so a renamed key does not quietly
// write zeros. The run fails, and last week's file stays, when a column or a recent day is missing.
import { readFileSync, writeFileSync } from "node:fs";

export const DAYS_KEPT = 400;
/** A file whose newest day is older than this is refused: the CBS feed stopped. */
export const MAX_AGE_DAYS = 21;
/** Pump prices outside this band (euro per litre) are a misread, not a price. */
export const MIN_PRICE = 0.3;
export const MAX_PRICE = 5;

const SERIES = [
  { name: "euro95", test: (t) => /euro\s*95|benzine/i.test(t) },
  { name: "diesel", test: (t) => /diesel/i.test(t) },
  { name: "lpg", test: (t) => /\blpg\b/i.test(t) },
];

/** The TypedDataSet key of each series, from the DataProperties answer. */
export function columns(dataProperties) {
  const props = (dataProperties.value ?? dataProperties).filter((p) => p.Type === "Topic");
  const found = {};
  for (const s of SERIES) {
    const p = props.find((p) => s.test(`${p.Title ?? ""} ${p.Key ?? ""}`));
    if (!p) throw new Error(`no column for ${s.name} among ${props.map((p) => p.Title).join(", ")}`);
    found[s.name] = p.Key;
  }
  return found;
}

/** "20261209" (or "2026-12-09") as "2026-12-09"; null for a period that is not one day. */
export function day(period) {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(String(period ?? "").trim());
  if (!m) return null;
  const [, y, mo, d] = m;
  const date = new Date(Date.UTC(+y, +mo - 1, +d));
  return date.getUTCMonth() === +mo - 1 && date.getUTCDate() === +d ? `${y}-${mo}-${d}` : null;
}

function price(value) {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim().replace(",", "."));
  return Number.isFinite(n) && n >= MIN_PRICE && n <= MAX_PRICE ? Math.round(n * 1000) / 1000 : null;
}

/** The file: days ascending, one price (or null) per series per day. */
export function build(dataProperties, rows, today) {
  const keys = columns(dataProperties);
  const byDay = new Map();
  for (const row of rows) {
    const d = day(row.Perioden);
    if (!d) continue;
    const entry = Object.fromEntries(SERIES.map((s) => [s.name, price(row[keys[s.name]])]));
    if (SERIES.some((s) => entry[s.name] !== null)) byDay.set(d, entry);
  }
  const days = [...byDay.keys()].sort().slice(-DAYS_KEPT);
  if (days.length === 0) throw new Error("no daily prices in the answer");
  const newest = Date.parse(days.at(-1));
  const age = (Date.parse(today) - newest) / 86_400_000;
  if (age > MAX_AGE_DAYS) throw new Error(`newest day ${days.at(-1)} is ${age} days old`);
  const out = { source: "CBS 80416ned", licence: "CC BY 4.0", days };
  for (const s of SERIES) out[s.name] = days.map((d) => byDay.get(d)[s.name]);
  return out;
}

/**
 * Adds the Weekly Oil Bulletin's series (oil-bulletin.mjs) under `countries`, next to the CBS's
 * Dutch series at the top level, which older app versions read and keep reading unchanged.
 */
export function withCountries(file, bulletin) {
  const countries = {};
  for (const [c, series] of Object.entries(bulletin)) {
    countries[c] = { source: "European Commission, Weekly Oil Bulletin", licence: "reuse with the source acknowledged", lookBackDays: 14, ...series };
  }
  return { ...file, countries };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--bulletin");
  const bulletinDir = at >= 0 ? args.splice(at, 2)[1] : null;
  const [out, propsFile, ...dataFiles] = args;
  const props = JSON.parse(readFileSync(propsFile, "utf8"));
  const rows = dataFiles.flatMap((f) => {
    const j = JSON.parse(readFileSync(f, "utf8"));
    return j.value ?? j;
  });
  const today = new Date().toISOString().slice(0, 10);
  let file = build(props, rows, today);
  const last = file.days.length - 1;
  console.log(`NL (CBS): ${file.days.length} days, ${file.days[0]} to ${file.days[last]}: ` +
    SERIES.map((s) => `${s.name} ${file[s.name][last]}`).join(", "));
  if (bulletinDir) {
    const { readBulletinFiles } = await import("./oil-bulletin.mjs");
    file = withCountries(file, readBulletinFiles(bulletinDir, today));
    for (const [c, v] of Object.entries(file.countries)) {
      const i = v.days.length - 1;
      console.log(`${c} (Oil Bulletin): ${v.days.length} weeks, ${v.days[0]} to ${v.days[i]}: euro95 ${v.euro95[i]}, diesel ${v.diesel[i]}, lpg ${v.lpg[i]}`);
    }
  }
  writeFileSync(out, JSON.stringify(file) + "\n");
}
