import { load, FAILSAFE_SCHEMA } from 'js-yaml'

import { Problem, check } from './problem.js'
import { convert } from './convert.js'
export { Problem, check }
export const agents = {
  clash: 'mihomo/1.19.31',
  shadowrocket: 'Shadowrocket/3131 CFNetwork/3860.500.112 Darwin/25.4.0',
  v2rayn: 'v2rayN/7.12.0',
  singbox: 'sing-box/1.14.9',
}
export const profiles = Object.keys(agents)
export const defaults = { interval: 360, retries: 2, hours: 168, agents }
export const client = (ua) =>
  /sing[- ]?box/i.test(ua)
    ? 'singbox'
    : /shadowrocket/i.test(ua)
      ? 'shadowrocket'
      : /v2rayn|v2rayng/i.test(ua)
        ? 'v2rayn'
        : 'clash'
export function interval(n) {
  check(
    Number.isInteger(n) && (n === 0 || (n >= 15 && n <= 43200)),
    '刷新间隔应为 15 分钟到 30 天，或设为 0 关闭自动刷新',
  )
  return n
}
export function userAgent(s) {
  check(
    typeof s === 'string' && /^[\x20-\x7e]{1,240}$/.test(s) && s.trim(),
    'UA 需要 1–240 个可打印英文字符',
  )
  return s.trim()
}
function parseURL(s) {
  check(typeof s === 'string' && s.length <= 4096, '链接过长')
  try {
    return new URL(s)
  } catch {
    throw new Problem('请填写完整的 HTTPS 订阅地址')
  }
}
export function target(s, own) {
  const url = parseURL(s),
    host = url.hostname
  check(url.protocol === 'https:' && !url.password && !url.username, '仅支持不含用户名和密码的 HTTPS 链接')
  check(
    !host.startsWith('[') && !/^(\d+\.){3}\d+$/.test(host),
    '无法直接拉取 IP 地址，请填写可用的域名地址',
  )
  check(
    host.includes('.') &&
      host !== own &&
      !/(?:^|\.)(?:localhost|local|internal|lan|home|arpa|invalid|test|onion)\.?$/.test(host) &&
      !host.endsWith('.'),
    '请使用外部公共域名',
  )
  url.hash = ''
  return url.href
}
export function normalize(raw, own) {
  check(
    raw &&
      typeof raw.name === 'string' &&
      raw.name.trim().length >= 1 &&
      raw.name.trim().length <= 50 &&
      !/[\x00-\x1f]/.test(raw.name),
    '名称应为 1–50 个字符',
  )
  const origin = raw.origin ?? 'remote',
    mode = raw.mode ?? 'raw'
  check(['remote', 'file', 'paste'].includes(origin) && ['raw', 'convert'].includes(mode), '无效的订阅类型')
  const ua = {}
  for (const k of profiles)
    if (raw.ua && Object.hasOwn(raw.ua, k)) {
      ua[k] = origin !== 'remote' || raw.ua[k] === '' ? '' : userAgent(raw.ua[k])
    }
  check(Object.keys(ua).length, '至少启用一个客户端版本')
  const common = { name: raw.name.trim(), origin, mode, ua, enabled: raw.enabled !== false }
  if (origin !== 'remote') {
    const content = raw.content
    check(
      typeof content === 'string' && content.trim() && !content.includes('\0'),
      '请上传或粘贴非空 UTF-8 文本',
    )
    const overrides = {}
    if (mode === 'raw')
      for (const k of Object.keys(ua)) {
        const t = raw.overrides?.[k]
        if (t) {
          check(typeof t === 'string' && t.trim() && !t.includes('\0'), '专用内容无效')
          overrides[k] = t
        }
      }
    const fileName = typeof raw.fileName === 'string' ? raw.fileName.slice(0, 180) : ''
    check(
      new TextEncoder().encode(JSON.stringify({ content, overrides })).length <= 1500000,
      '原始内容及各版本文件合计过大',
    )
    check(new TextEncoder().encode(content).length <= 1048576, '单个文件最多 1 MiB')
    return { ...common, content, overrides, fileName, interval: 0 }
  }
  const source = parseURL(raw.source)
  check(source.protocol === 'https:' && !source.username && !source.password, '请使用 HTTPS 订阅链接')
  const override = raw.override || ''
  target(override || raw.source, own)
  return { ...common, source: raw.source, override, interval: interval(raw.interval) }
}

