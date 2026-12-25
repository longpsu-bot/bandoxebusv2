"""Look for long breaks in the main ink along individual eBMS journeys.

Run python scripts/audit_long_gaps.py [--csv new-file.csv]. AXIS_REVIEW_FILE
can point at a staged corridor-review.json. Measurements are diagnostic, never
an instruction to join two lines. Several journeys can report the same place.
"""
import argparse
from collections import Counter, defaultdict
import csv
import json
from pathlib import Path

import numpy as np
import shapely as sh

from audit_axis_strokes import DATA, WGS, load_strokes, metres, review_file, segments


class Ink:
    """Oriented segments. A close endpoint alone is not coverage along a road."""

    def __init__(self, lines):
        self.a, self.unit, self.span, self.owner = segments(lines)
        b = self.a + self.unit * self.span[:, None]
        self.tree = sh.STRtree(sh.linestrings(np.stack((self.a, b), axis=1)))

    def nearest(self, xy, heading):
        p, j = self.tree.query(sh.points(xy), predicate='dwithin', distance=18)
        along = ((xy[p] - self.a[j]) * self.unit[j]).sum(axis=1)
        cos = np.abs((heading[p] * self.unit[j]).sum(axis=1))
        valid = (cos >= np.cos(np.radians(24))) & (along >= -.5) & (along <= self.span[j] + .5)
        p, j, along = p[valid], j[valid], along[valid]
        d = np.linalg.norm(xy[p] - self.a[j] - along[:, None] * self.unit[j], axis=1)
        result = np.full(len(xy), -1, dtype=int)
        order = np.lexsort((j, d, p))
        where, first = np.unique(p[order], return_index=True)
        result[where] = self.owner[j[order[first]]]
        return result


def journeys(variant, band, ink):
    """Find internal blanks only, preserving original travel order across rank changes."""
    path = metres(sh.LineString(variant['coords']))
    coords = sh.get_coordinates(path)
    delta = np.diff(coords, axis=0)
    length = np.linalg.norm(delta, axis=1)
    n = np.ceil(length / 4).astype(int)
    edge = np.repeat(np.arange(len(n)), n)
    unit = delta[edge] / length[edge, None]
    step = length[edge] / n[edge]
    travel = (np.arange(len(edge)) - (n.cumsum() - n)[edge] + .5) * step
    xy = coords[edge] + unit * travel[:, None]
    matched = np.flatnonzero(ink.nearest(xy, unit) >= 0)
    start, ranks = np.asarray(band['runs']).T
    grade = ranks[np.searchsorted(start, edge, side='right') - 1]
    # Two consecutive matched samples enclose an unmatched interval. Do
    # not use endpoints on another direction, an earlier lap or another route.
    for idx in np.flatnonzero(np.diff(matched) >= 4):
        first, last = matched[idx] + 1, matched[idx + 1]
        a = xy[first] - unit[first] * step[first] / 2
        b = xy[last - 1] + unit[last - 1] * step[last - 1] / 2
        chord = np.linalg.norm(b - a)
        metres_run = step[first:last].sum()
        if chord <= 10 or chord < .82 * metres_run:
            continue
        axis = (b - a) / chord
        deviation = np.abs((xy[first:last] - a) @ np.array([-axis[1], axis[0]]))
        if deviation.max() > min(24, .12 * chord + 4):
            continue
        if max(unit[first - 1] @ axis, unit[last] @ axis) < .9:
            continue
        yield a, b, chord, step[first:last][grade[first:last] == 3].sum() / metres_run


def inspect(data, network):
    lines, _, labels = load_strokes(data, network)
    by_code = defaultdict(list)
    for i, values in enumerate(labels):
        for code in values:
            by_code[code].append(i)
    base = [f for f in data['features'] if f['properties']['state'] == 'base'
            and f['properties']['rank'] <= 2 and not f['properties']['link']]
    names = [f['properties'].get('n') or f['properties'].get('ref') or '' for f in base]
    roads = Ink(metres(np.asarray([sh.geometry.shape(f['geometry']) for f in base])))
    all_ink = Ink(lines)
    candidates = []
    for route in network['routes']:
        code = route['code']
        if not by_code[code]:
            continue
        ink = Ink(lines[by_code[code]])
        for v, band in zip(route['variants'], data['busBands'][code], strict=True):
            for a, b, length, local in journeys(v, band, ink):
                candidates.append((code, v['key'], a, b, length, local))
    if not candidates:
        return []
    # Sample each candidate in the direction of the gap. Use 12 m beyond
    # both ends to test the name of the surrounding axis, independently of
    # bus route rank. Also check if another bus already paints the road.
    _, _, a, b, size, _ = map(np.asarray, zip(*candidates))
    direction = (b - a) / size[:, None]
    n = np.ceil(size / 3).astype(int)
    owner = np.repeat(np.arange(len(n)), n)
    t = (np.arange(len(owner)) - (n.cumsum() - n)[owner] + .5) / n[owner]
    xy = a[owner] + (b - a)[owner] * t[:, None]
    road = roads.nearest(xy, direction[owner])
    seen = all_ink.nearest(xy, direction[owner])
    left = roads.nearest(a - 12 * direction, direction)
    right = roads.nearest(b + 12 * direction, direction)
    offsets = np.r_[0, n.cumsum()]
    rows = []
    for i, (code, variant, _, _, length, local) in enumerate(candidates):
        section = slice(offsets[i], offsets[i+1])
        hits = road[section]
        name = names[left[i]] if left[i] >= 0 and right[i] >= 0 and names[left[i]] == names[right[i]] else ''
        share = np.mean(hits >= 0)
        if not name and share < .8:
            continue
        if not name:
            common = Counter(names[h] for h in hits if h >= 0 and names[h])
            name = common.most_common(1)[0][0] if common else ''
        blank = seen[section] < 0
        # Only flag a visible gap if a continuous part lacks ANY main ink.
        runs = np.flatnonzero(np.diff(np.r_[False, blank, False])).reshape(-1, 2)
        longest = max((stop - begin for begin, stop in runs), default=0) * length / n[i]
        lon, lat = WGS.transform(*((a[i] + b[i]) / 2))
        rows.append((name, code, variant, round(length, 1), round(longest, 1),
                     round(100 * share), round(100 * local), round(lon, 7), round(lat, 7)))
    return sorted(rows, key=lambda r: (-r[4], -r[3], r[0], r[1]))


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--csv', type=Path)
    args = cli.parse_args()
    if args.csv and args.csv.exists():
        cli.error(f'Output already exists: {args.csv}')
    rows = inspect(json.loads(review_file().read_bytes()), json.loads((DATA / 'network.json').read_bytes()))
    visible = [row for row in rows if row[4] > 10]
    print(f'{len(rows)} journey intervals >10 m, {len(visible)} potentially visible, '
          f'{sum(row[4] > 100 for row in rows)} potentially visible >100 m (including repeated journeys)')
    for row in visible[:12]:
        print(*row)
    if args.csv:
        with args.csv.open('x', encoding='utf-8-sig', newline='') as fp:
            writer = csv.writer(fp)
            writer.writerow(['Trục OSM', 'Mã tuyến', 'Lượt', 'Khoảng thiếu mã (m)',
                             'Khoảng thiếu mọi nét dài nhất (m)', 'Bám trục (%)',
                             'Nét phụ theo lộ trình (%)', 'lon', 'lat'])
            writer.writerows(rows)
