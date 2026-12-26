// CHROME=/usr/bin/google-chrome flock -s /tmp/tess-chrome.lock node tools/test-record3d.mjs
// Set SWIFTSHADER=1 on a headless Linux machine with no GPU. For timings use an
// exclusive lock and BENCH=1. SHOTS=/path saves the actual Retina canvas pixels.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openBrowser, findChrome } from './page/browser.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const source = read('../theme/Tess/src/record3d.js');
const demo = read('./record3d-demo.html').split('<script>')[1].split('  demo();')[0];
let chrome = findChrome(), wrapper;
assert(chrome, 'Set CHROME to Chrome or Chromium');
if (process.env.SWIFTSHADER) {
  wrapper = mkdtempSync(join(tmpdir(), 'record3d-'));
  process.env.RECORD_BROWSER = chrome;
  chrome = join(wrapper, 'chrome');
  writeFileSync(chrome, '#!/bin/sh\nexec "$RECORD_BROWSER" --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader "$@"\n', {mode:0o700});
}

const browser = await openBrowser(chrome);
try {
  const page = await browser.open('record3d');
  // Give the renderer an isolated document and clock. The stand-in page also
  // provides a second origin for a real tainted cover without outside requests.
  await page.send('Emulation.setDeviceMetricsOverride', {width:1800, height:1200, deviceScaleFactor:1, mobile:false});
  async function scene(fallback = false, threaded = false) {
    await page.run(`document.body.replaceChildren(); window.sandbox = document.createElement('iframe');
      sandbox.style='position:fixed;inset:0;width:100%;height:100%;border:0';
      document.body.append(sandbox); window.win=sandbox.contentWindow; true`);
    const run = script => page.run('win.eval(' + JSON.stringify(script) + ')');
    await run(`
      document.body.style='margin:0;display:flex;flex-wrap:wrap;align-content:start;background:#121214';
      window.stats = {contexts:0, draws:0, frames:0, uploaded:[], tex:0, programs:0, observed:0, listeners:0, times:[], idle:[], stamps:[], readbacks:[], stages:[], seams:0, mismatches:0};
      window.shiftTime = 0;
      if (!${threaded}) window.Worker = undefined;
      const idle = requestIdleCallback.bind(window);
      let stage, linkedAt, ready, parallel;
      window.requestIdleCallback = (fn,opts) => idle(deadline => {
        stage = 'poll';
        const a = performance.now();
        fn(deadline);
        stats.idle.push(performance.now()-a);
        stats.stages.push(stage);
        stage = null;
      },opts);
      const raf = requestAnimationFrame.bind(window);
      window.requestAnimationFrame = fn => raf(t => {
        const a = performance.now();
        fn(t+shiftTime);
        stats.times.push(performance.now()-a);
        stats.stamps.push(a);
        stats.frames++;
      });
      const observe = IntersectionObserver.prototype.observe, unobserve = IntersectionObserver.prototype.unobserve;
      IntersectionObserver.prototype.observe = function(c) { stats.observed++; observe.call(this,c); };
      IntersectionObserver.prototype.unobserve = function(c) { stats.observed--; unobserve.call(this,c); };
      for (const [action,n] of [['addEventListener',1],['removeEventListener',-1]]) {
        const f = document[action];
        document[action] = function(type,...args) {
          if (type==='visibilitychange') stats.listeners+=n;
          return f.call(this,type,...args);
        };
      }
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(name,options) {
        if (name!=='webgl2') return get.call(this,name,options);
        stats.contexts++;
        if (${fallback}) return null;
        stage = 'context';
        const start = performance.now();
        const g = window.gl = get.call(this,name,options);
        stats.openMs = performance.now()-start;
        if (!g) return null;
        const ext = g.getExtension.bind(g);
        g.getExtension = name => {
          const value = ext(name);
          if (name==='KHR_parallel_shader_compile') {parallel = value;stats.parallel=!!value;}
          return value;
        };
        const link = g.linkProgram.bind(g), query = g.getProgramParameter.bind(g);
        g.linkProgram = program => {
          stage = 'compile';
          linkedAt = stats.idle.length;
          ready = !parallel;
          return link(program);
        };
        g.getProgramParameter = (program,key) => {
          if (stats.idle.length===linkedAt) throw Error('Synchronous shader query');
          if (key===parallel?.COMPLETION_STATUS_KHR) return ready = query(program,key);
          if (!ready) throw Error('Shader status queried before parallel compile completed');
          stage = 'link';
          return query(program,key);
        };
        const locate = g.getUniformLocation.bind(g);
        g.getUniformLocation = (...args) => { stage = 'uniforms'; return locate(...args); };
        // The driver invalidates every GL object on loss, including programs.
        this.addEventListener('webglcontextlost', () => {stats.tex=stats.programs=0});
        for (const [name,key,delta] of [['drawArrays','draws',1],['createTexture','tex',1],['deleteTexture','tex',-1],
                                          ['createProgram','programs',1],['deleteProgram','programs',-1],['texSubImage2D','uploaded',0]]) {
          const method = g[name].bind(g);
          g[name] = (...args) => {
            if (stage && name==='createTexture') stage = 'texture';
            if (delta) stats[key]+=delta;
            else {
              const [, , , y, width, height, , , rgba, offset] = args;
              stats.uploaded.push([y,height]);
              // Each of the four strips must wrap onto the next row with
              // the same samples on both sides of twelve o'clock.
              const stride = width/4;
              for (let row=1; row<height; row++) for (let k=0; k<4; k++) {
                const p = offset+(row*width+k*stride)*4;
                for (let i=0; i<16; i++) {
                  if (rgba[p+i]!==rgba[p+i-4*(width-stride+4)]) stats.mismatches++;
                }
                stats.seams++;
              }
            }
            return method(...args);
          };
        }
        return g;
      };
    `);
    if (threaded) {
      // Instrument the actual worker from the test, leaving the renderer
      // free of counters, clocks and readbacks in the shipped script.
      const probe = `
        let stage, gl, lose, measure = false, first = true;
        const get = OffscreenCanvas.prototype.getContext;
        OffscreenCanvas.prototype.getContext = function(name,options) {
          const g = get.call(this,name,options);
          if (name!=='webgl2' || !g) return g;
          postMessage({probe:'context'});
          gl = g;
          lose = gl.getExtension('WEBGL_lose_context');
          for (const [name,key] of [['linkProgram','compile'],['getProgramParameter','link'],
                                    ['getUniformLocation','uniforms'],['createTexture','texture']]) {
            const fn = gl[name].bind(gl);
            gl[name] = (...args) => { stage=key;return fn(...args); };
          }
          const draw = gl.drawArrays.bind(gl);
          const upload = gl.texImage2D.bind(gl);
          gl.texImage2D = (...args) => {
            const start = performance.now();
            upload(...args);
            if (first && args.at(-1) instanceof ImageBitmap) {
              first = false;
              postMessage({probe:'art',ms:performance.now()-start});
            }
          };
          gl.drawArrays = (...args) => {
            draw(...args);
            if (measure) {
              const pixel = new Uint8Array(4), t = performance.now();
              gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
              postMessage({probe:'sync',ms:performance.now()-t});
            }
          };
          return g;
        };
        const dispatch = self.onmessage;
        self.onmessage = e => {
          const d = e.data;
          if (d.test==='loss') return lose.loseContext();
          if (d.test==='restore') return lose.restoreContext();
          if (d.test==='probe') { measure=d.on; return; }
          stage = 'context';
          const t = performance.now();
          dispatch(e);
          if (d.init || d.prepare) postMessage({probe:'idle',stage,ms:performance.now()-t});
          if (d.shrink || d.token) postMessage({probe:'size',width:gl.canvas.width,height:gl.canvas.height});
        };
      `;
      await run(`
        const url = URL.createObjectURL.bind(URL);
        URL.createObjectURL = blob => url(new Blob([blob,${JSON.stringify(probe)}],{type:blob.type}));
        stats.worker = [];
        stats.terminated = 0;
        const sent = new Map();
        window.Worker = class extends Worker {
          constructor(...args) {
            super(...args);
            window.gpu = this;
            this.addEventListener('message',e => {
              const d = e.data;
              if (!d.probe) return;
              e.stopImmediatePropagation();
              if (d.probe==='context') stats.contexts++;
              if (d.probe==='art') stats.art = d.ms;
              if (d.probe==='idle') stats.worker.push([d.stage,d.ms]);
              if (d.probe==='sync') stats.readbacks.push(d.ms);
              if (d.probe==='size') stats.surface=[d.width,d.height];
            });
          }
          set onmessage(consume) {
            super.onmessage = e => {
              const start = performance.now();
              consume(e);
              if (!e.data.bitmap) return;
              const cost = performance.now()-start;
              stats.draws++;
              const n = sent.get(e.data.token);
              if (n !== undefined) {
                stats.bench.push([stats.times[n],cost]);
                sent.delete(e.data.token);
              }
            };
          }
          terminate() {stats.terminated++;super.terminate()}
          postMessage(d,transfers) {
            if (d.token && stats.bench) sent.set(d.token,stats.times.length);
            if (d.ink) stats.uploaded.push([d.dirty,d.ink.byteLength]);
            return super.postMessage(d,transfers);
          }
        };
      `);
    }
    await run(source);
    await run(demo + `
      window.mountRecord = (kind,size,data) => mount(document.body,kind,size,data,2);
      window.makeWeek = week;
      window.collection = collection;
      window.art = cover();
      window.pixel = (canvas,x,y) => Array.from(canvas.getContext('2d').getImageData(x,y,1,1).data);
      window.release = item => {item.record.dispose();item.canvas.remove()};
    `);
    return run;
  }

  const wait = async (condition, ms = 10000) => {
    const ok = await page.until('win.eval('+JSON.stringify(condition)+')',ms);
    assert(ok, condition + ' timed out ' + page.errors.join('\n'));
  };
  const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
  // Measure cold startup before any other scene initializes a WebGL context.
  let run = await scene(false,true);
  await run("window.cold = mountRecord('week',220,{...makeWeek(),label:art})");
  await wait('stats.draws===1');
  console.log('Cold worker stages, first art upload and UI idle callbacks (ms)',await run('[stats.worker,stats.art,stats.idle]'));
  await run('release(cold)');
  run = await scene();
  assert.equal(await run('stats.contexts'), 0);
  assert.deepEqual(await run(`
    window.many = Array.from({length:30},(_,i) => mountRecord('vinyl',40,{label:art}));
    [stats.contexts,stats.draws]`), [0,0]);
  await wait('stats.frames > 0');
  assert(await run('!!window.gl'), 'No WebGL2. Use SWIFTSHADER=1 if this machine has no GPU.');
  await wait('stats.draws >= 30');
  assert.equal(await run('stats.contexts'),1);
  const startup = await run('stats.stages.map((name,i)=>[name,stats.idle[i]])');
  assert.deepEqual(startup.map(([name])=>name).filter(name=>name!=='poll'),['context','compile','link','uniforms','texture']);
  console.log('Parallel compilation',await run('stats.parallel'),'Initial idle tasks (ms)',startup.filter(([name])=>name!=='poll'),
    'polls',startup.filter(([name])=>name==='poll').length, 'max poll',Math.max(0,...startup.filter(([name])=>name==='poll').map(([,t])=>t)));
  assert.equal(await run('many.every(item => pixel(item.canvas,35,20)[3] === 255)'),true);
  const frames = await run('stats.frames');
  await run('many[0].record.set({label:art});many[0].record.highlight(null)');
  await delay(350);
  assert.equal(await run('stats.frames'),frames);
  console.log('30 records share one context. No frames at rest.');
  await run('many.slice(1).forEach(release); window.anchor=many[0]');
  await run(`
    window.swatch=document.createElement('canvas');
    swatch.width=swatch.height=20;
    const c=swatch.getContext('2d');
    c.fillStyle='rgb(200,40,103)';
    c.fillRect(0,0,20,20);
    window.testLabel=mountRecord('vinyl',64,{label:swatch});
    window.testCover=mountRecord('sleeve',64,{label:swatch});
  `);
  await wait('pixel(testCover.canvas,50,48)[3]===255');
  for (const point of ['testLabel.canvas,57,55','testCover.canvas,50,48']) {
    assert.deepEqual(await run('pixel('+point+')'),[200,40,103,255]);
  }
  await run('release(testCover);release(testLabel)');
  await run(`
    window.emptyCanvas=document.body.appendChild(document.createElement('canvas'));
    window.emptyRecord=TessRecord3D.create(emptyCanvas,{size:64,dpr:2,reducedMotion:true});
    emptyRecord.set({segments:[],totalMs:0,now:0});
  `);
  await wait('pixel(emptyCanvas,46,87)[3]===255');
  const settled = await run('emptyRecord.spin(true);emptyRecord.tilt(1,1);stats.frames');
  await delay(150);
  assert.deepEqual(await run('[stats.frames,emptyRecord.hit(30,8)]'),[settled,null]);
  await run('emptyRecord.dispose();emptyRecord.dispose();emptyCanvas.remove()');
  console.log('The label and sleeve reproduced all three RGB channels exactly.');
  assert.deepEqual(await run(`
    (async () => {
      const img = new Image();
      img.src = 'http://127.0.0.1:'+parent.location.port+'/art/tainted.svg';
      await img.decode();
      const c = document.createElement('canvas');
      c.getContext('2d').drawImage(img,0,0);
      let tainted = false;
      try { c.toDataURL(); } catch (e) { tainted = e.name === 'SecurityError'; }
      return [tainted,TessRecord3D.palette(img),TessRecord3D.palette(art).length];
    })()`), [true,[[99,99,99],[172,172,172],[65,65,65]],3]);
  await run(`window.data = makeWeek(11.36); window.item=mountRecord('week',220,{...data,label:art});
    window.lp=item.record; lp.tilt(.86,-.71);`);
  await wait('stats.uploaded.length && lp.hit(110,110)===null');
  await delay(1000);
  // Project independent, known points forwards through the tilt. Use
  // subpixel coordinates so a half-pixel rounding error can't mask a bad hit.
  const checkHits = `(() => {
    let max = 0;
    const a=-.27*.86,b=-.27*.71,H=3600000;
    for (let i=0;i<100;i++) {
      const t=(i+.123)*11.36/100, r=.956-(t+.5)*.557/13;
      const x=Math.sin(t*2*Math.PI)*r,y=-Math.cos(t*2*Math.PI)*r;
      const scale=220*.455*6/(6+x*Math.sin(a)-y*Math.sin(b)*Math.cos(a));
      const hit=lp.hit(110+scale*(x*Math.cos(a)+y*Math.sin(a)*Math.sin(b)),110+scale*y*Math.cos(b));
      if (!hit || data.segments[hit.index].start > hit.ms || data.segments[hit.index+1]?.start <= hit.ms) throw Error('hit '+i);
      max=Math.max(max,Math.abs(hit.ms-t*H));
    }
    return max;
  })()`;
  const error = await run(checkHits);
  assert(error <= .501, String(error));
  console.log('Tilted hit test, 100 points, worst error',error.toFixed(3),'ms. Tainted image returned greys.');
  await run(`window.song = {start:data.totalMs,ms:190000,colors:[[45,123,167]],id:'more'};
    lp.set({segments:[...data.segments,song],totalMs:data.totalMs+song.ms});`);
  await wait('stats.uploaded.length===2');
  const uploads = await run('stats.uploaded');
  assert(uploads[1][0]>0 && uploads[1][1]<uploads[0][1]);
  console.log('Initial and appended texture rows [offset, count]',uploads);
  await run(`item.canvas.style.display='none';`);
  await delay(180);
  const hidden = await run('lp.spin(true);lp.tilt(0,0);stats.frames');
  await delay(250);
  assert.equal(await run('stats.frames'),hidden);
  await run("item.canvas.style.display='block'");
  await wait('stats.frames>'+hidden);
  await run('shiftTime+=12100');
  await delay(250);
  const stopped = await run('stats.frames');
  await delay(300);
  assert.equal(await run('stats.frames'),stopped);
  await run(`Object.defineProperty(document,'hidden',{value:true,configurable:true});
    document.dispatchEvent(new Event('visibilitychange')); lp.set({now:1234})`);
  await delay(200);
  assert.equal(await run('stats.frames'),stopped);
  await run(`delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))`);
  await wait('stats.frames>'+stopped);
  console.log('Offscreen, hidden and after 12 s, no animation frames.');
  await run('window.loss=gl.getExtension("WEBGL_lose_context");loss.loseContext()');
  await wait('!TessRecord3D.supported() && pixel(item.canvas,120,190)[3]>0');
  const before = await run('stats.draws');
  await run('loss.restoreContext()');
  await wait('TessRecord3D.supported() && stats.draws > '+before);
  assert.equal(await run('stats.contexts'),1);
  console.log('Recovered the same WebGL surface after context loss.');
  await run(`window.stress=makeWeek(120);
    stress.segments=Array.from({length:7200},(_,i)=>({start:i*60000,ms:60000,id:i,colors:stress.segments[i%stress.segments.length].colors}));
    lp.set(stress);`);
  await wait('stats.uploaded.at(-1)[1]===122');
  assert.equal(await run('gl.getError()'),0);
  assert.equal(await run('stats.mismatches'),0);
  console.log('Matched all',await run('stats.seams'),'colour strip seams.');
  await run('release(item)');
  await run(`anchor.record.spin(true);window.large=mountRecord('vinyl',900,{label:art})`);
  await wait('gl.canvas.width===1800 && pixel(large.canvas,500,700)[3]===255');
  await run("large.canvas.style.display='none'");
  await wait('gl.canvas.width===80 && gl.canvas.height===80');
  await run('release(large);anchor.record.spin(false)');
  console.log('Hiding 900 px record shrinks surface to 80×80 while 40 px record keeps turning.');
  await wait('stats.tex===1 && gl.canvas.width===1',12000);
  console.log('Idle textures freed. Setup and stress test maxima (ms)',await run('({context:stats.openMs,idle:Math.max(...stats.idle),frame:Math.max(...stats.times)})'));
  await run('release(anchor)');
  assert.deepEqual(await run('[stats.tex,stats.programs,stats.observed,stats.listeners,gl.canvas.width,gl.canvas.height]'),[0,0,0,0,1,1]);

  run = await scene(false,true);
  await run(`window.data=makeWeek(11.36);
    window.many=Array.from({length:30},()=>mountRecord('vinyl',40,{label:art}));
    window.anchor=many[0]`);
  await wait('stats.draws>=30');
  assert.equal(await run('stats.contexts'),1);
  assert.equal(await run('stats.terminated'),0);
  assert.equal(await run('many.every(item=>pixel(item.canvas,35,20)[3]===255)'),true);
  console.log('Worker stages and UI idle callbacks (ms)',await run('[stats.worker,stats.idle]'));
  const settledWorker=await run('stats.frames');
  await delay(250);
  assert.equal(await run('stats.frames'),settledWorker);
  await run(`many.slice(1).forEach(release);
    window.item=mountRecord('week',220,{...data,label:art});window.lp=item.record;lp.tilt(.86,-.71)`);
  await wait('stats.uploaded.length===1 && pixel(item.canvas,110,220)[3]===255');
  await delay(1200);
  assert(await run(checkHits)<=.501);
  await run(`lp.set({segments:[...data.segments,{start:data.totalMs,ms:190000,colors:[[45,123,167]],id:'more'}],
    totalMs:data.totalMs+190000})`);
  await wait('stats.uploaded.length===2');
  assert(await run('stats.uploaded[1][1]<stats.uploaded[0][1]'));
  await run("gpu.postMessage({test:'loss'})");
  await wait('!TessRecord3D.supported()');
  const previous = await run('stats.draws');
  await run("gpu.postMessage({test:'restore'})");
  await wait('stats.draws>'+previous+' && TessRecord3D.supported()');
  await run(`release(item);anchor.record.spin(true);window.large=mountRecord('vinyl',900,{label:art})`);
  await wait('stats.surface[0]===1800 && pixel(large.canvas,500,700)[3]===255');
  await run("large.canvas.style.display='none'");
  await wait('stats.surface[0]===80 && stats.surface[1]===80');
  await run('release(large);anchor.record.spin(false)');
  await wait('stats.surface[0]===1',12000);
  console.log('Worker passed sharing, rest, tilt, append, loss, restore and downsizing.');
  if (process.env.SHOTS) {
    mkdirSync(process.env.SHOTS,{recursive:true});
    for (const [kind,size,hours,focus,taste] of [
      ...[220,64,40,480,900].map(n=>['week',n,11.36]),
      ...[0,1,8,25,60].map(h=>['week',220,h]),
      ...['one','eight','many'].map(t=>['week',220,15,false,t]),
      ['week',480,11.36,true],['week',480,120],['vinyl',480,0],['sleeve',360,0]
    ]) {
      const input = taste ? `collection(${hours},'${taste}')` : `{...makeWeek(${hours}),label:art}`;
      await run(`window.shot=mountRecord('${kind}',${size},${input});
        if (${!!focus}) shot.record.highlight([10800000,18900000]);
        if ('${kind}'==='sleeve') {shot.record.out(.94);shot.record.tilt(.85,.65)}`);
      await wait('pixel(shot.canvas,shot.canvas.width*.25,shot.canvas.height*.5)[3]===255');
      if (kind==='sleeve') await delay(1200);
      const png = await run(`(() => {
        const c = shot.record.snapshot(), g = c.getContext('2d');
        g.globalCompositeOperation = 'destination-over'; g.fillStyle='#121214';g.fillRect(0,0,c.width,c.height);
        return c.toDataURL().split(',')[1];
      })()`);
      writeFileSync(join(process.env.SHOTS,kind+'-'+size+'-'+(focus?'day':taste||hours)+'.png'),Buffer.from(png,'base64'));
      await run('release(shot)');
    }
  }
  if (process.env.BENCH) {
    await wait('stats.surface[0]===1',12000);
    for (const size of [40,64,220,480,900]) {
      await run(`window.bench = mountRecord('week',${size},{...data,label:art}); bench.record.spin(true);`);
      await wait('pixel(bench.canvas,bench.canvas.width*.25,bench.canvas.height*.5)[3]===255');
      await run('stats.bench=[];stats.stamps=[];bench.record.spin(true)');
      await wait('stats.bench.length>='+(size===900?18:36),25000);
      const timings = await run(`(() => {
        const wall=(stats.stamps.at(-1)-stats.stamps[0])/(stats.stamps.length-1);
        const submit=stats.bench.map(([a])=>a).sort((a,b)=>a-b);
        const t=stats.bench.map(([a,b])=>a+b).sort((a,b)=>a-b);
        return {samples:t.length,submit95:submit[Math.floor(.95*t.length)],p50:t[Math.floor(.5*t.length)],p95:t[Math.floor(.95*t.length)],max:t.at(-1),wall};
      })()`);
      await run("stats.readbacks=[];gpu.postMessage({test:'probe',on:true});bench.record.spin(true)");
      await wait('stats.readbacks.length>=5');
      timings.syncReadback = await run('stats.readbacks.slice(0,5).sort((a,b)=>a-b)[2]');
      console.log(size+' @2x (ms)',timings);
      await run("gpu.postMessage({test:'probe',on:false});release(bench)");
    }
  }
  await run('release(anchor)');
  assert.deepEqual(await run('[stats.terminated,stats.contexts,stats.observed,stats.listeners]'),[1,1,0,0]);
  const flat = await scene(true);
  await flat("window.a=mountRecord('week',220,{...makeWeek(),label:art});window.b=mountRecord('sleeve',64,{label:art});b.record.out(1)");
  await wait('pixel(a.canvas,110,220)[3]===255 && pixel(b.canvas,150,64)[3]===255');
  assert.equal(await flat('TessRecord3D.supported()'),false);
  assert.equal(await flat('pixel(a.record.snapshot(),220,220)[3]'),0);
  if (process.env.SHOTS) {
    const png=await flat(`a.record.snapshot().toDataURL().split(',')[1]`);
    writeFileSync(join(process.env.SHOTS,'fallback.png'),Buffer.from(png,'base64'));
  }
  await flat('release(a);release(b)');
  assert.deepEqual(page.errors,[]);
  console.log('120 hours and 7,200 songs, cleanup and Canvas 2D fallback passed.');
  page.close();
} finally {
  await browser.close();
  if (wrapper) rmSync(wrapper,{recursive:true,force:true});
}
