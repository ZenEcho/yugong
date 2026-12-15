import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import type { Player, State } from '../shared/net.ts'
import { initialRuins } from '../shared/ruins.ts'
import { itemIds, items, newBag } from '../shared/items.ts'
import { newProgress, TOOLS, masteryCost, costs, upgrades } from '../shared/tools.ts'
import { depth, skillIds } from '../shared/skills.ts'
import { growth, stationView } from '../src/growth.ts'
import { toolGlyph } from '../src/tool-glyph.ts'
import { satchel } from '../src/satchel.ts'
import { forge } from '../src/handcraft.ts'
import { Companion, clearModel } from '../src/models.ts'

const mountain = (): State => ({
  total: 5_000_000, dug: 4_000_000, elapsed: 3000, version: 1, ruins: initialRuins(),
})

function button(html: string, attrs: string) {
  const match = html.match(/<button\b[^>]*>/g)?.find(tag => tag.includes(attrs))
  assert.ok(match, 'Missing action ' + attrs)
  return match
}

test('neither page of the book offers equipment, upgrades or a shortcut to the stations', () => {
  const b = newBag('a')
  Object.assign(b.progress, { xp: 34380, tool: 18 })
  for (const tab of [0, 1]) {
    const page = growth(mountain(), b, tab)
    assert.equal(page.match(/data-do="growthTab"/g)?.length, 2)
    assert.doesNotMatch(page, /tool-rack|inspectTool|equipTool|practice|返回营地|锻造台|工具架/)
    for (const kind of upgrades) assert.ok(!page.includes(`data-do="${kind}"`))
    for (const name of TOOLS) assert.ok(!page.includes(name))
  }
})

test('the rack shows personal unlocks and one equipped tool, with no upgrades', () => {
  const p = newProgress()
  const first = stationView('rack', p)
  assert.match(first, /下一件 · 铁尖镐　熟练度 0 \/ 20/)
  const start = stationView('rack', p, 7)
  assert.equal(start.match(/data-do="inspectTool"/g)?.length, 23)
  assert.doesNotMatch(start, /toolSlot|tool-slots|常用|滚轮|practice|growthTab/)
  assert.equal(start.match(/<progress/g)?.length, 6)
  assert.match(start, /双牙镐.*双槽并进/)
  assert.match(start, /熟练度 1,700 或 镐法 450/)
  assert.match(stationView('rack', p, 18), /熟练度 10,750 或 铲法 3,900/)
  assert.doesNotMatch(start, /Infinity|NaN|undefined/)
  p.mastery[1] = masteryCost(7)
  assert.doesNotMatch(button(stationView('rack', p), 'data-do="equipTool" data-tool="7"'), /disabled/)
  Object.assign(p, { tool: 18, xp: 34380, forge: 9 })
  const final = stationView('rack', p)
  for (const name of TOOLS) assert.ok(final.includes(name))
  for (const kind of upgrades) assert.ok(!final.includes(`data-do="${kind}"`))
  assert.doesNotMatch(final, /NaN|undefined|Infinity/)
  assert.match(button(final, 'data-tool="18"'), /已装备/)
  assert.doesNotMatch(button(final, 'data-do="equipTool" data-tool="0"'), /disabled/)
  assert.equal(final.match(/<i>◆<\/i>/g)?.length, 1)
  assert.equal(final.match(/data-do="equipTool"/g)?.length, TOOLS.length)
  assert.equal(new Set(TOOLS.map((_, id) => toolGlyph(id))).size, TOOLS.length)
  p.tool = 0
  const basic = stationView('rack', p)
  assert.match(button(basic, 'data-tool="0"'), /破旧木铲 · 已装备/)
  assert.match(basic, /<strong>破旧木铲<\/strong> 球形开挖/)
  assert.doesNotMatch(button(basic, 'data-tool="18"'), /已装备/)
})

test('the forge offers only the three upgrades and respects cost and level limits', () => {
  const p = newProgress()
  const start = stationView('forge', p)
  assert.ok(start.includes(`Q 基础纵深 ${depth(0)} 米 → ${depth(1)} 米`))
  for (const kind of upgrades) assert.match(button(start, `data-do="${kind}"`), /disabled/)
  p.xp = costs.speed[1]
  const early = stationView('forge', p)
  assert.doesNotMatch(button(early, 'data-do="speed"'), /disabled/)
  assert.match(button(early, 'data-do="stamina"'), /disabled/)
  Object.assign(p, { forge: 8, xp: 34380, tool: 18 })
  const ready = stationView('forge', p)
  for (const kind of upgrades) assert.doesNotMatch(button(ready, `data-do="${kind}"`), /disabled/)
  assert.doesNotMatch(ready, /tool-choice|equipTool|inspectTool|growthTab/)
  Object.assign(p, { forge: 9, speed: 14, stamina: 14, xp: 50000 })
  const final = stationView('forge', p)
  assert.equal(final.match(/>满阶</g)?.length, 3)
  assert.doesNotMatch(final, /NaN|undefined|Infinity/)
})

