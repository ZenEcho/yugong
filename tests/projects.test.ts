import assert from 'node:assert/strict'
import test from 'node:test'
import type { State } from '../shared/net.ts'
import {
  district, initProjects, learned, mountainName, mountainTerrain, routePoint, updateProjects,
} from '../shared/projects.ts'
import { initialRuins } from '../shared/ruins.ts'
import { idx, LAYER, makeTerrain, W } from '../shared/terrain.ts'

const fresh = (): State => ({ total: 0, dug: 0, elapsed: 0, version: 0, ruins: initialRuins() })

test('four districts credit only removed volume, crossing each threshold once', () => {
  const a = new Uint8Array(LAYER)
  const groups = [idx(160, 0, 200), idx(161, 0, 200), idx(160, 0, 199), idx(161, 0, 199)]
    .map((i, k) => Array.from({ length: 10 }, (_, j) => i + (k % 2 ? j : -j)))
  for (const i of groups.flat()) a[i] = 2
  const s = fresh()
  initProjects(s, a, a)
  const p = s.projects!
  assert.deepEqual(p.totals, [10, 10, 10, 10])
  updateProjects(s, a, groups[0], 10)
  assert.deepEqual(p.dug, [0, 0, 0, 0])
  for (let j = 0; j < 10; j++) {
    const indices = groups.map((group) => group[j])
    for (const i of indices) a[i] = 0
    updateProjects(s, a, indices, 0)
    for (let k = 0; k < 4; k++) {
      assert.equal(p.dug[k], j + 1)
      assert.equal(p.done[k * 3 + 1], j + 1 >= 4)
      assert.equal(p.done[k * 3 + 2], j + 1 >= 9)
    }
  }
})

test('each route points to an actual obstruction, survives backfill and restores from terrain', () => {
  const base = makeTerrain()
  const a = base.slice()
  const s = fresh()
  initProjects(s, base, base)
  const p = s.projects!
  assert.deepEqual(p.totals, [1363353, 1336365, 3798691, 3674893])
  assert(!p.done.some(Boolean))
  const target = p.targets[1]
  a[target] = 0
  updateProjects(s, a, [target], 1)
  assert.notEqual(p.targets[1], target)
  assert.equal(p.dug[1], 0)
  a[target] = base[target]
  updateProjects(s, a, [target], 1)
  assert.equal(p.targets[1], target)
  for (let k = 0; k < 4; k++) {
    while (!p.done[k * 3]) {
      const [x, y, z] = routePoint(s, k)
      const i = idx(Math.floor(x), Math.floor(y), Math.floor(z))
      assert(a[i])
      assert.equal(district(i), k)
      a[i] = 0
      updateProjects(s, a, [i], 0)
    }
    assert.equal(p.done.filter(Boolean).length, k + 1)
  }
  assert.equal(p.dug[0], 3)
  const restored = fresh()
  initProjects(restored, base, a)
  assert.deepEqual(restored.projects, p)
  const plug = idx(160, 2, 269)
  a[plug] = 1
  updateProjects(s, a, [plug], 1)
  updateProjects(s, a, [], 0)
  assert.deepEqual(p, restored.projects)
})

test('later mountains rotate buried galleries, wells and seams without moving the exposed rock', () => {
  const base = makeTerrain()
  const s = fresh()
  s.ruins.solved[2] = true
  const targets = new Set()
  assert.equal(mountainName(1), '王屋山')
  for (const round of [2, 3, 4]) {
    const a = mountainTerrain(base, round)
    initProjects(s, a, a, round)
    s.ruins = initialRuins()
    assert(learned(s, 2))
    assert(!learned(s, 1))
    assert(!s.projects!.done.some(Boolean))
    targets.add(routePoint(s, 1).join(','))
    let carved = 0, changed = 0
    for (let i = 0; i < a.length; i++) {
      if (a[i] === base[i]) continue
      if (!base[i + 1] || !base[i - 1] || !base[i + W] || !base[i - W] ||
          !base[i + LAYER] || !base[i - LAYER]) assert.fail('altered surface at ' + i)
      if (a[i]) changed++
      else carved++
    }
    if (round === 4) {
      assert(changed > 1_000_000)
      assert.equal(carved, 0)
    } else {
      assert(carved > 100_000)
      assert.equal(changed, 0)
    }
    if (round === 2) assert.equal(Buffer.compare(a, mountainTerrain(base, 5)), 0)
  }
  assert.equal(targets.size, 3)
})
