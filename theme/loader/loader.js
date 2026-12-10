// Tess Music loader — the only Tess code written into Spotify, by the installer or, when the loader itself changes, by
// the background updater through `tess-patcher swap-apps` (D-86), which swaps in a complete, checked copy of the folder.
// On every Spotify start it fetches the newest Tess for its channel, checks the release is signed by Tess's key,
// runs it and remembers it. If the network or the check fails it runs the last good copy, and if there is none,
// the copy that came with the installer (appended below as TESS_BASELINE).
(async function tessLoader() {
  window.__tessLoader = 2; // the theme uses this to tell a current install from an old 0.1.0 one
  const PUBLIC_KEY = '__TESS_PUBLIC_KEY__'; // raw Ed25519 public key, base64
  const REPO = 'Flame119052/tess-music';
  const channel = (() => { try { return JSON.parse(localStorage.getItem('tess:settings') || '{}').channel || 'stable'; } catch { return 'stable'; } })();
  // The GitHub contents API is read live (raw.githubusercontent and CDNs cache a branch for minutes to hours, which
  // is what made updates arrive late). jsDelivr is only a fallback on the channel branch; it is not commit-pinned.
  const API = `https://api.github.com/repos/${REPO}/contents/dist/`;
  const raw = (path) => fetch(`${API}${path}?ref=${channel}`, { cache: 'no-store', headers: { Accept: 'application/vnd.github.raw' } })
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); });
  const cdn = (path) => fetch(`https://cdn.jsdelivr.net/gh/${REPO}@${channel}/dist/${path}`, { cache: 'no-store' })
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); });
  const SOURCES = [raw, cdn];
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const enc = new TextEncoder();
  const ls = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
  const put = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  // The highest release this Mac has actually started, per channel. It only goes up, so a correctly signed but older
  // release served by a mirror or a stale CDN is refused. Per channel: switching stable → dev is not a downgrade.
  const floorKey = `tess:rev:${channel}`;
  const floor = () => { const n = Number(ls(floorKey)); return Number.isFinite(n) && n > 0 ? n : 0; };

  // ---- instant-open shell (#58) -------------------------------------------
  // Spotify's own UI takes seconds to paint after launch and Tess is ready later still, so from the first
  // frame the page exists the loader paints a quiet Tess-shaped shell: the last song's aurora colours, the
  // bar and sidebar skeleton, the last library rows and the Home greeting from a small snapshot. The snapshot
  // is display data only — never code — and every string reaches the page through textContent (or a validated
  // https image URL), so a forged snapshot in localStorage can show odd words but cannot inject anything.
  // It never blocks boot: building it is wrapped so any failure just skips it, it fades out the moment the
  // real theme reports ready, and a hard 20 s deadline removes it even if Tess never starts.
  const SHELL_KEY = 'tess:shell';
  const SHELL_DEADLINE_MS = 20000;
  const SHELL_FADE_MS = 300;
  const SHELL_DEFAULT_COLORS = [[40, 50, 90], [70, 40, 90], [30, 60, 80], [20, 20, 30]];
  let shellEl = null, shellStyleEl = null, shellTimer = null, shellVis = null;

  // Text for display only: drop controls and bidi/zero-width marks (they can reorder a line on screen), cap length.
  const shellText = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '') : '').trim().slice(0, n);
  const shellUrl = (v) => {
    if (typeof v !== 'string' || v.length > 500 || /[\s"'<>\\]/.test(v)) return '';
    try { const u = new URL(v); return u.protocol === 'https:' && u.hostname.includes('.') ? v : ''; } catch { return ''; }
  };
  const shellColor = (c) => {
    if (!Array.isArray(c) || c.length < 3) return null;
    const rgb = c.slice(0, 3).map(Number);
    return rgb.some((n) => !Number.isFinite(n)) ? null : rgb.map((n) => Math.max(0, Math.min(255, Math.round(n))));
  };
  function cleanSnapshot(raw) {
    if (!raw || typeof raw !== 'object' || raw.v !== 1) return null;
    const savedAt = Number(raw.savedAt);
    if (Number.isFinite(savedAt) && savedAt > 0 && Date.now() - savedAt > 30 * 864e5) return null;
    const colors = (Array.isArray(raw.colors) ? raw.colors.map(shellColor).filter(Boolean) : []).slice(0, 4);
    const track = raw.track && typeof raw.track === 'object' ? raw.track : {};
    const prog = Number(track.prog);
    const lib = (Array.isArray(raw.lib) ? raw.lib : []).slice(0, 14)
      .map((it) => (it && typeof it === 'object') ? { name: shellText(it.name, 80), sub: shellText(it.sub, 80), art: shellUrl(it.art), group: shellText(it.group, 30), round: !!it.round } : null)
      .filter((it) => it && it.name);
    const sideW = Math.round(Number(raw.sideW));
    return {
      v: 1, savedAt: Number.isFinite(savedAt) ? savedAt : 0,
      colors: colors.length ? colors : SHELL_DEFAULT_COLORS.map((c) => [...c]),
      track: { title: shellText(track.title, 120), sub: shellText(track.sub, 160), art: shellUrl(track.art), prog: Number.isFinite(prog) ? Math.max(0, Math.min(1, prog)) : 0 },
      name: shellText(raw.name, 40).split(/\s+/)[0] || '',
      lib, home: raw.home !== false,
      sideW: Number.isFinite(sideW) && sideW >= 180 && sideW <= 420 ? sideW : 300,
    };
  }
  // Tess turned off (a settings flag, or the tess:off key) means no shell — and no snapshot writes either.
  function shellOff() {
    try {
      const s = ls('tess:settings') || {};
      const off = ls('tess:off');
      return s.enabled === false || s.off === true || s.disabled === true || off === true || off === 1 || off === '1';
    } catch { return false; }
  }
  // The running (signed) theme calls this with what it is showing; fields it omits keep their last saved value,
  // so one part saving early (before the library loads, say) cannot wipe a good snapshot from last session.
  function saveShell(partial) {
    try {
      if (!partial || typeof partial !== 'object' || shellOff()) return;
      const cur = cleanSnapshot(ls(SHELL_KEY));
      const base = cur || { v: 1, savedAt: 0, colors: SHELL_DEFAULT_COLORS, track: { title: '', sub: '', art: '', prog: 0 }, name: '', lib: [], home: true, sideW: 300 };
      // A field that is present but unusable behaves like an omitted one, so one bad save cannot wipe the rest.
      const pColors = Array.isArray(partial.colors) ? partial.colors.map(shellColor).filter(Boolean) : [];
      const next = cleanSnapshot({
        v: 1, savedAt: Date.now(),
        colors: pColors.length ? pColors : base.colors,
        track: partial.track && typeof partial.track === 'object' ? { ...base.track, ...partial.track } : base.track,
        name: typeof partial.name === 'string' ? partial.name : base.name,
        lib: Array.isArray(partial.lib) ? partial.lib : base.lib,
        home: typeof partial.home === 'boolean' ? partial.home : base.home,
        sideW: Number.isFinite(Number(partial.sideW)) ? partial.sideW : base.sideW,
      });
      if (!next) return;
      const strip = (s) => { const { savedAt, ...rest } = s; return JSON.stringify(rest); };
      if (cur && strip(next) === strip(cur) && Date.now() - cur.savedAt < 864e5) return; // unchanged: don't rewrite storage
      put(SHELL_KEY, next);
    } catch {}
  }
  const shellGreeting = () => { const h = new Date().getHours(); return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
  function removeShell() {
    const elx = shellEl; shellEl = null;
    if (shellTimer) { clearTimeout(shellTimer); shellTimer = null; }
    if (shellVis) { try { shellVis.target.removeEventListener?.('visibilitychange', shellVis.fn); } catch {} shellVis = null; }
    try { elx?.remove(); } catch {}
    try { document.getElementById?.('tess-shell')?.remove(); } catch {} // also sweeps a half-built shell after a build failure
    try { shellStyleEl?.remove(); } catch {}
    shellStyleEl = null;
  }
  function dismissShell(hard) {
    if (!shellEl) return;
    if (hard) { removeShell(); return; }
    try { if (shellEl.classList?.contains('tsh-gone')) return; shellEl.classList?.add('tsh-gone'); if (shellEl.style) shellEl.style.opacity = '0'; } catch {}
    shellTimer = setTimeout(removeShell, SHELL_FADE_MS);
  }
  // Static styles only, built from fixed strings: no snapshot data ever lands in CSS text. Geometry mirrors
  // #tess-bar in core.css (bottom centre pill) and the library timeline rows, so handover does not jump.
  const SHELL_CSS = `
#tess-shell{position:fixed;inset:0;z-index:10000;pointer-events:none;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",sans-serif;color:#fff;transition:opacity .3s ease}
#tess-shell.tsh-gone{opacity:0}
#tess-shell.tsh-hidden{display:none}
.tsh-aurora{position:absolute;inset:0}
.tsh-panel{position:absolute;background:rgba(20,20,23,.6);border-radius:14px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.07);overflow:hidden}
.tsh-side{left:12px;top:12px;bottom:12px;padding:16px 12px 12px;display:flex;flex-direction:column}
.tsh-main{top:12px;right:12px;bottom:92px;padding:22px 26px}
.tsh-lib-head{font-size:15px;font-weight:650;letter-spacing:-.01em;padding:2px 8px 10px}
.tsh-search{height:32px;border-radius:10px;background:rgba(255,255,255,.07);box-shadow:inset 0 0 0 1px rgba(255,255,255,.07);color:rgba(255,255,255,.55);font-size:13px;display:flex;align-items:center;padding:0 11px;margin:0 0 6px}
.tsh-list{overflow:hidden}
.tsh-group{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:rgba(255,255,255,.5);padding:14px 8px 6px 4px}
.tsh-row{display:flex;align-items:center;gap:12px;padding:5px 8px;min-width:0}
.tsh-art{flex:none;width:44px;height:44px;border-radius:9px;background:rgba(255,255,255,.07);background-size:cover;background-position:center;box-shadow:0 3px 10px rgba(0,0,0,.35)}
.tsh-art.tsh-round{border-radius:50%}
.tsh-text{min-width:0;display:flex;flex-direction:column;gap:2px}
.tsh-title{font-size:14px;font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tsh-sub{font-size:12px;color:rgba(255,255,255,.62);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tsh-skel{height:10px;border-radius:5px;background:rgba(255,255,255,.09)}
.tsh-skel-row{display:flex;align-items:center;gap:12px;padding:8px}
.tsh-skel-art{flex:none;width:44px;height:44px;border-radius:9px;background:rgba(255,255,255,.07)}
.tsh-greet{margin:0;font-size:clamp(28px,2.8vw,40px);font-weight:700;line-height:1.12;letter-spacing:-.025em}
.tsh-dial{margin-top:18px;height:min(340px,44vh);border-radius:22px;background:rgba(255,255,255,.05);box-shadow:inset 0 0 0 1px rgba(255,255,255,.08);position:relative}
.tsh-dial-ring{position:absolute;right:12%;top:50%;width:min(300px,40%);aspect-ratio:1;transform:translateY(-50%);border-radius:50%;background:rgba(255,255,255,.06);box-shadow:inset 0 0 0 1px rgba(255,255,255,.1)}
.tsh-topdots{display:flex;gap:8px;margin-bottom:18px}
.tsh-dot{width:32px;height:32px;border-radius:50%;background:rgba(255,255,255,.07)}
.tsh-bar{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);width:min(820px,calc(100vw - 48px));height:58px;display:flex;align-items:center;gap:14px;padding:0 20px 0 22px;border-radius:999px;background:rgba(34,34,38,.72);border:1px solid rgba(255,255,255,.1);box-shadow:inset 0 1px 0 rgba(255,255,255,.12),0 18px 50px rgba(0,0,0,.5)}
.tsh-ctl{display:flex;align-items:center;gap:13px;flex:none}
.tsh-cdot{width:18px;height:18px;border-radius:50%;background:rgba(255,255,255,.18)}
.tsh-play{width:34px;height:34px;border-radius:50%;background:#fff}
.tsh-now{position:relative;flex:1;min-width:0;height:44px;display:flex;align-items:center;gap:10px;padding:0 14px 0 4px;border-radius:999px;background:rgba(255,255,255,.06);box-shadow:inset 0 0 0 1px rgba(255,255,255,.05);overflow:hidden}
.tsh-bart{flex:none;width:36px;height:36px;border-radius:50%;background:rgba(255,255,255,.1);background-size:cover;background-position:center}
.tsh-meta{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}
.tsh-btitle{font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tsh-bsub{font-size:13px;color:rgba(255,255,255,.62);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tsh-tools{display:flex;align-items:center;gap:15px;flex:none}
.tsh-prog{position:absolute;left:22px;right:22px;bottom:0;height:2px;border-radius:2px;background:rgba(255,255,255,.18)}
.tsh-prog i{display:block;height:100%;background:rgba(255,255,255,.8);border-radius:2px}
@media (prefers-reduced-motion: reduce){#tess-shell{transition:none}}
`;
  function showShell() {
    if (shellEl || shellOff()) return;
    const host = document.body || document.documentElement;
    if (!host || typeof host.appendChild !== 'function' || typeof document.createElement !== 'function') return;
    try { document.getElementById?.('tess-shell')?.remove(); document.getElementById?.('tess-shell-css')?.remove(); } catch {} // a previous loader copy in this page
    const snap = cleanSnapshot(ls(SHELL_KEY)) || cleanSnapshot({ v: 1 });
    const mk = (tag, cls, parent, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (parent) parent.appendChild(n);
      if (text !== undefined) n.textContent = text;
      return n;
    };
    shellStyleEl = mk('style', '', document.head || host);
    shellStyleEl.id = 'tess-shell-css';
    shellStyleEl.textContent = SHELL_CSS;
    const root = mk('div', '', host);
    root.id = 'tess-shell';
    try { root.setAttribute?.('aria-hidden', 'true'); } catch {}
    const aurora = mk('div', 'tsh-aurora', root);
    // Window tint off means the real ambient stays dark too, so the shell's aurora does the same.
    const tintOff = (ls('tess:settings') || {}).tintWindow === false;
    const cols = tintOff ? [[24, 24, 28], [28, 28, 34], [20, 20, 24], [16, 16, 20]] : snap.colors;
    const avg = [0, 1, 2].map((j) => Math.round(cols.reduce((t, c) => t + c[j], 0) / cols.length * 0.32));
    aurora.style.backgroundColor = `rgb(${avg.join(',')})`;
    const spots = [[18, 30], [82, 28], [30, 80], [78, 78]];
    aurora.style.backgroundImage = cols.map((c, i) => `radial-gradient(45% 45% at ${spots[i % 4][0]}% ${spots[i % 4][1]}%, rgba(${c[0]},${c[1]},${c[2]},0.9), transparent 70%)`).join(',');
    const artBg = (node, url) => { if (url) { node.style.backgroundImage = `url("${url}")`; } };
    // sidebar: the last library rows, or plain skeleton bars on the first ever start
    const side = mk('div', 'tsh-panel tsh-side', root);
    side.style.width = snap.sideW + 'px';
    mk('div', 'tsh-lib-head', side, 'Your Library');
    mk('div', 'tsh-search', side, 'Search');
    const list = mk('div', 'tsh-list', side);
    if (snap.lib.length) {
      let group = '';
      for (const it of snap.lib) {
        if (it.group && it.group !== group) { group = it.group; mk('div', 'tsh-group', list, group); }
        const row = mk('div', 'tsh-row', list);
        artBg(mk('div', 'tsh-art' + (it.round ? ' tsh-round' : ''), row), it.art);
        const tx = mk('div', 'tsh-text', row);
        mk('div', 'tsh-title', tx, it.name);
        if (it.sub) mk('div', 'tsh-sub', tx, it.sub);
      }
    } else {
      for (let i = 0; i < 5; i++) {
        const r = mk('div', 'tsh-skel-row', list);
        mk('div', 'tsh-skel-art', r);
        const col = mk('div', 'tsh-text', r);
        col.style.flex = '1';
        const b1 = mk('div', 'tsh-skel', col); b1.style.width = '62%';
        const b2 = mk('div', 'tsh-skel', col); b2.style.width = '40%';
      }
    }
    // main panel: Home greeting + a Dial-shaped card, or neutral skeleton bars on other pages
    const main = mk('div', 'tsh-panel tsh-main', root);
    const dots = mk('div', 'tsh-topdots', main);
    mk('div', 'tsh-dot', dots); mk('div', 'tsh-dot', dots);
    if (snap.home) {
      mk('h1', 'tsh-greet', main, snap.name ? `${shellGreeting()}, ${snap.name}` : shellGreeting());
      const dial = mk('div', 'tsh-dial', main);
      mk('div', 'tsh-dial-ring', dial);
    } else {
      const t = mk('div', 'tsh-skel', main); t.style.width = '34%'; t.style.height = '26px';
      const block = mk('div', 'tsh-dial', main); block.style.height = '44vh';
    }
    // bar: last track (title, subtitle, artwork, progress) or skeleton bars; same pill geometry as the real bar
    const bar = mk('div', 'tsh-bar', root);
    const ctl = mk('div', 'tsh-ctl', bar);
    mk('div', 'tsh-cdot', ctl); mk('div', 'tsh-cdot', ctl); mk('div', 'tsh-cdot tsh-play', ctl); mk('div', 'tsh-cdot', ctl); mk('div', 'tsh-cdot', ctl);
    const now = mk('div', 'tsh-now', bar);
    artBg(mk('div', 'tsh-bart', now), snap.track.art);
    const metaBox = mk('div', 'tsh-meta', now);
    if (snap.track.title) {
      mk('div', 'tsh-btitle', metaBox, snap.track.title);
      if (snap.track.sub) mk('div', 'tsh-bsub', metaBox, snap.track.sub);
    } else {
      const b1 = mk('div', 'tsh-skel', metaBox); b1.style.width = '46%';
      const b2 = mk('div', 'tsh-skel', metaBox); b2.style.width = '30%';
    }
    const prog = mk('div', 'tsh-prog', now);
    mk('i', '', prog).style.width = Math.round(snap.track.prog * 100) + '%';
    const tools = mk('div', 'tsh-tools', bar);
    for (let i = 0; i < 4; i++) mk('div', 'tsh-cdot', tools);
    if (document.hidden) root.classList?.add('tsh-hidden');
    if (typeof document.addEventListener === 'function') {
      const fn = () => { try { root.classList?.toggle('tsh-hidden', !!document.hidden); } catch {} };
      document.addEventListener('visibilitychange', fn);
      shellVis = { target: document, fn };
    }
    shellEl = root;
    shellTimer = setTimeout(() => dismissShell(true), SHELL_DEADLINE_MS);
  }
  // The API exists even when the shell does not (Tess off, or an old fake page): the signed theme saves the
  // next snapshot through it, and a missing API on an older loader is simply skipped by the theme.
  window.__tessShell = { save: saveShell, dismiss: () => dismissShell(false), shown: () => !!shellEl, snapshot: () => cleanSnapshot(ls(SHELL_KEY)) };
  try { showShell(); } catch { try { removeShell(); } catch {} } // the shell must never delay or break the real boot below

  async function verify(text, sig) {
    try {
      const key = await crypto.subtle.importKey('raw', b64(PUBLIC_KEY), { name: 'Ed25519' }, false, ['verify']);
      return await crypto.subtle.verify({ name: 'Ed25519' }, key, b64(sig), enc.encode(text));
    } catch { return false; }
  }
  // The envelope covers what the loader acts on, including the file contents. `channel` is deliberately not in it: a
  // promote changes only that field, and the signing key must not travel to the promote job.
  const hex = async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const envelope = (m) => JSON.stringify({ version: m.version, js: m.js, css: m.css, jsSha: m.jsSha, cssSha: m.cssSha, rev: Number(m.rev) });
  async function verified(b) {
    if (!b || typeof b.js !== 'string' || typeof b.css !== 'string' || typeof b.sigJs !== 'string' || typeof b.sigCss !== 'string') return false;
    if (b.channel !== channel) return false;
    // Stored copies obey the same forward-only rule as downloads.
    const r = Number(b.rev) || 0;
    if (r < floor() || (floor() > 0 && !b.env)) return false;
    if (!(await verify(b.js, b.sigJs)) || !(await verify(b.css, b.sigCss))) return false;
    if (b.env) {
      if (!(await verify(b.env, b.sigEnv))) return false;
      let e;
      try { e = JSON.parse(b.env); } catch { return false; }
      if (e.version !== b.version || Number(e.rev) !== Number(b.rev)) return false;
      if ((await hex(b.js)) !== e.jsSha || (await hex(b.css)) !== e.cssSha) return false;
    } else if ((Number(b.rev) || 0) > 0) {
      // A rev-tagged cache must carry the envelope that binds its version, rev and contents.
      return false;
    }
    return true;
  }
  async function fetchRelease() {
    for (const get of SOURCES) {
      try {
        const m = JSON.parse(await get('manifest.json'));
        const signed = !!(m.sig && typeof m.sig.envelope === 'string');
        const rev = signed ? Number(m.rev) : 0;
        // Once this Mac has run a release with a rev, an older, pre-rev manifest is a downgrade too.
        if (!signed && floor() > 0) continue;
        if (signed) {
          if (!Number.isInteger(rev) || rev < 1) continue;
          if (!(await verify(envelope(m), m.sig.envelope))) continue;
          if (rev < floor()) continue;
        }
        const cached = ls('tess:bundle');
        if (cached && cached.version === m.version && cached.channel === channel && (Number(cached.rev) || 0) === rev && (await verified(cached))) return cached;
        // The manifest names a file inside dist/ and nothing else. A `../` or a second path segment would be fetched
        // and, if those bytes were ever signed, run. One segment, no slash, no query.
        const partFile = (name) => typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name);
        if (!partFile(m.js) || !partFile(m.css)) continue;
        const [js, css] = await Promise.all([get(m.js), get(m.css)]);
        if (!(await verify(js, m.sig.js)) || !(await verify(css, m.sig.css))) continue;
        // The signatures prove each file, the envelope proves which files this rev is allowed to use.
        if (signed && ((await hex(js)) !== m.jsSha || (await hex(css)) !== m.cssSha)) continue;
        const bundle = { version: m.version, channel, rev, js, css, sigJs: m.sig.js, sigCss: m.sig.css, env: signed ? envelope(m) : null, sigEnv: signed ? m.sig.envelope : null };
        put('tess:bundle', bundle);
        return bundle;
      } catch {}
    }
    return null;
  }

  // A release that fails to start (it never reports ready) is remembered as bad and skipped from then on; Tess runs
  // the last copy that did start instead. So one broken release can never leave anyone with a broken Spotify.
  const fresh = await Promise.race([fetchRelease(), new Promise((r) => setTimeout(() => r(null), 3000))]);
  const good = ls('tess:good');
  const goodHere = good && good.channel === channel;
  const bad = ls('tess:bad');
  let bundle = fresh;
  // The cache is only ever a copy the loader verified itself; a value someone else wrote is not run.
  if (!bundle) { const cached = ls('tess:bundle'); if (await verified(cached)) bundle = cached; }
  if (bundle && bad && bundle.version === bad) bundle = goodHere && good.version !== bad && (await verified(good)) ? good : null;

  const run = (b) => {
    window.__tessReady = false;
    window.__tessVersion = b?.version || 'baseline';
    document.getElementById('tess-css')?.remove();
    if (!b) { document.querySelectorAll('link.userCSS').forEach((l) => { l.disabled = false; }); if (typeof TESS_BASELINE === 'function') TESS_BASELINE(); return; }
    // the newer CSS replaces the installed stylesheet
    document.querySelectorAll('link.userCSS').forEach((l) => { if (/user\.css/.test(l.href)) l.disabled = true; });
    const style = document.createElement('style');
    style.id = 'tess-css';
    style.textContent = b.css;
    document.head.appendChild(style);
    const s = document.createElement('script');
    s.src = URL.createObjectURL(new Blob([b.js], { type: 'text/javascript' }));
    document.head.appendChild(s);
  };
  run(bundle);
  if (!bundle || !bundle.js.includes('__tessReady')) return; // the baseline, or a release from before this check

  // Spotify itself can take a while to be ready; only then does the release get 20 seconds to start.
  // Player.data is not required: it only exists once a track is loaded, so a fresh start would wait the
  // full five minutes here and then mark a healthy release bad (#200).
  const spotifyUp = () => window.Spicetify?.Player && document.querySelector('[data-testid="now-playing-bar"]');
  for (let i = 0; i < 120 && !spotifyUp() && !window.__tessReady; i++) await new Promise((r) => setTimeout(r, 500));
  for (let i = 0; i < 40 && !window.__tessReady; i++) await new Promise((r) => setTimeout(r, 500));
  if (window.__tessReady) {
    dismissShell(false); // the real theme is up; fade the shell out over it (the theme also asks, this is the backstop)
    put('tess:good', bundle);
    if (bundle.rev) put(floorKey, Math.max(bundle.rev, floor()));
    if (bad === bundle.version) put('tess:bad', null);
    return;
  }
  put('tess:bad', bundle.version);
  window.__tess?.dispose?.();
  const fallback = goodHere && good.version !== bundle.version && (await verified(good)) ? good : null;
  run(fallback);
})();
