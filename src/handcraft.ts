import { workGlove, workSleeve } from './workwear.ts'
import { oldSpade } from './spade.ts'
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const V = T.Vector3
const tau = Math.PI * 2
const { sin, cos, abs, max, min, exp, pow } = Math
const sat = (n: number) => max(0, min(1, n))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
function random(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}

type Surface = 'oak' | 'steel' | 'brass' | 'fabric' | 'leather' | 'edge'
type Point = [number, number, number, number?, number?, number?]
type P = [number, number, number]
export type Palette = Record<Surface, T.MeshStandardMaterial>

// Periodic grain fields let the scratches, pits and seams wrap around the grip.
function grain(kind: 'fabric' | 'steel' | 'leather') {
  const n = 256,
    canvas = document.createElement('canvas')
  canvas.width = canvas.height = n
  const ctx = canvas.getContext('2d')!,
    img = ctx.createImageData(n, n)
  const rnd = random(345),
    noise = Float32Array.from({ length: n * n }, () => rnd() - 0.5)
  function field(x: number, y: number) {
    const u = Math.floor(x),
      v = Math.floor(y)
    const f = (a: number, b: number) => noise[(a & 255) + ((b & 255) << 8)]
    return mix(mix(f(u, v), f(u + 1, v), x - u), mix(f(u, v + 1), f(u + 1, v + 1), x - u), y - v)
  }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const p = (y * n + x) * 4
      const scuff =
        field(x * 0.25, y * 0.25) * 0.8 + field(x * 0.5, y * 0.5) * 0.4 + field(x * 0.0625, y * 0.0625)
      const fleck = noise[p / 4]
      let l = 213 + scuff * 36 + fleck * 57
      if (kind === 'fabric') {
        const k = cos((x * tau) / 4),
          j = sin((y * tau) / 4)
        l += 17 * (k + j) + 19 * cos(((x + y) * tau) / 8)
      } else if (kind === 'leather') l += pow(abs(field(x / 8, y / 8)), 0.22) * 68 - 38
      else l += field(x / 2, y / 16) * 57 + field(x / 8, y / 32) * 18 - (fleck > 0.484 ? 59 : 0)
      img.data[p] = l
      img.data[p + 1] = l + (kind === 'steel' ? scuff * 14 : 0)
      img.data[p + 2] = l + (kind === 'steel' ? scuff * 24 : 0)
      img.data[p + 3] = 255
    }
  ctx.putImageData(img, 0, 0)
  for (let k = 0; k < (kind === 'fabric' ? 90 : 550); k++) {
    const x = rnd() * n,
      y = rnd() * n,
      a = kind === 'steel' ? (rnd() - 0.5) * 0.7 : rnd() * tau
    const d = kind === 'steel' ? 2 + pow(rnd(), 3) * 62 : 1 + rnd() * 10
    ctx.lineWidth = 0.28 + rnd() * 0.94
    ctx.strokeStyle = rnd() < 0.65 ? 'rgba(12,9,8,.48)' : 'rgba(255,255,255,.9)'
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + sin(a) * d, y + cos(a) * d)
    ctx.stroke()
  }
  return new T.CanvasTexture(canvas)
}

export function workshop() {
  const loader = new T.TextureLoader()
  const oak = loader.load('/materials/wood.jpg'),
    normal = loader.load('/materials/wood-normal.jpg')
  const steel = grain('steel'),
    leather = grain('leather'),
    fabric = grain('fabric')
  const textures = [oak, normal, steel, fabric, leather]
  for (const t of textures) {
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.anisotropy = 4
    if (t !== normal) t.colorSpace = T.SRGBColorSpace
  }
  const material = (map: T.Texture, m: number, r: number, b: number) =>
    new T.MeshStandardMaterial({
      map,
      metalness: m,
      roughness: r,
      vertexColors: true,
      side: T.DoubleSide,
      bumpMap: b ? map : null,
      bumpScale: b,
    })
  const palette: Palette = {
    oak: material(oak, 0, 0.81, 0),
    steel: material(steel, 0.66, 0.44, 0.00034),
    brass: material(steel, 0.61, 0.37, 0.00019),
    edge: material(steel, 0.7, 0.265, 0.00024),
    leather: material(leather, 0, 0.73, 0.00044),
    fabric: material(fabric, 0, 0.95, 0.00023),
  }
  palette.oak.normalMap = normal
  palette.oak.normalScale.set(0.68, 0.68)
  return {
    palette,
    dispose() {
      for (const t of textures) t.dispose()
      for (const mat of Object.values(palette)) mat.dispose()
    },
  }
}

