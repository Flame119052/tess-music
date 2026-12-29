// Tess Music — Home.
// A dated greeting, then The Dial: a ring of twelve things to play (your DJ, Made For mixes, the time-of-day
// shelf, Jump back in, top mixes, recents), ranked by TessTaste and spaced by TessDialPick. Turn the ring by
// scrolling, dragging or the arrow keys; whatever sits under the marker drops onto the record in the middle.
// Under it, Tess DJ has its own card. Spotify's own shelves follow below, restyled in home.css. Everything plays and opens through Spotify.
(async function tessHome() {
  window.__tessHome?.dispose?.();
  const disposers = [];
  const onDispose = (fn) => disposers.push(fn);
  const self = {};
  window.__tessHome = self;
  let gone = false;
  self.dispose = () => { gone = true; disposers.splice(0).reverse().forEach((fn) => { try { fn(); } catch {} }); };
  // Deadline, like core's boot wait (#200): never spin forever waiting for Spotify; show stock instead.
  // Check quickly (20 ms, not 300 ms) so Home attaches as soon as Spicetify exposes Player and History.
  const homeT0 = Date.now();
  while ((!window.Spicetify?.Platform?.History || !window.Spicetify?.Player) && Date.now() - homeT0 < 8000) await new Promise((r) => setTimeout(r, 20));
  if (gone || window.__tessHome !== self) return; // unloaded, or a newer copy started while this one waited
  if (!window.Spicetify?.Player || !Spicetify.Platform?.History) return;

  const P = new Proxy({}, { get: (_, key) => Spicetify.Player[key] }); // always the current one: see core.js (#220)
  const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
  const isPlaying = () => !!safe(() => P.data?.item && P.isPlaying(), false); // nothing plays without a song
  const html = document.documentElement;
  const route = () => Spicetify.Platform.History.location?.pathname || '';
  const isHome = () => route() === '/' || route() === '/home';
  const el = (h) => { const t = document.createElement('template'); t.innerHTML = h.trim(); return t.content.firstElementChild; };
  // A Home card's title id is its URI plus, on many rows, the card's place in the row ("…-6"). Spotify opens no artist or
  // album page for that: an artist stayed on "Loading", an album said something went wrong and took the page view with it.
  const bare = (uri) => uri.replace(/^(spotify:(?:artist|album|playlist|show|episode|track):[A-Za-z0-9]+)-\d+$/, '$1');
  const pathOf = (uri) => {
    uri = bare(uri); // also for one already remembered with the number on it
    if (uri === 'spotify:local-files') return '/collection/local-files';
    try { return Spicetify.URI.fromString(uri).toURLPath(true); } catch { const [, t, id] = uri.split(':'); return `/${t}/${id}`; }
  };
  const imageOf = (u) => (u?.startsWith('spotify:mosaic:') ? 'https://mosaic.scdn.co/300/' + u.split(':').slice(2).join('')
    : u?.startsWith('spotify:image:') ? 'https://i.scdn.co/image/' + u.split(':')[2] : u || '');
  const DJ_URI = 'spotify:playlist:37i9dQZF1EYkqdzj48dyYq';
  const DJ_IMG = 'https://lexicon-assets.spotifycdn.com/DJ-Beta-CoverArt-300.jpg';
  const SLOTS = 12;

  // ---------- greeting ----------
  let firstName = '';
  try { firstName = localStorage.getItem('tess:firstName') || ''; } catch { /* greet without it */ }
  // the signed-in person's own name: display name, or the profile name; a bare account id is never shown
  async function learnName() {
    try {
      for (let n = 0; !gone && !Spicetify.Platform?.UserAPI && n < 120; n++) await new Promise((r) => setTimeout(r, 250)); // late on a slow start
      if (gone) return;
      const u = await Spicetify.Platform.UserAPI.getUser();
      let name = u?.displayName || '';
      const looksLikeId = (n) => !n || n === u?.username || /^[a-z0-9]{20,}$/i.test(n);
      if (looksLikeId(name)) {
        for (let n = 0; !gone && !Spicetify.CosmosAsync && n < 120; n++) await new Promise((r) => setTimeout(r, 250));
        if (gone) return;
        const prof = await Spicetify.CosmosAsync.get(`https://spclient.wg.spotify.com/user-profile-view/v3/profile/${u.username}?playlist_limit=0&artist_limit=0&episode_limit=0`).catch(() => null);
        name = prof?.name || '';
      }
      firstName = looksLikeId(name) ? '' : name.trim().split(/\s+/)[0];
      try { localStorage.setItem('tess:firstName', firstName); } catch {}
    } catch { /* the name from last time stays */ }
    if (!gone) render();
  }
  const greeting = () => {
    const h = new Date().getHours();
    return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  };
  // ---------- now playing and two shortcuts ----------
  const taste = window.TessTaste;
  const masthead = el(`<header id="tess-home-masthead">
    <div class="th-heading">
      <h1 class="thm-title"></h1>
      <div class="th-buttons">
        <button class="th-restore" hidden>Show hidden</button>
      </div>
    </div>
  </header>`);
  const shortcuts = el('<div id="tess-home-picks" aria-label="Music to play"></div>');
  const djCard = el(`<section id="tess-dj" aria-label="Tess DJ">
    <div class="dj-art" aria-hidden="true"><div class="dj-record"><i></i></div><div class="dj-sleeves"></div></div>
    <div class="dj-body">
      <h2>Tess DJ</h2>
      <p class="dj-song" hidden><b></b><span></span></p>
      <p class="th-why" role="status"></p>
      <p class="dj-next" hidden><b>Next up</b><span></span></p>
      <div class="dj-actions">
        <button class="th-dj">Start Tess DJ</button>
        <button class="th-next" hidden aria-label="Next Tess DJ song" title="Next Tess DJ song">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M4 5q0-2 2-1l11 7q1 1 0 2L6 20q-2 1-2-1zM18 4h2v16h-2z"/></svg>
        </button>
      </div>
    </div>
  </section>`);
  const djButton = djCard.querySelector('.th-dj'), djNext = djCard.querySelector('.th-next');
  const restore = masthead.querySelector('.th-restore');
  const currentCard = el('<button class="th-pick th-current" hidden><img alt=""><span><b></b><small></small></span></button>');
  shortcuts.append(currentCard);
  let dj, catalogue = [], savedSongs = [], lastPicks = '';
  let signIns = 0;
  // Until the first read lands there is no dial to redraw, and that read picks with whatever is known by then.
  const dialSettled = () => dialReads && !dialRunning;
  // The card draws what the DJ reports (status, reason), the songs it lines up (view) and whether the player is
  // paused. Nothing here runs on a timer: it is redrawn when one of those changes.
  const DJ_ABOUT = 'A set picked from your library and what you play, one song at a time.';
  let djState = { status:'idle', reason:'' };
  let djCovers = []; // the playing song's cover, then what comes after it
  const songArtOf = (song) => imageOf(song?.metadata?.image_url || song?.metadata?.image_large_url || song?.album?.images?.[0]?.url || song?.images?.[0]?.url);
  const artistOf = (song) => song?.artists?.[0]?.name || song?.metadata?.artist_name || '';
  const titleOf = (song) => song?.name || song?.metadata?.title || '';
  function djStatus({ status, reason }) {
    if (status === 'loading') djCovers = [];
    djState = { status, reason:reason || '' };
    showDj();
  }
  // Picture to DJ and back is one move: old sleeves dissolve over the new, the record slides, the words ease in.
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function say(node, text) {
    if (node.textContent === text) return;
    node.textContent = text;
    if (text && node.isConnected && !still())
      node.animate([{ opacity:0, transform:'translateY(5px)' }, { opacity:1, transform:'none' }], { duration:420, easing:'cubic-bezier(.23,1,.32,1)' });
  }
  function showDj() {
    const { status, reason } = djState;
    const on = status !== 'idle';
    djCard.dataset.status = status;
    djButton.textContent = on ? 'Stop Tess DJ' : 'Start Tess DJ';
    djNext.hidden = status !== 'playing';
    say(djCard.querySelector('.th-why'), reason || DJ_ABOUT);
    const song = status === 'playing' ? P.data?.item : null;
    const view = song ? dj?.view?.() : null; // absent: the card just names the song and says why
    const now = song && { title:titleOf(song), artist:artistOf(song) };
    const next = view?.coming?.[0];
    const line = djCard.querySelector('.dj-song');
    line.hidden = !now?.title;
    line.querySelector('b').textContent = now ? (isPlaying() ? 'Playing now' : 'Paused') : '';
    say(line.querySelector('span'), now ? [now.title, now.artist].filter(Boolean).join(' · ') : '');
    const after = djCard.querySelector('.dj-next');
    after.hidden = !titleOf(next);
    say(after.querySelector('span'), titleOf(next) ? [titleOf(next), artistOf(next), next.djReason || 'From your queue'].filter(Boolean).join(' · ') : '');
    // At rest the sleeves are songs you saved, which is what a set is drawn from; during a set, this song and
    // the ones lined up after it. Between songs the last picture holds.
    if (song) djCovers = [song, ...(view?.coming || []).slice(0, 2)].map(songArtOf);
    const covers = [...new Set((on && djCovers.length ? djCovers : savedSongs.map(x => x.img)).filter(Boolean))]
      .slice(0, 3).map(src => window.__tess?.smallCover?.(src) || src);
    const sleeves = djCard.querySelector('.dj-sleeves');
    if (sleeves.dataset.covers !== covers.join(' ')) {
      sleeves.dataset.covers = covers.join(' ');
      // keep the pictures already there, so each slides to its new place instead of blinking
      sleeves.querySelectorAll('.out').forEach(n => n.remove());
      const had = new Map([...sleeves.children].map(n => [n.getAttribute('src'), n]));
      const next = covers.map((src, i) => {
        const img = had.get(src) || el('<img alt="" decoding="async">');
        if (!had.has(src)) { img.onerror = () => { img.hidden = true; }; img.src = src; }
        img.style.setProperty('--n', i);
        return img;
      });
      for (const n of [...sleeves.children]) {
        if (next.includes(n)) continue;
        if (still() || !n.isConnected || !n.checkVisibility()) { n.remove(); continue; }
        n.classList.add('out');
        n.onanimationend = () => n.remove();
      }
      for (const n of next) if (n.parentNode !== sleeves) sleeves.append(n);
      djCard.querySelector('.dj-record i').style.backgroundImage = covers[0] ? `url("${covers[0]}")` : '';
    }
    const lit = on ? covers[0] || '' : '';
    if (djCard.dataset.lit !== lit) {
      djCard.dataset.lit = lit;
      if (lit) window.__tess?.tintOf?.(lit).then(c => { if (djCard.dataset.lit === lit) djCard.style.setProperty('--dj-light', c || 'transparent'); });
    }
  }
  djButton.onclick = () => {
    if (dj?.active()) { dj.stop(); return; }
    dj = window.TessDJ.create({ link:window.TessLink, taste, listening:window.__tessListening?.store, change:djStatus });
    dj.start();
  };
  djNext.onclick = () => dj?.next();
  onDispose(() => { dj?.dispose(); shortcuts.remove(); djCard.remove(); });
  // the record turns twice for each new song, then rests
  let djTurned;
  function turnDjRecord() {
    const song = isPlaying() && djState.status !== 'idle' && P.data?.item?.uri;
    if (song && song !== djTurned) djCard.classList.toggle('again');
    djTurned = song || djTurned;
  }
  showDj();
  function fillCard(button, title, caption, img) {
    const art = button.querySelector('img');
    art.onerror = () => { art.hidden = true; };
    if (img && art.getAttribute('src') !== img) { art.hidden = false; art.src = img; }
    if (!img) { art.hidden = true; art.removeAttribute('src'); }
    button.querySelector('b').textContent = title;
    button.querySelector('small').textContent = caption;
    button.title = [title, caption].filter(Boolean).join(' · ');
  }
  function showCurrent() {
    const song = P.data?.item, meta = song?.metadata;
    const title = song?.name || meta?.title;
    currentCard.hidden = !title || song?.type === 'ad';
    if (currentCard.hidden) return;
    const artist = song.artists?.[0]?.name || meta?.artist_name;
    const img = imageOf(meta?.image_url || meta?.image_large_url || meta?.image_xlarge_url || song.album?.images?.[0]?.url);
    fillCard(currentCard, title, [isPlaying() ? 'Playing now' : 'Paused', artist].filter(Boolean).join(' · '), img);
    currentCard.dataset.uri = song.uri || '';
    currentCard.setAttribute('aria-label', (isPlaying() ? 'Pause ' : 'Resume ') + title);
  }
  currentCard.onclick = () => window.TessLink.player.togglePlay();

  // The same album art can arrive as different sizes from the player,
  // Home and the library. Spotify's image IDs share the final 24 digits.
  function coverKey(url) {
    const path = (url || '').split('?')[0];
    return path.match(/scdn\.co\/image\/ab67616d[0-9a-f]{8}([0-9a-f]{24})$/i)?.[1] ||
      path.replace(/mosaic\.scdn\.co\/\d+\//, 'mosaic.scdn.co/');
  }
  function showPicks(candidates) {
    const current = P.data?.item?.uri, context = P.data?.context?.uri;
    const covers = new Set([currentCard.hidden ? '' : coverKey(currentCard.querySelector('img').src)]);
    // A recent artist and their album can carry the same picture at
    // unrelated URLs. The library may supply credits that recents lack.
    const credits = new Map();
    for (const item of candidates) {
      if (item.kind === 'artist') credits.set(item.uri, item.title);
      else if (item.kind === 'album' && item.artist) credits.set(item.uri, item.artist);
    }
    const artists = new Set();
    const rows = taste.order([...candidates, ...savedSongs].filter(x =>
      x.img && x.title && ![current, context, DJ_URI].includes(x.uri)), { surface:'home' });
    const distinct = [];
    for (const row of rows) {
      const cover = coverKey(row.item.img);
      const artist = credits.get(row.item.uri) || row.item.artist;
      if (covers.has(cover) || (artist && artists.has(artist))) continue;
      if (artist) artists.add(artist);
      covers.add(cover);
      distinct.push(row);
      if (distinct.length === 3) break;
    }
    const key = JSON.stringify(distinct.map(({ item, reason }) => [item.uri,item.title,item.img,reason]));
    if (lastPicks === key) return;
    lastPicks = key;
    shortcuts.querySelectorAll('.th-choice').forEach(button => button.remove());
    for (const { item, reason } of distinct) {
      const holder = el(`<div class="th-choice">
        <button class="th-pick"><img alt=""><span><b></b><small></small></span></button>
        <button class="th-less" title="Less like this"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><circle cx="12" cy="12" r="9"/><path d="M7 12h10"/></svg></button>
      </div>`);
      const button = holder.firstElementChild, less = holder.lastElementChild;
      fillCard(button, item.title, reason, item.img);
      button.dataset.uri = item.uri;
      button.onclick = () => play(item);
      less.setAttribute('aria-label', 'Less like this · ' + item.title);
      less.onclick = () => {
        taste.hide('pick:' + item.uri, [item.uri]);
        applyHides();
        restore.focus({ preventScroll:true });
      };
      shortcuts.append(holder);
    }
  }

  // ---------- the dial ----------
  const dial = el(`
    <section id="tess-dial" hidden class="tess-home-enter" aria-label="Pick something to play" tabindex="0">
      <i class="td-glow" aria-hidden="true"></i>
      <div class="td-wheel">
        <div class="td-table"><div class="td-record"><i></i></div></div>
        <div class="td-ring"></div>
      </div>
      <div class="td-label">
        <b class="td-title"></b>
        <span class="td-sub"></span>
        <div class="td-actions">
          <button class="td-play"><svg width="12" height="14" viewBox="0 0 12 14" fill="currentColor"><path d="M1 1.5l9.5 5.5L1 12.5z"/></svg><span>Play</span></button>
          <button class="td-open">Open</button>
        </div>
      </div>
    </section>`);
  onDispose(() => { masthead.remove(); dial.remove(); });
  const ring = dial.querySelector('.td-ring');
  const wheel = dial.querySelector('.td-wheel');
  let items = [];
  let index = 0; // which item sits under the marker
  let turns = 0; // total steps taken, so the ring keeps turning the short way round

  // ---------- candidates ----------
  const shelfSource = (title) => {
    const t = (title || '').toLowerCase();
    if (/^made for/.test(t)) return 'madeFor';
    if (/^soundtrack your|^your .*(morning|afternoon|evening|night)/.test(t)) return 'timeOfDay';
    if (/jump back in/.test(t)) return 'jumpBackIn';
    if (/top mixes/.test(t)) return 'topMixes';
    if (/recently played/.test(t)) return 'recent';
    return 'other';
  };
  const kindOf = (uri) => (uri === DJ_URI ? 'dj' : (uri.split(':')[1] || 'other'));
  const shelfSelector = '[data-testid="component-shelf"], [data-testid="home-shelf"], .view-homeShortcutsGrid-shortcuts, .main-home-content > section:not([id^="tess-"])';
  const shelves = () => document.querySelectorAll('[data-testid="home-page"] :is(' + shelfSelector + ')');
  function shelfKey(shelf) {
    const heading = shelf.querySelector('h2')?.textContent?.trim() || shelf.getAttribute('aria-label') || '';
    const source = shelfSource(heading);
    // A personal or rotating suffix ("Made For …", "Monday morning")
    // should not turn a hidden family back on at the next visit.
    if (source !== 'other') return 'row:' + source;
    if (shelf.matches('.view-homeShortcutsGrid-shortcuts')) return 'row:shortcuts';
    const id = shelf.getAttribute('data-uri') || shelf.querySelector('h2 a')?.getAttribute('href');
    return 'row:' + (id || heading.toLowerCase().replace(/\s+/g,' ') ||
      shelf.querySelector('[id^="card-title-spotify:"]')?.id || shelf.querySelector('a[href]')?.getAttribute('href') ||
      'untitled-' + [...shelves()].indexOf(shelf));
  }
  const homeHides = () => taste.hides().filter(key => key.startsWith('row:') || key.startsWith('pick:'));
  // Twenty rows of the same square card are a wall. Rows take one of three shapes in turn: tall cards standing on their
  // cover's colour for what is made for you, a compact list for what you just played, and Spotify's plain cards between.
  // The shape is only an attribute; home.css does the rest with the sizes and colours Spotify already puts on the page.
  const SHAPES = { madeFor: 'tall', topMixes: 'tall', timeOfDay: 'tall', recent: 'list', jumpBackIn: 'list' };
  const TURNS = ['', 'tall', '', 'list'];
  function shapeRows() {
    let before = '', turn = 0;
    for (const shelf of shelves()) {
      if (shelf.dataset.tessHomeHidden !== undefined || !shelf.matches('[data-testid="component-shelf"]')) continue;
      let shape = shelf.dataset.tessRow;
      if (shape === undefined) {
        const many = shelf.querySelectorAll('[data-encore-id="card"]').length >= 5;
        shape = !many ? '' : SHAPES[shelfSource(shelf.querySelector('h2')?.textContent)] || TURNS[turn % TURNS.length];
        if (shape && shape === before) shape = '';
        if (many || shelf.querySelector('h2')) shelf.dataset.tessRow = shape;
      }
      turn++;
      before = shape;
    }
  }
  function markShelves() {
    const hidden = new Set(homeHides());
    restore.hidden = !hidden.size;
    // Spotify's own grid of what you play most and Tess's picks name the same things: one of them is enough
    const grid = document.querySelector('[data-testid="home-page"] .view-homeShortcutsGrid-shortcuts');
    shortcuts.classList.toggle('spare', !!grid && !hidden.has(shelfKey(grid)));
    for (const shelf of shelves()) {
      if (shelf.querySelector('[data-testid="component-shelf"]')) continue;
      const key = shelfKey(shelf);
      shelf.toggleAttribute('data-tess-home-hidden', hidden.has(key));
      const heading = shelf.querySelector('h2');
      let button = shelf.querySelector('.th-hide');
      if (!button) {
        button = el('<button class="th-hide" title="Hide row">Hide</button>');
        // beside Spotify's own "Show all", so it takes no line of its own
        const all = [...(heading?.closest('[data-encore-id="listRow"]')?.querySelectorAll('a') || [])].find((a) => !heading.contains(a));
        if (all) all.before(button);
        else { button.classList.add('alone'); shelf.prepend(button); }
        button.onclick = () => {
          const uris = [...shelf.querySelectorAll('[id^="card-title-spotify:"]')].map(n => bare(n.id.slice('card-title-'.length)));
          for (const link of shelf.querySelectorAll('a[href]')) {
            const match = link.getAttribute('href').match(/^\/(album|playlist|artist|track|show|episode)\/([a-zA-Z0-9]+)/);
            if (match) uris.push('spotify:' + match[1] + ':' + match[2]);
          }
          taste.hide(shelfKey(shelf), [...new Set(uris)]);
          applyHides();
          restore.focus({ preventScroll:true });
        };
      }
      button.setAttribute('aria-label', 'Hide ' + (heading?.textContent || 'this row'));
    }
    shapeRows();
  }
  function applyHides() {
    markShelves();
    for (const card of otd.querySelectorAll('.otd-song'))
      card.hidden = taste.hidden({ uri:card.dataset.uri });
    // Never let the in-place refresh retain a selected or cached hidden slot.
    items = [];
    index = turns = 0;
    shownKey = '';
    buildRing();
    pick(true);
  }
  restore.onclick = () => {
    for (const key of homeHides()) taste.unhide(key);
    applyHides();
    djButton.focus({ preventScroll:true });
  };
  onDispose(() => {
    for (const shelf of shelves()) {
      shelf.removeAttribute('data-tess-home-hidden');
      shelf.removeAttribute('data-tess-row');
      shelf.querySelector('.th-hide')?.remove();
    }
  });
  function shelfCandidates() {
    const out = [];
    shelves().forEach((shelf, shelfIndex) => {
      if (shelf.querySelector('[data-testid="component-shelf"]')) return;
      const shelfId = shelfKey(shelf);
      const source = shelfSource(shelf.querySelector('h2')?.textContent);
      shelf.querySelectorAll('[data-encore-id="card"]').forEach((card, position) => {
        const id = card.querySelector('[id^="card-title-spotify:"]')?.id;
        const uri = id && bare(id.replace('card-title-', ''));
        const img = card.querySelector('img')?.src || '';
        if (!uri || !img) return;
        out.push({
          uri, img, source, shelf:shelfId, shelfIndex, position, kind: kindOf(uri),
          title: card.querySelector('[data-encore-id="cardTitle"]')?.textContent?.trim() || '',
          subtitle: card.querySelector('[data-encore-id="cardSubtitle"]')?.textContent?.trim() || '',
          lastPlayedAt: null, addedAt: null, ownerIsSpotify: /^spotify:playlist:37i9/.test(uri), pinned: false,
        });
      });
    });
    return out;
  }
  // Spotify can leave a request unanswered for good; give up on it so the rest can still show
  const within = (ms, ask) => {
    let timer;
    return Promise.race([(async () => ask())(), new Promise((_, reject) => { timer = setTimeout(reject, ms); })]).finally(() => clearTimeout(timer));
  };
  async function apiCandidates() {
    const [recents, library] = await Promise.allSettled([
      within(8000, () => Spicetify.Platform.RecentlyPlayedAPI.getContexts()),
      within(8000, () => Spicetify.Platform.LibraryAPI.getContents({ limit: 100, offset: 0 })),
    ]);
    dialIncomplete = recents.status === 'rejected' || library.status === 'rejected';
    const out = [{ uri: DJ_URI, title: 'DJ', subtitle: 'Music and commentary picked for you', img: DJ_IMG, source: 'dj', kind: 'dj', shelfIndex: null, position: 0, lastPlayedAt: null, addedAt: null, ownerIsSpotify: true, pinned: false }];
    try {
      (recents.value || []).slice(0, 20).forEach((c, position) => {
        if (!c.uri?.startsWith('spotify:')) return;
        out.push({ uri: c.uri, title: c.name, subtitle: c.owner?.displayName || '', img: imageOf(c.images?.[0]?.url), source: 'recent', kind: kindOf(c.uri), shelfIndex: null, position, lastPlayedAt: c.timestampMs ? c.timestampMs * (c.timestampMs < 1e12 ? 1000 : 1) : null, addedAt: null, ownerIsSpotify: (c.owner?.displayName || '') === 'Spotify', pinned: false });
      });
    } catch { dialIncomplete = true; }
    try {
      (library.value?.items || []).forEach((i, position) => {
        const img = imageOf(i.images?.[0]?.url);
        if (!i.uri?.startsWith('spotify:') || !img.startsWith('http')) return;
        out.push({ uri: i.uri, title: i.name, artist: i.artists?.[0]?.name, subtitle: i.owner?.name || i.artists?.[0]?.name || '', img, source: 'library', kind: kindOf(i.uri), shelfIndex: null, position, lastPlayedAt: i.lastPlayedAt ? Date.parse(i.lastPlayedAt) : null, addedAt: i.addedAt?.isoString ? Date.parse(i.addedAt.isoString) : null, ownerIsSpotify: /spotify/i.test(i.owner?.name || ''), pinned: !!i.pinned });
      });
    } catch { dialIncomplete = true; }
    return out;
  }

  // ---------- what the dial showed and what you played from it (the picker learns from this) ----------
  // With no identity the session is memory-only. Never read a previous
  // account's cached ring, even for one paint.
  let history = [];
  const historyKey = () => window.__tessListening?.account && 'tess:dialHistory:' + window.__tessListening.account;
  const savedHistory = new WeakMap();
  const readHistory = () => history;
  const writeHistory = h => {
    history = h.slice(-400);
    const key = historyKey();
    if (key) safe(() => {
      const raw = JSON.stringify(history);
      localStorage.setItem(key, raw);
      savedHistory.set(history, { key, raw });
    });
  };
  function noteShown(list) {
    const h = readHistory();
    const day = new Date().toDateString();
    let added = 0;
    for (const it of list) if (!h.some((e) => e.uri === it.uri && new Date(e.shownAt).toDateString() === day)) {
      h.push({ uri: it.uri, shownAt: Date.now(), playedAt: null });
      added++;
    }
    if (!added) {
      const key = historyKey();
      const saved = savedHistory.get(h);
      if (key && saved && saved.key === key && safe(() => localStorage.getItem(key)) === saved.raw) return;
    }
    writeHistory(h);
  }
  function notePlayed(uri) {
    const h = readHistory();
    const last = [...h].reverse().find((e) => e.uri === uri && !e.playedAt);
    if (last) last.playedAt = Date.now(); else h.push({ uri, shownAt: Date.now(), playedAt: Date.now() });
    writeHistory(h);
  }

  let shownKey = '';
  let lastRefresh = -Infinity;
  let dialIncomplete = false;
  let dialReads = 0;
  let dialRunning = false;
  let dialAgain = false;
  // When refreshing an already-drawn ring, keep surviving items in their exact slot indices and keep the
  // currently selected item selected so the ring updates in place without a jump or reshuffle (#200).
  function mergeInPlace(prev, fresh) {
    if (!prev.length || !ring.children.length) return fresh;
    const byUri = new Map(fresh.map((it) => [it.uri, it]));
    const kept = new Array(prev.length).fill(null);
    const used = new Set();
    for (let k = 0; k < prev.length; k++) {
      const hit = byUri.get(prev[k].uri);
      if (hit) { kept[k] = hit; used.add(hit.uri); }
    }
    const sel = prev[index];
    if (sel && !kept[index] && !taste.hidden(sel)) { kept[index] = sel; used.add(sel.uri); }
    const extras = fresh.filter((it) => !used.has(it.uri));
    let ei = 0;
    const out = [];
    for (let k = 0; k < prev.length && out.length < SLOTS; k++) {
      if (kept[k]) out.push(kept[k]);
      else if (ei < extras.length) out.push(extras[ei++]);
      else if (!taste.hidden(prev[k])) out.push(prev[k]);
    }
    while (ei < extras.length && out.length < SLOTS) out.push(extras[ei++]);
    return out;
  }
  function pick(selectPlaying = false) {
    if (gone || !isHome()) return;
    const cands = [...shelfCandidates(), ...catalogue];
    showPicks(cands);
    const cur = P.data?.context?.uri;
    const ctx = { surface:'dial', currentUri:cur, dialHistory:readHistory(), limit:SLOTS };
    let picked = taste.order(cands, ctx).map(({ item, score, reason }) => ({ ...item, score, reason }));
    if (cur && !picked.some(i => i.uri === cur)) {
      const c = cands.find(x => x.uri === cur) || currentContextItem();
      if (c && !taste.hidden(c)) {
        const remove = picked.findLastIndex(i => i.uri !== DJ_URI);
        if (picked.length >= SLOTS && remove >= 0) picked.splice(remove,1);
        picked.unshift(c);
      }
    }
    const hadRing = items.length > 0 && ring.children.length > 0;
    const prevSelectedUri = hadRing ? items[index]?.uri : null;
    const nextItems = hadRing ? mergeInPlace(items, picked) : picked;
    const key = JSON.stringify(nextItems.map(i => [i.uri,i.title,i.img,i.reason]));
    if (key === shownKey && hadRing && !selectPlaying) return;
    shownKey = key;
    items = nextItems;
    buildRing();
    if (!items.length) return;
    const keep = hadRing && !selectPlaying && prevSelectedUri;
    const target = items.findIndex(i => i.uri === (keep || cur));
    select(target >= 0 ? target : keep ? index : 0, true);
  }
  // The covers from last time stand there from the first moment; Spotify's lists then change them in place. Kept per
  // account. Spotify says who is signed in late, so until then they are the last account's; signing out forgets who
  // that was, and another account replaces them as soon as it is known.
  let seededFor = '';
  const lastAccount = () => safe(() => localStorage.getItem('tess:lastAccount'), '') || '';
  const ringKey = () => window.__tessListening?.account && 'tess:dialRing:' + window.__tessListening.account;
  function keepRing() {
    const key = ringKey();
    if (key && !dialIncomplete) safe(() => localStorage.setItem('tess:lastAccount', window.__tessListening.account));
    if (key && !dialIncomplete) safe(() => localStorage.setItem(key, JSON.stringify(items.map(({ uri, title, subtitle, img, kind, source, reason }) => ({ uri, title, subtitle, img, kind, source, reason })))));
  }
  function seedRing() {
    const account = window.__tessListening?.account || lastAccount();
    const key = account && 'tess:dialRing:' + account;
    if (!key || items.length) return;
    const kept = safe(() => JSON.parse(localStorage.getItem(key)));
    if (!Array.isArray(kept)) return;
    items = kept.filter((it) => typeof it?.uri === 'string' && typeof it.img === 'string' && !taste.hidden(it)).slice(0, SLOTS);
    if (!items.length) return;
    seededFor = account;
    buildRing();
    const cur = items.findIndex((it) => it.uri === P.data?.context?.uri);
    select(cur >= 0 ? cur : 0, true);
  }
  async function refreshDial(force = false, selectPlaying = false) {
    if (items.length && !force && performance.now() - lastRefresh < 60000) return;
    if (dialRunning) { dialAgain = true; return; }
    dialRunning = true;
    lastRefresh = performance.now();
    dialReads++;
    const reader = signIns;
    try {
      const result = await apiCandidates();
      if (gone || reader !== signIns) return;
      catalogue = result;
      pick(selectPlaying);
      keepRing();
    } finally {
      dialRunning = false;
      if (dialAgain) {
        dialAgain = false;
        if (dialIncomplete || reader !== signIns) refreshDial(true);
      }
    }
  }
  function currentContextItem() {
    const ctx = P.data?.context;
    if (!ctx?.uri || !/^spotify:(playlist|album|artist|show|collection)/.test(ctx.uri)) return null;
    const m = P.data?.item?.metadata || {};
    const md = ctx.metadata || {};
    return { uri: ctx.uri, title: md.context_description || m.context_description || 'Now playing', subtitle: '', img: imageOf(md.image_url || m.image_url || ''), kind: kindOf(ctx.uri), source: 'recent', reason: 'Current selection' };
  }
  // ---------- ring ----------
  // The covers stand in a circle round a record lying flat, seen from just above its edge: the chosen one is in front
  // and full size, the far side is small and higher up. `at` is where the ring really is; it chases `turns` on a
  // spring, and only while something is moving does a frame run.
  // Estimate the width until ResizeObserver reports it, avoiding a forced layout read on the first paint (#200).
  let wheelWidth = Math.max(300, Math.min(1180, (window.innerWidth || 1280) * 0.6));
  let at = 0, speed = 0, frame = 0, last = 0;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const reach = () => Math.min(455, wheelWidth * 0.4);
  function put() {
    const n = items.length || 1, r = reach(), depth = r * 0.18;
    [...ring.children].forEach((c, i) => {
      const a = ((i - at) / n) * Math.PI * 2, z = Math.cos(a), near = (z + 1) / 2;
      c.style.transform = `translate(${(Math.sin(a) * r).toFixed(1)}px, ${(z * depth).toFixed(1)}px) scale(${(0.4 + 0.6 * near ** 1.7).toFixed(3)})`;
      // the front half passes over the record, the far half behind it
      const layer = String(z > -0.15 ? 20 + Math.round(z * 50) : 1 + Math.round((z + 1) * 8));
      if (c.style.zIndex !== layer) c.style.zIndex = layer;
    });
  }
  function turnFrame(now) {
    const dt = Math.min(0.032, (now - last) / 1000 || 0.016);
    last = now;
    speed += ((turns - at) * 120 - speed * 19) * dt;
    at += speed * dt;
    if (gone || !dial.isConnected || (Math.abs(turns - at) + Math.abs(speed) < 0.002)) { frame = 0; speed = 0; at = turns; if (!gone) put(); return; }
    put();
    frame = requestAnimationFrame(turnFrame);
  }
  function moveRing(instant) {
    if (instant || calm.matches) { cancelAnimationFrame(frame); frame = 0; speed = 0; at = turns; put(); return; }
    if (!frame) { last = performance.now(); frame = requestAnimationFrame(turnFrame); }
  }
  onDispose(() => cancelAnimationFrame(frame));
  let lastCover;
  function syncCoverNode(c, it, i) {
    const img = c.querySelector('img');
    if (img.getAttribute('src') !== it.img) {
      c.classList.remove('noart');
      img.onerror = () => c.classList.add('noart');
      img.src = it.img;
    }
    if (c.title !== it.title) c.title = it.title;
    if (c.dataset.uri !== it.uri) c.dataset.uri = it.uri;
    if (c.dataset.name !== it.title) c.dataset.name = it.title;
    if (c.getAttribute('aria-label') !== it.title) c.setAttribute('aria-label', it.title);
    c.classList.toggle('round', it.kind === 'artist');
    // the front cover opens; any other comes to the front; a double click plays
    c.onclick = (e) => {
      if (dragged) return;
      // the ring turns under the pointer, so a quick second click can land on another cover: that is not a double click
      const twice = e.detail > 1 && lastCover === c;
      lastCover = c;
      if (twice) play(items[i]);
      else if (i === index) open(items[i]);
      else turnTo(i);
    };
  }
  function buildRing() {
    dial.hidden = !items.length;
    // Reuse existing cover nodes in place so an in-place refresh never recreates or flashes surviving slots (#200).
    while (ring.children.length > items.length) ring.lastElementChild.remove();
    items.forEach((it, i) => {
      let c = ring.children[i];
      if (!c) {
        c = el('<button class="td-cover" tabindex="-1"><img alt="" draggable="false"></button>');
        ring.appendChild(c);
      }
      syncCoverNode(c, it, i);
    });
    layoutRing();
  }
  const layoutRing = () => { if (!frame) put(); };
  function select(i, instant) {
    const n = items.length;
    if (!n) return;
    index = ((i % n) + n) % n;
    // "shown" means seen: only the selected item and its two neighbours by the marker count, not all twelve (#13)
    if (dial.isConnected && !document.hidden) noteShown([items[(index + n - 1) % n], items[index], items[(index + 1) % n]].filter(Boolean));
    if (instant) turns = index;
    if (!drag) moveRing(instant);
    // the DJ's picture can be shown but not read, so the light comes from the nearest cover that can
    if (instant) window.__tess?.restLight?.([...items.slice(index), ...items].find((o) => o.img && o.kind !== 'dj')?.img);
    [...ring.children].forEach((c, k) => c.classList.toggle('on', k === index));
    const it = items[index];
    dial.querySelector('.td-title').textContent = it.title;
    dial.querySelector('.td-sub').textContent = [it.reason || reasonFor(it), it.subtitle].filter(Boolean).join(' · ');
    const live = isCurrent(it);
    const song = P.data?.item;
    const songArt = imageOf(song?.metadata?.image_xlarge_url || song?.metadata?.image_large_url || song?.metadata?.image_url || '');
    dial.querySelector('.td-record i').style.backgroundImage = `url("${live && songArt ? songArt : it.img}")`;
    dial.classList.toggle('live', live);
    if (live && song) {
      dial.querySelector('.td-sub').textContent = `${isPlaying() ? 'Playing now' : 'Paused'} · ${song.name || song.metadata?.title || ''} · ${song.metadata?.artist_name || ''}`;
    }
    const playingIt = isPlayingNow(it);
    dial.querySelector('.td-play span').textContent = playingIt ? 'Pause' : 'Play';
    // the icon matches the word: two bars while it plays, a triangle otherwise
    dial.querySelector('.td-play path').setAttribute('d', playingIt ? 'M1.5 1.5h3v11h-3zM7.5 1.5h3v11h-3z' : 'M1 1.5l9.5 5.5L1 12.5z');
  }
  const reasonFor = (it) => ({ dj: 'Your DJ', timeOfDay: 'For right now', madeFor: 'Made for you', jumpBackIn: 'Jump back in', topMixes: 'One of your top mixes', recent: 'Played recently', library: 'From your library' }[it.source] || 'For you');
  const isCurrent = (it) => !!it && P.data?.context?.uri === it.uri;
  const isPlayingNow = (it) => isPlaying() && isCurrent(it);
  // The window belongs to the song. Turning the ring only tints the Dial's own patch, once it rests on something,
  // and the tint goes when the browsing stops. With no song at all, the chosen cover lights the window instead.
  const glow = dial.querySelector('.td-glow');
  let lightTimer = 0, glowTimer = 0, browsed = '';
  const unglow = () => { browsed = ''; clearTimeout(glowTimer); glow.classList.remove('on'); };
  const lightDial = () => {
    clearTimeout(lightTimer);
    clearTimeout(glowTimer);
    lightTimer = setTimeout(() => {
      const it = items[index];
      if (gone || !isHome() || !it) return;
      const art = it.kind === 'dj' ? '' : it.img; // the DJ's picture can be shown but not read
      if (!P.data?.item) { unglow(); if (art) window.__tess?.restLight?.(art); return; }
      if (!art || isCurrent(it)) { unglow(); return; }
      browsed = art;
      window.__tess?.tintOf?.(art).then(c => {
        if (gone || browsed !== art) return;
        if (!c) return unglow(); // the last cover's patch must not outstay it
        glow.style.backgroundColor = c;
        glow.classList.add('on');
        clearTimeout(glowTimer);
        glowTimer = setTimeout(unglow, 4000);
      });
    }, 320);
  };
  onDispose(() => { clearTimeout(lightTimer); clearTimeout(glowTimer); });
  function step(d) { turns += d; select(index + d); lightDial(); }
  function turnTo(i) {
    const n = items.length;
    let d = i - index;
    if (d > n / 2) d -= n;
    if (d < -n / 2) d += n;
    step(d);
  }
  function play(it) {
    if (!it) return;
    dj?.stop();
    if (isCurrent(it)) P.togglePlay();
    else window.TessLink.player.playUri(it.uri).then(ok => {
      if (gone || !ok || lastNotedContext === it.uri) return;
      notePlayed(it.uri);
      lastNotedContext = it.uri;
    });
    dial.classList.add('pulse');
    setTimeout(() => dial.classList.remove('pulse'), 500);
    setTimeout(() => select(index), 600);
  }
  dial.querySelector('.td-play').onclick = () => play(items[index]);
  const open = (it) => { if (it) Spicetify.Platform.History.push(pathOf(it.uri)); };
  dial.querySelector('.td-open').onclick = () => open(items[index]);

  // A sideways swipe turns the ring; scrolling up and down belongs to the page.
  let acc = 0, lastWheel = 0;
  wheel.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    const now = performance.now();
    if (now - lastWheel > 250) acc = 0;
    lastWheel = now;
    acc += e.deltaX;
    while (Math.abs(acc) >= 60) { step(Math.sign(acc)); acc -= Math.sign(acc) * 60; }
  }, { passive: false });
  // Drag: the ring stays under the pointer, names what comes to the front, and settles on it when let go.
  let drag = null, dragged = false;
  wheel.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !items.length) return;
    dragged = false;
    drag = { x: e.clientX, from: at };
  });
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  onDispose(() => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp); });
  function onMove(e) {
    if (!drag || !items.length) return;
    const moved = e.clientX - drag.x;
    if (!dragged && Math.abs(moved) < 6) return;
    if (!dragged) { dragged = true; cancelAnimationFrame(frame); frame = 0; speed = 0; }
    at = drag.from - moved / (reach() * 0.42);
    put();
    if (Math.round(at) !== turns) { turns = Math.round(at); select(turns); lightDial(); }
  }
  function onUp() {
    if (!drag) return;
    drag = null;
    if (dragged) moveRing();
  }
  dial.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
    else if (e.target === dial && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); play(items[index]); }
  });

  // ---------- on this day ----------
  // Songs you saved to Liked Songs on today's date in earlier years (or, failing that, within a few days of it).
  // Avoid Intl.DateTimeFormat's ~45 ms first-call ICU startup cost in fillOnThisDay (#200).
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtSavedDate = (iso) => { const d = new Date(iso); return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`; };
  const otd = el(`<section id="tess-otd" hidden><div class="otd-head"><h2></h2><small></small></div><div class="otd-row"></div></section>`);
  onDispose(() => otd.remove());
  let otdDay = '';
  let otdDone = false;
  let otdReads = 0;
  let savedUris;
  async function fillOnThisDay() {
    const today = new Date();
    if (otdDay === today.toDateString()) return;
    otdDay = today.toDateString();
    const run = ++otdReads;
    const reader = signIns;
    const superseded = () => gone || reader !== signIns || run !== otdReads;
    let all = [];
    try {
      for (let off = 0; off < 20000; off += 500) {
        if (superseded()) return;
        const r = await within(8000, () => Spicetify.Platform.LibraryAPI.getTracks({ limit: 500, offset: off }));
        if (superseded()) return;
        all = all.concat(r.items || []);
        if (!r.items || r.items.length < 500) break;
      }
    } catch {
      if (!superseded()) { otdDay = ''; otdDone = false; }
      return; // try again next time instead of hiding it until tomorrow
    }
    if (superseded()) return;
    const saves = new Set(all.map(t => t.uri));
    // Initial contents are evidence of a save, not evidence it happened
    // today. Only record a new action after a successful previous read.
    if (savedUris) {
      // A bulk import is covered by the added dates. Avoid a synchronous
      // storage write for every song in a large collection.
      const changed = [];
      for (const uri of saves) if (!savedUris.has(uri)) changed.push({ type:'save', uri });
      if (all.length < 20000) for (const uri of savedUris) if (!saves.has(uri)) changed.push({ type:'unsave', uri });
      if (changed.length <= 8) changed.forEach(e => taste.feedback(e));
    }
    savedUris = saves;
    savedSongs = all.slice(0, 100).map(t => ({
      uri:t.uri, kind:'track', title:t.name, artist:t.artists?.[0]?.name, img:imageOf(t.album?.images?.[0]?.url || t.album?.coverArt?.sources?.[0]?.url),
      album:t.album?.uri, source:'library', addedAt:Date.parse(t.addedAt),
    }));
    showDj();
    if (isHome()) showPicks([...shelfCandidates(), ...catalogue]);
    const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const gap = (t) => { const a = new Date(t.addedAt); return Math.abs(dayStart(new Date(today.getFullYear(), a.getMonth(), a.getDate())) - dayStart(today)) / 864e5; };
    const past = all.filter((t) => t.addedAt && new Date(t.addedAt).getFullYear() < today.getFullYear());
    let picks = past.filter((t) => gap(t) === 0);
    let title = 'On this day';
    if (!picks.length) { picks = past.filter((t) => gap(t) <= 3); title = 'This week, years ago'; }
    if (!picks.length) { picks = past.filter((t) => gap(t) <= 7); title = 'Around now, years ago'; }
    if (!picks.length) { otd.hidden = true; otdDone = true; return; }
    picks.sort((a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt));
    const years = [...new Set(picks.map((t) => today.getFullYear() - new Date(t.addedAt).getFullYear()))];
    otd.querySelector('h2').textContent = title;
    otd.querySelector('small').textContent = `Songs you saved ${years.map((y) => (y === 1 ? 'a year' : `${y} years`)).join(', ')} ago`;
    const row = otd.querySelector('.otd-row');
    row.replaceChildren(...picks.slice(0, 12).map((t) => {
      const c = el('<button class="otd-song"><span class="otd-art"><img alt=""></span><b></b><small></small><em></em></button>');
      c.querySelector('img').src = imageOf(t.album?.images?.[0]?.url || t.album?.coverArt?.sources?.[0]?.url || '');
      c.querySelector('b').textContent = t.name;
      c.dataset.uri = t.uri;
      c.hidden = taste.hidden(t);
      c.dataset.name = t.name;
      c.querySelector('small').textContent = (t.artists || []).map((a) => a.name).join(', ');
      c.querySelector('em').textContent = fmtSavedDate(t.addedAt);
      c.onclick = () => {
        dj?.stop();
        // play it inside Liked Songs so the music carries on from there
        Spicetify.Platform.PlayerAPI.play({ uri: 'spotify:collection:tracks' }, {}, { skipTo: { uri: t.uri } }).catch(() => Spicetify.Player.playUri(t.uri));
      };
      return c;
    }));
    otd.hidden = false;
    otdDone = true;
  }

  // ---------- placement ----------
  // Spotify's pinned filter row, once per page: the block that holds the filters, beside the one that holds the shelves.
  // Found by where it stands. Asking which one is sticky made the browser lay the half-built page out twice.
  function markPinned(content) {
    if (document.querySelector('.tess-home-sticky')) return;
    let row = document.querySelector('#main-view [data-encore-id="chip"]');
    while (row?.parentElement && !row.parentElement.contains(content)) row = row.parentElement;
    if (row && !row.contains(content) && !content.contains(row)) row.classList.add('tess-home-sticky');
  }
  function render() {
    if (gone || window.__tessHome !== self) return;
    // clear anything a stale copy of this script left behind
    document.querySelectorAll('#tess-home-masthead, #tess-dial, #tess-dj, #tess-otd, #tess-home-picks').forEach((n) => { if (![masthead, dial, djCard, otd, shortcuts].includes(n)) n.remove(); });
    html.classList.toggle('tess-home', isHome());
    if (!isHome()) return;
    const page = document.querySelector('[data-testid="home-page"]');
    if (!page) return;
    masthead.querySelector('.thm-title').textContent = firstName ? `${greeting()}, ${firstName}` : greeting();
    const content = page.querySelector('.main-home-content') || page.querySelector('.view-homeShortcutsGrid-shortcuts')?.parentElement;
    if (content) markPinned(content);
    if (dial.isConnected && djCard.isConnected && masthead.isConnected && otd.isConnected && shortcuts.isConnected) return;
    markShelves();
    showCurrent();
    showDj();
    if (content && (content.firstElementChild !== masthead || masthead.nextElementSibling !== dial || dial.nextElementSibling !== djCard || djCard.nextElementSibling !== shortcuts)) {
      content.prepend(masthead, dial, djCard, shortcuts); // the greeting scrolls away with the page; only the filters stay
      if (items.length && !ring.children.length) { buildRing(); const at = items.findIndex((i) => i.uri === P.data?.context?.uri); select(at >= 0 ? at : 0, true); }
      else if (items.length) layoutRing();
    }
    if (content && !otd.isConnected) (page.querySelector('.view-homeShortcutsGrid-shortcuts') || shortcuts).after(otd);
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200));
    idle(() => { if (!gone && isHome()) { if (catalogue.length) pick(); refreshDial(); } }, { timeout: 800 });
    idle(() => gone || fillOnThisDay(), { timeout: 2000 });
  }
  let libRefreshQueued = false, libRefreshForce = false, libOtdDirty = false;
  const scheduleLibRefresh = (force, otd) => {
    if (gone || !isHome()) return;
    if (document.hidden) { homeDirty = true; libRefreshForce = libRefreshForce || !!force; libOtdDirty = libOtdDirty || !!otd; return; }
    libRefreshForce = libRefreshForce || !!force;
    libOtdDirty = libOtdDirty || !!otd;
    if (libRefreshQueued) return;
    libRefreshQueued = true;
    const run = () => {
      libRefreshQueued = false;
      if (gone || !isHome() || document.hidden) return;
      const forceNow = libRefreshForce, otdNow = libOtdDirty;
      libRefreshForce = false; libOtdDirty = false;
      refreshDial(forceNow || dialIncomplete);
      if (otdNow) { otdDay = ''; otdDone = false; }
      if (!otdDone) fillOnThisDay();
    };
    if (libRefreshForce) requestAnimationFrame(run);
    else {
      const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200));
      idle(run, { timeout: 800 });
    }
  };
  const retryReads = () => {
    if (gone || !isHome()) return;
    if (dialIncomplete || dialRunning) scheduleLibRefresh(dialIncomplete, false);
    if (!otdDone) {
      const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200));
      idle(() => gone || fillOnThisDay(), { timeout: 2000 });
    }
  };
  window.addEventListener('tess:library', retryReads);
  onDispose(() => window.removeEventListener('tess:library', retryReads));
  // A library change (save, remove, follow, playlist made/renamed) updates Home's Dial and On this day when visible;
  // while hidden it waits and catches up on show.
  let homeDirty = false;
  const onLibraryChange = () => {
    if (gone || !isHome()) return;
    if (document.hidden) { homeDirty = true; return; }
    scheduleLibRefresh(true, true);
  };
  window.addEventListener('tess:library-change', onLibraryChange);
  onDispose(() => window.removeEventListener('tess:library-change', onLibraryChange));
  const onHomeVisible = () => {
    if (gone || document.hidden || !isHome()) return;
    showCurrent();
    if (homeDirty) showPicks([...shelfCandidates(), ...catalogue]);
    if (homeDirty) { homeDirty = false; scheduleLibRefresh(true, true); }
    render();
  };
  document.addEventListener('visibilitychange', onHomeVisible);
  onDispose(() => document.removeEventListener('visibilitychange', onHomeVisible));
  window.addEventListener('online', onHomeVisible);
  onDispose(() => window.removeEventListener('online', onHomeVisible));
  self.debug = { reads: () => ({ dial: dialReads && !dialRunning ? (dialIncomplete ? 'incomplete' : 'done') : 'pending', otd: otdDone ? 'done' : (otdReads ? 'incomplete' : 'pending'), dialReads, otdReads }) };
  let turningFor;
  const onSong = () => {
    if (!isHome()) return;
    if (document.hidden) { homeDirty = true; return; }
    showCurrent();
    showDj();
    turnDjRecord();
    const playing = isPlaying() && P.data?.item?.uri;
    if (playing && playing !== turningFor) dial.classList.toggle('new-song');
    turningFor = playing;
    if (shortcuts.isConnected) {
      const cover = coverKey(currentCard.querySelector('img').src);
      if ([...shortcuts.querySelectorAll('.th-choice .th-pick')].some(card =>
        card.dataset.uri === P.data?.item?.uri || coverKey(card.querySelector('img').src) === cover))
        showPicks([...shelfCandidates(), ...catalogue]);
    }
    if (!dial.isConnected || !items.length) return;
    const cur = P.data?.context?.uri;
    const at = items.findIndex((i) => i.uri === cur);
    if (at >= 0) { if (at !== index && !drag) turnTo(at); else select(index); return; }
    // started from somewhere else (sidebar, search, a page): bring it onto the ring now and select it
    if (cur) { lastRefresh = -Infinity; shownKey = ''; refreshDial(true, true); } else select(index);
  };
  // A play counts wherever it starts (sidebar, search, an album page), not only from the ring, and the ring is
  // worked out afresh on the next visit to Home instead of showing the one chosen before that play (#13).
  let lastNotedContext = P.data?.context?.uri || null;
  const onContext = () => {
    const cur = P.data?.context?.uri;
    if (!cur || cur === lastNotedContext || !/^spotify:(playlist|album|artist|show|station|collection|user:[^:]+:collection)/.test(cur)) return;
    lastNotedContext = cur;
    notePlayed(cur);
    lastRefresh = -Infinity;
  };
  P.addEventListener('songchange', onContext);
  onDispose(() => P.removeEventListener('songchange', onContext));
  P.addEventListener('songchange', onSong);
  P.addEventListener('onplaypause', onSong);
  const onMissedSong = () => { onContext(); onSong(); };
  window.addEventListener('tess:song', onMissedSong);
  onDispose(() => window.removeEventListener('tess:song', onMissedSong));
  onDispose(() => { P.removeEventListener('songchange', onSong); P.removeEventListener('onplaypause', onSong); html.classList.remove('tess-home'); });
  const ro = new ResizeObserver(([e]) => {
    const w = e?.contentRect?.width;
    if (w && Math.abs(w - wheelWidth) > 0.5) { wheelWidth = w; layoutRing(); }
  });
  ro.observe(wheel);
  onDispose(() => ro.disconnect());
  // the record only spins while you can see it: scrolled away, every frame of it was still drawn
  const seen = new IntersectionObserver((list) => list.forEach(e => e.target.classList.toggle('offscreen', !e.isIntersecting)), { root: document });
  seen.observe(dial);
  seen.observe(djCard);
  onDispose(() => seen.disconnect());
  // Place the Dial in the exact same frame Spotify mounts Home (synchronously in the MutationObserver microtask
  // before paint, instead of deferring a frame or missing a late-mounted #main-view) (#200).
  let watchedTarget = null;
  const mo = new MutationObserver(records => {
    if (gone || !isHome()) return;
    const mv = document.getElementById('main-view');
    if (mv && watchedTarget !== mv) {
      mo.disconnect();
      watchedTarget = mv;
      mo.observe(mv, { childList: true, subtree: true });
    }
    if (dial.isConnected && djCard.isConnected && masthead.isConnected && shortcuts.isConnected) {
      // Spotify streams rows after first paint and can replace just one
      // heading. Ignore changes in the player and in our own controls.
      if (records.some(r => [...r.addedNodes, ...r.removedNodes].some(n => n.nodeType === 1 &&
          (n.matches(shelfSelector + ', h2, .th-hide') || n.querySelector(shelfSelector))))) {
        markShelves();
      }
      return;
    }
    if (document.querySelector('[data-testid="home-page"]')) render();
  });
  const watchMain = () => {
    const target = document.getElementById('main-view') || document.body || document.documentElement;
    if (target) { watchedTarget = target; mo.observe(target, { childList: true, subtree: true }); }
  };
  let offStore, heard = false;
  function accountChanged(event) {
    offStore?.();
    dj?.stop();
    const owner = window.__tessListening;
    // The first sign-in heard of is the one Spotify started with, so what Home has read is that account's.
    const first = !heard && !!owner;
    heard ||= !!event;
    if (event && !first) signIns++;
    const key = historyKey();
    const stored = key && safe(() => JSON.parse(localStorage.getItem(key)));
    history = Array.isArray(stored) ? stored.filter(x => x && typeof x.uri === 'string').slice(-400) : [];
    offStore = owner?.store?.subscribe?.(({ type }) => {
      if (gone || owner !== window.__tessListening) return;
      if (type === 'erase') {
        dj?.stop();
        history = [];
        if (key) safe(() => localStorage.removeItem(key));
        safe(() => localStorage.removeItem(ringKey()));
        queueMicrotask(() => { if (!gone && owner === window.__tessListening) applyHides(); });
      } else if (type === 'load' && dialSettled() && isHome() && !document.hidden) pick();
    });
    if (!event) return;
    if (!owner) safe(() => localStorage.removeItem('tess:lastAccount'));
    // the covers shown so far were someone else's
    if (seededFor && seededFor !== owner?.account) { seededFor = ''; items = []; shownKey = ''; buildRing(); }
    if (first) {
      seedRing();
      if (dialSettled()) applyHides();
      else {
        markShelves();
        for (const card of otd.querySelectorAll('.otd-song')) card.hidden = taste.hidden({ uri:card.dataset.uri });
      }
      return;
    }
    if (isHome()) showCurrent();
    lastNotedContext = P.data?.context?.uri || null;
    lastRefresh = -Infinity;
    catalogue = [];
    savedSongs = [];
    savedUris = null;
    lastPicks = otdDay = '';
    otd.hidden = true;
    otdDone = false;
    shortcuts.querySelectorAll('.th-choice').forEach(button => button.remove());
    // another account: its own name and ring, never the last one's
    firstName = '';
    safe(() => localStorage.removeItem('tess:firstName'));
    learnName();
    items = [];
    shownKey = '';
    buildRing();
    seedRing();
    applyHides();
    scheduleLibRefresh(true, true);
  }
  accountChanged();
  seedRing();
  window.addEventListener('tess:listening-ready', accountChanged);
  onDispose(() => { offStore?.(); window.removeEventListener('tess:listening-ready', accountChanged); });
  watchMain();
  onDispose(() => mo.disconnect());
  const unlisten = Spicetify.Platform.History.listen(() => { requestAnimationFrame(render); setTimeout(render, 400); });
  onDispose(() => typeof unlisten === 'function' && unlisten());
  const beat = setInterval(() => { if (!document.hidden && isHome()) render(); }, 30000);
  onDispose(() => clearInterval(beat));
  render();
  learnName();
})();
