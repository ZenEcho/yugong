import { presetHours } from '../../shared/gm.ts'
import { itemIds, items, hues } from '../../shared/items.ts'
import { projectNames } from '../../shared/projects.ts'
import { sites } from '../../shared/ruins.ts'
import { formNames, skillIds, skillNames } from '../../shared/skills.ts'
import { costs, families, masteryCost, relicRewards, RELIC_GOAL, TOOLS, upgrades } from '../../shared/tools.ts'
import { bounds } from './travel.ts'

const labels = { forge: '锻造', speed: '铲速', stamina: '体力' }
export const pages = ['成长', '招式', '道具', '山图']
export const axes = ['X', 'Y', 'Z']
const option = (label: string, index: number) => `<option value="${index}">${label}</option>`
const check = (id: string, name: string, title = '') =>
  `<span title="${title}"><input type="checkbox" id="gm-${id}"><label for="gm-${id}">${name}</label></span>`
const field = (id: string, name: string, control: string) =>
  `<div class="gm-field"><label for="gm-${id}">${name}</label>${control}</div>`
const select = (id: string, name: string, options: string) =>
  field(id, name, `<select id="gm-${id}" name="${id}">${options}</select>`)
const number = (id: string, name: string, value: number, min: number, max: number, step = '1') =>
  field(id, name, `<input type="number" id="gm-${id}" name="${id}" min="${min}" max="${max}" step="${step}" value="${value}" required>`)

function growth() {
  return `<h3>个人预设<button type="button" id="gm-undo" title="仅撤销上一次个人成长调整，挖掘后失效">↶ 撤销成长调整</button></h3>
    <div class="gm-row gm-presets">${presetHours.map((hour) =>
      `<button class="secondary" type="button" title="${(hour * 3600).toLocaleString('zh-CN')} 熟练度 · 个人属性、手持工具与招式"
        data-hour="${hour}">${hour ? hour + ' 小时' : '开局'}</button>`).join('')}</div>
    <div class="gm-row gm-levels">${upgrades.map((kind) => select(kind + '-level', labels[kind],
      costs[kind].map((_, i) => option(kind === 'forge' ? i + ' 锻' : i + 1 + ' 阶', i)).join(''))).join('')}
      <button type="button" class="secondary" id="gm-max"></button>
    </div>
    <form class="gm-row" id="gm-practice" aria-label="个人工具与熟练度">
      ${select('tool', '工具', TOOLS.map(option).join(''))}
      ${number('xp', '熟练度', 0, 0, 1000000)}
      ${check('trained', '练满招式', '不勾选则保留当前招式的练习次数')}
      <button type="submit" class="primary">应用</button>
    </form>
    <h3>工法 <span id="gm-reward"></span></h3>
    <div class="gm-row gm-families">${families.map((name,i) =>
      `<button type="button" class="secondary" data-family="${i}" title="${items[relicRewards[i]].name}">${name}<small></small></button>`).join('')}</div>
    <form class="gm-row" id="gm-mastery" aria-label="工法练习次数">
      ${number('times', '次数', 0, 0, 1000000)}
      ${[RELIC_GOAL, masteryCost(6), masteryCost(12), masteryCost(18)].map((count, i) =>
        `<button type="button" class="secondary" data-times="${count}" title="${i ? '解锁同系第' + (i + 1) + '件工具' : '领取法宝'}">${count}</button>`).join('')}
      <button type="submit" class="primary">设定</button>
    </form>`
}

