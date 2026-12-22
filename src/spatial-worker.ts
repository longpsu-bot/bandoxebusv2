import { indicators } from './context-analysis'
import { booleanPointInPolygon as inside } from '@turf/boolean-point-in-polygon'
import { intersect } from '@turf/intersect'
import { kinks } from '@turf/kinks'
import proj4 from 'proj4'
import type { Polygon, MultiPolygon } from 'geojson'
import type { XY } from './model'
type PointRow = [number, XY]
type LineRow = [string, XY[]]
type WardRow = [string, MultiPolygon | Polygon]
type Box = [number, number, number, number]
type Edge = [XY, XY, Box]
const utm = proj4('EPSG:4326', '+proj=utm +zone=48 +datum=WGS84 +units=m +no_defs')
const project = (p: XY) => utm.forward(p)
const distance = (p: XY, q: XY) => Math.hypot(p[0] - q[0], p[1] - q[1])
const box = (p: XY, q: XY): Box => [
  Math.min(p[0], q[0]),
  Math.min(p[1], q[1]),
  Math.max(p[0], q[0]),
  Math.max(p[1], q[1]),
]
const overlaps = (a: Box, b: Box) => a[0] <= b[2] && a[1] <= b[3] && a[2] >= b[0] && a[3] >= b[1]
function bbox(pts: number[][]): Box {
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity]
  for (const p of pts) {
    b[0] = Math.min(b[0], p[0])
    b[1] = Math.min(b[1], p[1])
    b[2] = Math.max(b[2], p[0])
    b[3] = Math.max(b[3], p[1])
  }
  return b
}
let data: { stops: PointRow[]; tickets: PointRow[]; lines: LineRow[]; wards: WardRow[] }
let lineBounds: Box[], wardBounds: Box[]
function analyze(g: Polygon) {
  if (g.type !== 'Polygon' || g.coordinates.length !== 1) throw Error()
  const ring = g.coordinates[0] as XY[],
    n = ring.length
  if (n < 4 || n > 5000 || distance(ring[0], ring[n - 1]) > 0 || kinks(g).features.length > 0) throw Error()
  const extent = bbox(ring)
  g.bbox = extent
  const projected = ring.map(project),
    origin = projected[0]
  let twice = 0
  const edges: Edge[] = []
  for (let i = 1; i < n; i++) {
    const [x, y] = projected[i - 1],
      [u, v] = projected[i]
    twice += (x - origin[0]) * (v - origin[1]) - (u - origin[0]) * (y - origin[1])
    edges.push([ring[i - 1], ring[i], box(ring[i - 1], ring[i])])
  }
  if (!Number.isFinite(twice) || Math.abs(twice) < 0.02) throw Error()
  const pointIds = (items: PointRow[]) => items.filter(([, p]) => inside(p, g)).map(([id]) => id)
  const wardIds = data.wards
    .filter(
      ([, w], i) =>
        overlaps(wardBounds[i], extent) &&
        !!intersect({
          type: 'FeatureCollection',
          features: [
            { type: 'Feature', properties: {}, geometry: w },
            { type: 'Feature', properties: {}, geometry: g },
          ],
        }),
    )
    .map(([id]) => id)
  // Split each path segment at all boundary crossings. Midpoint tests handle concave polygons,
  // a segment lying on an edge, and routes which enter the selection more than once.
  const km: Record<string, number> = {}
  data.lines.forEach(([code, line], i) => {
    if (!overlaps(lineBounds[i], extent)) return
    let metres = 0
    for (let j = 1; j < line.length; j++) {
      const p = line[j - 1],
        q = line[j],
        b = box(p, q)
      if (!overlaps(b, extent)) continue
      const x = q[0] - p[0],
        y = q[1] - p[1]
      if (!x && !y) continue
      const xy = (t: number): XY => [p[0] + t * x, p[1] + t * y]
      const cuts = [0, 1]
      for (const [a, z, bb] of edges) {
        if (!overlaps(b, bb)) continue
        const dx = z[0] - a[0],
          dy = z[1] - a[1],
          ux = a[0] - p[0],
          uy = a[1] - p[1]
        const determinant = x * dy - y * dx
        if (!determinant) {
          if (ux * y - uy * x === 0) {
            for (const v of [a, z]) {
              const t = x ? (v[0] - p[0]) / x : (v[1] - p[1]) / y
              if (t > 0 && t < 1) cuts.push(t)
            }
          }
          continue
        }
        const t = (ux * dy - uy * dx) / determinant,
          u = (ux * y - uy * x) / determinant
        if (t > 0 && t < 1 && u >= -1e-10 && u <= 1 + 1e-10) cuts.push(t)
      }
      cuts.sort((a, b) => a - b)
      for (let k = 1; k < cuts.length; k++) {
        const lo = cuts[k - 1],
          hi = cuts[k]
        if (hi - lo > 1e-10 && inside(xy((lo + hi) / 2), g))
          metres += distance(project(xy(lo)), project(xy(hi)))
      }
    }
    if (metres > 0) km[code] = (km[code] || 0) + metres / 1000
  })
  for (const code in km) km[code] = Math.round(km[code] * 1000) / 1000
  return {
    area: Math.abs(twice) / 2e6,
    wardIds,
    km,
    stopIds: pointIds(data.stops),
    ticketIds: pointIds(data.tickets),
  }
}
self.onmessage = async (e: MessageEvent) => {
  if (e.data.data) {
    data = e.data.data
    lineBounds = data.lines.map(([, pts]) => bbox(pts))
    wardBounds = data.wards.map(([, g]) =>
      bbox(g.type === 'MultiPolygon' ? g.coordinates.flat(2) : g.coordinates.flat()),
    )
    return
  }
  const { id, geometry } = e.data
  try {
    const result = analyze(geometry)
    const local = new Set(result.stopIds)
    const context = await indicators(
      geometry,
      project,
      data.stops.map(([key]) => local.has(key)),
    )
    self.postMessage({ id, result: { ...result, indicators: context } })
  } catch {
    self.postMessage({ id, error: true })
  }
}
