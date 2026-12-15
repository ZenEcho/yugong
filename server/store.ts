import { restoreBag, restoreLoot, type Bag, type Loot } from '../shared/items.ts'
import { mkdirSync } from 'node:fs'
import { createHash, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { decodeTerrain, encodeTerrain, type State, type Vec } from '../shared/net.ts'
import { initProjects, mountainTerrain, type MountainRecord } from '../shared/projects.ts'
import { initialRuins } from '../shared/ruins.ts'
import { newSkills } from '../shared/skills.ts'
import { inheritProgress } from '../shared/tools.ts'

export function validKey(key: unknown): key is string {
  return typeof key === 'string' && /^[a-f0-9]{32}$/.test(key)
}

function digest(code: string, key: string) {
  return createHash('sha256')
    .update(code + ':' + key)
    .digest()
}

export function playerOwner(code: string, key: string) {
  return createHash('sha256').update(code + ':player:' + key).digest('hex')
}

type LegacyState = State & { tool?: number; speed?: number; stamina?: number }

function readBag(data: string, now: number) {
  const bag = JSON.parse(data)
  // Exchange unused flags only. A previously placed flag must never grant a timed buff.
  const count = bag.counts.flag
  if (Number.isSafeInteger(count) && count > 0) {
    bag.counts.infinite = (bag.counts.infinite ?? 0) + count
    const slot = bag.quick.indexOf('flag')
    if (slot !== -1 && !bag.quick.includes('infinite')) bag.quick[slot] = 'infinite'
  }
  return restoreBag(bag, now)
}

/**
 * The shared base terrain is persisted with its content hash so ordinary rooms
 * created on the same server build don't each cost a full mountain on disk.
 * Deltas and their corresponding progress are committed before publication.
 */
export class Store {
  db: DatabaseSync
  private statements = new Map<string, StatementSync>()
  baseHash: string
  base: Uint8Array
  size: number
  constructor(directory: string, terrain: Uint8Array) {
    mkdirSync(directory, { recursive: true })
    this.db = new DatabaseSync(join(directory, 'accounts.sqlite'))
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS bases(hash TEXT PRIMARY KEY, terrain BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS rooms(
        code TEXT PRIMARY KEY, base TEXT NOT NULL REFERENCES bases(hash),
        snapshot BLOB, state TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '王屋山', owner BLOB, loot TEXT
      );
      CREATE TABLE IF NOT EXISTS bags(
        code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
        owner TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(code, owner)
      );
      CREATE TABLE IF NOT EXISTS player_positions(
        code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
        owner TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL,
        PRIMARY KEY(code, owner)
      );
      CREATE TABLE IF NOT EXISTS edits(
        code TEXT NOT NULL REFERENCES rooms(code), rev INTEGER NOT NULL, data BLOB NOT NULL,
        PRIMARY KEY(code, rev)
      );
      CREATE TABLE IF NOT EXISTS mountains(
        code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE, round INTEGER NOT NULL,
        dug INTEGER NOT NULL, elapsed REAL NOT NULL, done TEXT NOT NULL,
        PRIMARY KEY(code, round)
      );
      CREATE TABLE IF NOT EXISTS contributions(
        code TEXT NOT NULL, round INTEGER NOT NULL, owner TEXT NOT NULL, dug INTEGER NOT NULL,
        PRIMARY KEY(code, round, owner),
        FOREIGN KEY(code, round) REFERENCES mountains(code, round) ON DELETE CASCADE
      );
    `)
    this.base = encodeTerrain(terrain)
    this.size = terrain.length
    this.baseHash = createHash('sha256').update(this.base).digest('hex')
    this.statement('INSERT OR IGNORE INTO bases VALUES(?,?)').run(this.baseHash, this.base)
  }

  // These are fixed SQL templates. Their parameters are always bound at run
  // time, so repeated dig commits allocate no extra native prepared statements.
  private statement(sql: string): StatementSync {
    let prepared = this.statements.get(sql)
    if (!prepared) {
      prepared = this.db.prepare(sql)
      this.statements.set(sql, prepared)
    }
    return prepared
  }

  transaction(work: () => void) {
    if (this.db.isTransaction) return work()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      work()
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  create(code: string, state: State, key?: string, accountId?: number) {
    const insert = () => this.statement('INSERT OR IGNORE INTO rooms(code, base, state, owner) VALUES(?,?,?,?)')
      .run(code, this.baseHash, JSON.stringify(state), key === undefined ? null : digest(code, key)).changes === 1
    if (!accountId || !key) return insert()
    let created = false
    this.transaction(() => {
      created = insert()
      if (created) this.visit(accountId, code, key, true)
    })
    return created
  }

  visit(accountId: number, code: string, key: string, manages: boolean) {
    this.statement(`
      INSERT INTO account_rooms(account_id,code,bag_owner,is_owner,visited)
      VALUES(?,?,?,?,?)
      ON CONFLICT(account_id, code) DO UPDATE SET visited=excluded.visited,hidden=0
    `).run(accountId, code, playerOwner(code, key), Number(manages), Date.now())
  }

  describe(code: string, key: unknown) {
    const row = this.statement('SELECT name, owner FROM rooms WHERE code=?').get(code)
    if (!row) return null
    const canManage =
      validKey(key) &&
      row.owner instanceof Uint8Array &&
      row.owner.length === 32 &&
      timingSafeEqual(row.owner, digest(code, key))
    return { code, name: String(row.name), canManage }
  }

  rename(code: string, name: string) {
    this.statement('UPDATE rooms SET name=? WHERE code=?').run(name, code)
  }

  transfer(code: string, id: number, key: string) {
    this.statement('UPDATE rooms SET owner=? WHERE code=?').run(digest(code, key), code)
    this.statement('UPDATE account_rooms SET is_owner=0 WHERE code=? AND is_owner=1').run(code)
    this.statement('UPDATE account_rooms SET is_owner=1,hidden=0,alias=NULL WHERE code=? AND account_id=?').run(code, id)
  }

  remove(code: string) {
    this.transaction(() => {
      this.statement('DELETE FROM edits WHERE code=?').run(code)
      this.statement('DELETE FROM rooms WHERE code=?').run(code)
    })
  }

  private changeBags(code: string, change: (bag: Bag) => void) {
    const now = Date.now()
    for (const row of this.statement('SELECT owner, data FROM bags WHERE code=?').all(code)) {
      const bag = readBag(String(row.data), now)
      change(bag)
      this.statement('UPDATE bags SET data=? WHERE code=? AND owner=?').run(
        JSON.stringify(bag), code, String(row.owner),
      )
    }
  }

  private migrate(code: string, old: LegacyState, hash: string, terrain: Uint8Array) {
    const { tool, speed, stamina, ...state } = old
    if (!state.projects) {
      const row = this.statement('SELECT terrain FROM bases WHERE hash=?').get(hash)!
      initProjects(state, decodeTerrain(row.terrain as Uint8Array), terrain)
    }
    // Old saves cannot attribute historical volume to individual players. Only
    // existing bags inherit the former levels, with no credit for team volume.
    this.transaction(() => {
      if (tool !== undefined || speed !== undefined || stamina !== undefined) {
        this.changeBags(code, (bag) => inheritProgress(bag.progress, { tool, speed, stamina }))
      }
      this.statement('UPDATE rooms SET state=? WHERE code=?').run(JSON.stringify(state), code)
    })
    return state
  }

  load(code: string) {
    const row = this.statement(
      `
      SELECT base, state, loot, COALESCE(snapshot, terrain) AS snapshot
      FROM rooms JOIN bases ON rooms.base = bases.hash WHERE code=?
    `,
    ).get(code)
    if (!row) return null
    const terrain = decodeTerrain(row.snapshot as Uint8Array)
    if (terrain.length !== this.size) throw new Error('存档版本不兼容')
    let state: LegacyState = JSON.parse(String(row.state))
    const dirty: number[] = []
    for (const edit of this.statement('SELECT data FROM edits WHERE code=? ORDER BY rev').iterate(code)) {
      const bytes = edit.data as Uint8Array
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
      for (let i = 0; i < bytes.length; i += 4) {
        const value = view.getUint32(i, true)
        terrain[value >>> 3] = value & 7
        if (!(value & 7)) dirty.push(value >>> 3)
      }
    }
    // A crash may have occurred between a shovel hit and its support check.
    const loot = row.loot ? restoreLoot(JSON.parse(String(row.loot))) : undefined
    if (!state.projects || 'tool' in state || 'speed' in state || 'stamina' in state) {
      state = this.migrate(code, state, String(row.base), terrain)
    }
    return { terrain, state, loot, dirty: dirty.filter((i) => terrain[i] === 0) }
  }

  private completed(code: string) {
    const row = this.statement('SELECT state FROM rooms WHERE code=?').get(code)
    if (!row) return
    const s: State = JSON.parse(String(row.state))
    if (s.dug !== s.total) return
    return s.projects ? s : this.load(code)?.state
  }

  mountainHistory(code: string, playerKey: string): MountainRecord[] {
    const owner = playerOwner(code, playerKey)
    const records: MountainRecord[] = []
    const current = this.completed(code)
    if (current?.projects) {
      records.push({
        round: current.projects.round,
        dug: current.dug,
        elapsed: current.elapsed,
        personal: this.bag(code, owner)?.progress.roundDug ?? 0,
        done: current.projects.done,
      })
    }
    const rows = this.statement(`
      SELECT m.round, m.dug, m.elapsed, m.done, COALESCE(c.dug, 0) AS personal
      FROM mountains m LEFT JOIN contributions c
        ON m.code=c.code AND m.round=c.round AND c.owner=?
      WHERE m.code=? ORDER BY m.round DESC
    `).all(owner, code)
    for (const row of rows) {
      records.push({
        round: Number(row.round),
        dug: Number(row.dug),
        elapsed: Number(row.elapsed),
        personal: Number(row.personal),
        done: JSON.parse(String(row.done)),
      })
    }
    return records
  }

  nextMountain(code: string, round: number, base: Uint8Array) {
    const current = this.completed(code)
    if (!current?.projects || current.projects.round !== round) return false
    const terrain = mountainTerrain(base, round + 1)
    const encoded = encodeTerrain(terrain)
    const hash = createHash('sha256').update(encoded).digest('hex')
    const next: State = { ...current, dug: 0, elapsed: 0, version: 0 }
    initProjects(next, terrain, terrain, round + 1)
    next.total = next.projects!.totals.reduce((sum, n) => sum + n, 0)
    next.ruins = initialRuins()
    const done = JSON.stringify(current.projects.done)
    this.transaction(() => {
      this.statement('INSERT INTO mountains VALUES(?,?,?,?,?)').run(code, round, current.dug, current.elapsed, done)
      this.changeBags(code, (b) => {
        this.statement('INSERT INTO contributions VALUES(?,?,?,?)').run(code, round, b.owner, b.progress.roundDug)
        b.progress.roundDug = b.progress.nextDig = 0
        b.skills = { ...newSkills(), uses: b.skills.uses, forms: b.skills.forms }
        b.charges = {}
        b.until = {}
        b.armed = null
        b.streak = 0
        delete b.anchor
        restoreBag(b, Date.now())
      })
      this.statement('INSERT OR IGNORE INTO bases VALUES(?,?)').run(hash, encoded)
      this.statement('DELETE FROM edits WHERE code=?').run(code)
      this.statement('DELETE FROM player_positions WHERE code=?').run(code)
      this.statement('UPDATE rooms SET base=?,state=?,snapshot=NULL,loot=NULL WHERE code=?').run(
        hash, JSON.stringify(next), code,
      )
    })
    return true
  }

  bag(code: string, owner: string): Bag | undefined {
    const row = this.statement('SELECT data FROM bags WHERE code=? AND owner=?').get(code, owner)
    if (!row) return undefined
    return readBag(String(row.data), Date.now())
  }

  position(code: string, owner: string): Vec | null {
    const row = this.statement('SELECT x,y,z FROM player_positions WHERE code=? AND owner=?').get(code, owner)
    return row ? [Number(row.x), Number(row.y), Number(row.z)] : null
  }

  setPosition(code: string, owner: string, p: Vec | null) {
    if (p) this.statement('INSERT OR REPLACE INTO player_positions VALUES(?,?,?,?,?)').run(code, owner, ...p)
    else this.statement('DELETE FROM player_positions WHERE code=? AND owner=?').run(code, owner)
  }

  setBag(code: string, bag: Bag) {
    this.statement('INSERT OR REPLACE INTO bags VALUES(?,?,?)').run(code, bag.owner, JSON.stringify(bag))
  }

  save(code: string, state: State, edit?: Uint8Array, bag?: Bag, loot?: Loot) {
    if (!edit && !bag && !loot) {
      this.statement('UPDATE rooms SET state=? WHERE code=?').run(JSON.stringify(state), code)
      return
    }
    // A dig, its reward and any consumable used to make it share one commit.
    this.transaction(() => {
      if (loot)
        this.statement('UPDATE rooms SET state=?,loot=? WHERE code=?').run(
          JSON.stringify(state),
          JSON.stringify(loot),
          code,
        )
      else this.statement('UPDATE rooms SET state=? WHERE code=?').run(JSON.stringify(state), code)
      if (edit) this.statement('INSERT INTO edits VALUES(?,?,?)').run(code, state.version, edit)
      if (bag) this.setBag(code, bag)
    })
  }

  checkpoint(code: string, state: State, terrain: Uint8Array) {
    const snapshot = encodeTerrain(terrain)
    this.transaction(() => {
      this.statement('UPDATE rooms SET state=?,snapshot=? WHERE code=?').run(
        JSON.stringify(state),
        snapshot,
        code,
      )
      this.statement('DELETE FROM edits WHERE code=?').run(code)
    })
  }

  close() {
    this.statements.clear()
    this.db.close()
  }
}
