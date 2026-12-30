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
  highway: '#46596c',
  highwayCore: '#dce6eb',
  regional: '#bac5c6',
  urban: '#bac5c6',
  selection: '#153e55',
} as const

// Draw each source's casings first, then the light cores across ramps and decks.
const highwayWidth = (core: boolean): ExpressionSpecification => [
  'interpolate',
  ['linear'],
  ['zoom'],
  7, core ? 0 : 1.4,
  8.77, core ? 0.6 : 2.5,
  10.48, core ? 1.45 : 3.7,
  12.82, core ? 2.35 : 4.8,
  15, core ? 3.6 : 6.4,
  17, core ? 5.6 : 9,
]
export const highwayStrokes = [
  { suffix: '-case', paint: { 'line-color': roadInk.highway, 'line-width': highwayWidth(false) } },
  { suffix: '', paint: { 'line-color': roadInk.highwayCore, 'line-width': highwayWidth(true) } },
]
