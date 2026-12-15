import { Forest } from '../src/forest.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { actions, checkRuins, initialRuins, interact, sitePoint, sites } from '../shared/ruins.ts'
import { makeTerrain, get, idx, H } from '../shared/terrain.ts'
import { Mesh, Raycaster, Scene, Vector3 } from 'three'
import { Relics, trail } from '../src/ruins.ts'
import { Walker } from '../src/walker.ts'

test('mill water falls silent when blocked, reburied or displaced, including after rejoining', (t) => {
  const a = makeTerrain(),
    s = initialRuins(),
    r = new Relics(new Scene(), a)
  t.after(() => r.dispose())
  const atMill = () => r.waterLevel([160, 2, 266])
  assert.equal(atMill(), 0)
  for (const z of [267, 268, 269]) a[idx(160, 2, z)] = 0
  checkRuins(a, s)
  r.sync(s)
  assert.equal(atMill(), 1)
  assert.equal(r.waterLevel([160, 2, 311]), 0)
  a[idx(160, 2, 268)] = 3
  r.sync(s)
  assert.equal(atMill(), 0)
  assert(s.sluice)
  a[idx(160, 2, 268)] = 0
  r.sync(s)
  assert.equal(atMill(), 1)
  for (let x = 158; x < 162; x++) for (let z = 268; z < 272; z++) a[idx(x, 1, z)] = 0
  checkRuins(a, s)
  assert(s.displaced[0] && s.sluice)
  r.sync(s)
  assert.equal(atMill(), 0)
  const rejoined = new Relics(new Scene(), a)
  t.after(() => rejoined.dispose())
  rejoined.sync(JSON.parse(JSON.stringify(s)))
  assert.equal(rejoined.waterLevel([160, 2, 266]), 0)
})

test('dig out the sluice, ring the bell, align both mirrors and claim each treasure once', () => {
  const a = makeTerrain(),
    s = initialRuins()
  assert.equal(checkRuins(a, s), false)
  assert.equal(interact(a, s, 'relic0'), false)
  a[idx(160, 2, 267)] = a[idx(160, 2, 268)] = 0
  assert.equal(checkRuins(a, s), false)
  a[idx(160, 2, 269)] = 0
  assert.equal(checkRuins(a, s), true)
  assert.equal(interact(a, s, 'mirror1'), true)
  assert.equal(interact(a, s, 'mirror1'), false)
  assert.equal(interact(a, s, 'relic2'), false)
  assert.equal(interact(a, s, 'mirror0'), true)
  assert.equal(s.lit, true)
  for (let i = 0; i < 4; i++) {
    assert.equal(interact(a, s, 'relic' + i), true)
    assert.equal(interact(a, s, 'relic' + i), false)
  }
  assert.ok(s.solved.every(Boolean))
  assert.deepEqual(actions(a, s), [])
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s)
})

test('a skylight is an alternate solution even when the mirrors are untouched', () => {
  const a = makeTerrain(),
    s = initialRuins()
  for (let y = 169; y < H; y++) a[idx(124, y, 160)] = 0
  assert.ok(checkRuins(a, s))
  assert.equal(s.lit, true)
  assert.ok(interact(a, s, 'relic2'))
  assert.deepEqual(s.mirrors, [false, false])
})

test('collapse transfers unclaimed items to camp and never pays twice', () => {
  const a = makeTerrain(),
    s = initialRuins()
  assert.ok(interact(a, s, 'relic1'))
  for (const {
    p: [x, y, z],
  } of sites) {
    for (let u = x - 2; u < x + 2; u++) for (let v = z - 2; v < z + 2; v++) a[idx(u, y - 1, v)] = 0
  }
  assert.ok(checkRuins(a, s))
  assert.ok(!checkRuins(a, s))
  assert.ok(!interact(a, s, 'salvage1'))
  assert.equal(actions(a, s).length, 3)
  for (const action of actions(a, s)) {
    assert.equal(action.p[2], sitePoint(s, 0)[2])
    assert.ok(interact(a, s, action.id))
  }
  assert.ok(s.solved.every(Boolean))
})

