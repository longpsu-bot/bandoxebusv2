"""Project bus traces onto compatible streets for the map only, in local metres."""
import json
import math

import numpy as np
import shapely as sh

SCALE = np.array([109300., 110600.])


def path_samples(coords):
    # Remove short out-and-back stop connectors before estimating headings.
    cleaned = []
    for point in np.asarray(coords) * SCALE:
        p = tuple(point)
        while len(cleaned) >= 2:
            a, b = cleaned[-2:]
            ab, bc = math.dist(a, b), math.dist(b, p)
            if max(ab, bc) > 35 or math.dist(a, p) > 0.43 * (ab + bc):
                break
            cleaned.pop()
        if not cleaned or math.dist(cleaned[-1], p) > 0.35:
            cleaned.append(p)
    line = sh.simplify(sh.LineString(cleaned), 0.85, preserve_topology=False)
    return sh.get_coordinates(sh.segmentize(line, 52.))


def headings(coords):
    length = np.r_[0., np.cumsum(np.linalg.norm(np.diff(coords, axis=0), axis=1))]

    def direction(sign):
        target = length + sign * 32.
        point = np.column_stack([np.interp(target, length, axis) for axis in coords.T])
        v = sign * (point - coords)
        return v / np.maximum(1.e-9, np.linalg.norm(v, axis=1)[:, None])
    return np.column_stack((coords, direction(-1.), direction(1.)))


def streets(data):
    # Match the actual streets used by the base map. Local streets have a
    # tighter search radius to avoid pulling a trunk onto a parallel alley.
    lines = []
    ranks = []
    for source in ('roads', 'local'):
        for feature in json.loads((data / (source + '.json')).read_bytes())['features']:
            geom = feature['geometry']
            parts = [geom['coordinates']] if geom['type'] == 'LineString' else geom['coordinates']
            lines.extend(parts)
            ranks.extend([feature['properties'].get('rank', 5)] * len(parts))
    points = np.asarray([xy for line in lines for xy in line]) * SCALE
    sizes = np.asarray([len(line) for line in lines])
    keep = np.ones(len(points), dtype=bool)
    keep[sizes.cumsum()-1] = False
    starts = points[keep]
    vectors = points[1:][keep[:-1]] - starts
    lengths = np.linalg.norm(vectors, axis=1)
    rank = np.repeat(ranks, sizes-1)
    valid = lengths > 0.8
    return starts[valid], vectors[valid], lengths[valid], rank[valid]


def cross(u, v):
    return u[:, 0]*v[:, 1] - u[:, 1]*v[:, 0]


def project(data, samples):
    start, vectors, length, rank = streets(data)
    tree = sh.STRtree(sh.linestrings(np.stack((start, start+vectors), axis=1)))
    points = samples[:, :2]
    previous, following = samples[:, 2:4], samples[:, 4:]
    source, road = tree.query(sh.points(points), predicate='dwithin', distance=18.)
    unit = vectors / length[:, None]
    along = ((points[source] - start[road])*unit[road]).sum(axis=1)
    foot = start[road] + np.clip(along, 0., length[road])[:, None]*unit[road]
    distance = np.linalg.norm(points[source]-foot, axis=1)
    # Penalize projections past the ends of short segments. An orthogonal
    # road crossing the bus path is never a candidate on a straight run.
    penalty = np.maximum(0., np.maximum(-along, along-length[road]))
    local = rank[road] == 5
    base = distance + local*2.5 + 0.8*penalty
    allowed = (distance <= np.where(local, 8., 18.)) & (penalty < 12.)

    def best(direction):
        similarity = np.abs((direction[source]*unit[road]).sum(axis=1))
        score = base + 60.*(1. - similarity)
        ok = allowed & (similarity > 0.91) & (score < 19.)
        ids = np.flatnonzero(ok)
        order = ids[np.lexsort((road[ids], score[ids], source[ids]))]
        unique, first = np.unique(source[order], return_index=True)
        matches = np.full(len(points), -1, dtype=int)
        cost = np.full(len(points), np.inf)
        matches[unique] = order[first]
        cost[unique] = score[order[first]]
        return matches, cost

    a, ca = best(previous)
    b, cb = best(following)
    preferred = np.where(ca < cb, a, b)
    ok = preferred >= 0
    result = points.copy()
    result[ok] = foot[preferred[ok]]
    # At turns, join the two fitted streets at their geometric intersection
    # only when both reference segments actually reach the corner.
    corners = np.flatnonzero((a >= 0) & (b >= 0) & (np.abs(cross(previous, following)) > 0.44))
    i, j = road[a[corners]], road[b[corners]]
    sine = cross(unit[i], unit[j])
    use = np.abs(sine) > 0.45
    corners, i, j, sine = corners[use], i[use], j[use], sine[use]
    delta = start[j]-start[i]
    t, u = cross(delta, unit[j])/sine, cross(delta, unit[i])/sine
    intersections = start[i] + t[:, None]*unit[i]
    valid = ((t >= -2.5) & (u >= -2.5) & (t <= length[i]+2.5) & (u <= length[j]+2.5)
             & (np.linalg.norm(points[corners]-intersections, axis=1) <= 18.))
    result[corners[valid]] = intersections[valid]
    print('Aligned samples', int(ok.sum()), '/', len(points), 'fitted corners', int(valid.sum()))
    return result


def align_routes(data, routes):
    variants = [v for r in routes if r['code'] not in ('MRT1','SWB1') for v in r['variants']]
    tracks = [headings(path_samples(v['coords'])) for v in variants]
    fitted = project(data, np.concatenate(tracks))
    offset = 0
    for v, track in zip(variants, tracks):
        part = fitted[offset:offset+len(track)]
        offset += len(track)
        # Drop redundant survey vertices once parallel traces have a common axis.
        path = sh.simplify(sh.LineString(part), 0.60, preserve_topology=False)
        if path.length > 0:
            v['coords'] = (sh.get_coordinates(path) / SCALE).tolist()
