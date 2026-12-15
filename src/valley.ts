import { W, D, H, topStep } from '../shared/world.ts'
import * as T from 'three'
import { foregroundTrees } from './pine.ts'
import { Stream } from './stream.ts'
import { Forest } from './forest.ts'
import type { Scans } from './scans.ts'
import { cloudSky, weatherVolume } from './atmosphere.ts'
import { cinematic, type Quality } from './quality.ts'
import { noise } from '../shared/terrain.ts'

const V = T.Vector3
const TAU = Math.PI * 2
function generator(seed: number) {
  return () => ((seed = (Math.imul(1664525, seed) + 1013904223) | 0) >>> 0) / 4294967296
}

const originalSun = new V(-120, 81.6, -34)
const morningSun = new V(.69, .65, .87).normalize()
const right = new V(morningSun.z, 0, -morningSun.x).normalize()
const up = new V().crossVectors(morningSun, right)

// Break up the repeat of the gravel scan with an oblique second projection.
// Wet soil gathers in depressions and leaves a smoother, darker surface.
function groundSurface(material: T.MeshStandardMaterial) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', `
        #include <map_fragment>
        mat2 skew = mat2(.8,.6,-.6,.8);
        vec2 gritUV = skew*vMapUv*2.27;
        float blend = 0., damp = 0.;
        if (detailedSky) {
          vec3 grit = texture2D(map,gritUV).rgb;
          vec3 bed = texture2D(map,skew*vMapUv*.304).rgb;
          float height = texture2D(aoMap,vMapUv).r;
          float tread = 1.-smoothstep(1.5,6.,abs(vMapUv.x-117.5)*3.745);
          blend = .67*smoothstep(.035,.162,bed.g+.4*(grit.g-diffuseColor.g));
          damp = (1.-smoothstep(.05,.127,bed.g+.08*(height-.93)))*smoothstep(.0,.042,bed.g);
          vec3 dry = mix(vec3(.96,1.02,.95),vec3(1.48,1.29,1.14),tread);
          diffuseColor.rgb = mix(diffuseColor.rgb,grit,blend)*dry*
            (.55+.57*smoothstep(.54,.98,height))*(1.-.52*damp);
        }
      `)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        if (detailedSky) roughnessFactor = mix(roughnessFactor,.34,damp);
      `)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        if (detailedSky) {
          vec3 grains = texture2D(normalMap,gritUV).xyz*2.-1.;
          grains.xy = grains.xy*skew;
          normal = normalize(mix(normal,tbn*grains,blend*.78)+.42*damp*nonPerturbedNormal);
        }
      `)
  }
}

function skies(map: T.Texture) {
  return new T.Mesh(
    new T.SphereGeometry(886, 48, 28),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 }, clouds: { value: map }, sunDir: { value: morningSun },
        weather: { value: null as T.Data3DTexture | null },
      },
      vertexShader: `varying vec3 ray;void main(){
        ray=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        #ifdef CLOUD_LAYER
          gl_Position.z=gl_Position.w;
        #endif
      }`,
      fragmentShader: `
        #ifdef CLOUD_LAYER
          ${cloudSky}
        #else
          varying vec3 ray;uniform float uTime;uniform sampler2D clouds;
        #endif
        void main(){
          vec3 r=normalize(ray);
          #ifdef CLOUD_LAYER
          vec3 sky=skyLight(r);
          #else
          float h=max(0.,r.y);
          float elevation=asin(clamp(h,0.,1.));
          // Sample above the photographic horizon, leaving the actual
          // skyline to the three parallax layers beneath the summit.
          float u=atan(r.z,r.x)*.15915494+.145+uTime*.000154;
          vec3 cloud=texture2D(clouds,vec2(u,.566+elevation*.275)).rgb;
          vec3 sky=mix(vec3(1.64,1.38,1.05),cloud*vec3(1.44,1.62,1.72),smoothstep(.015,.47,h));
          float s=max(0.,dot(r,normalize(vec3(-1.,.68,-.283))));
          sky+=vec3(1.,.71,.38)*(.88*pow(s,8.)+2.2*pow(s,124.)+10.*smoothstep(.99977,.99994,s));
          #endif
          gl_FragColor=vec4(sky,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  )
}

