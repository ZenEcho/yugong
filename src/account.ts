import { api, identify, profile, type Profile } from './api.ts'
import './account.css'

type OpenPanel = (view: string, title: string, html: string, wide?: boolean) => void
type Session = { user: Profile | null; recoveryCode?: string }
type Action = 'login' | 'register' | 'recover' | 'password' | 'rename' | 'reissue'
const titles = { login: '登录', register: '注册', recover: '找回账号', password: '修改密码', rename: '修改用户名', reissue: '更换找回码' }
const $ = (id: string) => document.getElementById(id)!
const auth = (action: string, data = {}) => api<Session>('/api/auth', { action, ...data })

function password(label: string, fresh: boolean, name = 'password') {
  return `<div class="auth-field">
    <label for="${name}">${label}</label>
    <input id="${name}" name="${name}" autocomplete="${fresh ? 'new' : 'current'}-password"
      type="password" minlength="8" maxlength="128" required ${fresh ? 'placeholder="至少 8 位"' : ''}>
    <button type="button" class="reveal" aria-label="显示${label}" aria-pressed="false" aria-controls="${name}">
      <svg aria-hidden="true"><use href="#eye"/></svg>
    </button>
  </div>`
}

export function accounts(open: OpenPanel, close: () => void, changed: () => void) {
  // Keep the first-registration key out of HTTP URLs and invite links.
  let setupKey = /^#setup=([a-f0-9]{64})$/.exec(location.hash)?.[1]
  if (setupKey) history.replaceState(null, '', location.pathname + location.search)
  const channel = typeof BroadcastChannel === 'function'
    ? new BroadcastChannel(import.meta.env.DEV ? 'yugong-dev-login' : 'yugong-login') : null

  let revision = 0
  function update(user: Profile | null, publish = true) {
    revision++
    identify(user)
    $('accountName').textContent = user?.username ?? '登录 · 注册'
    $('adminBtn').hidden = !user?.admin
    changed()
    if (publish) channel?.postMessage(user?.id)
  }

  async function restore() {
    const start = ++revision
    const result = await auth('session')
    if (start !== revision) return
    update(result.user, false)
    if (setupKey && !result.user) form('register')
  }

  if (channel) channel.onmessage = ({ data }) => {
    // Renaming in another tab must not disconnect a live player.
    if (profile() && profile()?.id === data) void restore().catch(() => {})
    else window.dispatchEvent(new Event('yugong:session-change'))
  }

  function showCode(code: string, done: () => void) {
    open('recoveryCode', '保存找回码', `
      <div class="identity"></div>
      <output id="recoveryCode"></output>
      <div class="saveButtons">
        <button type="button" class="secondary" id="copyCode">复制</button>
        <button type="button" class="primary" id="codeDone">已保存</button>
      </div>`)
    const user = profile()!
    document.querySelector('.identity')!.textContent = user.username + ' · #' + user.id
    const output = $('recoveryCode')
    output.textContent = code
    const copy = $('copyCode')
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(code)
        copy.textContent = '已复制'
      } catch {
        getSelection()?.selectAllChildren(output)
        copy.textContent = '已选中'
      }
    }
    $('codeDone').onclick = done
  }

  function form(action: Action, done = close) {
    const login = action === 'login'
    const signUp = action === 'register'
    const recover = action === 'recover'
    const rename = action === 'rename'
    const reset = action === 'password'
    const fresh = signUp || recover || reset
    const title = titles[action]
    const button = login || signUp ? title : recover ? '重设密码并登录' : action === 'reissue' ? '生成新找回码' : '保存'
    open('auth', title, `<form method="post" action="/api/auth" id="authForm" aria-labelledby="heading">
      ${login || signUp || rename ? `<div class="auth-field">
        <label for="username">${rename ? '新用户名' : '用户名'}</label>
        <input id="username" name="username" autocomplete="username" autocapitalize="none" spellcheck="false"
          enterkeyhint="next" autocorrect="off" minlength="2" maxlength="24" required
          ${login ? '' : 'placeholder="2 至 12 个字" title="汉字、字母、数字、下划线或短横线"'}>
      </div>` : ''}
      ${recover ? `<div class="auth-field"><label for="recovery">找回码</label>
        <input id="recovery" name="recoveryCode" autocomplete="off" spellcheck="false"
          autocapitalize="none" autocorrect="off" maxlength="64" required></div>` : ''}
      ${reset ? password('当前密码', false, 'currentPassword') : ''}
      ${password(recover || reset ? '新密码' : rename || action === 'reissue' ? '当前密码' : '密码', fresh)}
      <button type="submit" class="primary">${button}</button>
      <div class="auth-links">
        ${login ? '<button type="button" id="signup">注册账号</button><button type="button" id="recover">找回账号</button>'
          : '<button type="button" id="previous">' + (profile() ? '返回账号' : '返回登录') + '</button>'}
      </div>
    </form>`)
    const el = $('authForm') as HTMLFormElement
    if (rename) ($('username') as HTMLInputElement).value = profile()!.username
    if (login) {
      $('signup').onclick = () => form('register', done)
      $('recover').onclick = () => form('recover', done)
    } else $('previous').onclick = () => profile() ? settings() : form('login', done)
    for (const b of el.querySelectorAll<HTMLButtonElement>('.reveal')) {
      const field = $(b.getAttribute('aria-controls')!) as HTMLInputElement
      b.onclick = () => {
        field.type = field.type === 'password' ? 'text' : 'password'
        b.setAttribute('aria-pressed', String(field.type === 'text'))
      }
    }
    const error = $('error')
    const submit = el.querySelector<HTMLButtonElement>('button[type=submit]')!
    el.oninput = () => { error.textContent = '' }
    el.onsubmit = async event => {
      event.preventDefault()
      if (submit.disabled) return
      const data = Object.fromEntries(new FormData(el))
      submit.textContent = '请稍候…'
      el.ariaBusy = 'true'
      el.querySelectorAll('button').forEach(b => b.disabled = true)
      try {
        const setup = signUp && !!setupKey
        if (setup && setupKey) data.setupKey = setupKey
        const result = await auth(action, data)
        if (setup) setupKey = undefined
        update(result.user, action !== 'reissue')
        el.reset()
        if (setup && result.user?.admin && result.recoveryCode) {
          try {
            for (const key of Object.keys(localStorage))
              if (key.startsWith('yugong:')) localStorage.removeItem(key)
          } catch {}
          showCode(result.recoveryCode, () => location.reload())
        } else if (result.recoveryCode) showCode(result.recoveryCode, done)
        else done()
      } catch (err) {
        error.textContent = (err as Error).message
        submit.textContent = button
        el.ariaBusy = 'false'
        el.querySelectorAll('button').forEach(b => b.disabled = false)
      }
    }
  }

  function settings() {
    const user = profile()
    if (!user) return form('login')
    open('account', '我的账号', `
      <div class="identity"></div>
      <button id="renameUser" class="secondary">修改用户名</button>
      <button id="changePass" class="secondary">修改密码</button>
      <button id="newCode" class="secondary">更换找回码</button>
      <button id="logout" class="primary">退出登录</button>`)
    document.querySelector('.identity')!.textContent = user.username + ' · #' + user.id
    $('renameUser').onclick = () => form('rename', settings)
    $('changePass').onclick = () => form('password', settings)
    $('newCode').onclick = () => form('reissue', settings)
    const logout = $('logout') as HTMLButtonElement
    logout.onclick = async () => {
      logout.disabled = true
      try {
        await auth('logout')
        update(null)
        close()
      } catch (err) {
        if (logout.isConnected) $('error').textContent = (err as Error).message
        logout.disabled = false
      }
    }
  }

  function requireLogin(done: () => void) {
    if (profile()) done()
    else form('login', done)
  }

  return { settings, restore, requireLogin, clear: () => update(null, false) }
}

