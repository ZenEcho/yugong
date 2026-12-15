import assert from 'node:assert/strict'
import test from 'node:test'
import { afterStroke, roll } from '../server/loot.ts'
import { settle } from '../shared/collapse.ts'
import { excavation } from '../shared/excavate.ts'
import { newBag, type Bag } from '../shared/items.ts'
import type { State, Vec } from '../shared/net.ts'
import { initProjects, updateProjects } from '../shared/projects.ts'
import { initialRuins } from '../shared/ruins.ts'
import {
  linkIds, linked, MAX_POWER, rank, resolveSkill, skillCut, skillIds, WIDE_HOLD, type Cast, type SkillEffect,
} from '../shared/skills.ts'
import { get, getSurface, LAYER, makeTerrain, W } from '../shared/terrain.ts'
import {
  costs, earn, families, nextCost, REWARD_INTERVAL, swingDelay, toolCost, TOOLS, unlocked, upgrades,
} from '../shared/tools.ts'

// A cadence model, not a clear-time estimate. Each second represents one
// successful action including repositioning. Four repeatable rock faces sample
// real geometry without assuming a player can teleport between unbroken walls.
const actions = 10 * 3600
const survey: [Vec, Vec][] = [
  [[159.5, 3.6, 263.5], [0, 0, -1]],
  [[203.5, 53.6, 238.5], [1, 0, 0]],
  [[124.5, 169.6, 154.5], [0, 0, -1]],
  [[163.5, 337.6, 154.5], [0, 0, -1]],
]
type Sample = { count: number; effect?: SkillEffect; material: number }
function sampler() {
  const a = makeTerrain()
  const cache = new Map<string, Sample>()
  return (s: State, b: Bag, kind: Cast | 'normal', face: number, now: number) => {
    const { progress: p, skills: sk } = b
    const key = [face, p.forge, kind, kind === 'normal' ? p.tool : -1,
      sk.combo === 2, sk.charged, sk.forms.tide, sk.forms.echo,
      kind === 'normal' ? 0 : sk.forms[kind], s.ruins.solved[0]].join('/')
    const cached = cache.get(key)
    if (cached) return cached
    const [eye, dir] = survey[face]
    const feet: Vec = [eye[0], eye[1] - 1.6, eye[2]]
    const cut = kind === 'normal'
      ? excavation(a, s, eye, dir, false, now, b, feet)
      : skillCut(a, eye, dir, feet, b, kind)
    assert(cut && cut.indices.length, key)
    const sample = { count: cut.indices.length, effect: cut.effect, material: a[cut.target] }
    cache.set(key, sample)
    return sample
  }
}

