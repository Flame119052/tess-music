// Tess Music — playlist pages.
// The header gets a slowly drifting, tilted wall of the playlist's own album covers. Under the action bar sits the
// playlist's DNA: a ribbon split by how much of it each artist takes up (each slice filled with their artwork), a
// small chart of when the songs came out, and the headline numbers. Everything is read from Spotify's playlist data.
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

  function analyse(tracks) {
    const artists = new Map();
    const covers = new Map();
    const years = new Map();
    let ms = 0;
    for (const t of tracks) {
      ms += t.duration?.milliseconds || 0;
      const cover = img(t.album?.images?.[0]?.url);
      if (cover && t.album?.uri) covers.set(t.album.uri, cover);
      for (const a of t.artists || []) {
        const e = artists.get(a.uri) || { uri: a.uri, name: a.name, n: 0, covers: new Map() };
        e.n += 1 / (t.artists.length || 1);
        if (cover) e.covers.set(cover, (e.covers.get(cover) || 0) + 1);
        artists.set(a.uri, e);
      }
      const y = t.release?.isoString ? new Date(t.release.isoString).getUTCFullYear() : null;
      if (y && y > 1900) years.set(y, (years.get(y) || 0) + 1);
    }
    const ranked = [...artists.values()].sort((a, b) => b.n - a.n);
    for (const a of ranked) a.cover = [...a.covers.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] || '';
    return { tracks: tracks.length, ms, artists: ranked, covers: [...covers.values()], years };
  }

  // ---------- header cover wall ----------
  const WALL_CELLS = 8 * 7;
  function buildWall(covers) {
    const wall = el('<div class="tp-wall" aria-hidden="true"><div class="tp-wall-plane"></div></div>');
    const plane = wall.firstElementChild;
    for (let i = 0; i < WALL_CELLS; i++) plane.appendChild(document.createElement('i'));
    updateWallCells(wall, covers);
    return wall;
  }
  function updateWallCells(wall, covers) {
    const cells = wall.querySelector('.tp-wall-plane')?.children || [];
    for (let i = 0; i < cells.length; i++) {
      const bg = covers.length ? `url("${covers[(i * 7 + Math.floor(i / 8)) % covers.length]}")` : '';
      if (cells[i].dataset.bg !== bg) {
        cells[i].dataset.bg = bg;
        cells[i].style.backgroundImage = bg;
      }
    }
  }
  function updateWall(header, a) {
    let wall = header.querySelector('.tp-wall');
    if (!wall) {
      wall = buildWall(a.covers);
      const tint = header.querySelector('[class*="mixingBackground"]')?.style.getPropertyValue('--background-base-min-contrast');
      if (tint) wall.style.setProperty('--tp-tint', tint.trim());
      header.prepend(wall);
    } else updateWallCells(wall, a.covers);
    header.classList.add('tp-header');
    return wall;
  }

  // ---------- DNA ----------
  const DNA_SKELETON = `
      <section id="tess-dna" aria-label="What's in this playlist">
        <div class="dna-head"><div><h2>Who's in it</h2><small class="dna-cap"></small></div><div class="dna-stats"></div></div>
        <div class="dna-ribbon" role="list"></div>
        <div class="dna-years"><div class="dna-years-head"><h3>Across the years</h3><small></small></div><div class="dna-bars"></div><div class="dna-axis"></div></div>
      </section>`;
  function buildDNA(a) {
    const dna = el(DNA_SKELETON);
    updateDNA(dna, a);
    return dna;
  }
  function updateDNA(dna, a) {
    const pct = (n) => Math.round((n / a.tracks) * 100);
    const hours = a.ms / 3.6e6;
    const stats = [`${a.tracks} songs`, hours >= 1 ? `${hours.toFixed(hours < 10 ? 1 : 0)} hr` : `${Math.round(a.ms / 6e4)} min`, `${a.artists.length} artists`];
    const statsBox = dna.querySelector('.dna-stats');
    for (let i = 0; i < stats.length; i++) {
      let b = statsBox.children[i];
      if (!b) { b = el('<span></span>'); statsBox.appendChild(b); }
      if (b.textContent !== stats[i]) b.textContent = stats[i];
    }
    for (let i = statsBox.children.length - 1; i >= stats.length; i--) statsBox.children[i].remove();

    const top = a.artists.slice(0, 10);
    const topShare = top.reduce((s, x) => s + x.n, 0);
    const cap = dna.querySelector('.dna-cap');
    const capText = `Your top ${top.length} artists make up ${pct(topShare)}% of it`;
    if (cap.textContent !== capText) cap.textContent = capText;
    const ribbon = dna.querySelector('.dna-ribbon');
    const keepSegs = new Set();
    const segSeq = [];
    for (const art of top) {
      let seg = ribbon.querySelector(`.dna-seg[data-tess-uri="${CSS.escape(art.uri)}"]`);
      if (!seg) {
        seg = el('<a class="dna-seg" role="listitem" draggable="false"><span class="dna-name"></span><span class="dna-pct"></span></a>');
        seg.dataset.tessUri = art.uri;
        seg.onclick = (e) => { e.preventDefault(); Spicetify.Platform.History.push('/artist/' + art.uri.split(':')[2]); };
      }
      keepSegs.add(seg);
      const w = String(art.n);
      if (seg.style.getPropertyValue('--w') !== w) seg.style.setProperty('--w', w);
      const bg = art.cover ? `url("${art.cover}")` : '';
      if ((seg.dataset.bg || '') !== bg) { seg.dataset.bg = bg; if (bg) seg.style.backgroundImage = bg; else seg.style.removeProperty('background-image'); }
      const nameEl = seg.querySelector('.dna-name'), pctEl = seg.querySelector('.dna-pct');
      if (nameEl.textContent !== art.name) nameEl.textContent = art.name;
      const pctText = `${pct(art.n)}% · ${Math.round(art.n)} song${Math.round(art.n) === 1 ? '' : 's'}`;
      if (pctEl.textContent !== pctText) pctEl.textContent = pctText;
      const title = `${art.name} — ${Math.round(art.n)} songs`;
      if (seg.title !== title) seg.title = title;
      segSeq.push(seg);
    }
    for (const seg of [...ribbon.children]) if (!keepSegs.has(seg)) seg.remove();
    for (let i = 0; i < segSeq.length; i++) { const at = ribbon.children[i]; if (at !== segSeq[i]) ribbon.insertBefore(segSeq[i], at || null); }

    // years: one bar per year from the first to the last, height by songs, peak decade called out
    const ys = [...a.years.keys()].sort((x, y) => x - y);
    const yearsBox = dna.querySelector('.dna-years');
    if (ys.length) {
      if (!yearsBox) {
        dna.appendChild(el('<div class="dna-years"><div class="dna-years-head"><h3>Across the years</h3><small></small></div><div class="dna-bars"></div><div class="dna-axis"></div></div>'));
      }
      const yb = dna.querySelector('.dna-years');
      const lo = ys[0], hi = ys[ys.length - 1], max = Math.max(...a.years.values());
      const bars = yb.querySelector('.dna-bars');
      const keepBars = new Set();
      const barSeq = [];
      for (let y = lo; y <= hi; y++) {
        const n = a.years.get(y) || 0;
        let b = bars.querySelector(`i[data-year="${y}"]`);
        if (!b) { b = el('<i></i>'); b.dataset.year = String(y); }
        keepBars.add(b);
        const h = (n / max).toFixed(3);
        if (b.style.getPropertyValue('--h') !== h) b.style.setProperty('--h', h);
        const title = `${y}: ${n} song${n === 1 ? '' : 's'}`;
        if (b.title !== title) b.title = title;
        barSeq.push(b);
      }
      for (const b of [...bars.children]) if (!keepBars.has(b)) b.remove();
      for (let i = 0; i < barSeq.length; i++) { const at = bars.children[i]; if (at !== barSeq[i]) bars.insertBefore(barSeq[i], at || null); }
      const decades = new Map();
      for (const [y, n] of a.years) decades.set(Math.floor(y / 10) * 10, (decades.get(Math.floor(y / 10) * 10) || 0) + n);
      const [peak, peakN] = [...decades.entries()].sort((x, y) => y[1] - x[1])[0];
      const yText = `Mostly the ${peak}s (${Math.round((peakN / a.tracks) * 100)}%) · ${lo}–${hi}`;
      const small = yb.querySelector('.dna-years-head small');
      if (small.textContent !== yText) small.textContent = yText;
      const axis = yb.querySelector('.dna-axis');
      const axisVals = [lo, Math.round((lo + hi) / 2), hi];
      for (let i = 0; i < axisVals.length; i++) {
        let s = axis.children[i];
        if (!s) { s = el('<span></span>'); axis.appendChild(s); }
        if (s.textContent !== String(axisVals[i])) s.textContent = axisVals[i];
      }
      for (let i = axis.children.length - 1; i >= axisVals.length; i--) axis.children[i].remove();
    } else {
      yearsBox?.remove();
    }
  }

  let current = '';
  let builtUri = '';
  let dirtyRefresh = false;
  let refreshQueued = false;
  let pendingContents = false;
  function updatePlaylist(uri, tracks) {
    if (gone || route() !== '/playlist/' + uri.split(':')[2] || current !== uri) return;
    const a = analyse(tracks);
    const page = document.querySelector('[data-testid="playlist-page"]');
    const header = page?.querySelector('.main-entityHeader-container');
    const actionBar = page?.querySelector('[data-testid="action-bar"]');
    if (!page || !header || !actionBar) return;
    if (a.tracks < 3) {
      page.querySelector('#tess-dna')?.remove();
      header.querySelector('.tp-wall')?.remove();
      header.classList.remove('tp-header');
      builtUri = '';
      return;
    }
    let dna = page.querySelector('#tess-dna');
    if (!dna) { dna = buildDNA(a); actionBar.after(dna); }
    else updateDNA(dna, a);
    updateWall(header, a);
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
    const m = route().match(/^\/playlist\/([A-Za-z0-9]+)/);
    if (!m) { current = ''; builtUri = ''; return; }
    const uri = 'spotify:playlist:' + m[1];
    const page = document.querySelector('[data-testid="playlist-page"]');
    const header = page?.querySelector('.main-entityHeader-container');
    const actionBar = page?.querySelector('[data-testid="action-bar"]');
    if (!page || !header || !actionBar) return;
    if (current === uri && builtUri === uri && page.querySelector('#tess-dna') && header.querySelector('.tp-wall')) return;
    current = uri;
    const gen = ++refreshGen;
    let tracks;
    // wait until the browser is idle so building this never competes with Spotify drawing the page you clicked
    await new Promise((r) => (window.requestIdleCallback ? requestIdleCallback(r, { timeout: 1200 }) : setTimeout(r, 300)));
    if (gone || gen !== refreshGen) return;
    try { tracks = await loadPlaylist(uri); } catch { return; }
    if (gone || gen !== refreshGen) return;
    if (route() !== '/playlist/' + m[1]) return;
    if (analyse(tracks).tracks < 3) {
      page.querySelector('#tess-dna')?.remove();
      header.querySelector('.tp-wall')?.remove();
      header.classList.remove('tp-header');
      builtUri = '';
      return;
    }
    updatePlaylist(uri, tracks);
  }
  onDispose(() => document.querySelectorAll('#tess-dna, .tp-wall').forEach((n) => n.remove()));
  onDispose(() => document.querySelectorAll('[data-tess-add-row]').forEach((n) => n.removeAttribute('data-tess-add-row')));
  onDispose(() => document.querySelectorAll('[data-tess-empty-cover]').forEach((n) => n.removeAttribute('data-tess-empty-cover')));
  const unlisten = Spicetify.Platform.History.listen(() => { current = ''; builtUri = ''; setTimeout(render, 300); setTimeout(render, 1200); });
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
