// Run with node --experimental-strip-types scripts/check_bus_paths.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { closestCodes, reviewBusPaths, splitZoom, serviceWidth } from '../src/review-buses.ts'

const read = (name) =>
  JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url), 'utf8'))
const { routes } = read('network')
const { busBands, strokes } = read('corridor-review')
assert.ok(busBands, 'Rebuild corridor-review.json with busBands before testing')

// Build an expected rank per directed edge, independently of how the map splits its lines.
function edgeRanks(variant, band, id) {
  const count = variant.coords.length
  assert.equal(band?.key, String(variant.key), id)
  assert.equal(band.count, count, id)
  assert.equal(band.runs[0]?.[0], 0, id)
  const ranks = new Uint8Array(count - 1)
  let previous = -1
  for (const [start, rank] of band.runs) {
    assert.ok(Number.isInteger(start) && start > previous && start < ranks.length, id)
    assert.ok([0, 1, 2, 3].includes(rank), id)
    ranks.fill(rank, start)
    previous = start
  }
  return ranks
}

function verify(source, bands) {
  const expected = new Map()
  for (const { code, variants } of source) {
    if (code === 'MRT1' || code === 'SWB1') continue
    if (bands) assert.equal(bands[code]?.length, variants.length, code)
    variants.forEach((variant, dir) => {
      const band = bands?.[code]?.[dir]
      if (band?.coords) variant = { ...variant, coords: band.coords }
      if (variant.coords.length < 2) return
      const id = `${code}/${dir}`
      assert.ok(!expected.has(id), id)
      const ranks = bands ? edgeRanks(variant, bands[code][dir], id) : null
      expected.set(id, { coords: variant.coords, ranks, next: 0 })
    })
  }
  const result = reviewBusPaths(structuredClone(source), structuredClone(bands))
  assert.equal(result.type, 'FeatureCollection')
  let edges = 0
  for (const { type, geometry, properties } of result.features) {
    const { key, dir, rank } = properties
    const id = `${key}/${dir}`
    assert.equal(type, 'Feature', id)
    assert.equal(geometry.type, 'LineString', id)
    assert.equal(typeof key, 'string', id)
    assert.ok(Number.isInteger(dir), id)
    const path = expected.get(id)
    assert.ok(path, `Unexpected route or direction ${id}`)
    const points = geometry.coordinates
    assert.ok(points.length >= 2, id)
    const end = path.next + points.length - 1
    // Recheck the shared endpoint on both sides of each split. Keep repeated vertices.
    assert.deepEqual(points, path.coords.slice(path.next, end + 1), `${id} at vertex ${path.next}`)
    if (!path.ranks) assert.equal(points.length, path.coords.length, id)
    for (let i = path.next; i < end; i++) assert.equal(rank, path.ranks?.[i] ?? 3, `${id} edge ${i}`)
    path.next = end
    edges += points.length - 1
  }
  for (const [id, path] of expected) assert.equal(path.next, path.coords.length - 1, id)
  return { variants: expected.size, edges }
}

const full = verify(routes, busBands)
assert.ok(full.edges > 0)
assert.equal(verify(routes, undefined).variants, full.variants)

// The number on the map counts distinct route codes on ONE interval,
// never the union of neighbouring approaches or parallel carriageways.
assert.ok(strokes.length)
for (const stroke of strokes) {
  const { codes, count, rank } = stroke.properties
  assert.ok([0, 1, 2].includes(rank))
  assert.equal(count, new Set(codes.split('|')).size)
  assert.equal(count, codes.split('|').length)
  for (const code of codes.split('|')) assert.ok(Object.hasOwn(busBands, code))
}
const stroke = (codes, coordinates) => ({
  properties: { codes },
  geometry: { type: 'LineString', coordinates },
})
const west = stroke('09|14', [[0, 0], [1, 0]])
const east = stroke('09|16', [[1, 0], [2, 0]])
const parallel = stroke('32', [[0, 0.0001], [2, 0.0001]])
const hits = [parallel, west, east]
assert.deepEqual(closestCodes(hits, { lng: 0.5, lat: 0.00001 }), ['09', '14'])
assert.deepEqual(closestCodes(hits, { lng: 1, lat: 0 }), ['09', '14'])
const cross = stroke('08|19|32', [[1, -1], [1, 1]])
assert.deepEqual(closestCodes([...hits, cross], { lng: 1, lat: 0 }), ['08', '19', '32'])
assert.deepEqual(closestCodes([west, west, east], { lng: 0.9, lat: 0 }), ['09', '14'])
assert.deepEqual(closestCodes(hits.toReversed(), { lng: 1, lat: 0.00009 }), ['32'])
assert.deepEqual(closestCodes([], { lng: 1, lat: 0 }), [])
assert.equal(splitZoom, 15)
assert.ok(!JSON.stringify(serviceWidth()).includes('count'))
const { overview, displayJoins } = read('corridor-review')
assert.ok(overview.length && displayJoins.length)
for (const code of ['72-4', '60-15']) {
  const link = displayJoins.find(f => f.properties.reviewed && f.properties.codes === code)
  assert.ok(link?.properties.roundabout, 'Missing reviewed roundabout link for ' + code)
}
assert.ok(displayJoins.some(f => f.properties.reviewed && !f.properties.codes))
for (const f of [...overview, ...displayJoins]) {
  assert.ok(f.geometry.coordinates.length >= 2)
  assert.equal(f.geometry.type, 'LineString')
  if (f.properties.far) assert.equal(f.properties.codes, undefined)
  if (f.properties.codes) assert.equal(new Set(f.properties.codes.split('|')).size, f.properties.count)
}

// A stale key or vertex count must preserve the entire trace and use rank 3.
const coords = [
  [106.7, 10.8],
  [106.71, 10.8],
  [106.71, 10.8],
  [106.72, 10.8],
]
const fixture = [{ code: '08', variants: [{ key: '8/1', coords }] }]
const good = {
  key: '8/1',
  count: coords.length,
  runs: [
    [0, 1],
    [2, 0],
  ],
}
verify(fixture, { '08': [good] })
for (const stale of [{ ...good, key: '8/2' }, { ...good, count: coords.length + 1 }]) {
  const { features } = reviewBusPaths(structuredClone(fixture), { '08': [stale] })
  assert.equal(features.length, 1)
  assert.equal(features[0].properties.key, '08')
  assert.equal(features[0].properties.dir, 0)
  assert.equal(features[0].properties.rank, 3)
  assert.deepEqual(features[0].geometry.coordinates, coords)
}
console.log(`Verified ${full.variants} bus variants, ${full.edges} ordered edges and fallback paths`)
