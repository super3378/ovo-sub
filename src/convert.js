import { load, JSON_SCHEMA } from 'js-yaml'
import { Problem, check } from './problem.js'

// All conversion runs in this Worker. Never dereference URLs embedded in a configuration.
const enc = new TextEncoder()
const dec = new TextDecoder('utf-8', { fatal: true })
const aliases = new Map([
  ['hy2', 'hysteria2'],
  ['shadowsocks', 'ss'],
])
const protocols = ['ss', 'vmess', 'vless', 'trojan', 'anytls', 'hysteria2', 'tuic']
const builtin = [
  'direct',
  'block',
  'dns',
  'selector',
  'urltest',
  'url-test',
  'fallback',
  'load-balance',
  'reject',
]
const secure = ['trojan', 'anytls', 'hysteria2', 'tuic']
const safe = (s) => typeof s === 'string' && s.length > 0 && !/[\x00-\x1f\x7f]/.test(s)
const truth = (v) => v === true || v === 1 || /^(1|true|yes)$/i.test(String(v))
function alpn(v) {
  if (!v) return
  const values = Array.isArray(v) ? v : String(v).split(',').filter(Boolean)
  check(values.length <= 32 && values.every((s) => safe(s) && s.length <= 255), 'ALPN 参数无效')
  return values
}
const typeOf = (v) => aliases.get(v) || v
const q = encodeURIComponent
const un = decodeURIComponent
function base64(s) {
  const b = enc.encode(s)
  let bin = ''
  for (let i = 0; i < b.length; i += 8192) bin += String.fromCharCode(...b.subarray(i, i + 8192))
  return btoa(bin)
}
function decode(s) {
  const bin = atob(s.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'))
  const a = new Uint8Array(bin.length)
  for (let i = 0; i < a.length; i++) a[i] = bin.charCodeAt(i)
  return dec.decode(a)
}
function parseUri(line) {
  const scheme = line.slice(0, line.indexOf(':')).toLowerCase()
  const type = typeOf(scheme)
  check(protocols.includes(type), '不支持此协议')
  if (type === 'vmess') {
    const v = JSON.parse(decode(line.slice(8).split('#')[0]))
    check(!v.type || v.type === 'none', '不支持该 VMess 伪装')
    return {
      type,
      name: v.ps,
      server: v.add,
      port: v.port,
      uuid: v.id,
      alterId: v.aid || 0,
      cipher: v.scy || 'auto',
      network: v.net || 'tcp',
      insecure: truth(v.allowInsecure),
      tls: v.tls === 'tls',
      sni: v.sni,
      alpn: v.alpn,
      fp: v.fp,
      host: v.host,
      path: v.path,
      service: v.path,
    }
  }
  let input = line
  if (type === 'ss' && !line.split(/[?#]/)[0].includes('@')) {
    const m = line.match(/^ss:\/\/([^?#]+)(.*)$/i)
    const full = decode(m[1])
    const pos = full.lastIndexOf('@')
    check(pos > 0, 'SS 链接无效')
    input =
      'ss://' +
      base64(full.slice(0, pos)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') +
      full.slice(pos) +
      m[2]
  }
  const u = new URL(input)
  const p = Object.fromEntries(u.searchParams)
  check(
    !p.plugin &&
      !p.mport &&
      !p['pinSHA256'] &&
      !p.pcs &&
      !p.ech &&
      !p['public-key'] &&
      !p['allowInsecureCert'] &&
      !p['packet-up'] &&
      !p['extra'],
    '包含暂不支持的扩展参数',
  )
  check(!p.security || ['none', 'tls', 'reality'].includes(p.security), '安全协议不支持')
  check(!p.encryption || p.encryption === 'none', '暂不支持额外加密参数')
  const user = un(u.username)
  const n = {
    type,
    name: un(u.hash.slice(1)),
    server: u.hostname,
    port: u.port,
    network: p.type || 'tcp',
    tls: p.security === 'tls' || p.security === 'reality' || truth(p.tls),
    sni: p.sni || p.peer,
    fp: p.fp,
    alpn: p.alpn,
    insecure: truth(p.insecure) || truth(p.allowInsecure) || truth(p['skip-cert-verify']),
    flow: p.flow,
    publicKey: p.pbk,
    shortId: p.sid,
    host: p.host,
    path: p.path,
    service: p.serviceName,
    obfs: p.obfs,
    obfsPassword: p['obfs-password'],
    congestion: p.congestion_control || p.congestion,
    relay: p.udp_relay_mode,
  }
  if (p.security === 'reality') check(p.pbk, 'Reality 缺少公钥')
  if (type === 'ss') {
    const auth = u.password ? user + ':' + un(u.password) : decode(user)
    const pos = auth.indexOf(':')
    check(pos > 0, 'SS 凭据无效')
    n.cipher = auth.slice(0, pos)
    n.password = auth.slice(pos + 1)
  } else if (type === 'tuic') {
    n.uuid = user
    n.password = un(u.password)
  } else if (type === 'vless') n.uuid = user
  else n.password = user + (u.password ? ':' + un(u.password) : '')
  return n
}
function fromConfig(v, sing) {
  const t = sing ? v.tls : null,
    tr = sing ? v.transport : null
  const r = sing ? t?.reality : v['reality-opts']
  const type = typeOf(v.type)
  check(!r || r.enabled === false || r.public_key || r['public-key'], 'Reality 缺少公钥')
  check(
    !v['disable-sni'] &&
      !t?.disable_sni &&
      !v['ca-str'] &&
      !v['ca'] &&
      !v['client-cert'] &&
      !v['client-key'] &&
      !v['xhttp-opts'] &&
      !v['packet-addr'] &&
      !v['udp-over-tcp'] &&
      !v.udp_over_tcp?.enabled,
    '包含不支持的高级连接选项',
  )
  check(
    !v.plugin &&
      !v['dialer-proxy'] &&
      !v.detour &&
      !v.ports &&
      !v.server_ports &&
      !v['http-opts'] &&
      !v['ws-opts']?.['early-data-header-name'] &&
      !v['ws-opts']?.['max-early-data'] &&
      !tr?.max_early_data &&
      !v.smux?.enabled &&
      !v.multiplex?.enabled &&
      !v['ech-opts']?.enable &&
      !t?.ech?.enabled &&
      !t?.certificate &&
      !t?.certificate_public_key_sha256 &&
      !v.fingerprint,
    '包含不支持的高级连接选项',
  )
  check(!sing || !secure.includes(type) || t?.enabled !== false, '此节点未开启 TLS')
  const headers = sing ? tr?.headers : v['ws-opts']?.headers
  check(
    !headers || Object.keys(headers).every((k) => k.toLowerCase() === 'host'),
    '仅支持 WebSocket Host 请求头',
  )
  return {
    type,
    name: sing ? v.tag : v.name,
    server: v.server,
    port: sing ? v.server_port : v.port,
    password: v.password,
    uuid: v.uuid,
    cipher: sing ? v.method || v.security : v.cipher,
    alterId: sing ? v.alter_id : v.alterId,
    network: (sing ? tr?.type : v.network) || 'tcp',
    tls: sing ? t?.enabled : v.tls,
    sni: sing ? t?.server_name : v.servername || v.sni,
    insecure: sing ? t?.insecure : v['skip-cert-verify'],
    fp: sing ? t?.utls?.fingerprint : v['client-fingerprint'],
    alpn: sing ? t?.alpn : v.alpn,
    publicKey: r?.enabled === false ? undefined : r?.public_key || r?.['public-key'],
    shortId: r?.enabled === false ? undefined : r?.short_id || r?.['short-id'],
    flow: v.flow,
    path: sing ? tr?.path : v['ws-opts']?.path,
    host: headers?.Host || headers?.host,
    service: sing ? tr?.service_name : v['grpc-opts']?.['grpc-service-name'],
    obfs: sing ? v.obfs?.type : v.obfs,
    obfsPassword: sing ? v.obfs?.password : v['obfs-password'],
    congestion: sing ? v.congestion_control : v['congestion-controller'],
    relay: sing ? v.udp_relay_mode : v['udp-relay-mode'],
  }
}
function validate(n) {
  check(protocols.includes(n.type), '协议暂不支持')
  check(safe(n.server) && !/[\\/@?#\s]/.test(n.server), '服务器地址无效')
  n.server = n.server.replace(/^\[|\]$/g, '')
  n.port = Number(n.port)
  check(Number.isInteger(n.port) && n.port >= 1 && n.port <= 65535, '端口无效')
  if (['tuic', 'vmess', 'vless'].includes(n.type)) check(safe(n.uuid), '缺少用户 ID')
  if (Number.isSafeInteger(n.password)) n.password = String(n.password)
  if (!['vmess', 'vless'].includes(n.type)) check(safe(n.password), '缺少密码')
  if (n.type === 'ss') check(!truth(n.tls), '不支持此 SS TLS 配置')
  if (n.type === 'ss') check(safe(n.cipher), 'SS 缺少加密方式')
  if (!['vmess', 'vless', 'tuic'].includes(n.type)) delete n.uuid
  if (['vmess', 'vless'].includes(n.type)) delete n.password
  if (n.type === 'vmess') {
    n.cipher = n.cipher || 'auto'
    n.alterId = Number(n.alterId || 0)
    check(Number.isInteger(n.alterId) && n.alterId >= 0, 'VMess alterId 无效')
  }
  check(['tcp', 'ws', 'grpc'].includes(n.network), '仅支持 TCP、WebSocket 和 gRPC')
  check(n.network === 'tcp' || ['vless', 'vmess', 'trojan'].includes(n.type), '此协议不支持所选传输')
  check(
    !n.obfs || (n.type === 'hysteria2' && n.obfs === 'salamander' && safe(n.obfsPassword)),
    '不支持该混淆参数',
  )
  check(!n.publicKey || n.type === 'vless', '仅支持 VLESS Reality')
  n.tls = secure.includes(n.type) || truth(n.tls) || !!n.publicKey
  n.alpn = alpn(n.alpn)
  n.insecure = truth(n.insecure)
  for (const [k, v] of Object.entries(n)) {
    if (v == null || v === '') delete n[k]
    else if (typeof v === 'string') check(safe(v), '参数含控制字符')
    else check(['number', 'boolean'].includes(typeof v) || k === 'alpn', '节点参数格式错误')
  }
  return n
}
export function parseInput(raw, warnings) {
  let s = raw.trim()
  if (!s || s.startsWith('<')) throw new Problem('内容为空或为网页')
  if (!s.includes('://') && /^[A-Za-z0-9+/_=\s-]+$/.test(s)) {
    try {
      s = decode(s).trim()
    } catch {}
  }
  let entries,
    sing = false
  const lines = s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
  if (lines.some((l) => /^[\w+-]+:\/\//.test(l))) entries = lines
  else {
    let doc
    try {
      doc = load(s, { schema: JSON_SCHEMA, maxDepth: 60 })
    } catch {
      throw new Problem('无法解析 YAML 或 JSON，请检查文件内容')
    }
    if (Object.keys(doc?.['proxy-providers'] || {}).length) {
      check(warnings, '包含外部节点提供器，请选择原样托管或提供内嵌节点')
      warnings.push('未读取外部节点提供器')
    }
    sing = Array.isArray(doc?.outbounds)
    entries = sing ? doc.outbounds : doc?.proxies || doc
    if (entries?.server && entries?.type) entries = [entries]
    if (Array.isArray(entries)) entries = entries.filter((v) => !builtin.includes(v?.type))
  }
  check(
    Array.isArray(entries) && entries.length,
    '没有识别到节点，请使用节点链接、Base64、Clash YAML 或 sing-box JSON',
  )
  check(entries.length <= 500, '基础转换单次最多 500 个节点')
  let expanded = 0
  return entries
    .map((v, i) => {
      try {
        const n = validate(
          typeof v === 'string' ? parseUri(v) : fromConfig(v, sing || v?.server_port != null),
        )
        expanded += JSON.stringify(n).length
        check(expanded <= 2097152, '展开后内容过大')
        n.name = n.name || n.type + ' ' + (i + 1)
        return warnings ? cleanNode(n) : n
      } catch (e) {
        if (warnings) {
          warnings.push('第 ' + (i + 1) + ' 项' + (e instanceof Problem ? '，' + e.message : '格式错误'))
          return null
        }
        throw new Problem(
          '第 ' +
            (i + 1) +
            ' 个节点' +
            (e instanceof Problem ? '：' + e.message : '格式错误') +
            '，可改用原样托管',
        )
      }
    })
    .filter(Boolean)
}
export function asUri(n) {
  const label = '#' + q(n.name)
  const host = (n.server.includes(':') ? '[' + n.server + ']' : n.server) + ':' + n.port
  if (n.type === 'ss')
    return (
      'ss://' +
      base64(n.cipher + ':' + n.password)
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '') +
      '@' +
      host +
      label
    )
  if (n.type === 'vmess')
    return (
      'vmess://' +
      base64(
        JSON.stringify({
          v: '2',
          ps: n.name,
          add: n.server,
          port: String(n.port),
          id: n.uuid,
          aid: String(n.alterId),
          scy: n.cipher,
          net: n.network,
          type: 'none',
          host: n.host || '',
          path: n.service || n.path || '',
          tls: n.tls ? 'tls' : '',
          sni: n.sni,
          alpn: n.alpn?.join(','),
          fp: n.fp,
          allowInsecure: n.insecure ? '1' : '0',
        }),
      )
    )
  const user =
    n.type === 'tuic' ? q(n.uuid) + ':' + q(n.password) : q(n.type === 'vless' ? n.uuid : n.password)
  const params = new URLSearchParams()
  const fields = {
    sni: n.sni,
    alpn: n.alpn?.join(','),
    fp: n.fp,
    flow: n.flow,
    pbk: n.publicKey,
    sid: n.shortId,
    obfs: n.obfs,
    'obfs-password': n.obfsPassword,
    congestion_control: n.congestion,
    udp_relay_mode: n.relay,
  }
  if (n.type === 'vless') {
    fields.encryption = 'none'
    fields.security = n.publicKey ? 'reality' : n.tls ? 'tls' : 'none'
  }
  if (n.network !== 'tcp') fields.type = n.network
  if (n.network === 'ws') {
    fields.path = n.path || '/'
    fields.host = n.host
  }
  if (n.network === 'grpc') fields.serviceName = n.service
  if (n.insecure) fields[['vless', 'trojan'].includes(n.type) ? 'allowInsecure' : 'insecure'] = '1'
  for (const [k, v] of Object.entries(fields)) if (v) params.set(k, v)
  return n.type + '://' + user + '@' + host + (params.size ? '?' + params.toString() : '') + label
}
function clash(n) {
  const a = {
    name: n.name,
    type: n.type,
    server: n.server,
    port: n.port,
    uuid: n.uuid,
    password: n.password,
    cipher: n.cipher,
    alterId: n.alterId,
    udp: true,
    flow: n.flow,
    obfs: n.obfs,
    'obfs-password': n.obfsPassword,
    'congestion-controller': n.congestion,
    'udp-relay-mode': n.relay,
  }
  if (['vmess', 'vless'].includes(n.type)) a.tls = n.tls
  if (n.tls) {
    a[['vmess', 'vless'].includes(n.type) ? 'servername' : 'sni'] = n.sni
    a['skip-cert-verify'] = n.insecure
    a.alpn = n.alpn
    a['client-fingerprint'] = n.fp || (n.publicKey ? 'chrome' : undefined)
    if (n.publicKey) a['reality-opts'] = { 'public-key': n.publicKey, 'short-id': n.shortId || '' }
  }
  if (n.network !== 'tcp') a.network = n.network
  if (n.network === 'ws')
    a['ws-opts'] = { path: n.path || '/', headers: n.host ? { Host: n.host } : undefined }
  if (n.network === 'grpc') a['grpc-opts'] = { 'grpc-service-name': n.service || '' }
  return a
}
function outbound(n) {
  const o = {
    tag: n.name,
    type: n.type === 'ss' ? 'shadowsocks' : n.type,
    server: n.server,
    server_port: n.port,
    uuid: n.uuid,
    password: n.password,
    flow: n.flow,
    congestion_control: n.congestion,
    udp_relay_mode: n.relay,
  }
  if (n.type === 'ss') o.method = n.cipher
  if (n.type === 'vmess') {
    o.security = n.cipher
    o.alter_id = n.alterId
  }
  if (n.tls) {
    o.tls = { enabled: true, server_name: n.sni, insecure: n.insecure, alpn: n.alpn }
    if (n.publicKey || n.fp) o.tls.utls = { enabled: true, fingerprint: n.fp || 'chrome' }
    if (n.publicKey) o.tls.reality = { enabled: true, public_key: n.publicKey, short_id: n.shortId || '' }
  }
  if (n.obfs) o.obfs = { type: n.obfs, password: n.obfsPassword }
  if (n.network === 'ws')
    o.transport = { type: 'ws', path: n.path || '/', headers: n.host ? { Host: n.host } : undefined }
  if (n.network === 'grpc') o.transport = { type: 'grpc', service_name: n.service || '' }
  return o
}
function render(nodes, kind) {
  const names = nodes.map((n) => n.name)
  if (kind === 'singbox')
    return JSON.stringify(
      {
        outbounds: [{ type: 'selector', tag: '手动选择', outbounds: names }, ...nodes.map(outbound)],
        route: { final: '手动选择' },
      },
      null,
      2,
    )
  if (kind === 'clash') {
    const test = { url: 'https://www.gstatic.com/generate_204', interval: 300, proxies: names }
    const groups = [
      { name: '手动选择', type: 'select', proxies: ['自动测速', '故障转移', ...names] },
      { name: '自动测速', type: 'url-test', ...test },
      { name: '故障转移', type: 'fallback', ...test },
    ]
    // One flow mapping per line keeps names and credentials quoted in YAML.
    const section = (key, items) =>
      key + ':\n' + items.map((x) => '  - ' + JSON.stringify(x)).join('\n') + '\n'
    return (
      'mode: rule\n' +
      section('proxies', nodes.map(clash)) +
      section('proxy-groups', groups) +
      'rules:\n  - MATCH,手动选择\n'
    )
  }
  return base64(nodes.map(asUri).join('\n'))
}
export function convert(source, targets) {
  return encodeNodes(parseInput(source), targets)
}

// Never trust edited or restored values as already-normalized protocol fields.
const nodeKeys = new Set(
  (
    'name type server port network password uuid cipher alterId tls sni fp alpn insecure flow ' +
    'publicKey shortId host path service obfs obfsPassword congestion relay'
  ).split(' '),
)
export function cleanNode(value) {
  check(value && safe(value.name) && safe(value.type), '请填写节点名称和协议')
  for (const [key, v] of Object.entries(value)) {
    check(nodeKeys.has(key), '包含未知节点参数')
    check(
      v == null ||
        typeof v === 'string' ||
        (['port', 'alterId'].includes(key) && typeof v === 'number') ||
        (['tls', 'insecure'].includes(key) && typeof v === 'boolean') ||
        (key === 'alpn' && Array.isArray(v)),
      '节点参数类型错误',
    )
  }
  const n = validate({ ...value })
  check(n.name.trim() && n.server && !/[\[\]]/.test(n.server), '名称或服务器地址无效')
  check(!n.shortId || n.publicKey, 'Short ID 需要 REALITY 公钥')
  return n
}
export function encodeNodes(input, targets) {
  check(input.length && input.length <= 500, '请选择 1–500 个节点')
  const names = new Set(['手动选择', '自动测速', '故障转移', 'DIRECT', 'REJECT', 'GLOBAL'])
  const nodes = input.map((node) => {
    let name = node.name,
      i = 2
    while (names.has(name)) name = node.name + ' (' + i++ + ')'
    names.add(name)
    return { ...node, name }
  })
  const output = {}
  for (const kind of targets) {
    const body = render(nodes, kind),
      size = enc.encode(body).length
    check(size <= 1048576, '转换后的单个版本超过 1 MiB')
    output[kind] = {
      body,
      size,
      format: kind === 'clash' ? 'YAML' : kind === 'singbox' ? 'JSON' : 'Base64',
      count: nodes.length,
    }
  }
  return output
}
