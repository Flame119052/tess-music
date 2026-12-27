// Tess Music — listening on this Mac. Plain script, no network or DOM.
// note({ uri, name, artist, cover, album, context, durationMs, at, ms }) records an observed
// interval [at, at + ms). Each call is one play unless the tracker continues it.
// Dates are epoch milliseconds. Ranges are { start, end } (exclusive end).
// Supply { account } for persistence and await store.ready before displaying
// totals. Read results are live views. Treat them as read-only.
(function () {
  'use strict';

  const DAY = 86400000;
  const WORD = 4294967296;
  const WIDTH = 6, ROWS = 256, LABELS = 32;
  const owners = window[Symbol.for('TessListening.owners')] ??= new Map();
  const tracker = Symbol.for('TessListening.tracker');
  const control = Symbol.for('TessListening.control');
  const safe = fn => { try { return fn(); } catch { return undefined; } };
  const clean = s => typeof s === 'string' ? s : '';
  const playable = uri => /^spotify:(track|local|episode):.+/.test(uri);

  // Do calendar arithmetic on civil dates, then find each boundary in the
  // requested zone. Adding 24 hours to local midnight misses both DST changes.
  function calendar(timeZone) {
    const locale = safe(() => new Intl.Locale(window.navigator.language));
    const first = (safe(() => locale.getWeekInfo?.() || locale.weekInfo)?.firstDay || 1) % 7;
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    function civil(at) {
      const fields = {};
      for (const p of fmt.formatToParts(at)) fields[p.type] = +p.value;
      return Date.UTC(fields.year, fields.month - 1, fields.day);
    }
    const dates = new Map();
    function midnight(date) {
      if (!dates.has(date)) {
        let lo = date - DAY, hi = date + DAY;
        while (hi - lo > 1) {
          const mid = Math.floor((hi + lo) / 2);
          if (civil(mid) < date) lo = mid;
          else hi = mid;
        }
        dates.set(date, hi);
      }
      return dates.get(date);
    }
    function weekStart(at) {
      const date = civil(at);
      return date - ((new Date(date).getUTCDay() - first + 7) % 7) * DAY;
    }
    return { civil, midnight, weekStart };
  }

  // One transaction covers both new labels and the spans that reference them.
  // The cursor yields between pages even with years of history. Negative keys
  // hold the shared catalog, nonnegative keys hold time in playback order.
  function open(factory, name, load) {
    return new Promise((resolve, reject) => {
      const req = factory.open(name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('pages');
      req.onerror = req.onblocked = () => reject();
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        try {
          const tx = db.transaction('pages');
          tx.onabort = () => { db.close(); reject(); };
          tx.oncomplete = () => resolve(db);
          const cursor = tx.objectStore('pages').openCursor();
          cursor.onsuccess = () => {
            const row = cursor.result;
            if (!row) return;
            load(row.key, row.value);
            row.continue();
          };
        } catch { db.close(); reject(); }
      };
    });
  }

  function write(db, batch, clear) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('pages', 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      try {
        const store = tx.objectStore('pages');
        if (clear) store.clear();
        for (const [key, value] of batch) store.put(value, key);
      } catch (error) {
        safe(() => tx.abort());
        reject(error);
      }
    });
  }

  // IndexedDB commits asynchronously, but put() still clones on its caller's
  // thread. Run it in a local worker where available. The read connection owns
  // schema changes and is also the fallback if Spotify blocks blob workers.
  function writerThread(writeBatch) {
    let db;
    self.onmessage = async ({ data: { name, batch } }) => {
      try {
        db ??= await new Promise((resolve, reject) => {
          const req = indexedDB.open(name, 1);
          req.onsuccess = () => resolve(req.result);
          req.onerror = req.onblocked = () => reject();
        });
        await writeBatch(db, batch, false);
        self.postMessage(true);
      } catch { self.postMessage(false); }
    };
  }
  function writer(name) {
    const source = '(' + writerThread + ')(' + write + ')';
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    let worker;
    try { worker = new Worker(url); }
    finally { URL.revokeObjectURL(url); }
    let failed = false, abort;
    worker.onerror = () => { failed = true; abort?.(); abort = null; };
    return {
      close: () => worker.terminate(),
      get failed() { return failed; },
      save(batch) {
        return new Promise((resolve, reject) => {
          abort = reject;
          worker.onmessage = e => { abort = null; e.data ? resolve() : reject(); };
          // Only the snapshot buffers transfer. The live pages stay readable.
          const buffers = batch.filter(([key]) => key >= 0).map(([, value]) => value.data.buffer);
          worker.postMessage({ name, batch }, buffers);
        });
      },
    };
  }

  function create({ storage = safe(() => window.indexedDB), account, now = Date.now, timeZone } = {}) {
    // The host supplies the signed-in account. Never persist unidentified plays
    // into a shared account when Spotify's user service is late.
    const name = account && 'tess:listening:' + account;
    const persistent = !!(storage && name);
    const previous = persistent && owners.get(name)?.dispose();
    const { civil, midnight, weekStart } = calendar(timeZone);
    const listeners = new Set(), dirty = new Set(), pages = new Map(), labels = new Map(), ids = new Map();
    const pending = [], records = new Map(), totals = new Map();
    let record, album, previousPlay, inactiveWhileLoading, countedPlay, heard;
    let db, worker, timer, closed, closing, loading = persistent, writing, generation = 0;
    let lastPage = -1, nextLabel = 0, serial = 0, lastToken, last, active, cached;
    const emit = type => { for (const fn of listeners) safe(() => fn({ type })); };
    const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn); };

    function remember(id, label) {
      if (typeof label !== 'string' && !(label && playable(label.uri) &&
        ['uri', 'name', 'artist', 'cover', 'album'].every(k => typeof label[k] === 'string'))) return;
      const key = typeof label === 'string' ? label : label.uri;
      labels.set(id, label);
      ids.set((typeof label === 'string' ? 'c' : 't') + key, id);
    }
    function intern(value, context = false) {
      const key = context ? 'c' + value : 't' + value.uri;
      if (ids.has(key)) {
        const id = ids.get(key);
        if (!context) {
          const label = labels.get(id);
          for (const field of ['name', 'artist', 'cover', 'album']) {
            if (label[field] || !clean(value[field])) continue;
            label[field] = value[field];
            dirty.add(-1 - Math.floor(id / LABELS));
            cached = null;
          }
        }
        return id;
      }
      const id = nextLabel++;
      remember(id, context ? value : {
        uri: value.uri, name: clean(value.name), artist: clean(value.artist),
        cover: clean(value.cover), album: clean(value.album),
        durationMs: value.durationMs > 0 && value.durationMs <= DAY ? value.durationMs : undefined,
      });
      dirty.add(-1 - Math.floor(id / LABELS));
      return id;
    }

    // Award the play to the millisecond that crossed the threshold, so a
    // pause, midnight or range boundary never awards a second play. Rebuild
    // these offsets from the spans on load. They need no extra disk space.
    function credit(page, i, track, play, at, ms) {
      if (countedPlay !== play) { countedPlay = play; heard = 0; }
      const threshold = track.durationMs > 0 ? Math.min(30000, Math.ceil(track.durationMs / 2)) : 30000;
      const needed = threshold - heard;
      heard += ms;
      if (needed <= 0 || needed > ms) return -1;
      page.counts[i / WIDTH] = page.data[i + 2] - ms + needed;
      return at + needed - 1;
    }

    function load(key, record) {
      if (!Number.isSafeInteger(key) || Math.abs(key) > 10000000) return;
      // Leave holes for damaged or newer pages. Never recycle their IDs.
      if (key < 0) nextLabel = Math.max(nextLabel, -key * LABELS);
      else lastPage = Math.max(lastPage, key);
      if (record?.v !== 1 && record?.v !== 2) return;
      let { data } = record;
      if (key < 0) {
        if (typeof data === 'string') data = safe(() => JSON.parse(data));
        if (Array.isArray(data) && data.length <= LABELS)
          data.forEach((v, i) => remember((-1 - key) * LABELS + i, v));
        return;
      }
      if (record.v === 1 && Array.isArray(data) && data.length <= ROWS * WIDTH &&
          data.every(n => Number.isInteger(n) && n >= 0 && n < WORD)) data = Uint32Array.from(data);
      if (!(data instanceof Uint32Array) || data.length > ROWS * WIDTH || data.length % WIDTH) return;
      const page = { data, counts: new Uint16Array(data.length / WIDTH), used: data.length, min: Infinity, max: -Infinity };
      for (let i = 0; i < data.length; i += WIDTH) {
        const at = data[i] + data[i + 1] * WORD, ms = data[i + 2];
        if (!ms || ms > DAY || at > 8640000000000000 - DAY || !labels.get(data[i + 3])?.uri ||
            typeof labels.get(data[i + 4]) !== 'string' || !data[i + 5]) {
          data[i + 2] = 0;
          continue;
        }
        page.min = Math.min(page.min, at);
        page.max = Math.max(page.max, at + ms);
        serial = Math.max(serial, data[i + 5]);
        const track = labels.get(data[i + 3]), play = data[i + 5];
        index(track, labels.get(data[i + 4]), at, ms, play, credit(page, i, track, play, at, ms));
      }
      pages.set(key, page);
    }

    function snapshot(key) {
      if (key < 0) {
        const base = (-1 - key) * LABELS;
        // One string avoids a structured clone of every field on every label.
        const group = Array.from({ length: Math.min(LABELS, nextLabel - base) }, (_, i) => labels.get(base + i));
        return { v: 2, data: JSON.stringify(group) };
      }
      const page = pages.get(key);
      return { v: 2, data: page.data.slice(0, page.used) };
    }
    function schedule(since = now()) {
      if (!db || closed || timer != null || !dirty.size) return;
      // Leave half a second for an idle callback before the 15 s deadline.
      const delay = Math.max(0, 15000 - Math.max(0, now() - since));
      timer = window.setTimeout(() => {
        if (window.requestIdleCallback) window.requestIdleCallback(flush, { timeout: 500 });
        else flush();
      }, window.requestIdleCallback ? Math.max(0, delay - 500) : delay);
    }
    function hide(event) {
      if (event.type === 'visibilitychange' && !window.document?.hidden) return;
      api[control].sample?.();
      flush(event);
    }
    // Normally just one time page and, on a new song, one label page. If a
    // quota failure left a backlog, yield between small transactions and save
    // the catalog first so a crash cannot leave dangling track references.
    async function drain(hiding) {
      const epoch = generation;
      while (dirty.size && epoch === generation) {
        const backlog = [...dirty].sort((a, b) => a - b);
        for (let i = 0; i < backlog.length && epoch === generation; i += 4) {
          const keys = backlog.slice(i, i + 4);
          for (const k of keys) dirty.delete(k);
          try {
            const batch = keys.map(k => [k, snapshot(k)]);
            if (worker && !worker.failed && !hiding) await worker.save(batch);
            else await write(db, batch, false);
          }
          catch {
            if (epoch === generation) for (const k of keys) dirty.add(k);
            if (worker?.failed) {
              worker.close();
              worker = null;
              break;
            }
            return;
          }
        }
      }
    }
    function flush(event) {
      if (loading) return ready.then(() => flush(event));
      window.clearTimeout(timer);
      timer = null;
      if (!db || writing || !dirty.size) return writing;
      // On pagehide submit directly before the browser tears down workers.
      writing = drain(event?.type === 'pagehide').finally(() => { writing = null; schedule(); });
      return writing;
    }

    // One row per uninterrupted span, including the play number. A pause can
    // split a play into two spans without making the same song count twice.
    function append(play, token) {
      const { at, ms } = play, context = clean(play.context);
      const id = intern(play), source = intern(context, true);
      const continued = token != null && token === lastToken && last?.id === id && last.source === source;
      if (!continued) serial++;
      let page = pages.get(lastPage);
      if (continued && last.end === at && page.data[page.used - 4] + ms <= DAY) {
        page.data[page.used - 4] += ms;
      } else {
        if (!page || page.used === page.data.length) {
          page = { data: new Uint32Array(WIDTH * ROWS), counts: new Uint16Array(ROWS), used: 0, min: Infinity, max: -Infinity };
          pages.set(++lastPage, page);
        }
        page.data.set([at, Math.floor(at / WORD), ms, id, source, serial], page.used);
        page.used += WIDTH;
      }
      page.min = Math.min(page.min, at);
      page.max = Math.max(page.max, at + ms);
      dirty.add(lastPage);
      lastToken = token;
      const track = labels.get(id);
      active = continued ? Object.assign(last.play, track) : { ...track, context, at, ms: 0 };
      active.ms += ms;
      last = { id, source, end: at + ms, play: active };
      const countAt = credit(page, page.used - WIDTH, track, serial, at, ms);
      if (cached) cached.add(track, context, at, ms, serial, countAt);
      index(track, context, at, ms, serial, countAt);
      schedule(at);
    }
    function note(play, token) {
      if (closed || !play || typeof play.uri !== 'string' || !playable(play.uri) ||
          !Number.isSafeInteger(play.at) || play.at < 0 || play.at > 8640000000000000 - DAY ||
          !Number.isSafeInteger(play.ms) || play.ms <= 0 || play.ms > DAY) return;
      if (loading) {
        inactiveWhileLoading = false;
        pending.push([{ ...play }, token]);
      }
      else append(play, token);
      emit(token ? 'progress' : 'song');
    }

    function visit({ start = -Infinity, end = Infinity } = {}, fn) {
      for (const { min, max, data, counts, used } of pages.values()) {
        if (max <= start || min >= end) continue;
        for (let i = 0; i < used; i += WIDTH) {
          const at = data[i] + data[i + 1] * WORD;
          const from = Math.max(start, at), to = Math.min(end, at + data[i + 2]);
          if (to <= from) continue;
          const countAt = at + counts[i / WIDTH] - 1;
          fn(labels.get(data[i + 3]), labels.get(data[i + 4]), from, to - from, data[i + 5],
            countAt >= from && countAt < to ? countAt : -1);
        }
      }
    }
    // Read only the tail, in play order. A pause can span two pages. Keep
    // both elapsed endpoints so a long pause cannot look like a quick skip.
    function recent(limit = 1024) {
      const out = [];
      let id, row, scanned = 0;
      for (let k = lastPage; k >= 0 && scanned++ < 32; k--) {
        const page = pages.get(k);
        if (!page) continue;
        const { data, used } = page;
        for (let i = used - WIDTH; i >= 0; i -= WIDTH) {
          const ms = data[i + 2], play = data[i + 5];
          if (!ms) continue;
          const at = data[i] + data[i + 1] * WORD;
          if (id !== play) {
            if (out.length >= limit) return out.reverse();
            id = play;
            row = { ...labels.get(data[i + 3]), context: labels.get(data[i + 4]), at, end: at + ms, ms: 0 };
            out.push(row);
          }
          row.at = at;
          row.ms += ms;
        }
      }
      return out.reverse();
    }

    function summary(date, count) {
      const start = midnight(date), end = midnight(date + count * DAY);
      const days = Array.from({ length: count }, (_, i) => ({ start: midnight(date + i * DAY), ms: 0, songs: 0 }));
      const podcasts = { totalMs: 0, episodes: 0, segments: [] };
      const value = { start, end, totalMs: 0, songs: 0, segments: [], days, contexts: [], podcasts };
      const sources = new Map();
      let musicId, episodeId;
      function add(track, context, at, ms, play, countAt) {
        const to = Math.min(end, at + ms);
        at = Math.max(start, at);
        if (to <= at) return;
        const qualifies = countAt >= at && countAt < to;
        ms = to - at;
        const spoken = track.uri.startsWith('spotify:episode:');
        const group = spoken ? podcasts : value;
        const fresh = play !== (spoken ? episodeId : musicId);
        group.totalMs += ms;
        if (fresh) group.segments.push({ ...track, context, at, ms });
        else group.segments.at(-1).ms += ms;
        if (spoken) {
          if (qualifies) podcasts.episodes++;
          episodeId = play;
          return;
        }
        if (qualifies) value.songs++;
        musicId = play;
        if (context) {
          if (!sources.has(context)) {
            const row = { uri: context, ms: 0, plays: 0 };
            sources.set(context, row);
            value.contexts.push(row);
          }
          const row = sources.get(context);
          row.ms += ms;
          if (qualifies) row.plays++;
        }
        for (let i = 0; i < days.length; i++) {
          const n = Math.min(to, days[i + 1]?.start ?? end) - Math.max(at, days[i].start);
          if (n <= 0) continue;
          days[i].ms += n;
          if (qualifies && countAt >= days[i].start && countAt < (days[i + 1]?.start ?? end)) days[i].songs++;
        }
      }
      visit(value, add);
      return { value, add };
    }
    function week(offset = 0) {
      const at = now();
      if (!cached || at < cached.value.start || at >= cached.value.end) cached = summary(weekStart(at), 7);
      return offset ? summary(weekStart(at) + offset * 7 * DAY, 7).value : cached.value;
    }
    function day(date = now()) {
      const local = typeof date === 'string' ? Date.parse(date + 'T00:00Z') : civil(+date);
      const { value } = summary(local, 1);
      return { ...value, ms: value.totalMs };
    }
    // Build the library totals and album runs one cursor page at a time.
    // Opening the sidebar must never walk five years of plays on one frame.
    function index(track, context, at, ms, play, countAt) {
      if (track.uri.startsWith('spotify:episode:')) return;
      if (context) {
        if (!totals.has(context)) totals.set(context, { uri: context, ms: 0, plays: 0 });
        const row = totals.get(context);
        row.ms += ms;
        if (countAt >= 0) row.plays++;
      }
      while (ms > 0) {
        if (!record || at < record.start || at >= record.end) {
          const date = weekStart(at), start = midnight(date);
          record = records.get(start) || { start, end: midnight(date + 7 * DAY), totalMs: 0, songs: 0, segments: [] };
          records.set(start, record);
          album = previousPlay = null;
        }
        const amount = Math.min(ms, record.end - at);
        record.totalMs += amount;
        if (countAt >= at && countAt < at + amount) record.songs++;
        const key = track.album || track.cover || track.uri;
        const tail = record.segments.at(-1);
        if (key === album || play === previousPlay) {
          tail.ms += amount;
          if (!tail.cover) tail.cover = track.cover;
        } else record.segments.push({ cover: track.cover, ms: amount });
        album = key;
        previousPlay = play;
        at += amount;
        ms -= amount;
      }
    }
    function weeks() {
      const before = week().start;
      return [...records.values()].filter(w => w.end <= before).sort((a, b) => b.start - a.start);
    }
    function contexts(range) {
      return range ? top(range, 'context', Infinity) : [...totals.values()].sort((a, b) => b.ms - a.ms);
    }
    function top(range, kind = 'track', n = 10) {
      const rows = new Map();
      visit(range || {}, (track, context, at, ms, play, countAt) => {
        if (track.uri.startsWith('spotify:episode:') !== (kind === 'episode')) return;
        const key = kind === 'context' ? context : kind === 'artist' ? track.artist : kind === 'album' ? track.album : track.uri;
        if (!key) return;
        if (!rows.has(key)) {
          const row = { uri: key, ms: 0, plays: 0 };
          if (kind === 'artist') { row.name = key; delete row.uri; }
          if (kind === 'track' || kind === 'episode') Object.assign(row, track);
          rows.set(key, row);
        }
        const row = rows.get(key);
        row.ms += ms;
        if (countAt >= 0) row.plays++;
      });
      return [...rows.values()].sort((a, b) => b.ms - a.ms).slice(0, n);
    }

    const ready = (async () => {
      if (!persistent) return;
      await previous;
      try { db = await open(storage, name, load); } catch { db = null; }
      if (db && storage === safe(() => window.indexedDB)) worker = safe(() => writer(name));
      loading = false;
      cached = null;
      for (const [play, token] of pending.splice(0)) append(play, token);
      if (inactiveWhileLoading) active = null;
      week();
      emit('load');
    })();
    async function erase() {
      if (closed) return false;
      pending.length = 0;
      api[control].reset?.();
      await ready;
      generation++;
      pages.clear();
      labels.clear();
      ids.clear();
      dirty.clear();
      lastPage = -1;
      serial = nextLabel = 0;
      totals.clear();
      records.clear();
      record = album = previousPlay = countedPlay = null;
      cached = active = last = lastToken = null;
      emit('erase');
      if (!db) return !name;
      await writing;
      await write(db, [], true);
      return true;
    }
    function dispose() {
      if (closed) return closing;
      closed = true;
      api[control].stop?.();
      listeners.clear();
      window.removeEventListener?.('pagehide', hide);
      window.document?.removeEventListener?.('visibilitychange', hide);
      window.clearTimeout(timer);
      closing = (async () => {
        await ready;
        await flush();
        worker?.close();
        db?.close();
        db = null;
        if (owners.get(name) === api) owners.delete(name);
      })();
      return closing;
    }
    const api = {
      note, week, day, weeks, contexts, top, recent,
      current: () => active || null, subscribe, erase, dispose, ready,
      [control]: {
        now, flush,
        signal(type) {
          if (loading) inactiveWhileLoading = true;
          active = null;
          if (type) emit(type);
        },
      },
    };
    if (persistent) {
      owners.set(name, api);
      window.addEventListener?.('pagehide', hide);
      window.document?.addEventListener?.('visibilitychange', hide);
    }
    return api;
  }

  function sourceOf(state, item) {
    if (item.provider === 'queue' || item.metadata?.is_queued === 'true') return 'spotify:queue';
    const uri = clean(state.context?.uri || state.context_uri);
    if (/^spotify:(user:[^:]+:)?collection(:tracks)?$/.test(uri)) return 'spotify:collection:tracks';
    return uri;
  }

  function details(item) {
    const meta = item.metadata || {};
    return {
      uri: item.uri, name: item.name || meta.title,
      artist: item.artists?.[0]?.name || meta.artist_name || item.artist,
      album: item.album?.uri || meta.album_uri || item.album,
      cover: meta.image_url || meta.image_large_url || meta.image_xlarge_url ||
        item.album?.images?.[0]?.url || item.images?.[0]?.url || item.cover,
    };
  }

  function remote(state, platform) {
    const connect = platform?.ConnectAPI?.getState?.() || platform?.PlaybackAPI?._state;
    const device = state.device || connect?.activeDevice;
    const localId = connect?.localDevice?.id || connect?.localDeviceId;
    return state.isRemote || state.isControlling || state.isPlayingLocally === false ||
      state.isActiveDevice === false || state.isLocalDevice === false || device?.isLocal === false ||
      connect?.isLocalDeviceActive === false || (localId && device?.id && device.id !== localId);
  }

  function track(store, sp) {
    // Re-evaluating the whole script on hot reload must leave just one clock.
    window[tracker]?.();
    const host = store[control];
    const types = ['songchange', 'onplaypause', 'onprogress'];
    let player, updates, prev, token, stopped;
    function reset() {
      host.signal(prev?.audible ? 'idle' : null);
      prev = token = null;
    }
    function detach() {
      for (const type of types) safe(() => player?.removeEventListener(type, event));
      safe(() => updates?.removeListener('update', event));
      player = updates = null;
      reset();
    }
    function bind() {
      if (stopped) return;
      const next = safe(() => sp.Player);
      const bus = safe(() => next.origin._events);
      if (next === player && bus === updates) return;
      detach();
      player = next;
      updates = bus;
      if (!player) return;
      try {
        for (const type of types) player.addEventListener(type, event);
        // The wrapper emits songchange only for a URI change. Native updates
        // also catch same-track repeats, seeks and short buffering transitions.
        updates?.addListener?.('update', event);
        event();
      } catch { detach(); }
    }
    function sample(e, at, mono) {
      const state = player.origin?._state || player.data;
      const item = state?.item;
      if (!item || !playable(item.uri) || item.type === 'ad' || item.provider === 'ad' ||
          item.metadata?.is_advertisement === 'true') return null;
      const pos = e?.type === 'onprogress' && Number.isFinite(e.data) ? e.data : player.getProgress();
      if (!Number.isFinite(pos) || pos < 0) return null;
      const context = sourceOf(state.context || state.context_uri ? state : player.data || state, item);
      const paused = state.isPaused ?? !player.isPlaying();
      // a paused song counts for nothing, so the player is not asked anything more about it
      const blocked = paused || state.isBuffering || state.isSeeking || state.isMuted || state.isPlaying === false ||
        player.getMute?.() || player.getVolume?.() === 0 || remote(state, sp.Platform);
      // The bundled wrapper projects one millisecond per wall millisecond
      // even at 2x. Other players may report actual media position instead.
      const projected = Number.isFinite(state.timestamp) && Number.isFinite(state.positionAsOfTimestamp);
      const speed = state.speed > 0 ? state.speed : 1;
      const durationMs = state.duration || item.duration?.milliseconds;
      const track = { ...details(item), context, durationMs };
      const mediaPos = projected && !paused ? state.positionAsOfTimestamp + (pos - state.positionAsOfTimestamp) * speed : pos;
      const remaining = durationMs > 0 ? Math.max(0, Math.floor((durationMs - mediaPos) / speed)) : Infinity;
      return { at, mono, track, pos, remaining, scale: projected ? 1 : speed, repeat: state.repeat,
        id: state.playbackId || item.uid, audible: !blocked };
    }
    function event(e) {
      if (stopped) return;
      try {
        if (sp.Player !== player) return bind();
        const at = host.now(), mono = Math.floor(window.performance?.now() ?? at);
        const old = prev, elapsed = at - old?.at, steady = mono - old?.mono;
        // Only fold the wrapper's 100 ms timer. State changes always settle
        // the previous interval immediately, including while Spotify is hidden.
        if (e?.type === 'onprogress' && elapsed >= 0 && elapsed < 1000 && Math.abs(elapsed - steady) <= 5) return;
        const next = sample(e, at, mono);
        const changed = !old || !next || old.track.uri !== next.track.uri ||
          old.track.context !== next.track.context || old.id !== next.id ||
          (next.repeat === 2 && next.pos < old.pos && next.pos < 1000 && old.remaining <= elapsed + 1000);

        // A hidden Chromium page can go a minute between ticks while native
        // audio continues. On macOS sleep stops the monotonic clock. Allow a
        // little drift, but never bridge a sleep or a jump of the wall clock.
        if (old?.audible && elapsed > 0 && Math.abs(elapsed - steady) <= Math.max(5, elapsed / 1000)) {
          let ms = Math.min(elapsed, old.remaining);
          if (e?.type === 'onprogress' && !changed && next.audible && next.scale === old.scale) {
            // Native updates report the new position after a seek or resync.
            // Only ordinary progress ticks can measure a partial stall.
            const delta = next.pos - old.pos;
            if (delta >= 0) ms = Math.min(ms, Math.floor(delta / old.scale));
          }
          if (ms > 0) store.note({ ...(changed ? old.track : next.track), at: old.at, ms }, token);
        }
        prev = next;
        if (changed) token = next ? {} : null;
        if (old && (changed || (old.audible && !next.audible))) host.flush();
        if (next?.audible && (changed || !old.audible)) host.signal('song');
        else if (old?.audible && !next?.audible) host.signal('idle');
      } catch { reset(); }
    }
    // A replacement player may have a completely new event bus (#220). Only
    // check identity here. This timer never samples progress or counts time.
    const watch = window.setInterval(bind, 2000);
    function stop() {
      if (stopped) return;
      stopped = true;
      window.clearInterval(watch);
      detach();
      if (window[tracker] === stop) delete window[tracker];
      delete host.stop;
      delete host.reset;
      delete host.sample;
    }
    window[tracker] = host.stop = stop;
    host.reset = reset;
    host.sample = event;
    bind();
    return stop;
  }

  window.TessListening = { create, track };
})();
