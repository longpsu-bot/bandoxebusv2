"""Check the rendered main carriageways independently of the stroke generator."""
import argparse
from collections import Counter, defaultdict
import csv
import json
from corridor_snapshot import corridor_routes
import os
from pathlib import Path

import numpy as np
from pyproj import Transformer
import shapely as sh


DATA = Path(__file__).resolve().parents[1] / 'public/data'
UTM = Transformer.from_crs(4326, 32648, always_xy=True)
WGS = Transformer.from_crs(32648, 4326, always_xy=True)
THROUGH = frozenset('09 14 16 62-1 62-2 62-7 62-8 62-10 63-1 81 84 139'.split())


def metres(geometry):
    return sh.transform(geometry, UTM.transform, interleaved=False)


def review_file():
    return Path(os.getenv('AXIS_REVIEW_FILE') or DATA / 'corridor-review.json')


def load_strokes(data, network):
    corridor_routes(data, network)
    known = {r['code'] for r in network['routes']} - {'MRT1', 'SWB1'}
    assert set(data['busBands']) == known
    for route in network['routes']:
        code = route['code']
        if code not in known:
            continue
        for v, band in zip(route['variants'], data['busBands'][code], strict=True):
            assert str(v['key']) == band['key'] and len(v['coords']) == band['count'], (code, v['key'])
            assert band['runs'] and band['runs'][0][0] == 0, (code, v['key'])
            prev = -1
            for start, rank in band['runs']:
                assert type(start) is int and prev < start < band['count'] - 1, (code, v['key'], start)
                assert type(rank) is int and rank in (0, 1, 2, 3), (code, v['key'], rank)
                prev = start
    assert isinstance(data.get('strokes'), list) and data['strokes'], 'Missing main-road strokes'
    lines, ranks, codes = [], [], []
    for i, feature in enumerate(data['strokes']):
        assert feature['type'] == 'Feature' and feature['geometry']['type'] == 'LineString', i
        p = feature['properties']
        assert type(p['rank']) is int and p['rank'] in (0, 1, 2), (i, p)
        assert isinstance(p['codes'], str), (i, p)
        labels = p['codes'].split('|')
        assert len(set(labels)) == len(labels) and set(labels) <= known, (i, labels)
        lines.append(sh.geometry.shape(feature['geometry']))
        ranks.append(p['rank'])
        codes.append(frozenset(labels))
    lines = metres(np.asarray(lines))
    assert np.isfinite(sh.get_coordinates(lines)).all()
    bad = np.flatnonzero(~sh.is_valid(lines) | (sh.length(lines) <= 0) | sh.is_empty(lines))
    assert not len(bad), ('Invalid or empty strokes', bad[:20])
    assert set(ranks) == {0, 1, 2}
    return lines, np.asarray(ranks), codes


