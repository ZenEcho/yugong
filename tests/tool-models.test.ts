import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { costs, families, TOOLS } from '../shared/tools.ts'
import { forge, streamers } from '../src/handcraft.ts'
import { Companion, clearModel } from '../src/models.ts'

test('switching to earlier tools restores their shape and finish at maximum forge', () => {
  const oak = new T.MeshStandardMaterial()
  const mat = new T.MeshStandardMaterial()
  const palette = { oak, steel: mat, brass: mat, fabric: mat, leather: mat, edge: mat }
  const level = costs.forge.length - 1
  const friend = new Companion({ id: 'a', name: 'A', slot: 1, p: [0, 1, 0], yaw: 0, pitch: 0, swing: 0 }, palette)
  const size = (o: T.Object3D) => new T.Box3().setFromObject(o).getSize(new T.Vector3()).toArray().join()
  const finish = (mesh: T.Mesh) => new T.Color().fromBufferAttribute(mesh.geometry.attributes.color, 0).getHex()

  for (let i = 0; i < families.length; i++) {
    const shapes = new Set<string>(), finishes = new Set<number>()
    const remoteShapes = new Set<string>(), remoteFinishes = new Set<number>()
    for (let id = i + TOOLS.length - families.length; id >= 0; id -= families.length) {
      const item = forge(palette, id, level)
      const meshes = item.children as T.Mesh[]
      const wood = meshes.find(m => m.material === oak)!
      // The wooden haft ends below the socket. Only the starter shovel has a wooden blade.
      assert.equal(new T.Box3().setFromObject(wood).max.y > 0.45, id === 0, TOOLS[id])
      shapes.add(size(item))
      finishes.add(finish(meshes[0]))
      for (const mesh of meshes) mesh.geometry.dispose()

      friend.sync({ ...friend.target, tool: id, forge: level })
      const held = friend.grip.children[0]
      remoteShapes.add(size(held))
      remoteFinishes.add(finish(held.children[0] as T.Mesh))
    }
    for (const variants of [shapes, finishes, remoteShapes, remoteFinishes])
      assert.equal(variants.size, 4, families[i])
  }
  clearModel(friend.body)
  mat.dispose()
  oak.dispose()
})

test('all remote tools match the equipped model, bindings and forge bands in both quality modes', () => {
  const material = () => new T.MeshStandardMaterial({ map: new T.Texture() })
  const palette = {
    oak: material(), steel: material(), brass: material(), edge: material(), leather: material(), fabric: material(),
  }
  const player = { id: 'a', name: 'A', slot: 0, p: [0, 0, 0] as [number, number, number], yaw: 0, pitch: 0, swing: 0 }
  const friend = new Companion(player, palette)
  for (const detailed of [false, true]) {
    palette.oak.map = new T.Texture()
    friend.surfaces(palette, detailed)
    for (const [id, name] of TOOLS.entries()) {
      const level = id % costs.forge.length
      friend.sync({ ...player, tool: id, forge: level })
      const groups = [forge(palette, id, level, detailed), streamers(palette, detailed)]
      for (const [i, group] of groups.entries()) {
        const remote = friend.grip.children[i]
        assert.deepEqual(remote.position, group.position)
        assert.equal(remote.children.length, group.children.length)
        for (const [j, mesh] of (group.children as T.Mesh[]).entries()) {
          const actual = remote.children[j] as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>
          assert.notEqual(actual.material, mesh.material)
          assert.equal(actual.material.map, (mesh.material as T.MeshStandardMaterial).map, name)
          for (const key of ['position', 'normal', 'color', 'uv'])
            assert.deepEqual(actual.geometry.attributes[key].array, mesh.geometry.attributes[key].array, name)
          assert.deepEqual(actual.geometry.index!.array, mesh.geometry.index!.array, name)
          mesh.geometry.dispose()
        }
      }
      const prev = friend.grip.children[0]
      assert.equal(friend.sync({ ...friend.target, swing: 1 }), false)
      assert.equal(friend.grip.children[0], prev)
      assert.equal(friend.sync({ ...friend.target, forge: (level + 1) % costs.forge.length }), true)
      assert.notEqual(friend.grip.children[0], prev)
    }
  }
  clearModel(friend.body)
  for (const m of Object.values(palette)) {
    m.map?.dispose()
    m.dispose()
  }
})