export function isLocal(c) {
  return c.origin === 'file' || c.origin === 'paste'
}
export function localOutputs(c) {
  const targets = Object.keys(c.ua)
  if (c.mode === 'convert') return convert(c.content, targets)
  const output = {}
  for (const k of targets) {
    const body = c.overrides[k] || c.content
    const size = new TextEncoder().encode(body).length
    check(size <= 1048576, '单个文件最多 1 MiB')
    let format = 'TXT',
      count = null
    try {
      const meta = inspect(body, k)
      format = meta.format
      count = meta.count
    } catch {
      if (/^\s*[[{]/.test(body)) {
        try {
          JSON.parse(body)
          format = 'JSON'
        } catch {}
      } else if (/^proxies\s*:/m.test(body)) format = 'YAML'
      else if (/\.conf$/i.test(c.fileName)) format = 'CONF'
    }
    output[k] = { body, size, format, count }
  }
  return output
}

// Persist only a winning UA and a bounded cursor, never the subscription URL.
const fallback = {
  clash: ['clash-verge/v2.4.7', 'Clash.Meta/1.19.0'],
  shadowrocket: ['Shadowrocket'],
  v2rayn: ['v2rayN'],
  singbox: ['sing-box', 'singbox'],
}
export function agentPlan(c, k, cfg, match = {}) {
  const base = cfg.agents[k] || agents[k]
  if (c.ua[k]) return { base, ua: c.ua[k], manual: true }
  const pool = [...new Set([base, agents[k], ...fallback[k]])]
  const winner = match.base === base && pool.includes(match.winner) ? match.winner : null
  const order = winner ? [winner, ...pool.filter((x) => x !== winner)] : pool
  const index = match.base === base && order[match.cursor] ? match.cursor : 0
  return { base, ua: order[index], winner, index, next: order[index + 1] }
}

const uri =
  /^(ss|ssr|trojan|vmess|vless|tuic|hy2|hysteria2?|anytls|socks5?|wireguard|snell|naive\+https):\/\/[^\s]+/i
function links(s) {
  return s.split(/\r?\n/).filter((line) => uri.test(line.trim())).length
}
export function inspect(body, key) {
  const s = body.trim()
  check(s, '上游返回了空内容')
  check(
    !s.startsWith('<') && !/<(?:!doctype\s+html|html|head|body|script)\b/i.test(s.slice(0, 2048)),
    '上游返回了网页，未更新缓存',
  )
  if (key === 'singbox') {
    let doc
    try {
      doc = JSON.parse(s)
    } catch {
      throw new Problem('需要 sing-box JSON')
    }
    const count = Array.isArray(doc?.outbounds)
      ? doc.outbounds.filter((o) => o?.type && o.server && o.server_port).length
      : 0
    check(count, '没有识别到 sing-box 出站节点')
    return { format: 'JSON', count }
  }
  if (key === 'clash') {
    let doc
    try {
      doc = load(s, { schema: FAILSAFE_SCHEMA, maxDepth: 80 })
    } catch {
      throw new Problem('YAML 格式错误')
    }
    const count = Array.isArray(doc?.proxies)
      ? doc.proxies.filter((p) => p?.name && p?.type && p?.server).length
      : 0
    const providers = Object.values(doc?.['proxy-providers'] || {}).some(
      (p) =>
        p &&
        ((p.type === 'http' && p.url) ||
          (p.type === 'file' && p.path) ||
          (p.type === 'inline' && p.payload?.length)),
    )
    check(count || providers, '没有可用节点或有效的节点提供器')
    return { format: 'YAML', count }
  }
  let count = links(s),
    format = 'URI'
  if (!count) {
    try {
      count = links(atob(s.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '')))
    } catch {}
    format = 'Base64'
  }
  check(count, '未找到支持的节点链接，请检查 UA 和格式')
  return { format, count }
}
const limit = 1024 * 1024
export async function readText(req, cap = limit) {
  check(Number(req.headers.get('Content-Length') || 0) <= cap, '内容超过大小限制', 413)
  const reader = req.body?.getReader(),
    decoder = new TextDecoder('utf-8', { ignoreBOM: true })
  let body = '',
    size = 0
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > cap) {
      await reader.cancel()
      throw new Problem('内容超过大小限制', 413)
    }
    body += decoder.decode(value, { stream: true })
  }
  return { body: body + decoder.decode(), size }
}
function traffic(s) {
  const fields = {}
  for (const i of (s || '').split(';')) {
    const m = i.trim().match(/^(upload|download|total|expire)\s*=\s*(\d{1,18})$/i)
    if (m) fields[m[1].toLowerCase()] = m[2]
  }
  return Object.entries(fields)
    .map(([k, v]) => k + '=' + v)
    .join('; ')
}
export async function pull(address, key, ua, request = fetch, mode = 'raw') {
  const signal = AbortSignal.timeout(12000)
  try {
    let url = target(address)
    for (let n = 0; n < 3; n++) {
      const r = await request(url, {
        headers: { 'User-Agent': ua, Accept: '*/*', 'Cache-Control': 'no-cache' },
        redirect: 'manual',
        signal,
        cache: 'no-store',
      })
      if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.has('Location')) {
        const next = new URL(r.headers.get('Location'), url)
        check(next.origin === new URL(url).origin, '跨域重定向，请核对并单独指定获取地址')
        url = target(next.href)
        continue
      }
      if (r.status === 429) {
        const hint = r.headers.get('Retry-After')
        const ms = Number(hint) * 1000 || Date.parse(hint) - Date.now() || 0
        return { error: 'HTTP 429 · 请求过于频繁', cooldown: Math.max(900000, Math.min(ms, 86400000)) }
      }
      check(
        r.status === 200,
        'HTTP ' +
          r.status +
          ({ 403: ' · 上游拒绝访问', 401: ' · 认证失败', 404: ' · 地址不存在' }[r.status] || ''),
      )
      // Some providers label valid YAML and Base64 subscriptions as text/html.
      // Inspect the bounded body and only accept the requested client's format.
      const { body, size } = await readText(r)
      const info = traffic(r.headers.get('Subscription-Userinfo'))
      if (
        !body.trim() ||
        body.trimStart().startsWith('<') ||
        /<(?:!doctype\s+html|html|head|body|script)\b/i.test(body.slice(0, 2048))
      )
        return { error: body.trim() ? '上游返回了网页，未更新缓存' : '上游返回了空内容' }
      try {
        if (mode === 'convert') return { ...convert(body, [key])[key], traffic: info }
        return { body, size, ...inspect(body, key), traffic: info }
      } catch (e) {
        // Only change UA for format problems. An empty list, HTTP error or rate limit is not a match signal.
        let mismatch = false
        try {
          if (key === 'clash' || key === 'singbox') inspect(body, 'v2rayn')
          else inspect(body, 'clash')
          mismatch = true
        } catch {
          try {
            inspect(body, key === 'singbox' ? 'clash' : 'singbox')
            mismatch = true
          } catch {}
        }
        return { error: e instanceof Problem ? e.message : '无法解析订阅', mismatch }
      }
    }
    return { error: '重定向次数过多' }
  } catch (e) {
    return { error: e instanceof Problem ? e.message : signal.aborted ? '请求超时' : '网络或证书错误' }
  }
}
