// A book holds one client's snapshot. Never merge UA-specific credentials by name.
// A collection holds references only, so disabling a source takes effect immediately.
import { asUri, cleanNode, encodeNodes, parseInput } from './convert.js'
import { check, Problem, profiles } from './feed.js'
import { random, sql } from './store.js'

const uid = /^[0-9a-f]{32}$/
const manual = 'manual'
const changed = '节点已更新，请重新加载后再试'
const bytes = (s) => new TextEncoder().encode(s).length
const sourceOf = (key) => key.split('/')[0]
function parts(source) {
  if (source === manual) return [null, null]
  check(typeof source === 'string' && /^[a-f0-9]{32}\.[a-z0-9]+$/.test(source), '来源无效')
  const [feed, kind] = source.split('.')
  check(profiles.includes(kind), '版本无效')
  return [feed, kind]
}
function current(row) {
  return cleanNode({ ...row.base, ...row.patch })
}
function custom(base, node) {
  check(base.type === node.type, '更换协议请重新导入节点')
  const patch = {}
  for (const k of new Set([...Object.keys(base), ...Object.keys(node)]))
    if (JSON.stringify(base[k]) !== JSON.stringify(node[k])) patch[k] = node[k] ?? null
  return patch
}

// Match one-to-one only. A changed endpoint AND a changed label cannot safely
// inherit an override. Keep unmatched records as unavailable, never reassign by order.
export function reconcile(previous, nodes, pinned) {
  const remaining = new Set(previous)
  const pending = new Set(nodes)
  const matches = new Map()
  const endpoint = (n) => [n.type, n.server.toLowerCase(), n.port, n.network]
  const group = (items, key) => {
    const map = new Map()
    for (const item of items) {
      const k = JSON.stringify(key(item))
      map.set(k, map.has(k) ? null : item)
    }
    return map
  }
  for (const signature of [
    (n) => [...endpoint(n), n.name, n.uuid, n.password, n.sni, n.path, n.service],
    (n) => [...endpoint(n), n.name],
    (n) => [...endpoint(n), n.uuid, n.password, n.sni, n.path, n.service],
    (n) => [n.type, n.name, n.uuid, n.password, n.network],
  ]) {
    const before = group(remaining, (r) => signature(r.base))
    for (const [key, node] of group(pending, signature)) {
      const row = before.get(key)
      if (!row || !node) continue
      matches.set(node, row)
      remaining.delete(row)
      pending.delete(node)
    }
  }
  const rows = nodes.map((base) => {
    const old = matches.get(base)
    return { id: old?.id || random(), base, patch: old?.patch || {}, off: !!old?.off }
  })
  for (const row of remaining) {
    if (row.off || Object.keys(row.patch).length || pinned.has(row.id)) rows.push({ ...row, missing: true })
  }
  return rows
}
function serialized(rows) {
  const json = JSON.stringify(rows)
  check(bytes(json) < 1800000, '此来源节点数据过大，请拆分后导入')
  return json
}
function unpack(book) {
  return { ...book, items: JSON.parse(book.items), issues: JSON.parse(book.issues) }
}
function write(db, book, prev) {
  const [feed, kind] = parts(book.source)
  return sql(
    db,
    `INSERT INTO node_books(source,feed,kind,stamp,rev,items,issues)
    SELECT ?,?,?,?,?,?,? WHERE (? IS NULL OR EXISTS(
      SELECT 1 FROM variants WHERE feed=? AND kind=? AND ok=?))
    AND (? IS NULL OR EXISTS(SELECT 1 FROM node_books WHERE source=? AND rev=?))
    ON CONFLICT(source) DO UPDATE SET stamp=excluded.stamp,rev=excluded.rev,
      items=excluded.items,issues=excluded.issues WHERE node_books.rev=?`,
    book.source,
    feed,
    kind,
    book.stamp,
    book.rev,
    serialized(book.items),
    JSON.stringify(book.issues),
    book.stamp,
    feed,
    kind,
    book.stamp,
    prev,
    book.source,
    prev,
    prev,
  )
}
async function saveBook(db, book) {
  const prev = book.rev
  book.rev = random()
  check((await write(db, book, prev).run()).meta.changes, changed, 409)
}
async function readBooks(db, sources, retry = true) {
  const request = [...new Set(sources)].map((s) => [s, ...parts(s)])
  const { results } = await sql(
    db,
    `WITH wanted AS (
    SELECT json_extract(value,'$[0]') source,json_extract(value,'$[1]') feed,
           json_extract(value,'$[2]') kind FROM json_each(?))
    SELECT w.source,w.feed,w.kind,b.items,b.rev,b.issues,b.stamp,v.ok,f.enabled,
      CASE WHEN v.ok IS NOT b.stamp THEN v.body END body
    FROM wanted w LEFT JOIN node_books b ON b.source=w.source
    LEFT JOIN feeds f ON f.id=w.feed
    LEFT JOIN variants v ON v.feed=w.feed AND v.kind=w.kind`,
    JSON.stringify(request),
  ).all()
  const books = [],
    writes = []
  let pins
  for (const row of results) {
    const book = row.rev ? unpack(row) : { ...row, items: [], issues: [] }
    books.push(book)
    if (!row.feed) {
      book.enabled = 1
      continue
    }
    if (!row.ok) {
      book.enabled = 0
      book.issues = ['暂无可用缓存，或此版本已移除']
      continue
    }
    if (row.stamp === row.ok) continue
    const warnings = []
    let nodes = []
    try {
      nodes = parseInput(row.body, warnings)
    } catch (e) {
      warnings.push(e instanceof Problem ? e.message : '无法解析当前版本')
    }
    if (book.items.length && !pins)
      pins = (await sql(db, 'SELECT members FROM collections').all()).results.flatMap((r) =>
        JSON.parse(r.members),
      )
    const pinned = new Set((pins || []).filter((k) => sourceOf(k) === row.source).map((k) => k.split('/')[1]))
    book.items = reconcile(book.items, nodes, pinned)
    book.issues = warnings.slice(0, 4)
    if (warnings.length > 4) book.issues.push('另有 ' + (warnings.length - 4) + ' 项未解析')
    book.rev = random()
    book.stamp = row.ok
    writes.push(write(db, book, row.rev))
  }
  if (writes.length) {
    const saved = await db.batch(writes)
    if (saved.some((v) => !v.meta.changes)) {
      if (retry) return readBooks(db, sources, false)
      throw new Problem(changed, 409)
    }
  }
  return books
}
function effective(row) {
  try {
    return current(row)
  } catch {
    return null
  }
}
function summary(book) {
  const items = book.items.map((row) => {
    const n = effective(row)
    const { name, server, port, type, network, publicKey } = n || row.base
    return {
      id: row.id,
      name,
      server,
      port,
      type,
      network,
      reality: !!publicKey,
      modified: !!Object.keys(row.patch).length,
      off: row.off,
      missing: !!row.missing,
      invalid: !n,
      active: !!(n && book.enabled && !row.off && !row.missing),
    }
  })
  return { source: book.source, rev: book.rev, issues: book.issues, items }
}
export async function catalog(db, data) {
  const [book] = await readBooks(db, [data.source])
  if (data.op === 'import') {
    check(data.source === manual && typeof data.content === 'string', '请粘贴节点链接')
    const added = parseInput(data.content).map((base) => ({
      id: random(),
      base: cleanNode(base),
      patch: {},
      off: false,
    }))
    check(book.items.length + added.length <= 500, '手动节点最多 500 个')
    book.items.push(...added)
    await saveBook(db, book)
  } else if (data.op) {
    check(book.rev && data.rev === book.rev, changed, 409)
    const row = book.items.find((x) => x.id === data.id)
    check(row, '节点不存在', 404)
    if (data.op === 'detail') {
      const n = effective(row)
      return { node: n || { ...row.base, ...row.patch }, uri: n ? asUri(n) : '' }
    }
    if (data.op === 'edit') row.patch = custom(row.base, cleanNode(data.node))
    else if (data.op === 'reset') row.patch = {}
    else if (data.op === 'remove' && data.source === manual) book.items = book.items.filter((r) => r !== row)
    else if (['remove', 'enable'].includes(data.op)) row.off = data.op === 'remove'
    else throw new Problem('无效的节点操作')
    await saveBook(db, book)
  }
  return summary(book)
}

