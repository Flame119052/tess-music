// The set stays here. Sending individual plays leaves no Tess queue entries
// to move, identify or remove when the listener adds a song or stops the DJ.
(function () {
  'use strict';
  let control;
  const spotifyDJ = context => context?.startsWith('spotify:playlist:37i9dQZF1EYkqdzj');
  const track = uri => /^spotify:track:[a-zA-Z0-9]+$/.test(uri);
  const queued = item => item?.provider === 'queue' || item?.metadata?.is_queued === 'true';
  const occurrence = (a,b) => a && b && a.uri === b.uri && (!a.uid || !b.uid || a.uid === b.uid);
  const artistUri = item => item?.artists?.[0]?.uri || item?.metadata?.artist_uri;
  const artistName = item => item?.artists?.[0]?.name || item?.artists?.items?.[0]?.profile?.name ||
    item?.artist || item?.metadata?.artist_name;
  function candidate(item, source) {
    if (!track(item?.uri) || item.isPlayable === false || item.playability?.playable === false ||
        item.metadata?.is_narration === 'true' || item.metadata?.is_advertisement === 'true') return;
    const artist = artistName(item);
    if (!artist) return;
    const release = item.release || item.album?.releaseDate || item.album?.release_date || item.albumOfTrack?.date;
    const year = Number(item.year || release?.year || String(release?.isoString || release || '').slice(0,4));
    const energy = item.energy ?? item.audioFeatures?.energy;
    const tempo = item.tempo ?? item.audioFeatures?.tempo;
    const genre = item.genre || item.genres?.[0] || item.artists?.[0]?.genres?.[0];
    const name = item.name || item.metadata?.title;
    return {
      uri:item.uri, artist, name,
      recording:typeof name === 'string' && name.trim() ? (artist + '\n' + name.trim()).toLowerCase() : undefined,
      cover:item.images?.[0]?.url || item.album?.images?.[0]?.url || item.albumOfTrack?.coverArt?.sources?.[0]?.url ||
        item.metadata?.image_url || item.cover,
      source, saved:source === 'library', addedAt:item.addedAt,
      artists:Array.isArray(item.artists) ? item.artists : undefined,
      album:item.album?.uri || item.albumOfTrack?.uri || item.metadata?.album_uri || (typeof item.album === 'string' ? item.album : ''),
      year:year >= 1000 && year < 3000 ? year : undefined,
      tempo:Number.isFinite(tempo) && tempo > 0 ? tempo : undefined,
      energy:Number.isFinite(energy) && energy >= 0 && energy <= 1 ? energy : undefined,
      genre:typeof genre === 'string' ? genre.trim().toLowerCase() : undefined,
    };
  }

  // This is the same Spotify artist operation Tess already uses for Canvas.
  // Only the current player's artist and Spotify's own related results can
  // become lookup keys. Never look up a local play, score, hide or feedback.
  async function related(link, current, active, add) {
    const uri = artistUri(current);
    if (!/^spotify:artist:[A-Za-z0-9]+$/.test(uri) || !link.graphql?.has('queryArtistOverview')) return;
    const overview = async uri => (await link.graphql.request('queryArtistOverview', {
      uri, locale:'', includePrerelease:false,
    }))?.data?.artistUnion;
    const result = await overview(uri);
    const artists = result?.relatedContent?.relatedArtists?.items;
    if (!active() || !Array.isArray(artists)) return;
    await Promise.all(artists.slice(0,3).map(async artist => {
      if (!/^spotify:artist:[A-Za-z0-9]+$/.test(artist?.uri) || artist.uri === uri) return;
      const profile = await overview(artist.uri);
      const items = profile?.discography?.topTracks?.items;
      if (!active() || !Array.isArray(items)) return;
      for (const { track } of items.slice(0,5)) {
        const row = candidate({ ...track, artist:profile.profile?.name || artist.profile?.name }, 'related');
        if (row) add(row);
      }
    }));
  }

  function create({ link, taste, listening, change = () => {}, now = Date.now }) {
    const { player, queue } = link;
    let run;
    const emit = (status, reason, uri, next) => {
      change({ status, reason, uri, next });
      if (status !== 'starting') window.__tess?.refreshQueue?.();
    };
    function stop(message = '') {
      if (!run) return;
      const previous = run;
      run = null;
      if (control === previous) control = null;
      clearTimeout(previous.timeout);
      for (const off of previous.off) off?.();
      emit('idle', message);
    }
    function start(mood) {
      if (run || control) return;
      const initial = player.item();
      const state = control = run = { off:[], timeout:null };
      const active = () => run === state;
      const pool = new Map(), played = new Set(), recordings = new Set();
      function remember(item) {
        played.add(item.uri);
        const row = pool.get(item.uri) || candidate(item,'current');
        if (row?.recording) recordings.add(row.recording);
      }
      // Only a confirmed song occupies a slot. Going back never truncates the path.
      const history = [], avoided = [];
      let replay, replayUntil;
      let cursor = -1, preview = [], pendingSteps = 0;
      let current = initial, expected, own, nextUp, landing, manual = [], ready = false;
      let heard = 0, since, remaining = Infinity, priorContext = player.contextUri();
      const nativeDJ = data => spotifyDJ(data?.context?.uri || data?.context_uri || player.contextUri()) ||
        data?.context?.metadata?.lexicon_set_type === 'your_dj';
      const available = () => {
        const data = player.data();
        return !nativeDJ(data) && player.getRepeat() !== 2 && !data?.isRemote && !data?.isControlling && data?.isPlayingLocally !== false &&
          data?.device?.isLocal !== false && data?.isActiveDevice !== false;
      };
      const blocked = () => stop('Spotify’s queue isn’t available. Try again later.');
      function read() {
        const q = queue.playback();
        if (!q) { blocked(); return null; }
        manual = [...q.queued, ...q.nextUp.filter(queued)];
        nextUp = q.nextUp.find(x => !queued(x));
        return q;
      }
      function add(item) {
        if (!item || played.has(item.uri)) return;
        const old = pool.get(item.uri);
        const row = !old || item.saved || (item.source === 'listening' && !old.saved) ? item : old;
        // A listening row knows the title and cover but can lack the
        // release date and other details the original discovery supplied.
        if (old) {
          const other = row === item ? old : item;
          for (const key of ['year','genre','energy','tempo','cover','name','recording']) row[key] ??= other[key];
        }
        pool.set(item.uri,row);
      }
      function settle(browsing = false) {
        if (!own) return;
        const at = now();
        if (since != null) heard += Math.max(0, at - since);
        const row = pool.get(own.uri);
        const live = listening?.current?.();
        if (live?.uri === own.uri) heard = live.ms;
        const skip = heard < Math.min(25000, (own.duration || 180000)/3) && remaining > 1000;
        // Scrubbing back through several songs says little. Staying on a
        // song the listener deliberately returned to is a stronger signal.
        const replayed = heard - own.replayAt >= 30000;
        if (replayed) {
          replay = row;
          replayUntil = history.length + 6;
          for (let i=avoided.length-1; i>=0; i--)
            if (avoided[i].artist === row.artist) avoided.splice(i,1);
        }
        if (replayed || (!browsing && !own.revisit)) {
          if (skip) {
            avoided.push(row);
            if (avoided.length > 12) avoided.shift();
            replay = null;
          }
          taste.feedback({ type:skip ? 'skip' : 'finish', uri:own.uri, artist:row.artist,
            genre:row.genre, album:row.album, at, heard, duration:own.duration, replayed,
            discovery:own.discovery ? row : undefined });
        }
        own = null;
      }
      function plan() {
        const offset = history.length % 12;
        if (!offset) landing = null;
        const seed = current && (pool.get(current.uri) || candidate(current, 'current') || { uri:current.uri, artist:artistName(current) });
        const items = [...pool.values()].filter(item => !played.has(item.uri) && !recordings.has(item.recording));
        const recent = history.slice(-5).map(pick => pool.get(pick.uri));
        const picks = taste.session({ seed, pool:items, mood, length:12-offset, offset, landing,
          recent, avoided, replay:history.length < replayUntil ? replay : null });
        if (!landing && picks.length === 12) landing = picks.at(-1).uri;
        return picks;
      }
      function request(pick, index) {
        const flight = expected = { pick, index };
        emit('starting', 'Starting Tess DJ…');
        state.timeout = setTimeout(() => { if (active() && expected) stop('Spotify didn’t start the song. Try again.'); }, 8000);
        player.playUri(pick.uri).then(ok => {
          if (active() && expected === flight && !ok) stop('Spotify couldn’t play this song.');
        });
      }
      function choose() {
        if (!active() || expected || !ready) return;
        if (!available()) { stop(); return; }
        if (!read()) return;
        if (manual.length) {
          emit('waiting', 'Your queue plays first');
          return;
        }
        if (cursor + 1 < history.length) return request(history[cursor + 1], cursor + 1);
        preview = plan();
        const pick = preview.shift();
        if (!pick) {
          stop(history.length ? 'Set finished' : 'Save or play a few songs to start a set.');
          return;
        }
        request(pick, history.length);
      }
      function jump(index) {
        if (!active() || expected || !own || !available() || !read()) return;
        const past = history[index];
        const pick = past || preview[index - history.length];
        if (!pick || (!past && (manual.length || taste.hidden(pool.get(pick.uri))))) return;
        settle(true);
        if (!past) preview = [];
        request(pick, past ? index : history.length);
      }
      function show() {
        const next = history[cursor + 1] || preview[0];
        emit('playing', own.reason, own.uri, !manual.length && pool.get(next?.uri)?.name);
      }
      state.view = () => {
        if (!own || !occurrence(current,player.item())) return;
        const card = (pick,index) => {
          const row = pool.get(pick.uri);
          return { uri:pick.uri, name:row.name, artists:[{ name:row.artist }], images:[{ url:row.cover }],
            djReason:pick.reason, djPlay:() => jump(index) };
        };
        const played = history.slice(0,cursor).map(card);
        const coming = history.slice(cursor+1).map((pick,i) => card(pick,cursor+1+i));
        if (!manual.length) coming.push(...preview.map((pick,i) => card(pick,history.length+i)));
        return { current, played, coming:[...manual, ...coming] };
      };
      // Progress belongs to the active occurrence. A seek is not heard time.
      // Let Spotify finish first, even on a delayed or background progress tick.
      function progress() {
        if (!active() || expected) return;
        if (!available()) { stop(); return; }
        // The player can publish the new item before its songchange event.
        if (current && !occurrence(current,player.item())) return;
        const at = now(), duration = player.getDuration();
        if (since != null) heard += Math.max(0, at - since);
        since = player.isPlaying() ? at : null;
        if (duration > 0) remaining = duration - player.getProgress();
        if (own && duration > 0) own.duration = duration;
        if (ready && duration > 0 && remaining <= 0 && read() && !manual.length) {
          settle();
          choose();
        }
      }
      function song() {
        if (!active()) return;
        const item = player.item(), context = player.contextUri();
        if (!available() || item?.type === 'ad') { stop(); return; }
        if (occurrence(current,item) && !expected) return;
        if (!ready) {
          if (queued(item) || manual.some(x => occurrence(x,item))) {
            current = item;
            remember(item);
            read();
          } else stop();
          return;
        }
        if (expected && occurrence(current,item)) return;
        const arriving = expected && expected.pick.uri === item?.uri;
        const user = queued(item) || manual.some(x => occurrence(x,item));
        // A new album, a search result or another player means the listener
        // took over. Only follow a known Spotify transition in this context.
        const nearEnd = remaining - (since == null ? 0 : now() - since) <= 1500;
        // A brief empty state can follow the final progress tick while
        // Spotify is still opening our next play. Keep its confirmation.
        if (expected && !item && nearEnd) return;
        const sameContext = context === priorContext;
        const advanced = !expected && (item ? (sameContext && occurrence(nextUp,item)) ||
          (item.provider === 'autoplay' && (nearEnd || sameContext)) : nearEnd);
        if (!arriving && !user && !advanced) { stop(); return; }
        clearTimeout(state.timeout);
        settle();
        const flight = expected;
        expected = null;
        heard = 0;
        since = null;
        remaining = Infinity;
        priorContext = context;
        if (user || arriving) {
          current = item;
          remember(item);
          if (!read()) return;
          if (user) {
            // If the listener added the exact next replay, Spotify has
            // already played it. Another playUri would get no songchange.
            if (history[cursor + 1]?.uri === item.uri) cursor++;
            pendingSteps = 0;
            emit('waiting', 'Your queue plays first');
          } else {
            const { pick, index } = flight;
            own = { ...pick, revisit:index < history.length, replayAt:index < cursor ? 0 : Infinity };
            cursor = index;
            if (!own.revisit) {
              history.push(pick);
              if (!preview.length) preview = plan();
            }
            if (pendingSteps) {
              const to = Math.max(0, Math.min(history.length - 1,cursor + pendingSteps));
              pendingSteps = 0;
              if (to !== cursor) return jump(to);
            }
            show();
          }
          progress();
        } else {
          // A native Next can advance into autoplay before we receive the
          // change. Replan using the song that was just heard as the seed.
          choose();
        }
      }
      state.step = direction => {
        if (!active()) return false;
        if (!available()) { stop(); return false; }
        if (expected) {
          // Coalesce rapid presses while Spotify is confirming a history move.
          const last = Math.max(history.length - 1, expected.index);
          pendingSteps = Math.max(-expected.index, Math.min(last - expected.index, pendingSteps + direction));
          return true;
        }
        if (!own || !occurrence(current,player.item()) || !read()) return false;
        if (direction < 0) {
          // A second press can beat the player's seek acknowledgement.
          const at = now();
          const restarting = own.restart != null && at - own.restart < 700;
          if (!cursor || (player.getProgress() > 3000 && !restarting)) {
            own.restart = at;
            own.replayAt = heard + (since == null ? 0 : at - since);
            remaining = Infinity;
            player.seek(0);
          } else jump(cursor - 1);
        } else if (manual.length) player.next();
        else {
          settle(cursor + 1 < history.length);
          choose();
        }
        return true;
      };
      // Only intercept keys the client actually delivers. Replacing MediaSession
      // handlers would lose Spotify's own callbacks when the set stops.
      const media = event => {
        const direction = event.key === 'MediaTrackPrevious' ? -1 : event.key === 'MediaTrackNext' ? 1 : 0;
        if (!direction || !state.step(direction)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      window.addEventListener?.('keydown', media, true);
      state.off.push(() => window.removeEventListener?.('keydown', media, true));
      const q = read();
      if (!q) return;
      if (nativeDJ(player.data())) { stop('Leave Spotify DJ before starting Tess DJ.'); return; }
      if (!available()) { stop('Play locally with repeat one off to start a set.'); return; }
      emit('loading', 'Choosing songs…');
      state.off.push(player.on('songchange', song), player.on('onplaypause', progress), player.on('onprogress', progress));
      state.off.push(queue.on(() => {
        // Queue events can precede songchange. Keep the old next-up identity
        // while Spotify is already reporting a different current occurrence.
        if (active() && !expected && occurrence(current,player.item())) {
          const first = manual[0];
          if (read() && own && first !== manual[0]) show();
        }
      }));
      if (initial) remember(initial);
      const station = /^spotify:(station|radio):/.test(priorContext);
      for (const item of q.nextUp) {
        if (!queued(item) && (station || item.provider === 'autoplay' || item.provider === 'radio'))
          add(candidate(item, station || item.provider === 'radio' ? 'radio' : 'related'));
      }
      for (const play of listening?.recent?.(1536) || []) {
        if (play.ms >= Math.min(30000, (play.durationMs || 180000)/2)) add(candidate(play,'listening'));
      }
      // A promising discovery can return even if Radio has moved on.
      for (const item of taste.rediscover()) add(candidate(item,item.source));
      // Radio is optional. Late answers can help later songs without
      // delaying the opener or restarting a stopped set.
      related(link, initial, active, add).catch(() => {});
      async function library() {
        for (let offset=0; active() && offset<5000; offset+=500) {
          const page = await link.library.getTracks({ offset, limit:500 });
          if (!active() || !Array.isArray(page?.items)) return;
          for (const item of page.items) {
            const row = candidate(item.track || item,'library');
            if (row) row.addedAt ??= item.addedAt;
            add(row);
          }
          if (page.items.length < 500) return;
        }
      }
      function begin() {
        if (!active() || ready) return;
        clearTimeout(state.timeout);
        ready = true;
        if (!available() || current?.uri !== player.item()?.uri) { stop(); return; }
        if (!read()) return;
        if (manual.length || queued(current)) {
          emit('waiting', 'Your queue plays first');
          progress();
        } else choose();
      }
      state.timeout = setTimeout(begin, 4000);
      library().then(begin, begin);
    }
    return { start, stop, next:() => run?.step(1), previous:() => run?.step(-1),
      view:() => run?.view(), active:() => !!run, dispose:stop };
  }
  window.TessDJ = { create, step:direction => control?.step(direction), view:() => control?.view() };
})();
