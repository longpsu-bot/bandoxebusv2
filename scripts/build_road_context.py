"""Rasterize regional street patterns for the small-scale corridor map."""
from pathlib import Path

import numpy as np
import pyogrio
import shapely as sh
from PIL import Image, ImageDraw, ImageFilter
from pyproj import Transformer


ROOT = Path(__file__).resolve().parents[2]
BOUNDS = (105.75, 9.90, 108.05, 11.85)
WIDTH = 4096


def build():
    mercator = Transformer.from_crs(4326, 3857, always_xy=True)
    west, south = mercator.transform(*BOUNDS[:2])
    east, north = mercator.transform(*BOUNDS[2:])
    scale = WIDTH / (east - west)
    height = round((north - south) * scale)
    streets = Image.new('L', (WIDTH, height))
    draw = ImageDraw.Draw(streets)
    roads = pyogrio.read_dataframe(
        ROOT / 'Data base package/vietnam.gpkg', layer='gis_osm_roads_free',
        columns=['fclass'], bbox=BOUNDS,
        where="fclass IN ('residential','unclassified','living_street','tertiary','secondary','primary','trunk','motorway')",
    ).to_crs(3857)
    # Land texture depicts relative street density, including outside the city.
    for rank, group in roads.groupby('fclass'):
        lines = sh.get_parts(group.geometry.to_numpy())
        points, indices = sh.get_coordinates(lines, return_index=True)
        pixels = (points - [west, north]) * [scale, -scale]
        for xy in np.split(pixels, np.flatnonzero(np.diff(indices)) + 1):
            draw.line(xy.ravel().tolist(), fill=145 if rank in ('trunk', 'motorway', 'primary') else 86)
    soft = streets.filter(ImageFilter.GaussianBlur(9))
    tone = np.minimum(255, np.asarray(streets) * 0.6 + np.asarray(soft) * 1.45)
    # Fade the edges of the extract into the surrounding basemap.
    for axis, size in enumerate((height, WIDTH)):
        distance = np.minimum(np.arange(size), np.arange(size)[::-1])
        tone *= np.minimum(1, distance / 320).reshape((-1, 1) if axis == 0 else (1, -1))
    texture = Image.new('RGBA', streets.size, (124, 166, 182, 0))
    texture.putalpha(Image.fromarray(tone.astype(np.uint8)))
    texture.save(ROOT / 'WebGIS_XeBuyt/public/data/road-context.webp', lossless=True)


if __name__ == '__main__':
    build()
