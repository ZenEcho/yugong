import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Scene } from 'three'
import { WebSocket } from 'ws'
import { initialRuins } from '../shared/ruins.ts'
import { W, H, D, idx, xyz, makeTerrain, ray, type Vec } from '../shared/terrain.ts'
import { skillCut, skillIds, skillForm, nextRank, rank, resolveSkill, linked, type Cast } from '../shared/skills.ts'
import { excavation } from '../shared/excavate.ts'
import { newBag } from '../shared/items.ts'
import { cooldown, radius } from '../shared/tools.ts'
import { type State, type GameInput } from '../shared/net.ts'
import { Room } from '../server/game.ts'
import { Store } from '../server/store.ts'
import { Walker } from '../src/walker.ts'
import { Relics } from '../src/ruins.ts'
import { CutMark } from '../src/cut-mark.ts'

const north: Vec = [0, 0, -1]
const blank = () => new Uint8Array(W * H * D)
const state = (total: number): State => ({
  total,
  dug: 0,
  elapsed: 0,
  version: 0,
  ruins: initialRuins(),
})
function wall() {
  const a = blank()
  for (let y = 0; y < 50; y++) for (let z = 30; z < 80; z++) a.fill(2, idx(24, y, z), idx(104, y, z))
  return a
}
const eye: Vec = [60.5, 24.5, 82]
const feet: Vec = [60.5, 22.9, 82]

test('starter Q opens the lamp gallery in one cut, keeping the stairs and gallery floor', (t) => {
  const a = makeTerrain()
  const relics = new Relics(new Scene(), a)
  t.after(() => relics.dispose())
  const w = new Walker(a, relics)
  w.keys.add('KeyW')
  const walk = (n: number) => {
    for (let i = 0; i < n; i++) {
      w.step(0.01)
      assert(!w.blocked(...w.p))
    }
  }
  walk(460)
  assert.equal(w.y, 2)
  const cut = skillCut(a, w.eye(0), north, w.p, newBag('worker'), 'pierce')!
  assert.equal(cut.indices.length, 36)
  for (const i of cut.indices) {
    assert.ok(a[i] && xyz(i)[1] >= 2)
    a[i] = 0
  }
  assert.equal(ray(a, w.eye(0), north, 8), null)
  walk(760)
  assert.ok(w.ground && w.y === 2 && w.z < 278)
})

test('all ten forge tiers have exact level cuts, triple lanes, spherical palms, bounds and reach', () => {
  const a = wall()
  const bag = newBag('worker')
  for (let i = 0; i < 10; i++) {
    bag.progress.forge = i
    const width = [3, 3, 3, 5, 5, 5, 5, 7, 7, 7][i],
      length = [8, 10, 11, 12, 13, 14, 15, 16, 17, 18][i]
    for (const kind of ['pierce', 'wide'] as const) {
      const q = skillCut(a, eye, north, feet, bag, kind)!
      assert.equal(q.indices.length, width * width * length * (kind === 'wide' ? 3 : 1))
      assert.equal(new Set(q.indices).size, q.indices.length)
      assert.ok(q.indices.every((j) => xyz(j)[1] >= Math.floor(feet[1])))
    }
    const palm = skillCut(a, eye, north, feet, bag, 'palm')!
    const radius = 10 + Math.ceil(i / 2)
    const half = (2 * Math.PI * radius ** 3) / 3
    assert.ok(Math.abs(palm.indices.length - half) < 0.02 * half)
    assert.ok(
      palm.indices.every((j) => {
        const [x, y, z] = xyz(j)
        return Math.hypot(x - 60, y - 24, z + 0.5 - 80) <= radius
      }),
    )
  }
  assert.equal(skillCut(a, [60, 24, 92.01], north, feet, bag, 'wide'), null)
  assert.equal(skillCut(a, [60, 24, 120.01], north, feet, bag, 'palm'), null)
  assert.ok(skillCut(a, [60, 24, 120], north, feet, bag, 'palm'))
  bag.progress.forge = 3
  const slope = skillCut(a, eye, [Math.SQRT1_2, 0, -Math.SQRT1_2], feet, bag, 'pierce')!
  assert.ok(slope.indices.includes(idx(69, 24, 73)))
  assert.ok(!slope.indices.includes(idx(62, 24, 73)))
  const b = blank()
  b[idx(0, 0, 0)] = b[idx(W - 1, 0, 0)] = 1
  assert.deepEqual(skillCut(b, [0.5, 4, 0.5], [0, -1, 0], [0.5, 2.4, 0.5], bag, 'wide')!.indices, [0])
})