// Parametric patches carry baked contact darkening in vertex colours. Merge
// the many independent pieces by material before uploading anything to WebGL.
export class Form {
  parts = new Map<Surface, T.BufferGeometry[]>()
  patch(mat: Surface, color: number, n: number, m: number, f: (u: number, v: number) => Point) {
    const pos = [],
      uv = [],
      rgb = [],
      ix = []
    const c = new T.Color(color)
    for (let j = 0; j <= m; j++)
      for (let i = 0; i <= n; i++) {
        const u = i / n,
          v = j / m,
          [x, y, z, value = 1, s = u, t = v] = f(u, v)
        pos.push(x, y, z)
        uv.push(s, t)
        rgb.push(value * c.r, value * c.g, value * c.b)
        if (i < n && j < m) {
          const a = j * (n + 1) + i,
            b = a + 1,
            d = a + n + 1
          ix.push(a, b, d, b, d + 1, d)
        }
      }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    g.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
    g.setIndex(ix)
    g.computeVertexNormals()
    if (!this.parts.has(mat)) this.parts.set(mat, [])
    this.parts.get(mat)!.push(g)
  }
  // Rings defined by (axial station, radius, edge wear, z shift, z scale).
  lathe(mat: Surface, c: number, profile: [number, number, number?, number?, number?][], n = 32) {
    this.patch(mat, c, n, profile.length - 1, (u, v) => {
      const [y, r, light = 1, z = 0, scale = 1] = profile[Math.round(v * (profile.length - 1))]
      const a = u * tau
      const tint = light * (0.95 + 0.044 * sin(a * 5 + 3 * y) + 0.027 * cos(11 * a - 17 * y))
      return [
        r * sin(a),
        y,
        z + r * cos(a) * scale,
        tint,
        mat === 'oak' ? 0.23 + y * 1.15 : u,
        mat === 'oak' ? 0.444 + u * 0.052 : y * 6,
      ]
    })
  }
  // A transported frame keeps the elliptical profile of each bent digit
  // perpendicular to its centreline, including around the back of the haft.
  cord(
    mat: Surface,
    c: number,
    path: P[],
    r: number | ((v: number) => number),
    n = 9,
    m = 12,
    flatten = 1,
    hint = new V(0, 1, 0),
    seam: -1 | 0 | 1 = 0,
  ) {
    const curve = new T.CatmullRomCurve3(path.map((p) => new V(...p)))
    const len = curve.getLength()
    const p = new V(),
      t = new V(),
      normal = hint.clone(),
      b = new V()
    const stitches: P[] = []
    this.patch(mat, c, n, m, (u, v) => {
      if (u === 0) {
        curve.getPoint(v, p)
        curve.getTangent(v, t)
        if (abs(normal.dot(t)) > 0.999) normal.set(0, 0, 1)
        b.crossVectors(t, normal).normalize()
        normal.crossVectors(b, t).normalize()
      }
      const a = u * tau
      let radius = typeof r === 'number' ? r : r(v)
      let wear = 1
      if (seam) {
        // Compressed folds at each joint. The leather on the outside of a
        // bend stretches into a smoother, paler ridge.
        const bent = v + 0.017 * sin(a + 14 * v) + 0.008 * cos(3 * a)
        const rise = seam * sin(a)
        const fold = (at: number) => exp(-((bent - at) ** 2) * 2300)
        const valley = fold(0.49) + fold(0.55) + fold(0.745) + 0.63 * fold(0.792)
        const ridge = fold(0.525) + fold(0.77)
        const edge = pow(max(0, cos(a - seam * tau * 3 / 16)), 128)
        radius *= 1 + (0.054 - 0.021 * rise) * (ridge - valley) + 0.062 * edge
        wear = 1 + 0.19 * rise + 0.18 * ridge - 0.33 * valley - 0.23 * edge
      }
      const w = normal
        .clone()
        .multiplyScalar(cos(a) * radius)
        .addScaledVector(b, sin(a) * radius * flatten)
        .add(p)
      if (seam && Math.round(u * n) === Math.round((seam > 0 ? 7 : 25) * n / 32))
        stitches.push([w.x, w.y, w.z])
      return [
        w.x,
        w.y,
        w.z,
        wear * ((mat === 'leather' ? 0.72 - 0.43 * pow(abs(cos(a)), 5) : 0.87) + 0.13 * sin(v * Math.PI)),
        seam ? u * (seam > 0 ? 0.72 : 1) : u * radius * 52,
        v * len * 7,
      ]
    })
    // Sample the displaced surface so the thread follows the knuckles
    // without floating off the fingertips or being buried in the palm.
    for (let i = 16; i < stitches.length * 0.89; i += 4)
      this.cord('fabric', 0xad865c, stitches.slice(i, i + 3), v => 0.00046 * (0.53 + 0.47 * sin(v * Math.PI)), 5, 4)
  }
  stud(p: P, r: number, c = 0xdaa958, mat: Surface = 'brass') {
    this.patch(mat, c, 12, 7, (u, v) => {
      const a = u * tau,
        b = v * 1.93 - 0.4
      return [
        p[0] + r * cos(a) * cos(b),
        p[1] + r * sin(a) * cos(b),
        p[2] + r * sin(b) * 0.64,
        0.47 + 0.8 * v,
        u,
        v * 0.3,
      ]
    })
  }
  finish(palette: Palette) {
    const item = new T.Group()
    for (const [mat, parts] of this.parts) {
      const geometry = mergeGeometries(parts, false)!
      for (const p of parts) p.dispose()
      const mesh = new T.Mesh(geometry, palette[mat])
      mesh.frustumCulled = false
      item.add(mesh)
    }
    return item
  }
}