// High passes overlap lower, closer foothills. Noise is evaluated in world
// space so gullies fork across each slope, independent of its silhouette.
function ranges(scene: T.Scene, scans: Scans, high = false) {
  const layers: T.Mesh<T.BufferGeometry, T.MeshLambertMaterial>[] = []
  const shade = new T.Color()
  for (let k = 0; k < 3; k++) {
    const n = high ? 2304 : 1536,
      steps = high ? 48 : k === 0 ? 36 : 22
    const g = new T.PlaneGeometry(1, 1, n, steps)
    const p = g.getAttribute('position'),
      uv = g.getAttribute('uv'),
      colors = []
    for (let i = 0; i < p.count; i++) {
      const u = (i % (n + 1)) / n,
        v = 1 - Math.floor(i / (n + 1)) / steps
      const a = (u % 1) * TAU,
        x = Math.sin(a),
        z = Math.cos(a)
      const warp = noise(x * 4 + k, z * 4 - k)
      const d = 337 + 108 * k + v * 127 + 14 * warp
      const wx = d * x,
        wz = d * z
      const tx = wx + noise(wx / 42, wz / 42) * 12,
        tz = wz + noise(wx / 40 + 3, wz / 40) * 12
      let ridge = 0.33 * noise(4 * x + 8 * k, 4 * z + v)
      let amp = 0.44,
        scale = 1 / 59
      for (let j = 0; j < 6; j++) {
        ridge += amp * (0.43 - Math.abs(noise(tx * scale + k, tz * scale))) * 1.28
        scale *= 1.94
        amp *= 0.48
      }
      const apron = Math.sin(Math.PI * v * 0.77)
      let h = (139 + 66 * k) * apron * (0.74 + ridge) - 15
      if (high) {
        // A broad divide with steep granite shoulders, narrow passes,
        // and shorter spurs in front. Avoid repeating the serrated crest.
        const fold = noise(tx * .007 + k, tz * .007)
        const spine = .57 + .1 * noise(x * 11, z * 11)
        const profile = Math.max(0, 1 - ((v - spine) * 1.45) ** 2)
        const shoulder = profile ** .63 * Math.pow(apron, .48)
        const flank = noise(tx * .04, tz * .04)
        const ledge = noise(tx * .18, tz * .18)
        h = (155 + 102 * k) * shoulder * (.82 + .39 * fold + .33 * ridge + .052 * flank)
          + apron * (4.8 * ledge + 1.6 * noise(tx, tz)) - 14
      }
      p.setXYZ(i, W / 2 + wx, h, D / 2 + wz)
      uv.setXY(i, u * (79 + 32 * k), h * 0.022 + v * 2.7)
      const stratum = noise(wx * 0.112, wz * 0.112)
      shade
        .set(0x214539)
        .lerp(
          new T.Color(0x7b858b),
          T.MathUtils.smoothstep(h + stratum * 26 + noise(wx / 25, wz / 25) * 22, 27, 94),
        )
        .multiplyScalar(1.66 + v * 0.61 + stratum * 0.38 + noise(wx * 0.5, wz * 0.5) * 0.52)
      colors.push(shade.r, shade.g, shade.b)
    }
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    g.computeVertexNormals()
    const mat = new T.MeshLambertMaterial({ map: scans.moss.color, vertexColors: true, side: T.DoubleSide })
    const layer = new T.Mesh(g, mat)
    layer.name = '远山 ' + k
    if (high) mat.color.setHex(k === 0 ? 0xb2c5c0 : 0xd0dce6)
    scene.add(layer)
    layers.push(layer)
  }
  return layers
}
function vapor() {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 128
  const ctx = c.getContext('2d')!,
    rnd = generator(12)
  for (let i = 0; i < 90; i++) {
    const x = 43 + rnd() * 170,
      y = 60 + (rnd() - 0.5) * 39,
      r = 14 + rnd() * 28
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, '#fffcf450')
    g.addColorStop(1, '#fffcf400')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 256, 128)
  }
  // Break the outlines into irregular wisps, fading to zero before the
  // edge of the sprite even when several banks overlap along a ridge.
  const source = ctx.getImageData(0, 0, c.width, c.height)
  const out = ctx.createImageData(c.width, c.height)
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const curl = noise(x / 39, y / 27) + 0.48 * noise(x / 15, y / 12) + 0.17 * noise(x / 5, y / 4)
      const sy = Math.max(0, Math.min(c.height - 1, Math.round(y + 17 * curl)))
      const alpha = source.data[(x + sy * c.width) * 4 + 3]
      const fade = Math.min(1, x / 25, (c.width - x) / 25, y / 20, (c.height - y) / 20)
      out.data.set([255, 252, 244, alpha * fade * (0.89 + 0.42 * curl)], (x + y * c.width) * 4)
    }
  ctx.putImageData(out, 0, 0)
  const tex = new T.CanvasTexture(c)
  tex.colorSpace = T.SRGBColorSpace
  return tex
}

