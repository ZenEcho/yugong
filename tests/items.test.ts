import test from 'node:test'
import assert from 'node:assert/strict'
import {
  newBag,
  active,
  available,
  items,
  itemIds,
  isItem,
  restoreBag,
  restoreLoot,
  pickupTargets,
  exclusive,
  lifetime,
  type Item,
  type Drop,
  type Loot,
} from '../shared/items.ts'
import { initialRuins } from '../shared/ruins.ts'
import { MAX_POWER, palmPower } from '../shared/skills.ts'
import { W, H, D, idx, xyz } from '../shared/terrain.ts'
import { excavation } from '../shared/excavate.ts'
import { swingDelay, reach } from '../shared/tools.ts'
import { roll, activate, afterStroke, assign, collect, resettle, expire, spawn } from '../server/loot.ts'
import { dig } from '../server/dig.ts'
import { Walker } from '../src/walker.ts'
import { satchel, quickBar } from '../src/satchel.ts'
import type { State, Player, Vec } from '../shared/net.ts'
import type { Relics } from '../src/ruins.ts'

const blank = () => new Uint8Array(W * D * H)
const state = (): State => ({
  total: 1000,
  dug: 0,
  elapsed: 0,
  version: 0,
  ruins: initialRuins(),
})
const player: Player = { id: '1', name: '愚公', slot: 0, p: [12.5, 0, 12.5], yaw: 0, pitch: 0, swing: 0 }
const loot = (): Loot => ({ drops: [] })
const now = 1_000_000
const drop = (item: Item, p: Vec, id = '1'): Drop => ({
  item,
  p,
  id,
  owner: 'A',
  from: p,
  landed: now,
  count: 1,
})
const none = () => 0.999
const rng =
  (...values: number[]) =>
  () =>
    values.shift() ?? 0

test('first reward, material drop chances, pity, rarity, weighted pools and unique relics', () => {
  const b = newBag('A')
  for (let i = 0; i < 4; i++) assert.equal(roll(b, 1, none), undefined)
  assert.deepEqual(roll(b, 1, none), { item: 'shuttle', count: 1 })
  for (let i = 0; i < 44; i++) assert.equal(roll(b, 2, none), undefined)
  assert(roll(b, 2, none))
  for (const material of [1, 2, 3]) {
    const rate = 0.03
    assert.equal(roll(b, material, rng(rate)), undefined)
    assert(roll(b, material, rng(rate - 0.001)))
    for (const q of [0.44, 0.45, 0.64, 0.65, 0.92, 0.93, 0.96, 0.97]) {
      const result = roll(b, material, rng(0, q, 0.999))!
      const expected = q >= 0.97 ? 2 : q >= 0.65 ? 1 : 0
      assert.equal(items[result.item].grade, expected)
      if (expected < 2) assert.equal(items[result.item].kind, ['', 'travel', 'cut', 'tool'][material])
    }
  }
  for (const id of ['jade', 'seal'] as const) b.counts[id] = 1
  assert.equal(roll(b, 1, rng(0, 0.99))!.item, 'letter')
  const gained = collect(b, [drop('jade', [0, 0, 0])])
  assert.equal(b.counts.jade, 1)
  assert.equal(b.choices, 2)
  assert.deepEqual(gained, {})
})

