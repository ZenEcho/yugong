import { initialRuins } from '../shared/ruins.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { register } from './helpers/accounts.ts'
import { createGame } from '../server/app.ts'
import { playerOwner, Store } from '../server/store.ts'
import { delta, receive, type State } from '../shared/net.ts'
import { newBag } from '../shared/items.ts'
import { initProjects, learned, mountainTerrain } from '../shared/projects.ts'

async function start(dir: string) {
  const game = createGame(dir)
  game.server.listen(0, '127.0.0.1')
  await once(game.server, 'listening')
  const addr = game.server.address()
  assert(addr && typeof addr !== 'string')
  const host = '127.0.0.1:' + addr.port
  async function account(username: string) {
    const { id, cookie } = await register(host, username)
    const row = game.lobby.store.db.prepare('SELECT game_key FROM accounts WHERE id=?').get(id)!
    return { id, cookie, gameKey: String(row.game_key) }
  }
  function endpoint(path: string) {
    return async (cookie: string, body: object, status = 200, extra: Record<string, string> = {}) => {
      const res = await fetch('http://' + host + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://' + host, cookie, ...extra },
        body: JSON.stringify(body),
      })
      assert.equal(res.status, status)
      const result = await res.json()
      if (status !== 200) assert.ok(result.error)
      return result
    }
  }
  async function enter(cookie: string, code = '', extra: object = {}) {
    const ws = new WebSocket('ws://' + host + '/ws', { origin: 'http://' + host, headers: { cookie } })
    ws.binaryType = 'arraybuffer'
    await once(ws, 'open')
    const message = once(ws, 'message')
    ws.send(JSON.stringify({ t: 'join', code, ...extra }))
    const [raw, binary] = await message
    return { ws, event: binary ? receive(raw) : JSON.parse(raw.toString()) }
  }
  return { ...game, account, request: endpoint('/api/saves'), photos: endpoint('/api/photos'), enter }
}

