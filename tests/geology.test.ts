import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from '../src/mesh.worker.ts'
import { faultBlend, maxOffset } from '../src/geology.ts'
import { idx, LAYER, H, D, pathCourse } from '../shared/terrain.ts'
import { gateSteps, topStep, waterfall } from '../shared/world.ts'

test('a cut at the edge of the smoothing kernel updates both sides of the seam', () => {
  const a = new Uint8Array(LAYER * H)
  for (let x = 24; x < 40; x++)
    for (let z = 14; z < 25; z++) for (let y = 0; y < 27; y++) a[idx(x, y, z)] = 2
  const [, right] = build({ initial: a })
  // x=29 is three cells from the shared x=32 vertices. Only their
  // folded shape and lighting change on the right side of this edit.
  const cell = idx(29, 17, 24)
  a[cell] = 0
  const result = build({ patch: Uint32Array.of(cell << 3) })
  assert.deepEqual(result[1].position, right.position)
  assert.notDeepEqual(result[1].fault, right.fault)
  assert.deepEqual(result, build({ initial: a }))
})

test('a distant cliff breaks up vertically without displacing the interactive wall', () => {
  const a = new Uint8Array(LAYER * H)
  for (let x = 5; x < 24; x++) for (let z = 11; z < 29; z++) for (let y = 0; y < 85; y++) a[idx(x, y, z)] = 2
  const offsets: number[] = []
  for (const s of build({ initial: a })) {
    for (let i = 0; i < s.position.length; i += 3) {
      const [x, y, z] = s.position.subarray(i, i + 3)
      if (x !== 16 || y < 10 || y > 76 || z < 28) continue
      const normal = s.bedding.subarray(i, i + 3)
      assert.ok(Math.abs(Math.hypot(...normal) - 1) < 1e-5)
      offsets.push(s.fault[i + 2])
    }
  }
  assert.ok(Math.max(...offsets) - Math.min(...offsets) > 1)
  assert.equal(faultBlend(13.5), 0)
  assert.equal(faultBlend(34), 1)
  // Even a fault offset pointing directly toward the player must stay
  // outside the extended shovel's reach throughout the transition.
  for (let d = 13.5; d <= 34; d += 0.125) assert.ok(d - maxOffset * faultBlend(d) >= 13.5)
})

test('the folded cliff keeps the trail, gate and waterfall core fixed even beside the world boundary', () => {
  const a = new Uint8Array(LAYER * H)
  // Add material up to the final row, beyond the bilinear grade table.
  for (let x = waterfall.x - 6; x < gateSteps.x + 8; x++)
    for (let z = topStep - 12; z < D; z++)
      for (let y = 0; y < (z < topStep ? 51 : 9); y++) a[idx(x, y, z)] = 2
  for (let x = 240; x < 250; x++)
    for (let z = 159; z < 170; z++) for (let y = 0; y < pathCourse(x, z); y++) a[idx(x, y, z)] = 2
  let gate = 0,
    spray = 0,
    trail = 0
  for (const s of build({ initial: a })) {
    for (let i = 0; i < s.position.length; i += 3) {
      const [x, y, z] = s.position.subarray(i, i + 3)
      const offset = Math.hypot(s.fault[i], s.fault[i + 1], s.fault[i + 2])
      assert.ok(Number.isFinite(offset))
      if (s.wear[i / 3] && y > 150) trail++
      else if (z > topStep - 3 && Math.abs(x - gateSteps.x) < 5 && y > 2 && y < 10) gate++
      else if (z > topStep - 11 && Math.abs(x - waterfall.x) < 2.5 && y > 10) spray++
      else continue
      assert.equal(offset, 0)
    }
  }
  assert.ok(gate && spray && trail)
})
