// Run with Node 22.16 or newer. Test the encoded map features, including
// the same bus traversing one corridor in the opposite direction.
import { StrandTiles } from '../src/strand-tiles.ts'
import { VectorTile } from '@mapbox/vector-tile'
import Pbf from 'pbf'
import assert from 'node:assert/strict'
function graph(n) {
  const nodes = [
    [-400, 400],
    [200, 400],
    [1750, 400],
  ]
  const ids = Array.from({ length: n }, (_, i) => i)
  return new StrandTiles({
    nodes,
    routes: ids.map((i) => [String(i + 1), '#006b65']),
    groups: [ids],
    paths: [...ids.map((i) => [i, [0, 1, 1, 1, 2]]), [0, [2, -1, 1, -1, 0]]],
  })
}
function sample(t, z, mode, x = 0) {
  const half = 2 ** (z - 1)
  const data = t.tile(z, half + x, half - 1, mode)
  const layer = new VectorTile(new Pbf(data)).layers.bus
  if (!layer) return []
  return Array.from({ length: layer.length }, (_, i) => {
    const f = layer.feature(i),
      pts = f.loadGeometry()[0]
    assert(pts.every((p) => p.y === pts[0].y))
    return { ...f.properties, y: pts[0].y }
  })
}
const t = graph(3)
const [forward, reverse] = t.centerlines('1')
assert.deepEqual(forward, [[-0.0004, 0.0004], [0.0002, 0.0004], [0.00175, 0.0004]])
assert.deepEqual(reverse, forward.toReversed())
assert.deepEqual(t.centerlines('not-a-route'), [])
const lanes = sample(t, 16, 'a')
const ys = lanes.map((l) => l.y)
assert.equal(new Set(ys).size, 3)
assert(ys[0] < ys[1] && ys[1] < ys[2] && ys[0] === ys[3])
assert.deepEqual(sample(t, 16, 'a', -1), lanes)
assert.equal(new Set(sample(t, 16, 's').map((x) => x.y)).size, 1)
assert.equal(new Set(sample(t, 16, 'a1,3').map((x) => x.y)).size, 2)
assert.equal(sample(t, 16, 'a1')[0].y, ys[1])
assert.equal(sample(t, 16, 'a-').length, 0)
assert.equal(sample(t, 12, 'a')[0].style, 'trunk')
assert.equal(sample(t, 12, 'a1,2')[0].style, 'local')
const dense = graph(28)
assert.equal(sample(dense, 14, 'a')[0].style, 'bundle')
assert.equal(new Set(sample(dense, 14, 'p').map((x) => x.y)).size, 28)
assert.equal(new Set(sample(dense, 18, 'a').map((x) => x.y)).size, 28)
console.log('Tile boundary, reverse direction, filters, grouping, dense and detailed views OK')
