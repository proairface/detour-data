#!/usr/bin/env bash
# Cuts a Geofabrik country extract down to the objects scripts/osm-coverage.mjs counts, as a GeoJSON
# text sequence. The filters are the FILTERS list in that script, so the two cannot drift apart.
# Usage: scripts/osm-coverage.sh country.osm.pbf out.geojsonseq
set -euo pipefail
in="$1"; out="$2"
filters=$(node -e 'import("./scripts/osm-coverage.mjs").then(m => console.log(m.FILTERS.join("\n")))')
mapfile -t args <<<"$filters"
tmp="$(mktemp -d)"
osmium tags-filter --overwrite -o "$tmp/cut.osm.pbf" "$in" "${args[@]}"
osmium export --overwrite -f geojsonseq -a type,id -o "$out" "$tmp/cut.osm.pbf"
rm -rf "$tmp"
