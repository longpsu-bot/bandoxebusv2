"""Export the two scenario layers selected in Lop_dung_phan_tich.csv."""
from pathlib import Path
import json
import pyogrio

ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT.parent / 'outputs/Goi_du_lieu_phan_tich_20261228'
SOURCES = {
    2030: ('10_Truc_duong_Metro/Truc_6.gpkg', 'Metro_2030', 'Ga_2030_cap_nhat', 7, 140, 140),
    2035: ('08_Metro/Metro.gpkg', 'metro_2035', 'ga_2035', 12, 308, 305),
}

# Only restore spelling on unambiguous names. Keep the source's "Ga gần"
# descriptions as landmarks, not official station names.
NAMES = {
    'Ga Nhà Hát thành Phố': 'Ga Nhà hát Thành phố', 'Ga Ba Son': 'Ga Ba Son',
    'Ga Ben Thanh': 'Ga Bến Thành', 'Ga CV Van Thanh': 'Ga Công viên Văn Thánh',
    'Ga Tan Cang': 'Ga Tân Cảng', 'Ga Thao Dien': 'Ga Thảo Điền', 'Ga An Phu': 'Ga An Phú',
    'Ga Rach Chiec': 'Ga Rạch Chiếc', 'Ga Phuoc Long': 'Ga Phước Long',
    'Ga Cong Nghe Cao': 'Ga Công nghệ cao', 'Ga Suoi Tien': 'Ga Suối Tiên',
    'Ga Thu Duc': 'Ga Thủ Đức', 'Ga Can Gio': 'Ga Cần Giờ', 'Ga Binh Khanh': 'Ga Bình Khánh',
    'Ga Tan Thuan': 'Ga Tân Thuận', 'Ga HSR Ben Thanh': 'Ga HSR Bến Thành', 'Ga Nha Be': 'Ga Nhà Bè',
}


def coord(point):
    return [round(v, 7) for v in point]


def scenario(year, path, rail_layer, station_layer, count, records, sites):
    lines = pyogrio.read_dataframe(MODEL / path, layer=rail_layer)
    stations = pyogrio.read_dataframe(MODEL / path, layer=station_layer)
    assert len(lines) == lines.ma_metro.nunique() == count and len(stations) == records
    assert set(lines.nam) == set(stations.nam) == {year}
    # Never merge by station name or distance. One row may serve several lines.
    stations = stations.drop_duplicates(subset=['geometry', 'ten_ga', 'ma_metro'])
    assert len(stations) == stations.geometry.nunique() == sites
    routes = []
    points = []
    for row in lines.to_crs(4326).itertuples():
        assert not row.geometry.is_empty and row.geometry.is_valid
        routes.append(dict(code=row.ma_metro, name=row.ten_tuyen,
                           paths=[[coord(xy) for xy in part.coords] for part in row.geometry.geoms]))
    for row in stations.to_crs(4326).itertuples():
        codes = row.ma_metro.split('/')
        assert set(codes) <= set(lines.ma_metro)
        name = ' '.join(row.ten_ga.split())
        points.append(dict(name=NAMES.get(name, name), codes=codes, xy=coord(row.geometry.coords[0])))
    assert len({tuple(p['xy']) for p in points}) == sites
    assert set(c for p in points for c in p['codes']) == set(lines.ma_metro)
    print(year, count, 'lines,', records, 'records,', sites, 'sites')
    return dict(lines=routes, stations=points)


if __name__ == '__main__':
    result = {year: scenario(year, *params) for year, params in SOURCES.items()}
    (ROOT / 'src/metro-years.json').write_text(
        json.dumps(result, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
