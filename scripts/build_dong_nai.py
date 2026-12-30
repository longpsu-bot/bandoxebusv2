"""Draw regional context outside the bus screening area."""
from collections import defaultdict
import json

import osmium as osm
import pyogrio
import shapely as sh

from build_corridor_review import DATA, ROOT, UTM, WGS, feature, project, rank_for
from build_ring_roads import PBF

PHUOC_THAI = ('1006639210', '1352000918', '1545835812', '1334478406', '1094232751', '1127913848')

# Newer OSM geometry for the four CT.01 ↔ CT.28 movements. Shared
# approaches occur once. Exclude proposed extensions and other QL.51 ramps.
TAN_HIEP = (
    1288554749, 1127913851, 1288554754, 1460545089,  # from Bến Lức
    1594815447, 1460545086, 1460545088,              # to Biên Hòa
    1594815448, 1162524233, 1462398592,              # to Vũng Tàu
    1567258260, 1460545087, 1590575612, 1462398594,  # from Biên Hòa
    1460545083, 1460545084, 1595784750, 1460545085, 1559247371, 1127913850,  # from Vũng Tàu
    1462398644, 1288554748,                          # to Bến Lức
)


def add_tan_hiep(lines):
    """Join only the six terminal nodes to the corresponding existing carriageways."""
    factory = osm.geom.WKBFactory()
    ways = (osm.FileProcessor(str(PBF)).with_locations('flex_mem')
            .with_filter(osm.filter.EntityFilter(osm.osm.WAY))
            .with_filter(osm.filter.IdFilter(list(TAN_HIEP))))
    ramps = {}
    for way in ways:
        assert way.tags['highway'] == 'motorway_link' and way.tags.get('access') == 'no'
        line = project(sh.from_wkb(factory.create_linestring(way)), UTM)
        ramps[way.id] = feature(line, rank=0, link=True, way=str(way.id), interchange='Tân Hiệp',
                                access='no', ref=way.tags.get('ref', ''), n='', length=round(line.length),
                                layer=int(way.tags.get('layer', '0')), bridge=way.tags.get('bridge') == 'yes')

    # Fit a PBF endpoint to the exported mainline (different OSM vintage).
    # Insert a vertex on the existing segment, never move a mainline vertex.
    main = [f for f in lines if f['properties']['rank'] == 0 and not f['properties'].get('link')]
    for way, end, ref in [(1288554749, 0, 'CT.01'), (1288554748, -1, 'CT.01'),
                          (1460545088, -1, 'CT.28'), (1462398592, -1, 'CT.28'),
                          (1567258260, 0, 'CT.28'), (1460545083, 0, 'CT.28')]:
        ramp = ramps[way]['geometry']['coordinates']
        point = sh.Point(UTM.transform(*ramp[end]))
        candidates = [f for f in main if ref in f['properties']['ref'].split(';')]
        target = min(candidates, key=lambda f: project(sh.geometry.shape(f['geometry']), UTM).distance(point))
        # Keep the long CT.28 name on the approaches, clear of both flyovers.
        if target['properties']['ref'] == 'CT.28':
            target['properties']['hideLabel'] = True
        coords = target['geometry']['coordinates']
        vertices = project(sh.LineString(coords), UTM).coords
        i = min(range(1, len(coords)), key=lambda k: sh.LineString(vertices[k-1:k+1]).distance(point))
        edge = sh.LineString(vertices[i-1:i+1])
        assert edge.distance(point) < 8, way
        if sh.Point(vertices[i-1]).distance(point) < 8:
            i -= 1
        elif sh.Point(vertices[i]).distance(point) >= 8:
            foot = edge.interpolate(edge.project(point))
            coords.insert(i, [round(v, 6) for v in WGS.transform(foot.x, foot.y)])
        ramp[end] = coords[i]
        ramps[way]['properties']['length'] = round(project(sh.LineString(ramp), UTM).length)
    lines.extend(ramps[way] for way in TAN_HIEP)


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
    add_tan_hiep(lines)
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
