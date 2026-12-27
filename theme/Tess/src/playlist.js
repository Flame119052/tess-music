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

  const THREE_BAND_WAVEFORMS = 237; // Spotify's own number for the waveform extension
  async function fetchPlaylist(uri) {
    let items = [];
    const api = Spicetify.Platform.PlaylistAPI;
    // Spotify marks a playlist it mixes on the list itself; its waveforms come with the songs when asked for by number
    const meta = await Promise.resolve(safe(() => api.getMetadata?.(uri))).catch(() => null);
    const mixed = meta?.formatListData?.attributes?.mix === 'true';
    for (let off = 0; off < 10000; off += 500) {
      const r = await api.getContents(uri, mixed ? { limit: 500, offset: off, trackExtensions: [THREE_BAND_WAVEFORMS] } : { limit: 500, offset: off });
      items = items.concat(r.items || []);
      if (!r.items || r.items.length < 500) break;
    }
    const tracks = items.filter((t) => t.type === 'track' || t.uri?.startsWith('spotify:track:'));
    tracks.mixed = mixed;
    return tracks;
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
      debug: () => ({ mode, first: songs[0]?.uri, songs: order.length, spines: spines.length, groups: groups.map((g) => [g.name, g.n]), at, moving: !!frame }),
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

  // ---------- a mixed playlist: one long wave ----------
  // Spotify's Mix plays the songs into each other. Here they are one set: each song in its cover's colour, as long as
  // it lasts, running into the next where Spotify joins them. Clicking a song plays it; clicking a join opens
  // Spotify's own editor for it.
  const WAVE = 148, WAVE_FOOT = 58, NARROWEST = 76, JOIN = 22;
  const colours = new Map();
  function colourOf(img) {
    const c = document.createElement('canvas');
    c.width = c.height = 12;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, 12, 12);
    const d = x.getImageData(0, 0, 12, 12).data;
    let best = null, top = 0.12;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
      const hi = Math.max(r, g, b), lo = Math.min(r, g, b), c1 = hi - lo, l = (hi + lo) / 2, score = c1 * (1 - Math.abs(l - 0.55));
      if (score <= top) continue;
      top = score;
      const h = hi === r ? ((g - b) / c1 + 6) % 6 : hi === g ? (b - r) / c1 + 2 : (r - g) / c1 + 4;
      best = `${Math.round(h * 60)} ${Math.round(Math.min(0.62, Math.max(0.34, c1 / (1 - Math.abs(2 * l - 1)))) * 100)}%`;
    }
    return best || '30 8%';
  }
  function buildMix() {
    const root = el(`
      <section id="tess-mix" aria-label="This mix as one wave">
        <div class="mx-stage" role="slider" tabindex="0" aria-label="Look through the mix" aria-valuemin="1">
          <canvas aria-hidden="true"></canvas><div class="mx-long" aria-hidden="true"></div>
        </div>
        <p class="sh-say" role="status"></p>
      </section>`);
    const stage = root.querySelector('.mx-stage'), canvas = root.querySelector('canvas'), long = root.querySelector('.mx-long'), say = root.querySelector('.sh-say');
    const ctx = canvas.getContext('2d');
    const arts = new Map();
    let uri = '', songs = [], total = 0, width = 0, full = 0, shown = '', at = -1, joint = false, frame = 0, summary = '', now = -1, nowAt = 0, followed = false;

    function art(url) {
      if (!url) return null;
      let a = arts.get(url);
      if (!a) {
        a = new Image();
        a.crossOrigin = 'anonymous'; // the picture is read for its colour
        a.decoding = 'async';
        a.onload = () => { if (!colours.has(url)) colours.set(url, safe(() => colourOf(a), '30 8%')); ask(); };
        a.src = sized(url, 64);
        arts.set(url, a);
      }
      return a.complete && a.naturalWidth ? a : null;
    }
    // how loud the song is along its length, 0 to 1; without Spotify's waveform it is a plain even band, never a made-up one
    function shape(w) {
      const { lows = [], mids = [], highs = [] } = w || {};
      const n = Math.max(lows.length, mids.length, highs.length);
      if (n < 8) return null;
      const bars = 160, out = new Float32Array(bars);
      let most = 1;
      for (let i = 0; i < n; i++) {
        const v = (lows[i] || 0) + (mids[i] || 0) + (highs[i] || 0), k = Math.min(bars - 1, Math.floor((i * bars) / n));
        if (v > out[k]) out[k] = v;
        if (v > most) most = v;
      }
      for (let k = 0; k < bars; k++) out[k] = 0.12 + 0.88 * Math.pow(out[k] / most, 0.8);
      return out;
    }
    function lay() {
      if (!width || !songs.length) return;
      full = Math.max(width, songs.length * NARROWEST);
      let left = 0;
      for (const s of songs) { s.x = left; s.w = (s.ms / total) * full; left += s.w; }
      long.style.width = full + 'px';
      root.classList.toggle('mx-scrolls', full > width);
      if (!followed && now >= 0) { followed = true; stage.scrollLeft = songs[now].x - width * 0.3; }
      ask();
    }
    const level = (s, t) => {
      if (!s.shape) return 0.6;
      const p = t * (s.shape.length - 1), i = Math.floor(p), k = p - i;
      return s.shape[i] + ((s.shape[Math.min(s.shape.length - 1, i + 1)] - s.shape[i]) * k);
    };
    function outline(s, scale, over = 1) {
      // each song reaches a little into its neighbours and thins out there, so two meet like closing fingers
      const first = songs[0] === s, end = songs[songs.length - 1] === s;
      const reach = Math.min(JOIN, s.w * 0.3), a = s.x - (first ? 0 : reach * over), b = s.x + s.w + (end ? 0 : reach * over);
      const mid = WAVE / 2, steps = Math.max(12, Math.round((b - a) / 3)), top = [];
      for (let i = 0; i <= steps; i++) {
        const x = a + ((b - a) * i) / steps;
        const inn = Math.min(1, (x - a) / (reach * 2)), out = Math.min(1, (b - x) / (reach * 2));
        const ease = (v) => v * v * (3 - 2 * v);
        top.push([x, level(s, Math.max(0, Math.min(1, (x - s.x) / s.w))) * ease(inn) * ease(out) * mid * scale]);
      }
      ctx.beginPath();
      ctx.moveTo(a, mid);
      for (const [x, h] of top) ctx.lineTo(x, mid - h);
      for (let i = top.length - 1; i >= 0; i--) ctx.lineTo(top[i][0], mid + top[i][1]);
      ctx.closePath();
    }
    function draw() {
      frame = 0;
      if (gone || !root.isConnected || !width) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(width * dpr), H = (WAVE + WAVE_FOOT) * dpr, from = stage.scrollLeft;
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, WAVE + WAVE_FOOT);
      ctx.translate(-from, 0);
      const head = now >= 0 ? songs[now].x + songs[now].w * nowAt : -1;
      songs.forEach((s, k) => {
        if (s.x + s.w + JOIN < from || s.x - JOIN > from + width) return;
        const pic = art(s.cover), hue = colours.get(s.cover) || '30 8%';
        const strong = k === at && !joint ? 1 : at >= 0 && !joint ? 0.4 : now < 0 ? 0.78 : k === now ? 1 : 0.5;
        const paint = (scale, alpha, light, over) => {
          const g = ctx.createLinearGradient(0, 0, 0, WAVE);
          g.addColorStop(0, `hsl(${hue} ${light - 14}% / ${alpha * 0.55})`);
          g.addColorStop(0.5, `hsl(${hue} ${light}% / ${alpha})`);
          g.addColorStop(1, `hsl(${hue} ${light - 14}% / ${alpha * 0.55})`);
          ctx.fillStyle = g;
          outline(s, scale, over);
          ctx.fill();
        };
        ctx.globalCompositeOperation = 'screen';
        paint(1, 0.72 * strong, 60);
        paint(0.52, 0.42 * strong, 70, -0.15);
        ctx.globalCompositeOperation = 'source-over';
        const size = 38, x = s.x + s.w / 2 - size / 2, y = WAVE + 12;
        ctx.globalAlpha = strong < 0.6 ? 0.72 : 1;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, y, size, size, 6);
        ctx.clip();
        if (pic) ctx.drawImage(pic, x, y, size, size); else { ctx.fillStyle = '#34343a'; ctx.fillRect(x, y, size, size); }
        ctx.restore();
        ctx.globalAlpha = 1;
      });
      if (joint && at >= 0) {
        const s = songs[at], x = s.x + s.w;
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(x, WAVE / 2, 5, 0, 7); ctx.fill();
        ctx.fillRect(x - 0.75, WAVE / 2 - 34, 1.5, 68);
      }
      if (head >= 0) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(head - 1, 4, 2, WAVE - 8, 1); ctx.fill(); }
    }
    function ask() { if (!frame && width && !document.hidden) frame = requestAnimationFrame(draw); }
    function tell() {
      const s = songs[at], next = songs[at + 1];
      say.replaceChildren();
      const bold = (text) => { const b = document.createElement('b'); b.textContent = text; return b; };
      if (s && joint && next) say.append(bold(s.title), ' into ', bold(next.title));
      else if (s) say.append(bold(s.title), ' ' + s.artist);
      else say.textContent = summary;
      stage.setAttribute('aria-valuenow', String(Math.max(1, at + 1)));
      stage.setAttribute('aria-valuetext', s ? `${s.title} by ${s.artist}` : summary);
      stage.classList.toggle('on-join', joint);
    }
    function point(k, j = false) {
      if (k === at && j === joint) return;
      at = k; joint = j;
      tell(); ask();
    }
    function find(e) {
      const x = e.clientX - stage.getBoundingClientRect().left + stage.scrollLeft, y = e.clientY - stage.getBoundingClientRect().top;
      let k = songs.findIndex((s) => x < s.x + s.w);
      if (k < 0) k = songs.length - 1;
      const s = songs[k], near = Math.min(12, s.w * 0.2);
      if (y < WAVE && k > 0 && x - s.x < near) return point(k - 1, true);
      if (y < WAVE && k < songs.length - 1 && s.x + s.w - x < near) return point(k, true);
      point(k);
    }
    function playSong(k) {
      const s = songs[k];
      if (s) Spicetify.Platform.PlayerAPI.play({ uri }, {}, { skipTo: s.uid ? { uid: s.uid, uri: s.uri } : { uri: s.uri } }).catch(() => Spicetify.Player.playUri(s.uri));
    }
    // Spotify keeps its editor behind the button that sits between two rows, and only draws the rows in view
    async function openJoin(k) {
      const list = document.querySelector('[data-testid="playlist-page"] [data-testid="playlist-tracklist"], [data-testid="playlist-page"] [role="grid"]');
      const scroller = document.querySelector('#main-view .main-view-container__scroll-node, #main-view [data-overlayscrollbars-viewport]');
      const row = (n) => list?.querySelector(`[aria-rowindex="${n + 2}"]`);
      const any = list?.querySelector('[role="row"][aria-rowindex]:not([aria-rowindex="1"])');
      if (!any || !scroller) return;
      if (!row(k)) {
        const step = any.getBoundingClientRect().height + (list.querySelector('[data-testid="tracklist-transition-gap"]')?.getBoundingClientRect().height || 0);
        scroller.scrollTop += any.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 240 + (k - (Number(any.getAttribute('aria-rowindex')) - 2)) * step;
      }
      for (let i = 0; i < 20 && !row(k); i++) await new Promise((r) => setTimeout(r, 50));
      const from = row(k), to = row(k + 1);
      if (!from || gone) return;
      from.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' });
      const top = from.getBoundingClientRect().top, end = to ? to.getBoundingClientRect().bottom : top + 160;
      const gap = [...list.querySelectorAll('[data-testid="tracklist-transition-gap"]')].find((n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2 > top && r.top + r.height / 2 < end; });
      [...(gap?.querySelectorAll('button') || [])].at(-1)?.click();
    }
    stage.onpointermove = find;
    stage.onpointerleave = () => point(-1);
    stage.onblur = () => point(-1);
    stage.onclick = () => (joint ? openJoin(at) : playSong(at));
    stage.onscroll = () => { stage.classList.toggle('mx-past', stage.scrollLeft > 4); ask(); };
    stage.onkeydown = (e) => {
      const to = { ArrowRight: at + 1, ArrowUp: at + 1, ArrowLeft: at - 1, ArrowDown: at - 1, Home: 0, End: songs.length - 1 }[e.key];
      if (to !== undefined) {
        e.preventDefault();
        const k = Math.max(0, Math.min(songs.length - 1, to)), s = songs[k];
        if (s.x < stage.scrollLeft || s.x + s.w > stage.scrollLeft + width) stage.scrollLeft = s.x - width / 3;
        point(k);
      } else if ((e.key === 'Enter' || e.key === ' ') && at >= 0) { e.preventDefault(); playSong(at); }
      else if (e.key === 'Escape') point(-1);
    };
    // the white line moves about a point a second at most, so a slow clock is enough
    function follow() {
      if (gone || document.hidden || !songs.length) return;
      const data = Spicetify.Player.data, item = data?.item;
      const here = (data?.context?.uri || data?.context_uri) === uri && item;
      const k = here ? songs.findIndex((s) => (item.uid && s.uid === item.uid) || (!item.uid && s.uri === item.uri)) : -1;
      const p = k < 0 ? 0 : Math.max(0, Math.min(1, safe(() => Spicetify.Player.getProgress(), 0) / songs[k].ms));
      if (k === now && Math.abs(p - nowAt) * (songs[k]?.w || 0) < 0.5) return;
      now = k; nowAt = p;
      if (!followed && full) lay(); else ask();
    }
    const clock = setInterval(follow, 1000);
    const size = new ResizeObserver(([entry]) => { const w = Math.round(entry.contentRect.width); if (w && w !== width) { width = w; lay(); } });
    size.observe(stage);
    return {
      root, kind: 'mix',
      update(listUri, tracks) {
        const key = listUri + tracks.map((t) => (t.uid || t.uri) + (t.threeBandWaveform?.lows?.length || '')).join();
        if (key === shown) return;
        shown = key;
        if (uri !== listUri) followed = false;
        uri = listUri;
        songs = tracks.map((t) => ({
          uri: t.uri, uid: t.uid, title: t.name || '', artist: t.artists?.[0]?.name || '', cover: img(t.album?.images?.[0]?.url),
          ms: Math.max(1000, t.duration?.milliseconds || t.duration_ms || 180000), shape: shape(t.threeBandWaveform),
        }));
        total = songs.reduce((n, s) => n + s.ms, 0);
        const min = Math.round(total / 60000), h = Math.floor(min / 60);
        summary = `${songs.length} songs mixed into one, ${h ? h + ' h ' : ''}${min % 60} min`;
        for (const url of arts.keys()) if (!songs.some((s) => s.cover === url)) arts.delete(url);
        stage.setAttribute('aria-valuemax', String(songs.length));
        at = -1; now = -1;
        lay(); tell(); follow();
      },
      dispose() { clearInterval(clock); size.disconnect(); cancelAnimationFrame(frame); root.remove(); },
      debug: () => ({ mode: 'mix', songs: songs.length, full, width, now, at, joint, shaped: songs.filter((s) => s.shape).length }),
    };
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
    if (shelf && (!page.contains(shelf.root) || !!tracks.mixed !== (shelf.kind === 'mix'))) dropShelf();
    if (!shelf) { shelf = tracks.mixed ? buildMix() : buildShelf(); actionBar.after(shelf.root); }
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
  onDispose(() => document.querySelectorAll('#tess-shelf, #tess-mix, .tp-disc').forEach((n) => n.remove()));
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
