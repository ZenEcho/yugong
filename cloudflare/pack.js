import { createHash } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { build } from 'vite'

const root = 'dist-cf/public'
const partSize = 8 * 1024 * 1024
const videos = {}
// Wrangler watches the output directory. Never put the oversized originals there, even briefly.
await build({ build: { outDir: root, copyPublicDir: false } })
const files = await readdir('public', { recursive: true, withFileTypes: true })
await mkdir(join(root, 'video-parts'), { recursive: true })
for (const entry of files) {
  if (!entry.isFile() || entry.name === '.DS_Store') continue
  const file = join(entry.parentPath, entry.name)
  const path = relative('public', file)
  if (!file.endsWith('.mp4')) {
    if ((await stat(file)).size > 25 * 1024 * 1024) throw new Error('静态文件超过 25 MiB：' + file)
    await mkdir(join(root, dirname(path)), { recursive: true })
    await copyFile(file, join(root, path))
    continue
  }
  const bytes = await readFile(file)
  const hash = createHash('sha256').update(bytes).digest('hex')
  videos['/' + path.split(sep).join('/')] = { hash, size: bytes.length, partSize }
  for (let offset = 0; offset < bytes.length; offset += partSize) {
    await writeFile(join(root, 'video-parts', hash + '-' + offset + '.bin'), bytes.subarray(offset, offset + partSize))
  }
}
await writeFile('dist-cf/videos.json', JSON.stringify(videos))
await writeFile(join(root, '_headers'), `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: same-origin
/assets/*
  Cache-Control: public, max-age=31536000, immutable
`)
console.log('已打包 ' + Object.keys(videos).length + ' 段影片')
