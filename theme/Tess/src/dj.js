// The set stays here. Sending individual plays leaves no Tess queue entries
// to move, identify or remove when the listener adds a song or stops the DJ.
(function () {
  'use strict';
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
    const release = item.release?.isoString || item.album?.releaseDate?.isoString;
    const year = item.year || (typeof release === 'string' && Number(release.slice(0,4)));
    return {
      uri:item.uri, artist, source, saved:source === 'library', addedAt:item.addedAt,
      artists:Array.isArray(item.artists) ? item.artists : undefined,
      album:item.album?.uri || item.metadata?.album_uri || (typeof item.album === 'string' ? item.album : ''),
      year, tempo:item.tempo, energy:item.energy, genre:item.genre || item.genres?.[0],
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
    const emit = (status, reason, uri) => change({ status, reason, uri });
    function stop(message = '') {
      if (!run) return;
      const previous = run;
      run = null;
      clearTimeout(previous.timeout);
      for (const off of previous.off) off?.();
      emit('idle', message);
    }
    function start(mood) {
      if (run) return;
      const initial = player.item();
      const state = run = { off:[], timeout:null };
      const active = () => run === state;
      const pool = new Map(), played = new Set();
      let current = initial, expected, own, nextUp, landing, manual = [], count = 0, ready = false;
      let heard = 0, since, remaining = Infinity, priorContext = player.contextUri();
      const available = () => {
        const data = player.data();
        return !data?.isRemote && !data?.isControlling && data?.isPlayingLocally !== false &&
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
        if (!old || item.saved || (item.source === 'listening' && !old.saved)) pool.set(item.uri, item);
      }
      function settle() {
        if (!own) return;
        const at = now();
        if (since != null) heard += Math.max(0, at - since);
        const row = pool.get(own.uri);
        const live = listening?.current?.();
        if (live?.uri === own.uri) heard = live.ms;
        const skip = heard < Math.min(25000, (own.duration || 180000)/3) && remaining > 1000;
        taste.feedback({ type:skip ? 'skip' : 'finish', uri:own.uri, artist:row.artist,
          genre:row.genre, album:row.album, at });
        own = null;
      }
      function choose() {
        if (!active() || expected || !ready) return;
        if (!available()) { stop(); return; }
        if (!read()) return;
        if (manual.length) {
          emit('waiting', 'Your queue plays first');
          return;
        }
        if (count >= 12) { stop('Set finished'); return; }
        const seed = current && (pool.get(current.uri) || candidate(current, 'current') || { uri:current.uri, artist:artistName(current) });
        const items = [...pool.values()].filter(item => !played.has(item.uri));
        const plan = taste.session({ seed, pool:items, mood, length:12-count, offset:count, landing });
        const pick = plan[0];
        if (!landing && plan.length === 12) landing = plan.at(-1).uri;
        if (!pick) {
          stop(count ? 'Set finished' : 'Save or play a few songs to start a set.');
          return;
        }
        expected = pick;
        emit('starting', 'Starting Tess DJ…');
        state.timeout = setTimeout(() => { if (active() && expected) stop('Spotify didn’t start the song. Try again.'); }, 8000);
        player.playUri(pick.uri).then(ok => {
          if (active() && expected === pick && !ok) stop('Spotify couldn’t play this song.');
        });
      }
      // Progress belongs to the active occurrence. A seek is not heard time.
      // Let Spotify finish first, even on a delayed or background progress tick.
      function progress() {
        if (!active() || expected) return;
        if (!available() || player.getRepeat() === 2) { stop(); return; }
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
        if (!available() || spotifyDJ(context) || player.data()?.context?.metadata?.lexicon_set_type === 'your_dj' || item?.type === 'ad') { stop(); return; }
        if (occurrence(current,item) && !expected) return;
        if (!ready) {
          if (queued(item) || manual.some(x => occurrence(x,item))) {
            current = item;
            played.add(item.uri);
            read();
          } else stop();
          return;
        }
        if (expected && occurrence(current,item)) return;
        const arriving = expected && expected.uri === item?.uri;
        const user = queued(item) || manual.some(x => occurrence(x,item));
        // A new album, a search result or another player means the listener
        // took over. Only follow a known Spotify transition in this context.
        const nearEnd = remaining - (since == null ? 0 : now() - since) <= 1500;
        const advanced = !expected && ((item && ((context === priorContext && occurrence(nextUp,item)) ||
          item.provider === 'autoplay')) || (!item && nearEnd));
        if (!arriving && !user && !advanced) { stop(); return; }
        clearTimeout(state.timeout);
        settle();
        const pick = expected;
        expected = null;
        heard = 0;
        since = null;
        remaining = Infinity;
        priorContext = context;
        if (user || arriving) {
          current = item;
          played.add(item.uri);
          if (user) emit('waiting', 'Your queue plays first');
          else {
            own = pick;
            count++;
            emit('playing', pick.reason, pick.uri);
          }
          if (read()) progress();
        } else {
          // A native Next can advance into autoplay before we receive the
          // change. Replan using the song that was just heard as the seed.
          choose();
        }
      }
      state.next = () => {
        if (!active() || !own || expected || !read()) return;
        if (manual.length) { player.next(); return; }
        settle();
        choose();
      };
      const q = read();
      if (!q) return;
      if (!available() || player.getRepeat() === 2) { stop('Play locally with repeat one off to start a set.'); return; }
      emit('loading', 'Choosing songs…');
      state.off.push(player.on('songchange', song), player.on('onplaypause', progress), player.on('onprogress', progress));
      state.off.push(queue.on(() => {
        // Queue events can precede songchange. Keep the old next-up identity
        // while Spotify is already reporting a different current occurrence.
        if (active() && !expected && occurrence(current,player.item())) read();
      }));
      if (initial) played.add(initial.uri);
      const station = /^spotify:(station|radio):/.test(priorContext);
      for (const item of q.nextUp) {
        if (!queued(item) && (station || item.provider === 'autoplay' || item.provider === 'radio'))
          add(candidate(item, station || item.provider === 'radio' ? 'radio' : 'related'));
      }
      for (const play of listening?.recent?.(1536) || []) {
        if (play.ms >= Math.min(30000, (play.durationMs || 180000)/2)) add(candidate(play,'listening'));
      }
      // Radio is optional. Late answers can help later songs without
      // delaying the opener or restarting a stopped set.
      related(link, initial, active, add).catch(() => {});
      async function library() {
        for (let offset=0; active() && offset<5000; offset+=500) {
          const page = await link.library.getTracks({ offset, limit:500 });
          if (!active() || !Array.isArray(page?.items)) return;
          for (const item of page.items) add(candidate(item.track || item,'library'));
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
    return { start, stop, next:() => run?.next?.(), active:() => !!run, dispose:stop };
  }
  window.TessDJ = { create };
})();
