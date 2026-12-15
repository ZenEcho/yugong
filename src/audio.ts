import type { SkillEffect } from '../shared/skills.ts'
// All sounds are synthesized locally. A single context continues through menu transitions.
class Soundscape {
  ctx?: AudioContext
  gain?: GainNode
  wind?: BiquadFilterNode
  private water?: GainNode
  air?: AudioBuffer
  volume = 0.6
  private chimeAt = 0
  unlock() {
    if (!window.AudioContext) return
    if (!this.ctx) {
      const c = (this.ctx = new AudioContext())
      this.gain = c.createGain()
      this.gain.connect(c.destination)
      this.gain.gain.value = this.volume
      this.air = c.createBuffer(1, c.sampleRate * 3, c.sampleRate)
      const data = this.air.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
      const source = c.createBufferSource(),
        gain = c.createGain()
      source.buffer = this.air
      source.loop = true
      this.wind = c.createBiquadFilter()
      this.wind.frequency.value = 380
      gain.gain.value = 0.15
      source.connect(this.wind).connect(gain).connect(this.gain)
      // The mill can fall silent without changing the valley wind.
      const current = c.createBiquadFilter()
      current.type = 'bandpass'
      current.frequency.value = 1050
      current.Q.value = 0.8
      this.water = c.createGain()
      this.water.gain.value = 0
      source.connect(current).connect(this.water).connect(this.gain)
      source.start()
    }
    void this.ctx.resume()
  }
  set(v: number) {
    this.volume = v
    if (this.ctx) this.gain?.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03)
  }
  tone(f: number, duration: number, power: number, at = 0, end = f) {
    const c = this.ctx
    if (!c || !this.gain) return
    const osc = c.createOscillator(),
      g = c.createGain(),
      t = c.currentTime + at
    osc.frequency.value = f
    osc.frequency.exponentialRampToValueAtTime(end, t + duration)
    g.gain.setValueAtTime(0.00001, t)
    g.gain.exponentialRampToValueAtTime(power, t + 0.012)
    g.gain.exponentialRampToValueAtTime(0.00001, t + duration)
    osc.connect(g).connect(this.gain)
    osc.start(t)
    osc.stop(t + duration)
  }
  noise(pitch: number, duration: number, power: number, at = 0) {
    const c = this.ctx
    if (!c || !this.air || !this.gain) return
    const n = c.createBufferSource(),
      f = c.createBiquadFilter(),
      g = c.createGain(),
      t = c.currentTime + at
    n.buffer = this.air
    f.frequency.value = pitch
    g.gain.setValueAtTime(power, t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration)
    n.connect(f).connect(g).connect(this.gain)
    n.start(t, Math.random())
    n.stop(t + duration)
  }
  setWater(level: number) {
    if (!this.water || !this.ctx) return
    this.water.gain.setTargetAtTime(level * 0.14, this.ctx.currentTime, 0.035)
  }
  ambient(t: number, dark: number, water: number) {
    if (!this.wind || !this.ctx) return
    this.setWater(water)
    this.wind.frequency.setTargetAtTime(
      240 + 180 * (1 - dark) + 180 * Math.sin(t * 0.44),
      this.ctx.currentTime,
      0.35,
    )
    if (t < this.chimeAt) return
    this.chimeAt = t + 4 + Math.random() * 6
    if (dark < 0.5 && Math.random() > 0.5) {
      this.tone(1820, 0.19, 0.026, 0, 2800)
      this.tone(2200, 0.24, 0.021, 0.24, 1680)
    } else {
      const f = [196, 220, 293.66, 329.63, 392][Math.floor(Math.random() * 5)]
      this.tone(f, 3, 0.04)
      this.tone(f * 2.01, 2, 0.014)
    }
  }
  project(index: number) {
    const district = Math.floor(index / 3)
    const note = [392, 494, 587][index % 3]
    if (district === 0) {
      this.noise(880, 1.8, 0.22)
      for (let k = 0; k < 5; k++) this.tone(note + k * 54, 0.22, 0.052, k * 0.12, 1.7 * note)
    } else if (district === 1) {
      this.tone(note / 2, 3, 0.27)
      this.tone(note * 1.01, 2, 0.1, 0.02)
      this.tone(note * 1.51, 1.8, 0.09, 0.16)
    } else {
      this.noise(142, 1.5, 0.52)
      this.tone(135, 1.1, 0.31, 0, 42)
      this.tone(note, 1.6, 0.16, 0.23)
      this.tone(note * 1.5, 1.7, 0.11, 0.35)
    }
  }
  impact(material: number, distance = 0, tool = 0) {
    const v = 1 / (1 + distance * 0.22)
    const family = tool % 6
    const pitch = (1 - 0.045 * Math.floor(tool / 6)) * (0.96 + Math.random() * 0.08)
    const weight = [1, 1.27, 1.12, 0.91, 0.79, 0.55][family] * pitch
    this.tone((material === 1 ? 127 : 263) * weight, 0.26, 0.28 * v, 0, 42)
    this.noise((material === 1 ? 980 : 2500) * weight, 0.3, 0.57 * v)
    if (material > 1) this.tone(720 * weight, 0.32, 0.08 * v)
    if (family === 1) this.tone(1270 * pitch, 0.27, 0.048 * v)
    if (family === 2) {
      for (let i = 1; i < 4; i++) this.noise(1380 + i * 220, 0.093, v * 0.21, i * 0.036)
    }
    if (family === 3) this.noise(660, 0.23, 0.35 * v, 0.098)
    if (family === 4) {
      this.tone(156 * pitch, 0.29, 0.11 * v, 0, 427)
      for (let i = 1; i < 5; i++) this.noise(1240, 0.05, v * 0.26, i * 0.029)
    }
    if (family === 5) this.tone(92 * pitch, 0.47, v * 0.28, 0.021, 36)
    for (let j = 0; j < 3; j++)
      this.tone(260 + Math.random() * 480, 0.12, 0.034 * v, 0.035 + Math.random() * 0.21, 100)
  }
  skill(kind: SkillEffect['kind'], distance: number) {
    const v = 1 / (1 + distance * 0.12)
    if (kind === 'echo') {
      this.tone(494, 0.6, 0.09 * v)
      this.tone(740, 0.8, 0.045 * v, 0.065)
      this.noise(465, 0.38, 0.43 * v)
      return
    }
    if (kind === 'palm') {
      this.tone(98, 2.4, v * 0.42, 0, 35)
      this.tone(146, 1.4, v * 0.21, 0, 73)
      this.noise(560, 0.48, v * 0.58)
      this.tone(180, 0.68, v * 0.6, 0.2, 33)
      this.noise(170, 2.5, v, 0.19)
      for (let i = 0; i < 7; i++) this.noise(1130 - 105 * i, 0.53, v * 0.23, 0.22 + i * 0.099)
      return
    }
    if (kind === 'wide') {
      this.tone(218, 1.35, 0.42 * v, 0, 49)
      this.tone(330, 0.9, 0.2 * v, 0.04, 82)
    }
    const tide = kind === 'tide'
    if (!tide) {
      this.noise(800, 0.54, v * 0.6)
      this.tone(163, 0.5, v * 0.18, 0, 790)
    }
    for (let i = 0; i < 3; i++) {
      const delay = i * (tide ? 0.15 : 0.085)
      this.tone(tide ? 192 + i * 92 : 213, 0.32, v * 0.24, delay, 52)
      this.noise(tide ? 780 + i * 220 : 2100, 0.32, v * 0.4, delay)
    }
  }
  step() {
    this.noise(710, 0.19, 0.27)
    this.tone(92, 0.14, 0.1, 0, 55)
  }
  win() {
    ;[294, 440, 587, 659, 880, 1175].forEach((f, i) => this.tone(f, 2, 0.12, i * 0.13))
  }
}
export const sound = new Soundscape()
