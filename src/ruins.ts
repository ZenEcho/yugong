import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { get, type Vec } from '../shared/terrain.ts'
import { gateSteps, initialRuins, sites, sitePoint, sluiceClear, type Ruins } from '../shared/ruins.ts'
import { trail, gates, mill, altar, salvage } from '../shared/world.ts'
export { trail } from '../shared/world.ts'
export { Batch, surfaceMaterial, lantern, plaque, roof }

const tau = Math.PI * 2
const red = 0x932f1b,
  lacquer = 0xc24825,
  timber = 0x552d20,
  bronze = 0xac7040
const deep = 0x123134,
  green = 0x29665c,
  gold = 0xe0a641,
  ivory = 0xffe195
const grey = 0x535c5a,
  stone = 0x838779,
  white = 0xebd5a9
const lamp = 0xff7728,
  jade = 0x5df3cf
const cube = new T.BoxGeometry()
const bevel = new RoundedBoxGeometry(1, 1, 1, 1, 0.035)
const cylinder = new T.CylinderGeometry(0.5, 0.5, 1, 12)
const gem = new T.OctahedronGeometry(0.5)
const sphere = new T.SphereGeometry(0.5, 10, 7)
const hoop = new T.TorusGeometry(0.47, 0.03, 6, 32)
const roofCap = new T.CylinderGeometry(0.29, 0.5, 1, 8)
const up = new T.Vector3(0, 1, 0)
const iron = 0x574938,
  brass = 0xc49b52,
  worn = 0x8b5a36,
  oak = 0x875532,
  cedar = 0xbb8051
const slate = 0x494c49,
  granite = 0x817c6c,
  velvet = 0x762318
const ironPin = new T.CylinderGeometry(0.43, 0.5, 1, 6)
const washer = new T.CylinderGeometry(0.49, 0.5, 1, 16)
const drum = new T.CylinderGeometry(0.49, 0.5, 1, 32)
const canopy = new T.LatheGeometry(
  Array.from({ length: 19 }, (_, i) => {
    const t = i / 18,
      profile = Math.sin(t * Math.PI)
    return new T.Vector2(0.49 + 0.51 * profile ** 0.66 - (i % 2) * 0.037, (t - 0.5) * 1.97)
  }),
  24,
)
const flame = new T.LatheGeometry(
  [
    [0, -0.5],
    [0.32, -0.28],
    [0.34, -0.04],
    [0.19, 0.21],
    [0, 0.64],
  ].map(([x, y]) => new T.Vector2(x, y)),
  9,
)

// Track material per vertex to keep each static section in one draw. UVs
// follow the long axis of each timber, including a wheel's moving spokes.
const metals = new Set([gold, brass, bronze, iron, 0x76623c, 0xc98d44])
const masonry = new Set([stone, grey, slate, granite, 0x99927c, 0x8f8b7a, 0x686257, 0x988e75])
const lacquered = new Set([red, lacquer, deep, green, velvet, 0x1b4646])
const textiles = new Set([0x1f706d, 0x972f1c, 0x214967])

function surfaceMaterial(textures: T.Texture[]) {
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 })
  if (typeof document === 'undefined') return material
  const loader = new T.TextureLoader()
  const load = (name: string) => {
    const t = loader.load('/materials/' + name + '.jpg')
    if (!name.endsWith('-normal')) t.colorSpace = T.SRGBColorSpace
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.anisotropy = 4
    textures.push(t)
    return t
  }
  material.map = load('wood')
  material.normalMap = load('wood-normal')
  const rock = load('stone'),
    grain = load('stone-normal')
  material.customProgramCacheKey = () => 'yugong/aged-timber-and-metal/3'
  material.onBeforeCompile = (shader) => {
    shader.uniforms.rockAlbedo = { value: rock }
    shader.uniforms.rockGrain = { value: grain }
    shader.vertexShader =
      'attribute float finish; varying float vFinish;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vFinish=finish;')
    shader.fragmentShader =
      'varying float vFinish; uniform sampler2D rockAlbedo, rockGrain;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
        float stone = step(1.5, vFinish);
        float silk = step(3.5,vFinish);
        float metal = step(2.5, vFinish) - silk;
        float paint = step(.5, vFinish) * (1. - stone);
        vec3 woodSample = texture2D(map, vMapUv).rgb;
        vec3 rockSample = texture2D(rockAlbedo, vMapUv).rgb;
        float streak = dot(woodSample, vec3(.37,.42,.21)) * 12.2;
        float mineral = dot(rockSample,vec3(.4,.4,.2)) * 8.3;
        vec3 timber = mix(vec3(.11) + woodSample * vec3(7.6,11.6,18.2),
                          vec3(.36 + .63 * streak), paint);
        vec3 patina = mix(clamp((rockSample * 8.4 - .5)*1.55 + .3, .26, 1.83),
                          vec3(.36 + mineral * .55), metal);
        float pleat=sin(vMapUv.y*31.+.6*sin(vMapUv.x*2.2));
        vec3 weave = vec3(.59+.37*mineral+.26*pleat+.07*sin(123.*vMapUv.y));
        diffuseColor.rgb *= mix(mix(timber, patina, stone),weave,silk);
      `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
        float roughnessFactor = clamp(mix(.83 - .13*streak - .18*paint,
          .91 - .1*mineral, stone) - metal*(.25 + .12*mineral), .25, .98);
      `,
        )
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = .54 * metal;')
        .replace(
          '#include <normal_fragment_maps>',
          `
        vec3 woodN = texture2D(normalMap,vNormalMapUv).xyz * 2. - 1.;
        vec3 rockN = texture2D(rockGrain,vNormalMapUv).xyz * 2. - 1.;
        vec3 mapN = mix(woodN,rockN,stone);
        mapN.xy *= mix(.78 - .35*paint, 1.16 - .69*metal, stone);
        mapN.y += silk*.37*pleat;
        normal = normalize(tbn * mapN);
      `,
        )
  }
  return material
}

// Bake coat colours and transforms once. Roof tiles, bridge planks, rungs,
// bronze inlays and lanterns in each section cost at most two draw calls.
class Batch {
  p: number[] = []
  n: number[] = []
  c: number[] = []
  uv: number[] = []
  finish: number[] = []
  halos: number[] = []
  ix: number[] = []
  model = new T.Matrix4()
  normal = new T.Matrix3()
  color = new T.Color()
  point = new T.Vector3()
  scale = new T.Vector3()
  quat = new T.Quaternion()
  euler = new T.Euler()
  add(
    shape: T.BufferGeometry,
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    ax = 0,
    ay = 0,
    az = 0,
    q?: T.Quaternion,
  ) {
    this.color.setHex(color)
    const k = this.p.length / 3
    this.model.compose(
      this.point.set(x, y, z),
      q || this.quat.setFromEuler(this.euler.set(ax, ay, az, 'YXZ')),
      this.scale.set(w, h, d),
    )
    this.normal.getNormalMatrix(this.model)
    const { position, normal, uv } = shape.attributes
    const style = metals.has(color)
      ? 3
      : masonry.has(color)
        ? 2
        : lacquered.has(color)
          ? 1
          : textiles.has(color)
            ? 4
            : 0
    const box = shape === cube || shape === bevel
    const freq = style >= 2 ? 0.59 : 0.39
    const seed = Math.sin(31 * x + 7 * y + z * 13)
    for (let i = 0; i < position.count; i++) {
      const v = this.point.fromBufferAttribute(position, i)
      const nx = Math.abs(normal.getX(i)),
        ny = Math.abs(normal.getY(i)),
        nz = Math.abs(normal.getZ(i))
      let u: number, t: number
      if (box || ny > 0.999) {
        const xFace = nx > ny && nx > nz,
          yFace = !xFace && ny > nz
        u = xFace ? v.z * d : v.x * w
        t = yFace ? v.z * d : v.y * h
        if ((xFace ? d : w) < (yFace ? d : h)) [u, t] = [t, -u]
      } else {
        u = uv.getY(i) * h
        t = uv.getX(i) * Math.PI * w
      }
      this.uv.push(u * freq + seed, t * freq + seed * 0.43)
      this.finish.push(style)
      if (shape === canopy) {
        const falloff = Math.max(0.01, 1 - v.y * v.y)
        const glow = (1 + 0.16 * Math.cos(56 * v.y)) * falloff
        this.c.push(0.63 + glow * 3.4, 0.024 + 0.84 * glow * falloff, 0.009 + 0.16 * glow * falloff)
      } else if (shape === flame) {
        this.c.push(8.3, 3.6 - v.y, 0.73 - v.y)
      } else this.c.push(this.color.r, this.color.g, this.color.b)
      v.applyMatrix4(this.model)
      this.p.push(v.x, v.y, v.z)
      v.fromBufferAttribute(normal, i).applyNormalMatrix(this.normal)
      this.n.push(v.x, v.y, v.z)
    }
    if (shape.index) for (const i of shape.index.array) this.ix.push(k + i)
    else for (let i = 0; i < position.count; i++) this.ix.push(k + i)
  }
  box(color: number, x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0, roll = 0) {
    this.add(cube, color, x, y, z, w, h, d, 0, yaw, roll)
  }
  block(color: number, x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0, roll = 0) {
    this.add(bevel, color, x, y, z, w, h, d, 0, yaw, roll)
  }
  pin(x: number, y: number, z: number, size: number, sign = 1) {
    this.add(washer, iron, x, y, z, size * 1.6, 0.024, size * 1.6, Math.PI / 2)
    this.add(ironPin, brass, x, y, z + sign * 0.02, size, 0.052, size, (sign * Math.PI) / 2)
  }
  post(color: number, x: number, y: number, z: number, w: number, h: number) {
    this.add(cylinder, color, x, y, z, w, h, w)
  }
  beam(color: number, p: Vec, q: Vec, w: number, d = w) {
    const dir = new T.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2])
    const len = dir.length()
    if (!len) return
    this.add(
      cube,
      color,
      (q[0] + p[0]) / 2,
      (q[1] + p[1]) / 2,
      (q[2] + p[2]) / 2,
      w,
      len,
      d,
      0,
      0,
      0,
      this.quat.setFromUnitVectors(up, dir.normalize()),
    )
  }
  attach(parent: T.Object3D, material: T.Material) {
    if (!this.p.length) return
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(this.p, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(this.c, 3))
    if (material instanceof T.MeshStandardMaterial) {
      geo.setAttribute('normal', new T.Float32BufferAttribute(this.n, 3))
      geo.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
      geo.setAttribute('finish', new T.Float32BufferAttribute(this.finish, 1))
    }
    geo.setIndex(this.ix)
    const mesh = new T.Mesh(geo, material)
    mesh.receiveShadow = true
    parent.add(mesh)
    this.p.length = this.c.length = this.n.length = this.ix.length = this.uv.length = this.finish.length = 0
    return mesh
  }
}

