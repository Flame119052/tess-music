// Find out what makes Spotify slow on this Mac: the same idle, scroll and page-change scenario, with one part of
// Tess switched off at a time. Needs :9222 open and nothing playing. It never brings Spotify forward: open it with
// --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling to measure under other windows.
// Usage: node tools/why-slow.mjs [out.json] [--parts] [--reload]   (under a minute each; --parts switches parts of Tess off one at a time; --reload adds two runs that reload the page:
//        the installed Tess, and Spotify without Tess. It ends on a normal reload, so hot-load again afterwards.)
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';

const out = process.argv.slice(2).find((a) => !a.startsWith('--')) || '/tmp/why-slow.json';
const reload = process.argv.includes('--reload'), parts = process.argv.includes('--parts');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
const targets = await (await fetch('http://localhost:9222/json')).json();
const page = targets.find((t) => t.type === 'page' && t.url.includes('xpui'));
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id); };
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
// A covered or sleeping window draws no frames, so anything that waits for one is given up on instead of hanging.
const ev = async (x, ms = 12000) => Promise.race([
  send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }).then((r) => r.result?.result?.value),
  sleep(ms).then(() => ({ note: 'no answer: is the window covered?' })),
]);

// Real CPU time per process, from the kernel's own counters (ps %cpu is a minute-long average).
const clock = (x) => x.split(':').reduce((a, b) => a * 60 + Number(b), 0);
const KINDS = [[/Spotify Helper.*gpu-process|Spotify.*--type=gpu/, 'spotify-gpu'], [/Spotify.*--type=renderer/, 'spotify-page'], [/Spotify.*--type=/, 'spotify-other'],
  [/Spotify\.app\/Contents\/MacOS\/Spotify/, 'spotify-main'], [/Tess Mini/i, 'tess-mini'], [/WindowServer/, 'window-server'], [/T3|t3code/i, 't3'],
  [/claude/i, 'claude'], [/codex|opencode/i, 'other-agents'], [/Google Chrome|Safari|WebKit|Arc|Dia/, 'browser']];
const cpuSnap = () => {
  const o = {};
  for (const l of sh('ps', ['-axo', 'time=,command=']).split('\n')) {
    const m = l.trim().match(/^(\S+)\s+(.*)$/); if (!m) continue;
    const k = KINDS.find(([r]) => r.test(m[2]))?.[1] || 'everything-else';
    o[k] = (o[k] || 0) + clock(m[1]);
  }
  return o;
};
const cpuOver = (a, b, s) => Object.fromEntries(Object.keys(b).map((k) => [k, +(((b[k] - (a[k] || 0)) / s) * 100).toFixed(1)]).filter(([, v]) => v > 0.5).sort((x, y) => y[1] - x[1]));
const spotifyMemory = () => {
  const o = {};
  for (const l of sh('ps', ['-axo', 'pid=,command=']).split('\n')) {
    if (!/Spotify\.app\/Contents|Tess Mini/.test(l)) continue;
    const pid = l.trim().split(/\s+/)[0];
    const m = sh('footprint', ['-p', pid]).match(/Footprint:\s*([\d.]+)\s*(KB|MB|GB)/); if (!m) continue;
    const k = /Tess Mini/.test(l) ? 'mini' : /renderer/.test(l) ? 'page' : /gpu-process/.test(l) ? 'gpu' : /--type=/.test(l) ? 'other' : 'main';
    o[k] = +((o[k] || 0) + m[1] * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2]]).toFixed(0);
  }
  return o;
};

const METRICS = ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'LayoutCount', 'RecalcStyleCount'];
const metrics = async () => Object.fromEntries((await send('Performance.getMetrics')).result.metrics.map((m) => [m.name, m.value]));
async function during(work, seconds) {
  const m0 = await metrics(); const c0 = cpuSnap(); const t0 = Date.now();
  const value = await (work || (() => sleep(seconds * 1000)))();
  const s = (Date.now() - t0) / 1000; const c1 = cpuSnap(); const m1 = await metrics();
  const per = Object.fromEntries(METRICS.map((k) => [k, +(((m1[k] - m0[k]) / s) * (/Count/.test(k) ? 1 : 1000)).toFixed(1)]));
  return { seconds: +s.toFixed(1), cpu: cpuOver(c0, c1, s), page: per, heapMB: Math.round(m1.JSHeapUsedSize / 1e6), nodes: m1.Nodes, listeners: m1.JSEventListeners, ...(value ? { frames: value } : {}) };
}

