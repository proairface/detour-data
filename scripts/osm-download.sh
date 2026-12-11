#!/usr/bin/env bash
# Downloads the OpenStreetMap data for each country named (default: netherlands belgium) into
# <directory> as <country>.osm.pbf, trying four sources in turn until one works:
#
# 1. Geofabrik's country extracts (download.geofabrik.de, daily). Geofabrik closed the connection
#    mid-file on the first run (curl error 18), refused every connection from the runners for a
#    quarter of an hour on 11 December 2026, and once replaced a file between its .md5 and the
#    download.
# 2. OpenStreetMap France's country extracts (download.openstreetmap.fr/extracts/europe/<country>
#    .osm.pbf, with <country>.osm.pbf.md5). Meant to be daily, but Belgium was four days old on
#    11 December 2026. Its borders reach a little further than Geofabrik's.
# 3. BBBike's country extracts (data.bbbike.org/osm/pbf/region/europe/<country>.osm.pbf, with
#    .md5), updated weekly.
# 4. The Overpass API (overpass-api.de and overpass.private.coffee, taking turns): not a whole
#    country, only the objects the cut scripts read (scripts/overpass-query.mjs builds the queries
#    from their FILTERS), asked box by box over the country's boundary (one query per country timed
#    out on every server) and merged into a small .osm.pbf. A busy Overpass server answers HTTP 200
#    with an error inside, so an answer is refused unless it is a complete OSM document without a
#    <remark>. It has three times the patience of a download (OVERPASS_PATIENCE_SECONDS).
#
# The three extracts are checked against the .md5 next to them. Each request is retried with growing
# waits (30 s up to 3 min) until that source has used its patience (OSM_PATIENCE_SECONDS, default
# 600, per source and country); curl resumes a dropped file where it stopped. A source that gave up
# on one country is not tried again for the next, also when the next is a separate call with the same
# <directory> (the workflow downloads, cuts and deletes one country at a time to save disk). Whatever the source, osmium reads every
# file to the end before it counts (a cut-off file fails there), and the run log and step summary
# name the source used.
#
# OSM_SOURCES picks and orders the sources (default "geofabrik osmfr bbbike overpass"), so one can be
# tried on its own by hand. GEOFABRIK_BASE_URL, OSMFR_BASE_URL, BBBIKE_BASE_URL and OVERPASS_URLS
# point elsewhere for tests.
# Usage: scripts/osm-download.sh <directory> [country...]
set -euo pipefail
dir="${1:?usage: osm-download.sh <directory> [country...]}"
shift
countries="${*:-netherlands belgium}"
here="$(cd "$(dirname "$0")" && pwd)"
sources="${OSM_SOURCES:-geofabrik osmfr bbbike overpass}"
patience="${OSM_PATIENCE_SECONDS:-600}"
geofabrik="${GEOFABRIK_BASE_URL:-https://download.geofabrik.de/europe}"
osmfr="${OSMFR_BASE_URL:-https://download.openstreetmap.fr/extracts/europe}"
bbbike="${BBBIKE_BASE_URL:-https://data.bbbike.org/osm/pbf/region/europe}"
overpass="${OVERPASS_URLS:-https://overpass-api.de/api/interpreter https://overpass.private.coffee/api/interpreter}"
ua="detour-data/1 (github.com/proairface/detour-data)"
mkdir -p "$dir"
deadline=0
# Sources that gave up, kept in the directory so a run that calls this once per country skips them too.
down="$(cat "$dir/.sources-down" 2>/dev/null || echo " ")"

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

# from_extract <country> <out> <pbf url> <md5 url> <name>: downloads a country extract and checks
# it against the .md5 next to it. These servers replace a file in place (Geofabrik once did so between
# its .md5 and the download), so on a mismatch the .md5 is fetched again, else the file is
# downloaded again, up to three rounds.
from_extract() {
  local c="$1" out="$2" url="$3" md5="$4" name="$5" round
  fetch "$md5" "$dir/$c.md5" || return 1
  for round in 1 2 3; do
    fetch "$url" "$out" -C - || return 1
    if matches "$c" "$out"; then return 0; fi
    fetch "$md5" "$dir/$c.md5" || return 1
    if matches "$c" "$out"; then return 0; fi
    echo "$c.osm.pbf does not match $name's .md5 (round $round); downloading it again" >&2
    rm -f "$out"
  done
  echo "giving up: $c.osm.pbf never matched $name's .md5" >&2
  return 1
}