function group(parent: T.Object3D, x = 0, y = 0, z = 0, rot = 0) {
  const g = new T.Group()
  g.position.set(x, y, z)
  g.rotation.y = rot
  parent.add(g)
  return g
}

function plaque(parent: T.Object3D, text: string, x: number, y: number, z: number, w: number, h: number) {
  if (typeof document === 'undefined') return
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 208
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#102723'
  ctx.fillRect(0, 0, 640, 208)
  ctx.lineWidth = 9
  ctx.strokeStyle = '#b7803c'
  ctx.strokeRect(5, 5, 630, 198)
  ctx.lineWidth = 2
  ctx.strokeStyle = '#f3be67'
  ctx.strokeRect(20, 20, 600, 168)
  ctx.font = 'bold 136px "Kaiti SC", KaiTi, STKaiti, "Songti SC", serif'
  ctx.fillStyle = '#ffe4a5'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text.split('').join(' '), 320, 114, 532)
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  const sign = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: tex }))
  sign.position.set(x, y, z)
  parent.add(sign)
}

function lantern(b: Batch, bright: Batch, x: number, y: number, z: number, r: number) {
  bright.halos.push(x, y, z)
  bright.add(canopy, lamp, x, y, z, r, 1.1 * r, r)
  const full = r > 0.41
  const count = full ? 12 : 8
  for (let j = 0; j < count; j++) {
    const a = (j * tau) / count
    const point = (scale: number, dy: number): Vec => [
      x + Math.sin(a) * r * scale,
      y + dy * r,
      z + Math.cos(a) * r * scale,
    ]
    for (const sign of [-1, 1]) {
      b.beam(velvet, point(0.99, 0), point(0.89, 0.64 * sign), r * 0.039)
      b.beam(velvet, point(0.89, 0.64 * sign), point(0.55, 1.05 * sign), r * 0.039)
    }
    if (full && j % 2 === 0) {
      const [px, py, pz] = point(1.006, 0)
      b.box(brass, px, py, pz, r * 0.24, r * 0.24, 0.016, a, 0.7854)
      b.box(velvet, ...point(1.022, 0), r * 0.157, r * 0.157, 0.018, a, 0.7854)
    }
  }
  for (const side of [-1, 1]) {
    b.post(iron, x, y + side * r * 1.05, z, 1.26 * r, 0.23 * r)
    b.post(brass, x, y + side * r * 0.948, z, 1.45 * r, 0.087 * r)
    b.post(bronze, x, y + side * r * 1.19, z, 0.898 * r, 0.078 * r)
  }
  b.post(red, x, y - 1.52 * r, z, 0.12 * r, 0.73 * r)
  b.add(sphere, brass, x, y - 1.51 * r, z, 0.31 * r, 0.28 * r, 0.31 * r)
  b.add(roofCap, velvet, x, y - 1.96 * r, z, 0.32 * r, 0.73 * r, 0.32 * r)
}

function pillar(b: Batch, x: number, z: number, h: number, w = 0.64) {
  b.add(drum, red, x, h * 0.5, z, w, h, w)
  b.block(slate, x, 0.098, z, w * 1.77, 0.24, w * 1.77)
  b.block(granite, x, 0.278, z, w * 1.63, 0.14, w * 1.63)
  b.block(grey, x, 0.39, z, w * 1.52, 0.093, w * 1.52)
  b.add(drum, granite, x, 0.495, z, 1.47 * w, 0.15, 1.47 * w)
  b.post(stone, x, 0.6, z, 1.28 * w, 0.1)
  b.post(iron, x, 0.73, z, 1.14 * w, 0.25)
  for (const y of [0.64, 0.84, h - 0.81, h - 0.59]) b.post(brass, x, y, z, w * 1.17, 0.05)
  for (let i = 0; i < 12; i++) {
    const a = (i * tau) / 12
    b.box(bronze, x + 0.57 * w * Math.sin(a), 0.74, z + 0.57 * w * Math.cos(a), 0.065, 0.068, 0.023, a, 0.79)
  }
  b.block(velvet, x, h - 0.51, z, 1.56 * w, 0.24, w * 1.44)
  b.box(green, x, h - 0.3, z, 1.9 * w, 0.24, w * 1.62)
  b.box(gold, x, h - 0.14, z, 2.1 * w, 0.086, w * 1.86)
  b.box(lacquer, x, h, z, 2.66 * w, 0.19, w * 2.13)
}

// A double-sided sweep of glazed tiles with a lifted corner, ridge caps,
// gold edge and exposed rafters. Local +Z faces out of the mountain.
function roof(b: Batch, x: number, y: number, z: number, width: number, depth: number) {
  const n = Math.ceil(width / 0.33)
  const row = width / n
  for (let i = 0; i < n; i++) {
    const u = (i / n) * 2 - 1
    const v = ((i + 1) / n) * 2 - 1
    const height = (t: number) => y + 0.85 * depth * Math.pow(t, 6)
    const dy = height(v) - height(u)
    const cx = x + ((u + v) * width) / 4,
      cy = (height(u) + height(v)) / 2
    for (const sign of [-1, 1]) {
      const end: Vec = [cx, cy, z + sign * depth]
      const start: Vec = [cx - 0.5 * u * depth, y + 0.8 * depth + 0.18 * u ** 4, z]
      b.beam(i % 3 ? deep : 0x1b4646, start, end, row * 1.25, 0.21)
      b.beam(green, [start[0], start[1] + 0.12, z], [cx, cy + 0.12, end[2]], 0.102, 0.12)
      b.add(cylinder, deep, cx, cy + 0.09, end[2] + sign * 0.064, 0.206, 0.24, 0.206, Math.PI / 2)
      b.add(ironPin, brass, cx, cy + 0.09, end[2] + sign * 0.19, 0.096, 0.038, 0.096, (sign * Math.PI) / 2)
      b.box(lacquer, cx, cy - 0.16, end[2], row + 0.09, 0.23, 0.15, 0, Math.atan2(dy, row))
      b.box(gold, cx, cy - 0.019, end[2] + 0.065 * sign, row + 0.07, 0.06, 0.09, 0, Math.atan2(dy, row))
    }
  }
  b.box(green, x, y + 0.8 * depth + 0.12, z, width - depth * 0.83, 0.32, 0.32)
  b.box(gold, x, y + 0.8 * depth + 0.31, z, width - depth * 0.78, 0.09, 0.24)
  for (const s of [-1, 1]) {
    const sx = x + ((width - depth * 0.85) * s) / 2
    b.box(deep, sx, y + 0.8 * depth + 0.55, z, 0.38, 0.8, 0.34, 0, s * -0.35)
    b.add(gem, gold, sx + s * 0.13, y + 0.8 * depth + 1, z, 0.42, 0.61, 0.42)
  }
}

function gate(parent: T.Group, b: Batch, lit: Batch, title: string, outer = false) {
  const w = outer ? 3.86 : 2.82,
    h = outer ? 6.55 : 5.1
  for (const s of [-1, 1]) {
    pillar(b, s * w, 0, h, outer ? 0.79 : 0.6)
    b.box(lacquer, s * w, h - 0.36, 0, 2.32, 0.25, 0.62)
    b.box(deep, s * w, h - 0.1, 0, 0.54, 0.25, 2.1)
    b.beam(gold, [s * w, h - 1.9, 0.03], [s * (w - 1.22), h - 0.75, 0.03], 0.18)
    const lx = (w - 0.78) * s
    b.post(timber, lx, h - 0.94, 0.85, 0.06, 1.72)
    b.box(velvet, lx, h - 0.12, 0.49, 0.24, 0.23, 1.38)
    for (const side of [-1, 1]) {
      const j = s * w + side * 0.62
      b.block(green, j, h - 0.48, 0.26, 0.55, 0.18, 0.74)
      b.box(red, j, h - 0.26, 0.42, 0.31, 0.26, 0.9)
      b.box(iron, j, h - 0.14, 0.57, 0.57, 0.18, 0.73)
      b.box(brass, j, h - 0.04, 0.64, 0.62, 0.061, 0.76)
      b.pin(j, h - 0.26, 0.87, 0.109)
    }
    lantern(b, lit, lx, h - 2.14, 0.85, outer ? 0.61 : 0.46)
    if (outer) {
      const px = (w + 2.46) * s
      pillar(b, px, 0, h - 1.6, 0.52)
      b.box(red, (w + 1.5) * s, h - 1.64, 0, 3.6, 0.42, 0.57)
      roof(b, (w + 1.56) * s, h - 1.33, 0, 4.06, 0.97)
      for (let i = 0; i < 6; i++) b.box(bronze, (w + 0.55 + i * 0.27) * s, h - 2.23, 0, 0.09, 0.79, 0.13)
      b.box(green, (w + 1.23) * s, h - 2.67, 0, 2.6, 0.17, 0.24)
      lantern(b, lit, px, 3.22, 0.38, 0.37)
      b.box(iron, px, 3.96, 0.26, 0.17, 0.18, 0.92)
      b.post(bronze, px, 3.73, 0.38, 0.054, 0.49)
    }
  }
  b.box(green, 0, h - 0.3, 0, 2 * w + 1.2, 0.59, 0.5)
  b.box(gold, 0, h - 0.64, 0, 2 * w + 1.47, 0.12, 0.61)
  b.box(red, 0, h + 0.11, 0, 2 * w + 1.8, 0.3, 0.75)
  b.block(timber, 0, h - 0.53, 0.38, 4.05, 1.46, 0.24)
  for (const sign of [-1, 1]) {
    b.block(brass, 0, h - 0.53 + 0.693 * sign, 0.512, 4.19, 0.099, 0.156)
    b.box(brass, 1.972 * sign, h - 0.53, 0.512, 0.082, 1.31, 0.132)
    b.pin(sign * 1.97, h + 0.12, 0.6, 0.148)
    b.pin(sign * 1.97, h - 1.19, 0.6, 0.148)
  }
  plaque(parent, title, 0, h - 0.53, 0.522, 3.84, 1.22)
  roof(b, 0, h + 0.48, 0, 2 * w + 3.26, outer ? 1.61 : 1.25)
}

