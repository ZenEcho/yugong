import { camp } from '../shared/world.ts'
import * as T from 'three'
import { noise } from '../shared/terrain.ts'

const V = T.Vector3,
  TAU = 2 * Math.PI
type Point = T.Vector3
function rng(seed: number) {
  return () => ((seed = (Math.imul(1664525, seed) + 1013904223) | 0) >>> 0) / 4294967296
}

// Each species gets a single cutout texture. The pine image is one spray,
// the maple image is a single palmate leaf. Branches are always solid geometry.
export function foliageMap(maple: boolean) {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = c.height = 384
  const ctx = c.getContext('2d')!,
    rand = rng(718)
  ctx.lineCap = 'round'
  function stroke(x: number, y: number, u: number, v: number, w: number, value: number) {
    const level = Math.floor(value)
    ctx.strokeStyle = 'rgb(' + level + ',' + level + ',' + level + ')'
    ctx.lineWidth = w
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(u, v)
    ctx.stroke()
  }
  if (!maple) {
    stroke(192, 384, 192, 51, 9, 116)
    for (let branch = 0; branch < 17; branch++) {
      const side = branch % 2 ? 1 : -1
      const y = 374 - branch * 16
      const reach = (114 + rand() * 30) * (0.99 - branch / 28)
      const dx = branch === 16 ? 0 : side * reach
      const dy = branch === 16 ? -74 : -66 - rand() * 46
      stroke(192, y, 192 + dx, y + dy, 12, 146)
      for (let j = 0; j < 64; j++) {
        const t = rand(),
          len = (28 + rand() * 52) * (1 - 0.38 * t)
        const x = 192 + dx * t,
          v = y + dy * t
        const angle = Math.atan2(dx, -dy) + (rand() - 0.5) * 1.83
        stroke(
          x,
          v,
          x + Math.sin(angle) * len,
          v - Math.cos(angle) * len,
          2.3 + rand() * 4,
          121 + rand() * 93 + t * 41,
        )
      }
    }
  } else {
    stroke(192, 384, 192, 266, 9, 159)
    for (let i = -3; i <= 3; i++) {
      const a = i * 0.625
      const length = 241 - Math.abs(i) * 42 + rand() * 18
      const width = 37 - Math.abs(i) * 5
      ctx.save()
      ctx.translate(192, 273)
      ctx.rotate(a)
      ctx.fillStyle = ['#e5ddc8', '#efe8d4', '#fff9ed'][Math.abs(i + 1) % 3]
      ctx.beginPath()
      ctx.moveTo(0, 0)
      for (let k = 1; k <= 12; k++) {
        const t = k / 12
        const x = (k % 2 ? 1.21 : 0.81) * Math.sin(t * Math.PI) * width
        ctx.lineTo(x, -t * length)
      }
      for (let k = 11; k > 0; k--) {
        const t = k / 12
        const x = (k % 2 ? 1.16 : 0.87) * Math.sin(t * Math.PI) * width
        ctx.lineTo(-x, -t * length)
      }
      ctx.fill()
      stroke(0, 0, 0, -length * 0.91, 3.1, 171)
      for (let k = 1; k <= 5; k++) {
        const y = (length * k) / 7
        for (const side of [-1, 1]) stroke(0, -y, side * width * 0.73, -y - 22, 1.4, 209)
      }
      ctx.restore()
    }
  }
  const tex = new T.CanvasTexture(c)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

class Branches {
  pos: number[] = []
  rgb: number[] = []
  uv: number[] = []
  faces: number[] = []
  vert(p: Point, color: T.Color, shade: number, u = 0, v = 0) {
    this.pos.push(p.x, p.y, p.z)
    this.rgb.push(color.r * shade, color.g * shade, color.b * shade)
    this.uv.push(u, v)
  }
  stem(
    points: Point[], base: number, tip: number, sides: number, rand: () => number, tone: T.Color,
    subdivisions = base > 0.08 ? 3 : 1,
  ) {
    const curve = new T.CatmullRomCurve3(points)
    const steps = (points.length - 1) * subdivisions
    const rings = curve.getPoints(steps)
    // Transport the frame along the branch so the bark ridges stay continuous.
    const width = Array.from({ length: sides }, () => 0.86 + rand() * 0.25)
    let axis = new V(0, 0, 1)
    for (let k = 0; k <= steps; k++) {
      const t = k / steps,
        r = base * (1 - t) + tip * t
      const dir = rings[Math.min(k + 1, steps)]
        .clone()
        .sub(rings[Math.max(0, k - 1)])
        .normalize()
      if (Math.abs(axis.dot(dir)) > 0.98) axis = new V(1, 0, 0)
      const across = new V().crossVectors(dir, axis).normalize()
      axis = new V().crossVectors(across, dir).normalize()
      const start = this.pos.length / 3
      for (let j = 0; j < sides; j++) {
        const a = (TAU * j) / sides + t * 0.35
        const amount = r * width[j] * (0.96 + 0.08 * rand())
        const p = rings[k]
          .clone()
          .addScaledVector(axis, amount * Math.cos(a))
          .addScaledVector(across, amount * Math.sin(a))
        this.vert(p, tone, (0.66 + 0.72 * rand()) * (j % 3 === 0 ? 0.67 : 1), j / sides, t * 3.2)
        if (k) {
          const l = start + j,
            m = start + ((j + 1) % sides)
          this.faces.push(l - sides, m - sides, l, l, m - sides, m)
        }
      }
    }
  }
  spray(p: Point, dir: Point, across: Point, w: number, tone: T.Color) {
    const first = this.pos.length / 3
    const q = p.clone().add(dir)
    this.vert(p.clone().addScaledVector(across, -w * 0.51), tone, 0.47, 0, 0)
    this.vert(p.clone().addScaledVector(across, w * 0.51), tone, 0.66, 1, 0)
    this.vert(q.clone().addScaledVector(across, w * 0.53), tone, 1.22, 1, 1)
    this.vert(q.clone().addScaledVector(across, -w * 0.53), tone, 1.13, 0, 1)
    this.faces.push(first, first + 1, first + 2, first, first + 2, first + 3)
  }
  geometry() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.rgb, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    g.setIndex(this.faces)
    g.computeVertexNormals()
    return g
  }
  build(parent: T.Group, material: T.Material) {
    const mesh = new T.Mesh(this.geometry(), material)
    mesh.castShadow = mesh.receiveShadow = true
    parent.add(mesh)
  }
}

