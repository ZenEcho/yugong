import { Vector3 } from 'three'
import { presetHours, type GMCommand } from '../../shared/gm.ts'
import { isItem, items } from '../../shared/items.ts'
import type { Vec } from '../../shared/net.ts'
import { learned, mountainName } from '../../shared/projects.ts'
import { sites } from '../../shared/ruins.ts'
import { MAX_POWER, skillForm, skillIds, skillSite } from '../../shared/skills.ts'
import { ray, xyz } from '../../shared/terrain.ts'
import { costs, families, relicRewards, RELIC_GOAL, TOOLS, upgrades } from '../../shared/tools.ts'
import type { Game } from '../game.ts'
import { destinations, fly, overlook, teleport, type Destination } from './travel.ts'
import { axes, gmView, pages } from './view.ts'
import './panel.css'

const direction = new Vector3()
const node = (id: string) => document.getElementById('gm-' + id)!
const input = (id: string) => node(id) as HTMLInputElement
const select = (id: string) => node(id) as HTMLSelectElement
const buttons = (query: string) => node('panel').querySelectorAll<HTMLButtonElement>(query)
const pressed = (button: HTMLElement, active: boolean) => button.setAttribute('aria-pressed', String(active))
const fmt = (value: number) => value.toLocaleString('zh-CN')

export class GMPanel {
  private game: Game
  private show: (html: string) => void
  private resume: () => void
  private monitor = document.createElement('div')
  private nextReadout = 0
  private unlimited = false
  private repeat = false
  private page = 0
  private family = 0
  private previous?: Destination
  private lastPractice = ''
  private lastMastery = ''
  flying = false

  constructor(game: Game, show: (html: string) => void, resume: () => void) {
    this.game = game
    this.show = show
    this.resume = resume
    this.monitor.id = 'gm-monitor'
    this.monitor.hidden = true
    document.getElementById('readouts')!.append(this.monitor)
  }

  addEntry(content: HTMLElement) {
    const entry = document.createElement('button')
    entry.className = 'secondary'
    entry.innerHTML = 'GM 调试　<kbd>&#96;</kbd>'
    entry.addEventListener('click', () => this.open())
    content.querySelector('[data-do="home"]')!.before(entry)
  }

  private send(command: GMCommand) {
    this.game.send({ t: 'gm', ...command })
  }

  open() {
    const g = this.game
    this.lastPractice = this.lastMastery = ''
    this.show(gmView(this.page))
    const tabs = buttons('[role=tab]')
    const panels = node('panel').querySelectorAll<HTMLElement>('[role=tabpanel]')
    const switchPage = (next: number) => {
      this.page = next
      tabs.forEach((tab, i) => {
        tab.setAttribute('aria-selected', String(i === next))
        tab.tabIndex = i === next ? 0 : -1
        panels[i].hidden = i !== next
      })
      tabs[next].focus({ preventScroll: true })
    }
    tabs.forEach((tab, i) => {
      tab.onclick = () => switchPage(i)
      tab.onkeydown = (event) => {
        const n = pages.length
        const next = new Map([['ArrowLeft', (i+n-1)%n], ['ArrowRight', (i+1)%n], ['Home', 0], ['End', n-1]])
          .get(event.key)
        if (next === undefined) return
        event.preventDefault()
        switchPage(next)
      }
    })
    switchPage(this.page)
    const toggle = (id: string, value: boolean, update: (value: boolean) => void) => {
      const field = input(id)
      field.checked = value
      field.onchange = () => update(field.checked)
    }
    toggle('flight', this.flying, (v) => { this.flying = v })
    toggle('stamina', this.unlimited, (v) => {
      this.unlimited = v
      if (v) this.refill()
    })
    toggle('repeat', this.repeat, (v) => {
      this.repeat = v
      if (v) this.afterBag()
    })
    toggle('wire', g.mountain.material.wireframe, (v) => { g.mountain.material.wireframe = v })
    toggle('stats', !this.monitor.hidden, (v) => { this.monitor.hidden = !v })
    this.bindGrowth()
    this.bindCombat()
    this.bindItems()
    this.bindTravel()
    this.sync()
  }

