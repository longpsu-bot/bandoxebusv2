"""Cartographic overlays from OSM route membership, independent of bus matching."""
import argparse
from collections import defaultdict
import json

import osmium as osm
import shapely as sh

from build_corridor_review import DATA, ROOT, UTM, feature, project

PBF = ROOT / 'tmp/osm_hcm_network_20261220/vietnam-latest.osm.pbf'
RELATIONS = {13517488: 2, 14320206: 3}
SOUTHERN_MOTORWAY = 17366184
# Target label positions. Snap to a mapped carriageway, never edit road geometry.
LABELS = {
    2: [(106.649, 10.852), (106.696, 10.729), (106.592, 10.793), (106.792, 10.802)],
    3: [(106.661, 10.938), (106.520, 10.761), (106.834, 10.837), (106.774, 10.948)],
}
# Sở TT&TT TP.HCM, ttbc-hcm.gov.vn, bài về cầu Phú Định số 1019254.
# Label the planned crossing between the two mapped approaches. The point
# is a label anchor and is never included in ring membership or bus matching.
PHU_DINH = dict(type='Feature', geometry=dict(type='Point', coordinates=[106.61867, 10.71004]),
                properties=dict(ring=2, plannedName='Cầu Phú Định (quy hoạch)'))


def build(path):
    members = {}
    connector = set()
    for relation in osm.FileProcessor(str(path), osm.osm.RELATION).with_filter(osm.filter.IdFilter([*RELATIONS, SOUTHERN_MOTORWAY])):
        if relation.id == SOUTHERN_MOTORWAY:
            connector.update(member.ref for member in relation.members if member.type == 'w')
            continue
        ring = RELATIONS[relation.id]
        assert relation.tags.get('name:en') == f'HCMC Ring Road {ring}'
        for member in relation.members:
            if member.type == 'w':
                members[member.ref] = ring
    shapes = defaultdict(list)
    factory = osm.geom.WKBFactory()
    ways = (osm.FileProcessor(str(path)).with_locations('flex_mem')
            .with_filter(osm.filter.EntityFilter(osm.osm.WAY))
            .with_filter(osm.filter.IdFilter(list(set(members) | connector))))
    south = []
    for way in ways:
        # An access restriction is not proof of construction. Never mark a
        # merely proposed alignment as work in progress.
        pending = way.tags.get('highway') == 'construction'
        if way.tags.get('highway') == 'proposed':
            members.pop(way.id, None)
            continue
        geom = project(sh.from_wkb(factory.create_linestring(way)), UTM)
        if way.id not in members:
            if way.tags.get('highway') == 'motorway':
                south.append(geom)
            continue
        shapes[members[way.id], pending].append(geom)
    assert sum(map(len, shapes.values())) == len(members)
    features = []
    for (ring, pending), lines in sorted(shapes.items()):
        # line_merge stops at branch points and joins exact endpoints only.
        retained = []
        merged = sh.get_parts(sh.line_merge(sh.multilinestrings(lines)))
        for line in sorted(merged, key=lambda l: -l.length):
            # At small scales overlapping dashed strokes can look solid. Preserve
            # both carriageways in the file and draw the second at street scale.
            paired = pending and any(line.intersection(mask).length > line.length * .85 for mask in retained)
            if pending and not paired:
                retained.append(line.buffer(70))
            features.append(feature(sh.simplify(line, 0.7), ring=ring, pending=pending, paired=paired))
            if pending and not paired and line.length > 1000:
                mark = line.interpolate(0.5, normalized=True)
                features.append(feature(mark, ring=ring, works=True, min=9 if line.length > 5000 else 11))
    for line in sh.get_parts(sh.line_merge(sh.multilinestrings(south))):
        features.append(feature(sh.simplify(line, 1), connector=True))
    marker = sh.get_point(sh.shortest_line(project(sh.Point(106.72,10.65), UTM), sh.multilinestrings(south)), -1)
    features.append(feature(marker, n='Cao tốc Bến Lức – Long Thành'))
    for ring, targets in LABELS.items():
        roads = sh.multilinestrings(shapes[ring, False])
        for priority, target in enumerate(targets):
            pt = project(sh.Point(target), UTM)
            mark = sh.get_point(sh.shortest_line(pt, roads), -1)
            assert pt.distance(mark) < 4000
            features.append(feature(mark, ring=ring, priority=priority))
    features.append(PHU_DINH)
    payload = dict(type='FeatureCollection', features=features, members=members, relations=RELATIONS)
    (DATA / 'rings.json').write_text(json.dumps(payload, separators=(',', ':')), encoding='utf-8')
    print(len(members), 'ways;', len(features), 'display features')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--pbf', type=str, default=str(PBF))
    build(cli.parse_args().pbf)
