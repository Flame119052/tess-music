// node tools/test-taste.mjs. Same realm as the page, entirely generated data.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

export const window = {};
for (const name of ['listening', 'dial-pick', 'taste']) {
  const script = readFileSync(new URL('../theme/Tess/src/' + name + '.js', import.meta.url), 'utf8');
  Function('window', script)(window);
}
const day = 86400000, hour = 3600000;
const start = new Date(2026, 8, 21, 9).getTime(); // Monday
const song = n => ({ uri: 'spotify:track:' + n, artist: 'Artist ' + (n % 23), album: 'spotify:album:' + (n % 60),
  kind: 'track', title: 'Song ' + n, source: 'library', saved: true, durationMs: 180000 });
const songs = Array.from({ length: 5000 }, (_, i) => song(i));
function memory() {
  const data = new Map(), writes = [];
  return { data, writes, getItem: k => data.get(k),
    setItem: (k, v) => { writes.push({ key: k, value: v }); data.set(k, v); },
    removeItem: k => data.delete(k) };
}
function rig() {
  let time = start;
  const now = () => time, storage = memory();
  const listening = window.TessListening.create({ now, storage: null });
  const create = () => window.TessTaste.create({ listening, now, storage });
  const brain = create();
  return { brain, listening, create, storage, advance: ms => time += ms,
    hear(item, ms = 180000, context = '') {
      listening.note({ ...item, at: time, ms, context });
      time += ms;
    } };
}
const [a,b,c,d] = songs;

test('tail joins paused spans across a page, preserves duration and honours the bound', () => {
  const { brain, listening, hear } = rig();
  for (let i = 0; i < 255; i++) hear(a, 1000);
  const token = {};
  listening.note({ ...b, ms: 5000, at: start + 255000 }, token);
  listening.note({ ...b, ms: 60000, at: start + 266000 }, token);
  assert.deepEqual(listening.recent(1), [{ uri: b.uri, album: b.album, artist: b.artist, name: '', cover: '',
    context: '', ms: 65000, at: start + 255000, end: start + 326000, durationMs: 180000 }]);
  assert.equal(listening.recent(0).length, 0);
  assert.deepEqual(brain.order([]), []);
});

test('honest cold start, saves, queue, pins, skips, limited exposure and elapsed time', () => {
  const { brain, advance, hear } = rig();
  const items = [a, { ...b, pinned: true }, { ...c, addedAt: start - day }];
  assert.equal(brain.order(items)[0].reason, 'Pinned in your library');
  assert.equal(brain.explain(a.uri), 'From your library');
  brain.feedback({ type: 'save', uri: a.uri });
  assert.equal(brain.order(items)[0].item.uri, a.uri);
  brain.feedback({ type: 'unsave', uri: a.uri });
  brain.feedback({ type: 'queue', uri: a.uri });
  assert.ok(brain.order([b,a])[0].score > 4);
  hear(a, 6000);
  hear(b);
  advance(hour);
  assert.equal(brain.order(items)[0].item.uri, b.uri);
  assert.deepEqual(brain.session({ pool: [a,b] }).map(x => x.uri), [b.uri]);
  advance(91 * day);
  assert.equal(brain.order([a])[0].score, 4);
  assert.equal(brain.session({ pool: [a] })[0].uri, a.uri);
});

test('learns time and type of day per context, skips cool down, follows successful pairs', () => {
  const { brain, hear, advance } = rig();
  const x = 'spotify:playlist:morning', y = 'spotify:playlist:night';
  for (let i = 0; i < 5; i++) {
    hear(a, 180000, x); hear(b, 180000, x);
    advance(12 * hour - 360000);
    hear(c, 180000, y); hear(d, 180000, y);
    advance(12 * hour - 360000);
  }
  const both = [{ uri:x }, { uri:y }];
  assert.equal(brain.order(both)[0].item.uri, x);
  assert.match(brain.explain(x), /hour/);
  advance(12 * hour);
  assert.equal(brain.order(both)[0].item.uri, y);
  hear(a);
  assert.equal(brain.order([b])[0].reason, 'You’ve played this next');
  assert.equal(brain.session({ seed:a, pool:[a,b,c] })[0].uri, b.uri);
  for (let i = 0; i < 10; i++) hear(b);
  advance(hour);
  assert.equal(brain.session({ pool:[b] }).length, 0);
  assert.ok(brain.order([a,b])[0].item.uri === a.uri);
  assert.ok(brain.session({ pool:[{ ...d, artist:a.artist }], seed:a }).length === 0);
});

