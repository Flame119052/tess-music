// The library starts after first paint. Keep one playback clock for every
// surface, even while the sidebar is collapsed or the window is hidden.
window.TessSidebar = (() => {
  'use strict';

  function connect({ listen, onEmitter, onDispose, stale, safe, within, switched }) {
    let owner, service, generation = 0, told = false;
    function leave() {
      if (!owner) return;
      if (window.__tessListening === owner) delete window.__tessListening;
      owner.store.dispose();
      owner = null;
    }
    async function check() {
      if (stale()) return;
      const ticket = ++generation;
      const api = safe(() => Spicetify.Platform.UserAPI);
      if (api && service !== api) {
        service = api;
        onEmitter(safe(() => api.getEvents?.() || api._events), ['update', 'user_changed', 'logout'], name => {
          if (service !== api || stale()) return;
          if (name === 'logout') {
            generation++;
            leave();
            switched();
            window.dispatchEvent(new Event('tess:listening-ready'));
          } else check();
        });
      }
      let user;
      try { user = api ? await within(4000, api.getUser()) : null; }
      catch { return; }
      if (ticket !== generation || stale()) return;
      const account = user?.username || user?.id || user?.uri?.match(/^spotify:user:(.+)$/)?.[1];
      // Still nobody signed in is not news: listeners start over on every event.
      if (account ? owner?.account === account : !owner && told) return;
      told = true;
      if (owner) {
        leave();
        switched();
      }
      if (account) {
        const store = window.TessListening.create({ account });
        owner = window.__tessListening = { store, account };
        window.TessListening.track(store, Spicetify);
      }
      window.dispatchEvent(new Event('tess:listening-ready'));
    }
    listen(window, 'focus', check);
    listen(document, 'visibilitychange', () => { if (!document.hidden) check(); });
    listen(Spicetify.Player, 'songchange', check);
    onDispose(leave);
    check();
    return check;
  }

  function settings(section, el) {
    const action = el('<button class="tess-set-link tw-erase">Erase my listening record</button>');
    const confirm = el(`<dialog class="tw-confirm" aria-labelledby="tw-question">
      <h3 id="tw-question">Erase my listening record?</h3>
      <p>This permanently removes all weeks for this account on this ${window.__tessWin ? 'PC' : 'Mac'}. New listening will start a fresh record.</p>
      <form method="dialog"><button autofocus>Cancel</button><button value="erase">Erase</button></form>
    </dialog>`);
    const status = el('<span class="tw-status" role="status"></span>');
    action.onclick = () => {
      const current = window.__tessListening;
      if (!current) { status.textContent = ' Sign in to manage your listening record.'; return; }
      confirm.returnValue = '';
      confirm.onclose = async () => {
        if (confirm.returnValue !== 'erase' || window.__tessListening !== current) return;
        action.disabled = true;
        let erased = false;
        try { erased = await current.store.erase(); } catch {}
        action.disabled = false;
        if (window.__tessListening === current) status.textContent = erased
          ? ' Listening record erased.' : ' Couldn’t erase the saved record. Try again.';
      };
      confirm.showModal();
    };
    section.append(action, status, confirm);
  }

  // Only keep the visible items and a little on either side. The spacers
  // preserve the full scroll range. A rename keeps the same focused node.
  function viewport(host, horizontal, update, { release, coverOf } = {}) {
    const axis = horizontal ? 'scrollLeft' : 'scrollTop';
    const dimension = horizontal ? 'width' : 'height';
    const pad = () => {
      const node = document.createElement('div');
      node.setAttribute('aria-hidden', 'true');
      node.style.flex = 'none';
      return node;
    };
    const before = pad(), after = pad();
    host.replaceChildren(before, after);
    let list = [], offsets = [0], nodes = new Map(), pos = 0, prevPos = 0, dir = 1, extent = horizontal ? 1440 : 960;
    let last = -1, deferred, warmGen = 0;
    const warmed = new Set(), warming = new Set();
    const WARM_MAX = 4, WARM_LIMIT = 128, WARM_AHEAD = horizontal ? 10 : 16;
    function warmAhead(first, end) {
      if (!coverOf || document.hidden || !list.length) return;
      const gen = warmGen;
      const indices = [];
      for (let k = 0; k < WARM_AHEAD; k++) {
        const idx = dir > 0 ? end + k : first - 1 - k;
        if (idx >= 0 && idx < list.length) indices.push(idx);
      }
      for (const idx of indices) {
        if (warming.size >= WARM_MAX) break;
        const url = coverOf(list[idx]);
        if (!url || warmed.has(url) || warming.has(url)) continue;
        warming.add(url);
        const img = new Image();
        img.decoding = 'async';
        if ('fetchPriority' in img) img.fetchPriority = 'low';
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          warming.delete(url);
          warmed.add(url);
          if (warmed.size > WARM_LIMIT) warmed.delete(warmed.values().next().value);
          if (gen === warmGen) warmAhead(first, end);
        };
        img.onload = img.onerror = finish;
        img.src = url;
        if (typeof img.decode === 'function') img.decode().then(finish, finish);
      }
    }
    // Keep the item under the pointer still when a play, pin or recommendation
    // would move it. Explicit searches and sort changes apply immediately.
    host.onpointerleave = () => {
      if (deferred) set(deferred, false, true);
    };
    function draw(force = false) {
      if (pos !== prevPos) { dir = pos > prevPos ? 1 : -1; prevPos = pos; }
      let lo = 0, hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (offsets[mid + 1] <= pos) lo = mid + 1;
        else hi = mid;
      }
      const first = Math.max(0, lo - (horizontal ? 4 : 6));
      if (!force && last === first) return;
      last = first;
      let end = first;
      while (end < list.length && offsets[end] < pos + extent + (horizontal ? 1200 : 448)) end++;
      const want = new Set();
      for (let i = first; i < end; i++) want.add(list[i].key || list[i].uri);
      // Release departing rows first so recycled nodes are immediately available for entering rows.
      for (const [key, node] of nodes) if (!want.has(key)) { node.remove(); release?.(node); }
      const keep = new Map();
      for (let i = first; i < end; i++) {
        const item = list[i], key = item.key || item.uri;
        const old = nodes.get(key);
        const row = old && !force ? old : update(old, item, i);
        keep.set(key, row);
      }
      let anchor = before;
      for (const row of keep.values()) {
        if (row !== anchor.nextSibling) host.insertBefore(row, anchor.nextSibling);
        anchor = row;
      }
      nodes = keep;
      before.style[dimension] = offsets[first] + 'px';
      after.style[dimension] = (offsets.at(-1) - offsets[end]) + 'px';
      warmAhead(first, end);
    }
    const observer = new ResizeObserver(([entry]) => {
      if (!entry.contentRect[dimension]) return;
      extent = entry.contentRect[dimension];
      draw(true);
    });
    observer.observe(host);
    host.onscroll = () => { pos = host[axis]; draw(); };
    host.onkeydown = e => {
      const from = e.target.closest('[data-uri]');
      if (!from) return;
      const next = horizontal ? 'ArrowRight' : 'ArrowDown';
      const prev = horizontal ? 'ArrowLeft' : 'ArrowUp';
      if (![next, prev, 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const direction = e.key === next || e.key === 'Home' ? 1 : -1;
      let i = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1
        : list.findIndex(item => nodes.get(item.key || item.uri)?.contains(from)) + direction;
      while (list[i]?.group) i += direction;
      const item = list[i];
      if (!item) return;
      if (offsets[i] < pos || offsets[i + 1] > pos + extent) {
        pos = Math.max(0, Math.min(offsets[i], offsets.at(-1) - extent));
        host[axis] = pos;
        draw(true);
      }
      const to = nodes.get(item.key || item.uri);
      (to?.querySelector('.tt-item') || to)?.focus({ preventScroll: true });
    };
    function set(items, reset, leaving) {
      deferred = null;
      if (!reset && !leaving && list.length && host.matches(':hover')) {
        const key = item => item.key || item.uri;
        if (items.length !== list.length || items.some((item, i) => key(item) !== key(list[i]))) {
          deferred = items;
          const byURI = new Map(items.map(item => item.pick?.item || item).map(item => [item.uri, item]));
          items = list.map(old => {
            if (old.group) return old;
            if (!old.pick) return byURI.get(old.uri);
            const item = byURI.get(old.pick.item.uri);
            return item && { key: old.key, pick: { ...old.pick, item } };
          }).filter(Boolean);
        }
      }
      list = items;
      offsets = [0];
      for (const item of list) offsets.push(offsets.at(-1) + (horizontal ? 192 : item.group ? 40 : 56));
      if (reset && pos) host[axis] = pos = 0;
      pos = Math.min(pos, Math.max(0, offsets.at(-1) - extent));
      draw(true);
    }
    return {
      set,
      dispose() {
        warmGen++;
        warming.clear();
        observer.disconnect();
        host.onscroll = host.onkeydown = host.onpointerleave = null;
        host.replaceChildren();
      },
    };
  }

  // Load a few covers at a time. Keep only the sampled colours, never a
  // second collection of decoded album pictures. Offscreen weeks cancel.
  function pressings({ imageUrl, loadArt }) {
    const palettes = new Map(), queue = [];
    let busy = 0;
    const url = raw => {
      const src = imageUrl(raw);
      return src && (src.startsWith(location.origin + '/') || /^https:\/\/[\w.-]+\.(scdn\.co|spotifycdn\.com)\//i.test(src)) ? src : '';
    };
    function pump() {
      while (busy < 4 && queue.length) {
        const job = queue.shift();
        if (job.cancelled()) continue;
        busy++;
        loadArt(job.src).then(img => {
          job.finish(img);
          busy--;
          pump();
        });
      }
    }
    // One colour a day, from the cover heard most that day. A colour for every song turned a week of
    // three-minute songs into noise that said nothing.
    function bands(week) {
      const out = [];
      let from = 0;
      const list = week?.segments || [];
      let i = 0, into = 0;
      // Finished weeks keep only their covers, so seven even parts stand in for the days.
      const days = week?.days || Array.from({ length: 7 }, () => ({ ms: (week?.totalMs || 0) / 7 }));
      for (const day of days.filter(d => d.ms)) {
        const heard = new Map();
        let left = day.ms;
        while (left > 0 && i < list.length) {
          const take = Math.min(left, list[i].ms - into);
          heard.set(list[i].cover, (heard.get(list[i].cover) || 0) + take);
          left -= take;
          into += take;
          if (into >= list[i].ms) { i++; into = 0; }
        }
        let cover, most = -1;
        for (const [key, ms] of heard) if (ms > most) { cover = key; most = ms; }
        out.push({ cover, ms: day.ms });
        from += day.ms;
      }
      return from ? out : list;
    }
    // Pressed vinyl is dyed, not printed: the cover's strongest colour, sunk into black.
    function pigment(colors) {
      let best = colors[0], top = -1;
      for (const rgb of colors) {
        const hi = Math.max(...rgb), lo = Math.min(...rgb);
        const score = (hi - lo) * (1 - Math.abs((hi + lo) / 510 - .5));
        if (score > top) { top = score; best = rgb; }
      }
      const dye = k => best.map(v => Math.round(14 + v * k));
      return [dye(.72), dye(.5), dye(.62)];
    }
    function create(canvas, size, small = false) {
      const record = window.TessRecord3D.create(canvas, { kind: 'week', size, dpr: small ? 2 : devicePixelRatio, reducedMotion: small || matchMedia('(prefers-reduced-motion: reduce)').matches });
      let generation = 0;
      function paint(week, art, live) {
        const token = ++generation;
        const cancelled = () => token !== generation;
        const segments = [];
        let start = 0;
        const pending = new Map();
        for (const { cover, ms } of bands(week)) {
          const segment = { start, ms, id: cover, colors: palettes.get(cover) };
          start += ms;
          segments.push(segment);
          if (!segment.colors && cover) pending.set(cover, null);
        }
        const totalMs = week?.totalMs || 0;
        record.set({ segments, totalMs, now: live && totalMs ? totalMs : null, label: null });
        if (url(art)) loadArt(url(art)).then(img => { if (!cancelled()) record.set({ label: img }); });
        // The renderer compares old and new segments. Never mutate the
        // objects already handed to it when more covers become available.
        let left = pending.size;
        for (const [cover] of pending) {
          const finish = img => {
            if (cancelled()) return;
            const colors = pigment(window.TessRecord3D.palette(img));
            palettes.set(cover, colors);
            if (palettes.size > 1024) palettes.delete(palettes.keys().next().value);
            pending.set(cover, colors);
            if (--left === 0) record.set({ segments: segments.map(s => s.colors ? s : { ...s, colors: pending.get(s.id) }) });
          };
          const src = url(cover);
          if (src) queue.push({ src, cancelled, finish });
          else finish();
        }
        pump();
      }
      return { record, paint, dispose() { generation++; record.dispose(); } };
    }
    return { create, clear() { queue.length = 0; palettes.clear(); } };
  }

  // What Spotify itself remembers about your listening. The public Web API answers Spotify's own app with "too many
  // requests" (seen on a real Mac), so everything here is read the way the app reads it: its recently played list, its
  // own query behind your profile's top lists, and, where those are missing, your profile's recent artists and your
  // On Repeat playlist. Held in memory only, never mixed into Tess's record, never given minutes. Whatever refuses is
  // not asked again until Spotify restarts, and its part is simply not there. After the record is erased, nothing from
  // before the erasing is shown again.
  function spotifyStats({ changed, safe }) {
    const MONTH = 28 * 86400000, HOURS = 6 * 3600000, SOON = 5 * 60000;
    // answers and refusals belong to the session, not to this copy of the sidebar: rebuilding it asks nothing again
    const session = window.__tessSpotifyStats ??= { refused: new Set(), accounts: new Map() };
    const account = () => window.__tessListening?.account;
    const cache = () => {
      let c = session.accounts.get(account());
      if (!c) session.accounts.set(account(), c = { data: {}, due: {} });
      return c;
    };
    const key = () => 'tess:spot:erased:' + (account() || '');
    const erasedAt = () => Number(safe(() => localStorage.getItem(key()))) || 0;
    // null is a refusal (an error, a silence, an answer that isn't one): that source is finished for the session
    async function from(source, read) {
      if (session.refused.has(source)) return null;
      let timer;
      const late = new Promise((resolve) => { timer = setTimeout(resolve, 8000, null); });
      const answer = await Promise.race([(async () => read())(), late]).catch(() => null);
      clearTimeout(timer);
      if (!answer) session.refused.add(source);
      return answer;
    }
    const picture = (list) => list?.at(-1)?.url || list?.[0]?.url || list?.[0]?.uri || '';
    const entry = (uri, name, type, image, artist) => uri && name ? { uri, name, type, artist: artist || '', images: [{ url: image || '' }] } : null;

    const places = async () => (await Spicetify.Platform.RecentlyPlayedAPI.getContexts())?.map((c) => {
      const at = Number(c.timestampMs) || 0;
      return c?.uri && c.name ? { uri: c.uri, name: c.name, type: c.type || c.uri.split(':')[1], images: c.images || [], at: at && at < 1e12 ? at * 1000 : at } : null;
    }).filter(Boolean);
    async function topContent() {
      const range = { offset: 0, limit: 5, sortBy: 'AFFINITY', timeRange: 'SHORT_TERM' };
      const answer = await window.TessLink.graphql.request('userTopContent',
        { includeTopArtists: true, topArtistsInput: range, includeTopTracks: true, topTracksInput: range });
      const me = !answer?.errors?.length && answer?.data?.me?.profile;
      if (!me) return null;
      return {
        artists: (me.topArtists?.items || []).map((i) => entry(i.data?.uri, i.data?.profile?.name, 'artist', picture(i.data?.visuals?.avatarImage?.sources))).filter(Boolean),
        songs: (me.topTracks?.items || []).map((i) => entry(i.data?.uri, i.data?.name, 'track',
          picture(i.data?.albumOfTrack?.coverArt?.sources), i.data?.artists?.items?.[0]?.profile?.name)).filter(Boolean),
      };
    }
    async function profileArtists() {
      const answer = await Spicetify.CosmosAsync.get(`https://spclient.wg.spotify.com/user-profile-view/v3/profile/${encodeURIComponent(account())}?playlist_limit=0&artist_limit=10&episode_limit=0`);
      if (!answer || answer.error || answer.code >= 400 || !(answer.uri || answer.name)) return null;
      return (answer.recently_played_artists || []).map((a) => entry(a.uri, a.name, 'artist', a.image_url)).filter(Boolean).slice(0, 5);
    }
    async function onRepeat() {
      const root = await Spicetify.Platform.RootlistAPI.getContents();
      const all = (items) => (items || []).flatMap((i) => i.items ? all(i.items) : [i]);
      const list = all(root?.items).find((i) => i.name === 'On Repeat' &&
        (i.owner?.username === 'spotify' || i.owner?.uri === 'spotify:user:spotify' || i.owner?.name === 'Spotify'));
      if (!list) return [];
      const got = await Spicetify.Platform.PlaylistAPI.getContents(list.uri, { offset: 0, limit: 5 });
      return got?.items?.slice(0, 5).map((t) => entry(t.uri, t.name, 'track', picture(t.album?.images), t.artists?.[0]?.name)).filter(Boolean);
    }
    async function tops() {
      const ready = safe(() => window.TessLink.graphql.has('userTopContent'));
      const top = ready ? await from('userTopContent', topContent) : null;
      const artists = top?.artists.length ? { list: top.artists, title: 'Artists on repeat', top: true }
        : { list: await from('profile', profileArtists) || [], title: 'Artists played lately' };
      const songs = top?.songs.length ? { list: top.songs, title: 'Top songs', top: true }
        : { list: await from('onRepeat', onRepeat) || [], title: 'On Repeat' };
      // the app's own query can arrive after Tess does: look again soon, not in six hours
      return { artists, songs, again: ready || session.refused.has('userTopContent') ? HOURS : SOON };
    }
    return {
      // Cheap to call often: nothing is asked again until it is old.
      ask() {
        if (!account() || document.hidden || navigator.onLine === false) return;
        const c = cache(), now = Date.now();
        if (!(now < c.due.places) && safe(() => Spicetify.Platform.RecentlyPlayedAPI)) {
          c.due.places = now + SOON;
          from('places', places).then((list) => { if (list) { c.data.places = list; changed(); } });
        }
        if (!(now < c.due.tops) && safe(() => Spicetify.CosmosAsync && window.TessLink)) {
          c.due.tops = now + HOURS;
          tops().then(({ artists, songs, again }) => {
            c.due.tops = now + again;
            // a refusal later in the day keeps what was already answered
            if (artists.list.length) c.data.artists = artists;
            if (songs.list.length) c.data.songs = songs;
            changed();
          });
        }
      },
      // `known` are the things Tess's own record already shows: they are not said twice.
      read(known) {
        const { data } = account() ? cache() : { data: {} };
        const erased = erasedAt();
        const shown = (item) => !safe(() => window.TessTaste.hidden({ uri: item.uri }), false);
        const top = Date.now() - erased > MONTH;
        const part = (got) => ({ title: got?.title || '', top: !!got?.top, list: top ? (got?.list || []).filter(shown) : [] });
        const seen = new Set(known);
        return {
          artists: part(data.artists),
          songs: part(data.songs),
          recent: (data.places || []).filter((item) => (!erased || item.at > erased) && shown(item) && !seen.has(item.uri) && seen.add(item.uri)).slice(0, 8),
        };
      },
      erase() { safe(() => localStorage.setItem(key(), String(Date.now()))); },
    };
  }

  function weekView({ timeline, el, q, listen, onDispose, imageUrl, loadArt, duration, sleeve, libImage, libPath, totals, safe }) {
    const board = el(`<section class="tw-week" aria-label="Listening record">
      <div class="tw-caption"><h2></h2><p></p><button hidden>Back to this week</button></div>
      <button class="tw-turn" type="button" aria-pressed="false" aria-describedby="tw-hint">
        <canvas aria-hidden="true"></canvas></button>
      <span id="tw-hint">Use the arrow keys to explore days. Enter pins a day. Escape returns.</span>
      <div class="tw-line"><b></b><span>Loading your listening record…</span></div>
      <div class="tw-detail" hidden><div class="tw-head"><h3></h3><small></small><button hidden>All days</button></div><div class="tw-tracks"></div></div>
      <div class="tw-spot" role="group" aria-label="Your listening, from Spotify" hidden>
        <section class="tw-artists" hidden><h3>Artists on repeat</h3><div class="tw-faces"></div></section>
        <section class="tw-top" hidden><h3>Top songs</h3><div></div></section>
        <section class="tw-recent" hidden><h3>Also played lately</h3><div></div></section>
        <p></p>
      </div>
      <div class="tw-archive" hidden><h3>Finished records</h3><div class="tw-weeks"></div></div>
      <button class="tw-jump">Browse library ↓</button>
    </section>`);
    timeline.prepend(board);
    let scrolled = false;
    timeline.onscroll = () => { scrolled = timeline.scrollTop !== 0; };
    const turn = q(board, '.tw-turn'), canvas = q(turn, 'canvas');
    const line = q(board, '.tw-line'), caption = q(board, '.tw-caption');
    const detail = q(board, '.tw-detail'), tracks = q(detail, '.tw-tracks');
    const back = q(caption, 'button'), allDays = q(detail, 'button');
    const archive = q(board, '.tw-archive'), weeks = q(board, '.tw-weeks');
    const press = pressings({ imageUrl, loadArt });
    let date, weekday, clock;
    const range = week => (date ??= new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })).formatRange(week.start, week.end - 1);
    const dayName = at => (weekday ??= new Intl.DateTimeFormat(undefined, { weekday: 'long' })).format(at);
    const time = at => (clock ??= new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })).format(at);
    const songCount = n => n ? n.toLocaleString() + (n === 1 ? ' song' : ' songs') : '';
    let store, unsubscribe, loaded, current, selected, focused, pinned, days = [];
    let view, width, pixelRatio, historyKey, detailList, detailDay, library = new Map(), peak = 0;
    let wide, rail, dirty, spin, disposed, queued, lastProgress = -Infinity;
    const miniatures = new Map();

    // A day reads as sittings: songs played one after another from the same
    // saved item are one row, as long as the music did not stop for half an hour.
    function sittings(segments) {
      const rows = [];
      for (const song of segments) {
        const item = library.get(song.context), last = rows.at(-1);
        const end = song.at + song.ms;
        if (item && last?.item?.uri === item.uri && song.at - last.end < 1800000) {
          last.ms += song.ms;
          last.end = end;
        } else rows.push({ item, song, at: song.at, ms: song.ms, end });
      }
      return rows;
    }
    function playRow(old, row) {
      const { song } = row;
      const item = row.item || { uri: song.uri, name: song.name || song.artist || 'Track', image: imageUrl(song.cover) };
      const node = sleeve(old, item, row.ms, peak, time(row.at) + ' · ' + duration(row.ms), 44);
      node.onclick = () => row.item ? Spicetify.Platform.History.push(libPath(item.uri)) : Spicetify.Player.playUri(item.uri);
      node.ondblclick = () => Spicetify.Player.playUri(item.uri);
      return node;
    }
    function mostPlayed() {
      const ranked = current.contexts.filter(row => library.has(row.uri)).sort((a,b) => b.ms - a.ms).slice(0, 5);
      const episodes = !current.totalMs && current.podcasts.totalMs;
      const entries = ranked.length ? ranked : store.top(current, episodes ? 'episode' : 'track', 5);
      const old = new Map([...tracks.children].map(row => [row.dataset.uri, row]));
      const nodes = entries.map(({uri, ms, plays, name, cover, artist}) => {
        const item = library.get(uri) || { uri, name: name || artist || 'Track', image: imageUrl(cover) };
        const row = sleeve(old.get(uri), item, ms, entries[0].ms, [duration(ms), !episodes && songCount(plays)].filter(Boolean).join(' · '), 64);
        old.delete(uri);
        row.onclick = () => library.has(uri) ? Spicetify.Platform.History.push(libPath(uri)) : Spicetify.Player.playUri(uri);
        return row;
      });
      for (const row of old.values()) row.remove();
      for (const [i, row] of nodes.entries()) {
        if (tracks.children[i] !== row) tracks.insertBefore(row, tracks.children[i] || null);
      }
    }
    function describe() {
      const day = days[focused];
      const open = day && (wide || pinned);
      const music = current?.totalMs || 0, spoken = current?.podcasts.totalMs || 0;
      const ms = day ? day.ms : music || spoken;
      const label = day ? dayName(day.start) : selected ? range(current) : 'this week';
      const text = ms ? duration(ms) : '';
      const hint = !loaded ? 'Loading your listening record…' : `Play a song to start your record on this ${window.__tessWin ? 'PC' : 'Mac'}.`;
      const sub = ms ? (!music ? 'Podcasts · ' : '') + label : hint;
      q(line, 'b').textContent = text;
      q(line, 'span').textContent = sub;
      // A finished week is named by its dates; this week by how long it is.
      const past = selected && !day;
      q(caption, 'h2').textContent = !ms ? 'Your listening record' : past ? label : text + ' ' + label;
      const songs = songCount(day ? day.songs : current?.songs);
      q(caption, 'p').textContent = !ms ? hint : !music ? 'Podcasts this week' : [
        past && text,
        songs && (day || past ? songs : songs + '. Each colour is a day.'),
        !day && spoken && duration(spoken) + ' of podcasts separately',
      ].filter(Boolean).join(' · ');
      back.hidden = !selected;
      turn.setAttribute('aria-label', [text, sub, day && songCount(day.songs)].filter(Boolean).join(', '));
      turn.setAttribute('aria-pressed', String(!!pinned));
      turn.disabled = !music;
      view?.record.highlight(day ? [day.from, day.from + day.ms] : null);
      board.classList.toggle('tw-day', !!open);
      board.classList.toggle('tw-empty', !ms);
      allDays.hidden = !(day && pinned);
      detail.hidden = !open && !(wide && ms);
      if (detailList && (!open || detailDay !== day.start)) {
        detailList.dispose();
        detailList = null;
      }
      const count = q(detail, 'small');
      count.textContent = day && !pinned ? songCount(day.songs) : '';
      if (open) {
        q(detail, 'h3').textContent = label;
        const rows = sittings(store.day(day.start).segments);
        peak = 0;
        for (const row of rows) peak = Math.max(peak, row.ms);
        detailDay = day.start;
        detailList ??= viewport(tracks, false, playRow);
        // Sittings have their own keys, so skip the library's URI-based hover deferral.
        detailList.set(rows.map((row, i) => ({ ...row, key: i + 1 })), false, true);
      } else {
        q(detail, 'h3').textContent = 'Most played';
        if (!detail.hidden) mostPlayed();
        else if (tracks.firstChild) tracks.replaceChildren();
      }
    }
    const stats = spotifyStats({ safe, changed: () => { if (!disposed) paintSpotify(); } });
    const spot = q(board, '.tw-spot');
    let spotKey;
    function paintSpotify() {
      if (rail) return;
      const known = loaded ? [...(current?.segments || []).map(s => s.uri), ...(current?.contexts || []).map(c => c.uri)] : [];
      const found = stats.read(known);
      const when = at => at ? (new Date(at).toDateString() === new Date().toDateString() ? time(at) : dayName(at) + ' ' + time(at)) : '';
      const { artists, songs, recent } = found;
      const key = JSON.stringify([artists.title, artists.list.map(a => a.uri), songs.title, songs.list.map(a => a.uri), recent.map(a => [a.uri, when(a.at)])]);
      if (key === spotKey) return;
      spotKey = key;
      const open = item => item.type === 'track' ? Spicetify.Player.playUri(item.uri) : Spicetify.Platform.History.push(libPath(item.uri));
      const rows = (section, items, detail) => {
        q(spot, section).hidden = !items.length;
        // Their own class: these are not rows of your library, and nothing that looks after those should find them.
        q(spot, section + ' div').replaceChildren(...items.map(item => {
          const row = el('<button type="button" class="tw-song"><i aria-hidden="true"></i><span class="tt-text"><b></b><small></small></span></button>');
          const img = libImage(item, 36);
          q(row, 'i').style.backgroundImage = img ? `url("${img}")` : '';
          q(row, 'b').textContent = row.title = item.name;
          q(row, 'small').textContent = detail(item) || '';
          row.onclick = () => open(item);
          return row;
        }));
      };
      q(spot, '.tw-artists').hidden = !artists.list.length;
      q(spot, '.tw-artists h3').textContent = artists.title;
      q(spot, '.tw-top h3').textContent = songs.title;
      q(spot, '.tw-faces').replaceChildren(...artists.list.map(item => {
        const face = el('<button type="button"><i aria-hidden="true"></i><span></span></button>');
        face.title = item.name;
        const img = libImage(item, 72);
        q(face, 'i').style.backgroundImage = img ? `url("${img}")` : '';
        q(face, 'span').textContent = item.name;
        face.onclick = () => open(item);
        return face;
      }));
      rows('.tw-top', songs.list, item => item.artist);
      rows('.tw-recent', recent, item => [item.artist, when(item.at)].filter(Boolean).join(' \u00b7 '));
      spot.hidden = !(artists.list.length || songs.list.length || recent.length);
      q(spot, 'p').textContent = artists.list.length && artists.top || songs.list.length && songs.top
        ? 'From Spotify. Top lists cover about four weeks.' : 'From Spotify.';
    }
    function preview(index, pin = false) {
      if (index === focused && pin === pinned) return;
      focused = index;
      pinned = pin;
      describe();
    }
    function hit(e) {
      const rect = canvas.getBoundingClientRect();
      const position = view?.record.hit(e.clientX - rect.x, e.clientY - rect.y);
      if (!position) return;
      const index = days.findIndex(day => position.ms < day.from + day.ms);
      return index < 0 ? days.length - 1 : index;
    }
    turn.onpointerenter = () => view?.record.spin(true);
    turn.onpointermove = e => {
      const rect = canvas.getBoundingClientRect();
      view?.record.tilt(2 * (e.clientX - rect.x) / rect.width - 1, 2 * (e.clientY - rect.y) / rect.height - 1);
      if (!pinned) preview(hit(e));
    };
    turn.onpointerleave = () => {
      view?.record.tilt(0, 0);
      if (!pinned) preview();
    };
    turn.onclick = e => {
      if (!days.length) return;
      if (pinned) preview();
      else preview((e.detail ? hit(e) : focused) ?? days.length - 1, true);
    };
    turn.onkeydown = e => {
      if (!days.length || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.stopPropagation();
      e.preventDefault();
      const delta = /Left|Up/.test(e.key) ? -1 : 1;
      preview(((focused ?? (delta > 0 ? -1 : 0)) + days.length + delta) % days.length, !!pinned);
    };
    allDays.onclick = () => { preview(); turn.focus(); };
    back.onclick = () => openWeek();
    q(board, '.tw-jump').onclick = () => {
      const search = q(timeline, 'input');
      search.scrollIntoView({ block: 'start' });
      search.focus({ preventScroll: true });
    };
    listen(document, 'keydown', e => {
      if (e.key !== 'Escape' || rail || !(selected || focused != null)) return;
      if (focused != null) allDays.onclick();
      else openWeek();
    });
    function openWeek(past) {
      selected = past;
      focused = pinned = undefined;
      refresh();
      timeline.scrollTop = 0;
      turn.focus({ preventScroll: true });
    }
    const seen = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting || !target.isConnected) {
          miniatures.get(target)?.dispose();
          miniatures.delete(target);
        } else if (!miniatures.has(target)) {
          const mini = press.create(target, 112, true);
          miniatures.set(target, mini);
          const week = target._week;
          mini.paint(week, week.segments.at(-1)?.cover);
        }
      }
    }, { root: document, rootMargin: '240px' });
    function clearHistory() {
      seen.disconnect();
      for (const mini of miniatures.values()) mini.dispose();
      miniatures.clear();
      weeks.replaceChildren();
      historyKey = null;
      archive.hidden = true;
    }
    function history() {
      if (!wide || !loaded) { if (historyKey != null) clearHistory(); return; }
      const past = store.weeks();
      const key = past.map(w => w.start + ':' + w.totalMs).join();
      if (key === historyKey) return;
      clearHistory();
      historyKey = key;
      archive.hidden = !past.length;
      for (const week of past) {
        const button = el('<button><canvas aria-hidden="true"></canvas><b></b><small></small></button>');
        q(button, 'b').textContent = duration(week.totalMs);
        q(button, 'small').textContent = range(week);
        button.onclick = () => openWeek(week);
        const thumb = q(button, 'canvas');
        thumb._week = week;
        weeks.append(button);
        seen.observe(thumb);
      }
    }
    function draw() {
      const item = Spicetify.Player.data?.item;
      const meta = item?.metadata;
      const art = !selected && (meta?.image_url || meta?.image_large_url || meta?.image_xlarge_url || item?.album?.images?.[0]?.url);
      view?.paint(current, current?.totalMs ? art || current.segments.at(-1)?.cover : null, !selected);
      // Unlike the big record, this one is drawn afresh for every frame of a turn: a new song gets a short one, and
      // none at all under the full-screen player.
      if (view && spin && !selected && current?.totalMs) {
        if (!document.getElementById('tess-np')?.classList.contains('open')) view.record.spin(true, 3);
        spin = false;
      }
      describe();
    }
    function refresh() {
      dirty = true;
      if (disposed || document.hidden || rail) return;
      dirty = false;
      const week = loaded ? store.week() : null;
      if (selected && week) {
        // The summaries retain civil week boundaries across DST changes.
        const offset = Math.round((selected.start - week.start) / 604800000);
        current = store.week(offset);
      } else current = week;
      let from = 0;
      days = (current?.days || []).filter(d => d.ms).map(d => {
        const day = { ...d, from };
        from += day.ms;
        return day;
      });
      if (!days[focused]) focused = pinned = undefined;
      draw();
      history();
      // Only a library with no record at all gives up the space beside each cover.
      timeline.classList.toggle('tw-new', !!loaded && !current.totalMs && !current.podcasts.totalMs && !store.weeks().length);
      totals(current);
      stats.ask();
      paintSpotify();
    }
    function schedule({ type }) {
      if (disposed || !['load','song','erase','progress'].includes(type)) return;
      if (type === 'progress') {
        if (performance.now() - lastProgress < 60000) return;
        lastProgress = performance.now();
      }
      if (type === 'song') spin = !rail && !document.hidden && !selected;
      if (type === 'erase') { stats.erase(); reset(); }
      if (queued || !loaded) return;
      queued = true;
      queueMicrotask(() => { queued = false; refresh(); });
    }
    function reset() {
      current = selected = focused = pinned = null;
      spin = false;
      lastProgress = -Infinity;
      press.clear();
      clearHistory();
      view?.dispose();
      view = null;
      canvas.width = canvas.width;
      spotKey = undefined;
      paintSpotify();
      rebuild();
    }
    function attach() {
      unsubscribe?.();
      store = window.__tessListening?.store;
      loaded = false;
      reset();
      refresh();
      if (!store) { board.hidden = true; return; }
      board.hidden = false;
      const source = store;
      unsubscribe = store.subscribe(schedule);
      source.ready.then(() => {
        if (disposed || source !== store) return;
        loaded = true;
        refresh();
      });
    }
    function rebuild() {
      view?.dispose();
      view = null;
      if (!width || rail || disposed || !store) return;
      view = press.create(canvas, width);
      draw();
    }
    const sizes = new ResizeObserver(([entry]) => {
      const size = entry.contentRect.width;
      if (width === size && pixelRatio === devicePixelRatio) return;
      width = size;
      pixelRatio = devicePixelRatio;
      rebuild();
    });
    sizes.observe(turn);
    listen(matchMedia('(prefers-reduced-motion: reduce)'), 'change', rebuild);
    listen(window, 'tess:listening-ready', attach);
    listen(document, 'visibilitychange', () => { if (dirty && !document.hidden) refresh(); });
    onDispose(() => {
      disposed = true;
      unsubscribe?.();
      sizes.disconnect();
      view?.dispose();
      clearHistory();
      detailList?.dispose();
      press.clear();
    });
    return (items, expanded, collapsed) => {
      library = new Map(items.map(item => [item.uri, item]));
      const changed = wide !== expanded || rail !== collapsed;
      wide = expanded;
      rail = collapsed;
      if (!changed) {
        if (wide && !detail.hidden && focused == null && current) mostPlayed();
        return;
      }
      if (!wide) selected = null;
      if (wide && scrolled) timeline.scrollTop = 0;
      if (rail) {
        spin = false;
        clearHistory();
        view?.dispose();
        view = null;
      } else refresh();
    };
  }

  function library({ timeline, el, q, listen, onDispose, kindOf, groupOf, subOf, libImage, libPath, byRecent, route, safe, imageUrl, loadArt }) {
    const list = q(timeline, '.tt-list');
    const filter = q(timeline, 'input');
    const formats = {};
    const unit = (value, name) => (formats[name] ??= new Intl.NumberFormat(undefined,
      { style: 'unit', unit: name, unitDisplay: 'short' })).format(value);
    function duration(ms) {
      const minutes = Math.floor(ms / 60000), hours = Math.floor(minutes / 60);
      if (!minutes) return unit(Math.max(1, Math.floor(ms / 1000)), 'second');
      return [hours && unit(hours, 'hour'), minutes % 60 && unit(minutes % 60, 'minute')].filter(Boolean).join(' ');
    }
    let wide, rail, shown = [], times = new Map(), highest = 0;
    let compact, refreshPending, needle = '';
    const shelves = new Map();
    const groups = {
      mine: 'Playlists', others: 'Playlists', spotify: 'Playlists', folder: 'Playlists', local: 'Playlists',
      blend: 'Blends', album: 'Albums', artist: 'Artists', show: 'Podcasts & books', audiobook: 'Podcasts & books', event: 'Events',
    };
    const labels = [...new Set(Object.values(groups))];
    let collator;
    const sorts = safe(() => JSON.parse(localStorage.getItem('tess:shelfSort'))) || {};
    const template = el(`<button type="button" class="tt-item">
      <span class="tt-sleeve" aria-hidden="true"><span class="tt-disc"></span><span class="tt-art"></span></span>
      <span class="tt-text ts-name"><b></b><small></small></span></button>`);
    function mark(row, uri) {
      const ctx = Spicetify.Player.data?.context?.uri || Spicetify.Player.data?.context_uri || '';
      row.classList.toggle('playing', uri === (ctx.includes('local-files') ? 'spotify:local-files' : ctx));
      row.classList.toggle('here', libPath(uri) === route());
    }
    const rowPool = [];
    const releaseRow = (node) => {
      if (node.classList.contains('tt-item') && !node.classList.contains('tt-pick') && rowPool.length < 24) rowPool.push(node);
    };
    const coverOf = (item) => {
      if (!item || item.group) return '';
      return libImage(item.pick ? item.pick.item : item, wide ? 0 : 44);
    };
    function sleeve(old, item, ms, peak, detail, maxPx = 0) {
      const row = old || template.cloneNode(true);
      let parts = row._parts;
      if (!parts) {
        const s = row.firstElementChild, t = row.lastElementChild;
        parts = row._parts = { disc: s.firstElementChild, art: s.lastElementChild, title: t.firstElementChild, sub: t.lastElementChild };
      }
      const img = libImage(item, maxPx);
      const sub = detail || (ms ? subOf(item).split(' · ')[0] + ' · ' + duration(ms) : subOf(item));
      const slide = ms ? Math.round(100 * ms / peak) : 0;
      const sig = [item.name, img, sub, slide, item.type].join('|');
      if (row._sig !== sig) {
        row._sig = sig;
        row.dataset.uri = item.uri;
        row.dataset.name = row.title = item.name;
        const { art, disc, title, sub: subEl } = parts;
        const bg = img ? `url("${img}")` : '';
        art.style.backgroundImage = bg;
        art.classList.toggle('tt-local', !img);
        disc.hidden = !ms;
        disc.style.backgroundImage = ms ? bg : '';
        disc.style.transform = ms ? `translateX(${10 + slide * .44}%)` : '';
        row.classList.toggle('round', item.type === 'artist');
        title.textContent = item.name;
        subEl.textContent = sub;
      }
      return row;
    }
    function update(old, item) {
      if (item.group) {
        const label = old || el('<div class="tt-group" role="heading" aria-level="3"></div>');
        if (!old) label.textContent = item.group;
        return label;
      }
      const picked = item.pick;
      if (picked) item = picked.item;
      const base = picked && old ? q(old, '.tt-item') : (old || (!picked && rowPool.pop()) || null);
      const row = sleeve(base, item, times.get(item.uri), highest, '', wide ? 0 : 44);
      row._uri = item.uri;
      if (!row._wired) {
        row._wired = true;
        row.onclick = () => Spicetify.Platform.History.push(libPath(row._uri));
        row.ondblclick = () => Spicetify.Player.playUri(row._uri);
      }
      if (row.classList.contains('ts-sleeve') !== !!wide) row.classList.toggle('ts-sleeve', !!wide);
      mark(row, item.uri);
      if (!picked) return row;
      const wrap = old || el('<div class="tt-pick"><button class="tt-hide" type="button">×</button></div>');
      if (!old) wrap.prepend(row);
      const hide = q(wrap, '.tt-hide');
      hide.setAttribute('aria-label', 'Hide ' + item.name + ' from For you now');
      row.title = [item.name, picked.reason].filter(Boolean).join(' · ');
      hide.onclick = () => {
        safe(() => window.TessTaste.hide(item.uri));
        renderRows(true);
      };
      return wrap;
    }
    const empty = el('<div class="tt-empty">Nothing matches. Change your search or what’s shown.</div>');
    function shelf(label) {
      const section = el(`<section class="ts-shelf"><div class="ts-heading"><h3></h3><small></small>
        <select><option value="recent">Recent</option><option value="name">Name</option>
        <option value="played">Most played</option></select></div><div class="ts-shelfrow"></div></section>`);
      q(section, 'h3').textContent = label;
      const select = q(section, 'select');
      select.setAttribute('aria-label', 'Sort ' + label);
      select.value = sorts[label] || 'recent';
      const rows = viewport(q(section, '.ts-shelfrow'), true, update, { release: releaseRow, coverOf });
      const state = { section, rows };
      select.onchange = () => {
        sorts[label] = select.value;
        safe(() => localStorage.setItem('tess:shelfSort', JSON.stringify(sorts)));
        paintShelf(state, true);
      };
      return state;
    }
    function paintShelf(state, reset) {
      const { section, items, rows } = state;
      const sort = q(section, 'select').value;
      if (sort === 'name') {
        collator ??= new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
        items.sort((a, b) => collator.compare(a.name, b.name));
      }
      else if (sort === 'played') items.sort((a, b) => (times.get(b.uri) || 0) - (times.get(a.uri) || 0) || byRecent(a, b));
      else items.sort(byRecent);
      q(section, 'small').textContent = items.length;
      rows.set(items, reset);
    }
    function renderShelves(reset) {
      const grouped = new Map(labels.map(label => [label, []]));
      for (const item of shown) grouped.get(groups[kindOf(item)])?.push(item);
      let anchor = null;
      for (const [label, items] of grouped) {
        let state = shelves.get(label);
        if (!items.length) {
          if (state) { state.rows.dispose(); state.section.remove(); shelves.delete(label); }
          continue;
        }
        if (!state) {
          state = shelf(label);
          shelves.set(label, state);
          list.insertBefore(state.section, anchor ? anchor.nextSibling : list.firstChild);
        }
        anchor = state.section;
        state.items = items;
        paintShelf(state, reset);
      }
    }
    function forYou(items) {
      if (!window.TessTaste?.order || !window.__tessListening || needle) return [];
      if (refreshPending && !list.matches(':hover')) {
        safe(() => window.TessTaste.refreshSidebar?.());
        refreshPending = false;
      }
      const picks = safe(() => window.TessTaste.order(items, { surface: 'sidebar', limit: 3 })) || [];
      return picks.filter(pick => pick.item).map(pick => ({ pick, key: 'pick:' + pick.item.uri }));
    }
    // A heading over a single row is louder than what it names. Days with a row or two read as one week,
    // and thin months or years join the one before.
    function settle(buckets) {
      const recent = ['Today', 'Yesterday', 'This week'].filter(name => buckets.get(name)?.length);
      const thin = recent.length > 1 && recent.some(name => buckets.get(name).length < 3);
      const fixed = new Set(['Pinned', 'For you now', 'Today', 'Yesterday', 'This week', 'This month', 'In your library', 'More from your library']);
      const out = [];
      let week;
      for (const [name, rows] of buckets) {
        if (!rows.length) continue;
        if (thin && recent.includes(name)) {
          if (week) week[1].push(...rows);
          else out.push(week = ['This week', rows.slice()]);
          continue;
        }
        const last = out.at(-1), year = /^\d+$/.test(name);
        if (last && !fixed.has(name) && !fixed.has(last[0]) && last[1].length < 3 && year === last.year) {
          last[1].push(...rows);
          last[0] = name + ' – ' + last[0].split(' – ').at(-1);
        } else out.push(Object.assign([name, rows.slice()], { year }));
      }
      return out;
    }
    function renderRows(reset = false) {
      if (rail || !compact && !wide) return;
      empty.remove();
      if (wide) renderShelves(reset);
      else {
        const buckets = new Map([['Pinned', []], ['For you now', []]]);
        const items = shown.slice().sort(byRecent);
        const picks = forYou(items.filter(i => !i.pinned));
        const picked = new Set(picks.map(i => i.pick.item.uri));
        buckets.set('For you now', picks);
        for (const item of items) {
          if (picked.has(item.uri)) continue;
          const name = groupOf(item);
          if (!buckets.has(name)) buckets.set(name, []);
          buckets.get(name).push(item);
        }
        const entries = [];
        for (const [group, rows] of settle(buckets)) if (rows.length) entries.push({ group, key: group }, ...rows);
        compact.set(entries, reset);
      }
      if (!shown.length) list.append(empty);
    }
    const showWeek = weekView({
      timeline, el, q, listen, onDispose, imageUrl, loadArt, duration, sleeve, libImage, libPath, safe,
      totals(week) {
        times = new Map((week?.contexts || []).map(row => [row.uri, row.ms]));
        for (const episode of week?.podcasts.segments || []) {
          const key = episode.context || episode.uri;
          times.set(key, (times.get(key) || 0) + episode.ms);
        }
        highest = 0;
        for (const ms of times.values()) highest = Math.max(highest, ms);
        if (!rendering) renderRows();
      },
    });
    let rendering = false;
    function render(items, filtered, expanded, collapsed) {
      const mode = expanded !== wide || collapsed !== rail;
      const reset = mode || needle !== filter.value;
      needle = filter.value;
      shown = filtered;
      if (mode) {
        if (rail && !collapsed || wide && !expanded) refreshPending = true;
        wide = expanded;
        rail = collapsed;
        compact?.dispose();
        for (const state of shelves.values()) state.rows.dispose();
        shelves.clear();
        rowPool.length = 0;
        list.replaceChildren();
        timeline.classList.toggle('shelves', wide);
        compact = !wide && !rail ? viewport(list, false, update, { release: releaseRow, coverOf }) : null;
      }
      rendering = true;
      try { showWeek(items, wide, rail); } finally { rendering = false; }
      renderRows(reset);
    }
    function markPlaying() {
      for (const row of list.querySelectorAll('.tt-item')) mark(row, row.dataset.uri);
    }
    onDispose(() => {
      compact?.dispose();
      for (const state of shelves.values()) state.rows.dispose();
    });
    return { render, markPlaying };
  }

  return { connect, settings, library };
})();
