"""Regression checks for junction topology and the packaged review layer."""
from collections import Counter, defaultdict
import json
from corridor_snapshot import corridor_routes

import numpy as np
import shapely as sh

from build_corridor_review import (DATA, MIN_GAP, UTM, WGS, align_bridge_ranks, assess, bus_bands,
                                   chains, complete_boundary_decks, feature, group_parallel,
                                   itinerary_joins, project)
from audit_axis_strokes import THROUGH, coincident_strokes, hong_bang, load_strokes, review_file
from axis_strokes import Roads, carriageways, intervals, paint, restore_stop_runs, trace_samples


first = sh.LineString([(0, 0), (100, 0)])
second = sh.LineString([(100, 0), (200, 0)])
assert len(list(chains([(1, 2, first, 'a'), (2, 3, second, 'b')]))) == 1
assert len(list(chains([(1, 2, first, 'a'), (2, 3, second, 'b')], {2}))) == 2
assert len(list(chains([(1, 2, first, 'a'), (4, 3, second, 'b')]))) == 2
displaced = sh.LineString([(101, 0), (200, 0)])
assert len(list(chains([(1, 2, first, 'a'), (2, 3, displaced, 'b')]))) == 2

origin = project(sh.Point(106.7, 10.8), UTM)
x, y = origin.x, origin.y
road = sh.LineString([(x - 200, y), (x + 200, y)])
edge = dict(line=road, rank=1, name='QL thử', ref='QL thử', layer=0, bridge=False,
            tunnel=False, nodes=(1, 2), link=False, restriction=False, id='a', way='a')
city = road.buffer(250)


def classify(trace, edges):
    coords = list(project(sh.LineString(trace), WGS).coords)
    network = {'routes': [{'code': '01', 'variants': [{'coords': coords}]}]}
    return assess(edges, network, city)[1]


crossing = classify([(x, y - 100), (x, y + 100)], [edge])
assert crossing['gap'] == 400 and crossing['bus'] == 0
aligned = [(x + dx, y + 8) for dx in (-215, -115, -15, 85, 215)]
assert classify(aligned, [edge])['bus'] == 400
bridge = dict(edge, id='b', way='b', nodes=(3, 4), line=sh.offset_curve(road, 9), bridge=True, layer=1)
stacked = classify(aligned, [edge, bridge])
assert stacked['unclear'] > 750 and stacked['bus'] == 0
assert classify(aligned, [dict(edge, restriction=True)])['bus'] == 0
assert classify(aligned, [dict(edge, conditional=True)])['bus'] == 0

# A long straight run is still part of the itinerary, but a crossing, a
# neighbouring road or a flyover cannot claim its beltway emphasis.
def ranks(trace, roads, members):
    coords = list(project(sh.LineString(trace), WGS).coords)
    network = {'routes': [{'code': '01', 'variants': [{'key': 'A', 'coords': coords}]}]}
    band = bus_bands(roads, network, members)['01'][0]
    return band['runs']


straight = [(x - 195, y), (x + 195, y)]
side = dict(edge, id='c', way='c', line=sh.offset_curve(road, 15))
assert ranks(straight, [edge, side], {'c': 2}) == [[0, 1]]
assert ranks(straight, [edge, side], {'a': 2}) == [[0, 0]]
assert ranks(straight, [edge, bridge], {'a': 2}) == [[0, 3]]
assert ranks(straight, [dict(edge, direction=1), dict(bridge, direction=1)], {'a': 2}) == [[0, 3]]
assert ranks(straight, [dict(edge, direction=1), dict(bridge, direction=1)], {'a': 2, 'b': 2}) == [[0, 0]]
assert ranks(straight, [dict(edge, conditional=True)], {}) == [[0, 1]]
assert ranks([(x, y - 100), (x, y + 100)], [edge], {'a': 2}) == [[0, 3]]

# A bus-restricted carriageway must never be selected. Only an eligible lane
# on this same bridge in the correct direction may carry the main stroke.
blocked = dict(edge, bridge=True, layer=1, direction=1, restriction=True)
open_lane = dict(bridge, layer=2, direction=1)
assert ranks(straight, [blocked, open_lane], {}) == [[0, 1]]
assert ranks(straight[::-1], [blocked, open_lane], {}) == [[0, 3]]
assert ranks(straight, [blocked, dict(open_lane, name='Cầu bên')], {}) == [[0, 3]]

