import test from 'node:test'
import assert from 'node:assert/strict'
import { BufferGeometry, Float32BufferAttribute, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Scene, Vector3 } from 'three'
import { Forest } from '../src/forest.ts'
import { CragFlora } from '../src/crag-flora.ts'
import { faultBlend } from '../src/geology.ts'
import { disposeTrees, foregroundTrees, windsweptPine } from '../src/pine.ts'
import { idx, makeTerrain, pathCourse } from '../shared/terrain.ts'
import { camp } from '../shared/world.ts'

test('ultra foliage tracks cuts and camera travel without changing collision or the other tiers', () => {
  const scene = new Scene(), cells = makeTerrain(), trees = foregroundTrees()
  scene.add(trees)
  const forest = new Forest(scene, cells)
  const position = new Vector3(245.5, 199, 163.5)
  const blocked = () => forest.blocked(camp[0] - 15, 0, camp[2] - 8, 0.3, 1.7)
  assert.ok(blocked())
  const original = scene.getObjectByName('青松丹枫')!
  const originalCount = original.children.length
  for (let repeat = 0; repeat < 2; repeat++) {
    forest.setUltra(true, trees)
    forest.setUltra(true, trees)
    forest.tick(0, position)
    assert.equal(original.children.length, originalCount + 1)
    assert.ok(blocked())
    assert.equal(trees.visible, false)
    const grass = scene.getObjectByName('山道茅草')
    assert.ok(grass instanceof InstancedMesh && grass.count > 0)
    const before = grass.count
    const matrix = new Matrix4()
    grass.getMatrixAt(0, matrix)
    const p = new Vector3().setFromMatrixPosition(matrix).floor()
    const y = pathCourse(p.x, p.z)
    assert.ok(y > 0)
    cells[idx(p.x, y - 1, p.z)] = 0
    forest.replant()
    forest.tick(1, position)
    assert.ok(grass.count < before)
    forest.tick(2, new Vector3(0, 400, 0))
    assert.equal(grass.count, 0)
    assert.equal(grass.visible, false)
    let disposed = false
    grass.geometry.addEventListener('dispose', () => { disposed = true })
    forest.setUltra(false, trees)
    assert.ok(disposed)
    assert.ok(blocked() && trees.visible)
    assert.equal(original.children.length, originalCount)
    assert.equal(scene.getObjectByName('山道茅草'), undefined)
  }
  forest.setUltra(true, trees)
  disposeTrees(trees)
  forest.dispose()
  assert.equal(scene.children.length, 0)
})

test('pine levels retain the curved leader and add branch and foliage detail nearby', () => {
  let stems = 0, leaves = 0
  for (const level of [0, 1, 2]) {
    const [trunk, tips] = windsweptPine(293, level)
    assert.ok(trunk.index!.count > stems && tips.index!.count > leaves)
    stems = trunk.index!.count
    leaves = tips.index!.count
    trunk.computeBoundingBox()
    tips.computeBoundingBox()
    assert.ok(trunk.boundingBox!.min.y < -0.15 && trunk.boundingBox!.max.y > 0.94)
    assert.ok(tips.boundingBox!.getSize(new Vector3()).x > 1)
    for (const g of [trunk, tips]) {
      for (const attribute of Object.values(g.attributes)) assert.ok(attribute.array.every(Number.isFinite))
      g.dispose()
    }
  }
})

test('cliff foliage follows the same rock displacement as its anchor and vanishes with that surface', () => {
  const pos = new Vector3(100, 14, 299)
  const shift = new Vector3(2, -1, 1)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(pos.toArray(), 3))
  geometry.setAttribute('normal', new Float32BufferAttribute([0, 1, 0], 3))
  geometry.setAttribute('bedding', new Float32BufferAttribute([0, 1, 0], 3))
  geometry.setAttribute('fault', new Float32BufferAttribute(shift.toArray(), 3))
  geometry.setAttribute('wear', new Float32BufferAttribute([0], 1))
  geometry.computeBoundingSphere()
  const piece = new Mesh(geometry, new MeshBasicMaterial())
  let cut = false
  const crags = new CragFlora({
    *bases() {
      if (cut) return
      yield [piece, geometry]
      yield [piece, geometry] // Shared seam between two adjacent pieces.
    },
  })
  const tree = crags.register(new Matrix4().makeTranslation(pos.x + 0.5, pos.y, pos.z + 0.5))!
  const eye = pos.clone().add(new Vector3(0, 0, 22))
  const group = [...crags.colonies(eye)]
  assert.equal(group.length, 1)
  assert.ok(tree.shift.equals(shift))
  const shrub = new InstancedMesh(geometry, piece.material, 1)
  shrub.count = 0
  crags.bind(shrub, new Matrix4().setPosition(pos), group[0], eye)
  for (const distance of [22, 23, 24]) {
    eye.z = pos.z + distance
    crags.follow(eye)
    const matrix = new Matrix4()
    shrub.getMatrixAt(0, matrix)
    const expected = pos.clone().addScaledVector(shift, faultBlend(distance))
    assert.ok(new Vector3().setFromMatrixPosition(matrix).distanceTo(expected) < 0.00003)
  }
  cut = true
  assert.equal([...crags.colonies(eye)].length, 0)
  assert.equal(tree.shift.lengthSq(), 0)
  shrub.dispose()
  piece.material.dispose()
  geometry.dispose()
})
