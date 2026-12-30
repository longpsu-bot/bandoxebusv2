import { type Overlay, type Tag, overlayKeys, overlayNames, tags, isStreet, loadStreet } from './context'
import { Potential, ContextLegend, overlayIcons, useCatalog, together } from './context-ui'
import { hues } from './context-map'
import { installVoyager, localBasemapKey, preferVoyager, saveBasemapPreference, type Voyager } from './voyager'
import { createRoot } from 'react-dom/client'
import { useState, useMemo, useEffect, useRef, Fragment } from 'react'
import {
  TrainFront,
  Pin,
  PinOff,
  Network,
  Route as LineIcon,
  MapPinned,
  ChartNoAxesCombined,
  Waypoints,
  Database,
  Search,
  Layers,
  Scan,
  ChevronDown,
  ZoomIn,
  ZoomOut,
  Maximize2,
  House,
  Plus,
  Minus,
  MapPin,
  BusFront,
  ChevronRight,
  ChevronLeft,
  Download,
  FileSpreadsheet,
  FileJson,
  ArrowLeft,
  X,
  GripVertical,
  PanelRightClose,
  PanelRightOpen,
  Info,
  SquareDashed,
  Hexagon,
  CircleDashed,
  Pencil,
  Trash2,
  Check,
  ArrowDownUp,
  ArrowUp,
  ArrowDown,
  SlidersHorizontal,
  Ticket as TicketIcon,
  Clock3,
  Building2,
  Navigation,
  Map as MapIcon,
  ChartColumn,
  LoaderCircle,
  TriangleAlert,
  MousePointer2,
  Focus,
  Globe2,
  CornerDownLeft,
} from 'lucide-react'
import type { Geometry } from 'geojson'
import {
  Store,
  Selection,
  Visibility,
  Item,
  Mode,
  Scope,
  View,
  Route,
  Ticket,
  Stop,
  StopKind,
  stopLabels,
  stopKind,
  activeBusStop,
  num,
  formatDaily,
  dailyAverage,
  levels,
  sum,
  stopCount,
  category,
  order,
  norm,
  nameOf,
  exportView,
} from './model'
import { PointIcon, StopIcon } from './points'
import { Atlas, Drawing, Pick, type ColorMode, type Corridor } from './map'
import { loadRoadReview, roadViews, type ReviewData } from './corridor-map'
import { RoadReviewLegend, RoadViews } from './corridor-review'
import { defaultFacilities, facilityLayers, type FacilityKey, type FacilitySelection } from './road-facilities'
import { FacilityPicker, FacilityRows } from './facility-menu'
import { mainRoadIndex, roadSearchResults } from './road-search'
import '@fontsource/be-vietnam-pro/400.css'
import '@fontsource/be-vietnam-pro/500.css'
import '@fontsource/be-vietnam-pro/600.css'
import '@fontsource/be-vietnam-pro/700.css'
import './style.css'
import './context.css'
import { MetroPanel, exportMetro } from './metro'
import { waterCodes, transportOverview, waterPath } from './waterbus'
import { WaterKey, WaterPicker, WaterRow } from './waterbus-controls'
import { defaultPlan, planLines, type PlanState, type Year } from './metro-plans'
import { PlanKey, PlanPicker, PlanRows } from './metro-plan-controls'

const root = createRoot(document.getElementById('root')!)
const menus = [
  ['network', 'Toàn mạng', Network],
  ['wards', 'Địa bàn', MapPinned],
  ['volume', 'Trạm & vé', ChartColumn],
  ['roads', 'Trục đường & Bến bãi', Waypoints],
  ['metro', 'Metro và Buýt', TrainFront],
] as const
const tools = [
  ['polygon', 'Đa giác', Hexagon],
  ['rectangle', 'Hình chữ nhật', SquareDashed],
  ['circle', 'Hình tròn', CircleDashed],
] as const
const defaults = (mode: Mode): Selection => ({
  mode,
  dir: -1,
  tab:
    mode === 'metro'
      ? 'stops'
      : mode === 'wards'
        ? 'wards'
        : mode === 'volume'
          ? 'tickets'
          : mode === 'roads'
            ? 'roads'
            : 'routes',
  filter: '',
})
const layersFor = (s: Selection): Visibility => ({
  waterbus: waterCodes,
  metroPlan: defaultPlan(),
  minimal: true,
  wards: s.mode === 'wards',
  labels: true,
  codes: false,
  roads: true,
  network: !s.route,
  centerline: true,
  stops: !!s.route || s.tab === 'stops',
  hubs: !s.route && s.mode === 'network',
  facilities: defaultFacilities(),
  metroLine: true,
  mainOnly: true,
  volume:
    !s.route &&
    (s.tab === 'tickets' || (s.mode === 'roads' && !!s.scope) || (!!s.scope && s.tab === 'routes')),
})
const labels: Record<string, string> = {
  routes: 'Tuyến',
  stops: 'Trạm',
  tickets: 'Sản lượng',
  wards: 'Địa bàn',
  roads: 'Trục đường',
}
const symbols = {
  ...overlayIcons,
  route: BusFront,
  stop: MapPin,
  ticket: TicketIcon,
  ward: MapPinned,
  road: Waypoints,
}
const iconSize = 17

const period = '01/10 – 30/11/2026'
const displayTitle = (s: Selection) =>
  s.route
    ? 'Tuyến ' + s.route.code
    : s.scope
      ? nameOf(s.scope)
      : s.mode === 'network'
        ? 'Toàn mạng lưới'
        : s.mode === 'wards'
          ? 'Phường, xã & đặc khu'
          : s.mode === 'volume'
            ? 'Trạm & sản lượng'
            : 'Trục đường chính'
