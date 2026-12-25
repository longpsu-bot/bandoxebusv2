"""Draw one stroke per physical carriageway, retaining the codes on each interval.

The OSM lines provide shape only. Service comes from eBMS samples, and the
original variants remain the source for individual route inspection.
"""
from collections import Counter, defaultdict

import numpy as np
import shapely as sh
from shapely.ops import substring
from joined_roads import continuation


def carriageways(edges, rings):
    """Follow matching endpoints across bridges and name changes, never across a gap."""
    parts, at = [], defaultdict(list)
    for edge in edges:
        rank = 0 if edge['way'] in rings else edge['rank']
        if ((edge['link'] and not edge.get('bus_connector')) or edge['restriction'] or edge.get('side_lane')
                or (edge['rank'] not in (1, 2) and edge['way'] not in rings)):
            continue
        xy = sh.get_coordinates(edge['line'])
        nodes = edge['nodes']
        direction = edge['direction']
        if direction < 0:
            xy, nodes = xy[::-1], nodes[::-1]
        i = len(parts)
        # Include the entry and exit ramps that share a flyover's name.
        flyover = edge['name'].casefold().startswith('cầu vượt ')
        parts.append((rank, bool(direction), xy, flyover, edge))
        for side, node in enumerate(nodes):
            p, q = (xy[0], xy[1]) if not side else (xy[-1], xy[-2])
            v = (q - p) / max(np.linalg.norm(q-p), 1e-6)
            # Keep arcs independent of tangent exits and avoid a station
            # wrap mapping short turns onto the far side of a circle.
            if not edge.get('circle'):
                at[node, tuple(p), rank, bool(direction), edge.get('guide', False)].append(((i, side), v))

    # At forks continue only along a clear, reciprocal through movement.
    # Preserve other arms as separate tracks with their exact common endpoint.
    best = {}
    for (node, *_), ends in at.items():
        for (i, side), v in ends:
            options = sorted((float(v @ w), b) for b, w in ends
                             if i != b[0] and (not parts[i][1] or side != b[1]))
            # A flyover ramp can be straighter than the through street.
            # In a fork keep each level separate at its actual common node.
            if len(ends) > 2:
                options = [(dot, b) for dot, b in options if parts[b[0]][3] == parts[i][3]]
                # At a fork use a reviewed, aligned movement first. Preserve
                # the original heading, grade, direction and reciprocal tests.
                ranked = [(continuation(parts[i][4], parts[b[0]][4], node), dot, b)
                          for dot, b in options if dot < -.86]
                priority = max((p for p, _, _ in ranked), default=0)
                if priority:
                    options = [(dot, b) for p, dot, b in ranked if p == priority]
            if options and (len(ends) == 2 or (options[0][0] < -.86 and
                           (len(options) == 1 or options[1][0] - options[0][0] > .08))):
                best[i, side] = options[0][1]
    pairs = {a:b for a,b in best.items() if best.get(b) == a}
    seen = set()
    for closed in (False, True):
        for first, (rank, directed, _, _, _) in enumerate(parts):
            if first in seen:
                continue
            side = int((first,0) in pairs and not directed)
            if not closed and (first,side) in pairs:
                continue
            coords, metadata, i = [], [], first
            while i not in seen:
                seen.add(i)
                path = parts[i][2][::-1] if side else parts[i][2]
                assert not coords or np.array_equal(coords[-1], path[0])
                coords.extend(path[1:] if coords else path)
                edge = parts[i][4]
                meta = (parts[i][3], edge['name'], edge['layer'], edge.get('lane_priority', 0),
                        edge['bridge'], edge.get('promoted', False), edge.get('axis_id', ''),
                        edge.get('tunnel', False) and bool(edge.get('assigned') or edge.get('via')),
                        edge.get('tunnel', False) or edge['layer'] < 0,
                        edge.get('bus_connector', False))
                metadata.extend([meta] * (len(path) - 1))
                other = pairs.get((i,1-side))
                if other is None:
                    break
                i, side = other
            xy = np.array(coords)
            distinct = (np.diff(xy,axis=0) != 0).any(axis=1)
            if distinct.any():
                yield rank, directed, sh.LineString(xy[np.r_[True,distinct]]), np.array(metadata, dtype=object)[distinct]


