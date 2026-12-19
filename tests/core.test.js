import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import worker from '../src/worker.js'
import { pull, inspect, client, normalize, target, agents } from '../src/feed.js'
import { init, sql, state, getFeed, saveFeed, enqueue, runBatch, restore, backup } from '../src/store.js'

const runOne = (db, request) => runBatch(db, { request, limit: 1, wait: null })
// Run production queries against SQLite with the same batch atomicity as D1.
const raw = new DatabaseSync(':memory:')
const db = {
  prepare(query) {
    const s = () => raw.prepare(query)
    let args = []
    return {
      bind(...a) {
        args = a
        return this
      },
      first() {
        return s().get(...args) || null
      },
      all() {
        return { results: s().all(...args) }
      },
      run() {
        return { meta: s().run(...args) }
      },
      batchItem() {
        return s().columns().length ? this.all() : this.run()
      },
    }
  },
  batch(statements) {
    raw.exec('BEGIN')
    try {
      const result = statements.map((s) => s.batchItem())
      raw.exec('COMMIT')
      return Promise.resolve(result)
    } catch (e) {
      raw.exec('ROLLBACK')
      throw e
    }
  },
}
const env = { DB: db, ADMIN_PASSWORD: crypto.randomUUID() }
const origin = 'https://app.example.org'
const feed = {
  name: 'Example',
  source: 'https://feed.example.com/list#Example',
  enabled: true,
  ua: { clash: '' },
  interval: 360,
}
const yaml = 'proxies:\n  - {name: sample, type: ss, server: example.org, port: 443}'
const list = btoa('ss://example')
const serve = async () =>
  new Response(yaml, { headers: { 'subscription-userinfo': 'upload=12; total=100; unknown=anything' } })
const row = () => raw.prepare('SELECT * FROM variants').get()
const api = (name, data = {}, cookie = '', from = origin) =>
  worker.fetch(
    new Request(origin + '/api/' + name, {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json', Origin: from },
      body: JSON.stringify(data),
    }),
    env,
    { waitUntil: () => {} },
  )
const sub = (token, ua = '') =>
  worker.fetch(new Request(origin + '/sub/' + token, { headers: { 'User-Agent': ua } }), env, {})
const login = async () =>
  (await api('login', { password: env.ADMIN_PASSWORD })).headers.get('Set-Cookie').split(';')[0]