const bark = new T.Color(0x755843),
  twig = new T.Color(0x553d27)
function makeTree(
  seed: number,
  maple: boolean,
  size: number,
  mirrored: boolean,
  barkMaterial: T.Material,
  leafMaterial: T.Material,
) {
  const tree = new T.Group(),
    rand = rng(seed)
  const wood = new Branches(),
    leaves = new Branches()
  const sign = mirrored ? -1 : 1
  const greens = [0x6f935b, 0x487e64, 0x386352, 0x749858, 0x2f5b4b, 0x95af68]
  const reds = [0xff6820, 0xb82007, 0xdb340b, 0xff8f1b, 0xb72710, 0xee4712]
  const colors = (maple ? reds : greens).map((c) => new T.Color(c))
  const pick = () => colors[Math.floor(rand() * colors.length)]
  const trunk = (
    maple
      ? [
          [0, -0.24, 0],
          [0.15, 1.3, 0],
          [0.5, 2.6, 0.14],
          [0.32, 3.84, -0.23],
          [-0.33, 5.12, -0.44],
          [-0.51, 6.32, -0.21],
          [-0.03, 7.15, 0.32],
          [-0.38, 7.99, 0.31],
        ]
      : [
          [0, -0.22, 0],
          [-0.29, 0.78, 0],
          [-0.25, 1.94, -0.04],
          [0.32, 2.88, 0.27],
          [0.51, 3.64, 0.35],
          [-0.36, 4.75, 0.19],
          [-0.6, 5.42, -0.28],
          [-0.26, 6.43, -0.42],
          [0.73, 7.08, -0.06],
          [1.04, 7.89, 0.06],
        ]
  ).map(([x, y, z]) => new V(x * sign, y, z))
  wood.stem(trunk, maple ? 0.31 : 0.465, 0.061, 20, rand, bark)
  for (let i = 0; i < 11; i++) {
    const angle = (TAU * i) / 11 + rand() * 0.39
    const p = new V(Math.sin(angle), 0, Math.cos(angle))
    wood.stem(
      [
        new V(-0.13 * sign, 0.74, 0),
        p.clone().multiplyScalar(0.41).setY(0.18),
        p.clone().multiplyScalar(0.97).setY(0.04),
        p
          .clone()
          .multiplyScalar(1.2 + rand() * 0.9)
          .setY(-0.22),
      ],
      0.26,
      0.037,
      7,
      rand,
      bark,
    )
  }
  function crown(origin: Point, radius: number) {
    if (maple) {
      for (let i = 0; i < 56; i++) {
        const a = TAU * rand(),
          tilt = (0.8 - rand()) * 2
        const r = radius * Math.sqrt(rand())
        const base = origin.clone().add(new V(r * Math.sin(a), r * tilt * 0.72, r * Math.cos(a)))
        const angle = a + (rand() - 0.5) * 2
        const len = 0.22 + rand() * 0.28
        const dir = new V(Math.sin(angle), rand() * 1.5 - 1.12, Math.cos(angle))
          .normalize()
          .multiplyScalar(len)
        const axis = new V(Math.cos(angle), rand() * 2 - 1, -Math.sin(angle)).normalize()
        leaves.spray(base, dir, axis, len * 1.17, pick())
      }
    } else {
      for (let i = 0; i < 20; i++) {
        const a = (TAU * i) / 20 + rand() * 0.37
        const d = new V(Math.sin(a), 0, Math.cos(a))
        const base = origin.clone().addScaledVector(d, 0.15 * radius * rand())
        const reach = (0.72 + rand() * 0.53) * radius
        const tip = d
          .clone()
          .multiplyScalar(reach)
          .setY((rand() - 0.18) * radius * 0.95)
        const axis = new V(Math.cos(a), rand() * 2 - 1, -Math.sin(a)).normalize()
        leaves.spray(base, tip, axis, reach * 1.14, pick())
      }
    }
  }
  function limb(base: Point, a: number, len: number, lift: number, thick: number) {
    const d = new V(sign * Math.cos(a), 0, Math.sin(a))
    const side = new V(-d.z, 0, d.x)
    const turn = rand() - 0.5
    const points = [base]
    for (let i = 1; i <= 6; i++) {
      const t = i / 6
      const p = base
        .clone()
        .addScaledVector(d, len * t)
        .addScaledVector(side, (Math.sin(t * 4) * turn * 0.34 + (rand() - 0.5) * 0.063) * len)
      const dip = maple ? 0.31 : 0.14
      p.y += lift * t + Math.sin(t * Math.PI * 2) * dip + (rand() - 0.51) * 0.18
      points.push(p)
    }
    wood.stem(points, thick, 0.021, thick > 0.13 ? 9 : 6, rand, bark)
    for (let j = 0; j < (maple ? 6 : 5); j++) {
      const k = 2 + (j % 4),
        s = j % 2 ? 1 : -1
      const p = points[k]
      const q = p
        .clone()
        .addScaledVector(side, s * (0.39 + rand() * 0.71))
        .addScaledVector(d, 0.14 + rand() * 0.66)
      q.y += (maple ? 0.24 : 0.12) + rand() * (maple ? 1.08 : 0.43)
      const mid = p.clone().lerp(q, 0.52).addScaledVector(d, 0.15)
      mid.y -= 0.087
      wood.stem([p, mid, q], 0.036 + thick * 0.21, 0.012, 5, rand, twig)
      crown(q, (maple ? 0.54 : 0.63) + rand() * 0.38)
      const end = mid.clone().addScaledVector(d, -0.21 + rand() * 0.52)
      end.y += 0.15 + rand() * 0.35
      wood.stem([mid, end], 0.024, 0.009, 4, rand, twig)
      crown(end, 0.37 + 0.24 * rand())
    }
    crown(points[6], 0.89)
  }

  if (maple) {
    for (let i = 0; i < 15; i++) {
      const level = 2 + Math.floor(i / 3)
      limb(
        trunk[level],
        i * 2.4,
        3.2 - level * 0.25 + rand() * 0.46,
        1.54 + rand() * 0.61 - 0.29 * Math.max(0, level - 4),
        0.229 - level * 0.024,
      )
    }
    crown(trunk[7], 0.94)
  } else {
    // The lowest arm reaches over the path. The crown flattens near the sky.
    for (const [n, az, length, rise, width] of [
      [2, -0.26, 4.36, 0.87, 0.22],
      [3, 2.67, 3.62, 0.51, 0.19],
      [3, -1.82, 2.77, 0.39, 0.13],
      [4, 1.32, 2.14, 0.84, 0.15],
      [5, -0.84, 3.44, 0.36, 0.18],
      [5, -2.97, 2.94, 0.71, 0.17],
      [6, 0.39, 3.7, 0.48, 0.17],
      [7, -2.42, 2.56, 0.32, 0.13],
      [7, 2.26, 2.4, 0.61, 0.13],
      [8, -0.51, 2.49, 0.41, 0.11],
      [9, 3.12, 2.15, 0.13, 0.085],
      [9, -1.4, 1.47, 0.14, 0.089],
      [9, 0.43, 1.6, 0.16, 0.09],
    ])
      limb(trunk[n], az + (rand() - 0.5) * 0.17, length, rise, width)
    crown(trunk[9], 0.91)
  }

  // Ground cover and fallen leaves hide the joins between buttress roots.
  const grass = new T.Color(0x747c38)
  for (let i = 0; i < 94; i++) {
    const a = rand() * TAU,
      r = 0.36 + Math.sqrt(rand()) * 1.34
    const p = new V(Math.sin(a) * r, -0.067, Math.cos(a) * r)
    for (let j = 0; j < 6; j++) {
      const h = rand() * 0.37 + 0.18
      const s = rand() * TAU,
        dx = Math.sin(s),
        dz = Math.cos(s)
      const first = wood.pos.length / 3
      wood.vert(p, grass, 0.16)
      wood.vert(p.clone().add(new V(dz * 0.075, 0, -dx * 0.075)), grass, 0.52)
      wood.vert(p.clone().add(new V(dx * 0.24, h, dz * 0.24)), grass, 0.72 + rand())
      wood.faces.push(first, first + 1, first + 2)
    }
    if (maple) {
      const p = new V(Math.sin(a) * r * 2.44, -0.018, Math.cos(a) * r * 2.44)
      leaves.spray(
        p,
        new V(0.18 * Math.sin(a), 0, 0.18 * Math.cos(a)),
        new V(Math.cos(a), 0, -Math.sin(a)),
        0.24,
        pick(),
      )
    }
  }
  wood.build(tree, barkMaterial)
  leaves.build(tree, leafMaterial)
  tree.scale.setScalar(size / new T.Box3().setFromObject(tree).max.y)
  return tree
}

