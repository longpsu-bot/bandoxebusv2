import type { ExpressionSpecification as Expr, GeoJSONSource, Map as LibreMap } from 'maplibre-gl'
import type { Feature, FeatureCollection, LineString, MultiLineString, Point } from 'geojson'
import type { RingData } from './ring-roads'
import { facilityIds, installFacilities } from './road-facilities'
import { highwayStrokes, roadInk } from './road-palette'
import { serviceColor, serviceWidth, splitZoom, type AxisStroke, type BusBands } from './review-buses'

export const roadViews = {
  'Hai vành đai': [
    [106.482, 10.634],
    [106.9, 11.008],
  ],
  'Vành đai 2': [
    [106.55, 10.675],
    [106.833, 10.9],
  ],
  'Toàn vùng': [
    [106.08, 10.32],
    [107.56, 11.55],
  ],
  'Côn Đảo': [
    [106.6, 8.675],
    [106.665, 8.74],
  ],
  'Trung tâm TP.HCM': [
    [106.54, 10.65],
    [106.87, 10.95],
  ],
  'TP.HCM – Đồng Nai': [
    [106.6, 10.68],
    [107.08, 10.99],
  ],
  'Hướng Bình Dương': [
    [106.51, 10.915],
    [107.0, 11.405],
  ],
  'Hướng Bà Rịa – Vũng Tàu': [
    [106.99, 10.3],
    [107.56, 10.76],
  ],
} satisfies Record<string, [[number, number], [number, number]]>

// OSM place points outside the municipal boundary provide regional bearings.
const neighbours: [string, number, number][] = [
  ['Tây Ninh', 106.0967, 11.31366],
  ['Tân An', 106.40857, 10.53729],
  ['Trảng Bàng', 106.35849, 11.0302],
  ['Biên Hòa', 106.80472, 10.93641],
  ['Long Thành', 106.95232, 10.78052],
  ['Long Khánh', 107.24244, 10.92867],
  ['Chơn Thành', 106.61555, 11.41639],
  ['Bến Lức', 106.48476, 10.64163],
  ['Cần Giuộc', 106.6711, 10.60805],
  ['Đức Hòa', 106.45677, 10.82261],
]

const textHalo = { 'text-halo-color': roadInk.land, 'text-halo-width': 1.85 }
type RoadProperties = {
  n: string
  rank: number
  ref: string
  layer: number
  bridge: boolean
  tunnel: boolean
  link: boolean
  state: 'gap' | 'base'
  axisId?: string
  axis?: string
  via?: string[]
  key?: string
  m?: number
  ward?: string
}
export type ReviewLine = Feature<LineString, RoadProperties>
export type ReviewData = FeatureCollection<LineString, RoadProperties> & {
  axisPaths: number[][]
  throughRoads?: Feature<LineString>[]
  axisLinks: Record<string, { name: string; axes: string[] }>
  rings?: RingData
  ringJoins: RingData['features']
  busBands: BusBands
  strokes: AxisStroke[]
  overview: Feature<LineString>[]
  displayJoins: Feature<LineString>[]
  localPaths: MultiLineString['coordinates']
  rivers: Feature<LineString, { n: string }>[]
  snapshot: string
  minGap: number
}

export async function loadRoadReview(signal: AbortSignal): Promise<ReviewData> {
  async function read<T>(file: string): Promise<T> {
    const response = await fetch('/data/' + file, { signal })
    if (!response.ok) throw new Error('Road data unavailable')
    return response.json()
  }
  const [data, rings] = await Promise.all([
    read<ReviewData>('corridor-review.json?v=14'),
    read<RingData>('rings.json?v=4'),
  ])
  // Offline screening features are appended after all indexed road pieces.
  data.features = data.features.filter(f => f.properties.state !== 'gap')
  rings.features.push(...data.ringJoins)
  return { ...data, rings }
}

