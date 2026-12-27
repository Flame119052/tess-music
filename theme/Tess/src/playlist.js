// Tess Music — playlist and album pages.
// The record slides half out of the cover in the header. On a playlist, a shelf stands under the action bar: every song
// is a record seen from its spine, in the order of the playlist, by artist or by year. Point along it and the records
// part around the cover you are over; press to play it. Everything is read from Spotify's playlist data.
(async function tessPlaylist() {
  window.__tessPlaylist?.dispose?.();
  const disposers = [];
  const onDispose = (fn) => disposers.push(fn);
  const self = {};
  window.__tessPlaylist = self;
  let gone = false;
  self.dispose = () => { gone = true; disposers.splice(0).reverse().forEach((fn) => { try { fn(); } catch {} }); };
  // Deadline, like core's boot wait (#200): never spin forever waiting for Spotify; show stock instead.
  // PlaylistAPI can arrive late; wait for it rather than give up and leave the page without its DNA.
  const playlistT0 = Date.now();
  while ((!window.Spicetify?.Platform?.PlaylistAPI || !window.Spicetify?.Platform?.History) && Date.now() - playlistT0 < 38000) await new Promise((r) => setTimeout(r, 100));
  if (gone || window.__tessPlaylist !== self) return; // unloaded, or a newer copy started while this one waited
  if (!window.Spicetify?.Platform?.PlaylistAPI || !Spicetify.Platform.History) return;

  const route = () => Spicetify.Platform.History.location?.pathname || '';
  const el = (h) => { const t = document.createElement('template'); t.innerHTML = h.trim(); return t.content.firstElementChild; };
  const img = (u) => (u?.startsWith('spotify:image:') ? 'https://i.scdn.co/image/' + u.split(':')[2] : u || '');
  const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
  const emitterTarget = (em) => {
    if (!em) return null;
    if (typeof em.addListener === 'function') return em;
    if (em._emitter && typeof em._emitter.addListener === 'function') return em._emitter;
    return null;
  };
  const onEmitter = (em, names, fn) => {
    const target = emitterTarget(em);
    if (!target) return false;
    const offs = [];
    for (const name of names) {
      try {
        const wrapped = (e) => fn(name, e);
        const ret = target.addListener(name, wrapped);
        offs.push(() => { try { if (typeof ret === 'function') ret(); else target.removeListener?.(name, wrapped); } catch {} });
      } catch {}
    }
    if (!offs.length) return false;
    onDispose(() => offs.forEach((off) => off()));
    return true;
  };
  const cache = new Map();
  let cacheGen = 0;
  let refreshGen = 0;

  // Mark the add-songs rows so Tess's row layout only touches that list, never the playlist's own track list.
  function markAddSongs() {
    if (gone) return;
    const boxes = document.querySelectorAll('.playlist-playlist-playlistInlineCurationWrapper, .playlist-playlist-recommendedTrackList, .playlist-playlist-searchResultListContainer');
    const keep = new Set();
    for (const box of boxes) {
      for (const row of box.querySelectorAll('.main-trackList-trackListRow, .playlist-playlist-listItem, [role="row"], [role="listitem"]')) {
        if (row.querySelector('.main-trackList-rowAddToPlaylistButton, button[aria-label^="Add" i]')) keep.add(row);
      }
    }
    for (const row of document.querySelectorAll('[data-tess-add-row]')) {
      if (!keep.has(row)) row.removeAttribute('data-tess-add-row');
    }
    for (const row of keep) row.setAttribute('data-tess-add-row', '');
  }
  // Mark a playlist header only while it really shows the placeholder, so normal playlists keep their own header.
  function markEmptyCover() {
    if (gone) return;
    const header = document.querySelector('[data-testid="playlist-page"] .main-entityHeader-container');
    if (!header) return;
    const placeholder = header.querySelector('.main-entityHeader-imagePlaceholder');
    const cover = header.querySelector('img.main-entityHeader-image, .main-entityHeader-image');
    if (placeholder && !cover) header.setAttribute('data-tess-empty-cover', '');
    else header.removeAttribute('data-tess-empty-cover');
  }
  const markSoon = () => {
    const run = () => { if (!gone && !document.hidden) { markAddSongs(); markEmptyCover(); } };
    Promise.resolve().then(run);
    setTimeout(run, 0);
    setTimeout(run, 250);
  };
  document.addEventListener('click', markSoon, true);
  onDispose(() => document.removeEventListener('click', markSoon, true));

  async function fetchPlaylist(uri) {
    let items = [];
    for (let off = 0; off < 10000; off += 500) {
      const r = await Spicetify.Platform.PlaylistAPI.getContents(uri, { limit: 500, offset: off });
      items = items.concat(r.items || []);
      if (!r.items || r.items.length < 500) break;
    }
    return items.filter((t) => t.type === 'track' || t.uri?.startsWith('spotify:track:'));
  }
  function loadPlaylist(uri, force = false) {
    if (!force && cache.has(uri)) return cache.get(uri).p;
    const p = fetchPlaylist(uri);
    cache.set(uri, { p, gen: ++cacheGen });
    if (cache.size > 12) cache.delete(cache.keys().next().value);
    return p;
  }

  // ---------- the record in the header ----------
  // It sits behind Spotify's cover, in the header Spotify drew: one node of Tess's, never one of Spotify's moved.
  function placeDisc() {
    if (gone) return;
    const header = document.querySelector('#main-view :is([data-testid="playlist-page"], [data-testid="album-page"]) .main-entityHeader-container');
    const cover = header?.querySelector('.main-entityHeader-imageContainer img, img.main-entityHeader-image');
    if (!header) return;
    let disc = header.querySelector('.tp-disc');
    header.classList.toggle('tp-header', !!cover);
    if (!cover) { disc?.remove(); return; }
    if (!disc) { disc = el('<div class="tp-disc" aria-hidden="true"><i></i></div>'); header.prepend(disc); }
    const src = `url("${cover.currentSrc || cover.src}")`;
    if (disc.dataset.art !== src) { disc.dataset.art = src; disc.firstElementChild.style.backgroundImage = src; }
    // level with the cover, wherever Spotify's header put it; read once the page has been laid out
    requestAnimationFrame(() => {
      if (gone || !disc.isConnected) return;
      const c = cover.getBoundingClientRect(), h = header.getBoundingClientRect();
      if (c.height) disc.style.cssText = `top:${Math.round(c.top - h.top + c.height * 0.03)}px;left:${Math.round(c.left - h.left)}px;bottom:auto`;
    });
    window.__tess?.light?.(cover.currentSrc || cover.src); // the window takes its light from the page you are on
  }

  // ---------- the shelf ----------
  const STAGE = 150, PULLED = 158, GAP = 7, THINNEST = 4;
  // Spotify serves every cover at 640, 300 and 64 points; a spine is a few points wide, so the smallest is enough for it
  const sized = (url, size) => url.replace(/(scdn\.co\/image\/ab67616d)0000[0-9a-f]{4}/, '$1' + (size === 64 ? '00004851' : '00001e02'));
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const shade = (() => {
    const c = document.createElement('canvas');
    c.width = 32; c.height = 1;
    const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 32, 0);
    g.addColorStop(0, 'rgba(255,255,255,.34)'); g.addColorStop(0.28, 'rgba(255,255,255,0)');
    g.addColorStop(0.6, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.46)');
    x.fillStyle = g; x.fillRect(0, 0, 32, 1);
    return c;
  })();
  const MODES = [['artist', 'Artist'], ['year', 'Year'], ['order', 'Your order']];
  let mode = safe(() => localStorage.getItem('tess:shelf'), '') || 'artist';
  if (!MODES.some(([m]) => m === mode)) mode = 'artist';

  function buildShelf() {
    const root = el(`
      <section id="tess-shelf" aria-label="The songs of this playlist on a shelf">
        <div class="sh-stage" role="slider" tabindex="0" aria-label="Look through the shelf" aria-valuemin="1">
          <canvas aria-hidden="true"></canvas>
          <div class="sh-pull" aria-hidden="true"><img alt="" draggable="false"></div>
        </div>
        <div class="sh-labels"></div>
        <div class="sh-foot">
          <div class="sh-modes" role="radiogroup" aria-label="Arrange the shelf">${MODES.map(([m, label]) => `<button type="button" role="radio" data-m="${m}">${label}</button>`).join('')}</div>
          <p class="sh-say" role="status"></p>
        </div>
      </section>`);
    const stage = root.querySelector('.sh-stage'), canvas = root.querySelector('canvas'), pull = root.querySelector('.sh-pull');
    const pulled = pull.firstElementChild, labels = root.querySelector('.sh-labels'), say = root.querySelector('.sh-say');
    const ctx = canvas.getContext('2d');
    const thumbs = new Map();
    let uri = '', songs = [], order = [], groups = [], spines = [], width = 0, summary = '', shownList = '';
    // where the row is open: `x` and `open` chase their targets, so the records swing apart instead of jumping
    let at = -1, x = 0, open = 0, frame = 0, last = 0, sharp = 0;

    const thumb = (url) => {
      if (!url) return null;
      let t = thumbs.get(url);
      if (!t) {
        t = new Image();
        t.decoding = 'async';
        t.onload = () => ask();
        t.src = sized(url, 64);
        thumbs.set(url, t);
      }
      return t.complete && t.naturalWidth ? t : null;
    };
    const groupName = (s) => (mode === 'artist' ? s.artist : mode === 'year' ? s.band : '');
    function arrange() {
      order = songs.slice();
      if (mode === 'artist') {
        const n = new Map();
        for (const s of songs) n.set(s.artist, (n.get(s.artist) || 0) + 1);
        order.sort((a, b) => n.get(b.artist) - n.get(a.artist) || a.artist.localeCompare(b.artist) || a.n - b.n);
      } else if (mode === 'year') order.sort((a, b) => (a.year || 9999) - (b.year || 9999) || a.n - b.n);
      groups = [];
      order.forEach((s, k) => {
        const name = groupName(s);
        if (!groups.length || groups[groups.length - 1].name !== name) groups.push({ name, from: k, n: 0, uri: s.artistUri });
        groups[groups.length - 1].n++;
      });
      at = -1; open = 0;
      for (const b of root.querySelectorAll('.sh-modes button')) {
        const on = b.dataset.m === mode;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
      }
      stage.setAttribute('aria-valuemax', String(order.length));
      lay();
      tell();
    }
    // A long playlist has more songs than the shelf has room for: then one spine stands for a few songs next to each
    // other, and pointing still finds each of them.
    function lay() {
      if (!width || !order.length) return;
      const gap = mode === 'order' ? 0 : Math.min(GAP, (width * 0.25) / groups.length);
      const unit = (width - gap * (groups.length - 1)) / order.length;
      spines = [];
      let left = 0;
      for (const g of groups) {
        const w = g.n * unit, count = Math.max(1, Math.min(g.n, Math.floor(w / THINNEST)));
        g.x = left; g.w = w;
        for (let k = 0; k < count; k++) spines.push({ x: left + (k * w) / count, w: w / count, song: order[g.from + Math.floor((k * g.n) / count)] });
        left += w + gap;
      }
      // songs of one album that stand together share its cover: each spine shows its own upright slice, so the
      // picture comes together across them
      for (let k = 0; k < spines.length;) {
        let n = 1;
        while (k + n < spines.length && spines[k + n].song.cover === spines[k].song.cover) n++;
        for (let i = 0; i < n; i++) spines[k + i].slice = (i + 0.5) / n;
        k += n;
      }
      drawLabels();
      ask();
    }
    function drawLabels() {
      let end = -99;
      const out = [];
      const add = (left, top, sub, g, right) => {
        const n = el(g?.uri && mode === 'artist' ? '<button type="button" class="sh-label"><b></b><small></small></button>' : '<div class="sh-label"><b></b><small></small></div>');
        n.firstElementChild.textContent = top;
        n.lastElementChild.textContent = sub;
        if (right) n.classList.add('right'); else n.style.left = left.toFixed(0) + 'px';
        if (n.matches('button')) n.onclick = () => Spicetify.Platform.History.push('/artist/' + g.uri.split(':')[2]);
        out.push(n);
      };
      if (mode === 'order') {
        add(0, order[0].title, 'First');
        if (width > 420) add(0, order[order.length - 1].title, 'Last', null, true);
      } else for (const g of groups) {
        const count = `${g.n} song${g.n === 1 ? '' : 's'}`, name = g.name || 'Year unknown';
        const w = Math.min(170, Math.max(name.length * 7.3, count.length * 6.4));
        if (g.x < end || g.x + w > width) continue;
        end = g.x + w + 16;
        add(g.x, name, count, g);
      }
      labels.replaceChildren(...out);
    }
    const songAt = (px) => {
      const g = groups.findLast((q) => px >= q.x) || groups[0];
      return Math.max(0, Math.min(order.length - 1, g.from + Math.min(g.n - 1, Math.floor(((px - g.x) / g.w) * g.n))));
    };
    const middle = (k) => { const g = groups.findLast((q) => k >= q.from); return g.x + ((k - g.from + 0.5) / g.n) * g.w; };
    function draw() {
      const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(width * dpr), H = STAGE * dpr;
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, STAGE);
      // the pulled cover's place, and the room left on either side of it
      const hole = (PULLED + 16) * open, cover = Math.max(PULLED / 2, Math.min(width - PULLED / 2, x));
      const leftEnd = Math.max(0, cover - hole / 2), rightStart = Math.min(width, cover + hole / 2);
      for (const s of spines) {
        const mid = s.x + s.w / 2;
        let a = s.x, w = s.w;
        if (open > 0.002) {
          const k = mid < x ? leftEnd / Math.max(1, x) : (width - rightStart) / Math.max(1, width - x);
          a = mid < x ? s.x * k : width - (width - s.x) * k;
          w *= k;
        }
        const seam = w > 5 ? 1 : w > 2.4 ? 0.5 : 0, t = thumb(s.song.cover);
        if (t) {
          const cut = Math.max(1, t.naturalWidth * Math.min(0.3, s.w / STAGE));
          ctx.drawImage(t, Math.max(0, Math.min(t.naturalWidth - cut, t.naturalWidth * s.slice - cut / 2)), 0, cut, t.naturalHeight, a, 0, w - seam, STAGE);
        }
        else { ctx.fillStyle = '#34343a'; ctx.fillRect(a, 0, w - seam, STAGE); }
        if (w > 1.6) ctx.drawImage(shade, 0, 0, 32, 1, a, 0, w - seam, STAGE);
      }
      pull.style.transform = `translateX(${(cover - PULLED / 2).toFixed(1)}px) scale(${(0.86 + 0.14 * open).toFixed(3)})`;
      pull.style.opacity = Math.min(1, open * 1.6).toFixed(2);
    }
    function step(now) {
      const dt = Math.min(0.032, (now - last) / 1000 || 0.016), k = 1 - Math.exp(-dt * 20);
      last = now;
      const wantOpen = at >= 0 ? 1 : 0, wantX = at >= 0 ? middle(at) : x;
      open += (wantOpen - open) * k;
      x += (wantX - x) * k;
      const rest = calm.matches || (Math.abs(wantOpen - open) < 0.004 && Math.abs(wantX - x) < 0.3);
      if (rest) { open = wantOpen; x = wantX; }
      draw();
      frame = rest || gone || !root.isConnected ? 0 : requestAnimationFrame(step);
    }
    function ask() { if (!frame && width) { last = performance.now(); frame = requestAnimationFrame(step); } }
    function show(k) {
      if (k === at) return;
      if (at < 0 && k >= 0 && open < 0.02) x = middle(k);
      at = k;
      const s = order[k];
      if (s) {
        // a sweep along the shelf passes many covers: the small one shows at once, the sharp one when you stay
        pulled.src = s.cover ? sized(s.cover, 64) : '';
        clearTimeout(sharp);
        if (s.cover) sharp = setTimeout(() => { if (at === k) pulled.src = sized(s.cover, 300); }, 90);
      }
      tell();
      ask();
    }
    function tell() {
      const s = order[at];
      say.replaceChildren();
      if (s) { const b = document.createElement('b'); b.textContent = s.title; say.append(b, ' ' + [s.artist, s.year].filter(Boolean).join(' · ')); }
      else say.textContent = summary;
      stage.setAttribute('aria-valuenow', String(Math.max(1, at + 1)));
      stage.setAttribute('aria-valuetext', s ? `${s.title} by ${s.artist}` : summary);
    }
    function playSong(k) {
      const s = order[k];
      if (!s) return;
      Spicetify.Platform.PlayerAPI.play({ uri }, {}, { skipTo: s.uid ? { uid: s.uid, uri: s.uri } : { uri: s.uri } }).catch(() => Spicetify.Player.playUri(s.uri));
    }
    const local = (e) => e.clientX - stage.getBoundingClientRect().left;
    // over the open cover the pointer is over that song, not over the squeezed neighbours beneath it
    const under = (px) => (at >= 0 && open > 0.9 && Math.abs(px - x) < 9 ? at : songAt(px));
    stage.onpointermove = (e) => show(under(local(e)));
    stage.onpointerleave = () => show(-1);
    stage.onblur = () => show(-1);
    stage.onclick = () => playSong(at);
    stage.onkeydown = (e) => {
      const to = { ArrowRight: at + 1, ArrowUp: at + 1, ArrowLeft: at - 1, ArrowDown: at - 1, Home: 0, End: order.length - 1, PageUp: at + 10, PageDown: at - 10 }[e.key];
      if (to !== undefined) { e.preventDefault(); show(Math.max(0, Math.min(order.length - 1, to))); }
      else if ((e.key === 'Enter' || e.key === ' ') && at >= 0) { e.preventDefault(); playSong(at); }
      else if (e.key === 'Escape') show(-1);
    };
    const modes = [...root.querySelectorAll('.sh-modes button')];
    const choose = (m) => { mode = m; safe(() => localStorage.setItem('tess:shelf', m)); arrange(); };
    for (const b of modes) b.onclick = () => choose(b.dataset.m);
    root.querySelector('.sh-modes').onkeydown = (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const next = modes[(modes.findIndex((b) => b.dataset.m === mode) + d + modes.length) % modes.length];
      choose(next.dataset.m);
      next.focus();
    };
    const size = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      if (w && w !== width) { width = w; x = Math.min(x, w); lay(); }
    });
    size.observe(stage);
    return {
      root,
      update(listUri, tracks) {
        // the slow backup read usually brings the same list: leave the shelf as it is under the pointer
        const key = listUri + tracks.map((t) => t.uid || t.uri).join();
        if (key === shownList) return;
        shownList = key;
        uri = listUri;
        const years = new Set(tracks.map(yearOf).filter(Boolean)), decades = years.size > 12;
        songs = tracks.map((t, n) => {
          const cover = img(t.album?.images?.[0]?.url), year = yearOf(t);
          return {
            n, uri: t.uri, uid: t.uid, title: t.name || '', artist: t.artists?.[0]?.name || 'Unknown artist', artistUri: t.artists?.[0]?.uri || '',
            cover, year, band: !year ? '' : decades ? `${Math.floor(year / 10) * 10}s` : String(year),
          };
        });
        summary = describe(tracks);
        for (const url of thumbs.keys()) if (!songs.some((s) => s.cover === url)) thumbs.delete(url);
        arrange();
      },
      dispose() { size.disconnect(); cancelAnimationFrame(frame); clearTimeout(sharp); root.remove(); },
      debug: () => ({ mode, songs: order.length, spines: spines.length, groups: groups.map((g) => [g.name, g.n]), at, moving: !!frame }),
    };
  }
  const yearOf = (t) => {
    const y = t.release?.isoString ? new Date(t.release.isoString).getUTCFullYear() : 0;
    return y > 1900 ? y : 0;
  };
  // what the shelf says while nobody points at it
  function describe(tracks) {
    const artists = new Map(), decades = new Map();
    let dated = 0;
    for (const t of tracks) {
      const a = t.artists?.[0]?.name, y = yearOf(t);
      if (a) artists.set(a, (artists.get(a) || 0) + 1);
      if (y) { dated++; const d = Math.floor(y / 10) * 10; decades.set(d, (decades.get(d) || 0) + 1); }
    }
    const [most, n] = [...artists].sort((p, q) => q[1] - p[1])[0] || [];
    const [decade, m] = [...decades].sort((p, q) => q[1] - p[1])[0] || [];
    return [`${artists.size} artist${artists.size === 1 ? '' : 's'}`, n > 1 && artists.size > 1 && `most of all ${most}`, decade && m / dated >= 0.4 && `mostly the ${decade}s`].filter(Boolean).join(', ');
  }

  let shelf = null;
  const dropShelf = () => { shelf?.dispose(); shelf = null; builtUri = ''; };
  onDispose(() => dropShelf());
  let current = '';
  let builtUri = '';
  let dirtyRefresh = false;
  let refreshQueued = false;
  let pendingContents = false;
  function updatePlaylist(uri, tracks) {
    if (gone || route() !== '/playlist/' + uri.split(':')[2] || current !== uri) return;
    const page = document.querySelector('[data-testid="playlist-page"]');
    const actionBar = page?.querySelector('[data-testid="action-bar"]');
    if (!page || !actionBar) return;
    placeDisc();
    if (tracks.length < 3) return dropShelf();
    // a page Spotify drew again has no shelf in it: the old one's node went with the old page
    if (shelf && !page.contains(shelf.root)) dropShelf();
    if (!shelf) { shelf = buildShelf(); actionBar.after(shelf.root); }
    shelf.update(uri, tracks);
    builtUri = uri;
    markAddSongs();
    markEmptyCover();
  }
  async function refreshCurrent(contents = true) {
    if (gone) return;
    const m = route().match(/^\/playlist\/([A-Za-z0-9]+)/);
    if (!m) return;
    if (document.hidden) { dirtyRefresh = true; pendingContents = pendingContents || contents; return; }
    const uri = 'spotify:playlist:' + m[1];
    markAddSongs();
    markEmptyCover();
    if (!contents) return;
    const gen = ++refreshGen;
    let tracks;
    try { tracks = await loadPlaylist(uri, true); } catch { return; }
    if (gone || gen !== refreshGen || current !== uri) return;
    updatePlaylist(uri, tracks);
  }
  function scheduleRefresh(contents = true) {
    if (gone) return;
    if (document.hidden) { dirtyRefresh = true; pendingContents = pendingContents || contents; return; }
    pendingContents = pendingContents || contents;
    if (refreshQueued) return;
    refreshQueued = true;
    Promise.resolve().then(() => {
      refreshQueued = false;
      if (gone) return;
      const want = pendingContents;
      pendingContents = false;
      refreshCurrent(want);
    });
  }
  const urisInEvent = (e) => {
    const d = e?.data || {};
    const out = [];
    if (typeof d.uri === 'string') out.push(d.uri);
    if (Array.isArray(d.uris)) for (const u of d.uris) if (typeof u === 'string') out.push(u);
    if (Array.isArray(d.items)) for (const it of d.items) if (it?.uri) out.push(it.uri);
    return out;
  };
  const onPlaylistEvent = (name, e) => {
    if (gone) return;
    const m = route().match(/^\/playlist\/([A-Za-z0-9]+)/);
    if (!m) return;
    const uri = 'spotify:playlist:' + m[1];
    const uris = urisInEvent(e);
    if (uris.length && !uris.includes(uri)) return;
    // metadata/cover changes still need the placeholder mark even when contents are unchanged
    scheduleRefresh(name === 'update' || name === 'operation_complete' || !uris.length);
  };
  const followPlaylist = () => {
    const api = Spicetify.Platform.PlaylistAPI;
    const em = safe(() => api.getEvents?.(), null) || safe(() => api._events, null);
    return onEmitter(em, ['update', 'operation_complete'], onPlaylistEvent);
  };
  safe(followPlaylist);
  const onRootEvent = (name, e) => {
    if (gone) return;
    const pm = route().match(/^\/playlist\/([A-Za-z0-9]+)/);
    if (!pm) return;
    const uri = 'spotify:playlist:' + pm[1];
    const uris = urisInEvent(e);
    if (uris.length && !uris.includes(uri)) return;
    // rename/cover events may only arrive on the rootlist; check the placeholder and contents next frame
    scheduleRefresh(false);
    markSoon();
  };
  const followRootlist = () => {
    const api = Spicetify.Platform.RootlistAPI;
    const em = safe(() => api?.getEvents?.(), null) || safe(() => api?._events, null);
    return onEmitter(em, ['update', 'operation_complete'], onRootEvent);
  };
  safe(followRootlist);

  async function render() {
    if (gone) return;
    markAddSongs();
    markEmptyCover();
    placeDisc();
    const m = route().match(/^\/playlist\/([A-Za-z0-9]+)/);
    if (!m) { current = ''; dropShelf(); return; }
    const uri = 'spotify:playlist:' + m[1];
    const page = document.querySelector('[data-testid="playlist-page"]');
    if (!page?.querySelector('[data-testid="action-bar"]')) return;
    if (current === uri && builtUri === uri && shelf && page.contains(shelf.root)) return;
    current = uri;
    const gen = ++refreshGen;
    let tracks;
    // wait until the browser is idle so building this never competes with Spotify drawing the page you clicked
    await new Promise((r) => (window.requestIdleCallback ? requestIdleCallback(r, { timeout: 1200 }) : setTimeout(r, 300)));
    if (gone || gen !== refreshGen) return;
    try { tracks = await loadPlaylist(uri); } catch { return; }
    if (gone || gen !== refreshGen) return;
    if (route() !== '/playlist/' + m[1]) return;
    updatePlaylist(uri, tracks);
  }
  onDispose(() => document.querySelectorAll('.tp-header').forEach((n) => n.classList.remove('tp-header')));
  onDispose(() => document.querySelectorAll('#tess-shelf, .tp-disc').forEach((n) => n.remove()));
  self.debug = { shelf: () => shelf?.debug() };
  onDispose(() => document.querySelectorAll('[data-tess-add-row]').forEach((n) => n.removeAttribute('data-tess-add-row')));
  onDispose(() => document.querySelectorAll('[data-tess-empty-cover]').forEach((n) => n.removeAttribute('data-tess-empty-cover')));
  const unlisten = Spicetify.Platform.History.listen(() => {
    if (!/^\/(playlist|album)\//.test(route())) window.__tess?.light?.('');
    current = ''; builtUri = ''; setTimeout(render, 60); setTimeout(render, 300); setTimeout(render, 1200);
  });
  onDispose(() => typeof unlisten === 'function' && unlisten());
  // Catch up on a missed event, hidden window or network return without doing work while hidden.
  listenVisibility();
  function listenVisibility() {
    const onVis = () => {
      if (gone || document.hidden) return;
      if (dirtyRefresh || pendingContents) {
        const want = pendingContents || dirtyRefresh;
        dirtyRefresh = false; pendingContents = false;
        refreshCurrent(!!want);
      } else if (route().startsWith('/playlist/')) {
        markAddSongs(); markEmptyCover();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    onDispose(() => document.removeEventListener('visibilitychange', onVis));
    const onOnline = () => { if (!gone && route().startsWith('/playlist/')) scheduleRefresh(true); };
    window.addEventListener('online', onOnline);
    onDispose(() => window.removeEventListener('online', onOnline));
  }
  // Slow backup only for a missed event; real changes arrive through PlaylistAPI/RootlistAPI events.
  const beat = setInterval(() => {
    if (gone) return clearInterval(beat);
    if (!document.hidden && route().startsWith('/playlist/')) { markAddSongs(); markEmptyCover(); scheduleRefresh(true); }
  }, 60000);
  onDispose(() => clearInterval(beat));
  render();
})();
