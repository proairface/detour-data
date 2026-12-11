# OpenStreetMap coverage

Measured 2026-12-11 by `scripts/osm-coverage.mjs` on the week's OpenStreetMap download (`scripts/osm-download.sh`). Each OSM object counts once;
a station mapped both as a point and as an area is two objects and counts twice. Data © OpenStreetMap
contributors, ODbL 1.0.

## Fuel stations (`amenity=fuel`)

| | NL | BE |
|---|---|---|
| stations | 4296 | 3155 |
| `opening_hours` | 2848 (66%) | 881 (28%) |
| ...`24/7` | 2036 (47%) | 760 (24%) |
| ...simple form (days and times) | 2776 (65%) | 860 (27%) |
| `brand` | 3832 (89%) | 2735 (87%) |
| `fuel:diesel` | 1695 (39%) | 1873 (59%) |
| `fuel:lpg` | 508 (12%) | 274 (9%) |
| `fuel:adblue` | 227 (5%) | 324 (10%) |
| `fuel:HGV_diesel` | 93 (2%) | 55 (2%) |

## Rest and truck parking

| | NL | BE |
|---|---|---|
| `highway=rest_area` | 234 | 158 |
| ...with `toilets` | 79 (34%) | 63 (40%) |
| `highway=services` | 453 | 89 |
| parking with `hgv=yes/designated` | 308 | 293 |
| ...`fee` | 95 (31%) | 90 (31%) |
| ...`capacity` | 41 (13%) | 27 (9%) |
| ...`capacity:hgv` | 7 (2%) | 15 (5%) |
| ...`maxstay` | 7 (2%) | 1 (0%) |
| ...`toilets` or `shower` | 2 (1%) | 6 (2%) |
| any parking with `overnight` | 0 | 1 |
| parking with `hgv=no` | 137 | 74 |

## Parking garages (`parking=multi-storey/underground`)

| | NL | BE |
|---|---|---|
| garages | 1977 | 841 |
| `maxheight` | 170 (9%) | 85 (10%) |
| ...a plain height in metres | 170 (9%) | 85 (10%) |
| ...below 2.10 m | 104 (5%) | 55 (7%) |
| `fee` | 851 (43%) | 397 (47%) |
| `capacity` | 396 (20%) | 227 (27%) |

## Loading and unloading

| | NL | BE |
|---|---|---|
| parking with `access=delivery` | 78 | 7 |
| streets with `parking:*:restriction=loading_only` | 8 | 3 |
| ...either with times (`*conditional`) | 3 | 1 |
| `amenity=loading_dock` (company docks) | 659 | 162 |