// A small procedural bark scan maps along each curved trunk and branch.
export function barkSurface() {
  const n = 192,
    pixels = new Uint8Array(n * n * 4)
  for (let i = 0; i < n * n; i++) {
    const u = (i % n) / n,
      v = Math.floor(i / n) / n
    const warp = noise(u * 14, v * 5)
    const split = Math.abs(noise(u * 32 + 1.1 * warp, v * 4))
    const detail = noise(u * 95, v * 13)
    const shade = Math.min(250, 117 + 83 * split + 43 * warp + 47 * detail + 19 * noise(u * 143, v * 114))
    pixels.set([shade, shade, shade * 0.96, 255], i * 4)
  }
  const map = new T.DataTexture(pixels, n, n)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.minFilter = T.LinearMipMapLinearFilter
  map.magFilter = T.LinearFilter
  map.generateMipmaps = map.needsUpdate = true
  return new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide, map })
}

export const foregroundStems = [
  { x: camp[0] - 15, z: camp[2] - 8, height: 9, seed: 829, maple: false, mirrored: false },
  { x: camp[0] + 13, z: camp[2] - 12, height: 6, seed: 231, maple: false, mirrored: true },
  { x: camp[0] + 9, z: camp[2] - 18.4, height: 5, seed: 183, maple: true, mirrored: false },
]

