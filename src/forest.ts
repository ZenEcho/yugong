import * as T from 'three'
import { get, noise, originalHeight, pathDistance, pathGrade, pathCourse } from '../shared/terrain.ts'
import { barkSurface, canopyMap, foliageMap, foregroundStems, groveTree } from './pine.ts'
import { W, D, camp, topStep, waterfall, trail } from '../shared/world.ts'
import { AlpineForest, type Grove } from './alpine.ts'
import type { Mountain } from './mesh.ts'

const TAU = 2 * Math.PI
type Plant = { x: number; y: number; z: number; h: number; radius: number; active: boolean }
type Tree = Plant & { yaw: number; color: T.Color }
type Root = { tree: Tree; parts: T.InstancedMesh[]; index: number }

function randomSource(seed: number) {
  return () => ((seed = (Math.imul(1664525, seed) + 1013904223) | 0) >>> 0) / 4294967296
}

// Keep the boardwalk, ladders, waterfall, salvage sites and gate approaches clear.
function path(x: number, y: number, z: number, height: number) {
  if (pathDistance(x, z) < 3.5) return true
  if (z >= topStep - 13 && z <= camp[2] + 20 && x > camp[0] - 22 && x < camp[0] + 29 && y < 16) return true
  if (Math.abs(x - waterfall.x) < 6 && z > waterfall.back && z < topStep + 7 && y <= waterfall.head + 5)
    return true
  if (Math.abs(x - camp[0]) < 6 && z > topStep - 18 && y < 27) return true
  for (const route of trail)
    for (let j = 1; j < route.length; j++) {
      const [px, py, pz] = route[j - 1],
        [qx, qy, qz] = route[j]
      if (y > qy + 2.5 || y + height < py) continue
      const dx = qx - px,
        dz = qz - pz,
        d = dx * dx + dz * dz
      const t = d ? Math.max(0, Math.min(1, ((x - px) * dx + (z - pz) * dz) / d)) : 0
      if ((x - px - dx * t) ** 2 + (z - pz - dz * t) ** 2 < 9) return true
    }
  return false
}

function grassGeometry() {
  const pos: number[] = [],
    color: number[] = [],
    ix: number[] = [],
    rand = randomSource(948)
  for (let n = 0; n < 10; n++) {
    const a = TAU * rand(),
      dx = Math.cos(a),
      dz = Math.sin(a)
    const h = 0.43 + rand() * 0.61,
      bend = 0.12 + rand() * 0.56
    const x = dx * 0.34 * rand(),
      z = dz * 0.34 * rand(),
      k = pos.length / 3
    const w = 0.014 + 0.025 * rand()
    for (const side of [-1, 1]) {
      pos.push(x + side * dz * w, 0, z - side * dx * w)
      color.push(0.17, 0.19, 0.1)
      pos.push(
        x + dx * 0.3 * bend + side * dz * w * 0.58,
        0.58 * h,
        z + dz * 0.3 * bend - side * dx * w * 0.58,
      )
      color.push(0.71, 0.82, 0.48)
    }
    pos.push(x + dx * bend, h, z + dz * bend)
    color.push(1.18, 1.04, 0.82)
    ix.push(k, k + 2, k + 1, k + 1, k + 2, k + 3, k + 1, k + 3, k + 4)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(color, 3))
  g.setIndex(ix)
  g.computeVertexNormals()
  return g
}

function riverStone() {
  const g = new T.SphereGeometry(1, 9, 7),
    p = g.getAttribute('position'),
    color = []
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i)
    const f = noise(x * 3 + z, z * 2.5 + y),
      relief = 1 + f * 0.14
    p.setXYZ(i, x * relief + y * 0.11, (y + 0.13 * f) * 0.66, z * relief * 0.83)
    const k = 0.68 + 0.32 * y + 0.25 * f
    color.push(k, k, k * 0.93)
  }
  g.setAttribute('color', new T.Float32BufferAttribute(color, 3))
  g.computeVertexNormals()
  return g
}

function stoneMap() {
  const n = 128,
    pixels = new Uint8Array(n * n * 4)
  for (let i = 0; i < n * n; i++) {
    const x = i % n,
      y = Math.floor(i / n)
    const grain = noise(x * 0.79, y * 0.86)
    const f = noise(x / 16, y / 16) + noise(x / 5, y / 5) * 0.48 + grain * 0.35
    const shade = 154 + 54 * f + grain * 32 - (Math.abs(f) < 0.07 ? 41 : 0)
    pixels.set([shade, shade * 0.99, shade * 0.95, 255], i * 4)
  }
  const map = new T.DataTexture(pixels, n, n)
  map.minFilter = T.LinearMipMapLinearFilter
  map.magFilter = T.LinearFilter
  map.generateMipmaps = map.needsUpdate = true
  return map
}

