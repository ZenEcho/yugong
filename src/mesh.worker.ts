import { CHUNK as SIZE } from '../shared/world.ts'
import { W, D, H, LAYER, noise, pathCourse, pathGrade } from '../shared/terrain.ts'
import { geology } from './geology.ts'

// The samples live at voxel centres. An edge belongs to exactly one chunk,
// while both chunks compute identical dual vertices in their one-cell halo.
const NX = W / SIZE,
  NZ = D / SIZE,
  NY = H / SIZE
const PAD = 5,
  S = W + 2 * PAD,
  T = (D + 2 * PAD) * S
const volume = new Uint8Array(T * (H + 2 * PAD))
const sculpt = geology(S, T)
const offset = (x: number, y: number, z: number) => x + PAD + (z + PAD) * S + (y + PAD) * T
const stride = SIZE + 1,
  plane = stride * stride
const vertexId = new Int32Array(stride ** 3)
const corners = [0, 1, T, T + 1, S, S + 1, S + T, S + T + 1]

// Binary Surface Nets. The centroid of all sign-changing edge intersections
// lies inside the cell. Store the density gradient for continuous lighting.
const lut = new Float32Array(256 * 6)
for (let m = 1; m < 255; m++) {
  let count = 0
  const k = 6 * m
  for (let c = 0; c < 8; c++) {
    if (!(m & (1 << c))) continue
    for (let axis = 0; axis < 3; axis++) {
      const bit = 1 << axis
      if (m & (1 << (c ^ bit))) continue
      for (let j = 0; j < 3; j++) lut[k + j] += j === axis ? 0.5 : (c >> j) & 1
      lut[k + 3 + axis] += c & bit ? -1 : 1
      count++
    }
  }
  for (let j = 0; j < 3; j++) lut[k + j] = 0.5 + lut[k + j] / count
}

export type Surface = {
  id: number
  position: Float32Array
  normal: Float32Array
  color: Float32Array
  wear: Float32Array
  loam: Float32Array
  fault: Float32Array
  bedding: Float32Array
  index: Uint16Array
}
export type Edit = { initial: Uint8Array } | { patch: Uint32Array }
const clamp = (v: number) => Math.min(1, Math.max(v, 0))

// Every face belongs to a single occupied voxel. Keep its four vertices
// within 11 cm of that voxel's box on every axis. Convex corners can still
// round inwards, but a one-cell excavation keeps its full camera clearance.
// These limits also prevent neighbouring dual cells exchanging vertices.
function edgeOffset(d: number, positive: number, negative: number) {
  return Math.max(positive ? -0.11 : -0.4, Math.min(negative ? 0.11 : 0.4, d))
}

