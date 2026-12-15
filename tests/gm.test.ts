import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { Scene } from 'three'
import { WebSocket } from 'ws'
import { register } from './helpers/accounts.ts'
import { createGame } from '../server/app.ts'
import { Lobby } from '../server/game.ts'
import { roll } from '../server/loot.ts'
import { Store } from '../server/store.ts'
import type { GMCommand } from '../shared/gm.ts'
import { itemIds, items } from '../shared/items.ts'
import { initialRuins } from '../shared/ruins.ts'
import { MAX_POWER } from '../shared/skills.ts'
import { makeTerrain } from '../shared/terrain.ts'
import { costs, upgrades } from '../shared/tools.ts'
import { camp, H } from '../shared/world.ts'
import { Forest } from '../src/forest.ts'
import { dispatch } from '../src/gm/server.ts'
import { destinations, fly, teleport } from '../src/gm/travel.ts'
import { Relics } from '../src/ruins.ts'
import { Walker } from '../src/walker.ts'

test('only desktop builds include the GM modules, shortcut and styles', async () => {
  const { build } = await import('vite')
  const { build: bundle } = await import('esbuild')
  const gmModule = /[/\\]gm[/\\]/
  for (const mode of ['production', 'desktop']) {
    const desktop = mode === 'desktop'
    const result = await build({ mode, logLevel: 'silent', build: { write: false } })
    const modules: string[] = []
    let script = '', css = ''
    for (const output of Array.isArray(result) ? result : [result]) {
      assert('output' in output)
      for (const file of output.output) {
        if (file.type === 'chunk') {
          modules.push(...Object.keys(file.modules).filter((id) => gmModule.test(id)))
          script += file.code
        } else if (file.fileName.endsWith('.css')) css += Buffer.from(file.source).toString()
      }
    }
    assert.equal(modules.length > 0, desktop)
    assert.equal(modules.some((id) => id.endsWith('panel.ts')), desktop)
    assert(!modules.some((id) => id.endsWith('server.ts')))
    assert.equal(script.includes('Backquote'), desktop)
    assert.equal(/gm-panel|GM 调试/.test(script), desktop)
    assert.equal(/#gm-/.test(css), desktop)
    const server = await bundle({
      entryPoints: [desktop ? 'server/local.ts' : 'server/index.ts'],
      platform: 'node',
      bundle: true,
      write: false,
      metafile: true,
      external: ['bufferutil', 'utf-8-validate'],
    })
    assert.equal(Object.keys(server.metafile.inputs).some((id) => gmModule.test(id)), desktop)
  }
})

test(
  'normal room server ignores GM messages even from same-origin localhost',
  { timeout: 10000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'yugong-no-gm-'))
    const app = createGame(dir)
    t.after(async () => {
      await app.close()
      rmSync(dir, { recursive: true, force: true })
    })
    app.server.listen(0, '127.0.0.1')
    await once(app.server, 'listening')
    const address = app.server.address()
    assert(address && typeof address !== 'string')
    const host = '127.0.0.1:' + address.port
    assert.equal((await (await fetch('http://' + host + '/api/health')).json()).gm, false)
    const { cookie } = await register(host)
    const ws = new WebSocket('ws://' + host + '/ws', { origin: 'http://' + host, headers: { cookie } })
    await once(ws, 'open')
    ws.send(JSON.stringify({ t: 'join', code: '' }))
    await once(ws, 'message')
    const pong = new Promise<void>((resolve) => {
      ws.on('message', (data) => {
        if (JSON.parse(data.toString()).t === 'pong') resolve()
      })
    })
    ws.send(JSON.stringify({ t: 'gm', action: 'levels', max: true }))
    ws.send(JSON.stringify({ t: 'gm', action: 'grant', item: 'all', count: 5 }))
    ws.send(JSON.stringify({ t: 'ping', sent: 1 }))
    await pong
    const [room] = app.lobby.rooms.values()
    const [member] = room.members.values()
    assert.equal(room.state.version, 0)
    assert.equal(member.bag.progress.tool, 0)
    assert.deepEqual(member.bag.counts, {})
    assert.equal(room.store.bag(room.code, member.bag.owner), undefined)
  },
)

