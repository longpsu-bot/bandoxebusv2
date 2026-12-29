import type { Map as GL } from 'maplibre-gl'
import type { View } from './model'
import { ft, pt, fc } from './model'

// Use the stop sequence, not the route title or a snapped line endpoint.
// A loop can return to its first stop. Give that point a single label.
export function routeEnds(view: View) {
  const stops = new Map(view.stops.map(s => [s.id, s]))
  const ids = new Set(view.variants.flatMap(v => [v.stops[0], v.stops.at(-1)]))
  return fc([...ids].flatMap(id => {
    const stop = id == null ? undefined : stops.get(id)
    if (!stop) return []
    return [ft(pt(stop.xy), { key: stop.id, n: stop.name.replace(/^Điểm đầu cuối\s+/i, '') })]
  }))
}

const zoom = (...stops: number[]) => ['interpolate', ['linear'], ['zoom'], ...stops]
const paper = {
  ground: { 'background-color': '#f5f7f7' },
  zone: { 'fill-color': '#fffefc' },
  terrain: { 'fill-color': ['match', ['get', 'kind'], 'park', '#eaf3eb', '#d3eaf5'] },
  city: { 'line-color': '#61778a', 'line-width': zoom(7, 0.65, 11, 1.1, 16, 1.6), 'line-opacity': 0.84 },
  wardsBorder: { 'line-color': '#8596a3', 'line-width': 0.85, 'line-opacity': 0.7 },
  substreet: { 'line-color': '#e7ebed', 'line-width': zoom(12, 0.5, 15, 0.9, 18, 3.4),
    'line-opacity': zoom(12, 0, 14, 0.55, 16, 1) },
  streetEdge: { 'line-opacity': 0 },
  street: { 'line-color': '#e7ebed', 'line-width': zoom(8, 0.4, 13, 0.85, 17, 3.4),
    'line-opacity': zoom(8, 0.25, 13, 0.85, 16, 1) },
  principal: { 'line-color': '#dce3e6', 'line-width': zoom(9, 0.6, 13, 1.4, 17, 5) },
  wardNames: { 'text-color': '#536472', 'text-halo-color': '#fff', 'text-halo-width': 2.2 },
  roadNames: { 'text-color': '#637887' },
  networkCase: { 'line-width': zoom(7, 1.8, 11, 3.2, 14, 4, 17, 6) },
  activeLine: { 'line-width': zoom(8, 3.2, 13, 4.6, 17, 6.8) },
  activeHalo: { 'line-width': zoom(8, 6.5, 13, 8.5, 17, 11), 'line-opacity': 1 },
  station: { 'circle-stroke-color': '#263e56', 'circle-stroke-width': 2 },
  stationName: { 'text-color': '#1d3347', 'text-halo-color': '#fff' },
  railLine: { 'line-width': zoom(9, 3, 12, 4, 16, 5.5) },
  stopNames: { 'text-color': '#32485c', 'text-halo-color': '#fff' },
  scopeBg: { 'fill-opacity': 0.045 },
}
const labels = {
  wardNames: { 'text-size': zoom(8, 11, 12, 12, 16, 14), 'text-padding': zoom(8, 45, 11, 34, 15, 14) },
  roadNames: { 'symbol-spacing': 470, 'text-padding': 12 },
  stopNames: { 'text-size': 12, 'text-radial-offset': 1, 'text-padding': zoom(14, 25, 16, 17, 18, 7) },
  gateLabel: { 'text-variable-anchor': ['bottom', 'top', 'right', 'left'] },
  stationName: { 'text-size': 12.5, 'text-padding': 4, 'text-radial-offset': 0.9,
    'text-variable-anchor': ['top-left', 'top', 'bottom-right', 'bottom', 'right', 'left'] },
  hubIcon: { 'icon-size': zoom(9, 0.48, 12, 0.58, 15, 0.78) },
  arrows: { 'symbol-spacing': 165 },
  focusedCode: { 'symbol-spacing': 430 },
}

// Capture only the original properties we change. Replacing the full style
// would destroy live vector tiles, Terra Draw, hover state and click targets.
export function createCartography(map: GL) {
  const restore: (() => void)[] = []
  for (const [id, props] of Object.entries(paper)) {
    for (const key of Object.keys(props)) {
      const value = map.getPaintProperty(id, key)
      restore.push(() => map.setPaintProperty(id, key, value ?? null))
    }
  }
  for (const [id, props] of Object.entries(labels)) {
    for (const key of Object.keys(props)) {
      const value = map.getLayoutProperty(id, key)
      restore.push(() => map.setLayoutProperty(id, key, value ?? null))
    }
  }
  return (minimal: boolean) => {
    if (minimal) {
      for (const [id, props] of Object.entries(paper))
        for (const [key, value] of Object.entries(props)) map.setPaintProperty(id, key, value)
      for (const [id, props] of Object.entries(labels))
        for (const [key, value] of Object.entries(props)) map.setLayoutProperty(id, key, value)
    } else {
      for (const reset of restore) reset()
    }
    map.setLayerZoomRange('roadNames', minimal ? 14 : 13, 24)
    map.setLayerZoomRange('stationName', minimal ? 11.5 : 0, 24)
  }
}
