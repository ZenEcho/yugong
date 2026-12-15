import { chargeLimits, dugLimit, statLimit, type PlayerDetails } from '../shared/admin-player.ts'
import { dropRules, effects, itemIds, items, newBag, type Item } from '../shared/items.ts'
import { formNames, MAX_POWER, nextRank, rank, skillIds, skillNames } from '../shared/skills.ts'
import { costs, families, masteryCost, TOOLS, unlocked, upgrades } from '../shared/tools.ts'
import { camp, positionMax, positionMin } from '../shared/world.ts'
import type { Vec } from '../shared/net.ts'
import { api } from './api.ts'
import { toolGlyph } from './tool-glyph.ts'
import './player-editor.css'

type OpenPanel = (view: string, title: string, html: string, wide?: boolean) => void
const axes = ['X', 'Y', 'Z']
const levels = { forge: '锻造', speed: '挖掘速度', stamina: '体力' }
const charges = Object.keys(chargeLimits) as (keyof typeof chargeLimits)[]
const relics = itemIds.filter(id => items[id].kind === 'relic')
const supplies = itemIds.filter(id => items[id].kind !== 'relic')
const timed = supplies.filter(id => items[id].duration && id !== 'recall')

// Markup contains only game definitions and numeric values. Player names go through textContent.
function numeric(name: string, label: string, value: number, max = statLimit, min = 0, decimal = false) {
  return `<div><label for="player-${name}">${label}</label>
    <input id="player-${name}" name="${name}" type="number" inputmode="${decimal ? 'decimal' : 'numeric'}"
      value="${Number(value)}" min="${min}" max="${max}" step="${decimal ? 'any' : 1}" required aria-invalid="false"></div>`
}

function select(name: string, label: string, options: string[], current: number, ids?: string[]) {
  return `<div><label for="player-${name}">${label}</label><select id="player-${name}" name="${name}">
    ${options.map((option, i) =>
      `<option value="${ids?.[i] ?? i}" ${i === current ? 'selected' : ''}>${option}</option>`).join('')}
    </select></div>`
}

function group(title: string, fields: string, layout = '') {
  return `<fieldset><legend>${title}</legend><div class="player-grid ${layout}">${fields}</div></fieldset>`
}

function checkbox(name: string, label: string) {
  return `<label for="player-${name}"><input type="checkbox" id="player-${name}" name="${name}">${label}</label>`
}

