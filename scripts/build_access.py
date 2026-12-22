"""Precompute minimum directed walking distance to bus stops before any area filter.
Run after scripts/build_context.py. Dependencies are the local GIS environment.
"""
from collections import defaultdict
import gzip
import heapq
import json
from pathlib import Path

import numpy as np
import pyogrio as ogr
from pyproj import Transformer
import shapely as sh

WEB = Path(__file__).resolve().parents[1]
DATA = WEB / 'public/data'
CONTEXT = DATA / 'context'
GIS = WEB.parent / 'outputs/TPHCM_Mang_duong_Hau_can_Bien_bao_20261220.gpkg'
WATER = WEB.parent / 'Data base package/vietnam.gpkg'
TO_M = Transformer.from_crs(4326, 32648, always_xy=True)
LIMIT = 500
# Encoded 0 = no reliable network result, 1 = reachable but over limit,
# 2+ = position in the published stop array plus two (within limit).
UNKNOWN, FAR = 0, 1


def obstacles():
    parts = []
    for layer in ['dai_phan_cach_suy_luan', 'rao_chan_tuyen_osm', 'ray_mat_dat_osm']:
        where = 'chan_di_bo=1' if layer == 'rao_chan_tuyen_osm' else None
        parts.extend(ogr.read_dataframe(GIS, layer=layer, where=where, columns=[]).to_crs(32648).geometry)
    main = ogr.read_dataframe(GIS, layer='duong_theo_chieu', columns=[], where=(
        "chieu_osm='forward' AND highway IN ('motorway','motorway_link','trunk','trunk_link','primary','primary_link') "
        "AND (bridge IS NULL OR bridge='no') AND (tunnel IS NULL OR tunnel='no')"))
    parts.extend(main.to_crs(32648).geometry)
    water = ogr.read_dataframe(WATER, layer='gis_osm_water_a_free', columns=[],
                               bbox=(106.05, 8.5, 107.65, 11.6)).to_crs(32648)
    walls = np.asarray(parts)
    lakes = sh.make_valid(np.asarray(water.geometry))
    sh.prepare(lakes)
    return sh.STRtree(walls), sh.STRtree(lakes)


def connectors(points, ground, tree, guards, radius):
    # Only short, unobstructed ground-level links. A street endpoint may be
    # touched but never cut across a barrier or water to reach another edge.
    p, local = tree.query(points, predicate='dwithin', distance=radius)
    e = ground[local]
    lines = tree.geometries[local]
    pos = sh.line_locate_point(lines, points[p])
    snap = sh.line_interpolate_point(lines, pos)
    offset = sh.distance(snap, points[p])
    links = sh.linestrings(np.stack((sh.get_coordinates(points[p]), sh.get_coordinates(snap)), axis=1))
    blocked = np.zeros(len(p), dtype=bool)
    walls, lakes = guards
    a, b = walls.query(links)
    blocked[a[sh.crosses(walls.geometries[b], links[a])]] = True
    a, b = lakes.query(links)
    blocked[a[sh.intersects(lakes.geometries[b], links[a])]] = True
    ok = (~blocked) | (offset < .02)
    return p[ok], e[ok], pos[ok], offset[ok]


def reverse_paths(start, end, length, forward, backward, cuts):
    # Multi-source Dijkstra on reversed arcs. Do not stop at 500 m:
    # disconnected components must remain distinct from long walks.
    adj = defaultdict(list)
    for a, b, d, f, r in zip(start.tolist(), end.tolist(), length.tolist(),
                              forward.tolist(), backward.tolist()):
        if f:
            adj[b].append((a, d))
        if r:
            adj[a].append((b, d))
    q = []
    for edge, entries in cuts.items():
        for pos, offset, sid in entries:
            if forward[edge] or pos < .001:
                q.append((pos + offset, sid, int(start[edge])))
            if backward[edge] or length[edge] - pos < .001:
                q.append((length[edge] - pos + offset, sid, int(end[edge])))
    heapq.heapify(q)
    size = max(start.max(), end.max()) + 1
    dist = np.full(size, np.inf)
    owner = np.zeros(size, dtype=np.uint16)
    while q:
        d, sid, node = heapq.heappop(q)
        if d >= dist[node]:
            continue
        dist[node], owner[node] = d, sid
        for prev, metres in adj.get(node, ()):
            if d + metres < dist[prev]:
                heapq.heappush(q, (d + metres, sid, prev))
    return dist, owner


