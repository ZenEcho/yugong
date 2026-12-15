import * as T from 'three'
import { noise, originalHeight, pathDistance, pathGrade, W, D } from '../shared/terrain.ts'
import { waterfall, topStep } from '../shared/world.ts'
import { faultBlend } from './geology.ts'
import type { Mountain } from './mesh.ts'

export type Anchor = {
  point: T.Vector3
  shift: T.Vector3
}
type Root = Anchor & { best: number }
type Contact = { root: Root; distance: number; shift: T.Vector3 }
type Colony = Anchor & {
  id: number
  normal: T.Vector3
  height: number
  color: T.Color
  pine: boolean
  roll: number
}
type ColonyPatch = { entries: Colony[]; contacts: Contact[] }
type Bound = { root: Anchor; matrix: T.Matrix4; mesh: T.InstancedMesh; index: number }

// The original dual vertices survive remeshing and the distance-based
// refinement. A root follows the same vertex through the rock deformation.
export class CragFlora {
  private mountain: Pick<Mountain, 'bases'>
  private trees: Root[] = new Array(W * D)
  private roots: Root[] = []
  private cache = new WeakMap<T.BufferGeometry, ColonyPatch>()
  private active: Bound[] = []
  private dirty = new Set<T.InstancedMesh>()

  constructor(mountain: Pick<Mountain, 'bases'>) {
    this.mountain = mountain
  }

  register(matrix: T.Matrix4) {
    const point = new T.Vector3().setFromMatrixPosition(matrix)
    if (point.y <= 0) return
    const key = Math.floor(point.x) + W * Math.floor(point.z)
    const root = { point, shift: new T.Vector3(), best: Infinity }
    this.trees[key] = root
    this.roots.push(root)
    return root
  }

  private sample(geometry: T.BufferGeometry) {
    const points = geometry.getAttribute('position')
    const normals = geometry.getAttribute('normal')
    const shift = geometry.getAttribute('fault')
    const bedding = geometry.getAttribute('bedding')
    const wear = geometry.getAttribute('wear')
    const patch: ColonyPatch = { entries: [], contacts: [] }
    for (let i = 0; i < points.count; i++) {
      const y = points.getY(i)
      if (y < 1.5 || y > 293 || wear.getX(i)) continue
      const ny = normals.getY(i)
      if (ny < -0.06) continue
      const x = points.getX(i), z = points.getZ(i)
      const u = Math.round(x), v = Math.round(z), col = u + W * v
      for (let j = 0; j < 4; j++) {
        const root = this.trees[col - (j & 1) - (j >> 1) * W]
        if (!root) continue
        const d = (root.point.x - x) ** 2 + (root.point.y - y) ** 2 + (root.point.z - z) ** 2
        if (d <= 2) patch.contacts.push({ root, distance: d, shift: new T.Vector3().fromBufferAttribute(shift, i) })
      }
      if (y < 3 || u < 1 || v < 1 || u >= W || v >= D) continue
      // Don't recolonise the interior after a cut or a collapse.
      const a = originalHeight(u, v), b = originalHeight(u - 1, v)
      const c = originalHeight(u, v - 1), d = originalHeight(u - 1, v - 1)
      if (Math.min(a, b, c, d) > y + 0.6 || Math.max(a, b, c, d) < y - 0.6) continue
      if (pathDistance(x, z) < 3.8 && Math.abs(y - pathGrade(x, z)) < 3.2) continue
      if (z > topStep - 23 && Math.abs(x - 160) < 7 && y < 17) continue
      if (z > waterfall.back && Math.abs(x - waterfall.x) < 5.4 && y < waterfall.head + 2) continue

      const slope = ny * 0.38 + bedding.getY(i) * 0.62
      const moisture = noise(0.093 * x + 0.17 * y, 0.105 * z - 0.046 * y)
      const broken = noise(0.28 * x - 0.12 * y, 0.37 * z + 0.19 * y)
      const cover = moisture + 0.66 * broken + 0.53 * slope - Math.max(0, y - 175) / 144
      if (slope < -0.07 || cover < 0.22) continue
      const seed = noise(u + y * 3, v - y * 0.87)
      if (seed > 0.28 * cover + 0.04) continue
      const pine = slope > 0.33 && seed < -0.77 && cover > 0.47 && y < 254
      const size = noise(z * 0.91, x * 0.97 + y)
      const height = pine ? 2.86 + 1.63 * size : 0.58 + 0.42 * size + 0.44 * cover
      const dry = 0.61 * broken - moisture + 0.3 * seed
      const tint = dry > 0.49 ? 0x956b44 : dry > 0.09 ? 0x737346 : moisture > 0.4 ? 0x42624e : 0x555f3a
      const color = new T.Color(pine ? moisture > 0.15 ? 0x495d51 : 0x576443 : tint)
      color.multiplyScalar(0.92 + 0.44 * size)
      const normal = new T.Vector3().fromBufferAttribute(normals, i)
      normal.lerp(new T.Vector3().fromBufferAttribute(bedding, i), 0.39).normalize()
      patch.entries.push({ id: col + W * D * Math.round(y), point: new T.Vector3(x, y, z),
        shift: new T.Vector3().fromBufferAttribute(shift, i),
        normal, height, color, pine, roll: 3.14 * seed })
    }
    this.cache.set(geometry, patch)
    return patch
  }

  *colonies(eye: T.Vector3) {
    this.active.length = 0
    const occupied = new Set<number>()
    for (const root of this.roots) {
      root.best = Infinity
      root.shift.setScalar(0)
    }
    for (const [, geometry] of this.mountain.bases()) {
      const { entries, contacts } = this.cache.get(geometry) ?? this.sample(geometry)
      // Re-select after edits so removed rock cannot keep moving a tree.
      for (const { root, distance, shift } of contacts) {
        if (distance >= root.best) continue
        root.best = distance
        root.shift.copy(shift)
      }
      if (geometry.boundingSphere!.distanceToPoint(eye) > 182) continue
      for (const entry of entries) {
        if (entry.point.distanceToSquared(eye) > (entry.pine ? 182 : 102) ** 2) continue
        // Dual vertices on chunk borders are present in both meshes.
        if (occupied.has(entry.id)) continue
        occupied.add(entry.id)
        yield entry
      }
    }
  }

  bind(mesh: T.InstancedMesh, matrix: T.Matrix4, root: Anchor | undefined, eye: T.Vector3) {
    if (mesh.count >= mesh.instanceMatrix.count) return
    const index = mesh.count++
    mesh.setMatrixAt(index, matrix)
    if (!root || root.shift.lengthSq() < 0.000001) return
    const distance = eye.distanceTo(root.point)
    if (distance > 10 && distance < 38) this.active.push({ root, matrix: matrix.clone(), mesh, index })
    this.place(mesh, index, matrix, root, distance)
  }

  private place(mesh: T.InstancedMesh, index: number, matrix: T.Matrix4, root: Anchor, distance: number) {
    const w = faultBlend(distance)
    const p = mesh.instanceMatrix.array, offset = 16 * index + 12
    p[offset] = matrix.elements[12] + root.shift.x * w
    p[offset + 1] = matrix.elements[13] + root.shift.y * w
    p[offset + 2] = matrix.elements[14] + root.shift.z * w
  }

  follow(eye: T.Vector3) {
    for (const { mesh, matrix, index, root } of this.active) {
      this.place(mesh, index, matrix, root, eye.distanceTo(root.point))
      this.dirty.add(mesh)
    }
    for (const mesh of this.dirty) {
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16)
      mesh.instanceMatrix.needsUpdate = true
    }
    this.dirty.clear()
  }
}
