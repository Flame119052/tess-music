// Renders Spotify's sign-in app from a folder you unpacked yourself, in headless Chrome with a stand-in for the native
// bridge, with theme/Tess/login.css linked the way the patcher links it. It signs in nowhere and reaches no network.
// Never commit the folder or the pictures: they hold Spotify's files (#293).
// Usage: node tools/build.mjs && node tools/shoot-login.mjs <unpacked login.spa folder> <out folder> <shot,shot,...>
// A shot is state@WIDTHxHEIGHT[:language]. States: home waiting settings settingshttp offline qrwait qrexpired takeover
// Each shot also prints what it measured: the lowest text contrast, covered or clipped controls, sideways scrolling,
// animations still running and, with FOCUS=1, the ring on every Tab stop.
// STOCK=1 leaves Tess out. REDUCE=1 asks for less motion. PREVIEW_FONT=<woff2> stands in for SF Pro off a Mac.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome } from './page/browser.mjs';

const [from, to, list] = process.argv.slice(2);
if (!list) { console.error('usage: node tools/shoot-login.mjs <unpacked login.spa folder> <out folder> <shot,...>'); process.exit(2); }
const dir = resolve(from), out = resolve(to);
const css = fileURLToPath(new URL('../theme/Tess/login.css', import.meta.url));
const font = process.env.PREVIEW_FONT;
mkdirSync(out, { recursive: true });

// The bridge the sign-in app talks to: it says which computer this is, hands out a code to scan and proxy settings, and
// ignores the rest, so "Log in" waits for a browser that never answers.
const BRIDGE = `(() => {
  const query = new URLSearchParams(location.search), state = query.get('state'), lang = query.get('lang');
  const enc = new TextEncoder(), dec = new TextDecoder();
  const field = (n, bytes) => [n << 3 | 2, bytes.length, ...bytes];
  const str = (n, s) => field(n, [...enc.encode(s)]);
  const answer = (done, bytes, after = 20) => setTimeout(() => done(new Uint8Array(bytes).buffer), after);
  window.executeEsperantoCall = ({ request, onSuccess }) => {
    const view = new DataView(request); let at = 0;
    const next = () => { const n = view.getUint32(at); at += 4; const s = dec.decode(new Uint8Array(request, at, n)); at += n; return s; };
    next(); const method = next();
    const link = str(1, 'https://example.invalid/preview-only');
    if (method === 'GetPlatformInfo') answer(onSuccess, [...str(1, lang), ...(['ar', 'he', 'fa', 'ur'].includes(lang) ? [16, 1] : []),
      ...(state === 'takeover' ? [24, 1] : []), ...str(4, 'OSX'), ...field(6, str(9, '0'.repeat(32))), 66, 0, ...str(9, '1.3.14.0')]);
    if (method === 'GetProxySettings') answer(onSuccess, state === 'settingshttp'
      ? [8, 2, ...str(2, 'proxy.example.invalid:8080'), ...str(3, 'name'), ...str(4, 'password')] : []);
    if (method === 'LoginWithQRCode' && state !== 'qrwait') {
      answer(onSuccess, field(1, link));
      if (state === 'qrexpired') answer(onSuccess, [24, 1], 300);
    }
    if (method === 'LoginWithConnect' && state === 'takeover') answer(onSuccess, field(2, link));
    return 1;
  };
  window.cancelEsperantoCall = () => {};
  window.sendCosmosRequest = ({ onSuccess }) => { setTimeout(() => onSuccess(JSON.stringify({ status: 200, headers: {}, body: '{}' })), 5); return 1; };
  window.cancelCosmosRequest = () => {};
})();`;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.avif': 'image/avif', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  let body, type = TYPES[extname(path)] || 'application/octet-stream';
  try {
    if (path === '/index.html') {
      const extra = (process.env.STOCK ? '' : '<link rel="stylesheet" href="/tess-login.css">')
        + (font ? '<style>@font-face{font-family:"SF Pro Text";src:url(/preview-font.woff2);font-weight:100 900}</style>' : '');
      body = readFileSync(join(dir, 'index.html'), 'utf8').replace('</head>', extra + '</head>');
    } else body = readFileSync(path === '/tess-login.css' ? css : path === '/preview-font.woff2' && font ? font : join(dir, normalize(path)));
  } catch { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': type });
  res.end(body);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));

