import * as T from 'three'

// An eight-sample, zero-centroid Halton cycle. Only the world projection
// jitters. Picking, first-person tools, HUD and the saved camera stay still.
export const samples = Array.from({ length: 8 }, (_, i) => {
  const radical = (base: number) => {
    let x = i + 1, value = 0
    for (let f = 1 / base; x; f /= base) {
      value += (x % base) * f
      x = Math.floor(x / base)
    }
    return value
  }
  return new T.Vector2(radical(2) - .4453125, radical(3) - .5)
})

export class History {
  readonly projection = new T.Matrix4()
  readonly previous = new T.Matrix4()
  readonly motion = new T.Matrix4()
  readonly eye = new T.Vector3()
  step = 0
  valid = false

  begin(cam: T.Camera, width: number, height: number) {
    if (this.eye.distanceToSquared(cam.position) > 9) this.step = 0
    this.eye.copy(cam.position)
    this.valid = this.step > 0
    // Reproject an unjittered pixel into the previous camera. Its depth
    // comes from this frame's subpixel sample. Doing this in view space
    // avoids precision loss from the short near plane on ultrawide screens.
    this.motion.multiplyMatrices(this.previous, cam.matrixWorld)
    this.previous.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    this.projection.copy(cam.projectionMatrix)
    const shift = samples[this.step++ % samples.length]
    cam.projectionMatrix.elements[8] += 2 * shift.x / width
    cam.projectionMatrix.elements[9] += 2 * shift.y / height
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()
  }
  end(cam: T.Camera) {
    cam.projectionMatrix.copy(this.projection)
    cam.projectionMatrixInverse.copy(this.projection).invert()
  }
}

// Store the *lit* HDR result before bloom, with linear depth in alpha.
// Clamp reprojected colour to local bounds to reject disocclusions and
// animation with no per-object velocity (needles, splashes and particles).
export const temporal = /* glsl */ `
  uniform sampler2D previous;
  uniform mat4 viewToPrevious;
  uniform bool reuse;

  vec3 accumulate(vec3 lit, float z) {
    if (!reuse) return lit;
    vec3 p = vec3((2.*uv0-1.)*slope,-1.)*z;
    vec4 clip = viewToPrevious * vec4(p,z>zFar*.985 ? 0. : 1.);
    vec2 uv = .5+.5*clip.xy/clip.w;
    if (clip.w<.01 || any(greaterThanEqual(abs(uv-.5),vec2(.5)))) return lit;
    vec4 last = texture2D(previous,uv);
    float dz = abs(last.a - (z>zFar*.985 ? z : clip.w)) / max(.4,z);
    float reject = smoothstep(.006,.05,dz);
    if (reject >= 1.) return lit;
    vec3 mid = texture2D(frame,uv0).rgb;
    vec3 lo = mid, hi = mid;
    for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++) {
      vec3 value = texture2D(frame, uv0+vec2(float(i),float(j))*texel).rgb;
      lo = min(lo,value);
      hi = max(hi,value);
    }
    vec3 pad = .004+.052*lit;
    vec3 history = clamp(last.rgb,lit+lo-mid-pad,lit+hi-mid+pad);
    float shift = length((uv-uv0)/texel);
    float radiance = abs(luma(lit-history))/(luma(history+lit)+.05);
    float amount = mix(.88,.58,smoothstep(.08,5.,shift));
    amount *= 1.-.66*smoothstep(.25,.68,radiance);
    return mix(lit,history,amount*(1.-reject));
  }
`
