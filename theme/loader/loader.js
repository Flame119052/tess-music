// Tess Music loader — the only Tess code written into Spotify, by the installer or, when the loader itself changes, by
// the background updater through `tess-patcher swap-apps` (D-86), which swaps in a complete, checked copy of the folder.
// On every Spotify start it verifies any cached copy for its channel and runs it at once so Tess appears with Spotify,
// while checking for a newer signed release in the background for the next start. On a first-ever start, channel switch
// or invalid cache it fetches synchronously (up to 3 s), falling back to the last good copy or TESS_BASELINE.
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
  const stored = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const parse = (value) => { try { return JSON.parse(value); } catch { return null; } };
  const ls = (k) => parse(stored(k));
  const put = (k, v, encoded = false) => {
    try {
      if (v == null) localStorage.removeItem(k);
      else localStorage.setItem(k, encoded ? v : JSON.stringify(v));
      return true;
    } catch { return false; }
  };
  // The highest release this Mac has actually started, per channel. It only goes up, so a correctly signed but older
  // release served by a mirror or a stale CDN is refused. Per channel: switching stable → dev is not a downgrade.
  const floorKey = `tess:rev:${channel}`;
  const floor = () => { const n = Number(ls(floorKey)); return Number.isFinite(n) && n > 0 ? n : 0; };

  let keyPromise;
  const pubKey = () => (keyPromise ||= crypto.subtle.importKey('raw', b64(PUBLIC_KEY), { name: 'Ed25519' }, false, ['verify']));
  async function verifyBytes(bytes, sig) {
    try {
      return await crypto.subtle.verify({ name: 'Ed25519' }, await pubKey(), b64(sig), bytes);
    } catch { return false; }
  }
  const verify = (text, sig) => verifyBytes(enc.encode(text), sig);
  // The envelope covers what the loader acts on, including the file contents. `channel` is deliberately not in it: a
  // promote changes only that field, and the signing key must not travel to the promote job.
  const hexBytes = async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const envelope = (m) => JSON.stringify({ version: m.version, js: m.js, css: m.css, jsSha: m.jsSha, cssSha: m.cssSha, rev: Number(m.rev) });
  // Reuse UTF-8 bytes encoded during verification when creating Blob URLs so run() never re-encodes ~430 KB (#200).
  const verifiedBytes = new WeakMap();
  const realBlob = (() => { try { return new Blob([new Uint8Array(1)]).size === 1; } catch { return false; } })();
  // Encoding and checking the signed files can otherwise monopolise Spotify's startup task.
  // Yield between stages when supported. No file is handed to the page until all five checks pass.
  const yieldToSpotify = async () => {
    try { await window.scheduler?.yield?.(); } catch { /* a cancelled task still has to verify */ }
  };
  async function verified(b) {
    if (!b || typeof b.js !== 'string' || typeof b.css !== 'string' || typeof b.sigJs !== 'string' || typeof b.sigCss !== 'string') return false;
    if (b.channel !== channel) return false;
    // Stored copies obey the same forward-only rule as downloads.
    const r = Number(b.rev) || 0;
    if (r < floor() || (floor() > 0 && !b.env)) return false;
    if (b.env) {
      if (typeof b.sigEnv !== 'string') return false;
      let e;
      try { e = JSON.parse(b.env); } catch { return false; }
      if (!e || e.version !== b.version || Number(e.rev) !== Number(b.rev)) return false;
      await yieldToSpotify();
      const jsBytes = enc.encode(b.js);
      const cssBytes = enc.encode(b.css);
      await yieldToSpotify();
      const [okJs, okCss, okEnv, jsSha, cssSha] = await Promise.all([
        verifyBytes(jsBytes, b.sigJs),
        verifyBytes(cssBytes, b.sigCss),
        verifyBytes(enc.encode(b.env), b.sigEnv),
        hexBytes(jsBytes),
        hexBytes(cssBytes),
      ]);
      const ok = okJs && okCss && okEnv && jsSha === e.jsSha && cssSha === e.cssSha;
      if (!ok) return false;
      await yieldToSpotify();
      // Another window may have started a newer release while this one was checking the cache.
      if (r < floor()) return false;
      if (realBlob) verifiedBytes.set(b, { jsBytes, cssBytes });
      return true;
    }
    if (r > 0) {
      // A rev-tagged cache must carry the envelope that binds its version, rev and contents.
      return false;
    }
    const jsBytes = enc.encode(b.js);
    const cssBytes = enc.encode(b.css);
    const [okJs, okCss] = await Promise.all([verifyBytes(jsBytes, b.sigJs), verifyBytes(cssBytes, b.sigCss)]);
    const ok = okJs && okCss;
    if (ok && realBlob) verifiedBytes.set(b, { jsBytes, cssBytes });
    return ok;
  }

  async function readBundle(m, signed, get) {
    const [js, css] = await Promise.all([get(m.js, m.jsSha), get(m.css, m.cssSha)]);
    const rev = signed ? Number(m.rev) : 0;
    const jsBytes = enc.encode(js);
    const cssBytes = enc.encode(css);
    const [okJs, okCss, jsSha, cssSha] = await Promise.all([
      verifyBytes(jsBytes, m.sig.js),
      verifyBytes(cssBytes, m.sig.css),
      signed ? hexBytes(jsBytes) : Promise.resolve(null),
      signed ? hexBytes(cssBytes) : Promise.resolve(null),
    ]);
    if (!okJs || !okCss) throw new Error('Invalid theme signature');
    // The signatures prove each file, the envelope proves which files this rev is allowed to use.
    if (signed && (jsSha !== m.jsSha || cssSha !== m.cssSha)) throw new Error('Invalid theme hash');
    const bundle = { version: m.version, channel, rev, js, css, sigJs: m.sig.js, sigCss: m.sig.css, env: signed ? envelope(m) : null, sigEnv: signed ? m.sig.envelope : null };
    if (realBlob) verifiedBytes.set(bundle, { jsBytes, cssBytes });
    return bundle;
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
        // A background check usually finds the exact bytes we just verified. Never reuse that
        // result for a changed cache, another manifest or a previous startup.
        const current = stored('tess:bundle');
        if (signed && bundle && bundle === cached && current === cachedText && bundle.env === envelope(m)
            && bundle.sigEnv === m.sig.envelope && bundle.sigJs === m.sig.js && bundle.sigCss === m.sig.css) {
          return { bundle, cached: true };
        }
        const candidate = current === cachedText ? cached : parse(current);
        if (candidate && candidate.version === m.version && candidate.channel === channel && (Number(candidate.rev) || 0) === rev && (await verified(candidate))) {
          return { bundle: candidate, cached: true };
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

  async function fetchRelease(background = false) {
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
    if (result && !result.cached) {
      // Let the first paint finish before serializing a background update. A previous run may have
      // raised the floor while either download was still in flight.
      if (background) await new Promise((r) => {
        if (typeof requestIdleCallback === 'function') requestIdleCallback(r, { timeout: 500 });
        else setTimeout(r, 15);
      });
      // A large update otherwise serializes and writes hundreds of KB in one main-thread turn.
      // Keep the storage write atomic so a crash can never leave half a release.
      let json;
      try { json = JSON.stringify(result.bundle); } catch { /* treat as a failed write */ }
      if (background) await yieldToSpotify();
      if (result.bundle.rev < floor()) return null;
      // A download that finishes late must not replace a newer verified copy stored meanwhile.
      const held = background ? ls('tess:bundle') : null;
      if (held && held.channel === channel && Number(held.rev) > result.bundle.rev && (await verified(held))) return held;
      // With storage full, keeping the old copy would start that old release for ever. Without it the next start
      // downloads the update and runs it directly; tess:good still covers a start with no network.
      if (!json || !put('tess:bundle', json, true)) put('tess:bundle', null);
    }
    return result?.bundle || null;
  }

  // A release that fails to start (it never reports ready) is remembered as bad and skipped from then on; Tess runs
  // the last copy that did start instead. So one broken release can never leave anyone with a broken Spotify.
  // Read tess:good lazily so a normal cached start avoids parsing a second ~430 KB JSON blob before first paint (#200).
  let goodLoaded = false;
  let goodCache = null;
  const readGood = () => {
    if (!goodLoaded) {
      goodLoaded = true;
      const text = stored('tess:good');
      goodCache = text === cachedText ? cached : parse(text);
    }
    return goodCache;
  };
  const goodHere = () => { const g = readGood(); return g && g.channel === channel ? g : null; };
  const bad = ls('tess:bad');
  let cachedText = stored('tess:bundle');
  let cached = parse(cachedText);
  const starting = ls('tess:starting');
  const isStarting = (v) => !!(starting && starting.version === v && starting.channel === channel);
  const sameBundle = (a, b) => !!a && !!b && a.version === b.version && a.channel === b.channel
    && (Number(a.rev) || 0) === (Number(b.rev) || 0)
    && a.sigJs === b.sigJs && a.sigCss === b.sigCss && a.sigEnv === b.sigEnv
    && a.env === b.env && a.js === b.js && a.css === b.css;

  // Crash/freeze lock-in guard (#200): if a previous cached start died or hung the main thread before reporting
  // ready and settling its background check, tess:starting still names that version. Do not run it at once:
  // fetch first (3 s limit), then prefer a verified tess:good of another version, and only then retry the cached copy.
  // Never mark a version bad from tess:starting alone — an early quit only costs one slower fetch-first start.
  const interrupted = !!(cached && isStarting(cached.version));

  // The cache is only ever a copy the loader verified itself; a value someone else wrote is not run.
  let bundle = null;
  let bgFetch = null;
  if (cached && !interrupted) {
    if (bad && cached.version === bad) {
      const g = goodHere();
      if (g && g.version !== bad && !isStarting(g.version) && (await verified(g))) bundle = g;
    } else if (await verified(cached)) {
      bundle = cached;
    }
  }
  if (!bundle) {
    const fresh = await Promise.race([fetchRelease(false), new Promise((r) => setTimeout(() => r(null), 3000))]);
    if (interrupted) {
      const g = goodHere();
      const otherGood = g && g.version !== cached.version && (!bad || g.version !== bad) && (await verified(g)) ? g : null;
      if (fresh && fresh.version !== cached.version && (!bad || fresh.version !== bad)) bundle = fresh;
      else if (otherGood) bundle = otherGood;
      else if (fresh && (!bad || fresh.version !== bad)) bundle = fresh;
      else if ((!bad || cached.version !== bad) && (await verified(cached))) bundle = cached;
    } else {
      bundle = fresh;
      if (!bundle && cached && (await verified(cached))) bundle = cached;
      if (bundle && bad && bundle.version === bad) {
        const g = goodHere();
        bundle = g && g.version !== bad && (await verified(g)) ? g : null;
      }
      if (!bundle) {
        const g = goodHere();
        if (g && (!bad || g.version !== bad) && (await verified(g))) bundle = g;
      }
    }
  } else {
    // Verified cache runs immediately; stage any newer signed release in the background for the next start.
    bgFetch = new Promise((r) => setTimeout(r, 0)).then(() => fetchRelease(true)).catch(() => null);
  }

  // Record tess:starting before executing code that belongs to tess:bundle so a freeze/crash on the main thread
  // cannot lock itself in. When falling back to a different tess:good while tess:bundle still holds the interrupted
  // version, keep the existing tess:starting marker intact so the next online start still fetches first.
  const keepInterruptedMarker = interrupted && bundle && cached && bundle.version !== cached.version && ls('tess:bundle')?.version === cached.version;
  if (bundle && !keepInterruptedMarker) put('tess:starting', { version: bundle.version, channel });

  let runId = 0;
  const run = (b) => {
    const myRun = ++runId;
    window.__tessReady = false;
    window.__tessVersion = b?.version || 'baseline';
    const oldCss = document.getElementById('tess-css');
    if (oldCss) {
      if (oldCss.href && oldCss.href.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(oldCss.href); } catch {}
      }
      oldCss.remove();
    }
    if (!b) { document.querySelectorAll('link.userCSS').forEach((l) => { l.disabled = false; }); if (typeof TESS_BASELINE === 'function') TESS_BASELINE(); return; }
    // Load the script first (default async) so V8 executes it without waiting for the stylesheet blob, while
    // link.userCSS stays active until the verified stylesheet blob finishes loading (zero unstyled flash, #200).
    // If the blob <link> fails to load, fall back to an inline <style> with the exact same verified CSS.
    const bytes = verifiedBytes.get(b);
    // The blobs take their own copies. A rollback can still use the verified strings.
    verifiedBytes.delete(b);
    const s = document.createElement('script');
    s.src = URL.createObjectURL(new Blob([bytes ? bytes.jsBytes : b.js], { type: 'text/javascript' }));
    const scriptUrl = s.src;
    s.onload = s.onerror = () => {
      try { URL.revokeObjectURL(scriptUrl); } catch {}
      s.remove?.();
    };
    document.head.appendChild(s);
    const disableStockCss = () => {
      if (myRun !== runId) return;
      document.querySelectorAll('link.userCSS').forEach((l) => { if (/user\.css/.test(l.href)) l.disabled = true; });
    };
    const cssUrl = URL.createObjectURL(new Blob([bytes ? bytes.cssBytes : b.css], { type: 'text/css' }));
    const link = document.createElement('link');
    link.id = 'tess-css';
    link.rel = 'stylesheet';
    link.href = cssUrl;
    link.onload = () => {
      link.onload = link.onerror = null;
      disableStockCss();
    };
    link.onerror = () => {
      if (myRun !== runId) return;
      if (typeof URL.revokeObjectURL === 'function') { try { URL.revokeObjectURL(cssUrl); } catch {} }
      link.remove?.();
      disableStockCss();
      const style = document.createElement('style');
      style.id = 'tess-css';
      style.textContent = b.css;
      document.head.appendChild(style);
    };
    document.head.appendChild(link);
  };
  // ---- updates while Spotify stays open (#323) ----
  // The theme's update card reads window.__tessUpdate.offer ({ version, notes, live, seconds } or null), hears
  // `tess:update` when it changes, and calls apply(version) when `live`. Nothing else is shared with it. An offer is
  // only ever a copy this loader has verified and stored, which the next start would run anyway.
  function follow(running) {
    const EVERY = 300000;
    let current = running, staged = null, busy = false, wait = EVERY;
    // If the exact cache we started is still on disk, there is no update to offer.
    const unchanged = running === cached && stored('tess:bundle') === cachedText;
    // The startup check has finished. A long-lived update timer otherwise retains the entire
    // cache string and old releases, even after switching to a newer one.
    cachedText = cached = bundle = goodCache = null;
    const channelNow = () => ls('tess:settings')?.channel || 'stable';
    // Proven on a Mac with a song playing: no pause or jump through six swaps (#323, D-254). '0' turns it off.
    const canSwap = () => stored('tess:live-apply') !== '0';
    const notes = (js) => {
      try { return JSON.parse(/^window\.__tessNotes = (\[.*\]);$/m.exec(js.slice(0, 4000))[1]).filter((n) => typeof n === 'string').slice(0, 3); } catch { return []; }
    };
    const api = { offer: null };
    const offer = (b) => {
      staged = b && b.channel === channel && channelNow() === channel && Number(b.rev) > Number(current.rev)
        && b.version !== current.version && b.version !== ls('tess:bad') ? b : null;
      const next = staged && { version: staged.version, notes: notes(staged.js), live: canSwap(), seconds: (Number(ls('tess:swap-ms')) || 0) / 1000 };
      if (JSON.stringify(next) === JSON.stringify(api.offer)) return;
      api.offer = next;
      try { window.dispatchEvent(new Event('tess:update')); } catch {}
    };
    const offerStored = async () => {
      const held = ls('tess:bundle');
      offer(held && (await verified(held)) ? held : null);
    };
    // true once GitHub has answered and anything newer is stored; false when that could not be done
    let asking = null;
    const check = () => asking || (asking = look().finally(() => { asking = null; }));
    const look = async () => {
      if (busy) return false;
      busy = true;
      const abort = new AbortController();
      const timeout = setTimeout(() => abort.abort(), 10000);
      try {
        if (channelNow() !== channel) { offer(null); return false; }
        // The raw address has no hourly limit, unlike the API. It only hints: fetchRelease verifies everything.
        const m = JSON.parse(await text(`https://raw.githubusercontent.com/${REPO}/${channel}/dist/manifest.json`, { signal: abort.signal, cache: 'no-store' }));
        if (Number(m.rev) > Math.max(Number(current.rev), Number(staged?.rev) || 0)) {
          await fetchRelease(true);
          await offerStored();
          if (Number(staged?.rev) !== Number(m.rev)) throw new Error('not stored');
        }
        wait = EVERY;
        return true;
      } catch {
        wait = Math.min(wait * 2, 3600000);
        return false;
      } finally {
        clearTimeout(timeout);
        busy = false;
      }
    };
    const swap = async (b) => {
      try {
        window.__tess?.dispose?.();
        run(b);
      } catch { return false; }
      for (let i = 0; i < 40 && !window.__tessReady; i++) await new Promise((r) => setTimeout(r, 500));
      return !!window.__tessReady;
    };
    api.apply = async (version) => {
      if (busy || !canSwap()) return false;
      busy = true;
      try {
        const b = staged;
        if (!b || b.version !== version || !(await verified(b))) return false;
        // Checked after the wait above: the channel, the floor, the bad mark and the stored copy can all have moved.
        if (channelNow() !== channel || Number(b.rev) < floor() || ls('tess:bad') === b.version || !sameBundle(ls('tess:bundle'), b)) return false;
        if (!put('tess:starting', { version: b.version, channel })) return false;
        const began = Date.now();
        const ok = await swap(b);
        if (ok) {
          current = b;
          // The floor rises only once B is the saved fallback, or a later failure could find nothing it may run.
          if (put('tess:good', b) && b.rev > floor()) put(floorKey, b.rev);
          put('tess:swap-ms', Date.now() - began);
        } else {
          put('tess:bad', b.version);
          await swap(current);
        }
        put('tess:starting', null);
        return ok;
      } finally {
        busy = false;
        await offerStored();
      }
    };
    // the listener asked: the same verified check, without waiting for the timer
    api.check = check;
    window.__tessUpdate = api;
    // one timer for the life of the page; it backs off while GitHub cannot be reached
    const tick = async () => { await check(); setTimeout(tick, wait); };
    if (unchanged) setTimeout(tick, wait);
    else offerStored().then(() => setTimeout(tick, wait));
  }

  run(bundle);
  if (!bundle || !bundle.js.includes('__tessReady')) {
    if (bgFetch) await bgFetch;
    if (!keepInterruptedMarker) put('tess:starting', null);
    return; // the baseline, or a release from before this check
  }

  // Spotify itself can take a while to be ready; only then does the release get 20 seconds to start.
  // Player.data is not required: it only exists once a track is loaded, so a fresh start would wait the
  // full five minutes here and then mark a healthy release bad (#200).
  const spotifyUp = () => window.Spicetify?.Player && document.querySelector('[data-testid="now-playing-bar"]');
  for (let i = 0; i < 120 && !spotifyUp() && !window.__tessReady; i++) await new Promise((r) => setTimeout(r, 500));
  for (let i = 0; i < 40 && !window.__tessReady; i++) await new Promise((r) => setTimeout(r, 500));
  if (window.__tessReady) {
    if (!sameBundle(readGood(), bundle)) put('tess:good', bundle);
    if (bundle.rev && bundle.rev > floor()) put(floorKey, bundle.rev);
    if (bad === bundle.version) put('tess:bad', null);
    if (bgFetch) await bgFetch;
    if (!keepInterruptedMarker) put('tess:starting', null);
    // only a theme that can show the card needs watching for
    if (bundle.js.includes('__tessUpdate')) follow(bundle);
    return;
  }
  put('tess:bad', bundle.version);
  window.__tess?.dispose?.();
  const g = goodHere();
  const fallback = g && g.version !== bundle.version && (await verified(g)) ? g : null;
  run(fallback);
  if (bgFetch) await bgFetch;
  if (!keepInterruptedMarker) put('tess:starting', null);
})();