test('weekend and weekday choices diverge at the same hour', () => {
  const { brain, hear, advance } = rig();
  for (let i = 0; i < 14; i++) {
    if (i % 7 === 0 || i % 7 === 1) hear(a);
    else if (i % 7 === 5 || i % 7 === 6) hear(b);
    else hear(d);
    advance(day - 180000);
  }
  const difference = () => {
    const rows = brain.order([a,b]);
    return rows.find(r => r.item === a).score - rows.find(r => r.item === b).score;
  };
  const mon = difference();
  advance(5 * day);
  assert.ok(mon > difference());
});

test('hides beat pins, Dial and session constraints, survive reload and outlive cleared listening data', async () => {
  const { brain, create, storage, listening } = rig();
  brain.hide(a.uri);
  brain.hide('row:mix', [b.uri]);
  brain.hide('show');
  brain.dispose();
  const second = create();
  for (const surface of ['home','dial','sidebar']) {
    assert.deepEqual(second.order([{ ...a, pinned:true }, b, { ...c, kind:'show' },d], { surface }).map(x => x.item.uri), [d.uri]);
  }
  assert.equal(second.session({ pool:[a,b] }).length, 0);
  second.unhide(a.uri);
  assert.equal(second.session({ pool:[a,b] })[0].uri, a.uri);
  second.feedback({ type:'save', uri:c.uri });
  await listening.erase();
  assert.deepEqual(second.hides(), ['row:mix', 'show']);
  const third = create();
  assert.deepEqual(third.hides(), ['row:mix', 'show'], 'hides survive a cleared history and a restart');
  third.dispose();
  assert.ok(![...storage.data.values()].join().includes(c.uri), 'what was learned is gone');
  second.unhide('row:mix'); second.unhide('show');
  await listening.erase();
  assert.equal(storage.data.size, 0, 'nothing is kept when nothing is hidden');
  second.dispose();
  second.hide(a.uri);
  assert.deepEqual(second.order([a]), []);
  assert.equal(storage.data.size, 0);
});

test('sidebar holds the existing order through song, pin, input and clock changes until explicit refresh', () => {
  const { brain, hear, advance } = rig();
  const ids = list => brain.order(list, { surface:'sidebar' }).map(x => x.item.uri);
  assert.deepEqual(ids([a,b]), [a.uri,b.uri]);
  hear(b);
  advance(day);
  assert.deepEqual(ids([c,{...b,pinned:true},a]), [a.uri,b.uri,c.uri]);
  brain.refreshSidebar();
  assert.deepEqual(ids([a,b])[0], b.uri);
  brain.hide(b.uri);
  assert.deepEqual(ids([b,a]), [a.uri]);
});

test('a short sidebar skips absent picks and uses the first current copy of each song', () => {
  const { brain } = rig();
  const picks = list => brain.order(list, { surface:'sidebar', limit:2 }).map(x => x.item);
  assert.deepEqual(picks([a,b]), [a,b]);
  const renamed = { ...b, name:'Renamed' };
  assert.deepEqual(picks([c,renamed,b]), [renamed,c]);
  assert.deepEqual(picks([c,b,a]), [a,b]);
});

test('shared desktop scoring reaches the Dial before its selection pass', () => {
  const { brain, hear, advance } = rig();
  const pool = songs.slice(0, 40);
  const order = () => brain.order(pool, { surface:'dial' });
  const absent = pool.find(x => !order().some(t => t.item.uri === x.uri));
  hear(absent); advance(2 * hour);
  assert.equal(order()[0].item.uri, absent.uri);
  assert.match(order()[0].reason, /most/);
  assert.deepEqual(order(), order());
});

test('DJ is deterministic, spaces radio picks, rests skipped artists and changes direction on two skips', () => {
  const { brain } = rig();
  const pool = songs.slice(0, 50).map((x,i) => ({...x, source:i < 25 ? 'library':'radio',
    saved:i < 25, genre:i < 8 ? 'soul':'rock' }));
  const set = () => brain.session({ pool, length:12 });
  const rows = set();
  assert.deepEqual(rows, set());
  assert.equal(new Set(rows.map(r => r.uri)).size, 12);
  const tracks = rows.map(r => pool.find(x => x.uri === r.uri));
  assert.deepEqual(tracks.flatMap((t,i) => t.source === 'radio' ? [i] : []), [3,8]);
  for (let i = 1; i < tracks.length; i++) assert.notEqual(tracks[i-1].artist, tracks[i].artist);
  brain.feedback({ type:'skip', ...a, genre:'soul' });
  assert.ok(!set().some(r => r.uri === a.uri));
  brain.feedback({ type:'skip', ...b, genre:'soul' });
  assert.equal(pool.find(x => x.uri === set()[0].uri).genre, 'rock');
  assert.equal(set().some(x => pool.find(t => t.uri === x.uri).source === 'radio'), false);
  assert.deepEqual(brain.session({ pool:pool.slice(25) }), []);
});