def hong_bang(data, lines, ranks, codes):
    """One section per metre across each carriageway, including the abutments."""
    names = ['Cầu Ông Buông 1', 'Cầu Ông Buông 2']
    base = [(f['properties']['n'], metres(sh.geometry.shape(f['geometry'])))
            for f in data['features'] if f['properties']['state'] == 'base'
            and f['properties'].get('n') in [*names, 'Hồng Bàng']
            and f['properties']['rank'] == 2 and not f['properties']['link']]
    axes = sh.get_parts(sh.line_merge(sh.multilinestrings([g for _, g in base])))
    decks = [next(g for n, g in base if n == name) for name in names]
    selected = [max(axes, key=lambda line: line.intersection(deck).length) for deck in decks]
    assert selected[0] != selected[1]
    tree = sh.STRtree(lines)
    errors = []
    for i, (name, deck, axis) in enumerate(zip(names, decks, selected)):
        # Keep the forward direction of the original OSM carriageway.
        if axis.project(sh.Point(deck.coords[0])) > axis.project(sh.Point(deck.coords[-1])):
            axis = sh.reverse(axis)
        start = axis.project(sh.Point(deck.coords[0]))
        before, after = ((240, 100), (100, 240))[i]
        assert start >= before and axis.length - start - deck.length >= after
        # Avoid the Phú Lâm roundabout and the branches at the Cây Gõ flyover.
        offsets = np.arange(-before + .5, deck.length + after, 1.)
        station = start + offsets
        centres = sh.line_interpolate_point(axis, station)
        xy = sh.get_coordinates(centres)
        tangent = (sh.get_coordinates(sh.line_interpolate_point(axis, station + 3))
                   - sh.get_coordinates(sh.line_interpolate_point(axis, station - 3)))
        normal = np.column_stack([-tangent[:, 1], tangent[:, 0]])
        normal /= np.linalg.norm(normal, axis=1, keepdims=True)
        # Approach centrelines come within 15 m. Do not count the other
        # carriageway merely because the matching buffers overlap.
        half = np.minimum(12, sh.distance(centres, selected[1 - i]) * .5)
        ends = normal * half[:, None]
        sections = sh.linestrings(np.stack([xy - ends, xy + ends], axis=1))
        s, t = tree.query(sections, predicate='intersects')
        hits = [defaultdict(set) for _ in sections]
        for k, j, geometry in zip(s, t, sh.intersection(sections[s], lines[t])):
            for point in sh.get_parts(geometry):
                if point.geom_type != 'Point':
                    errors.append((name, offsets[k], 'non-point intersection', int(j)))
                    continue
                # Meeting endpoints represent ONE stroke even when the list
                # of serving routes changes exactly at the cross-section.
                hits[k][(round(point.x, 4), round(point.y, 4))].add(int(j))
        counts = Counter()
        for offset, row in zip(offsets, hits):
            if len(row) != 1:
                counts['missing' if not row else 'split'] += 1
                errors.append((name, float(offset), 'positions', len(row), list(row.values())))
                continue
            indices = next(iter(row.values()))
            present = frozenset().union(*(codes[j] for j in indices))
            if any(ranks[j] != 2 for j in indices):
                counts['rank'] += 1
                errors.append((name, float(offset), 'unexpected rank', indices))
            # Route 32 joins Hồng Bàng west of the deck. It is not a through
            # service across either bridge, but may appear on the approach.
            if 0 <= offset <= deck.length and present != THROUGH:
                counts['codes'] += 1
                errors.append((name, float(offset), 'missing/extra', sorted(THROUGH - present),
                               sorted(present - THROUGH), indices))
        print(f'{name} — {len(sections)} sections, {before} m before and {after} m after, '
              f'{dict(counts) or "one stroke and all 12 through routes on the deck"}')
    assert not errors, (len(errors), errors[:6], errors[-3:])


def coincident_strokes(lines):
    """Detect full or partial retracing, regardless of feature direction or splits."""
    lengths = sh.length(lines)
    union_length = sh.union_all(lines).length
    excess = max(0., lengths.sum() - union_length)
    print(f'{len(lines):,} strokes, {lengths.sum()/1000:,.2f} km, repeated geometry {excess:.3f} m')
    if excess > .01:
        a, b = sh.STRtree(lines).query(lines, predicate='intersects')
        use = a < b
        a, b = a[use], b[use]
        common = sh.length(sh.intersection(lines[a], lines[b]))
        examples = [(int(a[q]), int(b[q]), round(float(common[q]), 2))
                    for q in np.argsort(-common)[:10] if common[q] > .001]
        raise AssertionError(('Coincident stroke length in m', excess, examples))


def segments(lines, minimum=0.):
    xy, feature = sh.get_coordinates(lines, return_index=True)
    delta = np.diff(xy, axis=0)
    length = np.linalg.norm(delta, axis=1)
    valid = (feature[1:] == feature[:-1]) & (length > minimum)
    return xy[:-1][valid], delta[valid] / length[valid, None], length[valid], feature[:-1][valid]


