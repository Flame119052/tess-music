// The song Tess shows must follow Spotify's player however slowly Spotify starts (#220).
// Runs the wrapper's real player code and the theme's real song code together; only Spotify itself is faked.
// Run: node tools/test-live-player.mjs
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const wrapper = (path) => read('patcher/src/jsHelper/spicetifyWrapper/' + path).replace(/^import .*$/gm, '').replace(/^export /gm, '');
const core = read('theme/Tess/src/core.js');
const between = (from, to) => {
  const a = core.indexOf(from), b = core.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `core.js still has "${from}" … "${to}"`);
  return core.slice(a, b);
};
const line = (start) => between(start, '\n');

// The parts of core.js that decide which song is shown. Drawing it is replaced by a record of what was shown.
const optional = (start, end) => (core.includes(start) ? between(start, end) : '');
const theme = `
  ${optional('const P = ', "  // origin exists only once")}
  let disposed = false;
  ${line('const safe = ')}
  ${optional('const later = ', '  const isPlaying = ')}
  ${line('const isPlaying = ')}
  ${optional('const soon = ', '\n')}
  ${line('const listen = ')}
  ${optional('const emitterTarget = ', '  const imageUrl = ')}
  ${line('const imageUrl = ')}
  ${line('const item = ')}
  ${line('const progress = ')}
  ${line('const duration = ')}
  ${line('const meta = ')}
  ${line('const artUrl = ')}
  ${optional('const songKey = ', '  function syncTrack() {')}
  ${between('let lyrics = ', 'let lastLine')}
  let lastLine = -2;
  ${between(core.includes('const lyricAnswers') ? 'const lyricAnswers' : 'async function loadLyrics(', '  // The same synced lines drive two views')}
  ${between('async function songVideo(', '  // Spotify keeps decoding its own Canvas')}
  function renderLyrics() { shownLyrics.push(lyrics.lines.map((l) => l.text).join('/')); }
  function syncTrack() {
    ${core.includes('shownSong = songKey();') ? 'shownSong = songKey();' : ''}
    shown.push({ title: meta().title || '', art: artUrl(), length: safe(() => P.getDuration(), 0) });
    songVideo(item()?.uri).then((id) => shownVideo.push(id));
    loadLyrics();
  }
  ${between(core.includes('let emptyTimer') ? 'let emptyTimer' : 'const onSong = ', '  // Requests made before')}
  syncTrack();
  ${optional('// Requests made before', '  // ---------------- library: a timeline')}
`;

const song = (n) => ({ uri: 'spotify:track:' + n, name: n, metadata: { title: n, image_url: 'spotify:image:' + n } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function spotify() {
  const events = new EventEmitter();
  const api = { _state: { item: null, isPaused: true, duration: 0 }, _events: events, seekTo() {} };
  const timers = new Set();
  const every = (fn, ms) => { const id = setInterval(fn, ms); timers.add(id); return id; };
  // the wrapper retries for ever until it finds a player; closing the page has to end that
  let open = true;
  const later = (fn, ms) => setTimeout(() => { if (open) fn(); }, ms);
  const missed = [];
  const listenable = (target, onDispatch) => {
    const listeners = new Map();
    target.addEventListener = (type, fn) => { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); };
    target.removeEventListener = (type, fn) => { const a = listeners.get(type); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } };
    target.dispatchEvent = (e) => { for (const fn of (listeners.get(e.type) || []).slice()) fn(e); if (onDispatch) onDispatch(e); return true; };
    return target;
  };
  const doc = listenable({ hidden: false });
  const page = vm.createContext({
    console, performance, shown: [], shownLyrics: [], shownVideo: [], Event, onDispose() {}, stale: () => false, document: doc,
    np: { classList: { remove() {} } }, q: () => ({}), linesEl: {}, noteEl: {}, lyricEdits: {}, lrcLibLines: async () => null,
    trackCanvasCache: new Map(), artistCanvas: async () => '', libCoverCache: new Map(), resolveMissingCovers() {}, setTimeout: later, clearTimeout, clearInterval, setInterval: every, every: (ms, fn) => every(() => { if (!doc.hidden) fn(); }, ms),
    waitFor: () => new Promise(() => {}), localStorage: { getItem: () => null },
    route: () => '/', onRoute() {}, syncState() {}, npOpen: false, renderFlow() {}, markDjCard() {}, libItems: [], loadLibrary() {}, addMenuItem() {}, followLibrary() {},
    updateLyrics() {}, placeSideArm() {}, checkBarDrift() {}, syncProgress() {}, animateBarProgress() {},
    fnStr: String, createReactComponents: () => ({}), findReactQuery: () => undefined,
  });
  listenable(page, (e) => missed.push(e.type));
  page.window = page;
  vm.runInContext(wrapper('core.js'), page);
  page.Spicetify.Platform = { UserAPI: { _product_state: {} }, PlaybackAPI: { _volume: 1 }, History: {} };
  vm.runInContext(wrapper('webpack/spicetify-bindings.js'), page);
  vm.runInContext(wrapper('player-events.js'), page);
  vm.runInContext(read('theme/Tess/src/link.js'), page);
  return {
    page, missed,
    get shown() { return page.shown.at(-1); },
    playerReady: () => { page.Spicetify.Platform.PlayerAPI = api; },
    // what webpack.js does once Spotify's own code has loaded
    finishLoading: () => vm.runInContext(`Object.assign(Spicetify, { Player: createSpicetifyBindings({
      cache: [], chunks: [], modules: [], functionModules: [], require: () => {} }).Player })`, page),
    startTess: () => vm.runInContext(`(() => { ${theme} })()`, page),
    play: (item) => { api._state = { item, isPaused: false, duration: 1000 }; events.emit('update', { data: api._state }); },
    pause: () => { api._state = { ...api._state, isPaused: true }; events.emit('update', { data: api._state }); },
    resume: () => { api._state = { ...api._state, isPaused: false }; events.emit('update', { data: api._state }); },
    alreadyPlaying: (item) => { api._state = { item, isPaused: false, duration: 1000 }; },
    lyricsReady: () => {
      page.Spicetify.CosmosAsync = { get: async () => ({ lyrics: { syncType: 'LINE_SYNCED', lines: [{ startTimeMs: '0', words: 'la la' }] } }) };
    },
    lookupsReady: () => {
      page.Spicetify.GraphQL.Request = async () => ({ data: { trackUnion: { canvas: { fileId: 'video-one', type: 'VIDEO_LOOPING' } } } });
    },
    videoLookupKnown: () => { page.Spicetify.GraphQL.Definitions.canvas = {}; },
    detailsArrive: (metadata) => { api._state.item.metadata = metadata; },
    close: () => { open = false; timers.forEach(clearInterval); },
  };
}

