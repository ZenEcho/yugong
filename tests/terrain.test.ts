import { altar, peak, camp, shaft, mill, bell, topStep, gates, CHUNK } from '../shared/world.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  W,
  H,
  D,
  LAYER,
  idx,
  xyz,
  get,
  getSurface,
  originalHeight,
  makeTerrain,
  ray,
} from '../shared/terrain.ts'
import { settle } from '../shared/collapse.ts'
import { build, type Surface } from '../src/mesh.worker.ts'

const blank = () => new Uint8Array(W * H * D)
test('the same mountain has a buried southern gateway, traversable upper tunnels and a level summit', () => {
  const a = makeTerrain()
  assert.equal(Buffer.compare(a, makeTerrain()), 0)
  assert.equal(a.length, W * D * H)
  assert.deepEqual(xyz(idx(W - 1, H - 1, D - 1)), [W - 1, H - 1, D - 1])
  assert.equal(get(a, 200, -1, 1000), 255)
  assert.deepEqual([W, D, H], [320, 320, 384])
  assert.equal(a.length / CHUNK ** 3, 1200)
  assert.ok(!a.some((material) => material > 3))
  assert.equal(get(a, ...camp), 0)
  assert.equal(getSurface(a, camp[0], camp[2]), 0)
  assert.equal(getSurface(a, peak[0], peak[2]), H)
  for (let x = altar[0] - 8; x < altar[0] + 8; x++)
    for (let z = altar[2] - 8; z < altar[2] + 8; z++) {
      assert.equal(originalHeight(x, z), 336)
      assert.equal(getSurface(a, x, z), 336)
    }
  for (const [cx, y, cz] of [mill, bell, shaft]) {
    for (let x = cx - 10; x < cx + 10; x++)
      for (let z = cz - 10; z < cz + 10; z++) {
        assert.ok(get(a, x, y - 1, z))
        assert.ok(get(a, x, y + 14, z))
        for (let h = 0; h < 14; h++) {
          const dam = cx === mill[0] && x === cx && z >= cz - 3 && z < cz && h === 0
          assert.equal(get(a, x, y + h, z), dam ? 1 : 0)
        }
      }
  }
  for (let z = mill[2] + 10; z < topStep - 4; z++) assert.equal(get(a, mill[0], 4, z), 0)
  for (let z = topStep - 4; z < topStep; z++) assert.equal(get(a, mill[0], 4, z), 1)
  for (let z = bell[2] + 10; z < gates[1][2]; z++) assert.equal(get(a, bell[0], bell[1] + 2, z), 0)
  for (let x = gates[2][0]; x < shaft[0] - 10; x++) assert.equal(get(a, x, shaft[1] + 2, shaft[2]), 0)
  const hit = ray(a, [mill[0], 1.6, topStep + 4.5], [0, 0, -3], 6)
  assert.deepEqual(hit, { i: idx(mill[0], 1, topStep - 1), p: [mill[0], 1.6, topStep], n: [0, 0, 1] })
})

test('rays clip to the map, respect reach and pass exactly through shared corners', () => {
  const a = blank()
  a[idx(0, 0, 0)] = a[idx(1, 1, 0)] = a[idx(5, 5, 5)] = 3
  assert.equal(ray(a, [2.5, 2.5, 2.5], [1, 1, 1], 4), null)
  const hit = ray(a, [2.5, 2.5, 2.5], [1, 1, 1], 5)!
  assert.equal(hit.i, idx(5, 5, 5))
  assert.deepEqual(hit.p, [5, 5, 5])
  assert.equal(ray(a, [5, 5, 5], [-1, 0, 0], 4), null)
  assert.equal(ray(a, [5, 5, 5], [0, 0, 0], 6), null)
  assert.equal(ray(a, [5, 5, 5], [NaN, 0, 0], 6), null)
  assert.deepEqual(ray(a, [-2000, 0.5, 0.5], [1, 0, 0], 2000), { i: 0, p: [0, 0.5, 0.5], n: [-1, 0, 0] })
  assert.equal(ray(a, [0.5, 6, 0.5], [0, -1, 0], 4.99), null)
  assert.deepEqual(ray(a, [0.5, 6, 0.5], [0, -1, 0], 5), { i: 0, p: [0.5, 1, 0.5], n: [0, 1, 0] })
})

test('a bridge stays up until its last support is cut, then settles without losing rock or duplicating edits', () => {
  const a = blank()
  for (let x = 20; x <= 30; x++) a[idx(x, 5, 20)] = 2
  for (const x of [20, 30]) for (let y = 0; y < 5; y++) a[idx(x, y, 20)] = 3
  a[idx(24, 0, 20)] = 1
  a[idx(24, 6, 20)] = 3
  a[idx(20, 4, 20)] = 0
  assert.deepEqual(settle(a, [idx(20, 4, 20)]), { indices: [], fallen: 0 })
  a[idx(30, 4, 20)] = 0
  const before = a.slice()
  const { indices, fallen } = settle(a, [idx(30, 4, 20)])
  assert.equal(fallen, 12)
  assert.equal(new Set(indices).size, indices.length)
  assert.equal(get(a, 24, 0, 20), 1)
  assert.equal(get(a, 24, 1, 20), 2)
  assert.equal(get(a, 24, 2, 20), 3)
  for (const i of indices) {
    assert.notEqual(before[i], a[i])
    before[i] = a[i]
  }
  assert.equal(Buffer.compare(before, a), 0)
  for (const x of [20, 30]) assert.equal(get(a, x, 4, 20), 2)
})

