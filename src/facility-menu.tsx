import { useState } from 'react'
import { ArrowLeft, Check, ChevronDown, ChevronRight, Minus, Search } from 'lucide-react'
import { norm, order } from './model'
import {
  defaultSiteIds, facilityIcon, facilityLayers, siteDescription, sitesFor, visibleSites, projectSources,
  type Facility, type FacilityKey, type FacilitySelection, type FacilityVisibility,
} from './road-facilities'

type Props = {
  layers: FacilityVisibility
  change: (key: FacilityKey, value: FacilitySelection) => void
}

export function FacilityRows({ layers, change, open }: Props & { open: (key: FacilityKey) => void }) {
  const visible = visibleSites(layers)
  const count = new Set(visible.flat()).size
  return (
    <section className="facilityRows" aria-label="Bến bãi">
      <label className="extraLayers">Bến bãi <small>{count} vị trí</small></label>
      {facilityLayers.map(({ key, label, located, records }, i) => {
        const { enabled, ids } = layers[key]
        const shown = enabled ? visible[i].length : ids.length
        return (
          <div className="facilityRow" key={key}>
            <button data-items={key} onClick={() => open(key)} aria-label={'Chọn hạng mục · ' + label}
              title={records + ' hồ sơ · ' + located + ' có tọa độ' + (enabled ? ' · Đang chọn ' + shown + ' ghim' : '')}>
              <ChevronRight /><span className={'siteSwatch ' + key} aria-hidden="true" />{label}
              <small className="facilityCount">{(enabled || ids.length > 0) && shown < located ? shown + '/' : ''}{located} ghim</small>
            </button>
            <button data-layer={key} aria-label={label} aria-pressed={enabled}
              onClick={() => change(key, {
                enabled: !enabled,
                ids: ids.length ? ids : defaultSiteIds(key),
              })}>
              <i className={enabled ? 'checked' : ''} />
            </button>
          </div>
        )
      })}
    </section>
  )
}

function category(p: Facility, source: FacilityKey) {
  if (p.projects) return p.status === 'Thi công' ? 'Thi công' : 'Quy hoạch'
  if (p.status === 'Tạm' && source === 'cs9') return 'Bến tạm theo CS9'
  if (p.status === 'Tạm' && source === 'existing') return 'Bến tạm'
  if (p.category.startsWith('Trạm trung chuyển')) return 'Trạm trung chuyển'
  if (p.category.startsWith('Điểm đầu cuối')) return 'Điểm đầu cuối'
  return p.category
}

const categories = [
  'Thi công', 'Quy hoạch',
  'Bến xe khách', 'Bến xe liên tỉnh', 'Bến xe kết nối vùng', 'Bến xe buýt', 'Bến tạm', 'Bến tạm theo CS9',
  'Bãi xe cá nhân', 'Trạm trung chuyển', 'Bến đa phương thức', 'Điểm đầu cuối',
  'Depot xe buýt', 'Bãi hậu cần kỹ thuật', 'Bãi hậu cần xe buýt',
]
const rank = (name: string) => categories.includes(name) ? categories.indexOf(name) : categories.length