beforeEach(async () => {
  await init(db)
  raw.exec(
    'DELETE FROM node_books;DELETE FROM collections;DELETE FROM feeds;DELETE FROM cooldowns;DELETE FROM limits;DELETE FROM sessions;DELETE FROM settings',
  )
})
test('validates content by profile, including providers', () => {
  assert.equal(inspect(yaml, 'clash').count, 1)
  assert.equal(
    inspect('proxy-providers:\n  remote: {type: http, url: "https://example.org/list"}', 'clash').count,
    0,
  )
  for (const x of ['proxies: []', 'proxies: [{}]', '<html>denied', '', list])
    assert.throws(() => inspect(x, 'clash'))
  assert.equal(inspect(list, 'v2rayn').count, 1)
  assert.throws(() => inspect(btoa('expired'), 'shadowrocket'))
  assert.equal(client('ClashMetaForAndroid'), 'clash')
})
test('source validation strips fragments, rejects unsafe inputs and leaves original intact', () => {
  assert.equal(target(feed.source), 'https://feed.example.com/list')
  for (const u of [
    'http://example.com',
    'https://127.1',
    'https://0x7f000001',
    'https://[::1]',
    'https://app.example.org',
    'https://name@host.example.org',
    'https://host.local',
  ])
    assert.throws(() => target(u, 'app.example.org'))
  assert.throws(() => normalize({ ...feed, ua: { clash: 'a\r\nX: 1' } }))
  const custom = { ...feed, source: 'https://192.0.2.1/proxy', override: feed.source }
  assert.equal(normalize(custom).source, custom.source)
})
test('redirect boundary, UA, size, and retry-after', async () => {
  const r = await pull(feed.source, 'clash', agents.clash, async (u, options) => {
    assert.equal(options.headers['User-Agent'], agents.clash)
    return Response.redirect('https://other.example.org/')
  })
  assert.match(r.error, /跨域/)
  assert.ok((await pull(feed.source, 'clash', 'x', async () => new Response('a'.repeat(1048577)))).error)
  assert.equal(
    (
      await pull(
        feed.source,
        'clash',
        'x',
        async () => new Response(null, { status: 429, headers: { 'Retry-After': '1800' } }),
      )
    ).cooldown,
    1800000,
  )
})
test('no public administration, cross-site writes, or stale sessions', async () => {
  assert.equal((await api('state')).status, 401)
  assert.equal((await api('login', {}, '', 'https://untrusted.example.com')).status, 403)
  const cookie = await login()
  assert.equal((await api('state', {}, cookie)).status, 200)
  await api('logout', {}, cookie)
  assert.equal((await api('state', {}, cookie)).status, 401)
  for (let i = 0; i < 8; i++) assert.equal((await api('login', { password: 'bad' })).status, 401)
  assert.equal((await api('login', { password: 'bad' })).status, 429)
})
test('one URL dispatches to distinct valid caches and supports rotation', async () => {
  const id = await saveFeed(db, { ...feed, ua: { clash: '', shadowrocket: '', v2rayn: '' } })
  const { token, rev } = await getFeed(db, id)
  assert.equal((await sub(token)).status, 503)
  await runOne(db, serve)
  await runOne(db, serve)
  assert.equal(raw.prepare('SELECT count(*) n FROM events').get().n, 1)
  for (let i = 0; i < 2; i++) {
    raw.exec('DELETE FROM cooldowns')
    await runOne(db, async () => new Response(i ? btoa('ss://more') : list))
  }
  const r = await sub(token)
  assert.equal(r.headers.get('subscription-userinfo'), 'upload=12; total=100')
  assert.equal(await r.text(), yaml)
  assert.equal(await (await sub(token, 'Shadowrocket')).text(), list)
  assert.equal(await (await sub(token, 'v2rayN')).text(), btoa('ss://more'))
  assert.equal(await (await sub(token + '/clash', 'Shadowrocket')).text(), yaml)
  assert.equal(await (await sub(token + '/shadowrocket', 'v2rayN')).text(), list)
  assert.equal(await (await sub(token + '/v2rayn', 'mihomo')).text(), btoa('ss://more'))
  assert.equal((await sub(token + '/clash')).headers.get('subscription-userinfo'), 'upload=12; total=100')
  const cookie = await login()
  assert.equal((await api('rotate', { id, rev }, cookie)).status, 200)
  assert.equal((await sub(token)).status, 404)
  assert.equal((await sub(token + '/clash')).status, 404)
  const fresh = await getFeed(db, id)
  assert.equal((await sub(fresh.token)).status, 200)
  assert.equal((await sub(fresh.token + '/clash')).status, 200)
  assert.equal((await api('delete', { id, rev: fresh.rev }, cookie)).status, 200)
  assert.equal((await sub(fresh.token)).status, 404)
  assert.equal(row(), undefined)
})
test('fixed client paths never fall back to an unrelated cache', async () => {
  const id = await saveFeed(db, { ...feed, ua: { clash: '', shadowrocket: '' } })
  const { token, rev } = await getFeed(db, id)
  await runOne(db, serve)
  assert.equal(await (await sub(token, 'v2rayN')).text(), yaml)
  assert.equal((await sub(token + '/shadowrocket', 'mihomo')).status, 503)
  for (const suffix of ['/v2rayn', '/unknown', '/clash/extra']) {
    assert.equal((await sub(token + suffix, 'mihomo')).status, 404)
  }
  await saveFeed(db, { ...feed, id, rev, enabled: false })
  assert.equal((await sub(token + '/clash')).status, 404)
})
test('failure retains cache, logs error, backs off and respects disabled state', async () => {
  const id = await saveFeed(db, feed)
  await runOne(db, serve)
  const ok = row().ok
  await enqueue(db, id)
  raw.exec('DELETE FROM cooldowns')
  await runOne(db, async () => new Response('proxies: []'))
  assert.equal(row().ok, ok)
  assert.ok(row().due > Date.now() + 290000)
  assert.match(row().error, /节点/)
  assert.equal(row().body, yaml)
  const { rev, token } = await getFeed(db, id)
  await saveFeed(db, { ...feed, id, rev, enabled: false })
  assert.equal((await sub(token)).status, 404)
  await assert.rejects(saveFeed(db, { ...feed, id, rev }), /其他设备/)
})
test('stale response cannot overwrite a changed source', async () => {
  const id = await saveFeed(db, feed)
  await runOne(db, async () => {
    const { rev } = await getFeed(db, id)
    await saveFeed(db, { ...feed, id, rev, source: 'https://new.example.org/list' })
    return serve()
  })
  assert.equal(row().body, null)
  assert.equal(row().lease, 0)
})
test('backup restoration is additive and keeps public links', async () => {
  const id = await saveFeed(db, feed)
  const snapshot = await backup(db)
  assert.equal(await restore(db, snapshot), 0)
  sql(db, 'DELETE FROM feeds WHERE id=?', id).run()
  assert.equal(await restore(db, snapshot), 1)
  assert.equal((await state(db)).items[0].token, snapshot.items[0].token)
})

