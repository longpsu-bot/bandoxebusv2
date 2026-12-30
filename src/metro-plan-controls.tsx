import { ArrowLeft, ChevronRight, Scan, ZoomIn } from 'lucide-react'
import { years, lineCodes, planLines, planStations, railColors, type PlanState, type Year } from './metro-plans'
import { PointIcon } from './points'
import './metro-plan.css'

type Controls = { value: PlanState; change: (state: PlanState) => void; open: (year: Year) => void }

export function PlanRows({ value, change, open, current, toggleCurrent }: Controls & {
  current: boolean; toggleCurrent: () => void
}) {
  const year = value.year
  return (
    <div className="planRows">
      <div className="planTitle"><PointIcon kind="metro" size={20} />Metro</div>
      <div className="planYears" role="group" aria-label="Chọn mốc metro">
        <button data-layer="metroLine" aria-pressed={current}
          title="Hiện tại · Metro số 1" onClick={toggleCurrent}>Hiện tại</button>
        {years.map(y => (
          <button key={y} data-layer={'metro' + y} aria-pressed={year === y}
            title={'Kịch bản Metro ' + y} onClick={() => change({ ...value, year: year === y ? undefined : y })}>
            {y}
          </button>
        ))}
      </div>
      {year ? (
        <button className="planSummary" data-items={'metro' + year} onClick={() => open(year)}>
          {value.selected[year].length} tuyến · {value.stations[year]
            ? planStations(year, value.selected[year]).length + ' vị trí ga' : 'Đang ẩn ga'}
          <ChevronRight size={15} />
        </button>
      ) : <span className="planSummary">{current ? 'Metro số 1 · 14 ga' : 'Đang ẩn metro'}</span>}
    </div>
  )
}

export function PlanPicker({ value, change, back, focus, year }: Omit<Controls, 'open'> & {
  year: Year; back: () => void; focus: (year: Year, code?: string) => void
}) {
  const lines = planLines(year)
  const selected = value.year === year ? value.selected[year] : []
  const stations = value.stations[year]
  function select(codes: string[]) {
    change({
      ...value, year: codes.length ? year : undefined,
      selected: { ...value.selected, [year]: codes.length ? codes : lineCodes(year) },
    })
  }
  return (
    <div className="drop layerDrop planPicker">
      <div className="planHeader">
        <button className="planBack" onClick={back}><ArrowLeft size={16} />Metro theo năm</button>
        <button title="Xem toàn mạng metro" aria-label="Xem toàn mạng metro"
          onClick={() => { select(lineCodes(year)); focus(year) }}><Scan size={17} /></button>
      </div>
      <div className="planSubTitle">Kịch bản Metro {year}</div>
      <button data-layer="plan-stations" aria-pressed={stations} disabled={!selected.length}
        onClick={() => change({ ...value, stations: { ...value.stations, [year]: !stations } })}>
        Ga theo tuyến<small>{planStations(year, selected).length} vị trí</small>
        <i className={stations ? 'checked' : ''} />
      </button>
      <button className="planAll" onClick={() => select(selected.length === lines.length ? [] : lineCodes(year))}>
        {selected.length === lines.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
        <small>{selected.length}/{lines.length} tuyến</small>
      </button>
      {lines.map(({ code, name }) => {
        const on = selected.includes(code)
        return <div className="planLine" key={code}>
          <button data-plan={code} aria-pressed={on} onClick={() =>
            select(on ? selected.filter(c => c !== code) : [...selected, code])}>
            <span><strong style={{ color: railColors[code] }}><b />{code}
              <small>{planStations(year, [code]).length} ga</small></strong>{name}</span>
            <i className={on ? 'checked' : ''} />
          </button>
          <button title={'Xem riêng ' + code} aria-label={'Xem riêng ' + code}
            onClick={() => { select([code]); focus(year, code) }}><ZoomIn size={17} /></button>
        </div>
      })}
      <p>Ga chung được tính một lần trong tổng số vị trí. Tên bắt đầu bằng “Ga gần” dùng địa điểm lân cận làm mốc.</p>
    </div>
  )
}

export function PlanKey({ value, open }: Pick<Controls, 'value' | 'open'>) {
  const y = value.year
  if (!y) return null
  const selected = value.selected[y]
  return <button data-menu className="planKey" onClick={() => open(y)} title="Chọn tuyến và ga metro">
    <PointIcon kind="metro" size={18} /><strong>Metro {y}</strong>
    <span>{selected.length === 1 ? selected[0] : selected.length + ' tuyến'}
      {value.stations[y] && ' · ' + planStations(y, selected).length + ' vị trí ga'}</span>
    <ChevronRight size={14} />
  </button>
}
