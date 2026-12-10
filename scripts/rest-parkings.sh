#!/usr/bin/env bash
# Cuts a Geofabrik country extract down to the objects scripts/rest-parkings.mjs reads, as a GeoJSON
# text sequence. The filters are the FILTERS list in that script, so the two cannot drift apart.
# Usage: scripts/rest-parkings.sh country.osm.pbf out.geojsonseq
set -euo pipefail
in="$1"; out="$2"
filters=$(node -e 'import("./scripts/rest-parkings.mjs").then(m => console.log(m.FILTERS.join("\n")))')
mapfile -t args <<<"$filters"
tmp="$(mktemp -d)"
osmium tags-filter --overwrite -o "$tmp/cut.osm.pbf" "$in" "${args[@]}"
osmium export --overwrite -f geojsonseq -a type,id -o "$out" "$tmp/cut.osm.pbf"
rm -rf "$tmp"
