import { Vector3 } from 'three'
import {
  MAX_POWER,
  Q_DELAY,
  Q_REACH,
  R_REACH,
  WIDE_HOLD,
  formNames,
  palmPower,
  palmRadius,
  skillCut,
  skillForm,
  type Cast,
  type SkillEffect,
} from '../shared/skills.ts'
import { learned } from '../shared/projects.ts'
import { ray } from '../shared/terrain.ts'
import { excavation } from '../shared/excavate.ts'
import { active, hues, items } from '../shared/items.ts'
import type { Game } from './game.ts'
import { SkillArt } from './skill-art.ts'
import { sound } from './audio.ts'

const direction = new Vector3()
const el = (id: string) => document.getElementById(id)!
function meter(node: HTMLElement, progress: number, text: string) {
  const value = Math.min(1, Math.max(0, progress))
  node.style.setProperty('--turn', value.toFixed(3) + 'turn')
  node.classList.toggle('ready', value === 1)
  const counter = node.querySelector('b')!
  if (counter.textContent !== text) counter.textContent = text
}

export class Abilities {
  private game: Game
  private art: SkillArt
  private held?: 'KeyQ' | 'KeyR'
  private since = 0
  private channeling = false
  private flash = 0
  private golden = false
  private surge = 0
  private lastWide = false
  private nextPalmPreview = 0
  constructor(game: Game) {
    this.game = game
    this.art = new SkillArt(game.scene, game.dust)
  }
  get aiming() {
    return !!this.held
  }
  private get wide() {
    return this.channeling && learned(this.game.state, 2) && performance.now() - this.since >= WIDE_HOLD
  }

  press(key: 'KeyQ' | 'KeyR') {
    const g = this.game
    if (this.held || g.state.dug === g.state.total) return
    if (key === 'KeyQ') {
      if (g.now() < g.bag.skills.qReadyAt) return
      this.channeling = learned(g.state, 2)
      if (this.channeling) g.send({ t: 'channel', held: true })
    } else if (!learned(g.state, 3) || palmPower(g.bag, g.now()) < MAX_POWER) return
    this.nextPalmPreview = 0
    this.held = key
    this.since = performance.now()
    this.lastWide = false
    g.nextUI = 0
  }

  release(key: string) {
    if (this.held !== key) return
    this.cast(key === 'KeyR' ? 'palm' : this.wide ? 'wide' : 'pierce')
    this.clear()
  }

  private cast(kind: Cast) {
    const g = this.game
    const origin = g.camera.position.toArray()
    const dir = g.camera.getWorldDirection(direction).toArray()
    const hit = ray(g.mountain.visible, origin, dir, kind === 'palm' ? R_REACH : Q_REACH)
    if (!hit) {
      if (this.channeling) g.send({ t: 'channel', held: false })
      return
    }
    g.move()
    g.send({ t: 'cast', kind, origin, dir, target: hit.i })
  }

  private clear() {
    if (this.held === 'KeyQ') el('skillQ').style.removeProperty('--charge')
    this.held = undefined
    this.channeling = false
    this.game.mountain.mark.origin.w = 0
    this.art.preview()
    this.game.nextUI = 0
  }

  cancel() {
    if (!this.held) return false
    if (this.channeling) this.game.send({ t: 'channel', held: false })
    this.clear()
    return true
  }

  impact(effect: SkillEffect, mine: boolean, distance: number) {
    const g = this.game
    if (!mine && distance > (effect.kind === 'palm' ? 95 : 60)) return
    this.art.play(effect, g.camera.position, g.prefs.quality === 'low')
    if (effect.kind === 'echo') {
      sound.tone(720, 0.36, mine ? 0.09 : 0.045 / (1 + distance), 0, 365)
      return
    }
    sound.skill(effect.kind, mine ? 0 : distance)
    if (effect.form === 2 || effect.charged)
      sound.tone(effect.kind === 'palm' ? 110 : 587, 0.7, mine ? 0.18 : 0.08 / (1 + distance), 0.16, 147)
    if (mine) {
      if (effect.kind !== 'tide') g.hands.swing(g.t, 0.56)
      else this.surge = g.t + 0.5
      this.golden = effect.kind === 'palm' || effect.kind === 'wide' || !!effect.charged
      this.flash = g.t + 0.58
      g.shake = effect.kind === 'palm' ? 0.42 : 0.15
    }
  }

