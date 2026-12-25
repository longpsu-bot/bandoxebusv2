"""Build the road hierarchy and bus screening layer from frozen local data."""
import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import re
import unicodedata

import numpy as np
import pyogrio
from pyproj import Transformer
import shapely as sh
from shapely.ops import substring
from axis_strokes import axis_strokes
from junction_turns import dan_chu
from joined_roads import continuation, load_axes, through_paths
from ring_continuity import extend_rings


DATA = Path(__file__).resolve().parents[1] / 'public/data'
ROOT = DATA.parents[2]
PACKAGE = ROOT / 'outputs/Goi_du_lieu_phan_tich_20261225'
ROAD = PACKAGE / '04_Duong/TPHCM_Mang_duong_Hau_can_Bien_bao_20261220.gpkg'
AXES = ROOT / 'outputs/Truc_duong_20261224/Truc_duong.gpkg'
UPDATES = PACKAGE / '10_Truc_duong_Metro/Truc_6.gpkg'
UTM = Transformer.from_crs(4326, 32648, always_xy=True)
WGS = Transformer.from_crs(32648, 4326, always_xy=True)
CLASSES = ('motorway', 'trunk', 'primary', 'secondary', 'tertiary')
KINDS = CLASSES + tuple(h + '_link' for h in CLASSES)
SAMPLE = 25
MATCH = 18
UNCERTAIN = 42
MIN_GAP = 300
PARALLEL_LANES = 42
ALIGN = math.cos(math.radians(24))
RESTRICTED = {'no', 'private', 'permit', 'destination', 'delivery', 'customers'}


def project(g, crs):
    return sh.transform(g, crs.transform, interleaved=False)


def clean(value):
    return ' '.join((value or '').split())


def normalized(value):
    return ''.join(c for c in unicodedata.normalize('NFD', value.lower().replace('đ', 'd'))
                   if c.isalnum())


def geometry(line):
    return json.loads(sh.to_geojson(sh.set_precision(project(line, WGS), 0.000001, mode='pointwise')))


def feature(line, **properties):
    return dict(type='Feature', geometry=geometry(line), properties=properties)


def rank_for(highway, name, ref):
    if highway == 'motorway' or any(re.match(r'ct\d', normalized(r)) for r in ref.split(';')):
        return 0
    if highway == 'trunk' or any(re.match(r'(ql|vd)\d', normalized(r)) for r in ref.split(';')) or normalized(name).startswith('vanhdai'):
        return 1
    return {'primary': 2, 'secondary': 3, 'tertiary': 4}[highway]


def read_roads(path):
    df = pyogrio.read_dataframe(path, layer='duong_theo_chieu', columns=[
        'id_doan', 'osm_way_id', 'name', 'ref', 'highway', 'bridge', 'tunnel', 'tag_osm_json',
        'nut_dau_osm', 'nut_cuoi_osm',
    ], where=f"chieu_osm='forward' AND highway IN {KINDS!r}")
    lines = project(df.geometry.to_numpy(), UTM)
    edges = []
    for row, line in zip(df.itertuples(), lines):
        if line is None or line.length < 0.15:
            continue
        tags = json.loads(row.tag_osm_json)
        bridge = clean(row.bridge) not in ('', 'no')
        tunnel = clean(row.tunnel) not in ('', 'no')
        try:
            layer = int(tags.get('layer', 1 if bridge else -1 if tunnel else 0))
        except (ValueError, TypeError):
            layer = 1 if bridge else -1 if tunnel else 0
        name, ref = clean(row.name), clean(row.ref)
        highway = row.highway.removesuffix('_link')
        nodes = tuple(int(n) if not math.isnan(n) else (row.id_doan, side)
                      for side, n in enumerate((row.nut_dau_osm, row.nut_cuoi_osm)))
        bus_access = next((tags[k] for k in ('bus', 'psv', 'motor_vehicle', 'vehicle', 'access') if k in tags), '')
        # An occasional event closure does not erase a recorded itinerary.
        # Continue to exclude conditional access from the gap assessment.
        restriction = bus_access in RESTRICTED
        conditional = any(k in tags for k in
                          ('bus:conditional', 'psv:conditional', 'motor_vehicle:conditional', 'access:conditional'))
        one = tags.get('oneway')
        direction = -1 if one == '-1' else int(one in ('yes','true','1') or
                    (not one and (tags.get('junction') == 'roundabout' or highway == 'motorway')))
        side_lane = tags.get('motorcar') == 'no' and not tags.get('bus') and not tags.get('psv')
        priority = (2 if bus_access == 'yes' and ('bus' in tags or 'psv' in tags)
                    else -1 if side_lane else int(tags.get('motorcycle') == 'no'))
        edges.append(dict(id=row.id_doan, way=str(row.osm_way_id), name=name or ref, ref=ref, direction=direction,
                          side_lane=side_lane, lane_priority=priority,
                          circle=tags.get('junction') in ('roundabout', 'circular'),
                          rank=rank_for(highway, name, ref), layer=layer, bridge=bridge, tunnel=tunnel,
                          link=highway != row.highway, restriction=restriction, conditional=conditional,
                          nodes=nodes, line=line))
    return sorted(edges, key=lambda e: e['id'])


def chains(parts, breaks=frozenset()):
    """Merge at shared source nodes only, stopping at forks and grade breaks."""
    at = defaultdict(list)
    for i, (a, b, *_rest) in enumerate(parts):
        at[a].append((i, 0))
        at[b].append((i, 1))
    seen = set()

    def walk(start, side):
        i = start
        coords, used = [], []
        while i not in seen:
            seen.add(i)
            a, b, line, way = parts[i]
            points = list(line.coords)[::1 if side == 0 else -1]
            if coords and coords[-1] != points[0]:
                # Even common node IDs must have matching geometry here.
                seen.remove(i)
                break
            coords.extend(points if not coords else points[1:])
            used.append(way)
            node = b if side == 0 else a
            ends = at[node]
            if len(ends) != 2 or node in breaks:
                break
            i, side = ends[0] if ends[1][0] == i else ends[1]
        return sh.LineString(coords), used

    for i, (a, b, *_rest) in enumerate(parts):
        if i in seen or (len(at[a]) == 2 and a not in breaks and len(at[b]) == 2 and b not in breaks):
            continue
        yield walk(i, 0 if a in breaks or len(at[a]) != 2 else 1)
    for i in range(len(parts)):
        if i not in seen:
            yield walk(i, 0)


