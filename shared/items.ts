import { newSkills, type Skills } from './skills.ts'
import { newProgress, unlocked, type Progress } from './tools.ts'
import type { Vec } from './net.ts'
import { ray } from './terrain.ts'

export type Kind = 'cut' | 'tool' | 'travel' | 'survey' | 'blessing' | 'relic'
export const hues = ['#78e5d6', '#d4a1ff', '#ffd27b']
export const grades = ['普通', '珍稀', '法宝']
export const exclusive = 15_000
export const lifetime = 120_000
export const flight = 420
export const dropRules = {
  first: 5,
  pity: 45,
  normal: { chance: 0.03, rareAt: 0.65, relicAt: 0.97 },
}
export const effects = {
  shuttleLength: 10,
  rakeRadius: 5,
  stairLength: 16,
  shaftHeight: 24,
  oilDelay: 0.75,
  bambooReach: 12,
  giantRadius: 1.2,
  windSpeed: 1.6,
  apeSpeed: 2,
  glideFall: 2.6,
  incensePower: 8,
  letterStrokes: 10,
}
export const affinity: (Kind | undefined)[] = [undefined, 'travel', 'cut', 'tool']

// Each path is drawn on the same 32-unit grid in the satchel and on the floating jade tokens.
function item(
  name: string,
  kind: Kind,
  grade: 0 | 1 | 2,
  effect: string,
  icon: string,
  seconds = 0,
  charges = 0,
) {
  return { name, kind, grade, effect, icon, duration: seconds * 1000, charges }
}
export const items = {
  shuttle: item(
    '穿山梭',
    'cut',
    0,
    '准备后左键沿视线开凿，宽 2 米、高 3 米、长 10 米',
    'M4 28 12 11 28 4 21 20Z M4 28 18 14 28 4 M12 11 21 20 M3 20 7 16 M12 29 16 25',
  ),
  rake: item(
    '平山耙',
    'cut',
    0,
    '准备后左键削平目标所在的 11 × 11 米岩层',
    'M14 16 24 3 27 5 17 18 M7 11 24 23 22 26 5 14Z M6 15 3 19 M11 18 8 22 M16 22 13 26 M21 25 18 29',
  ),
  stairs: item(
    '步云尺',
    'cut',
    1,
    '准备后左键向前开出 16 米阶梯，每 2 米升高 1 米',
    'M3 25H9V19H15V13H21V7H28V26H4 M4 17 15 6 M8 13 10 15 M12 9 14 11',
  ),
  shaft: item(
    '通天印',
    'cut',
    1,
    '准备后左键向上开凿 3 × 3 米天井，最高 24 米',
    'M5 18H27V26H5Z M5 23H27 M11 18V12H21V18 M16 12V3 M12 7 16 3 20 7 M6 14 3 8 M26 14 29 8',
  ),
  oil: item(
    '百炼桐油',
    'tool',
    0,
    '挥铲间隔缩短 25% · 25 秒',
    'M11 4H21V8H11Z M13 8V11Q5 15 7 24Q8 28 16 28T25 24Q27 15 19 11V8 M16 14Q9 23 16 24Q23 23 16 14Z',
    25,
  ),
  bamboo: item(
    '如意竹节',
    'tool',
    0,
    '挖掘距离提高至 12 米 · 30 秒',
    'M5 26 20 3 25 6 10 29Z M6 20 15 26 M12 11 21 17 M17 13Q11 4 6 5Q8 11 17 13 M15 22Q23 15 29 19Q24 24 15 22',
    30,
  ),
  giant: item(
    '夸娥神符',
    'tool',
    1,
    '普通挖掘半径增加 1.2 米 · 8 铲',
    'M8 3H24V29L16 25 8 29Z M11 8H21 M16 6V13L11 18H20L14 24 M18 12 22 16',
    0,
    8,
  ),
  sieve: item(
    '分岩筛',
    'tool',
    1,
    '普通挖掘只移除与目标相同的材质 · 12 铲',
    'M3 11 16 4 29 11 16 19Z M3 11V16L16 24 29 16V11 M9 8 22 15 M10 15 23 8 M10 25V27 M16 27V30 M22 25V27',
    0,
    12,
  ),
  wind: item(
    '追风散',
    'travel',
    0,
    '按住 Shift 奔跑时提速 60% · 45 秒',
    'M3 11H20A4 4 0 1 0 16 7 M6 16H25A3 3 0 1 0 22 13 M3 21H17A4 4 0 1 1 13 25 M8 26H4',
    45,
  ),
  ape: item(
    '灵猿膏',
    'travel',
    0,
    '按住 E 攀岩或按 W 上梯，速度翻倍 · 40 秒',
    'M6 16A10 10 0 1 1 26 16Q30 12 30 17T25 21Q16 33 7 21Q2 22 2 17T6 16 M10 20Q7 10 16 15Q25 10 22 20 M13 21Q16 24 19 21',
    40,
  ),
  feather: item(
    '白鹤羽',
    'travel',
    1,
    '空中按住空格滑翔，免受坠落惩罚 · 45 秒',
    'M4 29 22 10 M7 25Q4 8 28 3L24 15 18 17 21 19Q16 26 7 25 M12 20 11 14 M16 16 16 10',
    45,
  ),
  recall: item(
    '缩地符',
    'travel',
    1,
    '落地后使用，120 秒内再次使用可返回原处',
    'M4 12 14 3 24 12 M8 10V21H14V15H19 M22 11V15 M14 26H24A5 5 0 0 0 24 16 M17 22 13 26 17 30',
    120,
  ),
  pearl: item(
    '夜明珠',
    'survey',
    0,
    '增强照明，驱散洞内雾气 · 60 秒',
    'M16 7A9 9 0 1 0 16 25A9 9 0 1 0 16 7 M10 16Q11 11 16 10 M16 2V4 M4 4 7 7 M25 7 28 4 M3 16H1 M29 16H31 M8 28H24',
    60,
  ),
  infinite: item(
    '无限神力',
    'blessing',
    1,
    'Q 无冷却，R 无需神力 · 15 秒',
    'M16 17C12 12 11 11 8 11A6 6 0 0 0 8 23C14 23 18 11 24 11A6 6 0 0 1 24 23C21 23 20 22 16 17Z M12 7 16 3 20 7 M12 27 16 30 20 27',
    15,
  ),
  incense: item(
    '敬山香',
    'blessing',
    1,
    '获得山神之力后，使用可恢复 8 点神力',
    'M5 17H27Q26 26 16 26T5 17 M4 17H28 M9 25 7 29 M23 25 25 29 M11 17 9 8 M16 17V6 M21 17 23 8 M9 5Q6 4 9 2 M22 5Q19 4 22 2',
  ),
  jade: item(
    '踏云玉佩',
    'relic',
    2,
    '装备后，在空中再按一次空格可二段跳',
    'M16 5A10 10 0 1 0 16 25A10 10 0 1 0 16 5 M16 11A4 4 0 1 0 16 19A4 4 0 1 0 16 11 M16 2V10 M16 25V30 M14 25 12 29 M18 25 20 29',
  ),
  seal: item(
    '镇地玄印',
    'relic',
    2,
    '装备后，普通挖掘会保留脚下 3 × 3 米支撑层',
    'M4 19H28V27H4Z M4 23H28 M7 19 13 13 16 16 21 10 26 19 M14 12Q9 4 16 3Q23 4 18 12',
  ),
  letter: item(
    '愚公家书',
    'relic',
    2,
    '装备后每挖中 10 铲，下一次普通挥铲无需冷却',
    'M6 4H24Q28 4 28 8V25Q28 28 24 28H6Q2 28 2 24V8Q2 4 6 4Z M7 4V28 M12 10H23 M12 15H23 M12 20H19 M4 10H9 M4 21H9',
  ),
  magnet: item('引玉环', 'relic', 2, '自动拾取 6 米内自己挖出的道具',
    'M7 5V17A9 9 0 1 0 25 17V5H19V17A3 3 0 1 1 13 17V5Z M7 11H13 M19 11H25 M16 2V8'),
  surge: item('回潮珠', 'relic', 2, '三叠浪追击每段额外恢复 1 点神力，最多 2 点',
    'M16 3A13 13 0 1 1 15.9 3 M4 19Q12 24 17 15T27 14 M8 15Q10 6 17 9T15 16'),
  pendant: item('穿云佩', 'relic', 2, '穿山劲的纵深增加 4 米',
    'M4 25 16 4 28 25 16 19Z M3 14Q6 8 10 13 M21 10Q27 6 29 13 M16 22V30'),
  ward: item('伏地印', 'relic', 2, '施放开山技能时保留脚下支撑',
    'M4 23H28V28H4Z M7 19H25L21 14V6H11V14Z M14 9H18 M3 9V16 M29 9V16'),
  chime: item('鸣山铃', 'relic', 2, '地脉共鸣扩大同材质岩石的连锁范围',
    'M6 22Q10 17 9 12A7 7 0 0 1 23 12Q22 17 26 22Z M13 25Q16 31 19 25 M16 2V6 M4 9 2 16 M28 9 30 16'),
  cauldron: item('山河鼎', 'relic', 2, '搬山后 3 次普通挖掘扩大范围',
    'M5 10H27L25 22H7Z M8 10V4H12V10 M20 10V4H24V10 M10 22 8 29 M22 22 24 29 M10 18 14 13 18 17 21 14'),
}
export type Item = keyof typeof items
export const itemIds = Object.keys(items) as Item[]
export const isItem = (id: unknown): id is Item => typeof id === 'string' && Object.hasOwn(items, id)
export type Amounts = Partial<Record<Item, number>>
export type Bag = {
  progress: Progress
  choices: number
  skills: Skills
  owner: string
  counts: Amounts
  quick: (Item | null)[]
  equipped: (Item | null)[]
  until: Amounts
  charges: Amounts
  armed: Item | null
  anchor?: Vec
  first: boolean
  misses: number
  streak: number
}
export const newBag = (owner: string): Bag => ({
  owner,
  progress: newProgress(),
  choices: 0,
  skills: newSkills(),
  counts: {},
  quick: [null, null, null],
  equipped: [null, null],
  until: {},
  charges: {},
  armed: null,
  first: true,
  misses: 0,
  streak: 0,
})
export function active(b: Bag, id: Item, now: number) {
  return (b.until[id] ?? 0) > now
}
export const available = (b: Bag, id: Item, now: number) =>
  (b.counts[id] ?? 0) > 0 || (id === 'recall' && active(b, id, now))

