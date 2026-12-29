// Tess Music — playlist and album pages.
// The record slides half out of the cover in the header. On a playlist, its crate stands under the action bar: the whole
// list at once, in order, to flip through and play from. Everything is read from Spotify's playlist data.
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
    if (!route().startsWith('/playlist/')) return;
    const run = () => { if (!gone && !document.hidden && route().startsWith('/playlist/')) { markAddSongs(); markEmptyCover(); } };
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
    // Only what the shelf and the wave draw is kept: Spotify's own answer holds three long waveforms for every song,
    // and twelve playlists of them stayed in memory. `row` is the song's place in Spotify's list, which also counts
    // episodes and anything else left out here.
    const tracks = [];
    items.forEach((t, row) => {
      if (t.type !== 'track' && !t.uri?.startsWith('spotify:track:')) return;
      tracks.push({ uri: t.uri, uid: t.uid, row, name: t.name || '', artist: t.artists?.[0]?.name || '', album: t.album?.uri || '', albumName: t.album?.name || '',
        cover: img(t.album?.images?.[0]?.url), ms: Math.max(1000, t.duration?.milliseconds || t.duration_ms || 180000), shape: mixed ? shape(t.threeBandWaveform) : null });
    });
    tracks.mixed = mixed;
    return tracks;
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
  // Play the list from this song; when Spotify's player is late or refuses, at least play the song.
  async function playFrom(list, song) {
    const player = window.TessLink?.player;
    const done = await player?.playContext({ uri: list }, {}, { skipTo: song.uid ? { uid: song.uid, uri: song.uri } : { uri: song.uri } });
    if (!done) await player?.playUri(song.uri);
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
    const album = !!header.closest('[data-testid="album-page"]');
    header.classList.toggle('tp-header', !!cover);
    header.classList.toggle('tp-record', !!cover && album);
    if (!cover) { disc?.remove(); return; }
    // the window takes its light from the page you are on; Spotify can leave the old page up for a moment after you go
    if (/^\/(playlist|album)\//.test(route())) window.__tess?.light?.(cover.currentSrc || cover.src);
    if (!album) { disc?.remove(); return; } // one idea a page: a playlist has its shelf, an album its record
    if (!disc) { disc = el('<div class="tp-disc" aria-hidden="true"><i></i></div>'); header.prepend(disc); }
    const src = `url("${cover.currentSrc || cover.src}")`;
    if (disc.dataset.art !== src) { disc.dataset.art = src; disc.firstElementChild.style.backgroundImage = src; }
    // level with the cover, wherever Spotify's header put it; read once the page has been laid out
    requestAnimationFrame(() => {
      if (gone || !disc.isConnected) return;
      const c = cover.getBoundingClientRect(), h = header.getBoundingClientRect();
      if (c.height) disc.style.cssText = `top:${Math.round(c.top - h.top + c.height * 0.03)}px;left:${Math.round(c.left - h.left)}px;bottom:auto`;
    });
  }

  // ---------- the crate ----------
  // The list below says what is in the playlist, one song at a time. This is all of it at once: every song in order as a
  // record spine cut from its own cover, as wide as the song is long. Flip along it and the cover under your finger is
  // pulled out; let go to play. The pictures are Spotify's, cropped, never tinted: the only colour here is the covers'.
  // The spines are drawn once. Pointing moves one picture and nothing else, and nothing moves by itself.
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  // Spotify serves every cover at 640, 300 and 64 points
  const sized = (url, size) => url.replace(/(scdn\.co\/image\/ab67616d)0000[0-9a-f]{4}/, '$1' + (size === 64 ? '00004851' : '00001e02'));
  const SPINE = 52, OPEN = 72, SLOT = 8, THINNEST = 6;
  const clockText = (ms) => { const min = Math.floor(ms / 60000), h = Math.floor(min / 60); return h ? `${h} h ${min % 60} min` : `${min} min`; };
  const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function buildRun() {
    const root = el(`
      <section id="tess-shelf" aria-label="Flip through this playlist">
        <div class="sh-stage" role="slider" tabindex="0" aria-label="Flip through the playlist" aria-valuemin="1">
          <canvas class="sh-spines" aria-hidden="true"></canvas>
          <canvas class="sh-theirs" aria-hidden="true"></canvas>
          <i class="sh-here" aria-hidden="true" hidden><b></b></i>
          <img class="sh-pull" alt="" decoding="async" draggable="false" hidden>
        </div>
        <div class="sh-now">
          <p class="sh-say"></p>
          <div class="sh-cast" role="group" aria-label="The artists it leans on"></div>
        </div>
      </section>`);
    const stage = root.querySelector('.sh-stage'), say = root.querySelector('.sh-say'), cast = root.querySelector('.sh-cast');
    const spines = root.querySelector('.sh-spines'), theirs = root.querySelector('.sh-theirs');
    const here = root.querySelector('.sh-here'), pull = root.querySelector('.sh-pull');
    const arts = new Map();
    let uri = '', songs = [], total = 0, width = 0, artists = 0, shownList = '';
    let at = -1, lit = '', down = false, now = -1, played = 0, frame = 0, sharpen = 0, missed = false;

    function art(url) {
      let a = arts.get(url);
      if (!a) {
        a = new Image();
        a.decoding = 'async';
        a.onload = ask;
        a.src = sized(url, 64);
        arts.set(url, a);
      }
      return a.complete && a.naturalWidth ? a : null;
    }
    const songAt = (x) => {
      let lo = 0, hi = songs.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (x < songs[mid].x + songs[mid].w) hi = mid; else lo = mid + 1; }
      return lo;
    };
    function lay() {
      if (!width || !songs.length) return;
      let left = 0;
      for (const s of songs) { s.x = left; s.w = (s.ms / total) * width; left += s.w; }
      ask(); theirSpines(); place();
    }
    // A canvas as wide as the stage, sharp on this screen, and empty.
    function blank(canvas, height) {
      const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(width * dpr), H = Math.round(height * dpr);
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      return ctx;
    }
    function draw() {
      frame = 0;
      if (gone || !root.isConnected || !width) return;
      const ctx = blank(spines, SPINE);
      // A very long playlist would be a barcode: past a point each spine is a fixed slot showing the song at its middle
      // (pointing still finds every song), and only as many pictures are fetched as can be told apart.
      const slots = Math.floor(width / SLOT), crowded = songs.length * THINNEST > width;
      for (let k = 0; k < (crowded ? slots : songs.length); k++) {
        const x = crowded ? k * (width / slots) : songs[k].x, w = crowded ? width / slots : songs[k].w;
        const s = crowded ? songs[songAt(x + w / 2)] : songs[k];
        const wide = Math.max(0.5, w - (w > 4 ? 1.5 : 0)), pic = s.cover && art(s.cover);
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, 0, wide, SPINE, Math.min(4, wide / 3));
        if (!pic) { ctx.fillStyle = '#34343a'; ctx.fill(); ctx.restore(); continue; }
        ctx.clip();
        // the middle of the cover, never stretched
        const iw = pic.naturalWidth, ih = pic.naturalHeight, shape = wide / SPINE;
        const sw = Math.min(iw, ih * shape), sh = Math.min(ih, iw / shape);
        ctx.drawImage(pic, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, 0, wide, SPINE);
        ctx.restore();
      }
    }
    // asked while the window is hidden, it draws when the clock next finds it shown
    function ask() { missed = document.hidden; if (!missed && !frame && width) frame = requestAnimationFrame(draw); }
    // a line under every song of the artist pointed at below
    function theirSpines() {
      if (!width) return;
      const ctx = blank(theirs, 3);
      ctx.fillStyle = '#fff';
      if (lit) for (const s of songs) if (s.artist === lit) ctx.fillRect(s.x, 0, Math.max(2, s.w - 1.5), 3);
    }
    // Which cover stands out of the strip (the one pointed at, else the one playing), and where the music is.
    function place() {
      if (!width || !songs.length) return;
      const k = at >= 0 ? at : lit ? -1 : now, s = songs[k];
      const left = (song) => Math.round(Math.max(0, Math.min(width - OPEN, song.x + song.w / 2 - OPEN / 2)));
      clearTimeout(sharpen);
      if (s?.cover) {
        if (pull.dataset.url !== s.cover) {
          pull.dataset.url = s.cover;
          pull.src = sized(s.cover, 64);
          // the small picture is already here; the sharp one only for a cover you stay on
          sharpen = setTimeout(() => { if (!gone && pull.dataset.url === s.cover) pull.src = sized(s.cover, 300); }, 140);
        } else if (pull.src !== sized(s.cover, 300)) pull.src = sized(s.cover, 300);
        pull.style.transform = `translateX(${left(s)}px)`;
      }
      pull.hidden = !s?.cover;
      const playing = songs[now];
      here.hidden = !playing || !!lit;
      if (!playing) return;
      const open = k === now && !pull.hidden;
      here.style.transform = `translateX(${open ? left(playing) : Math.round(playing.x)}px)`;
      here.style.width = `${Math.round(open ? OPEN : Math.max(6, playing.w - 1.5))}px`;
      // under the pulled cover the line fills as the song goes
      here.firstElementChild.style.transform = `scaleX(${open ? Math.max(0.02, Math.min(1, played / playing.ms)).toFixed(3) : 1})`;
    }
    // The line under the strip: the song you point at, else the artist, else the song playing, else the whole.
    function tell() {
      const s = songs[at] || (!lit && songs[now]);
      const bold = (text) => { const b = document.createElement('b'); b.textContent = text; return b; };
      const summary = `${many(songs.length, 'song')} from ${many(artists, 'artist')}, ${clockText(total)}`;
      let head, rest;
      if (s) {
        head = s.title;
        // "left" means something only while the list is played in this order
        const left = s === songs[now] && !safe(() => Spicetify.Player.getShuffle(), false) ? total - s.from - played : 0;
        rest = ` ${s.artist} \u00b7 ${s === songs[at] ? (at ? `${clockText(s.from)} in` : 'first song') : left ? `playing, ${clockText(Math.ceil(left / 60000) * 60000)} left` : 'playing now'}`;
      } else if (lit) {
        const theirSongs = songs.filter((x) => x.artist === lit);
        head = lit;
        rest = ` ${many(theirSongs.length, 'song')}, ${clockText(theirSongs.reduce((n, x) => n + x.ms, 0))}`;
      } else { head = summary; rest = ' \u00b7 flip through to find your place'; }
      if (say.textContent !== head + rest) say.replaceChildren(bold(head), rest);
      const k = Math.max(0, at);
      stage.setAttribute('aria-valuenow', String(k + 1));
      stage.setAttribute('aria-valuetext', songs[at] ? `${songs[at].title} by ${songs[at].artist}, ${at ? clockText(songs[at].from) + ' in' : 'first song'}` : summary);
    }
    function point(k) { if (k !== at) { at = k; tell(); place(); } }
    function light(name) { if (name !== lit) { lit = name; tell(); theirSpines(); place(); } }
    function play(k) { const s = songs[k]; if (s) playFrom(uri, s); }
    const under = (e) => songAt(e.clientX - stage.getBoundingClientRect().left);
    const within = (e) => { const r = stage.getBoundingClientRect(); return e.clientY > r.top - 40 && e.clientY < r.bottom + 40; };
    stage.onpointerdown = (e) => {
      if (e.button || !songs.length) return;
      down = true;
      stage.classList.add('held');
      safe(() => stage.setPointerCapture(e.pointerId));
      point(under(e));
    };
    stage.onpointermove = (e) => { if (songs.length) point(!down || within(e) ? under(e) : -1); };
    const release = () => { down = false; stage.classList.remove('held'); };
    // let go to play; dragged well away first, nothing plays
    stage.onpointerup = (e) => { if (!down) return; release(); if (within(e)) { point(under(e)); play(at); } else point(-1); };
    stage.onpointercancel = stage.onlostpointercapture = release;
    stage.onpointerleave = () => { if (!down) point(-1); };
    // reached with Tab, it opens where you are
    stage.onfocus = () => { if (songs.length && at < 0 && stage.matches(':focus-visible')) point(Math.max(0, now)); };
    stage.onblur = () => point(-1);
    stage.onkeydown = (e) => {
      const from = at >= 0 ? at : now;
      const to = { ArrowRight: from + 1, ArrowUp: from + 1, ArrowLeft: from - 1, ArrowDown: from - 1, PageUp: from + 10, PageDown: from - 10, Home: 0, End: songs.length - 1 }[e.key];
      if (to !== undefined) { e.preventDefault(); point(Math.max(0, Math.min(songs.length - 1, to))); }
      else if ((e.key === 'Enter' || e.key === ' ') && at >= 0) { e.preventDefault(); play(at); }
      else if (e.key === 'Escape') { release(); point(-1); }
    };
    function follow() {
      if (gone || document.hidden || !songs.length) return;
      if (missed) ask();
      const data = Spicetify.Player.data, item = data?.item;
      const playingThis = (data?.context?.uri || data?.context_uri) === uri && item;
      const k = playingThis ? songs.findIndex((s) => (item.uid && s.uid === item.uid) || s.uri === item.uri) : -1;
      const ms = k < 0 ? 0 : safe(() => Spicetify.Player.getProgress(), 0);
      // the line under the cover is 72 points for a whole song: a second or two moves it less than a point
      if (k === now && Math.abs(ms - played) * OPEN < (songs[k]?.ms || 0)) return;
      now = k; played = ms;
      tell(); place();
    }
    const clock = setInterval(follow, 1000);
    const size = new ResizeObserver(([entry]) => { const w = Math.round(entry.contentRect.width); if (w && w !== width) { width = w; lay(); } });
    size.observe(stage);
    return {
      root, kind: 'run',
      update(listUri, tracks) {
        // the slow backup read usually brings the same list: leave the strip as it is under the pointer
        const key = listUri + tracks.map((t) => t.uid || t.uri).join();
        if (key === shownList) return;
        shownList = key;
        uri = listUri;
        const count = new Map();
        for (const t of tracks) count.set(t.artist, (count.get(t.artist) || 0) + 1);
        let from = 0;
        songs = tracks.map(({ uri, uid, name, artist, cover, ms }) => {
          const s = { uri, uid, title: name, artist, cover, ms, from };
          from += ms;
          return s;
        });
        total = from;
        artists = count.size;
        for (const url of arts.keys()) if (!songs.some((s) => s.cover === url)) arts.delete(url);
        stage.setAttribute('aria-valuemax', String(songs.length));
        const regulars = [...count].filter(([name, n]) => name && n > 1).sort((a, b) => b[1] - a[1]).slice(0, 3);
        cast.replaceChildren(...regulars.map(([name, n]) => {
          const b = el('<button type="button"><img alt="" decoding="async" draggable="false"><span></span><small></small></button>');
          const [face, label, count] = b.children;
          const cover = songs.find((s) => s.artist === name && s.cover)?.cover;
          if (cover) face.src = sized(cover, 64); else face.remove();
          label.textContent = name;
          count.textContent = n;
          b.title = `Play ${name}: the next of their ${n} songs here`;
          b.onpointerenter = b.onfocus = () => light(name);
          b.onpointerleave = b.onblur = () => light('');
          // their next song after the one playing, round to their first
          b.onclick = () => {
            const next = songs.findIndex((s, i) => i > now && s.artist === name);
            play(next < 0 ? songs.findIndex((s) => s.artist === name) : next);
          };
          return b;
        }));
        cast.hidden = !regulars.length;
        at = -1; now = -1; lit = ''; played = 0;
        lay(); tell(); follow();
      },
      dispose() { clearInterval(clock); clearTimeout(sharpen); size.disconnect(); cancelAnimationFrame(frame); root.remove(); },
      debug: () => ({ mode: 'run', first: songs[0]?.uri, songs: songs.length, artists, at, now, down }),
    };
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
      if (scrollFind) { scrollFind = false; if (pointer) find(pointer); }
      const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(width * dpr), H = (WAVE + WAVE_FOOT) * dpr, from = stage.scrollLeft;
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, WAVE + WAVE_FOOT);
      ctx.translate(-from, 0);
      const head = now >= 0 ? songs[now].x + songs[now].w * nowAt : -1;
      const lookBefore = from - width * 0.5, lookAfter = from + width * 1.5;
      songs.forEach((s, k) => {
        if (s.x + s.w + JOIN < from || s.x - JOIN > from + width) {
          // Pre-warm cover images & extracted wave colours just outside the viewport so fast scrolls stay coloured.
          if (s.x + s.w >= lookBefore && s.x <= lookAfter && s.cover) art(s.cover);
          return;
        }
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
        if (k !== now && k !== at) return; // a cover for what plays and what you point at; a row of them was one row too many
        const size = 38, x = s.x + s.w / 2 - size / 2, y = WAVE + 12;
        ctx.globalAlpha = 1;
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
    // a join is two songs that touch in Spotify's own list, with nothing Tess left out between them
    const joins = (k) => songs[k + 1]?.row === songs[k].row + 1;
    let pointer = null, scrollFind = false; // where the mouse rests: the wave can scroll away under it
    function find(e) {
      if (!songs.length) return;
      const box = stage.getBoundingClientRect(), x = e.clientX - box.left + stage.scrollLeft, y = e.clientY - box.top;
      let k = songs.findIndex((s) => x < s.x + s.w);
      if (k < 0) k = songs.length - 1;
      const s = songs[k], near = Math.min(12, s.w * 0.2);
      if (y < WAVE && k > 0 && x - s.x < near && joins(k - 1)) return point(k - 1, true);
      if (y < WAVE && s.x + s.w - x < near && joins(k)) return point(k, true);
      point(k);
    }
    function playSong(k) {
      const s = songs[k];
      if (s) playFrom(uri, s);
    }
    // Spotify keeps its editor behind the button that sits between two rows, and only draws the rows in view
    async function openJoin(k) {
      const list = document.querySelector('[data-testid="playlist-page"] [data-testid="playlist-tracklist"], [data-testid="playlist-page"] [role="grid"]');
      const scroller = document.querySelector('#main-view .main-view-container__scroll-node, #main-view [data-overlayscrollbars-viewport]');
      const row = (n) => list?.querySelector(`[aria-rowindex="${n + 2}"]`);
      const first = songs[k].row, pair = [songs[k], songs[k + 1]];
      // a list sorted another way on screen has other songs in these rows
      const holds = (node, song) => { const link = node?.querySelector('a[href*="/track/"]'); return !!node && (!link || link.getAttribute('href').includes(song.uri.split(':')[2])); };
      const any = list?.querySelector('[role="row"][aria-rowindex]:not([aria-rowindex="1"])');
      if (!any || !scroller) return;
      if (!row(first)) {
        const step = any.getBoundingClientRect().height + (list.querySelector('[data-testid="tracklist-transition-gap"]')?.getBoundingClientRect().height || 0);
        scroller.scrollTop += any.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 240 + (first - (Number(any.getAttribute('aria-rowindex')) - 2)) * step;
      }
      for (let i = 0; i < 20 && !(row(first) && row(first + 1)); i++) await new Promise((r) => setTimeout(r, 50));
      const from = row(first), to = row(first + 1);
      if (gone || !holds(from, pair[0]) || !holds(to, pair[1])) return;
      from.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' });
      const top = from.getBoundingClientRect().top, end = to.getBoundingClientRect().bottom;
      const gap = [...list.querySelectorAll('[data-testid="tracklist-transition-gap"]')].find((n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2 > top && r.top + r.height / 2 < end; });
      [...(gap?.querySelectorAll('button') || [])].at(-1)?.click();
    }
    stage.onpointermove = (e) => { pointer = { clientX: e.clientX, clientY: e.clientY }; find(e); };
    stage.onpointerleave = () => { pointer = null; point(-1); };
    stage.onblur = () => point(-1);
    // what is under the pointer now, not what was there when it last moved
    stage.onclick = (e) => { if (e.detail) find(e); if (joint) openJoin(at); else playSong(at); };
    stage.onscroll = () => { stage.classList.toggle('mx-past', stage.scrollLeft > 4); if (pointer) scrollFind = true; ask(); };
    stage.onkeydown = (e) => {
      pointer = null; // the keys have taken over: scrolling must not hand the choice back to a resting mouse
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
    let inView = true;
    const watch = new IntersectionObserver((news) => { inView = news.at(-1).isIntersecting; if (inView) { follow(); ask(); } }, { root: document });
    watch.observe(stage);
    function follow() {
      if (gone || document.hidden || !inView || !songs.length) return;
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
        const key = listUri + tracks.map((t) => (t.uid || t.uri) + (t.shape ? '~' : '')).join();
        if (key === shown) return;
        shown = key;
        if (uri !== listUri) followed = false;
        uri = listUri;
        songs = tracks.map(({ uri, uid, row, name, artist, cover, ms, shape }) => ({ uri, uid, row, title: name, artist, cover, ms, shape }));
        total = songs.reduce((n, s) => n + s.ms, 0);
        const min = Math.round(total / 60000), h = Math.floor(min / 60);
        summary = `${songs.length} songs mixed into one, ${h ? h + ' h ' : ''}${min % 60} min`;
        for (const url of arts.keys()) if (!songs.some((s) => s.cover === url)) arts.delete(url);
        stage.setAttribute('aria-valuemax', String(songs.length));
        at = -1; now = -1;
        lay(); tell(); follow();
      },
      dispose() { clearInterval(clock); size.disconnect(); watch.disconnect(); cancelAnimationFrame(frame); root.remove(); },
      debug: () => ({ mode: 'mix', songs: songs.length, full, width, now, at, joint, shaped: songs.filter((s) => s.shape).length }),
    };
  }

  let shelf = null;
  let shelfUri = ''; // whose records stand on it
  const dropShelf = () => { shelf?.dispose(); shelf = null; builtUri = shelfUri = ''; };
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
    if (!shelf) { shelf = tracks.mixed ? buildMix() : buildRun(); actionBar.after(shelf.root); }
    shelf.update(uri, tracks);
    builtUri = shelfUri = uri;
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

  // A slow page can draw its buttons long after the last retry: watch for them, and only until they are there.
  let barWatch = null;
  const stopWaiting = () => { barWatch?.disconnect(); barWatch = null; };
  onDispose(stopWaiting);
  function waitForBar() {
    const view = document.querySelector('#main-view');
    if (barWatch || !view) return;
    barWatch = new MutationObserver(() => {
      if (gone || !route().startsWith('/playlist/')) return stopWaiting();
      if (view.querySelector('[data-testid="playlist-page"] [data-testid="action-bar"]')) { stopWaiting(); render(); }
    });
    barWatch.observe(view, { childList: true, subtree: true });
  }
  async function render() {
    if (gone) return;
    markAddSongs();
    markEmptyCover();
    placeDisc();
    const m = route().match(/^\/playlist\/([A-Za-z0-9]+)/);
    if (!m) { current = ''; dropShelf(); return; }
    const uri = 'spotify:playlist:' + m[1];
    const page = document.querySelector('[data-testid="playlist-page"]');
    if (!page?.querySelector('[data-testid="action-bar"]')) { current = uri; return waitForBar(); }
    stopWaiting();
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
  onDispose(() => document.querySelectorAll('.tp-header').forEach((n) => n.classList.remove('tp-header', 'tp-record')));
  onDispose(() => document.querySelectorAll('#tess-shelf, #tess-mix, .tp-disc').forEach((n) => n.remove()));
  self.debug = { shelf: () => shelf?.debug() };
  onDispose(() => document.querySelectorAll('[data-tess-add-row]').forEach((n) => n.removeAttribute('data-tess-add-row')));
  onDispose(() => document.querySelectorAll('[data-tess-empty-cover]').forEach((n) => n.removeAttribute('data-tess-empty-cover')));
  const unlisten = Spicetify.Platform.History.listen(() => {
    if (!/^\/(playlist|album)\//.test(route())) window.__tess?.light?.('');
    // another playlist: the old one's records must not stand there while this one loads, or if it never does
    if (shelfUri && route().split('/')[2] !== shelfUri.split(':')[2]) dropShelf();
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
