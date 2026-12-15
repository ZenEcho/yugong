import { noise, pathDistance, pathGrade } from '../shared/terrain.ts'
import { D, W, gateSteps, waterfall, topStep } from '../shared/world.ts'

const smooth = (lo: number, hi: number, value: number) => {
  const t = Math.max(0, Math.min(1, (value - lo) / (hi - lo)))
  return t * t * (3 - 2 * t)
}

// Keep even the extended 12 m shovel and an extra triangle of margin on
// the authoritative surface. Farther away, relax the grid into folded rock.
export const faultBlend = (distance: number) => smooth(13.5, 34, distance)
export const maxOffset = 5.5
const fields = `
  uniform vec3 terrainEye;
  attribute vec3 fault;
  float faultBlend(vec3 p) {
    return smoothstep(13.5, 34., distance(p, terrainEye));
  }
`
export function foldShader(vertex: string, depth: boolean) {
  const offset = 'transformed += fault * faultBlend(position);'
  if (depth) return fields + vertex.replace('#include <begin_vertex>', '$&\n' + offset)
  return (
    fields +
    'attribute vec3 bedding;\n' +
    vertex
      .replace(
        '#include <beginnormal_vertex>',
        `$&
        objectNormal = normalize(mix(objectNormal, bedding, faultBlend(position)));
      `,
      )
      .replace('#include <begin_vertex>', '$&\n' + offset)
      .replace('rockPosition = position;', 'rockPosition = transformed;')
      .replace('rockNormal = normal;', 'rockNormal = objectNormal;')
  )
}

// Interpolate on a triangular lattice. Linear facets keep the creases
// between broken slabs instead of rounding every ridge to a cylinder.
function fracture(x: number, y: number) {
  const u = Math.floor(x),
    v = Math.floor(y)
  const a = x - u,
    b = y - v
  const left = noise(u + 1, v),
    right = noise(u, v + 1)
  if (a + b < 1) return noise(u, v) * (1 - a - b) + a * left + b * right
  return noise(u + 1, v + 1) * (a + b - 1) + (1 - b) * left + (1 - a) * right
}

// Shear successive axes in a tilted rock frame. The wide folds shift
// entire spurs, smaller ones expose ledges and the narrow breaks
// interrupt them. Each shear depends only on the other two coordinates.
function warp(x: number, y: number, z: number, out: Float64Array) {
  const a = 0.8 * x - 0.6 * z
  const b = 0.6 * x + 0.8 * z
  const h = y + 0.31 * a - 0.16 * b + 2.4 * noise(a * 0.047, b * 0.042)
  const slip = fracture(h * 0.303, b * 0.093)
  const dx =
    2.98 * noise(h * 0.062, b * 0.044) +
    1.38 * fracture(h * 0.166, b * 0.087) +
    1.25 * (smooth(-0.135, 0.135, slip) - 0.5) +
    0.97 * (0.3 - Math.abs(fracture(h * 0.079, b * 0.241)))
  const along = a + dx
  const split = fracture(h * 0.246 + 58, along * 0.122)
  const dz =
    2.98 * noise(h * 0.081 + 16, along * 0.053) +
    1.41 * fracture(h * 0.143 + 11, along * 0.118) +
    1.22 * (smooth(-0.16, 0.16, split) - 0.5) +
    1.41 * (0.31 - Math.abs(fracture(h * 0.097, along * 0.219 + 17)))
  out[0] = x + 0.8 * dx + 0.6 * dz
  out[1] =
    y -
    0.31 * dx +
    0.16 * dz +
    1.7 * noise(along * 0.052, (b + dz) * 0.073) +
    0.91 * fracture(along * 0.19, (b + dz) * 0.17)
  out[2] = z - 0.6 * dx + 0.8 * dz
}

function exposure(x: number, y: number, z: number, ny: number) {
  let factor = smooth(1.1, 8, y) * (1 - 0.97 * smooth(0.57, 0.965, ny))
  // Keep rock behind the actual waterfall, the gate stairs and the
  // surveyed trail. Do not erase a cliff above a path in the same column.
  // The bank retreats 35 m from the steps at the spring. Fade out behind
  // it, before the opposite wall of the gorge in the same X columns.
  if (z > topStep - 60) {
    const bank = Math.max(Math.abs(x - waterfall.x), y - waterfall.head + 2.5, topStep - 44 - z)
    // Keep the wet core fixed. Give the outer lip a smaller set of
    // folds so the steep side of the bank has no straight vertical ribs.
    factor *= 0.29 * smooth(2.5, 5.8, bank) + 0.71 * smooth(5.8, 13, bank)
    factor *= smooth(0, 8, Math.max(Math.abs(x - gateSteps.x) - 7, y - 11, topStep - z - 4))
  }
  if (x > 0.5 && z > 0.5 && x < W - 1 && z < D - 1 && pathDistance(x, z) < 6.5) {
    // The distance table lives at voxel centres. Sample it continuously
    // to avoid introducing a second set of stair steps beside the trail.
    const u = Math.floor(x - 0.5),
      v = Math.floor(z - 0.5)
    const dx = x - u - 0.5,
      dz = z - v - 0.5
    const d =
      ((1 - dx) * pathDistance(u, v) + dx * pathDistance(u + 1, v)) * (1 - dz) +
      ((1 - dx) * pathDistance(u, v + 1) + dx * pathDistance(u + 1, v + 1)) * dz
    if (d < 5.5) factor *= smooth(1.9, 5.5, Math.max(d, Math.abs(y - pathGrade(x, z))))
  }
  return factor
}

