import assert from 'node:assert/strict'
import test from 'node:test'
import { Scene, Texture } from 'three'
import { cinematic, readQuality, renderScale } from '../src/quality.ts'
import { Stream } from '../src/stream.ts'
import { idx, makeTerrain, originalHeight } from '../shared/terrain.ts'
import { topStep, waterfall } from '../shared/world.ts'

test('touch rendering budgets survive rotation and scale down on tablets', () => {
  assert.equal(renderScale('low', 390, 844, 3, 4096, true), 1.3)
  for (const q of ['low', 'medium'] as const) {
    for (const [w, h] of [[390, 844], [1024, 1366], [320, 568]]) {
      const scale = renderScale(q, w, h, 3, 4096, true)
      assert.equal(scale, renderScale(q, h, w, 3, 4096, true))
      assert.ok(w * h * scale * scale <= (q === 'low' ? 600_001 : 1_000_001))
    }
  }
})

test('quality preferences preserve the three original tiers and default safely to high', () => {
  for (const name of ['low', 'medium', 'high', 'ultra', 'extreme']) assert.equal(readQuality(name), name)
  for (const invalid of [null, undefined, 0, 'constructor', 'toString', '__proto__', '']) {
    assert.equal(readQuality(invalid), 'high')
  }
  assert.equal(renderScale('low', 1792, 946, 2, 8192), .8)
  assert.equal(renderScale('medium', 1792, 946, 2, 8192), 1.15)
  assert.equal(renderScale('high', 1792, 946, 2, 8192), 2)
})

test('extreme keeps native Retina and 5K, oversamples 1080p and respects the GPU limit', () => {
  assert.ok(cinematic('extreme') && cinematic('ultra') && !cinematic('high'))
  assert.equal(renderScale('extreme', 1792, 946, 2, 16384), 2)
  assert.equal(renderScale('extreme', 5120, 2880, 1, 16384), 1)
  assert.equal(renderScale('extreme', 1920, 1080, 1, 16384), 1.6)
  assert.equal(renderScale('extreme', 2880, 5120, 2, 4096), .8)
})

test('ultra renders native Retina and 4K frames and respects both dimensional and area limits', () => {
  assert.equal(renderScale('ultra', 1792, 946, 2, 8192), 2)
  assert.ok(renderScale('ultra', 3840, 2160, 1, 8192) >= 1)
  assert.equal(renderScale('ultra', 1280, 720, 1, 8192), 1.25)
  for (const [w, h, limit] of [[1920, 1080, 2048], [5120, 2880, 8192], [1280, 7200, 8192], [7200, 960, 4096]]) {
    const scale = renderScale('ultra', w, h, 3, limit)
    assert.ok(scale > 0 && Math.max(w, h) * scale <= Math.min(5120, limit))
    assert.ok(Math.floor(w * scale) * Math.floor(h * scale) <= 10_000_000)
  }
})

test('wet rock follows the current waterfall geometry across a source cut and restoration', (t) => {
  const scene = new Scene(), cells = makeTerrain(), mist = new Texture()
  const stream = new Stream(scene, cells, mist)
  t.after(() => { stream.dispose(); mist.dispose() })
  const { x, head, back } = waterfall
  let z = topStep
  while (z > back && originalHeight(x, z) <= head) z--
  const source = idx(x, head, z)
  const rock = cells[source]
  assert.ok(rock)
  const centerline = stream.centerline
  const before = centerline.slice()
  stream.setUltra(true)
  assert.ok(centerline[1] > back)
  const geometry = stream.geometry
  const columns = geometry.parameters.widthSegments
  for (let y = 0; y <= head; y++) {
    const i = (head - y) * (columns + 1) + columns / 2
    assert.equal(centerline[2 * y], geometry.attributes.position.getX(i))
    assert.equal(centerline[2 * y + 1], geometry.attributes.position.getZ(i))
  }
  cells[source] = 0
  stream.sync()
  assert.ok(centerline.every(v => v < 0))
  cells[source] = rock
  stream.sync()
  assert.deepEqual(centerline, before)
  stream.setUltra(false)
  assert.deepEqual(stream.centerline, before)
})
