#!/usr/bin/env python3
"""Writes boundaries/<country>.geojson: the part of a country that every OSM source covers.

scripts/osm-cut.sh clips each cut to this file, so a week's places do not depend on which source
answered. Each source draws its own polygon around a country: openstreetmap.fr's reaches a few
kilometres past the border, BBBike's hugs it. The boundary is the intersection of the two, simplified
to about 20 m, which follows the real border closely and lies inside both extracts.

Run once by hand (it needs shapely: pip install shapely) when a country is added. The inputs are the
sources' own polygon files, fetched into <dir> first:
  curl -o <dir>/osmfr-<c>.poly https://download.openstreetmap.fr/polygons/europe/<c>.poly
  curl -o <dir>/bbbike-<c>.json https://data.bbbike.org/osm/region/europe/<c>/<c>.json

Geofabrik's own polygon (download.geofabrik.de/europe/<c>.poly) was not reachable from the session
that made these files; whether its extract covers all of this boundary is checked by comparing a
week's counts from each source (README.md, "Where the OpenStreetMap data comes from").

Usage: scripts/make-boundaries.py <dir> <country>...
"""
import json
import sys

from shapely.geometry import Polygon, mapping
from shapely.ops import unary_union


def poly_file(path):
    """An osmosis .poly file: a name line, then sections of "lon lat" lines; "!" marks a hole."""
    outer, holes, ring, hole = [], [], None, False
    lines = [line.split() for line in open(path) if line.strip()]
    for parts in lines[1:]:
        if parts[0] == "END":
            if ring is None:
                break
            (holes if hole else outer).append(Polygon(ring))
            ring = None
        elif ring is None:
            hole, ring = parts[0].startswith("!"), []
        else:
            ring.append((float(parts[0]), float(parts[1])))
    shape = unary_union(outer)
    for h in holes:
        shape = shape.difference(h)
    return shape


def bbbike_json(path):
    """BBBike's region file: a list of polygons, each a list of rings of [lat, lon]."""
    def ring(points):
        return [(lon, lat) for lat, lon in points]
    return unary_union([Polygon(ring(p[0]), [ring(h) for h in p[1:]]) for p in json.load(open(path))])


def main(directory, countries):
    for c in countries:
        shape = poly_file(f"{directory}/osmfr-{c}.poly").intersection(bbbike_json(f"{directory}/bbbike-{c}.json"))
        shape = shape.buffer(0).simplify(0.0002)
        geometry = json.loads(json.dumps(mapping(shape)), parse_float=lambda v: round(float(v), 5))
        feature = {"type": "Feature", "properties": {"name": c}, "geometry": geometry}
        with open(f"boundaries/{c}.geojson", "w") as out:
            json.dump(feature, out, separators=(",", ":"))
            out.write("\n")
        print(c, geometry["type"])


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2:])
