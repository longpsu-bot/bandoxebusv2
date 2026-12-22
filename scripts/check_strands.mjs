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
assert.deepEqual(forward, [
  [-0.0004, 0.0004],
  [0.0002, 0.0004],
  [0.00175, 0.0004],
])
assert.deepEqual(reverse, forward.toReversed())
assert.deepEqual(t.centerlines('not-a-route'), [])
const lanes = sample(t, 16, 'p')
const ys = lanes.map((l) => l.y)
assert.equal(new Set(ys).size, 3)
assert(ys[0] < ys[1] && ys[1] < ys[2] && ys[0] === ys[3])
assert.deepEqual(sample(t, 16, 'p', -1), lanes)
assert.equal(new Set(sample(t, 16, 's').map((x) => x.y)).size, 1)
assert.equal(new Set(sample(t, 16, 'p1,3').map((x) => x.y)).size, 2)
assert.equal(sample(t, 16, 'p1')[0].y, ys[1])
assert.equal(sample(t, 16, 'p-').length, 0)
assert.equal(sample(t, 12, 'g')[0].style, 'trunk')
assert.equal(sample(t, 12, 'g1,2')[0].style, 'local')
const dense = graph(28)
assert.equal(sample(dense, 14, 'g')[0].style, 'trunk')
assert.equal(new Set(sample(dense, 14, 'p').map((x) => x.y)).size, 28)
assert.equal(new Set(sample(dense, 18, 'g').map((x) => x.y)).size, 1)
const picked = t.sectionAt([0, 0.0004], ['1'], 'g')
assert.deepEqual(picked.routes, [
  { id: '1', dirs: [0, 1] },
  { id: '2', dirs: [0] },
  { id: '3', dirs: [0] },
])
assert.deepEqual(picked.path, forward)
assert.deepEqual(
  t.sectionAt([0, 0.0004], ['3'], 'g1,3').routes.map((r) => r.id),
  ['1', '3'],
)
assert.equal(t.sectionAt([0, 0.0004], ['2'], 'g1,3'), null)
const crossings = new StrandTiles({
  nodes: [
    [-200, 0],
    [200, 0],
    [0, 200],
    [0, -200],
  ],
  groups: [[0, 1]],
  paths: [
    [0, [0, 1, 1]],
    [1, [1, -1, 0]],
    [2, [2, 0, 3]],
  ],
  routes: [
    ['A', '#111'],
    ['B', '#222'],
    ['C', '#333'],
  ],
})
assert.deepEqual(
  crossings.sectionAt([0.00003, 0], ['A', 'B', 'C'], 'g').routes.map((r) => r.id),
  ['A', 'B'],
)
assert.deepEqual(
  crossings.sectionAt([0, 0.00004], ['A', 'B', 'C'], 'g').routes.map((r) => r.id),
  ['C'],
)
console.log('Tile boundary, reverse direction, filters, grouping, dense and detailed views OK')
