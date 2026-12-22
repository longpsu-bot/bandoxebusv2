import type { Polygon } from 'geojson'
import { booleanPointInPolygon as inside } from '@turf/boolean-point-in-polygon'
import { intersection, union } from 'polyclip-ts'
import {
  loadContext,
  type PopulationGrid,
  type Land,
  type Poi,
  type Indicators,
  type WalkingCounts,
} from './context'
import { bounds, type XY } from './model'

let grid: Promise<Uint16Array> | undefined
let walking: Promise<Uint16Array> | undefined
async function downloadGrid(key = 'population') {
  const r = await fetch('/data/context/' + key + '.bin', { signal: AbortSignal.timeout(15000) })
  if (!r.ok) throw Error(key)
  const b = await r.arrayBuffer()
  const magic = new Uint8Array(b, 0, 2)
  if (magic[0] !== 31 || magic[1] !== 139) return new Uint16Array(b)
  const stream = new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint16Array(await new Response(stream).arrayBuffer())
}

// The area limits origins only. The whole-network walk was computed first.
// Codes 2 and above refer to a stop by its index in the full network.
export class WalkTally {
  private totals = [0, 0, 0, 0]
  constructor(
    private codes: Uint16Array,
    private inArea: boolean[],
  ) {}
  add(index: number, weight: number) {
    const stop = this.codes[index]
    const bucket =
      stop === 0 || stop >= this.inArea.length + 2 ? 0 : stop === 1 ? 1 : this.inArea[stop - 2] ? 2 : 3
    this.totals[bucket] += weight
  }
  result(units = 1): WalkingCounts {
    // Largest remainders keep rounded categories consistent with the total.
    const raw = this.totals.map((n) => n / units),
      counts = raw.map(Math.floor)
    const spare = Math.round(raw.reduce((a, b) => a + b, 0)) - counts.reduce((a, b) => a + b, 0)
    const order = raw.map((n, i) => ({ i, f: n - counts[i] })).sort((a, b) => b.f - a.f)
    for (const v of order.slice(0, spare)) counts[v.i]++
    return { unknown: counts[0], over: counts[1], within: counts[2] + counts[3], external: counts[3] }
  }
}

// Integrate x dy for each pixel clipped by the polygon. For full pixels left of
// an edge, a running sum avoids clipping the polygon once for every pixel.
export function estimate(ring: XY[], meta: PopulationGrid, pixels: Uint16Array, tally?: WalkTally) {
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
      tally?.add(row * w + c, value * share)
    }
  }
  return {
    population: weight ? Math.round(sum / units) : null,
    coverage: Math.min(1, (weight * 2) / Math.abs(twice)),
  }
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
export async function indicators(g: Polygon, project: (p: XY) => XY, inArea: boolean[]): Promise<Indicators> {
  grid ??= downloadGrid().catch((e) => {
    grid = undefined
    throw e
  })
  walking ??= downloadGrid('walking').catch((e) => {
    walking = undefined
    throw e
  })
  const [meta, pixels, schools, homes, residentialHa, pack] = await Promise.all([
    loadContext<PopulationGrid>('population').catch(() => null),
    grid.catch(() => null),
    loadContext<Poi[]>('school').catch(() => null),
    loadContext<Poi[]>('apartment').catch(() => null),
    housing(g, project).catch(() => null),
    walking.catch(() => null),
  ])
  const [version, size, nHomes, nSchools, nStops] =
    pack && pack.length >= 10 ? new Uint32Array(pack.buffer, 0, 5) : []
  const valid =
    pack && version === 1 && nStops === inArea.length && pack.length === 10 + size + nHomes + nSchools
  function tally(offset: number, length: number) {
    return valid ? new WalkTally(pack!.subarray(10 + offset, 10 + offset + length), inArea) : undefined
  }
  function count(rows: Poi[] | null, offset: number, length: number) {
    if (!rows) return { n: null, walk: null }
    const t = rows.length === length ? tally(offset, length) : undefined
    let n = 0
    rows.forEach(([, , , x, y], i) => {
      if (inside([x, y], g)) {
        n++
        t?.add(i, 1)
      }
    })
    return { n, walk: t?.result() ?? null }
  }
  const apt = count(homes, size, nHomes),
    school = count(schools, size + nHomes, nSchools)
  const residents = meta && size === meta.w * meta.h ? tally(0, size) : undefined
  const p =
    meta && pixels && pixels.length === meta.w * meta.h
      ? estimate(g.coordinates[0] as XY[], meta, pixels, residents)
      : { population: null, coverage: null }
  return {
    ...p,
    school: school.n,
    apartment: apt.n,
    residentialHa,
    walk: {
      population: p.population != null && meta && residents ? residents.result(meta.units) : null,
      apartment: apt.walk,
      school: school.walk,
    },
  }
}
