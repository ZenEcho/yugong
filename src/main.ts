import { W, H, D, stations, isStation, stationInReach } from '../shared/world.ts'
import { connect, type Connection, type GameEvent } from '../shared/net.ts'
import { growth, stationView, updateChronicle } from './growth.ts'
import { skillIds, type SkillId } from '../shared/skills.ts'
import { canUpgrade, unlocked } from '../shared/tools.ts'
import { learned, mountainName } from '../shared/projects.ts'
import './history.css'
import './touch.css'
import { satchel } from './satchel.ts'
import { items, isItem, type Item } from '../shared/items.ts'
import { sound } from './audio.ts'
import { clearWarmFilm, prologue, showFilm, showPrologue, warmFilm } from './prologue.ts'
import { Chapters, completed } from './chapters.ts'
import { sites } from '../shared/ruins.ts'
import { accounts, leaderboard } from './account.ts'
import { profile } from './api.ts'
import { listProgress, mountainHistory, nextMountain, photo, removeProgress, renameProgress, type Progress } from './saves.ts'
import { qualities, readQuality } from './quality.ts'
import type { Game, Preferences } from './game.ts'
import { bindTouch, touchMode } from './touch.ts'

const $ = (id: string) => document.getElementById(id)!
const panel = $('panel') as HTMLDialogElement
const canvas = $('world') as HTMLCanvasElement
const content = $('content')
const nav = Array.from(document.querySelectorAll<HTMLButtonElement>('nav button'))
let game: Game | undefined, connection: Connection | undefined
const resetTouch = bindTouch(() => game)
if (!document.fullscreenEnabled) document.querySelector<HTMLButtonElement>('[data-do=fullscreen]')!.hidden = true
const prefs: Preferences = {
  volume: 52,
  quality: touchMode() ? 'low' : 'high',
  sensitivity: 50,
  motion: !matchMedia('(prefers-reduced-motion: reduce)').matches,
}
const fmt = (n: number) => n.toLocaleString('zh-CN')
try {
  const saved = JSON.parse(localStorage.getItem('yugong:prefs') || '{}')
  if (saved.quality !== undefined) prefs.quality = readQuality(saved.quality)
  for (const key of ['volume', 'sensitivity', 'motion'] as const) {
    if (typeof saved[key] === typeof prefs[key]) Object.assign(prefs, { [key]: saved[key] })
  }
} catch {}
const persist = () => {
  try {
    localStorage.setItem('yugong:prefs', JSON.stringify(prefs))
  } catch {}
  sound.set(prefs.volume * 0.01)
  $('audioSymbol').setAttribute('href', prefs.volume ? '#sound' : '#mute')
}
persist()
let chapters: Chapters | undefined
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
let screen = '',
  tabIndex = 0,
  attempt = 0,
  noticeTimer = 0,
  winTimer = 0
let lockIntent = false,
  drag = false,
  entered = false
const select = (i: number) => {
  tabIndex = i
  nav.forEach((button, j) => button.classList.toggle('selected', i === j))
}
for (let i = 0; i < nav.length; i++)
  for (const ev of ['pointerenter', 'focus']) nav[i].addEventListener(ev, () => select(i))
