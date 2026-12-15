import * as T from 'three'
import { forge, streamers, type Palette } from './handcraft.ts'
import type { Player, Vec } from '../shared/net.ts'

const V = T.Vector3
const tau = Math.PI * 2
const { sin, cos } = Math
type Row = [number, number, number?, number?, number?]

// One indexed mesh for each moving part. Cloth folds, straw ribs and wicker
// strips share the same vertex-coloured shader and require no extra textures.
class Tailor {
  pos: number[] = []
  rgb: number[] = []
  index: number[] = []
  shell(hex: number, rows: Row[], fold = 0, n = 24, x = 0) {
    const c = new T.Color(hex)
    const base = this.pos.length / 3
    rows.forEach(([y, r, d = r, z = 0, shade = 1], j) => {
      for (let k = 0; k < n; k++) {
        const a = (k * tau) / n
        const pleat = fold * (0.68 * sin(a * 7 + j * 0.36) + 0.32 * cos(a * 11 - j * 0.41))
        const f = 1 + pleat * 0.07
        this.pos.push(x + r * sin(a) * f, y + 0.005 * fold * cos(a * 3 + j * 0.23), z + d * cos(a) * f)
        const l = shade * (0.91 + 0.18 * pleat + 0.08 * sin(21 * k + 23 * j))
        this.rgb.push(c.r * l, c.g * l, c.b * l)
        if (j) {
          const u = base + j * n + k,
            v = base + j * n + ((k + 1) % n)
          this.index.push(u - n, v - n, u, u, v - n, v)
        }
      }
    })
  }
  seam(hex: number, r: number, ...path: Vec[]) {
    const curve = new T.CatmullRomCurve3(path.map((p) => new V(...p)))
    const tube = new T.TubeGeometry(curve, Math.max(3, path.length * 2), r, 6, false)
    const c = new T.Color(hex),
      start = this.pos.length / 3
    this.pos.push(...tube.attributes.position.array)
    for (let i = 0; i < tube.attributes.position.count; i++) this.rgb.push(c.r, c.g, c.b)
    for (const i of tube.index!.array) this.index.push(i + start)
    const end = this.pos.length / 3 - 7
    for(let j=1;j<5;j++)this.index.push(start,start+j,start+j+1,end,end+j+1,end+j)
    tube.dispose()
  }
  finish(mat: T.Material) {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.rgb, 3))
    g.setIndex(this.index)
    g.computeVertexNormals()
    const mesh = new T.Mesh(g, mat)
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
}

const sash = 0x703a27,
  trim = 0xc8aa72,
  sole = 0x302827