function mesh(id: number): Surface {
  const x0 = (id % NX) * SIZE,
    z0 = (Math.floor(id / NX) % NZ) * SIZE
  const y0 = Math.floor(id / (NX * NZ)) * SIZE
  const pos: number[] = [],
    nor: number[] = [],
    col: number[] = [],
    wear: number[] = [],
    loam: number[] = [],
    fault: number[] = [],
    bedding: number[] = [],
    ix: number[] = []

  function quad(c: number, a: number, b: number) {
    const i = vertexId[c],
      j = vertexId[c - a],
      k = vertexId[c - a - b],
      l = vertexId[c - b]
    // Prefer the shorter diagonal, so sharp corners stay rounded.
    const u = 3 * i,
      v = 3 * k,
      r = 3 * j,
      s = 3 * l
    const d1 = (pos[u] - pos[v]) ** 2 + (pos[u + 1] - pos[v + 1]) ** 2 + (pos[u + 2] - pos[v + 2]) ** 2
    const d2 = (pos[r] - pos[s]) ** 2 + (pos[r + 1] - pos[s + 1]) ** 2 + (pos[r + 2] - pos[s + 2]) ** 2
    if (d1 < d2) ix.push(i, j, k, i, k, l)
    else ix.push(i, j, l, j, k, l)
  }

  let cell = 0
  for (let y = y0 - 1; y < y0 + SIZE; y++)
    for (let z = z0 - 1; z < z0 + SIZE; z++) {
      let i = offset(x0 - 1, y, z)
      for (let x = x0 - 1; x < x0 + SIZE; x++, i++, cell++) {
        const m =
          +!!volume[i] |
          (+!!volume[i + 1] << 1) |
          (+!!volume[i + T] << 2) |
          (+!!volume[i + T + 1] << 3) |
          (+!!volume[i + S] << 4) |
          (+!!volume[i + S + 1] << 5) |
          (+!!volume[i + S + T] << 6) |
          (+!!volume[i + S + T + 1] << 7)
        if (!m || m === 255) continue

        const k = m * 6
        let nx = lut[k + 3],
          ny = lut[k + 4],
          nz = lut[k + 5]
        let stones = 0,
          earth = 0,
          granite = 0,
          path = 0,
          nearby = 0
        // Low-pass the gradient over both sides of the boundary. The corner
        // material weights come from actual cells, including fallen rubble.
        for (let b = 0; b < 8; b++) {
          const q = i + corners[b],
            material = volume[q]
          if (material) {
            stones++
            if (material === 1) earth++
            if (material === 3) granite++
            // A cut removes its own path tint with the supporting voxel.
            if (!(b & 2) && !volume[q + T] && pathCourse(x + (b & 1), z + (b >> 2)) === y + 1) path++
          }
          const dx = b & 1 ? 1 : -1,
            dy = b & 2 ? T : -T,
            dz = b & 4 ? S : -S
          if (volume[q + dx]) nx -= 0.27 * dx
          if (volume[q + dy]) ny -= 0.27 * (dy / T)
          if (volume[q + dz]) nz -= 0.27 * (dz / S)
          if (volume[q + dx * 2 + dy * 2 + dz * 2]) nearby++
        }
        const length = Math.sqrt(nx * nx + ny * ny + nz * nz)
        if (length < 0.001) {
          nx = 0
          ny = 1
          nz = 0
        } else {
          nx /= length
          ny /= length
          nz /= length
        }
        let px = x + lut[k],
          py = y + lut[k + 1],
          pz = z + lut[k + 2]
        const patches = noise(px / 8 + py / 22, pz / 8 - py / 19)
        const grain = noise(px * 0.62 + py * 0.45, pz * 0.68 - py * 0.26)
        const line = py + px * 0.32 - pz * 0.11 + 6 * noise(px / 22, pz / 28)
        const strata = Math.sin(line * 0.96 + patches) * 0.5 + 0.5 * Math.sin(line * 2.44 + grain * 0.45)
        const relief = (0.085 * grain + 0.11 * patches + 0.045 * strata) * (1 - Math.abs(ny))
        px = x + 1 + edgeOffset(px - x - 1 + relief * nx, m & 0xaa, m & 0x55)
        py = y + 1 + edgeOffset(py - y - 1 + relief * ny, m & 0xcc, m & 0x33)
        pz = z + 1 + edgeOffset(pz - z - 1 + relief * nz, m & 0xf0, m & 0x0f)
        // Project the two rows at a one-metre riser onto the same grade.
        // Keep the vertices shared with the cliff so even cuts stay sealed.
        if (path) {
          py = Math.max(y + 0.1, Math.min(y + 1.9, pathGrade(px, pz)))
          nx = pathGrade(px - 0.5, pz) - pathGrade(px + 0.5, pz)
          nz = pathGrade(px, pz - 0.5) - pathGrade(px, pz + 0.5)
          ny = 1 / Math.hypot(nx, 1, nz)
          nx *= ny
          nz *= ny
        }
        // Terminate the entire skirt below the valley floor (-0.035 m).
        // Rounding a bottom corner upwards otherwise leaves a slit at y=0.
        if (y === -1) py = -0.08
        vertexId[cell] = pos.length / 3
        pos.push(px, py, pz)
        nor.push(nx, ny, nz)
        wear.push(Math.min(1, path * 0.5))
        sculpt(volume, i, x + 1, y + 1, z + 1, px, py, pz, nx, ny, nz, path, fault, bedding)

        // Use linear colour. A roof shades the rock below it. Nearby occupancy
        // darkens cracks but leaves an isolated pinnacle in full light.
        const roof = i + Math.round(0.5 + nx * 2) + Math.round(0.5 + nz * 2) * S
        let shadow = 0
        for (let h = 4; h <= 24 && y + h < H; h += 5) if (volume[roof + h * T]) shadow++
        const light =
          (1 - shadow * 0.084) *
          (1 - Math.max(0, nearby - 3) * 0.115) *
          (1 + grain * 0.15 + patches * 0.23 + strata * 0.13 + py * 0.0005)
        const soil = earth / stones,
          slab = granite / stones
        loam.push(soil)
        const moss =
          clamp((ny - 0.39) * 1.7 + patches * 0.8 + grain * 0.2) *
          clamp((265 - py) / 90) *
          (1 - shadow * 0.2) *
          (path ? 0.08 : 1)
        const red = 0.65 + soil * 0.015 - slab * 0.16
        const green = 0.69 - soil * 0.27 - slab * 0.12
        const blue = 0.68 - soil * 0.46 - slab * 0.085
        col.push(
          light * (red + (0.33 - red) * moss),
          light * (green + (0.46 - green) * moss),
          light * (blue + (0.18 - blue) * moss),
        )

        const solid = m & 1
        if ((x >= x0 || x === -1) && y >= y0 && z >= z0 && solid !== ((m >> 1) & 1))
          quad(cell, solid ? plane : stride, solid ? stride : plane)
        if ((y >= y0 || y === -1) && x >= x0 && z >= z0 && solid !== ((m >> 2) & 1))
          quad(cell, solid ? stride : 1, solid ? 1 : stride)
        if ((z >= z0 || z === -1) && x >= x0 && y >= y0 && solid !== ((m >> 4) & 1))
          quad(cell, solid ? 1 : plane, solid ? plane : 1)
      }
    }
  return {
    id,
    position: new Float32Array(pos),
    normal: new Float32Array(nor),
    color: new Float32Array(col),
    wear: new Float32Array(wear),
    loam: new Float32Array(loam),
    fault: new Float32Array(fault),
    bedding: new Float32Array(bedding),
    index: new Uint16Array(ix),
  }
}