test('the initial route to both galleries and the summit has player clearance', () => {
  const a = makeTerrain()
  for (const path of trail)
    for (let i = 1; i < path.length; i++) {
      const p = path[i - 1],
        q = path[i]
      for (let t = 0; t <= 128; t++) {
        const [x, y, z] = p.map((v, k) => v + ((q[k] - v) * t) / 128)
        for (const u of [-0.45, 0.45])
          for (const v of [-0.45, 0.45])
            for (const step of [0.02, 0.95, 1.85])
              assert.ok(
                !get(a, x + u, y + step, z + v),
                'obstruction at ' + [x + u, y + step, z + v].join(','),
              )
      }
    }
})

test('walk the gate stairs, climb every ladder and jump across the broken bridge', () => {
  const a = makeTerrain(),
    scene = new Scene(),
    r = new Relics(scene, a),
    forest = new Forest(scene, a),
    w = new Walker(a, r, forest)
  const step = (n: number) => {
    for (let k = 0; k < n; k++) w.step(0.01)
  }
  w.keys.add('KeyW')
  step(480)
  assert.equal(w.p[1], 2)
  assert.ok(w.z < 312.4)
  // Follow the actual route with W held between turns, including the
  // transition from each landing into the next span. Never spawn in a rung.
  const route = trail[0]
  w.p = [182, 0, 316]
  for (let k = 1; k < route.length; k++) {
    const [, y] = route[k - 1],
      [x, top, z] = route[k]
    const vertical = top !== y
    const leadsToLadder = route[k + 1] && route[k + 1][1] !== top
    if (!vertical) w.yaw = Math.atan2(w.x - x, w.z - z)
    const arrived = () => {
      if (vertical) return w.ground && w.y === top && !w.onLadder
      if (leadsToLadder) return w.onLadder
      return Math.hypot(w.x - x, w.z - z) < 0.06 && w.ground && w.y === top
    }
    for (let i = 0; i < 900 && !arrived(); i++) {
      step(1)
      assert.ok(!w.blocked(...w.p), 'collision at ' + w.p.join(','))
    }
    assert.ok(arrived(), 'cannot reach ' + route[k].join(',') + ' from ' + w.p.join(','))
  }
  assert.ok(r.floor(196, 52, 275) < 52)
  w.p = [196, 52, 281]
  w.ground = true
  w.yaw = 0
  w.keys.clear()
  w.keys.add('KeyW')
  step(88)
  w.keys.add('Space')
  step(10)
  w.keys.delete('Space')
  step(182)
  assert.ok(w.z < 268 && w.y === 52)
  assert.ok(r.blocked(182, 6, 313, 0.26, 1.77))
  assert.ok(r.blocked(182, 12, 312, 0.26, 1.77))
  a.fill(0)
  const s = initialRuins()
  checkRuins(a, s)
  r.sync(s)
  assert.equal(r.floor(196, 52, 282), -Infinity)
  assert.equal(r.ladderAt(182, 0, 313.56), undefined)
  assert.ok(!r.blocked(182, 6, 313, 0.26, 1.77))
  assert.ok(!r.blocked(182, 12, 312, 0.26, 1.77))
  r.dispose()
  forest.dispose()
  assert.equal(scene.children.length, 0)
})

