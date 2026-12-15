import * as T from 'three'
import { CHUNK } from '../shared/world.ts'
import { noise } from '../shared/terrain.ts'
import { maxOffset } from './geology.ts'

// Keep every chunk border coarse, even on the detailed side of an LOD
// transition. A dual vertex may move 40 cm off its grid plane, or 90 cm
// vertically where the trail crosses a riser (see mesh.worker).
function nearPlane(value: number, margin: number) {
  return Math.abs(value - CHUNK * Math.round(value / CHUNK)) <= margin
}

// The new point cannot push a wall into the clearance of a one-cell tunnel.
// Existing undercuts greater than 11 cm are allowed on the rock side only.
function project(a: number, b: number, offset: number) {
  const p = (a + b) * 0.5 + offset
  const plane = Math.round(a)
  if (plane !== Math.round(b)) return p
  return Math.min(Math.max(plane + 0.11, a, b), Math.max(Math.min(plane - 0.11, a, b), p))
}

// Split shared edges only once. Use endpoint tangent planes to round the
// outline and vary it along the grain without resampling the collision grid.
export function refineRock(base: T.BufferGeometry, fine = false) {
  const points = base.getAttribute('position').array
  const normals = base.getAttribute('normal').array
  const colors = base.getAttribute('color').array
  const wear = base.getAttribute('wear').array
  const index = base.index!.array
  const border = new Uint8Array(wear.length)
  for (let i = 0; i < border.length; i++) {
    border[i] =
      +nearPlane(points[i * 3], 0.41) |
      (+nearPlane(points[i * 3 + 1], wear[i] ? 0.91 : 0.41) << 1) |
      (+nearPlane(points[i * 3 + 2], 0.41) << 2)
  }
  const edges = new Map<number, number>()
  const faces: number[] = []
  function edge(a: number, b: number) {
    if (border[a] & border[b]) return -1
    const key = Math.min(a, b) * wear.length + Math.max(a, b)
    let vertex = edges.get(key)
    if (vertex === undefined) {
      vertex = wear.length + edges.size
      edges.set(key, vertex)
    }
    return vertex
  }
  // AB lies on the border, BC is split. Wind the remaining triangles
  // consistently whether CA is also a border edge or not.
  function rim(a: number, b: number, c: number, bc: number, ca: number) {
    faces.push(a, b, bc)
    if (ca < 0) faces.push(a, bc, c)
    else faces.push(a, bc, ca, ca, bc, c)
  }
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i],
      b = index[i + 1],
      c = index[i + 2]
    const ab = edge(a, b),
      bc = edge(b, c),
      ca = edge(c, a)
    if (ab >= 0 && bc >= 0 && ca >= 0) faces.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca)
    else if (ab < 0 && bc >= 0) rim(a, b, c, bc, ca)
    else if (bc < 0 && ca >= 0) rim(b, c, a, ca, ab)
    else if (ca < 0 && ab >= 0) rim(c, a, b, ab, bc)
    else faces.push(a, b, c)
  }
  const count = wear.length + edges.size
  const p = new Float32Array(count * 3),
    n = new Float32Array(count * 3)
  const color = new Float32Array(count * 3),
    tread = new Float32Array(count)
  p.set(points)
  n.set(normals)
  color.set(colors)
  tread.set(wear)
  // Break the straight one-metre lips left by the binary samples. Leave
  // the surveyed tread, skirt and all edges shared with other chunks fixed.
  for (let i = 0; !fine && i < wear.length; i++) {
    const j = 3 * i
    if (border[i] || wear[i] || p[j + 1] < 0) continue
    const x = p[j],
      y = p[j + 1],
      z = p[j + 2]
    const ridge = noise(0.97 * x - 0.61 * y, 0.82 * z + 0.67 * y)
    const slip = noise(0.81 * x + 0.85 * z, y * 1.34)
    const d = 0.13 * ridge - 0.027
    p[j] = project(x, x, n[j] * d + 0.074 * slip)
    p[j + 1] = project(y, y, n[j + 1] * d + 0.08 * slip)
    p[j + 2] = project(z, z, n[j + 2] * d - 0.065 * slip)
  }
  const a = new T.Vector3(),
    b = new T.Vector3(),
    normal = new T.Vector3(),
    delta = new T.Vector3()
  for (const [key, mid] of edges) {
    const u = Math.floor(key / wear.length),
      v = key % wear.length
    const s = 3 * u,
      t = 3 * v,
      j = 3 * mid
    const x = (p[s] + p[t]) * 0.5
    const y = (p[s + 1] + p[t + 1]) * 0.5
    const z = (p[s + 2] + p[t + 2]) * 0.5
    const path = (tread[mid] = (wear[u] + wear[v]) * 0.5)
    a.fromArray(n, s)
    b.fromArray(n, t)
    normal.addVectors(a, b)
    if (normal.lengthSq() < 0.001) normal.copy(a)
    normal.normalize().toArray(n, j)
    delta.set(p[t] - p[s], p[t + 1] - p[s + 1], p[t + 2] - p[s + 2])
    const length = Math.min(delta.length(), 1)
    const bend = (b.dot(delta) - a.dot(delta)) * 0.125
    // Near the camera the ledges break into thinner plates. Recess
    // the joints rather than rounding all of the subdivided edges.
    const stone = noise(x * 2.16 + 0.76 * y, z * 1.82 - 1.31 * y)
    const plate = Math.abs(noise((y + 0.34 * x - 0.17 * z) * 2.3, 0.67 * x + 0.49 * z))
    const joint = 1 - T.MathUtils.smoothstep(plate, 0.025, 0.23)
    const grain = fine
      ? 0.48 * stone + 0.43 * noise(x * 4.33 + y * 2.31, z * 4.07 - y * 1.88) + 0.49 - 1.42 * joint
      : stone + 0.27 - 0.82 * joint
    const relief =
      T.MathUtils.clamp(bend + grain * 0.112 * length, -0.102, 0.102) * (1 - path) +
      0.014 * grain * path * length
    for (let k = 0; k < 3; k++) {
      p[j + k] = project(p[s + k], p[t + k], relief * n[j + k])
      color[j + k] = (color[s + k] + color[t + k]) * (0.5 + grain * 0.055)
    }
    if (y < 0) p[j + 1] = y
  }
  const g = new T.BufferGeometry()
  const soil = base.getAttribute('loam')
  if (soil) {
    const loam = new Float32Array(count)
    loam.set(soil.array)
    for (const [key, mid] of edges)
      loam[mid] = .5 * (loam[Math.floor(key / wear.length)] + loam[key % wear.length])
    g.setAttribute('loam', new T.BufferAttribute(loam, 1))
  }
  for (const key of ['fault', 'bedding']) {
    const source = base.getAttribute(key)
    if (!source) continue
    const attr = new Float32Array(count * 3)
    attr.set(source.array)
    for (const [edge, mid] of edges) {
      const i = 3 * Math.floor(edge / wear.length),
        j = 3 * (edge % wear.length)
      if (key === 'fault') {
        for (let k = 0; k < 3; k++) attr[mid * 3 + k] = (attr[i + k] + attr[j + k]) * 0.5
      } else {
        normal.fromArray(attr, i).add(a.fromArray(attr, j))
        if (normal.lengthSq() < 0.001) normal.fromArray(n, mid * 3)
        normal.normalize().toArray(attr, mid * 3)
      }
    }
    g.setAttribute(key, new T.BufferAttribute(attr, 3))
  }
  g.setAttribute('position', new T.BufferAttribute(p, 3))
  g.setAttribute('color', new T.BufferAttribute(color, 3))
  g.setAttribute('wear', new T.BufferAttribute(tread, 1))
  g.setIndex(faces)
  // Blend the new cuts into the density gradient. Keep the unmodified
  // gradient on every edge which may adjoin an unrefined chunk.
  g.computeVertexNormals()
  const actual = g.getAttribute('normal')
  for (let i = 0; i < count; i++) {
    normal.fromArray(n, i * 3)
    if (!border[i]) {
      a.fromBufferAttribute(actual, i)
      normal.lerp(a, 0.37).normalize()
    }
    actual.setXYZ(i, normal.x, normal.y, normal.z)
  }
  g.computeBoundingSphere()
  g.boundingSphere!.radius += maxOffset
  return g
}