const account = accounts(openPanel, closePanel, refreshMenu)
const adminPage = () => location.pathname === '/admin' || location.pathname === '/admin/'
function openAdmin() {
  account.requireLogin(async () => {
    const user = profile()
    if (!user?.admin) {
      openPanel('admin', '管理后台', '<button class="secondary" data-do="back">返回游戏</button>')
      return toast('需要管理员权限')
    }
    openPanel('admin', '管理后台', '')
    try {
      const { showAdmin } = await import('./admin.ts')
      if (adminPage() && screen === 'admin' && profile()?.id === user.id) showAdmin(openPanel, user.id)
    } catch {
      if (adminPage()) toast('无法载入管理后台，请刷新页面')
    }
  })
}
let menuVersion = 0
function refreshMenu() {
  const user = profile()
  const version = ++menuVersion
  $('resumeBtn').hidden = true
  select(1)
  if (user) void listProgress().then(entries => {
    if (version !== menuVersion || !entries.length) return
    $('resumeBtn').hidden = false
    if (document.activeElement === document.body) select(0)
  }).catch(() => {
    // Allow retrying the list after a transient network failure.
    if (version === menuVersion && profile() === user) $('resumeBtn').hidden = false
  })
}
refreshMenu()
for (let i = 0; i < 32; i++) {
  const s = document.createElement('b')
  s.style.cssText =
    'left:' +
    Math.random() * 96 +
    '%;top:' +
    Math.random() * 115 +
    '%;animation-delay:-' +
    Math.random() * 10 +
    's;animation-duration:' +
    (8 + Math.random() * 9) +
    's'
  $('motes').append(s)
}
function toast(message: string) {
  clearTimeout(noticeTimer)
  if (panel.open && $('error')) {
    const line = $('error')
    line.textContent = message
    if (screen === 'bag' || (import.meta.env.LOCAL_GAME && screen === 'gm'))
      noticeTimer = window.setTimeout(() => {
        line.textContent = ''
      }, 2200)
    return
  }
  $('notice').hidden = false
  $('notice').textContent = message
  noticeTimer = window.setTimeout(() => ($('notice').hidden = true), 2200)
}
function release() {
  resetTouch()
  lockIntent = false
  drag = false
  if (document.pointerLockElement) document.exitPointerLock()
}
function capture() {
  if (touchMode() || document.pointerLockElement === canvas || !canvas.requestPointerLock) return
  lockIntent = true
  try {
    canvas.requestPointerLock()?.catch(() => {
      lockIntent = false
    })
  } catch {
    lockIntent = false
  }
}
function changeScreen(view: string) {
  if (isStation(screen) && screen !== view) game?.send({ t: 'leaveStation' })
  screen = view
}
function closePanel() {
  changeScreen('')
  if (panel.open) panel.close()
  content.replaceChildren()
  $('notice').hidden = true
}
function openPanel(view: string, title: string, html: string, wide = false) {
  game?.stop()
  release()
  changeScreen(view)
  $('heading').textContent = title
  panel.classList.toggle('wide', wide)
  panel.classList.toggle('growthPanel', view === 'book' || isStation(view))
  panel.classList.toggle('forgePanel', view === 'forge')
  panel.classList.toggle('bagPanel', view === 'bag')
  panel.classList.toggle('progressPanel', view === 'saves' || view === 'manage')
  panel.dataset.view = view
  content.innerHTML = html + '<div id="error" role="status"></div>'
  panel.scrollTop = 0
  if (!panel.open) panel.showModal()
  const primary = content.querySelector<HTMLElement>('.tool-choice[aria-pressed=true], .growth-tabs [aria-pressed=true]')
  const first = primary ?? content.querySelector<HTMLElement>('input,button:not(:disabled)')
  if (!touchMode() || !(first instanceof HTMLInputElement)) first?.focus({ preventScroll: true })
}
function home() {
  clearWarmFilm()
  if (prologue.open) prologue.close('cancelled')
  chapters = undefined
  attempt++
  connection?.close()
  connection = undefined
  $('memory')?.remove()
  clearTimeout(winTimer)
  closePanel()
  release()
  game?.dispose()
  game = undefined
  canvas.hidden = $('hud').hidden = $('loading').hidden = true
  $('home').hidden = false
  entered = false
  refreshMenu()
  history.replaceState(null, '', location.pathname)
}
function resume() {
  if (!game) return
  clearTimeout(winTimer)
  game.cutsAt = 0
  closePanel()
  game.start()
  capture()
}
function back() {
  if (screen === 'auth' && $('authForm')?.ariaBusy === 'true') return
  if (adminPage()) {
    history.replaceState(null, '', '/')
    closePanel()
    refreshMenu()
    return
  }
  if (screen === 'recoveryCode') return closePanel()
  if (screen === 'review') return game?.cutsAt ? showResults(game) : book(1)
  if (screen === 'manage') return showSaves($('saveForm').dataset.code)
  if (screen === 'keys') return settings()
  if (game) {
    if (screen === 'settings' || screen === 'leaderboard') return pause()
    return resume()
  }
  closePanel()
}
function pause() {
  if (!game || game.cutsAt) return
  openPanel(
    'pause',
    mountainName(game.state.projects?.round ?? 1),
    `
    <button class="room" data-do="copy" title="复制邀请链接">房间码 <strong>${game.code}</strong><svg><use href="#copy"/></svg></button>
    <button class="primary" data-do="play">继续移山</button>
    <button class="secondary" data-do="book">开山录</button>
    <button class="secondary" data-do="ranking">移山排行</button>
    ${nextButton()}
    <button class="secondary" data-do="camp">返回营地</button>
    <button class="secondary" data-do="settings">游戏设置</button>
    <button class="secondary" data-do="home">保存并退出</button>`,
  )
  if (import.meta.env.LOCAL_GAME) game.gm?.addEntry(content)
}
function settings() {
  openPanel(
    'settings',
    '游戏设置',
    `
    <label>环境与音效<input type="range" id="volume" min="0" max="100" value="${prefs.volume}"></label>
    <label>视角灵敏度<input type="range" id="sensitivity" min="8" max="100" value="${prefs.sensitivity}"></label>
    <label>画质<select id="quality">${Object.entries(qualities).map(([key, title]) => `<option value="${key}">${title}</option>`).join('')}</select></label>
    <label>镜头晃动<input type="checkbox" id="motion" ${prefs.motion ? 'checked' : ''}></label>
    <button class="secondary" data-do="keys">${touchMode() ? '触控操作' : '操作按键'}</button>
    <button class="primary" data-do="back">完成</button>`,
  )
  for (const key of ['volume', 'sensitivity'] as const) {
    const slider = $(key) as HTMLInputElement
    slider.oninput = () => {
      prefs[key] = +slider.value
      persist()
    }
  }
  const quality = $('quality') as HTMLSelectElement
  quality.value = prefs.quality
  quality.onchange = () => {
    prefs.quality = readQuality(quality.value)
    persist()
    game?.resize()
  }
  const motion = $('motion') as HTMLInputElement
  motion.onchange = () => {
    prefs.motion = motion.checked
    persist()
  }
}
function keys() {
  const bindings = touchMode() ? [
    '移动|左侧摇杆', '奔跑|推到外圈', '转向|滑动画面', '连续挖掘|按住铲子',
    '精挖 / 取消瞄准|精挖', '跳跃 / 滑翔|轻点 / 长按 ↑', '攀爬|长按攀爬', '互动 / 拾取|轻点',
    '使用道具|轻点快捷栏', '技能瞄准|按住滑动', '释放技能|松开', '队友名单|轻点房间码',
  ] : [
    '移动|WASD',
    '转向|鼠标',
    '挖掘|左键',
    '精挖 / 取消瞄准|右键',
    '跳跃|Space',
    '奔跑|Shift',
    '攀岩 / 交互 / 拾取|E',
    '行囊|B',
    '使用快捷道具|1 · 2 · 3',
    '照明|F',
    '穿山劲|Q',
    ...(game && learned(game.state, 2) ? ['横断|长按 Q'] : []),
    ...(game && learned(game.state, 3) ? ['搬山|R'] : []),
    '开山录|Tab',
    '菜单|Esc',
    '转向|方向键',
  ]
  openPanel(
    'keys',
    touchMode() ? '触控操作' : '操作按键',
    '<div class="keys">' +
      bindings
        .map((line) => {
          const [label, key] = line.split('|')
          return '<span>' + label + '<kbd>' + key + '</kbd></span>'
        })
        .join('') +
      '</div><button class="primary" data-do="back">返回</button>',
    true,
  )
}
async function showSaves(focusCode?: string) {
  openPanel('saves', '继续游戏', '<div id="saveList" class="col" aria-busy="true"></div>')
  const list = $('saveList')
  const version = ++menuVersion
  try {
    const entries = await listProgress()
    if (!list.isConnected) return
    if (version === menuVersion) $('resumeBtn').hidden = !entries.length
    if (!entries.length) {
      closePanel()
      nav[1].focus()
      return
    }
    for (const entry of entries) {
      const row = document.createElement('div')
      row.className = 'saveRow'
      const rename = entry.canManage ? '改名' : '改备注'
      const remove = entry.canManage ? '删除进度' : '从列表移除'
      const amount = entry.dug === entry.total ? '已移完' : fmt(entry.dug) + ' 方'
      row.innerHTML = `<button data-do="load" class="loadSave" data-code="${entry.code}">
        <span class="saveLabel"><span></span><small>第 ${entry.round} 山 · ${amount}</small></span><strong>${entry.code}</strong></button>
        <button class="saveAction" title="${rename}" aria-label="${rename} ${entry.code}">
          <svg aria-hidden="true"><use href="#pencil"/></svg>
        </button>
        <button class="saveAction removeSave" title="${remove}" aria-label="${remove} ${entry.code}">
          <svg aria-hidden="true"><use href="#trash"/></svg>
        </button>`
      row.querySelector('.saveLabel span')!.textContent = entry.name
      row.querySelector('button')!.title = (entry.canManage ? '房主' : '队友') + ' · 个人贡献 ' + fmt(entry.personal) + ' 方'
      const [edit, del] = row.querySelectorAll<HTMLButtonElement>('.saveAction')
      edit.onclick = () => manageSave(entry, 'rename')
      del.onclick = () => manageSave(entry, 'delete')
      list.append(row)
    }
    const first = list.querySelector<HTMLButtonElement>(focusCode ? `[data-code="${focusCode}"]` : 'button')
    first?.focus()
  } catch (e) {
    if (list.isConnected) toast((e as Error).message)
  } finally {
    list.ariaBusy = 'false'
  }
}
function manageSave(entry: Progress, action: 'rename' | 'delete') {
  const editing = action === 'rename'
  const heading = editing ? (entry.canManage ? '改名' : '修改备注') : entry.canManage ? '删除全队存档' : '从列表移除'
  const submit = editing ? '保存' : entry.canManage ? '永久删除' : '移除'
  openPanel(
    'manage',
    heading,
    `<form id="saveForm" data-code="${entry.code}">
    <div class="saveIdentity"><span></span><strong>${entry.code}</strong></div>
    ${editing ? '<input id="saveName" aria-label="进度名称" autocomplete="off" maxlength="32" required>' : ''}
    <div class="saveButtons">
      <button type="button" class="secondary" data-do="back">取消</button>
      <button type="submit" class="${editing ? 'primary' : 'danger'}">${submit}</button>
    </div></form>`,
  )
  const form = $('saveForm') as HTMLFormElement
  form.querySelector('span')!.textContent = entry.name
  const input = form.querySelector('input')
  if (input) {
    input.value = entry.name
    input.select()
  }
  const confirm = form.querySelector<HTMLButtonElement>('button[type=submit]')!
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (confirm.disabled) return
    confirm.disabled = true
    const error = $('error')
    error.textContent = ''
    try {
      if (input) await renameProgress(entry, input.value)
      else await removeProgress(entry)
      if (form.isConnected) showSaves(input ? entry.code : undefined)
      else if (screen === 'saves') showSaves()
      else refreshMenu()
    } catch (e) {
      if (form.isConnected) {
        error.textContent = (e as Error).message
        confirm.disabled = false
        input?.focus()
      }
    }
  }
}
function join(code = '') {
  openPanel(
    'join',
    '加入房间',
    `<form id="joinForm"><input required pattern="[A-Za-z0-9]{6}" maxlength="6" id="code" autocapitalize="characters" spellcheck="false" enterkeyhint="go" autocomplete="off" aria-label="房间码" placeholder="房间码"><button class="primary">进入王屋山</button></form>`,
  )
  const input = $('code') as HTMLInputElement
  input.value = code
  $('joinForm').onsubmit = (e) => {
    e.preventDefault()
    void enter(input.value.trim().toUpperCase())
  }
}
let selectedItem: Item | undefined
function inventory(select?: Item) {
  if (!game) return
  const view = satchel(game.bag, game.now(), select)
  selectedItem = view.id
  if (screen !== 'bag') openPanel('bag', '随身行囊', view.html, true)
  else {
    const top = panel.scrollTop
    const focused = document.activeElement as HTMLElement | null
    const action = focused?.dataset.do,
      key = focused?.dataset.item,
      slot = focused?.dataset.slot
    content.querySelector('.inventory')!.outerHTML = view.html
    if (action) {
      const match = Array.from(content.querySelectorAll('button')).find(
        (el) => el.dataset.do === action && el.dataset.item === key && el.dataset.slot === slot,
      )
      match?.focus({ preventScroll: true })
    }
    panel.scrollTop = top
  }
}
function bindSlot(equip: boolean, slot: number) {
  if (!game) return
  const old = (equip ? game.bag.equipped : game.bag.quick)[slot]
  const item = selectedItem && (items[selectedItem].kind === 'relic') === equip ? selectedItem : null
  if (!item && !old) return
  game.send({ t: 'assign', equip, slot, item: item === old ? null : item })
}
function useSelected() {
  if (!game || !selectedItem) return
  if (items[selectedItem].kind === 'relic') {
    const slots = game.bag.equipped
    const slot = slots.includes(selectedItem) ? slots.indexOf(selectedItem) : slots.indexOf(null)
    bindSlot(true, Math.max(0, slot))
  } else {
    const id = selectedItem
    resume()
    game.activate(id)
  }
}
let growthTab = 0, selectedTool = -1
function playChapter(film: number, manual = false) {
  const g = game, log = chapters, i = Math.floor(film / 2)
  if (!g || !log || !sites[i] || g.cutsAt || prologue.open) return
  if (!manual && (reducedMotion.matches || !log.unseen(film))) return
  if (film % 2 && !completed(g.state, i)) return
  const playing = g.playing
  const notice = playing && film % 2 && !$('notice').hidden ? $('notice').textContent : ''
  if (playing) {
    g.stop()
    release()
  }
  const title = sites[i].name + (film % 2 ? ' · ' + sites[i].reward : ' · 初见')
  showFilm('/chapters/' + film, title, title, result => {
    if (game !== g || chapters !== log || g.cutsAt) return
    // A missing asset should never trap the player in an automatic retry loop.
    log.remember(film, result !== 'error')
    if (playing && !panel.open) {
      g.start()
      capture()
      if (notice && $('notice').textContent === notice) toast(notice)
    }
    if (result === 'error') toast('暂时无法播放山志短片')
  })
}

