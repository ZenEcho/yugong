import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { WebSocket } from 'ws'
import { createGame } from '../server/app.ts'
import { playerOwner } from '../server/store.ts'
import { newBag, type Bag } from '../shared/items.ts'
import type { State } from '../shared/net.ts'
import { initProjects } from '../shared/projects.ts'
import { initialRuins } from '../shared/ruins.ts'
import { costs } from '../shared/tools.ts'
import { register } from './helpers/accounts.ts'

async function start(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-admin-'))
  const game = createGame(dir)
  t.after(async () => {
    await game.close()
    rmSync(dir, { recursive: true, force: true })
  })
  game.server.listen(0, '127.0.0.1')
  await once(game.server, 'listening')
  const address = game.server.address()
  assert(address && typeof address !== 'string')
  const host = '127.0.0.1:' + address.port
  const origin = 'http://' + host
  const { lobby } = game
  const { store } = lobby
  const { db } = store
  const manager = await register(host, '管理员')
  const player = await register(host, '拾石')
  async function post(path: string, body: object, cookie = player.cookie, status = 200) {
    const response = await fetch(origin + '/api/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin },
      body: JSON.stringify(body),
    })
    const data = await response.json()
    assert.equal(response.status, status, data.error)
    return data
  }
  const admin = (body: object, status = 200) => post('admin', body, manager.cookie, status)
  assert.equal((await post('auth', { action: 'session' }, manager.cookie)).user.admin, true)
  assert.equal((await post('auth', { action: 'session' }, player.cookie)).user.admin, false)
  // Extra players never sign in. Seed them without paying for password derivation on every row.
  const insert = db.prepare(`
    INSERT INTO accounts(username,password_hash,recovery_hash,game_key,created_at)
    VALUES(?, '', hex(randomblob(32)), lower(hex(randomblob(16))), ?)
  `)
  const seed = (name: string) => Number(insert.run(name, Date.now()).lastInsertRowid)
  const state: State = { total: lobby.total, dug: 5000, elapsed: 120, version: 0, ruins: initialRuins() }
  initProjects(state, lobby.baseTerrain, lobby.baseTerrain)
  function score(code: string, id: number, dug: number, xp: number, creator = false) {
    const key = String(db.prepare('SELECT game_key FROM accounts WHERE id=?').get(id)!.game_key)
    if (creator) assert(store.create(code, state, key, id))
    else store.visit(id, code, key, false)
    const bag = newBag(playerOwner(code, key))
    Object.assign(bag.progress, { dug, roundDug: Math.floor(dug / 2), xp })
    store.save(code, state, undefined, bag)
    return bag
  }
  return { lobby, store, host, origin, manager, player, post, admin, seed, score, state }
}