test('no accidental connection across packed array row boundaries', () => {
  const a = blank()
  a[idx(0, 2, 1)] = 3
  for (let y = 0; y < 3; y++) a[idx(W - 1, y, 0)] = 1
  assert.equal(settle(a, [idx(0, 1, 1)]).fallen, 1)
  assert.equal(a[idx(0, 0, 1)], 3)
})

test('progressive excavation agrees with a full flood fill after each round', () => {
  const a = blank()
  const area: number[] = []
  for (let x = 50; x < 62; x++)
    for (let y = 0; y < 14; y++)
      for (let z = 60; z < 69; z++) {
        const i = idx(x, y, z)
        area.push(i)
        a[i] = 1 + ((x + y + z) % 3)
      }
  let seed = 23
  for (let round = 0; round < 50; round++) {
    const dirty: number[] = []
    const counts = [0, 0, 0, 0]
    for (const i of area)
      if (a[i]) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        if (seed % 22 < 2) {
          dirty.push(i)
          a[i] = 0
        } else counts[a[i]]++
      }
    const connected = new Set(area.filter((i) => a[i] && i < LAYER))
    for (const i of connected)
      for (const d of [1, -1, W, -W, LAYER, -LAYER]) {
        if (a[i + d]) connected.add(i + d)
      }
    const expected = area.filter((i) => a[i] && !connected.has(i)).length
    assert.equal(settle(a, dirty).fallen, expected)
    for (const i of area) if (a[i]) counts[a[i]]--
    assert.deepEqual(counts, [0, 0, 0, 0])
  }
})

test('Surface Nets close boundary cells and incremental chunk rebuilds match a fresh mesh', () => {
  const a = blank()
  a[0] = a[a.length - 1] = 2
  for (let x = 30; x < 34; x++)
    for (let y = 30; y < 34; y++) for (let z = 30; z < 34; z++) a[idx(x, y, z)] = 3
  const chunks = new Map<number, Surface>()
  let triangles = 0
  for (const s of build({ initial: a })) {
    chunks.set(s.id, s)
    triangles += s.index.length / 3
    assert.ok(s.index.every((i) => 3 * i < s.position.length))
    assert.ok(s.position.every(Number.isFinite))
    assert.ok(s.normal.every(Number.isFinite))
    assert.ok(s.color.every(Number.isFinite))
  }
  assert.equal(triangles, (4 * 4 + 2) * 6 * 2)
  const edits = [idx(31, 31, 31), idx(32, 32, 32), idx(31, 32, 31), 0]
  for (const i of edits) a[i] = 0
  for (const s of build({ patch: Uint32Array.from(edits, (i) => i << 3) })) {
    if (s.index.length) chunks.set(s.id, s)
    else chunks.delete(s.id)
  }
  assert.deepEqual(chunks, new Map(build({ initial: a }).map((s) => [s.id, s])))
})

test('an excavated shaft has a sealed skirt and matching edges across all three chunk boundaries', () => {
  const a = blank()
  for (let y = 0; y <= 34; y++)
    for (let x = 30; x < 35; x++) for (let z = 30; z < 35; z++) a[idx(x, y, z)] = 2
  const parts = new Map(build({ initial: a }).map((s) => [s.id, s]))
  const shaft = Uint32Array.from({ length: 35 }, (_, y) => idx(32, y, 32) << 3)
  for (const s of build({ patch: shaft })) parts.set(s.id, s)

  // Compare world-space coordinates, so a crack between two separate
  // BufferGeometries cannot hide behind matching local vertex indices.
  const edges = new Map<string, number>()
  let bottom = 0
  for (const { position, index } of parts.values()) {
    const points: string[] = []
    for (let i = 0; i < position.length; i += 3) {
      const y = position[i + 1]
      if (y < 0.5) {
        assert.ok(y < -0.035, 'the wall must extend below the ground plane')
        bottom++
      }
      points.push(position.subarray(i, i + 3).join(','))
    }
    for (let i = 0; i < index.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const u = points[index[i + k]],
          v = points[index[i + ((k + 1) % 3)]]
        assert.notEqual(u, v)
        const key = u + '/' + v
        edges.set(key, (edges.get(key) || 0) + 1)
      }
    }
  }
  assert.ok(bottom > 0 && edges.size > 0)
  for (const [edge, count] of edges) {
    const [u, v] = edge.split('/')
    assert.equal(count, 1)
    assert.equal(edges.get(v + '/' + u), 1, 'unpaired edge at ' + edge)
  }
})
