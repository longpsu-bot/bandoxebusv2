import { accessNames, accessKeys, type Place, type Tag, type Indicators, type WalkingCounts } from './context'
import type { Geometry, Feature, FeatureCollection, Position } from 'geojson'
export type XY = [number, number]
export type Variant = {
  raw: string
  time: string
  freq: string
  name: string
  key: string
  stops: number[]
  coords: XY[]
  sections?: (number | XY)[][]
  out: boolean
  km: number
  wards?: string[]
}
export type Route = {
  color: string
  code: string
  name: string
  type: string
  org: string
  time: string
  freq: string
  variants: Variant[]
}
export const stopLabels = {
  bus: 'Trạm buýt',
  metro: 'Ga metro',
  terminal: 'Bến xe',
  ferry: 'Bến buýt sông',
  other: 'Điểm khác',
} as const
export type StopKind = keyof typeof stopLabels
export function stopKind(s: Stop): StopKind {
  if (s.facility === 'Ga Metro Số 1' || s.routes.includes('MRT1')) return 'metro'
  if (s.facility === 'Bến xe') return 'terminal'
  if (s.routes.includes('SWB1')) return 'ferry'
  if (s.facility === 'Bến Bãi QH 568' || s.facility === 'Bãi hậu cần') return 'other'
  return 'bus'
}
export type Stop = {
  facility: string
  id: number
  name: string
  ref: string
  street: string
  status: string
  xy: XY
  routes: string[]
  ward?: string
  nearby?: [number, number][]
}
export type Ticket = {
  id: number
  name: string
  total: number
  old: number
  xy: XY
  parts: Record<string, number>
  near: number
  ward?: string
  nearby?: [number, number][]
}
export type Scope = {
  id: string
  name: string
  kind?: string
  parent?: string
  geometry: Geometry
  center?: XY
  km: Record<string, number>
  stopIds?: number[]
  ticketIds: number[]
  total: number
  area?: number
  wardIds?: string[]
  count?: number
  review?: number
  indicators?: Indicators
  busRoutes?: number
  busStops?: number
}
export type Walk = {
  stop: number
  path: XY[]
  m: number
  exit: string
  stairs: boolean
  bridge: boolean
  linked: number
}
export type StationAccess = { station: number; walks: Walk[] }
export type Dataset = {
  metro: StationAccess[]
  routes: Route[]
  wards: Scope[]
  roads: Scope[]
  tickets: Ticket[]
  stops: Stop[]
}
export type Mode = 'network' | 'wards' | 'volume' | 'roads' | 'area' | 'metro'
export type Item = {
  kind: 'route' | 'stop' | 'ticket' | 'ward' | 'road' | Place
  geometry?: Geometry
  count?: number
  id: string | number
  title: string
  subtitle: string
  xy?: XY
}
export type Selection = {
  pointKind?: StopKind
  station?: number
  limit?: number
  walkingTo?: number
  mode: Mode
  scope?: Scope
  route?: Route
  dir: number
  tab: string
  filter: string
}
export type Visibility = {
  waterbus: string[]
  metroPlan: import('./metro-plans').PlanState
  facilities: import('./road-facilities').FacilityVisibility
  minimal: boolean
  roads: boolean
  labels: boolean
  codes: boolean
  wards: boolean
  network: boolean
  centerline: boolean
  stops: boolean
  hubs: boolean
  metroLine: boolean
  mainOnly: boolean
  volume: boolean
}
export const num = (n: number, places = 0) => n.toLocaleString('vi-VN', { maximumFractionDigits: places })
export const order = (a: string, b: string) => a.localeCompare(b, 'vi', { numeric: true })
export const norm = (v: string) =>
  v
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
export const DAYS = 61
export const dailyAverage = (total: number) => total / DAYS
export const formatDaily = (total: number) =>
  total > 0 && total / DAYS < 0.05 ? '< 0,1' : num(dailyAverage(total), 1)
