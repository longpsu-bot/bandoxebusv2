"""Draw regional context outside the bus screening area."""
from collections import defaultdict
import json

import pyogrio
import shapely as sh

from build_corridor_review import DATA, ROOT, feature, rank_for

# Verified CT.01 exits and entries at QL.51 only. The adjoining Tân Hiệp
# construction links do not establish a through connection to CT.28.
PHUOC_THAI = ('1006639210', '1352000918', '1545835812', '1334478406', '1094232751', '1127913848')


def build():
    base = ROOT / 'Data base package'
    province = pyogrio.read_dataframe(
        base / 'Việt Nam (tỉnh thành) - 34.geojson', where="ten_tinh='Đồng Nai'",
    ).to_crs(32648)
    assert len(province) == 1
    # Short overlap at the boundary to prevent seams. No snapping across datasets.
    clip = province.geometry.iloc[0].buffer(30)
    sh.prepare(clip)
    roads = pyogrio.read_dataframe(
        base / 'vietnam.gpkg', layer='gis_osm_roads_free', bbox=(106.43, 10.42, 107.85, 11.68),
        columns=['osm_id', 'fclass', 'ref', 'name', 'layer', 'bridge', 'tunnel'],
        where="fclass IN ('trunk','motorway','primary') "
              f"OR (fclass='motorway_link' AND osm_id IN {PHUOC_THAI})",
    ).to_crs(32648)
    groups = defaultdict(list)
    landmarks = {'Cầu Đồng Nai', 'Cầu Hóa An', 'Cầu Long Thành', 'Cầu Nhơn Trạch', 'Cầu Thủ Biên'}
    crossings = defaultdict(list)
    ramps = {}
    contacts = set()
    for r in roads.itertuples():
        if not sh.intersects(clip, r.geometry):
            continue
        name, ref = r.name or '', r.ref or ''
        if r.fclass == 'motorway_link':
            contacts.update((r.geometry.coords[0], r.geometry.coords[-1]))
            ramps[r.osm_id] = feature(r.geometry, rank=0, link=True, way=r.osm_id, ref=ref,
                                      badge=ref.replace('.', ''), n=name, layer=r.layer,
                                      bridge=r.bridge == 'T', tunnel=r.tunnel == 'T', length=round(r.geometry.length))
            continue
        if name in landmarks and r.bridge == 'T':
            crossings[name].append(r.geometry)
        key = (rank_for(r.fclass, name, ref), ref, name, r.layer, r.bridge == 'T', r.tunnel == 'T')
        for line in sh.get_parts(r.geometry.intersection(clip)):
            if line.geom_type == 'LineString' and line.length > 0.3:
                groups[key].append(line)
    lines = []
    for (rank, ref, name, layer, bridge, tunnel), parts in sorted(groups.items()):
        for line in sh.get_parts(sh.line_merge(sh.multilinestrings(parts))):
            reduced = sh.simplify(line, 1)
            # Keep shared vertices even on nearly straight stretches of QL.51.
            if ref in ('QL.51', 'CT.01') and contacts.intersection(line.coords):
                keep = set(reduced.coords) | contacts
                reduced = sh.LineString([xy for xy in line.coords if xy in keep])
            lines.append(feature(reduced, rank=rank, ref=ref, badge=ref.replace('.', ''), n=name, layer=layer,
                                 bridge=bridge, tunnel=tunnel, length=round(line.length)))
    assert set(ramps) == set(PHUOC_THAI)
    lines.extend(ramps[way] for way in PHUOC_THAI)
    assert {'Cầu Đồng Nai', 'Cầu Long Thành', 'Cầu Nhơn Trạch', 'Cầu Hóa An'} <= {
        f['properties']['n'] for f in lines if f['properties']['bridge']}
    assert {'QL.1', 'QL.1K', 'QL.51', 'QL.56', 'CT.29', 'CT.40'} <= {f['properties']['ref'] for f in lines}
    assert set(crossings) == landmarks
    marks = []
    for name, parts in sorted(crossings.items()):
        deck = sh.multilinestrings(parts)
        center = sh.shortest_line(deck.centroid, deck)
        point = sh.get_point(center, -1) if center is not None else deck.centroid
        marks.append(feature(point, n=name, landmark=True))
    (DATA / 'dong-nai.json').write_text(
        json.dumps(dict(type='FeatureCollection', features=lines + marks), ensure_ascii=False, separators=(',', ':')),
        encoding='utf-8')
    print(len(lines), 'reference lines in Đồng Nai')


if __name__ == '__main__':
    build()
