import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { WebSocket } from 'ws'
import { createGame } from '../server/app.ts'
import { playerOwner } from '../server/store.ts'
import { newBag, type Loot } from '../shared/items.ts'
import { delta, type State } from '../shared/net.ts'
import { initProjects } from '../shared/projects.ts'
import { initialRuins } from '../shared/ruins.ts'
import { register } from './helpers/accounts.ts'

async function start(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-delete-account-'))
  const { server, close, lobby } = createGame(dir)
  t.after(async () => {
    await close()
    rmSync(dir, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert(addr && typeof addr !== 'string')
  const host = '127.0.0.1:' + addr.port
  const origin = 'http://' + host
  const { store } = lobby
  const { db } = store
  async function account(name: string) {
    const user = await register(host, name)
    const key = String(db.prepare('SELECT game_key FROM accounts WHERE id=?').get(user.id)!.game_key)
    return { ...user, key }
  }
  const admin = await account('管理员')
  const [player, peer] = await Promise.all([account('移山人'), account('同行者')])
  async function post(path: string, data: object, cookie: string, status: number) {
    const res = await fetch(origin + '/api/' + path, {
      method: 'POST', headers: { origin, cookie, 'content-type': 'application/json' }, body: JSON.stringify(data),
    })
    const body = await res.json()
    assert.equal(res.status, status, body.error)
    return body
  }
  const remove = (status: number, values = {}, cookie = admin.cookie) =>
    post('admin', { action: 'deleteUser', id: player.id, username: player.username, ...values }, cookie, status)
  const socket = (cookie: string) => new WebSocket('ws://' + host + '/ws', { origin, headers: { cookie } })
  const tables = ['accounts', 'sessions', 'rooms', 'account_rooms', 'edits', 'mountains', 'photos',
    'bags', 'contributions', 'player_positions']
  const snapshot = () => Object.fromEntries(tables.map(table =>
    [table, db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()] as const))
  const state: State = { total: lobby.total, dug: 0, elapsed: 0, version: 1, ruins: initialRuins() }
  initProjects(state, lobby.baseTerrain, lobby.baseTerrain, 2)
  return { lobby, store, db, account, admin, player, peer, remove, post, socket, snapshot, state }
}

test('deletion requires an admin, exact confirmation, and all affected rooms to be offline', async t => {
  const { lobby, store, admin, player, peer, remove, socket, snapshot, state } = await start(t)
  assert(store.create('SOLO22', state, player.key, player.id))
  assert(store.create('HOST22', state, peer.key, peer.id))
  store.visit(player.id, 'HOST22', player.key, false)
  const before = snapshot()
  await remove(401, {}, '')
  await remove(403, {}, peer.cookie)
  await remove(403, { id: admin.id, username: admin.username })
  await remove(404, { id: 9999 })
  await remove(400, { username: '旧用户名' })
  assert.deepEqual(snapshot(), before)

  // The account being removed is offline, but a teammate is still playing.
  const ws = socket(peer.cookie)
  await once(ws, 'open')
  ws.send(JSON.stringify({ t: 'join', code: 'HOST22' }))
  await once(ws, 'message')
  assert(lobby.rooms.has('HOST22'))
  const active = snapshot()
  assert.match((await remove(409)).error, /HOST22/)
  assert.deepEqual(snapshot(), active)
  assert.equal(ws.readyState, WebSocket.OPEN)
})

test('account cleanup, shared room transfers and session revocation commit together', async t => {
  const { db, store, admin, player, peer, account, remove, post, socket, snapshot, state } = await start(t)
  const suspended = await account('已封禁')
  await post('admin', { action: 'disable', id: suspended.id, disabled: true }, admin.cookie, 200)
  function seed(code: string, creator: typeof player, ...guests: typeof player[]) {
    assert(store.create(code, state, creator.key, creator.id))
    db.prepare('INSERT INTO mountains VALUES(?,1,100,50,?)').run(code, '[]')
    const loot: Loot = { drops: [] }
    for (const user of [creator, ...guests]) {
      const { id, key } = user
      if (user !== creator) store.visit(id, code, key, false)
      const owner = playerOwner(code, key)
      const bag = newBag(owner)
      bag.counts.oil = id
      store.setBag(code, bag)
      store.setPosition(code, owner, [id, 1, 2])
      db.prepare('INSERT INTO contributions VALUES(?,1,?,?)').run(code, owner, id)
      db.prepare('INSERT INTO photos VALUES(?,?,1,?,?)').run(id, code, 'after', Buffer.from([id]))
      loot.drops.push({ owner, id: String(id), item: 'oil', count: id, from: [0, 1, 2], p: [0, 1, 2], landed: Date.now() })
    }
    store.save(code, state, delta([0], new Uint8Array(1)), undefined, loot)
  }
  seed('SOLO22', player)
  seed('TEAM22', player, peer, admin, suspended)
  seed('HIDE22', player, admin)
  seed('HOST22', peer, player)
  // A visible active guest wins over newer hidden or suspended guests.
  db.prepare(`UPDATE account_rooms SET alias='备注',hidden=(account_id=?),
    visited=CASE WHEN account_id=? THEN 1 ELSE 2 END WHERE is_owner=0`).run(admin.id, peer.id)
  const before = snapshot()
  const pending = socket(player.cookie)
  await once(pending, 'open')
  db.exec("CREATE TRIGGER refuse AFTER DELETE ON accounts BEGIN SELECT RAISE(ABORT,'blocked'); END")
  await remove(500)
  db.exec('DROP TRIGGER refuse')
  assert.deepEqual(snapshot(), before)
  assert.equal(pending.readyState, WebSocket.OPEN)

  const closed = once(pending, 'close')
  assert.deepEqual(await remove(200), { ok: true })
  assert.equal((await closed)[0], 4003)
  await post('saves', { action: 'list' }, player.cookie, 401)
  await remove(404)
  const after = snapshot()
  assert.deepEqual(after.accounts, before.accounts.filter(r => r.id !== player.id))
  for (const table of ['sessions', 'photos'])
    assert.deepEqual(after[table], before[table].filter(r => r.account_id !== player.id))
  for (const table of ['edits', 'mountains'])
    assert.deepEqual(after[table], before[table].filter(r => r.code !== 'SOLO22'))
  for (const table of ['bags', 'contributions', 'player_positions'])
    assert.deepEqual(after[table], before[table].filter(r => r.owner !== playerOwner(String(r.code), player.key)))
  assert(!after.account_rooms.some(r => r.account_id === player.id))
  assert.equal(store.describe('SOLO22', player.key), null)
  for (const [code, owner] of [['TEAM22', peer], ['HIDE22', admin], ['HOST22', peer]] as const) {
    assert(store.describe(code, owner.key)?.canManage)
    assert(!store.describe(code, player.key)?.canManage)
    const members = after.account_rooms.filter(r => r.code === code)
    assert.deepEqual(members.filter(r => r.is_owner).map(r => [r.account_id, r.hidden, r.alias]), [[owner.id, 0, null]])
    const previous = before.rooms.find(r => r.code === code)!
    const current = after.rooms.find(r => r.code === code)!
    assert.equal(current.state, previous.state)
    const loot: Loot = JSON.parse(String(previous.loot))
    assert.deepEqual(JSON.parse(String(current.loot)).drops, loot.drops.filter(d => d.owner !== playerOwner(code, player.key)))
  }
  await post('saves', { action: 'rename', code: 'TEAM22', name: '新山' }, peer.cookie, 200)
  await post('saves', { action: 'rename', code: 'TEAM22', name: '越权' }, admin.cookie, 403)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})