// The head keeps the equipped tool's material even when the haft is fully forged.
const metals = [0xe6c599, 0x88827a, 0xb2b8b7, 0x4c5864, 0x407a71, 0xc7904d]
const bindings = [0x50473f, 0x67615c, 0x888a8c, 0x484948, 0x5b7167, 0x875637]
function shovel(f: Form, tier: number, variant: number, collar: number) {
  const rnd = random(239 + tier)
  const wood = tier === 0
  const bladeColor = metals[tier]
  const height = [0.263, 0.263, 0.28, 0.255, 0.26, 0.288][tier]
  const shoulder = 0.303
  const width = [0.094, 0.098, 0.095, 0.108, 0.108, 0.106][tier] * [1, 1.47, 1.13, 1.28][variant]
  const chips = Array.from({ length: wood ? 18 : 9 }, () => [
    rnd(),
    0.006 + rnd() * 0.032,
    0.001 + rnd() ** 3 * 0.008,
  ])
  function chip(u: number) {
    let indent = 0
    for (const [x, w, d] of chips) indent += d * max(0, 1 - abs(x - u) / w)
    return indent
  }
  // The forged edge follows the bowl's curvature and tapers to a worn bevel.
  const tip = variant === 2 ? 0.004 : [0.066, 0.078, 0.098, 0.04, 0.077, 0.088][tier]
  function blade(u: number, v: number, front = true, offset = 0): Point {
    const a = u * 2 - 1,
      s = abs(a)
    const y0 = shoulder + 0.023 * (1 - s ** 0.62) + 0.015 * pow(s, 16)
    const y1 =
      shoulder +
      height -
      tip * pow(s, tier === 2 ? 1.67 : 2.72) -
      (variant === 3 ? 0.064 * exp(-18 * a * a) : 0) -
      0.026 * pow(s, 15) -
      chip(u) * (0.95 - 0.09 * tier)
    const flare = variant === 1 ? 0.51 + 0.56 * v : variant === 2 ? 1 : 0.88 + 0.14 * sin(v * 2.2) - 0.07 * pow(v, 10)
    const x = width * a * flare
    const y = mix(y0, y1, v)
    const spine = exp(-(a * a) * 32) * pow(1 - v, 1.8)
    const bowl = (wood ? 0.042 : 0.051) * a * a * (1 - 0.65 * v) + 0.014 * spine
    const thickness = (wood ? 0.009 : 0.0046) * (0.99 - 0.48 * v) * (0.98 - 0.13 * s)
    const bevel = (1 - 0.77 * pow(v, 35)) * (1 - 0.45 * pow(s, 26))
    const z = bowl - 0.015 - 0.012 * v + 0.029 * v * v + (front ? 1 : -1) * thickness * bevel + offset
    // Dirtier heel and sides with silvered, worn cutting edges.
    let ao =
      0.9 -
      0.58 * spine -
      0.12 * a * a -
      0.33 * pow(1 - v, 4) -
      0.21 * pow(v, 4) -
      0.16 * pow(s, 8) +
      0.14 * pow(s, 16)
    ao += 0.035 * sin(152 * u + v * 7) + 0.058 * sin(v * 5 + u * 21) + 0.042 * cos(u * 207 + v * 94)
    if (wood) return [x, y, z, ao * 1.42, 0.135 + (y - 0.303) * 2.5, 0.386 + x * 0.665]
    return [x, y, z, ao + (pow(s, 35) + pow(v, 48)) * 1.8, u * 1.17, v * 1.51]
  }
  const mat = wood ? 'oak' : 'steel'
  const end = wood ? 0.904 : 0.948
  for (const side of [true, false]) {
    f.patch(mat, bladeColor, 60, 26, (u, v) => blade(u, v * end, side))
    f.patch('edge', wood ? 0x8c7f6d : 0xc4bfae, 90, 5, (u, v) => {
      const [x, y, z] = blade(u, mix(end, 0.985, v), side)
      return [x, y, z, (0.44 + 0.94 * v) * (0.91 + 0.12 * cos(u * 95 + v)), u * 1.35, v * 0.23]
    })
    f.patch('edge', 0xe3d9be, 90, 2, (u, v) => {
      const [x, y, z] = blade(u, 0.985 + 0.015 * v, side)
      return [x, y, z, 0.82 + 1.06 * v, u * 1.4, v * 0.05]
    })
  }
  for (const u of [0, 1]) f.patch(mat, bladeColor, 1, 30, (s, v) => blade(u, v, s === 1))
  for (const v of [0, 1])
    f.patch(v ? 'edge' : mat, v ? 0xd8ceb3 : bladeColor, 90, 1, (u, s) => blade(u, v, s === 1))
  function on(u: number, v: number, d = 0): P {
    const [x, y, z] = blade(u, v, true, d)
    return [x, y, z]
  }
  if (wood) {
    // Head pegs, iron ferrule and old splits around the triangular tang.
    for (const left of [true, false]) {
      const u = left ? 0.15 : 0.85
      for (const v of [0.944, 0.117]) f.stud(on(u, v, 0.0009), 0.0043, 0x928576, 'steel')
      f.cord(
        'steel',
        0x604f41,
        [on(u, 0.045), on(u, 0.17), on(u, 0.36)],
        (v) => 0.004 * (1 - 0.82 * v),
        7,
        5,
        0.66,
      )
    }
    for (let k = 0; k < 12; k++) {
      const u = rnd(),
        v = k % 2 === 0 ? 0.9 : 0.035
      const sign = k % 2 === 0 ? -1 : 1
      f.cord(
        'leather',
        0x403021,
        [on(u, v), on(u + 0.012, v + sign * 0.096), on(u + 0.008, v + sign * 0.27)],
        (t) => 0.0012 * (1 - t),
        5,
        6,
      )
    }
  }
  if (tier > 0)
    for (const sign of [-1, 1]) {
      const flip = (u: number) => 0.5 + sign * (u - 0.5)
      f.cord(
        'edge',
        tier > 2 ? 0xc49a5e : 0xb8b8ac,
        [on(flip(0.93), 0.044), on(flip(0.94), 0.38), on(flip(0.934), 0.67), on(flip(0.92), 0.89)],
        (v) => 0.0006 + 0.0042 * (1 - v),
        7,
        10,
      )
      f.stud(on(flip(0.81), 0.099, 0.001), 0.0056, collar)
      if (tier >= 2) {
        const p = (u: number, v: number) => on(flip(u), v, 0.001)
        const inlay = tier === 4 ? 0xafece1 : tier === 2 ? 0xa9a195 : tier === 5 ? 0x60391d : 0xecc47a
        f.cord(
          'brass',
          inlay,
          [p(0.58, 0.065), p(0.72, 0.16), p(0.76, 0.34), p(0.74, 0.53), p(0.66, 0.71)],
          (t) => 0.0055 * pow(1 - t, 0.8),
          9,
          22,
          0.5,
        )
        if (tier > 2) {
          f.cord(
            'brass',
            inlay,
            [
              p(0.585, 0.25),
              p(0.673, 0.295),
              p(0.7, 0.39),
              p(0.656, 0.448),
              p(0.609, 0.403),
              p(0.634, 0.36),
              p(0.66, 0.384),
            ],
            (t) => 0.0007 + 0.0019 * (1 - t),
            7,
            25,
          )
          f.cord(
            'brass',
            inlay,
            [p(0.92, 0.21), p(0.832, 0.33), p(0.84, 0.585), p(0.7, 0.75), p(0.5, 0.815)],
            0.0016,
            7,
            22,
          )
          if (tier === 3) {
            f.cord('brass', inlay, [p(0.5, 0.52), p(0.596, 0.61), p(0.5, 0.73)], 0.0021, 7, 3)
            for (const v of [0.3, 0.49, 0.69]) f.stud(p(0.893, v), 0.0045, 0xb58144)
          }
          if (tier === 4) {
            f.cord(
              'brass',
              inlay,
              [p(0.5, 0.475), p(0.572, 0.594), p(0.525, 0.668), p(0.549, 0.729), p(0.5, 0.809)],
              0.0025,
              9,
              4,
            )
            for (let j = 0; j < 3; j++) {
              const v = 0.285 + j * 0.129
              f.cord(
                'brass',
                0xb0864d,
                [p(0.923, v), p(0.845, v + 0.038), p(0.871, v + 0.066), p(0.794, v + 0.086)],
                0.00185,
                8,
                3,
              )
            }
          }
        }
      }
    }
  if (tier >= 3)
    f.stud(
      on(0.5, 0.616, 0.001),
      tier === 5 ? 0.014 : 0.011,
      [0, 0, 0, 0xecc689, 0x70ffed, 0x155959][tier],
      'edge',
    )
  if (tier === 5) {
    // A bronze solar seal, enclosing a polished green stone.
    const polar = (q: number, d: number) => on(0.5 + d * cos(q), 0.616 + d * 0.77 * sin(q), 0.001)
    const ring = Array.from({ length: 33 }, (_, i) => polar((tau * i) / 32, 0.081))
    f.cord('brass', 0x714421, ring, 0.0026, 7, 32)
    for (let i = 0; i < 12; i++) {
      const a = (i * tau) / 12
      f.cord(
        'brass',
        0x784423,
        [polar(a, 0.096), polar(a + 0.1, i % 2 === 0 ? 0.16 : 0.132)],
        (v) => 0.0023 * (1 - v * 0.78),
        7,
        2,
      )
    }
  }

}

