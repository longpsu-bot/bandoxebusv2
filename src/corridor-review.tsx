import { ZoomIn } from 'lucide-react'
import { roadInk } from './road-palette'
import { serviceColor } from './review-buses'
import { facilityKeyIcon } from './road-facilities'
import { symbolUrl } from './transport-symbols'
import './corridor-review.css'

export function RoadViews({ review, change }: { review: boolean; change: (value: boolean) => void }) {
  return (
    <div className="roadViews" role="group" aria-label="Chế độ xem trục đường">
      <button aria-pressed={review} onClick={() => change(true)}>
        Rà soát buýt
      </button>
      <button aria-pressed={!review} onClick={() => change(false)}>
        30 trục thống kê
      </button>
    </div>
  )
}

export function RoadReviewLegend({
  transport,
  bus,
  facilities,
  roads,
  metro,
  mainOnly,
  labels,
  toggleLabels,
  toggleBus,
  setOverlay,
  toggleMain,
  zoom,
}: {
  transport: React.ReactNode
  bus: boolean
  facilities: boolean
  roads: boolean
  metro: boolean
  mainOnly: boolean
  labels: boolean
  toggleLabels: () => void
  toggleBus: () => void
  setOverlay: (roads: boolean, bus: boolean) => void
  toggleMain: () => void
  zoom: (region: 'Vành đai 2' | 'Hai vành đai') => void
}) {
  const combined = roads && bus
  return (
    <div className="reviewLegend" role="group" aria-label="Chú giải trục đường">
      {bus && (
        <div className="serviceScale">
          <span>
            <i style={{ height: 4, backgroundColor: combined ? serviceColor : roadInk.bus }} />
            Buýt trên trục chính
          </span>
          <strong>Phóng gần để xem từng chiều</strong>
        </div>
      )}
      {bus && !mainOnly && (
        <div className="reviewCoverage">
          <span>
            <i className="reviewLocalBus" style={{ borderColor: roadInk.localBus }} />
            Lộ trình khác
          </span>
        </div>
      )}
      {roads && (
        <>
          {!bus && (
            <div className="reviewRoadRank">
              <span><i className="reviewRank1" style={{ borderColor: roadInk.regional }} />Trục liên vùng</span>
              <span><i className="reviewRank2" style={{ borderColor: roadInk.urban }} />Trục đô thị</span>
            </div>
          )}
          <div className="ringKey">
            {([2, 3] as const).map((ring) => (
              <button
                key={ring}
                onClick={() => zoom(ring === 2 ? 'Vành đai 2' : 'Hai vành đai')}
                title={'Xem Vành đai ' + ring}
              >
                <i style={{ backgroundColor: ring === 2 ? roadInk.ring2 : roadInk.ring3 }} />
                Vành đai {ring}
                <ZoomIn />
              </button>
            ))}
            <span title="Đoạn vành đai đang thi công theo dữ liệu OpenStreetMap">
              <i className="ringPending" style={{ borderColor: roadInk.muted }} />
              Thi công
            </span>
          </div>
        </>
      )}
      {(metro || roads || facilities) && <div>
        {metro && (
          <span>
            <img src={symbolUrl('metro')} width="17" height="17" alt="" />
            Metro số 1
          </span>
        )}
        {roads && (
          <span>
            <i className="reviewHighway" style={{ borderColor: roadInk.highway, backgroundColor: roadInk.highwayCore }} />
            Cao tốc
          </span>
        )}
        {facilities && (
          <span>
            <img src={facilityKeyIcon} width="17" height="17" alt="" /> Bến bãi
          </span>
        )}
      </div>}
      {transport}
      <div className="roadSwitches">
        <button
          className="mainRoadToggle"
          role="switch"
          aria-checked={mainOnly}
          onClick={toggleMain}
          title="Giới hạn nét buýt và kết quả tìm đường ở các trục chính"
        >
          <img src={symbolUrl('axis')} width="20" height="20" alt="" />
          Chỉ trục chính
          <i aria-hidden="true" />
        </button>
        <button
          className="busRoadToggle"
          role="switch"
          aria-checked={bus}
          aria-label="Trục có lộ trình xe buýt"
          title="Tắt để xem trục đường màu xám"
          onClick={toggleBus}
        >
          Trục có buýt
          <i aria-hidden="true" />
        </button>
        <button
          className="roadLabelToggle"
          role="switch"
          aria-label="Nhãn bản đồ"
          title="Hiện hoặc ẩn tên đường, địa danh, bến bãi và ga"
          aria-checked={labels}
          onClick={toggleLabels}
        >
          Nhãn
          <i aria-hidden="true" />
        </button>
      </div>
      <div className="overlayModes" role="group" aria-label="So sánh trục đường và lộ trình buýt">
        {([
          ['Trục đường', true, false, roadInk.regional],
          ['Lộ trình buýt', false, true, roadInk.bus],
          ['Chồng lớp', true, true, serviceColor],
        ] as const).map(([label, showRoads, showBus, ink]) => (
          <button
            key={label}
            aria-pressed={roads === showRoads && bus === showBus}
            onClick={() => setOverlay(showRoads, showBus)}
          >
            <i style={{ backgroundColor: ink }} />
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}
