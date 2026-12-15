import * as T from 'three'
import { cinematic, type Quality } from './quality.ts'
import { grade, indirect, illuminate } from './indirect.ts'
import { History, temporal } from './temporal.ts'
import { LocalLight } from './local-light.ts'

// Reconstruct view-space positions from the ordinary perspective depth
// buffer. The near plane also changes on ultrawide displays.
const common = `
  varying vec2 uv0;
  uniform sampler2D frame, depthTex, occlusion, halos;
  uniform vec2 texel, slope;
  uniform float zNear,zFar;
  float depthAt(vec2 uv) {
    float d=texture2D(depthTex,uv).r;
    return zNear/(1.-d*(1.-zNear/zFar));
  }
  vec3 pointAt(vec2 uv) {
    vec2 xy=(floor(uv/texel)+.5)*texel;
    return vec3((xy*2.-1.)*slope,-1.)*depthAt(xy);
  }
  float luma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
`

// Use the nearer neighbour on depth discontinuities to avoid tilting a
// lantern's normal towards a distant wall. The spiral stays stable at rest.
const aoShader =
  common +
  `
  uniform highp sampler2DShadow sunShadow;
  uniform mat4 viewToSun;
  uniform vec3 sunlight;
  uniform float daylight;
  // Integrate sunlight along the eye ray up to the first visible surface.
  // The static shadow frustum includes the crest, trees and walkways.
  float mist(vec3 p,float offset) {
    if(daylight<.01)return 0.;
    vec3 d=normalize(p);
    float metres=min(length(p),88.);
    vec3 start=viewToSun[3].xyz;
    vec3 path=mat3(viewToSun)*d*metres;
    float energy=0.;
    for(int j=0;j<24;j++){
      float t=(float(j)+offset)/24.;
      vec3 q=start+path*t;
      float edge=max(abs(q.x-.5),abs(q.y-.5));
      float lit=texture(sunShadow,q);
      energy+=lit*(1.-smoothstep(.47,.5,edge))*(1.-.68*t);
    }
    float phase=.2+1.47*pow(max(dot(d,sunlight),0.),3.);
    return .0039*metres*phase*energy*daylight/24.;
  }
  void main(){
    vec2 center=(floor(uv0/texel)+.5)*texel;
    vec3 p=pointAt(center);
    float z=-p.z;
    float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    float scatter=mist(p,jitter);
    if(z>64.){gl_FragColor=vec4(1.,z,scatter,1.);return;}
    vec2 right=vec2(texel.x,0.),up=vec2(0.,texel.y);
    vec3 a=pointAt(center+right)-p,b=p-pointAt(center-right);
    vec3 c=pointAt(center+up)-p,d=p-pointAt(center-up);
    vec3 n=normalize(cross(abs(a.z)<abs(b.z)?a:b,abs(c.z)<abs(d.z)?c:d));
    float phi=6.2831853*jitter;
    vec2 dir=vec2(cos(phi),sin(phi));
    float radius=clamp(.145*z,.16,1.54);
    vec2 scale=radius/(2.*slope*z);
    float occ=0.;
    for(int i=0;i<14;i++) {
      float r=(float(i)+1.)/14.;
      vec3 diff=pointAt(center+dir*scale*(.018+.982*r*r))-p;
      float dsq=dot(diff,diff);
      float facing=max(0.,(dot(n,diff)-.0015*z)*inversesqrt(dsq+.000013)-.086);
      occ+=facing*max(0.,1.-dsq/(radius*radius));
      dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
    }
    gl_FragColor=vec4(clamp(1.-occ*.20,.33,1.),z,scatter,1.);
  }
`
const brightShader =
  common +
  `
  vec3 bright(vec2 xy){
    vec3 c=min(vec3(16.),texture2D(frame,xy).rgb);
    return c*smoothstep(.48,1.8,max(max(c.r,c.g),c.b));
  }
  void main(){
    vec2 d=texel*1.35;
    gl_FragColor=vec4(.25*(bright(uv0+d)+bright(uv0-d)+bright(uv0+vec2(d.x,-d.y))+bright(uv0+vec2(-d.x,d.y))),1.);
  }`
const blurShader =
  common +
  `
  uniform float spread;
  void main(){
    vec2 d=texel*spread;
    vec3 b=texture2D(halos,uv0+d).rgb+texture2D(halos,uv0-d).rgb+
      texture2D(halos,uv0+vec2(-d.x,d.y)).rgb+texture2D(halos,uv0+vec2(d.x,-d.y)).rgb;
    gl_FragColor=vec4(b*.25,1.);
  }`
