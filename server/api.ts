import type { IncomingMessage, ServerResponse } from 'node:http'
import { ApiError, type Auth } from './auth.ts'
import type { Lobby } from './game.ts'
import { leaderboard, photos, saves } from './saves.ts'
import { admin } from './admin.ts'

export function sameOrigin(req: IncomingMessage) {
  const { origin, host } = req.headers
  const site = req.headers['sec-fetch-site']
  return !!host && (!site || site === 'same-origin') &&
    (!origin || origin === 'http://' + host || origin === 'https://' + host)
}

async function readBody(req: IncomingMessage) {
  if (req.method !== 'POST') throw new ApiError(405, '请求方式无效')
  if (!sameOrigin(req)) throw new ApiError(403, '不允许跨站操作')
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new ApiError(415, '请求格式无效')

  const limit = req.url === '/api/photos' ? 1024 * 1024 : req.url === '/api/admin' ? 8192 : 2048
  let length = 0
  const chunks: Buffer[] = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > limit) {
      req.resume()
      throw new ApiError(413, '请求过大')
    }
    chunks.push(chunk)
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ApiError(400, '请求格式无效')
  return data
}

export async function serveApi(req: IncomingMessage, res: ServerResponse, lobby: Lobby, auth: Auth) {
  function reply(status: number, body: object) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff' })
    res.end(JSON.stringify(body))
  }
  try {
    const data = await readBody(req)
    const expected = req.headers['x-yugong-account']
    const user = auth.user(req)
    if (expected && expected !== String(user?.id)) throw new ApiError(401, '登录账号已变更')
    if (req.url === '/api/auth') return reply(200, await auth.handle(req, res, data))
    if (!user) throw new ApiError(401, '请先登录')
    if (req.url === '/api/saves') return reply(200, saves(lobby, user, data))
    if (req.url === '/api/leaderboard') {
      auth.expireBans()
      return reply(200, leaderboard(lobby.store.db, user))
    }
    if (req.url === '/api/photos') return reply(200, photos(lobby.store.db, user, data))
    if (req.url === '/api/admin') {
      if (!user.admin) throw new ApiError(403, '需要管理员权限')
      return reply(200, admin(lobby, auth, data))
    }
    throw new ApiError(404, '接口不存在')
  } catch (err) {
    if (err instanceof ApiError) return reply(err.status, { error: err.message })
    if (err instanceof SyntaxError) return reply(400, { error: '请求格式无效' })
    reply(500, { error: '服务暂时不可用，请稍后重试' })
  }
}