def bus_traces(network):
    coords = [v['coords'] for r in network['routes'] if r['code'] not in ('MRT1', 'SWB1')
              for v in r['variants'] if len(v['coords']) > 1]
    traces = project(np.array([sh.LineString(x) for x in coords]), UTM)
    # Never create an edge between two different variants.
    flat, i = sh.get_coordinates(traces, return_index=True)
    keep = i[1:] == i[:-1]
    starts, ends = flat[:-1][keep], flat[1:][keep]
    vectors = ends - starts
    lengths = np.linalg.norm(vectors, axis=1)
    valid = lengths > 0.3
    return starts[valid], ends[valid], vectors[valid] / lengths[valid, None], lengths[valid]


def promote_axes(edges, network):
    """Include the city's curated corridors even when OSM calls them secondary."""
    selected = [r for r in network['roads'] if r['id'] == r['parent']]
    axes = [project(sh.geometry.shape(r['geometry']), UTM) for r in selected]
    tree = sh.STRtree(axes)
    eligible = [e for e in edges if e['rank'] > 2 and not e['link']]
    lines = np.array([e['line'] for e in eligible])
    # Check substantial shared length. A junction alone must not promote a road.
    i, j = tree.query(lines, predicate='dwithin', distance=10)
    masks = sh.buffer(tree.geometries, 10)
    shared = sh.length(sh.intersection(lines[i], masks[j]))
    tight = sh.buffer(tree.geometries, 2)
    for loc in np.flatnonzero(shared >= 0.8 * sh.length(lines[i])):
        e, axis = eligible[i[loc]], j[loc]
        # Curated roads are split into tiny OSM edges at junctions. Require
        # both the matching name and a close overlay to promote a short edge.
        if e['line'].length >= 25 or (normalized(e['name']) == normalized(selected[axis]['name'])
                and e['line'].intersection(tight[axis]).length >= .8 * e['line'].length):
            e['promoted'] = True
            e['rank'] = 2
    align_bridge_ranks(edges)


def align_bridge_ranks(edges):
    """Carry the class across a named deck between two matching urban approaches."""
    ends, bridges = defaultdict(list), defaultdict(list)
    for i, e in enumerate(edges):
        if e['link'] or e['restriction'] or not e['name']:
            continue
        if e['bridge'] and e['rank'] == 3:
            bridges[e['name']].append((*e['nodes'], e['line'], i))
        elif not e['bridge'] and e['rank'] == 2:
            for side, node in enumerate(e['nodes']):
                ends[node].append((side, e))
    for parts in bridges.values():
        for line, ids in chains(parts):
            names = []
            for side, i in enumerate((ids[0], ids[-1])):
                deck = edges[i]
                p = line.coords[-1 if side else 0]
                s = int(deck['line'].coords[0] != p)
                q = np.array(line.interpolate(-15 if side else min(15, line.length)).coords[0])
                along = q - p
                options = set()
                for t, e in ends[deck['nodes'][s]]:
                    if e['line'].coords[-1 if t else 0] != p:
                        continue
                    if deck['direction'] * (2*s - 1) * e['direction'] * (2*t - 1) > 0:
                        continue
                    other = np.array(e['line'].interpolate(-15 if t else 15).coords[0]) - p
                    if along @ other < -ALIGN * np.linalg.norm(along) * np.linalg.norm(other):
                        options.add(e['name'])
                names.append(options)
            if len(names[0] & names[1]) == 1:
                for i in ids:
                    edges[i]['rank'] = 2


def mark_bus_connectors(edges):
    """Allow short, directed connectors between actual main-road endpoints."""
    arrivals, departures = set(), set()
    for edge in edges:
        if (edge['rank'] not in (1, 2) or edge['link'] or edge['restriction']
                or edge.get('conditional') or edge.get('side_lane') or edge['tunnel']):
            continue
        start, end = zip(edge['nodes'], (edge['line'].coords[0], edge['line'].coords[-1]))
        if edge['direction'] >= 0:
            departures.add(start)
            arrivals.add(end)
        if edge['direction'] <= 0:
            departures.add(end)
            arrivals.add(start)
    for edge in edges:
        if (not edge['link'] or edge['rank'] not in (1, 2) or edge['restriction']
                or edge.get('conditional') or edge.get('side_lane') or edge['layer'] != 0
                or edge['bridge'] or edge['tunnel'] or not edge['direction'] or edge['line'].length > 250):
            continue
        start, end = zip(edge['nodes'], (edge['line'].coords[0], edge['line'].coords[-1]))
        if edge['direction'] < 0:
            start, end = end, start
        if start in arrivals and end in departures:
            edge['bus_connector'] = True


def restore_portal_rank(edges):
    """Keep the class across short pieces of the same reviewed carriageway."""
    incoming, outgoing = defaultdict(list), defaultdict(list)
    endpoints = {}
    for i, edge in enumerate(edges):
        if not edge.get('axis_id') or not edge['direction'] or edge['link'] or edge.get('side_lane'):
            continue
        axis = edge['axis_id']
        a, b = ((axis, node, point) for node, point in zip(edge['nodes'], (edge['line'].coords[0], edge['line'].coords[-1])))
        if edge['direction'] < 0:
            a, b = b, a
        endpoints[i] = (a, b)
        outgoing[a].append(i)
        incoming[b].append(i)

    corrections = {}
    for i, (_, end) in endpoints.items():
        rank = edges[i]['rank']
        if rank not in (1, 2):
            continue
        chain, length = [], 0
        j = i
        while len(outgoing[end]) == len(incoming[end]) == 1:
            j = outgoing[end][0]
            if j == i or j in chain:
                break
            edge = edges[j]
            if edge['rank'] <= rank or edge['rank'] not in (3, 4):
                break
            chain.append(j)
            length += edge['line'].length
            if length > 60:
                break
            end = endpoints[j][1]
        if not chain or length > 60 or j == i or edges[j]['rank'] != rank:
            continue
        grades = {(edges[k]['layer'], edges[k]['bridge'], edges[k]['tunnel']) for k in [i, *chain, j]}
        if len(grades) > 1:
            corrections.update((k, rank) for k in chain)
    for i, rank in corrections.items():
        edges[i]['rank'] = rank
    print('Short grade transitions with restored road class:', len(corrections), flush=True)