// A crossbar lofted through elliptical stations can curve like a pick, or
// flare out to either side of a mallet. All coordinates are in grip space.
type Station = [x: number, radius: number, depth: number, height: number]
function workHead(f: Form, family: number, variant: number, tier: number, distant: boolean) {
  const iron = metals[tier]
  const trim = [0x8c7f6d, 0xb1aba0, 0xd6f3ef, 0xb28555, 0xe7bd73, 0xffdc92][tier]
  const accent = [0xe4b06d, 0x7be4d4, 0x8cc6ff, 0xffae73][variant]
  const crossbar = (mat: Surface, color: number, points: Station[], sides = 8) => {
    f.patch(mat, color, sides, points.length - 1, (u, v) => {
      const [x, r, d, y] = points[Math.round(v * (points.length - 1))]
      const a = (u + 0.5 / sides) * tau
      return [x, y + r * sin(a), d * cos(a), 0.86 + 0.19 * sin(a), x * 5, u]
    })
  }
  const bar = (half: number, y: number, r: number, color: number) => {
    crossbar('steel', color, [
      [-half, 0, 0, y], [-half, r, r, y], [half, r, r, y], [half, 0, 0, y],
    ])
  }
  if (family === 0) {
    // Distant shovel. Keep the fan, square edge and split tip legible.
    const w = [0.105, 0.153, 0.116, 0.134][variant]
    f.lathe(tier ? 'steel' : 'oak', iron, [
      [0.305, 0], [0.318, variant === 1 ? w * 0.5 : w * 0.86, 0.77, 0, 0.12],
      [0.488, w, 1, 0, 0.12], [variant === 2 ? 0.556 : 0.516, w * 0.9, 1.32, 0, 0.08],
      [variant === 3 ? 0.516 : 0.56, 0],
    ], 14)
    if (variant === 3) for (const sign of [-1, 1]) {
      f.cord('edge', trim, [[0, 0.51, 0], [0.07 * sign, 0.565, 0], [0.13 * sign, 0.491, 0]], 0.013, 5, 5)
    }
    return
  }
  if (family === 1) {
    const spread = [0.205, 0.19, 0.217, 0.228][variant]
    for (const side of [-1, 1]) {
      const x = side * spread
      const wide = variant === 3 && side < 0
      crossbar('steel', iron, [
        [0, 0.046, 0.035, 0.435], [x * 0.24, 0.037, 0.031, 0.438],
        [x * 0.55, 0.024, 0.023, 0.422], [x * 0.8, wide ? 0.052 : 0.014, 0.014, 0.388],
      ])
      crossbar('edge', trim, [
        [x * 0.8, wide ? 0.052 : 0.014, 0.014, 0.388], [x, wide ? 0.062 : 0, 0.001, 0.351],
      ])
      if (variant === 1)
        f.cord('edge', trim, [[x * 0.32, 0.429, 0], [x * 0.64, 0.457, 0], [x, 0.42, 0]], v => 0.022 * (1 - v), 7, 8)
    }
    if (variant === 2)
      f.lathe('edge', trim, [[0.431, 0.032], [0.5, 0.025], [0.595, 0]], 6)
  } else if (family === 2) {
    const width = [0.15, 0.161, 0.184, 0.195][variant]
    const n = variant === 3 ? 9 : variant === 0 ? 5 : 7
    bar(width, 0.428, 0.02, iron)
    if (variant === 1) bar(width, 0.38, 0.016, iron)
    for (let i = 0; i < n; i++) {
      const u = i * 2 / (n - 1) - 1
      const x = u * (width - 0.012)
      const y = variant === 3 ? 0.578 - u * u * 0.065 : variant === 2 ? 0.575 : 0.537
      f.cord('edge', trim, [
        [x, variant === 1 ? 0.38 : 0.418, 0], [x, 0.468, 0.003], [x * 1.08, y, 0.046],
      ], v => 0.014 * (1 - v ** 4), 6, distant ? 4 : 10)
      if (variant === 1)
        f.cord('steel', iron, [[x, 0.38, 0], [x, 0.411, 0.051], [x, 0.46, 0.084]], v => 0.012 * (1 - v ** 3), 6, 5)
    }
    if (variant === 2) bar(width, 0.474, 0.013, trim)
  } else if (family === 3) {
    // A folded hoe blade, with the lip curved towards or away from the grip.
    const w = [0.082, 0.104, 0.093, 0.139][variant]
    const profile = (u: number, v: number, side = 1): Point => {
      const a = 2 * u - 1
      const edge = variant === 2 ? 0.016 * cos(10 * Math.PI * u) : 0
      return [
        a * w * (0.48 + 0.52 * Math.sqrt(v)),
        0.395 + (variant === 1 ? 0.235 : 0.204) * v - 0.093 * v * v + edge * v ** 6,
        (variant === 1 ? -0.32 : 1) * (0.012 * a * a + 0.133 * v * v) + side * (0.01 - 0.009 * v),
        0.75 + 0.48 * v,
      ]
    }
    for (const side of [-1, 1]) {
      f.patch('steel', iron, 22, 9, (u, v) => profile(u, v * 0.86, side))
      f.patch('edge', trim, 22, 4, (u, v) => profile(u, 0.86 + v * 0.14, side))
      f.patch('brass', trim, 1, 11, (u, v) => profile((side + 1) / 2, v, 2 * u - 1))
    }
    bar(w * 0.55, 0.397, 0.019, trim)
    if (variant === 3) bar(w * 0.91, 0.464, 0.018, iron)
  } else if (family === 4) {
    const length = variant >= 2 ? 0.274 : 0.239
    const radius = 0.06 + variant * 0.005
    f.lathe('steel', iron, [
      [0.317, 0.025], [0.343, radius], [0.367, radius], [0.38, radius * 0.84],
      [0.347 + length, 0],
    ], 14)
    const flutes = variant === 2 ? 2 : 1
    for (let i = 0; i < flutes; i++) {
      f.patch('edge', trim, distant ? 32 : 82, 4, (u, v) => {
        const a = (variant === 1 ? -1 : 1) * u * tau * (variant === 2 ? 2.5 : 3.6) + Math.PI * i
        const r = (1 - u) * (radius * 0.85 + sin(Math.PI * v) * 0.029)
        return [r * sin(a), 0.362 + (length - 0.022) * u + 0.018 * v, r * cos(a), 1.4 - v, u * 3, v]
      })
    }
    if (variant === 3) bar(0.116, 0.384, 0.019, trim)
    if (variant === 1) for (const side of [-1, 1]) {
      f.cord('edge', trim, [[0.031 * side, 0.373, 0], [0.1 * side, 0.337, 0], [0.081 * side, 0.276, 0]],
        v => 0.022 * (1 - v ** 2), 7, 8)
    }
  } else {
    const half = [0.129, 0.153, 0.162, 0.182][variant]
    const r = [0.072, 0.081, 0.092, 0.095][variant]
    const n = variant === 2 ? 4 : 8
    for (const sign of [-1, 1]) {
      const x = sign * half
      crossbar('steel', iron, [
        [0, 0.056, 0.044, 0.43], [x * 0.37, 0.052, 0.046, 0.43],
        [x * 0.56, r * 0.95, r * 0.86, 0.43], [x * 0.88, r, r * 0.91, 0.43],
      ], n)
      crossbar('edge', trim, [
        [x * 0.86, r * 1.05, r * 0.98, 0.43], [x, r, r * 0.88, 0.43],
        [x * 1.035, r * 0.86, r * 0.75, 0.43], [x * 1.035, 0, 0, 0.43],
      ], n)
      if (variant === 1)
        crossbar('brass', accent, [
          [x * 0.57, r * 1.02, r * 0.91, 0.43], [x * 0.69, r * 1.03, r * 0.94, 0.43],
        ], n)
      if (variant === 3) for (const side of [-1, 1])
        f.cord('brass', accent, [[0, 0.435, 0.035], [x * 0.41, 0.43 + side * 0.075, 0.033], [x * 0.66, 0.43 + side * 0.09, 0]], 0.009, 6, 8)
    }
  }
  const y = family === 4 ? 0.346 : family === 3 ? 0.399 : 0.43
  const z = family === 5 ? 0.05 : family === 4 ? 0.072 : 0.032
  f.stud([0, y, z], 0.029, trim)
  if (!distant) {
    f.stud([0, y, z + 0.013], 0.018, accent, 'edge')
    for (let i = 0; i <= variant; i++)
      f.stud([(i - variant / 2) * 0.009, y, z + 0.024], 0.0032, iron, 'steel')
  }
}

