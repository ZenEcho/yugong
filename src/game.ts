import { photo } from './saves.ts'
import { camp, mill, isStation, stationInReach, type StationId } from '../shared/world.ts'
import { Abilities } from './abilities.ts'
import { links, linkIds, linked, skillIds, rank, formNames, skillLabel, skillForm } from '../shared/skills.ts'
import * as T from 'three'
import type { Connection, GameEvent, Player, State, Vec } from '../shared/net.ts'
import { swingDelay, reach, upgrades, canUpgrade, TOOLS, unlocked } from '../shared/tools.ts'
import {
  active,
  available,
  items,
  itemIds,
  pickupTargets,
  type Item,
  type Bag,
  type Loot,
} from '../shared/items.ts'
import { Treasures } from './treasures.ts'
import { quickBar } from './satchel.ts'
import { actions, sites, sitePoint } from '../shared/ruins.ts'
import { get, ray, xyz } from '../shared/terrain.ts'
import { learned, mountainName, projectNames, routePoint } from '../shared/projects.ts'
import { CampStations } from './camp-stations.ts'
import { CampMap } from './camp-map.ts'
import { toolGlyph } from './tool-glyph.ts'
import { Survey } from './survey.ts'
import { cinematic, renderScale, type Quality } from './quality.ts'
import { Film } from './film.ts'
import { Scans } from './scans.ts'
import { Mountain } from './mesh.ts'
import { Skylight } from './skylight.ts'
import { Relics } from './ruins.ts'
import { Hands, Companion, Dust, colors, clearModel } from './models.ts'
import { disposeTrees } from './pine.ts'
import { Valley } from './valley.ts'
import { Outcrops } from './outcrop.ts'
import { Walker } from './walker.ts'
import { sound } from './audio.ts'
import { prologue } from './prologue.ts'
import { touchMode } from './touch.ts'

type Welcome = Extract<GameEvent, { t: 'welcome' }>
export type Preferences = {
  quality: Quality
  sensitivity: number
  volume: number
  motion: boolean
}
const $ = (id: string) => document.getElementById(id)!
const V = T.Vector3
const campPitch = 0.34
const distance = (p: Vec, q: Vec) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
export const fmt = (n: number) => n.toLocaleString('zh-CN')
const v3 = new V()
const set = (id: string, content: string) => {
  const el = $(id)
  if (el.textContent !== content) el.textContent = content
}

