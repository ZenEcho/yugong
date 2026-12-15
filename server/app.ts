import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { resolve, sep, extname } from 'node:path'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import type { GameInput } from '../shared/net.ts'
import { byteRange } from '../shared/byte-range.ts'
import { makeTerrain } from '../shared/terrain.ts'
import { Store } from './store.ts'
import { Lobby, reject, type Room } from './game.ts'
import { initSaves } from './saves.ts'
import { Auth } from './auth.ts'
import { sameOrigin, serveApi } from './api.ts'

const dist = resolve('dist')
const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.vtt': 'text/vtt; charset=utf-8',
  '.wav': 'audio/wav',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
}

async function serve(req: IncomingMessage, res: ServerResponse, client: string, gm: boolean) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
  try {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://local').pathname)
    if (pathname === '/api/health') {
      return res
        .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify({ ok: true, game: 'yugong', progress: 1, accounts: true, gm }))
    }
    // The desktop bundle shares the large public textures with the ordinary build.
    const entry = pathname === '/' || pathname === '/index.html' || pathname === '/admin' || pathname === '/admin/'
    const root = entry || pathname.startsWith('/assets/') ? client : dist
    const file = resolve(root, entry ? 'index.html' : '.' + pathname)
    if (!file.startsWith(root + sep)) return res.writeHead(403).end()
    const info = await stat(file)
    if (!info.isFile()) return res.writeHead(404).end()
    const etag = '"' + info.size + '-' + info.mtimeMs + '"'
    if (req.headers['if-none-match'] === etag) return res.writeHead(304, { ETag: etag }).end()
    const ext = extname(file)
    let range
    if (ext === '.mp4') {
      res.setHeader('Accept-Ranges', 'bytes')
      const { range: requested, 'if-range': validator } = req.headers
      if (req.method === 'GET' && requested !== undefined && (!validator || validator === etag)) {
        range = byteRange(requested, info.size)
        if (!range) return res.writeHead(416, { 'Content-Range': 'bytes */' + info.size }).end()
        res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${info.size}`)
      }
    }
    res.writeHead(range ? 206 : 200, {
      'Content-Type': contentTypes[ext] ?? 'application/octet-stream',
      'Content-Length': range ? range.end - range.start + 1 : info.size,
      ETag: etag,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Cache-Control': pathname.startsWith('/assets/') ? 'public,max-age=31536000,immutable' : 'no-cache',
    })
    if (req.method === 'HEAD') return res.end()
    const stream = createReadStream(file, range)
    stream.on('error', () => res.destroy())
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  } catch {
    res.writeHead(404).end()
  }
}

type Dispatch = (room: Room, ws: WebSocket, msg: GameInput, req: IncomingMessage) => void

export function createGame(directory: string, dispatch?: Dispatch, client = dist) {
  return serveRooms(createRooms(directory, dispatch, client))
}

export function serveRooms(rooms: ReturnType<typeof createRooms>, allow?: (req: IncomingMessage) => boolean) {
  const server = createServer((req, res) => {
    if (allow && !allow(req)) return res.writeHead(403, { 'Cache-Control': 'no-store' }).end()
    return rooms.request(req, res)
  })
  server.on('upgrade', (req, socket, head) => {
    if (allow && !allow(req)) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    return rooms.upgrade(req, socket, head)
  })
  const close = () =>
    new Promise<void>((resolve) => {
      rooms.close()
      server.close(() => resolve())
    })
  return { server, close, lobby: rooms.lobby }
}

// Vite shares the room service with its own HTTP and HMR server in development.
export function createRooms(directory: string, dispatch?: Dispatch, client = dist, cookieName?: string) {
  const handle = dispatch ?? ((room: Room, ws: WebSocket, msg: GameInput) => room.input(ws, msg))
  const terrain = makeTerrain()
  const lobby = new Lobby(new Store(directory, terrain), terrain)
  const peers = new Map<WebSocket, { id: number; token: string; req: IncomingMessage; expires: number; room?: Room }>()
  const auth = new Auth(lobby.store.db, (id, token) => {
    for (const [ws, peer] of peers)
      if (peer.id === id && (!token || peer.token === token)) ws.close(4003)
  }, cookieName)
  initSaves(lobby.store.db)
  const request = (req: IncomingMessage, res: ServerResponse) =>
    req.url?.startsWith('/api/') && req.url !== '/api/health'
      ? serveApi(req, res, lobby, auth) : serve(req, res, client, !!dispatch)
  const wss = new WebSocketServer({ noServer: true, path: '/ws', maxPayload: 2048, perMessageDeflate: false })
  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (!sameOrigin(req)) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    if (!auth.user(req)) return socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
  }
  const responsive = new WeakSet()
  let stopping = false
  wss.on('connection', (ws, req) => {
    responsive.add(ws)
    ws.on('pong', () => responsive.add(ws))
    ws.on('error', () => ws.terminate())
    const account = auth.user(req)
    if (!account) return ws.close(4003)
    const peer = {
      id: account.id, token: auth.tokenHash(req)!, req, expires: auth.expires(req), room: undefined as Room | undefined,
    }
    peers.set(ws, peer)
    const deadline = setTimeout(() => ws.terminate(), 10_000)
    let last = Date.now(),
      count = 0
    ws.on('message', (raw, binary) => {
      if (stopping || ws.readyState !== ws.OPEN) return
      const now = Date.now()
      if (now - last >= 1000) {
        last = now
        count = 0
      }
      if (binary || ++count > 180) return ws.close(1008)
      let msg
      try {
        msg = JSON.parse(raw.toString())
      } catch {
        return ws.close(1007)
      }
      if (!msg || typeof msg.t !== 'string') return ws.close(1007)
      if (now >= peer.expires) return ws.close(4003)
      if (peer.room) return handle(peer.room, ws, msg, req)
      try {
        const user = auth.user(req)
        if (!user || (msg.accountId !== undefined && user.id !== msg.accountId)) return ws.close(4003)
        // Client-provided credentials and display names never determine identity.
        peer.room = lobby.join(ws, {
          t: msg.t, code: msg.code, name: user.username, playerKey: user.gameKey, key: user.gameKey,
        }, user.id) || undefined
      } catch (err) {
        console.error('读取房间失败', err)
        reject(ws, '无法读取房间存档')
      }
      clearTimeout(deadline)
    })
    ws.on('close', () => {
      clearTimeout(deadline)
      peers.delete(ws)
      if (!stopping && peer.room) lobby.leave(peer.room, ws)
    })
  })
  const ticker = setInterval(() => {
    const now = Date.now()
    for (const room of lobby.rooms.values()) room.tick(now)
  }, 50)
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!responsive.delete(ws)) {
        ws.terminate()
        continue
      }
      const peer = peers.get(ws)
      if (!peer) continue
      const user = auth.user(peer.req)
      if (!user) {
        ws.close(4003)
        continue
      }
      const member = peer.room?.members.get(ws)
      if (member && member.player.name !== user.username) {
        member.player.name = user.username
        peer.room!.posesChanged = true
      }
      ws.ping()
    }
  }, 10_000)
  const close = () => {
    if (stopping) return
    stopping = true
    clearInterval(ticker)
    clearInterval(heartbeat)
    for (const ws of wss.clients) ws.terminate()
    wss.close()
    lobby.close()
  }
  return { request, upgrade, close, lobby }
}