class Walk:
    def __init__(self, stops):
        frame = ogr.read_dataframe(GIS, layer='mang_di_bo', columns=[
            'nut_dau','nut_cuoi','di_xuoi','di_nguoc','tang_osm','loai_loi_di'])
        assert frame.crs.to_epsg() == 32648
        # Shared OSM node IDs preserve grade separation at crossings.
        _, nodes = np.unique(np.stack([frame.nut_dau, frame.nut_cuoi]), return_inverse=True)
        self.a, self.b = nodes.reshape(2, -1)
        self.f = frame.di_xuoi.to_numpy(dtype=bool)
        self.r = frame.di_nguoc.to_numpy(dtype=bool)
        self.length = sh.length(frame.geometry.to_numpy())
        self.ground = np.flatnonzero((frame.tang_osm == '0') & frame.loai_loi_di.isin([
            'loi_di_bo_co_the_osm','via_he_gan_the','duong_dia_phuong_gia_dinh_di_bo']))
        self.tree = sh.STRtree(frame.geometry.to_numpy()[self.ground])
        sidewalk = frame.loai_loi_di.isin(['loi_di_bo_co_the_osm','via_he_gan_the']).to_numpy()
        del frame
        self.guards = obstacles()
        print('Walking network', len(self.length), 'edges', flush=True)
        assert len(stops) < 65534
        bus = np.array([i for i,s in enumerate(stops) if s['status']=='Đang khai thác'
                        and s['facility'] not in ('Bãi hậu cần','Bến Bãi QH 568')
                        and set(s['routes']) - {'MRT1','SWB1'}])
        xy = np.array([stops[i]['xy'] for i in bus])
        pts = sh.points(*TO_M.transform(*xy.T))
        p, e, pos, offset = self.connect(pts, 50)
        order = np.lexsort((e, offset + 4 * (~sidewalk[e]), p))
        chosen = order[np.unique(p[order], return_index=True)[1]]
        self.cuts = defaultdict(list)
        for i in chosen:
            self.cuts[int(e[i])].append((float(pos[i]), float(offset[i]), int(bus[p[i]])+2))
        unmatched = np.ones(len(pts), bool)
        unmatched[p[chosen]] = False
        self.unmatched = sh.STRtree(pts[unmatched])
        self.all_stops = sh.STRtree(pts)
        self.has_stop = np.zeros(len(self.a), bool)
        self.has_stop[list(self.cuts)] = True
        self.dist, self.owner = reverse_paths(self.a, self.b, self.length, self.f, self.r, self.cuts)
        print('Bus stops', len(pts), 'matched', len(chosen), 'reachable nodes',
              np.isfinite(self.dist).sum(), '/', len(self.dist), flush=True)

    def connect(self, points, limit):
        return connectors(points, self.ground, self.tree, self.guards, limit)

    def classify(self, pts):
        p, e, pos, offset = self.connect(pts, 65)
        # Retain ground access options within 25 m of the nearest valid one.
        nearest = np.full(len(pts), np.inf)
        np.minimum.at(nearest, p, offset)
        ok = offset <= nearest[p] + 25
        p, e, pos, offset = p[ok], e[ok], pos[ok], offset[ok]
        via_a = np.where(self.r[e] | (pos < .001), self.dist[self.a[e]] + pos, np.inf)
        rem = self.length[e] - pos
        via_b = np.where(self.f[e] | (rem < .001), self.dist[self.b[e]] + rem, np.inf)
        d = np.minimum(via_a, via_b)
        sid = self.owner[np.where(via_a <= via_b, self.a[e], self.b[e])]
        # A stop partway along the same edge need not be reached via its endpoints.
        for i in np.flatnonzero(self.has_stop[e]):
            for target, extra, key in self.cuts[e[i]]:
                delta = target - pos[i]
                if (self.f[e[i]] and delta >= 0) or (self.r[e[i]] and delta <= 0):
                    if abs(delta) + extra < d[i]:
                        d[i], sid[i] = abs(delta) + extra, key
        d += offset
        best = np.full(len(pts), np.inf)
        np.minimum.at(best, p, d)
        out = np.zeros(len(pts), dtype='<u2')
        win = (best[p] == d) & (d <= LIMIT)
        out[p[win]] = sid[win]
        out[np.isfinite(best) & (best > LIMIT)] = FAR
        # An unlinked nearby stop might change a negative result. This lower
        # bound can only suppress a result, never produce a walking distance.
        maybe, _ = self.unmatched.query(pts, predicate='dwithin', distance=LIMIT + 1)
        out[maybe[out[maybe] == FAR]] = UNKNOWN
        return out, best

    def run(self, label, x, y):
        a = np.zeros(len(x), dtype='<u2')
        detours = 0
        for start in range(0, len(x), 7000):
            part = slice(start, start + 7000)
            pts = sh.points(*TO_M.transform(x[part], y[part]))
            status, best = self.classify(pts)
            a[part] = status
            # QA only. Check triangle inequality and count substantial detours.
            pair, lower = self.all_stops.query_nearest(pts, return_distance=True, all_matches=False)
            assert np.all(best[pair[0]] >= lower - .02)
            detours += int(((lower < 400) & (status[pair[0]] == FAR)).sum())
            if start and start % 70000 == 0:
                print(label, start, '/', len(x), flush=True)
        print(label, 'unknown/far/within', np.bincount(np.minimum(a,2)),
              'detours beyond 500 despite <400 direct', detours, flush=True)
        return a


def main():
    db = json.loads((DATA/'network.json').read_bytes())
    walk = Walk(db['stops'])
    meta = json.loads((CONTEXT/'population.json').read_bytes())
    pixels = np.frombuffer(gzip.decompress((CONTEXT/'population.bin').read_bytes()), '<u2')
    valid = np.flatnonzero(pixels < 65534)
    row, col = np.divmod(valid, meta['w'])
    results = []
    for key in ('apartment', 'school'):
        points = json.loads((CONTEXT/(key+'.json')).read_bytes())
        xy = np.array([p[3:5] for p in points])
        results.append(walk.run(key, *xy.T))
    cells = np.zeros_like(pixels)
    cells[valid] = walk.run('population', meta['west'] + (col+.5)*meta['step'],
                             meta['north'] - (row+.5)*meta['step'])
    print('Population by status', np.bincount(np.minimum(cells[valid],2),
          weights=pixels[valid]/meta['units']).round(), flush=True)
    # Version and lengths protect the client against inconsistent datasets.
    header = np.array([1,len(cells),len(results[0]),len(results[1]),len(db['stops'])], dtype='<u4')
    blob = header.tobytes() + np.concatenate([cells,*results]).astype('<u2').tobytes()
    (CONTEXT/'walking.bin').write_bytes(gzip.compress(blob, compresslevel=6, mtime=0))


if __name__ == '__main__':
    main()
