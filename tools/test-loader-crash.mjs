// Real-Chrome crash/freeze recovery test for theme/loader/loader.js (#200).
// Proves that when a cached release enters an endless main-thread loop (freezing the page so neither
// the 20 s watchdog nor background fetch can run), reopening the page recovers onto a published fix
// (online) or onto a different verified tess:good (offline) instead of locking in the frozen release.
// Usage: flock -s /tmp/tess-chrome.lock env CHROME=/usr/bin/google-chrome node tools/test-loader-crash.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findChrome } from './page/browser.mjs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const enc = new TextEncoder();
const keys = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const pub = Buffer.from(await webcrypto.subtle.exportKey('raw', keys.publicKey)).toString('base64');
const sign = async (text) => Buffer.from(await webcrypto.subtle.sign('Ed25519', keys.privateKey, enc.encode(text))).toString('base64');
const sha = async (text) => [...new Uint8Array(await webcrypto.subtle.digest('SHA-256', enc.encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');

async function makeRelease(rev, version, js, css = `/* ${version} */`) {
  const env = { version, js: 'theme.js', css: 'user.css', jsSha: await sha(js), cssSha: await sha(css), rev };
  const envText = JSON.stringify(env);
  const sigJs = await sign(js);
  const sigCss = await sign(css);
  const sigEnv = await sign(envText);
  return {
    manifest: { ...env, channel: 'stable', sig: { js: sigJs, css: sigCss, envelope: sigEnv } },
    bundle: { version, channel: 'stable', rev, js, css, sigJs, sigCss, env: envText, sigEnv },
  };
}

const goodRel = await makeRelease(4, '0.2.72', `window.__ran = 'v4-good'; window.__tessReady = true;`);
// Endless loop on the main thread: blocks watchdog and background fetch completely until the tab is killed.
const loopRel = await makeRelease(5, '0.2.73-loop', `window.__ran = 'v5-loop'; /* __tessReady */ for (;;) {}`);
const fixRel = await makeRelease(6, '0.2.74-fix', `window.__ran = 'v6-fix'; window.__tessReady = true;`);

let served = fixRel;
let offline = false;
const loaderSrc = read('theme/loader/loader.js').replace('__TESS_PUBLIC_KEY__', pub)
  + `\nfunction TESS_BASELINE() { window.__ran = 'baseline'; }\n`;

const htmlPage = `<!doctype html><html><head><meta charset="utf-8"><link class="userCSS" rel="stylesheet" href="/user.css"></head>
<body><div data-testid="now-playing-bar"></div>
<script>
window.Spicetify = { Player: { data: {} } };
const origFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input?.url || '';
  if (url.startsWith('https://updates.janus.ing/')) return Promise.resolve({ ok: false, status: 404 });
  if (url.startsWith('https://api.github.com/') || url.startsWith('https://cdn.jsdelivr.net/')) {
    const path = url.includes('/dist/') ? url.split('/dist/')[1].split('?')[0] : '';
    return origFetch(location.origin + '/dist/' + path);
  }
  return origFetch(input, init);
};
</script>
<script src="/loader.js"></script>
</body></html>`;

const server = http.createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(htmlPage); return; }
  if (path === '/seed') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><script>
      localStorage.clear();
      localStorage.setItem('tess:bundle', ${JSON.stringify(JSON.stringify(loopRel.bundle))});
      localStorage.setItem('tess:good', ${JSON.stringify(JSON.stringify(goodRel.bundle))});
      localStorage.setItem('tess:rev:stable', '4');
      window.__seeded = true;
    </script>`);
    return;
  }
  if (path === '/user.css') { res.writeHead(200, { 'content-type': 'text/css' }); res.end('/* stock */'); return; }
  if (path === '/loader.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(loaderSrc); return; }
  if (path.startsWith('/dist/')) {
    if (offline || !served) { res.writeHead(503); res.end(''); return; }
    const f = path.slice('/dist/'.length);
    const body = f === 'manifest.json' ? JSON.stringify(served.manifest)
      : f === 'theme.js' ? served.bundle.js
      : f === 'user.css' ? served.bundle.css : null;
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
    res.end(body || '');
    return;
  }
  res.writeHead(404); res.end('');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const chromePath = findChrome();
assert.ok(chromePath, 'Chrome is installed');
const profile = mkdtempSync(join(tmpdir(), 'tess-crash-'));
const chrome = spawn(chromePath, ['--headless=new', '--use-mock-keychain', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-extensions', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] });
const address = await new Promise((resolve, reject) => {
  let said = '';
  const late = setTimeout(() => reject(new Error('Chrome did not start: ' + said.slice(-400))), 20000);
  chrome.stderr.on('data', (d) => {
    said += d;
    const m = said.match(/ws:\/\/([\d.:]+)\//);
    if (m) { clearTimeout(late); resolve(m[1]); }
  });
});

async function openTab(url) {
  const target = await (await fetch(`http://${address}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const waiting = new Map();
  let last = 0;
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id && waiting.has(msg.id)) {
      const { resolve, reject } = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    waiting.set(++last, { resolve, reject });
    ws.send(JSON.stringify({ id: last, method, params }));
  });
  const evalWithTimeout = async (expression, ms = 3000) => {
    let timer;
    try {
      const result = await Promise.race([
        send('Runtime.evaluate', { expression, returnByValue: true }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('tab-frozen')), ms); }),
      ]);
      return result.result?.value;
    } finally { clearTimeout(timer); }
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url });
  return {
    id: target.id,
    send,
    evalWithTimeout,
    async kill() {
      try { await fetch(`http://${address}/json/close/${target.id}`); } catch {}
      try { ws.close(); } catch {}
    },
  };
}