def trace_samples(xy):
    """Use short oriented samples even on very long straight itinerary edges."""
    delta = np.diff(xy, axis=0)
    meters = np.linalg.norm(delta, axis=1)
    n = np.ceil(meters / 5).astype(int)
    edge = np.repeat(np.arange(len(n)), n)
    step = meters[edge] / n[edge]
    progress = (np.arange(len(edge)) - (n.cumsum()-n)[edge] + .5) / n[edge]
    return (xy[edge] + progress[:,None] * delta[edge], delta[edge] / meters[edge,None], step, edge)


class Roads:
    """Project onto the actual pieces of a road, not a chord through its bends."""
    def __init__(self, tracks):
        self.tracks = tracks
        self.rank, self.directed = map(np.array, zip(*[t[:2] for t in tracks]))
        self.length = np.array([t[2].length for t in tracks])
        meta = np.concatenate([t[3] for t in tracks])
        self.raised = meta[:, 0].astype(bool)
        self.name, self.layer = meta[:, 1], meta[:, 2].astype(int)
        self.priority = meta[:, 3].astype(int)
        self.deck = meta[:, 4].astype(bool)
        self.promoted = meta[:, 5].astype(bool)
        self.axis = meta[:, 6]
        self.has_underpass = np.array([t[3][:, 7].any() for t in tracks], dtype=bool)
        self.connector = meta[:, 9].astype(bool)
        xy, ids = sh.get_coordinates([t[2] for t in tracks], return_index=True)
        keep = ids[1:] == ids[:-1]
        self.index = ids[:-1][keep]
        self.start = xy[:-1][keep]
        delta = np.diff(xy,axis=0)[keep]
        self.span = np.linalg.norm(delta,axis=1)
        self.unit = delta / self.span[:,None]
        # Lane tapers at a bridge abutment can pivot briefly through more
        # than 24 degrees. Read the heading over the connected track too.
        tangent = delta.copy()
        same = self.index[1:] == self.index[:-1]
        adjacent = self.unit * np.minimum(self.span[:, None], 12)
        tangent[1:] += adjacent[:-1] * same[:, None]
        tangent[:-1] += adjacent[1:] * same[:, None]
        self.tangent = tangent / np.maximum(np.linalg.norm(tangent, axis=1)[:, None], 1e-6)
        self.base = (np.cumsum(self.span)-self.span
                     - (self.length.cumsum()-self.length)[self.index])
        self.tree = sh.STRtree(sh.linestrings(np.stack([self.start,self.start+delta],axis=1)))

    def project(self, xy, unit, ranks, stops=None):
        i, j = self.tree.query(sh.points(xy), predicate='dwithin', distance=18)
        road = self.index[j]
        cosine = (unit[i]*self.unit[j]).sum(axis=1)
        aligned = np.where(self.directed[road], cosine, np.abs(cosine))
        through = (unit[i]*self.tangent[j]).sum(axis=1)
        through = np.where(self.directed[road], through, np.abs(through))
        limit = np.cos(np.radians(24))
        taper = (self.span[j] <= 25) & (aligned >= .8) & (through >= limit)
        valid = ((aligned >= limit) | taper) & (self.rank[road] == ranks[i])
        valid &= ~self.connector[j] | ((aligned >= limit) & (sh.distance(sh.points(xy[i]), self.tree.geometries[j]) <= 12))
        i, j, road, aligned = i[valid], j[valid], road[valid], aligned[valid]
        offset = xy[i] - self.start[j]
        raw = (offset*self.unit[j]).sum(axis=1)
        along = np.clip(raw,0,self.span[j])
        dist = np.linalg.norm(offset - self.unit[j]*along[:,None],axis=1)
        # Prefer the continuous surface road over a brief excursion onto an
        # adjacent flyover when both candidates fit the same direction.
        cost = dist + 26*(1-aligned) + 12*self.raised[j] + 2*np.abs(raw-along)
        order = np.lexsort((j,cost,i))
        ids, first = np.unique(i[order],return_index=True)
        pick = order[first]
        # For multiple lanes of the same street prefer its bus lane, then
        # the through carriageway over a parallel two-wheeler lane. Do not
        # change street, grade, direction or move past an actual fork.
        nearest = np.zeros(len(xy), dtype=int)
        nearest[ids] = j[pick]
        ref = nearest[i]
        parallel = (self.directed[road] & (self.name[j] != '') & (self.name[j] == self.name[ref])
                    & (self.layer[j] == self.layer[ref]) & (self.priority[j] > self.priority[ref])
                    & ((dist <= 12) | (self.priority[j] == 2))
                    & ((self.unit[j] * self.unit[ref]).sum(axis=1) > .98)
                    & (np.abs(raw - along) < .5))
        if parallel.any():
            cost[parallel] -= 18 * (self.priority[j[parallel]] - self.priority[ref[parallel]])
            pick = np.lexsort((j, cost, i))[first]
        # The surface lanes can share an axis with an underpass. An eBMS
        # trace between them sometimes alternates lanes every few metres.
        # Break ties only between already aligned candidates on the same
        # level. Both stops must favour the same directed surface track.
        if stops is not None and len(stops.geometries) >= 2 and self.has_underpass[road[pick]].any():
            nearest[ids] = j[pick]
            ref = nearest[i]
            other = self.index[ref]
            ambiguous = np.flatnonzero(
                self.has_underpass[other] & (road != other) & self.directed[road] & self.directed[other]
                & (self.axis[j] != '') & (self.axis[j] == self.axis[ref]) & (ranks[i] != 0)
                & (self.layer[j] == 0) & (self.layer[ref] == 0) & ~self.deck[j] & ~self.deck[ref]
                & (self.priority[ref] < 2) & (dist <= 12) & (np.abs(raw - along) < 1)
                & ((self.unit[j] * self.unit[ref]).sum(axis=1) > .96))
            prefer = np.zeros(len(j), dtype=bool)
            for a, b in set(zip(road[ambiguous], other[ambiguous])):
                candidate, rival = self.tracks[a][2], self.tracks[b][2]
                points = stops.geometries[stops.query(candidate, predicate='dwithin', distance=12)]
                points = points[sh.distance(points, candidate) + 5 < sh.distance(points, rival)]
                if len(points) < 2:
                    continue
                anchors = np.sort(sh.line_locate_point(candidate, points))
                subset = ambiguous[(road[ambiguous] == a) & (other[ambiguous] == b)]
                progress = self.base[j[subset]] + along[subset]
                for start, end in zip(anchors, anchors[1:]):
                    if 50 <= end-start <= 1500:
                        prefer[subset[(start <= progress) & (progress <= end)]] = True
            if prefer.any():
                pick = np.lexsort((j, cost, ~prefer, i))[first]
        # A local two-way street promoted by proximity to a curated route
        # may follow the old crossing below two one-way decks. Keep the
        # same through deck when it is present on BOTH sides of that run.
        shadow = self.promoted[j[pick]] & ~self.directed[road[pick]] & ~self.deck[j[pick]]
        for a, b in np.flatnonzero(np.diff(np.r_[False, shadow, False])).reshape(-1, 2):
            if a == 0 or b == len(pick) or ids[b]-ids[a-1] != b-a+1:
                continue
            left, right = pick[a-1], pick[b]
            if not (road[left] == road[right] and self.directed[road[left]]):
                continue
            sub = order[first[a]:first[b]]
            sub = sub[(road[sub] == road[left]) & self.deck[j[sub]]]
            valid_ids, at = np.unique(i[sub], return_index=True)
            if len(valid_ids) == b-a:
                pick[a:b] = sub[at]
        winner = np.full(len(xy),-1,dtype=int)
        station = np.zeros(len(xy))
        winner[ids] = road[pick]
        station[ids] = self.base[j[pick]] + along[pick]
        deck = np.zeros(len(xy), dtype=bool)
        deck[ids] = self.deck[j[pick]]
        return winner, station, deck


