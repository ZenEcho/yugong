import { inRock } from '../shared/footing.ts'
import { MAX_POWER, palmPower } from '../shared/skills.ts'
import { learned } from '../shared/projects.ts'
import { relicRewards } from '../shared/tools.ts'
import { randomUUID } from 'node:crypto'
import {
  affinity,
  dropRules,
  effects,
  active,
  available,
  flight,
  isItem,
  itemIds,
  items,
  quickSlots,
  lifetime,
  type Bag,
  type Drop,
  type Item,
  type Loot,
  type Amounts,
} from '../shared/items.ts'
import { gateSteps, topStep } from '../shared/ruins.ts'
import { H, get, getSurface, xyz } from '../shared/terrain.ts'
import type { Player, State, Vec } from '../shared/net.ts'

type Random = () => number
const pool = [0, 1, 2].map((grade) => itemIds.filter((id) => items[id].grade === grade && !relicRewards.includes(id)))
function choose<T>(list: T[], random: Random) {
  return list[Math.floor(random() * list.length)]
}

export function roll(b: Bag, material: number, random: Random = Math.random) {
  const rule = dropRules.normal
  const limit = b.first ? dropRules.first : dropRules.pity
  if (++b.misses < limit && random() >= rule.chance) return
  b.misses = 0
  let item: Item = 'shuttle'
  if (!b.first) {
    const quality = random()
    const grade = quality >= rule.relicAt ? 2 : quality >= rule.rareAt ? 1 : 0
    const options = pool[grade]
    if (grade === 2) {
      const newRelics = options.filter((id) => !b.counts[id])
      item = choose(newRelics.length ? newRelics : options, random)
    } else {
      item = choose(options.concat(options.filter((id) => items[id].kind === affinity[material])), random)
    }
  }
  b.first = false
  return { item, count: 1 }
}

export function afterStroke(b: Bag, fine: boolean, now = Date.now()) {
  const normal = !fine && !b.armed
  if (b.equipped.includes('letter'))
    b.streak = normal && b.streak >= effects.letterStrokes ? 0 : Math.min(effects.letterStrokes, b.streak + 1)
  if (normal) {
    for (const id of ['giant', 'sieve', 'cauldron'] as const) if (b.charges[id]) b.charges[id]--
  } else if (!fine && b.armed) {
    spend(b, b.armed, now)
    b.armed = null
  }
}

function spend(b: Bag, id: Item, now: number) {
  const left = (b.counts[id] ?? 0) - 1
  if (left > 0) b.counts[id] = left
  else {
    delete b.counts[id]
    b.quick = quickSlots(b, now)
  }
}

export function clearRecall(b: Bag, now: number) {
  delete b.anchor
  delete b.until.recall
  b.quick = quickSlots(b, now)
}

export function collect(b: Bag, drops: Pick<Drop, 'item' | 'count'>[]) {
  const gained: Amounts = {}
  function add(id: Item, count: number) {
    gained[id] = (gained[id] ?? 0) + count
    b.counts[id] = (b.counts[id] ?? 0) + count
    const slot = b.quick.indexOf(null)
    if (items[id].kind !== 'relic' && slot !== -1 && !b.quick.includes(id)) b.quick[slot] = id
  }
  for (const d of drops) {
    if (items[d.item].kind === 'relic' && b.counts[d.item]) {
      b.choices += 2
    } else add(d.item, d.count)
  }
  return gained
}

export function assign(b: Bag, equip: boolean, slot: number, item: Item | null, now: number) {
  const slots = equip ? b.equipped : b.quick
  if (!Number.isInteger(slot) || slot < 0 || slot >= slots.length) return false
  if (item !== null) {
    if (!isItem(item) || !available(b, item, now) || (items[item].kind === 'relic') !== equip) return false
    const old = slots.indexOf(item)
    if (old !== -1) slots[old] = slots[slot]
  }
  slots[slot] = item
  return true
}

