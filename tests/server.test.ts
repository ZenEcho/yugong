import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { register } from './helpers/accounts.ts'
import { createGame } from '../server/app.ts'
import { newBag } from '../shared/items.ts'
import { Q_DELAY, WIDE_HOLD, type Cast } from '../shared/skills.ts'
import { earn, upgrades, nextCost, costs, cooldown } from '../shared/tools.ts'
import { Store } from '../server/store.ts'
import { Room } from '../server/game.ts'
import { dig } from '../server/dig.ts'
import { W, H, D, idx } from '../shared/terrain.ts'
import { initialRuins, sites } from '../shared/ruins.ts'
import { stationFront } from '../shared/world.ts'
import {
  encodeTerrain,
  decodeTerrain,
  receive,
  type GameEvent,
  type GameInput,
  type State,
} from '../shared/net.ts'

function initial(total: number): State {
  return {
    total,
    dug: 0,
    elapsed: 0,
    version: 0,
    ruins: initialRuins(),
  }
}

async function run(directory: string) {
  const game = createGame(directory)
  game.server.listen(0, '127.0.0.1')
  await once(game.server, 'listening')
  const address = game.server.address()
  assert(address && typeof address !== 'string')
  return { ...game, port: address.port }
}

async function registerPlayers(port: number, count = 5) {
  const cookies: string[] = []
  for (let i = 0; i < count; i++) {
    const player = await register('127.0.0.1:' + port, '开山人' + i)
    cookies.push(player.cookie)
  }
  return cookies
}

// Keep independent client arrays. Each peer applies only what actually crosses
// the network, and no test reads another client's world to fix up its own.
function peer(port: number, cookie: string, code = '') {
  const host = '127.0.0.1:' + port
  const ws = new WebSocket('ws://' + host + '/ws', { origin: 'http://' + host, headers: { cookie } })
  ws.binaryType = 'arraybuffer'
  let terrain: Uint8Array | undefined
  const queue: GameEvent[] = []
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', code }))
  ws.onmessage = ({ data }) => {
    assert(typeof data === 'string' || data instanceof ArrayBuffer)
    const event: GameEvent = typeof data === 'string' ? JSON.parse(data) : receive(data, terrain)
    if (event.t === 'welcome') terrain = event.terrain
    queue.push(event)
  }
  return {
    ws,
    send(m: GameInput) {
      ws.send(JSON.stringify(m))
    },
    async next<T extends GameEvent['t']>(
      t: T,
      ok: (e: Extract<GameEvent, { t: T }>) => boolean = () => true,
    ) {
      const start = Date.now()
      for (;;) {
        const i = queue.findIndex((e) => e.t === t && ok(e as Extract<GameEvent, { t: T }>))
        if (i >= 0) return queue.splice(i, 1)[0] as Extract<GameEvent, { t: T }>
        if (Date.now() - start > 4_000) throw new Error('Missing event ' + t)
        await delay(5)
      }
    },
  }
}

