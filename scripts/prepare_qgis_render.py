"""Prepare MapLibre line geometry using the QGIS Python runtime."""
import argparse
from collections import Counter, defaultdict
import json
from corridor_snapshot import corridor_routes
from math import cos, hypot, radians
from pathlib import Path

from qgis.core import (
    QgsApplication, QgsCoordinateReferenceSystem, QgsCoordinateTransform,
    QgsFeature, QgsGeometry, QgsLineString, QgsPoint, QgsPointXY, QgsProject, QgsRectangle, QgsSpatialIndex,
)


def line(points):
    return QgsGeometry(QgsLineString([QgsPoint(x, y) for x, y in points]))


def close_bus_gaps(data, network, metric, reverse):
    """Fill short breaks only on a mapped carriageway with route evidence."""
    roads = QgsSpatialIndex()
    road_lines = {}
    for index, row in enumerate(data['features']):
        p = row['properties']
        if p['state'] == 'base' and p['rank'] in (1, 2) and not p['link']:
            geom = metric(row['geometry']['coordinates'])
            feature = QgsFeature(index)
            feature.setGeometry(geom)
            roads.addFeature(feature)
            road_lines[index] = geom
    strokes = data['strokes']
    stroke_index, end_index = QgsSpatialIndex(), QgsSpatialIndex()
    ends, degrees = [], Counter()
    for index, row in enumerate(strokes):
        geom = metric(row['geometry']['coordinates'])
        feature = QgsFeature(index)
        feature.setGeometry(geom)
        stroke_index.addFeature(feature)
        for side in (0, 1):
            length = geom.length()
            loc = geom.interpolate(length*side).asPoint()
            near = geom.interpolate(max(0, length-4) if side else min(4, length)).asPoint()
            point_box = QgsRectangle(loc, loc)
            end_index.addFeature(len(ends), point_box)
            ends.append((index, loc, near))
            degrees[tuple(loc)] += 1
    routes = defaultdict(list)
    for route in network['routes']:
        for variant in route['variants']:
            if len(variant['coords']) > 1:
                routes[route['code']].append(metric(variant['coords']))

    def same_heading(vec, along):
        return vec[0]*along[0] + vec[1]*along[1] > cos(radians(24))*hypot(*vec)*hypot(*along) > 0

    def box(point, margin):
        return QgsRectangle(point.x()-margin, point.y()-margin, point.x()+margin, point.y()+margin)

    stroke_lines = [metric(row['geometry']['coordinates']) for row in strokes]

    def follows(trace, samples, first, last, length):
        distance = abs(trace.lineLocatePoint(first)-trace.lineLocatePoint(last))
        return abs(distance-length) <= 2.5 and all(trace.distance(p) <= 12 for p in samples)

    repairs, used = [], set()
    for i, (index, a, inner_a) in enumerate(ends):
        props = strokes[index]['properties']
        if props['rank'] == 0 or degrees[tuple(a)] != 1 or i in used:
            continue
        for j in end_index.intersects(box(a, 10)):
            other, b, inner_b = ends[j]
            delta = (b.x()-a.x(), b.y()-a.y())
            length = hypot(*delta)
            if j <= i or j in used or index == other or not 1 <= length <= 10 or degrees[tuple(b)] != 1:
                continue
            peer = strokes[other]['properties']
            if (props['rank'], props.get('below', False), props['codes']) != (
                    peer['rank'], peer.get('below', False), peer['codes']):
                continue
            if not same_heading(delta, (a.x()-inner_a.x(), a.y()-inner_a.y())) or not same_heading(
                    delta, (inner_b.x()-b.x(), inner_b.y()-b.y())):
                continue
            points = [QgsGeometry.fromPointXY(p) for p in (a, b, inner_a, inner_b)]
            candidates = []
            for k in roads.intersects(box(a, 1.1)):
                p = data['features'][k]['properties']
                geom = road_lines[k]
                if bool(p['tunnel'] or p['layer'] < 0) != props.get('below', False):
                    continue
                if max(geom.distance(pt) for pt in points) > 1.1:
                    continue
                lo, hi = sorted(geom.lineLocatePoint(pt) for pt in points[:2])
                if abs(hi-lo-length) < 1:
                    candidates.append(QgsGeometry(geom.constGet().curveSubstring(lo, hi)))
            if len(candidates) != 1:
                continue
            section = candidates[0]
            samples = [section.interpolate(section.length()*fraction) for fraction in (.2, .5, .8)]
            # Do not add a second stroke where another colour already exists.
            if any(any(stroke_lines[k].distance(point) <= .8
                    for k in stroke_index.intersects(box(point.asPoint(), .8))) for point in samples):
                continue
            # A single original variant must follow the entire interval.
            if not all(any(follows(trace, samples, points[0], points[1], length)
                           for trace in routes[code]) for code in props['codes'].split('|')):
                continue
            section.transform(reverse)
            coords = json.loads(section.asJson(7))['coordinates']
            # Retain the exact rendered endpoints at the rounding boundary.
            source_a = strokes[index]['geometry']['coordinates'][-(i%2)]
            source_b = strokes[other]['geometry']['coordinates'][-(j%2)]
            if metric([coords[0], source_b]).length() < metric([coords[0], source_a]).length():
                coords.reverse()
            coords[0], coords[-1] = source_a, source_b
            repairs.append(dict(type='Feature', geometry=dict(type='LineString', coordinates=coords),
                                properties=dict(props)))
            used.update((i, j))
            break
    data['strokes'].extend(repairs)
    return len(repairs)


