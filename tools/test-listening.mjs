// node tools/test-listening.mjs — no Spotify, browser, network or real user data.
import assert from 'node:assert/strict';
import './test-library-groups.mjs'; // CI lists its unit tests by name, so the library's last-played groups run from here
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { serialize } from 'node:v8';
import { test } from 'node:test';

const script = readFileSync(new URL('../theme/Tess/src/listening.js', import.meta.url), 'utf8');
const dayMs = 86400000;
const start = Date.parse('2026-03-04T12:00Z');
const song = (id = 1) => ({
  uri: 'spotify:track:' + id, name: 'Song ' + id, artist: 'Singer', album: 'spotify:album:a',
  cover: 'spotify:image:abc', context: 'spotify:playlist:1',
});
function setup(locale = 'en-GB') {
  let now = start, mono = 0, seq = 0;
  const timers = new Map(), events = new EventTarget();
  function timer(fn, delay, repeat = false) {
    timers.set(++seq, { fn, at: mono + delay, repeat: repeat && delay });
    return seq;
  }
  const w = Object.assign(events, {
    navigator: { language: locale }, performance: { now: () => mono },
    setTimeout: timer, setInterval: (f, t) => timer(f, t, true),
    clearInterval: id => timers.delete(id), clearTimeout: id => timers.delete(id),
    requestIdleCallback: f => timer(f, 5),
  });
  const reload = () => runInNewContext(script, { window: w, Intl, Date, Uint32Array, ArrayBuffer });
  reload();
  return {
    w, reload, timers, now: () => now,
    create: (options = {}) => w.TessListening.create({ now: () => now, timeZone: 'UTC', storage: null, ...options }),
    advance(ms, wall = ms) {
      mono += ms;
      now += wall;
      for (const [id, t] of [...timers]) {
        if (t.at > mono) continue;
        if (t.repeat) t.at = mono + t.repeat;
        else timers.delete(id);
        t.fn();
      }
    },
  };
}

function player() {
  const p = new EventTarget();
  p.pos = 0;
  p.data = { item: song(), context: { uri: song().context }, isPaused: false, isBuffering: false, duration: 180000 };
  p.getProgress = () => p.pos;
  p.isPlaying = () => !p.data.isPaused;
  p.emit = (type = 'onprogress') => p.dispatchEvent(Object.assign(new Event(type), { data: type === 'onprogress' ? p.pos : p.data }));
  p.change = (item, pos = 0) => { p.data.item = item; p.pos = pos; p.emit('songchange'); };
  return p;
}
function rig() {
  const env = setup(), store = env.create(), p = player(), sp = { Player: p };
  const stop = env.w.TessListening.track(store, sp);
  const tick = (ms, delta = ms, wall = ms) => {
    env.advance(ms, wall);
    sp.Player.pos += delta;
    sp.Player.emit();
  };
  return { ...env, store, p, sp, stop, tick, total: () => store.week().totalMs };
}

test('empty until heard, range clipping, repeat plays, unsubscribing and erase', async () => {
  const e = setup(), s = e.create();
  assert.equal(s.week().totalMs, 0);
  assert.equal(s.current(), null);
  assert.equal(s.weeks().length + s.contexts().length, 0);
  let changes = 0;
  const off = s.subscribe(() => changes++);
  for (const ms of [NaN, -1, 0, Infinity]) s.note({ ...song(), at: start, ms });
  assert.equal(s.week().songs, 0);
  s.note({ ...song(), at: start - 70000, ms: 40000 });
  assert.ok(changes);
  off();
  const before = changes;
  s.note({ ...song(), at: start - 30000, ms: 30000 });
  assert.equal(changes, before);
  const week = s.week();
  assert.equal(week.segments.length, 2);
  assert.equal(week.songs, 2);
  assert.equal(week.contexts[0].plays, 2);
  assert.equal(s.contexts({ start: start - 1500, end: start - 500 })[0].ms, 1000);
  assert.equal(s.top(week, 'track', 1)[0].ms, 70000);
  assert.equal(s.top(week, 'artist', 1)[0].name, 'Singer');
  assert.equal(s.top(week, 'album', 1)[0].plays, 2);
  await s.erase();
  assert.equal(s.week().totalMs, 0);
  assert.equal(s.current(), null);
});

