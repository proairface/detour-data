#!/usr/bin/env bash
# Cuts a country extract down to the objects one script reads, clipped to that country's fixed
# boundary in boundaries/, as a GeoJSON text sequence (or as OPL when out ends in .opl). The filters are the FILTERS list exported by
# that script, so the two cannot drift apart.
#
# Every source draws its own border around a country (openstreetmap.fr's reaches a few kilometres
# further than Geofabrik's, BBBike's hugs the border), so without the clip a week's counts depended
# on which source happened to answer. boundaries/<country>.geojson is the part every source covers
# (see scripts/make-boundaries.py), so the same OSM data gives the same places whatever the source.
# The clip keeps a way or area whole when any part of it lies inside (osmium's "smart" strategy).
#
# Usage: scripts/osm-cut.sh <script.mjs> <country>.osm.pbf out.geojsonseq|out.opl [osmium options]
set -euo pipefail
script="$1"; in="$2"; out="$3"; shift 3
here="$(cd "$(dirname "$0")" && pwd)"
country="$(basename "$in" .osm.pbf)"
boundary="$here/../boundaries/$country.geojson"
[ -f "$boundary" ] || { echo "no boundary for $country: $boundary" >&2; exit 1; }
# Through the environment: as a command line argument the module would think it was run directly.
filters=$(CUT_SCRIPT="$here/$script" node -e 'import(process.env.CUT_SCRIPT).then(m => console.log(m.FILTERS.join("\n")))')
mapfile -t args <<<"$filters"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
osmium tags-filter --overwrite -o "$tmp/cut.osm.pbf" "$in" "${args[@]}"
osmium extract --overwrite -s smart -p "$boundary" -o "$tmp/clipped.osm.pbf" "$tmp/cut.osm.pbf"
if [[ "$out" == *.opl ]]; then
  # OPL keeps relations that are not areas (speed-cameras.mjs reads enforcement relations).
  osmium cat --overwrite -f opl "$@" -o "$out" "$tmp/clipped.osm.pbf"
else
  osmium export --overwrite -f geojsonseq -a type,id "$@" -o "$out" "$tmp/clipped.osm.pbf"
fi
