// Breaks the stand-in Spotify on purpose and checks the person can still use it: no blank page, no dead button, no
// stuck overlay. Build first: node tools/build.mjs
// Run: node tools/test-break.mjs   (ONLY='<regex>' runs some cases, SHOTS=<folder> keeps a picture of each failure)
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { findChrome, openBrowser } from './page/browser.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const only = process.env.ONLY && new RegExp(process.env.ONLY, 'i');

// Run and reported, but not counted: Spotify's own page depends on these two calls, so Tess gives up and the loader
// goes back to the last good release; and 500x400 is smaller than the sizes Tess is drawn for (Escape still closes).
const known = {
  'history.listen throws': 'startup stops, the loader rolls back',
  'player events throw': 'startup stops, the loader rolls back',
  'a 500x400 window': 'the player’s Close button sits under the devices button',
};

// Runs before the page's own scripts and damages Spicetify as the page hands it over.
const spicetify = (body) => `(() => { let v; Object.defineProperty(window, 'Spicetify', { configurable: true, enumerable: true,
  get: () => v, set: (S) => { try { (${body})(S); } catch (e) { console.log('fault', e.message); } v = S; } }); })();`;
// Replaces every method of every Spotify service, leaving navigation (History) working.
const services = (fn) => spicetify(`(S) => {
  const swap = (o, seen = new Set()) => { if (!o || seen.has(o)) return; seen.add(o);
    for (const k of Object.keys(o)) { const d = Object.getOwnPropertyDescriptor(o, k); if (d.get) continue;
      if (typeof o[k] === 'function') o[k] = ${fn}; else if (typeof o[k] === 'object') swap(o[k], seen); } };
  for (const k of Object.keys(S.Platform)) { if (k === 'History') continue;
    if (typeof S.Platform[k] === 'function') S.Platform[k] = ${fn}; else swap(S.Platform[k]); }
  swap(S.CosmosAsync); if (S.GraphQL?.Request) S.GraphQL.Request = ${fn};
}`);
const storage = (body) => `(() => { const P = Storage.prototype; (${body})(P); })();`;
const garbage = (value) => `(() => { for (const k of ['tess:settings', 'tess:heroPref', 'tess:libFilter', 'tess:library', 'tess:lyricEdits',
  'tess:lyricSync', 'tess:shelfSort', 'tess:dialItems', 'tess:dialHistory:alex_test', 'tess:listening:alex_test', 'tess:listening-ready',
  'tess:taste:1:alex_test', 'tess:song', 'tess:spot:erased:alex_test']) localStorage.setItem(k, ${JSON.stringify(value)}); })();`;
// Takes parts of Spotify's page away before Tess sees them, and keeps them away.
const without = (selector) => `new MutationObserver(() => document.querySelectorAll(${JSON.stringify(selector)}).forEach((n) => n.remove()))
  .observe(document, { childList: true, subtree: true });`;

