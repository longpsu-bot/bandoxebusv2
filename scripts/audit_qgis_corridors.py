"""Screen every packaged main road, structure portal and bus stroke in QGIS."""
import argparse
from collections import Counter, defaultdict
import csv
import json
from corridor_snapshot import corridor_routes
from math import cos, hypot, radians
from pathlib import Path

from qgis.core import (
    QgsApplication, QgsCoordinateReferenceSystem, QgsCoordinateTransform,
    QgsFeature, QgsGeometry, QgsPointXY, QgsProject, QgsRectangle, QgsSpatialIndex,
)
from prepare_qgis_render import line

ALIGN = cos(radians(24))


def point_rect(p, radius):
    return QgsRectangle(p.x()-radius, p.y()-radius, p.x()+radius, p.y()+radius)


def tangent(geometry, station, length, radius):
    p = geometry.interpolate(max(0, station-radius)).asPoint()
    q = geometry.interpolate(min(length, station+radius)).asPoint()
    return q.x()-p.x(), q.y()-p.y()


def aligned(a, b):
    return abs(a[0]*b[0]+a[1]*b[1]) >= ALIGN * hypot(*a) * hypot(*b) > 0


def passage_fit(stroke, variants):
    """Recheck a flagged stroke against each pass, even on a self-crossing route.

    Compare ordered, one-metre densified sections. This supplemental distance
    never suppresses a heading warning and is not used to assign service.
    """
    best = (float('inf'), '', 0, 0)
    first, last = stroke.interpolate(0), stroke.interpolate(stroke.length())
    dense = stroke.densifyByDistance(1)
    for route, size, bounds, key in variants:
        if not bounds.intersects(point_rect(first.asPoint(), 30)):
            continue
        start, end = [], []
        offset = 0.
        points = route.asPolyline()
        for a,b in zip(points, points[1:]):
            length = a.distance(b)
            if length == 0:
                continue
            leg = QgsGeometry.fromPolylineXY([a,b])
            for point, choices in [(first,start), (last,end)]:
                if leg.distance(point) < 30:
                    choices.append(offset + leg.lineLocatePoint(point))
            offset += length
        for x in set(start):
            for y in set(end):
                if not .55*stroke.length() <= abs(x-y) <= 2*stroke.length()+12:
                    continue
                part = route.constGet().curveSubstring(min(x,y),max(x,y))
                segment = QgsGeometry(part if y>x else part.reversed()).densifyByDistance(1)
                error = dense.frechetDistance(segment)
                if error >= 0:
                    best = min(best, (error, key, x, y))
    distance, key, start, end = best
    return f'{key} {start:.0f}-{end:.0f} m, Frechet {distance:.1f} m' if key else 'no nearby passage'


