import test from 'node:test'
import assert from 'node:assert/strict'
import { W, H, D, idx, xyz, type Vec } from '../shared/terrain.ts'
import { initialRuins } from '../shared/ruins.ts'
import { newBag } from '../shared/items.ts'
import { costs, toolCost, TOOLS } from '../shared/tools.ts'
import { cutDimensions, excavation } from '../shared/excavate.ts'
import type { State } from '../shared/net.ts'
import { dig } from '../server/dig.ts'
import { CutMark } from '../src/cut-mark.ts'

const eye: Vec = [80.5, 44.5, 105]
const feet: Vec = [80.5, 42.9, 105]
const north: Vec = [0, 0, -1]
function quarry(seamHeight = 47) {
  const a = new Uint8Array(W * H * D)
  for (let y = 0; y < 100; y++)
    for (let z = 10; z < 103; z++) a.fill(y < seamHeight ? 2 : 3, idx(25, y, z), idx(145, y, z))
  const isolated = idx(71, 46, 104)
  a[isolated] = 2
  const s: State = { total: 1116001, dug: 0, elapsed: 0, version: 0, ruins: initialRuins() }
  const b = newBag('worker')
  b.progress.forge = 9
  const cut = (tool: number, dir = north) => {
    b.progress.tool = tool
    return excavation(a, s, eye, dir, false, 0, b, feet)!
  }
  return { a, b, s, cut, isolated }
}

test('tools retain three times the starter volume on a full wall at their reference forge levels', () => {
  const { b, cut } = quarry(100)
  // Keep the original geometry benchmarks independent of when the rack unlocks each tool.
  const levels = [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 5, 5, 6, 6, 6, 6, 7, 7, 7, 7, 8, 8, 8]
  for (let tool = 1; tool < TOOLS.length; tool++) {
    b.progress.forge = levels[tool]
    const starter = cut(0).indices.length
    const dug = cut(tool).indices.length
    assert(dug >= 3 * starter, `${TOOLS[tool]}: ${dug} vs ${starter}`)
  }
})

test('earlier unlocks use the actual forge level earned so far', () => {
  const { b, cut } = quarry(100)
  for (let tool = 1; tool < TOOLS.length; tool++) {
    b.progress.xp = toolCost(tool)
    b.progress.forge = costs.forge.findLastIndex(cost => cost <= b.progress.xp)
    const starter = cut(0).indices.length
    const dug = cut(tool).indices.length
    // At forge 4, the descending steps and downward bore are still three blocks wide.
    if (tool === 9 || tool === 10) {
      assert.equal(b.progress.forge, 4)
      assert.equal(dug, tool === 9 ? 81 : 66)
      assert(dug >= 2 * starter)
    } else assert(dug >= 3 * starter, TOOLS[tool])
  }
})

test('hammer impacts grow beyond the starter shovel and keep their advantage under resonance', () => {
  const { b, s, cut } = quarry(100)
  b.progress.xp = toolCost(5)
  b.progress.forge = costs.forge.findLastIndex(cost => cost <= b.progress.xp)
  assert.equal(b.progress.forge, 2)
  assert.equal(cut(5).indices.length, 59)
  b.progress.forge = 3
  const impact = cut(5).indices.map(xyz)
  assert(new Set(impact.map(([x]) => x)).size >= 7)
  assert(new Set(impact.map(([, , z]) => z)).size >= 4)
  assert(impact.length >= 6 * cut(0).indices.length)

  for (let forge = 0; forge < costs.forge.length; forge++) {
    b.progress.forge = forge
    const volumes = [5, 11, 17, 23].map(tool => cut(tool).indices.length)
    assert(volumes[0] >= 3 * cut(0).indices.length)
    assert(volumes.every((n, i) => !i || n > volumes[i - 1]), `forge ${forge}: ${volumes}`)
  }

  s.ruins.solved[1] = true
  b.progress.xp = 36000
  b.skills.uses.echo = 3000
  b.skills.forms.echo = 2
  for (const bell of [null, 'chime'] as const) {
    b.equipped[0] = bell
    const hammer = cut(5)
    assert(hammer.effect?.echo)
    assert(hammer.indices.length >= 1.5 * cut(0).indices.length)
  }
})

