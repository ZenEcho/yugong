import { api } from './api.ts'
import { editPlayer } from './player-editor.ts'
import './admin.css'

type Account = {
  id: number
  username: string
  admin: boolean
  disabled: boolean
  createdAt: number
  saves: number
}
type AccountRow = Account & { dug: number }
type AccountDetails = Account & {
  registrationIp: string | null
  registrationAgent: string | null
  registrationLanguage: string | null
  registrationPlatform: string | null
  lastLoginAt: number | null
  lastLoginIp: string | null
  lastLoginAgent: string | null
  sessions: number
  banReason: string | null
  bannedUntil: number | null
}
type Room = {
  code: string
  name: string
  owner: string | null
  online: number
  round: number
  dug: number
  total: number
}
type Player = Pick<Account, 'id' | 'username'> & { xp: number; dug: number; roundDug: number }
type Page<T> = { rows: T[]; page: number; pages: number; total: number }
type OpenPanel = (view: string, title: string, html: string, wide?: boolean) => void
type Action = () => void
type Body = Record<string, unknown>

const fmt = (n: number) => n.toLocaleString('zh-CN')
const time = (n: number | null) => n ? new Date(n).toLocaleString('zh-CN') : null
const online = (r: Room) => r.online ? r.online + ' 人在线' : '离线'
const status = (a: Account) => a.disabled ? '已封禁' : a.admin ? '管理员' : '正常'
const subject = (a: Account) => `${a.username} · #${a.id}`

function button(title: string, run: Action, subject = '') {
  const b = document.createElement('button')
  b.type = 'button'
  b.textContent = title
  if (subject) b.setAttribute('aria-label', title + ' · ' + subject)
  b.onclick = run
  return b
}

function subtitle(value: string) {
  const note = document.createElement('small')
  note.textContent = value
  return note
}

function facts(title: string, entries: [string, string | null][]) {
  const section = document.createElement('section')
  const heading = document.createElement('h3')
  heading.textContent = title
  const list = document.createElement('dl')
  for (const [name, value] of entries) {
    const key = document.createElement('dt')
    key.textContent = name
    const text = document.createElement('dd')
    text.textContent = value || '—'
    list.append(key, text)
  }
  section.append(heading, list)
  return section
}

// Keep player-provided names and room titles out of the markup.
function table<T>(root: HTMLElement, name: string, columns: string[], rows: T[],
  cells: (row: T) => (string | HTMLElement)[][]) {
  const wrap = root.querySelector<HTMLElement>('.admin-list')!
  if (!rows.length) {
    wrap.textContent = '暂无' + name
    return
  }
  wrap.tabIndex = 0
  wrap.setAttribute('role', 'region')
  wrap.setAttribute('aria-label', name)
  const grid = document.createElement('table')
  grid.createCaption().textContent = name
  const head = grid.createTHead().insertRow()
  for (const label of columns) {
    const th = document.createElement('th')
    th.scope = 'col'
    th.textContent = label
    head.append(th)
  }
  const body = grid.createTBody()
  for (const item of rows) {
    const row = body.insertRow()
    cells(item).forEach((parts, i) => {
      const cell = document.createElement(i ? 'td' : 'th')
      if (i) cell.dataset.label = columns[i]
      else cell.scope = 'row'
      cell.append(...parts)
      row.append(cell)
    })
  }
  wrap.replaceChildren(grid)
}

async function request<T>(root: HTMLElement, body: Body, success: (data: T) => void) {
  if (root.ariaBusy === 'true') return
  const error = document.getElementById('error')!
  error.textContent = ''
  root.ariaBusy = 'true'
  try {
    const data = await api<T>('/api/admin', body)
    if (root.closest('dialog[open]')) success(data)
  } catch (e) {
    if (root.closest('dialog[open]')) error.textContent = (e as Error).message
  } finally {
    root.ariaBusy = 'false'
  }
}

