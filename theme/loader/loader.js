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
  const text = (url, options) => fetch(url, options)
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); });
  const raw = (path, signal) => text(`${API}${path}?ref=${channel}`, { signal, cache: 'no-store', headers: { Accept: 'application/vnd.github.raw' } });
  const cdn = (path, signal) => text(`https://cdn.jsdelivr.net/gh/${REPO}@${channel}/dist/${path}`, { signal, cache: 'no-store' });
  const SOURCES = [raw, cdn];
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const enc = new TextEncoder();
  const ls = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
  const put = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  // The highest release this Mac has actually started, per channel. It only goes up, so a correctly signed but older
  // release served by a mirror or a stale CDN is refused. Per channel: switching stable → dev is not a downgrade.
  const floorKey = `tess:rev:${channel}`;
  const floor = () => { const n = Number(ls(floorKey)); return Number.isFinite(n) && n > 0 ? n : 0; };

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

  async function readBundle(m, signed, get) {
    const [js, css] = await Promise.all([get(m.js, m.jsSha), get(m.css, m.cssSha)]);
    // Both sources use the same signatures and compare the bytes to the hashes in the envelope.
    if (!(await verify(js, m.sig.js)) || !(await verify(css, m.sig.css))) throw new Error('Invalid theme signature');
    if (signed && ((await hex(js)) !== m.jsSha || (await hex(css)) !== m.cssSha)) throw new Error('Invalid theme hash');
    return { version: m.version, channel, rev: signed ? Number(m.rev) : 0, js, css, sigJs: m.sig.js, sigCss: m.sig.css,
      env: signed ? envelope(m) : null, sigEnv: signed ? m.sig.envelope : null };
  }

  async function fetchGitHub(signal, startMirror) {
    for (const get of SOURCES) {
      if (signal.aborted) break;
      try {
        const m = JSON.parse(await get('manifest.json', signal));
        const signed = !!(m.sig && typeof m.sig.envelope === 'string');
        const rev = signed ? Number(m.rev) : 0;
        // Once this Mac has run a release with a rev, an older, pre-rev manifest is a downgrade too.
        if (!signed && floor() > 0) continue;
        if (signed) {
          if (!Number.isInteger(rev) || rev < 1) continue;
          if (![m.jsSha, m.cssSha].every((hash) => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))) continue;
          if (!(await verify(envelope(m), m.sig.envelope))) continue;
          if (rev < floor()) continue;
        }
        const cached = ls('tess:bundle');
        if (cached && cached.version === m.version && cached.channel === channel && (Number(cached.rev) || 0) === rev && (await verified(cached))) {
          return { bundle: cached, cached: true };
        }
        // The manifest names a file inside dist/ and nothing else. A `../` or a second path segment would be fetched
        // and, if those bytes were ever signed, run. One segment, no slash, no query.
        const partFile = (name) => typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name);
        if (!partFile(m.js) || !partFile(m.css)) continue;
        const download = readBundle(m, signed, (name) => get(name, signal));
        // Only the GitHub channel list can select a release. Its signature does not bind the channel name.
        if (signed) startMirror(m);
        return { bundle: await download };
      } catch {}
    }
    return null;
  }

  async function fetchRelease() {
    const github = new AbortController();
    const mirror = new AbortController();
    let pendingMirror;
    let mirrorRev = 0;
    const startMirror = (m, resolve) => {
      if (pendingMirror || !['dev', 'beta', 'stable'].includes(channel) || m.js !== 'theme.js' || m.css !== 'user.css') return;
      mirrorRev = Number(m.rev);
      const timeout = setTimeout(() => mirror.abort(), 750);
      const get = (name, hash) => text(`https://updates.janus.ing/${channel}/parts/${hash}/${name}`, {
        credentials: 'omit', redirect: 'error', signal: mirror.signal,
      });
      pendingMirror = readBundle(m, true, get).then((bundle) => ({ bundle }), () => null).finally(() => {
        clearTimeout(timeout);
        mirror.abort();
      });
      pendingMirror.then((result) => { if (result) resolve(result); });
    };
    // Keep the existing GitHub and CDN attempts running while the mirror responds.
    const result = await new Promise((resolve) => {
      fetchGitHub(github.signal, (m) => startMirror(m, resolve))
        .then(async (fromGitHub) => {
          // A stale CDN can answer before the files named by the newer GitHub manifest arrive.
          if (fromGitHub && fromGitHub.bundle.rev >= mirrorRev) resolve(fromGitHub);
          else resolve(await pendingMirror || fromGitHub);
        });
    });
    github.abort();
    mirror.abort();
    if (result && !result.cached) put('tess:bundle', result.bundle);
    return result?.bundle || null;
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
