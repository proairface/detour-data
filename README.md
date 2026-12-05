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

Written weekly (Monday 03:41 UTC) by `.github/workflows/speed-cameras.yml`, which runs
`scripts/speed-cameras.mjs`: every `highway=speed_camera` node and `type=enforcement` relation in
the Netherlands and Belgium, from OpenStreetMap through the Overpass API. Detour (app and web)
fetches the file and finds cameras along a route itself, so nothing asks Overpass while a driver is
on the road; Overpass was not reachable at run time from Cloudflare's Workers, which is why.

- Each camera: `id` (`n` + OSM node id, or `r` + relation id for a section control), `lat`,
  `lon`, `kind` (`FIXED` or `SECTION`), and when OpenStreetMap has them `maxspeed` (km/h),
  `direction` (as tagged) and, for a section control, `end` (`[lat, lon]` of its `to` member).
- When no Overpass server gives a usable answer, or one gives fewer than 50 cameras, the run fails
  and last week's file stays. Each run keeps Overpass's own answer as the `overpass-answer`
  artifact for 30 days.
- The data is © OpenStreetMap contributors under the ODbL 1.0, and so is this file as a database
  derived from it. Detour shows "© OpenStreetMap contributors" wherever it uses it.
- Don't edit the file by hand: fix a wrong camera in OpenStreetMap, and the next run picks it up.
