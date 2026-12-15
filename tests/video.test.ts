import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createGame } from '../server/app.ts'

test('the victory film starts from the header and includes its full timed ending', async () => {
  const file = await open('public/finale.mp4')
  const head = Buffer.alloc(128 * 1024)
  try {
    await file.read(head)
  } finally {
    await file.close()
  }
  const moov = head.indexOf('moov')
  assert.ok(moov > 0 && moov < head.indexOf('mdat'))
  assert.ok(head.includes('avc1') && head.includes('mp4a'))
  const mvhd = head.indexOf('mvhd')
  assert.ok(mvhd > moov)
  const long = head[mvhd + 4] === 1
  const timescale = mvhd + (long ? 24 : 16)
  const duration = long ? Number(head.readBigUInt64BE(timescale + 4)) : head.readUInt32BE(timescale + 4)
  assert.equal(duration / head.readUInt32BE(timescale), 64)
  assert.equal(readFileSync('public/finale.jpg').readUInt16BE(), 0xffd8)
  const captions = readFileSync('public/finale.vtt', 'utf8')
  assert.match(captions, /^WEBVTT/)
  assert.match(captions, /第一块石头[\s\S]*最后一块[\s\S]*天还亮着/)
  const time = (s: string) => s.split(':').reduce((n, t) => n * 60 + Number(t), 0)
  let end = 0
  for (const [, a, b] of captions.matchAll(/^([\d:.]+) --> ([\d:.]+)$/gm)) {
    assert.ok(time(a) >= end && time(a) < time(b))
    end = time(b)
  }
  assert.ok(63 <= end && end <= 64)
})

test('opening film supports browser probes, seeking and conditional downloads', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'yugong-video-'))
  const bytes = '0123456789'
  mkdirSync(join(root, 'assets'))
  writeFileSync(join(root, 'assets/prologue.mp4'), bytes)
  writeFileSync(join(root, 'index.html'), bytes)
  const app = createGame(join(root, 'data'), undefined, root)
  t.after(async () => {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  })
  app.server.listen(0, '127.0.0.1')
  await once(app.server, 'listening')
  const address = app.server.address()
  assert(address && typeof address !== 'string')
  const host = 'http://127.0.0.1:' + address.port
  const url = host + '/assets/prologue.mp4'
  const head = await fetch(url, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('accept-ranges'), 'bytes')
  assert.equal(head.headers.get('content-type'), 'video/mp4')
  assert.equal(head.headers.get('content-length'), '10')
  assert.equal(await head.text(), '')
  const tag = head.headers.get('etag')
  assert(tag)

  for (const [slice, bounds, body] of [
    ['0-1', '0-1', '01'],
    ['4-6', '4-6', '456'],
    ['6-', '6-9', '6789'],
    ['8-99', '8-9', '89'],
    ['-3', '7-9', '789'],
    ['-12', '0-9', bytes],
  ]) {
    const res: Response = await fetch(url, { headers: { Range: 'bytes=' + slice, 'If-Range': tag } })
    assert.equal(res.status, 206)
    assert.equal(res.headers.get('content-range'), 'bytes ' + bounds + '/10')
    assert.equal(res.headers.get('content-length'), String(body.length))
    assert.equal(await res.text(), body)
  }
  for (const slice of ['10-', '8-3', '-0', '-', 'x-y', '0-1,5-6']) {
    const res = await fetch(url, { headers: { Range: 'bytes=' + slice } })
    assert.equal(res.status, 416)
    assert.equal(res.headers.get('content-range'), 'bytes */10')
    assert.equal(await res.text(), '')
  }
  const headers = { Range: 'bytes=0-1' }
  for (const res of [
    await fetch(url),
    await fetch(url, { headers: { ...headers, 'If-Range': '"old"' } }),
    await fetch(host, { headers }),
  ]) {
    assert.equal(res.status, 200)
    assert.equal(await res.text(), bytes)
  }
  assert.equal((await fetch(url, { headers: { ...headers, 'If-None-Match': tag } })).status, 304)
})
