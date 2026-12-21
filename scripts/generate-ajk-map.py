#!/usr/bin/env python3
"""Regenerates src/features/locations/data/ajkMapData.ts from the OCHA Pakistan boundaries.

Source: OCHA Common Operational Dataset, Pakistan administrative boundaries (COD-AB), published on
the Humanitarian Data Exchange, https://data.humdata.org/dataset/cod-ab-pak, licence CC BY-IGO.
Download "pak_admin_boundaries.geojson.zip" and pass its path, optionally with the SHA-256 the
input must have:

    python3 scripts/generate-ajk-map.py pak_admin_boundaries.geojson.zip [--sha256 HEX]

HDX republishes the dataset, so a later download can give different outlines. The script prints
the input's SHA-256 and records it in the generated file; keep the downloaded archive and note the
dataset's revision date with the change so the output can be regenerated and audited. With
--sha256 the script refuses any other input before writing anything.

Azad Jammu & Kashmir districts are admin level 3 and tehsils admin level 4 in that dataset. The
script keeps only AJK, simplifies each ring (Douglas-Peucker), projects to a flat SVG plane and
writes plain path strings, so the app draws the map with no tiles and no network.
"""
import hashlib
import json
import math
import os
import sys
import zipfile

TOLERANCE_DEG = 0.0035  # about 350 m; keeps district outlines recognisable at app sizes
SCALE = 420.0  # SVG units per degree of longitude at the reference latitude
OUT = "src/features/locations/data/ajkMapData.ts"

# Dataset spelling -> name seeded by migration 004.
DISTRICTS = {
    "Kotli": "Kotli",
    "Mirpur": "Mirpur",
    "Bhimber": "Bhimber",
    "Poonch": "Poonch",
    "Sudhnoti": "Sudhnoti",
    "Bagh": "Bagh",
    "Haveli": "Haveli",
    "Muzaffarabad": "Muzaffarabad",
    "Jhelum Valley": "Jhelum Valley (Hattian)",
    "Neelum": "Neelum",
}
TEHSILS = {
    "Dulliya Jattan": "Duliah Jattan",
    "Fatehpur Thakiala": "Fatehpur Thakiala (Nakyal)",
    "Khui Ratta": "Khuiratta",
    "Chikar": "Chikkar",
    "Hattian": "Hattian Bala",
    "Pattika": "Patika (Naseerabad)",
    "Dhir Kot": "Dhirkot",
    "Harighel": "Hari Ghel",
    "Haveli": "Haveli (Forward Kahuta)",
    "Khurshid Abad": "Khurshidabad",
    "Baluch": "Baloch",
    "Mong": "Mang",
    "Pallandari": "Pallandri",
    "Tarar Khal": "Tararkhel",
}


def simplify(points, tol):
    if len(points) < 4:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = points[a]
        bx, by = points[b]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy)
        best, index = 0.0, None
        for i in range(a + 1, b):
            px, py = points[i]
            # A closed ring starts and ends on the same point: measure from that point instead.
            d = abs(dy * px - dx * py + bx * ay - by * ax) / norm if norm else math.hypot(px - ax, py - ay)
            if d > best:
                best, index = d, i
        if index is not None and best > tol:
            keep[index] = True
            stack += [(a, index), (index, b)]
    return [p for p, k in zip(points, keep) if k]


def ring_area(ring):
    return abs(sum(x0 * y1 - x1 * y0 for (x0, y0, *_), (x1, y1, *_) in zip(ring, ring[1:]))) / 2


def rings(geometry):
    """Outer and inner rings, dropping slivers under 3% of the feature's largest ring.

    The source carries thin disconnected strips along the Line of Control for Neelum; they are
    boundary artefacts at this scale and would stretch the map far to the east."""
    if geometry["type"] == "Polygon":
        all_rings = geometry["coordinates"]
    else:
        all_rings = [ring for poly in geometry["coordinates"] for ring in poly]
    largest = max(ring_area(r) for r in all_rings)
    return [r for r in all_rings if ring_area(r) >= 0.03 * largest]


