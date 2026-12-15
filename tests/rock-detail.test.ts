import assert from 'node:assert/strict'
import test from 'node:test'
import { BufferAttribute, BufferGeometry } from 'three'
import { build, type Surface } from '../src/mesh.worker.ts'
import { refineRock } from '../src/rock-detail.ts'
import { maxOffset } from '../src/geology.ts'
import { idx, LAYER, H } from '../shared/terrain.ts'

function geometry(s: Surface) {
  const g = new BufferGeometry()
  for (const key of ['position', 'normal', 'color', 'wear', 'loam', 'fault', 'bedding'] as const)
    g.setAttribute(key, new BufferAttribute(s[key], key === 'wear' || key === 'loam' ? 1 : 3))
  g.setIndex(new BufferAttribute(s.index, 1))
  return g
}

test('a mixed bank retains its material boundary through both subdivisions and a cut', () => {
  const cells = new Uint8Array(LAYER * H)
  const rock = idx(10, 10, 10)
  cells[rock] = 3
  cells[rock + 1] = 1
  const base = geometry(build({ initial: cells })[0])
  const refined = refineRock(base)
  const fine = refineRock(refined, true)
  for (const g of [base, refined, fine]) {
    const soil = g.getAttribute('loam')
    assert.equal(soil.count, g.getAttribute('position').count)
    assert.ok(soil.array.includes(0) && soil.array.includes(.5) && soil.array.includes(1))
    g.dispose()
  }
  const [cut] = build({ patch: Uint32Array.of((rock + 1) << 3) })
  assert.ok(cut.loam.length && cut.loam.every(weight => weight === 0))
})

test('detailed rock and original chunks seal the same shaft after a cut through a chunk corner', () => {
  const a = new Uint8Array(LAYER * H)
  for (let x = 29; x < 36; x++)
    for (let z = 29; z < 36; z++) for (let y = 0; y <= 35; y++) a[idx(x, y, z)] = 3
  const chunks = new Map(build({ initial: a }).map((s) => [s.id, s]))
  const patch = Uint32Array.from({ length: 36 }, (_, y) => idx(32, y, 32) << 3)
  for (const s of build({ patch })) chunks.set(s.id, s)

  const edges = new Set<string>()
  let finer = 0,
    coarse = 0
  for (const s of chunks.values()) {
    if (!s.index.length) continue
    const base = geometry(s)
    const first = s.id % 3 ? refineRock(base) : base
    const g = s.id % 3 === 2 ? refineRock(first, true) : first
    if (g !== base) {
      assert.ok(g.index!.count > base.index!.count)
      finer++
    } else coarse++
    const p = g.getAttribute('position'),
      n = g.getAttribute('normal')
    const offset = g.getAttribute('fault'),
      bedding = g.getAttribute('bedding')
    const vertices: string[] = []
    for (let i = 0; i < p.count; i++) {
      assert.ok(Math.abs(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) - 1) < 1e-5)
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i)
      assert.ok(Number.isFinite(x + y + z))
      // Preserve the clear inner volume of the one-cell opening.
      assert.ok(Math.max(Math.abs(x - 32.5), Math.abs(z - 32.5)) >= 0.389)
      // Paired edges must agree at every camera distance, not only at
      // their original coordinates. Compare both endpoints of the blend.
      const dx = offset.getX(i),
        dy = offset.getY(i),
        dz = offset.getZ(i)
      assert.ok(Math.hypot(dx, dy, dz) <= maxOffset + 0.00001)
      assert.ok(Math.abs(Math.hypot(bedding.getX(i), bedding.getY(i), bedding.getZ(i)) - 1) < 1e-5)
      vertices.push([x, y, z, dx, dy, dz, bedding.getX(i), bedding.getY(i), bedding.getZ(i)].join(','))
    }
    const ix = g.index!.array
    for (let i = 0; i < ix.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const u = vertices[ix[i + j]],
          v = vertices[ix[i + ((j + 1) % 3)]]
        assert.notEqual(u, v)
        const edge = u + '/' + v
        assert.ok(!edges.has(edge))
        edges.add(edge)
      }
    }
    base.dispose()
    if (g !== base) g.dispose()
    if (g !== first) first.dispose()
  }
  assert.ok(finer && coarse)
  for (const key of edges) {
    const [u, v] = key.split('/')
    assert.ok(edges.has(v + '/' + u), 'unpaired edge ' + key)
  }
})
