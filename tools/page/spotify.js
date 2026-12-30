// A stand-in for Spotify's page and Spicetify, for tools/test-page.mjs. It loads before the built theme.
// ?scenario= picks what is playing, and which of Spotify's services is missing, failing or late.
(() => {
  // Anchor the page clock to a fixed Friday noon (ticking forward normally) so Dial ordering, greetings,
  // dayparts, and On This Day never depend on the real weekday, hour, or day of month (#327).
  if (!window.__tessClockFixed && Date.name === 'Date') {
    const Real = Date;
    const ahead = new Real(2027, 0, 8, 12, 0, 0).getTime() - Real.now();
    window.Date = class extends Real {
      constructor(...a) { if (a.length) super(...a); else super(Real.now() + ahead); }
      static now() { return Real.now() + ahead; }
    };
    window.__tessClockFixed = true;
  }
  const params = new URLSearchParams(location.search);
  const scenario = params.get('scenario') || 'normal';
  const isLayout = scenario.startsWith('layout');
  const q = (s, r = document) => r.querySelector(s);
  const log = (...a) => { (window.__fake.logs ||= []).push(a.map(String).join(' ')); };
  // an answer the test lets through when it chooses, with __fake.answer()
  const held = [];
  const hold = (value) => new Promise((resolve) => held.push(() => resolve(value)));
  const html = (s) => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content.firstElementChild; };

  // ---------- localStorage seeding ----------
  const isRealStart = scenario === 'real-start';
  try {
    if (params.get('keep') !== '1') {
      const keepLoader = new Set(['tess:bundle', 'tess:good', 'tess:bad', 'tess:rev:stable']);
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('tess:') && !(isRealStart && keepLoader.has(k))) localStorage.removeItem(k);
      }
    }
    if (scenario !== 'welcome' && scenario !== 'fresh') localStorage.setItem('tess:onboarded', '1');
    if (scenario !== 'welcome' && scenario !== 'fresh' && scenario !== 'whatsnew-auto') localStorage.setItem('tess:seen-release', '__RELEASE__');
    if (isRealStart && params.get('nodialcache') !== '1') {
      const cachedDial = [
        { uri: 'spotify:playlist:pl1', title: 'Test Playlist', subtitle: 'Alex Test', img: `${location.origin}/art/pl1.svg`, kind: 'playlist', source: 'recent', reason: 'Played recently' },
        { uri: 'spotify:playlist:daily1', title: 'Daily Mix 1', subtitle: 'Made for Alex', img: `${location.origin}/art/d1.svg`, kind: 'playlist', source: 'madeFor', reason: 'Made for you' },
        { uri: 'spotify:playlist:jump1', title: 'Jump Mix', subtitle: 'Jump back in', img: `${location.origin}/art/j1.svg`, kind: 'playlist', source: 'jumpBackIn', reason: 'Jump back in' },
        { uri: 'spotify:album:alb1', title: 'Test Album One', subtitle: 'The Testers', img: `${location.origin}/art/alb1.svg`, kind: 'album', source: 'library', reason: 'From your library' },
        { uri: 'spotify:playlist:rec1', title: 'Recent Mix', subtitle: 'Recently played', img: `${location.origin}/art/r1.svg`, kind: 'playlist', source: 'recent', reason: 'Played recently' },
        { uri: 'spotify:playlist:stale1', title: 'Yesterday Mix', subtitle: 'Old cached pick', img: `${location.origin}/art/s1.svg`, kind: 'playlist', source: 'other', reason: 'For you' },
      ];
      localStorage.setItem('tess:dialItems', JSON.stringify(cachedDial));
    }
    if (scenario === 'restore-settings') {
      localStorage.setItem('tess:settings', JSON.stringify({ videoFullscreen: false, npStyle: 'vinyl', coverVideo: false, panelVideo: false, artistVideo: false, sideLyrics: false, circadian: false }));
    }
    if (scenario === 'restore-settings2') {
      localStorage.setItem('tess:settings', JSON.stringify({ videoFullscreen: true, npStyle: 'cover', coverVideo: false, panelVideo: true, artistVideo: true, sideLyrics: true, circadian: true }));
    }
    if (scenario === 'artist-light-video') {
      localStorage.setItem('tess:settings', JSON.stringify({ coverVideo: false, panelVideo: false }));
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
  const initialPath = scenario === 'empty-playlist' ? '/playlist/new1' : scenario === 'suggested-long' || scenario.startsWith('header-') ? '/playlist/pl1' : '/';
  const state = {
    path: initialPath,
    paused: false,
    shuffle: false,
    repeat: 0,
    volume: 0.7,
    // with nothing chosen Spotify has no position and no timestamp, so Spicetify's clock reads decades
    position: edgeTrack ? 30000 : 0,
    timestamp: edgeTrack ? Date.now() : 0,
    duration: edgeTrack?.duration?.milliseconds || 214000,
    item: edgeTrack,
    context: edgeTrack ? { uri: 'spotify:playlist:pl1', metadata: { context_description: 'Test Playlist' } } : null,
    listeners: {},
    historyListeners: new Set(),
    libEvents: new Map(),
    playlistEvents: new Map(),
    playerEvents: new Map(),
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
    emitPlaylistEvent(name, data) { (state.playlistEvents.get(name) || []).slice().forEach((fn) => fn({ type: name, data })); },
    emitPlayerEvent(name, data) { (state.playerEvents.get(name) || []).slice().forEach((fn) => fn({ type: name, data })); },
    save(name) {
      libItems.push({ uri: 'spotify:album:' + name, name, type: 'album', images: [], lastPlayedAt: new Date().toISOString(), pinned: true });
      window.__fake.emitLibEvent('update', { list: 'albums' });
    },
    saveItem(item, list = 'albums', { event = true } = {}) {
      if (!libItems.some((i) => i.uri === item.uri)) libItems.unshift({ ...item, lastPlayedAt: new Date().toISOString(), pinned: !!item.pinned });
      if (event) window.__fake.emitLibEvent('update', { list });
    },
    saveItems(items, list = 'albums', { event = true } = {}) {
      const have = new Set(libItems.map((i) => i.uri));
      const fresh = [];
      for (const item of items) {
        if (!item?.uri || have.has(item.uri)) continue;
        have.add(item.uri);
        fresh.push({ ...item, lastPlayedAt: item.lastPlayedAt || new Date().toISOString(), pinned: !!item.pinned });
      }
      if (fresh.length) libItems.unshift(...fresh);
      if (event) window.__fake.emitLibEvent('update', { list });
    },
    removeItem(uri, list = 'albums') {
      const i = libItems.findIndex((x) => x.uri === uri);
      if (i >= 0) libItems.splice(i, 1);
      window.__fake.emitLibEvent('update', { list });
    },
    pin(uri, isPinned) {
      const it = libItems.find((i) => i.uri === uri);
      if (it) it.pinned = !!isPinned;
      window.__fake.emitLibEvent('update_pin', { uri, isPinned: !!isPinned });
    },
    emitRootEvent(name, data) { (rootEvents.get(name) || []).slice().forEach((fn) => fn({ type: name, data })); },
    findRootItem(id) {
      const uri = 'spotify:playlist:' + id;
      const walk = (list) => {
        for (const it of list || []) {
          if (it.uri === uri) return it;
          if (it.items) { const found = walk(it.items); if (found) return found; }
        }
        return null;
      };
      return walk(rootItems);
    },
    renamePlaylist(id, name, { event = 'root' } = {}) {
      const uri = 'spotify:playlist:' + id;
      state.names.set(uri, name);
      const r = window.__fake.findRootItem(id);
      if (r) r.name = name;
      const l = libItems.find((i) => i.uri === uri);
      if (l) l.name = name;
      if (event === 'root') window.__fake.emitRootEvent('operation_complete', { operation: 'rename', items: [{ ...(r || { uri, type: 'playlist' }), name }] });
      else if (event === 'library') window.__fake.emitLibEvent('update', { list: 'playlists' });
    },
    setPlaylistCover(id, url, { event = 'root' } = {}) {
      const uri = 'spotify:playlist:' + id;
      const r = window.__fake.findRootItem(id);
      if (r) r.images = [{ url }];
      const l = libItems.find((i) => i.uri === uri);
      if (l) l.images = [{ url }];
      if (event === 'root') window.__fake.emitRootEvent('operation_complete', { operation: 'update', items: [{ ...(r || { uri, type: 'playlist' }), images: [{ url }] }] });
      else if (event === 'playlist') window.__fake.emitPlaylistEvent('update', { uri });
    },
    movePlaylist(id, folderId) {
      const uri = 'spotify:playlist:' + id;
      let item = null;
      const pull = (list) => {
        const i = (list || []).findIndex((x) => x.uri === uri);
        if (i >= 0) return list.splice(i, 1)[0];
        for (const it of list || []) if (it.items) { const got = pull(it.items); if (got) return got; }
        return null;
      };
      item = pull(rootItems);
      if (!item) return;
      if (folderId == null) {
        rootItems.unshift(item);
        window.__fake.emitRootEvent('operation_complete', { operation: 'move', items: [{ ...item, folderUri: null }] });
        return;
      }
      let folder = rootItems.find((x) => x.uri === 'spotify:folder:' + folderId);
      if (!folder) {
        folder = { uri: 'spotify:folder:' + folderId, name: 'Folder ' + folderId, type: 'folder', items: [] };
        rootItems.push(folder);
      }
      folder.items = folder.items || [];
      folder.items.push(item);
      window.__fake.emitRootEvent('operation_complete', { operation: 'move', items: [{ ...item, folderUri: folder.uri }] });
    },
    playlistAddSilent(id, track) {
      const uri = 'spotify:playlist:' + id;
      const list = playlistData.get(uri) || [];
      list.push(track);
      playlistData.set(uri, list);
    },
    playlistAdd(id, track) {
      const uri = 'spotify:playlist:' + id;
      const list = playlistData.get(uri) || [];
      list.push(track);
      playlistData.set(uri, list);
      window.__fake.emitPlaylistEvent('operation_complete', { uri, operation: 'add', items: [{ uri: track.uri }] });
      window.__fake.emitPlaylistEvent('update', { uri });
    },
    playlistRemove(id, match) {
      const uri = 'spotify:playlist:' + id;
      const list = playlistData.get(uri) || [];
      const i = typeof match === 'number' ? match : list.findIndex((t) => t.uri === match);
      if (i >= 0) list.splice(i, 1);
      playlistData.set(uri, list);
      window.__fake.emitPlaylistEvent('operation_complete', { uri, operation: 'remove', items: [{ uri: typeof match === 'string' ? match : '' }] });
      window.__fake.emitPlaylistEvent('update', { uri });
    },
    playlistReorder(id, from, to) {
      const uri = 'spotify:playlist:' + id;
      const list = playlistData.get(uri) || [];
      const [t] = list.splice(from, 1);
      if (t) list.splice(to, 0, t);
      playlistData.set(uri, list);
      window.__fake.emitPlaylistEvent('operation_complete', { uri, operation: 'move', items: [{ uri: t?.uri || '' }] });
      window.__fake.emitPlaylistEvent('update', { uri });
    },
    setQueue(tracks, emit = true) {
      window.__fake.setNativeQueue({ queued: [], nextUp: tracks.map(({ contextTrack: t }) => ({ ...t, name: t.metadata.title, artists: [{ name: t.metadata.artist_name }] })) }, emit);
    },
    remoteState(patch = {}) {
      if ('item' in patch) {
        state.item = patch.item;
        state.duration = patch.item?.duration?.milliseconds || 0;
        state.position = patch.position ?? 0;
        state.timestamp = Date.now();
      }
      if ('position' in patch) { state.position = patch.position; state.timestamp = Date.now(); }
      if ('paused' in patch) state.paused = !!patch.paused;
      if ('shuffle' in patch) state.shuffle = !!patch.shuffle;
      if ('repeat' in patch) state.repeat = patch.repeat;
      if ('volume' in patch) Platform.PlaybackAPI._volume = patch.volume;
      if ('context' in patch) state.context = patch.context;
      Player.data = { item: state.item, context: state.context };
      if ('item' in patch) syncNpv();
      window.__fake.emitPlayerEvent('update', { data: Player.data });
    },
    setLiked(on) {
      if (state.item?.metadata) state.item.metadata['collection.in_collection'] = on ? 'true' : 'false';
      document.querySelector('.save-btn')?.classList.toggle('bright-accent', !!on);
      window.__fake.emitLibEvent('update', { list: 'tracks' });
    },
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
      const id = (state.path.match(/^\/playlist\/([^/]+)/) || [])[1];
      if (id) window.__fake.emitPlaylistEvent('update', { uri: 'spotify:playlist:' + id });
    },
    removeCover() {
      const box = document.querySelector('[data-testid="playlist-page"] .main-entityHeader-imageContainer');
      if (box) box.innerHTML = '<div class="main-entityHeader-imagePlaceholder"></div>';
      const id = (state.path.match(/^\/playlist\/([^/]+)/) || [])[1];
      if (id) window.__fake.emitPlaylistEvent('update', { uri: 'spotify:playlist:' + id });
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
      window.__fake.emitPlaylistEvent('operation_complete', { uri: puri, operation: 'add', items: [{ uri: t.uri }] });
      window.__fake.emitPlaylistEvent('update', { uri: puri });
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
    // Spotify's confirmations are drawn dark text on white
    openDialog() {
      document.body.appendChild(html(`<div class="GenericModal__overlay"><div class="GenericModal" role="dialog" aria-label="Delete from Your Library?">
        <div class="encore-light-theme"><h2 class="encore-text">Delete from Your Library?</h2><p class="encore-text">This will delete Test Playlist from your library.</p>
          <button data-encore-id="buttonTertiary" class="dialog-cancel">Cancel</button>
          <button data-encore-id="buttonSecondary" class="dialog-delete"><span class="encore-negative-set">Delete</span></button></div></div></div>`));
    },
    // a collapsed sidebar row's hover card: the row's own title and artist line inside Spotify's tooltip, fade and all
    openHoverCard() {
      const line = 'display:flex;white-space:nowrap;overflow:hidden;mask-image:linear-gradient(90deg,#0000 0,#000 6px calc(100% - 6px),#0000);background:#1f1f1f';
      document.body.appendChild(html(`<div data-tippy-root id="pop-card" style="position:fixed;left:80px;top:420px;z-index:9999">
        <div class="tippy-box" style="background:#282828;border-radius:4px"><div class="tippy-content" style="padding:12px"><div role="tooltip" style="background:#242424;padding:8px"><div style="background:#1a1a1a">
          <div style="white-space:nowrap">My Playlist #45 with a name long enough that it used to be cut off at the edge of its card</div><div style="${line}"><span>Playlist • Alex</span></div></div></div></div></div></div>`));
      document.body.appendChild(html(`<div role="tooltip" id="pop-bare" style="position:fixed;left:460px;top:430px;background:#282828"><span style="${line}">Shuffle</span></div>`));
    },
    // Spotify's small surfaces as Spotify paints them: flat grey boxes, a header band, a footer of its own
    openPops() {
      const pop = (id, style, inner) => {
        const root = html(`<div data-tippy-root style="position:fixed;z-index:9999;${style}">${inner}</div>`);
        root.id = id;
        document.body.appendChild(root);
      };
      const row = (name, on) => `<li><button role="menuitemcheckbox" aria-checked="${on}" style="display:flex;width:100%;gap:12px;align-items:center;padding:8px 16px;border:0;background:transparent;color:#fff;text-align:left">
        <img src="${art(name)}" width="40" height="40" alt=""><span style="flex:1">${name}<br><small>22 songs</small></span><span class="x1ring" style="width:16px;height:16px;border-radius:50%;border:1px solid #777"></span></button></li>`;
      document.head.appendChild(html(`<style>.x1box{width:300px;background:#282828;border-radius:4px}.x1head{background:linear-gradient(#1d1d1f,#242424);box-shadow:0 8px 12px #000;padding:12px}
        .x1head input{width:100%;box-sizing:border-box;padding:10px;border:0;background:#3e3e3e;color:#fff}.x1foot{background:#26262a;padding:14px;text-align:right}
        .x1box button{font:14px sans-serif;color:#fff;background:transparent;border:0;cursor:pointer}.x1box button[data-encore-id="buttonPrimary"]{background:#fff;color:#000;border-radius:99px;padding:8px 20px;font-weight:700}
        #context-menu button{display:block;width:100%;text-align:left;padding:10px 12px;font:14px sans-serif;color:#fff;background:transparent;border:0}
        .x1scroll{position:relative}.x1scroll::after{content:'';position:absolute;inset:auto 0 0;height:20px;background:linear-gradient(transparent,#1a1a1a)}</style>`));
      pop('pop-add', 'left:40px;top:40px', `<div class="x1box"><div class="x1head"><p>Add to playlist</p><input role="searchbox" aria-label="Find a playlist" placeholder="Find a playlist"><button role="menuitem" style="display:block;padding:12px 4px 0">+&nbsp; New playlist</button></div>
        <div class="x1scroll"><ul role="menu" style="list-style:none;margin:0;padding:0;background:#282828">${row('Loop', false)}${row('Platform', true)}</ul></div>
        <div class="x1foot"><button data-encore-id="buttonTertiary">Cancel</button></div></div>`);
      pop('pop-menu', 'left:380px;top:40px', `<div id="context-menu" style="background:#282828;width:220px;padding:4px"><ul role="menu" style="list-style:none;margin:0;padding:0;background:#282828;box-shadow:0 0 8px #000">
        <li><button role="menuitem">Add to queue</button></li><li role="separator"></li><li><button role="menuitem" aria-haspopup="menu">Share</button></li></ul></div>`);
      pop('pop-tip', 'left:640px;top:40px', `<div role="tooltip" style="background:#282828">Shuffle</div>`);
      document.body.appendChild(html(`<div id="notistack-snackbar" style="position:fixed;left:40px;bottom:120px;background:#fff;color:#000;padding:10px 16px">Added to Loop</div>`));
      document.body.appendChild(html(`<div class="ReactModal__Overlay" style="position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,.7)">
        <div role="dialog" aria-label="Edit details" style="position:absolute;left:400px;top:220px"><div class="x1box" style="width:380px"><div class="x1head"><h1>Edit details</h1></div>
        <div style="padding:16px"><label><input type="checkbox" checked> <span></span> Public</label><textarea aria-label="Description"></textarea></div><div class="x1foot"><button data-encore-id="buttonPrimary">Save</button></div></div></div></div>`));
    },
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
  if (scenario === 'big-library') {
    for (let i = 0; i < 1000; i++) {
      const id = 'big' + String(i).padStart(4, '0');
      const item = {
        uri: 'spotify:playlist:' + id, name: 'Big Playlist ' + i, type: 'playlist', isOwnedBySelf: true,
        owner: { name: 'Alex Test' }, images: [{ url: art('pl1') }],
        lastPlayedAt: new Date(Date.now() - (i + 10) * 60000).toISOString(), pinned: false,
      };
      libItems.push(item);
      rootItems.push({ ...item });
    }
  }
  const rootEvents = new Map();
  const nowLiked = new Date();
  const likedTracks = [
    { uri: 'spotify:track:t1', name: 'Midnight City Lights', artists: [{ name: 'The Testers' }], album: { images: [{ url: art('1') }] }, addedAt: new Date(nowLiked.getFullYear() - 2, nowLiked.getMonth(), nowLiked.getDate()).toISOString(), duration: { milliseconds: 214000 } },
    { uri: 'spotify:track:t2', name: 'Paper Planes', artists: [{ name: 'Second Artist' }], album: { images: [{ url: art('2') }] }, addedAt: new Date(nowLiked.getFullYear() - 1, nowLiked.getMonth(), nowLiked.getDate() - 1).toISOString(), duration: { milliseconds: 240000 } },
  ];
  if (isLayout) ['Harbour Lights|Nora Vale', 'Paper Lantern|Ada Finch', 'Blue Hour|The Testers', 'Northbound|June Calder', 'Small Hours|Second Artist', 'Cinder Path|Third Artist', 'Open Water|Nora Vale', 'Tin Roof|Ada Finch', 'Evergreen|June Calder', 'Last Train|The Testers'].forEach((pair, i) => {
    const [name, artist] = pair.split('|'), now = new Date();
    likedTracks.push({ uri: `spotify:track:y${i}`, name, artists: [{ name: artist }], album: { images: [{ url: art(`y${i}`) }] }, addedAt: new Date(now.getFullYear() - 1 - (i % 3), now.getMonth(), now.getDate()).toISOString(), duration: { milliseconds: 200000 } });
  });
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

  // a full ring of twelve on the layout page, as a real library gives: the covers then sit as close as they really do
  if (isLayout) for (let i = 1; i <= 8; i++) recents.push({ uri: `spotify:playlist:ring${i}`, name: `Ring Mix ${i}`, type: 'playlist', images: [{ url: art(`ring${i}`) }], timestampMs: Date.now() - (3 + i) * 86400000 });
  // ---------- Platform ----------
  const History = {
    location: { pathname: state.path, search: '', key: 'first' },
    push(to) {
      const path = typeof to === 'string' ? to : to?.pathname || '/';
      const [pathname, search] = path.split('?');
      state.path = pathname;
      Object.assign(History.location, { pathname, search: search ? `?${search}` : '', key: `k${state.history.length}` });
      state.history.push(path);
      log('push', path);
      if (!window.__fake.keepPage) renderRoute(path); // Spotify keeps the page when only the words after ? change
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
      if (isRealStart) await new Promise((r) => setTimeout(r, 400));
      log('LibraryAPI.getContents', offset);
      if (scenario === 'empty-library' || scenario === 'empty-library-both') return { items: [], totalLength: 0 };
      const snapshot = { items: libItems.slice(offset, offset + limit).map((x) => ({ ...x })), totalLength: libItems.length };
      if (offset === (window.__fake.holdLibAt ?? 0) && window.__fake.holdLib) { window.__fake.holdLib--; return hold(snapshot); }
      return snapshot;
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
  const makeEmitter = (store, logName = '') => ({
    addListener(name, fn) {
      if (logName) log(logName + '.addListener');
      if (!store.has(name)) store.set(name, []);
      store.get(name).push(fn);
    },
    removeListener(name, fn) {
      const a = store.get(name);
      if (!a) return;
      const i = a.indexOf(fn);
      if (i >= 0) a.splice(i, 1);
    },
  });
  const playlistEventsEmitter = makeEmitter(state.playlistEvents, 'PlaylistAPI');
  const playerEventsEmitter = makeEmitter(state.playerEvents, 'PlayerAPI');
  const PlaylistAPI = {
    async getContents(uri, { limit = 500, offset = 0 } = {}) {
      maybeFail('PlaylistAPI');
      if (scenario === 'suggested-long' || (uri === 'spotify:playlist:new1' && scenario === 'empty-playlist')) return { items: [], totalLength: 0 };
      log('PlaylistAPI.getContents', uri, offset);
      const all = scenario === 'window-queue' && uri === state.context?.uri ? running.list : scenario.startsWith('header-') ? playlistTracks.slice(0, 1) : playlistData.get(uri) || (scenario === 'short-playlist' ? playlistTracks.slice(0, 2) : playlistTracks);
      const snapshot = { items: all.slice(offset, offset + limit), totalLength: all.length };
      if (offset === 0 && window.__fake.holdPlaylist) { window.__fake.holdPlaylist--; return hold(snapshot); }
      return snapshot;
    },
    getEvents() { return playlistEventsEmitter; },
  };
  // ---------- the running order (#173) ----------
  const DJ_URI = 'spotify:playlist:37i9dQZF1EYkqdzj48dyYq';
  const swatch = (i) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="hsl(${(i * 47) % 360} 55% 45%)"/><circle cx="150" cy="120" r="62" fill="hsl(${(i * 47 + 40) % 360} 70% 72%)"/></svg>`)}`;
  const queued = (i, extra = {}) => ({ type: 'track', uri: `spotify:track:q${i}`, uid: `u${i}`, name: `Running order song ${i}`, artists: [{ name: `Artist ${i}` }], album: { images: [{ url: swatch(i) }] }, images: [{ url: swatch(i) }], provider: 'context', metadata: {}, ...extra });
  const running = (() => {
    if (!['long-queue', 'window-queue', 'dj-queue', 'dj-empty'].includes(scenario)) return null;
    const list = Array.from({ length: scenario === 'dj-empty' ? 12 : 90 }, (_, i) => queued(i));
    let now = scenario === 'dj-empty' ? 11 : 30;
    list[now] = { ...list[now], uri: t1.uri, name: t1.name, artists: t1.artists };
    if (scenario === 'long-queue') {
      list[31] = queued(31, { uri: 'spotify:local:Me:Demo:Tape:100', name: 'Tape on my disk', provider: 'queue' });
      list[32] = queued(32, { provider: 'queue' });
      list[33] = queued(33, { uri: list[5].uri, name: list[5].name }); // the same song twice, told apart by uid
      list[38] = queued(38, { uri: 'spotify:delimiter', name: '' });
      list[39] = queued(39, { uri: 'spotify:track:voice', name: 'Narration', metadata: { is_narration: 'true' } });
    }
    return { list, get now() { return now; }, set now(i) { now = i; } };
  })();
  if (running && scenario.startsWith('dj-')) state.context = Player.data.context = { uri: DJ_URI, metadata: {} };
  window.__fake.queueSongs = (count) => {
    for (let i = 0; i < count; i++) running.list.push(queued(running.list.length));
    window.__fake.emitPlayerEvent('queue_update', {});
  };
  const spotifyQueue = {
    queued: [
      {
        type: 'track', uri: 'spotify:track:q1', uid: 'q1', name: 'Queued Song', mediaType: 'audio',
        duration: { milliseconds: 195000 },
        album: { uri: 'spotify:album:alb2', name: 'Second Album', images: [{ url: art('2') }] },
        artists: [{ name: 'Queue Artist', uri: 'spotify:artist:qa1' }],
        isLocal: false, isExplicit: false, provider: 'queue', metadata: {}, images: [{ url: art('2') }],
      },
    ],
    nextUp: [
      {
        type: 'track', uri: 'spotify:track:q2', uid: 'q2', name: 'Another Queued', mediaType: 'audio',
        duration: { milliseconds: 210000 },
        album: { uri: 'spotify:album:alb3', name: 'Third Album', images: [{ url: art('3') }] },
        artists: [{ name: 'Other Artist', uri: 'spotify:artist:qa2' }],
        isLocal: false, isExplicit: false, provider: 'context', metadata: {}, images: [{ url: art('3') }],
      },
    ],
  };
  const emitPlayerEvent = (name, data) => window.__fake.emitPlayerEvent(name, data);
  window.__fake.setNativeQueue = ({ queued, nextUp } = {}, emit = true) => {
    if (Array.isArray(queued)) spotifyQueue.queued = queued;
    if (Array.isArray(nextUp)) spotifyQueue.nextUp = nextUp;
    if (emit) emitPlayerEvent('queue_update', { current: state.item, queued: spotifyQueue.queued, nextUp: spotifyQueue.nextUp });
  };
  const PlayerAPI = {
    _events: playerEventsEmitter,
    _queue: { _events: playerEventsEmitter },
    getEvents() { return playerEventsEmitter; },
    async skipTo(t) {
      log('skipTo', t.uri, t.uid);
      const i = running?.list.findIndex((x) => x.uid === t.uid) ?? -1;
      if (i < 0) return;
      running.now = i;
      window.__fake.setTrack({ ...running.list[i], duration: { milliseconds: 200000 } });
    },
    // what Spotify 1.3.14 answers with: songs added by hand, then the rest of the list
    getQueue() {
      if (!running && !['late-playerapi', 'late-queue'].includes(scenario)) {
        return { current: state.item, queued: spotifyQueue.queued.slice(), nextUp: spotifyQueue.nextUp.slice() };
      }
      const rest = running ? running.list.slice(running.now + 1) : [{ uri: 'spotify:track:t2', uid: 'n1', name: 'Paper Planes', artists: [{ name: 'Second Artist' }], images: [{ url: art('2') }] }];
      return { current: running ? running.list[running.now] : state.item, queued: rest.filter((t) => t.provider === 'queue'), nextUp: rest.filter((t) => t.provider !== 'queue') };
    },
    getState() {
      // the running scenarios leave nextItems empty, so only getQueue can fill the row
      // the real Spotify hands over only the last few songs played
      if (running) return { context: state.context, item: running.list[running.now], previousItems: running.list.slice(scenario === 'window-queue' ? Math.max(0, running.now - 3) : 0, running.now), nextItems: [] };
      return {
        context: state.context,
        previousItems: [{ uri: 'spotify:track:t0', name: 'Previous Song', artists: [{ name: 'Prev Artist' }], images: [{ url: art('4') }] }],
        nextItems: [{ uri: 'spotify:track:t2', name: 'Paper Planes', artists: [{ name: 'Second Artist' }], images: [{ url: art('2') }] }],
      };
    },
    addToQueue(u) { log('PlayerAPI.addToQueue', JSON.stringify(u)); log('addToQueue', JSON.stringify(u)); return Promise.resolve(); },
    async play(args, ctx, opts) { log('PlayerAPI.play', JSON.stringify(args), JSON.stringify(opts)); },
  };
  const PlaybackAPI = {
    _volume: 0.7,
    setVolume(v) { this._volume = v; log('PlaybackAPI.setVolume', v); },
    raiseVolume() { this._volume = Math.min(1, this._volume + 0.1); },
    lowerVolume() { this._volume = Math.max(0, this._volume - 0.1); },
  };
  if (scenario === 'spotify-fallback') rootItems.push({ uri: 'spotify:playlist:onrepeat', name: 'On Repeat', type: 'playlist', owner: { username: 'spotify' }, images: [] });
  const RecentlyPlayedAPI = {
    async getContexts() {
      if (isRealStart) await new Promise((r) => setTimeout(r, 400));
      return recents;
    },
  };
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
    if (scenario === 'lyrics-words') return { lyrics: { syncType: 'SYLLABLE_SYNCED', lines: [
      { startTimeMs: '0', words: 'One two, three', syllables: [{ startTimeMs: '0', words: 'One' }, { startTimeMs: '1200', words: 'two,' }, { startTimeMs: '4000', words: 'three' }] },
      { startTimeMs: '6000', words: 'Four five six', syllables: [{ startTimeMs: '7000', words: 'Four' }, { startTimeMs: '6000', words: 'Incomplete' }] },
      { startTimeMs: '12000', words: '♪' },
    ] } };
    if (scenario === 'lyrics-gap') return { lyrics: { syncType: 'LINE_SYNCED', lines: [
      { startTimeMs: '0', words: 'Slow down and breathe' },
      { startTimeMs: '20000', words: 'Then sing again' },
    ] } };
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
      // the public Web API, as a real Mac answers it
      if (url.startsWith('https://api.spotify.com/v1/me/')) return Promise.resolve({ code: 429, error: 'Too Many Requests' });
      if (url.includes('/color-lyrics/')) return Promise.resolve(lyricsFor(url.split('/track/')[1].split('?')[0]));
      if (url.includes('user-profile-view')) {
        if (url.includes('artist_limit=0')) return Promise.resolve({ name: 'Alex Test' });
        if (scenario === 'spotify-limited') return Promise.reject(Object.assign(new Error('Too Many Requests'), { status: 429 }));
        return Promise.resolve({ name: 'Alex Test', recently_played_artists: scenario !== 'spotify-fallback' ? [] :
          [1, 2, 3].map((i) => ({ uri: 'spotify:artist:lately' + i, name: 'Lately ' + i, image_url: `${location.origin}/art/lately${i}.svg` })) });
      }
      if (url.includes('/manifests/')) {
        if (scenario === 'canvas' || scenario === 'artist-video' || scenario === 'loader-canvas' || scenario === 'artist-light-video') {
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
    userTopContent: { name: 'userTopContent' },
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
  function runGraphQL(source, def, vars) {
    log('GraphQL.Request', def?.name || '?', JSON.stringify(vars));
    log('GraphQL.source', source, def?.name || '?');
    maybeFail('GraphQL');
    if (scenario === 'graphql-slow') return new Promise((r) => setTimeout(() => r({ data: {} }), 5000));
    switch (def?.name) {
      case 'userTopContent': {
        if (scenario !== 'spotify-stats') return Promise.reject(Object.assign(new Error('Too Many Requests'), { status: 429 }));
        const pic = (id) => ({ sources: [{ url: `${location.origin}/art/${id}.svg` }] });
        return Promise.resolve({ data: { me: { profile: {
          topArtists: { items: [1, 2, 3, 4, 5].map((i) => ({ data: { uri: 'spotify:artist:fav' + i, profile: { name: 'Favourite ' + i }, visuals: { avatarImage: pic('fav' + i) } } })) },
          topTracks: { items: [1, 2, 3].map((i) => ({ data: { uri: 'spotify:track:top' + i, name: 'Top Song ' + i, artists: { items: [{ profile: { name: 'The Testers' } }] }, albumOfTrack: { coverArt: pic('top' + i) } } })) },
        } } } });
      }
      case 'canvas':
        if (window.__fake.holdCanvasFor && vars?.trackUri === window.__fake.holdCanvasFor) {
          return hold({ data: { trackUnion: { canvas: { fileId: 'vid1', type: 'VIDEO_MP4' } } } });
        }
        if (scenario === 'late-cosmos-artist') return Promise.resolve({ data: { trackUnion: { canvas: vars?.trackUri === 'spotify:track:t2' ? { fileId: 'vid1', type: 'VIDEO_MP4' } : null } } });
        if (scenario === 'canvas' || scenario === 'artist-video' || scenario === 'loader-canvas' || scenario === 'artist-light-video' || scenario === 'late-graphql' || scenario === 'late-three' || scenario === 'late-cosmos' || scenario === 'late-cosmos-lyrics') return Promise.resolve({ data: { trackUnion: { canvas: { fileId: window.__fake.canvasFiles[vars?.trackUri] || 'vid1', type: 'VIDEO_MP4' } } } });
        return Promise.resolve({ data: { trackUnion: { canvas: null } } });
      case 'queryArtistOverview':
        if (scenario === 'artist-video') return hold({ data: { artistUnion: { discography: { topTracks: { items: [{ track: { uri: 'spotify:track:t1' } }] } } } } });
        if (scenario === 'artist-light-video' || scenario === 'late-graphql' || scenario === 'late-three') return Promise.resolve({ data: { artistUnion: { discography: { topTracks: { items: [{ track: { uri: 'spotify:track:t1' } }] } } } } });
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
  }
  Platform.GraphQLLoader = (def, vars) => runGraphQL('spotify', def, vars);
  const legacyGraphQLRequest = (def, vars) => runGraphQL('spicetify', def, vars);
  // Default fake matches real Spotify 1.3.14 (#259): Definitions exist, GraphQL.Request does not.
  const GraphQL = { Definitions };

  // ---------- other Spicetify ----------
  const URI = {
    fromString(uri) {
      const parts = String(uri).split(':');
      return { toURLPath() { return `/${parts[1]}/${parts[2]}`; } };
    },
  };
  const Locale = scenario === 'dj-queue'
    ? { get: (key) => (key === 'web-player.your-dj.npv.queue.title' ? 'Der DJ hat keine Warteschlange' : key) }
    : scenario.startsWith('settings') ? { get: (key) => foreign(SETTINGS.find((s) => s[0] === key)?.[1] || '') || key } : undefined;
  const legacyQueue = {
    nextTracks: [
      { contextTrack: { uri: 'spotify:track:q1', uid: 'q1', metadata: { title: 'Queued Song', artist_name: 'Queue Artist', image_url: art('2') } } },
      { contextTrack: { uri: 'spotify:track:q2', uid: 'q2', metadata: { title: 'Another Queued', artist_name: 'Other Artist', image_url: art('3') } } },
    ],
  };
  const legacyShowNotification = (m) => log('notification', m);
  const legacyAddToQueue = (u) => { log('Spicetify.addToQueue', JSON.stringify(u)); log('addToQueue', JSON.stringify(u)); };
  const Snackbar = {
    enqueueSnackbar: (m, opts) => { log('snackbar', m, JSON.stringify(opts || {})); log('notification', m); },
  };
  class MenuItem {
    constructor(label, isEnabled, onClick) { this.label = label; this.isEnabled = isEnabled; this.onClick = onClick; }
    register() { (Spicetify.__menuItems ||= []).push(this); log('menu.register', this.label); }
    deregister() { const a = Spicetify.__menuItems || []; const i = a.indexOf(this); if (i >= 0) a.splice(i, 1); log('menu.deregister', this.label); }
  }
  // Default fake matches real Spotify 1.3.14 (#259): Queue, GraphQL.Request, showNotification, and
  // addToQueue are absent; Spotify's PlayerAPI.getQueue, Platform.GraphQLLoader, and Snackbar are present.
  const Spicetify = {
    Player,
    Platform,
    CosmosAsync,
    GraphQL,
    URI,
    Locale,
    Snackbar,
    Menu: { Item: MenuItem },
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
      log('mini.fetch', u);
      if (u.includes('/token')) return Promise.resolve(Response.json({ k: 'test' }));
      if (u.includes('/support?')) return hold(Response.json({ state: 'invited', asked: false }));
      if (u.includes('/toggle?')) return Promise.resolve(new Response(null, { status: 204 }));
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
  if (scenario === 'canvas' || scenario === 'artist-video' || scenario === 'loader-canvas' || scenario === 'artist-light-video') {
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
        /* Spotify draws the rank as a disc with its two lines placed by hand, and each city as a block 40px tall */
        .stock-stats > .stock-rank { position: relative; width: 80px; height: 80px; margin-bottom: 40px; border-radius: 50%; background: #0d72ea; display: block; }
        .stock-rank div:first-child { position: absolute; width: 100%; top: 25%; text-align: center; font-weight: 700; font-size: 24px; line-height: 1; }
        .stock-rank div:nth-child(2) { position: absolute; width: 100%; top: 55%; text-align: center; font-size: 11px; white-space: nowrap; }
        .stock-stats > .stock-city { height: 40px; justify-content: space-between; margin-bottom: 16px; }
        .stock-biocol { width: 509px; margin-top: -12px; }
        .stock-bio { color: #a7a7a7; }
        .stock-details { margin-top: 24px; padding: 16px; border-radius: 8px; background: #242424; }
      </style>
      <button type="button" aria-label="Close">×</button>
      <div class="stock-scroll"><div style="display:contents">
        ${images ? `<div class="stock-gallery"><ul>${Array.from({ length: images }, (_, i) => `<li aria-hidden="${i > 0}"><img src="${art('photo-sheet' + i)}" alt=""></li>`).join('')}</ul></div>` : ''}
        <div class="stock-content"><div class="stock-cols">
          <div class="stock-stats"><div class="stock-rank"><div>#17</div><div>in the world</div></div><div><b>189,292</b><span>Followers</span></div><div><b>304,974</b><span>Monthly Listeners</span></div>
            <div class="stock-city"><b style="font-size:14px">Ho Chi Minh City, VN</b><span>19,332 listeners</span></div><div class="stock-city"><b style="font-size:14px">Hanoi, VN</b><span>18,454 listeners</span></div></div>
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
  // a track list as Spotify 1.3.14 lays it out: a sticky heading row over rows on the same grid
  const trackListHTML = () => `<style>
      /* Spotify scrolls inside #main-view; this page scrolls around it, so it must not be its own scroll box */
      html #main-view { overflow: visible !important; }
      .stock-list { --content-spacing: 24px; padding: 0 24px; }
      .main-trackList-trackListHeader { z-index: 2; box-sizing: content-box; height: 36px; margin: 0 calc(var(--content-spacing) * -1) calc(var(--content-spacing) - 8px); padding: 0 var(--content-spacing); border-bottom: 1px solid #0000; position: sticky; top: 24px; }
      .main-trackList-trackListHeaderRow, .stock-list .main-trackList-trackListRow { display: grid; grid-template-columns: 16px minmax(0, 6fr) minmax(0, 4fr) minmax(0, 3fr) 48px; gap: 16px; align-items: center; }
      .main-trackList-trackListHeaderRow { height: 36px; color: #a7a7a7; border-bottom: 1px solid rgba(255,255,255,.1); }
      .stock-list .main-trackList-trackListRow { height: 56px; color: #fff; }
      .stock-list .main-trackList-trackListRow b { display: block; height: 28px; background: #fff; }
    </style>
    <div data-testid="playlist-page"><div style="height:240px"></div>
      <div class="stock-list main-trackList-trackList">
        <div class="main-trackList-trackListHeader"><div class="main-trackList-trackListHeaderRow" role="row">
          <div role="columnheader">#</div><div role="columnheader">Title</div><div role="columnheader">Album</div><div role="columnheader">Date added</div><div role="columnheader">Time</div></div></div>
        ${Array.from({ length: 40 }, (_, i) => `<div class="main-trackList-trackListRow"><span>${i + 1}</span><b></b><span>Album ${i + 1}</span><span>Jul 2, 2024</span><span>3:36</span></div>`).join('')}
      </div>
    </div>`;

  function pageHTML(path) {
    if (path === '/' || path === '/home') {
      let place = 0; // the real app ends a card's title id with its place in the row
      const card = (uri, title, sub, img) => `<div data-encore-id="card"><a href="/${uri.split(':')[1]}/${uri.split(':')[2]}"><img src="${img}"></a><div id="card-title-${uri}-${place++ % 8}">${title}</div><div data-encore-id="cardTitle">${title}</div><div data-encore-id="cardSubtitle">${sub}</div></div>`;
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
    if (path.startsWith('/playlist/') && scenario.startsWith('header-')) {
      const colour = scenario === 'header-pale' ? 'rgb(214, 232, 240)' : 'rgb(58, 34, 92)';
      return `<style>[data-testid="playlist-page"] .main-entityHeader-container { position: relative; height: 260px; }
        [data-testid="playlist-page"] .main-entityHeader-backgroundColor { position: absolute; inset: 0; }
        [data-testid="playlist-page"] .main-entityHeader-contentWrapper { position: relative; display: flex; gap: 24px; padding: 32px; }
        [data-testid="playlist-page"] .main-entityHeader-image { width: 160px; height: 160px; }
        [data-testid="playlist-page"] [data-testid="action-bar-row"], .playlist-tools { display: flex; gap: 8px; align-items: center; padding: 8px 32px; }</style>
        <div data-testid="playlist-page">
          <div class="main-entityHeader-container">
            <div class="main-entityHeader-backgroundColor" style="background-color: ${colour}"></div>
            <div class="main-entityHeader-contentWrapper"><div class="main-entityHeader-imageContainer"><img class="main-entityHeader-image" src="${art('pl1')}"></div>
              <div class="main-entityHeader-headerText"><span class="main-entityHeader-pretitle">Public Playlist</span><div class="main-entityHeader-title"><h1>Test Playlist</h1></div>
                <div class="main-entityHeader-creatorWrapper"><a href="/user/alex">Alex Test</a></div><div class="main-entityHeader-metaData"><span>1 song</span></div></div></div>
          </div>
          <div data-testid="action-bar"><div data-testid="action-bar-row">
            <button aria-label="Play"><span></span></button>
            <button aria-label="More options" data-encore-id="buttonTertiary">\u2022\u2022\u2022</button>
          </div></div>
          <div class="playlist-tools">
            <button data-encore-id="chip" class="tool-add"><span class="encore-inverted-light-set">Add</span></button>
            <button data-encore-id="chip" class="tool-mix"><span class="encore-inverted-light-set">Mix</span></button>
            <button data-encore-id="buttonSecondary" class="tool-name"><span class="encore-inverted-light-set">Name &amp; details</span></button>
          </div>
        </div>`;
    }
    if (path.startsWith('/playlist/')) {
      const id = path.split('/')[2] || 'pl1';
      const uri = 'spotify:playlist:' + id;
      const title = state.names.get(uri) || (scenario === 'empty-playlist' ? 'My Playlist #1' : 'Test Playlist');
      const isEmpty = scenario === 'empty-playlist' || scenario === 'suggested-long' || state.emptyPlaylists.has(id);
      if (scenario === 'tracklist') return trackListHTML();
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
        <style>.main-actionBarBackground-background { position: absolute; z-index: -1; width: 100%; height: 232px; background-image: linear-gradient(rgba(0,0,0,.6), var(--background-base, #121212)); }</style>
        <div class="main-actionBarBackground-background" style="background-color: rgb(83, 83, 83)"></div>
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
      const header = scenario.startsWith('artist-light') ? 'light' : scenario === 'artist-band' ? 'band' : scenario === 'artist-half' ? 'half' : 'artist1';
      const bg = scenario === 'artist-nophoto' ? '' : `<div class="artist-bg" style="background-image:url('${art(header)}')"></div>`;
      const shaped = /^artist-(light|band|half)/.test(scenario);
      return `<div data-testid="artist-page"${shaped ? ' class="shaped"' : ''}>
        <div class="before-scroll-node-placeholder"></div>
        <div class="before-scroll-node">${shaped ? `<div>${bg}</div>` : bg}</div>
        <div class="main-entityHeader-container"><div class="main-entityHeader-contentWrapper"><img src="${art('artist1')}"><div class="main-entityHeader-headerText"><h1>${'The Testers'}</h1></div></div></div>
        <div data-testid="action-bar"><div data-testid="action-bar-row"><button aria-label="Play"><span></span></button><button aria-label="Enable shuffle" data-encore-id="buttonTertiary" class="page-shuffle">\u21c4</button><button aria-label="Follow" data-encore-id="buttonSecondary" class="page-follow">Follow</button></div></div>
        <div class="artist-body" style="height:2000px"></div>
      </div>`;
    }
    if (path.startsWith('/preferences')) return '<div data-testid="settings-page"></div>';
    if (path.startsWith('/search')) {
      return `<div data-testid="search-page"><h1>Search</h1><p>Results</p></div>`;
    }
    return `<div data-testid="generic-page"><h1>Page ${path}</h1></div>`;
  }

  // ---------- 'layout' scenarios: Spotify 1.3's real frame, with its own (uneven) sizes, for the size and colour checks ----------
  const icon = '<span><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="5.5"/></svg></span>';
  const cross = '<span><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 4l8 8M12 4l-8 8"/></svg></span>';
  // one ordinary filled house, as Spotify's Home button has; on Home it puts a fresh node in its place
  const house = '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3l9 7v11h-6v-6H9v6H3V10z"/></svg>';
  const btn = (label, attrs = '') => `<button aria-label="${label}" data-encore-id="buttonTertiary" ${attrs}>${label === 'Close' ? cross : icon}</button>`;
  const QUEUE = [['Glass Harbour', 'Nora Vale'], ['Slow Orchard', 'The Testers'], ['Night Ferry', 'Second Artist'], ['Copper Wire', 'Ada Finch'], ['Low Tide', 'Third Artist']];
  const LAYOUT_CSS = `
    body { font: 14px -apple-system, sans-serif; }
    button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
    .Root__top-container { display: grid; height: 100vh; box-sizing: border-box; padding: 8px; gap: 8px; grid-template-areas: "global-nav global-nav global-nav" "left-sidebar main-view right-sidebar"; grid-template-columns: auto 1fr auto; grid-template-rows: 48px minmax(0, 1fr); }
    .Root__globalNav { grid-area: global-nav; display: flex; position: relative; justify-content: space-between; align-items: center; height: 48px; margin: -8px; padding: 8px; }
    .main-globalNav-historyButtonsContainer { display: flex; gap: 8px; width: 180px; }
    .main-globalNav-historyButtons { display: flex; gap: 4px; padding: 0 4px; margin-left: 88px; }
    .Root__globalNav button { width: 40px; height: 40px; border-radius: 50%; padding: 0; }
    .main-globalNav-searchSection { position: absolute; left: 0; right: 0; display: flex; justify-content: center; pointer-events: none; }
    .main-globalNav-searchSection > div { pointer-events: auto; display: flex; width: 546px; max-width: 46vw; }
    .main-globalNav-link-icon { margin-left: 8px; flex: none; }
    .main-globalNav-searchInputSection { flex: 1; padding: 0 8px; min-width: 0; }
    .Root__globalNav form button { color: #6a6a6a; }
    .Root__globalNav form { display: flex; align-items: center; height: 40px; border-radius: 20px; background: #1f1f1f; }
    .Root__globalNav form input { flex: 1; min-width: 0; height: 38px; border: 0; background: none; color: #fff; }
    .main-globalNav-contentRight { display: flex; gap: 16px; position: relative; }
    .main-topBar-topbarContentRight, .main-actionButtons { display: flex; gap: 8px; }
    .main-actionButtons { padding-left: 8px; }
    .main-userWidget-box figure { width: 32px; height: 32px; margin: 4px; border-radius: 50%; overflow: hidden; }
    .main-userWidget-box figure img { width: 100%; height: 100%; }
    .Root__nav-bar { grid-area: left-sidebar; width: calc(var(--left-sidebar-width) * 1px); min-width: 0; }
    #Desktop_LeftSidebar_Id.Root__nav-bar { position: relative; width: calc(var(--left-sidebar-width) * 1px); height: 100%; }
    .main-yourLibraryX-header { padding: 16px 16px 8px; }
    .main-yourLibraryX-header h1 { margin: 0; font: inherit; }
    .main-yourLibraryX-headerContent { display: flex; gap: 8px; align-items: center; }
    .main-yourLibraryX-headerContent button { width: 35px; height: 35px; border-radius: 50%; padding: 0; }
    .main-yourLibraryX-headerContent button:first-child { width: auto; height: 26px; margin-right: auto; }
    .Root__main-view { grid-area: main-view; min-width: 0; position: relative; }
    .Root__main-view { overflow: hidden; }
    .main-view-container, .main-view-container__scroll-node { height: 100%; }
    /* Spotify hides the native scrollbar and draws its own over the page, taking no width */
    .main-view-container__scroll-node { position: relative; scrollbar-width: none; }
    .before-scroll-node { position: absolute; inset: 0; }
    .before-scroll-node > div, .artist-bg { position: absolute; inset: 0; background-size: cover; }
    #main-view .contentSpacing { padding-left: 40px; padding-right: 40px; }
    .Root { height: 100vh; overflow: hidden; }
    .filters .chips { padding-top: 12px; }
    .tess-lib-rail .lib-list, .tess-lib-rail .main-yourLibraryX-headerContent button { display: none; }
    .rail-covers { display: none; }
    .tess-lib-rail .rail-covers { display: flex; flex-direction: column; align-items: center; gap: 12px; }
    .rail-covers img { width: 48px; height: 48px; border-radius: 6px; }
    [data-testid="action-bar-row"] [data-encore-id="buttonPrimary"] { border-radius: 50%; background: #1ed760; color: #000; }
    [data-testid="action-bar-row"] [data-encore-id="buttonPrimary"] span { display: grid; place-items: center; width: 100%; height: 100%; }
    [data-testid="playlist-page"] .main-entityHeader-container { min-height: 260px; display: flex; align-items: flex-end; }
    [data-testid="artist-page"] :is(.main-entityHeader-container, [data-testid="action-bar"]) { position: relative; z-index: 1; }
    .tracks { padding: 8px 24px; }
    .tracks div { display: flex; gap: 16px; height: 48px; align-items: center; color: #b3b3b3; }
    [data-testid="home-page"] .filters { position: sticky; top: 0; }
    .filters .chips { display: flex; gap: 8px; }
    [data-encore-id="chip"] { height: 32px; padding: 0; }
    [data-encore-id="chip"] > span { display: flex; align-items: center; height: 32px; padding: 0 12px; border-radius: 16px; background: #2a2a2a; }
    .shelf { height: 160px; margin: 16px 0; background: rgba(255,255,255,.04); }
    .Root__right-sidebar { grid-area: right-sidebar; min-width: 0; }
    .Root__right-sidebar .Root__right-sidebar-peek { position: relative; width: auto; height: 100%; padding: 0; }
    .main-nowPlayingView-container { height: 100%; }
    .main-nowPlayingView-headerContainer { padding: 0 16px; height: 64px; }
    .main-nowPlayingView-headerWrapper { display: flex; justify-content: space-between; align-items: center; height: 64px; }
    [data-encore-id="tabList"] { display: flex; gap: 6px; }
    /* Spotify: a 48px floor on every tab, a padded list, and a strip pulled out past the header's padding */
    [data-encore-id="tabs"] { flex: 1; min-width: 0; margin-block: -4px; margin-inline: -12px -4px; }
    [data-encore-id="tabList"] { padding: 4px; }
    [data-encore-id="tabItem"] { min-block-size: 48px; padding: 0 14px; }
    [data-testid="PanelHeader_CloseButton"] button, .jam-close { width: 32px; height: 32px; padding: 8px; }
    .jam-close { margin: 0 8px 0 auto; display: block; }
    #queue-panel h2 { font-size: 14px; margin: 20px 16px 8px; }
    .q-row { display: flex; gap: 12px; align-items: center; padding: 6px 16px; }
    .q-row img { width: 40px; height: 40px; border-radius: 4px; }
    .q-row span { display: grid; min-width: 0; white-space: nowrap; }
    .q-row small { color: #b3b3b3; }
    :where(#queue-panel) [data-encore-id="buttonPrimary"] { height: 30px; padding: 0 16px; border-radius: 15px; background: #fff; color: #000; margin-left: 16px; }
    [data-testid="action-bar"] { padding: 20px; }
    [data-testid="action-bar-row"] { display: flex; gap: 20px; align-items: center; }
    [data-testid="action-bar-row"] button { padding: 12px 0; min-width: 32px; height: 56px; }
    .main-playButton-PlayButton, .main-playButton-PlayButton button, .main-actionBar-ActionBarPlayButtonContainer { width: 56px; height: 56px; }
    [data-testid="action-bar-row"] [data-testid="watch-feed-entity-button"] { width: 38px; height: 48px; }
    [data-testid="action-bar-row"] [data-encore-id="buttonSecondary"] { height: 32px; padding: 4px 16px; border: 1px solid #777; border-radius: 16px; }
    [data-testid="action-bar-row-trailing"] { margin-left: auto; display: flex; gap: 8px; }
    [data-testid="action-bar-row-trailing"] button { height: 32px; padding: 0 8px; }
    [data-testid="playlist-page"] .main-entityHeader-contentWrapper { display: flex; gap: 32px; padding: 24px; align-items: flex-end; }
    .main-entityHeader-imageContainer img, .main-entityHeader-imageContainer svg { width: 180px; height: 180px; }
  `;
  // Spotify names a playlist's button after the playlist, and an artist's plain "Play"
  const layoutPlay = (label) => `<div class="main-actionBar-ActionBarPlayButtonContainer"><div class="main-playButton-PlayButton"><button aria-label="${label}" data-encore-id="buttonPrimary"><span class="e-button-primary__inner"><svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor"><path d="M4 2.5l9 5.5-9 5.5z"/></svg></span></button></div></div>`;
  const layoutRow = (label, rest) => `<div data-testid="action-bar"><div data-testid="action-bar-row">${layoutPlay(label)}${rest}</div></div>`;
  const photo = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1200' height='700'%3E%3Crect width='1200' height='700' fill='%232f6f68'/%3E%3Ccircle cx='600' cy='300' r='190' fill='%238fb8b0'/%3E%3Crect x='330' y='500' width='540' height='200' rx='100' fill='%231d4a45'/%3E%3C/svg%3E";
  const rowIcons = `<button data-testid="watch-feed-entity-button" aria-label="Explore">${icon}</button>${btn('Enable Shuffle')}`;
  function layoutPage(path) {
    if (path.startsWith('/preferences')) return `<div class="contentSpacing">${pageHTML(path)}</div>`;
    if (path.startsWith('/album/')) {
      return `<div data-testid="album-page"><div class="main-entityHeader-container"><div class="main-entityHeader-contentWrapper contentSpacing" style="display:flex;align-items:end;gap:24px;padding-top:24px"><div class="main-entityHeader-imageContainer"><img src="${art('alb1')}"></div><div class="main-entityHeader-headerText"><h1>Test Album One</h1></div></div></div>
        ${layoutRow('Play', `${rowIcons}${btn('Download')}${btn('More options for Test Album One')}`)}<div class="tracks">${['Midnight City Lights', 'Paper Planes', 'Long Song'].map((t, i) => `<div><span>${i + 1}</span><span>${t}</span></div>`).join('')}</div></div>`;
    }
    if (path.startsWith('/playlist/')) {
      return `<div data-testid="playlist-page"><div class="main-entityHeader-container"><div class="main-entityHeader-contentWrapper contentSpacing"><div></div><div class="main-entityHeader-imageContainer"><img src="${art('pl1')}"></div><div class="main-entityHeader-headerText"><h1>Test Playlist</h1></div></div></div>
        ${layoutRow('Play Test Playlist', `${rowIcons}${btn('Download')}${btn('Invite collaborators')}${btn('More options for Test Playlist')}<div data-testid="action-bar-row-trailing">${btn('Search in playlist')}<button aria-label="Sort">Custom order</button></div>`)}<div class="tracks">${['Midnight City Lights', 'Paper Planes', 'Long Song', 'Fourth Song', 'Fifth Song', 'Sixth Song'].map((t, i) => `<div><span>${i + 1}</span><span>${t}</span></div>`).join('')}</div></div>`;
    }
    if (path.startsWith('/artist/')) {
      return `<div data-testid="artist-page"><div class="main-entityHeader-container" style="height:240px"><div class="main-entityHeader-contentWrapper"><div class="main-entityHeader-headerText"><h1>The Testers</h1></div></div></div>
        ${layoutRow('Play', `${rowIcons}<button data-encore-id="buttonSecondary">Following</button>${btn('More options for The Testers')}`)}</div>`;
    }
    const chips = ['All', 'Music', 'Podcasts'].map((c) => `<button data-encore-id="chip"><span>${c}</span></button>`).join('');
    return `<div data-testid="home-page"><div class="filters"><div class="contentSpacing"><div class="chips">${chips}</div></div><div></div></div><div class="contentSpacing main-home-content"><section data-testid="component-shelf" class="shelf"><h2>Jump back in</h2></section></div></div>`;
  }
  function buildLayout() {
    document.head.prepend(html(`<style>${LAYOUT_CSS}</style>`));
    document.body.innerHTML = `
      <div class="Root"><div class="Root__top-container">
        <div id="global-nav-bar" class="Root__globalNav">
          <div class="main-globalNav-historyButtonsContainer"><div class="main-globalNav-historyButtons">${btn('Go back')}${btn('Go forward')}</div></div>
          <div class="main-globalNav-searchSection"><div><button aria-label="Home" data-encore-id="buttonTertiary" class="main-globalNav-link-icon"><span>${house}</span></button><div class="main-globalNav-searchInputSection"><form role="search" onsubmit="return false">${btn('Search', 'type="button"')}<input placeholder="What do you want to play?" aria-label="Search">${btn('Browse', 'type="button"')}</form></div></div></div>
          <div class="main-globalNav-contentRight"><div class="main-topBar-topbarContentRight"><div class="main-actionButtons">${btn("What's New")}${btn('Listening activity')}</div><button data-testid="user-widget-link" data-encore-id="buttonTertiary" class="main-userWidget-box" aria-label="Alex Test"><figure><img src="${art('user')}"></figure></button></div></div>
        </div>
        <div class="Root__nav-bar" id="Desktop_LeftSidebar_Id" style="--left-sidebar-width: 288;">
          <nav aria-label="Main"><div><header class="main-yourLibraryX-header"><div class="main-yourLibraryX-headerContent"><button aria-label="Collapse Your Library"><h1>Your Library</h1></button>${btn('Create')}${btn('Expand Your Library')}</div></header></div>
          <div class="lib-list"><div data-encore-id="listRow"><span id="listrow-title-spotify:playlist:pl1">Test Playlist</span></div></div><div class="rail-covers">${['1', '2', '3', 'alb1', 'artist1'].map((a) => `<img src="${art(a)}">`).join('')}</div></nav>
        </div>
        <div class="Root__main-view" id="main-view"><div class="main-view-container"><div class="before-scroll-node"></div><div class="main-view-container__scroll-node" style="overflow:auto"><div class="main-view-container__scroll-node-child"></div></div></div></div>
        <div class="Root__right-sidebar"><div class="Root__right-sidebar-peek"><aside><div class="main-nowPlayingView-container" style="width: 280px">
          <div class="main-nowPlayingView-headerContainer"><div class="main-nowPlayingView-headerWrapper"><div data-encore-id="tabs"><div data-encore-id="tabList" role="tablist"><button role="tab" data-encore-id="tabItem" aria-selected="true">Queue</button><button role="tab" data-encore-id="tabItem">Recently played</button></div></div><span><div data-testid="PanelHeader_CloseButton">${btn('Close')}</div></span></div></div>
          <div id="queue-panel"><button class="jam-close" aria-label="Close">${cross}</button><button data-encore-id="buttonPrimary">Start a Jam</button><h2>Next from: Test Playlist</h2>${QUEUE.map(([t, a], i) => `<div class="q-row"><img src="${art('q' + i)}" alt=""><span><b>${t}</b><small>${a}</small></span></div>`).join('')}</div>
        </div></aside></div></div>
      </div></div>
      <aside data-testid="now-playing-bar">
        <button data-testid="control-button-queue" aria-label="Queue">Queue</button><button aria-label="Connect to a device">Devices</button><button data-testid="pip-toggle-button" aria-label="Open Miniplayer">PiP</button>
        <span data-testid="context-item-info-quality">Lossless</span><div data-testid="now-playing-widget-v2"><button aria-label="Add to Liked Songs" class="save-btn">Save</button></div><button aria-label="Lyrics">Lyrics</button>
      </aside>`;
  }

  function buildChrome() {
    if (isLayout) return buildLayout();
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
        <div id="global-nav-bar"><div class="nav-mid"><button aria-label="Home"><svg width="16" height="16"><path d="M0 0"/></svg></button><form role="search"><input placeholder="Search"></form></div><button aria-label="Go back"><svg width="16" height="16"><path d="M0 0"/></svg></button></div>
        <div class="main-topBar-container"><span>Top</span></div>
        <aside data-testid="now-playing-bar">
          <button data-testid="control-button-queue" aria-label="Queue">Queue</button>
          <button aria-label="Connect to a device">Devices</button>
          <button data-testid="pip-toggle-button" aria-label="Open Miniplayer">PiP</button>
          <span data-testid="context-item-info-quality">Very High</span>
          <button class="dj-stock"><svg width="16" height="16"><circle cx="8" cy="8" r="4"/></svg></button>
          <div data-testid="now-playing-widget-v2">${scenario === 'nothing-playing'
            ? '<button class="save-btn"><svg width="16" height="16"><path d="M8 3v10M3 8h10"/></svg></button>'
            : '<button aria-label="Add to Liked Songs" class="save-btn">Save</button>'}</div>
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
    if (scenario.startsWith('dj-')) {
      const title = scenario === 'dj-queue' ? 'Der DJ hat keine Warteschlange' : 'The DJ doesn’t have a queue'.replace('’', "'");
      document.querySelector('.npv-col')?.appendChild(html(`<div class="npv-dj"><div><h2>${title}</h2></div><div>Songs are picked in the moment.</div></div>`));
    }
    document.querySelector('[data-testid="control-button-queue"]').addEventListener('click', () => log('queue-button-click'));
    document.querySelector('[aria-label="Connect to a device"]').addEventListener('click', () => log('devices-button-click'));
    document.querySelector('.dj-stock')?.addEventListener('click', () => log('dj-stock-click'));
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

  // ---------- Settings ----------
  // Spotify has two layouts of this page. A row is [id, label, kind]; '' is a control Spotify gives no id.
  const SETTINGS = {
    now: [
      ['web-player.settings.account', 'Account', [['web-player.settings.edit-login-methods-button', 'Edit ways to log in', 'button']]],
      ['web-player.settings.display-preferences.title', 'Display preferences', [['desktop.settings.selectLanguage', 'Language', 'select'], ['', 'Zoom', 'none'], ['', 'Zoom picture', 'zoom'], ['settings.npv', 'Open the panel on play', 'switch']]],
      ['desktop.settings.musicQuality', 'Audio quality', [['desktop.settings.streamingQuality', 'Streaming quality', 'select'], ['desktop.settings.downloadQuality', 'Download quality', 'select']]],
      ['web-player.settings.volume-controls.title', 'Volume controls', [['desktop.settings.normalize', 'Same volume for every song', 'switch'], ['settings.equalizer', 'Equaliser', 'switch'], ['', 'Equaliser picture', 'equaliser']]],
      ['web-player.settings.library-preferences.title', 'Library preferences', [['settings.showLocalFiles', 'Show local files', 'switch'], ['library-import.settings.title', 'Bring music over', 'link']]],
      ['web-player.settings.content-preferences', 'Content preferences', [['desktop.settings.explicitContentFilter', 'Allow explicit songs', 'switch']]],
      ['web-player.settings.video-and-canvas.title', 'Video and Canvas', [['settings.videos-and-canvas.canvas', 'Canvas', 'switch']]],
      ['web-player.settings.profile-visibility.title-short', 'Profile visibility', [['desktop.settings.newPlaylistsPublic', 'Public playlists', 'switch']]],
      ['web-player.settings.listening-visibility.title', 'Listening visibility', [['desktop.settings.privateSession', 'Private session', 'switch'], ['desktop.settings.shareListeningActivityInChats', 'Listening activity', 'switch']]],
      ['web-player.settings.listening-controls.title', 'Listening controls', [['desktop.settings.autoplay', 'Autoplay', 'switch'], ['settings.brandNew', 'A row from next year', 'switch']]],
      ['web-player.settings.track-transitions.title', 'Track transitions', [['desktop.settings.gapless', 'Gapless', 'switch']]],
      ['desktop.settings.startupAndWindowBehavior', 'Startup', [['desktop.settings.autostart', 'Open at login', 'select']]],
      ['desktop.settings.storage', 'Storage', [['', 'Offline songs folder', 'button']]],
      ['desktop.settings.proxy.title-v2', 'Proxy', [['network.proxy.mode', 'Proxy type', 'select']]],
      ['settings.dreams', 'Dreams', [['settings.dreams.record', 'Record dreams', 'switch']]],
    ],
    before: [
      ['web-player.settings.account', 'Account', [['web-player.settings.edit-login-methods-button', 'Edit ways to log in', 'button']]],
      ['desktop.settings.language', 'Language', [['desktop.settings.selectLanguage', 'Language', 'select']]],
      ['desktop.settings.musicQuality', 'Audio quality', [['desktop.settings.streamingQuality', 'Streaming quality', 'select']]],
      ['settings.library', 'Your Library', [['settings.showLocalFiles', 'Show local files', 'switch']]],
      ['settings.display', 'Display', [['settings.npv', 'Open the panel on play', 'switch'], ['settings.showFriendActivity', 'Friend activity', 'switch']]],
      ['desktop.settings.social', 'Social', [['desktop.settings.privateSession', 'Private session', 'switch']]],
      ['desktop.settings.playback', 'Playback', [['desktop.settings.crossfadeTracks', 'Crossfade', 'switch']]],
      ['desktop.settings.compatibility', 'Compatibility', [['desktop.settings.enableHardwareAcceleration', 'Hardware acceleration', 'switch']]],
    ],
  }[scenario === 'settings-before' ? 'before' : 'now'];
  // another language: the same words, none of them the same letters
  const foreign = (text) => (scenario === 'settings-foreign' ? [...text].reverse().join('') : text);
  function settingRow([id, label, kind], at) {
    const name = foreign(label), ref = id ? `id="${id}"` : '';
    const on = state.settings[id || label];
    const control = {
      switch: `<label><input type="checkbox" ${ref}${on ? ' checked' : ''}><span><span></span></span></label>`,
      select: `<span><select ${ref}><option>One</option><option>Two</option></select></span>`,
      button: `<button type="button" data-encore-id="buttonSecondary" ${ref}>Open</button>`,
      link: `<a href="#" ${ref}>Open</a>`,
      zoom: '<div role="radiogroup" aria-label="Zoom level"><label><input type="radio" name="zoom"><div>90%</div></label><label data-selected="true"><input type="radio" name="zoom" checked><div>100%</div></label></div>',
      equaliser: '<canvas width="300" height="100"></canvas><input type="range" min="-12" max="12" value="0" aria-label="60Hz">',
      none: '',
    }[kind];
    const picture = kind === 'zoom' || kind === 'equaliser';
    const row = html(`<div data-settings-row="true"><div style="display:flex;flex-direction:column">${picture ? control : `<label data-encore-id="text"${id ? ` for="${id}"` : ''}>${name}</label><span data-encore-id="text">${foreign('About')} ${at} <a href="#">${foreign('Learn more')}</a></span>`}</div>${picture ? '' : `<div>${control}</div>`}</div>`);
    row.addEventListener('change', (e) => { state.settings[id || label] = e.target.checked; log('setting', id || label); });
    row.addEventListener('click', (e) => { if (e.target.closest('button')) log('setting-button', id || label); });
    return row;
  }
  function wireSettings(box) {
    state.settings ||= { 'settings.npv': true };
    const head = html('<div><h1>Settings</h1><div><div role="search"><input role="searchbox" placeholder="Search settings" aria-label="Search settings"><div></div></div></div></div>');
    box.append(head);
    const field = head.querySelector('input'), over = field.nextElementSibling;
    const nodes = SETTINGS.map(([, title]) => {
      const section = html('<div class="set-section"><h2></h2><hr></div>');
      section.querySelector('h2').textContent = foreign(title);
      return scenario === 'settings-before' ? html('<div></div>').appendChild(section).parentElement : section;
    });
    // as Spotify does: rows that do not match are taken out and made anew when they are back, their section is hidden by a
    // class, and the proxy's row stays in its hidden section
    const draw = () => {
      const words = field.value.trim().toLowerCase();
      over.innerHTML = words ? '<button type="button" aria-label="Clear">x</button>' : '';
      let any = false;
      SETTINGS.forEach(([, title, rows], at) => {
        const outer = nodes[at], section = outer.querySelector('h2').parentElement;
        const match = rows.filter(([, label]) => !words || `${foreign(title)} ${foreign(label)}`.toLowerCase().includes(words));
        for (const row of section.querySelectorAll('[data-settings-row]')) row.remove();
        section.className = match.length ? 'set-section' : 'set-section set-gone';
        section.querySelector('hr').before(...(match.length || title !== 'Proxy' ? match : rows).map(settingRow));
        any ||= !!match.length;
      });
      box.querySelector('[data-testid="no-filter-matches"]')?.remove();
      if (!any) box.append(html('<div data-testid="no-filter-matches"><h2>No results</h2></div>'));
    };
    box.append(html('<style>.set-section { display: grid; gap: 8px; } .set-gone { display: none; } [data-settings-row] { display: grid; }</style>'), ...nodes);
    draw();
    field.addEventListener('input', () => setTimeout(draw));
    over.addEventListener('click', () => { field.value = ''; draw(); field.focus(); });
    // Spotify's links name a row by a word of their own, not by its control's id; `publish_new_playlists` it never focuses
    const wanted = { publish_listening_activity: 'desktop.settings.shareListeningActivityInChats', audio_quality_streaming: 'desktop.settings.streamingQuality' }[/highlight=([^&]+)/.exec(History.location.search)?.[1]];
    if (wanted) setTimeout(() => document.getElementById(wanted)?.focus(), 150);
  }

  function renderRoute(path) {
    const mv = document.getElementById('main-view');
    if (!mv) return;
    if (isLayout) {
      mv.querySelector('.before-scroll-node').innerHTML = path.startsWith('/artist/') ? `<div><div class="artist-bg" style="background-image:url(&quot;${photo}&quot;)"></div></div>` : '';
      mv.querySelector('.main-view-container__scroll-node-child').innerHTML = layoutPage(path);
    } else mv.innerHTML = pageHTML(path);
    wirePlaylistPage();
    if (path.startsWith('/preferences')) wireSettings(mv.querySelector('[data-testid="settings-page"]'));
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

  if (isRealStart) {
    // Reproduce Spotify's real boot order: empty shell first, then React mounts the chrome, bar and Home together.
    document.body.innerHTML = '<div class="Root"></div>';
    const mountDelay = Number(params.get('barDelay') ?? 120);
    setTimeout(() => {
      buildChrome();
      syncNpv();
      renderRoute(state.path);
      window.__fake.spotifyMountedAt = performance.now();
    }, mountDelay);
  } else {
    buildChrome();
    syncNpv();
    renderRoute(state.path);
  }
  if (scenario === 'about-card') document.querySelector('.npv-col').insertAdjacentHTML('beforeend', aboutCardHTML());
  window.__fake.openArtistDetails = openArtistDetails;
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
    const request = Platform.GraphQLLoader;
    if (params.get('gql') === 'loader') Platform.GraphQLLoader = (def, vars) => { log('GraphQLLoader', def?.name); return request(def, vars); };
    else delete Platform.GraphQLLoader;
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
    const names = ['LibraryAPI', 'UserAPI', 'PlayerAPI', 'PlaybackAPI', 'GraphQLLoader'];
    const saved = Object.fromEntries(names.map((n) => [n, Platform[n]]));
    const { CosmosAsync: lateCosmos, GraphQL: lateGraphQL, Snackbar: lateSnackbar } = Spicetify;
    for (const n of names) delete Platform[n];
    delete Spicetify.CosmosAsync;
    delete Spicetify.Snackbar;
    Spicetify.GraphQL = { Definitions: {} };
    expose();
    window.__fake.arrive = () => { Object.assign(Platform, saved); Object.assign(Spicetify, { CosmosAsync: lateCosmos, GraphQL: lateGraphQL, Snackbar: lateSnackbar }); };
  } else if (scenario === 'late-cosmos') {
    const saved = Spicetify.CosmosAsync; delete Spicetify.CosmosAsync; expose();
    window.__fake.arrive = () => { Spicetify.CosmosAsync = saved; };
  } else if (scenario === 'late-cosmos-lyrics' || scenario === 'late-cosmos-artist') {
    const saved = Spicetify.CosmosAsync; delete Spicetify.CosmosAsync; expose();
    window.__fake.arrive = () => { Spicetify.CosmosAsync = saved; };
  } else if (scenario === 'late-graphql') {
    const saved = Spicetify.GraphQL;
    const savedLoader = Platform.GraphQLLoader;
    delete Platform.GraphQLLoader;
    Spicetify.GraphQL = { Definitions: {} };
    expose();
    window.__fake.arrive = () => { Platform.GraphQLLoader = savedLoader; Spicetify.GraphQL = saved; };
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
    expose();
    window.__fake.arrive = () => { Spicetify.Queue = legacyQueue; };
  } else if (scenario === 'spicetify-only-three') {
    delete PlayerAPI.getQueue;
    delete PlayerAPI.addToQueue;
    delete Platform.GraphQLLoader;
    delete Spicetify.Snackbar;
    Spicetify.Queue = legacyQueue;
    Spicetify.addToQueue = legacyAddToQueue;
    Spicetify.GraphQL = { Definitions, Request: legacyGraphQLRequest };
    Spicetify.showNotification = legacyShowNotification;
    expose();
  } else if (scenario === 'no-three') {
    delete PlayerAPI.getQueue;
    delete PlayerAPI.addToQueue;
    delete Platform.GraphQLLoader;
    delete Spicetify.GraphQL;
    delete Spicetify.Snackbar;
    expose();
  } else if (scenario === 'late-three') {
    const savedGetQueue = PlayerAPI.getQueue;
    const savedAddToQueue = PlayerAPI.addToQueue;
    const savedLoader = Platform.GraphQLLoader;
    const savedGraphQL = Spicetify.GraphQL;
    const savedSnackbar = Spicetify.Snackbar;
    delete PlayerAPI.getQueue;
    delete PlayerAPI.addToQueue;
    delete Platform.GraphQLLoader;
    Spicetify.GraphQL = { Definitions: {} };
    delete Spicetify.Snackbar;
    expose();
    window.__fake.arrive = () => {
      PlayerAPI.getQueue = savedGetQueue;
      PlayerAPI.addToQueue = savedAddToQueue;
      Platform.GraphQLLoader = savedLoader;
      Spicetify.GraphQL = savedGraphQL;
      Spicetify.Snackbar = savedSnackbar;
      emitPlayerEvent('queue_update', { current: state.item, queued: spotifyQueue.queued, nextUp: spotifyQueue.nextUp });
    };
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
    delete Platform.GraphQLLoader;
    delete Spicetify.GraphQL;
    expose();
  } else if (scenario === 'no-cosmos') {
    delete Spicetify.CosmosAsync;
    expose();
  } else if (scenario === 'no-playbackapi') {
    delete Spicetify.Platform.PlaybackAPI;
    expose();
  } else if (running) {
    // Spotify 1.3.14 has neither of these
    delete Spicetify.Queue;
    delete Spicetify.showNotification;
    expose();
  } else if (scenario === 'old-queue') {
    Spicetify.Queue = legacyQueue;
    delete Platform.PlayerAPI.getQueue;
    expose();
  } else if (scenario === 'pip') {
    // Document Picture-in-Picture with frames standing in for the floating windows: only one at a time, as in the app
    const pip = new EventTarget();
    let frame = null;
    pip.window = null;
    pip.requestWindow = ({ width, height }) => {
      frame?.remove();
      frame = document.createElement('iframe');
      frame.className = 'fake-pip';
      frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;border:0;z-index:2147483647;background:#121212`;
      document.documentElement.appendChild(frame);
      pip.window = frame.contentWindow;
      const enter = new Event('enter');
      enter.window = pip.window;
      pip.dispatchEvent(enter);
      return Promise.resolve(pip.window);
    };
    Object.defineProperty(window, 'documentPictureInPicture', { value: pip, configurable: true });
    // Spotify's own miniplayer: the window its button opens, with a view of its own inside
    window.__fake.openSpotifyMini = async (width = 300, height = 300) => {
      const win = await pip.requestWindow({ width, height });
      await new Promise((done) => setTimeout(done, 80));
      win.document.body.insertAdjacentHTML('beforeend', '<div style="color:#fff;font:14px sans-serif;padding:110px 20px">Spotify view <button data-testid="spotify-devices">Devices</button></div>');
    };
    document.addEventListener('click', (e) => { if (e.target.closest?.('[data-testid="pip-toggle-button"]')) window.__fake.openSpotifyMini(); });
    expose();
  } else if (scenario === 'no-queue') {
    delete PlayerAPI.getQueue;
    delete PlayerAPI.addToQueue;
    delete Spicetify.Queue;
    delete Spicetify.addToQueue;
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
  } else if (scenario === 'lists-hang') {
    Spicetify.Platform.RecentlyPlayedAPI.getContexts = Spicetify.Platform.LibraryAPI.getContents = () => new Promise(() => {});
    expose();
  } else if (scenario === 'no-recentlyplayed') {
    delete Spicetify.Platform.RecentlyPlayedAPI;
    expose();
  } else {
    expose();
  }
})();