test('four carving items calculate exact cuts, respect fine dig and spend only after a valid stroke', () => {
  const a = blank(),
    s = state(),
    b = newBag('A')
  const o: Vec = [40.5, 11.6, 43],
    dir: Vec = [0, 0, -1]
  for (let x = 32; x <= 48; x++)
    for (let z = 12; z <= 40; z++) for (let y = 1; y <= 40; y++) a[idx(x, y, z)] = 2
  for (const [id, size] of [
    ['shuttle', 60],
    ['rake', 66],
    ['stairs', 96],
    ['shaft', 144],
  ] as const) {
    const copy = a.slice()
    b.counts[id] = 1
    activate(b, id, s, player, a, now)
    assert.equal(b.armed, id)
    assert.equal(excavation(a, s, o, [0, 0, 1], false, now, b), null)
    assert.equal(excavation(copy, s, o, dir, true, now, b)!.indices.length, 1)
    afterStroke(b, true)
    assert.equal(b.counts[id], 1)
    const preview = excavation(copy, s, o, dir, false, now, b)!
    assert.equal(preview.indices.length, size)
    assert(preview.indices.every((i) => copy[i]))
    assert.equal(new Set(preview.indices).size, size)
    if (id === 'stairs') assert(preview.indices.includes(idx(40, 17, 25)))
    assert.deepEqual(dig(copy, s, o, dir, false, now, b)!.indices, preview.indices)
    assert(preview.indices.every((i) => !copy[i]))
    afterStroke(b, false)
    assert.equal(b.armed, null)
    assert(!b.counts[id])
  }
  // Interior layer and shaft have their full dimensions when approached from above.
  for (const [id, n] of [
    ['rake', 121],
    ['shaft', 216],
  ] as const) {
    const copy = a.slice()
    for (let h = 12; h <= 40; h++) copy[idx(40, h, 30)] = 0
    b.armed = id
    const shape = excavation(copy, s, [40.5, 13, 30.5], [0, -1, 0], false, now, b)!
    assert.equal(shape.indices.length, id === 'shaft' ? n - 23 : n)
  }
})

test('shuttle follows yaw and pitch, stairs follow yaw while keeping their climb', () => {
  const a = blank(),
    s = state(),
    b = newBag('A')
  for (let y = 0; y < 42; y++)
    for (let z = 18; z < 61; z++) a.fill(2, idx(20, y, z), idx(61, y, z))
  const eye: Vec = [40.5, 20.5, 40.5]
  a[idx(40, 20, 40)] = 0
  const aim = (dir: Vec) => {
    const unit = dir.map((d) => d / Math.hypot(...dir)) as Vec
    const cut = excavation(a, s, eye, unit, false, now, b)!
    assert(cut.indices.includes(cut.target))
    assert.equal(new Set(cut.indices).size, cut.indices.length)
    return cut.indices.map(xyz)
  }
  b.armed = 'shuttle'
  for (const sign of [-1, 1]) {
    const diagonal = aim([sign, 0, -1])
    assert(diagonal.some(([x, , z]) => sign * (x - 40) >= 6 && z <= 34))
    assert(diagonal.every(([x, , z]) => Math.abs(sign * (x - 40) + z - 40) <= 2))
    const pitched = aim([0, sign, -1])
    assert(pitched.some(([, y, z]) => sign * (y - 20) >= 6 && z <= 34))
    const vertical = aim([0, sign, 0])
    assert.equal(vertical.length, 60)
    assert(vertical.some(([, y]) => y === 20 + sign * 10))
  }
  b.armed = 'stairs'
  const stairs = aim([1, 0, -1])
  assert(stairs.some(([x, y, z]) => x >= 51 && y >= 27 && z <= 30))
  assert.deepEqual(aim([1, -0.5, -1]), stairs)
})

