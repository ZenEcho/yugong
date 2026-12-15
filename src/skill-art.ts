import * as T from 'three'
import type { Vec } from '../shared/net.ts'
import { axes, type SkillEffect } from '../shared/skills.ts'
import type { Dust } from './models.ts'

const V = T.Vector3
const gold = 0xffcc63
const jade = 0x66ffea
const tau = Math.PI * 2

// The seals are drawn once. Reuse their geometry and textures for each player.
function seal(pattern: 'wave' | 'palm' | 'crack' | 'wide') {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 512
  const c = canvas.getContext('2d')!
  c.translate(256, 256)
  c.lineJoin = c.lineCap = 'round'
  c.strokeStyle = 'white'
  c.shadowColor = 'white'
  c.shadowBlur = 6
  const stroke = (path: string, width: number) => {
    c.lineWidth = width
    c.stroke(new Path2D(path))
  }
  const circle = (radius: number, width: number) => {
    c.lineWidth = width
    c.beginPath()
    c.arc(0, 0, radius, 0, tau)
    c.stroke()
  }
  if (pattern === 'crack') {
    for (let i = 0; i < 15; i++) {
      c.rotate(tau / 15)
      const k = 80 + 45 * Math.sin(12.9 * i)
      const end = 187 + 54 * Math.sin(i * 4)
      stroke(`M0 16 L-5 ${k * 0.6} L19 ${k} L12 135 L30 ${end}`, 3)
      stroke(`M19 ${k} L36 ${k + 14} L45 ${k + 6} L53 ${k + 45}`, 1.6)
    }
  } else if (pattern === 'wave') {
    circle(210, 4)
    circle(229, 1.8)
    c.shadowBlur = 13
    for (let j = 0; j < 6; j++) {
      c.rotate(tau / 6)
      stroke('M0 -210 Q52 -234 102 -184 Q82 -196 70 -188 C49 -178 65 -158 76 -174', 5)
      stroke('M14 -199 Q45 -207 51 -184 Q59 -159 30 -160', 2.5)
      stroke('M-9 -232 L0 -246 9 -232', 2)
    }
  } else {
    circle(227, 3)
    circle(218, 1.4)
    for (let i = 0; i < 16; i++) {
      c.rotate(tau / 16)
      stroke('M-14 -197 L0 -210 14 -197 M0 -226V-237', 3)
    }
    c.lineWidth = 7
    if (pattern === 'palm') {
      const hand = new Path2D(
        'M-57 136Q-65 113 -98 74L-151 -6Q-151 -34 -130 -24L-80 21Q-73 27 -73 16L-91 -128C-93 -153 -63 -160 -57 -132L-35 -36Q-32 -29 -30 -39L-33 -161C-34 -186 -1 -188 2 -161L10 -42Q13 -31 16 -43L31 -140C35 -167 66 -161 64 -135L56 -33Q57 -24 62 -31L96 -103C106 -126 134 -114 127 -90L101 42Q97 79 64 108L54 141Q-1 167 -57 136Z',
      )
      c.fillStyle = '#ffffff4f'
      c.fill(hand)
      c.stroke(hand)
      stroke('M-64 29Q-18 42 -22 110 M-63 -1Q-12 -26 79 5 M-1 117Q32 105 66 62 M-55 130Q-16 148 54 133', 4)
      stroke('M-12 47 22 12 55 47 22 82Z M11 47 22 35 33 47 22 59Z', 5)
    } else {
      stroke('M-123 -123H123V123H-123Z M-110 -110H110V110H-110Z', 5)
      stroke('M-84 -84H-20V-32H-84V23H-20V84H-84 M20 -84H84V-32H20V23H84V84H20 M0 -92V92', 11)
    }
  }
  return new T.CanvasTexture(canvas)
}

type Plane = T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>
type Pulse = { plane: Plane; age: number; duration: number; draw: (p: Plane, t: number) => void }

