import type { Upgrade } from './tools.ts'
import type { GMInput } from './gm.ts'
import type { Cast, SkillEffect, SkillId } from './skills.ts'
import type { Projects } from './projects.ts'
import { restoreBag, restoreLoot, type Bag, type Item, type Loot, type Amounts } from './items.ts'
import type { Ruins } from './ruins.ts'
import type { StationId } from './world.ts'

export type Vec = [number, number, number]
export type Player = {
  id: string
  name: string
  slot: number
  p: Vec // Feet in world coordinates
  yaw: number
  pitch: number
  swing: number
  tool?: number
  forge?: number
}
export type State = {
  total: number
  dug: number
  projects?: Projects
  elapsed: number // Active play time in seconds
  version: number
  ruins: Ruins
}

export type GameInput =
  | { t: 'ping'; sent: number }
  | { t: 'move'; p: Vec; yaw: number; pitch: number }
  | { t: 'dig'; origin: Vec; dir: Vec; fine: boolean; target?: number }
  | { t: 'use'; id: string }
  | { t: 'leaveStation' }
  | { t: 'upgrade'; kind: Upgrade }
  | { t: 'equipTool'; tool: number }
  | { t: 'skillForm'; skill: SkillId; form: number }
  | { t: 'chooseItem'; item: Item }
  | { t: 'channel'; held: boolean }
  | { t: 'cast'; kind: Cast; origin: Vec; dir: Vec; target: number }
  | { t: 'pickup'; id: string }
  | { t: 'activate'; item: Item }
  | { t: 'quick'; slot: number }
  | { t: 'assign'; equip: boolean; slot: number; item: Item | null }

export type Join = { t: 'join'; code: string; accountId: number }
export type GameEvent =
  | {
      t: 'welcome'
      code: string
      canManage?: boolean
      id: string
      state: State
      players: Player[]
      terrain: Uint8Array
      bag: Bag
      loot: Loot
      now: number
    }
  | { t: 'loot'; loot: Loot }
  | { t: 'station'; id: StationId }
  | { t: 'bag'; now: number; bag: Bag; gained?: Amounts; teleport?: Vec; message?: string }
  | { t: 'pong'; sent: number; now: number }
  | { t: 'players'; players: Player[] }
  | {
      t: 'patch'
      indices: Uint32Array
      state: State
      by: string
      p: Vec
      fallen: number
      tool?: number
      forge?: number
      effect?: SkillEffect
    }
  | { t: 'state'; state: State }
  | { t: 'error'; message: string }

export type Connection = { send(input: GameInput | GMInput): void; close(): void }
export type Welcome = Omit<Extract<GameEvent, { t: 'welcome' }>, 'terrain'>
export type Patch = Omit<Extract<GameEvent, { t: 'patch' }>, 'indices'>

// Snapshots are varint runs. Low three bits hold the rock material.
// The same codec is used on disk and for the initial sync.
export function encodeTerrain(a: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + 4)
  new DataView(out.buffer).setUint32(0, a.length, true)
  let w = 4
  for (let i = 0; i < a.length;) {
    const material = a[i]
    const start = i++
    while (i < a.length && a[i] === material) i++
    let packed = ((i - start - 1) << 3) | material
    while (packed >= 128) {
      out[w++] = packed | 128
      packed >>>= 7
    }
    out[w++] = packed
  }
  return out.slice(0, w)
}

export function decodeTerrain(data: Uint8Array): Uint8Array {
  const length = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true)
  if (!length || length > 64 * 1024 * 1024) throw new Error('存档尺寸无效')
  const a = new Uint8Array(length)
  let w = 0
  for (let i = 4; i < data.length;) {
    let value = 0,
      shift = 0
    for (;;) {
      if (i >= data.length || shift > 28) throw new Error('存档损坏')
      const b = data[i++]
      value |= (b & 127) << shift
      if (!(b & 128)) break
      shift += 7
    }
    const end = w + (value >>> 3) + 1
    if (end > length) throw new Error('存档越界')
    if (value & 7) a.fill(value & 7, w, end)
    w = end
  }
  if (w !== length) throw new Error('存档不完整')
  return a
}

// Each terrain message is a single WebSocket frame so a revision cannot
// become visible to the renderer before its associated bytes arrive.
export function frame(meta: Welcome | Patch, bytes: Uint8Array): Uint8Array {
  const header = new TextEncoder().encode(JSON.stringify(meta))
  const buf = new Uint8Array(4 + header.length + bytes.length)
  new DataView(buf.buffer).setUint32(0, header.length, true)
  buf.set(header, 4)
  buf.set(bytes, 4 + header.length)
  return buf
}
export function delta(indices: ArrayLike<number>, a: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(indices.length * 4)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < indices.length; i++) {
    const index = indices[i]
    view.setUint32(i * 4, index * 8 + a[index], true)
  }
  return bytes
}
export function receive(data: ArrayBuffer, terrain?: Uint8Array): GameEvent {
  const headerLength = new DataView(data).getUint32(0, true)
  const meta: Welcome | Patch = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, headerLength)))
  const offset = headerLength + 4
  if (meta.t === 'welcome') return { ...meta, terrain: decodeTerrain(new Uint8Array(data, offset)) }
  if (!terrain) throw new Error('尚未收到地形')
  const view = new DataView(data, offset)
  const indices = new Uint32Array(view.byteLength / 4)
  for (let i = 0; i < indices.length; i++) {
    const value = view.getUint32(i * 4, true)
    indices[i] = value >>> 3
    terrain[indices[i]] = value & 7
  }
  return { ...meta, indices }
}

export function connect(
  code: string,
  accountId: number,
  onEvent: (event: GameEvent) => void,
  onClose: (code: number) => void,
): Connection {
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws')
  ws.binaryType = 'arraybuffer'
  let terrain: Uint8Array | undefined
  let version = -1
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', code, accountId } satisfies Join))
  ws.onmessage = ({ data }) => {
    const m: GameEvent = typeof data === 'string' ? JSON.parse(data) : receive(data, terrain)
    if (m.t === 'welcome' || m.t === 'bag') restoreBag(m.bag, m.now)
    if (m.t === 'welcome' || m.t === 'loot') restoreLoot(m.loot)
    if (m.t === 'welcome') terrain = m.terrain
    if (m.t === 'patch' && m.state.version !== version + 1) {
      ws.close(4001, 'resync')
      return
    }
    if ('state' in m) version = m.state.version
    onEvent(m)
  }
  ws.onclose = (event) => onClose(event.code)
  return {
    send(input) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(input))
    },
    close() {
      ws.onmessage = ws.onopen = ws.onclose = null
      ws.close()
    },
  }
}