function pages({ bag, position, anchor }: PlayerDetails) {
  const { progress: p, skills: s } = bag
  const slot = (name: string, label: string, ids: Item[], id: Item | null) =>
    select(name, label, ['空', ...ids.map(item => items[item].name)], id ? ids.indexOf(id) + 1 : 0, ['', ...ids])
  const inventory = (ids: Item[]) => ids.map(id => {
    const { icon, grade, name } = items[id]
    const svg = `<svg aria-hidden="true" viewBox="0 0 32 32" data-grade="${grade}"><path d="${icon}"/></svg>`
    return numeric('count-' + id, svg + name, bag.counts[id] ?? 0)
  }).join('')
  return {
    进度: group('个人进度',
      numeric('xp', '熟练度', p.xp) + numeric('dug', '累计贡献（方）', p.dug, dugLimit) +
      numeric('roundDug', '本山贡献（方）', p.roundDug, dugLimit) +
      upgrades.map(key => select(key, levels[key], costs[key].map((_, i) =>
        (key === 'forge' ? i : i + 1) + ' 阶'), p[key])).join('')) +
      group('位置', axes.map((key, i) =>
        numeric(key, key, (position ?? camp)[i], positionMax[i], positionMin[i], true)).join('') +
        '<button type="button" class="player-camp">回到营地</button>', 'player-position'),
    工具: group('装备', select('tool', '手持工具', TOOLS, p.tool), 'player-tool') +
      group('工具熟练度', families.map((name, i) =>
        numeric('mastery' + i, toolGlyph(i) + name + '法', p.mastery[i])).join('')),
    技能: group('技能修炼', skillIds.map(id =>
      numeric('uses-' + id, skillNames[id] + '次数', s.uses[id]) +
      select('form-' + id, skillNames[id] + '形态', formNames[id], s.forms[id])).join(''), 'player-pairs') +
      group('状态', numeric('power', '神力', s.power, MAX_POWER) + numeric('combo', '连击', s.combo, 2) +
        select('charged', '蓄力', ['未蓄力', '已蓄力'], Number(s.charged))),
    道具: group('随身道具', inventory(supplies), 'player-counts') +
      group('法宝', inventory(relics), 'player-counts'),
    装备: group('快捷栏', bag.quick.map((id, i) => slot('quick' + i, '快捷 ' + (i + 1), supplies, id)).join('')) +
      group('法宝与准备', bag.equipped.map((id, i) => slot('equipped' + i, '法宝 ' + (i + 1), relics, id)).join('') +
        slot('armed', '准备道具', supplies.filter(id => items[id].kind === 'cut'), bag.armed)) +
      group('剩余次数', charges.map(id =>
        numeric('charges-' + id, items[id].name, bag.charges[id] ?? 0, chargeLimits[id])).join('') +
        numeric('streak', '家书计数', bag.streak, effects.letterStrokes) + numeric('choices', '珍稀任选', bag.choices),
      'player-counts'),
    效果: `<fieldset class="player-effect">
      <legend id="effect-title">下发效果</legend>
      <div class="player-grid">
        ${select('item', '道具', timed.map(id => items[id].name), 0, timed)}
        ${numeric('seconds', '秒数（0 清除）', items[timed[0]].duration / 1000, 86400)}
        <button type="submit" class="primary">下发</button>
      </div>
      <output id="effect-result" role="status"></output>
    </fieldset>` +
      group('道具掉落', select('first', '掉落阶段', ['常规', '首次'], Number(bag.first)) +
        numeric('misses', '连续未掉落次数', bag.misses), 'player-pairs') +
      group('重置', checkbox('clearCooldown', '清除挥铲和技能冷却') +
        (anchor ? checkbox('clearRecall', '清除缩地符标记（' + anchor.map(n => +n.toFixed(2)).join(', ') + '）') : ''),
      'player-reset'),
  }
}

