import { booleanPointInPolygon as inside } from '@turf/boolean-point-in-polygon'
import type { MultiLineString, Position } from 'geojson'
import { bounds, nameOf, norm, type Item, type Scope, type Store } from './model'
import { roadViews, type ReviewData, type ReviewLine } from './corridor-map'
import type { Match } from './context'

type Region = keyof typeof roadViews
const regions: [Region, string, string][] = [
  ['Vành đai 2', 'Vành đai 2', 'vd2'],
  ['Hai vành đai', 'Vành đai 3', 'vd3 ct40'],
  ['Trung tâm TP.HCM', 'Trung tâm TP.HCM', 'trung tam sai gon'],
  ['Hướng Bình Dương', 'Bình Dương', 'binh duong'],
  ['TP.HCM – Đồng Nai', 'TP.HCM – Đồng Nai', 'dong nai bien hoa nhon trach long thanh'],
  ['Hướng Bà Rịa – Vũng Tàu', 'Bà Rịa – Vũng Tàu', 'ba ria vung tau'],
  ['Côn Đảo', 'Côn Đảo', 'con dao'],
]

const roadKey = (s: string) =>
  norm(s)
    .replace(/^ql ?(\d)/, 'quoc lo $1')
    .replace(/^dt ?(\d)/, 'duong tinh $1')
    .replace(/^duong /, '')

export function mainRoadIndex(data: ReviewData, wards: Scope[] = []) {
  const byName = new Map<string, { title: string; parts: ReviewLine[] }>()
  const byAxis = new Map<string, ReviewLine[]>()
  const crossings = new Map<string, ReviewLine[]>()
  const geometries = new Map<string, MultiLineString>()
  const entries: { item: Item; name: string; text: string; tokens: string[] }[] = []
  const areas = wards.map((w) => ({ w, box: bounds(w.geometry) }))
  const wardAt = ([x, y]: Position) => {
    const match = areas.find(
      ({ w: { geometry: g }, box: [[a, b], [c, d]] }) =>
        x >= a &&
        x <= c &&
        y >= b &&
        y <= d &&
        (g.type === 'Polygon' || g.type === 'MultiPolygon') &&
        inside([x, y], g),
    )
    return match && nameOf(match.w)
  }
  function add(title: string, f: ReviewLine) {
    const name = roadKey(title)
    if (!name) return
    if (!byName.has(name)) byName.set(name, { title, parts: [] })
    byName.get(name)!.parts.push(f)
  }
  for (const f of data.features) {
    const p = f.properties
    if (p.state !== 'base' || p.link || (p.rank !== 1 && p.rank !== 2)) continue
    add(p.n || p.ref, f)
    if (p.axis && roadKey(p.axis) !== roadKey(p.n || p.ref)) add(p.axis, f)
    if (p.axisId) {
      if (!byAxis.has(p.axisId)) byAxis.set(p.axisId, [])
      byAxis.get(p.axisId)!.push(f)
    }
    for (const key of p.via ?? []) {
      if (!crossings.has(key)) crossings.set(key, [])
      crossings.get(key)!.push(f)
    }
  }
  // An original bridge name still locates the deck. Its parent road selects
  // the whole connected component, including the pieces with other names.
  for (const [name, { title, parts }] of byName) {
    const seen = new Set<string>()
    const groups = new Map<string, ReviewLine[]>()
    for (const f of parts) {
      const key = f.properties.axisId || 'part:' + groups.size
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(f)
    }
    for (const group of groups.values()) {
      const id = 'axis:' + geometries.size
      const coordinates = group.map((f) => f.geometry.coordinates)
      geometries.set(id, { type: 'MultiLineString', coordinates })
      const {
        geometry: { coordinates: line },
        properties: p,
      } = group.reduce((a, b) => (a.geometry.coordinates.length >= b.geometry.coordinates.length ? a : b))
      const mid = Math.floor(line.length / 2)
      const point = line[mid].map((v, i) => (v + line[mid - 1][i]) / 2)
      const area = wardAt(point) || p.ward || (p.rank === 1 ? 'Trục liên vùng' : 'Trục đô thị')
      const subtitle = seen.has(area) ? area + ' (đoạn ' + (seen.size + 1) + ')' : area
      seen.add(subtitle)
      const refs = new Set(group.map((f) => roadKey(f.properties.ref)))
      const text = [name, ...refs].join(' ')
      const tokens = (text + ' ' + norm(area)).split(' ')
      entries.push({ item: { kind: 'road', id, title, subtitle }, name, text, tokens })
    }
  }
  // A bridge between differently named roads also has a through lookup.
  // Share the original parts and never insert a straight connector.
  const through = new Map<string, { id: string; title: string; subtitle: string; pieces: Set<ReviewLine> }>()
  for (const [key, parts] of crossings) {
    const { name: title, axes } = data.axisLinks[key]
    const sides = axes.map(a => byAxis.get(a))
    if (axes.length !== 2 || axes[0] === axes[1] || !sides[0] || !sides[1]) continue
    const subtitle = parts.find(f => f.properties.n)?.properties.n || 'Trục liên thông'
    const pair = title.split(' – ').map(roadKey).sort().join('|') + '|' + roadKey(subtitle)
    if (!through.has(pair)) through.set(pair, { id: 'axis:' + key, title, subtitle, pieces: new Set() })
    const group = through.get(pair)!
    for (const part of [...sides[0], ...parts, ...sides[1]]) group.pieces.add(part)
  }
  for (const { id, title, subtitle, pieces } of through.values()) {
    geometries.set(id, { type: 'MultiLineString', coordinates: Array.from(pieces, f => f.geometry.coordinates) })
    const name = roadKey(title)
    const text = name + ' ' + roadKey(subtitle)
    entries.push({ item: { kind: 'road', id, title, subtitle }, name, text, tokens: text.split(' ') })
  }
  function search(input: string): Match[] {
    const q = roadKey(input)
    if (!q) return []
    const words = q.split(' ')
    return entries
      .flatMap(({ item, name, text, tokens }) => {
        if (!text.includes(q) && !(text.includes(words[0]) && words.every((w) => tokens.includes(w))))
          return []
        return [{ item, score: name === q ? -3 : name.startsWith(q) ? 1 : text.includes(q) ? 2 : 3 }]
      })
      .sort(
        (a, b) => a.score - b.score || a.item.title.localeCompare(b.item.title, 'vi', { numeric: true }),
      )
      .slice(0, 15)
  }
  return { search, geometries }
}

