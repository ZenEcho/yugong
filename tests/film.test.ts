import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PerspectiveCamera, Vector2, Vector3 } from 'three'
import { idx, D, H, W } from '../shared/terrain.ts'
import { LocalLight } from '../src/local-light.ts'
import { History, samples } from '../src/temporal.ts'

test('temporal sampling is centred and always restores the picking projection', () => {
  const camera = new PerspectiveCamera(77, 1.93, .03, 960)
  const projection = camera.projectionMatrix.clone()
  const inverse = camera.projectionMatrixInverse.clone()
  const history = new History()
  const sum = new Vector2()
  for (const sample of samples) {
    sum.add(sample)
    history.begin(camera, 1792, 946)
    assert.ok(!projection.equals(camera.projectionMatrix))
    history.end(camera)
    assert.ok(projection.equals(camera.projectionMatrix))
    assert.ok(inverse.equals(camera.projectionMatrixInverse))
  }
  assert.ok(sum.length() < 1e-10)
})

test('reprojection tracks a stationary point across a moving camera and discards a cut', () => {
  const history = new History()
  const camera = new PerspectiveCamera(77, 1.93, .03, 960)
  camera.position.set(100, 18, 296)
  camera.updateMatrixWorld()
  const rock = new Vector3(100.6, 19, 289)
  const previous = rock.clone().project(camera)
  history.begin(camera, 1792, 946)
  assert.equal(history.valid, false)
  history.end(camera)
  camera.position.x += .4
  camera.rotation.y = .11
  camera.updateMatrixWorld()
  history.begin(camera, 1792, 946)
  const reprojected = rock.applyMatrix4(camera.matrixWorldInverse).applyMatrix4(history.motion)
  assert.ok(reprojected.distanceTo(previous) < 1e-10)
  assert.ok(history.valid)
  history.end(camera)
  camera.position.set(160, 2, 286)
  camera.updateMatrixWorld()
  history.begin(camera, 1792, 946)
  assert.equal(history.valid, false)
  history.end(camera)
})

test('the light volume follows committed cuts, respects xzy order and clears outside the world', () => {
  const light = new LocalLight()
  const cells = new Uint8Array(W * D * H)
  const corner = idx(W - 1, 2, D - 1)
  cells[corner] = 3
  const eye = new Vector3(W, 1, D)
  light.sync(cells, eye)
  const { data, width } = light.blocks.image
  assert.ok(data)
  const slot = 31 + width * (31 + width * 34)
  assert.equal(data[slot], 3)
  assert.equal(data[slot + 1], 0)
  assert.equal(data[0], 1)
  const version = light.blocks.version
  light.sync(cells, eye)
  assert.equal(light.blocks.version, version)
  cells[corner] = 0
  light.invalidate()
  light.sync(cells, eye)
  assert.equal(data[slot], 0)
  cells[corner] = 2
  light.sync(cells, eye.set(W + 8, 1, D))
  assert.equal(data[slot - 8], 2)
  light.sync(cells, eye.set(-50, H + 40, -50))
  assert.ok(!data.some(Boolean))
  light.dispose()
})

test('rock assets embed all textures and supply three progressively coarser LODs', () => {
  for (const id of ['mountainside', 'coastal_cliff_02', 'boulder_01']) {
    const bytes = readFileSync(new URL('../public/materials/geology/' + id + '.glb', import.meta.url))
    assert.equal(bytes.toString('ascii', 0, 4), 'glTF')
    assert.equal(bytes.readUInt32LE(8), bytes.byteLength)
    const doc = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
    assert.equal(doc.images.length, 3)
    for (const image of doc.images) assert.ok(doc.bufferViews[image.bufferView] && !image.uri)
    let count = Infinity
    assert.equal(doc.scenes[0].nodes.length, 3)
    for (const node of doc.scenes[0].nodes) {
      const mesh = doc.meshes[doc.nodes[node].mesh].primitives[0]
      const indices = doc.accessors[mesh.indices].count
      assert.ok(indices < count && indices > 0 && indices % 3 === 0)
      count = indices
    }
  }
})
