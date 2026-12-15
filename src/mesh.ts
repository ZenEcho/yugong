import * as THREE from 'three'
import { CutMark, cutShader } from './cut-mark.ts'
import type { Surface } from './mesh.worker.ts'
import type { Scans } from './scans.ts'
import { refineRock } from './rock-detail.ts'
import { foldShader, maxOffset } from './geology.ts'
import { detailedRock } from './rock-shader.ts'
import { waterfall } from '../shared/world.ts'

// World-space projection stays continuous across chunk boundaries, ceilings
// and cuts. Project each tangent perturbation into the local tangent plane
// before combining it with the smoothed, outward-facing rock normal.
function projectRock(scans: Scans, mark: CutMark, watercourse: THREE.IUniform<Float32Array | null>) {
  const mat = new THREE.MeshStandardMaterial({
    map: scans.cliff.color,
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.91,
  })
  mat.shadowSide = THREE.FrontSide
  mat.onBeforeCompile = (program) => {
    const ultra = !!mat.defines?.ROCK_DETAIL
    Object.assign(program.uniforms, {
      ...scans.granite,
      watercourse,
      cutOrigin: { value: mark.origin },
      cutTint: { value: mark.tint },
      cutMask: { value: mark.mask },
      cliffN: { value: scans.cliff.normal },
      trailEarth: { value: scans.earth.color },
      cliffAR: { value: scans.cliff.arm },
      lichenMap: { value: scans.moss.color },
      lichenN: { value: scans.moss.normal },
      lichenAR: { value: scans.moss.arm },
      trailN: { value: scans.earth.normal },
      trailAR: { value: scans.earth.arm },
    })
    const varyings = 'varying float trailWear, spray, soilWeight; varying vec3 rockPosition; varying vec3 rockNormal;\n'
    program.vertexShader =
      `attribute float wear, loam; uniform vec2 watercourse[${waterfall.head + 1}];\n` +
      varyings +
      program.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      trailWear = wear;
      rockPosition = position;
      rockNormal = normal;
      #ifdef ROCK_DETAIL
        soilWeight = loam;
        float level = clamp(position.y, 0., ${waterfall.head}.);
        vec2 centre = mix(watercourse[int(level)], watercourse[int(ceil(level))], fract(level));
        float away = length((position.xz-centre)*vec2(1.,.65));
        spray = 1.-smoothstep(2.9,9.8,away+max(0.,position.y-level));
      #endif
    `,
      )
    program.fragmentShader =
      varyings +
      `
      ${cutShader}
      uniform sampler2D trailEarth, cliffN, cliffAR, lichenMap, lichenN, lichenAR;
      #ifdef ROCK_DETAIL
        uniform sampler2D trailN, trailAR;
        uniform sampler2D graniteColor, graniteNormal, graniteSurface, graniteHeight;
        uniform bool hasRelief;
      #endif
      vec3 project3(sampler2D tex, vec3 p, vec3 w) {
        return w.x*texture2D(tex,p.zy).rgb + w.y*texture2D(tex,p.xz).rgb + w.z*texture2D(tex,p.xy).rgb;
      }
      vec3 projectNormal(sampler2D tex, vec3 p, vec3 w){
        vec2 nx=texture2D(tex,p.zy).xy*2.-1.;
        vec2 ny=texture2D(tex,p.xz).xy*2.-1.;
        vec2 nz=texture2D(tex,p.xy).xy*2.-1.;
        return w.x*vec3(0.,nx.y,nx.x)+w.y*vec3(ny.x,0.,ny.y)+w.z*vec3(nz,0.);
      }
    ` +
      program.fragmentShader
        // Give the carried lantern a finite emitting area instead of a
        // singular point source when pressed against a fresh cut.
        .replace(
          '#include <lights_pars_begin>',
          THREE.ShaderChunk.lights_pars_begin.replace(
            'getDistanceAttenuation( lightDistance, pointLight.distance',
            'getDistanceAttenuation( sqrt(lightDistance * lightDistance + 1.45), pointLight.distance',
          ),
        )
        .replace(
          '#include <map_fragment>',
          ultra
            ? detailedRock
            : `
        vec3 planeN=normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)));
        vec3 flatWorld=(planeN*mat3(viewMatrix))*(gl_FrontFacing?1.:-1.);
        vec3 n0=normalize(rockNormal);
        float nearWall=1.-smoothstep(1.,4.5,length(vViewPosition));
        float guard=1.-smoothstep(.44,.98,dot(flatWorld,n0));
        float cliff = smoothstep(.15,.7,trailWear) * (1. - smoothstep(.26,.65,flatWorld.y));
        vec3 rn=normalize(mix(n0,flatWorld,max(.92*cliff,guard*(.22+.6*nearWall))));

        vec3 w=rn*rn; w*=w*w;
        w/=max(.0001,w.x+w.y+w.z);
        vec3 wp=rockPosition;
        vec3 p=wp*vec3(.235,.246,.235)+.04*sin(wp.zxy*.57)+.075*sin(wp.yzx*.17);
        vec2 uvRidge=vec2(wp.x*.039-wp.z*.033,wp.y*.032+wp.z*.016+wp.x*.013);
        vec3 weather=texture2D(lichenMap,uvRidge).rgb;
        float splash=smoothstep(.09,.39,weather.g+.17*rn.y-.10*max(-rn.y,0.));
        float cover=clamp(.12+.74*splash+.14*rn.y,0.,.98);
        vec3 other=p*.63+wp.yzx*.018;
        vec3 colour=project3(map,p,w);
        vec3 lichens=project3(lichenMap,other,w);
        // The worker supplies mineral tint, overhang shade and moss exposure.
        vec3 granite=mix(colour,vec3(dot(colour,vec3(.25,.64,.11))),.69)*vec3(.96,1.06,1.13);
        vec3 detail=mix(granite,lichens,cover);
        vec2 surface=mix(project3(cliffAR,p,w).rg,project3(lichenAR,other,w).rg,cover);
        float ambientCrack=mix(.29,1.,surface.x);
        float broken=.57+.72*smoothstep(.04,.32,weather.r);
        vec3 ledge=project3(map,p*.209+vec3(0.,wp.x*.009,.014),w);
        float weathering=smoothstep(4.,33.,length(vViewPosition));
        detail*=mix(1.,clamp(.32+3.85*ledge.g,.3,1.54),weathering);
        float micro=project3(map,p*8.93,w).g;
        detail*=mix(1.,clamp(.43+3.05*micro,.46,1.79),nearWall);
        float worn = smoothstep(.12,.85,trailWear + .2 * (weather.g-.5)) * smoothstep(.3,.78,flatWorld.y);
        vec3 grit = texture2D(trailEarth, wp.xz*.46).rgb;
        vec3 path = mix(grit*vec3(2.6,2.2,1.8), granite*vec3(1.62,1.46,1.21), .35+.42*smoothstep(140.,300.,wp.y));
        detail = mix(detail, path, worn);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb,vec3(.45,.4,.15)))*mix(vec3(1.39,1.18,.89),vec3(1.3,1.28,1.21),smoothstep(170.,320.,wp.y)), worn);
        diffuseColor.rgb*=detail*vec3(1.86,1.96,2.07)*ambientCrack*broken;

        vec3 dn=mix(projectNormal(cliffN,p,w),projectNormal(lichenN,other,w),cover);
        dn+=.68*projectNormal(cliffN,p*.209+vec3(0.,wp.x*.009,.014),w)*weathering;
        dn+=.52*projectNormal(cliffN,p*8.93,w)*nearWall;
        `,
        )
        .replace('#include <color_fragment>', ultra ? '' : '#include <color_fragment>')
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          totalEmissiveRadiance += cutLight(rockPosition, n0);`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          ultra
            ? `
        float roughnessFactor = mix(clamp(.21 + .75 * surface.g + .046 * (1. - cavity), .56, .98),
          .27+.15*surface.g, wet);
        `
            : `
        float roughnessFactor=clamp(.22+surface.y*.63+surface.r*.05-.16*cover,.34,.94);
        `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
        vec3 worldN=normalize(rn+.94*(dn-rn*dot(rn,dn)));
        normal=normalize(mat3(viewMatrix)*worldN)*faceDirection;
        vec3 toEye=normalize(vViewPosition);
        // Smooth normals on a concave edge can point away from the lamp.
        // Bend only these grazing normals back into the visible hemisphere.
        normal=normalize(normal+toEye*max(0.,.23-dot(normal,toEye)));
        `,
        )
  }
  mat.customProgramCacheKey = () => 'wangwu-scan-v2'
  return mat
}

export class Mountain {
  readonly eye = new THREE.Vector3()
  private readonly depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
  readonly mark = new CutMark()
  readonly watercourse: THREE.IUniform<Float32Array | null> = { value: null }
  readonly ready: Promise<void>
  private readonly pieces = new Map<number, THREE.Mesh>()
  private readonly coarse = new Map<THREE.Mesh, THREE.BufferGeometry>()
  private readonly fine = new WeakSet<THREE.BufferGeometry>()
  private readonly detailOrigin = new THREE.Vector3(Infinity, 0, 0)
  private ultra = false
  private readonly worker: Worker
  readonly material: THREE.MeshStandardMaterial
  private readonly scene: THREE.Scene
  private readonly a: Uint8Array
  private dead = false
  readonly visible: Uint8Array
  onCommit?: (patch: Uint32Array) => void
  private finish!: () => void

  constructor(scene: THREE.Scene, a: Uint8Array, scans: Scans) {
    this.scene = scene
    this.a = a
    this.visible = a.slice()
    this.material = projectRock(scans, this.mark, this.watercourse)
    const compile = this.material.onBeforeCompile.bind(this.material)
    this.material.onBeforeCompile = (shader, renderer) => {
      compile(shader, renderer)
      shader.uniforms.terrainEye = { value: this.eye }
      if (this.ultra) shader.vertexShader = foldShader(shader.vertexShader, false)
    }
    this.depth.onBeforeCompile = (shader) => {
      shader.uniforms.terrainEye = { value: this.eye }
      shader.vertexShader = foldShader(shader.vertexShader, true)
    }
    this.depth.customProgramCacheKey = () => 'terrain-depth-fold'
    this.worker = new Worker(new URL('./mesh.worker.ts', import.meta.url), { type: 'module' })
    this.ready = new Promise<void>((resolve, reject) => {
      this.finish = resolve
      this.worker.onerror = (e) => reject(new Error(e.message || '山体生成失败'))
      this.worker.onmessage = (event: MessageEvent<{ surfaces: Surface[]; patch?: Uint32Array }>) => {
        if (this.dead) return
        // The collision grid and render meshes change in the same event.
        // Even when a worker falls behind, no step can enter a pending cut.
        for (const surface of event.data.surfaces) this.replace(surface)
        if (event.data.patch) {
          for (const e of event.data.patch) this.visible[e >>> 3] = e & 7
          this.onCommit?.(event.data.patch)
        }
        resolve()
      }
    })
    this.worker.postMessage({ initial: a })
  }

  private replace(s: Surface) {
    this.detailOrigin.x = Infinity
    const prior = this.pieces.get(s.id)
    if (prior) {
      this.scene.remove(prior)
      this.coarse.get(prior)?.dispose()
      this.coarse.delete(prior)
      prior.geometry.dispose()
      this.pieces.delete(s.id)
    }
    if (!s.index.length) return
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(s.position, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(s.normal, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(s.color, 3))
    geometry.setAttribute('wear', new THREE.BufferAttribute(s.wear, 1))
    geometry.setAttribute('loam', new THREE.BufferAttribute(s.loam, 1))
    geometry.setAttribute('fault', new THREE.BufferAttribute(s.fault, 3))
    geometry.setAttribute('bedding', new THREE.BufferAttribute(s.bedding, 3))
    geometry.setIndex(new THREE.BufferAttribute(s.index, 1))
    geometry.computeBoundingSphere()
    geometry.boundingSphere!.radius += maxOffset
    const piece = new THREE.Mesh(geometry, this.material)
    if (this.ultra) piece.customDepthMaterial = this.depth
    piece.name = '山体 ' + s.id
    piece.castShadow = piece.receiveShadow = true
    piece.matrixAutoUpdate = false
    this.pieces.set(s.id, piece)
    this.scene.add(piece)
  }

  setUltra(enabled: boolean) {
    if (enabled === this.ultra) return
    this.ultra = enabled
    for (const piece of this.pieces.values()) piece.customDepthMaterial = enabled ? this.depth : undefined
    this.detailOrigin.x = Infinity
    if (enabled) this.material.defines!.ROCK_DETAIL = 1
    else {
      delete this.material.defines!.ROCK_DETAIL
      for (const [piece, geometry] of this.coarse) {
        piece.geometry.dispose()
        piece.geometry = geometry
      }
      this.coarse.clear()
    }
    this.material.needsUpdate = true
  }

  *bases(): Generator<[THREE.Mesh, THREE.BufferGeometry]> {
    for (const piece of this.pieces.values()) yield [piece, this.coarse.get(piece) ?? piece.geometry]
  }

  // Refine the closest chunk first and spread the work across frames.
  // A separate exit radius avoids churn as the camera bobs at a boundary.
  updateDetail(eye: THREE.Vector3) {
    this.eye.copy(eye)
    if (!this.ultra || this.detailOrigin.distanceToSquared(eye) < 1) return false
    let changed = false,
      closest: THREE.Mesh | undefined
    let nearest = 28
    for (const piece of this.pieces.values()) {
      const geometry = this.coarse.get(piece)
      const base = geometry ?? piece.geometry
      // A thin cliff's bounding sphere can reach across a whole ravine.
      // Use it for rejection only, then sort by the distance to the box.
      if (!geometry && base.boundingSphere!.distanceToPoint(eye) >= nearest) continue
      if (!base.boundingBox) base.computeBoundingBox()
      const distance = base.boundingBox!.distanceToPoint(eye)
      if (geometry && distance >= 38) {
        piece.geometry.dispose()
        piece.geometry = geometry
        this.coarse.delete(piece)
        changed = true
      } else if (distance < nearest && (!geometry || (distance < 11 && !this.fine.has(piece.geometry)))) {
        closest = piece
        nearest = distance
      }
    }
    if (!closest) this.detailOrigin.copy(eye)
    else {
      const current = closest.geometry
      const second = this.coarse.has(closest)
      closest.geometry = refineRock(current, second)
      if (second) {
        this.fine.add(closest.geometry)
        current.dispose()
      } else this.coarse.set(closest, current)
      changed = true
    }
    return changed
  }

  update(indices: ArrayLike<number>) {
    if (this.dead || !indices.length) return
    const patch = new Uint32Array(indices.length)
    for (let i = 0; i < patch.length; i++) {
      const j = indices[i]
      patch[i] = (j << 3) | this.a[j]
    }
    this.worker.postMessage({ patch }, [patch.buffer])
  }

  dispose() {
    this.dead = true
    this.worker.terminate()
    for (const geometry of this.coarse.values()) geometry.dispose()
    this.coarse.clear()
    for (const piece of this.pieces.values()) {
      this.scene.remove(piece)
      piece.geometry.dispose()
    }
    this.pieces.clear()
    this.mark.mask.dispose()
    this.depth.dispose()
    this.material.dispose()
    this.finish()
  }
}