def audit(data, network, writer):
    crs = QgsCoordinateTransform(QgsCoordinateReferenceSystem('EPSG:4326'),
                                 QgsCoordinateReferenceSystem('EPSG:32648'), QgsProject.instance())
    inverse = QgsCoordinateTransform(crs.destinationCrs(), crs.sourceCrs(), QgsProject.instance())
    stats = Counter()

    def report(category, name, p, details):
        p = inverse.transform(QgsPointXY(p))
        writer.writerow((category, name, round(p.x(), 6), round(p.y(), 6), details))
        stats[category] += 1

    roads = [(f['properties'], f['geometry']['coordinates']) for f in data['features']
             if f['properties']['state'] == 'base' and f['properties']['rank'] <= 2]
    road_geoms, endpoints = [], defaultdict(list)
    road_index, end_index = QgsSpatialIndex(), QgsSpatialIndex()
    ends = []
    for index, (props, coords) in enumerate(roads):
        geom = line(coords)
        geom.transform(crs)
        road_geoms.append(geom)
        feature = QgsFeature(index)
        feature.setGeometry(geom)
        road_index.addFeature(feature)
        stats['main_pieces'] += 1
        if props['bridge'] or props['tunnel'] or props['layer'] != 0:
            stats['structure_pieces'] += 1
        xy = geom.asPolyline()
        for side, loc in enumerate((xy[0], xy[-1])):
            endpoints[tuple(coords[-side])].append((index, side))
            end_index.addFeature(len(ends), point_rect(loc, 0))
            ends.append(loc)
    owners = set()
    for i, geom in enumerate(road_geoms):
        props, coords = roads[i]
        grade = -1 if props['tunnel'] else props['layer'] or int(props['bridge'])
        if grade == 0:
            continue
        for side, point in enumerate(geom.asPolyline()[::len(coords)-1]):
            stats['structure_ends'] += 1
            if len(endpoints[tuple(coords[-side])]) > 1:
                stats['exact_structure_ends'] += 1
                continue
            # Flag nearby geometries with missing shared nodes, without
            # guessing whether this is a real break or a parallel ramp.
            names = {props['n'], props.get('axis'), props['ref']} - {None, ''}
            direction = tangent(geom, geom.length() * side, geom.length(), 6)
            for j in end_index.intersects(point_rect(point, 12)):
                other = j // 2
                if i == other or (i, other) in owners:
                    continue
                q = ends[j]
                peer = roads[other][0]
                distance = point.distance(q)
                if not .15 < distance <= 12 or not names.intersection((peer['n'], peer.get('axis'), peer['ref'])):
                    continue
                other_geom = road_geoms[other]
                outgoing = (q.x()-point.x(), q.y()-point.y())
                # A short clipped bridge can see its own approach behind it.
                # A gap must lie beyond both tips, never back along the deck.
                approach = tangent(other_geom, other_geom.length()*(j%2), other_geom.length(), 6)
                if ((direction[0]*outgoing[0]+direction[1]*outgoing[1]) * (2*side-1) <= 0 or
                        (approach[0]*outgoing[0]+approach[1]*outgoing[1]) * (2*(j%2)-1) >= 0):
                    continue
                if aligned(direction, outgoing) and aligned(approach, outgoing):
                    report('near_portal', props['n'], point, f'{distance:.1f} m; {peer["n"]}')
                    owners.update(((i, other), (other, i)))
        for j in road_index.intersects(geom.boundingBox()):
            if j == i:
                continue
            peer = roads[j][0]
            other_grade = -1 if peer['tunnel'] else peer['layer'] or int(peer['bridge'])
            if grade == other_grade or (other_grade != 0 and j < i):
                continue
            if geom.crosses(road_geoms[j]):
                stats['grade_crossings'] += 1

    routes = defaultdict(list)
    for route in network['routes']:
        for variant in route['variants']:
            if len(variant['coords']) < 2:
                continue
            geom = line(variant['coords'])
            geom.transform(crs)
            if geom.length() > 0:
                routes[route['code']].append((geom, geom.length(), geom.boundingBox(), variant['key']))
    # Check both derived layers in the same CRS. Only intervals carrying
    # verified route IDs enter the per-code audit.
    for key in ('overview', 'displayJoins'):
        for f in data.get(key, []):
            geom = line(f['geometry']['coordinates'])
            geom.transform(crs)
            if geom.isEmpty() or geom.length() <= 0 or not geom.isGeosValid():
                raise ValueError(f'Invalid geometry in {key}')
            stats[key] += 1
            if f['properties'].get('roundabout'):
                stats['roundabout_joins'] += 1
    linked = [f for f in data.get('displayJoins', []) if f['properties'].get('codes')]
    stats['joins_with_codes'] = len(linked)
    for f in data['strokes'] + linked:
        props, coords = f['properties'], f['geometry']['coordinates']
        geom = line(coords)
        geom.transform(crs)
        length = geom.length()
        if length <= 0:
            raise ValueError('Empty bus stroke')
        codes = props['codes'].split('|')
        if len(set(codes)) != props['count'] or not all(c in routes for c in codes):
            raise ValueError('Invalid route codes on a stroke')
        stats['bus_strokes'] += 1
        divisions = max(3, int(length/25) + 1)
        samples = []
        for i in range(divisions):
            station = (i+.5)*length/divisions
            p = geom.interpolate(station)
            samples.append((p, point_rect(p.asPoint(), 20), tangent(geom, station, length, 7)))
        for code in codes:
            failures = []
            for p, box, heading in samples:
                if not any(bounds.intersects(box) and other.distance(p) <= 20
                           and aligned(heading, tangent(other, other.lineLocatePoint(p), size, 7))
                           for other, size, bounds, _ in routes[code]):
                    failures.append(p)
            stats['bus_code_samples'] += len(samples)
            if length >= 18 and len(failures) > len(samples)/2:
                report('review_bus_match', code, failures[len(failures)//2].asPoint(),
                       f'{len(failures)}/{len(samples)} samples outside heading or distance; {length:.1f} m; ' + passage_fit(geom, routes[code]))
    return stats


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('road_package', type=Path)
    parser.add_argument('network', type=Path)
    parser.add_argument('csv_output', type=Path)
    args = parser.parse_args()
    app = QgsApplication([], False)
    app.initQgis()
    with args.csv_output.open('x', encoding='utf-8-sig', newline='') as stream:
        writer = csv.writer(stream)
        writer.writerow(('kiem_tra', 'ten_hoac_ma', 'kinh_do', 'vi_do', 'chi_tiet'))
        data = json.loads(args.road_package.read_bytes())
        stats = audit(data, corridor_routes(data, json.loads(args.network.read_bytes())), writer)
    print(json.dumps(stats, ensure_ascii=False))
    app.exitQgis()