const source = 'reviewRoads'
const lineAt = (wide: number, main: number, secondary: number): Expr => [
  'match',
  ['get', 'rank'],
  [0, 1],
  wide,
  2,
  main,
  3,
  secondary,
  secondary * 0.7,
]
const width: Expr = [
  'interpolate',
  ['linear'],
  ['zoom'],
  8.77, lineAt(2.53, 1.46, 0.95),
  10.48, lineAt(3.31, 1.91, 1.3),
  12.82, lineAt(4.6, 2.65, 1.6),
  14,
  lineAt(5.8, 3.5, 1.9),
  17,
  lineAt(12, 9, 4.4),
]
const casing: Expr = [
  'interpolate',
  ['linear'],
  ['zoom'],
  8,
  lineAt(3.4, 1.55, 0.3),
  11,
  lineAt(5.4, 2.85, 0.95),
  14,
  lineAt(8.2, 5.2, 2.1),
  17,
  lineAt(16, 13, 8),
]
const scale: Expr = [
  'all',
  ['<=', ['get', 'rank'], ['step', ['zoom'], 1, 8, 2, 10, 3, 11, 4]],
  ['any', ['!', ['get', 'link']], ['>=', ['zoom'], 13]],
]
const groups: [string, Expr][] = [
  ['below', ['any', ['get', 'tunnel'], ['<', ['get', 'layer'], 0]]],
  ['ground', ['all', ['!', ['get', 'tunnel']], ['!', ['get', 'bridge']], ['==', ['get', 'layer'], 0]]],
  [
    'bridge',
    [
      'all',
      ['!', ['get', 'tunnel']],
      ['>=', ['get', 'layer'], 0],
      ['<', ['get', 'layer'], 2],
      ['any', ['get', 'bridge'], ['>', ['get', 'layer'], 0]],
    ],
  ],
  ['upper', ['all', ['!', ['get', 'tunnel']], ['>=', ['get', 'layer'], 2]]],
]
const on = (map: LibreMap, id: string, visible: boolean) => {
  const value = visible ? 'visible' : 'none'
  if (map.getLayoutProperty(id, 'visibility') !== value) map.setLayoutProperty(id, 'visibility', value)
}

// Keep every expressway (including its ramps and decks) in the reference
// stack. A bridge's OSM layer only controls ordering within its own group.
function installHighway(map: LibreMap, id: string, from: string, filter: Expr, deck = false) {
  for (const { suffix, paint } of highwayStrokes) {
    map.addLayer({
      id: id + suffix,
      source: from,
      type: 'line',
      filter,
      layout: { visibility: 'none', 'line-cap': deck ? 'butt' : 'round', 'line-join': 'round' },
      paint,
    }, deck ? 'ring-case' : 'road-metro')
  }
}