def itinerary_joins(edges, network):
    """Recover a missing piece of the display axis from several through routes.

    Never modify the street graph, the base map, the access rules or the
    screening of unserved roads. Require two facing ends of the same street,
    a void in the through alignment, and independent longitudinal journeys.
    """
    ends = defaultdict(list)
    obstacles, through = [], []
    for e in edges:
        if e['link'] or e['rank'] not in (1, 2):
            continue
        if e['restriction'] or e['bridge'] or e['tunnel']:
            obstacles.append(e['line'])
            continue
        through.append(e['line'])
        if e.get('side_lane') or not e['name'] or e['layer'] != 0:
            continue
        xy = sh.get_coordinates(e['line'])
        for side, node in enumerate(e['nodes']):
            p, q = (xy[0], xy[-1]) if not side else (xy[-1], xy[0])
            if e['line'].length > 20:
                q = np.array(e['line'].interpolate(-20 if side else 20).coords[0])
            ends[e['name'], e['rank'], node].append((p, (p-q) / max(np.linalg.norm(p-q), 1e-6)))
    tips = [(name, rank, node, *parts[0]) for (name, rank, node), parts in ends.items() if len(parts) == 1]
    if not tips:
        return
    points = sh.points([p for _, _, _, p, _ in tips])
    first, last = sh.STRtree(points).query(points, predicate='dwithin', distance=380)
    paths = [(r['code'], sh.LineString(v['coords'])) for r in network['routes']
             if r['code'] not in ('MRT1', 'SWB1') for v in r['variants'] if len(v['coords']) >= 2]
    traces = sh.STRtree(project(np.array([g for _, g in paths]), UTM))
    barriers = sh.STRtree(obstacles)
    mapped = sh.STRtree(through)
    used = set()
    for i, j in zip(first, last):
        if i >= j or tips[i][:2] != tips[j][:2] or i in used or j in used:
            continue
        name, rank, a, start, u = tips[i]
        _, _, b, end, v = tips[j]
        length = np.linalg.norm(end-start)
        if length < 30 or min(u @ (end-start), v @ (start-end)) < ALIGN * length:
            continue
        direct = sh.LineString([start, end])
        # Only recover an absent street alignment, never duplicate a road
        # under a different name or a second way already present in the map.
        test = sh.line_interpolate_point(direct, np.linspace(.18, .82, 11), normalized=True)
        rows, _ = mapped.query(test, predicate='dwithin', distance=13)
        if len(np.unique(rows)) >= 3:
            continue
        # Cross streets can intersect the gap, but a restricted longitudinal
        # road, bridge or tunnel must not be replaced by a virtual through way.
        close = barriers.query(direct, predicate='dwithin', distance=6)
        if len(close) and sh.length(sh.intersection(barriers.geometries[close], direct.buffer(6))).max() > 15:
            continue
        options = []
        for k in traces.query(points[i], predicate='dwithin', distance=10):
            trace = traces.geometries[k]
            if trace.distance(points[j]) > 10:
                continue
            x, y = trace.project(points[i]), trace.project(points[j])
            if abs(y-x) > 1.10 * length:
                continue
            part = substring(trace, x, y)
            if sh.hausdorff_distance(part, direct) <= 10:
                options.append((part, paths[k][0]))
        if len({code for _, code in options}) < 2:
            continue
        # Use the least-offset real itinerary and taper both ends directly
        # into the adjacent nodes. These lines are for cartography only.
        part, _ = min(options, key=lambda item: sh.hausdorff_distance(item[0], direct))
        middle = [p for p in list(part.coords)[1:-1] if min(np.linalg.norm(p-start), np.linalg.norm(p-end)) > 10]
        line = sh.simplify(sh.LineString([start, *middle, end]), 1.5)
        used.update((i, j))
        print('Itinerary span', name, (a, b), round(line.length), sorted({k for _, k in options}), flush=True)
        yield dict(name=name, rank=rank, nodes=(a, b), line=line, way=f'trace-{a}-{b}', ref='',
                   direction=0, layer=0, link=False, bridge=False, tunnel=False, restriction=False, guide=True)


def primary_axes(edges, weights):
    """Identify through movements on the main roads, including named bridge decks."""
    # Only join actual OSM endpoints. A nearby street, opposite carriageway,
    # crossing at another level or slip road must not inherit the axis.
    at = defaultdict(list)
    axes = np.full(len(edges), -1, dtype=int)
    abutments = {(node, e['name']) for e in edges if e['bridge'] and e['name'] for node in e['nodes']}
    approach = {i for i, e in enumerate(edges) if e['line'].length <= 20 and
                any((node, e['name']) in abutments for node in e['nodes'])}
    for i in np.flatnonzero((weights == 1) | (weights == 2)):
        e = edges[i]
        xy = sh.get_coordinates(e['line'])
        for side, node in enumerate(e['nodes']):
            p, q = (xy[0], xy[1]) if not side else (xy[-1], xy[-2])
            v = q - p
            at[node, tuple(p)].append((i, v / max(np.linalg.norm(v), 1e-6)))
        axes[i] = i

    def root(i):
        while axes[i] != i:
            axes[i] = axes[axes[i]]
            i = axes[i]
        return i

    for (incident_node, _), incident in at.items():
        for i, a in incident:
            for j, b in incident:
                if i >= j or a @ b > -ALIGN or weights[i] != weights[j]:
                    continue
                e, f = edges[i], edges[j]
                same = any(e[k] and e[k] == f[k] for k in ('name', 'ref'))
                if same or continuation(e, f, incident_node) or e['bridge'] or f['bridge'] or i in approach or j in approach:
                    axes[root(j)] = root(i)
    for i in np.flatnonzero(axes >= 0):
        axes[i] = root(i)
    return axes