test('swing effects, support seal, precision and letter use only qualifying strokes', () => {
  const s = state(),
    b = newBag('A'),
    a = blank()
  b.counts = { oil: 2, bamboo: 1, giant: 1, sieve: 1, seal: 1, letter: 1 }
  for (const id of ['oil', 'bamboo', 'giant', 'sieve'] as const) activate(b, id, s, player, a, now)
  assert.equal(swingDelay(b, false, now), 600)
  activate(b, 'oil', s, player, a, now + 1000)
  assert.equal(swingDelay(b, false, now + 26_000), 800)
  assert.equal(reach(b, now + 29_999), 12)
  assert.equal(reach(b, now + 30_000), 6)
  const feet: Vec = [20.5, 2, 20.5],
    o: Vec = [20.5, 3.6, 20.5],
    down: Vec = [0, -1, 0]
  for (let x = 15; x < 26; x++) for (let z = 15; z < 26; z++) for (let y = 0; y < 2; y++) a[idx(x, y, z)] = 2
  a[idx(20, 0, 20)] = 3
  assert(assign(b, true, 0, 'seal', now))
  assert(assign(b, true, 1, 'letter', now))
  assert(!assign(b, true, 2, 'letter', now))
  assert(!assign(b, true, 0, 'oil', now))
  const region = excavation(a, s, o, down, false, now, b, feet)!
  assert(region.indices.length > 1)
  for (const i of region.indices) {
    const [x, y, z] = xyz(i)
    assert.equal(a[i], 2)
    assert(y !== 1 || Math.abs(x - 20) > 1 || Math.abs(z - 20) > 1)
  }
  assert.deepEqual(excavation(a, s, o, down, true, now, b, feet)!.indices, [idx(20, 1, 20)])
  afterStroke(b, true)
  assert.equal(b.charges.giant, 8)
  for (let i = 0; i < 9; i++) afterStroke(b, false)
  assert.equal(b.charges.giant, 0)
  assert.equal(b.charges.sieve, 3)
  assert.equal(swingDelay(b, false, now), 0)
  assert.equal(swingDelay(b, true, now), 600)
  afterStroke(b, false)
  assert.equal(b.streak, 0)
  assert.equal(swingDelay(b, false, now), 600)
})

test('timed effects, recall obstruction and incense', () => {
  const a = blank(),
    b = newBag('A'),
    s = state()
  const use = (id: Item) => activate(b, id, s, player, a, now)
  b.first = false
  for (const id of itemIds) b.counts[id] = 1
  for (const id of ['pearl', 'wind', 'ape', 'feather'] as const) {
    assert(!use(id).error)
    assert(active(b, id, now + items[id].duration - 1))
    assert(!active(b, id, now + items[id].duration))
  }
  use('recall')
  assert(!b.counts.recall && available(b, 'recall', now))
  a[idx(12, 1, 12)] = 1
  assert(use('recall').error)
  assert(b.anchor)
  a[idx(12, 1, 12)] = 0
  assert.deepEqual(use('recall').teleport, player.p)
  assert(!available(b, 'recall', now))
  assert(use('incense').error)
  s.ruins.solved[3] = true
  assert(use('incense').error)
  assert.equal(b.counts.incense, 1)
  b.skills.power = 5
  assert(!use('incense').error)
  assert.equal(b.skills.power, 13)
  assert(!b.counts.incense)
})

test('infinite power clears an existing cooldown, shows the timer and preserves the empty meter', () => {
  const a = blank(), b = newBag('A'), s = state()
  s.ruins.solved[3] = true
  b.skills.power = 0
  b.skills.qReadyAt = now + 4000
  collect(b, [drop('infinite', player.p), drop('incense', player.p)])
  assert(!activate(b, 'infinite', s, player, a, now).error)
  assert.equal(b.quick[0], null)
  assert.equal(b.skills.qReadyAt, 0)
  assert.equal(palmPower(b, now), MAX_POWER)
  const restored = restoreBag(JSON.parse(JSON.stringify(b)), now + 5000)
  assert.match(quickBar(restored, now + 5000), /无限神力.*<b>10<\/b>/)
  assert(activate(restored, 'incense', s, player, a, now + 14_999).error)
  assert.equal(restored.counts.incense, 1)
  assert.doesNotMatch(quickBar(restored, now + 15_000), /无限神力/)
  assert.equal(palmPower(restored, now + 15_000), 0)
  assert(!activate(restored, 'incense', s, player, a, now + 15_000).error)
  assert.equal(restored.skills.power, 8)
})