test('real WebSocket room: five clients, concurrent digs, perks, rejection and restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-net-'))
  let game = await run(dir)
  try {
    const health = await fetch('http://127.0.0.1:' + game.port + '/api/health')
    assert.equal(health.status, 200)
    assert.equal((await health.json()).progress, 1)
    const cookies = await registerPlayers(game.port, 6)
    const clients = [peer(game.port, cookies[0])]
    const first = await clients[0].next('welcome')
    const { code } = first
    assert.equal(code.length, 6)
    const worlds = [first.terrain]
    for (let i = 1; i < 5; i++) {
      const p = peer(game.port, cookies[i], code.toLowerCase())
      const w = await p.next('welcome')
      assert.equal(w.players.length, i + 1)
      assert(w.players.every((p, j) => p.slot === j))
      worlds.push(w.terrain)
      clients.push(p)
    }
    const sixth = peer(game.port, cookies[5], code)
    assert.match((await sixth.next('error')).message, /已满/)
    const noRoom = peer(game.port, cookies[5], '000000')
    assert.match((await noRoom.next('error')).message, /不存在/)
    // Each peer's first pong must match its own ping, even after another peer has pinged.
    clients[0].send({ t: 'ping', sent: -1 })
    clients[0].send({ t: 'ping', sent: NaN })
    clients[0].send({ t: 'ping', sent: 42.75 })
    assert.equal((await clients[0].next('pong')).sent, 42.75)
    clients[1].send({ t: 'ping', sent: 0 })
    assert.equal((await clients[1].next('pong')).sent, 0)
    assert.equal(game.lobby.rooms.get(code)?.state.version, first.state.version)
    const position: GameInput = { t: 'move', p: [160.5, 0, 313.5], yaw: 0, pitch: 0 }
    const stroke: GameInput = { t: 'dig', origin: [160.5, 1.6, 313.5], dir: [0, 0, -1], fine: true }
    clients[0].send({ t: 'upgrade', kind: 'forge' })
    clients[0].send({ t: 'use', id: 'relic3' }) // Far outside interaction reach.
    clients[0].send(stroke) // Mismatched player position, must be ignored.
    for (const p of clients) {
      p.send(position)
      p.send(stroke)
      p.send(stroke) // Retries within a cooldown cannot dig twice.
    }
    for (let i = 0; i < clients.length; i++) {
      const last = await clients[i].next('patch', (e) => e.state.dug === 5)
      assert.equal(last.state.version, 5)
      assert(!('tool' in last.state || 'speed' in last.state || 'stamina' in last.state))
      assert(!last.state.ruins.solved[3])
      for (let z = 307; z <= 311; z++) assert.equal(worlds[i][idx(160, 1, z)], 0)
      const all = await clients[i].next(
        'players',
        (e) => e.players.length === 5 && e.players.every((p) => p.swing === 1),
      )
      assert.equal(all.players.length, 5)
      assert.equal(Buffer.compare(worlds[0], worlds[i]), 0)
    }
    clients[0].send({ t: 'move', p: sites[3].p, pitch: 0, yaw: 0 })
    clients[0].send({ t: 'use', id: 'relic3' })
    const shared = await clients[4].next('state', (e) => e.state.ruins.solved[3])
    assert.equal(shared.state.version, 6)
    assert.equal(first.bag.skills.power, 30)
    clients[0].ws.close()
    await clients[1].next(
      'players',
      (e) => e.players.length === 4 && e.players.every((p) => p.id !== first.id),
    )
    const returning = peer(game.port, cookies[0], code)
    const resumed = await returning.next('welcome')
    assert.equal(resumed.players.length, 5)
    assert.equal(resumed.state.dug, 5)
    assert.equal(Buffer.compare(resumed.terrain, worlds[0]), 0)
    await game.close()
    game = await run(dir)
    const after = await peer(game.port, cookies[0], code).next('welcome')
    assert.equal(Buffer.compare(after.terrain, worlds[0]), 0)
    assert.equal(after.state.version, shared.state.version)
    assert(after.state.ruins.solved[3])
    assert.equal(after.state.dug, 5)
  } finally {
    await game.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('journal recovery rechecks broken supports, conserves material and persists victory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-journal-'))
  const a = new Uint8Array(W * D * H)
  const root = idx(40, 0, 40)
  a[root] = 1
  a[idx(40, 1, 40)] = 3
  let store = new Store(dir, a)
  const code = 'ZYXWV2'
  try {
    const state = initial(2)
    store.create(code, state)
    const source = new Room(code, store, { state, terrain: a, dirty: [] })
    a[root] = 0
    source.state.dug++
    source.commit([root], [40, 0, 40], 'tester', 0)
    store.close() // A process exited before the deferred collapse and checkpoint.
    store = new Store(dir, a)
    const r = new Room(code, store, store.load(code)!)
    assert.equal(r.state.dug, 1)
    assert.equal(r.terrain[root], 3)
    assert.equal(r.terrain[idx(40, 1, 40)], 0)
    assert.equal(r.state.version, 2)
    const hit = dig(r.terrain, r.state, [40.5, 1.6, 40.5], [0, -1, 0], true, Date.now())
    assert(hit)
    r.state.dug += hit.indices.length
    r.commit(hit.indices, hit.p, 'tester', 0)
    r.persist()
    const final = store.load(code)!
    assert.equal(final.state.dug, final.state.total)
    assert(!final.terrain.some(Boolean))
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('terrain codec preserves long runs, mixed materials and dense alternating values', () => {
  const src = new Uint8Array(1 << 22)
  for (let i = 0; i < 8192; i++) src[i] = i % 5
  src.fill(4, 500000)
  const packed = encodeTerrain(src)
  assert.equal(Buffer.compare(src, decodeTerrain(packed)), 0)
  assert.throws(() => decodeTerrain(packed.subarray(0, packed.length - 1)))
})

test('two real peers race the last shovel: one reward, frozen time, persistent clear', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-finish-'))
  const game = await run(dir)
  const code = 'END222'
  const terrain = new Uint8Array(W * H * D)
  const last = idx(160, 0, 313)
  terrain[last] = 3
  const s = initial(game.lobby.total)
  s.dug = s.total - 1
  s.elapsed = 5_412
  s.ruins.displaced.fill(true)
  s.ruins.solved.fill(true)
  s.ruins.solved[0] = false
  try {
    assert(game.lobby.store.create(code, s))
    game.lobby.store.checkpoint(code, s, terrain)
    const cookies = await registerPlayers(game.port, 2)
    const peers = cookies.map((cookie) => peer(game.port, cookie, code))
    const start = await Promise.all(peers.map((p) => p.next('welcome')))
    for (const w of start) {
      assert.equal(w.terrain[last], 3)
      assert.equal(w.state.total - w.state.dug, 1)
      assert(!w.state.ruins.solved[0])
    }
    for (const p of peers) {
      p.send({ t: 'move', p: [148, 0, 326], yaw: 0, pitch: 0 })
      p.send({ t: 'use', id: 'salvage0' })
      p.send({ t: 'use', id: 'salvage0' })
    }
    for (const p of peers) {
      const reward = await p.next('state', (e) => e.state.ruins.solved[0])
      assert.equal(reward.state.version, 1)
    }
    const stroke: GameInput = {
      t: 'dig',
      origin: [160.5, 1.6, 314.5],
      dir: [0, -Math.SQRT1_2, -Math.SQRT1_2],
      fine: false,
    }
    for (const p of peers) {
      p.send({ t: 'move', p: [160.5, 0, 314.5], yaw: 0, pitch: -Math.PI / 4 })
      p.send(stroke)
    }
    const end = await Promise.all(peers.map((p) => p.next('patch')))
    const completed = end[0].state
    assert(completed.elapsed >= s.elapsed)
    for (let i = 0; i < peers.length; i++) {
      assert.equal(start[i].terrain[last], 0)
      assert.equal(end[i].by, end[0].by)
      assert.deepEqual(end[i].state, completed)
      assert.equal(end[i].indices.length, 1)
    }
    assert.equal(completed.dug, completed.total)
    assert.equal(completed.version, 2)
    await delay(400) // More than a max-level shovel cooldown.
    for (const p of peers) {
      p.send(stroke)
      p.send({ t: 'move', p: [148, 0, 326], yaw: 0, pitch: 0 })
      p.send({ t: 'use', id: 'salvage0' })
      p.ws.close()
    }
    for (let i = 0; i < 100 && game.lobby.rooms.size; i++) await delay(10)
    assert.equal(game.lobby.rooms.size, 0)
    const reopened = await peer(game.port, cookies[0], code).next('welcome')
    assert.equal(reopened.terrain[last], 0)
    assert.deepEqual(reopened.state, completed)
    assert(reopened.state.ruins.solved.every(Boolean))
  } finally {
    await game.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('full mountain simulation reaches zero with actual tool thresholds and support checks', async () => {
  const { makeTerrain, getSurface } = await import('../shared/terrain.ts')
  const { settle } = await import('../shared/collapse.ts')
  const bag = newBag('solo')
  const p = bag.progress
  const a = makeTerrain()
  const s = initial(a.reduce((n, material) => n + Number(material > 0), 0))
  let seed = 31,
    strokes = 0,
    fallen = 0,
    active = 0
  const columns: [number, number][] = []
  for (let x = 0; x < W; x++)
    for (let z = 0; z < D; z++) {
      if (getSurface(a, x, z)) columns.push([x, z])
    }
  // This is an idealized input stream, not a movement or human play-time test.
  while (s.dug < s.total && strokes < 170_000 && columns.length) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const index = Math.floor((seed / 4294967296) * columns.length)
    const [x, z] = columns[index]
    const top = getSurface(a, x, z)
    if (!top) {
      columns[index] = columns[columns.length - 1]
      columns.pop()
      continue
    }
    const hit = dig(a, s, [x + 0.5, top + 1.5, z + 0.5], [0, -1, 0], false, 1, bag)
    assert(hit)
    active += cooldown(p)
    earn(p, hit.indices.length, true)
    strokes++
    s.dug += hit.indices.length
    fallen += settle(a, hit.indices).fallen
    for (const kind of upgrades) if (p.xp >= nextCost(p, kind)) p[kind]++
  }
  assert.equal(s.dug, s.total)
  assert.equal(p.dug, s.total)
  for (const kind of upgrades) assert.equal(p[kind], costs[kind].length - 1)
  assert(!a.some(Boolean))
  console.log('移山模拟', { strokes, dug: s.dug, fallen, activeHours: active / 3_600_000 })
})

test('five identities have private equipment, speed and stamina across sessions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-upgrade-'))
  let game = await run(dir)
  try {
    const cookies = await registerPlayers(game.port)
    const first = peer(game.port, cookies[0])
    const { code, bag, id } = await first.next('welcome')
    const clients = cookies.slice(1).map((cookie) => peer(game.port, cookie, code))
    await Promise.all(clients.map((c) => c.next('welcome')))
    const room = game.lobby.rooms.get(code)!
    const members = [...room.members.values()]
    const owner = members.find((m) => m.bag.owner === bag.owner)!
    owner.bag.progress.xp = 60
    await Promise.all([first, ...clients].map(async (c) => {
      c.send({ t: 'move', p: stationFront('forge'), yaw: 0, pitch: 0 })
      c.send({ t: 'use', id: 'forge' })
      assert.equal((await c.next('station')).id, 'forge')
      for (const kind of upgrades) c.send({ t: 'upgrade', kind })
      c.send({ t: 'leaveStation' })
      c.send({ t: 'move', p: stationFront('rack'), yaw: 0, pitch: 0 })
      c.send({ t: 'use', id: 'rack' })
      assert.equal((await c.next('station')).id, 'rack')
      c.send({ t: 'equipTool', tool: 1 })
      c.send({ t: 'leaveStation' })
      c.send({ t: 'ping', sent: 4 })
      await c.next('pong')
    }))
    assert.equal(owner.bag.progress.speed, 1)
    assert.equal(owner.bag.progress.stamina, 1)
    assert.equal(owner.bag.progress.forge, 1)
    assert.equal(owner.bag.progress.tool, 1)
    assert(!('slots' in owner.bag.progress))
    assert.equal(room.state.version, 0)
    for (const m of members) if (m !== owner) assert.deepEqual(m.bag.progress, bag.progress)
    for (const client of clients) {
      const visible = await client.next('players', (e) => e.players.some((v) => v.id === id && v.tool === 1))
      for (const v of visible.players) {
        assert(!('progress' in v))
        assert.equal(v.tool, v.id === id ? 1 : 0)
        assert.equal(v.forge, v.id === id ? 1 : 0)
      }
    }
    await game.close()
    game = await run(dir)
    const restored = await peer(game.port, cookies[0], code).next('welcome')
    assert.deepEqual(restored.bag.progress, owner.bag.progress)
    const tab = peer(game.port, cookies[0], code)
    const player = peer(game.port, cookies[1], code)
    const rejoined = await player.next('welcome')
    assert.deepEqual(rejoined.bag.progress, bag.progress)
    const teammate = rejoined.players.find(v => v.id === restored.id)!
    assert.equal(teammate.tool, restored.bag.progress.tool)
    assert.equal(teammate.forge, restored.bag.progress.forge)
    await tab.next('welcome')
    const firstTab = [...game.lobby.rooms.get(code)!.members.values()][0]
    const origin: [number, number, number] = [160.5, 1.6, 313.5]
    const stroke: GameInput = { t: 'dig', origin, dir: [0,0,-1], fine: true }
    for (const [ws, m] of game.lobby.rooms.get(code)!.members) if (m.bag === firstTab.bag) {
      const room = game.lobby.rooms.get(code)!
      room.input(ws, { t: 'move', p: [160.5, 0, 313.5], yaw: 0, pitch: 0 })
      room.input(ws, stroke)
    }
    assert.equal((await tab.next('bag')).bag.progress.xp, 61)
    assert.equal(firstTab.bag.progress.dug, 1)
    assert.equal(game.lobby.rooms.get(code)!.state.dug, 1)
    assert.equal((await peer(game.port, cookies[0]).next('welcome')).bag.progress.xp, 0)
  } finally {
    await game.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('five peers: private bags, public pickup race, incense, per-room ownership and durable loot', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-items-'))
  let game = await run(dir)
  try {
    const cookies = await registerPlayers(game.port)
    const first = peer(game.port, cookies[0])
    const initial = await first.next('welcome')
    const code = initial.code
    const others = cookies.slice(1).map((cookie) => peer(game.port, cookie, code))
    const joins = await Promise.all(others.map((p) => p.next('welcome')))
    const room = game.lobby.rooms.get(code)!
    const players = Array.from(room.members.values())
    const owner = players.find((m) => m.player.id === initial.id)!
    assert.equal(new Set([initial, ...joins].map((w) => w.bag.owner)).size, 5)
    assert.deepEqual(joins[1].bag.counts, {})
    const pos: GameInput = { t: 'move', p: [160.5, 1.75, 313.5], yaw: 0, pitch: -0.67 }
    const digOnce: GameInput = { t: 'dig', origin: [160.5, 3.35, 313.5], dir: [0, 0, -1], fine: true }
    owner.bag.misses = 4
    first.send(pos)
    first.send(digOnce)
    const loot = (await first.next('loot')).loot
    assert.equal(loot.drops.length, 1)
    const d = loot.drops[0]
    assert.equal(d.item, 'shuttle')
    assert.equal(d.owner, initial.bag.owner)
    assert(d.p[1] > 2 && d.p[2] > 312)
    assert.equal((await first.next('bag')).bag.misses, 0)
    for (const p of others) {
      p.send(pos)
      assert.deepEqual((await p.next('loot')).loot, loot)
    }
    const take: GameInput = { t: 'pickup', id: d.id }
    room.loot.drops[0].landed = Date.now() - 100
    others[0].send(take)
    others[0].send({ t: 'ping', sent: 1 })
    await others[0].next('pong')
    assert.equal(room.loot.drops.length, 1)
    first.send(take)
    first.send(take)
    const picked = await first.next('bag', (m) => !!m.gained)
    assert.deepEqual(picked.gained, { shuttle: 1 })
    assert.equal(picked.bag.quick[0], 'shuttle')
    assert.equal((await others[0].next('loot')).loot.drops.length, 0)
    assert(players.filter((m) => m !== owner).every((m) => !m.bag.counts.shuttle))

    room.state.ruins.solved[3] = true
    owner.bag.skills.power = 10
    owner.bag.counts.incense = 1
    owner.bag.counts.jade = 1
    first.send({ t: 'activate', item: 'incense' })
    const personal = await first.next('bag', (m) => m.bag.skills.power === 18)
    assert(!personal.bag.counts.incense)
    assert(players.filter((m) => m !== owner).every((m) => m.bag.skills.power === 30))
    first.send({ t: 'assign', equip: true, item: 'jade', slot: 1 })
    first.send({ t: 'assign', equip: false, item: 'shuttle', slot: 2 })
    first.send({ t: 'quick', slot: 2 })
    await first.next('bag', (m) => m.bag.armed === 'shuttle')
    const publicDrop = { ...d, id: 'public', landed: Date.now() - 16_000 }
    const persisted = {
      ...d,
      id: 'retained',
      landed: Date.now() - 1000,
      p: [42, 0.46, 40] as [number, number, number],
    }
    room.loot.drops.push(publicDrop, persisted)
    for (const p of others) p.send({ t: 'pickup', id: 'public' })
    for (const p of others) await p.next('loot', (m) => m.loot.drops[0]?.id === 'retained')
    assert.equal(players.filter((m) => m !== owner && m.bag.counts.shuttle === 1).length, 1)
    assert.equal(room.loot.drops.length, 1)

    await game.close()
    game = await run(dir)
    const back = peer(game.port, cookies[0], code)
    const restored = await back.next('welcome')
    assert.deepEqual(restored.loot.drops, [persisted])
    assert.equal(restored.bag.owner, initial.bag.owner)
    assert.equal(restored.bag.armed, 'shuttle')
    assert.equal(restored.bag.equipped[1], 'jade')
    assert.equal(restored.bag.quick[2], 'shuttle')
    assert.equal(restored.bag.counts.shuttle, 1)
    assert.equal(restored.bag.skills.power, 18)
    assert.equal((await peer(game.port, cookies[0]).next('welcome')).bag.counts.shuttle, undefined)
    back.send(pos)
    // The original wall was already dug. Replaying its old aim cannot spend the shuttle.
    back.send({ ...digOnce, fine: false, target: idx(160, 3, 311) })
    back.send({ t: 'ping', sent: 2 })
    await back.next('pong')
    assert.equal(game.lobby.rooms.get(code)!.state.dug, restored.state.dug)
    await delay(Math.max(0, restored.bag.progress.nextDig - Date.now()))
    back.send({ ...digOnce, fine: false, target: idx(160, 3, 310) })
    const hit = await back.next('patch', (m) => m.by === restored.id)
    assert(hit.indices.length > 1)
    assert.equal(hit.state.dug, restored.state.dug + hit.indices.length)
    const spent = await back.next('bag', (m) => !m.bag.armed)
    assert(!spent.bag.counts.shuttle)
    assert.equal(spent.bag.quick[2], null)
    const saved = game.lobby.store.bag(code, initial.bag.owner)!
    assert.equal(saved.quick[2], null)
    assert.equal(saved.counts.shuttle, undefined)
    assert.equal(game.lobby.store.load(code)!.state.dug, hit.state.dug)
  } finally {
    await game.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an expired return mark vacates the shortcut and syncs the open bag', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-recall-'))
  const game = await run(dir)
  try {
    const [cookie] = await registerPlayers(game.port, 1)
    const client = peer(game.port, cookie)
    const { code } = await client.next('welcome')
    const room = game.lobby.rooms.get(code)!
    const { bag } = Array.from(room.members.values())[0]
    bag.counts.recall = 1
    bag.quick[1] = 'recall'
    client.send({ t: 'quick', slot: 1 })
    const used = await client.next('bag')
    assert.equal(used.bag.quick[1], 'recall')
    assert(used.bag.anchor)
    room.tick(used.bag.until.recall!)
    const expired = await client.next('bag')
    assert.equal(expired.bag.anchor, undefined)
    assert.equal(expired.bag.quick[1], null)
    assert.equal(game.lobby.store.bag(code, bag.owner)!.quick[1], null)
  } finally {
    await game.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('infinite power waives Q cooldown and palm cost for one player for exactly 15 seconds', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 100_000 })
  const dir = mkdtempSync(join(tmpdir(), 'yugong-infinite-'))
  const terrain = new Uint8Array(W * H * D)
  terrain.fill(2, idx(10, 0, 40), idx(190, 0, 40))
  const store = new Store(dir, terrain)
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const state = initial(180)
  store.create('POWER2', state)
  const room = new Room('POWER2', store, { terrain, state, dirty: [] })
  function player(name: string) {
    const ws = { readyState: WebSocket.OPEN, send() {} } as unknown as WebSocket
    room.join(ws, name)
    const { bag } = room.members.get(ws)!
    bag.skills.power = 4
    bag.skills.qReadyAt = Date.now() + Q_DELAY
    const send = (msg: GameInput) => room.input(ws, msg)
    const cast = (kind: Cast, x: number) => {
      send({ t: 'move', p: [x + 0.5, 1, 40.5], pitch: -Math.PI / 2, yaw: 0 })
      send({ t: 'cast', kind, origin: [x + 0.5, 2.6, 40.5], dir: [0, -1, 0], target: idx(x, 0, 40) })
    }
    return { bag, send, cast }
  }
  const { bag, send, cast } = player('owner')
  const other = player('other')
  bag.choices = 1
  send({ t: 'chooseItem', item: 'infinite' })
  send({ t: 'quick', slot: 0 })
  assert.equal(bag.until.infinite, Date.now() + 15_000)
  assert.equal(bag.counts.infinite, undefined)
  send({ t: 'channel', held: true })
  t.mock.timers.tick(WIDE_HOLD)
  cast('wide', 20)
  cast('palm', 20)
  assert.equal(state.dug, 0)
  state.ruins.solved.fill(true)
  other.cast('palm', 20)
  other.cast('pierce', 20)
  cast('wide', 20) // Still requires holding Q.
  assert.equal(state.dug, 0)
  send({ t: 'channel', held: true })
  t.mock.timers.tick(WIDE_HOLD)
  cast('wide', 20)
  cast('pierce', 40)
  cast('pierce', 60)
  const { skills } = bag
  assert.equal(skills.uses.wide, 1)
  assert.equal(skills.uses.pierce, 2)
  assert(skills.qReadyAt <= Date.now())
  const power = skills.power
  cast('palm', 80)
  t.mock.timers.tick(bag.until.infinite - Date.now() - 1)
  cast('palm', 100)
  assert.equal(skills.uses.palm, 2)
  assert.equal(skills.power, power)
  t.mock.timers.tick(1)
  cast('palm', 120)
  assert.equal(skills.uses.palm, 2)
  cast('pierce', 120)
  cast('pierce', 140)
  assert.equal(skills.uses.pierce, 3)
  assert.equal(skills.qReadyAt, Date.now() + Q_DELAY)
})