def main(path, expected=None):
    with open(path, "rb") as source:
        digest = hashlib.sha256(source.read()).hexdigest()
    if expected is not None and digest != expected.lower():
        sys.exit(f"input SHA-256 {digest} does not match the expected {expected}; nothing written")
    with zipfile.ZipFile(path) as z:
        level3 = json.loads(z.read("pak_admin3.geojson"))
        level4 = json.loads(z.read("pak_admin4.geojson"))
    ajk3 = [f for f in level3["features"] if f["properties"]["adm1_name"] == "Azad Kashmir"]
    ajk4 = [f for f in level4["features"] if f["properties"]["adm1_name"] == "Azad Kashmir"]
    lons = [p[0] for f in ajk3 for r in rings(f["geometry"]) for p in r]
    lats = [p[1] for f in ajk3 for r in rings(f["geometry"]) for p in r]
    west, east, south, north = min(lons), max(lons), min(lats), max(lats)
    k = math.cos(math.radians((north + south) / 2))

    def project(lon, lat):
        return ((lon - west) * k * SCALE, (north - lat) * SCALE)

    def shape(feature):
        parts, xs, ys, area_x, area_y, area = [], [], [], 0.0, 0.0, 0.0
        for ring in rings(feature["geometry"]):
            pts = simplify([tuple(p[:2]) for p in ring], TOLERANCE_DEG)
            if len(pts) < 4:
                continue
            flat = [project(*p) for p in pts]
            xs += [x for x, _ in flat]
            ys += [y for _, y in flat]
            parts.append("M" + "L".join(f"{x:.1f},{y:.1f}" for x, y in flat[:-1]) + "Z")
            for (x0, y0), (x1, y1) in zip(flat, flat[1:]):
                c = x0 * y1 - x1 * y0
                area += c
                area_x += (x0 + x1) * c
                area_y += (y0 + y1) * c
        cx, cy = (area_x / (3 * area), area_y / (3 * area)) if area else (0, 0)
        box = [round(min(xs), 1), round(min(ys), 1), round(max(xs) - min(xs), 1), round(max(ys) - min(ys), 1)]
        return "".join(parts), [round(cx, 1), round(cy, 1)], box

    districts = []
    for f in sorted(ajk3, key=lambda f: f["properties"]["adm3_name"]):
        name = DISTRICTS[f["properties"]["adm3_name"]]
        d, centroid, box = shape(f)
        districts.append({"name": name, "source": f["properties"]["adm3_name"], "d": d, "centroid": centroid, "box": box})
    tehsils = []
    for f in sorted(ajk4, key=lambda f: (f["properties"]["adm3_name"], f["properties"]["adm4_name"])):
        p = f["properties"]
        d, centroid, box = shape(f)
        tehsils.append({
            "district": DISTRICTS[p["adm3_name"]],
            "name": TEHSILS.get(p["adm4_name"], p["adm4_name"]),
            "source": p["adm4_name"],
            "d": d,
            "centroid": centroid,
            "box": box,
        })
    width = round((east - west) * k * SCALE, 1)
    height = round((north - south) * SCALE, 1)
    body = json.dumps({"width": width, "height": height, "districts": districts, "tehsils": tehsils}, separators=(",", ":"))
    with open(OUT, "w", encoding="utf-8") as out:
        out.write(
            "// Generated by scripts/generate-ajk-map.py. Do not edit by hand.\n"
            "// Boundaries: OCHA Pakistan COD-AB (Humanitarian Data Exchange, cod-ab-pak), CC BY-IGO.\n"
            "// Simplified and projected to SVG units; bundled so the map works fully offline.\n"
            f"// Input: {os.path.basename(path)}, SHA-256 {digest}.\n"
            "export type MapShape = { name: string; source: string; d: string; centroid: [number, number]; box: [number, number, number, number] };\n"
            "export type TehsilShape = MapShape & { district: string };\n"
            "export const ajkMapAttribution = \"Boundaries: OCHA Pakistan COD-AB via HDX (CC BY-IGO), simplified\";\n"
            f"export const ajkMap: {{ width: number; height: number; districts: MapShape[]; tehsils: TehsilShape[] }} = {body};\n"
        )
    print(f"wrote {OUT}: {len(districts)} districts, {len(tehsils)} tehsils, {len(body)} bytes, input SHA-256 {digest}")


if __name__ == "__main__":
    args = sys.argv[1:]
    if len(args) == 3 and args[1] == "--sha256":
        main(args[0], args[2])
    elif len(args) == 1:
        main(args[0])
    else:
        sys.exit("usage: generate-ajk-map.py pak_admin_boundaries.geojson.zip [--sha256 HEX]")
