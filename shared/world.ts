import type { Vec } from './net.ts'

// World coordinates are metres, with +Z facing the camp. Keep all playable
// landmarks in one layout shared by generation, physics, scenery and the server.
export const W = 320,
  D = 320,
  H = 384,
  CHUNK = 32
export const camp: Vec = [W / 2, 0, D + 12]
export const positionMin: Vec = [-55, 0, -55]
export const positionMax: Vec = [W + 55, H + 100, D + 55]
// Include all five spawns, the map and the recovered treasures, up to the mountain boundary.
export function atCamp([x, y, z]: Vec) {
  return z >= D && Math.abs(y - camp[1]) <= 2.5 && Math.hypot(x - camp[0], z - camp[2]) <= 14
}
export type StationId = 'rack' | 'forge'
export const stations: { id: StationId; name: string; p: Vec; yaw: number }[] = [
  { id: 'rack', name: '工具架', p: [camp[0] - 3.85, 0, camp[2] - 10.4], yaw: 0.35 },
  { id: 'forge', name: '锻造台', p: [camp[0] + 3.85, 0, camp[2] - 10.4], yaw: -0.35 },
]
export function isStation(id: string): id is StationId {
  return stations.some(s => s.id === id)
}
export function stationFront(id: StationId): Vec {
  const { p: [x, y, z], yaw } = stations.find(s => s.id === id)!
  return [x + Math.sin(yaw) * 2, y, z + Math.cos(yaw) * 2]
}
// The same local axes place the counter and its interaction area in front of it.
function stationOffset(x: number, z: number, { p, yaw }: typeof stations[number]) {
  const dx = x - p[0], dz = z - p[2], c = Math.cos(yaw), s = Math.sin(yaw)
  return { side: Math.abs(dx * c - dz * s), front: dx * s + dz * c }
}
export function stationInReach(p: Vec): StationId | undefined {
  if (!atCamp(p)) return
  for (const station of stations) {
    const { side, front } = stationOffset(p[0], p[2], station)
    if (side <= 2.1 && front >= 0.65 && front <= 3.7 && Math.abs(p[1] - station.p[1]) <= 1.8)
      return station.id
  }
}
export function stationBlocked(x: number, y: number, z: number, radius: number) {
  if (z < D - 1 || z > D + 5 || y >= 3.8 || y < -2) return false
  return stations.some(station => {
    const { side, front } = stationOffset(x, z, station)
    return side < 1.67 + radius && Math.abs(front) < 0.725 + radius
  })
}
export const salvage = (i: number): Vec => [camp[0] - 12 + 2 * i, 0, camp[2] - 6]
export const gateSteps = { x: camp[0], start: D - 2, count: 8, depth: 0.75, rise: 0.25, width: 5.2 }
export const topStep = gateSteps.start - gateSteps.count * gateSteps.depth
export const mill: Vec = [gateSteps.x, 2, topStep - 42]
export const bell: Vec = [196, 52, 238]
export const shaft: Vec = [124, 168, 160]
export const altar: Vec = [162, 336, 165]
export const peak: Vec = [160, H, 127]
export const waterfall = { x: 128, head: 132, back: 206, pool: 314 }
export const gates: Vec[] = [
  [gateSteps.x, 0, topStep + 2],
  [bell[0], bell[1], bell[2] + 34],
  [shaft[0] - 58, shaft[1], shaft[2]],
  [altar[0], altar[1], altar[2] + 6],
]

