import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { isDeepStrictEqual } from 'node:util'
import type { ViteDevServer } from 'vite'
import type { WebSocket } from 'ws'
import { createRooms } from '../../server/app.ts'
import type { Room } from '../../server/game.ts'
import { collect } from '../../server/loot.ts'
import { dropRules, isItem, itemIds, items, type Bag } from '../../shared/items.ts'
import { learned } from '../../shared/projects.ts'
import { atCamp } from '../../shared/world.ts'
import { MAX_POWER, formNames, nextRank, skillIds, skillSite, rank } from '../../shared/skills.ts'
import {
  costs, upgrades, TOOLS, toolCost, unlocked, families, relicRewards, RELIC_GOAL,
} from '../../shared/tools.ts'
import type { GameInput } from '../../shared/net.ts'
import { presetHours, type GMInput, type PresetHours } from '../../shared/gm.ts'

// The bag is shared by tabs of one player in one live room. Never store
// inventory, contribution counters, cooldowns or world data in an undo record.
function growth(bag: Bag) {
  const { xp, forge, speed, stamina, tool, mastery } = bag.progress
  return {
    progress: { xp, forge, speed, stamina, tool, mastery: [...mastery] },
    uses: { ...bag.skills.uses },
    forms: { ...bag.skills.forms },
  }
}
type Growth = ReturnType<typeof growth>
const undo = new WeakMap<Bag, { before: Growth; after: Growth }>()

const presetTool: Record<PresetHours, number> = { 0: 0, 2: 9, 6: 18, 8: 21, 10: 23 }

function preset(bag: Bag, hours: PresetHours) {
  const { progress: p, skills } = bag
  p.xp = hours * 3600
  for (const kind of upgrades) p[kind] = costs[kind].findLastIndex((xp) => xp <= p.xp)
  p.tool = presetTool[hours]
  for (const skill of skillIds) {
    skills.uses[skill] = 0
    let next = nextRank(bag, skill)
    while (next && next.xp <= p.xp) {
      skills.uses[skill] = next.uses
      next = nextRank(bag, skill)
    }
    skills.forms[skill] = rank(bag, skill)
  }
}

// Vite can also listen on the LAN. Check the peer itself, never a forwarded address.
function localRequest(req: IncomingMessage) {
  const address = req.socket.remoteAddress
  const { host, origin } = req.headers
  return (
    (address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1') &&
    !!host &&
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) &&
    (origin === 'http://' + host || origin === 'https://' + host)
  )
}

