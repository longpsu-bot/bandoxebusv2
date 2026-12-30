import { ArrowLeft, ChevronRight, Ship, ZoomIn } from 'lucide-react'
import { operatorUrl, service, waterways } from './waterbus'
import './waterbus.css'

type Props = { enabled: string[]; open: () => void; toggle: () => void }

export function WaterKey({ enabled, open, toggle }: Props) {
  const live = enabled.includes(service)
  return (
    <div data-menu className="waterKey">
      <button className="waterToggle" role="switch" aria-checked={!!enabled.length}
        onClick={toggle} title="Bật hoặc tắt lớp buýt sông">Buýt sông<i /></button>
      <button className="waterLegendOpen" onClick={open} title="Chọn tuyến buýt sông" aria-label="Chọn tuyến buýt sông">
        {live && <span><i className="waterStroke" />Hiện hữu</span>}
        {enabled.some(c => c !== service) && <span><i className="waterStroke proposed" />Tham khảo</span>}
        {!enabled.length && <span>Chọn tuyến</span>}
        <ChevronRight size={14} />
      </button>
    </div>
  )
}

export function WaterRow({ enabled, open, toggle }: Props) {
  return (
    <div className="waterRow">
      <button onClick={open} data-items="waterbus"><Ship size={16} />Buýt sông
        <small>{enabled.length}/4</small><ChevronRight size={15} />
      </button>
      <button data-layer="waterbus" aria-label="Hiện các tuyến buýt sông"
        aria-pressed={!!enabled.length} onClick={toggle}><i className={enabled.length ? 'checked' : ''} /></button>
    </div>
  )
}

export function WaterPicker({ enabled, back, change, focus }: {
  enabled: string[]
  back: () => void
  change: (codes: string[]) => void
  focus: (code: string) => void
}) {
  return (
    <div className="drop tools layerDrop waterPicker">
      <button className="waterBack" onClick={back}><ArrowLeft size={16} />Buýt sông
        <small>{enabled.length}/4 tuyến</small>
      </button>
      {waterways.map(({ code, number, name, color }) => {
        const on = enabled.includes(code)
        const live = code === service
        return <div key={code}>
          {live && <label>Đang khai thác</label>}
          {number === 3 && <label className="extraLayers">Hướng tuyến tham khảo · Phụ lục VII</label>}
          <div className="waterChoice">
            <button data-water={code} aria-pressed={on}
              onClick={() => change(on ? enabled.filter(k => k !== code) : [...enabled, code])}>
              <span>
                <strong><b style={{ borderColor: color, borderStyle: live ? 'solid' : 'dashed' }} />
                  {live ? 'SWB1' : 'Tuyến ' + number + ' · ' + code}
                </strong>
                {name}
              </span>
              <i className={on ? 'checked' : ''} />
            </button>
            <button className="waterFocus" aria-label={'Xem toàn tuyến ' + code}
              title="Xem toàn tuyến" onClick={() => { if (!on) change([...enabled, code]); focus(code) }}>
              <ZoomIn size={17} />
            </button>
          </div>
          {live && <p><a href={operatorUrl} target="_blank" rel="noopener">Saigon Waterbus</a> giới thiệu 8 bến.
            Dữ liệu eBMS ghi nhận 5 bến.</p>}
        </div>
      })}
      <p>Các mốc trên tuyến 3, 4, 5 dùng để đối chiếu hướng đi. Chưa có danh sách bến dừng được xác nhận.</p>
    </div>
  )
}