test('only the creator account manages a save, progress survives rename and active rooms cannot be deleted', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-save-'))
  let game = await start(dir)
  try {
    const { cookie, gameKey } = await game.account('开山人')
    const { cookie: friend } = await game.account('新朋友')
    const list = { action: 'list' }
    await game.request('', list, 401)
    const creator = await game.enter(cookie)
    const { code } = creator.event
    assert.equal(creator.event.t, 'welcome')
    assert(!('key' in creator.event || 'gameKey' in creator.event || 'playerKey' in creator.event))
    const forged = { key: gameKey, playerKey: gameKey, name: '开山人' }
    assert.deepEqual((await game.request(friend, { ...list, ...forged, codes: [code] })).saves, [])
    const other = await game.enter(friend, code, forged)
    assert.equal(other.event.t, 'welcome')
    assert.equal(other.event.canManage, false)
    assert.equal(other.event.players[1].name, '新朋友')
    assert.notEqual(other.event.bag.owner, creator.event.bag.owner)
    const rename = { action: 'rename', code, name: '  听泉洞  ' }
    const remove = { action: 'delete', code }
    const progress = { round: 1, dug: 0, total: game.lobby.total, personal: 0 }
    assert.deepEqual((await game.request(cookie, list)).saves, [
      { code, name: '王屋山', active: true, canManage: true, ...progress },
    ])
    assert.equal((await game.request(friend, list)).saves[0].canManage, false)
    await game.request(friend, { ...rename, ...forged }, 403)
    await game.request(friend, { ...remove, ...forged }, 403)
    await game.request(cookie, remove, 409)
    const alias = { action: 'alias', code, name: '约好一起挖' }
    const hide = { action: 'hide', code }
    await game.request(cookie, alias, 403)
    await game.request(cookie, hide, 403)
    await game.request(friend, { ...alias, name: '  ' }, 400)
    await game.request(friend, alias)
    for (const name of ['   ', '\n坏', 'a\u0000b', '木'.repeat(17), null, 76])
      await game.request(cookie, { ...rename, name }, 400)
    assert.equal((await game.request(cookie, { ...rename, name: '𠮷'.repeat(16) })).name, '𠮷'.repeat(16))
    assert.equal((await game.request(cookie, rename)).name, '听泉洞')
    assert.equal((await game.request(cookie, list)).saves[0].name, '听泉洞')
    await game.close()
    game = await start(dir)
    assert.deepEqual((await game.request(cookie, list)).saves, [
      { code, name: '听泉洞', active: false, canManage: true, ...progress },
    ])
    assert.equal((await game.request(friend, list)).saves[0].name, alias.name)
    await game.request(friend, hide)
    assert.deepEqual((await game.request(friend, list)).saves, [])
    assert.equal((await game.request(cookie, list)).saves[0].name, '听泉洞')
    await game.close()
    game = await start(dir)
    assert.deepEqual((await game.request(friend, list)).saves, [])
    const returning = await game.enter(friend, code)
    assert.equal(returning.event.bag.owner, other.event.bag.owner)
    assert.deepEqual((await game.request(friend, list)).saves, [
      { code, name: alias.name, active: true, canManage: false, ...progress },
    ])
    const [serverPeer] = game.lobby.rooms.get(code)!.members.keys()
    const left = once(serverPeer, 'close')
    returning.ws.close()
    await left
    assert.deepEqual(await game.request(cookie, remove), { ok: true })
    assert.deepEqual((await game.request(cookie, list)).saves, [])
    assert.deepEqual((await game.request(friend, list)).saves, [])
    await game.request(cookie, rename, 404)
    assert.equal((await game.enter(cookie, code)).event.t, 'error')
  } finally {
    await game.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the account lists every save beyond the old ten-code browser limit', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-list-'))
  const game = await start(dir)
  t.after(async () => {
    await game.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const { cookie, id, gameKey } = await game.account('行山人')
  const { store, total } = game.lobby
  const codes = Array.from({ length: 12 }, (_, i) => 'SAVE' + String(i).padStart(2, '0'))
  for (const code of codes) {
    const state = { total, dug: 0, version: 0, elapsed: 0, ruins: initialRuins() }
    assert(store.create(code, state, gameKey, id))
  }
  const { saves } = await game.request(cookie, { action: 'list', codes: [] })
  assert.deepEqual(saves.map((save: { code: string }) => save.code), codes.toReversed())
})