export function foregroundTrees(): T.Group {
  const root = new T.Group()
  root.name = '山门松枫'
  const wood = barkSurface()
  const foliage = (maple: boolean) =>
    new T.MeshLambertMaterial({
      vertexColors: true,
      map: foliageMap(maple),
      alphaTest: maple ? 0.24 : 0.29,
      side: T.DoubleSide,
      emissive: maple ? 0x290700 : 0x091710,
    })
  const needle = foliage(false),
    autumn = foliage(true)
  for (const { x, z, height, seed, maple, mirrored } of foregroundStems) {
    const tree = makeTree(seed, maple, height, mirrored, wood, maple ? autumn : needle)
    tree.position.set(x, 0, z)
    root.add(tree)
  }
  return root
}

export function disposeTrees(trees: T.Group) {
  const materials = new Set<T.MeshLambertMaterial>()
  trees.removeFromParent()
  trees.traverse((item) => {
    if (!(item instanceof T.Mesh)) return
    item.geometry.dispose()
    materials.add(item.material)
  })
  for (const material of materials) {
    material.map?.dispose()
    material.dispose()
  }
}

// A whole spray per card in the middle distance, built from the same
// needle and maple cutouts as the trees at the gate.
export function canopyMap(maple: boolean) {
  const tip = foliageMap(maple)
  if (!tip) return null
  const c = document.createElement('canvas')
  c.width = c.height = 384
  const ctx = c.getContext('2d')!,
    rand = rng(maple ? 184 : 847)
  ctx.lineCap = 'round'
  for (let i = 0; i < 30; i++) {
    const angle = (rand() - 0.5) * 2.25,
      d = 0.34 + rand() * 0.6
    const x = 192 + Math.sin(angle) * d * 171
    const y = 343 - d * (110 + 160 * Math.cos(angle))
    ctx.strokeStyle = '#9b9471'
    ctx.lineWidth = 1.15 + 1.27 * rand()
    ctx.beginPath()
    ctx.moveTo(192 + (x - 192) * 0.21, 344 - (i % 7) * 7)
    ctx.quadraticCurveTo(192 + (x - 192) * 0.46, (y + 344) * 0.53, x, y)
    ctx.stroke()
    for (let j = 0; j < (maple ? 9 : 2); j++) {
      const size = maple ? 19 + rand() * 29 : 62 + rand() * 44
      const h = 0.65 + rand() * 0.39
      ctx.save()
      ctx.translate(192 + (x - 192) * h + (rand() - 0.5) * 44, 364 + (y - 364) * h)
      ctx.rotate(angle + (rand() - 0.5) * (maple ? 4.6 : 2.3))
      ctx.drawImage(tip.image, -size / 2, -size, size, size)
      ctx.restore()
    }
  }
  tip.dispose()
  const map = new T.CanvasTexture(c)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 2
  return map
}