def stop_runs(index, road, station, xy, rank, stops):
    """Find an interrupted through journey with its own stop on the missing part."""
    for a, b in np.flatnonzero(np.diff(np.r_[False, road < 0, False])).reshape(-1, 2):
        if not a or b == len(road):
            continue
        k = road[a-1]
        if road[b] != k or not index.directed[k] or index.rank[k] == 0:
            continue
        start, end = station[a-1], station[b]
        span = end - start
        if not 32 <= span <= 850 or not np.any(rank[a:b] == 3):
            continue
        if np.any((rank[a:b] != 3) & (rank[a:b] != index.rank[k])):
            continue
        trace = sh.LineString(xy[a-1:b+1])
        if abs(trace.length - span) > .08 * span:
            continue
        if not stops.query(trace, predicate='dwithin', distance=6).size:
            continue
        segment = substring(index.tracks[k][2], start, end)
        offset = sh.hausdorff_distance(trace, segment, densify=.25)
        if offset <= 12:
            yield k, start, end, a, b, None
        elif 150 <= span <= 400 and offset <= 20:
            # A displaced trace must repeat on multiple routes, and must
            # not have a better match on a different primary carriageway.
            # Shared eBMS geometry can repeat the same offset across codes.
            near = index.tree.query(trace, predicate='dwithin', distance=12)
            if not np.any(index.index[near] != k):
                yield k, start, end, a, b, trace.wkb


