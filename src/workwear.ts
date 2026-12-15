import * as T from 'three'
import type { Form } from './handcraft.ts'

type P = [number, number, number]
type Sample = [...P, number, number, number]
const { sin, cos, exp, abs, pow, sqrt, min, max } = Math
const tau = 2 * Math.PI
const round = (x: number, exponent: number) => Math.sign(x) * pow(abs(x), exponent)
const bell = (x: number) => exp(-x * x)

// Lay each stitch along the actual surface, including the returns into the holes.
function sew(f: Form, point: (t: number, raised: number) => P, count: number, colour: number) {
  for (let i = 0; i < count; i++) {
    const path = [0, 0.2, 0.5, 0.74].map((t) =>
      point((i + t) / count, t === 0 || t > 0.7 ? -0.00039 : 0.00034),
    )
    f.cord('fabric', colour, path, 0.00041, 5, 5)
  }
}

export function workGlove(f: Form) {
  // Palm and heel blend into the cuff behind the thumb. The palm has a hollow
  // where the handle presses against it, a padded heel and a thumb gusset.
  f.patch('leather', 0x624532, 54, 42, (u, v) => {
    const a = tau * u,
      t = Math.PI * v,
      width = pow(max(0, sin(t)), 0.53)
    const x = 0.043 + 0.008 * cos(t) + 0.024 * width * round(cos(a), 0.8)
    const y = -0.053 * cos(t) - 0.004 + 0.004 * sin(a)
    const z = 0.032 * width * round(sin(a), 0.74)
    const crease = sin(a * 6 + v * 29 + 2 * sin(a * 4))
    return [x, y, z + 0.0013 * crease, 0.64 + 0.17 * crease - 0.24 * max(0, -cos(a)), u * 1.4, v]
  })

  // On a closed fist the pads are compressed against a 40 mm leather-wrapped
  // haft. Each knuckle rises over the preceding phalanx. The decreasing reach
  // and diagonal crease of the palm keep the little finger further back.
  const reach = [1.77, 1.89, 1.7, 1.33]
  const radius = [0.0116, 0.012, 0.0117, 0.0105]
  for (let i = 0; i < 4; i++) {
    const digit = (u: number, v: number, raised = 0): Sample => {
      const a = tau * u
      const theta = -2.92 + (2.92 + reach[i]) * v
      const taper = pow(max(0, 1 - pow(max(0, (v - 0.87) / 0.13), 2)), 0.42)
      const knuckle = 0.45 - i * 0.022
      const joint = 0.735 - i * 0.011
      const arc = v + 0.018 * sin(3 * a + i) + 0.01 * cos(2 * a - v * 34)
      const crease =
        bell((arc - joint) / 0.013) +
        0.76 * bell((arc - joint - 0.041) / 0.012) +
        0.8 * bell((arc - knuckle) / 0.016) +
        0.53 * bell((arc - knuckle + 0.044) / 0.022)
      const bone = bell((v - joint) / 0.075) + 0.72 * bell((v - knuckle) / 0.082)
      const seam = pow(max(0, cos(a - 0.66)), 93)
      const panel = pow(max(0, cos(a)), 4)
      const outside = round(cos(a), 0.8)
      const r = radius[i] * (1.08 - 0.105 * v + 0.035 * bone)
      const leather = r * (1 - 0.11 * crease + 0.067 * seam + 0.044 * sin(a * 4 + v * 11 + i))
      const radial = 0.0195 + r + 0.0012 * bone + (outside * leather + raised) * taper
      const h =
        [0.032, 0.0098, -0.011, -0.0313][i] +
        0.004 * sin(theta + 1.04) -
        0.004 * pow(v, 3) +
        i * 0.0016 * (v - 0.4)
      const y = h + round(sin(a), 0.84) * taper * (leather + raised)
      const x = -cos(theta) * radial + 0.006 * bell(v / 0.17)
      const z = sin(theta) * radial
      const shadow = 0.31 + 0.61 * max(0, outside) + 0.11 * bone
      const wear = 1 + 0.14 * panel + 0.31 * bone - 0.61 * crease - 0.45 * seam
      return [x, y, z, shadow * wear, u * 0.71 + i * 0.38, v * 1.34]
    }
    f.patch('leather', [0x73533b, 0x866349, 0x795842, 0x6a4d36][i], 34, 94, digit)
    sew(
      f,
      (t, d) => {
        const [x, y, z] = digit(0.074, 0.36 + t * 0.559, d + 0.00019)
        return [x, y, z]
      },
      13,
      0xad8a59,
    )
  }
  // Oppose the broad thumb across the index finger, ending just above
  // the middle knuckle.
  f.cord(
    'leather',
    0x89674b,
    [
      [0.064, -0.031, 0.009],
      [0.045, -0.01, 0.02],
      [0.031, 0.01, 0.029],
      [0.021, 0.027, 0.038],
      [0.002, 0.032, 0.048],
      [-0.019, 0.031, 0.046],
      [-0.031, 0.027, 0.039],
      [-0.039, 0.019, 0.027],
    ],
    (v) => {
      const joint = 1 + 0.092 * bell((v - 0.67) / 0.125) - 0.095 * bell((v - 0.762) / 0.026)
      const taper = sqrt(max(0, 1 - pow(max(0, (v - 0.864) / 0.136), 2)))
      return (0.024 - 0.0115 * v) * joint * taper * sqrt(min(1, 9 * v))
    },
    32,
    96,
    1.02,
    new T.Vector3(0.21, 1, 0.08).normalize(),
    -1,
  )
}

