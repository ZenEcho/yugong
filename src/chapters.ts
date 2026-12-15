import type { State, Vec } from '../shared/net.ts'
import { sitePoint, sites } from '../shared/ruins.ts'
import { gates } from '../shared/world.ts'

// Each site owns a pair of films. Only this mountain's discoveries count.
export function completed(s: State, i: number) {
  const done = s.projects?.done, j = 3 * i
  return s.ruins.solved[i] || !!(done && done[j] && done[j + 1] && done[j + 2])
}

function within(p: Vec, q: Vec, r: number) {
  return (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 <= r * r
}

function visiting(p: Vec, i: number, ahead = 0) {
  return within(p, gates[i], 6 + ahead) || within(p, sites[i].p, 11 + ahead)
}

export class Chapters {
  private key: string
  private seen = 0
  private pending = new Set<number>()

  constructor(user: number, room: string, round: number) {
    this.key = `yugong:chapters:${user}:${room}:${round}`
    try { this.seen = Number(localStorage.getItem(this.key)) & 255 } catch {}
  }

  remember(film: number, persist = true) {
    this.seen |= 1 << film
    this.pending.delete(film)
    if (!persist) return
    try {
      const previous = Number(localStorage.getItem(this.key))
      localStorage.setItem(this.key, String(previous | (1 << film)))
    } catch {}
  }

  unseen(film: number) {
    return !(this.seen & (1 << film))
  }

  // A distant teammate's discovery unlocks replay without interrupting play.
  // Salvaged treasures share a camp. Only the one just claimed can trigger here.
  change(prev: State, s: State, p: Vec, mine: boolean) {
    for (let i = 0; i < sites.length; i++) {
      if (!this.unseen(i * 2 + 1) || !completed(s, i) || completed(prev, i)) continue
      if (mine || visiting(p, i) || (s.ruins.displaced[i] && within(p, sitePoint(s.ruins, i), 5)))
        this.pending.add(i * 2 + 1)
    }
  }

  next(s: State, p: Vec, ahead = 0) {
    for (const film of this.pending) return film
    for (let i = 0; i < sites.length; i++) {
      const film = 2 * i + Number(completed(s, i))
      if (this.unseen(film) && visiting(p, i, ahead)) return film
    }
    return -1
  }
}