const HELP = `(() => {
  window.__ws = {
    box: () => [...document.querySelectorAll('.Root__main-view *')].filter((e) => e.clientHeight > 300 && e.scrollHeight > e.clientHeight + 50 && /(auto|scroll)/.test(getComputedStyle(e).overflowY)).sort((a, b) => b.clientHeight - a.clientHeight)[0],
    scroll: (ms) => new Promise((done) => {
      const e = __ws.box(); if (!e) return done({ note: 'nothing to scroll' });
      const gaps = []; let last = 0; let dir = 1; const t0 = performance.now();
      const step = (t) => {
        if (last) gaps.push(t - last); last = t;
        const y = e.scrollTop; e.scrollTop = y + dir * 24; if (e.scrollTop === y) dir = -dir;
        if (t - t0 < ms) requestAnimationFrame(step); else {
          gaps.sort((a, b) => a - b); const at = (q) => +gaps[Math.floor((gaps.length - 1) * q)].toFixed(1);
          e.scrollTop = 0;
          done({ fps: +(1000 * gaps.length / gaps.reduce((a, b) => a + b, 0)).toFixed(1), median: at(.5), p95: at(.95), worst: at(1), over33ms: gaps.filter((g) => g > 33).length, of: gaps.length });
        }
      };
      requestAnimationFrame(step);
    }),
    // From asking for a page to the first moment 250 ms pass with no long gap between frames: what waiting feels like.
    go: (path) => new Promise((done) => {
      const t0 = performance.now(); let last = t0; let busy = t0; let worst = 0;
      Spicetify.Platform.History.push(path);
      const step = (t) => { const gap = t - last; last = t; worst = Math.max(worst, gap); if (gap > 34) busy = t; if (t - busy > 250 || t - t0 > 8000) done({ settled: Math.round(busy - t0), worstFrame: Math.round(worst) }); else requestAnimationFrame(step); };
      requestAnimationFrame(step);
    }),
  }; return document.visibilityState; })()`;

async function scenario(label, { nav = true } = {}) {
  await ev(HELP);
  await ev(`__ws.go('/')`); await sleep(1500);
  const r = { label, visible: await ev('document.visibilityState'), tess: await ev(`!!window.__tess`) };
  r.idle = await during(null, 3);
  r.scroll = await during(() => ev('__ws.scroll(3000)'));
  if (nav) {
    r.pages = {};
    const uri = await ev(`document.querySelector('.Root__main-view a[href^="/playlist/"]')?.getAttribute('href') || ''`);
    // three rounds and the middle one: a single reading on a busy Mac says little
    const all = {};
    for (let i = 0; i < 3; i++) for (const p of ['/collection/tracks', uri, '/search', '/'].filter(Boolean)) { (all[p.split('/').slice(0, 2).join('/') || '/'] ??= []).push(await ev(`__ws.go(${JSON.stringify(p)})`)); await sleep(600); }
    const mid = (xs) => xs.sort((x, y) => x - y)[Math.floor(xs.length / 2)];
    for (const [k, xs] of Object.entries(all)) r.pages[k] = { settled: mid(xs.map((x) => x.settled)), worstFrame: mid(xs.map((x) => x.worstFrame)), all: xs.map((x) => x.settled) };
  }
  save();
  console.log(label, JSON.stringify({ idleCpu: r.idle.cpu['spotify-page'], idleGpu: r.idle.cpu['spotify-gpu'], task: r.idle.page.TaskDuration, scroll: r.scroll.frames }));
  return r;
}

