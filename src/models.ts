import { forge, glove, reflections, sleeve, streamers, workshop, wrist } from './handcraft.ts'
import { ToolSurface } from './tool-surface.ts'
import * as T from 'three'
import type { Vec } from '../shared/net.ts'

export const colors = ['#f1cc88', '#83e8dd', '#fb906e', '#bfd984', '#cda5ff']
const V = T.Vector3
export { Companion } from './avatar.ts'
export function clearModel(o: T.Object3D) {
  o.removeFromParent()
  o.traverse((obj) => {
    if (obj instanceof T.Mesh || obj instanceof T.Sprite || obj instanceof T.Points) {
      obj.geometry.dispose()
      for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) m.dispose()
    }
  })
}

const up = new V(0, 1, 0)
const endPoint = new V(1.06, -0.68, -0.45)
const direction = new V()
const inverse = new T.Quaternion()
const smooth = T.MathUtils.smoothstep

export class Hands {
  scene = new T.Scene()
  camera = new T.PerspectiveCamera(61, 1, 0.012, 4)
  rig = new T.Group()
  tools = workshop()
  private surfaces = new ToolSurface(this.tools.palette)
  get ready() {
    return this.surfaces.ready
  }
  private hand = glove(this.tools.palette)
  private fallback = reflections()
  private world?: T.Scene
  private rotation = new T.Quaternion()
  item?: T.Group
  arm = sleeve(this.tools.palette)
  ribbons = streamers(this.tools.palette)
  sky = new T.HemisphereLight(0xe5f2ff, 0xc0895b, 1.1)
  key = new T.DirectionalLight(0xffe4bd, 2.7)
  rim = new T.DirectionalLight(0xbfdfff, 1.55)
  fire = new T.PointLight(0xffbd7e, 0, 2.2, 1.85)
  tool = -1
  level = -1
  start = -1
  duration = 0.56
  lastTime = 0
  private ripple = new T.MeshBasicMaterial({ color: 0x72ffed, toneMapped: false })
  private inlay = new T.MeshStandardMaterial({
    color: 0x55ac94, roughness: 0.27, metalness: 0.31, emissive: 0x58f8d4, emissiveIntensity: 0.36,
  })
  private bands = [0, 1, 2].map(i => {
    const band = new T.Mesh<T.TorusGeometry, T.Material>(new T.TorusGeometry(0.019, 0.0018, 6, 24), this.ripple)
    band.rotation.x = Math.PI / 2 + (i % 2 ? -0.12 : 0.12)
    // Keep the third ripple clear of the raised bindings above the grip.
    band.position.y = 0.106 + i * 0.022
    return band
  })
  close = 0
  constructor() {
    this.rim.position.set(2, 3, -4)
    this.fire.position.set(-0.18, 0.07, -0.31)
    this.scene.environment = this.fallback
    this.key.shadow.mapSize.set(1024, 1024)
    Object.assign(this.key.shadow.camera, { left: -0.7, right: 0.7, top: 0.7, bottom: -0.7, near: 0.2, far: 2.8 })
    this.key.shadow.bias = -0.00032
    this.key.shadow.radius = 1.25
    this.rig.add(this.hand, this.ribbons, ...this.bands)
    this.scene.add(this.rig, this.arm, this.sky, this.key, this.key.target, this.rim, this.fire)
  }
  private shadows(root: T.Object3D) {
    root.traverse(o => {
      if (o instanceof T.Mesh && o.material instanceof T.MeshStandardMaterial)
        o.castShadow = o.receiveShadow = this.surfaces.enabled
    })
  }
  private detach(group: T.Group) {
    group.removeFromParent()
    group.traverse(o => {
      if (o instanceof T.Mesh) o.geometry.dispose()
    })
  }
  setUltra(enabled: boolean, world?: T.Scene) {
    this.world = enabled ? world : undefined
    if (this.surfaces.enabled === enabled) return
    this.surfaces.setUltra(enabled)
    this.detach(this.hand)
    this.hand = glove(this.tools.palette, enabled)
    this.detach(this.ribbons)
    this.ribbons = streamers(this.tools.palette, enabled)
    this.rig.add(this.hand, this.ribbons)
    this.detach(this.arm)
    this.arm = sleeve(this.tools.palette, enabled)
    this.scene.add(this.arm)
    for (const band of this.bands) band.material = enabled ? this.inlay : this.ripple
    if (this.item) this.rebuildTool()
    this.shadows(this.scene)
    this.key.castShadow = enabled
    if (!enabled) {
      this.key.shadow.dispose()
      this.key.shadow.map = null
      this.key.target.position.set(0, 0, 0)
      this.scene.environment = this.fallback
      this.scene.environmentRotation.set(0, 0, 0)
      this.sky.position.set(0, 1, 0)
    }
  }
  set(tool: number, level = 0) {
    if (this.tool === tool && this.level === level) return
    this.tool = tool
    this.level = level
    this.rebuildTool()
  }
  private rebuildTool() {
    if (this.item) this.detach(this.item)
    this.item = forge(this.tools.palette, this.tool, this.level, this.surfaces.enabled)
    if (this.surfaces.enabled) this.shadows(this.item)
    this.rig.add(this.item)
  }
  power(combo: number, glow: number, gold: boolean) {
    const edge = this.tools.palette.edge
    edge.emissive.setHex(gold ? 0xffa527 : 0x53ffea)
    edge.emissiveIntensity = glow * (this.surfaces.enabled ? 0.91 : 2.2)
    this.inlay.emissiveIntensity = 0.36 + 0.41 * glow
    this.bands.forEach((band, i) => { band.visible = combo > i })
  }
  swing(t: number, duration: number) {
    this.start = t
    this.duration = Math.min(0.58, duration * 0.92)
  }
  draw(
    renderer: T.WebGLRenderer,
    aspect: number,
    t: number,
    walk: number,
    gait: number,
    distance = Infinity,
    dark = 0,
    lit = true,
    camera?: T.Camera,
    sun?: T.DirectionalLight,
  ) {
    if (this.camera.aspect !== aspect) {
      this.camera.aspect = aspect
      this.camera.updateProjectionMatrix()
    }
    const dt = Math.max(0, Math.min(0.1, t - this.lastTime))
    this.lastTime = t
    this.close += (1 - smooth(distance, 0.32, 1.67) - this.close) * (1 - Math.exp(-dt * 14))
    const tuck = this.close
    const phase = T.MathUtils.clamp((t - this.start) / this.duration, 0, 1)
    const raise = smooth(phase, 0, 0.16) - smooth(phase, 0.16, 0.345)
    const throwOut = smooth(phase, 0.155, 0.375) - smooth(phase, 0.4, 0.94)
    const drag = smooth(phase, 0.36, 0.63) - smooth(phase, 0.64, 1)
    const twist = Math.sin(phase * Math.PI * 2)
    const swing = throwOut * (1 - 0.38 * tuck)
    const drift = Math.sin(t * 1.41)
    // Let the whole grip recede below the reticle on narrow screens.
    const portrait = smooth(1 - aspect, 0, 0.54)
    const x = Math.min(0.432, aspect * 0.268 + 0.125 * portrait)
    this.rig.position.set(
      x * (1 + 0.086 * raise - 0.52 * swing - (0.064 + 0.064 * throwOut) * tuck) + Math.sin(gait) * walk * 0.014,
      -0.299 - 0.132 * portrait +
        0.045 * raise +
        0.077 * swing -
        0.044 * drag -
        (0.115 - 0.125 * throwOut) * tuck +
        0.0038 * drift +
        Math.sin(gait * 2) * walk * 0.011,
      -0.653 - 0.345 * portrait + 0.034 * raise - 0.245 * swing + 0.017 * drag + 0.027 * tuck + Math.sin(t * 1.8) * 0.002,
    )
    this.rig.rotation.set(
      -0.84 +
        0.117 * raise -
        0.278 * swing -
        0.119 * drag -
        (0.19 - 0.075 * throwOut) * tuck +
        Math.sin(gait) * walk * 0.022,
      0.04 - 0.045 * raise + 0.142 * swing - 0.09 * tuck + 0.006 * drift,
      0.152 - 0.074 * raise + 0.201 * swing - 0.081 * drag + 0.085 * tuck + walk * 0.025 * Math.cos(gait),
      'YXZ',
    )
    this.rig.rotateY(-0.03 - 0.24 * twist + 0.59 * tuck)
    if (this.surfaces.enabled) {
      this.rig.position.z -= 0.039
      this.rig.position.y -= 0.014
      this.rig.rotateZ(0.075 - 0.046 * swing)
      this.rig.rotateY(-0.135 * (1 - tuck))
    }
    // Move the whole grip, then solve the sleeve from the resulting wrist.
    // The auger's spindle turns independently of the hand.
    const family = this.tool % 6
    if (family === 1 || family === 5) {
      const weight = family === 5 ? 1.35 : 1
      this.rig.position.y += (0.035 * raise - 0.036 * drag) * weight
      this.rig.rotateX((0.33 * raise - 0.22 * swing) * weight)
      this.rig.rotateY(-0.42 * swing)
    } else if (family === 2) {
      this.rig.position.x += 0.094 * twist
      this.rig.rotateZ(-0.23 * twist)
      this.rig.rotateX(-0.21 * throwOut)
    } else if (family === 3) {
      this.rig.position.y += (this.tool === 9 ? -0.11 : 0.092) * swing
      this.rig.rotateX(0.21 * raise - 0.32 * drag)
    } else if (family === 4 && this.item) {
      this.rig.position.z -= 0.078 * swing
      this.rig.rotateX(-0.18 * swing)
      this.item.rotation.y = (this.tool === 10 ? -1 : 1) * Math.PI * 4 * smooth(phase, 0.09, 0.88)
    }
    this.ribbons.rotation.set(
      -0.18 * raise + 0.26 * drag + 0.056 * Math.sin(3 * t),
      0.11 * Math.sin(2 * t),
      0.19 * raise + 0.36 * throwOut + 0.05 * Math.sin(3.41 * t),
    )
    // The forearm points back at the shoulder while the knuckles stay locked
    // to the shaft. A separate camera keeps the tool clear of the rock surface.
    this.hand.rotation.y = this.surfaces.enabled ? 0.405 + 0.081 * throwOut - 0.046 * drag : 0
    this.arm.position.copy(wrist).applyQuaternion(this.hand.quaternion).applyQuaternion(this.rig.quaternion)
      .add(this.rig.position)
    direction.copy(endPoint).sub(this.arm.position).normalize()
    this.arm.quaternion.setFromUnitVectors(up, direction)
    if (camera && sun) {
      this.key.position
        .copy(sun.position)
        .sub(sun.target.position)
        .applyQuaternion(inverse.copy(camera.quaternion).invert())
        .normalize()
      this.key.color.copy(sun.color)
    } else this.key.position.set(-3, 4, 1)
    const ambient = 1 - 0.865 * dark
    this.sky.intensity = 0.87 * ambient
    this.key.intensity = (1 - dark) * 2.65
    this.rim.intensity = 1.57 * ambient
    this.fire.intensity = lit ? dark * (1.54 + 0.056 * Math.cos(9 * t)) : 0
    this.scene.environmentIntensity = 0.88 * ambient
    if (this.surfaces.enabled && camera && sun) {
      this.surfaces.update(this.rig, camera, sun)
      this.key.target.position.copy(this.rig.position)
      this.key.position.multiplyScalar(1.5).add(this.rig.position)
      this.key.intensity = sun.intensity * (1 - dark)
      this.rim.intensity = 0.27 * ambient
      this.sky.position.set(0, 1, 0).applyQuaternion(inverse)
      this.sky.intensity = 1.05 * ambient
      if (this.world?.environment) {
        this.scene.environment = this.world.environment
        this.rotation.setFromEuler(this.world.environmentRotation).premultiply(inverse)
        this.scene.environmentRotation.setFromQuaternion(this.rotation)
        this.scene.environmentIntensity = this.world.environmentIntensity * ambient
      }
    }
    renderer.clearDepth()
    // Only the view model participates in this pass. Preserve any pending
    // shadow refresh for the main scene (which updates at a lower cadence).
    const refresh = renderer.shadowMap.needsUpdate
    if (this.surfaces.enabled) renderer.shadowMap.needsUpdate = true
    renderer.render(this.scene, this.camera)
    renderer.shadowMap.needsUpdate = refresh
  }
  dispose() {
    this.key.shadow.dispose()
    this.surfaces.setUltra(false)
    this.fallback.dispose()
    this.scene.traverse((o) => {
      if (o instanceof T.Mesh) o.geometry.dispose()
    })
    this.ripple.dispose()
    this.inlay.dispose()
    this.tools.dispose()
    this.scene.clear()
  }
}
export class Dust {
  chips = new T.InstancedMesh(
    new T.DodecahedronGeometry(1, 0),
    new T.MeshStandardMaterial({ color: 0xaf9572 }),
    192,
  )
  waves: { ring: T.Mesh<T.RingGeometry, T.MeshBasicMaterial>; t: number; size: number; ratio: number }[] = []
  parts: { p: T.Vector3; v: T.Vector3; life: number; size: number }[] = []
  dummy = new T.Object3D()
  clouds: { sprite: T.Sprite; life: number; size: number }[] = []
  scene: T.Scene
  mist: T.Texture
  constructor(scene: T.Scene, mist: T.Texture) {
    this.scene = scene
    this.mist = mist
    scene.add(this.chips)
    this.chips.count = 0
    this.chips.frustumCulled = false
  }
  wave(p: Vec, eye: T.Vector3, tool: number, forge = 0) {
    const family = tool % 6
    const start = [0, 0.75, 0.02, 0.56, 0.12, 0][family] * Math.PI
    const arc = [2, 1.5, 0.96, 1.22, 1.78, 2][family] * Math.PI
    const ring = new T.Mesh(
      new T.RingGeometry(family === 5 ? 0.929 : 0.97, 1, 48, 1, start, arc),
      new T.MeshBasicMaterial({
        color: [0x79f5f3, 0xffe7b2, 0xa9eda9, 0xfac492, 0x90d9ff, 0xffa867][family],
        side: T.DoubleSide,
        blending: T.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    )
    ring.position.set(...p)
    ring.lookAt(eye)
    ring.scale.setScalar(0.1)
    this.scene.add(ring)
    const ratio = [1, 1.45, 0.27, 0.62, 1, 1][family]
    if (family === 3) ring.rotateZ(tool === 9 ? -0.43 : 0.43)
    this.waves.push({ ring, t: 0, size: (1.02 + forge * 0.38) * (family === 4 ? 0.64 : 1), ratio })
  }
  emit(p: Vec, n: number, size = 1, side?: Vec) {
    if (this.clouds.length < 30) {
      const sprite = new T.Sprite(
        new T.SpriteMaterial({
          map: this.mist,
          depthWrite: false,
          transparent: true,
          color: 0xd6b990,
          opacity: 0.48,
        }),
      )
      sprite.position.set(...p)
      this.scene.add(sprite)
      this.clouds.push({ sprite, life: 1, size })
    }
    for (let i = 0; i < n; i++) {
      const v = new V(Math.random() - 0.5, Math.random() * 0.92, Math.random() - 0.5).multiplyScalar(6.1)
      if (side) v.addScaledVector(direction.set(...side), (i % 2 ? -1 : 1) * (3 + Math.random() * 5))
      this.parts.push({
        p: new V(...p),
        v,
        life: 0.36 + Math.random() * 0.55,
        size: 0.022 + Math.random() * 0.12,
      })
    }
    this.parts = this.parts.slice(-192)
  }
  step(dt: number) {
    this.waves = this.waves.filter((w) => {
      w.t += dt * 2.9
      if (w.t > 1) {
        clearModel(w.ring)
        return false
      }
      const size = Math.sin(w.t * 1.57) * w.size
      w.ring.scale.set(size, size * w.ratio, size)
      if (w.ratio === 1) w.ring.rotateZ(dt * 13)
      w.ring.material.opacity = (1 - w.t) * 0.54
      w.ring.translateZ(dt)
      return true
    })
    this.clouds = this.clouds.filter((c) => {
      c.life -= dt * 0.95
      if (c.life <= 0) {
        c.sprite.removeFromParent()
        c.sprite.material.dispose()
        return false
      }
      c.sprite.material.opacity = c.life * 0.51
      c.sprite.position.y += dt * 0.77
      c.sprite.scale.set(3.4, 2.8, 1).multiplyScalar((1.36 - c.life) * c.size)
      return true
    })
    this.parts = this.parts.filter((o) => (o.life -= dt) > 0)
    this.chips.count = this.parts.length
    this.parts.forEach((o, i) => {
      o.v.y -= dt * 17
      o.p.addScaledVector(o.v, dt)
      if (o.p.y < 0.04) {
        o.p.y = 0.04
        o.v.y = Math.abs(o.v.y) * 0.34
      }
      this.dummy.position.copy(o.p)
      this.dummy.rotation.set(o.life * 3, i, o.life * 7)
      this.dummy.scale.set(1, 0.65, 0.85).multiplyScalar(o.size * Math.min(1, o.life * 3))
      this.dummy.updateMatrix()
      this.chips.setMatrixAt(i, this.dummy.matrix)
    })
    this.chips.instanceMatrix.needsUpdate = true
  }
}
