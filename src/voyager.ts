import type { Map as GL, StyleSpecification } from 'maplibre-gl'

const sourceId = 'carto-voyager'
export type Voyager = Awaited<ReturnType<typeof installVoyager>>

export function preferVoyager() {
  try {
    return localStorage.getItem('buyt.basemap') !== 'local'
  } catch {
    return true
  }
}

export function saveBasemapPreference(enabled: boolean) {
  try {
    localStorage.setItem('buyt.basemap', enabled ? 'voyager' : 'local')
  } catch {
    // The switch still works for this page when browser storage is blocked.
  }
}

export async function localBasemapKey(signal: AbortSignal): Promise<string> {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return ''
  const response = await fetch('/basemap.json', { signal, cache: 'no-store' })
  if (!response.ok) return ''
  const config = await response.json()
  return typeof config.carto === 'string' ? config.carto : ''
}

export function isVoyagerError(event: { error: Error; sourceId?: string }) {
  return event.sourceId === sourceId || /basemaps\.cartocdn\.com/.test(event.error.message)
}

// Keep the local street hit targets below Voyager and all interactive layers above it.
// Using the map's local glyph renderer also keeps transit labels available offline.
export async function installVoyager(map: GL, key: string, signal: AbortSignal) {
  const url = new URL('https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json')
  url.searchParams.set('key', key)
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) })
  if (!response.ok) throw new Error('Voyager unavailable')
  const style: StyleSpecification = await response.json()
  signal.throwIfAborted()
  const entries = Object.entries(style.sources)
  if (style.version !== 8 || entries.length !== 1 || entries[0][1].type !== 'vector' ||
      !style.layers.length || typeof style.sprite !== 'string') throw new Error('Unexpected Voyager style')
  const [sourceName, source] = entries[0]
  const layers: { id: string; label: boolean; road: boolean; place: boolean }[] = []
  const remove = () => {
    for (const { id } of layers) if (map.getLayer(id)) map.removeLayer(id)
    if (map.getSource(sourceId)) map.removeSource(sourceId)
    if (map.getSprite().some(s => s.id === sourceId)) map.removeSprite(sourceId)
  }
  try {
    map.addSource(sourceId, source)
    map.addSprite(sourceId, style.sprite)
    for (const layer of style.layers) {
      if ('source' in layer) {
        if (layer.source !== sourceName) throw new Error('Unexpected Voyager source')
        layer.source = sourceId
      }
      if (layer.type === 'symbol' && layer.layout && typeof layer.layout['icon-image'] === 'string')
        layer.layout['icon-image'] = sourceId + ':' + layer.layout['icon-image']
      const id = sourceId + '-' + layer.id
      map.addLayer({ ...layer, id }, 'wardsFill')
      if (!map.getLayer(id)) throw new Error('Invalid Voyager layer')
      const category = 'source-layer' in layer ? layer['source-layer'] : undefined
      layers.push({ id, label: layer.type === 'symbol', road: category === 'roads', place: category === 'places' })
    }
  } catch (error) {
    remove()
    throw error
  }
  let previous = ''
  return {
    remove,
    display(roads: boolean, labels: boolean, places: boolean) {
      const next = [roads, labels, places].join()
      if (previous === next) return
      previous = next
      for (const layer of layers) {
        if (!layer.road && !layer.label) continue
        const visible = (!layer.road || roads) && (!layer.label || labels) && (!layer.place || places)
        const visibility = visible ? 'visible' : 'none'
        if ((map.getLayoutProperty(layer.id, 'visibility') ?? 'visible') !== visibility)
          map.setLayoutProperty(layer.id, 'visibility', visibility)
      }
    },
  }
}