  private bindGrowth() {
    node('undo').onclick = () => this.send({ action: 'undo' })
    buttons('[data-hour]').forEach((b, i) => {
      b.onclick = () => this.send({ action: 'preset', hours: presetHours[i] })
    })
    for (const kind of upgrades) {
      const field = select(kind + '-level')
      field.onchange = () => this.send({ action: 'level', kind, level: Number(field.value) })
    }
    node('max').onclick = () => this.send({ action: 'levels', max: !this.maxed() })
    node('practice').onsubmit = (event) => {
      event.preventDefault()
      this.lastPractice = ''
      this.send({
        action: 'practice', xp: input('xp').valueAsNumber, tool: Number(select('tool').value),
        trained: input('trained').checked ? true : undefined,
      })
      input('trained').checked = false
    }
    buttons('[data-family]').forEach((b, i) => {
      b.onclick = () => {
        this.family = i
        this.sync()
      }
    })
    buttons('[data-times]').forEach((b) => {
      b.onclick = () => {
        input('times').value = b.dataset.times!
        input('times').focus()
        input('times').select()
      }
    })
    node('mastery').onsubmit = (event) => {
      event.preventDefault()
      this.lastMastery = ''
      this.send({ action: 'mastery', family: this.family, count: input('times').valueAsNumber })
    }
  }

  private bindCombat() {
    node('refill').onclick = () => this.refill()
    node('recharge').onclick = () => this.send({ action: 'recharge' })
    node('prepare').onclick = () => this.send({ action: 'prepare' })
    buttons('[data-skill]').forEach((b) => {
      const skill = skillIds.find((key) => key === b.dataset.skill)!
      b.onclick = () => this.send({ action: 'skill', skill, form: Number(b.dataset.form) })
    })
    buttons('.gm-treasures button').forEach((button, i) => {
      button.onclick = () => {
        const state = this.game.state
        const all = i === sites.length
        const unlocked = all ? sites.every((_, j) => learned(state, j)) : learned(state, i)
        this.send({ action: 'treasure', site: all ? 'all' : i, unlocked: !unlocked })
      }
    })
  }

  private bindItems() {
    const item = select('item')
    const count = input('count')
    let stack = count.value
    const choose = () => {
      if (!count.disabled) stack = count.value
      const relic = isItem(item.value) && items[item.value].kind === 'relic'
      count.disabled = relic
      count.value = relic ? '1' : stack
      buttons('[data-item]').forEach((b) => pressed(b, b.dataset.item === item.value))
    }
    buttons('[data-item]').forEach((b) => {
      b.onclick = () => {
        item.value = b.dataset.item!
        choose()
      }
    })
    item.onchange = choose
    node('grant').onsubmit = (e) => {
      e.preventDefault()
      if (item.value === 'choices') this.send({ action: 'choices', count: count.valueAsNumber })
      else if (item.value === 'all' || isItem(item.value))
        this.send({ action: 'grant', item: item.value, count: count.valueAsNumber })
    }
    node('pity').onclick = () => this.send({ action: 'pity' })
    choose()
  }

  private bindTravel() {
    const g = this.game
    const w = g.walker
    const go = (dest?: Destination) => {
      if (!dest) return g.alert('附近没有安全落点')
      const previous: Destination = { name: '上个位置', p: [...w.p], yaw: w.yaw, pitch: w.pitch }
      if (!teleport(w, [...dest.p], dest.yaw, dest.pitch)) return g.alert('目标位置被阻挡')
      this.previous = previous
      g.move()
      this.resume()
    }
    buttons('[data-place]').forEach((b, i) => {
      b.onclick = () => go(destinations(g.state.ruins)[i])
    })
    axes.forEach((axis, i) => { input(axis).value = w.p[i].toFixed(3) })
    node('coords').onsubmit = (e) => {
      e.preventDefault()
      go({ name: '坐标', p: axes.map((axis) => input(axis).valueAsNumber) as Vec, yaw: w.yaw, pitch: w.pitch })
    }
    buttons('[data-target]').forEach((b, i) => {
      b.onclick = () => {
        const index = g.state.projects?.targets[i] ?? -1
        if (index >= 0) go(overlook(w, xyz(index).map((v) => v + 0.5) as Vec))
      }
    })
    node('nearest').onclick = () => {
      const rock = g.survey.nearest(w.p)
      if (rock) go(overlook(w, rock))
      else g.alert('山已移平')
    }
    node('return').onclick = () => go(this.previous)
    ;(node('return') as HTMLButtonElement).disabled = !this.previous
  }

  private maxed() {
    return upgrades.every((kind) => this.game.bag.progress[kind] === costs[kind].length - 1)
  }