test('locale, DST, local midnight and week boundary, exact day and compact archive', () => {
  const e = setup(), s = e.create({ timeZone: 'America/New_York' });
  assert.equal(s.week().start, Date.parse('2026-03-02T05:00Z'));
  assert.equal((s.week().end - s.week().start) / 3600000, 167);
  assert.equal(s.week().days.length, 7);
  const boundary = s.week().start;
  s.note({ ...song(), at: boundary - 6000, ms: 2000 });
  s.note({ ...song(2), at: boundary - 4000, ms: 5000, durationMs: 10000 });
  assert.equal(s.week().days[0].ms, 1000);
  assert.equal(s.week(-1).totalMs, 6000);
  assert.equal(s.day('2026-03-01').ms, 6000);
  assert.equal(s.day(new Date(boundary)).songs, 1);
  assert.equal(s.weeks().length, 1);
  assert.equal(s.week(-1).songs, 0);
  assert.equal(s.weeks()[0].songs, 0);
  assert.equal(s.weeks()[0].segments.length, 1);
  assert.equal(s.weeks()[0].segments[0].ms, 6000);
  e.advance(34 * 7 * dayMs);
  assert.equal((s.week().end - s.week().start) / 3600000, 169);
  assert.equal(setup('en-US').create().week().start, Date.parse('2026-03-01T00:00Z'));
  assert.equal(setup('unknown!').create().week().start, Date.parse('2026-03-02T00:00Z'));
});

test('pause, buffer, mute, remote playback, duplicate ticks, seek and resume', () => {
  const { p, tick, total, store, advance } = rig();
  tick(1000);
  p.emit();
  advance(300);
  p.pos += 300;
  p.data.isPaused = true;
  p.emit('onplaypause');
  assert.equal(total(), 1300);
  assert.equal(store.current(), null);
  tick(2000, 0);
  p.data.isPaused = false;
  p.emit('onplaypause');
  tick(1000);
  tick(1000, 30000);
  tick(1000, -25000);
  tick(1000, 0);
  assert.equal(total(), 4300);
  for (const flag of ['isBuffering', 'isMuted', 'isRemote', 'isSeeking']) {
    p.data[flag] = true;
    p.emit('onplaypause');
    tick(1000);
    p.data[flag] = false;
    p.emit('onplaypause');
  }
  tick(1000);
  assert.equal(total(), 5300);
  assert.equal(store.week().songs, 0);
  assert.equal(store.current().ms, 5300);
});

test('sleep, wall clock jumps both ways, ads, skip, local files, repeat-one and crossfade', () => {
  const { p, tick, total, store } = rig();
  tick(1000);
  tick(0, 60000, 60000);
  tick(1000, 1000, 3601000);
  tick(1000, 1000, -3599000);
  assert.equal(total(), 1000);
  p.change({ uri: 'spotify:ad:a' });
  tick(500);
  p.change(song(2));
  p.change({ uri: 'spotify:local:Artist:Album:Title:120', type: 'local', name: 'Title' });
  tick(1000);
  p.change(song(3), 8000);
  tick(1000);
  p.data.repeat = 2;
  p.data.playbackId = 'new';
  p.pos = 0;
  p.emit('songchange');
  tick(1000);
  assert.equal(total(), 4000);
  assert.equal(store.week().songs, 0);
  assert.equal(store.week().segments.length, 4);
  p.change({ uri: 'spotify:episode:e' });
  tick(1000);
  assert.equal(total(), 4000);
  assert.equal(store.week().podcasts.totalMs, 1000);
  assert.equal(store.top(null, 'episode', 1)[0].ms, 1000);
});

