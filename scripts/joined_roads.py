"""Joined TP.HCM road geometry. Never infer a bus route from a road join."""
from collections import defaultdict

import numpy as np
import pyogrio
import shapely as sh


def load_axes(edges, path, updated, kinds):
    # Doan_goc is the per-edge decomposition of Lo_trinh_theo_truc. It
    # preserves portals, carriageways and grades that a dissolved line loses.
    rows = pyogrio.read_dataframe(path, layer='Doan_goc', where=f'highway IN {kinds!r}',
                                  columns=['id_doan', 'ma_truc', 'ten_truc', 'ghep',
                                           'nut_dau_osm', 'nut_cuoi_osm', 'osm_way_id'])
    if rows.crs.to_epsg() != 32648 or not rows.id_doan.is_unique:
        raise ValueError('Expected unique UTM 48N segments in Doan_goc')
    rows = rows.set_index('id_doan').loc[[e['id'] for e in edges]]
    lines = rows.geometry.to_numpy()
    same = sh.equals_exact(lines, [e['line'] for e in edges], tolerance=.001)
    if not same.all():
        raise ValueError(f'Incompatible road geometry at {rows.index[~same][0]}')
    for edge, row in zip(edges, rows.itertuples(), strict=True):
        nodes = tuple(int(x) if np.isfinite(x) else (edge['id'], side)
                      for side, x in enumerate((row.nut_dau_osm, row.nut_cuoi_osm)))
        if nodes != edge['nodes'] or str(row.osm_way_id) != edge['way']:
            raise ValueError(f'Incompatible road identifiers at {row.Index}')
        edge.update(line=row.geometry, axis_id=row.ma_truc or '', axis=row.ten_truc or '',
                    assigned=bool(row.ghep))

    # Multiple reviewed paths share approaches. Use ordered edge membership
    # rather than adding each full MultiLineString to the map again.
    joins = pyogrio.read_dataframe(updated, layer='Truc_ky_9', read_geometry=False,
                                   columns=['ma_noi', 'day_canh', 'id_ra_soat', 'ten_noi', 'ma_a', 'ma_b'])
    reviewed = pyogrio.read_dataframe(updated, layer='Cap_nhat_3030_ky_6', read_geometry=False,
                                      columns=['id_doan', 'da_noi_ky_6', 'truc_chinh', 'osm_way_id',
                                               'nut_dau_osm', 'nut_cuoi_osm'])
    confirmed = set(reviewed.id_doan[reviewed.da_noi_ky_6 == 1])
    by_id = {edge['id']: edge for edge in edges}
    used, links = set(), {}
    for group in joins.itertuples():
        ids = {v.strip() for v in group.id_ra_soat.split('|')}
        tokens = group.day_canh.split('|')
        # Boundary ways may be clipped mid-edge. Verify their OSM way and
        # known endpoint, but never stitch across a missing external edge.
        represented = {t[1:] for t in tokens if t.startswith(('+', '-'))}
        for token in tokens:
            if token.startswith('OSM:'):
                _, way, nodes = token.split(':')
                a, b = map(int, nodes.split('>'))
                for row in reviewed[reviewed.id_doan.isin(ids)].itertuples():
                    known = {int(n) for n in (row.nut_dau_osm, row.nut_cuoi_osm) if np.isfinite(n)}
                    if str(row.osm_way_id) == way and known and known <= {a, b}:
                        represented.add(row.id_doan)
        if not ids <= represented or not ids <= confirmed:
            raise ValueError(f'Unconfirmed connection in {group.ma_noi}')
        used.update(ids)
        links[group.ma_noi] = dict(name=group.ten_noi, axes=[a for a in (group.ma_a, group.ma_b) if a])
        previous = None
        for token in tokens:
            edge = by_id.get(token[1:])
            if edge is None:  # Outside the five displayed road classes. Do not skip over it.
                previous = None
                continue
            if edge['id'] in ids:
                edge.setdefault('via', set()).add(group.ma_noi)
                edge.setdefault('via_name', group.ten_noi)
            side = int(token[0] == '-')
            if previous:
                other, end = previous
                node = edge['nodes'][side]
                if (node != other['nodes'][end] or
                        edge['line'].coords[-side] != other['line'].coords[-end]):
                    raise ValueError(f'Disconnected chain {group.ma_noi} at {token}')
                other.setdefault('next', set()).add((node, edge['id']))
                edge.setdefault('next', set()).add((node, other['id']))
            previous = edge, 1 - side
    if used != confirmed or not joins.ma_noi.is_unique:
        raise ValueError('Truc_ky_9 and Cap_nhat_3030_ky_6 disagree')
    return dict(base=path.name, updates=updated.name, chains=len(joins), connected=len(used), links=links,
                mainConnected=int(reviewed.loc[reviewed.truc_chinh == 1, 'da_noi_ky_6'].sum()),
                assigned=sum(e['assigned'] for e in edges))


def continuation(a, b, node):
    """An explicit adjacent pair takes priority over a common axis name."""
    if (node, b.get('id')) in a.get('next', ()):
        return 2
    if a.get('axis_id') and a['axis_id'] == b.get('axis_id'):
        return 1
    return 0


def through_paths(segments):
    """Join display pieces by node and exact endpoint, with no virtual lines."""
    ends = defaultdict(list)
    for i, (line, first, last) in enumerate(segments):
        for side, edge in enumerate((first, last)):
            p = line.coords[-side]
            end = int(edge['line'].coords[0] != p)
            if p != edge['line'].coords[-end]:
                raise ValueError('Endpoint lost at ' + edge['id'])
            node = edge['nodes'][end]
            q = line.interpolate(-min(line.length, 12) if side else min(line.length, 12)).coords[0]
            v = np.subtract(q, p)
            ends[node, p, edge['rank']].append(((i, side), edge, (2*end-1)*edge['direction'],
                                                v / max(np.linalg.norm(v), 1e-6)))
    best = {}
    for (node, _, _), options in ends.items():
        for here, edge, direction, v in options:
            choices = []
            for there, other, travel, w in options:
                if here[0] == there[0] or direction * travel > 0:
                    continue
                priority = continuation(edge, other, node)
                if not priority or (priority == 1 and v @ w > -.55):
                    continue
                choices.append((-priority, float(v @ w), there))
            choices.sort()
            if choices and (len(choices) == 1 or choices[0][0] < choices[1][0]
                            or choices[1][1] - choices[0][1] > .08):
                best[here] = choices[0][2]
    pairs = {k:v for k,v in best.items() if best.get(v) == k}
    seen = set()
    for loop in (False, True):
        for i in range(len(segments)):
            side = int((i, 0) in pairs)
            if i in seen or (not loop and (i, side) in pairs):
                continue
            path = []
            while i not in seen:
                seen.add(i)
                path.append((i, side))
                if (i, 1-side) not in pairs:
                    break
                i, side = pairs[i, 1-side]
            if len(path) > 1:
                yield path
