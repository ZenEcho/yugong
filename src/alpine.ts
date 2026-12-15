import * as T from 'three'
import { get, noise, originalHeight, pathCourse, pathDistance, pathGrade, W, D } from '../shared/terrain.ts'
import { alpineMaple, windsweptPine, canopyMap, foliageMap, foregroundStems } from './pine.ts'
import { CragFlora, type Anchor } from './crag-flora.ts'
import type { Mountain } from './mesh.ts'

const TAU = Math.PI * 2

function randomSource(seed: number) {
  return () => ((seed = (Math.imul(1664525, seed) + 1013904223) | 0) >>> 0) / 4294967296
}

// A single crooked shoot, with pairs of needles emerging in tufts at the
// ends of the secondary twigs. Leave sky between them at silhouette edges.
function needleSpray() {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = c.height = 1024
  const ctx = c.getContext('2d')!, rnd = randomSource(19513)
  ctx.lineCap = 'round'
  const line = (x: number, y: number, u: number, v: number, w: number, tint: string) => {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(u, v)
    ctx.lineWidth = w
    ctx.strokeStyle = tint
    ctx.stroke()
  }
  function bud(x: number, y: number, angle: number, size: number) {
    const light = 162 + rnd() * 51
    for (let i = 0; i < 24; i++) {
      const a = angle + (rnd() - 0.5) * 2.93
      const reach = size * (0.53 + rnd() * 0.71)
      const u = x + Math.sin(a) * reach, v = y - Math.cos(a) * reach
      const value = Math.floor(light + 58 * rnd())
      const tint = 'rgb(' + (value * 0.99) + ',' + value + ',' + (value * 0.88) + ')'
      line(x, y, u, v, 1.4 + rnd() * 2.8, tint)
      line(x, y, u + rnd() * 12 - 6, v - 9, 1.5, tint)
    }
  }
  let x = 512, y = 1024
  for (let i = 0; i < 14; i++) {
    const t = i / 14
    const u = 512 + Math.sin(t * 9) * 26, v = 956 - t * 828
    line(x, y, u, v, 17 - t * 13, '#b99170')
    x = u
    y = v
    const side = i % 2 ? 1 : -1
    const dx = (131 + rnd() * 223) * (1 - 0.58 * t) * side
    const dy = (116 + rnd() * 171) * (1 - 0.55 * t)
    const angle = Math.atan2(dx, dy)
    line(x, y, x + dx, y - dy, 8, '#af8862')
    for (let j = 0; j < 4; j++) {
      const f = 0.25 + j * 0.20
      const a = angle + (j % 2 === 0 ? 1 : -1) * (0.6 + rnd() * 0.7)
      const bx = x + dx * f, by = y - dy * f
      const tx = bx + Math.sin(a) * 51, ty = by - Math.cos(a) * 51
      line(bx, by, tx, ty, 5, '#c6a178')
      bud(tx, ty, a, 48 + rnd() * 51)
    }
    bud(x + dx, y - dy, angle, 99)
  }
  bud(x, y, 0, 116)
  return leafTexture(ctx)
}

function leafTexture(ctx: CanvasRenderingContext2D) {
  const c = ctx.canvas
  // Fill transparent texels with needle colour before averaging mip levels.
  // Otherwise every distant subpixel needle acquires a black fringe.
  const pixels = ctx.getImageData(0, 0, c.width, c.height)
  const rgba = pixels.data
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3]) continue
    rgba[i] = 213
    rgba[i + 1] = 217
    rgba[i + 2] = 190
  }
  const map = new T.DataTexture(new Uint8Array(rgba.buffer), c.width, c.height)
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.generateMipmaps = map.flipY = map.needsUpdate = true
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return map
}

