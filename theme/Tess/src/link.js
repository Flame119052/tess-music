// Tess Music — single link between Tess and Spotify (#247).
// Every call to Spotify goes through window.TessLink so missing, late, or changed Spotify
// services never throw into Tess and turn off at most one feature.
// Windows has no traffic lights, has its window buttons top right, and says Ctrl and PC. Every Windows difference asks this.
window.__tessWin = /^Win/.test(window.navigator?.platform || '');
if (window.__tessWin) window.document?.documentElement?.classList.add('tess-win');
(function tessLink() {
  window.TessLink?.dispose?.();

  let disposed = false;
  const safe = (fn, fallback) => {
    try {
      return fn();
    } catch {
      return fallback;
    }
  };
  const safeAsync = async (fn, fallback) => {
    try {
      return await fn();
    } catch {
      return fallback;
    }
  };

  // ---------- raw Spicetify accessors (PR A: wrapper-backed; never throw) ----------
  const sp = () => safe(() => window.Spicetify, null);
  const platform = () => safe(() => sp()?.Platform, null);

  function getPlayer() {
    const p = safe(() => sp()?.Player, null);
    if (!p) return null;
    // Where the wrapper never binds Player.origin, point it at PlayerAPI so player state works (D-124).
    safe(() => {
      if (!p.origin) {
        const api = platform()?.PlayerAPI;
        if (api) {
          Object.defineProperty(p, 'origin', {
            configurable: true,
            enumerable: true,
            get: () => safe(() => platform()?.PlayerAPI, undefined),
          });
        }
      }
    });
    return p;
  }

  const getPlayerAPI = () => safe(() => platform()?.PlayerAPI, null);
  const getPlaybackAPI = () => safe(() => platform()?.PlaybackAPI, null);
  const getHistory = () => safe(() => platform()?.History, null);
  const getLibraryAPI = () => safe(() => platform()?.LibraryAPI, null);
  const getRootlistAPI = () => safe(() => platform()?.RootlistAPI, null);
  const getRecentlyPlayedAPI = () => safe(() => platform()?.RecentlyPlayedAPI, null);
  const getPlaylistAPI = () => safe(() => platform()?.PlaylistAPI, null);
  const getUserAPI = () => safe(() => platform()?.UserAPI, null);
  const getClipboardAPI = () => safe(() => platform()?.ClipboardAPI, null);
  const getQueue = () => safe(() => sp()?.Queue, null);
  const getCosmos = () => safe(() => sp()?.CosmosAsync, null);
  const getGraphQL = () => safe(() => sp()?.GraphQL, null);
  const getGraphQLLoader = () => safe(() => {
    const fn = platform()?.GraphQLLoader;
    return typeof fn === 'function' ? fn : null;
  }, null);
  const getGraphQLRunner = () => getGraphQLLoader() || safe(() => {
    const fn = getGraphQL()?.Request;
    return typeof fn === 'function' ? fn : null;
  }, null);
  const getMenuCtor = () => safe(() => sp()?.Menu?.Item, null);
  const getSnackbarFn = () => safe(() => {
    const fn = sp()?.Snackbar?.enqueueSnackbar;
    return typeof fn === 'function' ? fn : null;
  }, null);
  const getNotifyFn = () => safe(() => {
    const fn = sp()?.showNotification;
    return typeof fn === 'function' ? fn : null;
  }, null);

  // ---------- player events (follows late arrival and replaced Spicetify.Player objects, D-124) ----------
  const playerSubs = new Map();
  let attachedPlayer = null;
  const attachedHandlers = new Map();
  let playerWatch = 0, playerWatchMs = 0, attachedSince = 0;

  function detachPlayer() {
    if (!attachedPlayer) return;
    for (const [type, handler] of attachedHandlers) {
      safe(() => attachedPlayer.removeEventListener?.(type, handler));
    }
    attachedHandlers.clear();
    attachedPlayer = null;
    attachedSince = 0;
  }

  function ensurePlayerHandler(p, type) {
    if (attachedHandlers.has(type)) return;
    const handler = (ev) => {
      const set = playerSubs.get(type);
      if (!set) return;
      for (const cb of [...set]) safe(() => cb(ev));
    };
    safe(() => {
      p.addEventListener?.(type, handler);
      attachedHandlers.set(type, handler);
    });
  }

  function syncPlayerListeners() {
    if (disposed) return;
    const p = getPlayer();
    if (!p) {
      if (attachedPlayer) detachPlayer();
      return;
    }
    if (p !== attachedPlayer) {
      // Detach first: Spicetify's webpack binding copies the same eventListeners map onto the new Player.
      detachPlayer();
      attachedPlayer = p;
      attachedSince = Date.now();
      for (const type of playerSubs.keys()) ensurePlayerHandler(p, type);
    } else {
      for (const type of playerSubs.keys()) ensurePlayerHandler(p, type);
    }
  }

  function totalPlayerSubs() {
    let n = 0;
    for (const set of playerSubs.values()) n += set.size;
    return n;
  }

  function schedulePlayerWatch(ms) {
    if (playerWatch && playerWatchMs === ms) return;
    if (playerWatch) clearInterval(playerWatch);
    playerWatchMs = ms;
    playerWatch = setInterval(() => {
      if (disposed) { clearInterval(playerWatch); playerWatch = 0; playerWatchMs = 0; return; }
      if (typeof document !== 'undefined' && document.hidden) return;
      syncPlayerListeners();
      // Poll fast during startup/swap windows, then back off from 20 Hz to 0.5 Hz once stable.
      const want = attachedPlayer && attachedSince && Date.now() - attachedSince > 3000 ? 2000 : 50;
      if (want !== playerWatchMs) schedulePlayerWatch(want);
    }, ms);
  }

  function updatePlayerWatch() {
    if (disposed || totalPlayerSubs() === 0) {
      if (playerWatch) { clearInterval(playerWatch); playerWatch = 0; playerWatchMs = 0; }
      return;
    }
    if (!playerWatch) schedulePlayerWatch(50);
  }

  // ---------- URI parsing fallback ----------
  function parseUriPath(uri) {
    if (typeof uri !== 'string' || !uri.startsWith('spotify:')) return '';
    if (uri === 'spotify:local-files' || uri === 'spotify:collection:local-files') return '/collection/local-files';
    const parts = uri.split(':');
    if (parts[1] === 'user' && parts[3] === 'playlist' && parts[4]) return `/playlist/${parts[4]}`;
    if (parts[1] === 'user' && parts[3] === 'collection') return '/collection/tracks';
    if (parts.length >= 3 && parts[1] && parts[2]) return `/${parts[1]}/${parts[2]}`;
    return '';
  }

  // ---------- player ----------
  function readPlayerData() {
    syncPlayerListeners();
    const p = getPlayer();
    if (!p) return null;
    const d = safe(() => p.data, null);
    if (d && typeof d === 'object') return d;
    const st = safe(() => p.origin?._state, null);
    return st && typeof st === 'object' ? st : null;
  }

  function readItem() {
    const d = readPlayerData();
    const it = safe(() => d?.item, null);
    return it && typeof it === 'object' ? it : null;
  }

  function hasLoadedSong() {
    const it = readItem();
    return Boolean(it && (it.uri || it.name || it.metadata?.title));
  }

  function readDuration() {
    if (!hasLoadedSong()) return 0;
    const p = getPlayer();
    const v = safe(() => p?.getDuration?.(), 0);
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
    const it = readItem();
    const fallback = Number(it?.duration?.milliseconds || it?.metadata?.duration || 0);
    return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
  }

  function readProgress() {
    if (!hasLoadedSong()) return 0;
    const p = getPlayer();
    const v = safe(() => p?.getProgress?.(), 0);
    // Reject NaN, negative values, and raw epoch clock leaks (Date.now() > 1e12 when timestamp is 0).
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e12) return 0;
    return v;
  }

  const player = {
    ready: () => Boolean(getPlayer()),
    data: readPlayerData,
    item: readItem,
    context: () => {
      const ctx = safe(() => readPlayerData()?.context, null);
      return ctx && typeof ctx === 'object' ? ctx : null;
    },
    contextUri: () => {
      const d = readPlayerData();
      return safe(() => d?.context?.uri || d?.context_uri || null, null);
    },
    // Honest player state: with no song loaded, never report playing or clock time.
    isPlaying: () => {
      if (!hasLoadedSong()) return false;
      const p = getPlayer();
      return Boolean(safe(() => p?.isPlaying?.(), false));
    },
    getProgress: readProgress,
    getDuration: readDuration,
    getProgressPercent: () => {
      const dur = readDuration();
      if (dur <= 0) return 0;
      return Math.min(1, Math.max(0, readProgress() / dur));
    },
    getVolume: () => {
      const p = getPlayer();
      const v = safe(() => p?.getVolume?.(), null);
      if (typeof v === 'number' && Number.isFinite(v)) return Math.min(1, Math.max(0, v));
      const raw = safe(() => getPlaybackAPI()?._volume, null);
      return typeof raw === 'number' && Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
    },
    setVolume: (v) => safe(() => {
      const p = getPlayer();
      if (typeof p?.setVolume === 'function') { p.setVolume(v); return true; }
      const pb = getPlaybackAPI();
      if (typeof pb?.setVolume === 'function') { pb.setVolume(v); return true; }
      return false;
    }, false),
    getShuffle: () => Boolean(safe(() => getPlayer()?.getShuffle?.(), false)),
    toggleShuffle: () => safe(() => {
      const p = getPlayer();
      if (typeof p?.toggleShuffle !== 'function') return false;
      p.toggleShuffle();
      return true;
    }, false),
    getRepeat: () => {
      const r = safe(() => getPlayer()?.getRepeat?.(), 0);
      return r === 1 || r === 2 ? r : 0;
    },
    toggleRepeat: () => safe(() => {
      const p = getPlayer();
      if (typeof p?.toggleRepeat !== 'function') return false;
      p.toggleRepeat();
      return true;
    }, false),
    getHeart: () => {
      if (!hasLoadedSong()) return false;
      return Boolean(safe(() => getPlayer()?.getHeart?.(), false));
    },
    play: () => safe(() => {
      const p = getPlayer();
      if (typeof p?.play !== 'function') return false;
      p.play();
      return true;
    }, false),
    pause: () => safe(() => {
      const p = getPlayer();
      if (typeof p?.pause !== 'function') return false;
      p.pause();
      return true;
    }, false),
    togglePlay: () => safe(() => {
      const p = getPlayer();
      if (typeof p?.togglePlay !== 'function') return false;
      p.togglePlay();
      return true;
    }, false),
    next: () => safe(() => {
      const p = getPlayer();
      if (typeof p?.next !== 'function') return false;
      p.next();
      return true;
    }, false),
    back: () => safe(() => {
      const p = getPlayer();
      if (typeof p?.back !== 'function') return false;
      p.back();
      return true;
    }, false),
    seek: (ms) => safe(() => {
      const p = getPlayer();
      if (typeof p?.seek !== 'function') return false;
      p.seek(ms);
      return true;
    }, false),
    playUri: (uri, ctx, opts) => safeAsync(async () => {
      const p = getPlayer();
      if (typeof p?.playUri !== 'function') return false;
      await p.playUri(uri, ctx, opts);
      return true;
    }, false),
    playContext: (args, ctx, opts) => safeAsync(async () => {
      const api = getPlayerAPI();
      if (typeof api?.play !== 'function') return false;
      await api.play(args, ctx, opts);
      return true;
    }, false),
    getState: () => safe(() => {
      const api = getPlayerAPI();
      const st = typeof api?.getState === 'function' ? api.getState() : null;
      if (!st || typeof st !== 'object') return { previousItems: [], nextItems: [] };
      return {
        ...st,
        previousItems: Array.isArray(st.previousItems) ? st.previousItems : [],
        nextItems: Array.isArray(st.nextItems) ? st.nextItems : [],
      };
    }, { previousItems: [], nextItems: [] }),
    on: (type, cb) => {
      if (typeof type !== 'string' || typeof cb !== 'function') return () => {};
      let set = playerSubs.get(type);
      if (!set) { set = new Set(); playerSubs.set(type, set); }
      set.add(cb);
      syncPlayerListeners();
      updatePlayerWatch();
      return () => player.off(type, cb);
    },
    off: (type, cb) => {
      const set = playerSubs.get(type);
      if (!set) return;
      set.delete(cb);
      if (set.size === 0) {
        playerSubs.delete(type);
        const handler = attachedHandlers.get(type);
        if (handler && attachedPlayer) {
          safe(() => attachedPlayer.removeEventListener?.(type, handler));
          attachedHandlers.delete(type);
        }
      }
      updatePlayerWatch();
    },
  };

  // ---------- queue (Spotify PlayerAPI.getQueue first, Spicetify.Queue second, #259) ----------
  function normalizeQueueItem(raw, isQueued = false) {
    if (!raw || typeof raw !== 'object') return null;
    const ct = raw.contextTrack && typeof raw.contextTrack === 'object' ? raw.contextTrack : null;
    const m = (ct?.metadata && typeof ct.metadata === 'object' ? ct.metadata : null)
      || (raw.metadata && typeof raw.metadata === 'object' ? raw.metadata : null)
      || {};
    const title = String(raw.name || m.title || '');
    const uri = String(raw.uri || ct?.uri || '');
    if (!title && !uri) return null;
    const artist = (Array.isArray(raw.artists) ? raw.artists.map((a) => a?.name).filter(Boolean).join(', ') : '')
      || String(m.artist_name || '');
    const image = String(
      raw.images?.[0]?.url
      || raw.album?.images?.[0]?.url
      || m.image_url
      || m.image_small_url
      || ''
    );
    return {
      uri,
      uid: String(raw.uid || ct?.uid || ''),
      title,
      artist,
      image,
      queued: Boolean(isQueued || raw.provider === 'queue' || m.is_queued === 'true'),
    };
  }

  // The full-screen queue passes Spotify's exact items back to skipTo, including local tracks and repeated URIs.
  function queueSnapshot() {
    const native = safe(() => getPlayerAPI()?.getQueue?.(), null);
    if (Array.isArray(native?.queued) || Array.isArray(native?.nextUp)) {
      return { current: native.current, queued: Array.isArray(native.queued) ? native.queued : [],
        nextUp: Array.isArray(native.nextUp) ? native.nextUp : [] };
    }
    const tracks = safe(() => getQueue()?.nextTracks, null);
    const nextUp = Array.isArray(tracks) ? tracks.map((raw) => {
      const t = raw?.contextTrack;
      return t ? { ...t, provider: raw.provider, name: t.metadata?.title,
        artists: [{ name: t.metadata?.artist_name }], images: [{ url: t.metadata?.image_url }] } : raw;
    }) : [];
    return { current: null, queued: [], nextUp };
  }

  function readQueueTracks() {
    const { queued, nextUp } = queueSnapshot();
    return [...queued.map((t) => normalizeQueueItem(t, true)), ...nextUp.map((t) => normalizeQueueItem(t))].filter(Boolean);
  }

  const queueSig = () => readQueueTracks().map((t) => `${t.uid || t.uri}:${t.queued ? 1 : 0}`).join('|');

  const queue = {
    snapshot: queueSnapshot,
    // Empty and unavailable mean different things before starting a song.
    // Only the native queue separates personal additions unambiguously.
    playback: () => safe(() => {
      const q = getPlayerAPI()?.getQueue?.();
      if (!Array.isArray(q?.queued) || !Array.isArray(q?.nextUp)) return null;
      return { queued: q.queued, nextUp: q.nextUp };
    }, null),
    nextTracks: readQueueTracks,
    add: (uris) => safeAsync(async () => {
      const api = getPlayerAPI();
      if (typeof api?.addToQueue === 'function') { await api.addToQueue(uris); return true; }
      if (typeof api?._queue?.addToQueue === 'function') { await api._queue.addToQueue(uris); return true; }
      const fn = safe(() => sp()?.addToQueue, null);
      if (typeof fn === 'function') { await fn(uris); return true; }
      return false;
    }, false),
    // Poll-free queue change subscription via PlayerAPI's own event emitter (#259).
    on: (cb) => {
      if (typeof cb !== 'function') return null;
      return safe(() => {
        const api = getPlayerAPI();
        if (!api) return null;
        const emitters = [];
        const addEmitter = (e) => {
          if (e && typeof e.addListener === 'function' && !emitters.includes(e)) emitters.push(e);
        };
        addEmitter(safe(() => (typeof api.getEvents === 'function' ? api.getEvents() : null), null));
        addEmitter(safe(() => api._events, null));
        addEmitter(safe(() => api._queue?._events, null));
        if (!emitters.length) return null;

        let lastSig = queueSig();
        const onQueueUpdate = (ev) => {
          lastSig = queueSig();
          safe(() => cb(ev));
        };
        const onStateUpdate = (ev) => {
          const nextSig = queueSig();
          if (nextSig === lastSig) return;
          lastSig = nextSig;
          safe(() => cb(ev));
        };
        const attached = [];
        for (const em of emitters) {
          try { em.addListener('queue_update', onQueueUpdate); attached.push([em, 'queue_update', onQueueUpdate]); } catch {}
          try { em.addListener('update', onStateUpdate); attached.push([em, 'update', onStateUpdate]); } catch {}
        }
        if (!attached.length) return null;
        return () => {
          for (const [em, name, fn] of attached) safe(() => em.removeListener?.(name, fn));
        };
      }, null);
    },
  };

  // ---------- history ----------
  const history = {
    pathname: () => safe(() => {
      const p = getHistory()?.location?.pathname;
      return typeof p === 'string' ? p : '';
    }, ''),
    push: (to, ...rest) => safe(() => {
      const h = getHistory();
      if (typeof h?.push !== 'function') return false;
      h.push(to, ...rest);
      return true;
    }, false),
    goBack: () => safe(() => {
      const h = getHistory();
      if (typeof h?.goBack !== 'function') return false;
      h.goBack();
      return true;
    }, false),
    listen: (fn) => {
      if (typeof fn !== 'function') return () => {};
      const unsub = safe(() => {
        const h = getHistory();
        return typeof h?.listen === 'function' ? h.listen(fn) : null;
      }, null);
      return typeof unsub === 'function' ? () => safe(unsub) : () => {};
    },
    wrapPush: (wrapper) => {
      if (typeof wrapper !== 'function') return () => {};
      return safe(() => {
        const h = getHistory();
        if (!h || typeof h.push !== 'function') return () => {};
        const original = h.push;
        const wrapped = function tessWrappedPush(...args) {
          return wrapper((...inner) => original.apply(this, inner), ...args);
        };
        h.push = wrapped;
        return () => safe(() => { if (h.push === wrapped) h.push = original; });
      }, () => {});
    },
  };

  // ---------- event-emitter helper for LibraryAPI / RootlistAPI ----------
  function listenEvents(getApi, names, fn) {
    if (!Array.isArray(names) || typeof fn !== 'function') return null;
    return safe(() => {
      const api = getApi();
      const events = typeof api?.getEvents === 'function' ? api.getEvents() : null;
      if (!events || typeof events.addListener !== 'function') return null;
      const attached = [];
      for (const name of names) {
        try {
          events.addListener(name, fn);
          attached.push(name);
        } catch {}
      }
      if (!attached.length) return null;
      return () => {
        for (const name of attached) safe(() => events.removeListener?.(name, fn));
      };
    }, null);
  }

  // ---------- library / rootlist / recents / playlist / user ----------
  const library = {
    getContents: (opts = { limit: 100, offset: 0 }) => safeAsync(async () => {
      const api = getLibraryAPI();
      if (typeof api?.getContents !== 'function') return null;
      const r = await api.getContents(opts);
      return r && typeof r === 'object' ? r : null;
    }, null),
    getTracks: (opts = { limit: 500, offset: 0 }) => safeAsync(async () => {
      const api = getLibraryAPI();
      if (typeof api?.getTracks !== 'function') return null;
      const r = await api.getTracks(opts);
      return r && typeof r === 'object' ? r : null;
    }, null),
    add: (uris) => safeAsync(async () => {
      const api = getLibraryAPI();
      if (typeof api?.add !== 'function') return false;
      const payload = Array.isArray(uris) ? { uris } : uris;
      await api.add(payload);
      return true;
    }, false),
    listen: (names, fn) => listenEvents(getLibraryAPI, names, fn),
  };

  const rootlist = {
    getContents: () => safeAsync(async () => {
      const api = getRootlistAPI();
      if (typeof api?.getContents !== 'function') return null;
      const r = await api.getContents();
      if (Array.isArray(r)) return { items: r };
      return r && typeof r === 'object' ? r : null;
    }, null),
    listen: (names, fn) => listenEvents(getRootlistAPI, names, fn),
  };

  const recents = {
    getContexts: () => safeAsync(async () => {
      const api = getRecentlyPlayedAPI();
      if (typeof api?.getContexts !== 'function') return null;
      const r = await api.getContexts();
      return Array.isArray(r) ? r : null;
    }, null),
  };

  const playlist = {
    getContents: (uri, opts = { limit: 500, offset: 0 }) => safeAsync(async () => {
      const api = getPlaylistAPI();
      if (typeof api?.getContents !== 'function') return null;
      const r = await api.getContents(uri, opts);
      return r && typeof r === 'object' ? r : null;
    }, null),
  };

  const user = {
    get: () => safeAsync(async () => {
      const api = getUserAPI();
      if (typeof api?.getUser !== 'function') return null;
      const r = await api.getUser();
      return r && typeof r === 'object' ? r : null;
    }, null),
  };

  // ---------- clipboard ----------
  const clipboard = {
    copy: (text) => safe(() => {
      const api = getClipboardAPI();
      if (typeof api?.copy === 'function') { api.copy(text); return true; }
      if (typeof navigator?.clipboard?.writeText === 'function') {
        Promise.resolve(navigator.clipboard.writeText(text)).catch(() => {});
        return true;
      }
      return false;
    }, false),
  };

  // ---------- cosmos / graphql ----------
  const cosmos = {
    get: (url) => safeAsync(async () => {
      const api = getCosmos();
      if (typeof api?.get !== 'function') return null;
      const r = await api.get(url);
      return r === undefined ? null : r;
    }, null),
  };

  const graphql = {
    has: (name) => Boolean(safe(() => {
      if (!getGraphQLRunner()) return false;
      return name ? Boolean(getGraphQL()?.Definitions?.[name]) : true;
    }, false)),
    request: (nameOrDef, vars) => safeAsync(async () => {
      const runner = getGraphQLRunner();
      if (!runner) return null;
      const def = typeof nameOrDef === 'string' ? safe(() => getGraphQL()?.Definitions?.[nameOrDef], null) : nameOrDef;
      if (!def) return null;
      const r = await runner(def, vars);
      return r === undefined ? null : r;
    }, null),
  };

  // ---------- uri ----------
  const uri = {
    toPath: (value) => {
      if (typeof value !== 'string' || !value) return '';
      if (value === 'spotify:local-files' || value === 'spotify:collection:local-files') return '/collection/local-files';
      const fromWrapper = safe(() => {
        const parsed = sp()?.URI?.fromString?.(value);
        const path = parsed?.toURLPath?.(true);
        return typeof path === 'string' && path ? path : '';
      }, '');
      return fromWrapper || parseUriPath(value);
    },
  };

  // ---------- ui ----------
  const ui = {
    // Spotify's notistack Snackbar first, Spicetify.showNotification second (#259).
    notify: (message, isError = false, msTimeout) => {
      const enqueue = getSnackbarFn();
      if (enqueue) {
        const ok = safe(() => {
          const opts = { variant: isError ? 'error' : 'default' };
          if (msTimeout !== undefined) opts.autoHideDuration = msTimeout;
          enqueue(message, opts);
          return true;
        }, false);
        if (ok) return true;
      }
      return safe(() => {
        const fn = getNotifyFn();
        if (typeof fn !== 'function') return false;
        fn(message, isError, msTimeout);
        return true;
      }, false);
    },
    addMenuItem: (label, isEnabled, onClick) => safe(() => {
      const Item = getMenuCtor();
      if (typeof Item !== 'function') return { registered: false, deregister: () => {} };
      const item = new Item(label, isEnabled, onClick);
      item.register();
      return { registered: true, deregister: () => safe(() => item.deregister?.()) };
    }, { registered: false, deregister: () => {} }),
  };

  // ---------- availability ----------
  const queueSource = () => (typeof safe(() => getPlayerAPI()?.getQueue, null) === 'function'
    ? 'spotify'
    : (getQueue() ? 'spicetify' : 'missing'));
  const graphqlSource = () => (getGraphQLLoader()
    ? 'spotify'
    : (typeof safe(() => getGraphQL()?.Request, null) === 'function' ? 'spicetify' : 'missing'));
  const notifySource = () => (getSnackbarFn()
    ? 'spotify'
    : (getNotifyFn() ? 'spicetify' : 'missing'));

  const checks = {
    player: () => Boolean(getPlayer()),
    playerApi: () => Boolean(getPlayerAPI()),
    playback: () => Boolean(getPlaybackAPI()),
    history: () => Boolean(getHistory()),
    queue: () => queueSource() !== 'missing',
    library: () => Boolean(getLibraryAPI()),
    rootlist: () => Boolean(getRootlistAPI()),
    recents: () => Boolean(getRecentlyPlayedAPI()),
    playlist: () => Boolean(getPlaylistAPI()),
    user: () => Boolean(getUserAPI()),
    clipboard: () => Boolean(safe(() => getClipboardAPI()?.copy || navigator?.clipboard?.writeText, false)),
    cosmos: () => Boolean(getCosmos()),
    graphql: () => graphql.has(),
    menu: () => Boolean(getMenuCtor()),
    notify: () => notifySource() !== 'missing',
    uri: () => true,
  };

  const has = (service) => {
    const fn = checks[service];
    return typeof fn === 'function' ? Boolean(safe(fn, false)) : false;
  };

  const debug = {
    status: () => Object.fromEntries(Object.keys(checks).map((k) => [k, has(k)])),
    sources: () => ({ queue: queueSource(), graphql: graphqlSource(), notify: notifySource() }),
    diffs: () => [],
    clearDiffs: () => {},
  };

  const dispose = () => {
    disposed = true;
    if (playerWatch) { clearInterval(playerWatch); playerWatch = 0; }
    detachPlayer();
    playerSubs.clear();
  };

  window.TessLink = {
    has,
    player,
    queue,
    history,
    library,
    rootlist,
    recents,
    playlist,
    user,
    clipboard,
    cosmos,
    graphql,
    uri,
    ui,
    debug,
    dispose,
  };
})();
