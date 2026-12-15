import { resolve } from 'node:path'
import { dispatch } from '../src/gm/server.ts'
import { createGame } from './app.ts'
import { start } from './start.ts'

// This entry point is only for the local launcher. Never inherit HOST from a deployment.
const app = createGame(process.env.DATA_DIR || './data', dispatch, resolve('runtime/desktop'))
start(app, '127.0.0.1')
