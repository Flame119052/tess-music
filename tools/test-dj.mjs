// The real picker and controller with a generated player. No Spotify or network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
const window = {};
for (const name of ['taste', 'dj'])
  Function('window',readFileSync(new URL('../theme/Tess/src/'+name+'.js', import.meta.url),'utf8'))(window);
const flush = () => new Promise(resolve => setImmediate(resolve));
const song = n => ({ uri:'spotify:track:s'+n, artists:[{ name:'Singer '+n, uri:'spotify:artist:a'+n }],
  uid:'uid'+n, album:{ uri:'spotify:album:'+n }, duration:{ milliseconds:180000 } });
const saved = Array.from({ length:24 }, (_,i) => song(i));
function rig() {
  let now = 1000000000;
  const events = new Map(), writes = [], states = [], signals = [], lookups = [];
  const s = { item:song(99), at:0, local:true, remote:false, playing:true, repeat:0,
    context:'spotify:playlist:one', q:{queued:[],nextUp:[song(98)]} };
  const emit = type => events.get(type)?.();
  const on = (name, fn) => { events.set(name,fn); return () => events.delete(name); };
  const brain = window.TessTaste.create({ now:() => now });
  const link = {
    library:{ getTracks:async () => ({items:saved}) },
    player:{
      item:() => s.item, contextUri:() => s.context, data:() => ({isRemote:s.remote}),
      getRepeat:() => s.repeat, getDuration:() => 180000, getProgress:() => s.at,
      isPlaying:() => s.playing, on, next:() => writes.push('next'),
      playUri:async uri => { writes.push(uri); return !s.fail; },
    },
    queue:{ playback:() => s.q, on:fn => on('queue',fn) },
    graphql:{ has:() => true, request:async (name,{uri}) => {
      lookups.push(uri);
      assert.equal(name,'queryArtistOverview');
      const artistUnion = uri === 'spotify:artist:a99'
        ? { relatedContent:{ relatedArtists:{ items:[{uri:'spotify:artist:other'}] } } }
        : { discography:{ topTracks:{items:[{track:song(68)}]} } };
      return { data:{artistUnion} };
    } },
  };
  const dj = window.TessDJ.create({ link, taste:{ ...brain, feedback:e => { signals.push(e); brain.feedback(e); } },
    change:x => states.push(x), now:() => now });
  const change = item => { s.item = item; s.at = 0; emit('songchange'); };
  function accept() {
    const song = [...saved,{uri:'spotify:track:s68'},{uri:'spotify:track:s98'}].find(t => t.uri === writes.at(-1));
    assert.ok(song, 'requested an eligible song');
    change(song);
  }
  function tick(ms) { now += ms; if (s.playing) s.at += ms; emit('onprogress'); }
  return { dj, brain, s, emit, events, writes, states, signals, lookups, link, change, accept, tick };
}

test('nothing runs until start, two early skips change direction, next finish resets and stop leaves no queued work', async () => {
  const { dj, events, writes, states, signals, lookups, accept, tick } = rig();
  assert.equal(events.size + writes.length + lookups.length, 0);
  dj.start(); dj.start();
  await flush();
  assert.deepEqual(writes, [song(0).uri]);
  accept();
  assert.equal(states.at(-1).reason,'From your library');
  tick(6000); dj.next(); accept();
  assert.equal(writes.at(-1),song(2).uri, 'the second favourite stays in reserve for the last track');
  tick(8000); dj.next(); accept();
  assert.ok(+writes.at(-1).split(':s').at(-1) >= 10, 'a second skip reaches outside the leading cluster');
  assert.deepEqual(signals.map(e => e.type),['skip','skip']);
  tick(180000); accept();
  assert.equal(signals.at(-1).type,'finish');
  dj.stop(); tick(180000); dj.next();
  assert.equal(writes.length,4);
  assert.equal(events.size,0);
  assert.equal(states.at(-1).status,'idle');
});