def coverage(source, target, *, nearby=False):
    """Measure aligned length per code using midpoint samples at most 8 m apart."""
    a, direction, length, owner = source
    b, unit, size, other = target
    n = np.ceil(length / (3 if nearby else 8)).astype(int)
    edges = np.repeat(np.arange(len(n)), n)
    step = (length / n)[edges]
    loc = (np.arange(len(edges)) - np.repeat(n.cumsum() - n, n) + .5) * step
    xy = a[edges] + direction[edges] * loc[:, None]
    best = np.full(len(step), np.inf)
    if len(b):
        tree = sh.STRtree(sh.linestrings(np.stack([b, b + unit * size[:, None]], axis=1)))
        s, t = tree.query(sh.points(xy), predicate='dwithin', distance=3 if nearby else 18)
        delta = xy[s] - b[t]
        pos = (delta * unit[t]).sum(axis=1)
        cos = np.abs((direction[edges[s]] * unit[t]).sum(axis=1))
        if nearby:
            valid = ((owner[edges[s]] != other[t]) & (cos >= np.cos(np.radians(8)))
                     & (pos > 0) & (pos < size[t]))
        else:
            valid = (cos >= np.cos(np.radians(24))) & (pos >= -3) & (pos <= size[t] + 3)
        d = np.linalg.norm(delta - unit[t] * np.clip(pos, 0, size[t])[:, None], axis=1)
        np.minimum.at(best, s[valid], d[valid])
    return step, best, owner[edges]


def short_gaps(lines, ranks, codes, base, routes):
    """Find 0–10 m breaks between collinear endpoints on the same OSM line."""
    owner = np.repeat(np.arange(len(lines)), 2)
    end = np.tile([0, -1], len(lines))
    points = sh.get_point(lines[owner], end)
    xy = sh.get_coordinates(points)
    # Look 4 m inward at each end. The outward tangents must point at one
    # another, not along two adjacent lanes or across an intersection.
    distance = np.where(end == 0, 1., -1.) * np.minimum(4, sh.length(lines[owner]))
    inside = sh.line_interpolate_point(lines[owner], distance)
    direction = xy - sh.get_coordinates(inside)
    direction /= np.maximum(1e-9, np.linalg.norm(direction, axis=1))[:, None]
    _, ids, count = np.unique(xy, axis=0, return_inverse=True, return_counts=True)
    ids = ids.ravel()
    labels = defaultdict(Counter)
    for node, idx in zip(ids, owner):
        labels[node].update(codes[idx])
    # A code continuing through a feature split is not a terminating route.
    ends = [{c for c in codes[i] if labels[node][c] == 1} for node, i in zip(ids, owner)]
    left, right = sh.STRtree(points).query(points, predicate='dwithin', distance=10)
    span = xy[right] - xy[left]
    gap = np.linalg.norm(span, axis=1)
    span /= np.maximum(1e-9, gap)[:, None]
    cos = np.cos(np.radians(24))
    valid = ((left < right) & (owner[left] != owner[right]) & (gap > 0)
             & (ranks[owner[left]] == ranks[owner[right]])
             & ((span * direction[left]).sum(axis=1) >= cos)
             & ((span * direction[right]).sum(axis=1) <= -cos))
    tree = sh.STRtree(lines)
    candidates = []
    for i, j in zip(left[valid], right[valid]):
        common = ends[i] & ends[j]
        if not common:
            continue
        a, b = points[i], points[j]
        length = a.distance(b)
        mid = sh.Point((xy[i] + xy[j]) * .5)
        # The packaged OSM base is simplified by up to 0.8 m and rounded
        # to six decimals. Require both tangents on this same carriageway.
        for idx in base.query(a, predicate='dwithin', distance=1.1):
            road = base.geometries[idx]
            if max(road.distance(p) for p in (b, inside[i], inside[j])) > 1.1:
                continue
            s, t = road.project(a), road.project(b)
            if abs(abs(t-s) - length) > 1 or road.interpolate((s+t)/2).distance(sh.LineString([a,b])) > 1.1:
                continue
            # A gap in a route's labels may still be covered by another bus.
            # Reserve the visible-gap flag for two isolated endpoints with
            # a midpoint nearly half a gap-length away from any stroke.
            visible = (count[ids[i]] == count[ids[j]] == 1
                       and lines[tree.nearest(mid)].distance(mid) > .42 * length)
            supported = []
            for code in sorted(common):
                start, unit, size, _ = routes[code]
                delta = sh.get_coordinates(mid)[0] - start
                pos = (delta * unit).sum(axis=1)
                d = np.linalg.norm(delta - unit * np.clip(pos, 0, size)[:, None], axis=1)
                aligned = np.abs(unit @ (xy[j] - xy[i])) >= cos * length
                if np.any(aligned & (d <= 18) & (pos >= -3) & (pos <= size + 3)):
                    supported.append(code)
            candidates.append((length, owner[i], owner[j], mid, idx, visible,
                               sorted(common), supported))
            break
    visible = [r for r in candidates if r[5]]
    print(f'Same-road and code gaps up to 10 m: {len(candidates)} pairs, '
          f'{sum(r[0] for r in candidates):.2f} m, {sum(bool(r[7]) for r in candidates)} '
          f'with aligned midpoints, {len(visible)} possible visible gaps '
          f'({sum(r[0] for r in visible):.2f} m)')
    return candidates


