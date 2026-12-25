"""Display the observed turns at Công trường Dân Chủ, never a virtual road."""
from collections import defaultdict

import shapely as sh
from pyproj import Transformer
from shapely.ops import substring


def dan_chu(strokes, local, network):
    # This plaza has no closed OSM roundabout. The seven main approaches
    # cross these sections away from the diverging oneway stubs and stops.
    zone = sh.box(106.67970, 10.77710, 106.68265, 10.77883)
    arms = dict(west=(-126,183), north=(87,183), south=(-15,10), inbound=(-2,10),
                hien=(101,10), east=(165,37), sau=(165,149), local_in=(-1,183), local_out=(5,183))
    # Two branch points on the observed turns. These only locate cuts;
    # intermediate vertices are taken from the original eBMS polylines.
    turns = {('east','sau'): [], ('inbound','hien'): [],
             ('north','west'): ['fork','merge'], ('west','south'): ['merge'],
             ('north','south'): ['fork','merge'], ('north','local_out'): ['fork'],
             ('local_in','south'): ['merge']}

    def point(xy):
        return sh.Point(106.681 + xy[0]*1e-5, 10.777 + xy[1]*1e-5)

    def arm(xy):
        distances = [(point(pos).distance(sh.Point(xy)), name) for name,pos in arms.items()]
        distance, name = min(distances)
        if distance > 0.000125:
            raise ValueError(f'Unreviewed Dân Chủ approach: {xy}')
        return name

    retained, ports = [], {}
    for item in strokes:
        line = sh.geometry.shape(item['geometry'])
        if not zone.intersects(line):
            retained.append(item)
            continue
        if item['properties']['rank'] != 2 or 'underRanges' in item['properties']:
            raise ValueError('Unexpected grade at Dân Chủ')
        for part in sh.get_parts(line.difference(zone)):
            if part.is_empty:
                continue
            coords = list(part.coords)
            for end in (0, -1):
                if zone.boundary.distance(sh.Point(coords[end])) < 1e-9:
                    name = arm(coords[end])
                    if name in ports:
                        raise ValueError(f'Duplicate Dân Chủ approach {name}')
                    ports[name] = sh.Point(coords[end])
            retained.append(dict(item, geometry=sh.geometry.mapping(part)))
    if set(ports) != set(arms) - {'local_in','local_out'}:
        raise ValueError('Recheck Dân Chủ road cuts')

    paths = defaultdict(list)
    cuts = {'fork':point((52,103)), 'merge':point((43,95))}
    for route in network['routes']:
        code = route['code']
        if code in ('MRT1','SWB1'):
            continue
        for variant in route['variants']:
            trace = sh.LineString(variant['coords'])
            if not trace.intersects(zone):
                continue
            # A stop offset on 3 Tháng 2 doubles back on itself. Clip each
            # original segment in order so a self-crossing doesn't split the trip.
            sections = []
            for start, end in zip(trace.coords, list(trace.coords)[1:]):
                if start == end:
                    continue
                leg = sh.LineString([start,end]).intersection(zone)
                if leg.length == 0:
                    continue
                if not sections or sections[-1][-1] != leg.coords[0]:
                    sections.append([leg.coords[0]])
                sections[-1].append(leg.coords[-1])
            for section in sections:
                part = sh.LineString(section)
                if part.is_empty or part.length < .00001:
                    continue
                a, b = arm(part.coords[0]), arm(part.coords[-1])
                keys = [a, *turns[a,b], b]
                at = [0., *(part.project(cuts[k]) for k in keys[1:-1]), part.length]
                for i, (left, right) in enumerate(zip(keys, keys[1:])):
                    if at[i+1] <= at[i]:
                        raise ValueError('Reversed turn at Dân Chủ')
                    segment = substring(part, at[i], at[i+1])
                    if (left,right) == ('merge','west'):
                        left, right, segment = right, left, sh.reverse(segment)
                    paths[left,right].append((code,segment))

    # Pick an observed medoid for each shared section, requiring every
    # journey to remain within 13 m of its display geometry in both directions.
    ports.update(cuts)
    metric = Transformer.from_crs(4326, 32648, always_xy=True)
    branches = []
    for (a,b), group in paths.items():
        codes = sorted({code for code,_ in group})
        tracks = [track for _,track in group]
        if len(codes) < 2:
            raise ValueError(f'Review changed Dân Chủ turn {a} to {b}')
        best = min(tracks, key=lambda t: sum(sh.hausdorff_distance(t, tracks)))
        left = ports.get(a, sh.Point(best.coords[0]))
        right = ports.get(b, sh.Point(best.coords[-1]))
        mid = [v for v in best.coords[1:-1] if min(left.distance(sh.Point(v)), right.distance(sh.Point(v))) > .00007]
        # Remove short out-and-back stop spurs only on the display copy.
        if b == 'south':
            # End the rendered arc on the carriageway, before the trace
            # detours sideways to the stop and returns to this same point.
            mid = [v for v in mid if right.distance(sh.Point(v)) > .00012]
        points = [left.coords[0], *mid, right.coords[0]]
        for i in reversed(range(1, len(points)-1)):
            if (i+1 < len(points) and sh.Point(points[i-1]).distance(sh.Point(points[i+1])) < .000045
                    and sh.Point(points[i]).distance(sh.Point(points[i+1])) < .0001):
                points.pop(i)
        if len(points) > 2:
            for _ in range(2):
                smooth = [points[0]]
                for p,q in zip(points,points[1:]):
                    for t in (.25,.75):
                        smooth.append(tuple((1-t)*x+t*y for x,y in zip(p,q)))
                points = [*smooth, points[-1]]
        shown = sh.LineString(points)
        samples = sh.segmentize(sh.transform([shown, *tracks], metric.transform, interleaved=False), 1)
        deviations = sh.frechet_distance(samples[0], samples[1:])
        print('Dân Chủ', a, b, codes, round(max(deviations), 2), 'm')
        if max(deviations) > 13:
            raise ValueError(f'Diverging Dân Chủ traces {a} to {b}')
        if a.startswith('local') or b.startswith('local'):
            branches.append(list(shown.coords))
        else:
            retained.append(dict(type='Feature',geometry=sh.geometry.mapping(shown),
                                 properties=dict(rank=2, count=len(codes), codes='|'.join(codes), turn='Dân Chủ')))
    for coords in local:
        line = sh.LineString(coords)
        if not zone.intersects(line):
            branches.append(coords)
        else:
            branches.extend(list(part.coords) for part in sh.get_parts(line.difference(zone)) if part.length > 0)
    return retained, branches