test('surface preview matches the largest angled cuts and resets after a palm preview', () => {
  const a = wall()
  const mark = new CutMark()
  const s = state(200000)
  s.ruins.solved.fill(true)
  const b = newBag('A')
  b.progress.forge = 9
  b.progress.xp = 36000
  for (const id of skillIds) {
    b.skills.uses[id] = 5000
    b.skills.forms[id] = 2
  }
  b.skills.charged = true
  b.charges.giant = 8
  b.skills.combo = 2
  const check = (indices: number[]) => {
    mark.show(indices, '#78e5d6')
    const { data, width, height, depth } = mark.mask.image
    const { x, y, z } = mark.origin
    const version = mark.mask.version
    mark.show(indices.slice(), '#ffd27b')
    assert.equal(mark.mask.version, version)
    mark.origin.set(...eye, 15)
    mark.show(indices, '#78e5d6')
    assert.deepEqual(mark.origin.toArray(), [x, y, z, -1])
    assert.equal(data!.filter(Boolean).length, indices.length)
    for (const i of indices) {
      const local = xyz(i).map((v, k) => v - [x, y, z][k])
      assert(local.every((v, k) => v >= 1 && v < [width, height, depth][k] - 1))
      assert.equal(data![local[0] + width * (local[1] + height * local[2])], 255)
    }
  }
  for (const raw of [north, [1, 0.4, -1], [-0.5, -0.75, -1]]) {
    const dir = raw.map((d) => d / Math.hypot(...raw)) as Vec
    for (const kind of ['pierce', 'wide', 'palm'] as const) check(skillCut(a, eye, dir, feet, b, kind)!.indices)
    for (const item of ['shuttle', 'stairs', 'shaft', 'rake', null] as const) {
      b.armed = item
      check(excavation(a, s, eye, dir, false, 0, b, feet)!.indices)
    }
  }
  mark.mask.dispose()
})

test('third ordinary shovel traces three new faces without editing the preview', () => {
  const a = wall(),
    s = state(200000),
    b = newBag('worker')
  s.ruins.solved.fill(true)
  assert.equal(cooldown(b.progress), 800)
  assert.equal(radius(b.progress, false), 1.01)
  b.skills.combo = 2
  const preview = excavation(a, s, eye, north, false, 0, b, feet)!
  assert.deepEqual(
    preview.hits?.map((p) => p[2]),
    [80, 79, 78],
  )
  assert.deepEqual(
    preview.indices.map((i) => xyz(i)[2]),
    [79, 78, 77],
  )
  assert.ok(preview.indices.every((i) => a[i] === 2))
  assert.equal(excavation(a, s, eye, north, true, 0, b, feet)!.indices.length, 1)
  b.armed = 'shuttle'
  assert.equal(excavation(a, s, eye, north, false, 0, b, feet)!.hits, undefined)
  b.armed = null
  b.progress.forge = 9
  const large = excavation(a, s, eye, north, false, 0, b, feet)!
  assert.equal(large.hits?.length, 3)
  assert.equal(large.indices.length, new Set(large.indices).size)
})

function fixture(a: Uint8Array, total: number, t: import('node:test').TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-skill-'))
  const store = new Store(dir, a)
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const code = 'SKILL1',
    s = state(total)
  store.create(code, s)
  const room = new Room(code, store, { terrain: a, state: s, dirty: [] })
  const ws = { readyState: WebSocket.OPEN, send() {} } as unknown as WebSocket
  room.join(ws, 'worker', 'a'.repeat(32))
  const member = room.members.get(ws)!
  const send = (event: GameInput) => room.input(ws, event)
  const cast = (kind: Cast, origin: Vec, dir: Vec = north, target = ray(a, origin, dir, 40)?.i ?? -1) => {
    send({ t: 'move', p: [origin[0], origin[1] - 1.6, origin[2]], yaw: 0, pitch: 0 })
    send({ t: 'cast', kind, origin, dir, target })
  }
  return { store, code, room, s, member, cast, send }
}

