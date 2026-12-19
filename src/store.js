import {
  defaults,
  check,
  normalize,
  target,
  pull,
  profiles,
  isLocal,
  localOutputs,
  agentPlan,
} from './feed.js'

export const random = () => crypto.randomUUID().replaceAll('-', '')
export const sql = (db, query, ...args) => (args.length ? db.prepare(query).bind(...args) : db.prepare(query))
const schema = [
  'CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY,data TEXT NOT NULL,rev TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,expires INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS limits(id TEXT PRIMARY KEY,n INTEGER NOT NULL,expires INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS feeds(id TEXT PRIMARY KEY,token TEXT UNIQUE NOT NULL,config TEXT NOT NULL,rev TEXT NOT NULL,enabled INTEGER NOT NULL,created INTEGER NOT NULL)',
  `CREATE TABLE IF NOT EXISTS variants(
 feed TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,kind TEXT NOT NULL,
 body TEXT,bytes INTEGER,count INTEGER,format TEXT,traffic TEXT,ok INTEGER,attempt INTEGER,error TEXT,
 failures INTEGER DEFAULT 0,due INTEGER,ticket TEXT,lease INTEGER DEFAULT 0,PRIMARY KEY(feed,kind))`,
  'CREATE TABLE IF NOT EXISTS local_inputs(feed TEXT PRIMARY KEY REFERENCES feeds(id) ON DELETE CASCADE,data TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS ua_match(feed TEXT,kind TEXT,base TEXT,winner TEXT,cursor INTEGER DEFAULT 0,PRIMARY KEY(feed,kind),FOREIGN KEY(feed,kind) REFERENCES variants(feed,kind) ON DELETE CASCADE)',
  `CREATE TABLE IF NOT EXISTS node_books(
    source TEXT PRIMARY KEY, feed TEXT REFERENCES feeds(id) ON DELETE CASCADE,
    kind TEXT, stamp INTEGER, rev TEXT NOT NULL, items TEXT NOT NULL, issues TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS collections(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT UNIQUE NOT NULL,
    rev TEXT NOT NULL, members TEXT NOT NULL, created INTEGER NOT NULL)`,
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
  return readSettings(row)
}
function readSettings(row) {
  const cfg = row ? JSON.parse(row.data) : defaults
  return { ...cfg, agents: { ...defaults.agents, ...cfg.agents }, rev: row?.rev || '' }
}
export async function getFeed(db, id, rev) {
  const row = await sql(
    db,
    'SELECT f.*,i.data AS input FROM feeds f LEFT JOIN local_inputs i ON i.feed=f.id WHERE f.id=?',
    id,
  ).first()
  check(row, '订阅已删除', 404)
  if (rev != null) check(rev === row.rev, '其他设备已修改此订阅，请关闭窗口后刷新', 409)
  return { ...row, config: { ...JSON.parse(row.config), ...JSON.parse(row.input || '{}') } }
}
export async function state(db) {
  const [feeds, variants, locks] = await db.batch([
    sql(db, 'SELECT id,token,config,rev FROM feeds ORDER BY created DESC'),
    sql(
      db,
      'SELECT feed,kind,bytes,count,format,traffic,ok,attempt,error,failures,due,lease,m.base,m.winner,m.cursor FROM variants LEFT JOIN ua_match m USING(feed,kind)',
    ),
    sql(db, 'SELECT host,until_ms FROM cooldowns WHERE until_ms>?', Date.now() + 60000),
  ])
  const limits = new Map(locks.results.map((r) => [r.host, r.until_ms]))
  const cfg = await settings(db)
  return {
    settings: cfg,
    agents: defaults.agents,
    items: feeds.results.map((f) => {
      const c = JSON.parse(f.config)
      const host = isLocal(c)
        ? c.fileName || (c.origin === 'file' ? '上传文件' : '粘贴内容')
        : new URL(c.override || c.source).hostname
      return {
        id: f.id,
        token: f.token,
        rev: f.rev,
        name: c.name,
        enabled: c.enabled,
        interval: c.interval,
        origin: c.origin || 'remote',
        mode: c.mode || 'raw',
        host,
        limitedUntil: isLocal(c) ? null : limits.get(host) || null,
        versions: variants.results
          .filter((v) => v.feed === f.id)
          .map(({ base, winner, cursor, ...v }) => {
            if (isLocal(c)) return v
            const plan = agentPlan(c, v.kind, cfg, { base, winner, cursor })
            return {
              ...v,
              manual: !!plan.manual,
              matchedUa: plan.manual ? plan.ua : plan.winner,
              pendingUa: plan.index ? plan.ua : null,
            }
          }),
      }
    }),
  }
}
export async function saveFeed(db, data, own, restoreToken) {
  const c = normalize(data, own),
    rev = random(),
    t = Date.now(),
    id = data.id || random()
  const old = data.id ? await getFeed(db, id, data.rev) : null
  const { content, overrides, ...meta } = c
  const outputs = isLocal(c) ? localOutputs(c) : null
  let ops = []
  if (old) {
    ops.push(
      sql(
        db,
        'UPDATE feeds SET config=?,rev=?,enabled=? WHERE id=? AND rev=?',
        JSON.stringify(meta),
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
        restoreToken || random(),
        JSON.stringify(meta),
        rev,
        +c.enabled,
        t,
      ),
    )
  }
  // Every follow-up statement is conditional on winning the same revision.
  const guard = 'EXISTS(SELECT 1 FROM feeds WHERE id=? AND rev=?)'
  if (outputs)
    ops.push(
      sql(
        db,
        'INSERT OR REPLACE INTO local_inputs(feed,data) SELECT ?,? WHERE ' + guard,
        id,
        JSON.stringify({ content, overrides }),
        id,
        rev,
      ),
    )
  const wasLocal = old && isLocal(old.config)
  if (wasLocal && !outputs) {
    ops.push(sql(db, 'DELETE FROM local_inputs WHERE feed=? AND ' + guard, id, id, rev))
    ops.push(sql(db, 'DELETE FROM variants WHERE feed=? AND ' + guard, id, id, rev))
  }
  const changed =
    old &&
    ((old.config.override || old.config.source) !== (c.override || c.source) ||
      (old.config.mode || 'raw') !== c.mode)
  for (const k of profiles) {
    const exists = old && (!wasLocal || isLocal(c)) && Object.hasOwn(old.config.ua, k)
    if (!Object.hasOwn(c.ua, k)) {
      if (exists)
        ops.push(sql(db, 'DELETE FROM variants WHERE feed=? AND kind=? AND ' + guard, id, k, id, rev))
      continue
    }
    if (outputs) {
      const v = outputs[k]
      ops.push(
        sql(
          db,
          'INSERT OR REPLACE INTO variants(feed,kind,body,bytes,count,format,ok,attempt) SELECT ?,?,?,?,?,?,?,? WHERE ' +
            guard,
          id,
          k,
          v.body,
          v.size,
          v.count,
          v.format,
          t,
          t,
          id,
          rev,
        ),
      )
      continue
    }
    if (!exists)
      ops.push(sql(db, 'INSERT INTO variants(feed,kind,due) SELECT ?,?,? WHERE ' + guard, id, k, t, id, rev))
    else {
      const refresh = changed || old.config.ua[k] !== c.ua[k] || (!old.config.enabled && c.enabled)
      if (changed || old.config.ua[k] !== c.ua[k])
        ops.push(sql(db, 'DELETE FROM ua_match WHERE feed=? AND kind=? AND ' + guard, id, k, id, rev))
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
  const filters = [
      "feed IN (SELECT id FROM feeds WHERE enabled=1 AND coalesce(json_extract(config,'$.origin'),'remote')='remote')",
      'lease<=?',
    ],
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

// One upstream request at a time per hostname, including probes and other Workers.
// The longer reservation protects a slow fetch, then shrinks to the normal spacing.
export const spacing = 3500
export const reservation = 20000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function releaseHost(db, host, lock, started, cooldown) {
  if (cooldown)
    return sql(
      db,
      'INSERT INTO cooldowns VALUES(?,?) ON CONFLICT(host) DO UPDATE SET until_ms=max(until_ms,excluded.until_ms)',
      host,
      Date.now() + cooldown,
    )
  return sql(db, 'UPDATE cooldowns SET until_ms=? WHERE host=? AND until_ms=?', started + spacing, host, lock)
}

function claim(db, job, now, lock) {
  const { feed, kind, rev, host, ticket, attempt } = job
  return [
    sql(
      db,
      `UPDATE variants SET lease=?,ticket=? WHERE feed=? AND kind=? AND due<=? AND lease<=?
    AND attempt IS ? AND EXISTS(SELECT 1 FROM feeds WHERE id=? AND rev=? AND enabled=1)
    AND NOT EXISTS(SELECT 1 FROM cooldowns WHERE host=? AND until_ms>?)`,
      now + 60000,
      ticket,
      feed,
      kind,
      now,
      now,
      attempt,
      feed,
      rev,
      host,
      now,
    ),
    sql(
      db,
      'INSERT OR REPLACE INTO cooldowns SELECT ?,? WHERE EXISTS(SELECT 1 FROM variants WHERE feed=? AND kind=? AND ticket=?)',
      host,
      lock,
      feed,
      kind,
      ticket,
    ),
  ]
}

// Manual requests are scoped to the selected version/feed. Cron also picks up
// unfinished work after an interrupted request or a deployment.
export async function runBatch(
  db,
  { id = '', kind = '', request = fetch, scheduled = false, limit = 20, wait = sleep } = {},
) {
  const deadline = Date.now() + (scheduled ? 43000 : 15500)
  let remaining = 40,
    count = 0
  const filters = [
    'f.enabled=1',
    "coalesce(json_extract(f.config,'$.origin'),'remote')='remote'",
    'v.lease<=?',
    '(v.due<=? OR (m.cursor>0 AND v.due<=?))',
  ]
  const args = []
  if (id) {
    filters.push('v.feed=?')
    args.push(id)
  }
  if (kind) {
    filters.push('v.kind=?')
    args.push(kind)
  }
  const query = `SELECT v.feed,v.kind,v.attempt,v.due,v.failures,f.config,f.rev,m.base,m.winner,m.cursor
 FROM variants v JOIN feeds f ON f.id=v.feed LEFT JOIN ua_match m ON m.feed=v.feed AND m.kind=v.kind
 WHERE ${filters.join(' AND ')} ORDER BY v.due,v.rowid`
  // Reserve room for the D1 calls, redirects, authentication and other admin work.
  while (count < limit && remaining >= 6 && Date.now() <= deadline) {
    const now = Date.now()
    const [rows, locks, settingsRows] = await db.batch([
      sql(db, query, now, now, now + spacing, ...args),
      sql(db, 'SELECT host,until_ms FROM cooldowns WHERE until_ms>?', now),
      sql(db, 'SELECT * FROM settings WHERE id=1'),
    ])
    remaining--
    const cfg = readSettings(settingsRows.results[0])
    const held = new Map(locks.results.map((r) => [r.host, r.until_ms]))
    const byHost = new Map()
    let busy = false
    for (const row of rows.results) {
      const c = JSON.parse(row.config)
      const url = target(c.override || c.source),
        host = new URL(url).hostname
      if (byHost.has(host)) continue
      const ready = Math.max(row.due, held.get(host) || 0)
      if (ready > now + spacing && ready <= now + reservation) {
        busy = true
        continue
      }
      if (ready <= deadline) byHost.set(host, { ...row, c, url, host, ready, ticket: random() })
    }
    if (!byHost.size) {
      // Another request or a probe may still be using this host.
      if (busy && wait && now + 1000 <= deadline) {
        await wait(1000)
        continue
      }
      break
    }
    const jobs = [...byHost.values()].sort((a, b) => a.ready - b.ready)
    // Keep simultaneous hosts in one round even when their clocks differ by a few ms.
    const near = jobs.filter((j) => j.ready <= jobs[0].ready + 80)
    const delay = near.at(-1).ready - Date.now()
    if (delay > 0 && !wait) break
    if (delay > 0) await wait(delay)
    const start = Date.now(),
      lock = start + reservation
    if (start > deadline) break
    const width = Math.min(5, limit - count, Math.floor((remaining - 2) / 3))
    const ready = jobs.filter((j) => j.ready <= start).slice(0, width)
    if (!ready.length) continue
    const claims = await db.batch(ready.flatMap((job) => claim(db, job, start, lock)))
    remaining--
    const active = ready.filter((_, i) => claims[i * 2].meta.changes)
    if (!active.length) continue
    const fetchCounted = (...args) => {
      remaining--
      return request(...args)
    }
    const writes = await Promise.all(
      active.map(async (job) => {
        const started = Date.now()
        const plan = agentPlan(job.c, job.kind, cfg, job)
        const result = await pull(job.url, job.kind, plan.ua, fetchCounted, job.c.mode)
        return resultStatements(db, job, cfg, plan, result, started, lock)
      }),
    )
    await db.batch([
      ...writes.flat(),
      sql(db, 'DELETE FROM events WHERE id <= (SELECT id FROM events ORDER BY id DESC LIMIT 1 OFFSET 500)'),
    ])
    remaining--
    count += active.length
  }
  return count
}

function resultStatements(db, row, cfg, plan, result, now, lock) {
  const { feed, kind, host, ticket, c } = row

  const matching = result.mismatch && plan.next
  const at = Date.now(),
    error = matching ? '格式不符，等待尝试其他 UA' : result.error || null,
    failures = matching ? row.failures : error ? row.failures + 1 : 0
  const retryIndex = failures > 0 ? (failures - 1) % (cfg.retries + 1) : 0
  const retry = failures > 0 && retryIndex < cfg.retries
  const delay = matching
    ? Math.max(1, now + spacing - at)
    : retry
      ? Math.max(result.cooldown || 0, 300000 * 2 ** retryIndex)
      : c.interval * 60000
  const due = delay ? at + Math.max(delay, result.cooldown || 0) : null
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
  ]
  if (!plan.manual)
    ops.unshift(
      sql(
        db,
        'INSERT OR REPLACE INTO ua_match(feed,kind,base,winner,cursor) SELECT feed,kind,?,?,? FROM variants WHERE feed=? AND kind=? AND ticket=?',
        plan.base,
        error ? plan.winner : plan.ua,
        matching ? plan.index + 1 : 0,
        feed,
        kind,
        ticket,
      ),
    )
  ops.push(releaseHost(db, host, lock, now, result.cooldown))
  if (result.cooldown) {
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
  return ops
}
export async function backup(db) {
  const rows = await sql(
    db,
    'SELECT config,token,i.data AS input FROM feeds f LEFT JOIN local_inputs i ON i.feed=f.id ORDER BY created',
  ).all()
  return {
    version: 1,
    items: rows.results.map((r) => ({
      ...JSON.parse(r.config),
      ...JSON.parse(r.input || '{}'),
      token: r.token,
    })),
  }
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
  const existing = (await sql(db, "SELECT token,json_extract(config,'$.source') source FROM feeds").all())
      .results,
    seen = new Set(existing.map((r) => r.token)),
    sources = new Set(existing.map((r) => r.source))
  for (const row of (await sql(db, 'SELECT token FROM collections').all()).results) seen.add(row.token)
  let added = 0
  for (const c of entries) {
    if (seen.has(c.token) || (c.source && sources.has(c.source))) continue
    check(existing.length + added < 30, '订阅条数上限为 30')
    const { token, ...config } = c
    await saveFeed(db, config, own, token)
    seen.add(token)
    sources.add(c.source)
    added++
  }
  return added
}
