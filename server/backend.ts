import { randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import type { IncomingMessage } from 'node:http'
import { isIP } from 'node:net'
import { createRooms, serveRooms } from './app.ts'
import { start } from './start.ts'

const secret = process.env.ORIGIN_SECRET || ''
if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error('请使用 openssl rand -hex 32 生成 ORIGIN_SECRET')
const key = Buffer.from(secret)
function allow(req: IncomingMessage) {
  if (req.url === '/api/health' && req.method === 'GET' && !req.headers.upgrade && !req.headers['x-yugong-secret'])
    return true // Local container health check
  if (req.headers.upgrade ? req.url !== '/ws' : !req.url?.startsWith('/api/')) return false
  const value = Buffer.from(String(req.headers['x-yugong-secret'] || ''))
  if (value.length !== key.length || !timingSafeEqual(key, value)) return false
  delete req.headers['x-yugong-secret']
  // Trust only the IP set by the authenticated Worker, even behind another reverse proxy.
  const ip = req.headers['x-yugong-ip']
  delete req.headers['x-forwarded-for']
  if (typeof ip === 'string' && isIP(ip)) req.headers['x-forwarded-for'] = ip
  return true
}

const rooms = createRooms(process.env.DATA_DIR || './data')
const app = serveRooms(rooms, allow)
const initialized = !!app.lobby.store.db.prepare('SELECT 1 FROM accounts LIMIT 1').get()
if (process.argv[2] === '--init-admin') {
  try {
    if (initialized) throw new Error('已有账号，不能再次初始化管理员')
    const username = process.argv[3]?.trim()
    if (!username) throw new Error('请在 --init-admin 后指定管理员用户名')
    // Use the normal registration transaction on a temporary loopback-only listener.
    app.server.listen(0, '127.0.0.1')
    await once(app.server, 'listening')
    const address = app.server.address()
    if (!address || typeof address === 'string') throw new Error('无法初始化游戏服务')
    const password = randomBytes(18).toString('base64url')
    const response = await fetch('http://127.0.0.1:' + address.port + '/api/auth', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Yugong-Secret': secret },
      body: JSON.stringify({ action: 'register', username, password }),
    })
    const data = await response.json()
    if (!response.ok || !data.user?.admin) throw new Error(data.error || '初始化失败')
    console.log('管理员 %s\n临时密码 %s\n找回码 %s\n请保存找回码，首次登录后修改密码。', username, password, data.recoveryCode)
  } finally {
    await app.close()
  }
} else if (!initialized && !/^[a-f0-9]{64}$/.test(process.env.FIRST_ADMIN_SHA256 || '')) {
  await app.close()
  throw new Error('请先运行 npm run start:backend -- --init-admin 用户名')
} else {
  start(app, process.env.HOST || '127.0.0.1')
}
