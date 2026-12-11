#!/usr/bin/env bash
# Downloads the Netherlands and Belgium extracts from Geofabrik into a directory and checks each
# against Geofabrik's .md5. Used by rest-parkings.yml and osm-coverage.yml.
#
# Geofabrik refuses connections from GitHub's runners now and then (curl error 7, "Couldn't connect
# to server", on 2 of the first 4 runs in December 2026), and once closed the connection mid-file
# (curl error 18). So every request is tried again, with growing waits, until it works or
# GEOFABRIK_PATIENCE_SECONDS (default 900, a quarter of an hour) have passed since its first try.
# A part-downloaded extract is resumed (`-C -`), and the .md5 check catches a bad join.
#
# Usage: scripts/geofabrik-download.sh <directory>
set -euo pipefail

dir="${1:?usage: geofabrik-download.sh <directory>}"
patience="${GEOFABRIK_PATIENCE_SECONDS:-900}"
base="${GEOFABRIK_BASE_URL:-https://download.geofabrik.de/europe}"
ua="detour-data/1 (github.com/proairface/detour-data)"
mkdir -p "$dir"

# fetch <url> <file> [extra curl options...]: retries until it works or patience runs out.
fetch() {
  local url="$1" file="$2"; shift 2
  local deadline=$(( $(date +%s) + patience )) wait=30 attempt=1
  while true; do
    if curl -fsSL --connect-timeout 30 "$@" -A "$ua" -o "$file" "$url"; then return 0; fi
    local now; now=$(date +%s)
    if (( now + wait > deadline )); then
      echo "giving up on $url after $attempt attempts ($patience s of patience)" >&2
      return 1
    fi
    echo "attempt $attempt for $url failed ($(stat -c %s "$file" 2>/dev/null || echo 0) bytes so far); next try in $wait s" >&2
    sleep "$wait"
    attempt=$(( attempt + 1 ))
    wait=$(( wait * 2 > 180 ? 180 : wait * 2 ))
  done
}

for c in netherlands belgium; do
  url="$base/$c-latest.osm.pbf"
  fetch "$url.md5" "$dir/$c.md5"
  fetch "$url" "$dir/$c.osm.pbf" -C -
  echo "$(cut -d' ' -f1 "$dir/$c.md5")  $dir/$c.osm.pbf" | md5sum -c -
done