export function forge(palette: Palette, tool: number, forgeLevel = 0, detailed = false) {
  return makeTool(tool, forgeLevel, false, detailed).finish(palette)
}

// Static props on the camp rack are batched into a single draw call.
export function rackTool(tool: number, level: number) {
  const pieces = [...makeTool(tool, level, true).parts.values()].flat()
  const geometry = mergeGeometries(pieces, false)!
  for (const g of pieces) g.dispose()
  return geometry
}

function makeTool(tool: number, forgeLevel: number, distant: boolean, detailed = false) {
  const f = new Form()
  const variant = Math.floor(tool / 6)
  const family = tool % 6
  const fittings = max(tool === 0 ? 0 : 1, min(5, Math.ceil(forgeLevel / 2)))
  // Wood or iron, polished steel, dark iron, then jade with a gold finish at max forge.
  const head = [family === 0 ? 0 : 1, 2, 3, max(4, fittings)][variant]
  const collar = fittings < 3 ? 0x655a4d : 0xc99446
  const hardware = bindings[fittings]
  if (detailed && tool === 0) oldSpade(f)
  else if (family === 0 && !distant) shovel(f, head, variant, collar)
  else workHead(f, family, variant, head, distant)

  // Strip tang, curved socket and tang pins. Its crown sits flush to the bowl.
  f.lathe('oak', fittings > 2 ? 0xa38369 : 0xf1cc9f, [
    [-0.62, 0.021],
    [-0.55, 0.019],
    [-0.17, 0.0189],
    [-0.099, 0.0183, 0.7],
    [0.078, 0.018, 0.67],
    [0.11, 0.0174, 1.2],
    [0.218, 0.0168, 1.45],
    [0.29, 0.0159],
  ])
  f.lathe('steel', hardware, [
    [0.222, 0.017, 0.36],
    [0.224, 0.0205, 0.8],
    [0.23, 0.0211, 1.27],
    [0.243, 0.02, 0.62],
    [0.27, 0.019, 0.97],
    [0.299, 0.0215, 0.78],
    [0.32, 0.024, 0.98, 0.002, 0.88],
    [0.339, 0.024, 0.92, 0.004, 0.76],
    [0.356, 0.019, 0.91, 0.004, 0.62],
    [0.404, 0.012, 1.19, 0, 0.8],
    [0.445, 0.003, 0.72, -0.005],
    [0.45, 0, 0.34, -0.006],
  ])
  for (const [y, r] of [
    [0.225, 0.0216],
    [0.287, 0.022],
    [0.302, 0.023],
  ]) {
    f.lathe('brass', collar, [
      [y - 0.005, r - 0.002, 0.38],
      [y - 0.004, r, 1.4],
      [y + 0.004, r, 0.99],
      [y + 0.006, r - 0.002, 0.39],
    ])
  }
  if (forgeLevel > 0) {
    // Thread bands are visible even on the steps between changes of metal.
    for (let i = 0; i < forgeLevel; i++) {
      const y = 0.113 + 0.0052 * i
      f.lathe('brass', i % 3 === 2 ? 0x6eebda : 0xf3c77e, [
        [y, 0.017], [y + 0.0015, 0.019], [y + 0.003, 0.017],
      ], 14)
    }
  }
  if (distant) {
    f.lathe('fabric', 0xac3823, [[0.17, 0.021], [0.218, 0.021]], 10)
    return f
  }
  const pin = detailed ? 0xb19a78 : undefined
  f.stud([0, 0.257, 0.0197], 0.0054, pin)
  f.stud([0, 0.346, 0.0185], 0.0056, pin)
  f.stud([0, 0.399, 0.0107], 0.0042, pin)
  // A continuous spiral of hide under the hand, a worn cloth binding above.
  function binding(y: number, loops: number, pitch: number, r: number, c: number, mat: Surface) {
    f.patch(mat, c, 29 * loops, 6, (u, v) => {
      const a = u * loops * tau,
        t = y + u * loops * pitch + v * pitch * 1.14
      const j = 1 - 0.045 * cos(0.86 * a) - 0.018 * sin(a * 2.6)
      const k = r * j + 0.002 * pow(v, 3)
      return [
        k * sin(a),
        t + 0.002 * cos(a) + 0.001 * sin(0.245 * a),
        k * cos(a),
        0.48 + 0.48 * sat(v * 5) + 0.32 * pow(v, 8),
        u * loops,
        v * 0.18,
      ]
    })
  }
  binding(-0.125, 15, 0.012, 0.0204, 0x5d3928, 'leather')
  binding(0.17, 5, detailed ? 0.0082 : 0.009, 0.0195, 0x87261a, 'fabric')
  for (const y of [0.162, 0.166, 0.218]) {
    if (detailed) {
      // Three strands wound together around the two ends of the binding.
      for (let i = 0; i < 3; i++) {
        const path: P[] = []
        for (let j = 0; j <= 172; j++) {
          const a = tau * j / 172
          const twist = a * 22 + tau * i / 3
          const r = 0.0195 + 0.0012 * sin(twist)
          path.push([r * sin(a), y + 0.0014 * cos(a * 2) + 0.0012 * cos(twist), r * cos(a)])
        }
        f.cord('fabric', [0x967550, 0xbaa077, 0xa68456][i], path, 0.00127, 7, 172)
      }
      continue
    }
    const path: P[] = []
    for (let i = 0; i <= 28; i++) {
      const a = (tau * i) / 28
      path.push([0.0192 * sin(a), y + 0.0014 * cos(a * 2), 0.0192 * cos(a)])
    }
    f.cord('fabric', 0xbf9f6b, path, 0.0024, 8, 38)
  }
  const knot: P[] = [
    [0.009, 0.207, 0.015],
    [0.017, 0.2, 0.017],
    [0.024, 0.197, 0.012],
    [0.023, 0.19, 0.009],
    [0.014, 0.19, 0.012],
    [0.014, 0.195, 0.021],
    [0.027, 0.19, 0.014],
  ]
  f.cord('fabric', 0x88251a, knot, 0.0066, 11, 26)
  return f
}