const finishShader =
  common +
  `
  uniform bool withAO;
  void main(){
    float shading=1.,rays=0.;
    if(withAO){
      float z=depthAt(uv0);
      {
        float acc=.001,w=.001;
        for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
          vec2 o=vec2(float(i),float(j));
          vec3 sampleAO=texture2D(occlusion,uv0+o*texel*2.0).rgb;
          float weight=1./(1.+.42*dot(o,o)+125.*abs(z-sampleAO.g)/z);
          acc+=sampleAO.r*weight;rays+=sampleAO.b*weight;w+=weight;
        }
        rays/=w;
        shading=mix(acc/w,1.,smoothstep(32.,64.,z));
      }
    }
    vec3 colour=texture2D(frame,uv0).rgb;
    vec3 blur=.25*(texture2D(frame,uv0+vec2(texel.x,0.)).rgb+
                texture2D(frame,uv0-vec2(texel.x,0.)).rgb+
                texture2D(frame,uv0+vec2(0.,texel.y)).rgb+
                texture2D(frame,uv0-vec2(0.,texel.y)).rgb);
    colour+=clamp((colour-blur)*.19,-colour*.098,colour*.098);
    colour=colour*shading+rays*vec3(1.,.73,.41);
    vec3 glow=texture2D(halos,uv0).rgb;
    colour=colour*.974+glow*.108;
    float lum=luma(colour);
    colour=mix(vec3(lum),colour,.89);
    colour*=mix(vec3(.93,1.,1.08),vec3(1.04,1.,.96),smoothstep(.028,.67,lum));
    vec2 q=uv0-.5;
    colour*=1.-.35*dot(q,q);
    gl_FragColor=vec4(max(vec3(0.),colour),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`

