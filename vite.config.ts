import { spawnSync } from 'node:child_process'
import { existsSync, globSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, loadEnv } from 'vite'

export function sourceUrl(configured: string | undefined, origin: string) {
  if (configured !== undefined) {
    if (!configured) return ''
    const url = URL.parse(configured)
    if (url?.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
      throw new Error('YUGONG_SOURCE_URL 需要不含凭据、查询参数或片段的 HTTPS 仓库地址')
    return url.href
  }
  // Rebuild the public URL from the repository path only. A clone URL may contain credentials.
  const remote = URL.parse(origin.replace(/^git@github\.com:/i, 'ssh://git@github.com/'))
  if (!remote || remote.hostname !== 'github.com' || !['https:', 'ssh:'].includes(remote.protocol)) return ''
  const path = remote.pathname.replace(/\/$/, '').replace(/\.git$/, '')
  return /^\/[\w-]+\/[\w.-]+$/.test(path) ? 'https://github.com' + path : ''
}

export default defineConfig(({ command, mode, isPreview }) => {
  const local =
    command === 'serve' && !isPreview && mode === 'development' && process.env.NODE_ENV !== 'production'
  const desktop = command === 'build' && mode === 'desktop'
  const { YUGONG_SOURCE_URL, GAME_PORT } = loadEnv(mode, process.cwd(), ['YUGONG_SOURCE_URL', 'GAME_PORT'])
  const origin = YUGONG_SOURCE_URL === undefined && existsSync('.git')
    ? spawnSync('git', ['config', '--local', '--get', 'remote.origin.url'], { encoding: 'utf8' }).stdout?.trim()
    : ''
  const port = Number(GAME_PORT || 3789)
  return {
    define: {
      'import.meta.env.LOCAL_GAME': local || desktop,
      'import.meta.env.YUGONG_SOURCE_URL': JSON.stringify(sourceUrl(YUGONG_SOURCE_URL, origin || '')),
    },
    plugins: [
      local && {
        name: 'local-game',
        async configureServer(vite) {
          const { attach } = await import('./src/gm/server.ts')
          attach(vite)
        },
      },
      {
        name: 'exclude-finder-metadata',
        writeBundle({ dir }) {
          if (!dir) return
          for (const path of globSync('**/.DS_Store', { cwd: dir })) unlinkSync(join(dir, path))
        },
      },
    ],
    server: {
      host: '127.0.0.1',
      port,
      strictPort: true,
      fs: { deny: ['.env', '.env.*', '.dev.vars*', '*.{crt,pem}', '**/.git/**', '**/.wrangler/**', '**/*.sqlite*', '**/data/**'] },
      watch: { ignored: ['**/data/**'] },
      proxy: local
        ? undefined
        : {
            '/api': 'http://localhost:' + port,
            '/ws': { target: 'ws://localhost:' + port, ws: true },
          },
    },
    build: {
      target: 'es2022', chunkSizeWarningLimit: 850,
      // Keep the shared renderer cacheable across changes to game shaders.
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [{ name: 'three', test: /[\\/]node_modules[\\/]three[\\/]build[\\/]/ }],
          },
        },
      },
      outDir: desktop ? 'runtime/desktop' : 'dist',
      copyPublicDir: !desktop,
    },
    worker: { format: 'es' },
  }
})
