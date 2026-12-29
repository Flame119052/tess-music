// Tess Music · a listening week, a black LP and a sleeve. Plain script, no network.
//
// TessRecord3D.supported() reports GL availability. Calling it before the
// first draw requests a synchronous probe and selects the local GL path.
// create(canvas, {kind: 'week' | 'vinyl' | 'sleeve', size, dpr, reducedMotion, onDraw})
// needs no probe. It waits for visibility and idle time, prefers one worker
// for all GL work, uses local GL if workers are blocked and falls back to 2D.
// size is the CSS height. A sleeve reserves 1.65 × size including the slide.
//   set({segments: [{start, ms, colors: [[r,g,b], ...], id}], totalMs, label, now})
//   Times are listening milliseconds from zero, sorted, without wall-clock gaps.
//   One to four RGB triplets per song, dominant first, and a decoded square
//   CanvasImageSource or null. Treat entries and art as immutable. Pass a full
//   list on append. Omit unchanged fields, e.g. set({now}).
//   now: null hides the needle. palette(image) samples a cover or returns greys.
//   spin(true) starts a 12 s turn sequence. spin(false) brakes. tilt(x,y) takes
//   pointer coordinates in [-1,1], +y down. out(0..1) slides the LP from its sleeve.
//   highlight([start,end] | null) isolates a stretch. hit(x,y) takes local CSS px,
//   returns {ms,index} or null. snapshot() copies the last frame to a new canvas.
//   Optional onDraw() runs after a frame reaches the target (GL or flat).
//   Dispose with dispose() when removing a canvas. Recreate on size or DPR change.
(function () {
  'use strict';

  const HOUR = 3600000, TAU = Math.PI * 2;
  const OUTER = .956, INNER = .399, LABEL = .334, SCALE = .455, CAMERA = 6;
  const SAMPLES = 508, PAD = 2, STRIDE = SAMPLES + 2 * PAD, WIDTH = 4 * STRIDE;
  const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
  const canvas = (w, h = w) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  };
  const neutral = () => [[99, 99, 99], [172, 172, 172], [65, 65, 65]];
  const gray = neutral();

  function palette(image) {
    // Don't let one cross-origin image poison a canvas reused by other covers.
    try {
      const c = canvas(24).getContext('2d', { willReadFrequently: true });
      c.drawImage(image, 0, 0, 24, 24);
      const bytes = c.getImageData(0, 0, 24, 24).data;
      const bins = new Map();
      for (let i = 0; i < bytes.length; i += 4) {
        if (bytes[i + 3] < 128) continue;
        const r = bytes[i], g = bytes[i + 1], b = bytes[i + 2];
        const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
        if (!bins.has(key)) bins.set(key, [0, 0, 0, 0]);
        const bin = bins.get(key);
        bin[0] += r; bin[1] += g; bin[2] += b; bin[3]++;
      }
      const colors = [];
      for (const [r, g, b, n] of [...bins.values()].sort((a, b) => b[3] - a[3])) {
        const rgb = [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
        if (colors.every(v => Math.hypot(...v.map((x, i) => x - rgb[i])) > 55)) colors.push(rgb);
        if (colors.length === 3) break;
      }
      if (colors.length) return colors;
    } catch { /* An undecoded or tainted cover must never block the next one. */ }
    return neutral();
  }

  // Four strips across each hour store the cover colours separately. Only
  // crossfade for a few seconds at a song boundary. Overlapping the ends
  // of adjacent rows lets linear filtering pass midnight without a seam.
  function lanes(song) {
    const [a, b = a, c, d] = song.colors?.length ? song.colors : gray;
    return c ? [a, b, c, d || a] : [a, a, b, b];
  }

  function press(s, first, last) {
    const list = s.list, data = s.ink;
    for (let y = first; y < last; y++) {
      let i = lookup(list, Math.max(0, (y - 1 - PAD / SAMPLES) * HOUR));
      let from = lanes(list[i]), to = lanes(list[i+1] || list[i]);
      for (let x = 0; x < STRIDE; x++) {
        const ms = ((y - 1) + (x - PAD + .5) / SAMPLES) * HOUR;
        while (i + 1 < list.length && list[i + 1].start <= ms) {
          i++;
          from = to;
          to = lanes(list[i+1] || list[i]);
        }
        const song = list[i];
        const fade = Math.max(1, Math.min(29000, song.ms * .17));
        const f = clamp((ms - song.start - song.ms + fade) / fade);
        const k = f*f*(3-2*f);
        for (let n = 0, p = (y*WIDTH+x)*4; n < 4; n++, p += STRIDE*4) {
          const a = from[n], b = to[n];
          for (let j = 0; j < 3; j++) data[p+j] = a[j] + (b[j]-a[j])*k;
          data[p+3] = 255;
        }
      }
    }
  }

  function lookup(list, ms) {
    let lo = 0, hi = list.length;
    while (lo + 1 < hi) {
      const m = (lo + hi) >> 1;
      if (list[m].start <= ms) lo = m;
      else hi = m;
    }
    return lo;
  }

  function sameSong(a, b) {
    return a === b || (a.start === b.start && a.ms === b.ms && a.id === b.id &&
      a.colors?.length === b.colors?.length && a.colors?.every((rgb, i) =>
        rgb.every((value, j) => value === b.colors[i][j])));
  }

  function updateInk(s, list, total) {
    let i = 0;
    while (i < list.length && i < s.list.length && sameSong(list[i], s.list[i])) i++;
    if (i !== list.length || i !== s.list.length || s.total !== total) {
      // The preceding song fades into the new one. Repress from that seam.
      const ms = list[Math.max(0, i - 1)]?.start || 0;
      s.pending = Math.min(s.pending, Math.max(0, Math.floor(ms / HOUR - PAD / SAMPLES) + 1));
      s.list = list.slice();
      s.total = total;
      // Leave space on the black pressing at the start of the week.
      // After twelve hours, narrow the groove as new plays arrive.
      s.pitch = (OUTER - INNER) / (Math.max(12, total / HOUR) + 1);
      s.rows = list.length && total > 0 ? Math.ceil(total / HOUR) + 2 : 0;
      if (s.rows && (!s.ink || s.rows * WIDTH * 4 > s.ink.length)) {
        const data = new Uint8Array(WIDTH * 4 * (s.rows + 8));
        if (s.ink) data.set(s.ink);
        s.ink = data;
      }
      if (!s.rows) { s.ink = null; s.pending = 0; }
      s.print = s.building = null;
      return true;
    }
    return false;
  }

  // Inverse of Ry * Rx, column major. Intersect the eye ray with the face
  // in object space. The shader does the same for the back and the jacket.
  function view(x, y) {
    const a = x * -.27, b = y * .27;
    const c = Math.cos(a), d = Math.sin(a), e = Math.cos(b), f = Math.sin(b);
    return [c, d*f, d*e, 0, e, -f, -d, c*f, c*e];
  }

  function hit(s, x, y) {
    if (!s.rows || !s.drawn || !s.target) return null;
    const u = (x / s.size - .5) / SCALE, v = (y / s.size - .5) / SCALE;
    const m = s.matrix;
    const t = CAMERA * m[8] / (CAMERA * m[8] - u * m[2] - v * m[5]);
    const px = s.flat ? (u - m[1] * v / m[4]) / m[0] : t * u * m[0] + (1 - t) * CAMERA * m[6];
    const py = s.flat ? v / m[4] : t * (u * m[1] + v * m[4]) + (1 - t) * CAMERA * m[7];
    const angle = (Math.atan2(px, -py) - s.displayAngle) / TAU;
    const depth = (OUTER - Math.hypot(px, py)) / s.pitch - .5;
    const turns = angle + Math.round(depth - angle);
    if (turns < -1e-8 || turns * HOUR > s.total + .01) return null;
    const ms = Math.min(s.total, Math.round(turns * HOUR));
    return { ms, index: lookup(s.list, ms) };
  }

  const vertex = `#version 300 es
    void main() {
      vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
      gl_Position = vec4(p, 0., 1.);
    }`;

  const fragment = `#version 300 es
    precision highp float;
    uniform mat3 inv;
    uniform vec2 size, spin, mark, day;
    uniform float slide, hours, pitch, rows, dotSize;
    uniform bool sleeve, hasArt;
    uniform sampler2D labelArt, ink;
    out vec4 color;
    const float tau = 6.28318530718, labelR = ${LABEL}, outerR = ${OUTER}, innerR = ${INNER};
    vec2 face(vec3 p, vec3 eye, float z) {
      return (p.xy * (eye.z - z) + eye.xy * (z - p.z)) / (eye.z - p.z);
    }
    float mask(float d, float px) { return clamp(.5 - d / px, 0., 1.); }
    float band(float r, float middle, float width, float px) {
      return mask(r-middle-width,px) - mask(r-middle+width,px);
    }
    float box(vec2 p) {
      vec2 q = abs(p) - .987;
      return length(max(q,0.)) + min(max(q.x,q.y),0.) - .013;
    }
    float lobe(float v) { return exp2(-v*v); }
    // A pixel integrates the groove normal over its footprint. Roll the
    // harmonics out before Nyquist instead of snapping to a ring count.
    float ripple(float r, float freq, float px) {
      return cos(tau*r*freq) * (1.-smoothstep(.20,.49,px*freq));
    }
    vec3 artwork(vec2 uv, float radius) {
      if (!hasArt) return vec3(.128,.127,.121);
      float lod = log2(float(textureSize(labelArt,0).x)/(size.y*${2*SCALE}*radius));
      return textureLod(labelArt,uv,max(0.,lod)).rgb;
    }

    float pressed(float t, float aa) {
      float k = smoothstep(-aa,aa,t)*(1.-smoothstep(hours-aa,hours+aa,t));
      if (day.x>=0.) k *= .095+.905*smoothstep(day.x-aa,day.x+aa,t)*(1.-smoothstep(day.y-aa,day.y+aa,t));
      return k;
    }
    // When a strand is too narrow to resolve, keep the slow change of
    // colour along it. A constant average would turn smoky vinyl flat grey.
    vec3 distantInk(vec2 uv, float flow) {
      vec3 mainInk = texture(ink,uv).rgb;
      vec3 accent = mix(texture(ink,uv+vec2(.25,0.)).rgb,texture(ink,uv+vec2(.5,0.)).rgb,.45);
      return mix(mainInk,accent,.354+.235*flow);
    }
    vec2 sampleAt(float t, float offset) {
      return vec2((fract(t)*${SAMPLES}. + ${PAD}.)/${WIDTH}.,(floor(t)+1.5+offset)/rows);
    }
    vec4 wax(vec2 p, float r, float px) {
      float a = atan(p.x,-p.y)/tau;
      float depth = (outerR-r)/pitch - .5;
      if (depth>hours+1.) return vec4(0.);
      float t = floor(depth-a+.5)+a, u = depth-t;
      float blur = px/pitch;
      float detail = 1.-smoothstep(.10,.31,blur);
      // The strands stretch along listening time. Vary their widths
      // gradually and shear the join so the inks fold into one another.
      float tide = sin(t*21.8+1.4*sin(11.9*t)+1.2*sin(7.*p.x));
      float eddy = sin(48.*t+.9*tide);
      float bend = .027*u*tide+.007*eddy*(1.-4.*u*u);
      // Both sides of a turn share one sample at the boundary, even
      // when the pixel straddles the last and first strands.
      float core = detail*(1.-smoothstep(.32,.5,abs(u)));
      float time = t + mix(.008*sin(12.*p.x+5.*p.y),bend,core);
      float dy = .5*sign(u)*smoothstep(max(.0,.5-1.4*blur),.5,abs(u));
      dy = mix(dy,u,smoothstep(.27,.57,blur));
      vec2 uv = sampleAt(time,dy);
      vec3 dye = vec3(0.);
      if (core<1.) {
        float flow = .59*sin(37.*r+4.*p.y+1.6*sin(5.*p.x))
                   + .41*sin(73.*r+3.*p.x+1.3*sin(7.*p.y));
        dye = distantInk(uv,flow);
        // Average along the arc too when one pixel spans a short song.
        float dt = .07*px/r;
        if (blur>.3) {
          vec3 sides = distantInk(sampleAt(time-dt,dy),flow)+distantInk(sampleAt(time+dt,dy),flow);
          dye = mix(dye,(dye+sides)/3.,smoothstep(.3,.55,blur));
        }
        if (blur>1.) {
          int n = min(8,int(ceil(blur*.72)));
          vec3 sum = dye;
          for (int i=1; i<=n; ++i) {
            float x = i%2==1 ? dt : -dt;
            float y = float(i)*blur*.68/float(n);
            sum += distantInk(sampleAt(time+x,dy+y),flow) + distantInk(sampleAt(time-x,dy-y),flow);
          }
          dye = mix(dye,sum/float(n*2+1),smoothstep(1.,1.7,blur));
        }
      }
      if (core>0.) {
        float fold = sin(37.8*t+1.6*eddy);
        float v = .5+u + (.058*fold+.033*sin(t*73.+u*5.))*(1.-4.*u*u);
        float w = .057+.68*blur;
        float lo = .36+.22*tide+.115*eddy;
        float mid = .62+.175*sin(t*24.6+.7*tide)+.115*eddy;
        float hi = .80+.145*sin(t*29.1-1.6*eddy);
        float drift = .009*sin(25.*t+5.*u);
        vec3 first = texture(ink,uv).rgb;
        vec3 second = texture(ink,sampleAt(time+drift,dy)+vec2(.25,0.)).rgb;
        vec3 third = texture(ink,sampleAt(time-.7*drift,dy)+vec2(.5,0.)).rgb;
        vec3 last = texture(ink,uv+vec2(.75,0.)).rgb;
        vec3 strand = mix(first,second,smoothstep(lo-w,lo+w,v));
        strand = mix(strand,third,smoothstep(mid-w,mid+w,v));
        strand = mix(strand,last,smoothstep(hi-w,hi+w,v));
        float vein = .64+.23*sin(19.4*t+2.3*tide);
        strand = mix(strand,second,.66*band(v,vein,.032,1.4*w));
        strand = mix(strand,first,.73*band(v,lo+.19+.07*fold,.023,1.2*w));
        dye = mix(dye,strand,core);
      }
      float aa = max(.005,px*.22);
      float coverage = mix(pressed(t,aa),pressed(t+sign(dy),aa),abs(dy));
      float edge = smoothstep(.30,.5,abs(u));
      float gap = mask(abs(u)-.463,max(.053,blur));
      float relief = gap*(.935-.22*edge-.064*cos(tau*(u*2.+tide*.13))*(1.-smoothstep(.13,.25,blur)));
      float line = .09*cos(tau*u)*(1.-smoothstep(.26,.49,blur));
      return vec4(dye,coverage*mix(.91+line,relief,detail));
    }

    vec3 vinyl(vec2 p, vec2 rotated, float r, float px) {
      vec2 n = p / max(.001,r);
      vec2 light = normalize(vec2(-.66,-.83) - inv[2].xy * 1.9);
      float along = dot(n,light);
      float crossLight = dot(n,vec2(light.y,-light.x));
      float key = .6+.4*smoothstep(-1.,1.,along);
      float fine = ripple(r+.00048*sin(r*175.),306.,px);
      float mid = ripple(r+.001*sin(r*113.),137.,px);
      float track = ripple(r+.002*sin(r*56.),61.,px);
      float slope = .59*fine + .27*mid + .15*track;
      float grain = ripple(r,222.,px)*.16 + ripple(r,81.,px)*.14 + ripple(r,37.,px)*.075;
      float cuts = band(r,.505,.002,px) + band(r,.652,.003,px)
                 + band(r,.736,.002,px) + band(r,.875,.0026,px);
      float groove = mask(innerR-r,px)*mask(r-outerR,px)*(1.-.94*cuts);
      float normal = crossLight + slope*.047 + .011*sin(23.*r) + .037*grain;
      float strip = .18*lobe(normal*3.1) + .47*lobe((normal-.09)*6.)
                  + .43*lobe((normal+.042)*15.);
      float bounce = lobe((crossLight-.71)*7.)*.07 + lobe((crossLight+.87)*4.)*.055;
      float sheen = (strip*key*.63 + bounce) * (.9 + .32*slope + .14*track + .2*grain);
      float coat = .017 + .079*lobe((crossLight+.1)*2.5)*key + .018*along;
      vec3 base = vec3(.024,.024,.027);
      vec3 c = base*(1.+groove*(.11*slope + .059*grain)) +
               (1.-base*.71)*(coat + groove*(.026 + sheen + slope*.038 + .028*grain));
      if (hours>0. && r>innerR && r<outerR) {
        vec4 dye = wax(rotated,r,px);
        float relief = .88 + .31*slope + .21*grain + .097*track;
        float glint = (.42*lobe((normal+.042)*17.) + .22*lobe((normal-.09)*8.)) * key;
        vec3 pressedColor = dye.rgb*relief*(1.-.25*cuts);
        pressedColor += (1.-pressedColor)*(.012+glint*groove*(.98+.26*slope));
        c = mix(c,pressedColor,dye.a);
      }
      float lead = band(r,.966,.001,px)+band(r,.973,.001,px)+band(r,.383,.001,px);
      float run = band(r,.363+atan(rotated.y,rotated.x)*.004,.00095,px);
      c += (lead+run)*(.08+.18*strip);
      c *= 1.-.68*band(r,.986,.006,px);
      c += band(r,.981,.001,px)*(.07+.07*along);
      c += band(r,.994,.003,px)*(.14+.24*along*along+.15*along);
      c += band(r,.343,.002,px)*(.18-.15*along);
      c *= 1.-.75*band(r,.339,.002,px);
      return c;
    }

    void main() {
      vec2 screen = vec2(gl_FragCoord.x,size.y-gl_FragCoord.y);
      vec2 q = (screen-.5*size)/(size.y*${SCALE});
      vec3 eye = inv[2]*${CAMERA}.;
      vec3 ray = inv * vec3(q,0.);
      vec2 center = sleeve ? vec2(slide-.684,0.) : vec2(0.);
      vec2 p = face(ray,eye,0.) - center;
      vec2 back = face(ray,eye,-.026) - center;
      float r = length(p);
      float px = max(.0001,length(vec2(dFdx(r),dFdy(r))));
      float pixel = 1./(size.y*${SCALE});
      vec2 cover = face(ray,eye,.046)+vec2(.684,0.);
      float jacket = box(cover);
      float seam = box(face(ray,eye,-.038)+vec2(.684,0.));
      float shadow = length(back-vec2(.009,.028))-1.;
      if (sleeve) shadow = min(shadow,box(cover-vec2(.012,.036)));
      color = vec4(0.,0.,0.,.51*(1.-smoothstep(-.026,.061,shadow)));
      float side = mask(length(back)-1.,pixel);
      color = mix(color, vec4(vec3(.043+.102*abs(back.x)),1.),side);
      vec2 local = mat2(spin.x,-spin.y,spin.y,spin.x)*p;
      if (r < 1.+pixel) {
        vec3 c = vinyl(p,local,r,px);
        if (r < labelR+pixel) {
          vec3 paper = artwork(.5+.5*local/labelR,labelR);
          c = mix(c,paper,mask(r-labelR,px));
          c = mix(c,vec3(.125+.10*p.y/.024),mask(r-.026,px));
        }
        if (mark.x<2.) {
          float d = length(local-mark);
          c *= 1.-.58*mask(d-1.6*dotSize,dotSize);
          c = mix(c,vec3(1.),mask(d-dotSize,pixel));
        }
        color = mix(color,vec4(c,1.),mask(r-1.,px));
        color *= 1.-mask(max(r,length(back))-.021,pixel);
      }
      if (sleeve) {
        color.rgb *= .32+.68*smoothstep(-.018,.117,jacket);
        color = mix(color,vec4(vec3(.24+.08*cover.x),1.),mask(seam,pixel));
        color = mix(color,vec4(artwork(.5+.5*cover,1.),1.),mask(jacket,pixel));
      }
    }`;

  // This is the entire GL backend. The same code runs locally if the host
  // disallows blob workers or explicitly asks for a synchronous GL probe.
  function device(surface, { vertex, fragment, WIDTH, SCALE }, notify) {
    const gl = surface.getContext('webgl2', { alpha:true, antialias:false, depth:false, stencil:false });
    if (!gl) return null;
    const cache = new Map();
    let program, parallel, linked, uniforms, blank;
    surface.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      cache.clear();
      program = uniforms = blank = null;
      notify('lost');
    });
    surface.addEventListener('webglcontextrestored', () => notify('restored'));

    function texture(mip = false) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tex;
    }

    // One idle callback per stage. Never force the browser to finish the
    // compile in the same task as the link request.
    function prepare() {
      if (!program) {
        parallel = gl.getExtension('KHR_parallel_shader_compile');
        program = gl.createProgram();
        linked = false;
        for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
          const shader = gl.createShader(type);
          gl.shaderSource(shader, source);
          gl.compileShader(shader);
          gl.attachShader(program, shader);
          gl.deleteShader(shader);
        }
        gl.linkProgram(program);
        gl.flush();
        return 'more';
      }
      if (!linked) {
        if (parallel && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) return 'more';
        linked = gl.getProgramParameter(program, gl.LINK_STATUS);
        if (!linked) {
          console.warn('Tess record, using Canvas 2D', gl.getProgramInfoLog(program));
          return 'fallback';
        }
        return 'more';
      }
      if (!uniforms) {
        gl.useProgram(program);
        uniforms = {};
        for (const key of ['size','inv','spin','slide','sleeve','mark','day','dotSize','hours','pitch','rows','hasArt','ink']) {
          uniforms[key] = gl.getUniformLocation(program, key);
        }
        gl.uniform1i(uniforms.ink, 1);
        return 'more';
      }
      gl.activeTexture(gl.TEXTURE0);
      blank = texture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      return 'ready';
    }

    function upload(d) {
      if (!cache.has(d.id)) cache.set(d.id, {});
      const s = cache.get(d.id);
      gl.activeTexture(gl.TEXTURE0);
      if ('label' in d) {
        if (s.art) gl.deleteTexture(s.art);
        s.art = null;
        if (d.label) {
          s.art = texture(true);
          try {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, d.label);
            gl.generateMipmap(gl.TEXTURE_2D);
          } catch {
            gl.deleteTexture(s.art);
            s.art = null;
          }
        }
      }
      gl.bindTexture(gl.TEXTURE_2D, s.art || blank);
      gl.activeTexture(gl.TEXTURE1);
      if (d.ink && s.capacity !== d.capacity) {
        if (s.texture) gl.deleteTexture(s.texture);
        s.texture = texture();
        s.capacity = d.capacity;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, WIDTH, s.capacity, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      gl.bindTexture(gl.TEXTURE_2D, s.texture || blank);
      if (d.ink) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, d.dirty, WIDTH, d.rows-d.dirty, gl.RGBA, gl.UNSIGNED_BYTE, d.ink, 0);
      }
      return s;
    }

    function draw(d) {
      const { width:w, height:h } = d;
      if (surface.width < w) surface.width = w;
      if (surface.height < h) surface.height = h;
      gl.viewport(0, 0, w, h);
      const s = upload(d), u = uniforms;
      gl.uniform2f(u.size, w, h);
      gl.uniformMatrix3fv(u.inv, false, d.matrix);
      gl.uniform2f(u.spin, Math.cos(d.angle), Math.sin(d.angle));
      gl.uniform1f(u.slide, d.slide * 1.33);
      gl.uniform1i(u.sleeve, d.sleeve);
      gl.uniform1i(u.hasArt, !!s.art);
      gl.uniform1f(u.hours, d.hours);
      gl.uniform1f(u.pitch, d.pitch);
      gl.uniform1f(u.rows, s.capacity || 1);
      gl.uniform2f(u.day, ...(d.day || [-1, -1]));
      gl.uniform2f(u.mark, ...d.mark);
      gl.uniform1f(u.dotSize, Math.max(.012, 1.62 / (SCALE * d.size)));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return surface;
    }

    function drop(id) {
      const s = cache.get(id);
      if (!s) return;
      if (s.texture) gl.deleteTexture(s.texture);
      if (s.art) gl.deleteTexture(s.art);
      cache.delete(id);
    }

    return {
      prepare, draw, drop,
      shrink(w,h) {
        if (surface.width > w) surface.width = w;
        if (surface.height > h) surface.height = h;
      },
      reset() {
        for (const id of cache.keys()) drop(id);
        if (blank) gl.deleteTexture(blank);
        if (program) { gl.useProgram(null); gl.deleteProgram(program); }
        blank = uniforms = program = null;
      }
    };
  }

  function runWorker(device) {
    let gpu, lost;
    const notify = status => {
      lost = status === 'lost';
      self.postMessage({status});
    };
    self.onmessage = ({ data:d }) => {
      if (d.init) {
        gpu = device(new OffscreenCanvas(1,1), d.init, notify);
        notify(gpu ? 'more' : 'fallback');
      } else if (!gpu) return;
      else if (d.prepare) {
        if (!lost) notify(gpu.prepare());
      } else if (d.drop) gpu.drop(d.drop);
      else if (d.shrink) gpu.shrink(...d.shrink);
      else {
        if (!lost) {
          const bitmap = gpu.draw(d).transferToImageBitmap();
          self.postMessage({ token:d.token, bitmap }, [bitmap]);
        }
        d.label?.close();
      }
    };
  }

  const config = { vertex, fragment, WIDTH, SCALE };
  // A bitmap can be as large as the biggest visible record. Also cap the
  // total queue, even when a whole shelf comes into view at once.
  const inflight = new Map(), maxFlights = 3;
  let local, worker, noWorker = false, workerBusy = false, lost = false, ready = false, fallback = false;
  let id = 0, token = 0;
  function supported() {
    if (!local && !worker && !fallback) {
      local = device(canvas(1), config, statusChanged);
      fallback = !local;
    }
    return !fallback && !lost;
  }

  function statusChanged(status) {
    workerBusy = false;
    ready = status === 'ready';
    if (status === 'lost' || status === 'restored' || status === 'fallback') {
      pause();
      lost = status === 'lost';
      fallback = status === 'fallback';
      for (const s of records.values()) {
        forget(s);
        queue(s);
      }
    }
    wake();
  }

  function receive({ data }) {
    if (data.status) return statusChanged(data.status);
    const s = inflight.get(data.token);
    if (s) {
      inflight.delete(data.token);
      const { matrix, angle, moving } = s.flight;
      s.flight = null;
      if (s.visible && !document.hidden) {
        blit(s, data.bitmap, matrix, angle);
        if (moving) pending.add(s);
      }
    }
    data.bitmap.close();
    wake();
  }

  function start() {
    // Even getContext alone can block for hundreds of milliseconds while
    // Chromium brings up the GPU process. Keep that call off Spotify's UI.
    if (!noWorker && window.Worker && window.OffscreenCanvas) {
      const url = URL.createObjectURL(new Blob(['(',runWorker.toString(),')(',device.toString(),');'],
        {type:'text/javascript'}));
      try {
        worker = new Worker(url);
        worker.onmessage = receive;
        worker.onerror = () => {
          worker?.terminate();
          worker = null;
          // A restrictive worker policy still permits a local idle draw.
          noWorker = true;
          statusChanged('restored');
        };
        workerBusy = true;
        worker.postMessage({init:config});
        return;
      } catch {
        worker?.terminate();
        worker = null;
        workerBusy = false;
      } finally { URL.revokeObjectURL(url); }
    }
    supported();
    wake();
  }

  function forget(s) {
    if (s.flight) inflight.delete(s.flight.token);
    s.flight = null;
    s.last = s.dirty = s.capacity = 0;
    s.sentLabel = undefined;
    s.print = s.building = null;
  }

  function release(s) {
    if (s.last && worker && ready) worker.postMessage({drop:s.id});
    local?.drop(s.id);
    forget(s);
  }

  function point(s, ms) {
    const t = ms / HOUR, r = OUTER - (t + .5) * s.pitch;
    return [Math.sin(t * TAU) * r, -Math.cos(t * TAU) * r];
  }

  function blit(s, source, matrix, angle) {
    const { width:w, height:h } = s;
    s.ctx.globalCompositeOperation = 'copy';
    s.ctx.drawImage(source, 0, source.height-h, w, h, 0, 0, w, h);
    s.drawn = true;
    s.matrix = matrix;
    s.displayAngle = angle;
    s.flat = false;
    s.onDraw?.();
  }

  function labelFor(s) {
    if (!s.label) return null;
    const max = Math.ceil(s.height * (s.sleeve ? 1 : LABEL));
    if (!worker && s.label.width <= max && s.label.height <= max) return s.label;
    const n = Math.min(max, s.label.width || max);
    const small = worker ? new OffscreenCanvas(n,n) : canvas(n);
    try {
      small.getContext('2d').drawImage(s.label,0,0,n,n);
      return worker ? small.transferToImageBitmap() : small;
    } catch { return null; }
  }

  function draw(s, moving) {
    const matrix = view(s.x.value, s.y.value);
    if (fallback || lost) {
      s.flat = s.drawn = true;
      s.matrix = matrix;
      s.displayAngle = s.angle;
      drawFlat(s);
      s.onDraw?.();
      return;
    }
    const { id, width, height, sleeve, size, angle, pitch, rows, day } = s;
    const d = { id, width, height, sleeve, size, matrix, angle, pitch, rows, day,
      slide:s.slide.value, hours:rows ? s.total/HOUR : 0,
      mark:rows && s.now != null ? point(s,s.now) : [3,3] };
    const transfers = [];
    if (s.label !== s.sentLabel) {
      d.label = labelFor(s);
      if (worker && d.label) transfers.push(d.label);
      s.sentLabel = s.label;
    }
    if (rows > s.capacity) {
      s.capacity = s.ink.length / (4*WIDTH);
      s.dirty = 0;
    }
    if (s.dirty < rows) {
      d.dirty = s.dirty;
      d.capacity = s.capacity;
      d.ink = s.ink.subarray(s.dirty*WIDTH*4,rows*WIDTH*4);
      if (worker) {
        d.ink = d.ink.slice();
        transfers.push(d.ink.buffer);
      }
      s.dirty = rows;
    }
    if (!worker) return blit(s,local.draw(d),matrix,angle);
    // Backpressure keeps a slow GPU from accumulating superseded frames.
    // Hit testing follows the last presented pose until the next arrives.
    d.token = ++token;
    s.flight = { token, matrix, angle, moving };
    inflight.set(token,s);
    try { worker.postMessage(d,transfers); }
    catch {
      // A tainted bitmap cannot cross into the worker.
      d.label?.close();
      d.label = null;
      worker.postMessage(d);
    }
  }

  // Cache the pigment in record space. Even without GL, turning a record
  // only turns that print and the label under a stationary reflection.
  function flatPrint(s) {
    // Limit the software underprint and build it in slices. Thousands of
    // individual arc strokes are slow and leave gaps between colour changes.
    const n = Math.min(800, s.height);
    if (!s.building) s.building = { pixels: new ImageData(n,n), row: 0 };
    const b = s.building, out = b.pixels.data, radius = n * SCALE;
    const blur = 1 / (radius*s.pitch), detail = clamp((.38-blur)/.27);
    const end = Math.min(n, b.row + Math.max(12, Math.floor(25000/n)));
    for (; b.row < end; b.row++) {
      const y = (b.row+.5-n/2)/radius;
      for (let j = 0; j < n; j++) {
        const x = (j+.5-n/2)/radius, r = Math.sqrt(x*x+y*y);
        if (r > OUTER || r < INNER) continue;
        const a = Math.atan2(x,-y)/TAU, depth = (OUTER-r)/s.pitch-.5;
        const t = a + Math.round(depth-a);
        if (t < 0 || t*HOUR > s.total) continue;
        const u = depth-t, tide = Math.sin(t*21.8+1.4*Math.sin(11.9*t)+1.2*Math.sin(7*x));
        const eddy = Math.sin(42*t+.9*tide), time = t+detail*(.022*u*tide+.007*eddy*(1-4*u*u));
        const row = Math.floor(time);
        const p = ((row+1)*WIDTH + PAD + Math.floor((time-row)*SAMPLES))*4;
        const q = (b.row*n+j)*4;
        const v = .5+u, w = .10+blur;
        const lo = clamp(.5+(v-.36-.22*tide-.115*eddy)/w);
        const mid = clamp(.5+(v-.62-.16*Math.sin(t*24.6)-.115*eddy)/w);
        const hi = clamp(.5+(v-.80-.14*Math.sin(t*29.1-1.6*eddy))/w);
        for (let k=0; k<3; k++) {
          const a = s.ink[p+k], b = s.ink[p+k+STRIDE*4];
          const c = s.ink[p+k+STRIDE*8], d = s.ink[p+k+STRIDE*12];
          const streak = ((a*(1-lo)+b*lo)*(1-mid)+c*mid)*(1-hi)+d*hi;
          out[q+k] = detail*streak+(1-detail)*(.65*a+.2*b+.15*c);
        }
        const gap = clamp(.5+(.455-Math.abs(u))/blur);
        out[q+3] = s.day && (t < s.day[0] || t > s.day[1]) ? 25 : 222 * (.9+detail*(gap-.9));
      }
    }
    if (b.row < n) return false;
    s.print = canvas(n);
    s.print.getContext('2d').putImageData(b.pixels,0,0);
    s.building = null;
    return true;
  }

  function drawFlat(s) {
    const c = s.ctx, radius = s.height * SCALE, m = s.matrix;
    function circle(r, fill) {
      c.beginPath();
      c.arc(0, 0, r, 0, TAU);
      if (fill) { c.fillStyle = fill; c.fill(); }
    }
    function cover(r) {
      if (s.label) {
        try { c.drawImage(s.label,-r,-r,r*2,r*2); } catch { /* Leave blank. */ }
      }
    }
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, s.width, s.height);
    c.save();
    c.translate(s.width/2, s.height/2);
    c.transform(m[0]*radius,0,m[1]*radius,m[4]*radius,0,0);
    c.save();
    if (s.sleeve) c.translate(s.slide.value * 1.33 - .684, 0);
    c.shadowBlur = .04 * radius;
    c.shadowOffsetY = .025 * radius;
    c.shadowColor = '#000a';
    circle(1, '#101011');
    c.shadowColor = 'transparent';
    c.save();
    c.rotate(s.angle);
    if (s.rows) {
      c.drawImage(s.print,-.5/SCALE,-.5/SCALE,1/SCALE,1/SCALE);
    }
    c.restore();
    const g = c.createConicGradient(-2.2 + m[2], 0, 0);
    for (const offset of [0,.5]) {
      for (const [f,k] of [[0,.34],[.035,.13],[.1,0],[.4,0],[.48,.2],[.5,.34]]) g.addColorStop(offset+f,'rgba(255,255,255,'+k+')');
    }
    circle(.988,g);
    c.strokeStyle = '#ffffff22';
    c.lineWidth = .55/radius;
    for (let r = INNER; r < OUTER; r += Math.max(.006, 3/radius)) { circle(r); c.stroke(); }
    for (const r of [.995,.968,.38,.344]) { circle(r); c.stroke(); }
    c.rotate(s.angle);
    c.save();
    circle(LABEL, '#222');
    c.clip();
    cover(LABEL);
    c.restore();
    c.globalCompositeOperation = 'destination-out';
    circle(.022, '#000');
    c.restore();
    if (s.rows && s.now != null) {
      c.save();
      c.rotate(s.angle);
      c.translate(...point(s,s.now));
      circle(Math.max(.012,1.62/(SCALE*s.size)), '#fff');
      c.restore();
    }
    if (s.sleeve) {
      c.translate(-.684,0);
      c.shadowColor = '#000a';
      c.shadowBlur = .06 * radius;
      c.shadowOffsetY = .022 * radius;
      c.fillStyle = '#222';
      c.fillRect(-1,-1,2,2);
      c.shadowColor = 'transparent';
      cover(1);
    }
    c.restore();
  }

  const records = new Map(), pending = new Set();
  const idle = window.requestIdleCallback || (fn => setTimeout(fn, 0));
  const cancelIdle = window.cancelIdleCallback || clearTimeout;
  let observer, frame = 0, warming = 0, expiry = 0;

  // A small spinning record must not keep a closed full-screen player's
  // Retina buffer alive. Each visible canvas already has its own last frame.
  function shrink() {
    if (!worker && !local) return;
    let width = 1, height = 1;
    for (const s of records.values()) {
      if (!s.visible || !s.last) continue;
      width = Math.max(width, s.width);
      height = Math.max(height, s.height);
    }
    if (worker && ready) worker.postMessage({shrink:[width,height]});
    else local?.shrink(width,height);
  }

  function trim() {
    expiry = 0;
    let active = false;
    const now = performance.now();
    for (const s of records.values()) {
      if (s.visible && !document.hidden && (s.flight || pending.has(s) || (s.last && now - s.last < 5000))) active = true;
      else {
        if (s.flight) pending.add(s);
        release(s);
      }
    }
    if (active) expiry = setTimeout(trim, 5000);
    shrink();
  }

  function wake() {
    if (frame || warming || workerBusy || document.hidden || !pending.size || inflight.size >= maxFlights) return;
    if (ready || fallback || lost) frame = requestAnimationFrame(tick);
    else warming = idle(() => {
      warming = 0;
      if (document.hidden || !pending.size) return;
      if (worker) {
        workerBusy = true;
        worker.postMessage({prepare:true});
      } else if (local) statusChanged(local.prepare());
      else start();
    }, { timeout: 250 });
  }

  function queue(s) {
    if (s.visible && s.target) {
      if (s.flight) { s.flight.moving = true; return; }
      if (!pending.has(s)) s.previous = 0;
      pending.add(s);
      wake();
    }
  }

  function pause() {
    if (warming) cancelIdle(warming);
    if (frame) cancelAnimationFrame(frame);
    warming = frame = 0;
  }

  function visibility() {
    if (document.hidden) {
      pause();
      clearTimeout(expiry);
      trim();
    } else wake();
  }

  function observe(entries) {
    for (const e of entries) {
      const s = records.get(e.target);
      if (!s) continue;
      s.visible = e.isIntersecting && e.intersectionRect.width > 0 && e.intersectionRect.height > 0;
      if (s.visible) queue(s);
      else {
        pending.delete(s);
        release(s);
      }
    }
    shrink();
    if (!pending.size) pause();
    else wake();
  }

  // Closed-form critical damping is stable even if a frame was missed.
  const spring = () => ({ value: 0, goal: 0, velocity: 0 });
  function advance(a, dt) {
    const delta = a.value - a.goal, k = a.velocity + 19 * delta;
    const decay = Math.exp(-19*dt);
    a.velocity = (a.velocity - k*19*dt)*decay;
    a.value = a.goal + (delta+k*dt)*decay;
    if (Math.abs(a.value-a.goal) + Math.abs(a.velocity)*.05 < .00025) {
      a.value = a.goal;
      a.velocity = 0;
    }
    return a.value !== a.goal || a.velocity !== 0;
  }

  function tick(now) {
    frame = 0;
    if (document.hidden) return;
    const start = performance.now();
    // Give each visible canvas a turn even when a previous draw stalled.
    for (const s of [...pending]) {
      if (inflight.size >= maxFlights) break;
      pending.delete(s);
      pending.add(s);
      if (s.pending < s.rows) {
        s.dirty = Math.min(s.dirty, s.pending);
        const end = Math.min(s.pending + 8, s.rows);
        press(s, s.pending, end);
        s.pending = end;
        if (end < s.rows) {
          if (performance.now() - start > 4) break;
          continue;
        }
      }
      if (s.rows && (fallback || lost) && !s.print && !flatPrint(s)) {
        if (performance.now() - start > 4) break;
        continue;
      }
      const dt = s.previous ? Math.max(0, (now - s.previous)/1000) : 1/60;
      s.previous = now;
      s.last = performance.now();
      if (s.spin) {
        if (s.spin.start == null) s.spin.start = now;
        const t = Math.min(s.spin.duration, (now-s.spin.start)/1000);
        const brake = Math.max(0, t-s.spin.duration+.8);
        s.angle = (s.spin.angle + (t - brake*brake/.8*.5)*s.spin.speed) % TAU;
        s.spin.current = s.spin.speed * (1 - brake/.8);
        if (t >= s.spin.duration) s.spin = null;
      }
      const x = advance(s.x,dt), y = advance(s.y,dt), slide = advance(s.slide,dt);
      const moving = !!s.spin || x || y || slide;
      draw(s, moving);
      if (s.flight || !moving) pending.delete(s);
      if (performance.now() - start > 4) break;
    }
    if (!expiry) expiry = setTimeout(trim, 5100);
    wake();
  }

  function create(target, {kind = 'week', size = 220, dpr = devicePixelRatio, onDraw,
                           reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches} = {}) {
    if (records.has(target)) throw new Error('Dispose the previous record first');
    const sleeve = kind === 'sleeve';
    const width = Math.round((sleeve ? 1.65 : 1)*size*dpr), height = Math.round(size*dpr);
    target.width = width;
    target.height = height;
    target.style.width = (sleeve ? 1.65 : 1)*size+'px';
    target.style.height = size+'px';
    const s = { id: ++id, target, onDraw, ctx: target.getContext('2d'), sleeve, size, width, height,
      x: spring(), y: spring(), slide: spring(), angle: 0, total: 0, list: [],
      rows: 0, dirty: 0, capacity: 0, pending: 0, pitch: 1, now: null };
    if (!observer) {
      observer = new IntersectionObserver(observe, { root: document });
      document.addEventListener('visibilitychange', visibility);
    }
    records.set(target, s);
    observer.observe(target);
    function move(a, goal) {
      if (a.goal === goal) return;
      a.goal = goal;
      if (reducedMotion) a.value = goal;
      queue(s);
    }
    return {
      set(data) {
        if (!s.target) return;
        let changed = false;
        if (kind === 'week' && ('segments' in data || 'totalMs' in data)) {
          changed = updateInk(s, data.segments ?? s.list, data.totalMs ?? s.total);
        }
        if ('label' in data && s.label !== data.label) {
          s.label = data.label;
          changed = true;
        }
        const now = 'now' in data ? data.now : s.now;
        const marker = now == null ? null : clamp(now,0,s.total);
        if (marker !== s.now) { s.now = marker; changed = true; }
        if (changed) queue(s);
      },
      tilt(x,y) {
        if (reducedMotion) return;
        move(s.x,clamp(x,-1,1));
        move(s.y,clamp(y,-1,1));
      },
      spin(on, seconds = 12) {
        if (reducedMotion || (!on && !s.spin)) return;
        if (!on && s.spin.duration === .8) return;
        if (!on && !s.spin.current) { s.spin = null; return; }
        s.spin = { angle: s.angle, duration: on ? seconds : .8, speed: on ? .8 : s.spin.current };
        queue(s);
      },
      highlight(range) {
        const day = range && [range[0]/HOUR,range[1]/HOUR];
        if (day?.[0] === s.day?.[0] && day?.[1] === s.day?.[1]) return;
        s.day = day;
        s.print = s.building = null;
        queue(s);
      },
      hit: (x,y) => hit(s,x,y),
      out: amount => move(s.slide, clamp(amount)),
      snapshot() {
        if (!s.target) return null;
        const copy = canvas(width,height);
        copy.getContext('2d').drawImage(s.target,0,0);
        return copy;
      },
      dispose() {
        if (!s.target) return;
        pending.delete(s);
        records.delete(s.target);
        observer.unobserve(s.target);
        release(s);
        shrink();
        s.onDraw = s.ctx = s.target = s.ink = s.label = s.list = null;
        if (!pending.size) pause();
        else wake();
        if (!records.size) {
          observer.disconnect();
          observer = null;
          document.removeEventListener('visibilitychange', visibility);
          clearTimeout(expiry);
          trim();
          worker?.terminate();
          worker = null;
          workerBusy = ready = lost = false;
          local?.reset();
        }
      }
    };
  }

  window.TessRecord3D = { supported, create, palette };
})();
