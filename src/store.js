import { defaults, check, normalize, target, pull, profiles } from './feed.js'

export const random = () => crypto.randomUUID().replaceAll('-', '')
export const sql = (db, query, ...args) =>
  args.length ? db.prepare(query).bind(...args) : db.prepare(query)
const schema = [
  'CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY,data TEXT NOT NULL,rev TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,expires INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS limits(id TEXT PRIMARY KEY,n INTEGER NOT NULL,expires INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS feeds(id TEXT PRIMARY KEY,token TEXT UNIQUE NOT NULL,config TEXT NOT NULL,rev TEXT NOT NULL,enabled INTEGER NOT NULL,created INTEGER NOT NULL)',
  `CREATE TABLE IF NOT EXISTS variants(
 feed TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,kind TEXT NOT NULL,
 body TEXT,bytes INTEGER,count INTEGER,format TEXT,traffic TEXT,ok INTEGER,attempt INTEGER,error TEXT,
 failures INTEGER DEFAULT 0,due INTEGER,ticket TEXT,lease INTEGER DEFAULT 0,PRIMARY KEY(feed,kind))`,
  'CREATE INDEX IF NOT EXISTS schedule ON variants(due)',
  'CREATE TABLE IF NOT EXISTS cooldowns(host TEXT PRIMARY KEY,until_ms INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,feed TEXT REFERENCES feeds(id) ON DELETE CASCADE,kind TEXT,time INTEGER,elapsed INTEGER,error TEXT,bytes INTEGER,count INTEGER)',
  'CREATE INDEX IF NOT EXISTS events_feed ON events(feed)',
]
let initialized
export async function init(db) {
  if (!initialized)
    initialized = db.batch(schema.map((q) => sql(db, q))).catch((e) => {
      initialized = null
      throw e
    })
  return initialized
}
export async function settings(db) {
  const row = await sql(db, 'SELECT * FROM settings WHERE id=1').first()
  return row ? { ...JSON.parse(row.data), rev: row.rev } : { ...defaults, rev: '' }
}
export async function getFeed(db, id, rev) {
  const row = await sql(db, 'SELECT * FROM feeds WHERE id=?', id).first()
  check(row, '订阅已删除', 404)
  if (rev != null) check(rev === row.rev, '其他设备已修改此订阅，请关闭窗口后刷新', 409)
  return { ...row, config: JSON.parse(row.config) }
}
export async function state(db) {
  const [feeds, variants] = await db.batch([
    sql(db, 'SELECT id,token,config,rev FROM feeds ORDER BY created DESC'),
    sql(
      db,
      'SELECT feed,kind,bytes,count,format,traffic,ok,attempt,error,failures,due,lease FROM variants',
    ),
  ])
  return {
    settings: await settings(db),
    agents: defaults.agents,
    items: feeds.results.map((f) => {
      const c = JSON.parse(f.config)
      return {
        id: f.id,
        token: f.token,
        rev: f.rev,
        name: c.name,
        enabled: c.enabled,
        interval: c.interval,
        host: new URL(c.override || c.source).hostname,
        versions: variants.results.filter((v) => v.feed === f.id),
      }
    }),
  }
}
export async function saveFeed(db, data, own) {
  const c = normalize(data, own),
    rev = random(),
    t = Date.now(),
    id = data.id || random()
  const old = data.id ? await getFeed(db, id, data.rev) : null
  let ops = []
  if (old) {
    ops.push(
      sql(
        db,
        'UPDATE feeds SET config=?,rev=?,enabled=? WHERE id=? AND rev=?',
        JSON.stringify(c),
        rev,
        +c.enabled,
        id,
        data.rev,
      ),
    )
  } else {
    ops.push(
      sql(
        db,
        'INSERT INTO feeds VALUES (?,?,?,?,?,?)',
        id,
        random(),
        JSON.stringify(c),
        rev,
        +c.enabled,
        t,
      ),
    )
  }
  // Every follow-up statement is conditional on winning the same revision.
  const guard = 'EXISTS(SELECT 1 FROM feeds WHERE id=? AND rev=?)'
  const changed = old && (old.config.override || old.config.source) !== (c.override || c.source)
  for (const k of profiles) {
    const exists = old && Object.hasOwn(old.config.ua, k)
    if (!Object.hasOwn(c.ua, k)) {
      if (exists)
        ops.push(sql(db, 'DELETE FROM variants WHERE feed=? AND kind=? AND ' + guard, id, k, id, rev))
      continue
    }
    if (!exists)
      ops.push(
        sql(db, 'INSERT INTO variants(feed,kind,due) SELECT ?,?,? WHERE ' + guard, id, k, t, id, rev),
      )
    else {
      const refresh = changed || old.config.ua[k] !== c.ua[k] || (!old.config.enabled && c.enabled)
      const due = refresh
        ? '?'
        : old.config.interval !== c.interval
          ? 'CASE WHEN ok IS NULL THEN ? ELSE ? END'
          : 'due'
      const params = refresh
        ? [t]
        : old.config.interval !== c.interval
          ? [t, c.interval ? t + c.interval * 60000 : null]
          : []
      ops.push(
        sql(
          db,
          'UPDATE variants SET ticket=NULL,lease=0,due=' +
            due +
            (refresh ? ',failures=0' : '') +
            ' WHERE feed=? AND kind=? AND ' +
            guard,
          ...params,
          id,
          k,
          id,
          rev,
        ),
      )
    }
  }
  const [result] = await db.batch(ops)
  check(result.meta.changes, '订阅已在其他设备更改', 409)
  return id
}
export async function enqueue(db, id, kind) {
  const filters = ['feed IN (SELECT id FROM feeds WHERE enabled=1)', 'lease<=?'],
    args = [Date.now()]
  if (id) {
    filters.push('feed=?')
    args.push(id)
  }
  if (kind) {
    filters.push('kind=?')
    args.push(kind)
  }
  await sql(
    db,
    'UPDATE variants SET due=?,failures=0 WHERE ' + filters.join(' AND '),
    Date.now(),
    ...args,
  ).run()
}