test('admin search, room management and progress changes stay scoped to a player and save', async t => {
  const { lobby, store, host, origin, manager, player, admin, seed, score, state } = await start(t)
  const ids = Array.from({ length: 13 }, (_, n) => seed('访客Guest' + n))
  const search = { action: 'accounts', query: 'guest' }
  const first = await admin(search)
  assert.deepEqual([first.total, first.page, first.pages], [13, 1, 2])
  const second = await admin({ ...search, page: 2 })
  assert.deepEqual([...first.rows, ...second.rows].map(row => row.id), ids.toReversed())
  await admin({ ...search, page: 0 }, 400)

  const code = 'TEAM22'
  const bag = score(code, player.id, 340, 9000, true)
  const friend = score(code, ids[0], 800, 320)
  const other = score('HOME22', player.id, 120, 60, true)
  const rename = { action: 'renameUser', id: player.id }
  await admin({ ...rename, username: manager.username }, 409)
  await admin({ ...rename, username: '青松' })
  const [account] = (await admin({ action: 'accounts', query: '青松' })).rows
  assert(Number.isSafeInteger(account.createdAt))
  assert.deepEqual(account, {
    id: player.id, username: '青松', admin: false, disabled: false, createdAt: account.createdAt, saves: 2, dug: 460,
  })
  const list = { action: 'rooms', accountId: ids[0] }
  await admin({ action: 'renameRoom', code, name: '听泉洞' })
  const room = { code, name: '听泉洞', owner: '青松', online: 0, round: 1, dug: state.dug, total: state.total }
  assert.deepEqual((await admin(list)).rows, [room])
  assert.deepEqual((await admin({ ...list, query: 'team' })).rows, [room])
  assert.deepEqual((await admin({ action: 'rooms', query: '听泉' })).rows, [room])
  assert.deepEqual((await admin({ ...list, query: 'home' })).rows, [])

  const ws = new WebSocket('ws://' + host + '/ws', { origin, headers: { cookie: player.cookie } })
  await once(ws, 'open')
  const welcome = once(ws, 'message')
  ws.send(JSON.stringify({ t: 'join', code }))
  assert.equal((await welcome)[1], true)
  const detail = { action: 'room', code }
  assert.equal((await admin(detail)).room.online, 1)
  const edit = { action: 'progress', code, id: player.id, xp: 50, forge: 2, speed: 3, stamina: 4 }
  const remove = { action: 'deleteRoom', code }
  await admin(edit, 409)
  await admin(remove, 409)
  const [peer] = lobby.rooms.get(code)!.members.keys()
  const left = once(peer, 'close')
  ws.close()
  await left

  bag.progress.tool = 6
  bag.skills.uses.pierce = 160
  bag.skills.forms.pierce = 2
  bag.counts.oil = 3
  store.save(code, state, undefined, bag)
  await admin({ ...edit, id: ids[1] }, 404)
  for (const invalid of [{ xp: 1000001 }, { forge: costs.forge.length }, { speed: -1 }, { stamina: 2.5 }])
    await admin({ ...edit, ...invalid }, 400)
  assert.deepEqual(store.bag(code, bag.owner), bag)
  await admin({ ...edit, dug: 9999, roundDug: 9999, counts: {} })
  const info = await admin(detail)
  assert.deepEqual(info.room, room)
  assert.deepEqual(info.players[0], {
    username: '青松', id: player.id, dug: 340, roundDug: 170, xp: 50, forge: 2, speed: 3, stamina: 4,
  })
  const updated = store.bag(code, bag.owner)!
  assert.equal(updated.progress.tool, 0)
  assert.equal(updated.skills.forms.pierce, 0)
  assert.deepEqual(updated.counts, bag.counts)
  assert.deepEqual(store.bag(code, friend.owner), friend)
  assert.deepEqual(store.bag('HOME22', other.owner), other)
  await admin(remove)
  await admin(detail, 404)
  assert.deepEqual((await admin(list)).rows, [])
  assert.deepEqual(store.bag('HOME22', other.owner), other)
})

test('leaderboard sums lifetime personal volume across rooms, including hidden saves, with shared ranks', async t => {
  const { manager, player, post, admin, seed, score } = await start(t)
  const peer = seed('青松')
  const suspended = seed('云岫')
  score('HOME22', player.id, 320, 15, true)
  score('TEAM22', peer, 500, 11, true)
  score('TEAM22', player.id, 180, 9)
  score('TEAM22', seed('听泉'), 80, 70)
  score('TEAM22', suspended, 1000, 120)
  score('TEAM22', seed('未开山'), 0, 800)
  await post('saves', { action: 'hide', code: 'TEAM22' })
  await admin({ action: 'disable', id: suspended, disabled: true })
  const expected = [
    { rank: 1, username: player.username, dug: 500, xp: 24, me: true },
    { rank: 1, username: '青松', dug: 500, xp: 11, me: false },
    { rank: 3, username: '听泉', dug: 80, xp: 70, me: false },
  ]
  assert.deepEqual(await post('leaderboard', { id: peer }), { rows: expected })
  assert.deepEqual((await post('leaderboard', {}, manager.cookie)).rows, expected.map(r => ({ ...r, me: false })))
  await admin({ action: 'deleteRoom', code: 'TEAM22' })
  assert.deepEqual((await post('leaderboard', {})).rows, [{ ...expected[0], dug: 320, xp: 15 }])

  // The authenticated player's own rank remains visible outside the first 50.
  for (let i = 0; i < 51; i++) score('HOME22', seed('友人' + i), 350 + i, 1)
  const board = (await post('leaderboard', {})).rows
  assert.equal(board.length, 51)
  assert.equal(board[49].rank, 50)
  assert.deepEqual(board[50], { ...expected[0], rank: 52, dug: 320, xp: 15 })
  assert.equal((await post('leaderboard', {}, manager.cookie)).rows.length, 50)
})