test('cold, blocked and switched accounts stay isolated', () => {
  const storage = memory();
  window.localStorage = storage;
  const api = window.TessTaste;
  api.hide(a.uri);
  assert.equal(storage.data.size, 0);
  window.__tessListening = { account:'one' };
  api.hide(b.uri);
  window.__tessListening = { account:'two' };
  assert.deepEqual(api.hides(), []);
  window.__tessListening = { account:'one' };
  assert.deepEqual(api.hides(), [b.uri]);
  const blocked = api.create({ storage:{ getItem(){ throw Error(); }, setItem(){ throw Error(); } } });
  blocked.hide(a.uri);
  assert.equal(blocked.order([a]).length, 0);
  api.dispose();
});

test('cost per request, including fresh scores for every library row and every DJ plan', () => {
  const { brain, hear } = rig();
  for (let i = 0; i < 800; i++) hear(songs[i]);
  const library = songs.slice(0,1000);
  function time(fn) {
    for (let i = 0; i < 20; i++) fn();
    const samples = [];
    for (let i = 0; i < 41; i++) {
      const t = performance.now(); fn(); samples.push(performance.now()-t);
    }
    samples.sort((a,b) => a-b);
    return { median:samples[Math.floor(samples.length / 2)].toFixed(3), p95:samples[Math.ceil(samples.length * .95) - 1].toFixed(3) };
  }
  const home = time(() => brain.order(library));
  const sidebar = time(() => { brain.refreshSidebar(); brain.order(library, { surface:'sidebar' }); });
  const dial = time(() => brain.order(library, { surface:'dial' }));
  const dj = time(() => brain.session({ pool:songs }));
  console.log({ home, sidebar, dial, dj });
  // Charge the first call for rebuilding both the song and context
  // weights. Advance the clock beyond the cached minute on each request.
  const plays = Array.from({ length:800 }, (_,i) => ({
    uri:songs[i%48].uri, context:'spotify:album:' + (i%48),
    at:start - (800-i)*300000, ms:180000, durationMs:180000,
  }));
  for (const useModel of [false,true]) {
    let at = start;
    const instance = window.TessTaste.create({ listening:{ recent:() => plays }, now:() => at, useModel });
    const rebuild = time(() => { at += 60000; instance.order(library); });
    const warm = time(() => instance.order(library));
    console.log({ useModel, rebuild, warm });
  }
  if (process.platform === 'darwin') {
    for (const surface of [home, sidebar, dial]) assert.ok(+surface.median < 2);
    assert.ok(+dj.median < 10);
  }
});

test('the arc uses measured energy, respects collaborators and will not end on radio', () => {
  const brain = window.TessTaste.create({ now:() => start });
  const seed = { ...a, artists:[{ name:a.artist },{ name:b.artist }] };
  const low = { ...c, energy:0.22 }, high = { ...d, energy:0.8 };
  assert.deepEqual(brain.session({ pool:[b], seed }), []);
  assert.equal(brain.session({ pool:[low,high], mood:'upbeat' })[0].uri, high.uri);
  assert.equal(brain.session({ pool:[low,high], mood:'calm' })[0].uri, low.uri);
  assert.equal(brain.session({ pool:[low,{ ...high,artist:low.artist,source:'radio' }], offset:3 })[0].uri,low.uri);
});

test('the model is optional for sparse accounts and never leaks through a hide', () => {
  const { brain, hear, advance } = rig();
  for (let i=0; i<30; i++) { hear(i%2 === 0 ? a : b); advance(hour); }
  advance(2 * day);
  const pool = [a,b,c];
  assert.ok([a,b].includes(brain.order(pool)[0].item));
  brain.hide(a.uri); brain.hide(b.uri);
  assert.deepEqual(brain.order(pool).map(x => x.item.uri),[c.uri]);
  assert.deepEqual(brain.session({pool}).map(x => x.uri),[c.uri]);
});