const cases = [
  ['control', 'normal', ''],
  // Spotify's services
  ['services reject', 'normal', services(`async () => { throw new Error('nope'); }`)],
  ['services say 429', 'normal', services(`async () => { throw Object.assign(new Error('Too Many Requests'), { status: 429 }); }`)],
  ['services answer null', 'normal', services(`async () => null`)],
  ['services answer {}', 'normal', services(`async () => ({})`)],
  ['services answer {items:null}', 'normal', services(`async () => ({ items: null, data: null, lines: null })`)],
  ['services answer null holes', 'normal', services(`async () => ({ items: [null, {}], data: { me: null }, totalLength: 2, lyrics: { lines: [null] } })`)],
  ['services throw at once', 'normal', services(`() => { throw new Error('nope'); }`)],
  ['services never answer', 'normal', services(`() => new Promise(() => {})`)],
  ['services absent', 'normal', spicetify(`(S) => { for (const k of Object.keys(S.Platform)) if (k !== 'History') delete S.Platform[k];
    for (const k of ['CosmosAsync', 'GraphQL', 'Snackbar', 'Menu', 'Queue', 'LocalStorage', 'PopupModal', 'ContextMenu', 'URI', 'Locale']) delete S[k]; }`)],
  ['player getters throw', 'normal', spicetify(`(S) => { for (const k of Object.keys(S.Player)) if (/^(get|is)/.test(k)) S.Player[k] = () => { throw new Error('no ' + k); }; }`)],
  ['player has no data', 'normal', spicetify(`(S) => { S.Player.data = null; }`)],
  ['song is an empty object', 'normal', spicetify(`(S) => { S.Player.data = { item: {} }; }`)],
  ['song has null fields', 'normal', spicetify(`(S) => { S.Player.data = { item: { uri: 'spotify:track:x', metadata: null, artists: null, album: null, duration: null }, context: { uri: null, metadata: null } }; }`)],
  ['history has no location', 'normal', spicetify(`(S) => { delete S.Platform.History.location; }`)],
  ['history.listen throws', 'normal', spicetify(`(S) => { S.Platform.History.listen = () => { throw new Error('no listen'); }; }`)],
  ['player events throw', 'normal', spicetify(`(S) => { S.Player.addEventListener = () => { throw new Error('no events'); }; }`)],
  ['service events throw', 'normal', spicetify(`(S) => { for (const s of Object.values(S.Platform)) if (s?.getEvents) s.getEvents = () => { throw new Error('no events'); }; }`)],
  ['Menu throws', 'normal', spicetify(`(S) => { S.Menu = { Item: class { constructor() { throw new Error('no menu'); } } }; }`)],
  ['reading Menu throws', 'normal', spicetify(`(S) => { Object.defineProperty(S, 'Menu', { configurable: true, get() { throw new Error('no Menu'); } }); }`)],
  ['reading Menu.Item throws', 'normal', spicetify(`(S) => { S.Menu = { get Item() { throw new Error('no Item'); } }; }`)],
  ...['"2"', '{}'].map((v) => [`the saved lyric offset is ${v}`, 'normal', `localStorage.setItem('tess:lyricSync', JSON.stringify({ 'spotify:track:t1': ${v} }));`, 'keep=1']),
  // offline
  ['offline', 'normal', `Object.defineProperty(navigator, 'onLine', { get: () => false }); window.fetch = () => Promise.reject(new TypeError('Failed to fetch'));`],
  // storage
  ['storage full', 'normal', storage(`(P) => { P.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; }`)],
  ['storage throws', 'normal', storage(`(P) => { P.setItem = P.getItem = P.removeItem = () => { throw new DOMException('no', 'SecurityError'); }; }`)],
  ['storage absent', 'normal', `Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('no', 'SecurityError'); } });`],
  ...['{{{', 'null', '0', '"text"', '[]', '{}', '[null]', '{"a":null}', '{"items":null,"days":null,"plays":null}'].map((v) => [`saved records are ${v}`, 'normal', garbage(v), 'keep=1']),
  ['settings have odd values', 'normal', `localStorage.setItem('tess:settings', JSON.stringify({ npStyle: 'gone', coverVideo: 'yes', channel: 7, circadian: null }));`, 'keep=1'],
  // Spotify's page
  ...['#global-nav-bar', '.Root__right-sidebar', '#Desktop_LeftSidebar_Id', '#main-view', '.main-view-container',
    '[data-testid="now-playing-widget-v2"]', '[data-testid="now-playing-bar"] button', '.main-topBar-container',
    '[data-testid="user-widget-link"]', '.Root__right-sidebar-peek'].map((s) => [`page without ${s}`, 'normal', without(s)]),
  ['page without test ids', 'normal', `new MutationObserver(() => document.querySelectorAll('[data-testid]:not([data-testid="now-playing-bar"])')
    .forEach((n) => n.removeAttribute('data-testid'))).observe(document, { childList: true, subtree: true });`],
  ['no player bar at all', 'normal', without('[data-testid="now-playing-bar"]')],
  // the browser underneath
  ['canvas gives nothing', 'normal', `HTMLCanvasElement.prototype.getContext = () => null;`],
  ['canvas throws', 'normal', `HTMLCanvasElement.prototype.getContext = () => { throw new Error('no canvas'); };`],
  ['pictures cannot be read', 'normal', `CanvasRenderingContext2D.prototype.getImageData = () => { throw new DOMException('tainted', 'SecurityError'); };`],
  ['pictures never load', 'normal', `Object.defineProperty(HTMLImageElement.prototype, 'src', { set() { setTimeout(() => this.dispatchEvent(new Event('error')), 0); }, get: () => '' });`],
  // nothing to show
  ['nothing playing', 'nothing-playing', ''],
  ['empty library', 'empty-library-both', ''],
  ['welcome, nothing playing, empty library', 'welcome', services(`async () => ({ items: [], totalLength: 0 })`)],
  ['welcome, services reject', 'welcome', services(`async () => { throw new Error('nope'); }`)],
  ['welcome, storage throws', 'welcome', storage(`(P) => { P.setItem = P.getItem = () => { throw new DOMException('no', 'SecurityError'); }; }`)],
  ['DJ with nothing lined up', 'dj-empty', ''],
  ['DJ, services reject', 'dj-queue', services(`async () => { throw new Error('nope'); }`)],
  ['no queue', 'no-queue', ''],
  ['no lyrics', 'lyrics-none', ''],
  ['lyrics never answer', 'lyrics-hang', ''],
  ['lyrics fail', 'lyrics-reject', ''],
];
cases.find((c) => c[0].startsWith('welcome, nothing'))[2] = services(`async () => ({ items: [], totalLength: 0 })`);