// Claim one variant per tick. Both a per-origin quiet period and a lease survive restarts.
export async function runOne(db, request = fetch, preferred = '') {
  const now = Date.now()
  const rows = await sql(
    db,
    `SELECT v.feed,v.kind,v.failures,f.config,f.rev
 FROM variants v JOIN feeds f ON f.id=v.feed WHERE f.enabled=1 AND v.due<=? AND v.lease<=?
 ORDER BY (v.feed=?) DESC,v.due,v.rowid LIMIT 90`,
    now,
    now,
    preferred,
  ).all()
  if (!rows.results.length) return
  const blocked = new Set(
    (await sql(db, 'SELECT host FROM cooldowns WHERE until_ms>?', now).all()).results.map((r) => r.host),
  )
  const cfg = await settings(db)
  for (const row of rows.results) {
    const { feed, kind, rev } = row,
      c = JSON.parse(row.config)
    const url = target(c.override || c.source),
      host = new URL(url).hostname
    if (blocked.has(host)) continue
    const ticket = random()
    const [claim] = await db.batch([
      sql(
        db,
        `UPDATE variants SET lease=?,ticket=? WHERE feed=? AND kind=? AND due<=? AND lease<=?
    AND EXISTS(SELECT 1 FROM feeds WHERE id=? AND rev=? AND enabled=1)
    AND NOT EXISTS(SELECT 1 FROM cooldowns WHERE host=? AND until_ms>?)`,
        now + 60000,
        ticket,
        feed,
        kind,
        now,
        now,
        feed,
        rev,
        host,
        now,
      ),
      sql(
        db,
        'INSERT OR REPLACE INTO cooldowns SELECT ?,? WHERE EXISTS(SELECT 1 FROM variants WHERE feed=? AND kind=? AND ticket=?)',
        host,
        now + 45000,
        feed,
        kind,
        ticket,
      ),
    ])
    if (!claim.meta.changes) continue
    const result = await pull(url, kind, c.ua[kind] || cfg.agents[kind], request)
    const at = Date.now(),
      error = result.error || null,
      failures = error ? row.failures + 1 : 0
    const retryIndex = failures > 0 ? (failures - 1) % (cfg.retries + 1) : 0
    const retry = failures > 0 && retryIndex < cfg.retries
    const delay = retry ? Math.max(result.cooldown || 0, 300000 * 2 ** retryIndex) : c.interval * 60000
    const due = delay ? at + delay : null
    const params = error ? [] : [result.body, result.size, result.count, result.format, result.traffic, at]
    const ops = [
      sql(
        db,
        `INSERT INTO events(feed,kind,time,elapsed,error,bytes,count)
      SELECT feed,kind,?,?,?,?,? FROM variants WHERE feed=? AND kind=? AND ticket=?`,
        at,
        at - now,
        error,
        result.size ?? null,
        result.count ?? null,
        feed,
        kind,
        ticket,
      ),
      sql(
        db,
        'UPDATE variants SET ' +
          (error ? '' : 'body=?,bytes=?,count=?,format=?,traffic=?,ok=?,') +
          'attempt=?,error=?,failures=?,due=?,lease=0,ticket=NULL WHERE feed=? AND kind=? AND ticket=?',
        ...params,
        at,
        error,
        failures,
        due,
        feed,
        kind,
        ticket,
      ),
      sql(db, 'DELETE FROM events WHERE id <= (SELECT id FROM events ORDER BY id DESC LIMIT 1 OFFSET 500)'),
    ]
    if (result.cooldown) {
      ops.push(sql(db, 'UPDATE cooldowns SET until_ms=? WHERE host=?', at + result.cooldown, host))
      ops.push(
        sql(
          db,
          'UPDATE variants SET due=? WHERE feed=? AND due<? AND lease=0',
          at + result.cooldown,
          feed,
          at + result.cooldown,
        ),
      )
    }
    await db.batch(ops)
    return
  }
}
export async function backup(db) {
  const rows = await sql(db, 'SELECT config,token FROM feeds ORDER BY created').all()
  return { version: 1, items: rows.results.map((r) => ({ ...JSON.parse(r.config), token: r.token })) }
}
export async function restore(db, data, own) {
  check(
    data?.version === 1 && Array.isArray(data.items) && data.items.length <= 30,
    '备份格式错误或超过 30 条',
  )
  const entries = data.items.map((row) => {
    check(/^[0-9a-f]{32}$/.test(row?.token), '备份中有无效令牌')
    return { ...normalize(row, own), token: row.token }
  })
  const existing = (await backup(db)).items,
    seen = new Set(existing.map((r) => r.token)),
    sources = new Set(existing.map((r) => r.source))
  let added = 0
  for (const c of entries) {
    if (seen.has(c.token) || sources.has(c.source)) continue
    check(existing.length + added < 30, '订阅条数上限为 30')
    const id = random(),
      { token, ...config } = c
    await db.batch([
      sql(
        db,
        'INSERT INTO feeds VALUES(?,?,?,?,?,?)',
        id,
        token,
        JSON.stringify(config),
        random(),
        +config.enabled,
        Date.now(),
      ),
      ...Object.keys(c.ua).map((k) =>
        sql(db, 'INSERT INTO variants(feed,kind,due) VALUES(?,?,?)', id, k, Date.now()),
      ),
    ])
    seen.add(token)
    sources.add(c.source)
    added++
  }
  return added
}
