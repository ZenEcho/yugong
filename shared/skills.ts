import { D, H, W, idx, ray, xyz } from './terrain.ts'
import { learned } from './projects.ts'
import { active, type Bag } from './items.ts'
import type { State, Vec } from './net.ts'

export const Q_DELAY = 6000
export const WIDE_HOLD = 400
export const MAX_POWER = 30
export const Q_REACH = 12
export const R_REACH = 40

// Show and check a full meter without overwriting the player's stored power.
export const palmPower = (b: Bag, now: number) => active(b, 'infinite', now) ? MAX_POWER : b.skills.power

export const skillIds = ['pierce', 'tide', 'echo', 'wide', 'palm'] as const
export type SkillId = (typeof skillIds)[number]
export const skillSite: Record<SkillId, number> = { pierce: -1, tide: 0, echo: 1, wide: 2, palm: 3 }
export type Cast = 'pierce' | 'wide' | 'palm'
export const skillNames: Record<SkillId, string> = {
  pierce: '穿山劲', tide: '三叠浪', echo: '鸣石', wide: '横断', palm: '搬山',
}
export const formNames: Record<SkillId, string[]> = {
  pierce: ['穿山劲', '蓄劲', '破岳'],
  tide: ['三叠浪', '回潮', '九重浪'],
  echo: ['鸣石', '寻脉', '地脉共鸣'],
  wide: ['横断', '纵横', '分山'],
  palm: ['搬山', '镇岳', '翻山覆岳'],
}

type Levels = Record<SkillId, number>
export type Skills = {
  qReadyAt: number
  combo: number
  power: number
  charged: boolean
  uses: Levels
  forms: Levels
}
const blankLevels = (): Levels => ({ pierce: 0, tide: 0, echo: 0, wide: 0, palm: 0 })
// The altar unlocks an already full bar, including for late joiners.
export const newSkills = (): Skills => ({
  qReadyAt: 0, combo: 0, power: MAX_POWER, charged: false, uses: blankLevels(), forms: blankLevels(),
})

const training: Record<SkillId, { xp: number; uses: number }[]> = {
  pierce: [{ xp: 180, uses: 8 }, { xp: 8850, uses: 160 }],
  tide: [{ xp: 720, uses: 40 }, { xp: 20250, uses: 750 }],
  echo: [{ xp: 2100, uses: 250 }, { xp: 22600, uses: 2800 }],
  wide: [{ xp: 3600, uses: 18 }, { xp: 27000, uses: 180 }],
  palm: [{ xp: 5400, uses: 15 }, { xp: 34200, uses: 220 }],
}
// The late-game milestones also change the order in which moves chain.
export const links = {
  pierce: { xp: 24800, label: '劲接浪', effect: '强化穿山劲命中后，下一铲触发三叠浪' },
  tide: { xp: 29200, label: '浪回劲', effect: '九重浪命中至少五段，穿山劲冷却缩短 2 秒' },
  palm: { xp: 31400, label: '掌蓄劲', effect: '搬山命中后，下一次穿山劲或横断自动强化' },
}
export type Link = keyof typeof links
export const linkIds = Object.keys(links) as Link[]
export const linked = (b: Bag, id: Link) =>
  b.progress.xp >= links[id].xp && rank(b, id) >= (id === 'tide' ? 2 : 1)

export function rank(b: Bag, id: SkillId) {
  const levels = training[id]
  for (let i = 0; i < levels.length; i++) {
    if (b.progress.xp < levels[i].xp || b.skills.uses[id] < levels[i].uses) return i
  }
  return levels.length
}
export function nextRank(b: Bag, id: SkillId): { xp: number; uses: number } | undefined {
  return training[id][rank(b, id)]
}
export const skillForm = (b: Bag, id: SkillId) => Math.min(rank(b, id), b.skills.forms[id])

// Effects are authoritative snapshots. A remote avatar can switch tools or
// skill forms before the worker finishes drawing the previous opening.
export type SkillEffect = {
  kind: SkillId
  form: number
  dir: Vec
  center: Vec
  hits?: Vec[]
  radius?: number
  size?: number
  length?: number
  charged?: boolean
  echo?: boolean
}
export const skillLabel = (effect: SkillEffect) => formNames[effect.kind][effect.form]

