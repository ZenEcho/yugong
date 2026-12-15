import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { WebSocket } from 'ws'
import { Room } from '../server/game.ts'
import { Store } from '../server/store.ts'
import { collect } from '../server/loot.ts'
import { radius } from '../shared/footing.ts'
import { type Drop, lifetime, newBag, restoreBag } from '../shared/items.ts'
import type { State, Vec } from '../shared/net.ts'
import { initialRuins, sites } from '../shared/ruins.ts'
import { W, H, D, idx } from '../shared/terrain.ts'
import {
  atCamp, camp, salvage, gateSteps, stations, stationBlocked, stationFront, stationInReach, type StationId,
} from '../shared/world.ts'
import {
  earn, families, masteryCost, newProgress, relicRewards, RELIC_GOAL, REWARD_INTERVAL,
  toolCost, TOOLS, unlocked, upgrades,
} from '../shared/tools.ts'
import { Survey } from '../src/survey.ts'

test('a tool remains available by either independent path, practice rewards each family just once', () => {
  const p = newProgress()
  assert.deepEqual(TOOLS.map((_, i) => toolCost(i)), [
    0, 20, 75, 180, 375, 600, 1000, 1700, 2400, 3100, 3800, 4500,
    5250, 6100, 6950, 7800, 8650, 9500, 10750, 11850, 12950, 14050, 15150, 16250,
  ])
  assert.deepEqual([0, 6, 12, 18].map(masteryCost), [450, 450, 1600, 3900])
  for (let id = 1; id < TOOLS.length; id++) {
    const worker = newProgress()
    worker.xp = toolCost(id) - 1
    assert(!unlocked(worker, id))
    assert(unlocked(worker, id - 1))
    worker.xp++
    assert(unlocked(worker, id))
  }
  for (const id of [-1, 1, 2.5, 24, NaN]) assert(!unlocked(p, id))
  for (let i = 0; i < 150; i++) earn(p, 5000, false)
  assert.equal(p.tool, 0)
  assert(unlocked(p, 1) && unlocked(p, 2))
  assert(!('slots' in p))
  assert.deepEqual(p.mastery, [0, 0, 0, 0, 0, 0])
  assert.equal(p.dug, 750000)
  assert.equal(p.xp, 150)
  for (let i = 0; i < 6; i++) {
    const worker = newProgress()
    worker.xp = toolCost(i)
    worker.tool = i
    for (let n = 1; n <= RELIC_GOAL + 1; n++)
      assert.equal(earn(worker, 31, true), n === RELIC_GOAL ? relicRewards[i] : undefined)
    for (const id of [i + 6, i + 12, i + 18]) {
      while (worker.mastery[i] < masteryCost(id) - 1) earn(worker, 2, true)
      assert(!unlocked(worker, id))
      earn(worker, 2, true)
      assert(unlocked(worker, id))
      assert(worker.xp < toolCost(id))
      assert(!unlocked(worker, 18 + (i + 1) % 6))
    }
    worker.xp = 0
    for (const id of [i, i + 6, i + 12, i + 18]) assert(unlocked(worker, id))
  }
})

test('old favourites are discarded without replacing the held tool, progress or item bindings', () => {
  const bag = newBag('worker')
  Object.assign(bag.progress, { xp: 34380, forge: 9, tool: 0, dug: 102630 })
  bag.quick[1] = 'oil'
  bag.counts.oil = 2
  for (const tool of [0, 18, 22]) {
    bag.progress.tool = tool
    const legacy = structuredClone(bag)
    Object.assign(legacy.progress, { slots: [18, null, null] })
    assert.deepEqual(restoreBag(legacy, 0), bag)
  }
})

test('camp contains the five spawns, map and salvage, but stops before the mountain', () => {
  for (let slot = 0; slot < 5; slot++) assert(atCamp([camp[0] + slot * 1.2, 0, camp[2]]))
  for (let i = 0; i < sites.length; i++) assert(atCamp(salvage(i)))
  assert(atCamp([camp[0] - 9, 0, camp[2] - 10.4]))
  assert(!atCamp([gateSteps.x, 0, gateSteps.start]))
  assert(!atCamp([camp[0] + 25, 0, camp[2]]))
  assert(!atCamp([camp[0], 20, camp[2]]))
})

test('each station has its own interaction area in front of it in camp', () => {
  for (const { id, p } of stations) {
    const [x, y, z] = stationFront(id)
    assert(atCamp([x, y, z]))
    assert(stationBlocked(...p, radius))
    assert(!stationBlocked(x, y, z, radius))
    assert.equal(stationInReach([x, y, z]), id)
    assert.equal(stationInReach([2 * p[0] - x, y, 2 * p[2] - z]), undefined)
    assert.equal(stationInReach([x, y + 10, z]), undefined)
  }
})

