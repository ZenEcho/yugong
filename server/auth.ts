import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type Row = Record<string, SQLOutputValue>
export type User = { id: number; username: string; admin: boolean; gameKey: string }
const profile = (row: Row | User) => ({ id: Number(row.id), username: String(row.username), admin: !!row.admin })
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const random = (bytes: number) => randomBytes(bytes).toString('hex')
const recovery = () => random(16).toUpperCase().match(/.{8}/g)!.join('-')
const recoveryHash = (code: string) => digest(code.replace(/[-\s]/g, '').toUpperCase())
const sessionSeconds = 30 * 24 * 60 * 60

function clientIp(req: IncomingMessage) {
  // Only the last hop is trusted. Never fall back to earlier, client-supplied entries.
  const forwarded = req.headers['x-forwarded-for']
  const last = process.env.TRUST_PROXY === '1' && typeof forwarded === 'string'
    ? forwarded.slice(forwarded.lastIndexOf(',') + 1).trim() : ''
  const ip = last.length <= 64 && isIP(last) ? last : req.socket.remoteAddress
  return ip?.replace(/^::ffff:(?=\d+\.)/i, '') || null
}

function header(value: string | string[] | undefined, limit: number) {
  return typeof value === 'string' ? value.trim().slice(0, limit) || null : null
}

function nameOf(input: unknown) {
  const name = typeof input === 'string' ? input.normalize('NFKC').trim() : ''
  if (!/^[\p{Script=Han}a-zA-Z0-9_-]{2,12}$/u.test(name))
    throw new ApiError(400, '用户名需为 2 至 12 个汉字、英文字母、数字、下划线或短横线')
  return name
}

function passwordOf(value: unknown) {
  if (typeof value !== 'string' || Array.from(value).length < 8 || value.length > 128 || !value.trim())
    throw new ApiError(400, '密码需为 8 至 128 个字符')
  return value
}

// Keep the game loop responsive and bound the memory occupied by concurrent hashes.
let pending = 0
async function derive(password: string, salt = random(16)) {
  if (pending >= 8) throw new ApiError(429, '登录服务繁忙，请稍后再试')
  pending++
  try {
    const key = await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 },
        (err, bytes) => err ? reject(err) : resolve(bytes))
    })
    return salt + ':' + key.toString('hex')
  } finally {
    pending--
  }
}

async function matches(password: string, row?: Row) {
  // Use the same work factor even when the login name does not exist.
  const stored = row ? String(row.password_hash) : '0'.repeat(32) + ':' + '0'.repeat(64)
  const actual = await derive(password, stored.split(':')[0])
  return timingSafeEqual(Buffer.from(stored), Buffer.from(actual))
}

export class Auth {
  readonly db: DatabaseSync
  private disconnect: (id: number, tokenHash?: string) => void
  private cookieName: string
  private attempts = new Map<string, { count: number; until: number }>()

