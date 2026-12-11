#!/usr/bin/env bash
# Cuts a country extract down to the objects scripts/rest-parkings.mjs reads (its FILTERS), clipped to
# boundaries/<country>.geojson: see scripts/osm-cut.sh.
# Usage: scripts/rest-parkings.sh <country>.osm.pbf out.geojsonseq
exec "$(dirname "$0")/osm-cut.sh" rest-parkings.mjs "$@"