def through_samples(sample, axes, decks, winner, preferred, step, blocked, links):
    """Retain primary emphasis between supported samples on one continuous axis."""
    anchor = np.flatnonzero(((sample == 1) | (sample == 2)) & ~decks[winner] & ~blocked)
    # Use both approaches, not isolated winning samples on the deck. Both
    # approaches must already agree on a single connected primary axis.
    gaps = np.flatnonzero((np.diff(anchor) > 1)
                          & (axes[winner[anchor[:-1]]] == axes[winner[anchor[1:]]]))
    for gap in gaps:
        first, last = anchor[gap:gap + 2]
        mid = slice(first + 1, last)
        if np.any(blocked[mid]) or not np.any(sample[mid] == 3):
            continue
        axis = axes[winner[first]]
        length = step[mid]
        roads = preferred[mid]
        follows = (roads >= 0) & (axes[roads] == axis)
        # Brief excursions to a stop and tiny breaks at OSM endpoints may
        # interrupt the heading. Longer gaps need a longitudinal bridge match.
        # Ignore a brief tangent change only if the very same deck
        # brackets it on both sides. No jump to a parallel road.
        deck = follows & decks[roads]
        holes = np.flatnonzero(np.diff(np.r_[False, roads < 0, False])).reshape(-1, 2)
        for a, b in holes:
            if a and b < len(roads) and deck[a-1] and deck[b] and length[a:b].sum() <= 35:
                follows[a:b] = True
                deck[a:b] = True
        if length[~follows].sum() > 24:
            continue
        if length.sum() > 30:
            if length[deck].sum() < 0.65 * length.sum():
                continue
            # A candidate deck alongside a different route is insufficient.
            on_axis = (winner[mid] >= 0) & (axes[winner[mid]] == axis)
            if length[deck & on_axis].sum() < 0.10 * length[deck].sum():
                continue
            if length[links[mid]].sum() > 0.30 * length.sum():
                continue
        elif np.any(links[mid]):
            # A ramp can briefly be the nearest road at a bridge abutment.
            adjacent = [preferred[q] for q in (first - 1, last + 1) if 0 <= q < len(sample)]
            if not any(i >= 0 and decks[i] and axes[i] == axis for i in adjacent):
                continue
        sample[mid] = sample[first]


