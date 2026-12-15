import { sound } from './audio.ts'
import { filmSource, network } from './film-source.ts'
import './prologue.css'

export const prologue = document.querySelector<HTMLDialogElement>('#prologue')!
const video = prologue.querySelector('video')!
const play = prologue.querySelector<HTMLButtonElement>('#filmPlay')!
const audio = prologue.querySelector<HTMLButtonElement>('#filmSound')!
const watched = 'yugong:prologue:1'
let primed = ''
let showing = false
let slowUntil = 0
const source = (path: string) => performance.now() < slowUntil ? '/lite' + path + '.mp4' : filmSource(path)

// Reuse the same video element so playback can continue an in-flight range request.
export function warmFilm(path: string) {
  if (showing || primed === path || document.hidden || network()?.saveData) return
  primed = path
  video.preload = 'auto'
  video.src = source(path)
}

export function clearWarmFilm() {
  if (!primed) return
  primed = ''
  video.removeAttribute('src')
  video.load()
}

let seen = false
try {
  seen = localStorage.getItem(watched) === '1'
} catch {}

function label(button: HTMLButtonElement, value: string) {
  button.title = value
  button.setAttribute('aria-label', value)
}

export function showPrologue(starting: boolean, done: () => void, unavailable: () => void) {
  if (starting && (seen || matchMedia('(prefers-reduced-motion: reduce)').matches)) return done()
  showFilm('/prologue', '序章', '第一块石头', result => {
    if (result === 'error') unavailable()
    else if (starting || result === 'ended') {
      seen = true
      try { localStorage.setItem(watched, '1') } catch {}
    }
    done()
  })
}

export function showFilm(path: string, chapter: string, title: string, done: (result: string) => void) {
  // The native close event runs on the next frame. Let it release the previous source first.
  if (showing) return
  showing = true
  const reuse = primed === path && !video.error
  primed = ''
  prologue.setAttribute('aria-label', '愚公移山 · ' + chapter)
  video.setAttribute('aria-label', title)

  const events = new AbortController()
  const { signal } = events
  const volume = sound.volume
  // Keep the menu wind out of the film mix. The film's mute button is local to this screening.
  sound.set(0)
  video.volume = volume || 0.52
  video.muted = !volume
  const updateSound = () => {
    audio.querySelector('use')!.setAttribute('href', video.muted ? '#mute' : '#sound')
    label(audio, video.muted ? '开启声音' : '静音')
  }
  updateSound()
  audio.addEventListener('click', () => {
    video.muted = !video.muted
    updateSound()
  }, { signal })

  let hide = 0, timeout = 0, generation = 0
  let waitingSince = 0, lastResume = 0, waited = 0
  const lite = '/lite' + path + '.mp4'
  let current = reuse ? video.getAttribute('src')! : source(path)
  const controls = () => {
    clearTimeout(hide)
    prologue.classList.remove('quiet')
    if (!video.paused && !timeout)
      hide = window.setTimeout(() => prologue.classList.add('quiet'), 2600)
  }
  const ready = () => {
    if (timeout) {
      lastResume = performance.now()
      waited += lastResume - waitingSince
    }
    clearTimeout(timeout)
    timeout = 0
    prologue.classList.remove('buffering')
  }
  const recover = () => {
    if (signal.aborted || !prologue.open) return
    ready()
    slowUntil = performance.now() + 120_000
    if (current === lite) return prologue.close('error')
    const position = video.currentTime
    waited = 0
    current = lite
    video.src = lite
    // Seek the replacement stream to the point where the original stalled.
    if (position > 0) video.currentTime = position
    if (!document.hidden) resume()
  }
  const buffering = () => {
    if (timeout || video.paused || document.hidden) return
    // Short, repeated stalls cost as much as a single long wait. Reset after smooth playback.
    waitingSince = performance.now()
    if (waitingSince - lastResume > 8000) waited = 0
    timeout = window.setTimeout(recover, (current === lite ? 4000 : 1800) - waited)
    prologue.classList.add('buffering')
    controls()
  }
  const state = () => {
    ready()
    prologue.classList.toggle('paused', video.paused)
    label(play, video.paused ? '继续播放' : '暂停')
    controls()
  }
  const resume = () => {
    const attempt = ++generation
    video.play().catch((error: DOMException) => {
      if (signal.aborted || attempt !== generation || error.name === 'AbortError') return
      if (error.name === 'NotAllowedError') state()
      else if (!video.error) recover()
    })
    buffering()
  }
  const toggle = () => video.paused ? resume() : video.pause()
  play.addEventListener('click', toggle, { signal })
  video.addEventListener('click', toggle, { signal })
  video.addEventListener('playing', state, { signal })
  video.addEventListener('pause', () => { if (video.paused) state() }, { signal })
  video.addEventListener('waiting', buffering, { signal })
  video.addEventListener('error', recover, { signal })
  video.addEventListener('ended', () => prologue.close('ended'), { signal })
  prologue.addEventListener('pointermove', controls, { signal })
  prologue.addEventListener('keydown', controls, { signal })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) video.pause()
  }, { signal })
  prologue.addEventListener('close', () => {
    events.abort()
    ready()
    showing = false
    clearTimeout(hide)
    video.pause()
    video.removeAttribute('src')
    video.removeAttribute('poster')
    video.preload = 'none'
    video.replaceChildren()
    video.load()
    sound.set(volume)
    const result = prologue.returnValue
    prologue.returnValue = ''
    if (result !== 'cancelled') done(result)
  }, { once: true })

  prologue.classList.remove('quiet', 'paused')
  prologue.returnValue = ''
  prologue.showModal()
  video.poster = path + '.jpg'
  if (!reuse) video.src = current
  const track = document.createElement('track')
  track.kind = 'captions'
  track.srclang = 'zh-CN'
  track.label = '中文（含音效）'
  track.src = path + '.vtt'
  video.append(track)
  // A teammate can finish the mountain while this tab is in the background.
  if (document.hidden) state()
  else resume()
}
