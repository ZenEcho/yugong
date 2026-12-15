import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { costs, TOOLS } from '../shared/tools.ts'
import { forge, glove, sleeve, streamers } from '../src/handcraft.ts'

const palette = {
  oak: new T.MeshStandardMaterial(),
  steel: new T.MeshStandardMaterial(),
  brass: new T.MeshStandardMaterial(),
  fabric: new T.MeshStandardMaterial(),
  leather: new T.MeshStandardMaterial(),
  edge: new T.MeshStandardMaterial(),
}

function validate(group: T.Group) {
  const materials = new Set<T.Material>()
  for (const mesh of group.children as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>[]) {
    const g = mesh.geometry
    assert(!materials.has(mesh.material), 'parts with the same finish must share a draw call')
    materials.add(mesh.material)
    const count = g.attributes.position.count
    for (const attribute of Object.values(g.attributes)) {
      assert.equal(attribute.count, count)
      assert(attribute.array.every(Number.isFinite))
    }
    assert(g.index && g.index.count % 3 === 0 && g.index.array.every((i) => i < count))
    g.dispose()
  }
}

test('the detailed tool set keeps its wooden shaft and starter scoop at maximum forge', () => {
  for (let id = 0; id < TOOLS.length; id++) {
    const item = forge(palette, id, costs.forge.length - 1, true)
    const wood = (item.children as T.Mesh[]).find((m) => m.material === palette.oak)!
    const bounds = new T.Box3().setFromObject(wood)
    assert(bounds.min.y < -0.6 && bounds.max.y >= 0.28, TOOLS[id])
    assert.equal(bounds.max.y > 0.45, id === 0, TOOLS[id])
    if (id === 0) {
      const size = bounds.getSize(new T.Vector3())
      assert(size.x > 0.2 && size.z > 0.06)
      assert((item.children as T.Mesh[]).some((m) => m.material === palette.edge))
    }
    validate(item)
  }
})

test('each curled finger contacts a different part of the wrapped handle', () => {
  const hand = glove(palette, true)
  const hide = (hand.children as T.Mesh[]).find((m) => m.material === palette.leather)!
  const p = hide.geometry.attributes.position
  for (const y of [-0.031, -0.01, 0.01, 0.032]) {
    const sides = new Set<number>()
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(y - p.getY(i)) > 0.007 || p.getX(i) >= 0) continue
      const radius = Math.hypot(p.getX(i), p.getZ(i))
      if (Math.abs(radius - 0.0204) < 0.0015) sides.add(Math.sign(p.getZ(i)))
    }
    assert(sides.has(-1) && sides.has(1))
  }
  validate(hand)
  validate(sleeve(palette, true))
  validate(streamers(palette, true))
})
