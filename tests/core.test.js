import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import worker from '../src/worker.js'
import { pull, inspect, client, normalize, target, agents } from '../src/feed.js'
import { init, sql, state, getFeed, saveFeed, enqueue, runOne, restore, backup } from '../src/store.js'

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
    'DELETE FROM feeds;DELETE FROM cooldowns;DELETE FROM limits;DELETE FROM sessions;DELETE FROM settings',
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
