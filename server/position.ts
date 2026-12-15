import { inRock, radius } from '../shared/footing.ts'
import type { Vec } from '../shared/net.ts'
import { positionMin, positionMax, stationBlocked } from '../shared/world.ts'

// Use the walker's playable area for persistent spawns. Network interpolation
// and temporary travel effects tolerate a wider range of coordinates.
export function validPosition(p: unknown): p is Vec {
  return Array.isArray(p) && p.length === 3 &&
    p.every((n, i) => Number.isFinite(n) && n >= positionMin[i] && n <= positionMax[i])
}

export function obstructed(terrain: Uint8Array, p: Vec) {
  return stationBlocked(...p, radius) || inRock(terrain, ...p)
}
