import type { Game } from './game.ts'

export const touchMode = () => typeof document !== 'undefined' && document.documentElement.classList.contains('touch')

// Keep a small dead zone and a straight-ahead lane for one-block passages.
export function stickInput(x: number, y: number) {
  const distance = Math.hypot(x, y)
  if (distance < 0.14) return { right: 0, forward: 0, sprint: false }
  const scale = Math.min(1, (distance - 0.14) / 0.56) / distance
  return {
    right: Math.abs(x) < distance * 0.13 ? 0 : x * scale,
    forward: Math.abs(y) < distance * 0.13 ? 0 : -y * scale,
    sprint: distance >= 0.92,
  }
}

type Contact = {
  node: HTMLElement
  key: string
  x: number
  y: number
  radius: number
}

export function bindTouch(current: () => Game | undefined) {
  const root = document.documentElement
  const canvas = document.getElementById('world')!
  const hud = document.getElementById('hud')!
  const stick = document.getElementById('stick')!
  const knob = stick.querySelector('i')!
  const roster = document.getElementById('roster')!
  const fine = hud.querySelector<HTMLElement>('[data-hold=fine]')!
  const held = new Map<number, Contact>()
  const coarse = matchMedia('(pointer: coarse)')
  function enable() {
    root.classList.add('touch')
    roster.setAttribute('aria-expanded', 'false')
  }
  if (coarse.matches) enable()
  // A tablet can report a mouse as its primary pointer when a trackpad is connected.
  window.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' && !touchMode()) {
      enable()
      current()?.resize()
    } else if (e.pointerType === 'mouse' && e.target === canvas && touchMode() && !held.size) {
      root.classList.remove('touch')
      roster.removeAttribute('aria-expanded')
      current()?.resize()
    }
  }, true)
  roster.addEventListener('click', () => {
    roster.setAttribute('aria-expanded', String(roster.getAttribute('aria-expanded') !== 'true'))
  })

  function move(e: PointerEvent) {
    const contact = held.get(e.pointerId), g = current()
    if (!contact || !g?.playing) return
    const { x, y, key, radius } = contact
    const dx = e.clientX - x, dy = e.clientY - y
    if (key === 'move') {
      const input = stickInput(dx / radius, dy / radius)
      g.walker.stick = input
      const scale = 0.72 * radius / Math.max(radius, Math.hypot(dx, dy))
      knob.style.transform = `translate(${dx * scale}px, ${dy * scale}px)`
      stick.classList.toggle('sprinting', input.sprint)
    } else {
      // Keep aiming while the other thumb is moving, even while holding a skill.
      const gain = 1350 / Math.min(740, innerWidth)
      g.look(dx * gain, dy * gain)
      contact.x = e.clientX
      contact.y = e.clientY
    }
  }

  function down(e: PointerEvent) {
    const g = current()
    if (!touchMode() || !g?.playing || e.button !== 0) return
    const node = (e.target as Element).closest<HTMLElement>('[data-hold], #world')
    if (!node || (node === canvas && e.pointerType === 'mouse')) return
    e.preventDefault()
    const key = node.dataset.hold ?? 'look'
    for (const c of held.values()) {
      if (c.key === key) return
      if ((key === 'KeyQ' || key === 'KeyR') && (c.key === 'KeyQ' || c.key === 'KeyR')) return
    }
    if (key === 'fine' && g.skills.cancel()) {
      fine.textContent = '精挖'
      return
    }
    node.setPointerCapture(e.pointerId)
    const c = { node, key, x: e.clientX, y: e.clientY, radius: 0 }
    held.set(e.pointerId, c)
    node.classList.add('pressed')
    if (key === 'move') {
      const box = node.getBoundingClientRect()
      c.x = box.left + box.width / 2
      c.y = box.top + box.height / 2
      c.radius = box.width * 0.43
      move(e)
    } else if (key === 'dig' || key === 'fine') {
      if (key === 'dig') g.left = true
      else g.right = true
      g.dig(key === 'fine')
    } else if (key !== 'look') {
      g.input(key)
      if (key === 'Space') g.walker.jumpQueued = true
      if (g.skills.aiming) fine.textContent = '取消'
    }
  }

  function finish(id: number, cancel: boolean) {
    const c = held.get(id)
    if (!c) return
    held.delete(id)
    c.node.classList.remove('pressed')
    const g = current(), key = c.key
    if (key === 'move') {
      knob.style.removeProperty('transform')
      stick.classList.remove('sprinting')
      if (g) g.walker.stick = undefined
    } else if (g) {
      if (key === 'dig') g.left = false
      else if (key === 'fine') g.right = false
      else if (key === 'KeyQ' || key === 'KeyR') {
        if (cancel || !g.playing) g.skills.cancel()
        else g.skills.release(key)
        fine.textContent = '精挖'
      } else {
        g.walker.keys.delete(key)
        if (cancel && key === 'Space') g.walker.jumpQueued = false
      }
    }
  }
  function reset() {
    for (const id of held.keys()) finish(id, true)
    if (touchMode()) roster.setAttribute('aria-expanded', 'false')
    fine.textContent = '精挖'
  }
  for (const area of [canvas, hud]) {
    area.addEventListener('pointerdown', down)
    area.addEventListener('pointermove', move)
    area.addEventListener('pointerup', e => finish(e.pointerId, false))
    for (const event of ['pointercancel', 'lostpointercapture'] as const)
      area.addEventListener(event, e => finish(e.pointerId, true))
    area.addEventListener('contextmenu', e => e.preventDefault())
  }
  window.addEventListener('resize', reset)
  return reset
}