export function streamers(palette: Palette, detailed = false) {
  const f = new Form()
  for (const offset of [0, 0.009]) {
    const strip = (u: number, v: number): Point => {
      const x = 0.015 * u + v * (offset ? 0.039 : 0.017) + 0.009 * sin(6 * v) - 0.006
      const tear = detailed ? v ** 12 * (0.0016 * sin(u * 166) - 0.0033 * cos(u * 7)) : v * 0.005 * sin(u * 166)
      const y = -0.118 * v + 0.008 * cos(u * 5) * v + 0.01 * u + offset - 0.012 - tear
      const z = 0.007 * sin(5 * v + offset * 98) + 0.006 * sin(u * 4 - v * 7)
      const hem = detailed ? 0.44 * (2 * u - 1) ** 14 + 0.3 * v ** 18 : 0
      return [x, y, z, 0.55 + 0.13 * u + 0.26 * sin(v * 9) + v * 0.27 + hem, u * 0.28, v * 1.3]
    }
    f.patch('fabric', offset ? 0x802819 : 0xac3823, detailed ? 36 : 9, detailed ? 40 : 25, strip)
    if (detailed) for (let i = 1; i < 36; i += 2) {
      const [x, y, z] = strip(i / 36, 1)
      const drop = 0.0035 + 0.0027 * sin(i * 9)
      f.cord('fabric', 0xae4630, [
        [x, y, z], [x + 0.0004, y - drop * 0.32, z],
        [x + 0.0014 * cos(i), y - drop, z + 0.00075 * sin(i)],
      ], t => 0.00019 * (1 - t), 4, 4)
    }
  }
  const streamers = f.finish(palette)
  streamers.position.set(0.024, 0.196, 0.013)
  return streamers
}