# Trường Sơn: a lower-class flyover shadows only the middle of an
# uninterrupted, directed street. A branch, a tie and a crossing do not
# justify assigning the bus to the ground street.
through = dict(edge, direction=1, rank=2)
over = dict(bridge, direction=1, name='Nhánh trên', rank=4,
            line=sh.LineString([(x-105, y+8), (x+105, y+8)]))
straight_run = [(x + d, y+1) for d in (-185, -110, 0, 110, 185)]
assert ranks(straight_run, [through, over], {}) == [[0, 2]]
for changes in ({'direction': -1}, {'conditional': True}, {'restriction': True},
                {'link': True}, {'side_lane': True}):
    result = ranks(straight_run, [dict(through, **changes), over], {})
    assert result in ([[0, 3]], [[0, 2], [1, 3], [3, 2]]), (changes, result)
for other in (dict(over, link=True), dict(over, line=sh.offset_curve(over['line'], -6))):
    assert [1, 3] in ranks(straight_run, [through, other], {})
adjacent = dict(side, direction=1, line=sh.offset_curve(road, 4))
assert [1, 3] in ranks(straight_run, [through, over, adjacent], {})
assert ranks([(x, y-100), (x, y+100)], [through, over], {}) == [[0, 3]]

# A short visit to an off-axis stop must not create a gap. A similar-looking
# turn without that stop, or a long excursion, must not be filled in.
def stop_visit(height, has_stop, radius=5):
    index = Roads(list(carriageways([dict(edge, direction=1)], {})))
    path = np.array([[-100, 0], [-radius, 0], [0, height], [radius, 0], [100, 0]]) + (x, y)
    xy, unit, step, ids = trace_samples(path)
    rank = np.array([1, 3, 3, 1])[ids]
    stops = sh.STRtree([sh.Point(x, y + height)] if has_stop else [])
    covered = defaultdict(list)
    intervals(index, xy, unit, step, rank, '01', covered, stops)
    return len(covered[0, '01'])


assert stop_visit(20, True) == 1
assert stop_visit(20, False) == 2
assert stop_visit(100, True) == 2
assert stop_visit(10, True, 10) == 1
assert stop_visit(10, False, 10) == 2
assert stop_visit(20, True, 10) == 2

# Overlapping variants of the same route must not widen the stroke, even
# when one variant starts or ends in the middle of a shared section.
index = Roads(list(carriageways([dict(edge, direction=0)], {})))
spans = {(0, '01'): [(0, 300), (0, 400), (100, 200)], (0, '02'): [(150, 250)]}
sample = list(paint(index, spans, feature))
assert [(f['properties']['codes'], f['properties']['count']) for f in sample] == [
    ('01', 1), ('01|02', 2), ('01', 1)]


def service_at_stop(offset, codes, has_stop=True):
    index = Roads(list(carriageways([dict(edge, direction=1)], {})))
    trace = np.array([[-195, 0], [-150, 0], [-80, offset], [80, offset], [150, 0], [195, 0]]) + (x, y)
    xy, unit, step, ids = trace_samples(trace)
    stops = sh.STRtree([sh.Point(x, y+offset)] if has_stop else [])
    pending, covered = defaultdict(list), defaultdict(list)
    for code in codes:
        rank = np.array([1, 3, 3, 3, 1])[ids]
        matched = intervals(index, xy, unit, step, rank, code, covered, stops, pending)
    restore_stop_runs(index, pending, covered)
    return matched.all()


assert service_at_stop(8, ['01'])
assert not service_at_stop(8, ['01'], False)
assert not service_at_stop(19, ['01', '01', '02'])
assert service_at_stop(19, ['01', '02', '03'])
assert not service_at_stop(25, ['01', '02', '03'])
assert not service_at_stop(32, ['01', '02', '03'])

# A main road continues over a differently named bridge above a service street.
# Both approaches must connect to the bridge by actual OSM endpoint IDs.
def straight_edge(start, end, nodes, **props):
    return dict(edge, line=sh.LineString([(x + start, y), (x + end, y)]), nodes=nodes, **props)


