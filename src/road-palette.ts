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

// Keep ramps narrower than the through carriageways at busy interchanges.
// Some reference sources have no link attribute, so use full width there.
const highwayAt = (px: number): ExpressionSpecification => [
  'case', ['==', ['get', 'link'], true], px * 0.64, px,
]

// Draw each source's casings first, then the light cores across ramps and decks.
const highwayWidth = (core: boolean): ExpressionSpecification => [
  'interpolate',
  ['linear'],
  ['zoom'],
  7, highwayAt(core ? 0.6 : 2.3),
  8.77, highwayAt(core ? 1.6 : 4.2),
  10.48, highwayAt(core ? 2.9 : 6.5),
  12.82, highwayAt(core ? 4.4 : 8.4),
  15, highwayAt(core ? 6.6 : 11),
  17, highwayAt(core ? 10 : 15.5),
]
export const highwayStrokes = [
  { suffix: '-case', paint: { 'line-color': roadInk.highway, 'line-width': highwayWidth(false) } },
  { suffix: '', paint: { 'line-color': roadInk.highwayCore, 'line-width': highwayWidth(true) } },
]
