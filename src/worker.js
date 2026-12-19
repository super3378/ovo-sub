import {
  catalog,
  changeCollection,
  collectionOutput,
  collections,
  libraryBackup,
  restoreBook,
  restoreGroup,
} from './library.js'
import { renderSVG } from 'uqr'
import {
  Problem,
  check,
  client,
  interval,
  profiles,
  userAgent,
  readText,
  normalize,
  agents,
  agentPlan,
  isLocal,
  localOutputs,
  pull,
  target,
} from './feed.js'
import {
  sql,
  init,
  settings,
  getFeed,
  state,
  saveFeed,
  enqueue,
  runBatch,
  reservation,
  releaseHost,
  random,
  backup,
  restore,
} from './store.js'

const privacy = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy':
    "default-src 'self'; base-uri 'none'; object-src 'none'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'",
}
const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { ...privacy, ...headers } })
const text = (body, status = 200, headers = {}) =>
  new Response(body, {
    status,
    headers: { ...privacy, 'Content-Type': 'text/plain; charset=utf-8', ...headers },
  })
const bytes = (s) => new TextEncoder().encode(s)
async function digest(value) {
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(value)))))
}
async function equalPassword(a, b) {
  const left = await digest(a),
    right = await digest(b)
  let diff = 0
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i)
  return diff === 0
}
async function quota(db, id, limit, period) {
  const now = Date.now()
  const row = await sql(
    db,
    `INSERT INTO limits VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET
 n=CASE WHEN expires<=? THEN 1 ELSE n+1 END,
 expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING n`,
    id,
    now + period,
    now,
    now,
  ).first()
  check(row.n <= limit, '操作过于频繁，请稍后再试', 429)
}
async function deliver(req, db, token, fixedKind) {
  // Only the universal URL can fall back to a different enabled profile.
  const selector = fixedKind ? 'AND v.kind=?' : "ORDER BY (v.kind=?) DESC,(v.kind='clash') DESC,v.kind"
  let row = await sql(
    db,
    `SELECT v.kind,v.body,v.traffic,v.format FROM feeds f JOIN variants v ON v.feed=f.id
 WHERE f.token=? AND f.enabled=1 ${selector} LIMIT 1`,
    token,
    fixedKind || client(req.headers.get('User-Agent') || ''),
  ).first()
  if (!row) row = await collectionOutput(db, token, fixedKind || client(req.headers.get('User-Agent') || ''))
  if (!row) return text('Not found', 404)
  if (!row.body) return text('Subscription not ready', 503, { 'Retry-After': '120' })
  const headers = {
    ...(!fixedKind && { Vary: 'User-Agent' }),
    'Content-Disposition':
      'attachment; filename="subscription.' +
      ({ YAML: 'yaml', JSON: 'json', CONF: 'conf' }[row.format] || 'txt') +
      '"',
  }
  if (row.traffic) headers['Subscription-Userinfo'] = row.traffic
  return text(req.method === 'HEAD' ? null : row.body, 200, headers)
}
function config(data) {
  const cfg = { interval: interval(data.interval), hours: data.hours, retries: data.retries, agents: {} }
  check([1, 12, 24, 168, 720].includes(cfg.hours) && [0, 1, 2, 3].includes(cfg.retries), '设置无效')
  for (const k of profiles)
    cfg.agents[k] = userAgent(data.agents?.[k] ?? (k === 'singbox' ? agents[k] : undefined))
  return cfg
}
async function admin(req, url, env, ctx) {
  const db = env.DB,
    secret = env.ADMIN_PASSWORD
  const action = url.pathname.slice(5)
  check(
    req.method === 'POST' &&
      req.headers.get('Origin') === url.origin &&
      req.headers.get('content-type')?.split(';')[0] === 'application/json',
    '不允许的请求',
    403,
  )
  async function payload(cap) {
    let data
    try {
      data = JSON.parse((await readText(req, cap)).body)
    } catch {
      throw new Problem('请求内容无效或过大')
    }
    check(data && typeof data === 'object', '请求格式无效')
    return data
  }
  const now = Date.now(),
    sid = req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-ovo=([a-f0-9]{64})(?:;|$)/)?.[1]
  const session = async (id) => digest('ovo/v1/' + id + '/' + secret)
  const cookie = (v, ttl) => ({
    'Set-Cookie': '__Host-ovo=' + v + '; HttpOnly; Secure; Path=/; SameSite=Strict; Max-Age=' + ttl,
  })
  if (action === 'login') {
    const data = await payload(16384)
    const ip = req.headers.get('CF-Connecting-IP') || 'local'
    const limitId = await digest('login' + ip)
    await quota(db, limitId, 8, 600000)
    check(
      typeof data.password === 'string' && (await equalPassword(data.password, secret)),
      '管理密码不正确',
      401,
    )
    const id = random() + random(),
      ttl = (await settings(db)).hours * 3600
    await db.batch([
      sql(db, 'DELETE FROM limits WHERE id=?', limitId),
      sql(db, 'INSERT INTO sessions VALUES(?,?)', await session(id), now + ttl * 1000),
    ])
    return json({ ok: true }, 200, cookie(id, ttl))
  }
  const key = sid ? await session(sid) : ''
  if (action === 'logout') {
    await sql(db, 'DELETE FROM sessions WHERE id=?', key).run()
    return json({ ok: true }, 200, cookie('', 0))
  }
  check(
    key && (await sql(db, 'SELECT 1 FROM sessions WHERE id=? AND expires>?', key, now).first()),
    '请先登录',
    401,
  )
  const data = await payload(
    ['test', 'save', 'restore', 'catalog', 'restoreBook'].includes(action) ? 2097152 : 524288,
  )
  const kick = (id = '', kind = '') =>
    ctx.waitUntil(runBatch(db, { id, kind }).catch(() => console.warn('Refresh postponed until next tick')))
  const id = data.id
  if (id != null) check(typeof id === 'string' && /^[a-f0-9]{32}$/.test(id), '订阅编号无效')
  switch (action) {
    case 'catalog':
      return json(await catalog(db, data))
    case 'collections':
      return json(await collections(db))
    case 'collection':
      return json(await changeCollection(db, data))
    case 'libraryBackup':
      return json(await libraryBackup(db))
    case 'restoreBook':
      return json(await restoreBook(db, data))
    case 'restoreGroup':
      return json(await restoreGroup(db, data))
    case 'state':
      return json(await state(db))
    case 'logs':
      return json(
        (
          await sql(
            db,
            `SELECT e.*,json_extract(f.config,'$.name') name FROM events e JOIN feeds f ON f.id=e.feed ORDER BY e.id DESC LIMIT 500`,
          ).all()
        ).results,
      )
    case 'get':
      return json((await getFeed(db, id)).config)
    case 'preview': {
      const row = await sql(db, 'SELECT body FROM variants WHERE feed=? AND kind=?', id, data.kind).first()
      check(row?.body, '该版本暂无缓存', 404)
      return json({ body: row.body })
    }
    case 'qr': {
      const row = data.collection
        ? await sql(db, 'SELECT token FROM collections WHERE id=?', id).first()
        : await getFeed(db, id)
      check(row, '订阅已删除', 404)
      return json({ svg: renderSVG(url.origin + '/sub/' + row.token, { border: 4 }) })
    }
    case 'test': {
      const c = normalize(data, url.hostname),
        kind = data.kind
      check(Object.hasOwn(c.ua, kind), '版本未启用')
      if (isLocal(c)) {
        const { body, ...report } = localOutputs(c)[kind]
        return json(report)
      }
      const address = target(c.override || c.source, url.hostname),
        host = new URL(address).hostname
      const started = Date.now(),
        lock = started + reservation
      const result = await sql(
        db,
        'INSERT INTO cooldowns VALUES(?,?) ON CONFLICT(host) DO UPDATE SET until_ms=excluded.until_ms WHERE until_ms<=?',
        host,
        lock,
        started,
      ).run()
      check(result.meta.changes, '此来源仍在冷却，请稍后再试', 429)
      const match = id
        ? await sql(
            db,
            `SELECT m.* FROM ua_match m JOIN feeds f ON f.id=m.feed WHERE m.feed=? AND m.kind=? AND coalesce(nullif(json_extract(f.config,'$.override'),''),json_extract(f.config,'$.source'))=?`,
            id,
            kind,
            c.override || c.source,
          ).first()
        : null
      const plan = agentPlan(c, kind, await settings(db), match || {})
      const probeStart = Date.now()
      const { body, ...report } = await pull(address, kind, plan.ua, fetch, c.mode)
      report.ua = plan.ua
      if (report.mismatch && plan.next) report.error += '。保存后将自动尝试其他 UA'
      await releaseHost(db, host, lock, probeStart, report.cooldown).run()
      return json(report)
    }
    case 'save': {
      if (!id) check((await sql(db, 'SELECT COUNT(*) n FROM feeds').first()).n < 30, '最多可添加 30 条订阅')
      else check(typeof data.rev === 'string', '需要版本号')
      const saved = await saveFeed(db, data, url.hostname)
      if (data.enabled !== false && !isLocal(data)) kick(saved)
      return json({ id: saved })
    }
    case 'refresh': {
      check(!data.kind || profiles.includes(data.kind), '版本无效')
      if (id) {
        const row = await getFeed(db, id)
        check(row.enabled, '订阅已停用')
        check(!isLocal(row.config), '本地内容请在编辑中替换')
      }
      await enqueue(db, id, data.kind)
      kick(id, data.kind)
      break
    }
    case 'delete':
    case 'rotate': {
      check(id && typeof data.rev === 'string', '需要版本号')
      const result = await (
        action === 'delete'
          ? sql(db, 'DELETE FROM feeds WHERE id=? AND rev=?', id, data.rev)
          : sql(db, 'UPDATE feeds SET token=?,rev=? WHERE id=? AND rev=?', random(), random(), id, data.rev)
      ).run()
      check(result.meta.changes, '订阅已在其他设备更改', 409)
      break
    }
    case 'settings': {
      const c = config(data)
      const stmt = data.rev
        ? sql(
            db,
            'UPDATE settings SET data=?,rev=? WHERE id=1 AND rev=?',
            JSON.stringify(c),
            random(),
            data.rev,
          )
        : sql(db, 'INSERT OR IGNORE INTO settings VALUES(1,?,?)', JSON.stringify(c), random())
      check((await stmt.run()).meta.changes, '设置已更新，请重新加载', 409)
      break
    }
    case 'revoke':
      await sql(db, 'DELETE FROM sessions WHERE id<>?', key).run()
      break
    case 'backup':
      return json(await backup(db))
    case 'restore':
      return json({ added: await restore(db, data, url.hostname) })
    default:
      throw new Problem('没有此接口', 404)
  }
  return json({ ok: true })
}
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url),
      path = url.pathname
    try {
      if (!path.startsWith('/api/') && !path.startsWith('/sub/')) {
        const asset = await env.ASSETS.fetch(req)
        const headers = new Headers(asset.headers)
        for (const [k, v] of Object.entries(privacy)) headers.set(k, v)
        return new Response(asset.body, { status: asset.status, headers })
      }
      check(
        env.ADMIN_PASSWORD?.length >= 12 && env.DB,
        '请先在 Cloudflare 绑定 DB，并设置至少 12 位的 ADMIN_PASSWORD 密钥',
        503,
      )
      await init(env.DB)
      if (path.startsWith('/api/')) return await admin(req, url, env, ctx)
      const match = path.match(/^\/sub\/([a-f0-9]{32})(?:\/([a-z0-9]+))?$/)
      if (!match || (match[2] && !profiles.includes(match[2])) || !['GET', 'HEAD'].includes(req.method))
        return text('Not found', 404)
      return await deliver(req, env.DB, match[1], match[2])
    } catch (e) {
      if (e instanceof Problem) return json({ error: e.message }, e.status)
      return json({ error: '服务暂时不可用，请检查数据库绑定或稍后重试' }, 500)
    }
  },
  async scheduled(event, env) {
    if (!env.DB || env.ADMIN_PASSWORD?.length < 12 || !env.ADMIN_PASSWORD) return
    await init(env.DB)
    await runBatch(env.DB, { scheduled: true })
    if (new Date(event.scheduledTime).getUTCMinutes() === 0) {
      const now = Date.now()
      await env.DB.batch([
        sql(env.DB, 'DELETE FROM sessions WHERE expires<=?', now),
        sql(env.DB, 'DELETE FROM limits WHERE expires<=?', now),
        sql(env.DB, 'DELETE FROM cooldowns WHERE until_ms<=?', now),
      ])
    }
  },
}
