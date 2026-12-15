import { newBag } from '../shared/items.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Ray, Scene, Triangle, Vector3 } from 'three'
import { Forest } from '../src/forest.ts'
import { Relics } from '../src/ruins.ts'
import { Walker } from '../src/walker.ts'
import { settle } from '../shared/collapse.ts'
import {
  get,
  getSurface,
  idx,
  LAYER,
  makeTerrain,
  pathBed,
  pathGrade,
  pathSurface,
  ray,
  type Vec,
} from '../shared/terrain.ts'
import { altar, ascent, bell, camp, deadEnds, detours, paths, peak, shaft, trail } from '../shared/world.ts'
import { initialRuins } from '../shared/ruins.ts'
import { dig } from '../server/dig.ts'
import { build } from '../src/mesh.worker.ts'

test('walk the whole mountain and every fork in both directions, with trees and ruins', (t) => {
  const a = makeTerrain()
  const scene = new Scene(),
    forest = new Forest(scene, a),
    relics = new Relics(scene, a)
  t.after(() => {
    forest.dispose()
    relics.dispose()
  })
  const walker = new Walker(a, relics, forest)
  const onMainRoute = (point: Vec) => ascent.some((p) => p.every((v, i) => v === point[i]))
  assert.deepEqual(ascent[0], camp)
  assert.deepEqual(ascent.at(-1), peak)
  assert(ascent.some(([x, y, z]) => y === altar[1] && Math.hypot(x - altar[0], z - altar[2]) <= 4))
  assert(detours.length >= 3 && deadEnds.length >= 6)
  for (const route of detours) assert(onMainRoute(route[0]) && onMainRoute(route.at(-1)!))
  for (const route of deadEnds) {
    assert(onMainRoute(route[0]) && !onMainRoute(route.at(-1)!))
    const [x, y, z] = route.at(-1)!
    const [u, , v] = route.at(-2)!
    const step = 6 / Math.hypot(x - u, z - v)
    const ahead = getSurface(a, x + (x - u) * step, z + (z - v) * step)
    assert(Math.abs(y - ahead) > 10, 'branch should break off at ' + [x, y, z])
  }
  for (const route of paths) {
    walker.p = route[0]
    assert(walker.ground)
    for (const points of [route, route.toReversed()]) {
      walker.keys.add('KeyW')
      for (const [x, y, z] of points.slice(1)) {
        walker.yaw = Math.atan2(walker.x - x, walker.z - z)
        let frames = 0
        while (Math.hypot(x - walker.x, z - walker.z) > 0.06 && frames++ < 900) {
          const previous = walker.y
          walker.step(0.01)
          assert(walker.ground && Math.abs(walker.y - previous) < 0.04, 'uneven step at ' + walker.p)
          assert(!walker.climbing && !walker.blocked(...walker.p))
        }
        assert(frames < 900 && Math.abs(walker.y - y) <= 1.01, walker.p + ' to ' + [x, y, z])
      }
      walker.keys.clear()
      for (let k = 0; k < 40; k++) walker.step(0.01)
      assert(walker.ground)
      assert(Math.abs(walker.y - points.at(-1)![1]) < 0.01)
      assert.equal(walker.stamina, walker.maxStamina)
    }
  }
  // Both wooden spurs join actual cave floors all the way to the pedestals.
  for (const [i, target] of [bell, shaft].entries()) {
    walker.p = i ? trail[2][0] : trail[1].at(-1)!
    walker.yaw = i ? -Math.PI / 2 : 0
    walker.keys.add('KeyW')
    for (let k = 0; k < 1450; k++) walker.step(0.01)
    assert(walker.ground && walker.y === target[1] && !walker.climbing)
    assert(Math.hypot(walker.x - target[0], walker.z - target[2]) < 2)
  }
})