export function workSleeve(f: Form) {
  // Wide loose indigo fabric bunches behind the tighter wrist binding.
  f.patch('fabric', 0x3c4c51, 78, 80, (u, v) => {
    const a = u * tau
    const y = 0.056 + 0.62 * pow(v, 1.47)
    const helical = a + 2.9 * y + 0.13 * sin(76 * y)
    const fold = sin(8 * helical + 0.54 * sin(3 * a)) + 0.62 * cos(12 * a - 14 * y)
    const gather = sin(166 * y + 0.75 * cos(4 * a) + sin(7 * a))
    const strength = 0.77 * bell((y - 0.1) / 0.085)
    const expansion = T.MathUtils.smoothstep(y, 0.068, 0.11)
    const radius =
      0.034 +
      0.017 * expansion +
      0.047 * (1 - exp(-5.6 * (y - 0.056))) +
      expansion * (0.006 * fold + 0.006 * gather * strength)
    return [
      radius * cos(a),
      y,
      0.92 * radius * sin(a),
      0.86 + 0.2 * fold + 0.19 * gather * strength,
      u * 3.5,
      7 * y,
    ]
  })
  // A worn inset leather bracer, bound with a narrow, folded linen tape.
  const cuff = (u: number, v: number, raised = 0): Sample => {
    const a = tau * u
    const y = -0.022 + 0.103 * v + 0.005 * sin(a + 0.4) + 0.0012 * cos(5 * a)
    const wrinkle = sin(18 * v + 1.6 * cos(3 * a) + sin(a)) + 0.6 * sin(42 * v - 2 * a)
    const roll = bell((v - 0.072) / 0.042) + bell((v - 0.94) / 0.031)
    const r =
      0.039 +
      0.015 * v +
      0.0026 * wrinkle +
      0.0028 * roll +
      0.002 * cos(5 * a + v) -
      0.007 * pow(2 * v - 1, 16) +
      raised
    return [r * cos(a), y, r * 0.84 * sin(a), 0.73 + 0.23 * wrinkle + 0.35 * roll, u * 2.2, v]
  }
  f.patch('leather', 0x543525, 80, 54, cuff)
  for (const v of [0.11, 0.89])
    sew(
      f,
      (u, d) => {
        const [x, y, z] = cuff(u, v, d)
        return [x, y, z]
      },
      54,
      0xba935e,
    )
  f.patch('fabric', 0x998564, 148, 16, (u, v) => {
    const a = u * 2.32
    const width = 0.185 + 0.025 * sin(17 * u + v * 2)
    const y = 0.185 + u * 0.42 + v * width + 0.047 * sin(9 * u) + 0.055 * cos(10 * u)
    const [x, h, z] = cuff(a, y, 0.0019 + 0.0015 * u + 0.0006 * sin(13 * v + u * 43))
    const edge = pow(2 * v - 1, 8)
    return [x, h, z, 0.71 + 0.21 * cos(13 * v + 12 * u) - 0.27 * edge, 6 * u, 0.2 * v]
  })
}