async function profile(work) {
  await send('Profiler.enable'); await send('Profiler.setSamplingInterval', { interval: 300 }); await send('Profiler.start');
  await work();
  const { result } = await send('Profiler.stop'); const p = result.profile;
  const node = new Map(p.nodes.map((n) => [n.id, n])); const self = new Map();
  const up = new Map(); for (const n of p.nodes) for (const c of n.children || []) up.set(c, n);
  // a browser call like getBoundingClientRect has no place of its own: say who asked for it
  const name = (n) => { const f = n.callFrame; const own = `${f.functionName || '(anon)'} ${f.url.split('/').pop().slice(0, 40)}:${f.lineNumber}`; return f.url || !up.get(n.id) || /^\(/.test(f.functionName) ? own : `${f.functionName} < ${name(up.get(n.id))}`; };
  p.samples.forEach((s, i) => { const k = name(node.get(s)); self.set(k, (self.get(k) || 0) + p.timeDeltas[i] / 1000); });
  return [...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${Math.round(v)} ms ${k}`);
}

const save = () => writeFileSync(out, JSON.stringify(report, null, 1));
const VARIANTS = {
  'no blur': '*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}',
  'no filters': '*,*::before,*::after{filter:none!important}',
  'no ambient': '#tess-ambient{display:none!important}',
  'no shadows': '*,*::before,*::after{box-shadow:none!important;text-shadow:none!important}',
  'no motion': '*,*::before,*::after{animation:none!important;transition:none!important}',
  'no masks or blends': '*,*::before,*::after{mask:none!important;-webkit-mask:none!important;mix-blend-mode:normal!important}',
};

await send('Performance.enable');
const drawn = await ev('new Promise((r) => { let n = 0; const t = performance.now(); const f = () => { n++; performance.now() - t < 1000 ? requestAnimationFrame(f) : r(n); }; requestAnimationFrame(f); })', 4000);
console.log('frames drawn in a second:', JSON.stringify(drawn));
if (typeof drawn !== 'number' || drawn < 20) { console.log('The Spotify window is covered, or the screen is off. Uncover it and run this again.'); process.exit(2); }
const report = {
  mac: { cores: cpus().length, model: cpus()[0].model, memoryGB: Math.round(totalmem() / 2 ** 30), swap: sh('sysctl', ['-n', 'vm.swapusage']).trim(), load: sh('sysctl', ['-n', 'vm.loadavg']).trim(),
    pressure: sh('memory_pressure', ['-Q']).trim().split('\n').pop(), biggest: sh('ps', ['-axmo', 'rss=,comm=']).split('\n').slice(0, 12).map((l) => l.trim().replace(/^(\d+)/, (n) => Math.round(n / 1024) + ' MB').replace(/\/Users\/[^/]+/, '~')) },
  memory: spotifyMemory(),
  layers: await ev(`(() => { const all = [...document.querySelectorAll('*')]; let blur = 0, filt = 0, will = 0, anim = document.getAnimations().filter((a) => a.playState === 'running').length; for (const e of all) { const s = getComputedStyle(e); if (s.backdropFilter !== 'none') blur++; if (s.filter !== 'none') filt++; if (s.willChange !== 'auto') will++; } return { nodes: all.length, blur, filter: filt, willChange: will, running: anim, canvases: [...document.querySelectorAll('canvas')].map((c) => (c.id || c.className) + ' ' + c.width + 'x' + c.height), dpr: devicePixelRatio, css: [...document.styleSheets].map((s) => { try { return [(s.href || s.ownerNode.id || 'inline').split('/').pop(), s.cssRules.length, s.disabled]; } catch { return null; } }).filter((x) => x && x[1] > 300) }; })()`),
  runs: [],
};
report.runs.push(await scenario('as it is'));
await ev(HELP);
report.profileIdle = await profile(() => sleep(3000));
report.profileScroll = await profile(() => ev('__ws.scroll(3000)'));
for (const [k, p] of Object.entries({ liked: '/collection/tracks', search: '/search', home: '/' })) report['profile-' + k] = await profile(async () => { await ev(`__ws.go(${JSON.stringify(p)})`); await sleep(400); });
if (parts) {
for (const [name, css] of Object.entries(VARIANTS)) {
  await ev(`(() => { const s = document.createElement('style'); s.id = 'tess-why'; s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); })()`);
  report.runs.push(await scenario(name, { nav: false }));
  await ev(`document.getElementById('tess-why')?.remove()`);
}
await ev(`(() => { window.__off = [...document.styleSheets].filter((s) => /user\\.css|tess/i.test(s.href || s.ownerNode.id || '')); __off.forEach((s) => { s.disabled = true; }); })()`);
report.runs.push(await scenario('Tess styles off, scripts on', { nav: false }));
await ev(`__off.forEach((s) => { s.disabled = false; })`);
}
if (reload) {
  const again = async (label) => { await send('Page.reload'); await sleep(12000); report.runs.push(await scenario(label)); };
  await again('installed Tess');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['*theme.js*', '*user.css*', '*loader.js*'] });
  await again('Spotify without Tess');
  await send('Network.setBlockedURLs', { urls: [] }); await send('Network.disable');
  await send('Page.reload'); await sleep(8000);
}
report.memoryAfter = spotifyMemory();
save();
console.log('wrote', out);
ws.close(); process.exit(0);
