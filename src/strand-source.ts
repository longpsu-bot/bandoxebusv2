import maplibregl from 'maplibre-gl'

import type { XY } from './model'

type Pending = {
  tile: { id: number; z: number; x: number; y: number; config: string }
  resolve: (value: { data: ArrayBuffer }) => void
  reject: (e: unknown) => void
  detach: () => void
}
const protocol = 'busnetwork'
export class StrandSource {
  private worker = new Worker(new URL('./strand-worker.ts', import.meta.url), { type: 'module' })
  private serial = 0
  private pending = new Map<number, Pending>()
  private config = 'a'
  private refreshQueued = false
  private routePaths = new Map<string, XY[][]>()
  onRoute: (code: string) => void = () => {}
  centerlines(code: string) {
    if (!this.routePaths.has(code)) {
      this.routePaths.set(code, [])
      this.worker.postMessage({ route: code })
    }
    return this.routePaths.get(code)!
  }
  constructor(private map: maplibregl.Map) {
    this.worker.onmessage = ({ data }) => {
      if (data.route) {
        if (!data.error) {
          this.routePaths.set(data.route, data.paths)
          this.onRoute(data.route)
        }
        return
      }
      const p = this.pending.get(data.id)
      if (!p) return
      if (p.tile.config !== this.config) {
        p.tile.config = this.config
        this.worker.postMessage(p.tile)
        return
      }
      this.pending.delete(data.id)
      p.detach()
      if (data.error) p.reject(new Error(data.error))
      else p.resolve({ data: data.data })
    }
    this.worker.onerror = (e) => this.clear(new Error(e.message))
    maplibregl.addProtocol(
      protocol,
      ({ url }, controller) =>
        new Promise((resolve, reject) => {
          const id = ++this.serial
          const u = new URL(url)
          const [z, x, y] = u.pathname.slice(1).split('/').map(Number)
          const tile = { id, z, x, y, config: this.config }
          const abort = () => {
            this.pending.delete(id)
            reject(new DOMException('Tile cancelled', 'AbortError'))
          }
          if (controller.signal.aborted) {
            abort()
            return
          }
          controller.signal.addEventListener('abort', abort, { once: true })
          this.pending.set(id, {
            tile,
            resolve,
            reject,
            detach: () => controller.signal.removeEventListener('abort', abort),
          })
          this.worker.postMessage(tile)
        }),
    )
  }
  install() {
    this.map.addSource('lines', {
      type: 'vector',
      tiles: [protocol + '://map/{z}/{x}/{y}'],
      minzoom: 6,
      maxzoom: 18,
      promoteId: 'key',
    })
  }
  configure(automatic: boolean, parallel: boolean, codes: string[] | null) {
    const mode = automatic ? (parallel ? 'a' : 'b') : parallel ? 'p' : 's'
    const next = mode + (codes === null ? '' : codes.length ? codes.join(',') : '-')
    if (next === this.config) return
    this.config = next
    // Apply at most one change per frame, after MapLibre resumes any
    // tile manager paused by concurrent layout or layer changes.
    if (this.refreshQueued) return
    this.refreshQueued = true
    this.map.once('render', () => {
      this.refreshQueued = false
      this.map.refreshTiles('lines')
    })
    this.map.triggerRepaint()
  }
  private clear(err: Error) {
    this.pending.forEach((p) => {
      p.detach()
      p.reject(err)
    })
    this.pending.clear()
  }
  destroy() {
    this.clear(new DOMException('Map removed', 'AbortError'))
    this.worker.terminate()
    maplibregl.removeProtocol(protocol)
  }
}
