import { Color, Data3DTexture, RedFormat, Vector4 } from 'three'
import { LAYER, W, D } from '../shared/terrain.ts'

// Most cuts fit in 32³. Grow only the axes that longer galleries and chained
// hits need, reserving one empty texel on either side for the rim shader.
const initial = 32

export class CutMark {
  readonly origin = new Vector4(0, 0, 0, 0)
  readonly tint = new Color()
  private cells = new Uint8Array(initial ** 3)
  readonly mask = new Data3DTexture(this.cells, initial, initial, initial)
  private previous: number[] = []

  constructor() {
    this.mask.format = RedFormat
    this.mask.needsUpdate = true
  }

  // A positive w is the smooth palm radius, zero hides the mark, and
  // negative w selects the exact voxel footprint of an irregular cut.
  show(indices: number[], color: string) {
    if (!indices.length) {
      this.origin.w = 0
      return
    }
    this.tint.set(color)
    if (
      this.origin.w !== -1 ||
      indices.length !== this.previous.length ||
      indices.some((i, n) => i !== this.previous[n])
    ) {
      this.previous = indices
      let x0 = Infinity, y0 = Infinity, z0 = Infinity
      let x1 = 0, y1 = 0, z1 = 0
      for (const i of indices) {
        const x = i % W, y = Math.floor(i / LAYER), z = Math.floor(i / W) % D
        x0 = Math.min(x0, x - 1)
        y0 = Math.min(y0, y - 1)
        z0 = Math.min(z0, z - 1)
        x1 = Math.max(x1, x + 1)
        y1 = Math.max(y1, y + 1)
        z1 = Math.max(z1, z + 1)
      }
      const old = this.mask.image
      // A nine-hit shaft can be long but very thin. Don't retain the largest
      // extent on all three axes after the player looks in a new direction.
      const fit = (length: number, extent: number) => {
        const need = Math.max(initial, Math.ceil(extent / 16) * 16)
        return need > length || (length > 96 && length >= need * 3) ? need : length
      }
      const width = fit(old.width, x1 - x0 + 1)
      const height = fit(old.height, y1 - y0 + 1)
      const depth = fit(old.depth, z1 - z0 + 1)
      if (width !== old.width || height !== old.height || depth !== old.depth) {
        // Mesh uniforms retain this texture object across GL reallocations.
        this.mask.dispose()
        this.cells = new Uint8Array(width * height * depth)
        this.mask.image = { data: this.cells, width, height, depth }
      } else this.cells.fill(0)
      for (const i of indices) {
        const x = i % W, y = Math.floor(i / LAYER), z = Math.floor(i / W) % D
        this.cells[x - x0 + width * (y - y0 + height * (z - z0))] = 255
      }
      this.origin.set(x0, y0, z0, -1)
      this.mask.needsUpdate = true
    }
  }
}

export const cutShader = `
  uniform vec4 cutOrigin;
  uniform vec3 cutTint;
  uniform highp sampler3D cutMask;

  // Shade only the visible rock. Sample inside the smoothed surface,
  // and draw a rim where the cut ends rather than around each cell.
  vec3 cutLight(vec3 p, vec3 n) {
    if (cutOrigin.w > 0.) {
      float d = distance(p, cutOrigin.xyz) / cutOrigin.w;
      float rim = 1. - smoothstep(.004, .019, abs(1. - d));
      float band = 1. - smoothstep(.002, .006, abs(.967 - d));
      return vec3(1.,.48,.095) * (rim * 1.65 + band * .8 + (1. - smoothstep(.99,1.,d)) * .15);
    }
    if (cutOrigin.w == 0.) return vec3(0.);
    vec3 q = p - cutOrigin.xyz - .26 * n;
    ivec3 cell = ivec3(floor(q));
    if (any(lessThan(cell, ivec3(1))) || any(greaterThanEqual(cell, textureSize(cutMask, 0) - 1)))
      return vec3(0.);
    if (texelFetch(cutMask, cell, 0).r < .5) return vec3(0.);
    vec3 offset = fract(q) - .5;
    ivec3 side = ivec3(sign(offset));
    vec3 inside = vec3(
      texelFetch(cutMask, cell + ivec3(side.x, 0, 0), 0).r,
      texelFetch(cutMask, cell + ivec3(0, side.y, 0), 0).r,
      texelFetch(cutMask, cell + ivec3(0, 0, side.z), 0).r
    );
    vec3 edge = .5 - abs(offset) + inside;
    float d = min(edge.x, min(edge.y, edge.z));
    float rim = 1. - smoothstep(.015, .055, d);
    float band = 1. - smoothstep(.003, .017, abs(d - .10));
    return cutTint * (.19 + 1.65 * rim + .55 * band);
  }
`
