import { get, pathBed, pathGrade } from './terrain.ts'

export const radius = 0.26
export const height = 1.77
const r = radius
export const corners = [
  [-r, -r],
  [-r, r],
  [r, -r],
  [r, r],
]

// Feet follow the centre of a slope. The four corners still check the
// actual columns for walls, overhangs, missing support and buried trails.
export function inRock(a: Uint8Array, x: number, y: number, z: number) {
  const low = Math.floor(y + 0.002)
  const high = Math.floor(y + height)
  for (const [dx, dz] of corners) {
    const u = x + dx,
      v = z + dz
    const bed = pathBed(a, u, v)
    let from = low
    if (bed && high >= bed - 1 && low <= bed + 1) {
      if (y + 0.002 < pathGrade(x, z)) return true
      from = Math.max(low, bed)
    }
    for (let h = from; h <= high; h++) if (get(a, u, h, v)) return true
  }
  return false
}

export function slopeAt(a: Uint8Array, x: number, y: number, z: number) {
  for (const [dx, dz] of corners) {
    const bed = pathBed(a, x + dx, z + dz)
    if (bed && Math.abs(bed - y) < 2) return pathGrade(x, z)
  }
  return -Infinity
}

export function rockFloor(a: Uint8Array, x: number, y: number, z: number) {
  const level = Math.floor(y + 0.006)
  let floor = 0
  for (const [dx, dz] of corners) {
    const u = x + dx,
      v = z + dz
    const bed = pathBed(a, u, v)
    if (bed && Math.abs(y - bed) < 2) {
      const h = pathGrade(x, z)
      if (h <= y + 0.002) floor = Math.max(floor, h)
    } else if (get(a, u, level - 1, v)) floor = Math.max(floor, level)
  }
  return floor
}