def intervals(index, xy, unit, step, rank, code, covered, stops, pending=None):
    # Work in journey order, not one width run at a time. A brief rank
    # change must not leave two hanging ends on the very same road.
    main = rank < 3
    road = np.full(len(xy), -1, dtype=int)
    s = np.zeros(len(xy))
    deck = np.zeros(len(xy), dtype=bool)
    road[main], s[main], deck[main] = index.project(xy[main], unit[main], rank[main], stops)
    t = step.cumsum() - step/2
    supported = np.zeros(len(s),dtype=bool)
    # A small stop offset or one bad tangent is not a reason to cut a track.
    # Both longitudinal continuity and the same journey are required.
    local = np.cumsum(step * ~main)
    assigned = np.cumsum(road >= 0)
    for k in np.unique(road[road >= 0]):
        pos = np.flatnonzero(road == k)
        chain = s[pos]
        dist = np.diff(t[pos])
        advance = np.abs(np.diff(chain))
        across_turn = (np.diff(local[pos]) > 0) & ((advance > 19) | (dist > advance + 10))
        split = (dist > 32) | (advance > dist + 13) | across_turn
        # Two consecutive samples can project onto opposite ends of a
        # short bend. Follow that same street only while the whole bend
        # stays inside the matching radius of the two samples.
        bend = (split & (np.diff(pos) == 1) & (advance <= 25)
                & ((unit[pos[:-1]] * unit[pos[1:]]).sum(axis=1) >= .96))
        for i in np.flatnonzero(bend):
            turn = substring(index.tracks[k][2], chain[i], chain[i+1])
            if sh.hausdorff_distance(turn, sh.LineString(xy[pos[i]:pos[i+1]+1])) <= 18:
                split[i] = False
        # Short unclassified stretches inside an otherwise continuous
        # carriageway must have direct evidence all along that same track.
        gap = (split & (dist <= 85) & (advance >= 12) & (np.abs(dist-advance) <= 6)
               & (np.diff(assigned[pos]) == 1) & (np.diff(local[pos]) > 0))
        for i in np.flatnonzero(gap):
            along = substring(index.tracks[k][2], chain[i], chain[i+1])
            part = sh.LineString(xy[pos[i]:pos[i+1]+1])
            if sh.hausdorff_distance(along, part, densify=.25) <= 8:
                split[i] = False
        # A bus trace can include a short dogleg to the stop marker. Require
        # adjacent matches to this same track, no intervening main road,
        # consistent travel direction and a stop of this particular variant.
        possible = (split & (advance <= 32) & (dist <= 65) & (np.diff(assigned[pos]) == 1)
                    & ((unit[pos[:-1]] * unit[pos[1:]]).sum(axis=1) > .85))
        if possible.any():
            for i in np.flatnonzero(possible):
                detour = sh.LineString(xy[pos[i]:pos[i+1]+1])
                # At an oblique stop the nearest pair of matched samples
                # can be slightly farther apart than the stop itself.
                # Require the entire stop visit to hug this carriageway.
                if advance[i] > 21:
                    road_part = substring(index.tracks[k][2], chain[i], chain[i+1])
                    if (dist[i] > advance[i]+14 or
                            sh.hausdorff_distance(detour, road_part, densify=.25) > 12):
                        continue
                same_deck = (deck[pos[i]] and deck[pos[i+1]] and dist[i] <= 40
                             and advance[i] <= 12 and all(sh.Point(xy[j]).distance(index.tracks[k][2]) < 8
                                                         for j in (pos[i], pos[i+1])))
                if same_deck or stops.query(detour, predicate='dwithin', distance=6).size:
                    split[i] = False
        cuts = np.flatnonzero(split) + 1
        for group in np.split(pos,cuts):
            if not len(group):
                continue
            at = s[group]
            start = max(0.,float(np.min(at-step[group]*.5)))
            end = min(index.length[k],float(np.max(at+step[group]*.5)))
            if end - start < min(3, index.length[k]*.6):
                continue
            if start < 7:
                start = 0
            if end > index.length[k]-7:
                end = index.length[k]
            covered[k,code].append((start,end))
            supported[group[0]:group[-1]+1] = True
    if pending is not None:
        for k, start, end, a, b, key in stop_runs(index, road, s, xy, rank, stops):
            if not supported[a:b].any():
                pending[k, key].append((code, start, end, supported[a:b], rank[a:b]))
    return supported


