// Opens the built theme on a stand-in Spotify page in headless Chrome, for tools/test-page.mjs. No dependencies: a
// local file server, Chrome, and its DevTools protocol. Set CHROME to use a particular browser.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

export function findChrome() {
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  const downloaded = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith('chromium-')).sort().reverse()
    .flatMap((d) => ['arm64', 'x64'].map((cpu) => join(cache, d, `chrome-mac-${cpu}`, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'))) : [];
  return [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ...downloaded].find((p) => p && existsSync(p));
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/user.css"><style>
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
</style></head><body><script src="/spotify.js"></script><script src="/theme.js"></script></body></html>`;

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
  const files = {
    '/': ['text/html; charset=utf-8', PAGE],
    '/user.css': ['text/css', read('theme/Tess/user.css')],
    '/theme.js': ['text/javascript', read('theme/Tess/theme.js')],
    '/spotify.js': ['text/javascript', read('tools/page/spotify.js').replace('__RELEASE__', release)],
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const [type, body] = files[path] || (path.startsWith('/art/')
      ? ['image/svg+xml', `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300">${artBody(path.slice(5))}</svg>`]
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
  // --use-mock-keychain: Chrome otherwise asks for the person's keychain and stops everything while it is locked.
  const chrome = spawn(chromePath, ['--headless=new', ...awake, '--use-mock-keychain', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1', '--window-size=1280,800', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const address = await new Promise((resolve, reject) => {
    let said = '';
    const late = setTimeout(() => reject(new Error('Chrome did not start: ' + said.slice(-500))), 30000);
    chrome.stderr.on('data', (d) => {
      said += d;
      const at = said.match(/ws:\/\/([\d.:]+)\//);
      if (at) { clearTimeout(late); resolve(at[1]); }
    });
  });

  let pages = 0;
  return {
    // first: a script that runs before the page's own; slow: CPU slowdown; reduced: the Mac asks for less motion
    async open(scenario, { first = '', slow = 1, reduced = false } = {}) {
      const target = await (await fetch(`http://${address}/json/new?about:blank`, { method: 'PUT' })).json();
      const page = await connect(target.webSocketDebuggerUrl);
      // a host name each, so pages open side by side do not share localStorage
      // Chrome may move the page to another process as it navigates, and never answers what was asked in between
      if (first) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: first });
      // always set, or the page follows whatever the Mac running the test prefers
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
      if (slow > 1) await page.send('Emulation.setCPUThrottlingRate', { rate: slow });
      const loaded = page.loaded();
      await page.send('Page.navigate', { url: `http://p${++pages}.localhost:${server.address().port}/?scenario=${scenario}` });
      await loaded;
      return page;
    },
    async close() {
      const gone = new Promise((done) => chrome.once('exit', done));
      chrome.kill();
      await gone;
      server.close();
      server.closeAllConnections();
      // Chrome's helpers can still be writing here for a moment after it has gone. What is left is only a temporary folder,
      // so it must not fail tests that passed.
      try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {}
    },
  };
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const waiting = new Map();
  const errors = [];
  let last = 0;
  let onLoad = () => {};
  socket.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id) {
      const { resolve, reject } = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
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
    close: () => socket.close(),
  };
}