const withPlayer = (run) => async () => {
  const s = spotify();
  try { await run(s); } finally { s.close(); }
};
const scenarios = [];
const scenario = (name, run) => scenarios.push({ name, run });

scenario('Tess starts first, then Spotify finishes loading: every song shows', async (s) => {
  s.startTess();
  s.playerReady();
  s.finishLoading();
  await wait(60);
  s.play(song('one'));
  await wait(350);
  assert.deepEqual([s.shown.title, s.shown.art, s.shown.length], ['one', 'https://i.scdn.co/image/one', 1000]);
  s.play(song('two'));
  await wait(100);
  assert.equal(s.shown.title, 'two');
  assert.deepEqual(s.missed, [], 'songs the wrapper announced are not announced twice');
});

scenario('Spotify finishes loading first: every song shows, once', async (s) => {
  s.playerReady();
  s.finishLoading();
  s.startTess();
  await wait(60);
  s.play(song('one'));
  await wait(400);
  assert.equal(s.shown.title, 'one');
  assert.equal(s.page.shown.length, 2, 'once empty at the start, once for the song');
});

// A song that changed behind a hidden window must not leave the missed-song check switched off (#279, #220).
scenario('a missed song is still caught after another one changed while the window was hidden', async (s) => {
  s.playerReady();
  s.finishLoading();
  s.startTess();
  await wait(60);
  s.page.document.hidden = true;
  s.play(song('one'));
  await wait(20);
  s.page.document.hidden = false;
  s.alreadyPlaying(song('two'));
  s.page.Spicetify.Player.data = { item: song('two') };
  await wait(400);
  assert.equal(s.shown.title, 'two');
});

scenario('a song already loaded when the wrapper connects shows without waiting for the next one', async (s) => {
  s.startTess();
  s.alreadyPlaying(song('one'));
  s.playerReady();
  s.finishLoading();
  await wait(400);
  assert.equal(s.shown.title, 'one');
  assert.deepEqual(s.missed, ['tess:song'], 'Home hears about it too');
});

scenario('the wrapper never finds the player: Tess connects it', async (s) => {
  s.playerReady();
  s.startTess();
  await wait(60);
  s.play(song('one'));
  await wait(350);
  assert.equal(s.shown.title, 'one');
  assert.equal(s.shown.length, 1000);
});

scenario('details that arrive after the song still show', async (s) => {
  s.playerReady();
  s.finishLoading();
  s.startTess();
  await wait(60);
  s.play({ uri: 'spotify:track:one', metadata: {} });
  await wait(100);
  assert.equal(s.shown.title, '');
  s.detailsArrive({ title: 'one' });
  await wait(350);
  assert.equal(s.shown.title, 'one');
});