function player(join: number, interval: number, owner: number) {
  const bag = newBag(String(owner))
  const tools = new Set([0])
  const contributions = TOOLS.map(() => ({ hits: 0, dug: 0 }))
  let casts = 0
  const combos = new Set<string>()
  const events: number[] = [0], major: number[] = [0]
  const q: number[] = [], r: number[] = []
  let seed = 227, drops = 0
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  function act(t: number, s: State, sample: ReturnType<typeof sampler>) {
    if (t < join) return
    const now = t * 1000
    const { progress: p, skills: sk } = bag
    const wide = s.ruins.solved[2] && q.length % 2 === 1
    const ready = now >= sk.qReadyAt + (wide ? WIDE_HOLD : 0) && t - (q.at(-1) ?? -100) >= interval
    const kind = s.ruins.solved[3] && sk.power === MAX_POWER ? 'palm'
      : ready ? (wide ? 'wide' : 'pierce') : 'normal'
    if (kind === 'normal') {
      const family = Math.floor(p.xp / 60) % families.length
      p.tool = 0
      for (const id of tools) if (id % families.length === family) p.tool = Math.max(p.tool, id)
      assert(now >= p.nextDig)
      p.nextDig = now + swingDelay(bag, false, now)
    } else if (kind === 'palm') r.push(t)
    else q.push(t)
    const hit = sample(s, bag, kind, (p.xp + Math.floor(p.xp / 11)) % survey.length, now)
    resolveSkill(bag, s, kind, hit.effect, now)
    if (kind === 'normal') {
      contributions[p.tool].hits++
      contributions[p.tool].dug += hit.count
      afterStroke(bag, false, now)
      if (roll(bag, hit.material, random)) drops++
    } else casts += hit.count
    s.dug += hit.count
    const reward = earn(p, hit.count, kind === 'normal')
    let changed = !!reward
    for (const key of upgrades) {
      if (p.xp >= nextCost(p, key)) {
        p[key]++
        changed = true
      }
    }
    const before = tools.size
    for (let i = 1; i < TOOLS.length; i++) if (!tools.has(i) && unlocked(p, i)) tools.add(i)
    let special = tools.size !== before
    for (const id of skillIds) {
      const form = rank(bag, id)
      if (form > sk.forms[id]) {
        sk.forms[id] = form
        special = true
      }
    }
    if (p.xp % REWARD_INTERVAL === 0) {
      bag.choices++
      changed = true
    }
    for (const key of linkIds) if (!combos.has(key) && linked(bag, key)) {
      combos.add(key)
      special = true
    }
    if (special) major.push(p.xp)
    if (changed) events.push(p.xp)
  }

  function results() {
    const { progress: p } = bag
    assert.equal(p.xp, actions - join)
    assert.equal(bag.choices, Math.floor(p.xp / REWARD_INTERVAL))
    const gaps = (a: number[]) => a.slice(1).map((n, i) => n - a[i])
    const median = (a: number[]) => gaps(a).sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)]
    assert(q.length && r.length && drops > 0)
    assert(Math.max(...gaps(r)) <= MAX_POWER + 1)
    assert(Math.max(...gaps([...events, p.xp])) <= 300)
    if (!join) {
      for (const key of upgrades) assert.equal(p[key], costs[key].length - 1)
      for (const id of skillIds) assert.equal(rank(bag, id), 2)
      assert.equal(tools.size, TOOLS.length)
      assert(contributions.every((c) => c.hits > 0 && c.dug >= c.hits))
      assert.equal(major[1], 20)
      assert(events.at(-1)! >= 9 * 3600)
      assert.equal(combos.size, 3)
      if (interval === 12) {
        const lastTool = toolCost(TOOLS.length - 1)
        assert(Math.max(...gaps(major.filter(x => x <= lastTool))) <= 1800)
        // After the rack is complete only skill forms and links can add major events.
        assert.deepEqual(major.filter(x => x >= lastTool), [16250, 20250, 22600, 24800, 27000, 29200, 31400, 34200])
      }
    } else if (p.xp >= toolCost(TOOLS.length - 1)) assert.equal(tools.size, TOOLS.length)
    else assert(tools.size < TOOLS.length)
    return {
      tools: tools.size, q: median(q), r: median(r),
      frequent: Math.max(...gaps([...events, p.xp])),
      major: Math.max(...gaps([...major, p.xp])),
      late: Math.max(...gaps([p.xp / 2, ...major.filter((x) => x > p.xp / 2), p.xp])),
      last: major.at(-1)!,
    }
  }
  function totals() {
    const p = bag.progress
    assert.equal(contributions.reduce((n, c) => n + c.dug, 0) + casts, p.dug)
    assert.equal(contributions.reduce((n, c) => n + c.hits, 0) + q.length + r.length, p.xp)
    assert.deepEqual(p.mastery, families.map((_, family) =>
      contributions.reduce((n, c, i) => n + (i % families.length === family ? c.hits : 0), 0)))
    return { contributions, casts }
  }
  return { bag, act, results, totals }
}

// Ordinary hits include follow-up waves and echoes. Active Q/R cuts never
// inflate the contribution of the tool held at cast time.
function report(team: ReturnType<typeof player>[], label: string) {
  const totals = team.map((member) => member.totals())
  const tools = TOOLS.map((name, i) => {
    const hits = totals.reduce((sum, p) => sum + p.contributions[i].hits, 0)
    const dug = totals.reduce((sum, p) => sum + p.contributions[i].dug, 0)
    return hits ? `${name} ${hits}/${dug}` : ''
  })
  const casts = totals.reduce((sum, p) => sum + p.casts, 0)
  console.log(`${label}（命中/方）${tools.filter(Boolean).join('，')}，Q/R 共 ${casts} 方`)
}

test('ten-hour progression across solo, three- and five-player schedules, including late arrivals', () => {
  const sample = sampler()
  for (const joins of [[0], [0, 0, 3600], [0, 0, 0, 7200, 18000], [0, 0, 27000]]) {
    const s: State = { total: 0, dug: 0, version: 0, elapsed: 0, ruins: initialRuins() }
    const team = joins.map((join, i) => player(join, [12, 0, 20, 12, 12][i], i))
    for (let t = 0; t < actions; t++) {
      // A party discovers the four ruins once, 3/20/45/75 minutes in.
      const site = [180, 1200, 2700, 4500].indexOf(t)
      if (site >= 0) s.ruins.solved[site] = true
      for (const member of team) member.act(t, s, sample)
    }
    assert.equal(s.dug, team.reduce((sum, member) => sum + member.bag.progress.dug, 0))
    if (team.length === 1) report(team, '单人重复岩面抽样')
    const rows = team.map((m) => m.results())
    const lead = rows[0]
    console.log(`${rows.length}人 · 工具数 ${rows.map((x) => x.tools).join('/')} · Q/R 中位间隔(秒) ` +
      rows.map((x) => x.q + '/' + x.r).join(' ') +
      (rows.length === 1 ? ` · 最大间隔(秒) 属性/挑战/稀有自选 ${lead.frequent} 工具/招式/连携 ${lead.major} 后半程工具/招式/连携 ${lead.late} · 末次工具/招式/连携 ${lead.last} 次` : ''))
  }
})

