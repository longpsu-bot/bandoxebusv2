import type { ExpressionSpecification } from 'maplibre-gl'

// Shared by MapLibre and the legend on the light corridor map.
export const roadInk = {
  land: '#f6f4ee',
  outside: '#eaece8',
  water: '#bcd9e3',
  park: '#e1ebdf',
  muted: '#596977',
  ring2: '#456ec0',
  ring3: '#9172ac',
  bus: '#ce732f',
  localBus: '#84a7a4',
  metro: '#bf688c',
  highway: '#998e9c',
  regional: '#bac5c6',
  urban: '#bac5c6',
  selection: '#153e55',
} as const

// All expressway sources use the same restrained stroke, including bridges.
export const highwayWidth: ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['zoom'],
  8.77,
  1.1,
  10.48,
  2,
  12.82,
  2,
  17,
  6,
]