type Score = { rank: number; username: string; dug: number; xp: number; me: boolean }
export async function leaderboard(open: OpenPanel) {
  open('leaderboard', '移山榜', `
    <div class="rank-list" role="region" aria-label="移山榜" tabindex="0" aria-busy="true">
      <table aria-label="个人累计移山量">
        <thead><tr><th scope="col">名次</th><th scope="col">玩家</th><th scope="col">累计移山</th><th scope="col">熟练度</th></tr></thead>
        <tbody id="scores"></tbody>
      </table>
    </div>`, true)
  const scores = $('scores')
  const wrap = scores.closest<HTMLElement>('.rank-list')!
  try {
    const { rows } = await api<{ rows: Score[] }>('/api/leaderboard', {})
    if (!scores.isConnected) return
    if (!rows.length) wrap.textContent = '暂无移山记录'
    for (const item of rows) {
      const row = document.createElement('tr')
      row.innerHTML = '<td></td><th scope="row"></th><td></td><td></td>'
      if (item.me) row.className = 'my-score'
      if (item.rank <= 3) row.dataset.place = String(item.rank)
      row.cells[0].textContent = String(item.rank)
      row.cells[1].textContent = item.username + (item.me ? ' · 我' : '')
      row.cells[2].textContent = item.dug.toLocaleString('zh-CN') + ' 方'
      row.cells[3].textContent = item.xp.toLocaleString('zh-CN')
      scores.append(row)
    }
  } catch (err) {
    if (scores.isConnected) wrap.textContent = (err as Error).message
  } finally {
    wrap.ariaBusy = 'false'
  }
}
