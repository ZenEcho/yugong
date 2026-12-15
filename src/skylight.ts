import * as T from 'three'
import { W, D, LAYER, getSurface } from '../shared/terrain.ts'

// The floor, rock and ruins can all straddle a cave mouth. Sample the roof
// on the air side of each vertex so a cliff doesn't shade its own face.
const coverVertex = `
  uniform sampler2D roofHeights;
  uniform bool detailedSky;
  uniform float cloudTime;
  uniform vec2 sunSlope;
  varying float vCover, vHorizon, vSun;
  // Project the soft penumbra of the cloud deck along the key light.
  // Evaluate only the broad bands here, keeping the rock within the
  // sixteen texture units available on integrated WebGL renderers.
  float sunThroughCloud(vec3 p) {
    vec2 q = p.xz - p.y * sunSlope + cloudTime * vec2(1.3,.32);
    vec4 phase = q.x * vec4(.037,.077,.091,.159) + q.y * vec4(.045,-.052,.137,-.19);
    float weight = dot(sin(phase + vec4(0.,0.,1.571,0.)),vec4(1.,.72,.45,.32));
    return 1.-.73*smoothstep(-.16,1.61,weight);
  }
  float elevation(vec3 p, vec2 offset) {
    ivec2 cell = ivec2(floor(p.xz + offset));
    ivec2 size = textureSize(roofHeights, 0);
    if (any(lessThan(cell, ivec2(0))) || any(greaterThanEqual(cell, size))) return 0.;
    return texelFetch(roofHeights, cell, 0).r - p.y;
  }
  float roof(vec3 p, vec2 offset) {
    return smoothstep(.1, 1.3, elevation(p, offset));
  }
  // Integrate the horizon over an outward-facing hemisphere. Unlike
  // screen-space occlusion this sees buttresses behind the player.
  float horizon(vec3 p, vec3 n) {
    vec2 axis = vec2(1., 0.);
    float blocked = 0.;
    for(int j=0;j<8;j++) {
      float rise = max(elevation(p,axis*3.5)/3.5, elevation(p,axis*14.)/14.);
      float weight = max(0., n.y*.65 + dot(n.xz,axis));
      blocked += weight*smoothstep(.04,1.95,rise);
      axis = .70710678 * vec2(axis.x-axis.y, axis.x+axis.y);
    }
    return clamp(blocked*.18,0.,1.);
  }
  float coverAt(vec3 p) {
    vec2 d = vec2(1.4, 0.);
    float neighbours = roof(p, d) + roof(p, -d) + roof(p, d.yx) + roof(p, -d.yx);
    return smoothstep(.32, 1., .4 * roof(p, vec2(0.)) + .15 * neighbours);
  }
`
const sampleCover = `
  #include <project_vertex>
  vec4 vertex = vec4(transformed, 1.);
  #ifdef USE_INSTANCING
    vertex = instanceMatrix * vertex;
  #endif
  vec3 worldNormal = normalize(transformedNormal) * mat3(viewMatrix);
  vec3 probe = (modelMatrix * vertex).xyz + .8 * worldNormal;
  #ifdef ROCK_DETAIL
    // Roof heights are measured in the editable voxel grid.
    worldNormal = normal;
    probe = position + .8 * normal;
  #endif
  vCover = coverAt(probe);
  vHorizon = detailedSky ? horizon(probe, worldNormal) : 0.;
  vSun = detailedSky ? sunThroughCloud(probe) : 1.;
`

