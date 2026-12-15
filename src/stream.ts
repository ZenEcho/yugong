import { waterfall as falls, topStep } from '../shared/world.ts'
import * as T from 'three'
import { get, noise, originalHeight } from '../shared/terrain.ts'

const x0 = falls.x,
  source = falls.head,
  across = 22
const levels = [0, 13, 24, 41, 64, 87, 105, 123]
// A single small texture carries the crest height, bubbles and the
// horizontal slope of the surface. Mips filter the thin threads at range.
function turbulence() {
  const n = 256
  const data = new Uint8ClampedArray(n * n * 4)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (x + y * n) * 4
    const u = x / 16, v = y / 16
    const a = noise(u, v) + 0.55 * noise(2 * u, 2 * v) + 0.32 * noise(4 * u, 4 * v)
    const b = noise(8 * u, 8 * v)
    data[i] = 128 + 73 * a + 14 * b
    data[i + 1] = 255 - 680 * Math.abs(noise(u * 3, v * 3) + 0.3 * b)
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (x + y * n) * 4
    data[i + 2] = x === 0 || x === n - 1 ? 128 : 128 + 3 * (data[i - 4] - data[i + 4])
    data[i + 3] = y === 0 || y === n - 1 ? 128 : 128 + 3 * (data[i - n * 4] - data[i + n * 4])
  }
  const texture = new T.DataTexture(new Uint8Array(data.buffer), n, n)
  texture.wrapS = texture.wrapT = T.MirroredRepeatWrapping
  texture.magFilter = T.LinearFilter
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.generateMipmaps = texture.needsUpdate = true
  return texture
}
function bank(x: number, y: number) {
  for (let z = topStep; z > falls.back; z--) if (originalHeight(x, z) > y) return z
  return falls.back
}