test('playlist, album, artist, DJ, liked songs and manual queue attribution', () => {
  const { p, store, tick } = rig();
  for (const id of ['playlist:a', 'album:b', 'artist:c', 'dj', 'user:fake:collection:tracks']) {
    p.data.context = { uri: 'spotify:' + id };
    p.change(song(id));
    tick(100);
  }
  p.change({ ...song(2), provider: 'queue', metadata: { artist_name: 'Band', image_url: 'spotify:image:xyz' } });
  tick(1000);
  const list = store.week().segments;
  assert.equal(list.map(x => x.context.slice(8)).join(), 'playlist:a,album:b,artist:c,dj,collection:tracks,queue');
  assert.equal(list.at(-1).artist, 'Band');
  assert.equal(list.at(-1).cover, 'spotify:image:xyz');
  assert.equal(store.contexts().length, 6);
});

test('missing player and throwing getters recover, replacement and duplicate theme stop cleanly', () => {
  const e = setup(), s = e.create(), sp = {};
  const old = e.w.TessListening.track(s, sp);
  const p = sp.Player = player();
  p.getProgress = () => { throw Error('late'); };
  e.advance(3000);
  p.emit('songchange');
  p.getProgress = () => p.pos;
  p.emit();
  e.advance(1000);
  p.pos += 1000;
  p.emit();
  e.reload();
  const stop = e.w.TessListening.track(s, sp);
  old();
  e.advance(1000);
  p.pos += 1000;
  p.emit();
  const q = sp.Player = player();
  e.advance(3000);
  e.advance(1000);
  q.pos += 1000;
  q.emit();
  assert.equal(s.week().totalMs, 3000);
  stop();
  q.emit();
  assert.equal(e.timers.size, 0);
});

test('random traces never count more than each interval, even with repeated notifications', () => {
  const { p, store, tick, total } = rig();
  let seed = 43;
  const rand = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n);
  let wall = 0, counted = 0;
  for (let i = 0; i < 25000; i++) {
    const ms = rand(1001), action = rand(17);
    if (action < 3) p.change(song(rand(6)));
    if (action === 3) p.data.isPaused = !p.data.isPaused;
    if (action === 4) p.data.isBuffering = !p.data.isBuffering;
    tick(ms, action === 5 ? rand(60000) : action === 6 ? -p.pos : ms);
    wall += ms;
    // The state event settles any progress still inside the one-second fold.
    p.emit('onplaypause');
    const value = total();
    assert.ok(value >= counted && value - counted <= ms && value <= wall);
    p.emit('onplaypause');
    p.emit();
    assert.equal(total(), value);
    counted = value;
  }
  assert.ok(counted > 0);
  assert.equal(store.week().segments.reduce((n, item) => n + item.ms, 0), counted);
});

// Just the IndexedDB operations used here. Snapshot put() arguments synchronously,
// then either commit the entire batch later or abort it, as a quota failure would.
function disk() {
  const files = new Map(), writes = [];
  return {
    files, writes, full: false,
    open(name) {
      const file = files.get(name) || new Map();
      files.set(name, file);
      const request = {};
      queueMicrotask(() => {
        request.result = {
          createObjectStore() {}, close() {},
          transaction() {
            const changes = [];
            const tx = {
              objectStore: () => ({
                openCursor() {
                  const cursor = {}, entries = [...file].sort(([a],[b]) => a-b).values();
                  function read() {
                    queueMicrotask(() => {
                      const pair = entries.next().value;
                      cursor.result = pair && { key: pair[0], value: structuredClone(pair[1]), continue: read };
                      cursor.onsuccess();
                      if (!pair) tx.oncomplete?.();
                    });
                  }
                  read();
                  return cursor;
                },
                clear() { changes.push(null); },
                put(value, key) {
                  const t = performance.now();
                  changes.push([key, structuredClone(value)]);
                  writes.push(performance.now() - t);
                },
              }),
            };
            queueMicrotask(() => {
              if (!changes.length) return;
              if (this.full) return tx.onabort();
              for (const pair of changes) pair ? file.set(...pair) : file.clear();
              tx.oncomplete();
            });
            return tx;
          },
        };
        request.onupgradeneeded?.();
        request.onsuccess();
      });
      return request;
    },
  };
}
const turn = () => new Promise(resolve => setImmediate(resolve));

