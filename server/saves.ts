import type { DatabaseSync } from 'node:sqlite'
import type { Lobby } from './game.ts'
import { ApiError, type User } from './auth.ts'

export function initSaves(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS account_rooms(
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
      bag_owner TEXT NOT NULL, is_owner INTEGER NOT NULL,
      alias TEXT, hidden INTEGER NOT NULL DEFAULT 0, visited INTEGER NOT NULL,
      PRIMARY KEY(account_id,code), UNIQUE(code,bag_owner)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS room_creator ON account_rooms(code) WHERE is_owner=1;
    CREATE TABLE IF NOT EXISTS photos(
      account_id INTEGER NOT NULL, code TEXT NOT NULL, round INTEGER NOT NULL,
      kind TEXT NOT NULL, jpeg BLOB NOT NULL,
      PRIMARY KEY(account_id,code,round,kind),
      FOREIGN KEY(account_id,code) REFERENCES account_rooms(account_id,code) ON DELETE CASCADE
    );
  `)
}

export function roomCode(value: unknown) {
  if (typeof value !== 'string' || !/^[A-Z0-9]{6}$/.test(value)) throw new ApiError(400, '房间码无效')
  return value
}

export function saveName(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || Array.from(value.trim()).length > 16 ||
      /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) throw new ApiError(400, '请输入 1 至 16 个有效字符')
  return value.trim()
}

export function removeRoom(lobby: Lobby, code: string) {
  if (lobby.rooms.has(code)) throw new ApiError(409, '仍有玩家在线，请等所有人退出后再删除')
  lobby.store.remove(code)
}

// The bag's cumulative count already includes every archived mountain. Hidden
// rooms still count, and joining a successful team never grants another's work.
export function leaderboard(db: DatabaseSync, user: User) {
  const rows = db.prepare(`
    WITH scores AS (
      SELECT a.id, a.username, SUM(json_extract(b.data,'$.progress.dug')) AS dug,
             SUM(json_extract(b.data,'$.progress.xp')) AS xp
      FROM accounts a JOIN account_rooms m ON m.account_id=a.id
      JOIN bags b ON b.code=m.code AND b.owner=m.bag_owner
      WHERE a.disabled=0 GROUP BY a.id HAVING dug>0
    ), ranked AS (
      SELECT *, RANK() OVER (ORDER BY dug DESC) AS rank FROM scores
    )
    SELECT rank, username, dug, xp, id=? AS me FROM ranked
    WHERE rank<=50 OR id=? ORDER BY rank, id
  `).all(user.id, user.id)
  return { rows: rows.map(r => ({ ...r, me: !!r.me })) }
}

type Body = Record<string, unknown>
export function saves(lobby: Lobby, user: User, data: Body) {
  const { action, round } = data
  const { store, rooms } = lobby
  const { db } = store
  if (action === 'list') {
    const rows = db.prepare(`
      SELECT m.code, COALESCE(m.alias,r.name) AS name, m.is_owner AS canManage,
             COALESCE(json_extract(r.state,'$.projects.round'),1) AS round,
             json_extract(r.state,'$.dug') AS dug, json_extract(r.state,'$.total') AS total,
             COALESCE(json_extract(b.data,'$.progress.roundDug'),0) AS personal
      FROM account_rooms m JOIN rooms r USING(code)
      LEFT JOIN bags b ON b.code=m.code AND b.owner=m.bag_owner
      WHERE m.account_id=? AND m.hidden=0 ORDER BY m.visited DESC, m.rowid DESC
    `).all(user.id)
    return { saves: rows.map(r => ({ ...r, canManage: !!r.canManage, active: rooms.has(String(r.code)) })) }
  }
  const code = roomCode(data.code)
  const membership = db.prepare('SELECT is_owner FROM account_rooms WHERE account_id=? AND code=?').get(user.id, code)
  if (!membership) throw new ApiError(404, '存档不存在')
  if (action === 'history') return { records: store.mountainHistory(code, user.gameKey) }
  if (action === 'alias' || action === 'hide') {
    if (membership.is_owner) throw new ApiError(403, '房主请直接管理存档')
    if (action === 'alias') {
      const name = saveName(data.name)
      db.prepare('UPDATE account_rooms SET alias=? WHERE account_id=? AND code=?').run(name, user.id, code)
      return { name }
    }
    db.prepare('UPDATE account_rooms SET hidden=1 WHERE account_id=? AND code=?').run(user.id, code)
    return { ok: true }
  }
  if (!membership.is_owner) throw new ApiError(403, '无权管理此存档')
  if (action === 'nextMountain') {
    if (typeof round !== 'number' || !Number.isSafeInteger(round) || round < 1)
      throw new ApiError(400, '山次无效')
    const state = rooms.get(code)?.state
    if ((state && (state.dug !== state.total || state.projects?.round !== round)) ||
        !store.nextMountain(code, round, lobby.baseTerrain)) throw new ApiError(409, '此山尚未移完或已续山')
    // Evict the old room only after its archive and the new mountain are durable.
    lobby.reopen(code)
    return { ok: true }
  }
  if (action === 'rename') {
    const name = saveName(data.name)
    store.rename(code, name)
    return { name }
  }
  if (action !== 'delete') throw new ApiError(400, '操作无效')
  removeRoom(lobby, code)
  return { ok: true }
}

export function photos(db: DatabaseSync, user: User, data: Body) {
  const { kind, round, action, image } = data
  const code = roomCode(data.code)
  if ((kind !== 'before' && kind !== 'after') || typeof round !== 'number' || !Number.isSafeInteger(round) || round < 1)
    throw new ApiError(400, '留影参数无效')
  const room = db.prepare(`
    SELECT json_extract(state,'$.projects.round') AS round, json_extract(state,'$.dug')=json_extract(state,'$.total') AS done
    FROM rooms JOIN account_rooms USING(code) WHERE code=? AND account_id=?
  `).get(code, user.id)
  if (!room) throw new ApiError(404, '存档不存在')
  const prefix = 'data:image/jpeg;base64,'
  if (action === 'get') {
    const row = db.prepare('SELECT jpeg FROM photos WHERE account_id=? AND code=? AND round=? AND kind=?')
      .get(user.id, code, round, kind)
    return { image: row ? prefix + Buffer.from(row.jpeg as Uint8Array).toString('base64') : null }
  }
  // Accept a late victory frame even if the owner has already opened the next mountain.
  if (action !== 'put' || round > Number(room.round) || (kind === 'after' && round === room.round && !room.done) ||
      typeof image !== 'string' || !image.startsWith(prefix)) throw new ApiError(400, '无法保存留影')
  const jpeg = Buffer.from(image.slice(prefix.length), 'base64')
  if (jpeg.length < 4 || jpeg.readUInt16BE(0) !== 0xffd8 || jpeg.readUInt16BE(jpeg.length - 2) !== 0xffd9)
    throw new ApiError(400, '留影格式无效')
  db.prepare('INSERT OR IGNORE INTO photos VALUES(?,?,?,?,?)').run(user.id, code, round, kind, jpeg)
  return { ok: true }
}