function pedestal(b: Batch, x: number, z: number, radius = 1) {
  const ring = (color: number, y: number, w: number, height: number) =>
    b.add(drum, color, x, y, z, w * radius, height, w * radius)
  ring(slate, 0.063, 2.44, 0.19)
  ring(granite, 0.19, 2.29, 0.091)
  ring(iron, 0.235, 2.13, 0.085)
  ring(grey, 0.369, 1.96, 0.227)
  ring(brass, 0.49, 2.06, 0.059)
  ring(slate, 0.546, 2.18, 0.076)
  ring(stone, 0.629, 2.22, 0.093)
  ring(iron, 0.679, 1.56, 0.013)
  for (let k = 0; k < 16; k++) {
    const a = (tau * k) / 16
    const px = x + Math.sin(a) * radius * 0.985,
      pz = z + Math.cos(a) * radius * 0.985
    b.box(bronze, px, 0.368, pz, 0.155, 0.155, 0.053, a, Math.PI / 4)
    b.box(iron, px, 0.368, pz, 0.082, 0.082, 0.066, a, Math.PI / 4)
    b.box(
      brass,
      x + Math.sin(a) * radius * 0.872,
      0.682,
      z + Math.cos(a) * radius * 0.872,
      0.036,
      0.014,
      radius * (k % 2 ? 0.117 : 0.269),
      a,
    )
  }
}

type Span = { x: number; z: number; y: number; u: number; v: number; n: number; w: number; part: T.Group }
// (u, v) points out of the rung face, towards the approaching player.
export type Ladder = {
  x: number
  z: number
  u: number
  v: number
  bottom: number
  top: number
  part: T.Group
}
const landingHalf = 2.16
const rim = landingHalf - 0.09
const opening = 0.71 // half-width of the ladder opening
const railOffset = 1.15

// Horizontal branches meeting at a joint, in world yaw.
function trailAngles([x, y, z]: Vec) {
  const angles: number[] = []
  for (const path of trail) {
    const i = path.findIndex(([px, py, pz]) => px === x && py === y && pz === z)
    if (i < 0) continue
    for (const q of [path[i - 1], path[i + 1]]) {
      if (q && q[1] === y) angles.push(Math.atan2(q[0] - x, q[2] - z))
    }
  }
  return angles
}

// Meet the adjacent rail at the angle bisector, leaving all branches open.
function railInset(angles: number[], heading: number, side: number) {
  let gap = tau
  for (const angle of angles) {
    const turn = ((angle - heading) * side + 2 * tau) % tau
    if (turn > 0.0001 && turn < tau - 0.0001) gap = Math.min(gap, turn)
  }
  return gap === tau ? 1.38 : railOffset / Math.tan(gap / 2)
}

// Intersect each side of a departing bridge with the square platform rim.
function landingInset(turn: number, offset: number) {
  const u = Math.sin(turn),
    v = Math.cos(turn)
  return Math.min(
    (rim - Math.sign(u) * v * offset) / Math.abs(u),
    (rim + Math.sign(v) * u * offset) / Math.abs(v),
  )
}

type Segment = { part: T.Group; anchors: Vec[] }
type Solid = {
  part: T.Group
  x: number
  z: number
  rx: number
  rz: number
  sin: number
  cos: number
  bottom: number
  top: number
  kind: 'box' | 'post' | 'wheel'
}

// XZ footprint of a box, round column, or the moving rim of a waterwheel.
function overlaps(o: Solid, x: number, z: number, r: number, y: number, height: number) {
  const offsetX = x - o.x,
    offsetZ = z - o.z
  const u = Math.abs(offsetX * o.cos - offsetZ * o.sin),
    v = Math.abs(offsetX * o.sin + offsetZ * o.cos)
  if (u >= o.rx + r || v >= o.rz + r) return false
  if (o.kind === 'post') return u * u + v * v < (r + o.rx) ** 2
  let extent = o.rx
  if (o.kind === 'wheel') {
    const center = (o.bottom + o.top) / 2
    const dy = Math.max(0, center - y - height, y - center)
    extent = Math.sqrt(Math.max(0, o.rx * o.rx - dy * dy))
  }
  const dx = Math.max(0, u - extent),
    dz = Math.max(0, v - o.rz)
  return dx * dx + dz * dz <= r * r
}

function spotTexture(water = false) {
  const n = 64,
    buffer = new Uint8Array(n * n * 4)
  for (let i = 0; i < n * n; i++) {
    const x = ((i % n) - 31.5) / 32,
      y = (Math.floor(i / n) - 31.5) / 32
    const r = Math.hypot(x * (water ? 1.85 : 1), y)
    if (water) buffer.set([246, 254, 255, Math.floor(238 * Math.max(0, 1 - r * r))], i * 4)
    else buffer.set([255, 139, 42, Math.floor(172 * Math.max(0, 1 - r) ** 2.4)], i * 4)
  }
  const texture = new T.DataTexture(buffer, n, n)
  texture.minFilter = texture.magFilter = T.LinearFilter
  texture.needsUpdate = true
  return texture
}

function paperLanternGlow() {
  return new T.PointsMaterial({
    map: spotTexture(),
    size: 6.3,
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  })
}

export class Relics {
  private root = new T.Group()
  private textures: T.Texture[] = []
  private wood = surfaceMaterial(this.textures)
  private glow = new T.MeshBasicMaterial({ vertexColors: true })
  private halo = paperLanternGlow()
  private millLight = new T.SpotLight(0xffc185, 0, 18, 0.86, 0.75, 1.72)
  private nextShadow = 0
  private torch = new T.PointLight(0xffad54, 0, 17, 1.55)
  private rim = new T.PointLight(0x8dbfd3, 0, 14, 1.68)
  private candles = Array.from({ length: 4 }, () => new T.PointLight(0xffa450, 0, 9.6, 1.68))
  private sources: { part: T.Group; p: T.Vector3; power: number; dist: number }[] = []
  private a: Uint8Array
  private walk: Span[] = []
  private solids: Solid[] = []
  private ladders: Ladder[] = []
  private sections: Segment[] = []
  private s = initialRuins()
  private rooms: T.Group[] = []
  private interiors: T.Object3D[][] = []
  private prizes: T.Group[] = []
  private recovered: T.Group[] = []
  private arches: T.Group[] = []
  private mirrors: T.Group[] = []
  private rays: T.Group[] = []
  private wheel = new T.Group()
  private flow = new T.Group()
  private bell = new T.Group()
  private shaft = new T.Group()
  private bellRing = -100
  private last = 0
  private b = new Batch()
  private lit = new Batch()

  constructor(scene: T.Scene, a: Uint8Array) {
    this.a = a
    this.root.name = '遗迹与栈道'
    this.root.add(this.torch, this.rim, ...this.candles, this.millLight, this.millLight.target)
    this.millLight.position.set(mill[0] - 3.6, mill[1] + 6.2, mill[2] + 0.6)
    this.millLight.target.position.set(mill[0], mill[1] + 3.1, mill[2] - 8)
    this.millLight.castShadow = true
    const shadow = this.millLight.shadow
    shadow.mapSize.set(1024, 1024)
    shadow.normalBias = 0.018
    shadow.bias = -0.00026
    shadow.autoUpdate = false
    shadow.needsUpdate = true
    scene.add(this.root)
    this.makePath()
    this.makeGates()
    this.makeRooms()
    this.interiors = this.rooms.slice(0, 3).map((room) => {
      const objects: T.Object3D[] = []
      room.traverse((obj) => {
        if (obj instanceof T.Mesh || obj instanceof T.Points) objects.push(obj)
      })
      return objects
    })
    this.sync(this.s)
  }
  private extraCasters: T.Mesh[] = []

  setUltra(enabled: boolean) {
    for (const mesh of this.extraCasters) mesh.castShadow = enabled
  }

  private bake(g: T.Group) {
    const surface = this.b.attach(g, this.wood)
    if (
      surface &&
      (this.arches.includes(g) || this.rooms.includes(g) || g === this.wheel || g === this.bell)
    ) {
      surface.castShadow = true
    } else if (surface) this.extraCasters.push(surface)
    this.lit.attach(g, this.glow)
    if (this.lit.halos.length >= 6) {
      const geometry = new T.BufferGeometry()
      geometry.setAttribute('position', new T.Float32BufferAttribute(this.lit.halos, 3))
      g.add(new T.Points(geometry, this.halo))
      for (let k = 0; k < this.lit.halos.length; k += 3) {
        const p = new T.Vector3().fromArray(this.lit.halos, k)
        this.sources.push({
          part: g,
          p: g.localToWorld(p),
          power: p.y - g.position.y > 3.5 ? 26 : 14,
          dist: 0,
        })
      }
    }
    this.lit.halos.length = 0
  }
  // One continuous collision shape per run, including the spaces between posts.
  private rail(part: T.Group, y: number, x: number, z: number, ex: number, ez: number) {
    const length = Math.hypot(ex - x, ez - z)
    if (length < 0.12) return
    const { b } = this
    const yaw = Math.atan2(ex - x, ez - z)
    const cx = (x + ex) / 2,
      cz = (z + ez) / 2
    this.solid(part, cx, y, cz, 0.16, 1.09, length + 0.16, 'box', yaw)
    b.box(oak, cx, y + 0.44, cz, 0.083, 0.095, length, yaw)
    b.box(0xc69155, cx, y + 0.96, cz, 0.125, 0.12, length, yaw)
    const count = Math.ceil(length / 2.6)
    for (let i = 0; i <= count; i++) {
      const px = x + ((ex - x) * i) / count,
        pz = z + ((ez - z) * i) / count
      b.box(0x653c27, px, y + 0.35, pz, 0.14, 1.38, 0.14)
      b.box(red, px, y + 0.93, pz, 0.164, 0.26, 0.164)
      b.box(brass, px, y + 1.067, pz, 0.17, 0.038, 0.17)
    }
  }