test('first day, feedback, hide, reload and a clean start agree across all four surfaces', async () => {
  const { brain, create, listening, hear, advance, storage } = rig();
  const pool = [a,b,{ ...c,pinned:true },d];
  function check(api, first, reason, absent = []) {
    api.refreshSidebar(); // equivalent to closing and reopening the sidebar
    const views = ['sidebar','home','dial'].map(surface => api.order(pool,{ surface })
      .map(row => ({ uri:row.item.uri, reason:row.reason })));
    views.push(api.session({ pool }));
    for (const view of views) {
      assert.equal(view[0].uri,first.uri);
      assert.equal(view[0].reason,reason);
      assert.ok(view.every(row => !absent.includes(row.uri)));
    }
  }
  check(brain,c,'Pinned in your library');
  brain.feedback({ type:'save', uri:b.uri });
  check(brain,b,'You saved this');
  brain.feedback({ type:'queue', uri:a.uri });
  brain.feedback({ type:'queue', uri:a.uri });
  check(brain,a,'You queued this');
  brain.feedback({ type:'skip', uri:a.uri });
  check(brain,b,'You saved this');
  brain.hide('pick:' + b.uri,[b.uri]);
  const reloaded = create();
  check(reloaded,c,'Pinned in your library',[b.uri]);
  hear(d); advance(2 * hour);
  check(reloaded,d,'You played most of this',[b.uri]);
  await listening.erase();
  assert.equal(reloaded.explain(d.uri),'');
  check(reloaded,c,'Pinned in your library',[b.uri]);
  check(create(),c,'Pinned in your library',[b.uri]);
});

test('DJ learns artist transitions without audio features and honours replay and discovery limits', () => {
  const { brain, hear } = rig();
  hear(a); hear(b);
  const seed = { ...a, uri:'spotify:track:seed' };
  const sibling = { ...b, uri:'spotify:track:sibling' };
  const pool = [c,sibling];
  const next = brain.session({seed,pool})[0];
  assert.equal(next.uri,sibling.uri);
  assert.match(next.reason,/artists together/);
  const replay = brain.session({seed,pool,replay:c})[0];
  assert.equal(replay.uri,c.uri);
  assert.match(replay.reason,/replayed/);
  const radio = { ...d, source:'radio', tempo:170, genre:'pop', year:2020 };
  const plan = brain.session({seed:{...seed, tempo:85, genre:'jazz', year:1960},pool:[...pool,radio],offset:3});
  assert.ok(!plan.some(p => p.uri === radio.uri));
  assert.equal(brain.session({seed,pool:[...pool,radio],offset:3,recent:[radio]})[0].uri,sibling.uri);
});

test('DJ discoveries survive restart, wait one or two days, then three, and erase with listening', async () => {
  const { brain, create, listening, advance, storage } = rig();
  const heard = (api,song,ms,extra = {}) => api.feedback({ type:ms < 25000 ? 'skip':'finish',
    uri:song.uri, artist:song.artist, discovery:{...song,source:'related',saved:false},
    duration:180000, heard:ms, ...extra });
  heard(brain,a,170000);
  heard(brain,b,110000);
  heard(brain,c,7000);
  heard(brain,d,46000);
  brain.feedback({type:'save',uri:d.uri});
  brain.dispose();
  const next = create();
  const due = () => next.rediscover().map(t => t.uri);
  assert.deepEqual(due(),[]);
  advance(day);
  assert.deepEqual(due(),[a.uri,d.uri]);
  const pool = [...songs.slice(5,20),{...a,source:'listening'},b,c,d];
  const retry = () => next.session({pool,offset:6,length:6})[0];
  assert.deepEqual(retry(),{uri:d.uri,reason:'A discovery you saved',discovery:true});
  next.hide(d.uri);
  assert.equal(retry().uri,a.uri);
  assert.ok(!next.session({pool}).some(x => [b.uri,c.uri,d.uri].includes(x.uri)));
  heard(next,a,160000);
  advance(day);
  assert.deepEqual(due(),[b.uri,d.uri]);
  advance(2*day);
  assert.deepEqual(due(),[b.uri,d.uri,a.uri]);
  heard(next,a,175000);
  advance(3*day);
  assert.ok(!due().includes(a.uri),'at most two scheduled returns');
  const other = window.TessTaste.create({storage,account:'someone else'});
  assert.deepEqual(other.rediscover(),[]);
  await listening.erase();
  assert.deepEqual(due(),[]);
  assert.deepEqual(create().rediscover(),[]);
  assert.ok(![...storage.data.values()].join('').includes(a.uri));
  assert.equal(next.hidden(d),true);
});

