// Writes level-crossings.json: for each public level crossing in the Netherlands that has barriers or
// lights and passenger trains over it, how long it is expected to be closed in each hour of a
// weekday, a Saturday and a Sunday, and how long a vehicle arriving at a random moment in that hour
// waits on average. Run weekly by .github/workflows/level-crossings.yml; Detour (app and web) reads
// the file and finds the crossings on a route itself.
//
// Sources, both read for real before this was written (5 December 2026):
// - ProRail's "Overwegen" (CC BY 4.0), the Overwegpunt layer of its public map server: 3,908
//   objects, 1,298 of them public crossings that exist and are in use. Its `AANKONDIGINGSTIJD`
//   fields (warning time) are filled in for 30 crossings, all with 0, so they are not used.
// - OVapi's GTFS timetable of the Netherlands (timetable CC0 1.0, `shapes` ODbL 1.0): the rail
//   trips of one day, their stop times and the line each runs along. Freight trains are not in
//   it: 469 crossings lie more than 200 m from any passenger line (ports, industry) and are left
//   out, as are the ones on passenger lines no train runs over on the chosen days.
//
// The closure per train is a model, not a measurement: from CLOSE_BEFORE_SECONDS before the train
// reaches the crossing until OPEN_AFTER_SECONDS after. A Dutch AHOB warns for about 25 to 40 s
// before a train at line speed arrives (the ministry's 2020 benchmark: 10 s lights, 8-10 s
// barriers, 10 s safety time; Hilversum's studies: 23-26 s net plus up to 16 s pre-warning); after
// the train come its own passing and the barriers rising. Where the train stops at a station within
// STATION_METERS of the crossing, the crossing is taken as closed for the stop as well, up to
// MAX_DWELL_SECONDS of it: a train that waits or turns there for longer does not hold the barriers
// down all that time (the first run, without the cap, had Eijsden shut 23 minutes an hour on 38
// trains a day).
//
// Each day type is the median, per hour, over every such day in the next three weeks
// (Tuesday-Thursday for a weekday): one day with work on the line (the first run had Bussum with
// no Sunday trains at all) must not stand for every Sunday.
//
// Usage: node scripts/level-crossings.mjs out.json gtfsDir [prorail.json]
// gtfsDir holds routes.txt, trips.txt, calendar_dates.txt, shapes.txt and stop_times.txt. With
// prorail.json (an earlier answer, for a rerun) ProRail is not asked again; without it the answer
// is fetched and written next to out.json as prorail-answer.json. Exits non-zero, leaving the old
// file alone, when either source is unusable or fewer than MIN_CROSSINGS crossings come out.
import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";

export const PRORAIL = "https://maps.prorail.nl/arcgis/rest/services/Overwegen/MapServer/8/query";
export const CLOSE_BEFORE_SECONDS = 45;
export const OPEN_AFTER_SECONDS = 15;
export const STATION_METERS = 300;
export const MAX_DWELL_SECONDS = 120;
export const DAYS_AHEAD = 21;
/** A crossing this close to a rail line's drawn shape is on it (ProRail and OVapi draw the track apart by up to ~40 m). */
export const MATCH_METERS = 40;
export const MIN_CROSSINGS = 300;
/** Installation types that stop road traffic: everything but none or unknown. */
const NO_INSTALLATION = new Set(["Geen", "Onbekend", "", null, undefined]);
const USER_AGENT = "Detour/1 (weekly level-crossing list; github.com/proairface/detour-data)";

