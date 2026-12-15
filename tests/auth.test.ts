import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { ApiError, Auth } from '../server/auth.ts'

function setup(t: TestContext, path = ':memory:') {
  const db = new DatabaseSync(path)
  t.after(() => { if (db.isOpen) db.close() })
  const kicked: [number, string?][] = []
  const auth = new Auth(db, (id, hash) => kicked.push([id, hash]))
  function request(cookie: string) {
    const req = new IncomingMessage(new Socket())
    req.headers.origin = 'https://game.example'
    req.headers.cookie = cookie
    return req
  }
  async function call(body: object, cookie = '') {
    const req = request(cookie)
    const res = new ServerResponse(req)
    const value = await auth.handle(req, res, { ...body }) as {
      user: { id: number; username: string; admin: boolean } | null
      recoveryCode?: string
    }
    const header = String(res.getHeader('Set-Cookie') ?? '')
    return { ...value, header, cookie: header.split(';')[0] }
  }
  return { db, request, auth, kicked, call }
}

const password = 'test-password'
const register = { action: 'register', username: '云海_A', password }
const login = { ...register, action: 'login', username: '云海_a' }
const session = { action: 'session' }
const status = (code: number) => (error: unknown) => error instanceof ApiError && error.status === code

function dataDir(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-auth-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('backend initialization requires an explicit admin name', t => {
  const dir = dataDir(t)
  const result = spawnSync(process.execPath, ['server/backend.ts', '--init-admin'], {
    env: { ...process.env, DATA_DIR: dir, ORIGIN_SECRET: randomBytes(32).toString('hex') },
    encoding: 'utf8',
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /请在 --init-admin 后指定管理员用户名/)
  const db = new DatabaseSync(join(dir, 'accounts.sqlite'), { readOnly: true })
  t.after(() => db.close())
  assert.equal(db.prepare('SELECT count(*) AS n FROM accounts').get()!.n, 0)
})

test('a protected empty database requires the setup link exactly once', async t => {
  const previous = process.env.FIRST_ADMIN_SHA256
  t.after(() => {
    if (previous === undefined) delete process.env.FIRST_ADMIN_SHA256
    else process.env.FIRST_ADMIN_SHA256 = previous
  })
  const setupKey = randomBytes(32).toString('hex')
  process.env.FIRST_ADMIN_SHA256 = createHash('sha256').update(setupKey).digest('hex')
  const { call, db } = setup(t)
  await assert.rejects(call(register), status(403))
  await assert.rejects(call({ ...register, setupKey: 'bad' }), status(403))
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM accounts').get()!.n, 0)
  const attempts = await Promise.allSettled(['青山', '云岫'].map(username => call({ ...register, username, setupKey })))
  assert.equal(attempts.filter(a => a.status === 'fulfilled' && a.value.user?.admin).length, 1)
  assert.equal(attempts.filter(a => a.status === 'rejected' && status(409)(a.reason)).length, 1)
  await assert.rejects(call({ ...register, setupKey }), status(409))
  assert.equal((await call(register)).user!.admin, false)
})

test('only the first committed registration receives admin, even under concurrent sign-ups and restart', async t => {
  const path = join(dataDir(t), 'accounts.sqlite')
  const { db, call } = setup(t, path)
  db.exec("CREATE TRIGGER refuse BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'full'); END")
  await assert.rejects(call(register), /full/)
  db.exec('DROP TRIGGER refuse')
  assert.equal(db.prepare('SELECT count(*) AS n FROM accounts').get()!.n, 0)

  const users = await Promise.all(['青山', '云岫', '星海'].map(username => call({ ...register, username })))
  // Password derivation may finish out of order. SQLite assigns ids in commit order.
  users.sort((a, b) => a.user!.id - b.user!.id)
  assert.deepEqual(users.map(x => x.user!.admin), [true, false, false])
  db.close()
  const restarted = setup(t, path)
  for (const { user, cookie } of users) assert.deepEqual((await restarted.call(session, cookie)).user, user)
  assert.equal((await restarted.call({ ...register, admin: true })).user!.admin, false)
})

test('startup grants a missing admin role to the enabled first account and revokes only its old sessions', async t => {
  const path = join(dataDir(t), 'accounts.sqlite')
  const { db, call } = setup(t, path)
  const first = await call(register)
  const anotherDevice = await call(login)
  const other = await call({ ...register, username: '山石' })
  db.exec('UPDATE accounts SET admin=0')
  db.close()

  const restarted = setup(t, path)
  for (const previous of [first, anotherDevice])
    assert.equal((await restarted.call(session, previous.cookie)).user, null)
  assert.deepEqual((await restarted.call(session, other.cookie)).user, other.user)
  const elevated = await restarted.call(login)
  assert.deepEqual(elevated.user, { ...first.user, admin: true })
  restarted.db.close()
  assert.deepEqual((await setup(t, path).call(session, elevated.cookie)).user, elevated.user)
})

test('a disabled first account never passes admin to the next player or a new signup', async t => {
  const path = join(dataDir(t), 'accounts.sqlite')
  const { db, call } = setup(t, path)
  const first = await call(register)
  const other = await call({ ...register, username: '山石' })
  db.prepare('UPDATE accounts SET admin=0,disabled=1 WHERE id=?').run(first.user!.id)
  db.close()

  const restarted = setup(t, path)
  assert.deepEqual((await restarted.call(session, other.cookie)).user, other.user)
  assert.equal((await restarted.call({ ...register, username: '新来者', admin: true })).user!.admin, false)
  assert.equal(restarted.db.prepare('SELECT count(*) AS n FROM accounts WHERE admin=1').get()!.n, 0)
})

test('unique normalized names, salted passwords and server-owned identities survive login and rename', async (t) => {
  const { db, auth, request, call, kicked } = setup(t)
  assert.equal((await call(session)).user, null)
  for (const username of ['山', '<hi>', 'a b', '木'.repeat(13), null, 5])
    await assert.rejects(call({ ...register, username }), status(400))
  for (const password of ['1234567', ' '.repeat(8), null, 'x'.repeat(129)])
    await assert.rejects(call({ ...register, password }), status(400))
  const a = await call({ ...register, admin: false, username: '  云海_Ａ ' })
  assert.deepEqual(a.user, { id: 1, username: '云海_A', admin: true })
  assert.match(a.recoveryCode!, /^[0-9A-F]{8}(-[0-9A-F]{8}){3}$/)
  for (const attr of ['HttpOnly', 'SameSite=Strict', 'Secure', 'Path=/', 'Max-Age=2592000'])
    assert(a.header.includes(attr))
  const b = await call({ ...register, username: '愚公', admin: true })
  assert.deepEqual(b.user, { id: 2, username: '愚公', admin: false })
  const rows = db.prepare('SELECT * FROM accounts ORDER BY id').all()
  assert.notEqual(rows[0].password_hash, rows[1].password_hash)
  assert(!JSON.stringify(rows).includes(password))
  assert(!JSON.stringify(rows).includes(a.recoveryCode!))
  assert(!JSON.stringify(db.prepare('SELECT * FROM sessions').all()).includes(a.cookie.split('=')[1]))
  await assert.rejects(call({ ...register, username: '云海_a' }), status(409))
  await assert.rejects(call({ ...login, password: 'incorrect' }), status(401))
  await assert.rejects(call({ ...login, username: '未知' }), status(401))
  const other = await call(login)
  assert.deepEqual(other.user, a.user)
  assert(!other.recoveryCode)
  assert.notEqual(other.cookie, a.cookie)
  const rename = { action: 'rename', password, username: '青松' }
  await assert.rejects(call(rename), status(401))
  await assert.rejects(call({ ...rename, password: 'incorrect' }, a.cookie), status(400))
  await assert.rejects(call({ ...rename, username: '愚公' }, a.cookie), status(409))
  assert.equal((await call(rename, a.cookie)).user!.username, '青松')
  assert.equal((await call(session, other.cookie)).user!.username, '青松')
  const req = request('extra=unused; ' + other.cookie)
  assert.equal(auth.user(req)!.gameKey, rows[0].game_key)
  assert(auth.expires(req) > Date.now())
  const hash = auth.tokenHash(req)
  const logout = await call({ action: 'logout' }, other.cookie)
  assert.match(logout.header, /Max-Age=0/)
  assert.deepEqual(kicked, [[1, hash]])
  assert.equal((await call(session, other.cookie)).user, null)
  assert.equal((await call(session, a.cookie)).user!.id, 1)
  assert.equal((await call(session, b.cookie)).user!.id, 2)
  db.prepare('UPDATE sessions SET expires_at=0 WHERE account_id=1').run()
  assert.equal((await call(session, a.cookie)).user, null)
  assert.equal(auth.expires(request(a.cookie)), 0)
})

test('password change revokes other sessions, recovery rotates once and cannot be replayed', async (t) => {
  const { call, db, kicked } = setup(t)
  const a = await call(register)
  const other = await call(login)
  const change = { action: 'password', currentPassword: password, password: 'a-new-password' }
  await assert.rejects(call({ ...change, currentPassword: 'wrong-password' }, a.cookie), status(400))
  const changed = await call(change, a.cookie)
  assert.deepEqual(kicked, [[1, undefined]])
  for (const old of [a, other]) assert.equal((await call(session, old.cookie)).user, null)
  await assert.rejects(call(login), status(401))
  const reissue = await call({ action: 'reissue', password: change.password }, changed.cookie)
  const recover = { action: 'recover', password, recoveryCode: reissue.recoveryCode!.toLowerCase().replaceAll('-', ' ') }
  await assert.rejects(call({ ...recover, recoveryCode: a.recoveryCode }), status(400))
  db.exec("CREATE TRIGGER refuse BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'full'); END")
  await assert.rejects(call(recover), /full/)
  db.exec('DROP TRIGGER refuse')
  assert.deepEqual((await call(session, changed.cookie)).user, a.user)
  const results = await Promise.allSettled([call(recover), call(recover)])
  assert.equal(results.filter(r => r.status === 'rejected').length, 1)
  const result = results.find(r => r.status === 'fulfilled')!.value
  assert.deepEqual(result.user, a.user)
  assert(result.recoveryCode && result.recoveryCode !== reissue.recoveryCode)
  assert.equal((await call(session, changed.cookie)).user, null)
  assert.deepEqual((await call(session, result.cookie)).user, a.user)
  await assert.rejects(call(recover), status(400))
  assert.deepEqual((await call(login)).user, a.user)
})

test('disable, logout and throttling are enforced while asynchronous checks run', async (t) => {
  const { call, db, auth } = setup(t)
  const a = await call(register)
  const changing = call({ action: 'rename', username: '另外', password }, a.cookie)
  await call({ action: 'logout' }, a.cookie)
  await assert.rejects(changing, status(401))
  const pending = call(login)
  db.exec('UPDATE accounts SET disabled=1')
  auth.revoke(1)
  await assert.rejects(pending, status(403))
  await assert.rejects(call({ action: 'recover', recoveryCode: a.recoveryCode, password }), status(400))
  assert.equal(db.prepare('SELECT count(*) n FROM sessions').get()!.n, 0)
  for (let n = 0; n < 9; n++) await assert.rejects(call({ ...login, password: '' }), status(400))
  await assert.rejects(call(login), status(429))
})

test('local promotion adds a second admin and startup respects an existing admin who was not first', async (t) => {
  const dir = dataDir(t)
  const path = join(dir, 'accounts.sqlite')
  const { call, db } = setup(t, path)
  const first = await call({ ...register, username: '先行者' })
  const second = await call(register)
  assert.equal(second.user!.admin, false)
  execFileSync(process.execPath, ['--experimental-strip-types', 'server/promote.ts', String(second.user!.id)], {
    env: { ...process.env, DATA_DIR: dir },
  })
  assert.deepEqual((await call(session, first.cookie)).user, first.user)
  assert.equal((await call(session, second.cookie)).user, null)
  const promoted = await call(login)
  assert.deepEqual(promoted.user, { ...second.user, admin: true })

  // Simulate a pre-bootstrap database where only a later user was promoted.
  db.prepare('UPDATE accounts SET admin=0 WHERE id=?').run(first.user!.id)
  db.close()
  const restarted = setup(t, path)
  assert.deepEqual((await restarted.call(session, first.cookie)).user, { ...first.user, admin: false })
  assert.deepEqual((await restarted.call(session, promoted.cookie)).user, promoted.user)
})