west = straight_edge(-200, -100, (1, 2))
east = straight_edge(100, 200, (4, 5))
deck = straight_edge(-100, 100, (2, 4), name='Cầu thử', ref='', layer=1, bridge=True)
under = dict(deck, line=sh.offset_curve(deck['line'], 9), rank=4, layer=0, bridge=False, nodes=(6, 7))
across = [(x + d, y) for d in (-190, -100, 0, 100, 190)]
roads = [west, deck, east, under]

# A lower-class bridge in the middle of a primary street inherits the
# approaches only if their names, endpoint IDs and directions agree.
for changes, expected in [({}, 2), ({'name': 'Khác'}, 3), ({'nodes': (6, 5)}, 3),
                          ({'direction': -1}, 3), ({'restriction': True}, 3)]:
    link = dict(deck, direction=1, rank=3)
    approach = dict(east, direction=1, rank=2)
    align_bridge_ranks([dict(west, direction=1, rank=2), link, dict(approach, **changes)])
    assert link['rank'] == expected

# A distant parallel through lane must not pull the bus off its own track.
near_lane = dict(edge, direction=1)
far_lane = dict(side, direction=1, lane_priority=1, nodes=(7, 8))
index = Roads(list(carriageways([near_lane, far_lane], {})))
samples, vectors, _, _ = trace_samples(np.array(straight))
chosen = index.project(samples, vectors, np.ones(len(samples)))[0]
assert np.all(chosen == 0)

# Two stops on the surface street support a consistent lane choice alongside
# a merged underpass. One stop or a different axis cannot move the trace.
def surface_choice(stops, axis='A', layer=0):
    ramp = dict(near_lane, axis_id='A', line=sh.LineString([(x-200,y), (x+190,y)]), nodes=(1,2))
    portal = dict(near_lane, axis_id='A', line=sh.LineString([(x+190,y), (x+200,y)]), nodes=(2,3),
                  assigned=True, tunnel=True, layer=-1, name='Hầm')
    surface = dict(near_lane, axis_id=axis, line=sh.offset_curve(road, 9), nodes=(4,5), layer=layer)
    index = Roads(list(carriageways([ramp, portal, surface], {})))
    return index.project(np.array([[x,y+2]]), np.array([[1.,0.]]), np.ones(1), sh.STRtree(stops))[0][0]

pair = [sh.Point(x-100,y+9), sh.Point(x+100,y+9)]
assert surface_choice(pair) == 1
assert surface_choice(pair[:1]) == surface_choice(pair, 'B') == surface_choice(pair, layer=1) == 0

# A neighbour's bridge may complete a clipped display edge only where
# the two datasets overlap on the same deck. Never attach the opposite lane.
clipped = dict(edge, bridge=True, layer=1, direction=1, nodes=(1, ('cut', 1)))
def neighbouring_deck(offset):
    tail = sh.LineString([(x+320, y+offset), (x+170, y+offset)])
    return feature(tail, n=edge['name'], ref=edge['ref'], rank=1, bridge=True, layer=1)


same, parallel = neighbouring_deck(0), neighbouring_deck(10)
completed, = complete_boundary_decks([clipped], [same, parallel])
assert abs(completed['line'].length-520) < .2
assert clipped['line'].length == 400
assert complete_boundary_decks([clipped], [parallel])[0] is clipped
assert complete_boundary_decks([clipped], [same, same])[0] is clipped
uncut = dict(clipped, nodes=(1, 2))
assert complete_boundary_decks([uncut], [same])[0] is uncut

# Missing road geometry is generalised for display only, never filled from
# a single code, two visits on the same code or through a restricted road.
journey = {'coords': list(project(sh.LineString(straight), WGS).coords)}
first_route = {'code': '01', 'variants': [journey, journey]}
second_route = dict(first_route, code='02')
two = {'routes': [first_route, second_route]}
assert not list(itinerary_joins([west, east], {'routes': [first_route]}))
assert len(list(itinerary_joins([west, east], two))) == 1
assert not list(itinerary_joins([west, dict(east, name='Đường khác')], two))
assert not list(itinerary_joins([west, dict(deck, restriction=True), east], two))
assert not list(itinerary_joins([west, dict(deck, bridge=False, layer=0), east], two))
for trace in (across, across[::-1]):
    assert ranks(trace, roads, {}) == [[0, 1]]
