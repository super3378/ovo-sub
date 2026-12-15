import { test } from 'node:test'
import assert from 'node:assert/strict'
import { convert } from '../src/convert.js'
import { load } from 'js-yaml'
const id = '12345678-1234-4234-8234-123456789012'
const nodes = [
  'anytls://pw@192.0.2.1:443?sni=example.org#示例',
  'hy2://pw@192.0.2.1:443?sni=example.org#两个',
  'tuic://' + id + ':pw@192.0.2.1:443?sni=example.org&alpn=h3#3',
  'vless://' + id + '@192.0.2.1:443?security=tls&type=ws&host=example.org&path=%2Fweb#4',
  'vmess://' +
    btoa(
      JSON.stringify({
        v: 2,
        ps: '5',
        add: '192.0.2.1',
        port: 443,
        id,
        net: 'grpc',
        path: 'test',
        tls: 'tls',
        sni: 'example.org',
      }),
    ),
  'trojan://pw@192.0.2.1:443?sni=example.org#6',
  'ss://' + btoa('aes-256-gcm:pw') + '@192.0.2.1:443#7',
]

test('seven protocols round trip through Clash, sing-box and URI outputs', () => {
  const kinds = ['clash', 'singbox', 'v2rayn', 'shadowrocket']
  const output = convert(nodes.join('\r\n'), kinds)
  for (const k of kinds) {
    assert.equal(output[k].count, 7)
    const back = convert(output[k].body, ['clash'])
    const doc = load(back.clash.body)
    assert.deepEqual(
      doc.proxies.map((p) => p.type),
      ['anytls', 'hysteria2', 'tuic', 'vless', 'vmess', 'trojan', 'ss'],
    )
    assert.equal(doc.proxies[0].name, '示例')
    assert.equal(doc.proxies[3]['ws-opts'].path, '/web')
    assert.equal(doc.proxies[4]['grpc-opts']['grpc-service-name'], 'test')
    assert.equal(doc.proxies[6].password, 'pw')
    assert.deepEqual(
      doc['proxy-groups'].map((g) => g.type),
      ['select', 'url-test', 'fallback'],
    )
  }
})
test('reject unsupported nodes, providers, invalid data and oversize lists without exposing credentials', () => {
  for (const text of [
    '<html>',
    'proxies: []',
    'proxy-providers:\n  example: {type: http}',
    [nodes[0], 'unknown://secret@host'].join('\n'),
    nodes[0].replace('sni', 'plugin'),
    Array(501).fill(nodes[0]).join('\n'),
  ]) {
    assert.throws(
      () => convert(text, ['clash']),
      (e) => !e.message.includes('secret'),
    )
  }
})
test('duplicate names, escaped passwords and IPv6 survive serialization', () => {
  const uri = 'trojan://a%2Fb%40%3D@[2001:db8::1]:8443?sni=example.org#demo'
  const doc = load(convert(uri + '\n' + uri, ['clash']).clash.body)
  assert.equal(doc.proxies[0].password, 'a/b@=')
  assert.deepEqual(
    doc.proxies.map((n) => n.name),
    ['demo', 'demo (2)'],
  )
  assert.equal(doc.proxies[1].server, '2001:db8::1')
})