scenario('a blank title for a loaded song lasts only until the quick check, not the 2 s backup', async (s) => {
  s.playerReady();
  s.finishLoading();
  s.startTess();
  await wait(60);
  s.play({ uri: 'spotify:track:one', metadata: {} });
  await wait(100);
  assert.equal(s.shown.title, '');
  const t0 = Date.now();
  s.detailsArrive({ title: 'one' });
  while (s.shown.title !== 'one' && Date.now() - t0 < 2500) await wait(10);
  const ms = Date.now() - t0;
  assert.equal(s.shown.title, 'one', `late details did not show within ${ms} ms`);
  assert.ok(ms <= 450, `a blank title lasted ${ms} ms; expected a quick check within 250 ms`);
});

scenario('paused and hidden windows do not poll for late details, and catch up when they return', async (s) => {
  s.playerReady();
  s.finishLoading();
  s.startTess();
  await wait(60);
  s.play({ uri: 'spotify:track:one', metadata: {} });
  await wait(40);
  s.pause();
  await wait(20);
  s.detailsArrive({ title: 'one' });
  await wait(600);
  assert.equal(s.shown.title, '', 'no polling while paused');
  s.resume();
  await wait(100);
  assert.equal(s.shown.title, 'one', 'resuming catches the details that arrived while paused');

  s.play({ uri: 'spotify:track:two', metadata: {} });
  await wait(40);
  s.page.document.hidden = true;
  s.page.document.dispatchEvent(new Event('visibilitychange'));
  s.detailsArrive({ title: 'two' });
  await wait(600);
  assert.equal(s.shown.title, '', 'no polling while hidden');
  s.page.document.hidden = false;
  s.page.document.dispatchEvent(new Event('visibilitychange'));
  await wait(100);
  assert.equal(s.shown.title, 'two', 'showing the window catches the details that arrived while hidden');
});

scenario('an artist that arrives after the title still shows', async (s) => {
  s.playerReady();
  s.finishLoading();
  s.startTess();
  await wait(60);
  s.play({ uri: 'spotify:track:one', metadata: { title: 'one' } });
  await wait(100);
  const before = s.page.shown.length;
  s.detailsArrive({ title: 'one', artist_name: 'someone' });
  await wait(350);
  assert.equal(s.page.shown.length, before + 1);
});

// The rejection listener observes the whole process. Run this case alone.
test('lyrics and video asked for before Spotify can answer are asked for again', withPlayer(async (s) => {
  const failures = [];
  const note = (e) => failures.push(String(e));
  process.on('unhandledRejection', note);
  try {
    s.playerReady();
    s.startTess();
    s.play(song('one'));
    await wait(350);
    assert.equal(s.page.shownLyrics.at(-1), '');
    s.lyricsReady();
    s.lookupsReady();
    s.videoLookupKnown();
    await wait(800);
    assert.equal(s.page.shownLyrics.at(-1), 'la la');
    assert.equal(s.page.shownVideo.at(-1), 'video-one');
    const drawn = s.page.shown.length;
    await wait(700);
    assert.equal(s.page.shown.length, drawn, 'asked again once, not for ever');
    assert.deepEqual(failures, []);
  } finally { process.off('unhandledRejection', note); }
}));

scenario('the video shows when Spotify gets ready for it in two steps', async (s) => {
  s.playerReady();
  s.startTess();
  s.play(song('one'));
  await wait(100);
  s.lyricsReady();
  s.lookupsReady();
  await wait(700);
  assert.equal(s.page.shownVideo.at(-1), '');
  s.videoLookupKnown();
  await wait(700);
  assert.equal(s.page.shownVideo.at(-1), 'video-one');
});

scenario('lyrics already on screen stay there while Spotify gets ready', async (s) => {
  s.page.lrcLibLines = async () => [{ start: 0, end: 1000, text: 'from elsewhere' }];
  s.playerReady();
  s.startTess();
  s.play(song('one'));
  await wait(350);
  assert.equal(s.page.shownLyrics.at(-1), 'from elsewhere');
  const loads = s.page.shownLyrics.length;
  s.lookupsReady();
  s.videoLookupKnown();
  s.lyricsReady();
  await wait(800);
  assert.equal(s.page.shownLyrics.length, loads);
});

scenario('nothing playing stays quiet', async (s) => {
  s.playerReady();
  s.finishLoading();
  s.startTess();
  await wait(600);
  assert.equal(s.page.shown.length, 1);
  assert.deepEqual(s.missed, []);
});

// Each player has its own VM, events and timers. Overlap the waits for Spotify.
describe('Live player', { concurrency: 4 }, () => {
  for (const { name, run } of scenarios) test(name, withPlayer(run));
});

test('Home reads the current player too', () => {
  assert.doesNotMatch(read('theme/Tess/src/home.js'), /const P = Spicetify\.Player;/);
});