// Reference roads are deliberately excluded from the eBMS gap and bus layers.
const provinceLayers = [
  'dn-roads', 'dn-highway-case', 'dn-highway', 'dn-highway-deck-case', 'dn-highway-deck',
  'dn-labels', 'dn-refs', 'dn-name', 'dn-crossings',
]
export function installDongNai(map: LibreMap) {
  map.addSource('dongNai', { type: 'geojson', data: '/data/dong-nai.json?v=3', tolerance: 0.25 })
  map.addLayer(
    {
      id: 'dn-roads',
      type: 'line',
      source: 'dongNai',
      filter: [
        'all',
        ['has', 'rank'],
        ['>', ['get', 'rank'], 0],
        ['<=', ['get', 'rank'], ['step', ['zoom'], 1, 10, 2]],
      ],
      layout: {
        visibility: 'none',
        'line-cap': 'round',
        'line-join': 'round',
        'line-sort-key': ['-', ['*', ['get', 'layer'], 10], ['get', 'rank']],
      },
      paint: {
        'line-color': roadInk.regional,
        'line-width': width,
        'line-opacity': 0.72,
      },
    },
    'ring-case',
  )
  installHighway(map, 'dn-highway', 'dongNai', ['==', ['get', 'rank'], 0])
  // Redraw flyovers above the lower carriageways without capping the joins.
  installHighway(map, 'dn-highway-deck', 'dongNai', [
    'all', ['has', 'interchange'], ['==', ['get', 'bridge'], true],
  ], true)
  map.addLayer(
    {
      id: 'dn-labels',
      type: 'symbol',
      source: 'dongNai',
      minzoom: 12,
      // At lower zooms the direction label can sit over the opposite ramp.
      filter: [
        'all',
        ['has', 'rank'],
        ['!=', ['get', 'n'], ''],
        ['!', ['has', 'hideLabel']],
        ['any', ['!', ['has', 'link']], ['>=', ['zoom'], 16]],
      ],
      layout: {
        visibility: 'none',
        'symbol-placement': 'line',
        'symbol-spacing': 500,
        'text-field': ['get', 'n'],
        'text-font': ['Arial'],
        'text-size': 12,
        'text-offset': [0, -1.05],
        'text-padding': 12,
      },
      paint: { ...textHalo, 'text-color': roadInk.muted },
    },
    'review-road-label',
  )
  map.addLayer(
    {
      id: 'dn-refs',
      type: 'symbol',
      source: 'dongNai',
      minzoom: 8.4,
      maxzoom: 13,
      filter: [
        'all',
        [
          'in',
          ['get', 'ref'],
          ['literal', ['QL.1', 'QL.1K', 'QL.20', 'QL.51', 'QL.56', 'CT.29', 'CT.40', 'CT.01']],
        ],
        ['>=', ['get', 'length'], ['step', ['zoom'], 5200, 10, 2300, 11, 1200]],
      ],
      layout: {
        visibility: 'none',
        'symbol-placement': 'line',
        'symbol-spacing': 430,
        'text-field': ['get', 'badge'],
        'text-font': ['Arial Bold'],
        'text-size': 10,
        'text-rotation-alignment': 'viewport',
        'text-padding': 26,
        'symbol-sort-key': ['get', 'rank'],
        'icon-image': 'plate',
        'icon-text-fit': 'both',
        'icon-text-fit-padding': [3, 5, 3, 5],
        'icon-rotation-alignment': 'viewport',
        'icon-padding': 26,
      },
      paint: { 'text-color': '#1b3645', 'icon-opacity': 0.85 },
    },
    'review-road-label',
  )
  map.addLayer(
    {
      id: 'dn-crossings',
      type: 'symbol',
      source: 'dongNai',
      minzoom: 10.8,
      maxzoom: 12,
      filter: ['has', 'landmark'],
      layout: {
        visibility: 'none',
        'text-field': ['get', 'n'],
        'text-font': ['Arial'],
        'text-size': 11.5,
        'text-variable-anchor': ['bottom', 'top', 'left', 'right'],
        'text-radial-offset': 0.95,
        'text-padding': 6,
      },
      paint: { ...textHalo, 'text-color': roadInk.muted },
    },
    facilityIds[facilityIds.length - 1],
  )
  map.addSource('dnLabel', {
    type: 'geojson',
    data: { type: 'Feature', geometry: { type: 'Point', coordinates: [107.157, 11.027] }, properties: {} },
  })
  map.addLayer(
    {
      id: 'dn-name',
      type: 'symbol',
      source: 'dnLabel',
      maxzoom: 10,
      layout: {
        visibility: 'none',
        'text-field': 'ĐỒNG NAI',
        'text-font': ['Arial Bold'],
        'text-size': 13,
        'text-letter-spacing': 0.22,
        'text-variable-anchor': ['center', 'top', 'bottom'],
        'text-radial-offset': 1.1,
      },
      paint: { ...textHalo, 'text-color': roadInk.muted },
    },
    'review-major',
  )
}