// Tapered wood and crossing sprays keep depth and branch silhouettes from
// below, from the boardwalk and from above. Units are fractions of tree height.
export function groveTree(seed: number, maple: boolean) {
  const wood = new Branches(),
    leaves = new Branches(),
    rand = rng(seed)
  const branchColor = new T.Color(0x775940)
  const tone = new T.Color(0xffffff)
  const stem = [new V(0, -0.16, 0), new V(0, 0.14, 0)]
  const lean = (rand() - 0.5) * 0.33
  for (let k = 0; k < 7; k++) {
    stem.push(new V((lean * k) / 6 + Math.sin(k * 1.47) * 0.029, 0.29 + k * 0.105, (rand() - 0.5) * 0.044))
  }
  wood.stem(stem, maple ? 0.035 : 0.046, 0.009, 5, rand, branchColor)
  for (let k = 0; k < 9; k++) {
    const base = stem[2 + Math.floor(k * 0.75)]
    const angle = k * 2.39 + 0.6 * rand()
    const out = new V(Math.cos(angle), 0, Math.sin(angle))
    const tangent = new V(-out.z, 0, out.x)
    const width = (maple ? 0.23 : 0.39) * (0.82 + rand() * 0.51) * (1 - k / 14)
    const end = base.clone().addScaledVector(out, width)
    end.y += maple ? 0.21 + rand() * 0.09 : 0.042 + rand() * 0.077
    const elbow = base
      .clone()
      .lerp(end, 0.54)
      .addScaledVector(tangent, (rand() - 0.5) * 0.072)
    elbow.y -= 0.032
    wood.stem([base, elbow, end], 0.018, 0.005, 4, rand, twig)
    for (let j = 0; j < 5; j++) {
      const a = (j - 2) * 0.78
      const radial = out.clone().multiplyScalar(Math.cos(a)).addScaledVector(tangent, Math.sin(a))
      const side = new V(-radial.z, j % 2 ? 0.63 : -0.38, radial.x).normalize()
      const p = elbow.clone().lerp(end, 0.17 + 0.48 * rand())
      const len = (maple ? 0.32 : 0.29) * (0.9 + 0.35 * rand()) * (1 - 0.035 * k)
      const aim = radial
        .setY((maple ? 0.75 : -0.1) + rand() * 0.78)
        .normalize()
        .multiplyScalar(len)
      leaves.spray(
        p,
        aim,
        side,
        len * (maple ? 1.48 : 1.28),
        tone.clone().multiplyScalar(0.64 + 0.72 * rand() + k * 0.045),
      )
    }
  }
  return [wood.geometry(), leaves.geometry()]
}

