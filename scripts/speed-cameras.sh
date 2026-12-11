#!/usr/bin/env bash
# Cuts a country extract down to the speed cameras and enforcement relations scripts/speed-cameras.mjs
# reads (its FILTERS), clipped to boundaries/<country>.geojson, as OPL: see scripts/osm-cut.sh.
# Usage: scripts/speed-cameras.sh <country>.osm.pbf out.opl
exec "$(dirname "$0")/osm-cut.sh" speed-cameras.mjs "$@"