test('DJ responds to skip timing, replays, saves, artist, genre, decade and time of day', () => {
  const { brain, advance } = rig();
  const trial = (song,heard,extra = {}) => brain.feedback({ ...song, type:heard<25000?'skip':'finish',
    discovery:{...song,saved:false,source:'radio'}, heard, duration:180000, ...extra });
  const guest = (i,fields) => ({...songs[i],source:'radio',saved:false,...fields});
  const candidates = (x,y) => [guest(18,x),guest(19,y),...songs.slice(4,16)];
  const first = (x,y) => brain.session({pool:candidates(x,y),offset:3,length:9})[0]?.uri;
  trial(a,2000); trial(b,20000);
  advance(hour);
  assert.equal(first({artist:a.artist},{artist:b.artist}),songs[19].uri);
  assert.equal(brain.session({pool:candidates({},{}),offset:8,length:4})[0].discovery,undefined);
  trial(a,31000,{replayed:true,genre:'soul',discovery:{year:1982,source:'radio'}});
  trial(c,175000,{genre:'soul'});
  assert.equal(first({},{artist:a.artist}),songs[19].uri);
  assert.equal(first({},{year:1987}),songs[19].uri);
  assert.equal(first({genre:'rock'},{genre:'soul'}),songs[19].uri);
  assert.ok(brain.session({pool:candidates({},{}),offset:8,length:4})[0].discovery);
  advance(12*hour);
  trial(d,170000,{genre:'rock'});
  trial(songs[20],150000,{genre:'rock'});
  assert.equal(first({genre:'soul'},{genre:'rock'}),songs[19].uri);
  advance(12*hour);
  assert.equal(first({genre:'rock'},{genre:'soul'}),songs[19].uri);
  assert.ok(brain.rediscover().some(t => t.uri === a.uri && t.replayed));
});

test('bulk feedback keeps the exact stored JSON, order, trials, timestamps and hides of individual calls', () => {
  const events = [
    { type: 'save', uri: a.uri },
    { type: 'save', uri: a.uri, at: start + 5 },
    { type: 'unsave', uri: a.uri },
    { type: 'queue', uri: b.uri },
    { type: 'skip', uri: b.uri, artist: b.artist, genre: 'soul', album: b.album },
    { type: 'finish', uri: c.uri, artist: c.artist,
      discovery: { name: 'Song 2', cover: 'https://i.scdn.co/image/feed', year: 2020, tempo: 120, energy: 0.5, source: 'radio' },
      heard: 160000, duration: 180000 },
    { type: 'save', uri: c.uri },
    { type: 'unsave', uri: c.uri },
    { type: 'finish', uri: c.uri, artist: c.artist, discovery: { name: 'Song 2', source: 'radio' }, heard: 90000, duration: 180000 },
    { type: 'hide', uri: d.uri },
    { type: 'unhide', uri: d.uri },
    { type: 'hide', uri: d.uri },
    { type: 'save', uri: '' },
    { type: 'other', uri: a.uri },
    null,
  ];
  const clock = () => { let n = 0; return () => start + (++n) * 7; };
  const singleStorage = memory(), bulkStorage = memory();
  const single = window.TessTaste.create({ now: clock(), storage: singleStorage });
  for (const event of events) single.feedback(event);
  const bulk = window.TessTaste.create({ now: clock(), storage: bulkStorage });
  bulk.feedbackMany(events.map(event => event && { ...event }));
  const key = 'tess:taste:1:';
  const expected = singleStorage.data.get(key);
  assert.equal(bulkStorage.data.get(key), expected, 'the stored JSON is byte for byte the same');
  const state = JSON.parse(expected);
  assert.deepEqual(state.events.map(e => [e.type, e.uri]), [
    ['save', a.uri], ['save', a.uri], ['unsave', a.uri], ['queue', b.uri], ['skip', b.uri],
    ['finish', c.uri], ['save', c.uri], ['unsave', c.uri], ['finish', c.uri],
  ]);
  assert.deepEqual(state.events.map(e => e.at), [
    start + 7, start + 5, start + 14, start + 21, start + 28, start + 35, start + 42, start + 49, start + 56,
  ]);
  assert.equal(state.trials.length, 1);
  assert.equal(state.trials[0].uri, c.uri);
  assert.equal(state.trials[0].saved, false);
  assert.equal(state.trials[0].plays, 2);
  assert.deepEqual(state.hides, [[d.uri, []]]);
  assert.equal(singleStorage.writes.length, 12);
  assert.equal(bulkStorage.writes.length, 1, 'one synchronous write for the whole batch');
  const emptyStorage = memory();
  const empty = window.TessTaste.create({ now: clock(), storage: emptyStorage });
  empty.feedbackMany([null, {}, { type: 'save', uri: '' }, { type: 'other', uri: a.uri }]);
  assert.equal(emptyStorage.writes.length, 0, 'a batch with no valid feedback writes nothing');
});