test('five overlapping Q and palm casts share only terrain, with private cooldown, combo and power across restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-casts-'))
  let game = await run(dir)
  try {
    const code = 'QUAKE2'
    const a = new Uint8Array(W * H * D)
    for (let y = 0; y < 50; y++) for (let z = 40; z < 80; z++) a.fill(2, idx(10, y, z), idx(150, y, z))
    const s = initial(140 * 50 * 40)
    s.ruins.solved.fill(true)
    game.lobby.store.create(code, s)
    game.lobby.store.checkpoint(code, s, a)
    const cookies = await registerPlayers(game.port)
    const clients = cookies.map((cookie) => peer(game.port, cookie, code))
    const start = await Promise.all(clients.map((c) => c.next('welcome')))
    const room = game.lobby.rooms.get(code)!
    const casts = async (kind: 'pierce' | 'palm', x0: number, spacing: number) => {
      const before = room.state.dug
      for (const [i, c] of clients.entries()) {
        const x = x0 + i * spacing
        c.send({ t: 'move', p: [x + 0.5, 22.9, 82], pitch: 0, yaw: 0 })
        const input: GameInput = {
          t: 'cast',
          kind,
          origin: [x + 0.5, 24.5, 82],
          dir: [0, 0, -1],
          target: idx(x, 24, 79),
        }
        c.send(input)
        c.send(input)
      }
      const ids = new Set<string>(),
        seen = new Set<number>()
      for (let n = 0; n < 5; n++) {
        const changes = await Promise.all(clients.map((c) => c.next('patch', (m) => m.effect?.kind === kind)))
        const first = changes[0]
        ids.add(first.by)
        for (const i of first.indices) {
          assert(!seen.has(i))
          seen.add(i)
        }
        for (const m of changes.slice(1)) {
          assert.deepEqual(m.indices, first.indices)
          assert.deepEqual(m.effect, first.effect)
          assert.deepEqual(m.state, first.state)
        }
      }
      assert.equal(ids.size, 5)
      assert.equal(room.state.dug - before, seen.size)
      if (kind === 'pierce') assert.equal(seen.size, 11 * 3 * 8)
      for (const w of start) assert.equal(Buffer.compare(w.terrain, room.terrain), 0)
    }
    await casts('pierce', 20, 2)
    const personal = await Promise.all(clients.map((c) => c.next('bag')))
    for (const [i, event] of personal.entries()) {
      assert.equal(event.bag.owner, start[i].bag.owner)
      assert(event.bag.skills.qReadyAt > event.now)
    }
    await casts('palm', 50, 16)
    for (const c of clients) assert.equal((await c.next('bag')).bag.skills.power, 0)
    clients[0].send({ t: 'move', p: [140.5, 22.9, 82], pitch: 0, yaw: 0 })
    clients[0].send({ t: 'dig', origin: [140.5, 24.5, 82], dir: [0, 0, -1], fine: false })
    const updated = await clients[0].next('bag')
    assert.equal(updated.bag.skills.power, 1)
    assert.equal(updated.bag.skills.combo, 1)
    assert.equal(updated.bag.skills.qReadyAt, 0)
    assert.equal(updated.bag.progress.xp, 3)
    const dug = room.state.dug
    await game.close()
    game = await run(dir)
    for (const [i, cookie] of cookies.entries()) {
      const w = await peer(game.port, cookie, code).next('welcome')
      assert.equal(w.state.dug, dug)
      assert.equal(w.bag.skills.qReadyAt, 0)
      assert.equal(w.bag.skills.power, i ? 0 : 1)
      assert.equal(w.bag.skills.combo, i ? 0 : 1)
      assert.equal(w.bag.skills.uses.palm, 1)
      assert.equal(w.bag.skills.uses.pierce, 1)
      assert.equal(w.bag.progress.xp, i ? 2 : 3)
      assert.equal(Buffer.compare(w.terrain, room.terrain), 0)
    }
  } finally {
    await game.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('five simultaneous max-forge three-stage palms agree on all clients and credit each rock once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-burst-'))
  const game = await run(dir)
  try {
    const code = 'BURST5'
    const a = new Uint8Array(W * H * D)
    for (let y = 0; y < 60; y++) for (let z = 10; z < 80; z++) a.fill(2, idx(0, y, z), idx(220, y, z))
    const state = initial(220 * 60 * 70)
    state.ruins.solved.fill(true)
    game.lobby.store.create(code, state)
    game.lobby.store.checkpoint(code, state, a)
    const cookies = await registerPlayers(game.port)
    const clients = cookies.map((cookie) => peer(game.port, cookie, code))
    const start = await Promise.all(clients.map((c) => c.next('welcome')))
    const room = game.lobby.rooms.get(code)!
    for (const { bag } of room.members.values()) {
      bag.progress.xp = 36000
      bag.progress.forge = 9
      bag.skills.uses.palm = 220
      bag.skills.forms.palm = 2
    }
    const then = performance.now()
    for (const [i, c] of clients.entries()) {
      const x = 30 + 36 * i
      c.send({ t: 'move', p: [x + 0.5, 28.9, 82], pitch: 0, yaw: 0 })
      c.send({
        t: 'cast', kind: 'palm', origin: [x + 0.5, 30.5, 82], dir: [0, 0, -1], target: idx(x, 30, 79),
      })
    }
    const own = await Promise.all(clients.map((c) => c.next('bag')))
    const seen = new Set<number>()
    for (let j = 0; j < 5; j++) {
      const patches = await Promise.all(clients.map((c) => c.next('patch', (p) => p.effect?.kind === 'palm')))
      const { by, indices, effect } = patches[0]
      assert.equal(effect?.hits?.length, 3)
      assert.equal(effect?.radius, 15)
      const bag = own[start.findIndex((s) => s.id === by)].bag
      assert.equal(bag.progress.xp, 36001)
      assert.equal(bag.progress.dug, indices.length)
      assert.equal(bag.skills.power, 0)
      for (const patch of patches) assert.deepEqual(patch.indices, indices)
      for (const i of indices) seen.add(i)
    }
    const latency = performance.now() - then
    // The wall clips the first sphere in half. The other two overlap it and each other.
    let expected = 0
    for (let x = -15; x <= 15; x++) for (let y = -15; y <= 15; y++)
      for (let z = 0.5; z <= 51; z++)
        if ([0, 18, 36].some((center) => x ** 2 + y ** 2 + (z - center) ** 2 <= 15 ** 2)) expected++
    assert.equal(seen.size, 5 * expected)
    assert.equal(room.state.dug, seen.size)
    assert.equal(own.reduce((n, e) => n + e.bag.progress.dug, 0), seen.size)
    console.log('五人翻山覆岳', seen.size, '方，五端收到全部技能变更', Math.round(latency), 'ms')
    for (const event of start) assert.equal(Buffer.compare(event.terrain, room.terrain), 0)
  } finally {
    await game.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