test('player editor changes one account in one room, including live spawn and leaderboard', async t => {
  const { host, origin, player, admin, post, seed, score, lobby, store, state } = await start(t)
  const code = 'EDIT22'
  const original = score(code, player.id, 42, 6, true)
  const other = score('HOME22', player.id, 9, 2, true)
  const teammate = score(code, seed('同路人'), 40, 12)
  original.progress.nextDig = original.skills.qReadyAt = Date.now() + 60_000
  original.until = { bamboo: Date.now() + 120_000, recall: Date.now() + 120_000 }
  original.anchor = [140, 0, 340]
  original.quick[1] = 'recall'
  store.save(code, state, undefined, original)
  const read = { action: 'player', code, id: player.id }
  await post('admin', read, player.cookie, 403)
  await admin({ ...read, id: 99999 }, 404)
  const before = await admin(read)
  assert.equal(before.position, null)
  assert.deepEqual(before.anchor, original.anchor)
  assert(!('owner' in before.bag || 'until' in before.bag || 'nextDig' in before.bag.progress))
  const { bag, version } = before
  Object.assign(bag.progress, {
    dug: 8888, roundDug: 666, xp: 9600, forge: 9, speed: 14, stamina: 13,
    tool: 23, mastery: [0, 1, 2, 3, 4, 7800],
  })
  Object.assign(bag.skills, { combo: 2, power: 25, charged: true })
  bag.skills.uses.pierce = 160
  bag.skills.forms.pierce = 2
  Object.assign(bag, {
    counts: { jade: 1, letter: 1, shuttle: 25, wind: 9 }, quick: ['shuttle', 'recall', 'wind'],
    equipped: ['jade', 'letter'], armed: 'shuttle', charges: { giant: 4, sieve: 11, cauldron: 3 },
    streak: 7, choices: 10, first: false, misses: 44,
  })
  const position = [128.25, 0, 342]
  const write = { ...read, action: 'updatePlayer', version, bag, position, clearCooldown: true, clearRecall: true }
  await post('admin', write, player.cookie, 403)
  const effect = { ...read, action: 'effect', item: 'infinite', seconds: 3600 }
  await post('admin', effect, player.cookie, 403)
  await admin(effect)
  const deadline = store.bag(code, original.owner)!.until.infinite!
  assert(deadline > Date.now() + 3500 * 1000)
  await admin(write)
  await admin(write, 409)
  const result = await admin(read)
  assert.deepEqual(result.position, position)
  assert.equal(result.anchor, null)
  assert(!('effects' in result))
  assert.deepEqual(result.bag, { ...bag, quick: ['shuttle', null, 'wind'] })
  const actual = store.bag(code, original.owner)!
  assert.equal(actual.until.infinite, deadline)
  assert.equal(actual.until.bamboo, original.until.bamboo)
  assert.equal(actual.progress.nextDig, 0)
  assert.equal(actual.skills.qReadyAt, 0)
  assert.equal((await post('leaderboard', {})).rows[0].dug, 8888 + 9)
  assert.equal((await admin({ action: 'room', code })).room.dug, state.dug)
  assert.deepEqual(store.bag(code, teammate.owner), teammate)
  assert.deepEqual(store.bag('HOME22', other.owner), other)

  async function enter() {
    const ws = new WebSocket('ws://' + host + '/ws', { origin, headers: { cookie: player.cookie } })
    await once(ws, 'open')
    const ready = once(ws, 'message')
    ws.send(JSON.stringify({ t: 'join', code }))
    const [data] = await ready
    const welcome = JSON.parse(data.subarray(4, 4 + data.readUInt32LE(0)).toString())
    assert.deepEqual(welcome.bag, actual)
    const room = lobby.rooms.get(code)!
    const [peer] = room.members.keys()
    return { ws, peer, position: welcome.players[0].p }
  }
  const first = await enter()
  assert.deepEqual(first.position, position)
  await admin({ ...write, version: result.version }, 409)
  const changes = () => Number(store.db.prepare('SELECT total_changes() AS n').get()!.n)
  const sent = new Promise<Bag>(resolve => first.ws.on('message', (value, binary) => {
    if (binary) return
    const event = JSON.parse(value.toString())
    if (event.t === 'bag') resolve(event.bag)
  }))
  const initial = changes()
  await admin({ ...effect, seconds: 0 })
  assert.equal(changes(), initial + 1)
  assert.equal((await sent).until.infinite, undefined)
  delete actual.until.infinite
  assert.deepEqual(store.bag(code, original.owner), actual)
  assert.deepEqual(store.bag(code, teammate.owner), teammate)
  const moved = [143, 0, 350.5]
  const received = once(first.peer, 'message')
  first.ws.send(JSON.stringify({ t: 'move', p: moved, yaw: 0, pitch: 0 }))
  await received
  const online = await admin(read)
  assert.equal(online.online, 1)
  assert.deepEqual(online.position, moved)
  assert.equal(store.position(code, original.owner)![0], position[0])
  const left = once(first.peer, 'close')
  first.ws.close()
  await left
  assert.deepEqual(store.position(code, original.owner), moved)
  const again = await enter()
  assert.deepEqual(again.position, moved)
  const exited = once(again.peer, 'close')
  again.ws.close()
  await exited
  const after = await admin(read)
  await admin({ ...read, action: 'updatePlayer', version: after.version, bag: after.bag, position: null })
  assert.equal(store.position(code, original.owner), null)
  assert.equal(store.bag(code, original.owner)!.until.bamboo, actual.until.bamboo)
})