export function dispatch(room: Room, ws: WebSocket, msg: GameInput | GMInput, req: IncomingMessage) {
  if (msg.t !== 'gm') return room.input(ws, msg)
  const member = room.members.get(ws)
  if (!member || !localRequest(req)) return
  const { bag } = member
  const state = room.state
  const p = bag.progress
  const inCamp = atCamp(member.player.p)
  const needCamp = () => room.tellBag(bag, ws, undefined, undefined, '请回营地换装或升级')
  let before: Growth | undefined
  let message: string | undefined
  switch (msg.action) {
    case 'undo': {
      const last = undo.get(bag)
      if (!last) return room.tellBag(bag, ws, undefined, undefined, '本次会话没有可撤销的成长调整')
      if (!isDeepStrictEqual(last.after, growth(bag))) {
        undo.delete(bag)
        return room.tellBag(bag, ws, undefined, undefined, '个人进度已变化，无法撤销')
      }
      if (!inCamp && (last.before.progress.tool !== p.tool || upgrades.some(kind => last.before.progress[kind] !== p[kind])))
        return needCamp()
      undo.delete(bag)
      Object.assign(p, last.before.progress)
      bag.skills.uses = last.before.uses
      bag.skills.forms = last.before.forms
      message = '已撤销上次成长调整'
      break
    }
    case 'preset':
      if (!presetHours.includes(msg.hours)) return
      if (!inCamp) return needCamp()
      before = growth(bag)
      preset(bag, msg.hours)
      message = msg.hours ? '已载入 ' + msg.hours + ' 小时成长进度' : '已载入初始成长进度'
      break
    case 'mastery': {
      const { family, count } = msg
      if (!Number.isInteger(family) || family < 0 || family >= families.length ||
          !Number.isInteger(count) || count < 0 || count > 1_000_000) return
      const mastery = p.mastery.with(family, count)
      const keepTool = unlocked({ ...p, mastery }, p.tool)
      if (!inCamp && !keepTool) return needCamp()
      before = growth(bag)
      p.mastery = mastery
      if (!keepTool) p.tool = 0
      message = families[family] + '法已设为 ' + count + ' 次'
      const item = relicRewards[family]
      if (count >= RELIC_GOAL && !bag.counts[item]) {
        collect(bag, [{ item, count: 1 }])
        message += ' · 获得' + items[item].name
      }
      break
    }
    case 'skill': {
      const { skill, form } = msg
      if (!skillIds.includes(skill) || !Number.isInteger(form) || form < 0 || form >= formNames[skill].length)
        return
      before = growth(bag)
      while (rank(bag, skill) < form) {
        const next = nextRank(bag, skill)!
        p.xp = Math.max(p.xp, next.xp)
        bag.skills.uses[skill] = Math.max(bag.skills.uses[skill], next.uses)
      }
      bag.skills.forms[skill] = form
      message = '已选中' + formNames[skill][form]
      if (skillSite[skill] >= 0 && !learned(state, skillSite[skill])) message += ' · 遗迹尚未解锁'
      break
    }
    case 'level':
      if (
        !upgrades.includes(msg.kind) ||
        !Number.isInteger(msg.level) ||
        msg.level < 0 ||
        msg.level >= costs[msg.kind].length
      )
        return
      if (!inCamp) return needCamp()
      before = growth(bag)
      p[msg.kind] = msg.level
      message = '个人等级已更新'
      break
    case 'levels':
      if (typeof msg.max !== 'boolean') return
      if (!inCamp) return needCamp()
      before = growth(bag)
      for (const kind of upgrades) p[kind] = msg.max ? costs[kind].length - 1 : 0
      message = '个人等级已更新'
      break
    case 'practice': {
      if (!Number.isInteger(msg.xp) || msg.xp < 0 || msg.xp > 1000000 ||
          !Number.isInteger(msg.tool) || msg.tool < 0 || msg.tool >= TOOLS.length ||
          (msg.trained !== undefined && typeof msg.trained !== 'boolean')) return
      if (!inCamp && msg.tool !== p.tool) return needCamp()
      before = growth(bag)
      p.xp = msg.xp
      if (!unlocked(p, msg.tool)) p.xp = toolCost(msg.tool)
      p.tool = msg.tool
      if (msg.trained !== undefined) {
        for (const skill of skillIds) {
          bag.skills.uses[skill] = msg.trained ? 3000 : 0
          bag.skills.forms[skill] = rank(bag, skill)
        }
      }
      message = '个人工法已更新'
      break
    }
    case 'treasure': {
      const solved = state.ruins.solved
      if (typeof msg.unlocked !== 'boolean') return
      if (msg.site === 'all') solved.fill(msg.unlocked)
      else if (Number.isInteger(msg.site) && msg.site >= 0 && msg.site < solved.length)
        solved[msg.site] = msg.unlocked
      else return
      if (state.projects && !msg.unlocked) {
        if (msg.site === 'all') state.projects.learned.fill(false)
        else state.projects.learned[msg.site] = false
      }
      return room.commitState()
    }
    case 'grant': {
      const { item, count } = msg
      if ((item !== 'all' && !isItem(item)) || !Number.isInteger(count) || count < 1 || count > 99) return
      // A repeated kit shouldn't turn owned relics into unrelated random items.
      const drops = (item === 'all' ? itemIds : [item])
        .filter((id) => items[id].kind !== 'relic' || !bag.counts[id])
        .map((id) => ({ item: id, count: items[id].kind === 'relic' ? 1 : count }))
      if (!drops.length) return room.tellBag(bag, ws, undefined, undefined, '已拥有该法宝')
      collect(bag, drops)
      message = item === 'all' ? '全套道具已发放' : items[item].name + ' ×' + drops[0].count
      break
    }
    case 'choices':
      if (!Number.isInteger(msg.count) || msg.count < 1 || msg.count > 99) return
      bag.choices += msg.count
      message = '珍稀道具自选 ×' + msg.count
      break
    case 'prepare':
    case 'recharge':
      if (msg.action === 'recharge' && msg.silent !== undefined && typeof msg.silent !== 'boolean') return
      bag.skills.qReadyAt = 0
      bag.skills.power = MAX_POWER
      if (msg.action === 'prepare') {
        bag.skills.combo = 2
        bag.skills.charged = true
        message = '连击、强化 Q 和神力已就绪'
      } else if (msg.action === 'recharge' && !msg.silent) message = '冷却已清除，神力已回满'
      break
    case 'pity':
      bag.misses = (bag.first ? dropRules.first : dropRules.pity) - 1
      message = '下一铲必掉落'
      break
    default:
      return
  }
  room.store.save(room.code, state, undefined, bag)
  if (before) {
    const after = growth(bag)
    if (!isDeepStrictEqual(before, after)) undo.set(bag, { before, after })
  }
  room.tellBag(bag, ws, undefined, undefined, message)
}

export function attach(vite: ViteDevServer) {
  const server = vite.httpServer
  if (!server) throw new Error('本机游戏需要 HTTP 服务')
  const rooms = createRooms(process.env.YUGONG_DEV_DIR || './data/dev', dispatch, undefined, 'yugong_dev_session')
  vite.middlewares.use((req, res, next) => {
    if (req.url?.startsWith('/api/')) return rooms.request(req, res)
    next()
  })
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (req.url === '/ws') rooms.upgrade(req, socket, head)
  })
  server.once('close', rooms.close)
}