// Feathered fronds and low broadleaf shoots share the same curved stem mesh.
// The cutout carries both the smaller blades and their branching veins.
function frondMap(fern: boolean) {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 384
  c.height = 1024
  const ctx = c.getContext('2d')!, rnd = randomSource(fern ? 3628 : 490)
  const x = c.width / 2
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(x - 5, c.height)
  ctx.lineTo(x - 1.5, 50)
  ctx.lineTo(x + 1.5, 50)
  ctx.lineTo(x + 5, c.height)
  ctx.fillStyle = '#d1cc88'
  ctx.fill()
  const count = fern ? 24 : 16
  for (let i = 0; i < count; i++) {
    const t = i / count
    for (const side of [-1, 1]) {
      const span = 0.4 + 0.55 * Math.sin(Math.PI * (0.27 + t * 0.7))
      const length = span * (149 + rnd() * 48)
      const width = (fern ? 11 : 21) * (0.71 + rnd() * 0.48)
      const bend = 0.16 + rnd() * 0.18
      ctx.save()
      ctx.translate(x, 876 - t * 798 - (side === 1 ? 18 : 0))
      ctx.rotate(side * (0.96 - 0.38 * t + 0.34 * rnd()))
      const y = (u: number) => -length * u
      const rib = (u: number) => side * length * u * u * bend
      const edge = (j: number) => width * (j % 2 ? 0.81 : 1) * Math.sin(Math.PI * j / 26) ** 0.67
      ctx.beginPath()
      for (let j = 0; j <= 26; j++) ctx.lineTo(rib(j / 26) + edge(j), y(j / 26))
      for (let j = 25; j >= 0; j--) ctx.lineTo(rib(j / 26) - edge(j), y(j / 26))
      const tone = 143 + rnd() * 58 + t * 36
      const fill = ctx.createLinearGradient(-width, 0, width, -length)
      fill.addColorStop(0, 'rgb(' + tone * 0.67 + ',' + tone * 0.8 + ',' + tone * 0.7 + ')')
      fill.addColorStop(1, 'rgb(' + tone * 1.07 + ',' + tone * 1.06 + ',' + tone * 0.96 + ')')
      ctx.fillStyle = fill
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.quadraticCurveTo(0, y(0.5), rib(1), y(1))
      for (let j = 4; j < 21; j += 4) {
        for (const k of [-1, 1]) {
          ctx.moveTo(rib(j / 26), y(j / 26))
          ctx.lineTo(rib((j + 3) / 26) + k * edge(j + 3), y((j + 3) / 26))
        }
      }
      ctx.lineWidth = fern ? 1.5 : 2.5
      ctx.strokeStyle = '#fff9c7a4'
      ctx.stroke()
      ctx.restore()
    }
  }
  return leafTexture(ctx)
}

// Wrap daylight across leaf clusters and transmit warm backlight through
// their underside. The incident light already includes the real shadow term.
const leafLight = T.ShaderChunk.lights_lambert_pars_fragment.replace(
  'vec3 irradiance = dotNL * directLight.color;',
  `
    float back = saturate(-dot(geometryNormal, directLight.direction));
    float towardSun = pow(saturate(-dot(geometryViewDir, directLight.direction)), 3.);
    vec3 wrap = vec3(.15 + .69 * dotNL) + vec3(1., .93, .52) * back * (.41 + .52 * towardSun);
    vec3 irradiance = wrap * directLight.color;
  `,
)

