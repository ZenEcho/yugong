import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { WebSocket } from 'ws'
import { Lobby } from '../server/game.ts'
import { Store } from '../server/store.ts'
import { presetHours, type GMCommand } from '../shared/gm.ts'
import type { GameInput } from '../shared/net.ts'
import { MAX_POWER, rank, skillIds } from '../shared/skills.ts'
import { idx, LAYER } from '../shared/terrain.ts'
import { costs, relicRewards, unlocked, upgrades } from '../shared/tools.ts'
import { camp, stationFront } from '../shared/world.ts'
import { dispatch } from '../src/gm/server.ts'

function request(address = '127.0.0.1', origin = 'http://127.0.0.1:3789') {
  return { socket: { remoteAddress: address }, headers: { host: '127.0.0.1:3789', origin } } as IncomingMessage
}

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-gm-progress-'))
  const terrain = new Uint8Array(LAYER)
  terrain.fill(2, idx(120, 0, 150), idx(126, 0, 150))
  const store = new Store(dir, terrain)
  const lobby = new Lobby(store, terrain)
  t.after(() => {
    lobby.close()
    rmSync(dir, { recursive: true, force: true })
  })
  function player(code = '', key = 'a') {
    const messages: string[] = []
    const ws = {
      readyState: WebSocket.OPEN,
      send(packet: string | Uint8Array) {
        if (typeof packet !== 'string') return
        const event = JSON.parse(packet)
        if (event.t === 'bag') messages.push(event.message ?? '')
      },
    } as WebSocket
    const room = lobby.join(ws, { t: 'join', playerKey: key.repeat(32), code, name: key })!
    const member = room.members.get(ws)!
    const send = (cmd: GMCommand, req = request()) => dispatch(room, ws, { t: 'gm', ...cmd }, req)
    const play = (cmd: GameInput) => dispatch(room, ws, cmd, request())
    return { room, ws, member, bag: member.bag, messages, send, play }
  }
  const owner = player()
  return { owner, player, lobby, store }
}

test('GM presets set reachable levels and skills without changing the mountain, inventory or personal work', (t) => {
  const { owner, player, store } = fixture(t)
  const { bag, room, send } = owner
  const tab = player(room.code)
  const teammate = player(room.code, 'b')
  const initial = structuredClone(room.state)
  const p = bag.progress
  p.dug = 345
  p.roundDug = 123
  p.mastery[1] = 421
  p.nextDig = 9999
  bag.counts.oil = 17
  bag.choices = 2
  const expectedForms = {
    0: [0, 0, 0, 0, 0],
    2: [1, 1, 1, 1, 1],
    6: [2, 2, 1, 1, 1],
    8: [2, 2, 2, 2, 1],
    10: [2, 2, 2, 2, 2],
  }
  for (const hours of [...presetHours].reverse()) {
    send({ action: 'preset', hours })
    assert.equal(p.xp, hours * 3600)
    for (const kind of upgrades) assert.equal(p[kind], costs[kind].findLastIndex((xp) => xp <= p.xp))
    assert.deepEqual(skillIds.map((id) => bag.skills.forms[id]), expectedForms[hours])
    for (const skill of skillIds) assert.equal(rank(bag, skill), bag.skills.forms[skill])
    assert.equal(p.tool, { 0: 0, 2: 9, 6: 18, 8: 21, 10: 23 }[hours])
    assert(unlocked(p, p.tool))
    assert(!('slots' in p))
    assert.equal(p.dug, 345)
    assert.equal(p.roundDug, 123)
    assert.equal(p.nextDig, 9999)
    assert.deepEqual(p.mastery, [0, 421, 0, 0, 0, 0])
    assert.equal(bag.counts.oil, 17)
    assert.equal(bag.choices, 2)
    assert.deepEqual(room.state, initial)
    assert.deepEqual(store.bag(room.code, bag.owner), bag)
    assert.equal(tab.member.player.tool, p.tool)
    assert.equal(tab.member.player.forge, p.forge)
  }
  assert.equal(tab.messages.length, 5)
  assert.deepEqual(teammate.messages, [])
  assert.equal(teammate.bag.progress.xp, 0)
})

test('mastery awards each relic once and removes inaccessible equipment when lowered', (t) => {
  const { owner: { send, bag } } = fixture(t)
  const p = bag.progress
  for (const [family, item] of relicRewards.entries()) {
    send({ action: 'mastery', family, count: 299 })
    assert.equal(bag.counts[item], undefined)
    send({ action: 'mastery', family, count: 300 })
    send({ action: 'mastery', family, count: 7800 })
    send({ action: 'practice', xp: 0, tool: family + 18 })
    assert.equal(p.xp, 0)
    assert.equal(p.tool, family + 18)
    assert(unlocked(p, family))
    send({ action: 'mastery', family, count: 0 })
    assert.equal(p.tool, 0)
    send({ action: 'mastery', family, count: 300 })
    assert.equal(bag.counts[item], 1)
    assert.equal(bag.choices, 0)
  }
})

