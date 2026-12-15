import {
  W,
  D,
  H,
  altar,
  peak,
  mill,
  bell,
  shaft,
  gates,
  topStep,
  paths,
  deadEnds,
  endings,
  trail,
} from './world.ts'
export { W, D, H } from './world.ts'
export const LAYER = W * D
export type Vec = [number, number, number]
export const idx = (x: number, y: number, z: number) => x + W * z + LAYER * y
export const xyz = (i: number): Vec => [i % W, Math.floor(i / LAYER), Math.floor(i / W) % D]

export function get(a: Uint8Array, x: number, y: number, z: number) {
  if (y < 0) return 255
  if (x < 0 || z < 0 || x >= W || z >= D || y >= H) return 0
  return a[idx(Math.floor(x), Math.floor(y), Math.floor(z))]
}

export function getSurface(a: Uint8Array, x: number, z: number) {
  if (x < 0 || x >= W || z < 0 || z >= D) return 0
  const col = Math.floor(x) + W * Math.floor(z)
  for (let y = H - 1; y >= 0; y--) if (a[col + y * LAYER]) return y + 1
  return 0
}

// A fixed seed gives the paths, strata and cliff vegetation a common reference.
function hash(x: number, z: number) {
  let h = Math.imul(x, 0x5bd1e995) ^ Math.imul(z, 0x27d4eb2d)
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return (h ^ (h >>> 16)) / 2147483648
}

export function noise(x: number, z: number) {
  const i = Math.floor(x),
    j = Math.floor(z)
  const u = x - i,
    v = z - j
  const tx = u * u * (3 - 2 * u),
    tz = v * v * (3 - 2 * v)
  return (
    ((1 - tx) * hash(i, j) + tx * hash(i + 1, j)) * (1 - tz) +
    ((1 - tx) * hash(i, j + 1) + tx * hash(i + 1, j + 1)) * tz
  )
}
const clamp01 = (x: number) => Math.max(0, Math.min(1, x))

// Keep the surveyed elevation separate from the integer rock that supports it.
function corridor(
  route: Vec[],
  margin: number,
  visit: (i: number, d: number, y: number, top: number) => void,
) {
  for (let k = 1; k < route.length; k++) {
    const [x, y, z] = route[k - 1],
      [u, v, w] = route[k]
    const dx = u - x,
      dz = w - z,
      squared = dx * dx + dz * dz
    for (
      let b = Math.max(0, Math.floor(Math.min(z, w) - margin));
      b < Math.min(D, Math.max(z, w) + margin);
      b++
    )
      for (
        let a = Math.max(0, Math.floor(Math.min(x, u) - margin));
        a < Math.min(W, Math.max(x, u) + margin);
        a++
      ) {
        const rx = a + 0.5 - x,
          rz = b + 0.5 - z
        const t = squared ? clamp01((rx * dx + rz * dz) / squared) : 0
        const d = Math.hypot(rx - t * dx, rz - t * dz)
        if (d <= margin) visit(a + b * W, d, y + (v - y) * t, v)
      }
  }
}

const verge = 12
const distance = new Float32Array(LAYER).fill(Infinity)
const tread = new Uint16Array(LAYER)
const profile = new Float32Array(LAYER)
for (const route of paths)
  corridor(route, verge, (i, d, y) => {
    if (d < distance[i]) {
      distance[i] = d
      tread[i] = Math.round(y)
      profile[i] = y
    }
  })

// Blend adjacent projections at bends and keep the landings level where
// paths meet. Integer grid vertices are shared across chunk boundaries.
const grades = new Float32Array(LAYER)
for (let i = 2 * W + 2; i < LAYER - W - 1; i++) {
  if (distance[i] > 6) continue
  // A separable 1:3:3:1 filter eases the change of grade at hairpins.
  let h = 0
  for (let row = -2; row <= 1; row++) {
    const j = i + row * W
    h +=
      (row === 0 || row === -1 ? 3 : 1) *
      (profile[j - 2] + 3 * (profile[j - 1] + profile[j]) + profile[j + 1])
  }
  h /= 64
  // The first half metre meets the valley floor before the first earth cell.
  grades[i] = h < 2 ? Math.max(0, (h - 0.5) * (4 / 3)) : h
}
for (const route of paths) {
  for (const [x, y, z] of [route[0], route.at(-1)!]) {
    if (z >= D) continue
    for (let v = -4; v <= 4; v++)
      for (let u = -4; u <= 4; u++) {
        const i = x + u + (z + v) * W
        const delta = y - grades[i]
        grades[i] +=
          Math.sign(delta) * Math.min(Math.abs(delta), 0.56) * clamp01((4.5 - Math.hypot(u, v)) / 3)
      }
  }
}