def bus_bands(edges, network, rings):
    """Rank original eBMS edges for stroke width only. Never snap, add or drop a vertex."""
    lines = np.array([e['line'] for e in edges])
    tree = sh.STRtree(lines)
    # 0 = beltway emphasis, 1/2 = main road, 3 = the remaining itinerary.
    weights = np.array([3 if (e['link'] and not e.get('bus_connector')) or e['restriction'] else
                        0 if e['way'] in rings else e['rank'] if e['rank'] in (1, 2) else 3
                        for e in edges], dtype=np.int8)
    axes = primary_axes(edges, weights)
    decks = np.array([e['bridge'] for e in edges])
    links = np.array([e['link'] for e in edges])
    restricted = np.array([e['tunnel'] or e['restriction'] or e['way'] in rings
                           for e in edges])
    layers = np.array([e['layer'] for e in edges])
    names = np.array([e['name'] for e in edges], dtype=object)
    direction = np.array([e.get('direction', 0) for e in edges])
    # Only a named, unrestricted through street can anchor a passage below
    # an elevated side road. Keep conditional and ambiguous lanes out.
    ground = ((layers == 0) & ~decks & ~links & ~restricted & (direction != 0)
              & (names != '') & np.isin(weights, [1, 2])
              & ~np.array([e.get('conditional', False) for e in edges]))
    ring_id = np.array([rings.get(e['way'], 0) for e in edges])
    side_lane = np.array([e.get('side_lane', False) for e in edges])
    lengths = sh.length(lines)
    # Parallel carriageways independently checked against eBMS at An Phú
    # and Điện Biên Phủ. A motorcycle ban on the trunk is not a bus mandate.
    parallel_ways = {'1548311029', '1278461385', '218265693', '59986387', '1344043030', '1344797767',
                     '1344797761', '977346737', '1508462064'}
    reviewed_lane = np.array([e['way'] in parallel_ways for e in edges])
    mai_chi_tho = np.array([e['way'] in {'1548311029', '1278461385', '218265693'} for e in edges])
    entrance = np.array([e['way'] == '1548311029' for e in edges])
    result = {}
    for route in network['routes']:
        code = route['code']
        if code in ('MRT1', 'SWB1'):
            continue
        result[code] = []
        for variant in route['variants']:
            coords = variant['coords']
            xy = sh.get_coordinates(project(sh.LineString(coords), UTM))
            delta = np.diff(xy, axis=0)
            length = np.linalg.norm(delta, axis=1)
            # Sample *along* long straight route edges, without discarding them.
            counts = np.maximum(1, np.ceil(length / 18).astype(int))
            idx = np.repeat(np.arange(len(length)), counts)
            first = counts.cumsum() - counts
            u = (np.arange(len(idx)) - first[idx] + 0.5) / counts[idx]
            points = sh.points(xy[idx] + u[:, None] * delta[idx])
            s, t = tree.query(points, predicate='dwithin', distance=MATCH)
            along = sh.line_locate_point(lines[t], points[s])
            vec = (sh.get_coordinates(sh.line_interpolate_point(lines[t], np.minimum(lengths[t], along + 7)))
                   - sh.get_coordinates(sh.line_interpolate_point(lines[t], np.maximum(0, along - 7))))
            alignment = (vec * delta[idx[s]]).sum(axis=1) / np.maximum(
                np.linalg.norm(vec, axis=1) * length[idx[s]], 1e-6)
            ok = (np.abs(alignment) >= ALIGN) & (along > 0) & (along < lengths[t])
            forward = direction[t[ok]] * alignment[ok] >= ALIGN
            s, t = s[ok], t[ok]
            # One nearest aligned road per sample. Parallel slip roads and the
            # other carriageway compete here, never acquire extra bus strokes.
            distance = sh.distance(points[s], lines[t])
            order = np.lexsort((t, distance, s))
            ids, loc = np.unique(s[order], return_index=True)
            winner = np.full(len(idx), -1, dtype=int)
            winner[ids] = t[order[loc]]
            sample = np.full(len(idx), 3, dtype=np.int8)
            sample[ids] = weights[winner[ids]]
            # An ambiguous grade affects emphasis only, not route visibility.
            grade = np.zeros(len(idx), dtype=int)
            grade[ids] = layers[winner[ids]]
            # When both levels are main roads the corridor remains important
            # even if a 2D trace cannot identify a particular deck.
            same_class = np.isin(weights[t], [1, 2]) & np.isin(sample[s], [1, 2])
            sample[s[(layers[t] != grade[s]) & ~same_class]] = 3
            # One bridge can have separate OSM ways for cars, two-wheelers
            # and buses. Rank by the usable through lane in the same direction,
            # never by a bus=no lane or the other deck across the median.
            near_road = winner[s]
            sibling = (forward & (names[t] != '') & (names[t] == names[near_road])
                       & ~links[near_road] & ~side_lane[t] & np.isin(weights[t], [1, 2]))
            other_grade = ((layers[t] != grade[s]) & ~same_class
                           & ((names[t] != names[near_road]) | ~decks[t] | (weights[t] == 0)))
            conflict = np.zeros(len(sample), dtype=bool)
            conflict[s[other_grade]] = True
            deck = sibling & decks[t] & decks[near_road] & (weights[near_road] != 0) & ~conflict[s]
            street = (sibling & ~decks[t] & ~decks[near_road]
                      & (layers[t] == layers[near_road])
                      & ((sample[s] == 2) | ((distance <= 12) & ~conflict[s] & (weights[near_road] == 3))))
            # At a stacked junction the ground road and deck may both be
            # major roads. Pick a consistent class only for a close through
            # movement. This does not certify which level the vehicle uses.
            stacked = (same_class & (layers[t] != grade[s]) & forward
                       & (distance <= 12) & ~conflict[s] & ~side_lane[t])
            valid = deck | street | stacked
            np.minimum.at(sample, s[valid], weights[t[valid]])
            # A restricted parallel lane is not the bus carriageway. Require
            # a close, aligned ring member on the same street and level.
            # Several interchange levels can *both* belong to the same
            # ring. Their shared rank is known even if the level is not.
            stacked_ring = np.zeros(len(sample), dtype=np.int8)
            other_member = (weights[t] == 0) & (layers[t] != grade[s])
            stacked_ring[s[other_member]] = ring_id[t[other_member]]
            different_level = np.zeros(len(sample), dtype=bool)
            different_level[s[layers[t] != grade[s]]] = True
            membership = ((ring_id[t] == ring_id[near_road]) | ((names[t] == names[near_road])
                         & (layers[t] == layers[near_road])))
            ring = (forward & (weights[t] == 0) & (distance <= 8) & (names[t] != '')
                    & membership & ~links[near_road] & (~different_level[s] | (stacked_ring[s] == ring_id[t])))
            sample[s[ring]] = 0
            # A second road level alone is insufficient to discard a through
            # movement. Look for a close main-road match along the whole span.
            eligible = (axes[t] >= 0) & (distance <= 12) & (forward | (direction[t] == 0))
            near = order[eligible[order]]
            chosen, at = np.unique(s[near], return_index=True)
            preferred = np.full(len(idx), -1, dtype=int)
            preferred[chosen] = t[near[at]]
            blocked = (winner >= 0) & restricted[winner]
            through_samples(sample, axes, decks, winner, preferred, length[idx] / counts[idx],
                            blocked, (winner >= 0) & links[winner])
            # An elevated branch can shadow a continuous ground street in
            # plan. Require the same directed street before, throughout and
            # after the overlap. Do not promote a ramp or a competing lane.
            shadow = (sample == 3) & different_level
            if shadow.any():
                candidate = np.zeros(len(idx), dtype=bool)
                near_ground = (t == preferred[s]) & forward & ground[t] & ~side_lane[t] & (distance <= 6)
                candidate[s[near_ground]] = True
                separation = np.full(len(idx), np.inf)
                upper = (layers[t] > 0) & (forward | (direction[t] == 0))
                np.minimum.at(separation, s[upper], distance[upper])
                separation[s[near_ground]] -= distance[near_ground]
                same_level = ((layers[t] == 0) & (forward | (direction[t] == 0))
                              & (axes[t] != axes[preferred[s]]) & (distance <= 6))
                candidate[s[same_level]] = False
                # A close elevated alternative must be a lower-class deck.
                # Never override a ring, tunnel, restriction or ramp.
                unsafe = ((layers[t] != 0) & (distance <= 8)
                          & (~decks[t] | (layers[t] < 1) | (weights[t] != 3) | links[t] | restricted[t]))
                candidate[s[unsafe]] = False
                for a, b in np.flatnonzero(np.diff(np.r_[False, shadow, False])).reshape(-1, 2):
                    if a == 0 or b == len(sample) or b-a < 3:
                        continue
                    run = slice(a-1, b+1)
                    roads = preferred[run]
                    if not candidate[run].all() or blocked[run].any():
                        continue
                    k = roads[0]
                    if (sample[a-1] != weights[k] or sample[b] != weights[k]
                            or not np.all(axes[roads] == axes[k]) or not np.all(names[roads] == names[k])):
                        continue
                    step = length[idx[a:b]] / counts[idx[a:b]]
                    if (step[preferred[a:b] == winner[a:b]].sum() >= .6 * step.sum()
                            and step[separation[a:b] > 1].sum() > .5 * step.sum()):
                        sample[a:b] = weights[k]
            # In an interchange the main path and slip roads may briefly
            # coincide in plan. Retain a through movement only between
            # confirmed approaches and with a close main-road fit throughout.
            keep = np.flatnonzero((sample < 3) & (preferred >= 0))
            gaps = np.flatnonzero((np.diff(keep) > 1) & (sample[keep[:-1]] == sample[keep[1:]]))
            for g in gaps:
                a, b = keep[g:g+2]
                if sample[a] == 0:
                    continue
                mid = slice(a+1, b)
                k = preferred[a]
                if axes[k] != axes[preferred[b]] or np.any(blocked[mid]) or np.any(sample[mid] != 3):
                    continue
                if not np.all(preferred[mid] >= 0) or not np.any(links[winner[mid]]):
                    continue
                ids = preferred[mid]
                if np.all(axes[ids] == axes[k]) and np.all(sh.distance(points[mid], lines[ids]) <= 8):
                    sample[mid] = sample[a]
            # Keep a closely followed, legal surface lane if an alternative
            # trunk on this street is substantially farther from the journey.
            side = (reviewed_lane[t] & (weights[t] == 2) & forward & (distance <= 6)
                    & ~side_lane[t] & ~restricted[t] & (layers[t] == 0))
            if side.any():
                main_dist = np.full(len(idx), np.inf)
                main = (weights[t] == 1) & forward & (layers[t] == 0)
                np.minimum.at(main_dist, s[main], distance[main])
                # Do not switch a through route briefly onto the parallel
                # lane in the middle of the block. Require the actual entry
                # on this same visit, not an earlier pass by this route.
                entry = np.zeros(len(sample), dtype=bool)
                entry[s[side & entrance[t] & (distance <= 4)]] = True
                last_entry = np.maximum.accumulate(np.where(entry, np.arange(len(sample)), -1))
                progress = np.cumsum(length[idx]/counts[idx])
                follows_entry = ((last_entry >= 0) & (progress-progress[last_entry] <= 420))
                side &= (~mai_chi_tho[t] | follows_entry[s])
                side &= (main_dist[s] > distance + np.where(mai_chi_tho[t], 2, 6)) & (sample[s] == 1) & ~conflict[s]
                sample[s[side]] = 2
            rank = np.full(len(length), 3, dtype=np.int8)
            for r in (2, 1, 0):
                votes = np.add.reduceat((sample <= r).astype(int), first)
                rank[votes >= 0.7 * counts] = r
            # Repeated vertices at stops should not split an otherwise even line.
            keep = np.flatnonzero(length > 0.3)
            if len(keep):
                rank = rank[keep[np.maximum(0, np.searchsorted(keep, np.arange(len(length)), side='right') - 1)]]
            starts = np.r_[0, np.flatnonzero(np.diff(rank)) + 1]
            runs = np.column_stack([starts, rank[starts]]).tolist()
            result[code].append(dict(key=str(variant['key']), count=len(coords), runs=runs))
    return result