function session(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'yugong-practice-'))
  const a = new Uint8Array(W * H * D)
  for (let y = 0; y < 8; y++) for (let z = 11; z < 20; z++) a.fill(2, idx(12, y, z), idx(24, y, z))
  const store = new Store(directory, a)
  t.after(() => {
    store.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const code = 'TOOLS2'
  const s: State = { total: 12 * 9 * 8, dug: 0, elapsed: 0, version: 0, ruins: initialRuins() }
  assert(store.create(code, s))
  const room = new Room(code, store, { terrain: a, state: s, dirty: [] })
  const member = (key: string, start: Vec = [16.5, 0, 21.5]) => {
    const opened: StationId[] = []
    const ws = {
      readyState: WebSocket.OPEN,
      send(packet: string | Uint8Array) {
        if (typeof packet !== 'string') return
        const event = JSON.parse(packet)
        if (event.t === 'station') opened.push(event.id)
      },
    } as WebSocket
    const move = (p: Vec) => room.input(ws, { t: 'move', p, yaw: 0, pitch: 0 })
    const use = (id: StationId) => room.input(ws, { t: 'use', id })
    room.join(ws, 'worker', key.repeat(32))
    move(start)
    return { ws, opened, move, use, ...room.members.get(ws)! }
  }
  return { room, store, code, a, member }
}

test('station access requires interaction on this connection and expires on exit, movement, recall or reconnect', (t) => {
  const { room, member } = session(t)
  const { ws, bag, player, opened, move, use } = member('a')
  const twin = member('a')
  assert.equal(twin.bag, bag)
  bag.progress.xp = 34380
  const before = structuredClone(bag.progress)
  const attempt = (socket: WebSocket) => {
    room.input(socket, { t: 'equipTool', tool: 1 })
    for (const kind of upgrades) room.input(socket, { t: 'upgrade', kind })
    assert.deepEqual(bag.progress, before)
  }
  move(camp)
  attempt(ws)
  use('rack')
  use('forge')
  move(stationFront('rack'))
  use('forge')
  assert.deepEqual(opened, [])
  attempt(ws)
  use('rack')
  assert.deepEqual(opened, ['rack'])
  assert.deepEqual(twin.opened, [])
  twin.move(stationFront('rack'))
  attempt(twin.ws)
  room.input(ws, { t: 'leaveStation' })
  attempt(ws)
  use('rack')
  move(camp)
  move(stationFront('rack'))
  attempt(ws)

  move(camp)
  bag.counts.recall = 1
  room.input(ws, { t: 'activate', item: 'recall' })
  move(stationFront('forge'))
  attempt(ws)
  use('forge')
  room.input(ws, { t: 'activate', item: 'recall' })
  assert.deepEqual(player.p, camp)
  move(stationFront('forge'))
  attempt(ws)
  use('forge')
  room.leave(ws)
  const rejoined = member('a', stationFront('forge'))
  assert.equal(rejoined.bag, bag)
  attempt(rejoined.ws)
})

test('only the forge upgrades and only the rack equips any unlocked stage, including the first', (t) => {
  const { room, store, code, member } = session(t)
  const { ws, bag, player, move, use } = member('a')
  const p = bag.progress
  const equip = (tool: number) => room.input(ws, { t: 'equipTool', tool })
  move(stationFront('rack'))
  use('rack')
  move(stationFront('rack')) // A routine pose update while interacting keeps the rack open.
  for (const id of [-1, 1, 2.5, 24, NaN]) equip(id)
  assert.equal(p.tool, 0)
  Object.assign(p, { xp: 34380, forge: 8 })
  for (const kind of upgrades) room.input(ws, { t: 'upgrade', kind })
  equip(18)
  move([160.5, 0, 313.5])
  equip(0)
  for (const kind of upgrades) room.input(ws, { t: 'upgrade', kind })
  assert.equal(p.tool, 18)
  assert.equal(p.forge, 8)
  assert.equal(p.speed, 0)
  assert.equal(p.stamina, 0)
  assert.equal(player.tool, 18)
  assert.deepEqual(store.bag(code, bag.owner)!.progress, p)
  move(stationFront('forge'))
  use('forge')
  equip(0)
  assert.equal(p.tool, 18)
  for (const kind of upgrades) room.input(ws, { t: 'upgrade', kind })
  assert.equal(p.forge, 9)
  assert.equal(p.speed, 1)
  assert.equal(p.stamina, 1)
  move(stationFront('rack'))
  use('rack')
  for (let i = 0; i < families.length; i++) {
    for (const id of [i + 18, i, i + 12, i + 6, i]) {
      equip(id)
      assert.equal(p.tool, id)
      assert.equal(player.tool, id)
      assert.equal(player.forge, 9)
      assert.equal(p.xp, 34380)
      assert.deepEqual(store.bag(code, bag.owner)!.progress, p)
    }
  }
})

test('stale and repeated cuts cannot claim progress, cooldown or a second choice across tabs', (t) => {
  const { room, store, code, member } = session(t)
  const { ws, bag } = member('a'), twin = member('a'), other = member('b')
  assert.equal(bag, twin.bag)
  bag.progress.xp = REWARD_INTERVAL - 1
  const stroke = { t: 'dig' as const, origin: [16.5, 1.6, 21.5] as Vec, dir: [0, 0, -1] as Vec, fine: true }
  room.input(ws, { ...stroke, target: idx(16, 1, 18) })
  assert.equal(bag.progress.nextDig, 0)
  room.input(ws, { ...stroke, target: idx(16, 1, 19) })
  room.input(twin.ws, { ...stroke, target: idx(16, 1, 18) })
  assert.equal(room.state.dug, 1)
  assert.equal(bag.progress.xp, REWARD_INTERVAL)
  assert.equal(bag.choices, 1)
  assert.equal(other.bag.choices, 0)
  room.input(twin.ws, { t: 'chooseItem', item: 'magnet' })
  room.input(ws, { t: 'chooseItem', item: 'oil' })
  assert.equal(bag.choices, 1)
  room.input(ws, { t: 'chooseItem', item: 'incense' })
  room.input(twin.ws, { t: 'chooseItem', item: 'incense' })
  assert.equal(bag.counts.incense, 1)
  assert.equal(bag.choices, 0)
  const saved = store.bag(code, bag.owner)!
  assert.equal(saved.progress.nextDig, bag.progress.nextDig)
  assert.equal(saved.counts.incense, 1)
  assert.equal(saved.progress.dug, 1)
  assert.equal(saved.progress.roundDug, 1)
  bag.progress.mastery[0] = RELIC_GOAL - 1
  bag.progress.nextDig = 0
  room.input(twin.ws, { ...stroke, fine: false })
  assert.equal(store.bag(code, bag.owner)!.counts.magnet, 1)
  assert.equal(other.bag.counts.magnet, undefined)
  collect(bag, [{ item: 'magnet', count: 1 }])
  assert.equal(bag.choices, 2)
  assert.equal(bag.counts.magnet, 1)
})

test('the jade ring picks up landed personal loot within six metres and in line of sight', (t) => {
  const { room, store, code, member } = session(t)
  const { bag } = member('f')
  bag.counts.magnet = 1
  bag.equipped[0] = 'magnet'
  const now = Date.now()
  const drop = (id: string, p: Vec, landed = now, owner = bag.owner): Drop =>
    ({ id, p, from: p, landed, owner, item: 'incense', count: 1 })
  const near: Vec = [20.5, 1.6, 21.5]
  room.loot.drops = [
    drop('ours', near), drop('theirs', near, now - 30000, 'someone'),
    drop('far', [22.6, 1.6, 21.5]), drop('buried', [16.5, 1.6, 18.5]),
    drop('air', near, now + 100), drop('expired', near, now - lifetime),
  ]
  room.tick(now)
  assert.equal(store.bag(code, bag.owner)!.counts.incense, 1)
  assert.deepEqual(room.loot.drops.map((d) => d.id), ['theirs', 'far', 'buried', 'air'])
  room.tick(now + 120)
  assert.equal(bag.counts.incense, 2)
})

test('the repeat relic grants exactly one reward while its ability and advanced forms stay separate', (t) => {
  const { room, member } = session(t)
  const { ws, bag, player } = member('a'), mate = member('b')
  bag.progress.xp = 36000
  bag.skills.uses.echo = 3000
  const form = { t: 'skillForm' as const, skill: 'echo' as const, form: 2 }
  room.input(ws, form)
  assert.equal(bag.skills.forms.echo, 0)
  room.state.projects = {
    round: 2, learned: [true, true, true, true], totals: [], dug: [], targets: [], done: [],
  }
  room.input(ws, form)
  room.input(mate.ws, form)
  assert.equal(bag.skills.forms.echo, 2)
  assert.equal(mate.bag.skills.forms.echo, 0)
  player.p = [...sites[1].p]
  for (let i = 0; i < 2; i++) room.input(ws, { t: 'use', id: 'relic1' })
  assert.equal(room.state.ruins.solved[1], true)
  assert.equal(bag.counts.stairs, 3)
  assert.deepEqual(mate.bag.counts, {})
})

test('last-rock index tracks direct removal and vertical falls across chunk boundaries', () => {
  const a = new Uint8Array(W * H * D)
  const high = idx(31, 42, 32), low = idx(31, 0, 32), far = idx(W - 1, H - 1, D - 1)
  a[high] = a[far] = 1
  const survey = new Survey(a)
  assert.deepEqual(survey.nearest([32, 45, 32]), [31.5, 42.5, 32.5])
  a[high] = 0
  a[low] = 1
  survey.update(Uint32Array.of(high, low), 1)
  assert.equal(survey.density(high), 0)
  assert.deepEqual(survey.nearest([32, 45, 32]), [31.5, 0.5, 32.5])
  a[low] = 0
  survey.update(Uint32Array.of(low), 0)
  assert.deepEqual(survey.nearest([0, 0, 0]), [W - 0.5, H - 0.5, D - 0.5])
  a[far] = 0
  survey.update(Uint32Array.of(far), 0)
  assert.equal(survey.nearest([0, 0, 0]), undefined)
})