test('bulk feedback survives throwing storage, isolated bad events and a cap over 400', () => {
  const writes = [];
  let fail = true;
  const storage = {
    getItem() { return null; },
    setItem(key, value) { writes.push({ key, value }); if (fail) throw new Error('quota'); },
    removeItem() { throw new Error('denied'); },
  };
  const brain = window.TessTaste.create({ now: () => start, storage });
  assert.doesNotThrow(() => brain.feedbackMany([
    { type: 'save', uri: a.uri },
    { get type() { throw new Error('bad event'); } },
    { type: 'save', uri: b.uri },
    { type: 'unsave', uri: a.uri },
  ]));
  assert.equal(writes.length, 2, 'one attempt and one synchronous retry even though the store threw');
  assert.equal(writes[0].value, writes[1].value, 'the retry writes the same snapshot');
  const first = JSON.parse(writes[0].value);
  assert.deepEqual(first.events.map(e => [e.type, e.uri]), [['save', a.uri], ['save', b.uri], ['unsave', a.uri]]);
  assert.equal(brain.order([a, b, c])[0].item.uri, b.uri, 'all events still applied in memory');
  fail = false;
  brain.feedback({ type: 'save', uri: c.uri });
  assert.equal(writes.length, 3, 'the next single feedback writes once');
  assert.deepEqual(JSON.parse(writes[2].value).events.map(e => e.uri), [a.uri, b.uri, a.uri, c.uri]);
  const brokenLoad = window.TessTaste.create({
    now: () => start,
    storage: { getItem() { throw new Error('unreadable'); }, setItem() { throw new Error('full'); }, removeItem() {} },
  });
  assert.doesNotThrow(() => brokenLoad.feedbackMany([{ type: 'unsave', uri: a.uri }]));

  const big = memory();
  const capped = window.TessTaste.create({ now: () => start, storage: big });
  const uris = Array.from({ length: 500 }, (_, i) => 'spotify:track:bulk' + String(i).padStart(4, '0'));
  capped.feedbackMany(uris.map(uri => ({ type: 'unsave', uri })));
  assert.equal(big.writes.length, 1);
  const stored = JSON.parse(big.data.get('tess:taste:1:'));
  assert.deepEqual(stored.events.map(e => e.uri), uris.slice(100));
});

test('bulk feedback is per account, and single-item feedback still writes at once', () => {
  const storage = memory();
  window.localStorage = storage;
  const api = window.TessTaste;
  api.dispose();
  window.__tessListening = { account: 'one' };
  const first = Array.from({ length: 420 }, (_, i) => 'spotify:track:acct' + String(i).padStart(4, '0'));
  api.feedbackMany(first.map(uri => ({ type: 'unsave', uri })));
  assert.equal(storage.writes.length, 1);
  assert.equal(storage.writes[0].key, 'tess:taste:1:one');
  const one = storage.data.get('tess:taste:1:one');
  assert.equal(JSON.parse(one).events.length, 400);
  window.__tessListening = { account: 'two' };
  api.feedbackMany([{ type: 'save', uri: b.uri }]);
  assert.equal(storage.writes.length, 2);
  assert.equal(storage.writes[1].key, 'tess:taste:1:two');
  assert.deepEqual(JSON.parse(storage.data.get('tess:taste:1:two')).events.map(e => [e.type, e.uri]), [['save', b.uri]]);
  window.__tessListening = { account: 'one' };
  assert.equal(storage.data.get('tess:taste:1:one'), one, 'the other account stays untouched');
  const before = storage.writes.length;
  api.feedback({ type: 'save', uri: c.uri });
  assert.equal(storage.writes.length, before + 1);
  api.feedback({ type: 'unsave', uri: c.uri });
  assert.equal(storage.writes.length, before + 2);
  const last = JSON.parse(storage.data.get('tess:taste:1:one'));
  assert.equal(last.events.length, 400);
  assert.deepEqual(last.events.slice(-2).map(e => [e.type, e.uri]), [['save', c.uri], ['unsave', c.uri]]);
  window.__tessListening = {};
  const anonymous = storage.writes.length;
  assert.doesNotThrow(() => api.feedbackMany([{ type: 'save', uri: a.uri }]));
  assert.equal(storage.writes.length, anonymous, 'no account never writes to disk');
  api.dispose();
  delete window.__tessListening;
});

