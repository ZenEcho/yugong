import { active, effects, type Bag, type Item } from './items.ts'

// Stable IDs: every row is a generation, every column a different cutting motion.
export const families = ['铲', '镐', '耙', '锄', '钻', '锤']
export const TOOLS = [
  '破旧木铲', '铁尖镐', '铁齿耙', '登山锄', '冲天钻', '碎岩锤',
  '精钢阔铲', '双牙镐', '双层耙', '降坡锄', '地心钻', '震山锤',
  '玄铁重铲', '裂岩镐', '推山耙', '云梯锄', '通天钻', '地脉锤',
  '夸娥开山铲', '贯岳神镐', '山河平地耙', '天路神锄', '昆仑神钻', '撼岳神锤',
]
export const toolEffects = [
  '球形开挖', '直线凿进', '削平一层', '开凿上坡', '向上开井', '范围震碎',
  '宽扇面', '双槽并进', '双层剥离', '开凿下坡', '向下钻井', '同材蔓延',
  '留住脚下地面', '十字贯穿', '向前推平', '连续长阶', '上下贯通', '沿岩层交界震裂',
  '双侧回切', '末端开室', '清理大圆台', '阶顶带平台', '竖井接横廊', '连清附近散石',
]
export const relicRewards: Item[] = ['magnet', 'pendant', 'ward', 'surge', 'cauldron', 'chime']
export const REWARD_INTERVAL = 240
export const RELIC_GOAL = 300

export const costs = {
  forge: [0, 25, 280, 1100, 2900, 6200, 11200, 18200, 26100, 34300],
  speed: [0, 12, 85, 220, 570, 1350, 2300, 4200, 7000, 9800, 14200, 19100, 23500, 28300, 35400],
  stamina: [0, 60, 180, 470, 1040, 1700, 3100, 5100, 8100, 12000, 15700, 20900, 24800, 31500, 36000],
}
export const upgrades = ['forge', 'speed', 'stamina'] as const
export type Upgrade = (typeof upgrades)[number]
export type Progress = Record<Upgrade, number> & {
  tool: number
  mastery: number[]
  xp: number
  dug: number
  roundDug: number
  nextDig: number
}
export const newProgress = (): Progress => ({
  forge: 0, speed: 0, stamina: 0, tool: 0,
  mastery: families.map(() => 0), xp: 0, dug: 0, roundDug: 0, nextDig: 0,
})
export const nextCost = (p: Progress, kind: Upgrade) => costs[kind][p[kind] + 1]
export function canUpgrade(p: Progress, kind: Upgrade) {
  const cost = nextCost(p, kind)
  return !!cost && p.xp >= cost
}
export const staminaLimit = (level: number) => 100 + 15 * level
export const staminaRecovery = (level: number) => 22 + level * 1.5
const delays = [800, 720, 660, 610, 560, 510, 470, 430, 400, 370, 350, 340, 320, 300, 280]
export const cooldown = (p: Progress) => delays[p.speed]
const forgeRadii = [1.01, 1.36, 1.67, 1.95, 2.34, 2.8, 3.25, 3.75, 4.12, 4.45]
// Each successive model gains half a metre, including early unlocks through practice.
export const radius = (p: Progress, fine: boolean) =>
  fine ? 0.65 : forgeRadii[p.forge] + Math.floor(p.tool / families.length) * 0.5

const thresholds = [
  0, 20, 75, 180, 375, 600,
  ...[1000, 5250, 10750].flatMap((start, row) =>
    families.map((_, i) => start + i * [700, 850, 1100][row])),
]
export const toolCost = (id: number) => thresholds[id]
// Mastery can outlive an XP reset. Unlocking the second tool also covers the first.
export const masteryCost = (id: number) => [450, 450, 1600, 3900][Math.floor(id / families.length)]
export function unlocked(p: Progress, id: number) {
  return Number.isInteger(id) && id >= 0 && id < TOOLS.length &&
    (p.xp >= toolCost(id) || p.mastery[id % 6] >= masteryCost(id))
}
export function earn(p: Progress, count: number, normal: boolean) {
  p.dug += count
  p.roundDug += count
  p.xp++
  const family = p.tool % 6
  if (normal) p.mastery[family]++
  if (normal && p.mastery[family] === RELIC_GOAL) return relicRewards[family]
}

// Only existing bags inherit old room perks. Keep actual contribution counters untouched.
export function inheritProgress(p: Progress, old: { tool?: number; speed?: number; stamina?: number }) {
  p.forge = [0, 1, 3, 5, 7, 9][old.tool ?? 0] ?? 0
  p.speed = [0, 2, 4, 6, 8, 9, 10, 11][old.speed ?? 0] ?? 0
  p.stamina = Math.ceil((old.stamina ?? 0) * 20 / 15)
}
export const REACH = 6
export function reach(b: Bag | undefined, now: number) {
  return b && active(b, 'bamboo', now) ? effects.bambooReach : REACH
}
export function swingDelay(b: Bag, fine: boolean, now: number) {
  if (!fine && !b.armed && b.equipped.includes('letter') && b.streak >= effects.letterStrokes) return 0
  return Math.max(150, Math.round(cooldown(b.progress) * (active(b, 'oil', now) ? effects.oilDelay : 1)))
}
