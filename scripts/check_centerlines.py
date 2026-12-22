"""Geometry checks for the centerline fit, independent of the city snapshot."""
from unittest.mock import patch
import numpy as np
from centerlines import project, headings, path_samples, SCALE


def main():
    # Two perpendicular streets and a parallel residential street.
    start = np.array([[-140., 0.], [0., -140.], [-140., 60.]])
    vectors = np.array([[280., 0.], [0., 280.], [280., 0.]])
    roads = (start, vectors, np.linalg.norm(vectors, axis=1), np.array([2, 2, 5]))
    with patch('centerlines.streets', return_value=roads):
        # The perpendicular street is closer at the crossing but points
        # in the wrong direction. All three samples must lie on y = 0.
        track = np.array([[-98., 5.], [1., 9.], [103., 7.]])
        fitted = project(None, headings(track))
        np.testing.assert_allclose(fitted[:, 0], track[:, 0])
        np.testing.assert_allclose(fitted[:, 1], 0.)
        reverse = project(None, headings(track[::-1]))
        np.testing.assert_allclose(fitted, reverse[::-1])
        corner = np.array([[-80., 6.], [6., 6.], [6., 80.]])
        np.testing.assert_allclose(project(None, headings(corner)), [[-80., 0.], [0., 0.], [0., 80.]])
        # Do not move an unmatched route onto a nearby parallel street.
        for y in (24., 49.):
            path = np.array([[-99., y], [-66., y], [50., y]])
            np.testing.assert_allclose(project(None, headings(path)), path)
        # Drop a kerbside detour without eliminating the next right-angle turn.
        trace = np.array([[0., 0.], [35., 0.], [35., 11.], [35., 0.], [70., 0.], [70., 45.]])
        points = path_samples(trace / SCALE)
        assert np.allclose(points[:-1, 1], 0.) and np.allclose(points[-1], [70., 45.])
    print('Street alignment checks OK')


if __name__ == '__main__':
    main()
