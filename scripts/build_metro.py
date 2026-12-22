"""Precompute directed walking paths for the static map. Distances in UTM 48N.

Usage: python scripts/build_metro.py walking.gpkg streets.gpkg water.gpkg region.osm.pbf
Requires shapely >=2.1, osmium, pyogrio, geopandas and pyproj.
"""
from collections import defaultdict
from pathlib import Path
from heapq import heappush, heappop
import json
import sys

import osmium
import pyogrio
import shapely as sh
from shapely.ops import substring
from pyproj import Transformer

DATA = Path(__file__).resolve().parents[1] / 'public' / 'data'
to_m = Transformer.from_crs(4326, 32648, always_xy=True).transform
to_xy = Transformer.from_crs(32648, 4326, always_xy=True).transform
LIMIT = 1000
BUS_OFFSET = 35
EXIT_OFFSET = 15


def entrances(pbf, stations):
    pts = [sh.Point(to_m(*s['xy'])) for s in stations]
    tree = sh.STRtree(pts)
    found = defaultdict(list)
    nodes = osmium.FileProcessor(pbf, osmium.osm.NODE).with_filter(
        osmium.filter.TagFilter(('railway', 'subway_entrance')))
    for node in nodes:
        tags = node.tags
        if tags.get('access') in {'no', 'private'} or tags.get('entrance') == 'entrance' or tags.get('exit') == 'no':
            continue
        xy = (node.location.lon, node.location.lat)
        p = sh.Point(to_m(*xy))
        i = tree.nearest(p)
        if p.distance(pts[i]) <= 240:
            found[stations[i]['id']].append((node.id, tags.get('ref', ''), xy))
    return found


def graph(walking, streets, water, stations):
    box = sh.MultiPoint([to_m(*s['xy']) for s in stations]).buffer(LIMIT + 300).bounds
    bounds = (*to_xy(*box[:2]), *to_xy(*box[2:]))
    def layer(name, where=None):
        return pyogrio.read_dataframe(walking, layer=name, bbox=box, where=where)
    frame = layer('mang_di_bo')
    edges = list(frame.itertuples())
    tree = sh.STRtree(frame.geometry.values)
    highway = pyogrio.read_dataframe(streets, layer='duong_theo_chieu', bbox=bounds,
        where="highway in ('trunk','trunk_link','motorway','motorway_link','primary','primary_link') and (bridge is null or bridge='no') and (tunnel is null or tunnel='no')",
        columns=[]).to_crs(32648)
    lakes = pyogrio.read_dataframe(water, layer='gis_osm_water_a_free', bbox=bounds, columns=[]).to_crs(32648)
    barriers = sh.STRtree([*layer('dai_phan_cach_suy_luan').geometry,
        *layer('rao_chan_tuyen_osm','chan_di_bo=1').geometry, *layer('ray_mat_dat_osm').geometry,
        *highway.geometry, *lakes.geometry.make_valid()])
    return edges, tree, barriers


def attach(point, edges, tree, barriers, exit_id=None):
    # A short last-metre connector may join a platform to its street, never cross a divider.
    candidates = []
    for i in tree.query(point, predicate='dwithin', distance=EXIT_OFFSET if exit_id else BUS_OFFSET):
        edge = edges[i]
        pos = edge.geometry.project(point)
        snapped = edge.geometry.interpolate(pos)
        offset = point.distance(snapped)
        exact = exit_id and (exit_id in (edge.nut_dau, edge.nut_cuoi) or offset < .08)
        if not exact:
            if edge.tang_osm != '0' or edge.loai_loi_di in ('cau_bo_hanh_osm','ham_bo_hanh_osm','loi_qua_cung_muc_osm','cau_thang'):
                continue
            if exit_id and edge.highway not in ('footway','path','pedestrian','corridor','living_street','service','residential'):
                continue
            if offset > .02 and len(barriers.query(sh.LineString([point,snapped]), predicate='intersects')):
                continue
        extra = -10 if exact else 0 if edge.highway in ('footway','path','pedestrian','corridor') else 4
        candidates.append((offset+extra, offset, int(i), pos))
    if candidates:
        _, offset, i, pos = min(candidates)
        return i, pos, offset


def split_graph(edges, cuts):
    # Use shared node IDs, never geometric intersections across different levels.
    adj = defaultdict(list)
    start = {}
    for i, e in enumerate(edges):
        end = e.geometry.length
        points = [(0, e.nut_dau)]
        for pos, key in sorted(cuts.get(i, [])):
            if end-pos <= .01:
                start[key] = e.nut_cuoi
            else:
                if pos - points[-1][0] > .01:
                    points.append((pos, -len(start)-1))
                start[key] = points[-1][1]
        points.append((end, e.nut_cuoi))
        for (a, x), (b, y) in zip(points, points[1:]):
            if e.di_xuoi:
                adj[x].append((y, b-a, i, a, b))
            if e.di_nguoc:
                adj[y].append((x, b-a, i, b, a))
    return adj, start