  hud() {
    const g = this.game
    const { combo, qReadyAt, charged } = g.bag.skills
    const now = g.now()
    const power = palmPower(g.bag, now)
    const q = el('skillQ'),
      r = el('skillR'),
      tide = el('tide')
    const remaining = Math.min(Q_DELAY, Math.max(0, qReadyAt - now))
    const wide = this.wide
    el('skillBar').hidden = g.state.dug === g.state.total
    q.classList.toggle('wide', wide)
    if (charged) q.style.setProperty('--ink-light', '#ffdb8e')
    else q.style.removeProperty('--ink-light')
    meter(q, 1 - remaining / Q_DELAY, remaining ? String(Math.ceil(remaining / 1000)) : '')
    const hold = el('skillWide')
    hold.hidden = !learned(g.state, 2)
    const rename = (node: HTMLElement, kind: Cast) => {
      const label = formNames[kind][skillForm(g.bag, kind)] + (charged && kind !== 'palm' ? '⁺' : '')
      const text = node.lastChild!
      if (text.nodeValue !== label) text.nodeValue = label
    }
    rename(q.querySelector('span')!, 'pierce')
    rename(hold, 'wide')
    rename(r.querySelector('span')!, 'palm')
    const verb = wide ? '松开' : '长按'
    const action = hold.querySelector('em')!
    if (action.textContent !== verb) action.textContent = verb
    r.hidden = !learned(g.state, 3)
    if (!r.hidden) meter(r, power / MAX_POWER, power === MAX_POWER ? '' : String(power))
    tide.removeAttribute('hidden')
    tide.querySelectorAll('path').forEach((p, i) => p.classList.toggle('full', this.surge > g.t || i < combo))
  }

  private preview(wide: boolean) {
    const g = this.game
    const { state, mountain, bag, camera } = g
    const { mark, visible } = mountain
    const now = g.now()
    const shovel =
      bag.progress.tool !== 0 ||
      bag.armed ||
      bag.charges.giant ||
      bag.charges.sieve ||
      bag.charges.cauldron ||
      active(bag, 'bamboo', now) ||
      bag.equipped.includes('seal') ||
      (learned(state, 0) && bag.skills.combo === 2) ||
      (learned(state, 1) && skillForm(bag, 'echo') === 2)
    if (!g.playing || state.dug === state.total || (!this.held && (!shovel || g.right))) {
      mark.origin.w = 0
      this.art.preview()
      return
    }
    const origin = camera.position.toArray()
    const dir = camera.getWorldDirection(direction).toArray()
    if (this.held === 'KeyR') {
      const hit = ray(visible, origin, dir, R_REACH)
      this.art.preview('palm', hit?.p, camera)
      if (!hit) {
        mark.origin.w = 0
        this.nextPalmPreview = 0
      } else if (skillForm(bag, 'palm') === 0 && !bag.equipped.includes('ward')) {
        mark.origin.set(...hit.p, palmRadius(bag.progress.forge))
      } else if (g.t >= this.nextPalmPreview) {
        // Triple palms can span tens of thousands of cells. Keep the glyph
        // at full frame rate while the exact guarded footprint updates.
        this.nextPalmPreview = g.t + 1 / 30
        const cut = skillCut(visible, origin, dir, g.walker.p, bag, 'palm')
        if (cut) mark.show(cut.indices, hues[2])
        else mark.origin.w = 0
      }
      return
    }

    // Use the same selection as the server, including the support seal,
    // material filter and follow-up hits. Holding a skill takes priority.
    const cut = this.held
      ? skillCut(visible, origin, dir, g.walker.p, bag, wide ? 'wide' : 'pierce')
      : excavation(visible, state, origin, dir, false, now, bag, g.walker.p)
    if (wide) this.art.preview('wide', cut?.p, camera)
    else this.art.preview()
    if (cut) {
      const grade = this.held ? (wide || bag.skills.charged ? 2 : 0) : bag.armed ? items[bag.armed].grade : 0
      mark.show(cut.indices, hues[grade])
    } else mark.origin.w = 0
  }

  step(dt: number) {
    const g = this.game
    const wide = this.wide
    if (wide && !this.lastWide) {
      sound.tone(247, 0.43, 0.12, 0, 494)
      g.nextUI = 0
    }
    this.lastWide = wide
    this.preview(wide)
    const glow = this.held
      ? Math.min(1, (performance.now() - this.since) / WIDE_HOLD)
      : Math.max(0, (this.flash - g.t) / 0.58)
    if (this.channeling) el('skillQ').style.setProperty('--charge', glow.toFixed(3) + 'turn')
    const charged = g.bag.skills.charged
    const light = charged ? Math.max(glow, 0.28 + 0.1 * Math.sin(g.t * 4)) : glow
    g.hands.power(this.surge > g.t ? 3 : g.bag.skills.combo, light, this.aiming || this.golden || charged)
    this.art.step(dt, g.t)
  }
  dispose() {
    this.art.dispose()
  }
}