export class Game {
  declare gm?: import('./gm/panel.ts').GMPanel
  canvas = $('world') as HTMLCanvasElement
  renderer: T.WebGLRenderer
  scene = new T.Scene()
  camera = new T.PerspectiveCamera(77, 1, 0.052, 960)
  lamp = new T.PointLight(0xffdfad, 0, 19, 1.5)
  scans = new Scans(this.scene)
  film: Film
  skylight: Skylight
  mountain: Mountain
  valley: Valley
  outcrops = new Outcrops()
  relics: Relics
  walker: Walker
  hands = new Hands()
  dust: Dust
  skills: Abilities
  private pendingImpacts: Array<(() => void) | undefined> = []
  friends = new Map<string, Companion>()
  labels: HTMLDivElement[] = []
  treasures = new Treasures(this.scene)
  bag: Bag
  loot: Loot
  private clockOffset: number
  private currentDrop?: string
  private currentTool = -1
  private bar = ''
  private freePending = false
  players: Player[] = []
  state: State
  id: string
  code: string
  a: Uint8Array
  ready: Promise<void>
  prefs: Preferences
  send: Connection['send']
  alert: (s: string) => void
  victory: () => void
  playing = false
  disposed = false
  frame = 0
  last = 0
  shake = 0
  t = 0
  lastRender = 0
  nextMove = 0
  nextDig = 0
  nextUI = 0
  nextShade = 0
  private frameCount = 0
  private sampleStart = 0
  private nextPing = 0
  private lastPong = 0
  mountainChanged = false
  left = false
  right = false
  light = true
  material = 1
  lastMove = ''
  currentAction?: string
  pendingStation?: StationId
  remaining?: Vec
  private campMap = new CampMap(this.scene)
  private campStations = new CampStations(this.scene)
  readonly survey: Survey
  private nextSurvey = 0
  tracked = -1
  onExplore?: () => void
  canManage = false
  cutsAt = 0
  snapshot = ''
  after = ''
  constructor(
    w: Welcome,
    prefs: Preferences,
    send: Connection['send'],
    alert: (s: string) => void,
    victory: () => void,
  ) {
    this.renderer = new T.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    })
    this.renderer.autoClear = false
    this.renderer.toneMapping = T.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    this.film = new Film(this.renderer)
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.renderer.setClearColor(0xacbec3)
    this.scene.fog = new T.FogExp2(0xb5cdd2, 0.00223)
    this.scene.environmentIntensity = 0.715
    this.scene.add(this.lamp)
    this.id = w.id
    this.state = w.state
    this.clockOffset = w.now - Date.now()
    this.bag = w.bag
    this.loot = w.loot
    this.treasures.sync(this.loot)
    this.code = w.code
    this.a = w.terrain
    this.canManage = !!w.canManage
    this.survey = new Survey(w.terrain)
    this.campMap.sync(w.state.projects)
    set('mountName', mountainName(w.state.projects?.round ?? 1))
    this.prefs = prefs
    this.send = send
    this.alert = alert
    this.victory = victory
    this.mountain = new Mountain(this.scene, w.terrain, this.scans)
    const visible = this.mountain.visible
    this.skylight = new Skylight(visible)
    this.valley = new Valley(this.scene, visible, this.scans)
    this.valley.forest.mountain = this.mountain
    this.mountain.watercourse.value = this.valley.stream.centerline
    this.dust = new Dust(this.scene, this.valley.mist)
    this.skills = new Abilities(this)
    this.relics = new Relics(this.scene, visible)
    this.relics.sync(w.state.ruins)
    this.walker = new Walker(visible, this.relics, this.valley.forest)
    this.mountain.onCommit = (patch) => {
      this.pendingImpacts.shift()?.()
      this.skylight.update(patch)
      this.film.reset()
      this.outcrops.invalidate(this.mountain, patch)
      this.relics.sync(this.state.ruins)
      this.mountainChanged = true
      this.walker.safe()
    }
    this.walker.p = w.players.find((p) => p.id === w.id)?.p ?? [...camp]
    this.walker.pitch = campPitch
    this.hands.set(w.bag.progress.tool, w.bag.progress.forge)
    this.syncFriends(w.players)
    $('room').textContent = this.code
    set('fps', '— FPS')
    set('latency', '— ms')
    this.hud()
    this.resize()
    this.ready = Promise.all([this.mountain.ready, this.scans.ready, this.valley.forest.ready,
      this.hands.ready, this.outcrops.ready, this.scans.reliefReady]).then(() => undefined)
    this.findLast()
    this.last = performance.now()
    this.ready.then(
      () => {
        if (this.disposed) return
        this.skylight.apply(this.scene)
        this.loop(performance.now())
      },
      () => {},
    )
  }
  syncFriends(players: Player[]) {
    const same =
      this.players.length === players.length && players.every((p, i) =>
        p.id === this.players[i].id && p.name === this.players[i].name)
    this.players = players
    for (const [id, b] of this.friends) {
      if (!players.some((p) => p.id === id)) {
        clearModel(b.body)
        this.friends.delete(id)
      }
    }
    for (const p of players) {
      if (p.id === this.id) continue
      const friend = this.friends.get(p.id)
      if (friend) {
        if (friend.sync(p)) this.skylight.apply(friend.grip)
      } else {
        const model = new Companion(p, this.hands.tools.palette, cinematic(this.prefs.quality))
        this.skylight.apply(model.body)
        this.scene.add(model.body)
        this.friends.set(p.id, model)
      }
    }
    if (same) return
    set('population', players.length + ' / 5')
    const names = $('names')
    names.replaceChildren()
    for (const player of players) {
      const line = document.createElement('div'),
        sign = document.createElement('i')
      sign.textContent = '◆'
      sign.style.color = colors[player.slot]
      line.append(sign, player.name + (player.id === this.id ? ' · 我' : ''))
      names.append(line)
    }
  }
  resize() {
    this.camera.aspect = innerWidth / innerHeight
    this.camera.fov = touchMode() ? 77 + 25 * Math.max(0, 1 - this.camera.aspect) : 77
    this.camera.near = Math.min(0.03, 0.1 / this.camera.aspect)
    this.camera.updateProjectionMatrix()
    const { quality } = this.prefs
    const ultra = cinematic(quality)
    this.renderer.shadowMap.enabled = quality !== 'low'
    this.renderer.shadowMap.needsUpdate = true
    this.mountain.setUltra(ultra)
    this.scans.setUltra(ultra)
    this.relics.setUltra(ultra)
    this.hands.setUltra(ultra, this.scene)
    if (ultra !== this.skylight.ultra.value) {
      void this.hands.ready.then(() => {
        if (this.disposed || ultra !== cinematic(this.prefs.quality)) return
        for (const friend of this.friends.values()) {
          friend.surfaces(this.hands.tools.palette, ultra)
          this.skylight.apply(friend.grip)
        }
      })
    }
    this.skylight.ultra.value = ultra
    const gl = this.renderer.getContext()
    const limit = Math.min(this.renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
      ...gl.getParameter(gl.MAX_VIEWPORT_DIMS))
    this.valley.configure(quality, limit)
    this.outcrops.configure(quality, this.scene, this.skylight)
    const { position, target } = this.valley.distant
    this.skylight.sunSlope.value.set(position.x - target.position.x, position.z - target.position.z)
      .divideScalar(position.y - target.position.y)
    if (ultra) this.skylight.apply(this.scene)
    this.renderer.setPixelRatio(renderScale(quality, innerWidth, innerHeight, devicePixelRatio, limit, touchMode()))
    this.renderer.setSize(innerWidth, innerHeight, false)
    this.film.resize(this.camera, quality, this.valley.weather)
  }
  camp() {
    this.walker.p = [...camp]
    this.walker.yaw = 0
    this.walker.pitch = campPitch
    this.walker.checkpoint = [...camp]
    this.move()
  }
  stop() {
    this.pendingStation = undefined
    // Flush the final pose before opening a menu between movement updates.
    if (this.playing) this.move()
    this.skills.cancel()
    sound.setWater(0)
    this.playing = false
    this.walker.keys.clear()
    this.walker.stick = undefined
    this.walker.jumpQueued = false
    this.left = this.right = false
  }
  start() {
    this.playing = true
    this.last = performance.now()
    this.sampleStart = 0
    this.frameCount = 0
    this.canvas.hidden = false
    $('hud').hidden = false
    $('touchLight').setAttribute('aria-pressed', String(this.light))
  }
  pong(sent: number, serverTime: number) {
    this.lastPong = performance.now()
    this.clockOffset = serverTime - Date.now() + (this.lastPong - sent) / 2
    this.showLatency(this.lastPong - sent)
  }
  private showLatency(ms: number) {
    set('latency', (ms < 1 ? '<1' : Math.round(ms)) + ' ms')
  }
  private metrics(now: number) {
    // Measure rendered frames in real time, independent of the physics time cap.
    if (!this.sampleStart) this.sampleStart = now
    else this.frameCount++
    const elapsed = now - this.sampleStart
    if (elapsed >= 500) {
      set('fps', Math.round((this.frameCount * 1000) / elapsed) + ' FPS')
      this.frameCount = 0
      this.sampleStart = now
    }
    if (now < this.nextPing) return
    const sent = performance.now()
    if (this.nextPing && !this.lastPong) {
      // A running server can still be on the previous build after a client refresh.
      this.nextPing = now + 5000
      fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(4000) })
        .then((res) => res.ok)
        .catch(() => false)
        .then((ok) => {
          if (this.disposed || this.lastPong) return
          if (ok) this.showLatency(performance.now() - sent)
          else set('latency', '— ms')
        })
      return
    }
    if (now - this.lastPong > 6000) set('latency', '— ms')
    this.nextPing = now + 2000
    this.send({ t: 'ping', sent })
  }
  look(x: number, y: number) {
    const r = this.prefs.sensitivity * 0.00004
    this.walker.yaw -= x * r
    this.walker.pitch = T.MathUtils.clamp(this.walker.pitch - y * r, -1.54, 1.54)
  }
  move() {
    const w = this.walker
    const pose = [w.x, w.y, w.z, w.pitch, w.yaw].join()
    if (this.lastMove === pose) return
    this.lastMove = pose
    const p = w.p
    if (this.pendingStation && stationInReach(p) !== this.pendingStation) this.pendingStation = undefined
    this.send({ t: 'move', p, yaw: w.yaw, pitch: w.pitch })
  }
  now() {
    return Date.now() + this.clockOffset
  }
  inventory(m: Extract<GameEvent, { t: 'bag' | 'loot' }>) {
    if (m.t === 'loot') {
      this.loot = m.loot
      this.treasures.sync(this.loot)
      this.currentDrop = undefined
    } else {
      this.clockOffset = m.now - Date.now()
      const before = this.bag
      this.bag = m.bag
      const notices: string[] = []
      const prev = before.progress, p = m.bag.progress
      if (prev.tool !== p.tool || prev.forge !== p.forge) this.hands.set(p.tool, p.forge)
      if (p.xp !== prev.xp) {
        const names = TOOLS.filter((_, i) => !unlocked(prev, i) && unlocked(p, i))
        for (const key of skillIds) {
          if (rank(m.bag, key) > rank(before, key)) names.push(formNames[key][rank(m.bag, key)])
        }
        for (const key of linkIds) {
          if (key === 'pierce' && !learned(this.state, 0)) continue
          if (linked(m.bag, key) && !linked(before, key)) names.push(links[key].label)
        }
        if (names.length && !m.message) {
          notices.push('解锁 · ' + names.join('、'))
          sound.win()
        }
      }
      if (upgrades.some((kind) => prev[kind] !== p[kind]) ||
          skillIds.some((id) => before.skills.forms[id] !== m.bag.skills.forms[id])) {
        sound.tone(587, 0.9, 0.16)
        sound.tone(880, 1.3, 0.11, 0.12)
      } else if (prev.tool !== p.tool) {
        sound.tone(220 + p.tool % 6 * 44, 0.32, 0.09)
      }
      if (!m.message && m.bag.choices > before.choices) notices.push('珍稀自选 ×' + (m.bag.choices - before.choices))
      this.hud()
      if (m.message) notices.push(m.message)
      if (m.teleport) {
        this.walker.p = m.teleport
        this.walker.safe()
        this.move()
        sound.tone(330, 0.65, 0.1, 0, 825)
      }
      if (m.gained && Object.keys(m.gained).length) {
        const gained = m.gained
        notices.push(
          '获得 · ' +
            itemIds
              .filter((id) => gained[id])
              .map((id) => items[id].name + ' ×' + gained[id])
              .join('、'),
        )
        sound.tone(784, 0.38, 0.11)
        sound.tone(1175, 0.58, 0.08, 0.09)
      }
      if (notices.length) this.alert(notices.join('　'))
    }
    this.nextUI = 0
  }
  activate(id: Item | null, slot?: number) {
    if (id ? !available(this.bag, id, this.now()) : slot === undefined) return
    if (id === 'recall') {
      if (active(this.bag, id, this.now()) && this.bag.anchor) {
        if (this.walker.blocked(...this.bag.anchor)) return this.alert('落脚点已被掩埋')
      } else if (!this.walker.ground) return this.alert('落地后再使用')
    }
    this.move()
    if (slot !== undefined) this.send({ t: 'quick', slot })
    else if (id) this.send({ t: 'activate', item: id })
  }
  input(key: string) {
    const w = this.walker
    if (/^Digit[123]$/.test(key)) {
      const slot = Number(key.at(-1)) - 1
      this.activate(this.bag.quick[slot], slot)
      return
    }
    if (key === 'KeyE') {
      this.hints()
      if (this.currentDrop) {
        this.move()
        this.send({ t: 'pickup', id: this.currentDrop })
        return
      }
    }
    if (key === 'KeyF') {
      this.light = !this.light
      $('touchLight').setAttribute('aria-pressed', String(this.light))
      return
    }
    if (key === 'KeyQ' || key === 'KeyR') return this.skills.press(key)
    if (key === 'KeyE' && this.currentAction) {
      this.move()
      if (isStation(this.currentAction)) {
        if (this.pendingStation === this.currentAction) return
        this.pendingStation = this.currentAction
      }
      this.send({ t: 'use', id: this.currentAction })
      return
    }
    w.keys.add(key)
  }
  dig(fine: boolean) {
    if (this.skills.aiming || this.t < this.nextDig || !this.playing || this.state.total === this.state.dug)
      return
    const origin = this.camera.position.toArray() as Vec,
      dir = this.camera.getWorldDirection(v3).toArray() as Vec
    const now = this.now()
    // Precision and prepared cuts must still hit the surface the player could see.
    const terrain = fine || this.bag.armed ? this.mountain.visible : this.a
    const target = ray(terrain, origin, dir, reach(this.bag, now))
    const delay = target ? swingDelay(this.bag, fine, now) : 420
    const duration = delay
      ? delay / 1000
      : this.freePending
        ? swingDelay(this.bag, true, now) / 1000
        : 0
    this.freePending = !duration
    this.nextDig = this.t + duration
    this.hands.swing(this.t, Math.max(0.15, duration))
    sound.noise(375, 0.22, 0.36)
    if (!target) return
    this.material = this.a[target.i]
    this.move()
    this.send({ t: 'dig', origin, dir, fine, target: target.i })
  }
  patch(m: Extract<GameEvent, { t: 'patch' | 'state' }>) {
    const prev = this.state,
      s = (this.state = m.state)
    if (m.t === 'patch') {
      this.survey.update(m.indices, m.fallen)
      const d = distance(m.p, this.walker.p)
      const mine = m.by === this.id,
        effect = m.effect,
        tool = m.tool ?? 0, forge = m.forge ?? 0
      // Worker commits are FIFO. Keep the shockwave and the new opening on the same frame.
      this.pendingImpacts.push(effect ? () => this.skills.impact(effect, mine, d) : undefined)
      this.mountain.update(m.indices)
      if (m.fallen) {
        if (d < 50 || m.fallen > 1200) {
          this.shake = Math.min(1, 0.12 + m.fallen / 260)
          sound.noise(143, 0.5 + this.shake, 0.85)
          const stride = Math.max(1, Math.floor(m.indices.length / 10))
          for (let i = 0; i < m.indices.length; i += stride)
            this.dust.emit(xyz(m.indices[i]), 7, Math.min(8, Math.cbrt(m.fallen)))
        }
      } else {
        if (!effect && d < 42) {
          this.dust.emit(m.p, Math.min(53, 14 + m.indices.length), Math.min(2.5, 1 + m.indices.length / 120))
          if (m.indices.length >= 8) this.dust.wave(m.p, this.camera.position, tool, forge)
          sound.impact(mine ? this.material : 2, mine ? 0 : d, tool)
          if (mine) this.shake = 0.043 + forge * 0.011
        }
        if (mine) {
          const hit = $('hit')
          hit.textContent =
            (effect ? skillLabel(effect) + ' ' : '') + '+' + fmt(m.indices.length) + ' 方'
          hit.classList.toggle('special', !!effect)
          hit.classList.remove('pop')
          void hit.offsetWidth
          hit.classList.add('pop')
        }
      }
      if (this.remaining && !get(this.a, ...this.remaining)) this.remaining = undefined
    }
    const project = s.projects?.done.findIndex((done, i) => done && !prev.projects?.done[i]) ?? -1
    if (project >= 0) {
      this.campMap.sync(s.projects)
      this.alert('工程 · ' + projectNames[Math.floor(project / 3)][project % 3])
      if (this.tracked >= 0 && s.projects?.done[3 * this.tracked]) this.tracked = -1
      sound.project(project)
      if (project >= 6) this.shake = Math.max(this.shake, 0.2)
    }
    if (JSON.stringify(prev.ruins) !== JSON.stringify(s.ruins) || m.t === 'patch') {
      if (m.t === 'state') this.relics.sync(s.ruins)
      s.ruins.solved.forEach((unlocked, i) => {
        if (!prev.ruins.solved[i] && unlocked) {
          sound.win()
          this.alert('获得「' + sites[i].reward + '」' + (i === 2 ? (touchMode() ? ' · 长按穿山劲施放横断' : ' · 长按 Q 施放横断') : ''))
        }
        if (s.ruins.displaced[i] && !prev.ruins.displaced[i] && !unlocked)
          this.alert(sites[i].reward + ' 已移至营地')
      })
      if (!prev.ruins.sluice && s.ruins.sluice) this.alert('泉水已通')
      if (!prev.ruins.lit && s.ruins.lit) this.alert('天光入井')
    }
    this.hud()
    if (prev.dug < prev.total && s.dug === s.total) {
      this.stop()
      // Keep the victory flyover and photo aligned with the real-time dialog even at low FPS.
      this.cutsAt = performance.now()
      this.camp()
      this.walker.pitch = 0.1
      $('hud').hidden = true
      sound.win()
      this.victory()
    }
  }
  hud() {
    const s = this.state,
      ratio = s.dug / s.total
    const complete = s.total === s.dug
    set(
      'percent',
      complete
        ? '100%'
        : ratio < 0.0001 && s.dug > 0
          ? fmt(s.dug) + ' 方'
          : Math.min(99.99, Math.floor(ratio * 10000) / 100).toFixed(2) + '%',
    )
    $('progress').style.width = ratio * 100 + '%'
    const p = this.bag.progress
    if (this.currentTool !== p.tool) {
      this.currentTool = p.tool
      $('tool').querySelector('svg')!.outerHTML = toolGlyph(p.tool)
      set('toolName', TOOLS[p.tool])
    }
    this.skills.hud()
    this.walker.setStaminaLevel(p.stamina)
    this.showStamina()
    this.toolInfo()
  }
  private toolInfo() {
    const p = this.bag.progress
    const ready = upgrades.some((kind) => canUpgrade(p, kind))
    const info = ready ? '锻造台可升级' : fmt(p.roundDug) + ' 方'
    $('toolInfo').classList.toggle('available', ready)
    set('toolInfo', '铲速 ' + (p.speed + 1) + ' 阶  ·  ' + info)
  }
  private showStamina() {
    const w = this.walker
    const bar = $('stamina') as HTMLMeterElement
    if (bar.max !== w.maxStamina) bar.max = w.maxStamina
    const value = Math.ceil(w.stamina)
    if (bar.value !== value) bar.value = value
    bar.classList.toggle('tired', w.exhausted || value < 0.22 * bar.max)
  }
  findLast() {
    const s = this.state
    const guide = learned(s, 1) && skillForm(this.bag, 'echo') >= 1
    if (s.dug === s.total || s.dug < s.total * (guide ? 0.90 : 0.99)) {
      this.remaining = undefined
      return
    }
    if (this.remaining && this.t < this.nextSurvey) return
    this.remaining = this.survey.nearest(this.walker.p)
    this.nextSurvey = this.t + 0.65
  }
  hints() {
    const w = this.walker,
      eye = this.camera.position.toArray() as Vec,
      dir = this.camera.getWorldDirection(v3).toArray() as Vec
    const s = this.state,
      rs = s.ruins
    const ms = this.now(),
      bag = this.bag
    this.showStamina()
    const hit = ray(this.a, eye, dir, reach(bag, ms))
    const bar = quickBar(bag, ms)
    if (this.bar !== bar) {
      this.bar = bar
      $('satchel').innerHTML = bar
    }
    $('target').classList.toggle('aim', !!hit)
    let hint = ''
    let best = 4.4
    const station = stationInReach(w.p)
    this.currentAction = station
    if (station) hint = station === 'rack' ? 'E  选择工具' : 'E  锻造与升级'
    for (const act of actions(this.a, rs)) {
      const d = distance(eye, act.p)
      if (d >= best) continue
      const vec = new V(...act.p).sub(this.camera.position).normalize()
      // A salvaged treasure near the rack takes priority when looking at it.
      if (((station || d > 1.8) && vec.dot(new V(...dir)) < 0.22) || ray(this.a, eye, vec.toArray() as Vec, d - 0.4))
        continue
      hint = 'E  ' + act.label
      best = d
      this.currentAction = act.id
    }
    const cp = Math.cos(w.pitch)
    const targets = pickupTargets(
      this.a,
      this.loot.drops,
      bag,
      [w.x, w.y + 1.6, w.z],
      [-Math.sin(w.yaw) * cp, Math.sin(w.pitch), -Math.cos(w.yaw) * cp],
      ms,
    )
    this.currentDrop = undefined
    if (targets.length) {
      this.currentAction = undefined
      this.currentDrop = targets[0].id
      hint = 'E  拾取' + items[targets[0].item].name
    }
    if (!hint) {
      if (!rs.sluice && !rs.displaced[0] && distance(eye, [mill[0], mill[1] + 1, mill[2] - 2]) < 6)
        hint = '清理水渠'
      if (!hint && hit) {
        hint = ['', '泥土', '山岩', '花岗岩'][this.a[hit.i]]
        if (learned(s, 1)) {
          const amount = this.survey.density(hit.i)
          const advanced = skillForm(bag, 'echo') >= 1
          hint += ' · ' + (advanced && amount < 0.025 ? '孤石' : advanced && amount > 0.55 ? '密岩' :
            (amount > 0.55 ? '◆◆◆' : amount > 0.15 ? '◆◆◇' : '◆◇◇'))
        }
      }
    }
    this.skills.hud()
    $('hint').classList.toggle('station', !!station && station === this.currentAction)
    if (touchMode()) {
      const action = this.currentDrop ? '拾取' : this.currentAction ? '互动' : '攀爬'
      set('touchUse', action)
      $('touchUse').classList.toggle('available', action !== '攀爬')
      hint = hint.replace(/^E  /, '')
    }
    set('hint', hint)
    set('altitude', Math.floor(w.y) + ' m' + (this.light ? '  ◈' : ''))
    this.findLast()
    let used = 0
    const marker = (p: Vec, text: string, color: string, guide = false) => {
      const q = v3.set(...p).project(this.camera),
        behind = q.z > 1
      if (guide && behind) {
        q.x = q.x > 0 ? 1 : -1
        q.y = 0
      }
      if (!guide && (Math.abs(q.x) > 1 || Math.abs(q.y) > 1 || behind)) return
      let label = this.labels[used]
      if (!label) {
        label = document.createElement('div')
        this.labels.push(label)
        $('markers').append(label)
      }
      used++
      label.hidden = false
      label.style.color = color
      label.style.left = 50 + T.MathUtils.clamp(q.x * (behind ? -1 : 1) * 50, -43, 43) + '%'
      label.style.top = 50 - T.MathUtils.clamp(q.y * (behind ? -1 : 1) * 50, -36, 36) + '%'
      label.textContent = text
    }
    if (this.tracked >= 0 && s.projects && !s.projects.done[this.tracked * 3]) {
      const target = routePoint(s, this.tracked)
      marker(target, '◇ ' + projectNames[this.tracked][0] + ' ' + Math.ceil(distance(eye, target)) + ' m', '#8ef9d9', true)
    }
    if (this.remaining)
      marker(this.remaining, '◆ 余石 ' + Math.ceil(distance(eye, this.remaining)) + ' m', '#ffea95', true)
    for (const friend of this.friends.values()) {
      const p = friend.body.position
      if (p.distanceTo(this.camera.position) > 3)
        marker([p.x, p.y + 2.08, p.z], friend.target.name, colors[friend.target.slot])
    }
    for (let i = 0; i < 4; i++) {
      if (rs.solved[i]) continue
      const p = sitePoint(rs, i),
        d = distance(p, eye)
      if (d > 4 && (rs.displaced[i] || d < 12))
        marker(
          [p[0], p[1] + 2.2, p[2]],
          '◇ ' + (rs.displaced[i] ? sites[i].reward : sites[i].name) + ' ' + Math.floor(d) + ' m',
          '#ffdf92',
        )
    }
    for (let i = used; i < this.labels.length; i++) this.labels[i].hidden = true
  }
  loop = (now: number) => {
    if (this.disposed) return
    this.frame = requestAnimationFrame(this.loop)
    // Network events continue while a full-screen film covers the 3D scene.
    if (prologue.open && !this.playing) return
    if (!this.playing && (!this.cutsAt || now - this.cutsAt > 4500) && now - this.lastRender < 100) return
    this.lastRender = now
    const dt = T.MathUtils.clamp((now - this.last) * 0.001, 0, 0.085)
    this.last = now
    this.t += dt
    const t = this.t,
      w = this.walker,
      cam = this.camera
    const ms = this.now()
    if (this.playing) {
      const turn = 1.65 * dt
      w.yaw += turn * (+w.keys.has('ArrowLeft') - +w.keys.has('ArrowRight'))
      w.pitch = T.MathUtils.clamp(
        w.pitch + turn * (+w.keys.has('ArrowUp') - +w.keys.has('ArrowDown')),
        -1.54,
        1.54,
      )
      const sub = Math.ceil(dt * 90)
      for (let i = 0; i < sub; i++) {
        if (import.meta.env.LOCAL_GAME && this.gm?.flying) this.gm.fly(dt / sub)
        else w.step(dt / sub, this.bag, ms)
      }
      if (t >= this.nextMove) {
        this.move()
        this.nextMove = t + 0.05
      }
    }
    const shake = this.prefs.motion ? this.shake : 0,
      bob = this.prefs.motion ? w.walk : 0
    this.shake *= Math.exp(-dt * 15)
    const [ex, eye, ez] = w.eye(bob)
    cam.position.set(ex, eye, ez)
    cam.rotation.set(
      w.pitch + Math.sin(t * 74) * shake * 0.08,
      w.yaw + Math.sin(t * 45) * shake * 0.1,
      bob * 0.004 * Math.cos(w.gait),
      'YXZ',
    )
    if (this.cutsAt) {
      const time = Math.min(1, Math.max(0, (now - this.cutsAt - 1800) / 2550))
      cam.position.set(camp[0], 1.6 + time * 54, camp[2] + time * 54)
      cam.rotation.x = 0.48 - time * 0.65
    }
    cam.updateMatrixWorld()
    if (this.playing) {
      if (import.meta.env.LOCAL_GAME) this.gm?.tick()
      if (this.left || this.right) this.dig(this.right)
      if (t >= this.nextUI) {
        this.hints()
        this.nextUI = t + 0.068
        if (w.ground && !w.climbing) this.onExplore?.()
      }
    }
    if (t >= this.nextShade || this.mountainChanged) {
      this.nextShade = t + 0.22
      if (this.mountainChanged) this.valley.replant()
      this.mountainChanged = false
      this.renderer.shadowMap.needsUpdate = true
    }
    const covered = this.skylight.surface(ex, ez) > eye + 1
    this.valley.tick(t, cam, dt, covered, this.state.total === this.state.dug)
    this.skylight.cloudTime.value = t
    const dark = this.valley.dark
    this.treasures.step(this.loot, ms, dt, cam, this.prefs.motion, this.bag.owner)
    const pearl = active(this.bag, 'pearl', ms)
    this.skylight.cameraCover.value = dark * (pearl ? 0.33 : 1)
    this.lamp.distance = pearl ? 38 : 19
    this.lamp.position.copy(cam.position)
    this.lamp.position.y -= 0.18
    this.lamp.intensity = pearl
      ? 1.6 + dark * 27
      : this.light
        ? (0.41 + dark * 7.8) * (1 + Math.cos(t * 9) * 0.033)
        : 0
    sound.ambient(t, dark, this.playing ? this.relics.waterLevel(w.p) : 0)
    this.relics.tick(t, cam)
    this.campStations.tick(t)
    if (this.renderer.shadowMap.enabled && this.relics.updateShadows(t))
      this.renderer.shadowMap.needsUpdate = true
    this.skills.step(dt)
    this.dust.step(dt)
    for (const b of this.friends.values()) b.step(dt, cam.position)
    const renderer = this.renderer
    if (this.mountain.updateDetail(cam.position)) renderer.shadowMap.needsUpdate = true
    if (this.outcrops.update(this.mountain, this.skylight, this.valley.distant.shadow))
      renderer.shadowMap.needsUpdate = true
    this.film.render(this.scene, cam, this.valley.distant, dark, t, this.mountain.visible)
    if (
      !this.cutsAt &&
      this.state.dug === 0 &&
      !this.snapshot &&
      this.scans.cliff.color.image &&
      t > 0.18 &&
      w.z === camp[2] &&
      Math.abs(w.pitch - campPitch) < 0.04 &&
      Math.abs(w.yaw) < 0.04
    ) {
      const image = document.createElement('canvas')
      image.width = Math.max(1, Math.min(1024, Math.round(1280 * this.camera.aspect)))
      image.height = Math.round(image.width / this.camera.aspect)
      image.getContext('2d')!.drawImage(this.canvas, 0, 0, image.width, image.height)
      this.snapshot = image.toDataURL('image/jpeg', 0.88)
      void photo(this.code, this.state.projects?.round ?? 1, 'before', this.snapshot).catch(() => {})
    }
    if (this.cutsAt && now - this.cutsAt >= 4350 && !this.after) {
      const image = document.createElement('canvas')
      image.width = Math.max(1, Math.min(720, Math.round(960 * this.camera.aspect)))
      image.height = Math.round(image.width / this.camera.aspect)
      image.getContext('2d')!.drawImage(this.canvas, 0, 0, image.width, image.height)
      this.after = image.toDataURL('image/jpeg', 0.78)
      void photo(this.code, this.state.projects?.round ?? 1, 'after', this.after).catch(() => this.alert('留影保存失败'))
    }
    if (!this.cutsAt)
      this.hands.draw(
        renderer,
        cam.aspect,
        t,
        bob,
        w.gait,
        this.shovelClearance(),
        dark,
        this.light,
        cam,
        this.valley.sun,
      )
    if (this.playing) this.metrics(now)
  }
  private shovelClearance() {
    const cam = this.camera,
      eye = cam.position.toArray() as Vec
    let gap = 2
    for (const axis of [new V(0, 0, -1), new V(0.45, -0.24, -1)]) {
      const dir = axis.normalize().applyQuaternion(cam.quaternion).toArray() as Vec
      const hit = ray(this.mountain.visible, eye, dir, gap)
      if (hit) gap = Math.min(gap, distance(eye, hit.p))
      for (let d = 0.18; d < gap; d += 0.18) {
        const x = eye[0] + dir[0] * d,
          y = eye[1] + dir[1] * d - 0.1,
          z = eye[2] + dir[2] * d
        if (this.relics.blocked(x, y, z, 0.11, 0.2) || this.valley.forest.blocked(x, y, z, 0.11, 0.2)) {
          gap = d
          break
        }
      }
    }
    return gap
  }
  dispose() {
    this.disposed = true
    if (import.meta.env.LOCAL_GAME) this.gm?.dispose()
    sound.setWater(0)
    cancelAnimationFrame(this.frame)
    this.skills.dispose()
    this.campMap.dispose()
    this.campStations.dispose()
    this.treasures.dispose()
    this.outcrops.dispose()
    this.mountain.dispose()
    this.skylight.dispose()
    this.relics.dispose()
    this.hands.dispose()
    this.scans.dispose()
    this.film.dispose()
    disposeTrees(this.valley.closeTrees)
    this.valley.mist.dispose()
    this.valley.weather?.dispose()
    this.valley.forest.dispose()
    this.valley.stream.dispose()
    this.valley.sun.shadow.dispose()
    this.valley.distant.shadow.dispose()
    clearModel(this.scene)
    this.scene.traverse((o) => {
      if (o instanceof T.InstancedMesh) o.dispose()
    })
    // The next room reuses this canvas. Clear flipY before any 3D texture uploads.
    this.renderer.resetState()
    this.renderer.dispose()
    $('markers').replaceChildren()
  }
}