// The two resolutions share attachment points, branch lengths and foliage
// outlines. Only bark tessellation, small forks and the inner sprays change.
export function alpineMaple(seed: number, near: boolean) {
  const wood = new Branches(), leaves = new Branches()
  const rand = rng(seed), grain = rng(seed + 58)
  const trunk = [new V(0, -0.17, 0), new V(0, 0.04, 0)]
  const lean = (rand() - 0.5) * 0.38
  for (let i = 0; i < 9; i++) {
    const t = i / 8
    trunk.push(new V(lean * t + 0.034 * Math.sin(t * 9), 0.21 + t * 0.71, 0.03 * Math.sin(t * 12)))
  }
  wood.stem(trunk, 0.034, 0.003, near ? 11 : 5, grain, bark, near ? 3 : 1)
  if (near) {
    for (let k = 0; k < 7; k++) {
      const a = k * 2.4, dx = Math.cos(a), dz = Math.sin(a)
      wood.stem([trunk[1], new V(0.031 * dx, 0.006, 0.031 * dz),
        new V(0.043 * dx, -0.028, 0.043 * dz), new V(0.032 * dx, -0.13, 0.032 * dz)],
        0.022, 0.009, 6, grain, bark, 2)
    }
  }
  for (let i = 0; i < 13; i++) {
    const t = i / 12
    const a = i * 2.4 + rand() * 0.52
    const base = trunk[3 + Math.floor(t * 7)]
    const out = new V(Math.cos(a), 0, Math.sin(a))
    const side = new V(-out.z, 0, out.x)
    const span = 0.245 * (0.77 + rand() * 0.48) * (1 - 0.67 * t)
    const lift = 0.21 * (1 - t) + rand() * 0.062
    const bend = (rand() - 0.5) * span * 0.49
    const arm = [base]
    for (let j = 1; j <= 4; j++) {
      const u = j / 4
      const p = base.clone().addScaledVector(out, u * span).addScaledVector(side, bend * Math.sin(u * 4.1))
      p.y += lift * u - 0.014 * Math.sin(u * Math.PI) + (rand() - 0.5) * 0.029
      arm.push(p)
    }
    wood.stem(arm, 0.016 - 0.01 * t, 0.002, near ? 6 : 3, grain, bark, near ? 2 : 1)
    for (let k = 0; k < 6; k++) {
      const origin = arm[1 + Math.floor(k * 0.64)]
      const angle = k === 5 ? 0 : (k % 2 ? -1 : 1) * (0.54 + 0.87 * rand())
      const dir = out.clone().multiplyScalar(Math.cos(angle)).addScaledVector(side, Math.sin(angle))
      const tip = origin.clone().addScaledVector(dir, span * (0.13 + 0.21 * rand()))
      tip.y += 0.029 + rand() * 0.056
      if (near) {
        const elbow = origin.clone().lerp(tip, 0.55).addScaledVector(out, 0.012)
        elbow.y -= 0.012
        wood.stem([origin, elbow, tip], 0.005, 0.0015, 4, grain, twig)
      } else wood.stem([origin, tip], 0.005, 0.0015, 3, grain, twig)

      const scale = 0.237 * (0.73 + rand() * 0.52) * (1 - t * 0.22)
      const shade = (0.76 + rand() * 0.68) * (0.7 + t * 0.38 + k * 0.054)
      for (let s = 0; s < 3; s++) {
        const az = a + angle + (s - 1) * (0.78 + rand() * 0.58)
        const tilt = 0.41 + (rand() - 0.45) * 0.85 + (s === 1 ? 0.21 : 0)
        const axis = new V(Math.cos(az), tilt, Math.sin(az)).normalize().multiplyScalar(scale)
        const across = new V(-Math.sin(az), (rand() - 0.5) * 2.4, Math.cos(az)).normalize()
        const tone = new T.Color(0.79 + rand() * 0.36, 1.01, 1.01 + rand() * 0.21).multiplyScalar(shade)
        if (near) {
          // A curved, folded spray keeps some volume when viewed edge-on.
          const first = leaves.pos.length / 3
          for (let row = 0; row < 3; row++) {
            for (let col = 0; col < 3; col++) {
              const p = tip.clone().addScaledVector(axis, row * 0.5).addScaledVector(across, (col - 1) * scale * 0.57)
              p.y += scale * (0.074 * row * (row - 1) - 0.22 * Math.abs(col - 1))
              leaves.vert(p, tone, 0.52 + 0.33 * row, col * 0.5, row * 0.5)
              if (!col || !row) continue
              const n = first + row * 3 + col
              leaves.faces.push(n - 4, n - 3, n, n - 4, n, n - 1)
            }
          }
        } else if (s !== 1) leaves.spray(tip, axis, across, scale * 1.2, tone)
      }
    }
  }
  return [wood.geometry(), leaves.geometry()]
}

