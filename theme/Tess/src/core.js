// Tess Music — Spicetify theme script.
// Adds the floating playing bar, the full-screen Now Playing view with synced lyrics,
// the artwork-tinted window, Tess settings, and the full-height artist header.
// Everything reads from and drives Spotify's own player.
(async function tess() {
  window.__tess?.dispose?.();
  const disposers = [];
  const onDispose = (fn) => disposers.push(fn);
  let disposed = false;
  const self = { dispose: () => { disposed = true; disposers.splice(0).reverse().forEach((fn) => { try { fn(); } catch {} }); } };
  window.__tess = self;

  // Player.data is not part of ready: Spicetify only sets it once a track is loaded, so a fresh start with
  // nothing loaded would wait for it forever and Tess would never appear (#200). Everything below reads the
  // track through item()/meta(), which tolerate having none. Late services are picked up below; waiting for
  // CosmosAsync or GraphQL here only delayed the bar for no reason. The deadlines are a backstop: boot with
  // what Spotify has given us (the player bar's own buttons are all optional-chained) instead of never showing.
  const ready = () =>
    window.Spicetify?.Player &&
    Spicetify.Platform?.History &&
    document.querySelector('[data-testid="now-playing-bar"]');
  const bootT0 = Date.now();
  while (!ready() && Date.now() - bootT0 < 8000) await new Promise((r) => setTimeout(r, 100));
  while ((!window.Spicetify?.Player || !Spicetify.Platform?.History) && Date.now() - bootT0 < 38000) await new Promise((r) => setTimeout(r, 100));
  if (disposed || window.__tess !== self) return; // unloaded, or a newer copy started, while this one waited
  if (!window.Spicetify?.Player || !Spicetify.Platform?.History) return; // Spotify never came up; leave it stock

  // The wrapper replaces Spicetify.Player with a new object once Spotify's own code has loaded, and from then on
  // only the new one is told about songs. On a slow start Tess is already running by then, so a kept copy would
  // stay without a title, artwork or lyrics for good (#220). Always ask for whichever one is there now.
  const P = new Proxy({}, { get: (_, key) => Spicetify.Player[key] });
  // Where the wrapper never finds Spotify's player at all, point it there; it then connects itself.
  if (!Spicetify.Player.origin) {
    Object.defineProperty(Spicetify.Player, 'origin', { configurable: true, enumerable: true, get: () => Spicetify.Platform?.PlayerAPI });
  }
  // origin exists only once Spotify's player has mounted; on a fresh start with nothing loaded it (and
  // CosmosAsync) can be absent for a long time, and the wrapper's getters throw instead of answering (#200).
  const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
  const later = (ms, fn) => setTimeout(() => { if (!disposed) fn(); }, ms);
  // Some of Spotify's services can accept a question and never answer it.
  const within = (ms, answer) => {
    let timer;
    return Promise.race([answer, new Promise((_, reject) => { timer = setTimeout(reject, ms); })]).finally(() => clearTimeout(timer));
  };
  const isPlaying = () => !!safe(() => P.isPlaying(), false);
  const el = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };
  const mount = (node, parent = document.body) => { parent.appendChild(node); onDispose(() => node.remove()); return node; };
  // timers do nothing while the window is hidden or minimised
  // A copy of this script that is no longer the newest stops itself at its next tick, so two copies can never fight.
  // The same goes for one that was unloaded: whatever was already waiting to run must not put a piece of it back.
  const stale = () => disposed || window.__tess !== self;
  const soon = (fn) => { Promise.resolve().then(() => { if (!stale()) fn(); }); };
  const every = (ms, fn) => { const id = setInterval(() => { if (stale()) return clearInterval(id); if (!document.hidden) fn(); }, ms); onDispose(() => clearInterval(id)); };
  // Run placement work the moment Spotify draws something (at most once a frame), with a slow timer as a backup.
  // Each step says what it depends on; a change only runs the steps it can affect, and steps read only what changed.
  const placers = [];
  const OBS_ATTRS = ['aria-label'];
  const WATCH_SEL = '#Desktop_LeftSidebar_Id, .before-scroll-node, .Root__right-sidebar-peek, #global-nav-bar';
  const TESS_OWNED = '#tess-bar, #tess-np, #tess-timeline, #tess-menu, #tess-spot, #tess-welcome, #tess-settings, #tess-ambient';
  const IGNORE = '[data-testid="now-playing-bar"], #tess-bar, #tess-np, #tess-timeline, .tess-side-lyrics, .tess-cover-wrap, #tess-dial, #tess-otd, #tess-dna, .tess-marquee, [data-tess-ico]';
  const MAX_PENDING = 64;
  const fullChange = () => ({ full: true, added: [], removed: [], changed: [], targets: [], attrs: new Map(), records: [] });
  const matchesDeps = (deps, records) => {
    for (const m of records) {
      if (!deps) {
        if (m.type === 'childList' && [...m.addedNodes, ...m.removedNodes].some((n) => n.nodeType === 1)) return true;
        continue;
      }
      if (m.type === 'attributes' && (!deps.attrs || !deps.attrs.has(m.attributeName))) continue;
      const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (deps.roots && t && t.closest(deps.roots)) return true;
      if (deps.selectors && t && t.matches(deps.selectors)) return true;
      if (m.type === 'childList') {
        for (const n of [...m.addedNodes, ...m.removedNodes]) {
          if (n.nodeType !== 1) continue;
          if (deps.roots && (n.matches(deps.roots) || (n.firstElementChild && n.querySelector(deps.roots)))) return true;
          if (deps.selectors && (n.matches(deps.selectors) || (n.firstElementChild && n.querySelector(deps.selectors)))) return true;
        }
      }
    }
    return false;
  };
  const runStep = (step, change) => { try { step.fn(change); } catch {} };
  let placeQueued = false, pendingFull = false, flushes = 0, rafId = 0;
  let pendingRecords = [];
  let mainWatch = null;
  const styleWatchers = new Map();
  const buildChange = (records) => {
    const added = [], removed = [], changed = [], targets = [], attrs = new Map();
    for (const m of records) {
      const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (t) targets.push(t);
      if (m.type === 'childList') {
        for (const n of m.addedNodes) if (n.nodeType === 1) added.push(n);
        for (const n of m.removedNodes) if (n.nodeType === 1) removed.push(n);
      } else if (m.type === 'attributes' && t) {
        changed.push(t);
        let s = attrs.get(t); if (!s) attrs.set(t, s = new Set());
        s.add(m.attributeName);
      }
    }
    return { full: false, added, removed, changed, targets, attrs, records };
  };
  function stopWatch() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    placeQueued = false;
    pendingFull = false;
    pendingRecords.length = 0;
    mainWatch?.disconnect();
    mainWatch = null;
    for (const mo of styleWatchers.values()) mo.disconnect();
    styleWatchers.clear();
  }
  function pruneStyleWatchers() {
    for (const [target, mo] of styleWatchers) {
      if (!target.isConnected) { mo.disconnect(); styleWatchers.delete(target); }
    }
  }
  const watchAttrs = (target) => {
    if (!target || styleWatchers.has(target)) return;
    const attrs = [];
    if (target.matches('#Desktop_LeftSidebar_Id')) attrs.push('class');
    if (target.matches('.Root__right-sidebar-peek')) attrs.push('href');
    if (target.matches('.before-scroll-node')) attrs.push('class');
    if (target.matches('#global-nav-bar')) attrs.push('role');
    if (!attrs.length) return;
    const mo = new MutationObserver(acceptRecords);
    mo.observe(target, { attributes: true, attributeFilter: attrs, attributeOldValue: true, subtree: true });
    styleWatchers.set(target, mo);
  };
  const watchAttrsIn = (nodes) => {
    for (const n of nodes) {
      if (n.nodeType !== 1) continue;
      if (n.matches(WATCH_SEL)) watchAttrs(n);
      if (n.firstElementChild) for (const t of n.querySelectorAll(WATCH_SEL)) watchAttrs(t);
    }
  };
  const unwatchNode = (target) => {
    if (!styleWatchers.has(target) || target.isConnected) return;
    styleWatchers.get(target).disconnect();
    styleWatchers.delete(target);
  };
  const unwatchGoneIn = (nodes) => {
    for (const n of nodes) {
      if (n.nodeType !== 1) continue;
      if (n.matches(WATCH_SEL)) unwatchNode(n);
      if (n.firstElementChild) for (const t of n.querySelectorAll(WATCH_SEL)) unwatchNode(t);
    }
  };
  const runPlacers = (change = fullChange()) => {
    placeQueued = false;
    if (stale()) return stopWatch();
    if (change.full) {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      pendingFull = false;
      pendingRecords.length = 0;
    }
    for (const step of placers) {
      if (change.full || matchesDeps(step.deps, change.records)) runStep(step, change);
    }
    if (change.full) pruneStyleWatchers();
  };
  const flushPlacers = () => {
    rafId = 0;
    placeQueued = false;
    if (stale()) return stopWatch();
    if (pendingFull) {
      pendingFull = false;
      pendingRecords.length = 0;
      flushes++;
      runPlacers(fullChange());
      return;
    }
    const records = pendingRecords.splice(0);
    if (!records.length) return;
    flushes++;
    runPlacers(buildChange(records));
  };
  const schedule = () => {
    if (placeQueued || document.hidden || stale()) return;
    placeQueued = true;
    rafId = requestAnimationFrame(flushPlacers);
  };
  const ownIcon = (n) => n.nodeType === 1 && n.matches('[data-tess-ico]');
  const keepRecord = (m) => {
    const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
    if (!t || t.closest('[data-tess-ico]') || t.closest(TESS_OWNED)) return false;
    // classList.add/setAttribute of a value already there still fires a record; ignore writes that changed nothing
    if (m.type === 'attributes' && m.oldValue === t.getAttribute(m.attributeName)) return false;
    if (m.type === 'childList') {
      const nodes = [...m.addedNodes, ...m.removedNodes].filter((n) => n.nodeType === 1);
      if (nodes.length && nodes.every((n) => n.matches(TESS_OWNED) || n.closest(TESS_OWNED))) return false;
      if (m.addedNodes.length && [...m.addedNodes].every(ownIcon) && [...m.removedNodes].every(ownIcon)) return false;
    }
    // buttons in Spotify's own bar still matter (DJ button, save, quality), but its clock ticking does not
    if (t.closest('[data-testid="now-playing-bar"]')) {
      const touched = t.closest('button') || [...m.addedNodes, ...m.removedNodes].some((n) => n.nodeType === 1 && (n.matches('button') || (n.firstElementChild && n.querySelector('button'))));
      return !!touched;
    }
    return !t.closest(IGNORE);
  };
  const acceptRecords = (records) => {
    for (const m of records) if (m.type === 'childList') { watchAttrsIn(m.addedNodes); unwatchGoneIn(m.removedNodes); }
    const kept = records.filter(keepRecord);
    if (!kept.length) return;
    if (!placers.some((step) => matchesDeps(step.deps, kept))) return;
    if (document.hidden || pendingFull || pendingRecords.length + kept.length > MAX_PENDING) {
      pendingFull = true;
      pendingRecords.length = 0;
    } else {
      pendingRecords.push(...kept);
    }
    schedule();
  };
  const startWatch = () => {
    mainWatch = new MutationObserver(acceptRecords);
    mainWatch.observe(document.body || document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: OBS_ATTRS, attributeOldValue: true });
    for (const t of document.querySelectorAll(WATCH_SEL)) watchAttrs(t);
  };
  onDispose(stopWatch);
  // placers run the moment Spotify draws; one shared slow timer is the backup for all of them (it used to be one
  // timer per placer, a dozen of them waking the page several times a second between them)
  const onDraw = (fn, deps = null) => {
    const d = deps && (deps.roots || deps.selectors)
      ? { roots: deps.roots?.join(','), selectors: deps.selectors?.join(','), attrs: deps.attrs ? new Set(deps.attrs) : null }
      : null;
    placers.push({ fn, deps: d });
  };
  every(3000, () => runPlacers());
  const onVisibility = () => {
    if (document.hidden) {
      if (placeQueued || pendingRecords.length) {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
        placeQueued = false;
        pendingRecords.length = 0;
        pendingFull = true;
      }
    } else if (!stale() && (pendingFull || pendingRecords.length)) schedule();
  };
  document.addEventListener('visibilitychange', onVisibility);
  onDispose(() => document.removeEventListener('visibilitychange', onVisibility));
  const listen = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); onDispose(() => target.removeEventListener(type, fn, opts)); };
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
  const imageUrl = (u) => (u && u.startsWith('spotify:image:') ? 'https://i.scdn.co/image/' + u.split(':')[2] : u || '');
  // Blurred-artwork backgrounds are painted small on a canvas and stretched by the GPU. It looks like a huge
  // CSS blur but costs a tiny fraction of the GPU memory and work.
  const artImages = new Map();
  const trackCanvasCache = new Map();
  function loadArt(url) {
    if (!url) return Promise.resolve(null);
    if (!artImages.has(url)) {
      artImages.set(url, new Promise((r) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => r(i); i.onerror = () => r(null); i.src = url; }));
      if (artImages.size > 6) artImages.delete(artImages.keys().next().value);
    }
    return artImages.get(url);
  }
  const GLOW_LAYERS = [[0.5, 0.5, 1.5, 0.85, 1 / 70], [0.7, 0.5, 1.1, 0.55, -1 / 95], [0.25, 0.75, 0.9, 0.45, 1 / 120]];
  function paintGlow(canvas, img, seconds, layers = GLOW_LAYERS) {
    const ctx = canvas.getContext('2d');
    const { width: w, height: h } = canvas;
    ctx.filter = 'none';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#0b0b0d';
    ctx.fillRect(0, 0, w, h);
    if (!img) return;
    ctx.filter = 'blur(5px) saturate(160%)';
    for (const [cx, cy, size, alpha, speed] of layers) {
      const d = size * Math.max(w, h);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(cx * w, cy * h);
      ctx.rotate(seconds * speed * 2 * Math.PI);
      ctx.drawImage(img, -d / 2, -d / 2, d, d);
      ctx.restore();
    }
  }
  const item = () => P.data?.item;
  const meta = () => item()?.metadata || {};
  const artUrl = () => imageUrl(meta().image_xlarge_url || meta().image_large_url || meta().image_url);
  const fmt = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const spotifyButton = (sel) => document.querySelector(`[data-testid="now-playing-bar"] ${sel}`);
  const route = () => Spicetify.Platform.History.location?.pathname || '';

  // The release note shown once after an update (see whatNew below). A new release edits only this object: change
  // `id` and the text and every existing user sees the sheet once. Text between `backticks` is shown as code.
  const WHATS_NEW = {
    id: '0.2.43',
    eyebrow: "What\u2019s New in Tess 0.2.43",
    title: 'Safer, smoother, all yours',
    subtitle: 'A major under-the-hood upgrade \u2014 faster recovery, verified updates, and refined polish throughout.',
    highlights: [
      { tint: 'green', title: 'Safe background updates', text: 'Updates now swap atomically in the background without interrupting playback or ever leaving Spotify blank.',
        icon: '<path d="M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5"/>' },
      { tint: 'blue', title: 'Signed & verified', text: "Every release and cached theme is checked with Tess's signature before it runs.",
        icon: '<path d="M12 3 20 6v5c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z"/><path d="m8.5 12 2.3 2.3 4.7-5"/>' },
      { tint: 'violet', title: 'Automatic Spotify recovery', text: 'When Spotify updates itself, Tess puts your look back automatically. Run `tess status` or `tess rescue off` anytime in Terminal for full control.',
        icon: '<path d="M20 12a8 8 0 1 1-3-6.2M20 3v5h-5"/><path d="M12 8v4l2.5 2"/>' },
      { tint: 'pink', title: 'Liquid Glass & Tess Mini', text: 'Tighter security, smoother defaults, and quick controls for Vinyl, Video, Synced Lyrics, and more in Settings \u2192 Theme.',
        icon: '<rect x="4" y="5" width="16" height="14" rx="4.5"/><circle cx="10" cy="12" r="2.8"/><path d="M16 10.2h.01M16 13.8h.01"/>' },
    ],
  };

  // ---------------- settings ----------------
  const DEFAULTS = { videoFullscreen: true, npStyle: 'cover', coverVideo: true, panelVideo: true, artistVideo: true, tintWindow: true, sideLyrics: true, circadian: true };
  const settings = (() => {
    try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('tess:settings') || '{}') }; } catch { return { ...DEFAULTS }; }
  })();
  const saveSettings = () => { try { localStorage.setItem('tess:settings', JSON.stringify(settings)); } catch {} };

  const html = document.documentElement;
  // Spicetify's helper waits for parts of Spotify's old layout (history buttons, the old bottom bar) by searching the
  // whole page about once a second until they appear. Spotify 1.3.9 renamed them, so those searches never ended:
  // ~25 ms of work every second, forever. Hidden stand-ins under the old names let every wait finish at once.
  if (!document.getElementById('tess-spicetify-anchors')) {
    const anchors = document.createElement('div');
    anchors.id = 'tess-spicetify-anchors';
    anchors.hidden = true;
    anchors.setAttribute('aria-hidden', 'true');
    anchors.innerHTML = '<div class="main-globalNav-historyButtonsWrapper"><div class="main-globalNav-historyButtons"><button class="main-globalNav-icon" data-encore-id="buttonTertiary" tabindex="-1"></button></div></div>'
      + '<div class="main-topBar-historyButtons"><button class="main-topBar-button" tabindex="-1"></button></div>'
      + '<div class="main-nowPlayingBar-left"><div class="main-nowPlayingWidget-nowPlaying"></div></div>'
      + '<div class="main-nowPlayingBar-right"><div><button class="main-genericButton-button" tabindex="-1"></button></div></div>'
      + '<div class="volume-bar__icon-button"></div>'
      + '<div class="main-actionButtons"><button class="main-actionButtons-button" tabindex="-1"></button></div>';
    document.body.appendChild(anchors);
  }
  html.classList.add('tess');
  onDispose(() => html.classList.remove('tess', 'tess-artist', 'tess-discography', 'tess-tint', 'tess-hero-light', 'tess-playing',
    'tess-side-lyrics-off', 'tess-lib-wide', 'tess-lib-rail', 'tess-on-settings', 'tess-hero-past', 'tess-artist-portrait', 'tess-titled'));
  const applySettings = () => {
    html.classList.toggle('tess-tint', settings.tintWindow);
    html.classList.toggle('tess-side-lyrics-off', !settings.sideLyrics);
  };
  applySettings();

  // Tess's options live in Spotify's own Settings page, in a "Theme" section built from Spotify's row markup.
  const THEME_ROWS = [
    ['coverVideo', 'Animated artwork in the full-screen player', 'Plays the song’s looping Canvas video in place of the album art when it has one.'],
    ['panelVideo', 'Animated artwork in the Now Playing panel', 'Loops the Canvas inside the square cover in the right-hand panel.'],
    ['artistVideo', 'Moving video on artist pages', 'Fills the top of an artist’s page with a Canvas from their top songs; it blurs as you scroll.'],
    ['sideLyrics', 'Live lyrics in the Now Playing panel', 'Synced lyrics that follow the song. Off shows Spotify’s preview card.'],
    ['tintWindow', 'Tint the window with the artwork colours', 'The panels pick up the colours of what’s playing.'],
    ['videoFullscreen', 'Music videos open full screen', 'Switch to video fills the screen with the video; Switch to audio brings you back to the Tess player.'],
    ['circadian', 'Follow the time of day', 'Warm in the morning, neutral midday, golden in the evening, dim and low in blue at night.'],
  ];
  const settingChanged = () => { saveSettings(); applySettings(); applyNpStyle(); syncTrack(); onRoute(); window.dispatchEvent(new Event('tess:settings')); };
  function buildThemeSection() {

    if (!route().startsWith('/preferences') || document.getElementById('tess-theme-settings')) return;
    const sections = [...document.querySelectorAll('#main-view h2')].map((h) => h.parentElement).filter((sct) => sct.querySelector('[data-settings-row]'));
    const template = sections.find((sct) => sct.querySelector('[data-settings-row] input[type="checkbox"]'));
    if (!template || sections.length < 2) return;
    const section = template.cloneNode(true);
    section.id = 'tess-theme-settings';
    section.querySelector('h2').textContent = 'Tess Music';
    const rowTemplate = section.querySelector('[data-settings-row]:has(input[type="checkbox"])');
    section.querySelectorAll('[data-settings-row]').forEach((r) => r.remove());
    const divider = section.querySelector('hr');
    for (const [key, title, hint] of THEME_ROWS) {
      const row = rowTemplate.cloneNode(true);
      const id = 'tess.settings.' + key;
      const textBox = row.querySelector('label[for]').parentElement;
      textBox.innerHTML = '';
      const label = el('<label class="e-101040-text encore-text-body-small encore-internal-color-text-base" data-encore-id="text"></label>');
      label.htmlFor = id;
      label.textContent = title;
      const sub = el('<span class="e-101040-text encore-text-marginal encore-internal-color-text-subdued tess-set-hint" data-encore-id="text"></span>');
      sub.textContent = hint;
      textBox.append(label, sub);
      const input = row.querySelector('input[type="checkbox"]');
      input.id = id;
      input.checked = !!settings[key];
      input.onchange = () => { settings[key] = input.checked; settingChanged(); };
      divider ? divider.before(row) : section.appendChild(row);
    }
    // version, update channel and the welcome again
    const meta = el('<p class="tess-set-meta"></p>');
    const chName = { beta: 'Beta updates', dev: 'Internal dev builds' }[settings.channel] || 'Stable updates';
    meta.textContent = `Tess ${window.__tessVersion || 'dev'} · ${chName} · `;
    const ch = el('<button class="tess-set-link"></button>');
    ch.textContent = settings.channel === 'beta' || settings.channel === 'dev' ? 'Switch to stable' : 'Get beta updates';
    // the loader reads the channel when Spotify starts; reloading the page here would break Spicetify, so ask for a restart
    ch.onclick = () => {
      settings.channel = settings.channel === 'beta' || settings.channel === 'dev' ? 'stable' : 'beta'; saveSettings();
      ch.textContent = settings.channel === 'beta' ? 'Beta updates from the next Spotify start' : 'Stable updates from the next Spotify start';
      ch.disabled = true;
      Spicetify.showNotification?.('Quit and reopen Spotify to switch update channel.');
    };
    const again = el('<button class="tess-set-link">Show welcome</button>');
    again.onclick = () => { try { localStorage.removeItem('tess:onboarded'); } catch {} onboarding(); };
    const news = el('<button class="tess-set-link">What\u2019s new</button>');
    news.onclick = () => whatsNew(true);
    meta.append(ch, again, news);
    // Invited Macs (or Macs that already set up Tess Support) get a quiet link here so anyone who clicked
    // "Not now" can still open the invite later; uninvited Macs see nothing at all.
    supportFetchStatus().then((d) => {
      if (!d || !meta.isConnected || (d.state !== 'invited' && d.state !== 'installed')) return;
      const sup = el('<button class="tess-set-link"></button>');
      sup.textContent = d.state === 'installed' ? 'Open Tess Support' : 'Set up Tess Support';
      sup.onclick = () => openSupportUI(true);
      meta.append(sup);
    }).catch(() => {});
    if (oldInstall) {
      const fix = el('<button class="tess-set-link">Finish updating Tess (copies the install line)</button>');
      fix.onclick = () => { Spicetify.Platform.ClipboardAPI?.copy?.(INSTALL_LINE); Spicetify.showNotification?.('Copied. Paste it in Terminal and press Return.'); };
      meta.append(fix);
    }
    section.querySelector('h2').after(meta);
    sections[0].before(section);
    onDispose(() => section.remove());
    if (pendingThemeScroll) { pendingThemeScroll = false; section.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  }
  // Installs from 0.1.0 have a loader that can only update the look, not Tess's other parts. They need the install
  // line once more; after that every part updates itself.
  const INSTALL_LINE = 'curl -fsSL https://raw.githubusercontent.com/Flame119052/tess-music/main/installer/install.sh | sh';
  const oldInstall = !!window.__tessVersion && window.__tessVersion !== 'dev' && window.__tessLoader !== 2;
  if (oldInstall && !localStorage.getItem('tess:oldInstallNoted')) {
    try { localStorage.setItem('tess:oldInstallNoted', '1'); } catch {}
    later(8000, () => Spicetify.showNotification?.('Tess: run the install line once more to finish updating (Settings → Tess).'));
  }
  let pendingThemeScroll = false;
  function openSettings() {
    pendingThemeScroll = true;
    if (typeof closeNP === 'function') closeNP();
    if (!route().startsWith('/preferences')) Spicetify.Platform.History.push('/preferences');
    else { document.getElementById('tess-theme-settings')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); pendingThemeScroll = false; }
  }
  onDraw(buildThemeSection, { roots: ['[data-settings-row]'], selectors: ['#main-view h2', '[data-settings-row]', '#tess-theme-settings'] });

  // ---------------- marks instead of :has() ----------------
  // Some of Tess's styling targets "the element that holds X" (the box around an image, the row around a link).
  // Written as CSS :has(), the browser re-checked those rules across the page on every change (40% of all style
  // work while music plays). Tess finds those elements here instead, when Spotify draws, and marks them with a data
  // attribute (Spotify's code never touches unknown data attributes), so the CSS stays a cheap, direct match.
  const mark = (node, attr, value = '') => { if (node && node.getAttribute(attr) !== value) node.setAttribute(attr, value); };
  // one shared resize listener + per-shelf passive scroll listener pruned when a shelf leaves the DOM,
  // so route changes never accumulate detached shelves or closures.
  const arrowSubs = new Set();
  const pruneArrowSubs = () => {
    for (const sub of arrowSubs) {
      if (!sub.car.isConnected) {
        sub.sc.removeEventListener('scroll', sub.sync);
        arrowSubs.delete(sub);
      }
    }
  };
  listen(window, 'resize', () => {
    pruneArrowSubs();
    for (const sub of arrowSubs) sub.sync();
  });
  onDispose(() => {
    for (const sub of arrowSubs) sub.sc.removeEventListener('scroll', sub.sync);
    arrowSubs.clear();
  });
  function wireCarouselArrows(car, sc) {
    if (car.hasAttribute('data-tess-arrows')) return;
    pruneArrowSubs();
    car.setAttribute('data-tess-arrows', '');
    const sync = () => {
      car.toggleAttribute('data-tess-overflow', sc.scrollWidth > sc.clientWidth + 4);
      car.toggleAttribute('data-at-start', sc.scrollLeft <= 4);
      car.toggleAttribute('data-at-end', sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 4);
    };
    car.__tessArrowSync = sync;
    sc.addEventListener('scroll', sync, { passive: true });
    arrowSubs.add({ car, sc, sync });
    sync();
  }
  // the arrows sit in their own little box beside the scroll area, so ancestors are no help — the smallest
  // box wrapping both is the shelf to mark, and the scroll-timeline animation already names the scroller
  const commonRoot = (hint, sc) => {
    const shelf = hint.closest('[data-testid="component-shelf"]');
    if (shelf) return shelf.contains(sc) ? shelf : null;
    for (let n = hint.parentElement, depth = 0; n && depth < 10; n = n.parentElement, depth++) if (n.contains(sc)) return n;
    return null;
  };
  let lastScrollHints = 0;
  // Spotify's own artist line under the title in the Now Playing panel: when its structure is a known clipping
  // wrapper around one line holding every artist link, mark that line and its clipping parent so fitMarquees
  // scrolls the whole line as one piece. Leave anything unrecognised alone.
  let sideMarquee = null, sideMarqueeMut = null, sideMarqueeRes = null;
  function sideMarqueeRefit() {
    if (stale() || !sideMarquee) return;
    fitMarqueeBox(sideMarquee.box);
  }
  function watchSideMarquee(box, line) {
    if (!sideMarqueeMut) {
      sideMarqueeMut = new MutationObserver(sideMarqueeRefit);
      sideMarqueeRes = new ResizeObserver(sideMarqueeRefit);
    }
    sideMarqueeMut.disconnect();
    sideMarqueeRes.disconnect();
    sideMarqueeMut.observe(line, { characterData: true, subtree: true });
    sideMarqueeRes.observe(box);
  }
  function clearSideMarquee() {
    sideMarqueeMut?.disconnect();
    sideMarqueeRes?.disconnect();
    if (!sideMarquee) return;
    const { box, line } = sideMarquee;
    sideMarquee = null;
    for (const attr of ['data-tess-marquee', 'data-tess-scrolling', 'data-txt']) box.removeAttribute(attr);
    box.style.removeProperty('--tess-marquee-shift');
    line.removeAttribute('data-tess-marquee-text');
  }
  function sideMarqueeParts(col) {
    const title = [...col.querySelectorAll('a[href^="/album/"], a[href^="/episode/"], a[href^="/show/"]')]
      .find((n) => !n.closest('#queue-panel, #history-panel') && n.textContent.trim());
    if (!title) return null;
    const follows = (n) => !!(title.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING);
    const artistLinks = (root) => [...root.querySelectorAll('a[href^="/artist/"]')]
      .filter((n) => !n.closest('#queue-panel, #history-panel') && !n.querySelector('img') && n.textContent.trim() && follows(n));
    // only the playing song's own artists: the panel also links to recommended artists further down
    const ids = new Set([...(item()?.artists || []).map((a) => a.uri), meta().artist_uri].filter(Boolean).map((uri) => uri.split(':').pop()));
    const ours = (n) => ids.has(n.getAttribute('href').split(/[/?#]/)[2]);
    let block = title.parentElement;
    while (block && block !== col && !artistLinks(block).some(ours)) block = block.parentElement;
    if (!block) return null;
    const candidates = artistLinks(block);
    for (const a0 of candidates.filter(ours)) {
      let clip = a0.parentElement;
      while (clip && clip !== block) {
        const cs = getComputedStyle(clip);
        if (cs.display !== 'inline' && (cs.overflowX === 'hidden' || cs.overflowX === 'clip' || cs.textOverflow === 'ellipsis')) break;
        clip = clip.parentElement;
      }
      if (!clip || clip === block) continue;
      let line = a0;
      while (line.parentElement && line.parentElement !== clip) line = line.parentElement;
      if (!line.parentElement || line.parentElement !== clip) continue;
      const inClip = candidates.filter((n) => clip.contains(n));
      if (!inClip.length || !inClip.every((n) => line.contains(n))) continue;
      if (clip.textContent.trim() !== line.textContent.trim()) continue;
      if (line.querySelector('img, svg, button, input, video, div, p, ul, li, section, a[href^="/album/"], a[href^="/episode/"], a[href^="/show/"]')) continue;
      return { box: clip, line, anchor: title, block, anchorKey: `${title.getAttribute('href') || ''}|${title.textContent}` };
    }
    return null;
  }
  function markSideMarquee() {
    const col = document.querySelector('.Root__right-sidebar-peek .tess-npv-col');
    const want = col ? sideMarqueeParts(col) : null;
    if (!want) { clearSideMarquee(); return; }
    const changed = !sideMarquee || sideMarquee.box !== want.box || sideMarquee.line !== want.line || sideMarquee.anchor !== want.anchor || sideMarquee.block !== want.block || sideMarquee.anchorKey !== want.anchorKey;
    if (changed) {
      clearSideMarquee();
      sideMarquee = want;
      watchSideMarquee(want.box, want.line);
    }
    if (want.box.getAttribute('data-tess-marquee') === null) want.box.setAttribute('data-tess-marquee', '');
    if (want.line.getAttribute('data-tess-marquee-text') === null) want.line.setAttribute('data-tess-marquee-text', '');
    if (want.box.dataset.txt !== want.line.textContent) sideMarqueeRefit();
  }
  const markContainers = () => {
    const root = document.querySelector('.Root');
    mark(root?.parentElement, 'data-tess-clear');
    mark(document.getElementById('main-view')?.parentElement, 'data-tess-clear');
    mark(document.getElementById('global-nav-bar')?.parentElement, 'data-tess-clear');
    const stockBar = document.querySelector('[data-testid="now-playing-bar"]');
    for (let n = stockBar?.parentElement; n && n !== root && n !== document.body; n = n.parentElement) mark(n, 'data-tess-bar-host');
    const lib = document.getElementById('Desktop_LeftSidebar_Id');
    if (lib) {
      mark(lib.querySelector('header')?.parentElement, 'data-tess-clear-bg');
      mark(document.getElementById('tess-timeline')?.parentElement, 'data-tess-clear-bg');
    }
  };
  const markPeek = () => {
    const peek = document.querySelector('.Root__right-sidebar-peek');
    if (!peek) return;
    // only the Now Playing view's title and artist get the end fade; never the Queue or Recently played rows,
    // whose narrower subtitles it cut off ("Music video • Seafre")
    peek.querySelectorAll('#queue-panel [data-tess-mask], #history-panel [data-tess-mask]').forEach((n) => n.removeAttribute('data-tess-mask'));
    for (const a of peek.querySelectorAll('a[href^="/album/"], a[href^="/artist/"], a[href^="/episode/"], a[href^="/show/"]')) {
      if (a.closest('#queue-panel, #history-panel')) continue;
      mark(a.parentElement?.parentElement, 'data-tess-mask');
      if (a.matches('a[href^="/artist/"]')) {
        mark(a.parentElement?.parentElement?.parentElement, 'data-tess-mask');
        for (const img of a.querySelectorAll(':scope > div > img')) mark(img.parentElement, 'data-tess-art');
      }
    }
    for (const c of peek.querySelectorAll('[data-testid="cover-art-image"]')) mark(c.parentElement?.parentElement, 'data-tess-cover-card');
  };
  const markLibRows = () => {
    const lib = document.getElementById('Desktop_LeftSidebar_Id');
    if (!lib) return;
    // library: the row that is playing (Spotify colours its title)
    for (const row of lib.querySelectorAll('[data-encore-id="listRow"]')) {
      const on = !!row.querySelector('[data-encore-id="listRowTitle"][class*="bright-accent"]');
      if (on !== row.hasAttribute('data-tess-row-playing')) row.toggleAttribute('data-tess-row-playing', on);
    }
  };
  const markQueuePanels = () => {
    // queue panel: artwork boxes, and the Jam invite card and its button's box
    for (const panel of document.querySelectorAll('#queue-panel, #history-panel')) {
      for (const img of panel.querySelectorAll('li[role="row"] img')) mark(img.parentElement, 'data-tess-art');
      for (const b of panel.querySelectorAll('[data-encore-id="buttonPrimary"]')) {
        mark(b.parentElement, 'data-tess-jam-btn-host');
        const card = b.parentElement?.parentElement;
        if (card && !card.querySelector('ul')) mark(card, 'data-tess-jam-card');
      }
    }
  };
  const markArtist = () => {
    // the hero background can sit in .before-scroll-node, which Spotify sometimes places outside the artist page
    const hero = document.querySelector('.before-scroll-node > div > .tess-hero-bg');
    mark(hero?.parentElement, 'data-tess-hero-host');
    // artist page: Spotify's colour blocks around the play row and under the page stay clear over the hero
    const artist = document.querySelector('[data-testid="artist-page"]');
    if (!artist) return;
    for (const n of artist.querySelectorAll('[data-testid="action-bar"], [style*="--background-base-70"], [style*="background-color"]:empty, .T2XRKvkWneSSMSOCEo40')) mark(n.parentElement, 'data-tess-artist-clear');
  };
  const markCardImg = (img) => {
    if (!img.closest('[data-testid="home-page"]')) return;
    const card = img.closest('[data-encore-id="card"]');
    const box = img.parentElement;
    if (!card || !box) return;
    mark(box, 'data-tess-art', card.querySelector('a[href^="/artist/"]') ? 'round' : '');
  };
  const markHomeCards = (change) => {
    if (change.full) {
      for (const img of document.querySelectorAll('[data-testid="home-page"] [data-encore-id="card"] img')) markCardImg(img);
      return;
    }
    for (const n of change.added) {
      if (n.matches?.('img')) markCardImg(n);
      if (n.firstElementChild) for (const img of n.querySelectorAll('img')) markCardImg(img);
    }
    // an artist link coming or going changes the shape of the card it sits in
    for (const card of new Set(change.targets.map((n) => n.closest('[data-encore-id="card"]')))) {
      if (card) for (const img of card.querySelectorAll('img')) markCardImg(img);
    }
  };
  // Spotify's shelf arrows fade in with an animation tied to each shelf's scroll position. Those animations are
  // always "running", so every arrow was its own GPU layer (~40 of them, plus everything forced over them),
  // composited every frame. The same affordance now comes from marks on the carousel — arrows show whenever the
  // shelf can scroll and the dead-end one fades — with no per-arrow layers, re-checked every 2 s
  // (reading the page's animations is not free).
  const markScrollHints = () => {
    if (!(typeof ScrollTimeline !== 'undefined' && performance.now() - lastScrollHints > 2000)) return;
    lastScrollHints = performance.now();
    for (const an of document.getAnimations()) {
      if (!(an.timeline instanceof ScrollTimeline)) continue;
      const t = an.effect?.target;
      if (!t || t.hasAttribute('data-tess-scrollhint')) continue;
      const props = an.effect.getKeyframes().flatMap((k) => Object.keys(k));
      if (!props.includes('opacity') && !props.includes('pointerEvents')) continue;
      // only the small arrow buttons; never a shelf itself (Spotify animates some whole shelves the same way)
      const box = t.getBoundingClientRect();
      if (box.width > 64 || box.height > 64 || t.querySelector('img, a, [data-encore-id="card"]')) continue;
      const sc = an.timeline.source;
      // not scrollable yet (cards still loading), or the animation is not tied to a scroll element: retry later
      if (!(sc instanceof Element) || sc.scrollWidth <= sc.clientWidth + 4) continue;
      const car = commonRoot(t, sc);
      if (!car) continue;
      mark(t, 'data-tess-scrollhint');
      const cr = car.getBoundingClientRect();
      mark(t, 'data-tess-hint', box.left + box.width / 2 < cr.left + cr.width / 2 ? 'prev' : 'next');
      mark(car, 'data-tess-carousel');
      wireCarouselArrows(car, sc);
    }
    // shelves grow as art streams in, so re-check scrollability on the same slow pass
    for (const car of document.querySelectorAll('[data-tess-carousel]')) car.__tessArrowSync?.();
  };
  onDraw(markContainers, { selectors: ['.Root', '#main-view', '#global-nav-bar', '[data-testid="now-playing-bar"]', '#Desktop_LeftSidebar_Id', '#Desktop_LeftSidebar_Id header', '#tess-timeline'] });
  onDraw(markPeek, { roots: ['.Root__right-sidebar-peek'], attrs: ['href'] });
  onDraw(markLibRows, { roots: ['#Desktop_LeftSidebar_Id'], attrs: ['class'] });
  onDraw(markQueuePanels, { roots: ['#queue-panel', '#history-panel'] });
  onDraw(markArtist, { roots: ['[data-testid="artist-page"]', '.before-scroll-node', '.tess-hero-bg'], attrs: ['class'] });
  onDraw(markHomeCards, { roots: ['[data-testid="home-page"] [data-encore-id="card"]'], selectors: ['[data-encore-id="card"] img', '[data-encore-id="card"] a[href^="/artist/"]'] });
  onDraw(markScrollHints, { selectors: ['[data-testid="component-shelf"]', '[data-tess-carousel]'] });

  // ---------------- Settings: Apple-style, a section list on the left and every section a card ----------------
  // Spotify's Settings is one long page. Tess groups its sections, puts a list of the groups on the left (it follows
  // where you are and jumps on click), and turns each section into a rounded glass card.
  const SET_GROUPS = [
    ['Tess Music', 'sparkle', '#e0457b', ['Tess Music']],
    ['General', 'gear', '#8e8e93', ['Account', 'Language', 'Explicit content', 'Autoplay']],
    ['Playback', 'play', '#ff9f0a', ['Audio quality', 'Playback', 'Shuffle', 'Crossfade']],
    ['Library & display', 'stack', '#0a84ff', ['Your Library', 'Show songs from', 'Display', 'Videos and Canvas', 'Zoom level']],
    ['Privacy & social', 'hand', '#30b158', ['Listening activity and insights', 'Social', 'Privacy']],
    ['Mac & storage', 'laptop', '#5e5ce6', ['Startup and window behaviour', 'Storage', 'Proxy Settings', 'Compatibility', 'Local Files']],
  ];
  let setNav = null;
  function buildSettingsNav() {
    if (!route().startsWith('/preferences')) return;
    const page = document.querySelector('[data-testid="settings-page"]');
    if (!page || !document.getElementById('tess-theme-settings')) return;
    // a section is the largest block around its heading that holds no other heading (Spotify nests some deeper)
    const sectionOf = (h) => {
      let n = h.parentElement;
      while (n.parentElement && n.parentElement !== page && n.parentElement.querySelectorAll('h2').length === 1) n = n.parentElement;
      return n;
    };
    const secs = [...new Set([...page.querySelectorAll('h2')].map(sectionOf))]
      .filter((sct) => sct !== page && !sct.closest('.tess-set-nav'));
    secs.forEach((sct) => sct.classList.add('tess-set-card'));
    if (page.querySelector('.tess-set-nav')) return;
    const groups = [];
    const placed = new Set();
    for (const [name, icon, colour, titles] of SET_GROUPS) {
      const items = secs.filter((sct) => titles.includes(sct.querySelector('h2').textContent.trim()));
      if (!items.length) continue;
      items.forEach((sct) => placed.add(sct));
      groups.push({ name, icon, colour, first: items[0], items });
    }
    const rest = secs.filter((sct) => !placed.has(sct));
    if (rest.length) groups.push({ name: 'More', icon: 'more', colour: '#636366', first: rest[0], items: rest });
    const nav = el('<nav class="tess-set-nav" aria-label="Settings sections"></nav>');
    for (const g of groups) {
      const b = el(`<button><span class="ico" style="--c:${g.colour}">${SET_ICONS[g.icon]}</span><span></span></button>`);
      b.lastChild.textContent = g.name;
      b.onclick = () => g.first.scrollIntoView({ behavior: 'smooth', block: 'start' });
      g.button = b;
      nav.appendChild(b);
    }
    page.prepend(nav);
    setNav = groups;
    markSettingsNav();
    onDispose(() => nav.remove());
  }
  // the group you're looking at is highlighted
  function markSettingsNav() {
    if (!setNav || !setNav[0].button.isConnected) return;
    const top = (document.querySelector('.main-topBar-container')?.getBoundingClientRect().bottom || 64) + 40;
    let current = setNav[0];
    for (const g of setNav) if (g.first.getBoundingClientRect().top <= top) current = g;
    for (const g of setNav) g.button.classList.toggle('on', g === current);
  }
  onDraw(buildSettingsNav, { roots: ['[data-testid="settings-page"]'] });

  // ---------------- the account menu: a glass card with who you are on top and the items in tidy groups ----------
  // Spotify owns these items, so Tess never moves them in the page: it orders them with CSS (flex order), adds
  // icons, and puts a small header with your picture and name at the top that opens your profile.
  const MENU_ITEMS = {
    'Tess Music settings': [1, 'sparkle', true],
    Settings: [2, 'gear'],
    Recents: [10, 'clock', true],
    'Private session': [11, 'eyeoff'],
    Account: [12, 'person'],
    Support: [20, 'help', true],
    'Log out': [21, 'logout'],
  };
  function dressAccountMenu() {
    const menu = [...document.querySelectorAll('.main-contextMenu-menu')].find((m) => m.querySelector('li') && /Log out/.test(m.textContent));
    if (!menu || menu.querySelector('.tess-mi-head')) return;
    menu.classList.add('tess-account-menu');
    for (const li of menu.children) {
      const label = li.querySelector('.main-contextMenu-menuItemButton > div span')?.textContent.trim()
        || li.querySelector('.main-contextMenu-menuItemButton')?.textContent.trim();
      if (!li.matches('li')) { li.style.order = 40; continue; }       // Spotify's "Your Updates" goes last
      if (label === 'Experimental features' || label === 'Profile') { li.classList.add('tess-mi-hidden'); continue; }
      const m = MENU_ITEMS[label];
      li.style.order = m ? m[0] : 15;
      if (m?.[2]) li.classList.add('tess-mi-group');
      const btn = li.querySelector('.main-contextMenu-menuItemButton');
      if (m && btn && !btn.querySelector('.tess-mi-ico')) btn.prepend(el(`<span class="tess-mi-ico">${SET_ICONS[m[1]]}</span>`));
    }
    const widget = document.querySelector('[data-testid="user-widget-link"]');
    const head = el('<li class="tess-mi-head" role="presentation"><button><img alt=""><span><b></b><small>View profile</small></span></button></li>');
    head.querySelector('img').src = widget?.querySelector('img')?.src || '';
    head.querySelector('b').textContent = widget?.getAttribute('aria-label') || 'Your profile';
    head.querySelector('button').onclick = () => [...menu.querySelectorAll('.main-contextMenu-menuItemButton')]
      .find((b) => b.textContent.trim() === 'Profile')?.click();
    menu.prepend(head);
  }
  onDraw(dressAccountMenu, { roots: ['.main-contextMenu-menu'] });
  const addMenuItem = () => {
    const menuItem = new Spicetify.Menu.Item('Tess Music settings', false, openSettings);
    menuItem.register();
    onDispose(() => menuItem.deregister());
  };
  if (Spicetify.Menu?.Item) addMenuItem();

  // small glyphs for Settings and the account menu, same family as the player's icons
  const sico = (body) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const SET_ICONS = {
    sparkle: sico('<path d="M12 3.5l1.9 5.2 5.1 1.9-5.1 1.9L12 17.7l-1.9-5.2L5 10.6l5.1-1.9z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>'),
    gear: sico('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
    play: sico('<path d="M8 5.5v13l10-6.5z"/>'),
    stack: sico('<rect x="4" y="9" width="16" height="11" rx="2"/><path d="M6.5 6h11M9 3h6"/>'),
    hand: sico('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>'),
    laptop: sico('<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>'),
    more: sico('<circle cx="6" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18" cy="12" r="1"/>'),
    clock: sico('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    eyeoff: sico('<path d="M3 3l18 18"/><path d="M10.6 5.1A9.9 9.9 0 0 1 12 5c5.5 0 9 5.5 9 7 0 .7-.8 2.1-2.2 3.6M6.6 6.6C4.4 8 3 10.6 3 12c0 1.5 3.5 7 9 7 1.6 0 3-.4 4.3-1.1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'),
    person: sico('<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>'),
    help: sico('<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.5a2.5 2.5 0 0 1 4.8.8c0 1.7-2.4 2.2-2.4 3.7"/><path d="M12 17h.01"/>'),
    logout: sico('<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 16l-4-4 4-4M6 12h10"/>'),
  };

  // One icon family: 24-unit grid, 1.75 strokes, round caps and joins, soft filled glyphs for transport,
  // so every control reads as part of the same object (SF Symbols' rules, drawn for Tess).
  const ico = (w, h, body, fill = false) =>
    `<svg viewBox="0 0 24 24" width="${w}" height="${h}" ${fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"'}>${body}</svg>`;
  const I = {
    shuffle: ico(19, 19, '<path d="M3 7h3.2c2 0 3.1.9 4.2 2.7l3.2 4.6c1.1 1.8 2.2 2.7 4.2 2.7H21"/><path d="M3 17h3.2c1.4 0 2.4-.5 3.2-1.4"/><path d="M14.4 8.4c.8-.9 1.8-1.4 3.2-1.4H21"/><path d="M18.5 4.5 21 7l-2.5 2.5M18.5 14.5 21 17l-2.5 2.5"/>'),
    repeat: ico(19, 19, '<path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19"/><path d="M16.5 3.5 19 6l-2.5 2.5"/><path d="M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5"/><path d="M7.5 20.5 5 18l2.5-2.5"/>'),
    prev: ico(26, 26, '<path d="M11.2 6.2a1 1 0 0 1 1.6.8v10a1 1 0 0 1-1.6.8L4.6 12.8a1 1 0 0 1 0-1.6z"/><path d="M19.2 6.2a1 1 0 0 1 1.6.8v10a1 1 0 0 1-1.6.8l-6.6-5a1 1 0 0 1 0-1.6z"/>', true),
    next: ico(26, 26, '<path d="M12.8 6.2a1 1 0 0 0-1.6.8v10a1 1 0 0 0 1.6.8l6.6-5a1 1 0 0 0 0-1.6z"/><path d="M4.8 6.2a1 1 0 0 0-1.6.8v10a1 1 0 0 0 1.6.8l6.6-5a1 1 0 0 0 0-1.6z"/>', true),
    pause: ico(22, 22, '<rect x="5.5" y="4" width="4.6" height="16" rx="1.6"/><rect x="13.9" y="4" width="4.6" height="16" rx="1.6"/>', true),
    play: ico(22, 22, '<path d="M7.6 4.3a1.3 1.3 0 0 0-2 1.1v13.2a1.3 1.3 0 0 0 2 1.1l10.4-6.6a1.3 1.3 0 0 0 0-2.2z"/>', true),
    lyrics: ico(19, 19, '<path d="M20 12.2c0 4-3.6 7.3-8 7.3-1.1 0-2.2-.2-3.1-.6L4 20l1.2-3.5C4.4 15.3 4 13.8 4 12.2 4 8.1 7.6 4.9 12 4.9s8 3.2 8 7.3z"/><path d="M9 11.2h.01M9 11.2c0 1.2-.6 2.1-1.4 2.4M14.6 11.2h.01M14.6 11.2c0 1.2-.6 2.1-1.4 2.4"/>'),
    queue: ico(19, 19, '<path d="M9 6.5h11M9 12h11M9 17.5h7"/><path d="M4 5.6v1.8M4 11.1v1.8M4 16.6v1.8" stroke-width="2.4"/>'),
    devices: ico(19, 19, '<path d="M6.2 16.5A8 8 0 1 1 17.8 16.5"/><path d="M8.9 13.8a4.2 4.2 0 1 1 6.2 0"/><path d="M12 15.2 15.4 20H8.6z" fill="currentColor" stroke="none"/>'),
    volume: ico(20, 20, '<path d="M4 9.6v4.8a1 1 0 0 0 1 1h2.6l4.4 3.6a.8.8 0 0 0 1.3-.6V5.6a.8.8 0 0 0-1.3-.6L7.6 8.6H5a1 1 0 0 0-1 1z"/><path d="M16.4 9a4.2 4.2 0 0 1 0 6M18.9 6.6a8 8 0 0 1 0 10.8"/>'),
    close: ico(15, 15, '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11" stroke-width="2.2"/>'),
    mini: ico(19, 19, '<rect x="3" y="4.5" width="18" height="15" rx="3.5"/><rect x="11.5" y="12" width="7" height="5" rx="1.5" fill="currentColor" stroke="none"/>'),
    gear: ico(18, 18, '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>'),
    saved: ico(18, 18, '<circle cx="12" cy="12" r="10"/><path d="M7.6 12.3l3 3 5.8-6.2" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>', true),
    unsaved: ico(18, 18, '<circle cx="12" cy="12" r="9.2"/><path d="M12 8v8M8 12h8"/>'),
    more: ico(18, 18, '<circle cx="5.5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18.5" cy="12" r="1.7"/>', true),
    expand: ico(15, 15, '<path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/>'),
  };


  // ---------------- window tint (album colors behind the panels) ----------------
  // Aurora: soft light fields in the artwork's colours behind the panels. Painted ONCE per song (and when the time
  // of day changes) onto a tiny 96x54 canvas, cross-faded from the previous one; the slow drift is a CSS transform
  // on the graphics chip, so it costs the main thread nothing and nothing re-renders while it moves.
  const ambient = mount(el('<div id="tess-ambient" aria-hidden="true"><canvas width="96" height="54"></canvas><canvas width="96" height="54"></canvas></div>'));
  const auroraCanvases = [...ambient.querySelectorAll('canvas')];
  let auroraFront = 0;
  let auroraColors = [[40, 50, 90], [70, 40, 90], [30, 60, 80], [20, 20, 30]];
  // the window hums with the song's colours, or the artist's photo while you're on their page
  let songColors = auroraColors;
  let artistColors = null;
  function paletteOf(img) {
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 4;
      const x = c.getContext('2d');
      x.drawImage(img, 0, 0, 4, 4);
      const d = x.getImageData(0, 0, 4, 4).data;
      const out = [];
      for (const k of [0, 12, 40, 52]) out.push([d[k], d[k + 1], d[k + 2]]);
      return out;
    } catch { return null; }
  }
  // Colour psychology. The artwork sets the hue; the hour bends it (soft warm light in the morning, clean neutral
  // light midday, golden in the evening, dim and low in blue at night so it doesn't fight your sleep); vivid
  // artwork drifts a little faster, muted artwork calmer; it holds still while paused.
  const DAYPARTS = [
    // [from hour, tone rgb, how much tone to mix in, brightness, blue kept]
    [5, [255, 176, 110], 0.15, 1.05, 0.96],  // morning: warm, gentle sunrise light
    [11, [200, 215, 235], 0.1, 1.08, 1],     // midday: clean, neutral, bright
    [16, [255, 150, 90], 0.16, 1.0, 0.92],   // golden hour / evening: warm amber
    [20, [120, 70, 60], 0.12, 0.86, 0.82],   // night: a little dimmer and warmer, the song's colour still clear
  ];
  const daypart = () => {
    const h = new Date().getHours();
    return [...DAYPARTS].reverse().find((d) => h >= d[0]) || DAYPARTS[3];
  };
  function paintFields(canvas, colors, seed) {
    const x = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    // the whole window carries the colour: a dim wash of the average first (no black corners), then the fields,
    // placed evenly round the window so every panel sits over some of the light
    const avg = [0, 1, 2].map((j) => colors.reduce((t, c) => t + c[j], 0) / colors.length);
    x.filter = 'none';
    x.fillStyle = `rgb(${avg.map((v) => Math.round(v * 0.32)).join(',')})`;
    x.fillRect(0, 0, w, h);
    x.filter = 'blur(9px) saturate(140%)';
    const spots = [[0.18, 0.3], [0.82, 0.28], [0.3, 0.8], [0.78, 0.78]];
    colors.forEach((c, i) => {
      const a = seed + i * 1.7;
      x.fillStyle = `rgba(${c.map(Math.round).join(',')},0.9)`;
      x.beginPath();
      x.ellipse(w * (spots[i % 4][0] + 0.08 * Math.cos(a)), h * (spots[i % 4][1] + 0.08 * Math.sin(a)), w * 0.38, h * 0.5, a, 0, Math.PI * 2);
      x.fill();
    });
    if (false) colors.forEach((c, i) => {
      const a = seed + i * 1.7;
      x.fillStyle = `rgba(${c.map(Math.round).join(',')},0.95)`;
      x.beginPath();
      x.ellipse(w * (0.5 + 0.4 * Math.cos(a)), h * (0.5 + 0.42 * Math.sin(a * 1.3)), w * 0.5, h * 0.62, a, 0, Math.PI * 2);
      x.fill();
    });
  }
  let auroraKey = '';
  function paintAurora() {
    if (!settings.tintWindow || stale()) return;
    const [from, tone, mix, bright, blue] = settings.circadian ? daypart() : [0, [0, 0, 0], 0, 1, 1];
    const key = JSON.stringify(auroraColors) + from + settings.circadian;
    if (key === auroraKey) return;
    auroraKey = key;
    const colors = auroraColors.map((c) => c.map((v, j) => Math.min(255, (v * (1 - mix) + tone[j] * mix) * bright * (j === 2 ? blue : 1))));
    const sat = auroraColors.reduce((s, c) => s + (Math.max(...c) - Math.min(...c)), 0) / (auroraColors.length * 255);
    ambient.style.setProperty('--drift', Math.round(80 - sat * 40) + 's');
    const back = auroraCanvases[1 - auroraFront];
    paintFields(back, colors, (Date.now() / 6e4) % 6);
    back.classList.add('on');
    auroraCanvases[auroraFront].classList.remove('on');
    auroraFront = 1 - auroraFront;
    // the same picture also becomes the page's own background, so every panel and the top bar sit on it
    // regardless of how Spotify stacks its layers
    html.style.setProperty('--tess-aurora', `url("${back.toDataURL()}")`);
    // Apple's glass takes a whisper of the scene's colour; desaturate the dominant hue so it tints without dying
    const t = colors[0];
    const lum = Math.round(t[0] * 0.2126 + t[1] * 0.7152 + t[2] * 0.0722);
    const tint = t.map((v) => Math.round(v * 0.55 + lum * 0.45));
    html.style.setProperty('--tess-glass-tint', `rgba(${tint[0]}, ${tint[1]}, ${tint[2]}, 0.16)`);
  }
  every(60000, paintAurora); // picks up the next part of the day

  // ---------------- floating playing bar ----------------
  const bar = mount(el(`
    <div id="tess-bar" role="region" aria-label="Now playing">
      <div class="tb-ctl">
        <button class="tb-shuffle" aria-label="Shuffle">${I.shuffle}</button>
        <button class="tb-prev" aria-label="Previous">${I.prev}</button>
        <button class="tb-play" aria-label="Play or pause">${I.play}</button>
        <button class="tb-next" aria-label="Next">${I.next}</button>
        <button class="tb-repeat" aria-label="Repeat">${I.repeat}</button>
      </div>
      <div class="tb-now">
        <button class="tb-art" aria-label="Open full screen player"><img alt=""></button>
        <div class="tb-meta">
          <div class="tb-title"><span></span><button class="tb-heart" aria-label="Add to playlist">${I.unsaved}</button></div>
          <div class="tb-sub tess-marquee"><span></span></div>
        </div>
        <div class="tb-prog"><i></i></div>
      </div>
      <div class="tb-tools">
        <span class="tb-quality"></span>
        <button class="tb-dj" aria-label="DJ: switch it up" title="DJ: switch it up" hidden></button>
        <button class="tb-lyrics" aria-label="Lyrics">${I.lyrics}</button>
        <button class="tb-queue" aria-label="Queue">${I.queue}</button>
        <button class="tb-devices" aria-label="Connect to a device">${I.devices}</button>
        <button class="tb-mini" aria-label="Open Miniplayer">${I.mini}</button>
        <div class="tb-vol">${I.volume}<input type="range" min="0" max="1" step="0.01" aria-label="Volume"></div>
      </div>
    </div>`));

  const q = (root, s) => root.querySelector(s);
  const saveButton = () =>
    [...document.querySelectorAll('[data-testid="now-playing-widget-v2"] button, [data-testid="now-playing-widget"] button')]
      .find((b) => /playlist|liked songs/i.test(b.getAttribute('aria-label') || ''));
  const toggleSave = () => { saveButton()?.click(); soon(syncState); later(400, syncState); };
  const afterSeek = () => soon(() => { syncProgress(); animateBarProgress(); syncState(); });

  q(bar, '.tb-play').onclick = () => P.togglePlay();
  q(bar, '.tb-prev').onclick = () => P.back();
  q(bar, '.tb-next').onclick = () => P.next();
  q(bar, '.tb-shuffle').onclick = () => { P.toggleShuffle(); soon(syncState); later(150, syncState); };
  q(bar, '.tb-repeat').onclick = () => { P.toggleRepeat(); soon(syncState); later(150, syncState); };
  q(bar, '.tb-heart').onclick = toggleSave;
  q(bar, '.tb-art').onclick = () => openNP('lyrics');
  q(bar, '.tb-lyrics').onclick = () => openNP('lyrics');
  // While the DJ plays, Spotify's own bar has a DJ button (no label, the DJ's icon) that asks the DJ to switch it up.
  // Tess shows its own copy of that button and clicks Spotify's, so it does exactly what Spotify's does.
  const stockDj = () => [...document.querySelectorAll('[data-testid="now-playing-bar"] button:not([aria-label]):not([data-testid])')]
    .find((b) => b.querySelector('svg'));
  q(bar, '.tb-dj').onclick = () => stockDj()?.click();
  q(bar, '.tb-queue').onclick = () => spotifyButton('[data-testid="control-button-queue"]')?.click();
  q(bar, '.tb-mini').onclick = () => openMini();
  q(bar, '.tb-devices').onclick = () => spotifyButton('button[aria-label="Connect to a device"]')?.click();
  q(bar, '.tb-prog').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    P.seek(Math.round(((e.clientX - r.left) / r.width) * P.getDuration()));
    afterSeek();
  };
  const barVol = q(bar, '.tb-vol input');
  barVol.oninput = () => P.setVolume(Number(barVol.value));

  // ---------------- full-screen now playing ----------------
  const ARM_SVG = '<svg class="tn-arm" viewBox="0 0 60 220" aria-hidden="true"><circle cx="30" cy="22" r="18" fill="rgba(255,255,255,.18)" stroke="rgba(255,255,255,.5)"/><circle cx="30" cy="22" r="6" fill="#ddd"/><path d="M30 22 L30 170 L44 200" stroke="#e8e8ea" stroke-width="5" fill="none" stroke-linecap="round"/><rect x="36" y="194" width="16" height="22" rx="3" fill="#cfcfd4"/></svg>';
  const np = mount(el(`
    <div id="tess-np" class="mode-lyrics" aria-hidden="true">
      <div class="tn-bg"><canvas class="tn-glow" width="128" height="72"></canvas><div class="tn-shade"></div></div>
      <div class="tn-pill tl">
        <button class="tn-close" aria-label="Close">${I.close}</button>
        <button class="tn-mini" aria-label="Open Miniplayer">${I.mini}</button>
      </div>
      <div class="tn-pill tr">
        <button class="tn-devices" aria-label="Connect to a device">${I.devices}</button>
        <input class="tn-vol" type="range" min="0" max="1" step="0.01" aria-label="Volume">
        <span class="tn-volicon">${I.volume}</span>
        <div class="tn-look" role="radiogroup" aria-label="Full screen look"><button data-look="cover">Artwork</button><button data-look="canvas">Video</button><button data-look="vinyl">Vinyl</button></div>
        <button class="tn-gear" aria-label="Tess Music settings">${I.gear}</button>
      </div>
      <div class="tn-stage">
        <div class="tn-player">
          <div class="tn-flow" aria-hidden="true"></div>
          <div class="tn-disc"><div class="tn-cover"><img alt=""><video muted loop playsinline></video><i class="tn-spindle"></i></div>${ARM_SVG}</div>
          <div class="tn-meta">
            <div class="tn-text"><h2></h2><p class="tess-marquee"><span></span></p></div>
            <button class="tn-round tn-heart" aria-label="Add to playlist">${I.unsaved}</button>
            <button class="tn-round tn-more" aria-label="Go to album">${I.more}</button>
          </div>
          <div class="tn-scrub"><i></i><div class="tn-ribbon"></div><span class="tn-peek"></span></div>
          <div class="tn-times"><span class="tn-cur">0:00</span><span class="tn-quality"></span><span class="tn-rem">-0:00</span></div>
          <div class="tn-btns">
            <button class="tn-shuffle tn-sm" aria-label="Shuffle">${I.shuffle}</button>
            <button class="tn-prev" aria-label="Previous">${I.prev}</button>
            <button class="tn-play" aria-label="Play or pause">${I.pause}</button>
            <button class="tn-next" aria-label="Next">${I.next}</button>
            <button class="tn-repeat tn-sm" aria-label="Repeat">${I.repeat}</button>
          </div>
        </div>
        <div class="tn-lyrics"><div class="tn-lines"></div><div class="tn-note"></div>
          <div class="tn-sync" aria-label="Lyrics timing"><button data-d="-0.5" aria-label="Lyrics earlier">−</button><button class="tn-sync-now" aria-label="Lyrics follow the song">In sync</button><button data-d="0.5" aria-label="Lyrics later">+</button></div>
        </div>
        <div class="tn-queue"><h4>Playing Next</h4><div class="tn-qlist"></div></div>
      </div>
      <div class="tn-pill bl tn-nolyr" hidden>${I.lyrics}<span>No lyrics for this song</span></div>
      <div class="tn-pill br">
        <button class="tn-lyr on" aria-label="Lyrics">${I.lyrics}</button>
        <button class="tn-q" aria-label="Playing next">${I.queue}</button>
      </div>
    </div>`));

  let npOpen = false;
  // Closed, the full-screen player sleeps: once its closing animation has finished it leaves rendering entirely
  // (display: none), so its record, lyrics, video and glass cost nothing while you use the rest of the app.
  let npSleep = 0;
  let npArm = null, sideArm = null;
  function openNP(mode) {
    if (stale()) return;
    clearTimeout(npSleep);
    if (np.classList.contains('asleep')) { np.classList.remove('asleep'); void np.offsetWidth; npArm?.reset(); }
    renderFlow();
    npOpen = true;
    setMode(mode || 'lyrics');
    np.classList.add('open');
    np.setAttribute('aria-hidden', 'false');
    renderQueue();
    requestAnimationFrame(fitMarquees);
    if (np.classList.contains('has-canvas')) q(np, '.tn-cover video').play().catch(() => {});
    loop();
  }
  function closeNP() {
    npOpen = false;
    np.classList.remove('open');
    q(np, '.tn-cover video').pause();
    np.setAttribute('aria-hidden', 'true');
    clearTimeout(npSleep);
    npSleep = setTimeout(() => { if (!npOpen) np.classList.add('asleep'); }, 650);
  }
  np.classList.add('asleep');
  function setMode(m) {
    np.classList.remove('mode-lyrics', 'mode-queue', 'mode-none');
    np.classList.add('mode-' + m);
    q(np, '.tn-lyr').classList.toggle('on', m === 'lyrics');
    q(np, '.tn-q').classList.toggle('on', m === 'queue');
    if (m === 'queue') { renderQueue(); renderFlow(); }
    lastLine = -2;
    requestAnimationFrame(fitMarquees);
  }
  q(np, '.tn-close').onclick = closeNP;
  q(np, '.tn-mini').onclick = () => { closeNP(); openMini(); };
  // Artwork / Video (the song's Canvas) / Vinyl, remembered
  const npLook = () => (settings.npStyle === 'vinyl' ? 'vinyl' : settings.coverVideo ? 'canvas' : 'cover');
  const applyNpStyle = () => {
    const look = npLook();
    np.classList.toggle('vinyl', look === 'vinyl');
    np.classList.toggle('look-canvas', look === 'canvas');
    document.querySelector('.tess-cover-wrap')?.classList.toggle('look-canvas', look === 'canvas');
    npArm?.reset();
    sideArm?.reset();
    document.querySelector('.tess-cover-wrap')?.classList.toggle('vinyl', look === 'vinyl');
    document.querySelectorAll('.tn-look button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.look === look)));
    placeSideArm();
  };
  const setNpLook = (look) => {
    settings.npStyle = look === 'vinyl' ? 'vinyl' : 'cover';
    if (look !== 'vinyl') settings.coverVideo = look === 'canvas';
    saveSettings();
    applyNpStyle();
    syncTrack();
  };
  const bindLookButtons = (root) => root.querySelectorAll('.tn-look button').forEach((b) => { b.onclick = () => setNpLook(b.dataset.look); });
  bindLookButtons(np);
  applyNpStyle();

  // Vinyl tonearm: its angle is the track position (outer groove at the start, inner groove at the end), it rests
  // off the record while paused, and you can pick it up: drop it on the record to play from that spot, or lift it
  // off to pause. The same arm works on the full-screen record and the small one in the Now Playing panel.
  function createArm(host, disc, armEl, isVinyl, restGap = 26, bounds = null) {
    let REST = -28, START = 2, END = 24;
    let measured = false;
    let drag = null;
    // The stylus moves inward at an even pace, like a real groove: its distance from the record's centre goes from the
    // outer edge (song start) to the label's edge (song end) in step with the song. The arm's angle is worked out from
    // that distance; an angle moving evenly with time would leave the stylus nearly still near the label for the last
    // part of the song, because near the end of the arm's swing turning it barely changes the distance.
    // table: [angle, distance] from the outer groove to the label, distance always falling.
    let table = [[2, 1], [24, 0]];
    const angleForDist = (r) => {
      const t = table;
      if (r >= t[0][1]) return t[0][0];
      for (let i = 1; i < t.length; i++) {
        if (r >= t[i][1]) { const [a0, d0] = t[i - 1], [a1, d1] = t[i]; return a0 + (a1 - a0) * (d0 - r) / ((d0 - d1) || 1); }
      }
      return t[t.length - 1][0];
    };
    const distForAngle = (a) => {
      const t = table;
      if (a <= t[0][0]) return t[0][1];
      for (let i = 1; i < t.length; i++) {
        if (a <= t[i][0]) { const [a0, d0] = t[i - 1], [a1, d1] = t[i]; return d0 + (d1 - d0) * (a - a0) / ((a1 - a0) || 1); }
      }
      return t[t.length - 1][1];
    };
    // the pivot from the arm's unrotated box (its rotated bounding box moves as it turns)
    const pivot = () => {
      const p = armEl.parentElement.getBoundingClientRect();
      const w = armEl.clientWidth || armEl.getBBox?.().width || 0;
      const h = armEl.clientHeight || 0;
      const left = parseFloat(getComputedStyle(armEl).left) || (p.width - w);
      const top = parseFloat(getComputedStyle(armEl).top) || 0;
      return [p.left + left + w / 2, p.top + top + h * 0.1];
    };
    const armBox = (angle) => {
      const [px, py] = pivot();
      const w = armEl.clientWidth || armEl.getBBox?.().width || 0;
      const h = armEl.clientHeight || 0;
      const a = angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
      for (const [x, y] of [[-w / 2, -h * 0.1], [w / 2, -h * 0.1], [w / 2, h * 0.9], [-w / 2, h * 0.9]]) {
        const rx = px + x * c - y * s, ry = py + x * s + y * c;
        if (rx < left) left = rx;
        if (rx > right) right = rx;
        if (ry < top) top = ry;
        if (ry > bottom) bottom = ry;
      }
      return { left, right, top, bottom };
    };
    const fitRest = () => {
      REST = START - restGap;
      if (!bounds) return;
      const b = bounds();
      if (!b) return;
      const inside = (a) => {
        const box = armBox(a);
        return box.left >= b.left && box.right <= b.right && box.top >= b.top && box.bottom <= b.bottom;
      };
      if (inside(REST)) return;
      for (let a = REST; a <= START; a += 0.25) { if (inside(a)) { REST = a; return; } }
      REST = START;
    };
    function measure() {
      // rects are honest only once the player's opening scale has landed — transforms do not fire
      // ResizeObserver, so measuring mid-animation built an angle table that stayed wrong for good.
      if (getComputedStyle(host).transform !== 'none') { measured = false; return; }
      // measured on the disc box rather than the cover: the cover scales itself down while paused, and
      // a table built against that smaller record left the stylus hanging off the vinyl afterwards
      const rec = disc.getBoundingClientRect();
      if (!rec.width) { measured = false; return; }
      const [px, py] = pivot();
      const sc = (armEl.clientWidth || 96) / 60;
      const tx = (44 - 30) * sc, ty = (205 - 22) * sc;
      const cx = rec.left + rec.width / 2, cy = rec.top + rec.height / 2;
      const dist = (deg) => { const a = deg * Math.PI / 180; const x = px + tx * Math.cos(a) - ty * Math.sin(a); const y = py + tx * Math.sin(a) + ty * Math.cos(a); return Math.hypot(x - cx, y - cy); };
      // the arm swings inward as its angle grows; only the part of the swing where the distance keeps falling counts
      let dMin = -40, minD = Infinity;
      for (let d = -40; d <= 80; d += 0.25) { const r = dist(d); if (r < minD) { minD = r; dMin = d; } }
      const rOuter = rec.width / 2 * 0.95;
      const rInner = Math.max(rec.width * 0.205, minD + 2);   // the label's edge, or as close to it as the arm reaches
      const next = [];
      for (let d = -40; d <= dMin; d += 0.25) { const r = dist(d); if (r <= rOuter + 2 && r >= rInner - 0.01) next.push([d, r]); }
      if (next.length < 2) { measured = false; return; }
      table = next;
      START = angleForDist(rOuter); END = angleForDist(rInner); REST = START - restGap;
      table = [[START, rOuter], ...next.filter(([d]) => d > START && d < END), [END, rInner]];
      fitRest();
      measured = true;
    }
    // song position → stylus distance (even pace from the outer groove to the label) → arm angle
    const frac = (ms) => Math.max(0, Math.min(1, ms / (P.getDuration() || 1)));
    const angleFor = (ms) => {
      const t = table, rOut = t[0][1], rIn = t[t.length - 1][1];
      return angleForDist(rOut - (rOut - rIn) * frac(ms));
    };
    function place(ms) {
      if (drag || !isVinyl()) return;
      if (!measured) measure();
      armEl.style.transform = `rotate(${isPlaying() ? angleFor(ms) : REST}deg)`;
    }
    const pointerAngle = (e) => { const [cx, cy] = pivot(); return Math.atan2(cx - e.clientX, e.clientY - cy) * 180 / Math.PI; };
    const armAngleNow = () => parseFloat((armEl.style.transform.match(/-?[\d.]+/) || [REST])[0]);
    const releaseCapture = (id) => { try { if (armEl.hasPointerCapture?.(id)) armEl.releasePointerCapture(id); } catch {} };
    const letGo = () => {
      if (!drag) return;
      const id = drag.pointerId;
      drag = null;
      armEl.classList.remove('held');
      releaseCapture(id);
    };
    const cancelDrag = () => {
      if (!drag) return;
      letGo();
      place(safe(() => P.getProgress(), 0));
    };
    armEl.addEventListener('pointerdown', (e) => {
      if (drag) return;
      e.preventDefault();
      try { armEl.setPointerCapture(e.pointerId); } catch {}
      drag = { pointerId: e.pointerId, offset: armAngleNow() - pointerAngle(e) };
      armEl.classList.add('held');
    });
    armEl.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      const a = Math.max(REST, Math.min(END + 2, pointerAngle(e) + drag.offset));
      drag.angle = a;
      armEl.style.transform = `rotate(${a}deg)`;
    });
    armEl.addEventListener('pointerup', (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      const a = drag.angle ?? REST;
      letGo();
      if (a < START - 4 || (bounds && a <= REST + 0.5)) { if (isPlaying()) P.pause(); }
      else {
        const t = table, rOut = t[0][1], rIn = t[t.length - 1][1];
        const f = Math.max(0, Math.min(1, (rOut - distForAngle(a)) / ((rOut - rIn) || 1)));
        P.seek(Math.round(f * P.getDuration()));
        afterSeek();
        if (!isPlaying()) P.play();
      }
    });
    armEl.addEventListener('pointercancel', (e) => { if (drag && e.pointerId === drag.pointerId) cancelDrag(); });
    armEl.addEventListener('lostpointercapture', (e) => { if (drag && e.pointerId === drag.pointerId) cancelDrag(); });
    listen(window, 'blur', cancelDrag);
    listen(document, 'visibilitychange', () => { if (document.hidden) cancelDrag(); });
    onDispose(cancelDrag);
    // re-measure whenever the record changes size or the player is narrowed (queue open), not only on
    // window resize — and only a completed measurement counts, so a transient bail retried next draw
    const observer = new ResizeObserver(() => {
      if (!isVinyl()) return;
      measure();
      if (bounds && !drag) place(safe(() => P.getProgress(), 0));
    });
    observer.observe(disc); observer.observe(host);
    onDispose(() => observer.disconnect());
    return { place, reset: () => { measured = false; } };
  }
  npArm = createArm(np, q(np, '.tn-disc'), q(np, '.tn-arm'), () => np.classList.contains('vinyl'));
  function placeSideArm() {
    if (!sideArm || !coverWrap?.isConnected) return;
    sideArm.place(safe(() => P.getProgress(), 0));
  }

  // Cover Flow of the queue around the cover: what played before on the left, what's next on the right.
  // Click a card to jump to it.
  let flowSig = null;
  function renderFlow(force = false) {
    const st = safe(() => Spicetify.Platform.PlayerAPI.getState()) || {};
    const prev = (st.previousItems || []).slice(-3);
    const next = (st.nextItems || []).filter((t) => t.uri?.startsWith('spotify:track') || t.uri?.startsWith('spotify:episode')).slice(0, 4);
    const sig = [...prev, ...next].map((t) => [t.uri, t.name, t.artists?.[0]?.name, t.images?.[0]?.url || t.album?.images?.[0]?.url].join('\u0001')).join('\u0002');
    if (!force && sig === flowSig) return;
    flowSig = sig;
    const flow = q(np, '.tn-flow');
    const cards = [...prev.map((t, i) => [t, i - prev.length]), ...next.map((t, i) => [t, i + 1])];
    flow.replaceChildren(...cards.map(([t, k]) => {
      const c = el('<button class="tn-card"><img alt=""><span><b></b><small></small></span></button>');
      const a = Math.abs(k), dir = Math.sign(k);
      // fanned out to each side, turned toward the middle, further ones smaller and dimmer
      c.style.transform = `translateX(${dir * (62 + (a - 1) * 34)}%) translateZ(${-a * 160}px) rotateY(${-dir * 32}deg) scale(${1 - a * 0.08})`;
      c.style.opacity = String(1 - a * 0.25);
      c.style.zIndex = String(10 - a);
      q(c, 'img').src = imageUrl(t.images?.[0]?.url || t.album?.images?.[0]?.url || '');
      q(c, 'b').textContent = t.name || '';
      q(c, 'small').textContent = (t.artists || []).map((a) => a.name).join(', ');
      c.onclick = async () => {
        if (k < 0) { for (let n = 0; n < -k; n++) await P.back(); }
        else { for (let n = 0; n < k; n++) await P.next(); }
      };
      return c;
    }));
  }
  q(np, '.tn-devices').onclick = () => spotifyButton('button[aria-label="Connect to a device"]')?.click();
  q(np, '.tn-gear').onclick = openSettings;
  q(np, '.tn-lyr').onclick = () => setMode(np.classList.contains('mode-lyrics') ? 'none' : 'lyrics');
  q(np, '.tn-q').onclick = () => setMode(np.classList.contains('mode-queue') ? 'none' : 'queue');
  q(np, '.tn-play').onclick = () => P.togglePlay();
  q(np, '.tn-prev').onclick = () => P.back();
  q(np, '.tn-next').onclick = () => P.next();
  q(np, '.tn-shuffle').onclick = () => { P.toggleShuffle(); soon(syncState); later(150, syncState); };
  q(np, '.tn-repeat').onclick = () => { P.toggleRepeat(); soon(syncState); later(150, syncState); };
  q(np, '.tn-heart').onclick = toggleSave;
  q(np, '.tn-more').onclick = () => {
    const uri = item()?.album?.uri;
    if (uri) { closeNP(); Spicetify.Platform.History.push('/album/' + uri.split(':')[2]); }
  };
  q(np, '.tn-scrub').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    P.seek(Math.round(((e.clientX - r.left) / r.width) * P.getDuration()));
    afterSeek();
  };
  const npVol = q(np, '.tn-vol');
  npVol.oninput = () => P.setVolume(Number(npVol.value));
  listen(document, 'keydown', (e) => {
    if (!npOpen) return;
    if (e.key === 'Escape') closeNP();
    if (e.key === ' ' && e.target === document.body) { e.preventDefault(); P.togglePlay(); }
  });

  // A subtitle only scrolls when it is too long to fit; the scroll loops while it is on screen and restarts
  // from the left whenever the text changes (the animation only resets if 'scrolling' leaves and returns).
  function fitMarqueeBox(box) {
    const own = box.classList.contains('tess-marquee');
    const span = own ? box.firstElementChild : box.querySelector('[data-tess-marquee-text]');
    if (!span) return;
    const overflow = span.scrollWidth - box.clientWidth;
    if (box.dataset.txt !== span.textContent) {
      box.dataset.txt = span.textContent;
      if (own) box.classList.remove('scrolling'); else box.removeAttribute('data-tess-scrolling');
      void box.offsetWidth;
    }
    if (overflow > 4) { if (own) box.classList.add('scrolling'); else box.setAttribute('data-tess-scrolling', ''); }
    else if (own) box.classList.remove('scrolling'); else box.removeAttribute('data-tess-scrolling');
    box.style.setProperty('--tess-marquee-shift', `-${Math.max(0, overflow + 24)}px`);
  }
  function fitMarquees() {
    for (const box of document.querySelectorAll('.tess-marquee, [data-tess-marquee]')) fitMarqueeBox(box);
  }
  onDispose(() => {
    clearSideMarquee();
    sideMarqueeMut?.disconnect();
    sideMarqueeRes?.disconnect();
    document.querySelectorAll('[data-tess-marquee]').forEach((n) => {
      for (const attr of ['data-tess-marquee', 'data-tess-scrolling', 'data-txt']) n.removeAttribute(attr);
      n.style.removeProperty('--tess-marquee-shift');
    });
    document.querySelectorAll('[data-tess-marquee-text]').forEach((n) => n.removeAttribute('data-tess-marquee-text'));
  });
  listen(window, 'resize', fitMarquees);

  // ---------------- first-run welcome ----------------
  // A single glass sheet on first launch to pick the defaults; everything here is also in Settings → Theme.
  function onboarding() {
    let done = false;
    try { done = !!localStorage.getItem('tess:onboarded'); } catch {}
    if (done) return;
    const sheet = mount(el(`
      <div id="tess-welcome" role="dialog" aria-modal="true" aria-label="Welcome to Tess">
        <div class="tw-card" tabindex="-1">
          <div class="tw-step on" data-step="0">
            <div class="tw-mark"></div>
            <h1>Welcome to Tess</h1>
            <p>Spotify, redesigned. Everything Spotify has is still here; it just looks and feels new. Pick a few things and you're set.</p>
          </div>
          <div class="tw-step" data-step="1">
            <h2>Full-screen player</h2>
            <p>What fills the left side when you open a song full screen.</p>
            <div class="tw-choices" data-key="look">
              <button data-v="cover"><i class="tw-ill tw-cover"></i>Artwork</button>
              <button data-v="canvas"><i class="tw-ill tw-video"></i>Video</button>
              <button data-v="vinyl"><i class="tw-ill tw-vinyl"></i>Vinyl</button>
            </div>
          </div>
          <div class="tw-step" data-step="2">
            <h2>The window</h2>
            <div class="tw-toggles">
              <label><span><b>Colour from the music</b><small>The window takes on the colours of what's playing.</small></span><input type="checkbox" data-key="tintWindow"></label>
              <label><span><b>Follow the time of day</b><small>Warm mornings, neutral afternoons, low blue at night.</small></span><input type="checkbox" data-key="circadian"></label>
              <label><span><b>Moving artist pages</b><small>Artist pages open on a looping video when there is one.</small></span><input type="checkbox" data-key="artistVideo"></label>
              <label><span><b>Live lyrics beside the music</b><small>Synced lyrics in the Now Playing panel.</small></span><input type="checkbox" data-key="sideLyrics"></label>
            </div>
          </div>
          <div class="tw-step" data-step="3">
            <h2>You're all set</h2>
            <p>Press <kbd>⌘</kbd><kbd>K</kbd> to search anything, drag the record arm in Vinyl mode, and use the miniplayer button in the bar for a player that floats over every app. Settings → Theme has everything else.</p>
          </div>
          <footer><span class="tw-dots"><i></i><i></i><i></i><i></i></span><button class="tw-skip">Skip</button><button class="tw-next">Continue</button></footer>
        </div>
      </div>`));
    let step = 0;
    const steps = sheet.querySelectorAll('.tw-step');
    const show = () => {
      steps.forEach((s, i) => s.classList.toggle('on', i === step));
      sheet.querySelectorAll('.tw-dots i').forEach((d, i) => d.classList.toggle('on', i === step));
      sheet.querySelector('.tw-next').textContent = step === steps.length - 1 ? 'Start listening' : 'Continue';
    };
    const look = () => (settings.npStyle === 'vinyl' ? 'vinyl' : settings.coverVideo ? 'canvas' : 'cover');
    sheet.querySelectorAll('[data-key="look"] button').forEach((b) => {
      b.setAttribute('aria-checked', String(b.dataset.v === look()));
      b.onclick = () => {
        settings.npStyle = b.dataset.v === 'vinyl' ? 'vinyl' : 'cover';
        if (b.dataset.v !== 'vinyl') settings.coverVideo = b.dataset.v === 'canvas';
        sheet.querySelectorAll('[data-key="look"] button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      };
    });
    sheet.querySelectorAll('input[data-key]').forEach((i) => { i.checked = !!settings[i.dataset.key]; i.onchange = () => { settings[i.dataset.key] = i.checked; }; });
    const onKey = (e) => {
      if (e.key !== 'Escape' && e.key !== 'Tab') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return finish();
      const order = [...sheet.querySelectorAll('.tw-step.on button, .tw-step.on input, footer button')];
      const i = order.indexOf(document.activeElement);
      order[i < 0 ? (e.shiftKey ? order.length - 1 : 0) : (i + (e.shiftKey ? order.length - 1 : 1)) % order.length].focus();
    };
    listen(document, 'keydown', onKey, true);
    const previous = document.activeElement;
    const finish = () => {
      document.removeEventListener('keydown', onKey, true);
      saveSettings(); applySettings(); applyNpStyle(); syncTrack(); onRoute();
      // a brand-new user has just seen everything; don't greet them with this release's note straight after
      try { localStorage.setItem('tess:onboarded', '1'); localStorage.setItem('tess:seen-release', WHATS_NEW.id); } catch {}
      sheet.classList.add('bye');
      setTimeout(() => sheet.remove(), 400);
      if (previous?.isConnected && previous !== document.body) previous.focus({ preventScroll: true });
    };
    sheet.querySelector('.tw-next').onclick = () => { if (step < steps.length - 1) { step++; show(); } else finish(); };
    sheet.querySelector('.tw-skip').onclick = finish;
    show();
    sheet.querySelector('.tw-card').focus({ preventScroll: true });
  }

  // ---------------- what's new (once per release) ----------------
  // Shown on launch for people who finished the welcome in an earlier release, until they close it once. Closing by
  // any route (Continue, Open Settings, Escape, Enter, the backdrop) records the release id so it does not return.
  const escapeHtml = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const richText = (t) => escapeHtml(t).replace(/`([^`]+)`/g, '<code>$1</code>');
  function whatsNew(force = false) {
    if (document.getElementById('tess-whatsnew') || document.getElementById('tess-welcome')) return;
    if (!force) {
      try {
        if (localStorage.getItem('tess:onboarded') !== '1' || localStorage.getItem('tess:seen-release') === WHATS_NEW.id) return;
      } catch { return; }
    }
    const previous = document.activeElement;
    const sheet = mount(el(`
      <div id="tess-whatsnew" role="dialog" aria-modal="true" aria-labelledby="twn-title" aria-describedby="twn-sub">
        <div class="twn-card" tabindex="-1">
          <header class="twn-head">
            <i class="twn-emblem" aria-hidden="true"></i>
            <span class="twn-pill">${richText(WHATS_NEW.eyebrow)}</span>
            <h1 id="twn-title">${richText(WHATS_NEW.title)}</h1>
            <p id="twn-sub">${richText(WHATS_NEW.subtitle)}</p>
          </header>
          <ul class="twn-list" tabindex="0" aria-label="What's new highlights">${WHATS_NEW.highlights.map((h) => `
            <li class="twn-row" data-tint="${escapeHtml(h.tint)}">
              <span class="twn-well"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${h.icon}</svg></span>
              <div><h2>${richText(h.title)}</h2><p>${richText(h.text)}</p></div>
            </li>`).join('')}
          </ul>
          <footer class="twn-foot"><button class="twn-secondary" type="button">Open Settings</button><button class="twn-primary" type="button">Continue</button></footer>
        </div>
      </div>`));
    const card = sheet.querySelector('.twn-card');
    const list = sheet.querySelector('.twn-list');
    const [settingsBtn, continueBtn] = sheet.querySelectorAll('footer button');
    let closing = false;
    const close = (toSettings = false) => {
      if (closing) return;
      closing = true;
      try { localStorage.setItem('tess:seen-release', WHATS_NEW.id); } catch {}
      document.removeEventListener('keydown', onKey, true);
      sheet.classList.add('bye');
      setTimeout(() => sheet.remove(), 400);
      if (toSettings) openSettings();
      else if (previous?.isConnected && previous !== document.body) { try { previous.focus({ preventScroll: true }); } catch {} }
    };
    // captured on the document so Escape/Enter work wherever focus is, and Spotify's own shortcuts don't also fire
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); close(document.activeElement === settingsBtn); }
      else if (e.key === 'Tab') {
        // keep focus inside the sheet (including the scrollable highlights list on short windows)
        const order = [list, settingsBtn, continueBtn].filter(Boolean);
        const i = order.indexOf(document.activeElement);
        e.preventDefault();
        const next = i < 0 ? (e.shiftKey ? order.length - 1 : 0) : (i + (e.shiftKey ? order.length - 1 : 1)) % order.length;
        order[next].focus();
      }
    }
    document.addEventListener('keydown', onKey, true);
    onDispose(() => document.removeEventListener('keydown', onKey, true));
    sheet.addEventListener('click', (e) => { if (e.target === sheet) close(); });
    settingsBtn.onclick = () => close(true);
    continueBtn.onclick = () => close();
    card.focus({ preventScroll: true });
  }

  // ---------------- liquid glass ----------------
  // Apple's Liquid Glass bends what's behind it near its edges (a lens), keeps the middle clear, and catches light on
  // the rim. Each glass surface gets a displacement map drawn for its own size and corner radius: red/green encode how
  // far to push each pixel, strongest in a band along the edge and zero in the centre. The filter is used as the
  // element's backdrop-filter, so it refracts the real content underneath, then softly blurs and saturates it.
  const svgNS = 'http://www.w3.org/2000/svg';
  const glassDefs = document.createElementNS(svgNS, 'svg');
  glassDefs.setAttribute('width', '0');
  glassDefs.setAttribute('height', '0');
  glassDefs.style.position = 'absolute';
  mount(glassDefs);
  function lensMap(w, h, r, edge) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    const img = x.createImageData(w, h);
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        // distance to the rounded-rect border, and the outward normal there
        const qx = Math.max(Math.abs(px + 0.5 - w / 2) - (w / 2 - r), 0);
        const qy = Math.max(Math.abs(py + 0.5 - h / 2) - (h / 2 - r), 0);
        const inside = r - Math.hypot(qx, qy);
        const d = Math.min(inside, Math.min(px, w - px, py, h - py) + (qx || qy ? 0 : 0));
        const t = Math.max(0, 1 - Math.max(0, d) / edge); // 1 at the edge, 0 past the band
        const k = t * t * (3 - 2 * t);                     // smooth falloff
        let nx = Math.sign(px + 0.5 - w / 2) * (qx ? qx / (Math.hypot(qx, qy) || 1) : (Math.abs(px + 0.5 - w / 2) > w / 2 - edge ? 1 : 0));
        let ny = Math.sign(py + 0.5 - h / 2) * (qy ? qy / (Math.hypot(qx, qy) || 1) : (Math.abs(py + 0.5 - h / 2) > h / 2 - edge ? 1 : 0));
        const i = (py * w + px) * 4;
        // pull the edge inward: samples come from further inside, which magnifies/bends like a thick lens
        img.data[i] = 128 - nx * k * 127;
        img.data[i + 1] = 128 - ny * k * 127;
        img.data[i + 2] = 128;
        img.data[i + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0);
    return c.toDataURL();
  }
  const glassCache = new Map();
  function glassFilter(w, h, r) {
    w = Math.max(8, Math.round(w)); h = Math.max(8, Math.round(h)); r = Math.min(Math.round(r), Math.floor(Math.min(w, h) / 2));
    const key = `${w}x${h}r${r}`;
    if (glassCache.has(key)) return glassCache.get(key);
    const id = 'tess-glass-' + glassCache.size;
    const f = document.createElementNS(svgNS, 'filter');
    f.setAttribute('id', id);
    f.setAttribute('x', '0'); f.setAttribute('y', '0'); f.setAttribute('width', '100%'); f.setAttribute('height', '100%');
    f.setAttribute('color-interpolation-filters', 'sRGB');
    f.innerHTML = `
      <feImage href="${lensMap(w, h, r, Math.min(22, Math.min(w, h) / 2.4))}" x="0" y="0" width="${w}" height="${h}" result="map"/>
      <feDisplacementMap in="SourceGraphic" in2="map" scale="${Math.min(70, Math.min(w, h) * 1.2)}" xChannelSelector="R" yChannelSelector="G" result="r"/>
      <feDisplacementMap in="SourceGraphic" in2="map" scale="${Math.min(62, Math.min(w, h) * 1.05)}" xChannelSelector="R" yChannelSelector="G" result="g"/>
      <feDisplacementMap in="SourceGraphic" in2="map" scale="${Math.min(54, Math.min(w, h) * 0.9)}" xChannelSelector="R" yChannelSelector="G" result="b"/>
      <feColorMatrix in="r" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="rr"/>
      <feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="gg"/>
      <feColorMatrix in="b" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="bb"/>
      <feBlend in="rr" in2="gg" mode="screen" result="rg"/>
      <feBlend in="rg" in2="bb" mode="screen" result="bent"/>
      <feGaussianBlur in="bent" stdDeviation="0.9" result="soft"/>
      <feColorMatrix in="soft" type="saturate" values="1.8"/>`;
    glassDefs.appendChild(f);
    glassCache.set(key, id);
    return id;
  }
  const GLASS = '#tess-bar, #tess-np .tn-pill, #global-nav-bar form[role="search"], #global-nav-bar button[aria-label="Home"], .tess-hero-switch, #tess-spot .ts-panel, .tess-side-look';
  const glassed = new WeakMap();
  const glassObserver = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const r = target.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      const radius = parseFloat(getComputedStyle(target).borderTopLeftRadius) || 0;
      const id = glassFilter(r.width, r.height, Math.min(radius, r.height / 2));
      target.style.setProperty('--tess-lens', `url(#${id})`);
    }
  });
  onDispose(() => glassObserver.disconnect());
  const applyGlass = (change) => {
    const c = change || fullChange();
    const add = (n) => {
      if (!n || n.nodeType !== 1 || glassed.has(n)) return;
      glassed.set(n, true);
      n.classList.add('tess-liquid');
      glassObserver.observe(n);
    };
    if (c.full) { for (const n of document.querySelectorAll(GLASS)) add(n); return; }
    for (const n of [...c.added, ...c.changed]) {
      if (n.matches?.(GLASS)) add(n);
      if (n.firstElementChild) for (const m of n.querySelectorAll(GLASS)) add(m);
    }
  };

  // ---------------- Tess miniplayer ----------------
  // A small always-on-top window (Document Picture-in-Picture, the same thing Spotify's own miniplayer uses):
  // the artwork fills it, controls float on liquid glass, the current lyric line sits on top. It resizes from a
  // square "tile" to a slim "strip" depending on how you shape the window.
  let mini = null;
  // Tess Mini (the native app) floats over every app and Space; fall back to the in-app window if it isn't installed
  const MINI = 'http://127.0.0.1:38411';
  let nativeMini = false;
  let miniKey = '';
  // Mini mints a token at launch. Only Spotify's page can read it; every later call sends it back.
  async function miniReady(refresh = false) {
    if (miniKey && !refresh) return true;
    try {
      const res = await fetch(MINI + '/token', { mode: 'cors' });
      if (!res.ok) return false;
      const body = await res.json();
      if (typeof body.k !== 'string' || !body.k) return false;
      if (miniKey && miniKey !== body.k) resetSupportCursor();
      miniKey = body.k;
      nativeMini = true;
      return true;
    } catch { return false; }
  }
  function miniURL(path) { return `${MINI}${path}?k=${encodeURIComponent(miniKey)}`; }
  let askingSpotify = false; // Tess's own click on Spotify's button, which the click listener below must let through
  async function openMini() {
    try {
      if (!await miniReady(true)) throw new Error('no mini');
      await fetch(miniURL('/toggle'), { mode: 'no-cors' });
      nativeMini = true; pushedLinesFor = ''; pushedLine = null; renderRibbon(); return;
    } catch { nativeMini = false; }
    if (stale()) return;
    if (mini && !mini.closed) { mini.focus(); return; }
    if (!window.documentPictureInPicture) {
      askingSpotify = true;
      try { spotifyButton('[data-testid="pip-toggle-button"]')?.click(); } finally { askingSpotify = false; }
      return;
    }
    mini = await documentPictureInPicture.requestWindow({ width: 340, height: 380 });
    if (stale()) return mini.close();
    const d = mini.document;
    const css = d.createElement('style');
    css.textContent = MINI_CSS;
    d.head.appendChild(css);
    d.body.innerHTML = `
      <div class="m-art"><img alt=""><div class="m-glow"></div></div>
      <div class="m-lyric"></div>
      <div class="m-glass">
        <div class="m-text"><b></b><small></small></div>
        <div class="m-prog"><i></i></div>
        <div class="m-ctl">
          <button class="m-prev" aria-label="Previous">${I.prev}</button>
          <button class="m-play" aria-label="Play or pause">${I.pause}</button>
          <button class="m-next" aria-label="Next">${I.next}</button>
        </div>
      </div>`;
    const mq = (sel) => d.querySelector(sel);
    mq('.m-prev').onclick = () => P.back();
    mq('.m-next').onclick = () => P.next();
    mq('.m-play').onclick = () => P.togglePlay();
    mq('.m-prog').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); P.seek(Math.round(((e.clientX - r.left) / r.width) * P.getDuration())); afterSeek(); };
    mq('.m-art').ondblclick = () => { window.focus(); openNP('lyrics'); };
    const sync = () => {
      if (!mini || mini.closed) return;
      mq('.m-art img').src = artUrl();
      mq('.m-text b').textContent = item()?.name || meta().title || '';
      mq('.m-text small').textContent = meta().artist_name || '';
      mq('.m-play').innerHTML = isPlaying() ? I.pause : I.play;
    };
    const tick = () => {
      if (!mini || mini.closed) return;
      const ms = P.getProgress();
      mq('.m-prog i').style.width = Math.min(100, (ms / (P.getDuration() || 1)) * 100) + '%';
      const i = lyrics.lines.length && lyrics.sync !== 'UNSYNCED' ? lineAt(ms + 120) : -1;
      const text = i >= 0 ? lyrics.lines[i].text : '';
      if (mq('.m-lyric').textContent !== text) mq('.m-lyric').textContent = text;
      d.body.classList.toggle('strip', mini.innerHeight < 200);
    };
    sync();
    const id = setInterval(tick, 250);
    P.addEventListener('songchange', sync);
    P.addEventListener('onplaypause', sync);
    mini.addEventListener('pagehide', () => { clearInterval(id); P.removeEventListener('songchange', sync); P.removeEventListener('onplaypause', sync); mini = null; });
  }
  onDispose(() => { try { mini?.close(); } catch {} });
  const MINI_CSS = `
    *{box-sizing:border-box;margin:0}
    html,body{height:100%;background:#0b0b0e;color:#fff;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",sans-serif;overflow:hidden;user-select:none}
    .m-art{position:absolute;inset:0}
    .m-art img{width:100%;height:100%;object-fit:cover;display:block}
    .m-glow{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.25),transparent 30%,transparent 45%,rgba(0,0,0,.55))}
    .m-lyric{position:absolute;left:16px;right:16px;top:14px;font-weight:750;font-size:17px;line-height:1.25;text-shadow:0 2px 14px rgba(0,0,0,.6);transition:opacity .3s}
    .m-lyric:empty{opacity:0}
    .m-glass{position:absolute;left:10px;right:10px;bottom:10px;padding:12px 14px 10px;border-radius:22px;
      background:linear-gradient(180deg,rgba(255,255,255,.16),rgba(255,255,255,.06));
      -webkit-backdrop-filter:blur(26px) saturate(1.9);backdrop-filter:blur(26px) saturate(1.9);
      box-shadow:inset 0 1px 0 rgba(255,255,255,.35),inset 0 -1px 0 rgba(0,0,0,.2),inset 0 0 0 1px rgba(255,255,255,.12),0 10px 30px rgba(0,0,0,.35)}
    .m-text{display:flex;flex-direction:column;gap:2px;min-width:0}
    .m-text b,.m-text small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .m-text b{font-size:15px;font-weight:700}
    .m-text small{font-size:12.5px;color:rgba(255,255,255,.75)}
    .m-prog{position:relative;height:4px;margin:10px 0 8px;border-radius:2px;background:rgba(255,255,255,.25);cursor:pointer}
    .m-prog::before{content:"";position:absolute;inset:-7px 0}
    .m-prog i{display:block;height:100%;width:0;border-radius:2px;background:#fff}
    .m-ctl{display:flex;justify-content:center;align-items:center;gap:30px}
    button{all:unset;cursor:pointer;display:grid;place-items:center;color:#fff;transition:transform .2s}
    button:active{transform:scale(.88)}
    .m-play svg{width:20px;height:22px}
    body.strip .m-lyric{display:none}
    body.strip .m-glass{top:8px;bottom:8px;left:8px;right:8px;display:grid;grid-template-columns:1fr auto;grid-template-rows:auto auto;align-items:center;column-gap:12px;padding:8px 14px}
    body.strip .m-prog{grid-column:1/-1;margin:6px 0 0}
    body.strip .m-ctl{gap:18px}
  `;

  // ---------------- lyrics (Spotify's own, time-synced) ----------------
  let lyrics = { uri: null, sync: 'NONE', lines: [] };
  let clearLyrics = 0;
  let lastLine = -2;
  const linesEl = q(np, '.tn-lines');
  const noteEl = q(np, '.tn-note');

  // a user's fixes to fallback lyrics, kept per track so his version wins every later play
  const lyricEdits = (() => { try { return JSON.parse(localStorage.getItem('tess:lyricEdits') || '{}'); } catch { return {}; } })();
  const saveLyricEdits = () => { try { localStorage.setItem('tess:lyricEdits', JSON.stringify(lyricEdits)); } catch {} };
  // LRCLIB carries synced lyrics for plenty of songs Spotify has none for; the answer is trusted only
  // when its duration matches the track within two seconds, so a wrong-song hit can't slip in
  async function lrcLibLines() {
    try {
      const t = item(), m = meta();
      const track = m.title || t?.name || '';
      const artist = m.artist_name || (t?.artists || []).map((a) => a.name).join(', ') || '';
      const album = m.album_title || t?.album?.name || '';
      const dur = Math.round((P.getDuration() || Number(m.duration) || t?.duration?.milliseconds || 0) / 1000);
      if (!track || !artist || !dur) return null;
      const ask = (withAlbum) => {
        const q = new URLSearchParams({ artist_name: artist, track_name: track, duration: String(dur) });
        if (withAlbum && album) q.set('album_name', album);
        return fetch(`https://lrclib.net/api/get?${q}`, { signal: AbortSignal.timeout(6000) })
          .then((r) => (r.ok ? r.json() : null)).catch(() => null);
      };
      const valid = (j) => j && !j.instrumental && j.syncedLyrics && Number.isFinite(j.duration) && Math.abs(j.duration - dur) <= 2;
      let j = await ask(true);
      if (!valid(j) && album) j = await ask(false);
      if (!valid(j)) return null;
      const out = [];
      for (const raw of j.syncedLyrics.split('\n')) {
        const m = raw.match(/\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)/);
        if (m && m[3].trim()) out.push({ start: (+m[1] * 60 + +m[2]) * 1000, text: m[3].trim() });
      }
      out.forEach((l, i) => { l.end = out[i + 1]?.start ?? P.getDuration(); });
      return out.length ? out : null;
    } catch { return null; }
  }

  async function loadLyrics(tries = 0) {
    const uri = item()?.uri;
    clearTimeout(clearLyrics);
    if (!uri) {
      // the player can look empty for a moment between songs, so only a player that stays empty clears the words
      clearLyrics = later(1000, () => {
        if (item()?.uri) return;
        lyrics = { uri: null, sync: 'NONE', lines: [] };
        renderLyrics();
      });
      return;
    }
    if (uri === lyrics.uri) return;
    const mine = lyrics = { uri, sync: 'LOADING', lines: [] };
    np.classList.remove('no-lyrics');
    q(np, '.tn-nolyr').hidden = true;
    linesEl.innerHTML = '';
    noteEl.textContent = '';
    lastLine = -2;
    let res = null;
    try {
      const id = uri.split(':')[2];
      // a request that never settles would leave the stage on its cleared, half-empty state for good
      res = await within(8000, Spicetify.CosmosAsync.get(
        `https://spclient.wg.spotify.com/color-lyrics/v2/track/${id}?format=json&vocalRemoval=false&market=from_token`
      ));
    } catch {}
    // the player item can flicker empty between reads; a momentarily unreadable item is still this track —
    // only a DIFFERENT uri means the song really moved on
    const curUri = item()?.uri;
    if (curUri === uri || !curUri) {
      const raw = res?.lyrics?.lines || [];
      let lines = raw.map((l, i) => ({
        start: Number(l.startTimeMs),
        end: Number(raw[i + 1]?.startTimeMs ?? P.getDuration()),
        text: (l.words || '').trim(),
      }));
      let source = 'spotify';
      if (!lines.length) {
        const lrc = await lrcLibLines();
        if (lrc) { lines = lrc; source = 'lrclib'; }
      }
      if (lyrics !== mine) return; // a newer load took over while this one waited
      if (item()?.uri === uri || !item()?.uri) {
        // his saved fixes apply on top of whatever source served the lines, so they always win
        const edits = lyricEdits[uri];
        if (edits) for (const [i, e] of Object.entries(edits)) {
          const l = lines[+i];
          if (!l) continue;
          if (e.text != null) l.text = e.text;
          if (e.start != null) { l.start = e.start; if (lines[+i - 1]) lines[+i - 1].end = e.start; }
        }
        lyrics = {
          uri,
          source,
          editable: source === 'lrclib',
          sync: lines.length ? (source === 'lrclib' ? 'LINE_SYNCED' : res?.lyrics?.syncType || 'UNSYNCED') : 'NONE',
          lines,
        };
      }
    }
    // the track (or the player state behind it) moved while the fetch was out: reloading for what is
    // actually playing is the only way back — returning here used to leave the right side blank for
    // good, since the uri guard above then refused every later load for this same track
    if (item()?.uri && item()?.uri !== uri) {
      if (lyrics.uri === uri) lyrics = { uri: null, sync: 'NONE', lines: [] };
      if (tries < 4 && item()?.uri) return loadLyrics(tries + 1);
    }
    renderLyrics();
  }

  // The same synced lines drive two views: the full-screen player and the card in the right panel.
  const side = el(`
    <div class="tess-side-lyrics" hidden>
      <div class="tsl-head"><span>Lyrics</span><button class="tsl-open" aria-label="Open lyrics full screen">${I.expand}</button></div>
      <div class="tsl-window"><div class="tsl-lines"></div></div>
    </div>`);
  onDispose(() => side.remove());
  const views = [
    { lines: linesEl, last: -2, active: () => npOpen && np.classList.contains('mode-lyrics') },
    { lines: q(side, '.tsl-lines'), last: -2, active: () => side.isConnected && !npOpen },
  ];
  q(side, '.tsl-open').onclick = () => openNP('lyrics');

  function renderLyrics() {
    np.classList.toggle('unsynced', lyrics.sync === 'UNSYNCED');
    side.classList.toggle('unsynced', lyrics.sync === 'UNSYNCED');
    side.hidden = !lyrics.lines.length;
    // no lyrics: a small note in the corner, and the record, artwork or video takes the whole stage instead
    const none = !lyrics.lines.length && lyrics.sync !== 'LOADING';
    np.classList.toggle('no-lyrics', none);
    q(np, '.tn-nolyr').hidden = !none;
    noteEl.textContent = '';
    syncLabel();
    for (const v of views) {
      v.lines.innerHTML = '';
      v.lines.style.transform = '';
      v.last = -2;
      for (let li = 0; li < lyrics.lines.length; li++) {
        const l = lyrics.lines[li];
        const isGap = !l.text || /^♪+$/.test(l.text.replace(/\s/g, ''));
        const line = el(`<div class="tn-line${isGap ? ' gap' : ''}"></div>`);
        line.textContent = isGap ? '• • •' : l.text;
        if (lyrics.sync !== 'UNSYNCED') line.onclick = () => { P.seek(l.start + 1); afterSeek(); };
        // fallback lyrics are the user's to fix: double-click edits the words and lets the timing be nudged
        if (lyrics.editable && !isGap) {
          line.title = 'Double-click to fix this line';
          line.ondblclick = () => editLyricLine(line, li, l);
        }
        v.lines.appendChild(line);
      }
    }
    lastLine = -2;
    renderRibbon();
  }

  // Inline fix for one line: words on the left, a timing nudge on the right; saved fixes land in
  // lyricEdits so they win over every later fetch of the same song
  function editLyricLine(lineEl, idx, l) {
    if (lineEl.querySelector('.tn-edit')) return;
    const uri = lyrics.uri;
    let start = l.start;
    const row = el(`<div class="tn-edit">
      <input type="text" value="">
      <div class="tn-edit-time"><button data-d="-500">−½s</button><span></span><button data-d="500">+½s</button></div>
      <button class="tn-edit-save" aria-label="Save lyric fix">${I.check || '✓'}</button>
    </div>`);
    const input = row.querySelector('input');
    const readout = row.querySelector('.tn-edit-time span');
    input.value = l.text;
    const fmt = () => { readout.textContent = (start / 1000).toFixed(1) + 's'; };
    fmt();
    row.querySelectorAll('.tn-edit-time button').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); start = Math.max(0, start + +b.dataset.d); fmt(); }; });
    const save = (e) => {
      e?.stopPropagation?.();
      (lyricEdits[uri] ||= {})[idx] = { text: input.value.trim() || l.text, start: Math.round(start) };
      saveLyricEdits();
      l.text = input.value.trim() || l.text;
      l.start = Math.round(start);
      if (lyrics.lines[idx - 1]) lyrics.lines[idx - 1].end = l.start;
      renderLyrics();
    };
    row.querySelector('.tn-edit-save').onclick = save;
    input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') save(e); if (e.key === 'Escape') renderLyrics(); };
    row.onclick = (e) => e.stopPropagation();
    lineEl.textContent = '';
    lineEl.appendChild(row);
    lineEl.onclick = null;
    input.focus();
    input.select();
  }

  // The lyric ribbon: the progress bar is cut into one segment per sung line, so you can see the song's shape;
  // the line being sung glows, hovering a segment shows its words, clicking jumps there. Instrumental gaps stay thin.
  function renderRibbon() {
    // the plain glass scrubber is used everywhere now (the segmented ribbon was too busy)
    np.classList.remove('has-ribbon');
    q(np, '.tn-ribbon').replaceChildren();
    return;
    const rib = q(np, '.tn-ribbon');
    const dur = P.getDuration() || 1;
    const lines = lyrics.sync === 'LINE_SYNCED' || lyrics.sync === 'SYLLABLE_SYNCED' ? lyrics.lines.filter((l) => l.text && !/^♪+$/.test(l.text)) : [];
    np.classList.toggle('has-ribbon', lines.length > 2);
    rib.replaceChildren(...lines.map((l) => {
      const seg = document.createElement('b');
      seg.style.left = (l.start / dur * 100) + '%';
      seg.style.width = Math.max(0.4, (Math.min(l.end, l.start + 9000) - l.start) / dur * 100 - 0.35) + '%';
      seg.dataset.text = l.text;
      seg.dataset.start = l.start;
      return seg;
    }));
    pushMiniLines(lines, dur);
  }
  const scrub = q(np, '.tn-scrub');
  scrub.addEventListener('mousemove', (e) => {
    const seg = e.target.closest?.('.tn-ribbon b');
    const peek = q(np, '.tn-peek');
    if (!seg) { peek.classList.remove('on'); return; }
    peek.textContent = seg.dataset.text;
    const r = scrub.getBoundingClientRect();
    peek.style.left = Math.min(r.width - 40, Math.max(40, e.clientX - r.left)) + 'px';
    peek.classList.add('on');
  });
  scrub.addEventListener('mouseleave', () => q(np, '.tn-peek').classList.remove('on'));
  function markRibbon(ms) {
    const rib = q(np, '.tn-ribbon');
    for (const seg of rib.children) {
      const st = +seg.dataset.start;
      seg.classList.toggle('past', st <= ms);
    }
    const i = lyrics.lines.length ? lineAt(ms + 120) : -1;
    const cur = i >= 0 ? String(lyrics.lines[i].start) : '';
    for (const seg of rib.children) seg.classList.toggle('on', seg.dataset.start === cur);
  }
  let pushedLinesFor = '';
  function pushMiniLines(lines, dur) {
    if (!nativeMini || pushedLinesFor === lyrics.uri) return;
    pushedLinesFor = lyrics.uri;
    const body = JSON.stringify({ d: dur, l: lines.map((l) => [l.start, Math.min(l.end, l.start + 9000)]) });
    fetch(miniURL('/lines'), { method: 'POST', mode: 'no-cors', body }).catch(() => {});
  }

  function lineAt(ms) {
    let lo = 0, hi = lyrics.lines.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lyrics.lines[mid].start <= ms) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  let pushedLine = null;
  function pushMiniLyric(text) {
    if (!nativeMini || text === pushedLine) return;
    pushedLine = text;
    fetch(miniURL('/lyric'), { method: 'POST', mode: 'no-cors', body: text }).catch(() => { nativeMini = false; });
  }
  // find out once whether Tess Mini is installed, and only then remember it as the native window
  miniReady().then((ok) => { nativeMini = ok; }).catch(() => {});
  const LEAD_MS = 120;
  // re-sync: a per-song offset you nudge with the ± buttons (remembered)
  const syncOffsets = (() => { try { return JSON.parse(localStorage.getItem('tess:lyricSync') || '{}'); } catch { return {}; } })();
  const syncOffset = () => syncOffsets[item()?.uri] || 0;
  function nudgeSync(d) {
    const u = item()?.uri; if (!u) return;
    syncOffsets[u] = Math.round(((syncOffsets[u] || 0) + d) * 10) / 10;
    if (!syncOffsets[u]) delete syncOffsets[u];
    try { localStorage.setItem('tess:lyricSync', JSON.stringify(syncOffsets)); } catch {}
    syncLabel();
    lastLine = -2;
  }
  // the middle of the timing pill: shows the offset (or "In sync"), and "Back to now" while you've scrolled away;
  // clicking it brings the lyrics straight back to the line being sung and they follow the song again
  function syncLabel() {
    const u = item()?.uri;
    const manual = views[0].manualUntil > performance.now();
    np.classList.toggle('lyr-manual', manual);
    np.querySelectorAll('.tn-sync-now').forEach((b) => {
      b.textContent = manual ? 'Back to now' : syncOffsets[u] ? `${syncOffsets[u] > 0 ? '+' : ''}${syncOffsets[u].toFixed(1)}s` : 'In sync';
    });
  }
  function backToNow() {
    const v = views[0];
    clearTimeout(v.resume);
    v.lines.style.transition = '';
    v.manualUntil = 0;
    v.last = -2;
    lastLine = -2;
    updateLyrics(P.getProgress());
    syncLabel();
  }
  np.querySelectorAll('.tn-sync button[data-d]').forEach((b) => { b.onclick = () => nudgeSync(+b.dataset.d); });
  np.querySelectorAll('.tn-sync-now').forEach((b) => { b.onclick = backToNow; });
  // scroll the lyrics yourself; they follow the song again 3 seconds after you stop
  listen(q(np, '.tn-lyrics'), 'wheel', (e) => {
    const v = views[0];
    e.preventDefault();
    v.manualOffset = Math.max(-200, Math.min(v.lines.scrollHeight, (v.manualUntil > performance.now() ? v.manualOffset : (v.lastShift || 0)) + e.deltaY));
    v.manualUntil = performance.now() + 3000;
    v.lines.style.transition = 'none';
    v.lines.style.transform = `translateY(${-v.manualOffset}px)`;
    clearTimeout(v.resume);
    v.resume = setTimeout(backToNow, 3000);
    syncLabel();
  }, { passive: false });
  function updateLyrics(ms) {
    ms += syncOffset() * 1000;
    if (!lyrics.lines.length || lyrics.sync === 'UNSYNCED') return;
    if (lastLine === -2) views.forEach((v) => (v.last = -2));
    lastLine = -1;
    const t = ms + LEAD_MS;
    const i = lineAt(t);
    pushMiniLyric(i >= 0 ? lyrics.lines[i].text : '');
    for (const v of views) {
      if (!v.active()) continue;
      const nodes = v.lines.children;
      if (i !== v.last) {
        v.last = i;
        for (let j = 0; j < nodes.length; j++) {
          const d = Math.abs(j - Math.max(i, 0));
          nodes[j].classList.toggle('on', j === i);
          nodes[j].classList.toggle('past', j < i);
          // blur only the few lines around the current one; far lines just dim (no filter, no extra GPU layer)
          nodes[j].style.filter = j === i || d > 3 ? 'none' : `blur(${(d * 0.8).toFixed(1)}px)`;
          nodes[j].classList.toggle('far', d > 3);
        }
        const target = nodes[Math.max(i, 0)];
        if (target) {
          let shift = target.offsetTop;
          // in the small panel card, never scroll past the point where the last line reaches the card's bottom,
          // so the end of a song (and its closing "• • •") still shows the final lyrics instead of empty space
          if (v.lines.classList.contains('tsl-lines')) {
            const win = v.lines.parentElement.clientHeight;
            const start = v.lines.offsetTop;
            shift = Math.max(0, Math.min(shift, v.lines.scrollHeight + start - win + 12));
          }
          v.lastShift = shift;
          if (!(v.manualUntil > performance.now())) v.lines.style.transform = `translateY(${-shift}px)`;
        }
      }
      if (i >= 0) {
        const l = lyrics.lines[i];
        const span = Math.max(400, l.end - l.start);
        const p = Math.min(1, Math.max(0, (t - l.start) / Math.min(span, 400 + l.text.length * 130)));
        nodes[i]?.style.setProperty('--p', (p * 100).toFixed(1) + '%');
      }
    }
  }

  // Spotify swaps its cover for a tall Canvas it often can't play here; Tess always shows the square cover,
  // with the Canvas looping inside it in Video mode when the setting is on, like Apple Music's animated artwork.
  const coverWrap = el(`
    <div class="tess-cover-wrap">
      <div class="tess-disc">
        <button class="tess-side-cover" aria-label="Open full screen player"><img alt=""><video class="tess-video" muted loop playsinline></video></button>
        ${ARM_SVG}
      </div>
      <div class="tn-look tess-side-look" role="radiogroup" aria-label="Now Playing panel look"><button data-look="cover">Artwork</button><button data-look="canvas">Video</button><button data-look="vinyl">Vinyl</button></div>
    </div>`);
  const sideCover = q(coverWrap, '.tess-side-cover');
  const sideArmBounds = () => {
    const panel = coverWrap.closest('.Root__right-sidebar-peek') || coverWrap.parentElement;
    if (!panel) return null;
    const r = panel.getBoundingClientRect();
    if (!r.width) return null;
    const m = 4;
    return { left: r.left + m, right: r.right - m, top: r.top + m, bottom: r.bottom - m };
  };
  sideArm = createArm(coverWrap, q(coverWrap, '.tess-disc'), q(coverWrap, '.tn-arm'), () => coverWrap.classList.contains('vinyl'), 12, sideArmBounds);
  bindLookButtons(coverWrap);
  onDispose(() => coverWrap.remove());
  onDispose(() => document.querySelectorAll('.tess-npv-root, .tess-npv-col').forEach((n) => n.classList.remove('tess-npv-root', 'tess-npv-col')));
  let sideCoverSync = 0;
  function syncSideCover() {
    const syncId = ++sideCoverSync;
    q(sideCover, 'img').src = artUrl();
    const uri = item()?.uri;
    const v = q(sideCover, 'video');
    sideCover.classList.remove('has-canvas');
    if (!sideCover.isConnected) return;
    const wantsCanvas = settings.panelVideo && npLook() === 'canvas';
    (wantsCanvas ? songVideo(uri) : Promise.resolve('')).then((fileId) => {
      if (stale() || syncId !== sideCoverSync || item()?.uri !== uri) return;
      const markCanvas = (ok) => {
        if (stale() || syncId !== sideCoverSync || item()?.uri !== uri) return;
        sideCover.classList.toggle('has-canvas', ok && v.dataset.fileId === fileId);
      };
      playCanvas(v, fileId, markCanvas).then(markCanvas);
    });
  }
  // Music videos (copy-protected, so they play in Spotify's own video view): "Switch to video" goes straight to the
  // video full screen; "Switch to audio" comes back to Tess's full-screen player instead of Spotify's lyrics view.
  const findBtn = (re) => [...document.querySelectorAll('button')].find((b) => re.test(b.getAttribute('aria-label') || b.textContent || ''));
  listen(document, 'click', (e) => {
    const b = e.target instanceof Element && e.target.closest('button');
    if (!b || b.closest('#tess-np, #tess-bar')) return;
    const label = (b.getAttribute('aria-label') || b.textContent || '').trim();
    if (/^switch to video$/i.test(label)) {
      if (npOpen) closeNP();
      waitFor(() => findBtn(/^enter full ?screen$/i), 4000).then((fs) => { if (settings.videoFullscreen !== false && !stale()) fs?.click(); });
    } else if (/^switch to audio$/i.test(label)) {
      later(350, async () => {
        if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
        const minimize = await waitFor(() => findBtn(/^(minimize|hide) now playing view$/i), 1500);
        if (stale()) return;
        minimize?.click();
        openNP('lyrics');
      });
    }
  }, true);
  // Spotify's own "Expand Now Playing view" and the lyrics buttons open Spotify's old full-screen views; Tess's instead
  listen(document, 'click', (e) => {
    const b = e.target instanceof Element && e.target.closest('button');
    const label = b?.getAttribute('aria-label') || '';
    if (b?.dataset.testid === 'pip-toggle-button' && askingSpotify) return;
    if (b?.dataset.testid === 'pip-toggle-button' && !b.closest('#tess-bar, #tess-np')) { e.preventDefault(); e.stopImmediatePropagation(); openMini(); return; }
    if (!/^(Expand Now Playing view|Lyrics|Open lyrics|Show lyrics)$/i.test(label) || b.closest('#tess-bar, #tess-np, .tess-side-lyrics')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    openNP('lyrics');
  }, true);
  listen(document, 'click', (e) => {
    if (!(e.target instanceof Element) || !e.target.closest('.Root__right-sidebar-peek [data-testid="cover-art-slot"], .tess-side-cover')) return;
    e.preventDefault();
    e.stopPropagation();
    openNP('lyrics');
  }, true);

  // Put the Tess lyrics card in place of Spotify's preview, and make the cover open the full-screen player.
  onDraw(() => {
    // fast path: everything already where it belongs
    if (coverWrap.isConnected && coverWrap.parentElement?.isConnected && (side.isConnected || !document.querySelector('.Root__right-sidebar-peek [data-testid="lyrics-npv-section"]')) && coverWrap.nextElementSibling?.classList.contains('tess-npv-col')) return;
    const spotifyLyrics = document.querySelector('.Root__right-sidebar-peek [data-testid="lyrics-npv-section"]');
    if (spotifyLyrics && side.nextElementSibling !== spotifyLyrics) {
      spotifyLyrics.before(side);
      views[1].last = -2;
    }
    // Tess owns the top of the panel: one square cover (Canvas inside it), whatever Spotify would show there
    // (cover, tall Canvas, music video). The panel's own text column stays as it is.
    // Found from the song title (always present), not the lyrics card (missing on songs without lyrics):
    // the column is the title's ancestor whose previous sibling holds Spotify's cover, Canvas or our cover.
    let column = null;
    const panel = document.querySelector('.Root__right-sidebar-peek');
    const title = panel?.querySelector('a[href^="/album/"], a[href^="/episode/"], a[href^="/show/"]');
    const start = side.isConnected && panel?.contains(side) ? side.parentElement : title;
    for (let a = start; a && a.parentElement && panel?.contains(a.parentElement); a = a.parentElement) {
      const prev = a.previousElementSibling;
      // the media slot: Spotify's cover/Canvas, or (between Canvas loads) a tall block with no text in it
      const isSlot = prev && (prev.classList.contains('tess-cover-wrap') || prev.querySelector('[data-testid="cover-art-slot"], video')
        || (prev.getBoundingClientRect().height > 120 && !prev.textContent.trim()));
      if (isSlot) { column = a; break; }
    }
    if (column) {
      const root = column.parentElement;
      column.classList.add('tess-npv-col');
      root.classList.add('tess-npv-root');
      if (root.firstElementChild !== coverWrap) { root.prepend(coverWrap); applyNpStyle(); applyGlass(); syncSideCover(); }
      // after "Switch to video" Spotify plays the music video here; let it show, framed like the cover
      const videoMode = [...column.querySelectorAll('button')].some((b) => /switch to audio/i.test(b.textContent || b.getAttribute('aria-label') || ''));
      root.classList.toggle('tess-mv-mode', videoMode);
    }
  });
  // after the step above, which marks the column it looks in
  onDraw(markSideMarquee, { roots: ['.Root__right-sidebar-peek'], attrs: ['href'] });

  // ---------------- queue ----------------
  function queueTracks() {
    const fromLink = safe(() => window.TessLink?.queue?.nextTracks?.(), null);
    if (Array.isArray(fromLink)) {
      return fromLink.filter((t) => t?.title).slice(0, 30).map((t) => ({
        uri: t.uri || '', uid: t.uid || '', title: t.title || '', artist: t.artist || '', image: imageUrl(t.image || ''),
      }));
    }
    return (Spicetify.Queue?.nextTracks || [])
      .filter((t) => t?.contextTrack?.metadata?.title || t?.name)
      .slice(0, 30)
      .map((t) => {
        const m = t.contextTrack?.metadata || t.metadata || {};
        return { uri: t.contextTrack?.uri || t.uri || '', uid: t.contextTrack?.uid || t.uid || '', title: m.title || t.name || '', artist: m.artist_name || '', image: imageUrl(m.image_url || m.image_small_url || '') };
      });
  }
  const queueSig = () => queueTracks().map((t) => [t.uri, t.uid, t.title, t.artist, t.image].join('\u0001')).join('\u0002');
  let queueRenderedSig = null;
  let queueRowEls = new Map();
  function renderQueue(force = false) {
    const list = q(np, '.tn-qlist');
    const next = queueTracks();
    const sig = next.map((t) => [t.uri, t.uid, t.title, t.artist, t.image].join('\u0001')).join('\u0002');
    if (!force && sig === queueRenderedSig) return;
    queueRenderedSig = sig;
    if (!next.length) {
      queueRowEls.clear();
      list.replaceChildren(el('<p class="tn-qempty">Nothing queued. Spotify Autoplay picks what comes next.</p>'));
      return;
    }
    const seen = new Map();
    const desired = [];
    for (const t of next) {
      const base = t.uid || t.uri || t.title;
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      const key = base + '#' + n;
      let row = queueRowEls.get(key);
      const rowSig = [t.image, t.title, t.artist].join('\u0001');
      if (!row) {
        row = el('<div class="tn-qrow"><img alt=""><div><b></b><span></span></div></div>');
        queueRowEls.set(key, row);
      }
      if (row.dataset.sig !== rowSig) {
        row.dataset.sig = rowSig;
        row.querySelector('img').src = t.image;
        row.querySelector('b').textContent = t.title;
        row.querySelector('span').textContent = t.artist || '';
      }
      desired.push(row);
    }
    const keep = new Set(desired);
    for (const [key, row] of queueRowEls) if (!keep.has(row)) { row.remove(); queueRowEls.delete(key); }
    for (let i = 0; i < desired.length; i++) { const at = list.children[i]; if (at !== desired[i]) list.insertBefore(desired[i], at || null); }
    for (const ch of [...list.children]) if (!keep.has(ch)) ch.remove();
  }

  // ---------------- canvas video ----------------
  // Spotify's built-in Chromium cannot decode the H.264 canvas MP4s, so this does what
  // Spotify's own player does: read the video manifest and feed the VP9 WebM segments to MediaSource.
  const manifestCache = new Map();
  // Downloaded segments are kept so reopening the same clip skips the network, inside a small fixed budget.
  const CANVAS_CACHE_BYTES = 8 * 1024 * 1024;
  const CANVAS_CACHE_ENTRIES = 6;
  const canvasDataCache = new Map();
  let canvasDataBytes = 0;
  const canvasControllers = new WeakMap();
  const canvasActive = new Map();
  const cancelCanvas = (video) => {
    const ctrl = canvasControllers.get(video);
    if (ctrl) { canvasControllers.delete(video); ctrl.abort(); }
  };
  function releaseCanvas(video) {
    cancelCanvas(video);
    delete video.dataset.fileId;
    try { video.pause(); } catch {}
    if (video._tessUrl) { URL.revokeObjectURL(video._tessUrl); video._tessUrl = null; }
    video.removeAttribute('src');
    try { video.load(); } catch {}
  }
  onDispose(() => {
    for (const video of new Set(canvasActive.values())) releaseCanvas(video);
    document.querySelectorAll('.tess-hero-video, .tess-video, #tess-np video').forEach((video) => releaseCanvas(video));
    canvasActive.clear();
  });
  function rememberCanvas(fileId, buffers, bytes) {
    if (!bytes || bytes > CANVAS_CACHE_BYTES) return;
    const old = canvasDataCache.get(fileId);
    if (old) { canvasDataCache.delete(fileId); canvasDataBytes -= old.bytes; }
    while (canvasDataCache.size >= CANVAS_CACHE_ENTRIES || canvasDataBytes + bytes > CANVAS_CACHE_BYTES) {
      const first = canvasDataCache.keys().next().value;
      if (first === undefined) break;
      canvasDataBytes -= canvasDataCache.get(first).bytes;
      canvasDataCache.delete(first);
    }
    canvasDataCache.set(fileId, { buffers, bytes });
    canvasDataBytes += bytes;
  }
  function recallCanvas(fileId) {
    const hit = canvasDataCache.get(fileId);
    if (!hit) return null;
    canvasDataCache.delete(fileId);
    canvasDataCache.set(fileId, hit);
    return hit;
  }
  function playCanvas(video, fileId, onState) {
    if (stale()) { releaseCanvas(video); return Promise.resolve(false); }
    if (fileId && video.dataset.fileId === fileId && video.readyState >= 2) return Promise.resolve(true);
    releaseCanvas(video);
    if (!fileId) return Promise.resolve(false);
    video.dataset.fileId = fileId;
    const ctrl = new AbortController();
    canvasControllers.set(video, ctrl);
    canvasActive.set(ctrl, video);
    return new Promise((resolve) => {
      let settled = false;
      let started = false;
      let finished = false;
      const settle = (ok) => { if (!settled) { settled = true; resolve(ok); } };
      const current = () => !ctrl.signal.aborted && !stale() && video.dataset.fileId === fileId;
      const drop = () => releaseCanvas(video);
      const start = () => {
        if (started || !current()) return;
        started = true;
        video.loop = true;
        video.muted = true;
        video.playsInline = true;
        // the full-screen player's video plays only while the player is open (openNP starts it)
        const wanted = !video.closest('#tess-np') || npOpen;
        video.autoplay = wanted;
        // don't wait on play(): it can sit unresolved while the window is in the background
        if (wanted) video.play().catch(() => {});
        onState?.(true);
        settle(true);
      };
      (async () => {
        try {
          let m = manifestCache.get(fileId);
          if (!m) {
            m = await Spicetify.CosmosAsync.get(`https://spclient.wg.spotify.com/manifests/v9/json/sources/${fileId}/options/supports_drm`);
            if (!current()) return settle(false);
            manifestCache.set(fileId, m);
            if (manifestCache.size > 40) manifestCache.delete(manifestCache.keys().next().value);
          }
          const c = m.contents[0];
          const profile = c.profiles
            .filter((p) => p.file_type === 'webm' && p.video_codec === 'vp9' && p.video_height <= 1280)
            .sort((a, b) => b.video_height - a.video_height)[0];
          if (!profile) return settle(false);
          const base = m.base_urls[0];
          const fill = (tpl, ts) => base + tpl.replace('{{profile_id}}', profile.id).replace('{{file_type}}', 'webm').replace('{{segment_timestamp}}', ts);
          const urls = [fill(m.initialization_template)];
          for (let t = 0; t * 1000 < c.end_time_millis; t += c.segment_length) urls.push(fill(m.segment_template, t));
          if (!current()) return settle(false);
          const ms = new MediaSource();
          if (!current()) return settle(false);
          video._tessUrl = URL.createObjectURL(ms);
          video.src = video._tessUrl;
          const opened = await new Promise((done) => {
            let finished = false;
            const finish = (ok) => { if (finished) return; finished = true; cleanup(); done(ok); };
            const cleanup = () => {
              ms.removeEventListener('sourceopen', onOpen);
              ms.removeEventListener('sourceclose', onClosed);
              ms.removeEventListener('sourceended', onClosed);
              video.removeEventListener('error', onClosed);
              ctrl.signal.removeEventListener('abort', onAbort);
            };
            const onOpen = () => finish(true);
            const onClosed = () => finish(false);
            const onAbort = () => finish(false);
            ms.addEventListener('sourceopen', onOpen);
            ms.addEventListener('sourceclose', onClosed);
            ms.addEventListener('sourceended', onClosed);
            video.addEventListener('error', onClosed);
            ctrl.signal.addEventListener('abort', onAbort, { once: true });
          });
          if (!opened || !current()) return settle(false);
          const sb = ms.addSourceBuffer('video/webm; codecs="vp9"');
          const append = (buf) => new Promise((done, fail) => {
            if (!current()) return done(false);
            let finished = false;
            const cleanup = () => {
              sb.removeEventListener('updateend', onEnd);
              sb.removeEventListener('error', onError);
              ms.removeEventListener('sourceclose', onClosed);
              ms.removeEventListener('sourceended', onClosed);
              video.removeEventListener('error', onClosed);
              ctrl.signal.removeEventListener('abort', onAbort);
            };
            const finish = (ok) => { if (finished) return; finished = true; cleanup(); done(ok); };
            const reject = (err) => { if (finished) return; finished = true; cleanup(); fail(err); };
            const onEnd = () => finish(true);
            const onError = () => reject(new Error('Canvas segment could not be appended'));
            const onClosed = () => reject(new Error('Canvas stream ended'));
            const onAbort = () => finish(false);
            sb.addEventListener('updateend', onEnd);
            sb.addEventListener('error', onError);
            ms.addEventListener('sourceclose', onClosed);
            ms.addEventListener('sourceended', onClosed);
            video.addEventListener('error', onClosed);
            ctrl.signal.addEventListener('abort', onAbort, { once: true });
            try { sb.appendBuffer(buf); } catch (err) { reject(err); }
          });
          const cached = recallCanvas(fileId);
          const firstPlayable = cached ? Math.min(1, cached.buffers.length - 1) : Math.min(1, urls.length - 1);
          const buffers = cached ? cached.buffers : [];
          let bytes = cached ? cached.bytes : 0;
          for (let i = 0; i < (cached ? cached.buffers.length : urls.length); i++) {
            if (!current()) return settle(false);
            let buf;
            if (cached) buf = cached.buffers[i];
            else {
              const res = await fetch(urls[i], { signal: ctrl.signal });
              if (!res.ok) throw new Error(`Canvas segment ${res.status}`);
              buf = await res.arrayBuffer();
              if (!current()) return settle(false);
              buffers.push(buf);
              bytes += buf.byteLength;
            }
            if (!(await append(buf))) return settle(false);
            if (i === firstPlayable) start();
          }
          if (!current()) return settle(false);
          if (ms.readyState === 'open') ms.endOfStream();
          if (!started) start();
          if (!cached) rememberCanvas(fileId, buffers, bytes);
          finished = true;
        } catch {
          if (settled && current()) {
            started = false;
            drop();
            onState?.(false);
          } else if (!settled) {
            if (current()) drop();
            settle(false);
          }
        } finally {
          const owns = canvasControllers.get(video) === ctrl;
          canvasActive.delete(ctrl);
          if (owns) {
            if (finished && !ctrl.signal.aborted) canvasControllers.delete(video);
            else releaseCanvas(video);
          }
        }
      })();
    });
  }

  // ---------------- state sync ----------------
  const songKey = () => [item()?.uri, item()?.name, meta().title, meta().artist_name, meta().album_title, artUrl()].join('|');
  let shownSong = '';
  function syncTrack() {
    shownSong = songKey();
    const m = meta();
    const art = artUrl();
    const title = m.title || item()?.name || '';
    const album = m.album_title || '';
    const sub = album && album.toLowerCase() !== title.toLowerCase() ? `${m.artist_name} — ${album}` : m.artist_name || '';
    q(bar, '.tb-art img').src = art;
    q(bar, '.tb-title span').textContent = title;
    q(bar, '.tb-sub span').textContent = sub;
    q(np, '.tn-cover img').src = art;
    q(np, '.tn-text h2').textContent = title;
    q(np, '.tn-text p span').textContent = sub;
    const artCss = art ? `url("${art}")` : 'none';
    np.style.setProperty('--art', artCss);
    loadArt(art).then((img) => {
      if (artUrl() !== art) return;
      npArt = img;
      paintGlow(q(np, '.tn-glow'), img, performance.now() / 1000);
      // the window tint is static: fade out, repaint, fade in
      songColors = paletteOf(img) || songColors;
      if (!artistColors) { auroraColors = songColors; paintAurora(); }
    });
    const video = q(np, '.tn-cover video');
    const uri = item()?.uri;
    np.classList.remove('has-canvas');
    const wantsCanvas = npLook() === 'canvas';
    const stillWanted = () => !stale() && item()?.uri === uri && wantsCanvas === (npLook() === 'canvas');
    (wantsCanvas ? songVideo(uri) : Promise.resolve('')).then((fileId) => {
      if (!stillWanted()) return;
      const markCanvas = (ok) => {
        if (!stillWanted()) return;
        np.classList.toggle('has-canvas', ok && video.dataset.fileId === fileId && settings.coverVideo && settings.npStyle !== 'vinyl');
        if (!ok || !npOpen) video.pause();
      };
      playCanvas(video, fileId, markCanvas).then(markCanvas);
    });
    loadLyrics();
    if (npOpen) renderFlow();
    syncSideCover();
    if (npOpen) renderQueue();
    syncState();
    requestAnimationFrame(fitMarquees);
  }

  function syncState() {
    const playing = isPlaying();
    // only touch the page when something actually changed
    const setHTML = (n, h) => { if (n.dataset.v !== h) { n.dataset.v = h; n.innerHTML = h; } };
    setHTML(q(bar, '.tb-play'), playing ? I.pause : I.play);
    setHTML(q(np, '.tn-play'), playing ? I.pause : I.play);
    np.classList.toggle('paused', !playing);
    html.classList.toggle('tess-playing', playing);
    placeSideArm();
    const shuffle = safe(() => P.getShuffle(), false);
    const repeat = safe(() => P.getRepeat(), 0);
    for (const b of [q(bar, '.tb-shuffle'), q(np, '.tn-shuffle')]) b.classList.toggle('active', !!shuffle);
    for (const b of [q(bar, '.tb-repeat'), q(np, '.tn-repeat')]) {
      b.classList.toggle('active', repeat > 0);
      b.classList.toggle('one', repeat === 2);
    }
    const sb = saveButton();
    const saved = sb ? /bright-accent/.test(sb.className) : safe(() => P.getHeart(), false);
    for (const b of [q(bar, '.tb-heart'), q(np, '.tn-heart')]) {
      b.classList.toggle('active', saved);
      setHTML(b, saved ? I.saved : I.unsaved);
      b.setAttribute('aria-label', saved ? 'Saved — change where it is saved' : 'Add to playlist');
    }
    const vol = safe(() => P.getVolume(), 0);
    barVol.value = vol;
    npVol.value = vol;
    const quality = document.querySelector('[data-testid="context-item-info-quality"]')?.textContent?.trim() || '';
    if (q(bar, '.tb-quality').textContent !== quality) q(bar, '.tb-quality').textContent = quality;
    if (q(np, '.tn-quality').textContent !== quality) q(np, '.tn-quality').textContent = quality;
    syncDj();
  }
  function syncDj() {
    const b = q(bar, '.tb-dj'), sd = stockDj();
    b.hidden = !sd;
    if (!sd) { alignDj(); return; }
    const svg = sd.querySelector('svg')?.outerHTML || '';
    if (b.dataset.icon !== svg) { b.dataset.icon = svg; b.innerHTML = svg; }
    b.style.setProperty('--dj', sd.style.backgroundColor || '');
    alignDj();
  }

  // Spotify anchors its popovers to its own hidden DJ button, so nudges like the "Want different
  // music?" hint pop up pointing at thin air. Slide the invisible stock button onto Tess's copy —
  // anything anchored to it then lands where the button is actually seen. Reset the accumulated
  // offset whenever React swaps in a fresh button node so transforms never double-count.
  let djShift = { x: 0, y: 0 };
  let djAnchor = null;
  function alignDj() {
    const sd = stockDj(), b = q(bar, '.tb-dj');
    if (sd && b.hidden) { syncDj(); return; }
    if (!sd || b.hidden) {
      if (djAnchor) { djAnchor.style.removeProperty('transform'); djAnchor = null; }
      djShift = { x: 0, y: 0 };
      return;
    }
    if (sd !== djAnchor) {
      if (djAnchor) djAnchor.style.removeProperty('transform');
      djAnchor = sd;
      djShift = { x: 0, y: 0 };
      sd.style.removeProperty('transform');
    }
    const s = sd.getBoundingClientRect(), t = b.getBoundingClientRect();
    if (!t.width || !s.width) return;
    const dx = t.left + t.width / 2 - (s.left + s.width / 2);
    const dy = t.top + t.height / 2 - (s.top + s.height / 2);
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
      djShift = { x: djShift.x + dx, y: djShift.y + dy };
      sd.style.transform = `translate(${djShift.x}px, ${djShift.y}px)`;
      // Popper/floating-ui don't observe pure CSS transforms; a resize nudges any open coachmark to re-place.
      window.dispatchEvent(new Event('resize'));
    }
  }
  onDraw(alignDj, { selectors: ['[data-testid="now-playing-bar"]', '[data-testid="now-playing-bar"] *'], attrs: ['aria-label'] });

  // React must keep its original SVG so it can reconcile and remove it on the next render.
  const PLAY_BODY = '<path d="M7.6 4.3a1.3 1.3 0 0 0-2 1.1v13.2a1.3 1.3 0 0 0 2 1.1l10.4-6.6a1.3 1.3 0 0 0 0-2.2z"/>';
  const PAUSE_BODY = '<rect x="5.5" y="4" width="4.6" height="16" rx="1.6"/><rect x="13.9" y="4" width="4.6" height="16" rx="1.6"/>';
  const STOCK_ICONS = new Map([
    ['Go back', '<path d="M14.5 5 8 12l6.5 7"/>'],
    ['Go forward', '<path d="M9.5 5 16 12l-6.5 7"/>'],
    ['Home', '<path d="M4.8 10.4 12 4l7.2 6.4"/><path d="M6.6 9.8V19h10.8V9.8"/><path d="M10.2 19v-4.6h3.6V19"/>'],
    ['Search', '<circle cx="10.4" cy="10.4" r="6.2"/><path d="m15.4 15.4 4.6 4.6"/>'],
    ['Browse', '<circle cx="12" cy="12" r="8.4"/><path d="m15.4 8.6-2.3 4.5-4.5 2.3 2.3-4.5z" fill="currentColor" stroke="none"/>'],
    ['Clear search field', '<circle cx="12" cy="12" r="8.6"/><path d="M9 9l6 6M15 9l-6 6"/>'],
    ["What's New", '<path d="M12 3.8a5 5 0 0 0-5 5v2.8l-1.6 3a.7.7 0 0 0 .62 1h11.96a.7.7 0 0 0 .62-1l-1.6-3V8.8a5 5 0 0 0-5-5z"/><path d="M10.1 18.6a2.1 2.1 0 0 0 3.8 0"/>'],
    ['Listening activity', '<circle cx="8.6" cy="8.4" r="3.1"/><path d="M3.8 19.2c.55-3.2 2.5-4.9 4.8-4.9s4.25 1.7 4.8 4.9"/><circle cx="16.4" cy="9.6" r="2.3"/><path d="M16.2 14.6c1.9.3 3.1 1.7 3.5 3.9"/>'],
    ['Create', '<path d="M12 4.6v14.8M4.6 12h14.8"/>'],
    ['Expand Your Library', '<path d="M14.5 4.5H20V10M9.5 19.5H4V14M20 4.5 13.4 11M4 19.5l6.6-6.6"/>'],
    ['Minimize Your Library', '<path d="M4.5 9.5H10V4M19.5 14.5H14V20"/>'],
    ['Collapse Your Library', '<path d="M14.5 5 8 12l6.5 7"/>'],
    ['Now playing view', '<circle cx="12" cy="12" r="8.2"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/>'],
    ['Queue', '<path d="M9 6.5h11M9 12h11M9 17.5h7"/><path d="M4 5.6v1.8M4 11.1v1.8M4 16.6v1.8" stroke-width="2.4"/>'],
    ['Connect to a device', '<path d="M6.2 16.5A8 8 0 1 1 17.8 16.5"/><path d="M8.9 13.8a4.2 4.2 0 1 1 6.2 0"/><path d="M12 15.2 15.4 20H8.6z" fill="currentColor" stroke="none"/>'],
    ['Open Miniplayer', '<rect x="3" y="4.5" width="18" height="15" rx="3.5"/><rect x="11.5" y="12" width="7" height="5" rx="1.5" fill="currentColor" stroke="none"/>'],
    ['Enter Full screen', '<path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/>'],
    ['Exit Full screen', '<path d="M4 14.5h6v6M4 9.5h6v-5M20 9.5h-6v-5M20 14.5h-6v6"/>'],
  ]);
  const FILLED_ICONS = new Set(['Browse', 'Now playing view']);
  const stockSel = [...STOCK_ICONS.keys()].map((l) => `button[aria-label="${l}"]`).join(',')
    + ', button[aria-label^="Play"], button[aria-label^="Pause"], button[aria-label*="lyrics" i]';
  const stockIcons = new Map();
  const dropStockButton = (b) => {
    const previous = stockIcons.get(b);
    if (!previous) return;
    previous.orig.removeAttribute('data-tess-orig-ico');
    previous.icon.remove();
    stockIcons.delete(b);
  };
  const styleStockButton = (b, known = false) => {
    if (!b || !b.isConnected) { dropStockButton(b); return false; }
    const previous = stockIcons.get(b);
    if (b.closest(TESS_OWNED) || (!known && !b.matches(stockSel))) { dropStockButton(b); return false; }
    const orig = b.querySelector('svg:not([data-tess-ico])');
    if (!orig) { dropStockButton(b); return false; }
    const label = b.getAttribute('aria-label');
    const [body, key, fill] = STOCK_ICONS.has(label) ? [STOCK_ICONS.get(label), label, FILLED_ICONS.has(label)]
      : /^Play($| )/.test(label) ? [PLAY_BODY, 'play', true]
      : /^Pause($| )/.test(label) ? [PAUSE_BODY, 'pause', true]
      : [I.lyrics.match(/<svg[^>]*>(.*)<\/svg>/)[1], 'lyrics', false];
    if (previous && previous.orig !== orig) previous.orig.removeAttribute('data-tess-orig-ico');
    const w = Math.min(Math.max(parseFloat(orig.getAttribute('width')) || 16, 15), 26);
    let icon = previous?.icon;
    if (icon && !icon.isConnected) icon = null;
    if (!icon || icon.dataset.tessIco !== key || icon.getAttribute('width') !== String(w)) {
      const next = el(ico(w, w, body, fill));
      if (icon) {
        for (const attr of icon.getAttributeNames()) icon.removeAttribute(attr);
        for (const { name, value } of next.attributes) icon.setAttribute(name, value);
        icon.replaceChildren(...next.childNodes);
      } else {
        icon = next;
      }
      icon.dataset.tessIco = key;
      icon.setAttribute('aria-hidden', 'true');
    }
    if (orig.getAttribute('data-tess-orig-ico') !== '1') orig.setAttribute('data-tess-orig-ico', '1');
    if (orig.nextElementSibling !== icon) orig.after(icon);
    if (!previous || previous.orig !== orig || previous.icon !== icon) stockIcons.set(b, { orig, icon });
    return true;
  };
  function restyleStockIcons(change) {
    const c = change || fullChange();
    if (c.full) {
      const active = new Set();
      for (const b of document.querySelectorAll(stockSel)) if (styleStockButton(b, true)) active.add(b);
      for (const b of [...stockIcons.keys()]) if (!active.has(b)) dropStockButton(b);
      return;
    }
    const candidates = new Set();
    const addButton = (b) => { if (b && (b.matches(stockSel) || stockIcons.has(b))) candidates.add(b); };
    for (const t of c.targets) {
      if (t.nodeType !== 1) continue;
      addButton(t.closest('button'));
      if (t.matches('button')) addButton(t);
    }
    for (const n of c.added) {
      if (n.matches?.('button')) addButton(n);
      const near = n.closest?.('button'); if (near) addButton(near);
      if (n.firstElementChild) for (const b of n.querySelectorAll('button')) addButton(b);
    }
    for (const n of c.removed) {
      if (n.matches?.('button')) dropStockButton(n);
      if (n.firstElementChild) for (const b of n.querySelectorAll('button')) dropStockButton(b);
    }
    for (const b of candidates) styleStockButton(b);
  }
  onDraw(restyleStockIcons, { roots: ['button'], attrs: ['aria-label'] });
  onDispose(() => {
    for (const { orig, icon } of stockIcons.values()) {
      orig.removeAttribute('data-tess-orig-ico');
      icon.remove();
    }
    stockIcons.clear();
  });

  // The bar's progress line moves about a pixel a second, so it is updated only when it would move a whole pixel
  // (checked twice a second, a GPU-only transform change). A smooth 60 fps animation of it, or a width change four
  // times a second, had kept the whole window redrawing for as long as anything played.
  let barScale = -1;
  function animateBarProgress() {
    const line = q(bar, '.tb-prog i');
    const dur = P.getDuration() || 1;
    const f = Math.min(1, Math.max(0, P.getProgress() / dur));
    const px = Math.round(f * (line.parentElement.clientWidth || 300));
    if (px === barScale) return;
    barScale = px;
    line.style.transform = `scaleX(${f.toFixed(4)})`;
  }
  const checkBarDrift = animateBarProgress;
  listen(document, 'visibilitychange', animateBarProgress);
  function syncProgress() {
    const ms = safe(() => P.getProgress(), 0);
    const dur = safe(() => P.getDuration(), 0) || 1;
    const pct = Math.min(100, (ms / dur) * 100) + '%';
    if (npOpen) {
      npArm.place(ms);
      markRibbon(ms);
      q(np, '.tn-scrub i').style.width = pct;
      q(np, '.tn-cur').textContent = fmt(ms);
      q(np, '.tn-rem').textContent = '-' + fmt(dur - ms);
      updateLyrics(ms);
    }
  }

  let alive = true;
  onDispose(() => { alive = false; });
  let npArt = null;
  let lastGlow = 0;
  function loop(now = performance.now()) {
    if (!npOpen || !alive) return;
    if (isPlaying() && now - lastGlow > 42) { lastGlow = now; paintGlow(q(np, '.tn-glow'), npArt, now / 1000); }
    syncProgress();
    requestAnimationFrame(loop);
  }

  let songDue = false;
  let playerDirty = false, playerQueued = false, queueDirty = false, queueQueued = false;
  const onSong = () => {
    songDue = true;
    soon(() => {
      if (stale()) return;
      if (document.hidden) { playerDirty = true; return; }
      songDue = false;
      syncTrack();
    });
  };
  // The wrapper says nothing about a song that was already loaded when it connected, or whose details came later.
  function catchMissedSong() {
    if (songDue || !item() || songKey() === shownSong) return;
    syncTrack();
    window.dispatchEvent(new Event('tess:song'));
  }
  function syncPlayerNow() {
    if (stale()) return;
    if (document.hidden) { playerDirty = true; return; }
    const key = songKey();
    if (item() && key !== shownSong) {
      syncTrack();
      window.dispatchEvent(new Event('tess:song'));
    } else syncState();
    syncProgress();
    animateBarProgress();
    if (npOpen) {
      renderFlow();
      if (!window.TessLink?.queue?.on) renderQueue();
    }
  }
  function schedulePlayerSync() {
    if (stale()) return;
    if (document.hidden) { playerDirty = true; return; }
    if (playerQueued) return;
    playerQueued = true;
    Promise.resolve().then(() => {
      playerQueued = false;
      if (stale()) return;
      if (document.hidden) { playerDirty = true; return; }
      playerDirty = false;
      syncPlayerNow();
    });
  }
  function scheduleQueueSync() {
    if (stale()) return;
    if (document.hidden) { queueDirty = true; return; }
    if (queueQueued) return;
    queueQueued = true;
    Promise.resolve().then(() => {
      queueQueued = false;
      if (stale()) return;
      if (document.hidden) { queueDirty = true; return; }
      queueDirty = false;
      if (npOpen) { renderFlow(); if (!window.TessLink?.queue?.on) renderQueue(); }
    });
  }
  const onPlayerEvent = (name) => {
    if (stale()) return;
    if (name === 'queue_update') scheduleQueueSync();
    else schedulePlayerSync();
  };
  const playerBound = new Set();
  const followPlayerEvents = () => {
    const api = safe(() => Spicetify.Platform?.PlayerAPI, null);
    if (!api) return false;
    let ok = false;
    const ems = [safe(() => api.getEvents?.(), null), safe(() => api._events, null), safe(() => api._queue?._events, null)];
    for (const em of ems) {
      const target = emitterTarget(em);
      if (!target || playerBound.has(target)) continue;
      playerBound.add(target);
      if (onEmitter(em, ['update', 'queue_update'], onPlayerEvent)) ok = true;
    }
    if (!playerBound.has('link-queue') && window.TessLink?.queue?.on) {
      const un = safe(() => window.TessLink.queue.on(() => scheduleQueueSync()), null);
      if (typeof un === 'function') { playerBound.add('link-queue'); onDispose(un); ok = true; }
    }
    return ok;
  };
  P.addEventListener('songchange', onSong);
  onDispose(() => P.removeEventListener('songchange', onSong));
  const onPlayPause = () => {
    if (stale()) return;
    if (document.hidden) { playerDirty = true; return; }
    soon(syncState);
  };
  P.addEventListener('onplaypause', onPlayPause);
  onDispose(() => P.removeEventListener('onplaypause', onPlayPause));
  // Progress/lyrics while music plays, and slow backups for a missed event; idle or hidden does no work.
  every(1000, () => {
    if (npOpen || !isPlaying()) return;
    updateLyrics(safe(() => P.getProgress(), 0));
    placeSideArm();
    checkBarDrift();
  });
  every(2000, catchMissedSong);
  every(30000, syncState);
  // coming back to the window: resume the full-screen Canvas if the player is open (Spotify pauses videos while hidden)
  const resyncPlayer = () => {
    if (stale() || document.hidden) return;
    playerDirty = false; queueDirty = false;
    catchMissedSong();
    syncPlayerNow();
    if (npOpen && np.classList.contains('has-canvas')) q(np, '.tn-cover video').play().catch(() => {});
  };
  listen(document, 'visibilitychange', () => { if (!document.hidden) resyncPlayer(); });
  listen(window, 'online', resyncPlayer);
  followPlayerEvents();
  syncTrack();
  // Requests made before Spotify could answer them came back empty and are not repeated for the same song, so ask
  // again once each service turns up. Only a slow start gets here (#220).
  let routeRetryQueued = false;
  const retryArtist = () => {
    if (routeRetryQueued) return;
    routeRetryQueued = true;
    later(0, () => {
      routeRetryQueued = false;
      if (!stale() && /^\/artist\//.test(route())) onRoute();
    });
  };
  let absent = [
    { ready: () => Spicetify.CosmosAsync, again: () => {
      if (!lyrics.lines.length) {
        lyrics = { uri: null, sync: 'NONE', lines: [] };
        loadLyrics();
      }
      syncTrack();
      retryArtist();
    } },
    { ready: () => safe(() => Spicetify.GraphQL?.Request && Spicetify.GraphQL.Definitions?.canvas), again: () => {
      syncTrack();
      for (const [uri, url] of libCoverCache) if (!url) libCoverCache.delete(uri);
      resolveMissingCovers();
      retryArtist();
    } },
    { ready: () => Spicetify.Platform.LibraryAPI, again: () => {
      safe(followLibrary);
      loadLibrary();
      window.dispatchEvent(new Event('tess:library'));
    } },
    { ready: () => safe(() => Spicetify.Platform?.PlaybackAPI), again: () => syncState() },
    { ready: () => safe(() => Spicetify.Platform?.PlayerAPI), again: () => { followPlayerEvents(); syncState(); if (npOpen) { renderFlow(); renderQueue(); } } },
    { ready: () => safe(() => Spicetify.Queue), again: () => { followPlayerEvents(); if (npOpen) { renderQueue(); renderFlow(); } } },
    { ready: () => safe(() => Spicetify.Platform?.RootlistAPI), again: () => { safe(followRootlist); if (!libItems.length) loadLibrary(); } },
    { ready: () => Spicetify.Menu?.Item, again: addMenuItem },
  ].filter((service) => !safe(service.ready));
  if (absent.length) {
    const id = setInterval(() => {
      if (stale()) return clearInterval(id);
      const arrived = absent.filter((service) => safe(service.ready));
      absent = absent.filter((service) => !arrived.includes(service));
      if (!absent.length) clearInterval(id);
      for (const service of arrived) service.again();
    }, 500);
    onDispose(() => clearInterval(id));
  }

  // ---------------- library: a timeline of what you've played ----------------
  // Your library as a listening history: Pinned first, then Today / Yesterday / This week / This month / Earlier,
  // on a thread whose node lights up on what's playing. A multi-select filter chooses which kinds of items show.
  // (The expanded and collapsed library modes stay Spotify's own.)
  const KINDS = [
    ['mine', 'Your playlists'], ['others', 'Saved playlists'], ['spotify', 'Made by Spotify'], ['blend', 'Blends'],
    ['album', 'Albums'], ['artist', 'Artists'], ['show', 'Podcasts'], ['audiobook', 'Audiobooks'],
    ['event', 'Events'], ['folder', 'Folders'], ['local', 'Local Files'],
  ];
  const kindOf = (i) => {
    if (i.type === 'playlist') {
      // Spotify generates every Blend in the 37i9dQZF1EJ… id range; trust the uri before the name
      if (i.uri?.startsWith('spotify:playlist:37i9dQZF1EJ')) return 'blend';
      const own = (i.owner?.name || i.owner?.displayName || '').toLowerCase();
      if (own === 'spotify') return / \+ /.test(i.name) ? 'blend' : 'spotify';
      return i.isOwnedBySelf ? 'mine' : 'others';
    }
    if (i.type === 'album' || i.type === 'pre-release-album') return 'album';
    if (i.type === 'concert') return 'event';
    if (i.type === 'local-files') return 'local';
    if (i.type === 'episode' || i.type === 'show') return 'show';
    return i.type;
  };
  const libFilter = new Set((() => { try { return JSON.parse(localStorage.getItem('tess:libFilter') || 'null'); } catch { return null; } })() || KINDS.map((k) => k[0]));
  const saveLibFilter = () => { try { localStorage.setItem('tess:libFilter', JSON.stringify([...libFilter])); } catch {} };

  const timeline = el(`
    <section id="tess-timeline" aria-label="Your Library">
      <header class="tt-river-head"><h2>Your Library</h2><p class="tt-river-sub"></p></header>
      <div class="tt-bar">
        <label class="tt-search"><svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5"/></svg><input type="search" placeholder="Search" aria-label="Search your library"></label>
        <button class="tt-filter" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor"><path d="M1.5 3h13l-5 6v4.5l-3 1.5V9z"/></svg><span>Show</span><i></i></button>
      </div>
      <div class="tt-pop" hidden><div class="tt-chips"></div><div class="tt-pop-foot"><button class="tt-all">All</button><button class="tt-none">None</button></div></div>
      <div class="tt-list" role="list"></div>
    </section>`);
  onDispose(() => timeline.remove());
  onDispose(() => document.querySelectorAll('.tess-lib-hidden').forEach((n) => n.classList.remove('tess-lib-hidden')));
  const ttList = q(timeline, '.tt-list');
  const ttPop = q(timeline, '.tt-pop');
  const ttSearch = q(timeline, 'input');
  let libItems = [];
  let libSig = '';
  let libLoadGen = 0;
  let libBare = true; // nothing to list (yet), so Spotify's own library shows instead of an empty column
  let libDirty = false;
  let libNeedsRefresh = false;
  let libApplyQueued = false;
  let libUrisSeen = new Set();
  let libApplyCount = 0;
  let libLastApplyMs = 0;
  let libLastSyncAt = 0;
  let libRefreshQueued = false;
  let libRootQueued = false;
  const libSigOf = (list) => list.map((i) => [i.uri, i.lastPlayedAt, i.pinned ? 1 : 0, i.name, libImage(i), i._tessFolder || ''].join('|')).join('\n');
  function scheduleLibApply() {
    if (stale()) return;
    if (document.hidden) { libDirty = true; return; }
    if (libApplyQueued) return;
    libApplyQueued = true;
    Promise.resolve().then(() => {
      libApplyQueued = false;
      if (stale()) return;
      if (document.hidden) { libDirty = true; return; }
      applyLibraryUpdate();
    });
  }
  function applyLibraryUpdate() {
    const t0 = performance.now();
    const old = libUrisSeen;
    const now = new Set(libItems.map((i) => i.uri));
    const changed = [];
    for (const u of now) if (!old.has(u)) changed.push(u);
    for (const u of old) if (!now.has(u)) changed.push(u);
    libUrisSeen = now;
    libSig = libSigOf(libItems);
    const sidebar = document.getElementById('Desktop_LeftSidebar_Id');
    const sTop = sidebar?.scrollTop || 0, lTop = ttList.scrollTop, lLeft = ttList.scrollLeft;
    renderTimeline();
    if (sidebar && sidebar.scrollTop !== sTop) sidebar.scrollTop = sTop;
    if (ttList.scrollTop !== lTop) ttList.scrollTop = lTop;
    if (ttList.scrollLeft !== lLeft) ttList.scrollLeft = lLeft;
    resolveMissingCovers();
    libLastApplyMs = performance.now() - t0;
    libApplyCount++;
    if (old.size) window.dispatchEvent(new CustomEvent('tess:library-change', { detail: { uris: changed, count: libItems.length } }));
  }
  function setLibraryItems(all) {
    if (stale()) return;
    if (libBare === !!all.length) { libBare = !all.length; placeTimeline(); }
    const sig = libSigOf(all);
    if (sig === libSig) return;
    libItems = all;
    scheduleLibApply();
  }
  function queueLibReload() {
    if (stale()) return;
    if (document.hidden) { libNeedsRefresh = true; return; }
    if (libRefreshQueued) return;
    libRefreshQueued = true;
    Promise.resolve().then(() => {
      libRefreshQueued = false;
      if (stale()) return;
      if (document.hidden) { libDirty = true; return; }
      loadLibrary();
    });
  }
  function queueRootSync() {
    if (stale()) return;
    if (document.hidden) { libNeedsRefresh = true; return; }
    if (libRootQueued) return;
    libRootQueued = true;
    Promise.resolve().then(() => {
      libRootQueued = false;
      if (stale()) return;
      if (document.hidden) { libDirty = true; return; }
      syncRootlist();
    });
  }

  const libImage = (it) => {
    const u = it.images?.[0]?.url || it.images?.[0]?.uri || it.image?.url || (typeof it.image === 'string' ? it.image : '') || '';
    if (u.startsWith('spotify:mosaic:')) return 'https://mosaic.scdn.co/300/' + u.split(':').slice(2).join('');
    if (u.startsWith('spotify:image:')) return imageUrl(u);
    return u.startsWith('http') ? u : '';
  };
  const libPath = (uri) => {
    if (uri === 'spotify:local-files') return '/collection/local-files';
    try { return Spicetify.URI.fromString(uri).toURLPath(true); } catch { const [, t, id] = uri.split(':'); return `/${t}/${id}`; }
  };
  const groupOf = (it) => {
    if (it.pinned) return 'Pinned';
    // fallback items with no date anywhere are undated, not unplayed (#212): one neutral group, rootlist order
    if (!it.lastPlayedAt) return it._tessUndated ? 'In your library' : 'Not played yet';
    const then = new Date(it.lastPlayedAt), now = new Date();
    const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((day(now) - day(then)) / 864e5);
    if (days <= 0) return 'Today';
    if (days === 1) return 'Yesterday';
    if (days < 7) return 'This week';
    if (days < 31) return 'This month';
    return then.getFullYear() === now.getFullYear() ? then.toLocaleDateString(undefined, { month: 'long' }) : String(then.getFullYear());
  };
  const subOf = (it) => {
    const k = kindOf(it);
    const label = { mine: 'Playlist', others: 'Playlist', spotify: 'Made by Spotify', blend: 'Blend', album: 'Album', artist: 'Artist', show: 'Podcast', audiobook: 'Audiobook', event: 'Event', folder: 'Folder', local: 'Local Files' }[k] || '';
    const who = k === 'artist' || k === 'spotify' || k === 'blend' || k === 'local' ? '' : (it.artists?.[0]?.name || it.owner?.name || '');
    return who ? `${label} · ${who}` : label;
  };

  async function readRootlist({ recent: wantRecent = true, nested = false } = {}) {
    try {
      const roots = await within(8000, Spicetify.Platform.RootlistAPI.getContents());
      // Real last-played dates (and covers) from Spotify's own recents, keyed by uri. getContexts
      // items carry timestampMs (seconds or ms, as home.js already normalises) and images.
      const recent = new Map();
      if (wantRecent) {
        try {
          const ctxs = await within(8000, Spicetify.Platform.RecentlyPlayedAPI.getContexts());
          for (const c of ctxs || []) {
            if (!c?.uri || recent.has(c.uri)) continue;
            const ms = c.timestampMs ? c.timestampMs * (c.timestampMs < 1e12 ? 1000 : 1) : 0;
            recent.set(c.uri, { at: ms ? new Date(ms).toISOString() : null, img: c.images?.[0]?.url || c.images?.[0]?.uri || '' });
          }
        } catch {}
      }
      const seen = new Set();
      const out = [];
      const add = (it, folder = null) => {
        if (!it?.uri || !it?.name || seen.has(it.uri)) return;
        seen.add(it.uri);
        const rec = recent.get(it.uri);
        const lastPlayedAt = rec?.at || it.lastPlayedAt || null;
        out.push({
          ...it,
          pinned: !!it.pinned,
          lastPlayedAt,
          _tessUndated: !lastPlayedAt,
          _tessFolder: folder,
          images: libImage(it) ? it.images : (rec?.img ? [{ url: rec.img }] : it.images),
        });
        if (nested && it.type === 'folder') for (const child of it.items || []) add(child, it.uri);
      };
      for (const it of roots?.items || roots || []) add(it);
      return out;
    } catch { return null; }
  }

  // Playlists a successful rootlist answer has listed this session. A playlist is only treated as deleted
  // when an earlier answer had it and a later successful one does not; a partial or unfamiliar answer never
  // drops rows that the library read gave us.
  let rootListSeen = new Set();
  let rootReadGen = 0;
  function noteRootlist(list) {
    if (!list.length) return new Set(); // Spotify can answer with nothing before its own sync has run
    const now = new Set(list.filter((i) => i.type === 'playlist').map((i) => i.uri));
    const gone = new Set([...rootListSeen].filter((u) => !now.has(u)));
    rootListSeen = now;
    return gone;
  }
  const rootOnlyRow = (i) => !!(i._tessRoot || i._tessFallback);
  // A rootlist omission removes rootlist-only rows at once; rows LibraryAPI gave us are left for a fresh
  // LibraryAPI read to decide.
  function reconcileRootlist(gone) {
    if (!gone.size) return false;
    let changed = false;
    if (libItems.some((i) => gone.has(i.uri) && rootOnlyRow(i))) {
      libItems = libItems.filter((i) => !(gone.has(i.uri) && rootOnlyRow(i)));
      changed = true;
    }
    if (libItems.some((i) => gone.has(i.uri))) queueLibReload();
    return changed;
  }
  function afterRootlistChange() {
    libBare = !libItems.length;
    placeTimeline();
    libSig = '';
    scheduleLibApply();
  }
  // Merge rootlist metadata into rows already on screen (rename, cover, pin, folder move) without a full
  // LibraryAPI read; the #239 removal rules stay in noteRootlist/reconcileRootlist.
  function mergeRootlist(list) {
    const gone = noteRootlist(list);
    let changed = reconcileRootlist(gone);
    const byUri = new Map(list.map((i) => [i.uri, i]));
    for (const it of libItems) {
      const r = byUri.get(it.uri);
      if (!r) continue;
      if (r.name && r.name !== it.name) { it.name = r.name; changed = true; }
      const rimg = libImage(r);
      if (rimg && rimg !== libImage(it)) { it.images = r.images; changed = true; }
      if (typeof r.pinned === 'boolean' && r.pinned !== !!it.pinned) { it.pinned = r.pinned; changed = true; }
      const folder = r._tessFolder || null;
      if ((it._tessFolder || null) !== folder) { it._tessFolder = folder; changed = true; }
    }
    const listed = new Set(list.map((r) => r.uri));
    for (const u of [...libTombstones]) if (!listed.has(u)) libTombstones.delete(u);
    return changed;
  }
  let libMe = null;
  async function libUser() {
    if (libMe) return libMe;
    try { const u = await within(4000, Spicetify.Platform.UserAPI.getUser()); if (u) libMe = u; } catch {}
    return libMe;
  }
  function sameUser(it, me) {
    if (it.isOwnedBySelf === true) return true;
    if (it.isOwnedBySelf === false) return false;
    if (!me) return false;
    // by account id only: display names are not unique
    const ids = (u) => [u.username, u.id, (u.uri || '').split(':').pop()].map((v) => String(v || '').toLowerCase()).filter(Boolean);
    const mine = ids(me);
    return ids(it.owner || {}).some((id) => mine.includes(id));
  }
  // An unknown playlist route reads the rootlist alone; only an owned playlist that route still points at
  // may join a non-empty library list (never every folder or nested playlist in the rootlist).
  async function syncRoutePlaylist(uri) {
    const rgen = ++rootReadGen;
    const list = await readRootlist({ recent: false, nested: true });
    if (!list || stale() || rgen !== rootReadGen) return false;
    const item = list.find((i) => i.uri === uri && i.type === 'playlist');
    let owned = false;
    if (item) {
      owned = item.isOwnedBySelf === true || (item.isOwnedBySelf !== false && sameUser(item, await libUser()));
      if (stale() || rgen !== rootReadGen) return false;
    }
    let changed = mergeRootlist(list);
    if (owned && route() === libPath(uri) && !libItems.some((i) => i.uri === uri)) {
      libItems = [{ ...item, _tessRoot: true }, ...libItems];
      changed = true;
    }
    if (changed) {
      libLoadGen++;
      afterRootlistChange();
    }
    return !!item;
  }
  async function syncRootlist() {
    const rgen = ++rootReadGen;
    const list = await readRootlist({ recent: false, nested: true });
    if (!list || stale() || rgen !== rootReadGen) return;
    if (mergeRootlist(list)) {
      libLoadGen++;
      afterRootlistChange();
    }
  }

  async function loadLibrary() {
    const gen = ++libLoadGen;
    try {
      let all = [], off = 0, total = 1;
      try {
        const L = Spicetify.Platform.LibraryAPI;
        while (off < total && off < 2000) {
          const r = await within(8000, L.getContents({ limit: 100, offset: off }));
          total = r.totalLength; all = all.concat(r.items || []); off += 100;
        }
      } catch {
        if (libItems.length) return; // one failed read must not replace the list already shown
        all = [];
      }
      if (gen !== libLoadGen || stale()) return;
      // LibraryAPI can sit at zero for a whole session (its sync has not run: the stock sidebar grid is
      // empty then too, measured on 1.3.11 — #200 follow-up). RootlistAPI has the account's playlists
      // regardless, so use it when the library has nothing; while a rootlist-only playlist added by a route
      // is on screen, read it again to keep that one row while the rootlist has it and drop it when it goes.
      const needRoots = !all.length || libItems.some((i) => i._tessRoot);
      if (needRoots) {
        const rgen = ++rootReadGen;
        const list = await readRootlist({ nested: !!all.length });
        if (gen !== libLoadGen || stale()) return;
        if (list && rgen === rootReadGen) {
          const gone = noteRootlist(list);
          if (all.length) {
            const have = new Set(all.map((i) => i.uri));
            const keep = libItems.filter((i) => i._tessRoot && rootListSeen.has(i.uri) && !gone.has(i.uri) && !have.has(i.uri));
            const order = new Map(list.map((it, idx) => [it.uri, idx]));
            keep.sort((a, b) => (order.get(a.uri) ?? 0) - (order.get(b.uri) ?? 0));
            all = keep.map((it) => ({ ...(list.find((x) => x.uri === it.uri) || it), _tessRoot: true })).concat(all);
          } else {
            // an empty answer can mean Spotify has not synced yet; only believe it when one playlist was left to delete
            if (!list.length && libItems.length > 1 && libItems.some((i) => i._tessFallback)) return;
            all = list.map((it) => ({ ...it, _tessFallback: true }));
          }
        } else if (!all.length) {
          // no usable answer from either service: keep the list on screen, and read again if a newer read overtook this one
          if (list) { queueLibReload(); return; }
          if (libItems.length) return;
        } else {
          // the rootlist answer failed or was superseded: keep route-added rows while LibraryAPI answers the rest
          const have = new Set(all.map((i) => i.uri));
          const keep = libItems.filter((i) => i._tessRoot && !have.has(i.uri));
          all = keep.concat(all);
        }
      }
      if (gen !== libLoadGen || stale()) return; // a newer reload started meanwhile; don't let this older read overwrite it
      libLastSyncAt = Date.now();
      setLibraryItems(all);
    } catch {}
  }

  // Covers for items that arrive without one (rootlist items often carry images: [] — #212). Spotify's
  // own entity lookup GraphQL returns the cover for an uri; batched, cached, and painted straight onto
  // the row when it lands. Folders and local files legitimately have no cover and keep their icon.
  const libCoverCache = new Map();
  let libCoverBusy = false;
  let libCoverDeferred = false;
  listen(document, 'visibilitychange', () => { if (!document.hidden && libCoverDeferred) { libCoverDeferred = false; resolveMissingCovers(); } });
  const COVER_DEF = { playlist: 'fetchExtractedColorAndImageForPlaylistEntity', album: 'fetchExtractedColorAndImageForAlbumEntity', artist: 'fetchExtractedColorAndImageForArtistEntity', show: 'fetchExtractedColorAndImageForPodcastEntity', podcast: 'fetchExtractedColorAndImageForPodcastEntity', episode: 'fetchExtractedColorAndImageForEpisodeEntity', track: 'fetchExtractedColorAndImageForTrackEntity' };
  const coverUrlIn = (node, depth = 0) => {
    if (!node || depth > 6 || typeof node !== 'object') return '';
    if (Array.isArray(node.sources)) { const u = node.sources.find((s) => s?.url?.startsWith('http'))?.url; if (u) return u; }
    for (const v of Object.values(node)) { const u = coverUrlIn(v, depth + 1); if (u) return u; }
    return '';
  };
  async function resolveLibCover(it) {
    if (libCoverCache.has(it.uri)) return libCoverCache.get(it.uri);
    const def = COVER_DEF[it.uri?.split(':')[1]] && Spicetify.GraphQL?.Definitions?.[COVER_DEF[it.uri.split(':')[1]]];
    let url = '';
    if (def) {
      try {
        const r = await Spicetify.GraphQL.Request(def, { uri: it.uri });
        const ent = r?.data && Object.values(r.data)[0];
        url = ent?.images?.items?.[0]?.sources?.find((s) => s?.url?.startsWith('http'))?.url || coverUrlIn(r);
      } catch {}
    }
    libCoverCache.set(it.uri, url);
    return url;
  }
  async function resolveMissingCovers() {
    if (libCoverBusy) return;
    if (document.hidden) { libCoverDeferred = true; return; }
    const startedItems = libItems;
    const todo = libItems.filter((it) => it.uri && /:(playlist|album|artist|show|episode|track):/.test(it.uri) && !libImage(it) && !libCoverCache.get(it.uri));
    if (!todo.length) return;
    libCoverBusy = true;
    try {
      for (let i = 0; i < todo.length; i += 6) {
        if (document.hidden) { libCoverDeferred = true; break; }
        await Promise.all(todo.slice(i, i + 6).map(async (it) => {
          const url = await resolveLibCover(it);
          if (!url) return;
          // paint the current item, not the one captured when the batch started: a LibraryAPI
          // swap in between replaces libItems, and the stale objects would lose their covers
          // on the next render
          const cur = libItems.find((x) => x.uri === it.uri) || it;
          cur.images = [{ url }];
          const row = ttList.querySelector(`.tt-item[data-uri="${it.uri}"]`);
          if (!row) return;
          for (const n of row.querySelectorAll('.tt-art, .ts-cover, .ts-thumb, .ts-face')) n.style.backgroundImage = `url("${url}")`;
          row.querySelector('.tt-art')?.classList.remove('tt-local');
          row.classList.remove('ts-local');
          if (row.classList.contains('ts-sleeve')) spineColor(url, (c) => row.style.setProperty('--spine', c.join(',')));
        }));
      }
    } finally {
      libCoverBusy = false;
      if (libItems !== startedItems) resolveMissingCovers();
    }
  }

  const chipEls = new Map();
  function renderChips() {
    const counts = new Map();
    for (const i of libItems) { const k = kindOf(i); counts.set(k, (counts.get(k) || 0) + 1); }
    const present = new Set(counts.keys());
    const box = q(ttPop, '.tt-chips');
    const keep = new Set();
    const seq = [];
    for (const [k, label] of KINDS) {
      if (!present.has(k)) continue;
      keep.add(k);
      let chip = chipEls.get(k);
      if (!chip) {
        chip = el(`<button class="tt-chip" role="checkbox"><span></span><small></small></button>`);
        q(chip, 'span').textContent = label;
        chip.onclick = () => { libFilter.has(k) ? libFilter.delete(k) : libFilter.add(k); saveLibFilter(); renderChips(); renderTimeline(); };
        chipEls.set(k, chip);
      }
      chip.setAttribute('aria-checked', String(libFilter.has(k)));
      q(chip, 'small').textContent = counts.get(k);
      seq.push(chip);
    }
    for (const [k, chip] of chipEls) if (!keep.has(k)) { chip.remove(); chipEls.delete(k); }
    for (let i = 0; i < seq.length; i++) { const at = box.children[i]; if (at !== seq[i]) box.insertBefore(seq[i], at || null); }
    for (const ch of [...box.children]) if (!seq.includes(ch)) ch.remove();
    const hiddenKinds = [...present].filter((k) => !libFilter.has(k)).length;
    q(timeline, '.tt-filter i').textContent = hiddenKinds ? String(present.size - hiddenKinds) : '';
    q(timeline, '.tt-filter').classList.toggle('narrowed', hiddenKinds > 0);
  }
  q(ttPop, '.tt-all').onclick = () => { KINDS.forEach(([k]) => libFilter.add(k)); saveLibFilter(); renderChips(); renderTimeline(); };
  q(ttPop, '.tt-none').onclick = () => { libFilter.clear(); saveLibFilter(); renderChips(); renderTimeline(); };
  q(timeline, '.tt-filter').onclick = (e) => {
    e.stopPropagation();
    ttPop.hidden = !ttPop.hidden;
    q(timeline, '.tt-filter').setAttribute('aria-expanded', String(!ttPop.hidden));
  };
  listen(document, 'click', (e) => { if (!ttPop.hidden && !ttPop.contains(e.target)) { ttPop.hidden = true; q(timeline, '.tt-filter').setAttribute('aria-expanded', 'false'); } });
  listen(ttSearch, 'input', () => renderTimeline());

  // pinned first, then most recently played by time (not by text)
  const playedAt = (i) => {
    if (i._tessPlayed !== undefined) return i._tessPlayed;
    const t = i.lastPlayedAt ? new Date(i.lastPlayedAt).getTime() : 0;
    return (i._tessPlayed = Number.isFinite(t) ? t : 0);
  };
  const byRecent = (a, b) => (b.pinned - a.pinned) || (playedAt(b) - playedAt(a));
  const rowSig = (it) => [it.name, libImage(it), subOf(it), it.type, it.pinned ? 1 : 0].join('|');
  const rowEls = new Map();
  const groupEls = new Map();
  const shelfRowEls = new Map();
  let emptyEl = null;
  let timelineMode = '';
  let playingEl = null, hereEl = null;

  function bindRow(row, uri) {
    row.dataset.uri = uri;
    row.onclick = () => Spicetify.Platform.History.push(libPath(uri));
    row.ondblclick = () => Spicetify.Player.playUri(uri);
    row.onkeydown = (e) => { if (e.key === 'Enter') row.onclick(); };
  }
  function createListRow(it) {
    const row = el('<div class="tt-item" role="listitem" tabindex="0"><span class="tt-art"></span><span class="tt-text"><b></b><small></small></span></div>');
    bindRow(row, it.uri);
    updateListRow(row, it);
    return row;
  }
  function updateListRow(row, it) {
    const sig = rowSig(it);
    if (row.dataset.sig === sig) return;
    row.dataset.sig = sig;
    row.dataset.name = it.name;
    row.title = it.name;
    const art = q(row, '.tt-art');
    const img = libImage(it);
    if (img) { art.style.backgroundImage = `url("${img}")`; art.classList.remove('tt-local'); }
    else { art.style.removeProperty('background-image'); art.classList.add('tt-local'); }
    row.classList.toggle('round', it.type === 'artist');
    q(row, 'b').textContent = it.name;
    q(row, 'small').textContent = subOf(it);
  }
  function renderList(shown) {
    const desired = [];
    let group = '';
    for (const it of shown) {
      const g = groupOf(it);
      if (g !== group) {
        group = g;
        let h = groupEls.get(g);
        if (!h) { h = el('<div class="tt-group" role="presentation"></div>'); h.textContent = g; groupEls.set(g, h); }
        desired.push(h);
      }
      let row = rowEls.get(it.uri);
      if (!row) { row = createListRow(it); rowEls.set(it.uri, row); }
      else updateListRow(row, it);
      desired.push(row);
    }
    const wantedRows = new Set(shown.map((i) => i.uri));
    for (const [uri, row] of rowEls) {
      if (!wantedRows.has(uri)) {
        if (playingEl === row) playingEl = null;
        if (hereEl === row) hereEl = null;
        row.remove(); rowEls.delete(uri);
      }
    }
    const wantedGroups = new Set();
    for (let i = 0; i < desired.length; i++) {
      if (desired[i].classList.contains('tt-group')) wantedGroups.add(desired[i].textContent);
    }
    for (const [g, h] of groupEls) if (!wantedGroups.has(g)) { h.remove(); groupEls.delete(g); }
    if (!shown.length) {
      if (!emptyEl) { emptyEl = el('<div class="tt-empty"></div>'); }
      emptyEl.textContent = libItems.length ? 'Nothing matches. Change what’s shown with the filter above.' : '';
      desired.push(emptyEl);
    } else if (emptyEl) { emptyEl.remove(); emptyEl = null; }
    for (let i = 0; i < desired.length; i++) {
      const at = ttList.children[i];
      if (at !== desired[i]) ttList.insertBefore(desired[i], at || null);
    }
    const keep = new Set(desired);
    for (const ch of [...ttList.children]) if (!keep.has(ch)) ch.remove();
    markTimeline();
  }
  function renderTimeline() {
    renderChips();
    if (html.classList.contains('tess-lib-wide')) { renderShelves(); return; }
    timeline.classList.remove('shelves', 'river');
    if (timelineMode !== 'list') {
      timelineMode = 'list';
      rowEls.clear(); groupEls.clear(); emptyEl = null; playingEl = null; hereEl = null;
      ttList.replaceChildren();
    }
    const needle = ttSearch.value.trim().toLowerCase();
    const shown = libItems.filter((i) => libFilter.has(kindOf(i)) && (!needle || i.name.toLowerCase().includes(needle)));
    shown.sort(byRecent);
    renderList(shown);
  }

  // Cover Flow: in the river, covers turn toward you as they pass the middle (transforms only, once per frame
  // while scrolling); the mouse wheel moves through time sideways.
  let flowQueued = false;
  function flow() {
    flowQueued = false;
    if (!timeline.classList.contains('river')) return;
    // two rows of covers fill the height the river has
    const cell = Math.max(130, Math.min(380, Math.floor((ttList.clientHeight - 170) / 2)));
    ttList.style.setProperty('--cell', cell + 'px');
    const box = ttList.getBoundingClientRect();
    const mid = box.left + box.width / 2;
    for (const c of ttList.querySelectorAll('.tt-item')) {
      const r = c.getBoundingClientRect();
      if (r.right < box.left - 200 || r.left > box.right + 200) continue;
      const d = Math.max(-1, Math.min(1, (r.left + r.width / 2 - mid) / (box.width / 2)));
      c.style.setProperty('--ry', (-d * 18).toFixed(1) + 'deg');
      c.style.setProperty('--tz', (-Math.abs(d) * 60).toFixed(0) + 'px');
    }
    const ticks = timeline.querySelectorAll('.tt-tick');
    const chapters = ttList.querySelectorAll('.tt-chapter');
    let active = 0;
    chapters.forEach((ch, i) => { if (ch.getBoundingClientRect().left < mid) active = i; });
    ticks.forEach((t, i) => t.classList.toggle('on', i === active));
  }
  listen(ttList, 'scroll', () => { if (!flowQueued) { flowQueued = true; requestAnimationFrame(flow); } }, { passive: true });
  listen(ttList, 'wheel', (e) => {
    if (!timeline.classList.contains('river') || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    ttList.scrollLeft += e.deltaY * 1.4;
  }, { passive: false });

  // ---------------- full-size library: Glass Shelves ----------------
  // One glass shelf per kind. Each record stands by its spine: a strip in the cover's own colour with the title
  // running up it and a small cover at the foot, like a real sleeve on a shelf. Hover (or focus) slides the sleeve
  // out to show the whole cover, with the record peeking from it. Artists stand as round portraits.
  const spineColors = (() => { try { return JSON.parse(localStorage.getItem('tess:spines') || '{}'); } catch { return {}; } })();
  let spineSaveTimer = 0;
  function spineColor(url, apply) {
    if (spineColors[url]) { apply(spineColors[url]); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 6;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0, 6, 6);
        const d = x.getImageData(0, 0, 6, 6).data;
        // the most colourful of the cover's tones, not the muddy average
        let best = [40, 40, 46], score = -1;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          const sat = Math.max(r, g, b) - Math.min(r, g, b), lum = (r + g + b) / 3;
          const sc = sat * (1 - Math.abs(lum - 120) / 160);
          if (sc > score) { score = sc; best = [r, g, b]; }
        }
        spineColors[url] = best;
        clearTimeout(spineSaveTimer);
        spineSaveTimer = setTimeout(() => { try { localStorage.setItem('tess:spines', JSON.stringify(spineColors)); } catch {} }, 1500);
        apply(best);
      } catch {}
    };
    img.src = url;
  }
  const SHELVES = [
    ['Playlists', (k) => k === 'mine' || k === 'others' || k === 'spotify' || k === 'folder' || k === 'local'],
    ['Blends', (k) => k === 'blend'],
    ['Albums', (k) => k === 'album'],
    ['Artists', (k) => k === 'artist'],
    ['Podcasts & books', (k) => k === 'show' || k === 'audiobook'],
    ['Events', (k) => k === 'event'],
  ];
  // Shelves read like a Mac dock: spines near the pointer swell and their titles grow, so names are easy to read
  // without pulling every record out. Transforms only, once a frame.
  let magQueued = false, magX = 0, magRow = null;
  listen(ttList, 'mousemove', (e) => {
    const row = e.target.closest?.('.ts-shelfrow');
    if (!row) return;
    magRow = row; magX = e.clientX;
    if (!magQueued) { magQueued = true; requestAnimationFrame(magnify); }
  }, { passive: true });
  listen(ttList, 'mouseleave', () => { ttList.querySelectorAll('.ts-sleeve').forEach((s) => s.style.removeProperty('--mag')); });
  function magnify() {
    magQueued = false;
    if (!magRow) return;
    for (const s of magRow.querySelectorAll('.ts-sleeve')) {
      const r = s.getBoundingClientRect();
      const d = Math.abs(r.left + r.width / 2 - magX);
      const m = Math.max(0, 1 - d / 170);
      s.style.setProperty('--mag', (m * m * (3 - 2 * m)).toFixed(3));
    }
  }
  // shelves deal in one after another on expand: each gets a beat (--shelf-i), and its records tip in behind it
  function stagger() {
    let i = 0;
    ttList.querySelectorAll('.ts-shelf').forEach((shelf, s) => {
      shelf.style.setProperty('--shelf-i', s);
      shelf.querySelectorAll('.ts-sleeve, .ts-artist').forEach((rec, j) => {
        if (i > 90) return;
        rec.style.animationDelay = (s * 90 + j * 12) + 'ms';
        rec.classList.add('ts-arrive');
        i++;
      });
    });
  }

  const shelfEls = new Map();
  function createShelfRec(it) {
    const isArtist = it.type === 'artist';
    const rec = el(isArtist
      ? '<div class="tt-item ts-artist" tabindex="0"><span class="ts-face"></span><b></b></div>'
      : '<div class="tt-item ts-sleeve" tabindex="0"><span class="ts-disc"></span><span class="ts-cover"></span><span class="ts-spine"><b></b><i class="ts-thumb"></i></span><span class="ts-name" aria-hidden="true"><b></b></span></div>');
    rec.dataset.kind = isArtist ? 'artist' : 'sleeve';
    bindRow(rec, it.uri);
    updateShelfRec(rec, it);
    return rec;
  }
  function updateShelfRec(rec, it) {
    const sig = rowSig(it);
    if (rec.dataset.sig === sig) return;
    rec.dataset.sig = sig;
    rec.dataset.name = it.name;
    rec.title = `${it.name} — ${subOf(it)}`;
    const img = libImage(it);
    if (it.type === 'artist') {
      q(rec, 'b').textContent = it.name;
      const face = q(rec, '.ts-face');
      if (img) face.style.backgroundImage = `url("${img}")`; else face.style.removeProperty('background-image');
    } else {
      q(rec, '.ts-spine b').textContent = it.name;
      q(rec, '.ts-name b').textContent = it.name;
      if (img) {
        q(rec, '.ts-cover').style.backgroundImage = `url("${img}")`;
        q(rec, '.ts-thumb').style.backgroundImage = `url("${img}")`;
        spineColor(img, (c) => rec.style.setProperty('--spine', c.join(',')));
      } else {
        q(rec, '.ts-cover').style.removeProperty('background-image');
        q(rec, '.ts-thumb').style.removeProperty('background-image');
      }
      rec.classList.toggle('ts-local', !img);
      rec.classList.toggle('ts-pinned', !!it.pinned);
    }
  }
  function renderShelves() {
    timeline.classList.remove('river');
    timeline.classList.add('shelves');
    const modeChanged = timelineMode !== 'shelves';
    if (modeChanged) {
      timelineMode = 'shelves';
      shelfEls.clear(); shelfRowEls.clear(); playingEl = null; hereEl = null;
      ttList.replaceChildren();
    }
    // only a real expand lands the shelves; typing or a library change mid-session just updates them in place
    let arrived = false;
    if (libArrived || modeChanged) {
      libArrived = false;
      arrived = true;
      timeline.classList.add('arriving');
      setTimeout(() => timeline.classList.remove('arriving'), 1600);
    }
    q(timeline, '.tt-ruler')?.remove();
    const needle = ttSearch.value.trim().toLowerCase();
    const shown = libItems.filter((i) => libFilter.has(kindOf(i)) && (!needle || i.name.toLowerCase().includes(needle)));
    shown.sort(byRecent);
    const kinds = shown.reduce((m, i) => { const k = kindOf(i); m[k] = (m[k] || 0) + 1; return m; }, {});
    const blends = kinds.blend || 0;
    q(timeline, '.tt-river-sub').textContent = `${shown.length} items · ${kinds.artist || 0} artists · ${shown.length - (kinds.artist || 0) - (kinds.album || 0) - blends - (kinds.event || 0)} playlists · ${kinds.album || 0} albums` + (blends ? ` · ${blends} blends` : '');
    const keepShelves = new Set();
    const shelfSeq = [];
    for (const [label, test] of SHELVES) {
      const items = shown.filter((i) => test(kindOf(i)));
      if (!items.length) continue;
      keepShelves.add(label);
      let st = shelfEls.get(label);
      if (!st) {
        const shelf = el('<section class="ts-shelf"><header><h3></h3><small></small></header><div class="ts-shelfrow"></div><i class="ts-plank"></i></section>');
        q(shelf, 'h3').textContent = label;
        st = { shelf, row: q(shelf, '.ts-shelfrow'), recs: new Map() };
        shelfEls.set(label, st);
      }
      q(st.shelf, 'small').textContent = items.length;
      const keep = new Set();
      const recSeq = [];
      for (const it of items) {
        keep.add(it.uri);
        let rec = st.recs.get(it.uri);
        const kind = it.type === 'artist' ? 'artist' : 'sleeve';
        if (rec && rec.dataset.kind !== kind) { rec.remove(); shelfRowEls.delete(it.uri); st.recs.delete(it.uri); rec = null; }
        if (!rec) { rec = createShelfRec(it); st.recs.set(it.uri, rec); shelfRowEls.set(it.uri, rec); }
        else updateShelfRec(rec, it);
        recSeq.push(rec);
      }
      for (const [uri, rec] of st.recs) {
        if (!keep.has(uri)) {
          if (playingEl === rec) playingEl = null;
          if (hereEl === rec) hereEl = null;
          rec.remove(); st.recs.delete(uri); shelfRowEls.delete(uri);
        }
      }
      for (let i = 0; i < recSeq.length; i++) { const at = st.row.children[i]; if (at !== recSeq[i]) st.row.insertBefore(recSeq[i], at || null); }
      const recKeep = new Set(recSeq);
      for (const ch of [...st.row.children]) if (!recKeep.has(ch)) ch.remove();
      shelfSeq.push(st.shelf);
    }
    for (const [label, st] of shelfEls) {
      if (!keepShelves.has(label)) {
        for (const rec of st.recs.values()) { if (playingEl === rec) playingEl = null; if (hereEl === rec) hereEl = null; shelfRowEls.delete(rec.dataset.uri); }
        st.shelf.remove(); shelfEls.delete(label);
      }
    }
    for (let i = 0; i < shelfSeq.length; i++) { const at = ttList.children[i]; if (at !== shelfSeq[i]) ttList.insertBefore(shelfSeq[i], at || null); }
    const shelfKeep = new Set(shelfSeq);
    for (const ch of [...ttList.children]) if (!shelfKeep.has(ch)) ch.remove();
    markTimeline();
    if (arrived) stagger();
  }

  const findRow = (uri) => (timelineMode === 'shelves' ? shelfRowEls.get(uri) : rowEls.get(uri));
  function markTimeline() {
    const ctx = P.data?.context?.uri || P.data?.context_uri || '';
    const playingUri = ctx && /local-files/.test(ctx) ? 'spotify:local-files' : ctx;
    const wantPlaying = playingUri ? findRow(playingUri) : null;
    if (playingEl && playingEl !== wantPlaying) playingEl.classList.remove('playing');
    if (wantPlaying) wantPlaying.classList.add('playing');
    playingEl = wantPlaying;
    const here = route();
    let wantHere = null;
    if (here) {
      const rows = timelineMode === 'shelves' ? shelfRowEls : rowEls;
      for (const [u, row] of rows) if (libPath(u) === here) { wantHere = row; break; }
    }
    if (hereEl && hereEl !== wantHere) hereEl.classList.remove('here');
    if (wantHere) wantHere.classList.add('here');
    hereEl = wantHere;
  }

  // Put the timeline in place of Spotify's list (when the library is at its normal width).
  // remove anything an older copy of this script left behind, before placing ours
  const sweepStale = () => {
    for (const [sel, mine] of [['#tess-timeline', timeline], ['.tess-cover-wrap', coverWrap], ['.tess-side-lyrics', side]]) {
      document.querySelectorAll(sel).forEach((n) => { if (n !== mine) n.remove(); });
    }
  };
  let libWidth = 420;
  const libWidthObserver = new ResizeObserver(([e]) => { libWidth = e.contentRect.width; placeTimeline(); });
  onDispose(() => { libWidthObserver.disconnect(); document.querySelectorAll('[data-tess-sized]').forEach((n) => delete n.dataset.tessSized); });
  const placeTimeline = () => {
    if (stale()) return;
    sweepStale();
    const lib = document.getElementById('Desktop_LeftSidebar_Id');
    if (!lib) return;
    // width comes from a ResizeObserver, never a forced layout on every draw
    if (!lib.dataset.tessSized) {
      lib.dataset.tessSized = '1';
      libWidthObserver.observe(lib);
      libWidth = lib.getBoundingClientRect().width;
      // Tess keeps scroll position itself across keyed updates; browser scroll anchoring would move it when a
      // row moves to Pinned and fight the restore.
      lib.style.overflowAnchor = 'none';
      ttList.style.overflowAnchor = 'none';
    }
    const width = libWidth;
    const wasWide = html.classList.contains('tess-lib-wide');
    html.classList.toggle('tess-lib-wide', width > 640);
    if (wasWide !== html.classList.contains('tess-lib-wide') && libItems.length) renderTimeline();
    html.classList.toggle('tess-lib-rail', width < 160);
    const head = lib.querySelector('header')?.parentElement;
    const listBlock = head?.nextElementSibling && head.nextElementSibling !== timeline ? head.nextElementSibling : timeline.nextElementSibling;
    if (!head) return;
    if (timeline.previousElementSibling !== head) { head.after(timeline); mark(timeline.parentElement, 'data-tess-clear-bg'); }
    timeline.hidden = libBare;
    head.querySelector('[role="listbox"]')?.closest('header ~ div, header + *')?.classList.toggle('tess-lib-hidden', !libBare);
    if (listBlock && listBlock !== timeline) listBlock.classList.toggle('tess-lib-hidden', !libBare);
    const sig = route() + '|' + (P.data?.context?.uri || '');
    if (sig !== lastMarkSig) { lastMarkSig = sig; markTimeline(); }
  };
  let lastMarkSig = '';
  onDraw(placeTimeline);
  placeTimeline();
  // Expand / minimise / collapse the library as one morph (View Transitions) instead of a jump.
  let libMorphing = false, libArrived = false;
  listen(document, 'click', (e) => {
    const btn = e.target instanceof Element && e.target.closest('#Desktop_LeftSidebar_Id button, #Desktop_LeftSidebar_Id ~ * button');
    const label = btn?.getAttribute('aria-label') || '';
    if (!/^(Expand|Minimize|Collapse|Open) Your Library$/.test(label) || libMorphing || !document.startViewTransition || document.hidden) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    libMorphing = true;
    libArrived = /^Expand/.test(label);
    const lib = document.getElementById('Desktop_LeftSidebar_Id');
    const before = lib?.getBoundingClientRect().width;
    const vt = document.startViewTransition(async () => {
      btn.click();
      await waitFor(() => lib && Math.abs(lib.getBoundingClientRect().width - before) > 20, 400);
      placeTimeline();
    });
    vt.ready.catch(() => {});
    vt.finished.catch(() => {}).finally(() => { libMorphing = false; });
    // if the window hides mid-morph, finished can stall forever — never leave the latch stuck
    setTimeout(() => { libMorphing = false; }, 1500);
  }, true);
  // Spotify announces every library change (pin, unpin, save, remove, rename); apply in place right away,
  // coalesced to one update before the next paint. The slow timer is only a backup.
  const urisIn = (d) => {
    const out = [];
    const add = (v) => {
      if (!v) return;
      if (typeof v === 'string') out.push(v);
      else if (Array.isArray(v)) v.forEach(add);
      else if (typeof v === 'object' && v.uri) out.push(v.uri);
    };
    if (Array.isArray(d?.uris)) d.uris.forEach(add);
    if (Array.isArray(d?.items)) d.items.forEach(add);
    if (d?.uri) add(d.uri);
    return [...new Set(out)];
  };
  const libTombstones = new Set();
  const applyLibOperation = (d) => {
    if (!d || typeof d !== 'object') return false;
    const op = String(d.operation || '').toLowerCase();
    if (op === 'remove' || op === 'delete' || op === 'unfollow') {
      const uris = urisIn(d);
      if (!uris.length) return false;
      const gone = new Set(uris);
      for (const u of uris) libTombstones.add(u);
      const before = libItems.length;
      libItems = libItems.filter((i) => !gone.has(i.uri));
      if (libItems.length === before) return true;
      libSig = '';
      scheduleLibApply();
      return true;
    }
    if (op === 'add' || op === 'save' || op === 'follow') {
      const items = Array.isArray(d.items) ? d.items.filter((x) => x && typeof x === 'object' && x.uri) : [];
      let changed = false;
      for (const raw of items) {
        libTombstones.delete(raw.uri);
        if (libItems.some((i) => i.uri === raw.uri)) continue;
        libItems = [{ ...raw, _tessAdded: true }, ...libItems];
        changed = true;
      }
      if (changed) { libSig = ''; scheduleLibApply(); return true; }
    }
    return false;
  };
  const onLibChange = (name, e) => {
    if (stale()) return;
    const d = e?.data;
    if (name === 'update_pin' && d?.uri) {
      const it = libItems.find((i) => i.uri === d.uri);
      if (it) {
        if (!!it.pinned !== !!d.isPinned) { it.pinned = !!d.isPinned; libSig = ''; scheduleLibApply(); }
        return;
      }
      queueLibReload();
      return;
    }
    if (name !== 'update_pin' && !document.hidden) soon(syncState);
    if (name === 'operation_complete' && applyLibOperation(d)) return;
    queueLibReload();
  };
  const LIB_EVENTS = ['update', 'update_pin', 'operation_complete'];
  const followLibrary = () => {
    const lib = Spicetify.Platform.LibraryAPI;
    const em = safe(() => lib.getEvents?.(), null) || safe(() => lib._events, null);
    return onEmitter(em, LIB_EVENTS, onLibChange);
  };
  safe(followLibrary);
  // Rootlist changes are the same signal for the account's own playlists; not every Spotify build exposes them.
  const applyRootOperation = (d) => {
    if (!d || typeof d !== 'object') return;
    const op = String(d.operation || '').toLowerCase();
    const items = Array.isArray(d.items) ? d.items.filter((x) => x && typeof x === 'object' && x.uri) : [];
    if (!items.length) return;
    let changed = false;
    const have = new Map(libItems.map((i) => [i.uri, i]));
    for (const raw of items) {
      const it = have.get(raw.uri);
      if (it) {
        if (raw.name && raw.name !== it.name) { it.name = raw.name; changed = true; }
        const img = libImage(raw);
        if (img && img !== libImage(it)) { it.images = raw.images; changed = true; }
        if (typeof raw.pinned === 'boolean' && raw.pinned !== !!it.pinned) { it.pinned = raw.pinned; changed = true; }
        if (raw.type === 'playlist' && (op === 'move' || op === 'update')) {
          const folder = raw._tessFolder || (raw.folderUri || null);
          if ((it._tessFolder || null) !== folder) { it._tessFolder = folder; changed = true; }
        }
      } else if ((op === 'add' || op === 'create') && raw.type === 'playlist' && raw.isOwnedBySelf === true && !raw.folderUri && !libTombstones.has(raw.uri)) {
        libItems = [{ ...raw, _tessRoot: true }, ...libItems];
        have.set(raw.uri, raw);
        changed = true;
      }
    }
    if (changed) { libSig = ''; scheduleLibApply(); }
  };
  const onRootEvent = (name, e) => {
    if (stale()) return;
    if (name === 'operation_complete') applyRootOperation(e?.data);
    queueRootSync();
  };
  const ROOT_EVENTS = ['update', 'operation_complete'];
  const followRootlist = () => {
    const api = Spicetify.Platform?.RootlistAPI;
    const em = safe(() => api?.getEvents?.(), null) || safe(() => api?._events, null);
    return onEmitter(em, ROOT_EVENTS, onRootEvent);
  };
  safe(followRootlist);
  // A new playlist opens its own page before (or without) a library event: a route to a playlist Tess doesn't
  // know reads the rootlist alone for that playlist; leaving a playlist page catches a delete that navigated away.
  let lastLibRoute = route();
  const unlistenLibRoute = Spicetify.Platform.History.listen(() => {
    const from = lastLibRoute;
    const path = route();
    if (path === from) return;
    lastLibRoute = path;
    const m = path.match(/^\/playlist\/([A-Za-z0-9]+)/);
    if (m) {
      const uri = 'spotify:playlist:' + m[1];
      if (!libItems.some((i) => i.uri === uri)) {
        syncRoutePlaylist(uri).then((found) => {
          if (!found && !stale() && route() === path) later(700, () => { if (route() === path) syncRoutePlaylist(uri); });
        });
      }
    } else if (/^\/playlist\//.test(from)) {
      later(150, syncRootlist);
    }
  });
  onDispose(() => typeof unlistenLibRoute === 'function' && unlistenLibRoute());
  // Back from hidden or back online: apply anything queued while hidden and catch up on events Spotify may have
  // dropped. While hidden the listeners only mark state dirty and do no DOM work or reads.
  let libWasHidden = false;
  const resyncLibrary = () => {
    if (stale()) return;
    if (libDirty) { libDirty = false; applyLibraryUpdate(); }
    libNeedsRefresh = false;
    queueRootSync();
    queueLibReload();
  };
  listen(document, 'visibilitychange', () => {
    if (document.hidden) { libWasHidden = true; return; }
    if (libWasHidden) { libWasHidden = false; resyncLibrary(); }
    else if (libDirty || libNeedsRefresh) resyncLibrary();
  });
  listen(window, 'online', () => { libWasHidden = false; resyncLibrary(); });
  // A slow backup only for a missed event; all real changes arrive through Spotify's own events.
  every(60000, () => { syncRootlist(); loadLibrary(); });
  loadLibrary();
  // what's playing lights up now; a few seconds later the library confirms so it moves to Today
  const onLibSong = () => { markTimeline(); later(3000, queueLibReload); };
  P.addEventListener('songchange', onLibSong);
  onDispose(() => P.removeEventListener('songchange', onLibSong));

  // ---------------- ⌘K spotlight ----------------
  // A floating search over everything: instant results as you type, arrows to move, Enter to play a song or open
  // anything else, ⌘Enter to play an album/playlist/artist straight away. Empty, it offers what you played last.
  const spot = mount(el(`
    <div id="tess-spot" hidden>
      <div class="ts-panel" role="dialog" aria-label="Search">
        <label class="ts-field"><svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5"/></svg><input placeholder="Search songs, artists, albums, playlists" aria-label="Search"><kbd>esc</kbd></label>
        <div class="ts-results" role="listbox"></div>
        <div class="ts-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> play song / open</span><span><kbd>⌘</kbd><kbd>↵</kbd> play</span></div>
      </div>
    </div>`));
  const spotInput = q(spot, 'input');
  const spotList = q(spot, '.ts-results');
  let spotItems = [];
  let spotSel = 0;
  let spotSeq = 0;
  const typeLabel = { Artist: 'Artist', Album: 'Album', Track: 'Song', Playlist: 'Playlist', Podcast: 'Podcast', Episode: 'Episode', Audiobook: 'Audiobook' };
  function openSpot() {
    spot.hidden = false;
    spotInput.value = '';
    spotInput.focus();
    runSpot('');
  }
  function closeSpot() { spot.hidden = true; }
  function drawSpot() {
    spotList.replaceChildren(...spotItems.map((it, i) => {
      const row = el('<div class="ts-row" role="option"><span class="ts-art"><img alt=""></span><span class="ts-text"><b></b><small></small></span><span class="ts-kind"></span></div>');
      row.setAttribute('aria-selected', String(i === spotSel));
      row.dataset.uri = it.uri;
      row.dataset.name = it.name;
      if (it.img) q(row, 'img').src = it.img;
      if (it.round) row.classList.add('round');
      q(row, 'b').textContent = it.name;
      q(row, 'small').textContent = it.sub;
      q(row, '.ts-kind').textContent = it.kind;
      row.onmouseenter = () => { spotSel = i; spotList.querySelectorAll('.ts-row').forEach((r, k) => r.setAttribute('aria-selected', String(k === i))); };
      row.onclick = (e) => actSpot(it, e.metaKey || e.ctrlKey);
      return row;
    }));
    if (!spotItems.length && spotInput.value.trim()) spotList.appendChild(el('<p class="ts-empty">No results</p>'));
  }
  async function runSpot(term) {
    const seq = ++spotSeq;
    if (!term.trim()) {
      try {
        const recent = await Spicetify.Platform.RecentlyPlayedAPI.getContexts();
        if (seq !== spotSeq) return;
        spotItems = (recent || []).slice(0, 8).map((c) => ({ uri: c.uri, name: c.name, sub: 'Played recently', kind: (c.type || '').replace(/^./, (x) => x.toUpperCase()), img: imageUrl(c.images?.[0]?.url || ''), round: c.type === 'artist' }));
      } catch { spotItems = []; }
    } else {
      try {
        const r = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.searchModalResults, { searchTerm: term, offset: 0, limit: 10, numberOfTopResults: 10, includeAudiobooks: true, includeArtistHasConcertsField: false, includePreReleases: false, includeLocalConcertsField: false, includeAuthors: false });
        if (seq !== spotSeq) return;
        spotItems = (r?.data?.searchV2?.topResultsV2?.itemsV2 || []).map((x) => {
          const d = x.item?.data || {};
          return {
            uri: d.uri,
            name: d.name || d.profile?.name || '',
            sub: d.artists?.items?.map((a) => a.profile?.name).join(', ') || d.ownerV2?.data?.name || d.publisher?.name || '',
            kind: typeLabel[d.__typename] || d.__typename || '',
            img: d.albumOfTrack?.coverArt?.sources?.[0]?.url || d.coverArt?.sources?.[0]?.url || d.visuals?.avatarImage?.sources?.[0]?.url || d.images?.items?.[0]?.sources?.[0]?.url || '',
            round: d.__typename === 'Artist',
            isTrack: d.__typename === 'Track',
          };
        }).filter((i) => i.uri && i.name);
      } catch { spotItems = []; }
    }
    // last row: Spotify's full search page for everything else (songs lists, podcasts, profiles, genres)
    if (term.trim()) spotItems.push({ uri: '', name: `See all results for “${term.trim()}”`, sub: 'Opens Spotify search', kind: '', img: '', all: term.trim() });
    spotSel = 0;
    drawSpot();
  }
  function actSpot(it, playNow) {
    if (!it) return;
    closeSpot();
    if (it.all) { Spicetify.Platform.History.push('/search/' + encodeURIComponent(it.all)); return; }
    if (it.isTrack || playNow) Spicetify.Player.playUri(it.uri);
    else Spicetify.Platform.History.push(Spicetify.URI.fromString(it.uri).toURLPath(true));
  }
  let spotTimer = 0;
  listen(spotInput, 'input', () => { clearTimeout(spotTimer); spotTimer = setTimeout(() => runSpot(spotInput.value), 140); });
  listen(spotInput, 'keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!spotItems.length) return;
      spotSel = (spotSel + (e.key === 'ArrowDown' ? 1 : -1) + spotItems.length) % spotItems.length;
      drawSpot();
      spotList.children[spotSel]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') { e.preventDefault(); actSpot(spotItems[spotSel], e.metaKey || e.ctrlKey); }
    else if (e.key === 'Escape') { e.preventDefault(); closeSpot(); }
  });
  listen(spot, 'pointerdown', (e) => { if (e.target === spot) closeSpot(); });
  // The top search box opens this panel too (Spotify's own dropdown stays closed); typing carries over.
  listen(document, 'pointerdown', (e) => {
    const input = e.target instanceof Element && e.target.closest('#global-nav-bar form[role="search"]') && document.querySelector('#global-nav-bar form[role="search"] input');
    if (!input || e.target.closest('button')) return;
    e.preventDefault();
    e.stopPropagation();
    openSpot();
  }, true);
  listen(document, 'focusin', (e) => {
    if (e.target instanceof Element && e.target.matches('#global-nav-bar form[role="search"] input') && spot.hidden && !route().startsWith('/search')) { e.target.blur(); openSpot(); }
  }, true);
  listen(document, 'keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); spot.hidden ? openSpot() : closeSpot(); }
  }, true);

  // ---------------- right-click: Spotify's real menus on Tess's own items ----------------
  // Spotify builds its item menus inside its library rows. Tess keeps that list (hidden) and, when you right-click
  // one of its own items, finds Spotify's row for the same thing and right-clicks it at your pointer, so you get the
  // exact Spotify menu (queue, edit, delete, folders, pin, share...). Rows only exist near the top of the list, so if
  // it isn't there Tess types the name into Spotify's (hidden) library filter first and clears it afterwards.
  // Things that aren't in your library (search results, recommendations) get a small Tess menu instead.
  const libRowUri = (u) => (u === 'spotify:local-files' ? 'spotify:collection:local-files' : u);
  // list rows in the sidebar, cards when the library is expanded
  const findSpotifyRow = (uri) => document.getElementById('listrow-title-' + libRowUri(uri))?.closest('[data-encore-id="listRow"]')
    || document.querySelector(`#Desktop_LeftSidebar_Id [id="card-title-${libRowUri(uri)}"]`)?.closest('[data-encore-id="card"]');
  const libFilterInput = () => [...document.querySelectorAll('#Desktop_LeftSidebar_Id input[type="search"], #Desktop_LeftSidebar_Id input[placeholder]')].find((i) => !i.closest('#tess-timeline'));
  const setReactValue = (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  async function openItemMenu(it, e) {
    e.preventDefault();
    e.stopPropagation();
    const at = { clientX: e.clientX, clientY: e.clientY };
    let row = findSpotifyRow(it.uri);
    let filtered = null;
    if (!row && it.name && libItems.some((i) => i.uri === it.uri)) {
      filtered = libFilterInput();
      if (filtered) {
        setReactValue(filtered, it.name);
        row = await waitFor(() => findSpotifyRow(it.uri), 1800);
      }
    }
    if (row) {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, ...at }));
      if (filtered) {
        // clear the filter once the menu has closed
        const clear = setInterval(() => { if (!document.querySelector('#context-menu')) { clearInterval(clear); setReactValue(filtered, ''); } }, 300);
      }
      return;
    }
    if (filtered) setReactValue(filtered, '');
    openTessMenu(it, at);
  }
  const tessMenu = mount(el('<div id="tess-menu" role="menu" hidden></div>'));
  function openTessMenu(it, at) {
    const isTrack = it.uri.startsWith('spotify:track:');
    const path = (() => { try { return Spicetify.URI.fromString(it.uri).toURLPath(true); } catch { return ''; } })();
    const entries = [
      ['Play', () => Spicetify.Player.playUri(it.uri)],
      isTrack && ['Add to queue', () => Spicetify.addToQueue([{ uri: it.uri }])],
      path && ['Open', () => Spicetify.Platform.History.push(path)],
      ['Save to Your Library', () => Spicetify.Platform.LibraryAPI.add({ uris: [it.uri] })],
      ['Copy link', () => navigator.clipboard.writeText('https://open.spotify.com' + (path || ''))],
    ].filter(Boolean);
    tessMenu.replaceChildren(...entries.map(([label, fn]) => {
      const b = el('<button role="menuitem"></button>');
      b.textContent = label;
      b.onclick = () => { tessMenu.hidden = true; fn(); };
      return b;
    }));
    tessMenu.hidden = false;
    const w = 220, h = entries.length * 38 + 12;
    tessMenu.style.left = Math.min(at.clientX, innerWidth - w - 8) + 'px';
    tessMenu.style.top = Math.min(at.clientY, innerHeight - h - 8) + 'px';
  }
  listen(document, 'pointerdown', (e) => { if (!tessMenu.hidden && !tessMenu.contains(e.target)) tessMenu.hidden = true; }, true);
  listen(document, 'keydown', (e) => { if (e.key === 'Escape') tessMenu.hidden = true; });
  // one listener for every Tess-drawn item
  listen(document, 'contextmenu', (e) => {
    const t = e.target instanceof Element && e.target.closest('.tt-item, .td-cover, .ts-row, .otd-song, [data-tess-uri]');
    if (!t) return;
    const uri = t.dataset.uri || t.dataset.tessUri;
    if (!uri) return;
    openItemMenu({ uri, name: t.dataset.name || t.title || t.querySelector('b')?.textContent || '' }, e);
  }, true);

  // ---------------- cover-to-page transition ----------------
  // Click a cover anywhere and it flies into the header of the album or playlist that opens (View Transitions).
  let pendingCover = null;
  listen(document, 'pointerdown', (e) => {
    const holder = e.target instanceof Element && e.target.closest('[data-encore-id="card"], [data-encore-id="listRow"], [role="row"], .tt-item, .td-cover, .view-homeShortcutsGrid-shortcut, .td-open');
    const img = holder?.classList.contains('td-open') ? document.querySelector('.td-cover.on img') : holder?.querySelector('img');
    const art = !img && holder?.querySelector('.tt-art');
    pendingCover = img || art ? { node: img || art, at: performance.now() } : null;
  }, true);
  const History = Spicetify.Platform.History;
  const originalPush = History.push;
  const waitFor = (find, ms) => new Promise((resolve) => {
    const t0 = performance.now();
    const tick = () => { const n = find(); if (n || performance.now() - t0 > ms) resolve(n || null); else setTimeout(tick, 16); };
    tick();
  });
  History.push = function tessPush(to, ...rest) {
    const path = typeof to === 'string' ? to : to?.pathname || '';
    const cover = pendingCover && performance.now() - pendingCover.at < 1200 ? pendingCover.node : null;
    pendingCover = null;
    if (!cover || !document.startViewTransition || document.hidden || !/^\/(album|playlist|collection)\b/.test(path) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return originalPush.call(this, to, ...rest);
    }
    let dest = null;
    cover.style.viewTransitionName = 'tess-cover';
    const vt = document.startViewTransition(async () => {
      cover.style.viewTransitionName = '';
      originalPush.call(this, to, ...rest);
      // the screen is frozen while this waits, so never long: if the new page isn't drawn quickly, just cross-fade
      dest = await waitFor(() => document.querySelector('.main-entityHeader-imageContainer img, .main-entityHeader-image'), 220);
      if (dest) dest.style.viewTransitionName = 'tess-cover';
    });
    vt.ready.catch(() => {});
    vt.finished.catch(() => {}).finally(() => { if (dest) dest.style.viewTransitionName = ''; cover.style.viewTransitionName = ''; });
  };
  onDispose(() => { History.push = originalPush; });

  // ---------------- artist pages: full-height motion header ----------------
  const canvasCache = new Map();
  // A song's Canvas: from the player's data when it's the current song, otherwise asked of Spotify.
  // The video for the current song: its own Canvas, else a Canvas from the artist's top songs (most songs have no
  // Canvas of their own), else nothing — and the cover then drifts slowly instead.
  async function songVideo(trackUri) {
    const own = await trackCanvas(trackUri);
    if (own) return own;
    const artist = item()?.uri === trackUri ? (item()?.artists?.[0]?.uri || meta().artist_uri) : null;
    return artist ? (await artistCanvas(artist)) || '' : '';
  }
  async function trackCanvas(trackUri) {
    if (!trackUri) return '';
    const m = item()?.uri === trackUri ? meta() : {};
    if (m['canvas.fileId'] && String(m['canvas.type'] || '').startsWith('VIDEO')) return m['canvas.fileId'];
    if (!safe(() => Spicetify.GraphQL.Request && Spicetify.GraphQL.Definitions.canvas)) return '';
    if (!trackCanvasCache.has(trackUri)) {
      const p = Promise.resolve().then(() => Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.canvas, { trackUri }))
        .then((c) => { const cv = c?.data?.trackUnion?.canvas; return cv?.fileId && String(cv.type).startsWith('VIDEO') ? cv.fileId : ''; })
        .catch(() => '');
      trackCanvasCache.set(trackUri, p);
      if (trackCanvasCache.size > 40) trackCanvasCache.delete(trackCanvasCache.keys().next().value);
      // a failed or empty answer (or one from before GraphQL was ready) is retried next time
      p.then((id) => { if (!id && trackCanvasCache.get(trackUri) === p) trackCanvasCache.delete(trackUri); });
    }
    return trackCanvasCache.get(trackUri);
  }

  // Spotify keeps decoding its own Canvas in the panel even though Tess hides it; stop it whenever it starts.
  listen(document, 'play', (e) => {
    const v = e.target;
    if (v instanceof HTMLVideoElement && !v.matches('.tess-video, .tess-hero-video, #tess-np video') && v.closest('.Root__right-sidebar-peek') && !v.checkVisibility()) v.pause();
  }, true);
  async function artistCanvas(artistUri) {
    if (!artistUri) return '';
    if (!safe(() => Spicetify.GraphQL.Request && Spicetify.GraphQL.Definitions.queryArtistOverview)) return '';
    const cached = canvasCache.get(artistUri);
    if (cached) {
      canvasCache.delete(artistUri);
      canvasCache.set(artistUri, cached);
      return cached;
    }
    const p = (async () => {
      let fileId = '';
      try {
        const r = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.queryArtistOverview, {
          uri: artistUri, locale: '', includePrerelease: false,
        });
        const tracks = r?.data?.artistUnion?.discography?.topTracks?.items || [];
        // ask about all six at once; take the first in chart order that has a video
        const found = await Promise.all(tracks.slice(0, 6).map((t) => Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.canvas, { trackUri: t.track.uri })
          .then((c) => { const cv = c?.data?.trackUnion?.canvas; return cv?.fileId && String(cv.type).startsWith('VIDEO') ? cv.fileId : ''; })
          .catch(() => '')));
        fileId = found.find(Boolean) || '';
        if (!fileId) {
          // many artists have a Canvas on a deep cut but none on a top-6 song. Their watch feed (the same feed
          // Spotify's "related music videos" row reads) lists a wider set of tracks with the video attached
          const feedUri = r?.data?.artistUnion?.watchFeedEntrypoint?.entrypointUri;
          if (feedUri) {
            const feed = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.watchFeedEntity, { watchFeedUri: feedUri }).catch(() => null);
            const item = feed?.data?.getWatchFeedForEntity?.items?.find((it) => it?.data?.canvas?.fileId && String(it.data.canvas.type).startsWith('VIDEO'));
            fileId = item?.data?.canvas?.fileId || '';
          }
        }
      } catch {}
      return fileId;
    })();
    canvasCache.set(artistUri, p);
    if (canvasCache.size > 40) canvasCache.delete(canvasCache.keys().next().value);
    // remember only real answers; a failed or empty lookup is retried next time
    p.then((fileId) => { if (!fileId && canvasCache.get(artistUri) === p) canvasCache.delete(artistUri); });
    return p;
  }

  function findHeaderBackground() {
    const root = document.querySelector('.before-scroll-node');
    if (!root) return null;
    return [...root.querySelectorAll('div')].find((d) => /url\(/.test(getComputedStyle(d).backgroundImage));
  }

  // Light or dark text, picked from how bright the bottom of the header is.
  const probe = document.createElement('canvas');
  probe.width = 32;
  probe.height = 12;
  function headerIsLight(source) {
    try {
      const ctx = probe.getContext('2d', { willReadFrequently: true });
      const w = source.videoWidth || source.naturalWidth;
      const h = source.videoHeight || source.naturalHeight;
      if (!w || !h) return null;
      ctx.drawImage(source, 0, h * 0.62, w, h * 0.3, 0, 0, 32, 12);
      const d = ctx.getImageData(0, 0, 32, 12).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      return sum / (d.length / 4) > 168;
    } catch {
      return null;
    }
  }

  let heroTimer = 0;
  let heroStall = 0;
  let heroVideo = null;
  onDispose(() => { clearInterval(heroTimer); clearTimeout(heroStall); if (heroVideo) { releaseCanvas(heroVideo); heroVideo = null; } });
  function setHeroHeight() {
    const mv = document.querySelector('#main-view');
    if (!mv) return;
    // end the header so the play/follow row sits just above the floating bar on the first screen
    const page = document.querySelector('[data-testid="artist-page"]');
    const hdr = page?.querySelector('.main-entityHeader-container');
    const bar = document.getElementById('tess-bar')?.getBoundingClientRect();
    const r = mv.getBoundingClientRect();
    if (!hdr) return html.style.setProperty('--tess-hero-h', Math.round(r.height) + 'px');
    let scroller = hdr.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const top0 = hdr.getBoundingClientRect().top + (scroller?.scrollTop || 0);
    const limit = (bar ? bar.top : r.bottom - 80) - 12;
    const actions = page.querySelector('[data-testid="action-bar"]')?.getBoundingClientRect().height || 104;
    html.style.setProperty('--tess-hero-h', Math.round(limit - actions - top0) + 'px');
  }
  onDispose(() => {
    html.style.removeProperty('--tess-hero-h');
    document.querySelectorAll('video.tess-hero-video').forEach((v) => releaseCanvas(v));
    document.querySelectorAll('.tess-hero-switch, .tess-hero-made, .tess-hero-video').forEach((n) => n.remove());
    document.querySelectorAll('.tess-hero-bg').forEach((n) => n.classList.remove('tess-hero-bg', 'video-ready'));
  });

  const heroPrefs = () => { try { return JSON.parse(localStorage.getItem('tess:heroPref') || '{}'); } catch { return {}; } };
  function placeHeroSwitch(artistUri, fallback) {
    const sw = el('<div class="tess-hero-switch" role="radiogroup" aria-label="Header"><button data-v="photo">Photo</button><button data-v="video">Video</button></div>');
    const current = heroPrefs()[artistUri] === 'photo' ? 'photo' : 'video';
    sw.querySelectorAll('button').forEach((b) => {
      b.setAttribute('aria-checked', String(b.dataset.v === current));
      b.onclick = () => {
        const prefs = heroPrefs();
        if (b.dataset.v === 'photo') prefs[artistUri] = 'photo'; else delete prefs[artistUri];
        try { localStorage.setItem('tess:heroPref', JSON.stringify(prefs)); } catch {}
        onRoute();
      };
    });
    (document.querySelector('[data-testid="artist-page"] .main-entityHeader-container') || fallback).appendChild(sw);
  }
  let lastArtistPage = null, lastArtistUri = '', lastRoutedPath = '', lastWantVideo = false, lastArtistSetting = false, routeRun = 0;
  async function onRoute() {
    if (stale()) return;
    const path = route();
    const isArtist = /^\/artist\/[^/]+\/?$/.test(path);
    const artistUri = isArtist ? 'spotify:artist:' + path.split('/')[2] : '';
    // Per artist you can pick Photo or Video (a small switch on the page); the default is the video.
    const wantVideo = isArtist && settings.artistVideo && heroPrefs()[artistUri] !== 'photo';
    const pageNow = isArtist ? document.querySelector('[data-testid="artist-page"]') : null;
    const samePage = pageNow && pageNow === lastArtistPage && pageNow.querySelector('.main-entityHeader-container');
    if (isArtist && samePage && lastArtistUri === artistUri && lastWantVideo === wantVideo && lastArtistSetting === settings.artistVideo &&
        heroVideo && heroVideo.isConnected && heroVideo._tessUrl && heroVideo.dataset.fileId) {
      lastRoutedPath = path;
      setHeroHeight();
      heroScroll(artistScroller());
      if (!document.querySelector('.tess-hero-switch')) placeHeroSwitch(artistUri, heroVideo.parentElement);
      return;
    }
    const run = ++routeRun;
    lastRoutedPath = path;
    // a newer run (another page, or the Photo/Video switch re-running this one) retires every earlier run:
    // without this, a run still waiting on the video fetch could finish last and put the wrong header back
    const fresh = () => run === routeRun && route() === path && !stale();
    if (heroVideo) { releaseCanvas(heroVideo); heroVideo = null; }
    clearTimeout(heroStall);
    heroStall = 0;
    html.classList.toggle('tess-artist', isArtist);
    html.classList.toggle('tess-discography', /^\/artist\/[^/]+\/discography(?:\/|$)/.test(path));
    html.classList.toggle('tess-on-settings', path.startsWith('/preferences'));
    html.classList.remove('tess-hero-light', 'tess-hero-past', 'tess-artist-portrait', 'tess-titled');
    document.querySelectorAll('.tess-hero-made').forEach((n) => n.remove());
    html.style.setProperty('--tess-scroll-p', '0');
    clearInterval(heroTimer);
    if (!isArtist) {
      if (artistColors) { artistColors = null; auroraColors = songColors; paintAurora(); }
      return;
    }
    setHeroHeight();
    // Start the video straight away, before Spotify has even drawn the header, into a video element that waits
    // offstage. The still picture is never hidden while it loads: it shows at once and the video fades in over it
    // once its first frame is ready.
    let bg = null;
    const early = wantVideo ? (async () => {
      const fileId = await artistCanvas(artistUri);
      if (!fileId || !fresh()) return null;
      // created in the page's own document: a template-made video is inert and never loads media
      const v = document.createElement('video');
      v.className = 'tess-hero-video';
      v.muted = true;
      v.loop = true;
      v.playsInline = true;
      heroVideo = v;
      const ok = await playCanvas(v, fileId, (on) => {
        if (on || !fresh() || heroVideo !== v) return;
        if (heroVideo === v) heroVideo = null;
        v.classList.remove('ready');
        bg?.classList.remove('video-ready');
        try { v.pause(); } catch {}
      });
      if (!ok) { if (heroVideo === v) heroVideo = null; releaseCanvas(v); return null; }
      if (!fresh()) { if (heroVideo === v) heroVideo = null; releaseCanvas(v); return null; }
      return v;
    })() : Promise.resolve(null);
    // wait for the NEW artist's page; right after a route change the previous page is still in the DOM.
    // A re-run for the SAME artist (the Photo/Video switch) keeps the same page element, so accept it
    // at once — waiting for a different element used to stall the repaint by the whole loop.
    const oldPage = lastArtistPage;
    for (let t = 0; t < 60; t++) {
      const pg = document.querySelector('[data-testid="artist-page"]');
      if (pg && pg.querySelector('.main-entityHeader-container') && (pg !== oldPage || lastArtistUri === artistUri)) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    if (!fresh()) return;
    lastArtistPage = document.querySelector('[data-testid="artist-page"]');
    lastArtistUri = artistUri;
    lastWantVideo = wantVideo;
    lastArtistSetting = settings.artistVideo;
    for (let tries = 0; tries < 60 && !bg; tries++) {
      // Spotify marks artists without a header photo with a "Norm" header: stop waiting for one
      if (tries > 8 && document.querySelector('[data-testid="artist-page"] .main-entityHeader-container img')) break;
      bg = findHeaderBackground();
      if (!bg) await new Promise((r) => setTimeout(r, tries < 20 ? 50 : 200));
    }
    if (!bg && fresh()) {
      // No header photo (smaller artists): build one from their portrait, softly blurred and enlarged, so the page
      // still opens on a full-height picture; the portrait itself is centred above the name.
      const hdr = document.querySelector('[data-testid="artist-page"] .main-entityHeader-container');
      const portrait = hdr?.querySelector('img')?.src;
      const holder = document.querySelector('.before-scroll-node');
      if (hdr && portrait && holder) {
        holder.querySelectorAll('.tess-hero-made').forEach((n) => n.remove());
        const wrap = el('<div class="tess-hero-made"><div class="tess-hero-bg tess-hero-portrait"></div></div>');
        wrap.firstElementChild.style.backgroundImage = `url("${portrait}")`;
        holder.appendChild(wrap);
        html.classList.add('tess-artist-portrait');
        bg = wrap.firstElementChild;
      }
    }
    if (!bg || !fresh()) return;
    bg.classList.add('tess-hero-bg');
    // the Photo / Video switch, top right of the header; shown only when this artist has a video
    document.querySelectorAll('.tess-hero-switch').forEach((n) => n.remove());
    const hasVideo = settings.artistVideo && !!(await artistCanvas(artistUri));
    if (!fresh()) return;
    if (hasVideo) {
      placeHeroSwitch(artistUri, bg.parentElement);
    }
    const fitHero = () => {
      setHeroHeight();
      // the video stays behind the whole page, like Apple Music; scrolling blurs and dims it instead of cutting it off
      const mv = document.querySelector('#main-view');
      if (!mv || !bg.isConnected) return;
      const h = Math.round(mv.getBoundingClientRect().bottom - bg.parentElement.getBoundingClientRect().top);
      // the picture fills the whole page area (CSS); clear any fixed height an older version set
      bg.style.removeProperty('height');
      bg.parentElement.style.removeProperty('height');
      void h;
    };
    fitHero();
    heroScroll(artistScroller());
    later(400, fitHero);
    later(1200, fitHero);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (fresh()) { artistColors = paletteOf(img); if (artistColors) { auroraColors = artistColors; paintAurora(); } }
      const light = headerIsLight(img);
      if (light !== null && fresh()) html.classList.toggle('tess-hero-light', light);
    };
    img.src = (getComputedStyle(bg).backgroundImage.match(/url\("?(.*?)"?\)/) || [])[1] || '';

    bg.querySelectorAll('video.tess-hero-video').forEach((old) => { releaseCanvas(old); old.remove(); });
    bg.classList.remove('video-ready');
    if (!wantVideo) return;
    const v = await early;
    if (!fresh()) return;
    if (!v) return;
    if (!v._tessUrl || !v.dataset.fileId) {
      if (heroVideo === v) heroVideo = null;
      releaseCanvas(v);
      return;
    }
    bg.appendChild(v);
    if (v.paused) v.play().catch(() => {});
    const showStill = () => { v.classList.remove('ready'); bg.classList.remove('video-ready'); };
    const showVideo = () => {
      if (!fresh() || !v.isConnected || !v._tessUrl || !v.dataset.fileId) return;
      v.classList.add('ready');
      bg.classList.add('video-ready');
    };
    if (v.readyState >= 2) showVideo();
    v.addEventListener('loadeddata', () => { clearTimeout(heroStall); showVideo(); });
    v.addEventListener('waiting', () => {
      clearTimeout(heroStall);
      heroStall = setTimeout(() => { if (fresh() && v.isConnected) showStill(); }, 350);
    });
    v.addEventListener('playing', () => { clearTimeout(heroStall); showVideo(); });
    v.addEventListener('error', () => {
      clearTimeout(heroStall);
      if (!fresh()) return;
      showStill();
      if (heroVideo === v) heroVideo = null;
      releaseCanvas(v);
    });
    {
      heroTimer = setInterval(() => {
        if (!v.isConnected) return clearInterval(heroTimer);
        // reading pixels back from the GPU isn't free: only while the title is over the video and the window is visible
        if (document.hidden || heroP > 0.4 || !v.classList.contains('ready')) return;
        const light = headerIsLight(v);
        if (light !== null) html.classList.toggle('tess-hero-light', light);
      }, 4000);
    }
  }
  // Scroll drives two things on artist pages: Spotify's top strip stays hidden while the hero fills the page,
  // and --tess-scroll-p (0 at the top, 1 once the header is gone) blurs and dims the video behind.
  let heroP = 0;
  function heroScroll(scroller) {
    if (!html.classList.contains('tess-artist') || !scroller?.contains(document.querySelector('[data-testid="artist-page"]'))) return;
    const hero = parseInt(getComputedStyle(html).getPropertyValue('--tess-hero-h')) || 600;
    html.classList.toggle('tess-hero-past', scroller.scrollTop > hero - 160);
    heroP = Math.min(1, Math.max(0, scroller.scrollTop / (hero * 0.75)));
    html.style.setProperty('--tess-scroll-p', heroP.toFixed(3));
    // once the video is a soft blur there's no point decoding it
    const v = document.querySelector('video.tess-hero-video.ready');
    if (v) { if (heroP > 0.97) { if (!v.paused) v.pause(); } else if (v.paused && !document.hidden) v.play().catch(() => {}); }
  }
  const artistScroller = () => {
    let e = document.querySelector('[data-testid="artist-page"]');
    while (e && !/auto|scroll/.test(getComputedStyle(e).overflowY)) e = e.parentElement;
    return e;
  };
  // The strip across the top of a page appears together with the page's name, once the page's own big title has
  // scrolled up under it (Apple Music's way). Spotify showed its strip early and the name only later, so for a long
  // stretch it was a blank band; on some pages the name never appeared.
  function bandTitle(scroller) {
    if (html.classList.contains('tess-discography')) return;
    if (!scroller.closest?.('.main-view-container, #main-view') && !scroller.querySelector?.('.main-view-container')) return;
    const band = document.querySelector('.main-topBar-container');
    if (!band) return;
    const title = scroller.querySelector('[data-testid="entityTitle"], .main-entityHeader-title, h1');
    const past = title ? title.getBoundingClientRect().bottom < band.getBoundingClientRect().bottom + 4 : scroller.scrollTop > 240;
    html.classList.toggle('tess-titled', past && scroller.scrollTop > 0);
  }
  listen(document, 'scroll', (e) => {
    if (!(e.target instanceof Element)) return;
    heroScroll(e.target);
    bandTitle(e.target);
    if (setNav) markSettingsNav();
    // track lists: the sticky column header turns to glass only while it is actually stuck
    const head = e.target.querySelector?.('.main-trackList-trackListHeader');
    if (head) head.classList.toggle('tess-stuck', head.getBoundingClientRect().top <= parseFloat(getComputedStyle(head).top) + e.target.getBoundingClientRect().top + 1 && e.target.scrollTop > 0);
  }, { capture: true, passive: true });
  const unlisten = Spicetify.Platform.History.listen(() => later(0, onRoute));
  onDispose(() => typeof unlisten === 'function' && unlisten());
  listen(window, 'resize', () => {
    setHeroHeight();
    later(100, () => {
      if (route() === lastRoutedPath) { setHeroHeight(); heroScroll(artistScroller()); return; }
      onRoute();
    });
  });
  // ---------------- Tess Support (in-Spotify Liquid Glass invite + Pi chat popup) ----------------
  // Only shown on Macs with an active invite or installed Tess Support; uninvited Macs render nothing at all.
  let supState = { state: 'none', asked: false, install: null };
  let supBtn = null;
  let supInviteEl = null;
  let supChatEl = null;
  let supInstallPoll = null;
  let supChatPoll = null;
  let supChatSeq = 0;
  let supChatSynced = false;
  let supChatSync = null;
  let supChatResetting = false;
  let supChatResetGen = 0;
  let supChatBusy = false;
  let supActiveStreamEl = null;
  let supStreamText = '';
  let supToolPillEl = null;
  let supLastError = null;

  async function supportAPI(path, opts = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt === 1) {
        await new Promise((r) => setTimeout(r, 350));
      }
      const reached = await miniReady(attempt === 1);
      if (stale()) return null;
      if (!reached) continue;
      const key = miniKey;
      const endpoint = typeof path === 'function' ? path() : path;
      const sep = endpoint.includes('?') ? '&' : '?';
      const url = `${MINI}${endpoint}${sep}k=${encodeURIComponent(key)}`;
      const res = await fetch(url, { mode: 'cors', ...opts }).catch(() => null);
      if (res && res.ok) {
        const data = await res.json().catch(() => ({ ok: true }));
        if (stale()) return null;
        if (typeof path !== 'function' || key === miniKey) return data;
        continue;
      }
      if (res && res.status !== 404) return null;
    }
    return null;
  }

  async function supportFetchStatus() {
    const d = await supportAPI('/support');
    if (d && (d.state === 'none' || d.state === 'invited' || d.state === 'installed')) {
      supState = d;
      syncSupportButton();
      return d;
    }
    return null;
  }

  const LIFEBUOY_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M4.93 4.93l4.24 4.24M14.83 14.83l4.24 4.24M19.07 4.93l-4.24 4.24M9.17 14.83l-4.24 4.24"/></svg>';

  function syncSupportButton() {
    if (supState.state !== 'invited' && supState.state !== 'installed') {
      supBtn?.remove();
      supBtn = null;
      return;
    }
    if (!supBtn) {
      supBtn = el(`<button id="tess-sup-btn" class="tess-sup-btn" type="button" aria-label="Tess Support" title="Tess Support">${LIFEBUOY_SVG}</button>`);
      supBtn.onclick = () => openSupportUI(false);
    }
    supBtn.classList.toggle('has-invite', supState.state === 'invited');
    supBtn.title = supState.state === 'installed' ? 'Tess Support' : 'Set up Tess Support';
    const anchor = document.querySelector('[data-testid="user-widget-link"]')?.parentElement;
    if (anchor && supBtn.parentElement !== anchor) {
      anchor.prepend(supBtn);
    } else if (!anchor && !supBtn.isConnected) {
      document.body.appendChild(supBtn);
    }
  }

  function closeSupportInvite() {
    clearInterval(supInstallPoll);
    supInstallPoll = null;
    if (!supInviteEl) return;
    const node = supInviteEl;
    supInviteEl = null;
    node.classList.add('bye');
    setTimeout(() => node.remove(), 220);
  }

  function setInviteProgress(info) {
    if (!supInviteEl) return;
    const phase = info?.phase || 'installing';
    const pct = typeof info?.progress === 'number' ? Math.max(0, Math.min(1, info.progress)) : 0;
    const step = String(info?.step || 'Setting up Tess Support');
    const detail = String(info?.detail || '');
    supInviteEl.classList.toggle('is-installing', phase === 'installing');
    supInviteEl.classList.toggle('is-failed', phase === 'failed');
    const fill = q(supInviteEl, '.tsup-bar-fill');
    const stepEl = q(supInviteEl, '.tsup-step');
    const detailEl = q(supInviteEl, '.tsup-detail');
    if (fill) {
      fill.classList.toggle('indeterminate', phase === 'installing' && pct <= 0.01);
      fill.style.width = `${Math.max(4, Math.round(pct * 100))}%`;
    }
    if (stepEl) stepEl.textContent = step;
    if (detailEl) detailEl.textContent = detail;
  }

  function pollSupportInstall() {
    clearInterval(supInstallPoll);
    if (stale()) return;
    const startedAt = Date.now();
    let lastKey = '';
    let lastChange = startedAt;
    supInstallPoll = setInterval(async () => {
      const d = await supportFetchStatus();
      if (!d) return;
      if (d.state === 'installed' || d.install?.phase === 'done') {
        clearInterval(supInstallPoll);
        supInstallPoll = null;
        setInviteProgress({ phase: 'done', progress: 1, step: 'Tess Support is ready', detail: 'Opening chat inside Spotify…' });
        later(550, () => {
          closeSupportInvite();
          openSupportChat();
        });
      } else if (d.install?.phase === 'failed') {
        clearInterval(supInstallPoll);
        supInstallPoll = null;
        setInviteProgress(d.install);
      } else if (d.install) {
        const key = `${d.install.progress ?? ''}|${d.install.step ?? ''}|${d.install.detail ?? ''}`;
        if (key !== lastKey) {
          lastKey = key;
          lastChange = Date.now();
        } else if ((d.install.progress ?? 0) <= 0.02 && Date.now() - lastChange > 45000) {
          clearInterval(supInstallPoll);
          supInstallPoll = null;
          setInviteProgress({ phase: 'failed', progress: 0, step: 'Taking too long', detail: 'Click Try again to retry.' });
          return;
        }
        setInviteProgress(d.install);
      } else if (d.state === 'invited' && Date.now() - startedAt > 5000) {
        clearInterval(supInstallPoll);
        supInstallPoll = null;
        setInviteProgress({ phase: 'failed', progress: 0, step: 'Setup stopped', detail: 'Click Try again to retry.' });
      }
    }, 450);
  }

  function openSupportInvite() {
    if (supInviteEl) return;
    const card = el(`
      <div id="tess-sup-invite" role="dialog" aria-modal="true" aria-label="Tess Support">
        <div class="tsup-inv-card">
          <button class="tsup-inv-x" type="button" aria-label="Close">×</button>
          <div class="tsup-inv-head">
            <div class="tsup-emblem">${LIFEBUOY_SVG}</div>
            <div class="tsup-pill">Invited by Krish</div>
            <h2>Want a hand with Tess?</h2>
            <p>A tiny built-in chat right inside Spotify. Only invited Macs see it, and nothing runs unless you open it.</p>
          </div>
          <ul class="tsup-rows">
            <li><span class="tsup-dot green"></span><div><b>Checks what broke</b><small>Runs Tess’s quick check-up and writes down the details for Krish.</small></div></li>
            <li><span class="tsup-dot blue"></span><div><b>Asks before any screenshot</b><small>Never captures other apps, audio, or anything without your yes.</small></div></li>
            <li><span class="tsup-dot violet"></span><div><b>Fast &amp; lightweight</b><small>Powered by Pi’s ~46 MB standalone runtime with Tess’s support skills.</small></div></li>
          </ul>
          <div class="tsup-prog" aria-live="polite">
            <div class="tsup-bar"><div class="tsup-bar-fill indeterminate"></div></div>
            <div class="tsup-step">Starting setup…</div>
            <div class="tsup-detail">Preparing download</div>
          </div>
          <div class="tsup-inv-foot">
            <button class="twn-secondary tsup-decline" type="button">Not now</button>
            <button class="twn-primary tsup-accept" type="button">Add Tess Support</button>
            <button class="twn-secondary tsup-retry" type="button">Try again</button>
          </div>
        </div>
      </div>
    `);
    supInviteEl = card;
    document.body.appendChild(card);

    const startInstall = async () => {
      setInviteProgress({ phase: 'installing', progress: 0.02, step: 'Starting setup', detail: 'Verifying invite…' });
      await supportAPI('/support/install', { method: 'POST' });
      pollSupportInstall();
    };

    q(card, '.tsup-inv-x').onclick = () => closeSupportInvite();
    q(card, '.tsup-decline').onclick = async () => {
      await supportAPI('/support/decline', { method: 'POST' });
      supState.asked = true;
      closeSupportInvite();
    };
    q(card, '.tsup-accept').onclick = startInstall;
    q(card, '.tsup-retry').onclick = startInstall;

    if (supState.install?.phase === 'installing') {
      setInviteProgress(supState.install);
      pollSupportInstall();
    }
  }

  function appendChatBubble(role, text, opts = {}) {
    if (!supChatEl) return null;
    const feed = q(supChatEl, '.tsup-feed');
    q(supChatEl, '.tsup-empty')?.classList.add('gone');
    const row = el(`<div class="tsup-msg ${role}"></div>`);
    const bubble = el('<div class="tsup-bubble"></div>');
    bubble.textContent = text;
    row.appendChild(bubble);
    if (opts.consent) {
      const actions = el('<div class="tsup-consent"></div>');
      const yes = el('<button type="button" class="tsup-chip yes">Yes, go ahead</button>');
      const no = el('<button type="button" class="tsup-chip no">No thanks</button>');
      const pick = (word) => {
        yes.disabled = true;
        no.disabled = true;
        actions.classList.add('done');
        sendSupportMessage(word);
      };
      yes.onclick = () => pick('yes');
      no.onclick = () => pick('no');
      actions.append(yes, no);
      row.appendChild(actions);
    }
    feed.appendChild(row);
    feed.scrollTop = feed.scrollHeight;
    return bubble;
  }

  function showToolPill(label) {
    if (!supChatEl) return;
    const feed = q(supChatEl, '.tsup-feed');
    q(supChatEl, '.tsup-empty')?.classList.add('gone');
    if (supToolPillEl) {
      supToolPillEl.classList.remove('active');
      supToolPillEl.classList.add('done');
    }
    supToolPillEl = el('<div class="tsup-tool active"><span class="tsup-tool-dot"></span><span class="tsup-tool-txt"></span></div>');
    q(supToolPillEl, '.tsup-tool-txt').textContent = label || 'Working…';
    feed.appendChild(supToolPillEl);
    feed.scrollTop = feed.scrollHeight;
  }

  function finishToolPill(isError) {
    if (!supToolPillEl) return;
    supToolPillEl.classList.remove('active');
    supToolPillEl.classList.add(isError ? 'err' : 'done');
    supToolPillEl = null;
  }

  function setChatBusy(isBusy) {
    supChatBusy = !!isBusy;
    if (!supChatEl) return;
    supChatEl.classList.toggle('busy', supChatBusy);
    const sendBtn = q(supChatEl, '.tsup-send');
    if (sendBtn) sendBtn.setAttribute('aria-label', supChatBusy ? 'Stop' : 'Send');
  }

  const supHandledCmds = new Set();
  function collectSpotifyState() {
    const curRoute = route();
    const main = document.querySelector('main, [data-testid="main-view-container"], .main-view-container__scroll-node');
    const artistFromRoute = curRoute.match(/^\/artist\/([A-Za-z0-9]+)/)?.[1] || '';
    const artistFromTrack = Spicetify?.Player?.data?.item?.artists?.[0]?.uri?.split(':')?.[2] || '';
    const artistLink = document.querySelector('main a[href^="/artist/"]')?.getAttribute('href')?.match(/^\/artist\/([A-Za-z0-9]+)/)?.[1] || '';
    const marks = [...new Set([...document.querySelectorAll('[data-tess]')].map((n) => n.getAttribute('data-tess')).filter(Boolean))].slice(0, 20);
    const sections = [...new Set([...document.querySelectorAll('main [data-testid]')].map((n) => n.getAttribute('data-testid')).filter(Boolean))].slice(0, 25);
    const headings = [...document.querySelectorAll('main h1, main h2')].map((h) => (h.textContent || '').trim().slice(0, 48)).filter(Boolean).slice(0, 8);
    let version = window.__tessVersion;
    if (typeof version !== 'string' || !version) {
      try { version = JSON.parse(localStorage.getItem('tess:good') || 'null')?.version; } catch {}
    }
    return {
      ok: true,
      route: curRoute,
      tessVersion: typeof version === 'string' && version ? version.slice(0, 32) : 'dev',
      appearance: document.documentElement.classList.contains('tess-light') ? 'light' : 'dark',
      ui: {
        nowPlayingOpen: !!document.querySelector('#tess-np.open'),
        lyricsOpen: !!document.querySelector('#tess-np .tn-lyr.open, .lyrics-lyricsContainer-LyricsContainer'),
        settingsOpen: curRoute.startsWith('/preferences'),
        dialVisible: !!document.querySelector('#tess-dial'),
        supportOpen: !!supChatEl?.classList.contains('open'),
      },
      activeArtistId: artistFromRoute || artistFromTrack || artistLink || null,
      layout: {
        viewport: { w: window.innerWidth, h: window.innerHeight },
        mainOverflowX: main ? (main.scrollWidth > main.clientWidth + 4) : false,
        tessMarks: marks,
        sections,
        headings,
      },
    };
  }

  async function runSupportSpotifyCmd(ev) {
    const id = ev?.id;
    if (typeof id !== 'string' || !id || id.length > 128 || supHandledCmds.has(id)) return;
    if (supHandledCmds.size > 100) supHandledCmds.clear();
    supHandledCmds.add(id);
    let result = { ok: false, error: 'unknown command' };
    try {
      if (ev.action === 'state') {
        result = collectSpotifyState();
      } else if (ev.action === 'navigate') {
        const target = String(ev.target || '').trim();
        const History = Spicetify?.Platform?.History;
        if (!History) throw new Error('Spotify router unavailable');
        let navigated = false;
        if (target === 'home') { closeNP(); History.push('/'); navigated = true; }
        else if (target === 'search') { closeNP(); History.push('/search'); navigated = true; }
        else if (target === 'liked') { closeNP(); History.push('/collection/tracks'); navigated = true; }
        else if (target === 'library') { closeNP(); History.push('/collection/playlists'); navigated = true; }
        else if (target === 'settings' || target === 'tess-settings') { closeNP(); openSettings(); navigated = true; }
        else if (target === 'now-playing') { openNP(); navigated = true; }
        else if (target === 'close-now-playing') { closeNP(); navigated = true; }
        else if (target === 'back') { History.goBack(); navigated = true; }
        else if (target === 'artist-discography') {
          const st = collectSpotifyState();
          if (!st.activeArtistId) throw new Error('No active artist found. Open an artist or play a track first.');
          closeNP();
          History.push(`/artist/${st.activeArtistId}/discography/all`);
          navigated = true;
        } else if (/^\/[A-Za-z0-9/_:?=&%-]{0,200}$/.test(target)) {
          closeNP();
          History.push(target);
          navigated = true;
        } else {
          throw new Error('Disallowed navigation target');
        }
        if (navigated) {
          await new Promise((r) => setTimeout(r, 500));
          try { onRoute(); } catch {}
          result = { ok: true, navigatedTo: target, state: collectSpotifyState() };
        }
      }
    } catch (err) {
      result = { ok: false, error: String(err?.message || err || 'command failed').slice(0, 200) };
    }
    let body = JSON.stringify({ id, result });
    if (new TextEncoder().encode(body).byteLength >= 4096) {
      body = JSON.stringify({ id, result: { ok: false, error: 'Spotify state is too large' } });
    }
    await supportAPI('/support/chat/cmd-result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
  }

  function supportErrorText(raw) {
    const fallback = 'Something went wrong. Please try again.';
    const plainMessage = (value) => {
      if (typeof value !== 'string') return '';
      const text = value.trim();
      const payload = text.replace(/^\d{3}:\s*/, '');
      if (/[{}]/.test(text) || payload.startsWith('[')) return '';
      try { JSON.parse(payload); return ''; } catch {}
      return text.slice(0, 240);
    };
    if (typeof raw !== 'string') return fallback;
    const text = raw.trim();
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const body = JSON.parse(text.slice(start, end + 1));
        return plainMessage(body?.error?.message) || plainMessage(body?.message) || fallback;
      } catch {
        return fallback;
      }
    }
    return plainMessage(text) || fallback;
  }

  function resetSupportCursor() {
    supChatSeq = 0;
    supHandledCmds.clear();
    supLastError = null;
    supActiveStreamEl = null;
    supStreamText = '';
    finishToolPill(false);
  }

  function consumeSupportEvents(data) {
    if (!data || !Array.isArray(data.events)) return;
    if (typeof data.seq === 'number' && data.seq < supChatSeq) {
      resetSupportCursor();
      return false;
    }
    for (const ev of data.events) {
      if (typeof ev.seq === 'number') {
        if (ev.seq <= supChatSeq) continue;
        supChatSeq = ev.seq;
      }
      if (ev.type === 'delta' || ev.type === 'message' || ev.type === 'tool_start') supLastError = null;
      if (ev.type === 'spotify_cmd') {
        runSupportSpotifyCmd(ev);
      } else if (ev.type === 'delta') {
        finishToolPill(false);
        supStreamText += String(ev.text || '');
        if (!supActiveStreamEl) supActiveStreamEl = appendChatBubble('assistant', supStreamText);
        else supActiveStreamEl.textContent = supStreamText;
        const feed = supChatEl && q(supChatEl, '.tsup-feed');
        if (feed) feed.scrollTop = feed.scrollHeight;
      } else if (ev.type === 'message') {
        finishToolPill(false);
        const text = String(ev.text || '');
        if (supActiveStreamEl) {
          supActiveStreamEl.textContent = text;
          if (ev.consent) {
            const parent = supActiveStreamEl.parentElement;
            supActiveStreamEl = null;
            supStreamText = '';
            if (parent) {
              parent.remove();
              appendChatBubble('assistant', text, { consent: ev.consent });
            }
          } else {
            supActiveStreamEl = null;
            supStreamText = '';
          }
        } else if (text) {
          appendChatBubble('assistant', text, { consent: ev.consent });
        }
      } else if (ev.type === 'tool_start') {
        supActiveStreamEl = null;
        supStreamText = '';
        showToolPill(ev.label || 'Working…');
      } else if (ev.type === 'tool_end') {
        finishToolPill(!!ev.isError);
      } else if (ev.type === 'error') {
        finishToolPill(true);
        supActiveStreamEl = null;
        supStreamText = '';
        const text = supportErrorText(ev.text);
        if (text !== supLastError) appendChatBubble('error', text);
        supLastError = text;
      } else if (ev.type === 'settled') {
        supLastError = null;
        finishToolPill(false);
        supActiveStreamEl = null;
        supStreamText = '';
      }
    }
    setChatBusy(!!data.busy);
    if (!data.busy && supChatPoll) {
      clearInterval(supChatPoll);
      supChatPoll = null;
    }
  }

  function startSupportChatPoll() {
    if (supChatPoll || stale()) return;
    let pending = false;
    const poll = setInterval(async () => {
      if (pending || supChatPoll !== poll) return;
      pending = true;
      try {
        const read = () => supportAPI(() => `/support/chat/events?after=${supChatSeq}`);
        const data = await read();
        if (supChatPoll !== poll || !data) return;
        if (consumeSupportEvents(data) === false) {
          const restarted = await read();
          if (supChatPoll === poll && restarted) consumeSupportEvents(restarted);
        }
      } finally {
        pending = false;
      }
    }, 140);
    supChatPoll = poll;
  }

  function syncSupportChat() {
    if (supChatSynced) return true;
    if (!supChatSync) {
      supChatSync = (async () => {
        const data = await supportAPI(() => '/support/chat/events?after=0');
        if (!data || !Array.isArray(data.events) || typeof data.seq !== 'number') return false;
        supChatSynced = true;
        if (data.busy) {
          const settled = data.events.findLastIndex((event) => event.type === 'settled' || event.type === 'reset');
          supChatSeq = data.events[settled]?.seq || 0;
          consumeSupportEvents({ ...data, events: data.events.slice(settled + 1) });
          startSupportChatPoll();
        } else {
          supChatSeq = data.seq;
        }
        return true;
      })().finally(() => { supChatSync = null; });
    }
    return supChatSync;
  }

  async function sendSupportMessage(raw) {
    const text = String(raw || '').trim();
    if (!text || supChatResetting) return;
    const resetGen = supChatResetGen;
    if (!supChatEl) openSupportChat();
    supLastError = null;
    appendChatBubble('user', text);
    setChatBusy(true);
    const synced = await syncSupportChat();
    if (supChatResetting) { setChatBusy(false); return; }
    if (resetGen !== supChatResetGen) return;
    const res = synced && await supportAPI('/support/chat/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text }),
    });
    if (supChatResetting) { setChatBusy(false); return; }
    if (resetGen !== supChatResetGen) return;
    if (!res) {
      setChatBusy(false);
      appendChatBubble('error', 'Could not reach Tess Mini on this Mac. Try restarting Spotify.');
      return;
    }
    startSupportChatPoll();
  }

  function closeSupportChat() {
    if (!supChatEl) return;
    supChatEl.classList.remove('open');
  }

  function openSupportChat() {
    if (!supChatEl) {
      const box = el(`
        <div id="tess-sup-chat" role="dialog" aria-label="Tess Support chat">
          <div class="tsup-head">
            <div class="tsup-head-l">
              <div class="tsup-mini-emblem">${LIFEBUOY_SVG}</div>
              <div>
                <div class="tsup-title">Tess Support</div>
                <div class="tsup-sub"><span class="tsup-live-dot"></span>Ready inside Spotify</div>
              </div>
            </div>
            <div class="tsup-head-r">
              <button class="tsup-icon-btn tsup-new" type="button" title="New chat" aria-label="New chat">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
              </button>
              <button class="tsup-icon-btn tsup-close" type="button" title="Close" aria-label="Close">×</button>
            </div>
          </div>
          <div class="tsup-feed">
            <div class="tsup-empty">
              <div class="tsup-empty-emblem">${LIFEBUOY_SVG}</div>
              <h3>What looks off in Spotify?</h3>
              <p>Tell me in plain words. I’ll run Tess’s check-up, ask before any screenshot, and send Krish a clean report.</p>
              <div class="tsup-starters">
                <button type="button" class="tsup-starter">Lyrics aren’t showing</button>
                <button type="button" class="tsup-starter">Something looks glitchy</button>
                <button type="button" class="tsup-starter">Updates seem stuck</button>
              </div>
            </div>
          </div>
          <form class="tsup-compose">
            <textarea class="tsup-input" rows="1" placeholder="Describe what happened…"></textarea>
            <button class="tsup-send" type="submit" aria-label="Send">
              <svg class="ic-send" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
              <svg class="ic-stop" viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="3"/></svg>
            </button>
          </form>
        </div>
      `);
      supChatEl = box;
      document.body.appendChild(box);
      const input = q(box, '.tsup-input');
      const form = q(box, '.tsup-compose');
      const autosize = () => {
        input.style.height = 'auto';
        input.style.height = `${Math.min(110, Math.max(36, input.scrollHeight))}px`;
      };
      input.addEventListener('input', autosize);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          if (!supChatBusy) form.requestSubmit();
        } else if (e.key === 'Escape') {
          closeSupportChat();
        }
      });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (supChatBusy) {
          supportAPI('/support/chat/abort', { method: 'POST' });
          return;
        }
        const val = input.value;
        input.value = '';
        autosize();
        sendSupportMessage(val);
      });
      box.querySelectorAll('.tsup-starter').forEach((b) => {
        b.onclick = () => sendSupportMessage(b.textContent);
      });
      q(box, '.tsup-close').onclick = closeSupportChat;
      q(box, '.tsup-new').onclick = async () => {
        if (supChatResetting) return;
        supChatResetting = true;
        try {
          if (supChatSync) await supChatSync;
          const wasPolling = !!supChatPoll;
          clearInterval(supChatPoll);
          supChatPoll = null;
          const res = await supportAPI('/support/chat/reset', { method: 'POST' });
          if (!res) {
            if (wasPolling) startSupportChatPoll();
            appendChatBubble('error', 'Could not start a new chat. Try again.');
            return;
          }
          supChatResetGen += 1;
          resetSupportCursor();
          supChatSynced = false;
          setChatBusy(false);
          const feed = q(box, '.tsup-feed');
          feed.querySelectorAll('.tsup-msg, .tsup-tool').forEach((n) => n.remove());
          q(box, '.tsup-empty')?.classList.remove('gone');
          await syncSupportChat();
        } finally {
          supChatResetting = false;
        }
      };
    }
    supChatEl.classList.add('open');
    if (!supChatResetting) syncSupportChat();
    setTimeout(() => q(supChatEl, '.tsup-input')?.focus(), 80);
  }

  async function openSupportUI(forceOpen) {
    const d = await supportFetchStatus();
    if (!d) return;
    if (d.state === 'installed') {
      if (!forceOpen && supChatEl?.classList.contains('open')) closeSupportChat();
      else openSupportChat();
    } else if (d.state === 'invited') {
      openSupportInvite();
    }
  }

  let lastSupCheck = 0;
  function checkSupportOnFocus(force = false) {
    if ((!force && document.hidden) || supInviteEl || supChatEl?.classList.contains('open')) return;
    const now = Date.now();
    if (!force && now - lastSupCheck < 15000) return;
    lastSupCheck = now;
    supportFetchStatus().then((d) => {
      if (!d) return;
      if (d.state === 'invited' && (!d.asked || d.install?.phase === 'installing')) {
        openSupportInvite();
      }
    }).catch(() => {});
  }
  function initSupport() {
    checkSupportOnFocus(true);
    listen(document, 'visibilitychange', () => { if (!document.hidden && supState.state !== 'installed') checkSupportOnFocus(false); });
    listen(window, 'focus', () => { if (supState.state !== 'installed') checkSupportOnFocus(false); });
  }
  onDraw(syncSupportButton, { selectors: ['[data-testid="user-widget-link"]', '#tess-sup-btn'] });
  onDispose(() => {
    clearInterval(supInstallPoll);
    clearInterval(supChatPoll);
    supBtn?.remove();
    supInviteEl?.remove();
    supChatEl?.remove();
  });

  // for checking things from DevTools: window.__tessDebug.artistCanvas(uri), .playCanvas(video, fileId)
  self.debug = { artistCanvas, playCanvas, trackCanvas, canvasCache: () => ({ entries: canvasDataCache.size, bytes: canvasDataBytes }), onRoute: () => onRoute(), place: () => runPlacers(), pending: () => ({ records: pendingRecords.length, full: pendingFull, queued: placeQueued, flushes }), watchers: () => styleWatchers.size, whatsNew: () => whatsNew(true), openSupport: () => openSupportUI(true), npTick: () => syncProgress(), libState: () => ({ libMorphing, libArrived, count: libItems.length, applies: libApplyCount, lastApplyMs: libLastApplyMs }), libItems: () => libItems.map((i) => ({ uri: i.uri, name: i.name, pinned: !!i.pinned, folder: i._tessFolder || null, image: libImage(i) })) };
  onboarding();
  whatsNew();
  onDraw(applyGlass, { selectors: [GLASS], attrs: ['aria-label', 'role'] });
  applyGlass();
  startWatch();
  sweepStale();
  placeTimeline();
  onRoute();
  runPlacers();
  // tells the loader this release started cleanly, so it can be kept as the last good copy
  window.__tessReady = true;
  try { initSupport(); } catch {}
})();