def prepare(data, network=None):
    features = data['features']
    context = QgsProject.instance()
    forward = QgsCoordinateTransform(QgsCoordinateReferenceSystem('EPSG:4326'),
                                     QgsCoordinateReferenceSystem('EPSG:32648'), context)
    reverse = QgsCoordinateTransform(forward.destinationCrs(), forward.sourceCrs(), context)

    def metric(points):
        projected = [forward.transform(QgsPointXY(x, y)) for x, y in points]
        return line([(p.x(), p.y()) for p in projected])

    through, used = [], set()
    for path in data['axisPaths']:
        pieces = []
        for ref in path:
            index = abs(ref) - 1
            if index in used:
                raise ValueError(f'Repeated road piece {index}')
            used.add(index)
            row = features[index]
            row['properties']['stitched'] = True
            pieces.append(row['geometry']['coordinates'][::1 if ref > 0 else -1])
        if any(a[-1] != b[0] for a, b in zip(pieces, pieces[1:])):
            raise ValueError(f'Disconnected path {path}')
        # Follow the reviewed order even when the path revisits a node.
        # An unordered dissolve would split a path at that node.
        joined = QgsLineString()
        for points in pieces:
            joined.append(QgsLineString([QgsPoint(x, y) for x, y in points]))
        merged = QgsGeometry(joined)
        if merged.isEmpty() or merged.length() <= 0:
            raise ValueError(f'Empty path {path}')
        through.append(dict(type='Feature', geometry=json.loads(merged.asJson(6)),
                            properties=dict(state='through', rank=row['properties']['rank'], layer=0, link=False)))
    data['throughRoads'] = through

    # The matcher records the grade of the actual source edge it followed.
    # QGIS cuts at those measures without reassigning service by proximity.
    ordered = []
    classified = 0
    for row in data['strokes']:
        properties = row['properties']
        ranges = properties.pop('underRanges', ())
        if not ranges:
            ordered.append(row)
            continue
        original = metric(row['geometry']['coordinates'])
        curve = original.constGet()
        length = curve.length()
        classified += 1
        start = 0.
        cuts = []
        for a, b in ranges:
            if not start <= a < b <= 1:
                raise ValueError(f'Invalid grade interval {a, b}')
            cuts.extend(((start, a, False), (a, b, True)))
            start = b
        cuts.append((start, 1., False))
        for a, b, below in cuts:
            if a == b:
                continue
            part = QgsGeometry(curve.curveSubstring(a * length, b * length))
            part.transform(reverse)
            geometry = json.loads(part.asJson(7))
            if len({tuple(point) for point in geometry['coordinates']}) > 1:
                ordered.append(dict(row, geometry=geometry, properties=dict(properties, below=below)))
    data['strokes'] = ordered
    print(f'QGIS prepared {len(through)} road paths and classified {classified} bus strokes at tunnels')
    if network is not None:
        print(f'QGIS repaired {close_bus_gaps(data, network, metric, reverse)} short bus gaps')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--network', type=Path, default=Path(__file__).resolve().parents[1] / 'public/data/network.json')
    args = parser.parse_args()
    if args.source.resolve() == args.output.resolve():
        parser.error('Use a separate output file')
    app = QgsApplication([], False)
    app.initQgis()
    data = json.loads(args.source.read_bytes())
    prepare(data, corridor_routes(data, json.loads(args.network.read_bytes())))
    with args.output.open('x', encoding='utf-8') as writer:
        json.dump(data, writer, ensure_ascii=False, separators=(',', ':'))
    app.exitQgis()