test('checks subscription bodies regardless of MIME, including real HTML and empty 200 responses', async () => {
  const response =
    (body, type = 'text/html; charset=utf-8') =>
    async () =>
      new Response(body, { headers: { 'Content-Type': type } })
  for (const [kind, body] of [
    ['clash', yaml],
    ['shadowrocket', list],
    ['v2rayn', 'ss://example'],
  ]) {
    const r = await pull(feed.source, kind, agents[kind], response(body))
    assert.equal(r.count, 1)
    assert.equal(r.body, body)
    for (const bad of [
      '',
      '  <!DOCTYPE html><html>login</html>',
      '<html>\nss://example\n</html>',
      'not a subscription',
    ]) {
      const result = await pull(feed.source, kind, agents[kind], response(bad, 'text/plain'))
      assert.ok(result.error)
      assert.equal(result.body, undefined)
    }
  }
})
test('a real HTML page cannot replace a mislabeled but valid YAML cache', async () => {
  const id = await saveFeed(db, feed)
  const asHtml = (body) => async () => new Response(body, { headers: { 'Content-Type': 'text/html' } })
  await runOne(db, asHtml(yaml))
  assert.equal(row().body, yaml)
  raw.exec('DELETE FROM cooldowns')
  await enqueue(db, id)
  await runOne(db, asHtml('<html><body>Access denied</body></html>'))
  assert.match(row().error, /网页/)
  assert.equal(row().body, yaml)
})

