import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Scene, Ray, Triangle, Vector3 } from 'three'
import { build } from '../src/mesh.worker.ts'
import { Relics } from '../src/ruins.ts'
import { camp, stations, stationFront, stationInReach } from '../shared/world.ts'
import { Walker } from '../src/walker.ts'
import { stickInput } from '../src/touch.ts'
import { makeTerrain, idx, type Vec } from '../shared/terrain.ts'
import { initialRuins } from '../shared/ruins.ts'
import { settle } from '../shared/collapse.ts'
import { dig } from '../server/dig.ts'
import type { State } from '../shared/net.ts'

const mountain = makeTerrain()
function player(t: TestContext) {
  const a = mountain.slice(),
    relics = new Relics(new Scene(), a)
  t.after(() => relics.dispose())
  const w = new Walker(a, relics)
  function frames(n: number, keys: string[], dt = 0.01) {
    w.keys = new Set(keys)
    for (let i = 0; i < n; i++) {
      w.step(dt)
      assert.ok(!w.blocked(...w.p), 'entered rock at ' + w.p.join(','))
    }
  }
  return { a, w, frames }
}

test('touch stick has a dead zone, straight lane, analog speed and bounded diagonals', () => {
  assert.deepEqual(stickInput(0.05, -0.05), { right: 0, forward: 0, sprint: false })
  const slow = stickInput(0.01, -0.42)
  assert.equal(slow.right, 0)
  assert.ok(slow.forward > 0.48 && slow.forward < 0.52 && !slow.sprint)
  const diagonal = stickInput(-3, 4)
  assert.ok(diagonal.right < 0 && diagonal.forward < 0 && diagonal.sprint)
  assert.ok(Math.abs(Math.hypot(diagonal.right, diagonal.forward) - 1) < 1e-8)
})

test('touch sprint drains stamina, release stops movement and a brief jump tap survives a frame', t => {
  const { w, frames } = player(t)
  w.stick = stickInput(0, -0.8)
  frames(20, [])
  const walk = camp[2] - w.z
  assert.ok(walk > 0 && w.stamina === w.maxStamina)
  const start = w.z
  w.stick = stickInput(0, -1)
  frames(20, [])
  assert.ok(start - w.z > walk && w.stamina < w.maxStamina)
  w.stick = undefined
  const stop = w.z
  frames(10, [])
  assert.equal(w.z, stop)
  w.jumpQueued = true
  frames(1, [])
  assert.ok(!w.jumpQueued && w.vy > 0)
  frames(100, [])
  assert.ok(w.ground)
})

test('both camp counters can be reached on foot without blocking the central path', t => {
  const { w, frames } = player(t)
  for (const { id, p, yaw } of stations) {
    w.p = [...camp]
    w.yaw = yaw
    assert.equal(stationInReach(w.p), undefined)
    assert.equal(stationInReach(stationFront(id)), id)
    assert.ok(w.blocked(...p))
    assert.ok(!w.blocked(...stationFront(id)))
    frames(170, ['KeyW'])
    assert.equal(stationInReach(w.p), id)
    frames(70, ['KeyW'])
    assert.equal(stationInReach(w.p), id)
    assert.ok(w.z > p[2])
    frames(130, ['KeyS'])
    assert.equal(stationInReach(w.p), undefined)
  }
  for (let z = camp[2]; z >= camp[2] - 12; z -= 0.5) {
    assert.equal(stationInReach([camp[0], 0, z]), undefined)
    assert.ok(!w.blocked(camp[0], 0, z))
  }
})