stop = [*across[:3], (x, y + 7), across[2], *across[3:]]
assert ranks(stop, roads, {}) == [[0, 1]]
for disconnected in (dict(deck, nodes=(8, 9)), dict(deck, link=True), dict(deck, restriction=True)):
    assert ranks(across, [west, disconnected, east, under], {}) == [[0, 1], [1, 3], [3, 1]]
turn = [(x, y + 100), (x, y), *across[3:]]
assert ranks(turn, roads, {}) == [[0, 3], [2, 1]]
parallel_trace = [(x + d, y + 9) for d in (-190, -100, 0, 100, 190)]
assert ranks(parallel_trace, roads, {}) == [[0, 1], [1, 3], [3, 1]]

props = {'n': 'QL thử', 'ref': 'QL thử', 'layer': 0, 'tunnel': False}
parallel = group_parallel([(road, props.copy()), (sh.offset_curve(road, 39), props.copy())])
assert len(parallel) == 1 and parallel[0]['m'] == 400

data = json.loads(review_file().read_bytes())
network = corridor_routes(data, json.loads((DATA / 'network.json').read_bytes()))
assert data['minGap'] == MIN_GAP
assert data['snapshot'] == '25/12/2026'
assert sum('coords' in b for group in data['busBands'].values() for b in group) == 28
turns = [f for f in data['strokes'] if f['properties'].get('turn') == 'Dân Chủ']
assert len(turns) == 6
assert sorted(f['properties']['count'] for f in turns) == [2, 3, 4, 5, 7, 7]
assert all(sh.geometry.shape(f['geometry']).is_simple for f in turns)
# Tangent exits cannot absorb an arc, even if they are straighter than it.
circle = [straight_edge(0, 20, (1, 2), direction=1),
          straight_edge(20, 35, (2, 3), direction=1, circle=True),
          straight_edge(35, 70, (3, 4), direction=1)]
assert len(list(carriageways(circle, {}))) == 3
assert data['axisSources']['chains'] == len(data['axisLinks']) == 272
assert data['axisSources']['connected'] == 488 and data['axisSources']['mainConnected'] == 431
stitched, names = set(), []
for path in data['axisPaths']:
    end = None
    ranks, labels = set(), set()
    assert len(path) > 1
    for ref in path:
        assert ref and abs(ref) not in stitched
        stitched.add(abs(ref))
        item = data['features'][abs(ref)-1]
        props = item['properties']
        assert props['state'] == 'base' and not props['link']
        assert set(props.get('via', [])) <= data['axisLinks'].keys()
        ranks.add(props['rank'])
        labels.add(props['n'])
        coords = item['geometry']['coordinates'][::1 if ref > 0 else -1]
        assert end is None or end == coords[0], (ref, end, coords[0])
        end = coords[-1]
    assert len(ranks) == 1 and ranks <= {1, 2}
    names.append(labels)
for span in ({'Hồng Bàng', 'Cầu Ông Buông 1'}, {'Hồng Bàng', 'Cầu Ông Buông 2'},
             {'Khánh Hội', 'Cầu Kênh Tẻ', 'Nguyễn Hữu Thọ'},
             {'Nguyễn Hữu Cảnh', 'Hầm chui Nguyễn Hữu Cảnh'},
             {'Mai Chí Thọ', 'Hầm Sông Sài Gòn', 'Võ Văn Kiệt'},
             {'Trường Chinh', 'Hầm chui An Sương N1'}):
    assert any(span <= labels for labels in names), span
assert not any({'Cầu Chà Và', 'Võ Văn Kiệt'} <= labels for labels in names)
print(f"{len(stitched)} unique pieces in {len(names)} connected paths")
if data.get('throughRoads') and data.get('snapshot') == '25/12/2026':
    # Ground connectors at An Phú in opposite directions. The nearby
    # through lanes alone do not support these two actual turning paths.
    turns = [project(sh.Point(x, y), UTM) for x, y in [
        (106.75061846, 10.78733601), (106.74980352, 10.78677395),
    ]]
    geometry = [project(sh.geometry.shape(f['geometry']), UTM) for f in data['strokes']
                if {'99', 'D4'} <= set(f['properties']['codes'].split('|'))]
    assert all(sh.distance(geometry, point).min() < 1 for point in turns), 'An Phú turning movements'