export class Valley {
  sky: ReturnType<typeof skies>
  mists: T.Sprite[] = []
  mist = vapor()
  closeTrees = foregroundTrees()
  stream: Stream
  a: Uint8Array
  birds = new T.Group()
  sun = new T.DirectionalLight(0xffe1b6, 1.45)
  distant = new T.DirectionalLight(0xffd59b, 3.45)
  hemi = new T.HemisphereLight(0xcfe4ff, 0xc09c79, 0.825)
  forest: Forest
  dark = 0
  private scene: T.Scene
  private scans: Scans
  private ranges: ReturnType<typeof ranges> = []
  private ultra = false
  weather: T.Data3DTexture | null = null
  constructor(scene: T.Scene, a: Uint8Array, scans: Scans) {
    this.scene = scene
    this.scans = scans
    this.sky = skies(scans.clouds)
    this.forest = new Forest(scene, a)
    this.a = a
    this.stream = new Stream(scene, a, this.mist)
    const random = generator(449)
    this.sky.renderOrder = 5
    scene.add(this.closeTrees, this.sky, this.sun, this.sun.target, this.hemi, this.birds)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(1536, 1536)
    Object.assign(this.sun.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: 0.5, far: 285 })
    this.sun.shadow.normalBias = 0.032
    this.sun.shadow.bias = -0.000097
    // A second, static frustum covers the upper cliff and its shadow on
    // the valley. Refresh it only on edits, independent of the local map.
    const light = this.distant
    light.target.position.set(W / 2, H * 0.45, D / 2)
    light.position.copy(light.target.position).add(new V(-420, 285.6, -119))
    light.castShadow = true
    light.shadow.autoUpdate = false
    light.shadow.needsUpdate = true
    light.shadow.mapSize.set(2048, 2048)
    Object.assign(light.shadow.camera, { left: -268, right: 268, top: 268, bottom: -268, near: 1, far: 970 })
    light.shadow.normalBias = 0.17
    light.shadow.bias = -0.00019
    scene.add(light, light.target)
    const ground = new T.PlaneGeometry(880, 880, 220, 220).rotateX(-Math.PI / 2)
    const p = ground.getAttribute('position'),
      colors = []
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        z = p.getZ(i)
      const shade = noise(x * 0.065, z * 0.062) * 0.5 + noise(x * 0.214, z * 0.21) * 0.38
      const c = new T.Color(0xaeb989).lerp(
        new T.Color(0xfff7ed),
        Math.max(0.78 - Math.abs(x) * 0.11, shade + 0.29),
      )
      if (Math.abs(x) < W / 2 && Math.abs(z) < D / 2 - 7) c.multiplyScalar(0.85)
      colors.push(c.r, c.g, c.b)
    }
    ground.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    const floor = new T.Mesh(
      ground,
      new T.MeshStandardMaterial({
        map: scans.earth.color,
        normalMap: scans.earth.normal,
        normalScale: new T.Vector2(1.15, 1.15),
        roughnessMap: scans.earth.arm,
        aoMap: scans.earth.arm,
        aoMapIntensity: 0.91,
        vertexColors: true,
        roughness: 0.97,
      }),
    )
    floor.position.set(W / 2, -0.035, D / 2)
    floor.receiveShadow = true
    groundSurface(floor.material)
    scene.add(floor)
    // Cloud banks cross in front of the upper escarpment, well behind the gate.
    for (let i = 0; i < 9; i++) {
      const m = new T.Sprite(
        new T.SpriteMaterial({
          map: this.mist,
          opacity: 0.076 + random() * 0.115,
          depthWrite: false,
          color: 0xc8d9d9,
        }),
      )
      m.position.set(W / 2 - 76 + i * 19, 66 + random() * 32, topStep - 24 + random() * 9)
      m.scale.set(47 + random() * 33, 16 + random() * 8, 1)
      this.mists.push(m)
      scene.add(m)
    }
    for (let i = 0; i < 14; i++) {
      const m = new T.Sprite(
        new T.SpriteMaterial({
          map: this.mist,
          opacity: 0.11 + random() * 0.18,
          depthWrite: false,
          color: 0xdae7e8,
        }),
      )
      m.position.set(W / 2 - 117 + i * 18, 139 + random() * 68, topStep - 57 + random() * 18)
      m.scale.set(65 + random() * 45, 15 + random() * 12, 1)
      this.mists.push(m)
      scene.add(m)
    }
    for (let i = 0; i < 34; i++) {
      const m = new T.Sprite(
        new T.SpriteMaterial({ map: this.mist, opacity: 0.14 + random() * 0.22, depthWrite: false }),
      )
      const angle = TAU * random(),
        d = 58 + random() * 136
      m.position.set(W / 2 + Math.cos(angle) * d, 148 + random() * 136, D / 2 + Math.sin(angle) * d)
      m.scale.set(67 + random() * 66, 19 + random() * 39, 1)
      this.mists.push(m)
      scene.add(m)
    }
    const birdGeo = new T.BufferGeometry()
    birdGeo.setAttribute(
      'position',
      new T.Float32BufferAttribute(
        [
          -1, 0.18, 0, -0.44, 0.45, 0, 0, 0, 0.16, 0, 0, 0.16, 0.44, 0.45, 0, 1, 0.18, 0, 0, 0, 0, -0.12, 0,
          0.63, 0.12, 0, 0.63,
        ],
        3,
      ),
    )
    const bm = new T.MeshBasicMaterial({ color: 0x283334, side: T.DoubleSide })
    for (let i = 0; i < 12; i++) {
      const bird = new T.Mesh(birdGeo, bm)
      bird.position.set(random() * 41, random() * 14, random() * 15)
      this.birds.add(bird)
    }
  }
  configure(quality: Quality, limit: number) {
    const ultra = cinematic(quality)
    const extreme = quality === 'extreme'
    const { sun, distant, hemi, sky, scene } = this
    for (const [light, pixels] of [
      [sun, extreme ? 6144 : ultra ? 4096 : quality === 'high' ? 3072 : 1536],
      [distant, extreme ? 8192 : ultra ? 4096 : 2048],
    ] as const) {
      const size = Math.min(pixels, limit)
      const { shadow } = light
      if (shadow.mapSize.width !== size) {
        shadow.mapSize.set(size, size)
        shadow.map?.dispose()
        shadow.map = null
      }
      shadow.needsUpdate = true
    }
    const steps = extreme ? 64 : 28
    if (sky.material.defines.CLOUD_STEPS !== steps) {
      sky.material.defines.CLOUD_STEPS = steps
      sky.material.needsUpdate = true
    }
    sun.shadow.normalBias = extreme ? .012 : ultra ? .019 : .032
    sun.shadow.bias = extreme ? -.00003 : ultra ? -.000044 : -.000097
    sun.shadow.radius = extreme ? 2.35 : ultra ? 1.75 : 1
    distant.shadow.normalBias = extreme ? .062 : ultra ? .112 : .17
    distant.shadow.bias = extreme ? -.000053 : ultra ? -.0001 : -.00019
    if (ultra === this.ultra && this.ranges.length) return
    this.ultra = ultra
    this.forest.setUltra(ultra, this.closeTrees)
    this.stream.setUltra(ultra, this.scans.clouds, morningSun)
    for (const layer of this.ranges) {
      layer.removeFromParent()
      layer.geometry.dispose()
      layer.material.dispose()
    }
    this.ranges = ranges(scene, this.scans, ultra)
    if (ultra) {
      this.weather = weatherVolume()
      sky.material.defines.CLOUD_LAYER = 1
    } else {
      this.weather?.dispose()
      this.weather = null
      delete sky.material.defines.CLOUD_LAYER
    }
    sky.material.uniforms.weather.value = this.weather
    sky.material.needsUpdate = true
    const fog = scene.fog as T.FogExp2
    fog.density = ultra ? .00108 : .00223
    fog.color.setHex(ultra ? 0x9eb9cb : 0xb5cdd2)
    scene.environmentIntensity = ultra ? .63 : .715
    hemi.color.setHex(ultra ? 0xd3e9ff : 0xcfe4ff)
    hemi.groundColor.setHex(ultra ? 0xe0b88d : 0xc09c79)
    hemi.intensity = ultra ? .735 : .825
    sun.intensity = ultra ? 3.88 : 1.45
    distant.intensity = ultra ? sun.intensity : 3.45
    sun.color.setHex(ultra ? 0xffda9f : 0xffe1b6)
    distant.color.setHex(ultra ? 0xffda9f : 0xffd59b)
    distant.position.copy(distant.target.position)
    if (ultra) distant.position.addScaledVector(morningSun, 520)
    else distant.position.add(new V(-420, 285.6, -119))
  }
  replant() {
    this.distant.shadow.needsUpdate = true
    this.stream.sync()
    this.forest.replant()
  }
  tick(t: number, camera: T.Camera, dt: number, covered: boolean, complete: boolean) {
    this.stream.tick(t)
    const eye = camera.position
    this.dark += ((covered ? 1 : 0) - this.dark) * Math.min(1, dt * 3.6)
    this.forest.tick(t, eye)
    const anchor = this.sun.target.position.copy(eye)
    if (this.ultra) {
      // Quantise the orthographic camera on the light's own pixel grid.
      const texel = 68 / this.sun.shadow.mapSize.x
      for (const axis of [right, up]) {
        const d = eye.dot(axis)
        anchor.addScaledVector(axis, Math.round(d / texel) * texel - d)
      }
      this.sun.position.copy(anchor).addScaledVector(morningSun, 230)
    } else this.sun.position.copy(eye).add(originalSun)
    this.sky.position.copy(eye)
    this.sky.material.uniforms.uTime.value = t
    this.birds.position.set(W / 2 + Math.sin(t * 0.04) * 126, 155 + Math.cos(t * 0.13) * 16, topStep - 40)
    this.birds.rotation.y = t * 0.04
    this.birds.children.forEach((b, i) => (b.rotation.z = 0.16 * Math.sin(i + t * 1.1)))
    this.mists.forEach((m, i) => {
      m.position.x += dt * Math.cos(t * 0.054 + i) * 0.79
      m.visible = (!this.ultra || i < 23) && !complete && this.dark < 0.6 && m.position.distanceToSquared(eye) > 380
    })
  }
}
