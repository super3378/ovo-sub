import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions, Response } from 'miniflare'

test('Worker and D1: login, refresh over a mocked network, scheduled run and 429', async (t) => {
  const { outputFiles } = await build({
    entryPoints: ['src/worker.js'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
  })
  const origin = 'https://dashboard.example.org'
  const password = crypto.randomUUID()
  const yaml = 'proxies:\n  - {name: fixture, type: ss, server: example.org, port: 443}'
  const calls = []
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      workers: [
        {
          name: 'main',
          modules: true,
          script: outputFiles[0].text,
          compatibilityDate: '2026-09-01',
          bindings: { ADMIN_PASSWORD: password },
          d1Databases: ['DB'],
          outboundService(request) {
            calls.push([request.url, request.headers.get('user-agent'), Date.now()])
            const htmlLabel = { headers: { 'Content-Type': 'text/html; charset=UTF-8' } }
            if (calls.length === 1) return new Response(yaml, htmlLabel)
            if (calls.length === 2) return new Response(btoa('ss://sample'), htmlLabel)
            return new Response('', { status: 429 })
          },
        },
      ],
    }),
  )
  t.after(() => mf.dispose())
  let cookie = ''
  async function post(action, value = {}) {
    const response = await mf.dispatchFetch(origin + '/api/' + action, {
      method: 'POST',
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    })
    if (action === 'login') cookie = response.headers.get('Set-Cookie')?.split(';')[0]
    const result = await response.json()
    assert.equal(response.status, 200, result.error)
    return result
  }
  await post('login', { password })
  await post('save', {
    name: 'Test',
    enabled: true,
    source: 'https://feed.example.org/public#label',
    ua: { clash: '', shadowrocket: '' },
    interval: 360,
  })
  async function waitForLog(n) {
    for (let i = 0; i < 160; i++) {
      const logs = await post('logs')
      if (logs.length >= n) return logs[0]
      await new Promise((r) => setTimeout(r, 50))
    }
    assert.fail('Timed out waiting for a refresh')
  }
  assert.equal((await waitForLog(1)).error, null)
  const [feed] = (await post('state')).items
  const url = origin + '/sub/' + feed.token
  assert.equal(await (await mf.dispatchFetch(url)).text(), yaml)
  const db = await mf.getD1Database('DB')
  // The same background task drains the second version without another cron tick.
  assert.equal((await waitForLog(2)).error, null)
  assert.ok(calls[1][2] - calls[0][2] >= 3000)
  assert.equal(
    await (await mf.dispatchFetch(url, { headers: { 'User-Agent': 'Shadowrocket' } })).text(),
    btoa('ss://sample'),
  )
  assert.equal(calls[0][0], 'https://feed.example.org/public')
  assert.match(calls[0][1], /mihomo/)
  assert.match(calls[1][1], /Shadowrocket/)
  const fixed = await mf.dispatchFetch(url + '/shadowrocket', { headers: { 'User-Agent': 'mihomo' } })
  assert.equal(await fixed.text(), btoa('ss://sample'))
  const head = await mf.dispatchFetch(url + '/clash', { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.match(head.headers.get('Content-Disposition'), /yaml/)
  assert.equal(await head.text(), '')
  assert.equal((await mf.dispatchFetch(url + '/v2rayn')).status, 404)
  assert.equal(calls.length, 2)
  await db.prepare('DELETE FROM cooldowns').run()
  await post('refresh', { id: feed.id, kind: 'clash' })
  assert.match((await waitForLog(3)).error, /429/)
  assert.equal(await (await mf.dispatchFetch(url)).text(), yaml)

  const local = {
    origin: 'paste',
    mode: 'convert',
    name: 'local',
    content: 'trojan://example@192.0.2.1:443?sni=example.org#demo',
    ua: { clash: '', shadowrocket: '', v2rayn: '', singbox: '' },
  }
  const report = await post('test', { ...local, kind: 'clash' })
  assert.equal(report.count, 1)
  assert.equal(report.body, undefined)
  const saved = await post('save', local)
  const item = (await post('state')).items.find((f) => f.id === saved.id)
  assert.equal(item.versions.length, 4)
  const base = origin + '/sub/' + item.token
  assert.match(await (await mf.dispatchFetch(base)).text(), /手动选择/)
  const json = await (await mf.dispatchFetch(base + '/singbox')).json()
  assert.equal(json.outbounds[1].tls.server_name, 'example.org')
  assert.match(atob(await (await mf.dispatchFetch(base + '/v2rayn')).text()), /sni=example.org/)
  const nodes = await post('catalog', { source: item.id + '.clash' })
  const manual = await post('catalog', {
    source: 'manual',
    op: 'import',
    content: 'anytls://different@node.example.org:443#demo',
  })
  const refs = [nodes, manual].map((book) => book.source + '/' + book.items[0].id)
  await post('collection', { name: 'mixed', members: refs })
  const [group] = await post('collections')
  const combined = origin + '/sub/' + group.token
  const combinedProfile = await (await mf.dispatchFetch(combined + '/singbox')).json()
  assert.deepEqual(combinedProfile.outbounds[0].outbounds, ['demo', 'demo (2)'])
  assert.match((await post('qr', { id: group.id, collection: true })).svg, /<svg/)
  assert.equal((await mf.dispatchFetch(combined, { method: 'HEAD' })).status, 200)
  assert.equal(
    await (await mf.dispatchFetch(base)).text(),
    (await post('preview', { id: item.id, kind: 'clash' })).body,
  )
  await post('save', { ...local, mode: 'raw', id: item.id, rev: item.rev, content: 'new content' })
  assert.equal(await (await mf.dispatchFetch(base)).text(), 'new content')
  const remaining = await (await mf.dispatchFetch(combined)).text()
  assert.match(remaining, /anytls/)
  assert.doesNotMatch(remaining, /trojan/)
  assert.equal(calls.length, 3)
  // Pending jobs from an earlier deployment remain valid. A rate-limited domain stays paused.
  const worker = await mf.getWorker('main')
  await db.prepare('UPDATE variants SET due=0 WHERE feed=?').bind(feed.id).run()
  await worker.scheduled({ cron: '* * * * *' })
  assert.equal(calls.length, 3)
  await db.prepare('DELETE FROM cooldowns').run()
  await worker.scheduled({ cron: '* * * * *' })
  assert.equal(calls.length, 4)
  assert.equal(await (await mf.dispatchFetch(url)).text(), yaml)
})