// Fit a plane to a spherical neighbourhood centred on the dual cell.
// Its first moment gives a low-pass gradient, while the density error
// measures how far a protruding tip or recessed crease is from the plane.
// The kernel fits in the existing three-cell edit halo on every axis.
export function geology(row: number, layer: number) {
  const offsets: number[] = [],
    moments: number[] = []
  let sum = 0,
    scale = 0
  for (let y = -2; y <= 3; y++)
    for (let z = -2; z <= 3; z++)
      for (let x = -2; x <= 3; x++) {
        const a = x - 0.5,
          b = y - 0.5,
          c = z - 0.5,
          r = a * a + b * b + c * c
        if (r >= 10) continue
        const w = (10 - r) ** 2
        offsets.push(x + z * row + y * layer)
        moments.push(w, -a * w, -b * w, -c * w)
        sum += w
        if (a < 0) scale -= a * w
      }
  const origin = new Float64Array(3),
    u = new Float64Array(3),
    v = new Float64Array(3)
  return function sculpt(
    volume: Uint8Array,
    i: number,
    x: number,
    y: number,
    z: number,
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    path: number,
    fault: number[],
    bedding: number[],
  ) {
    if (path || py < 1.1) {
      fault.push(0, 0, 0)
      bedding.push(nx, ny, nz)
      return
    }
    let mass = 0,
      gx = 0,
      gy = 0,
      gz = 0
    for (let j = 0; j < offsets.length; j++)
      if (volume[i + offsets[j]]) {
        mass += moments[j * 4]
        gx += moments[j * 4 + 1]
        gy += moments[j * 4 + 2]
        gz += moments[j * 4 + 3]
      }
    const length = Math.sqrt(gx * gx + gy * gy + gz * gz)
    const weight = smooth(0.08, 0.43, length / scale)
    const blend = 0.94 * weight
    const inv = blend / Math.max(1, length)
    gx = gx * inv + nx * (1 - blend)
    gy = gy * inv + ny * (1 - blend)
    gz = gz * inv + nz * (1 - blend)
    // A single loose stone or two opposite walls can have no dominant
    // outward gradient. Keep this geometry at its original coordinates.
    const gradient = Math.sqrt(gx * gx + gy * gy + gz * gz)
    if (!weight || gradient < 0.0001) {
      fault.push(0, 0, 0)
      bedding.push(nx, ny, nz)
      return
    }
    const f = 1 / gradient
    gx *= f
    gy *= f
    gz *= f
    const mask = exposure(px, py, pz, gy) * weight
    const error = (mass / sum - 0.5) * 4.1 - ((px - x) * gx + (py - y) * gy + (pz - z) * gz)
    const smoothing = Math.max(-1.18, Math.min(1.18, error)) * 0.98 * weight
    const ax = px + gx * smoothing,
      ay = py + gy * smoothing,
      az = pz + gz * smoothing
    warp(ax, ay, az, origin)
    const dx = origin[0] - px,
      dy = origin[1] - py,
      dz = origin[2] - pz
    const limit = mask * Math.min(1, maxOffset / (Math.sqrt(dx * dx + dy * dy + dz * dz) || 1))
    fault.push(dx * limit, dy * limit, dz * limit)

    // Transport the smooth normal with two tangents. Sample the same fold
    // in both adjacent chunks, never average only one side of their border.
    const span = 0.53
    const nearTop = Math.abs(gy) > 0.89
    const k = span / Math.sqrt(nearTop ? gx * gx + gy * gy : gx * gx + gz * gz)
    const ux = (nearTop ? -gy : -gz) * k,
      uy = nearTop ? gx * k : 0,
      uz = nearTop ? 0 : gx * k
    const vx = gy * uz - gz * uy,
      vy = gz * ux - gx * uz,
      vz = gx * uy - gy * ux
    warp(ax + ux, ay + uy, az + uz, u)
    warp(ax + vx, ay + vy, az + vz, v)
    const a = u[0] - origin[0],
      b = u[1] - origin[1],
      c = u[2] - origin[2]
    const d = v[0] - origin[0],
      e = v[1] - origin[1],
      h = v[2] - origin[2]
    const tx = b * h - c * e,
      ty = c * d - a * h,
      tz = a * e - b * d
    const strength = mask / (Math.sqrt(tx * tx + ty * ty + tz * tz) || 1)
    const sx = nx * (1 - mask) + tx * strength,
      sy = ny * (1 - mask) + ty * strength,
      sz = nz * (1 - mask) + tz * strength
    const n = Math.sqrt(sx * sx + sy * sy + sz * sz)
    if (n < 0.0001) bedding.push(nx, ny, nz)
    else bedding.push(sx / n, sy / n, sz / n)
  }
}
