import * as T from 'three'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'

// One copy per scene. Colour textures use sRGB, packed occlusion/roughness
// and tangent-space normals are linear. No network dependency during play.
export class Scans {
  private loaded: T.Texture[] = []
  private manager = new T.LoadingManager()
  private loader = new T.TextureLoader(this.manager)
  private image(name: string, color = false, tiling = 1) {
    const t = this.loader.load('/materials/' + name + '.jpg')
    t.wrapS = t.wrapT = T.RepeatWrapping
    if (color) t.colorSpace = T.SRGBColorSpace
    t.anisotropy = tiling > 1 ? 8 : 4
    t.repeat.setScalar(tiling)
    this.loaded.push(t)
    return t
  }
  private surface(name: string, repeat = 1) {
    return {
      color: this.image(name, true, repeat),
      normal: this.image(name + '-normal', false, repeat),
      arm: this.image(name + '-arm', false, repeat),
    }
  }
  cliff = this.surface('cliff')
  moss = this.surface('moss')
  earth = this.surface('earth', 235)
  clouds = this.image('clouds', true)
  readonly granite = {
    graniteColor: { value: this.cliff.color }, graniteNormal: { value: this.cliff.normal },
    graniteSurface: { value: this.cliff.arm }, graniteHeight: { value: this.cliff.arm },
    hasRelief: { value: false },
  }
  private relief: T.Texture[] = []
  reliefReady = Promise.resolve()

  // Bind the four registered scans together only after the last image
  // has decoded. Existing shaders continue to see the low-res fallback
  // if a switch or a failed download interrupts the group.
  setUltra(enabled: boolean) {
    if (enabled === !!this.relief.length) return
    const u = this.granite
    if (!enabled) {
      u.graniteColor.value = this.cliff.color
      u.graniteNormal.value = this.cliff.normal
      u.graniteSurface.value = u.graniteHeight.value = this.cliff.arm
      u.hasRelief.value = false
      for (const t of this.relief) t.dispose()
      this.relief = []
      this.reliefReady = Promise.resolve()
      return
    }
    const batch = this.relief
    const loader = new T.TextureLoader()
    this.reliefReady = Promise.all(['diff','nor_gl','arm','disp'].map((suffix, i) =>
      new Promise<T.Texture<HTMLImageElement>>((resolve, reject) => {
        const t = loader.load('/materials/geology/cliff_side_' + suffix + '_4k.jpg', resolve, undefined, reject)
        t.wrapS = t.wrapT = T.RepeatWrapping
        t.anisotropy = 8
        if (i === 0) t.colorSpace = T.SRGBColorSpace
        batch.push(t)
      })
    )).then(([color, normal, surface, height]) => {
      if (batch !== this.relief) return
      u.graniteColor.value = color
      u.graniteNormal.value = normal
      u.graniteSurface.value = surface
      u.graniteHeight.value = height
      u.hasRelief.value = true
    }).catch(() => {
      if (batch === this.relief) this.setUltra(false)
    })
  }
  private hdr?: T.Texture
  readonly ready: Promise<void>
  constructor(scene: T.Scene) {
    this.ready = new Promise((resolve) => {
      this.manager.onLoad = () => resolve()
    })
    this.hdr = new HDRLoader(this.manager).load('/materials/sky.hdr', (t) => {
      if (!this.hdr) {
        t.dispose()
        return
      }
      t.mapping = T.EquirectangularReflectionMapping
      scene.environment = t
    })
  }
  dispose() {
    this.setUltra(false)
    for (const texture of this.loaded) texture.dispose()
    this.hdr?.dispose()
    this.hdr = undefined
  }
}