test('all 24 tools have distinct footprints, exact server hits, one-cell precision and no double counting', () => {
  const { a, s, b, cut } = quarry()
  const footprints = new Set<string>()
  for (let i = 0; i < TOOLS.length; i++) {
    const preview = cut(i)
    const { indices, target } = preview
    assert(indices.includes(target), TOOLS[i])
    assert.equal(indices.length, new Set(indices).size, TOOLS[i])
    footprints.add(indices.slice().sort((u, v) => u - v).join(','))
    const old = indices.map((j) => a[j])
    assert(old.every(Boolean))
    assert.deepEqual(excavation(a, s, eye, north, true, 0, b, feet)?.indices, [target])
    assert.deepEqual(dig(a, s, eye, north, false, 0, b, feet)?.indices, indices)
    assert(indices.every((j) => !a[j]))
    for (let j = 0; j < indices.length; j++) a[indices[j]] = old[j]
  }
  assert.equal(footprints.size, 24)
})

test('shovel leaves footing, picks separate lanes and open chambers, rakes stay horizontal', () => {
  const { cut } = quarry()
  const xs = (tool: number) => new Set(cut(tool).indices.map((i) => xyz(i)[0]))
  const ys = (tool: number) => new Set(cut(tool).indices.map((i) => xyz(i)[1]))
  assert(ys(0).has(41))
  assert(Math.min(...ys(12)) >= Math.floor(feet[1]))
  assert(xs(6).size > xs(0).size)
  assert(xs(18).size > xs(0).size)
  assert(!xs(7).has(83) && xs(7).has(84))
  assert(xs(13).size > xs(1).size && ys(13).size > ys(1).size)
  assert(cut(19).indices.includes(idx(84, 44, 92)))
  assert.equal(ys(2).size, 1)
  assert.equal(ys(8).size, 2)
  assert.equal(ys(14).size, 1)
  assert.equal(ys(20).size, 1)
  assert(xs(20).size > xs(2).size)
  assert(cut(14).indices.some((i) => xyz(i)[2] <= 80))
})

test('steps climb or descend in pairs, the last flight has a landing, drills cut in the right direction', () => {
  const { cut } = quarry()
  const levels = (tool: number) => {
    const floor = new Map<number, number>()
    for (const i of cut(tool).indices) {
      const [x, y, z] = xyz(i)
      if (x === 80) floor.set(z, Math.min(floor.get(z) ?? Infinity, y))
    }
    return [...floor.keys()].sort((a, b) => b - a).map((z) => floor.get(z)!)
  }
  const up = levels(3), down = levels(9), long = levels(15), landing = levels(21)
  assert.equal(up[0], up[1])
  assert.equal(up[2], up[0] + 1)
  assert.equal(down[2], down[0] - 1)
  assert(long.length > up.length)
  assert.equal(new Set(landing.slice(-5)).size, 1)
  const bore = (tool: number) => cut(tool).indices.map(xyz)
  assert(bore(4).every(([, y]) => y >= 44))
  assert(bore(10).every(([, y]) => y <= 44))
  assert(bore(16).some(([, y]) => y > 44) && bore(16).some(([, y]) => y < 44))
  assert(bore(22).some(([, y, z]) => y > 44 && z < 95))
})

test('hammer limits propagation to veins, material interfaces or scattered rock', () => {
  const { cut, a, b, isolated } = quarry()
  assert(cut(11).indices.every((i) => a[i] === 2))
  assert(!cut(11).indices.includes(isolated))
  const seam = idx(88, 47, 102)
  assert(!cut(5).indices.includes(seam))
  assert(cut(17).indices.includes(seam))
  assert(!cut(17).indices.includes(isolated))
  assert(cut(23).indices.includes(isolated))
  b.charges.sieve = 1
  for (let id = 0; id < 24; id++) assert(cut(id).indices.every((i) => a[i] === 2))
})

test('all four prepared items gain the exact advertised footprint every three forge levels', () => {
  const { a, s, b } = quarry()
  for (const forge of [0, 3, 6, 9]) {
    b.progress.forge = forge
    const d = cutDimensions(forge)
    const volumes = {
      shuttle: d.shuttle.width * d.shuttle.height * d.shuttle.length,
      stairs: d.stairs.width * d.stairs.height * d.stairs.length,
      shaft: d.shaft.width * ((d.shaft.width + 1) / 2) * d.shaft.height,
      rake: d.rake.width * ((d.rake.width + 1) / 2),
    }
    for (const item of ['shuttle', 'stairs', 'shaft', 'rake'] as const) {
      b.armed = item
      const hit = excavation(a, s, eye, north, false, 0, b, feet)!
      assert.equal(hit.indices.length, volumes[item])
      assert.equal(excavation(a, s, eye, north, false, 0, b, feet, hit.target + 1), null)
      assert.equal(b.armed, item)
    }
  }
})

