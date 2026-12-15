import { createGame } from './app.ts'
import { start } from './start.ts'

start(createGame(process.env.DATA_DIR || './data'), process.env.HOST || '0.0.0.0')