test('walk up from camp, excavate a player-sized opening with the starter shovel, then enter the waterworks', (t) => {
  const { a, w, frames } = player(t)
  const state: State = {
    total: a.length,
    dug: 0,
    version: 0,
    elapsed: 0,
    ruins: initialRuins(),
  }
  frames(460, ['KeyW'])
  assert.equal(w.y, 2)
  assert.ok(w.z > 312 && w.z < 312.4)
  for (let z = 312; z > 308; z--) {
    const eye: Vec = [w.x, w.y + 1.6, w.z]
    const top = dig(a, state, eye, [0, 0, -1], false, 0)!
    assert.equal(top.p[2], z)
    frames(8, ['KeyW'])
    assert.ok(w.z > z, 'a head-height slot alone is too small to walk through')
    const distance = eye[2] - z,
      norm = Math.hypot(distance, 1.1)
    const base = dig(a, state, eye, [0, -1.1 / norm, -distance / norm], false, 0)!
    assert.equal(base.p[2], z)
    assert.equal(settle(a, [...top.indices, ...base.indices]).fallen, 0)
    frames(30, ['KeyW'])
    assert.ok(w.z < z)
  }
  frames(740, ['KeyW'])
  assert.ok(w.z > 270 && w.z < 274)
  assert.equal(w.y, 2)
  assert.ok(w.ground)
})

test('W alone catches the ladder, pauses on release, steps over the sill and backs down with S', (t) => {
  const { w, frames } = player(t)
  for (const hz of [60, 90, 144]) {
    w.p = [182.59, 0, 313.83]
    frames(hz, ['KeyE'], 1 / hz)
    assert.equal(w.y, 0)
    assert.ok(!w.climbing)
    frames(hz, ['KeyW'], 1 / hz)
    assert.ok(w.climbing && w.onLadder && Math.abs(w.y - 5.5) < 0.01)
    const mid = w.p
    frames(hz, [], 1 / hz)
    assert.deepEqual(w.p, mid)
    assert.equal(w.vy, 0)
    frames(Math.ceil((hz * (13 - w.y)) / 5.5), ['KeyW'], 1 / hz)
    frames(hz, [], 1 / hz)
    assert.ok(w.ground && !w.onLadder && w.z < 312.5)
    assert.equal(w.y, 13)
    assert.equal(w.vy, 0)
    frames(hz, ['KeyS'], 1 / hz)
    assert.ok(w.y > 9 && w.y < 10 && w.climbing)
    frames(hz * 3, ['KeyS'], 1 / hz)
    assert.equal(w.y, 0)
    assert.ok(w.ground && !w.climbing && w.z > 315)
  }
})

test('solid rungs stop strafing through the ladder and walking into its back', (t) => {
  const { w, frames } = player(t)
  w.p = [182, 0, 313.65]
  w.yaw = Math.PI / 2
  frames(40, ['KeyD'])
  assert.ok(w.ground && w.z > 313.34 && w.z < 313.41)
  w.p = [182, 0, 312.36]
  w.yaw = Math.PI
  frames(40, ['KeyW'])
  assert.ok(w.ground && !w.onLadder && w.z < 312.67)
})

test('both angled guardrails stop the player between posts and have a finite height', (t) => {
  const { w, frames } = player(t)
  w.yaw = Math.atan2(-14, 4)
  for (const side of [-1, 1]) {
    w.p = [189, 13, 311]
    frames(45, [side === 1 ? 'KeyD' : 'KeyA', 'ShiftLeft'])
    const across = (w.x - 189) * Math.cos(w.yaw) - (w.z - 311) * Math.sin(w.yaw)
    assert.ok(w.ground && side * across > 0.67 && side * across < 0.84)
    const x = 189 + side * Math.cos(w.yaw) * 1.15,
      z = 311 - side * Math.sin(w.yaw) * 1.15
    assert.ok(w.blocked(x, 13, z))
    assert.ok(!w.blocked(x, 14.2, z))
  }
})

test('walking off a high ledge keeps the previous safe checkpoint even on its refresh frame', (t) => {
  const { w, a, frames } = player(t)
  const landing: Vec = [16.5, 27, 316.84]
  for (const z of [316, 317]) a[idx(16, 26, z)] = 2
  w.p = landing
  frames(64, [])
  assert.deepEqual(w.checkpoint, landing)
  frames(30, ['KeyS'])
  assert.ok(!w.ground && w.z > 318.26)
  assert.deepEqual(w.checkpoint, landing)
  frames(80, ['KeyS'])
  assert.ok(w.y < 22 && !w.ground)
  frames(150, [])
  assert.deepEqual(w.p, landing)
  assert.equal(w.vy, 0)
  assert.ok(w.ground)
})