test('huge accounts keep prior trials and hides while a 5,000-URI bulk event writes once', () => {
  const storage = memory();
  const key = 'tess:taste:1:';
  const oldTrials = Array.from({ length: 96 }, (_, i) => ({
    uri: 'spotify:track:Trial' + i, artist: 'Artist', at: start - i * 1000, value: 0.5,
    saved: false, early: false, plays: 1, share: 0.5,
  }));
  const oldEvents = Array.from({ length: 400 }, (_, i) => ({
    type: i % 2 ? 'save' : 'unsave', uri: 'spotify:track:Old' + i, at: start - 100000 - i,
  }));
  storage.data.set(key, JSON.stringify({ hides: [['spotify:artist:Hidden', []]], events: oldEvents, trials: oldTrials }));
  const uris = Array.from({ length: 5000 }, (_, i) => 'spotify:track:Huge' + String(i).padStart(5, '0'));
  const brain = window.TessTaste.create({ now: () => start, storage });
  brain.feedbackMany(uris.map(uri => ({ type: 'save', uri })));
  assert.equal(storage.writes.length, 1);
  const stored = JSON.parse(storage.data.get(key));
  assert.equal(stored.events.length, 400);
  assert.deepEqual(stored.events.map(e => e.uri), uris.slice(4600));
  assert.equal(stored.events.every(e => e.type === 'save' && e.at === start), true);
  assert.equal(stored.trials.length, 96);
  assert.equal(stored.trials[0].uri, oldTrials[0].uri);
  assert.deepEqual(stored.hides, [['spotify:artist:Hidden', []]]);
});

test('bulk feedback retries once synchronously when the first write throws', () => {
  const T = 1700000000000;
  const uris = Array.from({ length: 500 }, (_, i) => 'spotify:track:T' + String(i).padStart(21, '0'));
  assert.equal(uris[0].length, 36);
  const events = uris.map(uri => ({ type: 'save', uri }));
  const good = memory();
  const control = window.TessTaste.create({ now: () => T, storage: good, account: 'one' });
  control.feedbackMany(events);
  const expected = good.data.get('tess:taste:1:one');
  assert.equal(good.writes.length, 1, 'a successful bulk event still writes once');
  const attempts = [];
  const data = new Map();
  let fail = true;
  const storage = {
    getItem: k => data.get(k),
    setItem(k, v) {
      attempts.push({ key: k, value: v });
      if (fail) { fail = false; throw new Error('transient'); }
      data.set(k, v);
    },
    removeItem: k => data.delete(k),
  };
  const brain = window.TessTaste.create({ now: () => T, storage, account: 'one' });
  brain.feedbackMany(events);
  assert.equal(attempts.length, 2, 'one initial attempt and one synchronous retry');
  assert.deepEqual(attempts.map(x => x.key), ['tess:taste:1:one', 'tess:taste:1:one']);
  assert.equal(attempts[0].value, attempts[1].value);
  assert.equal(data.get('tess:taste:1:one'), expected, 'the recovered snapshot matches a first-try success');
  assert.equal(JSON.parse(expected).events.length, 400);
  assert.equal(JSON.parse(expected).events[0].uri, uris[100]);
  assert.equal(JSON.parse(expected).events[399].uri, uris[499]);
  assert.equal(JSON.parse(expected).events.every(e => e.at === T), true);
  assert.equal(data.has('tess:taste:1:two'), false, 'the retry stays on its own account key');
});

test('persistent denial makes one bounded retry, keeps prior state and recovers on the next event', () => {
  const T = 1700000000000;
  const key = 'tess:taste:1:denied';
  const uris = Array.from({ length: 500 }, (_, i) => 'spotify:track:T' + String(i).padStart(21, '0'));
  const events = uris.map(uri => ({ type: 'save', uri }));
  const next = { type: 'queue', uri: 'spotify:track:next' };
  const priorState = JSON.stringify({
    hides: [['spotify:artist:Hidden', []]],
    events: [{ type: 'queue', uri: 'spotify:track:prior', at: T - 1000000 }],
    trials: [{ uri: 'spotify:track:trial1', artist: 'Artist', at: T - 2000000, value: 0.5,
      saved: false, early: false, plays: 1, share: 0.5 }],
  });
  const attempts = [];
  let deny = true;
  const data = new Map([[key, priorState]]);
  const storage = {
    getItem: k => data.get(k),
    setItem(k, v) { attempts.push({ key: k, length: v.length }); if (deny) throw new Error('denied'); data.set(k, v); },
    removeItem: k => data.delete(k),
  };
  const brain = window.TessTaste.create({ now: () => T, storage, account: 'denied' });
  brain.feedbackMany(events);
  assert.equal(attempts.length, 2, 'one retry for 500 events, never per-item retries');
  assert.deepEqual(attempts.map(a => a.key), [key, key]);
  assert.equal(data.get(key), priorState, 'durable preferences and prior snapshot are untouched');
  assert.deepEqual(brain.hides(), ['spotify:artist:Hidden']);
  deny = false;
  brain.feedback(next);
  assert.equal(attempts.length, 3, 'the next event makes one successful write');
  assert.equal(attempts[2].key, key);
  const good = memory();
  good.data.set(key, priorState);
  const control = window.TessTaste.create({ now: () => T, storage: good, account: 'denied' });
  control.feedbackMany(events);
  control.feedback(next);
  assert.equal(data.get(key), good.data.get(key), 'the next event persists the complete byte-identical state');
  const stored = JSON.parse(data.get(key));
  assert.equal(stored.events.length, 400);
  assert.equal(stored.events[0].uri, uris[101]);
  assert.equal(stored.events[398].uri, uris[499]);
  assert.equal(stored.events[399].uri, next.uri);
  assert.deepEqual(stored.hides, [['spotify:artist:Hidden', []]]);
  assert.equal(stored.trials.length, 1);
  assert.equal(stored.trials[0].uri, 'spotify:track:trial1');
});