// What a person would find. Every click is a real one at the button's own place, so a sheet left on top is noticed.
async function use(page) {
  const problems = [];
  const clickOn = async (selector, what) => {
    const at = await page.run(`(() => {
      const n = document.querySelector(${JSON.stringify(selector)});
      if (!n || !n.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return { why: 'is not on screen' };
      const r = n.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      const top = document.elementFromPoint(x, y);
      if (!(top && (n === top || n.contains(top)))) return { why: 'is covered by ' + (top ? top.tagName + '#' + top.id + '.' + top.className : 'nothing') };
      return { x, y };
    })()`);
    if (at.why) { problems.push(`${what} ${at.why}`); return false; }
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    return true;
  };
  if (await page.run('!!document.querySelector("#tess-welcome")')) {
    await wait(500);
    await clickOn('#tess-welcome .ob-skip', 'the welcome’s Skip');
    if (!await page.until('!document.querySelector("#tess-welcome")', 3000)) problems.push('the welcome stays up');
  }
  const bar = await page.run('!!document.querySelector("#tess-bar")?.checkVisibility()');
  const view = await page.run(`(() => {
    const m = document.querySelector('#main-view') || document.querySelector('.Root');
    if (!m) return 'no page';
    const r = m.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height, innerHeight) / 3);
    if (!m.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return 'the page is invisible';
    return top && (m.contains(top) || top.contains(m) || top.closest('.Root')) ? '' : 'the page is covered by ' + (top ? top.tagName + '#' + top.id : 'nothing');
  })()`);
  if (view) problems.push(view);
  if (!bar) {
    // Tess may stand aside, but then Spotify's own bar has to be there to use
    const stock = await page.run(`(() => { const a = document.querySelector('[data-testid="now-playing-bar"]'); if (!a) return 'absent';
      const s = getComputedStyle(a); return s.opacity === '0' || s.pointerEvents === 'none' ? 'hidden' : ''; })()`);
    if (stock === 'hidden') problems.push('no Tess bar and Spotify’s own bar is hidden');
    return problems;
  }
  const paused = () => page.run('__fake.state.paused');
  const was = await paused();
  if (await clickOn('#tess-bar .tb-play', 'Play') && await paused() === was) problems.push('Play does nothing');
  const stopped = await page.run('!window.Spicetify?.Player?.data?.item');
  if (await clickOn('#tess-bar .tb-art', 'the cover')) {
    if (!await page.until('document.querySelector("#tess-np")?.classList.contains("open")', 3000)) {
      if (!stopped) problems.push('the cover does not open the player');
    } else {
      await wait(900);
      for (const [button, mode] of [['.tn-q', 'mode-queue'], ['.tn-lyr', 'mode-lyrics']]) {
        if (await page.run(`!!document.querySelector('#tess-np ${button}')?.checkVisibility()`)
          && await clickOn(`#tess-np ${button}`, button)) await wait(700);
      }
      if (await clickOn('#tess-np .tn-close', 'Close')) {
        if (!await page.until('!document.querySelector("#tess-np").classList.contains("open")', 3000)) problems.push('the player does not close');
        await wait(900);
      }
    }
  }
  const after = await paused();
  if (await clickOn('#tess-bar .tb-play', 'Play after closing the player') && await paused() === after) problems.push('Play does nothing after the player');
  return problems;
}