function controls(form: HTMLFormElement, data: PlayerDetails) {
  const { bag, online } = data
  const sections = Object.entries(pages(data))
  form.innerHTML = `<div class="player-tabs">${sections.map(([title], i) =>
    `<button type="button" aria-controls="settings-${i}" aria-pressed="${i === 0}">${title}</button>`).join('')}</div>
    <div class="player-fields">${sections.map(([title, fields], i) =>
      `<section id="settings-${i}" aria-label="${title}" ${i ? 'hidden' : ''}>${fields}</section>`).join('')}</div>`
  const tabs = form.querySelectorAll<HTMLButtonElement>('.player-tabs button')
  const views = form.querySelectorAll('section')
  const scroller = form.querySelector('.player-fields')!
  function show(view: Element) {
    views.forEach((section, i) => {
      section.hidden = section !== view
      tabs[i].ariaPressed = String(!section.hidden)
    })
    scroller.scrollTop = 0
  }
  tabs.forEach((button, i) => button.onclick = () => show(views[i]))
  if (online) form.querySelectorAll<HTMLFieldSetElement>('fieldset:not(.player-effect)').forEach(group => group.disabled = true)

  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement
  const choice = (name: string) => form.elements.namedItem(name) as HTMLSelectElement
  const value = (name: string) => Number((form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement).value)
  const selected = (name: string) => (choice(name).value || null) as Item | null
  const tool = choice('tool')
  const preview = newBag('')
  const { progress: p, skills: s } = preview
  function syncTraining(changed: string) {
    p.xp = value('xp')
    p.mastery = families.map((_, i) => value('mastery' + i))
    for (const id of skillIds) s.uses[id] = value('uses-' + id)
    // A deliberate equipment change grants its prerequisites. Lowering stats does the reverse.
    if (changed === 'tool' && !unlocked(p, value('tool'))) {
      const family = value('tool') % families.length
      p.mastery[family] = masteryCost(value('tool'))
      input('mastery' + family).valueAsNumber = p.mastery[family]
    }
    for (const id of skillIds) {
      const move = choice('form-' + id)
      while (changed === move.name && move.selectedIndex > rank(preview, id)) {
        const need = nextRank(preview, id)!
        input('xp').valueAsNumber = p.xp = Math.max(p.xp, need.xp)
        input('uses-' + id).valueAsNumber = s.uses[id] = Math.max(s.uses[id], need.uses)
      }
      const level = rank(preview, id)
      move.selectedIndex = Math.min(move.selectedIndex, level)
      formNames[id].forEach((name, i) => move.options[i].text = name + (i > level ? ' · 补足修炼' : ''))
    }
    if (!unlocked(p, value('tool'))) tool.value = '0'
    TOOLS.forEach((name, i) => tool.options[i].text = name + (unlocked(p, i) ? '' : ' · 补足工具熟练度'))
  }
  const slots = [...form.querySelectorAll<HTMLSelectElement>('[name^=quick], [name^=equipped], [name=armed]')]
  function syncSlots(changed: string) {
    const recall = data.anchor && !input('clearRecall').checked
    const missing = (id: string) => !(id === 'recall' && recall) && !value('count-' + id)
    for (const slot of slots) {
      const item = slot.value
      if (!item) continue
      if (slot.name === changed) {
        if (missing(item)) input('count-' + item).value = '1'
        if (changed !== 'armed') {
          const previous = slots.find(other => other !== slot && other.name !== 'armed' && item === other.value)
          if (previous) previous.value = ''
        }
      }
      if (missing(item)) slot.value = ''
    }
    for (const slot of slots) for (const option of slot.options) {
      const id = option.value as Item
      if (id) option.text = items[id].name + (missing(id) ? ' +1' : '')
    }
  }
  function sync(changed = '') {
    input('misses').max = String((value('first') ? dropRules.first : dropRules.pity) - 1)
    syncTraining(changed)
    syncSlots(changed)
  }
  sync()
  let spawnAtCamp = data.position === null
  form.onchange = e => {
    const field = e.target as HTMLInputElement
    if (axes.includes(field.name)) spawnAtCamp = false
    if (!field.validity.valid) return
    if (/^(xp|mastery|tool|uses-|form-)/.test(field.name)) syncTraining(field.name)
    else if (/^(count-|quick|equipped|armed|clearRecall)/.test(field.name)) syncSlots(field.name)
    else if (field.name === 'first') sync()
  }
  form.querySelector<HTMLButtonElement>('.player-camp')!.onclick = () => {
    axes.forEach((key, i) => input(key).valueAsNumber = camp[i])
    spawnAtCamp = true
    form.dispatchEvent(new Event('input'))
  }

  return () => {
    input('roundDug').setCustomValidity(value('roundDug') > value('dug') ? '本山贡献不能超过累计贡献' : '')
    const invalid = form.querySelector<HTMLInputElement>('input:invalid:not([form])')
    if (invalid) {
      show(invalid.closest('section')!)
      invalid.ariaInvalid = 'true'
      invalid.setAttribute('aria-describedby', 'error')
      invalid.focus()
      throw new Error(invalid.labels![0].textContent + ' · ' + invalid.validationMessage)
    }
    sync()
    Object.assign(bag.progress, { xp: p.xp, mastery: p.mastery, tool: value('tool'),
      dug: value('dug'), roundDug: value('roundDug') })
    for (const key of upgrades) bag.progress[key] = value(key)
    Object.assign(bag.skills, { uses: s.uses, power: value('power'), combo: value('combo'), charged: !!value('charged') })
    for (const id of skillIds) bag.skills.forms[id] = value('form-' + id)
    bag.choices = value('choices')
    bag.streak = value('streak')
    for (const id of itemIds) bag.counts[id] = value('count-' + id)
    for (const id of charges) bag.charges[id] = value('charges-' + id)
    bag.quick = bag.quick.map((_, i) => selected('quick' + i))
    bag.equipped = bag.equipped.map((_, i) => selected('equipped' + i))
    bag.armed = selected('armed')
    const position = axes.map(value) as Vec
    bag.first = !!value('first')
    bag.misses = value('misses')
    return {
      bag, position: spawnAtCamp && position.every((v, i) => v === camp[i]) ? null : position,
      clearRecall: input('clearRecall')?.checked || undefined,
      clearCooldown: input('clearCooldown').checked || undefined,
    }
  }
}

