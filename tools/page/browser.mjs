// Opens the built theme on a stand-in Spotify page in headless Chrome, for tools/test-page.mjs. No dependencies: a
// local file server, Chrome, and its DevTools protocol. Set CHROME to use a particular browser.
import { spawn } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

export function findChrome() {
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  const downloaded = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith('chromium-')).sort().reverse()
    .flatMap((d) => ['arm64', 'x64'].map((cpu) => join(cache, d, `chrome-mac-${cpu}`, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'))) : [];
  return [
    process.env.CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    ...downloaded,
  ].find((p) => p && existsSync(p));
}

const PAGE_HEAD = `<!doctype html><html><head><meta charset="utf-8"><link class="userCSS" rel="stylesheet" href="/user.css"><style>
html,body{margin:0;height:100%;background:#111;color:#fff}
#Desktop_LeftSidebar_Id{position:fixed;left:0;top:0;width:320px;height:100vh;overflow:auto}
.Root__right-sidebar-peek{position:fixed;right:0;top:0;width:280px;height:100vh;overflow:auto;padding:14px 14px 0;box-sizing:border-box}
#main{position:fixed;left:320px;right:280px;top:0;height:100vh}
.npv-col{padding:10px 2px;display:flex;flex-direction:column;gap:2px}
.npv-col .npv-line{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.npv-col .npv-line > div{display:block;min-width:0}
.npv-col .npv-line a{color:inherit;text-decoration:none;display:inline}
.npv-title{font:650 15px/1.3 -apple-system,sans-serif}
.npv-artist{font:400 13px/1.3 -apple-system,sans-serif;color:rgba(255,255,255,.7)}
.npv-col [data-testid="lyrics-npv-section"]{margin-top:12px;padding:10px;border-radius:10px;background:rgba(255,255,255,.05)}
/* the artist page as Spotify lays it out, for the tests that read what is behind its words */
.main-view-container__scroll-node:has([data-testid="artist-page"].shaped){height:100vh !important}
.shaped{position:relative;min-height:80vh}
.shaped .before-scroll-node{position:absolute;top:0;left:0;right:0;height:100vh}
.shaped .artist-bg{position:absolute;inset:0}
.shaped .main-entityHeader-container,.shaped [data-testid="action-bar"]{position:relative;z-index:2}
/* Spotify's colour sets: some of what it draws is dark text on a light surface */
:root{--text-base:#fff;--text-subdued:#b3b3b3;--background-base:#121212}
.encore-light-theme,.encore-inverted-light-set{--text-base:#000;--text-subdued:#6a6a6a;--background-base:#fff;background-color:var(--background-base);color:var(--text-base)}
.encore-negative-set{--text-base:#fff;--background-base:#e22134;background-color:var(--background-base);color:var(--text-base)}
[data-encore-id="buttonTertiary"],[data-encore-id="buttonSecondary"]{font:600 14px/1 -apple-system,sans-serif;color:var(--text-base);background:transparent;border:0;border-radius:999px;cursor:pointer}
.encore-light-theme [data-encore-id="buttonTertiary"],.encore-light-theme .encore-text{color:var(--text-base)}
[data-encore-id="chip"]{all:unset;cursor:pointer}
[data-encore-id="chip"] > span,[data-encore-id="buttonSecondary"] > span{display:inline-block;padding:9px 14px;border-radius:999px}
.GenericModal__overlay{position:fixed;inset:0;z-index:100;display:grid;place-items:center}
.GenericModal{width:420px;border-radius:12px;overflow:hidden}
.GenericModal > div{padding:28px}
#global-nav-bar .nav-mid{display:flex;gap:8px;height:48px}
#global-nav-bar .nav-mid input{height:48px;width:260px;box-sizing:border-box}
#global-nav-bar .nav-mid button{width:48px}
</style></head>`;
const PAGE = `${PAGE_HEAD}<body><script src="/spotify.js"></script><script src="/theme.js"></script></body></html>`;
// Seed the pre-existing localStorage cache before spotify.js starts its boot timer (as on a real launch where
// localStorage is already on disk), then install the mock network handler before loader.js runs.
const PAGE_LOADER = `${PAGE_HEAD}<body><script src="/loader-storage.js"></script><script src="/spotify.js"></script><script src="/loader-seed.js"></script><script src="/loader.js"></script></body></html>`;

async function buildLoaderAssets(themeJs, userCss) {
  const enc = new TextEncoder();
  const keys = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const pub = Buffer.from(await webcrypto.subtle.exportKey('raw', keys.publicKey)).toString('base64');
  const sign = async (text) => Buffer.from(await webcrypto.subtle.sign('Ed25519', keys.privateKey, enc.encode(text))).toString('base64');
  const sha = async (text) => [...new Uint8Array(await webcrypto.subtle.digest('SHA-256', enc.encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const makeRelease = async (rev, version, js, css) => {
    const env = { version, js: 'theme.js', css: 'user.css', jsSha: await sha(js), cssSha: await sha(css), rev };
    const envText = JSON.stringify(env);
    const sigJs = await sign(js);
    const sigCss = await sign(css);
    const sigEnv = await sign(envText);
    return {
      manifest: { ...env, channel: 'stable', sig: { js: sigJs, css: sigCss, envelope: sigEnv } },
      bundle: { version, channel: 'stable', rev, js, css, sigJs, sigCss, env: envText, sigEnv },
    };
  };
  const cached = await makeRelease(5, '0.2.72', themeJs, userCss);
  const next = await makeRelease(6, '0.2.73', `/* rev 6 */\n${themeJs}`, userCss);
  const loaderSrc = read('theme/loader/loader.js').replace('__TESS_PUBLIC_KEY__', pub)
    + `\nfunction TESS_BASELINE() {\n${themeJs}\n}\n`;
  const cachedJson = JSON.stringify(cached.bundle);
  const storageSrc = `(() => {
    const params = new URLSearchParams(location.search);
    const cachedJson = ${JSON.stringify(cachedJson)};
    try {
      if (params.get('nocache') !== '1') {
        localStorage.setItem('tess:bundle', cachedJson);
        localStorage.setItem('tess:good', cachedJson);
        localStorage.setItem('tess:rev:stable', '5');
      } else {
        localStorage.removeItem('tess:bundle');
        localStorage.removeItem('tess:good');
        localStorage.removeItem('tess:rev:stable');
      }
      localStorage.removeItem('tess:bad');
      localStorage.removeItem('tess:starting');
    } catch {}
  })();`;
  const seedSrc = `(() => {
    const params = new URLSearchParams(location.search);
    const delayMs = Number(params.get('updateDelay') ?? 600);
    const origFetch = window.fetch.bind(window);
    window.__loaderNet = { requests: [], finishedAt: 0 };
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.startsWith('https://updates.janus.ing/')) return Promise.resolve({ ok: false, status: 404 });
      if (url.startsWith('https://api.github.com/') || url.startsWith('https://cdn.jsdelivr.net/')) {
        window.__loaderNet.requests.push({ url, at: performance.now() });
        const path = url.includes('/dist/') ? url.split('/dist/')[1].split('?')[0] : '';
        const local = path === 'manifest.json' ? '/next-manifest.json' : path === 'theme.js' ? '/next-theme.js' : path === 'user.css' ? '/next-user.css' : null;
        return new Promise((resolve) => setTimeout(async () => {
          const text = local ? await origFetch(location.origin + local).then((r) => (r.ok ? r.text() : null)).catch(() => null) : null;
          window.__loaderNet.finishedAt = performance.now();
          resolve(text == null
            ? { ok: false, status: 404, text: async () => '' }
            : { ok: true, status: 200, text: async () => text });
        }, delayMs));
      }
      return origFetch(input, init);
    };
  })();`;
  return {
    loaderSrc, storageSrc, seedSrc,
    nextManifest: JSON.stringify(next.manifest),
    nextJs: next.bundle.js,
    nextCss: next.bundle.css,
  };
}

// Made-up covers, one of eight by name, so pictures can tell one item from another.
const COVERS = [['#1f6f78', '#f2d0a4'], ['#d9632b', '#2b2a33'], ['#5b4b8a', '#e6c2d9'], ['#2f7d4f', '#f0e68c'], ['#1d3461', '#8fb8de'], ['#8c2f39', '#f4a259'], ['#c9a227', '#3a3a3a'], ['#4a4e59', '#d8dbe2']];
const SHAPES = [
  '<circle cx="190" cy="120" r="85"/><rect x="36" y="232" width="150" height="24"/>',
  '<path d="M0 300L120 90l90 150 40-60 50 120z"/>',
  '<circle cx="150" cy="150" r="105" fill="none" stroke-width="26"/><circle cx="150" cy="150" r="30"/>',
  '<rect x="40" y="40" width="100" height="220"/><rect x="170" y="120" width="90" height="140"/>',
  '<path d="M0 90q75-60 150 0t150 0v50q-75 60-150 0t-150 0zM0 190q75-60 150 0t150 0v50q-75 60-150 0t-150 0z"/>',
];
const cover = (name) => {
  const n = [...name].reduce((t, c) => t + c.charCodeAt(0), 0), [back, ink] = COVERS[n % COVERS.length];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="${back}"/><g fill="${ink}" stroke="${ink}" stroke-width="0">${SHAPES[n % SHAPES.length]}</g></svg>`;
};

// a stand-in photograph: an evening sky, a sun and two hills, so colour taken from a picture has something to take
const PHOTO = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a3f8f"/><stop offset=".55" stop-color="#b4507a"/><stop offset="1" stop-color="#e8955a"/></linearGradient></defs><rect width="600" height="600" fill="url(#s)"/><circle cx="420" cy="260" r="70" fill="#ffd9a0"/><path d="M0 430 Q150 320 320 440 T600 420 V600 H0Z" fill="#4a2350"/><path d="M0 500 Q200 420 380 520 T600 500 V600 H0Z" fill="#241338"/></svg>';

// Spotify's own Liked Songs tile, near enough: blue running into purple
const LIKED = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><defs><linearGradient id="l" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b10e5"/><stop offset="1" stop-color="#b9dcd2"/></linearGradient></defs><rect width="300" height="300" fill="url(#l)"/><path d="M150 215l-60-58a36 36 0 0 1 60-42 36 36 0 0 1 60 42z" fill="#fff"/></svg>';

// Plain covers by name: light*, dark*, "band" (white down to 62%, dark below), and pink for the rest.
const fill = (colour, height = 300) => `<rect width="300" height="${height}" fill="${colour}"/>`;
// "half": light down to 73%, so the play row under the name sits on the dark foot of a light photo
const artBody = (name) => (name.startsWith('light') ? fill('#f4f4f6')
  : name.startsWith('dark') ? fill('#0e0e12')
  : name.startsWith('band') ? fill('#0e0e12') + fill('#f4f4f6', 186)
  : name.startsWith('half') ? fill('#0e0e12') + fill('#f4f4f6', 220)
  : fill('#d94f6a'));

export async function openBrowser(chromePath) {
  const release = read('theme/Tess/src/core.js').match(/WHATS_NEW = \{\s*id: '([^']+)'/)[1];
  const themeJs = read('theme/Tess/theme.js');
  const userCss = read('theme/Tess/user.css');
  const { loaderSrc, storageSrc, seedSrc, nextManifest, nextJs, nextCss } = await buildLoaderAssets(themeJs, userCss);
  const files = {
    '/': ['text/html; charset=utf-8', PAGE],
    '/loader': ['text/html; charset=utf-8', PAGE_LOADER],
    '/user.css': ['text/css', userCss],
    '/theme.js': ['text/javascript', themeJs],
    '/loader.js': ['text/javascript', loaderSrc],
    '/loader-storage.js': ['text/javascript', storageSrc],
    '/loader-seed.js': ['text/javascript', seedSrc],
    '/next-manifest.json': ['application/json', nextManifest],
    '/next-theme.js': ['text/javascript', nextJs],
    '/next-user.css': ['text/css', nextCss],
    '/spotify.js': ['text/javascript', read('tools/page/spotify.js').replace('__RELEASE__', release)],
  };
  // TESS_ART=<folder of .jpg covers>: real pictures in place of the drawn ones, to judge a design by eye
  const real = process.env.TESS_ART ? readdirSync(process.env.TESS_ART).filter((f) => f.endsWith('.jpg')).sort().map((f) => readFileSync(join(process.env.TESS_ART, f))) : [];
  const realArt = (name) => real[[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % real.length];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    if (real.length && path.startsWith('/art/')) { res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(realArt(path)); }
    const [type, body] = files[path] || (path.startsWith('/art/')
      ? ['image/svg+xml', /^\/art\/(light|dark|band|half)/.test(path) ? `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300">${artBody(path.slice(5))}</svg>` : path.startsWith('/art/photo') ? PHOTO : path.startsWith('/art/liked') ? LIKED : cover(path.slice(5))]
      : path.startsWith('/seg/')
        ? ['application/octet-stream', Buffer.alloc(Number(url.searchParams.get('bytes')) || 1024, path)]
        : []);
    const delay = Math.min(5000, Math.max(0, Number(url.searchParams.get('delay')) || 0));
    const send = () => {
      res.writeHead(type ? 200 : 404, { 'content-type': type || 'text/plain', 'cache-control': 'no-store' });
      res.end(body || '');
    };
    if (delay) setTimeout(send, delay); else send();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));

  const profile = mkdtempSync(join(tmpdir(), 'tess-page-'));
  // Several pages run at once; Chrome would slow the clocks of all but the front one, and Tess rests while hidden.
  const awake = ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
  // A machine with no graphics card has no WebGL unless Chrome is told to draw it in software.
  const software = process.env.SWIFTSHADER ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [];
  // On CI the WebGL-only test can spend seconds starting the GPU compositor.
  // Composite in software for that run. The test still requires a real WebGL context.
  const compositor = process.env.CI && process.env.WEBGL_ONLY ? ['--disable-gpu-compositing'] : [];
  // --use-mock-keychain: Chrome otherwise asks for the person's keychain and stops everything while it is locked.
  const chrome = spawn(chromePath, ['--headless=new', ...awake, ...software, ...compositor, '--use-mock-keychain', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1', '--window-size=1280,800', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  // Subscribe before startup. The browser may already have exited by the time we clean up.
  const gone = new Promise((done) => chrome.once('exit', done));
  async function close(signal) {
    // A failed spawn has no pid and emits no exit. A helper can keep stderr open after Chrome exits.
    if (chrome.pid) {
      if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill(signal);
      await gone;
    }
    chrome.stderr.destroy();
    server.close();
    server.closeAllConnections();
    // A Chrome helper can still write to Default on exit. On Node 22 rmSync can spend all
    // 5.5 seconds retrying and still leave it behind. Await recursive cleanup before returning.
    try { await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {}
  }

  let address;
  try {
    address = await new Promise((resolve, reject) => {
      let said = '';
      const late = setTimeout(() => fail('timed out'), 30000);
      function fail(reason) {
        clearTimeout(late);
        reject(new Error(`Chrome did not start (${reason}): ${said}`));
      }
      chrome.once('error', (error) => fail(error.message));
      const exited = (code, signal) => fail(signal || `exit ${code}`);
      chrome.once('exit', exited);
      const onData = (d) => {
        const text = said + d;
        const at = text.match(/ws:\/\/([\d.:]+)\//);
        said = text.slice(-500);
        if (!at) return;
        clearTimeout(late);
        chrome.off('exit', exited);
        chrome.stderr.off('data', onData);
        resolve(at[1]);
      };
      chrome.stderr.on('data', onData);
    });
  } catch (error) {
    await close('SIGKILL');
    throw error;
  }

  let pages = 0;
  return {
    port: address.split(':').pop(), // for a tool that connects by itself, such as tools/trace-page.mjs
    // first: a script that runs before the page's own; slow: CPU slowdown; reduced: the Mac asks for less motion
    async open(scenario, { first = '', slow = 1, reduced = false, loader = false, query = '', profile = false, trace = false } = {}) {
      const target = await (await fetch(`http://${address}/json/new?about:blank`, { method: 'PUT' })).json();
      const page = await connect(target.webSocketDebuggerUrl);
      // a host name each, so pages open side by side do not share localStorage
      // Chrome may move the page to another process as it navigates, and never answers what was asked in between
      if (first) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: first });
      // always set, or the page follows whatever the Mac running the test prefers
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
      if (slow > 1) await page.send('Emulation.setCPUThrottlingRate', { rate: slow });
      if (profile) {
        await page.send('Profiler.enable');
        await page.send('Profiler.setSamplingInterval', { interval: 200 });
        await page.send('Profiler.start');
      }
      if (trace) await page.startTrace();
      const loaded = page.loaded();
      const base = loader ? '/loader' : '/';
      const extra = query ? `&${query}` : '';
      await page.send('Page.navigate', { url: `http://p${++pages}.localhost:${server.address().port}${base}?scenario=${scenario}${extra}` });
      await loaded;
      return page;
    },
    close: () => close('SIGTERM'),
  };
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const waiting = new Map();
  const errors = [];
  let last = 0;
  let onLoad = () => {};
  let events, finishTrace;
  socket.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id) {
      const { resolve, reject } = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    } else if (msg.method === 'Tracing.dataCollected') {
      events.push(...msg.params.value);
    } else if (msg.method === 'Tracing.tracingComplete') {
      finishTrace(events);
    } else if (msg.method === 'Page.loadEventFired') {
      onLoad();
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      errors.push(d.exception?.description || d.text);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    waiting.set(++last, { resolve, reject });
    socket.send(JSON.stringify({ id: last, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return {
    send, run, errors, // errors holds uncaught ones and promises nobody handled
    startTrace: async (categories = 'devtools.timeline,blink.user_timing,v8,v8.compile,disabled-by-default-v8.compile,disabled-by-default-devtools.timeline') => {
      events = [];
      await send('Tracing.start', { categories });
    },
    stopTrace: async () => {
      const result = new Promise((resolve) => { finishTrace = resolve; });
      await send('Tracing.end');
      return result;
    },
    loaded: () => new Promise((resolve) => { onLoad = resolve; }),
    // GitHub's machines are several times slower; a longer limit costs nothing when the answer comes
    async until(expression, ms = 6000) {
      const end = Date.now() + ms * (process.env.CI || process.env.SLOW ? 4 : 1);
      for (;;) {
        if (await run(expression).catch(() => false)) return true;
        if (Date.now() > end) return false;
        await new Promise((r) => setTimeout(r, 50));
      }
    },
    async press(key, shift = false) {
      const event = { key, code: key, windowsVirtualKeyCode: { Tab: 9, Escape: 27 }[key], modifiers: shift ? 8 : 0 };
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...event });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    },
    screenshot: async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'),
    // Closing just the debugger leaves every finished fixture animating until the whole suite ends.
    close: () => {
      send('Page.close').catch(() => {});
      socket.close();
    },
  };
}
