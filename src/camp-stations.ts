import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { stations } from '../shared/world.ts'
import { rackTool } from './handcraft.ts'
import { Batch, lantern, plaque, roof, surfaceMaterial } from './ruins.ts'

const cedar = 0xbb8051, oak = 0x875532, timber = 0x552d20
const vermilion = 0x932f1b, jade = 0x29665c, ink = 0x123134
const brass = 0xc49b52, iron = 0x574938, slate = 0x494c49, granite = 0x817c6c

function pavilion(g: T.Group, b: Batch, lit: Batch, name: string, paint: number) {
  b.block(slate, 0, 0.015, 0, 3.34, 0.16, 1.45)
  for (let i = -2; i <= 2; i++) b.block(granite, i * 0.65, 0.125, 0, 0.646, 0.086, 1.37)
  for (const s of [-1, 1]) {
    const x = s * 1.435
    for (const z of [-0.465, 0.465]) {
      b.block(slate, x, 0.23, z, 0.354, 0.16, 0.354)
      b.block(granite, x, 0.337, z, 0.292, 0.076, 0.292)
      b.post(paint, x, 1.509, z, 0.179, 2.32)
      b.post(iron, x, 0.47, z, 0.201, 0.19)
      for (const y of [0.39, 0.55, 2.23, 2.396]) b.post(brass, x, y, z, 0.212, 0.029)
      b.block(timber, x, 2.476, z, 0.31, 0.11, 0.31)
      b.block(paint, x, 2.57, z, 0.47, 0.098, 0.373)
      b.box(brass, x, 2.633, z, 0.505, 0.031, 0.406)
      b.beam(oak, [x, 2.12, z], [s * 0.92, 2.63, z], 0.095)
    }
    b.box(oak, x, 2.689, 0, 0.18, 0.119, 1.69)
    b.box(paint, 0, 2.712, s * 0.565, 3.46, 0.17, 0.19)
    b.box(brass, 0, 2.658, s * 0.661, 3.475, 0.024, 0.021)
    b.post(iron, x, 2.55, 0.77, 0.022, 0.28)
    lantern(b, lit, x, 2.24, 0.77, 0.188)
  }
  b.block(timber, 0, 2.494, 0.793, 2.12, 0.693, 0.142)
  plaque(g, name, 0, 2.494, 0.867, 1.918, 0.645)
  for (const s of [-1, 1]) {
    b.block(brass, s * 1.008, 2.494, 0.855, 0.054, 0.719, 0.061)
    for (const y of [2.219, 2.765]) b.pin(s * 1.008, y, 0.883, 0.052)
  }
}

function rack(g: T.Group, b: Batch) {
  // A dark lacquered screen keeps the outlines legible against the gate beyond.
  for (let i = -6; i <= 6; i++) b.box(i % 2 ? ink : 0x1b4646, i * 0.213, 1.453, -0.42, 0.209, 2.232, 0.08)
  for (const y of [0.53, 1.54, 2.385]) {
    b.block(timber, 0, y, -0.152, 2.73, 0.144, 0.464)
    b.box(cedar, 0, y + 0.052, 0.085, 2.63, 0.019, 0.032)
  }
  b.block(timber, 0, 0.315, 0, 2.765, 0.302, 1.136)
  b.block(oak, 0, 0.453, 0, 2.738, 0.084, 1.211)
  for (let i = -1; i <= 1; i++) {
    const x = i * 0.887
    b.block(oak, x, 0.303, 0.572, 0.863, 0.203, 0.09)
    b.box(iron, x, 0.303, 0.624, 0.103, 0.103, 0.021, 0, Math.PI / 4)
    b.pin(x, 0.303, 0.636, 0.049)
  }

  // Keep the six fixed display pieces in a single mesh.
  const display = [[8, -1.045], [16, -0.657], [7, -0.247], [18, 0.215], [11, 0.661], [9, 1.071]]
  const parts = display.map(([id, x]) => {
    for (const y of [0.53, 1.54]) {
      b.block(iron, x, y, 0.124, 0.123, 0.081, 0.11)
      b.box(brass, x, y, 0.181, 0.134, 0.047, 0.024)
    }
    return rackTool(id, 1).scale(1.19, 1.352, 1.32).translate(x, 1.332, 0.135)
  })
  const tools = new T.Mesh(
    mergeGeometries(parts)!,
    new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.49, metalness: 0.2 }),
  )
  for (const part of parts) part.dispose()
  tools.castShadow = tools.receiveShadow = true
  g.add(tools)
}