test('desktop serves its own UI and accepts presets only from the local origin', { timeout: 10000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'yugong-desktop-'))
  writeFileSync(join(root, 'index.html'), '<title>Desktop GM</title>')
  const app = createGame(join(root, 'data'), dispatch, resolve(root))
  t.after(async () => {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const address = app.server.address()
  assert(address && typeof address !== 'string')
  const host = '127.0.0.1:' + address.port
  const local = 'http://' + host
  assert.equal(await (await fetch(local)).text(), '<title>Desktop GM</title>')
  for (const path of ['/admin', '/admin/', '/admin?from=bookmark']) {
    const page = await fetch(local + path)
    assert.equal(page.status, 200)
    assert.equal(await page.text(), '<title>Desktop GM</title>')
  }
  assert.equal((await (await fetch(local + '/api/health')).json()).gm, true)
  const { cookie } = await register(host)
  const url = 'ws://' + host + '/ws'
  const foreign = new WebSocket(url, { origin: 'https://unrelated.example', headers: { cookie } })
  await assert.rejects(once(foreign, 'open'), /403/)
  const anonymous = new WebSocket(url, { origin: local })
  await assert.rejects(once(anonymous, 'open'), /401/)
  assert.equal(app.lobby.rooms.size, 0)
  const ws = new WebSocket(url, { origin: local, headers: { cookie } })
  await once(ws, 'open')
  ws.send(JSON.stringify({ t: 'join', code: '' }))
  await once(ws, 'message')
  const [room] = app.lobby.rooms.values()
  const pong = new Promise<void>((done) => ws.on('message', (data) => {
    if (JSON.parse(data.toString()).t === 'pong') done()
  }))
  ws.send(JSON.stringify({ t: 'gm', action: 'preset', hours: 10 }))
  ws.send(JSON.stringify({ t: 'ping', sent: 1 }))
  await pong
  const [member] = room.members.values()
  assert.equal(member.bag.progress.xp, 36_000)
  assert.equal(room.store.bag(room.code, member.bag.owner)?.progress.xp, 36_000)
})

function request(remoteAddress = '127.0.0.1', host = 'localhost:5173', origin = 'http://' + host) {
  return { socket: { remoteAddress }, headers: { host, origin } } as IncomingMessage
}

function peer() {
  const events: string[] = []
  const ws = {
    readyState: WebSocket.OPEN,
    send(packet: string | Uint8Array) {
      if (typeof packet === 'string') events.push(JSON.parse(packet).t)
    },
  } as WebSocket
  return { events, ws }
}

