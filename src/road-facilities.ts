import type { Map as LibreMap } from 'maplibre-gl'
import inventory from './road-facilities.json'

export const facilityLayers = [
  { key: 'existing', label: 'Hiện hữu', ...inventory.totals.existing },
  { key: 'projects', label: 'Thi công / Quy hoạch', ...inventory.totals.projects },
  { key: 'qd568', label: 'Theo QĐ 568', ...inventory.totals.qd568 },
  { key: 'cs9', label: 'Theo CS9', ...inventory.totals.cs9 },
] as const
export type FacilityKey = (typeof facilityLayers)[number]['key']
export type FacilitySelection = { enabled: boolean; ids: string[] }
export type FacilityVisibility = Record<FacilityKey, FacilitySelection>
export const facilityIds = facilityLayers.map(({ key }) => 'review-facility-' + key)
const colors = {
  qd568: ['#DB2535', '#A30E22', '#810E1F'],
  cs9: ['#F97909', '#C34A00', '#963300'],
}
// Recolor the body and windows, retaining the yellow project marker and ring.
function symbol(svg: string, key: FacilityKey) {
  if (key === 'qd568' || key === 'cs9') {
    const [body, edge, window] = colors[key]
    svg = svg.replace(/#(?:1565D8|40B533|767D85)/gi, body)
      .replace(/#(?:0D4FAB|268529|54595E)/gi, edge)
      .replace(/#(?:0C469F|1351A7|227523|3D4146)/gi, window)
  }
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}
const prefix = (key: FacilityKey) => key === 'existing' ? '' : key + '-'
const symbols = Object.fromEntries(facilityLayers.flatMap(({ key }) =>
  [...new Set(inventory.points.filter(p => p[key]).map(p => p.icon))].map(id =>
    [prefix(key) + id, symbol(inventory.icons[id as keyof typeof inventory.icons], key)])))
export const facilityKeyIcon = symbols['ben-xe-buyt-tt']
const points = new Map(inventory.points.map(p => [p.id, p]))
export type Facility = (typeof inventory.points)[number]
export const facilityById = (id: string) => points.get(id)
const grade = (p: Facility) => p.grade ? ' · Loại ' + p.grade : ''
export const facilityIcon = (p: Facility, key: FacilityKey) => symbols[prefix(key) + p.icon]
export const sitesFor = (key: FacilityKey) => inventory.points.filter(p => p[key])
export const projectSources = ['Trung tâm', 'QĐ 568', 'CS9', 'Nguồn khác'].map(name => {
  const sites = sitesFor('projects').filter(p => p.projectSource === name)
  return { name, color: sites[0]?.projectColor, count: sites.length }
}).filter(s => s.count)
export function defaultFacilities(existing = true): FacilityVisibility {
  const layer = (key: FacilityKey) => ({ enabled: existing && (key === 'existing' || key === 'projects'), ids: sitesFor(key).map(p => p.id) })
  return { existing: layer('existing'), projects: layer('projects'), qd568: layer('qd568'), cs9: layer('cs9') }
}

// Recompute priority *after* applying the user's choices in each source.
// A point hidden in one layer can still be selected in another.
export function visibleSites(layers?: FacilityVisibility) {
  const seen = new Set<string>()
  return facilityLayers.map(({ key }) => {
    const layer = layers?.[key]
    if (!layer?.enabled) return []
    const ids = layer.ids.filter(id => !seen.has(id))
    for (const id of ids) seen.add(id)
    return ids
  })
}

export async function addFacilityIcons(map: LibreMap) {
  await Promise.all(Object.entries(symbols).map(async ([id, url]) => {
    const image = new Image()
    image.src = url
    await image.decode()
    map.addImage('facility-' + id, image, { pixelRatio: 3 })
  }))
}

export function installFacilities(map: LibreMap) {
  map.addSource('roadFacilities', {
    type: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: inventory.points.map(p => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: p.xy },
        properties: {
          key: p.id, existing: p.existing, projects: p.projects, qd568: p.qd568, cs9: p.cs9,
          icon: p.icon, name: p.id === 'D004' ? 'Miền Tây' : p.label + grade(p),
          priority: p.ring || p.icon === 'thi-cong' ? 0 : p.grade ? 1 : p.icon === 'du-kien' ? 2 :
            p.icon === 'tam' ? 6 : p.icon.startsWith('parking') ? 5 : p.existing ? 3 : 4,
          scale: p.ring ? 1.45 : p.icon === 'thi-cong' ? 1.36 : p.projects ? 1.1 : p.icon === 'tam' ? 0.8 : 1,
          ink: p.ring ? '#70289c' : p.icon === 'tam' ? '#475461' :
            p.manager === 'Trung tâm' ? '#18553c' : p.projectSource === 'QĐ 568' ? colors.qd568[2] :
            p.projectSource === 'CS9' ? colors.cs9[2] : p.projects ? '#475461' : '#15488c',
        },
      })),
    },
  })
  // Higher-priority sites go on top so their labels win at small scales.
  for (const {key} of [...facilityLayers].reverse()) {
    const id = 'review-facility-' + key
    map.addLayer({
      id, source: 'roadFacilities', type: 'symbol',
      layout: {
        visibility: 'none',
        'symbol-sort-key': ['get', 'priority'],
        'icon-image': ['concat', 'facility-' + prefix(key), ['get', 'icon']],
        'icon-size': ['interpolate', ['linear'], ['zoom'],
          7, ['*', 0.42, ['get', 'scale']], 10, ['*', 0.62, ['get', 'scale']],
          13, ['*', 0.83, ['get', 'scale']], 16, ['get', 'scale']],
        'icon-padding': 1.5,
        'text-font': ['Arial Bold'],
        'text-optional': true,
        'text-size': ['interpolate', ['linear'], ['zoom'], 10, 11, 15, 13],
        'text-radial-offset': ['case', ['==', ['get', 'priority'], 0], 1.85, 1.3],
        'text-variable-anchor': ['top', 'bottom', 'right', 'left'],
        'text-max-width': 13,
        'text-padding': 4,
      },
      paint: { 'text-halo-color': '#fff', 'text-halo-width': 1.8,
        'text-color': key === 'qd568' || key === 'cs9' ? colors[key][2] : ['get', 'ink'] },
    })
  }
}

