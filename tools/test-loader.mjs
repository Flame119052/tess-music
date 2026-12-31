// The loader's trust rules, in a fake Spotify: signed envelope, per-channel rev floor, verified cache, last-good
// fallback, and the legacy (pre-envelope) manifest. Run: node tools/test-loader.mjs
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const source = readFileSync(fileURLToPath(new URL('../theme/loader/loader.js', import.meta.url)), 'utf8');
const enc = new TextEncoder();
const keys = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
const pub = Buffer.from(await webcrypto.subtle.exportKey('raw', keys.publicKey)).toString('base64');
const sig = async (text) => Buffer.from(await webcrypto.subtle.sign('Ed25519', keys.privateKey, enc.encode(text))).toString('base64');
const sha = async (text) => [...new Uint8Array(await webcrypto.subtle.digest('SHA-256', enc.encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');

const release = async (rev, version, { ready = true } = {}) => {
  const js = ready
    ? `window.__tessReady = true; (window.__ran = window.__ran || []).push('${version}');`
    : `// __tessReady stays false\n(window.__ran = window.__ran || []).push('${version}-broken');`;
  const css = `/* ${version} */`;
  const env = { version, js: 'theme.js', css: 'user.css', jsSha: await sha(js), cssSha: await sha(css), rev };
  const envText = JSON.stringify(env);
  return {
    manifest: { ...env, channel: 'stable', sig: { js: await sig(js), css: await sig(css), envelope: await sig(envText) } },
    files: { 'theme.js': js, 'user.css': css },
    envText,
  };
};
const legacy = async (version, { ready = true } = {}) => {
  const js = ready
    ? `window.__tessReady = true; (window.__ran = window.__ran || []).push('${version}');`
    : `// __tessReady stays false\n(window.__ran = window.__ran || []).push('${version}-broken');`;
  const css = `/* ${version} */`;
  return { manifest: { version, channel: 'stable', js: 'theme.js', css: 'user.css', sig: { js: await sig(js), css: await sig(css) } }, files: { 'theme.js': js, 'user.css': css } };
};
const bundle = (version, js, sigJs = 'x') => ({ version, channel: 'stable', rev: 0, js, css: '', sigJs, sigCss: sigJs });

async function runLoader({ served, cdnServed = served, mirror, githubPart, store = {}, channel = 'stable', fetchDelay = 0, onFetch = null, dieOnRun = false, full = null, onYield = null }) {
  const initStore = channel !== 'stable' ? { 'tess:settings': { channel }, ...store } : store;
  const saved = new Map(Object.entries(initStore).map(([k, v]) => [k, JSON.stringify(v)]));
  const events = [], requests = [], writes = [];
  const checks = { verify: 0, digest: 0 };
  const scriptSources = [];
  const headChildren = [];
  const stockLinks = [{ href: 'https://xpui.app.spotify.com/user.css', disabled: false }];
  const CRASH = Symbol('page-died');
  const polls = [], announced = [];
  const ctx = vm.createContext({
    console,
    // the loader's 3 s fetch race would also resolve instantly if every timer did: give it real time (crypto is async),
    // while the 500 ms "wait for Spotify" loops are instant
    // the update poll (minutes apart) is kept for the test to run by hand
    setTimeout: (fn, ms) => (ms >= 60000 ? polls.push({ fn, ms }) : setTimeout(fn, ms >= 1000 ? 500 : ms === 750 ? 150 : 0)),
    clearTimeout,
    AbortController,
    atob, btoa,
    crypto: { subtle: {
      importKey: (...args) => webcrypto.subtle.importKey(...args),
      verify: (...args) => { checks.verify++; return webcrypto.subtle.verify(...args); },
      digest: (...args) => { checks.digest++; return webcrypto.subtle.digest(...args); },
    } },
    TextEncoder,
    Uint8Array,
    // Use the browser path for verified bytes, including a rollback after those bytes are released.
    Blob: class {
      constructor(parts, options) {
        this.size = new Blob(parts).size;
        this.text = parts.map(part => typeof part === 'string' ? part : new TextDecoder().decode(part)).join('');
        if (options?.type === 'text/javascript') scriptSources.push(typeof parts[0] === 'string' ? 'text' : 'bytes');
      }
    },
    TESS_BASELINE: () => {
      events.push('ran:baseline');
      (ctx.window.__ran = ctx.window.__ran || []).push('baseline');
    },
    URL: { createObjectURL: (b) => b.text },
    fetch: async (url, { signal } = {}) => {
      if (onFetch) await onFetch(url, saved);
      if (fetchDelay) await new Promise((r) => setTimeout(r, fetchDelay));
      requests.push(url);
      if (url.startsWith('https://updates.janus.ing/')) {
        const text = await mirror?.(url, signal);
        return text == null ? { ok: false } : { ok: true, text: async () => text };
      }
      if (served.down) return { ok: false };
      const path = url.includes('/dist/') ? url.split('/dist/')[1].split('?')[0] : '';
      if (path !== 'manifest.json') await githubPart?.(signal, url);
      const source = url.startsWith('https://cdn.jsdelivr.net/') ? cdnServed : served;
      const text = path === 'manifest.json' ? source.manifestText : source.files[path];
      events.push(`fetch:${path}`);
      return text == null ? { ok: false } : { ok: true, text: async () => text };
    },
    localStorage: {
      getItem: (k) => (saved.has(k) ? saved.get(k) : null),
      setItem: (k, v) => {
        if (full?.(k, String(v))) throw new Error('QuotaExceededError');
        writes.push(k);
        saved.set(k, String(v));
      },
      removeItem: (k) => saved.delete(k),
    },
    document: {
      getElementById: (id) => headChildren.find((n) => n.id === id) || null,
      querySelector: (sel) => (String(sel).includes('now-playing-bar') ? {} : null),
      querySelectorAll: (sel) => (String(sel).includes('link.userCSS') ? stockLinks : []),
      createElement: () => ({}),
      head: { appendChild: () => {} },
    },
    window: { dispatchEvent: () => announced.push(1), Spicetify: { Player: { data: {} } }, scheduler: onYield && { yield: () => onYield(saved, checks) } },
  });
  // the loader's script tag runs the bundle; in the test the "blob" is the script text
  ctx.document.createElement = (tag) => {
    const node = {
      tagName: tag.toUpperCase(),
      remove() {
        const i = headChildren.indexOf(node);
        if (i >= 0) headChildren.splice(i, 1);
      },
    };
    if (tag === 'script') {
      let value;
      Object.defineProperty(node, 'src', { get: () => value, set: (v) => { value = v; } });
    }
    return node;
  };
  ctx.Event = class {};
  ctx.document.head = {
    appendChild: (el) => {
      if (el) headChildren.push(el);
      if (el && el.tagName === 'SCRIPT' && el.src !== undefined) {
        events.push(`ran:${ctx.window.__tessVersion || '?'}`);
        if (dieOnRun) throw CRASH;
        vm.runInContext(el.src, ctx);
      }
    },
  };
  const code = source.replace('__TESS_PUBLIC_KEY__', pub);
  try {
    await vm.runInContext(code, ctx);
  } catch (err) {
    if (err !== CRASH) throw err;
  }
  return { window: ctx.window, polls, announced, ran: Array.from(ctx.window.__ran || []), saved, requests, writes, events, headChildren, stockLinks, checks, scriptSources };
}
const toStore = (saved) => Object.fromEntries([...saved.entries()].map(([k, v]) => [k, JSON.parse(v)]));

const serve = async (rel) => ({ manifestText: JSON.stringify(rel.manifest), files: rel.files });
const floor = (saved, channel = 'stable') => JSON.parse(saved.get(`tess:rev:${channel}`) || 'null');

// 1. a fresh signed release runs and is remembered
let r = await runLoader({ served: await serve(await release(3, 'v3')) });
assert.deepEqual(r.ran, ['v3'], 'the newest signed release runs');
assert.equal(floor(r.saved), 3, 'the rev floor moves up');

// 2. a correctly signed older release is refused for a Mac that has seen a newer one
r = await runLoader({ served: await serve(await release(2, 'v2')), store: { 'tess:rev:stable': 3 } });
assert.ok(!r.ran.includes('v2'), 'an older rev is refused');

// 2b. with the network down, a genuine stored release below the floor is not run
const stored = await release(3, 'v3');
const storedBundle = { version: 'v3', channel: 'stable', rev: 3, js: stored.files['theme.js'], css: stored.files['user.css'], sigJs: stored.manifest.sig.js, sigCss: stored.manifest.sig.css, env: stored.envText, sigEnv: stored.manifest.sig.envelope };
r = await runLoader({ served: { manifestText: null, files: {} }, store: { 'tess:rev:stable': 5, 'tess:bundle': storedBundle } });
assert.ok(!r.ran.includes('v3'), 'a below-floor cache is not run when offline');

// Damaged cache entries must not stop startup or leave the recovery copy damaged.
r = await runLoader({ served: await serve(stored), store: { 'tess:bundle': { ...storedBundle, env: 'null' },
  'tess:good': { ...storedBundle, js: 'damaged' } } });
assert.deepEqual(r.ran, ['v3'], 'a null envelope is a cache miss');
assert.equal(toStore(r.saved)['tess:good'].js, storedBundle.js, 'a successful start repairs the recovery copy');

// 2c. ...and the same holds for a pre-envelope bundle with rev 0
const oldLegacy = await legacy('v0');
const legacyBundle = { version: 'v0', channel: 'stable', rev: 0, js: oldLegacy.files['theme.js'], css: oldLegacy.files['user.css'], sigJs: oldLegacy.manifest.sig.js, sigCss: oldLegacy.manifest.sig.css };
r = await runLoader({ served: { manifestText: null, files: {} }, store: { 'tess:rev:stable': 5, 'tess:bundle': legacyBundle } });
assert.ok(!r.ran.includes('v0'), 'a pre-envelope cache is not run after a rev floor exists');

// 3. a forged cache is not run; the valid download is fetched instead
r = await runLoader({
  served: await serve(await release(3, 'v3')),
  store: { 'tess:bundle': bundle('3.0.0', "window.__ran.push('evil')", 'forged') },
});
assert.deepEqual(r.ran, ['v3'], 'a forged tess:bundle is ignored');

// 4. a tampered envelope is refused
const bad = await release(4, 'v4');
bad.manifest.sig.envelope = await sig('not the manifest');
r = await runLoader({ served: await serve(bad) });
assert.ok(!r.ran.includes('v4'), 'a bad envelope is refused');

// 4b. a mirror pairs a fresh envelope with older, genuinely signed files
const newer = await release(5, 'v5');
const older = await release(3, 'old');
newer.files = { ...older.files };
newer.manifest.sig.js = older.manifest.sig.js;
newer.manifest.sig.css = older.manifest.sig.css;
r = await runLoader({ served: await serve(newer) });
assert.ok(!r.ran.includes('old') && !r.ran.includes('v5'), 'old files under a new envelope are refused');

// 4c. a rev-tagged cache without its envelope is not run
r = await runLoader({
  served: await serve(await release(5, 'v5')),
  store: { 'tess:bundle': { version: 'v5', channel: 'stable', rev: 5, js: older.files['theme.js'], css: older.files['user.css'], sigJs: older.manifest.sig.js, sigCss: older.manifest.sig.css } },
});
assert.ok(!r.ran.includes('old') && r.ran.includes('v5'), 'a relabelled old cache is refetched');

// 4d. a legacy manifest may only name a file inside dist/. A path that leaves that folder is refused
// even when the bytes it names are genuinely signed, so the manifest cannot point the loader elsewhere.
const escaped = await legacy('escaped');
escaped.manifest.js = '../secrets.js';
escaped.files['../secrets.js'] = escaped.files['theme.js'];
delete escaped.files['theme.js'];
r = await runLoader({ served: await serve(escaped) });
assert.ok(!r.ran.includes('escaped'), 'a part name that leaves dist/ is refused');

// 5. a legacy manifest (no envelope, no rev) still runs on a Mac that has no rev floor yet
r = await runLoader({ served: await serve(await legacy('legacy')) });
assert.deepEqual(r.ran, ['legacy'], 'a legacy manifest still runs');

// 5b. ...but not once this Mac has run a release with a rev
r = await runLoader({ served: await serve(await legacy('old')), store: { 'tess:rev:stable': 3 } });
assert.ok(!r.ran.includes('old'), 'a pre-rev manifest is refused after a rev floor exists');

// 6. a release that never starts falls back to the last good copy, which is verified first
const good = await release(3, 'good');
const goodBundle = { version: 'good', channel: 'stable', rev: 3, js: good.files['theme.js'], css: good.files['user.css'], sigJs: good.manifest.sig.js, sigCss: good.manifest.sig.css, env: good.envText, sigEnv: good.manifest.sig.envelope };
r = await runLoader({
  served: await serve(await release(4, 'v4-broken', { ready: false })),
  store: { 'tess:good': goodBundle, 'tess:rev:stable': 3 },
});
assert.ok(r.ran.includes('good'), 'the last good copy runs after a broken release');
assert.ok(r.ran.some((x) => String(x).startsWith('v4-broken')), 'the broken release was tried once');

// 7. a forged last-good is not used
r = await runLoader({
  served: await serve(await release(4, 'v4-broken', { ready: false })),
  store: { 'tess:good': bundle('good', "window.__ran.push(' evil')", 'forged') },
});
assert.ok(!r.ran.some((x) => String(x).includes('evil')), 'a forged tess:good is not run');

console.log('loader tests passed (fresh, floor, forged cache, envelope, part name, legacy, last-good, forged good)');

// 8. Cache-first instant start (#200): a verified cached copy runs BEFORE a slow update check finishes,
// and the background fetch stages the newer release for the next start without reloading mid-session.
const v3 = await release(3, 'v3');
const v4 = await release(4, 'v4');
const v3Bundle = { version: 'v3', channel: 'stable', rev: 3, js: v3.files['theme.js'], css: v3.files['user.css'], sigJs: v3.manifest.sig.js, sigCss: v3.manifest.sig.css, env: v3.envText, sigEnv: v3.manifest.sig.envelope };
r = await runLoader({
  served: await serve(v4),
  store: { 'tess:bundle': v3Bundle, 'tess:good': v3Bundle, 'tess:rev:stable': 3 },
  fetchDelay: 30,
});
assert.deepEqual(r.ran, ['v3'], 'verified cached v3 runs without reloading v4 mid-session');
assert.ok(r.events.indexOf('ran:v3') >= 0 && r.events.indexOf('ran:v3') < r.events.indexOf('fetch:manifest.json'), 'cached v3 runs BEFORE network fetch completes');
assert.equal(JSON.parse(r.saved.get('tess:bundle')).version, 'v4', 'background fetch stages v4 into tess:bundle for the next start');
assert.equal(floor(r.saved), 3, 'rev floor stays at 3 until v4 actually starts');
// Next start runs the staged v4 immediately and raises floor to 4
r = await runLoader({ served: await serve(v4), store: toStore(r.saved), fetchDelay: 30 });
assert.deepEqual(r.ran, ['v4'], 'next start runs staged v4 immediately');
assert.ok(r.events.indexOf('ran:v4') < r.events.indexOf('fetch:manifest.json'), 'staged v4 runs BEFORE network fetch completes');
assert.equal(floor(r.saved), 4, 'rev floor advances to 4 once v4 reports ready');

// 9. Broken release staged in background -> automatic rollback -> skipped on subsequent starts
const v5Broken = await release(5, 'v5-broken', { ready: false });
// Start 1: healthy v4 runs immediately; broken v5 is staged in background
r = await runLoader({ served: await serve(v5Broken), store: toStore(r.saved), fetchDelay: 20 });
assert.deepEqual(r.ran, ['v4'], 'healthy v4 runs on start 1 while broken v5 stages');
assert.equal(JSON.parse(r.saved.get('tess:bundle')).version, 'v5-broken');
assert.equal(floor(r.saved), 4, 'broken v5 has not raised the floor');
// Start 2: staged broken v5 runs immediately, fails readiness watchdog, rolls back to verified v4
r = await runLoader({ served: await serve(v5Broken), store: toStore(r.saved), fetchDelay: 20 });
assert.deepEqual(r.ran, ['v5-broken-broken', 'v4'], 'broken v5 is tried once then rolls back to verified v4');
assert.equal(JSON.parse(r.saved.get('tess:bad')), 'v5-broken', 'broken v5 is marked bad');
assert.equal(floor(r.saved), 4, 'floor stayed at 4 so v4 remains valid');
// Start 3: broken v5 is skipped and verified tess:good (v4) runs immediately before network finishes
r = await runLoader({ served: await serve(v5Broken), store: toStore(r.saved), fetchDelay: 30 });
assert.deepEqual(r.ran, ['v4'], 'bad v5 is skipped and verified v4 runs immediately');
assert.ok(r.events.indexOf('ran:v4') < r.events.indexOf('fetch:manifest.json'), 'fallback v4 runs BEFORE network completes');

// 10. Urgent fix after a broken release: stages in background on start 1, runs immediately on start 2
const v6Fix = await release(6, 'v6-fix');
r = await runLoader({ served: await serve(v6Fix), store: toStore(r.saved), fetchDelay: 20 });
assert.deepEqual(r.ran, ['v4'], 'while urgent fix downloads, verified v4 runs immediately');
assert.equal(JSON.parse(r.saved.get('tess:bundle')).version, 'v6-fix', 'urgent fix v6 is staged in tess:bundle');
r = await runLoader({ served: await serve(v6Fix), store: toStore(r.saved), fetchDelay: 20 });
assert.deepEqual(r.ran, ['v6-fix'], 'next start runs urgent fix v6 immediately');
assert.equal(floor(r.saved), 6, 'rev floor advances to 6');

// 11. Rollback: a downgrade below floor is refused even in background; a higher-rev revert stages and runs
const oldV2 = await release(2, 'v2-old');
r = await runLoader({ served: await serve(oldV2), store: toStore(r.saved), fetchDelay: 10 });
assert.deepEqual(r.ran, ['v6-fix'], 'current v6 stays running');
assert.equal(JSON.parse(r.saved.get('tess:bundle')).version, 'v6-fix', 'background fetch refuses older signed rev 2');
const v7Revert = await release(7, 'v7-revert');
r = await runLoader({ served: await serve(v7Revert), store: toStore(r.saved), fetchDelay: 10 });
assert.equal(JSON.parse(r.saved.get('tess:bundle')).version, 'v7-revert', 'higher-rev rollback stages cleanly');
r = await runLoader({ served: await serve(v7Revert), store: toStore(r.saved), fetchDelay: 10 });
assert.deepEqual(r.ran, ['v7-revert'], 'higher-rev rollback runs on next start');
assert.equal(floor(r.saved), 7);

// 12. First-ever start (no cache) with a slow/hung network falls back to TESS_BASELINE
r = await runLoader({
  served: await serve(v3),
  store: {},
  onFetch: () => new Promise(() => {}),
});
assert.deepEqual(r.ran, ['baseline'], 'first-ever start with hung network runs TESS_BASELINE after timeout');

// 13. Channel switch: cached stable copy is refused when channel is dev; dev release is fetched instead
const devRel = await release(1, 'v1-dev');
devRel.manifest.channel = 'dev';
r = await runLoader({
  served: await serve(devRel),
  channel: 'dev',
  store: { 'tess:bundle': v3Bundle, 'tess:good': v3Bundle, 'tess:rev:stable': 3 },
});
assert.deepEqual(r.ran, ['v1-dev'], 'stable cache is not run after switching to dev');

console.log('loader cache-first & safety tests passed (instant cache, broken rollback, urgent fix, downgrade/revert, first-start baseline, channel switch)');

// 14. Crash/freeze lock-in guard (#200): if a cached release crashes/freezes the page before ready & bgFetch settle,
// the starting marker stays set and the next start fetches first so a published fix runs instead of locking in the crash.
const v8Crash = await release(8, 'v8-crash');
const v8CrashBundle = { version: 'v8-crash', channel: 'stable', rev: 8, js: v8Crash.files['theme.js'], css: v8Crash.files['user.css'], sigJs: v8Crash.manifest.sig.js, sigCss: v8Crash.manifest.sig.css, env: v8Crash.envText, sigEnv: v8Crash.manifest.sig.envelope };
const v7Good = await release(7, 'v7-good');
const v7GoodBundle = { version: 'v7-good', channel: 'stable', rev: 7, js: v7Good.files['theme.js'], css: v7Good.files['user.css'], sigJs: v7Good.manifest.sig.js, sigCss: v7Good.manifest.sig.css, env: v7Good.envText, sigEnv: v7Good.manifest.sig.envelope };
const v9Fix = await release(9, 'v9-fix');
r = await runLoader({
  served: await serve(v8Crash),
  store: { 'tess:bundle': v8CrashBundle, 'tess:good': v7GoodBundle, 'tess:rev:stable': 7 },
  fetchDelay: 20,
  dieOnRun: true,
});
assert.ok(r.saved.has('tess:starting'), 'starting marker is persisted before running a cached release');
assert.equal(r.saved.has('tess:bad'), false, 'a crash/early quit does not mark tess:bad by itself');
// Next start with fix published: must fetch first and run v9-fix, never re-running v8-crash
r = await runLoader({
  served: await serve(v9Fix),
  store: toStore(r.saved),
  fetchDelay: 20,
});
assert.deepEqual(r.ran, ['v9-fix'], 'after a crash, next start fetches and runs the published fix instead of locked-in v8-crash');
assert.ok(r.events.indexOf('fetch:manifest.json') < r.events.indexOf('ran:v9-fix'), 'after a crash, network fetch runs BEFORE running code');
assert.equal(r.saved.has('tess:starting'), false, 'starting marker is cleared once the fix starts cleanly');
assert.equal(floor(r.saved), 9, 'rev floor advances to the healthy fix');

// 15. Crash/freeze while offline with a different verified tess:good: next start falls back to tess:good, not the crashing cache
r = await runLoader({
  served: { manifestText: null, files: {} },
  store: { 'tess:bundle': v8CrashBundle, 'tess:good': v7GoodBundle, 'tess:rev:stable': 7 },
  dieOnRun: true,
});
assert.ok(r.saved.has('tess:starting'), 'starting marker persisted before offline crash');
r = await runLoader({
  served: { manifestText: null, files: {} },
  store: toStore(r.saved),
});
assert.deepEqual(r.ran, ['v7-good'], 'offline after a crash prefers verified tess:good of another version');
assert.equal(r.saved.has('tess:bad'), false, 'offline fallback does not mark v8-crash bad from the marker alone');
// Once back online with v9-fix published, marker still protects against re-running v8-crash and fetches v9-fix
r = await runLoader({
  served: await serve(v9Fix),
  store: toStore(r.saved),
  fetchDelay: 10,
});
assert.deepEqual(r.ran, ['v9-fix'], 'back online after offline recovery fetches and runs v9-fix');
assert.equal(r.saved.has('tess:starting'), false, 'starting marker clears once v9-fix runs cleanly');

// 16. Normal quit before ready on an already-good version: never marked bad; one slower start, then cache-first again
const v9FixBundle = { version: 'v9-fix', channel: 'stable', rev: 9, js: v9Fix.files['theme.js'], css: v9Fix.files['user.css'], sigJs: v9Fix.manifest.sig.js, sigCss: v9Fix.manifest.sig.css, env: v9Fix.envText, sigEnv: v9Fix.manifest.sig.envelope };
r = await runLoader({
  served: await serve(v9Fix),
  store: { 'tess:bundle': v9FixBundle, 'tess:good': v9FixBundle, 'tess:rev:stable': 9 },
  fetchDelay: 20,
  dieOnRun: true,
});
assert.ok(r.saved.has('tess:starting'), 'early quit leaves starting marker behind');
assert.equal(r.saved.has('tess:bad'), false, 'early quit does not mark the version bad');
r = await runLoader({
  served: await serve(v9Fix),
  store: toStore(r.saved),
  fetchDelay: 20,
});
assert.deepEqual(r.ran, ['v9-fix'], 'next start after early quit still runs v9-fix');
assert.ok(r.events.indexOf('fetch:manifest.json') < r.events.indexOf('ran:v9-fix'), 'early quit costs one slower fetch-first start');
assert.equal(r.saved.has('tess:bad'), false, 'v9-fix is still not marked bad');
assert.equal(r.saved.has('tess:starting'), false, 'starting marker is cleared after healthy recovery');
// Subsequent start is back to fast cache-first
r = await runLoader({
  served: await serve(v9Fix),
  store: toStore(r.saved),
  fetchDelay: 20,
});
assert.deepEqual(r.ran, ['v9-fix']);
assert.ok(r.events.indexOf('ran:v9-fix') < r.events.indexOf('fetch:manifest.json'), 'subsequent start returns to cache-first');
assert.equal(r.saved.has('tess:starting'), false, 'starting marker is cleared after healthy online start');

// 17. Starting marker stays set until background fetch settles, and clears after a healthy offline start too
let markerDuringFetch = null;
r = await runLoader({
  served: { manifestText: null, files: {} },
  store: { 'tess:bundle': v9FixBundle, 'tess:good': v9FixBundle, 'tess:rev:stable': 9 },
  onFetch: async (_url, storeNow) => {
    await new Promise((res) => setTimeout(res, 15));
    markerDuringFetch = storeNow.has('tess:starting');
  },
});
assert.deepEqual(r.ran, ['v9-fix'], 'healthy offline start runs cached v9-fix');
assert.equal(markerDuringFetch, true, 'starting marker stays set while background fetch is still in flight');
assert.equal(r.saved.has('tess:starting'), false, 'starting marker is cleared after healthy offline start');

// 18. Stylesheet blob <link> onerror falls back to an inline <style id="tess-css"> with the verified CSS and disables stock CSS
r = await runLoader({
  served: await serve(v9Fix),
  store: { 'tess:bundle': v9FixBundle, 'tess:good': v9FixBundle, 'tess:rev:stable': 9 },
});
const cssLink = r.headChildren.find((n) => n.tagName === 'LINK' && n.id === 'tess-css');
assert.ok(cssLink, 'loader attaches a <link id="tess-css"> for verified CSS');
assert.equal(typeof cssLink.onerror, 'function', 'blob stylesheet <link> registers an onerror fallback');
assert.equal(r.stockLinks[0].disabled, false, 'stock user.css stays active until blob link loads or falls back');
cssLink.onerror();
const fallbackStyle = r.headChildren.find((n) => n.tagName === 'STYLE' && n.id === 'tess-css');
assert.ok(fallbackStyle, 'onerror injects an inline <style id="tess-css"> fallback');
assert.equal(fallbackStyle.textContent, v9Fix.files['user.css'], 'fallback <style> holds the exact verified CSS');
assert.equal(r.headChildren.includes(cssLink), false, 'failed <link> is removed');
assert.equal(r.stockLinks[0].disabled, true, 'stock user.css is disabled once the inline fallback style is applied');

console.log('loader crash-guard & stylesheet fallback tests passed (crash+fix, offline fallback, early quit, offline clear, link onerror)');
// A mirror can win only a file download. GitHub still selects the signed release for the channel.
const current = await release(6, 'v6');
const served = await serve(current);
const fileName = (url) => url.split('/').at(-1);
const mirrorRequests = ({ requests }) => requests.filter((url) => url.startsWith('https://updates.janus.ing/'));
const untilAborted = (signal) => new Promise((_, reject) => {
  signal.addEventListener('abort', () => reject(signal.reason), { once: true });
});

r = await runLoader({
  served,
  mirror: (url) => current.files[fileName(url)],
  githubPart: untilAborted,
});
assert.deepEqual(r.ran, ['v6'], 'a good mirror supplies the signed bytes when GitHub file downloads hang');
assert.deepEqual(mirrorRequests(r).sort(), [
  'https://updates.janus.ing/stable/parts/' + current.manifest.jsSha + '/theme.js',
  'https://updates.janus.ing/stable/parts/' + current.manifest.cssSha + '/user.css',
].sort(), 'only hash-addressed files are requested from the mirror');
const cached = JSON.parse(r.saved.get('tess:bundle'));
r = await runLoader({ served, store: { 'tess:bundle': cached, 'tess:rev:stable': 6 } });
assert.deepEqual(r.ran, ['v6']);
assert.equal(r.requests.length, 1, 'a verified up-to-date cache needs only the GitHub manifest');
assert.ok(!r.writes.includes('tess:bundle'), 'the verified cache is not rewritten at a normal start');
assert.deepEqual(r.checks, { verify: 4, digest: 2 }, 'verify both files and envelope, hash both files, then verify the matching manifest once');
const phases = [];
r = await runLoader({
  served, store: { 'tess:bundle': cached, 'tess:rev:stable': 6 },
  onYield: (saved, checks) => {
    phases.push({ ...checks });
    if (checks.digest === 2) saved.set('tess:rev:stable', '7');
  },
});
assert.deepEqual(phases, [{ verify: 0, digest: 0 }, { verify: 0, digest: 0 }, { verify: 3, digest: 2 }]);
assert.deepEqual(r.ran, ['baseline'], 'a release overtaken during verification never runs');
r = await runLoader({
  served, store: { 'tess:bundle': cached }, onYield: () => Promise.reject(new Error('cancelled')),
});
assert.deepEqual(r.ran, ['v6']);
assert.deepEqual(r.checks, { verify: 4, digest: 2 }, 'failed scheduling never bypasses verification');
// A partial write from another window between startup and the update must still be repaired.
r = await runLoader({
  served, store: { 'tess:bundle': cached, 'tess:rev:stable': 6 },
  onFetch: (url, saved) => { if (url.includes('manifest.json')) saved.set('tess:bundle', '{"js":'); },
});
assert.deepEqual(JSON.parse(r.saved.get('tess:bundle')), cached, 'a truncated cache is downloaded and verified again');
assert.deepEqual(r.checks, { verify: 6, digest: 4 }, 'replacement bytes always pass both file signatures and hashes');

r = await runLoader({
  served: { manifestText: null, files: {} },
  store: { 'tess:bundle': cached, 'tess:rev:stable': 6 },
  mirror: (url) => current.files[fileName(url)],
});
assert.deepEqual(r.ran, ['v6'], 'an unavailable GitHub list leaves the last verified theme running');
assert.equal(mirrorRequests(r).length, 0, 'the mirror cannot choose a channel release');

for (const [label, mirror] of [
  ['HTTP error', () => null],
  ['missing domain', () => { throw new TypeError('name not resolved'); }],
  ['tampered file', () => 'window.__ran = ["tampered"];'],
  ['previous signed release', (url) => older.files[fileName(url)]],
]) {
  r = await runLoader({ served, mirror });
  assert.deepEqual(r.ran, ['v6'], label + ' falls back to GitHub');
  assert.equal(mirrorRequests(r).length, 2, label + ' actually tries the mirror');
  assert.equal(floor(r.saved), 6);
}

const mirrorTimeouts = [];
let bothTimedOut;
const waitForTimeout = new Promise((resolve) => { bothTimedOut = resolve; });
r = await runLoader({
  served,
  mirror: (url, signal) => untilAborted(signal).catch((error) => {
    mirrorTimeouts.push(fileName(url));
    if (mirrorTimeouts.length === 2) bothTimedOut();
    throw error;
  }),
  githubPart: () => waitForTimeout,
});
assert.deepEqual(r.ran, ['v6'], 'GitHub can still win after the mirror times out');
assert.deepEqual(mirrorTimeouts.sort(), ['theme.js', 'user.css']);

let githubStarted = 0;
let mirrorStopped = 0;
r = await runLoader({
  served,
  mirror: (_url, signal) => untilAborted(signal).catch((error) => {
    assert.equal(githubStarted, 2, 'GitHub starts before the mirror request is aborted');
    mirrorStopped++;
    throw error;
  }),
  githubPart: () => { githubStarted++; },
});
assert.deepEqual(r.ran, ['v6']);
assert.equal(mirrorStopped, 2, 'a working GitHub path cancels the pending mirror');

let mirrorAborted = false;
let cdnStartedBeforeAbort = false;
r = await runLoader({
  served,
  mirror: (_url, signal) => untilAborted(signal).catch((error) => {
    mirrorAborted = true;
    throw error;
  }),
  githubPart: (_signal, url) => {
    if (url.startsWith('https://api.github.com/')) throw new Error('GitHub API rate limit');
    cdnStartedBeforeAbort = !mirrorAborted;
  },
});
assert.deepEqual(r.ran, ['v6']);
assert.equal(cdnStartedBeforeAbort, true, 'the existing CDN fallback starts while the mirror is still pending');
assert.equal(mirrorAborted, true, 'the CDN result cancels the mirror');

const staleCDN = await serve(older);
for (const mirrorHasFile of [true, false]) {
  r = await runLoader({
    served,
    cdnServed: staleCDN,
    githubPart: (_signal, url) => {
      if (url.startsWith('https://api.github.com/')) throw new Error('GitHub file unavailable');
    },
    mirror: async (url, signal) => {
      // Give the CDN time to verify its older release while the mirror is still fetching the newer one.
      await Promise.race([new Promise((resolve) => setTimeout(resolve, 30)), untilAborted(signal)]);
      return mirrorHasFile ? current.files[fileName(url)] : null;
    },
  });
  assert.deepEqual(r.ran, [mirrorHasFile ? 'v6' : 'old']);
  assert.equal(floor(r.saved), mirrorHasFile ? 6 : 3);
}

// A full localStorage must not freeze a Mac on an old release: when the background update cannot be stored, the next
// start downloads and runs it directly instead of running the old copy for ever.
{
  const oldRelease = await release(3, 'full-v3');
  const newRelease = await release(4, 'full-v4');
  const full = (k, v) => k === 'tess:bundle' && v.includes('full-v4');
  const seeded = await runLoader({ served: await serve(oldRelease) });
  const first = await runLoader({ served: await serve(newRelease), store: toStore(seeded.saved), full });
  assert.deepEqual(first.ran, ['full-v3'], 'the stored copy still starts at once');
  const second = await runLoader({ served: await serve(newRelease), store: toStore(first.saved), full });
  assert.deepEqual(second.ran, ['full-v4'], 'the update that could not be stored runs on the next start');
  const offline = await runLoader({ served: { manifestText: null, files: {} }, store: toStore(first.saved), full });
  assert.deepEqual(offline.ran, ['full-v3'], 'with no network the last good copy still runs');
}

console.log('loader mirror tests passed (12 cases)');

// ---- updates while Spotify stays open (#323) ----
{
  const themed = async (rev, version, { ready = true } = {}) => {
    const js = `window.__tessNotes = ["${version} notes"];\n${ready ? 'window.__tessReady = true;' : ''} (window.__ran = window.__ran || []).push('${version}'); // __tessUpdate __tessReady`;
    const css = `/* ${version} */`;
    const env = { version, js: 'theme.js', css: 'user.css', jsSha: await sha(js), cssSha: await sha(css), rev };
    return { manifest: { ...env, channel: 'stable', sig: { js: await sig(js), css: await sig(css), envelope: await sig(JSON.stringify(env)) } }, files: { 'theme.js': js, 'user.css': css } };
  };
  const [a, b, c] = [await themed(3, '3.0'), await themed(4, '4.0'), await themed(5, '5.0', { ready: false })];
  const served = { ...(await serve(a)) };
  const publish = async (rel) => Object.assign(served, await serve(rel));
  // The loader schedules its first poll after reading any stored offer.
  const started = async (options) => {
    const run = await runLoader(options);
    const deadline = Date.now() + 2000;
    while (!run.polls.length && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
    assert.equal(run.polls.length, 1, 'one update timer after startup');
    return run;
  };
  const stored = (run, key) => JSON.parse(run.saved.get(key) || 'null');
  const poll = async (run) => { assert.equal(run.polls.length, 1, 'one timer'); const p = run.polls.shift(); await p.fn(); return run.polls[0].ms; };

  const off = await started({ served, store: { 'tess:live-apply': 0 } });
  assert.equal(off.window.__tessUpdate.offer, null, 'nothing newer, nothing offered');
  const warm = await started({ served, store: toStore(off.saved) });
  assert.deepEqual(warm.checks, { verify: 4, digest: 2 }, 'starting the update timer does not recheck an identical release');
  assert.equal(warm.window.__tessUpdate.offer, null);
  assert.equal(await off.window.__tessUpdate.check(), true, 'asking by hand reports that the check worked');
  await publish(b);
  const staged = await started({ served, store: { ...toStore(off.saved), 'tess:live-apply': 1 } });
  assert.equal(staged.window.__tessVersion, '3.0', 'a cached start runs immediately');
  assert.equal(staged.window.__tessUpdate.offer?.version, '4.0', 'a background update during startup still gets offered');
  assert.equal(await staged.window.__tessUpdate.apply('4.0'), true, 'the offer still applies after startup cleanup');
  await poll(off);
  assert.deepEqual(JSON.parse(JSON.stringify(off.window.__tessUpdate.offer)), { version: '4.0', notes: ['4.0 notes'], live: false, seconds: 0 });
  assert.equal(await off.window.__tessUpdate.apply('4.0'), false, 'no live swap when switched off');
  served.down = true;
  assert.equal(await poll(off), 600000);
  assert.equal(await poll(off), 1200000, 'backs off while GitHub is unreachable');
  served.down = false;
  assert.equal(await poll(off), 300000, 'and recovers');

  await publish(a);
  const on = await started({ served, store: { 'tess:live-apply': 1 } });
  await publish(b);
  await poll(on);
  assert.equal(await on.window.__tessUpdate.apply('9.9'), false, 'only the version on offer');
  const first = on.window.__tessUpdate.apply('4.0');
  assert.equal(await on.window.__tessUpdate.apply('4.0'), false, 'a second click is refused');
  assert.equal(await first, true);
  assert.equal(stored(on, 'tess:good').version, '4.0');
  assert.equal(floor(on.saved), 4);
  assert.equal(on.window.__tessUpdate.offer, null);
  await publish(c);
  await poll(on);
  assert.equal(await on.window.__tessUpdate.apply('5.0'), false, 'a release that never starts');
  assert.equal(on.window.__tessVersion, '4.0', 'leaves the one before it running');
  assert.deepEqual(on.scriptSources, ['bytes', 'bytes', 'bytes', 'text'], 'each new release reuses its bytes once and rollback uses the original text');
  assert.deepEqual([stored(on, 'tess:bad'), stored(on, 'tess:good').version, floor(on.saved), stored(on, 'tess:starting')], ['5.0', '4.0', 4, null]);
  assert.equal(on.window.__tessUpdate.offer, null, 'and is not offered again');

  // B cannot be saved as last-good: the floor stays, so A is still runnable offline after C fails
  await publish(a);
  const unsaved = await started({ served, store: { 'tess:live-apply': 1 }, full: (k, v) => k === 'tess:good' && v.includes('4.0 notes') });
  await publish(b);
  await poll(unsaved);
  assert.equal(await unsaved.window.__tessUpdate.apply('4.0'), true);
  assert.deepEqual([floor(unsaved.saved), stored(unsaved, 'tess:good').version], [3, '3.0']);
  await publish(c);
  await poll(unsaved);
  assert.equal(await unsaved.window.__tessUpdate.apply('5.0'), false);
  const offline = await runLoader({ served: { manifestText: null, files: {} }, store: toStore(unsaved.saved) });
  assert.deepEqual(offline.ran, ['3.0'], 'offline, the saved release runs rather than the baseline');

  // full storage: nothing is offered that could not be stored, and the poll backs off
  await publish(a);
  const full = await started({ served, full: (k, v) => k === 'tess:bundle' && v.includes('4.0 notes') });
  await publish(b);
  assert.equal(await poll(full), 600000);
  assert.equal(full.window.__tessUpdate.offer, null);
  console.log('loader live update tests passed');
}
