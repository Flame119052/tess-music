// The loader's instant-open shell (#58), in a fake Spotify: it paints from the localStorage snapshot before
// any fetch resolves, a forged snapshot can only ever become text (never elements), snapshots are saved
// validated and capped, the shell fades when the real theme is ready and is hard-removed at the 20 s deadline,
// and it stays away entirely when Tess is turned off. Run: node tools/test-shell.mjs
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

// ---- a tiny fake DOM: elements, classes, text, tree search. Text set via textContent never becomes elements.
class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.style = {};
    this._text = '';
    this.attrs = {};
    this.id = '';
    this.className = '';
    this.dataset = {};
    const set = new Set();
    this._set = set;
    this.classList = {
      add: (...cs) => cs.forEach((c) => set.add(c)),
      remove: (...cs) => cs.forEach((c) => set.delete(c)),
      contains: (c) => set.has(c),
      toggle: (c, force) => { const on = force === undefined ? !set.has(c) : !!force; on ? set.add(c) : set.delete(c); return on; },
    };
  }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this._text = String(v); for (const c of this.children) c.parentElement = null; this.children = []; }
  appendChild(c) { if (c.parentElement) c.remove(); c.parentElement = this; this.children.push(c); return c; }
  remove() {
    if (this.parentElement) { const i = this.parentElement.children.indexOf(this); if (i >= 0) this.parentElement.children.splice(i, 1); this.parentElement = null; }
  }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
}
const walk = (el, out = []) => { out.push(el); for (const c of el.children) walk(c, out); return out; };
const byId = (doc, id) => walk(doc.documentElement).find((e) => e.id === id) || null;
const byClass = (root, cls) => walk(root).filter((e) => e._set.has(cls) || String(e.className).split(/\s+/).includes(cls));
const one = (root, cls) => byClass(root, cls)[0] || null;

function makeDocument() {
  const documentElement = new El('html');
  const head = new El('head');
  const body = new El('body');
  documentElement.appendChild(head);
  documentElement.appendChild(body);
  const listeners = new Map();
  const sentry = new El('aside');
  const doc = {
    documentElement, head, body, hidden: false, _listeners: listeners, _ctx: null,
    createElement: (t) => new El(t),
    getElementById: (id) => byId(doc, id),
    querySelector: (sel) => (String(sel).includes('now-playing-bar') ? sentry : null),
    querySelectorAll: () => [],
    addEventListener: (type, fn) => { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    removeEventListener: (type, fn) => { const a = listeners.get(type) || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); },
  };
  // the loader's script tag runs the signed bundle; in the test the "blob" is the script text
  head.appendChild = (el) => { const r = El.prototype.appendChild.call(head, el); if (el.tagName === 'SCRIPT' && el.src) vm.runInContext(el.src, doc._ctx); return r; };
  return doc;
}

// ---- controllable timers: the deadline test advances a virtual clock, everything else flushes real async work
function fakeTimers() {
  let now = 0, seq = 1;
  const timers = new Map();
  const flush = async () => { for (let i = 0; i < 40; i++) { for (let j = 0; j < 10; j++) await null; await new Promise((r) => setImmediate(r)); } };
  return {
    setTimeout: (fn, ms) => { const id = seq++; timers.set(id, { fn, at: now + Math.max(0, Number(ms) || 0) }); return id; },
    clearTimeout: (id) => timers.delete(id),
    flush,
    advance: async (ms) => {
      const target = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of timers) if (t.at <= target && (!next || t.at < next.t.at)) next = { id, t };
        if (!next) break;
        timers.delete(next.id); now = next.t.at; next.t.fn(); await flush();
      }
      now = target; await flush();
    },
  };
}

const pendingFetch = () => new Promise(() => {}); // the network has not answered yet: the shell must already be up