function coat(c: number) {
  const t = new Tailor()
  t.shell(
    c,
    [
      [0.628, 0.215, 0.155, 0, 0.53],
      [0.65, 0.218, 0.154],
      [0.75, 0.207, 0.148],
      [0.92, 0.177, 0.134],
      [1.01, 0.151, 0.11, 0, 0.6],
      [1.075, 0.161, 0.116],
      [1.18, 0.186, 0.134],
      [1.32, 0.217, 0.133, -0.016],
      [1.393, 0.196, 0.121, -0.018],
      [1.44, 0.08, 0.078, -0.031, 0.45],
    ],
    1.35,
    40,
  )
  t.shell(
    0x2c3435,
    [
      [0.615, 0.21, 0.146],
      [0.641, 0.223, 0.16],
      [0.658, 0.22, 0.159],
    ],
    1.1,
    40,
  )
  t.shell(
    sash,
    [
      [0.973, 0.173, 0.123],
      [0.997, 0.176, 0.129],
      [1.054, 0.168, 0.124],
      [1.073, 0.165, 0.121],
    ],
    0.58,
  )
  t.shell(
    trim,
    [
      [1.03, 0.177, 0.13],
      [1.039, 0.177, 0.13],
    ],
    0.6,
  )
  t.shell(0x342f2b, [
    [1.42, 0.067, 0.08, -0.05],
    [1.55, 0.09, 0.083, -0.048],
  ])
  for (const s of [-1, 1]) {
    const p: Vec[] = [
      [s * 0.064, 1.441, -0.081],
      [s * 0.088, 1.393, -0.147],
      [s * 0.024, 1.283, -0.16],
      [-s * 0.106, 1.113, -0.104],
    ]
    t.seam(0x263035, 0.029, ...p)
    t.seam(trim, 0.007, ...p.map(([x, y, z]): Vec => [x, y, z - 0.023]))
    t.seam(
      0x583822,
      0.021,
      [s * 0.15, 1.06, -0.065],
      [s * 0.146, 1.29, -0.128],
      [s * 0.136, 1.418, -0.026],
      [s * 0.134, 1.35, 0.151],
      [s * 0.119, 0.95, 0.22],
    )
    t.seam(0x342c2b, 0.008, [s * 0.131, 1.58, -0.049], [s * 0.093, 1.49, -0.129], [0, 1.435, -0.154])
  }
  // Hair, nose, brow, eye sockets and a folded cloth dust mask.
  t.shell(
    0x352c26,
    [
      [1.431, 0.086, 0.085, -0.012],
      [1.562, 0.105, 0.108, -0.034],
      [1.684, 0.107, 0.1, -0.039],
      [1.704, 0.02, 0.02, -0.045],
    ],
    0.82,
  )
  t.shell(
    0xb87a53,
    [
      [1.429, 0.06, 0.065, -0.075],
      [1.51, 0.092, 0.096, -0.07],
      [1.554, 0.095, 0.099, -0.069, 0.84],
      [1.62, 0.09, 0.096, -0.065, 0.48],
    ],
    0,
    22,
  )
  t.shell(
    0x303731,
    [
      [1.434, 0.084, 0.093, -0.081],
      [1.488, 0.104, 0.119, -0.062],
      [1.526, 0.098, 0.111, -0.067],
    ],
    0.6,
  )
  t.shell(
    0xb47751,
    [
      [1.518, 0.021, 0.029, -0.164],
      [1.54, 0.018, 0.021, -0.161],
      [1.573, 0.008, 0.011, -0.158],
    ],
    0,
    10,
  )
  for (const s of [-1, 1]) {
    t.seam(0x332320, 0.005, [s * 0.019, 1.543, -0.167], [s * 0.043, 1.546, -0.159], [s * 0.062, 1.548, -0.144])
    t.seam(0x3c3029, 0.007, [s * 0.016, 1.563, -0.17], [s * 0.046, 1.57, -0.161], [s * 0.067, 1.564, -0.14])
  }
  // Curved double brim and radial bamboo stays.
  t.shell(
    0xb08245,
    [
      [1.617, 0.031, 0.031, -0.054, 0.28],
      [1.594, 0.327, 0.327, -0.054, 0.36],
      [1.609, 0.328, 0.328, -0.054],
      [1.637, 0.251, 0.251, -0.054],
      [1.731, 0.113, 0.113, -0.054],
      [1.77, 0.055, 0.055, -0.054],
      [1.782, 0, 0, -0.054],
    ],
    0.46,
    72,
  )
  t.shell(
    0x604022,
    [
      [1.594, 0.327, 0.327, -0.054],
      [1.607, 0.331, 0.331, -0.054],
    ],
    0.45,
    72,
  )
  for (let i = 0; i < 30; i++) {
    const a = (tau * i) / 30
    t.seam(
      0xd9af68,
      0.003,
      [0.052 * sin(a), 1.772, 0.052 * cos(a) - 0.054],
      [0.19 * sin(a), 1.683, 0.19 * cos(a) - 0.054],
      [0.324 * sin(a), 1.609, 0.324 * cos(a) - 0.054],
    )
  }
  t.shell(
    c,
    [
      [1.727, 0.124, 0.124, -0.054],
      [1.752, 0.087, 0.087, -0.054],
    ],
    0.4,
  )
  // Slender woven pack, with a dark open rim and a bedroll tied to the base.
  const basket: Row[] = []
  for (let i = 0; i <= 34; i++) {
    const r = 0.121 + (0.047 * i) / 34 + (i % 2) * 0.004
    basket.push([0.887 + 0.012 * i, r, r * 0.74, 0.222, i % 2 ? 0.75 : 1.3])
  }
  basket.push([1.296, 0.153, 0.108, 0.222, 0.36], [1.263, 0, 0, 0.222, 0.12])
  t.shell(0x916135, basket, 0.23, 36)
  for (let i = -5; i <= 5; i++) {
    const a = i * 0.315
    t.seam(
      0x5b3824,
      0.004,
      [0.122 * sin(a), 0.892, 0.222 + 0.094 * cos(a)],
      [0.174 * sin(a), 1.3, 0.222 + 0.128 * cos(a)],
    )
  }
  for (const y of [0.902, 1.09, 1.285]) {
    const r = 0.131 + (y - 0.902) * 0.114
    t.shell(0x563422, [
      [y - 0.008, r, r * 0.75, 0.222],
      [y + 0.008, r, r * 0.75, 0.222],
    ])
  }
  t.seam(0x58625a, 0.068, [-0.188, 0.882, 0.235], [0, 0.866, 0.255], [0.188, 0.882, 0.235])
  for (const s of [-1, 1])
    t.seam(trim, 0.009, [s * 0.11, 0.94, 0.24], [s * 0.11, 0.871, 0.319], [s * 0.11, 0.808, 0.24])
  return t
}

