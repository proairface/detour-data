#!/usr/bin/env bash
# Cuts a country extract down to the objects scripts/osm-coverage.mjs counts (its FILTERS), clipped to
# boundaries/<country>.geojson: see scripts/osm-cut.sh.
# Usage: scripts/osm-coverage.sh <country>.osm.pbf out.geojsonseq
exec "$(dirname "$0")/osm-cut.sh" osm-coverage.mjs "$@"