test('visibility, 15 second exclusivity, ground movement and expiration', () => {
  const a = blank(),
    b = newBag('A'),
    l = loot()
  const eye: Vec = [10.5, 1.6, 10.5]
  const get = (t: number) => pickupTargets(a, l.drops, b, eye, [0, 0, -1], t)
  const d = drop('oil', [10.5, 1.6, 8.5])
  const other = drop('wind', [10.5, 1.6, 6.5], '2')
  other.owner = 'B'
  l.drops = [d, other]
  assert.deepEqual(get(now - 1), [])
  assert.deepEqual(get(now), [d])
  assert.deepEqual(get(now + exclusive), [d])
  l.drops = [other]
  assert.deepEqual(get(now + exclusive), []) // Out of reach
  other.p[2] = 7.6
  assert.deepEqual(get(now + exclusive - 1), [])
  assert.deepEqual(get(now + exclusive), [other])
  a[idx(10, 1, 8)] = 2
  assert.deepEqual(get(now + exclusive), [])
  a[idx(10, 1, 8)] = 0
  l.drops = [d]
  assert.deepEqual(get(now + lifetime), [])
  assert(resettle(a, l))
  assert.equal(d.p[1], 0.46)
  a[idx(10, 0, 8)] = 1
  assert(resettle(a, l))
  assert.equal(d.landed, now)
  assert(!a[idx(...(d.p.map(Math.floor) as Vec))])
  assert(expire(l, now + lifetime))
  assert.equal(l.drops.length, 0)
  b.misses = 4
  assert(spawn(a, l, b, eye, idx(10, 2, 8), 1, now))
  assert.equal(l.drops[0].p[1], 1.46)
})

test('retired items leave no active effects, drops or bindings in old saves', () => {
  const old = {
    ...newBag('A'),
    counts: { mirror: 2, gauge: 5, shuttle: 1, jade: 1 },
    until: { mirror: now + 2000, gauge: now + 3000, pearl: now + 4000 },
    charges: { gauge: 1, giant: 2 },
    quick: ['mirror', 'shuttle', 'gauge'],
    equipped: ['jade', null],
    armed: 'shuttle',
  }
  const b = restoreBag(JSON.parse(JSON.stringify(old)), now)
  assert.deepEqual(b.counts, { shuttle: 1, jade: 1 })
  assert.deepEqual(b.quick, [null, 'shuttle', null])
  assert.deepEqual(b.equipped, ['jade', null])
  assert.deepEqual(b.until, { pearl: now + 4000 })
  assert.deepEqual(b.charges, { giant: 2 })
  assert.equal(b.armed, 'shuttle')
  assert.doesNotMatch(quickBar(b, now) + satchel(b, now).html, /透山镜|量天圭/)
  const retired = ['mirror', 'gauge', 'flag']
  const pearl = drop('pearl', player.p)
  const drops = [...retired.map((id) => drop(id as Item, player.p, id)), pearl]
  const oldLoot = { drops, flags: [{ owner: 'A', p: player.p, until: now + 10000, name: player.name }] }
  assert.deepEqual(restoreLoot(oldLoot), { drops: [pearl] })
  for (const id of retired) {
    assert(!isItem(id))
    assert(activate(b, id as Item, state(), player, blank(), now).error)
  }
})

test('the selected item has visible usage details and the matching action', () => {
  const b = newBag('A')
  for (const id of itemIds) b.counts[id] = 1
  for (const id of itemIds) {
    const { html } = satchel(b, now, id)
    assert(html.includes('<span id="item-effect">' + items[id].effect + '</span>'))
    assert(html.includes('aria-describedby="item-effect"'))
    if (items[id].kind === 'cut') assert.match(items[id].effect, /左键/)
  }
  b.until.recall = now + 1000
  assert.match(satchel(b, now, 'recall').html, /id="item-effect">再次使用，立即回到标记的位置/)
})