function book(tab = growthTab) {
  if (!game) return
  growthTab = tab
  const html = growth(game.state, game.bag, tab, game.tracked)
  if (screen !== 'book') return openPanel('book', '开山录', html, true)
  refreshGrowth(html)
}
function refreshStation() {
  if (!game || !isStation(screen)) return
  if (stationInReach(game.walker.p) !== screen) return resume()
  refreshGrowth(stationView(screen, game.bag.progress, selectedTool))
}
function refreshGrowth(html: string) {
  const top = panel.scrollTop
  const active = document.activeElement
  const previous = active instanceof HTMLButtonElement ? JSON.stringify(active.dataset) : ''
  content.querySelector('.growth')!.outerHTML = html
  if (previous && !active?.isConnected) {
    const buttons = Array.from(content.querySelectorAll<HTMLButtonElement>('button:enabled'))
    const next = buttons.find(b => JSON.stringify(b.dataset) === previous) ??
      buttons.find(b => b.getAttribute('aria-pressed') === 'true') ?? buttons[0]
    next?.focus({ preventScroll: true })
  }
  panel.scrollTop = top
}
function nextButton() {
  return game?.canManage && game.state.dug === game.state.total
    ? '<button class="primary" data-do="nextMountain">再开一山</button>' : ''
}
const finaleButton = '<button class="secondary" data-do="finale" aria-label="回看终章《天还亮着》">回看终章</button>'

