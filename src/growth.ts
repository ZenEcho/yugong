import { touchMode } from './touch.ts'
import { toolGlyph } from './tool-glyph.ts'
import { completed } from './chapters.ts'
import type { StationId } from '../shared/world.ts'
import type { State } from '../shared/net.ts'
import { items, type Bag } from '../shared/items.ts'
import { sites } from '../shared/ruins.ts'
import { learned, mountainName, projectNames } from '../shared/projects.ts'
import { depth, links, linked, formNames, nextRank, rank, skillForm, skillIds, skillSite, type SkillId } from '../shared/skills.ts'
import {
  TOOLS, families, masteryCost, toolCost, toolEffects, unlocked, upgrades, cooldown,
  staminaLimit, staminaRecovery, nextCost, canUpgrade, relicRewards, RELIC_GOAL, type Progress,
} from '../shared/tools.ts'

const fmt = (n: number) => n.toLocaleString('zh-CN')

function progress(label: string, value: number, max: number) {
  return `<progress aria-label="${label}" value="${Math.min(value, max)}" max="${max}"></progress>`
}

function training(p: Progress) {
  return `<div class="practice">${upgrades.map(kind => {
    const cost = nextCost(p, kind)
    const ready = canUpgrade(p, kind)
    const action = !cost ? '满阶' : p.xp < cost ? fmt(cost) : '升级'
    const condition = p.xp < cost ? '升级需熟练度 ' : ''
    const n = p[kind]
    const label = { forge: '锻造', speed: '挖掘速度', stamina: '体力' }[kind]
    const name = label + ' · ' + (kind === 'forge' ? n : n + 1) + ' 阶'
    const value = (level: number) => {
      if (kind === 'forge') return depth(level) + ' 米'
      if (kind === 'speed') return (cooldown({ ...p, speed: level }) / 1000).toFixed(2) + ' 秒'
      return staminaLimit(level) + ' 点'
    }
    const tip = kind === 'forge' ? '增强工具、技能与开山道具' : kind === 'stamina'
      ? `每秒恢复 ${staminaRecovery(n)} 点` : '每次挖掘间隔'
    return `<div title="${tip}"><div><strong>${name}</strong><small>${kind === 'forge' ? 'Q 基础纵深 ' : ''}${value(n)}${cost ? ' → ' + value(n + 1) : ''}</small></div>
      <button data-do="${kind}" class="${ready ? 'primary' : 'secondary'}" ${ready ? '' : 'disabled'}
        aria-label="${name} ${condition}${action}">${action}</button></div>`
  }).join('')}</div>`
}

function toolRack(p: Progress, selected: number) {
  const id = TOOLS[selected] ? selected : p.tool
  const available = unlocked(p, id)
  const current = id === p.tool
  const family = id % families.length
  const mastery = masteryCost(id)
  const next = TOOLS.findIndex((_, index) => !unlocked(p, index))
  const requirement = !available
    ? `熟练度 ${fmt(toolCost(id))}${id >= families.length ? ' 或 ' + families[family] + '法 ' + fmt(mastery) : ''}`
    : current && next >= 0 ? `下一件 · ${TOOLS[next]}　熟练度 ${fmt(p.xp)} / ${fmt(toolCost(next))}` : ''
  const tools = TOOLS.map((name, i) => {
    const locked = !unlocked(p, i)
    const status = i === p.tool ? ' · 已装备' : locked ? ' · 未解锁' : ' · 装备'
    return `<button class="tool-choice ${locked ? 'dormant' : ''}" data-do="${locked ? 'inspectTool' : 'equipTool'}" data-tool="${i}"
      aria-label="${name}${status}" aria-pressed="${i === id}" title="${toolEffects[i]}${status}">
      ${toolGlyph(i)}<span>${name}</span>${p.tool === i ? '<i>◆</i>' : ''}</button>`
  }).join('')
  const rewards = families.map((name, i) => {
    const n = p.mastery[i]
    const reward = items[relicRewards[i]]
    return `<li title="${reward.effect}"><span>${name}法 <b>${n >= RELIC_GOAL ? '◆' : ''}${reward.name}</b></span>
      ${progress(name + '法', n, RELIC_GOAL)}<small>${fmt(n)}${n >= RELIC_GOAL ? ' 次' : ' / ' + RELIC_GOAL}</small></li>`
  }).join('')
  const action = current || !available ? `<span>${current ? '已装备' : '未解锁'}</span>`
    : `<button class="primary" data-do="equipTool" data-tool="${id}">装备</button>`
  return `<div class="tool-rack">${tools}</div>
    <div class="tool-detail">
      <div><strong>${TOOLS[id]}</strong> ${toolEffects[id]}<small>${requirement}</small></div>
      ${action}
    </div>
    <ul class="mastery">${rewards}</ul>`
}

