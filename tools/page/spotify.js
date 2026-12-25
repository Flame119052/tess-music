// A stand-in for Spotify's page and Spicetify, for tools/test-page.mjs. It loads before the built theme.
// ?scenario= picks what is playing, and which of Spotify's services is missing, failing or late.
(() => {
  const params = new URLSearchParams(location.search);
  const scenario = params.get('scenario') || 'normal';
  const q = (s, r = document) => r.querySelector(s);
  const log = (...a) => { (window.__fake.logs ||= []).push(a.map(String).join(' ')); };
  // an answer the test lets through when it chooses, with __fake.answer()
  const held = [];
  const hold = (value) => new Promise((resolve) => held.push(() => resolve(value)));
  const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content.firstElementChild; };

  // ---------- localStorage seeding ----------
  try {
    if (params.get('keep') !== '1') {
      for (const k of Object.keys(localStorage)) if (k.startsWith('tess:')) localStorage.removeItem(k);
    }
    if (scenario !== 'welcome' && scenario !== 'fresh') localStorage.setItem('tess:onboarded', '1');
    if (scenario !== 'welcome' && scenario !== 'fresh' && scenario !== 'whatsnew-auto') localStorage.setItem('tess:seen-release', '__RELEASE__');
    if (scenario === 'restore-settings') {
      localStorage.setItem('tess:settings', JSON.stringify({ videoFullscreen: false, npStyle: 'vinyl', coverVideo: false, panelVideo: false, artistVideo: false, tintWindow: false, sideLyrics: false, circadian: false }));
    }
    if (scenario === 'restore-settings2') {
      localStorage.setItem('tess:settings', JSON.stringify({ videoFullscreen: true, npStyle: 'cover', coverVideo: false, panelVideo: true, artistVideo: true, tintWindow: true, sideLyrics: true, circadian: true }));
    }
    if (scenario === 'artist-video') {
      localStorage.setItem('tess:settings', JSON.stringify({ coverVideo: false, panelVideo: false }));
    }
  } catch {}

  const art = (name) => `${location.origin}/art/${name}.svg`;
  const mkTrack = (id, title, artist, album, extra = {}) => ({
    uri: `spotify:track:${id}`,
    name: title,
    type: 'track',
    duration: { milliseconds: extra.duration || 240000 },
    artists: artist === null ? [] : [{ name: artist, uri: `spotify:artist:art${id}` }],
    album: album === null ? undefined : { name: album, uri: `spotify:album:alb${id}`, images: [{ url: art(extra.art || '1') }] },
    metadata: {
      title: title ?? '',
      artist_name: artist ?? '',
      album_title: album ?? '',
      duration: String(extra.duration || 240000),
      image_xlarge_url: extra.noArt ? '' : art(extra.art || '1'),
      'collection.in_collection': extra.saved ? 'true' : 'false',
    },
  });
  const t1 = mkTrack('t1', 'Midnight City Lights', 'The Testers', 'Test Album One', { art: '1', duration: 214000 });
  const t2 = mkTrack('t2', 'Paper Planes', 'Second Artist', 'Second Album', { art: '2' });
  const t3 = mkTrack('t3', 'Long Song', 'Third Artist', 'Third Album', { art: '3' });
  const edgeTrack = (() => {
    if (scenario === 'nothing-playing') return null;
    if (scenario === 'podcast') {
      const t = mkTrack('ep1', 'Episode One: A Very Long Podcast', 'Podcast Host', 'Test Podcast', { art: 'sh1', duration: 3600000 });
      t.uri = 'spotify:episode:ep1';
      t.type = 'episode';
      return t;
    }
    if (scenario === 'no-art') return mkTrack('t1', 'Midnight City Lights', 'The Testers', 'Test Album One', { noArt: true });
    if (scenario === 'missing-artist-album') return mkTrack('t1', 'Just A Title', null, null, { noArt: true });
    if (scenario === 'long-title') return mkTrack('t1', 'A'.repeat(280) + ' The End', 'Artist With A Very Long Name That Goes On And On', 'An Extremely Long Album Title That Should Also Be Truncated Somewhere', { art: '1' });
    if (scenario === 'local-file') {
      const t = mkTrack('t1', 'Local Demo', 'Local Artist', 'Local Album', { noArt: true });
      t.uri = 'spotify:local:Local%20Artist:Local%20Album:Local%20Demo:123';
      t.type = 'local';
      return t;
    }
    if (scenario === 'ads') {
      const t = mkTrack('ad1', 'Advertisement', 'Sponsor', '', { art: '1' });
      t.uri = 'spotify:ad:ad1';
      t.type = 'ad';
      return t;
    }
    return t1;
  })();

  // ---------- state ----------
  const initialPath = scenario === 'empty-playlist' ? '/playlist/new1' : scenario === 'suggested-long' ? '/playlist/pl1' : '/';
  const state = {
    path: initialPath,
    paused: false,
    shuffle: false,
    repeat: 0,
    volume: 0.7,
    position: 30000,
    timestamp: Date.now(),
    duration: edgeTrack?.duration?.milliseconds || 214000,
    item: edgeTrack,
    context: edgeTrack ? { uri: 'spotify:playlist:pl1', metadata: { context_description: 'Test Playlist' } } : null,
    listeners: {},
    historyListeners: new Set(),
    libEvents: new Map(),
    history: [initialPath],
    emptyPlaylists: new Set(scenario === 'empty-playlist' ? ['new1'] : []),
    pendingLibrary: new Set(),
    names: new Map(),
  };
  window.__fake = {
    logs: [],
    state,
    scenario,
    tracks: { t1, t2, t3 },
    blockedFetches: [],
    apiCalls: [],
    segCount: 0,
    failSegAt: 0,
    holdFailure: false,
    holdCanvasFor: null,
    canvasFiles: {},
    blobUrls: { created: 0, revoked: 0, open: new Set() },
    mediaSources: [],
    autoSourceOpen: true,
    autoAppend: true,
    autoVideoReady: true,
    waiting: () => held.length,
    answer: () => held.splice(0).forEach((reply) => reply()),
    setTrack(track, opts = {}) {
      state.item = track;
      state.duration = track?.duration?.milliseconds || 0;
      state.position = opts.position ?? 0;
      state.timestamp = Date.now();
      if (opts.paused !== undefined) state.paused = opts.paused;
      if (opts.context !== undefined) state.context = opts.context;
      Player.data = { item: state.item, context: state.context };
      syncNpv();
      dispatch('songchange');
      dispatch('onplaypause');
    },
    setPaused(p) { state.paused = !!p; dispatch('onplaypause'); },
    setPath(p) { Platform.History.push(p); },
    emitLibEvent(name, data) { (state.libEvents.get(name) || []).slice().forEach((fn) => fn({ type: name, data })); },
    save(name) {
      libItems.push({ uri: 'spotify:album:' + name, name, type: 'album', images: [], lastPlayedAt: new Date().toISOString(), pinned: true });
      window.__fake.emitLibEvent('update');
    },
    pin(uri, isPinned) {
      const it = libItems.find((i) => i.uri === uri);
      if (it) it.pinned = !!isPinned;
      window.__fake.emitLibEvent('update_pin', { uri, isPinned: !!isPinned });
    },
    emitRootEvent(name, data) { (rootEvents.get(name) || []).slice().forEach((fn) => fn({ type: name, data })); },
    rootOnlyPlaylist(id, name) {
      const uri = 'spotify:playlist:' + id;
      state.names.set(uri, name);
      state.emptyPlaylists.add(id);
      rootItems.unshift({ uri, name, type: 'playlist', isOwnedBySelf: true, owner: { name: 'Alex Test' }, images: [], lastPlayedAt: null, pinned: false });
      playlistData.set(uri, []);
      window.__fake.emitRootEvent('update');
    },
    addRootFolder(id, names) {
      rootItems.push({
        uri: 'spotify:folder:' + id,
        name: 'Folder ' + id,
        type: 'folder',
        items: names.map((name, i) => ({ uri: `spotify:playlist:${id}-${i}`, name, type: 'playlist', isOwnedBySelf: true, owner: { name: 'Alex Test' }, images: [], lastPlayedAt: null, pinned: false })),
      });
    },
    removeFromRootlist(id) {
      const uri = 'spotify:playlist:' + id;
      const i = rootItems.findIndex((x) => x.uri === uri);
      if (i >= 0) rootItems.splice(i, 1);
      window.__fake.emitRootEvent('update');
    },
    addCover() {
      const box = document.querySelector('[data-testid="playlist-page"] .main-entityHeader-imageContainer');
      if (box) box.innerHTML = `<img class="main-entityHeader-image" src="${art('pl1')}">`;
    },
    createPlaylist(id = 'new1', name = 'My Playlist #1', { event = true, inLibrary = true } = {}) {
      const uri = 'spotify:playlist:' + id;
      state.names.set(uri, name);
      state.emptyPlaylists.add(id);
      const item = { uri, name, type: 'playlist', isOwnedBySelf: true, owner: { name: 'Alex Test' }, images: [], lastPlayedAt: null, pinned: false };
      rootItems.unshift(item);
      if (inLibrary) libItems.unshift(item);
      else state.pendingLibrary.add(uri);
      playlistData.set(uri, []);
      Platform.History.push('/playlist/' + id);
      if (event) window.__fake.emitLibEvent('update');
    },
    deletePlaylist(id = 'new1', { event = false, navigate = true } = {}) {
      const uri = 'spotify:playlist:' + id;
      for (const list of [libItems, rootItems]) {
        const i = list.findIndex((x) => x.uri === uri);
        if (i >= 0) list.splice(i, 1);
      }
      state.pendingLibrary.delete(uri);
      playlistData.delete(uri);
      if (navigate && state.path === '/playlist/' + id) Platform.History.push('/');
      if (event) window.__fake.emitLibEvent('update');
    },
    keepOnlyRootPlaylist(id) { rootItems.splice(0, rootItems.length, ...rootItems.filter((x) => x.uri === 'spotify:playlist:' + id)); },
    addRootPlaylist(id, name, extra = {}) {
      const uri = 'spotify:playlist:' + id;
      state.names.set(uri, name);
      state.emptyPlaylists.add(id);
      rootItems.unshift({ uri, name, type: 'playlist', isOwnedBySelf: true, owner: { name: 'Alex Test' }, images: [], lastPlayedAt: null, pinned: false, ...extra });
      playlistData.set(uri, []);
    },
    addLibraryPlaylist(id, name, extra = {}) {
      const uri = 'spotify:playlist:' + id;
      state.names.set(uri, name);
      libItems.unshift({ uri, name, type: 'playlist', isOwnedBySelf: false, owner: { name: 'Someone Else' }, images: [], lastPlayedAt: new Date().toISOString(), pinned: false, ...extra });
      window.__fake.emitLibEvent('update');
    },
    addSuggested(uri) {
      const t = suggestedTracks.find((x) => x.uri === uri);
      if (!t) return;
      const id = (state.path.match(/^\/playlist\/([^/]+)/) || [])[1] || 'new1';
      const puri = 'spotify:playlist:' + id;
      const list = playlistData.get(puri) || [];
      list.push(t);
      playlistData.set(puri, list);
      log('playlistAdd', puri, t.uri);
      if (state.pendingLibrary.has(puri)) {
        state.pendingLibrary.delete(puri);
        libItems.unshift({ uri: puri, name: state.names.get(puri) || 'Fresh Mix', type: 'playlist', isOwnedBySelf: true, owner: { name: 'Alex Test' }, images: [], lastPlayedAt: null, pinned: false });
        window.__fake.emitLibEvent('update');
      }
      const row = document.querySelector(`.main-trackList-trackListRow[data-uri="${uri}"]`);
      const btn = row?.querySelector('.main-trackList-rowAddToPlaylistButton');
      if (row && btn) {
        row.classList.add('added');
        btn.setAttribute('aria-label', 'Added ' + t.name);
        btn.textContent = '✓';
      }
    },
    playlistContents(id) { return (playlistData.get('spotify:playlist:' + id) || []).map((t) => t.uri); },
    syncPlayerData() { Player.data = { item: state.item, context: state.context }; },
  };

  // ---------- Player ----------
  function dispatch(type) {
    const ev = new Event(type);
    ev.data = Player.data;
    Player.dispatchEvent(ev);
  }
  const Player = {
    eventListeners: {},
    data: { item: state.item, context: state.context },
    addEventListener(type, cb) { (Player.eventListeners[type] ||= []).push(cb); },
    removeEventListener(type, cb) {
      const a = Player.eventListeners[type];
      if (!a) return;
      const i = a.indexOf(cb);
      if (i >= 0) a.splice(i, 1);
    },
    dispatchEvent(ev) {
      for (const cb of (Player.eventListeners[ev.type] || []).slice()) {
        if (typeof cb === 'function') cb(ev);
      }
      return !ev.defaultPrevented;
    },
    getProgress() { return (state.paused ? 0 : Date.now() - state.timestamp) + state.position; },
    getProgressPercent() { return Player.getProgress() / (state.duration || 1); },
    getDuration() { return state.duration; },
    getVolume() { window.__fake.volumeReads = (window.__fake.volumeReads || 0) + 1; return Platform.PlaybackAPI._volume; },
    setVolume(v) { Platform.PlaybackAPI._volume = v; log('setVolume', v); },
    increaseVolume() { log('increaseVolume'); },
    decreaseVolume() { log('decreaseVolume'); },
    next() { log('next'); },
    back() { log('back'); },
    togglePlay() { state.paused = !state.paused; log('togglePlay', state.paused); dispatch('onplaypause'); },
    play() { state.paused = false; log('play'); dispatch('onplaypause'); },
    pause() { state.paused = true; log('pause'); dispatch('onplaypause'); },
    isPlaying() { return !state.paused; },
    toggleShuffle() { state.shuffle = !state.shuffle; log('toggleShuffle', state.shuffle); },
    getShuffle() { return state.shuffle; },
    setShuffle(b) { state.shuffle = !!b; log('setShuffle', b); },
    toggleRepeat() { state.repeat = (state.repeat + 1) % 3; log('toggleRepeat', state.repeat); },
    getRepeat() { return state.repeat; },
    setRepeat(r) { state.repeat = r; log('setRepeat', r); },
    getMute() { return Player.getVolume() === 0; },
    setMute() { log('setMute'); },
    toggleMute() { log('toggleMute'); },
    formatTime(ms) { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; },
    getHeart() { return state.item?.metadata?.['collection.in_collection'] === 'true'; },
    setHeart(b) {
      if (state.item?.metadata) state.item.metadata['collection.in_collection'] = b ? 'true' : 'false';
      log('setHeart', b);
    },
    toggleHeart() { Player.setHeart(!Player.getHeart()); },
    seek(p) {
      const ms = !Number.isInteger(p) && p >= 0 && p <= 1 ? Math.round(p * state.duration) : p;
      state.position = ms; state.timestamp = Date.now();
      log('seek', Math.round(ms));
    },
    skipBack(ms = 15000) { Player.seek(Math.max(0, Player.getProgress() - ms)); },
    skipForward(ms = 15000) { Player.seek(Player.getProgress() + ms); },
    playUri(uri) { log('playUri', uri); return Promise.resolve(); },
    origin: {
      _state: {
        get duration() { return state.duration; },
        get positionAsOfTimestamp() { return state.position; },
        get timestamp() { return state.timestamp; },
        get isPaused() { return state.paused; },
        get shuffle() { return state.shuffle; },
        get repeat() { return state.repeat; },
        get item() { return state.item; },
      },
      seekTo(ms) { Player.seek(ms); },
      skipToNext() { log('next'); },
      skipToPrevious() { log('back'); },
      pause() { Player.pause(); },
      resume() { Player.play(); },
      play() { log('origin.play'); return Promise.resolve(); },
      setShuffle(b) { state.shuffle = !!b; },
      setRepeat(r) { state.repeat = r; },
      seekBackward(ms) { Player.skipBack(ms); },
      seekForward(ms) { Player.skipForward(ms); },
    },
  };

  // ---------- fake data ----------
  const libItems = [
    { uri: 'spotify:playlist:pl1', name: 'Test Playlist', type: 'playlist', isOwnedBySelf: true, owner: { name: 'Alex Test' }, images: [{ url: art('pl1') }], lastPlayedAt: new Date().toISOString(), pinned: true },
    { uri: 'spotify:playlist:pl2', name: 'Saved Mix', type: 'playlist', isOwnedBySelf: false, owner: { name: 'Someone Else' }, images: [{ url: art('pl2') }], lastPlayedAt: new Date(Date.now() - 86400000).toISOString(), pinned: false },
    { uri: 'spotify:album:alb1', name: 'Test Album One', type: 'album', artists: [{ name: 'The Testers' }], images: [{ url: art('alb1') }], lastPlayedAt: new Date(Date.now() - 3 * 86400000).toISOString(), pinned: false },
    { uri: 'spotify:artist:art1', name: 'The Testers', type: 'artist', images: [{ url: art('artist1') }], lastPlayedAt: null, pinned: false },
    { uri: 'spotify:show:sh1', name: 'Test Podcast', type: 'show', owner: { name: 'Pod Co' }, images: [{ url: art('sh1') }], lastPlayedAt: null, pinned: false },
    { uri: 'spotify:playlist:37i9dQZF1EJblend', name: 'Blend', type: 'playlist', owner: { name: 'Spotify' }, images: [{ url: art('blend') }], lastPlayedAt: null, pinned: false },
    { uri: 'spotify:local-files', name: 'Local Files', type: 'local-files', images: [], lastPlayedAt: null, pinned: false },
  ];
  if (scenario === 'late-graphql') libItems[2].images = []; // its cover arrives with GraphQL
  const rootItems = libItems.filter((i) => !(scenario === 'partial-rootlist' && i.uri === 'spotify:playlist:pl1')).map((i) => ({ ...i }));
  const rootEvents = new Map();
  const likedTracks = [
    { uri: 'spotify:track:t1', name: 'Midnight City Lights', artists: [{ name: 'The Testers' }], album: { images: [{ url: art('1') }] }, addedAt: new Date(new Date().getFullYear() - 2, new Date().getMonth(), new Date().getDate()).toISOString(), duration: { milliseconds: 214000 } },
    { uri: 'spotify:track:t2', name: 'Paper Planes', artists: [{ name: 'Second Artist' }], album: { images: [{ url: art('2') }] }, addedAt: new Date(new Date().getFullYear() - 1, new Date().getMonth(), Math.max(1, new Date().getDate() - 1)).toISOString(), duration: { milliseconds: 240000 } },
  ];
  const playlistTracks = [
    { type: 'track', uri: 'spotify:track:t1', name: 'Midnight City Lights', duration: { milliseconds: 214000 }, artists: [{ name: 'The Testers', uri: 'spotify:artist:art1' }], album: { uri: 'spotify:album:alb1', images: [{ url: art('1') }] }, release: { isoString: '2020-01-01T00:00:00Z' } },
    { type: 'track', uri: 'spotify:track:t2', name: 'Paper Planes', duration: { milliseconds: 240000 }, artists: [{ name: 'Second Artist', uri: 'spotify:artist:art2' }], album: { uri: 'spotify:album:alb2', images: [{ url: art('2') }] }, release: { isoString: '2021-05-01T00:00:00Z' } },
    { type: 'track', uri: 'spotify:track:t3', name: 'Long Song', duration: { milliseconds: 300000 }, artists: [{ name: 'The Testers', uri: 'spotify:artist:art1' }], album: { uri: 'spotify:album:alb3', images: [{ url: art('3') }] }, release: { isoString: '2022-03-01T00:00:00Z' } },
  ];
  const suggestedTracks = [
    { uri: 'spotify:track:s1', name: 'A Very Long Song Title That Keeps Going And Going Until It Wraps Onto A Second Line And Still Keeps Going Strong', duration: { milliseconds: 243000 }, artists: [{ name: 'The Artist With A Remarkably Long Name That Should Stay Readable In Full Even On A Narrow Row', uri: 'spotify:artist:as1' }], album: { uri: 'spotify:album:als1', images: [{ url: art('s1') }] } },
    { uri: 'spotify:track:s2', name: 'Paper Planes', duration: { milliseconds: 240000 }, artists: [{ name: 'Second Artist', uri: 'spotify:artist:as2' }], album: { uri: 'spotify:album:als2', images: [{ url: art('s2') }] } },
    { uri: 'spotify:track:s3', name: 'Short', duration: { milliseconds: 180000 }, artists: [{ name: 'A', uri: 'spotify:artist:as3' }], album: { uri: 'spotify:album:als3', images: [{ url: art('s3') }] } },
    { uri: 'spotify:track:s4', name: 'Midnight City Lights (Extended Midnight Remix With An Unnecessarily Long Subtitle That Goes On)', duration: { milliseconds: 300000 }, artists: [{ name: 'The Testers, Second Artist & The Very Long Collaborator Name That Keeps Going', uri: 'spotify:artist:as4' }], album: { uri: 'spotify:album:als4', images: [{ url: art('s4') }] } },
  ];
  const playlistData = new Map([['spotify:playlist:pl1', playlistTracks]]);
  const recents = [
    { uri: 'spotify:playlist:pl1', name: 'Test Playlist', type: 'playlist', images: [{ url: art('pl1') }], timestampMs: Date.now() - 3600000, owner: { displayName: 'Alex Test' } },
    { uri: 'spotify:album:alb1', name: 'Test Album One', type: 'album', images: [{ url: art('alb1') }], timestampMs: Date.now() - 86400000 },
    { uri: 'spotify:artist:art1', name: 'The Testers', type: 'artist', images: [{ url: art('artist1') }], timestampMs: Date.now() - 172800000 },
    { uri: 'spotify:playlist:pl2', name: 'Saved Mix', type: 'playlist', images: [{ url: art('pl2') }], timestampMs: Date.now() - 259200000 },
  ];

  // ---------- Platform ----------
  const History = {
    location: { pathname: state.path },
    push(to) {
      const path = typeof to === 'string' ? to : to?.pathname || '/';
      state.path = path;
      History.location.pathname = path;
      state.history.push(path);
      log('push', path);
      renderRoute(path);
      for (const fn of [...state.historyListeners]) { try { fn(); } catch {} }
    },
    replace(to) { History.push(to); },
    goBack() { log('goBack'); },
    listen(fn) { state.historyListeners.add(fn); return () => state.historyListeners.delete(fn); },
  };

  const maybeFail = (name) => {
    if (scenario === `fail-${name}`) throw new Error(`${name} unavailable`);
  };
  const LibraryAPI = {
    async getContents({ limit = 100, offset = 0 } = {}) {
      maybeFail('LibraryAPI');
      if ((scenario === 'library-down' && !window.__fake.libraryBack) || window.__fake.libraryDown) throw new Error('LibraryAPI unavailable');
      if (scenario === 'library-hangs') return new Promise(() => {});
      log('LibraryAPI.getContents', offset);
      if (scenario === 'empty-library' || scenario === 'empty-library-both') return { items: [], totalLength: 0 };
      return { items: libItems.slice(offset, offset + limit), totalLength: libItems.length };
    },
    async getTracks({ limit = 500, offset = 0 } = {}) {
      maybeFail('LibraryAPI');
      return { items: likedTracks.slice(offset, offset + limit), totalLength: likedTracks.length };
    },
    async add(o) { log('LibraryAPI.add', JSON.stringify(o)); },
    async remove(o) { log('LibraryAPI.remove', JSON.stringify(o)); },
    getEvents() {
      return {
        addListener(name, fn) { if (!state.libEvents.has(name)) state.libEvents.set(name, []); state.libEvents.get(name).push(fn); },
        removeListener(name, fn) { const a = state.libEvents.get(name); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
      };
    },
  };
  const PlaylistAPI = {
    async getContents(uri, { limit = 500, offset = 0 } = {}) {
      maybeFail('PlaylistAPI');
      if (scenario === 'suggested-long' || (uri === 'spotify:playlist:new1' && scenario === 'empty-playlist')) return { items: [], totalLength: 0 };
      const all = playlistData.get(uri) || (scenario === 'short-playlist' ? playlistTracks.slice(0, 2) : playlistTracks);
      return { items: all.slice(offset, offset + limit), totalLength: all.length };
    },
  };
  const PlayerAPI = {
    getState() {
      return {
        previousItems: [{ uri: 'spotify:track:t0', name: 'Previous Song', artists: [{ name: 'Prev Artist' }], images: [{ url: art('4') }] }],
        nextItems: [{ uri: 'spotify:track:t2', name: 'Paper Planes', artists: [{ name: 'Second Artist' }], images: [{ url: art('2') }] }],
      };
    },
    async play(args, ctx, opts) { log('PlayerAPI.play', JSON.stringify(args), JSON.stringify(opts)); },
  };
  const PlaybackAPI = {
    _volume: 0.7,
    setVolume(v) { this._volume = v; log('PlaybackAPI.setVolume', v); },
    raiseVolume() { this._volume = Math.min(1, this._volume + 0.1); },
    lowerVolume() { this._volume = Math.max(0, this._volume - 0.1); },
  };
  const RecentlyPlayedAPI = { async getContexts() { return recents; } };
  const UserAPI = { async getUser() { maybeFail('UserAPI'); return { displayName: 'Alex Test', username: 'alex_test' }; } };
  const RootlistAPI = {
    async getContents() {
      if (scenario === 'library-down' && !window.__fake.rootsBack) throw new Error('RootlistAPI unavailable');
      if (window.__fake.rootFail) { window.__fake.rootFail--; log('RootlistAPI.getContents'); log('RootlistAPI.fail'); throw new Error('RootlistAPI unavailable'); }
      if (window.__fake.rootsEmpty) return { items: [] };
      if (scenario === 'empty-library-both') return { items: [] };
      log('RootlistAPI.getContents');
      const snapshot = { items: rootItems.map((it) => ({ ...it, items: it.items ? it.items.map((c) => ({ ...c })) : undefined })) };
      if (window.__fake.holdRoots) { window.__fake.holdRoots--; return hold(snapshot); }
      return snapshot;
    },
    getEvents() {
      return {
        addListener(name, fn) { log('RootlistAPI.addListener'); if (!rootEvents.has(name)) rootEvents.set(name, []); rootEvents.get(name).push(fn); },
        removeListener(name, fn) { const a = rootEvents.get(name); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
      };
    },
  };
  const ClipboardAPI = { copy(t) { log('clipboard', t); } };

  const Platform = { History, PlayerAPI, PlaybackAPI, LibraryAPI, PlaylistAPI, RecentlyPlayedAPI, UserAPI, RootlistAPI, ClipboardAPI };

  // ---------- CosmosAsync ----------
  const lyricsFor = (id) => {
    if (scenario === 'lyrics-none') return { lyrics: { syncType: 'NONE', lines: [] } };
    if (scenario === 'lyrics-unsynced') return { lyrics: { syncType: 'UNSYNCED', lines: [{ startTimeMs: '0', words: 'Line one' }, { startTimeMs: '0', words: 'Line two' }] } };
    return { lyrics: { syncType: 'LINE_SYNCED', lines: [
      { startTimeMs: '0', words: 'First line of the song' },
      { startTimeMs: '30000', words: 'Second line is here' },
      { startTimeMs: '60000', words: 'Third line now' },
      { startTimeMs: '90000', words: 'Fourth line ends' },
    ] } };
  };
  const CosmosAsync = {
    get(url) {
      log('CosmosAsync.get', url);
      maybeFail('CosmosAsync');
      if (scenario === 'lyrics-slow') return new Promise((r) => setTimeout(() => r(lyricsFor('x')), 9000));
      if (scenario === 'lyrics-hang') return new Promise(() => {});
      if (scenario === 'lyrics-reject') return Promise.reject(new Error('lyrics failed'));
      if (scenario === 'songchange-mid-load') {
        return new Promise((resolve) => {
          setTimeout(() => { resolve(lyricsFor('old')); }, 400);
        });
      }
      if (url.includes('/color-lyrics/')) return Promise.resolve(lyricsFor(url.split('/track/')[1].split('?')[0]));
      if (url.includes('user-profile-view')) return Promise.resolve({ name: 'Alex Test' });
      if (url.includes('/manifests/')) {
        if (scenario === 'canvas' || scenario === 'artist-video') {
          const bytes = window.__fake.segBytes ? `&bytes=${window.__fake.segBytes}` : '';
          return Promise.resolve({
            contents: [{ profiles: [{ id: 'vp9-720', file_type: 'webm', video_codec: 'vp9', video_height: 720 }], end_time_millis: 8000, segment_length: 2 }],
            base_urls: [`${location.origin}/seg/`],
            initialization_template: `init.webm?profile={{profile_id}}&delay=300${bytes}`,
            segment_template: `seg-{{segment_timestamp}}.webm?profile={{profile_id}}&delay=300${bytes}`,
          });
        }
        return Promise.resolve({ contents: [{ profiles: [], end_time_millis: 0, segment_length: 1000 }], base_urls: [`${location.origin}/seg/`] });
      }
      return Promise.resolve({});
    },
  };

  // ---------- GraphQL ----------
  const Definitions = {
    canvas: { name: 'canvas' },
    queryArtistOverview: { name: 'queryArtistOverview' },
    watchFeedEntity: { name: 'watchFeedEntity' },
    searchModalResults: { name: 'searchModalResults' },
    fetchExtractedColorAndImageForPlaylistEntity: { name: 'fetchExtractedColorAndImageForPlaylistEntity' },
    fetchExtractedColorAndImageForAlbumEntity: { name: 'fetchExtractedColorAndImageForAlbumEntity' },
    fetchExtractedColorAndImageForArtistEntity: { name: 'fetchExtractedColorAndImageForArtistEntity' },
    fetchExtractedColorAndImageForPodcastEntity: { name: 'fetchExtractedColorAndImageForPodcastEntity' },
    fetchExtractedColorAndImageForEpisodeEntity: { name: 'fetchExtractedColorAndImageForEpisodeEntity' },
    fetchExtractedColorAndImageForTrackEntity: { name: 'fetchExtractedColorAndImageForTrackEntity' },
  };
  const GraphQL = {
    Definitions,
    Request(def, vars) {
      log('GraphQL.Request', def?.name || '?', JSON.stringify(vars));
      maybeFail('GraphQL');
      if (scenario === 'graphql-slow') return new Promise((r) => setTimeout(() => r({ data: {} }), 5000));
      switch (def?.name) {
        case 'canvas':
          if (window.__fake.holdCanvasFor && vars?.trackUri === window.__fake.holdCanvasFor) {
            return hold({ data: { trackUnion: { canvas: { fileId: 'vid1', type: 'VIDEO_MP4' } } } });
          }
          if (scenario === 'late-cosmos-artist') return Promise.resolve({ data: { trackUnion: { canvas: vars?.trackUri === 'spotify:track:t2' ? { fileId: 'vid1', type: 'VIDEO_MP4' } : null } } });
          if (scenario === 'canvas' || scenario === 'artist-video' || scenario === 'late-graphql' || scenario === 'late-cosmos' || scenario === 'late-cosmos-lyrics') return Promise.resolve({ data: { trackUnion: { canvas: { fileId: window.__fake.canvasFiles[vars?.trackUri] || 'vid1', type: 'VIDEO_MP4' } } } });
          return Promise.resolve({ data: { trackUnion: { canvas: null } } });
        case 'queryArtistOverview':
          if (scenario === 'artist-video') return hold({ data: { artistUnion: { discography: { topTracks: { items: [{ track: { uri: 'spotify:track:t1' } }] } } } } });
          if (scenario === 'late-graphql') return Promise.resolve({ data: { artistUnion: { discography: { topTracks: { items: [{ track: { uri: 'spotify:track:t1' } }] } } } } });
          if (scenario === 'late-cosmos-artist') return Promise.resolve({ data: { artistUnion: { discography: { topTracks: { items: [{ track: { uri: 'spotify:track:t2' } }] } } } } });
          return Promise.resolve({ data: { artistUnion: { discography: { topTracks: { items: [] } }, watchFeedEntrypoint: { entrypointUri: 'spotify:watch-feed:1' } } } });
        case 'watchFeedEntity':
          return Promise.resolve({ data: { getWatchFeedForEntity: { items: [] } } });
        case 'searchModalResults': {
          const term = (vars?.searchTerm || '').toLowerCase();
          const items = [
            { item: { data: { __typename: 'Track', uri: 'spotify:track:t1', name: 'Midnight City Lights', artists: { items: [{ profile: { name: 'The Testers' } }] }, albumOfTrack: { coverArt: { sources: [{ url: art('1') }] } } } } },
            { item: { data: { __typename: 'Album', uri: 'spotify:album:alb1', name: 'Test Album One', artists: { items: [{ profile: { name: 'The Testers' } }] }, coverArt: { sources: [{ url: art('alb1') }] } } } },
            { item: { data: { __typename: 'Artist', uri: 'spotify:artist:art1', name: 'The Testers', visuals: { avatarImage: { sources: [{ url: art('artist1') }] } } } } },
          ].filter((x) => x.item.data.name.toLowerCase().includes(term) || term === '');
          return Promise.resolve({ data: { searchV2: { topResultsV2: { itemsV2: items } } } });
        }
        case 'fetchExtractedColorAndImageForPlaylistEntity':
          return Promise.resolve({ data: { playlistV2: { images: { items: [{ sources: [{ url: art('pl1') }] }] } } } });
        case 'fetchExtractedColorAndImageForAlbumEntity':
          return Promise.resolve({ data: { albumUnion: { images: { items: [{ sources: [{ url: location.origin + art('alb1') }] }] } } } });
        default:
          return Promise.resolve({ data: {} });
      }
    },
  };

  // ---------- other Spicetify ----------
  const URI = {
    fromString(uri) {
      const parts = String(uri).split(':');
      return { toURLPath() { return `/${parts[1]}/${parts[2]}`; } };
    },
  };
  const Queue = {
    nextTracks: [
      { contextTrack: { metadata: { title: 'Queued Song', artist_name: 'Queue Artist', image_url: art('2') } } },
      { contextTrack: { metadata: { title: 'Another Queued', artist_name: 'Other Artist', image_url: art('3') } } },
    ],
  };
  class MenuItem {
    constructor(label, isEnabled, onClick) { this.label = label; this.isEnabled = isEnabled; this.onClick = onClick; }
    register() { (Spicetify.__menuItems ||= []).push(this); log('menu.register', this.label); }
    deregister() { const a = Spicetify.__menuItems || []; const i = a.indexOf(this); if (i >= 0) a.splice(i, 1); log('menu.deregister', this.label); }
  }
  const Spicetify = {
    Player,
    Platform,
    CosmosAsync,
    GraphQL,
    URI,
    Queue,
    Menu: { Item: MenuItem },
    showNotification: (m) => log('notification', m),
    addToQueue: (u) => log('addToQueue', JSON.stringify(u)),
    SVGIcons: {},
    LocalStorage: {},
  };

  // ---------- network block ----------
  const realFetch = window.fetch.bind(window);
  window.fetch = (url, opts) => {
    const u = String(url);
    if (u.includes('/seg/')) {
      log('fetch.seg', u);
      window.__fake.segCount++;
      if (window.__fake.failSegAt && window.__fake.segCount >= window.__fake.failSegAt) {
        return new Promise((_, reject) => {
          const fail = () => reject(new TypeError('Failed to fetch (canvas segment blocked in test)'));
          if (window.__fake.holdFailure) held.push(fail); else setTimeout(fail, 300);
        });
      }
    }
    if (u.startsWith(location.origin) || u.startsWith('data:') || u.startsWith('blob:')) return realFetch(url, opts);
    if (scenario === 'support-invited' && u.startsWith('http://127.0.0.1:38411/')) {
      if (u.includes('/token')) return Promise.resolve(Response.json({ k: 'test' }));
      if (u.includes('/support?')) return hold(Response.json({ state: 'invited', asked: false }));
    }
    if (scenario === 'late-cosmos-lyrics' && u.startsWith('https://lrclib.net/api/get')) {
      return Promise.resolve(Response.json({ instrumental: false, duration: 214, syncedLyrics: '[00:00.00]From elsewhere\n[00:30.00]Second line' }));
    }
    window.__fake.blockedFetches.push(u);
    return Promise.reject(new TypeError('Failed to fetch (blocked in test)'));
  };

  // ---------- MediaSource (canvas/artist-video) ----------
  // Headless Chrome has no cheap real VP9 WebM to stream, so these scenarios prove the MediaSource
  // order of events (append init, append first segment, play, append the rest, end) with a stand-in.
  if (scenario === 'canvas' || scenario === 'artist-video') {
    let fakeUrls = 0;
    const realCreate = URL.createObjectURL.bind(URL);
    const realRevoke = URL.revokeObjectURL.bind(URL);
    class FakeSourceBuffer extends EventTarget {
      appendBuffer(buf) {
        log('MediaSource.append', buf.byteLength);
        if (window.__fake.autoAppend !== false) setTimeout(() => this.finish(), 0);
      }
      finish() {
        this.dispatchEvent(new Event('updateend'));
      }
    }
    class FakeMediaSource extends EventTarget {
      constructor() {
        super();
        window.__fake.mediaSources.push(this);
        this.readyState = 'closed';
        this.buffers = [];
        if (window.__fake.autoSourceOpen !== false) setTimeout(() => this.open(), 0);
      }
      open() {
        if (this.readyState === 'open') return;
        this.readyState = 'open';
        this.dispatchEvent(new Event('sourceopen'));
      }
      addSourceBuffer(mime) {
        log('MediaSource.addSourceBuffer', mime);
        this.buffer = new FakeSourceBuffer();
        this.buffers.push(this.buffer);
        return this.buffer;
      }
      endOfStream() {
        log('MediaSource.endOfStream');
        this.readyState = 'ended';
      }
    }
    window.MediaSource = FakeMediaSource;
    URL.createObjectURL = (obj) => {
      if (!(obj instanceof FakeMediaSource)) return realCreate(obj);
      const url = `blob:tess-fake-${++fakeUrls}`;
      window.__fake.blobUrls.created++;
      window.__fake.blobUrls.open.add(url);
      log('MediaSource.create', url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      if (!String(url).startsWith('blob:tess-fake-')) return realRevoke(url);
      window.__fake.blobUrls.revoked++;
      window.__fake.blobUrls.open.delete(String(url));
      log('MediaSource.revoke', url);
    };
    const markVideoReady = (video, state = 2) => {
      video._tessFakeReadyState = state;
      if (state >= 2) video.dispatchEvent(new Event('loadeddata'));
    };
    window.__fake.markVideoReady = markVideoReady;
    const getAttribute = Element.prototype.getAttribute;
    const hasAttribute = Element.prototype.hasAttribute;
    const removeAttribute = Element.prototype.removeAttribute;
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      configurable: true,
      get() { return this._tessFakeSrc || ''; },
      set(value) { this._tessFakeSrc = String(value); this._tessFakeReadyState = 0; },
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'readyState', {
      configurable: true,
      get() { return this._tessFakeReadyState || 0; },
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
      configurable: true,
      get() { return this._tessFakePaused !== false; },
    });
    HTMLMediaElement.prototype.getAttribute = function (name) {
      if (String(name).toLowerCase() === 'src') return this._tessFakeSrc || null;
      return getAttribute.call(this, name);
    };
    HTMLMediaElement.prototype.hasAttribute = function (name) {
      if (String(name).toLowerCase() === 'src') return !!this._tessFakeSrc;
      return hasAttribute.call(this, name);
    };
    HTMLMediaElement.prototype.removeAttribute = function (name) {
      if (String(name).toLowerCase() === 'src') { this._tessFakeSrc = ''; this._tessFakeReadyState = 0; return; }
      return removeAttribute.call(this, name);
    };
    HTMLMediaElement.prototype.load = function () { this._tessFakeReadyState = 0; this._tessFakePaused = true; };
    HTMLMediaElement.prototype.play = function () {
      log('video.play', this.className || '', this.dataset?.fileId || '');
      this._tessFakePaused = false;
      if (window.__fake.autoVideoReady !== false && String(this._tessFakeSrc || '').startsWith('blob:tess-fake-')) {
        setTimeout(() => {
          if (String(this._tessFakeSrc || '').startsWith('blob:tess-fake-') && (this._tessFakeReadyState || 0) < 2) markVideoReady(this, 2);
        }, 0);
      }
      return Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = function () {
      log('video.pause', this.className || '', this.dataset?.fileId || '');
      this._tessFakePaused = true;
    };
  }

  // ---------- DOM ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const suggestedRow = (t) => `<div class="main-trackList-trackListRow" role="row" data-uri="${esc(t.uri)}">
      <div class="main-trackList-rowSectionStart" role="gridcell">
        <img class="main-trackList-rowImage" src="${esc(t.album?.images?.[0]?.url || '')}" alt="">
        <div class="main-trackList-rowMainContent">
          <div class="main-trackList-rowTitle">${esc(t.name)}</div>
          <div class="main-trackList-rowSubTitle">${esc((t.artists || []).map((a) => a.name).join(', '))}</div>
        </div>
      </div>
      <div class="main-trackList-rowSectionEnd" role="gridcell">
        <button class="main-trackList-rowAddToPlaylistButton" aria-label="Add ${esc(t.name)}" data-uri="${esc(t.uri)}">+</button>
      </div>
    </div>`;
  const suggestedListHTML = () => `<style>
      [data-testid="playlist-page"] { padding-bottom: 90px; }
      [data-testid="playlist-page"] .main-entityHeader-container { position: relative; overflow: hidden; }
      [data-testid="playlist-page"] .main-entityHeader-backgroundColor { position: absolute; inset: 0; background: linear-gradient(180deg, #9aa0b4, #4a4f60); }
      [data-testid="playlist-page"] .main-entityHeader-contentWrapper { position: relative; display: flex; align-items: flex-end; gap: 24px; padding: 32px 32px 16px; }
      [data-testid="playlist-page"] .main-entityHeader-imagePlaceholder { width: 232px; height: 232px; display: grid; place-items: center; background: linear-gradient(135deg, #c9cbd4, #8e93a6); color: #4b4f60; }
      [data-testid="playlist-page"] .main-entityHeader-imagePlaceholder svg { width: 120px; height: 120px; }
      [data-testid="playlist-page"] .main-entityHeader-headerText h1 { margin: 0; font-size: 24px; }
      [data-testid="playlist-page"] .main-entityHeader-pretitle { font-size: 12px; text-transform: uppercase; letter-spacing: .08em; }
      [data-testid="playlist-page"] [data-testid="action-bar"] { padding: 8px 32px 16px; }
      [data-testid="playlist-page"] [data-testid="action-bar-row"] { display: flex; gap: 8px; align-items: center; }
      [data-testid="playlist-page"] [data-testid="action-bar-row"] button { height: 36px; padding: 0 14px; border-radius: 8px; border: 0; background: rgba(255,255,255,.1); color: #fff; }
      [data-testid="playlist-page"] .playlist-playlist-playlistInlineCurationWrapper { padding: 0 32px 32px; }
      [data-testid="playlist-page"] .playlist-playlist-playlistInlineCurationTitle h2 { margin: 8px 0 12px; font-size: 20px; }
      [data-testid="playlist-page"] .playlist-inlineSearchBox-filterInputContainer { display: flex; align-items: center; height: 38px; padding: 0 12px; border-radius: 8px; background: rgba(255,255,255,.08); margin-bottom: 14px; }
      [data-testid="playlist-page"] .playlist-inlineSearchBox-filterInput { all: unset; flex: 1; color: #fff; font: inherit; }
      [data-testid="playlist-page"] .playlist-playlist-recommendedTrackList .main-trackList-trackListRow { display: flex; align-items: center; gap: 12px; height: 56px; padding: 0 12px; }
      [data-testid="playlist-page"] .main-trackList-rowSectionStart { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0; }
      [data-testid="playlist-page"] .main-trackList-rowImage { width: 40px; height: 40px; border-radius: 4px; object-fit: cover; flex: none; }
      [data-testid="playlist-page"] .main-trackList-rowMainContent { min-width: 0; flex: 1; }
      [data-testid="playlist-page"] .main-trackList-rowTitle { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      [data-testid="playlist-page"] .main-trackList-rowSubTitle { font-size: 13px; opacity: .65; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      [data-testid="playlist-page"] .main-trackList-rowSectionEnd { flex: none; }
      [data-testid="playlist-page"] .main-trackList-rowAddToPlaylistButton { width: 32px; height: 32px; border-radius: 50%; border: 0; background: rgba(255,255,255,.12); color: #fff; cursor: pointer; }
    </style>
    <section class="playlist-playlist-playlistInlineCurationWrapper">
      <div class="playlist-playlist-playlistInlineCurationTitle"><h2>Suggested songs</h2></div>
      <div class="playlist-playlist-searchBoxContainer">
        <div class="playlist-inlineSearchBox-filterInputContainer">
          <input class="playlist-inlineSearchBox-filterInput" type="search" placeholder="Find songs to add" aria-label="Find songs to add">
        </div>
      </div>
      <div class="playlist-playlist-recommendedTrackList">
        <div class="main-trackList-trackList" role="list">
          ${suggestedTracks.map(suggestedRow).join('')}
        </div>
      </div>
    </section>`;
  const actionBarHTML = (grey) => `<div data-testid="action-bar"><div data-testid="action-bar-row">
      <button aria-label="Play" ${grey ? 'disabled' : ''}><span></span></button>
      <button aria-label="Add" data-encore-id="buttonTertiary" ${grey ? 'style="color:#6f6f76;opacity:.55"' : ''}>Add</button>
      <button aria-label="Name and details" data-encore-id="buttonTertiary" ${grey ? 'style="color:#6f6f76;opacity:.55"' : ''}>Name and details</button>
    </div></div>`;


  // ---------- artist page, About card and details sheet, shaped as Spotify 1.3.14 draws them ----------
  // Its hashed class names are stood in for by plain stock-* ones (Tess must not rely on either).
  const BIO = 'The Testers formed in 1995 around two singers who met as dancers on a late night television show. With a third vocalist joining soon after, the group recorded a debut single that cracked the Top 40 early the next year. The follow up was an even bigger hit, and they went on to score ten consecutive Top Ten entries, including the title track of their first album and a chart-topping ballad that radio still plays. A second album followed, then a covers collection that closed the decade.';
  const shelfHTML = (title, n, kind, wide) => `<section class="stock-shelf" data-shelf="shelf" aria-label="${esc(title)}">
      <div class="stock-shelfhead"><h2>${esc(title)}</h2><a href="#">Show all</a></div>
      <div class="stock-grid${wide ? ' wide' : ''}">${Array.from({ length: n }, (_, i) => `<div data-encore-id="card"><img src="${art(kind + i)}" alt=""><div data-encore-id="cardTitle">${esc(title)} ${i + 1}</div><div data-encore-id="cardSubtitle">${2024 - i} • Single</div></div>`).join('')}</div>
    </section>`;
  const concertsHTML = () => `<div><div class="stock-shelfhead"><h2>On Tour</h2><a href="#">View all upcoming concerts (53)</a></div>
      <ul class="stock-concerts">${[['Nov', 25, 'Milan'], ['Nov', 27, 'Madrid'], ['Nov', 28, 'Lisbon'], ['Feb', 2, 'Birmingham']].map(([m, d, city]) => `<li><a href="/concert/${city}"><time class="stock-date"><p>${m}</p><p>${d}</p></time><div><b>${city}</b><span>The Testers</span><span>Fri 8:30 PM • Arena</span></div></a></li>`).join('')}</ul></div>`;
  const aboutOnPageHTML = () => `<div><div><h2>About</h2><div class="stock-aboutgrid"><button type="button" aria-label="The Testers" class="stock-aboutbig" style="background-image:linear-gradient(rgba(0,0,0,.1),rgba(0,0,0,.6)),url('${art('photo-about')}')"><div class="stock-aboutbig-content"><div>304,974 monthly listeners</div><div>${BIO}</div></div></button></div></div></div>`;
  const artistFullHTML = (bare) => `<style>
      [data-testid="artist-page"] { background: #121212; }
      .stock-fill { background-color: #121212; isolation: isolate; }
      .artist-bg { position: absolute; inset: 0; background-size: cover; }
      .contentSpacing { padding: 0 24px; }
      .stock-popular { display: grid; grid-template-columns: ${bare ? '1fr' : '2fr 1fr'}; gap: 24px; }
      .stock-popular h2, .stock-shelfhead h2, .stock-aboutwrap h2 { font-size: 24px; margin: 24px 0 12px; }
      .stock-row { display: flex; align-items: center; gap: 12px; height: 56px; padding: 0 8px; }
      .stock-row img { width: 40px; height: 40px; border-radius: 4px; }
      .stock-shelf { margin-top: 8px; }
      .stock-shelfhead { display: flex; justify-content: space-between; align-items: baseline; }
      .stock-shelfhead a { color: #a7a7a7; font-size: 14px; }
      .stock-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); }
      .stock-grid img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 6px; }
      .stock-grid.wide img { aspect-ratio: 16 / 9; }
      .stock-grid [data-encore-id="card"] { padding: 10px; }
      .stock-concerts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 0; padding: 0; list-style: none; }
      .stock-concerts a { display: flex; gap: 12px; color: #fff; text-decoration: none; }
      .stock-date p { margin: 0; }
      .stock-date { width: 56px; height: 56px; display: grid; place-items: center; background: #1f1f1f; border-radius: 4px; }
      .stock-concerts a > div:last-child { display: flex; flex-direction: column; font-size: 13px; color: #a7a7a7; }
      .stock-concerts a > div:last-child b { color: #fff; font-size: 15px; }
      .stock-aboutbig { all: unset; box-sizing: border-box; display: flex; align-items: flex-end; width: 100%; max-width: 680px; min-height: 340px; padding: 24px; background-size: cover; background-position: center; cursor: pointer; }
      .stock-aboutbig-content { display: flex; flex-direction: column; gap: 8px; max-width: 480px; }
      .stock-aboutbig-content div:last-child { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
    </style>
    <section data-testid="artist-page" data-test-uri="spotify:artist:art1"><div class="stock-overview">
      <div class="before-scroll-node-placeholder"></div>
      <div class="before-scroll-node">${scenario === 'artist-full-nophoto' ? '' : `<div><div class="artist-bg" style="background-image:url('${art('photo-hero')}')"></div></div>`}</div>
      <div class="main-entityHeader-container"><div class="main-entityHeader-contentWrapper"><div class="main-entityHeader-imageContainer"><img class="main-entityHeader-image" src="${art('photo-hero')}"></div><div class="main-entityHeader-headerText"><h1>The Testers</h1></div></div></div>
      <div class="stock-fill"><div><div class="contentSpacing" data-testid="action-bar"><div data-testid="action-bar-row"><button aria-label="Play"><span></span></button><button aria-label="Follow">Follow</button></div></div></div>
      <div class="contentSpacing">
        <div><div class="stock-popular"><div><h2>Popular</h2>${[1, 2, 3, 4, 5].map((i) => `<div class="stock-row" data-testid="tracklist-row"><span>${i}</span><img src="${art('pop' + i)}" alt=""><span>Song number ${i}</span></div>`).join('')}</div>${bare ? '' : `<div><h2>Artist pick</h2><img src="${art('pick')}" alt="" style="width:100%;border-radius:6px"></div>`}</div></div>
        ${shelfHTML('Discography', 6, 'disc')}
        ${shelfHTML('Featuring The Testers', 6, 'feat')}
        ${bare ? '' : shelfHTML('Music videos', 6, 'video', true)}
        ${bare ? '' : concertsHTML()}
        <div class="stock-aboutwrap">${aboutOnPageHTML()}</div>
        ${shelfHTML('Fans also like', 6, 'fans')}
        <div></div>
      </div></div>
    </div></section>`;

  const aboutCardHTML = () => `<style>
      .stock-about-wrap { border-radius: 8px; overflow: hidden; margin-top: 12px; }
      .stock-about { display: flex; flex-direction: column; position: relative; overflow: hidden; background: #1f1f1f; }
      .stock-about a, .stock-about button { position: relative; z-index: 1; }
      .stock-about-head { position: relative; height: 220px; padding: 16px 16px 0; box-sizing: border-box; background-size: cover; background-position: center; }
      .stock-about-head h2 { margin: 0; font-size: 16px; }
      .stock-about-head h2 button { all: unset; cursor: pointer; }
      .stock-about-body { padding: 16px; background: #1f1f1f; }
      .stock-about-body > a { color: #fff; font-weight: 700; text-decoration: none; }
      .stock-about-row button, .stock-credits button { border: 1px solid #727272; background: transparent; color: #fff; border-radius: 999px; padding: 4px 14px; }
      .stock-about-row { display: flex; justify-content: space-between; align-items: center; margin: 8px 0; color: #a7a7a7; font-size: 14px; }
      .stock-about-bio { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; color: #a7a7a7; font-size: 14px; line-height: 20px; }
      .stock-about-overlay { position: absolute; inset: 0; z-index: 0; }
    </style>
    <div class="stock-about-wrap"><div><div class="stock-about">
      <div><div class="stock-about-head" style="background-image:linear-gradient(rgba(0,0,0,.6),rgba(0,0,0,0) 50%),url('${art('photo-about')}')"><div><h2><div><button type="button">About the artist</button></div></h2></div></div>
        <div class="stock-about-body"><a href="/artist/art1"><span>The Testers</span></a><div class="stock-about-row"><div>304,974 monthly listeners</div><button type="button" data-encore-id="buttonSecondary">Follow</button></div><span dir="auto" class="stock-about-bio">${BIO}</span></div></div>
      <div aria-hidden="true" class="stock-about-overlay"></div>
    </div></div></div>
    <section class="stock-credits"><h2>Credits</h2><a href="/artist/art1"><span>The Testers</span></a><button type="button">Follow</button></section>`;

  const openArtistDetails = ({ images = 1, bio = true } = {}) => {
    const d = html(`<dialog aria-label="The Testers" class="stock-sheet">
      <style>
        .stock-sheet { padding: 0; border: 0; color: #fff; background: #121212; border-radius: 8px; width: 768px; max-width: 90vw; max-height: 70vh; flex-direction: column; overflow: hidden; }
        .stock-sheet[open] { display: flex; }
        .stock-sheet > button { position: absolute; top: 16px; right: 16px; z-index: 2; width: 32px; height: 32px; border: 0; border-radius: 50%; background: rgba(0,0,0,.6); color: #fff; }
        .stock-scroll { overflow: auto; min-height: 0; }
        .stock-gallery { position: relative; width: 100%; padding-bottom: 56.25%; }
        .stock-gallery ul { position: absolute; inset: 0; margin: 0; padding: 0; list-style: none; display: flex; overflow: hidden; background: #000; }
        .stock-gallery li { flex: 0 0 100%; }
        .stock-gallery img { width: 100%; height: 100%; object-fit: contain; }
        .stock-content { padding: 40px; }
        .stock-cols { display: flex; flex-direction: row; }
        .stock-stats { display: flex; flex-direction: column; margin-right: 40px; }
        .stock-stats b { font-size: 32px; }
        .stock-stats > div { margin-bottom: 24px; display: flex; flex-direction: column; }
        .stock-biocol { width: 509px; margin-top: -12px; }
        .stock-bio { color: #a7a7a7; }
        .stock-details { margin-top: 24px; padding: 16px; border-radius: 8px; background: #242424; }
      </style>
      <button type="button" aria-label="Close">×</button>
      <div class="stock-scroll"><div style="display:contents">
        ${images ? `<div class="stock-gallery"><ul>${Array.from({ length: images }, (_, i) => `<li aria-hidden="${i > 0}"><img src="${art('photo-sheet' + i)}" alt=""></li>`).join('')}</ul></div>` : ''}
        <div class="stock-content"><div class="stock-cols">
          <div class="stock-stats"><div><b>189,292</b><span>Followers</span></div><div><b>304,974</b><span>Monthly Listeners</span></div>
            <div><b style="font-size:15px">Ho Chi Minh City, VN</b><span>19,332 listeners</span></div><div><b style="font-size:15px">Hanoi, VN</b><span>18,454 listeners</span></div></div>
          <div class="stock-biocol">${bio ? `<div class="stock-bio" dir="auto">${[BIO, BIO, BIO].map((p) => `<p>${p}</p>`).join('')}</div>` : ''}
            <div class="stock-details"><h2>Artist details</h2><ul><li><span>Verified by Spotify</span></li><li><span>Released music in the last year</span></li></ul></div></div>
        </div></div>
      </div></div>
    </dialog>`);
    d.querySelector('button').onclick = () => d.remove();
    document.body.appendChild(d);
    d.showModal();
    return d;
  };

  function pageHTML(path) {
    if (path === '/' || path === '/home') {
      const card = (uri, title, sub, img) => `<div data-encore-id="card"><a href="/${uri.split(':')[1]}/${uri.split(':')[2]}"><img src="${img}"></a><div id="card-title-${uri}">${title}</div><div data-encore-id="cardTitle">${title}</div><div data-encore-id="cardSubtitle">${sub}</div></div>`;
      return `<div data-testid="home-page">
        <div class="home-sticky" style="position:sticky;top:0">
          <div data-encore-id="chip">All</div>
        </div>
        <div class="main-home-content">
          <section data-testid="component-shelf"><h2>Made For You</h2>${card('spotify:playlist:daily1', 'Daily Mix 1', 'Made for Alex', art('d1'))}${card('spotify:playlist:daily2', 'Daily Mix 2', 'Made for Alex', art('d2'))}</section>
          <section data-testid="component-shelf"><h2>Jump back in</h2>${card('spotify:playlist:jump1', 'Jump Mix', 'Jump back in', art('j1'))}${card('spotify:album:alb1', 'Test Album One', 'The Testers', art('alb1'))}</section>
          <section data-testid="component-shelf"><h2>Recently played</h2>${card('spotify:playlist:rec1', 'Recent Mix', 'Recently played', art('r1'))}</section>
        </div>
      </div>`;
    }
    if (path.startsWith('/playlist/')) {
      const id = path.split('/')[2] || 'pl1';
      const uri = 'spotify:playlist:' + id;
      const title = state.names.get(uri) || (scenario === 'empty-playlist' ? 'My Playlist #1' : 'Test Playlist');
      const isEmpty = scenario === 'empty-playlist' || scenario === 'suggested-long' || state.emptyPlaylists.has(id);
      if (!isEmpty) {
        return `<style>[data-testid="playlist-page"] .main-entityHeader-container, [data-testid="album-page"] .main-entityHeader-container { background: rgb(40, 40, 46); }</style>
        <div data-testid="playlist-page">
          <div class="main-entityHeader-container"><div class="main-entityHeader-contentWrapper"><div class="main-entityHeader-imageContainer"><img class="main-entityHeader-image" src="${art('pl1')}"></div><div class="main-entityHeader-headerText"><div class="main-entityHeader-title"><h1>${esc(title)}</h1></div></div></div></div>
          ${actionBarHTML(false)}
          <div class="playlist-playlist-list main-trackList-trackList"><div class="main-trackList-trackListRow" data-uri="spotify:track:t1"><span>Midnight City Lights</span><button class="main-trackList-rowAddToPlaylistButton" aria-label="Add to playlist">+</button></div></div>
        </div>`;
      }
      return `<div data-testid="playlist-page">
        <div class="main-entityHeader-container">
          <div class="main-entityHeader-backgroundColor"></div>
          <div class="main-entityHeader-contentWrapper">
            <div class="main-entityHeader-imageContainer"><div class="main-entityHeader-imagePlaceholder"><svg width="120" height="120" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></div></div>
            <div class="main-entityHeader-headerText">
              <span class="main-entityHeader-pretitle">Playlist</span>
              <h1>${esc(title)}</h1>
              <div class="main-entityHeader-creatorWrapper"><a href="/user/alex">Alex Test</a><span> · 0 songs</span></div>
            </div>
          </div>
        </div>
        ${actionBarHTML(true)}
        ${suggestedListHTML()}
      </div>`;
    }
    if (path.startsWith('/album/')) {
      return `<style>[data-testid="playlist-page"] .main-entityHeader-container, [data-testid="album-page"] .main-entityHeader-container { background: rgb(40, 40, 46); }</style>
        <div data-testid="album-page">
          <div class="main-entityHeader-container"><div class="main-entityHeader-contentWrapper"><div class="main-entityHeader-imageContainer"><img class="main-entityHeader-image" src="${art('alb1')}"></div><div class="main-entityHeader-headerText"><div class="main-entityHeader-title"><h1>Test Album One</h1></div></div></div></div>
          <div data-testid="action-bar"><div data-testid="action-bar-row"><button aria-label="Play"><span></span></button></div></div>
        </div>`;
    }
    if (path.startsWith('/artist/')) {
      if (scenario.startsWith('artist-full') || scenario === 'artist-bare') {
        return path.split('/')[3] === 'discography' ? '<section data-testid="artist-page"><div class="contentSpacing"><div>Discography list</div></div></section>' : artistFullHTML(scenario === 'artist-bare');
      }
      const bg = scenario === 'artist-nophoto' ? '' : `<div class="artist-bg" style="background-image:url('${art('artist1')}')"></div>`;
      return `<div data-testid="artist-page">
        <div class="before-scroll-node-placeholder"></div>
        <div class="before-scroll-node">${bg}</div>
        <div class="main-entityHeader-container"><div class="main-entityHeader-contentWrapper"><img src="${art('artist1')}"><div class="main-entityHeader-headerText"><h1>${'The Testers'}</h1></div></div></div>
        <div data-testid="action-bar"><div data-testid="action-bar-row"><button aria-label="Play"><span></span></button><button aria-label="Follow">Follow</button></div></div>
        <div class="artist-body" style="height:2000px"></div>
      </div>`;
    }
    if (path.startsWith('/preferences')) {
      const row = (id, title) => `<div data-settings-row><div><label for="${id}">${title}</label><span>Desc</span></div><input id="${id}" type="checkbox"></div>`;
      return `<div data-testid="settings-page">
        <section><h2>Account</h2><hr>${row('acc1', 'Account')}${row('acc2', 'Language')}</section>
        <section><h2>Playback</h2><hr>${row('pb1', 'Playback')}</section>
      </div>`;
    }
    if (path.startsWith('/search')) {
      return `<div data-testid="search-page"><h1>Search</h1><p>Results</p></div>`;
    }
    return `<div data-testid="generic-page"><h1>Page ${path}</h1></div>`;
  }

  function buildChrome() {
    document.body.innerHTML = '';
    document.body.innerHTML = `
      <div class="Root">
        <div id="Desktop_LeftSidebar_Id">
          <div class="lib-head-wrap"><header><button aria-label="Collapse Your Library"></button><div role="listbox"><div data-encore-id="listRow"><span id="listrow-title-spotify:playlist:pl1">Test Playlist</span></div></div></header></div>
          <div class="lib-list"><input type="search" placeholder="Search library" aria-label="Search library"><div data-encore-id="listRow"><span id="listrow-title-spotify:playlist:pl1">Test Playlist</span></div></div>
        </div>
        <div id="main"><div class="main-view-container"><div class="main-view-container__scroll-node" style="overflow:auto;height:80vh"><div id="main-view"></div></div></div></div>
        <div class="Root__right-sidebar-peek">
          <div class="tess-fake-npv-root">
            <div class="npv-media"><div data-testid="cover-art-slot"><div data-testid="cover-art-image"></div></div></div>
            <div class="npv-col">
              <div class="npv-line npv-title"><div><a href="/album/alb1"><span>Midnight City Lights</span></a></div></div>
              <div class="npv-line npv-artist"><div><a href="/artist/art1"><span>The Testers</span></a></div></div>
              <div data-testid="lyrics-npv-section"><div>Spotify lyrics preview</div></div>
            </div>
          </div>
        </div>
        <div id="global-nav-bar"><form role="search"><input placeholder="Search"></form><button aria-label="Home"><svg width="16" height="16"><path d="M0 0"/></svg></button><button aria-label="Go back"><svg width="16" height="16"><path d="M0 0"/></svg></button></div>
        <div class="main-topBar-container"><span>Top</span></div>
        <aside data-testid="now-playing-bar">
          <button data-testid="control-button-queue" aria-label="Queue">Queue</button>
          <button aria-label="Connect to a device">Devices</button>
          <button data-testid="pip-toggle-button" aria-label="Open Miniplayer">PiP</button>
          <span data-testid="context-item-info-quality">Very High</span>
          <button class="dj-stock"><svg width="16" height="16"><circle cx="8" cy="8" r="4"/></svg></button>
          <div data-testid="now-playing-widget-v2"><button aria-label="Add to Liked Songs" class="save-btn">Save</button></div>
          <button aria-label="Lyrics">Lyrics</button>
          <button aria-label="Expand Now Playing view">Expand</button>
        </aside>
        <div data-testid="user-widget-link" aria-label="Alex Test"><img src="${art('user')}"></div>
      </div>`;
    document.querySelector('.save-btn').addEventListener('click', () => {
      const on = !document.querySelector('.save-btn').classList.contains('bright-accent');
      document.querySelector('.save-btn').classList.toggle('bright-accent', on);
      Player.setHeart(on);
    });
    document.querySelector('[data-testid="pip-toggle-button"]').addEventListener('click', () => log('spotify-miniplayer'));
    document.querySelector('[data-testid="control-button-queue"]').addEventListener('click', () => log('queue-button-click'));
    document.querySelector('[aria-label="Connect to a device"]').addEventListener('click', () => log('devices-button-click'));
    document.querySelector('.dj-stock').addEventListener('click', () => log('dj-stock-click'));
  }

  function wirePlaylistPage() {
    const input = document.querySelector('#main-view .playlist-inlineSearchBox-filterInput');
    if (!input) return;
    input.addEventListener('input', () => {
      const term = input.value.trim().toLowerCase();
      for (const row of document.querySelectorAll('#main-view .playlist-playlist-recommendedTrackList .main-trackList-trackListRow')) {
        row.hidden = !!term && !row.textContent.toLowerCase().includes(term);
      }
    });
  }

  function renderRoute(path) {
    const mv = document.getElementById('main-view');
    if (!mv) return;
    mv.innerHTML = pageHTML(path);
    wirePlaylistPage();
    // settings nav needs scrollable; nothing extra
  }

  function syncNpv() {
    const it = state.item;
    const title = it?.name || '';
    const artist = (it?.artists || []).map((a) => a.name).filter(Boolean).join(', ');
    const titleLink = document.querySelector('.npv-title a');
    const artistLink = document.querySelector('.npv-artist a');
    const toPath = (uri, fallback) => {
      const parts = String(uri || '').split(':');
      return parts.length >= 3 ? `/${parts[1]}/${parts[2]}` : fallback;
    };
    if (titleLink) {
      titleLink.querySelector('span').textContent = title;
      titleLink.setAttribute('href', toPath(it?.album?.uri, '/album/alb1'));
    }
    if (artistLink) {
      artistLink.querySelector('span').textContent = artist;
      artistLink.setAttribute('href', toPath(it?.artists?.[0]?.uri, '/artist/art1'));
    }
  }

  buildChrome();
  if (scenario === 'about-card') document.querySelector('.npv-col').insertAdjacentHTML('beforeend', aboutCardHTML());
  window.__fake.openArtistDetails = openArtistDetails;
  syncNpv();
  renderRoute(state.path);
  document.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    const bar = e.target.closest('[data-testid="action-bar-row"] button[aria-label]');
    if (bar) log('action-bar', bar.getAttribute('aria-label'));
    const add = e.target.closest('.main-trackList-rowAddToPlaylistButton');
    if (add) {
      e.preventDefault();
      window.__fake.addSuggested(add.dataset.uri);
    }
  });
  // Counts every click on Spotify's miniplayer button before Tess can stop it, and ends a click loop (#235) after 20 so
  // the page can still report it.
  document.addEventListener('click', (e) => {
    const b = e.target instanceof Element && e.target.closest('[data-testid="pip-toggle-button"]');
    if (!b) return;
    window.__fake.pipClicks = (window.__fake.pipClicks || 0) + 1;
    if (window.__fake.pipClicks > 20 && !window.__fake.stoppedLoop) {
      window.__fake.stoppedLoop = true;
      try { Object.defineProperty(window, 'documentPictureInPicture', { value: { requestWindow: () => new Promise(() => {}) }, configurable: true }); } catch {}
    }
  }, true);

  // ?gql=loader is Spotify 1.3.14 (#259): no Spicetify.GraphQL.Request, only Spotify's own loader. ?gql=none has neither.
  if (params.get('gql')) {
    const request = GraphQL.Request;
    delete GraphQL.Request;
    if (params.get('gql') === 'loader') Platform.GraphQLLoader = (def, vars) => { log('GraphQLLoader', def?.name); return request(def, vars); };
  }

  // Expose Spicetify, with delayed-arrival scenarios.
  const expose = () => { window.Spicetify = Spicetify; };
  // A late service arrives when the test calls __fake.arrive(), so a slow machine cannot change the order.
  if (scenario === 'late-spicetify') {
    setTimeout(expose, 1500);
  } else if (scenario === 'very-late-spicetify') {
    setTimeout(expose, 9000);
  } else if (scenario === 'no-spicetify') {
    // never expose
  } else if (scenario === 'late-player') {
    const savedPlayer = Spicetify.Player;
    delete Spicetify.Player;
    expose();
    setTimeout(() => { Spicetify.Player = savedPlayer; }, 1500);
  } else if (scenario === 'no-history') {
    delete Spicetify.Platform.History;
    expose();
  } else if (scenario === 'late-history') {
    const saved = Spicetify.Platform.History;
    delete Spicetify.Platform.History;
    expose();
    setTimeout(() => { Spicetify.Platform.History = saved; }, 1500);
  } else if (scenario === 'late-services') {
    const names = ['LibraryAPI', 'UserAPI', 'PlayerAPI', 'PlaybackAPI'];
    const saved = Object.fromEntries(names.map((n) => [n, Platform[n]]));
    const { CosmosAsync: lateCosmos, GraphQL: lateGraphQL } = Spicetify;
    for (const n of names) delete Platform[n];
    delete Spicetify.CosmosAsync;
    Spicetify.GraphQL = { Definitions: {} };
    expose();
    window.__fake.arrive = () => { Object.assign(Platform, saved); Object.assign(Spicetify, { CosmosAsync: lateCosmos, GraphQL: lateGraphQL }); };
  } else if (scenario === 'late-cosmos') {
    const saved = Spicetify.CosmosAsync; delete Spicetify.CosmosAsync; expose();
    window.__fake.arrive = () => { Spicetify.CosmosAsync = saved; };
  } else if (scenario === 'late-cosmos-lyrics' || scenario === 'late-cosmos-artist') {
    const saved = Spicetify.CosmosAsync; delete Spicetify.CosmosAsync; expose();
    window.__fake.arrive = () => { Spicetify.CosmosAsync = saved; };
  } else if (scenario === 'late-graphql') {
    const saved = Spicetify.GraphQL; Spicetify.GraphQL = { Definitions: {} }; expose();
    window.__fake.arrive = () => { Spicetify.GraphQL = saved; };
  } else if (scenario === 'late-libraryapi') {
    const saved = Platform.LibraryAPI; delete Platform.LibraryAPI; expose();
    window.__fake.arrive = () => { Platform.LibraryAPI = saved; };
  } else if (scenario === 'late-menu') {
    const saved = Spicetify.Menu; delete Spicetify.Menu; expose();
    window.__fake.arrive = () => { Spicetify.Menu = saved; };
  } else if (scenario === 'late-rootlistapi') {
    const saved = Platform.RootlistAPI; delete Platform.RootlistAPI; expose();
    window.__fake.arrive = () => { Platform.RootlistAPI = saved; };
  } else if (scenario === 'late-userapi') {
    const saved = Platform.UserAPI; delete Platform.UserAPI; expose();
    window.__fake.arrive = () => { Platform.UserAPI = saved; };
  } else if (scenario === 'late-playerapi') {
    const saved = Platform.PlayerAPI; delete Platform.PlayerAPI; expose();
    window.__fake.arrive = () => { Platform.PlayerAPI = saved; };
  } else if (scenario === 'late-queue') {
    const saved = Spicetify.Queue; delete Spicetify.Queue; expose();
    window.__fake.arrive = () => { Spicetify.Queue = saved; };
  } else if (scenario === 'late-playbackapi') {
    const saved = Platform.PlaybackAPI; delete Platform.PlaybackAPI; expose();
    window.__fake.arrive = () => { Platform.PlaybackAPI = saved; };
  } else if (scenario === 'late-playlistapi') {
    const saved = Platform.PlaylistAPI; delete Platform.PlaylistAPI; expose();
    window.__fake.arrive = () => { Platform.PlaylistAPI = saved; };
  } else if (scenario === 'late-bar' || scenario === 'very-late-bar') {
    const bar = document.querySelector('[data-testid="now-playing-bar"]');
    bar.remove();
    expose();
    setTimeout(() => { document.querySelector('.Root')?.appendChild(bar); }, scenario === 'late-bar' ? 1500 : 9000);
  } else if (scenario === 'no-graphql') {
    delete Spicetify.GraphQL;
    expose();
  } else if (scenario === 'no-cosmos') {
    delete Spicetify.CosmosAsync;
    expose();
  } else if (scenario === 'no-playbackapi') {
    delete Spicetify.Platform.PlaybackAPI;
    expose();
  } else if (scenario === 'no-queue') {
    delete Spicetify.Queue;
    expose();
  } else if (scenario === 'no-userapi') {
    delete Spicetify.Platform.UserAPI;
    expose();
  } else if (scenario === 'no-libraryapi') {
    delete Spicetify.Platform.LibraryAPI;
    expose();
  } else if (scenario === 'no-playerapi') {
    delete Spicetify.Platform.PlayerAPI;
    expose();
  } else if (scenario === 'recents-hang') {
    Spicetify.Platform.RecentlyPlayedAPI.getContexts = () => new Promise(() => {});
    expose();
  } else if (scenario === 'no-recentlyplayed') {
    delete Spicetify.Platform.RecentlyPlayedAPI;
    expose();
  } else {
    expose();
  }
})();