function collectionName(name) {
  check(
    typeof name === 'string' && name.trim() && name.length <= 50 && !/[\x00-\x1f]/.test(name),
    '请输入 1–50 个字符的组合名称',
  )
  return name.trim()
}
function membersOf(keys) {
  check(Array.isArray(keys) && keys.length > 0 && keys.length <= 500, '请选择 1–500 个节点')
  for (const k of keys) {
    check(typeof k === 'string' && k.split('/').length === 2 && uid.test(k.split('/')[1]), '节点引用无效')
    parts(sourceOf(k))
  }
  return [...new Set(keys)]
}
async function resolve(db, members) {
  const found = new Map()
  for (const book of await readBooks(db, members.map(sourceOf))) {
    if (!book.enabled) continue
    for (const row of book.items) if (!row.missing && !row.off) found.set(book.source + '/' + row.id, row)
  }
  return members
    .map((key) => found.get(key))
    .filter(Boolean)
    .map(effective)
    .filter(Boolean)
}
export async function collections(db) {
  return (await sql(db, 'SELECT * FROM collections ORDER BY created DESC').all()).results.map((r) => ({
    ...r,
    members: JSON.parse(r.members),
  }))
}
export async function changeCollection(db, data) {
  const { id, rev, op } = data
  check(op == null || (id && ['delete', 'rotate'].includes(op)), '无效的组合操作')
  if (id) check(typeof rev === 'string', '需要版本号')
  if (op === 'delete' || op === 'rotate') {
    const stmt =
      op === 'delete'
        ? sql(db, 'DELETE FROM collections WHERE id=? AND rev=?', id, rev)
        : sql(db, 'UPDATE collections SET token=?,rev=? WHERE id=? AND rev=?', random(), random(), id, rev)
    check((await stmt.run()).meta.changes, changed, 409)
    return { ok: true }
  }
  const name = collectionName(data.name),
    members = membersOf(data.members)
  const nodes = await resolve(db, members)
  check(nodes.length === members.length, '所选节点包含失效、已移除或停用的节点，请重新选择')
  encodeNodes(nodes, profiles)
  const next = id || random()
  const result = id
    ? await sql(
        db,
        'UPDATE collections SET name=?,members=?,rev=? WHERE id=? AND rev=?',
        name,
        JSON.stringify(members),
        random(),
        id,
        rev,
      ).run()
    : await sql(
        db,
        'INSERT INTO collections VALUES(?,?,?,?,?,?)',
        next,
        name,
        random(),
        random(),
        JSON.stringify(members),
        Date.now(),
      ).run()
  check(result.meta.changes, changed, 409)
  return { id: next }
}
export async function collectionOutput(db, token, kind) {
  const item = await sql(db, 'SELECT members FROM collections WHERE token=?', token).first()
  if (!item) return null
  const nodes = await resolve(db, JSON.parse(item.members))
  if (!nodes.length) return { kind }
  return { kind, ...encodeNodes(nodes, [kind])[kind] }
}

