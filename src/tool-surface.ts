import * as T from 'three'

// All four channels tile. Each material reads just one, at the physical
// scale of the pores, yarn or tool marks on that surface.
function reliefMap() {
  const n = 256
  const data = new Uint8ClampedArray(n * n * 4)
  let seed = 7261
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const cells = Float32Array.from({ length: 32 * 32 * 2 }, random)
  const line = Float32Array.from({ length: n }, () => random() - 0.5)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = (x + y * n) * 4
      const grain = random() - 0.5
      // Distance between the two nearest seeds makes an irregular, fine
      // network of recessed creases rather than isolated round dots.
      const u = x / 8 + grain * 0.14,
        v = y / 8 + 0.12 * Math.sin((x * Math.PI) / 8)
      let d = Infinity,
        next = Infinity
      for (let a = Math.floor(u) - 1; a <= Math.floor(u) + 1; a++)
        for (let b = Math.floor(v) - 1; b <= Math.floor(v) + 1; b++) {
          const k = ((a & 31) + (b & 31) * 32) * 2
          const r = (a + cells[k] - u) ** 2 + (b + cells[k + 1] - v) ** 2
          if (r < d) {
            next = d
            d = r
          } else if (r < next) next = r
        }
      data[i] = 77 + 117 * Math.min(1, Math.sqrt(next - d) * 1.7) - 32 * d + 39 * grain
      const warp = Math.sin((x * Math.PI) / 4),
        weft = Math.sin((y * Math.PI) / 4)
      data[i + 1] = 56 + 98 * (warp * warp + weft * weft) + 50 * warp * weft + 48 * grain
      data[i + 2] = 136 + line[x] * 105 + 80 * grain - (random() < 0.012 ? 93 : 0)
      const row = (y + Math.round(Math.sin((x * Math.PI) / 32))) & 255
      data[i + 3] = 128 + line[row] * 136 + 50 * grain
    }
  }
  const tex = new T.DataTexture(new Uint8Array(data.buffer), n, n)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.magFilter = T.LinearFilter
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.anisotropy = 4
  tex.generateMipmaps = tex.needsUpdate = true
  return tex
}

const relief = {
  leather: 'texture2D(toolRelief, vMapUv * 2.35).r',
  fabric: 'texture2D(toolRelief, vMapUv * 2.).g',
  steel: 'texture2D(toolRelief, vMapUv * vec2(1.4, 2.1)).b',
  brass: 'texture2D(toolRelief, vMapUv * vec2(1.4, 2.1)).b',
  edge: 'texture2D(toolRelief, vMapUv * vec2(1.4, 2.1)).b',
  oak: 'texture2D(toolRelief, vMapUv.yx * vec2(4., 2.)).a',
}

// Light fibres show on the abraded lip and shoulder. Accumulated earth
// follows the grain, including the narrow trough around the steel socket.
const timber = `
  float fibre = texture2D(map, vMapUv * vec2(1.4, 3.1)).r;
  float lip = smoothstep(.42, .55, grip.y + 5.8 * grip.x * grip.x);
  float soil = smoothstep(.35, .64, fibre + .18 * detail + .38 * lip);
  float worn = smoothstep(.18, .44, fibre + .32 * grain + .12 * detail);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.37, .217, .095), worn * (.24 + .18 * lip));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.082, .058, .029), soil * lip * .87);
  float socket = abs(grip.x) - clamp(.024 - .19 * (grip.y - .336), .003, .024);
  float groove = (1. - smoothstep(.0, .009, socket)) * (1. - smoothstep(.425, .466, grip.y));
  diffuseColor.rgb *= 1. - .51 * groove * smoothstep(.30, .32, grip.y);
`

// The only shadowing directional light in the view model is the sun.
// Combine its close shadow with the terrain's PCF result; the separate
// camera must not allow a tool in the shade to catch direct sunlight.
const lighting = T.ShaderChunk.lights_fragment_begin.replace(
  'getDirectionalLightInfo( directionalLight, directLight );',
  `$&
  #if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && UNROLLED_LOOP_INDEX == 0
    if (valleySize.x > 0.) {
      directLight.color *= getShadow(valleyDepth, valleySize, 1., -.00007, 1.2,
          viewToValley * vec4(geometryPosition, 1.));
    }
  #endif`,
)

