import { camp, stationInReach, type StationId } from '../shared/world.ts'
import { skillCut, skillIds, skillSite, rank, resolveSkill, WIDE_HOLD, MAX_POWER, palmPower, type SkillEffect } from '../shared/skills.ts'
import { randomInt, randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import {
  delta,
  encodeTerrain,
  frame,
  type GameEvent,
  type GameInput,
  type Player,
  type State,
  type Vec,
} from '../shared/net.ts'
import { get, W, H, D, xyz, ray } from '../shared/terrain.ts'
import { settle } from '../shared/collapse.ts'
import { actions, checkRuins, initialRuins, interact } from '../shared/ruins.ts'
import { swingDelay, upgrades, canUpgrade, REWARD_INTERVAL, earn, unlocked } from '../shared/tools.ts'
import { initProjects, learned, updateProjects } from '../shared/projects.ts'
import { newBag, pickupTargets, isItem, items, lifetime, type Item, type Bag, type Loot, type Amounts } from '../shared/items.ts'
import { activate, assign, collect, afterStroke, clearRecall, spawn, expire, resettle } from './loot.ts'
import { dig } from './dig.ts'
import { playerOwner, validKey, type Store } from './store.ts'
import { obstructed, validPosition } from './position.ts'

const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const names = ['愚公', '青松', '云岫', '拾石', '听泉']
const nextCode = () => Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('')
const distance = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const vector = (v: unknown): v is Vec => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
const inside = (p: Vec) =>
  p[0] > -180 && p[0] < W + 180 && p[2] > -180 && p[2] < D + 180 && p[1] >= -1 && p[1] <= H + 100
const eye = (player: Player): Vec => [player.p[0], player.p[1] + 1.6, player.p[2]]
type RoomRequest = { t: 'join'; code: string; name: string; key?: string; playerKey?: string }
type Member = { player: Player; bag: Bag; station?: StationId; channelAt?: number }
type InitialWorld = { loot?: Loot; terrain: Uint8Array; state: State; dirty: number[] }

function send(ws: WebSocket, data: string | Uint8Array) {
  if (ws.readyState !== WebSocket.OPEN) return
  // A disconnected or stalled peer can always resume from the committed snapshot.
  if (ws.bufferedAmount > 32 * 1024 * 1024) ws.terminate()
  else ws.send(data)
}

export function reject(ws: WebSocket, message: string) {
  send(ws, JSON.stringify({ t: 'error', message } satisfies GameEvent))
  ws.close(4000)
}

export class Room {
  code: string
  store: Store
  state: State
  terrain: Uint8Array
  loot: Loot
  members = new Map<WebSocket, Member>()
  dirty: number[]
  lastCheck = 0
  lastElapsed = Date.now()
  lastTick = Date.now()
  edits = 0
  posesChanged = false
  initial: Uint8Array | undefined
  private pendingPositions = new Map<string, Vec>()

  constructor(code: string, store: Store, initial: InitialWorld) {
    this.code = code
    this.store = store
    this.terrain = initial.terrain
    this.state = initial.state
    this.dirty = initial.dirty
    this.loot = initial.loot ?? { drops: [] }
    expire(this.loot, Date.now())
    if (this.dirty.length > 0) this.check()
  }

  players() {
    return Array.from(this.members.values(), (member) => member.player)
  }

  broadcast(message: GameEvent | Uint8Array) {
    const bytes = message instanceof Uint8Array ? message : JSON.stringify(message)
    for (const ws of this.members.keys()) send(ws, bytes)
  }

  join(ws: WebSocket, name: string, key?: string, managementKey?: string, accountId?: number) {
    const used = this.players()
    if (used.length >= 5) return reject(ws, '房间已满，最多 5 人')
    const slot = names.findIndex((_, i) => !used.some((p) => p.slot === i))
    const safeName = Array.from(name.replace(/[\p{Cc}\p{Cf}<>&]/gu, '').trim())
      .slice(0, 12)
      .join('')
    const player: Player = {
      id: randomUUID(),
      name: safeName || names[slot],
      slot,
      p: [camp[0] + slot * 1.2, camp[1], camp[2]],
      yaw: 0,
      pitch: 0,
      swing: 0,
    }
    // The public room-specific digest cannot be used as a login key. Tabs with the
    // same credential must mutate one bag, even if they connected simultaneously.
    const canManage = !!this.store.describe(this.code, managementKey)?.canManage
    if (accountId && key) this.store.visit(accountId, this.code, key, canManage)
    const owner = playerOwner(this.code, key ?? randomUUID())
    const existing = Array.from(this.members.values()).find((m) => m.bag.owner === owner)
    const bag = existing?.bag ?? this.store.bag(this.code, owner) ?? newBag(owner)
    const position = this.position(owner)
    if (position) player.p = position
    player.tool = bag.progress.tool
    player.forge = bag.progress.forge
    this.members.set(ws, { player, bag })
    this.updateTime()
    send(
      ws,
      frame(
        {
          t: 'welcome',
          canManage,
          id: player.id,
          code: this.code,
          players: this.players(),
          state: this.state,
          bag,
          loot: this.loot,
          now: Date.now(),
        },
        this.initial || encodeTerrain(this.terrain),
      ),
    )
    this.posesChanged = true
    return this
  }

  leave(ws: WebSocket) {
    const member = this.members.get(ws)
    if (member) this.flushPosition(member.bag.owner)
    this.members.delete(ws)
    this.posesChanged = true
    if (!this.members.size) this.persist()
  }

  updateTime() {
    const now = Date.now()
    if (this.state.dug < this.state.total) this.state.elapsed += Math.max(0, now - this.lastElapsed) / 1000
    this.lastElapsed = now
  }

  tellBag(bag: Bag, source?: WebSocket, gained?: Amounts, teleport?: Vec, message?: string) {
    for (const [ws, member] of this.members) {
      if (member.bag !== bag) continue
      if (member.player.tool !== bag.progress.tool || member.player.forge !== bag.progress.forge) {
        member.player.tool = bag.progress.tool
        member.player.forge = bag.progress.forge
        this.posesChanged = true
      }
      const details = source === ws ? { gained, teleport, message } : {}
      send(ws, JSON.stringify({ t: 'bag', now: Date.now(), bag, ...details } satisfies GameEvent))
    }
  }

  private syncLoot() {
    this.broadcast({ t: 'loot', loot: this.loot })
  }

  position(owner: string) {
    const p = this.pendingPositions.get(owner) ?? this.store.position(this.code, owner)
    return validPosition(p) && !obstructed(this.terrain, p) ? p : null
  }

  private flushPosition(owner: string) {
    const p = this.pendingPositions.get(owner)
    if (!p) return
    this.store.setPosition(this.code, owner, obstructed(this.terrain, p) ? null : p)
    this.pendingPositions.delete(owner)
  }

  private setPosition(member: Member, p: Vec) {
    // An idle tab or a camera turn must not overwrite a newer move in another tab.
    if (validPosition(p) && p.some((n, i) => member.player.p[i] !== n))
      this.pendingPositions.set(member.bag.owner, p)
    member.player.p = p
    if (member.station && stationInReach(p) !== member.station) member.station = undefined
    this.posesChanged = true
  }

  input(ws: WebSocket, msg: GameInput) {
    const member = this.members.get(ws)
    if (!member) return
    if (msg.t === 'ping') {
      if (Number.isFinite(msg.sent) && msg.sent >= 0)
        send(ws, JSON.stringify({ t: 'pong', sent: msg.sent, now: Date.now() } satisfies GameEvent))
      return
    }
    const { player, bag } = member
    const s = this.state
    const now = Date.now()
    if (msg.t === 'move') {
      if (!vector(msg.p) || !inside(msg.p) || !Number.isFinite(msg.yaw) || !Number.isFinite(msg.pitch)) return
      this.setPosition(member, msg.p)
      player.pitch = msg.pitch
      player.yaw = msg.yaw
      return
    }
    if (msg.t === 'leaveStation') {
      member.station = undefined
      return
    }
    if (msg.t === 'pickup') {
      const cp = Math.cos(player.pitch)
      const dir: Vec = [-Math.sin(player.yaw) * cp, Math.sin(player.pitch), -Math.cos(player.yaw) * cp]
      const found = pickupTargets(this.terrain, this.loot.drops, bag, eye(player), dir, now)
      if (!found.some((d) => d.id === msg.id)) return
      const taken = new Set(found)
      this.loot.drops = this.loot.drops.filter((d) => !taken.has(d))
      const gained = collect(bag, found)
      this.store.save(this.code, s, undefined, bag, this.loot)
      this.syncLoot()
      this.tellBag(bag, ws, gained)
      return
    }
    if (msg.t === 'assign') {
      if (typeof msg.equip !== 'boolean' || !assign(bag, msg.equip, msg.slot, msg.item, now)) return
      this.store.save(this.code, s, undefined, bag)
      this.tellBag(bag)
      return
    }
    if (msg.t === 'activate' || msg.t === 'quick') {
      // Resolve slots in message order even if the user closes the bag before the assign reply.
      if (msg.t === 'quick' && !Number.isInteger(msg.slot)) return
      const id = msg.t === 'activate' ? msg.item : bag.quick[msg.slot]
      if (!id) return
      const { error, teleport } = activate(bag, id, s, player, this.terrain, now)
      if (error) return this.tellBag(bag, ws, undefined, undefined, error)
      if (teleport) this.setPosition(member, teleport)
      this.store.save(this.code, s, undefined, bag)
      this.tellBag(bag, ws, undefined, teleport)
      return
    }
    const skills = bag.skills
    const p = bag.progress
    if (msg.t === 'upgrade' || msg.t === 'equipTool' || msg.t === 'skillForm' || msg.t === 'chooseItem') {
      let gained: Amounts | undefined
      if (msg.t === 'upgrade') {
        if (member.station !== 'forge' || !upgrades.includes(msg.kind) || !canUpgrade(p, msg.kind)) return
        p[msg.kind]++
      } else if (msg.t === 'equipTool') {
        if (member.station !== 'rack' || !unlocked(p, msg.tool) || p.tool === msg.tool) return
        p.tool = msg.tool
      } else if (msg.t === 'skillForm') {
        const { skill, form } = msg
        if (!skillIds.includes(skill) || !Number.isInteger(form) || form < 0 || form > rank(bag, skill)) return
        if (skillSite[skill] >= 0 && !learned(s, skillSite[skill])) return
        skills.forms[skill] = form
      } else {
        if (!isItem(msg.item) || items[msg.item].grade !== 1 || bag.choices < 1) return
        bag.choices--
        gained = collect(bag, [{ item: msg.item, count: 1 }])
      }
      this.store.save(this.code, s, undefined, bag)
      this.tellBag(bag, ws, gained)
      return
    }
    if (msg.t === 'channel') {
      member.channelAt = msg.held === true && learned(s, 2) && now >= skills.qReadyAt ? now : undefined
      return
    }
    if (msg.t === 'dig' || msg.t === 'cast') {
      if (s.dug === s.total || (msg.t === 'dig' && now < p.nextDig - 40)) return
      if (!vector(msg.origin) || !vector(msg.dir) || distance(msg.origin, eye(player)) > 2.5) return
      if (get(this.terrain, ...msg.origin)) return
      const size = Math.hypot(...msg.dir)
      if (size < 0.95 || size > 1.05) return
      const dir: Vec = [msg.dir[0] / size, msg.dir[1] / size, msg.dir[2] / size]
      let effect: SkillEffect | undefined
      let dropped = false
      const normal = msg.t === 'dig' && !msg.fine && !bag.armed
      let region: { p: Vec; indices: number[] }
      if (msg.t === 'cast') {
        const { kind } = msg
        const held = member.channelAt
        member.channelAt = undefined
        if (kind !== 'pierce' && kind !== 'wide' && kind !== 'palm') return
        if (kind === 'palm') {
          if (!learned(s, 3) || palmPower(bag, now) < MAX_POWER) return
        } else {
          if (now < skills.qReadyAt) return
          if (kind === 'wide' && (!learned(s, 2) || held === undefined || now - held < WIDE_HOLD - 40))
            return
        }
        const cut = skillCut(this.terrain, msg.origin, dir, player.p, bag, kind)
        // A teammate can remove the targeted wall between preview and release.
        if (!cut || cut.target !== msg.target) return
        for (const i of cut.indices) this.terrain[i] = 0
        effect = cut.effect
        resolveSkill(bag, s, kind, effect, now)
        region = cut
      } else {
        const fine = !!msg.fine
        const hit = dig(this.terrain, s, msg.origin, dir, fine, now, bag, player.p, msg.target)
        if (!hit) return
        effect = hit.effect
        resolveSkill(bag, s, !fine && !bag.armed ? 'normal' : 'other', effect, now)
        p.nextDig = Math.max(p.nextDig, now) + swingDelay(bag, fine, now)
        afterStroke(bag, fine, now)
        dropped = spawn(this.terrain, this.loot, bag, hit.p, hit.target, hit.material, now)
        region = hit
      }
      const reward = earn(p, region.indices.length, normal)
      if (p.xp % REWARD_INTERVAL === 0) bag.choices++
      const gained = reward && !bag.counts[reward] ? collect(bag, [{ item: reward, count: 1 }]) : undefined
      player.swing++
      this.posesChanged = true
      this.updateTime()
      s.dug += region.indices.length
      for (const i of region.indices) this.dirty.push(i)
      this.commit(region.indices, region.p, player.id, 0, bag, dropped, effect, gained)
      return
    }
    if (msg.t === 'use') {
      const station = stationInReach(player.p)
      if (station && station === msg.id) {
        member.station = station
        send(ws, JSON.stringify({ t: 'station', id: station } satisfies GameEvent))
        return
      }
      const target = actions(this.terrain, s.ruins).find((a) => a.id === msg.id)
      if (!target || distance(eye(player), target.p) > 4.5) return
      if (!interact(this.terrain, s.ruins, msg.id)) return
      const round = s.projects?.round ?? 1
      if (round > 1 && !msg.id.startsWith('mirror')) {
        const rare: Item[] = ['incense', 'giant', 'feather', 'shaft', 'stairs', 'sieve', 'recall', 'infinite']
        const site = Number(msg.id.at(-1))
        const item = rare[(round + site * 2) % rare.length]
        const gained = collect(bag, [{ item, count: 3 }])
        this.commitState(bag)
        this.tellBag(bag, ws, gained)
        return
      }
    } else return
    this.commitState()
  }

  commitState(bag?: Bag) {
    this.updateTime()
    this.state.version++
    this.store.save(this.code, this.state, undefined, bag)
    this.broadcast({ t: 'state', state: this.state })
  }

  commit(
    indices: number[],
    p: Vec,
    by: string,
    fallen: number,
    bag?: Bag,
    dropped = false,
    effect?: SkillEffect,
    gained?: Amounts,
  ) {
    updateProjects(this.state, this.terrain, indices, fallen)
    this.initial = undefined
    checkRuins(this.terrain, this.state.ruins)
    this.state.version++
    const bytes = delta(indices, this.terrain)
    this.edits += bytes.length + 32
    const changed = resettle(this.terrain, this.loot) || dropped
    this.store.save(this.code, this.state, bytes, bag, changed ? this.loot : undefined)
    if (changed) this.syncLoot()
    if (bag) {
      const source = gained ? [...this.members].find(([, m]) => m.player.id === by)?.[0] : undefined
      this.tellBag(bag, source, gained)
    }
    const tool = bag?.progress.tool, forge = bag?.progress.forge
    this.broadcast(frame({ t: 'patch', state: this.state, by, p, fallen, effect, tool, forge }, bytes))
  }

  check() {
    if (!this.dirty.length) return
    const { indices, fallen } = settle(this.terrain, this.dirty)
    this.dirty.length = 0
    this.lastCheck = Date.now()
    if (indices.length) this.commit(indices, xyz(indices[0]), '', fallen)
    if (this.edits >= 192 * 1024) this.compact()
  }

  compact() {
    this.store.checkpoint(this.code, this.state, this.terrain)
    this.edits = 0
  }

  persist() {
    this.updateTime()
    this.check()
    if (this.pendingPositions.size) this.store.transaction(() => {
      for (const owner of this.pendingPositions.keys()) this.flushPosition(owner)
    })
    if (this.edits) this.compact()
    else this.store.save(this.code, this.state)
  }

  tick(now: number) {
    for (const [ws, { bag, player }] of this.members) {
      if (this.loot.drops.length && bag.equipped.includes('magnet')) {
        const origin = eye(player)
        const found = this.loot.drops.filter((d) => {
          if (d.owner !== bag.owner || d.landed > now || now - d.landed >= lifetime) return false
          const dist = distance(origin, d.p)
          const v: Vec = [d.p[0] - origin[0], d.p[1] - origin[1], d.p[2] - origin[2]]
          return dist <= 6 && !ray(this.terrain, origin, v, Math.max(0, dist - 0.08))
        })
        if (found.length) {
          this.loot.drops = this.loot.drops.filter((d) => !found.includes(d))
          const gained = collect(bag, found)
          this.store.save(this.code, this.state, undefined, bag, this.loot)
          this.syncLoot()
          this.tellBag(bag, ws, gained)
        }
      }
      if (bag.anchor && now >= (bag.until.recall ?? 0)) {
        clearRecall(bag, now)
        this.store.save(this.code, this.state, undefined, bag)
        this.tellBag(bag)
      }
    }
    if (expire(this.loot, now)) {
      this.store.save(this.code, this.state, undefined, undefined, this.loot)
      this.syncLoot()
    }
    if (this.dirty.length && now - this.lastCheck > 300) this.check()
    if (this.posesChanged) {
      this.broadcast({ t: 'players', players: this.players() })
      this.posesChanged = false
    }
    if (now - this.lastTick >= 5000 && this.state.dug !== this.state.total) {
      this.updateTime()
      this.lastTick = now
      this.store.save(this.code, this.state)
      this.broadcast({ t: 'state', state: this.state })
    }
  }
}

export class Lobby {
  store: Store
  baseTerrain: Uint8Array
  total: number
  rooms = new Map<string, Room>()
  constructor(store: Store, terrain: Uint8Array) {
    this.store = store
    this.baseTerrain = terrain
    this.total = 0
    for (let i = 0; i < terrain.length; i++) if (terrain[i]) this.total++
  }

  join(ws: WebSocket, msg: RoomRequest, accountId?: number) {
    if (msg.t !== 'join' || typeof msg.code !== 'string' || typeof msg.name !== 'string') {
      return reject(ws, '无效的房间请求')
    }
    if (msg.playerKey !== undefined && !validKey(msg.playerKey)) return reject(ws, '无效的玩家标识')
    let code = msg.code.trim().toUpperCase()
    if (code && !/^[A-Z0-9]{6}$/.test(code)) return reject(ws, '房间码无效')
    const creating = !code
    let room = this.rooms.get(code)
    if (!room) {
      if (this.rooms.size >= 32) return reject(ws, '服务器繁忙，请稍后再试')
      if (!code) {
        if (msg.key !== undefined && !validKey(msg.key)) return reject(ws, '无效的存档密钥')
        const state: State = {
          total: this.total,
          dug: 0,
          version: 0,
          elapsed: 0,
          ruins: initialRuins(),
        }
        initProjects(state, this.baseTerrain, this.baseTerrain)
        do {
          code = nextCode()
        } while (!this.store.create(code, state, msg.key, accountId))
        room = new Room(code, this.store, { state, terrain: this.baseTerrain.slice(), dirty: [] })
        room.initial = this.store.base
      } else {
        const saved = this.store.load(code)
        if (!saved) return reject(ws, '房间码不存在')
        room = new Room(code, this.store, saved)
      }
      this.rooms.set(code, room)
    }
    // A new room and its owner were already committed together.
    return room.join(ws, msg.name, msg.playerKey, msg.key, creating ? undefined : accountId)
  }

  // The new round is already committed. Discard every old session before
  // permitting a fresh join, including inputs queued behind the last stroke.
  reopen(code: string) {
    const old = this.rooms.get(code)
    if (!old) return
    this.rooms.delete(code)
    for (const socket of old.members.keys()) socket.close(4002, 'next mountain')
    old.members.clear()
  }

  leave(room: Room, ws: WebSocket) {
    if (this.rooms.get(room.code) !== room) return
    room.leave(ws)
    if (room.members.size === 0) this.rooms.delete(room.code)
  }

  close() {
    for (const room of this.rooms.values()) room.persist()
    this.rooms.clear()
    this.store.close()
  }
}
