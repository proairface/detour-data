#!/usr/bin/env bash
# Cuts a country extract down to the emission zones scripts/emission-zones.mjs reads (its FILTERS), as
# areas, clipped to boundaries/<country>.geojson: see scripts/osm-cut.sh.
# Usage: scripts/emission-zones.sh <country>.osm.pbf out.geojsonseq
exec "$(dirname "$0")/osm-cut.sh" emission-zones.mjs "$@" --geometry-types=polygon
