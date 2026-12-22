// Run from the web app directory after building the local data snapshot.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { build } from 'esbuild'
const code = await build({
  entryPoints: ['src/context-analysis.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
})
const { estimate, WalkTally, indicators } = await import(
  'data:text/javascript;base64,' + Buffer.from(code.outputFiles[0].contents).toString('base64')
)
const data = (file) => readFileSync('public/data/context/' + file)
const read = (key) => JSON.parse(data(key + '.json'))
const grid = { west: 0, north: 0, w: 2, h: 2, step: 1, units: 1 }
const check = (r, expected, coverage, values = [40, 120, 200, 280]) => {
  const ring = r.map(([x, y]) => [x, -y])
  for (const p of [ring, ring.slice().reverse()]) {
    const out = estimate(p, grid, new Uint16Array(values))
    assert.equal(out.population, expected)
    assert.ok(Math.abs(out.coverage - coverage) < 1e-8)
  }
}
const square = [
  [0, 0],
  [2, 0],
  [2, 2],
  [0, 2],
  [0, 0],
]
check(square, 640, 1)
check(square, 40, 0.5, [40, 0, 65534, 65535])
check(square, null, 0, [65535, 65535, 65534, 65534])
check(square, 0, 1, [0, 0, 0, 0])
check(
  [
    [0, 0],
    [2, 0],
    [0, 2],
    [0, 0],
  ],
  200,
  1,
)
check(
  [
    [0, 0],
    [2, 0],
    [2, 1],
    [1, 1],
    [1, 2],
    [0, 2],
    [0, 0],
  ],
  360,
  1,
)
check(
  [
    [0.1, 0.2],
    [0.6, 0.2],
    [0.6, 0.7],
    [0.1, 0.7],
    [0.1, 0.2],
  ],
  10,
  1,
)
check(
  [
    [-1, 0],
    [1, 0],
    [1, 1],
    [-1, 1],
    [-1, 0],
  ],
  40,
  0.5,
)
const meta = read('population')
const pixels = new Uint16Array(new Uint8Array(gunzipSync(data('population.bin'))).buffer)
const whole = estimate(
  [
    [105, 12],
    [108, 12],
    [108, 8],
    [105, 8],
    [105, 12],
  ],
  meta,
  pixels,
)
assert.ok(Math.abs(whole.population - 13312851) < 100)
assert.equal(read('school').length, 6624)
assert.equal(read('apartment').length, 1901)
assert.equal(read('residential').features.length, 904)
const db = JSON.parse(readFileSync('public/data/network.json'))
const roads = read('street-index'),
  groups = Array.from({ length: 32 }, (_, i) => read('streets-' + i))
const routes = new Set(db.routes.map((r) => r.code)),
  stops = new Set(db.stops.map((s) => s.id)),
  wards = new Set(db.wards.map((w) => w.id))
assert.equal(
  roads.length,
  groups.reduce((a, v) => a + v.length, 0),
)
let hd = 0
for (const [i, [name, ward, , n, count]] of roads.entries()) {
  const [g, km, s, t] = groups[i % 32][Math.floor(i / 32)]
  assert.ok(g.coordinates.length && wards.has(ward))
  assert.equal(Object.keys(km).length, n)
  assert.equal(s.length, count)
  assert.ok(Object.keys(km).every((r) => !['MRT1', 'SWB1'].includes(r) && routes.has(r)))
  assert.ok(s.every((id) => stops.has(id)) && t.every((id) => db.tickets[id]))
  if (name === 'Hoàng Diệu' && ward === '27259') hd = n
}
assert.equal(hd, 17)
console.log(
  'Population weights, missing cells, total',
  whole.population,
  'and all',
  roads.length,
  'street lookups OK',
)
const walkFile = new Uint8Array(gunzipSync(data('walking.bin')))
const header = new Uint32Array(walkFile.buffer, 0, 5)
assert.deepEqual([...header], [1, pixels.length, 1901, 6624, db.stops.length])
const codes = new Uint16Array(walkFile.buffer, 20)
assert.equal(codes.length, pixels.length + 1901 + 6624)
for (const key of new Set(codes)) {
  if (key <= 1) continue
  const stop = db.stops[key - 2]
  assert.equal(stop.status, 'Đang khai thác')
  assert.ok(stop.routes.some((c) => c !== 'MRT1' && c !== 'SWB1'))
}
const tally = new WalkTally(new Uint16Array([0, 1, 2, 3]), [false, true])
estimate(
  square.map(([x, y]) => [x, -y]),
  grid,
  new Uint16Array([10, 20, 30, 40]),
  tally,
)
assert.deepEqual(tally.result(), { unknown: 10, over: 20, within: 70, external: 30 })
// Count a real building in a box without any stop and re-evaluate with its nearest stop inside.
globalThis.fetch = async (url) => new Response(data(url.split('/').pop()))
const apt = read('apartment')
const i = apt.findIndex(
  (p, i) =>
    codes[pixels.length + i] >= 2 &&
    db.stops.every((s) => Math.abs(s.xy[0] - p[3]) > 0.00012 || Math.abs(s.xy[1] - p[4]) > 0.00012),
)
assert.ok(i >= 0)
const [, , , x, y] = apt[i],
  w = 0.0001
const g = {
  type: 'Polygon',
  coordinates: [
    [
      [x - w, y - w],
      [x + w, y - w],
      [x + w, y + w],
      [x - w, y + w],
      [x - w, y - w],
    ],
  ],
}
const out = await indicators(
  g,
  (p) => p,
  db.stops.map(() => false),
)
const included = await indicators(
  g,
  (p) => p,
  db.stops.map(() => true),
)
assert.ok(out.walk.apartment.external > 0)
assert.equal(included.walk.apartment.external, 0)
for (const k of ['school', 'apartment', 'population']) {
  const { over, unknown, within } = out.walk[k]
  assert.equal(unknown + over + within, out[k])
  assert.equal(included.walk[k].over, over)
  assert.equal(included.walk[k].within, within)
}
console.log(
  'Outside-stop case OK',
  apt[i][1],
  db.stops[codes[pixels.length + i] - 2].name,
  out.walk.apartment,
)