test('queued occurrences before or during a set stay first, including the same URI twice', async () => {
  const { dj, s, writes, events, change, emit, accept, tick } = rig();
  const hand = { ...song(3), provider:'queue' };
  const repeat = { ...hand, uid:'second' };
  s.q.queued = [hand,repeat];
  dj.start(); await flush();
  assert.deepEqual(writes, []);
  s.q.queued.shift(); change(hand);
  tick(180000);
  assert.deepEqual(writes, []);
  s.q.queued.shift(); change(repeat);
  tick(180000);
  assert.equal(writes.length,1); accept();
  s.q.queued.push(hand); emit('queue'); tick(180000);
  assert.equal(writes.length,1);
  s.q.queued.shift(); change(hand);
  tick(180000);
  assert.equal(writes.length,2);
  dj.stop();
  assert.equal(events.size,0);
});

test('radio and related choices only enter slots four and nine and never send local history as seeds', async () => {
  const { dj, s, writes, lookups, accept, tick } = rig();
  s.context = 'spotify:station:artist:a99';
  dj.start(); await flush();
  for (let i=0; i<12; i++) { accept(); tick(180000); }
  assert.equal(writes.length,12);
  assert.equal(writes[3],song(98).uri);
  assert.equal(writes[8],song(68).uri);
  assert.equal(writes.at(-1),song(1).uri, 'lands on the reserved favourite');
  assert.deepEqual(lookups,['spotify:artist:a99','spotify:artist:other']);
  assert.equal(dj.active(),false);
});

test('native next replans, pause waits and a manual selection or Spotify DJ ends the set', async () => {
  for (const context of ['spotify:playlist:two','spotify:playlist:37i9dQZF1EYkqdzj48dyYq']) {
    const { dj, s, change, signals, tick, writes, accept, emit } = rig();
    dj.start(); await flush(); accept();
    tick(5000);
    s.playing = false; emit('onplaypause'); tick(90000);
    s.playing = true; emit('onplaypause');
    change(s.q.nextUp[0]);
    assert.equal(signals.at(-1).type,'skip');
    assert.equal(writes.length,2);
    accept();
    s.context = context; change(song(78)); tick(180000);
    assert.equal(dj.active(),false);
    assert.equal(writes.length,2);
  }
});

test('late answers, failed playback, missing queue and remote playback cannot restart a set', async () => {
  for (const mode of ['stop','remote','missing','fail','repeat','empty']) {
    const { dj, link, events, s, writes } = rig();
    let answer;
    if (mode === 'stop') link.library.getTracks = () => new Promise(resolve => answer = resolve);
    if (mode === 'empty') link.library.getTracks = async () => null;
    if (mode === 'remote') s.remote = true;
    if (mode === 'repeat') s.repeat = 2;
    if (mode === 'missing') s.q = null;
    if (mode === 'fail') s.fail = true;
    dj.start();
    if (mode === 'stop') { dj.dispose(); answer({items:saved}); }
    await flush();
    assert.equal(writes.length,mode === 'fail' ? 1 : 0,mode);
    assert.equal(events.size,0,mode);
    assert.equal(dj.active(),false,mode);
  }
});

test('only reads the native queue and immediately yields to Spotify DJ', async () => {
  const { dj, link, s, accept, tick, change, writes, events } = rig();
  const calls = [];
  for (const method of ['add','remove','clear','set','setQueue','addToQueue','removeFromQueue','skipToNext'])
    link.queue[method] = () => calls.push(method);
  const native = Object.freeze({ queued:Object.freeze([]), nextUp:Object.freeze([Object.freeze(song(88))]) });
  s.q = native;
  dj.start(); await flush(); accept(); tick(6000); dj.next(); accept();
  s.context = 'spotify:playlist:37i9dQZF1EYkqdzj48dyYq';
  change(native.nextUp[0]); tick(180000); dj.next(); dj.stop();
  assert.deepEqual(calls,[]);
  assert.equal(writes.length,2);
  assert.equal(s.q,native);
  assert.equal(events.size,0);
  assert.equal(dj.active(),false);
});
