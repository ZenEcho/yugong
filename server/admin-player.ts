import { createHash } from 'node:crypto'
import {
  chargeLimits, dugLimit, statLimit, type PlayerBag, type PlayerDetails,
} from '../shared/admin-player.ts'
import { active, available, dropRules, effects, isItem, items, newBag, type Amounts, type Bag } from '../shared/items.ts'
import { MAX_POWER, rank, skillIds } from '../shared/skills.ts'
import { costs, families, TOOLS, unlocked, upgrades, type Progress } from '../shared/tools.ts'
import { ApiError } from './auth.ts'
import type { Lobby } from './game.ts'
import { clearRecall } from './loot.ts'
import { obstructed, validPosition } from './position.ts'

type Body = Record<string, unknown>

function record(value: unknown): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError(400, '玩家数据不完整')
  return value as Body
}

function int(value: unknown, max = statLimit) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max)
    throw new ApiError(400, '数值超出范围')
  return value
}

function levels(p: Progress, data: Body) {
  p.xp = int(data.xp)
  for (const kind of upgrades) p[kind] = int(data[kind], costs[kind].length - 1)
}

function amounts(value: unknown, charges = false) {
  const result: Amounts = {}
  for (const [id, count] of Object.entries(record(value))) {
    if (!isItem(id) || (charges && !Object.hasOwn(chargeLimits, id))) throw new ApiError(400, '道具无效')
    const n = int(count, charges ? chargeLimits[id as keyof typeof chargeLimits] : statLimit)
    if (n) result[id] = n
  }
  return result
}

function slots(bag: Bag, value: unknown, equip: boolean) {
  if (!Array.isArray(value) || value.length !== (equip ? 2 : 3)) throw new ApiError(400, '栏位数量无效')
  const now = Date.now()
  return value.map((id, i) => {
    if (id === null) return null
    if (!isItem(id) || (items[id].kind === 'relic') !== equip || value.indexOf(id) !== i || !available(bag, id, now))
      throw new ApiError(400, equip ? '法宝栏配置无效' : '快捷栏配置无效')
    return id
  })
}

// Keep owner identity and absolute timestamps out of the editable bag.
function editable(bag: Bag): PlayerBag {
  const { progress, skills, choices, counts, charges, quick, equipped, armed, streak, first, misses } = bag
  const { nextDig, ...growth } = progress
  const { qReadyAt, ...moves } = skills
  return { progress: growth, skills: moves, choices, counts, charges, quick, equipped, armed, streak, first, misses }
}

function applyEdits(bag: Bag, request: Body) {
  const data = record(request.bag)
  const progress = record(data.progress)
  const p = bag.progress
  levels(p, progress)
  p.dug = int(progress.dug, dugLimit)
  p.roundDug = int(progress.roundDug, p.dug)
  if (!Array.isArray(progress.mastery) || progress.mastery.length !== families.length)
    throw new ApiError(400, '工具熟练度无效')
  p.mastery = progress.mastery.map(n => int(n))
  p.tool = int(progress.tool, TOOLS.length - 1)
  if (!unlocked(p, p.tool)) throw new ApiError(400, '当前工具尚未解锁')

  const skills = record(data.skills)
  const uses = record(skills.uses)
  const forms = record(skills.forms)
  for (const id of skillIds) {
    bag.skills.uses[id] = int(uses[id])
    bag.skills.forms[id] = int(forms[id], rank(bag, id))
  }
  if (typeof skills.charged !== 'boolean') throw new ApiError(400, '蓄力状态无效')
  bag.skills.charged = skills.charged
  bag.skills.power = int(skills.power, MAX_POWER)
  bag.skills.combo = int(skills.combo, 2)
  bag.choices = int(data.choices)
  bag.counts = amounts(data.counts)
  bag.charges = amounts(data.charges, true)
  bag.quick = slots(bag, data.quick, false)
  bag.equipped = slots(bag, data.equipped, true)
  bag.streak = int(data.streak, effects.letterStrokes)
  const armed = data.armed
  if (armed !== null && (!isItem(armed) || items[armed].kind !== 'cut' || !bag.counts[armed]))
    throw new ApiError(400, '准备使用的道具无效')
  bag.armed = armed
  if (typeof data.first !== 'boolean') throw new ApiError(400, '掉落状态无效')
  bag.first = data.first
  bag.misses = int(data.misses, (bag.first ? dropRules.first : dropRules.pity) - 1)
  if (request.clearRecall === true) clearRecall(bag, Date.now())
  if (request.clearCooldown === true) p.nextDig = bag.skills.qReadyAt = 0
}

export function playerAction(lobby: Lobby, code: string, id: number, data: Body) {
  const { store } = lobby
  const room = lobby.rooms.get(code)
  if (room && data.action !== 'player' && data.action !== 'effect')
    throw new ApiError(409, '请等所有人退出后再修改进度')
  const member = store.db.prepare(`
    SELECT m.bag_owner,a.username,json_extract(r.state,'$.projects.round') AS round
    FROM account_rooms m JOIN accounts a ON a.id=m.account_id JOIN rooms r ON m.code=r.code
    WHERE m.account_id=? AND m.code=?
  `).get(id, code)
  if (!member) throw new ApiError(404, '玩家记录不存在')
  const owner = String(member.bag_owner)
  const live = room && Array.from(room.members.values()).find(m => m.bag.owner === owner)
  const bag = live?.bag ?? store.bag(code, owner) ?? newBag(owner)
  if (data.action === 'effect') {
    const { item } = data
    if (!isItem(item) || !items[item].duration || item === 'recall') throw new ApiError(400, '道具效果无效')
    const seconds = int(data.seconds, 86400)
    // One write per command. Gameplay already checks these deadlines on demand.
    const until = { ...bag.until }
    if (seconds) until[item] = Date.now() + seconds * 1000
    else delete until[item]
    const skills = seconds && item === 'infinite' ? { ...bag.skills, qReadyAt: 0 } : bag.skills
    store.setBag(code, { ...bag, until, skills })
    if (room && live) {
      bag.until = until
      bag.skills = skills
      room.tellBag(bag)
    }
    return { ok: true }
  }
  if (data.action === 'progress') {
    levels(bag.progress, data)
    if (!unlocked(bag.progress, bag.progress.tool)) bag.progress.tool = 0
    for (const skill of skillIds) bag.skills.forms[skill] = Math.min(bag.skills.forms[skill], rank(bag, skill))
    store.setBag(code, bag)
    return { ok: true }
  }

  const position = room ? room.position(owner) ?? live?.player.p ?? null : store.position(code, owner)
  const fields = editable(bag)
  const version = createHash('sha256').update(JSON.stringify([owner, member.round, fields, bag.anchor, position])).digest('hex')
  if (data.action === 'player') {
    return {
      username: String(member.username), version, online: room?.members.size ?? 0, bag: fields, position,
      anchor: active(bag, 'recall', Date.now()) ? bag.anchor ?? null : null,
    } satisfies PlayerDetails
  }
  if (data.version !== version) throw new ApiError(409, '玩家存档已变更，请重新打开')
  applyEdits(bag, data)
  const next = data.position
  if (next !== null && !validPosition(next)) throw new ApiError(400, '坐标超出可行走范围')
  const moved = next === null ? !!position : !position || next.some((v, i) => v !== position[i])
  if (moved && next && obstructed(store.load(code)!.terrain, next))
    throw new ApiError(400, '坐标位于山体或设施内，请调整位置')
  store.transaction(() => {
    store.setBag(code, bag)
    if (moved) store.setPosition(code, owner, next)
  })
  return { ok: true }
}