// Called only near the path. Both the mesh and the player's feet sample
// this field, including between adjacent metres on a diagonal traverse.
export function pathGrade(x: number, z: number) {
  const u = Math.floor(x),
    v = Math.floor(z)
  const i = u + v * W,
    dx = x - u,
    dz = z - v
  return (
    (grades[i] * (1 - dx) + grades[i + 1] * dx) * (1 - dz) +
    (grades[i + W] * (1 - dx) + grades[i + W + 1] * dx) * dz
  )
}

export function pathDistance(x: number, z: number) {
  if (x < 0 || x >= W || z < 0 || z >= D) return Infinity
  return distance[Math.floor(x) + Math.floor(z) * W]
}
function width(y: number) {
  return (y > 61 && y < 78) || (y > 170 && y < 193) || (y > 339 && y < 370) ? 1.04 : 1.76
}
export function pathSurface(x: number, y: number, z: number) {
  return pathDistance(x, z) <= width(y) && tread[Math.floor(x) + Math.floor(z) * W] === y
}

// Include level shoulders and the lip of the altar terrace in the grade.
// Keep the exact original support independent of any subsequent excavation.
export function pathCourse(x: number, z: number) {
  if (x < 0 || x >= W || z < 0 || z >= D) return 0
  const i = Math.floor(x) + Math.floor(z) * W
  const y = tread[i]
  if (!y || distance[i] > width(y) + 0.22) return 0
  const top = originalHeight(x, z)
  return top === y || (top === altar[1] && y === top + 1) ? top : 0
}

// Only the exposed original course gets a slope. Removing it immediately
// restores the ordinary voxel collision rules, even above a tunnel.
export function pathBed(a: Uint8Array, x: number, z: number) {
  const y = pathCourse(x, z)
  if (!y) return 0
  const i = Math.floor(x) + Math.floor(z) * W
  const air = i + y * LAYER
  return a[air - LAYER] && !a[air] ? y : 0
}

// Tilted granite spurs rise from a shared mountain apron. The small exponent
// makes the flanks nearly vertical while retaining a weathered, uneven crown.
const spurs = [
  [159, 142, 51, 60, 128, -0.08],
  [103, 158, 35, 58, 109, 0.16],
  [204, 146, 37, 53, 105, -0.17],
  [165, 91, 49, 40, 118, 0.32],
  [78, 116, 27, 43, 96, -0.28],
  [64, 176, 32, 45, 68, 0.05],
  [94, 230, 37, 39, 112, -0.24],
  [136, 251, 28, 50, 101, -0.18],
  [197, 230, 40, 51, 83, 0.34],
  [237, 189, 39, 46, 104, 0.42],
  [252, 119, 32, 53, 133, -0.32],
  [210, 86, 38, 33, 87, 0.22],
  [124, 71, 24, 34, 69, 0.31],
  [161, 213, 36, 38, 73, -0.34],
  [44, 221, 17, 32, 52, -0.43],
  [227, 261, 29, 31, 62, 0.2],
  [88, 193, 16, 27, 142, 0.43],
  [211, 204, 17, 24, 132, -0.32],
  [187, 251, 14, 30, 109, 0.15],
  [69, 147, 16, 24, 148, -0.46],
  [258, 168, 21, 20, 108, -0.57],
  [110, 100, 18, 26, 149, -0.32],
]
const westGorge = (z: number) => 105 + (z - 221) * 0.2 + 6 * Math.sin(z / 12)
const eastGorge = (z: number) => 225 + (z - 98) * 0.16 + 6 * Math.cos(z / 13)

