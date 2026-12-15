import { W, H, D, LAYER, idx, xyz } from '../shared/terrain.ts'
import type { Vec } from '../shared/net.ts'

// A half mesh-chunk keeps the last scattered stones easy to locate. Normal
// deltas only remove cells, while a collapse can also replace or add cells.
const size = 16, nx = W / size, nz = D / size, row = nx * nz
const block = (i: number) => ((i % W) >> 4) + nx * ((i % LAYER / W) >> 4) + row * ((i / LAYER) >> 4)

export class Survey {
  private counts = new Uint16Array(row * H / size)
  private a: Uint8Array
  constructor(a: Uint8Array) {
    this.a = a
    for (let i = 0; i < a.length; i++) if (a[i]) this.counts[block(i)]++
  }

  private visit(k: number, fn: (i: number) => void) {
    const start = idx((k % nx) * size, Math.floor(k / row) * size, Math.floor(k % row / nx) * size)
    for (let y = 0; y < size; y++)
      for (let z = 0; z < size; z++) {
        const first = start + y * LAYER + z * W
        for (let i = first; i < first + size; i++) if (this.a[i]) fn(i)
      }
  }

  update(indices: Uint32Array, fallen: number) {
    if (!fallen) {
      for (const i of indices) this.counts[block(i)]--
      return
    }
    const affected = new Set<number>()
    for (const i of indices) affected.add(block(i))
    for (const k of affected) {
      this.counts[k] = 0
      this.visit(k, () => this.counts[k]++)
    }
  }

  density(i: number) {
    return this.counts[block(i)] / (size ** 3)
  }

  nearest([x, y, z]: Vec): Vec | undefined {
    // Prioritise the closest bounding boxes, then return a real occupied cell.
    const candidates: [number, number][] = []
    for (let k = 0; k < this.counts.length; k++) {
      if (!this.counts[k]) continue
      const dx = Math.max(0, Math.abs((k % nx + 0.5) * size - x) - size / 2)
      const dy = Math.max(0, Math.abs((Math.floor(k / row) + 0.5) * size - y) - size / 2)
      const dz = Math.max(0, Math.abs((Math.floor(k % row / nx) + 0.5) * size - z) - size / 2)
      candidates.push([dx * dx + dy * dy + dz * dz, k])
    }
    candidates.sort((a, b) => a[0] - b[0])
    let best = Infinity, index = -1
    for (const [d, k] of candidates) {
      if (d >= best) break
      this.visit(k, (i) => {
        const r = (i % W + 0.5 - x) ** 2 + (Math.floor(i / LAYER) + 0.5 - y) ** 2 +
          (Math.floor(i % LAYER / W) + 0.5 - z) ** 2
        if (r < best) {
          index = i
          best = r
        }
      })
    }
    return index < 0 ? undefined : xyz(index).map((v) => v + 0.5) as Vec
  }
}