/** Splits one CSV line, with quoted fields (GTFS names can hold commas). */
export function csvLine(line) {
  const out = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Calls [each] with every row of a GTFS file as an object keyed by its header. */
async function eachRow(path, each) {
  let head = null;
  for await (const raw of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
    const line = head ? raw : raw.replace(/^﻿/, "");
    if (!line) continue;
    const cols = csvLine(line);
    if (!head) { head = cols; continue; }
    const row = {};
    for (let i = 0; i < head.length; i++) row[head[i]] = cols[i];
    each(row);
  }
}

/** Seconds since midnight from a GTFS time; may pass 24:00:00 for a trip that runs on past midnight. */
export function seconds(hms) {
  const [h, m, s] = hms.split(":").map(Number);
  return h * 3600 + m * 60 + s;
}

/**
 * The public crossings with a closing installation, from ProRail's Overwegpunt features:
 * `{ id, name, place, type, tracks, lat, lon }`. Planned designs, private crossings, footpaths and
 * ones out of use are left out.
 */
export function publicCrossings(features) {
  const out = [];
  for (const f of features) {
    const a = f.attributes ?? f;
    if (a.IN_GEBRUIK !== "Ja" || a.LEVENSCYCLUS_STATUS !== "Bestaand") continue;
    if (a.KARAKTER !== "Openbare overweg" && a.KARAKTER !== "Niet-openbare overweg met een openbaar karakter") continue;
    if (NO_INSTALLATION.has(a.OVERWEG_TYPE)) continue;
    if (!Number.isFinite(a.LATITUDE) || !Number.isFinite(a.LONGITUDE)) continue;
    out.push({
      id: a.PUIC, name: (a.LOCATIEAANDUIDING ?? "").trim(), place: (a.WOONPLAATS ?? "").trim(), type: a.OVERWEG_TYPE,
      tracks: a.AANTAL_SPOREN ?? null, lat: a.LATITUDE, lon: a.LONGITUDE,
    });
  }
  return out;
}

/** All Overwegpunt features, paged a thousand at a time. */
async function fetchProRail() {
  const features = [];
  for (let offset = 0; offset < 20000; offset += 1000) {
    const url = `${PRORAIL}?where=1%3D1&outFields=*&outSR=4326&orderByFields=OBJECTID&resultOffset=${offset}&resultRecordCount=1000&f=json`;
    const res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
    if (!res.ok) throw new Error(`ProRail ${res.status}`);
    const page = await res.json();
    if (!Array.isArray(page.features)) throw new Error("ProRail answer without features");
    features.push(...page.features);
    if (page.features.length < 1000 && !page.exceededTransferLimit) break;
  }
  return features;
}

const toRad = (d) => (d * Math.PI) / 180;

/** Distance from point p to segment a-b in metres, where along it (0..1), on a flat projection around p. */
export function toSegment(p, a, b) {
  const kx = 111320 * Math.cos(toRad(p[0])), ky = 111320;
  const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (-ax * dx - ay * dy) / len2));
  return [Math.hypot(ax + t * dx, ay + t * dy), t];
}

/** Compass bearing from a to b, 0..360. */
export function bearing(a, b) {
  const y = (b[1] - a[1]) * Math.cos(toRad((a[0] + b[0]) / 2)), x = b[0] - a[0];
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Where a shape (`[[lat, lon, distTraveled], ...]`) passes each crossing within [MATCH_METERS]:
 * `Map(crossingIndex -> { along, rail })`, `along` in the shape's own distance units, `rail` the
 * track's bearing there, folded to 0..180 (a track has no direction).
 */
export function crossingsOnShape(shape, grid) {
  const out = new Map();
  for (let i = 1; i < shape.length; i++) {
    const a = shape[i - 1], b = shape[i];
    const seen = new Set([...grid.near(a[0], a[1]), ...grid.near(b[0], b[1])]);
    for (const ci of seen) {
      const [d, t] = toSegment(grid.items[ci], a, b);
      if (d > MATCH_METERS) continue;
      const prev = out.get(ci);
      if (prev && prev.d <= d) continue;
      out.set(ci, { d, along: a[2] + t * (b[2] - a[2]), rail: Math.round(bearing(a, b) % 180) });
    }
  }
  return out;
}

/** A coarse grid over the crossings, so each shape segment only checks the few near it. */
export function gridOf(crossings, cell = 0.01) {
  const cells = new Map();
  const key = (la, lo) => `${Math.floor(la / cell)},${Math.floor(lo / cell)}`;
  const items = crossings.map((c) => [c.lat, c.lon]);
  items.forEach(([la, lo], i) => {
    const k = key(la, lo);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(i);
  });
  return {
    items,
    *near(la, lo) {
      const x = Math.floor(la / cell), y = Math.floor(lo / cell);
      for (let i = x - 1; i <= x + 1; i++) for (let j = y - 1; j <= y + 1; j++) yield* cells.get(`${i},${j}`) ?? [];
    },
  };
}

/**
 * The closure of one train at a crossing `along` the shape, from its stop times
 * (`[{ along, arrive, depart }]`, sorted): `[from, until]` in seconds since midnight, or null when
 * the crossing lies outside the stretch the trip runs. A stop within [STATION_METERS] holds it closed
 * for the whole stop.
 */
export function closureOf(stops, along, metersPerUnit = 1) {
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1], b = stops[i];
    if (along < a.along || along > b.along || b.along <= a.along) continue;
    const pass = a.depart + ((along - a.along) / (b.along - a.along)) * (b.arrive - a.depart);
    let from = pass - CLOSE_BEFORE_SECONDS, until = pass + OPEN_AFTER_SECONDS;
    if ((along - a.along) * metersPerUnit <= STATION_METERS) from = Math.min(from, Math.max(a.arrive, a.depart - MAX_DWELL_SECONDS) - CLOSE_BEFORE_SECONDS);
    if ((b.along - along) * metersPerUnit <= STATION_METERS) until = Math.max(until, Math.min(b.depart, b.arrive + MAX_DWELL_SECONDS) + OPEN_AFTER_SECONDS);
    return [from, until];
  }
  return null;
}

