import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const id = Number(process.argv[2])
const path = join(process.env.DATA_DIR || './data', 'accounts.sqlite')
if (!Number.isSafeInteger(id) || id <= 0) throw new Error('请提供注册时的账号 ID')
if (!existsSync(path)) throw new Error('未找到游戏数据库，请检查 DATA_DIR')

const db = new DatabaseSync(path)
try {
  db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE')
  const account = db.prepare('UPDATE accounts SET admin=1 WHERE id=? AND disabled=0 RETURNING username').get(id)
  if (!account) throw new Error('账号不存在或已停用')
  // Require a new login after elevation, even if a session is still active.
  db.prepare('DELETE FROM sessions WHERE account_id=?').run(id)
  db.exec('COMMIT')
  console.log(account.username + ' (#' + id + ') 已设为管理员，请重新登录。')
} finally {
  db.close()
}