export class ToolSurface {
  ready = Promise.resolve()
  private scans: T.Texture[] = []
  private hide = { value: null as T.Texture | null }
  private oxide = { value: null as T.Texture | null }
  private relief = { value: null as T.DataTexture | null }
  private depth = { value: null as T.DepthTexture | null }
  private size = { value: new T.Vector2() }
  private viewToValley = { value: new T.Matrix4() }
  private viewToGrip = { value: new T.Matrix4() }
  private materials: T.MeshStandardMaterial[]
  private wood: Pick<T.MeshStandardMaterial, 'map' | 'normalMap'>
  enabled = false

  constructor(palette: Record<keyof typeof relief, T.MeshStandardMaterial>) {
    this.materials = Object.values(palette)
    this.wood = { map: palette.oak.map, normalMap: palette.oak.normalMap }
    for (const kind of Object.keys(relief) as (keyof typeof relief)[]) {
      const material = palette[kind]
      const scan =
        kind === 'leather'
          ? this.hide
          : kind === 'steel' || kind === 'brass' || kind === 'edge'
            ? this.oxide
            : undefined
      material.customProgramCacheKey = () =>
        this.enabled ? 'held/' + kind + (scan?.value ? '/pbr' : '') : 'held'
      material.onBeforeCompile = (shader) => {
        // Cached programs of the same material share the last uniform
        // table, including when switching from ultra to low and back.
        Object.assign(shader.uniforms, {
          toolRelief: this.relief,
          viewToGrip: this.viewToGrip,
          valleyDepth: this.depth,
          valleySize: this.size,
          viewToValley: this.viewToValley,
          toolScan: scan ?? { value: null },
        })
        if (!this.enabled) return
        const photo = !!scan?.value
        shader.fragmentShader =
          `
          uniform sampler2D toolRelief;
          uniform sampler2D toolScan;
          uniform highp sampler2DShadow valleyDepth;
          uniform mat4 viewToValley, viewToGrip;
          uniform vec2 valleySize;
        ` +
          shader.fragmentShader
            .replace(
              '#include <map_fragment>',
              `
            #include <map_fragment>
            vec3 grip = (viewToGrip * vec4(-vViewPosition, 1.)).xyz;
            float contact = (1. - smoothstep(.039, .078, abs(grip.y)))
                          * (1. - smoothstep(.019, .036, length(grip.xz)));
            float detail = ${relief[kind]} - .5;
            float grain = sampledDiffuseColor.g - ${kind === 'oak' ? '.19' : '.66'};
            diffuseColor.rgb *= 1. + .47 * detail;
            ${kind === 'oak' ? timber : ''}
            ${
              photo
                ? `
              vec3 scan = texture2D(toolScan,vNormalMapUv).rgb;
              ${
                kind === 'leather'
                  ? `
                vec3 wax = scan * vec3(3.2,11.,31.);
                diffuseColor.rgb *= .27 + wax;
              `
                  : `
                float rust = smoothstep(.016,.075,scan.r-scan.b);
                diffuseColor.rgb *= mix(vec3(.43)+scan*6.,vec3(1.31,.65,.36),rust*.62);
              `
              }
            `
                : ''
            }
          `,
            )
            .replace(
              '#include <roughnessmap_fragment>',
              `
            #include <roughnessmap_fragment>
            ${
              photo
                ? `
              roughnessFactor = .53 * roughness + .47 * texelRoughness.g;
              diffuseColor.rgb *= mix(.38,1.,texelRoughness.r);
            `
                : ''
            }
            roughnessFactor = clamp(roughnessFactor - .05 - .21 * detail - .26 * grain, .19, .98);
          `,
            )
            .replace(
              '#include <metalnessmap_fragment>',
              `
            #include <metalnessmap_fragment>
            ${photo && kind !== 'leather' ? 'metalnessFactor *= mix(.26,1.1,texelRoughness.b);' : ''}
          `,
            )
            .replace(
              '#include <normal_fragment_maps>',
              `
            #if defined(USE_BUMPMAP) && !defined(USE_NORMALMAP)
              float reliefHeight = detail * .54 + grain * .27;
              normal = perturbNormalArb(-vViewPosition, normal,
                vec2(dFdx(reliefHeight), dFdy(reliefHeight)), faceDirection);
            #else
              #include <normal_fragment_maps>
            #endif
          `,
            )
            .replace('#include <lights_fragment_begin>', lighting)
            .replace(
              '#include <opaque_fragment>',
              `
            outgoingLight *= 1. - .57 * contact;
            #include <opaque_fragment>
          `,
            )
      }
    }
    this.palette = palette
  }

