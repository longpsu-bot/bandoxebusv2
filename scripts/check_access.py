"""Small network fixtures. Run with the GIS Python used for build_access.py."""
import numpy as np
import shapely as sh
from build_access import Walk, reverse_paths, UNKNOWN, FAR


def network(xy, arcs, cuts, water=(), unmapped=()):
    walk = Walk.__new__(Walk)
    walk.a, walk.b, dirs = np.array(arcs).T
    walk.f, walk.r = dirs >= 0, dirs <= 0
    edges = sh.linestrings(np.array(xy, dtype=float)[np.column_stack((walk.a, walk.b))])
    walk.length = sh.length(edges)
    walk.guards = sh.STRtree([]), sh.STRtree(water)
    walk.tree = sh.STRtree(edges)
    walk.ground = np.arange(len(edges))
    walk.cuts = cuts
    walk.unmatched = sh.STRtree(unmapped)
    walk.has_stop = np.zeros(len(edges), bool)
    walk.has_stop[list(cuts)] = True
    walk.dist, walk.owner = reverse_paths(walk.a, walk.b, walk.length, walk.f, walk.r, cuts)
    return walk


def run():
    # Walking in the permitted direction only, with both access offsets.
    line = [(0, 0), (1200, 0)]
    w = network(line, [(0, 1, 1)], {0: [(800, 8, 2)]})
    status, d = w.classify(sh.points([[320, 12], [319, 12], [900, 0], [350, 90]]))
    assert status.tolist() == [2, FAR, UNKNOWN, UNKNOWN]
    assert d[0] == 500 and d[1] == 501
    # Shortest network path can go to a different stop than the closest by air.
    # Two streets on opposite riverbanks meet only at the west bridge.
    coords = [(0, 0), (600, 0), (0, 60), (600, 60)]
    arcs = [(0, 1, 0), (0, 2, 0), (2, 3, 0)]
    water = [sh.box(1, 12, 620, 48)]
    w = network(coords, arcs, {2: [(400, 0, 2)]}, water)
    status, d = w.classify(sh.points([[400, 0]]))
    assert status[0] == FAR and d[0] == 860
    w = network(coords, arcs, {2: [(400, 0, 2)], 0: [(100, 0, 3)]}, water)
    status, d = w.classify(sh.points([[400, 0]]))
    assert status[0] == 3 and d[0] == 300
    # A stop that cannot be attached cannot turn an uncertain area into a gap.
    w = network(line, [(0, 1, 0)], {0: [(900, 0, 2)]}, unmapped=[sh.Point(150, 10)])
    status, d = w.classify(sh.points([[100, 0]]))
    assert d[0] == 800 and status[0] == UNKNOWN
    # Crossing shapes with no shared node must not form a junction.
    w = network([(0,0),(1000,0),(500,-500),(500,500)], [(0,1,0),(2,3,0)], {1:[(600,0,2)]})
    status, _ = w.classify(sh.points([[350,0]]))
    assert status[0] == UNKNOWN
    print('500 m boundary, one-way access, barrier, offsets, stop selection and disconnected levels OK')


if __name__ == '__main__':
    run()