def restore_stop_runs(index, pending, covered):
    for (k, trace), runs in pending.items():
        if trace is not None and len({run[0] for run in runs}) < 3:
            continue
        for code, start, end, matched, ranks in runs:
            covered[k, code].append((start, end))
            matched[:] = True
            ranks[:] = index.rank[k]


def paint(index, covered, feature, export_grades=False):
    # Coverage changes are events in metres on ONE measured line. Every
    # interval is emitted once, regardless of how many buses share it.
    events = defaultdict(lambda: defaultdict(list))
    for (k,code), spans in covered.items():
        for a,b in spans:
            # Sub-metre differences in the location of a turn are below
            # sampling resolution. Use a shared cut, including the exact ends.
            for pos, change in ((a,1),(b,-1)):
                station = 0 if pos < 1 else index.length[k] if pos >= index.length[k]-1 else round(pos)
                events[k][station].append((code,change))
    for k,changes in sorted(events.items()):
        rank, _, line, metadata = index.tracks[k]
        below = []
        if export_grades and metadata[:, 8].any():
            stations = np.r_[0, np.cumsum(np.linalg.norm(np.diff(sh.get_coordinates(line), axis=0), axis=1))]
            runs = np.flatnonzero(np.diff(np.r_[False, metadata[:, 8].astype(bool), False]))
            below = [(stations[a], stations[b]) for a, b in runs.reshape(-1, 2)]
        codes, previous, start = Counter(), (), 0
        for end, updates in sorted(changes.items()):
            for code,delta in updates:
                codes[code] += delta
            current = tuple(sorted(c for c in codes if codes[c]))
            if current == previous:
                continue
            if previous and end-start > .05:
                section = substring(line,start,end)
                if section.length > .05:
                    # Counter holds repeated visits and both directions of a
                    # route. Width encodes the size of its active key set.
                    item = feature(section, rank=rank, codes='|'.join(previous), count=len(previous))
                    ranges = [(max(a, start), min(b, end)) for a, b in below if b > start and a < end]
                    if ranges:
                        item['properties']['underRanges'] = [
                            [(a-start)/(end-start), (b-start)/(end-start)] for a, b in ranges if b-a > .05
                        ]
                    points = item['geometry']['coordinates']
                    if any(pt != points[0] for pt in points[1:]):
                        yield item
            previous, start = current, end


