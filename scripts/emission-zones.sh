#!/usr/bin/env bash
# Cuts a Geofabrik country extract down to the emission zones scripts/emission-zones.mjs reads, as a
# GeoJSON text sequence of areas. The filter is that script's FILTERS, so the two cannot drift apart.
# Usage: scripts/emission-zones.sh country.osm.pbf out.geojsonseq
set -euo pipefail
in="$1"; out="$2"
filters=$(node -e 'import("./scripts/emission-zones.mjs").then(m => console.log(m.FILTERS.join("\n")))')
mapfile -t args <<<"$filters"
tmp="$(mktemp -d)"
osmium tags-filter --overwrite -o "$tmp/cut.osm.pbf" "$in" "${args[@]}"
osmium export --overwrite -f geojsonseq -a type,id --geometry-types=polygon -o "$out" "$tmp/cut.osm.pbf"
rm -rf "$tmp"
