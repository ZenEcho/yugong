import { W, H, D, LAYER, idx, xyz, ray } from './terrain.ts'
import type { State, Vec } from './net.ts'
import { effects, type Bag } from './items.ts'
import { axes, offset, shapeIndices, skillForm, type SkillEffect } from './skills.ts'
import { learned } from './projects.ts'
import { reach, radius } from './tools.ts'

type Hit = NonNullable<ReturnType<typeof ray>>
type Cut = {
  p: Vec
  target: number
  material: number
  indices: number[]
  hits?: Vec[]
  effect?: SkillEffect
}
const cell = (i: number) => xyz(i).map((v) => v + 0.5) as Vec
const rakeHalf = (r: number) => 1 + Math.floor(r * 1.6)
// Eight gaps and two end radii of up to 25 cells leave space for the rim
// inside the WebGL2 minimum of 256 texels along a preview texture axis.
const maxWaveStep = 25
const rakeRun = (r: number) => Math.min(23, 1 + 3 * rakeHalf(r))
function horizontal([x, , z]: Vec) {
  return axes(x || z ? [x, 0, z] : [0, 0, -1])
}

export function cutDimensions(forge: number) {
  const grade = Math.floor(forge / 3)
  const gallery = { width: 2 + grade, height: 3 + grade }
  return {
    shuttle: { ...gallery, length: effects.shuttleLength + 4 * grade },
    stairs: { ...gallery, length: effects.stairLength + 4 * grade },
    rake: { width: 1 + 2 * effects.rakeRadius + 4 * grade },
    shaft: { width: 3 + 2 * grade, height: effects.shaftHeight + 8 * grade },
  }
}

// An even-width opening straddles the cell edge closest to the crosshair.
function prepared(a: Uint8Array, hit: Hit, dir: Vec, b: Bag) {
  const cut = b.armed
  const sizes = cutDimensions(b.progress.forge)
  if (cut === 'shuttle' || cut === 'stairs') {
    const size = sizes[cut]
    const basis = cut === 'stairs' ? horizontal(dir) : axes(dir)
    const { right, forward } = basis
    const [cx, cy, cz] = cell(hit.i)
    const side = (hit.p[0] - cx) * right[0] + (hit.p[2] - cz) * right[2] < 0 ? -0.5 : 0.5
    let center = offset([cx, cy, cz], right, size.width % 2 ? 0 : side)
    if (!forward[1]) center[1] = Math.max(size.height / 2, cy - 1.5 + size.height / 2)
    else if (!(size.height % 2)) center = offset(center, basis.up, 0.5)
    return shapeIndices(a, { ...basis, kind: cut, center, ...size })
  }
  const shaft = cut === 'shaft'
  const width = shaft ? sizes.shaft.width : sizes.rake.width
  return shapeIndices(a, {
    ...axes([0, 1, 0]), kind: 'tool', center: cell(hit.i),
    width, height: width, length: shaft ? sizes.shaft.height : 1,
  })
}

// A vein follows only face-connected cells of its starting material. Distance
// and count are both bounded, so a thin vein and a huge slab cost little alike.
function vein(a: Uint8Array, start: number, distance: number, budget: number, add: (i: number) => void) {
  const material = a[start]
  const queue = [start]
  const seen = new Set(queue)
  const visit = (i: number) => {
    if (a[i] !== material || seen.has(i) || queue.length >= budget) return
    seen.add(i)
    queue.push(i)
  }
  for (let layer = 0, pos = 0; layer <= distance && pos < queue.length; layer++) {
    const end = queue.length
    for (; pos < end; pos++) {
      const i = queue[pos]
      add(i)
      if (queue.length >= budget || layer === distance) continue
      const x = i % W, z = Math.floor(i / W) % D
      if (x) visit(i - 1)
      if (x < W - 1) visit(i + 1)
      if (z) visit(i - W)
      if (z < D - 1) visit(i + W)
      visit(i - LAYER)
      visit(i + LAYER)
    }
  }
}