function anvil(b: Batch, lit: Batch) {
  const x = -0.619, z = 0.194
  b.post(timber, x, 0.482, z, 0.789, 0.64)
  b.post(cedar, x, 0.8, z, 0.756, 0.027)
  for (const y of [0.25, 0.723]) {
    b.post(iron, x, y, z, 0.814, 0.092)
    b.post(brass, x, y + 0.033, z, 0.821, 0.016)
    for (let i = -2; i <= 2; i++) {
      const angle = Math.PI * i / 6
      b.box(brass, x + 0.401 * Math.sin(angle), y, z + 0.401 * Math.cos(angle), 0.038, 0.038, 0.043, angle, 0.785)
    }
  }
  b.block(iron, x, 0.872, z, 0.607, 0.12, 0.476)
  const foot = new T.CylinderGeometry(0.31, 0.5, 1, 8)
  b.add(foot, iron, x, 0.983, z, 0.589, 0.18, 0.424)
  b.add(foot, iron, x, 1.104, z, 0.645, 0.139, 0.38, Math.PI)
  b.block(iron, x, 1.231, z, 0.715, 0.164, 0.381)
  b.block(0x76623c, x, 1.316, z, 0.733, 0.042, 0.39)
  const horn = new T.ConeGeometry(0.5, 1, 9)
  b.add(horn, iron, x - 0.484, 1.258, z, 0.192, 0.355, 0.303, 0, 0, Math.PI / 2 + 0.135)
  foot.dispose()
  horn.dispose()
  // A small hammer left on the face next to a hot billet.
  b.block(iron, x - 0.156, 1.422, z, 0.161, 0.177, 0.332, 0.24)
  for (const s of [-1, 1])
    b.block(granite, x - 0.156 + s * 0.039, 1.422, z + s * 0.16, 0.18, 0.172, 0.044, 0.24)
  b.beam(oak, [x - 0.27, 1.424, z + 0.03], [x + 0.368, 1.369, z - 0.132], 0.06)
  lit.block(0xff8129, x + 0.248, 1.368, z + 0.102, 0.35, 0.053, 0.087, -0.17)
}

const hearthX = 0.641
function forge(b: Batch, lit: Batch) {
  anvil(b, lit)
  const x = hearthX
  b.block(slate, x, 0.439, 0, 1.269, 0.559, 1.11)
  b.block(granite, x, 0.718, 0, 1.326, 0.128, 1.203)
  b.block(iron, x, 1.063, -0.2, 1.12, 0.78, 0.632)
  b.block(slate, x, 1.983, -0.211, 0.64, 1.282, 0.664)
  for (const y of [1.837, 2.288]) b.block(iron, x, y, -0.211, 0.684, 0.081, 0.704)
  b.block(granite, x, 1.742, -0.096, 0.859, 0.146, 0.948)
  for (const s of [-1, 1]) {
    for (const y of [0.872, 1.066]) b.block(granite, x + s * 0.506, y, 0, 0.224, 0.19, 1.077)
    b.block(iron, x + s * 0.506, 1.156, 0, 0.269, 0.056, 1.109)
    b.pin(x + s * 0.506, 1.156, 0.556, 0.057)
  }
  for (let i = -4; i <= 4; i++) {
    const angle = i * Math.PI / 9
    b.block(i ? (i % 2 ? 0x686257 : granite) : 0x99927c,
      x + Math.sin(angle) * 0.5, 1.171 + Math.cos(angle) * 0.5, 0, 0.185,
      i ? 0.222 : 0.289, i ? 1.043 : 1.12, 0, -angle)
  }
  for (let i = -3; i <= 3; i++) {
    b.box(iron, x + i * 0.116, 0.437, 0.556, 0.079, 0.247, 0.024)
    lit.box(0xd74a14, x + i * 0.116, 0.431, 0.572, 0.044, 0.186, 0.011)
    lit.block(i % 2 ? 0xf0440c : 0xff8622, x + i * 0.105, 0.81, 0.367, 0.128, 0.077, 0.255, i, 0.28 * i)
  }
  b.block(iron, x, 0.801, 0.549, 0.832, 0.057, 0.081)
  // Bake the warm bounce into nearby stone instead of adding a scene-wide point light.
  for (let i = 0; i < b.p.length; i += 3) {
    const d = Math.hypot(b.p[i] - x, b.p[i + 1] - 1.022, b.p[i + 2] - 0.345)
    const warmth = Math.max(0, 1 - d) ** 2
    b.c[i] += 1.65 * warmth
    b.c[i + 1] += 0.218 * warmth
  }
}

