// All projections remain in metres. Keep the projection axes aligned at
// different scales so a recess shifts albedo, normal and roughness together.
export const detailedRock = /* glsl */ `
  vec3 planeN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
  vec3 faceN = (planeN * mat3(viewMatrix)) * (gl_FrontFacing ? 1. : -1.);
  vec3 n0 = dot(rockNormal, rockNormal) > .001 ? normalize(rockNormal) : faceN;
  float distanceToRock = length(vViewPosition);
  float closeUp = 1. - smoothstep(2., 13., distanceToRock);

  // The path and its cut bank share vertices. Keep the projection on
  // the bank upright even at a lip where the path normals point skyward.
  float bank = smoothstep(.05, .62, trailWear) * (1. - smoothstep(.26, .7, faceN.y));
  float guard = 1. - smoothstep(.28, .83, dot(faceN, n0));
  vec3 rn = normalize(mix(n0, faceN, max(.86 * bank, .07 + .69 * guard)));
  // Suppress edge-on projections, even where a smoothed normal points
  // towards a different axis than the actual triangle.
  vec3 visible = smoothstep(vec3(.06), vec3(.56), abs(faceN));
  vec3 w = (rn * rn + .02) * (.3 + .7 * rn * rn) * (visible + .055);
  w /= max(.0001, w.x + w.y + w.z);

  vec3 wp = rockPosition;
  // Project into tilted geological beds. Tangent relief follows the same
  // displacement survey as the albedo, ambient occlusion and micro-normals.
  vec3 shift = .12*sin(wp.zxy*.24) + .085*sin(wp.yzx*.153 + wp*.071);
  vec3 stoneUV = wp*vec3(.086,.104,.086) + shift;
  stoneUV.y += dot(wp.xz,vec2(.024,-.012));
  vec2 dirtUV = wp.xz*.39 + .037*sin(wp.zx*.72);
  vec3 toViewer = normalize(cameraPosition-wp);
  float incidence = abs(dot(toViewer,rn));
  vec3 tangentView = (toViewer-rn*dot(toViewer,rn))/max(.39,incidence);

  // Intersect the view ray with a relief column. Fix the footprint before
  // entering divergent control flow so silhouettes don't select random mips.
  vec3 footprintX = dFdx(stoneUV), footprintY = dFdy(stoneUV);
  float lod = max(0.,log2(4096.*max(length(footprintX),length(footprintY))));
  float amplitude = .034*(1.-smoothstep(7.,29.,distanceToRock)) *
                    smoothstep(.05,.45,incidence) * (1.-smoothstep(.22,.86,max(trailWear,soilWeight)));
  vec3 rayStep = amplitude*tangentView;
  int major = w.x > w.y ? 0 : 1;
  if (w.z > w[major]) major = 2;
  vec2 proj = major == 0 ? stoneUV.zy : major == 1 ? stoneUV.xz : stoneUV.xy;
  vec2 dir = major == 0 ? rayStep.zy : major == 1 ? rayStep.xz : rayStep.xy;
  if (hasRelief && amplitude > .0001) {
    int steps = 12 + int((1.-min(incidence,1.))*15.);
    float stepSize = .88/float(steps);
    float h = .98;
    float prev = 0.;
    for (int i=0;i<=steps;i++) {
      float gap = h - textureLod(graniteHeight,proj+dir*(h-.57),lod).r;
      if (gap <= 0.) {
        h += stepSize*(-gap/max(.0001,prev-gap));
        break;
      }
      prev = gap;
      h -= stepSize;
    }
    stoneUV += rayStep*(h-.57) * smoothstep(.42,.86,w[major]);
  }
  vec3 baseRock = project3(graniteColor, stoneUV, w);
  vec2 surface = project3(graniteSurface, stoneUV, w).rg;
  vec3 dn = projectNormal(graniteNormal, stoneUV, w);
  float heightRock = hasRelief ? project3(graniteHeight, stoneUV, w).r : .6;
  float cavityShade = smoothstep(.62,.995,surface.x);
  // Low-frequency mineral colour and a smaller granite grain break up
  // consecutive slabs without disturbing the resolved cracks at close range.
  vec3 bedUV = wp * vec3(.033, .048, .033) + sin(wp.zxy * .077) * .057;
  bedUV.y += dot(wp.xz, vec2(.014, -.011));
  vec3 bed = project3(map, bedUV, w);
  float seam = smoothstep(.032, .158, bed.g);
  float iron = smoothstep(.076, .195, bed.r - bed.g);
  float gray = dot(baseRock, vec3(.28, .64, .08));
  float mica = smoothstep(.39,.69,heightRock);
  vec3 granite = mix(vec3(gray), baseRock, .028 + .112 * iron);
  granite *= mix(vec3(.86,.985,1.11),vec3(1.,.955,.907),.43*iron+.17*seam);
  granite *= (.59+.29*seam+.28*smoothstep(.109,.285,bed.g)) * (.79+.5*mica) * (.51+.64*cavityShade);

  vec3 mossUV = wp*.24 + sin(wp.yzx*.33)*.066;
  vec3 lichen = project3(lichenMap, mossUV, w);
  float moisture = texture2D(lichenMap,vec2(wp.x*.041-wp.z*.033,bedUV.y*.54)).g;
  float cover = smoothstep(.18,.35, moisture + .094*rn.y + .058*(1.-mica)
    + .41*(lichen.g-lichen.b) + .036*(1.-seam));
  cover *= (.81-.54*smoothstep(185.,345.,wp.y))*smoothstep(-.44,.02,rn.y);
  float wet = smoothstep(.11,.83,spray*(1.18 + 2.4*(moisture-gray) - .16*seam));
  cover = mix(cover,.89,spray*(1.-wet)*1.2);
  vec3 detail = mix(granite, lichen * vec3(.58,.76,.57) * (.61+.49*mica), cover*.86);
  dn *= .92 - .18*cover;

  vec3 chipsUV = wp*.47 + .07*sin(wp.zxy*.77);
  float chips = project3(map, chipsUV, w).g;
  detail *= mix(.89 + .24*smoothstep(.064,.26,chips), .61+.81*smoothstep(.06,.26,chips), closeUp);
  vec3 microN = vec3(dFdx(chips),dFdy(chips),0.)*mat3(viewMatrix);
  dn -= .65*closeUp*microN;

  // Intersect tilted bedding with two sets of steep joints. Disrupt their
  // spacing at different scales, then chip the lips with the rock scans.
  mat3 axes = mat3(.074,.414,-.105, -.26,.073,.196, .16,.043,.269);
  vec3 strata = wp * axes;
  strata += .29 * sin(strata.zxy * 1.63) + .46 * sin(strata.yzx * .69);
  strata += .067 * sin(strata.zxy * 6.31) + .16 * (bed.g - .15)
    + .119 * (gray - .16) + .04 * (chips - .13);
  vec3 cut = fract(strata) - .5;
  int axis = abs(cut.x) < abs(cut.y) ? 0 : 1;
  if (abs(cut.z) < abs(cut[axis])) axis = 2;
  float joint = cut[axis];
  float broken = .067 * sin(strata.z * 1.3 + strata.x) + .046 * sin(strata.y * 2.7);
  float reach = smoothstep(.102, .279, .57 * moisture + .207 - bed.g + .28 * (.145 - gray) + broken);
  reach *= 1. - .69 * smoothstep(14., 98., distanceToRock);
  float lip = 1. - smoothstep(.001, .056, abs(joint));
  float width = .003 + .008 * reach;
  float footprint = clamp(fwidth(joint), .001, .048);
  float crack = 1. - smoothstep(.001, width + footprint, abs(joint));
  crack *= width / (width + .6 * footprint);
  detail *= 1. - reach * (.23 * lip + .7 * crack);
  dn -= normalize(axes[axis]) * sign(joint) * (.58 * reach * lip);

  // The worker marks only supported trail faces. Blend loose earth and
  // protruding stone by grain height, using matching dirt normals and ARM.
  float soilPit = texture2D(trailAR, dirtUV).r;
  dirtUV += tangentView.xz * (clamp(soilPit - .87, -.32, .12) * .023 * closeUp);
  vec3 gravel = texture2D(trailEarth, dirtUV).rgb;
  vec2 earthAR = texture2D(trailAR, dirtUV).rg;
  vec2 earthN = texture2D(trailN, dirtUV).xy * 2. - 1.;
  float path = smoothstep(.21, .84, trailWear + .84 * (gravel.g - .12) + .42 * (bed.g - .15))
    * smoothstep(.34, .75, faceN.y);
  float rockThrough = smoothstep(.14, .285, gray + .47 * (bed.g - gravel.g));
  float soil = path * (1. - (.48 + .35 * smoothstep(142., 319., wp.y)) * rockThrough);
  detail = mix(detail, gravel * vec3(1.43, 1.47, 1.55), soil);
  surface = mix(surface, earthAR, soil);
  dn = mix(dn, .94 * vec3(earthN.x, 0., earthN.y), soil);

  // A vertical cut into the bank exposes compacted loam. Read the
  // actual soil fraction instead of inferring it from lichen or tint.
  vec3 bankUV = wp*vec3(.53,.69,.53)+.035*sin(wp.yzx*1.08);
  vec3 dirt = project3(trailEarth,bankUV,w);
  vec2 dirtAR = project3(trailAR,bankUV,w).rg;
  vec3 dirtN = projectNormal(trailN,bankUV,w);
  float bankLevel = wp.y+.17*wp.x-.09*wp.z+.24*moisture+.36*chips;
  float band = .5+.3*sin(6.8*bankLevel)+.2*sin(16.7*bankLevel);
  float bankSoil = smoothstep(.27,.86,soilWeight+.42*(dirt.g-.14)-.23*(gray-.13))
    * (1.-path) * (1.-.79*cover) * (1.-.81*wet);
  float stones = smoothstep(.15,.33,dirt.r);
  dirt *= mix(vec3(.89,.87,.83),vec3(1.27,1.21,1.15),band);
  dirt *= (.76 + .34*dirtAR.r) * mix(.61,1.17,smoothstep(.03,.23,bed.g+.33*(chips-.17)));
  float loamCover = bankSoil*(.93-.24*stones-.26*smoothstep(.12,.26,gray));
  detail = mix(detail,dirt,loamCover);
  dn = mix(dn, dirtN*1.13, loamCover);
  surface = mix(surface,dirtAR,bankSoil);

  float cavity = smoothstep(.52, .94, surface.r);
  diffuseColor.rgb *= detail * vec3(1.64, 1.61, 1.57) * (.59 + .41 * cavity);
  // Preserve baked overhang occlusion. On a stair-stepped face every
  // horizontal row carries the worker's green tint; let the continuous
  // lichen mask above control its hue instead.
  float brightness = dot(vColor.rgb, vec3(.3,.6,.1));
  float earth = smoothstep(.15,.88,soilWeight);
  vec3 stoneTint = mix(vec3(1.), vec3(1.08, .96, .84), earth) * brightness;
  diffuseColor.rgb *= mix(stoneTint, vec3(1.56, 1.29, 1.08) * brightness, path);
  diffuseColor.rgb *= mix(vec3(1.),vec3(.26,.33,.37),wet);
`
