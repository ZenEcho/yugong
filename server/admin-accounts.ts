import { ApiError, type Auth } from './auth.ts'

type Body = Record<string, unknown>

function restriction(data: Body) {
  if (typeof data.disabled !== 'boolean') throw new ApiError(400, '账号状态无效')
  if (!data.disabled) return { disabled: 0, reason: null, until: null }
  const days = data.days === '' ? 0 : data.days ?? 0
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 0 || days > 3650)
    throw new ApiError(400, '封号天数需为 0 至 3650 的整数')
  const reason = data.reason ?? ''
  if (typeof reason !== 'string' || Array.from(reason.trim()).length > 120 ||
      /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(reason))
    throw new ApiError(400, '封号原因最多 120 个有效字符')
  return { disabled: 1, reason: reason.trim() || null, until: days ? Date.now() + days * 86_400_000 : null }
}

export function accountAction(auth: Auth, data: Body) {
  const { action, id } = data
  const { db } = auth
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) throw new ApiError(400, '账号 ID 无效')
  auth.expireBans()

  if (action === 'account') {
    const row = db.prepare(`
      SELECT id,username,admin,disabled,created_at AS createdAt,
             registration_ip AS registrationIp,registration_agent AS registrationAgent,
             registration_language AS registrationLanguage,registration_platform AS registrationPlatform,
             last_login_at AS lastLoginAt,last_login_ip AS lastLoginIp,last_login_agent AS lastLoginAgent,
             ban_reason AS banReason,banned_until AS bannedUntil,
             (SELECT COUNT(*) FROM account_rooms WHERE account_id=a.id) AS saves,
             (SELECT COUNT(*) FROM sessions WHERE account_id=a.id AND expires_at>?) AS sessions
      FROM accounts a WHERE id=?
    `).get(Date.now(), id)
    if (!row) throw new ApiError(404, '账号不存在')
    return { ...row, admin: !!row.admin, disabled: !!row.disabled }
  }

  // Keep the role check and session revocation in the same write transaction as the ban.
  db.exec('BEGIN IMMEDIATE')
  try {
    const target = db.prepare('SELECT admin FROM accounts WHERE id=?').get(id)
    if (!target) throw new ApiError(404, '账号不存在')
    if (target.admin) throw new ApiError(403, '不能操作管理员账号')
    if (action === 'renameUser') auth.rename(id, data.username)
    else if (action === 'revoke') auth.revoke(id)
    else if (action === 'disable') {
      const { disabled, reason, until } = restriction(data)
      db.prepare('UPDATE accounts SET disabled=?,ban_reason=?,banned_until=? WHERE id=?')
        .run(disabled, reason, until, id)
      if (disabled) auth.revoke(id)
    } else throw new ApiError(400, '操作无效')
    db.exec('COMMIT')
    return { ok: true }
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}
