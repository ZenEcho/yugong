import * as T from 'three'
import { waterfall, topStep } from '../shared/world.ts'
import { get, noise, xyz } from '../shared/terrain.ts'
import { faultBlend } from './geology.ts'
import type { Mountain } from './mesh.ts'
import type { Skylight } from './skylight.ts'
import { cinematic, type Quality } from './quality.ts'

const assets = ['mountainside', 'coastal_cliff_02', 'boulder_01']
const { smoothstep } = T.MathUtils
const normal = new T.Vector3(), cross = new T.Vector3(), rise = new T.Vector3()
const north = new T.Vector3(0, 0, 1), up = new T.Vector3(0, 1, 0)
const transform = new T.Matrix4(), orient = new T.Matrix4(), rotation = new T.Matrix4()
const p = new T.Vector3(), size = new T.Vector3(), tint = new T.Color()

interface Anchor {
  point: T.Vector3
  offset: T.Vector3
  transform: T.Matrix4
  width: number
  tone: number
  kind: number
}

// Randomness depends on the undeformed cell, not triangle order or the
// number of previous edits in this room. Each chunk owns its low borders.
function seedAt(x: number, y: number, z: number) {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  return Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0
}

function anchors(g: T.BufferGeometry, sky: Skylight, terrain: Uint8Array) {
  const { position, wear, bedding, fault, normal: base } = g.attributes
  const result: Anchor[] = []
  for (let i = 0; i < position.count; i++) {
    if (wear.getX(i)) continue
    p.fromBufferAttribute(position, i)
    const x = Math.round(p.x), y = Math.round(p.y), z = Math.round(p.z)
    if (y < 2 || y % 32 === 0 || x % 32 === 0 || z % 32 === 0) continue
    let seed = seedAt(x, y, z)
    if (seed % 1000 >= 36) continue
    const rnd = () => ((seed = Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
    normal.fromBufferAttribute(bedding, i).lerp(cross.fromBufferAttribute(base, i), .73).normalize()
    if (normal.y < -.28 || sky.surface(x + normal.x * 3, z + normal.z * 3) > y + 3) continue
    if (z > topStep - 10 && Math.abs(x - 160) < 15 && y < 16) continue
    if (Math.abs(x - waterfall.x) < 6 && z > waterfall.back && y < waterfall.head + 4) continue
    const vein = noise(x * .064 + .035 * y, z * .057 - .025 * y)
    const slab = normal.y < .78 && y > 9 && rnd() < .39 + vein * .27
    if (!slab && (normal.y < .4 || rnd() > .53 + .32 * vein)) continue
    const kind = slab ? (rnd() < .28 ? 1 : 0) : 2
    const width = slab ? (5.3 + 9 * rnd()) * (kind === 1 ? 1.2 : 1) : .34 + rnd() ** 2 * 1.84
    if (slab) {
      cross.crossVectors(up, normal).normalize()
      rise.crossVectors(normal, cross)
      orient.makeBasis(cross, rise, normal)
      orient.multiply(rotation.makeRotationZ(-.11 + .22 * (rnd() - .5) + .26 * vein))
      size.set(width, width * (kind === 1 ? .43 : .89) * (.83 + rnd() * .43), width * (.36 + rnd() * .24))
      // Require a solid root beneath the footprint, particularly at ridges,
      // excavated cavities and the exposed ends of thin stone spires.
      let support = 0
      for (let j = 0; j < 8; j++) {
        const angle = Math.PI * j / 4
        const v = new T.Vector3(.38 * size.x * Math.cos(angle), .38 * size.y * Math.sin(angle), -.147 * width)
          .applyMatrix4(orient).add(p)
        if (get(terrain, v.x, v.y, v.z)) support++
      }
      if (support < 7) continue
    } else {
      cross.crossVectors(normal.y > .95 ? north : up, normal).normalize()
      rise.crossVectors(cross, normal)
      orient.makeBasis(cross, normal, rise).multiply(rotation.makeRotationY(rnd() * 6.283))
      size.set(width * (.6 + .47 * rnd()), width * (.51 + .38 * rnd()), width)
    }
    result.push({
      point: p.clone(), offset: new T.Vector3().fromBufferAttribute(fault, i),
      transform: orient.clone().scale(size), width, tone: (1.04 + rnd() * .28) * (1 + vein * .22), kind,
    })
  }
  return result
}

type Batch = T.InstancedMesh<T.BufferGeometry, T.MeshStandardMaterial>
async function scan(id: string) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  const { scene } = await new GLTFLoader().loadAsync('/materials/geology/' + id + '.glb')
  return scene.children.map((obj) => {
    const { geometry, material } = obj as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>
    material.aoMapIntensity = .86
    material.side = T.DoubleSide
    material.normalScale.setScalar(.94)
    material.metalnessMap = null
    material.map!.anisotropy = 8
    material.shadowSide = T.FrontSide
    material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
        #include <map_fragment>
        float stone = dot(diffuseColor.rgb,vec3(.24,.66,.1));
        diffuseColor.rgb = mix(vec3(stone),diffuseColor.rgb,.39) * vec3(.93,.99,1.06);
      `)
    }
    const mesh = new T.InstancedMesh(geometry, material, 4096)
    mesh.name = id + '/' + obj.name
    mesh.castShadow = mesh.receiveShadow = true
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.count = 0
    mesh.visible = false
    return mesh
  })
}
function release(batches: Batch[]) {
  const materials = new Set<T.MeshStandardMaterial>()
  const textures = new Set<T.Texture>()
  for (const mesh of batches) {
    mesh.removeFromParent()
    mesh.dispose()
    mesh.geometry.dispose()
    materials.add(mesh.material)
  }
  for (const m of materials) {
    for (const t of [m.map, m.normalMap, m.roughnessMap, m.aoMap]) if (t) textures.add(t)
    m.dispose()
  }
  for (const t of textures) {
    t.dispose()
    if (t.image instanceof ImageBitmap) t.image.close()
  }
}

// A detached scan is never authoritative. Large formations recede into the
// continuous rock before it comes within reach. A cut replaces its owning
// chunk and immediately drops the attached formations along with it.
export class Outcrops {
  ready = Promise.resolve()
  private loaded: Batch[][] = []
  private cache = new WeakMap<T.BufferGeometry, Anchor[]>()
  private previous = new T.Vector3(Infinity, 0, 0)
  private shadowEye = new T.Vector3(Infinity, 0, 0)
  private revision = 0
  private enabled = false
  private detail = 1

  configure(quality: Quality, scene: T.Scene, sky: Skylight) {
    const enabled = cinematic(quality)
    this.detail = quality === 'extreme' ? 1.7 : 1
    this.invalidate()
    if (enabled === this.enabled) return
    this.enabled = enabled
    if (!enabled) return this.dispose()
    const revision = ++this.revision
    this.ready = Promise.all(assets.map(async (id, i) => {
      try {
        const meshes = await scan(id)
        if (revision !== this.revision) return release(meshes)
        this.loaded[i] = meshes
        for (const mesh of meshes) {
          sky.apply(mesh)
          scene.add(mesh)
        }
        this.invalidate()
      } catch (error) {
        console.warn('岩石模型加载失败', id, error)
      }
    })).then(() => undefined)
  }

  invalidate(mountain?: Mountain, patch?: Uint32Array) {
    this.previous.x = Infinity
    this.shadowEye.x = Infinity
    if (!this.enabled || !patch?.length || !mountain) return
    // A support probe can reach across a chunk boundary even when the
    // anchor itself is in a chunk unaffected by the mesh rebuild.
    const bounds = new T.Box3()
    for (const edit of patch) bounds.expandByPoint(p.fromArray(xyz(edit >>> 3)))
    bounds.expandByScalar(11)
    for (const [, base] of mountain.bases()) {
      if (bounds.intersectsSphere(base.boundingSphere!)) this.cache.delete(base)
    }
  }

  update(mountain: Mountain, sky: Skylight, farShadow: T.DirectionalLightShadow) {
    const eye = mountain.eye
    if (!this.enabled || !this.loaded.length || this.previous.distanceToSquared(eye) < .04) return false
    this.previous.copy(eye)
    if (this.shadowEye.distanceToSquared(eye) > 36) {
      farShadow.needsUpdate = true
      this.shadowEye.copy(eye)
    }
    const all = this.loaded.flat()
    for (const m of all) m.count = 0
    for (const [, base] of mountain.bases()) {
      if (base.boundingSphere!.distanceToPoint(eye) > 285) continue
      let group = this.cache.get(base)
      if (!group) {
        group = anchors(base, sky, mountain.visible)
        this.cache.set(base, group)
      }
      for (const a of group) {
        const d = a.point.distanceTo(eye)
        const loose = a.kind === 2
        const scale = loose ? smoothstep(d, a.width * 1.1, 6 + a.width * 2) :
          smoothstep(d, 12 + a.width * .5, 22 + a.width)
        const fade = scale * (1 - smoothstep(d / a.width, 35, 64)) * (1 - smoothstep(d, 235, 285))
        if (fade <= .025) continue
        const screenDistance = d / (a.width * this.detail)
        const lod = screenDistance < 4 ? 0 : screenDistance < 10 ? 1 : 2
        const mesh = this.loaded[a.kind]?.[lod]
        if (!mesh || mesh.count === mesh.instanceMatrix.count) continue
        p.copy(a.point).addScaledVector(a.offset, faultBlend(d))
        transform.copy(a.transform).scale(size.setScalar(fade)).setPosition(p)
        mesh.setMatrixAt(mesh.count, transform)
        mesh.setColorAt(mesh.count++, tint.setScalar(a.tone))
      }
    }
    for (const mesh of all) {
      mesh.visible = mesh.count > 0
      if (!mesh.visible) continue
      mesh.instanceMatrix.needsUpdate = true
      mesh.instanceColor!.needsUpdate = true
      mesh.computeBoundingSphere()
    }
    return true
  }

  dispose() {
    this.revision++
    release(this.loaded.flat())
    this.loaded = []
    this.cache = new WeakMap()
    this.enabled = false
    this.invalidate()
  }
}
