#!/usr/bin/env bash
# Downloads the OpenStreetMap data for the Netherlands and Belgium into <directory> as
# netherlands.osm.pbf and belgium.osm.pbf, trying three sources in turn until one works:
#
# 1. Geofabrik's country extracts (download.geofabrik.de), checked against Geofabrik's own .md5.
#    Geofabrik closed the connection mid-file on the first run (curl error 18, 518 MB of Belgium
#    missing), refused every connection for a quarter of an hour on 11 December 2026, and once
#    replaced a file between its .md5 and the download (a mismatch: refetch the .md5, else download
#    again, up to three rounds).
# 2. OpenStreetMap France's country extracts (download.openstreetmap.fr), updated daily, checked
#    against their .md5 when there is one. The borders differ a little from Geofabrik's; the
#    plausibility counts in the scripts that read the files still apply.
# 3. The Overpass API (overpass-api.de, then overpass.private.coffee): not a whole country, only the
#    objects the cut scripts read (scripts/overpass-query.mjs builds the query from their FILTERS),
#    saved as a small .osm.pbf. A busy Overpass server answers HTTP 200 with an error inside, so the
#    answer is refused unless it is a complete OSM document without a <remark>.
#
# Each request is retried with growing waits (30 s up to 3 min) until that source has used its
# patience (OSM_PATIENCE_SECONDS, default 600, per source and country); curl resumes a dropped
# Geofabrik or openstreetmap.fr file where it stopped. A source that gave up on the first country is
# not tried again for the second. Whatever the source, osmium reads every file to the end before it
# counts (a cut-off file fails there), and the run log and step summary name the source used.
#
# OSM_SOURCES picks and orders the sources (default "geofabrik osmfr overpass"), so one can be tried
# on its own by hand. GEOFABRIK_BASE_URL, OSMFR_BASE_URL and OVERPASS_URLS point elsewhere for tests.
# Usage: scripts/osm-download.sh <directory>
set -euo pipefail
dir="${1:?usage: osm-download.sh <directory>}"
here="$(cd "$(dirname "$0")" && pwd)"
sources="${OSM_SOURCES:-geofabrik osmfr overpass}"
patience="${OSM_PATIENCE_SECONDS:-600}"
geofabrik="${GEOFABRIK_BASE_URL:-https://download.geofabrik.de/europe}"
osmfr="${OSMFR_BASE_URL:-https://download.openstreetmap.fr/extracts/europe}"
overpass="${OVERPASS_URLS:-https://overpass-api.de/api/interpreter https://overpass.private.coffee/api/interpreter}"
ua="detour-data/1 (github.com/proairface/detour-data)"
mkdir -p "$dir"
deadline=0
down=" "

# fetch <url> <file> [curl options]: retries until the current source's deadline.
fetch() {
  local url="$1" file="$2"; shift 2
  local wait=30 attempt=1
  while true; do
    if curl -fsSL --connect-timeout 30 "$@" -A "$ua" -o "$file" "$url"; then return 0; fi
    local now; now=$(date +%s)
    if (( now + wait > deadline )); then
      echo "giving up on $url after $attempt attempts" >&2
      return 1
    fi
    echo "attempt $attempt for $url failed ($(stat -c %s "$file" 2>/dev/null || echo 0) bytes so far); next try in $wait s" >&2
    sleep "$wait"
    attempt=$(( attempt + 1 )); wait=$(( wait * 2 > 180 ? 180 : wait * 2 ))
  done
}

# matches <country> <pbf>: the .md5 next to it names the same file content.
matches() { echo "$(cut -d' ' -f1 "$dir/$1.md5")  $2" | md5sum -c --status -; }

from_geofabrik() {
  local c="$1" out="$2" url="$geofabrik/$1-latest.osm.pbf" round
  fetch "$url.md5" "$dir/$c.md5" || return 1
  for round in 1 2 3; do
    fetch "$url" "$out" -C - || return 1
    if matches "$c" "$out"; then return 0; fi
    fetch "$url.md5" "$dir/$c.md5" || return 1
    if matches "$c" "$out"; then return 0; fi
    echo "$c.osm.pbf does not match Geofabrik's .md5 (round $round); downloading it again" >&2
    rm -f "$out"
  done
  echo "giving up: $c.osm.pbf never matched Geofabrik's .md5" >&2
  return 1
}

from_osmfr() {
  local c="$1" out="$2" url="$osmfr/$1-latest.osm.pbf" round
  for round in 1 2; do
    fetch "$url" "$out" -C - || return 1
    # One try for the .md5: when openstreetmap.fr has none, osmium's full read is the check.
    if ! curl -fsSL --connect-timeout 30 -A "$ua" -o "$dir/$c.md5" "$url.md5"; then
      echo "no .md5 for $url; relying on osmium's full read" >&2
      return 0
    fi
    if matches "$c" "$out"; then return 0; fi
    echo "$c.osm.pbf does not match openstreetmap.fr's .md5 (round $round); downloading it again" >&2
    rm -f "$out"
  done
  return 1
}

from_overpass() {
  local c="$1" out="$2" code server xml="$dir/$1.overpass.osm" query="$dir/$1.overpass.txt"
  case "$c" in netherlands) code=NL ;; belgium) code=BE ;; *) echo "no Overpass query for $c" >&2; return 1 ;; esac
  node "$here/overpass-query.mjs" "$code" > "$query" || return 1
  for server in $overpass; do
    while true; do
      rm -f "$xml"
      if fetch "$server" "$xml" --max-time 1800 --data-urlencode "data@$query"; then
        if head -c 200 "$xml" | grep -q '<osm' && tail -c 100 "$xml" | grep -q '</osm>' && ! grep -q '<remark>' "$xml"; then
          osmium cat --overwrite -o "$out" "$xml" || return 1
          rm -f "$xml"
          return 0
        fi
        echo "$server answered, but not with a complete OSM document: $(grep -o '<remark>.*' "$xml" | head -c 300; grep -o 'Error</strong>.*' "$xml" | head -c 300)" >&2
        if (( $(date +%s) + 60 > deadline )); then break; fi
        sleep 60
        continue
      fi
      break
    done
  done
  return 1
}

summary() { echo "$1"; if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "- $1" >> "$GITHUB_STEP_SUMMARY"; fi; }

for c in netherlands belgium; do
  out="$dir/$c.osm.pbf"
  done_with=""
  for s in $sources; do
    case "$down" in *" $s "*) echo "skipping $s for $c: it already gave up" >&2; continue ;; esac
    rm -f "$out" "$dir/$c.md5"
    deadline=$(( $(date +%s) + patience ))
    echo "$c: trying $s" >&2
    case "$s" in
      geofabrik) from_geofabrik "$c" "$out" && done_with="$s" ;;
      osmfr) from_osmfr "$c" "$out" && done_with="$s" ;;
      overpass) from_overpass "$c" "$out" && done_with="$s" ;;
      *) echo "unknown source: $s" >&2; exit 2 ;;
    esac
    if [ -n "$done_with" ]; then
      # Reads the whole file: a truncated or corrupt one fails here, whichever source it came from.
      if counts=$(osmium fileinfo -e -g data.count.nodes "$out" 2>&1) && [ "$counts" -gt 0 ] 2>/dev/null; then
        break
      fi
      echo "$c.osm.pbf from $s did not read back ($counts); trying the next source" >&2
      done_with=""
    fi
    down="$down$s "
  done
  if [ -z "$done_with" ]; then
    summary "$c: no source worked (tried: $sources)"
    exit 1
  fi
  summary "$c: $done_with, $(stat -c %s "$out") bytes, $counts nodes"
done
