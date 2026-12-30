import { ContextMap } from './context-map'
import { isVoyagerError, type Voyager } from './voyager'
import { createCartography, routeEnds } from './cartography'
import maplibregl, { Map as GL, GeoJSONSource, LngLatBoundsLike, ScaleControl } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import {
  TerraDraw,
  TerraDrawCircleMode,
  TerraDrawRectangleMode,
  TerraDrawPolygonMode,
  TerraDrawSelectMode,
} from 'terra-draw'
import { TerraDrawMapLibreGLAdapter } from 'terra-draw-maplibre-gl-adapter'
import {
  Store,
  Selection,
  View,
  Visibility,
  XY,
  bounds,
  fc,
  ft,
  line,
  pt,
  num,
  nameOf,
  Scope,
  dailyAverage,
  formatDaily,
  levels,
  Stop,
  stopKind,
  stopLabels,
} from './model'
import { addPointIcons } from './points'
import { addFacilityIcons, facilityById, facilityDetails, facilityIds, facilityLayers, showFacilities, siteDescription, type FacilityKey } from './road-facilities'
import { roadInk } from './road-palette'
import { closestCodes, reviewBusPaths, splitZoom } from './review-buses'
import { installRings, ringLayers } from './ring-roads'
import { installWaterbus, waterFeatures, waterDetails, transportOverview, waterLayers, waterways, service } from './waterbus'
import { installMetroPlan, planDetails, planFeatures, planLayers, type PlanState } from './metro-plans'
import { StrandSource, type Segment } from './strand-source'
import { detailLevel, displayPath } from './curves'
import type { Geometry, FeatureCollection } from 'geojson'
import {
  installRoadReview, installReviewLabels, installDongNai,
  roadViews, setReviewData, showRoadReview, type ReviewData,
} from './corridor-map'
export type Pick = { kind: string; id: any; dir?: number; facility?: FacilityKey }
export type Corridor = Segment & { center: XY; zoom: number; street: string }
const family = ['Arial']
const roadGray = '#aebcc1'
const round = { 'line-cap': 'round', 'line-join': 'round' }
const txt = { 'text-font': family, 'text-field': ['get', 'n'], 'text-size': 12, 'text-padding': 7 }
const halo = { 'text-color': '#465b62', 'text-halo-color': '#f9faf8', 'text-halo-width': 1.7 }
const zoom = (...values: any[]) => ['interpolate', ['linear'], ['zoom'], ...values]
// MRT1 and Võ Nguyên Giáp share a few pixels in overview. Displace the
// reference symbol and its stops together, returning to true position up close.
const railOffset = zoom(8, ['literal', [-2.5, -2.5]], 11, ['literal', [-3.6, -3.6]],
  12.5, ['literal', [-3.6, -3.6]], 14.5, ['literal', [0, 0]])
const widthAt = (base: number, local: number, trunk: number) => [
  'match',
  ['get', 'style'],
  'bus',
  (local + trunk) / 2,
  'metro',
  trunk + 1.1,
  'river',
  local + 0.6,
  'narrow',
  1.22,
  'medium',
  1.88,
  base,
]
// Only the grouped overview uses 'bus'. Parallel lanes retain their spacing.
const laneWidth = (minimal: boolean) => zoom(
  7,
  minimal ? widthAt(0.86, 0.65, 1) : widthAt(0.86, 0.88, 1.35),
  10,
  minimal ? widthAt(1.45, 0.9, 1.7) : widthAt(1.45, 1.35, 2.15),
  12,
  minimal ? widthAt(1.96, 1.3, 2.25) : widthAt(1.96, 1.55, 2.56),
  13,
  widthAt(2.15, 1.75, 2.9),
  15,
  widthAt(2.85, 2, 3.55),
  18,
  widthAt(3.95, 2, 3.75),
)
const routePaint = [
  'match',
  ['get', 'style'],
  'bus',
  '#007c73',
  'metro',
  '#2652b0',
  'river',
  '#7259bb',
  ['get', 'color'],
]
export type ColorMode = 'group' | 'routes' | 'single'
const pointFeature = (s: Stop) => {
  const kind = stopKind(s)
  return ft(pt(s.xy), {
    key: s.id,
    n: s.name,
    icon: 'place-' + kind,
    rank: { metro: 0, terminal: 100, ferry: 200, bus: 300, other: 400 }[kind] - s.routes.length,
    major: kind === 'metro' || (kind === 'terminal' && s.routes.length >= 7),
    kind,
  })
}

