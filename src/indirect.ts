import { traceLight } from './local-light.ts'

// The light pass writes scattering and bounce light together.
// Store camera depth in metres so both fields can be upsampled across
// edges without blurring the silhouette of a pine into the sky.
export const indirect = /* glsl */ `
  layout(location = 1) out highp vec4 bounceLight;
  uniform highp sampler2DShadow sunShadow;
  uniform highp sampler3D weather;
  uniform mat4 viewToSun, viewToWorld;
  uniform vec3 sunlight;
  uniform float daylight, clock, phaseOffset, lightScale;
  ${traceLight}

  // Integrate height fog up to the first opaque surface. Shorter steps
  // near the eye resolve shafts between branches and through the gate.
  vec2 atmosphere(vec3 p, float jitter) {
    vec3 d = normalize(p);
    vec3 ray = mat3(viewToWorld)*d;
    float dist = min(length(p),460.);
    float split = min(dist,165.);
    float phase = pow(max(0.,dot(d,sunlight)),5.);
    float transmittance = 1.;
    float sun = 0.;
    if(daylight <= .001) return vec2(0.,1.);
    vec3 eye = viewToWorld[3].xyz;
    vec3 drift = vec3(clock*.0018,0.,clock*.0004);
    vec3 toLight = mat3(viewToSun)*d;
    float prev = 0.;
    int steps = dist < 7. ? 5 : dist < 28. ? 12 : dist < 86. ? 22 : 36;
    if (lightScale < 1.5) steps *= 2;
    for(int j=0;j<steps;j++){
      float t = (float(j)+1.)/float(steps);
      float along = split*t*t + (dist-split)*t*t*t*t;
      float ds = along-prev;
      float s = prev + jitter*ds;
      prev = along;
      vec3 world = eye + s*ray;
      vec3 uvw = world*vec3(.0036,.008,.0036) + drift;
      float humidity = texture(weather,uvw).r + .27*texture(weather,uvw.zxy*3.79).r;
      float layer = 1.-smoothstep(6.,55.,abs(world.y-108.));
      float low = 1.-smoothstep(18.,95.,world.y);
      float haze = (.00178+.0021*low + .00093*humidity) * (1.-.51*smoothstep(175.,385.,world.y));
      float bank = smoothstep(.61,.87,humidity) * (.023*layer + .009*low);
      float density = (haze+bank) * smoothstep(1.,12.,s) * daylight;
      vec3 q = viewToSun[3].xyz + s*toLight;
      float edge = max(abs(q.x-.5),abs(q.y-.5));
      float visibility = mix(texture(sunShadow,q),.74,smoothstep(.47,.5,edge));
      float extinction = exp(-density*ds);
      sun += transmittance*(1.-extinction)*visibility;
      transmittance *= extinction;
    }
    // Clear high sky already includes aerial perspective.
    float sky = smoothstep(zFar*.93,zFar*.99,-p.z)*smoothstep(-.1,.3,ray.y);
    float forward = pow(max(0.,dot(d,sunlight)),23.);
    sun *= mix(.37+1.37*phase+2.45*forward, .04+.44*forward,sky);
    return vec2(sun, mix(transmittance,1.,sky));
  }

  // Short, thickness-tested rays catch shadows from stones smaller than
  // a texel in the far map. Fade immediately on leaving the viewport.
  float contact(vec3 p, vec3 n, float jitter) {
    if(-p.z>20. || dot(n,sunlight)<.02 || daylight<.1) return 1.;
    float hit = 0.;
    for (int j=0;j<10;j++) {
      float t = (float(j)+jitter)*.1;
      vec3 q = p + sunlight*(.012 + .54*t*t) + .006*n;
      vec2 uv = .5 - q.xy/(2.*slope*q.z);
      if(q.z>-.05 || any(greaterThan(abs(uv-.5),vec2(.5)))) break;
      float dz = -q.z - depthAt(uv);
      hit = max(hit, smoothstep(.003-.0009*p.z,.012-.002*p.z,dz) *
                (1.-smoothstep(.04,.16,dz))*(1.-t*t));
    }
    return 1.-.52*hit*(1.-smoothstep(11.,20.,-p.z))*daylight;
  }

  void main(){
    vec2 center = (floor(uv0/texel)+.5)*texel;
    vec3 p = pointAt(center);
    float z = -p.z;
    float noise = fract(phaseOffset+52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    vec2 air = atmosphere(p,noise);
    gl_FragColor = vec4(1.,z,air);
    bounceLight = vec4(0.,0.,0.,1.);
    if(z>88.) return;
    vec2 right = vec2(texel.x,0.), up = vec2(0.,texel.y);
    vec3 a = pointAt(center+right)-p, b = p-pointAt(center-right);
    vec3 c = pointAt(center+up)-p, d = p-pointAt(center-up);
    vec3 n = normalize(cross(abs(a.z)<abs(b.z)?a:b,abs(c.z)<abs(d.z)?c:d));

    // Interleave a tight contact kernel with a broad one for crevices.
    float phi = noise*6.2831853;
    vec2 dir = vec2(cos(phi),sin(phi));
    float wide = clamp(.32*z,.42,3.6);
    float occ = 0.;
    vec3 bounce = vec3(0.);
    int taps = lightScale < 1.5 ? 40 : 24;
    for(int j=0;j<taps;j++){
      float r = (float(j)+1.)/float(taps);
      float radius = (j%2==0) ? wide : wide*.28;
      vec2 uv = center + dir*radius*(.027+.973*r*r)/(2.*slope*z);
      dir = mat2(-.73737,.67549,-.67549,-.73737)*dir;
      if(any(greaterThan(abs(uv-.5),vec2(.5)))) continue;
      vec3 diff = pointAt(uv)-p;
      float d2 = dot(diff,diff);
      float cosine = max(0.,(dot(n,diff)-.00084*z)*inversesqrt(d2+.000008)-.066);
      float weight = cosine*max(0.,1.-d2/(radius*radius));
      occ += weight;
      // Visible incident radiance, bounded to keep emissive particles
      // from acting like large light sources when close to the lens.
      vec3 light = texture2D(frame,uv).rgb;
      bounce += light * (weight/(1.+luma(light)));
    }
    float fade = 1.-smoothstep(48.,88.,z);
    occ *= 24./float(taps);
    bounce *= 24./float(taps);
    vec4 local = traceLight(p,n,noise);
    gl_FragColor.r = mix(1.,exp(-occ*.185),fade)*(1.-.27*local.a);
    bounceLight = vec4(bounce*(.115*fade)+local.rgb*vec3(.63,.52,.41),contact(p,n,noise));
  }
`