export const wrist = new V(0.056, -0.021, 0.005)
export function glove(palette: Palette, detailed = false) {
  const f = new Form()
  if (detailed) {
    workGlove(f)
    return f.finish(palette)
  }
  const hide = 0x462e25,
    highlights = 0x664431
  // Heel of the hand, curved across the base of the thumb and knuckles.
  f.patch('leather', hide, 28, 18, (u, v) => {
    const a = tau * u,
      t = v * Math.PI
    const width = pow(max(0, sin(t)), 0.63)
    const x = 0.039 + 0.009 * cos(t) + 0.0225 * width * cos(a)
    const z = 0.003 + 0.03 * width * sin(a)
    return [x, 0.054 * -cos(t) - 0.003, z, 0.86 - 0.18 * cos(a * 3) * sin(t), u * 1.35, v]
  })
  for (let i = 0; i < 4; i++) {
    const h = 0.0354 - i * 0.023
    const r = [0.0128, 0.0133, 0.0122, 0.0114][i]
    const curl = [0.032, 0.033, 0.032, 0.029][i]
    const points: P[] = [
      [0.043, h - 0.007, -0.004],
      [0.025, h - 0.004, -0.025],
      [0.0, h + 0.001, -0.032],
      [-0.024, h + 0.004, -0.021],
      [-curl, h + 0.001, 0.001],
      [-0.026, h - 0.001, 0.021],
      [-0.011, h - 0.006, 0.031],
      [-0.004, h - 0.007, 0.031],
    ]
    // Joints narrow slightly under the stitched leather.
    f.cord(
      'leather',
      i % 2 ? 0x5b3e2e : 0x5c3e30,
      points,
      (v) => {
        const taper = Math.sqrt(sat((1 - v) * 8))
        return r * (1 + 0.047 * cos(7 * Math.PI * v) + 0.08 * (1 - v)) * taper
      },
      15,
      32,
      1.055,
    )
    const m = points.slice(1, 7).map(([x, y, z]) => [x * 1.34, y + 0.005, z * 1.34] as P)
    f.cord('leather', 0x4a3022, m, 0.00095, 6, 18)
    for (let k = 0; k < 7; k++) {
      const p = (a: number): P => [-(curl + r * 0.94) * cos(a), h + 0.005, -(curl + r * 0.96) * sin(a)]
      const q = -1.0 + k * 0.185
      f.cord('fabric', 0xdcaf78, [p(q), p(q + 0.107)], 0.0006, 5, 2)
    }
  }
  for (let j = 0; j < 7; j++) {
    const u = (i: number): P => [0.019 - i * 0.006, 0.026 + i * 0.002, 0.056 - 0.00021 * i * i]
    f.cord('fabric', 0xcb955f, [u(j), u(j + 0.54)], 0.0006, 5, 2)
  }
  const thumb: P[] = [
    [0.054, -0.018, 0.009],
    [0.038, 0.006, 0.026],
    [0.021, 0.022, 0.037],
    [0.004, 0.031, 0.046],
    [-0.015, 0.038, 0.043],
    [-0.028, 0.04, 0.034],
    [-0.033, 0.038, 0.025],
  ]
  f.cord(
    'leather',
    highlights,
    thumb,
    (v) => {
      const split = 1 - 0.06 * exp(-((v - 0.47) ** 2) * 495) - 0.075 * exp(-((v - 0.72) ** 2) * 380)
      return mix(0.026, 0.012, pow(v, 0.67)) * Math.sqrt(sat((1 - v) * 7)) * split
    },
    21,
    34,
    1.07,
    new V(0.2, 1, 0.05).normalize(),
  )
  f.cord(
    'leather',
    0x623922,
    [
      [0.046, 0.016, 0.044],
      [0.024, 0.03, 0.053],
      [0.003, 0.04, 0.058],
      [-0.016, 0.045, 0.055],
      [-0.027, 0.048, 0.043],
      [-0.036, 0.044, 0.031],
    ],
    0.001,
    6,
    25,
  )
  f.cord(
    'leather',
    0x51372a,
    [
      [0.047, -0.038, 0.018],
      [0.031, -0.018, 0.032],
      [0.017, 0.012, 0.042],
    ],
    0.001,
    6,
    9,
  )
  return f.finish(palette)
}

