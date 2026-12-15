import test from 'node:test'
import assert from 'node:assert/strict'
import { Scene } from 'three'
import type { State, Vec } from '../shared/net.ts'
import { initProjects, routePoint } from '../shared/projects.ts'
import { initialRuins } from '../shared/ruins.ts'
import { idx, makeTerrain, ray, W, H, D } from '../shared/terrain.ts'
import { REACH } from '../shared/tools.ts'
import { Forest } from '../src/forest.ts'
import { overlook, teleport } from '../src/gm/travel.ts'
import { Relics } from '../src/ruins.ts'
import { Walker } from '../src/walker.ts'

function blank(blocked = () => false) {
  const relics = { blocked, floor: () => -Infinity } as unknown as Relics
  return new Walker(new Uint8Array(W * H * D), relics)
}

function arrive(w: Walker, target: Vec, range = REACH) {
  const original = [w.p, w.checkpoint, w.pitch, w.yaw]
  const dest = overlook(w, target)
  assert.deepEqual([w.p, w.checkpoint, w.pitch, w.yaw], original)
  assert.ok(dest)
  const { p, yaw, pitch } = dest
  assert.ok(teleport(w, p, yaw, pitch))
  assert.ok(w.ground && !w.blocked(...p))
  assert.ok(Math.abs(pitch) <= 1.54)
  const cp = Math.cos(pitch)
  const dir: Vec = [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp]
  const hit = ray(w.a, w.eye(0), dir, range)
  assert.ok(hit)
  return hit.i
}

test('GM can face all four starting routes without entering a rock, tree or ruin', t => {
  const a = makeTerrain()
  const scene = new Scene()
  const relics = new Relics(scene, a)
  const forest = new Forest(scene, a)
  t.after(() => {
    forest.dispose()
    relics.dispose()
  })
  const s: State = { ruins: initialRuins(), dug: 0, total: 0, elapsed: 0, version: 0 }
  initProjects(s, a, a)
  relics.sync(s.ruins)
  const w = new Walker(a, relics, forest)
  for (let i = 0; i < 4; i++) {
    // The mirror chamber's ceiling is too high to reach with a shovel.
    assert.equal(arrive(w, routePoint(s, i), i === 2 ? 16 : REACH), s.projects!.targets[i])
  }
})

test('a visible, reachable landing beats a blocked sightline and the exposed target column', () => {
  const w = blank()
  for (let y = 0; y < 5; y++) w.a[idx(3, y, 5)] = 2
  w.a[idx(5, 1, 5)] = 3
  assert.equal(arrive(w, [5.5, 1.5, 5.5]), idx(5, 1, 5))
  assert.equal(w.y, 0)
  assert.ok(w.x !== 5.5 || w.z !== 5.5)
})

test('buried cells lead to the top of their column with the crosshair on the first covering rock', () => {
  const w = blank()
  for (let z = 5; z <= 7; z++) {
    for (let x = 5; x <= 7; x++) {
      for (let y = 0; y <= 26; y++) w.a[idx(x, y, z)] = 2
    }
  }
  assert.equal(arrive(w, [6.5, 3.5, 6.5]), idx(6, 26, 6))
  assert.deepEqual(w.p, [6.5, 27, 6.5])
})

test('map edges, stale targets and blocked fallback landings stay in bounds', () => {
  const w = blank()
  w.a[idx(0, 0, 0)] = w.a[idx(W - 1, H - 1, D - 1)] = 1
  assert.equal(arrive(w, [0.5, 0.5, 0.5]), idx(0, 0, 0))
  assert.equal(arrive(w, [W - 0.5, H - 0.5, D - 0.5]), idx(W - 1, H - 1, D - 1))
  const invalid: Vec[] = [[-1, 0, 0], [NaN, 1, 2], [W, 0, 0], [0, H, 0], [0, 0, D], [1.5, 1.5, 1.5]]
  for (const target of invalid) assert.equal(overlook(w, target), undefined)
  const sealed = blank(() => true)
  sealed.a[idx(1, 8, 1)] = 1
  assert.equal(overlook(sealed, [1.5, 8.5, 1.5]), undefined)
})
