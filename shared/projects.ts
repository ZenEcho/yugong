import type { State, Vec } from './net.ts'
import { idx, LAYER, xyz } from './terrain.ts'
import { altar, bell, D, H, mill, shaft, W } from './world.ts'

export type Projects = {
  round: number
  learned: boolean[]
  totals: number[]
  dug: number[]
  done: boolean[]
  targets: number[]
}

export type MountainRecord = {
  round: number
  dug: number
  elapsed: number
  personal: number
  done: boolean[]
}

export const projectNames = [
  ['贯通水渠', '开辟地下长廊', '清出山门平原'],
  ['切开断崖', '打通两侧峡谷', '移除东侧山壁'],
  ['打通天光井', '掏空山腹', '清除西侧主峰'],
  ['穿透北侧山脊', '分断峰顶', '移平最后山脊'],
]

const variant = (round: number) => (round === 1 ? 0 : 1 + ((round - 2) % 3))
export const mountainName = (round: number) => ['王屋山', '地下回廊', '垂直井群', '交错岩脉'][variant(round)]
export const learned = (s: State, i: number) => s.ruins.solved[i] || !!s.projects?.learned[i]

// Settlement is vertical, so a block stays in its district after any collapse.
export const district = (i: number) => (i % W >= 161 ? 1 : 0) + (i % LAYER < 200 * W ? 2 : 0)
function survey(a: Uint8Array) {
  const totals = [0, 0, 0, 0]
  for (let i = 0; i < a.length; i++) if (a[i]) totals[district(i)]++
  return totals
}

// Order each cut from its entrance inwards, with the centre of each 3x3 face
// first. The next remaining cell doubles as a precise guide for the player.
function routes(v: number) {
  const canal = [], cliff = [], well = [], ridge = []
  const z = bell[2] + [0, -5, 5, -2][v]
  const x = altar[0] + [1, 4, 7, 10][v]
  for (let i = 1; i <= 3; i++) canal.push(idx(mill[0], mill[1], mill[2] - i))
  if (v) {
    // Later galleries extend the original sluice into the chamber's back wall.
    for (let i = 11; i <= 16 + 4 * v; i++) canal.push(idx(mill[0] - 2 * v, mill[1], mill[2] - i))
  }
  for (let y = shaft[1] + 14; y < H; y++)
    well.push(idx(shaft[0] + [0, -4, 4, -2][v], y, shaft[2] + [0, 2, -2, -4][v]))
  for (let i = bell[0] + 10; i < W; i++)
    for (const offset of [0, -1, 1])
      for (const h of [1, 0, 2]) cliff.push(idx(i, bell[1] + h, z + offset))
  for (let i = altar[2] - 9; i >= 0; i--)
    for (const offset of [0, -1, 1])
      for (const h of [1, 0, 2]) ridge.push(idx(x + offset, altar[1] + h, i))
  return [canal, cliff, well, ridge]
}
const cuts = [0, 1, 2, 3].map(routes)

export function routePoint(s: State, i: number): Vec {
  const target = s.projects?.targets[i] ?? -1
  const cell = xyz(target >= 0 ? target : cuts[variant(s.projects?.round ?? 1)][i][0])
  return [cell[0] + 0.5, cell[1] + 0.5, cell[2] + 0.5]
}

export function initProjects(state: State, base: Uint8Array, current: Uint8Array, round = 1) {
  const totals = survey(base)
  const left = current === base ? totals : survey(current)
  state.projects = {
    round,
    learned: state.ruins.solved.map((_, i) => round > 1 && learned(state, i)),
    totals,
    dug: totals.map((n, i) => Math.max(0, n - left[i])),
    done: Array(12).fill(false),
    targets: [-1, -1, -1, -1],
  }
  updateProjects(state, current, [], 0)
}

export function updateProjects(state: State, a: Uint8Array, indices: number[], fallen: number) {
  const p = state.projects
  if (!p) return
  if (!fallen) for (const i of indices) p.dug[district(i)]++
  for (let i = 0; i < 4; i++) {
    const start = i * 3
    // A collapse can expose a target or plug an earlier part of the path.
    // Refresh the guide immediately, but award projects only on a player cut.
    if (!p.done[start] && (fallen || !a[p.targets[i]])) {
      p.targets[i] = cuts[variant(p.round)][i].find((j) => a[j]) ?? -1
      if (!fallen && p.targets[i] < 0) p.done[start] = true
    }
    if (fallen) continue
    if (p.dug[i] * 10 >= p.totals[i] * 4) p.done[start + 1] = true
    if (p.dug[i] * 10 >= p.totals[i] * 9) p.done[start + 2] = true
  }
}

function buried(a: Uint8Array, i: number) {
  for (let d = 1; d <= 5; d++)
    if (!a[i - d] || !a[i + d] || !a[i - d * W] || !a[i + d * W]) return false
  for (let y = -6; y <= 9; y++) if (!a[i + y * LAYER]) return false
  return true
}

// Work from the pristine mountain every time. Keep soil, the outer skin,
// ancient chambers, their floors and the original walking paths intact.
export function mountainTerrain(base: Uint8Array, round: number) {
  const a = base.slice()
  const v = variant(round)
  if (!v) return a
  for (let z = 52; z < D - 54; z++) {
    for (let x = 52; x < W - 52; x++) {
      const shaftDist = (x % 36 - 18) ** 2 + (z % 36 - 18) ** 2
      const hall = Math.abs(x % 44 - 22) <= 3 || Math.abs(z % 44 - 22) <= 3
      if ((v === 1 && !hall) || (v === 2 && shaftDist > 25)) continue
      if ([mill, bell, shaft, altar].some(([u, , w]) => Math.abs(x - u) < 13 && Math.abs(z - w) < 13))
        continue
      for (let y = 10, i = idx(x, 10, z); y < 264; y++, i += LAYER) {
        if (base[i] < 2 || (v === 1 && (y + 22) % 52 >= 6)) continue
        if (!buried(base, i)) continue
        if (v === 3) {
          const d = Math.abs(2 * y - x + z) % 70
          const e = (3 * y + x + z) % 93
          a[i] = d < 15 || e < 19 ? 3 : 2
        } else a[i] = 0
      }
    }
  }
  return a
}