function shadowMap() {
  const pixels = new Uint8Array(32 * 32 * 4)
  for (let i = 0; i < 1024; i++) {
    const d = Math.hypot((i % 32) - 15.5, Math.floor(i / 32) - 15.5) / 16
    pixels.set([255, 255, 255, 215 * Math.max(0, 1 - d * d) ** 2], i * 4)
  }
  const map = new T.DataTexture(pixels, 32, 32)
  map.magFilter = map.minFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

export class Forest {
  private a: Uint8Array
  private root = new T.Group()
  private roots: Root[] = []
  private cells = new Map<number, Plant[]>()
  private groves: Grove[] = []
  private alpine?: AlpineForest
  mountain?: Mountain
  ready = Promise.resolve()
  private understory: T.InstancedMesh[]
  private stones: T.InstancedMesh
  private valleyStones: number
  private allStones: number

  constructor(scene: T.Scene, a: Uint8Array) {
    this.a = a
    this.root.name = '青松丹枫'
    scene.add(this.root)
    const rand = randomSource(5771),
      dummy = new T.Object3D()
    const wood = barkSurface()
    const leaves = [false, true].map(
      (maple) =>
        new T.MeshLambertMaterial({
          map: canopyMap(maple),
          alphaTest: 0.25,
          vertexColors: true,
          emissive: maple ? 0x230b01 : 0x0a160e,
          side: T.DoubleSide,
        }),
    )
    const trees: Tree[][] = [[], [], [], []]
    const pines = [0x446953, 0x356156, 0x638054, 0x49745b, 0x566d47, 0x36635a]
    const autumn = [0xeb7629, 0xcf4d14, 0xcb3813, 0xf2a942, 0xe75621]
    const spaces = new Set<string>()
    const addTree = (x: number, z: number, scale: number, maple: boolean) => {
      x = Math.floor(x) + 0.5
      z = Math.floor(z) + 0.5
      const y = originalHeight(x, z),
        h = y ? scale * 0.64 : scale
      if (y > 270 || path(x, y, z, h * 1.4)) return
      if (y) {
        // Plant at the centre of a real ledge. The tapered root penetrates
        // it by a sixth of the tree's height, even on a rounded corner.
        const neighbors = [
          originalHeight(x + 1, z),
          originalHeight(x - 1, z),
          originalHeight(x, z + 1),
          originalHeight(x, z - 1),
        ]
        if (Math.min(...neighbors) < y - 4 || Math.max(...neighbors) > y + 4) return
      } else if (Math.hypot(x - W / 2, z - D / 2) < W * 0.43) return
      const cell = Math.floor(x / 4) + ',' + Math.floor(z / 4)
      if (spaces.has(cell)) return
      spaces.add(cell)
      const palette = maple ? autumn : pines
      const color = new T.Color(palette[Math.floor(rand() * palette.length)]).multiplyScalar(
        0.77 + 0.44 * rand(),
      )
      const tree = { x, y, z, h, yaw: rand() * TAU, radius: h * 0.048, color, active: true }
      trees[(maple ? 2 : 0) + Math.floor(rand() * 2)].push(tree)
      this.register(tree)
    }
    // Clustered placement leaves bare granite faces between the small groves.
    for (let k = 0; k < 2020; k++) {
      const x = rand() * W,
        z = rand() * D
      if (!originalHeight(x, z) || noise(x / 18, z / 18) < -0.34) continue
      addTree(x, z, 5.6 + rand() * 6.5, rand() < 0.14 + 0.09 * noise(x / 7, z / 7))
    }
    for (let k = 0; k < 925; k++) {
      const x = rand() * (W + 206) - 103,
        z = rand() * (D + 206) - 103
      if (originalHeight(x, z) || noise(x / 19, z / 19) < -0.21) continue
      addTree(x, z, 5.5 + rand() * 10, rand() < 0.19)
    }
    const instances = (geometry: T.BufferGeometry, material: T.Material, count: number) => {
      const mesh = new T.InstancedMesh(geometry, material, count)
      mesh.receiveShadow = true
      this.root.add(mesh)
      return mesh
    }
    const shade = instances(
      new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new T.MeshBasicMaterial({
        map: shadowMap(),
        color: 0x251e14,
        transparent: true,
        opacity: 0.49,
        depthWrite: false,
      }),
      1800,
    )
    let shadows = 0
    const shadow = (x: number, z: number, radius: number) => {
      dummy.position.set(x, -0.024, z)
      dummy.scale.set(radius * 2.5, 1, radius * 1.8)
      dummy.rotation.set(0, -0.55, 0)
      dummy.updateMatrix()
      shade.setMatrixAt(shadows++, dummy.matrix)
    }
    for (const { x, z, height, maple, mirrored } of foregroundStems) {
      const shift = maple ? 0.09 : mirrored ? 0.14 : -0.2
      this.register({
        x: x + shift,
        z,
        y: 0,
        h: height * 0.69,
        radius: height * (maple ? 0.052 : 0.065),
        active: true,
      })
      shadow(x, z, height * 0.29)
    }
    trees.forEach((list, species) => {
      const [stems, needles] = groveTree(293 + species * 491, species >= 2)
      const trunks = instances(stems, wood, list.length)
      const foliage = instances(needles, leaves[species >> 1], list.length)
      trunks.castShadow = foliage.castShadow = true
      this.groves.push({ trees: list, trunks, foliage })
      const parts = [trunks, foliage]
      list.forEach((tree, index) => {
        const { x, y, z, h, yaw, color } = tree
        dummy.position.set(x, y, z)
        dummy.rotation.set(0, yaw, 0)
        dummy.scale.set(h * (1 + 0.24 * Math.sin(index * 2.36)), h, h * (1 + 0.23 * Math.sin(index * 1.88)))
        dummy.updateMatrix()
        for (const m of parts) m.setMatrixAt(index, dummy.matrix)
        foliage.setColorAt(index, color)
        if (y) this.roots.push({ tree, parts, index })
        else shadow(x, z, 0.25 * h)
      })
    })

    // The valley footpath is worn bare. Curved blades, autumn leaves and
    // water-smoothed stones occupy the verges and the pool's irregular rim.
    const grass = instances(
      grassGeometry(),
      new T.MeshLambertMaterial({ side: T.DoubleSide, vertexColors: true, emissive: 0x191808 }),
      8040,
    )
    const stones = instances(
      riverStone(),
      new T.MeshLambertMaterial({ vertexColors: true, map: stoneMap() }),
      1760,
    )
    const litter = instances(
      new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new T.MeshLambertMaterial({ map: foliageMap(true), alphaTest: 0.34, side: T.DoubleSide }),
      325,
    )
    let blades = 0,
      rocks = 0,
      fallen = 0
    for (let i = 0; i < 20000 && blades < 8000; i++) {
      const x = camp[0] - 51 + rand() * 102 + 48 * Math.sin(i) * rand() ** 10,
        z = topStep - 14 + rand() * 48 + 42 * Math.cos(i) * rand() ** 9
      if (
        originalHeight(x, z) ||
        pathDistance(x, z) < 1.7 ||
        Math.abs(x - camp[0]) < 2.9 + 0.4 * noise(x, z / 5)
      )
        continue
      if (((x - waterfall.x) / 7) ** 2 + ((z - waterfall.pool) / 5) ** 2 < 1) continue
      const density = noise(x / 3.8, z / 3.8) + 0.53 * noise(x / 1.8, z / 1.8)
      if (density < -0.25 && rand() < 0.8) continue
      const h = (0.16 + 0.51 * rand() ** 1.7) * (1 + 0.46 * density)
      dummy.position.set(x, -0.055, z)
      dummy.rotation.set(0, rand() * TAU, 0)
      dummy.scale.setScalar(h)
      dummy.updateMatrix()
      grass.setMatrixAt(blades, dummy.matrix)
      grass.setColorAt(
        blades++,
        new T.Color().setHSL(0.14 + 0.09 * rand(), 0.28 + 0.18 * rand(), 0.25 + 0.24 * rand()),
      )
    }
    for (let i = 0; i < 760; i++) {
      const a = rand() * TAU,
        shoreline = i < 93
      const x = shoreline ? waterfall.x + Math.sin(a) * (5.63 + rand() * 1.9) : camp[0] - 50 + rand() * 100
      const z = shoreline ? waterfall.pool + Math.cos(a) * (4.6 + rand() * 1.25) : topStep - 12 + rand() * 40
      if (originalHeight(x, z)) continue
      const h = shoreline
        ? 0.1 + rand() ** 2 * 0.85
        : (0.036 + rand() ** 3 * 0.44) * (Math.abs(x - camp[0]) < 3.4 ? 0.24 : 1)
      dummy.position.set(x, -0.035, z)
      dummy.rotation.set(0, a, 0)
      dummy.scale.set(h * 1.38, h * (0.52 + rand() * 0.5), h)
      dummy.updateMatrix()
      stones.setMatrixAt(rocks, dummy.matrix)
      stones.setColorAt(rocks++, new T.Color(shoreline ? 0x7a7975 : 0x9f9179).multiplyScalar(0.44 + rand()))
      if (h > 0.14) shadow(x, z, h * 1.63)
    }
    this.stones = stones
    this.valleyStones = rocks
    // Loose chips along the tread edges are rooted to their real cells.
    for (let z = 0; z < D && rocks < 1760; z++)
      for (let x = 0; x < W && rocks < 1760; x++) {
        const d = pathDistance(x, z)
        if (d < 0.75 || d > 1.85 || rand() > 0.54) continue
        const y = originalHeight(x, z)
        // The rounded edge of a cliff can be below its nominal voxel top.
        // Place chips only on broad surfaces and embed their lower third.
        if (
          !y ||
          originalHeight(x - 1, z) < y ||
          originalHeight(x + 1, z) < y ||
          originalHeight(x, z - 1) < y ||
          originalHeight(x, z + 1) < y
        )
          continue
        const size = 0.085 + rand() ** 2 * 0.185
        const surface = pathCourse(x, z) === y ? pathGrade(x + 0.5, z + 0.5) : y
        dummy.position.set(x + 0.5, surface - size * 0.14, z + 0.5)
        dummy.rotation.set(0, rand() * TAU, 0)
        dummy.scale.set(size, size * 0.79, size * 1.18)
        dummy.updateMatrix()
        stones.setMatrixAt(rocks, dummy.matrix)
        const color = new T.Color(0xb9a083).multiplyScalar(0.6 + rand() * 0.55)
        stones.setColorAt(rocks, color)
        this.roots.push({
          tree: { x, y, z, h: 0, radius: 0, active: true, color, yaw: 0 },
          index: rocks++,
          parts: [stones],
        })
      }
    for (let i = 0; i < 325; i++) {
      const x = camp[0] + 9 + (rand() - 0.74) * 21,
        z = topStep + 3 + (rand() - 0.3) * 17
      if (originalHeight(x, z) || Math.abs(x - camp[0]) < 0.91) continue
      dummy.position.set(x, -0.021 + rand() * 0.005, z)
      dummy.scale.setScalar(0.09 + 0.18 * rand())
      dummy.rotation.set(0, rand() * TAU, 0)
      dummy.updateMatrix()
      litter.setMatrixAt(fallen, dummy.matrix)
      litter.setColorAt(fallen++, new T.Color(autumn[i % autumn.length]).multiplyScalar(0.4 + 0.5 * rand()))
    }
    // Broad-leaf brush on rock shelves and in the forest understorey.
    // Keep small tufts passable and remove their roots with their cells.
    const fernMap = canopyMap(true)
    const tufts = instances(
      new T.PlaneGeometry(1, 1).translate(0, 0.5, 0),
      new T.MeshLambertMaterial({ map: fernMap, side: T.DoubleSide, alphaTest: 0.38, emissive: 0x111107 }),
      23500,
    )
    const shrub = (x: number, y: number, z: number, size: number, slope: boolean) => {
      const colour = new T.Color().setHSL(0.145 + rand() * 0.115, 0.27 + rand() * 0.38, 0.2 + rand() * 0.18)
      if (rand() < 0.084) colour.set(0xb64b20)
      const rot = TAU * rand()
      for (let j = 0; j < 4; j++) {
        dummy.rotation.set(0.12 + rand() * 0.7, rot + j * 1.62, rand() * 0.38 - 0.19, 'YXZ')
        dummy.position.set(x, y - size * (slope ? 0.22 : 0.1), z)
        dummy.scale.set(size * (0.91 + 0.54 * rand()), size * (0.86 + 0.32 * rand()), size)
        dummy.updateMatrix()
        tufts.setMatrixAt(plants, dummy.matrix)
        tufts.setColorAt(plants, colour)
        if (slope)
          this.roots.push({
            tree: { x, y, z, h: 0, radius: 0, active: true, color: colour, yaw: 0 },
            index: plants,
            parts: [tufts],
          })
        plants++
      }
    }
    let plants = 0
    for (let i = 0; i < 9800 && plants < 23000; i++) {
      const x = Math.floor(rand() * (W + 166) - 83) + 0.5,
        z = Math.floor(rand() * (D + 166) - 83) + 0.5
      const y = originalHeight(x, z)
      if (y > 246 || path(x, y, z, 3) || (!y && Math.hypot(x - W / 2, z - D / 2) < W * 0.46)) continue
      if (noise(x / 13, z / 9) + 0.38 * noise(x / 2, z / 2) < -0.05) continue
      const scale = (y ? 0.63 : 0.54) + rand() ** 1.4 * (y ? 1.7 : 3.21)
      shrub(x, y, z, scale, !!y)
    }
    for (let i = 0; i < 280 && plants < 23496; i++) {
      const x = camp[0] - 22 + rand() * 44,
        z = topStep - 2 + rand() * 17
      if (
        originalHeight(x, z) ||
        Math.abs(x - camp[0]) < 4.1 + (z - topStep + 2) * 0.38 ||
        pathDistance(x, z) < 2.7
      )
        continue
      shrub(x, 0, z, 0.29 + rand() ** 1.45 * 1.17, false)
    }
    tufts.count = plants
    tufts.castShadow = true
    this.understory = [grass, tufts]
    grass.count = blades
    this.allStones = stones.count = rocks
    litter.count = fallen
    shade.count = shadows
    this.replant()
  }

  setUltra(enabled: boolean, closeTrees?: T.Group) {
    if (enabled === !!this.alpine) return
    if (enabled) {
      this.alpine = new AlpineForest(this.groves, this.a, this.understory, stoneMap(), closeTrees, this.mountain)
      this.ready = this.alpine.ready
      this.root.add(this.alpine.root)
    } else {
      this.alpine?.dispose()
      this.alpine = undefined
    }
    if (closeTrees) closeTrees.visible = !enabled
    for (const item of this.understory) item.visible = !enabled
    this.stones.count = enabled ? this.valleyStones : this.allStones
    this.stones.castShadow = enabled
    this.stones.boundingSphere = null
    for (const { trunks, foliage } of this.groves) trunks.visible = foliage.visible = !enabled
  }

  tick(t: number, eye: T.Vector3) {
    this.alpine?.tick(t, eye)
  }

  private register(p: Plant) {
    const reach = p.radius + 0.5
    for (let z = Math.floor((p.z - reach) / 8); z <= Math.floor((p.z + reach) / 8); z++)
      for (let x = Math.floor((p.x - reach) / 8); x <= Math.floor((p.x + reach) / 8); x++) {
        const key = x + 256 * z
        let bucket = this.cells.get(key)
        if (!bucket) this.cells.set(key, (bucket = []))
        bucket.push(p)
      }
  }

  blocked(x: number, y: number, z: number, radius: number, height: number) {
    const bucket = this.cells.get(Math.floor(x / 8) + 256 * Math.floor(z / 8))
    if (!bucket) return false
    for (const p of bucket) {
      if (!p.active || y >= p.y + p.h * 0.82 || y + height <= p.y) continue
      if ((x - p.x) ** 2 + (z - p.z) ** 2 < (radius + p.radius) ** 2) return true
    }
    return false
  }

  replant() {
    this.alpine?.invalidate()
    const hidden = new T.Matrix4().makeTranslation(0, -800, 0)
    this.roots = this.roots.filter(({ tree, index, parts }) => {
      const { x, y, z } = tree
      if (get(this.a, x, y - 1, z) && !get(this.a, x, y, z)) return true
      tree.active = false
      for (const mesh of parts) {
        mesh.setMatrixAt(index, hidden)
        mesh.instanceMatrix.needsUpdate = true
      }
      return false
    })
  }

  dispose() {
    this.alpine?.dispose()
    this.alpine = undefined
    this.groves.length = 0
    this.root.removeFromParent()
    const materials = new Set<T.MeshLambertMaterial | T.MeshBasicMaterial>()
    for (const item of this.root.children)
      if (item instanceof T.InstancedMesh) {
        materials.add(item.material)
        item.geometry.dispose()
        item.dispose()
      }
    for (const material of materials) {
      material.map?.dispose()
      material.dispose()
    }
    this.cells.clear()
    this.roots.length = 0
  }
}
