import type { Item } from './items.ts'
import type { SkillId } from './skills.ts'
import type { Upgrade } from './tools.ts'

export const presetHours = [0, 2, 6, 8, 10] as const
export type PresetHours = (typeof presetHours)[number]

export type GMCommand =
  | { action: 'grant'; item: Item | 'all'; count: number }
  | { action: 'recharge'; silent?: boolean }
  | { action: 'pity' | 'prepare' | 'undo' }
  | { action: 'choices'; count: number }
  | { action: 'preset'; hours: PresetHours }
  | { action: 'mastery'; family: number; count: number }
  | { action: 'skill'; skill: SkillId; form: number }
  | { action: 'level'; kind: Upgrade; level: number }
  | { action: 'levels'; max: boolean }
  | { action: 'practice'; xp: number; tool: number; trained?: boolean }
  | { action: 'treasure'; site: number | 'all'; unlocked: boolean }

export type GMInput = { t: 'gm' } & GMCommand