// Three bands of moving water: a wet backing, streaks in free fall, and
// short-lived white foam where the sheet hits a ledge. Coordinates along
// the fall are measured in metres, including the lengths of sloping runs.
const ripples = `
  uniform float t;
  varying vec2 v;
  #ifdef CASCADE
  uniform sampler2D current, sky;
  uniform vec3 sunlight;
  vec4 water(vec2 p) {
    vec4 tile = texture2D(current, p);
    tile.ba = (tile.ba - .5) * sign(.5 - fract(p*.5));
    return tile;
  }
  #endif
  float hash(vec2 p){
    vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
  }
  float noise2(vec2 p) {
    vec2 i=floor(p),b=fract(p); b=b*b*(3.-2.*b);
    return mix(mix(hash(i),hash(i+vec2(1,0)),b.x),mix(hash(i+vec2(0,1)),hash(i+1.),b.x),b.y);
  }
`
const threads = `
  varying vec3 world;
  vec4 cascade() {
    // The main channels stay mostly fixed to the rock. Their much
    // smaller filaments and air pockets fall at different velocities.
    float u = v.x;
    float d = v.y;
    float splash = 1.-smoothstep(.0, 1.25, world.y);
    float rush = max(splash, .65 * foam);
    float curl = water(vec2(u*1.2, d*.027 - t*.052)).r - .5;
    float lane = u + curl * (.018 + .016*rush);
    float volume = water(vec2(lane*.56, d*.007 - t*.002)).r;
    vec4 sheet = water(vec2(lane*2.3, (d-t*7.4)*.035));
    vec4 jet = water(vec2(10.7*lane + .06*curl, (d-t*9.1)*.11));
    vec4 fine = water(vec2(33.*lane + .13*sheet.r, (d-t*8.8)*.38));
    vec4 froth = water(vec2(u*7., (d-t*5.7)*.52) + .09*sheet.ba);
    vec4 plume = water(vec2(u*1.6, d*.18-t*.69) + .09*jet.ba);
    vec4 drops = water(vec2(u*26., d*2.6-t*1.7) + .13*froth.ba);
    float body = .42*volume + .33*sheet.r + .16*jet.r + .09*fine.r;
    float edge = min(u, 1.-u) + .13*(body-.5) + .038*curl;
    float cover = smoothstep(.018, .164, edge + .15*(plume.r-.5));
    float stream = smoothstep(.365,.615, body + .038*rush + .14*(plume.r-.5));
    float fizz = smoothstep(.29,.78, froth.r + .18*froth.g + .24*jet.r - .12);
    float air = mix(stream, fizz, .29*rush);
    float veil = smoothstep(.28, .47, body) * cover;
    float opacity = (.29 + .5*air + .19*rush) * veil + .12*cover;
    float brightness = .48 + .32*volume + .18*sheet.r + .62*(fine.r-.5) + .25*jet.b;
    brightness += rush * (.75*(froth.r-.5) + .2*froth.g + .57*(drops.r-.5));
    vec3 deep = vec3(.043,.108,.115) * (.75 + .46*sheet.r);
    vec3 white = vec3(.79,.94,1.) * brightness;
    vec3 c = mix(deep, white, .06 + .82 * air);
    c += vec3(1.,.88,.69) * (.21 + .87*air) * smoothstep(.56,.85, jet.r + .56*fine.b);
    float spray = smoothstep(.4,.88, plume.r + .28*drops.r + .17*drops.g) * (.26 + .74*rush);
    c = mix(c, white, min(.87,splash*.42+spray*.73));
    opacity += .69*spray * (1.-opacity) * smoothstep(.0,.12,edge);
    opacity = max(opacity,.78*splash*cover);
    opacity *= .67 + .26*air;
    opacity *= smoothstep(0.,.078,min(u,1.-u));
    return vec4(c, min(1.,opacity) * smoothstep(.03,1.2,d) * smoothstep(.0,.45,world.y));
  }
`
const waterfall = new T.Color(0x95bdbe)
function curtain() {
  const mat = new T.ShaderMaterial({
    uniforms: { t: { value: 0 }, tint: { value: waterfall } },
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute float splash;
      varying float foam;
      varying vec2 v;
      uniform float t;
      #ifdef CASCADE
        varying vec3 world;
      #endif
      void main(){
        v=uv; foam=splash;
        vec3 p=position;
        #ifdef CASCADE
        p.z += .105*sin(v.x*43.+.76*sin(v.y*.86-t*5.8)) + .072*sin(v.x*92.+v.y*.5-t*3.6);
        p.x += .12*foam*sin(v.x*16.+v.y*2.-t*8.);
        world = p;
        #else
        p.z+=.072*sin(v.x*46.+v.y*1.6-t*8.)+.038*sin(v.x*91.-t*5.);
        #endif
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:
      ripples +
      `
      varying float foam;
      uniform vec3 tint;
      #ifdef CASCADE
        ${threads}
      #endif
      void main(){
        #ifdef CASCADE
        gl_FragColor = cascade();
        #else
        float lane=v.x+.026*sin(v.y*.45+t*.27)+.016*sin(v.y*.92-v.x*14.);
        float d=v.y-t*5.8;
        float base=noise2(vec2(lane*18.,v.y*.095-t*.13));
        float mid=noise2(vec2(lane*42.,d*.48));
        float fine=noise2(vec2(lane*175.,(v.y-t*7.9)*1.1));
        float flecks=noise2(vec2(lane*85.,d*5.1));
        float edge=min(lane,1.-lane);
        float width=smoothstep(.005,.185,edge+.062*(mid-.6));
        float band=smoothstep(.06,.37,edge);
        float silk=(base*.42+mid*.28+fine*.19+flecks*.11);
        float jets=smoothstep(.41,.79,silk+.08*foam);
        float frost=smoothstep(.30,.84,flecks)*foam;
        float veil=.22*width*(1.-band);
        float body=width*(.11+band*.17+.78*jets+frost*.34);
        float opacity=clamp(veil+body,0.,.95)*smoothstep(.1,1.8,v.y);
        vec3 c=mix(vec3(.061,.126,.126),tint,smoothstep(.09,.56,silk)*width);
        c=mix(c,vec3(.9,1.,1.),clamp(.88*jets+.45*frost,0.,1.));
        gl_FragColor=vec4(c,opacity);
        #endif
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  mat.forceSinglePass = true
  return mat
}

const turbulencePool = `
  uniform float run;
  vec4 poolWater() {
    // Metres from the plunging sheet. The break is a line, not a point.
    vec2 p = v*vec2(7.4,-6.) + vec2(0.,1.35);
    vec2 bend = vec2(p.x-clamp(p.x,-2.,2.),p.y);
    float dist = length(bend);
    vec2 radial = bend/max(dist,.001);
    vec4 swell = water(.16*p - vec2(.03,.14)*t);
    vec4 chop = water(.52*p + .1*swell.ba + vec2(.15,-.23)*t);
    vec4 ripples = water(1.47*p + .12*chop.ba - vec2(.1,.27)*t);
    vec4 spray = water(3.12*p + .12*ripples.ba - vec2(.05,.46)*t);
    float shore = length(v*vec2(1.06,1.12)) + .17*noise2(v*5.) + .055*swell.r;
    float fade = 1.-smoothstep(.87,1.04,shore);
    float energy = 1.-smoothstep(.0,3.6, dist + 1.4*(swell.r-.5));
    float wave = cos(13.*dist - t*8.6 + 6.*swell.r + 1.5*chop.r);
    vec2 gradient = .52*swell.ba + .42*chop.ba + .22*ripples.ba + .12*spray.ba;
    gradient += radial * (.075 + .13*energy)*wave;
    gradient *= 1.1 + .96*energy;
    vec3 n = normalize(vec3(gradient.x,1.,gradient.y));
    vec3 look = normalize(eye);
    vec3 ray = reflect(-look,n);
    vec2 uv = vec2(atan(ray.z,ray.x)*.15915494+.145, .57 + asin(clamp(ray.y,0.,.99999))*.27);
    vec3 horizon = mix(vec3(.51,.66,.76), vec3(.11,.22,.36), smoothstep(0.,.9,ray.y));
    vec3 reflection = horizon + .35*texture2D(sky,uv,1.5).rgb;
    // Intersect the reflected ray with the foot of the waterfall. The
    // same current flows through this reflection and the moving curtain.
    float reach = p.y / max(.035,-ray.z);
    vec2 hit = vec2(p.x,0.) + ray.xy*reach;
    vec2 flow = vec2(.5+hit.x*.106,run-hit.y-t*7.4);
    float silver = water(flow*vec2(2.3,.035)).r;
    float bank = smoothstep(.07,.56,-ray.z) * (1.-smoothstep(.61,.92,ray.y));
    float splash = (1.-smoothstep(2.,4.6,abs(hit.x))) * (1.-smoothstep(4.,11.,hit.y));
    vec3 cliff = vec3(.079,.088,.089) + vec3(.85,.94,1.) * splash * (.35+1.4*silver);
    reflection = mix(reflection,cliff,bank);
    float fresnel = .021 + .979*pow(1.-clamp(dot(n,look),0.,1.),5.);
    vec3 deep = mix(vec3(.006,.021,.032),vec3(.033,.153,.115), .38*swell.r + .38*chop.r + .26*energy);
    vec3 c = mix(deep,reflection,fresnel);
    float highlight = max(0., dot(ray,sunlight));
    c += vec3(1.,.83,.57)*(.33*pow(highlight,64.) + 6.*pow(highlight,620.));
    // Bubbles concentrate in the troughs and split into little eddies
    // away from the churn. Let the riverbed show through at the shore.
    float froth = .43*chop.r + .29*ripples.r + .18*spray.r + .15*ripples.g;
    float bubbles = smoothstep(.76,1.14, froth + .73*energy + .092*wave);
    c = mix(c, vec3(.79,.96,1.)*(.23+.68*spray.r+.31*spray.g),bubbles);
    return vec4(c, fade * mix(.84,1.,max(bubbles,fresnel)) * (1.-.5*smoothstep(.5,.96,shore)));
  }
`

function basin() {
  const material = new T.ShaderMaterial({
    uniforms: { t: { value: 0 }, run: { value: 0 } },
    depthWrite: false,
    transparent: true,
    vertexShader: `
      varying vec2 v;
      varying vec3 eye;
      uniform float t;
      void main(){
        v=uv*2.-1.;
        vec4 world=modelMatrix*vec4(position,1.);
        #ifdef CASCADE
          float r = length(vec2(position.x-clamp(position.x,-2.,2.),position.z+1.35));
          float wave = sin(r*13.-8.6*t + 1.3*sin(position.x*3.5+t));
          world.y += .017 + .013*wave + (.1+.08*wave) * (1.-smoothstep(.0,1.35,r));
        #endif
        eye=cameraPosition-world.xyz;
        gl_Position=projectionMatrix*viewMatrix*world;
      }`,
    fragmentShader:
      ripples +
      `
      varying vec3 eye;
      #ifdef CASCADE
        ${turbulencePool}
      #endif
      void main(){
        #ifdef CASCADE
        gl_FragColor = poolWater();
        #else
        vec2 p=v*vec2(1.06,1.12);
        float shore=length(p)+.16*noise2(v*5.)+.04*noise2(v*16.);
        float fade=1.-smoothstep(.91,1.04,shore);
        float surface=noise2(v*vec2(22.,33.)+vec2(t*.5,-t*.6));
        float a=noise2(v*vec2(28.,91.)-t*.88);
        float impact=length((v-vec2(-.05,.27))*vec2(1.,1.35));
        float wave=sin(impact*74.-t*10.+surface*4.+a*2.9);
        float glint=smoothstep(.66,.98,.51*a+.48*surface+.15*wave);
        float chop=(1.-smoothstep(.14,.49,impact))*(.54*surface+.56*a+.13*wave);
        float grazing=pow(1.-abs(normalize(eye).y),3.);
        vec3 deep=mix(vec3(.019,.083,.071),vec3(.11,.25,.22),surface);
        vec3 c=mix(deep,vec3(.35,.46,.48),.12+.36*grazing+.09*wave);
        c+=vec3(.44,.51,.49)*glint;
        c=mix(c,vec3(.88,.98,.99),smoothstep(.15,.65,chop));
        gl_FragColor=vec4(c,fade*(.91-.35*smoothstep(.57,.99,shore)));
        #endif
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const pool = new T.Mesh(new T.PlaneGeometry(14.8, 12).rotateX(-Math.PI / 2), material)
  pool.renderOrder = 1
  return pool
}

function droplets(dense = false) {
  const g = new T.BufferGeometry(),
    points = [],
    speeds = []
  for (let i = 0; i < levels.length * (dense ? 512 : 76); i++) {
    const a = i * 2.3999632,
      size = 0.36 + (0.63 * ((i * 127) % 101)) / 101
    points.push(0, 0, 0)
    const offset = dense ? (i * 0.754877666) % 1 : ((i * 173) % 211) / 211
    speeds.push(size * Math.cos(a), size, size * Math.sin(a), offset)
  }
  g.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  g.setAttribute('launch', new T.Float32BufferAttribute(speeds, 4))
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    defines: dense ? { CASCADE: 1 } : {},
    uniforms: { t: { value: 0 } },
    vertexShader: `
      uniform float t;
      attribute vec4 launch;
      varying float life;
      void main(){
        #ifdef CASCADE
        float duration = .27 + .69*launch.y*launch.y;
        float age = fract(launch.w+t/duration)*duration;
        vec3 p = position + vec3(launch.x*1.6,4.905*(duration-age),launch.z*1.72+1.28)*age;
        vec4 mv = modelViewMatrix*vec4(p,1.);
        gl_Position = projectionMatrix*mv;
        gl_PointSize = clamp((7.+17.*launch.w)/max(.1,-mv.z),.9,6.);
        life = .65*(1.-smoothstep(.6,1.,age/duration));
        #else
        float f=fract(launch.w+t*(.73+.62*launch.y));
        vec3 p=position+vec3(launch.x*2.2,launch.y*6.9,launch.z*1.9+.72)*f;
        p.y-=6.9*f*f;
        vec4 mv=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*mv;
        gl_PointSize=clamp(31./max(.1,-mv.z),.9,7.);
        life=(1.-f)*.66;
        #endif
      }`,
    fragmentShader: `
      varying float life;
      void main(){
        gl_FragColor=vec4(.84,.96,1.,life*(1.-smoothstep(.18,.5,length(gl_PointCoord-.5))));
        #include <colorspace_fragment>
      }`,
  })
  const spray = new T.Points(g, mat)
  spray.renderOrder = 3
  return spray
}

// Detached jets keep a rounded silhouette even when looking along the cliff.
// Their centrelines follow the same excavated bank as the underlying runoff.
const lanes = [2, 4, 6, 8, 11, 13, 15, 17, 20]
const sides = 12
function freeFall(uniforms: T.ShaderMaterial['uniforms']) {
  const geometry = new T.BufferGeometry()
  const points = lanes.length * sides * (source + 1)
  const index: number[] = []
  for (let i = 0; i < points; i++) {
    if (Math.floor(i / sides) % (source + 1) === source) continue
    const next = i % sides === sides - 1 ? i + 1 - sides : i + 1
    index.push(i, next, i + sides, next, next + sides, i + sides)
  }
  geometry.setIndex(index)
  geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(points * 3), 3))
  geometry.setAttribute('uv', new T.BufferAttribute(new Float32Array(points * 2), 2))
  geometry.setAttribute('spray', new T.BufferAttribute(new Float32Array(points * 3), 3))
  const material = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    defines: { CASCADE: 1 },
    vertexShader: `
      uniform float t;
      attribute vec3 spray;
      varying vec2 v;
      varying vec3 surface;
      varying float foam, facing;
      void main() {
        v = uv;
        foam = spray.z;
        float drop = uv.y - 7.9*t;
        float pulse = .16*sin(drop*2.18 + uv.x) + .096*sin(drop*5.2 - uv.x*9.);
        vec3 p = position;
        p.xz += spray.xy * (1. + pulse);
        p.x += .08*sin(uv.x*8. + drop*.73);
        surface = p;
        facing = dot(normalize(cameraPosition.xz-p.xz), normalize(spray.xy));
        gl_Position = projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader: ripples + `
      varying vec3 surface;
      varying float foam, facing;
      void main() {
        float u = v.x + dot(surface.xz, vec2(.37,.25));
        float d = v.y - 7.9*t;
        vec4 channel = water(vec2(u*.36, d*.061));
        vec4 fibres = water(vec2(u*2.4 + .06*channel.b, d*.23));
        vec4 air = water(vec2(u*3.2, d*.62) + fibres.ba*.05);
        float width = smoothstep(.08,.92, facing + .41*(air.r-.5));
        float body = .45*channel.r + .32*fibres.r + .23*air.r + .066*foam;
        float alpha = width * smoothstep(.45,.71,body) * (.47 + .1*foam);
        alpha *= smoothstep(.4,3.,v.y) * smoothstep(-.17,.64,surface.y + air.r*.34);
        vec3 c = mix(vec3(.09,.21,.24), vec3(.78,.94,1.), .32 + .39*foam);
        c *= .05 + .99*fibres.r + .52*air.r + .41*air.g;
        gl_FragColor = vec4(c,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const jets = new T.Mesh(geometry, material)
  jets.renderOrder = 2.5
  return jets
}

function followBank(jets: T.BufferGeometry, sheet: T.BufferGeometry) {
  const { position, uv, spray } = jets.attributes
  const flow = sheet.attributes
  let vertex = 0
  for (const lane of lanes) {
    for (let row = 0; row <= source; row++) {
      const sample = row * (across + 1) + lane
      const distance = flow.uv.getY(sample)
      const run = flow.splash.getX(sample)
      const phase = lane * 1.75 + distance * 0.45
      const spread = Math.sin(Math.PI * lane / across)
      const radius = (0.15 + 0.23 * spread + 0.18 * run) * (1 + 0.3 * Math.sin(phase))
      const x = flow.position.getX(sample) + 0.22 * Math.sin(phase)
      const z = flow.position.getZ(sample) + 0.37 + run * 0.32 + 0.31 * Math.cos(phase * 0.54)
      for (let j = 0; j < sides; j++, vertex++) {
        const angle = 2 * Math.PI * j / sides
        position.setXYZ(vertex, x, flow.position.getY(sample), z)
        uv.setXY(vertex, lane, distance)
        spray.setXYZ(vertex, 1.25 * radius * Math.cos(angle), radius * Math.sin(angle), run)
      }
    }
  }
  position.needsUpdate = uv.needsUpdate = spray.needsUpdate = true
  jets.computeBoundingSphere()
  jets.boundingSphere!.radius += 1.5
}

export class Stream {
  // XZ at the centre of each metre of falling water. The cliff shader
  // samples this same line, including after players reshape the bank.
  readonly centerline = new Float32Array((source + 1) * 2)
  geometry = new T.PlaneGeometry(1, 1, across, source)
  flow = new T.Mesh(this.geometry, curtain())
  private pool = basin()
  private spray = droplets()
  private jets?: ReturnType<typeof freeFall>
  private a: Uint8Array
  private root = new T.Group()
  private foam: T.Sprite[] = []
  private billows: T.Sprite[] = []
  private base = Array.from({ length: source + 1 }, (_, i) => bank(x0, i))
  private banks = Array.from({ length: 13 }, (_, j) =>
    Array.from({ length: source + 1 }, (_, i) => bank(x0 + j - 6, i)),
  )
  private profile = new Float32Array((source + 1) * 13).fill(-1)
  private current: T.DataTexture | null = null

  setUltra(enabled: boolean, sky?: T.Texture, sunlight?: T.Vector3) {
    if (enabled === !!this.current) return
    this.current?.dispose()
    this.current = enabled ? turbulence() : null
    this.pool.geometry.dispose()
    this.pool.geometry = new T.PlaneGeometry(14.8, 12, enabled ? 128 : 1, enabled ? 112 : 1).rotateX(-Math.PI / 2)
    this.spray.removeFromParent()
    this.spray.material.dispose()
    this.spray.geometry.dispose()
    this.spray = droplets(enabled)
    this.root.add(this.spray)
    this.foam[0].visible = !enabled
    if (enabled) {
      this.jets = freeFall(this.flow.material.uniforms)
      this.root.add(this.jets)
      for (let i = 0; i < 24; i++) {
        const mist = new T.Sprite(this.foam[0].material.clone())
        mist.renderOrder = 4
        this.root.add(mist)
        this.billows.push(mist)
      }
    } else {
      this.retireJets()
      for (const mist of this.billows) {
        mist.removeFromParent()
        mist.material.dispose()
      }
      this.billows.length = 0
    }
    for (const material of [this.flow.material, this.pool.material]) {
      if (enabled) material.defines.CASCADE = 1
      else delete material.defines.CASCADE
      Object.assign(material.uniforms, {
        current: { value: this.current },
        sky: { value: sky ?? null },
        sunlight: { value: sunlight ?? new T.Vector3(0, 1, 0) },
      })
      material.needsUpdate = true
    }
    this.profile.fill(-1)
    this.sync()
  }

  constructor(scene: T.Scene, a: Uint8Array, mist: T.Texture) {
    this.a = a
    this.root.name = '听泉瀑'
    scene.add(this.root)
    this.flow.renderOrder = 2
    this.root.add(this.flow, this.pool, this.spray)
    this.geometry.setAttribute(
      'splash',
      new T.BufferAttribute(new Float32Array((across + 1) * (source + 1)), 1),
    )
    for (const y of levels) {
      const m = new T.Sprite(new T.SpriteMaterial({ map: mist, depthWrite: false, color: 0xeafaff }))
      m.scale.set(y ? 9 : 11, y ? 4 : 3, 1)
      m.renderOrder = 4
      this.root.add(m)
      this.foam.push(m)
    }
    this.sync()
  }

  sync() {
    this.root.visible = !!get(this.a, x0, source, this.base[source])
    if (!this.root.visible) {
      this.centerline.fill(-128)
      this.profile.fill(-1)
      return
    }
    // Only refresh vertices if excavation changed the actual watercourse.
    let changed = false
    for (let j = 0; j < 13; j++) {
      let front = falls.back
      for (let y = source; y >= 0; y--) {
        let z = this.banks[j][y]
        while (z > front && !get(this.a, x0 + j - 6, y, z)) z--
        front = Math.max(z, front)
        const k = 13 * y + j
        if (this.profile[k] !== front) changed = true
        this.profile[k] = front
      }
    }
    if (!changed) return
    const { position, uv, splash } = this.geometry.attributes
    const fall = (j: number, y: number) => this.profile[13 * Math.max(0, y) + j]
    let distance = 0,
      last = 0
    for (let y = source; y >= 0; y--) {
      const cx = x0 + 0.68 * Math.sin(y * 0.127) + 0.49 * Math.sin(y * 0.18 + 2.26)
      const w = 2.94 + (source - y) * 0.013 + 0.45 * Math.sin(y * 0.28)
      for (let j = 0; j <= across; j++) {
        const u = j / across,
          lateral = u * 2 - 1
        const x = cx + lateral * w,
          sample = Math.max(0, Math.min(11.999, x - x0 + 5.5)),
          col = Math.floor(sample)
        const depth = (h: number) => fall(col, h) * (1 - sample + col) + fall(col + 1, h) * (sample - col)
        const bank = depth(y)
        const run = Math.min(4, depth(y - 2) - bank)
        const curve = 0.46 * bank + 0.22 * depth(Math.min(source, y + 1)) + 0.32 * depth(y - 1)
        // Keep the edges in contact with the bank without moving the
        // centre of the channel shared by the cliff and the pool.
        const contact = this.current
          ? Math.min(1, y / 3, 9 * lateral * lateral) * (0.39 - 0.026 * run + 0.45 * lateral * lateral)
          : 0
        const z =
          Math.max(bank - 0.14, curve) - contact +
          1.44 +
          0.38 * run +
          0.29 * (1 - lateral * lateral) +
          0.11 * Math.sin(y * 0.75 + u * 23)
        const i = (source - y) * (across + 1) + j
        position.setXYZ(i, x, y === 0 ? -0.12 : y + 0.2, z)
        uv.setXY(i, u, distance)
        splash.setX(i, Math.min(1, run * 0.44 + (y < 3 ? 1 : 0)))
        if (j === across / 2) {
          this.centerline[y * 2] = x
          this.centerline[y * 2 + 1] = z
          if (y < source) distance += Math.hypot(1, z - last)
          last = z
          const level = levels.indexOf(y)
          if (level >= 0) {
            this.foam[level].position.set(x, y + 0.65, z + 0.39)
            const p = this.spray.geometry.attributes.position
            const count = p.count / levels.length
            for (let s = 0; s < count; s++) {
              const offset = this.current ? ((s * 0.618034) % 1 - 0.5) * 1.46 : Math.sin(s * 2.4) * 0.55
              p.setXYZ(level * count + s, x + offset * w, y + 0.18, z + 0.28)
            }
          }
          if (y === 0) this.pool.position.set(x, -0.012, z + 1.35)
        }
      }
      for (let j = 0; j <= across; j++) uv.setY((source - y) * (across + 1) + j, distance)
    }
    position.needsUpdate = uv.needsUpdate = splash.needsUpdate = true
    if (this.jets) followBank(this.jets.geometry, this.geometry)
    this.pool.material.uniforms.run.value = distance
    this.geometry.computeBoundingSphere()
    this.spray.geometry.attributes.position.needsUpdate = true
    this.spray.geometry.computeBoundingSphere()
  }

  tick(t: number) {
    this.flow.material.uniforms.t.value =
      this.pool.material.uniforms.t.value =
      this.spray.material.uniforms.t.value =
        t
    this.foam.forEach((m, i) => {
      m.material.opacity = (i ? 0.33 : 0.61) + Math.sin(i + t * 1.4) * 0.09
    })
    this.billows.forEach((m, i) => {
      const f = (i * 0.382 + t * (0.42 + 0.06 * (i % 4))) % 1
      if (i >= 15) {
        // Smaller bursts of spray where the long drop hits the first shelf.
        const lane = (source - 8) * (across + 1) + 3 + (i - 15) * 2
        const { position, splash } = this.geometry.attributes
        m.position.set(
          position.getX(lane) + f * Math.sin(i * 3.5),
          position.getY(lane) + f * (1.05 + 0.75 * Math.cos(i)),
          position.getZ(lane) + 0.3 + f * (1.4 + 0.48 * Math.cos(i)),
        )
        m.scale.set(1.4 + 1.6 * f, 0.6 + 1.2 * f, 1)
        m.material.opacity = 0.33 * splash.getX(lane) * Math.sin(Math.PI * f)
        return
      }
      const side = i / 7 - 1
      m.position.set(
        this.pool.position.x + side * (3.8 + 1.1 * f) + 0.35 * Math.sin(i + t),
        0.27 + f * (0.96 + 0.41 * Math.sin(i)),
        this.pool.position.z - 1 + f * (1 + 0.5 * Math.cos(i)),
      )
      m.scale.set(1.7 + 1.5 * f, 0.68 + 2 * f, 1)
      m.material.opacity = 0.34 * Math.sin(Math.PI * f)
    })
  }

  private retireJets() {
    if (!this.jets) return
    this.jets.removeFromParent()
    this.jets.geometry.dispose()
    this.jets.material.dispose()
    this.jets = undefined
  }

  dispose() {
    this.retireJets()
    this.current?.dispose()
    this.root.removeFromParent()
    for (const m of this.foam) m.material.dispose()
    for (const m of this.billows) m.material.dispose()
    for (const m of [this.flow, this.pool, this.spray]) {
      m.geometry.dispose()
      m.material.dispose()
    }
  }
}