def muted_paths(remaining, strokes, project, utm, feature):
    """Keep unassigned traces visible, trimming pale tails alongside the main ink.

    Never attach a code to a road via this step. A crossing remains visible.
    The other end of a turn meets the coloured stroke instead of floating.
    """
    lines = project(np.array([sh.geometry.shape(f['geometry']) for f in strokes]), utm)
    points, ids = sh.get_coordinates(lines, return_index=True)
    delta = np.diff(points, axis=0)
    span = np.linalg.norm(delta, axis=1)
    keep = (ids[:-1] == ids[1:]) & (span > 0)
    a, b = points[:-1][keep], points[1:][keep]
    unit = delta[keep] / span[keep, None]
    tree = sh.STRtree(sh.linestrings(np.stack((a, b), axis=1)))
    paths = []
    for xy, direction, step, matched in remaining:
        free = np.flatnonzero(~matched)
        # Only the muted display is generalised. Do not discard a nearby
        # crossing or create another main road where the match is uncertain.
        i, j = tree.query_nearest(sh.points(xy[free]), max_distance=11, all_matches=False)
        parallel = np.abs((unit[j] * direction[free[i]]).sum(axis=1)) >= .8
        hide = matched.copy()
        hide[free[i[parallel]]] = True
        # Coordinates for the ends of muted branches where they join an axis.
        starts = xy - direction * (step[:, None] * .5)
        points = np.vstack((starts, 2 * xy[-1] - starts[-1]))
        cuts = np.flatnonzero(np.diff(np.r_[True, hide, True]))
        if not len(cuts):
            continue
        ends = sh.points(points[cuts])
        i, j = tree.query_nearest(ends, max_distance=19, all_matches=False)
        attach = points[cuts].copy()
        attach[i] = sh.get_coordinates(sh.get_point(sh.shortest_line(ends[i], tree.geometries[j]), -1))
        for pair, (first, last) in enumerate(cuts.reshape(-1, 2)):
            branch = points[first:last+1].copy()
            # A short out-and-back stop offset leaves a tiny spur in the ink.
            if first and last < len(xy) and step[first:last].sum() < 12:
                continue
            if first:
                branch[0] = attach[2*pair]
            if last < len(xy):
                branch[-1] = attach[2*pair + 1]
            paths.append(branch)
    if not paths:
        return []
    lines = sh.simplify([sh.LineString(p) for p in paths], .55, preserve_topology=False)
    return feature(sh.multilinestrings(lines[sh.length(lines) > .2]))['geometry']['coordinates']


def axis_strokes(edges,network,bands,rings,project,utm,feature):
    index = Roads(list(carriageways(edges,rings)))
    covered = defaultdict(list)
    pending = defaultdict(list)
    journeys = []
    remaining = []
    stop_points = project(sh.points([stop['xy'] for stop in network['stops']]), utm)
    stop_by_id = {s['id']: p for s, p in zip(network['stops'], stop_points)}
    meters = np.zeros((3,2))
    for route in network['routes']:
        code = route['code']
        if code not in bands:
            continue
        for variant,band in zip(route['variants'],bands[code],strict=True):
            coords = sh.get_coordinates(project(sh.LineString(variant['coords']),utm))
            starts, levels = np.array(band['runs']).T
            xy, unit, step, edges_at = trace_samples(coords)
            if not len(xy):
                continue
            rank = levels[np.searchsorted(starts, edges_at, side='right') - 1]
            stops = sh.STRtree([stop_by_id[i] for i in variant['stops'] if i in stop_by_id])
            matched = intervals(index, xy, unit, step, rank, code, covered, stops, pending)
            journeys.append((band, edges_at, rank))
            remaining.append((xy, unit, step, matched))
    restore_stop_runs(index, pending, covered)
    for (band, ids, rank), (_, _, step, matched) in zip(journeys, remaining, strict=True):
        # Preserve the source vertex sequence, including repeats. Update
        # only local edges whose entire sampled length has been restored.
        begin, levels = np.array(band['runs']).T
        original = levels[np.searchsorted(begin, np.arange(band['count']-1), side='right') - 1]
        to_change = np.unique(ids[(original[ids] == 3) & (rank < 3)])
        if to_change.size:
            for edge in to_change:
                values = rank[ids == edge]
                if np.all(values == values[0]):
                    original[edge] = values[0]
            cut = np.r_[0, np.flatnonzero(np.diff(original)) + 1]
            band['runs'] = np.column_stack([cut, original[cut]]).tolist()
        for r in range(3):
            meters[r] += step[rank == r].sum(), step[matched & (rank == r)].sum()
    strokes = list(paint(index, covered, feature, export_grades=True))
    print('Tracks, strokes, matched km by rank:',len(index.tracks),len(strokes),(meters/1000).round(2),flush=True)
    return strokes, muted_paths(remaining, strokes, project, utm, feature)
