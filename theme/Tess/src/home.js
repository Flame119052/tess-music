// Tess Music — Home.
// A dated greeting, then The Dial: a ring of twelve things to play (your DJ, Made For mixes, the time-of-day
// shelf, Jump back in, top mixes, recents), chosen and ordered by TessDialPick (dial-pick.js). Turn the ring by
// scrolling, dragging or the arrow keys; whatever sits under the marker drops onto the record in the middle.
// Spotify's own shelves follow below, restyled in home.css. Everything plays and opens through Spotify.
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
  const isPlaying = () => !!safe(() => P.isPlaying(), false);
  const html = document.documentElement;
  const route = () => Spicetify.Platform.History.location?.pathname || '';
  const isHome = () => route() === '/' || route() === '/home';
  const el = (h) => { const t = document.createElement('template'); t.innerHTML = h.trim(); return t.content.firstElementChild; };
  const pathOf = (uri) => {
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
    } catch { firstName = ''; }
    if (!gone) render();
  }
  const greeting = () => {
    const h = new Date().getHours();
    return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  };
  const masthead = el('<header id="tess-home-masthead" class="contentSpacing"><h1 class="thm-title"></h1></header>');

  // ---------- the dial ----------
  const dial = el(`
    <section id="tess-dial" class="tess-home-enter" aria-label="Pick something to play" tabindex="0">
      <canvas class="td-bg" width="96" height="54"></canvas><canvas class="td-bg" width="96" height="54"></canvas>
      <div class="td-label">
        <b class="td-title"></b>
        <span class="td-sub"></span>
        <div class="td-actions">
          <button class="td-play"><svg width="12" height="14" viewBox="0 0 12 14" fill="currentColor"><path d="M1 1.5l9.5 5.5L1 12.5z"/></svg><span>Play</span></button>
          <button class="td-open">Open</button>
        </div>
        <div class="td-hint">Scroll, drag or use ← → to turn</div>
      </div>
      <div class="td-wheel">
        <div class="td-ring"></div>
        <div class="td-record"><i></i></div>
        <div class="td-marker"></div>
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
  function shelfCandidates() {
    const out = [];
    document.querySelectorAll('[data-testid="home-page"] [data-testid="component-shelf"]').forEach((shelf, shelfIndex) => {
      const source = shelfSource(shelf.querySelector('h2')?.textContent);
      shelf.querySelectorAll('[data-encore-id="card"]').forEach((card, position) => {
        const uri = card.querySelector('[id^="card-title-spotify:"]')?.id.replace('card-title-', '');
        const img = card.querySelector('img')?.src || '';
        if (!uri || !img) return;
        out.push({
          uri, img, source, shelfIndex, position, kind: kindOf(uri),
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
        out.push({ uri: i.uri, title: i.name, subtitle: i.owner?.name || i.artists?.[0]?.name || '', img, source: 'library', kind: kindOf(i.uri), shelfIndex: null, position, lastPlayedAt: i.lastPlayedAt ? Date.parse(i.lastPlayedAt) : null, addedAt: i.addedAt?.isoString ? Date.parse(i.addedAt.isoString) : null, ownerIsSpotify: /spotify/i.test(i.owner?.name || ''), pinned: !!i.pinned });
      });
    } catch { dialIncomplete = true; }
    return out;
  }

  // ---------- what the dial showed and what you played from it (the picker learns from this) ----------
  const HISTORY_KEY = 'tess:dialHistory';
  const readHistory = () => { try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch { return []; } };
  const writeHistory = (h) => { try { localStorage.setItem(HISTORY_KEY, JSON.stringify(h.slice(-400))); } catch {} };
  function noteShown(list) {
    const h = readHistory();
    const day = new Date().toDateString();
    for (const it of list) if (!h.some((e) => e.uri === it.uri && new Date(e.shownAt).toDateString() === day)) h.push({ uri: it.uri, shownAt: Date.now(), playedAt: null });
    writeHistory(h);
  }
  function notePlayed(uri) {
    const h = readHistory();
    const last = [...h].reverse().find((e) => e.uri === uri && !e.playedAt);
    if (last) last.playedAt = Date.now(); else h.push({ uri, shownAt: Date.now(), playedAt: Date.now() });
    writeHistory(h);
  }

  // Fallback order until dial-pick.js is present: DJ, time-of-day, Made For, Jump back in, top mixes, recents.
  function simplePick(cands) {
    const rank = { dj: 0, timeOfDay: 1, madeFor: 2, jumpBackIn: 3, topMixes: 4, recent: 5, other: 6, library: 7 };
    const seen = new Set();
    return cands.filter((c) => !seen.has(c.uri) && seen.add(c.uri))
      .sort((a, b) => (rank[a.source] - rank[b.source]) || (a.position - b.position)).slice(0, SLOTS);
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
    if (sel && !kept[index]) { kept[index] = sel; used.add(sel.uri); }
    const extras = fresh.filter((it) => !used.has(it.uri));
    let ei = 0;
    const out = [];
    for (let k = 0; k < prev.length && out.length < SLOTS; k++) {
      if (kept[k]) out.push(kept[k]);
      else if (ei < extras.length) out.push(extras[ei++]);
      else out.push(prev[k]);
    }
    while (ei < extras.length && out.length < SLOTS) out.push(extras[ei++]);
    return out;
  }
  async function refreshDial(force = false, selectPlaying = false) {
    // the ring is chosen at most once a minute (and when home first loads), so it never shuffles under your hand
    if (items.length && !force && performance.now() - lastRefresh < 60000) return;
    if (dialRunning) { dialAgain = true; return; }
    dialRunning = true;
    lastRefresh = performance.now();
    dialReads++;
    try {
      const cands = [...shelfCandidates(), ...(await apiCandidates())];
      if (gone) return;
      if (cands.length < 4) return;
      const ctx = { now: Date.now(), currentUri: P.data?.context?.uri || null, dialHistory: readHistory(), slots: SLOTS };
      let picked;
      try { picked = window.TessDialPick ? window.TessDialPick.pickDialItems(cands, ctx) : simplePick(cands); } catch { picked = simplePick(cands); }
      // whatever is playing right now sits on the ring and is the one selected
      const cur = P.data?.context?.uri;
      if (cur && !picked.some((i) => i.uri === cur)) {
        const c = cands.find((x) => x.uri === cur) || currentContextItem();
        if (c) picked = [c, ...picked.slice(0, SLOTS - 1)];
      }
      const hadRing = items.length > 0 && ring.children.length > 0;
      const prevSelectedUri = hadRing ? items[index]?.uri : null;
      const nextItems = hadRing ? mergeInPlace(items, picked) : picked;
      const key = nextItems.map((i) => i.uri).join();
      if (key === shownKey && hadRing) return;
      shownKey = key;
      items = nextItems;
      try { localStorage.setItem('tess:dialItems', JSON.stringify(items.map(({ uri, title, subtitle, img, kind, source, reason }) => ({ uri, title, subtitle, img, kind, source, reason })))); } catch {}
      buildRing();
      let target = 0;
      if (hadRing && !selectPlaying && prevSelectedUri) {
        const keptAt = items.findIndex((i) => i.uri === prevSelectedUri);
        target = keptAt >= 0 ? keptAt : index;
      } else {
        const playingAt = items.findIndex((i) => i.uri === cur);
        target = playingAt >= 0 ? playingAt : 0;
      }
      select(target, true);
    } finally {
      dialRunning = false;
      if (dialAgain) {
        dialAgain = false;
        if (dialIncomplete) refreshDial(true);
      }
    }
  }
  function currentContextItem() {
    const ctx = P.data?.context;
    if (!ctx?.uri || !/^spotify:(playlist|album|artist|show|collection)/.test(ctx.uri)) return null;
    const m = P.data?.item?.metadata || {};
    const md = ctx.metadata || {};
    return { uri: ctx.uri, title: md.context_description || m.context_description || 'Now playing', subtitle: '', img: imageOf(md.image_url || m.image_url || ''), kind: kindOf(ctx.uri), source: 'recent', reason: 'Playing now' };
  }
  // the ring from last time, shown immediately while the fresh one is worked out
  try {
    const saved = JSON.parse(localStorage.getItem('tess:dialItems') || '[]');
    if (saved.length >= 4) { items = saved; shownKey = saved.map((i) => i.uri).join(); }
  } catch {}

  // ---------- ring ----------
  // Match home.css (`width: clamp(300px, 30vw, 400px)`) until ResizeObserver reports the exact width,
  // avoiding a forced synchronous layout read (`wheel.clientWidth`) on the first paint (#200).
  let wheelWidth = Math.max(300, Math.min(400, (window.innerWidth || 1280) * 0.3));
  const R = () => wheelWidth * 0.41;
  function syncCoverNode(c, it, i) {
    const img = c.querySelector('img');
    if (img.getAttribute('src') !== it.img) img.src = it.img;
    if (c.title !== it.title) c.title = it.title;
    if (c.dataset.uri !== it.uri) c.dataset.uri = it.uri;
    if (c.dataset.name !== it.title) c.dataset.name = it.title;
    if (c.getAttribute('aria-label') !== it.title) c.setAttribute('aria-label', it.title);
    c.classList.toggle('round', it.kind === 'artist');
    c.onclick = () => turnTo(i);
    c.ondblclick = () => play(items[i]);
  }
  function buildRing() {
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
  function layoutRing() {
    const n = items.length || 1;
    const r = R();
    [...ring.children].forEach((c, i) => {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      c.style.setProperty('--x', (Math.cos(a) * r).toFixed(1) + 'px');
      c.style.setProperty('--y', (Math.sin(a) * r).toFixed(1) + 'px');
    });
    ring.style.setProperty('--turn', (-turns * 360 / n) + 'deg');
  }
  function select(i, instant) {
    const n = items.length;
    if (!n) return;
    index = ((i % n) + n) % n;
    // "shown" means seen: only the selected item and its two neighbours by the marker count, not all twelve (#13)
    if (dial.isConnected && !document.hidden) noteShown([items[(index + n - 1) % n], items[index], items[(index + 1) % n]].filter(Boolean));
    if (instant) { turns = index; ring.classList.add('instant'); requestAnimationFrame(() => ring.classList.remove('instant')); }
    ring.style.setProperty('--turn', (-turns * 360 / n) + 'deg');
    [...ring.children].forEach((c, k) => c.classList.toggle('on', k === index));
    const it = items[index];
    dial.querySelector('.td-title').textContent = it.title;
    dial.querySelector('.td-sub').textContent = [it.reason || reasonFor(it), it.subtitle].filter(Boolean).join(' · ');
    const live = isCurrent(it);
    const song = P.data?.item;
    const songArt = imageOf(song?.metadata?.image_large_url || song?.metadata?.image_url || '');
    dial.querySelector('.td-record i').style.backgroundImage = `url("${live && songArt ? songArt : it.img}")`;
    dial.classList.toggle('live', live);
    if (live && song) {
      dial.querySelector('.td-sub').textContent = `${isPlaying() ? 'Playing now' : 'Paused'} · ${song.name || song.metadata?.title || ''} · ${song.metadata?.artist_name || ''}`;
    }
    const playingIt = isPlayingNow(it);
    dial.querySelector('.td-play span').textContent = playingIt ? 'Pause' : 'Play';
    // the icon matches the word: two bars while it plays, a triangle otherwise
    dial.querySelector('.td-play path').setAttribute('d', playingIt ? 'M1.5 1.5h3v11h-3zM7.5 1.5h3v11h-3z' : 'M1 1.5l9.5 5.5L1 12.5z');
    if (instant) {
      const idle = window.requestIdleCallback || ((f) => setTimeout(f, 16));
      idle(() => { if (!gone && items[index]?.img === it.img) loadPalette(it.img); }, { timeout: 300 });
    } else {
      loadPalette(it.img);
    }
  }
  const reasonFor = (it) => ({ dj: 'Your DJ', timeOfDay: 'For right now', madeFor: 'Made for you', jumpBackIn: 'Jump back in', topMixes: 'One of your top mixes', recent: 'Played recently', library: 'From your library' }[it.source] || 'For you');
  const isCurrent = (it) => !!it && P.data?.context?.uri === it.uri;
  const isPlayingNow = (it) => isPlaying() && isCurrent(it);
  function step(d) { turns += d; select(index + d); }
  function turnTo(i) {
    const n = items.length;
    let d = i - index;
    if (d > n / 2) d -= n;
    if (d < -n / 2) d += n;
    step(d);
  }
  function play(it) {
    if (!it) return;
    if (isPlayingNow(it)) { P.togglePlay(); } else { Spicetify.Player.playUri(it.uri); notePlayed(it.uri); lastNotedContext = it.uri; }
    dial.classList.add('pulse');
    setTimeout(() => dial.classList.remove('pulse'), 500);
    setTimeout(() => select(index), 600);
  }
  dial.querySelector('.td-play').onclick = () => play(items[index]);
  dial.querySelector('.td-open').onclick = () => items[index] && Spicetify.Platform.History.push(pathOf(items[index].uri));

  // Wheel: one step per notch; trackpads accumulate so a gentle swipe moves one or two, not ten.
  let acc = 0, lastWheel = 0;
  wheel.addEventListener('wheel', (e) => {
    e.preventDefault();
    const now = performance.now();
    if (now - lastWheel > 250) acc = 0;
    lastWheel = now;
    acc += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    while (Math.abs(acc) >= 60) { step(Math.sign(acc)); acc -= Math.sign(acc) * 60; }
  }, { passive: false });
  // Drag: the ring follows the pointer around the centre and settles on the nearest item.
  let drag = null;
  const angleAt = (e) => { const r = wheel.getBoundingClientRect(); return Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2); };
  wheel.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; drag = { a: angleAt(e), moved: 0 }; });
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  onDispose(() => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); });
  function onMove(e) {
    if (!drag || !items.length) return;
    let d = angleAt(e) - drag.a;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    const per = (Math.PI * 2) / items.length;
    if (Math.abs(d) > per * 0.6) { const k = Math.round(d / per); step(-k); drag.a += k * per; drag.moved++; }
  }
  function onUp() { drag = null; }
  dial.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); play(items[index]); }
  });

  // ---------- aurora behind the dial, from the selected record's colours ----------
  // The dial's own aurora: painted once per selection, cross-faded, drifting on the graphics chip (see core.js).
  const bgs = [...dial.querySelectorAll('.td-bg')];
  let bgFront = 0;
  const palettes = new Map();
  function paintDialBg(p) {
    const back = bgs[1 - bgFront];
    const x = back.getContext('2d');
    x.filter = 'none'; x.fillStyle = '#08080b'; x.fillRect(0, 0, 96, 54);
    x.filter = 'blur(9px) saturate(150%)';
    p.forEach((c, i) => {
      const a = i * 1.7 + 0.6;
      x.fillStyle = `rgba(${c.join(',')},0.85)`;
      x.beginPath();
      x.ellipse(96 * (0.5 + 0.38 * Math.cos(a)), 54 * (0.5 + 0.4 * Math.sin(a * 1.3)), 40, 30, a, 0, Math.PI * 2);
      x.fill();
    });
    back.classList.add('on');
    bgs[bgFront].classList.remove('on');
    bgFront = 1 - bgFront;
  }
  let bgWant = '';
  function loadPalette(src) {
    bgWant = src;
    if (palettes.has(src)) { paintDialBg(palettes.get(src)); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 4;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0, 4, 4);
        const d = x.getImageData(0, 0, 4, 4).data;
        const p = [0, 12, 40, 52].map((k) => [d[k], d[k + 1], d[k + 2]]);
        palettes.set(src, p);
        if (bgWant === src) paintDialBg(p);
      } catch {}
    };
    img.src = src;
  }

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
  async function fillOnThisDay() {
    const today = new Date();
    if (otdDay === today.toDateString()) return;
    otdDay = today.toDateString();
    otdReads++;
    let all = [];
    try {
      for (let off = 0; off < 20000; off += 500) {
        const r = await within(8000, () => Spicetify.Platform.LibraryAPI.getTracks({ limit: 500, offset: off }));
        all = all.concat(r.items || []);
        if (!r.items || r.items.length < 500) break;
      }
    } catch { otdDay = ''; otdDone = false; return; } // try again next time instead of hiding it until tomorrow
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
      c.dataset.name = t.name;
      c.querySelector('small').textContent = (t.artists || []).map((a) => a.name).join(', ');
      c.querySelector('em').textContent = fmtSavedDate(t.addedAt);
      c.onclick = () => {
        // play it inside Liked Songs so the music carries on from there
        Spicetify.Platform.PlayerAPI.play({ uri: 'spotify:collection:tracks' }, {}, { skipTo: { uri: t.uri } }).catch(() => Spicetify.Player.playUri(t.uri));
      };
      return c;
    }));
    otd.hidden = false;
    otdDone = true;
  }

  // ---------- placement ----------
  function render() {
    if (gone || window.__tessHome !== self) return;
    // clear anything a stale copy of this script left behind
    document.querySelectorAll('#tess-home-masthead, #tess-dial, #tess-otd').forEach((n) => { if (n !== masthead && n !== dial && n !== otd) n.remove(); });
    html.classList.toggle('tess-home', isHome());
    if (!isHome()) return;
    const page = document.querySelector('[data-testid="home-page"]');
    if (!page) return;
    // the sticky filter bar; found once per page (style lookups force layout, so check inline style first and
    // defer scroll-parent lookup until after first paint)
    let chipRow = document.querySelector('.tess-home-sticky');
    if (!chipRow || !chipRow.isConnected) {
      chipRow = document.querySelector('#main-view [data-encore-id="chip"]');
      let cur = chipRow;
      while (cur && cur.style?.position !== 'sticky') cur = cur.parentElement;
      if (cur) chipRow = cur;
      else { while (chipRow && getComputedStyle(chipRow).position !== 'sticky') chipRow = chipRow.parentElement; }
    }

    masthead.querySelector('.thm-title').textContent = firstName ? `${greeting()}, ${firstName}` : greeting();
    // Spotify's own background layer behind the pinned row is styled as Tess's frosted glass by CSS
    // (.tess-home-sticky > div:empty): Spotify rewrites that layer's classes as you scroll, so a class added here
    // would be wiped and leave a flat black slab.
    if (dial.isConnected && masthead.parentElement === chipRow && otd.isConnected) return;
    const content = page.querySelector('.main-home-content') || page.querySelector('.view-homeShortcutsGrid-shortcuts')?.parentElement;
    if (content && content.firstElementChild !== dial) {
      content.prepend(dial);
      if (items.length && !ring.children.length) { buildRing(); const at = items.findIndex((i) => i.uri === P.data?.context?.uri); select(at >= 0 ? at : 0, true); }
      else if (items.length) layoutRing();
    }
    if (content && dial.nextElementSibling !== otd) dial.after(otd);
    // the greeting lives inside Spotify's sticky filter bar, so the two stay pinned to the top together
    if (chipRow && masthead.parentElement !== chipRow) { chipRow.prepend(masthead); chipRow.classList.add('tess-home-sticky'); }
    if (chipRow && !chipRow.dataset.tessScroll) {
      chipRow.dataset.tessScroll = '1';
      const targetRow = chipRow;
      requestAnimationFrame(() => {
        if (gone || !targetRow.isConnected) return;
        let sc = targetRow.closest('.main-view-container__scroll-node');
        if (!sc) {
          sc = targetRow.parentElement;
          while (sc && !/auto|scroll/.test(sc.style?.overflowY || getComputedStyle(sc).overflowY)) sc = sc.parentElement;
        }
        const onSc = () => targetRow.classList.toggle('tess-compact', sc.scrollTop > 40);
        sc?.addEventListener('scroll', onSc, { passive: true });
        onDispose(() => { sc?.removeEventListener('scroll', onSc); delete targetRow.dataset.tessScroll; });
      });
    }
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200));
    idle(() => gone || refreshDial(), { timeout: 800 });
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
    if (homeDirty) { homeDirty = false; scheduleLibRefresh(true, true); }
    render();
  };
  document.addEventListener('visibilitychange', onHomeVisible);
  onDispose(() => document.removeEventListener('visibilitychange', onHomeVisible));
  window.addEventListener('online', onHomeVisible);
  onDispose(() => window.removeEventListener('online', onHomeVisible));
  self.debug = { reads: () => ({ dial: dialReads && !dialRunning ? (dialIncomplete ? 'incomplete' : 'done') : 'pending', otd: otdDone ? 'done' : (otdReads ? 'incomplete' : 'pending'), dialReads, otdReads }) };
  const onSong = () => {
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
  const seen = new IntersectionObserver(([e]) => dial.classList.toggle('offscreen', !e.isIntersecting));
  seen.observe(dial);
  onDispose(() => seen.disconnect());
  // Place the Dial in the exact same frame Spotify mounts Home (synchronously in the MutationObserver microtask
  // before paint, instead of deferring a frame or missing a late-mounted #main-view) (#200).
  let watchedTarget = null;
  const mo = new MutationObserver(() => {
    if (gone || !isHome()) return;
    const mv = document.getElementById('main-view');
    if (mv && watchedTarget !== mv) {
      mo.disconnect();
      watchedTarget = mv;
      mo.observe(mv, { childList: true, subtree: true });
    }
    if (dial.isConnected && masthead.isConnected) return;
    if (document.querySelector('[data-testid="home-page"]')) render();
  });
  const watchMain = () => {
    const target = document.getElementById('main-view') || document.body || document.documentElement;
    if (target) { watchedTarget = target; mo.observe(target, { childList: true, subtree: true }); }
  };
  watchMain();
  onDispose(() => mo.disconnect());
  const unlisten = Spicetify.Platform.History.listen(() => { requestAnimationFrame(render); setTimeout(render, 400); });
  onDispose(() => typeof unlisten === 'function' && unlisten());
  const beat = setInterval(() => { if (!document.hidden && isHome()) render(); }, 30000);
  onDispose(() => clearInterval(beat));
  render();
  learnName();
})();