// Backups use the feed token to remap identities after restoring into a new DB.
// A remote snapshot is never served until the corresponding version refreshes.
export async function libraryBackup(db) {
  const rows = (
    await sql(
      db,
      `SELECT b.source,b.items,f.token FROM node_books b
    LEFT JOIN feeds f ON f.id=b.feed`,
    ).all()
  ).results
  return { books: rows.map((r) => ({ ...r, items: JSON.parse(r.items) })), groups: await collections(db) }
}
export async function restoreBook(db, data) {
  const [feed, kind] = parts(data.source)
  if (feed) check(typeof data.token === 'string' && uid.test(data.token), '来源令牌无效')
  const owner = feed && (await sql(db, 'SELECT id FROM feeds WHERE token=?', data.token).first())
  if (feed && !owner) return { skipped: true }
  const source = feed ? owner.id + '.' + kind : manual
  const old = await sql(db, 'SELECT rev,items FROM node_books WHERE source=?', source).first()
  if (old && feed) return { source, skipped: true }
  check(Array.isArray(data.items), '节点备份无效')
  const items = old ? JSON.parse(old.items) : []
  const initialCount = items.length
  const ids = new Set(items.map((r) => r.id))
  for (const row of data.items) {
    check(typeof row?.id === 'string' && uid.test(row.id), '节点编号无效')
    if (ids.has(row.id)) continue
    ids.add(row.id)
    const base = cleanNode(row.base)
    items.push({
      id: row.id,
      base,
      patch: custom(base, current(row)),
      off: !!row.off,
      missing: !!row.missing,
    })
  }
  check(feed || items.length <= 500, '手动节点超过 500 个')
  if (old && items.length === initialCount) return { source, skipped: true }
  await saveBook(db, { source, items, issues: [], stamp: null, rev: old?.rev ?? null })
  return { source }
}
export async function restoreGroup(db, data) {
  const { token, id } = data
  check(typeof token === 'string' && uid.test(token) && id, '组合备份无效')
  const result = await sql(
    db,
    `INSERT OR IGNORE INTO collections
    SELECT ?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM feeds WHERE token=?)`,
    id,
    collectionName(data.name),
    token,
    random(),
    JSON.stringify(membersOf(data.members)),
    Date.now(),
    token,
  ).run()
  return { added: Number(!!result.meta.changes) }
}