def stacked_roads(tree, layers, points, direction, layer):
    s, t = tree.query(points, predicate='dwithin', distance=22)
    keep = layers[t] != layer
    s, t = s[keep], t[keep]
    roads = tree.geometries[t]
    along = sh.line_locate_point(roads, points[s])
    keep = (along >= 1) & (along <= sh.length(roads) - 1)
    s, roads, along = s[keep], roads[keep], along[keep]
    rival = (sh.get_coordinates(sh.line_interpolate_point(roads, np.minimum(sh.length(roads), along + 7)))
             - sh.get_coordinates(sh.line_interpolate_point(roads, np.maximum(0, along - 7))))
    alignment = np.abs((direction[s] * rival).sum(axis=1)) / np.maximum(np.linalg.norm(rival, axis=1), 0.001)
    return s[alignment >= ALIGN]


def assess(edges, network, city):
    starts, ends, bus_unit, bus_length = bus_traces(network)
    tree = sh.STRtree(sh.linestrings(np.stack((starts, ends), axis=1)))
    road_tree = sh.STRtree([edge['line'] for edge in edges])
    layers = np.array([edge['layer'] for edge in edges])
    part_groups = defaultdict(list)
    statistics = Counter()
    for edge in edges:
        line = edge['line']
        rank, label, ref = edge['rank'], edge['name'] or edge.get('axis') or edge.get('via_name'), edge['ref']
        grade = (edge['layer'], edge['bridge'], edge['tunnel'])
        a, b = edge['nodes']
        if edge['link'] or rank not in (1, 2) or not label:
            continue
        length = line.length
        breaks = np.linspace(0, length, math.ceil(length / SAMPLE) + 1)
        at = (breaks[1:] + breaks[:-1]) / 2
        points = sh.line_interpolate_point(line, at)
        xy = sh.get_coordinates(points)
        left = sh.get_coordinates(sh.line_interpolate_point(line, np.maximum(0, at - 9)))
        right = sh.get_coordinates(sh.line_interpolate_point(line, np.minimum(length, at + 9)))
        direction = right - left
        direction /= np.maximum(np.linalg.norm(direction, axis=1, keepdims=True), 0.001)
        s, t = tree.query(points, predicate='dwithin', distance=UNCERTAIN)
        delta = xy[s] - starts[t]
        projection = (delta * bus_unit[t]).sum(axis=1)
        offset = np.linalg.norm(delta - np.clip(projection, 0, bus_length[t])[:, None] * bus_unit[t], axis=1)
        aligned = (np.abs((direction[s] * bus_unit[t]).sum(axis=1)) >= ALIGN)
        # A trace that merely reaches the end of the road piece is not parallel coverage.
        aligned &= (projection >= -3) & (projection <= bus_length[t] + 3)
        state = np.full(len(at), 'gap', dtype='<U8')
        state[~sh.covers(city, points)] = 'context'
        state[s[aligned & (state[s] != 'context')]] = 'unclear'
        if edge['restriction'] or edge.get('conditional'):
            state[state != 'context'] = 'unclear'
        else:
            use = aligned & (offset <= MATCH) & (state[s] != 'context')
            state[s[use]] = 'bus'
            # A 2D trace cannot choose between nearby parallel roads stacked at different heights.
            if use.any():
                ids = np.flatnonzero(state == 'bus')
                conflict = stacked_roads(road_tree, layers, points[ids], direction[ids], edge['layer'])
                state[ids[conflict]] = 'unclear'
        split = np.r_[0, np.flatnonzero(state[1:] != state[:-1]) + 1, len(at)]
        for i, j in zip(split, split[1:]):
            statistics[state[i]] += breaks[j] - breaks[i]
            if state[i] != 'gap':
                continue
            g = line if i == 0 and j == len(at) else substring(line, breaks[i], breaks[j])
            first = a if i == 0 else (edge['id'], 'sample', int(i))
            last = b if j == len(at) else (edge['id'], 'sample', int(j))
            # Keep the original level for matching above. Only concatenate
            # negative samples along a verified, unbranched display path.
            path = edge.get('path')
            group = ('path', path) if path is not None else (rank, label, ref, *grade)
            part_groups[group].append((first, last, g, edge))
    return part_groups, statistics