states = Counter()
bridges = set()
keys = set()
for row in data['features']:
    p = row['properties']
    states[p['state']] += 1
    assert row['geometry']['type'] == 'LineString'
    if p['state'] == 'gap':
        assert p['rank'] in (1, 2) and p['m'] >= MIN_GAP and not p['link'] and p['ways']
        keys.add(p['key'])
    if p['state'] == 'base' and p['bridge']:
        bridges.add(p['n'])
assert states['base'] > 1000 and not states['bus'] and len(keys) > 100
assert len(data['busBands']) == 179 and not {'MRT1', 'SWB1'} & data['busBands'].keys()
assert {r for bands in data['busBands'].values() for v in bands for _, r in v['runs']} == {0, 1, 2, 3}
assert {'Cầu Sài Gòn', 'Cầu Phú Mỹ', 'Cầu Phú Cường', 'Cầu Đồng Nai'} <= bridges
assert any(f['properties'].get('n') == 'Hầm Sông Sài Gòn' and f['properties']['layer'] < 0
           for f in data['features'])
print(f'{states["base"]} continuous base lines, {len(bridges)} bridge labels, {len(keys)} review stretches')

# Reproduce the Hồng Bàng discontinuity in both directions using the packaged
# geometry. Route 32 enters from the Tân Hóa branch, not the far approach.
decks = [project(sh.geometry.shape(f['geometry']), UTM) for f in data['features']
         if f['properties'].get('n') in ('Cầu Ông Buông 1', 'Cầu Ông Buông 2')
         and f['properties']['state'] == 'base' and not f['properties']['link']]
assert len(decks) == 2
zone = sh.union_all(decks).buffer(12)
variants = Counter()
for route in network['routes']:
    code = route['code']
    if code not in data['busBands']:
        continue
    for variant, band in zip(route['variants'], data['busBands'][code], strict=True):
        path = project(sh.LineString(variant['coords']), UTM)
        if not path.intersects(zone):
            continue
        xy = sh.get_coordinates(path)
        segments = sh.linestrings(np.stack([xy[:-1], xy[1:]], axis=1))
        selected = sh.length(sh.intersection(segments, zone)) > 0.3
        if not selected.any():
            continue
        starts, levels = np.array(band['runs']).T
        actual = levels[np.searchsorted(starts, np.flatnonzero(selected), side='right') - 1]
        assert np.all(actual == (3 if code == '32' else 2)), (code, variant['key'], actual)
        variants[code] += 1
assert variants.pop('32') == 1 and variants.keys() == THROUGH and set(variants.values()) == {2}
print('Hồng Bàng — 24 through journeys retain the main stroke, Tân Hóa branch stays separate')
lines, levels, labels = load_strokes(data, network)
coincident_strokes(lines)
hong_bang(data, lines, levels, labels)

# Several parallel OSM lanes exist on Cầu Sài Gòn. There should be exactly
# one regional stroke each way across the river, even with 15 route codes.
for lon in np.linspace(106.725, 106.730, 101):
    cut = project(sh.LineString([(lon, 10.7978), (lon, 10.7998)]), UTM)
    ids = np.flatnonzero(sh.intersects(lines, cut))
    assert len(ids) == 2 and np.all(levels[ids] == 1), (lon, ids)
    assert labels[ids[0]] == labels[ids[1]] and len(labels[ids[0]]) == 15
print('Cầu Sài Gòn — two directions and 15 routes over 101 cross-sections')

# The municipal clip crosses both decks of Cầu Đồng Nai at 106.83944.
# Service must continue on both sides of the seam, not stop mid-river.
for lon in np.linspace(106.8375, 106.84095, 101):
    cut = project(sh.LineString([(lon, 10.9005), (lon, 10.9025)]), UTM)
    ids = np.flatnonzero(sh.intersects(lines, cut))
    assert len(ids) == 2 and np.all(levels[ids] == 1), (lon, ids)
    assert all('60-3' in labels[i] for i in ids), (lon, ids)
print('Cầu Đồng Nai — 101 cross-sections through the provincial boundary')
muted = np.asarray([sh.LineString(p) for p in data['localPaths']])
assert len(muted) and sh.is_valid(muted).all() and np.all(sh.length(muted) > 0)