test('server rejects locked, early, missed and stale casts, respects cooldown, and gives 30 charges only for direct hits', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 })
  const a = wall()
  const { s, room, member, cast, send, store, code } = fixture(a, 200000, t)
  const b = member.bag
  cast('palm', eye)
  cast('wide', eye)
  cast('pierce', eye, [0, 1, 0])
  cast('pierce', eye, north, 0)
  assert.equal(s.version, 0)
  assert.equal(b.skills.qReadyAt, 0)
  s.ruins.solved.fill(true)
  b.counts.shuttle = 1
  b.armed = 'shuttle'
  cast('palm', eye)
  assert.equal(b.skills.power, 0)
  assert.equal(b.armed, 'shuttle')
  cast('palm', [32.5, 24.5, 82])
  assert.equal(s.version, 1)
  send({ t: 'channel', held: true })
  cast('wide', [32.5, 24.5, 82])
  assert.equal(b.skills.qReadyAt, 0)
  send({ t: 'channel', held: true })
  t.mock.timers.tick(400)
  cast('wide', [32.5, 24.5, 82])
  assert.equal(b.skills.power, 1)
  assert.equal(b.skills.qReadyAt, 106400)
  assert.equal(b.armed, 'shuttle')
  cast('pierce', [44.5, 24.5, 82])
  assert.equal(s.version, 2)
  const stroke = (x: number, fine = false) => {
    t.mock.timers.tick(810)
    send({ t: 'move', p: [x, 22.9, 82], yaw: 0, pitch: 0 })
    send({ t: 'dig', origin: [x, 24.5, 82], dir: north, fine })
  }
  stroke(40.5)
  assert.equal(b.armed, null)
  stroke(43.5, true)
  assert.deepEqual(b.skills, {
    ...newBag('worker').skills, power: 3, combo: 0, qReadyAt: 106400,
    uses: { pierce: 0, tide: 0, echo: 0, wide: 1, palm: 1 },
  })
  for (let i = 0; i < 26; i++) stroke(72.5 + i)
  assert.equal(b.skills.power, 29)
  assert.equal(b.skills.combo, 2)
  cast('palm', [54, 6, 82])
  assert.equal(b.skills.power, 29)
  stroke(98.5)
  assert.equal(b.skills.power, 30)
  assert.equal(b.skills.combo, 0)
  assert.equal(s.version, 31)
  cast('palm', [54, 6, 82])
  assert.equal(b.skills.power, 0)
  assert.equal(s.version, 32)
  room.persist()
  assert.deepEqual(store.bag(code, b.owner)?.skills, b.skills)
  assert.equal(store.load(code)!.state.dug, s.dug)
  assert.equal(a.reduce((v, c) => v + Number(!!c), 0) + s.dug, s.total)
})

test('a skill can remove a foundation, settle its unsupported roof, then end the room exactly once', (t) => {
  const a = blank()
  for (let x = 158; x < 162; x++) for (let z = 268; z < 272; z++) a[idx(x, 1, z)] = 2
  a[idx(160, 0, 271)] = a[idx(160, 2, 271)] = a[idx(160, 3, 271)] = a[idx(160, 4, 271)] = 3
  const { room, s, cast, store, code, send } = fixture(a, 20, t)
  s.ruins.solved[2] = true
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const origin: Vec = [160.5, 2.6, 274]
  send({ t: 'channel', held: true })
  t.mock.timers.tick(400)
  cast('wide', origin)
  assert(s.ruins.displaced[0])
  assert.equal(s.dug, 18)
  room.check()
  assert.equal(s.dug, 18)
  assert.equal(a[idx(160, 1, 271)], 3)
  t.mock.timers.tick(6000)
  cast('pierce', [160.5, 3, 271.5], [0, -1, 0])
  assert.equal(s.dug, s.total)
  const version = s.version
  cast('pierce', origin)
  assert.equal(s.version, version)
  room.persist()
  const saved = store.load(code)!
  assert.equal(saved.state.dug, saved.state.total)
  assert(!saved.terrain.some(Boolean))
})

