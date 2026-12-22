import { Popup, type Map as GL, type Point, type GeoJSONSource } from 'maplibre-gl'
import {
  loadContext,
  overlayKeys,
  overlayNames,
  type Overlay,
  type Land,
  type PopulationGrid,
  type Poi,
} from './context'
import { bounds, fc, ft, pt, Store, Item, type XY } from './model'
import { tile } from './points'
export const hues = { apartment: '#4662b2', school: '#863f91', residential: '#257a93', population: '#b85321' }
const art = {
  school: '<path d="M4 13 16 7l12 6-12 6zM9 17l7 3.5 7-3.5v5l-7 3.5L9 22zm16-2h1.5v7H25z"/>',
  apartment:
    '<path fill-rule="evenodd" d="M9 6h14v20h-5v-5h-4v5H9zm3 4v3h3v-3zm5 0v3h3v-3zm-5 5v3h3v-3zm5 0v3h3v-3z"/>',
}
export class ContextMap {
  private pending = new Map<Overlay, Promise<string[]>>()
  private ids = new Map<Overlay, string[]>()
  private active = new Set<Overlay>()
  private tip?: Popup
  private disposed = false
  constructor(
    private m: GL,
    private db: Store,
  ) {}
  close() {
    this.tip?.remove()
  }
  destroy() {
    this.disposed = true
    this.close()
  }
  set(keys: Overlay[], fail: (key: Overlay) => void) {
    for (const key of overlayKeys) {
      const on = keys.includes(key)
      if (this.active.has(key) === on) continue
      if (on) this.active.add(key)
      else {
        this.active.delete(key)
        this.close()
      }
      const show = (ids: string[]) => {
        if (this.disposed) return
        this.ids.set(key, ids)
        for (const id of ids)
          this.m.setLayoutProperty(id, 'visibility', this.active.has(key) ? 'visible' : 'none')
      }
      const ids = this.ids.get(key)
      if (ids) {
        show(ids)
        continue
      }
      if (!on || this.pending.has(key)) continue
      const job = this.add(key)
      this.pending.set(key, job)
      job
        .then(show)
        .catch(() => {
          if (!this.disposed && this.active.delete(key)) fail(key)
        })
        .finally(() => this.pending.delete(key))
    }
  }
  private async add(key: Overlay) {
    const m = this.m
    if (key === 'population') {
      const { images } = await loadContext<PopulationGrid>(key)
      if (this.disposed) return []
      return images.map(([file, coordinates], i) => {
        const id = key + i
        m.addSource(id, { type: 'image', url: '/data/context/' + file, coordinates })
        m.addLayer(
          {
            id,
            type: 'raster',
            source: id,
            paint: { 'raster-opacity': 0.68, 'raster-resampling': 'nearest', 'raster-fade-duration': 0 },
          },
          m.getLayer('residential') ? 'residential' : 'substreet',
        )
        return id
      })
    }
    if (key === 'residential') {
      const data = await loadContext<Land>(key)
      if (this.disposed) return []
      m.addSource(key, { type: 'geojson', data, tolerance: 0.7 })
      m.addLayer(
        {
          id: key,
          type: 'fill',
          source: key,
          paint: { 'fill-color': hues.residential, 'fill-opacity': 0.16 },
        },
        'substreet',
      )
      m.addLayer(
        {
          id: key + 'Outline',
          type: 'line',
          source: key,
          paint: {
            'line-color': hues.residential,
            'line-opacity': 0.72,
            'line-width': 1.2,
            'line-dasharray': [4, 2],
          },
        },
        'substreet',
      )
      m.addLayer(
        {
          id: key + 'Names',
          type: 'symbol',
          source: key,
          minzoom: 14,
          layout: { 'text-field': ['get', 'n'], 'text-font': ['Arial'], 'text-size': 11, 'text-padding': 10 },
          paint: { 'text-color': '#14647c', 'text-halo-color': 'white', 'text-halo-width': 1.5 },
        },
        'wardNames',
      )
      return [key, key + 'Outline', key + 'Names']
    }
    const img = new Image(),
      cluster = new Image()
    img.src = tile(hues[key], art[key], key === 'school' ? 'round' : '7')
    cluster.src = tile(hues[key], '', key === 'school' ? 'round' : '7')
    const [points] = await Promise.all([loadContext<Poi[]>(key), img.decode(), cluster.decode()])
    if (this.disposed) return []
    m.addImage(key, img, { pixelRatio: 3 })
    m.addImage(key + 'Group', cluster, { pixelRatio: 3 })
    const data = fc(points.map(([, n, ward, x, y, grade]) => ft(pt([x, y]), { n, ward, grade })))
    m.addSource(key, { type: 'geojson', data, cluster: true, clusterRadius: 46, clusterMaxZoom: 14 })
    m.addLayer(
      {
        id: key,
        type: 'symbol',
        source: key,
        layout: {
          'icon-image': ['case', ['has', 'point_count'], key + 'Group', key],
          'icon-size': ['case', ['has', 'point_count'], 0.97, 0.73],
          'text-field': ['coalesce', ['get', 'point_count_abbreviated'], ''],
          'text-font': ['Arial Bold'],
          'text-size': 10.5,
          'icon-padding': 2,
          'text-padding': 1,
        },
        paint: { 'text-color': 'white' },
      },
      'stopIcon',
    )
    m.addLayer(
      {
        id: key + 'Names',
        type: 'symbol',
        source: key,
        minzoom: 16,
        filter: ['!', ['has', 'point_count']],
        layout: {
          'text-field': ['get', 'n'],
          'text-font': ['Arial'],
          'text-size': 11,
          'text-offset': [0, 1.35],
          'text-anchor': 'top',
          'text-max-width': 14,
        },
        paint: { 'text-halo-color': 'white', 'text-halo-width': 1.7, 'text-color': hues[key] },
      },
      'wardNames',
    )
    return [key, key + 'Names']
  }
  private hit(p: Point, includeLand: boolean) {
    const layers: string[] = []
    for (const k of this.active) {
      if (k === 'population' || !this.ids.has(k) || (!includeLand && k === 'residential')) continue
      layers.push(k, k + 'Names')
    }
    if (layers.length) return this.m.queryRenderedFeatures(p, { layers })[0]
  }
  over(p: Point) {
    return !!this.hit(p, false)
  }
  pick(p: Point, empty: boolean) {
    const f = this.hit(p, empty)
    if (!f) return false
    const k = f.source as Overlay
    if (f.geometry.type === 'Point') {
      const xy = f.geometry.coordinates as XY,
        props = f.properties
      if (props.cluster) {
        const src = this.m.getSource(k) as GeoJSONSource
        this.close()
        src
          .getClusterExpansionZoom(props.cluster_id)
          .then((zoom) => {
            if (!this.disposed && this.active.has(k))
              this.m.easeTo({ center: xy, zoom: Math.max(zoom, this.m.getZoom() + 1), duration: 350 })
          })
          .catch(() => {})
      } else this.open(xy, props.n, (props.grade || overlayNames[k]) + ' · ' + this.db.ward(props.ward))
    } else this.open(this.m.unproject(p).toArray(), f.properties.n || 'Khu dân cư', 'Đất ở')
    return true
  }
  locate(item: Item) {
    if (!item.xy) return
    if (item.geometry) this.m.fitBounds(bounds(item.geometry), { maxZoom: 17, padding: 105, duration: 500 })
    else this.m.easeTo({ center: item.xy, zoom: 16.5, duration: 500 })
    this.open(item.xy, item.title, item.subtitle)
  }
  private open(xy: XY, title: string, sub: string) {
    this.close()
    const el = document.createElement('div'),
      b = document.createElement('strong'),
      s = document.createElement('small')
    b.textContent = title
    s.textContent = sub
    el.append(b, s)
    this.tip = new Popup({ offset: 14, className: 'contextTip', maxWidth: '270px' })
      .setLngLat(xy)
      .setDOMContent(el)
      .addTo(this.m)
  }
}
