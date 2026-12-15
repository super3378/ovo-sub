import { load, FAILSAFE_SCHEMA } from 'js-yaml'

export class Problem extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}
export function check(condition, message, status) {
  if (!condition) throw new Problem(message, status)
}
export const agents = {
  clash: 'mihomo/1.19.31',
  shadowrocket: 'Shadowrocket/3131 CFNetwork/3860.500.112 Darwin/25.4.0',
  v2rayn: 'v2rayN/7.12.0',
}
export const profiles = Object.keys(agents)
export const defaults = { interval: 360, retries: 2, hours: 168, agents }
export const client = (ua) =>
  /shadowrocket/i.test(ua) ? 'shadowrocket' : /v2rayn|v2rayng/i.test(ua) ? 'v2rayn' : 'clash'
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
  const source = parseURL(raw.source)
  check(source.protocol === 'https:' && !source.username && !source.password, '请使用 HTTPS 订阅链接')
  const override = raw.override || ''
  target(override || raw.source, own)
  const ua = {}
  for (const k of profiles)
    if (raw.ua && Object.hasOwn(raw.ua, k)) {
      ua[k] = raw.ua[k] === '' ? '' : userAgent(raw.ua[k])
    }
  check(Object.keys(ua).length, '至少启用一个客户端版本')
  return {
    name: raw.name.trim(),
    source: raw.source,
    override,
    ua,
    interval: interval(raw.interval),
    enabled: raw.enabled !== false,
  }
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
    decoder = new TextDecoder()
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
export async function pull(address, key, ua, request = fetch) {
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
      return { body, size, ...inspect(body, key), traffic: traffic(r.headers.get('Subscription-Userinfo')) }
    }
    return { error: '重定向次数过多' }
  } catch (e) {
    return { error: e instanceof Problem ? e.message : signal.aborted ? '请求超时' : '网络或证书错误' }
  }
}
