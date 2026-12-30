import type { Map as LibreMap, ExpressionSpecification as Expr } from 'maplibre-gl'
import { fc, ft, pt, type XY } from './model'
import plans from './metro-years.json'

export const years = [2030, 2035] as const
export type Year = typeof years[number]
export type PlanState = {
  year?: Year
  selected: Record<Year, string[]>
  stations: Record<Year, boolean>
}
export const railColors: Record<string, string> = {
  L1: '#2557b7', L2: '#c83248', L3: '#b85d04', L4: '#7d45af',
  L5: '#28813d', L6: '#b23081', L7: '#406879', L8: '#8f6b00',
  BD1: '#6045c0', BD2: '#077c99', 'Cần Giờ': '#975238', 'Vũng Tàu': '#3c5894',
}
const order = Object.keys(railColors)
export const planLines = (year: Year) => [...plans[year].lines]
  .sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code))
export const planStations = (year: Year, codes: string[]) =>
  plans[year].stations.filter(p => p.codes.some(code => codes.includes(code)))
export const lineCodes = (year: Year) => planLines(year).map(l => l.code)
export const defaultPlan = (): PlanState => ({
  selected: { 2030: lineCodes(2030), 2035: lineCodes(2035) },
  stations: { 2030: true, 2035: true },
})

export const planLayers = ['plan-stations', 'plan-names', 'plan-codes', 'plan-lines']
export function planFeatures(state: PlanState) {
  const year = state.year
  if (!year) return fc([])
  const selected = state.selected[year]
  const lines = planLines(year).filter(l => selected.includes(l.code))
  const features = lines.map(({ code, name, paths }) =>
    ft({ type: 'MultiLineString', coordinates: paths }, {
      year, code, name, color: railColors[code], count: planStations(year, [code]).length,
    }))
  if (state.stations[year]) {
    for (const p of planStations(year, selected)) {
      const colors = p.codes.filter(code => selected.includes(code))
      features.push(ft(pt(p.xy as XY), {
        year, code: p.codes.join(' · '), name: p.name, shared: p.codes.length > 1,
        color: colors.length > 1 ? '#1f364a' : railColors[colors[0]],
      }))
    }
  }
  return fc(features)
}

export function installMetroPlan(map: LibreMap) {
  const source = 'metro-plan'
  map.addSource(source, { type: 'geojson', data: fc([]), maxzoom: 17, tolerance: 0.12 })
  const lines: Expr = ['==', ['geometry-type'], 'LineString']
  const points: Expr = ['==', ['geometry-type'], 'Point']
  const color: Expr = ['get', 'color']
  const text = { 'text-color': color, 'text-halo-color': '#fff', 'text-halo-width': 1.8 }
  for (const casing of [true, false]) {
    const border = casing ? 2.3 : 0
    map.addLayer({
      id: casing ? 'plan-case' : 'plan-lines', type: 'line', source, filter: lines,
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': casing ? '#fff' : color,
        'line-opacity': casing ? 0.87 : 1,
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.9 + border, 11, 3.2 + border,
          14, 4.4 + border, 18, 6.1 + border],
      },
    })
  }
  map.addLayer({
    id: 'plan-stations', type: 'symbol', source, filter: points,
    layout: {
      visibility: 'none', 'icon-image': 'place-metro', 'icon-padding': 2,
      'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.44, 11, 0.5, 14, 0.68, 17, 0.79],
      'symbol-sort-key': ['case', ['get', 'shared'], 0, 1],
    },
  })
  map.addLayer({
    id: 'plan-codes', type: 'symbol', source, filter: lines, minzoom: 9,
    layout: {
      visibility: 'none', 'symbol-placement': 'line', 'symbol-spacing': 340,
      'text-field': ['get', 'code'], 'text-font': ['Arial Bold'], 'text-size': 11.5,
      'text-rotation-alignment': 'viewport', 'text-padding': 10,
      'icon-image': 'plate', 'icon-text-fit': 'both', 'icon-text-fit-padding': [3, 5, 3, 5],
      'icon-rotation-alignment': 'viewport',
    }, paint: text,
  })
  map.addLayer({
    id: 'plan-names', type: 'symbol', source, filter: points, minzoom: 12,
    layout: {
      visibility: 'none', 'text-variable-anchor': ['top-right', 'bottom-left', 'right', 'left'],
      'text-field': ['get', 'name'], 'text-font': ['Arial Bold'], 'text-size': 11.5,
      'text-max-width': 13, 'text-radial-offset': 1.65, 'text-padding': 3,
      'symbol-sort-key': ['case', ['get', 'shared'], 0, 1],
    }, paint: text,
  })
  // MapLibre places the last symbol layer first. Reserve space for M
  // before trying long landmark labels and line numbers.
  map.moveLayer('plan-stations')
}

export type PlanHit = { year: Year; code: string; name: string; count?: number }
export function planDetails(hit: PlanHit) {
  const content = document.createElement('div')
  content.className = 'planDetails'
  const title = document.createElement('strong')
  title.textContent = hit.name
  const info = document.createElement('p')
  info.textContent = 'Kịch bản ' + hit.year + ' · ' + hit.code + (hit.count ? ' · ' + hit.count + ' vị trí ga' : '')
  content.append(title, info)
  if (hit.name.startsWith('Ga gần')) content.append('Tên tham chiếu theo địa điểm lân cận.')
  return content
}
