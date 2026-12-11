# detour-data

Public data files for [Detour](https://github.com/proairface/detour), fetched by the app and the
web version without authentication. `detour` itself is private, and an unauthenticated fetch of a
private repository's file is a 404, so anything the app updates without a new release lives here.
A plain commit to `main` is the whole publish step.

## `toll-points.json`: Detour's toll table

The toll tunnels Detour prices on a route (Liefkenshoektunnel, Kiltunnel, Westerscheldetunnel),
fetched unauthenticated from `raw.githubusercontent.com` by the app (`TollTableUpdater`) and through the web version's Worker (`/data/toll-points.json`).
Committing a change here is the whole publish step; no app release is needed for a new tariff.

- It must stay equal to `TollTable.BUNDLED_JSON` in Detour's `:shared` module, which the app ships
  with and falls back to. The app lays this file over that table by `id`: an entry here replaces
  the bundled one or adds a new point, and a point left out here is **not** removed.
- Prices are in euro cents per payment method (`card`, `cash`, `subscription`), per height class
  (`aboveHeightMeters` / `upToHeightMeters`, the first class that fits wins), optionally only
  between `fromMinute` and `untilMinute` (minutes since midnight, wrapping past midnight).
- A new year's prices go in as a new entry in `tariffs` with its own `validFrom` (yyyy-MM-dd); the
  old one can stay. Set `checkedOn` to the day you read the prices on the operator's own page and
  keep `source` pointing at that page. Don't enter prices from a search result.
- A point's `latitude`/`longitude` is the middle of the tunnel tube, measured on the OpenStreetMap
  road through it, with `radiusMeters` 150. Don't move it onto land, where other roads run.

## `speed-cameras.json`: fixed speed cameras and section controls

Written weekly (Monday 05:07 UTC) by `.github/workflows/rest-parkings.yml`, from the same country
extracts as the rest stops: `scripts/speed-cameras.sh` cuts out every `highway=speed_camera` node
and `type=enforcement` relation in the Netherlands and Belgium (clipped to `boundaries/`, as OPL),
and `scripts/speed-cameras.mjs` writes the file. Detour (app and web) fetches the file and finds
cameras along a route itself, so nothing asks a server while a driver is on the road.

Until 11 December 2026 a workflow of its own asked the Overpass API for this, which failed on every
server for days in a row. Read from the extract instead, the Netherlands gave 921 cameras (81
section controls) against 920 (80) in the last file from Overpass: the same cameras, plus one.
Germany and Luxembourg are left out on purpose: in Germany a driver may not use a device that warns
of speed cameras (StVO § 23 (1c)).

- Each camera: `id` (`n` + OSM node id, or `r` + relation id for a section control), `lat`,
  `lon`, `kind` (`FIXED` or `SECTION`), and when OpenStreetMap has them `maxspeed` (km/h),
  `direction` (as tagged) and, for a section control, `end` (`[lat, lon]` of its `to` member).
- With fewer than 50 cameras the run fails and last week's file stays. `osmDataOf` is the day the
  extract was read.
- The data is © OpenStreetMap contributors under the ODbL 1.0, and so is this file as a database
  derived from it. Detour shows "© OpenStreetMap contributors" wherever it uses it.
- Don't edit the file by hand: fix a wrong camera in OpenStreetMap, and the next run picks it up.

## `level-crossings.json`: expected closures of Dutch level crossings

Written weekly (Monday 04:23 UTC) by `.github/workflows/level-crossings.yml`, which runs
`scripts/level-crossings.mjs`. For each public level crossing in the Netherlands that has barriers
or lights (ProRail's `Overwegen`, the `Overwegpunt` layer of its map server) and passenger trains
over it (OVapi's GTFS timetable), it gives per hour of the day how many seconds the crossing is
expected to be closed, and how long a vehicle arriving at a random moment in that hour waits on
average. Detour (app and web) finds the crossings on a route itself and warns or advises when it
plans one.

- Each crossing: `id` (ProRail's PUIC), `name`, `place`, `type` (`AHOB`, `AHOB-MINI`, `AOB`, ...),
  `tracks`, `lat`, `lon`, `rail` (the track's bearing there, 0..179 degrees, so a road running
  alongside the track is not taken for one crossing it), and `weekday`, `saturday`, `sunday`, each
  `{ trains, closed: [24], wait: [24] }`, seconds, hour 0 first, local time.
- **A model, not a measurement.** Each train closes the crossing from 45 s before it gets there
  until 15 s after (the ministry's 2020 level-crossing benchmark and two Hilversum crossing studies
  give 25 to 40 s of warning before a train at speed); a stop at a station within 300 m holds it
  closed for up to 2 minutes of the stop. Each day type is the median per hour over every such day
  in the next three weeks (Tuesday to Thursday for a weekday), so one day with work on the line
  doesn't stand for all of them.
- **Freight trains are not in it.** Crossings on freight-only lines (ports, industry: 469 of them
  on 5 December 2026) are left out, and on mixed lines the closures are too low.
- When ProRail or the timetable gives no usable answer, or fewer than 300 crossings come out, the
  run fails and last week's file stays. Each run keeps ProRail's answer as the `prorail-answer`
  artifact for 30 days.
- Sources: crossings © ProRail, CC BY 4.0; timetable OVapi, CC0 1.0, its track shapes ODbL 1.0.
  This file as a database is ODbL 1.0. Detour credits ProRail and OVapi wherever it uses it.

## `rest-parkings.json`: rest areas, services and truck parkings

Written weekly (Monday 05:07 UTC) by `.github/workflows/rest-parkings.yml`, which cuts the Dutch,
Belgian, German and Luxembourg OpenStreetMap extracts with `scripts/rest-parkings.sh` and runs
`scripts/rest-parkings.mjs`. Detour (app and web) finds the places along a route itself and lists
the ones ahead.

- Each place: `id` (`w`/`n`/`r` + OSM id, or `datex:` + the table's id for an NDW site with no OSM
  place near it), `lat`, `lon`, `kind` (`REST_AREA`, `SERVICES` or `TRUCK_PARKING`), and when known
  `name`, `hgv` (`true` trucks allowed, `false` not; missing is unknown), `truckSpaces` with
  `truckSpacesFrom` (`OSM`, `NDW`, `NDW 2016` or `AWV 2021`), `fee`, `toilets`, `shower`, `fuel`,
  `food`, `overnight`, `maxstayMinutes`, and `ndw` (the NDW id, for live occupancy).
- OSM gives the places: `highway=rest_area`, `highway=services`, and `amenity=parking` with
  `hgv=yes/designated`. A truck parking inside a rest area or services is folded into it; toilets,
  showers, fuel and food inside a place's outline count as its facilities.
- Truck spaces come from road operators' DATEX II tables when OSM has none: a table's site joins the
  OSM place within 150 m of it (or that it lies in). NDW's current table (8 sites, CC0) is fetched
  each run and its sites stay in even with no OSM place near. The two old tables in
  `sources/truck-parkings-datex.json` add spaces only to a place OSM has, because a parking may
  have gone since:
  - **AWV 2021**: "Truck Parkings Vlaanderen" of Agentschap Wegen en Verkeer, version of 10 November
    2021, from transportdata.be (dataset `truck-parkings-vlaanderen`), CC BY. Credit AWV wherever
    these numbers are shown.
  - **NDW 2016**: NDW's truck parking table of July 2016, the copy on the EU's access point
    (data.europa.eu, dataset `etpa`). NDW publishes its open data under CC0. ⚠️ The EU portal itself
    lists the European Commission's reuse notice for this copy; that NDW's own CC0 covers it is our
    reading, not something either party has confirmed.
  Regenerate that file only if a table changes: `node scripts/rest-parkings.mjs --extract
  sources/truck-parkings-datex.json "AWV:2021=awv.xml" "NDW:2016=ndw-2016.xml"`.
- Fewer than 300 places in NL or 150 in BE means a broken extract: the run fails and last week's
  file stays.
- The places are © OpenStreetMap contributors under the ODbL 1.0, and so is this file as a database
  derived from it. Fix a wrong place in OpenStreetMap; the next run picks it up.

## `parking-garages.json`: parking garages and their height limit

Written by the same weekly run as `rest-parkings.json` (`.github/workflows/rest-parkings.yml`), from
the same osmium cut plus five tables of the RDW's Open Data Parkeren, with
`scripts/parking-garages.mjs`. Detour shows the garages near the stop a van is driving to, against
the van's height.

- Each garage: `id` (`w`/`n`/`r` + OSM id, or `rdw:` + the RDW's area manager and area id for a
  garage OSM doesn't have), `lat`, `lon`, and when known `name`, `maxHeight` in metres with
  `heightFrom` (`OSM` or `RDW`), `underground`, `fee`, `capacity`.
- OSM gives `amenity=parking` with `parking=multi-storey` or `underground`, leaving out
  `access=private/no`. Its `maxheight` is read in the forms on signs ("2.1", "2,10", "210 cm",
  "6'6\"").
- The RDW (CC0) gives its GARAGEP areas, positioned by their outline (GEOMETRIE GEBIED) or the GEO
  Parkeer Garages table, with `maximumvehicleheight` in cm from SPECIFICATIES PARKEERGEBIED. A
  garage joins the OSM garage within 150 m of it; where both give a height the lower one is used.
- Heights outside 1.5 to 4.5 m count as unknown: the RDW has many "100" (1.00 m) placeholders.
- Fewer than 500 garages in NL or 150 in BE means a broken extract: the run fails and last week's
  file stays.
- Places © OpenStreetMap contributors (ODbL 1.0); RDW heights CC0. The sign at the entrance always
  counts.

## `fuel-prices.json`: average pump prices (CBS daily, Weekly Oil Bulletin weekly)

Written weekly by `.github/workflows/fuel-prices.yml` with `scripts/fuel-prices.mjs`, from CBS table
80416ned ("Pompprijzen motorbrandstoffen"), downloaded on GitHub's runners through the CBS's OData
API. Detour moves a driver's own fill price, when it is more than two weeks old, by as much as this
average moved since that day. It is never shown as the price at a station.

- `days` (ascending, `YYYY-MM-DD`, about the last 400) and one list per grade, `euro95`, `diesel`
  and `lpg`, in euro per litre, `null` where the CBS has none.
- The columns are found by their title in the table's DataProperties, so a renamed key fails the
  run instead of writing nothing. A price outside 0.30 to 5.00 is dropped.
- A newest day older than 21 days means the CBS feed stopped: the run fails and last week's file
  stays.
- Source: CBS, CC BY 4.0. National averages from fuel-card payments, not station prices.
- `countries`: Belgium, Germany and Luxembourg (`BE`, `DE`, `LU`), each with its own `days` (one a
  week, the Monday, about the last 58), `euro95`, `diesel` and `lpg`, from the European Commission's
  Weekly Oil Bulletin (prices history, sheet "Prices with taxes": the national average with all
  taxes, in euro per 1000 litres, here per litre), read by `scripts/oil-bulletin.mjs`. Each has
  `lookBackDays: 14`, how far an app may reach back for a price, since a week can be missing.
  Columns are found by their code (`BE_price_with_tax_euro95`); a newest week older than 28 days
  fails the run. The Commission allows reuse with the source acknowledged; Detour names it.
  Belgium's official maximum prices (FOD Economie) were looked at too, but no machine-readable
  copy from the FOD itself was found.

## `fuel-stations.json`: fuel stations and their opening hours

Written by the same weekly run as `rest-parkings.json`, from the same osmium cut, with
`scripts/fuel-stations.mjs`. Detour lists the stations along the route and says whether each is open
when the van gets there.

- Each station: `id` (`n`/`w`/`r` + OSM id), `country`, `lat`, `lon`, and when OSM has them `brand`
  (or the operator), `name` (when it differs from the brand), `hours` (the raw `opening_hours`, at most
  200 characters), `diesel`, `hgvDiesel`, `adblue`, `lpg`, `cng`, `hgv` (true or false only when OSM
  says so), `unstaffed` (`automated=yes` or `self_service=only`).
- Not `access=private/no` or `disused=yes`. A station mapped as a point and as an area is kept once:
  the area, with the point's tags filling gaps.
- Fewer than 2,500 stations in NL or 1,500 in BE means a broken extract: the run fails.
- © OpenStreetMap contributors (ODbL 1.0). Opening hours are as mapped and can be out of date.

## `emission-zones.json`: low and zero emission zones

Written by the same weekly run as `rest-parkings.json`, from the same Geofabrik extracts, with
`scripts/emission-zones.sh` and `scripts/emission-zones.mjs`. Detour tells the driver that a stop or
the route lies inside a zone and names it; it does not decide whether the van may enter.

- Each zone: `id` (`w`/`r` + OSM id), `country`, `name`, `tags` (the name, `website`, and the
  `low_emission_zone*`, `zone:*`, `motor_vehicle*`, `hgv*` and `goods*` tags as mapped), and
  `rings`, the outer outlines simplified to about 15 m, `[lon, lat]`.
- Only `boundary=low_emission_zone` mapped as an area. Holes are left out. A zone is kept when it
  carries a rule tag (including Germany's `access=green_sticker_germany`), a website, or a name that
  says it is one ("Milieuzone", "Lage-emissiezone", "basses émissions", "Umweltzone", ...). Before
  "Umweltzone" was added, the first four-country run (11 December 2026) kept 3 German zones; Berlin,
  Köln, Bonn and Overath were among the ones dropped.
- © OpenStreetMap contributors (ODbL 1.0). The signs at the zone and the city's own page always
  count: rules differ per city and per vehicle, and change.

## Where the OpenStreetMap data comes from

Both OSM runs download through `scripts/osm-download.sh`, which tries three sources in turn per
country and names the one it used in the run's summary. The weekly run does the Netherlands,
Belgium, Germany and Luxembourg one at a time, deleting each extract once it is cut (Germany alone is
4 to 6 GB):

1. Geofabrik's country extracts (daily), checked against Geofabrik's `.md5`.
2. OpenStreetMap France's country extracts (`download.openstreetmap.fr/extracts/europe/`), checked
   against their `<country>.osm.pbf.md5`. Meant to be daily; Belgium was four days old on
   11 December 2026. Their borders reach a little further than Geofabrik's: on that day the
   Netherlands had 4296 fuel stations there against 4061 at Geofabrik, Belgium 3155 against 3053
   (the file is also 16% larger, so most likely a strip across the border, not checked place by
   place).
3. BBBike's country extracts (`data.bbbike.org/osm/pbf/region/europe/`, weekly), checked against
   their `.md5`. BBBike runs on donations.

The Overpass API was a fourth source until 11 December 2026, asked box by box (half a degree) for
only the objects the cut scripts read. From a GitHub runner that day it got 10 of the Netherlands'
44 boxes in 32 minutes, with 32 failed requests: `overpass-api.de` answered 502 and 504, and
`overpass.private.coffee` answered every query with a missing database. A whole weekly run would
have taken hours (Germany needs 71 boxes), so it was removed.

Every source gets ten minutes of retries per country, and osmium reads each file to the end before
anything counts it. The plausibility counts in the scripts still fail a run whose data looks thin,
whichever source it came from. A run by hand can pick the sources (input `sources`, for example
`bbbike` to try only that one).

### The same borders whatever the source

Every cut is clipped to `boundaries/<country>.geojson` (`scripts/osm-cut.sh`, osmium's "smart"
strategy: a way or area with any part inside stays whole). Each boundary is the part of the country
that both openstreetmap.fr's and BBBike's own extract polygons cover (`scripts/make-boundaries.py`),
which follows the real border to within a few hundred metres. Measured on the Netherlands on
11 December 2026: openstreetmap.fr's extract gave 4038 fuel stations and BBBike's 4037 after the clip,
against 4037 in that day's file from Geofabrik (unclipped, the coverage counts had been 4296 for
openstreetmap.fr against 4061 for Geofabrik), and both gave 924 rest places, 1294 garages and 921 speed
cameras. Where two countries' boundaries overlap at a border, a fuel station or zone is kept once,
under the first country.

⚠️ Geofabrik's own polygon could not be fetched from the session that made the boundaries; that its
extracts cover them is read from the counts above matching Geofabrik's, not checked line by line.

### When a run fails

A weekly workflow that fails on its schedule does not fail its run, so one bad week sends no mail
and last week's file stays. `.github/workflows/freshness.yml` checks every day that each file was
rebuilt within 16 days (`scripts/freshness.mjs`: the newest run on main whose "Commit when changed"
step succeeded) and fails, which does send a mail, once two weekly runs in a row have failed. A run
started by hand or by a push still fails as before.

Every step runs in bash with `pipefail` (`defaults.run.shell: bash` in each workflow). Before that,
a script piped into `tee` passed even when it failed: on 11 December 2026 `fuel-stations.mjs` ran out
of string space on Germany's cut, and the run committed the other files with last week's
`fuel-stations.json` unchanged and green. The same hid the "too few, keep last week's file" checks.
`fuel-stations.mjs` now reads its input line by line, keeping only the fuel stations.

## `coverage-report.md`: what OpenStreetMap knows, before building on it

Written by `.github/workflows/osm-coverage.yml` (by hand, or on a push that changes it), which runs
`scripts/osm-coverage.sh` and `scripts/osm-coverage.mjs` on Geofabrik's Netherlands and Belgium
extracts. It counts fuel stations (opening hours, fuel types), rest areas and truck parking, parking
garages (heights) and loading spots, with the share of each that carries the tags Detour would use.
It is a measurement for Detour's plan for fuel stations and parking, not a data file the app reads.

- It reads country extracts instead of asking Overpass, which failed most requests on the day this
  was first measured (and again from a runner on 11 December 2026, see above).
- Data © OpenStreetMap contributors, ODbL 1.0.