def river_labels():
    path = ROOT / 'Data base package/vietnam.gpkg'
    names = ('Sông Sài Gòn', 'Sông Đồng Nai', 'Sông Nhà Bè', 'Sông Soài Rạp', 'Sông Lòng Tàu', 'Sông Thị Vải')
    df = pyogrio.read_dataframe(path, layer='gis_osm_waterways_free', columns=['name'],
                                bbox=(106.25, 10.16, 107.35, 11.32), where=f'name IN {names!r}')
    result = []
    for name, group in df.groupby('name'):
        merged = sh.line_merge(sh.union_all(group.geometry.to_numpy()))
        for line in sh.get_parts(merged):
            if line.length > 0.045:
                result.append(dict(type='Feature', geometry=sh.geometry.mapping(sh.simplify(line, 0.00008)),
                                   properties=dict(n=name)))
    return result


def group_parallel(candidates):
    """List essentially the same stretch once while highlighting its mapped carriageways."""
    candidates.sort(key=lambda row: (-row[0].length, row[1]['n'], row[1]['layer']))
    representatives = defaultdict(list)
    grouped = []
    for line, props in candidates:
        signature = (normalized(props['n']), normalized(props['ref']), props['layer'], props['tunnel'])
        for parent, feature_props in representatives[signature]:
            if line.length < parent.length * 0.78 or line.distance(parent) > PARALLEL_LANES:
                continue
            if line.intersection(parent.buffer(PARALLEL_LANES)).length < line.length * 0.9:
                continue
            props.update(key=feature_props['key'], m=feature_props['m'])
            break
        else:
            props.update(key=str(len(grouped) + 1), m=round(line.length))
            representatives[signature].append((line, props))
            grouped.append(props)
    return grouped


def base_lines(edges):
    groups = defaultdict(list)
    portals, incidence = set(), Counter()
    ramps, surface = set(), Counter()
    for edge in edges:
        key = tuple(edge[k] for k in ('rank', 'name', 'ref', 'layer', 'bridge', 'tunnel', 'link'))
        meta = (edge['axis_id'], tuple(sorted(edge.get('via', ())))) if key[0] in (1, 2) and not edge['link'] else ('', ())
        groups[key + meta].append((*edge['nodes'], edge['line'], edge))
        if key[0] in (1, 2):
            if edge['layer'] or edge['bridge'] or edge['tunnel']:
                ramps.update(edge['nodes'])
            elif not edge['link']:
                surface.update(edge['nodes'])
        if key[0] in (1, 2) and not edge['link']:
            incidence.update(edge['nodes'])
            if edge['bridge'] or edge['tunnel'] or edge['assigned'] or edge['circle']:
                portals.update(edge['nodes'])
            portals.update(node for node, _ in edge.get('next', ()))
    # Preserve the exact portal vertex when the same named surface street
    # continues as another arm of a fork (Khánh Hội, An Sương).
    split = {node for node in portals if incidence[node] > 2}
    # Split only the receiving surface at raised approaches. Keep the
    # uninterrupted bridge deck even where an exit joins mid-span.
    at_grade = split | {node for node in ramps if surface[node] >= 2}
    features, segments, members, refs = [], [], [], []
    for (rank, name, ref, layer, bridge, tunnel, link, axis_id, via), parts in groups.items():
        breaks = split if bridge or tunnel or layer else at_grade
        for line, used in chains(parts, breaks if rank in (1, 2) and not link else ()):
            row = feature(line if any(e['circle'] for e in used) else sh.simplify(line, 0.8), rank=rank, n=name, ref=ref, layer=layer,
                          bridge=bridge, tunnel=tunnel, link=link, state='base')
            features.append(row)
            if rank not in (1, 2) or link:
                continue
            props = row['properties']
            if axis_id:
                props['axisId'] = axis_id
                if used[0]['axis'] != name:
                    props['axis'] = used[0]['axis']
            if via:
                props.update(via=list(via))
            segments.append((line, used[0], used[-1]))
            members.append(used)
            refs.append(len(features))  # one-based, negative means reverse
    paths = []
    for parts in through_paths(segments):
        group = [e for i, _ in parts for e in members[i]]
        if not any(e['assigned'] or e['bridge'] or e['tunnel'] or e.get('via') for e in group):
            continue
        for e in group:
            e['path'] = len(paths)
        paths.append([-refs[i] if reverse else refs[i] for i, reverse in parts])
    return features, paths


def complete_boundary_decks(edges, reference):
    """Continue only a clipped deck, only for matching recorded journeys.

    The neighbouring province's reference layer overlaps ours by 30 m.
    A missing endpoint ID marks a cut. Check the last 15 m on the same
    carriageway before removing the overlap. Never join two graph nodes.
    """
    decks = defaultdict(list)
    for f in reference:
        p = f['properties']
        if p.get('bridge') and p.get('n') and p.get('ref') and p['rank'] in (1, 2):
            key = p['n'], p['ref'], p['rank'], p['layer']
            decks[key].append(project(sh.geometry.shape(f['geometry']), UTM))
    result = list(edges)
    for i, e in enumerate(edges):
        if not e['bridge'] or e['link'] or e['restriction'] or not e['direction']:
            continue
        key = e['name'], e['ref'], e['rank'], e['layer']
        if key not in decks or e['line'].length < 15:
            continue
        for side, node in enumerate(e['nodes']):
            if not isinstance(node, tuple):
                continue
            source = e['line'] if side else sh.reverse(e['line'])
            tip = sh.get_point(source, -1)
            overlap = substring(source, -15, source.length)
            matches = []
            for target in decks[key]:
                if target.distance(tip) > 1:
                    continue
                cut = target.project(tip)
                if not 15 <= min(cut, target.length-cut) <= 40:
                    continue
                if cut > target.length / 2:
                    target, cut = sh.reverse(target), target.length-cut
                if sh.hausdorff_distance(overlap, substring(target, cut-15, cut), densify=.25) <= 1:
                    matches.append(substring(target, cut, target.length))
            if len(matches) == 1:
                joined = sh.LineString([*source.coords, *list(matches[0].coords)[1:]])
                result[i] = dict(e, line=joined if side else sh.reverse(joined))
                break
    return result


