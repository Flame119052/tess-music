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

async function runLoader({ served, store = {}, channel = 'stable', fetchDelay = 0, onFetch = null }) {
  const initStore = channel !== 'stable' ? { 'tess:settings': { channel }, ...store } : store;
  const saved = new Map(Object.entries(initStore).map(([k, v]) => [k, JSON.stringify(v)]));
  const events = [];
  const ctx = vm.createContext({
    console,
    // the loader's 3 s fetch race would also resolve instantly if every timer did: give it real time (crypto is async),
    // while the 500 ms "wait for Spotify" loops are instant
    setTimeout: (fn, ms) => setTimeout(fn, ms >= 1000 ? 100 : 0),
    clearTimeout,
    atob, btoa,
    crypto: webcrypto,
    TextEncoder,
    Uint8Array,
    Blob: class { constructor(parts) { this.text = parts.join(''); } },
    URL: { createObjectURL: (b) => b.text },
    TESS_BASELINE: () => {
      events.push('ran:baseline');
      (ctx.window.__ran = ctx.window.__ran || []).push('baseline');
    },
    fetch: async (url) => {
      if (onFetch) await onFetch(url);
      if (fetchDelay) await new Promise((r) => setTimeout(r, fetchDelay));
      const path = url.includes('/dist/') ? url.split('/dist/')[1].split('?')[0] : '';
      const text = path === 'manifest.json' ? served.manifestText : served.files[path];
      events.push(`fetch:${path}`);
      return text == null ? { ok: false } : { ok: true, text: async () => text };
    },
    localStorage: {
      getItem: (k) => (saved.has(k) ? saved.get(k) : null),
      setItem: (k, v) => saved.set(k, String(v)),
      removeItem: (k) => saved.delete(k),
    },
    document: {
      getElementById: () => null,
      querySelector: (sel) => (String(sel).includes('now-playing-bar') ? {} : null),
      querySelectorAll: () => [],
      createElement: () => ({}),
      head: { appendChild: () => {} },
    },
    window: { Spicetify: { Player: { data: {} } } },
  });
  // the loader's script tag runs the bundle; in the test the "blob" is the script text
  ctx.document.createElement = (tag) => {
    if (tag !== 'script') return {};
    let value;
    return { get src() { return value; }, set src(v) { value = v; } };
  };
  ctx.document.head = {
    appendChild: (el) => {
      if (el && el.src !== undefined) {
        events.push(`ran:${ctx.window.__tessVersion || '?'}`);
        vm.runInContext(el.src, ctx);
      }
    },
  };
  const code = source.replace('__TESS_PUBLIC_KEY__', pub);
  await vm.runInContext(code, ctx);
  return { ran: Array.from(ctx.window.__ran || []), saved, events };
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