test('automatic UA discovery respects the cooldown, learns per version and honors a manual override', async () => {
  const id = await saveFeed(db, feed)
  const seen = []
  const request = async (_, opts) => {
    seen.push(opts.headers['User-Agent'])
    return seen.length === 1 ? new Response(list) : serve()
  }
  await runOne(db, request)
  assert.equal(row().failures, 0)
  assert.match((await state(db)).items[0].versions[0].pendingUa, /clash-verge/)
  await enqueue(db, id)
  await runOne(db, request)
  assert.equal(seen.length, 1)
  const next = async () => {
    raw.exec('DELETE FROM cooldowns')
    await enqueue(db, id)
    await runOne(db, request)
  }
  await next()
  assert.equal(row().body, yaml)
  assert.equal((await state(db)).items[0].versions[0].matchedUa, seen[1])
  await next()
  assert.deepEqual(seen, [agents.clash, 'clash-verge/v2.4.7', 'clash-verge/v2.4.7'])
  const { rev } = await getFeed(db, id)
  await saveFeed(db, { ...feed, id, rev, ua: { clash: 'manual/1' } })
  await next()
  assert.equal(seen.at(-1), 'manual/1')
  assert.equal((await state(db)).items[0].versions[0].manual, true)
})
test('HTTP and HTML failures never probe alternate agents, and bad formats stop after one pass', async () => {
  const id = await saveFeed(db, feed)
  const attempt = async (r) => {
    raw.exec('DELETE FROM cooldowns')
    await enqueue(db, id)
    await runOne(db, async () => r)
    return (await state(db)).items[0].versions[0]
  }
  for (const r of [
    new Response('<html>'),
    ...[401, 403, 429].map((status) => new Response('', { status })),
  ]) {
    const v = await attempt(r)
    assert.equal(v.pendingUa, null)
    assert.equal(v.failures, 1)
  }
  for (let i = 0; i < 3; i++) {
    const v = await attempt(new Response(list))
    assert.equal(!!v.pendingUa, i < 2)
    assert.equal(v.failures, i === 2 ? 1 : 0)
  }
})
test('local sources preserve original files, replace in place, skip network jobs and survive backup', async () => {
  const content = '\uFEFF# test\r\nvalue = 1\r\n'
  const c = {
    name: 'Example',
    origin: 'file',
    mode: 'raw',
    fileName: 'test.conf',
    content,
    overrides: { v2rayn: list },
    ua: { clash: '', v2rayn: '' },
  }
  const id = await saveFeed(db, c)
  const { token, rev } = await getFeed(db, id)
  assert.equal((await getFeed(db, id)).config.content, content)
  assert.equal(
    new TextDecoder('utf-8', { ignoreBOM: true }).decode(await (await sub(token)).arrayBuffer()),
    content,
  )
  assert.equal(await (await sub(token + '/v2rayn')).text(), list)
  assert.equal(JSON.stringify(await state(db)).includes('value = 1'), false)
  await enqueue(db)
  assert.equal(row().due, null)
  let n = 0
  await runOne(db, async () => {
    n++
    return serve()
  })
  assert.equal(n, 0)
  await assert.rejects(saveFeed(db, { ...c, id, rev, mode: 'convert' }))
  assert.equal((await getFeed(db, id)).rev, rev)
  const replacement = {
    ...c,
    origin: 'paste',
    mode: 'convert',
    content: 'trojan://example@192.0.2.1:443#abc',
    ua: { clash: '', singbox: '', v2rayn: '' },
  }
  await saveFeed(db, { ...replacement, id, rev })
  assert.match(await (await sub(token)).text(), /手动选择/)
  assert.equal((await (await sub(token, 'sing-box')).json()).outbounds[1].tag, 'abc')
  await assert.rejects(saveFeed(db, { ...c, id, rev }), /其他设备/)
  await saveFeed(db, c)
  const copy = await backup(db)
  raw.exec('DELETE FROM feeds')
  assert.equal(await restore(db, copy), 2)
  assert.equal(await restore(db, copy), 0)
  assert.match(await (await sub(token + '/clash')).text(), /手动选择/)
})
test('changing between remote and local drops queued jobs and stale bodies, never rotates the link', async () => {
  const id = await saveFeed(db, feed)
  const { rev, token } = await getFeed(db, id)
  await runOne(db, async () => {
    await saveFeed(db, { id, rev, name: 'local', origin: 'paste', content: 'new', ua: { clash: '' } })
    return serve()
  })
  assert.equal(await (await sub(token)).text(), 'new')
  assert.equal(raw.prepare('SELECT count(*) n FROM ua_match').get().n, 0)
  await saveFeed(db, { ...feed, id, rev: (await getFeed(db, id)).rev })
  assert.equal((await sub(token)).status, 503)
  assert.equal(raw.prepare('SELECT count(*) n FROM local_inputs').get().n, 0)
})
test('conversion of upstream links keeps traffic and the last good cache after invalid updates', async () => {
  const id = await saveFeed(db, { ...feed, mode: 'convert' })
  await runOne(
    db,
    async () =>
      new Response('anytls://pass@192.0.2.1:443#demo', {
        headers: { 'Subscription-Userinfo': 'total=500' },
      }),
  )
  const body = row().body
  assert.match(body, /anytls/)
  assert.equal(row().traffic, 'total=500')
  raw.exec('DELETE FROM cooldowns')
  await enqueue(db, id)
  await runOne(db, async () => new Response('unknown://example.org'))
  assert.equal(row().body, body)
  assert.match(row().error, /不支持/)
})

function mockClock(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  return async (ms) => t.mock.timers.tick(ms)
}