  private makeLadder(part: T.Group, top: number) {
    const { b, lit } = this
    const { x, y, z } = part.position
    const angle = part.rotation.y,
      h = top - y
    this.ladders.push({ x, z, u: Math.sin(angle), v: Math.cos(angle), bottom: y, top, part })
    // The last rung is flush with the landing. The handrails continue the uprights.
    const n = Math.round(h / 0.38)
    const width = 2 * opening + 0.17
    for (let j = 1; j <= n; j++) b.box(0xbe854d, 0, (j * h) / n - 0.055, 0, width, 0.11, 0.145)
    this.solid(part, 0, 0, 0, width, h, 0.19)
    for (const side of [-1, 1]) {
      const px = side * opening
      b.box(timber, px, h / 2 - 0.18, 0, 0.15, h + 0.36, 0.17)
      for (let j = 1; j < h; j += 2) b.box(lacquer, px, j, 0, 0.164, 0.32, 0.191)
    }
    b.box(red, 1.27, 1.3, 0, 0.15, 2.8, 0.15)
    b.box(gold, 1.18, 2.75, 0, 0.86, 0.102, 0.148)
    lantern(b, lit, 0.93, 2.23, 0, 0.35)
    this.solid(part, 1.27, 0, 0, 0.15, 2.8, 0.15)

    // Build the boards and their underside from the same rectangles. Nothing
    // spans the opening, even where an outgoing bridge doubles back.
    const deck = (level: number, cx: number, width: number, start: number, end: number) => {
      const count = Math.round((end - start) / 0.4)
      const step = (end - start) / count
      this.solid(part, cx, level - 0.22, (start + end) / 2, width, 0.22, end - start)
      for (let i = 0; i < count; i++) {
        b.box(
          i % 2 ? 0x995936 : 0x895035,
          cx,
          level - 0.11,
          start + (i + 0.5) * step,
          width,
          0.22,
          step - 0.012,
        )
      }
    }
    deck(0, 0, 2.88, -1.44, 1.44)
    this.rail(part, 0, -1.33, -1.33, 1.33, -1.33)
    const w = landingHalf
    deck(h, 0, 2 * w, -w, 0)
    b.box(timber, 0, h - 0.34, -0.15, 2 * w, 0.26, 0.24)
    b.box(timber, 0, h - 0.34, -w + 0.15, 2 * w, 0.26, 0.24)
    for (const side of [-1, 1]) {
      this.rail(part, 0, side * 1.33, -1.33, side * 1.33, 1.33)
      deck(h, (side * (w + opening)) / 2, w - opening, 0, w)
      this.rail(part, h, side * opening, 0, side * opening, rim)
      for (const px of [opening + 0.1, w - 0.16]) {
        b.box(timber, side * px, h - 0.33, 0, 0.18, 0.24, 2 * w)
      }
      b.beam(oak, [side * opening, h - 1.62, 0], [side * 1.85, h - 0.32, 0.98], 0.16)
      b.beam(timber, [side * opening, h - 2.1, 0], [side * opening, h - 0.32, -1.99], 0.18)
    }

    // Leave a gate in the outer rail for each connected trail, including forks.
    const exits = trailAngles([x, top, z]).map((turn) => ({
      u: Math.sin(turn - angle),
      v: Math.cos(turn - angle),
    }))
    const edge = (x: number, z: number, ex: number, ez: number) => {
      const dx = ex - x,
        dz = ez - z
      const cuts = [0, 1]
      for (const { u, v } of exits) {
        for (const offset of [-railOffset, railOffset]) {
          const t = (offset - x * v + z * u) / (dx * v - dz * u)
          if (t > 0 && t < 1 && (x + t * dx) * u + (z + t * dz) * v > 0) cuts.push(t)
        }
      }
      cuts.sort((a, b) => a - b)
      for (let i = 1; i < cuts.length; i++) {
        const a = cuts[i - 1],
          b = cuts[i]
        const mx = x + (dx * (a + b)) / 2,
          mz = z + (dz * (a + b)) / 2
        if (exits.some(({ u, v }) => mx * u + mz * v > 0 && Math.abs(mx * v - mz * u) < railOffset)) continue
        this.rail(part, h, x + dx * a, z + dz * a, x + dx * b, z + dz * b)
      }
    }
    edge(-rim, -rim, rim, -rim)
    for (const s of [-1, 1]) {
      edge(s * rim, -rim, s * rim, rim)
      edge(s * opening, rim, s * rim, rim)
    }
  }
  private makePath() {
    const { b } = this
    // Removing the supporting cliffs also removes their traversal geometry.
    // Looking for solid anchors only happens on terrain updates.
    for (const path of trail) {
      for (let k = 1; k < path.length; k++) {
        const [x, y, z] = path[k - 1],
          [ex, ey, ez] = path[k]
        const part = group(this.root, x, y, z)
        const anchors: Vec[] = []
        this.sections.push({ part, anchors })
        for (const t of [0, 0.5, 1]) {
          const px = x + (ex - x) * t,
            pz = z + (ez - z) * t
          const yaw = Math.atan2(altar[0] - px, altar[2] - pz)
          for (const side of [0, -0.42, 0.42]) {
            for (let j = 0; j < 40; j += 3) {
              anchors.push([px + Math.sin(yaw + side) * j, Math.max(0, y - 1), pz + Math.cos(yaw + side) * j])
            }
          }
        }
        if (ey !== y) {
          const from = path[k - 2]
          part.rotation.y = from ? Math.atan2(from[0] - x, from[2] - z) : 0
          this.makeLadder(part, ey)
          this.bake(part)
          continue
        }
        const n = Math.hypot(ex - x, ez - z),
          u = (ex - x) / n,
          v = (ez - z) / n
        const turn = Math.atan2(u, v)
        part.rotation.y = turn
        const broken = path === trail[1]
        const fromLadder = this.ladders.find((d) => d.x === x && d.z === z && d.top === y)
        const toLadder = path[k + 1] && path[k + 1][1] !== ey
        const incoming = trailAngles(path[k - 1]),
          outgoing = trailAngles(path[k])
        // Start clear of the opening, but underlap the platform at angled joints.
        const start = fromLadder ? 1.7 : 0,
          end = toLadder ? n - 1.44 : n
        const span = (a: number, limit: number) => {
          const len = limit - a
          this.solid(part, 0, -0.17, a + len / 2, 2.5, 0.17, len)
          const count = Math.ceil(len / 0.46)
          const step = len / count
          for (let j = 0; j < count; j++) {
            const c = [0x9f6038, 0x875336, 0xaa7042, 0x82502f, 0x945837][j % 5]
            b.box(c, 0, -0.088, a + step * (j + 0.5), 2.5 + 0.07 * Math.sin(j), 0.17, step - 0.014)
          }
          for (const side of [-1, 1]) {
            b.box(timber, side * 0.83, -0.32, a + len / 2, 0.21, 0.33, len + 0.03)
            const px = side * railOffset
            const enter = fromLadder
              ? landingInset(turn - fromLadder.part.rotation.y, px)
              : railInset(incoming, turn, side)
            const leave = toLadder ? end : n - railInset(outgoing, turn + Math.PI, -side)
            const railStart = a === start ? enter : a,
              railEnd = limit === end ? leave : limit
            this.rail(part, 0, px, railStart, px, railEnd)
            // The outside of a bend extends past the last straight plank.
            // Fit overlapping half boards under the joint and its corner post.
            for (const atStart of [true, false]) {
              const overhang = atStart ? -railStart : railEnd - n
              if (overhang <= 0) continue
              const extension = overhang + 0.1
              const cx = side * 0.625,
                cz = atStart ? -extension / 2 : n + extension / 2
              this.solid(part, cx, -0.2, cz, 1.25, 0.2, extension)
              b.box(0x875336, cx, atStart ? -0.1 : -0.105, cz, 1.25, 0.2, extension)
            }
          }
        }
        if (broken) {
          const gap = (2 * n) / Math.ceil(n / 0.46)
          span(start, n / 2 - gap)
          span(n / 2 + gap, end)
        } else span(start, end)
        // Cantilevered cross-bracing into the nearest wall.
        for (let t = start + 2; t < end; t += 5) {
          const px = x + u * t,
            pz = z + v * t
          const angle = Math.atan2(altar[0] - px, altar[2] - pz) - turn
          const dx = Math.sin(angle),
            dz = Math.cos(angle)
          if (broken && Math.abs(t - n / 2) < 1) continue
          for (let d = 1; d <= 33; d++) {
            const wx = px + (dx * v + dz * u) * d,
              wz = pz + (dz * v - dx * u) * d
            if (get(this.a, wx, y - 1, wz)) {
              const len = d + 1.2
              const foot = Math.min(12, 1 + len * 0.65)
              b.beam(timber, [0, -0.34, t], [dx * len, -0.85, t + dz * len], 0.36)
              b.beam(bronze, [0, -0.34, t], [dx * len, -foot, t + dz * len], 0.31)
              if (len > 7) {
                // Large spans over the gorge need a truss between the beams.
                const bays = Math.ceil(len / 5)
                for (let j = 1; j < bays; j++) {
                  const f = j / bays,
                    shift = f * len
                  const cross: Vec = [dx * shift, -0.34 - 0.51 * f, t + dz * shift]
                  b.beam(oak, cross, [dx * shift, -0.34 - (foot - 0.34) * f, t + dz * shift], 0.18)
                  const next = (j + 1) / bays
                  b.beam(
                    timber,
                    cross,
                    [dx * len * next, -0.34 - (foot - 0.34) * next, t + dz * len * next],
                    0.17,
                  )
                }
              }
              break
            }
          }
        }
        this.bake(part)
      }
    }
  }
  private makeGates() {
    const { b, lit } = this
    for (let i = 0; i < 4; i++) {
      const [x, y, z] = gates[i]
      const arch = group(this.root, x, y, z, i === 2 ? -Math.PI / 2 : 0)
      this.arches.push(arch)
      gate(arch, b, lit, sites[i].name, i === 0)
      for (const side of [-1, 1]) {
        this.column(arch, side * (i ? 2.82 : 3.86), 0, i ? 5.1 : 6.55, i ? 0.6 : 0.79)
        if (!i) this.column(arch, side * 6.32, 0, 4.95, 0.52)
      }
      this.solid(arch, 0, i ? 4.03 : 5.45, 0, i ? 7.8 : 10, 2.44, 1.4)
      if (i === 0) {
        for (let j = 1; j <= gateSteps.count; j++) {
          const depth = gateSteps.start - z - (j - 0.5) * gateSteps.depth
          const h = j * gateSteps.rise
          this.solid(arch, 0, 0, depth, gateSteps.width, h, gateSteps.depth)
          for (let k = -1; k <= 1; k++) {
            b.block((k + j) % 2 ? 0x99927c : 0x8f8b7a, k * 1.646, h / 2, depth, 1.638, h, 0.748)
          }
          for (const side of [-1, 1]) b.box(grey, side * 2.6, h / 2, depth, 0.34, h + 0.36, 0.76)
          this.walk.push({ x, z: z + depth - 0.375, y: h, u: 0, v: 1, w: 2.67, n: 0.75, part: arch })
        }
      } else if (i !== 3) {
        for (let j = -7; j <= 3; j++) b.box(0x915638, 0, -0.14, j * 0.45, 7.31, 0.25, 0.431)
        for (const s of [-1, 1]) {
          b.box(timber, 2.77 * s, -0.45, -0.91, 0.42, 0.53, 6.1)
          b.beam(red, [2.77 * s, -0.65, 1.7], [2.77 * s, -5.8, -5.7], 0.39)
        }
        this.walk.push({
          x: i === 2 ? x - 1.52 : x,
          z: i === 2 ? z : z + 1.52,
          y,
          u: i === 2 ? 1 : 0,
          v: i === 2 ? 0 : -1,
          w: 3.63,
          n: 4.82,
          part: arch,
        })
      }
      this.bake(arch)
    }
  }