test('falling rubble lifts the player to safety and a mined-away checkpoint falls back to camp', (t) => {
  const { w, a, frames } = player(t)
  w.p = [16.5, 0, 316.5]
  a[idx(16, 5, 316)] = 3
  assert.equal(settle(a, [idx(16, 4, 316)]).fallen, 1)
  assert.ok(w.blocked(...w.p))
  w.safe()
  assert.deepEqual(w.p, [16.5, 1, 316.5])
  frames(60, [])
  assert.deepEqual(w.checkpoint, w.p)
  a[idx(16, 0, 316)] = 0
  w.recover()
  assert.deepEqual(w.p, [160, 0, 332])
  assert.ok(w.ground)
})

test('sprinting drains only while moving, then gives way to walking until rested', (t) => {
  const { w, frames } = player(t)
  w.p = [12, 0, 338]
  w.yaw = -Math.PI / 2
  frames(120, ['ShiftLeft'])
  assert.equal(w.stamina, 100)
  frames(1000, ['KeyW', 'ShiftLeft'])
  assert(Math.abs(w.x - 94) < 0.01)
  assert(w.exhausted)
  assert.equal(w.stamina, 0)
  const start = w.x
  frames(50, ['KeyW', 'ShiftLeft'])
  assert(Math.abs(w.x - start - 2.4) < 0.01)
  frames(600, ['KeyW'])
  assert(!w.exhausted)
  assert.equal(w.stamina, w.maxStamina)
  w.setStaminaLevel(1)
  assert.equal(w.maxStamina, 115)
  frames(1000, ['KeyW', 'ShiftRight'])
  assert(Math.abs(w.stamina - 15) < 0.01)
  assert(!w.exhausted)
  w.setStaminaLevel(14)
  assert.equal(w.maxStamina, 310)
  assert(Math.abs(w.stamina - 210) < 0.01)
  frames(170, [])
  assert(Math.abs(w.stamina - 253) < 0.5)
})

test('walking and jumping cannot scale a cliff, and a tired climber falls without regripping in air', (t) => {
  const { w, a, frames } = player(t)
  for (let y = 0; y < 48; y++) a[idx(16, y, 315)] = 2
  w.p = [16.5, 0, 316.4]
  frames(200, ['KeyW', 'ShiftLeft'])
  assert.equal(w.y, 0)
  frames(200, ['KeyW', 'Space'])
  assert(!w.climbing && w.ground && w.y === 0)
  frames(600, ['KeyW', 'KeyE'])
  assert(w.climbing && w.y > 21 && w.stamina < 5)
  frames(80, ['KeyW', 'KeyE'])
  assert(!w.climbing && w.exhausted && w.vy < 0)
  frames(50, ['KeyW', 'KeyE'])
  assert.equal(w.stamina, 0)
  frames(400, [])
  assert(w.ground && !w.exhausted)
})

test('a tired player rests on a ladder and can still descend', (t) => {
  const { w, frames } = player(t)
  w.p = [182, 0, 313.56]
  w.stamina = 4
  frames(60, ['KeyW'])
  assert(w.exhausted && w.onLadder)
  const height = w.y
  frames(35, [])
  assert.equal(w.y, height)
  frames(10, ['KeyS'])
  assert(w.y < height)
  frames(220, [])
  assert(!w.exhausted && w.stamina > 25)
  frames(50, ['KeyW'])
  assert(w.y > height)
})

test('a low overhang stops climbing without trapping the player and an open lip is climbable', (t) => {
  const { w, a, frames } = player(t)
  for (let y = 0; y < 5; y++) a[idx(16, y, 315)] = 2
  a[idx(16, 3, 316)] = 2
  w.p = [16.5, 0, 316.4]
  frames(100, ['KeyW', 'KeyE'])
  assert.ok(w.y > 1 && w.y < 1.25)
  frames(50, ['KeyS'])
  assert.ok(w.z > 318 && w.ground)
  a[idx(16, 3, 316)] = 0
  for (const hz of [60, 90, 144]) {
    w.p = [16.5, 0, 316.4]
    frames(Math.round(hz * 1.54), ['KeyW', 'KeyE'], 1 / hz)
    frames(hz, [], 1 / hz)
    assert.ok(w.z < 316 && w.ground)
    assert.equal(w.y, 5)
  }
})