# from_overpass <country> <out>: asks every box of overpass-query.mjs's grid in turn, each from the
# servers in turn, and merges the answers (osmium drops an object two boxes both returned).
from_overpass() {
  local c="$1" out="$2" box n=0 wait server xml ok
  local parts="$dir/$c.overpass"
  local boxes; boxes=$(node "$here/overpass-query.mjs" tiles "$c") || return 1
  local total; total=$(wc -l <<<"$boxes")
  local servers=($overpass)
  rm -rf "$parts"; mkdir -p "$parts"
  for box in $boxes; do
    n=$(( n + 1 )); xml="$parts/$n.osm"; ok=""; wait=30
    node "$here/overpass-query.mjs" query "$box" > "$parts/query.txt" || return 1
    for attempt in $(seq 1 1000); do
      server="${servers[$(( (attempt - 1) % ${#servers[@]} ))]}"
      rm -f "$xml"
      if curl -fsS --connect-timeout 30 --max-time 900 -A "$ua" -o "$xml" --data-urlencode "data@$parts/query.txt" "$server" &&
        head -c 200 "$xml" | grep -q '<osm' && tail -c 100 "$xml" | grep -q '</osm>' && ! grep -q '<remark>' "$xml"; then
        ok=1; break
      fi
      echo "box $n/$total ($box) from $server: no complete OSM document ($(grep -o '<remark>.*' "$xml" 2>/dev/null | head -c 200; grep -o 'Error</strong>.*' "$xml" 2>/dev/null | head -c 200))" >&2
      # The next server straight away; a wait only after every server has failed once more.
      if (( attempt % ${#servers[@]} != 0 )); then continue; fi
      if (( $(date +%s) + wait > deadline )); then break; fi
      sleep "$wait"; wait=$(( wait * 2 > 180 ? 180 : wait * 2 ))
    done
    [ -n "$ok" ] || { echo "giving up on Overpass for $c at box $n of $total" >&2; return 1; }
    osmium sort --overwrite -o "$parts/$n.osm.pbf" "$xml" || return 1
    rm -f "$xml"
    echo "box $n/$total ($box): $(stat -c %s "$parts/$n.osm.pbf") bytes" >&2
  done
  osmium merge --overwrite -o "$out" "$parts"/*.osm.pbf || return 1
  rm -rf "$parts"
}

summary() { echo "$1"; if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "- $1" >> "$GITHUB_STEP_SUMMARY"; fi; }

for c in $countries; do
  out="$dir/$c.osm.pbf"
  done_with=""
  for s in $sources; do
    case "$down" in *" $s "*) echo "skipping $s for $c: it already gave up" >&2; continue ;; esac
    rm -f "$out" "$dir/$c.md5"
    deadline=$(( $(date +%s) + patience ))
    echo "$c: trying $s" >&2
    case "$s" in
      geofabrik) from_extract "$c" "$out" "$geofabrik/$c-latest.osm.pbf" "$geofabrik/$c-latest.osm.pbf.md5" Geofabrik && done_with="$s" ;;
      osmfr) from_extract "$c" "$out" "$osmfr/$c.osm.pbf" "$osmfr/$c.osm.pbf.md5" openstreetmap.fr && done_with="$s" ;;
      bbbike) from_extract "$c" "$out" "$bbbike/$c.osm.pbf" "$bbbike/$c.osm.pbf.md5" BBBike && done_with="$s" ;;
      overpass)
        # Overpass is asked in many small boxes: it gets more time than one download.
        deadline=$(( $(date +%s) + ${OVERPASS_PATIENCE_SECONDS:-$(( patience * 3 ))} ))
        from_overpass "$c" "$out" && done_with="$s" ;;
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
  echo "$down" > "$dir/.sources-down"
  if [ -z "$done_with" ]; then
    summary "$c: no source worked (tried: $sources)"
    exit 1
  fi
  summary "$c: $done_with, $(stat -c %s "$out") bytes, $counts nodes"
done