def shortest(adj, start, offsets, sources):
    dist, via, origin, queue = {}, {}, {}, []
    for key in sources:
        if key in start:
            x = start[key]
            if offsets[key] < dist.get(x, float('inf')):
                dist[x], origin[x] = offsets[key], key
                heappush(queue, (dist[x], x))
    while queue:
        d, x = heappop(queue)
        if d != dist[x]:
            continue
        for y, length, i, a, b in adj[x]:
            alt = d + length
            if alt <= LIMIT and alt < dist.get(y, float('inf')):
                dist[y], via[y], origin[y] = alt, (x, i, a, b), origin[x]
                heappush(queue, (alt, y))
    return dist, via, origin


def main(walking, streets, water, pbf):
    data = json.loads((DATA/'network.json').read_bytes())
    stops = {s['id']:s for s in data['stops']}
    ids = next(r for r in data['routes'] if r['code']=='MRT1')['variants'][0]['stops']
    stations = [stops[i] for i in ids]
    exits = entrances(pbf, stations)
    entries = {i:(ref,xy) for items in exits.values() for i,ref,xy in items}
    edges, tree, barriers = graph(walking, streets, water, stations)
    print(len(entries), 'exits,', len(edges), 'walk edges')
    cuts, offsets = defaultdict(list), {}
    def place(key, xy, gate=None):
        item = attach(sh.Point(to_m(*xy)), edges, tree, barriers, gate)
        if item:
            i,pos,d = item
            cuts[i].append((pos,key))
            offsets[key] = d
    for gate, (_,xy) in entries.items():
        place(-gate, xy, gate)
    gates = sh.STRtree([sh.Point(to_m(*xy)) for _,xy in entries.values()])
    for s in stops.values():
        if any(code not in ('MRT1','SWB1') for code in s['routes']) and len(
                gates.query(sh.Point(to_m(*s['xy'])), predicate='dwithin', distance=LIMIT+1)):
            place(s['id'],s['xy'])
    adj, start = split_graph(edges, cuts)
    result = []
    for st in stations:
        sid = st['id']
        sources = [-i for i,_,_ in exits[sid]]
        dist, via, origin = shortest(adj, start, offsets, sources)
        walks = []
        for key, node in start.items():
            if key < 0 or node not in dist or dist[node]+offsets[key] > LIMIT:
                continue
            source = origin[node]
            ref, xy = entries[-source]
            distance = dist[node]+offsets[key]
            path = []
            x = node
            while x in via:
                x,i,a,b = via[x]
                path.append((a,b,edges[i]))
            # Do not rank a stop when most of the distance comes from untraced access links.
            if not path or x != start[source] or distance <= 2*(offsets[source]+offsets[key]):
                continue
            coords = [to_m(*xy)]
            modes = set()
            for a,b,edge in reversed(path):
                assert (a<b and edge.di_xuoi) or (a>b and edge.di_nguoc)
                segment = substring(edge.geometry,a,b)
                assert sh.Point(coords[-1]).distance(sh.Point(segment.coords[0])) <= (offsets[source]+.03 if len(coords)==1 else .03)
                coords.extend(segment.coords)
                modes.add(edge.loai_loi_di)
            coords.append(to_m(*stops[key]['xy']))
            shape = sh.remove_repeated_points(sh.LineString(coords))
            assert abs(shape.length-distance)<.08, (sid,key,distance,shape.length)
            line = [[round(x,7),round(y,7)] for x,y in (to_xy(*p) for p in shape.coords)]
            walks.append(dict(stop=key, m=round(distance,2), exit=ref, path=line,
                stairs='cau_thang' in modes, bridge='cau_bo_hanh_osm' in modes,
                linked=round(offsets[source]+offsets[key],1)))
        walks.sort(key=lambda a:(a['m'], a['stop']))
        result.append(dict(station=sid, walks=walks))
        print(sid, st['name'], 'exit offsets', [round(offsets[k],1) if k in offsets else '-' for k in sources],
            'at 300/500/800/1000', [sum(w['m']<=d for w in walks) for d in (300,500,800,1000)],
            'nearest', [(w['stop'],stops[w['stop']]['name'],round(w['m'])) for w in walks[:2]])
    assert len(result)==14 and len(set(ids))==len(result)
    (DATA/'metro.json').write_text(json.dumps(result,separators=(',',':'),ensure_ascii=False),encoding='utf-8')


if __name__ == '__main__':
    main(*sys.argv[1:])