test('rock triangles, shovel hits and footing agree on both the low ravine and upper ridge', () => {
  const a = makeTerrain()
  const meshes = build({ initial: a })
  for (const [start, end] of [
    [ascent[12], ascent[13]],
    [ascent[44], ascent[45]],
  ]) {
    const faces: Triangle[] = []
    for (const { index, position, wear } of meshes) {
      for (let i = 0; i < index.length; i += 3) {
        const j = index[i]
        if (
          !wear[j] ||
          Math.abs(position[j * 3] - start[0]) > 20 ||
          Math.abs(position[j * 3 + 2] - start[2]) > 20
        )
          continue
        const at = (k: number) => new Vector3().fromArray(position, 3 * index[i + k])
        faces.push(new Triangle(at(0), at(1), at(2)))
      }
    }
    const down = new Ray(new Vector3(), new Vector3(0, -1, 0))
    const hit = new Vector3()
    for (let i = 10; i < 90; i++) {
      const x = start[0] + ((end[0] - start[0]) * i) / 100
      const z = start[2] + ((end[2] - start[2]) * i) / 100
      const y = pathGrade(x, z)
      down.origin.set(x, y + 1.6, z)
      let top = -Infinity
      for (const f of faces) if (down.intersectTriangle(f.a, f.b, f.c, false, hit)) top = Math.max(top, hit.y)
      assert(Math.abs(y - top) < 0.08, 'rendered floor at ' + [x, y, z] + ' was ' + top)
      const aim = ray(a, [x, y + 1.6, z], [0, -1, 0], 2)!
      assert(Math.abs(aim.p[1] - y) < 0.003)
      assert.equal(aim.i, idx(Math.floor(x), pathBed(a, x, z) - 1, Math.floor(z)))
    }
  }
})

test('both gorges have steep walls, narrow floors and supported overhangs', () => {
  const a = makeTerrain()
  for (const [x, z] of [
    [104, 221],
    [222, 110],
  ]) {
    const bottom = getSurface(a, x, z)
    for (const sign of [-1, 1]) {
      const depth = getSurface(a, x + 15 * sign, z) - bottom
      assert(depth >= 60 && depth <= 120, 'depth ' + depth)
      assert(Math.abs(getSurface(a, x + 2 * sign, z) - bottom) < 8)
    }
    let overhangs = 0
    for (let j = x - 15; j <= x + 15; j++)
      for (let y = 1; y < 200; y++) if (get(a, j, y, z) && !get(a, j, y - 1, z)) overhangs++
    assert(overhangs > 0)
  }
  // Check every roof, including the underside of the wooden path cutouts.
  const air: number[] = []
  for (let i = LAYER; i < a.length; i++) if (a[i] && !a[i - LAYER]) air.push(i - LAYER)
  assert.equal(settle(a, air).fallen, 0)
})

test('a severed footpath and a collapsing gorge wall match a fresh join after settling', (t) => {
  const a = makeTerrain()
  const relics = new Relics(new Scene(), a)
  t.after(() => relics.dispose())
  const walker = new Walker(a, relics)
  const surfaces = new Map(build({ initial: a }).map((s) => [s.id, s]))
  const update = (indices: number[]) => {
    const patch = Uint32Array.from(indices, (i) => (i << 3) | a[i])
    for (const s of build({ patch })) {
      if (s.index.length) surfaces.set(s.id, s)
      else surfaces.delete(s.id)
    }
  }
  const [x, y, z] = detours[0][2]
  assert(pathSurface(x, y, z))
  const state = {
    total: a.length,
    dug: 0,
    elapsed: 0,
    version: 0,
    ruins: initialRuins(),
  }
  walker.p = [x, pathGrade(x, z), z]
  assert(walker.ground)
  const bag = newBag("walker")
  bag.progress.forge = 9
  const cut = dig(a, state, [x, y + 1.6, z], [0, -1, 0], false, 0, bag)!
  assert(cut.indices.includes(idx(x, y - 1, z)))
  update(cut.indices)
  update(settle(a, cut.indices).indices)
  assert(getSurface(a, x, z) < y - 2)
  walker.step(0.01)
  assert(!walker.ground)

  // A horizontal stroke at the west gorge severs the lip above the recess.
  // Rubble lands in cells that were just emptied by the first patch.
  walker.p = [109.5, 96, 249.5]
  assert(walker.ground)
  const recess: Vec = [109.5, 96, 248.5]
  const lip = getSurface(a, recess[0], recess[2])
  const wall = dig(a, state, walker.eye(0), [-1, 0, 0], false, 0, bag)!
  update(wall.indices)
  assert(!walker.blocked(...recess))
  const collapse = settle(a, wall.indices)
  assert(collapse.fallen > 0)
  update(collapse.indices)
  assert(walker.blocked(...recess))
  walker.p = [recess[0], getSurface(a, recess[0], recess[2]), recess[2]]
  assert(walker.ground && walker.y < lip)
  const fresh = build({ initial: a })
  assert.equal(fresh.length, surfaces.size)
  for (const surface of fresh) assert.deepEqual(surfaces.get(surface.id), surface)
})