  // Keep the centre and orientation in world space, including angled walkways.
  private solid(
    part: T.Group,
    x: number,
    bottom: number,
    z: number,
    w: number,
    h: number,
    d: number,
    kind: Solid['kind'] = 'box',
    yaw = 0,
  ) {
    const angle = part.rotation.y
    const sin = Math.sin(angle),
      cos = Math.cos(angle)
    this.solids.push({
      part,
      x: part.position.x + x * cos + z * sin,
      z: part.position.z + z * cos - x * sin,
      rx: w / 2,
      rz: d / 2,
      sin: Math.sin(angle + yaw),
      cos: Math.cos(angle + yaw),
      bottom: part.position.y + bottom,
      top: part.position.y + bottom + h,
      kind,
    })
  }
  private column(part: T.Group, x: number, z: number, height: number, width: number) {
    this.solid(part, x, 0, z, width * 1.6, 0.47, width * 1.6)
    this.solid(part, x, 0.45, z, width * 1.08, height - 0.45, width * 1.08, 'post')
  }
  blocked(x: number, y: number, z: number, radius: number, height: number) {
    for (const o of this.solids) {
      if (y >= o.top - 0.001 || y + height <= o.bottom + 0.001 || !o.part.visible) continue
      if (overlaps(o, x, z, radius, y, height)) return true
    }
    return false
  }
  floor(x: number, y: number, z: number) {
    let best = -Infinity
    for (const s of this.walk) {
      if (s.y > y + 0.43 || s.y <= best || !s.part.visible) continue
      const dx = x - s.x,
        dz = z - s.z
      const along = dx * s.u + dz * s.v
      if (along >= -0.1 && along <= s.n + 0.1 && Math.abs(dx * s.v - dz * s.u) <= s.w) best = s.y
    }
    for (const o of this.solids) {
      if (o.top <= best || !o.part.visible) continue
      if (o.kind === 'wheel') {
        // A player dropping onto the rim lands at its local height, rather
        // than hanging in the air beside the wheel's highest point.
        const dz = Math.max(0, Math.abs(z - o.z) - o.rz)
        if (dz >= 0.26) continue
        const dx = Math.max(0, Math.abs(x - o.x) - Math.sqrt(0.26 ** 2 - dz * dz))
        if (dx >= o.rx) continue
        const top = (o.bottom + o.top) / 2 + Math.sqrt(o.rx ** 2 - dx * dx)
        if (top <= y + 0.43 && top > best) best = top
      } else if (o.top <= y + 0.43 && overlaps(o, x, z, 0.26, o.top, 0)) best = o.top
    }
    return best
  }
  ladderAt(x: number, y: number, z: number) {
    return this.ladders.find((d) => {
      if (!d.part.visible || y < d.bottom || y > d.top + 0.001) return false
      const front = (x - d.x) * d.u + (z - d.z) * d.v
      const side = Math.abs((x - d.x) * d.v - (z - d.z) * d.u)
      if (y >= d.top - 0.001) return front >= -0.42 && front <= 0.82 && side <= 0.28
      return front > 0 && front <= 0.9 && side <= 0.83
    })
  }

