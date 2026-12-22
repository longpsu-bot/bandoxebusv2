import { StopIcon, PointIcon } from './points'
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  FileJson,
  FileSpreadsheet,
  Download,
  Footprints,
  TrainFront,
  X,
} from 'lucide-react'
import { Store, View, Selection, Walk, fc, ft, line, pt, num, saveFile, order } from './model'
import { useEffect, useRef } from 'react'
import './metro.css'

type Transfers = NonNullable<View['metro']>
const meters = (w: Walk) => num(Math.round(w.m)) + ' m'
const fromExit = (w: Walk) => (w.exit ? 'Lối ra ' + w.exit : 'Lối ra ga')
const via = (w: Walk) =>
  [fromExit(w), w.bridge && 'Cầu bộ hành', w.stairs && 'Cầu thang'].filter(Boolean).join(' · ')
const busCodes = (db: Store, w: Walk) =>
  db.s
    .get(w.stop)!
    .routes.filter((c) => !['MRT1', 'SWB1'].includes(c))
    .sort(order)

export async function exportMetro(fmt: string, db: Store, t: Transfers) {
  const groups = t.current ? [t.current] : t.stations
  const pairs = groups.flatMap((a) =>
    a.walks.map((w) => ({
      station: a.station,
      w,
      stop: db.s.get(w.stop)!,
      codes: busCodes(db, w).join(', '),
    })),
  )
  const title = 'Metro và Buýt · ' + (t.current?.station.name ?? 'Metro số 1')
  const filename = 'Metro_Buyt_' + (t.current?.station.ref || 'M1') + '_' + t.limit + 'm'
  if (fmt === 'geojson') {
    const features = [
      ...groups.map(({ station: s }) => ft(pt(s.xy), { ga: s.name, ma_ga: s.ref })),
      ...pairs.flatMap(({ station, w, stop, codes }) => {
        const props = {
          ga: station.name,
          tram: stop.name,
          ma_tram: stop.ref,
          loi_ra: fromExit(w),
          doan_noi_m: w.linked,
          di_bo_m: w.m,
          tuyen: codes,
          cau_thang: w.stairs,
          cau_bo_hanh: w.bridge,
        }
        return [ft(pt(stop.xy), props), ft(line(w.path), props)]
      }),
    ]
    saveFile(
      new Blob([JSON.stringify(fc(features))], { type: 'application/geo+json' }),
      filename + '.geojson',
    )
  } else {
    const { workbook } = await import('./excel')
    saveFile(
      await workbook(
        title,
        'Quãng đi bộ ước tính từ lối ra ga đến trạm, tối đa ' +
          num(t.limit) +
          ' m. Chỉ tính các trạm có đường đi nối với ga.',
        [
          [
            'Kết nối',
            [
              'Ga',
              'Lối ra',
              'Mã trạm',
              'Điểm dừng',
              'Đường',
              'Đi bộ (m)',
              'Trong đó đoạn nối (m)',
              'Tuyến buýt',
              'Cầu thang',
              'Cầu bộ hành',
            ],
            pairs.map(({ station, w, stop, codes }) => [
              station.name,
              fromExit(w),
              stop.ref,
              stop.name,
              stop.street,
              Math.round(w.m),
              Math.round(w.linked),
              codes,
              w.stairs ? 'Có' : '',
              w.bridge ? 'Có' : '',
            ]),
          ],
          [
            'Ga metro',
            ['Ga', 'Trạm buýt', 'Số tuyến', 'Tuyến buýt'],
            groups.map((a) => [
              a.station.name,
              a.hasPath ? a.walks.length : 'Chưa xác định',
              a.hasPath ? a.codes.size : 'Chưa xác định',
              [...a.codes].sort(order).join(', '),
            ]),
          ],
        ],
      ),
      filename + '.xlsx',
    )
  }
}