function finale(done?: () => void) {
  showFilm('/finale', '终章', '天还亮着', result => {
    done?.()
    if (result === 'error') toast('暂时无法播放终章')
  })
}

async function nextRound(button: HTMLButtonElement) {
  if (!game?.canManage || button.disabled) return
  const g = game
  button.disabled = true
  try {
    await nextMountain(g.code, g.state.projects?.round ?? 1)
    // The server also reconnects all other players via close code 4002.
    if (game === g) void enter(g.code)
  } catch (e) {
    if (game !== g) return
    button.disabled = false
    toast((e as Error).message)
  }
}
async function review() {
  if (!game) return
  const code = game.code
  openPanel('review', '历山志', '<div id="archive" aria-busy="true"></div><button class="secondary" data-do="back">返回</button>', true)
  const entries = $('archive')
  try {
    const records = await mountainHistory(code)
    if (!entries.isConnected) return
    if (!records.length) entries.textContent = '暂无通关记录'
    else entries.insertAdjacentHTML('afterend', finaleButton)
    for (const rec of records) {
      const row = document.createElement('article')
      const minutes = Math.floor(rec.elapsed / 60)
      row.innerHTML = `<div><strong>第 ${rec.round} 山 · ${mountainName(rec.round)}</strong>
        <span>全队 ${fmt(rec.dug)} 方　个人 ${fmt(rec.personal)} 方</span>
        <span>工程 ${rec.done.filter(Boolean).length} / 12　${Math.floor(minutes / 60)} 时 ${minutes % 60} 分</span></div>`
      entries.append(row)
      void photo(code, rec.round, 'after').then(src => {
        if (!src || !row.isConnected) return
        const img = new Image()
        img.src = src
        img.alt = '第 ' + rec.round + ' 山通关留影'
        row.prepend(img)
      }).catch(() => {})
    }
  } catch (e) {
    if (entries.isConnected) toast((e as Error).message)
  } finally {
    entries.removeAttribute('aria-busy')
  }
}
function victory() {
  if (!game) return
  const g = game
  if (prologue.open) prologue.close('cancelled')
  closePanel()
  release()
  const memory = new Image()
  memory.id = 'memory'
  memory.src = game.snapshot || '/summit.jpg'
  if (!game.snapshot) void photo(game.code, game.state.projects?.round ?? 1, 'before').then(src => {
    if (src && memory.isConnected) memory.src = src
  }).catch(() => {})
  document.body.append(memory)
  if (!reducedMotion.matches) warmFilm('/finale')
  // The flyover saves the team's final photo at 4.35 s. Keep it ahead of the film.
  winTimer = window.setTimeout(() => {
    memory.remove()
    if (game !== g || !g.cutsAt) return
    if (reducedMotion.matches) showResults(g)
    else finale(() => showResults(g))
  }, 4600)
}
function showResults(g: Game) {
  if (game !== g || !g.cutsAt) return
  const s = g.state, elapsed = Math.floor(s.elapsed)
  openPanel(
    'victory',
    '山尽，天开',
    `
      <div class="info">共移山石 <span>${fmt(s.dug)} 方</span></div>
      <div class="info">个人贡献 <span>${fmt(g.bag.progress.roundDug)} 方</span></div>
      <div class="info">工程 <span>${s.projects?.done.filter(Boolean).length ?? 0} / 12</span></div>
      <div class="info">历时 <span>${Math.floor(elapsed / 3600)} 时 ${Math.floor(elapsed / 60) % 60} 分 ${elapsed % 60} 秒</span></div>
      <div class="info">山中遗珍 <span>${s.ruins.solved.filter(Boolean).length} / 4</span></div>
      ${nextButton()}
      <div class="victory-replay">
        ${finaleButton}
        <button class="secondary" data-do="review">回看山志</button>
      </div>
      <button class="primary" data-do="play">继续探索</button>
      <button class="secondary" data-do="home">返回主菜单</button>`,
  )
}
function failed(s: string) {
  home()
  openPanel(
    'failure',
    '未能入山',
    '<div id="reason"></div><button class="primary" data-do="back">返回</button>',
  )
  $('reason').textContent = s
}
async function enter(code = '', retry = 0) {
  const user = profile()
  if (!user) return account.requireLogin(() => void enter(code))
  const token = ++attempt
  resetTouch()
  clearWarmFilm()
  if (prologue.open) prologue.close('cancelled')
  chapters = undefined
  clearTimeout(winTimer)
  $('memory')?.remove()
  growthTab = 0
  closePanel()
  game?.dispose()
  game = undefined
  connection?.close()
  connection = undefined
  $('home').hidden = $('hud').hidden = true
  $('loading').hidden = false
  canvas.hidden = false
  $('loading').querySelector('span')!.textContent = retry ? '重新连接' : '云深山起'
  if (!retry) capture()
  const lib = import('./game.ts')
  let waiting = true
  const timeout = window.setTimeout(() => {
    if (token === attempt && waiting) failed('连接超时，请检查游戏服务')
  }, 18000)
  const receive = async (m: GameEvent) => {
    if (token !== attempt) return
    if (m.t === 'error') {
      failed(m.message)
      return
    }
    if (m.t === 'welcome') {
      waiting = false
      clearTimeout(timeout)
      if (m.terrain.length !== W * H * D) {
        failed('山体尺寸不匹配，请重启房间服务并刷新页面。')
        return
      }
      if (!m.bag?.progress) {
        failed('房间服务仍是旧版，请重启服务并刷新页面。')
        return
      }
      const { Game } = await lib
      if (token !== attempt) return
      const g = (game = new Game(m, prefs, (input) => connection?.send(input), toast, victory))
      code = m.code
      for (const queued of queue) void receive(queued)
      queue.length = 0
      await g.ready
      if (token !== attempt) return
      if (import.meta.env.LOCAL_GAME && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
        const { GMPanel } = await import('./gm/panel.ts')
        if (token !== attempt) return
        g.gm = new GMPanel(g, (html) => openPanel('gm', 'GM 调试', html, true), resume)
      }
      entered = true
      $('loading').hidden = true
      const log = (chapters = new Chapters(user.id, code, g.state.projects?.round ?? 1))
      g.onExplore = () => {
        if (reducedMotion.matches || document.hidden || panel.open || g.cutsAt || g.state.dug === g.state.total) return
        const film = log.next(g.state, g.walker.p)
        if (film >= 0) playChapter(film)
        else {
          const upcoming = log.next(g.state, g.walker.p, 20)
          if (upcoming >= 0) warmFilm('/chapters/' + upcoming)
        }
      }
      if (!g.cutsAt) g.start()
      if (retry) toast('已重新连接')
      const url = new URL(location.href)
      url.searchParams.set('room', code)
      history.replaceState(null, '', url)
      return
    }
    if (!game) {
      queue.push(m)
      return
    }
    if (m.t === 'station') {
      // Only an acknowledged E interaction opens a station. Ignore late replies.
      if (screen === m.id) return
      if (game.pendingStation !== m.id || !game.playing || panel.open || stationInReach(game.walker.p) !== m.id) {
        game.send({ t: 'leaveStation' })
        return
      }
      selectedTool = -1
      const station = stations.find(s => s.id === m.id)!
      openPanel(m.id, station.name, stationView(m.id, game.bag.progress), true)
    } else if (m.t === 'bag' || m.t === 'loot') {
      game.inventory(m)
      if (import.meta.env.LOCAL_GAME && m.t === 'bag') game.gm?.afterBag()
      if (screen === 'bag' && m.t === 'bag') inventory(selectedItem)
      if (screen === 'book' && m.t === 'bag') book()
      if (isStation(screen) && m.t === 'bag') refreshStation()
    } else if (m.t === 'pong') game.pong(m.sent, m.now)
    else if (m.t === 'players') game.syncFriends(m.players)
    else if (m.t === 'state' || m.t === 'patch') {
      const prev = game.state
      game.patch(m)
      chapters?.change(prev, m.state, game.walker.p, m.t === 'patch' && m.by === game.id)
      if (screen === 'book') {
        const changed = prev.ruins.solved.some((v, i) => v !== m.state.ruins.solved[i]) ||
          prev.ruins.displaced.some((v, i) => v !== m.state.ruins.displaced[i]) ||
          prev.projects?.learned.some((v, i) => v !== m.state.projects?.learned[i])
        if (changed || (growthTab === 1 && prev.projects?.done.some((v, i) => v !== m.state.projects?.done[i])))
          book()
        else if (growthTab === 1 && prev.dug !== m.state.dug) updateChronicle(content, m.state)
      }
      if (screen === 'pause' && game.state.dug === game.state.total && !$('content').querySelector('[data-do=nextMountain]') && game.canManage) pause()
    }
    if (import.meta.env.LOCAL_GAME && screen === 'gm' && (m.t === 'bag' || 'state' in m)) game.gm?.sync()
  }
  const queue: GameEvent[] = []
  connection = connect(
    code,
    user.id,
    (m) => {
      receive(m).catch((err) => {
        console.error(err)
        if (token === attempt) failed('无法载入三维场景，请确认浏览器已启用 WebGL 2。')
      })
    },
    async (closeCode) => {
      clearTimeout(timeout)
      if (token !== attempt) return
      if (closeCode === 4003) return expired()
      if (closeCode === 1006 && waiting) {
        try {
          await account.restore()
          if (token !== attempt) return
          if (profile()?.id !== user.id) return expired()
        } catch {
          if (token !== attempt) return
        }
      }
      if (closeCode === 4002) return void enter(code)
      if (!code || retry >= 3) return failed('房间服务暂时无法连接')
      clearTimeout(winTimer)
      $('memory')?.remove()
      if (prologue.open) prologue.close('cancelled')
      chapters = undefined
      game?.stop()
      resetTouch()
      window.setTimeout(
        () => {
          if (token === attempt) void enter(code, retry + 1)
        },
        650 + retry * 800,
      )
    },
  )
}
async function copy() {
  if (!game) return
  const url = new URL(location.href)
  url.searchParams.set('room', game.code)
  try {
    await navigator.clipboard.writeText(url.href)
    toast('已复制邀请链接')
  } catch {
    const input = document.createElement('input')
    input.readOnly = true
    input.value = url.href
    content.append(input)
    input.select()
    if (document.execCommand('copy')) {
      input.remove()
      toast('已复制邀请链接')
    }
  }
}
document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement)?.closest<HTMLButtonElement>('button[data-do]')
  if (!b) return
  sound.unlock()
  sound.tone(392, 0.26, 0.075)
  const action = b.dataset.do
  if (b.closest('#hud') && !game?.playing) return
  switch (action) {
    case 'pause':
      pause()
      break
    case 'light':
      game?.input('KeyF')
      break
    case 'useQuick':
      game?.input('Digit' + b.dataset.slot)
      break
    case 'account':
      account.settings()
      break
    case 'ranking':
      account.requireLogin(() => void leaderboard(openPanel))
      break
    case 'prologue':
    case 'new': {
      const starting = action === 'new'
      showPrologue(starting, () => {
        if (starting) void enter()
      }, () => {
        if (!starting) toast('暂时无法播放开场剧情')
      })
      break
    }
    case 'load':
      void enter(b.dataset.code)
      break
    case 'continue':
      showSaves()
      break
    case 'join':
      account.requireLogin(() => join())
      break
    case 'settings':
      settings()
      break
    case 'keys':
      keys()
      break
    case 'back':
      back()
      break
    case 'home':
      home()
      break
    case 'play':
      resume()
      break
    case 'camp':
      game?.camp()
      resume()
      break
    case 'bag':
      inventory()
      break
    case 'selectItem':
      if (isItem(b.dataset.item)) inventory(b.dataset.item)
      break
    case 'useItem':
      useSelected()
      break
    case 'quickSlot':
    case 'equipSlot':
      bindSlot(action === 'equipSlot', Number(b.dataset.slot))
      break
    case 'book':
      book()
      break
    case 'growthTab':
      book(Number(b.dataset.tab))
      break
    case 'inspectTool':
      if (screen !== 'rack') break
      selectedTool = Number(b.dataset.tool)
      refreshStation()
      break
    case 'equipTool': {
      const tool = Number(b.dataset.tool)
      if (!game || screen !== 'rack' || stationInReach(game.walker.p) !== 'rack' ||
          !unlocked(game.bag.progress, tool)) break
      // A previous click may still be in flight. Only the server can discard a duplicate.
      game.send({ t: 'equipTool', tool })
      const inspecting = selectedTool !== -1
      selectedTool = -1
      if (inspecting && game.bag.progress.tool === tool) refreshStation()
      break
    }
    case 'skillForm': {
      const skill = b.dataset.skill as SkillId
      if (skillIds.includes(skill)) game?.send({ t: 'skillForm', skill, form: Number(b.dataset.form) })
      break
    }
    case 'chooseItem':
      if (isItem(b.dataset.item)) game?.send({ t: 'chooseItem', item: b.dataset.item })
      break
    case 'chapter':
      playChapter(Number(b.dataset.film), true)
      break
    case 'trackProject':
      if (game) {
        const site = Number(b.dataset.site)
        game.tracked = game.tracked === site ? -1 : site
        book()
        if (game.tracked === site) playChapter(2 * site)
      }
      break
    case 'review':
      void review()
      break
    case 'finale':
      if (screen === 'victory' || screen === 'review') finale()
      break
    case 'nextMountain':
      void nextRound(b)
      break
    case 'stamina':
    case 'speed':
    case 'forge':
      if (game && screen === 'forge' && stationInReach(game.walker.p) === 'forge' &&
          canUpgrade(game.bag.progress, action))
        game.send({ t: 'upgrade', kind: action })
      break
    case 'copy':
      void copy()
      break
    case 'mute':
      prefs.volume = prefs.volume ? 0 : 52
      persist()
      break
    case 'fullscreen':
      void (
        document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
      ).catch(() => toast('浏览器未允许全屏'))
      break
  }
})
panel.addEventListener('cancel', (e) => {
  e.preventDefault()
  back()
})
window.addEventListener('keydown', (e) => {
  if (prologue.open) return
  if (
    import.meta.env.LOCAL_GAME && game?.gm && e.code === 'Backquote' &&
    !e.isComposing && !e.metaKey && !e.ctrlKey && !e.altKey &&
    (game.playing || screen === 'pause' || screen === 'gm')
  ) {
    e.preventDefault()
    if (!e.repeat) screen === 'gm' ? resume() : game.gm.open()
    return
  }
  if (panel.open) {
    if (
      e.code === 'KeyB' &&
      (screen === 'bag' || screen === 'book' || (import.meta.env.LOCAL_GAME && screen === 'gm'))
    ) {
      e.preventDefault()
      if (!e.repeat) screen === 'bag' ? resume() : inventory()
    } else if (
      screen === 'bag' &&
      /^Digit[123]$/.test(e.code) &&
      selectedItem &&
      items[selectedItem].kind !== 'relic'
    ) {
      e.preventDefault()
      if (!e.repeat) bindSlot(false, Number(e.code.at(-1)) - 1)
    } else if ((screen === 'book' || isStation(screen)) && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
      // Tab closes the book. Keep the actions reachable from the keyboard.
      const buttons = Array.from(content.querySelectorAll<HTMLButtonElement>('.growth button:enabled'))
      const current = buttons.findIndex((b) => b === document.activeElement)
      if (buttons.length) {
        e.preventDefault()
        buttons[(current + (e.code === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length].focus()
      }
    } else if (e.code === 'Tab' && screen === 'book' && !e.shiftKey) {
      e.preventDefault()
      if (!e.repeat) resume()
    }
    return
  }
  if (!$('home').hidden) {
    if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
      e.preventDefault()
      const indices = nav.map((n, i) => (n.hidden ? -1 : i)).filter((i) => i >= 0)
      const i =
        (indices.indexOf(tabIndex) + (e.code === 'ArrowUp' ? -1 : 1) + indices.length) % indices.length
      nav[indices[i]].focus()
    } else if (e.code === 'Enter' && document.activeElement === document.body) nav[tabIndex].click()
    return
  }
  if (!game?.playing) return
  if (e.code === 'Escape') {
    e.preventDefault()
    pause()
    return
  }
  if (e.code === 'KeyB') {
    e.preventDefault()
    if (!e.repeat) inventory()
    return
  }
  if (e.code === 'Tab') {
    e.preventDefault()
    if (!e.repeat) book()
    return
  }
  if (!e.repeat) game.input(e.code)
})
window.addEventListener('keyup', (e) => {
  game?.walker.keys.delete(e.code)
  if (game?.playing) game.skills.release(e.code)
})
window.addEventListener('blur', () => {
  if (game?.playing) pause()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game?.playing) pause()
})
window.addEventListener('resize', () => game?.resize())
canvas.addEventListener('mousedown', (e) => {
  if (!game?.playing) return
  if (document.pointerLockElement !== canvas) capture()
  sound.unlock()
  if (e.button === 1) {
    drag = true
    return
  }
  if (e.button === 2 && game.skills.cancel()) return
  if (e.button === 0) game.left = true
  if (e.button === 2) game.right = true
  game.dig(e.button === 2)
})
window.addEventListener('mouseup', (e) => {
  drag = false
  if (!game) return
  if (e.button === 0) game.left = false
  if (e.button === 2) game.right = false
})
document.addEventListener('mousemove', (e) => {
  if (game?.playing && (document.pointerLockElement === canvas || drag)) game.look(e.movementX, e.movementY)
})
document.addEventListener('pointerlockerror', () => {
  lockIntent = false
})
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && entered && lockIntent && game?.playing) pause()
})
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault()
  if (game) failed('图形设备已断开，请刷新后继续游戏')
})
window.addEventListener('pagehide', () => {
  connection?.close()
})
const invite = new URLSearchParams(location.search).get('room')
function expired() {
  if (!profile()) return
  account.clear()
  home()
  if (adminPage()) openAdmin()
  else account.settings()
  toast('登录已失效，请重新登录')
}
window.addEventListener('yugong:expired', expired)
window.addEventListener('yugong:session-change', () => {
  account.clear()
  home()
  void account.restore().then(() => {
    if (adminPage()) openAdmin()
  }).catch((err: Error) => toast(err.message))
})
if (adminPage()) openPanel('admin', '管理后台', '')
void account.restore().then(() => {
  if (adminPage()) return openAdmin()
  if (invite && /^[0-9a-zA-Z]{6}$/.test(invite) && !panel.open && !prologue.open && !$('home').hidden)
    account.requireLogin(() => join(invite))
}).catch((err: Error) => toast(err.message))
