import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { WebSocket } from 'ws'
import { createGame } from '../server/app.ts'
import { receive } from '../shared/net.ts'
import { register } from './helpers/accounts.ts'

test('HTTP and WebSocket share account identity, session revocation and admin restrictions', { timeout: 20_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-access-'))
  const game = createGame(dir)
  t.after(async () => {
    await game.close()
    rmSync(dir, { recursive: true, force: true })
  })
  game.server.listen(0, '127.0.0.1')
  await once(game.server, 'listening')
  const addr = game.server.address()
  assert(addr && typeof addr !== 'string')
  const host = '127.0.0.1:' + addr.port
  const site = 'http://' + host
  const foreign = 'https://other.example'
  const socket = (cookie = '', origin = site) => new WebSocket('ws://' + host + '/ws', { origin, headers: { cookie } })
  async function post(route: string, body: object, cookie = '', status = 200, origin = site) {
    const response = await fetch(site + '/api/' + route, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, cookie },
      body: JSON.stringify(body),
    })
    const value = await response.json()
    assert.equal(response.status, status, value.error)
    return response.headers.get('set-cookie')?.split(';')[0] ?? ''
  }
  async function enter(cookie: string, code = '', spoof: object = {}) {
    const ws = socket(cookie)
    ws.binaryType = 'arraybuffer'
    await once(ws, 'open')
    const message = once(ws, 'message')
    ws.send(JSON.stringify({ t: 'join', code, ...spoof }))
    const [raw, binary] = await message
    assert(binary, raw.toString())
    const event = receive(raw)
    assert.equal(event.t, 'welcome')
    return { ws, code: event.code, owner: event.bag.owner, name: event.players.find(p => p.id === event.id)!.name }
  }

  const list = { action: 'list' }
  await post('saves', list, '', 401)
  await assert.rejects(once(socket(), 'open'), /401/)
  const admin = await register(host, '管理者')
  const player = await register(host, '开山人')
  const disable = { action: 'disable', id: player.id, disabled: true }
  await post('admin', disable, '', 401)
  await post('admin', { ...disable, admin: true }, player.cookie, 403)
  await post('admin', { action: 'accounts' }, admin.cookie)
  await post('admin', { ...disable, id: admin.id }, admin.cookie, 403)
  await post('admin', disable, admin.cookie, 403, foreign)
  await post('auth', { action: 'logout' }, player.cookie, 403, foreign)
  await assert.rejects(once(socket(player.cookie, foreign), 'open'), /403/)

  // A stale tab must not silently operate on a different account's cookie.
  const stale = await fetch(site + '/api/saves', {
    method: 'POST',
    headers: {
      'content-type': 'application/json', origin: site, cookie: admin.cookie, 'x-yugong-account': String(player.id),
    },
    body: JSON.stringify(list),
  })
  assert.equal(stale.status, 401)
  const mismatch = socket(admin.cookie)
  await once(mismatch, 'open')
  mismatch.send(JSON.stringify({ t: 'join', code: '', accountId: player.id }))
  assert.equal((await once(mismatch, 'close'))[0], 4003)
  assert.equal(game.lobby.rooms.size, 0)

  // Different devices must still share the same bag if they send conflicting legacy credentials.
  const login = { action: 'login', username: player.username, password: 'test-password' }
  const otherCookie = await post('auth', login)
  assert(otherCookie && otherCookie !== player.cookie)
  const first = await enter(player.cookie, '', { name: admin.username, key: '1'.repeat(32), playerKey: '1'.repeat(32) })
  const other = await enter(otherCookie, first.code, { name: '冒名', key: '2'.repeat(32), playerKey: '2'.repeat(32) })
  assert.equal(first.name, player.username)
  assert.equal(other.name, player.username)
  assert.equal(first.owner, other.owner)

  const unjoined = socket(player.cookie)
  await once(unjoined, 'open')
  const logout = Promise.all([once(first.ws, 'close'), once(unjoined, 'close')])
  await post('auth', { action: 'logout' }, player.cookie)
  for (const [code] of await logout) assert.equal(code, 4003)
  await post('saves', list, player.cookie, 401)
  assert.equal(other.ws.readyState, WebSocket.OPEN)
  await post('saves', list, otherCookie)

  const thirdCookie = await post('auth', login)
  const third = await enter(thirdCookie, first.code)
  const sessions = Promise.all([once(other.ws, 'close'), once(third.ws, 'close')])
  const change = { action: 'password', currentPassword: login.password, password: 'replacement-password' }
  const renewed = await post('auth', change, otherCookie)
  for (const [code] of await sessions) assert.equal(code, 4003)
  for (const cookie of [otherCookie, thirdCookie]) await post('saves', list, cookie, 401)
  await post('auth', login, '', 401)

  const resumed = await enter(renewed, first.code)
  assert.equal(resumed.owner, first.owner)
  const stopped = once(resumed.ws, 'close')
  await post('admin', disable, admin.cookie)
  assert.equal((await stopped)[0], 4003)
  await post('saves', list, renewed, 401)
  await assert.rejects(once(socket(renewed), 'open'), /401/)
  await post('auth', { ...login, password: change.password }, '', 403)
  await post('admin', { ...disable, disabled: false }, admin.cookie)
  await post('saves', list, renewed, 401)
  assert(await post('auth', { ...login, password: change.password }))
})

test('a fresh account server ignores a pre-account database in its data directory', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-new-database-'))
  const old = join(dir, 'yugong.sqlite')
  writeFileSync(old, 'old file, never opened as a database')
  const app = createGame(dir)
  t.after(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const db = app.lobby.store.db
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM accounts').get()?.n, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rooms').get()?.n, 0)
  assert.equal(readFileSync(old, 'utf8'), 'old file, never opened as a database')
})