  sync() {
    const g = this.game
    const { progress: p, skills } = g.bag
    const w = g.walker
    const state = g.state
    node('personal').textContent =
      `${TOOLS[p.tool]}　熟练度 ${fmt(p.xp)}　体力 ${Math.ceil(w.stamina)}/${w.maxStamina}　神力 ${skills.power}/${MAX_POWER}`
    // Do not overwrite an unfinished input when another player updates the map.
    const practice = [p.xp, p.tool].join()
    if (this.lastPractice !== practice) {
      select('tool').value = String(p.tool)
      input('xp').value = String(p.xp)
      this.lastPractice = practice
    }
    for (const kind of upgrades) select(kind + '-level').value = String(p[kind])
    node('max').textContent = this.maxed() ? '重置等级' : '一键满阶'
    const family = this.family
    const current = p.mastery[family]
    const mastery = [family, current].join()
    if (this.lastMastery !== mastery) {
      input('times').value = String(current)
      this.lastMastery = mastery
    }
    const reward = relicRewards[family]
    node('reward').textContent = `${families[family]}法 · ${items[reward].name} ${g.bag.counts[reward] ? '已得' : RELIC_GOAL + ' 次'}`
    buttons('[data-family]').forEach((b, i) => {
      pressed(b, i === family)
      b.querySelector('small')!.textContent = fmt(p.mastery[i])
    })
    node('combo').textContent = `连击 ${skills.combo}/3　${skills.charged ? '强化 Q' : '普通 Q'}`
    for (const id of skillIds) {
      const site = skillSite[id]
      const blocked = site >= 0 && !learned(state, site)
      const counter = node('uses-' + id)
      counter.textContent = blocked ? sites[site].reward + '未得' : fmt(skills.uses[id]) + ' 次'
      counter.classList.toggle('locked', blocked)
    }
    buttons('[data-skill]').forEach((b) => {
      const id = skillIds.find((key) => key === b.dataset.skill)!
      pressed(b, skillForm(g.bag, id) === Number(b.dataset.form))
    })
    buttons('[data-site]').forEach((button, i) => {
      pressed(button, learned(state, i))
    })
    node('all').textContent = sites.every((_, i) => learned(state, i)) ? '全锁定' : '全解锁'
    node('loot').textContent = `珍稀任选 ×${g.bag.choices}　未掉落 ${g.bag.misses} 铲`
    buttons('[data-item]').forEach((b) => {
      const id = b.dataset.item!
      if (isItem(id)) b.querySelector('small')!.textContent = fmt(g.bag.counts[id] ?? 0)
    })
    const points = destinations(state.ruins)
    buttons('[data-place]').forEach((b, i) => { b.textContent = points[i].name })
    const projects = state.projects
    node('world').textContent = `${mountainName(projects?.round ?? 1)} · ${fmt(state.dug)} 方`
    node('projects').textContent = `${projects?.done.filter(Boolean).length ?? 0} / 12`
    buttons('[data-target]').forEach((b, i) => {
      b.disabled = !projects || projects.done[i*3] || projects.targets[i] < 0
      b.querySelector('small')!.textContent = b.disabled ? '已完成' : sites[i].name
    })
    ;(node('nearest') as HTMLButtonElement).disabled = state.dug === state.total
  }

  afterBag() {
    const s = this.game.bag.skills
    if (this.repeat && (s.power < MAX_POWER || s.qReadyAt > this.game.now()))
      this.send({ action: 'recharge', silent: true })
  }

  private refill() {
    const w = this.game.walker
    w.stamina = w.maxStamina
    w.exhausted = false
    this.sync()
  }

  fly(dt: number) {
    fly(this.game.walker, dt)
  }

  tick() {
    const g = this.game
    const w = g.walker
    if (this.unlimited) {
      w.stamina = w.maxStamina
      w.exhausted = false
    }
    if (this.monitor.hidden || g.t < this.nextReadout) return
    this.nextReadout = g.t + 0.15
    const hit = ray(g.mountain.visible, g.camera.position.toArray(), g.camera.getWorldDirection(direction).toArray(), 40)
    this.monitor.textContent =
      w.p.map((v, i) => axes[i] + ' ' + v.toFixed(2)).join('  ') +
      (hit ? '\n准星 ' + xyz(hit.i).join(', ') + ' · ' + ['', '泥土', '山岩', '花岗岩'][g.mountain.visible[hit.i]] : '') +
      '\n' + TOOLS[g.bag.progress.tool] + ' · ' + fmt(g.bag.progress.xp) + ' 次'
  }

  dispose() {
    this.monitor.remove()
  }
}