function height(x: number, z: number, i: number) {
  const u = x + 7 * noise(x / 27, z / 25) + 2.6 * noise(x / 6, z / 11)
  const v = z + 8 * noise(z / 32, x / 37) + 3 * noise(z / 7, x / 9)
  const r = Math.hypot((u - W / 2) / 152, (v - D / 2) / 150)
  let crest = 0
  for (const [cx, cz, rx, rz, peak, slope] of spurs) {
    const q = 1 - ((u - cx + (v - cz) * slope) / rx) ** 2 - ((v - cz) / rz) ** 2
    if (q > 0) crest = Math.max(crest, peak * Math.pow(q, 0.39))
  }
  const fins =
    11 * noise(u / 16, v / 21) -
    9 * Math.abs(noise(u / 8, v / 12)) +
    4 * noise(x / 4, z / 6) +
    1.6 * noise(x / 2, z / 2.8)
  let h = (228 * Math.max(0, 1 - r) ** 0.87 + crest + fins) * clamp01((1.02 - r) * 21)
  h *= clamp01((Math.min(x, W - x, z, D - z) - 1) / 5)
  const fold = 1.6 * noise(x / 6, z / 9)
  const cut = (dx: number, start: number, end: number) =>
    clamp01((10 - Math.abs(dx + fold)) / 5) * clamp01((z - start) / 20) * clamp01((end - z) / 20)
  const gorge = Math.max(cut(x - westGorge(z), 184, 282), cut(x - eastGorge(z), 45, 163))
  h -= Math.min(Math.max(0, h - 6), 99 + fins * 1.3) * gorge
  // The southern mouth bends into the west gorge. Its floor rises slowly
  // above the mill roof so the chasm is visible directly behind the gate.
  if (z > 231 && z < topStep) {
    const axis = mill[0] - 49 * clamp01((284 - z) / 43) + 2 * noise(z / 10, 4)
    const opening = clamp01((13 - Math.abs(x - axis + fold)) / 5) * clamp01((z - 231) / 10)
    const floor = Math.max(21, 0.89 * (topStep - z) + fins * 0.45)
    h += (Math.min(floor, h) - h) * opening
  }
  const crown = Math.hypot(x - peak[0], z - peak[2])
  h = Math.max(Math.min(h, altar[1] - 1), H - Math.max(0, crown - 2) ** 1.45 + Math.min(crown / 9, 1) * fins)
  const square = Math.max(Math.abs(x - altar[0]), Math.abs(z - altar[2]))
  if (square < 24) h = Math.max(h, altar[1] - 0.55 * Math.max(0, square - 8) ** 2)
  if (square < 8) return altar[1]

  // Rock sill leading into the west gallery, flush with the last boards.
  const lip = Math.max(Math.abs(z - shaft[2]) - 4, gates[2][0] - x, x - gates[2][0] - 16)
  if (lip < 5) h = Math.max(h, shaft[1] - 8 * Math.max(0, lip) ** 1.4)

  // A low southern bank leaves the staircase and both approaches in daylight.
  if (z >= topStep) return 0
  const mouth = clamp01((16 - Math.abs(x - mill[0])) / 7) * clamp01((z - topStep + 22) / 11)
  const bank = 9 + (topStep - z) * 1.65 + 3 * noise(x / 4, z / 6)
  h += (bank - h) * mouth
  if (z > topStep - 6 && x > mill[0] + 11) h *= clamp01((topStep - 3 - z) / 3)

  const d = distance[i],
    y = tread[i]
  if (d <= width(y)) return y
  if (d < verge) {
    const outside = d - width(y)
    const falloff = (h > y ? 5.5 : 10) + fold
    const mix = clamp01(outside / falloff)
    h = y + (h - y) * mix ** (h > y ? 0.7 : 1.25)
  }
  // Keep the last few metres of each blind branch distinct. Across the
  // washout a torn-off remnant is visible, but the gap cannot be walked.
  for (const [k, branch] of deadEnds.entries()) {
    const [a, end, b] = branch.at(-1)!
    if (Math.abs(a - x) > 18 || Math.abs(b - z) > 18) continue
    const [px, , pz] = branch.at(-2)!
    const length = Math.hypot(a - px, b - pz)
    const along = ((x - a) * (a - px) + (z - b) * (b - pz)) / length
    const side = Math.abs((x - a) * (b - pz) - (z - b) * (a - px)) / length
    const radius = Math.hypot(a - x, b - z)
    const kind = endings[k]
    if (kind === 'pinnacle' && radius < 11) {
      // A small flat lookout surrounded by a vertical drop on three sides.
      if (radius < 3.5) return end
      const lip = clamp01((radius - 3.5) / 1.6) * clamp01((11 - radius) / 3)
      h += (Math.min(h, end - 59 + fins) - h) * lip
    }
    if (along < 1.8) continue
    if (kind === 'washout' && side < 5 && along > 10 && along < 18) {
      const rim = Math.min(1, along - 10, 18 - along, (5 - side) / 3)
      h += (end - 2 + fold - h) * rim
    }
    const influence = clamp01((12 - radius) / 5) * clamp01((along - 1.8) / 2.4)
    const broken = kind === 'wall' ? Math.max(h, end + 25 + fins) : Math.min(h, end - 42 + fins)
    h += (broken - h) * influence
  }
  return Math.min(H, Math.max(0, Math.round(h)))
}

