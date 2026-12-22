import type { FeatureCollection, MultiPolygon, Polygon, Geometry } from 'geojson'
import { Item, Scope, Store, XY, norm, bounds } from './model'

export const overlayNames = {
  population: 'Dân số',
  apartment: 'Chung cư',
  school: 'Trường học',
  residential: 'Khu dân cư',
}
export type Overlay = keyof typeof overlayNames
export type Place = Exclude<Overlay, 'population'>
export const overlayKeys = Object.keys(overlayNames) as Overlay[]
export type Poi = [string, string, string, number, number, string]
export type Land = FeatureCollection<Polygon | MultiPolygon, { id: string; n: string }>
export type PopulationGrid = {
  west: number
  north: number
  step: number
  w: number
  h: number
  units: number
  images: [string, [XY, XY, XY, XY]][]
}
export const accessNames = { population: 'Dân số', apartment: 'Điểm chung cư', school: 'Điểm trường' }
export type AccessKey = keyof typeof accessNames
export const accessKeys = Object.keys(accessNames) as AccessKey[]
export type WalkingCounts = { over: number; unknown: number; external: number; within: number }
export type Indicators = {
  walk?: Record<AccessKey, WalkingCounts | null>
  population: number | null
  coverage: number | null
  school: number | null
  apartment: number | null
  residentialHa: number | null
}
export type Street = [string, string, number, number, number]
type StreetDetails = [Geometry, Record<string, number>, number[], number[]]
const cache = new Map<string, Promise<unknown>>()
export function loadContext<T>(key: string): Promise<T> {
  if (!cache.has(key))
    cache.set(
      key,
      fetch('/data/context/' + key + '.json', { signal: AbortSignal.timeout(15000) })
        .then((r) => {
          if (!r.ok) throw Error(key)
          return r.json()
        })
        .catch((e) => {
          cache.delete(key)
          throw e
        }),
    )
  return cache.get(key)! as Promise<T>
}
export const isStreet = (id: string | number) => String(id).startsWith('street-')
function roadTitle(name: string) {
  return /^(quốc lộ|tỉnh lộ|hẻm|đại lộ|cao tốc|cầu |xa lộ|đường )/i.test(name) ? name : 'Đường ' + name
}
export async function loadStreet(id: string, db: Store): Promise<Scope> {
  const i = Number(id.slice(7))
  const [list, pack] = await Promise.all([
    loadContext<Street[]>('street-index'),
    loadContext<StreetDetails[]>('streets-' + (i % 32)),
  ])
  const [name, ward] = list[i]
  const [geometry, km, stopIds, ticketIds] = pack[Math.floor(i / 32)]
  const total = ticketIds.reduce((n, i) => n + db.t[i].total, 0)
  return { id, name: roadTitle(name) + ' · ' + db.ward(ward), geometry, km, stopIds, ticketIds, total }
}
export type Tag = Item['kind'] | 'all'
export const tags: Record<Tag, string> = {
  all: 'Tất cả',
  road: 'Đường',
  stop: 'Trạm',
  route: 'Tuyến',
  ward: 'Địa bàn',
  ticket: 'Vé',
  school: 'Trường học',
  apartment: 'Chung cư',
  residential: 'Khu dân cư',
}
export type Match = { item: Item; score: number }
type Entry = { key: string; area: string; idx: number }
export async function streetIndex(db: Store) {
  const rows = await loadContext<Street[]>('street-index')
  const entries: Entry[] = []
  const wards = new Map(db.data.wards.map((w) => [w.id, norm(db.ward(w.id))]))
  for (let i = 0; i < rows.length; i++) {
    if (i && i % 5000 === 0) await new Promise((resolve) => setTimeout(resolve, 0))
    entries.push({ key: norm(rows[i][0]), area: wards.get(rows[i][1]) || '', idx: i })
  }
  return (q: string, limit = 15): Match[] => {
    const k = norm(q).replace(/^duong( |$)/, '')
    if (!k) return []
    const words = k.split(' ')
    const candidates: { idx: number; score: number }[] = []
    for (const { key, area, idx } of entries) {
      if (!key.includes(words[0]) || !words.every((w) => key.includes(w) || area.includes(w))) continue
      const score =
        key === k ? -1 : key.startsWith(k + ' ') ? 1.6 : key.startsWith(k) ? 2.2 : key.includes(k) ? 3.2 : 3.8
      candidates.push({ idx, score })
    }
    return candidates
      .sort((a, b) => a.score - b.score || rows[b.idx][3] - rows[a.idx][3] || rows[b.idx][2] - rows[a.idx][2])
      .slice(0, limit)
      .map(({ idx, score }) => {
        const [name, ward, , count, nStops] = rows[idx]
        return {
          item: {
            kind: 'road',
            id: 'street-' + idx,
            title: roadTitle(name),
            subtitle: [db.ward(ward), count + ' tuyến', nStops + ' trạm'].join(' · '),
            count,
          },
          score,
        }
      })
  }
}
export async function placeIndex(kind: Place, db: Store) {
  const entries: { key: string; title: string; item: Item }[] = []
  const add = (item: Item) => {
    const title = norm(item.title)
    entries.push({ title, key: title + ' ' + norm(item.subtitle), item })
  }
  if (kind === 'residential') {
    const land = await loadContext<Land>(kind)
    for (const f of land.features) {
      if (!f.properties.n) continue
      const [[x, y], [u, v]] = bounds(f.geometry)
      add({
        kind,
        id: f.properties.id,
        title: f.properties.n,
        subtitle: overlayNames[kind],
        xy: [(x + u) / 2, (y + v) / 2],
        geometry: f.geometry,
      })
    }
  } else {
    const rows = await loadContext<Poi[]>(kind)
    for (const [id, title, ward, x, y, grade] of rows)
      add({ kind, id, title, subtitle: (grade || overlayNames[kind]) + ' · ' + db.ward(ward), xy: [x, y] })
  }
  return (q: string): Match[] => {
    const k = norm(q),
      words = k.split(' ')
    if (!k) return []
    const matches: Match[] = []
    for (const { key, title, item } of entries) {
      if (words.every((w) => key.includes(w)))
        matches.push({ item, score: title === k ? 1.2 : title.startsWith(k) ? 2.5 : 4.5 })
    }
    return matches.sort((a, b) => a.score - b.score).slice(0, 15)
  }
}