// Only the sun and sky are occluded. Local point and spot lights, including
// the player's lamp, keep their original falloff on both sides of the mouth.
const lights = T.ShaderChunk.lights_fragment_begin.replace(
  'getDirectionalLightInfo( directionalLight, directLight );',
  `$&
   directLight.color *= (1.0 - vCover) * vSun;
   // The first shadow map follows the player. Cross-fade to the fixed
   // valley map at its border instead of adding two half-lit penumbrae.
   #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS == 2
     if (detailedSky) {
       vec2 edge = abs(vDirectionalShadowCoord[0].xy - .5);
       float distantWeight = smoothstep(.37,.49,max(edge.x,edge.y));
       directLight.color *= 2. * (UNROLLED_LOOP_INDEX == 0 ? 1.-distantWeight : distantWeight);
     }
   #endif`,
)
const indirect = `
  #include <lights_fragment_maps>
  irradiance *= mix(1., .21 / .825, vCover);
  float skyLight = mix(1., .045 / .715, vCover);
  iblIrradiance *= skyLight;
  radiance *= skyLight;
  vec3 openSky = 1. - vHorizon * vec3(.52,.49,.44);
  iblIrradiance *= openSky;
  irradiance *= openSky;
  radiance *= openSky;
`
// Dense cave air only fills the line of sight when both ends are covered.
const fog = `
  #ifdef USE_FOG
    float mist = cameraCover * vCover;
    float depth = vFogDepth * mix(fogDensity, .01902, mist);
    vec3 tint = mix(fogColor, linearToOutputTexel(vec4(caveFog, 1.)).rgb, mist);
    gl_FragColor.rgb = mix(tint, gl_FragColor.rgb, exp(-depth * depth));
  #endif
`

export class Skylight {
  readonly cameraCover = { value: 0 }
  readonly ultra = { value: false }
  readonly cloudTime = { value: 0 }
  readonly sunSlope = { value: new T.Vector2() }
  private heights = new Float32Array(LAYER)
  private texture = new T.DataTexture(this.heights, W, D, T.RedFormat, T.FloatType)
  private terrain: Uint8Array
  private shaded = new WeakSet<T.Material>()

  constructor(visible: Uint8Array) {
    this.terrain = visible
    for (let z = 0; z < D; z++)
      for (let x = 0; x < W; x++) this.heights[x + W * z] = getSurface(visible, x, z)
    this.texture.needsUpdate = true
  }

  surface(x: number, z: number) {
    if (x < 0 || x >= W || z < 0 || z >= D) return 0
    return this.heights[Math.floor(x) + W * Math.floor(z)]
  }

  // Called after the corresponding meshes and collision grid are committed.
  update(patch: Uint32Array) {
    const columns = new Set<number>()
    for (const edit of patch) columns.add((edit >>> 3) % LAYER)
    let changed = false
    for (const i of columns) {
      const top = getSurface(this.terrain, i % W, Math.floor(i / W))
      if (this.heights[i] === top) continue
      this.heights[i] = top
      changed = true
    }
    if (changed) this.texture.needsUpdate = true
  }

  apply(root: T.Object3D) {
    root.traverse((obj) => {
      if (!(obj instanceof T.Mesh)) return
      const mat = obj.material
      if (!(mat instanceof T.MeshStandardMaterial) || this.shaded.has(mat)) return
      this.shaded.add(mat)
      const compile = mat.onBeforeCompile.bind(mat)
      const key = mat.customProgramCacheKey()
      mat.customProgramCacheKey = () => key + '/skylight'
      mat.onBeforeCompile = (shader, renderer) => {
        compile(shader, renderer)
        shader.uniforms.roofHeights = { value: this.texture }
        shader.uniforms.cameraCover = this.cameraCover
        shader.uniforms.detailedSky = this.ultra
        shader.uniforms.cloudTime = this.cloudTime
        shader.uniforms.sunSlope = this.sunSlope
        shader.uniforms.caveFog = { value: new T.Color(0x243941) }
        shader.vertexShader = coverVertex + shader.vertexShader.replace('#include <project_vertex>', sampleCover)
        shader.fragmentShader =
          'varying float vCover, vHorizon, vSun; uniform bool detailedSky; uniform vec3 caveFog; uniform float cameraCover;\n' +
          shader.fragmentShader
            .replace('#include <lights_fragment_begin>', lights)
            .replace('#include <lights_fragment_maps>', indirect)
            .replace('#include <fog_fragment>', fog)
      }
    })
  }

  dispose() {
    this.texture.dispose()
  }
}