type Place = { n: string; major: boolean; min: number; external?: boolean }
export function installRoadReview(map: LibreMap, places: Feature<Point, Place>[]) {
  const empty: FeatureCollection = { type: 'FeatureCollection', features: [] }
  map.addSource(source, { type: 'geojson', data: empty, maxzoom: 16, tolerance: 0.28 })
  map.addSource('reviewRivers', { type: 'geojson', data: empty })
  map.addSource('reviewNotes', { type: 'geojson', data: empty })
  for (const [n, x, y] of neighbours)
    places.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [x, y] },
      properties: { n, major: false, external: true, min: 8 },
    })
  map.addSource('reviewPlaces', { type: 'geojson', data: { ...empty, features: places } })
  map.addLayer(
    {
      id: 'review-channels',
      source: 'reviewRivers',
      type: 'line',
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: {
        'line-color': roadInk.water,
        'line-width': ['interpolate', ['linear'], ['zoom'], 7, 1.4, 10, 2.8, 12, 3.2],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 10.5, 1, 12, 0],
      },
    },
    'city',
  )
  const sort: Expr = ['-', ['*', ['get', 'layer'], 10], ['get', 'rank']]
  const lineLayout = {
    'line-cap': 'round',
    'line-join': 'round',
    'line-sort-key': sort,
    visibility: 'none',
  } as const
  const base: Expr = ['all', scale, ['==', ['get', 'state'], 'base']]
  const main: Expr = ['all', base, ['in', ['get', 'rank'], ['literal', [1, 2]]], ['!', ['get', 'link']]]
  const roadColor: Expr = ['match', ['get', 'rank'], 1, roadInk.regional, roadInk.urban]
  const through: Expr = ['all', scale, ['==', ['get', 'state'], 'through']]
  const separate: Expr = ['all', main, ['!', ['has', 'stitched']]]
  map.addLayer(
    {
      id: 'review-secondary',
      source,
      type: 'line',
      layout: lineLayout,
      filter: ['all', base, ['any', ['>', ['get', 'rank'], 2], ['get', 'link']]],
      paint: {
        'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.35, 14, 1.3, 17, 5],
        'line-color': roadInk.urban,
        'line-opacity': 0.43,
      },
    },
    'road-metro',
  )
  installHighway(map, 'review-highway', source, ['all', base, ['==', ['get', 'rank'], 0]])
  // Local traces are context only and stay out of hit testing.
  map.addSource('reviewBuses', { type: 'geojson', data: empty, maxzoom: 18, tolerance: 0.12 })
  map.addLayer({
    id: 'review-bus-local',
    type: 'line',
    source: 'reviewBuses',
    filter: ['==', ['get', 'rank'], 3],
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-width': ['interpolate', ['linear'], ['zoom'], 8.77, 1, 10.48, 1.12, 12.82, 1.24, 17, 2.8],
      'line-color': roadInk.localBus,
      'line-opacity': 0.53,
    },
  })
  // At overview scales keep all casings below the network. A bridge deck
  // narrower than a few pixels would otherwise cut the road at both ends.
  map.addLayer({
    id: 'review-outline',
    source,
    type: 'line',
    maxzoom: 13,
    filter: ['any', through, separate],
    layout: lineLayout,
    paint: { 'line-width': casing, 'line-color': roadInk.land, 'line-opacity': 0.93 },
  })
  // Continuous centre strokes across portals. At street zoom redraw the
  // original decks and casings in elevation order above this foundation.
  map.addLayer({
    id: 'review-through',
    source,
    type: 'line',
    filter: through,
    layout: lineLayout,
    paint: { 'line-width': width, 'line-color': roadColor },
  })
  for (const [group, grade] of groups) {
    const filter: Expr = ['all', main, grade, ['any', ['>=', ['zoom'], 13], ['!', ['has', 'stitched']]]]
    const id = `review-${group}`
    map.addLayer({
      id: `${id}-case`,
      minzoom: 13,
      source,
      type: 'line',
      filter,
      layout: { ...lineLayout, 'line-cap': 'butt' },
      paint: { 'line-color': '#fff', 'line-width': casing },
    })
    map.addLayer({
      id: `${id}-road`,
      source,
      type: 'line',
      filter,
      layout: lineLayout,
      paint: {
        'line-width': width,
        'line-color': roadColor,
      },
    })
  }
  // Keep exact strokes available for hit testing even when the overview is visible.
  const below: Expr = ['boolean', ['get', 'below'], false]
  const detail: Expr = ['all', ['has', 'rank'], ['<=', ['get', 'rank'], 2]]
  // Keep the exact same main-axis strokes when the bus overlay is off.
  // This layer deliberately stays outside the bus hit-test list.
  map.addLayer({
    id: 'review-axis-muted',
    type: 'line',
    source: 'reviewBuses',
    filter: ['any',
      ['all', ['<', ['zoom'], splitZoom], ['has', 'far']],
      ['all', ['>=', ['zoom'], splitZoom], detail],
    ],
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-width': serviceWidth(), 'line-color': roadInk.urban },
  })
  const paint = {
    'line-width': serviceWidth(),
    'line-color': serviceColor,
    'line-opacity': ['step', ['zoom'], 0, splitZoom, 1] as Expr,
  }
  map.addLayer({
    id: 'review-bus-below',
    source: 'reviewBuses',
    type: 'line',
    filter: ['all', detail, below],
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint,
  }, 'review-ground-case')
  map.addLayer({
    id: 'review-bus',
    source: 'reviewBuses',
    type: 'line',
    filter: ['all', detail, ['!', below]],
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint,
  })
  map.addLayer({
    id: 'review-overview',
    source: 'reviewBuses',
    type: 'line',
    maxzoom: splitZoom,
    filter: ['has', 'far'],
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-width': serviceWidth(), 'line-color': serviceColor },
  })
  map.addSource('reviewItinerary', { type: 'geojson', data: empty, maxzoom: 18, tolerance: 0.12 })
  map.addLayer({
    id: 'review-chosen',
    source: 'reviewItinerary',
    type: 'line',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-width': ['interpolate', ['linear'], ['zoom'], 8, 4, 12, 5, 16, 8],
      'line-color': roadInk.selection,
    },
  })

}