  private makeRooms() {
    const { b, lit } = this
    for (let i = 0; i < 4; i++) {
      const [x, y, z] = sites[i].p
      const room = group(this.root, x, y, z, i === 2 ? -Math.PI / 2 : 0)
      this.rooms.push(room)
      if (i < 3) {
        // Lantern-lined halls with a clear central dig path.
        const last = [38, 31, 56][i]
        for (const side of [-1, 1]) {
          for (let d = 10; d < last; d += 7) {
            this.solid(room, side * 2.63, 0, d, 0.45, 3.3, 0.46)
            b.box(timber, side * 2.7, 1.6, d, 0.22, 3.3, 0.3)
            b.box(bronze, side * 2.47, 3.15, d, 0.73, 0.13, 0.22)
            lantern(b, lit, side * 2.2, 2.59, d, 0.35)
            b.box(grey, side * 2.59, 0.26, d, 0.55, 0.52, 0.62)
            b.block(bronze, side * 2.67, 0.61, d, 0.32, 0.13, 0.44)
            b.beam(oak, [side * 2.7, 2.84, d], [side * 1.6, 4.03, d], 0.16)
            b.box(timber, side * 2.7, 3.72, d, 0.26, 0.93, 0.28)
            if (side === 1) b.block(timber, 0, 4.16, d, 5.81, 0.31, 0.32)
          }
          for (const dz of [-7.5, -0.3, 7.5]) {
            pillar(b, side * 7.6, dz, 12.9, 0.98)
            this.column(room, side * 7.6, dz, 12.9, 0.98)
            b.box(green, side * 7.6, 12.97, dz, 2.53, 0.61, 2.53)
            b.box(red, side * 6.8, 5.52, dz, 2.1, 0.24, 0.33)
            b.post(brass, side * 5.93, 5.29, dz, 0.061, 0.41)
            lantern(b, lit, side * 5.93, 4.5, dz, 0.69)
          }
          // Silk standards on the back wall frame a different motif in each vault.
          const cloth = [0x1f706d, 0x972f1c, 0x214967][i]
          const edge = [0x75c6af, 0xe9a453, 0x85b9d4][i]
          const cx = side * 4.84
          b.box(cloth, cx, 7.34, -8.99, 2.34, 9.43, 0.099)
          b.box(bronze, cx, 12.08, -8.98, 2.98, 0.18, 0.25)
          for (const j of [-1, 1]) {
            b.box(edge, cx + 1.03 * j, 7.35, -8.92, 0.058, 9.39, 0.047)
            lit.box(edge, cx + j * 0.39, 5.41, -8.89, 1.143, 0.046, 0.042, 0, 0.785 * j)
            lit.box(edge, cx + j * 0.39, 6.19, -8.89, 1.143, 0.046, 0.042, 0, -0.785 * j)
          }
          for (let k = -5; k <= 5; k++) {
            const h = (5 - Math.abs(k)) * 0.208
            b.box(cloth, cx + k * 0.21, 2.6 - h / 2, -8.99, 0.21, h + 0.12, 0.102)
            b.box(edge, cx + k * 0.21, 2.65 - h, -8.919, 0.21, 0.18, 0.041)
          }
          lit.add(gem, edge, cx, 5.8, -8.85, 0.52, 0.88, 0.1)
          b.block(slate, 4.89 * side, 0.081, -8.3, 5.13, 0.254, 1.68)
          b.block(grey, 4.89 * side, 0.383, -8.3, 4.94, 0.35, 1.51)
          b.block(bronze, 4.89 * side, 0.55, -8.3, 5.07, 0.057, 1.61)
          b.block(stone, 4.89 * side, 0.655, -8.3, 5.1, 0.151, 1.65)
          for (let k = 0; k < 7; k++) {
            const x = (2.84 + k * 0.685) * side
            b.block(granite, x, 0.383, -7.533, 0.564, 0.247, 0.062)
            b.box(iron, x, 0.383, -7.495, 0.153, 0.153, 0.035, 0, 0.785)
            b.pin(x, 0.383, -7.477, 0.082)
          }
          this.solid(room, 4.89 * side, 0, -8.3, 5.1, 0.725, 1.65)
          this.offerings(room, side)
          b.block(timber, cx, 12.26, -8.91, 5.67, 0.29, 0.33)
          for (const k of [-1, 1]) {
            b.post(bronze, cx + 1.43 * k, 12.69, -8.92, 0.081, 1.44)
            b.post(iron, cx + 1.53 * k, 6.16, -9.19, 0.19, 12.2)
          }
          for (let row = 0; row < 7; row++) {
            for (let j = 0; j < 4; j++) {
              const depth = 0.56 + 0.072 * Math.sin(j * 9 + row)
              b.block(
                j % 2 === row % 2 ? grey : slate,
                side * 9.55,
                0.446 + row * 0.897,
                -6.9 + j * 4.6,
                depth,
                0.88,
                4.57,
              )
            }
          }
          this.solid(room, side * 9.59, 0, 0, 0.69, 6.27, 18.4)
          b.block(granite, side * 9.54, 6.42, 0, 0.85, 0.31, 18.55)
          for (const dz of [-4.07, 3.83]) {
            const u = side * 9.03
            // Recessed wooden screens seated in the stone sidewalls.
            b.block(deep, u, 3.28, dz, 0.23, 4.95, 4.59)
            for (const sign of [-1, 1]) {
              b.block(oak, u - 0.13 * side, 3.36, dz + sign * 2.32, 0.27, 5.38, 0.26)
              b.block(worn, u - 0.15 * side, 3.36 + sign * 2.49, dz, 0.29, 0.25, 5.23)
              b.box(bronze, u - 0.31 * side, 3.36 + sign * 2.49, dz, 0.032, 0.072, 4.82)
            }
            for (let n = -4; n <= 4; n++) {
              b.box(worn, u - 0.145 * side, 3.32, dz + 0.489 * n, 0.099, 4.72, 0.059)
              b.box(cedar, u - 0.179 * side, 3.28 + 0.501 * n, dz, 0.118, 0.059, 4.38)
            }
            this.solid(room, u - 0.12 * side, 0.69, dz, 0.49, 5.28, 4.77)
          }
          for (let j = -4; j <= 4; j++) {
            b.block(j % 2 ? stone : granite, side * 4.97, -0.116, j * 1.97, 2.31, 0.334, 1.944)
            b.block(slate, side * 6.24, -0.073, j * 1.97, 0.178, 0.241, 1.936)
          }
        }
        for (const dz of [-7.5, -0.3, 7.5]) {
          b.box(timber, 0, 13.51, dz, 18.9, 0.73, 0.94)
          b.box(gold, 0, 13.08, dz, 17.3, 0.13, 0.51)
        }
      }
      if (i > 0) {
        pedestal(b, 0, 0, i === 3 ? 1.49 : 0.97)
        const diameter = i === 3 ? 3.54 : 2.31
        this.solid(room, 0, 0, 0, diameter, 0.685, diameter, 'post')
        const radius = i === 2 ? 3.35 : 2.77
        for (let j = 0; j < 32; j++) {
          const angle = (j * tau) / 32
          const sx = Math.sin(angle),
            sz = Math.cos(angle)
          b.box(stone, radius * sx, 0.051, radius * sz, radius * 0.192, 0.106, 0.44, angle)
          lit.box(
            j % 4 ? bronze : ivory,
            radius * sx,
            0.11,
            radius * sz,
            0.057,
            0.036,
            j % 4 ? 0.17 : 0.43,
            angle,
          )
        }
      }
      this.bake(room)
      if (i === 0) this.waterworks(room)
      if (i === 1) this.bellhouse(room)
      if (i === 2) this.skylight(room)
      if (i === 3) this.summit(room)

      const prize = group(room, 0, 1.32)
      this.prizes.push(prize)
      const c = [jade, 0xffba53, 0x89ceff, ivory][i]
      if (i === 0) {
        lit.add(hoop, c, 0, 0, 0, 0.94, 0.94, 0.94)
        for (let k = 0; k < 4; k++) b.box(gold, 0, 0, 0, 0.82, 0.06, 0.08, 0, (k * Math.PI) / 4)
      } else if (i === 2) {
        b.box(gold, 0, 0, 0, 0.71, 0.37, 0.71)
        b.box(deep, 0, -0.17, 0, 0.74, 0.079, 0.74)
        lit.add(hoop, c, 0, 0.29, 0, 0.42, 0.42, 0.58)
      } else {
        lit.add(gem, c, 0, 0, 0, 0.59, 0.97, 0.59)
        b.add(hoop, gold, 0, 0, 0, 1.24, 1.24, 1.24, Math.PI / 3)
      }
      for (let k = 0; k < 9; k++) {
        const a = (k * tau) / 9
        lit.add(gem, c, 0.74 * Math.sin(a), 0.54 * Math.sin(a * 3), 0.74 * Math.cos(a), 0.069, 0.114, 0.069)
      }
      this.bake(prize)
      const camp = group(this.root, ...salvage(i))
      this.recovered.push(camp)
      this.solid(camp, 0, 0, 0, 1.34, 0.83, 0.91)
      b.box(timber, 0, 0.39, 0, 1.26, 0.77, 0.81)
      for (const sign of [-1, 1]) b.box(gold, sign * 0.48, 0.41, 0, 0.09, 0.83, 0.87)
      b.box(bronze, 0, 0.65, 0, 1.34, 0.097, 0.91)
      lit.add(gem, c, 0, 1.14, 0, 0.53, 0.65, 0.53)
      this.bake(camp)
    }
  }

  private offerings(room: T.Group, side: number) {
    const { b, lit } = this
    const lights: number[] = []
    for (let k = 0; k < 11; k++) {
      const x = side * (3.01 + 0.376 * k),
        z = -8.32 + Math.cos(k * 9.03) * 0.245
      const height = 0.184 + 0.31 * (0.53 + 0.42 * Math.sin(k * 2.71))
      b.post(iron, x, 0.761, z, 0.317, 0.077)
      b.post(brass, x, 0.827, z, 0.214, 0.076)
      b.post(k % 3 ? 0xe7c89b : 0xbee5bb, x, 0.86 + height * 0.5, z, 0.143, height)
      b.post(iron, x, 0.879 + height, z, 0.022, 0.079)
      for (const j of [-1, 1])
        b.add(
          sphere,
          0xeedab0,
          x + j * 0.049,
          0.785 + height,
          z + 0.051,
          0.045,
          0.082 + 0.035 * Math.sin(k),
          0.033,
        )
      lit.add(flame, ivory, x, 0.988 + height, z, 0.144, 0.198, 0.144)
      lights.push(x, 0.988 + height, z)
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(lights, 3))
    const glow = this.halo.clone()
    glow.size = 1.1
    room.add(new T.Points(geo, glow))
    this.sources.push({
      part: room,
      p: room.localToWorld(new T.Vector3(side * 4.83, 1.45, -8.24)),
      power: 17,
      dist: 0,
    })
  }

