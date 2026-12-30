import type { Map as LibreMap, ExpressionSpecification as Expr } from 'maplibre-gl'
import { fc, ft, line, pt, type Store, type Selection, type XY } from './model'
import data from './waterbus-data.json'

export const operatorUrl = 'https://saigonwaterbus.com/gioi-thieu'
export const service = 'SWB1'
export const waterways = [
  { code: service, name: 'Bạch Đằng – Linh Đông', color: '#7151b2', number: 1,
    via: 'Bạch Đằng · Thủ Thiêm · Ba Son · Bình An · Thảo Điền · Thanh Đa · Hiệp Bình Chánh · Linh Đông' },
  ...data.routes,
]
export const waterCodes = waterways.map(w => w.code)
export const transportOverview = (s: Selection) => (s.mode === 'network' || s.mode === 'roads') &&
  !s.route && !s.scope && !s.filter && !s.pointKind
export const waterLayers = ['water-piers', 'water-names', 'water-codes', 'water-service', 'water-reference']
const outbound = (store: Store) => store.r.get(service)!.variants.find(v => v.out)!
export function waterPath(store: Store, code: string) {
  return code === service ? outbound(store).coords : data.routes.find(r => r.code === code)!.coords
}

// Preserve the eBMS route and stop tables. Supplemental piers and the
// three Appendix VII alignments belong only to the overview map.
export function waterFeatures(store: Store, enabled: string[], stopLayer: boolean) {
  const active = enabled.includes(service)
  const paths = []
  const marks = []
  if (active) {
    const trip = outbound(store)
    const color = waterways[0].color
    paths.push(ft(line(trip.coords), { code: service, color, lane: 0 }))
    if (!stopLayer) {
      for (const id of trip.stops) {
        const stop = store.s.get(id)!
        const end = id === trip.stops[0] || id === trip.stops.at(-1)
        marks.push(ft(pt(stop.xy), { code: service, color, end, name: stop.name.replace(/^Ga tàu thuỷ /, '') }))
      }
    }
    for (const p of data.extra) marks.push(ft(pt(p.xy as XY), {
      code: service, color, name: p.name, end: false, extra: true,
    }))
  }
  const refs = data.routes.filter(r => enabled.includes(r.code))
  const paired = enabled.includes('DT01') && enabled.includes('DT02')
  for (const { code, color, coords, split, number } of refs) {
    const lane = number === 5 ? (active ? 2 : 0) : paired ? (number === 3 ? 1 : -1) : 0
    if (lane) paths.push(ft(line(coords.slice(0, split + 1)), { code, color, lane }))
    paths.push(ft(line(lane ? coords.slice(split) : coords), { code, color, lane: 0 }))
  }
  for (const p of data.marks) {
    const routes = refs.filter(r => p.routes.includes(r.number))
    if (!routes.length || (active && p.role === 'Điểm đầu')) continue
    const name = p.routes[0] === 5 ? 'Công viên Bạch Đằng · Thủ Dầu Một' : p.name
    marks.push(ft(pt(p.xy as XY), {
      code: routes.map(r => r.code).join(','), color: routes[0].color,
      name, role: p.role, end: p.role !== 'Điểm qua',
    }))
  }
  return fc([...paths, ...marks])
}

export function installWaterbus(map: LibreMap) {
  const source = 'waterbus'
  map.addSource(source, { type: 'geojson', data: fc([]), tolerance: 0.1, maxzoom: 17 })
  const points: Expr = ['==', ['geometry-type'], 'Point']
  const lines: Expr = ['==', ['geometry-type'], 'LineString']
  const color: Expr = ['get', 'color']
  const layout = { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' } as const
  // Positive and negative offsets are in screen pixels, only on shared
  // reaches and only while both routes are visible.
  const offset = (width: number): Expr => ['*', width, ['get', 'lane']]
  const shift: Expr = ['interpolate', ['linear'], ['zoom'], 8, offset(1.4), 11, offset(1.85),
    14, offset(2.6), 17, offset(3.1)]
  map.addLayer({ id: 'water-case', type: 'line', source, filter: lines, layout, paint: {
    'line-offset': shift, 'line-color': '#fff', 'line-opacity': 0.86,
    'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3.6, 12, 5.2, 17, 7],
  } })
  for (const live of [false, true]) {
    map.addLayer({
      id: live ? 'water-service' : 'water-reference', type: 'line', source, layout,
      filter: ['all', lines, [live ? '==' : '!=', ['get', 'code'], service]],
      paint: {
        'line-offset': shift, 'line-color': color,
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, live ? 2.3 : 1.9,
          12, live ? 3.4 : 2.7, 17, live ? 5 : 4],
        ...(!live ? { 'line-dasharray': [2.4, 1.9] } : {}),
      },
    })
  }
  map.addLayer({ id: 'water-piers', type: 'circle', source, minzoom: 9, filter: points,
    layout: { visibility: 'none' },
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, ['case', ['get', 'end'], 3, 0],
        12, ['case', ['get', 'end'], 4, 2.6], 16, 5],
      'circle-stroke-width': ['step', ['zoom'], ['case', ['get', 'end'], 1.5, 0], 11, 1.8],
      'circle-stroke-color': color, 'circle-color': '#fff',
    },
  })
  const text = { 'text-color': color, 'text-halo-color': '#fff', 'text-halo-width': 2 }
  map.addLayer({ id: 'water-codes', type: 'symbol', source, minzoom: 9.7, filter: lines,
    layout: {
      visibility: 'none', 'symbol-placement': 'line', 'symbol-spacing': 320,
      'text-field': ['get', 'code'], 'text-font': ['Arial Bold'], 'text-size': 11,
      'text-rotation-alignment': 'viewport', 'text-padding': 14,
      'icon-image': 'plate', 'icon-text-fit': 'both', 'icon-text-fit-padding': [3, 5, 3, 5],
      'icon-rotation-alignment': 'viewport',
    }, paint: text,
  })
  map.addLayer({ id: 'water-names', type: 'symbol', source, minzoom: 10,
    filter: ['all', points, ['any', ['get', 'end'], ['>=', ['zoom'], 12.3]]],
    layout: {
      visibility: 'none', 'text-field': ['get', 'name'], 'text-font': ['Arial Bold'],
      'text-size': 11.5, 'text-max-width': 11, 'text-padding': 4, 'text-radial-offset': 0.85,
      'text-variable-anchor': ['right', 'left', 'top', 'bottom'],
    }, paint: text,
  })
}

export function waterDetails(codes: string[], title: string, open: () => void) {
  const box = document.createElement('div')
  box.className = 'waterDetails'
  if (title) box.append(Object.assign(document.createElement('strong'), { textContent: title }))
  for (const r of waterways.filter(w => codes.includes(w.code))) {
    const live = r.code === service
    const heading = document.createElement('strong')
    heading.textContent = live ? 'SWB1 · Đang khai thác' : 'Tuyến ' + r.number + ' · ' + r.code + ' · Tham khảo'
    heading.style.color = r.color
    box.append(heading, Object.assign(document.createElement('b'), { textContent: r.name }),
      Object.assign(document.createElement('p'), { textContent: r.via }))
    if (live) {
      const link = Object.assign(document.createElement('a'), {
        href: operatorUrl, target: '_blank', rel: 'noopener', textContent: '8 bến theo Saigon Waterbus',
      })
      const button = Object.assign(document.createElement('button'), { textContent: 'Xem SWB1 · 5 bến theo eBMS', onclick: open })
      box.append(link, button)
    }
  }
  return box
}