const heights = new Uint16Array(LAYER)
export function originalHeight(x: number, z: number) {
  if (x < 0 || z < 0 || x >= W || z >= D) return 0
  x = Math.floor(x)
  z = Math.floor(z)
  const key = x + z * W
  if (!heights[key]) heights[key] = 1 + height(x + 0.5, z + 0.5, key)
  return heights[key] - 1
}

export function makeTerrain() {
  const a = new Uint8Array(LAYER * H)
  for (let z = 0; z < D; z++)
    for (let x = 0; x < W; x++) {
      const h = originalHeight(x, z)
      if (!h) continue
      const slope = Math.max(
        Math.abs(originalHeight(x - 1, z) - originalHeight(x + 1, z)),
        Math.abs(originalHeight(x, z - 1) - originalHeight(x, z + 1)),
      )
      const soil =
        pathSurface(x, h, z) && h < 240 ? 1 : slope <= 4 ? 2 + Math.floor(1.9 * noise(x / 8, z / 8)) : 0
      const dip = x * 0.32 - z * 0.11 + 6 * noise(x / 22, z / 28)
      const bank = z >= topStep - 7 && Math.abs(x - mill[0]) < 7
      for (let y = 0, i = idx(x, 0, z); y < h; y++, i += LAYER)
        a[i] = h - y <= soil || y < 4 || bank ? 1 : (y + dip + 128) % 29 < 9 ? 3 : 2

      // Recess the softer beds beneath the lips of both ravines. Leave
      // continuous rock behind each overhang and solid footings for the trails.
      const dx = z > 204 && z < 259 ? x - westGorge(z) : z > 67 && z < 143 ? x - eastGorge(z) : 0
      const edge = Math.abs(dx)
      if (edge > 7 && edge < 15) {
        const centre = (z > 204 ? 109 : 149) + Math.round(5 * noise(x / 19, z / 14))
        const size = Math.floor((15 - edge) * 1.6)
        if (centre + size + 5 < h) for (let y = centre - size; y <= centre + size; y++) a[idx(x, y, z)] = 0
      }
    }

  // Cut the boardwalk into the cliff, leaving headroom across its full
  // width and the wider landings. The stone behind the brackets stays solid.
  for (const route of trail)
    corridor(route, 3.2, (i, d, y, top) => {
      if (d > (y === top ? 2.2 : 3.2)) return
      for (let j = y; j < top + 6; j++) a[i + j * LAYER] = 0
    })
  function chamber([cx, floor, cz]: Vec, exit: number, west = false) {
    for (let z = cz - 10; z < cz + 10; z++)
      for (let x = cx - 10; x < cx + 10; x++) for (let y = floor; y < floor + 14; y++) a[idx(x, y, z)] = 0
    for (let t = 10; t < exit; t++)
      for (let w = -3; w < 3; w++) {
        const x = west ? cx - t - 1 : cx + w,
          z = west ? cz + w : cz + t
        for (let y = floor; y < floor + 7; y++) a[idx(x, y, z)] = 0
      }
  }
  chamber(mill, topStep - 4 - mill[2])
  chamber(bell, gates[1][2] - bell[2] + 3)
  chamber(shaft, shaft[0] - gates[2][0] + 3, true)
  for (let dz = -3; dz < 0; dz++) a[idx(mill[0], mill[1], mill[2] + dz)] = 1
  return a
}