def export_review(path, data, lines, roads, names, gaps, unmatched):
    """Export one row per endpoint pair or unverified stroke-code pair."""
    rows = []
    for length, i, j, mid, idx, visible, common, supported in gaps:
        kind = 'Có thể hở nét' if visible else 'Gián đoạn mã tuyến'
        lon, lat = WGS.transform(mid.x, mid.y)
        rows.append((kind, names[idx], '|'.join(common), round(length, 3), round(lon, 7), round(lat, 7),
                     '|'.join(supported), str(i), str(j)))
    for length, code, i in unmatched:
        line = lines[i]
        mid = line.interpolate(.5, normalized=True)
        lon, lat = WGS.transform(mid.x, mid.y)
        # At an intersection prefer the road sharing the most geometry,
        # rather than a perpendicular road touching just the midpoint.
        hits = roads.query(mid, predicate='dwithin', distance=1.1)
        name = ''
        if len(hits):
            shared = sh.length(sh.intersection(line, sh.buffer(roads.geometries[hits], 1.1)))
            name = names[hits[np.argmax(shared)]]
        rows.append(('Không có mẫu khớp trong 18 m và 24°', name, code, round(length, 3),
                     round(lon, 7), round(lat, 7), '', str(i), ''))
    with path.open('x', encoding='utf-8-sig', newline='') as out:
        writer = csv.writer(out)
        writer.writerow(['Nội dung rà soát', 'Đường theo OSM', 'Mã tuyến', 'Chiều dài (m)', 'lon', 'lat',
                         'Mã tuyến khớp tại giữa khoảng hở', 'Chỉ số nét từ 0', 'Chỉ số nét kế tiếp từ 0',
                         'Ngày dữ liệu eBMS'])
        for row in sorted(rows, key=lambda r: (r[0], -r[3], r[1], r[2])):
            writer.writerow([*row, data['snapshot']])
    print(f'CSV: {path} ({len(rows)} rows)')