const colors = {
  group: ['Gộp tuyến', 'Bấm vào đoạn chung để xem các tuyến.'],
  routes: ['Tách song song', 'Mỗi tuyến một màu để so sánh.'],
  single: ['Một màu', 'Dùng màu xanh cho mọi tuyến.'],
} as const
const step = 40
const modeFromHash = (): Mode => location.hash === '#metro' ? 'metro' : location.hash === '#roads' ? 'roads' : 'network'
function App({ db }: { db: Store }) {
  const container = useRef<HTMLDivElement>(null),
    atlas = useRef<Atlas | null>(null),
    query = useRef<HTMLInputElement>(null)
  const [sel, set] = useState(() => defaults(modeFromHash())),
    [back, setBack] = useState<Selection[]>([])
  const [ready, setReady] = useState(false),
    [fatal, setFatal] = useState(false)
  const [cartoKey, setCartoKey] = useState('')
  const [cartoEnabled, setCartoEnabled] = useState(preferVoyager)
  const [voyager, setVoyager] = useState<Voyager>()
  const [layers, setLayers] = useState(layersFor(sel)),
    [popup, setPopup] = useState(''),
    [tool, setTool] = useState<Drawing>('')
  const [busy, setBusy] = useState(''),
    [msg, setMsg] = useState(''),
    timer = useRef(0),
    seq = useRef(0)
  const [chosen, choose] = useState<Pick>(),
    [junction, junctionSet] = useState<Corridor>()
  const returnSection = useRef<Corridor | undefined>(undefined)
  const [q, search] = useState(''),
    [focus, setFocus] = useState(0),
    [filter, find] = useState(''),
    [page, setPage] = useState(0)
  const [sort, sortBy] = useState(''),
    [hidden, collapse] = useState(false),
    [width, setWidth] = useState(0)
  const [mobile, setMobile] = useState(false)
  const [palette, colorMode] = useState<ColorMode>('group')
  const multi = palette !== 'single'
  const { route, mode, scope, tab, dir } = sel
  const isRoad = mode === 'roads' && !route
  const [roadReview, setRoadReview] = useState(true)
  const [reviewData, setReviewData] = useState<ReviewData>()
  const [reviewError, setReviewError] = useState(false)
  const [reviewAttempt, retryReview] = useState(0)
  const reviewActive = isRoad && !scope && roadReview
  const [facilityEdit, editFacilities] = useState<FacilityKey>()
  const overview = transportOverview(sel)
  const changePlan = (metroPlan: PlanState) => setLayers(prev => ({ ...prev, metroPlan, metroLine: false }))
  const openPlan = (year: Year) => {
    editFacilities(undefined)
    setPopup('metro' + year)
  }
  const planMenu = popup === 'metro2030' ? 2030 : popup === 'metro2035' ? 2035 : undefined
  const lastWater = useRef(waterCodes)
  const openWater = () => { editFacilities(undefined); setPopup('water') }
  const changeWater = (waterbus: string[]) => {
    lastWater.current = waterbus.length ? waterbus : waterCodes
    setLayers(prev => ({ ...prev, waterbus }))
  }
  const toggleWater = () => {
    if (layers.waterbus.length) lastWater.current = layers.waterbus
    const waterbus = layers.waterbus.length ? [] : lastWater.current
    setLayers(prev => ({ ...prev, waterbus }))
  }
  const transportKey = overview ? <>
    <PlanKey value={layers.metroPlan} open={openPlan} />
    <WaterKey enabled={layers.waterbus} open={openWater} toggle={toggleWater} />
  </> : null
  function setFacilitySelection(key: FacilityKey, selection: FacilitySelection) {
    setLayers(prev => ({ ...prev, facilities: { ...prev.facilities, [key]: selection } }))
  }
  function toggleRoadBuses() {
    keep('')
    setLayers(prev => ({ ...prev, roads: prev.roads || prev.network, network: !prev.network }))
  }
  function toggleRoadLabels() {
    setLayers(prev => ({ ...prev, labels: !prev.labels }))
  }
  const axisIndex = useMemo(() => reviewActive && reviewData
    ? mainRoadIndex(reviewData, db.data.wards) : undefined, [reviewActive, reviewData, db])
  useEffect(() => {
    if (!isRoad || reviewData) return
    const request = new AbortController()
    setReviewError(false)
    loadRoadReview(request.signal)
      .then(setReviewData)
      .catch(() => { if (!request.signal.aborted) setReviewError(true) })
    return () => request.abort()
  }, [isRoad, reviewData, reviewAttempt])
  function zoomRegion(region: keyof typeof roadViews) {
    clearDetail()
    clearLocation()
    setPopup('')
    setMobile(false)
    atlas.current?.roadHome(480, region)
  }
  function changeRoadView(next: boolean) {
    clearDetail()
    clearLocation()
    setMobile(false)
    collapse(false)
    setRoadReview(next)
    find('')
    setPage(0)
    setPopup('')
    setLayers(old => ({ ...layersFor(sel), minimal: old.minimal, waterbus: old.waterbus,
      metroPlan: old.metroPlan, metroLine: old.metroLine }))
  }
  const view = useMemo(() => db.view(sel), [db, sel])
  const types = useMemo(() => {
    const counts = new Map<StopKind, number>()
    for (const s of view.allStops) {
      const k = stopKind(s)
      counts.set(k, (counts.get(k) || 0) + 1)
    }
    return (Object.keys(stopLabels) as StopKind[])
      .filter((k) => counts.has(k))
      .map((k) => ({ kind: k, n: counts.get(k)! }))
  }, [view.allStops])
  const pointLegend = layers.stops
    ? types.filter((t) => (sel.pointKind ? t.kind === sel.pointKind : t.kind !== 'other'))
    : overview && !isRoad && !layers.volume
      ? types.filter((t) => (t.kind === 'metro' && layers.metroLine) || (t.kind === 'terminal' && layers.hubs))
      : []
  const [pinned, keep] = useState('')
  const [active, setActive] = useState<Overlay[]>([])
  const [tag, setTag] = useState<Tag>('all')
  const place = useRef<Item | undefined>(undefined)
  const [submitted, submit] = useState('')
  const { indexes, errors: catalogErrors, waiting } = useCatalog(db, popup === 'search', reviewActive ? 'road' : tag, q, tab === 'roads' && !reviewActive)
  const errors = reviewActive ? catalogErrors.filter(k => k === 'road') : catalogErrors
  const toggleOverlay = (key: Overlay) => {
    if (mode === 'area' && tab === 'routes' && !active.length)
      setLayers((prev) => ({ ...prev, volume: false }))
    setActive((old) => (old.includes(key) ? old.filter((k) => k !== key) : [...old, key]))
  }
  useEffect(() => {
    if (ready)
      atlas.current?.context.set(active, (k) => {
        setActive((prev) => prev.filter((x) => x !== k))
        notify('Chưa tải được lớp ' + overlayNames[k].toLowerCase() + '. Hãy thử lại.')
      })
  }, [active, ready])
  const results = useMemo(() => {
    if (!norm(q)) return []
    if (reviewActive) return roadSearchResults(db, q, (query) => {
      const axes = axisIndex?.search(query) ?? []
      return layers.mainOnly ? axes : [...axes, ...(indexes.road?.(query) ?? [])]
    })
    const found = together(db, q, tag, indexes)
    if (!view.metro || (tag !== 'all' && tag !== 'stop')) return found
    const stations = view.metro.stations
      .map((a) => a.station)
      .filter((s) => norm(s.name).includes(norm(q)) || norm(s.ref) === norm(q))
    return [
      ...stations.map((s): Item => ({
        kind: 'stop',
        id: s.id,
        title: s.name,
        subtitle: 'Metro số 1 · Xem trạm và tuyến buýt',
        xy: s.xy,
      })),
      ...found.filter((v) => v.kind !== 'stop' || !stations.some((s) => v.id === s.id)),
    ].slice(0, 15)
  }, [q, db, view.metro, tag, indexes, reviewActive, layers.mainOnly, axisIndex])
  useEffect(() => {
    const target = mode === 'metro' || mode === 'roads' ? '#' + mode : ''
    if (location.hash !== target)
      window.history.replaceState(null, '', location.pathname + location.search + target)
  }, [mode])
  useEffect(() => {
    const onHash = () => home(modeFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const notify = (t: string) => {
    setMsg(t)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMsg(''), 4800)
  }
  const clearDetail = () => {
    keep('')
    choose(undefined)
    junctionSet(undefined)
    atlas.current?.context.close()
    atlas.current?.pin()
  }
  function cancel() {
    seq.current++
    setTool('')
    setBusy('')
    atlas.current?.toolChange('')
  }
  function go(next: Selection, history: 'push' | 'reset' | 'stay' | 'back' = 'push') {
    if (history !== 'stay') returnSection.current = history === 'push' && next.route ? junction : undefined
    cancel()
    atlas.current?.locateRoad()
    clearDetail()
    setPopup('')
    setTag('all')
    search('')
    find('')
    sortBy('')
    setPage(0)
    collapse(false)
    setMobile(false)
    setBack((old) =>
      history === 'stay'
        ? old
        : history === 'back'
          ? old.slice(0, -1)
          : history === 'reset'
            ? []
            : [...old.slice(-5), sel],
    )
    set(next)
    setLayers((old) => ({
      ...layersFor(next),
      ...(next.mode === 'area' && active.length ? { volume: false } : {}),
      centerline: old.centerline,
      waterbus: old.waterbus,
      metroPlan: old.metroPlan,
      metroLine: old.metroLine,
      codes: old.codes,
      minimal: old.minimal,
    }))
  }
  function home(m: Mode) {
    go(defaults(m), 'reset')
    if (m === 'roads') {
      setRoadReview(true)
      if (reviewActive) atlas.current?.roadHome()
    } else if (m !== 'metro') atlas.current?.home()
  }
  function metroChange(values: Partial<Selection>) {
    cancel()
    clearDetail()
    collapse(false)
    setPopup('')
    setTag('all')
    search('')
    if (values.walkingTo || values.station || values.tab === 'stops') setMobile(false)
    set({ ...sel, ...values })
    if (values.walkingTo) setLayers({ ...layers, stops: true })
  }
  function previous() {
    const last = back.at(-1) ?? defaults(mode === 'area' ? 'network' : mode)
    const segment = returnSection.current
    go(last, 'back')
    if (segment) {
      junctionSet(segment)
      return
    }
    if (last.scope) atlas.current?.fit(last.scope.geometry)
    else if (last.mode === 'roads' && !last.route && roadReview) atlas.current?.roadHome()
    else if (!last.route && last.mode !== 'metro') atlas.current?.home()
  }
  function switchTab(t: string) {
    const next = { ...sel, tab: t, filter: '', pointKind: undefined }
    set(next)
    setLayers({
      ...layers,
      stops: t === 'stops' || !!route,
      volume: t === 'tickets' || (!route && !!scope && t === 'routes' && !(mode === 'area' && active.length)),
    })
    setPage(0)
    find('')
    sortBy('')
    clearDetail()
  }
  async function pick(v: Pick, fly = true) {
    if (v.kind === 'road' && isStreet(v.id)) {
      const id = ++seq.current
      setPopup('')
      setBusy('Đang mở đường…')
      try {
        const w = await loadStreet(v.id, db)
        if (id === seq.current) go({ ...defaults('roads'), scope: w, tab: 'routes' })
      } catch {
        if (id === seq.current) {
          setBusy('')
          notify('Chưa tải được đoạn đường. Hãy thử lại.')
        }
      }
      return
    }
    if (
      v.kind === 'station' ||
      (mode === 'metro' && !route && v.kind === 'stop' && db.s.get(v.id)?.routes.includes('MRT1'))
    ) {
      metroChange({ station: v.id, walkingTo: undefined, tab: 'stops' })
      return
    }
    if (v.kind === 'stop' && view.metro?.walks.some((w) => w.stop === v.id)) {
      metroChange({ walkingTo: v.id, tab: 'stops' })
      return
    }
    if (v.kind === 'route') {
      const r = db.r.get(v.id)
      const tc = r?.code === '08' && /^(?:tuyen)?0?8tc$/.test(norm(q).replaceAll(' ', ''))
      const di = tc ? r!.variants.findIndex((v) => v.raw === '08_TC') : (v.dir ?? 0)
      if (r && (r !== route || tc))
        go({
          ...sel,
          route: r,
          scope: undefined,
          dir: Math.max(0, di),
          tab: 'stops',
          filter: '',
          pointKind: undefined,
        })
      else clearDetail()
    } else if (v.kind === 'ward' || v.kind === 'road') {
      const w = v.kind === 'road' ? db.roads.find((a) => a.id === v.id)! : db.w.get(v.id)!
      const m = v.kind === 'road' ? 'roads' : 'wards'
      go({ ...defaults(m), scope: w, tab: 'routes' })
    } else {
      setPopup('')
      setTag('all')
      search('')
      junctionSet(undefined)
      choose(v)
      atlas.current?.pin(v, fly)
      setMobile(false)
      if (v.kind === 'ticket' && !route && !scope) setLayers((l) => ({ ...l, volume: true }))
    }
  }
  function pickAt(values: Pick[]) {
    setPopup('')
    if (!values.length) {
      clearDetail()
      return
    }
    pick(values[0], false)
  }
  function changeTool(t: Drawing) {
    clearDetail()
    setPopup('')
    setTool(t)
    setMobile(false)
    atlas.current?.toolChange(t, scope)
  }
  async function area(g: Geometry) {
    const id = ++seq.current
    setBusy('Đang tính trong vùng…')
    try {
      const { calculate } = await import('./spatial')
      const s: Scope = await calculate(g, db.data)
      if (id !== seq.current) return
      const bus = (code: string) => code !== 'MRT1' && code !== 'SWB1'
      s.busRoutes = Object.keys(s.km).filter(bus).length
      s.busStops = s.stopIds!.filter((i) => activeBusStop(db.s.get(i)!)).length
      s.geometry = g
      s.name = 'Vùng đã chọn'
      s.id = 'drawn'
      s.total = sum(s.ticketIds.map((i) => db.t[i]))
      go({ ...defaults('area'), scope: s }, mode === 'area' ? 'stay' : 'push')
    } catch {
      if (id === seq.current) {
        cancel()
        notify('Không tính được vùng này. Hãy vẽ lại một vùng khép kín, không tự cắt.')
      }
    }
  }
  useEffect(() => {
    let a: Atlas
    try {
      a = new Atlas(container.current!, db)
    } catch {
      setFatal(true)
      return
    }
    atlas.current = a
    a.onReady = () => setReady(true)
    a.onFail = () => setFatal(true)
    return () => a.destroy()
  }, [db])
  useEffect(() => {
    const request = new AbortController()
    localBasemapKey(request.signal).then(setCartoKey).catch(() => {})
    return () => request.abort()
  }, [])
  useEffect(() => {
    const a = atlas.current
    if (!a || !ready || !cartoKey || !cartoEnabled) return
    const request = new AbortController()
    let installed: Voyager | undefined
    const fallback = () => {
      if (request.signal.aborted) return
      setCartoEnabled(false)
      notify('Không tải được CARTO Voyager. Đã chuyển về nền bản đồ cục bộ.')
    }
    a.onVoyagerError = fallback
    installVoyager(a.map, cartoKey, request.signal).then(result => {
      installed = result
      setVoyager(result)
    }).catch(fallback)
    return () => {
      request.abort()
      a.onVoyagerError = () => {}
      if (a.map.style) installed?.remove()
      setVoyager(undefined)
    }
  }, [ready, cartoKey, cartoEnabled])
  useEffect(() => {
    const a = atlas.current
    if (!a) return
    a.onPick = pickAt
    a.onSection = (s) => {
      clearDetail()
      setPopup('')
      collapse(false)
      junctionSet(s)
    }
    a.onShape = area
  }, [sel, view, layers, ready, tool, back, palette, active, reviewActive])
  useEffect(() => {
    const a = atlas.current
    if (a && ready) {
      a.update(sel, view, layers, palette, pinned, {
        active: reviewActive, data: reviewData,
      }, voyager)
      if (place.current) {
        a.context.locate(place.current)
        place.current = undefined
      }
    }
  }, [sel, view, layers, ready, tool, back, palette, pinned, reviewActive, reviewData, voyager])
  useEffect(() => {
    if (ready) atlas.current?.markSection(junction)
  }, [junction, ready])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (tool) cancel()
        else if (popup) {
          setPopup('')
          query.current?.blur()
        } else if (pinned) keep('')
        else if (chosen || junction) clearDetail()
        else if (reviewActive && q) clearLocation()
        else if (view.metro?.walk) metroChange({ walkingTo: undefined })
        else if (view.metro?.current) metroChange({ station: undefined, tab: 'stops' })
        else if (route || scope) previous()
      }
      if (e.key === '/' && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault()
        query.current?.focus()
      }
    }
    function outside(e: PointerEvent) {
      if (!(e.target as HTMLElement).closest('[data-menu]')) setPopup('')
    }
    window.addEventListener('keydown', key)
    window.addEventListener('pointerdown', outside)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('pointerdown', outside)
    }
  })
  const trigger = (id: string) => setPopup(popup === id ? '' : id)
  const exportNow = async (fmt: string) => {
    setPopup('')
    setBusy('Đang xuất dữ liệu…')
    try {
      if (view.metro) await exportMetro(fmt, db, view.metro)
      else await exportView(fmt, sel, view)
    } catch {
      notify('Chưa xuất được tệp. Hãy thử lại.')
    } finally {
      setBusy('')
    }
  }
  const st = chosen?.kind === 'stop' ? db.s.get(chosen.id) : undefined
  const tk: Ticket | undefined = chosen?.kind === 'ticket' ? db.t[chosen.id] : undefined
  const trip = route?.variants[dir]
  const roadSearch = tab === 'roads' && !!norm(filter)
  const title = roadSearch ? 'Tìm đường' : displayTitle(sel)
  const sets: Record<string, any[]> = {
    routes: view.visible,
    stops: view.stops,
    tickets: view.tickets,
    wards: db.data.wards,
    roads: db.mainRoads,
  }
  const tabs = route
    ? ['stops']
    : scope
      ? ['routes', 'stops', 'tickets']
      : mode === 'wards'
        ? ['wards']
        : mode === 'roads'
          ? ['roads']
          : mode === 'volume'
            ? ['tickets', 'stops']
            : ['routes', 'stops', 'tickets']
  const stats: (string | number)[][] = route
    ? [
        [num(trip?.km || 0, 3), 'km'],
        [view.stops.length, 'Điểm dừng'],
        [trip?.wards?.length || 0, 'Địa bàn'],
      ]
    : sel.pointKind && tab === 'stops'
      ? [
          [num(view.stops.length), stopLabels[sel.pointKind]],
          [view.served.length, 'Tuyến phục vụ'],
          [num(view.allStops.length), 'Tổng điểm dừng'],
        ]
      : !scope && mode === 'wards'
        ? [
            [113, 'Phường'],
            [54, 'Xã'],
            [1, 'Đặc khu'],
          ]
        : !scope && isRoad
          ? [
              [30, 'Trục đường'],
              [931, 'Vị trí vé'],
              [17, 'Cần rà soát'],
            ]
          : isRoad
            ? [
                [view.routes.length, 'Tuyến'],
                [view.tickets.length, 'Vị trí vé'],
                [formatDaily(view.total), 'Lượt vé/ngày'],
              ]
            : [
                [view.routes.length, 'Tuyến'],
                ...(scope ? [[view.served.length, 'Có trạm']] : []),
                [num(view.stops.length), 'Điểm dừng'],
                [formatDaily(view.total), 'Lượt vé/ngày'],
              ]
  const table = useMemo(() => {
    let a = sets[tab].map((v, i) => {
      const id = v.code || v.id
      if (tab === 'routes') {
        const r: Route = v
        const details = scope
          ? num(scope.km[id], 2) +
            ' km' +
            (isRoad ? ' dọc trục' : view.serving.has(id) ? ' · Có trạm' : ' · Chỉ đi qua')
          : category(r)
        const count = scope
          ? isRoad
            ? scope.km[id]
            : view.stops.filter((s) => s.routes.includes(r.code)).length
          : stopCount(r)
        return {
          id,
          k: 'route',
          code: r.code,
          title: r.name,
          sub: details,
          value: count,
          extra: r.org + (r.code === '08' ? ' 08_TC 8TC 08TC 8 TC' : ''),
          x: i,
        }
      }
      if (tab === 'stops') {
        const s: Stop = v
        return {
          id,
          k: 'stop',
          code: '',
          title: s.name,
          sub: [s.street, db.ward(s.ward)].filter(Boolean).join(' · '),
          value: s.routes.length,
          extra: s.ref + ' ' + s.routes.join(' ') + ' ' + s.facility + ' ' + stopLabels[stopKind(s)],
          x: i,
        }
      }
      if (tab === 'tickets') {
        const t: Ticket = v
        return {
          id,
          k: 'ticket',
          code: '',
          title: t.name,
          sub: db.ward(t.ward) + ' · ' + Object.keys(t.parts).length + ' mã tuyến',
          value: t.total,
          extra: '',
          x: i,
        }
      }
      const a: Scope = v
      return {
        id,
        k: tab === 'wards' ? 'ward' : 'road',
        code: '',
        title: nameOf(a),
        sub:
          (tab === 'wards' ? num(a.stopIds!.length) + ' điểm dừng' : num(a.ticketIds.length) + ' vị trí') +
          ' · ' +
          formatDaily(a.total) +
          ' vé/ngày',
        value: Object.keys(a.km).length,
        extra: a.id,
        x: i,
      }
    })
    if (filter) a = a.filter((r) => norm([r.code, r.title, r.sub, r.extra].join(' ')).includes(norm(filter)))
    if (tab === 'roads' && norm(filter).length >= 2 && indexes.road) {
      const matches = indexes.road(filter, Infinity)
      a.push(
        ...matches.map(({ item }, i) => ({
          id: item.id,
          k: 'road',
          code: '',
          title: item.title,
          sub: item.subtitle,
          value: item.count!,
          extra: '',
          x: i,
        })),
      )
    }
    const s = sort || (tab === 'tickets' ? '-value' : '')
    if (s)
      a.sort(
        (x, y) =>
          (s.includes('value') ? x.value - y.value : order(x.code || x.title, y.code || y.title)) *
          (s[0] === '-' ? -1 : 1),
      )
    return a
  }, [sel, view, filter, sort, indexes.road])
  const shownStats = roadSearch
    ? [
        [num(table.length), 'Kết quả'],
        [num(table.filter((r) => r.value > 0).length), 'Có tuyến'],
        [num(table.filter((r) => !r.value).length), 'Chưa có tuyến'],
      ]
    : stats
  const pageCount = Math.ceil(table.length / step)
  const sortOn = (k: string) => {
    sortBy(sort === k ? '-' + k : sort === '-' + k ? k : k === 'value' ? '-value' : k)
    setPage(0)
  }
  const sortIcon = (k: string) => {
    const s = sort || (tab === 'tickets' ? '-value' : '')
    return s === k ? <ArrowUp /> : s === '-' + k ? <ArrowDown /> : <ArrowDownUp />
  }
  const cut = table.slice(page * step, page * step + step)
  const maxTotal = Math.max(1, ...view.tickets.map((t) => t.total))
  function clearLocation() {
    seq.current++
    setBusy('')
    atlas.current?.locateRoad()
    search('')
    setFocus(0)
  }
  async function locateResult(item:Item) {
    clearDetail()
    setPopup('')
    const id = String(item.id)
    if (id.startsWith('view:')) {
      zoomRegion(id.slice(5) as keyof typeof roadViews)
      search(item.title)
      return
    }
    const request = ++seq.current
    search(item.title)
    try {
      if (id.startsWith('axis:')) {
        const geometry = axisIndex?.geometries.get(id)
        if (!geometry) throw new Error()
        atlas.current?.locateRoad(geometry)
        return
      }
      const target = item.kind === 'ward' ? db.w.get(id) :
        isStreet(id) ? await loadStreet(id,db) : db.roads.find(r=>r.id===id)
      if (request !== seq.current) return
      if (!target) throw new Error()
      atlas.current?.locateRoad(target.geometry)
    } catch {
      if (request === seq.current) notify('Chưa định vị được kết quả này.')
    }
  }
  const selectResult = (item: Item) => {
    query.current?.blur()
    if (reviewActive) {
      void locateResult(item)
      return
    }
    if (item.kind === 'school' || item.kind === 'residential' || item.kind === 'apartment') {
      const key = item.kind
      place.current = item
      go(defaults('network'), 'reset')
      setActive((prev) => (prev.includes(key) ? prev : [...prev, key]))
      return
    }
    pick(item)
  }
  useEffect(() => {
    if (!submitted) return
    if (submitted !== q || popup !== 'search') {
      submit('')
      return
    }
    if (!waiting) {
      submit('')
      if (results[0]) selectResult(results[0])
    }
  }, [q, popup, waiting, submitted, results])
  function resizeStart(e: React.PointerEvent) {
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    function move(e: Event) {
      setWidth(Math.min(innerWidth * 0.55, Math.max(356, innerWidth - (e as PointerEvent).clientX)))
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('lostpointercapture', () => el.removeEventListener('pointermove', move), {
      once: true,
    })
  }
  const ink = (code: string) => (multi ? db.r.get(code)?.color || '#006e64' : '#006e64')
  const tagStyle = (code: string) => ({
    color: ink(code),
    backgroundColor: ink(code) + '15',
    boxShadow: 'inset 3px 0 ' + ink(code),
  })
  const marker = (id: string) => {
    if (!id || !(junction || (isRoad && scope))) return null
    const on = pinned === id
    const label = on ? 'Bỏ ghim tuyến ' + id : 'Ghim tuyến ' + id + ' trên bản đồ'
    return (
      <button
        className="pinRoute"
        title={label}
        aria-label={label}
        aria-pressed={on}
        style={on ? { color: '#fff', backgroundColor: db.r.get(id)?.color } : undefined}
        onClick={() => {
          if (!layers.network) setLayers((prev) => ({ ...prev, network: true }))
          keep(on ? '' : id)
        }}
      >
        {on ? <PinOff size={15} /> : <Pin size={15} />}
      </button>
    )
  }
  const tip = (code: string) => {
    if (code) atlas.current?.hover(code)
  }
  return (
    <div
      className={'app' + (hidden ? ' collapsed' : '') + (mobile ? ' mobile' : '') + (reviewActive ? ' reviewing-roads' : '')}
      style={width ? ({ '--panel': width + 'px' } as any) : undefined}
    >
      <header>
        <button className="brand" onClick={() => home('network')}>
          <img src="/bus.svg" alt="" />
          Buýt TP.HCM
        </button>
        <nav>
          {menus.map(([key, text, Icon]) => (
            <button key={key} className={mode === key ? 'active' : ''} onClick={() => home(key)}>
              <Icon />
              {text}
            </button>
          ))}
        </nav>
        {reviewActive && (
          <div data-menu className="colorPicker">
            <button className="sourceBtn" aria-label="Xem khu vực" aria-expanded={popup === 'regions'}
              onClick={() => trigger('regions')}>
              <MapPinned />
              <span>Xem khu vực</span>
              <ChevronDown size={16} />
            </button>
            {popup === 'regions' && (
              <div className="drop colorDrop" role="group" aria-label="Khu vực bản đồ">
                {(Object.keys(roadViews) as (keyof typeof roadViews)[]).map(region => (
                  <button key={region} onClick={() => zoomRegion(region)}>
                    <MapIcon /><span>{region}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <div data-menu className="colorPicker" hidden={reviewActive}>
          <button
            className="sourceBtn"
            aria-label={'Cách hiển thị tuyến · ' + colors[palette][0]}
            aria-expanded={popup === 'colors'}
            onClick={() => trigger('colors')}
          >
            <i className={palette === 'group' ? 'autoMark' : multi ? 'palette' : 'swatch'} />{' '}
            <span>{colors[palette][0]}</span>
            <ChevronDown size={16} />
          </button>
          {popup === 'colors' && (
            <div className="drop colorDrop" role="group" aria-label="Cách hiển thị tuyến">
              {(Object.keys(colors) as ColorMode[]).map((c) => (
                <button
                  key={c}
                  aria-pressed={palette === c}
                  data-color={c}
                  onClick={() => {
                    colorMode(c)
                    setPopup('')
                  }}
                >
                  <i className={c === 'group' ? 'autoMark' : c === 'routes' ? 'palette' : 'swatch'} />
                  <span>
                    {colors[c][0]}
                    <small>{colors[c][1]}</small>
                  </span>
                  {palette === c && <Check size={15} />}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>
      <main>
        <section className="mapbox" aria-label="Bản đồ tương tác">
          <div ref={container} className="mapHost" />
          {fatal ? (
            <div className="fatal">
              <TriangleAlert /> Không mở được bản đồ. Hãy kiểm tra WebGL trên Chrome hoặc Edge.
            </div>
          ) : (
            !ready && (
              <div className="loading">
                <LoaderCircle /> Đang dựng bản đồ…
              </div>
            )
          )}
          <div className="toolbar">
            <div className="search floating" data-menu>
              <Search />
              <input
                aria-label={reviewActive ? 'Tìm đường, khu vực, xã, phường' : 'Tìm tuyến, trạm, địa bàn, trục đường'}
                placeholder={
                  reviewActive ? 'Tìm đường, khu vực, xã, phường…' :
                    view.metro ? 'Tìm ga metro, tuyến buýt, trạm…' : 'Tìm đường, tuyến, trạm, trường học…'
                }
                ref={query}
                value={q}
                onFocus={() => setPopup('search')}
                onChange={(e) => {
                  if (reviewActive) clearLocation()
                  search(e.target.value)
                  document.querySelector('.results')?.scrollTo(0, 0)
                  setPopup('search')
                  setFocus(0)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (waiting && !view.metro && focus === 0 && results[0]?.kind !== 'route') submit(q)
                    else if (results[focus]) selectResult(results[focus])
                  }
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault()
                    const n = Math.max(
                      0,
                      Math.min(results.length - 1, focus + (e.key === 'ArrowDown' ? 1 : -1)),
                    )
                    setFocus(n)
                    document.getElementById('result' + n)?.scrollIntoView({ block: 'nearest' })
                  }
                }}
              />
              {q ? (
                <button
                  aria-label="Xóa tìm kiếm"
                  onClick={() => {
                    setTag('all')
                    if (reviewActive) clearLocation()
                    else search('')
                    query.current?.focus()
                  }}
                >
                  <X />
                </button>
              ) : (
                <kbd>/</kbd>
              )}
              {popup === 'search' && (!reviewActive || !!q) && (
                <div className="drop results">
                  {!reviewActive && <div className="searchTags" role="group" aria-label="Loại kết quả">
                    {(Object.keys(tags) as Tag[]).map((k) => (
                      <button
                        key={k}
                        data-tag={k}
                        aria-pressed={tag === k}
                        onClick={() => {
                          submit('')
                          setTag(k)
                          setFocus(0)
                          query.current?.focus()
                          document.querySelector('.results')?.scrollTo(0, 0)
                        }}
                      >
                        {tags[k]}
                      </button>
                    ))}
                  </div>}
                  {q && waiting && results.length > 0 && (
                    <small className="searchStatus" role="status">
                      Đang tìm thêm kết quả…
                    </small>
                  )}
                  {errors.length > 0 && (
                    <small className="searchStatus">
                      Chưa tải được {errors.map((k) => tags[k as Tag]).join(', ')}. Mở lại ô tìm kiếm để thử
                      lại.
                    </small>
                  )}
                  {!q && tag !== 'all' ? (
                    <p>Nhập tên hoặc mã để tìm trong nhóm {tags[tag].toLowerCase()}.</p>
                  ) : !q ? (
                    <>
                      <label>Tra cứu nhanh</label>
                      {['Hoàng Diệu', '61-3', 'Bến Thành', 'Điện Biên Phủ'].map((x) => (
                        <button
                          key={x}
                          onClick={() => {
                            search(x)
                            setFocus(0)
                            query.current?.focus()
                          }}
                        >
                          <Search />
                          {x}
                        </button>
                      ))}
                    </>
                  ) : results.length ? (
                    results.map((v, i) => {
                      const I = symbols[v.kind]
                      return (
                        <button
                          className={i === focus ? 'highlight' : ''}
                          key={i}
                          data-kind={v.kind}
                          id={'result' + i}
                          onClick={() => selectResult(v)}
                        >
                          {v.kind === 'stop' ? <StopIcon stop={db.s.get(Number(v.id))!} size={23} /> : <I />}
                          <span>
                            <b>
                              {v.kind === 'route' ? 'Tuyến ' : ''}
                              {v.title}
                            </b>
                            <small>{v.subtitle}</small>
                          </span>
                        </button>
                      )
                    })
                  ) : (
                    <p>{waiting ? 'Đang tìm…' : 'Không tìm thấy kết quả.'}</p>
                  )}
                </div>
              )}
            </div>
            <div className="toolSlot" data-menu>
              <button
                className={'floating areaBtn ' + (tool || mode === 'area' ? 'enabled' : '')}
                disabled={!ready}
                onClick={() => trigger('draw')}
                title="Khoanh vùng"
              >
                <Scan />
                <span>Khoanh vùng</span>
                <ChevronDown />
              </button>
              {popup === 'draw' && (
                <div className="drop tools">
                  {tools.map(([key, text, I]) => (
                    <button key={key} onClick={() => changeTool(key)}>
                      <I />
                      {text}
                    </button>
                  ))}
                  {mode === 'area' && (
                    <>
                      <button onClick={() => changeTool('edit')}>
                        <Pencil />
                        Sửa vùng
                      </button>
                      <button onClick={() => home('network')}>
                        <Trash2 />
                        Xóa vùng
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
            <div data-menu className="toolSlot layerSlot">
              <button
                className="floating layerBtn"
                title="Lớp bản đồ"
                aria-label="Lớp bản đồ"
                onClick={() => { editFacilities(undefined); trigger('layers') }}
              >
                <Layers />
                <span>Lớp bản đồ</span>
              </button>
              {overview && planMenu && <PlanPicker value={layers.metroPlan} year={planMenu}
                back={() => setPopup('layers')} change={changePlan} focus={(year, code) => {
                  setPopup('')
                  const coordinates = planLines(year).filter(l => !code || l.code === code).flatMap(l => l.paths)
                  atlas.current?.fit({ type: 'MultiLineString', coordinates }, 135)
                }} />}
              {overview && popup === 'water' && <WaterPicker enabled={layers.waterbus} change={changeWater}
                back={() => setPopup('layers')} focus={code => {
                  setPopup('')
                  atlas.current?.fit({ type: 'LineString', coordinates: waterPath(db, code) }, 122)
                }} />}
              {popup === 'layers' && (reviewActive && facilityEdit ? (
                <div className="drop tools layerDrop roadLayerMenu" key={facilityEdit}>
                  <FacilityPicker source={facilityEdit} layers={layers.facilities} change={setFacilitySelection}
                    back={() => editFacilities(undefined)} />
                </div>
              ) : (
                <div className={'drop tools layerDrop' + (reviewActive ? ' roadLayerMenu' : '')} key="layers">
                  <label>Lớp bản đồ</label>
                  {reviewActive && <FacilityRows layers={layers.facilities} change={setFacilitySelection} open={editFacilities} />}
                  {overview && <PlanRows value={layers.metroPlan} change={changePlan} open={openPlan}
                    current={layers.metroLine} toggleCurrent={() => setLayers(prev => ({
                      ...prev, metroLine: !prev.metroLine, metroPlan: { ...prev.metroPlan, year: undefined },
                    }))} />}
                  {(reviewActive || overview) && <label className="extraLayers">Giao thông và nền bản đồ</label>}
                  {overview && <WaterRow enabled={layers.waterbus} open={openWater} toggle={toggleWater} />}
                  {cartoKey && (
                    <button data-layer="voyager" aria-pressed={cartoEnabled} onClick={() => {
                      saveBasemapPreference(!cartoEnabled)
                      setCartoEnabled(!cartoEnabled)
                    }}>
                      Nền CARTO Voyager
                      <i className={cartoEnabled ? 'checked' : ''} />
                    </button>
                  )}
                  {Object.entries({
                    network: reviewActive ? 'Trục có lộ trình xe buýt' : route ? 'Hiện các tuyến khác' : 'Mạng tuyến',
                    ...(!reviewActive ? { stops: 'Điểm dừng', volume: 'Vị trí ghi nhận vé', codes: 'Nhãn mã tuyến' } : {}),
                    ...(mode === 'network' && !route && !layers.stops && !layers.volume && !sel.filter
                      ? { hubs: 'Bến xe' }
                      : {}),
                    wards: 'Ranh phường, xã',
                    roads: reviewActive ? 'Trục đường' : 'Đường giao thông',
                    labels: reviewActive ? 'Nhãn bản đồ' : 'Tên địa danh',
                    ...(route && !['MRT1', 'SWB1'].includes(route.code)
                      ? { centerline: 'Bám tim đường' }
                      : {}),
                    minimal: 'Nét vẽ tối giản',
                  }).map(([k, v]) => (
                    <button
                      key={k}
                      data-layer={k}
                      aria-pressed={!!layers[k as keyof Visibility]}
                      disabled={
                        (k === 'volume' && (!!route || !!view.metro)) ||
                        ((k === 'network' || k === 'stops') && !!view.metro && !sel.station) ||
                        (k === 'stops' && isRoad && !scope) ||
                        (k === 'wards' && mode === 'wards' && !scope)
                      }
                      onClick={() => {
                        if (reviewActive && k === 'network') return toggleRoadBuses()
                        if (reviewActive && k === 'labels') return toggleRoadLabels()
                        if (k === 'network') keep('')
                        setLayers({ ...layers, [k]: !layers[k as keyof Visibility] })
                      }}
                    >
                      {v}
                      <i className={layers[k as keyof Visibility] ? 'checked' : ''} />
                    </button>
                  ))}
                  {reviewActive && <button onClick={() => changeRoadView(false)}>
                    <ChartColumn />Thống kê theo trục
                  </button>}
                  <label className="extraLayers">Dân cư và trường học</label>
                  {overlayKeys.map((key) => {
                    const Icon = overlayIcons[key]
                    return (
                      <button
                        key={key}
                        data-layer={key}
                        aria-pressed={active.includes(key)}
                        onClick={() => toggleOverlay(key)}
                      >
                        <Icon size={17} style={{ color: hues[key] }} />
                        {overlayNames[key]}
                        <i className={active.includes(key) ? 'checked' : ''} />
                      </button>
                    )
                  })}
                  <button
                    className="resetLayers"
                    onClick={() => {
                      keep('')
                      setLayers(layersFor(sel))
                      setActive([])
                    }}
                  >
                    Đặt lại các lớp
                  </button>
                </div>
              ))}
            </div>
          </div>
          {tool && (
            <div className="drawTip floating">
              <span>
                {tool === 'edit'
                  ? 'Kéo các đỉnh để sửa vùng'
                  : tool === 'polygon'
                    ? 'Chọn các đỉnh rồi bấm lại điểm đầu'
                    : tool === 'circle'
                      ? 'Chọn tâm, sau đó chọn bán kính'
                      : 'Chọn hai góc đối diện'}
              </span>
              {tool === 'edit' && <button onClick={() => atlas.current?.applyEdit()}>Áp dụng</button>}
              <button onClick={cancel} aria-label="Hủy vẽ">
                <X />
              </button>
            </div>
          )}
          {mode === 'area' && !tool && (
            <div className="drawTip floating">
              <button onClick={() => changeTool('edit')}>
                <Pencil /> Sửa vùng
              </button>
              <button onClick={() => home('network')}>
                <Trash2 /> Xóa vùng
              </button>
            </div>
          )}
          {busy || msg ? <div className="toast">{busy || msg}</div> : null}
          {reviewActive && reviewError && (
            <button className="toast" onClick={() => retryReview(reviewAttempt + 1)}>Tải lại dữ liệu đường</button>
          )}
          <div className="controls">
            <div className="floating">
              <button title="Phóng to" onClick={() => atlas.current?.map.zoomIn()}>
                <Plus />
              </button>
              <button title="Thu nhỏ" onClick={() => atlas.current?.map.zoomOut()}>
                <Minus />
              </button>
            </div>
            <div className="floating">
              <button
                title={view.metro ? 'Xem toàn tuyến metro' : 'Về trung tâm'}
                onClick={() =>
                  view.metro
                    ? metroChange({ station: undefined, walkingTo: undefined, tab: 'stops' })
                    : reviewActive ? zoomRegion('Trung tâm TP.HCM') : atlas.current?.home()
                }
              >
                <House />
              </button>
              <button
                title={reviewActive ? 'Xem toàn vùng đất liền' : 'Xem toàn bộ phạm vi'}
                onClick={() => {
                  const a = atlas.current
                  if (!a) return
                  if (view.metro) a.fitMetro(view.metro)
                  else if (scope) a.fit(scope.geometry)
                  else if (route)
                    a.fit({ type: 'MultiLineString', coordinates: view.variants.map((v) => v.coords) })
                  else if (reviewActive) zoomRegion('Toàn vùng')
                  else
                    a.map.fitBounds(
                      [
                        [106.3, 8.56],
                        [107.65, 11.55],
                      ],
                      { padding: 64 },
                    )
                }}
              >
                <Maximize2 />
              </button>
              <button title="Đặc khu Côn Đảo" onClick={() => pick({ kind: 'ward', id: '26732' })}>
                <Globe2 />
              </button>
            </div>
          </div>
          <div className="legend floating">
            {active.length > 0 && <ContextLegend active={active} toggle={toggleOverlay} />}
            {isRoad && scope && (
              <span>
                <i className="swatch selectedAxis" />
                Đường đã chọn
              </span>
            )}
            {pinned && layers.network && (
              <span>
                <i className="swatch" style={{ borderColor: db.r.get(pinned)?.color }} />
                Tuyến {pinned}
                <button className="clearPin" onClick={() => keep('')} aria-label="Bỏ ghim">
                  <X size={14} />
                </button>
              </span>
            )}
            {reviewActive ? (
              <RoadReviewLegend bus={layers.network} roads={layers.roads} transport={transportKey}
                labels={layers.labels} toggleLabels={toggleRoadLabels} toggleBus={toggleRoadBuses}
                facilities={facilityLayers.some(l => layers.facilities[l.key].enabled)} metro={layers.metroLine}
                setOverlay={(roads, network) => {
                  if (!network) keep('')
                  setLayers(prev => ({ ...prev, roads, network }))
                }}
                mainOnly={layers.mainOnly} toggleMain={() => {
                  if (!layers.mainOnly && q) clearLocation()
                  setLayers(prev => ({ ...prev, mainOnly: !prev.mainOnly }))
                }} zoom={zoomRegion} />
            ) : view.metro ? (
              <>
                <span>
                  {layers.minimal ? <i className="railKey" /> : <PointIcon kind="metro" size={21} />}
                  Metro số 1
                </span>
                {view.metro.walk && (
                  <span>
                    <i className="walkDash" />
                    Đi bộ
                  </span>
                )}
              </>
            ) : route ? (
              <span>
                <i className="swatch" style={{ borderColor: ink(route.code) }} />
                {trip?.out ? 'Lượt đi' : 'Lượt về'}
              </span>
            ) : layers.volume ? (
              <>
                {transportKey}
                <strong>Vé/ngày</strong>
                {['< 20', '20 – < 80', '80 – < 250', '≥ 250'].map((n, i) => (
                  <span key={n}>
                    <i className={'dot d' + i} />
                    {n}
                  </span>
                ))}
              </>
            ) : (
              <>
                {layers.network &&
                  (palette === 'group' && !(isRoad && !scope) && !(mode === 'wards' && !scope) ? (
                    <>
                      <span>
                        <i className="swatch busLine" />
                        Tuyến buýt
                      </span>
                      {!overview && view.visible.some((r) => r.code === 'SWB1') && (
                        <span>
                          <i className="swatch riverLine" />
                          Buýt sông
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <span>
                        <i className={multi ? 'palette' : 'swatch'} />
                        Tuyến buýt
                      </span>
                    </>
                  ))}
                {transportKey}
                {isRoad && !scope && (
                  <>
                    <span><i className="swatch" style={{borderColor:'#596579',borderTopWidth:6}} />Vành đai 2, 3</span>
                    <span><i className="swatch regionalAxis" />Quốc lộ</span>
                    <span><i className="swatch axisColor" />Trục khác</span>
                  </>
                )}
                <span>
                  <i className="edge" />
                  {layers.wards ? 'Ranh phường, xã' : 'Địa giới TP.HCM'}
                </span>
              </>
            )}
            {(route || view.metro) && layers.minimal && layers.stops && view.stops.length > 0 ? (
              <>
                <span><i className="stopKey" style={{ borderColor: route ? ink(route.code) : '#00776b' }} />Điểm dừng</span>
                {route && <span><i className="endKey" />Đầu, cuối tuyến</span>}
              </>
            ) : pointLegend.map(({ kind }) => (
              <span key={kind}>
                <PointIcon kind={kind} size={21} />
                {stopLabels[kind]}
              </span>
            ))}
          </div>
          {voyager ? (
            <div className="credits voyagerCredits">
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
              <a href="https://carto.com/attribution/" target="_blank" rel="noreferrer">© CARTO</a>
            </div>
          ) : <details className="credits">
            <summary aria-label="Ghi công bản đồ">
              <Info />
            </summary>
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
              © OpenStreetMap contributors
            </a>
          </details>}
          {(st || tk) && (
            <div className="detail floating">
              <button className="close" aria-label="Đóng" onClick={clearDetail}>
                <X />
              </button>
              <label className="placeLabel">
                {st ? (
                  <>
                    <StopIcon stop={st} size={25} />
                    {stopLabels[stopKind(st)]}
                  </>
                ) : (
                  'VỊ TRÍ GHI NHẬN VÉ'
                )}
              </label>
              <h3>{st?.name || tk?.name}</h3>
              {st ? (
                <>
                  <p>{[st.street, db.ward(st.ward)].filter(Boolean).join(' · ')}</p>
                  <p>
                    {[st.ref, ...(['bus', 'other'].includes(stopKind(st)) ? [st.facility] : []), st.status]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <div className="tags">
                    {st.routes.map((c) => (
                      <button key={c} style={tagStyle(c)} onClick={() => pick({ kind: 'route', id: c })}>
                        {c}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                tk && (
                  <>
                    <p>
                      {db.ward(tk.ward)} · {period}
                    </p>
                    <strong>{formatDaily(tk.total)} lượt vé/ngày</strong>
                    <p>Bình quân 61 ngày · Gộp hai chiều</p>
                    <div className="ticketRows">
                      {Object.entries(tk.parts)
                        .sort((a, b) => b[1] - a[1])
                        .map(([k, n]) => (
                          <div key={k}>
                            <span>Tuyến {k}</span>
                            <b>{formatDaily(n)} vé/ngày</b>
                          </div>
                        ))}
                    </div>
                    {tk.old > 0 && <small>Có {formatDaily(tk.old)} vé/ngày thuộc ID đã ngừng dùng.</small>}
                  </>
                )
              )}
              <div className="compare">
                <strong>{st ? 'Vị trí ghi nhận vé' : 'Trạm'} trong 20 m</strong>
                {(st?.nearby || tk?.nearby || []).map(([id, d]) => {
                  const other = st ? db.t[id] : db.s.get(id)!
                  return (
                    <button key={id} onClick={() => pick({ kind: st ? 'ticket' : 'stop', id })}>
                      <span>
                        {other.name}
                        <small>
                          {'total' in other
                            ? formatDaily(other.total) + ' vé/ngày · ' + period
                            : 'ID ' + other.id + ' · ' + other.routes.join(', ')}
                        </small>
                      </span>
                      <b>{num(d, 1)} m</b>
                      <ChevronRight />
                    </button>
                  )
                })}
                <small>
                  {(st?.nearby || tk?.nearby)?.length
                    ? 'Chỉ đối chiếu theo khoảng cách. Chưa xác nhận cùng trạm.'
                    : 'Không có vị trí đối chiếu trong bán kính này.'}
                </small>
              </div>
            </div>
          )}
          {!reviewActive && <button
            className="collapseHandle floating"
            aria-label="Thu gọn hoặc mở bảng"
            onClick={() => collapse(!hidden)}
          >
            {hidden ? <PanelRightOpen /> : <PanelRightClose />}
          </button>}
        </section>
        {!reviewActive && <aside>
          <div className="resize" onPointerDown={resizeStart}>
            <GripVertical />
          </div>
          <button
            className="handleMobile"
            onClick={() => {
              collapse(false)
              setMobile(!mobile)
            }}
            aria-label="Thay đổi chiều cao bảng"
          >
            <i />
          </button>
          {junction ? (
            <>
              <div className="sideHead sectionHead">
                <div className="title">
                  <button aria-label="Đóng danh sách tuyến" onClick={clearDetail}>
                    <ArrowLeft />
                  </button>
                  <h1>{junction.routes.length} tuyến qua đoạn này</h1>
                </div>
                {junction.street && (
                  <p>
                    <MapPin size={15} />
                    {junction.street}
                  </p>
                )}
                <small>Ghim một tuyến để làm nổi trên bản đồ. Bấm vào tên tuyến để xem lộ trình.</small>
              </div>
              <div className="rows sectionRows" key={junction.xy.join(',')}>
                {[...junction.routes]
                  .sort((a, b) => a.id.localeCompare(b.id, 'vi', { numeric: true }))
                  .map(({ id, dirs }) => {
                    const r = db.r.get(id)!
                    const v = r.variants[dirs[0]]
                    return (
                      <div key={id} className={'routeChoice' + (pinned === id ? ' pinned' : '')}>
                        <button
                          className="row route"
                          onMouseEnter={() => tip(id)}
                          onMouseLeave={() => atlas.current?.hover()}
                          onFocus={() => tip(id)}
                          onBlur={() => atlas.current?.hover()}
                          onClick={() => pick({ kind: 'route', id, dir: dirs[0] })}
                        >
                          <b className="badge" style={tagStyle(id)}>
                            {id}
                          </b>
                          <span className="rowText">
                            <b>{r.name}</b>
                            <small>
                              {dirs.some((i) => r.variants[i].out) && dirs.some((i) => !r.variants[i].out)
                                ? 'Cả hai lượt'
                                : v.raw === '08_TC'
                                  ? '08 TC'
                                  : v.out
                                    ? 'Lượt đi'
                                    : 'Lượt về'}
                            </small>
                          </span>
                          <ChevronRight />
                        </button>
                        {marker(id)}
                      </div>
                    )
                  })}
              </div>
            </>
          ) : view.metro ? (
            <MetroPanel
              db={db}
              view={view}
              sel={sel}
              change={metroChange}
              route={(id) => pick({ kind: 'route', id })}
              hover={(id) => atlas.current?.hover(id)}
              ink={ink}
              toggle={() => trigger('export')}
              menu={popup === 'export'}
              download={exportNow}
            />
          ) : (
            <>
              <div className="sideHead">
                <div className="title">
                  {(route || scope) && (
                    <button aria-label="Quay lại" onClick={previous}>
                      <ArrowLeft />
                    </button>
                  )}
                  <h1>{title}</h1>
                  <div className="toolSlot export" data-menu>
                    <button title="Xuất dữ liệu" aria-label="Xuất dữ liệu" onClick={() => trigger('export')}>
                      <Download />
                    </button>
                    {popup === 'export' && (
                      <div className="drop tools">
                        <label>Xuất theo phạm vi</label>
                        <button onClick={() => exportNow('xlsx')}>
                          <FileSpreadsheet />
                          Excel (.xlsx)
                        </button>
                        <button onClick={() => exportNow('geojson')}>
                          <FileJson />
                          GeoJSON
                        </button>
                        <small>
                          {sel.pointKind
                            ? 'Gồm các điểm và tuyến phục vụ theo loại đã chọn. Lượt vé tính cho toàn phạm vi.'
                            : route
                              ? 'Gồm lộ trình và các điểm dừng theo thứ tự của lượt đang xem.'
                              : 'Gồm toàn bộ trạm và vé trong phạm vi. Tuyến xuất cả lộ trình theo bộ lọc loại hình.'}
                        </small>
                      </div>
                    )}
                  </div>
                </div>
                {isRoad && !scope && <RoadViews review={false} change={changeRoadView} />}
                {route ? (
                  <>
                    <p className="rName">{route.name}</p>
                    <div className="dirs">
                      {route.variants.map((v, i) => (
                        <button
                          title={v.name}
                          key={v.key}
                          className={dir === i ? 'active' : ''}
                          onClick={() => go({ ...sel, dir: i }, 'stay')}
                        >
                          <i className="swatch" style={{ borderColor: ink(route.code) }} />
                          {v.raw === '08_TC'
                            ? '08 TC'
                            : route.variants.length > 2 && route.code !== '08'
                              ? 'Nhánh ' + (i + 1)
                              : v.out
                                ? 'Lượt đi'
                                : 'Lượt về'}
                        </button>
                      ))}
                    </div>
                    <small className="direction">{trip?.name.replace(/^Lượt (đi|về)\s*:\s*/i, '')}</small>
                  </>
                ) : null}
                {!route && scope?.area && (
                  <div className="areaMeta">
                    {num(scope.area, 3)} km² · {scope.wardIds?.length} địa bàn{' '}
                    <button onClick={() => trigger('wardList')} data-menu>
                      Xem danh sách
                    </button>
                  </div>
                )}
                {isRoad && scope?.parent === 'VD2' && (
                  <select
                    className="segments"
                    value={scope.id}
                    onChange={(e) =>
                      go({ ...sel, scope: db.roads.find((r) => r.id === e.target.value) }, 'stay')
                    }
                  >
                    {db.roads
                      .filter((a) => a.parent === 'VD2')
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                  </select>
                )}
                <div className="stats">
                  {shownStats.map(([v, k]) => (
                    <div key={k} title={k === 'Lượt vé/ngày' ? 'Bình quân 61 ngày · ' + period : String(v)}>
                      <b>{v}</b>
                      <span>{k}</span>
                    </div>
                  ))}
                </div>
                {!route && scope?.indicators && (
                  <Potential notify={notify} scope={scope} active={active} toggle={toggleOverlay} />
                )}
                {route ? (
                  <details className="routeInfo">
                    <summary>
                      <Clock3 />
                      {trip?.time || 'Chưa có giờ hoạt động'} <span>Thông tin tuyến</span>
                      <ChevronDown />
                    </summary>
                    <p>
                      {route.type} · {trip?.freq ? 'Giãn cách ' + trip.freq + ' phút' : 'Chưa có giãn cách'}
                    </p>
                    <p>{route.org}</p>
                    <p>{trip?.wards?.map((id) => db.w.get(id)?.name).join(' · ')}</p>
                  </details>
                ) : isRoad && scope ? (
                  <small className="notice">
                    {isStreet(scope.id)
                      ? 'Ước tính theo hướng tuyến và tim đường. Trạm và vị trí vé trong phạm vi 25 m.'
                      : tab === 'stops'
                        ? 'Trạm tham khảo cách trục tối đa 25 m, có tuyến chạy dọc trục.'
                        : 'Bảng có ' + view.routes.length + ' tuyến. Độ dài cộng các lượt trên trục.'}
                    {scope.review ? ' Còn ' + scope.review + ' vị trí vé cần rà soát.' : ''}
                  </small>
                ) : scope && !scope.indicators ? (
                  <small className="notice">
                    {view.routes.length - view.served.length} tuyến chỉ đi qua · Độ dài cộng các biến thể
                  </small>
                ) : null}
              </div>
              {tabs.length > 1 && (
                <div className="tabs">
                  {tabs.map((t) => (
                    <button key={t} onClick={() => switchTab(t)} className={tab === t ? 'active' : ''}>
                      {labels[t]} <span>{num(sets[t].length)}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="filterBar">
                <div>
                  <Search />
                  <input
                    aria-label="Lọc danh sách"
                    placeholder={
                      tab === 'routes'
                        ? 'Lọc mã, tên tuyến…'
                        : tab === 'tickets'
                          ? 'Lọc vị trí vé…'
                          : tab === 'roads'
                            ? 'Tìm tất cả tên đường…'
                            : 'Lọc danh sách…'
                    }
                    value={filter}
                    onChange={(e) => {
                      keep('')
                      find(e.target.value)
                      setPage(0)
                    }}
                  />
                  {filter && (
                    <button
                      onClick={() => {
                        find('')
                        setPage(0)
                      }}
                      aria-label="Bỏ lọc"
                    >
                      <X />
                    </button>
                  )}
                </div>
                {tab === 'routes' && (
                  <div className="select">
                    <SlidersHorizontal />
                    <select
                      aria-label="Loại tuyến"
                      value={sel.filter}
                      onChange={(e) => {
                        keep('')
                        set({ ...sel, filter: e.target.value })
                        setPage(0)
                      }}
                    >
                      <option value="">Tất cả</option>
                      {[
                        ...(scope && !isRoad ? ['Có trạm', 'Chỉ đi qua'] : []),
                        'Có trợ giá',
                        'Không trợ giá',
                        'Buýt nhanh',
                        'Học sinh',
                        'Du lịch',
                        'Metro',
                        'Buýt sông',
                      ].map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                  </div>
                )}
                {tab === 'stops' && !route && (
                  <div className="select">
                    {sel.pointKind ? <PointIcon kind={sel.pointKind} size={20} /> : <SlidersHorizontal />}
                    <select
                      aria-label="Loại điểm dừng"
                      value={sel.pointKind || ''}
                      onChange={(e) => {
                        const pointKind = e.target.value as StopKind
                        set({ ...sel, pointKind: pointKind || undefined })
                        setLayers({ ...layers, stops: true })
                        clearDetail()
                        setPage(0)
                        find('')
                      }}
                    >
                      <option value="">Tất cả</option>
                      {types.map((t) => (
                        <option key={t.kind} value={t.kind}>
                          {stopLabels[t.kind]} ({num(t.n)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {tab === 'tickets' && <small>Bình quân 61 ngày</small>}
              </div>
              <div className={'thead ' + tab}>
                <button onClick={() => sortOn('title')}>
                  {tab === 'routes'
                    ? 'Mã · Tên tuyến'
                    : tab === 'tickets'
                      ? 'Vị trí ghi nhận vé'
                      : tab === 'stops'
                        ? 'Điểm dừng'
                        : labels[tab]}{' '}
                  {sortIcon('title')}
                </button>
                <button onClick={() => sortOn('value')}>
                  {tab === 'routes' ? (isRoad ? 'Km' : 'Trạm') : tab === 'tickets' ? 'Vé/ngày' : 'Tuyến'}{' '}
                  {sortIcon('value')}
                </button>
              </div>
              <div
                className="rows"
                key={mode + tab + page + scope?.id + route?.code + dir + filter + sort + sel.filter}
              >
                {cut.map((r) => (
                  <div
                    key={r.k + r.id + '-' + r.x}
                    className={
                      r.code && isRoad && scope
                        ? 'routeChoice' + (pinned === r.code ? ' pinned' : '')
                        : 'rowWrap'
                    }
                  >
                    <button
                      className={
                        'row ' + r.k + (chosen?.kind === r.k && chosen?.id === r.id ? ' selected' : '')
                      }
                      onFocus={() => tip(r.code)}
                      onBlur={() => r.code && atlas.current?.hover()}
                      onClick={() => pick({ kind: r.k, id: r.id })}
                      onMouseEnter={() => tip(r.code)}
                      onMouseLeave={() => r.code && atlas.current?.hover()}
                    >
                      {r.code ? (
                        <b className="badge" style={tagStyle(r.code)}>
                          {r.code}
                        </b>
                      ) : route ? (
                        <>
                          <i className="idx">{r.x + 1}</i>
                          <StopIcon stop={db.s.get(Number(r.id))!} size={23} />
                        </>
                      ) : r.k === 'ticket' ? (
                        <i className={'dot d' + levels.filter((v) => dailyAverage(r.value) >= v).length} />
                      ) : r.k === 'stop' ? (
                        <StopIcon stop={db.s.get(Number(r.id))!} />
                      ) : r.k === 'road' ? (
                        <Waypoints />
                      ) : (
                        <MapPinned />
                      )}
                      <span className="rowText">
                        <b>{r.title}</b>
                        <small>{r.sub}</small>
                        {r.k === 'ticket' && <i style={{ width: (100 * r.value) / maxTotal + '%' }} />}
                      </span>
                      <span className="val">{r.k === 'ticket' ? formatDaily(r.value) : num(r.value, 2)}</span>
                      <ChevronRight />
                    </button>
                    {marker(r.code)}
                  </div>
                ))}
                {!cut.length && (
                  <div className="empty">
                    {tab === 'roads' && waiting
                      ? 'Đang tìm đường…'
                      : tab === 'roads' && errors.includes('road')
                        ? 'Chưa tải được danh mục đường.'
                        : tab === 'roads' && norm(filter).length < 2
                          ? 'Nhập ít nhất hai ký tự để tìm thêm đường.'
                          : 'Không có kết quả trong phạm vi này.'}
                  </div>
                )}
              </div>
              <footer>
                <div>
                  <span>
                    {table.length ? page * step + 1 : 0}–{Math.min(table.length, (page + 1) * step)} /{' '}
                    {num(table.length)}
                  </span>
                  <button aria-label="Trang trước" disabled={!page} onClick={() => setPage(page - 1)}>
                    <ChevronLeft />
                  </button>
                  <button
                    aria-label="Trang sau"
                    disabled={page + 1 >= pageCount}
                    onClick={() => setPage(page + 1)}
                  >
                    <ChevronRight />
                  </button>
                </div>
                <small className="fresh">Vé bình quân · T10–11/2026</small>
              </footer>
            </>
          )}
        </aside>}
      </main>
      {popup === 'wardList' && (
        <div className="shade" onClick={() => setPopup('')}>
          <article data-menu onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <button className="close" aria-label="Đóng" onClick={() => setPopup('')}>
              <X />
            </button>
            <>
              <h2>Địa bàn trong vùng</h2>
              {scope?.wardIds?.map((id) => (
                <button key={id} onClick={() => pick({ kind: 'ward', id })}>
                  {nameOf(db.w.get(id)!)}
                </button>
              ))}
            </>
          </article>
        </div>
      )}
    </div>
  )
}
Promise.all(
  ['/data/network.json?v=3', '/data/metro.json?v=1'].map(async (path) => {
    const res = await fetch(path)
    if (!res.ok) throw Error('Data unavailable')
    return res.json()
  }),
)
  .then(([data, metro]) => root.render(<App db={new Store({ ...data, metro })} />))
  .catch(() => root.render(<div className="fatal">Không đọc được dữ liệu. Vui lòng tải lại trang.</div>))