export function FacilityPicker({ source, layers, change, back }: Props & { source: FacilityKey; back: () => void }) {
  const [text, search] = useState('')
  const [expanded, expand] = useState(source === 'projects' ? 'Thi công' : '')
  const layer = facilityLayers.find(l => l.key === source)!
  const selected = new Set(layers[source].enabled ? layers[source].ids : [])
  // Match the category before removing accents, so “tạm” won't match “Trung tâm”.
  const query = text.trim().normalize('NFC').toLowerCase() === 'tạm' ? 'ben tam' : norm(text)
  const results = sitesFor(source).filter(p => !query || norm([
    p.name, p.label, category(p, source), siteDescription(p, source), p.id,
    source !== 'cs9' ? p.code568 : '', source !== 'qd568' ? p.codeCS9 : '', p.projectSource,
    p.manager === 'Ngoài danh mục Trung tâm' ? '' : p.manager,
  ].join(' ')).includes(query)).sort((a, b) => order(a.name, b.name))
  const groups = new Map<string, Facility[]>()
  for (const point of results) {
    const name = category(point, source)
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name)!.push(point)
  }
  function update(points: Facility[], on: boolean) {
    const next = new Set(selected)
    for (const p of points) {
      if (on) next.add(p.id)
      else next.delete(p.id)
    }
    change(source, { enabled: next.size > 0, ids: [...next] })
  }
  return (
    <div className="facilityPicker">
      <div className="facilityHead">
        <button className="facilityBack" onClick={back} aria-label="Quay lại lớp bản đồ">
          <ArrowLeft />{layer.label}
          <small aria-live="polite">{selected.size}/{layer.located} ghim</small>
        </button>
        {source === 'projects' && <div className="projectSources" role="group" aria-label="Chọn ghim theo nguồn màu">
          {projectSources.map(s => {
            const sites = sitesFor(source).filter(p => p.projectSource === s.name)
            const count = sites.filter(p => selected.has(p.id)).length
            const all = count === sites.length
            return <button key={s.name} role="checkbox" aria-label={s.name}
              aria-checked={all || (count ? 'mixed' : false)} onClick={() => update(sites, !all)}>
              <span className="projectDot" style={{backgroundColor:s.color}} />
              {s.name} <b>{all ? s.count : count + '/' + s.count}</b>
            </button>
          })}
        </div>}
        <div className="facilitySearch">
          <Search />
          <input type="search" aria-label="Tìm hạng mục" placeholder="Tìm theo tên, loại hoặc mã" value={text}
            onChange={e => search(e.target.value)} />
        </div>
        <div className="facilityBulk">
          <button disabled={results.every(p => selected.has(p.id))} onClick={() => update(results, true)}>
            {query ? 'Chọn kết quả' : 'Chọn tất cả'}
          </button>
          <button disabled={!results.some(p => selected.has(p.id))} onClick={() => update(results, false)}>
            {query ? 'Bỏ chọn kết quả' : 'Bỏ chọn tất cả'}
          </button>
        </div>
      </div>
      {!results.length && <p>Không tìm thấy hạng mục phù hợp.</p>}
      {[...groups].sort(([a], [b]) => rank(a) - rank(b)).map(([name, sites]) => {
        const checked = sites.filter(p => selected.has(p.id)).length
        const all = checked === sites.length
        const isOpen = !!query || name === expanded
        return (
          <section className="facilityGroup" key={name}>
            <div className="facilityRow">
              <button role="checkbox" aria-checked={all || (checked ? 'mixed' : false)} aria-label={name}
                onClick={() => update(sites, !all)}>
                <span className="facilityCheck">{all ? <Check /> : checked ? <Minus /> : null}</span>
              </button>
              <button className="facilityGroupName" onClick={() => expand(isOpen ? '' : name)}
                aria-expanded={isOpen} disabled={!!query}>
                {source === 'projects' && (name === 'Quy hoạch'
                  ? <span className="siteSwatch projects" aria-hidden="true" />
                  : <img alt="" src={facilityIcon(sites[0], source)} width="24" height="24" />)}
                {name}
                <small>{checked}/{sites.length}</small>
                {!query && (isOpen ? <ChevronDown /> : <ChevronRight />)}
              </button>
            </div>
            {isOpen && sites.map(p => (
              <button className="facilitySite" key={p.id} role="checkbox" data-site={p.id}
                aria-checked={selected.has(p.id)} onClick={() => update([p], !selected.has(p.id))}>
                <span className="facilityCheck">{selected.has(p.id) && <Check />}</span>
                <img alt="" src={facilityIcon(p, source)} width={p.projects ? 26 : 20} height={p.projects ? 26 : 20} />
                <span>{p.id === 'D004' ? 'Miền Tây' : p.name}<small>{p.id} · {source === 'qd568' || source === 'cs9'
                  ? siteDescription(p, source)
                  : (p.status === 'Tạm' ? p.category + ' tạm' : p.status) +
                    (p.projectSource ? ' · ' + p.projectSource : p.manager === 'Trung tâm' ? ' · Trung tâm' : '')}</small></span>
              </button>
            ))}
          </section>
        )
      })}
    </div>
  )
}