test('migration restores the old terrain and maps team levels exactly once to known bags', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-migrate-'))
  const base = new Uint8Array([1, 2, 3, 2])
  const store = new Store(dir, base)
  const code = 'OLD222'
  try {
    const old = {
      total: 4, dug: 2, elapsed: 124, version: 2, ruins: initialRuins(),
      tool: 5, speed: 7, stamina: 5,
    }
    old.ruins.solved[0] = true
    store.create(code, old, '42'.repeat(16))
    const a = base.slice()
    a[0] = 0
    store.checkpoint(code, { ...old, dug: 1, version: 1 }, a)
    a[2] = 0
    store.save(code, old, delta([2], a))
    const owners = ['one', 'two']
    for (const owner of owners) {
      const { progress, choices, ...bag } = newBag(owner)
      const raw = {
        ...bag, counts: { oil: 8, flag: 5 }, quick: ['oil', null, 'flag'],
        until: { flag: Date.now() + 100000 }, skills: { qReadyAt: 12, combo: 1, power: 15 },
      }
      store.db.prepare('INSERT INTO bags VALUES(?,?,?)').run(code, owner, JSON.stringify(raw))
    }
    store.db.exec("CREATE TRIGGER refuse BEFORE UPDATE ON rooms BEGIN SELECT RAISE(ABORT,'blocked'); END")
    assert.throws(() => store.load(code), /blocked/)
    const rows = store.db.prepare('SELECT data FROM bags').all()
    for (const row of rows) assert(!('progress' in JSON.parse(String(row.data))))
    store.db.exec('DROP TRIGGER refuse')
    const loaded = store.load(code)!
    assert.equal(Buffer.compare(loaded.terrain, a), 0)
    assert.equal(loaded.state.elapsed, 124)
    assert.equal(loaded.state.version, 2)
    assert.equal(loaded.state.projects!.dug[2], 2)
    assert(learned(loaded.state, 0))
    for (const field of ['tool', 'speed', 'stamina']) assert(!(field in loaded.state))
    for (const owner of owners) {
      const bag = store.bag(code, owner)!
      assert.equal(bag.progress.forge, 9)
      assert.equal(bag.progress.speed, 11)
      assert.equal(bag.progress.stamina, 7)
      assert.equal(bag.progress.roundDug, 0)
      assert.equal(bag.progress.dug, 0)
      assert.equal(bag.skills.power, 15)
      assert.equal(bag.skills.uses.pierce, 0)
      assert.deepEqual(bag.counts, { oil: 8, infinite: 5 })
      assert.deepEqual(bag.quick, ['oil', null, 'infinite'])
      assert.deepEqual(bag.until, {})
      bag.progress.speed++
      store.save(code, loaded.state, undefined, bag)
    }
    assert.deepEqual(store.load(code)!.state, loaded.state)
    assert.equal(store.bag(code, 'one')!.progress.speed, 12)
    assert.equal(store.bag(code, 'three'), undefined)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a mountain can be continued once by its owner, online or offline, with private records', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-next-'))
  let game = await start(dir)
  try {
    const { id, cookie, gameKey } = await game.account('开山人')
    const { cookie: friend, gameKey: friendKey } = await game.account('新朋友')
    const { cookie: visitor } = await game.account('过路人')
    const code = 'HILL22'
    const owner = playerOwner(code, gameKey)
    const advance = { action: 'nextMountain', round: 1, code }
    const history = { action: 'history', code }
    const { store, baseTerrain: base, total } = game.lobby
    const empty = new Uint8Array(base.length)
    const s: State = { total, dug: 0, elapsed: 900, version: 3, ruins: initialRuins() }
    initProjects(s, base, base)
    assert(store.create(code, s, gameKey, id))
    store.rename(code, '云台')
    await game.request(cookie, advance, 409)
    assert.deepEqual((await game.request(cookie, history)).records, [])
    const image = 'data:image/jpeg;base64,' + readFileSync('public/summit.jpg').toString('base64')
    const before = { action: 'get', kind: 'before', code, round: 1 }
    const after = { ...before, kind: 'after' }
    const upload = { ...before, action: 'put', image }
    await game.photos(visitor, before, 404)
    await game.photos(visitor, upload, 404)
    await game.photos(cookie, { ...upload, image: 'data:image/jpeg;base64,AAAA' }, 400)
    await game.photos(cookie, { ...upload, image: 'x'.repeat(1024 * 1024) }, 413)
    await game.photos(cookie, { ...upload, round: 2 }, 400)
    await game.photos(cookie, { ...upload, kind: 'after' }, 400)
    await game.photos(cookie, upload)
    assert.equal((await game.photos(cookie, before)).image, image)
    s.dug = total
    s.ruins.solved[0] = true
    s.ruins.lit = true
    initProjects(s, base, empty)
    store.checkpoint(code, s, empty)
    const bag = newBag(owner)
    bag.progress.xp = 8500
    bag.progress.speed = 7
    bag.progress.roundDug = 834
    bag.progress.dug = 834
    bag.progress.tool = 5
    bag.progress.nextDig = Date.now() + 800
    bag.skills.forms.tide = 1
    bag.skills.uses.tide = 150
    bag.skills.power = 5
    bag.skills.qReadyAt = Date.now() + 4000
    bag.skills.combo = 2
    bag.counts = { jade: 1, oil: 4, shuttle: 1 }
    bag.quick = ['oil', 'shuttle', 'recall']
    bag.until = { oil: Date.now() + 60000, recall: Date.now() + 60000, infinite: Date.now() + 15000 }
    bag.anchor = [1, 2, 3]
    bag.armed = 'shuttle'
    bag.equipped[0] = 'jade'
    bag.choices = 2
    bag.charges.giant = 6
    bag.misses = 12
    bag.first = false
    store.save(code, s, undefined, bag, {
      drops: [{ id: 'drop', owner, item: 'infinite', count: 1, p: [1, 2, 3], from: [1, 2, 3], landed: Date.now() }],
    })
    const other = newBag(playerOwner(code, friendKey))
    other.progress.dug = other.progress.roundDug = total - 834
    store.save(code, s, undefined, other)
    const a = await game.enter(cookie, code)
    const b = await game.enter(friend, code)
    assert(a.event.canManage)
    assert(!b.event.canManage)
    assert.equal((await game.photos(friend, before)).image, null)
    await game.photos(cookie, { ...upload, kind: 'after' })
    assert.equal((await game.request(cookie, { action: 'list' })).saves[0].personal, 834)
    assert.equal((await game.request(friend, { action: 'list' })).saves[0].personal, total - 834)
    await game.request(visitor, { ...history, playerKey: gameKey }, 404)
    const record = { round: 1, dug: total, elapsed: 900, personal: 834, done: Array(12).fill(true) }
    assert.deepEqual((await game.request(cookie, history)).records, [record])
    await game.request(friend, { ...advance, key: gameKey }, 403)
    await game.request(cookie, { ...advance, round: 1.5 }, 400)
    await game.request(cookie, { ...advance, round: 2 }, 409)
    store.db.exec("CREATE TRIGGER refuse BEFORE UPDATE OF base ON rooms BEGIN SELECT RAISE(ABORT,'blocked'); END")
    await game.request(cookie, advance, 500)
    assert.equal(game.lobby.rooms.get(code)?.members.size, 2)
    assert.deepEqual(store.bag(code, owner), bag)
    assert.equal(store.load(code)!.loot!.drops[0].item, 'infinite')
    assert.deepEqual((await game.request(cookie, history)).records, [record])
    store.db.exec('DROP TRIGGER refuse')
    const disconnected = Promise.all([once(a.ws, 'close'), once(b.ws, 'close')])
    await game.request(cookie, advance)
    for (const [closeCode] of await disconnected) assert.equal(closeCode, 4002)
    await game.request(cookie, advance, 409)
    assert(!game.lobby.rooms.has(code))
    const resumed = await game.enter(cookie, code)
    const { state, terrain, bag: restored, loot } = resumed.event
    assert.equal(state.projects.round, 2)
    assert.equal(state.dug, 0)
    assert.equal(state.version, 0)
    assert(state.elapsed < 1)
    assert.deepEqual(state.ruins, initialRuins())
    assert(learned(state, 0))
    assert(!learned(state, 2))
    assert.equal(Buffer.compare(terrain, mountainTerrain(base, 2)), 0)
    assert.deepEqual(loot, { drops: [] })
    assert.deepEqual(restored.progress, { ...bag.progress, roundDug: 0, nextDig: 0 })
    assert.deepEqual(restored.counts, bag.counts)
    assert.deepEqual(restored.equipped, bag.equipped)
    assert.deepEqual(restored.skills, { ...newBag(owner).skills, forms: bag.skills.forms, uses: bag.skills.uses })
    assert.deepEqual(restored.quick, ['oil', 'shuttle', null])
    assert.equal(restored.anchor, undefined)
    assert.equal(restored.armed, null)
    assert.deepEqual(restored.until, {})
    assert.deepEqual(restored.charges, {})
    assert.equal(restored.choices, 2)
    assert.equal(restored.misses, 12)
    assert.equal(store.bag(code, other.owner)!.progress.roundDug, 0)
    assert.equal((await game.enter(visitor, code)).event.t, 'welcome')
    // Victory screenshots can arrive just after the owner opens the next mountain.
    await game.photos(friend, { ...upload, kind: 'after' })
    await game.close()
    game = await start(dir)
    assert.equal(game.lobby.store.describe(code, gameKey)!.name, '云台')
    assert.equal((await game.photos(cookie, before)).image, image)
    assert.equal((await game.photos(cookie, after)).image, image)
    assert.equal((await game.photos(friend, after)).image, image)
    assert.equal((await game.photos(visitor, after)).image, null)
    assert.equal((await game.photos(cookie, { ...before, round: 2 })).image, null)
    assert.deepEqual((await game.request(cookie, { action: 'list' })).saves, [
      { code, name: '云台', round: 2, dug: 0, total: state.total, personal: 0, active: false, canManage: true },
    ])
    assert.deepEqual((await game.request(cookie, history)).records, [record])
    assert.deepEqual((await game.request(friend, { ...history, playerKey: gameKey })).records,
      [{ ...record, personal: total - 834 }])
    assert.equal((await game.request(visitor, history)).records[0].personal, 0)
    const second = game.lobby.store.load(code)!.state
    second.dug = second.total
    second.ruins.solved[3] = true
    second.projects!.done.fill(true)
    game.lobby.store.checkpoint(code, second, empty)
    await game.request(cookie, { ...advance, round: 2 })
    const third = game.lobby.store.load(code)!.state
    assert.equal(third.projects!.round, 3)
    assert(learned(third, 0) && learned(third, 3))
    assert.deepEqual((await game.request(cookie, history)).records.map((r: { round: number }) => r.round), [2, 1])
    await game.request(cookie, { action: 'delete', code })
    for (const table of ['mountains', 'contributions', 'bags', 'account_rooms', 'photos'])
      assert.equal(game.lobby.store.db.prepare('SELECT * FROM ' + table).all().length, 0)
  } finally {
    await game.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('save requests are validated and a failed deletion rolls back its edits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-atomic-'))
  const game = await start(dir)
  try {
    const { request, lobby } = game
    const { id, cookie, gameKey } = await game.account('开山人')
    const code = 'AAABBB'
    const state = {
      total: lobby.total,
      dug: 0,
      version: 0,
      tool: 0,
      speed: 0,
      stamina: 0,
      elapsed: 0,
      ruins: initialRuins(),
    }
    assert(lobby.store.create(code, state, gameKey, id))
    const a = lobby.baseTerrain.slice()
    const index = a.findIndex(Boolean)
    a[index] = 0
    lobby.store.save(code, { ...state, dug: 1, version: 1 }, delta([index], a))
    await request(cookie, { action: 'delete', code: [code] }, 400)
    const remove = { action: 'delete', code }
    await request(cookie, remove, 403, { origin: 'https://example.org' })
    await request(cookie, remove, 415, { 'content-type': 'text/plain' })
    await request(cookie, { ...remove, pad: 'x'.repeat(2100) }, 413)
    assert.equal(lobby.store.load(code)!.terrain[index], 0)
    const count = (table: string) => lobby.store.db.prepare('SELECT count(*) AS n FROM ' + table).get()?.n
    const before = count('bases')
    lobby.store.db.exec(
      "CREATE TRIGGER refuse BEFORE DELETE ON rooms BEGIN SELECT RAISE(ABORT,'blocked'); END",
    )
    await request(cookie, remove, 500)
    assert.equal(count('edits'), 1)
    assert.equal(count('rooms'), 1)
    lobby.store.db.exec('DROP TRIGGER refuse')
    await request(cookie, remove)
    assert.equal(count('edits'), 0)
    assert.equal(count('rooms'), 0)
    assert.equal(count('bases'), before)
  } finally {
    await game.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