test('forms require both personal practice and experience and can be switched back', () => {
  for (const id of skillIds) {
    const bag = newBag('owner')
    bag.skills.forms[id] = 2
    for (let i = 0; i < 2; i++) {
      const target = nextRank(bag, id)!
      bag.progress.xp = target.xp
      bag.skills.uses[id] = target.uses - 1
      assert.equal(rank(bag, id), i)
      bag.progress.xp--
      bag.skills.uses[id]++
      assert.equal(skillForm(bag, id), i)
      bag.progress.xp++
      assert.equal(skillForm(bag, id), i + 1)
    }
    assert.equal(nextRank(bag, id), undefined)
    bag.skills.forms[id] = 0
    assert.equal(skillForm(bag, id), 0)
    assert.equal(rank(bag, id), 2)
  }
})

test('third hit charges one Q, stale Q keeps it, good Q grants extra power, palm refreshes Q', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 })
  const a = wall()
  const { s, member, cast, send } = fixture(a, 200000, t)
  const b = member.bag
  b.equipped = ['pendant', 'cauldron']
  b.skills.power = 0
  s.ruins.solved[3] = true
  for (let i = 0; i < 3; i++) {
    const origin: Vec = [30.5 + i, eye[1], eye[2]]
    send({ t: 'move', p: [origin[0], 22.9, origin[2]], yaw: 0, pitch: 0 })
    send({ t: 'dig', origin, dir: north, fine: false })
    t.mock.timers.tick(810)
  }
  assert.equal(b.skills.charged, true)
  assert.equal(b.skills.uses.tide, 0)
  cast('pierce', eye, north, 0)
  assert.equal(b.skills.charged, true)
  assert.equal(b.skills.uses.pierce, 0)
  const cut = skillCut(a, eye, north, feet, b, 'pierce')!
  assert.equal(cut.shape.length, (8 + 4) * 1.5)
  cast('pierce', eye)
  assert(cut.indices.every((i) => !a[i]))
  assert.equal(b.skills.charged, false)
  assert.equal(b.skills.uses.pierce, 1)
  assert.equal(b.skills.power, 3 + 1 + 6)
  assert(b.skills.qReadyAt > Date.now())
  b.skills.power = 30
  cast('palm', [88, 8, 83])
  assert.equal(b.skills.qReadyAt, 0)
  assert.equal(b.charges.cauldron, 3)
  const origin: Vec = [40.5, 24.5, 82]
  send({ t: 'move', p: [40.5, 22.9, 82], yaw: 0, pitch: 0 })
  send({ t: 'dig', origin, dir: north, fine: true })
  assert.equal(b.charges.cauldron, 3)
  t.mock.timers.tick(810)
  send({ t: 'dig', origin, dir: north, fine: false })
  assert.equal(b.charges.cauldron, 2)
})

test('advanced skills extend the tunnel, expand the far chamber, add the cross and protect the caster', () => {
  const a = wall(), b = newBag('A')
  b.progress.xp = 36000
  for (const kind of ['pierce', 'wide', 'palm'] as const) {
    b.skills.uses[kind] = 1000
    const form = (n: number) => {
      b.skills.forms[kind] = n
      return skillCut(a, [60.5, 24.5, 81], north, [60.5, 22.9, 81], b, kind)!
    }
    const one = form(0), two = form(1), three = form(2)
    assert.equal(three.effect.form, 2)
    assert.equal(three.indices.length, new Set(three.indices).size)
    assert(three.indices.length > two.indices.length)
    if (kind === 'palm') {
      assert(two.indices.length < one.indices.length)
      assert.equal(three.effect.hits?.length, 3)
      assert(three.indices.some((i) => xyz(i)[2] < 50))
      assert(!two.indices.includes(idx(60, 21, 79)))
      b.equipped[0] = 'ward'
      assert(!form(0).indices.includes(idx(60, 21, 79)))
    } else {
      assert(two.indices.length > one.indices.length)
      if (kind === 'pierce') {
        assert.equal(two.shape.length, one.shape.length + 6)
        assert(three.indices.some((i) => xyz(i)[2] < 80 - two.shape.length))
      }
      assert(three.indices.every((i) => xyz(i)[1] >= Math.floor(feet[1])))
    }
  }
})

