import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { WebSocket } from 'ws'
import { accountAction } from '../server/admin-accounts.ts'
import { createGame } from '../server/app.ts'
import { Auth } from '../server/auth.ts'
import { initSaves } from '../server/saves.ts'
import { register } from './helpers/accounts.ts'

const signup = { action: 'register', username: '攀山者', password: 'test-password' }
const login = { ...signup, action: 'login' }
const day = 86_400_000

async function start(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-account-details-'))
  const app = createGame(dir)
  const proxy = process.env.TRUST_PROXY
  delete process.env.TRUST_PROXY
  t.after(async () => {
    if (proxy === undefined) delete process.env.TRUST_PROXY
    else process.env.TRUST_PROXY = proxy
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const address = app.server.address()
  assert(address && typeof address !== 'string')
  const host = '127.0.0.1:' + address.port
  const origin = 'http://' + host
  const manager = await register(host, '青松')
  async function post(path: string, body: object, cookie = '', status = 200, headers: Record<string, string> = {}) {
    const res = await fetch(origin + '/api/' + path, {
      method: 'POST', headers: { origin, cookie, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
    const result = await res.json()
    assert.equal(res.status, status, result.error)
    return { ...result, cookie: res.headers.get('set-cookie')?.split(';')[0] }
  }
  const admin = (body: object, status = 200) => post('admin', body, manager.cookie, status)
  const details = async (id: number) => {
    const { cookie, ...data } = await admin({ action: 'account', id })
    return data
  }
  return { db: app.lobby.store.db, manager, admin, details, post, host, origin }
}

test('only admins see registration details, and only successful sign-ins update the latest login', async t => {
  const { post, details, admin, manager } = await start(t)
  const registered = await post('auth', { ...signup, registrationIp: 'ignored' }, '', 200, {
    'x-forwarded-for': '192.0.2.42', 'user-agent': 'Browser/1', 'accept-language': 'zh-CN,en;q=0.5',
    'sec-ch-ua-platform': '"macOS"',
  })
  const { id } = registered.user
  assert.deepEqual(registered.user, { id, username: signup.username, admin: false })
  await post('admin', { action: 'account', id }, registered.cookie, 403)
  await admin({ action: 'account', id: 0 }, 400)
  await admin({ action: 'account', id: 999 }, 404)
  for (const action of ['renameUser', 'disable', 'revoke'])
    await admin({ action, id: manager.id, username: '其他', disabled: true }, 403)
  const initial = await details(id)
  assert(Number.isSafeInteger(initial.createdAt))
  assert.deepEqual(initial, {
    id, username: signup.username, admin: false, disabled: false, createdAt: initial.createdAt,
    registrationIp: '127.0.0.1', registrationAgent: 'Browser/1', registrationLanguage: 'zh-CN,en;q=0.5',
    registrationPlatform: 'macOS', lastLoginAt: initial.createdAt, lastLoginIp: '127.0.0.1',
    lastLoginAgent: 'Browser/1', banReason: null, bannedUntil: null, saves: 0, sessions: 1,
  })
  process.env.TRUST_PROXY = '1'
  const forwarded = { 'x-forwarded-for': '198.51.100.1, 2001:db8::7', 'user-agent': 'Browser/2' }
  await post('auth', { ...login, password: 'wrong-password' }, '', 401, forwarded)
  await post('auth', { action: 'session' }, registered.cookie)
  assert.deepEqual(await details(id), initial)
  const another = await post('auth', login, '', 200, forwarded)
  const latest = await details(id)
  assert(latest.lastLoginAt >= initial.createdAt)
  assert.deepEqual(latest, {
    ...initial, lastLoginAt: latest.lastLoginAt, lastLoginIp: '2001:db8::7', lastLoginAgent: 'Browser/2', sessions: 2,
  })
  await post('auth', { action: 'recover', password: signup.password, recoveryCode: registered.recoveryCode },
    '', 200, { 'x-forwarded-for': '198.51.100.1, bad-ip', 'user-agent': 'Browser/3' })
  const reset = await details(id)
  assert.deepEqual(reset, { ...initial, lastLoginAt: reset.lastLoginAt, lastLoginAgent: 'Browser/3' })
  assert.equal((await post('auth', { action: 'session' }, another.cookie)).user, null)
})

test('revoking sessions closes every device without a ban, and temporary bans expire without reviving cookies', async t => {
  const { post, details, admin, host, origin, db, manager } = await start(t)
  const player = await post('auth', signup)
  const { id } = player.user
  const another = await post('auth', login)
  const ws = new WebSocket('ws://' + host + '/ws', { origin, headers: { cookie: player.cookie } })
  await once(ws, 'open')
  ws.send(JSON.stringify({ t: 'join', code: '' }))
  await once(ws, 'message')
  assert.equal((await details(id)).saves, 1)
  const closed = once(ws, 'close')
  await admin({ action: 'revoke', id })
  assert.equal((await closed)[0], 4003)
  assert.equal((await details(id)).sessions, 0)
  for (const cookie of [player.cookie, another.cookie]) await post('saves', { action: 'list' }, cookie, 401)

  const current = await post('auth', login)
  const ban = { action: 'disable', id, disabled: true, reason: '  恶意刷分  ', days: 1 }
  for (const value of [{ days: -1 }, { days: 1.5 }, { days: 3651 }, { reason: '山'.repeat(121) }, { disabled: 1 }])
    await admin({ ...ban, ...value }, 400)
  db.exec("CREATE TRIGGER refuse BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT,'full'); END")
  await admin(ban, 500)
  db.exec('DROP TRIGGER refuse')
  assert.equal((await details(id)).disabled, false)
  await post('saves', { action: 'list' }, current.cookie)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  await admin(ban)
  const banned = await details(id)
  assert.equal(banned.banReason, '恶意刷分')
  assert.equal(banned.bannedUntil, now + day)
  assert.equal(banned.sessions, 0)
  now += day - 1
  assert.match((await post('auth', login, '', 403)).error, /恶意刷分/)
  await post('auth', { action: 'recover', password: signup.password, recoveryCode: player.recoveryCode }, '', 400)
  now++
  assert((await post('auth', login)).cookie)
  await post('saves', { action: 'list' }, current.cookie, 401)
  const restored = await details(id)
  assert.equal(restored.disabled, false)
  assert.equal(restored.banReason, null)
  assert.equal(restored.bannedUntil, null)
  await admin(ban)
  now += day
  await post('leaderboard', {}, manager.cookie)
  assert.equal(db.prepare('SELECT disabled FROM accounts WHERE id=?').get(id)!.disabled, 0)
  await admin({ ...ban, days: 0 })
  now += 2 * day
  assert.equal((await details(id)).disabled, true)
  await admin({ action: 'disable', id, disabled: false })
  assert.equal((await details(id)).banReason, null)
  assert((await post('auth', login)).cookie)
})

test('existing registrations retain unknown metadata, and details clear an expired ban without a login', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE accounts(id INTEGER PRIMARY KEY, username TEXT, admin INTEGER, disabled INTEGER, created_at INTEGER);
      INSERT INTO accounts VALUES(1,'青松',1,0,1000),(2,'拾石',0,1,2000);
    `)
    initSaves(db)
    new Auth(db, () => {})
    const auth = new Auth(db, () => {})
    const get = () => accountAction(auth, { action: 'account', id: 2 })
    const expected = {
      id: 2, username: '拾石', admin: false, disabled: true, createdAt: 2000, saves: 0, sessions: 0,
      registrationIp: null, registrationAgent: null, registrationLanguage: null, registrationPlatform: null,
      lastLoginIp: null, lastLoginAgent: null, lastLoginAt: null, banReason: null, bannedUntil: null,
    }
    assert.deepEqual(get(), expected)
    db.exec("UPDATE accounts SET banned_until=1,ban_reason='已结束' WHERE id=2")
    assert.deepEqual(get(), { ...expected, disabled: false })
  } finally {
    db.close()
  }
})
