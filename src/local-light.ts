import * as T from 'three'
import { W, D, H, idx } from '../shared/terrain.ts'

const edge = 64
// The 64 m cube follows the eye on an 8 m grid. At least 28 m remain
// on every side, covering visible points up to 16 m plus a 12 m ray.
// Retain the x,z,y memory order so we can copy whole rows per upload.
export class LocalLight {
  private bytes = new Uint8Array(edge ** 3)
  readonly blocks = new T.Data3DTexture(this.bytes, edge, edge, edge)
  readonly origin = new T.Vector3(Infinity, 0, 0)
  constructor() {
    this.blocks.format = T.RedFormat
    this.blocks.minFilter = this.blocks.magFilter = T.NearestFilter
  }
  invalidate() {
    this.origin.x = Infinity
  }
  sync(terrain: Uint8Array, eye: T.Vector3) {
    const x = Math.round(eye.x / 8) * 8 - edge / 2
    const y = Math.round(eye.y / 8) * 8 - edge / 2
    const z = Math.round(eye.z / 8) * 8 - edge / 2
    if (x === this.origin.x && y === this.origin.y && z === this.origin.z) return
    this.origin.set(x, y, z)
    const left = Math.max(x, 0), width = Math.min(W, x + edge) - left
    const bottom = Math.max(0, Math.min(-y, edge)) * edge * edge
    this.bytes.fill(1, 0, bottom)
    this.bytes.fill(0, bottom)
    if (width > 0) {
      for (let j = Math.max(y, 0); j < Math.min(y + edge, H); j++) {
        for (let k = Math.max(z, 0); k < Math.min(z + edge, D); k++) {
          const start = idx(left, j, k)
          const dest = ((j - y) * edge + k - z) * edge + left - x
          this.bytes.set(terrain.subarray(start, start + width), dest)
        }
      }
    }
    this.blocks.needsUpdate = true
  }
  dispose() {
    this.blocks.dispose()
    this.invalidate()
  }
}

// Sample cosine-weighted directions around the visible normal. Trace the
// live, editable volume even when the hit is behind the camera. Project
// the last empty point into the sun map to reject unlit cave walls.
export const traceLight = /* glsl */ `
  uniform highp sampler3D blocks;
  uniform vec3 blockOrigin;
  vec4 traceLight(vec3 p, vec3 n, float seed) {
    float dist = length(p);
    if (dist >= 16. || daylight < .01) return vec4(0.);
    vec3 w = (viewToWorld * vec4(p,1.)).xyz - blockOrigin;
    vec3 tangent = normalize(cross(n,abs(n.y) < .95 ? vec3(0.,1.,0.) : vec3(1.,0.,0.)));
    vec3 bitangent = cross(n,tangent);
    vec4 energy = vec4(0.);
    for (int j=0;j<5;j++) {
      float r = (float(j)+fract(seed*7.3))*.2;
      float a = seed*6.2831853+float(j)*2.399963;
      vec3 dir = n*sqrt(1.-r)+sqrt(r)*(cos(a)*tangent+sin(a)*bitangent);
      vec3 start = w + mat3(viewToWorld)*n*.42;
      vec3 stepDir = mat3(viewToWorld)*dir;
      for (int k=0;k<12;k++) {
        float s = .67 + .82*fract(seed*3.7+float(j)*.346) + float(k)*.89;
        ivec3 cell = ivec3(floor((start+s*stepDir).xzy));
        float id = texelFetch(blocks,cell,0).r*255.;
        if (id < .5) continue;
        float weight = (1.-smoothstep(4.,12.,s))*smoothstep(.7,2.,s);
        vec3 q = p + .42*n + (s-.83)*dir;
        vec3 sun = (viewToSun*vec4(q,1.)).xyz;
        float visibility = texture(sunShadow,sun);
        float incidence = max(0.,dot(-dir,sunlight));
        vec3 albedo = id<1.5 ? vec3(.40,.244,.122) :
            id<2.5 ? vec3(.38,.357,.312) : vec3(.225,.213,.204);
        energy.rgb += weight*albedo*visibility*(.18+.82*incidence);
        energy.a += weight;
        break;
      }
    }
    return energy*(.2*daylight*(1.-smoothstep(10.,16.,dist)));
  }
`
