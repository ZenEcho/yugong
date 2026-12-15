import type { Vec } from '../../shared/net.ts'
import { get, getSurface, idx, ray } from '../../shared/terrain.ts'
import { height, radius, slopeAt } from '../../shared/footing.ts'
import { REACH } from '../../shared/tools.ts'
import { sitePoint, sites, type Ruins } from '../../shared/ruins.ts'
import { camp, D, gateSteps, H, peak, topStep, W } from '../../shared/world.ts'
import type { Walker } from '../walker.ts'

// Match Walker.move's valley perimeter and the server's maximum altitude.
export const bounds = [
  [-55, W + 55],
  [0, H + 100],
  [-55, D + 55],
]
export type Destination = { name: string; p: Vec; yaw: number; pitch: number }

export function destinations(ruins: Ruins): Destination[] {
  return [
    { name: '营地', p: camp, yaw: 0, pitch: 0.34 },
    {
      name: '山门',
      p: [
        gateSteps.x,
        ruins.displaced[0] ? 0 : gateSteps.count * gateSteps.rise,
        topStep + gateSteps.depth / 2,
      ],
      yaw: 0,
      pitch: 0,
    },
    ...sites.map(({ name, reward }, i) => {
      const [x, y, z] = sitePoint(ruins, i)
      const west = i === 2 && !ruins.displaced[i]
      const p: Vec = west ? [x - 3, y, z] : [x, y, z + 3]
      return { name: ruins.displaced[i] ? reward : name, p, yaw: west ? -Math.PI / 2 : 0, pitch: -0.15 }
    }),
    { name: '峰顶', p: peak, yaw: Math.PI, pitch: -0.65 },
  ]
}

// Prefer a shovel strike at eye level. The top of the mirror chamber is
// visible from its floor but sits 14 m above it, beyond ordinary reach.
export function overlook(w: Walker, target: Vec): Destination | undefined {
  const sight = 16
  const [cx, cy, cz] = target.map(Math.floor)
  if (!(cx >= 0 && cx < W && cy >= 0 && cy < H && cz >= 0 && cz < D)) return
  const cell = idx(cx, cy, cz)
  if (!w.a[cell]) return

  function landing(x: number, y: number, z: number): Vec | undefined {
    const slope = slopeAt(w.a, x, y, z)
    if (Number.isFinite(slope)) y = slope
    const floor = w.floor(x, y, z)
    if (floor < 0 || floor > bounds[1][1] || Math.abs(floor - y) > 0.45 || w.blocked(x, floor, z)) return
    if (Math.abs(w.floor(x, floor, z) - floor) < 0.01) return [x, floor, z]
  }

  let best: Destination | undefined
  let score = Infinity
  for (let dx = -REACH; dx <= REACH; dx++) {
    for (let dz = -REACH; dz <= REACH; dz++) {
      const x = cx + 0.5 + dx, z = cz + 0.5 + dz
      const distance = Math.hypot(dx, dz)
      if (x < 0 || x >= W || z < 0 || z >= D || distance > REACH || Math.abs(distance - 3) >= score) continue
      for (let y = Math.max(0, cy - sight - 1); y <= Math.min(H, cy + sight); y++) {
        if (!get(w.a, x, y - 1, z) || get(w.a, x, y, z) || get(w.a, x, y + 1, z)) continue
        const p = landing(x, y, z)
        if (!p) continue
        // Match Walker.eye(0) immediately after teleport resets lift.
        const ceiling = Math.floor(p[1] + height) + 1
        const eye = Math.min(p[1] + 1.61, get(w.a, x, ceiling, z) ? ceiling - radius : Infinity)
        const dy = cy + 0.5 - eye
        const cost = Math.abs(distance - 3) + Math.abs(dy)
        if (cost >= score) continue
        const yaw = distance ? Math.atan2(dx, dz) : 0
        const pitch = Math.max(-1.54, Math.min(1.54, Math.atan2(dy, distance)))
        const cp = Math.cos(pitch)
        const dir: Vec = [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp]
        const hit = ray(w.a, [x, eye, z], dir, sight)
        if (hit?.i !== cell) continue
        const range = Math.hypot(hit.p[0] - x, hit.p[1] - eye, hit.p[2] - z)
        const priority = cost + (range > REACH ? sight : 0)
        if (priority >= score) continue
        best = { name: '目标附近', p, yaw, pitch }
        score = priority
      }
    }
  }
  if (best) return best
  const p = landing(cx + 0.5, getSurface(w.a, cx, cz), cz + 0.5)
  if (p) return { name: '目标上方', p, yaw: 0, pitch: -1.54 }
}

export function teleport(w: Walker, p: Vec, yaw = w.yaw, pitch = w.pitch) {
  if (p.some((n, i) => !Number.isFinite(n) || n < bounds[i][0] || n > bounds[i][1]) || w.blocked(...p))
    return false
  w.p = p
  w.yaw = yaw
  w.pitch = pitch
  w.walk = 0
  if (w.ground) w.checkpoint = [...p]
  return true
}

export function fly(w: Walker, dt: number) {
  const key = (name: string) => Number(w.keys.has(name))
  const forward = key('KeyW') - key('KeyS')
  const right = key('KeyD') - key('KeyA')
  const up = key('Space') - key('KeyC')
  const speed = key('ShiftLeft') || key('ShiftRight') ? 36 : 12
  const step = (dt * speed) / Math.max(1, Math.hypot(forward, right, up))
  const cos = Math.cos(w.yaw),
    sin = Math.sin(w.yaw)
  const delta = [right * cos - forward * sin, up, -right * sin - forward * cos]
  const p = w.p
  for (const i of [1, 0, 2]) {
    if (!delta[i]) continue
    const before = p[i]
    const [lo, hi] = bounds[i]
    p[i] = Math.max(lo, Math.min(hi, before + delta[i] * step))
    if (w.blocked(...p)) p[i] = before
  }
  w.p = p
  w.walk = 0
}