type Props = {
  db: Store
  view: View
  sel: Selection
  change: (values: Partial<Selection>) => void
  route: (code: string) => void
  hover: (code?: string) => void
  ink: (code: string) => string
  toggle: () => void
  menu: boolean
  download: (fmt: string) => void
}
export function MetroPanel({ db, view, sel, change, route, hover, ink, toggle, menu, download }: Props) {
  const { stations, limit, current, walks, walk } = view.metro!
  const active = useRef<HTMLDivElement>(null)
  useEffect(() => {
    active.current?.scrollIntoView({ block: 'nearest' })
  }, [walk?.stop])
  const chooseStation = (station?: number) => change({ station, walkingTo: undefined, tab: 'stops' })
  const chooseStop = (w: Walk) => change({ walkingTo: walk === w ? undefined : w.stop, tab: 'stops' })
  const selectedTab = sel.tab === 'routes' ? 'routes' : 'stops'
  const codes = new Set(stations.flatMap((a) => [...a.codes]))
  const stopIds = new Set(stations.flatMap((a) => a.walks.map((w) => w.stop)))
  return (
    <>
      <div className="sideHead metroHead">
        <div className="title">
          {current && (
            <button aria-label="Danh sách ga" onClick={() => chooseStation()}>
              <ArrowLeft />
            </button>
          )}
          <h1>{current?.station.name || 'Metro và Buýt'}</h1>
          {current && (
            <label className="stationSwitch" title="Đổi ga">
              <ChevronDown />
              <select
                aria-label="Đổi ga"
                value={current.station.id}
                onChange={(e) => chooseStation(Number(e.target.value))}
              >
                {stations.map((a) => (
                  <option key={a.station.id} value={a.station.id}>
                    {a.station.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="toolSlot export" data-menu>
            <button aria-label="Xuất dữ liệu" title="Xuất dữ liệu" onClick={toggle}>
              <Download />
            </button>
            {menu && (
              <div className="drop tools">
                <label>Kết nối trong {num(limit)} m</label>
                <button onClick={() => download('xlsx')}>
                  <FileSpreadsheet />
                  Excel (.xlsx)
                </button>
                <button onClick={() => download('geojson')}>
                  <FileJson />
                  GeoJSON
                </button>
              </div>
            )}
          </div>
        </div>
        {!current && (
          <div className="stats">
            <div>
              <b>{stations.length}</b>
              <span>Ga metro</span>
            </div>
            <div>
              <b>{stopIds.size}</b>
              <span>Trạm buýt</span>
            </div>
            <div>
              <b>{codes.size}</b>
              <span>Tuyến buýt</span>
            </div>
          </div>
        )}
        <div className="walkLimit">
          <label>
            <Footprints />
            Đi bộ tối đa
          </label>
          <div>
            {[300, 500, 800, 1000].map((n) => (
              <button
                key={n}
                aria-pressed={limit === n}
                onClick={() => change({ limit: n, walkingTo: walk && walk.m <= n ? walk.stop : undefined })}
              >
                {n === 1000 ? '1 km' : n + ' m'}
              </button>
            ))}
          </div>
        </div>
      </div>
      {current ? (
        <div className="tabs transferTabs">
          {(
            [
              ['stops', 'Trạm buýt', walks.length],
              ['routes', 'Tuyến buýt', view.routes.length],
            ] as const
          ).map(([tab, label, total]) => (
            <button
              key={tab}
              className={tab === selectedTab ? 'active' : ''}
              onClick={() => change({ tab, walkingTo: undefined })}
            >
              {label}
              <span>{current.hasPath ? total : '—'}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="lineHeading">
          <PointIcon kind="metro" size={21} />
          Metro số 1 <span>Trạm</span>
          <span>Tuyến</span>
        </div>
      )}
      <div className="rows transferRows" key={String(sel.station) + selectedTab + limit}>
        {!current ? (
          stations.map((a, i) => (
            <button
              key={a.station.id}
              className="row railStation"
              onClick={() => chooseStation(a.station.id)}
            >
              <span className="railNode">{(i + 1).toString().padStart(2, '0')}</span>
              <span className="rowText">
                <b>{a.station.name.replace(/^Ga /, '')}</b>
                <small>
                  {!a.hasPath
                    ? 'Chưa xác định đường đi'
                    : a.walks.length
                      ? 'Trạm gần nhất · ' + meters(a.walks[0])
                      : 'Chưa có trạm trong ' + num(limit) + ' m'}
                </small>
              </span>
              <span>{a.hasPath ? a.walks.length : '—'}</span>
              <span>{a.hasPath ? a.codes.size : '—'}</span>
              <ChevronRight />
            </button>
          ))
        ) : !walks.length ? (
          <div className="empty">
            {current.hasPath
              ? 'Chưa có trạm trong khoảng cách đã chọn. Hãy tăng giới hạn đi bộ.'
              : 'Chưa xác định được đường đi bộ từ lối ra ga đến các trạm gần đây.'}
          </div>
        ) : selectedTab === 'stops' ? (
          walks.map((w) => {
            const stop = db.s.get(w.stop)!,
              open = walk === w,
              routes = busCodes(db, w)
            return (
              <div key={w.stop} className={'transfer' + (open ? ' open' : '')} ref={open ? active : null}>
                <button className="row walkRow" aria-expanded={open} onClick={() => chooseStop(w)}>
                  <StopIcon stop={stop} size={24} />
                  <span className="rowText">
                    <b>{stop.name}</b>
                    <small>{[stop.ref, stop.street].filter(Boolean).join(' · ')}</small>
                    {!open && (
                      <span className="miniCodes">
                        {routes.slice(0, 5).map((c) => (
                          <i key={c} style={{ color: ink(c) }}>
                            {c}
                          </i>
                        ))}
                        {routes.length > 5 && '+' + (routes.length - 5)}
                      </span>
                    )}
                  </span>
                  <strong>{meters(w)}</strong>
                  {open ? <X /> : <ChevronRight />}
                </button>
                {open && (
                  <div className="transferInfo">
                    <div>
                      <Footprints />
                      {via(w)}
                    </div>
                    <div className="walkCodes">
                      {routes.map((c) => (
                        <button
                          style={{ color: ink(c) }}
                          key={c}
                          onClick={() => route(c)}
                          onMouseEnter={() => hover(c)}
                          onMouseLeave={() => hover()}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          })
        ) : (
          view.routes.map((r) => {
            const near = walks.filter((w) => db.s.get(w.stop)!.routes.includes(r.code))
            return (
              <div
                key={r.code}
                className="metroRoute"
                onMouseEnter={() => hover(r.code)}
                onMouseLeave={() => hover()}
              >
                <button className="row" onClick={() => route(r.code)}>
                  <span className="badge" style={{ color: ink(r.code) }}>
                    {r.code}
                  </span>
                  <span className="rowText">
                    <b>{r.name}</b>
                    <small>
                      {near.length} trạm trong {num(limit)} m
                    </small>
                  </span>
                  <ChevronRight />
                </button>
                <button className="nearest" onClick={() => chooseStop(near[0])}>
                  <Footprints />
                  {meters(near[0])} · {db.s.get(near[0].stop)!.name}
                </button>
              </div>
            )
          })
        )}
      </div>
      <div className="walkNote">
        Quãng đi bộ ước tính từ lối ra ga đến trạm.{' '}
        <span>{current ? 'Chọn trạm để xem đường đi.' : 'Chọn ga để xem các trạm và tuyến buýt.'}</span>
      </div>
    </>
  )
}