# Do not draw through the OSM motor_vehicle=no connector at Ký Con simply
# because a dozen routes are found less than 7 m apart on either side.
restricted = project(sh.Point(106.6965215, 10.769145), UTM)
assert sh.distance(restricted, lines).min() > 3

reference = json.loads((DATA / 'dong-nai.json').read_bytes())['features']
assert all('state' not in f['properties'] and 'key' not in f['properties'] for f in reference)

# Check exact junction vertices in the exported geometry, after simplification.
ramps = {f['properties']['way']: f['geometry']['coordinates'] for f in reference if f['properties'].get('link')}
def mainline_nodes(ref):
    return {tuple(xy) for f in reference if ref in f['properties'].get('ref', '').split(';')
            and not f['properties'].get('link') for xy in f['geometry']['coordinates']}

ct01, ql51 = mainline_nodes('CT.01'), mainline_nodes('QL.51')
exit_start, exit_fork = ramps['1006639210'], ramps['1352000918']
assert tuple(exit_start[0]) in ct01 and exit_start[-1] == exit_fork[0]
for branch in (ramps['1545835812'], ramps['1334478406']):
    assert exit_fork[-1] == branch[0] and tuple(branch[-1]) in ql51
entry, merge = ramps['1094232751'], ramps['1127913848']
assert tuple(entry[0]) in ql51 and tuple(entry[-1]) in ct01
assert tuple(merge[0]) in ql51 and merge[-1] in entry
print('Phước Thái — CT.01 exits and entries meet QL.51 at shared nodes')

# Check continuity of the four drawn curves without granting routing access.
interchange = [f for f in reference if f['properties'].get('interchange') == 'Tân Hiệp']
assert len(interchange) == 22 and all(f['properties']['access'] == 'no' for f in interchange)
ct28 = mainline_nodes('CT.28')
outbound = ['1288554749', '1127913851', '1288554754', '1460545089']
inbound = ['1462398644', '1288554748']
for path, start, finish in [
    (outbound + ['1594815447', '1460545086', '1460545088'], ct01, ct28),
    (outbound + ['1594815448', '1162524233', '1462398592'], ct01, ct28),
    (['1567258260', '1460545087', '1590575612', '1462398594'] + inbound, ct28, ct01),
    (['1460545083', '1460545084', '1595784750', '1460545085', '1559247371', '1127913850'] + inbound, ct28, ct01),
]:
    assert tuple(ramps[path[0]][0]) in start and tuple(ramps[path[-1]][-1]) in finish
    assert all(ramps[a][-1] == ramps[b][0] for a, b in zip(path, path[1:])), path
print('Tân Hiệp — four continuous CT.01 / CT.28 reference curves')

marks = [f for f in reference if f['geometry']['type'] == 'Point']
assert len(marks) == 5
for mark in marks:
    name = mark['properties']['n']
    point = sh.geometry.shape(mark['geometry'])
    decks = [sh.geometry.shape(f['geometry']) for f in reference
             if f['properties']['n'] == name and f['properties'].get('bridge')]
    assert min(project(point, UTM).distance(project(deck, UTM)) for deck in decks) < 5, name
print(f'{len(marks)} named crossings, reference layer excluded from the bus review')

rings = json.loads((DATA / 'rings.json').read_bytes())
assert data['ringJoins'] and all(not f['properties']['pending'] and f['properties']['ring'] in (2, 3)
                                for f in data['ringJoins'])
assert rings['relations'] == {'13517488': 2, '14320206': 3}
for ring in (2, 3):
    layer = [f for f in rings['features'] if f['properties'].get('ring') == ring]
    assert sum('priority' in f['properties'] for f in layer) == 4
    assert any(f['properties'].get('pending') for f in layer)
    pending = [sh.geometry.shape(f['geometry']) for f in layer if f['properties'].get('pending')]
    works = [sh.geometry.shape(f['geometry']) for f in layer if f['properties'].get('works')]
    assert works and all(min(p.distance(g) for g in pending) < 0.00002 for p in works)
    assert not any('service' in f['properties'] for f in layer)
assert any(rings['members'].get(k) == 2 for f in data['features']
           if f['properties'].get('n') == 'Cầu Phú Mỹ' for k in f['properties'].get('ways', []))
print('Ring membership, construction and itinerary width bands OK')
