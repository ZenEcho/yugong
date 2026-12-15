import assert from 'node:assert/strict'
import test from 'node:test'
import { D, H, LAYER, W, idx } from '../shared/terrain.ts'
import { Skylight } from '../src/skylight.ts'

test('skylight follows a breached roof and falling rock in the committed terrain', () => {
  const visible = new Uint8Array(LAYER * H)
  const cell = (y: number) => idx(17, y, 32)
  visible[cell(1)] = 1
  visible[cell(8)] = visible[cell(9)] = visible[cell(10)] = 2
  visible[idx(18, 10, 32)] = 3
  const sky = new Skylight(visible)
  const commit = (...edits: [number, number][]) => {
    const patch = Uint32Array.from(edits, ([y, value]) => (cell(y) << 3) | value)
    for (const edit of patch) visible[edit >>> 3] = edit & 7
    sky.update(patch)
  }

  assert.equal(sky.surface(17.5, 32.5), 11)
  commit([9, 0], [10, 0], [8, 0])
  assert.equal(sky.surface(17, 32), 2)
  assert.equal(sky.surface(18, 32), 11)
  commit([6, 3], [5, 2])
  assert.equal(sky.surface(17, 32), 7)
  commit([6, 0], [2, 3], [5, 0], [3, 2])
  assert.equal(sky.surface(17, 32), 4)
})

test('skylight represents a 384 m summit and empty columns without wrapping', () => {
  const visible = new Uint8Array(LAYER * H)
  const peak = idx(W - 1, H - 1, D - 1)
  visible[peak] = 3
  const sky = new Skylight(visible)
  assert.equal(sky.surface(W - 1, D - 1), H)
  assert.equal(sky.surface(W, D - 1), 0)
  assert.equal(sky.surface(-0.1, D), 0)
  visible[peak] = 0
  sky.update(Uint32Array.of(peak << 3))
  assert.equal(sky.surface(W - 1, D - 1), 0)
  visible[peak] = 3
  sky.update(Uint32Array.of((peak << 3) | 3))
  assert.equal(sky.surface(W - 1, D - 1), H)
})