export function showAdmin(openPanel: OpenPanel, me: number) {
  function view(title: string, content: string, wide = true) {
    openPanel('admin', title, '<div class="admin">' + content + '</div>', wide)
    const root = document.querySelector<HTMLElement>('#content .admin')!
    root.closest('dialog')!.scrollTop = 0
    return root
  }

  function edit(title: string, target: string, fields: string, data: Body, back: Action, done = back) {
    const deleting = data.action === 'deleteRoom' || data.action === 'deleteUser'
    const danger = deleting || data.disabled === true || data.action === 'revoke'
    const root = view(title, `
      <form action="/api/admin" method="post" aria-labelledby="heading">
        <strong class="admin-subject"></strong>
        ${fields}
        <div class="saveButtons">
          <button class="secondary" type="button">取消</button>
          <button class="${danger ? 'danger' : 'primary'}" type="submit">
            ${deleting ? '永久删除' : fields && !danger ? '保存' : title}
          </button>
        </div>
      </form>`, false)
    const form = root.querySelector('form')!
    form.querySelector('strong')!.textContent = target
    const cancel = form.querySelector('button')!
    cancel.onclick = back
    if (danger) cancel.focus()
    form.onsubmit = async (e) => {
      e.preventDefault()
      if (root.ariaBusy === 'true') return
      const values: Body = { ...data }
      for (const [key, value] of new FormData(form))
        values[key] = key === 'days' ? Number(value) : String(value).trim()
      const buttons = form.querySelectorAll('button')
      buttons.forEach(b => b.disabled = true)
      await request(root, values, done)
      buttons.forEach(b => b.disabled = false)
    }
    return form
  }

  function rename(item: Account | Room, back: Action) {
    const user = 'username' in item
    const form = edit(user ? '修改用户名' : '存档改名',
      user ? subject(item) : `${item.name} · ${item.code}`,
      `<label for="admin-name">${user ? '用户名' : '存档名'}</label>
       <input id="admin-name" name="${user ? 'username' : 'name'}" required
         pattern="${user ? '.{2,12}' : '.{1,16}'}" title="${user ? '2 至 12 个字' : '1 至 16 个字'}"
         maxlength="${user ? 24 : 32}"
         autocorrect="off" autocapitalize="none" spellcheck="false" autocomplete="off">`,
      user ? { action: 'renameUser', id: item.id } : { action: 'renameRoom', code: item.code }, back)
    const input = form.querySelector('input')!
    input.value = user ? item.username : item.name
    input.select()
  }

  function ban(a: Account, back: Action) {
    const title = a.disabled ? '解封' : '封号'
    const toggle = button(title, () => edit(title, subject(a), a.disabled ? '' : `
      <div class="admin-field">
        <label for="ban-days">封禁天数（0 为永久）</label>
        <input id="ban-days" name="days" type="number" inputmode="numeric" value="7" required min="0" max="3650">
      </div>
      <div class="admin-field">
        <label for="ban-reason">封禁原因（选填）</label>
        <input id="ban-reason" name="reason" maxlength="120" autocomplete="off">
      </div>`, { action: 'disable', id: a.id, disabled: !a.disabled }, back), a.username)
    if (!a.disabled) toggle.className = 'danger'
    return toggle
  }

  function removeUser(a: Account, cancel: Action, done: Action) {
    const form = edit('删除账号', subject(a), `
      <div class="admin-loss" id="admin-loss">独享存档将永久删除，合玩存档保留给队友。</div>
      <div class="admin-field">
        <label for="confirm-name">输入用户名确认删除</label>
        <input id="confirm-name" name="username" required maxlength="24" aria-describedby="admin-loss"
          autocorrect="off" autocapitalize="none" spellcheck="false" autocomplete="off">
      </div>`, { action: 'deleteUser', id: a.id }, cancel, done)
    const input = form.querySelector('input')!
    input.oninvalid = () => input.setAttribute('aria-invalid', 'true')
    input.oninput = () => {
      input.setCustomValidity(input.value.trim() === a.username ? '' : '请输入与账号一致的用户名')
      if (input.validity.valid) input.removeAttribute('aria-invalid')
    }
  }

  function accountDetails(id: number, back: Action) {
    const root = view('账号详情', `
      <div class="admin-tools"><button type="button">返回列表</button><button type="button">刷新</button></div>
      <div class="admin-summary"><h3></h3></div>
      <div class="admin-facts"></div>`)
    const refresh = () => accountDetails(id, back)
    const [previous, reload] = root.querySelectorAll('button')
    previous.onclick = back
    reload.onclick = refresh
    void request<AccountDetails>(root, { action: 'account', id }, a => {
      const summary = root.querySelector('.admin-summary')!
      summary.querySelector('h3')!.textContent = subject(a)
      summary.append(`${status(a)} · 有效会话 ${a.sessions}`)
      if (a.disabled) {
        const reason = document.createElement('div')
        reason.className = 'admin-loss'
        reason.textContent = (a.bannedUntil ? '封禁至 ' + time(a.bannedUntil) : '永久封禁') +
          (a.banReason ? ' · ' + a.banReason : '')
        summary.append(reason)
      }
      const tools = root.querySelector('.admin-tools')!
      tools.append(button(`存档（${a.saves}）`, () => list('rooms', '', 1, a, refresh)))
      root.querySelector('.admin-facts')!.append(
        facts('注册信息', [
          ['注册时间', time(a.createdAt)], ['注册 IP', a.registrationIp],
          ['平台', a.registrationPlatform], ['语言', a.registrationLanguage], ['注册环境', a.registrationAgent],
        ]),
        facts('最近登录', [
          ['登录时间', time(a.lastLoginAt)], ['登录 IP', a.lastLoginIp],
          ['登录环境', a.lastLoginAgent && a.lastLoginAgent === a.registrationAgent ? '同注册环境' : a.lastLoginAgent],
        ]),
      )
      if (a.admin || a.id === me) return
      tools.append(button('改名', () => rename(a, refresh)))
      const controls = document.createElement('div')
      controls.className = 'admin-tools'
      const kick = button('踢下线', () => edit('踢下线', subject(a), '', { action: 'revoke', id }, refresh))
      kick.disabled = !a.sessions
      const remove = button('删除账号', () => removeUser(a, refresh, back))
      remove.className = 'danger'
      controls.append(kick, ban(a, refresh), remove)
      root.append(controls)
    })
  }

  function detail(code: string, back: Action) {
    const root = view('存档管理', `
      <div class="admin-tools"><button type="button">返回列表</button><button type="button">刷新</button></div>
      <div class="admin-summary"></div>
      <div class="admin-list"></div>`)
    const refresh = () => detail(code, back)
    const [previous, reload] = root.querySelectorAll('button')
    previous.onclick = back
    reload.onclick = refresh
    void request<{ room: Room; players: Player[] }>(root, { action: 'room', code }, ({ room, players }) => {
      const target = `${room.name} · ${code}`
      const remove = button('删除存档', () => edit('删除全队存档', target, '',
        { action: 'deleteRoom', code }, refresh, back))
      if (room.online) {
        remove.disabled = true
        remove.title = '请等所有玩家离线后再操作'
      }
      remove.className = 'danger'
      root.querySelector('.admin-tools')!.append(button('改名', () => rename(room, refresh)), remove)
      const heading = document.createElement('h3')
      heading.textContent = target
      root.querySelector('.admin-summary')!.append(heading,
        `第 ${room.round} 山 · ${fmt(room.dug)} / ${fmt(room.total)} 方 · ${online(room)}`)
      table(root, '玩家记录', ['玩家', '本山贡献', '累计贡献', '熟练度', '操作'], players, p => [
        [p.username, subtitle('#' + p.id)], [fmt(p.roundDug) + ' 方'], [fmt(p.dug) + ' 方'], [fmt(p.xp)],
        [button('玩家设置', () => editPlayer(openPanel, code, p.id, refresh), p.username)],
      ])
    })
  }

  function list(action: 'accounts' | 'rooms', query = '', page = 1, account?: Account, previous?: Action) {
    const users = action === 'accounts'
    const root = view('管理后台', `
      <div class="admin-tools">
        <button type="button" aria-pressed="${users}">账号</button>
        <button type="button" aria-pressed="${!users}">存档</button>
        <search><form action="/api/admin" method="post">
          <input type="search" name="query" maxlength="40" aria-label="${users ? '搜索账号' : '搜索存档'}"
            placeholder="${users ? '用户名或 ID' : '存档名或房间码'}" enterkeyhint="search"
            autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false">
          <button type="submit">搜索</button>
        </form></search>
      </div>
      <div class="admin-list"></div>
      <div class="admin-pages"></div>`)
    const [accounts, rooms] = root.querySelectorAll('button')
    accounts.onclick = previous ?? (() => list('accounts'))
    rooms.onclick = () => list('rooms')
    if (!users) rooms.focus({ preventScroll: true })
    if (account) {
      const filter = button(account.username + ' ×', () => list('rooms'), '清除账号筛选')
      filter.className = 'admin-filter'
      root.querySelector('.admin-list')!.before(filter)
    }
    const search = root.querySelector('input')!
    search.value = query
    search.form!.onsubmit = e => {
      e.preventDefault()
      list(action, search.value.trim(), 1, account, previous)
    }
    void request<Page<AccountRow | Room>>(root, { action, query, page, accountId: account?.id }, result => {
      const change = (n: number) => list(action, query, n, account, previous)
      const back = () => change(result.page)
      table(root, users ? '账号' : '存档',
        users ? ['账号', '状态', '累计贡献', '存档', '操作'] : ['存档', '房主', '移山进度', '状态', '操作'],
        result.rows, item => {
          if ('code' in item) {
            const actions = [button('管理', () => detail(item.code, back), item.code)]
            if (account) actions.unshift(button('玩家设置', () =>
              editPlayer(openPanel, item.code, account.id, back), account.username + ' · ' + item.code))
            return [
              [item.name, subtitle(item.code)], [item.owner ?? '—'],
              ['第 ' + item.round + ' 山', subtitle(fmt(item.dug) + ' / ' + fmt(item.total) + ' 方')],
              [online(item)], actions,
            ]
          }
          const { id, username, admin } = item
          const actions = [button('详情', () => accountDetails(id, back), username),
            button('存档', () => list('rooms', '', 1, item, back), username)]
          if (!admin && id !== me) actions.push(ban(item, back))
          return [
            [username, subtitle(`#${id} · ${new Date(item.createdAt).toLocaleDateString('zh-CN')}`)],
            [status(item)], [fmt(item.dug) + ' 方'], [String(item.saves)], actions,
          ]
        })
      const prev = button('上一页', () => change(result.page - 1))
      const next = button('下一页', () => change(result.page + 1))
      prev.disabled = result.page <= 1
      next.disabled = result.page >= result.pages
      const count = document.createElement('span')
      count.setAttribute('role', 'status')
      count.textContent = result.pages > 1 ? `${result.page} / ${result.pages} 页 · ${result.total} 条` : `共 ${result.total} 条`
      const pages = root.querySelector('.admin-pages')!
      if (result.pages > 1) pages.append(prev, count, next)
      else pages.append(count)
    })
  }

  list('accounts')
}