function leg() {
  const t = new Tailor()
  t.shell(
    0x39464a,
    [
      [-0.56, 0.052],
      [-0.48, 0.076],
      [-0.46, 0.098],
      [-0.408, 0.082],
      [-0.374, 0.089],
      [-0.336, 0.081],
      [-0.27, 0.087],
      [-0.198, 0.078],
      [-0.045, 0.075],
      [0, 0.073],
    ],
    1.4,
  )
  t.shell(
    0x695945,
    [
      [-0.757, 0.056],
      [-0.712, 0.054],
      [-0.542, 0.072],
      [-0.492, 0.074],
    ],
    0.7,
  )
  for (let i = 0; i < 6; i++) {
    const y = -0.699 + i * 0.034,
      r = 0.061 + i * 0.003
    t.shell(
      0x443224,
      [
        [y, r],
        [y + 0.012, r],
      ],
      0.45,
    )
  }
  t.shell(
    sole,
    [
      [-0.818, 0, 0, -0.04],
      [-0.816, 0.065, 0.132, -0.045],
      [-0.783, 0.072, 0.143, -0.045],
      [-0.747, 0.069, 0.124, -0.038],
      [-0.707, 0.058, 0.075],
      [-0.681, 0.064, 0.068],
    ],
    0.45,
  )
  t.shell(0x75654d, [
    [-0.818, 0.069, 0.136, -0.045],
    [-0.798, 0.073, 0.145, -0.045],
  ])
  return t
}

function arm(c: number, s: number) {
  const t = new Tailor()
  t.shell(
    c,
    [
      [-0.303, 0.063, 0.069, -0.094],
      [-0.287, 0.083, 0.088, -0.081],
      [-0.238, 0.087, 0.089, -0.062],
      [-0.169, 0.081, 0.078, -0.034],
      [-0.086, 0.091, 0.084, -0.024],
      [0.014, 0.082, 0.083, -0.02],
      [0.062, 0.043, 0.05, -0.012],
      [0.074, 0],
    ],
    1.43,
  )
  t.seam(0x514532, 0.057, [0, -0.267, -0.08], [0, -0.317, -0.167], [-s * 0.032, -0.316, -0.316])
  t.seam(0x8d6845, 0.047, [-s * 0.035, -0.317, -0.299], [-s * 0.052, -0.315, -0.366])
  t.shell(
    0x32312e,
    [
      [-0.294, 0.083, 0.084, -0.09],
      [-0.26, 0.091, 0.088, -0.075],
    ],
    0.45,
  )
  return t
}

