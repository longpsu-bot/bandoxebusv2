import type { Map as GL } from 'maplibre-gl'
import type { Stop, StopKind } from './model'
import { stopKind, stopLabels } from './model'
import { symbolUrl } from './transport-symbols'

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
export const roadTerminalIcon = symbolUrl('terminal')
const icons: Record<StopKind, string> = {
  bus: symbolUrl('bus'),
  terminal: roadTerminalIcon,
  metro: symbolUrl('metro'),
  ferry: symbolUrl('ferry'),
  other: tile('#60717a', '<circle cx="16" cy="16" r="5.5"/>'),
}
export async function addPointIcons(map: GL) {
  await Promise.all(
    Object.entries({
      ...icons,
      'ring-2': symbolUrl('ring-2'),
      'ring-3': symbolUrl('ring-3'),
      'works-2': symbolUrl('works-2'),
      'works-3': symbolUrl('works-3'),
      'works-small': symbolUrl('works-small'),
    }).map(async ([key, url]) => {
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