async function waitFor(tab, expr, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const v = await tab.evalWithTimeout(expr, 1000);
      if (v) return v;
    } catch { return false; }
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

async function runScenario(host, isOffline, expectedRan, expectedVersion) {
  // 1. Seed localStorage with verified v5-loop in tess:bundle and verified v4-good in tess:good.
  const seedTab = await openTab(`http://${host}:${port}/seed`);
  assert.ok(await waitFor(seedTab, 'window.__seeded === true', 5000), `${host}: seeded`);
  await seedTab.kill();

  // 2. Open Start 1: cached v5-loop runs immediately and freezes the renderer in an endless loop.
  served = fixRel;
  offline = isOffline;
  const frozenTab = await openTab(`http://${host}:${port}/`);
  await new Promise((r) => setTimeout(r, 350));
  let froze = false;
  try { await frozenTab.evalWithTimeout('1 + 1', 500); } catch (e) { froze = e.message === 'tab-frozen'; }
  assert.equal(froze, true, `${host}: Start 1 really froze the Chrome renderer in v5-loop`);
  await frozenTab.kill();

  // 3. Open Start 2 on the same origin: must recover onto the fix (online) or verified v4-good (offline).
  const recoverTab = await openTab(`http://${host}:${port}/`);
  const ok = await waitFor(recoverTab, 'window.__tessReady === true', 8000);
  assert.equal(ok, true, `${host}: Start 2 recovered instead of freezing again`);
  const state = await recoverTab.evalWithTimeout(`({
    ran: window.__ran,
    ver: window.__tessVersion,
    starting: localStorage.getItem('tess:starting'),
    bad: localStorage.getItem('tess:bad'),
  })`, 2000);
  assert.equal(state.ran, expectedRan, `${host}: ran ${expectedRan}`);
  assert.equal(state.ver, expectedVersion, `${host}: version ${expectedVersion}`);
  assert.equal(state.bad, null, `${host}: early freeze did not mark tess:bad from marker alone`);
  if (!isOffline) {
    // Wait briefly for loader completion to clear starting marker.
    await waitFor(recoverTab, 'localStorage.getItem("tess:starting") === null', 3000);
    assert.equal(await recoverTab.evalWithTimeout('localStorage.getItem("tess:starting")', 1000), null, `${host}: starting marker cleared after fix recovered`);
  }
  await recoverTab.kill();
}

try {
  await runScenario('crash-online.localhost', false, 'v6-fix', '0.2.74-fix');
  await runScenario('crash-offline.localhost', true, 'v4-good', '0.2.72');
  console.log('real-Chrome endless-loop freeze recovery tests passed (online fix + offline tess:good)');
} finally {
  const gone = new Promise((r) => chrome.once('exit', r));
  chrome.kill();
  await gone;
  server.close();
  server.closeAllConnections();
  try { await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {}
}
