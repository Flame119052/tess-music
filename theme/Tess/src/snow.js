// Tess Music — Christmas snow (#245).
// From 1 December to 6 January a few soft flakes drift behind Tess's glass, more of them on a Christmas song, album or
// playlist. One canvas, drawn about 20 times a second at most; nothing is scheduled while the window is hidden, while
// the Mac asks for less motion, while "Festive snow" is off, or out of season.
(async function tessSnow() {
  window.__tessSnow?.dispose?.();
  const disposers = [];
  const onDispose = (fn) => disposers.push(fn);
  const self = {};
  window.__tessSnow = self;
  let gone = false;
  self.dispose = () => { gone = true; disposers.splice(0).reverse().forEach((fn) => { try { fn(); } catch {} }); };

  const inSeason = (date) => date.getMonth() === 11 || (date.getMonth() === 0 && date.getDate() <= 6);
  // Whole words and known phrases only, so Santana, Santa Monica or Hells Bells stay ordinary songs. The artist's name
  // is never looked at.
  const XMAS = /(?<![a-z0-9])(christmas[a-z]*|x[- ]?mas|navidad|yuletide|yule|santa claus|santa baby|santa tell me|here comes santa|saint nick|mistletoe|jingle bells?|jingle bell rock|holy night|silent night|let it snow|winter wonderland|sleigh ride|deck the halls|frosty the snowman|red[- ]nosed|little drummer boy|holly jolly|hark!? the herald|o come,? all ye faithful|we wish you a merry|underneath the tree|(first|joyeux|sweet) noel|(di|buon) natale|weihnacht[a-z]*|kerst(mis|lied[a-z]*|hits)?)(?![a-z0-9])/;
  const plain = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/\p{M}|['’]/gu, '');
  // "Noël" with its dots is Christmas; "Noel" without them is mostly a person's name.
  const NOEL = /(?<!\p{L})noël(?!\p{L})/iu;
  const isChristmas = ({ song, album, playlist }) => [song, album, playlist].some((s) => XMAS.test(plain(s)) || NOEL.test(String(s || '').normalize('NFC')));
  // tests ask about names without waiting for Spotify
  self.debug = { inSeason, isChristmas };

  const t0 = Date.now();
  while ((!window.Spicetify?.Player || !window.__tessReady) && Date.now() - t0 < 38000) await new Promise((r) => setTimeout(r, 200));
  if (gone || window.__tessSnow !== self || !window.Spicetify?.Player) return;

  const P = new Proxy({}, { get: (_, key) => Spicetify.Player[key] }); // always the current one: see core.js (#220)
  const html = document.documentElement;
  const listen = (target, type, fn) => { target.addEventListener(type, fn); onDispose(() => target.removeEventListener(type, fn)); };

  // ---------- what is playing ----------
  const names = new Map(); // playlists the player did not name
  function playing() {
    let data = {};
    try { data = P.data || {}; } catch {}
    const item = data.item || {};
    const meta = item.metadata || {};
    const context = data.context?.uri || '';
    let playlist = '';
    // only lists of songs: an artist's context is named after the artist
    if (/^spotify:(playlist|album|user:[^:]+:playlist):/.test(context)) {
      playlist = data.context.metadata?.context_description || names.get(context) || '';
      if (!playlist && !names.has(context) && context.includes('playlist:')) {
        names.set(context, '');
        Promise.resolve(Spicetify.Platform?.PlaylistAPI?.getMetadata?.(context)).then((m) => { if (!gone && m?.name) { names.set(context, m.name); sync(); } }).catch(() => {});
      }
    }
    return { uri: item.uri || '', song: meta.title || item.name, album: meta.album_title || item.album?.name, playlist };
  }

  // ---------- the flakes ----------
  const canvas = document.createElement('canvas');
  canvas.id = 'tess-snow';
  canvas.hidden = true;
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  onDispose(() => { canvas.remove(); delete html.dataset.tessXmas; delete html.dataset.tessSnow; });
  const ctx = canvas.getContext('2d');
  // Two soft dots, painted once and stamped: a blur per flake per frame would cost far more. A white heart, and under
  // it the faintest cool shadow to lift it from whatever is left pale behind the glass (see snow.css).
  const sprite = (core) => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d');
    const dot = (y, radius, stops) => {
      const g = x.createRadialGradient(32, y, 0, 32, y, radius);
      for (const [at, colour] of stops) g.addColorStop(at, colour);
      x.fillStyle = g;
      x.fillRect(0, 0, 64, 64);
    };
    dot(34, 30, [[0, 'rgba(22,36,74,.4)'], [0.6, 'rgba(22,36,74,.18)'], [1, 'rgba(22,36,74,0)']]);
    dot(32, 24, [[0, 'rgba(255,255,255,1)'], [core, 'rgba(246,250,255,.95)'], [1, 'rgba(235,243,255,0)']]);
    return c;
  };
  const CRISP = sprite(0.62), SOFT = sprite(0.3);

  const FPS = 20;
  const GUST = 3.6; // seconds
  let width = 0, height = 0;
  let flakes = [];
  let wanted = 0, base = 0;
  let timer = 0, frame = 0, last = 0, checked = 0;
  let gustAt = -Infinity, gusts = 0, frames = 0;
  let running = false;

  const rand = (a, b) => a + Math.random() * (b - a);
  // z: how near. Mostly far and small; a few close ones, larger and softer.
  function flake(y) {
    const near = Math.random() < 0.11;
    const z = near ? 1 : Math.random() ** 1.3;
    return {
      x: rand(0, width), y, born: 0,
      r: near ? rand(6, 8.5) : 2.1 + z * 2.3,
      a: near ? rand(0.8, 0.95) : 0.78 + z * 0.22,
      img: near ? SOFT : CRISP,
      vy: near ? rand(34, 42) : 11 + z * 23,
      sway: 5 + z * 13, rate: rand(0.25, 0.7), phase: rand(0, 6.3), depth: 0.4 + z * 0.8,
    };
  }

  function size() {
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    base = Math.min(128, Math.max(30, Math.round((width * height) / 11500)));
  }

  function draw(now) {
    frame = 0;
    if (!running) return;
    const dt = Math.min(0.1, (now - last) / 1000) || 0.042;
    last = now;
    // the season can end while Spotify stays open
    if (now - checked > 60000) { checked = now; if (!inSeason(new Date())) return sync(); }
    frames++;
    const g = (now - gustAt) / 1000;
    const wind = g >= 0 && g < GUST ? 120 * Math.sin((Math.PI * g) / GUST) ** 2 : 0;
    const t = now / 1000;
    ctx.clearRect(0, 0, width, height);
    let keep = 0;
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      f.born = Math.min(1, f.born + dt / 1.6);
      f.y += (f.vy + wind * 0.12 * f.depth) * dt;
      f.x += (Math.sin(t * f.rate + f.phase) * f.sway + wind * f.depth) * dt;
      if (f.x > width + 14) f.x -= width + 28; else if (f.x < -14) f.x += width + 28;
      if (f.y > height + 14) {
        if (keep >= wanted) continue; // an extra one from a Christmas song: let it leave
        f.y = rand(-50, -14);
        f.x = rand(0, width);
      }
      flakes[keep++] = f;
      ctx.globalAlpha = f.a * f.born;
      const d = f.r * 3.2;
      ctx.drawImage(f.img, f.x - d / 2, f.y - d / 2, d, d);
    }
    flakes.length = keep;
    canvas.classList.add('on');
    schedule();
  }
  // a timer, then one frame: asking for every frame and skipping most would still wake the page 60 times a second
  function schedule() {
    timer = setTimeout(() => { timer = 0; if (running) frame = requestAnimationFrame(draw); }, 1000 / FPS - 8);
  }

  function start() {
    if (running) return;
    running = true;
    canvas.hidden = false;
    html.dataset.tessSnow = '';
    size();
    last = checked = performance.now();
    if (!flakes.length) for (let i = 0; i < wanted; i++) flakes.push(flake(rand(0, height)));
    schedule();
  }
  function stop() {
    running = false;
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    timer = frame = 0;
    canvas.classList.remove('on');
    canvas.hidden = true;
    delete html.dataset.tessSnow;
  }
  onDispose(stop);

  // ---------- when ----------
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const switchedOn = () => {
    try { return JSON.parse(localStorage.getItem('tess:settings') || '{}').festiveSnow !== false; } catch { return true; }
  };
  let song = null; // the last one seen, to tell a new song from a resumed one
  function sync() {
    if (gone) return;
    const on = switchedOn() && inSeason(new Date());
    const now = on ? playing() : null;
    const christmas = !!now && isChristmas(now);
    if (christmas) html.dataset.tessXmas = ''; else delete html.dataset.tessXmas;
    let heavy = false;
    try { heavy = christmas && P.isPlaying(); } catch {}
    if (now) {
      if (song !== null && now.uri !== song && christmas) { gustAt = performance.now(); gusts++; }
      song = now.uri;
    }
    if (!on || reduced.matches) { stop(); flakes = []; return; }
    if (document.hidden) return stop();
    start();
    wanted = Math.round(base * (heavy ? 2 : 1));
    // new ones fade in where they are, so a song's extra snow is there within a breath
    while (flakes.length < wanted) flakes.push(flake(rand(-height * 0.15, height * 0.8)));
  }

  // Full-screen player: it covers the window, so the same canvas moves inside it, behind its own content.
  const np = document.getElementById('tess-np');
  if (np) {
    const follow = () => {
      const home = np.classList.contains('open') ? np.querySelector('.tn-bg') : document.body;
      if (canvas.parentElement !== home) home.appendChild(canvas);
    };
    const watch = new MutationObserver(follow);
    watch.observe(np, { attributes: true, attributeFilter: ['class'] });
    onDispose(() => watch.disconnect());
    follow();
  }

  let resizing = 0;
  listen(window, 'resize', () => { clearTimeout(resizing); resizing = setTimeout(() => { if (running) { size(); sync(); } }, 150); });
  listen(document, 'visibilitychange', sync);
  listen(window, 'tess:settings', sync);
  listen(window, 'tess:song', sync);
  listen(reduced, 'change', sync);
  // Spotify fills in a new song's details a moment after announcing it
  const soon = () => setTimeout(sync, 80);
  for (const type of ['songchange', 'onplaypause']) {
    P.addEventListener(type, soon);
    onDispose(() => P.removeEventListener(type, soon));
  }
  // for screenshots and tests: keep the picture, draw nothing more
  self.debug.freeze = () => { clearTimeout(timer); cancelAnimationFrame(frame); timer = frame = 0; };
  self.debug.state = () => ({ running, scheduled: !!(timer || frame), flakes: flakes.length, wanted: running ? wanted : 0, frames, gusts });
  sync();
})();
