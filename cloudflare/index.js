import videos from '../dist-cf/videos.json' with { type: 'json' }
import { serveVideo } from './video.js'

const error = (status, error) => Response.json({ error }, {
  status, headers: { 'Cache-Control': 'no-store' },
})

async function proxy(request, url, env) {
  const origin = request.headers.get('Origin')
  const site = request.headers.get('Sec-Fetch-Site')
  const socket = url.pathname === '/ws'
  // The origin may share a reverse proxy with other applications. Only forward game paths.
  if (!socket && !/^\/api\/[a-z]+$/.test(url.pathname)) return error(404, '接口不存在')
  if (socket !== (request.headers.get('Upgrade')?.toLowerCase() === 'websocket'))
    return error(400, '无效的连接方式')
  if (socket || request.method !== 'GET') {
    if (origin !== url.origin || (site && site !== 'same-origin')) return error(403, '不允许跨站操作')
  }
  if (!env.ORIGIN_SECRET || !URL.canParse(env.ORIGIN_URL)) return error(503, '游戏服务尚未配置')
  const target = new URL(env.ORIGIN_URL)
  const loopback = target.hostname === '127.0.0.1' || target.hostname === 'localhost'
  if ((target.protocol !== 'https:' && !(loopback && target.protocol === 'http:')) ||
      target.origin === url.origin || target.search || target.hash ||
      target.username || target.password) return error(503, '游戏服务地址无效')

  // Copy the path onto the configured host. Never resolve user input as a new destination.
  target.pathname = target.pathname.replace(/\/$/, '') + url.pathname
  target.search = url.search
  const headers = new Headers(request.headers)
  headers.delete('Host')
  headers.delete('X-Forwarded-For')
  headers.set('X-Yugong-Secret', env.ORIGIN_SECRET)
  headers.set('X-Yugong-IP', request.headers.get('CF-Connecting-IP') || '')
  if (origin) headers.set('Origin', target.origin)
  try {
    // Returning the upgrade response directly keeps the WebSocket binary stream intact.
    const result = await fetch(target, { method: request.method, headers, body: request.body, redirect: 'manual' })
    if (result.status >= 300 && result.status < 400) return error(502, '游戏服务地址发生重定向')
    return result
  } catch {
    return error(502, '暂时无法连接游戏服务')
  }
}

export default {
  fetch(request, env) {
    const url = new URL(request.url)
    const path = url.pathname
    if (path === '/ws' || path.startsWith('/api/')) return proxy(request, url, env)
    if (path === '/admin' || path === '/admin/') return env.ASSETS.fetch(new URL('/', url))
    if (videos[path]) return serveVideo(request, env.ASSETS, videos[path])
    return new Response(null, { status: 404 })
  },
}