// The leader leans towards +X in local space. All three resolutions grow
// from the same skeleton so an approaching pine keeps its crown outline.
export function windsweptPine(seed: number, level: number) {
  const wood = new Branches(), leaf = new Branches()
  const rand = rng(seed), grain = rng(seed + 121), tips = rng(seed + 480)
  const old = seed % 2 === 1
  const lean = old ? 0.29 : 0.17
  const trunk = [
    new V(0, -0.19, 0), new V(0, -0.015, 0), new V(0.021, 0.079, -0.009),
    new V(lean * 0.33, 0.155, -0.042), new V(lean * 0.49, 0.26, -0.057),
    new V(lean * 0.41, 0.39, 0.024), new V(lean * 0.53, 0.47, 0.03),
    new V(lean * 0.86, 0.57, -0.008), new V(lean * 0.96, 0.64, -0.029),
    new V(lean * 0.88, 0.72, -0.041), new V(lean * 0.91, 0.78, -0.036),
    new V(lean * 1.16, 0.85, 0.011), new V(lean * 1.34, 0.89, 0.038),
    new V(lean * 1.41, 0.951, 0.021),
  ]
  for (const p of trunk) {
    p.z *= old ? 1 : -1.35
    if (p.y > 0.15) p.z += 0.048 * rand()
  }
  wood.stem(trunk, 0.035, 0.002, level === 2 ? 17 : level ? 10 : 6, grain, bark, level + 1)
  if (level) {
    for (let i = 0; i < 8; i++) {
      const a = TAU * i / 8 + 0.24 * grain()
      const root = new V(Math.cos(a), 0, Math.sin(a))
      const length = 0.039 + 0.027 * grain()
      wood.stem([
        trunk[2], root.clone().multiplyScalar(0.026).setY(0.021),
        root.clone().multiplyScalar(length * 0.66).setY(-0.004),
        root.clone().multiplyScalar(length).setY(-0.036),
        root.clone().multiplyScalar(length * 0.38).setY(-0.092),
      ], 0.017, 0.002, 7, grain, bark, level)
    }
  }
  function fan(origin: Point, angle: number, length: number, rise: number, tint: T.Color) {
    const along = new V(Math.cos(angle), rise, Math.sin(angle)).normalize().multiplyScalar(length)
    const across = new V(-Math.sin(angle), (tips() - 0.5) * 2.1, Math.cos(angle)).normalize()
    if (level < 2) {
      leaf.spray(origin, along, across, length * 1.02, tint)
      return
    }
    const start = leaf.pos.length / 3
    const sag = length * (0.12 + tips() * 0.17)
    for (let row = 0; row <= 2; row++) {
      const t = row * 0.5
      for (let col = 0; col <= 2; col++) {
        const side = col - 1
        const p = origin.clone().addScaledVector(along, t).addScaledVector(across, side * length * 0.49)
        p.y += sag * (t * t - 0.68 * Math.abs(side))
        leaf.vert(p, tint, 0.54 + 0.62 * t, col * 0.5, t)
        const n = start + row * 3 + col
        if (row && col) leaf.faces.push(n - 4, n - 3, n, n - 4, n, n - 1)
      }
    }
  }
  // Wind-pruned lower boughs form separate shelves. The highest whorl
  // spreads sideways and its tips reach almost the same elevation.
  const arms = [
    // junction, direction, reach, vertical gain
    [4,  2.94, 0.38,  0.02],
    [5, -0.12, 0.53, -0.06],
    [5, -0.91, 0.36, -0.02],
    [7,  1.33, 0.43,  0.05],
    [7,  2.11, 0.32,  0.04],
    [8, -2.71, 0.47, -0.06],
    [8, -1.97, 0.38,  0.01],
    [9,  0.67, 0.42, -0.05],
    [9, -0.15, 0.44, -0.07],
    [10,-1.02, 0.36, -0.04],
    [10, 3.09, 0.39,  0.08],
    [11, 2.32, 0.32,  0.06],
    [11, 1.49, 0.35,  0.02],
    [12,-1.94, 0.28,  0.03],
    [12,-0.66, 0.29,  0.01],
    [13, 0.19, 0.25, -0.03],
    [13, 1.12, 0.13, -0.01],
    [13,-2.99, 0.16,  0.00],
  ]
  for (const [junction, direction, reach, gain] of arms) {
    const t = (junction - 4) / 9
    const az = (direction + (rand() - 0.5) * 0.34) * (old ? 1 : -1) + (old ? 0 : -0.69)
    const base = trunk[junction]
    const outward = new V(Math.cos(az), 0, Math.sin(az))
    const side = new V(-outward.z, 0, outward.x)
    const length = reach * (0.85 + 0.31 * rand()) * (old ? 1.08 : 0.85)
    const rise = gain + 0.045 * (rand() - 0.5)
    const bow = length * (0.41 * rand() - 0.19)
    const limb = [base]
    for (let k = 1; k <= 6; k++) {
      const u = k / 6
      const p = base.clone().addScaledVector(outward, length * u)
      p.addScaledVector(side, bow * Math.sin(u * 4.2) + (rand() - 0.5) * length * 0.051)
      p.y += rise * u + length * (0.042 * Math.sin(u * 7) - 0.13 * Math.sin(u * Math.PI))
      limb.push(p)
    }
    const radius = 0.0155 - 0.011 * t
    wood.stem(level ? limb : [base, limb[3], limb[6]], radius, 0.0016, level === 2 ? 7 : 4, grain, bark, level === 2 ? 2 : 1)
    const vitality = 0.56 + 0.38 * t + 0.45 * rand()
    for (let j = 0; j < 9; j++) {
      const a = j === 8 ? az : az + (j % 2 ? -1 : 1) * (0.52 + 1.08 * rand())
      const start = limb[3 + Math.floor(j * 0.38)]
      const span = 0.034 + length * (0.19 + rand() * 0.18)
      const end = start.clone().add(new V(Math.cos(a) * span, 0.016 + 0.046 * rand(), Math.sin(a) * span))
      const fork = start.clone().lerp(end, 0.55).addScaledVector(outward, 0.021)
      fork.y -= 0.014
      if (!level && j % 2) continue
      wood.stem(level ? [start, fork, end] : [start, end], radius * 0.35, 0.0009, level === 2 ? 4 : 3, grain, twig)
      const needles = new T.Color(0.88 + 0.39 * tips(), 1, 0.87 + 0.22 * tips()).multiplyScalar(vitality)
      if (!level) {
        fan(end, a, 0.147, 0.29, needles)
        fan(end, a + 1.12, 0.13, 0.07, needles)
        continue
      }
      const count = level === 2 ? 6 : 4
      const size = (0.69 + 0.37 * tips()) * (1 - 0.073 * t)
      for (let s = 0; s < count; s++) {
        const angle = a + (s - count * 0.5) * 1.08 + tips() * 0.55
        const origin = s === 0 ? end : s % 3 === 0 ? start : fork
        const reach = size * (0.044 + 0.048 * tips())
        const q = level === 2
          ? origin.clone().add(new V(Math.cos(angle) * reach, 0.038 * tips() - 0.012, Math.sin(angle) * reach))
          : origin
        if (level === 2) wood.stem([origin, q], 0.0018, 0.00048, 3, grain, twig)
        const l = size * (level === 2 ? 0.084 : 0.152)
        const tilt = 0.76 * tips() - 0.26
        fan(q, angle, l, tilt, needles)
        fan(q, angle + 1.21, l * 0.91, tilt + 0.36, needles)
        if (level === 2) fan(q, angle - 1.05, l * 0.84, tilt - 0.13, needles)
      }
    }
  }
  return [wood.geometry(), leaf.geometry()]
}