test('deferred load, idle checkpoints, crash, hot reload, quota recovery, account isolation, erase', async () => {
  const e = setup(), storage = disk();
  const open = (account = 'a') => e.create({ storage, account });
  const a = open();
  assert.equal(storage.files.size, 0);
  await a.ready;
  for (let i = 0; i < 20; i++) {
    a.note({ ...song(), at: e.now(), ms: 100 });
    e.advance(100);
  }
  assert.equal(storage.writes.length, 0);
  e.advance(13000);
  e.advance(10);
  await turn();
  assert.ok(storage.writes.length > 0 && storage.writes.length < 5);
  const crash = setup().create({ storage, account: 'a' });
  await crash.ready;
  assert.equal(crash.week().totalMs, 2000);
  await crash.dispose();
  const other = open('b');
  await other.ready;
  assert.equal(other.week().totalMs, 0);
  other.note({ ...song(), at: start, ms: 450 });
  await other.dispose();
  storage.full = true;
  a.note({ ...song(2), at: e.now(), ms: 500 });
  e.w.dispatchEvent(new Event('pagehide'));
  await turn();
  assert.equal(a.week().totalMs, 2500);
  storage.full = false;
  e.w.dispatchEvent(new Event('pagehide'));
  await turn();
  e.reload();
  const b = open();
  b.note({ ...song(3), at: e.now() + 500, ms: 500 });
  await b.ready;
  assert.equal(b.week().totalMs, 3000);
  await b.erase();
  await a.dispose();
  await b.dispose();
  assert.equal([...storage.files.values()][0].size, 0);
  const c = open('b');
  await c.ready;
  assert.equal(c.week().totalMs, 450);
  await c.dispose();
});

test('legacy numeric pages, corrupt page, new notes and erase while opening', async () => {
  const e = setup(), storage = disk();
  const open = () => e.create({ storage, account: 'test' });
  let s = open();
  await s.ready;
  s.note({ ...song(), at: start, ms: 900 });
  await s.dispose();
  const file = [...storage.files.values()][0];
  const page = file.get(0);
  file.set(0, { v: 1, data: Array.from(page.data) });
  file.set(1, { v: 2, data: 'bad' });
  file.set(2, { v: 100, data: [] });
  s = open();
  await s.ready;
  assert.equal(s.week().totalMs, 900);
  s.note({ ...song(2), at: start + 900, ms: 400 });
  await s.dispose();
  assert.equal(file.get(2).v, 100);
  s = open();
  await s.ready;
  assert.equal(s.week().totalMs, 1300);
  await s.dispose();
  s = open();
  await s.erase();
  assert.equal(s.week().totalMs, 0);
  assert.equal(file.size, 0);
  await s.dispose();
});

test('five years at 16 hours/day, 3 minute songs, 12000 distinct tracks', async () => {
  const e = setup(), storage = disk();
  const options = { storage, account: 'bench' };
  const s = e.create(options);
  await s.ready;
  const count = 1826 * 320;
  const catalog = Array.from({ length: 12000 }, (_, i) => ({
    ...song(String(i).padStart(22, '0')), artist: 'Artist number ' + (i % 2000),
    album: 'spotify:album:' + String(i >> 2).padStart(22, '0'),
    cover: 'spotify:image:' + String(i >> 2).padStart(40, '0'),
    context: 'spotify:playlist:' + String(i % 30).padStart(22, '0'),
  }));
  const t = performance.now();
  for (let i = 0; i < count; i++) {
    const at = start - 1826 * dayMs + Math.floor(i / 320) * dayMs + (i % 320) * 180000;
    s.note({ ...catalog[i % catalog.length], at, ms: 180000 });
  }
  const ingest = performance.now() - t;
  await s.dispose();
  const file = [...storage.files.values()][0];
  const bytes = [...file].reduce((n, pair) => n + serialize(pair).length, 0);
  const loadStart = performance.now(), r = e.create(options);
  await r.ready;
  const load = performance.now() - loadStart;
  assert.equal(r.contexts().reduce((n, a) => n + a.ms, 0), count * 180000);
  const reads = [];
  for (let i = 0; i < 10000; i++) {
    const before = performance.now();
    const w = r.week();
    reads.push(performance.now() - before);
    assert.ok(w.songs > 0);
  }
  reads.sort((a,b) => a-b);
  const archive = r.weeks();
  assert.ok(archive.length >= 260);
  assert.equal(archive.reduce((n, w) => n + w.totalMs, r.week().totalMs), count * 180000);
  assert.equal(archive.reduce((n, w) => n + w.songs, r.week().songs), count);
  assert.equal(r.contexts().reduce((n, a) => n + a.plays, 0), count);
  console.log({ count, bytes, ingestMs: ingest, reloadMs: load, p99ReadMs: reads[9900], maxReadMs: reads.at(-1),
    pages: file.size, maxCloneMs: Math.max(...storage.writes) });
  assert.ok(bytes < 24 * 1024 * 1024);
  assert.ok(reads[9900] < 1);
  await r.dispose();
});