function makeCtx({ store = {}, fetchImpl = pendingFetch, hidden = false } = {}) {
  const timers = fakeTimers();
  const saved = new Map(Object.entries(store).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const doc = makeDocument();
  doc.hidden = hidden;
  const ctx = {
    console,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
    atob, btoa, crypto: webcrypto, TextEncoder, Uint8Array,
    Blob: class { constructor(parts) { this.text = parts.join(''); } },
    URL: { createObjectURL: (b) => b.text },
    fetch: fetchImpl,
    localStorage: { getItem: (k) => (saved.has(k) ? saved.get(k) : null), setItem: (k, v) => saved.set(k, String(v)), removeItem: (k) => saved.delete(k) },
    document: doc,
    Spicetify: { Player: { data: {} } },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  doc._ctx = vm.createContext(ctx);
  vm.runInContext(source.replace('__TESS_PUBLIC_KEY__', pub), doc._ctx);
  return { ctx, timers, saved, doc };
}

const SNAP = {
  v: 1, savedAt: Date.now(),
  colors: [[200, 40, 40], [40, 200, 40], [40, 40, 200], [200, 200, 40]],
  track: { title: 'Last Song', sub: 'The Artist — Album', art: 'https://i.scdn.co/image/abc123', prog: 0.35 },
  name: 'Krish', home: true, sideW: 300,
  lib: [
    { name: 'Liked Songs', sub: 'Playlist · You', art: 'https://i.scdn.co/image/lib1', group: 'Pinned', round: false },
    { name: 'Daily Mix', sub: 'Made by Spotify', art: 'https://i.scdn.co/image/lib2', group: 'Today', round: false },
  ],
};
const snapStore = (snap = SNAP) => ({ 'tess:shell': JSON.stringify(snap) });
const GREETING_ONLY = /^(Good night|Good morning|Good afternoon|Good evening)$/;

// 1. the shell is up synchronously, before the fetch answers, showing the snapshot: aurora, greeting, library, bar
{
  const { doc } = makeCtx({ store: snapStore() });
  const shell = byId(doc, 'tess-shell');
  assert.ok(shell, 'shell paints before any fetch resolves');
  assert.equal(walk(doc.documentElement).filter((e) => e.id === 'tess-shell').length, 1, 'exactly one shell');
  const aurora = one(shell, 'tsh-aurora');
  assert.match(aurora.style.backgroundImage, /rgba\(200,40,40,0\.9\)/, 'aurora uses the last song’s colours');
  const greet = one(shell, 'tsh-greet');
  assert.match(greet.textContent, /^Good (night|morning|afternoon|evening), Krish$/, 'greeting carries the saved name');
  assert.equal(one(shell, 'tsh-btitle').textContent, 'Last Song', 'bar shows the last track title');
  assert.equal(one(shell, 'tsh-bsub').textContent, 'The Artist — Album', 'bar shows the last track subtitle');
  assert.equal(one(shell, 'tsh-prog').children[0].style.width, '35%', 'bar progress comes from the snapshot');
  assert.deepEqual(byClass(shell, 'tsh-title').map((e) => e.textContent), ['Liked Songs', 'Daily Mix'], 'sidebar shows the last library rows');
  assert.deepEqual(byClass(shell, 'tsh-group').map((e) => e.textContent), ['Pinned', 'Today'], 'library groups are kept');
  assert.equal(shell.getAttribute('aria-hidden'), 'true', 'shell is hidden from assistive tech (it is a picture, not the app)');
  assert.equal(byClass(shell, 'tsh-side').length, 1, 'sidebar carries its layout class');
  assert.equal(byClass(shell, 'tsh-main').length, 1, 'main panel carries its layout class');
  assert.equal(byClass(shell, 'tsh-play').length, 1, 'play button carries its class');
}

// 2. a forged snapshot can inject nothing: every forged string lands as text, invalid URLs and colours are dropped
{
  const forged = {
    v: 1, savedAt: Date.now(),
    colors: [['x"),url(javascript:alert(1))', 0, 0], [1, 2, 3]],
    track: { title: '<img src=x onerror=alert(1)>', sub: '</div><script>alert(2)</script>', art: 'https://evil.example/a.jpg" onerror="alert(3)', prog: 'x' },
    name: '<script>alert(4)</script>', home: true,
    lib: [{ name: '<svg onload=alert(5)>', sub: '<b>bold</b>', art: 'javascript:alert(6)', group: '<i>g</i>' }],
  };
  const { doc } = makeCtx({ store: snapStore(forged) });
  const shell = byId(doc, 'tess-shell');
  assert.ok(shell, 'shell still paints from a forged snapshot (as inert text)');
  const all = walk(doc.documentElement);
  for (const tag of ['SCRIPT', 'IMG', 'SVG', 'B']) assert.ok(!all.some((e) => e.tagName === tag), `no ${tag} element was forged into the page`);
  assert.ok(!all.some((e) => Object.keys(e.attrs).some((k) => k.startsWith('on'))), 'no event-handler attributes anywhere');
  assert.ok(!all.some((e) => /onerror|javascript:/.test(String(e.style.backgroundImage || ''))), 'no forged URL reached a style');
  const title = one(shell, 'tsh-btitle');
  assert.equal(title.textContent, '<img src=x onerror=alert(1)>', 'forged title is shown as literal text');
  assert.equal(title.children.length, 0, 'forged title has no child elements');
  assert.equal(one(shell, 'tsh-bsub').textContent, '</div><script>alert(2)</script>', 'forged subtitle is literal text');
  assert.match(one(shell, 'tsh-greet').textContent, /<script>alert\(4\)<\/script>$/, 'forged name is literal text');
  assert.equal(one(shell, 'tsh-title').textContent, '<svg onload=alert(5)>', 'forged library name is literal text');
  assert.ok(!one(shell, 'tsh-bart').style.backgroundImage, 'a quote-bearing artwork URL is dropped');
  assert.match(one(shell, 'tsh-aurora').style.backgroundImage, /rgba\(1,2,3,0\.9\)/, 'only the valid colour survives');
}

// 3. save/read round trip: values are validated and clamped on the way in, unchanged saves do not rewrite storage
{
  const { ctx, saved } = makeCtx();
  ctx.__tessShell.save({
    colors: [[999, -5, 12.6], ['no', 0, 0], [10, 20, 30]],
    track: { title: '<b>Hi</b>', sub: 'A & B', art: 'http://insecure.example/x.jpg', prog: 2 },
    name: '  Ada  Lovelace ', home: true, sideW: 9999,
    lib: [{ name: '<script>x</script>', sub: 'S', art: 'https://i.scdn.co/image/ok', group: 'Today' }, { name: '' }, 'junk'],
  });
  const stored = JSON.parse(saved.get('tess:shell'));
  assert.deepEqual(stored.colors, [[255, 0, 13], [10, 20, 30]], 'colours are clamped to 0–255 and bad ones dropped');
  assert.equal(stored.track.title, '<b>Hi</b>', 'title kept as display text');
  assert.equal(stored.track.art, '', 'a non-https artwork URL is dropped');
  assert.equal(stored.track.prog, 1, 'progress is clamped to 1');
  assert.equal(stored.name, 'Ada', 'only the first name is kept');
  assert.equal(stored.sideW, 300, 'an out-of-range sidebar width falls back to the default');
  assert.deepEqual(stored.lib.map((i) => i.name), ['<script>x</script>'], 'empty and junk library rows are dropped');
  const before = saved.get('tess:shell');
  ctx.__tessShell.save({ colors: [[999, -5, 12.6], ['no', 0, 0], [10, 20, 30]], track: { title: '<b>Hi</b>', sub: 'A & B', art: 'http://insecure.example/x.jpg', prog: 2 }, name: '  Ada  Lovelace ', home: true, sideW: 9999, lib: [{ name: '<script>x</script>', sub: 'S', art: 'https://i.scdn.co/image/ok', group: 'Today' }] });
  assert.equal(saved.get('tess:shell'), before, 'saving the same snapshot again does not rewrite storage');
  assert.doesNotThrow(() => ctx.__tessShell.save({ track: 'a string', lib: 'nope', colors: 'red' }), 'junk partials never throw');
  assert.equal(JSON.parse(saved.get('tess:shell')).track.title, '<b>Hi</b>', 'a junk partial cannot wipe the saved track');
  // and the next launch paints it, still as text
  const next = makeCtx({ store: { 'tess:shell': before } });
  const shell = byId(next.doc, 'tess-shell');
  assert.equal(one(shell, 'tsh-btitle').textContent, '<b>Hi</b>', 'saved title paints as text next launch');
  assert.ok(!walk(next.doc.documentElement).some((e) => e.tagName === 'B'), 'saved markup never becomes an element');
  assert.match(one(shell, 'tsh-greet').textContent, /, Ada$/, 'saved name paints in the greeting');
}

// 4. removed on ready: a signed release that reports ready fades the shell out over the real theme
{
  const js = 'window.__tessReady = true;';
  const css = '/* ready */';
  const env = { version: 'v9', js: 'theme.js', css: 'user.css', jsSha: await sha(js), cssSha: await sha(css), rev: 9 };
  const manifest = { ...env, channel: 'stable', sig: { js: await sig(js), css: await sig(css), envelope: await sig(JSON.stringify(env)) } };
  const files = { 'theme.js': js, 'user.css': css, 'manifest.json': JSON.stringify(manifest) };
  const fetchImpl = async (url) => { const p = url.includes('/dist/') ? url.split('/dist/')[1].split('?')[0] : ''; return files[p] == null ? { ok: false } : { ok: true, text: async () => files[p] }; };
  const { ctx, doc, timers, saved } = makeCtx({ store: snapStore(), fetchImpl });
  for (let i = 0; i < 20 && !ctx.__tessReady; i++) await timers.flush();
  assert.equal(ctx.__tessReady, true, 'the signed release ran and reported ready');
  const shell = byId(doc, 'tess-shell');
  assert.ok(shell, 'shell is fading out, not yet removed');
  assert.ok(shell._set.has('tsh-gone') && shell.style.opacity === '0', 'ready starts the fade');
  await timers.advance(300);
  assert.equal(byId(doc, 'tess-shell'), null, 'shell is removed after the fade');
  assert.equal(ctx.__tessShell.shown(), false, 'the API reports the shell gone');
  assert.ok(saved.has('tess:good'), 'the loader still remembers the good release');
}

// 5. removed on the hard deadline even when nothing ever becomes ready
{
  const { ctx, doc, timers } = makeCtx({ store: snapStore() });
  assert.ok(byId(doc, 'tess-shell'), 'shell is up while the network hangs');
  await timers.advance(19999);
  assert.ok(byId(doc, 'tess-shell'), 'shell is still up just before the deadline');
  await timers.advance(1);
  assert.equal(byId(doc, 'tess-shell'), null, 'shell is removed at the 20 s deadline');
  assert.equal(byId(doc, 'tess-shell-css'), null, 'shell styles are removed with it');
  assert.equal(ctx.__tessShell.shown(), false, 'the API reports the shell gone');
  await timers.advance(60000);
  assert.equal(byId(doc, 'tess-shell'), null, 'nothing brings it back afterwards');
}

// 6. Tess turned off: no shell, and no snapshot writes either
for (const off of [{ 'tess:settings': { enabled: false } }, { 'tess:off': '1' }]) {
  const { ctx, doc, saved } = makeCtx({ store: { ...snapStore(), ...off } });
  assert.equal(byId(doc, 'tess-shell'), null, 'no shell when Tess is off');
  ctx.__tessShell.save({ track: { title: 'Should Not Save', sub: '', art: '', prog: 0 } });
  assert.equal(JSON.parse(saved.get('tess:shell')).track.title, 'Last Song', 'no snapshot is written while Tess is off');
}

// 7. no (or unusable) snapshot: the skeleton still paints, with defaults and no stale words
for (const [label, store] of [
  ['first ever run', {}],
  ['malformed JSON', { 'tess:shell': '{not json' }],
  ['wrong version', snapStore({ ...SNAP, v: 2 })],
  ['expired snapshot', snapStore({ ...SNAP, savedAt: Date.now() - 31 * 864e5 })],
]) {
  const { doc } = makeCtx({ store });
  const shell = byId(doc, 'tess-shell');
  assert.ok(shell, `${label}: shell still paints`);
  assert.match(one(shell, 'tsh-greet').textContent, GREETING_ONLY, `${label}: greeting has no saved name`);
  assert.ok(byClass(shell, 'tsh-skel-row').length >= 5, `${label}: sidebar falls back to skeleton rows`);
  assert.equal(one(shell, 'tsh-btitle'), null, `${label}: no stale track title`);
  assert.match(one(shell, 'tsh-aurora').style.backgroundImage, /rgba\(40,50,90,0\.9\)/, `${label}: default aurora colours`);
}

// 8. while the window is hidden the shell is display:none, and its listener goes away with it
{
  const { doc, timers } = makeCtx({ store: snapStore(), hidden: true });
  const shell = byId(doc, 'tess-shell');
  assert.ok(shell._set.has('tsh-hidden'), 'hidden window: shell starts hidden');
  doc.hidden = false;
  for (const fn of [...(doc._listeners.get('visibilitychange') || [])]) fn();
  assert.ok(!shell._set.has('tsh-hidden'), 'window shown again: shell comes back');
  await timers.advance(20000);
  assert.equal((doc._listeners.get('visibilitychange') || []).length, 0, 'the visibility listener is removed at handover/deadline');
}

// 9. window tint turned off: the shell's aurora stays dark like the real ambient does
{
  const { doc } = makeCtx({ store: { ...snapStore(), 'tess:settings': { tintWindow: false } } });
  const shell = byId(doc, 'tess-shell');
  assert.ok(shell, 'shell still paints with tint off');
  assert.ok(!one(shell, 'tsh-aurora').style.backgroundImage.includes('200,40,40'), 'tint off: last-song colours are not used');
}

console.log('shell tests passed (paint, forged snapshot, save/read, ready fade, 20s deadline, off, skeleton fallback, hidden, tint off)');
