import { fromGeojsonVt, type Feature } from '@maplibre/vt-pbf'
type XY = [number, number]
type Run = { kind: string; points: XY[] }
type Graph = {
  nodes: XY[]
  groups: number[][]
  paths: [number, number[]][]
  routes: [string, string][]
}
const tileSize = 512,
  extent = 8192,
  buffer = 76
const scale = extent / tileSize
const pitch = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0.2, 0.52, 1.0, 1.72, 2.4, 2.95, 3.55, 4.05, 4.55, 5.1]
const span = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0.35, 1.15, 2.7, 4.9, 8.6, 14, 22, 36, 59, 108]

function project([lng, lat]: XY): XY {
  const phi = (lat * Math.PI) / 180e6
  return [lng / 360e6 + 0.5, 0.5 - Math.asinh(Math.tan(phi)) / (2 * Math.PI)]
}

// Simplify in screen pixels, then round turns. All neighboring tiles use the
// same whole-path coordinates, including the transitions into a fork.
function smooth(raw: XY[], tolerance = 0.36): XY[] {
  const n = raw.length - 1,
    keep = new Uint8Array(n + 1),
    work = [0, n]
  keep[0] = keep[n] = 1
  while (work.length) {
    const hi = work.pop()!,
      lo = work.pop()!,
      [x, y] = raw[lo]
    const dx = raw[hi][0] - x,
      dy = raw[hi][1] - y,
      s = dx * dx + dy * dy
    let best = tolerance ** 2,
      mid = 0
    for (let i = lo + 1; i < hi; i++) {
      const u = raw[i][0] - x,
        v = raw[i][1] - y
      const a = s ? Math.max(0, Math.min(1, (dx * u + dy * v) / s)) : 0
      const d = (u - a * dx) ** 2 + (v - a * dy) ** 2
      if (d > best) {
        best = d
        mid = i
      }
    }
    if (mid) {
      keep[mid] = 1
      work.push(lo, mid, mid, hi)
    }
  }
  const p = raw.filter((_, i) => keep[i]),
    out = [p[0]]
  for (let i = 1; i < p.length - 1; i++) {
    const [x, y] = p[i],
      ax = p[i - 1][0] - x,
      ay = p[i - 1][1] - y,
      bx = p[i + 1][0] - x,
      by = p[i + 1][1] - y
    const a = Math.sqrt(ax * ax + ay * ay),
      b = Math.sqrt(bx * bx + by * by)
    const turn = (ax * bx + ay * by) / (a * b)
    const cut = Math.min(4.2, 0.44 * a, 0.44 * b)
    if (cut < 0.8 || turn < -0.99 || turn > 0.55) {
      out.push(p[i])
      continue
    }
    const steps = turn < -0.5 ? 2 : 4
    for (let j = 0; j <= steps; j++) {
      const t = j / steps,
        u = ((1 - t) ** 2 * cut) / a,
        v = (t * t * cut) / b
      out.push([x + ax * u + bx * v, y + ay * u + by * v])
    }
  }
  out.push(p[p.length - 1])
  return out
}