test('wind, climb, feather and midair jump alter motion without bypassing collision', () => {
  const b = newBag('A'),
    a = blank()
  const w = new Walker(a, {
    ladderAt: () => undefined,
    blocked: () => false,
    floor: () => 0,
  } as unknown as Relics)
  const frame = (...keys: string[]) => {
    w.keys = new Set(keys)
    w.step(0.01, b, now)
  }
  w.p = [10.5, 0, 10.5]
  b.until.wind = b.until.ape = b.until.feather = now + 10
  frame('KeyW', 'ShiftLeft')
  assert(Math.abs(10.5 - w.z - 0.1312) < 0.0001)
  a[idx(10, 1, 9)] = 1
  frame('KeyW', 'KeyE')
  assert.equal(w.vy, 7.1)
  a[idx(10, 1, 9)] = 0
  w.p = [10, 32, 10]
  w.vy = -30
  frame('Space')
  assert.equal(w.vy, -2.6)
  w.p = [10, 0.1, 10]
  w.vy = -30
  frame()
  assert.equal(w.y, 0)
  assert.equal(w.x, 10)
  b.equipped[0] = 'jade'
  frame('Space')
  frame()
  w.vy = -1
  frame('Space')
  assert.equal(w.vy, 7.6)
  frame()
  w.vy = -1
  frame('Space')
  assert(w.vy < 0)
})

test('24 distinct icons, 15 stacks, two equipped slots and three independent bindings', () => {
  const b = newBag('A')
  assert.equal(itemIds.length, 24)
  assert.equal(itemIds.filter((id) => items[id].kind === 'relic').length, 9)
  assert.equal(new Set(itemIds.map((id) => items[id].icon)).size, 24)
  for (const id of itemIds) b.counts[id] = 1
  assert(assign(b, false, 0, 'oil', now))
  assert(assign(b, false, 1, 'shuttle', now))
  assert(assign(b, false, 0, 'shuttle', now))
  assert.deepEqual(b.quick, ['shuttle', 'oil', null])
  assert(!assign(b, false, 2, 'jade', now))
  assert(!assign(b, true, 1, '__proto__' as Item, now))
  const { html } = satchel(b, now, 'shuttle')
  assert.equal(html.match(/data-do="selectItem"/g)?.length, 24)
  b.armed = 'shuttle'
  assert.match(quickBar(b, now), /primed/)
})

test('spent items free just their key, while the effect timer and the other keys stay visible', () => {
  const b = newBag('A'),
    a = blank(),
    s = state()
  b.counts = { rake: 2, pearl: 1, feather: 1 }
  b.quick = ['rake', 'pearl', 'feather']
  const use = (id: Item) => assert(!activate(b, id, s, player, a, now).error)
  use('rake')
  use('pearl')
  use('feather')
  assert.deepEqual(b.quick, ['rake', null, null])
  const [effects, belt] = quickBar(b, now + 8000).split('<div class="belt">')
  assert.match(effects, /白鹤羽.*<b>37<\/b>/)
  assert.match(belt, /平山耙.*<b>2<\/b>/)
  assert.doesNotMatch(belt, /夜明珠|白鹤羽|<b>0<\/b>/)
  afterStroke(b, false, now)
  assert.equal(b.quick[0], 'rake')
  collect(b, [drop('shuttle', player.p)])
  assert.deepEqual(b.quick, ['rake', 'shuttle', null])
  use('rake')
  afterStroke(b, false, now)
  assert.deepEqual(b.quick, [null, 'shuttle', null])
  b.quick = ['rake', 'shuttle', 'feather']
  assert.doesNotMatch(quickBar(b, now).split('<div class="belt">')[1], /平山耙|白鹤羽/)
  assert.doesNotMatch(satchel(b, now).html.split('rack hot')[1], /平山耙|白鹤羽/)
})

test('the last recall remains usable until the return or timeout', () => {
  const b = newBag('A'),
    a = blank(),
    s = state()
  b.quick[1] = 'recall'
  b.counts.recall = 1
  const use = () => activate(b, 'recall', s, player, a, now)
  assert(!use().error)
  assert.equal(b.quick[1], 'recall')
  assert.match(quickBar(b, now), /<b>返<\/b>/)
  assert.doesNotMatch(quickBar(b, now + items.recall.duration), /缩地符/)
  assert.deepEqual(use().teleport, player.p)
  assert.equal(b.quick[1], null)
})