// Duplicate horizontal coordinates denote ladders. The short side galleries
// branch from level landings. Only the bell gallery has a broken bridge.
export const trail: Vec[][] = [
  [
    [182, 0, 313],
    [182, 13, 313],
    [196, 13, 309],
    [196, 27, 309],
    [205, 27, 297],
    [205, 40, 297],
    [202, 40, 286],
    [196, 40, 282],
    [196, 52, 282],
    [194, 52, 291],
    [180, 52, 295],
    [180, 68, 295],
    [157, 68, 293],
    [157, 84, 293],
    [139, 84, 286],
    [116, 84, 279],
    [116, 100, 279],
    [94, 100, 265],
    [94, 117, 265],
    [71, 117, 244],
    [71, 134, 244],
    [53, 134, 221],
    [53, 151, 221],
    [44, 151, 197],
    [44, 151, 174],
    [44, 168, 174],
    [62, 168, 160],
    [53, 168, 144],
    [53, 185, 144],
    [64, 185, 117],
    [64, 202, 117],
    [81, 202, 97],
    [81, 219, 97],
    [105, 219, 86],
    [105, 236, 86],
    [130, 236, 79],
    [130, 253, 79],
    [156, 253, 77],
    [156, 270, 77],
    [182, 270, 87],
    [182, 287, 87],
    [200, 287, 108],
    [200, 303, 108],
    [206, 303, 135],
    [206, 319, 135],
    [203, 319, 158],
    [186, 319, 181],
    [186, 336, 181],
    [172, 336, 181],
    [162, 336, 175],
    [162, 336, 170],
  ],
  [
    [196, 52, 282],
    [196, 52, 268],
  ],
  [
    [62, 168, 160],
    [71, 168, 160],
  ],
]

// Surveyed centre lines. Every tread is cut into the voxel field, including
// the hairpins and the final ridge beyond the altar.
export const ascent: Vec[] = [
  camp,
  [152, 0, 320],
  [148, 0, 312],
  [139, 4, 305],
  [118, 11, 303],
  [99, 18, 294],
  [84, 24, 281],
  [96, 30, 272],
  [76, 37, 265],
  [61, 44, 246],
  [48, 52, 231],
  [41, 58, 213],
  [54, 64, 202],
  [40, 71, 188],
  [36, 78, 165],
  [42, 85, 145],
  [56, 91, 134],
  [49, 97, 117],
  [61, 104, 97],
  [80, 112, 79],
  [102, 120, 64],
  [121, 127, 60],
  [136, 133, 48],
  [158, 140, 53],
  [177, 147, 65],
  [195, 154, 61],
  [217, 162, 73],
  [230, 168, 89],
  [247, 175, 100],
  [251, 181, 119],
  [243, 187, 137],
  [251, 193, 151],
  [242, 201, 172],
  [229, 208, 189],
  [227, 214, 207],
  [210, 221, 218],
  [193, 228, 214],
  [178, 234, 223],
  [159, 241, 225],
  [142, 247, 218],
  [125, 254, 212],
  [110, 260, 202],
  [104, 266, 185],
  [115, 272, 174],
  [104, 278, 161],
  [106, 284, 145],
  [119, 290, 135],
  [120, 296, 119],
  [133, 302, 107],
  [150, 308, 101],
  [169, 314, 102],
  [183, 319, 111],
  [191, 324, 128],
  [189, 328, 148],
  [181, 332, 158],
  [171, 336, 165],
  [166, 336, 165],
  [166, 336, 161],
  [162, 336, 161],
  [162, 336, 157],
  [149, 341, 156],
  [136, 346, 149],
  [150, 352, 142],
  [168, 359, 146],
  [180, 364, 136],
  [175, 369, 123],
  [162, 374, 115],
  [149, 379, 120],
  peak,
]
export const detours: Vec[][] = [
  [
    [99, 18, 294],
    [80, 23, 291],
    [64, 29, 279],
    [53, 35, 263],
    [61, 44, 246],
  ],
  [
    [102, 120, 64],
    [109, 124, 81],
    [126, 129, 88],
    [143, 134, 74],
    [158, 140, 53],
  ],
  [
    [242, 201, 172],
    [218, 207, 171],
    [210, 212, 189],
    [216, 216, 204],
    [210, 221, 218],
  ],
]
export const endings = ['wall', 'precipice', 'wall', 'washout', 'precipice', 'pinnacle'] as const
export const deadEnds: Vec[][] = [
  [
    [96, 30, 272],
    [109, 35, 275],
    [120, 38, 265],
  ],
  [
    [41, 58, 213],
    [30, 62, 201],
    [20, 65, 207],
  ],
  [
    [80, 112, 79],
    [89, 116, 91],
    [87, 121, 106],
  ],
  [
    [251, 181, 119],
    [262, 186, 134],
    [273, 188, 131],
  ],
  [
    [178, 234, 223],
    [173, 238, 238],
    [158, 243, 245],
  ],
  [
    [106, 284, 145],
    [92, 289, 139],
    [84, 292, 126],
  ],
]
export const paths = [ascent, ...detours, ...deadEnds]