const formEffects: Record<SkillId, string[]> = {
  pierce: ['直线掘进', '纵深增加 6 米', '末端扩张'],
  tide: ['第三击追挖', '追击回神力', '最多九连挖'],
  echo: ['感知岩层', '辨别密岩与孤石', '震裂同材岩石'],
  wide: ['三倍宽度', '加高断面', '十字断面'],
  palm: ['球形开挖', '保留脚下地面', '三段搬山'],
}
function skills(s: State, b: Bag) {
  return `<div class="forms">${skillIds.map(id => {
    const site = skillSite[id]
    const active = site < 0 || learned(s, site)
    const level = rank(b, id)
    const next = nextRank(b, id)
    const current = skillForm(b, id)
    const combo = id === 'pierce' || id === 'palm' || id === 'tide' ? id : null
    const link = combo && linked(b, combo) && (combo !== 'pierce' || learned(s, 0)) ? links[combo] : null
    const count = fmt(b.skills.uses[id])
    const key = touchMode()
      ? { pierce: '穿山劲', tide: '连挖', echo: '感知', wide: '长按穿山劲', palm: '搬山' }[id]
      : { pierce: 'Q', tide: '连挖', echo: '感知', wide: '长按 Q', palm: 'R' }[id]
    const need = next ? `${count} / ${fmt(next.uses)} 次 · 熟练度 ${fmt(next.xp)}` : `${count} 次 · 圆满`
    return `<section>
      <h3>${key}${link && active ? `<span title="${link.effect}">◆ ${link.label}</span>` : ''}<small>${active ? need : sites[site].name + ' · ' + sites[site].reward}</small></h3>
      <div>${formNames[id].map((name, form) => `<button data-do="skillForm" data-skill="${id}" data-form="${form}"
        aria-pressed="${active && current === form}" ${!active || form > level ? 'disabled' : ''}>
        <strong>${name}</strong><small>${formEffects[id][form]}</small></button>`).join('')}</div>
    </section>`
  }).join('')}</div>`
}

const teamVolume = (s: State) => `全队 ${fmt(s.dug)} / ${fmt(s.total)} 方`
const ratio = (n: number, total: number) => Math.floor(n / total * 1000) / 10 + '%'

// Keep the button under the pointer or keyboard focus when teammates dig.
export function updateChronicle(content: HTMLElement, s: State) {
  const title = content.querySelector('.mountain-stats [data-volume]')
  const projects = s.projects
  if (!title || !projects) return
  title.textContent = teamVolume(s)
  content.querySelectorAll('.projects section').forEach((section, i) => {
    const bar = section.querySelector('progress')!
    const n = projects.dug[i]
    if (bar.value === n) return
    bar.value = n
    section.querySelector('h3 small')!.textContent = ratio(n, bar.max)
  })
}

function chronicle(s: State, p: Progress, tracked: number) {
  const projects = s.projects
  const round = projects?.round ?? 1
  return `<div class="mountain-stats">
    <strong>第 ${round} 山 · ${mountainName(round)}</strong>
    <span data-volume>${teamVolume(s)}</span>
    <span>本山贡献 ${fmt(p.roundDug)} 方</span>
    <button class="secondary" data-do="review">回看山志</button>
  </div>
  <div class="projects">${sites.map((site, i) => {
    const dug = projects?.dug[i] ?? 0
    const total = projects?.totals[i] || 1
    const treasure = s.ruins.solved[i] ? '◆ ' + site.reward : s.ruins.displaced[i] ? '营地待领' : '◇ ' + site.reward
    const film = (label: string, id: number) =>
      `<button data-do="chapter" data-film="${id}" aria-label="播放${site.name} · ${label}"><svg viewBox="0 0 12 14" aria-hidden="true"><path d="M1 1 11 7 1 13Z"/></svg>${label}</button>`
    const tasks = projectNames[i].map((name, j) => {
      const done = projects?.done[i * 3 + j]
      const goal = j === 0
        ? `<button data-do="trackProject" data-site="${i}" aria-pressed="${tracked === i}">${tracked === i ? '取消追踪' : '追踪'}</button>`
        : (j === 1 ? '40%' : '90%')
      return `<li class="${done ? 'done' : ''}"><span>${name}</span>${done ? '已完成' : goal}</li>`
    }).join('')
    return `<section>
      <h3>${site.name}<span class="site-films">${film('初见', 2*i)}${completed(s, i) ? film('功成', 2*i+1) : ''}</span><small>${ratio(dug, total)}</small></h3>
      ${progress(site.name, dug, total)}
      <ul>${tasks}</ul>
      <div class="treasure ${s.ruins.solved[i] ? '' : 'locked'}">
        <span>${treasure}</span><small>${site.description}</small>
      </div>
    </section>`
  }).join('')}</div>`
}

function totals(p: Progress) {
  return `<span>熟练度 <b>${fmt(p.xp)}</b></span>
    <span>个人累计 <b>${fmt(p.dug)}</b> 方</span>`
}

export function stationView(id: StationId, p: Progress, selected = -1) {
  return `<div class="growth">
    <div class="growth-head">${totals(p)}</div>
    ${id === 'rack' ? toolRack(p, selected) : training(p)}
    <button class="secondary" data-do="play">离开</button>
  </div>`
}

export function growth(s: State, b: Bag, tab: number, tracked = -1) {
  const tabs = ['修炼', '山志'].map((name, i) =>
    `<button data-do="growthTab" data-tab="${i}" aria-pressed="${tab === i}">${name}</button>`
  ).join('')
  return `<div class="growth">
    <div class="growth-head">
      <div class="growth-tabs">${tabs}</div>
      ${totals(b.progress)}
    </div>
    ${tab === 1 ? chronicle(s, b.progress, tracked) : skills(s, b)}
    <div class="bag-actions"><button class="secondary" data-do="bag">行囊　<kbd>B</kbd></button>
      <button class="primary" data-do="play">继续移山</button></div>
  </div>`
}