const profile = mkdtempSync(join(tmpdir(), 'tess-login-'));
const chrome = spawn(findChrome(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--use-mock-keychain',
  '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions', '--hide-scrollbars',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const address = await new Promise((found, failed) => {
  let said = '';
  const late = setTimeout(() => failed(new Error('Chrome did not start: ' + said.slice(-500))), 30000);
  chrome.stderr.on('data', (d) => { said += d; const m = said.match(/ws:\/\/([\d.:]+)\//); if (m) { clearTimeout(late); found(m[1]); } });
});
const target = await (await fetch(`http://${address}/json/new?about:blank`, { method: 'PUT' })).json();
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((open, failed) => { socket.onopen = open; socket.onerror = failed; });
let last = 0; const waiting = new Map(); const errors = [];
socket.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w.failed(new Error(m.error.message)); else w.done(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
};
const send = (method, params = {}) => new Promise((done, failed) => { waiting.set(++last, { done, failed }); socket.send(JSON.stringify({ id: last, method, params })); });
const run = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (expression, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await run(expression).catch(() => false)) return true; await wait(60); } return false; };
// Only a page that scrolls is captured beyond the window: that call shifts a right-to-left page sideways.
const picture = async (height, width, scrolls) => (await send('Page.captureScreenshot', { format: 'png',
  ...(scrolls ? { captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } } : {}) })).data;
await send('Page.enable'); await send('Runtime.enable'); await send('Emulation.setFocusEmulationEnabled', { enabled: true });
await send('Page.addScriptToEvaluateOnNewDocument', { source: BRIDGE });

// Every run of text on screen that nothing is in front of, with its colour.
const TEXTS = `(() => {
  const found = [];
  const push = (el, rects, label) => {
    const style = getComputedStyle(el);
    let alpha = 1; for (let n = el; n; n = n.parentElement) alpha *= Number(getComputedStyle(n).opacity);
    if (style.visibility === 'hidden' || !alpha) return;
    for (const r of rects) {
      if (r.width < 2 || r.height < 2) continue;
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (!top || !(top === el || el.contains(top) || top.contains(el))) continue;
      found.push({ x: r.x, y: r.y + scrollY, w: r.width, h: r.height, color: style.color, alpha, label });
    }
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    const el = n.parentElement;
    if (!n.data.trim() || el.closest('option, script, style, .hidden-visually')) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    push(el, range.getClientRects(), n.data.trim().slice(0, 40));
  }
  for (const el of document.querySelectorAll('input, select')) {
    const r = el.getBoundingClientRect();
    if (el.value) push(el, [{ x: r.x + 12, y: r.y + 6, width: Math.min(r.width - 24, 120), height: r.height - 12 }], el.tagName.toLowerCase());
  }
  return found;
})()`;
// The lowest contrast between each run of text and what is really behind it, read off a picture with the text hidden.
const contrast = (texts, png) => `(async () => {
  const image = new Image(); image.src = 'data:image/png;base64,${png}'; await image.decode();
  const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.drawImage(image, 0, 0);
  const light = (rgb) => rgb.map((v) => v / 255).map((v) => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
  let low = { ratio: 99 };
  for (const t of ${JSON.stringify(texts)}) {
    const [r, g, b, a = 1] = t.color.match(/[\\d.]+/g).map(Number);
    const x = Math.max(0, Math.round(t.x)), y = Math.max(0, Math.round(t.y));
    const w = Math.min(image.width - x, Math.round(t.w)), h = Math.min(image.height - y, Math.round(t.h));
    if (w < 1 || h < 1) continue;
    const data = ctx.getImageData(x, y, w, h).data;
    for (let i = 0; i < data.length; i += 4 * 3) {
      const behind = [data[i], data[i + 1], data[i + 2]];
      const mixed = [r, g, b].map((v, k) => v * a * t.alpha + behind[k] * (1 - a * t.alpha));
      const [hi, lo] = [light(mixed), light(behind)].sort((p, q) => q - p);
      const ratio = (hi + .05) / (lo + .05);
      if (ratio < low.ratio) low = { ratio, text: t.label };
    }
  }
  return { texts: ${texts.length}, ratio: Math.round(low.ratio * 100) / 100, text: low.text };
})()`;
const HIDE = `(() => { const s = document.createElement('style'); s.id = 'shoot-hide';
  s.textContent = '*,*::before,*::placeholder{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;transition:none!important}';
  document.head.append(s); })()`;
// Anything a person can press or type in that something else is in front of, or that is pushed off the side.
const LAYOUT = `(() => {
  const dialog = document.querySelector('dialog[open]');
  const controls = [...(dialog || document).querySelectorAll('button, a, input, select')].filter((el) => el.getClientRects().length);
  const covered = [], clipped = [];
  for (const el of controls) {
    el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect(), name = (el.textContent.trim() || el.getAttribute('aria-label') || el.tagName).slice(0, 30);
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (!top || !(el === top || el.contains(top))) covered.push(name);
    if (r.left < 0 || r.right > innerWidth + .5) clipped.push(name);
  }
  dialog?.scrollTo(0, 0);
  scrollTo(0, 0);
  const stage = document.querySelector('.fakeWebPlayer')?.getBoundingClientRect(), content = document.querySelector('.App__content')?.getBoundingClientRect();
  return { controls: controls.length, covered, clipped, scrollX: document.documentElement.scrollWidth - innerWidth,
    scrollY: document.documentElement.scrollHeight - innerHeight, recordRoom: stage && Math.round(stage.height),
    overlap: stage && content ? Math.max(0, Math.round(stage.bottom - content.top)) : 0,
    running: document.getAnimations().filter((a) => a.playState === 'running').length };
})()`;

async function tabStops(name) {
  const stops = [];
  for (let i = 0; i < 24; i++) {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await wait(260);
    const stop = await run(`(() => { const el = document.activeElement; if (!el || el === document.body) return null;
      const again = el.hasAttribute('data-shot'); el.setAttribute('data-shot', '');
      const s = getComputedStyle(el);
      return { again, name: (el.textContent.trim() || el.getAttribute('aria-label') || el.type || el.tagName).slice(0, 30),
        ring: s.outlineStyle + ' ' + s.outlineWidth + ' ' + s.outlineColor, seen: el.getClientRects().length > 0 }; })()`);
    if (!stop) continue;
    if (stop.again) break;
    delete stop.again;
    stops.push(stop);
    writeFileSync(join(out, `${name}-tab${stops.length}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  }
  return stops;
}

let failed = false;
try {
  for (const shot of list.split(',')) {
    const [state, spec] = shot.split('@');
    const [size, lang = 'en'] = spec.split(':');
    const [width, height] = size.split('x').map(Number);
    const name = `${state}-${size}${lang === 'en' ? '' : '-' + lang}`;
    errors.length = 0;
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: process.env.REDUCE ? 'reduce' : 'no-preference' }] });
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/index.html?state=${state}&lang=${lang}` });
    const ready = state === 'takeover' ? `!!document.querySelector('.encore-over-media-set')` : `!!document.querySelector('[data-testid="login-button"]')`;
    if (!await until(ready)) throw new Error(`${name}: the sign-in app did not come up: ${errors.join(' | ').slice(0, 600)}`);
    await wait(250);
    if (state === 'waiting') await run(`document.querySelector('[data-testid="login-button"]').click()`);
    if (state.startsWith('settings')) await run(`document.querySelector('[data-ta-id="login-footer-settings"]').click()`);
    if (state === 'offline') await run(`window.dispatchEvent(new Event('offline'))`);
    await wait(process.env.REDUCE ? 500 : 1500);
    const layout = await run(LAYOUT);
    const tall = height + Math.max(0, layout.scrollY);
    writeFileSync(join(out, name + '.png'), Buffer.from(await picture(tall, width, tall > height), 'base64'));
    const texts = await run(TEXTS);
    await run(HIDE);
    const low = await run(contrast(texts, await picture(tall, width, tall > height)));
    await run(`document.getElementById('shoot-hide').remove()`);
    console.log(name, JSON.stringify({ contrast: low, ...layout, errors: errors.length }));
    if (process.env.FOCUS) console.log(name, 'tab stops', JSON.stringify(await tabStops(name)));
    if (errors.length) console.log(errors.join(' | ').slice(0, 600));
  }
} catch (error) {
  console.error(error.message);
  failed = true;
}
chrome.kill();
await new Promise((done) => chrome.once('exit', done));
server.close(); server.closeAllConnections();
try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {}
process.exit(failed ? 1 : 0);