test('skill forms reflect shared discoveries and individual practice', () => {
  const s = mountain()
  const b = newBag('a')
  b.progress.xp = 50_000
  const action = 'data-skill="palm" data-form="1"'
  const start = growth(s, b, 0)
  assert.equal(start.match(/data-do="skillForm"/g)?.length, skillIds.length * 3)
  assert.match(button(start, action), /disabled/)
  s.ruins.solved[3] = true
  assert.match(button(growth(s, b, 0), action), /disabled/)
  b.skills.uses.palm = 15
  b.skills.forms.palm = 1
  const learned = growth(s, b, 0)
  assert.match(button(learned, action), /aria-pressed="true"/)
  assert.doesNotMatch(button(learned, action), /disabled/)
  assert.match(button(learned, 'data-skill="palm" data-form="2"'), /disabled/)
  assert.match(button(growth(s, newBag('b'), 0), action), /disabled/)
})

test('the mountain page tracks incomplete routes and keeps personal totals distinct', () => {
  const s = mountain()
  s.projects = {
    round: 2, totals: [10, 10, 10, 10], dug: [4, 1, 0, 1],
    done: [true, true, ...Array(10).fill(false)], targets: [-1, 2, 3, 4], learned: [true, false, false, false],
  }
  const b = newBag('a')
  b.progress.dug = 3421
  b.progress.roundDug = 456
  const page = growth(s, b, 1, 1)
  assert.match(page, /地下回廊/)
  assert.match(page, /本山贡献 456 方/)
  assert.match(page, /3,421/)
  assert.equal(page.match(/data-do="trackProject"/g)?.length, 3)
  assert.match(button(page, 'data-site="1"'), /aria-pressed="true"/)
  assert.equal(page.match(/已完成/g)?.length, 2)
  assert.match(page, /data-do="review"/)
})

test('rare item redemption is conditional and the selected cut uses the forged dimensions', () => {
  const b = newBag('a')
  b.counts.shuttle = 1
  const basic = satchel(b, 0, 'shuttle').html
  assert.doesNotMatch(basic, /chooseItem/)
  assert.ok(basic.includes(items.shuttle.effect))
  b.choices = 2
  b.progress.forge = costs.forge.length - 1
  const full = satchel(b, 0, 'shuttle').html
  for (const id of itemIds) {
    assert.equal(full.includes(`data-do="chooseItem" data-item="${id}"`), items[id].grade === 1)
  }
  assert.match(full, /宽 5 米、高 6 米、长 22 米/)
  assert.equal(full.match(/data-do="equipSlot"/g)?.length, 2)
  assert.equal(full.match(/data-do="quickSlot"/g)?.length, 3)
})

test('all tools have finite first-person and companion meshes, and a remote change preserves the avatar', () => {
  const material = new T.MeshStandardMaterial()
  const palette = { oak: material, steel: material, brass: material, fabric: material, leather: material, edge: material }
  const p: Player = { id: 'a', name: 'A', slot: 1, p: [0, 1, 0], yaw: 0, pitch: 0, swing: 0 }
  const friend = new Companion(p, palette)
  const held = friend.grip
  const points = (g: T.BufferGeometry) => {
    g.computeBoundingBox()
    const size = g.boundingBox!.getSize(new T.Vector3())
    assert.ok(size.x > 0 && size.y > 0 && size.z > 0 && size.length() < 2)
    assert.ok(g.attributes.color.array.every(Number.isFinite))
  }
  for (let id = 0; id < TOOLS.length; id++) {
    const level = id ? costs.forge.length - 1 : newProgress().forge
    const model = forge(palette, id, level)
    assert.ok(model.children.length > 1)
    model.traverse(o => {
      if (!(o instanceof T.Mesh)) return
      points(o.geometry)
      o.geometry.dispose()
    })
    const old = held.children[0]
    friend.sync({ ...p, tool: id, forge: level })
    if (id) assert.notEqual(held.children[0], old)
    assert.equal(friend.arms[0].children[0], held)
    held.traverse(o => { if (o instanceof T.Mesh) points(o.geometry) })
  }
  material.dispose()
  clearModel(friend.body)
})
