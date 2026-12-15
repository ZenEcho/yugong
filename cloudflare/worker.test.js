import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import worker from './index.js'
import videos from '../dist-cf/videos.json' with { type: 'json' }

const front = 'https://game.example.com'
const env = { ORIGIN_URL: 'https://origin.example.com', ORIGIN_SECRET: 'a'.repeat(64) }

test('only same-origin actions reach the fixed backend and use trusted headers', async t => {
  const proxy = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 200 }))
  const request = origin => new Request(front + '/api/auth', {
    method: 'POST',
    headers: {
      Origin: origin, 'X-Yugong-Secret': 'fake', 'X-Yugong-IP': 'spoofed', 'CF-Connecting-IP': '192.0.2.1',
      'X-Forwarded-For': 'spoofed', Cookie: 'yugong_session=test',
    },
  })
  assert.equal((await worker.fetch(request('https://other.example.com'), env)).status, 403)
  assert.equal((await worker.fetch(request(front), {})).status, 503)
  assert.equal((await worker.fetch(request(front), { ...env, ORIGIN_URL: front })).status, 503)
  assert.equal((await worker.fetch(new Request(front + '/ws', {
    headers: { Origin: 'https://other.example.com', Upgrade: 'websocket' },
  }), env)).status, 403)
  assert.equal(proxy.mock.callCount(), 0)
  assert.equal((await worker.fetch(request(front), env)).status, 200)
  const [url, { headers, redirect }] = proxy.mock.calls[0].arguments
  assert.equal(url.href, env.ORIGIN_URL + '/api/auth')
  assert.equal(redirect, 'manual')
  assert.equal(headers.get('origin'), env.ORIGIN_URL)
  assert.equal(headers.get('x-yugong-ip'), '192.0.2.1')
  assert.equal(headers.get('x-yugong-secret'), env.ORIGIN_SECRET)
  assert.equal(headers.get('cookie'), 'yugong_session=test')
  assert(!headers.has('x-forwarded-for'))
})

test('a shared HTTPS origin keeps both HTTP and WebSocket requests under the game prefix', async t => {
  const proxy = t.mock.method(globalThis, 'fetch', async () => new Response(null))
  const config = { ...env, ORIGIN_URL: env.ORIGIN_URL + '/game/' }
  await worker.fetch(new Request(front + '/api/health'), config)
  await worker.fetch(new Request(front + '/ws', { headers: { Origin: front, Upgrade: 'websocket' } }), config)
  assert.equal((await worker.fetch(new Request(front + '/api/..%2foutside'), config)).status, 404)
  assert.deepEqual(proxy.mock.calls.map(call => call.arguments[0].pathname), ['/game/api/health', '/game/ws'])
  assert.equal(proxy.mock.calls[1].arguments[1].headers.get('origin'), env.ORIGIN_URL)
})

test('a header probe finishes without waiting for the entire part', { timeout: 1500 }, async t => {
  globalThis.FixedLengthStream = class extends TransformStream { constructor() { super() } }
  t.after(() => { delete globalThis.FixedLengthStream })
  let cancelled = false
  const ASSETS = { fetch: async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(Uint8Array.of(10, 11, 12, 13)) },
    cancel() { cancelled = true },
  })) }
  const request = new Request(front + '/prologue.mp4', { headers: { Range: 'bytes=0-1' } })
  const response = await worker.fetch(request, { ASSETS })
  assert.equal(response.status, 206)
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), Uint8Array.of(10, 11))
  assert.equal(cancelled, true)
})

test('packed video preserves the original bytes and browser range requests', async t => {
  // Node lacks the Workers FixedLengthStream. Check the lengths at the reader instead.
  globalThis.FixedLengthStream = class extends TransformStream { constructor() { super() } }
  t.after(() => { delete globalThis.FixedLengthStream })
  const ASSETS = { fetch: async url => new Response(await readFile('dist-cf/public' + url.pathname)) }
  assert.ok(videos['/prologue.mp4'] && videos['/finale.mp4'])
  for (const [path, { partSize, size }] of Object.entries(videos)) {
    const source = await readFile('public' + path)
    if (/^\/(chapters\/|prologue|finale)/.test(path)) {
      assert.ok(videos['/hd' + path].size < size)
      assert.ok(videos['/lite' + path].size < videos['/hd' + path].size)
      if (path.startsWith('/chapters/')) assert.ok(videos['/lite' + path].size < 1024 * 1024)
    }
    assert.ok(source.indexOf('moov') > 0 && source.indexOf('moov') < source.indexOf('mdat'), path)
    const get = range => worker.fetch(new Request(front + path, {
      headers: range ? { Range: 'bytes=' + range } : {},
    }), { ASSETS })
    const mid = Math.min(partSize, size - 8)
    for (const [range, expected] of [
      ['', source], ['0-1', source.subarray(0, 2)], ['-5', source.subarray(-5)],
      [mid - 5 + '-' + (mid + 6), source.subarray(mid - 5, mid + 7)],
    ]) {
      const response = await get(range)
      assert.equal(response.status, range ? 206 : 200)
      assert.equal(Number(response.headers.get('content-length')), expected.length)
      assert.ok(expected.equals(Buffer.from(await response.arrayBuffer())), path)
    }
    assert.equal((await get(size + '-')).status, 416)
  }
})