test('GM is restricted to local same-origin members, validates changes and respects bag ownership', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'yugong-gm-'))
  const terrain = new Uint8Array([1, 2, 3])
  const store = new Store(dir, terrain)
  const lobby = new Lobby(store, terrain)
  t.after(() => {
    lobby.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const owner = peer(),
    tab = peer(),
    other = peer()
  const playerKey = 'a'.repeat(32)
  const room = lobby.join(owner.ws, { t: 'join', code: '', name: '', playerKey })!
  const code = room.code
  room.join(tab.ws, '', playerKey)
  room.join(other.ws, '', 'b'.repeat(32))
  const { state } = room
  const bag = room.members.get(owner.ws)!.bag
  const send = (cmd: GMCommand, req = request()) => dispatch(room, owner.ws, { t: 'gm', ...cmd }, req)
  for (const req of [
    request('192.0.2.1'),
    request('::1', 'game.example'),
    request('127.0.0.1', 'localhost:5173', 'https://unrelated.example'),
    request('::1', 'localhost:5173', ''),
  ])
    send({ action: 'levels', max: true }, req)
  dispatch(room, peer().ws, { t: 'gm', action: 'levels', max: true }, request())
  send({ action: 'level', kind: 'forge', level: costs.forge.length })
  send({ action: 'level', kind: 'speed', level: 2.5 })
  send({ action: 'treasure', site: -1, unlocked: true })
  for (const count of [0, 1.5, 100]) send({ action: 'grant', item: 'all', count })
  assert.equal(state.version, 0)
  assert.deepEqual(bag.counts, {})
  assert.deepEqual(owner.events, [])

  send({ action: 'grant', item: 'all', count: 4 })
  send({ action: 'grant', item: 'all', count: 1 })
  for (const id of itemIds) assert.equal(bag.counts[id], items[id].kind === 'relic' ? 1 : 5)
  assert.deepEqual(bag.quick, itemIds.slice(0, 3))
  assert.deepEqual(tab.events, ['bag', 'bag'])
  assert.deepEqual(other.events, [])
  bag.skills.power = 0
  bag.skills.qReadyAt = Date.now() + 6000
  send({ action: 'recharge' })
  assert.equal(bag.skills.power, MAX_POWER)
  assert.equal(bag.skills.qReadyAt, 0)
  for (let i = 0; i < 2; i++) {
    send({ action: 'pity' })
    assert(roll(bag, 1, () => 0.5))
  }
  send({ action: 'grant', item: 'oil', count: 3 })
  assert.equal(store.bag(code, bag.owner)?.counts.oil, 8)
  assert.deepEqual(room.members.get(other.ws)?.bag.counts, {})

  send({ action: 'levels', max: true }, request('::1', '[::1]:5173'))
  for (const kind of upgrades) assert.equal(bag.progress[kind], costs[kind].length - 1)
  send({ action: 'level', kind: 'speed', level: 2 })
  send({ action: 'practice', xp: 35000, tool: 22, trained: true })
  assert.equal(bag.progress.tool, 22)
  assert.equal(bag.skills.forms.palm, 2)
  assert.equal(room.members.get(other.ws)?.bag.progress.xp, 0)
  assert.equal(room.members.get(other.ws)?.bag.skills.forms.palm, 0)
  send({ action: 'treasure', site: 'all', unlocked: true })
  send({ action: 'treasure', site: 2, unlocked: false })
  assert.equal(state.version, 2)
  assert.equal(bag.progress.speed, 2)
  assert.deepEqual(state.ruins.solved, [true, true, false, true])
  assert.equal(state.dug, 0)
  assert.deepEqual(other.events, ['state', 'state'])
  assert.deepEqual(store.load(code)?.state, state)
  send({ action: 'levels', max: false })
  for (const kind of upgrades) assert.equal(bag.progress[kind], 0)
})

test('GM travel uses walkable destinations and respects rock and world bounds', (t) => {
  const terrain = makeTerrain()
  const scene = new Scene()
  const relics = new Relics(scene, terrain)
  const forest = new Forest(scene, terrain)
  t.after(() => {
    relics.dispose()
    forest.dispose()
  })
  const w = new Walker(terrain, relics, forest)
  const ruins = initialRuins()
  for (const displaced of [false, true]) {
    ruins.displaced.fill(displaced)
    relics.sync(ruins)
    for (const dest of destinations(ruins)) {
      assert(teleport(w, dest.p, dest.yaw, dest.pitch), dest.name)
      assert(w.ground, dest.name)
      assert.deepEqual(w.checkpoint, dest.p)
    }
  }
  teleport(w, camp, 0, 0)
  assert(!teleport(w, [160, 0, 200]))
  assert(!teleport(w, [0, H + 101, 0]))
  assert(!teleport(w, [NaN, 0, 0]))
  assert.deepEqual(w.p, camp)
  w.keys.add('Space')
  fly(w, 0.01)
  assert(w.y > 0 && !w.ground)
  w.keys.clear()
  w.keys.add('KeyC')
  fly(w, 0.01)
  assert(w.ground)
  assert.deepEqual(w.p, camp)
})