// Positive faces are owned by the cell on the low side of an edge. A
// completely empty chunk may still have a face on its positive boundary.
function containsRock(id: number) {
  const x0 = (id % NX) * SIZE,
    z0 = (Math.floor(id / NX) % NZ) * SIZE
  const y0 = Math.floor(id / (NX * NZ)) * SIZE
  for (let y = y0; y <= y0 + SIZE; y++)
    for (let z = z0; z <= z0 + SIZE; z++) {
      const row = offset(x0, y, z)
      for (let i = row; i <= row + SIZE; i++) if (volume[i]) return true
    }
  return false
}

export function build(data: Edit) {
  const changed = new Set<number>()
  if ('initial' in data) {
    for (let y = 0; y < H; y++)
      for (let z = 0; z < D; z++) {
        const i = y * LAYER + z * W
        volume.set(data.initial.subarray(i, i + W), offset(0, y, z))
      }
    for (let id = 0; id < NX * NZ * NY; id++) if (containsRock(id)) changed.add(id)
  } else {
    for (const edit of data.patch) {
      const i = edit >>> 3
      const x = i % W,
        z = Math.floor(i / W) % D,
        y = Math.floor(i / LAYER)
      volume[offset(x, y, z)] = edit & 7
      // Include halo vertices and any chunk whose overhead light changed.
      for (
        let cy = Math.max(0, Math.floor((y - 24) / SIZE));
        cy <= Math.min(NY - 1, Math.floor((y + 3) / SIZE));
        cy++
      )
        for (
          let cz = Math.max(0, Math.floor((z - 3) / SIZE));
          cz <= Math.min(NZ - 1, Math.floor((z + 3) / SIZE));
          cz++
        )
          for (
            let cx = Math.max(0, Math.floor((x - 3) / SIZE));
            cx <= Math.min(NX - 1, Math.floor((x + 3) / SIZE));
            cx++
          )
            changed.add(cx + NX * (cz + NZ * cy))
    }
  }
  const surfaces: Surface[] = []
  for (const id of changed) {
    const result = mesh(id)
    if (result.index.length || 'patch' in data) surfaces.push(result)
  }
  return surfaces
}

if (typeof self !== 'undefined' && typeof document === 'undefined') {
  self.onmessage = (event: MessageEvent<Edit>) => {
    const result = build(event.data)
    const buffers = result.flatMap((s) => [
      s.position.buffer,
      s.normal.buffer,
      s.color.buffer,
      s.wear.buffer,
      s.loam.buffer,
      s.fault.buffer,
      s.bedding.buffer,
      s.index.buffer,
    ])
    const patch = 'patch' in event.data ? event.data.patch : undefined
    if (patch) buffers.push(patch.buffer)
    self.postMessage({ surfaces: result, patch }, { transfer: buffers })
  }
}