// Fresh full mountain per run. The same players now share finite terrain.
// A deterministic move to an exposed column replaces walking. The simulation
// spends one second per action and settles each simultaneous batch together.
for (const joins of [[0], [0, 0, 3600], [0, 0, 0, 1800, 3600]]) {
  test(`full mountain with active skills and independent progress, party size ${joins.length}`, () => {
    const a = makeTerrain()
    const s: State = { total: 0, dug: 0, version: 0, elapsed: 0, ruins: initialRuins() }
    initProjects(s, a, a)
    s.total = s.projects!.totals.reduce((sum, n) => sum + n, 0)
    const team = joins.map((join, i) => player(join, [12, 0, 20, 12, 12][i], i))
    const columns = Array.from({ length: LAYER }, (_, i) => i)
    const dirty: number[] = []
    let seed = 31, fallen = 0
    const cut: ReturnType<typeof sampler> = (state, bag, kind, _face, now) => {
      // A vertical collapse can never refill a completely empty column.
      let x, z, top
      for (;;) {
        assert(columns.length)
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        const i = Math.floor(seed / 2 ** 32 * columns.length)
        x = columns[i] % W
        z = Math.floor(columns[i] / W)
        top = getSurface(a, x, z)
        if (top) break
        columns[i] = columns[columns.length - 1]
        columns.pop()
      }
      let eye: Vec = [x + 0.5, top + 1.6, z + 0.5]
      let dir: Vec = [0, -1, 0]
      // The floor-preserving shovel needs a side face. On flat ground use
      // the starting shovel, and switch to basic palm for isolated remnants.
      if (kind === 'normal' && bag.progress.tool === 12) {
        const side = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([u, v]) =>
          top > 2 && !get(a, x + u, top - 1, z + v) && !get(a, x + u, top - 2, z + v))
        if (side) {
          eye = [x + side[0] + 0.5, top - 0.5, z + side[1] + 0.5]
          dir = [-side[0], 0, -side[1]]
        } else bag.progress.tool = 0
      }
      const feet: Vec = [eye[0], eye[1] - 1.6, eye[2]]
      let hit = kind === 'normal'
        ? excavation(a, state, eye, dir, false, now, bag, feet)
        : skillCut(a, eye, dir, feet, bag, kind)
      if (!hit && kind === 'palm' && bag.skills.forms.palm) {
        bag.skills.forms.palm = 0
        hit = skillCut(a, eye, dir, feet, bag, kind)
      }
      assert(hit, `${kind} ${bag.progress.tool} at ${eye}`)
      const material = a[hit.target]
      for (const i of hit.indices) {
        if (!a[i]) assert.fail('double-counted rock ' + i)
        a[i] = 0
        dirty.push(i)
      }
      updateProjects(state, a, hit.indices, 0)
      return { count: hit.indices.length, effect: hit.effect, material }
    }
    while (s.dug < s.total && s.elapsed < actions) {
      const site = [180, 1200, 2700, 4500].indexOf(s.elapsed)
      if (site >= 0) s.ruins.solved[site] = true
      for (const member of team) {
        if (s.dug === s.total) break
        member.act(s.elapsed, s, cut)
      }
      const collapse = settle(a, dirty)
      if (collapse.fallen) {
        fallen += collapse.fallen
        updateProjects(s, a, collapse.indices, collapse.fallen)
      }
      dirty.length = 0
      s.elapsed++
    }
    const players = team.map((p) => p.bag.progress)
    assert.equal(s.dug, s.total)
    assert.equal(s.dug, players.reduce((sum, p) => sum + p.roundDug, 0))
    assert(!a.some(Boolean))
    assert.deepEqual(s.projects!.dug, s.projects!.totals)
    assert(s.projects!.done.every(Boolean))
    for (const [i, p] of players.entries()) {
      assert(p.dug && p.roundDug === p.dug)
      assert(p.xp === s.elapsed - joins[i] || p.xp === s.elapsed - joins[i] - 1)
      for (const key of upgrades) assert.equal(p[key], costs[key].filter((n) => n <= p.xp).length - 1)
    }
    if (players.length > 1) assert(players[0].xp > players.at(-1)!.xp)
    console.log(`${team.length}人清山 ${s.dug} 方 · ${s.elapsed} 秒 · 塌落 ${fallen} 方 · 加入秒数 ${joins.join('/')} · ` +
      `个人动作数 ${players.map((p) => p.xp).join('/')} · 个人方量 ${players.map((p) => p.dug).join('/')}`)
    report(team, `${team.length}人清山`)
  })
}
