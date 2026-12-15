import { get } from './terrain.ts'
import type { Vec } from './net.ts'
import { mill, bell, shaft, altar, salvage, H } from './world.ts'
export { gateSteps, topStep } from './world.ts'

export type Ruins = {
  solved: boolean[]
  displaced: boolean[]
  sluice: boolean
  lit: boolean
  mirrors: boolean[]
}

export const sites: { name: string; reward: string; description: string; p: Vec }[] = [
  { name: '听泉洞', reward: '踏水轮', description: '三叠浪 · 每三铲连挖', p: mill },
  { name: '悬钟栈道', reward: '鸣石', description: '鸣石 · 感知岩层', p: bell },
  { name: '倒悬天井', reward: '开山印', description: '横断 · 长按 Q', p: shaft },
  { name: '祭天台', reward: '山神之力', description: '搬山', p: altar },
]

export function initialRuins(): Ruins {
  return {
    solved: sites.map(() => false),
    displaced: sites.map(() => false),
    sluice: false,
    lit: false,
    mirrors: [false, false],
  }
}

// Stations and salvaged treasures are shared by all members of a room.
export function sitePoint(s: Ruins, i: number): Vec {
  if (s.displaced[i]) return salvage(i)
  return sites[i].p
}

type Action = { id: string; p: Vec; label: string }
const triggers = ['取走踏水轮', '敲响铜钟', '取走开山印', '祭拜山神']

export function actions(_a: Uint8Array, s: Ruins): Action[] {
  const choices: Action[] = []
  for (let i = 0; i < sites.length; i++) {
    if (s.solved[i]) continue
    const [x, y, z] = sitePoint(s, i)
    if (s.displaced[i]) {
      choices.push({ id: 'salvage' + i, p: [x, y + 0.84, z], label: '拾取' + sites[i].reward })
    } else if (i === 2 && !s.lit) {
      for (let k = 0; k < 2; k++)
        if (!s.mirrors[k]) {
          choices.push({ id: 'mirror' + k, p: [x, y + 1.55, z + (k ? 4.5 : -4.5)], label: '转动铜镜' })
        }
    } else if (i !== 0 || s.sluice) {
      choices.push({ id: 'relic' + i, p: [x, y + 1.25, z], label: triggers[i] })
    }
  }
  return choices
}

export function interact(a: Uint8Array, s: Ruins, id: string): boolean {
  // Verify against the current list, including when multiple players press E at once.
  if (!actions(a, s).some((action) => action.id === id)) return false
  const i = Number(id.at(-1))
  if (id.startsWith('mirror')) {
    s.mirrors[i] = true
    if (s.mirrors.every(Boolean)) s.lit = true
  } else {
    s.solved[i] = true
  }
  return true
}

export function sluiceClear(a: Uint8Array) {
  return [-3, -2, -1].every((dz) => !get(a, mill[0], mill[1], mill[2] + dz))
}

function openSky(a: Uint8Array): boolean {
  // Any one of the four voxels over the seal is a valid skylight.
  for (const x of [shaft[0] - 1, shaft[0]])
    for (const z of [shaft[2] - 1, shaft[2]]) {
      let y = shaft[1] + 1
      while (y < H && !get(a, x, y, z)) y++
      if (y === H) return true
    }
  return false
}

export function checkRuins(a: Uint8Array, s: Ruins): boolean {
  let changed = false
  for (let i = 0; i < sites.length; i++) {
    if (s.displaced[i]) continue
    const [x, y, z] = sites[i].p
    // Losing a few individual floor tiles must not skip a puzzle. If the
    // foundation is destroyed, move any unrecovered prize to stable ground.
    let supports = 0
    for (let u = x - 2; u < x + 2; u++)
      for (let v = z - 2; v < z + 2; v++) {
        if (get(a, u, y - 1, v)) supports++
      }
    if (supports < 5) {
      s.displaced[i] = true
      changed = true
    }
  }
  if (!s.displaced[0] && !s.sluice && sluiceClear(a)) {
    s.sluice = true
    changed = true
  }
  if (!s.displaced[2] && !s.lit && openSky(a)) {
    s.lit = true
    changed = true
  }
  return changed
}