/**
 * Per hour of the day (0..23), from closures `[[from, until], ...]` (seconds since midnight, may
 * pass 24 h, folded back): `closed`, the seconds the crossing is shut, and `wait`, the average wait
 * of a vehicle arriving at a uniformly random moment in that hour (an arrival at x inside a closure
 * waits until its end). Overlapping closures are merged first: two trains close together are one
 * longer wait, not two.
 */
export function hourly(closures) {
  const day = 86400;
  const parts = [];
  for (const [f, u] of closures) {
    const from = ((f % day) + day) % day, until = from + (u - f);
    if (until > day) parts.push([from, day], [0, until - day]);
    else parts.push([from, until]);
  }
  const sorted = parts.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const [f, u] of sorted) {
    const last = merged[merged.length - 1];
    if (last && f <= last[1]) last[1] = Math.max(last[1], u);
    else merged.push([f, u]);
  }
  const closed = new Array(24).fill(0), wait = new Array(24).fill(0);
  for (const [f, u] of merged) {
    for (let h = Math.floor(f / 3600); h < 24 && h * 3600 < u; h++) {
      const s = Math.max(f, h * 3600), e = Math.min(u, (h + 1) * 3600);
      if (e <= s) continue;
      closed[h] += e - s;
      // ∫ from s to e of (u - x) dx
      wait[h] += ((u - s) ** 2 - (u - e) ** 2) / 2;
    }
  }
  return { closed: closed.map(Math.round), wait: wait.map((w) => Math.round(w / 3600)) };
}

/** yyyymmdd for a date, in UTC. */
const ymd = (d) => d.toISOString().slice(0, 10).replaceAll("-", "");

/**
 * The dates each day type is the median of: every Tuesday to Thursday, Saturday and Sunday in the
 * [DAYS_AHEAD] days after [today] that has rail trips in the timetable (`tripsByDate`, rail trips
 * per yyyymmdd). Monday and Friday are left out: their early mornings and evenings differ.
 */
export function pickDates(today, tripsByDate) {
  const dates = { weekday: [], saturday: [], sunday: [] };
  for (let i = 1; i <= DAYS_AHEAD; i++) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i));
    const dow = d.getUTCDay(), key = dow === 6 ? "saturday" : dow === 0 ? "sunday" : dow >= 2 && dow <= 4 ? "weekday" : null;
    if (key && (tripsByDate.get(ymd(d)) ?? 0) > 0) dates[key].push(ymd(d));
  }
  return dates;
}

/** The median of numbers (the lower middle one for an even count, so a value is always a real day's). */
export function median(values) {
  const v = [...values].sort((a, b) => a - b);
  return v.length ? v[Math.floor((v.length - 1) / 2)] : 0;
}

