"""Extract reference geometry for the web map without changing the eBMS network."""
import json
from pathlib import Path

import pyogrio
import shapely as sh

ROOT = Path(__file__).resolve().parents[1]
GPKG = ROOT.parent / 'outputs/Buyt_song_345_V2/Buyt_song_345_V2.gpkg'


def build():
    network = json.loads((ROOT / 'public/data/network.json').read_bytes())
    swb, = [r for r in network['routes'] if r['code'] == 'SWB1']
    trip = next(v for v in swb['variants'] if v['out'])
    routes = pyogrio.read_dataframe(GPKG, layer='Lo_trinh').sort_values('so_tuyen')
    marks = pyogrio.read_dataframe(GPKG, layer='Ben_va_diem_qua')
    assert list(routes.ma) == ['DT01', 'DT02', 'DT03'] and routes.crs.to_epsg() == 4326
    assert routes.geometry.is_valid.all() and routes.geometry.geom_type.eq('LineString').all()
    # The three additional SWB1 piers are listed by the operator. None of
    # the 31 candidate sites is a confirmed stop for routes 3, 4 or 5.
    extra = pyogrio.read_dataframe(GPKG, layer='Ben_doc_tuyen_tham_khao',
                                    where="ma IN ('W01', 'W02', 'W04')")
    assert set(extra.ten) == {'Thủ Thiêm', 'Ba Son', 'Thảo Điền'}
    assert len(marks) == 5 and len(trip['stops']) == 5
    # Keep the two V2 lines intact. Split only their display strokes at
    # the last shared vertex, and the northern leg at the Thanh Đa fork.
    a, b, c = routes.geometry
    fork = next(i for i, (x, y) in enumerate(zip(a.coords, b.coords)) if x != y) - 1
    metric = routes.to_crs(32648).geometry
    overlap = metric.iloc[0].intersection(metric.iloc[1]).length
    assert 2629 < overlap < 2632 and abs(sh.LineString(metric.iloc[0].coords[:fork+1]).length - overlap) < 1
    thanh_da = next(s['xy'] for s in network['stops'] if s['id'] == trip['stops'][2])
    north = min(range(len(c.coords)), key=lambda i: sh.Point(c.coords[i]).distance(sh.Point(thanh_da)))
    assert 6300 < sh.LineString(metric.iloc[2].coords[:north+1]).length < 6700
    result = dict(
        routes=[dict(code=r.ma, number=r.so_tuyen, name=r.ten_tuyen, via=r.lo_trinh, color=r.mau,
                     split=north if r.so_tuyen == 5 else fork, coords=list(r.geometry.coords))
                for r in routes.itertuples()],
        marks=[dict(name=r.ten_moc, role=r.loai, routes=[int(n) for n in r.tuyen.split(',')],
                    xy=list(r.geometry.coords[0])) for r in marks.itertuples()],
        extra=[dict(name=r.ten, xy=list(r.geometry.coords[0])) for r in extra.itertuples()],
    )
    (ROOT / 'src/waterbus-data.json').write_text(
        json.dumps(result, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    print('SWB1 + 3 V2 paths, shared vertices', fork, north)


if __name__ == '__main__':
    build()