function foliage(map: T.Texture | null, clock: T.IUniform<number>) {
  const material = new T.MeshLambertMaterial({
    side: T.DoubleSide, vertexColors: true, map, alphaTest: 0.29,
  })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = clock
    shader.vertexShader = 'uniform float windTime;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      `
        #include <project_vertex>
        vec3 field = (vec4(mvPosition.xyz, 0.) * viewMatrix).xyz + cameraPosition;
        float pulse = sin(windTime * 1.64 + dot(field.xz, vec2(.61, .38))) +
                      .37 * sin(windTime * 3.73 + dot(field, vec3(.63, 2.3, .44)));
        float flutter = .026 * pulse * uv.y * uv.y;
        mvPosition.xyz += mat3(viewMatrix) * vec3(flutter, -.36 * flutter, .42 * flutter);
        gl_Position = projectionMatrix * mvPosition;
      `,
    )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_lambert_pars_fragment>', leafLight)
      .replace('#include <lights_fragment_end>', `
        irradiance = irradiance * 1.33 + vec3(.14, .16, .18);
        #include <lights_fragment_end>
      `)
  }
  material.customProgramCacheKey = () => 'alpine-foliage'
  return material
}

type Instance = { matrix: T.Matrix4; color: T.Color }
export type Grove = {
  trees: { active: boolean }[]
  trunks: T.InstancedMesh
  foliage: T.InstancedMesh
}

// Only rebuild the compact instance lists after a cut or a few metres of
// travel. Near and far batches share the original collision tree's lifetime.
export class AlpineForest {
  readonly root = new T.Group()
  readonly ready: Promise<void>
  private readonly time = { value: 0 }
  private readonly previous = new T.Vector3(Infinity, Infinity, Infinity)
  private readonly batches: T.InstancedMesh[] = []
  private readonly updates: ((eye: T.Vector3) => void)[] = []
  private readonly crags?: CragFlora

  constructor(groves: Grove[], cells: Uint8Array, understory: T.InstancedMesh[], grit: T.Texture,
    closeTrees?: T.Group, mountain?: Mountain) {
    this.root.name = '山野林丛'
    const manager = new T.LoadingManager()
    const loader = new T.TextureLoader(manager).setPath('/materials/conifer/')
    this.ready = new Promise(resolve => {
      if (typeof document === 'undefined') resolve()
      else manager.onLoad = resolve
    })
    const texture = (key: string, sprig = false) => {
      if (typeof document === 'undefined') return null
      const map = loader.load(key + '.jpg')
      if (key.includes('_diff_')) map.colorSpace = T.SRGBColorSpace
      if (sprig) {
        // The broad five-way spray is just below the centre of the atlas.
        map.offset.set(0.306, 0.218)
        map.repeat.set(0.341, 0.383)
      } else map.wrapS = map.wrapT = T.RepeatWrapping
      map.anisotropy = 4
      return map
    }
    const wood = new T.MeshStandardMaterial({
      map: texture('pine_bark_diff_1k'), normalMap: texture('pine_bark_nor_gl_1k'),
      normalScale: new T.Vector2(1.16, 1.16), roughness: 0.87, vertexColors: true, side: T.DoubleSide,
    })
    wood.color.setRGB(4.32, 6.83, 11.65)
    const pine = foliage(needleSpray(), this.time)
    const shoots = foliage(texture('fir_tree_01_twig_diff_2k', true), this.time)
    shoots.alphaMap = texture('fir_tree_01_twig_alpha_2k', true)
    shoots.normalMap = texture('fir_tree_01_twig_nor_gl_2k', true)
    shoots.normalScale.setScalar(0.58)
    shoots.alphaTest = 0.19
    shoots.color.setRGB(7.0, 6.6, 13.7)
    const maple = foliage(canopyMap(true), this.time)
    const crags = this.crags = mountain && new CragFlora(mountain)
    if (closeTrees) {
      // Retain the individually modelled maple beside the gateway.
      const gateway = closeTrees.children[foregroundStems.findIndex(tree => tree.maple)].clone()
      const [trunk, leaves] = gateway.children as T.Mesh[]
      trunk.material = wood
      leaves.material = foliage(foliageMap(true), this.time)
      this.root.add(gateway)
    }
    groves.forEach(({ trees, trunks, foliage: crowns }, species) => {
      const entries = trees.map((tree, i) => {
        const matrix = new T.Matrix4(), color = new T.Color()
        trunks.getMatrixAt(i, matrix)
        crowns.getColorAt(i, color)
        if (species < 2) {
          color.lerp(new T.Color(0x607957), 0.38)
          // Grow out towards open air before turning up to the sky.
          const pos = new T.Vector3().setFromMatrixPosition(matrix)
          const dx = originalHeight(pos.x - 2, pos.z) - originalHeight(pos.x + 2, pos.z)
          const dz = originalHeight(pos.x, pos.z - 2) - originalHeight(pos.x, pos.z + 2)
          if (pos.y > 0 && dx * dx + dz * dz > 1) {
            const size = new T.Vector3().setFromMatrixScale(matrix)
            matrix.makeRotationY(Math.atan2(-dz, dx) + 0.42 * Math.sin(i * 17)).scale(size).setPosition(pos)
          }
        }
        else color.lerp(new T.Color(0x9e511f), 0.43)
        const root = crags?.register(matrix)
        if (root) matrix.elements[13] -= 0.16
        return { matrix, color, tree, root }
      })
      if (species < 2 && closeTrees) {
        const { x, z, height, mirrored } = foregroundStems[species]
        const matrix = new T.Matrix4().makeRotationY(mirrored ? Math.PI : 0)
        matrix.scale(new T.Vector3(height, height, height)).setPosition(x, 0, z)
        entries.push({ matrix, color: new T.Color(0x647a51), tree: { active: true }, root: undefined })
      }
      const count = entries.length
      const make = (level: number) => {
        const seed = 293 + species * 491
        const [stems, sprays] = species < 2 ? windsweptPine(seed, level) : alpineMaple(seed, !!level)
        const trunk = this.batch(stems, wood, count)
        const leaves = this.batch(sprays, species < 2 ? (level ? shoots : pine) : maple, count)
        return ({ matrix, color, root }: Instance & { root?: Anchor }, eye: T.Vector3) => {
          leaves.setColorAt(leaves.count, color)
          if (crags) {
            crags.bind(trunk, matrix, root, eye)
            crags.bind(leaves, matrix, root, eye)
          } else {
            trunk.setMatrixAt(trunk.count++, matrix)
            leaves.setMatrixAt(leaves.count++, matrix)
          }
        }
      }
      const mid = make(1), far = make(0), near = species < 2 ? make(2) : mid
      const pos = new T.Vector3()
      this.updates.push((eye) => {
        for (const entry of entries) {
          if (!entry.tree.active) continue
          pos.setFromMatrixPosition(entry.matrix)
          const distance = pos.distanceToSquared(eye)
          if (distance < 37 ** 2) near(entry, eye)
          else if (distance < 82 ** 2) mid(entry, eye)
          else far(entry, eye)
        }
      })
    })
    this.verges(cells, grit)
    const grass = foliage(null, this.time)
    grass.color.setRGB(0.37, 0.46, 0.43)
    const bush = foliage(canopyMap(true), this.time)
    bush.color.setRGB(0.44, 0.53, 0.54)
    this.undergrowth(understory[0], herb(15), grass, 52)
    this.undergrowth(understory[1], brush(), bush, 130)
    if (crags) {
      const pines = [2400, 800, 210].map((capacity, level) => {
        const [stems, sprays] = windsweptPine(2083, level)
        const trunk = this.batch(stems, wood, capacity)
        const leaves = this.batch(sprays, level ? shoots : pine, capacity)
        trunk.name = '崖松'
        leaves.name = '崖松松冠'
        return { trunk, leaves }
      })
      const bushes = this.batch(juniper(), shoots, 26000)
      const trailing = this.batch(rosette(true), foliage(frondMap(true), this.time), 24000)
      bushes.name = '石隙灌木'
      trailing.name = '崖壁垂蕨'
      const plant = new T.Object3D()
      this.updates.unshift((eye) => {
        for (const colony of crags.colonies(eye)) {
          const { point, normal, height, color, roll, pine } = colony
          const azimuth = Math.atan2(-normal.z, normal.x)
          const slope = 1 - Math.max(0, normal.y)
          const vine = slope > 0.56 && roll < -0.47
          plant.position.copy(point).addScaledVector(normal, -Math.min(0.29, 0.16 * height))
          plant.rotation.set(0, azimuth + 0.35 * roll, pine ? -0.34 * slope : vine ? -1.54 - 0.58 * slope : -0.93 * slope, 'YXZ')
          plant.scale.setScalar(height)
          if (!pine) plant.scale.set(1.42 * height, height, 1.32 * height)
          plant.updateMatrix()
          const d = point.distanceToSquared(eye)
          const tree = pines[d < 26 ** 2 ? 2 : d < 78 ** 2 ? 1 : 0]
          const leaves = pine ? tree.leaves : vine ? trailing : bushes
          if (leaves.count === leaves.instanceMatrix.count) continue
          leaves.setColorAt(leaves.count, color)
          crags.bind(leaves, plant.matrix, colony, eye)
          if (pine) crags.bind(tree.trunk, plant.matrix, colony, eye)
        }
      })
    }
  }

  private batch(geometry: T.BufferGeometry, material: T.Material, count: number) {
    const mesh = new T.InstancedMesh(geometry, material, count)
    mesh.castShadow = mesh.receiveShadow = true
    mesh.count = 0
    this.batches.push(mesh)
    this.root.add(mesh)
    return mesh
  }

  invalidate() {
    this.previous.set(Infinity, Infinity, Infinity)
  }

  tick(t: number, eye: T.Vector3) {
    this.time.value = t
    if (eye.distanceToSquared(this.previous) < 3 ** 2) {
      this.crags?.follow(eye)
      return
    }
    this.previous.copy(eye)
    for (const mesh of this.batches) mesh.count = 0
    for (const update of this.updates) update(eye)
    for (const mesh of this.batches) {
      mesh.visible = !!mesh.count
      if (!mesh.count) continue
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16)
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.computeBoundingSphere()
    }
  }

  dispose() {
    this.root.removeFromParent()
    const materials = new Set<T.MeshLambertMaterial | T.MeshStandardMaterial>()
    this.root.traverse((item) => {
      if (item instanceof T.Mesh) materials.add(item.material)
    })
    for (const mesh of this.batches) {
      mesh.geometry.dispose()
      mesh.dispose()
    }
    for (const material of materials) {
      material.map?.dispose()
      material.normalMap?.dispose()
      material.alphaMap?.dispose()
      material.dispose()
    }
  }

  // Keep the original roots as the authoritative list after excavation.
  // A small dense batch around the player avoids drawing every blade.
  private undergrowth(source: T.InstancedMesh, geometry: T.BufferGeometry, material: T.Material, range: number) {
    const mesh = this.batch(geometry, material, source.count)
    const matrix = new T.Matrix4(), color = new T.Color(), point = new T.Vector3()
    this.updates.push((eye) => {
      for (let i = 0; i < source.count; i++) {
        point.fromArray(source.instanceMatrix.array, i * 16 + 12)
        if (this.crags && point.y > 0) continue
        if (point.distanceToSquared(eye) > range * range) continue
        source.getMatrixAt(i, matrix)
        source.getColorAt(i, color)
        mesh.setColorAt(mesh.count, color)
        mesh.setMatrixAt(mesh.count++, matrix)
      }
    })
  }

  private verges(cells: Uint8Array, grit: T.Texture) {
    const dummy = new T.Object3D()
    type Sprig = Instance & { x: number; y: number; z: number }
    const sedge: Sprig[] = [], ferns: Sprig[] = [], chips: Sprig[] = [], rosettes: Sprig[] = []
    for (let z = 1; z < D - 1; z++)
      for (let x = 1; x < W - 1; x++) {
        const d = pathDistance(x, z)
        if (d > (this.crags ? 3.8 : 5.4)) continue
        const bed = pathCourse(x, z), y = bed || originalHeight(x, z)
        if (!y || !supported(cells, x, y, z)) continue
        if (!bed && (y > 272 || Math.abs(pathGrade(x + 0.5, z + 0.5) - y) > 4.5)) continue
        const rnd = randomSource(Math.imul(x + W * z, 1640531527))
        const cover = noise(x * 0.24, z * 0.19) + 0.58 * noise(x * 0.63, z * 0.72)
        const soil = noise(x * 0.11, z * 0.12) + 0.38 * noise(x * 0.59, z * 0.28)
        const u0 = x + 0.32 + rnd() * 0.36, v0 = z + 0.32 + rnd() * 0.36
        const place = (group: Sprig[], size: number, tint: number, spread = 0.55) => {
          const drift = bed ? spread : 0.27
          const u = u0 + (rnd() - 0.5) * drift, v = v0 + (rnd() - 0.5) * drift
          const rock = group === chips
          const surface = bed ? pathGrade(u, v) - (rock ? 0.019 : 0.068) : y - 0.27
          dummy.position.set(u, surface, v)
          dummy.rotation.set(rock ? rnd() * 0.66 : 0, rnd() * TAU, rock ? rnd() * 0.45 : 0)
          dummy.scale.set(size * (0.8 + rnd() * 0.51), size * (rock ? 0.48 : 1), size * (0.72 + rnd() * 0.24))
          dummy.updateMatrix()
          const color = new T.Color(tint).multiplyScalar(0.7 + 0.61 * rnd())
          group.push({ x, y, z, matrix: dummy.matrix.clone(), color })
        }
        // The rock shelves grow deeper-rooted plants with drooping fronds.
        // The shorter grasses spread towards the path in irregular patches.
        if (!bed) {
          if (cover + 0.53 * rnd() < -0.13 || rnd() < (y - 212) / 75) continue
          const n = 1 + Math.floor((cover + 0.68) * 2.4)
          for (let i = 0; i < n; i++)
            place(rosettes, 0.55 + rnd() * 0.53, soil < -0.4 ? 0x94815a : 0x6d824f)
          if (rnd() < 0.63) place(ferns, 0.73 + rnd() * 0.48, 0x799253)
          continue
        }
        if (d > 0.95 + rnd() * 0.31 && y < 312 && cover > -0.57 && rnd() > (y - 209) / 129) {
          const n = 2 + Math.floor(3.7 * (cover + 0.57) + rnd() * 2)
          const high = rnd() < 0.42
          for (let i = 0; i < n; i++) {
            const dry = soil + (rnd() - 0.5) * 0.79 < -0.31
            const height = (0.16 + (high ? 0.58 : 0.29) * rnd() ** 1.41) * (1 + cover * 0.27)
            place(sedge, height, dry ? 0xb59752 : 0x839341)
          }
          if (y < 269 && d > 1.14) {
            const cluster = 1 + Math.floor(3.4 * rnd() ** 1.5)
            for (let i = 0; i < cluster; i++)
              place(rosettes, 0.23 + rnd() * 0.49, soil < -0.55 ? 0x99824b : 0x6a804a)
            if (rnd() < 0.62 + 0.29 * soil) place(ferns, 0.49 + rnd() * 0.49, 0x799851)
          }
        }
        // Bands of talus break into a few scattered flakes on the tread.
        if (d < 0.8 ? rnd() < 0.81 : rnd() < 0.22 + cover * 0.24) continue
        const count = d < 0.8 ? 1 : 3 + Math.floor(rnd() * 8)
        for (let i = 0; i < count; i++) {
          const size = 0.035 + (d < 0.8 ? 0.031 : i === 0 ? 0.18 : 0.09) * rnd() ** 1.47
          place(chips, size, rnd() < 0.38 ? 0xbba486 : 0x978e80, i === 0 ? 0.12 : 0.61)
        }
      }
    const scatter = (name: string, sites: Sprig[], geometry: T.BufferGeometry, mat: T.Material) => {
      const mesh = this.batch(geometry, mat, sites.length)
      mesh.name = name
      const range = sites === chips ? 26 : 36
      const point = new T.Vector3()
      this.updates.push((eye) => {
        for (const { x, y, z, color, matrix } of sites) {
          if (point.set(x, y, z).distanceToSquared(eye) > range ** 2) continue
          if (!supported(cells, x, y, z)) continue
          mesh.setColorAt(mesh.count, color)
          mesh.setMatrixAt(mesh.count++, matrix)
        }
      })
    }
    const green = foliage(null, this.time)
    scatter('山道茅草', sedge, herb(19), green)
    scatter('石缝蕨丛', ferns, rosette(true), foliage(frondMap(true), this.time))
    scatter('岩台地被', rosettes, rosette(false), foliage(frondMap(false), this.time))
    scatter('山道岩屑', chips, shale(), new T.MeshLambertMaterial({
      vertexColors: true, map: grit, bumpMap: grit, bumpScale: 0.011,
    }))
  }
}

// A convex lip rounds inwards at the edge of a step. Even a surviving
// voxel loses its grass when a neighbour supporting the shoulder is dug out.
function supported(cells: Uint8Array, x: number, y: number, z: number) {
  if (!get(cells, x, y - 1, z) || get(cells, x, y, z)) return false
  const support = (u: number, v: number) =>
    get(cells, u, y - 1, v) || (pathCourse(u, v) === y - 1 && get(cells, u, y - 2, v))
  return support(x - 1, z) && support(x + 1, z) && support(x, z - 1) && support(x, z + 1)
}

function shale() {
  const g = new T.IcosahedronGeometry(1, 2), position = g.getAttribute('position')
  const colors = []
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i)
    const relief = noise(4 * x - y, 3.5 * z + y)
    position.setXYZ(i, x * (1 + relief * 0.28), y + relief * 0.31, z * (0.8 - 0.19 * relief) + 0.18 * y)
    const shade = Math.max(0.11, 0.56 + 0.49 * y + 0.72 * relief)
    colors.push(shade, shade, shade * 0.97)
  }
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.computeVertexNormals()
  return g
}

function brush() {
  const pos: number[] = [], colors: number[] = [], uv: number[] = [], faces: number[] = []
  const rnd = randomSource(1534)
  for (let j = 0; j < 9; j++) {
    const az = j * 2.4
    const dx = Math.cos(az), dz = Math.sin(az)
    const k = pos.length / 3
    const span = 0.29 + rnd() * 0.16
    const radius = 0.03 + j * 0.041, height = 1 - radius + rnd() * 0.14
    for (let v = 0; v <= 2; v++) {
      const r = radius * v * 0.5, y = height * v * 0.5 + 0.07 * (v % 2)
      const light = 0.23 + v * 0.48
      for (const side of [-1, 1]) {
        pos.push(dx * r - dz * span * side, y + 0.05 * side * v, dz * r + dx * span * side)
        colors.push(light, light, light * 0.87)
        uv.push((side + 1) * 0.5, v * 0.5)
      }
    }
    faces.push(k, k + 1, k + 2, k + 2, k + 1, k + 3, k + 2, k + 3, k + 4, k + 4, k + 3, k + 5)
  }
  return plantMesh(pos, colors, uv, faces)
}

// A woody mat fans out of one fissure. Each runner bends under its own
// weight, then sends short sprays upwards and out to either side.
function juniper() {
  const pos: number[] = [], colors: number[] = [], uv: number[] = [], faces: number[] = []
  const rnd = randomSource(437)
  const spray = (a: T.Vector3, b: T.Vector3, azimuth: number, width: number, shade: number) => {
    const side = new T.Vector3(-Math.sin(azimuth), rnd() - 0.5, Math.cos(azimuth)).normalize()
    const first = pos.length / 3
    for (const p of [a, b]) {
      for (const sign of [-1, 1]) {
        const edge = p.clone().addScaledVector(side, sign * width)
        const k = shade * (p === b ? 1.17 : 0.54)
        pos.push(edge.x, edge.y, edge.z)
        uv.push(sign > 0 ? 1 : 0, p === b ? 1 : 0)
        colors.push(k * 1.03, k, k * 1.37)
      }
    }
    faces.push(first, first + 1, first + 3, first, first + 3, first + 2)
  }
  for (let i = 0; i < 12; i++) {
    const incline = i / 12, az = i * 2.4 + 0.48 * rnd()
    const span = 0.13 + (0.53 + 0.35 * rnd()) * incline
    const height = 0.41 + 0.29 * rnd() - 0.36 * incline
    const color = (0.77 + 0.41 * rnd()) * (1 - 0.3 * incline)
    let p = new T.Vector3()
    for (let j = 1; j <= 3; j++) {
      const t = j / 3
      const q = new T.Vector3(Math.cos(az) * t * span,
        height * t + 0.15 * Math.sin(t * Math.PI), Math.sin(az) * t * span)
      spray(p, q, az, 0.13, color * (0.33 + 0.47 * t))
      for (const side of [-1, 1]) {
        const a = az + side * (0.43 + rnd() * 1.13)
        const size = 0.19 + rnd() * 0.17
        const tip = new T.Vector3(Math.cos(a), 0.08 + rnd(), Math.sin(a)).normalize().multiplyScalar(size).add(q)
        spray(q, tip, a, size * 0.49, color * (0.57 + t * 0.56))
      }
      p = q
    }
  }
  return plantMesh(pos, colors, uv, faces)
}

// Broad, folded leaves catch a thin glint along the rib. The outer leaves
// arch over the ledge while the youngest ones stand almost straight up.
function rosette(fern: boolean) {
  const pos: number[] = [], colors: number[] = [], uv: number[] = [], faces: number[] = []
  const rnd = randomSource(729)
  const count = fern ? 10 : 14
  for (let i = 0; i < count; i++) {
    const a = i * 2.4 + 0.43 * rnd(), dx = Math.cos(a), dz = Math.sin(a)
    const b = i / count, spread = 0.22 + b * (0.41 + rnd() * 0.37)
    const length = (fern ? 0.66 : 0.47) + 0.37 * rnd()
    const width = (fern ? 0.098 : 0.083) + rnd() * 0.079
    const twist = (rnd() - 0.5) * 0.13
    for (let j = 0; j < 5; j++) {
      const t = j * 0.25
      const span = width * (0.61 + Math.sin(Math.PI * t) * 0.46)
      const r = spread * t ** 1.52
      const y = length * t + 0.065 * Math.sin(Math.PI * t) - (0.08 + b * 0.61) * t ** 3
      for (const side of [-1, 0, 1]) {
        const k = pos.length / 3
        const edge = side * span
        pos.push(dx * r - dz * edge, y + 0.22 * Math.abs(edge) + twist * side * t * (1 - t), dz * r + dx * edge)
        const value = (0.16 + 1.04 * t) * (1 - 0.23 * b) * (side ? 1 : 1.26)
        colors.push(value * (0.62 + 0.57 * t), value, value * 0.76)
        uv.push((side + 1) * 0.5, t)
        if (j && side > -1) faces.push(k - 4, k - 3, k, k - 4, k, k - 1)
      }
    }
  }
  return plantMesh(pos, colors, uv, faces)
}

function herb(count: number) {
  const pos: number[] = [], colors: number[] = [], uv: number[] = [], faces: number[] = []
  const rnd = randomSource(491)
  for (let i = 0; i < count; i++) {
    const a = i * 2.4 + 0.45 * rnd(), dx = Math.cos(a), dz = Math.sin(a)
    const bend = 0.16 + rnd() * 0.55
    const h = 0.63 + rnd() * 0.54
    const base = rnd() * 0.18
    const width = 0.011 + rnd() * 0.014
    const light = 0.78 + rnd() * 0.55
    const vertex = (t: number, side: number) => {
      const radius = base + bend * t ** 1.4
      const y = h * t * (1 - t * bend * 0.44)
      pos.push(dx * radius - dz * side, y, dz * radius + dx * side)
      const k = light * (0.12 + t * 1.25)
      colors.push(k * (0.63 + 0.54 * t), k, k * 0.72)
      uv.push(0, t)
    }
    for (let j = 0; j <= 4; j++) {
      const t = j / 4, k = pos.length / 3
      const r = width * (1 - t * 0.96)
      vertex(t, -r)
      vertex(t, r)
      if (j) faces.push(k - 2, k - 1, k, k, k - 1, k + 1)
    }
  }
  return plantMesh(pos, colors, uv, faces)
}

function plantMesh(pos: number[], colors: number[], uv: number[], faces: number[]) {
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setIndex(faces)
  geometry.computeVertexNormals()
  return geometry
}
