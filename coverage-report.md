# OpenStreetMap coverage

Measured 2026-12-11 by `scripts/osm-coverage.mjs` on the week's OpenStreetMap download (`scripts/osm-download.sh`). Each OSM object counts once;
a station mapped both as a point and as an area is two objects and counts twice. Data © OpenStreetMap
contributors, ODbL 1.0.

## Fuel stations (`amenity=fuel`)

| | NL | BE |
|---|---|---|
| stations | 4061 | 3055 |
| `opening_hours` | 2753 (68%) | 827 (27%) |
| ...`24/7` | 1982 (49%) | 717 (23%) |
| ...simple form (days and times) | 2686 (66%) | 810 (27%) |
| `brand` | 3646 (90%) | 2642 (86%) |
| `fuel:diesel` | 1543 (38%) | 1824 (60%) |
| `fuel:lpg` | 455 (11%) | 263 (9%) |
| `fuel:adblue` | 198 (5%) | 319 (10%) |
| `fuel:HGV_diesel` | 80 (2%) | 54 (2%) |

## Rest and truck parking

| | NL | BE |
|---|---|---|
| `highway=rest_area` | 218 | 148 |
| ...with `toilets` | 69 (32%) | 59 (40%) |
| `highway=services` | 448 | 80 |
| parking with `hgv=yes/designated` | 258 | 281 |
| ...`fee` | 72 (28%) | 86 (31%) |
| ...`capacity` | 38 (15%) | 27 (10%) |
| ...`capacity:hgv` | 7 (3%) | 14 (5%) |
| ...`maxstay` | 7 (3%) | 1 (0%) |
| ...`toilets` or `shower` | 0 (0%) | 6 (2%) |
| any parking with `overnight` | 0 | 1 |
| parking with `hgv=no` | 132 | 70 |

## Parking garages (`parking=multi-storey/underground`)

| | NL | BE |
|---|---|---|
| garages | 1924 | 828 |
| `maxheight` | 157 (8%) | 84 (10%) |
| ...a plain height in metres | 157 (8%) | 84 (10%) |
| ...below 2.10 m | 92 (5%) | 55 (7%) |
| `fee` | 836 (43%) | 390 (47%) |
| `capacity` | 386 (20%) | 222 (27%) |

## Loading and unloading

| | NL | BE |
|---|---|---|
| parking with `access=delivery` | 78 | 7 |
| streets with `parking:*:restriction=loading_only` | 8 | 3 |
| ...either with times (`*conditional`) | 3 | 1 |
| `amenity=loading_dock` (company docks) | 623 | 139 |
