import type { Polygon } from 'geojson'
import { booleanPointInPolygon as inside } from '@turf/boolean-point-in-polygon'
import { intersection, union } from 'polyclip-ts'
import { loadContext, type PopulationGrid, type Land, type Poi, type Indicators } from './context'
import { bounds, type XY } from './model'

let grid: Promise<Uint16Array> | undefined
async function downloadGrid() {
  const r = await fetch('/data/context/population.bin', { signal: AbortSignal.timeout(15000) })
  if (!r.ok) throw Error('population')
  const b = await r.arrayBuffer()
  const magic = new Uint8Array(b, 0, 2)
  if (magic[0] !== 31 || magic[1] !== 139) return new Uint16Array(b)
  const stream = new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint16Array(await new Response(stream).arrayBuffer())
}

// Integrate x dy for each pixel clipped by the polygon. For full pixels left of
// an edge, a running sum avoids clipping the polygon once for every pixel.
export function estimate(ring: XY[], meta: PopulationGrid, pixels: Uint16Array) {
  const { west, north, step, w, h, units } = meta
  if (pixels.length !== w * h) throw Error('grid')
  const points = ring.map(([x, y]) => [(x - west) / step, (north - y) / step])
  let twice = 0,
    weight = 0,
    sum = 0
  const rows = new Map<number, number[][]>()
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1],
      [u, v] = points[i]
    twice += (x - points[0][0]) * (v - points[0][1]) - (u - points[0][0]) * (y - points[0][1])
    if (y === v) continue
    const lo = Math.min(y, v),
      hi = Math.max(y, v)
    for (let row = Math.max(0, Math.floor(lo)); row < Math.min(h, hi); row++) {
      const a = Math.max(row, lo),
        b = Math.min(row + 1, hi)
      const x0 = x + ((a - y) * (u - x)) / (v - y),
        x1 = x + ((b - y) * (u - x)) / (v - y)
      if (!rows.has(row)) rows.set(row, [])
      rows.get(row)!.push([Math.min(x0, x1), Math.max(x0, x1), (b - a) * Math.sign(v - y)])
    }
  }
  const partial = new Float64Array(w),
    delta = new Float64Array(w + 1)
  const integral = (x: number) => (x <= 0 ? 0 : x >= 1 ? x - 0.5 : (x * x) / 2)
  for (const [row, edges] of rows) {
    partial.fill(0)
    delta.fill(0)
    let left = w,
      right = 0
    for (const [a, b, dy] of edges) {
      const start = Math.max(0, Math.min(w, Math.floor(a))),
        end = Math.max(0, Math.min(w, Math.ceil(b)))
      left = Math.min(left, start)
      right = Math.max(right, end)
      delta[start] -= dy
      for (let c = start; c < end; c++) {
        const fraction = b - a < 1e-9 ? a - c : (integral(b - c) - integral(a - c)) / (b - a)
        partial[c] += dy * fraction
      }
    }
    let full = 0
    for (let c = left; c < right; c++) {
      full += delta[c]
      const share = Math.min(1, Math.abs(full + partial[c]))
      const value = pixels[row * w + c]
      if (share < 1e-10 || value >= 65534) continue
      weight += share
      sum += value * share
    }
  }
  return {
    population: weight ? Math.round(sum / units) : null,
    coverage: Math.min(1, (weight * 2) / Math.abs(twice)),
  }
}

async function residents(g: Polygon) {
  grid ??= downloadGrid().catch((e) => {
    grid = undefined
    throw e
  })
  const [meta, pixels] = await Promise.all([loadContext<PopulationGrid>('population'), grid])
  return estimate(g.coordinates[0] as XY[], meta, pixels)
}

async function count(key: 'school' | 'apartment', g: Polygon) {
  const points = await loadContext<Poi[]>(key)
  return points.reduce((n, [, , , x, y]) => n + Number(inside([x, y], g)), 0)
}
async function housing(g: Polygon, project: (p: XY) => XY) {
  const land = await loadContext<Land>('residential')
  const [[l, b], [r, t]] = bounds(g)
  const parts: XY[][][][] = []
  for (const f of land.features) {
    const [[x, y], [u, v]] = bounds(f.geometry)
    if (x > r || y > t || u < l || v < b) continue
    const piece = intersection(g.coordinates as XY[][], f.geometry.coordinates as XY[][] | XY[][][])
    if (piece.length) parts.push(piece)
  }
  if (!parts.length) return 0
  // Dissolve before measuring so overlapping residential polygons count once.
  let area = 0
  for (const poly of union(parts[0], ...parts.slice(1))) {
    poly.forEach((ring, index) => {
      const pts = ring.map(project)
      let twice = 0
      for (let i = 1; i < pts.length; i++) twice += pts[i - 1][0] * pts[i][1] - pts[i][0] * pts[i - 1][1]
      area += ((index ? -1 : 1) * Math.abs(twice)) / 20000
    })
  }
  return Math.round(area * 1000) / 1000
}
export async function indicators(g: Polygon, project: (p: XY) => XY): Promise<Indicators> {
  const [p, school, apartment, residentialHa] = await Promise.all([
    residents(g).catch(() => ({ population: null, coverage: null })),
    count('school', g).catch(() => null),
    count('apartment', g).catch(() => null),
    housing(g, project).catch(() => null),
  ])
  return { ...p, school, apartment, residentialHa }
}