test('player editor rejects invalid items, skills, quantities and blocked positions atomically', async t => {
  const { admin, player, score, store, state } = await start(t)
  const code = 'SAFE22'
  const original = score(code, player.id, 7, 8, true)
  const read = { action: 'player', code, id: player.id }
  const { version, bag } = await admin(read)
  const edit = { ...read, action: 'updatePlayer', version, bag, position: [125, 0, 330] }
  const progress = bag.progress
  const skills = bag.skills
  for (const invalid of [
    { progress: { ...progress, roundDug: 8 } }, { progress: { ...progress, mastery: [1] } },
    { progress: { ...progress, tool: 1 } }, { progress: { ...progress, tool: 999 } },
    { skills: { ...skills, power: 31 } }, { skills: { ...skills, forms: { ...skills.forms, tide: 2 } } },
    { skills: { ...skills, charged: 1 } }, { counts: { oil: -1 } }, { counts: { wind: 1.5 } },
    { counts: { fake: 3 } }, { counts: { constructor: 4 } }, { counts: { oil: 2 }, armed: 'oil' },
    { charges: { giant: 10 } }, { charges: { jade: 1 } }, { choices: -1 }, { misses: 5 },
    { quick: ['shuttle', null, null] }, { counts: { oil: 2 }, quick: ['oil', 'oil', null] },
    { counts: { oil: 1 }, equipped: ['oil', null] }, { counts: { jade: 1 }, quick: [null, 'jade', null] },
  ]) await admin({ ...edit, bag: { ...bag, ...invalid } }, 400)
  for (const position of [[160, 0], [null, 0, 330], [1, -1, 330], [500, 0, 330], [160, 0, 160]])
    await admin({ ...edit, position }, 400)
  for (const invalid of [{ seconds: 86401 }, { seconds: -1 }, { seconds: 1.5 },
    { item: 'recall' }, { item: 'seal' }, { item: 'constructor' }])
    await admin({ ...read, action: 'effect', item: 'infinite', seconds: 30, ...invalid }, 400)
  assert.deepEqual(store.bag(code, original.owner), original)
  assert.equal(store.position(code, original.owner), null)
  await admin(edit)
  store.save(code, { ...state, dug: state.total })
  assert(store.nextMountain(code, 1, store.load(code)!.terrain))
  assert.equal(store.position(code, original.owner), null)
  await admin(edit, 409)
})
