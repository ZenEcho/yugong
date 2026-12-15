import * as T from 'three'
import { originalHeight } from '../shared/terrain.ts'
import { camp } from '../shared/world.ts'
import { sites } from '../shared/ruins.ts'
import type { Projects } from '../shared/projects.ts'

// Keep a map of the original mountain even when the landmarks themselves fall.
export class CampMap {
  private base = document.createElement('canvas')
  private face = document.createElement('canvas')
  private map = new T.CanvasTexture(this.face)
  private completed = ''
  constructor(scene: T.Scene) {
    this.base.width = this.base.height = this.face.width = this.face.height = 640
    this.map.colorSpace = T.SRGBColorSpace
    const c = this.base.getContext('2d')!
    c.fillStyle = '#13292c'
    c.fillRect(0, 0, 640, 640)
    for (let z = 0; z < 320; z++) {
      for (let x = 0; x < 320; x++) {
        const h = originalHeight(x, z)
        if (!h) continue
        const tier = Math.floor(h / 24)
        const line = Math.floor(originalHeight(x + 1, z) / 24) !== tier ||
          Math.floor(originalHeight(x, z + 1) / 24) !== tier
        c.fillStyle = line ? '#80a193' : 'hsl(165 24% ' + (17 + tier * 2.2) + '%)'
        c.fillRect(x * 2, z * 2, 2, 2)
      }
    }
    c.strokeStyle = '#be9f65'
    c.lineWidth = 3
    c.strokeRect(9, 9, 622, 622)
    c.strokeRect(17, 17, 606, 606)
    const wood = new T.MeshStandardMaterial({ color: 0x56351b, roughness: 0.8 })
    const group = new T.Group()
    group.position.set(camp[0] - 9, 0, camp[2] - 10.4)
    group.rotation.y = 0.7
    group.scale.setScalar(0.79)
    for (const x of [-0.92, 0.92]) {
      const post = new T.Mesh(new T.BoxGeometry(0.16, 3.37, 0.17), wood)
      post.position.set(x, 1.68, -0.09)
      group.add(post)
    }
    const board = new T.Mesh(new T.BoxGeometry(2.9, 2.9, 0.14), wood)
    board.position.y = 1.82
    const chart = new T.Mesh(new T.PlaneGeometry(2.78, 2.78), new T.MeshBasicMaterial({ map: this.map }))
    chart.position.set(0, 1.82, 0.073)
    group.add(board, chart)
    scene.add(group)
  }
  sync(projects?: Projects) {
    const stamp = projects?.done.join() ?? '-'
    if (this.completed === stamp) return
    this.completed = stamp
    const c = this.face.getContext('2d')!
    c.drawImage(this.base, 0, 0)
    c.font = 'bold 32px serif'
    c.textAlign = 'center'
    for (const [i, site] of sites.entries()) {
      const x = [180, 449, 184, 433][i], y = i < 2 ? 486 : 219
      c.shadowColor = '#031412'
      c.shadowBlur = 7
      c.fillStyle = '#fcf1d9'
      c.fillText(site.name, x, y)
      for (let j = 0; j < 3; j++) {
        const ready = projects?.done[i * 3 + j]
        c.shadowColor = ready ? '#ffb348' : '#0b191a'
        c.fillStyle = ready ? '#ffe594' : '#cfdbcb'
        c.fillText(ready ? '◆' : '◇', x + (j - 1) * 38, y + 43)
      }
    }
    this.map.needsUpdate = true
  }
  dispose() {
    this.map.dispose()
  }
}
