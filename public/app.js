import { createLibrary } from './library.js'
const $ = (s) => document.querySelector(s)
const root = $('#root'),
  modal = $('#modal')
const paths = {
  home: 'M5 3h14a2 2 0 0 1 2 2v4H3V5a2 2 0 0 1 2-2ZM3 13h18v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM7 6h.2M7 17h.2',
  clock: 'M3 12a9 9 0 1 0 9-9c-3.5 0-6 1.5-8 4M3 3v5h5m4 0v5l3 1.5',
  settings:
    'M10 2h4l.7 2.5L17 6l2.6-.5 2 3.5-1.7 2v2l1.7 2-2 3.5L17 18l-2.3 1.5L14 22h-4l-.7-2.5L7 18l-2.6.5-2-3.5 1.7-2v-2L2.4 9l2-3.5L7 6l2.3-1.5ZM15.5 12a3.5 3.5 0 1 0-7 0 3.5 3.5 0 1 0 7 0',
  moon: 'M20.5 14.5A9 9 0 0 1 9.5 3.4a9 9 0 1 0 11 11.1Z',
  sun: 'M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  logout: 'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m-1-8h12m-5-5 5 5-5 5',
  add: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6 6 18',
  refresh: 'M20 10A8.2 8.2 0 0 0 6 6L3 9m0-5v5h5M4 14a8.2 8.2 0 0 0 14 4l3-3m0 5v-5h-5',
  copy: 'M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM15 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1',
  edit: 'M14 5l5 5M4 16 17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1ZM13 21h8',
  more: 'M4 12h.2M12 12h.2M20 12h.2',
  layers: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  check: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
  warn: 'M10.5 4a1.75 1.75 0 0 1 3 0l8 14a1.75 1.75 0 0 1-1.5 2.5H4A1.75 1.75 0 0 1 2.5 18ZM12 9v4m0 3v.3',
  pause: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M10 9v6m4-6v6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0zm-2 5 6 6',
  link: 'M9 15l6-6M8 8l3-3a5.65 5.65 0 0 1 8 8l-3 3M16 16l-3 3a5.65 5.65 0 0 1-8-8l3-3',
  eye: 'M2 12q10-16 20 0-10 16-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  lock: 'M5 10h14v11H5zm3 0V7a4 4 0 1 1 8 0v3m-4 4v3',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  qr: 'M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM14 14h3v3h4m-7 0v4h3m4-7v-1m0 8v-1',
  trash: 'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7',
  cloud: 'M7 18H6a4.5 4.5 0 0 1-1-9A7 7 0 0 1 18 8a5 5 0 1 1 0 10h-1m-9-3 3 3 5-6',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
  panel: 'M3 4h18v16H3zm6 0v16',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  upload: 'M12 15V3m-5 5 5-5 5 5M4 16v5h16v-5',
}
const icon = (key, size = 18) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${key === 'more' ? 3.8 : 1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`
const esc = (v) =>
  String(v ?? '').replace(
    /[&"'<>]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const button = (act, label, ico = '', cls = '', extra = '') =>
  `<button type="button" data-act="${act}" class="${cls}" ${extra}>${ico ? icon(ico) : ''}${label}</button>`
const tool = (act, label, ico = act, extra = '') =>
  button(act, '', ico, 'tool', `title="${label}" aria-label="${label}" ${extra}`)
const logo = `<div class="logo"><img width="37" height="37" src="/icon.svg" alt="">OvO <span>Sub</span></div>`
const kinds = { clash: 'Clash', shadowrocket: 'Shadowrocket', v2rayn: 'v2rayN', singbox: 'sing-box' }
const localFeed = (f) => ['file', 'paste'].includes(f.origin)
const pages = {
  home: '订阅管理',
  layers: '节点管理',
  link: '组合订阅',
  clock: '更新日志',
  settings: '系统设置',
}
const mode = () => document.documentElement.dataset.theme
const themeButton = () => tool('theme', '切换明暗模式', mode() === 'dark' ? 'sun' : 'moon')
document.documentElement.dataset.theme =
  localStorage.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
let data,
  page = 'home',
  logs = null,
  logsFailed = false,
  filter = 'all',
  query = '',
  timer,
  editing,
  version = 0,
  toastTimer,
  logPage = 0
const date = (t) => {
  if (!t) return '—'
  const d = new Date(t),
    pad = (n) => String(n).padStart(2, '0')
  return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}
const freq = (m) =>
  !m ? '仅手动' : m % 1440 === 0 ? m / 1440 + ' 天' : m % 60 === 0 ? m / 60 + ' 小时' : m + ' 分钟'
const size = (b) => {
  if (!+b) return '0 B'
  const u = Math.min(4, Math.max(0, Math.floor(Math.log2(b) / 10)))
  return +(+b / 1024 ** u).toFixed(2) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][u]
}
const link = (f, kind) => location.origin + '/sub/' + f.token + (kind ? '/' + kind : '')
const get = (id) => data.items.find((f) => f.id === id)
const host = (f) => esc(f.host)
function toast(msg) {
  const el = $('#toast')
  if (el.parentNode !== (modal.open ? modal : document.body)) (modal.open ? modal : document.body).append(el)
  el.textContent = msg
  el.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (el.hidden = true), 3400)
}
function releaseToast() {
  const el = $('#toast')
  if (el && modal.contains(el)) {
    document.body.append(el)
    el.hidden = true
  }
}
modal.addEventListener('close', () => {
  if (!modal.open) {
    releaseToast()
    modal.innerHTML = ''
    modal.backup = null
  }
})
function dialog(title, content, foot = '') {
  releaseToast()
  modal.innerHTML = `<header><h2 id="modal-title">${esc(title)}</h2>${tool('close', '关闭', 'x')}</header><div class="inside">${content}</div>${foot ? '<footer>' + foot + '</footer>' : ''}`
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
}
async function api(path, payload = {}, requestVersion) {
  const res = await fetch('/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  let value
  try {
    value = await res.json()
  } catch {
    throw Error('服务连接失败，请稍后再试')
  }
  if (!res.ok) {
    if (res.status === 401 && path !== 'login' && (requestVersion == null || requestVersion === version))
      login()
    throw Error(value.error || '请求失败')
  }
  return value
}
function waves() {
  return `<svg class="wave" viewBox="0 0 520 540" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${Array.from({ length: 50 }, (_, i) => `<path d="M -45 ${326 + i * 5} C 148 ${120 + i * 10}, 296 ${665 - i * 8}, 564 ${136 + i * 7}" stroke="#94ffcf" fill="none" stroke-width="1.1" opacity="${0.25 + i * 0.009}"/>`).join('')}</svg>`
}
const isLibrary = () => page === 'layers' || page === 'link'
const library = createLibrary({
  $,
  modal,
  api,
  dialog,
  confirmAction,
  icon,
  esc,
  button,
  tool,
  link,
  kinds,
  toast,
  date,
  go(target) {
    modal.close()
    page = target
    version++
    layout()
    window.scrollTo(0, 0)
    schedule()
  },
})
function login(error = '') {
  library.clear()
  version++
  data = null
  clearTimeout(timer)
  modal.close()
  releaseToast()
  modal.innerHTML = ''
  modal.backup = null
  editing = null
  logs = null
  logsFailed = false
  query = ''
  filter = 'all'
  page = 'home'
  root.innerHTML = `<section class="login"><div class="login-theme">${themeButton()}</div>
 <div class="login-box"><aside>${logo}<h1>一处管理，<br>随处订阅。</h1>${waves()}<span class="caption">OVO &nbsp; / &nbsp; SUBSCRIPTION MANAGER</span></aside>
 <form id="login"> <div class="mobile-logo">${logo}</div><h1>登录控制台</h1><p>输入管理密码，查看和管理你的订阅。</p>
 <label for="password">管理密码</label><div class="input-icon">${icon('lock')}<input id="password" type="password" required autocomplete="current-password" placeholder="请输入管理密码">${tool('eye', '显示或隐藏密码')}</div>
 <div id="error" role="alert">${esc(error)}</div><button class="primary wide">登录 ${icon('arrow')}</button>
 </form></div></section>`
  $('#login').onsubmit = async (e) => {
    e.preventDefault()
    const btn = e.currentTarget.querySelector('.primary')
    btn.disabled = true
    try {
      await api('login', { password: $('#password').value })
      await sync(true)
    } catch (e) {
      if ($('#error')) $('#error').textContent = e.message
    } finally {
      btn.disabled = false
    }
  }
}
function layout() {
  root.innerHTML = `<div class="shell"><aside class="rail">${logo}
 <nav>${Object.entries(pages)
   .map(([k, v]) => button('nav', v, k, page === k ? 'active' : '', `data-page="${k}"`))
   .join('')}</nav>
 <div class="profile"><i>${icon('user')}</i><div><b>管理员</b><small>个人空间</small></div>${tool('logout', '退出登录')}</div></aside>
 <div class="work"><header class="top"><div class="crumb">${icon('panel')}<span>控制台</span> / <b>${pages[page]}</b></div><div class="mobile-logo">${logo}</div>
 <div class="actions"><small id="sync">${icon('cloud')} 已同步</small>${themeButton()}<span class="compact">${tool('logout', '退出登录')}</span></div></header><main></main></div></div>`
  render()
}
const detailId = () => modal.open && modal.querySelector('[data-detail]')?.dataset.id
const canPoll = () => !isLibrary() && !document.hidden && page !== 'settings' && (!modal.open || detailId())
function schedule() {
  clearTimeout(timer)
  if (data)
    timer = setTimeout(
      () => {
        if (!canPoll()) schedule()
        else sync().catch(() => {}) // sync shows the failure and schedules the retry.
      },
      // Only the home page refreshes the job state used for fast polling.
      page === 'home' &&
        data.items.some(
          (f) =>
            f.enabled &&
            !(f.limitedUntil > Date.now() + 45000) &&
            f.versions.some((v) => v.lease > Date.now() || (v.due != null && v.due <= Date.now() + 45000)),
        )
        ? 2000
        : 45000,
    )
}
async function sync(full = false) {
  clearTimeout(timer)
  const v = ++version
  const isLog = page === 'clock'
  if ($('#sync')) $('#sync').textContent = '同步中…'
  if (isLog && logsFailed) {
    logsFailed = false
    updateList()
  }
  let next
  try {
    next = await api(isLog ? 'logs' : 'state', {}, v)
  } catch (error) {
    if (v !== version) return
    if ($('#sync')) $('#sync').textContent = '同步失败'
    if (isLog && logs === null) {
      logsFailed = true
      updateList()
    }
    schedule()
    throw error
  }
  if (v !== version) return
  // Don't replace a draft or advance its revision while the user is editing.
  if (!full && ((modal.open && !detailId()) || $('.settings[data-dirty]'))) {
    $('#sync').textContent = '已暂停同步'
    return schedule()
  }
  if (isLog) logs = next
  else data = next
  if (full || !$('main')) layout()
  else {
    if (page === 'settings') settingsPage()
    else updateList()
    $('#sync').innerHTML = icon('cloud') + ' 已同步'
    const id = detailId()
    if (id) {
      const feed = get(id)
      if (feed) updateDetail(feed)
      else modal.close()
    }
  }
  schedule()
  return true
}
function traffic(f) {
  const field = f.versions.find((v) => v.traffic)?.traffic
  if (!field) return '<span class="dim">—</span>'
  const t = Object.fromEntries(field.split('; ').map((x) => x.split('=')))
  const used = Number(t.upload || 0) + Number(t.download || 0),
    total = +t.total
  const percent = total ? Math.max(0, Math.round((100 * (total - used)) / total)) : 0
  return `<div class="traffic">${total ? `<span title="已用 ${size(used)} / ${size(total)}">剩余 ${size(Math.max(0, total - used))}</span><progress max="100" value="${percent}"></progress>` : t.download || t.upload ? '已用 ' + size(used) : ''}${+t.expire ? '<small>' + new Date(+t.expire * 1000).toLocaleDateString('sv-SE') + ' 到期</small>' : ''}</div>`
}
function status(f) {
  const a = f.versions
  if (!f.enabled) return ['off', '已停用']
  if (a.some((v) => v.lease > Date.now())) return ['wait', '刷新中']
  if (f.limitedUntil > Date.now() && a.some((v) => v.due != null && v.due <= f.limitedUntil + 1000))
    return ['wait', '上游限流']
  if (a.some((v) => v.pendingUa)) return ['wait', '匹配 UA 中']
  if (a.some((v) => v.error && v.failures))
    return ['bad', a.every((v) => v.error && v.failures) ? '刷新失败' : '部分失败']
  if (a.some((v) => v.due && v.due <= Date.now())) return ['wait', '排队中']
  if (a.every((v) => v.ok)) return ['good', '正常']
  return ['wait', '待刷新']
}
const badge = ([k, s]) => `<span class="badge ${k}">${s}</span>`
const maxTime = (f, k) => Math.max(...f.versions.map((v) => v[k] || 0))
function cards() {
  const all = data.items
  return [
    ['all', '全部订阅', 'layers'],
    ['good', '运行正常', 'check'],
    ['bad', '刷新异常', 'warn'],
    ['off', '已停用', 'pause'],
  ]
    .map(
      ([k, l, i]) =>
        `<button class="stat ${k}" data-act="stat" data-key="${k}" aria-pressed="${filter === k}"><i>${icon(i, 21)}</i><span>${l}<strong>${all.filter((f) => k === 'all' || status(f)[0] === k).length}</strong></span></button>`,
    )
    .join('')
}
function row(f) {
  const info = status(f),
    ok = maxTime(f, 'ok')
  return `<article class="record" data-id="${f.id}"><button class="identity" data-act="detail"><i class="c${parseInt(f.id[0], 16) % 4}">${icon(localFeed(f) ? 'upload' : 'link', 20)}</i><span><b>${esc(f.name)}</b><small>${host(f)}</small></span></button>
 <div class="status">${badge(info)}</div>
 <div class="cell"><span class="hint">流量与到期</span>${traffic(f)}</div>
 <div class="cell"><span class="hint">上次成功</span><span>${date(ok)}<small>${localFeed(f) ? '手动替换' : f.interval ? '每 ' + freq(f.interval) : '仅手动'}</small></span></div>
 <div class="ops">${button('copy', '复制链接', 'copy', 'copybtn')}${localFeed(f) ? '' : tool('refresh', '刷新订阅', 'refresh', f.enabled ? '' : 'disabled')}${tool('edit', '编辑订阅')}${tool('detail', '详情与更多', 'more')}</div></article>`
}
function render() {
  if (isLibrary()) return library.render(page)
  if (page === 'settings') return settingsPage()
  const home = page === 'home'
  $('main').innerHTML =
    `<div class="heading"><h1>${pages[page]}</h1><div class="actions">${home ? button('refreshAll', '全部刷新', 'refresh') + button('add', '添加订阅', 'add', 'primary') : button('reload', '刷新日志', 'refresh')}</div></div>
 ${home ? '<div class="stats"></div>' : ''}
 <section class="list"><div class="bar"><h2>${home ? '订阅列表' : '刷新记录'}</h2>
 <div class="actions"><div class="input-icon">${icon('search', 16)}<input type="search" id="query" aria-label="搜索订阅" placeholder="搜索订阅名称${home ? '或域名' : ''}" value="${esc(query)}"></div>
 <select id="filter" aria-label="筛选状态">${Object.entries(
   home
     ? { all: '全部状态', good: '正常', wait: '等待刷新', bad: '异常', off: '停用' }
     : { all: '全部状态', good: '成功', bad: '失败' },
 )
   .map(([k, v]) => `<option value="${k}" ${filter === k ? 'selected' : ''}>${v}</option>`)
   .join('')}</select></div></div>
 <div id="rows"></div></section>`
  $('#query').oninput = (e) => {
    query = e.target.value
    logPage = 0
    updateList()
  }
  $('#filter').onchange = (e) => {
    filter = e.target.value
    logPage = 0
    updateList()
  }
  updateList()
}
function updateList() {
  const q = query.trim().toLowerCase()
  const home = page === 'home'
  if (home) {
    $('.stats').innerHTML = cards()
    $('[data-act=refreshAll]').disabled = !data.items.some((f) => f.enabled && !localFeed(f))
  }
  if (!home && logs === null) {
    $('#rows').innerHTML =
      `<div class="empty" role="status">${logsFailed ? '日志加载失败，请点击刷新日志重试' : '正在加载日志…'}</div>`
    return
  }
  const arr = (home ? data.items : logs).filter(
    (f) =>
      (f.name + ' ' + (f.host || '')).toLowerCase().includes(q) &&
      (filter === 'all' || filter === (home ? status(f)[0] : f.error ? 'bad' : 'good')),
  )
  const empty = home && !data.items.length
  if (!arr.length) {
    $('#rows').innerHTML =
      `<div class="empty"><i>${icon(home ? 'layers' : 'clock', 28)}</i><h2>${empty ? '添加你的第一条订阅' : query || filter !== 'all' ? '没有匹配的记录' : '暂无刷新记录'}</h2><p>${empty ? '添加链接、上传文件或粘贴内容，生成可在多台设备使用的订阅地址。' : query || filter !== 'all' ? '换一个关键词或筛选条件试试。' : '订阅刷新后，这里会显示每个客户端的结果。'}</p>${empty ? button('add', '添加订阅', 'add', 'primary') : ''}</div>`
    return
  }
  if (home)
    $('#rows').innerHTML =
      '<div class="record labels"><span>订阅名称</span><span>状态</span><span>流量与到期</span><span>上次成功 / 周期</span><span>操作</span></div>' +
      arr.map(row).join('')
  else {
    logPage = Math.min(logPage, Math.ceil(arr.length / 20) - 1)
    $('#rows').innerHTML =
      arr
        .slice(logPage * 20, logPage * 20 + 20)
        .map(
          (l) =>
            `<div class="log"><div><b>${esc(l.name)}</b><small>${kinds[l.kind]}</small></div>${badge(l.error ? ['bad', '失败'] : ['good', '成功'])}<span>${esc(l.error) || size(l.bytes) + ' · ' + l.count + ' 个节点'}</span><small>${date(l.time)} · ${l.elapsed} ms</small></div>`,
        )
        .join('') +
      `<div class="pager">${button('prev', '上一页', '', '', logPage ? '' : 'disabled')} ${logPage + 1} / ${Math.ceil(arr.length / 20)} ${button('next', '下一页', '', '', (logPage + 1) * 20 < arr.length ? '' : 'disabled')}</div>`
  }
}

const keys = Object.keys(kinds)
const options = (arr, selected, format) =>
  arr.map((v) => `<option value="${v}" ${v === selected ? 'selected' : ''}>${format(v)}</option>`).join('')
function frequency(n) {
  const presets = [0, 60, 180, 360, 720, 1440]
  return `<div class="frequency"><select id="interval" aria-label="刷新周期">${options([...presets, -1], presets.includes(n) ? n : -1, (i) => (i === -1 ? '自定义分钟数' : freq(i)))}</select>
 <input type="number" min="15" max="43200" id="minutes" placeholder="分钟" aria-label="分钟" value="${n || 360}" ${presets.includes(n) ? 'hidden' : ''}></div>`
}
const interval = () => (+$('#interval').value === -1 ? +$('#minutes').value || -1 : +$('#interval').value)
const toggle = (id, checked, text) =>
  `<label class="toggle"><input id="${id}" type="checkbox" ${checked ? 'checked' : ''}>${text}</label>`
function editor(
  f,
  c = {
    name: '',
    source: '',
    interval: data.settings.interval,
    enabled: true,
    ua: { clash: '', shadowrocket: '', v2rayn: '' },
  },
) {
  editing = f ? { id: f.id, rev: f.rev } : {}
  let origin = c.origin || 'remote',
    content = c.content || '',
    fileName = c.fileName || '',
    reading = 0
  const overrides = { ...c.overrides }
  const accept = '.txt,.yaml,.yml,.json,.conf'
  dialog(
    f ? '编辑订阅' : '添加订阅',
    `<form id="editor" autocomplete="off">
  <div class="source-tabs" role="group" aria-label="订阅来源">
    <button type="button" data-origin="remote">订阅链接</button>
    <button type="button" data-origin="file">上传文件</button>
    <button type="button" data-origin="paste">粘贴内容</button>
  </div>
  <label>订阅名称<input id="name" required maxlength="50" placeholder="例如，日常订阅" value="${esc(c.name)}"></label>
  <div id="remote"><label>原始订阅链接<textarea id="source" rows="2" maxlength="4096" spellcheck="false" placeholder="https://">${esc(c.source)}</textarea></label><div id="suggest"></div></div>
  <div id="local" hidden>
   <label class="picker" id="picker"><span>${icon('upload')} <span id="filename"></span></span>
   <input aria-label="上传订阅文件" id="upload" type="file" accept="${accept}"></label>
   <label>订阅内容<textarea id="content" rows="5" spellcheck="false" autocapitalize="off" placeholder="粘贴节点链接、Base64、YAML 或 JSON"></textarea></label>
   <small>支持 UTF-8 文本，单个文件最多 1 MiB。编辑或替换内容后，订阅链接保持不变。</small>
  </div>
  <label>处理方式<select id="delivery">${options(['raw', 'convert'], c.mode || 'raw', (m) => (m === 'raw' ? '原样托管' : '自动转换'))}</select></label>
  <small id="deliveryHint"></small>
  <div class="pair"><div id="schedule"><label for="interval">自动刷新</label>${frequency(localFeed(c) ? data.settings.interval : c.interval)}</div>${toggle('enabled', c.enabled, '启用订阅')}</div>
  <fieldset><legend>客户端版本</legend><div class="checks">${keys.map((k) => toggle('on' + k, Object.hasOwn(c.ua, k), kinds[k])).join('')}</div></fieldset>
  <details id="advanced" ${c.override ? 'open' : ''}><summary>UA 自动匹配与获取地址</summary>
  <small>留空时优先使用已匹配的 UA。返回其他订阅格式时，会依次尝试备用 UA。手动指定后只使用该值。</small>
  <label>指定获取地址（选填）<input id="override" type="url" value="${esc(c.override)}" maxlength="4096" placeholder="留空则使用原始地址"></label>
  ${keys.map((k) => `<label>${kinds[k]} User-Agent<input id="ua${k}" maxlength="240" value="${esc(c.ua[k])}" placeholder="${esc(data.settings.agents[k])}"></label>`).join('')}
  </details>
  <details id="separate"><summary>为不同客户端指定文件（可选）</summary><small>未指定的客户端共用上方内容。原文与专用文件合计限约 1.5 MB（含转义）。切换为自动转换并保存会移除专用文件。</small>
  ${keys.map((k) => `<div class="special" id="special-${k}"><span>${kinds[k]}</span><label class="picker"><span id="label-${k}"></span><input id="file-${k}" aria-label="${kinds[k]} 专用文件" type="file" accept="${accept}"></label><button type="button" id="clear-${k}">移除</button></div>`).join('')}</details>
  <div class="test"><select aria-label="测试客户端" id="testKind">${options(
    keys,
    keys.find((k) => Object.hasOwn(c.ua, k)),
    (k) => kinds[k],
  )}</select>${button('test', '测试获取', 'cloud')}</div>
  <small id="testNote"></small><div id="report" aria-live="polite"></div>
  </form>`,
    button('close', '取消') + '<button class="primary" form="editor">保存订阅</button>',
  )
  const form = $('#editor')
  const input = $('#content')
  input.value = content
  input.oninput = () => {
    content = input.value
  }
  const converting = () => $('#delivery').value === 'convert'
  function update() {
    const remote = origin === 'remote'
    for (const btn of form.querySelectorAll('[data-origin]'))
      btn.setAttribute('aria-pressed', String(btn.dataset.origin === origin))
    $('#local').hidden = remote
    $('#picker').hidden = origin !== 'file'
    $('#filename').textContent = fileName ? '替换文件 · ' + fileName : '选择 TXT、YAML、JSON 或 CONF 文件'
    $('#remote').hidden = $('#schedule').hidden = $('#advanced').hidden = !remote
    $('#minutes').disabled = $('#override').disabled = $('#source').disabled = !remote
    $('#source').required = remote
    $('#separate').hidden = remote || converting()
    $('#deliveryHint').textContent = converting()
      ? '提取节点，生成 Clash 基础分组、Base64 订阅或 sing-box 配置。原有规则和分组不会保留。'
      : remote
        ? '分别获取并保留服务商提供的各客户端版本。'
        : '保留完整文本和规则。请勾选能读取此文件的客户端。'
    if ((converting() || remote) && Object.keys(overrides).length)
      $('#deliveryHint').textContent += ' 保存后将移除专用文件。'
    for (const k of keys) {
      const active = $('#on' + k).checked
      $('#special-' + k).hidden = !active
      $('#label-' + k).textContent = overrides[k] ? '已指定 · 替换' : '选择文件'
      $('#clear-' + k).hidden = !overrides[k]
      $('#testKind').querySelector('[value="' + k + '"]').disabled = !active
    }
    if (!$('#on' + $('#testKind').value)?.checked)
      $('#testKind').value = keys.find((k) => $('#on' + k).checked) || ''
    $('[data-act=test]').textContent = remote ? '测试获取' : '检查内容'
    $('#testNote').textContent = remote
      ? '仅测试所选版本。保存后自动匹配 UA，同一域名的请求至少间隔 3.5 秒。'
      : '仅检查内容，不保存。原样托管不保证客户端兼容。'
    $('#report').textContent = ''
  }
  for (const btn of form.querySelectorAll('[data-origin]'))
    btn.onclick = () => {
      origin = btn.dataset.origin
      update()
    }
  $('#delivery').onchange = () => {
    if (!f && converting()) $('#onsingbox').checked = true
    update()
  }
  async function loadFile(el, k) {
    const file = el.files[0]
    if (!file) return
    reading++
    el.disabled = true
    try {
      if (file.size > 1048576) throw Error('单个文件最多 1 MiB')
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer())
      if (!form.isConnected) return
      if (!text.trim() || text.includes('\0')) throw Error('请选择非空 UTF-8 文本')
      if (k) overrides[k] = text
      else {
        input.value = content = text
        fileName = file.name
        if (!$('#name').value.trim()) $('#name').value = fileName.replace(/\.[^.]+$/, '').slice(0, 50)
      }
      update()
    } catch (e) {
      toast(e instanceof TypeError ? '请使用 UTF-8 编码的文本文件' : e.message)
    } finally {
      reading--
      el.value = ''
      el.disabled = false
    }
  }
  $('#upload').onchange = (e) => loadFile(e.target)
  for (const k of keys) {
    $('#on' + k).onchange = update
    $('#file-' + k).onchange = (e) => loadFile(e.target, k)
    $('#clear-' + k).onclick = () => {
      delete overrides[k]
      update()
    }
  }
  form.readSource = () => {
    if (reading) throw Error('正在读取文件，请稍候')
    const local = origin !== 'remote'
    const ua = Object.fromEntries(
      keys.filter((k) => $('#on' + k).checked).map((k) => [k, local ? '' : $('#ua' + k).value.trim()]),
    )
    if (!Object.keys(ua).length) throw Error('至少启用一个客户端版本')
    const common = {
      ...editing,
      origin,
      mode: $('#delivery').value,
      name: $('#name').value.trim() || '预览',
      enabled: $('#enabled').checked,
      ua,
    }
    if (!local)
      return {
        ...common,
        source: $('#source').value.trim(),
        override: $('#override').value.trim(),
        interval: interval(),
      }
    return {
      ...common,
      content,
      overrides: converting()
        ? {}
        : Object.fromEntries(
            Object.keys(ua)
              .filter((k) => overrides[k])
              .map((k) => [k, overrides[k]]),
          ),
      fileName: origin === 'file' ? fileName : '',
    }
  }
  update()
  function suggest() {
    $('#suggest').innerHTML = ''
    try {
      const u = new URL($('#source').value)
      const inner = u.searchParams.get('url')
      const ip = /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) || u.hostname.startsWith('[')
      if (ip) $('#advanced').open = true
      let content =
        ip || u.protocol !== 'https:' ? '远程获取需要 HTTPS 域名。也可以先下载文件，选择上传文件。' : ''
      if (inner?.startsWith('https://')) {
        content +=
          ' 检测到内层地址 ' +
          esc(new URL(inner).hostname) +
          '。' +
          button('extract', '使用内层地址', '', 'subtle')
      }
      if (content) $('#suggest').innerHTML = '<div class="note">' + content + '</div>'
    } catch {}
  }
  $('#source').oninput = () => {
    $('#override').value = ''
    suggest()
  }
  suggest()
  $('#editor').onsubmit = async (e) => {
    e.preventDefault()
    const btn = $('button[form=editor]')
    btn.disabled = true
    try {
      if (!$('#name').value.trim()) throw Error('请输入订阅名称')
      await api('save', formData())
      modal.close()
      filter = 'all'
      query = ''
      await sync(true)
      toast('订阅已保存')
    } catch (e) {
      if ($('#report')) {
        $('#report').textContent = e.message
        $('#report').scrollIntoView({ block: 'nearest' })
      } else toast(e.message)
    } finally {
      btn.disabled = false
    }
  }
  $('#name').focus({ preventScroll: true })
}
const formData = () => $('#editor').readSource()
function detailBody(f) {
  const queued = f.enabled && f.versions.some((v) => v.due && v.due <= Date.now() && v.lease <= Date.now())
  return `<div data-detail data-id="${f.id}"><div class="share">${badge(status(f))}<span>${host(f)}</span>${tool('qr', '显示统一链接二维码')}${button('copy', '复制统一链接', 'copy', 'primary')}</div>
 <div class="node-entry">${button('lib-open', '查看节点', 'layers')}<small>可选择节点创建组合订阅</small></div>
 <small class="meta">${f.mode === 'convert' ? '自动转换' : '原样托管'} · ${localFeed(f) ? '编辑订阅可替换内容' : '按客户端分发'}</small>
 ${f.enabled && f.limitedUntil > Date.now() ? `<div class="note">上游限流，${date(f.limitedUntil)} 后可继续刷新。已有缓存仍可使用。</div>` : queued ? '<small class="meta">不同域名并行刷新，同一域名的请求至少间隔 3.5 秒。状态会自动更新。</small>' : ''}
 <div class="versions">${f.versions
   .map(
     (
       v,
     ) => `<section data-kind="${v.kind}"><header><b>${kinds[v.kind]}</b>${badge(status({ ...f, versions: [v] }))}<div class="actions">
 ${button('copy', '复制链接', 'copy', 'copybtn', `aria-label="复制 ${kinds[v.kind]} 专用链接" title="复制 ${kinds[v.kind]} 专用链接"`)}
 ${tool('lib-open', '查看此版本节点', 'layers', v.ok ? '' : 'disabled')}${tool('preview', '查看缓存', 'eye', v.ok ? '' : 'disabled')}${localFeed(f) ? '' : tool('refresh', '刷新此版本', 'refresh', f.enabled ? '' : 'disabled')}</div></header>
 <div class="kv">${[
   ...(localFeed(f)
     ? [['上次保存', date(v.ok)]]
     : [
         ['上次尝试', date(v.attempt)],
         ['上次成功', date(v.ok)],
         [
           '下次刷新',
           f.enabled
             ? v.lease > Date.now()
               ? '刷新中'
               : f.limitedUntil > Date.now() && v.due != null && v.due < f.limitedUntil
                 ? date(f.limitedUntil)
                 : v.due && v.due <= Date.now()
                   ? '已排队'
                   : date(v.due)
             : '已暂停',
         ],
       ]),
   [
     '当前缓存',
     v.ok ? v.format + ' · ' + size(v.bytes) + (v.count == null ? '' : ' · ' + v.count + ' 节点') : '暂无',
   ],
 ]
   .map(([a, b]) => `<div><small>${a}</small>${b}</div>`)
   .join('')}</div>
 ${localFeed(f) ? '' : `<small class="meta">${v.manual ? '指定 UA' : '自动匹配 UA'} · ${esc(v.matchedUa || '尚未匹配')}${v.pendingUa ? '，下次尝试 ' + esc(v.pendingUa) : ''}</small>`}
 ${v.error && !v.pendingUa ? `<div class="note">${esc(v.error)}${v.failures ? ' · 连续失败 ' + v.failures + ' 次' : ' · 上次失败'}${v.ok ? '，已保留上次缓存' : ''}</div>` : ''}</section>`,
   )
   .join('')}</div></div>`
}
function updateDetail(f) {
  const inside = modal.querySelector('.inside')
  const html = detailBody(f)
  if (inside.rendered === html && $('#modal-title').textContent === f.name) return
  const top = modal.scrollTop
  const focus = document.activeElement
  const action = inside.contains(focus) && focus.dataset.act
  const kind = focus.closest('[data-kind]')?.dataset.kind
  $('#modal-title').textContent = f.name
  inside.innerHTML = html
  inside.rendered = html
  if (action) {
    const scope = kind ? inside.querySelector('[data-kind="' + kind + '"]') : inside
    scope?.querySelector('[data-act="' + action + '"]')?.focus({ preventScroll: true })
  }
  modal.scrollTop = top
}
function detail(f) {
  const attr = `data-id="${f.id}"`
  const html = detailBody(f)
  dialog(
    f.name,
    html,
    button('delete', '删除', 'trash', 'danger', attr) +
      button('rotate', '重置链接', 'refresh', '', attr) +
      button('edit', '编辑', 'edit', 'primary', attr),
  )
  modal.querySelector('.inside').rendered = html
  schedule()
}
function confirmAction(title, msg, act, extra = '', label = '确定') {
  dialog(title, '<p>' + esc(msg) + '</p>', button('close', '取消') + button(act, label, '', 'primary', extra))
}
function settingsPage() {
  const s = data.settings
  $('main').innerHTML = `<div class="heading"><h1>系统设置</h1></div><div class="settings">
 <section><h2>刷新与客户端</h2><p>默认周期用于新订阅。自定义过 UA 的订阅保留独立设置。</p>
 <div class="pair"><div><label for="interval">默认刷新周期</label>${frequency(s.interval)}</div><label>失败重试<select id="retries">${options([0, 1, 2, 3], s.retries, (n) => n + ' 次')}</select></label></div>
 ${keys.map((k) => `<label>${kinds[k]} User-Agent<input id="ua${k}" value="${esc(s.agents[k])}" maxlength="240"></label>`).join('')}
 <div class="actions">${button('defaults', '恢复默认 UA')}${button('saveSettings', '保存设置', '', 'primary')}</div></section>
 <div><section><h2>安全与会话</h2><p>在 Cloudflare 的 Worker 密钥中修改 ADMIN_PASSWORD。变更后需重新登录。</p>
 <label>新登录会话的有效期<select id="hours">${options([1, 12, 24, 168, 720], s.hours, (n) => freq(n * 60))}</select></label>
 <div class="actions">${button('revoke', '退出其他设备')}${button('saveSettings', '保存设置', '', 'primary')}</div></section>
 <section><h2>订阅备份</h2><p>备份含原始链接、文件内容、节点凭据、组合订阅及访问令牌，请妥善保管。导入只添加新订阅，跳过重复地址或令牌，不覆盖系统设置和缓存。</p>
 <div class="actions">${button('backup', '导出备份', 'download')}${button('import', '导入备份', 'upload')}</div><input hidden type="file" id="restore" accept="application/json,.json"></section></div></div>`
  const form = $('.settings')
  form.oninput = form.onchange = () => (form.dataset.dirty = 'true')
  $('#restore').onchange = async (e) => {
    const file = e.target.files[0]
    if (!file) return
    try {
      if (file.size > 320 * 1024 * 1024) throw Error('文件超过 320 MiB')
      const backup = JSON.parse(await file.text())
      if (backup?.version !== 1 || !Array.isArray(backup?.items) || backup.items.length > 30)
        throw Error('备份格式不正确')
      confirmAction(
        '导入订阅',
        '即将导入 ' +
          backup.items.length +
          ' 条来源及随附的节点和组合。请确认备份来自可信来源，启用的订阅会自动请求上游。',
        'restore',
      )
      modal.backup = backup
    } catch {
      toast('请选择有效的订阅备份文件')
    }
    e.target.value = ''
  }
}
document.addEventListener('change', (e) => {
  if (e.target.id === 'interval') $('#minutes').hidden = +e.target.value !== -1
})
async function handle(b) {
  const act = b.dataset.act,
    id = b.closest('[data-id]')?.dataset.id,
    f = id ? get(id) : null,
    kind = b.closest('[data-kind]')?.dataset.kind
  const ref = f ? { id, rev: f.rev } : {}
  if (act === 'lib-open') return library.open(f, kind)
  if (act.startsWith('lib-')) return library.handle(b)
  switch (act) {
    case 'eye': {
      const p = $('#password')
      p.type = p.type === 'password' ? 'text' : 'password'
      break
    }
    case 'theme':
      localStorage.theme = document.documentElement.dataset.theme = mode() === 'dark' ? 'light' : 'dark'
      b.innerHTML = icon(mode() === 'dark' ? 'sun' : 'moon')
      break
    case 'logout':
      await api('logout')
      login()
      break
    case 'close':
      modal.close()
      break
    case 'nav': {
      if (page === b.dataset.page) break
      if (['layers', 'link'].includes(b.dataset.page)) return library.open(null, null, b.dataset.page)
      library.cancel()
      page = b.dataset.page
      filter = 'all'
      query = ''
      logPage = 0
      layout()
      window.scrollTo(0, 0)
      await sync()
      break
    }
    case 'stat':
      filter = filter === b.dataset.key ? 'all' : b.dataset.key
      $('#filter').value = filter
      updateList()
      break
    case 'next':
      logPage++
      updateList()
      break
    case 'prev':
      logPage--
      updateList()
      break
    case 'reload':
      if (await sync()) toast('已更新日志')
      break
    case 'add':
      editor()
      break
    case 'edit':
      editor(f, await api('get', { id }))
      break
    case 'detail':
      detail(f)
      break
    case 'extract':
      $('#advanced').open = true
      $('#override').value = new URL($('#source').value).searchParams.get('url')
      $('#override').focus()
      break
    case 'test': {
      $('#report').textContent = '正在检查…'
      const report = await api('test', { ...formData(), kind: $('#testKind').value })
      if ($('#report'))
        $('#report').textContent =
          (report.error ||
            `${report.format} · ${size(report.size)}${report.count == null ? '' : ' · ' + report.count + ' 个节点'}`) +
          (report.ua ? ' · UA ' + report.ua : '')
      break
    }
    case 'refresh':
    case 'refreshAll':
      await api('refresh', { id, kind })
      await sync()
      toast(
        id && get(id)?.limitedUntil > Date.now()
          ? '上游限流，冷却结束后继续刷新'
          : kind
            ? '已请求刷新 ' + kinds[kind]
            : id
              ? '已请求刷新此订阅'
              : '已请求并行刷新，状态会自动更新',
      )
      break
    case 'copy': {
      const url = link(f, kind)
      const label = kind ? kinds[kind] + ' 专用链接' : '统一订阅链接'
      try {
        await navigator.clipboard.writeText(url)
        toast(label + '已复制')
      } catch {
        dialog('手动复制' + label, '<textarea rows="4" readonly>' + esc(url) + '</textarea>')
        $('dialog textarea').select()
      }
      break
    }
    case 'preview':
      dialog(
        kinds[kind] + ' · 缓存内容',
        '<textarea class="raw" spellcheck="false" readonly>' +
          esc((await api('preview', { id, kind })).body) +
          '</textarea>',
      )
      break
    case 'qr': {
      const { svg } = await api('qr', { id })
      dialog(
        '订阅二维码',
        '<img class="qr" alt="订阅二维码" src="data:image/svg+xml,' +
          encodeURIComponent(svg) +
          '"><p>扫码即可导入，请勿公开分享此二维码。</p>',
      )
      break
    }
    case 'delete':
    case 'rotate':
      confirmAction(
        act === 'delete' ? '删除订阅' : '重置链接',
        act === 'delete'
          ? '将删除此订阅、所属节点、所有缓存和更新日志。原链接立即失效，组合订阅也将停止分发这些节点。'
          : '旧链接将立即失效，需要在所有设备上重新导入。',
        'do-' + act,
        `data-id="${id}"`,
      )
      break
    case 'do-delete':
    case 'do-rotate':
      await api(act.slice(3), ref)
      modal.close()
      await sync(true)
      toast(act === 'do-delete' ? '已删除订阅' : '链接已重置，请重新复制')
      break
    case 'defaults':
      $('.settings').dataset.dirty = 'true'
      keys.forEach((k) => ($('#ua' + k).value = data.agents[k]))
      break
    case 'saveSettings':
      await api('settings', {
        rev: data.settings.rev,
        interval: interval(),
        retries: +$('#retries').value,
        hours: +$('#hours').value,
        agents: Object.fromEntries(keys.map((k) => [k, $('#ua' + k).value])),
      })
      await sync(true)
      toast('设置已保存')
      break
    case 'revoke':
      await api('revoke')
      toast('其他设备已退出登录')
      break
    case 'backup':
      confirmAction(
        '导出订阅备份',
        '导出的 JSON 文件包含可直接使用的订阅凭据，请勿提交至公开仓库。',
        'download',
        '',
        '下载备份',
      )
      break
    case 'download': {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify({ ...(await api('backup')), library: await api('libraryBackup') })], {
          type: 'application/json',
        }),
      )
      a.download = 'ovo-' + new Date().toISOString().slice(0, 10) + '.backup.json'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
      modal.close()
      break
    }
    case 'import':
      $('#restore').click()
      break
    case 'restore': {
      const result = { added: 0 }
      const snapshot = modal.backup
      for (const item of snapshot.items)
        result.added += (await api('restore', { version: 1, items: [item] })).added
      const imported = await library.restore(snapshot.library)
      modal.backup = null
      modal.close()
      await sync(true)
      toast('已新增 ' + result.added + ' 条来源' + imported)
      break
    }
  }
}
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]')
  if (!btn || btn.disabled) return
  btn.disabled = true
  try {
    await handle(btn)
  } catch (e) {
    if (btn.dataset.act === 'test' && $('#report')) $('#report').textContent = e.message
    else toast(e.message)
  } finally {
    btn.disabled = false
  }
})
document.addEventListener('visibilitychange', () => {
  if (data && canPoll()) sync().catch(() => toast('同步失败，请检查网络'))
})
sync(true).catch((e) => {
  if (!$('#login')) login(e.message)
})