export const levels = [20, 80, 250] as const
export const nameOf = (w: Scope) => (w.kind ? w.kind + ' ' + w.name : w.name)
export const sum = (ts: Ticket[]) => ts.reduce((v, t) => v + t.total, 0)
export const stopCount = (r: Route) => new Set(r.variants.flatMap((v) => v.stops)).size
export function category(r: Route) {
  if (r.type === 'Metro' || r.type === 'Buýt sông') return r.type
  return r.type.startsWith('Học')
    ? 'Học sinh'
    : r.type.includes('Du lịch')
      ? 'Du lịch'
      : r.type.includes('Không')
        ? 'Không trợ giá'
        : r.type.includes('nhanh')
          ? 'Buýt nhanh'
          : 'Có trợ giá'
}
export const line = (coords: Position[]): Geometry => ({ type: 'LineString', coordinates: coords })
export const pt = (xy: XY): Geometry => ({ type: 'Point', coordinates: xy })
export const ft = (geometry: Geometry, properties: Record<string, unknown> = {}, id?: number): Feature => ({
  type: 'Feature',
  geometry,
  properties,
  id,
})
export const fc = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features })
export function bounds(g: Geometry): [XY, XY] {
  const a: XY = [Infinity, Infinity],
    b: XY = [-Infinity, -Infinity]
  function push(c: any) {
    if (typeof c[0] === 'number') {
      a[0] = Math.min(a[0], c[0])
      a[1] = Math.min(a[1], c[1])
      b[0] = Math.max(b[0], c[0])
      b[1] = Math.max(b[1], c[1])
    } else c.forEach(push)
  }
  if ('coordinates' in g) push(g.coordinates)
  return [a, b]
}
export class Store {
  r: Map<string, Route>
  s: Map<number, Stop>
  w: Map<string, Scope>
  t: Ticket[]
  roads: Scope[]
  mainRoads: Scope[]
  items: Item[] = []
  searchText: string[] = []
  constructor(public data: Dataset) {
    data.routes.sort((a, b) => order(a.code, b.code))
    data.wards.sort((a, b) => order(a.name, b.name))
    data.roads.sort((a, b) => order(a.name, b.name))
    this.r = new Map(data.routes.map((r) => [r.code, r]))
    this.w = new Map(data.wards.map((w) => [w.id, w]))
    this.s = new Map(data.stops.map((s) => [s.id, s]))
    this.t = data.tickets
    this.roads = data.roads
    this.mainRoads = data.roads.filter((r) => r.id === r.parent)
    const add = (item: Item, extra = '') => {
      this.items.push(item)
      this.searchText.push(norm(item.title + ' ' + item.subtitle + ' ' + extra))
    }
    for (const r of data.routes)
      add(
        {
          kind: 'route',
          id: r.code,
          title: r.code,
          subtitle: r.name + (r.code === '08' ? ' · gồm 08 TC' : ''),
        },
        'tuyến ' + r.code,
      )
    for (const w of data.wards) add({ kind: 'ward', id: w.id, title: nameOf(w), subtitle: 'Địa bàn' }, w.name)
    for (const a of data.roads)
      add(
        { kind: 'road', id: a.id, title: a.name, subtitle: a.id === a.parent ? 'Trục đường' : 'Đoạn đường' },
        a.id,
      )
    for (const s of data.stops)
      add(
        {
          kind: 'stop',
          id: s.id,
          title: s.name,
          subtitle: [s.street, this.ward(s.ward)].filter(Boolean).join(' · '),
          xy: s.xy,
        },
        s.ref + ' ' + s.id + ' ' + stopLabels[stopKind(s)] + ' ' + s.facility,
      )
    for (const t of data.tickets)
      add({
        kind: 'ticket',
        id: t.id,
        title: t.name,
        subtitle: formatDaily(t.total) + ' vé/ngày · ' + this.ward(t.ward),
        xy: t.xy,
      })
  }
  ward(id?: string) {
    return id && this.w.has(id) ? nameOf(this.w.get(id)!) : 'Ngoài ranh TP.HCM'
  }
  search(q: string, tag: Tag = 'all') {
    const query = norm(q)
    const k = /^(tuyen)?0?8(tc)?$/.test(query.replaceAll(' ', '')) ? '08' : query,
      words = k.split(' ')
    if (!k) return []
    return this.searchText
      .flatMap((text, i) => {
        if (tag !== 'all' && this.items[i].kind !== tag) return []
        if (!words.every((w) => text.includes(w))) return []
        const item = this.items[i],
          a = norm(item.title)
        let score =
          a === k
            ? 0
            : a === 'phuong ' + k || a === 'xa ' + k || a === 'dac khu ' + k || 'tuyen ' + a === k
              ? 1
              : a.startsWith(k)
                ? 2
                : text.startsWith(k)
                  ? 3
                  : 4
        if (item.kind === 'ticket') score += 2
        return [{ item, score }]
      })
      .sort((a, b) => a.score - b.score)
      .slice(0, 15)
  }
  transfers(sel: Selection) {
    const limit = sel.limit ?? 500
    const stations = this.data.metro.map(({ station, walks }) => {
      const within = walks.filter((w) => w.m <= limit)
      const codes = new Set(
        within.flatMap((w) => this.s.get(w.stop)!.routes).filter((c) => c !== 'MRT1' && c !== 'SWB1'),
      )
      return { station: this.s.get(station)!, walks: within, codes, hasPath: walks.length > 0 }
    })
    const current = stations.find((a) => a.station.id === sel.station)
    const walks = current?.walks || []
    const walk = walks.find((w) => w.stop === sel.walkingTo)
    return { limit, stations, current, walks, walk }
  }
  view(sel: Selection) {
    const { scope, route, dir, filter } = sel
    let routes = this.data.routes,
      stops = this.data.stops,
      tickets = this.t
    const metro = sel.mode === 'metro' && !route ? this.transfers(sel) : undefined
    const variants = route ? (dir === -1 ? route.variants : [route.variants[dir]]) : []
    if (route) {
      routes = [route]
      const ids = variants.flatMap((v) => v.stops)
      stops = (dir === -1 ? [...new Set(ids)] : ids).map((i) => this.s.get(i)!)
      tickets = []
    } else if (metro) {
      routes = routes.filter((r) => metro.current?.codes.has(r.code))
      stops = metro.walks.map((w) => this.s.get(w.stop)!)
      tickets = []
    } else if (scope) {
      routes = routes.filter((r) => Object.hasOwn(scope.km, r.code))
      stops = (scope.stopIds || []).map((i) => this.s.get(i)!)
      tickets = scope.ticketIds.map((i) => this.t[i])
    }
    const allStops = stops
    const byKind = !route && !metro && sel.tab === 'stops' && sel.pointKind
    if (byKind) stops = allStops.filter((s) => stopKind(s) === byKind)
    const serving = new Set(stops.flatMap((s) => s.routes))
    const served = routes.filter((r) => serving.has(r.code))
    const visible =
      byKind || filter === 'Có trạm'
        ? served
        : filter === 'Chỉ đi qua'
          ? routes.filter((r) => !serving.has(r.code))
          : filter
            ? routes.filter((r) => category(r) === filter)
            : routes
    return {
      routes,
      visible,
      served,
      serving,
      variants,
      stops,
      allStops,
      tickets,
      metro,
      total: sum(tickets),
    }
  }
}
export type View = ReturnType<Store['view']>
const walkUnits = { population: 'người', school: 'điểm trường', apartment: 'điểm chung cư' }
export function describeWalk(a: Indicators, k: keyof WalkingCounts, positiveOnly = false) {
  return accessKeys
    .flatMap((key) => {
      const row = a.walk?.[key]
      if (!row || (positiveOnly && !row[k]) || (k === 'over' && row.unknown > 0 && !row.within && !row.over))
        return []
      return [num(row[k]) + ' ' + walkUnits[key]]
    })
    .join(', ')
}
export function activeBusStop(s: Stop) {
  return (
    s.status === 'Đang khai thác' &&
    stopKind(s) !== 'other' &&
    s.routes.some((c) => c !== 'MRT1' && c !== 'SWB1')
  )
}
export function assessment(scope: Scope) {
  const a = scope.indicators!
  const part = a.coverage ?? 0
  const coverage =
    part < 0.01
      ? 'dưới 1%'
      : part > 0.999
        ? 'gần như toàn bộ'
        : part > 0.99
          ? 'trên 99%'
          : num(part * 100, 1) + '%'
  const area = scope.area! < 0.001 ? num(scope.area! * 1e6) + ' m²' : num(scope.area!, 3) + ' km²'
  const sentences = [
    'Trong phạm vi ' +
      area +
      ', ' +
      (!scope.busRoutes
        ? 'chưa ghi nhận tuyến buýt đi qua'
        : 'có ' + num(scope.busRoutes) + ' tuyến buýt đi qua') +
      (scope.busStops
        ? ' và ' + num(scope.busStops) + ' trạm buýt đang khai thác.'
        : scope.busRoutes
          ? ' nhưng chưa ghi nhận trạm buýt đang khai thác.'
          : '.'),
    a.population === null
      ? 'Chưa có dữ liệu dân số trong vùng.'
      : 'Dân số năm 2026 ước tính khoảng ' +
        num(a.population) +
        ' người trên phần có dữ liệu (' +
        coverage +
        ' diện tích).',
  ]
  const sites = [
    a.apartment == null ? '' : num(a.apartment) + ' điểm chung cư hiện hữu',
    a.school == null ? '' : num(a.school) + ' điểm trường',
    a.residentialHa == null
      ? ''
      : (a.residentialHa > 0 && a.residentialHa < 0.01 ? 'dưới 0,01' : num(a.residentialHa, 2)) + ' ha đất ở',
  ].filter(Boolean)
  if (sites.length) sentences.push('Bản đồ ghi nhận ' + sites.join(', ') + '.')
  const far = describeWalk(a, 'over'),
    unknown = describeWalk(a, 'unknown', true),
    external = describeWalk(a, 'external', true)
  if (far)
    sentences.push(
      'Ước tính có ' +
        far +
        ' cách trạm buýt đang khai thác gần nhất hơn 500 m theo mạng đi bộ, tính cả trạm ngoài ranh.',
    )
  if (external)
    sentences.push('Trong nhóm đi bộ tối đa 500 m, ' + external + ' có trạm gần nhất ở ngoài ranh.')
  if (unknown) sentences.push('Chưa xác định được quãng đường đi bộ cho ' + unknown + '.')
  if (accessKeys.some((key) => !a.walk?.[key]))
    sentences.push('Một số chỉ tiêu tiếp cận trạm chưa có dữ liệu.')
  return sentences.join(' ')
}
export function saveFile(b: Blob, name: string) {
  const link = document.createElement('a'),
    url = URL.createObjectURL(b)
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
export async function exportView(fmt: string, sel: Selection, view: View) {
  const { scope, route } = sel,
    { stops, tickets, visible, variants } = view
  const source =
    'Kỳ vé 01/10–30/11/2026 · Bình quân theo 61 ngày, gộp hai chiều. Vị trí ghi nhận vé có thể lệch điểm dừng.' +
    (sel.mode === 'roads' && scope ? ' Trạm tham khảo trong 25 m, có tuyến chạy dọc trục.' : '')
  const name = route ? 'Tuyến ' + route.code : scope ? nameOf(scope) : 'Toàn mạng'
  const base = 'Buyt_TPHCM_' + norm(name).replaceAll(' ', '_')
  if (fmt === 'geojson') {
    const features: Feature[] = []
    if (scope)
      features.push(
        ft(scope.geometry, {
          name,
          ...scope.indicators,
          walk: undefined,
          ...Object.fromEntries(
            accessKeys.flatMap((key) => {
              const w = scope.indicators?.walk?.[key]
              return w
                ? [
                    [key + '_over500m', w.over],
                    [key + '_within500m', w.within],
                    [key + '_unknown', w.unknown],
                    [key + '_within500m_external', w.external],
                  ]
                : []
            }),
          ),
          busRoutes: scope.busRoutes,
          busStops: scope.busStops,
        }),
      )
    for (const r of visible)
      for (const v of route ? variants : r.variants)
        features.push(
          ft(line(v.coords), { code: r.code, id: v.key, name: v.name, ma_luot: v.raw, color: r.color }),
        )
    for (const s of stops)
      features.push(
        ft(pt(s.xy), {
          code: s.ref,
          stopId: s.id,
          name: s.name,
          street: s.street,
          loai: stopLabels[stopKind(s)],
          hinh_thuc: s.facility,
        }),
      )
    for (const t of tickets)
      features.push(
        ft(pt(t.xy), {
          name: t.name,
          ve_bq_ngay: dailyAverage(t.total),
          so_ngay: DAYS,
          ky_ve: '01/10–30/11/2026',
        }),
      )
    saveFile(new Blob([JSON.stringify(fc(features))], { type: 'application/geo+json' }), base + '.geojson')
    return
  }
  const sheets: any[] = [
    [
      'Tuyến',
      [
        'Mã tuyến',
        'Tên tuyến',
        'Loại hình',
        'Mã lượt',
        'Hướng tuyến',
        'Cự ly (km)',
        'Điểm dừng',
        'Đơn vị vận tải',
      ],
      visible.flatMap((r) =>
        (route ? variants : r.variants).map((v) => [
          r.code,
          r.name,
          r.type,
          v.raw,
          v.name,
          v.km,
          v.stops.length,
          r.org,
        ]),
      ),
    ],
  ]
  if (scope)
    sheets.push([
      'Đoạn tuyến',
      ['Mã tuyến', 'Tên tuyến', 'Tổng độ dài các biến thể trong phạm vi (km)'],
      visible.map((r) => [r.code, r.name, scope.km[r.code]]),
    ])
  if (scope?.indicators) {
    const a = scope.indicators
    sheets.push([
      'Tiềm năng',
      ['Chỉ tiêu trong vùng', 'Giá trị'],
      [
        ['Diện tích (km²)', scope.area ?? ''],
        ['Tuyến xe buýt đi qua', scope.busRoutes ?? ''],
        ['Điểm dừng có tuyến buýt', scope.busStops ?? ''],
        ['Dân số ước tính 2026 trên phần có dữ liệu', a.population ?? 'Chưa có dữ liệu'],
        ['Tỷ lệ diện tích có dữ liệu dân số (%)', a.coverage == null ? '' : a.coverage * 100],
        ['Điểm trường', a.school ?? 'Chưa có dữ liệu'],
        ['Điểm chung cư hiện hữu', a.apartment ?? 'Chưa có dữ liệu'],
        ['Đất ở đã ghi nhận (ha)', a.residentialHa ?? 'Chưa có dữ liệu'],
        ['Nhận xét', assessment(scope)],
        [
          'Lưu ý',
          'Tính đường đi bộ đến trạm buýt đang khai thác, kể cả ngoài ranh. Dân số theo tâm ô khoảng 100 m. Các chỉ tiêu không dự báo lượng khách.',
        ],
      ],
    ])
    sheets.push([
      'Đi bộ 500 m',
      [
        'Chỉ tiêu',
        'Trong vùng',
        'Đến 500 m',
        'Trên 500 m',
        'Chưa rõ',
        'Trong 500 m có trạm gần nhất ngoài vùng',
      ],
      accessKeys.map((key) => {
        const w = a.walk?.[key]
        return [
          accessNames[key],
          a[key] ?? '',
          w?.within ?? '',
          w?.over ?? '',
          w?.unknown ?? '',
          w?.external ?? '',
        ]
      }),
    ])
  }
  if (stops.length)
    sheets.push([
      'Điểm dừng',
      ['STT', 'ID trạm', 'Tên trạm', 'Loại điểm', 'Hình thức', 'Đường', 'Tuyến qua trạm', 'Kinh độ', 'Vĩ độ'],
      stops.map((s, i) => [
        i + 1,
        s.id,
        s.name,
        stopLabels[stopKind(s)],
        s.facility,
        s.street,
        s.routes.join(', '),
        ...s.xy,
      ]),
    ])
  if (tickets.length)
    sheets.push([
      'Vị trí ghi nhận vé',
      ['Tên vị trí', 'Lượt vé/ngày', 'Vé/ngày thuộc ID ngừng dùng', 'Mã tuyến', 'Kinh độ', 'Vĩ độ'],
      tickets.map((t) => [
        t.name,
        dailyAverage(t.total),
        dailyAverage(t.old),
        Object.keys(t.parts).join(', '),
        ...t.xy,
      ]),
    ])
  const { workbook } = await import('./excel')
  saveFile(await workbook(name, source, sheets), base + '.xlsx')
}