  private waterworks(room: T.Group) {
    const { b, lit } = this
    const cx = 0.5,
      cy = 2.93,
      cz = -5.9
    this.solid(room, cx, 0.13, cz, 5.6, 5.6, 1.41, 'wheel')
    this.solid(room, cx, 2.61, cz, 0.66, 0.64, 3.06)
    // The narrow flume passes through the three original diggable cells.
    // Its lips open into a full-width stone catchment under the paddles.
    for (const side of [-1, 1]) {
      const x = cx + side * 0.765
      this.solid(room, x, 0, -1.63, 0.39, 0.35, 5.48)
      this.solid(room, cx + side * 3.23, 0, cz, 0.39, 0.35, 3.52)
      this.solid(room, cx + side * 1.98, 0, cz + 1.58, 2.56, 0.35, 0.36)
      for (let i = 0; i < 7; i++) {
        const z = 1.11 - (i + 0.5) * 0.782
        b.block(i % 2 ? granite : stone, x, 0.105, z, 0.38, 0.45, 0.772)
        b.block(slate, x, 0.335, z, 0.34, 0.029, 0.759)
        if (i % 2) {
          b.block(iron, x, 0.202, z, 0.405, 0.328, 0.105)
          b.post(0xac7040, x, 0.372, z, 0.061, 0.022)
        }
      }
      for (let i = 0; i < 4; i++) {
        const px = cx + side * (0.91 + i * 0.627)
        b.block(i % 2 ? stone : granite, px, 0.109, cz + 1.58, 0.616, 0.479, 0.36)
        b.block(grey, cx + side * 3.23, 0.105, cz + 1.3 - 0.87 * i, 0.39, 0.492, 0.849)
      }
    }
    this.solid(room, cx, 0, cz - 1.58, 6.1, 0.35, 0.36)
    b.block(granite, cx, 0.105, cz - 1.58, 6.11, 0.49, 0.36)

    // Two braced trestles, bearing blocks and pinned through-tenons.
    for (const side of [-1, 1]) {
      const z = cz + side * 1.01
      this.solid(room, cx, 0, z, 0.54, 3.35, 0.44)
      b.block(slate, cx, 0.124, z, 0.497, 0.43, 0.511)
      b.block(iron, cx, 0.379, z, 0.405, 0.13, 0.418)
      for (const s of [-1, 1]) {
        const foot = cx + s * 1.27
        b.block(granite, foot, 0.214, z, 0.67, 0.61, 0.66)
        b.block(slate, foot, 0.524, z, 0.59, 0.133, 0.59)
        b.block(iron, foot, 0.643, z, 0.44, 0.154, 0.44)
        this.solid(room, foot, 0, z, 0.67, 0.72, 0.66)
        b.beam(oak, [foot, 0.553, z], [cx + s * 0.035, 2.96, z], 0.273, 0.285)
        for (let i = 0; i < 4; i++) {
          this.solid(room, foot - s * (i + 0.5) * 0.307, 0.59 + i * 0.566, z, 0.51, 0.582, 0.29)
        }
        for (const t of [0.085, 0.48, 0.82]) {
          const x = foot - s * t * 1.235,
            y = 0.553 + t * 2.407
          b.block(iron, x, y, z, 0.31, 0.138, 0.329, 0, s * 0.474)
          b.pin(x, y, z + side * 0.17, 0.074, side)
        }
      }
      b.block(oak, cx, 1.64, z, 0.311, 2.89, 0.287)
      b.block(worn, cx, 0.66, z, 3.27, 0.218, 0.32)
      b.block(worn, cx, 1.69, z + 0.16 * side, 2.09, 0.227, 0.166)
      this.solid(room, cx, 0.55, z, 3.27, 0.22, 0.32)
      this.solid(room, cx, 1.575, z + 0.16 * side, 2.09, 0.23, 0.17)
      for (const s of [-1, 0, 1]) b.pin(cx + s * 0.705, 1.69, z + 0.251 * side, 0.105, side)
      b.block(oak, cx, cy - 0.269, z, 1.38, 0.337, 0.486)
      b.block(iron, cx, cy, z, 0.805, 0.707, 0.49)
      b.block(worn, cx, cy + 0.331, z, 0.95, 0.146, 0.53)
      for (const s of [-1, 1]) {
        b.block(iron, cx + s * 0.307, cy + 0.02, z, 0.088, 0.81, 0.557)
        b.pin(cx + s * 0.307, cy + 0.235, z + side * 0.285, 0.093, side)
        b.pin(cx + s * 0.307, cy - 0.202, z + side * 0.285, 0.093, side)
      }
      for (const [dz, diameter, depth, tint] of [
        [0.245, 0.555, 0.139, bronze],
        [0.342, 0.41, 0.088, iron],
        [0.401, 0.336, 0.118, brass],
        [0.495, 0.229, 0.15, iron],
      ])
        b.add(drum, tint, cx, cy, z + side * dz, diameter, depth, diameter, (side * Math.PI) / 2)
      b.pin(cx, cy, z + side * 0.577, 0.121, side)
    }
    b.add(drum, iron, cx, cy, cz, 0.32, 2.95, 0.32, Math.PI / 2)

    // Timber aqueduct, held by inclined beams entering the rear wall.
    for (const s of [-1, 1]) {
      const x = cx + 1.96 + s * 0.34
      b.block(worn, x, 5.84, -7.87, 0.112, 0.42, 4.42)
      b.beam(oak, [x, 5.51, -6.12], [x, 3.08, -9.98], 0.16, 0.16)
      for (let j = 0; j < 4; j++) b.block(iron, x, 5.82, -5.81 - j * 1.02, 0.14, 0.49, 0.112)
    }
    b.block(cedar, cx + 1.96, 5.54, -7.88, 0.81, 0.202, 4.36)
    b.block(iron, cx + 1.96, 5.51, -5.837, 0.856, 0.195, 0.12)

    for (let k = 0; k < 5; k++) {
      const z = 1.68 + k * 0.93
      b.block(k % 2 ? grey : granite, cx, -0.03, z, 1.51, 0.16, 0.91)
      for (const side of [-1, 1]) {
        b.block(k % 2 ? granite : grey, cx + side * 1.35, -0.051, z, 1.13, 0.181, 0.908)
        if (k < 3) b.box(brass, cx + side * 0.191, 0.059, z, 0.45, 0.016, 0.071, side * -0.61)
      }
    }
    this.bake(room)
    this.wheel.position.set(cx, cy, cz)
    room.add(this.wheel, this.flow)
    const step = tau / 20
    for (let j = 0; j < 20; j++) {
      const a = step * j,
        u = Math.sin(a),
        v = Math.cos(a)
      // Each radial bucket has an open mouth and two iron shoes.
      b.block(j % 2 ? worn : cedar, 2.53 * u, 2.53 * v, 0, 0.087, 0.498, 1.29, 0, -a)
      b.block(iron, 2.757 * u, 2.757 * v, 0, 0.133, 0.058, 1.343, 0, -a)
      for (const side of [-1, 1]) {
        const z = 0.458 * side,
          mid = a + step / 2
        const sx = Math.sin(mid),
          sy = Math.cos(mid)
        b.block(j % 2 ? oak : worn, 2.33 * sx, 2.33 * sy, z, 0.759, 0.315, 0.196, 0, -mid)
        b.block(iron, 2.441 * sx, 2.441 * sy, z + 0.109 * side, 0.768, 0.073, 0.028, 0, -mid)
        b.block(bronze, 2.197 * sx, 2.197 * sy, z + 0.106 * side, 0.691, 0.049, 0.025, 0, -mid)
        b.block(iron, 2.338 * u, 2.338 * v, 0.589 * side, 0.179, 0.359, 0.086, 0, -a)
        b.pin(2.323 * u, 2.323 * v, 0.635 * side, 0.098, side)
        if (j % 2 === 0) {
          b.block(worn, 1.289 * u, 1.289 * v, 0.361 * side, 0.159, 2.058, 0.143, 0, -a)
          b.block(iron, 1.99 * u, 1.99 * v, 0.36 * side, 0.206, 0.111, 0.176, 0, -a)
          b.block(brass, 0.699 * u, 0.699 * v, 0.36 * side, 0.173, 0.082, 0.161, 0, -a)
          b.pin(1.996 * u, 1.996 * v, 0.458 * side, 0.072, side)
        }
      }
      if (j % 2 === 0) b.add(cylinder, iron, 1.79 * u, 1.79 * v, 0, 0.083, 0.936, 0.083, Math.PI / 2)
    }
    b.add(drum, oak, 0, 0, 0, 0.934, 1.16, 0.934, Math.PI / 2)
    for (const side of [-1, 1]) {
      b.add(drum, iron, 0, 0, side * 0.51, 0.997, 0.131, 0.997, Math.PI / 2)
      b.add(drum, brass, 0, 0, side * 0.59, 0.83, 0.095, 0.83, Math.PI / 2)
      for (let j = 0; j < 8; j++)
        b.pin(0.338 * Math.sin((j * tau) / 8), 0.338 * Math.cos((j * tau) / 8), 0.646 * side, 0.067, side)
    }
    this.bake(this.wheel)
    this.makeWater(room, cx, cz, 6.14, 3.105, 0.194)
    this.makeWater(this.flow, cx, -1.61, 1.165, 5.413, 0.185)
    this.makeWater(this.flow, cx + 1.96, -7.858, 0.602, 4.32, 5.677)
    this.makeWater(this.flow, cx + 1.96, -5.72, 0.55, 0.992, 5.186, true)
    const mist = new T.BufferGeometry()
    mist.setAttribute('position', new T.BufferAttribute(new Float32Array(216 * 3), 3))
    this.drops = new T.Points(
      mist,
      new T.PointsMaterial({
        map: spotTexture(true),
        color: 0xc9f1fc,
        size: 0.091,
        opacity: 0.74,
        transparent: true,
        depthWrite: false,
      }),
    )
    this.drops.frustumCulled = false
    this.flow.add(this.drops)
  }