function buffer() {
  return new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false })
}
export class Film {
  private frame = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    depthTexture: new T.DepthTexture(1, 1),
  })
  private ao = buffer()
  private lighting = new T.WebGLRenderTarget(1, 1, {
    count: 2, type: T.HalfFloatType, depthBuffer: false, minFilter: T.NearestFilter, magFilter: T.NearestFilter,
  })
  private ultra = false
  private history = new History()
  private local = new LocalLight()
  private resolved = [buffer(), buffer()]
  private a = buffer()
  private b = buffer()
  private view = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private params = {
    lightScale: { value: 2 },
    blocks: { value: this.local.blocks },
    blockOrigin: { value: this.local.origin },
    phaseOffset: { value: 0 },
    viewToPrevious: { value: this.history.motion },
    previous: { value: this.resolved[0].texture },
    resolved: { value: this.resolved[1].texture },
    reuse: { value: false },
    sunShadow: { value: null as T.DepthTexture | null },
    viewToSun: { value: new T.Matrix4() },
    sunlight: { value: new T.Vector3() },
    daylight: { value: 0 },
    clock: { value: 0 },
    viewToWorld: { value: new T.Matrix4() },
    weather: { value: null as T.Data3DTexture | null },
    bounce: { value: this.lighting.textures[1] },
    frame: { value: this.frame.texture },
    depthTex: { value: this.frame.depthTexture },
    texel: { value: new T.Vector2() },
    slope: { value: new T.Vector2() },
    zNear: { value: 0.03 },
    zFar: { value: 960 },
    occlusion: { value: this.ao.texture },
    halos: { value: this.a.texture },
    spread: { value: 0 },
    withAO: { value: true },
  }
  private programs = [aoShader, brightShader, blurShader, finishShader, common + indirect,
    common + grade, common + temporal + illuminate].map(
    (fragmentShader) =>
      new T.ShaderMaterial({
        uniforms: this.params,
        depthTest: false,
        depthWrite: false,
        vertexShader: 'varying vec2 uv0; void main(){uv0=uv;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader,
      }),
  )
  private quad = new T.Mesh(new T.PlaneGeometry(2, 2), this.programs[0])
  private enabled = false
  private msaa = false
  private renderer: T.WebGLRenderer
  constructor(renderer: T.WebGLRenderer) {
    this.renderer = renderer
    this.quad.frustumCulled = false
    const gl = renderer.getContext() as WebGL2RenderingContext
    this.msaa = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)?.includes(4)
  }
  resize(camera: T.PerspectiveCamera, quality: Quality, weather: T.Data3DTexture | null) {
    const high = quality === 'high' || cinematic(quality)
    const full = quality === 'extreme'
    this.enabled = quality !== 'low' && this.renderer.extensions.has('EXT_color_buffer_float')
    if (this.ultra && (!this.enabled || !cinematic(quality))) this.local.dispose()
    this.ultra = this.enabled && cinematic(quality)
    this.params.weather.value = weather
    const { width, height } = this.renderer.domElement
    const x = this.enabled ? width : 1,
      y = this.enabled ? height : 1
    // A 4x multisample floating-point frame at Retina resolution can use
    // more than 300 MB. Native pixels take priority at that resolution.
    const samples = high && this.msaa && x * y < 2900000 ? 4 : 0
    this.reset()
    for (const target of this.resolved) target.setSize(this.ultra ? x : 1, this.ultra ? y : 1)
    if (this.frame.samples !== samples) this.frame.dispose()
    this.frame.samples = samples
    this.frame.setSize(x, y)
    this.params.lightScale.value = full ? 1 : 2
    const scale = this.enabled && high ? 1 / this.params.lightScale.value : 0
    const w = Math.max(1, Math.ceil(x * scale)), h = Math.max(1, Math.ceil(y * scale))
    this.ao.setSize(this.ultra ? 1 : w, this.ultra ? 1 : h)
    this.lighting.setSize(this.ultra ? w : 1, this.ultra ? h : 1)
    this.params.occlusion.value = this.ultra ? this.lighting.texture : this.ao.texture
    this.ao.texture.minFilter = this.ao.texture.magFilter = T.NearestFilter
    this.a.setSize(Math.ceil(x / 4), Math.ceil(y / 4))
    this.b.setSize(Math.ceil(x / 4), Math.ceil(y / 4))
    const u = this.params
    u.texel.value.set(1 / x, 1 / y)
    u.zNear.value = camera.near
    u.zFar.value = camera.far
    u.slope.value.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5])
    u.withAO.value = high
  }
  reset() {
    this.history.step = 0
    this.local.invalidate()
  }
  render(scene: T.Scene, camera: T.Camera, sun: T.DirectionalLight, dark: number, time: number, terrain: Uint8Array) {
    const r = this.renderer
    r.setRenderTarget(this.enabled ? this.frame : null)
    r.clear()
    if (this.ultra) this.history.begin(camera, this.frame.width, this.frame.height)
    try {
      r.render(scene, camera)
    } finally {
      if (this.ultra) this.history.end(camera)
    }
    if (!this.enabled) return
    const pass = (i: number, target: T.WebGLRenderTarget | null) => {
      this.quad.material = this.programs[i]
      this.quad.material.uniformsNeedUpdate = true
      r.setRenderTarget(target)
      r.render(this.quad, this.view)
    }
    if (this.params.withAO.value) {
      const u = this.params
      u.sunShadow.value = sun.shadow.map?.depthTexture ?? null
      u.viewToSun.value.multiplyMatrices(sun.shadow.matrix, camera.matrixWorld)
      u.sunlight.value
        .subVectors(sun.position, sun.target.position)
        .transformDirection(camera.matrixWorldInverse)
      u.daylight.value = u.sunShadow.value ? sun.intensity / 3.45 : 0
      if (this.ultra) {
        this.local.sync(terrain, camera.position)
        u.viewToWorld.value.copy(camera.matrixWorld)
        u.daylight.value = u.sunShadow.value ? 1 - dark : 0
        u.clock.value = time
        u.phaseOffset.value = (this.history.step * .61803399) % 1
        pass(4, this.lighting)
        const write = this.history.step % 2
        u.reuse.value = this.history.valid
        u.previous.value = this.resolved[1 - write].texture
        pass(6, this.resolved[write])
        u.resolved.value = this.resolved[write].texture
      } else pass(0, this.ao)
    }
    pass(1, this.a)
    for (let i = 0; i < 4; i++) {
      this.params.spread.value = [2.5, 5.5, 9.5, 15.5][i] * (this.frame.height / 1080)
      this.params.halos.value = (i % 2 ? this.b : this.a).texture
      pass(2, i % 2 ? this.a : this.b)
    }
    this.params.halos.value = this.a.texture
    pass(this.ultra ? 5 : 3, null)
  }
  dispose() {
    this.local.dispose()
    for (const asset of [this.frame, this.ao, this.lighting, ...this.resolved, this.a, this.b,
      this.quad.geometry, ...this.programs])
      asset.dispose()
  }
}