// Amanatides–Woo traversal. A hit on a boundary belongs to the forward
// half-space. The distance is in metres even for a non-unit direction.
export function ray(
  a: Uint8Array,
  origin: Vec,
  dir: Vec,
  reach: number,
  removed?: ReadonlySet<number>,
): { i: number; p: Vec; n: Vec } | null {
  const length = Math.hypot(...dir)
  if (!length || !Number.isFinite(length + reach) || reach < 0) return null
  const p: Vec = [0, 0, 0],
    n: Vec = [0, 0, 0]
  const step: Vec = [0, 0, 0],
    tMax: Vec = [0, 0, 0],
    tDelta: Vec = [0, 0, 0]
  const d: Vec = [dir[0] / length, dir[1] / length, dir[2] / length]
  const bounds: Vec = [W, H, D]
  // Clip before traversal. The camp, for example, is outside the volume.
  let t = 0,
    entry = -1
  for (let k = 0; k < 3; k++) {
    if (!Number.isFinite(origin[k])) return null
    step[k] = Math.sign(d[k])
    if (!d[k]) {
      if (origin[k] < 0 || origin[k] >= bounds[k]) return null
      continue
    }
    const near = ((step[k] > 0 ? 0 : bounds[k]) - origin[k]) / d[k]
    const far = ((step[k] > 0 ? bounds[k] : 0) - origin[k]) / d[k]
    if (near >= t) {
      t = near
      entry = k
    }
    reach = Math.min(reach, far)
  }
  if (t > reach || origin[1] < 0) return null
  if (entry >= 0) n[entry] = -step[entry]
  for (let k = 0; k < 3; k++) {
    const q = origin[k] + d[k] * t
    if (!t && entry < 0 && step[k] && Number.isInteger(q)) {
      entry = k
      n[k] = -step[k]
    }
    p[k] = step[k] < 0 ? Math.ceil(q) - 1 : Math.floor(q)
    if (t > 0) p[k] = Math.min(bounds[k] - 1, Math.max(0, p[k]))
    tDelta[k] = d[k] ? Math.abs(1 / d[k]) : Infinity
    tMax[k] = d[k] ? (p[k] + (step[k] > 0 ? 1 : 0) - origin[k]) / d[k] : Infinity
  }
  while (t <= reach && p[0] >= 0 && p[0] < W && p[1] >= 0 && p[1] < H && p[2] >= 0 && p[2] < D) {
    const axis = tMax[0] <= tMax[1] ? (tMax[0] <= tMax[2] ? 0 : 2) : tMax[1] <= tMax[2] ? 1 : 2
    const i = idx(...p)
    const bed = pathBed(a, p[0], p[2])
    // The sloped surface may cross the boundary between a rock cell and
    // the air above. Resolve the actual contact, then edit its support.
    if (bed && (p[1] === bed || p[1] === bed - 1)) {
      const support = idx(p[0], bed - 1, p[2])
      if (!removed?.has(support)) {
        const gap = (at: number) =>
          origin[1] + at * d[1] - pathGrade(origin[0] + at * d[0], origin[2] + at * d[2])
        let lo = t,
          hi = Math.min(reach, tMax[axis])
        if (gap(lo) <= 0) hi = lo
        else if (gap(hi) <= 0) {
          for (let j = 0; j < 9; j++) {
            const mid = (lo + hi) / 2
            if (gap(mid) > 0) lo = mid
            else hi = mid
          }
        } else hi = Infinity
        if (Number.isFinite(hi))
          return {
            i: support,
            p: [origin[0] + hi * d[0], origin[1] + hi * d[1], origin[2] + hi * d[2]],
            n: hi === t ? n : [0, 1, 0],
          }
      }
    } else if (a[i] && !removed?.has(i)) {
      return { i, p: [origin[0] + t * d[0], origin[1] + t * d[1], origin[2] + t * d[2]], n }
    }
    t = tMax[axis]
    n[0] = n[1] = n[2] = 0
    n[axis] = -step[axis]
    for (let k = 0; k < 3; k++)
      if (tMax[k] === t) {
        p[k] += step[k]
        tMax[k] += tDelta[k]
      }
  }
  return null
}