function hammer(
  a: Uint8Array, hit: Hit, model: number, r: number, bell: boolean, add: (i: number) => void,
) {
  const [cx, cy, cz] = xyz(hit.i)
  // A fixed bonus alone would leave late hammers barely wider than a wooden shovel.
  const core = r * 1.25 + 0.75
  if (model === 1) {
    // Face-connected steps cover less volume than the spherical impact.
    const distance = Math.ceil(core * 1.35) + (bell ? 2 : 0)
    vein(a, hit.i, distance, Math.ceil(core ** 3 * (bell ? 4.5 : 3)), add)
    return
  }
  // Fracture the impact zone. A fault hammer also follows contact surfaces,
  // while the rubble hammer can jump air gaps to isolated stones.
  const limit = model === 2 ? r * 2 + 2 : model === 3 ? 2 * r + 7 : core
  for (let y = Math.max(0, Math.ceil(cy - limit)); y <= Math.min(H - 1, cy + limit); y++) {
    for (let z = Math.max(0, Math.ceil(cz - limit)); z <= Math.min(D - 1, cz + limit); z++) {
      const axis = (y - cy) ** 2 + (z - cz) ** 2
      if (axis > limit ** 2) continue
      for (let x = Math.max(0, Math.ceil(cx - limit)); x <= Math.min(W - 1, cx + limit); x++) {
        const i = idx(x, y, z)
        if (!a[i]) continue
        const d = axis + (x - cx) ** 2
        if (d > limit ** 2) continue
        if (d <= core ** 2) {
          add(i)
          continue
        }
        const west = x ? a[i - 1] : 0, east = x < W - 1 ? a[i + 1] : 0
        const north = z ? a[i - W] : 0, south = z < D - 1 ? a[i + W] : 0
        const down = a[i - LAYER] ?? 0, up = a[i + LAYER] ?? 0
        if (model === 2) {
          const m = a[i]
          if ((west && west !== m) || (east && east !== m) || (north && north !== m) ||
            (south && south !== m) || (down && down !== m) || (up && up !== m)) add(i)
        } else {
          const count = Number(west > 0) + Number(east > 0) + Number(north > 0) +
            Number(south > 0) + Number(down > 0) + Number(up > 0)
          if (count <= 2) add(i)
        }
      }
    }
  }
}

function stroke(
  a: Uint8Array, hit: Hit, dir: Vec, feet: Vec | undefined, b: Bag | undefined, r: number,
  add: (i: number) => void,
) {
  const tool = b?.progress.tool ?? 0
  const family = tool % 6, model = Math.floor(tool / 6)
  const center = cell(hit.i)
  const line = axes(dir)
  const flat = horizontal(dir)
  // Widen passages at radii 1.5, 3.25, 5, ... while keeping a centre cell.
  const size = 1 + 2 * Math.floor((r + 0.25) / 1.75)
  const length = 3 + Math.floor(r * 2)
  const cut = (shape: Parameters<typeof shapeIndices>[1]) => {
    for (const i of shapeIndices(a, shape)) add(i)
  }
  const ball = (p: Vec, radius: number) =>
    cut({ ...line, center: p, kind: 'palm', width: 0, height: 0, length: 0, radius })
  // Keep blocks supporting a smoothed path selectable even if the contact
  // lies just outside the sphere or on a boundary between two voxels.
  add(hit.i)
  switch (family) {
    case 0: {
      if (model === 1) {
        const reach = Math.ceil(r * 1.6)
        cut({
          ...line, kind: 'tool', center, length: reach, width: 2 * reach + 3, height: 2 * Math.ceil(r * 0.6) + 1,
          accept: (side, _v, along) => Math.abs(side) < 1.5 + along,
        })
      } else if (model === 2) {
        // The floor filter also applies to resonance and follow-up waves.
        ball(hit.p, r + 0.5)
      } else {
        ball(hit.p, r)
        if (model === 3) {
          const back = offset(center, line.forward, -r * 0.35)
          for (const side of [-1, 1]) ball(offset(back, line.right, side * r), r * 0.84)
        }
      }
      break
    }
    case 1: {
      // Leave room to find the next face beyond a fully boosted end chamber.
      const depth = model === 3 ? Math.min(length, maxWaveStep - 10) : length
      const shaft = { ...line, center, width: size, height: Math.max(3, size), length: depth, kind: 'tool' as const }
      cut(shaft)
      if (model === 1) {
        const side = (hit.p[0] - center[0]) * line.right[0] + (hit.p[2] - center[2]) * line.right[2]
        cut({ ...shaft, center: offset(center, line.right, (side < 0 ? -1 : 1) * (size + 1)) })
      } else if (model === 2) {
        cut({ ...shaft, width: size + 2 })
        cut({ ...shaft, height: size + 2 })
      } else if (model === 3) ball(offset(center, line.forward, depth - 1), r + 1)
      break
    }
    case 2: {
      const half = rakeHalf(r)
      const width = 1 + half * 2
      if (model === 2) {
        cut({ ...flat, kind: 'tool', center, length: rakeRun(r), width, height: 1 })
      } else {
        const disk = model === 3 ? Math.ceil(half * 1.7) : half
        const side = 1 + 2 * disk
        cut({
          ...axes([0, center[1] > 1 ? -1 : 1, 0]), kind: 'tool', center,
          width: side, height: side, length: model === 1 ? 2 : 1,
          accept: model === 3 ? (x, z) => x * x + z * z <= disk ** 2 : undefined,
        })
      }
      break
    }
    case 3: {
      const descending = model === 1
      const run = Math.min(maxWaveStep, length + (model >= 2 ? 9 : 1))
      const height = Math.max(3, size)
      const floor = Math.floor((feet?.[1] ?? 0) + 0.002)
      // Extend headroom upward from the first tread, including when the
      // player is looking down at the ground to start a descending flight.
      center[1] = Math.max(0, center[1] - 1.5, Math.min(floor - Number(descending), Math.floor(center[1]))) + height / 2
      cut({
        ...flat, kind: 'stairs', center, width: Math.max(3, size), height, length: run,
        step: (k) => {
          if (model === 3) k = Math.min(k, run - 5)
          return Math.floor(k / 2) * (descending ? -1 : 1)
        },
      })
      break
    }
    case 4: {
      const bore = Math.max(3, size)
      const height = Math.min(maxWaveStep, length + Math.ceil(r))
      const drill = (sign: number) => cut({
        ...axes([0, sign, 0]), kind: 'tool', center, width: bore, height: bore, length: height,
      })
      if (model !== 1) drill(1)
      if (model === 1 || model === 2) drill(-1)
      if (model === 3) {
        cut({ ...flat, kind: 'tool', center: offset(center, [0, 1, 0], height - Math.ceil(bore / 2)),
          width: bore, height: bore, length: height })
      }
      break
    }
    case 5:
      hammer(a, hit, model, r, !!b?.equipped.includes('chime'), add)
      break
  }
}