const roadLabelFilter: Expr = [
  'all',
  scale,
  ['==', ['get', 'state'], 'base'],
  ['!=', ['get', 'n'], ''],
  ['!', ['get', 'link']],
  [
    'any',
    ['>=', ['zoom'], 12],
    [
      'in',
      ['get', 'n'],
      [
        'literal',
        [
          'Võ Văn Kiệt',
          'Mai Chí Thọ',
          'Phạm Văn Đồng',
          'Võ Nguyên Giáp',
          'Xa lộ Hà Nội',
          'Lê Quang Đạo',
          'Phan Văn Khải',
          'Đại lộ Bình Dương',
          'Nguyễn Hữu Thọ',
          'Nguyễn Văn Linh',
          'Huỳnh Tấn Phát',
          'Lê Khả Phiêu',
          'Trần Văn Giàu',
          'Rừng Sác',
          'Lê Văn Việt',
        ],
      ],
    ],
  ],
  ['any', ['<=', ['get', 'rank'], 2], ['>=', ['zoom'], 14]],
]

export function installReviewLabels(map: LibreMap) {
  map.addLayer({
    id: 'review-river-label',
    source: 'reviewRivers',
    type: 'symbol',
    minzoom: 10.8,
    layout: {
      visibility: 'none',
      'symbol-placement': 'line',
      'symbol-spacing': 340,
      'text-font': ['Arial'],
      'text-field': ['get', 'n'],
      'text-size': 11.5,
      'text-letter-spacing': 0.09,
      'text-padding': 6,
      'text-max-angle': 40,
    },
    paint: { ...textHalo, 'text-color': roadInk.muted },
  })
  map.addLayer({
    id: 'review-road-label',
    source,
    type: 'symbol',
    minzoom: 10,
    filter: roadLabelFilter,
    layout: {
      visibility: 'none',
      'symbol-placement': 'line',
      'symbol-spacing': 550,
      'text-font': ['Arial'],
      'text-field': ['get', 'n'],
      'text-offset': [0, -0.96],
      'text-size': ['interpolate', ['linear'], ['zoom'], 10, 10.5, 12, 11.5, 16, 13],
      'text-padding': 22,
      'symbol-sort-key': ['case', ['==', ['get', 'rank'], 0], 5, ['get', 'rank']],
    },
    paint: { ...textHalo, 'text-color': roadInk.muted },
  })
  map.addLayer({
    id: 'review-shield',
    source: 'reviewNotes',
    type: 'symbol',
    minzoom: 8.5,
    maxzoom: 13.5,
    filter: ['==', ['get', 'kind'], 'shield'],
    layout: {
      visibility: 'none',
      'text-field': ['get', 'n'],
      'text-font': ['Arial Bold'],
      'text-size': 10,
      'text-padding': 16,
      'icon-image': 'plate',
      'icon-text-fit': 'both',
      'icon-text-fit-padding': [3, 5, 3, 5],
      'icon-padding': 16,
      'symbol-sort-key': ['get', 'priority'],
    },
    paint: { 'text-color': '#183949', 'icon-opacity': 0.9 },
  })
  map.addLayer({
    id: 'review-place-label',
    source: 'reviewPlaces',
    type: 'symbol',
    minzoom: 7,
    filter: ['all', ['>=', ['zoom'], ['get', 'min']], ['!', ['get', 'major']]],
    layout: {
      visibility: 'none',
      'text-font': ['Arial Bold'],
      'text-field': ['get', 'n'],
      'symbol-sort-key': ['get', 'min'],
      'text-letter-spacing': 0.018,
      'text-size': ['interpolate', ['linear'], ['zoom'], 8, 11, 12, 12.5, 15, 16],
      'text-padding': ['step', ['zoom'], 15, 10, 22],
      'text-radial-offset': 0.75,
      'text-variable-anchor': ['center', 'top', 'bottom', 'right', 'left'],
    },
    paint: { ...textHalo, 'text-color': roadInk.muted },
  })
  installFacilities(map)
  map.addLayer({
    id: 'review-major',
    source: 'reviewPlaces',
    type: 'symbol',
    minzoom: 7,
    filter: ['==', ['get', 'major'], true],
    layout: {
      visibility: 'none',
      'text-font': ['Arial Bold'],
      'text-field': ['upcase', ['get', 'n']],
      'text-letter-spacing': 0.075,
      'text-size': ['interpolate', ['linear'], ['zoom'], 7, 11.5, 10, 13, 13, 16],
      'text-variable-anchor': ['left', 'right', 'top', 'bottom', 'center'],
      'text-padding': 6,
      'text-radial-offset': 0.8,
    },
    paint: { ...textHalo, 'text-color': '#263949' },
  })
}