export function activate(
  b: Bag,
  id: Item,
  s: State,
  player: Player,
  a: Uint8Array,
  now: number,
): { error?: string; teleport?: Vec } {
  if (!isItem(id) || !available(b, id, now) || items[id].kind === 'relic') return { error: '道具不可用' }
  const def = items[id]
  if (def.kind === 'cut') {
    b.armed = b.armed === id ? null : id
    return {}
  }
  if (id === 'recall') {
    if (b.anchor && active(b, id, now)) {
      if (inRock(a, ...b.anchor)) return { error: '落脚点已被掩埋' }
      const teleport = b.anchor
      clearRecall(b, now)
      return { teleport }
    }
    if (inRock(a, ...player.p)) return { error: '此处无法落脚' }
    b.anchor = [...player.p]
  }
  if (id === 'incense') {
    if (!learned(s, 3)) return { error: '尚未获得山神之力' }
    if (palmPower(b, now) >= MAX_POWER) return { error: '神力已就绪' }
    b.skills.power = Math.min(MAX_POWER, b.skills.power + effects.incensePower)
  }
  if (id === 'infinite') b.skills.qReadyAt = 0
  if (def.charges && b.charges[id] === def.charges) return { error: '效果已生效' }
  if (def.duration) b.until[id] = now + def.duration
  if (def.charges) b.charges[id] = def.charges
  spend(b, id, now)
  return {}
}

function floorPoint(a: Uint8Array, x: number, y: number, z: number): Vec {
  while (y > 0 && !get(a, x, y - 1, z)) y--
  return [x + 0.5, y + 0.46, z + 0.5]
}
export function spawn(
  a: Uint8Array,
  loot: Loot,
  b: Bag,
  origin: Vec,
  index: number,
  material: number,
  now: number,
) {
  const reward = roll(b, material)
  if (!reward) return false
  const [x, y, z] = xyz(index)
  // A small pop out of the gate face keeps low drops above the lip of the steps.
  const onStep =
    origin[2] === topStep && z === topStep - 1 && Math.abs(x + 0.5 - gateSteps.x) <= gateSteps.width / 2
  const p: Vec = onStep
    ? [x + 0.5, gateSteps.rise * gateSteps.count + 0.46, topStep + gateSteps.depth / 2]
    : floorPoint(a, x, y, z)
  loot.drops.push({ id: randomUUID(), owner: b.owner, ...reward, from: origin, p, landed: now + flight })
  return true
}

export function expire(loot: Loot, now: number) {
  if (!loot.drops.some((d) => now >= d.landed + lifetime)) return false
  loot.drops = loot.drops.filter((d) => now < d.landed + lifetime)
  return true
}

// Both excavation and collapse can remove the floor. Burial searches for a nearby free
// landing with headroom before falling back to the surface of the same column.
export function resettle(a: Uint8Array, loot: Loot) {
  let moved = false
  for (const d of loot.drops) {
    const [x, y, z] = d.p.map(Math.floor)
    if (
      z === topStep &&
      Math.abs(d.p[0] - gateSteps.x) <= gateSteps.width / 2 &&
      y === gateSteps.rise * gateSteps.count
    )
      continue
    if (!get(a, x, y, z)) {
      if (get(a, x, y - 1, z)) continue
      d.p = floorPoint(a, x, y, z)
    } else {
      let best = Infinity
      for (let u = x - 4; u <= x + 4; u++)
        for (let v = z - 4; v <= z + 4; v++)
          for (let h = Math.max(0, y - 4); h <= Math.min(H, y + 4); h++) {
            const dist = (u - x) ** 2 + (v - z) ** 2 + (h - y) ** 2
            if (dist >= best || get(a, u, h, v) || get(a, u, h + 1, v) || !get(a, u, h - 1, v)) continue
            d.p = floorPoint(a, u, h, v)
            best = dist
          }
      if (best === Infinity) d.p = floorPoint(a, x, getSurface(a, x, z), z)
    }
    moved = true
  }
  return moved
}
