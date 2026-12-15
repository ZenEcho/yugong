import { byteRange } from '../shared/byte-range.ts'

// Workers Static Assets does not implement byte ranges. Fetch just the parts a reader needs.
async function streamParts(request, assets, video, start, end, writable) {
  const { hash, partSize } = video
  try {
    for (let offset = start - start % partSize; offset <= end; offset += partSize) {
      const part = new URL('/video-parts/' + hash + '-' + offset + '.bin', request.url)
      const response = await assets.fetch(part)
      if (!response.ok) throw new Error('影片分片读取失败')
      // Forward the first bytes immediately, including tiny browser header probes.
      const limit = Math.min(offset + partSize, end + 1)
      if (start <= offset && limit === Math.min(offset + partSize, video.size)) {
        await response.body.pipeTo(writable, { preventClose: true })
        continue
      }
      const reader = response.body.getReader()
      const writer = writable.getWriter()
      let pos = offset
      try {
        while (pos < limit) {
          const { done, value } = await reader.read()
          if (done) throw new Error('影片分片不完整')
          if (pos + value.length > start)
            await writer.write(value.subarray(Math.max(0, start - pos), limit - pos))
          pos += value.length
        }
      } finally {
        writer.releaseLock()
        await reader.cancel()
      }
    }
    await writable.close()
  } catch (error) {
    await writable.abort(error)
  }
}

export function serveVideo(request, assets, video) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
  const { size, hash } = video
  const etag = '"' + hash + '"'
  const headers = new Headers({
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=86400',
    ETag: etag,
  })
  if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers })
  const range = request.headers.get('Range')
  const validator = request.headers.get('If-Range')
  let start = 0, end = size - 1, status = 200
  if (request.method === 'GET' && range !== null && (!validator || validator === etag)) {
    const bounds = byteRange(range, size)
    if (!bounds) {
      headers.set('Content-Range', 'bytes */' + size)
      return new Response(null, { status: 416, headers })
    }
    start = bounds.start
    end = bounds.end
    headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
    status = 206
  }
  headers.set('Content-Length', String(end - start + 1))
  if (request.method === 'HEAD') return new Response(null, { headers })
  const { readable, writable } = new FixedLengthStream(end - start + 1)
  void streamParts(request, assets, video, start, end, writable)
  return new Response(readable, { status, headers })
}