test('a local growth edit cannot bypass camp, even when undoing or lowering mastery', (t) => {
  const { owner: { send, play, bag, messages } } = fixture(t)
  send({ action: 'mastery', family: 1, count: 7800 })
  send({ action: 'practice', xp: 0, tool: 19 })
  const before = structuredClone(bag)
  play({ t: 'move', p: [160, 0, 313], pitch: 0, yaw: 0 })
  for (const cmd of [
    { action: 'preset', hours: 10 },
    { action: 'levels', max: true },
    { action: 'level', kind: 'forge', level: 4 },
    { action: 'level', kind: 'speed', level: 4 },
    { action: 'level', kind: 'stamina', level: 4 },
    { action: 'practice', xp: 0, tool: 1 },
    { action: 'mastery', family: 1, count: 0 },
    { action: 'undo' },
  ] satisfies GMCommand[]) {
    send(cmd)
    assert.match(messages.at(-1)!, /营地/)
    assert.deepEqual(bag, before)
  }
  play({ t: 'move', p: camp, pitch: 0, yaw: 0 })
  send({ action: 'undo' })
  assert.equal(bag.progress.tool, 0)
})

test('individual forms raise only missing requirements and omitting trained preserves practice', (t) => {
  const { owner: { send, bag, room } } = fixture(t)
  bag.skills.uses.echo = 899
  send({ action: 'skill', skill: 'pierce', form: 1 })
  assert.equal(bag.progress.xp, 180)
  assert.equal(bag.skills.uses.pierce, 8)
  send({ action: 'skill', skill: 'palm', form: 2 })
  assert.equal(bag.progress.xp, 34200)
  assert.equal(bag.skills.uses.palm, 220)
  assert.equal(bag.skills.forms.palm, 2)
  assert.equal(bag.skills.forms.pierce, 1)
  assert.equal(bag.skills.uses.echo, 899)
  assert.equal(bag.progress.forge, 0)
  assert(!room.state.ruins.solved.some(Boolean))
  send({ action: 'skill', skill: 'palm', form: 0 })
  assert.equal(bag.skills.forms.palm, 0)
  assert.equal(bag.skills.uses.palm, 220)
  assert.equal(bag.progress.xp, 34200)
  const before = structuredClone(bag.skills)
  send({ action: 'practice', xp: 36000, tool: 23 })
  assert.deepEqual(bag.skills, before)
  send({ action: 'practice', xp: 0, tool: 0, trained: false })
  assert(skillIds.every((id) => bag.skills.uses[id] === 0 && bag.skills.forms[id] === 0))
})

test('undo restores one personal growth change only, preserving all loot and combat controls', (t) => {
  const { owner: { send, bag, room, messages }, store } = fixture(t)
  for (const cmd of [
    { action: 'preset', hours: 8 },
    { action: 'practice', xp: 34500, tool: 19, trained: true },
    { action: 'skill', skill: 'wide', form: 2 },
    { action: 'level', kind: 'speed', level: 2 },
    { action: 'levels', max: true },
    { action: 'mastery', family: 0, count: 900 },
  ] satisfies GMCommand[]) {
    const before = structuredClone(bag.progress)
    const skills = structuredClone(bag.skills)
    send(cmd)
    assert.notDeepEqual(bag.progress, before)
    send({ action: 'undo' })
    assert.deepEqual(bag.progress, before)
    assert.deepEqual(bag.skills, skills)
  }
  assert.equal(bag.counts.magnet, 1)
  send({ action: 'level', kind: 'speed', level: 2 })
  send({ action: 'level', kind: 'speed', level: 5 })
  send({ action: 'level', kind: 'speed', level: 5 })
  send({ action: 'grant', item: 'oil', count: 5 })
  send({ action: 'choices', count: 1 })
  send({ action: 'choices', count: 99 })
  bag.skills.power = 0
  bag.skills.qReadyAt = Date.now() + 4000
  send({ action: 'prepare' })
  send({ action: 'undo' })
  assert.equal(bag.progress.speed, 2)
  assert.equal(bag.counts.oil, 5)
  assert.equal(bag.choices, 100)
  assert.equal(bag.skills.combo, 2)
  assert.equal(bag.skills.charged, true)
  assert.equal(bag.skills.power, MAX_POWER)
  assert.equal(bag.skills.qReadyAt, 0)
  assert.deepEqual(store.bag(room.code, bag.owner), bag)
  send({ action: 'undo' })
  assert.match(messages.at(-1)!, /没有可撤销/)
  assert.equal(bag.progress.speed, 2)
})

