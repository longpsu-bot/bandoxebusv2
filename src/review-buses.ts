import type { Feature, FeatureCollection, LineString, Geometry } from 'geojson'
import type { ExpressionSpecification as Expr } from 'maplibre-gl'
import type { Route } from './model'

// Labels and inspection keep the original sequence, including repeated vertices.
type Band = { coords?: number[][]; key: string; count: number; runs: [number, number][] }
export type BusBands = Record<string, Band[]>
export type AxisStroke = Feature<LineString, { rank: number; codes: string; count: number }>
type Trace = { key: string; dir: number; rank: number }

// Density is available on click. Zoom alone controls the stroke.
export const serviceColor = '#086b6b'
export const splitZoom = 15

export function serviceWidth(extra = 0): Expr {
  return ['interpolate', ['linear'], ['zoom'], 8, 1.6 + extra, 11, 3.2 + extra,
    splitZoom, 5.3 + extra, 16.6, 7 + extra]
}

export function reviewBusPaths(routes: Route[], bands?: BusBands): FeatureCollection<LineString, Trace> {
  const features: FeatureCollection<LineString, Trace>['features'] = []
  for (const { code, variants } of routes) {
    if (code === 'MRT1' || code === 'SWB1') continue
    variants.forEach(({ coords: original, key }, dir) => {
      const band = bands?.[code]?.[dir]
      const coords = band?.key === String(key) && band.coords?.length === band.count ? band.coords : original
      if (coords.length < 2) return
      const valid = band?.key === String(key) && band.count === coords.length && band.runs.length
      const runs = valid ? band.runs : [[0, 3]]
      runs.forEach(([start, rank], i) => {
        const end = runs[i + 1]?.[0] ?? coords.length - 1
        const coordinates = coords.slice(start, end + 1)
        features.push({
          type: 'Feature',
          properties: { key: code, dir, rank },
          geometry: { type: 'LineString', coordinates },
        })
      })
    })
  }
  return { type: 'FeatureCollection', features }
}

// A crossing or a shared endpoint is not an interval of common service.
// On an exact tie prefer more distinct codes, then the top rendered one.
type Pickable = { geometry: Geometry; properties: Record<string, unknown> }
export function closestCodes(hits: Pickable[], point: { lng: number; lat: number }): string[] {
  const cos = Math.cos((point.lat * Math.PI) / 180)
  let codes: string[] = []
  let best = Infinity
  for (const hit of hits) {
    const value = hit.properties.codes
    if (typeof value !== 'string' || !value) continue
    const g = hit.geometry
    const lines =
      g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []
    let d = Infinity
    for (const line of lines)
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1],
          b = line[i]
        const x = (point.lng - a[0]) * cos,
          y = point.lat - a[1]
        const dx = (b[0] - a[0]) * cos,
          dy = b[1] - a[1]
        const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)))
        d = Math.min(d, Math.hypot(x - dx * t, y - dy * t))
      }
    if (!Number.isFinite(d) || d > best + 1e-7) continue
        const next = [...new Set(value.split('|'))]
        if (d < best - 1e-7 || next.length > codes.length) codes = next
        best = Math.min(best, d)
  }
  return codes
}