// Keep key positions stable. An active return mark is still a usable action.
export const quickSlots = (b: Bag, now: number) =>
  b.quick.map((id) => (isItem(id) && available(b, id, now) ? id : null))

export type Drop = { id: string; owner: string; item: Item; count: number; p: Vec; from: Vec; landed: number }
export type Loot = { drops: Drop[] }

// Old saves and rooms still served by a previous build may contain retired items.
export function restoreBag(b: Bag, now: number) {
  b.progress ??= newProgress()
  // Old favourites could differ from the tool actually held.
  if ('slots' in b.progress) delete b.progress.slots
  if (!unlocked(b.progress, b.progress.tool)) b.progress.tool = 0
  b.choices ??= 0
  if (!b.skills?.uses) b.skills = { ...newSkills(), ...b.skills }
  for (const amounts of [b.counts, b.charges, b.until]) {
    for (const key of Object.keys(amounts)) if (!isItem(key)) Reflect.deleteProperty(amounts, key)
  }
  b.quick = quickSlots(b, now)
  b.equipped = b.equipped.map((id) => isItem(id) ? id : null)
  if (!isItem(b.armed)) b.armed = null
  return b
}

export function restoreLoot(loot: Loot) {
  if ('flags' in loot) delete loot.flags
  loot.drops = loot.drops.filter((drop) => isItem(drop.item))
  return loot
}

export function pickupTargets(terrain: Uint8Array, drops: Drop[], bag: Bag, eye: Vec, dir: Vec, now: number) {
  const found: Drop[] = []
  let best = -1
  for (const d of drops) {
    const age = now - d.landed
    if (age < 0 || age >= lifetime || (age < exclusive && d.owner !== bag.owner)) continue
    const v: Vec = [d.p[0] - eye[0], d.p[1] - eye[1], d.p[2] - eye[2]]
    const r = Math.hypot(...v)
    if (r > 3) continue
    const dot = (v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2]) / (r || 1)
    if (dot < 0.958 || dot < best) continue
    if (ray(terrain, eye, v, Math.max(0, r - 0.08))) continue
    found.length = 0
    best = dot
    found.push(d)
  }
  return found
}
