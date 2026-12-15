import * as T from 'three'

// One periodic volume shared between the high clouds and the fog pass.
// Bake octave interpolation once, so a march step needs only two lookups.
export function weatherVolume() {
  const size = 96
  let seed = 18373
  const data = new Uint8Array(size ** 3)
  for (const [cells, amplitude] of [[6, 120], [12, 69], [24, 38], [48, 26]]) {
    const row = cells + 1
    const field = new Float32Array(row ** 3)
    for (let z = 0; z < row; z++)
      for (let y = 0; y < row; y++)
        for (let x = 0; x < row; x++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
          field[x + (y + z * row) * row] = x === cells || y === cells || z === cells
            ? field[x % cells + (y % cells + (z % cells) * row) * row]
            : seed / 4294967296
        }
    const fade = (x: number) => x * x * (3 - 2 * x)
    const step = cells / size
    let i = 0
    for (let z = 0; z < size; z++) {
      const k = Math.floor(z * step)
      const w = fade(z * step - k)
      for (let y = 0; y < size; y++) {
        const j = Math.floor(y * step)
        const v = fade(y * step - j)
        for (let x = 0; x < size; x++) {
          const h = Math.floor(x * step)
          const u = fade(x * step - h)
          const q = h + row * (j + row * k)
          const r = q + row * row
          const low = (1 - v) * ((1 - u) * field[q] + u * field[q + 1]) +
            v * ((1 - u) * field[q + row] + u * field[q + row + 1])
          const high = (1 - v) * ((1 - u) * field[r] + u * field[r + 1]) +
            v * ((1 - u) * field[r + row] + u * field[r + row + 1])
          data[i++] += Math.round(amplitude * (low + (high - low) * w))
        }
      }
    }
  }
  const volume = new T.Data3DTexture(data, size, size, size)
  volume.format = T.RedFormat
  volume.minFilter = volume.magFilter = T.LinearFilter
  volume.wrapS = volume.wrapT = volume.wrapR = T.RepeatWrapping
  volume.needsUpdate = true
  return volume
}

// Distances in the upper layer are kilometres. March through the clouds
// front to back, sampling optical thickness toward the actual key light.
export const cloudSky = `
  varying vec3 ray;
  uniform highp sampler3D weather;
  uniform sampler2D clouds;
  uniform float uTime;
  uniform vec3 sunDir;

  float density(vec3 p) {
    float h = (p.y - 1.2) * 1.25;
    vec3 q = p * vec3(.173,.19,.173);
    q.xz += .033 * sin(8.4*q.zx + 11.*q.y);
    float bulk = texture(weather,q).r;
    float edge = texture(weather,q.zxy * 4.61).r;
    float erosion = texture(weather,q.yzx * 14.3).r;
    float shape = bulk + .395 * edge + .185 * erosion - .805;
    return max(0., shape - .088 * abs(h*2.-.88)) * smoothstep(0.,.12,h) * (1.-smoothstep(.6,1.,h));
  }

  vec3 skyLight(vec3 r) {
    float h = max(.0,r.y);
    float cosine = clamp(dot(r,sunDir),0.,1.);
    float aureole = pow(cosine,12.);
    vec2 uv = vec2(atan(r.z,r.x)*.15915494+.145 + uTime*.00004,.57+asin(min(h,.99999))*.27);
    // Avoid choosing the coarsest mip across the azimuth wrap.
    vec3 cirrus = textureLod(clouds,uv,1.).rgb;
    vec3 horizon = mix(vec3(.91,1.12,1.26),vec3(1.66,1.28,.81),pow(cosine,3.));
    vec3 zenith = vec3(.038,.141,.258) + .22 * cirrus;
    vec3 sky = mix(horizon, zenith, 1.-exp(-4.1*h));
    sky += vec3(1.,.602,.283) * (.48*aureole+1.32*pow(cosine,87.)+8.*pow(cosine,900.)
                           + 24.*smoothstep(.99992,.999983,cosine));
    if(h<=.1) return sky;
    vec3 eye = cameraPosition*.001 + vec3(.0013*uTime,0.,.00032*uTime);
    vec3 seed = fract(gl_FragCoord.xyx * vec3(.1031,.103,.0973));
    seed += dot(seed, seed.yzx + 33.33);
    float jitter = .29+.42*fract((seed.x + seed.y) * seed.z);
    float stride = .8/(float(CLOUD_STEPS)*max(.12,h));
    float start = (1.2-eye.y)/max(.12,h);
    vec3 col = vec3(0.);
    float tr = 1.;
    for(int i=0;i<CLOUD_STEPS;i++){
      vec3 p = eye + r*(start+(float(i)+jitter)*stride);
      float rho = density(p);
      if(rho <= .001) continue;
      float shade = density(p + .085*sunDir) + 1.8*density(p + .25*sunDir) + 2.4*density(p + .49*sunDir);
      float lit = exp(-shade*6.4);
      vec3 light = vec3(.19,.265,.36) * (.84+1.1*(p.y-1.2))
                 + vec3(1.,.773,.52) * (1.28+1.48*aureole)*lit;
      float alpha = 1.-exp(-rho*stride*40.);
      col += tr*light*alpha;
      tr *= 1.-alpha;
      if(tr<.012) break;
    }
    vec3 glare = vec3(1.,.65,.32)*(1.-tr)*1.3*pow(cosine,84.);
    return mix(sky,col+sky*tr+glare,smoothstep(.1,.38,h));
  }
`