test('nine waves use real faces, yield bounded power and preserve both rewards when resonance fires', () => {
  const a = wall(), s = state(200000), b = newBag('A')
  s.ruins.solved.fill(true)
  b.progress.xp = 36000
  b.skills.power = 0
  b.skills.combo = 2
  b.skills.uses.tide = 1000
  b.skills.forms.tide = 2
  b.skills.uses.echo = 3000
  b.skills.forms.echo = 2
  b.equipped = ['surge', 'chime']
  const cut = excavation(a, s, eye, north, false, 0, b, feet)!
  assert.equal(cut.effect?.kind, 'tide')
  assert.equal(cut.effect?.echo, true)
  assert.equal(cut.hits?.length, 9)
  assert.equal(cut.indices.length, new Set(cut.indices).size)
  b.equipped[1] = null
  const short = excavation(a, s, eye, north, false, 0, b, feet)!
  assert(short.indices.length < cut.indices.length)
  resolveSkill(b, s, 'normal', cut.effect, 0)
  assert.equal(b.skills.power, 1 + 2 + 2)
  assert.equal(b.skills.uses.tide, 1001)
  assert.equal(b.skills.uses.echo, 3001)
  assert.equal(b.skills.combo, 0)
  assert.equal(b.skills.charged, true)
})

test('each late-game link requires its own experience and skill practice thresholds', () => {
  for (const [id, xp, uses] of [
    ['pierce', 24800, 8],
    ['tide', 29200, 750],
    ['palm', 31400, 15],
  ] as const) {
    const b = newBag('owner')
    b.progress.xp = xp
    b.skills.uses[id] = uses - 1
    assert.equal(linked(b, id), false)
    b.skills.uses[id]++
    b.progress.xp--
    assert.equal(linked(b, id), false)
    b.progress.xp++
    assert.equal(linked(b, id), true)
  }
})

test('palm, empowered pierce and nine waves chain on the server only after real hits', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 })
  const a = wall()
  const { s, member, cast, send } = fixture(a, 200000, t)
  s.ruins.solved.fill(true)
  const b = member.bag
  b.progress.xp = 31400
  Object.assign(b.skills.uses, { pierce: 8, tide: 750, palm: 15 })
  b.skills.forms.tide = 2
  b.skills.qReadyAt = 105000
  cast('palm', eye, [0, 1, 0])
  assert.equal(b.skills.charged, false)
  assert.equal(b.skills.qReadyAt, 105000)
  assert.equal(b.skills.power, 30)
  cast('palm', eye)
  assert.equal(b.skills.charged, true)
  assert.equal(b.skills.qReadyAt, 0)
  const face: Vec = [32.5, 24.5, 82]
  cast('pierce', face, north, 0)
  assert.equal(b.skills.combo, 0)
  assert.equal(b.skills.charged, true)
  cast('pierce', face)
  assert.equal(a[idx(32, 24, 68)], 0)
  assert.equal(b.skills.combo, 2)
  assert.equal(b.skills.charged, false)
  assert.equal(b.skills.qReadyAt, 106000)
  const origin: Vec = [90.5, 24.5, 82]
  send({ t: 'move', p: [90.5, 22.9, 82], yaw: 0, pitch: 0 })
  send({ t: 'dig', origin, dir: [0, 0, 1], fine: false })
  assert.equal(b.skills.combo, 2)
  assert.equal(b.skills.uses.tide, 750)
  assert.equal(b.skills.qReadyAt, 106000)
  send({ t: 'dig', origin, dir: north, fine: true })
  assert.equal(b.skills.combo, 2)
  t.mock.timers.tick(810)
  const before = s.dug
  send({ t: 'dig', origin, dir: north, fine: false })
  assert.equal(s.dug - before, 9)
  assert.equal(b.skills.combo, 0)
  assert.equal(b.skills.uses.tide, 751)
  assert.equal(b.skills.qReadyAt, 104000)
  assert.equal(b.skills.charged, true)
})

