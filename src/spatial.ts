import type { Geometry } from 'geojson'
import type { Dataset, Scope } from './model'

let worker: Worker | undefined
let next = 0
export function calculate(geometry: Geometry, data: Dataset): Promise<Scope> {
  if (!worker) {
    worker = new Worker(new URL('./spatial-worker.ts', import.meta.url), { type: 'module' })
    worker.postMessage({
      data: {
        lines: data.routes.flatMap((r) =>
          r.variants.flatMap((v) =>
            v.sections
              ? v.sections.map((section) => [
                  r.code,
                  section.map((pt) => (typeof pt === 'number' ? v.coords[pt] : pt)),
                ])
              : [[r.code, v.coords]],
          ),
        ),
        stops: data.stops.map((s) => [s.id, s.xy]),
        tickets: data.tickets.map((t) => [t.id, t.xy]),
        wards: data.wards.map((w) => [w.id, w.geometry]),
      },
    })
  }
  const w = worker
  const id = ++next
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      w.removeEventListener('message', result)
      w.removeEventListener('error', failed)
    }
    const failed = () => {
      cleanup()
      w.terminate()
      worker = undefined
      reject(new Error('Lỗi xử lý vùng'))
    }
    const result = (e: MessageEvent) => {
      if (e.data.id !== id) return
      cleanup()
      if (e.data.result) resolve(e.data.result)
      else reject(new Error('Vùng không hợp lệ'))
    }
    w.addEventListener('message', result)
    w.addEventListener('error', failed)
    w.postMessage({ geometry, id })
  })
}