// A route keeps its position across a run in either travel direction. A turn
// or a change of membership gets a short taper, not disconnected offset pieces.
function strand(
  seq: number[],
  route: number,
  nodes: XY[],
  groups: number[][],
  z: number,
  spread: boolean,
  overview: boolean,
): Run[] {
  const world = tileSize * 2 ** z
  const runs: Run[] = []
  let coords: XY[] = []
  const endRun = (kind: string) => {
    if (coords.length > 1) runs.push({ kind, points: smooth(coords, overview ? 0.76 : 0.36) })
    coords = [coords.at(-1)!]
  }
  if (overview || !spread || !pitch[z]) {
    let kind = 'route'
    for (let i = 0; i < seq.length; i += 2) {
      const p = nodes[seq[i]]
      coords.push([p[0] * world, p[1] * world])
      if (!overview || i === seq.length - 1) continue
      const group = seq[i + 1]
      const next = group && groups[Math.abs(group) - 1].length >= 3 ? 'trunk' : 'local'
      if (i && kind !== next) endRun(kind)
      kind = next
    }
    endRun(kind)
    return runs
  }
  // Integrate the lateral displacement along the path. A moving average in
  // *distance* prevents clusters of short edges from pinching the lanes.
  const count = (seq.length + 1) / 2
  const distance = new Float64Array(count)
  const styles: string[] = []
  const sumX = new Float64Array(count),
    sumY = new Float64Array(count)
  for (let i = 1; i < count; i++) {
    const p = nodes[seq[2 * i - 2]],
      q = nodes[seq[2 * i]],
      gid = seq[2 * i - 1]
    const dx = (q[0] - p[0]) * world,
      dy = (q[1] - p[1]) * world
    let shift = 0
    styles[i] = 'route'
    if (gid) {
      const members = groups[Math.abs(gid) - 1],
        n = members.length
      if (n > 1) {
        const gap = Math.min(pitch[z], span[z] / (n - 1))

        shift = Math.sign(gid) * (members.indexOf(route) - (n - 1) / 2) * gap
        if (z >= 12 && gap < pitch[z] * 0.75) styles[i] = gap < 1.6 ? 'narrow' : 'medium'
      }
    }
    distance[i] = distance[i - 1] + Math.sqrt(dx * dx + dy * dy)
    sumX[i] = sumX[i - 1] - dy * shift
    sumY[i] = sumY[i - 1] + dx * shift
  }
  const total = distance[count - 1]
  if (!total) return runs
  const radius = Math.max(3.8, Math.min(17, span[z] * 0.36))
  let lo = 1,
    hi = 1
  // Both ends of the averaging window advance monotonically. Clip before
  // interpolating so the first and last stops still have a full lane offset.
  function append(s: number, x: number, y: number) {
    const a = Math.max(0, s - radius),
      b = Math.min(total, s + radius)
    while (distance[lo] < a) lo++
    while (distance[hi] < b) hi++
    const fa = (a - distance[lo - 1]) / (distance[lo] - distance[lo - 1]) || 0
    const fb = (b - distance[hi - 1]) / (distance[hi] - distance[hi - 1]) || 0
    const mean = (v: Float64Array) =>
      (v[hi - 1] + fb * (v[hi] - v[hi - 1]) - v[lo - 1] - fa * (v[lo] - v[lo - 1])) / (b - a)
    coords.push([x + mean(sumX), y + mean(sumY)])
  }
  for (let i = 0; i < count; i++) {
    const p = nodes[seq[i * 2]],
      x = p[0] * world,
      y = p[1] * world
    append(distance[i], x, y)
    if (i === count - 1) break
    if (i && styles[i] !== styles[i + 1]) endRun(styles[i])
    const len = distance[i + 1] - distance[i]
    if (len > 2 * radius) {
      const q = nodes[seq[2 * i + 2]],
        dx = ((q[0] * world - x) * radius) / len,
        dy = ((q[1] * world - y) * radius) / len
      append(distance[i] + radius, x + dx, y + dy)
      append(distance[i + 1] - radius, q[0] * world - dx, q[1] * world - dy)
    }
  }
  endRun(styles[count - 1])
  return runs
}

// Clip with a buffer before converting to vector tile integers. Never connect
// two portions that left and re-entered the viewport.
function clip(path: XY[], x: number, y: number): XY[][] {
  const minX = x - buffer,
    minY = y - buffer,
    maxX = x + tileSize + buffer,
    maxY = y + tileSize + buffer
  const out: XY[][] = []
  let part: XY[] = []
  for (let i = 1; i < path.length; i++) {
    const [a, b] = path[i - 1],
      [c, d] = path[i]
    if ((a < minX && c < minX) || (a > maxX && c > maxX) || (b < minY && d < minY) || (b > maxY && d > maxY))
      continue
    const dx = c - a,
      dy = d - b
    let l = 0,
      h = 1
    if (dx) {
      const u = (minX - a) / dx,
        v = (maxX - a) / dx
      l = Math.max(l, Math.min(u, v))
      h = Math.min(h, Math.max(u, v))
    }
    if (dy) {
      const u = (minY - b) / dy,
        v = (maxY - b) / dy
      l = Math.max(l, Math.min(u, v))
      h = Math.min(h, Math.max(u, v))
    }
    if (l >= h) continue
    const sx = Math.round((a + dx * l - x) * scale),
      sy = Math.round((b + dy * l - y) * scale)
    const ex = Math.round((a + dx * h - x) * scale),
      ey = Math.round((b + dy * h - y) * scale)
    if (sx === ex && sy === ey) continue
    const last = part.at(-1)
    if (!last || last[0] !== sx || last[1] !== sy) {
      part = [[sx, sy]]
      out.push(part)
    }
    part.push([ex, ey])
  }
  return out
}

