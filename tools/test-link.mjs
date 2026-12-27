// Every function in theme/Tess/src/link.js must have a defined answer when Spotify is normal, late,
// missing, or throwing, and must never throw into Tess (#247).
// Run: node tools/test-link.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const LINK_PATH = new URL('../theme/Tess/src/link.js', import.meta.url);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const plain = (v) => JSON.parse(JSON.stringify(v));

function loadLink(env = {}) {
  assert.ok(existsSync(LINK_PATH), 'theme/Tess/src/link.js exists');
  const code = readFileSync(LINK_PATH, 'utf8');
  const timers = new Set();
  const clearAll = () => {
    for (const id of timers) { clearInterval(id); clearTimeout(id); }
    timers.clear();
  };
  const ctx = vm.createContext({
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    Symbol,
    Promise,
    Error,
    TypeError,
    URL,
    URLSearchParams,
    queueMicrotask,
    setTimeout: (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: (fn, ms) => { const id = setInterval(fn, ms); timers.add(id); return id; },
    clearInterval: (id) => { timers.delete(id); clearInterval(id); },
    navigator: env.navigator ?? {},
    document: env.document ?? { querySelector: () => null, body: null },
    fetch: env.fetch,
    Spicetify: env.Spicetify,
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInContext(code, ctx);
  assert.ok(ctx.TessLink, 'window.TessLink is exposed');
  return {
    ctx,
    link: ctx.TessLink,
    close: () => {
      try { ctx.TessLink?.dispose?.(); } catch {}
      clearAll();
    },
  };
}

function makeFakeSpicetify(opts = {}) {
  const calls = [];
  const state = {
    item: opts.noSong ? null : {
      uri: 'spotify:track:t1',
      name: 'Midnight',
      duration: { milliseconds: 200000 },
      artists: [{ name: 'Artist', uri: 'spotify:artist:a1' }],
      metadata: { title: 'Midnight', 'collection.in_collection': 'true' },
    },
    context: opts.noSong ? null : { uri: 'spotify:playlist:pl1' },
    isPaused: false,
    progress: 42000,
    duration: 200000,
    volume: 0.65,
    shuffle: true,
    repeat: 1,
    pathname: '/playlist/pl1',
  };
  const listeners = {};
  const historyListeners = new Set();
  const libListeners = new Map();
  const rootListeners = new Map();
  const menuItems = [];

  const Player = {
    eventListeners: listeners,
    get data() { return state.item || state.context ? { item: state.item, context: state.context } : null; },
    addEventListener(type, cb) { (listeners[type] ||= []).push(cb); },
    removeEventListener(type, cb) {
      const list = listeners[type];
      if (!list) return;
      const i = list.indexOf(cb);
      if (i >= 0) list.splice(i, 1);
    },
    dispatch(type, data) {
      for (const cb of (listeners[type] || []).slice()) cb({ type, data });
    },
    // Mimic Spicetify's real bug when no song is loaded: isPlaying() === true, getProgress() === Date.now()
    isPlaying() { return opts.spicetifyEmptyBug ? true : !state.isPaused; },
    getProgress() { return opts.spicetifyEmptyBug ? Date.now() : state.progress; },
    getDuration() { return opts.spicetifyEmptyBug ? 0 : state.duration; },
    getVolume() { return state.volume; },
    setVolume(v) { state.volume = v; calls.push(['setVolume', v]); },
    getShuffle() { return state.shuffle; },
    toggleShuffle() { state.shuffle = !state.shuffle; calls.push(['toggleShuffle', state.shuffle]); },
    getRepeat() { return state.repeat; },
    toggleRepeat() { state.repeat = (state.repeat + 1) % 3; calls.push(['toggleRepeat', state.repeat]); },
    getHeart() { return state.item?.metadata?.['collection.in_collection'] === 'true'; },
    play() { state.isPaused = false; calls.push(['play']); },
    pause() { state.isPaused = true; calls.push(['pause']); },
    togglePlay() { state.isPaused = !state.isPaused; calls.push(['togglePlay']); },
    next() { calls.push(['next']); },
    back() { calls.push(['back']); },
    seek(ms) { state.progress = ms; calls.push(['seek', ms]); },
    async playUri(uri, ctx, options) { calls.push(['playUri', uri, ctx, options]); },
    origin: {
      _state: {
        get item() { return state.item; },
        get isPaused() { return state.isPaused; },
        get duration() { return state.duration; },
        get positionAsOfTimestamp() { return state.progress; },
        get timestamp() { return Date.now(); },
      },
    },
  };

  const History = {
    location: { get pathname() { return state.pathname; } },
    push(to, ...rest) { state.pathname = typeof to === 'string' ? to : to?.pathname || '/'; calls.push(['push', to, rest]); for (const fn of historyListeners) fn(); },
    goBack() { calls.push(['goBack']); },
    listen(fn) { historyListeners.add(fn); return () => historyListeners.delete(fn); },
  };

  const Platform = {
    History,
    PlayerAPI: {
      getState: () => ({ previousItems: [{ uri: 'spotify:track:p1' }], nextItems: [{ uri: 'spotify:track:n1' }] }),
      play: async (args, ctx, options) => { calls.push(['PlayerAPI.play', args, ctx, options]); },
    },
    PlaybackAPI: { _volume: 0.65, setVolume: (v) => { state.volume = v; } },
    LibraryAPI: {
      getContents: async (o) => ({ items: [{ uri: 'spotify:playlist:pl1', name: 'One' }], totalLength: 1, opts: o }),
      getTracks: async (o) => ({ items: [{ uri: 'spotify:track:t1', name: 'Midnight' }], totalLength: 1, opts: o }),
      add: async (o) => { calls.push(['LibraryAPI.add', o]); },
      getEvents: () => ({
        addListener(n, fn) { (libListeners.get(n) || libListeners.set(n, []).get(n)).push(fn); },
        removeListener(n, fn) { const a = libListeners.get(n); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
      }),
    },
    RootlistAPI: {
      getContents: async () => ({ items: [{ uri: 'spotify:playlist:r1', name: 'Root' }] }),
      getEvents: () => ({
        addListener(n, fn) { (rootListeners.get(n) || rootListeners.set(n, []).get(n)).push(fn); },
        removeListener(n, fn) { const a = rootListeners.get(n); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
      }),
    },
    RecentlyPlayedAPI: { getContexts: async () => [{ uri: 'spotify:playlist:pl1', name: 'One' }] },
    PlaylistAPI: { getContents: async (uri, o) => ({ items: [{ uri: 'spotify:track:t1', from: uri }], totalLength: 1, opts: o }) },
    UserAPI: { getUser: async () => ({ displayName: 'Alex Test', username: 'alex_test' }) },
    ClipboardAPI: { copy: (t) => { calls.push(['clipboard', t]); } },
  };

  class MenuItem {
    constructor(label, isEnabled, onClick) { this.label = label; this.isEnabled = isEnabled; this.onClick = onClick; }
    register() { menuItems.push(this); calls.push(['menu.register', this.label]); }
    deregister() { const i = menuItems.indexOf(this); if (i >= 0) menuItems.splice(i, 1); calls.push(['menu.deregister', this.label]); }
  }

  const Spicetify = {
    Player,
    Platform,
    Queue: { nextTracks: [{ contextTrack: { metadata: { title: 'Next' } } }] },
    addToQueue: async (uris) => { calls.push(['addToQueue', uris]); },
    CosmosAsync: { get: async (url) => ({ url, ok: true }) },
    GraphQL: {
      Definitions: { canvas: { name: 'canvas', sha256Hash: 'a'.repeat(64) } },
      Request: async (def, vars) => ({ data: { def: def?.name, vars } }),
    },
    URI: { fromString: (u) => ({ toURLPath: () => '/' + u.split(':').slice(1).join('/') }) },
    showNotification: (msg, isError, ms) => { calls.push(['notify', msg, isError, ms]); },
    Menu: { Item: MenuItem },
  };

  return { Spicetify, state, calls, menuItems, libListeners, rootListeners };
}

function makeThrowingSpicetify() {
  const boom = () => { throw new Error('Spotify changed'); };
  const rejectBoom = async () => { throw new Error('Spotify rejected'); };
  return {
    Player: {
      get data() { boom(); },
      addEventListener: boom,
      removeEventListener: boom,
      isPlaying: boom,
      getProgress: boom,
      getDuration: boom,
      getVolume: boom,
      setVolume: boom,
      getShuffle: boom,
      toggleShuffle: boom,
      getRepeat: boom,
      toggleRepeat: boom,
      getHeart: boom,
      play: boom,
      pause: boom,
      togglePlay: boom,
      next: boom,
      back: boom,
      seek: boom,
      playUri: rejectBoom,
    },
    Platform: {
      History: {
        get location() { boom(); },
        push: boom,
        goBack: boom,
        listen: boom,
      },
      PlayerAPI: { getState: boom, play: rejectBoom },
      PlaybackAPI: { get _volume() { boom(); }, setVolume: boom },
      LibraryAPI: { getContents: rejectBoom, getTracks: rejectBoom, add: rejectBoom, getEvents: boom },
      RootlistAPI: { getContents: rejectBoom, getEvents: boom },
      RecentlyPlayedAPI: { getContexts: rejectBoom },
      PlaylistAPI: { getContents: rejectBoom },
      UserAPI: { getUser: rejectBoom },
      ClipboardAPI: { copy: boom },
    },
    get Queue() { boom(); },
    addToQueue: rejectBoom,
    CosmosAsync: { get: rejectBoom },
    GraphQL: {
      get Definitions() { boom(); },
      Request: rejectBoom,
    },
    URI: { fromString: boom },
    showNotification: boom,
    Menu: { Item: function Broken() { boom(); } },
  };
}

test('build.mjs includes link.js before core.js', () => {
  const build = readFileSync(new URL('./build.mjs', import.meta.url), 'utf8');
  const linkIdx = build.indexOf("'link.js'");
  const coreIdx = build.indexOf("'core.js'");
  assert.ok(linkIdx > 0 && coreIdx > linkIdx, 'link.js is bundled before core.js');
});

test('honest player state when no song is loaded (fixes Spicetify clock/playing bug)', () => {
  const fake = makeFakeSpicetify({ noSong: true, spicetifyEmptyBug: true });
  // Confirm the underlying Spicetify bug is reproduced by our fake
  assert.equal(fake.Spicetify.Player.isPlaying(), true);
  assert.ok(fake.Spicetify.Player.getProgress() > 1e12);

  const env = loadLink({ Spicetify: fake.Spicetify });
  try {
    assert.equal(env.link.player.item(), null);
    assert.equal(env.link.player.isPlaying(), false, 'no song loaded => isPlaying is false');
    assert.equal(env.link.player.getProgress(), 0, 'no song loaded => position is 0, not clock time');
    assert.equal(env.link.player.getDuration(), 0, 'no song loaded => duration is 0');
    assert.equal(env.link.player.getProgressPercent(), 0, 'no song loaded => progress percent is 0');
    assert.equal(env.link.player.getHeart(), false, 'no song loaded => heart is false');
  } finally { env.close(); }
});

test('honest getProgress guards against NaN, negative, or epoch-clock numbers even with a song loaded', () => {
  const fake = makeFakeSpicetify();
  const env = loadLink({ Spicetify: fake.Spicetify });
  try {
    fake.state.progress = NaN;
    assert.equal(env.link.player.getProgress(), 0);
    fake.state.progress = -500;
    assert.equal(env.link.player.getProgress(), 0);
    fake.state.progress = Date.now(); // epoch leak when timestamp is 0
    assert.equal(env.link.player.getProgress(), 0);
  } finally { env.close(); }
});

test('player functions: normal, missing, throwing, and late', async () => {
  // Normal
  const fake = makeFakeSpicetify();
  const env = loadLink({ Spicetify: fake.Spicetify });
  try {
    const p = env.link.player;
    assert.equal(env.link.has('player'), true);
    assert.equal(p.ready(), true);
    assert.equal(p.item().uri, 'spotify:track:t1');
    assert.equal(p.context().uri, 'spotify:playlist:pl1');
    assert.equal(p.contextUri(), 'spotify:playlist:pl1');
    assert.equal(p.isPlaying(), true);
    assert.equal(p.getProgress(), 42000);
    assert.equal(p.getDuration(), 200000);
    assert.ok(Math.abs(p.getProgressPercent() - 0.21) < 0.001);
    assert.equal(p.getVolume(), 0.65);
    assert.equal(p.setVolume(0.4), true);
    assert.equal(p.getVolume(), 0.4);
    assert.equal(p.getShuffle(), true);
    assert.equal(p.toggleShuffle(), true);
    assert.equal(p.getShuffle(), false);
    assert.equal(p.getRepeat(), 1);
    assert.equal(p.toggleRepeat(), true);
    assert.equal(p.getRepeat(), 2);
    assert.equal(p.getHeart(), true);
    assert.equal(p.pause(), true);
    assert.equal(p.isPlaying(), false);
    assert.equal(p.play(), true);
    assert.equal(p.isPlaying(), true);
    assert.equal(p.togglePlay(), true);
    assert.equal(p.isPlaying(), false);
    assert.equal(p.next(), true);
    assert.equal(p.back(), true);
    assert.equal(p.seek(90000), true);
    assert.equal(p.getProgress(), 90000);
    assert.equal(await p.playUri('spotify:track:t2'), true);
    assert.equal(await p.playContext({ uri: 'spotify:collection:tracks' }, {}, { skipTo: { uri: 'spotify:track:t2' } }), true);
    assert.equal(p.getState().previousItems.length, 1);
    assert.equal(p.getState().nextItems.length, 1);

    let fired = 0;
    const off = p.on('songchange', () => { fired++; });
    fake.Spicetify.Player.dispatch('songchange', fake.Spicetify.Player.data);
    assert.equal(fired, 1);
    off();
    fake.Spicetify.Player.dispatch('songchange', fake.Spicetify.Player.data);
    assert.equal(fired, 1);
  } finally { env.close(); }

  // Missing
  const miss = loadLink({ Spicetify: undefined });
  try {
    const p = miss.link.player;
    assert.equal(miss.link.has('player'), false);
    assert.equal(p.ready(), false);
    assert.equal(p.data(), null);
    assert.equal(p.item(), null);
    assert.equal(p.context(), null);
    assert.equal(p.contextUri(), null);
    assert.equal(p.isPlaying(), false);
    assert.equal(p.getProgress(), 0);
    assert.equal(p.getDuration(), 0);
    assert.equal(p.getProgressPercent(), 0);
    assert.equal(p.getVolume(), 0);
    assert.equal(p.setVolume(0.5), false);
    assert.equal(p.getShuffle(), false);
    assert.equal(p.toggleShuffle(), false);
    assert.equal(p.getRepeat(), 0);
    assert.equal(p.toggleRepeat(), false);
    assert.equal(p.getHeart(), false);
    assert.equal(p.play(), false);
    assert.equal(p.pause(), false);
    assert.equal(p.togglePlay(), false);
    assert.equal(p.next(), false);
    assert.equal(p.back(), false);
    assert.equal(p.seek(1000), false);
    assert.equal(await p.playUri('spotify:track:t1'), false);
    assert.equal(await p.playContext({ uri: 'spotify:collection:tracks' }), false);
    assert.deepEqual(plain(p.getState()), { previousItems: [], nextItems: [] });
    const off = p.on('songchange', () => {});
    assert.equal(typeof off, 'function');
    off();
  } finally { miss.close(); }

  // Throwing
  const bad = loadLink({ Spicetify: makeThrowingSpicetify() });
  try {
    const p = bad.link.player;
    assert.equal(p.data(), null);
    assert.equal(p.item(), null);
    assert.equal(p.context(), null);
    assert.equal(p.isPlaying(), false);
    assert.equal(p.getProgress(), 0);
    assert.equal(p.getDuration(), 0);
    assert.equal(p.getProgressPercent(), 0);
    assert.equal(p.getVolume(), 0);
    assert.equal(p.setVolume(0.5), false);
    assert.equal(p.getShuffle(), false);
    assert.equal(p.toggleShuffle(), false);
    assert.equal(p.getRepeat(), 0);
    assert.equal(p.toggleRepeat(), false);
    assert.equal(p.getHeart(), false);
    assert.equal(p.play(), false);
    assert.equal(p.pause(), false);
    assert.equal(p.togglePlay(), false);
    assert.equal(p.next(), false);
    assert.equal(p.back(), false);
    assert.equal(p.seek(1000), false);
    assert.equal(await p.playUri('spotify:track:t1'), false);
    assert.equal(await p.playContext({ uri: 'spotify:collection:tracks' }), false);
    assert.deepEqual(plain(p.getState()), { previousItems: [], nextItems: [] });
    const off = p.on('songchange', () => {});
    assert.equal(typeof off, 'function');
    off();
  } finally { bad.close(); }

  // Late (and swapped Player object, like D-124)
  const late = loadLink({ Spicetify: undefined });
  try {
    let seen = 0;
    const off = late.link.player.on('songchange', () => { seen++; });
    assert.equal(late.link.player.ready(), false);
    const arrived = makeFakeSpicetify();
    late.ctx.Spicetify = arrived.Spicetify;
    assert.equal(late.link.player.ready(), true);
    assert.equal(late.link.player.item().uri, 'spotify:track:t1');
    await wait(120);
    arrived.Spicetify.Player.dispatch('songchange', arrived.Spicetify.Player.data);
    assert.equal(seen, 1, 'listener registered before Player arrived still fires');

    // Swap Spicetify.Player with a brand-new object (as Spicetify webpack.js does)
    const swapped = makeFakeSpicetify();
    late.ctx.Spicetify.Player = swapped.Spicetify.Player;
    await wait(120);
    swapped.Spicetify.Player.dispatch('songchange', swapped.Spicetify.Player.data);
    assert.equal(seen, 2, 'listener follows a replaced Spicetify.Player object');
    off();
  } finally { late.close(); }
});

test('queue functions: normal, missing, throwing, and late', async () => {
  const fake = makeFakeSpicetify();
  const env = loadLink({ Spicetify: fake.Spicetify });
  try {
    assert.equal(env.link.has('queue'), true);
    assert.equal(env.link.queue.nextTracks().length, 1);
    assert.equal(await env.link.queue.add([{ uri: 'spotify:track:t2' }]), true);
  } finally { env.close(); }

  const miss = loadLink({ Spicetify: undefined });
  try {
    assert.equal(miss.link.has('queue'), false);
    assert.equal(miss.link.queue.playback(), null);
    assert.deepEqual(plain(miss.link.queue.nextTracks()), []);
    assert.equal(await miss.link.queue.add([{ uri: 'spotify:track:t2' }]), false);
    miss.ctx.Spicetify = makeFakeSpicetify().Spicetify;
    assert.equal(miss.link.has('queue'), true);
    assert.equal(miss.link.queue.nextTracks().length, 1);
  } finally { miss.close(); }

  const bad = loadLink({ Spicetify: makeThrowingSpicetify() });
  try {
    assert.deepEqual(plain(bad.link.queue.nextTracks()), []);
    assert.equal(bad.link.queue.playback(), null);
    assert.equal(await bad.link.queue.add([{ uri: 'spotify:track:t2' }]), false);
  } finally { bad.close(); }
});

test('history functions: normal, missing, throwing, late, and wrapPush', () => {
  const fake = makeFakeSpicetify();
  const env = loadLink({ Spicetify: fake.Spicetify });
  try {
    assert.equal(env.link.has('history'), true);
    assert.equal(env.link.history.pathname(), '/playlist/pl1');
    let navigated = 0;
    const unlisten = env.link.history.listen(() => { navigated++; });
    assert.equal(env.link.history.push('/album/a1'), true);
    assert.equal(env.link.history.pathname(), '/album/a1');
    assert.equal(navigated, 1);
    assert.equal(env.link.history.goBack(), true);
    unlisten();

    // wrapPush intercepts push and cleanly restores
    const wrapped = [];
    const restore = env.link.history.wrapPush((orig, to, ...rest) => {
      wrapped.push(to);
      return orig(to, ...rest);
    });
    env.link.history.push('/artist/art1');
    assert.deepEqual(wrapped, ['/artist/art1']);
    assert.equal(env.link.history.pathname(), '/artist/art1');
    restore();
    env.link.history.push('/');
    assert.deepEqual(wrapped, ['/artist/art1']);
    assert.equal(env.link.history.pathname(), '/');
  } finally { env.close(); }

  const miss = loadLink({ Spicetify: undefined });
  try {
    assert.equal(miss.link.has('history'), false);
    assert.equal(miss.link.history.pathname(), '');
    assert.equal(miss.link.history.push('/'), false);
    assert.equal(miss.link.history.goBack(), false);
    const unlisten = miss.link.history.listen(() => {});
    assert.equal(typeof unlisten, 'function');
    unlisten();
    const restore = miss.link.history.wrapPush((o, ...a) => o(...a));
    assert.equal(typeof restore, 'function');
    restore();

    // Late arrival
    miss.ctx.Spicetify = makeFakeSpicetify().Spicetify;
    assert.equal(miss.link.has('history'), true);
    assert.equal(miss.link.history.pathname(), '/playlist/pl1');
    let lateNav = 0;
    const unLate = miss.link.history.listen(() => { lateNav++; });
    assert.equal(miss.link.history.push('/search'), true);
    assert.equal(miss.link.history.pathname(), '/search');
    assert.equal(lateNav, 1);
    assert.equal(miss.link.history.goBack(), true);
    const lateWrapped = [];
    const restoreLate = miss.link.history.wrapPush((orig, to) => { lateWrapped.push(to); return orig(to); });
    miss.link.history.push('/home');
    assert.deepEqual(lateWrapped, ['/home']);
    restoreLate();
    unLate();
  } finally { miss.close(); }

  const bad = loadLink({ Spicetify: makeThrowingSpicetify() });
  try {
    assert.equal(bad.link.history.pathname(), '');
    assert.equal(bad.link.history.push('/'), false);
    assert.equal(bad.link.history.goBack(), false);
    const unlisten = bad.link.history.listen(() => {});
    assert.equal(typeof unlisten, 'function');
    unlisten();
  } finally { bad.close(); }
});

test('library, rootlist, recents, playlist, user: normal, missing, throwing, and late', async () => {
  const fake = makeFakeSpicetify();
  const env = loadLink({ Spicetify: fake.Spicetify });
  try {
    assert.equal(env.link.has('library'), true);
    assert.equal(env.link.has('rootlist'), true);
    assert.equal(env.link.has('recents'), true);
    assert.equal(env.link.has('playlist'), true);
    assert.equal(env.link.has('user'), true);

    assert.equal((await env.link.library.getContents({ limit: 50, offset: 0 })).items.length, 1);
    assert.equal((await env.link.library.getTracks({ limit: 50, offset: 0 })).items.length, 1);
    assert.equal(await env.link.library.add(['spotify:track:t1']), true);
    let libFired = 0;
    const offLib = env.link.library.listen(['update'], () => { libFired++; });
    assert.equal(typeof offLib, 'function');
    fake.libListeners.get('update').forEach((f) => f());
    assert.equal(libFired, 1);
    offLib();

    assert.equal((await env.link.rootlist.getContents()).items.length, 1);
    let rootFired = 0;
    const offRoot = env.link.rootlist.listen(['update'], () => { rootFired++; });
    assert.equal(typeof offRoot, 'function');
    fake.rootListeners.get('update').forEach((f) => f());
    assert.equal(rootFired, 1);
    offRoot();

    assert.equal((await env.link.recents.getContexts()).length, 1);
    assert.equal((await env.link.playlist.getContents('spotify:playlist:pl1')).items.length, 1);
    assert.equal((await env.link.user.get()).username, 'alex_test');
  } finally { env.close(); }

  const miss = loadLink({ Spicetify: undefined });
  try {
    assert.equal(await miss.link.library.getContents(), null);
    assert.equal(await miss.link.library.getTracks(), null);
    assert.equal(await miss.link.library.add(['spotify:track:t1']), false);
    assert.equal(miss.link.library.listen(['update'], () => {}), null);
    assert.equal(await miss.link.rootlist.getContents(), null);
    assert.equal(miss.link.rootlist.listen(['update'], () => {}), null);
    assert.equal(await miss.link.recents.getContexts(), null);
    assert.equal(await miss.link.playlist.getContents('spotify:playlist:pl1'), null);
    assert.equal(await miss.link.user.get(), null);

    // Late arrival
    miss.ctx.Spicetify = makeFakeSpicetify().Spicetify;
    assert.equal((await miss.link.library.getContents()).items.length, 1);
    assert.equal((await miss.link.rootlist.getContents()).items.length, 1);
    assert.equal((await miss.link.recents.getContexts()).length, 1);
    assert.equal((await miss.link.playlist.getContents('spotify:playlist:pl1')).items.length, 1);
    assert.equal((await miss.link.user.get()).username, 'alex_test');
  } finally { miss.close(); }

  const bad = loadLink({ Spicetify: makeThrowingSpicetify() });
  try {
    assert.equal(await bad.link.library.getContents(), null);
    assert.equal(await bad.link.library.getTracks(), null);
    assert.equal(await bad.link.library.add(['spotify:track:t1']), false);
    assert.equal(bad.link.library.listen(['update'], () => {}), null);
    assert.equal(await bad.link.rootlist.getContents(), null);
    assert.equal(bad.link.rootlist.listen(['update'], () => {}), null);
    assert.equal(await bad.link.recents.getContexts(), null);
    assert.equal(await bad.link.playlist.getContents('spotify:playlist:pl1'), null);
    assert.equal(await bad.link.user.get(), null);
  } finally { bad.close(); }
});

test('cosmos, graphql, clipboard, uri, ui: normal, missing, throwing, and late', async () => {
  const fake = makeFakeSpicetify();
  const env = loadLink({ Spicetify: fake.Spicetify });
  try {
    assert.equal(env.link.has('cosmos'), true);
    assert.equal(env.link.has('graphql'), true);
    assert.equal(env.link.has('menu'), true);
    assert.equal(env.link.has('notify'), true);
    assert.equal(env.link.has('clipboard'), true);

    assert.equal((await env.link.cosmos.get('https://spclient.wg.spotify.com/test')).ok, true);
    assert.equal(env.link.graphql.has('canvas'), true);
    assert.equal(env.link.graphql.has('nonexistent'), false);
    const gql = await env.link.graphql.request('canvas', { trackUri: 'spotify:track:t1' });
    assert.equal(gql.data.def, 'canvas');
    assert.equal(env.link.clipboard.copy('hello'), true);
    assert.equal(env.link.uri.toPath('spotify:playlist:abc'), '/playlist/abc');
    assert.equal(env.link.uri.toPath('spotify:local-files'), '/collection/local-files');
    assert.equal(env.link.ui.notify('Saved'), true);

    const item = env.link.ui.addMenuItem('Tess Music settings', false, () => {});
    assert.equal(item.registered, true);
    assert.equal(fake.menuItems.length, 1);
    item.deregister();
    assert.equal(fake.menuItems.length, 0);
  } finally { env.close(); }

  // Missing (with navigator.clipboard fallback tested too)
  let navCopied = '';
  const miss = loadLink({ Spicetify: undefined, navigator: { clipboard: { writeText: (t) => { navCopied = t; } } } });
  try {
    assert.equal(await miss.link.cosmos.get('https://spclient.wg.spotify.com/test'), null);
    assert.equal(miss.link.graphql.has('canvas'), false);
    assert.equal(await miss.link.graphql.request('canvas', {}), null);
    assert.equal(miss.link.clipboard.copy('fallback'), true);
    assert.equal(navCopied, 'fallback');
    assert.equal(miss.link.uri.toPath('spotify:album:alb1'), '/album/alb1');
    assert.equal(miss.link.uri.toPath('spotify:user:alex:playlist:p1'), '/playlist/p1');
    assert.equal(miss.link.uri.toPath(''), '');
    assert.equal(miss.link.ui.notify('Saved'), false);
    const item = miss.link.ui.addMenuItem('Tess', false, () => {});
    assert.equal(item.registered, false);
    item.deregister();

    // Late arrival
    miss.ctx.Spicetify = makeFakeSpicetify().Spicetify;
    assert.equal((await miss.link.cosmos.get('https://spclient.wg.spotify.com/test')).ok, true);
    assert.equal(miss.link.graphql.has('canvas'), true);
    assert.equal((await miss.link.graphql.request('canvas', {})).data.def, 'canvas');
    assert.equal(miss.link.ui.notify('Late'), true);
    assert.equal(miss.link.ui.addMenuItem('Late', false, () => {}).registered, true);
  } finally { miss.close(); }

  // Missing clipboard completely
  const noClip = loadLink({ Spicetify: undefined, navigator: {} });
  try {
    assert.equal(noClip.link.clipboard.copy('x'), false);
  } finally { noClip.close(); }

  // Throwing
  const bad = loadLink({ Spicetify: makeThrowingSpicetify(), navigator: {} });
  try {
    assert.equal(await bad.link.cosmos.get('https://spclient.wg.spotify.com/test'), null);
    assert.equal(bad.link.graphql.has('canvas'), false);
    assert.equal(await bad.link.graphql.request('canvas', {}), null);
    assert.equal(bad.link.clipboard.copy('x'), false);
    assert.equal(bad.link.uri.toPath('spotify:track:t1'), '/track/t1');
    assert.equal(bad.link.ui.notify('x'), false);
    const item = bad.link.ui.addMenuItem('x', false, () => {});
    assert.equal(item.registered, false);
    item.deregister();
  } finally { bad.close(); }
});

test('has(), throwing Spicetify root getter, throwing subscriber, rootlist array shape, and dispose()', async () => {
  // Throwing window.Spicetify getter must never throw into Tess
  const env = loadLink({});
  try {
    Object.defineProperty(env.ctx, 'Spicetify', { configurable: true, get() { throw new Error('broken root'); } });
    for (const svc of ['player', 'playerApi', 'playback', 'history', 'queue', 'library', 'rootlist', 'recents', 'playlist', 'user', 'cosmos', 'graphql', 'menu', 'notify', 'unknown']) {
      assert.equal(env.link.has(svc), false, `has(${svc}) is false when Spicetify getter throws`);
    }
    assert.equal(env.link.has('uri'), true, 'pure URI parser stays available');
    assert.equal(env.link.player.isPlaying(), false);
    assert.equal(env.link.player.getProgress(), 0);
    assert.equal(await env.link.library.getContents(), null);
  } finally { env.close(); }

  // Throwing subscriber does not stop sibling subscribers; dispose detaches listeners cleanly
  const fake = makeFakeSpicetify();
  fake.Spicetify.Platform.RootlistAPI.getContents = async () => [{ uri: 'spotify:playlist:arr1', name: 'Array Root' }];
  const env2 = loadLink({ Spicetify: fake.Spicetify });
  try {
    let goodCalls = 0;
    env2.link.player.on('songchange', () => { throw new Error('bad listener'); });
    const goodCb = () => { goodCalls++; };
    env2.link.player.on('songchange', goodCb);
    fake.Spicetify.Player.dispatch('songchange', fake.Spicetify.Player.data);
    assert.equal(goodCalls, 1, 'second listener still runs after first throws');
    env2.link.player.off('songchange', goodCb);
    fake.Spicetify.Player.dispatch('songchange', fake.Spicetify.Player.data);
    assert.equal(goodCalls, 1, 'off() detaches listener');

    // library.add accepts object form as well as array form
    assert.equal(await env2.link.library.add({ uris: ['spotify:track:t2'] }), true);
    // rootlist normalizes bare array response into { items }
    const rl = await env2.link.rootlist.getContents();
    assert.equal(rl.items.length, 1);
    assert.equal(rl.items[0].uri, 'spotify:playlist:arr1');

    // debug.status reflects active services
    const st = env2.link.debug.status();
    assert.equal(st.player, true);
    assert.equal(st.history, true);
    assert.equal(st.graphql, true);
    assert.deepEqual(plain(env2.link.debug.diffs()), []);

    // dispose detaches all listeners cleanly
    let afterDispose = 0;
    env2.link.player.on('onplaypause', () => { afterDispose++; });
    env2.link.dispose();
    fake.Spicetify.Player.dispatch('onplaypause', fake.Spicetify.Player.data);
    assert.equal(afterDispose, 0, 'disposed link receives no further player events');
  } finally { env2.close(); }
});

test('queue (#259): Spotify PlayerAPI.getQueue first (queued before nextUp), Spicetify.Queue second, poll-free queue.on()', async () => {
  const calls = [];
  const qListeners = new Map();
  let currentQueue = {
    current: { uri: 'spotify:track:cur', name: 'Current' },
    queued: [
      {
        type: 'track', uri: 'spotify:track:q1', uid: 'u1', name: 'User Queued',
        artists: [{ name: 'Artist A' }, { name: 'Artist B' }],
        album: { images: [{ url: 'https://img/a' }] },
        images: [{ url: 'https://img/q1' }],
        provider: 'queue', metadata: {},
      },
    ],
    nextUp: [
      {
        type: 'track', uri: 'spotify:track:n1', uid: 'u2', name: 'Next Context',
        artists: [{ name: 'Artist C' }],
        album: { images: [{ url: 'https://img/n1' }] },
        provider: 'context', metadata: {}, images: [],
      },
    ],
  };
  const emit = (name, ev) => (qListeners.get(name) || []).slice().forEach((fn) => fn(ev));
  const spotifyOnly = {
    Platform: {
      PlayerAPI: {
        getQueue: () => currentQueue,
        addToQueue: async (uris) => { calls.push(['spotify.addToQueue', uris]); },
        getEvents: () => ({
          addListener: (n, fn) => (qListeners.get(n) || qListeners.set(n, []).get(n)).push(fn),
          removeListener: (n, fn) => { const a = qListeners.get(n); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
        }),
      },
    },
    // Spicetify.Queue and Spicetify.addToQueue are undefined, just like Spotify 1.3.14
  };
  const env = loadLink({ Spicetify: spotifyOnly });
  try {
    assert.equal(env.link.has('queue'), true);
    assert.equal(env.link.debug.sources().queue, 'spotify');
    assert.equal(env.link.queue.playback().queued[0], currentQueue.queued[0]);
    const items = plain(env.link.queue.nextTracks());
    assert.deepEqual(items, [
      { uri: 'spotify:track:q1', uid: 'u1', title: 'User Queued', artist: 'Artist A, Artist B', image: 'https://img/q1', queued: true },
      { uri: 'spotify:track:n1', uid: 'u2', title: 'Next Context', artist: 'Artist C', image: 'https://img/n1', queued: false },
    ]);
    assert.equal(await env.link.queue.add([{ uri: 'spotify:track:x1' }]), true);
    assert.equal(calls[0][0], 'spotify.addToQueue');

    // Poll-free queue.on(): fires on queue_update, ignores unrelated update, fires when update changes queue
    let changes = 0;
    const unsub = env.link.queue.on(() => { changes++; });
    assert.equal(typeof unsub, 'function');
    emit('update', { type: 'update' });
    assert.equal(changes, 0, 'unrelated state update does not spam queue listener');
    emit('queue_update', { type: 'queue_update' });
    assert.equal(changes, 1, 'queue_update notifies listener immediately');
    currentQueue = { ...currentQueue, queued: [] };
    emit('update', { type: 'update' });
    assert.equal(changes, 2, 'state update that changed the queue notifies listener');
    unsub();
    emit('queue_update', { type: 'queue_update' });
    assert.equal(changes, 2, 'unsubscribe detaches cleanly');
  } finally { env.close(); }

  // Spicetify-only fallback produces the exact same normalized shape
  const legacyCalls = [];
  const legacyOnly = {
    Queue: {
      nextTracks: [
        { contextTrack: { uri: 'spotify:track:l1', uid: 'lu1', metadata: { title: 'Legacy Song', artist_name: 'Legacy Artist', image_url: 'https://img/l1' } }, provider: 'queue' },
      ],
    },
    addToQueue: async (uris) => { legacyCalls.push(uris); },
  };
  const envLegacy = loadLink({ Spicetify: legacyOnly });
  try {
    assert.equal(envLegacy.link.has('queue'), true);
    assert.equal(envLegacy.link.debug.sources().queue, 'spicetify');
    assert.deepEqual(plain(envLegacy.link.queue.nextTracks()), [
      { uri: 'spotify:track:l1', uid: 'lu1', title: 'Legacy Song', artist: 'Legacy Artist', image: 'https://img/l1', queued: true },
    ]);
    assert.equal(await envLegacy.link.queue.add([{ uri: 'spotify:track:l2' }]), true);
    assert.equal(legacyCalls.length, 1);
    assert.equal(envLegacy.link.queue.on(() => {}), null, 'no PlayerAPI events -> null');
  } finally { envLegacy.close(); }
});

test('graphql (#259): Spotify Platform.GraphQLLoader first, Spicetify.GraphQL.Request second', async () => {
  const seen = [];
  const spotifyOnly = {
    Platform: {
      GraphQLLoader: async (def, vars) => { seen.push(['spotify', def.name, vars]); return { data: { ok: 'spotify' } }; },
    },
    GraphQL: {
      Definitions: { canvas: { name: 'canvas', sha256Hash: 'b'.repeat(64) } },
      // Request is undefined, just like Spotify 1.3.14
    },
  };
  const env = loadLink({ Spicetify: spotifyOnly });
  try {
    assert.equal(env.link.has('graphql'), true);
    assert.equal(env.link.graphql.has('canvas'), true);
    assert.equal(env.link.debug.sources().graphql, 'spotify');
    const r = await env.link.graphql.request('canvas', { trackUri: 'spotify:track:t1' });
    assert.equal(r.data.ok, 'spotify');
    assert.equal(seen[0][0], 'spotify');

    // When both exist, Spotify's GraphQLLoader wins
    spotifyOnly.GraphQL.Request = async () => { seen.push(['spicetify']); return { data: { ok: 'spicetify' } }; };
    const r2 = await env.link.graphql.request('canvas', { trackUri: 'spotify:track:t2' });
    assert.equal(r2.data.ok, 'spotify');
    assert.equal(seen.length, 2);
  } finally { env.close(); }

  // Spicetify-only fallback
  const legacyOnly = {
    Platform: {},
    GraphQL: {
      Definitions: { canvas: { name: 'canvas' } },
      Request: async (def, vars) => ({ data: { ok: 'spicetify', name: def.name, vars } }),
    },
  };
  const envLegacy = loadLink({ Spicetify: legacyOnly });
  try {
    assert.equal(envLegacy.link.has('graphql'), true);
    assert.equal(envLegacy.link.debug.sources().graphql, 'spicetify');
    const r = await envLegacy.link.graphql.request('canvas', { trackUri: 'spotify:track:t1' });
    assert.equal(r.data.ok, 'spicetify');
  } finally { envLegacy.close(); }
});

test('ui.notify (#259): Spicetify.Snackbar.enqueueSnackbar first, Spicetify.showNotification second', () => {
  const seen = [];
  const spotifyOnly = {
    Snackbar: {
      enqueueSnackbar: (msg, opts) => { seen.push(['snackbar', msg, opts]); },
    },
    // showNotification is undefined, just like Spotify 1.3.14
  };
  const env = loadLink({ Spicetify: spotifyOnly });
  try {
    assert.equal(env.link.has('notify'), true);
    assert.equal(env.link.debug.sources().notify, 'spotify');
    assert.equal(env.link.ui.notify('Copied', false, 3000), true);
    assert.deepEqual(plain(seen[0]), ['snackbar', 'Copied', { variant: 'default', autoHideDuration: 3000 }]);
    assert.equal(env.link.ui.notify('Oops', true), true);
    assert.deepEqual(plain(seen[1]), ['snackbar', 'Oops', { variant: 'error' }]);

    // If enqueueSnackbar throws, falls back to showNotification when present
    spotifyOnly.Snackbar.enqueueSnackbar = () => { throw new Error('snackbar broke'); };
    spotifyOnly.showNotification = (m, err) => { seen.push(['legacy', m, err]); };
    assert.equal(env.link.ui.notify('Fallback', true), true);
    assert.deepEqual(seen[2], ['legacy', 'Fallback', true]);
  } finally { env.close(); }

  // Spicetify-only fallback
  const legacySeen = [];
  const envLegacy = loadLink({ Spicetify: { showNotification: (m) => legacySeen.push(m) } });
  try {
    assert.equal(envLegacy.link.has('notify'), true);
    assert.equal(envLegacy.link.debug.sources().notify, 'spicetify');
    assert.equal(envLegacy.link.ui.notify('Hi'), true);
    assert.deepEqual(legacySeen, ['Hi']);
  } finally { envLegacy.close(); }
});