test('a linked palm also empowers wide Q, which does not prime three waves', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 })
  const a = wall()
  const { s, member, cast, send } = fixture(a, 200000, t)
  s.ruins.solved.fill(true)
  const b = member.bag
  b.progress.xp = 31400
  b.skills.uses.palm = 15
  b.skills.uses.pierce = 8
  cast('palm', eye)
  const origin: Vec = [32.5, 24.5, 82]
  send({ t: 'channel', held: true })
  t.mock.timers.tick(400)
  cast('wide', origin)
  assert.equal(a[idx(36, 24, 68)], 0)
  assert.equal(a[idx(36, 24, 67)], 2)
  assert.equal(b.skills.power, 7)
  assert.equal(b.skills.charged, false)
  assert.equal(b.skills.combo, 0)
})

test('links do not bypass locked ruins, initial practice or the empowered Q requirement', () => {
  const s = state(200000), b = newBag('owner')
  s.ruins.solved[3] = true
  b.progress.xp = 31399
  b.skills.uses.palm = 15
  b.skills.uses.pierce = 8
  resolveSkill(b, s, 'palm', undefined, 0)
  assert.equal(b.skills.charged, false)
  b.skills.charged = true
  resolveSkill(b, s, 'pierce', undefined, 0)
  assert.equal(b.skills.combo, 0)
  s.ruins.solved[0] = true
  resolveSkill(b, s, 'pierce', undefined, 6000)
  assert.equal(b.skills.combo, 0)
  b.progress.xp = 24799
  b.skills.charged = true
  resolveSkill(b, s, 'pierce', undefined, 12000)
  assert.equal(b.skills.combo, 0)
})

test('the wave link takes exactly two seconds off Q at five actual hits, not four', () => {
  const a = blank(), s = state(5)
  s.ruins.solved[0] = true
  for (const [faces, xp, form, expected] of [
    [4, 29200, 2, 106000],
    [5, 29199, 2, 106000],
    [5, 29200, 1, 106000],
    [5, 29200, 2, 104000],
  ]) {
    const b = newBag('owner')
    b.progress.xp = xp
    b.skills.combo = 2
    b.skills.qReadyAt = 106000
    b.skills.uses.tide = 750
    b.skills.forms.tide = form
    for (let i = 0; i < faces; i++) a[idx(60, 24, 79 - i)] = 2
    const hit = excavation(a, s, eye, north, false, 100000, b, feet)!
    assert.equal(hit.hits?.length, form === 2 ? faces : 3)
    resolveSkill(b, s, 'normal', hit.effect, 100000)
    assert.equal(b.skills.qReadyAt, expected)
  }
})

test('a wave stopped by a protected floor leaves all the surrounding rock untouched', () => {
  const a = wall(), s = state(200000), b = newBag('A')
  s.ruins.solved[0] = true
  b.progress.forge = 3
  b.equipped[0] = 'seal'
  const origin: Vec = [60.5, 24.5, 80.25]
  const standing: Vec = [60.5, 22.9, 80.25]
  const dir: Vec = [0, -0.98, -Math.sqrt(1 - 0.98 ** 2)]
  const first = excavation(a, s, origin, dir, false, 0, b, standing)!
  b.skills.combo = 2
  const blocked = excavation(a, s, origin, dir, false, 0, b, standing)!
  assert.equal(blocked.hits?.length, 1)
  assert.deepEqual(blocked.indices, first.indices)
  b.equipped[0] = null
  const clear = excavation(a, s, origin, dir, false, 0, b, standing)!
  assert.equal(clear.hits?.length, 3)
  assert(clear.indices.length > blocked.indices.length)
})

test('three palms follow shallow pitch in both directions while Q still keeps a level floor', () => {
  const a = wall(), b = newBag('A')
  b.progress.xp = 36000
  b.progress.forge = 9
  b.skills.uses.palm = 220
  b.skills.forms.palm = 2
  for (const pitch of [0.1, -0.1]) {
    const dir: Vec = [0, pitch, -Math.sqrt(1 - pitch ** 2)]
    const palm = skillCut(a, eye, dir, feet, b, 'palm')!
    const last = palm.effect.hits![2]
    assert.deepEqual(palm.effect.dir, dir)
    assert(Math.abs(last[1] - palm.p[1] - 36 * pitch) < 1e-9)
    const highOrLow = idx(60, pitch > 0 ? 42 : 6, 44)
    assert(palm.indices.includes(highOrLow))
    const q = skillCut(a, eye, dir, feet, b, 'pierce')!
    assert.equal(q.shape.forward[1], 0)
  }
})
