export function createLibrary(ui) {
  const { $, modal, api, dialog, confirmAction, icon, esc, button, tool, link, kinds, toast, date, go } = ui
  const btn = (act, ...args) => button('lib-' + act, ...args)
  const action = (act, ...args) => tool('lib-' + act, ...args)
  const option = (id, text, value) =>
    `<option value="${esc(id)}" ${id === value ? 'selected' : ''}>${esc(text)}</option>`
  const attr = (key) => `data-key="${esc(key)}"`
  const available = (n) =>
    n.off
      ? '已移除'
      : n.missing
        ? '上游失效'
        : n.invalid
          ? '需修正'
          : !n.active
            ? '来源停用'
            : n.modified
              ? '已修改'
              : '正常'
  const perPage = 40
  let run = 0,
    page,
    books,
    groups,
    sources,
    filter,
    selection,
    editing,
    detail,
    index,
    visible,
    rows
  function clear() {
    run++
    books = new Map()
    sources = new Map()
    selection = new Set()
    groups = []
    rows = new Map()
    visible = []
    detail = editing = null
    resetFilters()
  }
  function resetFilters(source = '') {
    index = 0
    filter = { source, q: '', proto: '', state: '', selected: false }
  }
  clear()
  modal.addEventListener('close', () => {
    if (!modal.open) detail = null
  })
  function open(feed, kind, target = 'layers') {
    const version = kind || (feed && preferred(feed))
    resetFilters(feed && version ? feed.id + '.' + version : '')
    go(target)
  }
  function preferred(feed) {
    const v = feed.versions
    return v.find((x) => x.kind === 'clash' && x.ok)?.kind || v.find((x) => x.ok)?.kind || v[0]?.kind
  }
  function indexBooks() {
    rows = new Map()
    for (const [source, info] of sources) {
      for (const node of books.get(source)?.items || []) {
        const key = source + '/' + node.id
        rows.set(key, { ...node, source, key, label: info.label })
      }
    }
  }
  async function render(target) {
    const ticket = ++run
    page = target
    $('main').innerHTML =
      '<div class="empty" role="status">正在读取' + (page === 'link' ? '组合订阅' : '节点') + '…</div>'
    try {
      const [state, list] = await Promise.all([api('state'), api('collections')])
      if (ticket !== run) return
      groups = list
      sources = new Map([['manual', { label: '手动导入', primary: true }]])
      for (const f of state.items) {
        for (const v of f.versions) {
          const k = f.id + '.' + v.kind
          const label = f.name + ' · ' + kinds[v.kind] + (!f.enabled ? ' · 已停用' : '')
          sources.set(k, { label, primary: v.kind === preferred(f) })
        }
      }
      if (page === 'link') return showGroups()
      if (!sources.has(filter.source)) filter.source = ''
      books = new Map()
      const wanted = [...sources.keys()].filter(
        (k) =>
          (filter.source ? k === filter.source : sources.get(k).primary) ||
          [...selection].some((ref) => ref.startsWith(k + '/')),
      )
      const jobs = [...wanted]
      await Promise.all(
        Array.from({ length: Math.min(4, jobs.length) }, async () => {
          while (jobs.length && ticket === run) {
            const key = jobs.shift()
            const book = await load(key)
            if (ticket !== run) return
            books.set(key, book)
          }
        }),
      )
      if (ticket !== run) return
      indexBooks()
      showLibrary()
    } catch (e) {
      if (ticket === run)
        $('main').innerHTML =
          `<div class="empty"><p>${esc(e.message)}</p>${btn('reload', '重新加载', 'refresh')}</div>`
    }
  }
  async function load(source) {
    try {
      return await api('catalog', { source })
    } catch (e) {
      return { source, items: [], issues: [e.message] }
    }
  }
  function showLibrary() {
    const protocols = [...new Set([...rows.values()].map((r) => r.type))].sort()
    $('main').innerHTML = `<div class="heading lib-heading"><h1>节点管理</h1>
      <div class="actions">${action('reload', '重新加载', 'refresh')}${btn('import', '导入节点', 'add', 'primary')}</div></div>
      <section class="list node-list">
      <div class="lib-filters">
      <div class="input-icon">${icon('search', 16)}<input type="search" aria-label="搜索节点" id="node-query" placeholder="搜索名称、地址或来源" value="${esc(filter.q)}"></div>
      <select id="node-source" aria-label="节点来源">${option('', '全部来源 · 首选版本', filter.source)}
      ${[...sources].map(([id, s]) => option(id, s.label, filter.source)).join('')}</select>
      <select id="node-proto" aria-label="节点协议">${option('', '全部协议', filter.proto)}${protocols.map((p) => option(p, p.toUpperCase(), filter.proto)).join('')}</select>
      <select id="node-state" aria-label="节点状态">${option('', '全部状态', filter.state)}${['正常', '已修改', '已移除', '上游失效', '来源停用', '需修正'].map((s) => option(s, s, filter.state)).join('')}</select></div>
      <div id="lib-hint"></div><div id="lib-selection"></div><div id="node-rows"></div></section>`
    $('#node-query').oninput = (e) => {
      filter.q = e.target.value
      index = 0
      draw()
    }
    for (const field of ['source', 'proto', 'state']) {
      $('#node-' + field).onchange = async (e) => {
        const value = e.target.value
        filter[field] = value
        index = 0
        if (field === 'source') {
          filter.selected = false
          filter.proto = ''
          $('#node-proto').value = ''
          if (!value && [...sources].some(([k, s]) => s.primary && !books.has(k))) return render(page)
          if (value && !books.has(value)) {
            const ticket = ++run
            e.target.disabled = true
            const book = await load(value)
            if (ticket !== run) return
            books.set(value, book)
            indexBooks()
            return showLibrary()
          }
        }
        draw()
      }
    }
    $('#node-rows').onchange = (e) => {
      const key = e.target.dataset.node
      if (!key) return
      if (e.target.checked && selection.size >= 500) {
        e.target.checked = false
        return toast('一个组合最多选择 500 个节点')
      }
      if (e.target.checked) selection.add(key)
      else selection.delete(key)
      if (filter.selected) draw()
      else selectionBar()
    }
    draw()
  }
  function selectionBar() {
    const missing = [...selection].filter((k) => !rows.get(k)?.active).length
    $('#lib-selection').innerHTML = `<div class="lib-tools">
      <div class="actions">${btn('pick', '全选筛选结果', '', 'copybtn', visible.some((r) => r.active) ? '' : 'disabled')}
      <span>共 ${visible.length} 个</span></div>
      <div class="actions">${btn('selected', filter.selected ? '返回全部' : '已选 ' + selection.size, '', 'pick-count', 'aria-pressed="' + filter.selected + '"')}
      ${selection.size ? btn('clear', '清空', '', 'copybtn') : ''}
      ${btn('save', '' + (editing ? '保存组合' : '创建组合'), 'layers', 'primary', selection.size && !missing ? '' : 'disabled')}</div></div>
      ${editing ? `<div class="lib-context">正在编辑「${esc(editing.name)}」${btn('cancel', '取消编辑', '', 'copybtn')}</div>` : ''}
      ${missing ? `<div class="lib-context">已选中 ${missing} 个不可用节点。${btn('prune', '移出不可用项', '', 'copybtn')}</div>` : ''}`
  }
  function draw() {
    if (!selection.size) filter.selected = false
    const query = filter.q.trim().toLowerCase()
    const inScope = (source) =>
      filter.selected ? true : filter.source ? filter.source === source : sources.get(source).primary
    const issues = [...books.values()].filter((b) => inScope(b.source) && b.issues.length)
    $('#lib-hint').innerHTML =
      `<p>修改和移除仅影响组合订阅，原链接保持不变。${filter.source ? '' : '每个来源优先显示 Clash，可切换版本。'}</p>
      ${issues.length ? `<details><summary>${issues.length} 个版本有未解析内容</summary>${issues.map((b) => `<p>${esc(sources.get(b.source).label)} · ${esc(b.issues.join('，'))}</p>`).join('')}</details>` : ''}`
    visible = [...rows.values()].filter(
      (r) =>
        inScope(r.source) &&
        (!filter.selected || selection.has(r.key)) &&
        (!filter.proto || r.type === filter.proto) &&
        (!filter.state || available(r) === filter.state) &&
        (!query ||
          [r.name, r.server, r.port, r.label, r.type, r.reality ? 'reality' : '']
            .join(' ')
            .toLowerCase()
            .includes(query)),
    )
    const pages = Math.max(1, Math.ceil(visible.length / perPage))
    index = Math.min(index, pages - 1)
    selectionBar()
    $('#node-rows').innerHTML = !visible.length
      ? `<div class="empty"><i>${icon('layers', 26)}</i><h2>${rows.size ? '没有匹配的节点' : '暂无可管理节点'}</h2>
      <p>${rows.size ? '尝试其他来源或筛选条件。' : '粘贴节点链接，或在订阅管理中添加来源。'}</p>
      ${rows.size ? btn('reset-filter', '清除筛选') : btn('import', '导入节点', 'add')}</div>`
      : visible
          .slice(index * perPage, (index + 1) * perPage)
          .map(
            (r) => `<article class="node-line" ${attr(r.key)}>
      <input data-node="${r.key}" aria-label="选择 ${esc(r.name)}" type="checkbox" ${r.active ? '' : 'disabled'} ${selection.has(r.key) ? 'checked' : ''}>
      <button class="node-name" data-act="lib-detail"><b>${esc(r.name)}</b><small>${esc(r.server)}:${r.port}</small></button>
      <span class="node-protocol">${esc(r.type.toUpperCase())}${r.reality ? ' · REALITY' : ''}</span>
      <span class="node-origin" title="${esc(r.label)}">${esc(r.label)}</span>
      <span class="badge ${r.active ? (r.modified ? 'wait' : 'good') : 'off'}">${available(r)}</span>
      <div class="actions">${action('detail', '查看与编辑', 'edit')}
      ${r.off ? action('enable', '重新启用', 'refresh') : action('remove', r.source === 'manual' ? '删除节点' : '移除节点', 'trash')}</div></article>`,
          )
          .join('') +
        (pages > 1
          ? `<div class="pager">${btn('prev', '上一页', '', '', index ? '' : 'disabled')}${index + 1} / ${pages}${btn('next', '下一页', '', '', index + 1 < pages ? '' : 'disabled')}</div>`
          : '')
  }

  function showGroups() {
    $('main').innerHTML = `<div class="heading lib-heading"><h1>组合订阅</h1>
      <div class="actions">${action('reload', '重新加载', 'refresh')}${btn('new', '新建组合', 'add', 'primary')}</div></div>
      <section class="list"><div class="bar"><h2>我的组合 · ${groups.length}</h2></div>
      ${
        groups
          .map(
            (g) => `<article class="group-line" ${attr(g.id)}><i>${icon('layers')}</i>
      <div><b>${esc(g.name)}</b><small>已选 ${g.members.length} 个节点 · ${date(g.created)} 创建</small></div>
      <div class="actions">${btn('copy', '复制链接', 'copy', 'copybtn')}${action('members', '编辑组合', 'edit')}${action('more', '链接与更多', 'more')}</div></article>`,
          )
          .join('') ||
        `<div class="empty"><i>${icon('layers', 28)}</i><h2>创建你的第一个组合</h2><p>从不同来源勾选节点，生成独立的多客户端订阅链接。</p>${btn('new', '去选择节点', 'add', 'primary')}</div>`
      }
      </section><p class="group-note">组合跟随来源刷新，已移除、停用和失效的节点不会分发。所有节点均不可用时，下载暂时返回 503。</p>`
  }
  function groupInfo(g) {
    dialog(
      g.name,
      `<div ${attr(g.id)} class="group-info"><div class="share">${btn('members', '编辑组合', 'edit')}${action('qr', '订阅二维码', 'qr')}${btn('copy', '复制统一链接', 'copy', 'primary')}</div>
      <p>统一链接根据客户端选择格式，也可使用下方专用链接。</p>
      ${Object.entries(kinds)
        .map(
          ([k, v]) =>
            `<div><b>${v}</b>${btn('copy', '复制链接', 'copy', 'copybtn', 'data-kind="' + k + '"')}</div>`,
        )
        .join('')}
      </div>`,
      btn('delete', '删除组合', 'trash', 'danger', attr(g.id)) +
        btn('rotate', '重置链接', 'refresh', '', attr(g.id)),
    )
  }
  function ref(row) {
    return { source: row.source, id: row.id, rev: books.get(row.source).rev }
  }
  async function update(value) {
    const ticket = run
    const book = await api('catalog', value)
    if (ticket !== run) return
    books.set(book.source, book)
    indexBooks()
    modal.close()
    detail = null
    if (value.op === 'import') resetFilters('manual')
    if (value.op === 'remove') selection.delete(value.source + '/' + value.id)
    showLibrary()
    toast(value.op === 'import' ? '已导入手动节点' : '节点已更新')
  }
  async function nodeInfo(row) {
    const request = ref(row),
      ticket = ++run
    const result = await api('catalog', { ...request, op: 'detail' })
    if (ticket !== run) return
    detail = { ...result, request }
    const n = result.node
    const fields = [
      ['name', '节点名称'],
      ['server', '服务器地址'],
      ['port', '端口'],
      ['sni', 'SNI'],
    ]
    const config = Object.fromEntries(Object.entries(n).filter(([key]) => !fields.some(([k]) => k === key)))
    dialog(
      '节点详情',
      `<div class="node-edit">
      <small>${esc(row.label)} · ${esc(n.type.toUpperCase())} · ${available(row)}</small>
      ${fields.map(([key, label]) => `<label>${label}<input data-field="${key}" value="${esc(n[key])}" autocomplete="off" ${key === 'port' ? 'type="number" min="1" max="65535"' : ''}></label>`).join('')}
      <details><summary>高级参数与凭据 · JSON</summary>
      <p>仅编辑下方协议参数。请勿公开分享密码、UUID 或节点链接。</p><textarea id="extra-node" spellcheck="false" rows="9">${esc(JSON.stringify(config, null, 2))}</textarea></details>
      <div class="actions">${result.uri ? btn('uri', '复制节点链接', 'copy', 'copybtn') : ''}
      ${row.modified ? btn('reset', '恢复原始参数', 'refresh', 'copybtn') : ''}</div>
      <p>只保存改动过的字段，其他参数跟随来源更新。节点库的修改会应用到引用该节点的所有组合。</p></div>`,
      btn('close', '取消') + btn('edit', '保存修改', '', 'primary'),
    )
  }
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text)
      toast('链接已复制')
    } catch {
      dialog('手动复制链接', `<textarea readonly rows="5">${esc(text)}</textarea>`)
      $('dialog textarea').select()
    }
  }
  function start(group) {
    editing = group || null
    selection = new Set(group?.members || [])
    resetFilters()
    filter.selected = !!group
    go('layers')
  }
  async function handle(b) {
    const act = b.dataset.act.slice(4),
      key = b.closest('[data-key]')?.dataset.key
    const row = rows.get(key),
      group = groups.find((g) => g.id === key)
    switch (act) {
      case 'reload':
        return render(page)
      case 'new':
      case 'cancel':
        return start(null)
      case 'members':
        return start(group)
      case 'more':
        return groupInfo(group)
      case 'copy':
        return copy(link(group, b.dataset.kind))
      case 'qr': {
        const { svg } = await api('qr', { id: group.id, collection: true })
        dialog(
          '组合订阅二维码',
          `<img class="qr" alt="订阅二维码" src="data:image/svg+xml,${encodeURIComponent(svg)}"><p>扫码导入统一链接，请勿公开分享。</p>`,
        )
        return
      }
      case 'delete':
      case 'rotate':
        return confirmAction(
          act === 'delete' ? '删除组合' : '重置链接',
          '「' + group.name + '」的旧链接将立即失效。来源订阅和节点不会被删除。',
          'lib-do-' + act,
          attr(key),
        )
      case 'do-delete':
      case 'do-rotate':
        await api('collection', { id: group.id, rev: group.rev, op: act.slice(3) })
        if (editing?.id === group.id) {
          editing = null
          selection.clear()
        }
        modal.close()
        return render('link')
      case 'detail':
        return nodeInfo(row)
      case 'uri':
        return copy(detail.uri)
      case 'edit': {
        let node
        try {
          node = JSON.parse($('#extra-node').value)
        } catch {
          throw Error('高级参数不是有效的 JSON')
        }
        if (!node || Array.isArray(node) || typeof node !== 'object') throw Error('请检查高级参数')
        for (const el of modal.querySelectorAll('[data-field]')) node[el.dataset.field] = el.value.trim()
        return update({ ...detail.request, op: 'edit', node })
      }
      case 'reset':
        return confirmAction('恢复原始参数', '清除该节点全部自定义字段，恢复来源中的配置。', 'lib-do-reset')
      case 'do-reset':
        return update({ ...detail.request, op: 'reset' })
      case 'remove':
        return confirmAction(
          row.source === 'manual' ? '删除手动节点' : '移除订阅节点',
          '「' +
            row.name +
            '」将从所有组合中停止分发。' +
            (row.source === 'manual' ? '删除后无法恢复。' : '原订阅不变，你可以在「已移除」中重新启用。'),
          'lib-do-remove',
          attr(key),
        )
      case 'do-remove':
      case 'enable':
        return update({ ...ref(row), op: act === 'enable' ? 'enable' : 'remove' })
      case 'import':
        return dialog(
          '导入节点',
          `<p>每行一条协议链接，或粘贴 Base64 列表、Clash YAML、sing-box JSON。手动节点独立保存，不自动刷新。</p>
          <label>节点内容<textarea id="node-content" rows="9" spellcheck="false" placeholder="vless://…&#10;anytls://…&#10;trojan://…"></textarea></label>`,
          btn('close', '取消') + btn('do-import', '导入节点', 'add', 'primary'),
        )
      case 'do-import':
        return update({ op: 'import', source: 'manual', content: $('#node-content').value })
      case 'pick': {
        const next = new Set(selection)
        visible.filter((r) => r.active).forEach((r) => next.add(r.key))
        if (next.size > 500) throw Error('每个组合最多 500 个节点，请缩小筛选范围')
        selection = next
        return draw()
      }
      case 'clear':
        selection.clear()
        filter.selected = false
        if (!filter.source && [...sources].some(([k, s]) => s.primary && !books.has(k))) return render(page)
        return draw()
      case 'prune':
        selection = new Set([...selection].filter((k) => rows.get(k)?.active))
        if (!selection.size) filter.selected = false
        if (!filter.source && [...sources].some(([k, s]) => s.primary && !books.has(k))) return render(page)
        return draw()
      case 'selected': {
        if (!selection.size) return toast('请先勾选节点')
        const selected = !filter.selected
        resetFilters()
        filter.selected = selected
        if (!selected) return render(page)
        return showLibrary()
      }
      case 'reset-filter':
        resetFilters()
        return render(page)
      case 'prev':
      case 'next':
        index += act === 'prev' ? -1 : 1
        draw()
        $('#lib-selection').scrollIntoView({ block: 'start' })
        return
      case 'save':
        dialog(
          editing ? '保存组合' : '创建组合订阅',
          `<p>已选 ${selection.size} 个节点。${editing ? '保存后订阅地址保持不变。' : '将生成统一链接和四种客户端专用链接。'}</p>
            <label>组合名称<input id="group-name" maxlength="50" placeholder="例如，日常使用" value="${esc(editing?.name)}"></label>
            <p class="group-note">仅输出所选节点和基础配置，不继承原始规则、分组或流量信息。同名节点自动编号。</p>`,
          btn('close', '取消') + btn('commit', '保存组合', '', 'primary'),
        )
        $('#group-name').focus()
        return
      case 'commit': {
        const ticket = run
        const result = await api('collection', {
          id: editing?.id,
          rev: editing?.rev,
          name: $('#group-name').value,
          members: [...selection],
        })
        if (ticket !== run) return
        modal.close()
        selection.clear()
        editing = null
        resetFilters()
        groups = await api('collections')
        go('link')
        const saved = groups.find((g) => g.id === result.id)
        if (saved) groupInfo(saved)
        return
      }
    }
  }
  async function restore(library) {
    if (!library) return ''
    const remap = new Map()
    let added = 0,
      skipped = 0,
      restored = 0
    for (const book of library.books) {
      const result = await api('restoreBook', book)
      if (!result.skipped) restored++
      if (result.source) remap.set(book.source, result.source)
    }
    for (const group of library.groups) {
      const members = group.members
        .map((k) => {
          const [source, id] = k.split('/')
          return remap.has(source) ? remap.get(source) + '/' + id : null
        })
        .filter(Boolean)
      if (!members.length) {
        skipped++
        continue
      }
      added += (await api('restoreGroup', { ...group, members })).added
    }
    return (
      '，' +
      restored +
      ' 组节点，' +
      added +
      ' 个组合' +
      (skipped ? '，跳过 ' + skipped + ' 个无来源组合' : '')
    )
  }
  return { clear, open, render, handle, restore, cancel: () => run++ }
}