export function showFacilities(map: LibreMap, selection: FacilityVisibility | undefined, names: boolean) {
  visibleSites(selection).forEach((ids, i) => {
    const id = facilityIds[i]
    if (ids.length) {
      map.setFilter(id, ['in', ['get', 'key'], ['literal', ids]])
      map.setLayoutProperty(id, 'text-field', names ? [
        'step', ['zoom'], '', 10, ['case', ['<=', ['get', 'priority'], 1], ['get', 'name'], ''],
        11, ['get', 'name'],
      ] : '')
    }
    map.setLayoutProperty(id, 'visibility', ids.length ? 'visible' : 'none')
  })
}

export function facilityDetails(p: Facility, source: FacilityKey = 'existing') {
  const root = document.createElement('div')
  const title = document.createElement('strong')
  const icon = new Image(28, 28)
  icon.src = facilityIcon(p, source)
  icon.alt = ''
  title.append(icon, p.id === 'D004' ? 'Miền Tây' : p.name)
  root.append(title)
  const detail = document.createElement('div')
  detail.textContent = p.category + grade(p) + ' · ' + p.status
  root.append(detail)
  const facts = document.createElement('dl')
  function row(label: string, value: string) {
    const term = document.createElement('dt')
    const description = document.createElement('dd')
    term.textContent = label
    description.textContent = value
    facts.append(term, description)
  }
  row('Lớp', facilityLayers.find(l => l.key === source)!.label)
  if (p.projectSource) row('Nguồn màu', p.id === 'D010' ? 'QĐ 7308 · QH 100 năm' : p.projectSource)
  row('Quản lý', p.manager)
  if (p.area) row(p.id === 'D083' ? 'Bãi hiện hữu' : 'Diện tích', p.area)
  if (p.parking) row('Mặt bãi', p.parking.toLocaleString('vi-VN') + ' m²')
  if (p.position && p.position !== 'Địa điểm') row('Vị trí', p.position)
  if (p.ring) row('Trục đường', 'Vành đai 2')
  if (p.code568) row('QĐ 568', p.code568)
  if (p.codeCS9) row('CS9', p.codeCS9)
  if (p.routes) row('Tuyến buýt', p.routes)
  root.append(facts)
  return root
}