  constructor(db: DatabaseSync, disconnect: (id: number, tokenHash?: string) => void, cookieName = 'yugong_session') {
    this.db = db
    this.disconnect = disconnect
    this.cookieName = cookieName
    db.exec(`
      CREATE TABLE IF NOT EXISTS accounts(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL COLLATE NOCASE UNIQUE,
        password_hash TEXT NOT NULL, recovery_hash TEXT NOT NULL UNIQUE,
        game_key TEXT NOT NULL UNIQUE,
        admin INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions(
        token_hash TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS session_account ON sessions(account_id);
      CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_at);
    `)
    db.exec('BEGIN IMMEDIATE')
    try {
      // Leave unknown details null for registrations predating these fields.
      const columns = new Set(db.prepare('PRAGMA table_info(accounts)').all().map(row => row.name))
      const extra = {
        registration_ip: 'TEXT', registration_agent: 'TEXT', registration_language: 'TEXT', registration_platform: 'TEXT',
        last_login_at: 'INTEGER', last_login_ip: 'TEXT', last_login_agent: 'TEXT',
        ban_reason: 'TEXT', banned_until: 'INTEGER',
      }
      for (const [name, type] of Object.entries(extra))
        if (!columns.has(name)) db.exec('ALTER TABLE accounts ADD COLUMN ' + name + ' ' + type)
      db.exec('CREATE INDEX IF NOT EXISTS ban_expiry ON accounts(banned_until) WHERE disabled=1')
      this.expireBans()
      // An existing server may have registrations but no administrator yet.
      // Grant only the original account, and require fresh credentials for the new role.
      const first = db.prepare(`
        UPDATE accounts SET admin=1
        WHERE id=(SELECT MIN(id) FROM accounts) AND disabled=0
          AND NOT EXISTS (SELECT 1 FROM accounts WHERE admin=1)
        RETURNING id
      `).get()
      if (first) db.prepare('DELETE FROM sessions WHERE account_id=?').run(first.id)
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }

  expireBans() {
    this.db.prepare(`
      UPDATE accounts SET disabled=0, ban_reason=NULL, banned_until=NULL
      WHERE disabled=1 AND banned_until<=?
    `).run(Date.now())
  }

  private limit(key: string, max: number) {
    const now = Date.now()
    const entry = this.attempts.get(key)
    if (entry && entry.until > now) {
      if (++entry.count > max) throw new ApiError(429, '操作过于频繁，请稍后再试')
      return
    }
    if (this.attempts.size >= 4096) {
      for (const [id, row] of this.attempts) if (row.until <= now) this.attempts.delete(id)
      if (this.attempts.size >= 4096) throw new ApiError(429, '登录服务繁忙，请稍后再试')
    }
    this.attempts.set(key, { count: 1, until: now + 60_000 })
  }

  tokenHash(req: IncomingMessage) {
    const prefix = this.cookieName + '='
    for (const part of req.headers.cookie?.split(';') ?? []) {
      const cookie = part.trim()
      if (cookie.startsWith(prefix)) {
        const token = cookie.slice(prefix.length)
        if (/^[a-f0-9]{64}$/.test(token)) return digest(token)
      }
    }
  }

  private cookie(req: IncomingMessage, res: ServerResponse, value: string) {
    const secure = req.headers.origin?.startsWith('https://') || req.headers['x-forwarded-proto'] === 'https'
    res.setHeader('Set-Cookie', this.cookieName + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
      (value ? sessionSeconds : 0) + (secure ? '; Secure' : ''))
  }

  user(req: IncomingMessage): User | undefined {
    const hash = this.tokenHash(req)
    if (!hash) return
    const row = this.db.prepare(`
      SELECT id, username, admin, game_key FROM accounts JOIN sessions ON account_id=id
      WHERE token_hash=? AND expires_at>? AND disabled=0
    `).get(hash, Date.now())
    if (row) return { ...profile(row), gameKey: String(row.game_key) }
  }

  expires(req: IncomingMessage) {
    const hash = this.tokenHash(req)
    return hash ? Number(this.db.prepare('SELECT expires_at FROM sessions WHERE token_hash=?').get(hash)?.expires_at ?? 0) : 0
  }

  revoke(id: number) {
    this.db.prepare('DELETE FROM sessions WHERE account_id=?').run(id)
    this.disconnect(id)
  }

  rename(id: number, username: unknown) {
    const name = nameOf(username)
    const changed = this.db.prepare('UPDATE OR IGNORE accounts SET username=? WHERE id=?').run(name, id)
    if (!changed.changes) {
      if (!this.db.prepare('SELECT 1 FROM accounts WHERE id=?').get(id)) throw new ApiError(404, '账号不存在')
      throw new ApiError(409, '用户名已被使用')
    }
  }

  // No await inside this transaction. Recheck the credential before issuing a
  // token in case it was changed or disabled while scrypt was running.
  private signIn(req: IncomingMessage, res: ServerResponse, update: () => Row, revokeAll = false) {
    const token = random(32)
    const oldHash = this.tokenHash(req)
    let old: Row | undefined
    let user
    this.db.exec('BEGIN IMMEDIATE')
    try {
      user = profile(update())
      if (revokeAll) this.db.prepare('DELETE FROM sessions WHERE account_id=?').run(user.id)
      if (oldHash) old = this.db.prepare('DELETE FROM sessions WHERE token_hash=? RETURNING account_id').get(oldHash)
      this.db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(Date.now())
      this.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(token), user.id, Date.now() + sessionSeconds * 1000)
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
    if (old) this.disconnect(Number(old.account_id), oldHash)
    if (revokeAll) this.disconnect(user.id)
    this.cookie(req, res, token)
    return user
  }

  async handle(req: IncomingMessage, res: ServerResponse, data: Record<string, unknown>): Promise<object> {
    const { action, username, password } = data
    const current = this.user(req)
    if (action === 'session') return { user: current ? profile(current) : null }
    if (action === 'logout') {
      const hash = this.tokenHash(req)
      if (hash) {
        this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash)
        if (current) this.disconnect(current.id, hash)
      }
      this.cookie(req, res, '')
      return { user: null }
    }

    const ip = clientIp(req)
    const agent = header(req.headers['user-agent'], 512)
    const peer = ip ?? 'local'
    this.limit('ip:' + peer, 60)
    if (action === 'register') {
      const name = nameOf(username)
      const secret = passwordOf(password)
      const firstAdmin = process.env.FIRST_ADMIN_SHA256
      if (firstAdmin && !this.db.prepare('SELECT 1 FROM accounts LIMIT 1').get()) {
        if (typeof data.setupKey !== 'string' || digest(data.setupKey) !== firstAdmin)
          throw new ApiError(403, '请先通过管理员专用链接完成首次注册')
      }
      this.limit('register:' + peer, 15)
      const hash = await derive(secret)
      const recoveryCode = recovery()
      const user = this.signIn(req, res, () => {
        // Only one request can consume the setup link, including concurrent registrations.
        if (data.setupKey !== undefined && (!firstAdmin || this.db.prepare('SELECT 1 FROM accounts LIMIT 1').get()))
          throw new ApiError(409, '首次注册链接已失效')
        // The check runs inside signIn's write transaction, after password hashing.
        const row = this.db.prepare(`
          INSERT INTO accounts(username,password_hash,recovery_hash,game_key,created_at,admin,
            registration_ip,registration_agent,registration_language,registration_platform,
            last_login_at,last_login_ip,last_login_agent)
          VALUES($name,$hash,$recovery,$key,$now,NOT EXISTS (SELECT 1 FROM accounts),
            $ip,$agent,$language,$platform,$now,$ip,$agent)
          ON CONFLICT(username) DO NOTHING RETURNING id,username,admin
        `).get({
          name, hash, recovery: recoveryHash(recoveryCode), key: random(16), now: Date.now(), ip, agent,
          language: header(req.headers['accept-language'], 128),
          platform: header(req.headers['sec-ch-ua-platform'], 64)?.replace(/^"|"$/g, '') || null,
        })
        if (!row) throw new ApiError(409, '用户名已被使用')
        return row
      })
      return { user, recoveryCode }
    }
    if (action === 'login') {
      const name = nameOf(username)
      const key = 'login:' + name.toLowerCase()
      this.limit(key, 10)
      const row = this.db.prepare('SELECT id,password_hash FROM accounts WHERE username=?').get(name)
      const valid = await matches(passwordOf(password), row)
      if (!row || !valid) throw new ApiError(401, '用户名或密码错误')
      const user = this.signIn(req, res, () => {
        this.expireBans()
        const fresh = this.db.prepare(`
          SELECT id,username,admin,disabled,ban_reason,banned_until FROM accounts
          WHERE id=? AND username=? AND password_hash=?
        `).get(row.id, name, row.password_hash)
        if (!fresh) throw new ApiError(401, '用户名或密码错误')
        if (fresh.disabled) {
          const until = fresh.banned_until
            ? '至北京时间 ' + new Date(Number(fresh.banned_until)).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
            : ''
          throw new ApiError(403, '账号已停用' + until + (fresh.ban_reason ? ' · ' + fresh.ban_reason : ''))
        }
        this.db.prepare('UPDATE accounts SET last_login_at=?,last_login_ip=?,last_login_agent=? WHERE id=?')
          .run(Date.now(), ip, agent, fresh.id)
        return fresh
      })
      this.attempts.delete(key)
      return { user }
    }
    if (action === 'recover') {
      const code = typeof data.recoveryCode === 'string' ? data.recoveryCode : ''
      const old = recoveryHash(code)
      const secret = passwordOf(password)
      this.limit('recover:' + peer, 15)
      const invalid = new ApiError(400, '找回码无效或已失效')
      this.expireBans()
      if (!this.db.prepare('SELECT 1 FROM accounts WHERE recovery_hash=? AND disabled=0').get(old)) throw invalid
      const hash = await derive(secret)
      const recoveryCode = recovery()
      const user = this.signIn(req, res, () => {
        const row = this.db.prepare(`
          UPDATE accounts SET password_hash=?,recovery_hash=?,last_login_at=?,last_login_ip=?,last_login_agent=?
          WHERE recovery_hash=? AND disabled=0
          RETURNING id,username,admin
        `).get(hash, recoveryHash(recoveryCode), Date.now(), ip, agent, old)
        if (!row) throw invalid
        return row
      }, true)
      return { user, recoveryCode }
    }
    if (action !== 'rename' && action !== 'reissue' && action !== 'password') throw new ApiError(400, '操作无效')
    const expired = new ApiError(401, '登录已失效，请重新登录')
    if (!current) throw expired
    const row = this.db.prepare('SELECT password_hash,recovery_hash FROM accounts WHERE id=?').get(current.id)!
    this.limit('change:' + current.id, 10)
    const secret = passwordOf(action === 'password' ? data.currentPassword : password)
    if (!await matches(secret, row)) throw new ApiError(400, '当前密码错误')
    if (action === 'password') {
      const hash = await derive(passwordOf(password))
      const user = this.signIn(req, res, () => {
        if (this.user(req)?.id !== current.id) throw expired
        const fresh = this.db.prepare(`
          UPDATE accounts SET password_hash=? WHERE id=? AND password_hash=? RETURNING id,username,admin
        `).get(hash, current.id, row.password_hash)
        if (!fresh) throw expired
        return fresh
      }, true)
      return { user }
    }
    if (this.user(req)?.id !== current.id) throw expired
    if (action === 'rename') {
      this.rename(current.id, username)
      return { user: profile(this.user(req)!) }
    }
    const recoveryCode = recovery()
    const changed = this.db.prepare('UPDATE accounts SET recovery_hash=? WHERE id=? AND recovery_hash=?')
      .run(recoveryHash(recoveryCode), current.id, row.recovery_hash)
    if (!changed.changes) throw new ApiError(409, '找回码已更新')
    return { user: profile(this.user(req)!), recoveryCode }
  }
}
