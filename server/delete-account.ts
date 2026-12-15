import type { Loot } from '../shared/items.ts'
import { ApiError, type Auth } from './auth.ts'
import type { Lobby } from './game.ts'

export function deleteAccount(lobby: Lobby, auth: Auth, id: number, username: unknown) {
  const { store, rooms } = lobby
  const { db } = store
  auth.expireBans()
  store.transaction(() => {
    const account = db.prepare('SELECT username,admin FROM accounts WHERE id=?').get(id)
    if (!account) throw new ApiError(404, '账号不存在')
    if (account.admin) throw new ApiError(403, '不能删除管理员账号')
    if (account.username !== username) throw new ApiError(400, '确认用户名不匹配')

    const memberships = db.prepare('SELECT code,is_owner,bag_owner FROM account_rooms WHERE account_id=?').all(id)
    for (const { code } of memberships) {
      if (rooms.has(String(code))) throw new ApiError(409, `房间 ${code} 仍有玩家在线，请等全员退出`)
    }
    const successor = db.prepare(`
      SELECT a.id,a.game_key FROM account_rooms m JOIN accounts a ON a.id=m.account_id
      WHERE m.code=? AND m.account_id<>?
      ORDER BY a.disabled,m.hidden,m.visited DESC,a.id LIMIT 1
    `)
    const removeBag = db.prepare('DELETE FROM bags WHERE code=? AND owner=?')
    const removeHistory = db.prepare('DELETE FROM contributions WHERE code=? AND owner=?')
    const readLoot = db.prepare('SELECT loot FROM rooms WHERE code=?')
    const saveLoot = db.prepare('UPDATE rooms SET loot=? WHERE code=?')
    for (const m of memberships) {
      const code = String(m.code)
      if (m.is_owner) {
        const next = successor.get(code, id)
        if (!next) {
          store.remove(code)
          continue
        }
        // Both the saves API and room joins must recognise the new owner.
        store.transfer(code, Number(next.id), String(next.game_key))
      }
      removeBag.run(code, m.bag_owner)
      removeHistory.run(code, m.bag_owner)
      store.setPosition(code, String(m.bag_owner), null)
      const saved = readLoot.get(code)?.loot
      if (saved) {
        const loot: Loot = JSON.parse(String(saved))
        const drops = loot.drops.filter(drop => drop.owner !== m.bag_owner)
        if (drops.length !== loot.drops.length) saveLoot.run(JSON.stringify({ ...loot, drops }), code)
      }
    }
    // Sessions, memberships and photos cascade from the account.
    db.prepare('DELETE FROM accounts WHERE id=?').run(id)
  })
  auth.revoke(id)
  return { ok: true }
}
