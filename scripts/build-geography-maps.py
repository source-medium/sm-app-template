"""Build local SVG paths from reviewed Natural Earth 5.1.1 archives.

Maintainer-only: uv run --no-project --with pyshp python scripts/build-geography-maps.py /path/to/archives
Download ne_110m_admin_{0_countries,1_states_provinces}.zip from the source URLs in assets/provenance.json.
No network, geometry dependencies, geocoding or filesystem access in the runtime app.
"""
import gzip
import hashlib
import json
from math import asin, cos, radians, sin, sqrt
from pathlib import Path
import sys
import zipfile
import shapefile

OUTPUT = Path(__file__).resolve().parents[1] / "src/features/geography/assets"
WIDTH = 720  # SVG units across; the height follows the projected shape, never a fixed box.
PADDING = 4  # Room for boundary strokes at the edges.
# Equal-area projections, so a destination's size on the map is its size on the ground:
# Equal Earth for the world (Šavrič, Patterson and Jenny, 2018) and, for the United States,
# the USGS Albers conic with Alaska and Hawaii insets laid out as d3-geo's geoAlbersUsa does.
PROJECTION = {
    "countries": "Equal Earth, central meridian 0; Antarctica omitted (no shipping destinations).",
    "us-states": "Albers equal-area conic (USGS parallels 29.5 and 45.5, central meridian 96W); Alaska (0.35 scale) and Hawaii insets laid out as d3-geo geoAlbersUsa.",
}
OMITTED = {"countries": {"AQ"}, "us-states": set()}


def equal_earth(lon, lat):
    a1, a2, a3, a4, m = 1.340264, -0.081106, 0.000893, 0.003796, sqrt(3) / 2
    theta = asin(m * sin(radians(lat)))
    t2 = theta * theta
    t6 = t2 * t2 * t2
    x = radians(lon) * cos(theta) / (m * (a1 + 3 * a2 * t2 + t6 * (7 * a3 + 9 * a4 * t2)))
    return x, -theta * (a1 + a2 * t2 + t6 * (a3 + a4 * t2))


def conic_equal_area(central_meridian, parallels, center, scale, offset):
    """d3-geo's conicEqualArea with rotate, center, scale and translate, y pointing down."""
    s0 = sin(radians(parallels[0]))
    n = (s0 + sin(radians(parallels[1]))) / 2
    c = 1 + s0 * (2 * n - s0)
    r0 = sqrt(c) / n

    def raw(lon, lat):
        lam = radians((lon - central_meridian + 180) % 360 - 180) * n
        r = sqrt(c - 2 * n * sin(radians(lat))) / n
        return r * sin(lam), r0 - r * cos(lam)

    cx, cy = raw(central_meridian + center[0], center[1])

    def project(lon, lat):
        x, y = raw(lon, lat)
        return offset[0] + scale * (x - cx), offset[1] - scale * (y - cy)

    return project


# geoAlbersUsa's composite at its default scale; fit() rescales the result uniformly.
K = 1070
LOWER_48 = conic_equal_area(-96, (29.5, 45.5), (-0.6, 38.7), K, (480, 250))
ALASKA = conic_equal_area(-154, (55, 65), (-2, 58.5), K * 0.35, (480 - 0.307 * K, 250 + 0.201 * K))
HAWAII = conic_equal_area(-157, (8, 18), (-3, 19.9), K, (480 - 0.205 * K, 250 + 0.212 * K))


def project(lon, lat, code, kind):
    if kind == "countries":
        return equal_earth(lon, lat)
    return {"AK": ALASKA, "HI": HAWAII}.get(code, LOWER_48)(lon, lat)


def fit(rings_by_code):
    """Scales every ring uniformly to WIDTH and moves it to a 0,0 origin, so the
    viewBox is the shape's own aspect ratio."""
    points = [point for rings in rings_by_code.values() for ring in rings for point in ring]
    left, top = min(x for x, _ in points), min(y for _, y in points)
    scale = (WIDTH - 2 * PADDING) / (max(x for x, _ in points) - left)
    height = round((max(y for _, y in points) - top) * scale + 2 * PADDING)
    paths = {
        code: "".join(
            "M" + "L".join(f"{(x - left) * scale + PADDING:.1f},{(y - top) * scale + PADDING:.1f}" for x, y in ring) + "Z"
            for ring in rings
        )
        for code, rings in rings_by_code.items()
    }
    return f"0 0 {WIDTH} {height}", paths


def build(directory):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    provenance = []
    for kind, filename in [("countries", "ne_110m_admin_0_countries"), ("us-states", "ne_110m_admin_1_states_provinces")]:
        archive = directory / (filename + ".zip")
        rings_by_code, crosswalk = {}, {}
        with zipfile.ZipFile(archive) as zipped:
            version_file = next(name for name in zipped.namelist() if "VERSION" in name)
            version = zipped.read(version_file).decode().strip()
            if version != "5.1.1":
                raise ValueError("New boundary version requires review")
            reader = shapefile.Reader(shp=zipped.open(filename + ".shp"), shx=zipped.open(filename + ".shx"), dbf=zipped.open(filename + ".dbf"))
            for record in reader.iterShapeRecords():
                values = record.record.as_dict()
                code = values["ISO_A2_EH"] if kind == "countries" else values["postal"]
                if len(code) != 2 or not code.isalpha() or code != code.upper() or code in OMITTED[kind]:
                    continue  # Unknown crosswalks are deliberately unmapped, not guessed.
                name = values["NAME_EN"] if kind == "countries" else values["name"]
                parts = list(record.shape.parts) + [len(record.shape.points)]
                rings = rings_by_code.setdefault(code, [])
                for start, end in zip(parts, parts[1:]):
                    rings.append([project(lon, lat, code, kind) for lon, lat in record.shape.points[start:end]])
                crosswalk[code] = name
        view_box, paths = fit(rings_by_code)
        geometry = json.dumps({"viewBox": view_box, "paths": paths}, separators=(",", ":")) + "\n"
        (OUTPUT / (kind + ".json")).write_text(geometry)
        (OUTPUT / (kind + "-codes.json")).write_text(json.dumps(crosswalk, indent=2, sort_keys=True) + "\n")
        provenance.append({"asset": kind + ".json", "source": "https://naturalearth.s3.amazonaws.com/110m_cultural/" + archive.name, "version": version, "license": "Public domain", "license_url": "https://www.naturalearthdata.com/about/terms-of-use/", "source_sha256": hashlib.sha256(archive.read_bytes()).hexdigest(), "asset_sha256": hashlib.sha256(geometry.encode()).hexdigest(), "gzip_bytes": len(gzip.compress(geometry.encode(), mtime=0)), "projection": PROJECTION[kind] + " Coordinates rounded to 0.1 SVG units.", "crosswalk": "ISO_A2_EH" if kind == "countries" else "postal where iso_a2=US", "codes": len(paths)})
    (OUTPUT / "provenance.json").write_text(json.dumps(provenance, indent=2) + "\n")
    print(json.dumps(provenance, indent=2))


if __name__ == "__main__":
    build(Path(sys.argv[1]))