  private palette: Record<keyof typeof relief, T.MeshStandardMaterial>
  // Keep the existing finishes until all the scans have been decoded.
  // A quality change during loading retires the batch before it can be used.
  private async loadScans() {
    const loader = new T.TextureLoader()
    const batch = this.scans
    const load = (name: string, repeat: number, colour = false) =>
      new Promise<T.Texture>((resolve, reject) => {
        const map = loader.load('/materials/tools/' + name + '.jpg', resolve, undefined, reject)
        map.wrapS = map.wrapT = T.RepeatWrapping
        map.repeat.setScalar(repeat)
        map.anisotropy = 8
        if (colour) map.colorSpace = T.SRGBColorSpace
        batch.push(map)
      })
    try {
      const [hide, grain, hideARM, oxide, pitting, ironARM, wood, fibre, woodARM] = await Promise.all([
        load('brown_leather_albedo', 0.34, true),
        load('brown_leather_nor_gl', 0.34),
        load('brown_leather_arm', 0.34),
        load('metal_plate_02_diff', 0.215, true),
        load('metal_plate_02_nor_gl', 0.215),
        load('metal_plate_02_arm', 0.215),
        load('rough_wood_diff', 1, true),
        load('rough_wood_nor_gl', 1),
        load('rough_wood_arm', 1),
      ])
      if (batch !== this.scans) return
      for (const texture of [wood, fibre, woodARM]) {
        texture.rotation = Math.PI / 2
        texture.repeat.set(8.5, 1.13)
        texture.offset.set(0.184, 0.42)
      }
      Object.assign(this.palette.oak, {
        map: wood,
        normalMap: fibre,
        roughnessMap: woodARM,
        needsUpdate: true,
      })
      this.hide.value = hide
      this.oxide.value = oxide
      for (const key of ['leather', 'steel', 'brass', 'edge'] as const) {
        const m = this.palette[key]
        m.normalMap = key === 'leather' ? grain : pitting
        m.normalScale.setScalar(key === 'leather' ? 0.72 : 1.77)
        m.roughnessMap = key === 'leather' ? hideARM : ironARM
        m.needsUpdate = true
      }
    } catch {
      // A missing scan only removes the extra detail on this tier.
      if (batch !== this.scans) return
      for (const texture of batch) texture.dispose()
      batch.length = 0
    }
  }

  setUltra(enabled: boolean) {
    if (this.enabled === enabled) return
    this.enabled = enabled
    this.relief.value?.dispose()
    this.relief.value = enabled ? reliefMap() : null
    this.depth.value = null
    this.size.value.set(0, 0)
    if (enabled) this.ready = this.loadScans()
    else {
      this.ready = Promise.resolve()
      for (const texture of this.scans) texture.dispose()
      this.scans = []
      this.hide.value = this.oxide.value = null
      Object.assign(this.palette.oak, this.wood, { roughnessMap: null })
      for (const key of ['leather', 'steel', 'brass', 'edge'] as const) {
        this.palette[key].normalMap = this.palette[key].roughnessMap = null
      }
    }
    for (const material of this.materials) material.needsUpdate = true
  }

  update(grip: T.Group, camera: T.Camera, sun: T.DirectionalLight) {
    grip.updateMatrix()
    this.viewToGrip.value.copy(grip.matrix).invert()
    this.depth.value = sun.shadow.map?.depthTexture ?? null
    if (this.depth.value) this.size.value.copy(sun.shadow.mapSize)
    else this.size.value.set(0, 0)
    this.viewToValley.value.multiplyMatrices(sun.shadow.matrix, camera.matrixWorld)
  }
}