// Called once, after a successful terrain transaction. Combo counts ordinary
// hits, not pickups, fine cuts, repeated waves or cells removed in a collapse.
export function resolveSkill(
  b: Bag,
  state: State,
  kind: Cast | 'normal' | 'other',
  effect: SkillEffect | undefined,
  now: number,
) {
  const s = b.skills
  let gain = 1
  if (kind === 'normal') {
    if (learned(state, 1)) s.uses.echo++
    s.combo = (s.combo + 1) % 3
    if (!s.combo) {
      s.charged = true
      if (learned(state, 0)) {
        s.uses.tide++
        const followups = Math.max(0, (effect?.hits?.length ?? 1) - 1)
        if (followups >= 4 && linked(b, 'tide')) s.qReadyAt = Math.max(0, s.qReadyAt - 2000)
        const boost = (effect?.form ?? 0) >= 1 ? 1 : 0
        const pearl = b.equipped.includes('surge') ? 1 : 0
        gain += Math.min(2, followups) * (boost + pearl)
      }
    }
  } else if (kind !== 'other') {
    s.uses[kind]++
    if (kind === 'palm') {
      if (!active(b, 'infinite', now)) s.power = 0
      s.qReadyAt = 0
      if (linked(b, 'palm')) s.charged = true
      if (b.equipped.includes('cauldron')) b.charges.cauldron = 3
      return
    }
    s.qReadyAt = active(b, 'infinite', now) ? 0 : now + Q_DELAY
    if (s.charged) {
      gain += 6
      if (kind === 'pierce' && linked(b, 'pierce') && learned(state, 0)) s.combo = 2
    }
    s.charged = false
  }
  if (learned(state, 3)) s.power = Math.min(MAX_POWER, s.power + gain)
}

// Old tiers map to forge levels 0, 1, 3, 5, 7 and 9 without losing reach.
export const span = (forge: number) => 3 + Math.floor((forge + 1) / 4) * 2
export const depth = (forge: number) => 8 + forge + Number(forge > 0)
export const palmRadius = (forge: number) => 10 + Math.ceil(forge / 2)

export function axes(dir: Vec, levelGallery = true) {
  const [x, y, z] = dir
  const h = Math.hypot(x, z)
  const right: Vec = h ? [-z / h, 0, x / h] : [1, 0, 0]
  const forward: Vec = levelGallery && Math.abs(y) < 0.12 && h ? [x / h, 0, z / h] : dir
  const up: Vec = [
    -right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1],
  ]
  return { right, up, forward }
}

export function offset(center: Vec, axis: Vec, distance: number): Vec {
  return [center[0] + axis[0] * distance, center[1] + axis[1] * distance, center[2] + axis[2] * distance]
}

type Hit = NonNullable<ReturnType<typeof ray>>
export function skillShape(hit: Hit, dir: Vec, feet: Vec, bag: Bag, kind: Cast) {
  // The palms track the sight line even at shallow pitch. Only galleries
  // snap to a level heading so that their floors remain walkable.
  const { right, up, forward } = axes(dir, kind !== 'palm')
  const forge = bag.progress.forge
  const size = span(forge)
  const form = skillForm(bag, kind)
  const width = kind === 'wide' ? size * 3 : size
  const height = kind === 'wide' && form >= 1 ? size + 2 : size
  const charged = kind !== 'palm' && bag.skills.charged
  let base = depth(forge)
  if (kind === 'pierce') {
    if (form >= 1) base += 6
    if (bag.equipped.includes('pendant')) base += 4
  }
  const length = Math.ceil(base * (charged ? 1.5 : 1))
  const center = kind === 'palm' ? hit.p : (xyz(hit.i).map((v) => v + 0.5) as Vec)
  if (kind !== 'palm' && !forward[1]) {
    const floor = Math.floor(feet[1] + 0.002)
    const fullHeight = kind === 'wide' && form === 2 ? size * 3 : height
    center[1] = Math.max(0, center[1] - 1.5, Math.min(floor, Math.floor(center[1]))) + fullHeight / 2
  }
  return {
    center, right, up, forward, width, height, length, radius: palmRadius(forge), kind, form, charged, size,
  }
}

