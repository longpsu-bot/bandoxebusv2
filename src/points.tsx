import type { Map as GL } from 'maplibre-gl'
import type { Stop, StopKind } from './model'
import { stopKind, stopLabels } from './model'

// One 32-unit drawing per facility for the map sprite, legend and list.
export const tile = (fill: string, body: string, shape = 'round') => {
  const base =
    shape === 'round'
      ? '<circle cx="16" cy="16" r="14.5"/>'
      : '<rect x="1.5" y="1.5" width="29" height="29" rx="' + shape + '"/>'
  const svg =
    '<svg width="96" height="96" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg">' +
    '<g stroke="white" stroke-width="2.4" fill="' +
    fill +
    '">' +
    base +
    '</g><g fill="white">' +
    body +
    '</g></svg>'
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}
const icons: Record<StopKind, string> = {
  bus: tile(
    '#00796e',
    `<rect x="8" y="7" width="16" height="16" rx="3.4"/>
    <path d="M10 22v3h3v-3m6 0v3h3v-3"/>
    <g fill="#00796e"><rect x="10" y="10.5" width="12" height="6" rx="1.2"/>
    <rect x="13" y="8.3" rx=".5" width="6" height="1.2"/>
    <circle cx="11.5" cy="19.6" r="1.35"/><circle cx="20.5" cy="19.6" r="1.35"/></g>`,
  ),
  metro: tile('#2453ae', `<path d="M7 23V9h4.5L16 16.6 20.5 9H25v14h-4.1v-8.5L16 22l-4.9-7.5V23z"/>`, '8'),
  terminal: tile(
    '#c05216',
    `<path d="M4.5 11.4V8L16 5.5 27.5 8v3.4H25v-1L16 8.5l-9 1.9v1z"/>
     <rect x="7" y="12" width="18" height="12" rx="3.5"/>
     <path d="M9 22h3.5v4H9zm10.5 0H23v4h-3.5z"/>
     <g fill="#c05216"><rect x="9.2" y="14" width="13.6" height="4.5" rx="1.1"/>
     <circle cx="11.1" cy="21.2" r="1.4"/><circle cx="20.9" cy="21.2" r="1.4"/></g>`,
    '8',
  ),
  ferry: tile(
    '#056e99',
    `<path d="M14.5 6h3v2h4l1 6-3-1-.5-2.4h-6l-.5 2.4-3 1 1-6h4.5zM6 16.5l10-3.2 10 3.2-3.5 5.5-3-1.4-3.5 1.5-3.5-1.5-3 1.4z"/><path d="M6.5 24q3 2 6 0 3.5 2 7 0 3 2 6 0" fill="none" stroke="white" stroke-width="2.2"/>`,
  ),
  other: tile('#60717a', '<circle cx="16" cy="16" r="5.5"/>'),
}
export async function addPointIcons(map: GL) {
  await Promise.all(
    Object.entries(icons).map(async ([key, url]) => {
      const img = new Image()
      img.src = url
      await img.decode()
      map.addImage('place-' + key, img, { pixelRatio: 3 })
    }),
  )
}
export function PointIcon({ kind, size = 25 }: { kind: StopKind; size?: number }) {
  return (
    <img
      className="pointIcon"
      src={icons[kind]}
      width={size}
      height={size}
      alt={stopLabels[kind]}
      title={stopLabels[kind]}
    />
  )
}
export function StopIcon({ stop, size }: { stop: Stop; size?: number }) {
  return <PointIcon kind={stopKind(stop)} size={size} />
}
