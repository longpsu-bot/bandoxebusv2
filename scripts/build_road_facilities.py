"""Export the four Trục đường layers. Project sites never leak into other layers."""
import json
import re
from pathlib import Path
import pyogrio


APP = Path(__file__).resolve().parents[1]
SOURCE = APP.parent / "Ha_tang_ben_bai" / "QGIS_Ben_bai_V13"
VIEWS = {"existing": "hien_huu", "projects": "thi_cong_quy_hoach", "qd568": "theo_qd_568", "cs9": "theo_cs9"}


def build():
    points, icons, totals = {}, {}, {}
    source_kinds = {}
    for key, view in VIEWS.items():
        frame = pyogrio.read_dataframe(SOURCE / "Ben_bai.gpkg", layer=view)
        assert frame.crs.to_epsg() == 4326 and frame.ma.is_unique
        mapped = frame.loc[frame.geometry.notna() & ~frame.geometry.is_empty]
        totals[key] = {"records": len(frame), "located": len(mapped)}
        for r in mapped.itertuples():
            if key == "qd568":
                source_kinds.setdefault(r.ma, {})["kind568"] = r.loai_568
            elif key == "cs9":
                source_kinds.setdefault(r.ma, {})["kindCS9"] = r.loai_cs9
            geom = r.geometry
            assert geom.geom_type == "Point" and 100 < geom.x < 110 and 7 < geom.y < 16
            xy = [round(geom.x, 7), round(geom.y, 7)]
            if r.ma in points:
                assert points[r.ma]["xy"] == xy and points[r.ma]["icon"] == r.ky_hieu
                points[r.ma][key] = True
                continue
            assert re.fullmatch("[a-z0-9-]+", r.ky_hieu)
            if r.ky_hieu not in icons:
                svg = (SOURCE / "ky_hieu" / (r.ky_hieu + ".svg")).read_text(encoding="utf-8")
                icons[r.ky_hieu] = svg.strip()
            # The main site retains its operational status even if a proposed
            # technical yard at the same location belongs to the 568 appendix.
            points[r.ma] = {
                "id": r.ma, "xy": xy, "name": r.ten, "label": r.nhan or r.ten,
                "category": r.loai, "grade": r.loai_bxk, "manager": r.quan_ly,
                "status": r.trang_thai, "position": r.vi_tri, "icon": r.ky_hieu, "routes": r.tuyen_ebms,
                "area": r.dt_hien_thi, "parking": r.dt_do_xe_m2 if r.dt_do_xe_m2 > 0 else None,
                "ring": bool(r.khoanh_vd2), "code568": r.ma_568, "codeCS9": r.ma_cs9,
                **({"projectSource": r.nguon_mau, "projectColor": r.mau} if key == "projects" else {}),
                **{flag: flag == key for flag in VIEWS},
            }
    assert len({tuple(p["xy"]) for p in points.values()}) == len(points)
    assert [(s["records"], s["located"]) for s in totals.values()] == [(106,104),(38,22),(24,24),(112,112)]
    assert sum(p["manager"] == "Trung tâm" and p["existing"] for p in points.values()) == 35
    assert {p["id"] for p in points.values() if p["projects"] and p["manager"] == "Trung tâm"} == {
        "D059", "D083", "D096", "D097", "D102", "D103"}
    assert sum(p["status"] == "Tạm" for p in points.values()) == 50
    assert len(points) == 146
    for p in points.values():
        assert p["projects"] == (p["status"] in ("Thi công","Dự kiến","Quy hoạch"))
        assert p["existing"] == (p["status"] in ("Hiện hữu","Tạm"))
        assert p["qd568"] == (bool(p["code568"]) and not p["projects"])
        assert p["cs9"] == (bool(p["codeCS9"]) and not p["projects"])
        assert ('hard-hat' in icons[p["icon"]]) == (p["id"] == "D083") == (p["status"] == "Thi công")
        assert ('#FFD326' in icons[p["icon"]]) == (p["projects"] and p["id"] != "D083")
        if p["projects"]:
            source, fill = (("Trung tâm", "#40B533") if p["manager"] == "Trung tâm" else
                            ("QĐ 568", "#DB2535") if p["code568"] else
                            ("CS9", "#F97909") if p["codeCS9"] else ("Nguồn khác", "#767D85"))
            assert (p["projectSource"],p["projectColor"]) == (source,fill)
            assert f'fill="{fill}"' in icons[p["icon"]]
    # The temporary classification of 49 sites comes from the CS9 survey.
    # A stop ID on an eBMS route alone does not confirm its current status.
    # D069 also appears in the Centre's inventory and has a route 70 match.
    temporary = [p for p in points.values() if p["status"] == "Tạm"]
    assert all(p["cs9"] for p in temporary)
    assert {p["id"] for p in temporary if p["routes"]} == {"D069"}
    assert points["D069"]["routes"] == "70"
    for p in temporary:
        if p["id"] != "D069":
            p["existing"] = False
            totals["existing"]["located"] -= 1
            totals["existing"]["records"] -= 1
    assert totals["existing"] == {"records":57, "located":55}
    assert sum(p["existing"] for p in points.values()) == 55
    assert {p["id"] for p in temporary if p["qd568"]} == {"D061"}
    # Each comparison has its own function at a shared site.
    for site, kinds in source_kinds.items():
        points[site].update(kinds)
    assert points["D061"]["kind568"] == "Bến xe buýt khu vực"
    output = APP / "src" / "road-facilities.json"
    data = {"totals": totals, "icons": icons, "points": list(points.values())}
    output.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(points)} locations, {len(icons)} symbols", totals)


if __name__ == "__main__":
    build()