def network_metrics(data, network, lines, ranks, codes, csv_path=None):
    """Compare per-route overview coverage in both directions. Distances are in UTM 48N."""
    by_code = defaultdict(list)
    for i, labels in enumerate(codes):
        for code in labels:
            by_code[code].append(i)
    totals = defaultdict(Counter)
    missed = []
    unmatched = []
    routes = {}
    print('Stroke km by rank', {r: round(float(sh.length(lines[ranks == r]).sum()/1000), 3)
                                for r in (0, 1, 2)})
    for route in network['routes']:
        code = route['code']
        if code not in data['busBands']:
            continue
        paths, weights = [], []
        for variant, band in zip(route['variants'], data['busBands'][code], strict=True):
            coords = variant['coords']
            for i, (start, rank) in enumerate(band['runs']):
                end = band['runs'][i + 1][0] if i + 1 < len(band['runs']) else len(coords) - 1
                paths.append(sh.LineString(coords[start:end + 1]))
                weights.append(rank)
        # Ignore sub-30 cm survey noise when estimating bus direction.
        # Retain all lengths, even tiny intervals, on the rendered side.
        source = segments(metres(np.asarray(paths)), minimum=.3)
        routes[code] = source
        target = segments(lines[by_code[code]])
        step, best, owner = coverage(source, target)
        rx = np.asarray(weights)[owner]
        for rank in (0, 1, 2):
            use = rx == rank
            totals[rank]['m'] += step[use].sum()
            totals[rank]['close'] += step[use & (best <= 12)].sum()
            totals[rank]['aligned'] += step[use & (best <= 18)].sum()
        missed.append((round(float(step[(rx <= 2) & (best > 18)].sum())), code))
        # Reverse comparison includes every itinerary edge, even at rank changes.
        step, best, owner = coverage(target, source)
        seen = np.bincount(owner[best <= 18], minlength=len(by_code[code]))
        for idx in np.flatnonzero(seen == 0):
            which = by_code[code][idx]
            unmatched.append((round(lines[which].length, 3), code, which))
        totals['reverse']['m'] += step.sum()
        totals['reverse']['close'] += step[best <= 12].sum()
        totals['reverse']['aligned'] += step[best <= 18].sum()
    totals['all main'] = sum((totals[i] for i in (0, 1, 2)), Counter())
    for label, row in totals.items():
        den = row['m']
        print(f'{label}: {den/1000:,.2f} route-km including repeats, '
              f'{100*row["close"]/den:.2f}% within 12 m, {100*row["aligned"]/den:.2f}% within 18 m')
    print('Largest unmatched main itinerary length by code (m)', sorted(missed, reverse=True)[:10])
    print(f'{len(unmatched)} feature-code pairs without aligned samples within 18 m, '
          f'longest (m, code, index)', sorted(unmatched, reverse=True)[:10])
    all_edges = segments(lines)
    step, best, _ = coverage(all_edges, all_edges, nearby=True)
    print(f'Parallel geometry within 3 m of another feature: '
          f'{step[best <= 3].sum()/1000:.3f} km including both sides (diagnostic only)')
    # Nearby terminating endpoints may indicate short breaks. A close pair
    # by itself is not sufficient evidence to draw a connection.
    ends = sh.get_coordinates(sh.get_point(lines[:, None], np.array([0, -1])))
    xy, counts = np.unique(ends, axis=0, return_counts=True)
    singles = sh.points(xy[counts == 1])
    pairs = sh.STRtree(singles).query(singles, predicate='dwithin', distance=3)
    left, right = pairs[:, pairs[0] < pairs[1]]
    distance = sh.distance(singles[left], singles[right])
    print('Isolated endpoint pairs within 1 m and 3 m (diagnostic only)',
          int((distance <= 1).sum()), len(distance))
    base = [f for f in data['features'] if f['properties']['state'] == 'base'
            and f['properties']['rank'] <= 2 and not f['properties']['link']]
    roads = sh.STRtree(metres(np.array([sh.geometry.shape(f['geometry']) for f in base])))
    gaps = short_gaps(lines, ranks, codes, roads, routes)
    if csv_path:
        names = [f['properties'].get('n') or f['properties'].get('ref') or '' for f in base]
        export_review(csv_path, data, lines, roads, names, gaps, unmatched)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('review', nargs='?', type=Path, default=review_file())
    parser.add_argument('--csv', type=Path, help='New UTF-8 BOM CSV for manual review')
    args = parser.parse_args()
    if args.csv and args.csv.exists():
        parser.error(f'Output already exists: {args.csv}')
    data = json.loads(args.review.read_bytes())
    network = json.loads((DATA / 'network.json').read_bytes())
    lines, ranks, codes = load_strokes(data, network)
    network_metrics(data, network, lines, ranks, codes, args.csv)
    coincident_strokes(lines)
    hong_bang(data, lines, ranks, codes)