  private riverTime = { value: 0 }
  private drops?: T.Points<T.BufferGeometry, T.PointsMaterial>
  private makeWater(parent: T.Group, x: number, z: number, w: number, d: number, y: number, fall = false) {
    const g = new T.PlaneGeometry(w, d)
    const mat = new T.MeshStandardMaterial({
      color: fall ? 0x5d9992 : 0x234341,
      emissive: fall ? 0x173b40 : 0x061412,
      roughness: 0.217,
      metalness: 0.12,
      normalMap: this.textures[3] || null,
      side: T.DoubleSide,
    })
    if (mat.normalMap) {
      mat.customProgramCacheKey = () => 'yugong/wet-stone-channel/3'
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uSeconds = this.riverTime
        shader.uniforms.channel = { value: new T.Vector3(w, d, fall ? 1 : 0) }
        shader.fragmentShader =
          'uniform float uSeconds; uniform vec3 channel;\n' +
          shader.fragmentShader.replace(
            '#include <normal_fragment_maps>',
            `
            vec2 p = vNormalMapUv * channel.xy;
            float speed = mix(.46, 2.4, channel.z);
            vec2 a = vec2(.47*p.x, .42*p.y) + vec2(.064,speed*.52)*uSeconds;
            vec2 b = p*vec2(.215,.33) + vec2(-.042,speed*.19)*uSeconds;
            vec2 r = texture2D(normalMap,b).rg-.5;
            vec2 q = texture2D(normalMap,a+.13*r).rg-.5;
            vec3 ripple = vec3((q+r)*1.12 + .055*vec2(
              sin(16.*p.x+1.85*uSeconds), sin(16.*p.y+uSeconds*5.+6.*r.x)), 1.);
            normal = normalize(tbn*ripple);
            float edge = min(vNormalMapUv.x,1.-vNormalMapUv.x)*channel.x;
            float rim = 1. - smoothstep(0.,.054+abs(r.x)*.57,edge);
            float jet = smoothstep(.035,.176,r.x + q.y);
            diffuseColor.rgb += vec3(.36,.46,.47) * (jet*(.16+rim*.42)+.04*rim+channel.z*.36);
          `,
          )
      }
    }
    const mesh = new T.Mesh(g, mat)
    mesh.position.set(x, y, z)
    mesh.rotation.x = fall ? 0.061 : -Math.PI / 2
    parent.add(mesh)
  }
  private bellhouse(room: T.Group) {
    const { b, lit } = this
    for (const side of [-1, 1]) this.column(room, 3.33 * side, 0, 6.67, 0.64)
    this.solid(room, 0, 1.98, 0, 3.28, 3.5, 3.28, 'post')
    for (const side of [-1, 1]) pillar(b, 3.33 * side, 0, 6.67)
    b.box(red, 0, 6.51, 0, 8.8, 0.55, 0.64)
    roof(b, 0, 7.02, 0, 9.36, 1.38)
    this.bake(room)
    this.bell.position.y = 6.29
    room.add(this.bell)
    b.add(hoop, gold, 0, -0.39, 0, 1.05, 1.05, 1.97)
    b.add(roofCap, 0x76623c, 0, -2.39, 0, 2.93, 3.24, 2.93)
    for (const y of [-0.95, -1.36, -1.68, -3.41, -3.78, -4.03]) {
      const d = 1.51 - y * 0.39
      b.post(y === -4.03 ? green : gold, 0, y, 0, d, 0.16)
    }
    b.post(bronze, 0, -4.18, 0, 3.38, 0.19)
    for (let i = 0; i < 16; i++) {
      for (let j = 0; j < 3; j++) {
        const angle = (i * tau) / 16,
          r = 1.12 + j * 0.084
        b.add(gem, gold, r * Math.sin(angle), -2 - 0.49 * j, r * Math.cos(angle), 0.25, 0.28, 0.25)
      }
    }
    lit.post(0xe1912e, 0, -4.28, 0, 3.28, 0.061)
    this.bake(this.bell)
  }
  private skylight(room: T.Group) {
    const { b, lit } = this
    // A bronze astrolabe aligned with the two side mirrors.
    for (const r of [5.7, 4.1, 2.9]) b.add(hoop, bronze, 0, 4.86, -8.72, r, r, 2.54)
    for (let k = 0; k < 24; k++) {
      const theta = (tau * k) / 24
      const x = Math.sin(theta),
        y = Math.cos(theta)
      lit.box(0xbab071, 2.27 * x, 4.86 + 2.27 * y, -8.62, 0.053, k % 3 ? 0.41 : 0.69, 0.08, 0, -theta)
    }
    lit.add(gem, 0xb0e2e8, 0, 4.86, -8.68, 0.78, 1.51, 0.25)
    for (const side of [-1, 1]) {
      const x = side * 4.5
      pedestal(b, x, 0, 0.7)
      this.solid(room, x, 0, 0, 1.69, 2.39, 1.69, 'post')
      b.post(bronze, x, 1.04, 0, 0.18, 0.79)
      this.bake(room)
      const mirror = group(room, x, 1.55, 0)
      this.mirrors.push(mirror)
      b.add(cylinder, 0xc98d44, 0, 0, 0, 1.66, 0.14, 1.66, Math.PI / 2)
      b.add(hoop, gold, 0, 0, 0.071, 1.62, 1.62, 1.64)
      lit.add(cylinder, 0xffe3a1, 0, 0, 0.085, 1.36, 0.042, 1.36, Math.PI / 2)
      lit.box(white, 0, 0.18, 0.12, 1.04, 0.052, 0.012, 0, 0.74)
      this.bake(mirror)
      const ray = group(room)
      this.rays.push(ray)
      lit.beam(ivory, [x, 1.55, 0], [0, 1.28, 0], 0.078)
      this.bake(ray)
    }
    for (let k = 0; k < 3; k++) {
      const r = 5.8 - 1.33 * k
      b.add(hoop, k % 2 ? green : bronze, 0, 11.7 - 1.33 * k, 0, r, r, 5.2, Math.PI / 2)
      lit.add(hoop, 0xedb668, 0, 11.52 - 1.33 * k, 0, r, r, 0.74, Math.PI / 2)
    }
    this.bake(room)
    room.add(this.shaft)
    const shaft = new T.Mesh(
      new T.CylinderGeometry(0.89, 0.3, 12.8, 24, 1, true),
      new T.MeshBasicMaterial({
        color: 0xffedb9,
        transparent: true,
        opacity: 0.17,
        depthWrite: false,
        blending: T.AdditiveBlending,
      }),
    )
    shaft.position.y = 7.1
    this.shaft.add(shaft)
  }
  private summit(room: T.Group) {
    const { b, lit } = this
    for (let i = 0; i < 8; i++) {
      const a = (i * tau) / 8 + Math.PI / 8
      const x = Math.sin(a) * 5.9,
        z = Math.cos(a) * 5.9
      const h = z < -2 ? 6.5 : 3.4
      pillar(b, x, z, h, 0.61)
      this.column(room, x, z, h, 0.61)
      b.add(roofCap, deep, x, h + 0.35, z, 1.54, 0.66, 1.54)
      lit.add(gem, ivory, x, h + 0.93, z, 0.44, 0.68, 0.44)
      lantern(b, lit, x * 0.91, h - 1.1, z * 0.91, 0.38)
    }
    b.add(hoop, gold, 0, 4.61, -4.6, 6.91, 6.91, 5.16)
    lit.add(hoop, ivory, 0, 4.61, -4.6, 6.32, 6.32, 1.64)
    for (let i = 0; i < 16; i++) {
      const a = (i * tau) / 16
      b.box(gold, Math.sin(a) * 3.72, 4.61 + Math.cos(a) * 3.72, -4.6, 0.17, i % 2 ? 0.68 : 1.17, 0.26, 0, -a)
    }
    this.bake(room)
  }

  sync(s: Ruins) {
    if (s.solved[1] && !this.s.solved[1]) this.bellRing = this.last
    this.s = s
    for (let i = 0; i < sites.length; i++) {
      this.rooms[i].visible = !s.displaced[i]
      this.arches[i].visible = !s.displaced[i]
      this.prizes[i].visible = !s.solved[i] && (i !== 0 || s.sluice) && (i !== 2 || s.lit)
      this.recovered[i].visible = s.displaced[i] && !s.solved[i]
      if (s.displaced[i]) this.recovered[i].position.set(...sitePoint(s, i))
    }
    this.shaft.visible = s.lit
    // Puzzle progress survives a collapse, but running water needs an intact, open channel.
    this.flow.visible = this.rooms[0].visible && s.sluice && sluiceClear(this.a)
    for (let k = 0; k < 2; k++) this.rays[k].visible = s.mirrors[k]
    for (const { part, anchors } of this.sections) {
      part.visible = anchors.some(([x, y, z]) => get(this.a, x, y, z))
    }
  }
  waterLevel([x, y, z]: Vec) {
    if (!this.flow.visible) return 0
    const p = this.rooms[0].position
    return Math.max(0, 1 - Math.hypot(x - p.x, y - p.y, z - (p.z - 4)) * 0.041)
  }
  tick(t: number, camera: T.Camera) {
    const dt = Math.min(0.08, Math.max(0, t - this.last))
    this.last = t
    this.riverTime.value = t
    if (this.flow.visible && this.drops) {
      this.wheel.rotation.z -= dt * 0.74
      const data = this.drops.geometry.attributes.position
      for (let j = 0; j < data.count; j++) {
        const phase = (t * (0.81 + 0.08 * Math.sin(j * 13)) + j * 0.618) % 1
        const dist = j % 3 ? 1 : -1
        const x = 2.43 + 0.22 * Math.sin(j * 6.63) + phase * (dist * 0.16 + 0.79)
        const z = -5.79 + (0.23 + phase * 0.42) * Math.sin(31 * j)
        data.setXYZ(j, x, 5.64 - 5.48 * phase ** 1.73, z)
      }
      data.needsUpdate = true
    }
    const age = t - this.bellRing
    this.bell.rotation.z = age > 6 ? 0 : Math.sin(age * 7) * 0.32 * Math.exp(-age * 0.92)
    for (let i = 0; i < 2; i++) {
      const mirror = this.mirrors[i]
      const target = this.s.mirrors[i] ? ((i === 0 ? 1 : -1) * Math.PI) / 2 : 0
      mirror.rotation.y += (target - mirror.rotation.y) * (1 - Math.exp(-dt * 7))
    }
    let nearest = 28,
      site = -1
    for (let i = 0; i < 4; i++) {
      const p = this.prizes[i]
      p.position.y = 1.3 + 0.11 * Math.sin(t * 2.2 + i)
      p.rotation.y = t * 0.88
      if (!this.rooms[i].visible) continue
      const d = camera.position.distanceTo(this.rooms[i].position)
      if (i < 3) {
        const [x, y, z] = sites[i].p
        const visible = d < 83 || !get(this.a, x, y + 14, z)
        for (const obj of this.interiors[i]) obj.visible = visible
      }
      if (d < nearest) {
        nearest = d
        site = i
      }
    }
    for (const l of this.sources) l.dist = l.part.visible ? camera.position.distanceToSquared(l.p) : Infinity
    this.sources.sort((a, b) => a.dist - b.dist)
    for (let i = 0; i < this.candles.length; i++) {
      const point = this.candles[i],
        source = this.sources[i]
      const f = Math.min(1, Math.max(0, (22 - Math.sqrt(source.dist)) / 9))
      point.position.copy(source.p)
      point.intensity =
        source.power * f * (0.99 + 0.039 * Math.sin(t * 7 + source.p.x) + 0.029 * Math.cos(t * 4.6))
    }
    if (site === -1) {
      this.torch.position.set(gates[0][0], 4.27, gates[0][2] + 0.5)
      nearest = camera.position.distanceTo(this.torch.position)
    } else {
      this.torch.position.set(-1.84, 4.04, site ? 2.31 : -1.68)
      this.rooms[site].localToWorld(this.torch.position)
      this.rim.position.set(1.24, site ? 5.21 : 3.86, site ? -4.95 : -8.18)
      this.rooms[site].localToWorld(this.rim.position)
    }
    const gain = Math.min(1, Math.max(0, (27 - nearest) * 0.085))
    this.torch.color.setHex(site === 2 ? 0xb9e4fe : 0xffca91)
    this.torch.intensity = (site === -1 ? (this.arches[0].visible ? 14 : 0) : 36) * gain
    this.rim.intensity = site === -1 || site === 3 ? 0 : (site === 0 ? 42 : 68) * gain
    this.millLight.intensity = site === 0 ? 122 * gain : 0
  }
  updateShadows(t: number) {
    if (!this.millLight.intensity || this.nextShadow > t) return false
    this.millLight.shadow.needsUpdate = true
    this.nextShadow = t + (this.flow.visible ? 0.045 : 0.25)
    return true
  }
  dispose() {
    this.millLight.shadow.dispose()
    this.root.removeFromParent()
    for (const t of this.textures) t.dispose()
    const materials = new Set<T.Material>([this.wood, this.glow])
    this.root.traverse((obj) => {
      if (!(obj instanceof T.Mesh || obj instanceof T.Points)) return
      obj.geometry.dispose()
      for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) materials.add(mat)
    })
    for (const mat of materials) {
      if (mat instanceof T.MeshBasicMaterial || mat instanceof T.PointsMaterial) mat.map?.dispose()
      mat.dispose()
    }
  }
}