test('the shipped wrapper, native updates, Connect transfer, podcast speed and stale end ticks', () => {
  const e = setup(), s = e.create(), page = e.w;
  // Use the same event bridge that Spotify actually loads, including its 100 ms
  // progress calculation and the event listener list shared across replacements.
  const wrapper = file => readFileSync(new URL('../patcher/src/jsHelper/spicetifyWrapper/' + file, import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '');
  page.window = page;
  page.Event = Event;
  page.Date = { now: e.now };
  page.waitFor = () => new Promise(() => {});
  const handlers = new Set();
  const api = {
    _events: { addListener: (_, f) => handlers.add(f), removeListener: (_, f) => handlers.delete(f) },
    _state: { item: song(), timestamp: start, positionAsOfTimestamp: 0, duration: 1000, isPaused: false },
  };
  const update = patch => {
    api._state = { ...api._state, ...patch };
    for (const fn of handlers) fn({ data: api._state });
  };
  runInNewContext(wrapper('core.js'), page);
  const sp = page.Spicetify;
  sp.Platform = { PlayerAPI: api, UserAPI: { _product_state: {} }, PlaybackAPI: { _volume: 1 } };
  sp.Player.origin = api;
  runInNewContext(wrapper('player-events.js'), page);
  const stop = page.TessListening.track(s, sp);
  e.advance(500);
  update({ isBuffering: true });
  e.advance(1000);
  update({ isBuffering: false, positionAsOfTimestamp: 500, timestamp: e.now() });
  e.advance(500);
  e.advance(500);
  assert.equal(s.week().totalMs, 1000);
  sp.Platform.PlaybackAPI._state = { localDeviceId: 'here', activeDevice: { id: 'away' } };
  update({ item: song(2), timestamp: e.now(), positionAsOfTimestamp: 0 });
  e.advance(500);
  assert.equal(s.week().totalMs, 1000);
  sp.Platform.PlaybackAPI._state.activeDevice.id = 'here';
  update({ item: { uri: 'spotify:episode:test' }, speed: 2, timestamp: e.now(), duration: 60000 });
  e.advance(1000);
  assert.equal(s.week().podcasts.totalMs, 1000);
  sp.Player = { ...sp.Player };
  e.advance(100);
  e.advance(1000);
  assert.equal(s.week().podcasts.totalMs, 2000);
  assert.equal(sp.Player.eventListeners.onprogress.length, 1);
  stop();
  assert.equal(handlers.size, 1);
  assert.equal(sp.Player.eventListeners.onprogress.length, 0);
});

test('erase mid-song drops the baseline, and only new playback comes back', async () => {
  const { tick, store, total } = rig();
  tick(1000);
  await store.erase();
  tick(500);
  assert.equal(total(), 0);
  tick(1000);
  assert.equal(total(), 1000);
  await store.dispose();
  tick(1000);
  assert.equal(total(), 1000);
});

test('late metadata is filled, and an unavailable database leaves a working memory store', async () => {
  const e = setup();
  const s = e.create({ account: 'offline', storage: { open() { throw Error('unavailable'); } } });
  await s.ready;
  const p = player();
  p.data.item = { uri: song().uri };
  e.w.TessListening.track(s, { Player: p });
  e.advance(1000);
  p.pos = 1000;
  p.emit();
  p.data.item = song();
  e.advance(1000);
  p.pos = 2000;
  p.emit();
  assert.equal(s.week().segments[0].name, song().name);
  assert.equal(s.week().totalMs, 2000);
  assert.equal(await s.erase(), false);
  await s.dispose();
});

test('sub-millisecond clock phase changes do not fragment a continuous song into hundreds of spans', async () => {
  const e = setup(), storage = disk();
  const s = e.create({ account: 'timing', storage });
  await s.ready;
  const p = player();
  e.w.TessListening.track(s, { Player: p });
  for (let i = 0; i < 1800; i++) {
    e.advance(i % 2 ? 100.2 : 99.8, 100);
    p.pos += 100;
    p.emit();
  }
  assert.equal(s.week().totalMs, 180000);
  await s.dispose();
  const pages = [...storage.files.values()][0];
  assert.equal(pages.get(0).data.length, 6);
});

test('worker checkpoints, blocked workers and an erase racing an in-flight batch', async () => {
  for (const blocked of [true, false]) {
    const e = setup(), storage = disk();
    e.w.indexedDB = storage;
    let closed = 0, posts = 0;
    class Worker {
      constructor(body) {
        this.self = { postMessage: data => queueMicrotask(() => this.onmessage({ data })) };
        runInNewContext(body, { self: this.self, indexedDB: storage });
      }
      postMessage(data) {
        posts++;
        queueMicrotask(() => blocked ? this.onerror() : this.self.onmessage({ data: structuredClone(data) }));
      }
      terminate() { closed++; }
    }
    class Blob { constructor(parts) { this.code = parts.join(''); } }
    const URL = { createObjectURL: blob => blob.code, revokeObjectURL() {} };
    runInNewContext(script, { window: e.w, Intl, Date, Uint32Array, Worker, URL, Blob });
    const s = e.w.TessListening.create({ now: e.now, account: 'worker' });
    await s.ready;
    s.note({ ...song(), at: start, ms: 1000 });
    e.advance(15000);
    e.advance(5);
    assert.equal(posts, 1);
    await s.erase();
    await s.dispose();
    assert.equal(closed, 1);
    assert.equal([...storage.files.values()][0].size, 0);
  }
});

test('hidden minute ticks survive drift, sleep is excluded, and the last tick stops at the end', () => {
  const { tick, total } = rig();
  tick(60000, 60000, 60012);
  assert.equal(total(), 60000);
  tick(20, 20000, 60000);
  assert.equal(total(), 60000);
  tick(60000);
  tick(60000);
  assert.equal(total(), 160000);
});

test('quiet transitions close the previous song in the previous context, including its last seconds', () => {
  const { p, advance, store, total } = rig();
  advance(47000);
  p.data.context = { uri: 'spotify:playlist:next' };
  p.change(song(2), 170000);
  advance(30000);
  p.change(song(3));
  assert.equal(total(), 57000);
  const [a, b] = store.week().segments;
  assert.equal(a.context, song().context);
  assert.equal(a.name, song().name);
  assert.equal(a.ms, 47000);
  assert.equal(b.ms, 10000);
  assert.equal(b.context, 'spotify:playlist:next');
  for (const flag of ['isMuted', 'isRemote', 'isBuffering', 'isPaused']) {
    advance(3000);
    p.data[flag] = true;
    p.emit('onplaypause');
    advance(6000);
    p.data[flag] = false;
    p.emit('onplaypause');
  }
  assert.equal(total(), 69000);
  advance(4000);
  p.change({ uri: 'spotify:ad:break' });
  assert.equal(total(), 73000);
});

test('forward and backward seek and resync retain the audible interval, stalls only credit movement', () => {
  const { tick, total } = rig();
  tick(1500, 1700);
  tick(2000, 75000);
  tick(4000, -60000);
  assert.equal(total(), 7500);
  tick(2000, 800);
  tick(1500, 0);
  assert.equal(total(), 8300);
});

test('typed notifications distinguish load, song, idle, progress and erase and fold ten ticks per second', async () => {
  const e = setup(), storage = disk(), store = e.create({ storage, account: 'events' });
  const events = [];
  store.subscribe(event => events.push(event?.type));
  await store.ready;
  const p = player();
  let notes = 0;
  const note = store.note;
  store.note = (...args) => { notes++; note(...args); };
  e.w.TessListening.track(store, { Player: p });
  for (let i = 0; i < 30; i++) { e.advance(100); p.pos += 100; p.emit(); }
  assert.equal(notes, 3);
  assert.equal(events.join(), 'load,song,progress,progress,progress');
  e.advance(100);
  p.data.isPaused = true;
  p.emit('onplaypause');
  assert.equal(store.week().totalMs, 3100);
  assert.equal(events.at(-1), 'idle');
  p.data.isPaused = false;
  p.change(song(2));
  assert.equal(events.at(-1), 'song');
  await store.erase();
  assert.equal(events.at(-1), 'erase');
  await store.dispose();
});

test('15 second checkpoints, explicit song and pause saves, hide and pagehide flush pending progress', async () => {
  const e = setup(), storage = disk(), p = player();
  const doc = e.w.document = new EventTarget();
  const store = e.create({ storage, account: 'save' });
  await store.ready;
  e.w.TessListening.track(store, { Player: p });
  const seconds = async n => {
    for (let i = 0; i < n; i++) {
      e.advance(1000);
      p.pos += 1000;
      p.emit();
      await turn();
    }
  };
  await seconds(14);
  assert.equal(storage.writes.length, 0);
  await seconds(1);
  e.advance(5);
  await turn();
  assert.ok(storage.writes.length);
  async function saves(trigger) {
    await seconds(2);
    const before = storage.writes.length;
    trigger();
    await turn();
    assert.ok(storage.writes.length > before);
  }
  await saves(() => p.change(song(2)));
  await saves(() => { p.data.isPaused = true; p.emit('onplaypause'); });
  p.data.isPaused = false;
  p.emit('onplaypause');
  await saves(() => { doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange')); });
  await saves(() => { e.advance(250); p.pos += 250; e.w.dispatchEvent(new Event('pagehide')); });
  const restored = setup().create({ storage, account: 'save' });
  await restored.ready;
  assert.equal(restored.week().totalMs, 23250);
  await restored.dispose();
  await store.dispose();
});

test('30 seconds or half a short song counts once in every view, even across a pause and reload', async () => {
  const e = setup(), storage = disk(), opts = { storage, account: 'counts' };
  const store = e.create(opts);
  await store.ready;
  const p = player();
  e.w.TessListening.track(store, { Player: p });
  function progress(ms) { e.advance(ms); p.pos += ms; p.emit(); }
  progress(2000);
  assert.equal(store.week().songs, 0);
  p.change(song(2));
  progress(17000);
  p.data.isPaused = true;
  p.emit('onplaypause');
  e.advance(50000);
  p.data.isPaused = false;
  p.emit('onplaypause');
  progress(12000);
  assert.equal(store.week().songs, 0);
  progress(1000);
  progress(30000);
  assert.equal(store.week().songs, 1);
  p.data.duration = 40000;
  p.change(song(3));
  progress(19000);
  assert.equal(store.week().songs, 1);
  progress(1000);
  function verify(s) {
    assert.equal(s.week().songs, 2);
    assert.equal(s.week().totalMs, 82000);
    assert.equal(s.day().songs, 2);
    assert.equal(s.week().days[2].songs, 2);
    assert.equal(s.week().contexts[0].plays, 2);
    assert.equal(s.contexts()[0].plays, 2);
    assert.equal(s.contexts(s.week())[0].plays, 2);
    assert.equal(s.top(null, 'artist')[0].plays, 2);
    assert.equal(s.top(null, 'track').find(x => x.uri === song().uri).plays, 0);
  }
  verify(store);
  await store.dispose();
  const restored = e.create(opts);
  await restored.ready;
  verify(restored);
  e.advance(7 * dayMs);
  assert.equal(restored.weeks()[0].songs, 2);
  await restored.dispose();
});

test('the same random state changes agree at 100 ms, 1 s and 60 s progress intervals', () => {
  let seed = 7243;
  const random = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n);
  const plans = Array.from({ length: 60 }, () => Array.from({ length: 5 }, () =>
    ({ ms: 100 + random(72000), action: random(5), seek: random(100000) })));
  function replay(period) {
    const { p, advance, store, total } = rig();
    let wall = 0, expected = 0;
    const songs = [];
    p.data.duration = 900000;
    for (const [i, plan] of plans.entries()) {
      p.data.isPaused = p.data.isBuffering = p.data.isRemote = false;
      p.change(song('random' + i));
      const before = total(), expectedBefore = expected;
      for (const { ms, action, seek } of plan) {
        const audible = !p.data.isPaused && !p.data.isBuffering && !p.data.isRemote;
        for (let left = ms; left > 0; left -= period) {
          const step = Math.min(left, period);
          advance(step);
          wall += step;
          if (audible) { p.pos += step; expected += step; }
          if (left >= period) p.emit();
          assert.ok(total() <= wall);
        }
        if (action < 3) {
          const flag = ['isPaused', 'isBuffering', 'isRemote'][action];
          p.data[flag] = !p.data[flag];
        } else if (action === 3) p.pos = seek;
        else p.pos += 230;
        p.emit('onplaypause');
      }
      p.change({ uri: 'spotify:ad:break' });
      assert.ok(total() <= wall);
      songs.push(total() - before);
      assert.ok(Math.abs(songs.at(-1) - (expected - expectedBefore)) <= 1000, 'audible time for song ' + i);
    }
    assert.ok(Math.abs(total() - expected) <= plans.length * 1000);
    return songs;
  }
  const fast = replay(100);
  for (const period of [1000, 60000]) {
    const slow = replay(period);
    const maxDifference = Math.max(...slow.map((value, i) => Math.abs(value - fast[i])));
    console.log({ period, songs: plans.length, maxDifferenceMs: maxDifference });
    assert.ok(maxDifference <= 1000);
  }
});

test('context-only change and same-song repeat close the prior play without a progress tick', () => {
  const { p, store, advance } = rig();
  advance(35000);
  p.data.context = { uri: 'spotify:album:other' };
  p.pos = 35000;
  p.emit('songchange');
  advance(145000);
  p.data.repeat = 2;
  p.pos = 0;
  p.emit('songchange');
  advance(2000);
  p.change(song(5));
  const week = store.week();
  assert.equal(week.segments.map(x => x.ms).join(), '35000,145000,2000');
  assert.equal(week.songs, 2);
  assert.equal(week.contexts[0].ms, 35000);
  assert.equal(week.contexts[1].ms, 147000);
});

test('one count at the threshold across midnight, a second span and a database page boundary', async () => {
  const e = setup(), storage = disk(), opts = { storage, account: 'range' };
  const s = e.create(opts);
  await s.ready;
  for (let i = 0; i < 255; i++) s.note({ ...song(7), at: start - 255 + i, ms: 1 });
  e.advance(12 * 3600000 - 20000);
  const p = player();
  e.w.TessListening.track(s, { Player: p });
  e.advance(15000);
  p.pos = 15000;
  p.data.isPaused = true;
  p.emit('onplaypause');
  e.advance(6000);
  p.data.isPaused = false;
  p.emit('onplaypause');
  e.advance(20000);
  p.pos = 35000;
  p.emit();
  const threshold = e.now() - 5000;
  const verify = store => {
    assert.equal(store.day('2026-03-04').songs, 0);
    assert.equal(store.day('2026-03-05').songs, 1);
    assert.equal(store.week().songs, 1);
    assert.equal(store.contexts({ end: threshold - 1 })[0].plays, 0);
    assert.equal(store.contexts({ start: threshold - 1, end: threshold })[0].plays, 1);
    assert.equal(store.contexts({ start: threshold })[0].plays, 0);
  };
  verify(s);
  await s.dispose();
  const r = e.create(opts);
  await r.ready;
  verify(r);
  await r.dispose();
});
