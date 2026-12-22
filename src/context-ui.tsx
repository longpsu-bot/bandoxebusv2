import { useEffect, useState, useRef } from 'react'
import { GraduationCap, Building2, Users, House, ChevronDown, Copy } from 'lucide-react'
import {
  type Overlay,
  type Place,
  type Tag,
  overlayKeys,
  accessKeys,
  accessNames,
  overlayNames,
  placeIndex,
  streetIndex,
  type Match,
} from './context'
import { Store, num, Scope, norm, assessment, describeWalk } from './model'
import { hues } from './context-map'

export const overlayIcons = {
  school: GraduationCap,
  apartment: Building2,
  population: Users,
  residential: House,
}
type Index = (q: string, limit?: number) => Match[]
type Catalog = Partial<Record<'road' | Place, Index>>
export function useCatalog(db: Store, searching: boolean, tag: Tag, q: string, roads: boolean) {
  const [indexes, update] = useState<Catalog>({})
  const [errors, fail] = useState<string[]>([])
  const pending = useRef(new Set<string>())
  const code = /^(?:tuyen )?(?:\d+[a-z]*|\d+ \d+|mrt1|swb1)$/.test(norm(q))
  const needRoad = roads || (searching && (tag === 'road' || (tag === 'all' && !code)))
  const needPlaces = searching && norm(q).length >= 2 && !(code && tag === 'all')
  useEffect(() => {
    for (const k of ['road', 'school', 'apartment', 'residential'] as const) {
      if (indexes[k] || pending.current.has(k)) continue
      if (k === 'road' ? !needRoad : !needPlaces || (tag !== 'all' && k !== tag)) continue
      pending.current.add(k)
      fail((prev) => prev.filter((x) => x !== k))
      const get = k === 'road' ? streetIndex(db) : placeIndex(k, db)
      get
        .then((index) => update((prev) => ({ ...prev, [k]: index })))
        .catch(() => fail((prev) => [...prev, k]))
        .finally(() => pending.current.delete(k))
    }
  }, [db, needRoad, needPlaces, tag])
  const waiting =
    (needRoad && !indexes.road && !errors.includes('road')) ||
    (needPlaces &&
      (['school', 'apartment', 'residential'] as const).some(
        (k) => (tag === 'all' || tag === k) && !indexes[k] && !errors.includes(k),
      ))
  return { indexes, errors, waiting }
}
export function together(db: Store, q: string, tag: Tag, indexes: Catalog) {
  const list = db.search(q, tag)
  const known = new Set(
    list.filter((x) => x.item.kind === 'road').map((x) => norm(x.item.title).replace(/^duong /, '')),
  )
  for (const [kind, find] of Object.entries(indexes)) {
    if (tag !== 'all' && tag !== kind) continue
    if (kind !== 'road' && norm(q).length < 2) continue
    const additional = find(q)
    for (const row of additional) {
      if (kind === 'road' && known.has(norm(row.item.title).replace(/^duong /, ''))) row.score += 3
      if (kind === 'road' && /^\d+$/.test(norm(q)) && tag === 'all') row.score += 3
      list.push(row)
    }
  }
  return list
    .sort((a, b) => a.score - b.score)
    .slice(0, 15)
    .map((x) => x.item)
}
export function Potential({
  scope,
  active,
  toggle,
  notify,
}: {
  notify: (msg: string) => void
  scope: Scope
  active: Overlay[]
  toggle: (key: Overlay) => void
}) {
  const a = scope.indicators!
  const [manual, show] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(assessment(scope))
      notify('Đã sao chép nhận xét về vùng đã chọn.')
    } catch {
      show(true)
    }
  }
  const external = describeWalk(a, 'external', true)
  const partial = a.coverage != null && a.coverage < 0.9995
  const status = !scope.busRoutes
    ? 'Chưa ghi nhận tuyến buýt đi qua'
    : !scope.busStops
      ? 'Có tuyến đi qua, chưa có trạm buýt đang khai thác'
      : num(scope.busRoutes) + ' tuyến buýt · ' + num(scope.busStops) + ' trạm đang khai thác'

  const missing = a.school == null || a.apartment == null || a.residentialHa == null || a.coverage == null
  return (
    <div className="potentialBlock">
      <details open className="potential">
        <summary>
          Tiềm năng khu vực <ChevronDown size={15} />
        </summary>
        <p className={scope.busRoutes && scope.busStops ? 'served' : 'gap'}>{status}</p>
        <div className="metrics">
          <div className="accessRow accessHead">
            <span>Đi bộ đến trạm</span>
            <span>Trong vùng</span>
            <span>Trên 500 m</span>
            <span>Chưa rõ</span>
          </div>
          {accessKeys.map((key) => {
            const w = a.walk?.[key],
              n = a[key],
              Icon = overlayIcons[key]
            return (
              <button
                className="accessRow"
                key={key}
                data-access={key}
                aria-pressed={active.includes(key)}
                onClick={() => toggle(key)}
                title={
                  (active.includes(key) ? 'Ẩn ' : 'Hiện ') +
                  overlayNames[key].toLowerCase() +
                  (w ? ' · Trong 500 m có ' + num(w.within) : '')
                }
              >
                <span>
                  <Icon size={15} color={hues[key]} />
                  {accessNames[key]}
                </span>
                <b>{n == null ? '—' : num(n)}</b>
                <strong>{w && !(w.unknown && !w.within && !w.over) ? num(w.over) : '—'}</strong>
                <span>{w ? num(w.unknown) : '—'}</span>
              </button>
            )
          })}
          <button
            className="landMetric"
            aria-pressed={active.includes('residential')}
            onClick={() => toggle('residential')}
            title="Bật hoặc tắt khu dân cư"
          >
            <House size={14} color={hues.residential} /> Đất ở{' '}
            <b>
              {a.residentialHa == null
                ? '—'
                : a.residentialHa > 0 && a.residentialHa < 0.01
                  ? '< 0,01'
                  : num(a.residentialHa, 2)}{' '}
              ha
            </b>
          </button>
        </div>
        <details className="walkNote">
          <summary>
            Tính cả trạm ngoài vùng <ChevronDown size={13} />
          </summary>
          {external && <div>Trong nhóm đi bộ tối đa 500 m, {external} có trạm gần nhất ngoài vùng.</div>}
          Đo theo mạng đi bộ từ tâm ô dân số hoặc vị trí cơ sở đến trạm buýt đang khai thác. “Chưa rõ” gồm các
          trường hợp thiếu lối nối hoặc chưa xác định được đường đi.
        </details>
        <small>
          {missing ? 'Một số lớp chưa tải được. ' : ''}
          {a.coverage === 0
            ? 'Chưa có dữ liệu dân số trong vùng.'
            : a.coverage != null
              ? 'Dân số 2026 · ' +
                (partial
                  ? 'Có dữ liệu trên ' +
                    (a.coverage < 0.01 ? '< 1' : num(a.coverage * 100, 1)) +
                    '% diện tích.'
                  : 'Ước tính theo ô khoảng 100 m.')
              : ''}{' '}
          {accessKeys.some((key) => a[key] != null && !a.walk?.[key]) ? 'Chưa tải đủ dữ liệu đi bộ.' : ''}
        </small>
      </details>
      <button className="copyAssessment" onClick={copy}>
        <Copy size={14} /> Sao chép nhận xét
      </button>
      {manual && (
        <textarea
          readOnly
          aria-label="Nhận xét về khu vực"
          autoFocus
          onFocus={(e) => e.target.select()}
          onBlur={() => show(false)}
          value={assessment(scope)}
        />
      )}
    </div>
  )
}
export function ContextLegend({ active, toggle }: { active: Overlay[]; toggle: (k: Overlay) => void }) {
  return (
    <div className="mapContext">
      {overlayKeys
        .filter((key) => active.includes(key))
        .map((key) => {
          const Icon = overlayIcons[key]
          return (
            <button key={key} onClick={() => toggle(key)} title={'Ẩn lớp ' + overlayNames[key].toLowerCase()}>
              <Icon size={15} color={hues[key]} />
              {key === 'population' ? (
                <>
                  Người/km²{' '}
                  <span className="density">
                    0 <i /> 40.000+
                  </span>
                </>
              ) : (
                overlayNames[key]
              )}
            </button>
          )
        })}
    </div>
  )
}