// Compute the full cut before committing any changes to the terrain.
export function excavation(
  a: Uint8Array,
  s: State,
  origin: Vec,
  dir: Vec,
  fine: boolean,
  now: number,
  bag?: Bag,
  feet?: Vec,
  expectedTarget?: number,
): Cut | null {
  const hit = ray(a, origin, dir, reach(bag, now))
  if (!hit || !a[hit.i]) return null
  // A teammate may already have removed this face. Never redirect a precision cut to the next layer.
  if (expectedTarget !== undefined && hit.i !== expectedTarget) return null
  const base = { p: hit.p, target: hit.i, material: a[hit.i] }
  if (fine) return { ...base, indices: [hit.i] }
  if (bag?.armed) {
    const indices = prepared(a, hit, dir, bag)
    return indices.length ? { ...base, indices } : null
  }
  const support = bag?.equipped.includes('seal') && feet ? feet.map(Math.floor) : null
  const floor = bag?.progress.tool === 12 && feet ? Math.floor(feet[1] + 0.002) * LAYER : 0
  const sieve = bag?.charges.sieve
  const removed = new Set<number>()
  const canRemove = (i: number) => {
    if (i < floor || (sieve && a[i] !== base.material)) return false
    return !support || Math.floor(i / LAYER) !== support[1] - 1 ||
      Math.abs(i % W - support[0]) > 1 || Math.abs(Math.floor(i / W) % D - support[2]) > 1
  }
  const add = (i: number) => {
    if (canRemove(i)) removed.add(i)
  }
  const r = (bag ? radius(bag.progress, false) : 1.01)
    + (bag?.charges.giant ? effects.giantRadius : 0)
    + (bag?.charges.cauldron ? 1.5 : 0)
  stroke(a, hit, dir, feet, bag, r, add)
  if (!removed.size) return null

  let effect: SkillEffect | undefined
  if (bag && learned(s, 0) && bag.skills.combo === 2) {
    const form = skillForm(bag, 'tide')
    const hits = [hit.p]
    let surface = hit
    // Reject a protected face before its wave can affect surrounding rock.
    const tool = bag.progress.tool
    let seek = tool % 6 ? Math.min(maxWaveStep, 6 + r * 3) : r + 1.75
    if (tool === 6) seek = Math.ceil(r * 1.6) + 1.75
    if (tool === 14) seek = rakeRun(r) + 1.75
    // The texture limit is per axis. A slanted ray needs more travel to
    // clear the same 25-cell shaft, even a degree away from vertical.
    if (seek === maxWaveStep) seek = maxWaveStep * Math.hypot(...dir) / Math.max(...dir.map(Math.abs)) + 1e-6
    for (let k = 1; k < (form === 2 ? 9 : 3); k++) {
      const next = ray(a, surface.p, dir, seek, removed)
      if (!next || !canRemove(next.i)) break
      stroke(a, next, dir, feet, bag, r, add)
      hits.push(next.p)
      surface = next
    }
    effect = { kind: 'tide', form, dir, center: hit.p, hits, radius: r }
  }
  if (bag && learned(s, 1) && skillForm(bag, 'echo') === 2) {
    const before = removed.size
    // On a solid face the shared resonance can otherwise swallow the entire hammer strike.
    const hammerBonus = bag.progress.tool % 6 === 5 ? 2 : 0
    const range = Math.ceil(r * 1.5) + (bag.equipped.includes('chime') ? 4 : 2) + hammerBonus
    vein(a, hit.i, range, range ** 3, add)
    if (removed.size > before) {
      effect ??= { kind: 'echo', form: 2, dir, center: hit.p, radius: range }
      effect.echo = true
    }
  }
  return { ...base, indices: Array.from(removed), hits: effect?.hits, effect }
}