function skills() {
  return `<h3>个人招式<span id="gm-combo"></span></h3>
    <div class="gm-forms">${skillIds.map((skill) =>
      `<div class="gm-skill" role="group" aria-label="${skillNames[skill]}">
        <span>${({ pierce: 'Q', tide: '连挖', echo: '鸣石', wide: '长按 Q', palm: 'R' })[skill]}<small id="gm-uses-${skill}"></small></span>
        ${formNames[skill].map((name,form) =>
          `<button type="button" class="secondary" data-skill="${skill}" data-form="${form}">${name}</button>`).join('')}
      </div>`).join('')}</div>
    <div class="gm-row gm-combat">
      <button type="button" class="secondary" id="gm-refill">回满体力</button>
      <button type="button" class="secondary" id="gm-recharge">刷新技能</button>
      <button type="button" class="primary" id="gm-prepare" title="连击 2 / 3，强化 Q，神力回满">准备连招</button>
    </div>
    <h3>全队遗迹</h3>
    <div class="gm-row gm-treasures">
      ${sites.map((site, i) => `<button type="button" class="secondary" data-site="${i}" title="${site.name} · ${site.description}">${site.reward}</button>`).join('')}
      <button type="button" class="secondary" id="gm-all"></button>
    </div>`
}

function supplies() {
  return `<h3>个人行囊<span id="gm-loot"></span></h3>
    <div class="gm-row gm-kit">${itemIds.map((id) => {
      const item = items[id]
      return `<button type="button" class="secondary" data-item="${id}" title="${item.effect}" style="--gm-tint:${hues[item.grade]}">
        <svg aria-hidden="true" viewBox="0 0 32 32"><path d="${item.icon}"/></svg>${item.name}<small></small>
      </button>`
    }).join('')}</div>
    <form id="gm-grant" class="gm-row" aria-label="发放道具">
      ${select('item', '道具', '<option value="all">全部道具</option><option value="choices">珍稀任选</option>' +
        itemIds.map((id) => `<option value="${id}">${items[id].name}</option>`).join(''))}
      ${number('count', '数量', 5, 1, 99)}
      <button type="submit" class="primary">发放</button>
      <button type="button" class="secondary" id="gm-pity">下次必掉</button>
    </form>`
}

function travel() {
  return `<h3>地标传送<span id="gm-world"></span></h3>
    <div class="gm-row gm-places">${Array.from({length: sites.length + 3}, (_, i) =>
      `<button type="button" class="secondary" data-place="${i}"></button>`).join('')}</div>
    <form id="gm-coords" class="gm-row" aria-label="坐标传送">
      ${axes.map((axis, i) => number(axis, axis, 0, bounds[i][0], bounds[i][1], 'any')).join('')}
      <button type="submit" class="primary">传送</button>
    </form>
    <h3>工程定位<span id="gm-projects"></span></h3>
    <div class="gm-row gm-targets">${projectNames.map((names, i) =>
      `<button type="button" class="secondary" data-target="${i}">${names[0]}<small></small></button>`).join('')}</div>
    <div class="gm-row gm-jump">
      <button type="button" class="secondary" id="gm-return">返回上个位置</button>
      <button type="button" class="secondary" id="gm-nearest">前往最近余石</button>
    </div>`
}

export function gmView(active: number) {
  return `<div id="gm-panel">
    <div class="gm-tabs" role="tablist" aria-label="GM 工具">
      ${pages.map((name, i) => `<button type="button" role="tab" id="gm-tab-${i}" aria-selected="${i === active}" tabindex="${i === active ? 0 : -1}">${name}</button>`).join('')}
    </div>
    <div class="gm-switches">
      ${check('flight', '飞行', '空格上升，C 下降，Shift 加速')}
      ${check('stamina', '无限体力')}
      ${check('repeat', '连续施法', '自动刷新 Q 冷却并回满神力')}
      ${check('wire', '山体线框')}
      ${check('stats', '坐标监视')}
    </div>
    <div class="gm-pages">${[growth, skills, supplies, travel].map((page, i) =>
      `<section role="tabpanel" aria-labelledby="gm-tab-${i}" ${i === active ? '' : 'hidden'}>${page()}</section>`).join('')}</div>
    <div class="gm-summary" id="gm-personal"></div>
    <div class="gm-row gm-footer">
      <button type="button" class="secondary" data-do="bag">行囊　<kbd>B</kbd></button>
      <button type="button" class="primary" data-do="play">继续移山</button>
    </div>
  </div>`
}