const chrome = findChrome();
// One page at a time: mouse input to pages open side by side gets lost.
test('a broken Spotify stays usable', async (t) => {
  assert.ok(chrome, 'Chrome is installed');
  const browser = await openBrowser(chrome);
  t.after(() => browser.close());
  for (const [name, scenario, first, query] of cases.filter(([name]) => !only || only.test(name))) await t.test(name, { todo: known[name] }, async (t) => {
    const page = await browser.open(scenario, { first, query });
    try {
      const barLess = name === 'no player bar at all';
      const ready = await page.until('window.__tessReady', barLess ? 45000 : 14000);
      await wait(300);
      const problems = await use(page);
      if (!ready) problems.unshift('Tess never reported ready (the loader would call this release bad)');
      if (page.errors.length) t.diagnostic(`errors: ${[...new Set(page.errors.map((e) => e.split('\n').slice(0, 3).join(' | ')))].slice(0, 4).join(' || ')}`);
      if (problems.length && process.env.SHOTS) writeFileSync(join(process.env.SHOTS, `${name.replace(/\W+/g, '-')}.png`), await page.screenshot());
      assert.ok(!problems.length, problems.join('; '));
    } finally { page.close(); }
  });
  const open = async (first = '', query) => {
    const page = await browser.open('normal', { first, query });
    assert.ok(await page.until('window.__tessReady', 14000), `Tess starts: ${page.errors.join(' ')}`);
    return page;
  };
  const extras = {
    ...Object.fromEntries([[800, 600], [500, 400]].map(([width, height]) => [`a ${width}x${height} window`, async () => {
      const page = await open();
      try {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await wait(600);
        assert.equal((await use(page)).join('; '), '');
      } finally { page.close(); }
    }])),
    'a bad lyric offset leaves the good ones': async () => {
      const page = await open(`localStorage.setItem('tess:lyricSync', JSON.stringify({ 'spotify:track:t1': 1.5, 'spotify:track:t2': '2' }));`, 'keep=1');
      try {
        const label = () => page.run(`document.querySelector('#tess-np .tn-sync-now').textContent`);
        await page.run(`document.querySelector('#tess-bar .tb-art').click()`);
        await wait(900);
        assert.equal(await label(), '+1.5s');
        await page.run(`__fake.setTrack({ ...__fake.tracks.t2 })`);
        await wait(900);
        assert.equal(await label(), 'In sync');
        assert.deepEqual(page.errors, []);
      } finally { page.close(); }
    },
    // what the loader does with a release that never reports ready, before running the last good one
    'unloading leaves Spotify’s own bar': async () => {
      const page = await open();
      try {
        await page.run('window.__tess.dispose()');
        await wait(2000);
        const left = await page.run(`[...document.querySelectorAll('[id^="tess-"]')].filter((n) => n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && n.getBoundingClientRect().width > 0).map((n) => n.id)`);
        assert.deepEqual(left, [], 'nothing of Tess stays on screen');
        assert.equal(await page.run(`getComputedStyle(document.querySelector('[data-testid="now-playing-bar"]')).opacity`), '1');
        assert.deepEqual(page.errors, []);
      } finally { page.close(); }
    },
    'a long session with hiding and showing does not pile up': async () => {
      const page = await open(`window.__timers = new Set(); const si = setInterval, ci = clearInterval;
        window.setInterval = (...a) => { const id = si(...a); __timers.add(id); return id; };
        window.clearInterval = (id) => { __timers.delete(id); ci(id); };
        window.__hidden = false; Object.defineProperty(document, 'hidden', { get: () => window.__hidden });`);
      try {
        const rounds = (n) => page.run(`(async () => {
          const rest = (ms) => new Promise((r) => setTimeout(r, ms));
          for (let i = 0; i < ${n}; i++) {
            __fake.setTrack({ ...__fake.tracks[['t1', 't2', 't3'][i % 3]] });
            document.querySelector('#tess-bar .tb-art').click(); await rest(120);
            document.querySelector('#tess-np .tn-q').click(); await rest(120);
            document.querySelector('#tess-np .tn-close').click();
            Spicetify.Platform.History.push(i % 2 ? '/' : '/playlist/pl1');
            window.__hidden = true; document.dispatchEvent(new Event('visibilitychange'));
            __fake.setTrack({ ...__fake.tracks.t2 }); await rest(60);
            window.__hidden = false; document.dispatchEvent(new Event('visibilitychange')); await rest(120);
          }
          Spicetify.Platform.History.push('/'); await rest(2000);
          return { nodes: document.getElementsByTagName('*').length, timers: __timers.size, history: __fake.state.historyListeners.size,
            player: Object.values(Spicetify.Player.eventListeners).reduce((n, a) => n + a.length, 0) };
        })()`);
        const early = await rounds(6), late = await rounds(30);
        t.diagnostic(`after 6 rounds ${JSON.stringify(early)}, after 36 ${JSON.stringify(late)}`);
        for (const key of ['timers', 'history', 'player']) assert.ok(late[key] <= early[key] + 1, `${key} grew from ${early[key]} to ${late[key]}`);
        assert.ok(late.nodes < early.nodes * 1.15, `the page grew from ${early.nodes} to ${late.nodes} elements`);
        assert.equal((await use(page)).join('; '), '');
        assert.deepEqual(page.errors, []);
      } finally { page.close(); }
    },
  };
  for (const [name, run] of Object.entries(extras)) if (!only || only.test(name)) await t.test(name, { todo: known[name] }, run);
});