test('five domains drain twenty versions in parallel rounds with 3.5 s between starts', async (t) => {
  const wait = mockClock(t)
  const ua = { clash: '', shadowrocket: '', v2rayn: '', singbox: '' }
  for (let i = 0; i < 5; i++)
    await saveFeed(db, { ...feed, source: 'https://feed' + i + '.example.org/list', ua })
  const times = new Map()
  let pending = 0,
    peak = 0
  const request = async (url, opts) => {
    const host = new URL(url).hostname
    times.set(host, [...(times.get(host) || []), Date.now()])
    peak = Math.max(peak, ++pending)
    await Promise.resolve()
    pending--
    const k = client(opts.headers['User-Agent'])
    return k === 'clash'
      ? serve()
      : new Response(
          k === 'singbox'
            ? JSON.stringify({ outbounds: [{ type: 'trojan', server: 'example.org', server_port: 443 }] })
            : list,
        )
  }
  const start = Date.now()
  assert.equal(await runBatch(db, { wait, request }), 20)
  assert.equal(peak, 5)
  assert.equal(times.size, 5)
  for (const starts of times.values())
    assert.deepEqual(
      starts.map((t) => t - start),
      [0, 3500, 7000, 10500],
    )
  assert.equal(raw.prepare('SELECT count(*) n FROM variants WHERE ok IS NOT NULL').get().n, 20)
})
test('a single manual refresh targets only the selected kind and tries another UA in the same run', async (t) => {
  const wait = mockClock(t)
  const id = await saveFeed(db, { ...feed, ua: { clash: '', shadowrocket: '' } })
  const seen = []
  const request = async (_, opts) => {
    seen.push([opts.headers['User-Agent'], Date.now()])
    return seen.length === 1 ? new Response(list) : serve()
  }
  await enqueue(db, id, 'clash')
  assert.equal(await runBatch(db, { id, kind: 'clash', request, wait }), 2)
  assert.deepEqual(
    seen.map(([ua]) => ua),
    [agents.clash, 'clash-verge/v2.4.7'],
  )
  assert.equal(seen[1][1] - seen[0][1], 3500)
  assert.equal(raw.prepare("SELECT attempt FROM variants WHERE kind='shadowrocket'").get().attempt, null)
  assert.equal(row().body, yaml)
})
test('concurrent triggers cannot double-fetch, and a shared host is throttled across feeds', async (t) => {
  const wait = mockClock(t)
  const first = await saveFeed(db, feed)
  const second = await saveFeed(db, { ...feed, source: feed.source + '2' })
  const calls = []
  const request = async (url) => {
    calls.push([url, Date.now()])
    return serve()
  }
  await Promise.all([runBatch(db, { request, wait: null }), runBatch(db, { request, wait: null })])
  assert.equal(calls.length, 1)
  await runBatch(db, { wait, request })
  assert.equal(calls.length, 2)
  assert.equal(calls[1][1] - calls[0][1], 3500)
  await enqueue(db, first)
  await enqueue(db, second)
  const limited = async () => new Response('', { status: 429, headers: { 'Retry-After': '1800' } })
  assert.equal(await runBatch(db, { wait, request: limited }), 1)
  const items = (await state(db)).items
  assert.ok(items.every((f) => f.limitedUntil === Date.now() + 1800000))
  await enqueue(db, second)
  assert.equal(await runBatch(db, { id: second, wait, request }), 0)
  assert.equal(calls.length, 2)
  assert.equal(await (await sub(items[0].token)).text(), yaml)
})
test('old pending work, expired leases and previous cooldowns recover on cron without rotating links', async (t) => {
  const wait = mockClock(t)
  const id = await saveFeed(db, { ...feed, ua: { clash: '', v2rayn: '' } })
  const { token } = await getFeed(db, id)
  raw.prepare("UPDATE variants SET lease=?,ticket='old' WHERE kind='clash'").run(Date.now() + 60000)
  raw.prepare('INSERT INTO cooldowns VALUES(?,?)').run('feed.example.com', Date.now() + 45000)
  const request = async (_, opts) =>
    client(opts.headers['User-Agent']) === 'clash' ? serve() : new Response(list)
  assert.equal(await runBatch(db, { wait, request, scheduled: true }), 0)
  await wait(60001)
  assert.equal(await runBatch(db, { wait, request, scheduled: true }), 2)
  assert.equal(await (await sub(token)).text(), yaml)
  assert.equal(await (await sub(token + '/v2rayn')).text(), list)
})