export const illuminate = /* glsl */ `
  uniform sampler2D bounce;
  uniform float lightScale;
  void main(){
    float z = depthAt(uv0);
    vec4 field = vec4(.001,0.,0.,.001);
    vec4 light = vec4(0.,0.,0.,.001);
    float total = .001;
    for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
      vec2 o = vec2(float(i),float(j));
      vec2 uv = uv0+o*texel*lightScale;
      vec4 f = texture2D(occlusion,uv);
      float diff = abs(z-f.g)/z;
      float weight = 1./(1.+.47*dot(o,o)+1400.*diff*diff);
      field += f*weight;
      light += texture2D(bounce,uv)*weight;
      total += weight;
    }
    field /= total;
    light /= total;
    vec3 colour = texture2D(frame,uv0).rgb;
    // Modulate the bounce by the receiving surface; keep dark stone dark.
    colour *= (.94*field.r+.06)*light.a;
    colour += (sqrt(max(colour,vec3(.0)))+.036)*light.rgb;
    colour = colour*field.a + vec3(.135,.228,.312)*(1.-field.a) + vec3(.69,.482,.253)*field.b;
    gl_FragColor = vec4(accumulate(max(colour,vec3(0.)),z),z);
  }
`

export const grade = /* glsl */ `
  uniform sampler2D resolved;
  void main(){
    vec2 dx = vec2(texel.x,0.), dy = vec2(0.,texel.y);
    vec3 colour = texture2D(resolved,uv0).rgb;
    vec3 mean = .25*(texture2D(resolved,uv0+dx).rgb+texture2D(resolved,uv0-dx).rgb+
                       texture2D(resolved,uv0+dy).rgb+texture2D(resolved,uv0-dy).rgb);
    colour += clamp(.38*(colour-mean),-.13*colour,.16*colour);
    vec3 bloom = texture2D(halos,uv0).rgb;
    colour = .925*colour+.088*bloom;
    float lum = luma(colour);
    colour = mix(vec3(lum),colour,.75);
    colour *= mix(vec3(.862,.994,1.024),vec3(1.046,1.,.931),smoothstep(.065,.66,lum));
    vec2 q = uv0-.5;
    colour *= .92-.51*dot(q,q);
    gl_FragColor = vec4(max(vec3(0.),colour),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    float dither = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
    gl_FragColor.rgb += vec3(dither/255.);
  }
`