export class SkillArt {
  private maps = { wave: seal('wave'), palm: seal('palm'), wide: seal('wide'), crack: seal('crack') }
  private quad = new T.PlaneGeometry()
  private group = new T.Group()
  private pulses: Pulse[] = []
  private ghost = this.plane('palm', gold, true)
  private dust: Dust
  constructor(scene: T.Scene, dust: Dust) {
    this.dust = dust
    this.ghost.visible = false
    scene.add(this.group)
  }
  private plane(map: keyof SkillArt['maps'], color: number, overlay = false) {
    const mesh = new T.Mesh(
      this.quad,
      new T.MeshBasicMaterial({
        map: this.maps[map],
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        depthTest: !overlay,
        blending: T.AdditiveBlending,
        color,
        fog: false,
      }),
    )
    mesh.renderOrder = 10
    this.group.add(mesh)
    return mesh
  }
  preview(kind?: 'wide' | 'palm', p?: Vec, camera?: T.Camera) {
    const mesh = this.ghost
    mesh.visible = !!p
    if (!kind || !p || !camera) return
    mesh.material.map = this.maps[kind]
    mesh.position.set(...p)
    mesh.quaternion.copy(camera.quaternion)
    mesh.scale.setScalar(mesh.position.distanceTo(camera.position) * 0.46)
  }
  play(effect: SkillEffect, eye: T.Vector3, low: boolean) {
    const { kind, dir, center } = effect
    const { right, up } = axes(dir)
    const f = new V(...dir),
      r = new V(...right),
      u = new V(...up)
    const mid = new V(...center)
    const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(r, u, f.clone().negate()))
    const stamp = (
      pattern: keyof SkillArt['maps'],
      color: number,
      delay: number,
      life: number,
      draw: Pulse['draw'],
      overlay = false,
    ) => {
      const plane = this.plane(pattern, color, overlay)
      plane.visible = false
      plane.quaternion.copy(q)
      this.pulses.push({ plane, age: -delay, duration: life, draw })
    }
    if (effect.echo) {
      stamp('crack', 0xace9ff, 0, 0.37, (m, t) => {
        m.position.copy(mid).addScaledVector(f, -0.12)
        m.scale.setScalar((effect.radius ?? 3) * (0.5 + 1.6 * Math.sqrt(t)))
        m.material.opacity = 0.67 * (1 - t)
      })
      this.dust.emit(center, low ? 3 : 9, 1.4, right)
      if (kind === 'echo') return
    }
    if (kind === 'palm') {
      const radius = effect.radius ?? 10
      const gap = Math.min(radius * 2, mid.distanceTo(eye))
      stamp(
        'palm',
        gold,
        0,
        1.1,
        (m, t) => {
          const press = Math.min(1, t * 4)
          m.position.copy(mid).addScaledVector(f, gap * (press - 1) * 0.42)
          m.scale.setScalar(gap * (0.71 + 0.3 * t))
          m.material.opacity = 1 - t * t
        },
        true,
      )
      stamp(
        'crack',
        gold,
        0.18,
        0.76,
        (m, t) => {
          m.position.copy(mid)
          m.scale.setScalar(2.25 * radius * Math.sqrt(t))
          m.material.opacity = (1 - t) * 0.9
        },
        true,
      )
      for (let i = 0; i < 3; i++) {
        stamp('wave', gold, 0.19 + i * 0.105, 0.95, (m, t) => {
          m.position.copy(mid).addScaledVector(f, -t * 1.5)
          m.scale.setScalar(radius * 2.8 * (1 - (1 - t) ** 2))
          m.material.opacity = (1 - t) * 0.71
        })
      }
      // The far two impressions follow the actual line of the three cuts.
      // Stagger their impact, keeping the screen-space seal on the first.
      for (const [i, p] of (effect.hits ?? []).entries()) {
        if (!i) continue
        let burst = false
        stamp('palm', gold, i * 0.21, 0.75, (m, t) => {
          m.position.set(...p).addScaledVector(f, (t - 1) * radius * 0.65)
          m.scale.setScalar(radius * (0.5 + t))
          m.material.opacity = 0.8 * (1 - t)
          if (!burst && t > 0.31) {
            burst = true
            this.dust.emit(p, low ? 4 : 15, 4, right)
          }
        })
        stamp('crack', gold, i * 0.21 + 0.19, 0.66, (m, t) => {
          m.position.set(...p)
          m.scale.setScalar(radius * 2.3 * Math.sqrt(t))
          m.material.opacity = 1 - t
        })
      }
      const count = low ? 5 : 14
      for (let i = 0; i < count; i++) {
        const angle = (tau * i) / count
        const p = mid
          .clone()
          .addScaledVector(r, Math.cos(angle) * radius * 0.75)
          .addScaledVector(u, Math.sin(angle) * radius * 0.75)
        this.dust.emit(p.toArray(), low ? 4 : 10, 3.8, right)
      }
      return
    }
    if (kind === 'tide') {
      const hits = effect.hits ?? [center]
      for (const [i, p] of hits.entries()) {
        let burst = false
        stamp('wave', effect.form && i % 2 ? gold : jade, i * (hits.length > 3 ? 0.064 : 0.145), 0.45, (m, t) => {
          if (!burst) this.dust.emit(p, low ? 4 : 12, 0.9, right)
          burst = true
          m.position.set(...p).addScaledVector(f, -0.19)
          m.scale.setScalar((0.3 + t) * (effect.radius ?? 1) * 2)
          m.material.opacity = 1 - t
        })
      }
      return
    }
    const wide = kind === 'wide',
      size = effect.size ?? 3
    if (effect.charged) {
      stamp('wave', gold, 0, 0.45, (m, t) => {
        m.position.copy(mid).addScaledVector(f, -0.15)
        m.scale.setScalar(size * (0.45 + t * 1.75))
        m.material.opacity = 0.86 * (1 - t)
      })
    }
    const extra = effect.hits?.[1]
    if (extra && !wide) {
      let burst = false
      stamp('crack', gold, 0.51, 0.72, (m, t) => {
        if (!burst) this.dust.emit(extra, low ? 4 : 24, 3, right)
        burst = true
        m.position.set(...extra)
        m.scale.setScalar((size + 1) * 2.2 * Math.sqrt(t))
        m.material.opacity = 1 - t
      })
    }
    if (wide)
      stamp(
        'wide',
        gold,
        0,
        0.59,
        (m, t) => {
          m.position.copy(mid)
          m.scale.setScalar(size * (0.65 + t * 0.6))
          m.material.opacity = 1 - t
        },
        true,
      )
    const lanes = [mid]
    if (wide) {
      for (const side of [-1, 1]) {
        lanes.push(mid.clone().addScaledVector(r, side * size))
        if (effect.form === 2) lanes.push(mid.clone().addScaledVector(u, side * size))
      }
    }
    for (const start of lanes) {
      for (let i = 0; i < (low ? 2 : 4); i++) {
        let step = -1
        stamp('wave', wide || i % 2 || effect.charged ? gold : jade, i * 0.068, 0.6, (m, t) => {
          m.position.copy(start).addScaledVector(f, (effect.length ?? 8) * t - 0.4)
          m.scale.setScalar(size * (0.35 + Math.min(0.78, t * 4)))
          m.quaternion.copy(q)
          m.rotateZ(0.65 * t)
          m.material.opacity = (1 - t * t) * (i ? 0.62 : 1)
          if (!i && Math.floor(t * 3) !== step) {
            step = Math.floor(t * 3)
            this.dust.emit(m.position.toArray(), low ? 3 : 15, 0.7, right)
          }
        })
      }
    }
  }
  step(dt: number, time: number) {
    this.ghost.material.opacity = 0.64 + 0.13 * Math.sin(time * 6)
    this.pulses = this.pulses.filter((p) => {
      p.age += dt
      if (p.age < 0) return true
      if (p.age >= p.duration) {
        p.plane.removeFromParent()
        p.plane.material.dispose()
        return false
      }
      p.plane.visible = true
      p.draw(p.plane, p.age / p.duration)
      return true
    })
  }
  dispose() {
    this.group.removeFromParent()
    this.quad.dispose()
    for (const pulse of this.pulses) pulse.plane.material.dispose()
    this.ghost.material.dispose()
    for (const texture of Object.values(this.maps)) texture.dispose()
  }
}