export const HOME: XY = [106.699, 10.803]
export type Drawing = 'polygon' | 'circle' | 'rectangle' | 'edit' | ''
export class Atlas {
  private reviewData?: ReviewData
  private reviewActive = false
  private minimal = false
  private appearance!: ReturnType<typeof createCartography>
  private mainOnly = true
  private busPopup?: maplibregl.Popup
  private facilityPopup?: maplibregl.Popup
  private waterState = ''
  private shownPlan?: PlanState
  private hideExistingMetro = false
  private facilityState = ''
  private reviewScale = new ScaleControl({ maxWidth: 76, unit: 'metric' })
  map: GL
  ready = false
  draw?: TerraDraw
  tool: Drawing = ''
  session?: Selection
  lastView?: View
  lastStops?: Scope | string
  lastVolume?: Scope | string
  loadedLayers = false
  context: ContextMap
  private strands: StrandSource
  private centerline = true
  private shown = new Map<string, boolean>()
  private pointerFrame = 0
  level = 0
  private pinned = ''
  hovering = ''
  networkOpacity = 0.78
  firstLoad = true
  floating = false
  pointer = ''
  tooltip = document.createElement('div')
  onPick: (v: Pick[]) => void = () => {}
  onSection: (s: Corridor) => void = () => {}
  private grouped = true
  onShape: (g: Geometry) => void = () => {}
  onReady: () => void = () => {}
  onFail: () => void = () => {}
  onVoyagerError: () => void = () => {}
  resize: ResizeObserver
  fitTimer?: number
  constructor(
    el: HTMLDivElement,
    public store: Store,
  ) {
    this.map = new GL({
      container: el,
      style: {
        version: 8,
        sources: {},
        layers: [{ id: 'ground', type: 'background', paint: { 'background-color': '#f7f8f7' } }],
      },
      center: HOME,
      zoom: el.offsetWidth < 600 ? 10.45 : 10.85,
      minZoom: 6.5,
      maxZoom: 18,
      pitchWithRotate: false,
      dragRotate: false,
      attributionControl: false,
      fadeDuration: 40,
      pixelRatio: Math.min(window.devicePixelRatio, 1.6),
      renderWorldCopies: false,
      canvasContextAttributes: { antialias: false },
    })
    const m = this.map
    this.strands = new StrandSource(m)
    this.context = new ContextMap(m, store)
    this.strands.onRoute = (code) => {
      if (this.ready && this.session?.route?.code === code && this.centerline) this.drawFocus()
    }
    m.touchZoomRotate.disableRotation()
    this.tooltip.className = 'tooltip'
    this.tooltip.hidden = true
    el.appendChild(this.tooltip)
    this.resize = new ResizeObserver(() => {
      m.resize()
      clearTimeout(this.fitTimer)
      if (this.lastView?.metro)
        this.fitTimer = window.setTimeout(() => {
          if (this.lastView?.metro && !this.tool) this.fitMetro(this.lastView.metro, 0)
        }, 160)
    })
    this.resize.observe(el)
    m.on('load', () => {
      this.setup().catch((e) => {
        console.error(e)
        this.onFail()
      })
    })
    m.on('error', (e) => {
      if (isVoyagerError(e)) return this.onVoyagerError()
      console.error(e.error)
    })
    m.on('zoomend', () => {
      this.details()
      this.refreshLines()
    })
    m.on('click', (e) => {
      if (this.tool || this.floating) return
      this.busPopup?.remove()
      this.facilityPopup?.remove()
      this.strands.cancelInspect()
      const hit = this.hit(e.point, 5)
      if (this.context.pick(e.point, !hit.length)) {
        this.hideTip()
        return
      }
      if (hit[0]?.kind === 'metro-plan') {
        this.onPick([])
        this.facilityPopup = new maplibregl.Popup({
          className: 'contextTip', offset: 14, maxWidth: '285px', closeOnClick: false, closeOnMove: true,
        }).setLngLat(e.lngLat).setDOMContent(planDetails(hit[0].id)).addTo(m)
      } else if (hit[0]?.kind === 'water') {
        this.onPick([])
        const { codes, title } = hit[0].id
        this.facilityPopup = new maplibregl.Popup({
          className: 'contextTip', offset: 12, maxWidth: '310px', closeOnClick: false, closeOnMove: true,
        }).setLngLat(e.lngLat).setDOMContent(waterDetails(codes, title, () => {
          this.facilityPopup?.remove()
          this.onPick([{ kind: 'route', id: service }])
        })).addTo(m)
      } else if (hit[0]?.kind === 'facility') {
        const point = facilityById(hit[0].id)
        if (point) {
          this.onPick([])
          this.facilityPopup = new maplibregl.Popup({
            className: 'facilityPopup', offset: 18, maxWidth: '288px', closeOnClick: false, closeOnMove: true,
          }).setLngLat([point.xy[0], point.xy[1]]).setDOMContent(facilityDetails(point, hit[0].facility)).addTo(m)
        }
      } else if (hit[0]?.kind === 'road-bus') {
        this.onPick([])
        this.inspectBus(e.lngLat, hit.map(v => v.id))
      } else if (!this.session?.route && hit[0]?.kind === 'route') {
        const p = e.point
        const names = new Set(
          m
            .queryRenderedFeatures(
              [
                [p.x - 5, p.y - 5],
                [p.x + 5, p.y + 5],
              ],
              { layers: ['street'] },
            )
            .map((f) => f.properties.n as string)
            .filter(Boolean),
        )
        const street = names.size === 1 ? [...names][0] : ''
        this.strands.inspect(
          e.lngLat.toArray(),
          hit.map((v) => v.id),
          (section) => {
            if (!section?.routes.length) return
            if (section.routes.length === 1) {
              const r = section.routes[0]
              this.onPick([{ kind: 'route', id: r.id, dir: r.dirs[0] }])
            } else this.onSection({ ...section, street, center: m.getCenter().toArray(), zoom: m.getZoom() })
          },
        )
      } else if (hit[0]?.kind === 'cluster') {
        const c = hit[0].id
        m.easeTo({ center: c.xy, zoom: Math.max(m.getZoom() + 1.5, c.zoom), duration: 430 })
      } else this.onPick(hit)
      this.hideTip()
    })
    m.on('mousemove', (e) => {
      if (this.pointerFrame || m.isMoving() || this.tool) return
      this.pointerFrame = requestAnimationFrame(() => {
        this.pointerFrame = 0
        if (!this.ready || this.tool || m.isMoving() || this.facilityPopup?.isOpen()) return
        if (this.context.over(e.point)) {
          this.hideTip()
          m.getCanvas().style.cursor = 'pointer'
          return
        }
        const a = this.hit(e.point, 3),
          v = a[0]
        if (!v) {
          this.hideTip()
          return
        }
        this.hover(v.kind === 'route' && a.length === 1 ? v.id : undefined)
        let text = ''
        if (v.kind === 'metro-plan') text = [v.id.year, v.id.code, v.id.name].join(' · ')
        if (v.kind === 'water') text = [v.id.title, ...waterways.filter(w => v.id.codes.includes(w.code))
          .map(w => w.code + ' · ' + (w.code === service ? 'Đang khai thác' : 'Tham khảo'))].filter(Boolean).join(' · ')
        if (v.kind === 'facility') {
          const point = facilityById(v.id)
          if (point && v.facility) text = [point.name, facilityLayers.find(l => l.key === v.facility)?.label,
            siteDescription(point, v.facility), point.area].filter(Boolean).join(' · ')
        }
        if (v.kind === 'station') text = store.s.get(v.id)!.name
        if (v.kind === 'stop') {
          const s = store.s.get(v.id)!
          const walk = this.lastView?.metro?.walks.find((w) => w.stop === s.id)
          text =
            stopLabels[stopKind(s)] +
            ' · ' +
            s.name +
            ' · ' +
            (walk ? num(walk.m) + ' m đi bộ' : s.routes.length + ' mã tuyến')
        }
        if (v.kind === 'ticket') {
          const t = store.t[v.id]
          text = t.name + ' · ' + formatDaily(t.total) + ' vé/ngày'
        }
        if (v.kind === 'route') text = a.length > 1 ? 'Bấm để xem các tuyến qua đoạn này' : 'Tuyến ' + v.id
        if (v.kind === 'ward') text = nameOf(store.w.get(v.id)!)
        if (v.kind === 'cluster') text = v.id.label + ' · Bấm để phóng to'
        if (v.kind === 'road') text = store.roads.find((x) => x.id === v.id)?.name || ''
        if (v.kind === 'road-bus') text = a.length + ' tuyến buýt · ' + a.slice(0, 5).map(r => r.id).join(', ') +
          (a.length > 5 ? '…' : '') + ' · Bấm để xem'
        m.getCanvas().style.cursor = 'pointer'
        this.tooltip.hidden = false
        this.tooltip.textContent = text
        this.tooltip.style.left =
          Math.max(4, Math.min(e.point.x + 12, el.offsetWidth - this.tooltip.offsetWidth - 8)) + 'px'
        this.tooltip.style.top = Math.max(4, e.point.y - this.tooltip.offsetHeight - 10) + 'px'
        if (v.kind === 'ward' && this.pointer !== v.id) {
          this.pointer = v.id
          m.setFilter('wardHover', ['==', ['get', 'key'], v.id])
        }
      })
    })
    m.on('movestart', () => this.hideTip())
    m.getCanvas().addEventListener('mouseleave', () => this.hideTip())
  }
  private inspectBus(at: maplibregl.LngLat, codes: string[]) {
    const root = document.createElement('div')
    const title = document.createElement('strong')
    title.textContent = codes.length + ' tuyến buýt qua đoạn này'
    const list = document.createElement('div')
    const detail = document.createElement('div')
    detail.setAttribute('aria-live', 'polite')
    root.append(title, list, detail)
    const highlight = (code: string) => {
      const route = this.store.r.get(code)
      const paths = reviewBusPaths(route ? [route] : [], this.reviewData?.busBands)
      if (this.mainOnly) paths.features = paths.features.filter(f => f.properties.rank <= 2)
      this.data('reviewItinerary', paths)
      detail.textContent = route?.name ?? ''
      list.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.textContent === code)))
    }
    for (const code of codes.sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }))) {
      const button = document.createElement('button')
      button.textContent = code
      button.setAttribute('aria-pressed', 'false')
      button.onclick = () => highlight(button.getAttribute('aria-pressed') === 'true' ? '' : code)
      list.append(button)
    }
    if (codes.length === 1) highlight(codes[0])
    const popup = new maplibregl.Popup({
      className: 'reviewBusPopup', offset: 12, closeOnClick: false, closeOnMove: true, maxWidth: '254px',
    })
    popup.on('close', () => {
      this.busPopup = undefined
      this.data('reviewItinerary', fc([]))
    })
    root.onkeydown = e => {
      if (e.key === 'Escape') popup.remove()
    }
    this.busPopup = popup.setLngLat(at).setDOMContent(root).addTo(this.map)
  }
  details() {
    if (this.loadedLayers || !this.ready || this.map.getZoom() < 12.5) return
    this.loadedLayers = true
    this.data('local', location.origin + '/data/local.json')
  }
  hideTip() {
    if (!this.tooltip.hidden) this.hover()
    this.tooltip.hidden = true
    if (!this.tool) this.map.getCanvas().style.cursor = ''
    if (this.pointer) {
      this.pointer = ''
      this.map.setFilter('wardHover', ['==', ['get', 'key'], ''])
    }
  }
  hit(p: maplibregl.Point, n: number): Pick[] {
    if (!this.ready) return []
    const { mode, scope } = this.session || {}
    const overview = this.reviewActive && this.map.getZoom() < splitZoom
    const layers =
      mode === 'wards' && !scope && !this.session?.route
        ? ['wardsFill']
        : mode === 'roads' && !scope && !this.session?.route
          ? this.reviewActive
            ? [...facilityIds, ...planLayers, ...waterLayers, 'road-stations', 'road-station-names',
              ...(overview ? ['review-overview'] : ['review-bus', 'ring-lit', 'review-bus-below'])]
            : [...planLayers, ...waterLayers, 'road-stations', 'road-station-names', 'axis']
          : [
              'pinIcon',
              'marker',
              'routeEndNames',
              'routeEnds',
              ...planLayers,
              'road-stations',
              'road-station-names',
              'metroIcon',
              'hubIcon',
              'stopIcon',
              'station',
              'stationName',
              'stationGuide',
              'walkEnd',
              'stopRings',
              'ticketCluster',
              'stopCluster',
              'tickets',
              'stops',
              ...waterLayers,
              'badge',
              'network',
              'activeLine',
              ...(mode === 'wards' && !this.session?.route ? ['wardsFill'] : []),
            ]
    const direct = this.reviewActive ? this.map.queryRenderedFeatures(p, { layers }) : []
    const items = direct.length ? direct : this.map.queryRenderedFeatures(
      [
        [p.x - n, p.y - n],
        [p.x + n, p.y + n],
      ],
      { layers },
    )
    for (const key of layers) {
      const a = items.filter((it) => it.layer.id === key)
      if (a.length) {
        if (planLayers.includes(key)) return [{ kind: 'metro-plan', id: a[0].properties }]
        if (waterLayers.includes(key)) {
          const p = a[0].properties
          const matches = key === 'water-service' || key === 'water-reference'
            ? items.filter(f => ['water-service', 'water-reference'].includes(f.layer.id)) : [a[0]]
          const codes = [...new Set(matches.flatMap(f => String(f.properties.code).split(',')))]
          const title = [p.role, p.name, p.extra && 'Saigon Waterbus'].filter(Boolean).join(' · ')
          return [{ kind: 'water', id: { codes, title } }]
        }
        const source = facilityLayers[facilityIds.indexOf(key)]
        if (source) return [{ kind: 'facility', id: a[0].properties.key, facility: source.key }]
        if (key === 'review-overview') {
          // Only pick from an actual visible spine. Resolve the nearest detailed
          // carriageway within the overview buffer, never pool crossing codes.
          const radius = Math.ceil(40 / (78271.52 * Math.cos(this.map.unproject(p).lat * Math.PI / 180) / 2 ** this.map.getZoom())) + n
          const detail = this.map.queryRenderedFeatures(
            [[p.x - radius, p.y - radius], [p.x + radius, p.y + radius]],
            { layers: ['review-bus', 'review-bus-below'] },
          )
          return closestCodes(detail, this.map.unproject(p)).map(id => ({ kind: 'road-bus', id }))
        }
        if (key === 'review-bus' || key === 'ring-lit' || key === 'review-bus-below') {
          const lines = items.filter(it => ['review-bus', 'ring-lit', 'review-bus-below'].includes(it.layer.id))
          return closestCodes(lines, this.map.unproject(p)).map(id => ({ kind: 'road-bus', id }))
        }
        if (key.endsWith('Cluster')) {
          const t = key === 'ticketCluster',
            p = a[0].properties
          return [
            {
              kind: 'cluster',
              id: {
                xy: (a[0].geometry as any).coordinates,
                zoom: t ? 10 : 11,
                label: num(p.point_count) + (t ? ' vị trí · ' + num(p.total, 1) + ' vé/ngày' : ' điểm dừng'),
              },
            },
          ]
        }
        const kind =
          key === 'station' || key === 'stationName' || key === 'stationGuide' || key === 'metroIcon'
            ? 'station'
            : ['walkEnd', 'stopIcon', 'hubIcon', 'pinIcon', 'road-stations','road-station-names'].includes(key)
              ? 'stop'
              : key === 'wardsFill'
                ? 'ward'
                : key === 'axis'
                  ? 'road'
                  : ['stops', 'stopRings', 'routeEnds', 'routeEndNames'].includes(key)
                    ? 'stop'
                    : key === 'tickets'
                      ? 'ticket'
                      : key === 'marker'
                        ? a[0].properties.kind
                        : 'route'
        return Array.from(new Set(a.map((i) => i.properties.key))).map((id) => ({ kind, id }))
      }
    }
    return []
  }
  data(key: string, value: string | FeatureCollection) {
    ;(this.map.getSource(key) as GeoJSONSource).setData(value)
  }
  railLine() {
    return fc([ft(line(displayPath(this.store.r.get('MRT1')!.variants[0].coords, this.level)))])
  }
  refreshLines() {
    const next = detailLevel(this.map.getZoom())
    if (!this.ready || next === this.level) return
    this.level = next
    if (this.lastView?.metro || this.reviewActive) this.data('rail', this.railLine())
    if (this.session?.route) this.drawFocus()
  }
  private drawFocus() {
    const route = this.session?.route
    if (!route || !this.lastView) {
      this.data('focus', fc([]))
      return
    }
    const fitted =
      this.centerline && !['MRT1', 'SWB1'].includes(route.code) ? this.strands.centerlines(route.code) : []
    this.data(
      'focus',
      fc(
        this.lastView.variants.map((v) => {
          const matched = fitted[route.variants.indexOf(v)]
          const path = matched || v.coords
          return ft(line(displayPath(path, this.level)), { key: route.code, color: route.color, out: v.out })
        }),
      ),
    )
  }
  async setup() {
    const m = this.map,
      d = this.store.data
    const add = (id: string, type: string, source: string, paint: any, layout: any = {}, extra: any = {}) =>
      m.addLayer({ id, type, source, paint, layout, ...extra } as any)
    const source = (id: string, data: string | FeatureCollection = fc([]), opts: any = {}) =>
      m.addSource(id, { type: 'geojson', data, ...opts })
    source('terrain', location.origin + '/data/terrain.json', { maxzoom: 14 })
    source('street', location.origin + '/data/roads.json', { maxzoom: 15 })
    source('local', fc([]), { maxzoom: 15 })
    source('wards', fc(d.wards.map((w) => ft(w.geometry, { key: w.id }))))
    source('city', fc([ft(await fetch('/data/city.json').then((r) => r.json()))]))
    await Promise.all([addPointIcons(m), addFacilityIcons(m)])
    this.level = detailLevel(m.getZoom())
    const paths = { tolerance: 0.065, maxzoom: 18 }
    this.strands.install()
    for (const id of ['scope', 'axes', 'pin', 'outside', 'section', 'roadLocation']) source(id)
    source('focus', fc([]), paths)
    source('routeEnds')
    source('hubs', fc(d.stops.filter((s) => stopKind(s) === 'terminal').map(pointFeature)))
    source('rail', this.railLine(), paths)
    source(
      'railStops',
      fc(
        d.metro.map((a, index) => {
          const st = this.store.s.get(a.station)!
          const last = d.metro.length - 1
          return ft(pt(st.xy), {
            key: st.id, n: st.name.replace(/^Ga /, ''),
            guide: index === last || (index % 3 === 0 && index < last - 1),
            side: index === 0 ? 'left' : index === last ? 'right' : 'top-left',
          })
        }),
      ),
    )
    source('walk', fc([]), { maxzoom: 18, tolerance: 0 })
    source('stop', fc([]), { cluster: true, clusterMaxZoom: 10, clusterRadius: 17 })
    source('volume', fc([]), {
      cluster: true,
      clusterMaxZoom: 9,
      clusterRadius: 19,
      clusterProperties: { total: ['+', ['get', 'v']] },
    })
    add('zone', 'fill', 'city', { 'fill-color': '#f3f5f4' })
    add('terrain', 'fill', 'terrain', {
      'fill-color': ['match', ['get', 'kind'], 'park', '#dfeee2', '#b9dfef'],
    })
    add(
      'substreet',
      'line',
      'local',
      { 'line-width': zoom(12, 0.45, 16, 3.7, 18, 7), 'line-color': '#fff', 'line-opacity': 0.85 },
      round,
      { minzoom: 12 },
    )
    add(
      'streetEdge',
      'line',
      'street',
      { 'line-width': zoom(10, 1, 13, 3, 17, 12), 'line-color': '#e3e9e6' },
      round,
      { minzoom: 11 },
    )
    add(
      'street',
      'line',
      'street',
      { 'line-width': zoom(8, 0.3, 11, 1.05, 14, 3.1, 17, 11), 'line-color': '#fff', 'line-opacity': 0.96 },
      round,
    )
    add(
      'principal',
      'line',
      'street',
      { 'line-color': '#fffdf6', 'line-width': zoom(8, 0.6, 11, 2.3, 14, 4.9, 17, 13) },
      round,
      { filter: ['<=', ['get', 'rank'], 2] },
    )
    add('wardsFill', 'fill', 'wards', { 'fill-color': '#127f76', 'fill-opacity': 0.001 })
    add(
      'wardHover',
      'fill',
      'wards',
      { 'fill-color': '#008979', 'fill-opacity': 0.12 },
      {},
      { filter: ['==', ['get', 'key'], ''] },
    )
    add('wardsBorder', 'line', 'wards', {
      'line-width': 1.05,
      'line-color': '#81948d',
      'line-opacity': 0.68,
      'line-dasharray': [3, 3],
    })
    add('city', 'line', 'city', { 'line-width': 2, 'line-color': '#53766f', 'line-opacity': 0.85 })
    // In the roads view MRT1 is a landmark. Keep its track, stops and name
    // below the road casings, independently of the separate Metro view.
    add('road-metro', 'line', 'rail', {
      'line-width': zoom(8.77, 1.15, 10.48, 2.25, 12.82, 2.25, 15, 3.2),
      'line-color': roadInk.metro,
    }, round)
    add('road-stations', 'symbol', 'railStops', {}, {
      'icon-image': 'place-metro', 'icon-size': zoom(8, 0.45, 11, 0.56, 14, 0.74, 17, 0.86),
      'icon-padding': 2,
    })
    add('road-station-names', 'symbol', 'railStops', {
      'text-color': roadInk.metro, 'text-halo-color': roadInk.land, 'text-halo-width': 1.85,
    }, {
      ...txt, 'text-variable-anchor': ['top-left', 'bottom-right', 'top', 'bottom'],
      'text-radial-offset': 1.65, 'text-size': 11, 'text-padding': 3,
    }, { minzoom: 12 })
    const anchors = new Set(['Sài Gòn', 'Củ Chi', 'Thủ Dầu Một', 'Cần Giờ', 'Bà Rịa', 'Vũng Tàu', 'Côn Đảo', 'Bến Cát'])
    const towns = new Set(['Bàu Bàng', 'Tân Uyên', 'Dĩ An', 'Nhà Bè', 'Hóc Môn', 'Thủ Đức', 'Bình Chánh', 'Phú Mỹ', 'Long Sơn', 'Xuyên Mộc', 'Hiệp Phước', 'Dầu Tiếng', 'Ngãi Giao', 'Bình Châu', 'Hồ Tràm', 'Phú Giáo', 'Long Hải'])
    const places = d.wards.map(w => {
      const major = anchors.has(w.name)
      const min = major ? 7 : towns.has(w.name) ? 9 : 11
      return { type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: w.center! }, properties: { n: w.name, major, min } }
    })
    source('labels', fc(places))
    installRoadReview(m, [...places])
    add('scopeBg', 'fill', 'scope', { 'fill-color': '#04b698', 'fill-opacity': 0.08 })
    const chosen = ['==', ['get', 'selected'], true]
    const regional = ['in', ['get', 'key'], ['literal', ['VD2', 'QL1D', 'QL1N', 'QL13', 'QL22', 'QL50']]]
    add('axisEdge', 'line', 'axes', { 'line-color': 'white', 'line-width': ['case', chosen, 17, regional, 8, 5] }, round)
    add(
      'axis',
      'line',
      'axes',
      {
        'line-color': ['case', chosen, '#c06a0a', regional, '#174d8b', '#32769a'],
        'line-width': ['case', chosen, 13, regional, 5.5, 2.8],
      },
      round,
    )
    add('axisBand', 'line', 'axes', { 'line-color': '#ffd264', 'line-width': 10 }, round, { filter: chosen })
    add(
      'networkCase',
      'line',
      'lines',
      {
        'line-color': '#fff',
        'line-width': zoom(7, 1.85, 10, 3.6, 12, 5, 13, 3.7, 16, 5.2),
        'line-opacity': 0.77,
      },
      round,
      { 'source-layer': 'bus' },
    )
    add(
      'network',
      'line',
      'lines',
      {
        'line-width': laneWidth(false),
        'line-color': '#008778',
        'line-opacity': 0.62,
        'line-opacity-transition': { duration: 60 },
      },
      round,
      { 'source-layer': 'bus' },
    )
    const focusOpacity = ['case', ['boolean', ['feature-state', 'focus'], false], 1, 0]
    add(
      'highlightHalo',
      'line',
      'lines',
      { 'line-width': zoom(8, 5, 13, 8, 17, 10), 'line-color': 'white', 'line-opacity': focusOpacity },
      round,
      { 'source-layer': 'bus' },
    )
    add(
      'networkHighlight',
      'line',
      'lines',
      {
        'line-color': ['get', 'color'],
        'line-width': zoom(8, 3, 13, 5, 17, 7),
        'line-opacity': focusOpacity,
      },
      round,
      { 'source-layer': 'bus' },
    )
    add('sectionCase', 'line', 'section', { 'line-width': 9, 'line-color': 'white' }, round, {
      filter: ['==', ['geometry-type'], 'LineString'],
    })
    add('sectionLine', 'line', 'section', { 'line-width': 5.5, 'line-color': '#1559b0' }, round, {
      filter: ['==', ['geometry-type'], 'LineString'],
    })
    add(
      'sectionPoint',
      'circle',
      'section',
      {
        'circle-radius': 5.5,
        'circle-color': 'white',
        'circle-stroke-color': '#1559b0',
        'circle-stroke-width': 3,
      },
      {},
      { filter: ['==', ['geometry-type'], 'Point'] },
    )
    add(
      'activeHalo',
      'line',
      'focus',
      { 'line-width': zoom(8, 4, 13, 7, 17, 10), 'line-color': '#ffffff', 'line-opacity': 0.9 },
      round,
    )
    add(
      'activeLine',
      'line',
      'focus',
      { 'line-width': zoom(8, 2, 13, 4.3, 17, 7), 'line-color': ['get', 'color'] },
      round,
    )
    add(
      'arrows',
      'symbol',
      'focus',
      { 'text-color': 'white' },
      {
        'text-field': '➜',
        'symbol-placement': 'line',
        'symbol-spacing': 103,
        'text-size': 13,
        'text-keep-upright': false,
        'text-font': family,
        'text-allow-overlap': true,
      },
      { minzoom: 11 },
    )
    add('mask', 'fill', 'outside', { 'fill-color': '#f2f5f4', 'fill-opacity': 0.73 })
    add(
      'scopeLine',
      'line',
      'scope',
      { 'line-color': '#165b88', 'line-width': 2.5, 'line-dasharray': [4, 1.8] },
      round,
    )
    add('railCase', 'line', 'rail', { 'line-color': '#fff', 'line-width': 8 }, round)
    add('railLine', 'line', 'rail', { 'line-color': '#2256ab', 'line-width': 4.5 }, round)
    const polygon = ['==', ['geometry-type'], 'Polygon']
    add('road-location', 'line', 'roadLocation', {
      'line-color': roadInk.selection,
      'line-width': ['case', polygon, 2, 12],
      'line-opacity': ['case', polygon, 0.88, 0.38],
    }, round)
    add('walkCase', 'line', 'walk', { 'line-color': 'white', 'line-width': 8 }, round)
    add(
      'walkPath',
      'line',
      'walk',
      { 'line-color': '#ba4307', 'line-width': 4.3, 'line-dasharray': [1.3, 1.35] },
      round,
    )
    add('stopHalo', 'circle', 'stop', {
      'circle-color': '#fff',
      'circle-radius': zoom(9, 2.5, 12, 4, 15, 6),
      'circle-stroke-width': 1,
      'circle-stroke-color': '#357c91',
    })
    add('stops', 'circle', 'stop', {
      'circle-color': [
        'match',
        ['get', 'kind'],
        'metro',
        '#2453ae',
        'terminal',
        '#b4520e',
        'ferry',
        '#056e99',
        'other',
        '#60717a',
        '#00796e',
      ],
      'circle-radius': zoom(9, 1.6, 12, 2.7, 15, 4),
    })
    add('tickets', 'circle', 'volume', {
      'circle-color': [
        'step',
        ['get', 'v'],
        '#e1ac38',
        levels[0],
        '#f18332',
        levels[1],
        '#e64e26',
        levels[2],
        '#ac2436',
      ],
      'circle-stroke-color': 'white',
      'circle-stroke-width': 1,
      'circle-opacity': 0.88,
      'circle-radius': zoom(
        8,
        ['interpolate', ['linear'], ['get', 'v'], 0, 1, 500, 4],
        13,
        ['interpolate', ['linear'], ['get', 'v'], 0, 3.3, 330, 10, 1650, 18],
        17,
        ['interpolate', ['linear'], ['get', 'v'], 0, 6, 330, 16, 1650, 28],
      ),
    })
    for (const id of ['stops', 'stopHalo', 'tickets']) m.setFilter(id, ['!', ['has', 'point_count']])
    add('stopRings', 'circle', 'stop', {
      'circle-color': '#fff', 'circle-radius': zoom(9, 1.3, 12, 2.5, 15, 4, 18, 5.5),
      'circle-stroke-width': zoom(9, 1, 13, 1.65, 17, 2.2), 'circle-stroke-color': '#00776b',
    }, {}, { filter: ['!', ['has', 'point_count']] })
    for (const [prefix, src, color] of [
      ['ticket', 'volume', '#a64325'],
      ['stop', 'stop', '#176776'],
    ]) {
      const filter = ['has', 'point_count']
      add(
        prefix + 'Cluster',
        'circle',
        src,
        {
          'circle-color': color,
          'circle-radius': ['step', ['get', 'point_count'], 10.5, 10, 13, 100, 17],
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#fff',
        },
        {},
        { filter },
      )
      add(
        prefix + 'Number',
        'symbol',
        src,
        { 'text-color': '#fff' },
        {
          'text-field': ['get', 'point_count_abbreviated'],
          'text-font': ['Arial Bold'],
          'text-size': 10.5,
          'text-allow-overlap': true,
        },
        { filter },
      )
    }
    add(
      'roadNames',
      'symbol',
      'street',
      { 'text-color': '#6e7981', 'text-halo-width': 1.6, 'text-halo-color': '#fff' },
      { ...txt, 'symbol-placement': 'line', 'symbol-spacing': 360, 'text-size': 11 },
      { minzoom: 13 },
    )
    add('wardNames', 'symbol', 'labels', halo, {
      ...txt,
      'text-font': ['Arial Bold'],
      'text-size': zoom(8, 11.5, 12, 13.7, 16, 16),
      'text-padding': zoom(8, 26, 11, 20, 14, 10),
      'text-variable-anchor': ['center', 'top', 'bottom', 'left', 'right'],
      'text-radial-offset': 0.8,
    })
    const canvas = document.createElement('canvas')
    canvas.width = 80
    canvas.height = 42
    const ctx = canvas.getContext('2d')!
    ctx.beginPath()
    ctx.roundRect(2, 2, 76, 38, 9)
    ctx.fillStyle = '#ffFFff'
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = '#afbdc1'
    ctx.stroke()
    m.addImage('plate', ctx.getImageData(0, 0, 80, 42), {
      pixelRatio: 2,
      stretchX: [[14, 66]],
      stretchY: [[12, 30]],
    })
    installReviewLabels(m)
    installRings(m)
    installWaterbus(m)
    installMetroPlan(m)
    m.moveLayer('road-station-names')
    m.moveLayer('road-stations')
    // Show unmatched eBMS geometry even where a wider OSM road runs underneath.
    m.moveLayer('review-bus-local', 'review-bus')
    m.moveLayer('road-location', 'review-bus')
    const badgeLayout = {
      ...txt,
      'text-font': ['Arial Bold'],
      'text-field': ['get', 'key'],
      'symbol-placement': 'line',
      'symbol-spacing': 400,
      'text-rotation-alignment': 'viewport',
      'icon-rotation-alignment': 'viewport',
      'text-padding': 19,
      'icon-padding': 22,
      'text-size': 11.5,
      'icon-image': 'plate',
      'icon-text-fit': 'both',
      'icon-text-fit-padding': [4, 6, 4, 6],
    }
    add('badge', 'symbol', 'lines', { 'text-color': '#00655d' }, badgeLayout, {
      minzoom: 9,
      'source-layer': 'bus',
    })
    add(
      'focusedCode',
      'symbol',
      'focus',
      { 'text-color': ['get', 'color'] },
      { ...badgeLayout, 'symbol-spacing': 280 },
    )
    add(
      'axisTitle',
      'symbol',
      'axes',
      { 'text-color': '#814905' },
      {
        ...badgeLayout,
        'text-field': ['get', 'n'],
        'symbol-spacing': 440,
        'text-size': 12,
        'icon-padding': 8,
      },
      { filter: chosen },
    )
    add(
      'stopNames',
      'symbol',
      'stop',
      halo,
      {
        ...txt,
        'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
        'text-radial-offset': 1.8,
        'text-padding': 2,
        'text-size': 11.5,
      },
      { minzoom: 14.3 },
    )
    const markerLayout = {
      'icon-image': ['get', 'icon'],
      'symbol-sort-key': ['get', 'rank'],
      'icon-padding': 1.5,
    }
    add(
      'hubIcon',
      'symbol',
      'hubs',
      {
        ...halo,
        'text-color': ['case', ['==', ['get', 'kind'], 'metro'], '#204997', '#92431b'],
        'text-opacity': zoom(11.5, 0, 11.9, 1),
      },
      {
        ...markerLayout,
        'text-field': ['case', ['get', 'major'], ['get', 'n'], ''],
        'text-font': ['Arial Bold'],
        'text-size': 11.5,
        'text-optional': true,
        'text-radial-offset': 1.3,
        'text-max-width': 10,
        'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
        'text-padding': 6,
        'icon-size': zoom(9, 0.58, 12, 0.69, 15, 0.87),
        'icon-padding': zoom(9, 33, 11, 23, 13, 13, 16, 5),
      },
      { minzoom: 9, filter: ['step', ['zoom'], ['get', 'major'], 13.2, true] },
    )
    add(
      'stopIcon',
      'symbol',
      'stop',
      {},
      {
        ...markerLayout,
        'icon-size': zoom(10, 0.57, 13, 0.68, 16, 0.83),
      },
      {
        filter: [
          'all',
          ['!', ['has', 'point_count']],
          ['step', ['zoom'], ['!=', ['get', 'kind'], 'bus'], 13, true],
        ],
      },
    )
    add('station', 'circle', 'railStops', {
      'circle-radius': 6.2,
      'circle-color': 'white',
      'circle-stroke-color': '#2256ab',
      'circle-stroke-width': 3,
    })
    add(
      'stationName',
      'symbol',
      'railStops',
      { ...halo, 'text-color': '#123e80', 'text-halo-width': 2.3 },
      {
        ...txt,
        'text-font': ['Arial Bold'],
        'text-size': 12,
        'text-variable-anchor': ['left', 'right', 'bottom', 'top'],
        'text-radial-offset': 1.65,
        'text-padding': 1,
      },
    )
    // Keep both ends inside a narrow viewport. All stations remain selectable.
    add('stationGuide', 'symbol', 'railStops', { ...halo, 'text-color': '#1d3347', 'text-halo-color': '#fff' }, {
      ...txt, 'text-font': ['Arial Bold'], 'text-size': 12,
      'text-anchor': ['get', 'side'], 'text-radial-offset': 0.95, 'text-padding': 4,
    }, { filter: ['get', 'guide'], maxzoom: 11.5 })
    add(
      'metroIcon',
      'symbol',
      'railStops',
      {},
      {
        'icon-image': 'place-metro',
        'icon-size': zoom(9, 0.62, 12, 0.73, 16, 0.94),
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-padding': 1,
      },
      { minzoom: 10.3 },
    )
    add('routeEnds', 'circle', 'routeEnds', {
      'circle-color': 'white', 'circle-radius': 5.5, 'circle-stroke-width': 2.3, 'circle-stroke-color': '#23394a',
    })
    add('routeEndNames', 'symbol', 'routeEnds', { ...halo, 'text-color': '#172f43', 'text-halo-color': '#fff', 'text-halo-width': 2.4 }, {
      ...txt, 'text-font': ['Arial Bold'], 'text-size': zoom(9, 11, 12, 12, 13, 13), 'text-max-width': 7,
      'text-variable-anchor': ['bottom', 'top', 'bottom-left', 'top-right', 'left', 'right'],
      'text-radial-offset': 1.1, 'text-padding': 6,
    })
    for (const key of ['walkCase', 'walkPath']) m.setFilter(key, ['==', ['geometry-type'], 'LineString'])
    add(
      'walkEnd',
      'symbol',
      'walk',
      {},
      {
        'icon-image': ['get', 'icon'],
        'icon-size': 0.96,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    )
    add('walkGate', 'circle', 'walk', {
      'circle-color': '#ba4307',
      'circle-radius': 6,
      'circle-stroke-width': 2.5,
      'circle-stroke-color': 'white',
    })
    m.setFilter('walkEnd', ['==', ['get', 'role'], 'destination'])
    m.setFilter('walkGate', ['==', ['get', 'role'], 'gate'])
    for (const src of ['gate', 'destination'])
      add(
        src + 'Label',
        'symbol',
        'walk',
        { ...halo, 'text-color': src === 'gate' ? '#a13401' : '#00493d', 'text-halo-width': 2.4 },
        {
          ...txt,
          'text-size': 12,
          'text-font': ['Arial Bold'],
          'text-variable-anchor': ['top', 'bottom', 'right', 'left'],
          'text-radial-offset': src === 'gate' ? 1.25 : 1.8,
          'text-padding': 4,
        },
        { filter: ['==', ['get', 'role'], src] },
      )
    add('markerGlow', 'circle', 'pin', {
      'circle-radius': 17,
      'circle-color': '#1559aa',
      'circle-opacity': 0.2,
    })
    add('marker', 'circle', 'pin', {
      'circle-radius': 7,
      'circle-color': '#134b9b',
      'circle-stroke-color': 'white',
      'circle-stroke-width': 3,
    })
    add(
      'pinIcon',
      'symbol',
      'pin',
      {},
      {
        'icon-image': ['get', 'icon'],
        'icon-size': 1.02,
        'icon-allow-overlap': true,
      },
      { filter: ['has', 'icon'] },
    )
    const flags = {
      feature: { draggable: true, coordinates: { draggable: true, midpoints: true, deletable: true } },
    }
    const styles = {
      fillColor: '#00a891' as const,
      fillOpacity: 0.12,
      outlineColor: '#1666af' as const,
      outlineWidth: 2,
    }
    this.draw = new TerraDraw({
      adapter: new TerraDrawMapLibreGLAdapter({ map: m }),
      modes: [
        new TerraDrawPolygonMode({ styles }),
        new TerraDrawRectangleMode({ styles, drawInteraction: 'click-move-or-drag' }),
        new TerraDrawCircleMode({ styles, drawInteraction: 'click-move-or-drag', segments: 80 }),
        new TerraDrawSelectMode({ flags: { polygon: flags, rectangle: flags, circle: flags } }),
      ],
    })
    this.draw.start()
    this.draw.on('finish', (id) => {
      if (!this.tool || this.tool === 'edit') return
      const f = this.draw!.getSnapshotFeature(id)
      if (!f) return
      this.floating = true
      setTimeout(() => {
        this.floating = false
      }, 350)
      setTimeout(() => this.onShape(f.geometry as Geometry), 0)
    })
    this.appearance = createCartography(m)
    this.ready = true
    this.details()
    this.onReady()
  }
  toolChange(mode: Drawing, scope?: Scope) {
    if (mode) this.busPopup?.remove()
    if (!this.draw) return
    this.draw.setMode('static')
    this.draw.clear()
    this.tool = mode
    this.hideTip()
    if (mode === 'edit' && scope) {
      const id = this.draw.getFeatureId()
      const result = this.draw.addFeatures([
        {
          type: 'Feature',
          id,
          geometry: structuredClone(scope.geometry) as any,
          properties: { mode: 'polygon' },
        },
      ])
      if (result[0].valid) {
        this.draw.setMode('select')
        this.draw.selectFeature(id)
      } else console.error('Vùng không hợp lệ', result[0])
    } else if (mode) this.draw.setMode(mode)
    if (mode) this.map.getCanvas().style.cursor = 'crosshair'
  }
  applyEdit() {
    const f = this.draw?.getSnapshot().find((x) => x.geometry.type === 'Polygon')
    if (f) this.onShape(f.geometry as Geometry)
  }
  show(key: string, v: boolean) {
    if (this.shown.get(key) === v) return
    this.shown.set(key, v)
    this.map.setLayoutProperty(key, 'visibility', v ? 'visible' : 'none')
  }
  update(sel: Selection, view: View, layers: Visibility, palette: ColorMode, pinned = '',
    review?: { active: boolean; data?: ReviewData },
    voyager?: Voyager,
  ) {
    const multi = palette !== 'single'
    if (!this.ready) return
    const m = this.map,
      { mode, scope, route } = sel,
      { variants } = view
    const before = this.session
    const same = view === this.lastView
    const priorMetro = this.lastView?.metro
    this.pinned = ''
    if (this.hovering) this.hover()
    this.session = sel
    this.lastView = view
    const wardMode = mode === 'wards' && !scope && !route
    const roadMode = mode === 'roads' && !route
    const reviewActive = roadMode && !scope && !!review?.active
    const layoutChanged = this.reviewActive !== reviewActive
    // The road overview uses the whole viewport. Resize before computing
    // camera bounds so a subsequent ResizeObserver event cannot stop the fit.
    if (layoutChanged) m.resize()
    const hasReview = reviewActive && !!review?.data
    const useReviewRoads = hasReview && layers.roads
    const useReviewBuses = hasReview && layers.network
    if (!useReviewBuses || this.mainOnly !== layers.mainOnly) this.busPopup?.remove()
    this.mainOnly = layers.mainOnly
    const ringOverview = roadMode && !scope && !!review?.data && layers.roads
    if (review?.data && review.data !== this.reviewData) {
      setReviewData(m, review.data)
      this.reviewData = review.data
    }
    if (this.reviewActive !== reviewActive) {
      if (reviewActive) this.data('rail', this.railLine())
      if (reviewActive) m.addControl(this.reviewScale, 'bottom-right')
      else m.removeControl(this.reviewScale)
      if (reviewActive && !m.getSource('dongNai')) installDongNai(m)
    }
    const minimal = layers.minimal
    if (layoutChanged || minimal !== this.minimal) {
      this.appearance(minimal)
      m.setPaintProperty('network', 'line-width', laneWidth(minimal))
      if (reviewActive && !minimal) {
        m.setPaintProperty('ground', 'background-color', roadInk.outside)
        m.setPaintProperty('city', 'line-color', roadInk.muted)
        m.setPaintProperty('city', 'line-opacity', 0.5)
        m.setPaintProperty('city', 'line-width', zoom(8.77, 1.1, 10.48, 0.7))
        m.setPaintProperty('terrain', 'fill-color', ['match', ['get', 'kind'], 'park', roadInk.park, roadInk.water])
        m.setPaintProperty('zone', 'fill-color', roadInk.land)
        m.setPaintProperty('substreet', 'line-opacity', 0.74)
      }
      this.minimal = minimal
    }
    this.reviewActive = reviewActive
    this.show('road-location', reviewActive)
    if (reviewActive) m.setFilter('road-location', layers.roads ? null : ['==', ['geometry-type'], 'Polygon'])
    const overview = transportOverview(sel)
    const currentMetro = overview && layers.metroLine
    const plan = overview && layers.metroPlan.year ? layers.metroPlan : undefined
    if (plan !== this.shownPlan) {
      this.shownPlan = plan
      this.facilityPopup?.remove()
      this.data('metro-plan', plan ? planFeatures(plan) : fc([]))
    }
    for (const id of ['plan-case', ...planLayers])
      this.show(id, !!plan && (layers.labels || (id !== 'plan-names' && id !== 'plan-codes')))
    const hideMetro = overview && !currentMetro
    if (hideMetro !== this.hideExistingMetro) {
      this.hideExistingMetro = hideMetro
      this.facilityPopup?.remove()
    }
    this.show('road-metro', currentMetro && (reviewActive || !layers.network))
    this.show('road-stations', currentMetro && (roadMode || !layers.stops))
    this.show('road-station-names', currentMetro && layers.labels && (roadMode || !layers.stops))
    if (currentMetro) {
      const shift = reviewActive && layers.roads ? railOffset : [0, 0]
      m.setPaintProperty('road-metro', 'line-translate', shift)
      m.setPaintProperty('road-stations', 'icon-translate', shift)
      m.setPaintProperty('road-station-names', 'text-translate', shift)
    }
    for (const id of ringLayers) {
      const label = id === 'ring-badges' || id === 'ring-planned-name' || id === 'ring-south-name'
      this.show(id, ringOverview && (!label || layers.labels) &&
        (reviewActive || !['ring-outer', 'ring-road','ring-case','ring-south-name'].includes(id)))
    }
    this.show('ring-stats', ringOverview && !reviewActive)
    this.show('ring-lit', useReviewRoads && useReviewBuses)
    showRoadReview(m, useReviewRoads, reviewActive, useReviewBuses, layers.labels, layers.mainOnly)
    const showWater = overview && layers.waterbus.length > 0
    const useStopLayer = mode === 'network' && layers.stops
    const waterState = showWater ? JSON.stringify([layers.waterbus, useStopLayer]) : ''
    if (waterState !== this.waterState) {
      this.waterState = waterState
      this.facilityPopup?.remove()
      this.data('waterbus', showWater ? waterFeatures(this.store, layers.waterbus, useStopLayer) : fc([]))
    }
    for (const key of ['water-case', ...waterLayers])
      this.show(key, showWater && (key === 'water-codes' ? layers.labels && (roadMode || layers.codes)
        : key !== 'water-names' || layers.labels))
    for (const id of ['axisEdge', 'axis', 'axisBand']) this.show(id, !reviewActive)
    const metro = view.metro
    const showV = layers.volume && !route && !metro
    const showS = layers.stops && (!roadMode || !!scope)
    const showRoutes = layers.network && !reviewActive
    const background =
      !metro && (!!route || wardMode || (roadMode && !scope) || (showV && (!scope || sel.tab === 'tickets')))
    const soft = background || showV || !!metro || showS
    this.show('network', showRoutes)
    this.show('networkHighlight', showRoutes && !route)
    this.show('highlightHalo', showRoutes && !route)
    this.show('networkCase', showRoutes && !soft)
    this.hovering = ''
    m.setPaintProperty('networkHighlight', 'line-color', ['get', 'color'])
    m.setPaintProperty('activeLine', 'line-color', multi ? ['get', 'color'] : '#00776b')
    m.setPaintProperty('badge', 'text-color', multi ? ['get', 'color'] : '#00655d')
    m.setPaintProperty('badge', 'text-opacity', 1)
    m.setPaintProperty('badge', 'icon-opacity', 1)
    const connections = minimal && metro && palette === 'group'
    m.setPaintProperty('network', 'line-color', connections ? '#94b6b8' : background ? '#6e9295' : multi ? routePaint : '#008475')
    this.networkOpacity = metro
      ? metro.walk
        ? 0.4
        : 0.63
      : route?.code
        ? 0.09
        : showS
          ? sel.pointKind === 'metro' || sel.pointKind === 'ferry'
            ? 0.86
            : 0.34
          : scope && sel.tab !== 'tickets'
            ? 0.87
            : soft
              ? 0.29
              : 0.86
    if (minimal && !soft && palette === 'group') this.networkOpacity = 0.68
    if (minimal && metro) this.networkOpacity = metro.walk ? 0.17 : 0.41
    m.setPaintProperty('network', 'line-opacity', this.networkOpacity)
    const codes = metro?.walk
      ? this.store.s.get(metro.walk.stop)!.routes.filter((c) => metro.current?.codes.has(c))
      : view.visible.map((r) => r.code)
    m.setPaintProperty('hubIcon', 'text-opacity', layers.labels ? zoom(11.5, 0, 11.9, 1) : 0)
    this.show('hubIcon', layers.hubs && !roadMode && !showS && !showV && !metro && !route && !sel.filter)
    const state = reviewActive ? JSON.stringify([layers.facilities, layers.labels]) : ''
    if (this.facilityState !== state) {
      this.facilityState = state
      this.facilityPopup?.remove()
      this.hideTip()
      showFacilities(m, reviewActive ? layers.facilities : undefined, layers.labels)
    }
    for (const id of ['railLine', 'railCase', 'station', 'stationName', 'metroIcon'])
      this.show(id, !!metro && (id !== 'stationName' || layers.labels))
    this.show('stationGuide', !!metro && minimal && layers.labels)
    if (metro && !priorMetro) this.data('rail', this.railLine())
    if (!same && (metro || before?.mode === 'metro')) {
      const w = metro?.walk
      const gate = w?.exit ? 'Lối ra ' + w.exit : 'Lối ra ga'
      if (priorMetro?.walk !== w) m.setFilter('stopNames', ['!=', ['get', 'key'], w?.stop ?? -1])
      if (priorMetro?.walk !== w)
        this.data(
          'walk',
          fc(
            w
              ? [
                  ft(line(w.path)),
                  ft(pt(w.path[0]), { n: gate, role: 'gate' }),
                  ft(pt(w.path.at(-1)!), {
                    n: this.store.s.get(w.stop)!.name + ' · ' + num(w.m) + ' m',
                    key: w.stop,
                    role: 'destination',
                    icon: 'place-' + stopKind(this.store.s.get(w.stop)!),
                  }),
                ]
              : [],
          ),
        )
    }
    if (metro) {
      const selected = ['==', ['get', 'key'], sel.station ?? -1]
      m.setPaintProperty('station', 'circle-radius', ['case', selected, 8.5, minimal ? 4.6 : 5])
      m.setPaintProperty('station', 'circle-color', minimal ? ['case', selected, '#2256ab', '#fff'] : '#fff')
    }
    this.grouped = palette === 'group' && !background
    this.strands.configure(
      this.grouped ? 'g' : palette === 'routes' && !background ? 'p' : 's',
      overview ? codes.filter(code => code !== service && !(hideMetro && code === 'MRT1'))
        : route || codes.length === this.store.data.routes.length ? null : codes,
    )
    const alignmentChanged = this.centerline !== layers.centerline
    this.centerline = layers.centerline
    if ((!same && (route || before?.route)) || (route && alignmentChanged)) this.drawFocus()
    if (!same && route) this.data('routeEnds', routeEnds(view))
    if (!same && !(metro && priorMetro)) {
      this.data(
        'axes',
        fc(
          (roadMode ? (scope ? [scope] : this.store.mainRoads) : []).map((a) =>
            ft(a.geometry, { key: a.id, selected: !!scope, n: a.name.split(' · ')[0] }),
          ),
        ),
      )
      this.data('scope', fc(scope && !roadMode ? [ft(scope.geometry)] : []))
      const mask: Geometry = {
        type: 'Polygon',
        coordinates: [
          [
            [93, 0],
            [93, 32],
            [125, 32],
            [125, 0],
            [93, 0],
          ],
        ],
      }
      if (scope && !roadMode) {
        const g = scope.geometry
        if (g.type === 'Polygon') mask.coordinates.push(g.coordinates[0])
        else if (g.type === 'MultiPolygon') mask.coordinates.push(...g.coordinates.map((p) => p[0]))
      }
      this.data('outside', fc(mask.coordinates.length > 1 ? [ft(mask)] : []))
    }
    const stopKey = route
      ? variants[0].key
      : metro
        ? 'metro-' + sel.station + '-' + metro.limit
        : sel.pointKind
          ? (scope?.id || 'all') + '-' + sel.pointKind
          : scope || (hideMetro ? 'no-current-metro' : 'all')
    if (showS && this.lastStops !== stopKey) {
      this.lastStops = stopKey
      this.data('stop', fc([...new Set(view.stops)].filter(s => !hideMetro || stopKind(s) !== 'metro').map(pointFeature)))
    }
    if (showV && this.lastVolume !== (scope || 'all')) {
      this.lastVolume = scope || 'all'
      this.data(
        'volume',
        fc(view.tickets.map((t) => ft(pt(t.xy), { key: t.id, n: t.name, v: dailyAverage(t.total) }))),
      )
    }
    this.show('mask', !this.tool)
    this.show('scopeBg', !this.tool)
    this.show('scopeLine', !this.tool)
    this.show('wardsBorder', layers.wards || wardMode)
    voyager?.display(layers.roads, layers.labels && !reviewActive, !wardMode)
    this.show('wardNames', (!voyager || wardMode) && layers.labels && (!metro || !!metro.current) && !reviewActive)
    m.setFilter('wardNames', minimal && !wardMode
      ? ['step', ['zoom'], ['get', 'major'], 9, ['<=', ['get', 'min'], 9], route ? 14 : 12, true]
      : null)
    this.show('roadNames', !voyager && layers.labels && layers.roads && !useReviewRoads)
    this.pinned = showRoutes && !route ? pinned : ''
    this.show('badge', showRoutes && !route && layers.codes)
    this.show('focusedCode', !!route && layers.codes)
    this.show('axisTitle', !!scope && roadMode)
    if (this.pinned !== this.badgeFilter) {
      m.setFilter('badge', this.pinned ? ['==', ['get', 'key'], this.pinned] : null)
      this.badgeFilter = this.pinned
    }
    if (this.pinned) this.hover(this.pinned)
    this.show('substreet', reviewActive ? (useReviewRoads || useReviewBuses) && !layers.mainOnly : layers.roads)
    for (const l of ['streetEdge', 'street', 'principal']) this.show(l, layers.roads && !reviewActive)
    for (const l of ['ticketCluster', 'ticketNumber', 'tickets']) this.show(l, showV)
    const rings = minimal && showS && (!!route || !!metro)
    for (const l of ['stopCluster', 'stopNumber']) this.show(l, showS)
    for (const l of ['stopHalo', 'stops', 'stopIcon']) this.show(l, showS && !rings)
    this.show('stopNames', showS && layers.labels && !(minimal && metro?.walk))
    this.show('stopRings', rings)
    if (rings) {
      m.setPaintProperty('stopRings', 'circle-stroke-color', route && multi ? route.color : '#00776b')
      m.setPaintProperty('stopRings', 'circle-stroke-opacity', metro?.walk ? 0.45 : 1)
    }
    this.show('routeEnds', rings && !!route)
    this.show('routeEndNames', rings && !!route && layers.labels)
    if (
      sel.pointKind &&
      sel.pointKind !== before?.pointKind &&
      ['metro', 'ferry', 'other'].includes(sel.pointKind) &&
      view.stops.length
    ) {
      this.fit({ type: 'MultiPoint', coordinates: view.stops.map((s) => s.xy) })
    } else if (
      metro &&
      (sel !== before || this.firstLoad) &&
      (before?.mode !== 'metro' ||
        before?.route ||
        !sel.station ||
        sel.station !== before?.station ||
        sel.walkingTo !== before?.walkingTo ||
        sel.limit !== before?.limit)
    )
      this.fitMetro(metro)
    else if (route && (route !== before?.route || sel.dir !== before?.dir))
      this.fit({ type: 'MultiLineString', coordinates: variants.map((v) => v.coords) })
    else if (scope && scope !== before?.scope && mode !== 'area') this.fit(scope.geometry)
    else if ((layoutChanged || mode !== before?.mode) && !scope && !route) {
      if (roadMode) this.roadHome(this.firstLoad ? 0 : 480)
      else if (!this.firstLoad) this.home(layoutChanged ? 0 : 480)
    }
    this.firstLoad = false
  }
  markSection(section?: Corridor) {
    if (!this.ready) return
    this.data('section', fc(section ? [ft(line(section.path)), ft(pt(section.xy))] : []))
    this.hover()
    if (section) this.map.easeTo({ center: section.center, zoom: section.zoom, duration: 320 })
  }
  pin(item?: Pick, fly = false) {
    if (!this.ready) return
    const xy =
      item?.kind === 'ticket'
        ? this.store.t[item.id]?.xy
        : item?.kind === 'stop'
          ? this.store.s.get(item.id)?.xy
          : null
    const st = item?.kind === 'stop' ? this.store.s.get(item.id) : undefined
    this.data(
      'pin',
      fc(
        xy
          ? [
              ft(pt(xy), {
                key: item!.id,
                kind: item!.kind,
                ...(st ? { icon: 'place-' + stopKind(st) } : {}),
              }),
            ]
          : [],
      ),
    )
    if (xy && fly) this.map.easeTo({ center: xy, zoom: Math.max(15, this.map.getZoom()), duration: 490 })
  }
  private badgeFilter = ''
  hover(c?: string) {
    if (this.pinned) c = this.pinned
    if (!this.ready || this.session?.route) return
    if (this.hovering === (c || '')) return
    const old = this.hovering
    const next = c && this.store.r.has(c) ? c : ''
    if (old) this.map.removeFeatureState({ source: 'lines', sourceLayer: 'bus', id: old }, 'focus')
    this.hovering = next
    if (next) this.map.setFeatureState({ source: 'lines', sourceLayer: 'bus', id: next }, { focus: true })
    if (!!old === !!next) return
    this.map.setPaintProperty('network', 'line-opacity', next ? 0.08 : this.networkOpacity)
    this.map.setPaintProperty('networkCase', 'line-opacity', next ? 0.1 : 0.77)
    for (const key of ['text-opacity', 'icon-opacity'])
      this.map.setPaintProperty('badge', key, next && !this.pinned?.length ? 0.28 : 1)
  }
  fitMetro(metro: NonNullable<View['metro']>, duration = 460) {
    const station = metro.current?.station
    const coords = station
      ? [station.xy, ...(metro.walk ? metro.walk.path : metro.walks.flatMap((w) => w.path))]
      : metro.stations.map((a) => a.station.xy)
    const { clientWidth: w, clientHeight: h } = this.map.getContainer()
    const small = w < 560
    // Keep the destination label clear of the zoom controls on narrow screens.
    const walkLabel = small && this.minimal && metro.walk ? Math.min(66, w * 0.2) : 0
    this.map.fitBounds(bounds({ type: 'MultiPoint', coordinates: coords }) as LngLatBoundsLike, {
      padding: {
        top: Math.min(h * 0.38, small ? 78 : 100),
        bottom: Math.min(h * 0.29, small ? (this.minimal ? 76 : 60) : 84),
        left: small ? Math.max(44, walkLabel) : 110,
        right: small ? Math.max(72, walkLabel + 52) : 112,
      },
      maxZoom: metro.walk ? 17.7 : 16.1,
      duration,
    })
  }
  fit(g: Geometry, bottom = 78) {
    const small = this.map.getContainer().offsetWidth < 560
    const compactRoute = this.minimal && small && this.session?.route
    this.map.fitBounds(bounds(g) as LngLatBoundsLike, {
      padding: {
        top: small ? 68 : 95,
        bottom: small ? 48 : bottom,
        left: compactRoute ? 54 : small ? 24 : 58,
        right: compactRoute ? 58 : small ? 45 : 65,
      },
      maxZoom: 15,
      duration: 450,
    })
  }
  locateRoad(geometry?:Geometry) {
    if (!this.ready) return
    this.data('roadLocation',fc(geometry ? [ft(geometry)] : []))
    if (geometry) this.fit(geometry)
  }
  home(duration = 480) {
    this.map.easeTo({
      center: HOME,
      zoom: this.map.getContainer().offsetWidth < 600 ? 10.45 : 10.85,
      duration,
    })
  }
  roadHome(duration = 480, region: keyof typeof roadViews = 'Hai vành đai') {
    this.map.resize()
    const { clientWidth, clientHeight } = this.map.getContainer()
    const mobile = clientWidth < 560
    const side = mobile ? 22 : 64
    const rings = region === 'Hai vành đai'
    const top = Math.min(clientHeight * 0.22, mobile ? 70 : rings ? 52 : 94)
    const bottom = Math.min(clientHeight * 0.24, mobile ? 96 : rings ? 46 : 105)
    this.map.fitBounds(roadViews[region], {
      padding: { top, bottom, left: side, right: side }, duration, linear: true,
    })
  }
  destroy() {
    this.busPopup?.remove()
    clearTimeout(this.fitTimer)
    this.resize.disconnect()
    this.draw?.stop()
    cancelAnimationFrame(this.pointerFrame)
    this.context.destroy()
    this.map.remove()
    this.strands.destroy()
  }
}
