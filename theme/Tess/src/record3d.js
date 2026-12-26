// Tess Music · a listening week, a black LP and a sleeve. Plain script, no network.
//
// TessRecord3D.supported() probes the shared WebGL2 surface if explicitly called.
// create(canvas, {kind: 'week' | 'vinyl' | 'sleeve', size, dpr, reducedMotion})
// needs no probe. It waits for visibility and idle time and falls back to 2D.
// size is the CSS height. A sleeve reserves 1.65 × size including the slide.
//   set({segments: [{start, ms, colors: [[r,g,b], ...], id}], totalMs, label, now})
//   Times are listening milliseconds from zero, sorted, without wall-clock gaps.
//   RGB bytes, decoded square CanvasImageSource or null. Treat entries and art as
//   immutable. Pass a full list on append. Omit unchanged fields, e.g. set({now}).
//   now: null hides the needle. palette(image) samples a cover or returns greys.
//   spin(true) starts a 12 s turn sequence. spin(false) brakes. tilt(x,y) takes
//   pointer coordinates in [-1,1], +y down. out(0..1) slides the LP from its sleeve.
//   highlight([start,end] | null) isolates a stretch. hit(x,y) takes local CSS px,
//   returns {ms,index} or null. snapshot() copies the last frame to a new canvas.
//   Dispose with dispose() when removing a canvas. Recreate on size or DPR change.
(function () {
  'use strict';

  const HOUR = 3600000, TAU = Math.PI * 2;
  const OUTER = .956, INNER = .399, LABEL = .334, SCALE = .455, CAMERA = 6;
  const SAMPLES = 1024, PAD = 16, WIDTH = SAMPLES + 2 * PAD;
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

  // A row of ink is one hour. The gutters continue into adjacent hours, so
  // filtering across twelve o'clock never picks up the wrong end of a song.
  // Changing the pitch as a week grows only changes a uniform.
  function press(s, first, last) {
    const list = s.list, data = s.ink;
    for (let y = first; y < last; y++) {
      let i = lookup(list, Math.max(0, (y - 1 - PAD / SAMPLES) * HOUR));
      for (let x = 0, p = y * WIDTH * 4; x < WIDTH; x++, p += 4) {
        const ms = ((y - 1) + (x - PAD + .5) / SAMPLES) * HOUR;
        while (i + 1 < list.length && list[i + 1].start <= ms) i++;
        const song = list[i];
        const f = clamp((ms - song.start) / Math.max(1, song.ms));
        const colors = song.colors?.length ? song.colors : gray;
        const next = list[i + 1]?.colors?.length ? list[i + 1].colors : colors;
        const a = colors[0], b = colors[1] || a, c = colors[2] || b;
        const from = f < .5 ? a : f < .77 ? b : c;
        const to = f < .5 ? b : f < .77 ? c : next[0];
        let k = f < .5 ? f * 2 : f < .77 ? (f - .5) / .27 : (f - .77) / .23;
        k = k * k * (3 - 2 * k);
        for (let j = 0; j < 3; j++) {
          const streak = from[j] + (to[j] - from[j]) * k;
          data[p + j] = .74 * streak + .26 * (a[j] + (next[0][j] - a[j]) * f);
        }
        data[p + 3] = 255;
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
      s.pitch = (OUTER - INNER) / (Math.max(4, total / HOUR) + 1);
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
    const angle = (Math.atan2(px, -py) - s.angle) / TAU;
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

    // Hour is continuous along the groove. Across it, melt the two edges
    // together, leaving a hairline valley. Pigment moves with the wax.
    float pressed(float t, float aa) {
      float k = smoothstep(-aa,aa,t)*(1.-smoothstep(hours-aa,hours+aa,t));
      if (day.x>=0.) k *= .095+.905*smoothstep(day.x-aa,day.x+aa,t)*(1.-smoothstep(day.y-aa,day.y+aa,t));
      return k;
    }
    vec3 wax(vec2 p, float r, float px, vec3 base) {
      float a = atan(p.x,-p.y)/tau;
      float depth = (outerR-r)/pitch - .5;
      float nearest = floor(depth-a+.5);
      float t = nearest+a, u = depth-t;
      float blur = px/pitch;
      float detail = 1.-smoothstep(.085,.45,blur);
      float flow = sin(17.*p.y+4.*sin(8.*p.x)) + .65*sin(35.*p.x+19.*p.y);
      float wave = sin(44.*p.x+flow*3.+r*23.);
      float fold = sin(2.*tau*u+flow*2.+wave*1.6)*(1.-smoothstep(.085,.20,blur));
      float curl = sin(3.*fold+2.*wave+2.*flow)*(1.-smoothstep(.04,.11,blur));
      float ridge = cos(tau*u);
      float shift = detail*(.003*flow + .003*wave + .005*u + .0025*fold + .001*curl)*(.5+.5*ridge);
      float dy = mix(u,sign(u)*.5*smoothstep(.28,.5,abs(u)),detail);
      dy += detail*(.055*flow+.052*fold+.041*wave)*(.5+.5*ridge);
      vec2 uv = vec2((fract(t)*${SAMPLES}. + ${PAD}.)/${WIDTH}.,(floor(t)+1.5+dy)/rows);
      uv.x += shift;
      vec3 dye = texture(ink,uv).rgb;
      // When several hours land in a pixel, integrate across the turns.
      // Only thumbnails and very dense weeks take these extra samples.
      if (blur>1.) {
        int n = min(8,int(ceil(blur*.67)));
        vec3 sum = dye;
        for (int i=1; i<=n; ++i) {
          vec2 d = vec2((i%2==1 ? .17 : -.17)*px, float(i)*blur*.68/(float(n)*rows));
          sum += texture(ink,uv+d).rgb + texture(ink,uv-d).rgb;
        }
        dye = mix(dye,sum/float(n*2+1),smoothstep(1.,1.7,blur));
      }
      float edge = (.5-.5*ridge)*detail;
      float valley = edge*edge*edge;
      float density = .855 - .16*edge - .24*valley + detail*(.05*wave + .052*fold + .033*flow + .023*curl);
      float aa = max(.009,px*.22);
      float coverage = mix(pressed(t,aa),pressed(t+sign(dy),aa),abs(dy));
      return mix(base,dye*density,coverage);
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
      if (hours > 0. && r > innerR - px && r < outerR + px) base = wax(rotated,r,px,base);
      vec3 c = base*(1.+groove*(.11*slope + .059*grain)) +
               (1.-base*.71)*(coat + groove*(.026 + sheen + slope*.038 + .028*grain));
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

  let surface, gl, program, parallel, uniforms, blank, lost = false;
  function supported() {
    if (!surface) {
      surface = canvas(1);
      gl = surface.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false });
      if (gl) {
        surface.addEventListener('webglcontextlost', e => {
          e.preventDefault();
          lost = true;
          program = uniforms = blank = null;
          for (const s of records.values()) {
            s.art = s.texture = null;
            queue(s);
          }
        });
        surface.addEventListener('webglcontextrestored', () => {
          lost = false;
          // A sliced software draw may still be queued. Restart through
          // prepare() before the next GL draw uses the new context.
          pause();
          for (const s of records.values()) {
            s.print = s.building = null;
            queue(s);
          }
        });
      }
    }
    return !!gl && !lost;
  }

  function texture(mip = false) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  function prepare() {
    if (!supported() || uniforms) return true;
    if (!program) {
      parallel = gl.getExtension('KHR_parallel_shader_compile');
      program = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(program);
    }
    if (parallel && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn('Tess record, using Canvas 2D', gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      program = null;
      lost = true;
      return true;
    }
    gl.useProgram(program);
    uniforms = {};
    for (const key of ['size','inv','spin','slide','sleeve','mark','day','dotSize','hours','pitch','rows','hasArt','ink']) {
      uniforms[key] = gl.getUniformLocation(program, key);
    }
    gl.uniform1i(uniforms.ink, 1);
    blank = texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return true;
  }

  function upload(s) {
    gl.activeTexture(gl.TEXTURE0);
    if (!s.art && s.label && !s.badArt) {
      s.art = texture(true);
      try {
        let image = s.label;
        const max = Math.ceil(s.height * (s.sleeve ? 1 : LABEL));
        if (image.width > max || image.height > max) {
          const small = canvas(max);
          small.getContext('2d').drawImage(image, 0, 0, max, max);
          image = small;
        }
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.generateMipmap(gl.TEXTURE_2D);
      } catch {
        gl.deleteTexture(s.art);
        s.art = null;
        s.badArt = true;
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, s.art || blank);
    gl.activeTexture(gl.TEXTURE1);
    if (!s.rows) {
      gl.bindTexture(gl.TEXTURE_2D, blank);
      return;
    }
    if (!s.texture || s.capacity < s.rows) {
      if (s.texture) gl.deleteTexture(s.texture);
      s.texture = texture();
      s.capacity = s.ink.length / (4 * WIDTH);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, WIDTH, s.capacity, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      s.dirty = 0;
    } else gl.bindTexture(gl.TEXTURE_2D, s.texture);
    if (s.dirty < s.rows) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, s.dirty, WIDTH, s.rows - s.dirty, gl.RGBA, gl.UNSIGNED_BYTE, s.ink, s.dirty * WIDTH * 4);
      s.dirty = s.rows;
    }
  }

  function release(s) {
    if (s.texture) gl.deleteTexture(s.texture);
    if (s.art) gl.deleteTexture(s.art);
    s.texture = s.art = null;
    s.print = s.building = null;
  }

  function point(s, ms) {
    const t = ms / HOUR, r = OUTER - (t + .5) * s.pitch;
    return [Math.sin(t * TAU) * r, -Math.cos(t * TAU) * r];
  }

  function draw(s) {
    s.flat = !gl || lost;
    s.drawn = true;
    s.matrix = view(s.x.value, s.y.value);
    if (s.flat) return drawFlat(s);
    const { width: w, height: h } = s;
    if (surface.width < w) surface.width = w;
    if (surface.height < h) surface.height = h;
    gl.viewport(0, 0, w, h);
    upload(s);
    const u = uniforms;
    gl.uniform2f(u.size, w, h);
    gl.uniformMatrix3fv(u.inv, false, s.matrix);
    gl.uniform2f(u.spin, Math.cos(s.angle), Math.sin(s.angle));
    gl.uniform1f(u.slide, s.slide.value * 1.33);
    gl.uniform1i(u.sleeve, s.sleeve);
    gl.uniform1i(u.hasArt, !!s.art);
    gl.uniform1f(u.hours, s.rows ? s.total / HOUR : 0);
    gl.uniform1f(u.pitch, s.pitch);
    gl.uniform1f(u.rows, s.capacity || 1);
    gl.uniform2f(u.day, ...(s.day || [-1, -1]));
    gl.uniform2f(u.mark, ...(s.rows && s.now != null ? point(s, s.now) : [3, 3]));
    gl.uniform1f(u.dotSize, Math.max(.012, 1.62 / (SCALE * s.size)));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    s.ctx.globalCompositeOperation = 'copy';
    s.ctx.drawImage(surface, 0, surface.height - h, w, h, 0, 0, w, h);
  }

  // Cache the pigment in record space. Even without GL, turning a record
  // only turns that print and the label under a stationary reflection.
  function flatPrint(s) {
    // Limit the software underprint and build it in slices. Thousands of
    // individual arc strokes are slow and leave gaps between colour changes.
    const n = Math.min(800, s.height);
    if (!s.building) s.building = { pixels: new ImageData(n,n), row: 0 };
    const b = s.building, out = b.pixels.data, radius = n * SCALE;
    const end = Math.min(n, b.row + Math.max(12, Math.floor(40000/n)));
    for (; b.row < end; b.row++) {
      const y = (b.row+.5-n/2)/radius;
      for (let j = 0; j < n; j++) {
        const x = (j+.5-n/2)/radius, r = Math.sqrt(x*x+y*y);
        if (r > OUTER || r < INNER) continue;
        const a = Math.atan2(x,-y)/TAU, depth = (OUTER-r)/s.pitch-.5;
        const t = a + Math.round(depth-a);
        if (t < 0 || t*HOUR > s.total) continue;
        const row = Math.floor(t);
        const p = ((row+1)*WIDTH + PAD + Math.floor((t-row)*SAMPLES))*4;
        const q = (b.row*n+j)*4;
        const u = depth-t, mix = Math.abs(u)*.86;
        const other = p + Math.sign(u)*WIDTH*4;
        for (let k=0; k<3; k++) out[q+k] = s.ink[p+k]*(1-mix) + s.ink[other+k]*mix;
        out[q+3] = s.day && (t < s.day[0] || t > s.day[1]) ? 25 : 228 - 155*mix;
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

  function trim() {
    expiry = 0;
    let active = false;
    const now = performance.now();
    for (const s of records.values()) {
      if (s.last && now - s.last < 5000 && s.visible && !document.hidden) active = true;
      else release(s);
    }
    if (active) expiry = setTimeout(trim, 5000);
    else if (surface && (surface.width > 1 || surface.height > 1)) surface.width = surface.height = 1;
  }

  function wake() {
    if (frame || warming || document.hidden || !pending.size) return;
    if (surface && (!gl || uniforms || lost)) frame = requestAnimationFrame(tick);
    else warming = idle(() => {
      warming = 0;
      if (document.hidden || !pending.size) return;
      if (prepare()) frame = requestAnimationFrame(tick);
      else wake();
    }, { timeout: 250 });
  }

  function queue(s) {
    if (s.visible && s.target) {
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
    if (!pending.size) pause();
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
      if (s.rows && (!gl || lost) && !s.print && !flatPrint(s)) {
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
      draw(s);
      if (!s.spin && !x && !y && !slide) pending.delete(s);
      if (performance.now() - start > 4) break;
    }
    if (!expiry) expiry = setTimeout(trim, 5100);
    wake();
  }

  function create(target, {kind = 'week', size = 220, dpr = devicePixelRatio,
                           reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches} = {}) {
    if (records.has(target)) throw new Error('Dispose the previous record first');
    const sleeve = kind === 'sleeve';
    const width = Math.round((sleeve ? 1.65 : 1)*size*dpr), height = Math.round(size*dpr);
    target.width = width;
    target.height = height;
    target.style.width = (sleeve ? 1.65 : 1)*size+'px';
    target.style.height = size+'px';
    const s = { target, ctx: target.getContext('2d'), sleeve, size, width, height,
      x: spring(), y: spring(), slide: spring(), angle: 0, total: 0, list: [],
      rows: 0, dirty: 0, pending: 0, pitch: 1, now: null };
    if (!observer) {
      observer = new IntersectionObserver(observe);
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
          if (s.art) gl.deleteTexture(s.art);
          s.art = null;
          s.badArt = false;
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
      spin(on) {
        if (reducedMotion || (!on && !s.spin)) return;
        if (!on && s.spin.duration === .8) return;
        if (!on && !s.spin.current) { s.spin = null; return; }
        s.spin = { angle: s.angle, duration: on ? 12 : .8, speed: on ? .8 : s.spin.current };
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
        s.ctx = s.target = s.ink = s.label = s.list = null;
        if (!pending.size) pause();
        if (!records.size) {
          observer.disconnect();
          observer = null;
          document.removeEventListener('visibilitychange', visibility);
          clearTimeout(expiry);
          trim();
          if (blank) gl.deleteTexture(blank);
          if (program) { gl.useProgram(null); gl.deleteProgram(program); }
          blank = uniforms = program = null;
        }
      }
    };
  }

  window.TessRecord3D = { supported, create, palette };
})();
