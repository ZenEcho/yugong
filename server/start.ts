import type { createGame } from './app.ts'

export function start(app: ReturnType<typeof createGame>, host: string) {
  const port = Number(process.env.PORT || 3789)
  app.server.on('error', (err) => {
    console.error(err)
    process.exitCode = 1
    void app.close()
  })
  app.server.listen(port, host, () => {
    console.log('愚公移山 · http://' + (host === '0.0.0.0' ? 'localhost' : host) + ':' + port)
  })
  process.once('SIGTERM', () => void app.close())
  process.once('SIGINT', () => void app.close())
}
