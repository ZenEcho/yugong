import {
  active,
  available,
  grades,
  hues,
  itemIds,
  items,
  quickSlots,
  type Bag,
  type Item,
} from '../shared/items.ts'
import { cutDimensions } from '../shared/excavate.ts'
import { relicRewards, RELIC_GOAL, families } from '../shared/tools.ts'
import { touchMode } from './touch.ts'

const relics = itemIds.filter((id) => items[id].kind === 'relic')
const consumables = itemIds.filter((id) => items[id].kind !== 'relic')
const rare = consumables.filter(id => items[id].grade === 1)

function glyph(id: Item) {
  return '<svg aria-hidden="true" viewBox="0 0 32 32"><path d="' + items[id].icon + '"/></svg>'
}
function effect(b: Bag, id: Item) {
  const text = description(b, id)
  return touchMode() ? text.replace('准备后左键', '准备后点挖掘，').replace('按住 Shift ', '')
    .replace('按住 E 攀岩或按 W 上梯', '攀爬或上梯').replace('按住空格', '按住跳跃') : text
}
function description(b: Bag, id: Item) {
  if (items[id].kind !== 'cut' || b.progress.forge < 3) return items[id].effect
  const { shuttle, stairs, shaft, rake } = cutDimensions(b.progress.forge)
  switch (id) {
    case 'shuttle':
      return `准备后左键沿视线开凿，宽 ${shuttle.width} 米、高 ${shuttle.height} 米、长 ${shuttle.length} 米`
    case 'stairs':
      return `准备后左键向前开出 ${stairs.length} 米阶梯，每 2 米升高 1 米`
    case 'shaft':
      return `准备后左键向上开凿 ${shaft.width} × ${shaft.width} 米天井，最高 ${shaft.height} 米`
    case 'rake':
      return `准备后左键削平目标所在的 ${rake.width} × ${rake.width} 米岩层`
    default:
      return items[id].effect
  }
}
function attr(b: Bag, id: Item) {
  const def = items[id]
  const family = relicRewards.indexOf(id)
  const goal = family < 0 || b.counts[id] ? '' : ` · ${families[family]}法 ${b.progress.mastery[family]} / ${RELIC_GOAL}`
  return (
    'style="--tint:' +
    hues[def.grade] +
    '" title="' +
    def.name +
    ' · ' +
    grades[def.grade] +
    '　' +
    effect(b, id) + goal +
    '"'
  )
}
function count(b: Bag, id: Item, now: number) {
  return id === 'recall' && active(b, id, now) ? '返' : (b.counts[id] ?? 0)
}

export function quickBar(b: Bag, now: number) {
  const effects: string[] = []
  for (const id of itemIds) {
    const passive = b.equipped.includes(id)
    if (!passive && !active(b, id, now) && !b.charges[id] && id !== b.armed) continue
    const value = active(b, id, now)
      ? Math.ceil((b.until[id]! - now) / 1000)
      : id === b.armed
        ? touchMode() ? '挖' : '左'
        : id === 'letter'
          ? b.streak + '/10'
          : (b.charges[id] ?? '')
    effects.push('<span ' + attr(b, id) + '>' + glyph(id) + '<b>' + value + '</b></span>')
  }
  return (
    '<div class="effects">' +
    effects.join('') +
    '</div><div class="belt">' +
    quickSlots(b, now)
      .map(
        (id, i) =>
          `<button type="button" tabindex="-1" data-do="useQuick" data-slot="${i + 1}" aria-label="快捷 ${i + 1}${id ? ' ' + items[id].name : ''}" class="belt-slot ` +
          (id && b.armed === id ? 'primed' : '') +
          '" ' +
          (id ? attr(b, id) : '') +
          '><i>' +
          (i + 1) +
          '</i>' +
          (id ? glyph(id) + '<b>' + count(b, id, now) + '</b>' : '') +
          '</button>',
      )
      .join('') +
    '<kbd>B</kbd></div>'
  )
}

export function owned(b: Bag, now: number) {
  return consumables.filter((id) => available(b, id, now))
}

export function satchel(b: Bag, now: number, selected?: Item) {
  const stacks = owned(b, now)
  const id =
    selected && available(b, selected, now) ? selected : (stacks[0] ?? relics.find((r) => b.counts[r]))
  const passive = id && items[id].kind === 'relic'
  const equipped = id && b.equipped.includes(id)
  const action =
    id &&
    (passive
      ? equipped
        ? '卸下'
        : '装备'
      : id === b.armed
        ? '取消准备'
        : items[id].kind === 'cut'
          ? '准备'
          : id === 'recall' && active(b, id, now)
            ? '返回标记'
            : '使用')
  const tile = (key: Item) => {
    const locked = !available(b, key, now)
    const relic = items[key].kind === 'relic'
    const badge = relic ? (b.equipped.includes(key) ? '◆' : '') : count(b, key, now)
    return `<button class="bag-tile ${key === id ? 'chosen' : ''} ${locked ? 'unfound' : ''}" data-do="selectItem" data-item="${key}" aria-pressed="${key === id}" ${locked ? 'disabled' : ''} ${attr(b, key)}>
      ${glyph(key)}<span>${items[key].name}</span><b>${badge}</b></button>`
  }
  const slot = (key: Item | null, i: number, equip: boolean) => {
    const assign = id && !!passive === equip
    const label = equip ? '法宝' : '快捷'
    const tip =
      key && (!assign || id === key)
        ? (equip ? '卸下' : '移除') + items[key].name
        : assign
          ? (equip ? '装备' : '放入') + items[id].name
          : label + ' ' + (i + 1)
    const name = assign || key ? `${label} ${i + 1} ${tip}` : tip
    return `<button class="binding ${id && key === id ? 'bound' : ''}" data-do="${equip ? 'equipSlot' : 'quickSlot'}" data-slot="${i}" aria-label="${name}" title="${tip}" style="--tint:${key ? hues[items[key].grade] : 'var(--gold)'}">
      <i>${equip ? '◇' : i + 1}</i>${key ? glyph(key) + items[key].name : '<span>＋</span>'}</button>`
  }
  return {
    id,
    html: `<div class="inventory">
      <div class="rack"><span>法宝</span>${b.equipped.map((key, i) => slot(key, i, true)).join('')}</div>
      <div class="collection">${relics.map(tile).join('')}</div>
      ${b.choices > 0 ? `<div class="rare-choices"><span>珍稀任选 × ${b.choices}</span>
        ${rare.map(item => `<button data-do="chooseItem" data-item="${item}" ${attr(b, item)}>
          ${glyph(item)}${items[item].name}</button>`).join('')}</div>` : ''}
      <div class="bag-line">随身道具 <small>${stacks.length} / ${consumables.length}</small></div>
      <div class="bag-grid">${stacks.map(tile).join('')}${'<div class="bag-tile empty"></div>'.repeat(Math.max(10, Math.ceil(stacks.length / 5) * 5) - stacks.length)}</div>
      <div class="item-choice">${
        id
          ? `<div class="item-detail" ${attr(b, id)}>
          ${glyph(id)}<strong>${items[id].name}</strong>
          <span id="item-effect">${id === 'recall' && active(b, id, now) ? '再次使用，立即回到标记的位置' : effect(b, id)}</span>
        </div>
        <button class="primary" data-do="useItem" data-item="${id}" aria-describedby="item-effect">${action}</button>`
          : ''
      }</div>
      <div class="rack hot"><span>快捷</span>${quickSlots(b, now)
        .map((key, i) => slot(key, i, false))
        .join('')}</div>
    </div>`,
  }
}