def corridor_network(folder):
    """Keep the other tabs' stop indices intact. Store changed shapes on corridor bands."""
    network = json.loads((DATA / 'network.json').read_bytes())
    routes = json.loads((folder / 'routes.geojson').read_bytes())
    stops = json.loads((folder / 'stops.geojson').read_bytes())
    by_key = {f['id']: f for f in routes['features']}
    points = {f['properties']['StopId']: f['geometry']['coordinates'] for f in stops['features']}
    if len(by_key) != len(routes['features']) or len(points) != len(stops['features']):
        raise ValueError('Duplicate source identifiers')
    changed = {}
    for route in network['routes']:
        for v in route['variants']:
            f = by_key.pop(v['key'])
            if str(f['properties']['RouteNo']) != str(v['raw']):
                raise ValueError(f"Route changed at {v['key']}")
            coords = f['geometry']['coordinates']
            if v['coords'] != coords:
                changed[v['key']] = coords
                v['coords'] = coords
            v['stops'] = f['properties']['StopIds']
            if not set(v['stops']) <= points.keys():
                raise ValueError(f"Missing stops for {v['key']}")
    if by_key:
        raise ValueError(f'New route keys require a catalogue refresh: {list(by_key)}')
    network['stops'] = [dict(id=k, xy=v) for k, v in points.items()]
    return network, changed, '/'.join(reversed(routes['metadata']['retrievalFinished'][:10].split('-')))


def build(path, output, ebms, axes=AXES, updates=UPDATES):
    network, changed, snapshot = corridor_network(ebms)
    city = project(sh.geometry.shape(json.loads((DATA / 'city.json').read_bytes())), UTM)
    sh.prepare(city)
    edges = read_roads(path)
    sources = load_axes(edges, axes, updates, KINDS)
    connections = sources.pop('links')
    promote_axes(edges, network)
    restore_portal_rank(edges)
    mark_bus_connectors(edges)
    print('Main roundabout arcs:', sum(e['circle'] and e['rank'] in (1, 2) for e in edges), flush=True)
    features, paths = base_lines(edges)
    print('Joined roads:', sources, 'through paths:', len(paths), flush=True)
    original = json.loads((DATA / 'rings.json').read_bytes())['members']
    rings = extend_rings(edges, original)
    rim = [feature(e['line'], ring=rings[e['way']], pending=False, paired=False)
           for e in edges if e['way'] in rings and e['way'] not in original]
    reference = json.loads((DATA / 'dong-nai.json').read_bytes())['features']
    display = complete_boundary_decks(edges, reference) + list(itinerary_joins(edges, network))
    bands = bus_bands(display, network, rings)
    for variants in bands.values():
        for band in variants:
            if band['key'] in changed:
                band['coords'] = changed[band['key']]
    print('Width bands for', len(bands), 'bus routes,', sum(map(len, bands.values())), 'variants', flush=True)
    groups, statistics = assess(edges, network, city)
    candidates = []
    strokes, local = axis_strokes(display, network, bands, rings, project, UTM, feature)
    strokes, local = dan_chu(strokes, local, network)
    for parts in groups.values():
        for line, used in chains(parts):
            if line.length < MIN_GAP:
                continue
            shown = sh.simplify(line, 0.8)
            representative = max(used, key=lambda e: e['line'].length)
            name = representative['name'] or representative['axis'] or representative.get('via_name')
            if len({e['name'] for e in used}) > 1:
                # A gap spanning the approaches is not the length of the
                # bridge. Label it by the parent road or the crossing.
                crossing = next((e for e in used if e.get('via_name')), None)
                if crossing:
                    title = crossing['name']
                    name = ('Qua ' + title[0].lower() + title[1:] if title.startswith(('Cầu ', 'Hầm '))
                            else crossing['via_name'])
                else:
                    name = representative['axis'] or name
            props = {k: representative[k] for k in ('rank','ref','layer','bridge','tunnel','link')}
            candidates.append((shown, dict(**props, n=name, state='gap', ways=sorted({e['way'] for e in used}))))
    grouped = group_parallel(candidates)
    wards = network['wards']
    ward_tree = sh.STRtree([project(sh.geometry.shape(ward['geometry']), UTM) for ward in wards])
    locations = {}
    for line, props in candidates:
        if props['key'] not in locations:
            middle = line.interpolate(0.5, normalized=True)
            hits = ward_tree.query(middle, predicate='covered_by')
            locations[props['key']] = wards[hits[0]]['name'] if len(hits) else ''
        props['ward'] = locations[props['key']]
    features.extend(feature(line, **props) for line, props in candidates)
    result = dict(type='FeatureCollection', features=features, rivers=river_labels(),
                  snapshot=snapshot, minGap=MIN_GAP, busBands=bands, strokes=strokes, localPaths=local,
                  ringJoins=rim, axisPaths=paths, axisSources=sources, axisLinks=connections)
    output.write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'{len(edges):,} OSM edges, {len(features):,} display lines, {len(grouped):,} candidate stretches')
    print('Sampled geometry by state (carriageway-km):', {k: round(v / 1000, 1) for k, v in statistics.items()})
    print('Bridge and tunnel edges:', sum(e['bridge'] for e in edges), sum(e['tunnel'] for e in edges))
    for p in grouped[:12]:
        print(p['key'], p['rank'], p['n'], p['m'], p['ways'][:4])


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--roads', type=Path, default=ROAD)
    cli.add_argument('--axes', type=Path, default=AXES)
    cli.add_argument('--updates', type=Path, default=UPDATES)
    cli.add_argument('--output', type=Path, default=DATA / 'corridor-review.json')
    cli.add_argument('--ebms', type=Path, default=PACKAGE / '11_eBMS_hien_hanh')
    args = cli.parse_args()
    build(args.roads, args.output, args.ebms, args.axes, args.updates)
