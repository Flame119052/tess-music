// Tess Music — Spicetify theme script.
// Adds the floating playing bar, the full-screen Now Playing view with synced lyrics,
// the window's panels, Tess settings, and the full-height artist header.
// Everything reads from and drives Spotify's own player.
(async function tess() {
  window.__tess?.dispose?.();
  const disposers = [];
  const onDispose = (fn) => disposers.push(fn);
  let disposed = false;
  // Home and the playlist page run as their own scripts. The loader unloads a release through this one call, so it takes
  // them with it: otherwise a rejected release left its Dial and cards on Spotify with no styling.
  const self = { dispose: () => {
    disposed = true;
    for (const part of [window.__tessHome, window.__tessPlaylist]) { try { part?.dispose?.(); } catch {} }
    disposers.splice(0).reverse().forEach((fn) => { try { fn(); } catch {} });
  } };
  window.__tess = self;

  // Player.data is not part of ready: Spicetify only sets it once a track is loaded, so a fresh start with
  // nothing loaded would wait for it forever and Tess would never appear (#200). Everything below reads the
  // track through item()/meta(), which tolerate having none. Late services are picked up below; waiting for
  // CosmosAsync or GraphQL here only delayed the bar for no reason. The deadlines are a backstop: boot with
  // what Spotify has given us (the player bar's own buttons are all optional-chained) instead of never showing.
  const hasGlobals = () => !!(window.Spicetify?.Player && Spicetify.Platform?.History);
  // Spotify's top bar is enough to start: its player bar can come over a second later, and waiting for it showed stock
  // Spotify for that long. Its buttons are looked up when used, and its marks are placed when it arrives.
  const ready = () => hasGlobals() && !!document.querySelector('#global-nav-bar, [data-testid="now-playing-bar"]');
  // Watch the DOM so Tess mounts its bar in the same microtask (and frame) as Spotify's own bars instead of polling
  // every 100 ms (#200). Keep a light fallback timer for Spicetify's JS globals and the 8 s / 38 s deadlines.
  const waitForBoot = () => {
    if (ready()) return Promise.resolve();
    return new Promise((resolve) => {
      const bootT0 = Date.now();
      let done = false, mo = null, timer = 0;
      const finish = () => {
        if (done) return;
        done = true;
        mo?.disconnect();
        clearInterval(timer);
        resolve();
      };
      const check = () => {
        if (disposed || window.__tess !== self) return finish();
        const elapsed = Date.now() - bootT0;
        if (ready() || (elapsed >= 8000 && hasGlobals()) || elapsed >= 38000) return finish();
      };
      mo = new MutationObserver(check);
      mo.observe(document.documentElement || document, { childList: true, subtree: true });
      timer = setInterval(check, 20);
      onDispose(finish);
      check();
    });
  };
  // With the player already available, prepare the bar off the page while React is still drawing.
  // Leave Spotify's UI alone until the bar and its controls can appear together.
  const boot = waitForBoot();
  if (!hasGlobals()) await boot;
  if (disposed || window.__tess !== self) return; // unloaded, or a newer copy started, while this one waited
  if (!hasGlobals()) return; // Spotify never came up; leave it stock
  // Nested timers start adding 4 ms between steps. Yield to input and rendering without that delay.
  const nextTurn = async () => {
    try { if (window.scheduler?.yield) return await window.scheduler.yield(); } catch {}
    return new Promise((r) => setTimeout(r, 0));
  };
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
  const idle = (fn) => requestIdleCallback(() => { if (!disposed) fn(); }, { timeout: 2000 });
  const calmMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  // a jump to a section glides, unless the Mac asks for less motion: an asked-for 'smooth' outranks the CSS rule
  const glide = () => (calmMotion() ? 'auto' : 'smooth');
  // Some of Spotify's services can accept a question and never answer it.
  const within = (ms, answer) => {
    let timer;
    return Promise.race([answer, new Promise((_, reject) => { timer = setTimeout(reject, ms); })]).finally(() => clearTimeout(timer));
  };
  // With no song Spicetify still reports "playing", at a position of decades: nothing plays without a song.
  const isPlaying = () => !!safe(() => P.data?.item && P.isPlaying(), false);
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
  const WATCH_SEL = '#Desktop_LeftSidebar_Id, .before-scroll-node, .Root__right-sidebar-peek, #global-nav-bar, .main-entityHeader-backgroundColor';
  const TESS_OWNED = '#tess-bar, #tess-more, #tess-np, #tess-timeline, #tess-menu, #tess-spot, #tess-welcome, #tess-guide, #tess-settings, #tess-glass-defs';
  const IGNORE = TESS_OWNED + ', .tess-side-lyrics, .tess-cover-wrap, #tess-dial, #tess-dj, #tess-otd, #tess-dna, .tess-marquee, [data-tess-ico]';
  const MAX_PENDING = 512;
  const fullChange = () => ({ full: true });
  let otherSubtreeSel = '';
  const subtreeMatches = (nodes, selector) => {
    if (!selector) return false;
    if (selector === 'button') {
      for (const n of nodes) {
        if (n.tagName === 'BUTTON' || (n.firstElementChild && n.getElementsByTagName('button').length)) return true;
      }
      return false;
    }
    for (const n of nodes) {
      if (n.matches(selector) || (n.firstElementChild && n.querySelector(selector))) return true;
    }
    return false;
  };
  const matchBatch = (batch) => {
    const { childTargets, attrTargets, elNodes, hasOtherSubtree } = batch;
    for (const step of placers) {
      if (pendingSteps.has(step)) continue;
      const deps = step.deps;
      let hit = false;
      if (deps.roots || deps.selectors) {
        for (const t of childTargets) {
          if ((deps.roots && t.closest(deps.roots)) || (deps.selectors && t.matches(deps.selectors))) { hit = true; break; }
        }
        if (!hit && deps.attrs) {
          for (const attr of deps.attrs) {
            const set = attrTargets.get(attr);
            if (!set) continue;
            for (const t of set) {
              if ((deps.roots && t.closest(deps.roots)) || (deps.selectors && t.matches(deps.selectors))) { hit = true; break; }
            }
            if (hit) break;
          }
        }
      }
      if (!hit && elNodes.length && deps.subtree) {
        if (deps.subtree === 'button' || hasOtherSubtree) hit = subtreeMatches(elNodes, deps.subtree);
      }
      if (hit) pendingSteps.add(step);
    }
  };
  const runStep = (step, change) => { try { step.fn(change); } catch {} };
  let placeQueued = false, pendingFull = false, flushes = 0, rafId = 0;
  const pendingRecords = [];
  const pendingSteps = new Set();
  let mainWatch = null;
  const styleWatchers = new Map();
  const buildChange = (records) => {
    const added = [], removed = [], changed = [], targets = [];
    for (const m of records) {
      const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (t) targets.push(t);
      if (m.type === 'childList') {
        for (const n of m.addedNodes) if (n.nodeType === 1) added.push(n);
        for (const n of m.removedNodes) if (n.nodeType === 1) removed.push(n);
      } else if (m.type === 'attributes' && t) {
        changed.push(t);
      }
    }
    return { full: false, added, removed, changed, targets };
  };
  function stopWatch() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    placeQueued = false;
    pendingFull = false;
    pendingRecords.length = 0;
    pendingSteps.clear();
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
    if (target.matches('.main-entityHeader-backgroundColor')) attrs.push('style');
    if (!attrs.length) return;
    const mo = new MutationObserver(acceptRecords);
    mo.observe(target, { attributes: true, attributeFilter: attrs, attributeOldValue: true, subtree: true });
    styleWatchers.set(target, mo);
  };
  const watchAttrsIn = (nodes) => {
    for (const n of nodes) {
      if (n.nodeType !== 1 || !n.isConnected) continue;
      if (n.matches(WATCH_SEL)) watchAttrs(n);
      if (n.firstElementChild) for (const t of n.querySelectorAll(WATCH_SEL)) watchAttrs(t);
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
      if (change.full || pendingSteps.has(step)) runStep(step, change);
    }
    pendingSteps.clear();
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
  const acceptRecords = (records) => {
    // Checking a handful of watched roots is cheaper than traversing a whole removed playlist.
    if (records.some((m) => m.removedNodes.length)) pruneStyleWatchers();
    const ignoreCache = new Map(), barCache = new Map();
    const kept = [];
    for (const m of records) {
      const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (!t) continue;
      let ignored = ignoreCache.get(t);
      if (ignored === undefined) { ignored = !!t.closest(IGNORE); ignoreCache.set(t, ignored); }
      if (ignored) continue;
      if (m.type === 'attributes' && m.oldValue === t.getAttribute(m.attributeName)) continue;
      if (m.type === 'childList') {
        let allOwned = true, anyEl = false, allIcon = true;
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          anyEl = true;
          if (allOwned && !n.matches(TESS_OWNED)) allOwned = false;
          if (allIcon && !n.hasAttribute('data-tess-ico')) allIcon = false;
        }
        for (const n of m.removedNodes) {
          if (n.nodeType !== 1) continue;
          anyEl = true;
          if (allOwned && !n.matches(TESS_OWNED)) allOwned = false;
          if (allIcon && !n.hasAttribute('data-tess-ico')) allIcon = false;
        }
        if (anyEl && allOwned) continue;
        if (m.addedNodes.length && allIcon && [...m.addedNodes].every(ownIcon) && [...m.removedNodes].every(ownIcon)) continue;
      }
      let inBar = barCache.get(t);
      if (inBar === undefined) { inBar = !!t.closest('[data-testid="now-playing-bar"]'); barCache.set(t, inBar); }
      if (inBar) {
        const touched = t.closest('button') || [...m.addedNodes, ...m.removedNodes].some((n) => n.nodeType === 1 && (n.tagName === 'BUTTON' || (n.firstElementChild && n.getElementsByTagName('button').length)));
        if (!touched) continue;
      }
      kept.push(m);
    }
    if (!kept.length) return;
    for (const m of kept) if (m.addedNodes.length) watchAttrsIn(m.addedNodes);
    if (pendingFull) return;
    if (document.hidden || pendingRecords.length + kept.length > MAX_PENDING) {
      pendingFull = true;
      pendingSteps.clear();
      pendingRecords.length = 0;
    } else {
      // Remember the work for the frame. Deduplicate targets and test non-button subtrees once per node.
      const childTargets = new Set(), attrTargets = new Map(), elNodes = [];
      for (const m of kept) {
        const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        if (m.type === 'childList') {
          if (t) childTargets.add(t);
          for (const n of m.addedNodes) if (n.nodeType === 1) elNodes.push(n);
          for (const n of m.removedNodes) if (n.nodeType === 1) elNodes.push(n);
        } else if (m.type === 'attributes' && t) {
          let set = attrTargets.get(m.attributeName);
          if (!set) attrTargets.set(m.attributeName, set = new Set());
          set.add(t);
        }
      }
      const hasOtherSubtree = !!otherSubtreeSel && subtreeMatches(elNodes, otherSubtreeSel);
      matchBatch({ childTargets, attrTargets, elNodes, hasOtherSubtree });
      if (!pendingSteps.size) return;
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
  const onDraw = (fn, { roots = [], selectors = [], attrs }) => {
    const subtree = [...roots, ...selectors].join(',');
    placers.push({ fn, deps: {
      roots: roots.join(','), selectors: selectors.join(','), subtree,
      attrs: attrs && new Set(attrs),
    } });
    if (subtree && subtree !== 'button') otherSubtreeSel = otherSubtreeSel ? `${otherSubtreeSel},${subtree}` : subtree;
  };

  const onVisibility = () => {
    document.documentElement.classList.toggle('tess-hidden', document.hidden);
    if (document.hidden) {
      if (placeQueued || pendingRecords.length) {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
        placeQueued = false;
        pendingRecords.length = 0;
        pendingSteps.clear();
        pendingFull = true;
      }
    } else if (!stale() && (pendingFull || pendingRecords.length)) schedule();
  };
  document.documentElement.classList.toggle('tess-hidden', document.hidden);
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
  // an empty src draws a broken-picture outline; no src at all draws nothing
  const setArt = (img, url) => {
    if (url) { if (img.getAttribute('src') !== url || (img.complete && !img.naturalWidth)) img.src = url; }
    else img.removeAttribute('src');
  };
  const imageUrl = (u) => (u && u.startsWith('spotify:image:') ? 'https://i.scdn.co/image/' + u.split(':')[2] : u || '');
  // Blurred-artwork backgrounds are painted small on a canvas and stretched by the GPU. It looks like a huge
  // CSS blur but costs a tiny fraction of the GPU memory and work.
  const artImages = new Map();
  const trackCanvasCache = new Map();
  function loadArt(url) {
    if (!url) return Promise.resolve(null);
    if (artImages.has(url)) {
      const hit = artImages.get(url);
      artImages.delete(url);
      artImages.set(url, hit);
      return hit;
    }
    // Spotify serves collages and small library covers from its own spotify: address, which refuses a request that
    // asks for permission to read the pixels, and lets them be read without it. A few picture servers never give
    // permission: their covers can still be painted, only not measured (see glowDim).
    const load = (ask) => new Promise((r, no) => { const i = new Image(); if (ask) i.crossOrigin = 'anonymous'; i.decoding = 'async'; i.onload = () => r(i); i.onerror = no; i.src = url; });
    artImages.set(url, (url.startsWith('spotify:') ? load(false) : load(true).catch(() => load(false).then((i) => { i.unreadable = true; return i; }))).catch(() => { artImages.delete(url); return null; }));
    if (artImages.size > 24) artImages.delete(artImages.keys().next().value);
    return artImages.get(url);
  }
  // ---------------- the song's colours ----------------
  // Everything that takes its colour from the artwork reads it from here: one accent (--tess-accent), and one deep
  // colour in a few strengths for the light behind the window. The full-screen room is the picture itself (roomOf).
  // It is done in OKLCH, where lightness, strength and hue are what the eye sees: darkening a lavender in HSL, as
  // before, turned it royal blue and a yellow olive (D-264).
  const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const luminance = (rgb) => rgb.reduce((t, v, i) => t + linear(v / 255) * [0.2126, 0.7152, 0.0722][i], 0);
  const apart = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  const ramp = (v, from, to) => Math.min(1, Math.max(0, (v - from) / (to - from)));
  // both directions between a stored value and real light, looked up: thousands of powers are felt on a slow laptop
  const LIGHT = Float64Array.from({ length: 256 }, (_, v) => linear(v / 255));
  const STORED = Uint8ClampedArray.from({ length: 1025 }, (_, n) => { const v = (n / 1024) ** 2; return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)); });
  const byte = (v) => STORED[v <= 0 ? 0 : v >= 1 ? 1024 : (Math.sqrt(v) * 1024 + 0.5) | 0];
  function toOklab(red, green, blue) {
    const r = LIGHT[red], g = LIGHT[green], b = LIGHT[blue];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  }
  const hueOf = (x, y) => (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  const toOklch = (...rgb) => { const [L, x, y] = toOklab(...rgb); return [L, Math.hypot(x, y), hueOf(x, y)]; };
  function linearFrom(L, x, y) {
    const l = (L + 0.3963377774 * x + 0.2158037573 * y) ** 3, m = (L - 0.1055613458 * x - 0.0638541728 * y) ** 3, s = (L - 0.0894841775 * x - 1.291485548 * y) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  }
  // A colour the screen cannot show loses just enough strength until it can; its hue and lightness stay. Taking off a
  // fixed share each time left a visible ring where one share more was needed.
  function fromOklch(L, C, h) {
    const turn = h * Math.PI / 180, linearAt = (c) => linearFrom(L, c * Math.cos(turn), c * Math.sin(turn));
    const shows = (c) => linearAt(c).every((v) => v > -0.0005 && v < 1.0005);
    if (!shows(C)) {
      let low = 0, high = C;
      for (let n = 0; n < 8; n++) { const c = (low + high) / 2; if (shows(c)) low = c; else high = c; }
      C = low;
    }
    return linearAt(C).map(byte);
  }
  // The one colour a person would name the cover by: the strongest family of near hues, with the hue and strength it
  // really has there. How much of the cover it holds and how vivid it is both count, and the ground round the edges
  // counts more than what stands on it. Skin, hair and wood give way to any other colour, yet a cover of sand is sand.
  function coverColour(d) {
    const all = d.length / 4, size = Math.sqrt(all), bins = new Array(36).fill(0), seen = [];
    let light = 0;
    for (let i = 0; i < all; i++) {
      const [L, C, h] = toOklch(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
      light += L / all;
      if (C < 0.02 || L < 0.14) continue; // a grey, or a black whose tint nobody sees
      const x = i % size, y = Math.floor(i / size);
      const ground = Math.min(x, y, size - 1 - x, size - 1 - y) < size / 8 ? 1.6 : 1;
      const w = Math.min(C, 0.2) ** 1.6 * ground * (h > 30 && h < 80 && C < 0.13 ? 0.4 : 1);
      seen.push([h, C, w]);
      bins[Math.floor(h / 10) % 36] += w;
    }
    const near = (i, n) => bins[(i + n) % 36] + bins[(i + 36 - n) % 36];
    const scores = bins.map((w, i) => w + 0.8 * near(i, 1) + 0.4 * near(i, 2));
    const peak = scores.indexOf(Math.max(...scores)) * 10 + 5;
    let x = 0, y = 0, sum = 0, chroma = 0, count = 0;
    for (const [h, C, w] of seen) {
      if (apart(h, peak) > 25) continue;
      x += w * Math.cos(h * Math.PI / 180); y += w * Math.sin(h * Math.PI / 180);
      sum += w; chroma += w * C; count++;
    }
    // a few stray coloured pixels on a black and white cover are not its colour
    if (count < all * 0.04) return { hue: null, chroma: 0, light, share: 0, presence: 0 };
    chroma /= sum;
    const share = count / all;
    return { hue: Math.round((Math.atan2(y, x) * 180 / Math.PI + 360) % 360), chroma, light, share, presence: ramp(chroma * share, 0, 0.02) };
  }
  // the lightest a colour may be before it fails the test
  function lightest(C, h, passes) {
    let low = 0, high = 0.7;
    for (let n = 0; n < 9; n++) { const L = (low + high) / 2; if (passes(fromOklch(L, C, h))) low = L; else high = L; }
    return low;
  }
  // white at 60%, the quietest words, on a card that adds 5.5% white, at 4.6 to 1
  const carriesWords = (rgb) => { const under = rgb.map((v) => v * 0.945 + 14); return (luminance(under.map((v) => v * 0.4 + 153)) + 0.05) / (luminance(under) + 0.05) >= 4.6; };
  // The eye reads a dark yellow as olive and a dark violet as blue, so each leans a little the other way.
  const lean = (h) => 7 * (1 - ramp(apart(h, 285), 0, 25)) - 26 * (1 - ramp(apart(h, 95), 0, 35));
  function makePalette({ hue, chroma, light, share, presence }) {
    const h = hue || 0;
    const about = (centre, inner, outer) => 1 - ramp(apart(h, centre), inner, outer);
    const deepHue = h + lean(h);
    // A cover that hardly has a colour, or is mostly black with a little red, only hints at it; violet and gold are kept softer than the rest, and red a little richer.
    const much = ramp(share, 0, 0.35);
    const cap = 0.125 - 0.03 * about(295, 15, 50) - 0.035 * about(85, 20, 45) + 0.03 * about(22, 10, 40);
    const deep = Math.min(chroma * 0.92, cap) * presence * (0.6 + 0.4 * much);
    // a dark cover gives a darker room than a bright one, and one with little or no colour gives graphite, not grey
    const mood = (0.68 + 0.32 * ramp(light, 0.18, 0.5)) * (0.8 + 0.2 * much);
    // one hue at every strength: never a gradient between hues
    const L = lightest(deep, deepHue, carriesWords) * mood, at = (k) => fromOklch(Math.max(0.17, L * k), deep * k ** 0.6, deepHue); // never under --tess-floor
    // The accent is read as text and as a thin line on those colours, so it is lifted until it is bright enough: a pale
    // colour nearly to white, or cream turns khaki.
    const strength = Math.min(0.15, Math.max(Math.min(0.07, chroma * 2), chroma)) * presence;
    const bright = 0.8 - 0.3 * ramp(strength, 0.02, 0.07), accentHue = h - 12 * about(100, 0, 30);
    let lift = 0.7;
    while (lift < 0.97 && luminance(fromOklch(lift, strength, accentHue)) < bright) lift += 0.01;
    return {
      hue, mood, full: presence * much, strength: chroma * presence * (0.6 + 0.4 * much),
      accent: hue !== null ? `rgb(${fromOklch(lift, strength, accentHue).join(', ')})` : '#fff',
      window: { base: at(0.5), lights: [1, 0.94, 0.86].map(at) },
    };
  }
  const palettes = new WeakMap();
  const greyPalette = makePalette({ hue: null, chroma: 0, light: 0.3, share: 0, presence: 0 });
  function paletteOf(img) {
    if (!img) return greyPalette;
    let found = palettes.get(img);
    if (found) return found;
    found = greyPalette;
    try { found = makePalette(coverColour(pixels(img, 24))); } catch {} // a picture that may be shown but not read
    palettes.set(img, found);
    return found;
  }
  // Painted small and stretched by the GPU: three soft lights on a darker ground, all of the cover's one hue.
  function paintField(canvas, palette, spots) {
    const ctx = canvas.getContext('2d');
    const { width: w, height: h } = canvas;
    ctx.fillStyle = `rgb(${palette.base})`;
    ctx.fillRect(0, 0, w, h);
    spots.forEach(([x, y, r], i) => {
      const light = ctx.createRadialGradient(x * w, y * h, 0, x * w, y * h, r * w);
      light.addColorStop(0, `rgb(${palette.lights[i]})`);
      light.addColorStop(1, `rgba(${palette.lights[i]},0)`);
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, w, h);
    });
  }
  // The full-screen room is the cover itself, seen close up and out of focus, so its colours stand where they stand in the
  // picture. Worked out once per song in plain numbers on a tiny canvas that the GPU stretches: no blur on the page.
  // zoom: how close; soft: how far out of focus, as a share of the cover; shade: how much light is left in the corners.
  const SIDE = 24, GRID_X = 16, GRID_Y = 10;
  const ROOM = { zoom: 1.7, soft: 0.06, shade: 0.46, wide: 48, tall: 27 };
  const rooms = new WeakMap();
  // the cover's colours on a coarse grid over the window
  function roomOf(img) {
    const known = rooms.get(img);
    if (known) return known;
    const { hue, mood, full, strength: main } = paletteOf(img), mainTurn = (hue || 0) * Math.PI / 180;
    let d;
    try { d = pixels(img, SIDE); } catch {} // shown but not readable, or no cover: graphite
    // light, the two sides of colour, its strength, and how much it counts: five numbers a point, in plain arrays and loops,
    // because on a skip this runs while the player is open
    const spots = new Float64Array(SIDE * SIDE * 5);
    for (let i = 0; i < SIDE * SIDE; i++) {
      let [L, x, y] = d ? toOklab(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) : [0.5, 0, 0];
      const C = Math.hypot(x, y), own = hueOf(x, y);
      // A blur mixes all it covers: skin and hair, once dark, turn half the room brown, and greys wash the colour out. So on
      // a cover that has a colour, greys give only their light, and skin on another colour weighs little and takes that on.
      let weight = 0.5 - 0.46 * full + 5 * Math.min(C, 0.2) * ramp(C, 0.01, 0.05);
      if (hue !== null && own > 20 && own < 85 && C < 0.14 && L < 0.86 && apart(hue, 52) > 40) {
        weight *= 0.12;
        x = 0.35 * x + 0.65 * C * Math.cos(hue * Math.PI / 180); y = 0.35 * y + 0.65 * C * Math.sin(hue * Math.PI / 180);
      }
      spots[i * 5] = L; spots[i * 5 + 1] = x * weight; spots[i * 5 + 2] = y * weight; spots[i * 5 + 3] = C * weight; spots[i * 5 + 4] = weight;
    }
    // The blur, one direction and then the other, straight onto a coarse grid over the window. As much of the
    // cover's height goes in as of its width: out of focus nobody sees it squeezed, and cropped to the window it would lose its sky
    const reach = (n) => Array.from({ length: n }, (_, i) => {
      const taps = new Float64Array(SIDE), at = 0.5 + (i / (n - 1) - 0.5) / ROOM.zoom;
      let all = 0;
      for (let k = 0; k < SIDE; k++) all += taps[k] = Math.exp(-((((k + 0.5) / SIDE - at) / ROOM.soft) ** 2) / 2);
      return taps.map((v) => v / all);
    });
    const wide = reach(GRID_X), tall = reach(GRID_Y), rows = new Float64Array(SIDE * GRID_X * 5), grid = [];
    for (let k = 0; k < SIDE; k++) for (let i = 0; i < GRID_X; i++) for (let n = 0; n < SIDE; n++) {
      const tap = wide[i][n], from = (k * SIDE + n) * 5, to = (k * GRID_X + i) * 5;
      if (tap > 0.001) for (let c = 0; c < 5; c++) rows[to + c] += tap * spots[from + c];
    }
    for (let j = 0; j < GRID_Y; j++) for (let i = 0; i < GRID_X; i++) {
      const sum = [0, 0, 0, 0, 0];
      for (let k = 0; k < SIDE; k++) for (let c = 0; c < 5; c++) sum[c] += tall[j][k] * rows[(k * GRID_X + i) * 5 + c];
      const [L, x, y, strength] = [sum[0], sum[1] / sum[4], sum[2] / sum[4], sum[3] / sum[4]];
      // where the picture has little colour of its own (dark hair, a white shirt) the cover's colour reaches in, or it is a grey hole
      const lent = main ? 0.12 / (0.12 + sum[4]) : 0;
      grid.push([L, x + (main * Math.cos(mainTurn) - x) * lent, y + (main * Math.sin(mainTurn) - y) * lent, strength + (main - strength) * lent]);
    }
    const brightest = Math.max(...grid.map((p) => p[0]));
    const lit = Float64Array.from(grid.flatMap(([L, x, y, strength]) => {
      let own = hueOf(x, y);
      // shades close to the cover's colour are drawn closer still: lavender must not split into blue on one side and plum on the other
      const off = hue === null ? 0 : (own - hue + 540) % 360 - 180;
      if (hue !== null) own = (hue + off * (0.2 + 0.8 * ramp(Math.abs(off), 20, 75)) + 360) % 360;
      const about = (at, inner, outer) => 1 - ramp(apart(own, at), inner, outer), turn = (own + lean(own) + 3 * about(285, 0, 30)) * Math.PI / 180;
      // The picture gets darker and keeps its strength. Pink beside blue blurs to grey, though the eye sees two strong colours,
      // so some of what went in is given back: all of it would paint blue beside sand green, which is on no cover. A colour
      // far from the cover's own is held quieter, and nothing goes past what still looks printed.
      const guest = hue === null ? 1 : 1 - 0.25 * ramp(Math.abs(off), 40, 100);
      const C = guest * Math.min(2.6 * (0.6 * Math.hypot(x, y) + 0.4 * strength), 0.29 - 0.03 * about(295, 15, 50) - 0.08 * about(85, 20, 45) + 0.06 * about(22, 10, 40));
      const one = [1, C * Math.cos(turn), C * Math.sin(turn)], [r, g, b] = linearFrom(...one).map((v) => Math.max(0, v));
      // Scaling all three dims a colour as real light does. White at 74%, the quietest words, reads at 4.6 to 1 on the brightest.
      const most = Math.cbrt(0.1 / (0.2126 * r + 0.7152 * g + 0.0722 * b));
      return one.map((v) => v * most * mood * Math.max(0.55, L / brightest) ** 0.45);
    }));
    if (img) rooms.set(img, lit);
    return lit;
  }
  // The picture of the room with the light behind an artwork standing at `centre`; the last two are kept (with the words and without).
  let pictures = [];
  function roomPicture(img, centre) {
    const known = pictures.find((p) => p.img === img && p.centre === centre);
    if (known) return known.pic;
    const lit = roomOf(img), w = ROOM.wide, h = ROOM.tall;
    // a light stands behind the artwork, a dim one reaches the words, and the rest falls into shadow
    const falloff = (n, at, far) => Float32Array.from({ length: n }, (_, i) => Math.exp(-(((i + 0.5) / n - at) ** 2) / (2 * far * far)));
    const lights = [[0.88, centre, 0.43, 0.26, 0.4], [0.32, centre, 0.4, 0.55, 0.7], [0.3, 1 - centre * 0.5, 0.2, 0.32, 0.45]]
      .map(([power, x, y, across, down]) => [power, falloff(w, x, across), falloff(h, y, down)]);
    // between grid points the colours follow a smooth curve, or the grid would show as creases
    const curve = (n, points) => Array.from({ length: n }, (_, i) => {
      const at = (i + 0.5) / n * (points - 1), t = at % 1, from = Math.floor(at) - 1, near = (k) => Math.min(points - 1, Math.max(0, from + k));
      return [near(0), near(1), near(2), near(3), (1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6];
    });
    const across = curve(w, GRID_X), down = curve(h, GRID_Y), pic = new ImageData(w, h), out = pic.data, line = new Float64Array(GRID_X * 3);
    for (let y = 0, i = 0; y < h; y++) {
      const v = down[y];
      for (let n = 0; n < GRID_X; n++) for (let c = 0; c < 3; c++) {
        const at = (row) => lit[(row * GRID_X + n) * 3 + c];
        line[n * 3 + c] = v[4] * at(v[0]) + v[5] * at(v[1]) + v[6] * at(v[2]) + v[7] * at(v[3]);
      }
      for (let x = 0; x < w; x++, i += 4) {
        let dark = 1;
        for (let n = 0; n < lights.length; n++) dark *= 1 - lights[n][0] * lights[n][1][x] * lights[n][2][y];
        const light = ROOM.shade + (1 - ROOM.shade) * (1 - dark), u = across[x], a = u[0] * 3, b = u[1] * 3, c = u[2] * 3, e = u[3] * 3;
        const rgb = linearFrom(light * (u[4] * line[a] + u[5] * line[b] + u[6] * line[c] + u[7] * line[e]), light * (u[4] * line[a + 1] + u[5] * line[b + 1] + u[6] * line[c + 1] + u[7] * line[e + 1]), light * (u[4] * line[a + 2] + u[5] * line[b + 2] + u[6] * line[c + 2] + u[7] * line[e + 2]));
        out[i] = byte(rgb[0]); out[i + 1] = byte(rgb[1]); out[i + 2] = byte(rgb[2]); out[i + 3] = 255;
      }
    }
    pictures = [{ img, centre, pic }, ...pictures.slice(0, 1)];
    return pic;
  }
  let sampleCanvas = null, sampleCtx = null;
  function pixels(img, size) {
    if (!sampleCanvas) {
      sampleCanvas = document.createElement('canvas');
      sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (sampleCanvas.width !== size || sampleCanvas.height !== size) {
      sampleCanvas.width = sampleCanvas.height = size;
    }
    sampleCtx.clearRect(0, 0, size, size);
    sampleCtx.drawImage(img, 0, 0, size, size);
    try { return sampleCtx.getImageData(0, 0, size, size).data; }
    // A picture that may not be read locks the canvas for good: every cover after it came out grey. Start a new one.
    catch (error) { sampleCanvas = sampleCtx = null; throw error; }
  }
  const item = () => P.data?.item;
  const progress = () => (item() ? safe(() => P.getProgress(), 0) : 0);
  const duration = () => (item() ? safe(() => P.getDuration(), 0) : 0);
  const meta = () => item()?.metadata || {};
  const artUrl = () => imageUrl(meta().image_xlarge_url || meta().image_large_url || meta().image_url);
  const fmt = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const spotifyButton = (sel) => document.querySelector(`[data-testid="now-playing-bar"] ${sel}`);
  const route = () => Spicetify.Platform.History.location?.pathname || '';
  // The song's names as Spotify's own bar offers them: each opens its page. [words, what it opens]
  function songNames(title) {
    const m = meta(), album = m.album_title || '';
    const artist = [m.artist_name, item()?.artists?.[0]?.uri || m.artist_uri];
    const record = [album, item()?.album?.uri || m.album_uri];
    return {
      title: [[title, record[1]]],
      sub: [artist, album.toLowerCase() !== title.toLowerCase() && record].filter((n) => n && n[0]),
    };
  }
  const pathOf = (uri) => (/^spotify:(artist|album|show):/.test(uri || '') ? safe(() => Spicetify.URI.fromString(uri).toURLPath(true), '') : '');
  function showNames(box, names) {
    box.replaceChildren(...names.flatMap(([words, uri], i) => {
      const path = pathOf(uri);
      let node = words;
      if (path) {
        node = document.createElement('a');
        node.href = path;
        node.draggable = false;
        node.textContent = words;
      }
      return i ? [' \u2014 ', node] : [node];
    }));
  }

  // The words for the tour shown once after an update (tour.js). A new release edits this object: change `id`
  // and every existing user sees the tour once. The id is a name, not a version number: the number is chosen by CI when
  // a build is pushed, and declaring a release copies that build unchanged.
  const WHATS_NEW = {
    id: 'tess-3',
    everyone: true, // also those who pressed Never show again: only for a release that starts Tess afresh
    title: 'Welcome to Tess 3.',
    subtitle: 'The whole window now takes its light from the song.',
    also: 'Also new: menus in the song\u2019s colour, and a queue you can scroll back through.',
  };

  // A real release carries its own lines, from theme/notes.json; this is only for a build that has none.
  const UPDATE_NOTES = ['Fixes and improvements'];

  // ---------------- settings ----------------
  // What an earlier start saved, or {} when it is unreadable or not an object. A `null` or a `{}` where a list
  // belongs once stopped Tess half way through starting, and the loader then threw the whole release away.
  const savedObject = (key) => {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  };
  const DEFAULTS = { videoFullscreen: true, npStyle: 'cover', coverVideo: true, panelVideo: true, artistVideo: true, sideLyrics: true, circadian: true, updateNotes: true };
  const settings = (() => {
    try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('tess:settings') || '{}') }; } catch { return { ...DEFAULTS }; }
  })();
  const saveSettings = () => { try { localStorage.setItem('tess:settings', JSON.stringify(settings)); } catch {} };

  const html = document.documentElement;
  // Spicetify's helper waits for parts of Spotify's old layout (history buttons, the old bottom bar) by searching the
  // whole page about once a second until they appear. Spotify 1.3.9 renamed them, so those searches never ended:
  // ~25 ms of work every second, forever. Hidden stand-ins under the old names let every wait finish at once.
  const ensureSpicetifyAnchors = () => {
    if (document.getElementById('tess-spicetify-anchors')) return;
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
  };
  const applySettings = () => {
    html.classList.toggle('tess-side-lyrics-off', !settings.sideLyrics);
  };

  // Tess's options live in Spotify's own Settings page, in a "Theme" section built from Spotify's row markup.
  const THEME_ROWS = [
    ['coverVideo', 'Animated artwork in the full-screen player', 'Plays the song’s looping Canvas video in place of the album art when it has one.'],
    ['panelVideo', 'Animated artwork in the Now Playing panel', 'Loops the Canvas inside the square cover in the right-hand panel.'],
    ['artistVideo', 'Moving video on artist pages', 'Fills the top of an artist’s page with a Canvas from their top songs; it blurs as you scroll.'],
    ['sideLyrics', 'Live lyrics in the Now Playing panel', 'Synced lyrics that follow the song. Off shows Spotify’s preview card.'],
    ['videoFullscreen', 'Music videos open full screen', 'Switch to video fills the screen with the video; Switch to audio brings you back to the Tess player.'],
    ['circadian', 'Dimmer at night', 'The window gets a little darker after 8 pm.'],
    ['updateNotes', 'Show what changed after updates', 'A small card says what is new. Updates install either way.'],
  ];
  // Hooks bound by initRest() after the bar's first paint, allowing V8 to lazily pre-parse the ~3,000 lines
  // of post-paint UI until after Spotify's bar and Tess's bar have painted together (#200).
  const earlyClicks = [];
  const hooks = {
    openNP: (mode) => earlyClicks.push(() => hooks.openNP(mode)),
    openMini: () => earlyClicks.push(() => hooks.openMini()),
    closeNP: () => {}, applyNpStyle: () => {},
    syncTrack: () => {}, syncState: () => {}, onRoute: () => {}, onboarding: () => {}, whatsNew: () => {}, guide: () => {}, fitMarqueeBox: () => {},
  };
  const settingChanged = () => { saveSettings(); applySettings(); hooks.applyNpStyle(); hooks.syncTrack(); hooks.onRoute(); window.dispatchEvent(new Event('tess:settings')); };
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
      // Spotify 1.3.14's rows have no label[for]; their first text is the title either way
      const textBox = row.querySelector('label[for], label[data-encore-id="text"]').parentElement;
      textBox.innerHTML = '';
      const label = el('<label class="e-101040-text encore-text-body-small encore-internal-color-text-base" data-encore-id="text"></label>');
      label.htmlFor = id;
      label.id = id + '.label';
      label.textContent = title;
      const sub = el('<span class="e-101040-text encore-text-marginal encore-internal-color-text-subdued tess-set-hint" data-encore-id="text"></span>');
      sub.textContent = hint;
      textBox.append(label, sub);
      const input = row.querySelector('input[type="checkbox"]');
      input.id = id;
      input.setAttribute('aria-labelledby', label.id);
      input.checked = !!settings[key];
      input.onchange = () => { settings[key] = input.checked; settingChanged(); };
      divider ? divider.before(row) : section.appendChild(row);
    }
    // version, update channel and the welcome again
    const meta = el('<p class="tess-set-meta"><span class="tess-set-version"></span></p>');
    const chName = { beta: 'Beta updates', dev: 'Internal dev builds' }[settings.channel] || 'Stable updates';
    meta.firstChild.textContent = `Tess ${window.__tessVersion || 'dev'} · ${chName}`;
    const ch = el('<button class="tess-set-link"></button>');
    ch.textContent = settings.channel === 'beta' || settings.channel === 'dev' ? 'Switch to stable' : 'Get beta updates';
    // the loader reads the channel when Spotify starts; reloading the page here would break Spicetify, so ask for a restart
    ch.onclick = () => {
      settings.channel = settings.channel === 'beta' || settings.channel === 'dev' ? 'stable' : 'beta'; saveSettings();
      ch.textContent = settings.channel === 'beta' ? 'Beta updates from the next Spotify start' : 'Stable updates from the next Spotify start';
      ch.disabled = true;
      window.TessLink?.ui.notify('Quit and reopen Spotify to switch update channel.');
    };
    const again = el('<button class="tess-set-link">Show welcome</button>');
    again.onclick = () => { try { localStorage.removeItem('tess:onboarded'); } catch {} hooks.onboarding(); };
    const news = el('<button class="tess-set-link">What\u2019s new</button>');
    news.onclick = () => hooks.whatsNew(true);
    const around = el('<button class="tess-set-link">Show me around</button>');
    around.onclick = () => hooks.guide();
    const look = el('<button class="tess-set-link">Check for updates</button>');
    look.onclick = () => checkForUpdates(look);
    meta.append(look, ch, again, news, around);
    window.TessSidebar.settings(meta, el);
    if (oldInstall) {
      const fix = el('<button class="tess-set-link">Finish updating Tess (copies the install line)</button>');
      fix.onclick = () => { Spicetify.Platform.ClipboardAPI?.copy?.(INSTALL_LINE); window.TessLink?.ui.notify('Copied. Paste it in Terminal and press Return.'); };
      meta.append(fix);
    }
    section.querySelector('h2').after(meta);
    sections[0].before(section);
    onDispose(() => section.remove());
    if (pendingThemeScroll) { pendingThemeScroll = false; section.scrollIntoView({ behavior: glide(), block: 'start' }); }
  }
  // Installs from 0.1.0 have a loader that can only update the look, not Tess's other parts. They need the install
  // line once more; after that every part updates itself.
  const INSTALL_LINE = 'curl -fsSL https://raw.githubusercontent.com/Flame119052/tess-music/main/installer/install.sh | sh';
  const oldInstall = !!window.__tessVersion && window.__tessVersion !== 'dev' && window.__tessLoader !== 2;
  if (oldInstall && !localStorage.getItem('tess:oldInstallNoted')) {
    try { localStorage.setItem('tess:oldInstallNoted', '1'); } catch {}
    later(8000, () => window.TessLink?.ui.notify('Tess: run the install line once more to finish updating (Settings → Tess).'));
  }
  let pendingThemeScroll = false;
  function openSettings() {
    pendingThemeScroll = true;
    hooks.closeNP();
    if (!route().startsWith('/preferences')) Spicetify.Platform.History.push('/preferences');
    else { document.getElementById('tess-theme-settings')?.scrollIntoView({ behavior: glide(), block: 'start' }); pendingThemeScroll = false; }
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
  function unwireCarouselArrows(sub) {
    const { car, sc, sync } = sub;
    sc.removeEventListener('scroll', sync);
    arrowSubs.delete(sub);
    car.removeAttribute('data-tess-arrows');
    delete car.__tessArrows;
    // The hint mark hides Spotify's scroll animation, which the next load needs to find the arrows.
    for (const hint of car.querySelectorAll('[data-tess-scrollhint]')) {
      hint.removeAttribute('data-tess-scrollhint');
      hint.removeAttribute('data-tess-hint');
    }
  }
  const pruneArrowSubs = () => {
    for (const sub of arrowSubs) if (!sub.car.isConnected) unwireCarouselArrows(sub);
  };
  function resizeShelves() {
    pruneArrowSubs();
    if (window.__tessWin) {
      // Changing one shelf's arrows can invalidate layout for the next shelf.
      const shelves = Array.from(arrowSubs, ({ car }) => car.__tessArrows);
      const sizes = shelves.map(shelf => shelf.measure());
      shelves.forEach((shelf, i) => shelf.show(sizes[i]));
    } else for (const sub of arrowSubs) sub.sync();
  }
  if (!window.__tessWin) listen(window, 'resize', resizeShelves);
  onDispose(() => arrowSubs.forEach(unwireCarouselArrows));
  function wireCarouselArrows(car, sc) {
    if (car.hasAttribute('data-tess-arrows')) return;
    pruneArrowSubs();
    car.setAttribute('data-tess-arrows', '');
    // measuring and marking are apart, so a pass over many shelves measures them all in one layout
    const measure = () => { const { scrollWidth: all, clientWidth: seen, scrollLeft: at } = sc; return [all > seen + 4, at <= 4, at + seen >= all - 4]; };
    let prev = null;
    const show = (next) => {
      if (prev && prev[0] === next[0] && prev[1] === next[1] && prev[2] === next[2]) return;
      prev = next;
      const [over, start, end] = next;
      car.toggleAttribute('data-tess-overflow', over);
      car.toggleAttribute('data-at-start', start);
      car.toggleAttribute('data-at-end', end);
    };
    const sync = () => show(measure());
    car.__tessArrows = { measure, show };
    sc.addEventListener('scroll', sync, { passive: true });
    arrowSubs.add({ car, sc, sync });
  }
  // the arrows sit in their own little box beside the scroll area, so ancestors are no help — the smallest
  // box wrapping both is the shelf to mark, and the scroll-timeline animation already names the scroller
  const commonRoot = (hint, sc) => {
    const shelf = hint.closest('[data-testid="component-shelf"]');
    if (shelf) return shelf.contains(sc) ? shelf : null;
    for (let n = hint.parentElement, depth = 0; n && depth < 10; n = n.parentElement, depth++) if (n.contains(sc)) return n;
    return null;
  };
  // Spotify's own artist line under the title in the Now Playing panel: when its structure is a known clipping
  // wrapper around one line holding every artist link, mark that line and its clipping parent so fitMarquees
  // scrolls the whole line as one piece. Leave anything unrecognised alone.
  let sideMarquee = null, sideMarqueeMut = null, sideMarqueeRes = null;
  function sideMarqueeRefit() {
    if (stale() || !sideMarquee) return;
    hooks.fitMarqueeBox(sideMarquee.box);
  }
  function watchSideMarquee(box, line) {
    if (!sideMarqueeMut) {
      sideMarqueeMut = new MutationObserver(sideMarqueeRefit);
      sideMarqueeRes = new ResizeObserver(sideMarqueeRefit);
    }
    sideMarqueeMut.disconnect();
    sideMarqueeRes.disconnect();
    // React can swap the whole text node, and a font or a shorter name can resize the line but not its box
    sideMarqueeMut.observe(line, { characterData: true, childList: true, subtree: true });
    sideMarqueeRes.observe(box);
    sideMarqueeRes.observe(line);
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
    // only the Now Playing view's title and artist get the end fade; never a row of a list (Queue, Recently played,
    // suggested songs), whose wrapper is only as wide as the name, so the fade ate its last letters with room to spare
    const LISTS = '#queue-panel, #history-panel, [role="row"], li, [data-encore-id="listRow"]';
    peek.querySelectorAll('[data-tess-mask]').forEach((n) => { if (n.closest(LISTS)) n.removeAttribute('data-tess-mask'); });
    markAbout(peek);
    for (const a of peek.querySelectorAll('a[href^="/album/"], a[href^="/artist/"], a[href^="/episode/"], a[href^="/show/"]')) {
      // the About card wraps its words; the end fade below would take its side edges off
      if (a.closest(LISTS + ', [data-tess-about]')) continue;
      mark(a.parentElement?.parentElement, 'data-tess-mask');
      if (a.matches('a[href^="/artist/"]')) {
        mark(a.parentElement?.parentElement?.parentElement, 'data-tess-mask');
        for (const img of a.querySelectorAll(':scope > div > img')) mark(img.parentElement, 'data-tess-art');
      }
    }
    for (const c of peek.querySelectorAll('[data-testid="cover-art-image"]')) mark(c.parentElement?.parentElement, 'data-tess-cover-card');
  };
  const picture = (node) => (node?.style.backgroundImage.match(/url\("?([^")]+)"?\)/) || [])[1] || node?.querySelector('img')?.getAttribute('src') || '';
  // Spotify sometimes puts a gradient and a photo on the same element. Use just the URL,
  // on a separate row from the words, and leave the original inline style intact.
  const markPhoto = (node) => {
    const url = node.style.backgroundImage.match(/url\("(?:[^"\\]|\\.)*"\)/)?.[0] || 'none';
    if (node.style.getPropertyValue('--tess-photo') !== url) node.style.setProperty('--tess-photo', url);
  };
  // The artist card and sheet stand on a dark taken from the artist's own picture.
  const tintArtist = (node, url) => {
    if (!url || node.tessTint === url) return;
    node.tessTint = url;
    loadArt(url).then((img) => {
      if (!img || node.tessTint !== url) return;
      // the window's own ground, so a violet or blue-to-pink picture stays a quiet grey here too (D-253)
      node.style.setProperty('--tess-artist-base', `rgb(${paletteOf(img).window.base})`);
    });
  };
  // "132,364,483" does not fit and is not read: figures are shown as 132.4M. Spotify's own text stays in the page
  // (React owns it, and a screen reader still gets every digit); CSS draws the short one over it.
  const compact = (() => {
    const lang = safe(() => Spicetify.Locale.getLocale(), 'en') || 'en';
    try { return new Intl.NumberFormat(lang.startsWith('en') ? 'en-US' : lang, { notation: 'compact', maximumFractionDigits: 1 }); } catch { return null; }
  })();
  const figureIn = (text) => text.match(/\d(?:[\d.,\u00a0\u202f ]*\d)?/)?.[0] || '';
  const short = (text) => {
    const figure = figureIn(text), n = Number(figure.replace(/\D/g, ''));
    return compact && n >= 10000 ? text.replace(figure, compact.format(n)) : text;
  };
  // Spotify's About the artist card (side panel) is its one card with a clickable layer laid over it and its title as a
  // button inside a heading. Its class names are hashed, so it is found by that shape.
  const portraits = new WeakMap();
  const markAbout = (peek) => {
    for (const a of peek.querySelectorAll('a[href^="/artist/"]')) {
      let card = a.parentElement;
      while (card && card !== peek && !card.querySelector(':scope > [aria-hidden="true"]:empty')) card = card.parentElement;
      const body = a.parentElement;
      const head = body?.previousElementSibling;
      if (!card || card === peek || !card.querySelector('h2 button') || !head) continue;
      mark(head, 'data-tess-about-head');
      mark(body, 'data-tess-about-body');
      if (body.lastElementChild !== a) mark(body.lastElementChild, 'data-tess-about-bio');
      const row = a.nextElementSibling;
      if (row?.querySelector('button')) {
        mark(row, 'data-tess-about-row');
        const line = row.firstElementChild, full = line.textContent;
        if (short(full) !== full) { mark(line, 'data-tess-short', short(full)); mark(line, 'title', full); } else line.removeAttribute('data-tess-short');
      }
      mark(card, 'data-tess-about');
      // Spotify gives this card a wide banner, often with nobody in it; the portrait the sheet opens on is its cover
      const uri = 'spotify:artist:' + a.getAttribute('href').split('/')[2];
      let cover = portraits.get(head);
      if (cover?.uri !== uri) portraits.set(head, cover = { uri, photo: '', asking: false, tries: 0 });
      // Spotify may not be ready to answer at launch: ask again on a later draw, a few times at most
      if (!cover.photo && !cover.asking && cover.tries < 4) {
        const mine = cover;
        mine.asking = true;
        mine.tries++;
        artistOf(uri).then((artist) => {
          mine.asking = false;
          if (!artist?.photo || portraits.get(head) !== mine) return;
          mine.photo = artist.photo;
          head.style.setProperty('--tess-photo', `url("${artist.photo}")`);
          tintArtist(card, artist.photo);
        });
      }
      if (!cover.photo) {
        markPhoto(head);
        tintArtist(card, picture(head));
      }
    }
  };
  // ---- the sheet is one photograph: it stays put and softens as the few words about them scroll over it ----
  // The sheet's own query has no discography and its box no address, so the artist is found by name among
  // what is on screen or playing; when none matches, the sheet simply does without them.
  const artistsNamed = (name) => {
    const found = [];
    const link = [...document.querySelectorAll('[data-tess-about-body] > a[href^="/artist/"]')].find((a) => (a.firstElementChild || a).textContent.trim() === name);
    if (link) found.push('spotify:artist:' + link.getAttribute('href').split('/')[2]);
    const meta = safe(() => P.data.item.metadata, null) || {};
    for (const key of Object.keys(meta)) {
      if (key.startsWith('artist_name') && meta[key] === name) found.push(meta['artist_uri' + key.slice('artist_name'.length)]);
    }
    // the artist page it was opened from carries no name in its markup: the answer's own name settles it
    const id = route().match(/^\/artist\/([A-Za-z0-9]+)/)?.[1];
    if (id) found.push('spotify:artist:' + id);
    return [...new Set(found.filter(Boolean))];
  };
  const pictureOf = (sources, at) => {
    const list = [...(sources || [])].map((x) => ({ url: x.url, w: x.width || x.maxWidth || 0 })).sort((m, n) => m.w - n.w);
    return (list.find((x) => x.w >= at) || list.at(-1))?.url || '';
  };
  const artistCache = new Map();
  const artistOf = (uri) => {
    if (!artistCache.has(uri)) {
      const answer = Promise.resolve()
        .then(() => window.TessLink.graphql.request('queryArtistOverview', { uri, locale: '', includePrerelease: false }))
        .then((r) => {
          const artist = r?.data?.artistUnion, d = artist?.discography;
          const list = d?.popularReleasesAlbums?.items || (d?.albums?.items || []).map((i) => i.releases?.items?.[0]);
          return {
            name: artist?.profile?.name,
            photo: pictureOf(artist?.visuals?.gallery?.items?.[0]?.sources, 640),
            records: (list || []).filter((x) => x?.uri && x.name).slice(0, 6).map((x) => ({
              uri: x.uri, name: x.name, year: x.date?.year || '', art: pictureOf(x.coverArt?.sources, 300),
            })),
          };
        }).catch(() => null);
      artistCache.set(uri, answer);
      // nothing back (or asked before Spotify was ready) is asked again next time
      answer.then((got) => { if (!got?.name) artistCache.delete(uri); });
      if (artistCache.size > 12) artistCache.delete(artistCache.keys().next().value);
    }
    return artistCache.get(uri);
  };
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const toggle = (content, key, closed, open) => {
    const button = make('button', `tess-s tess-s-more tess-s-more-${key}`, closed);
    button.type = 'button';
    button.setAttribute('aria-expanded', 'false');
    button.onclick = () => {
      const on = content.toggleAttribute(`data-tess-open-${key}`);
      button.setAttribute('aria-expanded', String(on));
      button.textContent = on ? open : closed;
    };
    return button;
  };
  // The soft copy that takes the photo's place under the words: painted tiny and stretched, darkened enough that the
  // quietest line still reads on a white picture.
  const paintVeil = (veil, url) => loadArt(url).then((img) => {
    if (!img) return;
    const ctx = veil.getContext('2d'), { width: w, height: h } = veil;
    const k = Math.max(w / img.naturalWidth, h / img.naturalHeight), iw = img.naturalWidth * k, ih = img.naturalHeight * k;
    ctx.filter = 'blur(3px)';
    ctx.drawImage(img, (w - iw) / 2, (h - ih) * 0.25, iw, ih);
    ctx.filter = 'none';
    ctx.fillStyle = 'rgba(8, 8, 10, 0.7)';
    ctx.fillRect(0, 0, w, h);
  });
  const addRecords = (dialog, content) => {
    const name = dialog.getAttribute('aria-label');
    const uris = artistsNamed(name);
    if (!uris.length || !window.TessLink?.graphql.has('queryArtistOverview')) return;
    Promise.all(uris.map(artistOf)).then((answers) => {
      const artist = answers.find((a) => a?.name === name);
      if (!artist?.records.length || !content.isConnected) return;
      const row = make('div', 'tess-s tess-s-records');
      for (const record of artist.records) {
        const button = make('button');
        button.type = 'button';
        button.title = [record.name, record.year].filter(Boolean).join(' \u00b7 ');
        const img = make('img');
        img.alt = '';
        setArt(img, imageUrl(record.art));
        button.append(img, make('span', '', record.name));
        // opens the record's page; it never starts playing
        button.onclick = () => {
          dialog.querySelector(':scope > button[aria-label]')?.click();
          const path = window.TessLink.uri.toPath(record.uri);
          if (path) Spicetify.Platform.History.push(path);
        };
        row.append(button);
      }
      content.append(row);
    });
  };
  const buildSheet = (dialog, content, hero, figures, bio, cover) => {
    if (content.tessBuilt && content.querySelector(':scope > .tess-s')) return;
    content.tessBuilt = true;
    const head = make('div', 'tess-s tess-s-head');
    head.append(make('strong', '', dialog.getAttribute('aria-label')));
    const line = [figures.rank, figures.listeners && `${figures.listeners} monthly listeners`].filter(Boolean).join(' \u00b7 ');
    if (line) head.append(make('span', '', line));
    const down = el('<button type="button" class="tess-s-down"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9.5 6 6 6-6"/></svg></button>');
    down.setAttribute('aria-label', `More about ${dialog.getAttribute('aria-label')}`);
    down.onclick = () => {
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      head.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
    };
    head.append(down);
    content.append(head);
    if (hero) {
      const veil = make('canvas', 'tess-s tess-veil');
      veil.width = 48;
      veil.height = 32;
      hero.append(veil);
      if (cover) paintVeil(veil, cover);
    }
    if (bio) {
      // artists paste bare addresses into their biography; they wait with the rest of it
      let more = false;
      for (const p of bio.children) if (/^\s*https?:\/\/\S+\s*$/.test(p.textContent)) { mark(p, 'data-tess-address'); more = true; }
      if (more || bio.scrollHeight > bio.clientHeight + 2) content.append(toggle(content, 'story', 'More', 'Less'));
    }
    const towns = figures.cities.map((x) => x.name.replace(/,\s*[A-Z]{2}$/, ''));
    if (towns.length) content.append(make('p', 'tess-s tess-s-towns', `Heard most in ${new Intl.ListFormat('en').format(towns.slice(0, 3))}.`));
    const facts = make('p', 'tess-s tess-s-facts');
    facts.textContent = [figures.followers && `${figures.followers} followers`, ...figures.cities.map((x) => `${x.name} ${x.count}`)].filter(Boolean).join(' \u00b7 ');
    if (facts.textContent) content.append(facts);
    if (facts.textContent || content.querySelector('[data-tess-sheet-card]')) content.append(toggle(content, 'details', 'Details', 'Hide details'));
    addRecords(dialog, content);
  };
  // What each thing in Spotify's figures column is, told by its shape.
  const figureKind = (node) => {
    if (node.querySelector(':scope > a[target="_blank"]')) return 'links';
    if (node.matches('button') || node.querySelector('button')) return 'report';
    const [value, label] = node.children;
    if (!value || !label || node.children.length !== 2) return '';
    const first = value.textContent.trim();
    if (first.startsWith('#')) return 'rank';
    if (figureIn(first) === first) return 'stat';
    return figureIn(label.textContent) ? 'city' : '';
  };
  // The artist-details sheet: a labelled dialog whose figures and biography sit side by side.
  const markSheet = () => {
    for (const d of document.querySelectorAll('dialog[aria-label], [role="dialog"][aria-label]')) {
      const bio = d.querySelector('div[dir="auto"]');
      // an artist with no biography still has the details card under where it would be
      const column = (bio || d.querySelector('h2')?.parentElement)?.parentElement;
      const columns = column?.parentElement;
      if (!columns || columns.children.length !== 2 || columns.lastElementChild !== column || !/\d/.test(columns.firstElementChild.textContent)) continue;
      const content = columns.parentElement;
      mark(columns, 'data-tess-sheet-columns');
      mark(content, 'data-tess-sheet-content');
      mark(columns.firstElementChild, 'data-tess-sheet-figures');
      mark(column, 'data-tess-sheet-story');
      if (bio) mark(bio, 'data-tess-sheet-bio');
      for (const c of column.children) if (c !== bio && c.querySelector('h2')) mark(c, 'data-tess-sheet-card');
      const figures = { rank: '', followers: '', listeners: '', cities: [] };
      const stats = [];
      for (const node of columns.firstElementChild.children) {
        const kind = figureKind(node);
        if (!kind) continue;
        mark(node, 'data-tess-figure', kind);
        // drawn as icons alone, so each says its name on hover
        if (kind === 'links') for (const a of node.children) mark(a, 'title', a.textContent);
        if (kind === 'rank') figures.rank = [...node.children].map((n) => n.textContent.trim()).join(' ');
        if (kind === 'stat') stats.push(short(node.firstElementChild.textContent.trim()));
        if (kind === 'city') {
          figures.cities.push({ name: node.firstElementChild.textContent.trim(), count: short(figureIn(node.lastElementChild.textContent)) });
        }
      }
      // Spotify draws followers first, then monthly listeners
      if (stats.length) figures.listeners = stats.at(-1);
      if (stats.length > 1) figures.followers = stats[0];
      const slides = [...d.querySelectorAll('ul > li')].filter((li) => li.querySelector('img'));
      for (const li of slides) {
        mark(li.parentElement, 'data-tess-sheet-strip');
        mark(li, 'data-tess-sheet-slide');
      }
      const hero = slides[0]?.parentElement.parentElement;
      if (hero) mark(hero, 'data-tess-sheet-hero'); else mark(content, 'data-tess-sheet-bare');
      const cover = picture(slides[0]);
      tintArtist(d, cover);
      mark(d, 'data-tess-artist-sheet');
      buildSheet(d, content, hero, figures, bio, cover);
    }
  };
  // ---------------- pop-ups: menus, dialogs, pickers and pop-overs share one glass ----------------
  // Spotify's class names are hashed, so the box is found by role and structure and marked data-tess-pop. Whatever
  // inside it paints a band of its own (a header, a footer, a scroll fade) is marked data-tess-flat and cleared.
  const POP_ROOTS = ['[data-tippy-root]', '#context-menu', '[role="dialog"]', '[role="alertdialog"]', '[role="tooltip"]', 'dialog', '.GenericModal'];
  const POP_KEEP = 'button, a, input, textarea, select, img, svg, video, canvas, hr, [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="row"], [role="switch"], [role="slider"], [role="progressbar"], [role="separator"]';
  const popSeen = new WeakSet();
  const clear = (colour) => colour === 'transparent' || /(,|\/)\s*0\)$/.test(colour);
  const paints = (s) => !clear(s.backgroundColor) || s.backgroundImage.includes('gradient') || s.boxShadow !== 'none';
  const popSurface = (dialog) => {
    let n = dialog;
    // wrappers that paint nothing and hold one thing are not the box you see
    for (let i = 0; i < 4 && n.childElementCount === 1; i++) {
      const s = getComputedStyle(n), full = n.offsetWidth >= innerWidth * 0.98 && n.offsetHeight >= innerHeight * 0.98;
      if (!full && paints(s)) break;
      n = n.firstElementChild;
    }
    return n.offsetWidth >= innerWidth * 0.98 && n.offsetHeight >= innerHeight * 0.98 ? null : n;
  };
  const dressPop = (pop) => {
    const width = pop.offsetWidth;
    if (!width) return;
    for (const n of pop.querySelectorAll('input[type="radio"], input[type="checkbox"]')) {
      const ring = n.nextElementSibling;
      // only where the box itself is hidden and its neighbour is the drawn circle
      if (ring && !ring.textContent.trim() && ring.offsetWidth >= 14 && ring.offsetHeight >= 14 && ring.offsetWidth <= 28) mark(ring, 'data-tess-check');
    }
    for (const n of pop.querySelectorAll('div, span, section, header, footer, form, ul, ol, li, nav')) {
      if (popSeen.has(n) || !n.offsetWidth) continue;
      popSeen.add(n);
      // a submenu drawn inside its parent is its own box
      if (n.closest('[data-tippy-root], [data-tess-pop]') !== pop.closest('[data-tippy-root], [data-tess-pop]')) continue;
      const s = getComputedStyle(n), w = n.offsetWidth, h = n.offsetHeight;
      // an empty round box of a control's size is a radio or tick circle
      if (w >= 14 && w <= 28 && Math.abs(w - h) < 2 && !n.childElementCount && !n.textContent.trim()
        && parseFloat(s.borderTopLeftRadius) && (parseFloat(s.borderTopWidth) || s.boxShadow !== 'none')
        && n.closest('[role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="row"], li, label')) {
        mark(n, 'data-tess-check');
        continue;
      }
      if (n.matches(POP_KEEP) || n.matches('[data-tess-check]') || w < width * 0.88 || h < 8 || s.backgroundImage.includes('url(')) continue;
      if (/absolute|fixed/.test(s.position) && n.matches('[role="menu"], [role="listbox"]')) continue;
      // the box round a text field is the field
      if (h <= 56 && n.querySelector('input, textarea')) continue;
      const pseudo = ['::before', '::after'].some((p) => { const q = getComputedStyle(n, p); return q.content !== 'none' && paints(q); });
      // a header the list scrolls under keeps a solid fill, or the rows would show through its words
      if (paints(s) || pseudo) mark(n, 'data-tess-flat', s.position === 'sticky' ? 'sticky' : '');
    }
  };
  const markPops = () => {
    const pops = new Set();
    for (const box of document.querySelectorAll('[data-tippy-root] > :first-child, #context-menu')) {
      // deeper inside a tippy box, that box is the surface; as its first child it is the surface itself
      if (box.id === 'context-menu' && !box.parentElement.matches('[data-tippy-root]') && box.closest('[data-tippy-root]')) continue;
      if (box.closest('[id^="tess-"]')) continue;
      // a tooltip or hover card holds nothing to press: it is read, not used
      if (!box.querySelector('button, input, textarea, [role="menu"], [role="listbox"], [role="dialog"]')) {
        if (box.textContent.trim()) mark(box, 'data-tess-tip');
        continue;
      }
      box.removeAttribute('data-tess-tip');
      if (!box.querySelector('button, input, a, [role="menu"], [role="listbox"], [role="dialog"], h1, h2, p')) continue;
      pops.add(box);
    }
    for (const d of document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open], .GenericModal')) {
      if (d.closest('[id^="tess-"], .ts-panel, [data-tippy-root], [data-tess-artist-sheet]') || d.querySelector('[role="dialog"], [role="alertdialog"], dialog, .GenericModal')) continue;
      const box = popSurface(d);
      // Spotify keeps some dialogs in the page unshown ("Choose a language"); the box round one is the whole app, and
      // marking that as its scrim dimmed and blurred the window for good
      if (!box || !box.offsetWidth) continue;
      mark(box, 'data-tess-dialog');
      const scrim = d.parentElement;
      if (scrim && scrim !== document.body && scrim.offsetWidth >= innerWidth * 0.98 && scrim.offsetHeight >= innerHeight * 0.98) mark(scrim, 'data-tess-scrim');
      pops.add(box);
    }
    // tooltips drawn without tippy; one in the page itself is part of the page
    for (const tip of document.querySelectorAll('[role="tooltip"]')) {
      if (!tip.closest('[data-tippy-root], [data-tess-tip], [data-tess-pop], #main-view, [id^="tess-"]')) mark(tip, 'data-tess-tip');
    }
    for (const pop of pops) { mark(pop, 'data-tess-pop'); dressPop(pop); }
  };

  const markLibRows = (change) => {
    const lib = document.getElementById('Desktop_LeftSidebar_Id');
    if (!lib) return;
    // Spotify moves titles between existing rows. Check both parents and any new rows, once each.
    const selector = '[data-encore-id="listRow"]';
    const rows = new Set();
    if (!change || change.full) {
      for (const row of lib.querySelectorAll(selector)) rows.add(row);
    } else {
      for (const target of change.targets) {
        const row = target.closest(selector);
        if (row && lib.contains(row)) rows.add(row);
      }
      for (const node of change.added) {
        if (!lib.contains(node) && !node.contains(lib)) continue;
        if (node.matches(selector)) rows.add(node);
        for (const row of (node.contains(lib) ? lib : node).querySelectorAll(selector)) rows.add(row);
      }
    }
    for (const row of rows) {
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
        // an empty queue has the same shape, but it is the whole panel and gets no box
        if (card && !card.querySelector('ul') && panel.querySelector('li[role="row"]')) mark(card, 'data-tess-jam-card');
      }
    }
  };
  const markArtist = () => {
    for (const card of document.querySelectorAll('[data-testid="artist-page"] button[aria-label][style*="background-image"]')) markPhoto(card);
    // Some releases place the hero outside the page, under the scroll container.
    const hero = document.querySelector('.before-scroll-node > div > .tess-hero-bg');
    mark(hero?.parentElement, 'data-tess-hero-host');
    // artist page: Spotify's colour blocks around the play row and under the page stay clear over the hero
    const artist = document.querySelector('[data-testid="artist-page"]');
    if (!artist) return;
    for (const n of artist.querySelectorAll('[data-testid="action-bar"], [style*="--background-base-70"], [style*="background-color"]:empty')) mark(n.parentElement, 'data-tess-artist-clear');
    // everything under the play row; the header and the play row are .contentSpacing too. Its parent is Spotify's opaque page fill.
    const body = artist.querySelector('.contentSpacing:not([data-testid="action-bar"], .main-entityHeader-contentWrapper)');
    mark(body, 'data-tess-artist-body');
    mark(body?.parentElement, 'data-tess-artist-clear');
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
  // shelf can scroll and the dead-end one fades — with no per-arrow layers
  // (reading the page's animations is not free).
  const markScrollHints = () => {
    if (typeof ScrollTimeline === 'undefined' || document.hidden) return;
    if (!document.querySelector('[data-testid="component-shelf"], [data-tess-carousel]')) return;
    const found = [];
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
      const cr = car.getBoundingClientRect();
      found.push([t, car, sc, box.left + box.width / 2 < cr.left + cr.width / 2 ? 'prev' : 'next']);
    }
    for (const [t, car, sc, side] of found) {
      mark(t, 'data-tess-scrollhint');
      mark(t, 'data-tess-hint', side);
      mark(car, 'data-tess-carousel');
      wireCarouselArrows(car, sc);
    }
    // shelves grow as art streams in, so re-check scrollability on the same slow pass
    const cars = [...document.querySelectorAll('[data-tess-carousel]')].filter((car) => car.__tessArrows);
    const sizes = cars.map((car) => car.__tessArrows.measure());
    cars.forEach((car, i) => car.__tessArrows.show(sizes[i]));
  };
  // Never while Spotify is still drawing: measuring a half-built page makes the browser lay it out again and again.
  // The arrows only matter once someone points at a shelf, so they wait until the drawing has been quiet for a moment.
  let hintTimer = 0;
  const queueScrollHints = () => { clearTimeout(hintTimer); hintTimer = setTimeout(markScrollHints, 450); };
  onDispose(() => clearTimeout(hintTimer));
  // How light a colour looks, 0 to 255.
  const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Spotify paints an album or playlist header in the cover's colour. On a pale one its text turns dark.
  const HEADERS = ':is([data-testid="playlist-page"], [data-testid="album-page"]) .main-entityHeader-container';
  const markHeaderInk = () => {
    for (const head of document.querySelectorAll(HEADERS)) {
      // behind Tess's own cover wall and its empty-playlist tile the header is always dark
      const paint = head.matches('.tp-header, [data-tess-empty-cover]') ? null : head.querySelector('.main-entityHeader-backgroundColor');
      const rgb = paint && getComputedStyle(paint).backgroundColor.match(/[\d.]+/g)?.map(Number);
      if (rgb && (rgb[3] ?? 1) > 0.5 && luma(rgb) > 150) mark(head, 'data-tess-ink', 'dark');
      else head.removeAttribute('data-tess-ink');
    }
  };
  onDraw(markHeaderInk, { roots: ['.main-entityHeader-container'], attrs: ['style', 'class'] });
  onDraw(markContainers, { selectors: ['.Root', '#main-view', '#global-nav-bar', '[data-testid="now-playing-bar"]', '#Desktop_LeftSidebar_Id', '#Desktop_LeftSidebar_Id header', '#tess-timeline'] });
  onDraw(markPeek, { roots: ['.Root__right-sidebar-peek'], attrs: ['href'] });
  // Related music videos (#192). The row is found by its video cards, which needs no language and no class names;
  // the label only matters for a row that has none, and Spotify draws no block at all for that today.
  const markVideoRows = () => {
    const peek = document.querySelector('.Root__right-sidebar-peek');
    if (!peek) return;
    const grids = new Set([...peek.querySelectorAll('[data-video-preview-card]')].map((card) => card.closest('[role="grid"]')));
    const labels = [safe(() => Spicetify.Locale.get('npv.related-videos.title')), 'Related music videos'];
    for (const grid of peek.querySelectorAll('[role="grid"][aria-label]')) if (labels.includes(grid.getAttribute('aria-label')) || grid.hasAttribute('data-tess-video-row')) grids.add(grid);
    for (const grid of grids) {
      if (!grid) continue;
      mark(grid, 'data-tess-video-row');
      mark(grid.parentElement, 'data-tess-video-track');
      let block = grid;
      for (let up = 0; up < 5 && block.parentElement !== peek && !block.querySelector('h2'); up++) block = block.parentElement;
      // only ever this one block: a single heading over a single row
      if (block.querySelectorAll('h2').length !== 1) continue;
      const empty = !grid.querySelector('[role="row"]');
      // write only on a change: this runs on every draw
      if (block.hasAttribute('data-tess-videos-empty') !== empty) block.toggleAttribute('data-tess-videos-empty', empty);
    }
  };
  onDraw(markVideoRows, { roots: ['.Root__right-sidebar-peek'] });
  onDispose(() => {
    for (const attr of ['data-tess-video-row', 'data-tess-video-track', 'data-tess-videos-empty']) document.querySelectorAll(`[${attr}]`).forEach((n) => n.removeAttribute(attr));
  });
  onDraw(markSheet, { roots: ['dialog', '[role="dialog"]'] });
  onDispose(() => document.querySelectorAll('.tess-s').forEach((n) => n.remove()));
  onDraw(markPops, { roots: POP_ROOTS });
  onDraw(markLibRows, { roots: ['#Desktop_LeftSidebar_Id'], attrs: ['class'] });
  onDraw(markQueuePanels, { roots: ['#queue-panel', '#history-panel'] });
  onDraw(markArtist, { roots: ['[data-testid="artist-page"]', '.before-scroll-node', '.tess-hero-bg'], attrs: ['class'] });
  onDraw(markHomeCards, { roots: ['[data-testid="home-page"] [data-encore-id="card"]'], selectors: ['[data-encore-id="card"] img', '[data-encore-id="card"] a[href^="/artist/"]'] });
  onDraw(queueScrollHints, { selectors: ['[data-testid="component-shelf"]', '[data-tess-carousel]'] });

  // ---------------- Settings: Apple-style, a section list on the left and every section a card ----------------
  // Spotify's Settings is one long page. Tess groups its sections, puts a list of the groups on the left (it follows
  // where you are and jumps on click), and turns each section into a rounded glass card.
  const SET_GROUPS = [
    ['Tess Music', 'sparkle', '#e0457b', ['Tess Music']],
    ['General', 'gear', '#8e8e93', ['Account', 'Language', 'Explicit content', 'Content preferences', 'Parental controls', 'Autoplay']],
    ['Playback', 'play', '#ff9f0a', ['Audio output', 'Audio quality', 'Playback', 'Shuffle', 'Crossfade', 'Volume controls', 'Listening controls', 'Track transitions']],
    ['Library & display', 'stack', '#0a84ff', ['Display preferences', 'Library preferences', 'Your Library', 'Show songs from', 'Display', 'Videos and Canvas', 'Video and Canvas', 'Zoom level']],
    ['Privacy & social', 'hand', '#30b158', ['Listening activity and insights', 'Listening visibility', 'Profile visibility', 'Social', 'Privacy']],
    [window.__tessWin ? 'PC & storage' : 'Mac & storage', 'laptop', '#5e5ce6', ['Startup and window behaviour', 'Storage', 'Proxy Settings', 'Proxy settings', 'Compatibility', 'Local Files']],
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
    // Spotify mixes these sections, so a group starts at whichever of its sections comes first on the page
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
      const b = el(`<button><span class="ico" style="--c:${g.colour}">${settingsIcons()[g.icon]}</span><span></span></button>`);
      b.lastChild.textContent = g.name;
      b.onclick = () => g.first.scrollIntoView({ behavior: glide(), block: 'start' });
      g.button = b;
      nav.appendChild(b);
    }
    page.prepend(nav);
    page.setAttribute('data-tess-set', '');
    setNav = groups;
    markSettingsNav();
    onDispose(() => { nav.remove(); page.removeAttribute('data-tess-set'); });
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
      if (m && btn && !btn.querySelector('.tess-mi-ico')) btn.prepend(el(`<span class="tess-mi-ico">${settingsIcons()[m[1]]}</span>`));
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
    // Tess's section in Spotify's Settings does not show up everywhere, so the walk has its own way back
    const walk = new Spicetify.Menu.Item('Show me around Tess', false, () => hooks.guide());
    walk.register();
    onDispose(() => { menuItem.deregister(); walk.deregister(); });
  };

  // small glyphs for Settings and the account menu, same family as the player's icons
  const sico = (body) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  let icons;
  const settingsIcons = () => icons ||= {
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
    prev: ico(26, 26, '<path d="M10.7 6.2a1 1 0 0 1 1.6.8v10a1 1 0 0 1-1.6.8L4.1 12.8a1 1 0 0 1 0-1.6z"/><path d="M18.7 6.2a1 1 0 0 1 1.6.8v10a1 1 0 0 1-1.6.8l-6.6-5a1 1 0 0 1 0-1.6z"/>', true),
    next: ico(26, 26, '<path d="M13.3 6.2a1 1 0 0 0-1.6.8v10a1 1 0 0 0 1.6.8l6.6-5a1 1 0 0 0 0-1.6z"/><path d="M5.3 6.2a1 1 0 0 0-1.6.8v10a1 1 0 0 0 1.6.8l6.6-5a1 1 0 0 0 0-1.6z"/>', true),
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


  // ---------------- window and panels ----------------
  // The window takes its light from the cover that is playing: the cover is blurred once onto a tiny canvas, stretched
  // by the GPU and left alone, so it costs one paint per song and nothing in between. The panels are clear glass over
  // it and need no blur of their own, because what lies behind them is already soft.
  // A page with a cover of its own (playlist, album) can ask for its light instead: `self.light(url)`.
  // With no song at all the Dial's front cover lights it (`self.restLight(url)`): an empty player is no reason for a black window.
  let pageLight = '', restLight = '';
  const lightNow = () => pageLight || artUrl() || restLight;
  const relight = () => { const url = lightNow(); loadArt(url).then((img) => { if (url === lightNow()) paintAmbient(url, img); }); };
  // Spotify's own tiles (Liked Songs, Daily Mix, the DJ) are no artwork: they come from servers of their own, not the ones
  // that hold covers, and their stock blue and purple must never light anything.
  const artwork = (url) => (/^https?:\/\/(?!i\.|mosaic\.|image-cdn)[\w-]+\.(scdn\.co|spotifycdn\.com)\/|\/liked-songs/.test(url) ? '' : url || '');
  // Leaving a page takes its light with it at once: faded out over the next page it reads as a colour left behind.
  let ambientCut = false;
  self.light = (url = '') => { url = artwork(url); if (url !== pageLight) { ambientCut = !url; pageLight = url; relight(); } };
  // A cover's strongest deep colour, for Home's own patches of light. None beside a window of another hue, or the two
  // together are the gradient the window itself may not have.
  self.tintOf = async (url) => {
    const [img, lit] = await Promise.all([loadArt(artwork(url)), loadArt(lightNow())]);
    if (!img) return '';
    const own = paletteOf(img), room = paletteOf(lit);
    const clash = own.hue !== null && room.hue !== null && apart(own.hue, room.hue) > 25;
    return clash ? '' : `rgb(${own.window.lights[0]})`;
  };
  self.restLight = (url = '') => { url = artwork(url); if (url !== restLight) { restLight = url; if (!pageLight && !artUrl()) relight(); } };
  const ambient = el(`<div id="tess-ambient" aria-hidden="true"><canvas width="96" height="60"></canvas><canvas width="0" height="0" hidden></canvas><i></i></div>`);
  const AMBIENT_SPOTS = [[0.24, 0.16, 0.62], [0.82, 0.22, 0.56], [0.55, 0.66, 0.5]];
  let ambientArt = null, ambientRest = 0, ambientHide = 0, ambientSuppressed = false;
  // The window's light drifts for a while after a new song or a press of play, then holds still: a window that never
  // stops drawing costs about a third of a processor core. Never animate while full screen completely covers it.
  function stopAmbient() {
    ambient.classList.remove('moving');
    clearTimeout(ambientRest);
    ambientRest = 0;
  }
  function stirAmbient() {
    if (ambientSuppressed || document.hidden) return stopAmbient();
    ambient.classList.remove('moving');
    // Restart the one-shot drift cleanly on a new song/play without keeping a paused animation at rest.
    void ambient.offsetWidth;
    ambient.classList.add('moving');
    clearTimeout(ambientRest);
    ambientRest = later(16200, () => { ambientRest = 0; ambient.classList.remove('moving'); });
  }
  onDispose(() => { clearTimeout(ambientRest); clearTimeout(ambientHide); });
  function paintAmbient(url, img) {
    const cut = ambientCut;
    ambientCut = false;
    if (stale() || ambientArt === url) return;
    ambient.classList.toggle('cut', cut);
    ambientArt = url;
    const [shown, spare] = ambient.classList.contains('second') ? [1, 0] : [0, 1];
    const first = !ambient.querySelector('canvas.on');
    const canvas = ambient.children[first ? shown : spare];
    const other = ambient.children[first ? spare : shown];
    if (img) {
      if (canvas.width !== 96 || canvas.height !== 60) { canvas.width = 96; canvas.height = 60; }
      canvas.hidden = false;
      paintField(canvas, paletteOf(img).window, AMBIENT_SPOTS);
    }
    for (const c of ambient.querySelectorAll('canvas')) c.classList.toggle('on', !!img && c === canvas);
    if (!first) ambient.classList.toggle('second');
    // Once the 0.9 s crossfade settles, hide & release the inactive spare canvas so it holds no GPU layer or surface.
    clearTimeout(ambientHide);
    ambientHide = later(1000, () => {
      ambientHide = 0;
      if (other && !other.classList.contains('on')) { other.hidden = true; other.width = other.height = 0; }
    });
    stirAmbient();
  }
  function paintWindow() {
    if (stale()) return;
    const hour = new Date().getHours();
    html.classList.toggle('tess-night', !!settings.circadian && (hour >= 20 || hour < 5));
  }

  // ---------------- floating playing bar ----------------
  const bar = el(`
    <div id="tess-bar" role="region" aria-label="Now playing">
      <button class="tb-art" aria-label="Open full screen player"><img alt=""></button>
      <div class="tb-now">
        <div class="tb-meta">
          <div class="tb-title"><span></span></div>
          <div class="tb-sub tess-marquee"><span></span></div>
        </div>
        <button class="tb-heart" aria-label="Add to playlist">${I.unsaved}</button>
      </div>
      <div class="tb-ctl">
        <button class="tb-shuffle" aria-label="Shuffle">${I.shuffle}</button>
        <button class="tb-prev" aria-label="Previous">${I.prev}</button>
        <button class="tb-play" aria-label="Play or pause">${I.play}</button>
        <button class="tb-next" aria-label="Next">${I.next}</button>
        <button class="tb-repeat" aria-label="Repeat">${I.repeat}</button>
      </div>
      <div class="tb-tools">
        <span class="tb-quality"></span>
        <button class="tb-dj" aria-label="DJ: switch it up" title="DJ: switch it up" hidden></button>
        <button class="tb-lyrics" aria-label="Lyrics">${I.lyrics}</button>
        <button class="tb-queue" aria-label="Queue">${I.queue}</button>
        <button class="tb-devices" aria-label="Connect to a device">${I.devices}</button>
        <button class="tb-mini" aria-label="Open Miniplayer">${I.mini}</button>
        <div class="tb-vol">${I.volume}<input type="range" min="0" max="1" step="0.01" aria-label="Volume"></div>
        <button class="tb-more" aria-label="More controls" aria-haspopup="menu" aria-expanded="false" aria-controls="tess-more">${I.more}</button>
      </div>
      <div class="tb-prog"><i></i><b></b><span class="tb-time"></span></div>
    </div>`);

  const q = (root, s) => root.querySelector(s);
  // Spotify's save button, in its own bar. "Hide in this playlist" can stand beside it and skips the song, so only the
  // button Spotify marks as the save button is pressed, whatever it says. The whole-label match is for builds that do
  // not mark it: never match part of a label.
  const SAVE_LABEL = /^(add to (playlist|liked songs|your library|your episodes)|save to your library|remove from (liked songs|your library|your episodes))$/i;
  const saveButton = () => {
    const all = [...document.querySelectorAll('[data-testid="now-playing-widget-v2"] button, [data-testid="now-playing-widget"] button')];
    // "Add to queue" is also an "add-button", but it is never checked or unchecked
    return all.find((b) => b.matches('[data-testid="add-button"][aria-checked]'))
      || all.find((b) => SAVE_LABEL.test(b.getAttribute('aria-label') || ''));
  };
  const isSaved = () => {
    if (!item()) return false;
    const b = saveButton();
    if (!b) return !!safe(() => P.getHeart(), false);
    const checked = b.getAttribute('aria-checked');
    return checked ? checked === 'true' : /bright-accent/.test(b.className);
  };
  const toggleSave = () => { saveButton()?.click(); soon(() => hooks.syncState()); later(400, () => hooks.syncState()); };
  const afterSeek = () => soon(() => hooks.afterSeek?.());

  q(bar, '.tb-play').onclick = () => P.togglePlay();
  const previousSong = () => window.TessDJ?.step(-1) || P.back();
  const nextSong = () => window.TessDJ?.step(1) || P.next();
  q(bar, '.tb-prev').onclick = previousSong;
  q(bar, '.tb-next').onclick = nextSong;
  q(bar, '.tb-shuffle').onclick = () => { P.toggleShuffle(); soon(() => hooks.syncState()); later(150, () => hooks.syncState()); };
  q(bar, '.tb-repeat').onclick = () => { P.toggleRepeat(); soon(() => hooks.syncState()); later(150, () => hooks.syncState()); };
  q(bar, '.tb-heart').onclick = toggleSave;
  q(bar, '.tb-art').onclick = () => hooks.openNP('lyrics');
  q(bar, '.tb-lyrics').onclick = () => hooks.openNP('lyrics');
  // While the DJ plays, Spotify's own bar has a DJ button (no label, the DJ's icon) that asks the DJ to switch it up.
  // Tess shows its own copy of that button and clicks Spotify's, so it does exactly what Spotify's does.
  const stockDj = () => [...document.querySelectorAll('[data-testid="now-playing-bar"] button:not([aria-label]):not([data-testid])')]
    .find((b) => b.querySelector('svg') && !b.closest('[data-testid^="now-playing-widget"]'));
  q(bar, '.tb-dj').onclick = () => stockDj()?.click();
  q(bar, '.tb-queue').onclick = () => spotifyButton('[data-testid="control-button-queue"]')?.click();
  q(bar, '.tb-mini').onclick = () => hooks.openMini();
  q(bar, '.tb-more').onclick = (e) => earlyClicks.push(() => q(bar, '.tb-more').onclick(e));
  q(bar, '.tb-devices').onclick = () => spotifyButton('button[aria-label="Connect to a device"]')?.click();
  // the names are links, as in Spotify's bar; from the full-screen player the page would open unseen behind it
  listen(document, 'click', (e) => {
    const a = e.target instanceof Element && e.target.closest('#tess-bar .tb-meta a, #tess-np .tn-text a');
    if (!a) return;
    e.preventDefault();
    hooks.closeNP();
    Spicetify.Platform.History.push(a.getAttribute('href'));
  });
  // press or drag along the top edge of the bar; the time under the pointer shows above it, and the song jumps on release
  const prog = q(bar, '.tb-prog');
  let barScrub = null, lineWidth = 300; // where along the line the press is; how long the line was at the last pointer event
  const showTime = (e) => {
    // the one read of the page's layout, before anything is written
    const r = prog.getBoundingClientRect(), tip = q(bar, '.tb-time');
    lineWidth = r.width || 300;
    const f = Math.max(0, Math.min(1, (e.clientX - r.left) / lineWidth)), all = duration();
    tip.textContent = `${fmt(f * all)} of ${fmt(all)}`;
    tip.style.transform = `translate(${Math.round(f * lineWidth)}px) translateX(-50%)`;
    return f;
  };
  const placeLine = (f) => {
    q(bar, '.tb-prog i').style.transform = `scaleX(${f.toFixed(4)})`;
    q(bar, '.tb-prog b').style.transform = `translateX(${Math.round(f * lineWidth)}px)`;
  };
  let barSettle = 0;
  const settleBar = () => {
    prog.classList.add('settling');
    clearTimeout(barSettle);
    barSettle = later(420, () => prog.classList.remove('settling'));
  };
  prog.onpointerdown = (e) => {
    if (e.button !== 0 || !item()) return;
    try { prog.setPointerCapture(e.pointerId); } catch {}
    prog.classList.add('held');
    const f = showTime(e);
    hooks.cue?.(f - progress() / (duration() || 1), 450);
    placeLine(barScrub = f);
  };
  prog.onpointermove = (e) => {
    const f = showTime(e);
    if (barScrub === null) return;
    hooks.cue?.(f - barScrub);
    placeLine(barScrub = f);
  };
  prog.onpointerup = prog.onpointercancel = (e) => {
    if (barScrub === null) return;
    const f = barScrub;
    barScrub = null;
    prog.classList.remove('held');
    settleBar();
    if (e.type === 'pointerup') P.seek(Math.round(f * P.getDuration()));
    afterSeek();
  };
  // the filled part of a volume line, in the song's colour
  const fillVolume = (input) => input.style.setProperty('--tess-level', `${Math.round(input.value * 100)}%`);
  const barVol = q(bar, '.tb-vol input');
  barVol.oninput = () => { P.setVolume(Number(barVol.value)); fillVolume(barVol); };

  await boot;
  if (stale() || !hasGlobals()) return;
  html.classList.add('tess');
  onDispose(() => html.style.removeProperty('--tess-accent'));
  onDispose(() => html.classList.remove('tess', 'tess-artist', 'tess-discography', 'tess-hero-light', 'tess-playing',
    'tess-hidden', 'tess-np-open', 'tess-side-lyrics-off', 'tess-lib-wide', 'tess-lib-rail', 'tess-on-settings', 'tess-hero-past', 'tess-artist-portrait', 'tess-titled', 'tess-night'));
  applySettings();
  paintWindow();
  mount(ambient);
  mount(bar);
  // Populate the floating bar immediately with zero layout reads so it paints in the same frame as Spotify's bar (#200).
  bar.classList.add('tess-liquid');
  (() => {
    const m = meta();
    const art = artUrl();
    const title = item() ? m.title || item().name || '' : 'Nothing playing';
    bar.classList.toggle('empty', !item());
    const names = songNames(title);
    setArt(q(bar, '.tb-art img'), art);
    showNames(q(bar, '.tb-title span'), names.title);
    showNames(q(bar, '.tb-sub span'), names.sub);
    const playing = isPlaying();
    const playBtn = q(bar, '.tb-play');
    playBtn.dataset.v = playing ? I.pause : I.play;
    playBtn.innerHTML = playBtn.dataset.v;
    html.classList.toggle('tess-playing', playing);
    q(bar, '.tb-shuffle').classList.toggle('active', !!safe(() => P.getShuffle(), false));
    const repeat = safe(() => P.getRepeat(), 0);
    q(bar, '.tb-repeat').classList.toggle('active', repeat > 0);
    q(bar, '.tb-repeat').classList.toggle('one', repeat === 2);
    const saved = isSaved();
    const hb = q(bar, '.tb-heart');
    hb.classList.toggle('active', saved);
    hb.dataset.v = saved ? I.saved : I.unsaved;
    hb.innerHTML = hb.dataset.v;
    hb.setAttribute('aria-label', saved ? 'Saved — change where it is saved' : 'Add to playlist');
    barVol.value = safe(() => P.getVolume(), 0);
    const quality = document.querySelector('[data-testid="context-item-info-quality"]')?.textContent?.trim() || '';
    q(bar, '.tb-quality').textContent = quality;
    const sd = item() ? stockDj() : null;
    const djBtn = q(bar, '.tb-dj');
    djBtn.hidden = !sd;
    if (sd) {
      const svg = sd.querySelector('svg')?.outerHTML || '';
      djBtn.dataset.icon = svg;
      djBtn.innerHTML = svg;
      djBtn.style.setProperty('--dj', sd.style.backgroundColor || '');
    }
    const dur = duration() || 1;
    const f = Math.min(1, Math.max(0, progress() / dur));
    q(bar, '.tb-prog i').style.transform = `scaleX(${f.toFixed(4)})`;
    markContainers();
  })();
  // A zero-delay timer alone can run before Chrome paints. Post it from the frame, with a
  // backstop for a window minimised before that frame arrives.
  if (!document.hidden) await new Promise((resolve) => {
    const frame = requestAnimationFrame(() => { clearTimeout(timer); setTimeout(resolve, 0); });
    const timer = setTimeout(() => { cancelAnimationFrame(frame); resolve(); }, 120);
  });
  if (stale()) return;
  await initRest();
  return;

  async function initRest() {
  ensureSpicetifyAnchors();
  every(60000, paintWindow);
  safe(() => { if (Spicetify.Menu?.Item) addMenuItem(); });

  // ---------------- full-screen now playing ----------------
  // Distances are fractions of the record canvas. The bearing is (30,25) and the tip
  // (30,233) in a 60 × 250 viewBox. The same triangle works during a zoom or resize.
  const armMarkup = (id) => `
    <svg class="tn-arm" viewBox="0 0 60 250" role="slider" tabindex="0" aria-label="Seek with tonearm"
         aria-valuemin="0" aria-valuemax="100">
      <defs>
        <linearGradient id="${id}-steel">
          <stop stop-color="#303135"/><stop offset=".14" stop-color="#999a9d"/>
          <stop offset=".34" stop-color="#fafafa"/><stop offset=".54" stop-color="#b9bbbf"/>
          <stop offset=".74" stop-color="#66676a"/><stop offset=".88" stop-color="#404145"/><stop offset="1" stop-color="#a8a9ac"/>
        </linearGradient>
        <linearGradient id="${id}-joint" x2=".42" y2="1">
          <stop stop-color="#f8f8fa"/><stop offset=".31" stop-color="#9d9ea0"/>
          <stop offset=".54" stop-color="#404145"/><stop offset=".78" stop-color="#1b1b1e"/><stop offset="1" stop-color="#737478"/>
        </linearGradient>
        <g id="${id}-wand">
          <path d="M30 7V185Q30 192 26 198L22 205" stroke="#18181a" stroke-width="8" fill="none"/>
          <rect x="26.6" y="6" width="6.8" height="180" fill="url(#${id}-steel)"/>
          <path d="M30 184Q30 192 26 198L22 205" stroke="url(#${id}-steel)" stroke-width="6.8" fill="none"/>
          <rect x="16" y="1" width="28" height="15" rx="3" fill="url(#${id}-steel)" stroke="#141417"/>
          <path d="M17 5H43M17 8H43M17 11H43" stroke="#0007"/>
          <circle cx="30" cy="25" r="13" fill="url(#${id}-joint)" stroke="#18181a"/>
          <circle cx="30" cy="25" r="9" fill="#262629" stroke="#000"/>
          <circle cx="30" cy="25" r="5.6" fill="url(#${id}-steel)"/>
          <path d="M27 25H33" stroke="#38383b" stroke-width="1.5"/>
          <rect x="25.6" y="40" width="8.8" height="9" rx="1" fill="url(#${id}-steel)" stroke="#161619"/>
          <g transform="rotate(-16 30 233)">
            <path d="M30 226V233" stroke="#c4c5c8" stroke-width="1.5"/>
            <rect x="24" y="215" width="12" height="13" rx="1.5" fill="#98999c" stroke="#161619"/>
            <path d="M30 212L50 221H55" stroke="#bcbec0" stroke-width="2.4" fill="none" stroke-linecap="round"/>
            <path d="M27 201H33L39 212V224H21V212Z" fill="url(#${id}-joint)" stroke="#111"/>
            <path d="M28 202H32L37 212V222H23V212Z" fill="#232326"/>
            <path d="M28 207V214M32 207V214" stroke="#090909" stroke-width="2"/>
            <circle cx="26" cy="218" r="1.6" fill="#bebec0"/><circle cx="34" cy="218" r="1.6" fill="#bebec0"/>
          </g>
        </g>
      </defs>
      <circle cx="30" cy="25" r="19" fill="#101012" stroke="url(#${id}-joint)" stroke-width="3"/>
      <use class="tn-shade" href="#${id}-wand"/>
      <use class="tn-wand" href="#${id}-wand"/>
      <path d="M30 12V225" stroke="transparent" stroke-width="54"/>
    </svg>`;
  const np = mount(el(`
    <div id="tess-np" class="mode-lyrics" aria-hidden="true">
      <div class="tn-bg"><canvas class="tn-glow" width="0" height="0"></canvas></div>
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
          <div class="tn-flow"><div class="tn-track" aria-label="Queue: every song, in running order"></div><button class="tn-flow-now" hidden>Back to now</button></div>
          <div class="tn-disc"><div class="tn-body"><div class="tn-cover"><img alt=""><video muted loop playsinline></video></div><div class="tn-platter"><div class="tn-rotor"><img alt=""></div></div></div>${armMarkup('tn-full')}</div>
          <div class="tn-controls">
            <div class="tn-meta">
              <div class="tn-text"><h2></h2><p class="tess-marquee"><span></span></p></div>
              <button class="tn-round tn-heart" aria-label="Add to playlist">${I.unsaved}</button>
              <button class="tn-round tn-more" aria-label="Go to album">${I.more}</button>
            </div>
            <div class="tn-scrub"><i></i><b></b><div class="tn-ribbon"></div><span class="tn-peek"></span></div>
            <div class="tn-times"><span class="tn-cur">0:00</span><span class="tn-quality"></span><span class="tn-rem">-0:00</span></div>
            <div class="tn-btns">
              <button class="tn-shuffle tn-sm" aria-label="Shuffle">${I.shuffle}</button>
              <button class="tn-prev" aria-label="Previous">${I.prev}</button>
              <button class="tn-play" aria-label="Play or pause">${I.pause}</button>
              <button class="tn-next" aria-label="Next">${I.next}</button>
              <button class="tn-repeat tn-sm" aria-label="Repeat">${I.repeat}</button>
            </div>
          </div>
        </div>
        <div class="tn-lyrics"><div class="tn-lines"></div><div class="tn-note"></div>
        </div>
        <div class="tn-sync" aria-label="Lyrics timing"><button data-d="-0.5" aria-label="Lyrics earlier">−</button><button class="tn-sync-now" aria-label="Lyrics follow the song">In sync</button><button data-d="0.5" aria-label="Lyrics later">+</button></div>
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
  // Capture what is on screen *before* cancelling the last move. Changing
  // modes halfway through a move starts at that exact position. No snapshots
  // cover the controls, and only the two endpoints require layout.
  const controls = q(np, '.tn-controls'), npBody = q(np, '.tn-body');
  const travel = { duration: 520, easing: 'cubic-bezier(.22,.8,.24,1)' };
  const moves = new Map();
  let origin, openingFrame = 0, flowSleep = 0;
  function cancelMove(node) {
    moves.get(node)?.cancel();
    moves.delete(node);
  }
  const discRect = () => (moves.has(npBody) ? npBody : npDisc).getBoundingClientRect();
  function travelTo(node, from, destination) {
    if (!from?.width || reduced.matches) return;
    cancelMove(node);
    // Keep parent and child FLIP moves mutually exclusive so scaling .tn-disc never multiplies an in-flight .tn-body translate.
    if (node === npDisc) cancelMove(npBody);
    else if (node === npBody) cancelMove(npDisc);
    const box = node.getBoundingClientRect();
    if (!box.width) return;
    const still = !destination && ['left', 'top', 'width', 'height'].every(k => Math.abs(from[k] - box[k]) < .5);
    if (still) return;
    const relative = r => {
      const dx = r.left - box.left + (r.width - box.width) / 2;
      const dy = r.top - box.top + (r.height - box.height) / 2;
      return `translate(${dx}px,${dy}px) scale(${r.width / box.width},${r.height / box.height})`;
    };
    const animation = node.animate([{ transform: relative(from) }, { transform: relative(destination || box) }], travel);
    moves.set(node, animation);
    animation.onfinish = () => { if (moves.get(node) === animation) moves.delete(node); };
  }
  function changeStage(change) {
    if (!npOpen || openingFrame || reduced.matches) {
      change();
      if (npOpen && glow.width) setBackdrop(npArt, false);
      return;
    }
    const media = discRect(), buttons = controls.getBoundingClientRect();
    change();
    travelTo(npDisc, media);
    travelTo(controls, buttons);
    if (glow.width) setBackdrop(npArt, true);
  }
  let npReturn = null; // the bar control to give the focus back to
  function openNP(mode, source = q(bar, '.tb-art')) {
    if (stale()) return;
    clearTimeout(npSleep);
    cancelAnimationFrame(openingFrame);
    const asleep = np.classList.contains('asleep');
    origin = source;
    // The record flies in from the bar and lands beside the arm, which never leaves the deck. Reopening
    // halfway through closing turns the whole deck round instead, from exactly where it had got to.
    const flying = asleep ? npBody : npDisc;
    const from = asleep ? origin.getBoundingClientRect() : discRect(), buttons = !asleep && controls.getBoundingClientRect();
    npOpen = true;
    html.classList.add('tess-np-open');
    ambientSuppressed = true;
    stopAmbient();
    np.classList.remove('asleep');
    np.classList.toggle('landing', asleep);
    np.classList.remove('nowhere', 'cover-home');
    np.classList.add('open');
    np.setAttribute('aria-hidden', 'false');
    openingFrame = requestAnimationFrame(() => {
      openingFrame = 0;
      if (!npOpen || stale()) return;
      travelTo(flying, from);
      if (buttons) travelTo(controls, buttons);
      setBackdrop(npArt, false);
      syncProgress();
      runClock();
      if (asleep) later(300, () => np.classList.remove('landing'));
    });
    if (asleep) views[0].place = true;
    setMode(mode || 'lyrics');
    if (asleep) fitMarqueeBox(q(np, '.tn-text p')); // before the first frame, so a long line never starts cut short
    // Opened from the keyboard, the focus would stay on the bar behind the player: it comes along, to Play.
    const held = document.activeElement;
    const inMore = !!held?.closest?.('#tess-more');
    if (inMore || bar.contains(held)) { npReturn = inMore ? q(bar, '.tb-more') : held; q(np, '.tn-play').focus({ preventScroll: true }); }
  }
  function closeNP() {
    if (!npOpen) return;
    clearTimeout(flowSleep);
    cancelAnimationFrame(openingFrame);
    openingFrame = 0;
    npArm.cancelDrag();
    levelCover();
    const target = (origin?.isConnected ? origin : q(bar, '.tb-art')).getBoundingClientRect();
    let from = discRect();
    if (flowShown()) {
      const now = cards[playingIndex];
      const shown = !!now && visibleCards.has(now) && Math.abs(playingIndex - focusIndex) < 1;
      if (shown) from = now.getBoundingClientRect();
      np.classList.toggle('cover-home', shown);
      np.classList.toggle('nowhere', !shown);
    } else np.classList.toggle('nowhere', !target.width);
    if (target.width) travelTo(npDisc, from, target);
    else cancelMove(npBody);
    npOpen = false;
    // and it goes back where it was
    if (np.contains(document.activeElement)) {
      if (npReturn?.isConnected && !npReturn.hidden) npReturn.focus({ preventScroll: true });
      else document.activeElement.blur();
    }
    npReturn = null;
    html.classList.remove('tess-np-open');
    ambientSuppressed = false;
    runClock();
    views.forEach(stopFill);
    // the side card takes the words back, also while paused, when no clock tick would
    soon(() => updateLyrics(progress()));
    refreshRecords();
    np.classList.remove('open');
    syncFilms();
    np.setAttribute('aria-hidden', 'true');
    clearTimeout(npSleep);
    npSleep = later(600, () => {
      if (npOpen) return;
      np.classList.add('asleep');
      npArm.park();
      endSwap();
      clearFlow();
      fade?.cancel();
      fade = null;
      previousGlow.hidden = true;
      previousGlow.width = previousGlow.height = 0;
      glow.width = glow.height = 0;
      paintedArt = undefined;
    });
  }
  onDispose(() => { cancelAnimationFrame(openingFrame); clearTimeout(flowSleep); });
  np.classList.add('asleep');
  const filmShows = () => np.classList.contains('has-canvas') && !np.classList.contains('mode-queue');
  // Under the queue the lyrics are out of the page at once and stop following the song. A still copy of them fades
  // behind the covers as they arrive, and hands its place back if you change your mind halfway.
  const words = q(np, '.tn-lyrics');
  let leaving = null;
  const pose = (node) => { const { opacity, transform } = getComputedStyle(node); return { opacity, transform }; };
  function wordsLeave() {
    if (!npOpen || reduced.matches || !words.checkVisibility()) return;
    const from = pose(words);
    if (from.opacity < .02) return;
    leaving?.remove();
    const copy = leaving = words.cloneNode(true);
    copy.className = 'tn-words-leaving';
    copy.inert = true;
    words.after(copy);
    copy.animate([from, { opacity: 0, transform: 'translateX(28px)' }], { duration: 460, easing: 'ease-out' }).onfinish = () => {
      copy.remove();
      if (leaving === copy) leaving = null;
    };
  }
  function wordsReturn() {
    if (!leaving) return;
    if (words.checkVisibility()) words.animate([pose(leaving), {}], { duration: 460, easing: 'ease-out' });
    leaving.remove();
    leaving = null;
  }
  function setMode(m) {
    clearTimeout(flowSleep);
    const queue = m === 'queue';
    if (!queue && cards.length) flowSleep = later(550, clearFlow);
    const old = npOpen && !openingFrame && queue && !reduced.matches && discRect();
    // The row hangs off the player's column. While that column moves away, the covers fade where they are; and in the
    // Artwork look the playing cover is not swapped for its double, it simply goes on as the big one.
    const parting = npOpen && !queue && np.classList.contains('mode-queue') && cards.length;
    const row = parting && flowBox.getBoundingClientRect();
    np.classList.toggle('cover-back', !!parting && playingIndex === focusIndex && npLook() === 'cover');
    flowBox.style.translate = '';
    if (queue) wordsLeave();
    if (m === 'lyrics' && !words.checkVisibility()) views[0].place = true;
    changeStage(() => {
      np.classList.remove('mode-lyrics', 'mode-queue', 'mode-none');
      np.classList.add('mode-' + m);
      q(np, '.tn-lyr').classList.toggle('on', m === 'lyrics');
      q(np, '.tn-q').classList.toggle('on', queue);
      if (queue) {
        npArm.cancelDrag();
        q(np, '.tn-cover video').pause();
        openFlow();
      }
      syncFilms();
    });
    if (row) {
      const moved = flowBox.getBoundingClientRect();
      flowBox.style.translate = `${row.left - moved.left}px ${row.top - moved.top}px`;
    }
    if (m === 'lyrics') wordsReturn();
    if (old) travelTo(nowCard() || cards[0] || npDisc, old);
    refreshRecords();
    lastLine = -2;
    if (!openingFrame) syncProgress();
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
    if (look !== 'vinyl') { npArm?.cancelDrag(); sideArm?.cancelDrag(); }
    document.querySelector('.tess-cover-wrap')?.classList.toggle('vinyl', look === 'vinyl');
    document.querySelectorAll('.tn-look button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.look === look)));
    if (npArm) { npArm.place(progress()); refreshRecords(); }
    placeSideArm();
  };
  const setNpLook = (look, inPanel = false) => {
    settings.npStyle = look === 'vinyl' ? 'vinyl' : 'cover';
    if (look !== 'vinyl') settings.coverVideo = look === 'canvas';
    // pressing Video on the panel's own cover means a video there, whatever Settings had it at
    if (inPanel && look === 'canvas') settings.panelVideo = true;
    saveSettings();
    levelCover();
    if (look !== 'vinyl') leaveSwap();
    else if (swap.length === 1) endSwap();
    changeStage(applyNpStyle);
    syncTrack();
  };
  const bindLookButtons = (root) => root.querySelectorAll('.tn-look button').forEach((b) => { b.onclick = () => setNpLook(b.dataset.look, root !== np); });
  bindLookButtons(np);
  applyNpStyle();

  // Vinyl tonearm: its angle is the track position (outer groove at the start, inner groove at the end), it rests
  // off the record while paused, and you can pick it up: drop it on the record to play from that spot, or lift it
  // off to pause. The same arm works on the full-screen record and the small one in the Now Playing panel.
  function createArm(disc, armEl, isVinyl, rest = -2) {
    // Solve the pivot–centre–stylus triangle both ways. Matching the renderer's
    // radii keeps the tip on the groove even at the last second of a song.
    const outer = .455 * .956, inner = .455 * .399;
    const bearing = Math.hypot(.4, .4), length = 208 * .003, deg = 180 / Math.PI;
    const angleAt = r => 45 - deg * Math.acos((bearing ** 2 + length ** 2 - r ** 2) / (2 * bearing * length));
    const radiusAt = a => Math.sqrt(bearing ** 2 + length ** 2 - 2 * bearing * length * Math.cos((45 - a) / deg));
    const start = angleAt(outer), end = angleAt(inner);
    const clamp = f => Math.max(0, Math.min(1, f));
    let drag = null, angle = rest, settled = 0;
    function turn(a) {
      // A long swing gets its time. The clock's next small step must not cut it short.
      if (!drag && Math.abs(angle - a) > 1) settled = performance.now() + 760;
      armEl.classList.toggle('parking', !drag && performance.now() < settled);
      angle = a;
      armEl.style.transform = `rotate(${a}deg)`;
    }
    // A small record that has stopped turning keeps its arm still too, so nothing is drawn at rest. A seek or a
    // cancelled drag always puts the arm back on the song (now).
    function place(ms, now = false) {
      if (drag || !isVinyl()) return;
      const f = clamp(ms / (duration() || 1));
      const next = isPlaying() ? angleAt(outer - (outer - inner) * f) : rest;
      if (!now && angle !== rest && next !== rest) {
        if (disc !== npDisc && !disc.classList.contains('turning')) return;
        if (Math.abs(next - angle) < 1 && performance.now() < settled) return;
      }
      if (angle !== next || !armEl.style.transform) turn(next);
      const value = String(Math.round(f * 100));
      if (armEl.getAttribute('aria-valuenow') !== value) armEl.setAttribute('aria-valuenow', value);
    }
    const pointerAngle = e => {
      const r = disc.getBoundingClientRect();
      return Math.atan2(r.left + .9 * r.width - e.clientX, e.clientY - r.top - .1 * r.height) * deg;
    };
    function letGo() {
      const id = drag.pointerId;
      drag = null;
      armEl.classList.remove('held');
      if (armEl.hasPointerCapture?.(id)) armEl.releasePointerCapture(id);
    }
    function cancelDrag() {
      if (!drag) return;
      letGo();
      place(progress(), true);
    }
    // Take hold of the arm where it is on screen, part way through a swing or a change of record included.
    function grasp() {
      const m = new DOMMatrixReadOnly(getComputedStyle(armEl).transform);
      for (const a of armEl.getAnimations()) if (!a.transitionProperty) a.cancel();
      settled = 0;
      if (!m.isIdentity) turn(Math.max(rest, Math.min(end, Math.atan2(m.b, m.a) * deg)));
    }
    armEl.addEventListener('pointerdown', e => {
      if (drag || e.button !== 0 || !isVinyl()) return;
      e.stopPropagation();
      e.preventDefault();
      grasp();
      try { armEl.setPointerCapture(e.pointerId); } catch {}
      drag = { pointerId: e.pointerId, offset: angle - pointerAngle(e) };
      armEl.classList.add('held');
    });
    armEl.addEventListener('pointermove', e => {
      if (drag?.pointerId !== e.pointerId) return;
      const a = pointerAngle(e) + drag.offset;
      // Crossing the top of the bearing mustn't jump straight to the last groove.
      turn(Math.max(rest, Math.min(end, a + 360 * Math.round((angle - a) / 360))));
    });
    armEl.addEventListener('pointerup', e => {
      if (drag?.pointerId !== e.pointerId) return;
      letGo();
      if (angle < start - 1) {
        if (isPlaying()) P.pause();
        place(progress(), true);
        return;
      }
      const f = clamp((outer - radiusAt(angle)) / (outer - inner));
      P.seek(Math.round(f * duration()));
      if (!isPlaying()) P.play();
      afterSeek();
    });
    armEl.addEventListener('keydown', e => {
      const delta = { ArrowLeft: -5000, ArrowDown: -5000, ArrowRight: 5000, ArrowUp: 5000, Home: -Infinity, End: Infinity }[e.key];
      if (delta == null) return;
      e.preventDefault();
      e.stopPropagation();
      P.seek(Math.max(0, Math.min(duration(), progress() + delta)));
      afterSeek();
    });
    for (const event of ['pointercancel', 'lostpointercapture']) armEl.addEventListener(event, e => {
      if (drag?.pointerId === e.pointerId) cancelDrag();
    });
    listen(window, 'blur', cancelDrag);
    listen(document, 'visibilitychange', () => { if (document.hidden) cancelDrag(); });
    onDispose(cancelDrag);
    // Back on its post while nobody is looking, ready to swing over when the player opens.
    const park = () => { if (!drag) { turn(rest); settled = 0; armEl.classList.remove('parking'); } };
    return { place, cancelDrag, park };
  }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const decks = [];
  let spinUntil = 0, spinRest = 0, spinSong, wasPlaying = false;
  function refreshRecords() {
    const playing = isPlaying(), song = item()?.uri;
    if (playing && (!wasPlaying || song !== spinSong)) {
      spinUntil = performance.now() + 12000;
      clearTimeout(spinRest);
      spinRest = later(12000, refreshRecords);
    }
    wasPlaying = playing;
    spinSong = song;
    for (const deck of decks) deck.update();
  }
  onDispose(() => clearTimeout(spinRest));
  const cueRecords = (moved, ms = 0) => { for (const deck of decks) deck.cue(moved * 1080, ms); };
  listen(document, 'visibilitychange', refreshRecords);
  listen(reduced, 'change', refreshRecords);

  function createRecord(disc, rotor, enabled, full = false) {
    // In a head-on view of black vinyl the highlights and concentric grooves
    // are fixed in the room. Only the spiral and paper turn. Composite that
    // centre from one real draw instead of rerunning a full Retina shader at 60 Hz.
    const face = el('<div class="tn-wax" aria-hidden="true"></div>');
    const spiral = el('<canvas class="tn-runout" width="0" height="0" aria-hidden="true"></canvas>');
    const pin = el('<i class="tn-pin" aria-hidden="true"></i>');
    // the room's light on the grooves stays put and only rocks as a slightly warped record would; dust turns with it
    const sheen = el('<i class="tn-sheen" aria-hidden="true"></i>');
    const dust = el('<i class="tn-dust" aria-hidden="true"></i>');
    disc.prepend(face);
    disc.append(sheen, pin);
    rotor.prepend(dust, spiral);
    const spins = () => disc.getAnimations({ subtree: true }).filter((a) => a.animationName === 'tn-spin' || a.animationName === 'tn-sheen');
    let cueFrame = 0;
    // Dragging the song along turns the record under the hand; a jump spins it there and lets it settle.
    function cue(degrees, ms) {
      if (reduced.matches || !enabled() || !visible || document.hidden || full !== npOpen) return;
      const turns = spins();
      cancelAnimationFrame(cueFrame);
      cueFrame = 0;
      if (!turns.length || !degrees) return;
      const add = (deg) => {
        for (const a of turns) {
          const period = a.effect.getTiming().duration;
          let at = (a.currentTime || 0) + (deg / 360) * period;
          while (at < 0) at += period;
          a.currentTime = at;
        }
      };
      if (!ms) { add(degrees); return; }
      let start = 0, done = 0;
      const step = (now) => {
        start ||= now;
        const f = Math.min(1, (now - start) / ms), part = 1 - (1 - f) ** 3;
        add(degrees * (part - done));
        done = part;
        cueFrame = f < 1 ? requestAnimationFrame(step) : 0;
      };
      cueFrame = requestAnimationFrame(step);
    }
    let size = 0, pixels = 0, visible = false, hovered = false, record = null, releaseTimer = 0;
    let resizeTimer = 0;
    let rate = 0, target = 0, ramp = 0;
    function motor(on, stop) {
      const next = on ? 1 : 0;
      if (target === next && (!stop || !rate && !ramp)) return;
      cancelAnimationFrame(ramp);
      ramp = 0;
      target = next;
      if (!stop && on) disc.classList.add('turning');
      const turns = stop ? [] : spins();
      if (!turns.length) {
        rate = 0;
        disc.classList.remove('turning');
        return;
      }
      disc.classList.add('turning');
      // A platter has weight: the motor pulls it up to speed, and switched off it runs down and stops.
      const from = rate, start = performance.now(), time = on ? 900 : 1100;
      // Set initial rate synchronously from rest so a newly attached CSS animation doesn't report
      // playbackRate === 1 before the first frame commits updatePlaybackRate(0).
      if (from === 0) for (const a of turns) a.playbackRate = 0;
      const accelerate = now => {
        const f = Math.max(0, Math.min(1, (now - start) / time));
        rate = from + (target - from) * (on ? 1 - (1 - f) ** 3 : 1 - (1 - f) ** 2);
        for (const a of turns) a.updatePlaybackRate(rate);
        if (f < 1) ramp = requestAnimationFrame(accelerate);
        else { ramp = 0; if (!on) disc.classList.remove('turning'); }
      };
      accelerate(start);
    }
    function release() {
      clearTimeout(resizeTimer);
      resizeTimer = 0;
      record?.dispose();
      record = null;
      pixels = 0;
      face.replaceChildren();
      spiral.width = spiral.height = 0;
      disc.classList.remove('pressed');
    }
    function update() {
      const active = enabled() && size > 0 && visible;
      const showing = active && !document.hidden && full === npOpen;
      const turn = showing && !reduced.matches && wasPlaying && (full || hovered || performance.now() < spinUntil);
      motor(turn, !showing || reduced.matches);
      if (!active) {
        if (record && !releaseTimer) releaseTimer = later(600, () => { releaseTimer = 0; release(); });
        return;
      }
      clearTimeout(releaseTimer);
      releaseTimer = 0;
      const dpr = devicePixelRatio;
      if (!showing || resizeTimer || pixels === Math.round(size * dpr) || !window.TessRecord3D) return;
      pixels = Math.round(size * dpr);
      record?.dispose();
      // Keep the last good face until its replacement has actually drawn.
      const sheet = document.createElement('canvas');
      face.append(sheet);
      while (face.childElementCount > 2) face.children[1].remove();
      record = window.TessRecord3D.create(sheet, { kind: 'vinyl', size, dpr, onDraw() {
        if (sheet.previousElementSibling) sheet.previousElementSibling.remove();
        const n = Math.round(sheet.width * .346);
        spiral.width = spiral.height = n;
        const inset = (sheet.width - n) / 2;
        spiral.getContext('2d').drawImage(sheet, inset, inset, n, n, 0, 0, n, n);
        disc.classList.add('pressed');
      } });
    }
    const resize = new ResizeObserver(([e]) => {
      // The wax already fills the platter. On Windows, keep it spinning through a drag
      // and redraw the grooves once at the final resolution. Rebuilding can restart the GPU worker.
      if (window.__tessWin && record && size !== e.contentRect.width) {
        clearTimeout(resizeTimer);
        resizeTimer = later(120, () => { resizeTimer = 0; update(); });
      }
      size = e.contentRect.width;
      update();
    });
    // A busy page hands over "hidden" and "visible" in one batch, oldest first: only the last one is still true.
    // Use this window's document for visibility throughout Tess. With the implicit viewport Chrome
    // kept disconnected observers and their entire old player alive after live updates (#334).
    const seen = new IntersectionObserver((news) => { visible = news.at(-1).isIntersecting; update(); }, { root: document });
    resize.observe(disc);
    seen.observe(disc);
    if (!full) {
      disc.addEventListener('pointerenter', () => { hovered = true; update(); placeSideArm(); });
      disc.addEventListener('pointerleave', () => { hovered = false; update(); });
    }
    decks.push({ update, cue });
    listen(window, 'resize', update);
    onDispose(() => {
      cancelAnimationFrame(ramp);
      cancelAnimationFrame(cueFrame);
      sheen.remove();
      dust.remove();
      clearTimeout(releaseTimer);
      resize.disconnect();
      seen.disconnect();
      release();
    });
  }
  const npDisc = q(np, '.tn-disc');
  const npVinyl = () => npOpen && np.classList.contains('vinyl') && !np.classList.contains('mode-queue');
  npArm = createArm(npDisc, q(npDisc, '.tn-arm'), npVinyl, -6);
  const platter = q(npDisc, '.tn-platter'), jacket = q(npDisc, '.tn-cover');
  createRecord(platter, q(platter, '.tn-rotor'), npVinyl, true);
  // Keep the old paper on the platter until it has lifted clear. Both labels
  // share the motor, so a skip in either direction preserves angular velocity.
  const label = q(platter, 'img');
  let swap = [];
  function endSwap() {
    for (const a of swap) a.cancel();
    swap = [];
    q(platter, '.tn-old-label')?.remove();
  }
  // Another look, part way through a change of record: the one in the air fades from where it is.
  function leaveSwap() {
    if (!swap.length) return;
    const { transform, opacity } = getComputedStyle(platter);
    endSwap();
    swap = [platter.animate([{ transform, opacity }, { transform, opacity: 0 }], { duration: 480, easing: 'ease-out' })];
    swap[0].onfinish = endSwap;
  }
  function changeRecord(art, uri) {
    if (uri === label.dataset.song && label.getAttribute('src') === (art || null)) return;
    const replace = label.dataset.song && label.dataset.song !== uri && npVinyl() && !document.hidden && !reduced.matches;
    label.dataset.song = uri || '';
    if (!replace) endSwap();
    else {
      npArm.cancelDrag();
      const arm = q(npDisc, '.tn-arm');
      const level = 'perspective(1200px) translateX(0) rotateY(0deg) scale(1)', off = 'rotate(-6deg)';
      // Skipping again halfway carries on from the record and arm on screen, with the paper that is showing.
      const again = swap.length > 1 && swap[1].playState === 'running', seen = getComputedStyle(platter);
      const from = again ? { transform: seen.transform === 'none' ? level : seen.transform, opacity: seen.opacity } : { transform: level, opacity: 1 };
      const armFrom = getComputedStyle(arm).transform;
      const old = q(platter, '.tn-old-label');
      const last = again && old && getComputedStyle(old).opacity === '1' ? old.cloneNode() : label.cloneNode();
      endSwap();
      last.className = 'tn-old-label';
      label.after(last);
      const timing = { duration: 580, easing: 'linear' };
      const ease = 'cubic-bezier(.27,.1,.28,1)';
      swap = [
        last.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, easing: 'steps(1, end)', duration: 280, fill: 'forwards' }),
        platter.animate([
          { ...from, offset: 0, easing: again ? ease : 'linear' },
          ...(again ? [] : [{ ...from, offset: .16, easing: ease }]),
          { transform: 'perspective(1200px) translateX(-14%) rotateY(15deg) scale(.93)', opacity: 0, offset: .48 },
          { transform: 'perspective(1200px) translateX(12%) rotateY(-12deg) scale(.94)', opacity: 0, offset: .49, easing: ease },
          { transform: level, opacity: 1, offset: .87 },
          { transform: level, opacity: 1, offset: 1 },
        ], timing),
        arm.animate([
          { transform: armFrom === 'none' ? off : armFrom, easing: ease },
          { transform: off, offset: .23 },
          { transform: off, offset: .67, easing: ease },
          { offset: 1 },
        ], timing),
      ];
      swap[1].onfinish = endSwap;
    }
    setArt(label, art);
  }
  onDispose(endSwap);

  let tiltFrame = 0;
  npDisc.addEventListener('pointermove', e => {
    if (reduced.matches || npLook() !== 'cover' || tiltFrame || e.pointerType === 'touch') return;
    tiltFrame = requestAnimationFrame(() => {
      tiltFrame = 0;
      if (!npOpen || stale() || npLook() !== 'cover') return;
      const r = npDisc.getBoundingClientRect();
      if (!r.width) return;
      const x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
      jacket.style.transform = `perspective(1400px) rotateX(${-y * 7}deg) rotateY(${x * 7}deg)`;
    });
  });
  function levelCover() {
    cancelAnimationFrame(tiltFrame);
    tiltFrame = 0;
    jacket.style.transform = '';
  }
  npDisc.addEventListener('pointerleave', levelCover);
  onDispose(levelCover);
  function placeSideArm(now) {
    if (sideArm && coverWrap.isConnected) sideArm.place(progress(), now);
  }

  // ---------------- the queue: every song, in running order (#173) ----------------
  // The lists Spotify itself counts as the DJ, the ones it shows "The DJ doesn't have a queue" for.
  const DJ_LISTS = ['37i9dQZF1EYkqdzj48dyYq', '37i9dQZF1EYkqdzj8OSOas', '37i9dQZF1EYkqdzjdvy3mw', '37i9dQZF1EYkqdzjicdiyA', '37i9dQZF1EYkqdzjmSSxKE', '37i9dQZF1EYkqdzjrzxMWI'].map((id) => 'spotify:playlist:' + id);
  const isDj = (context) => !!context && (DJ_LISTS.includes(context.uri) || context.metadata?.lexicon_set_type === 'your_dj');
  // Spotify's list also holds markers that are not songs, and the DJ's spoken links.
  const isSong = (t) => /^spotify:(track|episode|local):/.test(t?.uri || '') && t.metadata?.is_narration !== 'true';
  // The one place the running order is read. Spotify 1.3.14 has no Spicetify.Queue, so the player itself is asked:
  // what has played from its state, what is coming from its queue (songs added by hand play first).
  function queueNow() {
    const set = window.TessDJ?.view();
    if (set) return set;
    const api = safe(() => Spicetify.Platform.PlayerAPI);
    const st = safe(() => api.getState()) || {};
    const { current, queued, nextUp } = window.TessLink.queue.snapshot();
    return { context: st.context || P.data?.context, current: current || st.item || item(),
      played: Array.isArray(st.previousItems) ? st.previousItems.filter(isSong) : [], coming: [...queued, ...nextUp].filter(isSong) };
  }

  // Spotify only hands over the last few songs played, so going back along the row ran out while going forward did
  // not. The rest comes from two places: the list being played (when it is in its own order), and every window of
  // played songs seen so far, joined where they overlap.
  const idOf = (t) => t?.uid || t?.uri;
  // Keep only the handful of fields renderFlow reads so long playlists don't retain megabytes of raw Spotify objects.
  const slimSong = (t) => {
    const cover = t.images?.[0]?.url || t.album?.images?.[0]?.url || t.metadata?.image_url || '';
    return {
      uid: t.uid,
      uri: t.uri,
      name: t.name || t.metadata?.title || '',
      artists: (t.artists || []).map((a) => ({ name: a.name })),
      images: cover ? [{ url: cover }] : [],
      provider: t.provider,
    };
  };
  let trail = { context: '', songs: [] };
  let source = { uri: '', songs: null };
  async function sourceSongs(asked) {
    const { uri } = asked;
    const [, kind, id] = uri.split(':');
    const link = window.TessLink;
    if (/:playlist:/.test(uri)) {
      const api = Spicetify.Platform.PlaylistAPI;
      const songs = [];
      for (let off = 0; off < 10000; off += 500) {
        const r = await within(8000, api.getContents(uri, { limit: 500, offset: off }));
        if (stale() || source !== asked) return [];
        const chunk = r?.items || [];
        for (const t of chunk) if (isSong(t)) songs.push(slimSong(t));
        if (chunk.length < 500) break;
      }
      return songs;
    }
    if (/collection(:tracks)?$/.test(uri)) {
      const songs = [];
      for (let off = 0; off < 10000; off += 500) {
        const r = await within(8000, Spicetify.Platform.LibraryAPI.getTracks({ limit: 500, offset: off }));
        if (stale() || source !== asked) return [];
        const chunk = r?.items || [];
        for (const t of chunk) if (isSong(t)) songs.push(slimSong(t));
        if (chunk.length < 500) break;
      }
      return songs;
    }
    if (kind === 'album' && id && link?.graphql.has('queryAlbumTracks')) {
      const r = await link.graphql.request('queryAlbumTracks', { uri, offset: 0, limit: 500 });
      const cover = artUrl();
      return (r?.data?.albumUnion?.tracksV2 || r?.data?.albumUnion?.tracks)?.items?.map((x) => ({ uid: x.uid, uri: x.track?.uri, name: x.track?.name,
        artists: (x.track?.artists?.items || []).map((a) => ({ name: a.profile?.name })), images: [{ url: cover }] })).filter((t) => t.uri) || [];
    }
    return [];
  }
  function earlierSongs(context, played, current) {
    const uri = context?.uri || '';
    const first = played[0] || current;
    if (!uri || !first || isDj(context)) return [];
    if (trail.context !== uri) trail = { context: uri, songs: [] };
    const overlap = trail.songs.findIndex((t) => idOf(t) === idOf(first));
    const nextTrail = [...(overlap > 0 ? trail.songs.slice(0, overlap) : []), ...played.map(slimSong), ...(current ? [slimSong(current)] : [])];
    trail.songs = nextTrail.length > 500 ? nextTrail.slice(-500) : nextTrail;
    const remembered = trail.songs.slice(0, Math.max(0, overlap));
    if (safe(() => P.getShuffle(), false)) return remembered;
    if (source.uri !== uri) {
      const asked = source = { uri, songs: null };
      sourceSongs(asked).then((songs) => {
        if (stale() || source !== asked) return;
        asked.songs = songs;
        renderFlow();
      }).catch(() => {});
    }
    const list = source.songs || [];
    const same = (a, b) => (a.uid && b.uid && a.uid === b.uid) || a.uri === b.uri;
    let at = first.uid ? list.findIndex((t) => t.uid === first.uid) : -1;
    if (at < 0) at = list.findIndex((t) => same(t, first));
    // a list shown in another order than it plays in would put the wrong songs there
    const then = played[0] ? played[1] || current : null;
    if (at < 0 || (then && list[at + 1] && !same(list[at + 1], then))) return remembered;
    return list.slice(Math.max(0, at - 1000), at);
  }

  const flowBox = q(np, '.tn-flow'), track = q(flowBox, '.tn-track'), backNow = q(flowBox, '.tn-flow-now');
  const flowShown = () => npOpen && np.classList.contains('mode-queue');
  let flowSig = '', flowFrame = 0;
  const nowCard = () => track.querySelector('.tn-card[data-when="now"]');
  const centreOf = (node) => node.offsetLeft + node.offsetWidth / 2;
  const viewCentre = () => track.scrollLeft + track.clientWidth / 2;
  const centreOn = (node, behavior = 'auto') => { if (node) track.scrollTo({ left: centreOf(node) - track.clientWidth / 2, behavior: reduced.matches ? 'instant' : behavior }); };
  // Measuring across the whole row prevents fractional-pixel rounding from accumulating over a long queue.
  const cardPitch = (cards) => cards.length > 1
    ? (cards.at(-1).offsetLeft - cards[0].offsetLeft) / (cards.length - 1) : cards[0]?.offsetWidth || 1;

  function playFromQueue(t, when, context) {
    if (when === 'now') { if (!isPlaying()) P.play(); return; }
    if (t.djPlay) return t.djPlay();
    const api = safe(() => Spicetify.Platform.PlayerAPI);
    // The player can only skip forward to a given song. A song already played starts its list again from there; one
    // that was never part of the list (added by hand, or by Autoplay) plays on its own.
    const restart = () => (api?.play && context?.uri && t.uid && !isDj(context) && !['queue', 'autoplay'].includes(t.provider)
      ? api.play({ uri: context.uri }, {}, { skipTo: { uri: t.uri, uid: t.uid } })
      : P.playUri(t.uri));
    const go = when === 'coming' && api?.skipTo ? () => api.skipTo(t) : restart;
    Promise.resolve().then(go).catch(() => P.playUri(t.uri)).catch(() => {});
  }

  // One camera for the row. Move the origin from each card's centre to the
  // window centre before projecting. The native scroller still owns momentum,
  // accessibility and hit testing, even part way through a turn.
  let cards = [], focusIndex = 0, playingIndex = -1;
  let visibleCards = new Set(), entry = [];
  // Cache track geometry so scrolling never forces synchronous layout reads (offsetWidth/offsetLeft/clientWidth).
  let flowGeom = null, focusCard = null, lastFlowPos = NaN, flowDir = 1, flowGen = 0;
  const FLOW_PREFETCH_MAX = 4, FLOW_AHEAD = 14, FLOW_BEHIND = 4, FLOW_EVICT_DIST = 54;
  const flowPrefetching = new Set();
  const flowDecoded = new WeakSet();
  const flowResize = new ResizeObserver(() => { flowGeom = null; });
  flowResize.observe(track);
  onDispose(() => flowResize.disconnect());
  function readFlowGeom() {
    if (flowGeom) return flowGeom;
    if (!cards.length) return null;
    const size = cards[0].offsetWidth, pitch = cardPitch(cards), first = centreOf(cards[0]), width = track.clientWidth;
    if (!size || !pitch || !width) return null;
    return (flowGeom = { size, pitch, first, width });
  }
  function loadCardImg(c, priority) {
    const img = c.firstElementChild;
    const src = img?.dataset.src;
    if (!src) return false;
    if ('fetchPriority' in img && img.fetchPriority !== priority) img.fetchPriority = priority;
    if (img.getAttribute('src') !== src) {
      img.src = src;
      if (typeof img.decode === 'function') img.decode().then(() => flowDecoded.add(img), () => {});
      return true;
    }
    if (!flowDecoded.has(img) && typeof img.decode === 'function' && !img.complete) {
      img.decode().then(() => flowDecoded.add(img), () => {});
    }
    return false;
  }
  function pumpFlowPrefetch() {
    if (!flowShown() || !cards.length || document.hidden) return;
    const geom = flowGeom;
    if (!geom) return;
    const reach = Math.ceil(geom.width / geom.size + 1);
    const dir = flowDir;
    const gen = flowGen;
    // Build lookahead candidates biased 3:1 in the current scroll direction so fast flicks pre-decode ahead.
    const order = [];
    let a = reach + 1, b = reach + 1;
    const aMax = reach + FLOW_AHEAD, bMax = reach + FLOW_BEHIND;
    while (a <= aMax || b <= bMax) {
      for (let k = 0; k < 3 && a <= aMax; k++, a++) {
        const idx = focusIndex + dir * a;
        if (idx >= 0 && idx < cards.length) order.push(idx);
      }
      if (b <= bMax) {
        const idx = focusIndex - dir * b;
        if (idx >= 0 && idx < cards.length) order.push(idx);
        b++;
      }
    }
    for (const idx of order) {
      if (flowPrefetching.size >= FLOW_PREFETCH_MAX) break;
      const c = cards[idx];
      const img = c.firstElementChild;
      const src = img?.dataset.src;
      if (!src || flowPrefetching.has(img)) continue;
      if (img.getAttribute('src') === src && (img.complete || flowDecoded.has(img))) continue;
      if ('fetchPriority' in img) img.fetchPriority = 'low';
      flowPrefetching.add(img);
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        flowPrefetching.delete(img);
        if (gen === flowGen && flowShown()) pumpFlowPrefetch();
      };
      img.addEventListener('load', finish, { once: true });
      img.addEventListener('error', finish, { once: true });
      if (img.getAttribute('src') !== src) img.src = src;
      if (typeof img.decode === 'function') img.decode().then(() => { flowDecoded.add(img); finish(); }, finish);
    }
    // Keep memory bounded on very long queues by releasing images far from the viewport.
    if (cards.length > FLOW_EVICT_DIST * 2) {
      for (let i = 0; i < cards.length; i++) {
        if (Math.abs(i - focusIndex) <= FLOW_EVICT_DIST) continue;
        const c = cards[i], img = c.firstElementChild;
        if (!visibleCards.has(c) && img.hasAttribute('src') && !flowPrefetching.has(img)) {
          img.removeAttribute('src');
          flowDecoded.delete(img);
        }
      }
    }
  }
  function finishEntry() {
    for (const a of entry) a.cancel();
    for (const [node, a] of moves) if (node.classList.contains('tn-card')) { a.cancel(); moves.delete(node); }
    entry = [];
  }
  // A cover's place depends only on how far it is from the middle of the window. That path is worked out once, and
  // each cover on screen holds a paused animation of it which the row scrubs. Writing a transform instead made Chrome
  // match every style rule again for each cover on every frame (about 9 ms here).
  const placed = new Map();
  let path = null;
  const poseAt = (d, size, pitch) => {
    const side = Math.sin(Math.max(-1, Math.min(1, d)) * Math.PI / 2);
    const lens = 3.6 * size, depth = size * (.84 * side * side + .39 * Math.abs(d));
    const x = size * (.51 * d + .34 * side) * (1 + depth / lens);
    return `translateX(${-d * pitch}px) perspective(${lens}px) translate3d(${x}px,0px,${-depth}px) rotateY(${-side * 53}deg)`;
  };
  function unplace() {
    for (const a of placed.values()) a.cancel();
    placed.clear();
  }
  function placeCard(c, d, size, pitch, reach) {
    const end = reach + 1;
    if (path?.size !== size || path.pitch !== pitch || path.end !== end) {
      unplace();
      const stops = [];
      for (let at = -end; at <= end; at += Math.abs(at) < 1 || at === -1 ? 1 / 16 : 1 / 4) stops.push(at);
      path = { size, pitch, end, effect: new KeyframeEffect(null, stops.map(at => ({ offset: (at + end) / (2 * end), transform: poseAt(at, size, pitch), zIndex: String(1000 - Math.round(Math.abs(at) * 16)) })), { duration: 2000 * end, fill: 'both' }) };
    }
    let a = placed.get(c);
    if (!a) {
      const effect = new KeyframeEffect(path.effect);
      effect.target = c;
      a = new Animation(effect, document.timeline);
      a.pause();
      placed.set(c, a);
    }
    a.currentTime = Math.max(0, Math.min(2000 * end, (d + end) * 1000));
  }
  function layoutFlow(opening = false) {
    if (!flowShown() || !cards.length) return;
    const geom = readFlowGeom();
    if (!geom) return;
    const { size, pitch, first, width } = geom;
    const mid = track.scrollLeft + width / 2;
    const position = (mid - first) / pitch;
    if (Number.isFinite(lastFlowPos) && Math.abs(position - lastFlowPos) > 0.05) {
      flowDir = position > lastFlowPos ? 1 : -1;
    }
    lastFlowPos = position;
    const reach = Math.ceil(width / size + 1);
    const visible = new Set();
    focusIndex = Math.max(0, Math.min(cards.length - 1, Math.round(position)));
    const from = Math.max(0, focusIndex - reach), to = Math.min(cards.length - 1, focusIndex + reach);
    // Load visible covers center-outward (scroll direction first) so the cover under the user's eyes wins the network.
    const nextFocus = cards[focusIndex];
    if (focusCard !== nextFocus) {
      if (focusCard) { focusCard.removeAttribute('data-centre'); focusCard.tabIndex = -1; }
      if (nextFocus) { nextFocus.setAttribute('data-centre', ''); nextFocus.tabIndex = 0; }
      focusCard = nextFocus;
    }
    const visOrder = [focusIndex];
    for (let step = 1; step <= reach; step++) {
      const fwd = focusIndex + flowDir * step, back = focusIndex - flowDir * step;
      if (fwd >= from && fwd <= to) visOrder.push(fwd);
      if (back >= from && back <= to) visOrder.push(back);
    }
    for (const i of visOrder) {
      const c = cards[i], d = i - position;
      visible.add(c);
      if (!visibleCards.has(c)) {
        c.style.visibility = c.style.contentVisibility = 'visible';
        loadCardImg(c, i === focusIndex ? 'high' : 'auto');
      } else if (i === focusIndex) {
        loadCardImg(c, 'high');
      }
      placeCard(c, d, size, pitch, reach);
      if (opening && !reduced.matches && i !== focusIndex) {
        const behind = `translateX(${-d * pitch}px) perspective(${3.6 * size}px) translate3d(0px,0px,${-size * .4}px) rotateY(0deg)`;
        entry.push(c.animate([{ transform: behind }, { transform: poseAt(d, size, pitch) }], { duration: 540, easing: 'cubic-bezier(.2,.8,.2,1)' }));
      }
    }
    for (const c of visibleCards) if (!visible.has(c)) {
      c.style.visibility = c.style.contentVisibility = 'hidden';
      placed.get(c)?.cancel();
      placed.delete(c);
      if (c === focusCard) { c.removeAttribute('data-centre'); c.tabIndex = -1; focusCard = null; }
    }
    visibleCards = visible;
    const near = playingIndex < 0 || Math.abs(playingIndex - position) < 1.2;
    if (backNow.hidden !== near) backNow.hidden = near;
    pumpFlowPrefetch();
  }
  const moveFlow = () => {
    if (!flowShown() || flowFrame) return;
    flowFrame = requestAnimationFrame(function drawQueue() { flowFrame = 0; layoutFlow(); });
  };

  // Out of sight, a cover keeps its place in the row but its picture and words cost nothing to style or lay out.
  const blankCard = el('<button class="tn-card" tabindex="-1" style="visibility:hidden;content-visibility:hidden"><img alt="" decoding="async" draggable="false"><span><b></b><small></small></span></button>');
  self.refreshQueue = () => renderFlow();
  function renderFlow(fresh = false) {
    if (!flowShown()) return;
    const { context, current, played, coming } = queueNow();
    const list = [...earlierSongs(context, played, current).map((t) => [t, 'played']), ...played.map((t) => [t, 'played']), ...(current ? [[current, 'now']] : []), ...coming.map((t) => [t, 'coming'])];
    const seen = new Map();
    const songs = list.map(([t, when]) => {
      const id = t.uid || t.uri, n = (seen.get(id) || 0) + 1;
      seen.set(id, n);
      return { t, when, key: `${id}#${n}` };
    });
    const note = coming.length ? '' : isDj(context) ? 'The DJ picks each song as it goes, so there is nothing lined up yet.' : 'Nothing queued. Spotify Autoplay picks what comes next.';
    let sig = `${context?.uri || ''}\n${note}\n`;
    for (const s of songs) {
      const t = s.t;
      const who = (t.artists || []).map((a) => a.name).filter(Boolean).join(',');
      const imgU = t.images?.[0]?.url || t.album?.images?.[0]?.url || t.metadata?.image_url || '';
      sig += `${s.key}|${s.when}|${t.name || t.metadata?.title || ''}|${who}|${imgU}|${t.djReason || ''}\n`;
    }
    if (sig === flowSig && !fresh) return;
    flowSig = sig;
    flowGen++;
    flowPrefetching.clear();
    flowGeom = null;
    finishEntry();
    const old = new Map(cards.map(c => [c.dataset.key, c]));
    // Where the person was looking, so a change of song does not pull the row away from what they scrolled to.
    let kept = null, before = null;
    if (!fresh && old.size) {
      const mid = viewCentre(), now = nowCard();
      before = now?.dataset.key;
      if (now && Math.abs(centreOf(now) - mid) > cardPitch(cards) * 1.2) {
        const near = cards[focusIndex];
        kept = { key: near.dataset.key, off: centreOf(near) - mid };
      }
    }
    playingIndex = songs.findIndex(song => song.when === 'now');
    cards = songs.map(({ t, when, key }) => {
      const c = old.get(key) || blankCard.cloneNode(true);
      c.dataset.key = key;
      c.dataset.when = when;
      c.setAttribute('aria-current', String(when === 'now'));
      const img = c.firstElementChild, src = (when === 'now' && artUrl()) || imageUrl(t.images?.[0]?.url || t.album?.images?.[0]?.url || t.metadata?.image_url || '');
      if (img.dataset.src !== src) {
        img.dataset.src = src;
        flowDecoded.delete(img);
        if (src && visibleCards.has(c)) img.src = src;
        else img.removeAttribute('src');
      }
      const who = (t.artists || []).map((a) => a.name).filter(Boolean).join(', ');
      q(c, 'b').textContent = t.name || t.metadata?.title || '';
      q(c, 'small').textContent = when === 'now' ? ['Playing now', who].filter(Boolean).join(' · ') : [who, t.djReason].filter(Boolean).join(' · ');
      c.title = [q(c, 'b').textContent, who, t.djReason].filter(Boolean).join(' — ');
      c.onclick = () => playFromQueue(t, when, context);
      return c;
    });
    const nodes = [...cards];
    if (note) { const n = el('<p class="tn-flow-note"></p>'); n.textContent = note; nodes.push(n); }
    track.replaceChildren(...nodes);
    const by = (key) => nodes.find((n) => n.dataset?.key === key);
    const stay = kept && by(kept.key);
    if (stay) track.scrollLeft = centreOf(stay) - kept.off - track.clientWidth / 2;
    else {
      const now = nowCard(), was = before && by(before);
      if (was && was !== now) { centreOn(was); centreOn(now, 'smooth'); }
      else centreOn(now || nodes[0]);
    }
    layoutFlow(fresh);
  }

  function openFlow() {
    finishEntry();
    renderFlow(true);
  }
  function clearFlow() {
    finishEntry();
    cancelAnimationFrame(flowFrame);
    flowFrame = 0;
    flowSig = '';
    flowGen++;
    flowPrefetching.clear();
    flowGeom = null;
    focusCard = null;
    lastFlowPos = NaN;
    flowDir = 1;
    source = { uri: '', songs: null };
    cards = [];
    visibleCards.clear();
    unplace();
    track.replaceChildren();
    flowBox.style.translate = '';
    np.classList.remove('cover-back');
  }
  onDispose(clearFlow);
  track.addEventListener('scroll', moveFlow, { passive: true });
  track.addEventListener('wheel', (e) => {
    finishEntry();
    // Horizontal trackpad momentum is native. A mouse wheel moves along the row too.
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    e.preventDefault();
    track.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? track.clientWidth : 1);
  }, { passive: false });
  // Leave taps on the original button. After a deliberate drag, capture
  // on the track so a release over a different cover cannot play it.
  let pull = null;
  track.addEventListener('pointerdown', e => {
    if (e.button || !e.isPrimary || e.pointerType === 'touch') return;
    track.scrollTo({ left: track.scrollLeft, behavior: 'instant' });
    pull = { id: e.pointerId, x: e.clientX, start: track.scrollLeft, time: e.timeStamp, speed: 0 };
  });
  listen(window, 'pointermove', e => {
    if (pull?.id !== e.pointerId) return;
    const dx = pull.x - e.clientX;
    if (!track.hasPointerCapture(e.pointerId)) {
      if (Math.abs(dx) < 5) return;
      finishEntry();
      track.setPointerCapture(e.pointerId);
    }
    const dt = Math.max(1, e.timeStamp - pull.time);
    pull.speed = .3 * pull.speed + .7 * dx / dt;
    pull.time = e.timeStamp;
    pull.x = e.clientX;
    pull.start += dx;
    track.scrollLeft = pull.start;
  });
  listen(window, 'pointerup', e => {
    if (pull?.id !== e.pointerId) return;
    if (track.hasPointerCapture(e.pointerId) && flowShown() && cards.length) {
      const coast = reduced.matches || e.timeStamp - pull.time > 90 ? 0 : Math.max(-6, Math.min(6, pull.speed)) * 165;
      const nearest = Math.round((viewCentre() + coast - centreOf(cards[0])) / cardPitch(cards));
      centreOn(cards[Math.max(0, Math.min(cards.length - 1, nearest))], 'smooth');
    }
    pull = null;
  });
  for (const event of ['pointercancel', 'lostpointercapture', 'blur']) listen(window, event, e => {
    if (event === 'blur' || pull?.id === e.pointerId) pull = null;
  });
  track.addEventListener('keydown', e => {
    const i = { ArrowRight: focusIndex + 1, ArrowLeft: focusIndex - 1, Home: 0, End: cards.length - 1 }[e.key];
    if (!cards[i]) return;
    e.preventDefault();
    finishEntry();
    centreOn(cards[i]);
    layoutFlow();
    cards[i].focus({ preventScroll: true });
  });
  backNow.onclick = () => { finishEntry(); centreOn(nowCard(), 'smooth'); };
  listen(window, 'resize', () => {
    if (flowShown()) { flowGeom = null; finishEntry(); centreOn(cards[focusIndex]); layoutFlow(); }
  });

  // While the DJ plays, Spotify's side panel says there is no queue. When Spotify does hand over the DJ's next songs
  // the full-screen queue shows them, so that card goes: the two must not tell different stories.
  const DJ_CARD_KEY = 'web-player.your-dj.npv.queue.title';
  function markDjCard() {
    const marked = document.querySelector('[data-tess-dj-card]');
    if (!isDj(P.data?.context) || !queueNow().coming.length) { marked?.removeAttribute('data-tess-dj-card'); return; }
    if (marked) return;
    // Spotify's own words in the person's language; its class names change with every version
    const titles = [safe(() => Spicetify.Locale.get(DJ_CARD_KEY)), "The DJ doesn't have a queue"].filter((t) => t && t !== DJ_CARD_KEY);
    for (const side of document.querySelectorAll('.Root__right-sidebar, .Root__right-sidebar-peek')) {
      const title = [...side.querySelectorAll('h2, h3, h4, div, span, p')].find((n) => !n.firstElementChild && titles.includes(n.textContent.trim()));
      if (!title) continue;
      let card = title;
      for (let up = 0; up < 3 && card.textContent.trim() === title.textContent.trim(); up++) card = card.parentElement;
      // never anything bigger than the card itself
      if (card !== side && card.textContent.length < 400) card.setAttribute('data-tess-dj-card', '');
      return;
    }
  }
  onDraw(markDjCard, { roots: ['.Root__right-sidebar', '.Root__right-sidebar-peek'] });
  onDispose(() => document.querySelector('[data-tess-dj-card]')?.removeAttribute('data-tess-dj-card'));


  q(np, '.tn-devices').onclick = () => spotifyButton('button[aria-label="Connect to a device"]')?.click();
  q(np, '.tn-gear').onclick = openSettings;
  q(np, '.tn-lyr').onclick = () => setMode(np.classList.contains('mode-lyrics') ? 'none' : 'lyrics');
  q(np, '.tn-q').onclick = () => setMode(np.classList.contains('mode-queue') ? 'none' : 'queue');
  q(np, '.tn-play').onclick = () => P.togglePlay();
  q(np, '.tn-prev').onclick = previousSong;
  q(np, '.tn-next').onclick = nextSong;
  q(np, '.tn-shuffle').onclick = () => { P.toggleShuffle(); soon(syncState); later(150, syncState); };
  q(np, '.tn-repeat').onclick = () => { P.toggleRepeat(); soon(syncState); later(150, syncState); };
  q(np, '.tn-heart').onclick = toggleSave;
  q(np, '.tn-more').onclick = () => {
    const uri = item()?.album?.uri;
    if (uri) { closeNP(); Spicetify.Platform.History.push('/album/' + uri.split(':')[2]); }
  };
  const npScrub = q(np, '.tn-scrub');
  const scrubTo = (e) => {
    const r = npScrub.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1)));
  };
  const showScrub = (f) => {
    const all = duration(), at = `${(f * 100).toFixed(2)}%`;
    lastBarFillPct = at;
    q(np, '.tn-scrub i').style.width = at;
    q(np, '.tn-scrub b').style.left = at;
    q(np, '.tn-cur').textContent = fmt(f * all);
    q(np, '.tn-rem').textContent = '-' + fmt((1 - f) * all);
  };
  let npHeld = null, npSettle = 0;
  const settleScrub = () => {
    npScrub.classList.add('settling');
    clearTimeout(npSettle);
    npSettle = later(420, () => npScrub.classList.remove('settling'));
  };
  // pulled past an end, the line gives a little and springs back
  const stretch = (e) => {
    const r = npScrub.getBoundingClientRect(), past = e.clientX < r.left ? e.clientX - r.left : e.clientX > r.right ? e.clientX - r.right : 0;
    npScrub.style.transformOrigin = past < 0 ? '100% 50%' : '0 50%';
    npScrub.style.transform = past && !reduced.matches ? `scaleX(${(1 + Math.min(0.02, Math.abs(past) / 6000)).toFixed(4)})` : '';
  };
  npScrub.onpointerdown = (e) => {
    if (e.button !== 0 || !item()) return;
    try { npScrub.setPointerCapture(e.pointerId); } catch {}
    npScrub.classList.add('held');
    const f = scrubTo(e);
    cueRecords(f - progress() / (duration() || 1), 450);
    settleScrub();
    showScrub(npHeld = f);
  };
  npScrub.onpointermove = (e) => {
    if (npHeld === null) return;
    const f = scrubTo(e);
    // under the hand the line follows at once
    npScrub.classList.remove('settling');
    cueRecords(f - npHeld);
    stretch(e);
    showScrub(npHeld = f);
  };
  npScrub.onpointerup = npScrub.onpointercancel = (e) => {
    if (npHeld === null) return;
    const f = npHeld;
    npHeld = null;
    npScrub.classList.remove('held');
    npScrub.style.transform = '';
    settleScrub();
    if (e.type === 'pointerup') P.seek(Math.round(f * P.getDuration()));
    afterSeek();
  };
  // a click that came without a press (assistive technology)
  npScrub.onclick = (e) => { if (!e.detail) { P.seek(Math.round(scrubTo(e) * P.getDuration())); afterSeek(); } };
  const npVol = q(np, '.tn-vol');
  npVol.oninput = () => { P.setVolume(Number(npVol.value)); fillVolume(npVol); };
  listen(document, 'keydown', (e) => {
    if (!npOpen) return;
    if (e.key === 'Escape') closeNP();
    // the player itself and the queue's track can hold the focus without being a control that Space presses
    if (e.key === ' ' && (e.target === document.body || e.target === np || e.target === q(np, '.tn-track'))) { e.preventDefault(); P.togglePlay(); }
  });
  // A button pressed with the mouse keeps the keyboard focus, so the next Space presses it again (Next skips a second
  // song) instead of pausing. Keyboard presses (no detail) keep their focus. A queue card hands it to its track, so
  // the arrow keys still move along the queue.
  listen(document, 'click', (e) => {
    if (!e.detail || !(e.target instanceof Element)) return;
    const b = e.target.closest('#tess-bar button, #tess-np button, #tess-more button');
    if (!b) return;
    if (b.classList.contains('tn-card')) b.parentElement.focus({ preventScroll: true });
    else b.blur();
  }, true);

  // A subtitle only scrolls when it is too long to fit; the scroll loops while it is on screen and restarts
  // from the left whenever the text changes (the animation only resets if 'scrolling' leaves and returns).
  function fitMarqueeBox(box) {
    if (!npOpen && box.closest('#tess-np')) return;
    const own = box.classList.contains('tess-marquee');
    const span = own ? box.firstElementChild : box.querySelector('[data-tess-marquee-text]');
    if (!span) return;
    // the bar drops the format label before it makes its artist line scroll
    if (box.matches('#tess-bar .tb-sub')) {
      // If it still overflows with the format hidden, showing the format can only make it worse.
      if (bar.hasAttribute('data-noq') && span.scrollWidth - box.clientWidth <= 4) delete bar.dataset.noq;
      if (!bar.hasAttribute('data-noq') && span.scrollWidth - box.clientWidth > 4) bar.dataset.noq = '';
    }
    const overflow = span.scrollWidth - box.clientWidth + (parseFloat(getComputedStyle(box).paddingLeft) || 0);
    const wasScrolling = own ? box.classList.contains('scrolling') : box.hasAttribute('data-tess-scrolling');
    if (box.dataset.txt !== span.textContent) {
      box.dataset.txt = span.textContent;
      if (wasScrolling && overflow > 4) {
        // Rewind the same animation without removing its class and forcing a second layout.
        for (const animation of span.getAnimations()) if (animation.animationName === 'tess-marquee') animation.currentTime = 0;
      }
    }
    if (own) box.classList.toggle('scrolling', overflow > 4);
    else box.toggleAttribute('data-tess-scrolling', overflow > 4);
    let tail = 24;
    if (own && box.closest('.tn-text')) {
      // The marquee rests for three seconds. Put its right edge in the last gap that fits, so a
      // half word is never left on screen during that pause. Measure relative to the moving span.
      let edge = 0;
      if (overflow > 4) {
        // the line is several text pieces (the names are links): where the n-th letter is
        const at = (n) => {
          const walk = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
          let node;
          while ((node = walk.nextNode()) && n > node.length) n -= node.length;
          return node ? [node, n] : [span, span.childNodes.length];
        };
        // Ranges include the player's opening zoom, but the mask uses unscaled CSS pixels.
        const scale = box.getBoundingClientRect().width / box.offsetWidth || 1;
        const range = document.createRange(), start = span.getBoundingClientRect().left;
        range.setStart(...at(0));
        const inset = parseFloat(getComputedStyle(box).paddingLeft) || 0;
        for (const gap of span.textContent.matchAll(/\s+/g)) {
          range.setEnd(...at(gap.index + gap[0].length));
          const right = inset + (range.getBoundingClientRect().right - start) / scale;
          if (right > box.clientWidth) break;
          // Keep the separator with the album and leave the first pixel of the next word outside the mask.
          if (span.textContent[gap.index - 1] !== '—') edge = right - 0.5;
        }
      }
      if (edge) {
        box.style.setProperty('--tess-word-edge', edge + 'px');
        tail = box.clientWidth - edge + 5;
      } else box.style.removeProperty('--tess-word-edge');
    }
    box.style.setProperty('--tess-marquee-shift', `-${Math.max(0, overflow + tail)}px`);
  }
  const textWidth = new ResizeObserver(() => fitMarqueeBox(q(np, '.tn-text p')));
  textWidth.observe(q(np, '.tn-text p'));
  onDispose(() => textWidth.disconnect());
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
  if (window.__tessWin) {
    // Reading every shelf and word forces a second layout while Spotify resizes.
    // Horizontal scrolls still update their own arrows immediately.
    let refit;
    listen(window, 'resize', () => {
      clearTimeout(refit);
      refit = later(100, () => { resizeShelves(); fitMarquees(); });
    });
    onDispose(() => clearTimeout(refit));
  } else listen(window, 'resize', fitMarquees);

  // ---------------- the record's grooves (the welcome and the update card) ----------------
  // A cover's own pixels wound round a record: a groove is one row of the picture, there and back, so it has no seam.
  const GROOVES = { RINGS: 72, OUT: 0.4335, IN: 0.186 };
  const WAND = `<g id="ob-wand"><path d="M30 3V188Q30 198 26 206" stroke="#f5f4f2" stroke-width="5" stroke-linecap="round" fill="none"/>
        <circle cx="30" cy="25" r="12" fill="#f5f4f2"/><circle cx="30" cy="25" r="3.2" fill="#0a0909"/>
        <g transform="rotate(-16 30 233)"><path d="M30 224V233" stroke="#f5f4f2" stroke-width="1.6"/><rect x="22.5" y="199" width="15" height="28" rx="4.5" fill="#f5f4f2"/><path d="M30 206V213" stroke="#0a0909" stroke-width="2.4" stroke-linecap="round"/></g></g>`;
  // The picture on a coarse grid. Each square keeps the one real pixel that stands out most from its neighbours: an
  // average would dissolve a thin line, and would mix colours the cover does not have.
  const grids = new WeakMap();
  function gridOf(img) {
    if (!img) return null;
    if (grids.has(img)) return grids.get(img);
    const n = GROOVES.RINGS, fine = n * 3, d = safe(() => pixels(img, fine), null), grid = d && [];
    for (let row = 0; d && row < n; row++) for (let col = 0; col < n; col++) {
      const cell = [];
      for (let j = 0; j < 9; j++) { const at = ((row * 3 + (j / 3 | 0)) * fine + col * 3 + j % 3) * 4; cell.push([d[at], d[at + 1], d[at + 2]]); }
      const mean = [0, 1, 2].map((k) => cell.reduce((sum, c) => sum + c[k], 0) / 9), off = (c) => Math.abs(c[0] - mean[0]) + Math.abs(c[1] - mean[1]) + Math.abs(c[2] - mean[2]);
      const c = cell.reduce((best, one) => (off(one) > off(best) ? one : best));
      // black stays black on the record: that groove only catches a little light
      grid.push(Math.max(...c) < 44 ? 'rgb(33 32 32)' : `rgb(${c.join(' ')})`);
    }
    grids.set(img, grid);
    return grid;
  }
  // `of` is how many grooves the whole record has: fewer on a small one, or they are finer than the screen's dots
  function windGrooves(canvas, img, { size, rings, of = GROOVES.RINGS, gap = 0.8, from = 0, turn = 1 }) {
    const ctx = canvas.getContext('2d'), { RINGS, OUT, IN } = GROOVES, grid = gridOf(img), n = RINGS * 2 - 1;
    if (canvas.width !== size) canvas.width = canvas.height = size; else ctx.clearRect(0, 0, size, size);
    ctx.lineWidth = size * (OUT - IN) / of * gap;
    for (let i = 0; i < rings; i++) {
      const row = Math.floor(i / of * RINGS), paint = ctx.createConicGradient(0, size / 2, size / 2);
      for (let k = 0; k <= n; k++) paint.addColorStop(k / n, grid ? grid[row * RINGS + (k < RINGS ? k : n - k)] : 'rgb(33 32 32)');
      ctx.strokeStyle = paint;
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size * (OUT - (OUT - IN) * (i + 0.5) / of), from, from - Math.PI * 2 * turn, true);
      ctx.stroke();
    }
  }

  // ---------------- the welcome, What's New and the walk round Tess (tour.js) ----------------
  // Compiled and wired the first time one is opened, which for most starts is never.
  let tours = null;
  const tour = () => (tours ||= window.TessTour.create({
    el, mount, P, I, item, meta, duration, settings, imageUrl, artUrl, loadArt, setArt, pixels, paletteOf,
    songVideo, playCanvas, releaseCanvas, openNP, closeNP, npLook, waitFor, safe, onDispose, route, news: WHATS_NEW,
    go: (path) => Spicetify.Platform.History.push(path),
    setLook(look) {
      settings.npStyle = look === 'vinyl' ? 'vinyl' : 'cover';
      if (look !== 'vinyl') settings.coverVideo = look === 'canvas';
    },
    saved() { saveSettings(); applySettings(); applyNpStyle(); syncTrack(); onRoute(); },
    // "Never show again" on the What's New screen: the same switch the update card has
    never() { settings.updateNotes = false; saveSettings(); },
    WAND, GROOVES, gridOf, windGrooves,
  }));
  const guide = () => tour().sideB();
  // first launch
  function onboarding() {
    let done = false;
    try { done = !!localStorage.getItem('tess:onboarded'); } catch {}
    if (!done) tour().sideA('new');
  }
  // once per release, for people who finished the welcome in an earlier one, until they close it by any route
  function whatsNew(force = false) {
    if (!force) {
      try {
        if (!(settings.updateNotes || WHATS_NEW.everyone) || localStorage.getItem('tess:onboarded') !== '1' || localStorage.getItem('tess:seen-release') === WHATS_NEW.id) return;
      } catch { return; }
    }
    tour().sideA('update', !force && settings.updateNotes);
  }

  // ---------------- update card (#323) ----------------
  // One small card per channel and release. It never blocks the page or takes focus, and nothing on it stops an update
  // installing. Two cases: a loader that can stage a release publishes it as window.__tessUpdate.offer and announces
  // it with a `tess:update` event; under today's loader the card says what changed the first time a new release runs.
  // the welcome, What's New and the walk round Tess: the card never sits on top of one, it comes back when that one has gone
  const SHEETS = '#tess-welcome, #tess-guide';
  let sheetWatch = null;
  onDispose(() => sheetWatch?.disconnect());
  const escapeHtml = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // `asked` is the listener pressing Check for updates: an offer they closed, or opted out of, is shown again
  function updateCard(asked) {
    asked = asked === true;
    const update = window.__tessUpdate;
    const offer = update?.offer;
    const old = document.getElementById('tess-update');
    // the loader withdrew what this card offers (another channel, or a newer copy replaced it)
    if (old?.dataset.offer && old.dataset.offer !== String(offer?.version || '')) old.remove();
    const version = String(offer?.version || window.__tessVersion || '');
    if (!/^\d+(\.\d+)*$/.test(version)) return;
    const channel = settings.channel || 'stable';
    const key = `tess:update-seen:${channel}`;
    const mark = (v) => { try { localStorage.setItem(`tess:update-seen:${channel}`, v); } catch {} };
    if (document.querySelector(SHEETS)) {
      if (sheetWatch) return;
      // the sheet says what is new in this release, so only an offer is still owed once it has gone
      const covered = String(window.__tessVersion || '');
      sheetWatch = new MutationObserver(() => {
        if (document.querySelector(SHEETS)) return;
        sheetWatch.disconnect(); sheetWatch = null;
        if (/^\d+(\.\d+)*$/.test(covered)) mark(covered);
        updateCard();
      });
      sheetWatch.observe(document.body, { childList: true });
      return;
    }
    try {
      const last = localStorage.getItem(key);
      // an offer put off with "On next restart" is quiet too; one nobody answered is not, and is not yet "seen"
      const quiet = [last, offer && localStorage.getItem(`tess:update-later:${channel}`)].some((v) => v && version.localeCompare(v, undefined, { numeric: true }) <= 0);
      if (!asked && (quiet || (offer && old?.isConnected && old.dataset.offer === version))) return;
    } catch { return; }
    // a release stamps its own signed lines on the theme; the list above covers a build that has none
    const notes = (offer ? offer.notes || [] : window.__tessNotes || UPDATE_NOTES).slice(0, 3);
    if (asked && offer && !notes.length) notes.push('Fixes and improvements');
    if ((!asked && !settings.updateNotes) || !notes.length) return;
    document.getElementById('tess-update')?.remove(); // a newer release replaces an unanswered card
    const live = !!offer?.live && typeof update.apply === 'function';
    // only figures the loader measured on this Mac; without one the card gives none
    const takes = live && offer.seconds > 0 ? `Takes about ${Math.ceil(offer.seconds)} seconds. ` : '';
    // A strip first, with the first change on it; a click opens the rest. One that only says what changed leaves by itself.
    // The welcome's record, small: dark with its needle off while an update waits, wound with the song's cover once it is on.
    // The first choice is always the white button.
    const card = mount(el(`
      <section id="tess-update" aria-labelledby="tu-title">
        <div class="tu-top">
          <div class="tu-words"><h2 id="tu-title">${offer ? 'A new Tess is ready.' : 'Tess, updated.'}</h2><span class="tu-version">Tess ${version}</span><span class="tu-first">${escapeHtml(notes[0])}</span></div>
          <div class="tu-record" aria-hidden="true"><canvas></canvas><img class="tu-label" alt=""><i></i>
            <svg viewBox="0 0 60 250"><defs>${WAND}</defs><circle cx="30" cy="25" r="19.5" fill="#0a0909" stroke="#fff" stroke-opacity=".2"/><use href="#ob-wand"/></svg></div>
        </div>
        <button type="button" class="tu-open" aria-expanded="false" aria-label="See what changed"></button>
        <button type="button" class="tu-min" aria-label="Minimize"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6h8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
        <button type="button" class="tu-close" aria-label="Close"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
        <ul>${notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>
        ${offer ? `<p>${live ? `${takes}Music keeps playing.` : 'It applies the next time Spotify starts.'}</p>` : ''}
        <div class="tu-actions">
          ${live ? '<button type="button" class="tu-now">Update now</button>' : ''}
          ${offer ? '<button type="button" class="tu-later">On next restart</button>' : ''}
          <button type="button" class="tu-skip">Skip this time</button><button type="button" class="tu-never">Never show again</button>
        </div>
      </section>`));
    const record = card.querySelector('.tu-record'), grooves = record.querySelector('canvas');
    let on = false, winding = 0;
    const cover = () => artUrl() || document.querySelector('#tess-dial .td-cover:not(.noart) img')?.getAttribute('src') || '';
    async function dress(turning) {
      const url = await waitFor(cover, 6000), img = await loadArt(url || '');
      if (!card.isConnected || url && url !== cover()) return;
      if (img) setArt(record.querySelector('.tu-label'), url);
      cancelAnimationFrame(winding);
      if (!on) return;
      const began = performance.now(), size = Math.round(record.offsetWidth * Math.min(2, devicePixelRatio)), rings = Math.round(record.offsetWidth / 6.2), still = !turning || matchMedia('(prefers-reduced-motion: reduce)').matches;
      // it starts where the needle comes down, and stops for good when the cover is wound
      const turn = (now) => {
        if (!card.isConnected || !on) return;
        const t = still ? 1 : Math.min(1, Math.max(0, (now - began - 500) / 1800));
        if (t) windGrooves(grooves, img, { size, rings, of: rings, from: 0.75, turn: Math.max(0.002, t * t * (3 - 2 * t)) });
        if (t < 1) winding = requestAnimationFrame(turn);
      };
      turn(began);
    }
    const needle = (down, turning) => { on = down; record.classList.toggle('on', down); if (!down) grooves.width = 0; dress(turning); };
    const redress = () => (card.isConnected ? dress(false) : P.removeEventListener('songchange', redress));
    P.addEventListener('songchange', redress);
    onDispose(() => P.removeEventListener('songchange', redress));
    // every way the card goes ends here; a paused player may not change song for hours
    // In the window's bottom right corner; above the bar only where the bar reaches into that corner. Dragged, it keeps
    // its distance from those two edges, so it stays put as the window changes size.
    let held = null;
    try { held = JSON.parse(localStorage.getItem('tess:update-place')); } catch {}
    const place = () => {
      if (!card.isConnected) return;
      const w = card.offsetWidth, h = card.offsetHeight, within = (v, max) => `${Math.round(Math.max(8, Math.min(v, max)))}px`;
      let right = 16, bottom = 18;
      if (held) ({ right, bottom } = held);
      else {
        const b = bar.getBoundingClientRect();
        if (b.width && b.right + 10 > innerWidth - right - w) bottom = innerHeight - b.top + 10;
      }
      card.style.right = within(right, innerWidth - w - 8);
      card.style.bottom = within(bottom, innerHeight - h - 8);
    };
    const sized = new ResizeObserver(place);
    sized.observe(card); sized.observe(bar);
    addEventListener('resize', place);
    const unplace = () => { sized.disconnect(); removeEventListener('resize', place); };
    onDispose(unplace);
    place();
    let drag = null, droppedAt = -1000;
    card.addEventListener('pointerdown', (e) => {
      if (e.button || e.target.closest('.tu-close, .tu-min, .tu-actions')) return;
      const r = card.getBoundingClientRect();
      drag = { x: e.clientX, y: e.clientY, right: innerWidth - r.right, bottom: innerHeight - r.bottom, on: false };
      follow(true); // on the window: a quick flick leaves the small strip before it could hold the pointer
    });
    const move = (e) => {
      if (!drag) return;
      if (!e.buttons) return drop();
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.on) {
        if (Math.hypot(dx, dy) < 5) return;
        drag.on = true;
      }
      held = { right: drag.right - dx, bottom: drag.bottom - dy };
      place();
    };
    const drop = () => {
      follow(false);
      if (drag?.on) {
        held = { right: parseFloat(card.style.right), bottom: parseFloat(card.style.bottom) };
        try { localStorage.setItem('tess:update-place', JSON.stringify(held)); } catch {}
        droppedAt = performance.now();
      }
      drag = null;
    };
    function follow(on) {
      const f = on ? addEventListener : removeEventListener;
      f('pointermove', move); f('pointerup', drop); f('pointercancel', drop);
    }
    onDispose(() => follow(false));
    // the click that ends a drag opens nothing; only a pointer's click (detail), never a key's
    card.addEventListener('click', (e) => { if (e.detail && performance.now() - droppedAt < 100) { e.preventDefault(); e.stopPropagation(); } }, true);
    card.remove = () => { unplace(); follow(false); P.removeEventListener('songchange', redress); cancelAnimationFrame(winding); Element.prototype.remove.call(card); };
    if (offer) needle(false); else requestAnimationFrame(() => needle(true, true));
    if (offer) card.dataset.offer = version;
    // Drawing an offer is not answering it: a restart before anyone looked must not swallow "Tess, updated" too.
    if (!offer) mark(version);
    const close = () => card.remove();
    card.querySelector('.tu-skip').onclick = card.querySelector('.tu-close').onclick = () => { mark(version); close(); };
    const opener = card.querySelector('.tu-open');
    // minimized it is the record alone, and stays until it is dealt with
    card.querySelector('.tu-min').onclick = () => { card.classList.add('min'); opener.setAttribute('aria-label', 'Show the update'); opener.focus({ preventScroll: true }); };
    opener.onclick = () => {
      if (card.classList.contains('min')) { card.classList.remove('min'); opener.setAttribute('aria-label', 'See what changed'); return; }
      card.classList.add('open');
      dress(false); // a larger record holds more grooves
      card.querySelector('.tu-actions button').focus({ preventScroll: true });
    };
    if (!offer) {
      let left = 20;
      const leaving = setInterval(() => {
        if (!card.isConnected || card.matches('.open, .min') || held) return clearInterval(leaving);
        if (!document.hidden && !card.matches(':hover, :focus-within') && --left <= 0) close();
      }, 1000);
      onDispose(() => clearInterval(leaving));
    }
    card.querySelector('.tu-never').onclick = () => { settings.updateNotes = false; saveSettings(); close(); };
    card.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); card.querySelector('.tu-close').click(); } };
    if (offer) card.querySelector('.tu-later').onclick = () => { try { localStorage.setItem(`tess:update-later:${channel}`, version); } catch {} close(); };
    if (live) card.querySelector('.tu-now').onclick = async (e) => {
      const buttons = card.querySelectorAll('button');
      buttons.forEach((b) => { b.disabled = true; });
      e.target.textContent = 'Updating\u2026';
      needle(true, true);
      mark(version);
      let applied = false;
      try { applied = await window.__tessUpdate.apply(version); } catch {}
      if (applied) mark(version); // asked for and done: nothing more to say about it
      if (applied || stale()) return close();
      needle(false);
      card.querySelector('p').textContent = 'That didn\u2019t work. It applies the next time Spotify starts.';
      card.querySelector('.tu-now').remove();
      buttons.forEach((b) => { b.disabled = false; });
    };
  }

  async function checkForUpdates(button) {
    const say = (text) => window.TessLink?.ui.notify(text);
    const update = window.__tessUpdate;
    // an older loader cannot look while Spotify is open; a restart is how it gets the newest
    if (!update?.check) return say('Quit and reopen Spotify to get the newest Tess.');
    button.disabled = true;
    button.textContent = 'Checking\u2026';
    let ok = false;
    try { ok = await update.check(); } catch {}
    button.disabled = false;
    button.textContent = 'Check for updates';
    if (update.offer) updateCard(true);
    else say(ok ? `Tess ${window.__tessVersion || ''} is the newest. Spotify updates itself, and Tess follows.` : 'Couldn\u2019t check just now. Try again in a minute.');
  }

  // ---------------- layout by available room (#268) ----------------
  // The page column wins. The side panels are capped, the queue / now-playing panel floats over the page as a sheet
  // when docking it would leave the page less than PAGE_MIN, and the bar sits inside the page column, giving up its
  // lesser controls to a "More" menu as it narrows. All of it is Tess's own CSS marks: Spotify's elements stay where
  // React put them and its saved panel sizes are never written. (The library's narrow rail is Spotify's own.)
  const PAGE_MIN = 640;
  const floating = () => html.dataset.tessLayout === 'float';
  const sidePanel = () => document.querySelector('.Root__right-sidebar');
  const sideShown = () => (sidePanel()?.offsetWidth || 0) > 60;
  // A change on html makes thousands of unrelated cards inherit a new value on every pixel of a drag.
  const setVar = (node, name, value) => {
    if (node && node.style.getPropertyValue(name) !== value) node.style.setProperty(name, value);
  };
  const stockPlayer = () => document.querySelector('[data-testid="now-playing-bar"]');
  function setSheet(open) {
    if (!floating()) return;
    html.dataset.tessSheet = open ? 'open' : 'closed';
    q(bar, '.tb-queue').setAttribute('aria-pressed', String(open));
    sheetChanged();
  }
  // The sheet hides with visibility, which the card's IntersectionObserver does not see: drop or redraw the word fill.
  const sheetChanged = () => soon(() => updateLyrics(progress()));
  let sideWas;
  const columnWatch = new ResizeObserver(() => fitLayout());
  // Windows sends resize before Spotify has laid out its columns. Wait for the browser's measurements.
  if (window.__tessWin) columnWatch.observe(html);
  // a capped library keeps its size when Spotify asks for another width, so the request itself is watched too
  const askWatch = new MutationObserver(() => fitLayout());
  // the bar's artist line scrolls only while it does not fit, and the bar's width settles after the window's
  const subWatch = new ResizeObserver(() => fitMarqueeBox(q(bar, '.tb-sub')));
  subWatch.observe(q(bar, '.tb-sub'));
  const watched = new WeakSet();
  onDispose(() => {
    columnWatch.disconnect();
    askWatch.disconnect();
    subWatch.disconnect();
    delete html.dataset.tessLayout;
    delete html.dataset.tessSheet;
    document.querySelector('.Root__nav-bar')?.style.removeProperty('--tess-lib-cap');
    sidePanel()?.style.removeProperty('--tess-side-cap');
    stockPlayer()?.style.removeProperty('--tess-col-c');
    html.removeAttribute('data-tess-narrow');
  });
  const LEAST = { lib: 250, side: 280 };
  let lastAsk = { lib: 0, side: 0, w: 0 };
  let mover = '';
  // no cap while both fit beside a PAGE_MIN page; otherwise the mover gives way, or each gives up its share
  function fitPanels(want, room, mover) {
    const over = want.lib + want.side - room;
    if (over <= 0) return { ...want };
    const spare = (k) => Math.max(0, want[k] - LEAST[k]);
    const out = { ...want };
    if (mover && spare(mover) >= over) out[mover] -= over;
    else {
      const both = spare('lib') + spare('side') || 1;
      for (const k of ['lib', 'side']) out[k] -= Math.min(spare(k), (over * spare(k)) / both);
    }
    return { lib: Math.floor(out.lib), side: Math.floor(out.side) };
  }
  function fitLayout() {
    const nav = document.querySelector('.Root__nav-bar');
    const main = document.querySelector('.Root__main-view');
    if (!nav || !main) return;
    if (!watched.has(nav)) askWatch.observe(nav, { attributes: true, attributeFilter: ['style'] });
    for (const n of [nav, main, sidePanel()]) if (n && !watched.has(n)) { watched.add(n); columnWatch.observe(n); }
    // worked out from what Spotify asks for, not from what is on screen, so the two layouts cannot chase each other
    const asked = parseFloat(getComputedStyle(nav).getPropertyValue('--left-sidebar-width')) || nav.offsetWidth;
    const askedSide = parseFloat(sidePanel()?.querySelector('.main-nowPlayingView-container')?.style.width) || (sideShown() ? LEAST.side : 0);
    // its expanded view is the one state without an "Expand" button, and is never capped; a wide drag keeps the button
    const expanded = asked > 440 && !nav.querySelector('button[aria-label="Expand Your Library"]');
    const room = innerWidth - PAGE_MIN - 32;
    const float = !expanded && Math.min(asked, LEAST.lib) + LEAST.side > room;
    const want = { lib: asked, side: float ? 0 : askedSide };
    // the panel he is dragging gives way, never the other one; a window resize takes from both
    if (lastAsk.w !== innerWidth) mover = '';
    else if (want.lib !== lastAsk.lib) mover = 'lib';
    else if (want.side !== lastAsk.side) mover = 'side';
    lastAsk = { ...want, w: innerWidth };
    const caps = fitPanels(want, room, mover);
    setVar(nav, '--tess-lib-cap', expanded || caps.lib >= want.lib ? '' : caps.lib + 'px');
    setVar(sidePanel(), '--tess-side-cap', float || caps.side >= want.side ? '' : caps.side + 'px');
    if (float !== floating()) {
      html.dataset.tessLayout = float ? 'float' : 'dock';
      if (float) setSheet(false);
      else { delete html.dataset.tessSheet; q(bar, '.tb-queue').removeAttribute('aria-pressed'); sheetChanged(); }
      sideWas = sideShown();
    }
    // something asked for the panel: show the sheet
    const shown = sideShown();
    if (float && shown && sideWas === false) setSheet(true);
    sideWas = shown;
    // When the library takes over, the right panel can still be docked. Centre on the visible shelf.
    const r = (expanded ? nav : main).getBoundingClientRect();
    html.toggleAttribute('data-tess-narrow', r.width < 760);
    const centre = r.width < 360 ? '' : Math.round(r.left + r.width / 2) + 'px';
    const width = r.width < 360 ? 0 : Math.min(920, Math.round(r.width - 32));
    setVar(stockPlayer(), '--tess-col-c', centre);
    // Only the box moves. Inheriting new dimensions restyles every control during a Windows drag.
    setVar(bar, window.__tessWin ? 'left' : '--tess-col-c', centre);
    setVar(bar, window.__tessWin ? 'width' : '--tess-col-w', width ? width + 'px' : '');
    fitBar(width || bar.offsetWidth);
  }
  function fitBar(w) {
    if (!w) return;
    const fit = String(w >= 860 ? 0 : w >= 720 ? 1 : w >= 600 ? 2 : 3);
    if (bar.dataset.fit === fit) return;
    bar.dataset.fit = fit;
    closeMore();
  }
  q(bar, '.tb-queue').onclick = () => {
    const stock = spotifyButton('[data-testid="control-button-queue"]');
    if (!floating()) return stock?.click();
    const queueUp = sideShown() && (stock?.getAttribute('aria-pressed') === 'true' || !!document.querySelector('#Desktop_PanelContainer_Id[aria-label="Queue"]'));
    if (queueUp) return setSheet(html.dataset.tessSheet !== 'open');
    stock?.click();
    setSheet(true);
  };
  listen(document, 'pointerdown', (e) => {
    if (!floating() || html.dataset.tessSheet !== 'open' || !(e.target instanceof Element)) return;
    if (!e.target.closest('.Root__right-sidebar, #tess-bar, #tess-more, #tess-np, #global-nav-bar, [data-tippy-root], #context-menu, [role="menu"], [role="dialog"]')) setSheet(false);
  }, true);
  listen(document, 'keydown', (e) => {
    if (e.key === 'Escape' && !npOpen && floating() && html.dataset.tessSheet === 'open') setSheet(false);
  });
  // Spotify's friend activity button toggles the panel: with the sheet tucked away, the first press only brings it out
  listen(document, 'click', (e) => {
    const b = e.target instanceof Element && e.target.closest('#global-nav-bar button[aria-label*="ctivity"]');
    if (!b || !floating()) return;
    if (html.dataset.tessSheet === 'closed' && b.getAttribute('aria-pressed') === 'true' && sideShown()) { e.preventDefault(); e.stopPropagation(); }
    setSheet(true);
  }, true);

  // ---------------- the bar's "More" menu ----------------
  // [bar control it stands for, label, the bar width step (data-fit) from which the bar hides it]
  const MORE = [['shuffle', 'Shuffle', 2], ['repeat', 'Repeat', 2], ['dj', 'DJ: switch it up', 2], ['lyrics', 'Lyrics', 3], ['queue', 'Queue', 3], ['devices', 'Connect to a device', 2], ['mini', 'Miniplayer', 1]];
  const moreBtn = q(bar, '.tb-more');
  const moreMenu = mount(el(`
    <div id="tess-more" role="menu" aria-label="More controls" hidden>
      ${MORE.map(([k, label]) => `<button type="button" role="${k === 'shuffle' || k === 'repeat' ? 'menuitemcheckbox' : 'menuitem'}" data-k="${k}" tabindex="-1">${I[k] || I.more}<span>${label}</span><em></em></button>`).join('')}
      <div class="tm-vol">${I.volume}<input type="range" min="0" max="1" step="0.01" aria-label="Volume" tabindex="-1"></div>
      <div class="tm-quality"></div>
    </div>`));
  const moreVol = q(moreMenu, '.tm-vol input');
  moreVol.oninput = () => P.setVolume(Number(moreVol.value));
  function syncMore() {
    const fit = Number(bar.dataset.fit) || 0;
    for (const item of moreMenu.querySelectorAll('button')) {
      const [k, , from] = MORE.find((m) => m[0] === item.dataset.k);
      const own = q(bar, '.tb-' + k);
      item.hidden = fit < from || own.hidden;
      if (k === 'shuffle' || k === 'repeat') {
        const on = own.classList.contains('active');
        item.setAttribute('aria-checked', String(on));
        q(item, 'em').textContent = !on ? 'Off' : own.classList.contains('one') ? 'One' : 'On';
      }
    }
    q(moreMenu, '.tm-vol').hidden = fit < 1;
    moreVol.value = barVol.value;
    q(moreMenu, '.tm-quality').textContent = fit >= 1 ? q(bar, '.tb-quality').textContent : '';
  }
  function closeMore(refocus) {
    const menu = document.getElementById('tess-more');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    moreBtn.setAttribute('aria-expanded', 'false');
    if (refocus) moreBtn.focus();
  }
  const moreItems = () => [...moreMenu.querySelectorAll('button:not([hidden]), .tm-vol:not([hidden]) input')];
  moreBtn.onclick = (e) => {
    if (!moreMenu.hidden) return closeMore();
    syncMore();
    moreMenu.hidden = false;
    moreBtn.setAttribute('aria-expanded', 'true');
    const b = bar.getBoundingClientRect();
    moreMenu.style.bottom = Math.round(innerHeight - b.top + 10) + 'px';
    moreMenu.style.right = Math.max(8, Math.round(innerWidth - b.right)) + 'px';
    // from the keyboard (no pointer), focus goes into the menu
    if (!e.detail) moreItems()[0]?.focus();
  };
  moreMenu.addEventListener('click', (e) => {
    const item = e.target.closest('button[data-k]');
    if (!item) return;
    q(bar, '.tb-' + item.dataset.k).click();
    if (item.dataset.k === 'shuffle' || item.dataset.k === 'repeat') later(200, syncMore);
    else closeMore(e.detail === 0 && !npOpen); // the player, if this opened it, keeps the focus
  });
  moreMenu.addEventListener('keydown', (e) => {
    const all = moreItems(), i = all.indexOf(document.activeElement);
    const to = e.key === 'ArrowDown' ? all[(i + 1) % all.length] : e.key === 'ArrowUp' ? all[(i - 1 + all.length) % all.length]
      : e.key === 'Home' ? all[0] : e.key === 'End' ? all[all.length - 1] : null;
    if (to) { e.preventDefault(); e.stopPropagation(); to.focus(); }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); closeMore(true); }
  });
  listen(document, 'pointerdown', (e) => { if (e.target instanceof Element && !e.target.closest('#tess-more, .tb-more')) closeMore(); }, true);

  // the full-screen player's left pill follows the player's edge
  const pillEdge = window.__tessWin ? q(np, '.tn-pill.tl') : np;
  const npWatch = new ResizeObserver(() => {
    const left = q(np, '.tn-player').offsetLeft;
    // only in the two-column looks: a centred player would drag the pill into the one on the right
    if (left) setVar(pillEdge, '--np-left', Math.max(window.__tessWin ? 24 : 92, left < np.offsetWidth / 4 ? left : 0) + 'px');
  });
  npWatch.observe(q(np, '.tn-player'));
  npWatch.observe(q(np, '.tn-stage'));
  onDispose(() => npWatch.disconnect());
  listen(window, 'resize', () => { closeMore(); if (!window.__tessWin) fitLayout(); });
  onDraw(fitLayout, { selectors: ['.Root__nav-bar', '.Root__main-view', '.Root__right-sidebar', '.Root__top-container', '[data-testid="now-playing-bar"]'], roots: ['.Root__right-sidebar'] });
  // The shared placement timer also covers columns that appear late.
  fitLayout();

  // ---------------- liquid glass ----------------
  // Each floating control gets an SVG filter drawn for its own size and corner radius, used as its backdrop-filter:
  // the page behind it is softened, bent where the rim is curved (refraction through a glass bezel), and a thin
  // specular line catches light on that rim. The middle stays flat so text on it stays readable.
  //
  // The refraction profile, displacement map and specular map are adapted from archisvaze/liquid-glass
  // (https://github.com/archisvaze/liquid-glass):
  //
  //   MIT License. Copyright (c) 2026 Archis Vaze
  //
  //   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
  //   documentation files (the "Software"), to deal in the Software without restriction, including without
  //   limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the
  //   Software, and to permit persons to whom the Software is furnished to do so, subject to the following
  //   conditions: The above copyright notice and this permission notice shall be included in all copies or
  //   substantial portions of the Software.
  //
  //   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
  //   TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL
  //   THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
  //   CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
  //   DEALINGS IN THE SOFTWARE.
  const svgNS = 'http://www.w3.org/2000/svg';
  const glassDefs = document.createElementNS(svgNS, 'svg');
  // Encodes can finish after a visibility change. Inserting a filter is not a Spotify layout change.
  glassDefs.id = 'tess-glass-defs';
  glassDefs.setAttribute('width', '0');
  glassDefs.setAttribute('height', '0');
  glassDefs.style.position = 'absolute';
  mount(glassDefs);
  const IOR = 1.6;
  // dark stays as it is, bright is pressed down: white text on the glass keeps 4.5:1 even over a white page
  const TONE = '0 0.23 0.42 0.54 0.6';
  // how far a ray entering a convex squircle bezel lands from where it went in, sampled from the rim inwards
  function refractionProfile(thickness, bezel, samples = 96) {
    const eta = 1 / IOR;
    const height = (x) => Math.pow(1 - Math.pow(1 - x, 4), 0.25);
    const out = new Float64Array(samples);
    for (let i = 0; i < samples; i++) {
      const x = (i + 0.5) / samples;
      const y = height(x);
      const slope = (height(Math.min(1, x + 0.0001)) - y) / 0.0001;
      const mag = Math.hypot(slope, 1);
      const nx = -slope / mag, ny = -1 / mag;
      const k = 1 - eta * eta * (1 - ny * ny);
      if (k < 0) continue;
      const bend = eta * ny + Math.sqrt(k);
      const dy = eta - bend * ny;
      out[i] = (-bend * nx) * ((y * bezel + thickness) / dy);
    }
    return out;
  }
  // red/green: how far each pixel of the rim samples inwards. specular: the light along the rim.
  function lensMaps(w, h, r, bezel) {
    const profile = refractionProfile(bezel * 1.5, bezel);
    const max = Math.max(1, ...profile.map(Math.abs));
    // These canvases only take CPU pixels and encode them as PNGs. Avoid a round trip to the GPU.
    const context = () => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      return c.getContext('2d', { willReadFrequently: true });
    };
    const map = context(), spec = context();
    const mapData = map.createImageData(w, h), specData = spec.createImageData(w, h);
    const lx = Math.cos(Math.PI / 3), ly = Math.sin(Math.PI / 3);
    // The map is neutral except at the rim. Skip the interior even on a large menu.
    const band = Math.ceil(Math.max(bezel, r));
    const neutral = new Uint32Array(new Uint8Array([128, 128, 0, 255]).buffer)[0];
    const colour = new Uint32Array(mapData.data.buffer), shine = new Uint32Array(specData.data.buffer);
    colour.fill(neutral);
    for (let py = 0; py < h; py++) {
      const skipMid = py >= band && py < h - band && band * 2 < w;
      for (let px = 0; px < w; px++) {
        if (skipMid && px === band) px = w - band;
        const i = (py * w + px) * 4;
        const x = px + 0.5 < r ? px + 0.5 - r : px + 0.5 > w - r ? px + 0.5 - (w - r) : 0;
        const y = py + 0.5 < r ? py + 0.5 - r : py + 0.5 > h - r ? py + 0.5 - (h - r) : 0;
        let nx, ny, fromRim;
        if (x && y) {
          const dist = Math.hypot(x, y);
          nx = x / dist; ny = y / dist; fromRim = r - dist;
        }
        else {
          // along the straight sides the nearest rim is the closest edge
          const l = px + 0.5, t = py + 0.5, right = w - l, bottom = h - t;
          fromRim = Math.min(l, t, right, bottom);
          nx = fromRim === l ? -1 : fromRim === right ? 1 : 0;
          ny = nx ? 0 : fromRim === t ? -1 : 1;
        }
        // The entire straight run between corners samples the same point on the rim profile.
        const repeat = px === band && w > 2 * band;
        if (fromRim < 0 || fromRim >= bezel) {
          if (repeat) px = w - band - 1;
          continue;
        }
        const d = profile[Math.min(profile.length - 1, (fromRim / bezel * profile.length) | 0)] / max;
        mapData.data[i] = 128 - nx * d * 127;
        mapData.data[i + 1] = 128 - ny * d * 127;
        const facing = Math.abs(nx * lx - ny * ly);
        const edge = Math.max(0, 1 - fromRim / 2.2);
        const light = facing * Math.sqrt(edge);
        specData.data[i] = specData.data[i + 1] = specData.data[i + 2] = 255;
        specData.data[i + 3] = 215 * light * light;
        if (repeat) {
          const start = py * w + px, end = (py + 1) * w - band;
          colour.fill(colour[start], start + 1, end);
          shine.fill(shine[start], start + 1, end);
          px = w - band - 1;
        }
      }
    }
    map.putImageData(mapData, 0, 0);
    spec.putImageData(specData, 0, 0);
    return { map: map.canvas, spec: spec.canvas, max };
  }
  const glassCache = new Map();
  let glassSerial = 0;
  // Encode both full-size maps off the main thread. A resize may overtake an earlier encode.
  const encodeMap = (canvas) => new Promise((resolve) => canvas.toBlob(resolve));
  const dropGlass = (v) => {
    v.node.remove();
    v.urls.forEach((url) => URL.revokeObjectURL(url));
  };
  onDispose(() => { glassCache.forEach(dropGlass); glassCache.clear(); });
  const glassPending = new Map();
  async function makeGlass(w, h, r, key) {
    const id = 'tess-glass-' + glassSerial++;
    const short = Math.min(w, h);
    const bezel = Math.max(6, Math.min(16, Math.round(short * 0.28)));
    const maps = lensMaps(w, h, r, bezel);
    const blobs = await Promise.all([encodeMap(maps.map), encodeMap(maps.spec)]);
    if (stale() || blobs.some((b) => !b)) return;
    const [map, spec] = blobs.map((b) => URL.createObjectURL(b));
    const { max } = maps;
    const f = document.createElementNS(svgNS, 'filter');
    f.setAttribute('id', id);
    f.setAttribute('x', '0'); f.setAttribute('y', '0'); f.setAttribute('width', '100%'); f.setAttribute('height', '100%');
    f.setAttribute('color-interpolation-filters', 'sRGB');
    f.innerHTML = `
      <feGaussianBlur in="SourceGraphic" stdDeviation="${short > 48 ? 7 : 5}" edgeMode="duplicate" result="soft"/>
      <feImage href="${map}" x="0" y="0" width="${w}" height="${h}" result="map"/>
      <feDisplacementMap in="soft" in2="map" scale="${Math.min(max * 1.4, short * 0.9).toFixed(1)}" xChannelSelector="R" yChannelSelector="G" result="bent"/>
      <feColorMatrix in="bent" type="saturate" values="1" result="sat"/>
      <feComponentTransfer in="sat" result="rich"><feFuncR type="table" tableValues="${TONE}"/><feFuncG type="table" tableValues="${TONE}"/><feFuncB type="table" tableValues="${TONE}"/></feComponentTransfer>
      <feImage href="${spec}" x="0" y="0" width="${w}" height="${h}" result="spec"/>
      <feBlend in="spec" in2="rich" mode="screen"/>`;
    glassDefs.appendChild(f);
    glassCache.set(key, { id, node: f, urls: [map, spec] });
    // a window drag passes through many sizes: drop the filters nothing uses any more
    if (glassCache.size > 24) {
      const used = new Set([...document.querySelectorAll('.tess-liquid')].map((n) => n.style.getPropertyValue('--tess-lens')));
      for (const [k, v] of glassCache) if (k !== key && !used.has(`url(#${v.id})`)) { dropGlass(v); glassCache.delete(k); }
    }
    return id;
  }
  const GLASS = '#tess-bar, #tess-more, #tess-menu, #global-nav-bar form[role="search"], #tess-spot .ts-panel';
  const glassed = new WeakSet();
  const glassDue = new Set();
  const glassSizes = new WeakMap();
  let glassTimer = 0;
  function drawGlass() {
    glassTimer = 0;
    for (const target of glassDue) {
      // layout size, not the on-screen box: a control mid-way through a scale animation keeps its real size
      const w = target.offsetWidth, h = target.offsetHeight;
      if (!target.isConnected || w < 8 || h < 8) continue;
      const look = getComputedStyle(target);
      // the bar's left end lies under the cover, so the lens is cut for its right one
      const radius = Math.round(Math.min(Math.max(parseFloat(look.borderTopLeftRadius) || 0, parseFloat(look.borderTopRightRadius) || 0), w / 2, h / 2));
      const key = `${w}x${h}r${radius}`;
      glassSizes.set(target, key);
      const apply = (id) => {
        if (id && !stale() && target.isConnected && glassSizes.get(target) === key)
          target.style.setProperty('--tess-lens', `url(#${id})`);
      };
      if (glassCache.has(key)) apply(glassCache.get(key).id);
      else {
        if (!glassPending.has(key)) glassPending.set(key, makeGlass(w, h, radius, key).finally(() => glassPending.delete(key)));
        glassPending.get(key).then(apply);
      }
    }
    glassDue.clear();
  }
  const glassObserver = new ResizeObserver((entries) => {
    for (const { target } of entries) glassDue.add(target);
    // a first size is drawn at once; a size that keeps changing is drawn when it settles
    const fresh = [...glassDue].some((n) => !n.style.getPropertyValue('--tess-lens'));
    clearTimeout(glassTimer);
    glassTimer = setTimeout(drawGlass, fresh ? 0 : 140);
  });
  onDispose(() => { glassObserver.disconnect(); clearTimeout(glassTimer); });
  const applyGlass = (change) => {
    const c = change || fullChange();
    const add = (n) => {
      if (!n || n.nodeType !== 1 || glassed.has(n)) return;
      glassed.add(n);
      n.classList.add('tess-liquid');
      glassObserver.observe(n, { box: 'border-box' });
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
    if (window.__tessWin) return false; // Tess Mini is a Mac app: the in-app miniplayer is used
    if (miniKey && !refresh) return true;
    try {
      const res = await fetch(MINI + '/token', { mode: 'cors' });
      if (!res.ok) return false;
      const body = await res.json();
      if (typeof body.k !== 'string' || !body.k) return false;
      miniKey = body.k;
      nativeMini = true;
      return true;
    } catch { return false; }
  }
  function miniURL(path) { return `${MINI}${path}?k=${encodeURIComponent(miniKey)}`; }
  // `tess status` shows the release that is really running. Only a theme that finished starting says so, and takes it
  // back when it stops (#28). Its own token: reaching Mini here must not switch the player over to Mini.
  let runningKey = '';
  function sayRunning(version) {
    if (runningKey) fetch(`${MINI}/running?k=${encodeURIComponent(runningKey)}`, { method: 'POST', body: version, mode: 'no-cors', keepalive: true }).catch(() => {});
  }
  async function reportRunning() {
    if (window.__tessWin) return;
    try {
      runningKey = (await (await fetch(MINI + '/token', { mode: 'cors' })).json()).k || '';
      if (!stale() && window.__tessReady) sayRunning(String(window.__tessVersion || ''));
    } catch { runningKey = ''; }
  }
  let ownMiniOpening = false;
  async function openMini() {
    try {
      if (!await miniReady(true)) throw new Error('no mini');
      await fetch(miniURL('/toggle'), { mode: 'no-cors' });
      nativeMini = true; pushedLinesFor = ''; pushedLine = null; renderRibbon(); return;
    } catch { nativeMini = false; }
    if (stale()) return;
    if (mini && !mini.closed) { mini.focus(); return; }
    if (!window.documentPictureInPicture) {
      spotifyButton('[data-testid="pip-toggle-button"]')?.click();
      return;
    }
    ownMiniOpening = true;
    try { mini = await documentPictureInPicture.requestWindow({ width: 340, height: 380 }); } finally { ownMiniOpening = false; }
    if (stale()) return mini.close();
    const d = mini.document;
    const css = d.createElement('style');
    css.textContent = MINI_CSS;
    d.head.appendChild(css);
    const stop = miniFace(mini, d.body);
    mini.addEventListener('pagehide', () => { stop(); mini = null; });
  }

  // The small player's face and its wiring, the same in both windows. Returns what stops it. Its timer is the small
  // window's own: that one stays on screen, and keeps time, while Spotify's main window is minimised.
  function miniFace(win, face, each = () => {}) {
    face.innerHTML = `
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
    const mq = (sel) => face.querySelector(sel);
    mq('.m-prev').onclick = previousSong;
    mq('.m-next').onclick = nextSong;
    mq('.m-play').onclick = () => P.togglePlay();
    mq('.m-prog').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); P.seek(Math.round(((e.clientX - r.left) / r.width) * P.getDuration())); afterSeek(); };
    mq('.m-art').ondblclick = () => { window.focus(); openNP('lyrics'); };
    let title = '';
    const sync = () => {
      if (win.closed) return;
      mq('.m-art img').src = artUrl();
      title = item()?.name || meta().title || '';
      mq('.m-text small').textContent = meta().artist_name || '';
      mq('.m-play').innerHTML = isPlaying() ? I.pause : I.play;
    };
    const tick = () => {
      if (win.closed) return;
      const ms = progress();
      mq('.m-prog i').style.width = Math.min(100, (ms / (P.getDuration() || 1)) * 100) + '%';
      const i = lyrics.lines.length && lyrics.sync !== 'UNSYNCED' ? lineAt(ms + LINE_LEAD_MS) : -1;
      const text = i >= 0 ? lyrics.lines[i].text : '';
      if (mq('.m-lyric').textContent !== text) mq('.m-lyric').textContent = text;
      const strip = win.innerHeight < 200;
      face.classList.toggle('strip', strip);
      // a strip has no room above the controls, so the line takes the title's place, as in Tess Mini
      const head = (strip && text) || title;
      if (mq('.m-text b').textContent !== head) mq('.m-text b').textContent = head;
      each();
    };
    sync();
    tick();
    const id = win.setInterval(tick, 250);
    P.addEventListener('songchange', sync);
    P.addEventListener('onplaypause', sync);
    return () => { win.clearInterval(id); P.removeEventListener('songchange', sync); P.removeEventListener('onplaypause', sync); };
  }

  // Spotify's own miniplayer is a window the app opens for itself, so Tess's stylesheet never reaches it (#174). The
  // face goes over it inside a shadow root: neither side's styles touch the other, and Spotify's view stays underneath.
  let undress = () => {};
  onDispose(() => undress());
  function dressSpotifyMini(win) {
    if (stale() || !win || win.closed || win === mini || win.document.querySelector('.tess-mini, body > .m-art')) return;
    const d = win.document;
    const host = d.createElement('div');
    host.className = 'tess-mini';
    host.style.cssText = 'position:fixed;z-index:2147483647';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>:host{all:initial}${MINI_CSS}</style><div class="m-face over"></div><button class="m-swap"></button>`;
    d.body.appendChild(host);
    const face = root.querySelector('.m-face');
    const swap = root.querySelector('.m-swap');
    let theirs = false;
    let shown = '';
    const show = () => {
      // a video or an advert is Spotify's to show
      const video = !!d.querySelector('[data-testid="video-player-document-pip"]') || item()?.type === 'ad' || String(item()?.uri).startsWith('spotify:ad:');
      const state = `${theirs}${video}`;
      if (state === shown) return;
      shown = state;
      face.hidden = theirs || video;
      swap.hidden = video;
      swap.setAttribute('aria-label', theirs ? "Show Tess's miniplayer" : "Show Spotify's controls");
      swap.title = swap.getAttribute('aria-label');
      swap.innerHTML = theirs ? I.mini : I.more;
    };
    swap.onclick = () => { theirs = !theirs; show(); };
    const stop = miniFace(win, face, show);
    const off = () => { stop(); host.remove(); };
    win.addEventListener('pagehide', off);
    undress = off;
  }
  if (window.documentPictureInPicture) {
    listen(documentPictureInPicture, 'enter', (e) => {
      const own = ownMiniOpening, win = e.window;
      later(0, () => { if (!own) dressSpotifyMini(win); });
    });
    // one may already be open when the theme starts
    later(0, () => dressSpotifyMini(documentPictureInPicture.window));
  }

  const MINI_CSS = `
    *{box-sizing:border-box;margin:0}
    html,body{height:100%;background:#0b0b0e;color:#fff;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI Variable Text","Segoe UI",sans-serif;overflow:hidden;user-select:none}
    .m-face{position:fixed;inset:0;background:#0b0b0e;color:#fff;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI Variable Text","Segoe UI",sans-serif;overflow:hidden;user-select:none}
    [hidden]{display:none!important}
    button:hover{opacity:.82}
    button:focus-visible{outline:2px solid #fff;outline-offset:2px;border-radius:999px}
    .m-swap{position:fixed;top:10px;right:10px;width:30px;height:30px;border-radius:999px;background:rgba(20,20,24,.6);box-shadow:inset 0 0 0 1px rgba(255,255,255,.18)}
    .over .m-lyric{right:52px}
    .over.strip .m-glass{right:46px}
    .strip:not([hidden])~.m-swap{top:calc(50% - 15px);right:8px}
    .m-art{position:absolute;inset:0}
    .m-art img{width:100%;height:100%;object-fit:cover;display:block}
    .m-glow{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.25),transparent 30%,transparent 45%,rgba(0,0,0,.55))}
    .m-lyric{position:absolute;left:16px;right:16px;top:14px;font-weight:750;font-size:17px;line-height:1.25;text-shadow:0 2px 14px rgba(0,0,0,.6);transition:opacity .3s}
    .m-lyric:empty{opacity:0}
    .m-glass{position:absolute;left:10px;right:10px;bottom:10px;padding:12px 14px 10px;border-radius:22px;
      background:linear-gradient(180deg,rgba(255,255,255,.16),rgba(255,255,255,.06));
      -webkit-backdrop-filter:blur(26px) saturate(1.2);backdrop-filter:blur(26px) saturate(1.2);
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
    .strip .m-lyric{display:none}
    .strip .m-glass{top:8px;bottom:8px;left:8px;right:8px;display:grid;grid-template-columns:1fr auto;grid-template-rows:auto auto;align-items:center;column-gap:12px;padding:8px 14px}
    .strip .m-prog{grid-column:1/-1;margin:6px 0 0}
    .strip .m-ctl{gap:18px;grid-area:1/2}
  `;

  // ---------------- lyrics (Spotify's own, time-synced) ----------------
  let lyrics = { uri: null, sync: 'NONE', lines: [] };
  let clearLyrics = 0;
  let lastLine = -2;
  const linesEl = q(np, '.tn-lines');
  const noteEl = q(np, '.tn-note');

  // a user's fixes to fallback lyrics, kept per track so his version wins every later play
  const lyricEdits = savedObject('tess:lyricEdits');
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
      // [offset:n] in the file moves every line n ms earlier
      const early = Number(j.syncedLyrics.match(/^\[offset:\s*([+-]?\d+)\]/m)?.[1]) || 0;
      let open = null;
      for (const raw of j.syncedLyrics.split('\n')) {
        const m = raw.match(/\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)/);
        if (!m) continue;
        const start = Math.max(0, (+m[1] * 60 + +m[2]) * 1000 - early), text = m[3].trim();
        // a blank line marks where the singing stops: the words before it must not be spread over the break
        if (open) { open.end = start; open = null; }
        if (text) out.push(open = { start, text });
      }
      if (open) open.end = P.getDuration();
      return out.length ? out : null;
    } catch { return null; }
  }

  // Asked once a song and held for the session, and for the next one before it starts: the words are there with the music.
  const lyricAnswers = new Map();
  function spotifyLyrics(uri) {
    let p = lyricAnswers.get(uri);
    if (p) return p;
    // a request that never settles would leave the stage on its cleared, half-empty state for good
    p = within(8000, Spicetify.CosmosAsync.get(
      `https://spclient.wg.spotify.com/color-lyrics/v2/track/${uri.split(':')[2]}?format=json&vocalRemoval=false&market=from_token`
    ));
    lyricAnswers.set(uri, p);
    if (lyricAnswers.size > 30) lyricAnswers.delete(lyricAnswers.keys().next().value);
    // only real words are remembered; anything else is asked again
    p.then((res) => { if (!res?.lyrics?.lines?.length) lyricAnswers.delete(uri); }, () => lyricAnswers.delete(uri));
    return p;
  }
  function lyricsAhead() {
    if (document.hidden) return;
    try {
      const next = queueNow().coming[0]?.uri;
      if (next?.startsWith('spotify:track:')) spotifyLyrics(next).catch(() => {});
    } catch { /* no queue to read: the words are fetched when the song starts */ }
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
    // Keep the existing layout until the replacement lyrics resolve.
    q(np, '.tn-nolyr').hidden = true;
    linesEl.innerHTML = '';
    noteEl.textContent = '';
    lastLine = -2;
    let res = null;
    try { res = await spotifyLyrics(uri); } catch {}
    later(1500, lyricsAhead);
    // the player item can flicker empty between reads; a momentarily unreadable item is still this track —
    // only a DIFFERENT uri means the song really moved on
    const curUri = item()?.uri;
    if (curUri === uri || !curUri) {
      const raw = res?.lyrics?.lines || [];
      let lines = raw.map((l, i) => ({
        start: Number(l.startTimeMs),
        end: Number(l.endTimeMs) > Number(l.startTimeMs) ? Number(l.endTimeMs) : Number(raw[i + 1]?.startTimeMs ?? duration()),
        text: (l.words || '').trim(),
        // Spotify sends word/syllable timings on some tracks; keep them so the highlight can move word by word
        syllables: Array.isArray(l.syllables) && l.syllables.length
          ? l.syllables.map((s) => ({ start: Number(s?.startTimeMs ?? NaN), text: String(s?.words || '') }))
          : null,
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
  let sideSeen = true;
  const sideObs = new IntersectionObserver((entries) => {
    const vis = entries.at(-1).isIntersecting;
    if (vis === sideSeen) return;
    sideSeen = vis;
    if (!vis) stopFill(views[1]);
    else if (!npOpen && !document.hidden) updateLyrics(progress());
  }, { root: document });
  sideObs.observe(side);
  onDispose(() => sideObs.disconnect());
  const views = [
    { lines: linesEl, last: -2, wordK: -1, wordLine: -1, active: () => npOpen && np.classList.contains('mode-lyrics') },
    { lines: q(side, '.tsl-lines'), last: -2, wordK: -1, wordLine: -1, active: () => side.isConnected && !side.hidden && sideSeen && !npOpen && !html.classList.contains('tess-side-lyrics-off') && html.getAttribute('data-tess-sheet') !== 'closed' },
  ];
  q(side, '.tsl-open').onclick = () => openNP('lyrics');

  // Roughly how long a word takes to sing, in syllables: vowel groups in Latin script, letters in others.
  const syllables = (word) => {
    const latin = word.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
    if (latin) return Math.max(1, (latin.replace(/(?<=[^aeiouy])e$/, '').match(/[aeiouy]+/g) || []).length);
    return Math.max(1, (word.match(/\p{L}/gu) || []).length);
  };
  // Some responses split syllables at spaces, others omit the spaces entirely. Keep the line's own
  // punctuation and spacing. A partial or out-of-order timing list must never change the words.
  // Each piece has the moment it starts and the moment it has been sung; `timed` says those came with the lyrics.
  function linePieces(l) {
    const sy = l.syllables;
    if (sy?.length > 1) {
      let pos = 0, last = l.start;
      const pieces = [];
      for (const { start, text } of sy) {
        const word = text.trim(), at = l.text.indexOf(word, pos);
        if (!word || at < 0 || !Number.isFinite(start) || start < last || start >= l.end || l.text.slice(pos, at).trim()) break;
        pieces.push({ text: l.text.slice(pos, at + word.length), start });
        last = start;
        pos = at + word.length;
      }
      if (pieces.length === sy.length && pos === l.text.length) {
        // no end comes with a syllable: it lasts until the next one, but not across a long break
        pieces.forEach((p, i) => { p.end = Math.min(pieces[i + 1]?.start ?? l.end, p.start + 600 + 700 * syllables(p.text)); });
        return { pieces, timed: true };
      }
    }
    // Only the line is timed. The time to the next line often holds a breath or a break, so spreading the words
    // over all of it ran late. They are spread over the time the line takes to sing, long words getting longer.
    const words = l.text.match(/\S+\s*/g) || [];
    const units = words.map(syllables);
    if (units.length) units[units.length - 1] += 1; // the last word is held
    const total = units.reduce((a, b) => a + b, 0);
    const sung = Math.min(Math.max(1, l.end - l.start) * 0.95, 500 + 450 * total);
    let done = 0;
    return { timed: false, pieces: words.map((text, i) => {
      const start = l.start + (sung * done) / total;
      done += units[i];
      return { text, start, end: l.start + (sung * done) / total };
    }) };
  }

  // Full screen and in the side card, each word fills from left to right over the time it is sung. The browser runs
  // the fill itself, so it is smooth between clock ticks; the clock only puts it right after a seek, pause or stall.
  let fillTimer = 0;
  const stopFillTimer = () => { clearTimeout(fillTimer); fillTimer = 0; };
  // Paused fills on the document timeline still hold their detached words and click handlers.
  onDispose(() => views.forEach(stopFill));
  function stopFill(v) {
    if (v === views[0]) stopFillTimer();
    for (const a of v.fill || []) a.cancel();
    v.fill = null;
    v.fillLine = null;
  }
  function fillWords(v, node, ms, playing) {
    if (v === views[0]) stopFillTimer();
    if (reduced.matches || !node?._words) { stopFill(v); return; }
    const from = node._starts[0];
    if (v.fillLine !== node) {
      stopFill(v);
      v.fillLine = node;
      v.fill = node._words.map((w, i) => {
        const start = node._starts[i] - from;
        const end = Math.max(80, node._ends[i] - node._starts[i]);
        // ~24 steps/s over the feathered 20% gradient edge looks smooth while cutting main-thread text repaints 2.5x.
        const steps = Math.max(4, Math.min(36, Math.round(end / 42)));
        const a = w.animate([{ backgroundPositionX: '100%' }, { backgroundPositionX: '0%' }],
          { delay: start, duration: end, easing: `steps(${steps})`, fill: 'both' });
        a._start = start;
        a._end = start + end;
        a.pause();
        return a;
      });
    }
    const at = ms - from;
    let nextStart = Infinity;
    for (const a of v.fill) {
      // Only run the word currently filling (within 40 ms of its start) instead of ticking waiting words at 60 fps.
      const run = playing && at >= a._start - 40 && at < a._end;
      if (playing && a._start - 40 > at && a._start - at < nextStart) nextStart = a._start - at;
      // left alone while it agrees with the player, so a tick never makes it stutter
      if (!run || a.playState !== 'running' || Math.abs(a.currentTime - at) > 80) a.currentTime = at;
      if (run && a.playState !== 'running') a.play();
      else if (!run && a.playState === 'running') { a.pause(); a.currentTime = at; }
    }
    if (v === views[0] && playing && !document.hidden && nextStart < 300) {
      fillTimer = later(Math.max(16, Math.ceil(nextStart - 16)), () => {
        fillTimer = 0;
        if (npOpen && !document.hidden && isPlaying() && v.fillLine === node) {
          fillWords(v, node, progress() + syncOffset() * 1000 + WORD_LEAD_MS, true);
        }
      });
    }
  }

  // The side panel normally wakes once a second and full screen every 80 ms. The next line or word on screen needs a
  // wake-up of its own, at the moment it is due.
  let wordTimer = 0;
  const stopWordTimer = () => { clearTimeout(wordTimer); wordTimer = 0; };
  onDispose(stopWordTimer);
  listen(document, 'visibilitychange', () => { if (document.hidden) stopWordTimer(); });

  function renderLyrics() {
    np.classList.toggle('unsynced', lyrics.sync === 'UNSYNCED');
    side.classList.toggle('unsynced', lyrics.sync === 'UNSYNCED');
    side.hidden = !lyrics.lines.length;
    // no lyrics: a small note in the corner, and the record, artwork or video takes the whole stage instead
    const none = !lyrics.lines.length && lyrics.sync !== 'LOADING';
    if (none !== np.classList.contains('no-lyrics')) changeStage(() => np.classList.toggle('no-lyrics', none));
    q(np, '.tn-nolyr').hidden = !none;
    noteEl.textContent = '';
    for (const v of views) {
      stopFill(v);
      clearTimeout(v.resume);
      v.manualUntil = 0;
      v.place = true;
      v.lines.innerHTML = '';
      v.lines.style.transform = v.lines.style.transition = '';
      v.last = -2;
      v.wordK = -1;
      v.wordLine = -1;
      for (let li = 0; li < lyrics.lines.length; li++) {
        const l = lyrics.lines[li];
        const isGap = !l.text || /^♪+$/.test(l.text.replace(/\s/g, ''));
        const line = el(`<div class="tn-line${isGap ? ' gap' : ''}"></div>`);
        if (isGap || lyrics.sync === 'UNSYNCED') {
          line.textContent = isGap ? '• • •' : l.text;
        } else {
          // one span per timed syllable/word; line-synced lines spread their words evenly over the line instead
          const { pieces, timed } = linePieces(l);
          for (const piece of pieces) {
            const w = document.createElement('span');
            w.className = 'tn-word';
            w.textContent = piece.text;
            // a word with its own time jumps there; otherwise the line's own click takes over
            if (timed) {
              w.classList.add('timed');
              w.onclick = (e) => { e.stopPropagation(); P.seek(Math.round(piece.start) + 1); afterSeek(); };
            }
            line.appendChild(w);
            (line._words ||= []).push(w);
            (line._starts ||= []).push(piece.start);
            (line._ends ||= []).push(piece.end);
          }
          if (line._words) line.style.whiteSpace = 'pre-wrap';
        }
        if (lyrics.sync !== 'UNSYNCED') line.onclick = () => { P.seek(l.start + 1); afterSeek(); };
        // fallback lyrics are the user's to fix: double-click edits the words and lets the timing be nudged
        if (lyrics.editable && !isGap) {
          line.title = 'Double-click to fix this line';
          line.ondblclick = () => editLyricLine(line, li, l);
        }
        v.lines.appendChild(line);
      }
    }
    syncLabel(); // a hand scroll of the old lines is over, so the pill says so
    lastLine = -2;
    renderRibbon();
    updateLyrics(progress());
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
    lineEl._starts = lineEl._words = null;
    views.forEach(stopFill);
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
    const dur = duration() || 1;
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
    const i = lyrics.lines.length ? lineAt(ms + LINE_LEAD_MS) : -1;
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
  // A line takes a moment to scroll into place and brighten, so it sets off that much before it is sung. A word's
  // fill shows at once, and only makes up for the frame it takes to reach the screen.
  const LINE_LEAD_MS = 220, WORD_LEAD_MS = 40;
  // re-sync: a per-song offset you nudge with the ± buttons (remembered)
  // only numbers: a saved string or object stopped startup where the offset is written out
  const syncOffsets = Object.fromEntries(Object.entries(savedObject('tess:lyricSync')).filter(([, v]) => Number.isFinite(v)));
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
    updateLyrics(progress());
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
    if (wordTimer) stopWordTimer();
    ms += syncOffset() * 1000;
    if (!lyrics.lines.length || lyrics.sync === 'UNSYNCED') return;
    if (lastLine === -2) views.forEach((v) => (v.last = -2));
    lastLine = -1;
    const t = ms + WORD_LEAD_MS;
    const i = lineAt(ms + LINE_LEAD_MS);
    pushMiniLyric(i >= 0 ? lyrics.lines[i].text : '');
    // how long until something on screen is due to change
    let due = Infinity, shown = false;
    for (const v of views) {
      if (!v.active()) { stopFill(v); continue; }
      shown = true;
      const nodes = v.lines.children;
      if (i !== v.last) {
        v.last = i;
        // Read layout geometry BEFORE toggling classes/filters so we don't force a synchronous layout recalc (#200).
        const target = nodes[Math.max(i, 0)];
        let shift = null;
        if (target) {
          shift = target.offsetTop;
          // in the small panel card, never scroll past the point where the last line reaches the card's bottom,
          // so the end of a song (and its closing "• • •") still shows the final lyrics instead of empty space
          if (v.lines.classList.contains('tsl-lines')) {
            const win = v.lines.parentElement.clientHeight;
            const start = v.lines.offsetTop;
            shift = Math.max(0, Math.min(shift, v.lines.scrollHeight + start - win + 12));
          }
        }
        const isSide = v.lines.classList.contains('tsl-lines');
        const center = Math.max(i, 0);
        for (let j = 0; j < nodes.length; j++) {
          const lineEl = nodes[j];
          const d = Math.abs(j - center);
          const on = j === i;
          const past = j < i;
          // Side card only shows i-1..i+2 inside its 220px masked window. Full screen shows many more, so every timed line
          // off the current one is softened: sharp lines below three blurred ones read as a fault (#318).
          const blurD = !on && (isSide ? (j >= center - 1 && j <= center + 2) : d <= 3 || lyrics.sync !== 'UNSYNCED') ? String(Math.min(d, 3)) : '';
          const far = d > 3;
          if (lineEl.classList.contains('on') !== on) lineEl.classList.toggle('on', on);
          if (lineEl.classList.contains('past') !== past) lineEl.classList.toggle('past', past);
          if (lineEl.classList.contains('far') !== far) lineEl.classList.toggle('far', far);
          if ((lineEl.dataset.d || '') !== blurD) {
            if (blurD) lineEl.dataset.d = blurD;
            else delete lineEl.dataset.d;
          }
        }
        if (shift !== null) {
          v.lastShift = shift;
          if (!(v.manualUntil > performance.now())) {
            // lines that were not on screen are already in place when they come: only following the song glides (#377)
            if (v.place) v.lines.style.transition = 'none';
            v.lines.style.transform = `translateY(${-shift}px)`;
            if (v.place) {
              getComputedStyle(v.lines).transform; // the place is taken before the glide comes back
              v.lines.style.transition = '';
              v.place = false;
            }
          }
        }
      }
      if (i < 0) stopFill(v);
      else fillWords(v, nodes[i], t, isPlaying());
      if (i >= 0) {
        const node = nodes[i];
        const starts = node?._starts;
        if (starts && starts.length) {
          // highlight each word/syllable as its time passes; only touch the spans that changed
          let k = 0;
          while (k < starts.length && starts[k] <= t) k++;
          // Full screen has its own 250 ms clock and fill timer; the side card wakes here to start each word's fill.
          if (v !== views[0] && starts[k] > t) due = Math.min(due, starts[k] - t);
          if (v.wordLine !== i || v.wordK !== k) {
            const ws = node._words;
            if (v.wordLine !== i) {
              for (let w = 0; w < ws.length; w++) ws[w].classList.toggle('sung', w < k);
            } else if (k > v.wordK) {
              for (let w = Math.max(0, v.wordK); w < k; w++) ws[w].classList.add('sung');
            } else {
              for (let w = k; w < v.wordK; w++) ws[w].classList.remove('sung');
            }
            v.wordLine = i;
            v.wordK = k;
          }
        }
      }
    }
    // the next line is due its whole lead early, which a wake-up for the next word alone would miss
    const nextLine = lyrics.lines[i + 1]?.start - ms - LINE_LEAD_MS;
    if (nextLine > 0) due = Math.min(due, nextLine);
    if (shown && due < 1100 && !document.hidden && isPlaying()) {
      wordTimer = later(Math.max(16, Math.ceil(due)), () => {
        wordTimer = 0;
        if (!document.hidden && isPlaying()) updateLyrics(progress());
      });
    }
  }

  // Spotify swaps its cover for a tall Canvas it often can't play here; Tess always shows the square cover,
  // with the Canvas looping inside it in Video mode when the setting is on, like Apple Music's animated artwork.
  const coverWrap = el(`
    <div class="tess-cover-wrap">
      <div class="tess-disc">
        <button class="tess-side-cover" aria-label="Open full screen player"><img alt=""><video class="tess-video" muted loop playsinline></video></button>
        ${armMarkup('tn-side')}
      </div>
      <div class="tn-look tess-side-look" role="radiogroup" aria-label="Now Playing panel look"><button data-look="cover">Artwork</button><button data-look="canvas">Video</button><button data-look="vinyl">Vinyl</button></div>
      <button class="tess-side-mini" aria-label="Spotify's miniplayer" title="Spotify's miniplayer" hidden>${I.mini}</button>
    </div>`);
  const sideCover = q(coverWrap, '.tess-side-cover');
  const film = q(np, '.tn-cover video'), preview = q(sideCover, 'video');
  let previewVisible = false, heroVisible = false, heroVideo = null;
  function setFilmPlaying(video, wanted) {
    if (!video?.dataset.fileId) return;
    if (wanted) { if (video.paused) video.play().catch(() => {}); }
    else if (!video.paused) video.pause();
  }
  // The artist header moves independently of the song, but never behind the player.
  function syncHero() {
    setFilmPlaying(heroVideo, heroVisible && heroVideo?.isConnected && !npOpen && !document.hidden);
  }
  function syncFilms() {
    const playing = isPlaying() && !document.hidden;
    setFilmPlaying(film, playing && npOpen && filmShows());
    setFilmPlaying(preview, playing && !npOpen && previewVisible && sideCover.isConnected && sideCover.classList.contains('has-canvas'));
    syncHero();
  }
  const previewObserver = new IntersectionObserver(entries => {
    previewVisible = entries.at(-1).isIntersecting;
    syncFilms();
  }, { root: document });
  previewObserver.observe(sideCover);
  onDispose(() => previewObserver.disconnect());
  listen(document, 'visibilitychange', syncFilms);
  // Spotify offers its miniplayer on the cover this one replaces, and on the bar Tess hides (#174)
  const sideMini = q(coverWrap, '.tess-side-mini');
  const offerMini = () => { sideMini.hidden = !spotifyButton('[data-testid="pip-toggle-button"]'); };
  sideMini.onclick = () => spotifyButton('[data-testid="pip-toggle-button"]')?.click();
  coverWrap.addEventListener('pointerenter', offerMini);
  const sideDisc = q(coverWrap, '.tess-disc');
  const sideVinyl = () => coverWrap.classList.contains('vinyl');
  sideArm = createArm(sideDisc, q(coverWrap, '.tn-arm'), sideVinyl);
  createRecord(sideDisc, sideCover, sideVinyl);
  bindLookButtons(coverWrap);
  onDispose(() => coverWrap.remove());
  onDispose(() => document.querySelectorAll('.tess-npv-root, .tess-npv-col').forEach((n) => n.classList.remove('tess-npv-root', 'tess-npv-col')));
  let sideCoverSync = 0;
  function syncSideCover() {
    const syncId = ++sideCoverSync;
    offerMini();
    setArt(q(sideCover, 'img'), artUrl());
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
        syncFilms();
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
    if (!/^(Expand Now Playing view|Lyrics|Open lyrics|Show lyrics)$/i.test(label) || b.closest('#tess-bar, #tess-np, .tess-side-lyrics')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    openNP('lyrics');
  }, true);
  listen(document, 'click', (e) => {
    if (!(e.target instanceof Element) || !e.target.closest('.Root__right-sidebar-peek [data-testid="cover-art-slot"], .tess-side-cover')) return;
    e.preventDefault();
    e.stopPropagation();
    openNP('lyrics', sideDisc);
  }, true);

  // Spotify lays its own header strip over the top of the panel, above the Artwork / Video / Vinyl switch: the first
  // child of the panel's inner box, with the switch in a later one. Found by that shape (no names, which are
  // translated, and no hit test, which the strip can slip past), then marked so only its buttons take clicks.
  const freeSwitch = () => {
    for (let a = coverWrap; a.parentElement; a = a.parentElement) {
      if (a.parentElement.parentElement?.id !== 'Desktop_PanelContainer_Id') continue;
      const strip = a.parentElement.firstElementChild;
      if (strip !== a && !strip.hasAttribute('data-tess-npv-head')) strip.setAttribute('data-tess-npv-head', '');
      return;
    }
  };

  // Put the Tess lyrics card in place of Spotify's preview, and make the cover open the full-screen player.
  const placeSidePanel = () => {
    freeSwitch();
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
      // after placing: a fresh copy (a live update) may get no further redraw to free the switch in
      if (root.firstElementChild !== coverWrap) { root.prepend(coverWrap); freeSwitch(); applyNpStyle(); applyGlass(); syncSideCover(); }
      // after "Switch to video" Spotify plays the music video here; let it show, framed like the cover
      const videoMode = [...column.querySelectorAll('button')].some((b) => /switch to audio/i.test(b.textContent || b.getAttribute('aria-label') || ''));
      root.classList.toggle('tess-mv-mode', videoMode);
    }
  };
  onDraw(placeSidePanel, { roots: ['.Root__right-sidebar-peek'] });
  // after the step above, which marks the column it looks in
  onDraw(markSideMarquee, { roots: ['.Root__right-sidebar-peek'], attrs: ['href'] });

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
  // Each video has its own MediaSource. Share the bytes on demand so the first frame
  // never waits for the full clip, and a slower reader can catch up from segment zero.
  const canvasDownloads = new Map();
  async function canvasClip(fileId, signal) {
    const cached = recallCanvas(fileId);
    if (cached) return { length: cached.buffers.length, segment: i => cached.buffers[i] };
    let m = manifestCache.get(fileId);
    if (!m) {
      m = await Spicetify.CosmosAsync.get(`https://spclient.wg.spotify.com/manifests/v9/json/sources/${fileId}/options/supports_drm`);
      signal.throwIfAborted();
      manifestCache.set(fileId, m);
      if (manifestCache.size > 40) manifestCache.delete(manifestCache.keys().next().value);
    }
    const c = m.contents[0];
    const profile = c.profiles
      .filter((p) => p.file_type === 'webm' && p.video_codec === 'vp9' && p.video_height <= 1280)
      .sort((a, b) => b.video_height - a.video_height)[0];
    if (!profile) return null;
    const base = m.base_urls[0];
    const fill = (tpl, ts) => base + tpl.replace('{{profile_id}}', profile.id).replace('{{file_type}}', 'webm').replace('{{segment_timestamp}}', ts);
    const urls = [fill(m.initialization_template)];
    for (let t = 0; t * 1000 < c.end_time_millis; t += c.segment_length) urls.push(fill(m.segment_template, t));

    const buffers = [], requests = [];
    let bytes = 0, saved = false;
    async function fetchSegment(i) {
      const res = await fetch(urls[i], { signal });
      if (!res.ok) throw new Error(`Canvas segment ${res.status}`);
      const buf = await res.arrayBuffer();
      buffers[i] = buf;
      bytes += buf.byteLength;
      return buf;
    }
    return {
      length: urls.length,
      segment: i => requests[i] ??= fetchSegment(i),
      remember() {
        if (saved) return;
        saved = true;
        rememberCanvas(fileId, buffers, bytes);
      },
    };
  }
  function joinCanvas(fileId, signal) {
    let job = canvasDownloads.get(fileId);
    if (!job) {
      const ctrl = new AbortController();
      job = { ctrl, users: 0, ready: canvasClip(fileId, ctrl.signal) };
      canvasDownloads.set(fileId, job);
    }
    job.users++;
    // One video can go away while another still needs the pending response.
    let stop;
    const left = new Promise(resolve => { stop = resolve; });
    function leave() {
      if (!stop) return;
      signal.removeEventListener('abort', leave);
      stop(null);
      stop = null;
      if (--job.users === 0) {
        canvasDownloads.delete(fileId);
        job.ctrl.abort();
      }
    }
    signal.addEventListener('abort', leave);
    return {
      ready: Promise.race([job.ready, left]),
      segment: (clip, i) => Promise.race([clip.segment(i), left]),
      leave,
    };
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
    const download = joinCanvas(fileId, ctrl.signal);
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
        // The player and preview start through syncFilms once marked, the header once placed.
        // Never leave autoplay set on a reused element while a new clip loads out of view.
        if (video !== film && video !== preview && video !== heroVideo) video.play().catch(() => {});
        onState?.(true);
        settle(true);
      };
      (async () => {
        try {
          const clip = await download.ready;
          if (!clip || !current()) return settle(false);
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
          const firstPlayable = Math.min(1, clip.length - 1);
          for (let i = 0; i < clip.length; i++) {
            if (!current()) return settle(false);
            const buf = await download.segment(clip, i);
            if (!buf || !(await append(buf))) return settle(false);
            if (i === firstPlayable) start();
          }
          if (!current()) return settle(false);
          if (ms.readyState === 'open') ms.endOfStream();
          if (!started) start();
          clip.remember?.();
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
          download.leave();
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
  let deferDjAlign = false;
  let deferInitialMarquee = false;
  function syncTrack() {
    shownSong = songKey();
    const m = meta();
    const art = artUrl();
    const title = item() ? m.title || item().name || '' : 'Nothing playing';
    bar.classList.toggle('empty', !item());
    np.classList.toggle('empty', !item());
    const names = songNames(title);
    setArt(q(bar, '.tb-art img'), art);
    showNames(q(bar, '.tb-title span'), names.title);
    showNames(q(bar, '.tb-sub span'), names.sub);
    setArt(q(np, '.tn-cover img'), art);
    if (npOpen) changeRecord(art, item()?.uri);
    else {
      const paper = q(np, '.tn-rotor img');
      paper.dataset.song = item()?.uri || '';
      setArt(paper, art);
    }
    showNames(q(np, '.tn-text h2'), names.title);
    showNames(q(np, '.tn-text p span'), names.sub);
    loadArt(art).then((img) => {
      if (stale() || artUrl() !== art) return;
      npArt = img;
      html.style.setProperty('--tess-accent', paletteOf(img).accent);
      relight();
      if (npOpen) setBackdrop(img, true);
      // ready before the player is opened, in two short steps while nothing else goes on: worked out as it opens, the first
      // one drops frames on a slow laptop
      else idle(() => { if (npArt !== img) return; roomOf(img); idle(() => { if (npArt === img) roomPicture(img, artCentre(true)); }); });
    });
    const video = q(np, '.tn-cover video');
    const uri = item()?.uri;
    if (npOpen && np.classList.contains('has-canvas')) changeStage(() => np.classList.remove('has-canvas'));
    else np.classList.remove('has-canvas');
    const wantsCanvas = npLook() === 'canvas';
    const stillWanted = () => !stale() && item()?.uri === uri && wantsCanvas === (npLook() === 'canvas');
    (wantsCanvas ? songVideo(uri) : Promise.resolve('')).then((fileId) => {
      if (!stillWanted()) return;
      const markCanvas = (ok) => {
        if (!stillWanted()) return;
        const show = ok && video.dataset.fileId === fileId && settings.coverVideo && settings.npStyle !== 'vinyl';
        if (npOpen && show !== np.classList.contains('has-canvas')) changeStage(() => np.classList.toggle('has-canvas', show));
        else np.classList.toggle('has-canvas', show);
        syncFilms();
      };
      playCanvas(video, fileId, markCanvas).then(markCanvas);
    });
    loadLyrics();
    renderFlow();
    markDjCard();
    syncSideCover();
    syncState();
    if (typeof deferInitialMarquee === 'undefined' || !deferInitialMarquee) requestAnimationFrame(fitMarquees);
    watchSongDetails();
  }

  function syncState() {
    const playing = isPlaying();
    // only touch the page when something actually changed
    const setHTML = (n, h) => { if (n.dataset.v !== h) { n.dataset.v = h; n.innerHTML = h; } };
    setHTML(q(bar, '.tb-play'), playing ? I.pause : I.play);
    setHTML(q(np, '.tn-play'), playing ? I.pause : I.play);
    np.classList.toggle('paused', !playing);
    if (playing && !html.classList.contains('tess-playing')) stirAmbient();
    html.classList.toggle('tess-playing', playing);
    refreshRecords();
    syncFilms();
    runClock();
    if (npOpen) npArm.place(progress());
    else placeSideArm();
    const shuffle = safe(() => P.getShuffle(), false);
    const repeat = safe(() => P.getRepeat(), 0);
    for (const b of [q(bar, '.tb-shuffle'), q(np, '.tn-shuffle')]) b.classList.toggle('active', !!shuffle);
    for (const b of [q(bar, '.tb-repeat'), q(np, '.tn-repeat')]) {
      b.classList.toggle('active', repeat > 0);
      b.classList.toggle('one', repeat === 2);
    }
    const saved = isSaved();
    for (const b of [q(bar, '.tb-heart'), q(np, '.tn-heart')]) {
      b.classList.toggle('active', saved);
      setHTML(b, saved ? I.saved : I.unsaved);
      mark(b, 'aria-label', saved ? 'Saved — change where it is saved' : 'Add to playlist');
    }
    const vol = safe(() => P.getVolume(), 0);
    barVol.value = vol;
    npVol.value = vol;
    fillVolume(barVol);
    fillVolume(npVol);
    const quality = document.querySelector('[data-testid="context-item-info-quality"]')?.textContent?.trim() || '';
    if (q(bar, '.tb-quality').textContent !== quality) q(bar, '.tb-quality').textContent = quality;
    if (q(np, '.tn-quality').textContent !== quality) q(np, '.tn-quality').textContent = quality;
    syncDj();
  }
  function syncDj() {
    const b = q(bar, '.tb-dj'), sd = item() ? stockDj() : null;
    const moved = sd !== djAnchor || (sd && b.hidden);
    if (b.hidden !== !sd) b.hidden = !sd;
    if (!sd) { if (djAnchor && !deferDjAlign) alignDj(); return; }
    const svg = sd.querySelector('svg')?.outerHTML || '';
    if (b.dataset.icon !== svg) { b.dataset.icon = svg; b.innerHTML = svg; }
    b.style.setProperty('--dj', sd.style.backgroundColor || '');
    // Size changes are covered by ResizeObserver. A play/pause alone never moves the button.
    if (moved && !deferDjAlign) alignDj();
  }

  // Spotify anchors its popovers to its own hidden DJ button, so nudges like the "Want different
  // music?" hint pop up pointing at thin air. Slide the invisible stock button onto Tess's copy —
  // anything anchored to it then lands where the button is actually seen. Reset the accumulated
  // offset whenever React swaps in a fresh button node so transforms never double-count.
  let djShift = { x: 0, y: 0 };
  let djAnchor = null;
  function alignDj() {
    const sd = item() ? stockDj() : null, b = q(bar, '.tb-dj');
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
  const djSize = new ResizeObserver(alignDj);
  djSize.observe(bar);
  djSize.observe(q(bar, '.tb-tools'));
  onDispose(() => djSize.disconnect());
  onDraw(alignDj, { roots: ['[data-testid="now-playing-bar"]'], selectors: ['[data-testid="now-playing-bar"]'], attrs: ['aria-label'] });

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
  const FILLED_ICONS = new Set(['Now playing view']);
  const stockSel = [...STOCK_ICONS.keys()].map((l) => `button[aria-label="${l}"]`).join(',')
    + ', button[aria-label^="Play"], button[aria-label^="Pause"], button[aria-label*="lyrics" i]';
  const isStockButton = (b) => {
    if (!b || b.tagName !== 'BUTTON') return false;
    const l = b.getAttribute('aria-label');
    return !!l && (STOCK_ICONS.has(l) || l.startsWith('Play') || l.startsWith('Pause') || /lyrics/i.test(l));
  };
  const stockIcons = new Map();
  const stockSvgTemplates = new Map();
  const stockSvgFor = (key, w, body, fill) => {
    const k = `${key}|${w}`;
    let tmpl = stockSvgTemplates.get(k);
    if (!tmpl) {
      tmpl = el(ico(w, w, body, fill));
      tmpl.dataset.tessIco = key;
      tmpl.setAttribute('aria-hidden', 'true');
      stockSvgTemplates.set(k, tmpl);
    }
    return tmpl.cloneNode(true);
  };
  const dropStockButton = (b) => {
    const previous = stockIcons.get(b);
    if (!previous) return;
    previous.orig.removeAttribute('data-tess-orig-ico');
    b.removeAttribute('data-tess-stock');
    previous.icon.remove();
    stockIcons.delete(b);
  };
  const styleStockButton = (b, known = false) => {
    if (!b || !b.isConnected) { dropStockButton(b); return false; }
    const previous = stockIcons.get(b);
    if (b.closest(TESS_OWNED) || (!known && !isStockButton(b))) { dropStockButton(b); return false; }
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
      const next = stockSvgFor(key, w, body, fill);
      if (icon) {
        for (const attr of icon.getAttributeNames()) icon.removeAttribute(attr);
        for (const { name, value } of next.attributes) icon.setAttribute(name, value);
        icon.replaceChildren(...next.childNodes);
      } else {
        icon = next;
      }
    }
    if (orig.getAttribute('data-tess-orig-ico') !== '1') orig.setAttribute('data-tess-orig-ico', '1');
    if (orig.nextElementSibling !== icon) orig.after(icon);
    if (!b.hasAttribute('data-tess-stock')) b.setAttribute('data-tess-stock', '');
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
    const addButton = (b) => { if (b && (isStockButton(b) || stockIcons.has(b))) candidates.add(b); };
    for (const t of new Set(c.targets)) {
      if (t.nodeType !== 1) continue;
      if (t.tagName === 'BUTTON') addButton(t);
      else addButton(t.closest('button'));
    }
    for (const n of c.added) {
      if (n.tagName === 'BUTTON') addButton(n);
      else {
        const near = n.closest?.('button'); if (near) addButton(near);
        if (n.firstElementChild) for (const b of n.getElementsByTagName('button')) addButton(b);
      }
    }
    for (const n of c.removed) {
      if (n.tagName === 'BUTTON') dropStockButton(n);
      else if (n.firstElementChild) for (const b of n.getElementsByTagName('button')) dropStockButton(b);
    }
    for (const b of candidates) styleStockButton(b);
  }
  onDraw(restyleStockIcons, { roots: ['button'], attrs: ['aria-label'] });
  onDispose(() => {
    for (const [b, { orig, icon }] of stockIcons) {
      orig.removeAttribute('data-tess-orig-ico');
      b.removeAttribute('data-tess-stock');
      icon.remove();
    }
    stockIcons.clear();
  });

  // The bar's progress line moves about a pixel a second, so it is updated only when it would move a whole pixel
  // (checked twice a second, a GPU-only transform change). A smooth 60 fps animation of it, or a width change four
  // times a second, had kept the whole window redrawing for as long as anything played.
  let barScale = -1, progressWidth = 300;
  const line = q(bar, '.tb-prog i'), head = q(bar, '.tb-prog b');
  const progressSize = new ResizeObserver(([entry]) => {
    progressWidth = Math.round(entry.contentRect.width) || 300;
    animateBarProgress();
  });
  progressSize.observe(line.parentElement);
  onDispose(() => progressSize.disconnect());
  function animateBarProgress() {
    const dur = duration() || 1;
    const f = Math.min(1, Math.max(0, progress() / dur));
    const px = Math.round(f * progressWidth);
    if (px === barScale || barScrub !== null) return;
    barScale = px;
    line.style.transform = `scaleX(${f.toFixed(4)})`;
    head.style.transform = `translateX(${px}px)`;
  }
  const checkBarDrift = animateBarProgress;

  const barFill = q(np, '.tn-scrub i'), barKnob = q(np, '.tn-scrub b'), elapsed = q(np, '.tn-cur'), remaining = q(np, '.tn-rem');
  let lastBarFillPct = '';
  function syncProgress() {
    const ms = progress();
    if (npOpen) {
      const dur = duration();
      npArm.place(ms);
      markRibbon(ms);
      if (npHeld === null) {
        // Quantize to ~0.2% (~1 px on a 500 px bar) so 80 ms ticks don't force 12 layouts/sec.
        const pct = (Math.round(Math.min(100, (ms / (dur || 1)) * 100) * 5) / 5).toFixed(2) + '%';
        if (pct !== lastBarFillPct) { lastBarFillPct = pct; barFill.style.width = barKnob.style.left = pct; }
        const cur = fmt(ms), rem = '-' + fmt(Math.max(0, dur - ms));
        if (elapsed.textContent !== cur) elapsed.textContent = cur;
        if (remaining.textContent !== rem) remaining.textContent = rem;
      }
    }
    updateLyrics(ms);
  }

  // The compositor turns the platter. Only the readout, words and needle
  // need the player clock, and Spotify's seek events still update immediately.
  let clockTimer = 0;
  function runClock() {
    if (npOpen && !document.hidden && isPlaying()) {
      // 250 ms (4 Hz) drives the readout, quantized scrubber, arm, and fillWords drift checks;
      // exact line-lead changes still wake via wordTimer.
      if (!clockTimer) clockTimer = later(250, () => {
        clockTimer = 0;
        if (!npOpen || document.hidden || !isPlaying()) return;
        syncProgress();
        runClock();
      });
    } else {
      clearTimeout(clockTimer);
      clockTimer = 0;
    }
  }
  listen(document, 'visibilitychange', runClock);
  onDispose(() => { clearTimeout(clockTimer); clearTimeout(npSleep); });

  let npArt = null, paintedArt, paintedCentre = 0, fade;
  const glow = q(np, '.tn-glow'), previousGlow = glow.cloneNode();
  previousGlow.className = 'tn-previous';
  previousGlow.hidden = true;
  glow.after(previousGlow);
  // where the artwork stands: beside the words, or in the middle without them. The light behind it goes along.
  const artCentre = (opening) => ((opening || np.classList.contains('mode-lyrics')) && !np.classList.contains('no-lyrics') ? 0.26 : 0.5);
  function setBackdrop(img, blend) {
    const centre = artCentre(), moved = img === paintedArt;
    if (moved && centre === paintedCentre && glow.width > 0) return;
    if (blend && paintedArt && glow.width > 0 && !reduced.matches && !document.hidden) {
      // On another skip, start at the colour on screen, even halfway through a fade.
      previousGlow.width = ROOM.wide; previousGlow.height = ROOM.tall;
      const ctx = previousGlow.getContext('2d');
      ctx.globalAlpha = fade ? 1 - Number(getComputedStyle(previousGlow).opacity) : 1;
      ctx.drawImage(glow, 0, 0);
      fade?.cancel();
      previousGlow.hidden = false;
      fade = previousGlow.animate([{ opacity: 1 }, { opacity: 0 }], { duration: moved ? 700 : 2400, easing: 'cubic-bezier(.3,0,.2,1)' });
      fade.onfinish = () => { previousGlow.hidden = true; previousGlow.width = previousGlow.height = 0; fade = null; };
    } else {
      fade?.cancel();
      previousGlow.hidden = true;
      previousGlow.width = previousGlow.height = 0;
      fade = null;
    }
    paintedArt = img;
    paintedCentre = centre;
    if (glow.width !== ROOM.wide) { glow.width = ROOM.wide; glow.height = ROOM.tall; }
    glow.getContext('2d').putImageData(roomPicture(img, centre), 0, 0);
  }

  // Spotify briefly clears the player between songs. Confirm an empty player once,
  // cancelling the check when a new track arrives, even if it is the same song.
  let emptyTimer = 0;
  const cancelEmpty = () => { clearTimeout(emptyTimer); emptyTimer = 0; };
  onDispose(cancelEmpty);
  function confirmEmpty() {
    if (item()) { cancelEmpty(); return false; }
    if (!emptyTimer && songKey() !== shownSong) emptyTimer = later(1000, () => {
      emptyTimer = 0;
      if (!stale() && !document.hidden && !item() && songKey() !== shownSong) {
        syncTrack();
        syncProgress();
        animateBarProgress();
        window.dispatchEvent(new Event('tess:song'));
      }
    });
    return true;
  }
  let songDue = false, trackDirty = false, songAnnounced = false;
  let songWatchTimer = 0, songWatchTries = 0;
  let playerDirty = false, playerQueued = false, queueDirty = false, queueQueued = false;
  // A songchange can arrive alongside Spotify's own player update for the same change, in either order. Both go
  // through one queued pass, and a songchange still redraws the song when its URI did not change (a retried
  // artwork or Canvas lookup). While the pass is queued, the missed-song check stays quiet.
  const onSong = () => {
    songDue = true;
    trackDirty = true;
    songAnnounced = true;
    if (!schedulePlayerSync()) soon(() => { songDue = false; songAnnounced = false; });
  };
  // A loaded song can still be missing its title, artist or artwork for a moment (#220), and its details can
  // arrive without an event. While it is playing and visible, look again every 250 ms until the screen matches;
  // idle, paused and hidden windows do not poll. After ten seconds the slow backup takes over.
  const songDetailsMissing = () => {
    const it = item();
    if (!it) return false;
    const m = meta();
    return !(m.title || it.name) || !m.artist_name || !artUrl();
  };
  const songBehind = () => !!item() && (songKey() !== shownSong || songDetailsMissing());
  function stopSongWatch() {
    songWatchTries = 0;
    if (!songWatchTimer) return;
    clearTimeout(songWatchTimer);
    songWatchTimer = 0;
  }
  function watchSongDetails(startup = false) {
    if (startup) songWatchTries = 0;
    if (songWatchTimer || stale() || document.hidden || songWatchTries >= 40) return;
    if (!startup && (!isPlaying() || !songBehind())) return;
    songWatchTimer = setTimeout(() => {
      songWatchTimer = 0;
      if (stale() || document.hidden || !isPlaying()) return;
      songWatchTries++;
      catchMissedSong();
      watchSongDetails();
    }, 250);
  }
  onDispose(stopSongWatch);
  // The wrapper says nothing about a song that was already loaded when it connected, or whose details came later.
  function catchMissedSong() {
    if (songDue || confirmEmpty()) return;
    if (songKey() !== shownSong) {
      trackDirty = false;
      songWatchTries = 0;
      syncTrack();
      window.dispatchEvent(new Event('tess:song'));
    }
    watchSongDetails();
  }
  function syncPlayerNow() {
    if (stale()) return;
    if (document.hidden) { playerDirty = true; return; }
    const key = songKey();
    const force = trackDirty, announced = songAnnounced;
    trackDirty = false;
    songAnnounced = false;
    if (!confirmEmpty() && (force || key !== shownSong)) {
      const changed = !!item() && key !== shownSong;
      songWatchTries = 0;
      syncTrack();
      if (changed && !announced) window.dispatchEvent(new Event('tess:song'));
    } else {
      syncState();
      renderFlow();
    }
    // Before the wrapper binds, an update can arrive with no item. Keep the startup check alive.
    if (item() && !isPlaying()) stopSongWatch();
    else watchSongDetails();
    syncProgress();
    animateBarProgress();
  }
  function schedulePlayerSync() {
    if (stale()) return false;
    if (document.hidden) { playerDirty = true; return false; }
    if (playerQueued) return true;
    playerQueued = true;
    Promise.resolve().then(() => {
      playerQueued = false;
      songDue = false;
      if (stale()) return;
      if (document.hidden) { playerDirty = true; return; }
      playerDirty = false;
      syncPlayerNow();
    });
    return true;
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
      renderFlow();
      markDjCard();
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
    return ok;
  };
  P.addEventListener('songchange', onSong);
  onDispose(() => P.removeEventListener('songchange', onSong));
  // A change of song also emits onplaypause. Read the final state once at the end of the turn.
  const onPlayPause = () => { schedulePlayerSync(); };
  P.addEventListener('onplaypause', onPlayPause);
  onDispose(() => P.removeEventListener('onplaypause', onPlayPause));
  // Progress/lyrics while music plays, and slow backups for a missed event; idle or hidden does no work.
  every(1000, () => {
    if (npOpen || !isPlaying()) return;
    updateLyrics(progress());
    placeSideArm();
    checkBarDrift();
  });
  every(2000, () => { if (!item() || isPlaying()) catchMissedSong(); });
  // one early look also catches a song that was already loaded before the wrapper connected; it does not repeat
  watchSongDetails(true);
  every(30000, () => { syncState(); if (npOpen) scheduleQueueSync(); });
  // coming back to the window: resume the full-screen Canvas if the player is open (Spotify pauses videos while hidden)
  const resyncPlayer = () => {
    if (stale() || document.hidden) return;
    playerDirty = false; queueDirty = false;
    syncPlayerNow();
    watchSongDetails();
    markDjCard();
    if (npOpen && filmShows() && isPlaying()) q(np, '.tn-cover video').play().catch(() => {});
  };
  listen(document, 'visibilitychange', () => { if (document.hidden) stopSongWatch(); else resyncPlayer(); });
  listen(window, 'online', resyncPlayer);
  followPlayerEvents();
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
    { ready: () => window.TessLink?.graphql.has('canvas'), again: () => {
      syncTrack();
      for (const [uri, url] of libCoverCache) if (!url) libCoverCache.delete(uri);
      resolveMissingCovers();
      retryArtist();
    } },
    { ready: () => Spicetify.Platform.UserAPI, again: () => checkAccount() },
    { ready: () => Spicetify.Platform.LibraryAPI, again: () => {
      safe(followLibrary);
      loadLibrary();
      window.dispatchEvent(new Event('tess:library'));
    } },
    { ready: () => safe(() => Spicetify.Platform?.PlaybackAPI), again: () => syncState() },
    { ready: () => safe(() => Spicetify.Platform?.PlayerAPI), again: () => { followPlayerEvents(); catchMissedSong(); syncState(); renderFlow(); markDjCard(); } },
    { ready: () => window.TessLink?.has('queue'), again: () => { followPlayerEvents(); renderFlow(); markDjCard(); } },
    { ready: () => safe(() => Spicetify.Platform?.RootlistAPI), again: () => { safe(followRootlist); if (!libItems.length) loadLibrary(); } },
    { ready: () => Spicetify.Menu?.Item, again: () => safe(addMenuItem) },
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
  await nextTurn();
  if (stale()) return;
  const KINDS = [
    ['mine', 'Your playlists'], ['others', 'Saved playlists'], ['spotify', 'Made by Spotify'], ['blend', 'Blends'],
    ['album', 'Albums'], ['artist', 'Artists'], ['show', 'Podcasts'], ['audiobook', 'Audiobooks'],
    ['event', 'Events'], ['folder', 'Folders'], ['local', 'Local Files'],
  ];
  const kindOf = (i) => {
    if (i._tessKind) return i._tessKind;
    let k;
    if (i.type === 'playlist') {
      // Spotify generates every Blend in the 37i9dQZF1EJ… id range; trust the uri before the name
      if (i.uri?.startsWith('spotify:playlist:37i9dQZF1EJ')) k = 'blend';
      else {
        const own = (i.owner?.name || i.owner?.displayName || '').toLowerCase();
        if (own === 'spotify') k = / \+ /.test(i.name) ? 'blend' : 'spotify';
        else k = i.isOwnedBySelf ? 'mine' : 'others';
      }
    } else if (i.type === 'album' || i.type === 'pre-release-album') k = 'album';
    else if (i.type === 'concert') k = 'event';
    else if (i.type === 'local-files') k = 'local';
    else if (i.type === 'episode' || i.type === 'show') k = 'show';
    else k = i.type;
    i._tessKind = k;
    return k;
  };
  const libFilter = new Set((() => { try { const saved = JSON.parse(localStorage.getItem('tess:libFilter')); return Array.isArray(saved) ? saved : null; } catch { return null; } })() || KINDS.map((k) => k[0]));
  const saveLibFilter = () => { try { localStorage.setItem('tess:libFilter', JSON.stringify([...libFilter])); } catch {} };

  const timeline = el(`
    <section id="tess-timeline" aria-label="Your Library">
      <div class="tt-bar">
        <label class="tt-search"><svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5"/></svg><input type="search" placeholder="Search" aria-label="Search your library"></label>
        <button class="tt-filter" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor"><path d="M1.5 3h13l-5 6v4.5l-3 1.5V9z"/></svg><span>Show</span><i></i></button>
        <div class="tt-pop" hidden><div class="tt-chips"></div><div class="tt-pop-foot"><button class="tt-all">All</button><button class="tt-none">None</button></div></div>
      </div>
      <div class="tt-list"></div>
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
  // Membership changes replace the list. Renames, pins and covers update the same objects in place.
  let indexedItems = libItems, byLibraryUri = new Map();
  let appliedLibrary = byLibraryUri;
  function libraryIndex() {
    if (indexedItems !== libItems) {
      byLibraryUri = new Map();
      for (const item of libItems) byLibraryUri.set(item.uri, item);
      indexedItems = libItems;
    }
    return byLibraryUri;
  }
  let libApplyCount = 0;
  let libLastApplyMs = 0;
  let libLastSyncAt = 0;
  let libRefreshQueued = false;
  let libRootQueued = false;
  // Everything a row shows, cached per item so a 1,000-item read only re-hashes the items that changed.
  const libItemSig = (it) => [
    it.uri, it.lastPlayedAt || '', it.pinned ? 1 : 0, it.name || '', libImage(it), it._tessFolder || '',
    it.type || '', it.owner?.name || '', it.owner?.displayName || '', it.artists?.[0]?.name || '',
    it._tessUndated ? 1 : 0, it._tessRoot ? 1 : 0, it._tessFallback ? 1 : 0,
  ].join('|');
  const libSigOf = (list) => {
    let s = '';
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      s += (it._tessLibSig || (it._tessLibSig = libItemSig(it))) + '\n';
    }
    return s;
  };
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
    const old = appliedLibrary, now = libraryIndex();
    const changed = [];
    if (old !== now) {
      for (const u of now.keys()) if (!old.has(u)) changed.push(u);
      for (const u of old.keys()) if (!now.has(u)) changed.push(u);
      appliedLibrary = now;
    }
    if (!libSig) libSig = libSigOf(libItems);
    // Scroll position needs no save/restore: both scroll containers have overflow-anchor off, so adding, removing
    // or moving a row leaves scrollTop alone. Reading or writing it here forced a layout of all 1,000 rows.
    renderTimeline();
    resolveMissingCovers();
    libLastApplyMs = performance.now() - t0;
    libApplyCount++;
    if (old.size) window.dispatchEvent(new CustomEvent('tess:library-change', { detail: { uris: changed, count: libItems.length } }));
  }
  function setLibraryItems(all) {
    if (stale()) return;
    if (libBare || !all.length) { libBare = !all.length; placeTimeline(); }
    const sig = libSigOf(all);
    if (sig === libSig) return;
    // Reuse the existing item objects for rows whose data did not change, so their row, group and path caches
    // survive a full LibraryAPI read (only the changed rows need work).
    const prev = libraryIndex();
    libItems = all.map((raw) => {
      const old = prev.get(raw.uri);
      return old && old._tessLibSig === raw._tessLibSig ? old : raw;
    });
    libSig = sig;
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

  // Only request the 300px cover variant when the drawn box is at most 150 CSS px (<= 300px on 2x Retina);
  // keep the original 640px URL everywhere larger and for canonical item signatures.
  self.smallCover = (url) => url.replace(/(scdn\.co\/image\/ab67616d)0000b273/, '$100001e02');
  const libImage = (it, maxPx = 0) => {
    const u = it.images?.[0]?.url || it.images?.[0]?.uri || it.image?.url || (typeof it.image === 'string' ? it.image : '') || '';
    if (u.startsWith('spotify:mosaic:')) return 'https://mosaic.scdn.co/300/' + u.split(':').slice(2).join('');
    const full = u.startsWith('spotify:image:') ? imageUrl(u) : (u.startsWith('http') ? u : '');
    return maxPx > 0 && maxPx <= 150 ? self.smallCover(full) : full;
  };
  const libPathCache = new Map();
  const libPath = (uri) => {
    let p = libPathCache.get(uri);
    if (p !== undefined) return p;
    if (uri === 'spotify:local-files') p = '/collection/local-files';
    else {
      try { p = Spicetify.URI.fromString(uri).toURLPath(true); } catch { const [, t, id] = uri.split(':'); p = `/${t}/${id}`; }
    }
    libPathCache.set(uri, p);
    return p;
  };
  // Today's group label depends on the date, not on every item; compute the day once per update and remember
  // each item's group so a 1,000-row update does not parse 1,000 dates and call toLocaleDateString 1,000 times.
  let libDayKey = 0, libTodayStart = 0;
  const startLibraryDay = () => {
    const now = new Date();
    libDayKey = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
    libTodayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  };
  const forgetLibItem = (it) => { delete it._tessKind; delete it._tessGroup; delete it._tessGroupDay; delete it._tessPlayed; delete it._tessLibSig; };
  const groupOf = (it) => {
    if (it.pinned) return 'Pinned';
    // fallback items with no date anywhere are undated, not unplayed (#212): one neutral group, rootlist order
    if (!it.lastPlayedAt) return it._tessUndated ? 'In your library' : 'More from your library';
    if (!libDayKey) startLibraryDay();
    if (it._tessGroupDay === libDayKey && it._tessGroup !== undefined) return it._tessGroup;
    const then = new Date(it.lastPlayedAt);
    const thenStart = new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime();
    const days = Math.round((libTodayStart - thenStart) / 864e5);
    let g;
    if (days <= 0) g = 'Today';
    else if (days === 1) g = 'Yesterday';
    else if (days < 7) g = 'This week';
    else if (days < 31) g = 'This month';
    else g = then.getFullYear() === new Date(libTodayStart).getFullYear() ? then.toLocaleDateString(undefined, { month: 'long' }) : String(then.getFullYear());
    it._tessGroupDay = libDayKey;
    it._tessGroup = g;
    return g;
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
      let dirty = false;
      if (r.name && r.name !== it.name) { it.name = r.name; dirty = true; }
      const rimg = libImage(r);
      if (rimg && rimg !== libImage(it)) { it.images = r.images; dirty = true; }
      if (typeof r.pinned === 'boolean' && r.pinned !== !!it.pinned) { it.pinned = r.pinned; dirty = true; }
      const folder = r._tessFolder || null;
      if ((it._tessFolder || null) !== folder) { it._tessFolder = folder; dirty = true; }
      if (dirty) { forgetLibItem(it); changed = true; }
    }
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
    if (owned && !libTombstones.has(uri) && route() === libPath(uri) && !libraryIndex().has(uri)) {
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
          if (gen !== libLoadGen || stale()) return;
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
      if (libTombstones.size) all = all.filter((i) => !libTombstones.has(i.uri));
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
    const defName = COVER_DEF[it.uri?.split(':')[1]];
    let url = '';
    if (defName && window.TessLink?.graphql.has(defName)) {
      const r = await window.TessLink.graphql.request(defName, { uri: it.uri });
      const ent = r?.data && Object.values(r.data)[0];
      url = ent?.images?.items?.[0]?.sources?.find((s) => s?.url?.startsWith('http'))?.url || coverUrlIn(r);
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
          const cur = libItems.find((x) => x.uri === it.uri);
          if (!cur) return;
          cur.images = [{ url }];
          forgetLibItem(cur);
          const row = ttList.querySelector(`.tt-item[data-uri="${CSS.escape(it.uri)}"]`);
          if (!row) return;
          for (const n of row.querySelectorAll('.tt-art, .tt-disc')) n.style.backgroundImage = `url("${url}")`;
          q(row, '.tt-art').classList.remove('tt-local');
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
        chip.onclick = () => { libFilter.has(k) ? libFilter.delete(k) : libFilter.add(k); saveLibFilter(); renderTimeline(); };
        chipEls.set(k, chip);
      }
      chip.setAttribute('aria-checked', String(libFilter.has(k)));
      const countText = String(counts.get(k));
      const small = q(chip, 'small');
      if (small.textContent !== countText) small.textContent = countText;
      seq.push(chip);
    }
    for (const [k, chip] of chipEls) if (!keep.has(k)) { chip.remove(); chipEls.delete(k); }
    for (let i = 0; i < seq.length; i++) { const at = box.children[i]; if (at !== seq[i]) box.insertBefore(seq[i], at || null); }
    for (const ch of [...box.children]) if (!seq.includes(ch)) ch.remove();
    const hiddenKinds = [...present].filter((k) => !libFilter.has(k)).length;
    q(timeline, '.tt-filter i').textContent = hiddenKinds ? String(present.size - hiddenKinds) : '';
    q(timeline, '.tt-filter').classList.toggle('narrowed', hiddenKinds > 0);
  }
  q(ttPop, '.tt-all').onclick = () => { KINDS.forEach(([k]) => libFilter.add(k)); saveLibFilter(); renderTimeline(); };
  q(ttPop, '.tt-none').onclick = () => { libFilter.clear(); saveLibFilter(); renderTimeline(); };
  q(timeline, '.tt-filter').onclick = (e) => {
    e.stopPropagation();
    ttPop.hidden = !ttPop.hidden;
    q(timeline, '.tt-filter').setAttribute('aria-expanded', String(!ttPop.hidden));
  };
  listen(document, 'click', (e) => { if (!ttPop.hidden && !ttPop.contains(e.target)) { ttPop.hidden = true; q(timeline, '.tt-filter').setAttribute('aria-expanded', 'false'); } });
  listen(ttSearch, 'input', renderRows);

  // pinned first, then most recently played by time (not by text)
  const playedAt = (i) => {
    if (i._tessPlayed !== undefined) return i._tessPlayed;
    const t = i.lastPlayedAt ? new Date(i.lastPlayedAt).getTime() : 0;
    return (i._tessPlayed = Number.isFinite(t) ? t : 0);
  };
  const byRecent = (a, b) => (b.pinned - a.pinned) || (playedAt(b) - playedAt(a));
  const sidebar = window.TessSidebar.library({
    timeline, el, q, listen, onDispose, kindOf, groupOf, subOf, libImage, libPath, byRecent, route, safe, imageUrl,
    loadArt: (url) => loadArt(url).then((img) => (img?.unreadable ? null : img)), // the record reads and presses its pictures
  });
  const markTimeline = sidebar.markPlaying;
  function renderTimeline() {
    renderChips();
    renderRows();
  }
  function renderRows() {
    startLibraryDay();
    const needle = ttSearch.value.trim().toLowerCase();
    const shown = libItems.filter(i => libFilter.has(kindOf(i)) && (!needle || i.name.toLowerCase().includes(needle)));
    sidebar.render(libraryIndex(), shown, html.classList.contains('tess-lib-wide'), html.classList.contains('tess-lib-rail'));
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
    }
    const width = libWidth;
    const wasWide = html.classList.contains('tess-lib-wide'), wasRail = html.classList.contains('tess-lib-rail');
    const wide = html.classList.toggle('tess-lib-wide', width > 640);
    const rail = html.classList.toggle('tess-lib-rail', width < 160);
    if (wasWide !== wide || wasRail !== rail) renderTimeline();
    const head = lib.querySelector('header')?.parentElement;
    const listBlock = head?.nextElementSibling && head.nextElementSibling !== timeline ? head.nextElementSibling : timeline.nextElementSibling;
    if (!head) return;
    if (timeline.previousElementSibling !== head) { head.after(timeline); mark(timeline.parentElement, 'data-tess-clear-bg'); }
    // Keep Spotify's own empty state and creation controls below a blank
    // pressing. A library that is still starting keeps the whole column.
    timeline.classList.toggle('tt-bare', libBare);
    timeline.hidden = libBare && !libLastSyncAt;
    head.querySelector('[role="listbox"]')?.closest('header ~ div, header + *')?.classList.toggle('tess-lib-hidden', !libBare);
    if (listBlock && listBlock !== timeline) listBlock.classList.toggle('tess-lib-hidden', !libBare);
    const sig = route() + '|' + (P.data?.context?.uri || '');
    if (sig !== lastMarkSig) { lastMarkSig = sig; markTimeline(); }
  };
  let lastMarkSig = '';
  onDraw(placeTimeline, { roots: ['#Desktop_LeftSidebar_Id'] });
  placeTimeline();
  // A view transition covers the window with pictures of itself, so a press during one lands on none of the
  // controls and was lost (#378). The press ends the animation and goes to the control that was under it.
  let morphing = null;
  function morph(update) {
    const vt = document.startViewTransition(update);
    morphing = vt;
    vt.ready.catch(() => {});
    vt.finished.catch(() => {}).finally(() => { if (morphing === vt) morphing = null; });
    return vt;
  }
  const controlAt = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest('button, a[href], [role="button"], [role="menuitem"], [role="tab"], [role="switch"], [role="radio"], input[type="checkbox"], label');
  listen(window, 'pointerdown', (e) => {
    if (!morphing || e.button !== 0 || e.target !== html) return;
    morphing.skipTransition();
    morphing = null;
    const pressed = controlAt(e);
    if (!pressed) return;
    const press = new AbortController();
    const once = { capture: true, once: true, signal: press.signal };
    let clicked = false;
    pressed.addEventListener('click', () => { clicked = true; }, once);
    window.addEventListener('pointercancel', () => press.abort(), once);
    window.addEventListener('pointerup', (up) => {
      const same = controlAt(up) === pressed;
      // a browser that sends its own click has done so by the next turn
      setTimeout(() => { if (same && !clicked) pressed.click(); press.abort(); }, 0);
    }, once);
  }, true);
  // Expand / minimise / collapse the library as one morph (View Transitions) instead of a jump.
  let libMorphing = false;
  listen(document, 'click', (e) => {
    const btn = e.target instanceof Element && e.target.closest('#Desktop_LeftSidebar_Id button, #Desktop_LeftSidebar_Id ~ * button');
    const label = btn?.getAttribute('aria-label') || '';
    if (!/^(Expand|Minimize|Collapse|Open) Your Library$/.test(label) || libMorphing || !document.startViewTransition || document.hidden || calmMotion()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    libMorphing = true;
    const lib = document.getElementById('Desktop_LeftSidebar_Id');
    const before = lib?.getBoundingClientRect().width;
    const vt = morph(async () => {
      btn.click();
      await waitFor(() => lib && Math.abs(lib.getBoundingClientRect().width - before) > 20, 400);
      placeTimeline();
    });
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
      libLoadGen++; // an older library answer must not bring a deleted item back
      if (libItems.length === before) return true;
      libSig = '';
      scheduleLibApply();
      queueLibReload();
      return true;
    }
    if (op === 'add' || op === 'save' || op === 'follow') {
      const items = Array.isArray(d.items) ? d.items.filter((x) => x && typeof x === 'object' && x.uri) : [];
      if (!items.length || items.some((x) => !x.name)) return false;
      if (items.length === 1) {
        const raw = items[0];
        libTombstones.delete(raw.uri);
        if (!libItems.some((i) => i.uri === raw.uri)) {
          // concat is about twice as fast as spreading a 100,000-item library in Chrome.
          libItems = [{ ...raw, _tessAdded: true }].concat(libItems);
          libLoadGen++; libSig = ''; scheduleLibApply(); return true;
        }
        return false;
      }
      // A bulk save must not scan and copy the whole library once per item (500 new albums on
      // 10,000 took ~100 ms). Mark the incoming URIs, scan the library once, then prepend all new
      // items in one copy: first occurrence wins, and existing or repeated items change nothing.
      const wanted = new Set();
      for (const raw of items) wanted.add(raw.uri);
      const have = new Set();
      // Stop once every incoming URI is found: a few existing items at the top of a 100,000-item
      // library must not scan the whole library (the old linear check found them near the front).
      for (const it of libItems) {
        if (!wanted.has(it.uri)) continue;
        have.add(it.uri);
        if (have.size === wanted.size) break;
      }
      const added = [];
      for (const raw of items) {
        libTombstones.delete(raw.uri);
        if (have.has(raw.uri)) continue;
        have.add(raw.uri);
        added.push({ ...raw, _tessAdded: true });
      }
      if (!added.length) return false;
      libItems = added.reverse().concat(libItems);
      libLoadGen++; libSig = ''; scheduleLibApply(); return true;
    }
    return false;
  };
  const onLibChange = (name, e) => {
    if (stale()) return;
    const d = e?.data;
    if (name === 'update_pin' && d?.uri) {
      const it = libItems.find((i) => i.uri === d.uri);
      if (it) {
        if (!!it.pinned !== !!d.isPinned) { it.pinned = !!d.isPinned; forgetLibItem(it); libSig = ''; scheduleLibApply(); }
        return;
      }
      queueLibReload();
      return;
    }
    if (name !== 'update_pin' && !document.hidden) soon(syncState);
    if (name === 'operation_complete') {
      const type = { save: 'save', unsave: 'unsave', remove: 'unsave' }[d?.operation];
      if (type && window.TessTaste?.feedback) {
        for (const uri of urisIn(d)) safe(() => window.TessTaste.feedback({ type, uri }));
      }
      if (applyLibOperation(d)) return;
    }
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
    if (op === 'remove' || op === 'delete' || op === 'unfollow') {
      const gone = new Set(items.map((x) => x.uri));
      for (const u of gone) libTombstones.add(u);
      const before = libItems.length;
      libItems = libItems.filter((i) => !gone.has(i.uri));
      libLoadGen++; // an older library or rootlist answer must not bring a deleted item back
      if (libItems.length !== before) { libSig = ''; scheduleLibApply(); }
      return;
    }
    let changed = false;
    let have = libraryIndex();
    let added = false;
    for (const raw of items) {
      const it = have.get(raw.uri);
      if (it) {
        let dirty = false;
        if (raw.name && raw.name !== it.name) { it.name = raw.name; dirty = true; }
        const img = libImage(raw);
        if (img && img !== libImage(it)) { it.images = raw.images; dirty = true; }
        if (typeof raw.pinned === 'boolean' && raw.pinned !== !!it.pinned) { it.pinned = raw.pinned; dirty = true; }
        if (raw.type === 'playlist' && (op === 'move' || op === 'update')) {
          const folder = raw._tessFolder || (raw.folderUri || null);
          if ((it._tessFolder || null) !== folder) { it._tessFolder = folder; dirty = true; }
        }
        if (dirty) { forgetLibItem(it); changed = true; }
      } else if ((op === 'add' || op === 'create') && raw.type === 'playlist' && raw.name && raw.isOwnedBySelf !== false && !raw.folderUri) {
        libTombstones.delete(raw.uri);
        libItems = [{ ...raw, _tessRoot: true }, ...libItems];
        // Keep new keys private to this batch until Home has been told which ones changed.
        if (!added) have = new Map(have);
        have.set(raw.uri, raw);
        changed = true;
        added = true;
      }
    }
    if (changed) {
      if (added) libLoadGen++; // a library read that started before the playlist existed must not drop it
      libSig = '';
      scheduleLibApply();
    }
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
    // A route change need not touch the sidebar DOM. Keep its selection in the same frame.
    if (!document.hidden) markTimeline();
    const m = path.match(/^\/playlist\/([A-Za-z0-9]+)/);
    if (m) {
      const uri = 'spotify:playlist:' + m[1];
      if (!libraryIndex().has(uri)) {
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
    if (libWasHidden) { libWasHidden = false; markTimeline(); resyncLibrary(); }
    else if (libDirty || libNeedsRefresh) resyncLibrary();
  });
  listen(window, 'online', () => { libWasHidden = false; resyncLibrary(); });
  // A slow backup only for a missed event; all real changes arrive through Spotify's own events.
  const checkAccount = window.TessSidebar.connect({
    listen, onEmitter, onDispose, stale, safe, within,
    switched() {
      libMe = null;
      libLastSyncAt = 0;
      libLoadGen++;
      rootReadGen++;
      rootListSeen.clear();
      libTombstones.clear();
      libCoverCache.clear();
      setLibraryItems([]);
      queueLibReload();
    },
  });
  every(60000, () => { checkAccount(); syncRootlist(); loadLibrary(); });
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
        <div class="ts-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> play song / open</span><span><kbd>${window.__tessWin ? 'Ctrl' : '⌘'}</kbd><kbd>↵</kbd> play</span><span><kbd>⇧</kbd><kbd>↵</kbd> add to queue</span></div>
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
      row.onclick = (e) => (e.shiftKey ? queueSpot(it) : actSpot(it, e.metaKey || e.ctrlKey));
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
        const r = await window.TessLink?.graphql.request('searchModalResults', { searchTerm: term, offset: 0, limit: 10, numberOfTopResults: 10, includeAudiobooks: true, includeArtistHasConcertsField: false, includePreReleases: false, includeLocalConcertsField: false, includeAuthors: false });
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
    // Tess answers to its own name. This is the way back that needs nothing of Spotify's to be there.
    if (/^(tess|tour|welcome|help|side [ab]|what.?s new)/i.test(term.trim())) spotItems.unshift(
      { uri: '', name: 'Show me around Tess', sub: 'Side B: a walk round the real controls', kind: 'Tess', img: '', act: guide },
      { uri: '', name: 'Play with Tess', sub: 'Side A: the welcome, again', kind: 'Tess', img: '', act: () => whatsNew(true) });
    // settings and updates without the trip through the account menu; whole words only, or a song could not be searched
    if (/^(tess( music)?( settings)?|settings|preferences)$/i.test(term.trim())) spotItems.unshift({ uri: '', name: 'Tess Music settings', sub: 'Looks, updates and help', kind: 'Tess', img: '', act: openSettings });
    if (/^(check for )?updates?$/i.test(term.trim())) spotItems.unshift({ uri: '', name: 'Check for updates', sub: `Tess ${window.__tessVersion || 'dev'}`, kind: 'Tess', img: '', act: () => checkForUpdates(document.createElement('button')) });
    // last row: Spotify's full search page for everything else (songs lists, podcasts, profiles, genres)
    if (term.trim()) spotItems.push({ uri: '', name: `See all results for “${term.trim()}”`, sub: 'Opens Spotify search', kind: '', img: '', all: term.trim() });
    spotSel = 0;
    drawSpot();
  }
  // the search stays open, so several songs can be lined up one after another
  async function queueSpot(it) {
    if (!/^spotify:(track|episode):/.test(it?.uri || '')) return;
    const added = await window.TessLink?.queue.add([{ uri: it.uri }]);
    window.TessLink?.ui.notify(added ? `Added to queue: ${it.name}` : 'Couldn’t add that to the queue.');
    spotInput.focus();
  }
  function actSpot(it, playNow) {
    if (!it) return;
    closeSpot();
    if (it.act) { it.act(); return; }
    if (!it.all && (it.isTrack || playNow)) { Spicetify.Player.playUri(it.uri); return; }
    // a page chosen from here while the full-screen player is up would open unseen behind it
    closeNP();
    Spicetify.Platform.History.push(it.all ? '/search/' + encodeURIComponent(it.all) : Spicetify.URI.fromString(it.uri).toURLPath(true));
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
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) queueSpot(spotItems[spotSel]);
      else actSpot(spotItems[spotSel], e.metaKey || e.ctrlKey);
    }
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
    if (!row && it.name && libraryIndex().has(it.uri)) {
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
      isTrack && ['Add to queue', () => window.TessLink?.queue.add([{ uri: it.uri }])],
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
  // Right-click on the song in the bar: Spotify's own song menu (add to playlist, go to artist, share), asked for from
  // the hidden bar it belongs to. A small Tess menu stands in if Spotify's does not open.
  listen(document, 'contextmenu', (e) => {
    if (!(e.target instanceof Element) || !e.target.closest('#tess-bar .tb-art, #tess-bar .tb-meta')) return;
    const song = item();
    if (!song?.uri) return;
    e.preventDefault();
    e.stopPropagation();
    const at = { clientX: e.clientX, clientY: e.clientY };
    const widget = document.querySelector('[data-testid^="now-playing-widget"]');
    const target = widget?.querySelector('[data-testid="context-item-link"]') || widget;
    target?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, ...at }));
    later(160, () => { if (!document.querySelector('#context-menu')) openTessMenu({ uri: song.uri, name: meta().title || '' }, at); });
  }, true);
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
    if (!cover || !document.startViewTransition || document.hidden || !/^\/(album|playlist|collection)\b/.test(path) || calmMotion()) {
      return originalPush.call(this, to, ...rest);
    }
    let dest = null;
    cover.style.viewTransitionName = 'tess-cover';
    const vt = morph(async () => {
      cover.style.viewTransitionName = '';
      originalPush.call(this, to, ...rest);
      // the screen is frozen while this waits, so never long: if the new page isn't drawn quickly, just cross-fade
      dest = await waitFor(() => document.querySelector('.main-entityHeader-imageContainer img, .main-entityHeader-image'), 220);
      if (dest) dest.style.viewTransitionName = 'tess-cover';
    });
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
    if (!window.TessLink?.graphql.has('canvas')) return '';
    if (!trackCanvasCache.has(trackUri)) {
      const p = Promise.resolve().then(() => window.TessLink.graphql.request('canvas', { trackUri }))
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
    if (!window.TessLink?.graphql.has('queryArtistOverview')) return '';
    const cached = canvasCache.get(artistUri);
    if (cached) {
      canvasCache.delete(artistUri);
      canvasCache.set(artistUri, cached);
      return cached;
    }
    const p = (async () => {
      let fileId = '';
      try {
        const r = await window.TessLink.graphql.request('queryArtistOverview', {
          uri: artistUri, locale: '', includePrerelease: false,
        });
        const tracks = r?.data?.artistUnion?.discography?.topTracks?.items || [];
        // ask about all six at once; take the first in chart order that has a video
        const found = await Promise.all(tracks.slice(0, 6).map((t) => window.TessLink.graphql.request('canvas', { trackUri: t.track.uri })
          .then((c) => { const cv = c?.data?.trackUnion?.canvas; return cv?.fileId && String(cv.type).startsWith('VIDEO') ? cv.fileId : ''; })
          .catch(() => '')));
        fileId = found.find(Boolean) || '';
        if (!fileId) {
          // many artists have a Canvas on a deep cut but none on a top-6 song. Their watch feed (the same feed
          // Spotify's "related music videos" row reads) lists a wider set of tracks with the video attached
          const feedUri = r?.data?.artistUnion?.watchFeedEntrypoint?.entrypointUri;
          if (feedUri) {
            const feed = await window.TessLink.graphql.request('watchFeedEntity', { watchFeedUri: feedUri }).catch(() => null);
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

  // The title has its own surface. Only a dark photo needs a hairline outside its edge.
  function framePhoto(source) {
    try {
      const d = pixels(source, 1);
      html.classList.toggle('tess-hero-light', luma(d) > 150);
      self.light(source.currentSrc || source.src);
    } catch {}
  }
  let heroStall = 0, heroHeightPx = 600;
  onDispose(() => { clearTimeout(heroStall); if (heroVideo) { releaseCanvas(heroVideo); heroVideo = null; } });
  function setHeroHeight() {
    if (!html.classList.contains('tess-artist')) return;
    const mv = document.querySelector('#main-view');
    if (!mv) return;
    // end the header so the play/follow row sits just above the floating bar on the first screen
    const page = document.querySelector('[data-testid="artist-page"]');
    const hdr = page?.querySelector('.main-entityHeader-container');
    const bar = document.getElementById('tess-bar')?.getBoundingClientRect();
    const r = mv.getBoundingClientRect();
    if (!hdr) { heroHeightPx = Math.round(r.height) || 600; return html.style.setProperty('--tess-hero-h', heroHeightPx + 'px'); }
    let scroller = hdr.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const top0 = hdr.getBoundingClientRect().top + (scroller?.scrollTop || 0);
    const limit = (bar ? bar.top : r.bottom - 80) - 12;
    const actions = page.querySelector('[data-testid="action-bar"]')?.getBoundingClientRect().height || 104;
    heroHeightPx = Math.round(limit - actions - top0) || 600;
    html.style.setProperty('--tess-hero-h', heroHeightPx + 'px');
  }
  onDispose(() => {
    html.style.removeProperty('--tess-hero-h');
    document.querySelectorAll('[data-tess-hero-source]').forEach((n) => n.removeAttribute('data-tess-hero-source'));
    document.querySelectorAll('video.tess-hero-video').forEach((v) => releaseCanvas(v));
    document.querySelectorAll('.tess-hero-switch, .tess-hero-made, .tess-hero-video').forEach((n) => n.remove());
    document.querySelectorAll('.tess-hero-bg').forEach((n) => n.classList.remove('tess-hero-bg', 'video-ready'));
  });

  const heroPrefs = () => savedObject('tess:heroPref');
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
    html.classList.remove('tess-hero-light', 'tess-hero-past', 'tess-artist-portrait');
    clearBandTitle();
    document.querySelectorAll('.tess-hero-made').forEach((n) => n.remove());
    document.querySelectorAll('[data-tess-hero-source]').forEach((n) => n.removeAttribute('data-tess-hero-source'));
    if (!isArtist) return;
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
      heroVisible = false;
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
    if (!fresh()) return;
    const hdr = lastArtistPage?.querySelector('.main-entityHeader-container');
    const portrait = hdr?.querySelector('img')?.src;
    const picture = bg && getComputedStyle(bg).backgroundImage.match(/url\("(?:[^"\\]|\\.)*"\)/)?.[0];
    if (!hdr || (!picture && !portrait)) {
      if (heroVideo) { releaseCanvas(heroVideo); heroVideo = null; }
      return;
    }
    // Spotify keeps the source behind its scroll view. Put only its picture in the header so the
    // name, controls and scrolling page never have to be drawn on top of it.
    const wrap = el('<div class="tess-hero-made" aria-hidden="true"><div class="tess-hero-bg"></div></div>');
    if (bg) mark(bg.closest('.before-scroll-node'), 'data-tess-hero-source');
    bg = wrap.firstElementChild;
    bg.style.backgroundImage = picture || `url("${portrait}")`;
    if (!picture) html.classList.add('tess-artist-portrait');
    hdr.prepend(wrap);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => { if (fresh()) framePhoto(img); };
    img.src = picture ? picture.slice(5, -2) : portrait;
    document.querySelectorAll('.tess-hero-switch').forEach((n) => n.remove());
    const hasVideo = settings.artistVideo && !!(await artistCanvas(artistUri));
    if (!fresh()) return;
    if (hasVideo) {
      placeHeroSwitch(artistUri, bg.parentElement);
    }
    setHeroHeight();
    heroScroll(artistScroller());
    // The follow row can grow once Spotify has loaded the artist's controls.
    for (const delay of [400, 1200]) later(delay, () => { if (fresh()) setHeroHeight(); });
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
    heroScroll(artistScroller());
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
  }
  function heroScroll(scroller) {
    if (!html.classList.contains('tess-artist') || !scroller?.contains(document.querySelector('[data-testid="artist-page"]'))) return;
    const past = scroller.scrollTop > heroHeightPx - 160;
    if (html.classList.contains('tess-hero-past') !== past) html.classList.toggle('tess-hero-past', past);
    if (!heroVideo?.isConnected) return;
    heroVisible = heroVideo.getBoundingClientRect().bottom > scroller.getBoundingClientRect().top;
    syncHero();
  }
  const artistScroller = () => {
    let e = document.querySelector('[data-testid="artist-page"]');
    while (e && !/auto|scroll/.test(getComputedStyle(e).overflowY)) e = e.parentElement;
    return e;
  };
  // The strip across the top of a page appears together with the page's name, once the page's own big title has
  // scrolled up under it (Apple Music's way). Spotify showed its strip early and the name only later, so for a long
  // stretch it was a blank band; on some pages the name never appeared.
  function clearBandTitle() {
    document.querySelector('[data-tess-titled]')?.removeAttribute('data-tess-titled');
  }
  onDispose(clearBandTitle);
  function bandTitle(scroller) {
    if (html.classList.contains('tess-discography') || html.classList.contains('tess-artist')) return;
    if (!scroller.closest?.('.main-view-container, #main-view') && !scroller.querySelector?.('.main-view-container')) return;
    const band = document.querySelector('.main-topBar-container');
    if (!band) return;
    const top = scroller.scrollTop;
    if (top <= 0) {
      if (band.hasAttribute('data-tess-titled') && (scroller.matches('.main-view-container__scroll-node, [data-overlayscrollbars-viewport]') || scroller.scrollHeight > scroller.clientHeight)) {
        band.removeAttribute('data-tess-titled');
      }
      return;
    }
    // where the page has its own row of buttons, wait for that too: sooner and the strip's play button and name sat on
    // the description, with two play buttons on screen
    const title = scroller.querySelector('[data-testid="action-bar-row"]') || scroller.querySelector('[data-testid="entityTitle"], .main-entityHeader-title, h1');
    // a row of buttons has to have left the view altogether, or it shows faintly through the glass under the strip
    const edge = band.getBoundingClientRect()[title?.matches('[data-testid="action-bar-row"]') ? 'top' : 'bottom'];
    const past = title ? title.getBoundingClientRect().bottom < edge + 12 : top > 240;
    if (band.hasAttribute('data-tess-titled') !== past) band.toggleAttribute('data-tess-titled', past);
  }
  let scrollFrame = 0;
  const scrollTargets = new Set();
  const flushScroll = () => {
    scrollFrame = 0;
    if (stale()) { scrollTargets.clear(); return; }
    for (const target of scrollTargets) {
      if (!target.isConnected) continue;
      heroScroll(target);
      bandTitle(target);
    }
    scrollTargets.clear();
    if (setNav) markSettingsNav();
  };
  listen(document, 'scroll', (e) => {
    const t = e.target;
    if (!(t instanceof Element) || t.closest('#tess-timeline, #tess-np, .Root__right-sidebar-peek')) return;
    // Pure horizontal scrollers (Home shelves, carousels) never change vertical scrollTop.
    if (!t.scrollTop && t.scrollLeft) return;
    scrollTargets.add(t);
    if (!scrollFrame) scrollFrame = requestAnimationFrame(flushScroll);
  }, { capture: true, passive: true });
  onDispose(() => { cancelAnimationFrame(scrollFrame); scrollFrame = 0; scrollTargets.clear(); });
  let heroResize;
  const unlisten = Spicetify.Platform.History.listen(() => later(0, onRoute));
  onDispose(() => typeof unlisten === 'function' && unlisten());
  listen(window, 'resize', () => {
    if (!html.classList.contains('tess-artist')) return;
    setHeroHeight();
    if (window.__tessWin) clearTimeout(heroResize);
    heroResize = later(100, () => {
      if (!html.classList.contains('tess-artist')) return;
      if (route() === lastRoutedPath) { setHeroHeight(); heroScroll(artistScroller()); return; }
      onRoute();
    });
  });
  Object.assign(hooks, { cue: cueRecords, afterSeek: () => { syncProgress(); if (!npOpen) placeSideArm(true); animateBarProgress(); syncState(); }, openNP, closeNP, openMini, applyNpStyle, syncTrack, syncState, onRoute, onboarding, whatsNew, guide, fitMarqueeBox });
  // for checking things from DevTools: window.__tessDebug.artistCanvas(uri), .playCanvas(video, fileId)
  self.debug = { artistCanvas, playCanvas, trackCanvas, canvasCache: () => ({ entries: canvasDataCache.size, bytes: canvasDataBytes }), onRoute: () => onRoute(), place: () => runPlacers(), pending: () => ({ records: pendingRecords.length, full: pendingFull, queued: placeQueued, flushes }), watchers: () => styleWatchers.size, whatsNew: () => whatsNew(true), guide: () => guide(), npTick: () => syncProgress(), libState: () => ({ libMorphing, count: libItems.length, applies: libApplyCount, lastApplyMs: libLastApplyMs }), libItems: () => libItems.map((i) => ({ uri: i.uri, name: i.name, pinned: !!i.pinned, folder: i._tessFolder || null, image: libImage(i) })) };
  onDraw(applyGlass, { selectors: [GLASS], attrs: ['aria-label', 'role'] });
  // Split initial placement across short turns after first paint so no single Tess task exceeds 10 ms (#200).
  // Start the DOM MutationObserver after initial placement so startup writes do not trigger a duplicate flushPlacers.
  await nextTurn();
  if (stale()) return;
  deferDjAlign = true;
  deferInitialMarquee = true;
  syncTrack();
  deferDjAlign = false;
  deferInitialMarquee = false;
  for (const click of earlyClicks.splice(0)) click();
  await nextTurn();
  if (stale()) return;
  markContainers();
  markPeek();
  markVideoRows();
  markHeaderInk();
  markSheet();
  markPops();
  markLibRows();
  markQueuePanels();
  markArtist();
  markHomeCards(fullChange());
  placeSidePanel();
  await nextTurn();
  if (stale()) return;
  restyleStockIcons(fullChange());
  await nextTurn();
  if (stale()) return;
  markSideMarquee();
  await nextTurn();
  if (stale()) return;
  applyGlass(fullChange());
  fitMarquees();
  await nextTurn();
  if (stale()) return;
  startWatch();
  queueScrollHints();
  every(15000, () => runPlacers());
  alignDj();
  onRoute();
  onboarding();
  whatsNew();
  listen(window, 'tess:update', updateCard);
  updateCard();
  // tells the loader this release started cleanly, so it can be kept as the last good copy
  window.__tessReady = true;
  reportRunning();
  // one request a minute, hidden or not; `every` would pause and `tess status` would lose sight of a hidden Spotify
  const reporting = setInterval(reportRunning, 60000);
  listen(window, 'pagehide', () => sayRunning(''));
  onDispose(() => { clearInterval(reporting); sayRunning(''); });
  }
})();
