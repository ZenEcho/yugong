import * as T from 'three'
import { exclusive, flight, hues, items, lifetime, type Item, type Loot } from '../shared/items.ts'

function medallion(id: Item) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')!
  const color = hues[items[id].grade]
  ctx.translate(128, 128)
  const glow = ctx.createRadialGradient(0, 0, 43, 0, 0, 127)
  glow.addColorStop(0, color + 'ce')
  glow.addColorStop(0.5, color + '45')
  glow.addColorStop(1, color + '00')
  ctx.fillStyle = glow
  ctx.fillRect(-128, -128, 256, 256)
  ctx.strokeStyle = color
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(0, 0, 49, 0, 2 * Math.PI)
  ctx.fillStyle = '#0b2228ed'
  ctx.fill()
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, 56, 0, 2 * Math.PI)
  ctx.lineWidth = 1.3
  ctx.stroke()
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 2)
    ctx.fillStyle = '#fff5cc'
    ctx.fill(new Path2D('M-4 56 0 47 4 56 0 70Z'))
  }
  ctx.scale(2.6, 2.6)
  ctx.translate(-16, -16)
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.lineWidth = 1.9
  ctx.stroke(new Path2D(items[id].icon))
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  return texture
}

export class Treasures {
  group = new T.Group()
  private maps = new Map<Item, T.CanvasTexture>()
  private tokens = new Map<string, T.Sprite>()
  constructor(scene: T.Scene) {
    scene.add(this.group)
  }

  sync(loot: Loot) {
    const ids = new Set(loot.drops.map((d) => d.id))
    for (const [id, sprite] of this.tokens)
      if (!ids.has(id)) {
        sprite.removeFromParent()
        sprite.material.dispose()
        this.tokens.delete(id)
      }
    for (const d of loot.drops) {
      if (this.tokens.has(d.id)) continue
      if (!this.maps.has(d.item)) this.maps.set(d.item, medallion(d.item))
      const token = new T.Sprite(
        new T.SpriteMaterial({
          map: this.maps.get(d.item),
          depthWrite: false,
          fog: false,
          toneMapped: false,
        }),
      )
      token.position.set(...d.from)
      token.renderOrder = 6
      this.group.add(token)
      this.tokens.set(d.id, token)
    }
  }

  step(loot: Loot, now: number, dt: number, camera: T.Camera, motion: boolean, owner: string) {
    for (const d of loot.drops) {
      const token = this.tokens.get(d.id)!
      const age = now - d.landed
      const u = Math.max(0, 1 + age / flight)
      if (u < 1 && motion) {
        token.position.set(...d.from).lerp(new T.Vector3(...d.p), u * u)
        token.position.y += Math.sin(Math.PI * u) * 0.55
      } else {
        const y = d.p[1] + (motion ? Math.sin(age * 0.0028) * 0.065 : 0)
        token.position.x = d.p[0]
        token.position.z = d.p[2]
        token.position.y = Math.max(y, Math.min(token.position.y - dt * 16, y + 12))
      }
      const distance = token.position.distanceTo(camera.position)
      token.visible = age < lifetime && distance < 85
      if (!token.visible) continue
      // Avoid covering the crosshair prompt when a player is standing over a drop.
      token.scale.setScalar(Math.min(1.07, distance * 0.27))
      token.material.rotation = motion ? Math.sin(age * 0.00155) * 0.21 : 0
      token.material.color.setScalar(age < exclusive && d.owner !== owner ? 0.32 : 1)
      token.material.opacity = age < lifetime - 10_000 ? 1 : 0.66 + 0.34 * Math.cos(age * 0.013)
    }
  }

  dispose() {
    this.sync({ drops: [] })
    this.group.removeFromParent()
    for (const tex of this.maps.values()) tex.dispose()
  }
}
