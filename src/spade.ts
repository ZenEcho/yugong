import type { Form } from './handcraft.ts'

type Point = [number, number, number, number, number, number]
const { sin, cos, exp, abs, max, min } = Math
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const bell = (x: number) => exp(-x * x)

// A single hewn scoop. Both faces, the smooth-over at the sides, the
// repairs and every iron fastening are evaluated on the same bowl.
export function oldSpade(f: Form) {
  function bowl(u: number, v: number, face = 1, lift = 0): Point {
    const a = 2 * u - 1,
      w = abs(a)
    const taper = 0.73 + 0.31 * Math.sqrt(0.05 + v) - 0.063 * v ** 9
    const x = a * 0.114 * taper
    const block = bell((w - 0.45) / 0.23)
    const base = 0.295 + 0.04 * w ** 1.2 + 0.022 * w ** 9 - 0.009 * block
    const chip =
      0.0023 * bell((u - 0.27) * 97) + 0.0038 * bell((u - 0.77) * 141) + 0.002 * bell((u - 0.83) * 184)
    const tip = 0.59 - 0.036 * w * w - 0.038 * w ** 13 - chip + 0.00065 * sin(207 * u + 2)
    const y = mix(base, tip, v)
    const raised = (0.048 * w ** 2.35 + 0.004 * block) * (1 - 0.68 * v)
    const thickness = (0.014 - 0.007 * v - 0.006 * v ** 12) * (1 - 0.29 * w ** 9)
    const ridge = 0.008 * bell(a * 3.6) * (1 - v) ** 2
    const tool = 0.00054 * sin(u * 53 + v * 0.71) + 0.00031 * sin(u * 131 - v * 1.56)
    const heel = 0.003 * bell((v - 0.07) * 18)
    const z =
      -0.02 -
      0.019 * v +
      0.037 * v * v +
      raised +
      ridge +
      tool +
      face * (thickness + heel + lift - 0.0028 * (w ** 40 + (1 - v) ** 39) * (1 - v))
    const shade =
      (0.88 + 0.06 * cos(53 * u + v * 0.7) + 0.04 * sin(131 * u - v * 3.3) + 0.12 * block) *
      (1.14 + 0.5 * w ** 27 - 0.36 * w ** 6 - 0.41 * (1 - v) ** 4) *
      (1 - 0.61 * bell(a * 3.6) * (1 - v) ** 2 - 0.6 * bell((v - 0.855) * 60))
    return [x, y, z, shade, 0.05 + 1.83 * y, 0.382 + x * 0.278 + 0.001 * sin(y * 25 + 3 * a)]
  }

  for (const face of [1, -1]) {
    f.patch('oak', 0xf4d1a0, 100, 42, (u, v) => bowl(u, 0.86 * v, face))
    // Darkened iron shoe wraps over both faces. Only the narrow polished
    // bevel receives the skill glow, exposing nicks along its silhouette.
    f.patch('steel', 0x666565, 132, 14, (u, v) => {
      const q = 0.85 + 0.129 * v + 0.0035 * (1 - v) * sin(u * 27 + 3)
      const [x, y, z] = bowl(u, q, face, 0.0029 * sin(min(1, v * 4) * 1.57))
      const patina = 0.76 + 0.18 * cos(51 * u + v) + 0.08 * sin(39 * v + 73 * u)
      const light = 0.33 + 0.65 * Math.sqrt(v) + 1.3 * bell((v - 0.074) * 26) + 0.56 * v ** 7
      return [x, y, z, patina * light, u * 1.54, 0.48 + 0.22 * v]
    })
    f.patch('edge', 0xaaa69e, 132, 4, (u, v) => {
      const [x, y, z] = bowl(u, 0.979 + 0.021 * v, face, 0.0029 * (1 - v))
      return [x, y, z, (0.7 + v) * (0.93 + 0.21 * sin(77 * u + v)), u * 1.54, v * 0.06]
    })
  }
  for (const sign of [0, 1]) {
    f.patch('oak', 0xd5a773, 7, 42, (s, v) => {
      const [x, y, z, l] = bowl(sign, 0.86 * v, 2 * s - 1)
      return [x, y, z, l * (0.62 + 0.39 * s), 0.05 + 1.83 * y, 0.402 + z * 0.29]
    })
    f.patch('steel', 0x766e61, 4, 20, (s, v) => {
      const [x, y, z] = bowl(sign, 0.85 + 0.15 * v, 2 * s - 1, 0.0029 * min(1, 8 * (1 - v)))
      return [x, y, z, 0.73 + 0.27 * s, s * 0.16, v * 0.22]
    })
  }
  f.patch('oak', 0xc7a279, 100, 7, (u, s) => {
    const [x, y, z, l] = bowl(u, 0, 2 * s - 1)
    return [x, y, z, l * 0.86, x * 1.9, 0.58 + z * 0.6]
  })
  f.patch('edge', 0x999389, 132, 1, (u, s) => bowl(u, 1, 2 * s - 1))
  const stud = (u: number, v: number, size: number) => {
    const [x, y, z] = bowl(u, v)
    f.stud([x, y, z + 0.0025], size * 1.49, 0x302822, 'steel')
    f.stud([x, y, z + 0.0043], size, 0xb0a391, 'steel')
  }
  for (const u of [0.098, 0.297, 0.718, 0.914]) stud(u, 0.896, 0.004)
  // A pair of irregular straps seat the socket in the wider shoulder.
  for (const side of [-1, 1]) {
    f.patch('steel', 0x6a6154, 29, 12, (u, v) => {
      const h = 0.165 + 0.118 * u + (v - 0.5) * (0.146 - 0.073 * u)
      const [x, y, z] = bowl(0.5 + side * (0.043 + 0.338 * u), h)
      const bead = (1 - (2 * v - 1) ** 16) * (1 - u ** 26)
      return [x, y, z + 0.0037 * bead, 0.36 + 0.46 * bead + 0.2 * sin(6 * u + 2 * v), u * 0.76, v * 0.158]
    })
    stud(0.5 + side * 0.327, 0.264, 0.005)
    stud(0.5 + side * 0.184, 0.213, 0.0037)
    for (let k = 0; k < 3; k++) {
      const start = 0.5 + side * (0.149 + 0.122 * k + 0.022 * sin(3 * k + side))
      const high = k % 2 === 0
      f.patch('oak', 0x483422, 3, 18, (s, v) => {
        const depth = (high ? 0.85 : 0.001) + (high ? -1 : 1) * v * (0.185 + ((0.11 * k) % 0.27))
        const u = start + 0.007 * sin(v * 6) + 0.002 * sin(v * 41) + 0.004 * (1 - v) * (s - 0.5)
        return bowl(u, depth, 1, 0.00068)
      })
    }
  }
}