function effectCommand(form: HTMLFormElement, save: HTMLButtonElement, code: string, id: number) {
  const group = form.querySelector<HTMLFieldSetElement>('.player-effect')!
  const item = group.querySelector('select')!
  const seconds = group.querySelector('input')!
  const result = group.querySelector('output')!
  const command = document.querySelector<HTMLFormElement>('#player-command')!
  // Enter in the duration field must only send this command, never save pending edits.
  for (const field of group.querySelectorAll('input, select, button')) field.setAttribute('form', command.id)
  item.onchange = () => seconds.valueAsNumber = items[item.value as Item].duration / 1000
  group.oninput = e => {
    e.stopPropagation()
    result.textContent = ''
    seconds.ariaInvalid = 'false'
    seconds.removeAttribute('aria-describedby')
  }
  command.onsubmit = async e => {
    e.preventDefault()
    if (group.disabled || form.inert) return
    if (!seconds.validity.valid) {
      result.textContent = '时长需为 0 至 86400 的整数'
      seconds.ariaInvalid = 'true'
      seconds.setAttribute('aria-describedby', result.id)
      seconds.focus()
      return
    }
    const readOnly = save.disabled
    const duration = seconds.valueAsNumber
    group.disabled = save.disabled = true
    result.textContent = ''
    try {
      await api('/api/admin', { action: 'effect', code, id, item: item.value, seconds: duration })
      result.textContent = duration ? '已下发' : '已清除'
    } catch (e) {
      result.textContent = (e as Error).message
    } finally {
      group.disabled = false
      save.disabled = readOnly
    }
  }
}

export async function editPlayer(panel: OpenPanel, code: string, id: number, back: () => void) {
  panel('admin', '玩家设置', `<div class="admin player-editor">
    <strong class="admin-subject" role="status">读取中…</strong>
    <form id="player-command" action="/api/admin" method="post" aria-labelledby="effect-title" novalidate hidden></form>
    <form id="player-settings" action="/api/admin" method="post" aria-labelledby="heading" novalidate></form>
    <div class="saveButtons"><button class="secondary" type="button">返回存档</button>
      <button class="primary" form="player-settings" type="submit" disabled>保存</button></div></div>`, true)
  const form = document.querySelector<HTMLFormElement>('#player-settings')!
  const root = form.parentElement!
  const error = document.getElementById('error')!
  const subject = root.querySelector('strong')!
  const [cancel, save] = root.querySelectorAll('button')
  cancel.onclick = back
  const active = () => form.closest('dialog[open]')
  try {
    const data = await api<PlayerDetails>('/api/admin', { action: 'player', code, id })
    if (!active()) return
    subject.textContent = `${data.username} · #${id} · ${code}` + (data.online ? ` · ${data.online} 人在线，仅可下发效果` : '')
    const read = controls(form, data)
    save.disabled = !!data.online
    effectCommand(form, save, code, id)
    if (document.activeElement === cancel) form.querySelector('button')?.focus({ preventScroll: true })
    form.oninput = () => {
      error.textContent = ''
      const prior = form.querySelector<HTMLInputElement>('[aria-invalid=true]')
      if (prior) {
        prior.ariaInvalid = 'false'
        prior.removeAttribute('aria-describedby')
        prior.setCustomValidity('')
      }
    }
    form.onsubmit = async event => {
      event.preventDefault()
      if (save.disabled) return
      error.textContent = ''
      try {
        const state = read()
        save.disabled = cancel.disabled = form.inert = true
        await api('/api/admin', { action: 'updatePlayer', code, id, version: data.version, ...state })
        if (active()) back()
      } catch (e) {
        if (active()) error.textContent = (e as Error).message
      } finally {
        save.disabled = cancel.disabled = form.inert = false
      }
    }
  } catch (e) {
    if (!active()) return
    subject.textContent = ''
    error.textContent = (e as Error).message
  }
}