export function roadSearchResults(db: Store, input: string, streets?: (q: string) => Match[]): Item[] {
  const q = norm(input)
    .replace(/^khu vuc /, '')
    .replace(/^ql ?(\d)/, 'quoc lo $1')
  const short = q.replaceAll(' ', '')
  if (!short) return []
  const list: Match[] = []
  for (const [view, title, alias] of regions) {
    const name = norm(title).replaceAll(' ', '')
    if (!name.includes(short) && !alias.replaceAll(' ', '').includes(short)) continue
    const ring = view === 'Vành đai 2' || view === 'Hai vành đai'
    list.push({
      score: name === short || short === 'dongnai' || (ring && alias.startsWith(short)) ? -5 : -0.5,
      item: {
        kind: ring ? 'road' : 'ward',
        id: 'view:' + view,
        title,
        subtitle: ring ? 'Đường vành đai' : 'Khu vực',
      },
    })
  }
  for (const hit of db.search(q, 'ward')) {
    list.push({ score: hit.score - 1.5, item: { ...hit.item, subtitle: 'Địa bàn' } })
  }
  for (const hit of db.search(q, 'road')) {
    if (hit.item.id !== 'VD2') list.push({ ...hit, score: hit.score - 1.3 })
  }
  for (const { item, score } of streets?.(q) ?? []) {
    list.push({ score, item: { ...item, subtitle: item.subtitle.split(' · ')[0] } })
  }
  const seen = new Set<string>()
  return list
    .sort((a, b) => a.score - b.score)
    .map((m) => m.item)
    .filter((item) => {
      const key = roadKey(item.title) + '|' + norm(item.subtitle)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, 15)
}
