import { camp, positionMax, positionMin, stationBlocked } from '../shared/world.ts'
import { active, effects, type Bag } from '../shared/items.ts'
import { get, originalHeight, pathBed, pathGrade, type Vec } from '../shared/terrain.ts'
import type { Ladder, Relics } from './ruins.ts'
import type { Forest } from './forest.ts'
import { sound } from './audio.ts'
import { staminaLimit, staminaRecovery } from '../shared/tools.ts'
import { radius as r, height, corners, inRock, rockFloor, slopeAt } from '../shared/footing.ts'

export class Walker {
  a: Uint8Array
  relics: Relics
  private forest?: Forest
  keys = new Set<string>()
  stick?: { forward: number; right: number; sprint: boolean }
  jumpQueued = false
  x = camp[0]
  y = camp[1]
  z = camp[2]
  yaw = 0
  pitch = 0.38
  vy = 0
  ground = true
  private recovery = staminaRecovery(0)
  maxStamina = staminaLimit(0)
  stamina = this.maxStamina
  exhausted = false
  private restDelay = 0
  private ladder?: Ladder
  climbing = false
  gait = 0
  walk = 0
  lift = 0
  checkpoint: Vec = [...camp]
  stable = 0
  private jumped = false
  private airJumped = false
  constructor(a: Uint8Array, relics: Relics, forest?: Forest) {
    this.a = a
    this.relics = relics
    this.forest = forest
  }
  setStaminaLevel(level: number) {
    const limit = staminaLimit(level)
    if (limit === this.maxStamina) return
    this.stamina = Math.max(0, this.stamina + limit - this.maxStamina)
    this.maxStamina = limit
    this.recovery = staminaRecovery(level)
  }
  private exert(dt: number, rate: number) {
    if (rate) {
      this.restDelay = 0.7
      this.stamina -= dt * rate
      if (this.stamina <= 0.00001) {
        this.stamina = 0
        this.exhausted = true
      }
      return
    }
    this.restDelay -= dt
    if (this.restDelay > 0 || (!this.ground && !this.onLadder)) return
    this.stamina = Math.min(this.maxStamina, this.stamina + dt * this.recovery)
    if (this.stamina >= 25) this.exhausted = false
  }
  get p(): Vec {
    return [this.x, this.y, this.z]
  }
  set p(v: Vec) {
    ;[this.x, this.y, this.z] = v
    this.vy = this.lift = this.stable = 0
    this.airJumped = false
    this.ladder = undefined
    this.jumped = this.climbing = false
    this.ground = this.standing(...v)
  }
  blocked(x: number, y: number, z: number) {
    return (
      stationBlocked(x, y, z, r) ||
      inRock(this.a, x, y, z) ||
      this.relics.blocked(x, y, z, r, height) ||
      !!this.forest?.blocked(x, y, z, r, height)
    )
  }
  eye(bob: number): Vec {
    // A late collapse or a newly restored room can invalidate the last pose.
    if (this.blocked(this.x, this.y, this.z)) this.safe()
    const desired = this.y + Math.max(1.1, 1.61 + this.lift) + 0.022 * bob * Math.sin(this.gait * 2)
    let eye = Math.min(this.y + 1.64, desired)
    // The worker bounds rock protrusions to 11 cm. Keep a 26 cm buffer
    // overhead too, leaving 15 cm for the full near plane at any look angle.
    const ceiling = Math.floor(this.y + height) + 1
    if (eye + r > ceiling) {
      for (const [dx, dz] of corners) {
        if (get(this.a, this.x + dx, ceiling, this.z + dz)) {
          eye = ceiling - r
          break
        }
      }
    }
    return [this.x, eye, this.z]
  }
  private standing(x: number, y: number, z: number) {
    return !this.blocked(x, y, z) && Math.abs(this.floor(x, y, z) - y) < 0.01
  }
  safe() {
    if (!this.blocked(...this.p)) return
    const slope = slopeAt(this.a, ...this.p)
    if (Math.abs(slope - this.y) < 1 && this.standing(this.x, slope, this.z)) {
      this.p = [this.x, slope, this.z]
      return
    }
    // If rubble only covered our feet, step onto it before moving sideways.
    for (let h = 1; h <= 2; h++) {
      const y = Math.floor(this.y) + h
      if (this.standing(this.x, y, this.z)) {
        this.p = [this.x, y, this.z]
        return
      }
    }
    for (let d = 1; d < 9; d++)
      for (let j = 0; j < 16; j++) {
        const x = this.x + Math.cos(j * 0.392699) * d,
          z = this.z + Math.sin(j * 0.392699) * d
        for (let h = 0; h <= 2 * d; h++) {
          const y = Math.floor(this.y) + (h % 2 ? -(h + 1) / 2 : h / 2)
          if (y >= 0 && this.standing(x, y, z)) {
            this.p = [x, y, z]
            return
          }
        }
      }
    this.recover()
  }
  recover() {
    this.p = this.standing(...this.checkpoint) ? this.checkpoint : [...camp]
  }
  floor(x: number, y: number, z: number) {
    return Math.max(rockFloor(this.a, x, y, z), this.relics.floor(x, y, z))
  }
  move(x: number, z: number) {
    if (x < positionMin[0] || z < positionMin[2] || x > positionMax[0] || z > positionMax[2]) return
    if (stationBlocked(x, this.y, z, r) || this.forest?.blocked(x, this.y, z, r, height)) return
    // Follow the same surface as the renderer in both directions. Keep
    // gravity in charge when crossing a broken tread or leaving a ledge.
    if (this.ground) {
      const slope = slopeAt(this.a, x, this.y, z)
      if (Math.abs(slope - this.y) <= 0.38 && !this.blocked(x, slope, z)) {
        this.x = x
        this.z = z
        this.y = slope
        return
      }
    }
    const rock = inRock(this.a, x, this.y, z)
    if (rock || this.relics.blocked(x, this.y, z, r, height)) {
      if (!this.ground) return
      // Preserve full voxel steps cut into tunnels (including the stair
      // tool). Uncut rock faces require a jump or a deliberate grip.
      const tread = this.relics.floor(x, this.y + 0.05, z)
      const up = rock ? Math.max(Math.floor(this.y + 0.002) + 1, tread) : tread
      const cut =
        rock &&
        up - this.y > 0.38 &&
        corners.some(([dx, dz]) => get(this.a, x + dx, up - 1, z + dz) && originalHeight(x + dx, z + dz) > up)
      if (
        up <= this.y ||
        up - this.y > (cut ? 1.01 : 0.38) ||
        this.blocked(x, up, z) ||
        this.blocked(this.x, up, this.z)
      )
        return
      this.lift -= up - this.y
      this.y = up
    }
    this.x = x
    this.z = z
  }
  // If one shoulder catches the lip of a narrow tunnel, slide over by on the
  // current floor. The next forward step still goes through normal headroom,
  // tread and clearance checks. Never steer a stationary player.
  private easeIntoGap(dx: number, dz: number) {
    const alongZ = Math.abs(dz) > Math.abs(dx)
    const axis = alongZ ? this.x : this.z
    const edge = Math.round(axis)
    if (Math.abs(axis - edge) > r + 0.025) return
    const forward = Math.sign(alongZ ? dz : dx) * 0.51
    const lateral = alongZ ? dx : dz
    const favour = Math.sign(lateral || axis - edge) || 1
    for (const sign of [favour, -favour]) {
      const shift = edge + sign * (r + 0.047) - axis
      if (Math.abs(shift) > 0.337) continue
      const tx = alongZ ? axis + shift : this.x + forward
      const tz = alongZ ? this.z + forward : axis + shift
      const stepUp = Math.floor(this.y + 0.002) + 1
      if (
        !this.standing(tx, this.y, tz) &&
        !(this.standing(tx, stepUp, tz) && !this.blocked(this.x, stepUp, this.z))
      )
        continue
      const step = sign * Math.min(Math.abs(shift), Math.hypot(dx, dz) * 0.56)
      const nx = alongZ ? this.x + step : this.x,
        nz = alongZ ? this.z : this.z + step
      if (this.standing(nx, this.y, nz)) this.move(nx, nz)
      return
    }
  }
  wall() {
    const dx = -Math.sin(this.yaw),
      dz = -Math.cos(this.yaw)
    const x = this.x + dx * 0.73,
      z = this.z + dz * 0.73
    if (pathBed(this.a, x, z) && Math.abs(pathGrade(x, z) - this.y) < 0.75) return false
    for (let y = 0.1; y <= 1.8; y += 0.75) if (get(this.a, x, this.y + y, z)) return true
    return false
  }
  get onLadder() {
    return !!this.ladder
  }
  private stepLadder(dt: number, forward: number, climb: number) {
    if (this.ladder && !this.ladder.part.visible) {
      this.ladder = undefined
      this.vy = 0
    }
    if (!this.ladder) {
      if (!forward) return false
      const d = this.relics.ladderAt(...this.p)
      if (!d || Math.sin(this.yaw) * d.u + Math.cos(this.yaw) * d.v < 0.45) return false
      // Walk into the rungs from below, or back up to the lip from above.
      if (forward > 0 ? this.y >= d.top - 0.001 : this.y <= d.bottom) return false
      this.ladder = d
    }
    const d = this.ladder
    const down = forward < 0
    const atTop = this.y >= d.top - 0.001
    const speed = (down ? 4.8 : 5.5) * climb
    // Centre on the front of the rungs. Cross the sill only with both feet
    // at deck height, and finish stepping onto the landing even if W is released.
    const offset = atTop && !down ? -0.95 : 0.56
    const dx = d.x + offset * d.u - this.x,
      dz = d.z + offset * d.v - this.z
    const distance = Math.hypot(dx, dz)
    const t = distance ? Math.min(1, (dt * 5.5) / distance) : 1
    const x = this.x + t * dx,
      z = this.z + t * dz
    const vertical = !atTop || (down && t === 1)
    const y = vertical ? Math.min(d.top, Math.max(d.bottom, this.y + forward * speed * dt)) : d.top
    if (this.blocked(x, y, z)) {
      this.vy = 0
      this.ladder = undefined
      return false
    }
    this.x = x
    this.z = z
    this.vy = vertical && y !== this.y ? forward * speed : 0
    this.y = y
    this.ground = (atTop && !down && t === 1) || (down && y === d.bottom)
    if (this.ground) {
      this.ladder = undefined
      this.vy = 0
    }
    this.climbing = this.onLadder
    return true
  }
  step(dt: number, bag?: Bag, now = Date.now()) {
    const feather = bag && active(bag, 'feather', now)
    const run = bag && active(bag, 'wind', now) ? 8.2 * effects.windSpeed : 8.2
    const climb = bag && active(bag, 'ape', now) ? effects.apeSpeed : 1
    const k = (code: string) => +this.keys.has(code)
    const forward = k('KeyW') - k('KeyS') || this.stick?.forward || 0,
      right = k('KeyD') - k('KeyA') || this.stick?.right || 0
    // A quick tap can start and end between two frames on a slow device.
    const jump = k('Space') || this.jumpQueued
    this.jumpQueued = false
    const oldX = this.x,
      oldZ = this.z
    if (this.ground) this.airJumped = false
    if (!jump) this.jumped = false
    // An exhausted climber can rest on a rung or back down safely.
    const beforeLadder = this.y
    if (this.stepLadder(dt, this.exhausted ? Math.min(0, forward) : forward, climb)) {
      this.exert(dt, this.y > beforeLadder ? 8 : 0)
      if (jump) this.jumped = true
      this.finishStep(dt, Math.hypot(oldX - this.x, oldZ - this.z))
      return
    }
    const grip = !this.exhausted && !!k('KeyE')
    this.climbing = grip && this.wall()
    if (this.climbing) {
      if (jump) this.jumped = true
      this.vy = climb * (forward < 0 ? -4.8 : 3.55)
    } else if (
      jump &&
      !this.jumped &&
      (this.ground || (bag?.equipped.includes('jade') && !this.airJumped))
    ) {
      if (!this.ground) this.airJumped = true
      this.vy = 7.6
      this.ground = false
      this.jumped = true
    } else this.vy = Math.max(feather && k('Space') ? -effects.glideFall : -34, this.vy - 20 * dt)
    const oldY = this.y
    const h = this.floor(this.x, this.y, this.z)
    const nextY = this.y + this.vy * dt
    if (nextY <= h && this.vy <= 0 && !this.blocked(this.x, h, this.z)) {
      if (this.vy < -24 && !feather) {
        this.recover()
        sound.step()
        return
      }
      if (this.vy < -8) sound.step()
      this.y = h
      this.vy = 0
      this.ground = true
      if (this.y > oldY) this.lift -= this.y - oldY
    } else {
      if (!this.blocked(this.x, nextY, this.z)) {
        this.y = nextY
        this.ground = false
      } else this.vy = 0
    }
    const sprint = !this.exhausted && !this.climbing && (k('ShiftLeft') || k('ShiftRight') || this.stick?.sprint)
    const speed = (sprint ? run : 4.8) / Math.max(1, Math.hypot(forward, right))
    const sn = Math.sin(this.yaw),
      cs = Math.cos(this.yaw)
    const dx = (right * cs - forward * sn) * speed * dt,
      dz = (-right * sn - forward * cs) * speed * dt
    this.move(this.x + dx, this.z)
    this.move(this.x, this.z + dz)
    if (
      forward > 0 &&
      !right &&
      !grip &&
      this.ground &&
      Math.hypot(this.x - oldX, this.z - oldZ) < Math.hypot(dx, dz) * 0.12 &&
      inRock(this.a, oldX + dx, this.y, oldZ + dz)
    )
      this.easeIntoGap(dx, dz)
    const distance = Math.hypot(oldX - this.x, oldZ - this.z)
    this.exert(dt, this.climbing ? 16 : sprint && distance > 0 ? 10 : 0)
    if (this.climbing && this.exhausted) {
      this.climbing = false
      this.vy = 0
    }
    this.finishStep(dt, distance)
  }
  private finishStep(dt: number, length: number) {
    // A horizontal step may have just left a ledge. Never save a checkpoint
    // in mid-air or replace the last safe landing with empty space.
    if (this.ground && length && this.floor(...this.p) < this.y - 0.006) this.ground = false
    const before = this.gait
    this.gait += this.ground ? length * 1.78 : this.climbing && this.vy ? dt * 6 : 0
    this.walk += ((this.ground && length > 0.0002 ? 1 : 0) - this.walk) * Math.min(1, dt * 12)
    if (Math.floor(this.gait / Math.PI) !== Math.floor(before / Math.PI)) sound.step()
    this.lift *= Math.exp(-dt * 15)
    if (this.ground && this.y >= 0) {
      this.stable += dt
      if (this.stable > 0.47 && this.standing(...this.p)) {
        this.checkpoint = this.p
        this.stable = 0
      }
    } else this.stable = 0
  }
}