test('a charged, filtered, diagonal nine-hit preview is bounded for every tool and never edits the wall', () => {
  const { s, a, b, cut } = quarry()
  s.ruins.solved.fill(true)
  b.progress.xp = 36000
  b.skills.uses.tide = 1000
  b.skills.uses.echo = 3000
  b.skills.forms.tide = b.skills.forms.echo = 2
  b.skills.combo = 2
  b.charges = { giant: 1, cauldron: 1, sieve: 1 }
  b.equipped = ['seal', 'chime']
  for (let i = 0; i < 24; i++) {
    const preview = cut(i, [0.6, 0, -0.8])
    assert(preview.indices.length > 0 && preview.indices.every((j) => a[j] === 2))
    assert.equal(new Set(preview.indices).size, preview.indices.length)
    assert(preview.hits && preview.hits.length <= 9)
  }
  assert.equal(b.skills.combo, 2)
  assert.equal(b.charges.cauldron, 1)
})

test('long sweeps fit the WebGL2 minimum and turn without retaining a giant texture', () => {
  const { s, a, b } = quarry()
  for (let z = 5; z < 300; z++) a.fill(2, idx(5, 44, z), idx(300, 44, z))
  b.progress.tool = 14
  b.progress.xp = 36000
  b.skills.uses.tide = 1000
  b.skills.forms.tide = 2
  b.skills.combo = 2
  b.charges = { giant: 1, cauldron: 1 }
  s.ruins.solved.fill(true)
  const mark = new CutMark()
  const aims: [Vec, Vec][] = [
    [[150.5, 44.5, 302], north],
    [[302, 44.5, 150.5], [-1, 0, 0]],
  ]
  for (const [origin, dir] of aims) {
    const hit = excavation(a, s, origin, dir, false, 0, b, feet)!
    assert.equal(hit.hits?.length, 9)
    mark.show(hit.indices, '#78e5d6')
    const { width, height, depth, data } = mark.mask.image
    assert(Math.max(width, height, depth) <= 256)
    assert(Math.min(width, depth) <= 32)
    assert.equal(data!.filter(Boolean).length, hit.indices.length)
  }
  mark.mask.dispose()
})

test('boosted nine-wave drills, chambers and wide impacts fit a 256-texel preview', () => {
  const { s, a, b } = quarry()
  b.progress.xp = 36000
  b.skills.uses.tide = 1000
  b.skills.forms.tide = 2
  b.skills.combo = 2
  b.charges = { giant: 1, cauldron: 1 }
  s.ruins.solved[0] = true
  const mark = new CutMark()
  function sweep(tool: number, origin: Vec, dir: Vec) {
    b.progress.tool = tool
    const hit = excavation(a, s, origin, dir, false, 0, b)!
    assert.equal(hit.hits?.length, 9, TOOLS[tool])
    mark.show(hit.indices, '#78e5d6')
    const { width, height, depth } = mark.mask.image
    assert(Math.max(width, height, depth) <= 256, TOOLS[tool])
  }

  a.fill(2)
  for (const y of [30, 300]) {
    for (let h = y - 2; h <= y + 4; h++) a[idx(160, h, 160)] = 0
  }
  const tilt = Math.PI / 180
  sweep(16, [160.5, 300.5, 160.5], [Math.sin(tilt), -Math.cos(tilt), 0])
  sweep(22, [160.5, 30.5, 160.5], [Math.sin(tilt), Math.cos(tilt), 0])
  sweep(19, [160.5, 300.5, 160.5], [Math.SQRT1_2, 0, -Math.SQRT1_2])

  // Isolated stones on both ends exercise the full width of the first and last hit.
  a.fill(0)
  for (let k = 0; k < 9; k++) a[idx(160, 170, 290 - 25 * k)] = 2
  a[idx(161, 170, 313)] = a[idx(160, 170, 66)] = 2
  for (const tool of [20, 23]) sweep(tool, [160.5, 170.5, 293], north)
  mark.mask.dispose()
})
