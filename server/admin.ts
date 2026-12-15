import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import { accountAction } from './admin-accounts.ts'
import { deleteAccount } from './delete-account.ts'
import { playerAction } from './admin-player.ts'
import { ApiError, type Auth } from './auth.ts'
import type { Lobby } from './game.ts'
import { roomCode, removeRoom, saveName } from './saves.ts'

type Body = Record<string, unknown>
type Row = Record<string, SQLOutputValue>

function number(value: unknown, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    throw new ApiError(400, '数值超出范围')
  return value
}

const roomsSql = `
  SELECT r.code,r.name,a.username AS owner,json_extract(r.state,'$.projects.round') AS round,
         json_extract(r.state,'$.dug') AS dug,json_extract(r.state,'$.total') AS total
  FROM rooms r LEFT JOIN account_rooms creator ON creator.code=r.code AND creator.is_owner=1
  LEFT JOIN accounts a ON a.id=creator.account_id
`

function page(db: DatabaseSync, data: Body, sql: string, params: (string | number)[]) {
  const size = 12
  const total = Number(db.prepare('SELECT COUNT(*) AS n FROM (' + sql + ')').get(...params)!.n)
  const pages = Math.max(1, Math.ceil(total / size))
  const page = Math.min(number(data.page ?? 1), pages)
  const rows = db.prepare(sql + ' LIMIT ? OFFSET ?').all(...params, size, (page - 1) * size)
  return { rows, page, pages, total }
}

export function admin(lobby: Lobby, auth: Auth, data: Body) {
  const { store, rooms } = lobby
  const { db } = store
  const { action, query = '' } = data
  const online = (r: Row) => ({ ...r, online: rooms.get(String(r.code))?.members.size ?? 0 })
  if (typeof query !== 'string' || query.length > 40) throw new ApiError(400, '搜索条件无效')
  if (action === 'accounts') {
    auth.expireBans()
    const result = page(db, data, `
      SELECT a.id,a.username,a.admin,a.disabled,a.created_at AS createdAt,COUNT(m.code) AS saves,
             COALESCE(SUM(json_extract(b.data,'$.progress.dug')),0) AS dug
      FROM accounts a LEFT JOIN account_rooms m ON m.account_id=a.id
      LEFT JOIN bags b ON b.code=m.code AND b.owner=m.bag_owner
      WHERE instr(lower(a.username),lower(?)) OR CAST(a.id AS TEXT)=?
      GROUP BY a.id ORDER BY a.id DESC
    `, [query, query])
    return { ...result, rows: result.rows.map(r => ({ ...r, admin: !!r.admin, disabled: !!r.disabled })) }
  }
  if (action === 'rooms') {
    const id = data.accountId === undefined ? 0 : number(data.accountId)
    const result = page(db, data, roomsSql + `
      WHERE (instr(lower(r.name),lower(?)) OR instr(r.code,upper(?))) AND
        (?=0 OR EXISTS (SELECT 1 FROM account_rooms WHERE account_id=? AND code=r.code))
      ORDER BY r.rowid DESC
    `, [query, query, id, id])
    return { ...result, rows: result.rows.map(online) }
  }
  if (action === 'account' || action === 'renameUser' || action === 'disable' || action === 'revoke')
    return accountAction(auth, data)
  if (action === 'deleteUser') return deleteAccount(lobby, auth, number(data.id), data.username)
  const code = roomCode(data.code)
  if (action === 'player' || action === 'updatePlayer' || action === 'progress' || action === 'effect')
    return playerAction(lobby, code, number(data.id), data)
  const room = db.prepare(roomsSql + ' WHERE r.code=?').get(code)
  if (!room) throw new ApiError(404, '存档不存在')
  if (action === 'room') {
    const players = db.prepare(`
      SELECT a.id,a.username,COALESCE(json_extract(b.data,'$.progress.dug'),0) AS dug,
        COALESCE(json_extract(b.data,'$.progress.roundDug'),0) AS roundDug,
        COALESCE(json_extract(b.data,'$.progress.xp'),0) AS xp,
        COALESCE(json_extract(b.data,'$.progress.forge'),0) AS forge,
        COALESCE(json_extract(b.data,'$.progress.speed'),0) AS speed,
        COALESCE(json_extract(b.data,'$.progress.stamina'),0) AS stamina
      FROM account_rooms m JOIN accounts a ON a.id=m.account_id
      LEFT JOIN bags b ON b.code=m.code AND b.owner=m.bag_owner
      WHERE m.code=? ORDER BY m.is_owner DESC, dug DESC, a.id
    `).all(code)
    return { room: online(room), players }
  }
  if (action === 'renameRoom') store.rename(code, saveName(data.name))
  else if (action === 'deleteRoom') removeRoom(lobby, code)
  else throw new ApiError(400, '操作无效')
  return { ok: true }
}