test('every ladder has an open shaft in the rendered boards, braces and collision geometry', (t) => {
  const scene = new Scene()
  const r = new Relics(scene, makeTerrain())
  t.after(() => r.dispose())
  scene.updateMatrixWorld(true)
  const meshes: Mesh[] = []
  scene.traverseVisible((node) => {
    if (node instanceof Mesh) meshes.push(node)
  })
  const route = trail[0]
  for (let i = 1; i < route.length; i++) {
    const [x, y, z] = route[i - 1],
      top = route[i][1]
    if (top === y) continue
    const from = route[i - 2] ?? [x, y, z + 1]
    const angle = Math.atan2(from[0] - x, from[2] - z)
    const u = Math.sin(angle),
      v = Math.cos(angle)
    const px = x + 0.56 * u,
      pz = z + 0.56 * v
    assert.ok(r.blocked(x, y, z, 0.26, 1.77))
    assert.ok(!r.blocked(px, top - 1.5, pz, 0.26, 1.77))
    assert.ok(r.floor(px, top, pz) < top)
    assert.equal(r.floor(x - u, top, z - v), top)
    assert.ok(r.blocked(x - u, top - 1.5, z - v, 0.26, 1.77))
    for (const side of [-0.26, 0, 0.26]) {
      const origin = new Vector3(px + v * side, y + 0.1, pz - u * side)
      const ray = new Raycaster(origin, new Vector3(0, 1, 0), 0, top + 1.77 - origin.y)
      assert.equal(ray.intersectObjects(meshes, false).length, 0, 'covered ladder at ' + route[i])
    }
  }
})

test('room solids stop the player and a smaller eye probe, including the west-facing gallery', () => {
  const a = makeTerrain(),
    scene = new Scene(),
    r = new Relics(scene, a)
  for (const [x, y, z] of [
    [160.5, 2, 264.1],
    [158.5, 2, 264.1],
    [160.5, 4.85, 265.45],
    [152.4, 2, 269.7],
    [155.11, 2, 261.7],
    [156.14, 0, 314],
    [196, 52, 238],
    [192.67, 52, 238],
    [196, 54.1, 238],
    [124, 168, 155.5],
    [124, 168, 164.5],
    [124, 168, 160],
    [162, 336, 165],
  ])
    assert.ok(r.blocked(x, y, z, 0.26, 1.77), [x, y, z].join(','))
  assert.ok(r.blocked(160.5, 3.61, 264.1, 0.08, 0.15))
  assert.ok(!r.blocked(160.5, 3.61, 265.97, 0.08, 0.15))
  assert.ok(!r.blocked(160.5, 8.4, 264.1, 0.26, 1.77))
  assert.ok(!r.blocked(160, 2, 314, 0.26, 1.77))
  assert.ok(!r.blocked(117, 168, 160, 0.26, 1.77))
  assert.equal(r.floor(155.11, 2.8, 261.7), 2.725)
  assert.ok(!r.blocked(155.11, 2.725, 261.7, 0.26, 1.77))
  const state = initialRuins()
  state.displaced[0] = true
  r.sync(state)
  assert.ok(!r.blocked(160.5, 2, 264.1, 0.26, 1.77))
  assert.ok(!r.blocked(152.4, 2, 269.7, 0.26, 1.77))
  assert.ok(r.blocked(148, 0, 326, 0.26, 1.77))
  state.solved[0] = true
  r.sync(state)
  assert.ok(!r.blocked(148, 0, 326, 0.26, 1.77))
  r.dispose()
})

test('walking through an emptied sluice stops at the trestle, with a usable path around the wheel', () => {
  const a = makeTerrain(),
    scene = new Scene(),
    r = new Relics(scene, a)
  for (const z of [267, 268, 269]) a[idx(160, 2, z)] = 0
  const state = initialRuins()
  assert.ok(checkRuins(a, state))
  r.sync(state)
  const w = new Walker(a, r)
  w.keys.add('KeyW')
  w.p = [160.5, 2, 276]
  for (let k = 0; k < 400; k++) w.step(0.01)
  assert.ok(w.z > 265.4 && w.z < 266.1)
  assert.ok(!r.blocked(w.x, w.y, w.z, 0.26, 1.77))
  w.p = [155.7, 2, 274]
  for (let k = 0; k < 220; k++) w.step(0.01)
  assert.ok(w.z < 264)
  for (let k = 0; k < 148; k++) w.step(0.01)
  assert.ok(w.z > 262.7 && w.z < 263)
  r.dispose()
})
