import type { XY } from './model'

// Map-only geometry. Thresholds below are in metres at the latitude of TP.HCM.
// Limit the visible shift of corners and return untouched survey coordinates up close.
export const detailLevel = (zoom: number) =>
  zoom < 12 ? 0 : zoom < 14 ? 1 : zoom < 16 ? 2 : zoom < 18 ? 3 : 4
const limits = [48, 11, 3.8, 1.7]
const longitude = 109300,
  latitude = 110600

function simplify(input: XY[], tolerance: number) {
  // Iterative Douglas-Peucker. Keep both endpoints even for a closed loop.
  const end = input.length - 1,
    keep = new Uint8Array(input.length),
    todo = [0, end]
  keep[0] = keep[end] = 1
  while (todo.length) {
    const last = todo.pop()!,
      first = todo.pop()!,
      [x, y] = input[first]
    const dx = (input[last][0] - x) * longitude,
      dy = (input[last][1] - y) * latitude
    const sq = dx * dx + dy * dy
    let worst = tolerance * tolerance,
      split = -1
    for (let i = first + 1; i < last; i++) {
      let u = (input[i][0] - x) * longitude,
        v = (input[i][1] - y) * latitude
      const t = sq ? Math.max(0, Math.min(1, (u * dx + v * dy) / sq)) : 0
      u -= dx * t
      v -= dy * t
      const distance = u * u + v * v
      if (distance > worst) {
        worst = distance
        split = i
      }
    }
    if (split > first) {
      keep[split] = 1
      todo.push(first, split, split, last)
    }
  }
  return input.filter((_, i) => keep[i])
}

const cache = new WeakMap<XY[], XY[][]>()
export function displayPath(input: XY[], level: number): XY[] {
  if (level >= limits.length || input.length < 3) return input
  const stored = cache.get(input) || []
  if (stored[level]) return stored[level]
  const limit = limits[level]
  const pts = level === 3 ? input : simplify(input, limit * 0.085)
  const result: XY[] = [input[0]]
  for (let i = 1; i < pts.length - 1; i++) {
    const [x, y] = pts[i],
      a = pts[i - 1],
      b = pts[i + 1]
    const ax = a[0] - x,
      ay = a[1] - y,
      bx = b[0] - x,
      by = b[1] - y
    const al = Math.hypot(ax * longitude, ay * latitude),
      bl = Math.hypot(bx * longitude, by * latitude)
    const dot = (ax * bx * longitude * longitude + ay * by * latitude * latitude) / (al * bl)
    // Don't round reversals, tiny spurs, or nearly straight spans.
    if (!Number.isFinite(dot) || dot > 0.45 || dot < -0.987 || Math.min(al, bl) < limit * 0.12) {
      result.push(pts[i])
      continue
    }
    const cut = Math.min(limit, al * 0.43, bl * 0.43)
    const steps = dot < -0.72 ? 2 : 4
    for (let j = 0; j <= steps; j++) {
      const t = j / steps,
        u = ((1 - t) ** 2 * cut) / al,
        v = (t * t * cut) / bl
      result.push([x + ax * u + bx * v, y + ay * u + by * v])
    }
  }
  result.push(input[input.length - 1])
  stored[level] = result
  cache.set(input, stored)
  return result
}
