"""Build the display-only city overview and street-scale continuity overlays after QGIS."""

import argparse
import json
import pyogrio
from pathlib import Path
from collections import Counter, defaultdict
import numpy as np
import shapely as s
from shapely.ops import substring
from build_corridor_review import DATA, ROAD, UTM, feature
from corridor_snapshot import corridor_routes


def project(g):
    return s.transform(g, UTM.transform, interleaved=False)


def uniform_filter1d(x, n):
    return np.lib.stride_tricks.sliding_window_view(
        np.pad(x, ((n // 2, (n - 1) // 2), (0, 0)), mode="symmetric"), n, axis=0
    ).mean(-1)


# Medial axis for cartographic display only. Never use this network for routing.
def medial(lines, radius):
    poly = s.union_all(s.buffer(lines, radius, quad_segs=4))
    poly = s.buffer(s.buffer(poly, 9, quad_segs=3), -9, quad_segs=3)
    poly = s.union_all(
        [
            s.Polygon(p.exterior, [h for h in p.interiors if s.Polygon(h).area > 10500])
            for p in s.get_parts(poly)
        ]
    )
    poly = s.simplify(poly, 1)
    boundary = s.segmentize(poly.boundary, 9)
    edges = s.get_parts(s.voronoi_polygons(boundary, only_edges=True))
    mid = s.line_interpolate_point(edges, 0.5, normalized=True)
    s.prepare(poly)
    valid = s.contains(poly, mid)
    pt = s.STRtree(s.points(s.get_coordinates(boundary)))
    ix = pt.query(mid, predicate="dwithin", distance=radius * 0.72)[0]
    valid[ix] = False
    paths = s.get_parts(s.line_merge(s.MultiLineString(edges[valid].tolist())))
    for _ in range(4):
        pairs = [(g.coords[0], g.coords[-1]) for g in paths]
        degree = Counter(p for pair in pairs for p in pair)
        paths = [
            g
            for g, (p, q) in zip(paths, pairs)
            if g.length > radius * 5.1 or (degree[p] > 1 and degree[q] > 1 and p != q)
        ]
        paths = s.get_parts(s.line_merge(s.MultiLineString(paths)))

    nodes = defaultdict(set)
    for g in paths:
        p, q = g.coords[0], g.coords[-1]
        if g.length < 85:
            nodes[p].add(q)
            nodes[q].add(p)
    rep = {}
    for p in nodes:
        if p in rep:
            continue
        stack = [p]
        group = {p}
        while stack:
            for q in nodes[stack.pop()]:
                if q not in group:
                    stack.append(q)
                    group.add(q)
        avg = tuple(np.mean(list(group), axis=0))
        for q in group:
            rep[q] = avg
    result = []
    for g in paths:
        p, q = g.coords[0], g.coords[-1]
        x, y = rep.get(p, p), rep.get(q, q)
        if x == y and g.length < 440:
            continue
        xy = s.get_coordinates(s.simplify(g, 6))
        xy = np.vstack(
            [
                x,
                *[
                    w
                    for w in xy[1:-1]
                    if min(np.linalg.norm(w - x), np.linalg.norm(w - y)) > 50
                ],
                y,
            ]
        )
        for k in range(2):
            a = xy[:-1]
            b = xy[1:]
            xy = np.vstack(
                [
                    xy[0],
                    np.stack(
                        [0.78 * a + 0.22 * b, 0.22 * a + 0.78 * b], axis=1
                    ).reshape(-1, 2),
                    xy[-1],
                ]
            )
        result.append(s.LineString(xy))
    return result


def add_roundabouts(road_index, bus_index, groups, joins):
    """Follow a circular way only in its permitted direction, close to an existing approach."""
    df = pyogrio.read_dataframe(
        ROAD,
        layer="duong_theo_chieu",
        columns=["name", "tag_osm_json"],
        where="chieu_osm='forward' AND (tag_osm_json LIKE '%roundabout%' OR tag_osm_json LIKE '%circular%')",
    )
    routes = s.STRtree([g for gs in groups.values() for g in gs])
    counts = Counter()
    for row, arc in zip(df.itertuples(), project(df.geometry.to_numpy())):
        tags = json.loads(row.tag_osm_json)
        if (
            tags.get("junction") not in ("roundabout", "circular")
            or not arc
            or arc.length < 0.1
        ):
            continue
        if tags.get("oneway") == "-1":
            arc = s.reverse(arc)
        pts = s.line_interpolate_point(
            arc, np.linspace(0.05, 0.95, 11), normalized=True
        )
        if (
            len(np.unique(road_index.query(pts, predicate="dwithin", distance=1)[0]))
            < 8
        ):
            continue
        counts["main_arcs"] += 1
        hits = np.unique(bus_index.query(pts, predicate="dwithin", distance=1.2)[0])
        if len(hits) >= 10:
            counts["covered"] += 1
            continue
        candidate = False
        for j in routes.query(arc, predicate="dwithin", distance=8):
            trace = routes.geometries[j]
            distances = s.distance(trace, pts)
            if distances.max() > 8:
                continue
            progress = s.line_locate_point(trace, pts)
            ratio = (progress[-1] - progress[0]) / arc.length
            if not 0.55 < abs(ratio) < 1.4:
                continue
            candidate = True
            if (
                ratio > 0
                and np.all(np.diff(progress) >= -0.1)
                and distances.max() <= 6
                and bus_index.query(
                    pts[[0, -1]], predicate="dwithin", distance=2.5
                ).shape[1]
                and tags.get("bridge", "no") == "no"
                and tags.get("tunnel", "no") == "no"
                and tags.get("layer", "0") == "0"
            ):
                joins.append(feature(arc, below=False, roundabout=True))
                counts["repaired"] += 1
                break
        if candidate:
            counts["candidates"] += 1
    print("Roundabouts", dict(counts), flush=True)


def portal_links(data, groups, lines, ends, endpoints, tip, keys, used):
    """Follow the indexed road across grade transitions, never a nearby deck."""
    pairs = s.STRtree(endpoints[ends]).query(
        endpoints[ends], predicate="dwithin", distance=145
    )

    def geom(f):
        return project(s.geometry.shape(f["geometry"]))

    paths = s.STRtree([geom(f) for f in data["throughRoads"]])
    ramps = s.STRtree(
        [
            geom(f)
            for f in data["features"]
            if f["properties"]["state"] == "base"
            and (f["properties"]["tunnel"] or f["properties"]["layer"] < 0)
        ]
    )
    strokes = s.STRtree(lines)
    for a, b in zip(*pairs):
        if a >= b:
            continue
        i, j = ends[a], ends[b]
        if i in used or j in used or i // 2 == j // 2:
            continue
        common = keys(i) & keys(j)
        if not common:
            continue
        p, q = endpoints[i], endpoints[j]
        dist = p.distance(q)
        v = (s.get_coordinates(q) - s.get_coordinates(p))[0] / dist
        if tip(i) @ v < 0.65 or tip(j) @ v > -0.65:
            continue
        for idx in paths.query(p, predicate="dwithin", distance=1.2):
            r = paths.geometries[idx]
            if r.distance(q) > 1.2:
                continue
            seg = substring(r, r.project(p), r.project(q))
            if not 0.9 * dist < seg.length < 1.14 * dist:
                continue
            pts = s.line_interpolate_point(
                seg, np.linspace(0.05, 0.95, 19), normalized=True
            )
            if (
                len(np.unique(strokes.query(pts, predicate="dwithin", distance=0.6)[0]))
                > 4
            ):
                continue
            if not any(
                s.dwithin(g, pts, 12).all()
                and 0.7 * dist < abs(g.project(p) - g.project(q)) < dist + 30
                for c in common
                for g in groups[c]
            ):
                continue
            # Clip by the original tunnel coordinates to keep the entry and exit exact.
            cuts = {0.0, seg.length}
            for k in ramps.query(seg, predicate="dwithin", distance=0.7):
                t = ramps.geometries[k]
                for point in [s.get_point(t, 0), s.get_point(t, -1)]:
                    if point.distance(seg) < 0.7:
                        cuts.add(seg.project(point))
            cuts = sorted(cuts)
            for start, end in zip(cuts, cuts[1:]):
                if end - start < 0.15:
                    continue
                part = substring(seg, start, end)
                low = bool(
                    len(
                        ramps.query(
                            part.interpolate(0.5, normalized=True),
                            predicate="dwithin",
                            distance=0.7,
                        )
                    )
                )
                yield feature(part, below=low, portal=True)
            used.update([i, j])
            break


def reviewed_links(roads, lines, groups, joins):
    """Bridge remaining gaps using the actual road arcs and ordered eBMS passes."""
    index = s.STRtree(roads)
    served = s.STRtree(
        [*lines, *[project(s.geometry.shape(f["geometry"])) for f in joins]]
    )

    def follow(code, nodes, tolerance, circle=False):
        points = project(s.points(nodes))
        pieces = []
        for p, q in zip(points, points[1:]):
            options = []
            for i in index.query(p, predicate="dwithin", distance=0.4):
                road = roads[i]
                if road.distance(q) <= 0.4:
                    part = substring(road, road.project(p), road.project(q))
                    if part.length <= p.distance(q) * 1.6:
                        options.append(part)
            if not options:
                raise ValueError(f"Recheck road geometry for {code} near {p}")
            part = min(options, key=lambda g: g.length)
            pieces.extend(part.coords[1:] if pieces else part.coords)
        link = s.LineString(pieces)
        for end in (points[0], points[-1]):
            if not len(served.query(end, predicate="dwithin", distance=0.5)):
                raise ValueError(f"Recheck approaches for {code}")
        pts = s.line_interpolate_point(link, np.linspace(0, 1, 25), normalized=True)
        for trace in groups[code]:
            if not s.dwithin(trace, pts, tolerance).all():
                continue
            progress = s.line_locate_point(trace, pts)
            if (np.diff(progress) >= -0.25).all() and 0.55 * link.length < progress[
                -1
            ] - progress[0] < 1.5 * link.length:
                # The 06 trace is sparse through this junction. Keep the connection
                # visual only so it cannot add 06 to the intersecting street.
                meta = dict(roundabout=True, codes=code) if circle else {}
                joins.append(feature(link, below=False, reviewed=True, **meta))
                return
        raise ValueError(f"Recheck ordered eBMS trace for {code}")

    # Lam Son and Cong Xanh: take the missing arc to the served exit only.
    follow("72-4", [(107.074406, 10.351791), (107.074273, 10.351879)], 9, True)
    follow(
        "60-15",
        [
            (106.723393, 11.184714),
            (106.723511, 11.184888),
            (106.723496, 11.184956),
            (106.723501, 11.185035),
        ],
        9,
        True,
    )
    # Two Nguyen Thi Minh Khai approaches share a short junction with CMT8.
    follow(
        "06",
        [(106.689328, 10.773702), (106.689463, 10.773715), (106.689482, 10.773722)],
        20,
    )


def build(d, network):
    groups = defaultdict(list)
    for route in corridor_routes(d, network)["routes"]:
        if route["code"] in d["busBands"]:
            for v in route["variants"]:
                groups[route["code"]].append(project(s.LineString(v["coords"])))
    st = d["strokes"]
    joins = []
    # Repair facing endpoints on a common road only with support from a single trip.
    lines = np.array([project(s.geometry.shape(f["geometry"])) for f in st])
    endpoints = s.get_point(np.repeat(lines, 2), np.tile([0, -1], len(lines)))
    tree = s.STRtree(lines)
    i, j = tree.query(endpoints, predicate="dwithin", distance=0.6)
    ends = np.where(np.bincount(i) == 1)[0]
    pairs = s.STRtree(endpoints[ends]).query(
        endpoints[ends], predicate="dwithin", distance=80
    )

    def keys(i):
        return set(st[i // 2]["properties"]["codes"].split("|"))

    roads = []
    for f in d["throughRoads"] + d["features"]:
        a = f["properties"]
        if a["state"] != "through" and (
            a["state"] != "base" or a.get("link") or a["rank"] not in (1, 2)
        ):
            continue
        l = s.geometry.shape(f["geometry"])
        roads.append(project(l))
    rt = s.STRtree(roads)

    def tip(i):
        l = lines[i // 2]
        t = s.line_interpolate_point(l, (-1 if i % 2 else 1) * min(10, l.length * 0.85))
        return (s.get_coordinates(endpoints[i]) - s.get_coordinates(t))[0] / max(
            endpoints[i].distance(t), 0.01
        )

    cand = []
    for a, b in zip(*pairs):
        if a >= b:
            continue
        i, j = ends[a], ends[b]
        p, q = endpoints[i], endpoints[j]
        dist = p.distance(q)
        cs = keys(i) & keys(j)
        if i // 2 == j // 2 or not cs or dist < 0.6:
            continue
        low = st[i // 2]["properties"].get("below", False)
        if low != st[j // 2]["properties"].get("below", False):
            continue
        v = (s.get_coordinates(q) - s.get_coordinates(p))[0] / dist
        if tip(i) @ v < 0.62 or tip(j) @ v > -0.62:
            continue
        for idx in rt.query(p, predicate="dwithin", distance=1.1):
            r = roads[idx]
            if r.distance(q) > 1.1:
                continue
            seg = substring(r, r.project(p), r.project(q))
            if not 0.86 * dist < seg.length < 1.13 * dist:
                continue
            pts = s.line_interpolate_point(
                seg, np.linspace(0.03, 0.97, 11), normalized=True
            )
            if any(
                len(tree.query(x, predicate="dwithin", distance=0.65)) for x in pts[3:8]
            ):
                continue
            keep = {
                c
                for c in cs
                if any(
                    s.dwithin(g, pts, 12).all()
                    and abs(g.project(p) - g.project(q)) < dist + 18
                    for g in groups[c]
                )
            }
            if not keep:
                continue
            cand.append(
                (dist, i, j, s.LineString([p, *list(seg.coords)[1:-1], q]), keep, low)
            )
            break
    used = set()
    for length, i, j, l, cs, low in sorted(cand, key=lambda a: a[0]):
        if {i, j} & used:
            continue
        used.update([i, j])
        joins.append(feature(l, below=low, codes="|".join(sorted(cs))))
    print("Same-route repairs", len(joins), flush=True)
    joins.extend(portal_links(d, groups, lines, ends, endpoints, tip, keys, used))
    print("Including through paths", len(joins), flush=True)
    # Unique best parallel alignment for each eBMS sample. Reject ambiguous stacked decks.
    parts = []
    grades = []
    for f in d["features"]:
        a = f["properties"]
        if a["state"] != "base" or a.get("link") or a["rank"] not in (1, 2):
            continue
        l = s.geometry.shape(f["geometry"])

        parts.append(project(l))
        grades.append(a["layer"])

    def samples(gs):
        n = np.ceil(s.length(gs) / 3).astype(int)
        j = np.repeat(np.arange(len(gs)), n)
        t = (np.arange(len(j)) - (n.cumsum() - n)[j] + 0.5) / n[j]
        pt = s.line_interpolate_point(gs[j], t, normalized=True)
        grad = s.get_coordinates(
            s.line_interpolate_point(gs[j], np.minimum(1, t + 0.0001), normalized=True)
        ) - s.get_coordinates(
            s.line_interpolate_point(gs[j], np.maximum(0, t - 0.0001), normalized=True)
        )
        return pt, grad / np.maximum(np.linalg.norm(grad, axis=1)[:, None], 1e-9), j

    parts = np.array(parts)
    grades = np.array(grades)
    q, v, r = samples(parts)
    t = s.STRtree(q)
    ok = np.zeros(len(q), bool)
    for c, gs in groups.items():
        # Sample the original edges directly to avoid repeated full-route scans.
        xy, owner = s.get_coordinates(np.array(gs), return_index=True)
        delta = np.diff(xy, axis=0)
        lengths = np.linalg.norm(delta, axis=1)
        n = np.where(np.diff(owner) == 0, np.ceil(lengths / 3), 0).astype(int)
        edge = np.repeat(np.arange(len(n)), n)
        fractions = (np.arange(len(edge)) - (n.cumsum() - n)[edge] + 0.5) / n[edge]
        pts = s.points(xy[edge] + fractions[:, None] * delta[edge])
        w = delta[edge] / lengths[edge, None]
        i, j = t.query(pts, predicate="dwithin", distance=6)
        cost = s.distance(pts[i], q[j]) + 24 * (1 - np.abs((v[j] * w[i]).sum(1)))
        ix = np.argsort(cost)
        _, pick = np.unique(i[ix], return_index=True)
        pick = ix[pick]
        pick = pick[cost[pick] < 5.6]
        other = np.full(len(pts), 999.0)
        win = np.zeros(len(pts), int)
        win[i[pick]] = j[pick]
        mask = grades[r[j]] != grades[r[win[i]]]
        np.minimum.at(other, i[mask], cost[mask])
        pick = pick[other[i[pick]] > cost[pick] + 2.5]
        ok[j[pick]] = True
    used = s.STRtree(
        [*lines, *[project(s.geometry.shape(f["geometry"])) for f in joins]]
    )
    matched = np.zeros(len(q), bool)
    matched[used.query(q, predicate="dwithin", distance=1.1)[0]] = True

    for h, (a, b) in enumerate(
        zip(np.r_[0, np.cumsum(np.bincount(r))[:-1]], np.cumsum(np.bincount(r)))
    ):
        n = b - a
        if n < 3:
            continue
        z = ok[a:b]
        m = matched[a:b]
        keep = uniform_filter1d((z | m)[:, None], min(21, n))[:, 0] > 0.59
        idx = np.r_[0, np.nonzero(np.diff(keep))[0] + 1, n]
        for u, e in zip(idx, idx[1:]):
            if (
                not keep[u]
                or (z[u:e] & ~m[u:e]).sum() < 2
                or (e - u < 16 and not m[u:e].any())
            ):
                continue
            if u < 6:
                u = 0
            if n - e < 6:
                e = n
            # Only draw the uncovered interval, with one sample of overlap for the cap.
            missing = np.where(~m[u:e])[0] + u
            line = substring(
                parts[h],
                max(0, missing[0] - 1) / n,
                min(n, missing[-1] + 2) / n,
                normalized=True,
            )
            # Do not create a third bus line on the near-side frontage road
            # when an existing matched stroke already follows the whole span.
            probes = s.line_interpolate_point(
                line, np.linspace(0.05, 0.95, 19), normalized=True
            )
            if (
                len(np.unique(used.query(probes, predicate="dwithin", distance=11)[0]))
                >= 17
            ):
                continue
            joins.append(feature(line, below=bool(grades[h] < 0)))
    print("Including visual intervals", len(joins), flush=True)

    # At An Phu the road package omits turn links between the arterial carriageways.
    # Follow the ordered itinerary between reviewed points, never a straight chord.
    def turn(code, start, end):
        p, q = project(s.Point(start)), project(s.Point(end))
        g = min(groups[code], key=lambda g: g.distance(p) + g.distance(q))
        if g.distance(p) > 8 or g.distance(q) > 9:
            raise ValueError("Recheck An Phu " + code)
        l = substring(g, g.project(p), g.project(q))
        if l.length > p.distance(q) * 1.5:
            raise ValueError("Nonlocal turn " + code)
        tips = []
        for pt in [p, q]:
            near = s.shortest_line(pt, used.geometries[used.nearest(pt)])
            if near.length > 10:
                raise ValueError("Missing approach " + code)
            tips.append(near.coords[-1])
        l = s.simplify(
            s.LineString([tips[0], *l.coords[1:-1], tips[1]]),
            10,
            preserve_topology=False,
        )
        # Retain other variants that follow the same ordered connector.
        pts = s.line_interpolate_point(l, np.linspace(0, 1, 31), normalized=True)
        matched_codes = {code}
        for candidate, paths in groups.items():
            for trace in paths:
                if not s.dwithin(trace, pts, 6).all():
                    continue
                pos = s.line_locate_point(trace, pts)
                if (
                    np.all(np.diff(pos) >= -0.1)
                    and abs(pos[-1] - pos[0] - l.length) < 12
                ):
                    matched_codes.add(candidate)
                    break
        joins.append(feature(l, below=False, codes="|".join(sorted(matched_codes))))

    used = s.STRtree(
        [*lines, *[project(s.geometry.shape(f["geometry"])) for f in joins]]
    )
    turn("72-2B", (106.749688, 10.787101), (106.750984, 10.788692))
    turn("153", (106.755078, 10.788647), (106.751411, 10.792338))
    turn("99", (106.750622, 10.787676), (106.751003, 10.788684))
    # Trim the overlapping surface highlight at the northern merge with D4.
    turn_line = project(s.geometry.shape(joins[-1]["geometry"]))
    merge = s.get_point(turn_line, -1)
    for f in joins:
        if "codes" in f["properties"]:
            continue
        path = project(s.geometry.shape(f["geometry"]))
        if (
            path.length > 150
            and merge.distance(path) < 4
            and 5 < merge.distance(s.get_point(path, -1)) < 115
        ):
            f.update(
                feature(substring(path, 0, path.project(merge)), **f["properties"])
            )
    add_roundabouts(s.STRtree(parts), used, groups, joins)
    reviewed_links(parts, lines, groups, joins)
    finalize(d, lines, joins)


def finalize(d, lines, joins):
    for f in joins:
        f["properties"]["rank"] = 2
        if "codes" in f["properties"]:
            f["properties"]["count"] = len(f["properties"]["codes"].split("|"))
    tracks = np.array(
        [*lines, *[project(s.geometry.shape(f["geometry"])) for f in joins]]
    )
    far = medial(tracks, 29)
    print("Overview", len(far), round(sum(g.length for g in far) / 1000, 1), "km")
    d["overview"] = [feature(g, far=True) for g in far]
    d["displayJoins"] = joins


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    d = json.loads(args.source.read_bytes())
    build(d, json.loads((DATA / "network.json").read_bytes()))
    with args.output.open("x", encoding="utf-8") as writer:
        json.dump(d, writer, ensure_ascii=False, separators=(",", ":"))