export class Companion {
  body = new T.Group()
  trunk = new T.Group()
  legs: T.Mesh[] = []
  arms: T.Mesh[] = []
  target: Player
  phase = 0
  strike = 0
  end = new V()
  private tool: number
  private level: number
  readonly grip = new T.Group()
  private item!: T.Group
  private ribbons!: T.Group
  private palette: Palette
  private detailed: boolean
  constructor(p: Player, source: Palette, detailed = false) {
    this.target = p
    this.body.position.set(...p.p)
    const c = [0xad6735, 0x2e5a58, 0x873a2d, 0x5a643c, 0x664a6d][p.slot]
    const mat = new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.91 })
    this.body.add(this.trunk)
    this.trunk.add(coat(c).finish(mat))
    const boot = leg().finish(mat)
    for (const s of [-1, 1]) {
      const l = s === 1 ? boot : boot.clone()
      l.position.set(s * 0.09, 0.816, s * 0.021)
      this.body.add(l)
      this.legs.push(l)
      const a = arm(c, s).finish(mat)
      a.position.set(s * 0.201, 1.335, -0.018)
      this.trunk.add(a)
      this.arms.push(a)
    }
    this.tool = p.tool ?? 0
    this.level = p.forge ?? 0
    this.detailed = detailed
    // Share the texture maps, but keep world lighting separate from the local camera and combo glow.
    this.palette = Object.fromEntries(Object.entries(source).map(([k, m]) => [k, m.clone()])) as Palette
    this.palette.edge.emissiveIntensity = 0
    this.grip.position.set(0.052, -0.316, -0.364)
    // Roll about the handle so the shovel face stays visible from beside the player.
    this.grip.rotation.set(-Math.PI / 4, 0.48, -0.065, 'XZY')
    this.arms[0].add(this.grip)
    this.rebuild()
    const disc = new T.CircleGeometry(0.305, 22)
    const shadowColor = new Float32Array(disc.attributes.position.count * 4)
    shadowColor[3] = 0.58
    disc.setAttribute('color', new T.BufferAttribute(shadowColor, 4))
    const shade = new T.Mesh(
      disc,
      new T.MeshBasicMaterial({ transparent: true, vertexColors: true, depthWrite: false }),
    )
    shade.rotation.x = -Math.PI / 2
    shade.position.y = 0.016
    this.body.add(shade)
  }
  private rebuild() {
    this.grip.traverse(o => { if (o instanceof T.Mesh) o.geometry.dispose() })
    this.grip.clear()
    this.item = forge(this.palette, this.tool, this.level, this.detailed)
    this.ribbons = streamers(this.palette, this.detailed)
    this.grip.add(this.item, this.ribbons)
    this.grip.traverse(o => {
      if (o instanceof T.Mesh) o.castShadow = o.receiveShadow = o.frustumCulled = true
    })
  }
  surfaces(source: Palette, detailed: boolean) {
    for (const k of Object.keys(source) as (keyof Palette)[]) {
      const m = this.palette[k], src = source[k]
      m.map = src.map
      m.normalMap = src.normalMap
      m.normalScale.copy(src.normalScale)
      m.roughnessMap = src.roughnessMap
      m.needsUpdate = true
    }
    if (this.detailed === detailed) return
    this.detailed = detailed
    this.rebuild()
  }
  sync(p: Player) {
    if (this.target.swing !== p.swing) this.strike = 1
    const tool = p.tool ?? this.tool, level = p.forge ?? 0
    const changed = this.tool !== tool || this.level !== level
    if (changed) {
      this.tool = tool
      this.level = level
      this.rebuild()
    }
    this.target = p
    return changed
  }
  step(dt: number, eye: T.Vector3) {
    const pos = this.body.position
    this.end.set(...this.target.p)
    const dist = this.end.distanceTo(pos)
    pos.lerp(this.end, dist > 4 ? 1 : Math.min(1, dt * 14))
    this.body.rotation.y = this.target.yaw
    this.body.visible =
      Math.hypot(pos.x - eye.x, pos.z - eye.z, Math.max(0, Math.abs(pos.y + 0.92 - eye.y) - 0.92)) > 0.62
    const stride = Math.min(0.91, dist * 3)
    this.phase += Math.min(dt * 11, dist)
    this.strike = Math.max(0, this.strike - dt * 2.6)
    const jab = sin(this.strike * Math.PI)
    const family = this.tool % 6
    const arc = [0.73, 0.94, 0.28, 0.83, 0.14, 1][family]
    this.arms[0].rotation.y = family === 2 ? sin(this.strike * tau) * 0.48 : 0
    this.item.rotation.y = family === 4 ? (this.tool === 10 ? -1 : 1) * (1 - this.strike) * tau * 2 : 0
    this.ribbons.rotation.z = 0.36 * jab + 0.15 * sin(this.phase) * stride
    for (const [j, leg] of this.legs.entries()) {
      const k = sin(this.phase + Math.PI * j) * stride
      leg.rotation.x = k * 0.44
      leg.position.y = 0.816 - 0.055 * k * k
      this.arms[j].rotation.x = -k * 0.21 + (j ? -0.56 : 0.22 + this.target.pitch * 0.7 + jab * arc)
    }
    this.trunk.rotation.y = 0.09 * sin(this.phase) * stride + 0.18 * jab
    this.trunk.rotation.x = -0.029 - 0.044 * stride - 0.092 * jab
    this.trunk.position.y = 0.018 * Math.abs(sin(this.phase)) * stride - 0.016 * jab
  }
}