test('quota ceiling makes one bounded retry, never writes truncated preferences, and recovers later', () => {
  const T = 1700000000000;
  const key = 'tess:taste:1:quota';
  const emptyKey = 'tess:taste:1:qempty';
  const uris = Array.from({ length: 500 }, (_, i) => 'spotify:track:T' + String(i).padStart(21, '0'));
  const events = uris.map(uri => ({ type: 'save', uri }));
  const next = { type: 'queue', uri: 'spotify:track:next' };
  const priorState = JSON.stringify({
    hides: [['spotify:artist:Hidden', []]],
    events: [{ type: 'queue', uri: 'spotify:track:prior', at: T - 1000000 }],
    trials: [{ uri: 'spotify:track:trial1', artist: 'Artist', at: T - 2000000, value: 0.5,
      saved: false, early: false, plays: 1, share: 0.5 }],
  });
  let ceiling = 20000;
  const limited = (initial) => {
    const data = new Map(initial ? [[key, initial]] : []);
    const attempts = [];
    const storage = {
      getItem: k => data.get(k),
      setItem(k, v) {
        const text = String(v);
        attempts.push({ key: k, length: text.length });
        if (text.length > ceiling) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
        data.set(k, v);
      },
      removeItem: k => data.delete(k),
    };
    return { data, attempts, storage };
  };
  const seeded = limited(priorState);
  const brain = window.TessTaste.create({ now: () => T, storage: seeded.storage, account: 'quota' });
  brain.feedbackMany(events);
  assert.equal(seeded.attempts.length, 2, 'one retry, not one write per URI');
  assert.equal(seeded.attempts[0].length > ceiling, true);
  assert.equal(seeded.attempts[1].length, seeded.attempts[0].length);
  assert.deepEqual(seeded.attempts.map(a => a.key), [key, key]);
  assert.equal(seeded.data.get(key), priorState, 'prior durable hides and trials are not replaced by truncated data');
  assert.deepEqual(brain.hides(), ['spotify:artist:Hidden']);

  const blank = limited(null);
  const empty = window.TessTaste.create({ now: () => T, storage: blank.storage, account: 'qempty' });
  empty.feedbackMany(events);
  assert.equal(blank.attempts.length, 2);
  assert.deepEqual(blank.attempts.map(a => a.key), [emptyKey, emptyKey]);
  assert.equal(blank.data.has(emptyKey), false, 'an empty account stores no truncated fallback');

  ceiling = 1e9;
  brain.feedback(next);
  empty.feedback(next);
  assert.equal(seeded.attempts.length, 3);
  assert.equal(blank.attempts.length, 3);
  const goodSeeded = memory();
  goodSeeded.data.set(key, priorState);
  const controlSeeded = window.TessTaste.create({ now: () => T, storage: goodSeeded, account: 'quota' });
  controlSeeded.feedbackMany(events);
  controlSeeded.feedback(next);
  assert.equal(seeded.data.get(key), goodSeeded.data.get(key));
  const goodEmpty = memory();
  const controlEmpty = window.TessTaste.create({ now: () => T, storage: goodEmpty, account: 'qempty' });
  controlEmpty.feedbackMany(events);
  controlEmpty.feedback(next);
  assert.equal(blank.data.get(emptyKey), goodEmpty.data.get(emptyKey));
  const recovered = JSON.parse(seeded.data.get(key));
  assert.deepEqual(recovered.hides, [['spotify:artist:Hidden', []]]);
  assert.equal(recovered.trials.length, 1);
  assert.equal(recovered.trials[0].uri, 'spotify:track:trial1');
  assert.equal(recovered.events.length, 400);
  assert.equal(recovered.events[399].uri, next.uri);
});
