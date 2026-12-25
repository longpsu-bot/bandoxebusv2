"""Sample the four marked bus corridors every two metres, including approaches.

Run python scripts/check_four_spans.py. Set AXIS_REVIEW_FILE to test a staged
package. Geometry is measured in UTM 48N, independent of route matching.
"""
from collections import Counter, defaultdict
import json

import numpy as np
import shapely as sh

from audit_axis_strokes import DATA, WGS, load_strokes, metres, review_file


# The reference lines define where to cut, not where a bus must be drawn.
# For divided roads the line follows the median. A movement crossing the
# junction or another route turning off is not a second through stroke.
# name, expected rank, through codes, divided, half-width (m), WGS84 points
SPANS = [
    ('Chánh Hưng – Phạm Hùng', 2, {'59'}, True, 16, [
        (106.668956, 10.740400), (106.668884, 10.741025), (106.668904, 10.741534),
        (106.668901, 10.743260), (106.668873, 10.744675), (106.668964, 10.746050),
        (106.668996, 10.746400),
    ]),
    ('VĐ2 – Võ Chí Công', 0, {'D4'}, True, 37, [
        (106.792263, 10.805250), (106.792203, 10.809160), (106.792129, 10.811600),
    ]),
    ('Cách Mạng Tháng Tám – Trường Sơn', 2, {'13', '30', '65'}, False, 19, [
        (106.664560, 10.786943), (106.667380, 10.785447),
    ]),
    ('Cách Mạng Tháng Tám – phía tây', 2, {'13', '30', '65'}, False, 19, [
        (106.660310, 10.789363), (106.661270, 10.788770),
    ]),
    ('Hai Bà Trưng', 2, {'03'}, False, 14, [
        (106.699430, 10.781666), (106.698116, 10.782881), (106.696820, 10.783995),
    ]),
    ('Nguyễn Thị Minh Khai', 2, {'05'}, False, 14, [
        (106.696550, 10.781216), (106.698116, 10.782881), (106.698780, 10.783602),
    ]),
]


def stroke_segments(lines):
    """Keep each segment's local direction, including near corners."""
    xy, ids = sh.get_coordinates(lines, return_index=True)
    delta = np.diff(xy, axis=0)
    size = np.linalg.norm(delta, axis=1)
    keep = (ids[1:] == ids[:-1]) & (size > 0)
    segments = sh.linestrings(np.stack([xy[:-1][keep], xy[1:][keep]], axis=1))
    return sh.STRtree(segments), delta[keep] / size[keep, None], ids[:-1][keep]


def check_span(span, segments, ranks, codes):
    name, rank, required, divided, width, coords = span
    axis = metres(sh.LineString(coords))
    distances = np.linspace(0, axis.length, int(np.ceil(axis.length / 2)) + 1)
    centres = sh.get_coordinates(sh.line_interpolate_point(axis, distances))
    tangent = np.gradient(centres, axis=0)
    tangent /= np.linalg.norm(tangent, axis=1)[:, None]
    normal = np.column_stack([-tangent[:, 1], tangent[:, 0]])
    ends = normal * width
    sections = sh.linestrings(np.stack([centres - ends, centres + ends], axis=1))
    tree, unit, owner = segments
    s, t = tree.query(sections, predicate='intersects')
    aligned = np.abs((unit[t] * tangent[s]).sum(axis=1)) >= np.cos(np.radians(55))
    s, t = s[aligned], t[aligned]
    points = sh.get_coordinates(sh.intersection(sections[s], tree.geometries[t]))
    offsets = ((points - centres[s]) * normal[s]).sum(axis=1)
    hits = [defaultdict(set) for _ in sections]
    for k, j, offset in zip(s, owner[t], offsets):
        # A change of codes at a shared endpoint is still a single mark.
        if required & codes[j]:
            hits[k][round(float(offset), 4)].add(j)

    issues = Counter()
    first = {}
    for k, row in enumerate(hits):
        defects = set()
        if len(row) < (2 if divided else 1):
            defects.add('missing stroke')
        if len(row) > (2 if divided else 1):
            defects.add('extra stroke')
        if divided and len(row) == 2 and not min(row) < 0 < max(row):
            defects.add('same side')
        for ids in row.values():
            if any(ranks[j] != rank for j in ids):
                defects.add('wrong rank')
            absent = required - frozenset().union(*(codes[j] for j in ids))
            if absent:
                defects.add('missing codes ' + ','.join(sorted(absent)))
        for defect in sorted(defects):
            issues[defect] += 1
            if defect not in first:
                lon, lat = WGS.transform(*centres[k])
                first[defect] = f'{lon:.7f},{lat:.7f}'
    detail = ', '.join(f'{key} ×{count} at {first[key]}' for key, count in issues.items())
    print(f'{name} ({"/".join(sorted(required))}) — {len(sections)} sections, '
          f'{axis.length:.1f} m — {detail or "OK"}')
    return not issues


def main():
    data = json.loads(review_file().read_bytes())
    network = json.loads((DATA / 'network.json').read_bytes())
    lines, ranks, codes = load_strokes(data, network)
    segments = stroke_segments(lines)
    results = [check_span(span, segments, ranks, codes) for span in SPANS]
    if not all(results):
        raise SystemExit(f'{results.count(False)} of {len(results)} spans failed')


if __name__ == '__main__':
    main()