export function sleeve(palette: Palette, detailed = false) {
  const f = new Form()
  if (detailed) {
    workSleeve(f)
    return f.finish(palette)
  }
  const band = (mat: Surface, c: number, y: number, h: number, r: number, fold = 0, tilt = 0) => {
    f.patch(mat, c, 36, 14, (u, v) => {
      const a = u * tau
      const wear = sin(a * 4 + v * 1.3) * 0.044 + cos(a * 12 - v * 1.1) * 0.021
      const edge = pow(2 * v - 1, 4)
      const ripple = sin(v * 14 + 0.52 * sin(a * 3) + a) * 0.05 + 0.075 * cos(v * 24 - a * 2)
      const rad = r * (1 + wear + v * fold * 0.53 + ripple * fold - 0.068 * edge - 0.105 * pow(1 - v, 7))
      const l = (0.87 + 0.12 * cos(a * 5)) * (1 - 0.47 * edge) * (0.94 + ripple * 3)
      return [rad * cos(a), y + v * h + tilt * sin(a), rad * sin(a) * 0.86, l, u * 3, v * h * 11]
    })
  }
  band('leather', 0x462924, -0.019, 0.086, 0.042, 0.2)
  band('fabric', 0x7b6545, 0.009, 0.099, 0.047, 0.36, -0.004)
  band('fabric', 0x34484b, 0.065, 0.62, 0.063, 1)
  band('fabric', 0x5a6965, 0.081, 0.045, 0.068, 0.32, 0.006)
  band('leather', 0x442b22, 0.044, 0.039, 0.054, 0.12, 0.006)
  for (const y of [0.053, 0.073]) {
    for (let i = 0; i < 30; i++) {
      const point = (u: number): P => [0.055 * cos(u), y + 0.006 * cos(u), 0.048 * sin(u)]
      const a = (i * tau) / 30
      f.cord('fabric', 0xd3a47a, [point(a), point(a + 0.11)], 0.00078, 6, 3)
    }
  }
  return f.finish(palette)
}

export function reflections() {
  // A soft sky, two oblique glints and brown ground reflected in the steel.
  const w = 128,
    h = 64
  const pixels = new Uint16Array(w * h * 4)
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const u = i / w,
        v = j / h
      const sky = sat((v - 0.45) * 9)
      const horizon = exp(-((v - 0.55) ** 2) * 800)
      const light =
        15 * exp(-((u - 0.42) ** 2) * 1400 - (v - 0.63) ** 2 * 49) +
        7 * exp(-((u - 0.87) ** 2) * 1200 - (v - 0.53) ** 2 * 35)
      const values = [
        0.119 + 0.46 * sky + 0.8 * horizon + light,
        0.078 + 0.61 * sky + 0.68 * horizon + light * 0.91,
        0.046 + 0.84 * sky + 0.47 * horizon + light * 0.76,
        1,
      ]
      for (let c = 0; c < 4; c++) pixels[4 * (i + w * j) + c] = T.DataUtils.toHalfFloat(values[c])
    }
  const tex = new T.DataTexture(pixels, w, h, T.RGBAFormat, T.HalfFloatType)
  tex.mapping = T.EquirectangularReflectionMapping
  tex.needsUpdate = true
  return tex
}