async function dashboard() {
  const cookie = await login()
  return async (name, data = {}, status = 200) => {
    const response = await api(name, data, cookie)
    const result = await response.json()
    assert.equal(response.status, status, JSON.stringify(result.error))
    return result
  }
}
const link1 = 'anytls://first@node.example.org:443?sni=example.org#HK'
const link2 = 'vless://demo@jp.example.org:8443?security=reality&pbk=key&sid=cd#HK'
const localConfig = (content) => ({ name: 'Nodes', origin: 'paste', mode: 'raw', content, ua: { clash: '' } })
const importOne = (post) => post('catalog', { source: 'manual', op: 'import', content: link2 })
const keyOf = (book, i = 0) => book.source + '/' + book.items[i].id
const editRef = (book) => ({ source: book.source, id: book.items[0].id, rev: book.rev })
test('mixed sources, isolated edits, credential rotation, removal, reappearance and revocation', async () => {
  const post = await dashboard()
  const { id } = await post('save', localConfig(link1))
  const feed = await getFeed(db, id)
  const source = id + '.clash'
  const a = await post('catalog', { source })
  assert.equal(a.items.length, 1)
  assert.doesNotMatch(JSON.stringify(a), /first/)
  const b = await importOne(post)
  const members = [keyOf(a), keyOf(b)]
  await post('collection', { name: 'Combined', members })
  const [group] = await post('collections')
  const download = (kind = '') => sub(group.token + kind)
  assert.match(await (await download()).text(), /HK \(2\)/)
  assert.match(await (await download('/singbox')).text(), /public_key/)
  assert.match(atob(await (await download('/v2rayn')).text()), /security=reality/)
  assert.match(atob(await (await sub(group.token, 'Shadowrocket')).text()), /anytls:/)
  const { node } = await post('catalog', { ...editRef(a), op: 'detail' })
  await post('catalog', { ...editRef(a), op: 'edit', node: { ...node, name: 'custom', port: 8888 } })
  await post('catalog', { ...editRef(a), op: 'remove' }, 409)
  assert.equal(await (await sub(feed.token)).text(), link1)
  async function update(content) {
    await post('save', { ...localConfig(content), id, rev: (await getFeed(db, id)).rev })
  }
  await update(link1.replace('first', 'second'))
  const result = await (await download()).text()
  assert.match(result, /custom/)
  assert.match(result, /8888/)
  assert.match(result, /second/)
  const modified = await post('catalog', { source })
  const removed = await post('catalog', { ...editRef(modified), op: 'remove' })
  assert.doesNotMatch(await (await download()).text(), /custom/)
  await update(link2)
  assert.doesNotMatch(await (await download()).text(), /custom/)
  await update(link1)
  const back = await post('catalog', { source })
  assert.equal(keyOf(back), keyOf(removed))
  assert.equal(back.items[0].off, true)
  const enabled = await post('catalog', { ...editRef(back), op: 'enable' })
  await post('catalog', { ...editRef(enabled), op: 'reset' })
  assert.match(await (await download()).text(), /first/)
  await post('collection', { ...group, name: 'Changed', members: [keyOf(a)] })
  await post('collection', { ...group, op: 'delete' }, 409)
  assert.doesNotMatch(await (await download()).text(), /vless/)
  await post('delete', { id, rev: (await getFeed(db, id)).rev })
  assert.equal((await download()).status, 503)
  await post('collection', { ...(await post('collections'))[0], op: 'rotate' })
  assert.equal((await download()).status, 404)
  await post('collection', { ...(await post('collections'))[0], op: 'delete' })
  assert.equal((await post('collections')).length, 0)
})

test('catalog protects secrets, skips unsupported entries, validates edits, isolates client variants', async () => {
  const post = await dashboard()
  const { id } = await post('save', {
    ...localConfig(link1 + '\nunsupported://x'),
    ua: { clash: '', shadowrocket: '' },
    overrides: { shadowrocket: link2 },
  })
  const a = await post('catalog', { source: id + '.clash' })
  const b = await post('catalog', { source: id + '.shadowrocket' })
  assert.equal(a.items.length, 1)
  assert.equal(a.issues.length, 1)
  assert.equal(b.items[0].reality, true)
  assert.equal((await api('catalog', { source: a.source })).status, 401)
  await post('catalog', { ...editRef(a), op: 'edit', node: { name: 'bad', type: 'anytls' } }, 400)
  await post('collection', { name: 'bad', members: [] }, 400)
  await post('collection', { name: 'bad', members: [keyOf(a).replace('clash', 'xxx')] }, 400)
  await post('collection', { name: 'test', members: [keyOf(b)] })
  const [group] = await post('collections')
  await post('save', { ...localConfig(link1), id, rev: (await getFeed(db, id)).rev })
  assert.equal((await sub(group.token)).status, 503)
})

