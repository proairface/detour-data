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