function flames(g: T.Group, glow: T.Material) {
  const b = new Batch()
  const tongue = new T.LatheGeometry([
    new T.Vector2(0, -0.5), new T.Vector2(0.48, -0.451), new T.Vector2(0.529, -0.287),
    new T.Vector2(0.36, -0.047), new T.Vector2(0.19, 0.142), new T.Vector2(0.118, 0.313),
    new T.Vector2(0, 0.5),
  ], 7)
  for (let i = -3; i <= 3; i++) {
    const h = 0.562 - Math.abs(i) * 0.084 + 0.093 * Math.cos(i * 4)
    for (const core of [false, true]) {
      const height = h * (core ? 0.662 : 1)
      b.add(tongue, 0xffffff, i * 0.091, height / 2, core ? 0.089 : 0, 0.217, height, 0.191,
        0, 0, 0.213 * Math.cos(3 * i))
      // HDR vertex colours feed the same bloom pass as the gate lanterns.
      for (let j = 0; j < tongue.attributes.position.count; j++) {
        const u = tongue.attributes.position.getY(j) + 0.5
        const heat = (1 - u) ** 1.32 * (core ? 1.35 : 0.33)
        const k = b.c.length - (tongue.attributes.position.count - j) * 3
        b.p[k] += Math.sin(u * 6 + i * 2.1) * 0.052 * u
        b.c[k] = 1.57 + 5 * heat
        b.c[k + 1] = 0.052 + 1.95 * heat
        b.c[k + 2] = 0.01 + 0.17 * heat
      }
    }
  }
  tongue.dispose()
  const fire = b.attach(g, glow)!
  fire.position.set(hearthX, 0.792, 0.317)
  return fire
}

export class CampStations {
  private root = new T.Group()
  private textures: T.Texture[] = []
  private fire!: T.Mesh
  private sparks = new T.Float32BufferAttribute(new Float32Array(18 * 3), 3)

  constructor(scene: T.Scene) {
    const wood = surfaceMaterial(this.textures)
    const glow = new T.MeshBasicMaterial({ vertexColors: true })
    for (const station of stations) {
      const g = new T.Group(), b = new Batch(), lit = new Batch()
      g.name = station.name
      g.position.fromArray(station.p)
      g.rotation.y = station.yaw
      this.root.add(g)
      roof(b, 0, 0, 0, 5.36, 1.05)
      const tiles = b.attach(g, wood)!
      tiles.scale.set(0.712, 0.446, 0.719)
      tiles.position.y = 2.844
      tiles.castShadow = true
      pavilion(g, b, lit, station.name, station.id === 'rack' ? jade : vermilion)
      if (station.id === 'rack') rack(g, b)
      else {
        forge(b, lit)
        this.fire = flames(g, glow)
        const embers = new T.BufferGeometry().setAttribute('position', this.sparks)
        const points = new T.Points(embers, new T.PointsMaterial({
          size: 0.021, color: new T.Color(4.8, 1.4, 0.12), transparent: true,
          blending: T.AdditiveBlending, depthWrite: false,
        }))
        points.position.set(hearthX, 0.814, 0.478)
        g.add(points)
      }
      b.attach(g, wood)!.castShadow = true
      lit.attach(g, glow)
    }
    scene.add(this.root)
    this.tick(0)
  }

  tick(t: number) {
    this.fire.scale.y = 0.94 + 0.077 * Math.sin(11 * t) + 0.051 * Math.sin(21 * t)
    this.fire.rotation.z = 0.046 * Math.sin(t * 8)
    for (let i = 0; i < this.sparks.count; i++) {
      const u = (i * 0.618 + t * (0.73 + (i % 5) * 0.151)) % 1
      this.sparks.setXYZ(i, 0.214 * Math.sin(i * 7) + u * Math.sin(6 * t + i) * 0.079,
        u * 0.683, Math.sin(i * 3.62) * 0.092 - u * u * 0.133)
    }
    this.sparks.needsUpdate = true
  }

  dispose() {
    this.root.removeFromParent()
    const materials = new Set<T.Material>()
    this.root.traverse(obj => {
      if (!(obj instanceof T.Mesh || obj instanceof T.Points)) return
      obj.geometry.dispose()
      materials.add(obj.material)
    })
    for (const mat of materials) {
      if (mat instanceof T.MeshBasicMaterial) mat.map?.dispose()
      mat.dispose()
    }
    for (const texture of this.textures) texture.dispose()
  }
}
