import { D, H, LAYER, W } from './terrain.ts'

// Reused scratch space. Only touched entries need clearing, even in a very
// large world. All game state lives in the room's array, never in the cache.
const flags = new Uint8Array(H * LAYER)
// Most checks touch only a few hundred cells. Grow the scratch list with
// actual cuts instead of reserving four bytes for every voxel in the world.
let touched = new Uint32Array(4096)
const columns = new Uint8Array(LAYER)
const column = new Uint8Array(H)
const stack: number[] = []

// After a deletion every newly separated component has an edge adjacent to
// the cut. Walk downwards first and stop at the first known path to ground.
// A normal shovel stroke therefore visits tens of cells, not the whole map.
export function settle(a: Uint8Array, dirty: number[]): { indices: number[]; fallen: number } {
  let used = 0,
    fallen = 0
  const affected: number[] = []
  const indices: number[] = []
  function visit(i: number) {
    if (!a[i] || flags[i]) return flags[i] === 1
    flags[i] = 2
    if (used === touched.length) {
      const next = new Uint32Array(Math.min(used * 2, a.length))
      next.set(touched)
      touched = next
    }
    touched[used++] = i
    stack.push(i)
    return i < LAYER
  }

  function check(seed: number) {
    if (!a[seed] || flags[seed]) return
    const start = used
    let anchored = visit(seed)
    while (!anchored && stack.length) {
      const i = stack.pop()!
      const x = i % W,
        z = Math.floor(i / W) % D
      anchored =
        visit(i + LAYER) ||
        (x > 0 && visit(i - 1)) ||
        (x < W - 1 && visit(i + 1)) ||
        (z > 0 && visit(i - W)) ||
        (z < D - 1 && visit(i + W)) ||
        visit(i - LAYER)
    }
    stack.length = 0
    if (anchored) {
      for (let j = start; j < used; j++) flags[touched[j]] = 1
    } else {
      for (let j = start; j < used; j++) {
        const col = touched[j] % LAYER
        if (!columns[col]) {
          columns[col] = 1
          affected.push(col)
        }
      }
    }
  }

  for (const i of dirty) {
    const x = i % W,
      z = Math.floor(i / W) % D
    check(i - LAYER)
    if (x > 0) check(i - 1)
    if (x < W - 1) check(i + 1)
    if (z > 0) check(i - W)
    if (z < D - 1) check(i + W)
    check(i + LAYER)
  }

  // Disconnected rock breaks into rubble. Compact from the bottom, preserving
  // the order and material of each stone and leaving supported overhangs intact.
  for (const col of affected) {
    let next = 0
    column.fill(0)
    for (let y = 0, i = col; y < H; y++, i += LAYER) {
      if (!a[i]) continue
      if (flags[i] !== 2) next = y
      if (next !== y) fallen++
      column[next++] = a[i]
    }
    for (let y = 0, i = col; y < H; y++, i += LAYER) {
      if (a[i] !== column[y]) {
        a[i] = column[y]
        indices.push(i)
      }
    }
    columns[col] = 0
  }
  for (let j = 0; j < used; j++) flags[touched[j]] = 0
  if (touched.length > 1 << 20) touched = new Uint32Array(1 << 16)
  return { indices, fallen }
}