test('undo is scoped to the live bag and refuses to erase an ordinary hit or upgrade', (t) => {
  const { owner, player, lobby } = fixture(t)
  const { room, bag, messages, send, play } = owner
  const tab = player(room.code)
  const other = player(room.code, 'b')
  const separate = player()
  send({ action: 'preset', hours: 2 })
  for (const peer of [other, separate]) {
    peer.send({ action: 'undo' })
    assert.match(peer.messages.at(-1)!, /没有可撤销/)
  }
  tab.send({ action: 'undo' })
  assert.equal(bag.progress.xp, 0)
  send({ action: 'practice', xp: 12, tool: 0 })
  play({ t: 'move', p: stationFront('forge'), pitch: 0, yaw: 0 })
  play({ t: 'use', id: 'forge' })
  play({ t: 'upgrade', kind: 'speed' })
  play({ t: 'leaveStation' })
  send({ action: 'undo' })
  assert.match(messages.at(-1)!, /已变化/)
  assert.equal(bag.progress.speed, 1)
  send({ action: 'preset', hours: 6 })
  tab.play({ t: 'move', p: [120.5, 1, 150.5], yaw: 0, pitch: 0 })
  tab.play({ t: 'dig', origin: [120.5, 2.6, 150.5], dir: [0, -1, 0], fine: true })
  assert.equal(bag.progress.xp, 21601)
  send({ action: 'undo' })
  assert.match(messages.at(-1)!, /已变化/)
  assert.equal(room.terrain[idx(120, 0, 150)], 0)
  assert.equal(room.state.dug, 1)
  assert.equal(bag.progress.roundDug, 1)
  assert.equal(bag.progress.dug, 1)
  assert.equal(bag.progress.xp, 21601)
  send({ action: 'preset', hours: 8 })
  lobby.leave(room, owner.ws)
  lobby.leave(room, tab.ws)
  const rejoined = player(room.code)
  rejoined.send({ action: 'undo' })
  assert.match(rejoined.messages.at(-1)!, /没有可撤销/)
  assert.equal(rejoined.bag.progress.xp, 28800)
})

test('invalid and nonlocal GM requests cannot mutate a bag or replace its undo record', (t) => {
  const { owner: { send, bag, messages } } = fixture(t)
  send({ action: 'preset', hours: 2 })
  const original = structuredClone(bag)
  for (const cmd of [
    { action: 'preset', hours: 1 },
    { action: 'preset', hours: '10' },
    { action: 'mastery', family: -1, count: 300 },
    { action: 'mastery', family: 6, count: 300 },
    { action: 'mastery', family: 4, count: 1.5 },
    { action: 'mastery', family: 0, count: 1_000_001 },
    { action: 'skill', skill: 'unknown', form: 1 },
    { action: 'skill', skill: 'wide', form: -1 },
    { action: 'skill', skill: 'palm', form: 3 },
    { action: 'practice', xp: 0, tool: 0, trained: null },
    ...[0, 100, 2.5].map((count) => ({ action: 'choices', count })),
  ]) send(cmd as GMCommand)
  send({ action: 'prepare' }, request('192.0.2.1'))
  send({ action: 'undo' }, request('127.0.0.1', 'http://localhost:3789'))
  assert.deepEqual(bag, original)
  assert.equal(messages.length, 1)
  send({ action: 'undo' })
  assert.equal(bag.progress.xp, 0)
})

test('silent recharge syncs the skill bar without a notice while ordinary input remains available on the LAN', (t) => {
  const { owner, player, store } = fixture(t)
  const { room, member, bag, send, messages, ws } = owner
  const tab = player(room.code)
  const remote = request('192.0.2.9', 'http://192.0.2.1:3789')
  dispatch(room, ws, { t: 'move', p: [120, 1, 150], yaw: 1, pitch: 0 }, remote)
  assert.deepEqual(member.player.p, [120, 1, 150])
  bag.skills.qReadyAt = 9999
  bag.skills.power = 1
  bag.skills.combo = 1
  send({ action: 'recharge', silent: true }, remote)
  send({ action: 'recharge', silent: 1 } as unknown as GMCommand)
  assert.equal(bag.skills.power, 1)
  assert.deepEqual(messages, [])
  send({ action: 'recharge', silent: true })
  assert.deepEqual(messages, [''])
  assert.deepEqual(tab.messages, [''])
  assert.equal(bag.skills.qReadyAt, 0)
  assert.equal(bag.skills.power, MAX_POWER)
  assert.equal(bag.skills.combo, 1)
  assert.equal(bag.skills.charged, false)
  assert.deepEqual(store.bag(room.code, bag.owner), bag)
  send({ action: 'recharge' })
  assert.match(messages.at(-1)!, /已回满/)
  assert.equal(tab.messages.at(-1), '')
})