async function main() {
  const [out = "level-crossings.json", gtfsDir, prorailFile] = process.argv.slice(2);
  if (!gtfsDir) throw new Error("usage: level-crossings.mjs out.json gtfsDir [prorail.json]");
  const features = prorailFile ? JSON.parse(readFileSync(prorailFile, "utf8")) : await fetchProRail();
  if (!prorailFile) writeFileSync(join(dirname(out), "prorail-answer.json"), JSON.stringify(features));
  const crossings = publicCrossings(features);
  console.log(`ProRail: ${features.length} objects, ${crossings.length} public crossings with an installation`);
  if (crossings.length < MIN_CROSSINGS) throw new Error("too few crossings from ProRail");

  const gtfs = (f) => join(gtfsDir, f);
  const railRoutes = new Set();
  await eachRow(gtfs("routes.txt"), (r) => { if (r.route_type === "2") railRoutes.add(r.route_id); });
  const tripsByService = new Map();
  await eachRow(gtfs("trips.txt"), (t) => {
    if (!railRoutes.has(t.route_id)) return;
    if (!tripsByService.has(t.service_id)) tripsByService.set(t.service_id, []);
    tripsByService.get(t.service_id).push({ id: t.trip_id, shape: t.shape_id });
  });
  const servicesByDate = new Map(), tripsByDate = new Map();
  await eachRow(gtfs("calendar_dates.txt"), (c) => {
    if (c.exception_type !== "1" || !tripsByService.has(c.service_id)) return;
    if (!servicesByDate.has(c.date)) servicesByDate.set(c.date, []);
    servicesByDate.get(c.date).push(c.service_id);
    tripsByDate.set(c.date, (tripsByDate.get(c.date) ?? 0) + tripsByService.get(c.service_id).length);
  });
  const dates = pickDates(new Date(), tripsByDate);
  console.log("dates", JSON.stringify(dates));
  if (!dates.weekday.length || !dates.saturday.length || !dates.sunday.length) throw new Error("the timetable lacks a weekday, Saturday or Sunday in the next three weeks");
  const allDates = Object.values(dates).flat();

  const tripDays = new Map(); // trip id -> { shape, days: [yyyymmdd] }
  for (const date of allDates) {
    for (const sid of servicesByDate.get(date)) {
      for (const t of tripsByService.get(sid)) {
        if (!tripDays.has(t.id)) tripDays.set(t.id, { shape: t.shape, days: [] });
        tripDays.get(t.id).days.push(date);
      }
    }
  }
  const shapeIds = new Set([...tripDays.values()].map((t) => t.shape));
  const shapes = new Map();
  await eachRow(gtfs("shapes.txt"), (s) => {
    if (!shapeIds.has(s.shape_id)) return;
    if (!shapes.has(s.shape_id)) shapes.set(s.shape_id, []);
    shapes.get(s.shape_id).push([Number(s.shape_pt_lat), Number(s.shape_pt_lon), Number(s.shape_dist_traveled || 0), Number(s.shape_pt_sequence)]);
  });
  const grid = gridOf(crossings);
  const onShape = new Map();
  const unitMeters = new Map(); // metres per shape_dist_traveled unit, measured on the shape itself
  for (const [id, pts] of shapes) {
    pts.sort((a, b) => a[3] - b[3]);
    onShape.set(id, crossingsOnShape(pts, grid));
    let m = 0;
    for (let i = 1; i < pts.length; i++) m += toSegment(pts[i - 1], pts[i], pts[i])[0];
    const units = pts[pts.length - 1][2] - pts[0][2];
    unitMeters.set(id, units > 0 ? m / units : 1);
  }
  console.log(`rail trips ${tripDays.size}, shapes ${shapes.size}`);

  const stopsByTrip = new Map();
  await eachRow(gtfs("stop_times.txt"), (r) => {
    if (!tripDays.has(r.trip_id)) return;
    if (!stopsByTrip.has(r.trip_id)) stopsByTrip.set(r.trip_id, []);
    stopsByTrip.get(r.trip_id).push({ seq: Number(r.stop_sequence), along: Number(r.shape_dist_traveled || 0), arrive: seconds(r.arrival_time), depart: seconds(r.departure_time) });
  });

  const closures = crossings.map(() => new Map(allDates.map((d) => [d, []])));
  const rails = new Map();
  for (const [tripId, { shape, days }] of tripDays) {
    const hits = onShape.get(shape);
    const stops = stopsByTrip.get(tripId);
    if (!hits?.size || !stops) continue;
    stops.sort((a, b) => a.seq - b.seq);
    for (const [ci, { along, rail }] of hits) {
      const c = closureOf(stops, along, unitMeters.get(shape));
      if (!c) continue;
      if (!rails.has(ci)) rails.set(ci, rail);
      for (const d of days) closures[ci].get(d).push(c);
    }
  }

  const list = [];
  crossings.forEach((c, i) => {
    const per = closures[i];
    if (![...per.values()].some((c) => c.length)) return;
    const entry = { id: c.id, name: c.name, place: c.place, type: c.type, lat: Math.round(c.lat * 1e6) / 1e6, lon: Math.round(c.lon * 1e6) / 1e6, rail: rails.get(i) };
    if (c.tracks != null) entry.tracks = c.tracks;
    for (const [type, list] of Object.entries(dates)) {
      const days = list.map((d) => ({ trains: per.get(d).length, ...hourly(per.get(d)) }));
      entry[type] = {
        trains: median(days.map((d) => d.trains)),
        closed: Array.from({ length: 24 }, (_, h) => median(days.map((d) => d.closed[h]))),
        wait: Array.from({ length: 24 }, (_, h) => median(days.map((d) => d.wait[h]))),
      };
    }
    list.push(entry);
  });
  console.log(`crossings with trains: ${list.length}`);
  if (list.length < MIN_CROSSINGS) throw new Error("too few crossings with trains; keeping last week's file");

  const doc = {
    about:
      "Expected closures of Dutch public level crossings per hour, modelled from the passenger timetable. " +
      "Freight trains are not included. Crossings: ProRail (CC BY 4.0). Timetable: OVapi GTFS (CC0 1.0, shapes ODbL 1.0). " +
      "This file as a database: ODbL 1.0. See README.md.",
    model: { closeBeforeSeconds: CLOSE_BEFORE_SECONDS, openAfterSeconds: OPEN_AFTER_SECONDS, stationMeters: STATION_METERS, maxDwellSeconds: MAX_DWELL_SECONDS },
    dates,
    crossings: list,
  };
  writeFileSync(out, JSON.stringify(doc) + "\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
