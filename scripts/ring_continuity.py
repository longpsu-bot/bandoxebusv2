"""Repair display gaps without changing OSM relations or inferring bus service."""
from collections import Counter, defaultdict
from math import cos, hypot, radians

import shapely as sh


def vector(a, b):
    return b[0] - a[0], b[1] - a[1]


def straight(a, b):
    return a[0]*b[0] + a[1]*b[1] >= cos(radians(25)) * hypot(*a) * hypot(*b) > 0


def short_approaches(edges, members, present):
    """One short edge between directed members of the same numbered road.

    Only infer the display class. A bridge can anchor the relation even
    when restricted, but its bus access and direction remain untouched.
    """
    incoming, outgoing = defaultdict(list), defaultdict(list)
    candidates = []
    for edge in edges:
        if edge['rank'] != 1 or not edge.get('ref') or edge['link']:
            continue
        ring = members.get(edge['way'])
        if ring is None and (present[edge['way']] != 1 or edge['restriction']
                             or edge['line'].length > 40):
            continue
        xy = sh.get_coordinates(edge['line'])
        a, b = zip(edge['nodes'], (tuple(xy[0]), tuple(xy[-1])))
        if edge['direction'] < 0:
            a, b, xy = b, a, xy[::-1]
        if ring is None:
            candidates.append((edge, a, b))
        elif edge['direction']:
            incoming[b].append((edge, ring, vector(xy[-2], xy[-1])))
            outgoing[a].append((edge, ring, vector(xy[0], xy[1])))

    for edge, start, end in candidates:
        options = []
        for a, b in [(start, end)] if edge['direction'] else [(start, end), (end, start)]:
            direction = vector(a[1], b[1])
            for prev, ring, approach in incoming[a]:
                for nxt, other, departure in outgoing[b]:
                    if ring != other or not (prev['ref'] == edge['ref'] == nxt['ref']):
                        continue
                    if not (straight(approach, direction) and straight(direction, departure)):
                        continue
                    same = [p['name'] == edge['name'] for p in (prev, nxt)]
                    if all(same) and not edge['direction']:
                        options.append(ring)
                    elif (edge['direction'] and any(same) and not all(same)
                          and (nxt if same[0] else prev).get('bridge')):
                        options.append(ring)
        if len(options) == 1:
            yield edge['way'], options[0]


def extend_rings(edges, members):
    """Return a copy with short, unambiguous through movements on each ring."""
    names = {(e['name'], e['rank']) for e in edges
             if e['way'] in members and e['name'] and e['rank'] in (1, 2)}
    by_start, by_end = defaultdict(list), defaultdict(list)
    roundabouts = defaultdict(set)
    present = Counter()
    paths = {}
    for i, edge in enumerate(edges):
        key = (edge['name'], edge['rank'])
        present[edge['way']] += 1
        if key not in names:
            if edge['name'].casefold().startswith(('vòng xoay ', 'bùng binh ')):
                for node in edge['nodes']:
                    roundabouts[node].add(edge['name'])
            continue
        if not edge['direction'] or edge['link'] or edge['restriction']:
            continue
        a, b = edge['nodes']
        xy = sh.get_coordinates(edge['line'])
        if edge['direction'] < 0:
            xy, a, b = xy[::-1], b, a
        start, end = (key, a, tuple(xy[0])), (key, b, tuple(xy[-1]))
        by_start[start].append(i)
        by_end[end].append(i)
        paths[i] = start, end, edge['line'].length

    # A short approach may end at a roundabout. Require a continuation on
    # the far side of that same junction, never colour the circulating lanes.
    termini = defaultdict(list)
    for i, (a, b, _) in paths.items():
        ring = members.get(edges[i]['way'])
        if ring is not None:
            for side, end in enumerate((a, b)):
                for name in roundabouts.get(end[1], ()):
                    termini[ring, end[0], name, side].append(end[2])

    def continues(node, heading, ring, side):
        for name in roundabouts.get(node[1], ()):
            for target in termini[ring, node[0], name, side]:
                offset = vector(node[2], target)
                if hypot(*offset) < 75 and straight(heading, offset):
                    return True
        return False

    def follow(first, ring, side, forward, backward):
        start, end, _ = paths[first]
        previous, current = (start, end) if side == 0 else (end, start)
        chain = []
        length = 0.
        # Require reciprocal continuity at the same node and coordinates.
        while len(forward[current]) == 1 and len(backward[current]) == 1:
            i = forward[current][0]
            a, b, span = paths[i]
            nxt = (b, a)[side]
            heading = vector(current[2], nxt[2])
            if not straight(vector(previous[2], current[2]), heading):
                return []
            way = edges[i]['way']
            if way in members:
                return chain if members[way] == ring else []
            length += span
            if length > 300 or i in chain:
                return []
            chain.append(i)
            if length <= 45 and continues(nxt, heading, ring, side):
                return chain
            previous, current = current, nxt
        return []

    accepted = defaultdict(dict)
    for first in paths:
        ring = members.get(edges[first]['way'])
        if ring is None:
            continue
        for side, (forward, backward) in enumerate(((by_start, by_end), (by_end, by_start))):
            for i in follow(first, ring, side, forward, backward):
                accepted[edges[i]['way']][i] = ring

    # Membership is keyed by way. Require every constituent edge to pass.
    result = dict(members)
    for way, matches in accepted.items():
        if len(matches) == present[way] and len(set(matches.values())) == 1:
            result[way] = next(iter(matches.values()))
    result.update(short_approaches(edges, members, present))
    return result