// Interpolate by distance so a dense set of bends cannot pull a label to one end.
function midpoint(feature: ReviewLine) {
  const path = feature.geometry.coordinates
  const distances = [0]
  for (let i = 1; i < path.length; i++) {
    const dx = (path[i][0] - path[i - 1][0]) * 109300
    const dy = (path[i][1] - path[i - 1][1]) * 110600
    distances.push(distances[i - 1] + Math.hypot(dx, dy))
  }
  const length = distances.at(-1)!
  const i = distances.findIndex((d) => d >= length / 2)
  if (i <= 0) return { coordinates: path[0], length }
  const t = (length / 2 - distances[i - 1]) / (distances[i] - distances[i - 1])
  return { length, coordinates: path[i - 1].map((v, j) => v + t * (path[i][j] - v)) }
}

function annotations(data: ReviewData) {
  const notes: Feature<Point>[] = []
  const shields = data.features
    .filter(
      ({ properties: p }) => p.state === 'base' && !p.link && p.rank <= 1 && /^QL[. ]?\d/i.test(p.ref),
    )
    .map((f) => ({ ...midpoint(f), name: f.properties.ref.split(';')[0].replace(/[. ]/g, '') }))
    .sort((a, b) => b.length - a.length)
  for (const { coordinates, length, name } of shields) {
    if (
      length < 700 ||
      notes.some(
        ({ geometry: g, properties: p }) =>
          Math.hypot(g.coordinates[0] - coordinates[0], g.coordinates[1] - coordinates[1]) <
          (p?.n === name ? 0.23 : 0.075),
      )
    )
      continue
    notes.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates },
      properties: { kind: 'shield', n: name, priority: -length },
    })
  }
  return notes
}