// Both preview and server use the same voxel footprint. Every secondary
// volume is unioned before counting progress, including the overlapping palms.
export function skillCut(a: Uint8Array, origin: Vec, dir: Vec, feet: Vec, bag: Bag, kind: Cast) {
  const hit = ray(a, origin, dir, kind === 'palm' ? R_REACH : Q_REACH)
  if (!hit) return null
  const shape = skillShape(hit, dir, feet, bag, kind)
  const { form, center, size, height, forward, length, radius, charged } = shape
  const effect: SkillEffect = { kind, form, dir: forward, center, size, length, radius, charged }
  let indices = shapeIndices(a, shape)
  if (form === 2) {
    const union = new Set(indices)
    const add = (extra: Shape) => {
      for (const i of shapeIndices(a, extra)) union.add(i)
    }
    if (kind === 'palm') {
      effect.hits = [center]
      for (const distance of [radius * 1.2, radius * 2.4]) {
        const next = offset(center, forward, distance)
        add({ ...shape, center: next })
        effect.hits.push(next)
      }
    } else if (kind === 'pierce') {
      const end = offset(center, forward, length - 1)
      const burst = size + 1
      // Even the expanded tunnel keeps its level floor on a horizontal cast.
      if (!forward[1]) end[1] += burst - height / 2
      add({ ...shape, center: end, kind: 'palm', radius: burst })
      effect.hits = [center, end]
    } else {
      add({ ...shape, width: size, height: size * 3 })
    }
    indices = Array.from(union)
  }
  const guard = bag.equipped.includes('ward') ? 3 : kind === 'palm' && form >= 1 ? 2 : 0
  if (guard) {
    const [x, y, z] = feet.map(Math.floor)
    indices = indices.filter((i) => {
      const [u, v, w] = xyz(i)
      return v >= y || Math.abs(u - x) > guard || Math.abs(w - z) > guard
    })
  }
  return indices.length ? { p: hit.p, target: hit.i, indices, shape, effect } : null
}

type Shape = ReturnType<typeof axes> & {
  center: Vec
  length: number
  width: number
  height: number
  radius?: number
  kind: Cast | 'shuttle' | 'stairs' | 'tool'
  step?: (along: number) => number
  accept?: (lateral: number, vertical: number, along: number) => boolean
}

// The AABB is conservative for every heading. Test the actual oriented cut
// once per cell, including stepped tunnels and shaped tool heads.
export function shapeIndices(a: Uint8Array, shape: Shape) {
  const { center, right, up, forward, length, width, height, radius = 0, kind, accept } = shape
  const sphere = kind === 'palm'
  const stair = shape.step ?? (kind === 'stairs' ? (k: number) => Math.floor(k / 2) : undefined)
  const rise = stair?.(length - 1) ?? 0
  const lo: Vec = [0, 0, 0],
    hi: Vec = [W, H, D]
  for (let k = 0; k < 3; k++) {
    const extent = sphere
      ? radius
      : (Math.abs(right[k]) * width + Math.abs(up[k]) * height + Math.abs(forward[k]) * length) / 2
    const mid = center[k] + (sphere ? 0 : (forward[k] * (length - 1)) / 2)
    lo[k] = Math.max(0, Math.floor(mid - extent) + (k === 1 ? Math.min(0, rise) : 0))
    hi[k] = Math.min(hi[k], Math.ceil(mid + extent) + (k === 1 ? Math.max(0, rise) : 0))
  }
  const indices: number[] = []
  for (let y = lo[1]; y < hi[1]; y++) {
    const dy = y + 0.5 - center[1]
    for (let z = lo[2]; z < hi[2]; z++) {
      const dz = z + 0.5 - center[2]
      for (let x = lo[0]; x < hi[0]; x++) {
        const index = idx(x, y, z)
        if (!a[index]) continue
        const dx = x + 0.5 - center[0]
        if (sphere) {
          if (dx * dx + dy * dy + dz * dz > radius * radius) continue
        } else {
          const along = dx * forward[0] + dy * forward[1] + dz * forward[2]
          if (along < -0.5 || along >= length - 0.5) continue
          const lateral = dx * right[0] + dz * right[2]
          if (Math.abs(lateral) >= width / 2) continue
          const step = stair?.(Math.floor(along + 0.5)) ?? 0
          const vertical = dx * up[0] + dy * up[1] + dz * up[2] - step
          if (Math.abs(vertical) >= height / 2) continue
          if (accept && !accept(lateral, vertical, along)) continue
        }
        indices.push(index)
      }
    }
  }
  return indices
}
