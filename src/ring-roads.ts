import type { ExpressionSpecification as Expr, Map as LibreMap } from 'maplibre-gl'
import type { FeatureCollection, LineString, Point } from 'geojson'
import { highwayWidth, roadInk } from './road-palette'
import { serviceWidth, splitZoom } from './review-buses'

export type RingData = FeatureCollection<LineString | Point> & { members: Record<string, 2 | 3> }
const ringInk: Expr = ['match', ['get', 'ring'], 2, roadInk.ring2, roadInk.ring3]

export const ringLayers = [
  'ring-case',
  'ring-road',
  'ring-project',
  'ring-works',
  'ring-outer',
  'ring-badges',
  'ring-planned-name',
  'ring-south',
  'ring-south-name',
]
const lineWidth = (extra: number): Expr => [
  'interpolate',
  ['linear'],
  ['zoom'],
  8.77, 2.65 + extra,
  10.48, 6.4 + extra,
  12.82, 8.4 + extra,
  16,
  16 + extra,
  17,
  18.6 + extra,
]

export function installRings(map: LibreMap) {
  map.addSource('ringRoads', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] },
    tolerance: 0.24,
    maxzoom: 16,
  })
  const layout = { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' } as const
  map.addLayer(
    {
      id: 'ring-south',
      source: 'ringRoads',
      type: 'line',
      layout,
      filter: ['has', 'connector'],
      paint: {
        'line-width': highwayWidth,
        'line-color': roadInk.highway,
        'line-opacity': 0.76,
      },
    },
    'road-metro',
  )
  map.addLayer(
    {
      id: 'ring-south-name',
      source: 'ringRoads',
      type: 'symbol',
      minzoom: 9.5,
      maxzoom: 13,
      filter: ['has', 'n'],
      layout: {
        visibility: 'none',
        'text-field': ['get', 'n'],
        'text-size': 11.5,
        'text-font': ['Arial'],
        'text-variable-anchor': ['top', 'bottom'],
        'text-radial-offset': 0.9,
        'text-max-width': 18,
      },
      paint: { 'text-color': roadInk.muted, 'text-halo-color': roadInk.land, 'text-halo-width': 1.85 },
    },
    'review-major',
  )
  // Keep an unbroken coloured border under the bus layer, including bridge decks.
  map.addLayer(
    {
      id: 'ring-case',
      type: 'line',
      source: 'ringRoads',
      layout,
      filter: ['has', 'pending'],
      paint: { 'line-width': lineWidth(3), 'line-color': roadInk.land, 'line-opacity': 0.93 },
    },
    'review-outline',
  )
  map.addLayer(
    {
      id: 'ring-road',
      type: 'line',
      source: 'ringRoads',
      layout,
      filter: ['==', ['get', 'pending'], false],
      paint: { 'line-width': lineWidth(0.6), 'line-color': ringInk },
    },
    'review-below-case',
  )
  map.addLayer(
    {
      id: 'ring-project',
      type: 'line',
      source: 'ringRoads',
      layout: { ...layout, 'line-cap': 'butt' },
      filter: [
        'all',
        ['==', ['get', 'pending'], true],
        ['any', ['==', ['get', 'paired'], false], ['>=', ['zoom'], 13]],
      ],
      paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 8.77, 2.2, 10.48, 4, 12.82, 6, 17, 17.7], 'line-color': ringInk, 'line-dasharray': [1.8, 1.05] },
    },
    'review-outline',
  )

  // One combined, collision-tested sign per work segment. The compact
  // version fits inside the two beltways on portrait screens.
  map.addLayer({
    id: 'ring-works',
    type: 'symbol',
    source: 'ringRoads',
    filter: ['all', ['has', 'works'], ['>=', ['zoom'], ['case', ['==', ['get', 'min'], 9], 8, 11]]],
    layout: {
      visibility: 'none',
      'icon-image': [
        'step',
        ['zoom'],
        'place-works-small',
        10,
        ['concat', 'place-works-', ['to-string', ['get', 'ring']]],
      ],
      'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.84, 10, 0.93, 12, 1],
      'icon-offset': [
        'step',
        ['zoom'],
        ['match', ['get', 'ring'], 2, ['literal', [29, -29]], ['literal', [57, 15]]],
        10,
        ['match', ['get', 'ring'], 2, ['literal', [12, -34]], ['literal', [-80, 0]]],
      ],
      'icon-padding': 4,
      'symbol-sort-key': ['get', 'min'],
    },
  })
  // Keep an uninterrupted blue rim under the service layer even when the
  // central stroke is narrow. The road casings change order at zoom 13.
  map.addLayer(
    {
      id: 'ring-outer',
      source: 'ringRoads',
      type: 'line',
      layout,
      filter: ['==', ['get', 'pending'], false],
      paint: { 'line-width': lineWidth(0.6), 'line-color': ringInk },
    },
    'review-bus',
  )
  // A light separator keeps the bus stroke visible against both ring colours.
  map.addLayer(
    {
      id: 'ring-lit',
      minzoom: splitZoom,
      type: 'line',
      source: 'reviewBuses',
      layout,
      filter: ['all', ['==', ['get', 'rank'], 0], ['!', ['boolean', ['get', 'below'], false]]],
      paint: { 'line-width': serviceWidth(0.85), 'line-color': roadInk.land },
    },
    'review-bus',
  )
  map.addLayer(
    {
      id: 'ring-stats',
      type: 'line',
      source: 'ringRoads',
      layout,
      filter: ['==', ['get', 'pending'], false],
      paint: {
        'line-width': lineWidth(-2),
        'line-color': '#596579',
      },
    },
    'axisEdge',
  )

  map.addLayer({
    id: 'ring-badges',
    type: 'symbol',
    source: 'ringRoads',
    minzoom: 7,
    filter: ['all', ['has', 'priority'], ['<', ['get', 'priority'], ['step', ['zoom'], 1, 8, 2, 10, 4]]],
    layout: {
      visibility: 'none',
      'icon-image': ['concat', 'place-ring-', ['to-string', ['get', 'ring']]],
      'icon-size': ['interpolate', ['linear'], ['zoom'], 7, 0.68, 10, 0.9, 12, 1],
      'icon-padding': 5,
      'symbol-sort-key': ['get', 'priority'],
    },
  })
  map.addLayer({
    id: 'ring-planned-name',
    type: 'symbol',
    source: 'ringRoads',
    minzoom: 11.5,
    filter: ['has', 'plannedName'],
    layout: {
      visibility: 'none',
      'text-field': ['get', 'plannedName'],
      'text-font': ['Arial'],
      'text-size': 12,
      'text-variable-anchor': ['top', 'bottom'],
      'text-radial-offset': 0.75,
    },
    paint: { 'text-color': roadInk.muted, 'text-halo-color': roadInk.land, 'text-halo-width': 1.85 },
  })
}