// One-based signed indexes reuse exactly the vertices of the labelled pieces.
// Keep the source immutable so labels, lookups and grade order stay independent.
export function displayRoads(data: ReviewData): FeatureCollection<LineString> {
  if (data.throughRoads)
    return { type: data.type, features: [...data.features, ...data.throughRoads] }
  const features: Feature<LineString>[] = data.features.slice()
  for (const path of data.axisPaths) {
    const coordinates: number[][] = []
    const rank = data.features[Math.abs(path[0]) - 1].properties.rank
    for (const ref of path) {
      const i = Math.abs(ref) - 1
      const f = data.features[i]
      const points = ref > 0 ? f.geometry.coordinates : f.geometry.coordinates.slice().reverse()
      const end = coordinates.at(-1)
      if (end && (end[0] !== points[0][0] || end[1] !== points[0][1]))
        throw new Error('Disconnected axis at segment ' + ref)
      for (let j = end ? 1 : 0; j < points.length; j++) coordinates.push(points[j])
      features[i] = { ...f, properties: { ...f.properties, stitched: true } }
    }
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates },
      properties: { state: 'through', rank, layer: 0, link: false },
    })
  }
  return { type: data.type, features }
}

export function setReviewData(map: LibreMap, data: ReviewData) {
  const local: Feature<MultiLineString> = {
    type: 'Feature',
    geometry: { type: 'MultiLineString', coordinates: data.localPaths },
    properties: { rank: 3 },
  }
  map
    .getSource<GeoJSONSource>('reviewBuses')!
    .setData({ type: 'FeatureCollection', features: [...data.strokes, ...data.displayJoins, ...data.overview, local] })
  if (data.rings)
    map
      .getSource<GeoJSONSource>('ringRoads')!
      .setData({ type: data.rings.type, features: data.rings.features })
  map.getSource<GeoJSONSource>(source)!.setData(displayRoads(data))
  map.getSource<GeoJSONSource>('reviewRivers')!.setData({ type: data.type, features: data.rivers })
  map.getSource<GeoJSONSource>('reviewNotes')!.setData({ type: data.type, features: annotations(data) })
}

export function showRoadReview(
  map: LibreMap,
  roads: boolean,
  thematic: boolean,
  bus: boolean,
  labels: boolean,
  mainOnly: boolean,
) {
  const combined = roads && bus
  const ink = combined ? serviceColor : roadInk.bus
  for (const id of ['review-bus', 'review-bus-below', 'review-overview'])
    if (bus && map.getPaintProperty(id, 'line-color') !== ink) map.setPaintProperty(id, 'line-color', ink)
  // In road-only mode retain the complete road hierarchy at every scale.
  const minZoom = combined ? splitZoom : 0
  for (const [group] of groups) {
    for (const layer of ['case', 'road']) {
      const id = `review-${group}-${layer}`
      const min = Math.max(minZoom, layer === 'case' ? 13 : 0)
      if ((map.getLayer(id)?.minzoom ?? 0) !== min) map.setLayerZoomRange(id, min, 24)
      on(map, id, roads)
    }
  }
  if ((map.getLayer('review-through')?.minzoom ?? 0) !== minZoom)
    map.setLayerZoomRange('review-through', minZoom, 24)
  on(map, 'review-secondary', (roads || bus) && !mainOnly)
  on(map, 'review-bus-local', bus && !mainOnly)
  on(map, 'review-axis-muted', roads && !bus)
  on(map, 'review-chosen', bus)
  on(map, 'review-overview', bus)
  on(map, 'review-bus', bus)
  on(map, 'review-bus-below', bus)
  on(map, 'review-outline', roads && !bus)
  on(map, 'review-through', roads)
  if (map.getLayer('dn-roads')) {
    for (const id of provinceLayers)
      on(map, id, roads && (id === 'dn-roads' || id.startsWith('dn-highway') || labels))
  }
  on(map, 'review-channels', thematic)
  for (const { suffix } of highwayStrokes) on(map, 'review-highway' + suffix, roads)
  if (roads || bus) {
    const names: Expr = ['all', roadLabelFilter]
    if (mainOnly) names.push(['<=', ['get', 'rank'], 2])
    map.setFilter('review-road-label', names)
  }
  for (const id of ['review-major', 'review-river-label', 'review-place-label'])
    on(map, id, thematic && labels)
  on(map, 'review-road-label', (roads || bus) && labels)
  on(map, 'review-shield', roads && labels)
}