test('the camera clears the actual triangles of a narrow pit beside the waterworks, including at jump height', (t) => {
  const { a, w } = player(t)
  // A low north-facing recess meeting the east wall of a small excavation.
  // The old corner vertex protruded into the air cell by more than 33 cm.
  for (let z = 257; z <= 259; z++) {
    a[idx(164, 1, z)] = a[idx(164, 2, z)] = a[idx(165, 1, z)] = 0
    if (z > 257) a[idx(164, 0, z)] = 0
  }
  a[idx(165, 0, 259)] = 0
  const faces: Triangle[] = []
  for (const { position, index } of build({ initial: a })) {
    for (let k = 0; k < index.length; k += 3) {
      const j = index[k] * 3
      if (Math.abs(position[j] - 164) > 3 || Math.abs(position[j + 2] - 257) > 3 || position[j + 1] > 5)
        continue
      const point = (i: number) => new Vector3().fromArray(position, index[i] * 3)
      faces.push(new Triangle(point(k), point(k + 1), point(k + 2)))
    }
  }
  const hit = new Vector3()
  for (const x of [164.261, 164.5, 164.739])
    for (const z of [257.261, 257.4]) {
      for (const y of [1, 1.22]) {
        w.p = [x, y, z]
        w.gait = Math.PI / 4
        assert.ok(!w.blocked(...w.p))
        const eye = new Vector3(...w.eye(1))
        assert.deepEqual(w.p, [x, y, z], 'a valid pose must not be teleported')
        for (const face of faces) {
          face.closestPointToPoint(eye, hit)
          assert.ok(hit.distanceTo(eye) >= 0.1499, 'rock entered the camera clearance envelope')
        }
        for (const v of [
          [-1, 0, 0],
          [0, 0, -1],
          [0, 1, 0],
          [-1, 1, -1],
        ]) {
          const view = new Ray(eye, new Vector3(...v).normalize())
          assert.ok(
            faces.some((f) => view.intersectTriangle(f.a, f.b, f.c, true, hit) && eye.distanceTo(hit) < 1.2),
            'front-facing wall missing in direction ' + v.join(','),
          )
        }
      }
    }
})

test('a restored pose inside a tunnel pillar is relocated before the camera renders', (t) => {
  const { w } = player(t)
  w.p = [162.63, 2, 280]
  assert.ok(w.blocked(...w.p))
  const [x, y, z] = w.eye(0)
  assert.ok(!w.blocked(...w.p))
  assert.deepEqual([x, z], [w.x, w.z])
  assert.ok(Math.hypot(x - 162.63, z - 280) <= 2)
  assert.ok(y - w.y > 1 && y - w.y < 1.77)
})

test('a shoulder at the centre seam glides into a one-cell opening without clipping the lip', (t) => {
  const { a, w, frames } = player(t)
  for (let z = 308; z < 312; z++) {
    a[idx(160, 3, z)] = 0
    a[idx(160, 2, z)] = 0
  }
  w.p = [160, 2, 312.31]
  frames(8, [])
  assert.equal(w.x, 160)
  frames(140, ['KeyW'])
  assert.ok(w.x > 160.26 && w.x < 160.34)
  assert.ok(w.z < 308)
})

test('the one-cell entrance also allows a full-height step when the next two cells are clear', (t) => {
  const { a, w, frames } = player(t)
  for (let z = 308; z < 312; z++) {
    a[idx(160, 3, z)] = 0
    a[idx(160, 4, z)] = 0
    a[idx(160, 2, z)] = 1
  }
  frames(798, ['KeyW', 'ShiftLeft'])
  assert.ok(w.z < 277)
  assert.ok(w.x > 160.26 && w.x < 160.34)
})