test('restoring the node library preserves custom fields, manual nodes and group tokens', async () => {
  const post = await dashboard()
  const { id } = await post('save', localConfig(link1))
  const a = await post('catalog', { source: id + '.clash' })
  const manual = await importOne(post)
  const { node } = await post('catalog', { ...editRef(a), op: 'detail' })
  await post('catalog', { ...editRef(a), op: 'edit', node: { ...node, name: 'restored' } })
  await post('collection', { name: 'saved', members: [keyOf(a), keyOf(manual)] })
  const data = await post('backup')
  const { books, groups } = await post('libraryBackup')
  const token = groups[0].token
  raw.exec('DELETE FROM feeds; DELETE FROM node_books; DELETE FROM collections')
  await post('restore', data)
  const mapping = {}
  for (const book of books) mapping[book.source] = (await post('restoreBook', book)).source
  const members = groups[0].members.map((key) => {
    const [source, id] = key.split('/')
    return mapping[source] + '/' + id
  })
  const group = { ...groups[0], members }
  assert.equal((await post('restoreGroup', group)).added, 1)
  assert.equal((await post('restoreGroup', group)).added, 0)
  const output = await (await sub(token)).text()
  assert.match(output, /restored/)
  assert.match(output, /reality-opts/)
  const again = await post('catalog', { source: 'manual' })
  await post('catalog', { ...editRef(again), op: 'remove' })
  assert.doesNotMatch(await (await sub(token)).text(), /reality-opts/)
  assert.equal((await post('catalog', { source: 'manual' })).items.length, 0)
})

test('a remote refresh updates a group without opening the UI and failed updates preserve it', async () => {
  const post = await dashboard()
  const id = await saveFeed(db, { ...feed, mode: 'convert' })
  const refresh = async (body) => {
    raw.exec('DELETE FROM cooldowns')
    await enqueue(db, id)
    await runOne(db, async () => new Response(body))
  }
  await refresh(link1)
  const book = await post('catalog', { source: id + '.clash' })
  await post('collection', { name: 'daily', members: [keyOf(book)] })
  const [group] = await post('collections')
  await refresh(link1.replace('first', 'latest'))
  await refresh('not valid')
  assert.match(await (await sub(group.token)).text(), /latest/)
  const saved = await getFeed(db, id)
  await saveFeed(db, { ...saved.config, id, rev: saved.rev, enabled: false })
  assert.equal((await sub(group.token)).status, 503)
})

test('old subscription caches are indexed on demand, partial parsing preserves the exact original', async () => {
  const post = await dashboard()
  const original =
    'proxies:\n - {name: imported, type: trojan, server: example.org, port: 443, password: abc}\n' +
    ' - {name: ignored, type: unknown, server: example.org, port: 1}\n' +
    'proxy-providers:\n  outside: {type: http, url: "https://feed.example.org"}\n'
  const id = await saveFeed(db, localConfig(original))
  const token = (await getFeed(db, id)).token
  assert.equal(raw.prepare('SELECT count(*) AS n FROM node_books').get().n, 0)
  const a = await post('catalog', { source: id + '.clash' })
  assert.equal(a.issues.length, 2)
  assert.equal(a.items.length, 1)
  await post('catalog', { ...editRef(a), op: 'remove' })
  assert.equal(await (await sub(token + '/clash')).text(), original)
  assert.equal(await (await sub(token)).text(), original)
  await post('collection', { name: 'unavailable', members: [keyOf(a)] }, 400)
})

test('ambiguous replacement does not inherit a picked node, invalid edits never change a valid link', async () => {
  const post = await dashboard()
  const { id } = await post('save', localConfig(link1))
  const a = await post('catalog', { source: id + '.clash' })
  const { node } = await post('catalog', { ...editRef(a), op: 'detail' })
  await post('collection', { name: 'unique', members: [keyOf(a)] })
  const [group] = await post('collections')
  for (const bad of [
    { port: 99999 },
    { name: 'x\nb' },
    { network: 'xhttp' },
    { password: '' },
    { plugin: 'no' },
  ])
    await post('catalog', { ...editRef(a), op: 'edit', node: { ...node, ...bad } }, 400)
  assert.match(await (await sub(group.token)).text(), /first/)
  const replacement = ['other', 'third'].map((x) => link1.replace('#HK', '#' + x)).join('\n')
  await post('save', { id, rev: (await getFeed(db, id)).rev, ...localConfig(replacement) })
  assert.equal((await sub(group.token)).status, 503)
  const next = await post('catalog', { source: a.source })
  assert.equal(next.items.find((n) => n.id === a.items[0].id).missing, true)
})