export class StrandTiles {
  private nodes: XY[]
  private bounds: number[][]
  private cache = new Map<string, Map<number, Run[]>>()
  private config = ''
  private active = new Set<number>()
  private groups: number[][] = []
  constructor(private graph: Graph) {
    this.nodes = graph.nodes.map(project)
    this.bounds = graph.paths.map(([, seq]) => {
      let left = 1,
        top = 1,
        right = 0,
        bottom = 0
      for (let i = 0; i < seq.length; i += 2) {
        const [x, y] = this.nodes[seq[i]]
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
      return [left, top, right, bottom]
    })
  }
  // Paths are packed in the same order as the route variants. These
  // coordinates are for drawing only, never for calculating distance.
  centerlines(code: string): XY[][] {
    const index = this.graph.routes.findIndex(([key]) => key === code)
    return this.graph.paths
      .filter(([i]) => i === index)
      .map(([, seq]) => {
        const coords: XY[] = []
        for (let j = 0; j < seq.length; j += 2) {
          const [x, y] = this.graph.nodes[seq[j]]
          coords.push([x / 1e6, y / 1e6])
        }
        return coords
      })
  }
  // Pick a single physical edge first. A pixel box alone also catches
  // cross streets or opposite carriageways that have no shared segment.
  sectionAt(point: XY, candidates: string[], config: string) {
    const wanted = new Set(candidates)
    const mask = config.slice(1)
    const visible = new Set(mask.split(','))
    const eligible = (idx: number) => !mask || visible.has(this.graph.routes[idx][0])
    const [x, y] = project([point[0] * 1e6, point[1] * 1e6])
    let best = Infinity,
      pathIndex = -1,
      pos = 0,
      fraction = 0
    for (let i = 0; i < this.graph.paths.length; i++) {
      const [idx, seq] = this.graph.paths[i]
      if (!wanted.has(this.graph.routes[idx][0]) || !eligible(idx)) continue
      for (let j = 0; j < seq.length - 2; j += 2) {
        const a = this.nodes[seq[j]],
          b = this.nodes[seq[j + 2]]
        const dx = b[0] - a[0],
          dy = b[1] - a[1],
          len = dx * dx + dy * dy
        if (!len) continue
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len))
        const d = (a[0] + t * dx - x) ** 2 + (a[1] + t * dy - y) ** 2
        if (d < best) {
          pathIndex = i
          pos = j
          fraction = t
          best = d
        }
      }
    }
    if (pathIndex < 0) return null
    const [route, seq] = this.graph.paths[pathIndex]
    const a = seq[pos],
      b = seq[pos + 2],
      gid = Math.abs(seq[pos + 1])
    const members = new Set((gid ? this.graph.groups[gid - 1] : [route]).filter(eligible))
    const directions = new Map<number, number[]>()
    const variants = new Map<number, number>()
    for (const [idx, track] of this.graph.paths) {
      if (!members.has(idx)) continue
      const dir = variants.get(idx) ?? 0
      variants.set(idx, dir + 1)
      for (let j = 0; j < track.length - 2; j += 2) {
        if ((track[j] === a && track[j + 2] === b) || (track[j] === b && track[j + 2] === a)) {
          const dirs = directions.get(idx) ?? []
          dirs.push(dir)
          directions.set(idx, dirs)
          break
        }
      }
    }
    const routes = Array.from(directions, ([idx, dirs]) => ({ id: this.graph.routes[idx][0], dirs }))
    let start = pos,
      end = pos + 2
    if (gid) {
      while (start >= 2 && Math.abs(seq[start - 1]) === gid) start -= 2
      while (end + 2 < seq.length && Math.abs(seq[end + 1]) === gid) end += 2
    }
    const path: XY[] = []
    for (let j = start; j <= end; j += 2) {
      const [u, v] = this.graph.nodes[seq[j]]
      path.push([u / 1e6, v / 1e6])
    }
    const p = this.graph.nodes[a],
      q = this.graph.nodes[b]
    const xy: XY = [(p[0] + fraction * (q[0] - p[0])) / 1e6, (p[1] + fraction * (q[1] - p[1])) / 1e6]
    return { routes, path, xy }
  }
  tile(z: number, x: number, y: number, config: string) {
    if (this.config !== config) {
      this.config = config
      const mask = config.slice(1)
      const codes = new Set(mask.split(','))
      this.active = new Set(
        this.graph.routes.flatMap(([code], idx) => (!mask || codes.has(code) ? [idx] : [])),
      )
      this.groups = this.graph.groups.map((g) => g.filter((idx) => this.active.has(idx)))
      this.cache.clear()
    }
    const overview = config[0] === 'g'
    const spread = config[0] === 'p'
    const size = tileSize * 2 ** z,
      ox = tileSize * x,
      oy = tileSize * y
    const key = String(z)
    let batch = this.cache.get(key)
    if (!batch) {
      if (this.cache.size >= 3) this.cache.delete(this.cache.keys().next().value!)
      batch = new Map()
      this.cache.set(key, batch)
    }
    const features: Feature[] = []
    for (let i = 0; i < this.graph.paths.length; i++) {
      const [left, top, right, bottom] = this.bounds[i]
      if (
        right * size < ox - 128 ||
        left * size > ox + 640 ||
        bottom * size < oy - 128 ||
        top * size > oy + 640
      )
        continue
      const [idx, seq] = this.graph.paths[i]
      if (!this.active.has(idx)) continue
      let path = batch.get(i)
      if (!path) {
        path = strand(seq, idx, this.nodes, this.groups, z, spread, overview)
        batch.set(i, path)
      }
      const [code, color] = this.graph.routes[idx]
      const byStyle = new Map<string, XY[][]>()
      for (const { kind, points } of path) {
        const geometry = clip(points, ox, oy)
        if (!geometry.length) continue
        const style = overview && code === 'MRT1' ? 'metro' : overview && code === 'SWB1' ? 'river' : kind
        const prior = byStyle.get(style)
        if (prior) prior.push(...geometry)
        else byStyle.set(style, geometry)
      }
      for (const [style, geometry] of byStyle)
        features.push({ type: 2, id: idx + 1, tags: { key: code, color, style }, geometry })
    }
    if (overview) {
      const rank: Record<string, number> = { local: 0, trunk: 1, river: 2, metro: 3 }
      features.sort((a, b) => rank[String(a.tags!.style)] - rank[String(b.tags!.style)])
    }
    return fromGeojsonVt({ bus: { features } }, { extent, version: 2 })
  }
}
