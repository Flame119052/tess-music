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

async function runLoader({ served, cdnServed = served, store = {}, channel = 'stable', mirror, githubPart }) {
  const saved = new Map(Object.entries(store).map(([k, v]) => [k, JSON.stringify(v)]));
  const requests = [];
  const writes = [];
  const ctx = vm.createContext({
    console,
    // The loader's fetch races need real time (crypto is async),
    // while the 500 ms "wait for Spotify" loops are instant
    setTimeout: (fn, ms) => setTimeout(fn, ms >= 1000 ? 500 : ms === 750 ? 150 : 0),
    clearTimeout,
    AbortController,
    atob, btoa,
    crypto: webcrypto,
    TextEncoder,
    Uint8Array,
    Blob: class { constructor(parts) { this.text = parts.join(''); } },
    URL: { createObjectURL: (b) => b.text },
    fetch: async (url, { signal } = {}) => {
      requests.push(url);
      if (url.startsWith('https://updates.janus.ing/')) {
        const text = await mirror?.(url, signal);
        return text == null ? { ok: false } : { ok: true, text: async () => text };
      }
      const path = url.includes('/dist/') ? url.split('/dist/')[1].split('?')[0] : '';
      if (path !== 'manifest.json') await githubPart?.(signal, url);
      const source = url.startsWith('https://cdn.jsdelivr.net/') ? cdnServed : served;
      const text = path === 'manifest.json' ? source.manifestText : source.files[path];
      return text == null ? { ok: false } : { ok: true, text: async () => text };
    },
    localStorage: {
      getItem: (k) => (saved.has(k) ? saved.get(k) : null),
      setItem: (k, v) => { writes.push(k); saved.set(k, String(v)); },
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
  ctx.document.head = { appendChild: (el) => { if (el && el.src !== undefined) vm.runInContext(el.src, ctx); } };
  const code = source.replace('__TESS_PUBLIC_KEY__', pub);
  await vm.runInContext(code, ctx);
  return { ran: Array.from(ctx.window.__ran || []), saved, requests, writes };
}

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

console.log('loader mirror tests passed (12 cases)');
