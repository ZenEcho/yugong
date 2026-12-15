import type { Bag } from './items.ts'
import type { Vec } from './net.ts'

export const statLimit = 1_000_000
export const dugLimit = 1_000_000_000_000
export const chargeLimits = { giant: 8, sieve: 12, cauldron: 3 }

export type PlayerBag = Pick<Bag,
  'choices' | 'counts' | 'quick' | 'equipped' | 'charges' | 'armed' | 'streak' | 'first' | 'misses'
> & {
  progress: Omit<Bag['progress'], 'nextDig'>
  skills: Omit<Bag['skills'], 'qReadyAt'>
}

export type PlayerDetails = {
  username: string
  version: string
  online: number
  bag: PlayerBag
  position: Vec | null
  anchor: Vec | null
}
