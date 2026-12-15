import test from 'node:test'
import assert from 'node:assert/strict'
import { Scene, Texture } from 'three'
import { Mountain } from '../src/mesh.ts'
import { build, type Edit, type Surface } from '../src/mesh.worker.ts'
import { makeTerrain, idx } from '../shared/terrain.ts'
import type { Scans } from '../src/scans.ts'

test('worker latency never opens an invisible passage, even when successive patches change the same cell', async (t) => {
  const queue: (() => void)[] = []
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  class DelayedWorker {
    onmessage!: (ev: { data: { surfaces: Surface[]; patch?: Uint32Array } }) => void
    postMessage(packet: Edit) {
      const copy = structuredClone(packet)
      queue.push(() =>
        this.onmessage({
          data: {
            surfaces: build(copy),
            patch: 'patch' in copy ? copy.patch : undefined,
          },
        }),
      )
    }
    terminate() {}
  }
  Object.defineProperty(globalThis, 'Worker', { value: DelayedWorker, configurable: true })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'Worker', original)
    else Reflect.deleteProperty(globalThis, 'Worker')
  })
  const a = makeTerrain(),
    scene = new Scene(),
    texture = new Texture()
  const mountain = new Mountain(scene, a, { cliff: { color: texture } } as Scans)
  t.after(() => {
    mountain.dispose()
    texture.dispose()
  })
  const post = (value: number) => {
    a[slot] = value
    mountain.update([slot])
  }
  const slot = idx(160, 3, 311)
  const commits: number[] = []
  mountain.onCommit = () => commits.push(mountain.visible[slot])
  post(0)
  post(3)
  post(0)
  queue.shift()!()
  await mountain.ready
  assert.ok(scene.children.length > 0)
  assert.equal(mountain.visible[slot], 1)
  while (queue.length) queue.shift()!()
  assert.deepEqual(commits, [0, 3, 0])
  assert.equal(mountain.visible[slot], a[slot])
})
