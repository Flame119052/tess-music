// One listener, one local ranking. No work on load. The caller supplies the
// account's store, a Web Storage adapter and a clock. Never fetch a seed.
(function () {
  'use strict';
  const DAY = 86400000, HOUR = DAY / 24;
  const half = (age, days) => Math.pow(0.5, Math.max(0, age) / (days * DAY));
  const when = v => typeof v === 'number' ? v : v ? Date.parse(v.isoString || v) : NaN;
  const weekend = d => d.getDay() % 6 === 0;
  const artistOf = x => x?.artists?.[0]?.name || x?.artist || (typeof x?.artists?.[0] === 'string' ? x.artists[0] : '');
  const isTrack = uri => typeof uri === 'string' && uri.startsWith('spotify:track:');
  function sameArtist(a, b) {
    if (!a || !b) return false;
    const artist = x => typeof x === 'string' ? x : x?.name;
    if (artistOf(a) === artistOf(b)) return true;
    const others = x => Array.isArray(x.artists) ? x.artists : [artistOf(x)];
    if (a.artists?.length > 1 || b.artists?.length > 1)
      return others(a).some(x => artist(x) && others(b).some(y => artist(x) === artist(y)));
    return false;
  }
  const valid = s => typeof s === 'string' && s.length > 0;
  const descending = (a, b) => b.score - a.score;
  const clamp = x => Math.min(1, Math.max(0, x));

  // A small online multinomial model over the most recent choices. Replay
  // a bounded tail so erase, restarts and account switches all give the same
  // answer without keeping a second copy of listening history. Fit songs and
  // contexts separately: a 12-song album is one decision to open that album.
  function predict(sequence, date, now) {
    const n = sequence.length;
    const ids = new Map(), weights = new Map(), result = new Map();
    if (n < 24) return result;
    for (let i = n - 1; i >= 0 && ids.size < 48; i--) {
      const uri = sequence[i].uri;
      if (!ids.has(uri)) ids.set(uri, ids.size);
    }
    const size = ids.size;
    if (size < 2) return result;
    const features = d => [0, 1 + d.getHours(), weekend(d) ? 25 : 26];
    const vector = key => {
      if (!weights.has(key)) weights.set(key, new Float64Array(size));
      return weights.get(key);
    };
    const logits = new Float64Array(size);
    let previous, end = -Infinity;
    for (let i = Math.max(0, n - 384); i < n; i++) {
      const event = sequence[i], id = ids.get(event.uri);
      if (id === undefined) { previous = null; continue; }
      const inputs = features(event.date);
      if (previous && event.at - end < 40 * 60000) inputs.push(previous);
      // A single gradient per choice updates all active features. This
      // loop can run 36,864 times on the first request after a new play.
      const bias = vector(inputs[0]), hour = vector(inputs[1]), day = vector(inputs[2]);
      const prior = inputs.length > 3 && vector(inputs[3]);
      let sum = 0;
      for (let j = 0; j < size; j++) {
        const v = bias[j] + hour[j] + day[j] + (prior ? prior[j] : 0);
        sum += logits[j] = Math.exp(v);
      }
      const rate = (event.skip ? -0.07 : 0.13) * half(now - event.at, 14);
      for (let j = 0; j < size; j++) {
        const step = rate * (+(j === id) - logits[j] / sum);
        bias[j] = 0.995 * bias[j] + step;
        hour[j] = 0.995 * hour[j] + step;
        day[j] = 0.995 * day[j] + step;
        if (prior) prior[j] = 0.995 * prior[j] + step;
      }
      previous = event.uri;
      end = event.end;
    }
    const inputs = features(date);
    if (previous && now - end < 40 * 60000) inputs.push(previous);
    const vectors = inputs.map(vector);
    const confidence = Math.min(1, n / 80);
    for (const [uri, id] of ids)
      result.set(uri, confidence * vectors.reduce((sum, w) => sum + w[id], 0));
    return result;
  }

  function learn(plays, events, now, useModel) {
    const rows = new Map(), pairs = new Map(), date = new Date(now);
    const hour = date.getHours();
    const tracks = [], contexts = [];
    let last, context, end = -Infinity;
    function stats(uri) {
      let r = rows.get(uri);
      if (!r) {
        r = { heard: 0, habit: 0, days: 0, short: 0, skipped: -Infinity, recent: 0,
          last: -Infinity, today: 0, save: 0, queue: 0, full: 0 };
        rows.set(uri, r);
      }
      return r;
    }
    function pair(from, to, w) {
      if (!from || !to || from === to) return;
      if (!pairs.has(from)) pairs.set(from, new Map());
      const m = pairs.get(from);
      m.set(to, (m.get(to) || 0) + w);
    }
    for (let i = 0; i < plays.length; i++) {
      const p = plays[i];
      if (!isTrack(p.uri) || p.at > now || !(p.ms > 0)) { last = context = null; continue; }
      const age = now - p.at;
      if (age > 90 * DAY) continue;
      const to = p.end ?? p.at + p.ms;
      const next = plays[i + 1];
      // A tiny last span can be a pause, losing Connect, or quitting the
      // app. Only infer a skip if a different song immediately followed.
      const skip = p.ms < Math.min(25000, (p.durationMs || 180000) / 3) &&
        next && next.uri !== p.uri && next.at <= now && next.at >= to && next.at - to < 15000;
      const fraction = clamp(p.ms / (p.durationMs || 180000));
      const weight = half(age, 14);
      const value = skip ? 0 : weight * (0.6 * fraction + 0.4 * clamp(p.ms / 150000));
      const then = new Date(p.at);
      const diff = Math.abs(hour - then.getHours());
      const sameHour = Math.min(diff, 24 - diff) <= 1;
      const sameDays = weekend(then) === weekend(date);
      const queued = p.context === 'spotify:queue';
      const source = queued ? null : p.context;
      if (useModel && (skip || fraction >= 0.25)) {
        const sample = { at:p.at, end:to, date:then, uri:p.uri, skip };
        tracks.push(sample);
        if (source && (source !== contexts.at(-1)?.uri || p.at - end >= 40 * 60000))
          contexts.push({ ...sample, uri:source });
      }
      function credit(uri) {
        if (!uri) return;
        const r = stats(uri);
        if (skip) {
          r.short += half(age, 5);
          r.skipped = Math.max(r.skipped, to);
        } else {
          r.heard += value;
          if (sameHour) r.habit += value;
          if (sameDays) r.days += value;
          if (p.durationMs && fraction >= 0.85) r.full += weight;
          r.recent += value * half(age, 2);
          if (fraction >= 0.5 || p.ms >= 30000) {
            r.last = to;
            if (age < DAY) r.today++;
          }
        }
      }
      credit(p.uri);
      if (p.artist) rows.get(p.uri).artist = p.artist;
      if (source !== p.uri) credit(source);
      if (p.album !== source && p.album !== p.uri) credit(p.album);
      if (queued && !p.automatic) stats(p.uri).queue += weight;
      if (p.at - end < 40 * 60000 && value > 0) {
        pair(last, p.uri, value);
        pair(context, source, value);
      }
      if (!skip && fraction >= 0.25) { last = p.uri; context = source; end = to; }
    }
    const skips = [];
    for (const e of events) {
      const age = now - e.at;
      if (age < 0 || age > 90 * DAY) continue;
      const r = stats(e.uri);
      if (e.type === 'skip') {
        if (Math.abs(e.at - r.skipped) > 15000) r.short += half(age, 5);
        r.skipped = Math.max(r.skipped, e.at);
        if (age < 40 * 60000) skips.push(e);
      } else if (e.type === 'save') r.save = half(age, 21);
      else if (e.type === 'unsave') r.save = 0;
      else if (e.type === 'queue') r.queue += half(age, 7);
      else if (e.type === 'finish') skips.length = 0;
    }
    if (now - end >= 40 * 60000) last = context = null;
    const predictions = predict(contexts, date, now);
    for (const [uri, value] of predict(tracks, date, now)) predictions.set(uri, value);
    return { rows, pairs, last, context, skips, now, predictions };
  }

  // The last two songs may both be resting. Their artists still tell
  // us something useful about the transition, even without audio data.
  function artistPairs(model) {
    const artists = new Map();
    for (const [uri,next] of model.pairs) {
      const from = model.rows.get(uri)?.artist;
      if (!from) continue;
      for (const [to,weight] of next) {
        const name = model.rows.get(to)?.artist;
        if (!name || name === from) continue;
        if (!artists.has(from)) artists.set(from,new Map());
        const pairs = artists.get(from);
        pairs.set(name,(pairs.get(name) || 0) + weight);
      }
    }
    return artists;
  }

  function score(item, model, prior = false) {
    const { rows, now, pairs, last, context } = model;
    const r = rows.get(item.uri);
    const played = when(item.lastPlayedAt), added = when(item.addedAt);
    const age = now - played, sinceAdded = now - added;
    const saved = item.saved || item.source === 'library';
    let score = 0, reason;
    if (age >= 0) {
      score += 14 * Math.exp(-age / (7 * DAY));
      if (age < 7 * DAY) reason = 'Played in the last week';
    }
    if (sinceAdded >= 0 && sinceAdded < 14 * DAY) {
      score += sinceAdded < 3 * DAY ? 7 : 3;
      if (saved) reason = 'Recently saved';
    }
    if (item.pinned) { score += 9; reason = 'Pinned in your library'; }
    if (!prior) {
      if (saved) score += 4;
      if (item.source === 'recent') score += 7;
      if (item.shelfIndex >= 0 && item.shelfIndex != null) score += 7 / (1 + item.shelfIndex / 5);
      if (item.position >= 0 && item.position != null) score += 3 / (1 + item.position / 8);
    }
    if (r && r.points == null) {
      const follow = pairs.get(last)?.get(item.uri) || pairs.get(context)?.get(item.uri) || 0;
      r.points = 9 * Math.log1p(r.heard) + 10 * Math.log1p(r.recent) +
        12 * Math.log1p(r.habit) + 5 * Math.log1p(r.days) + 22 * Math.log1p(follow) +
        12 * r.save + 7 * Math.min(2, r.queue) - 24 * Math.log1p(r.short);
      // A log-odds step carries the weight of a strong follow-on pair.
      // Keep direct choices and fatigue outside of the learned adjustment.
      const prediction = model.predictions.get(item.uri);
      if (prediction !== undefined) r.points += 22 * Math.max(-3, Math.min(3, prediction));
      if (isTrack(item.uri)) {
        if (now - r.last < 40 * 60000) r.points -= 24;
        if (r.today >= 3) r.points -= 25 * (r.today - 2);
        if (now - r.skipped < DAY) r.points -= 60;
      }
      if (follow >= 0.5) r.reason = 'You’ve played this next';
      else if (r.habit >= 1.3) r.reason = 'You listen around this hour';
      else if (r.days >= 1.5 && r.days > 0.8 * r.heard) r.reason = weekend(new Date(now)) ? 'A weekend listen' : 'A weekday listen';
      else if (r.heard > 1.1) r.reason = 'You keep coming back to this';
      else if (r.full >= 0.5) r.reason = 'You played most of this';
      else if (r.queue >= 0.4) r.reason = 'You queued this';
      else if (r.save > 0) r.reason = 'You saved this';
      else if (r.last > now - 7 * DAY) r.reason = 'Played in the last week';
    }
    if (r) {
      score += r.points;
      if (r.reason) reason = r.reason;
    }
    if (!prior && !reason) {
      reason = saved ? 'From your library' : item.source === 'recent' ? 'Recently played'
        : item.source === 'radio' ? 'From Spotify Radio' : item.source === 'related' ? 'Related on Spotify'
        : item.source === 'listening' ? 'You played this before' : item.source ? 'From Spotify Home' : 'From Spotify';
    }
    return { item, score, reason };
  }

  // Discovery lives beside the account's existing feedback. A future
  // listen needs a playable ID even after the Radio queue has changed.
  function outcome(previous, e, saved) {
    const { name, cover, year, tempo, energy, source } = e.discovery;
    const share = clamp(e.heard / (e.duration || 180000));
    const early = e.type === 'skip';
    return {
      uri:e.uri, artist:e.artist, genre:e.genre || previous?.genre, album:e.album || previous?.album,
      name:name || previous?.name, year:year || previous?.year, tempo:tempo || previous?.tempo,
      energy:energy ?? previous?.energy,
      source:previous?.source || source,
      cover:/^(spotify:image:|https:\/\/i\.scdn\.co\/)/.test(cover) ? cover : previous?.cover,
      at:e.at, share, early, saved, replayed:!!e.replayed,
      // Navigating back and listening again is one trial with a stronger
      // signal. Only scheduled returns count toward the two-return limit.
      plays:(previous?.plays || 0) + (previous && e.replayed ? 0 : 1),
      value:early ? -1 + 0.6 * clamp(e.heard / 25000) : 2 * share - 1,
    };
  }
  function due(row, time) {
    const age = time - row.at;
    if (row.early || row.plays >= 3 || age > 7 * DAY) return false;
    const strong = row.saved || row.replayed || row.share >= 0.8;
    if (!strong && row.share < 0.55) return false;
    return age >= (row.plays > 1 ? 3 : strong ? 1 : 2) * DAY;
  }
  function discoveryFit(trials, time) {
    const period = at => Math.floor(new Date(at).getHours() / 6);
    const bucket = period(time);
    const evidence = new Map();
    function features(x, at) {
      const keys = ['artist:' + x.artist];
      if (x.genre) keys.push('genre:' + x.genre, 'genre:' + x.genre + '/' + at);
      if (x.year) keys.push('decade:' + Math.floor(x.year / 10));
      return keys;
    }
    for (const row of trials.values()) {
      if (time < row.at || time - row.at > 30 * DAY) continue;
      const at = period(row.at);
      const weight = half(time - row.at,10);
      const value = !row.early && (row.saved || row.replayed) ? 1 : row.value;
      for (const key of ['all','time:' + at,...features(row,at)]) {
        const r = evidence.get(key) || { sum:0, n:0 };
        r.sum += weight * value;
        r.n += weight;
        evidence.set(key,r);
      }
    }
    // A little prior weight keeps a single skip from eliminating a genre.
    const mean = key => {
      const r = evidence.get(key);
      return r ? r.sum / (2 + r.n) : 0;
    };
    return {
      cautious:mean('all') + mean('time:' + bucket) < -0.5,
      score:x => features(x,bucket).reduce((s,key) => s + (key.startsWith('artist:') ? 28 : 14) * mean(key),0),
    };
  }

  function create({ listening, storage, now = Date.now, account = '', useModel = true } = {}) {
    const key = 'tess:taste:1:' + account;
    let hides = new Map(), members = new Set(), events = [], model, closed;
    const why = new Map(), sidebar = new Map(), trials = new Map();
    function load() {
      try {
        const data = JSON.parse(storage?.getItem(key) || '{}');
        if (Array.isArray(data.trials)) for (const row of data.trials.slice(-96)) {
          if (/^spotify:track:[A-Za-z0-9]+$/.test(row?.uri) && valid(row.artist) &&
              Number.isFinite(row.value) && Number.isFinite(row.at)) trials.set(row.uri,row);
        }
        if (Array.isArray(data.hides)) hides = new Map(data.hides.filter(x => valid(x?.[0]) && Array.isArray(x[1])));
        if (Array.isArray(data.events)) events = data.events.filter(e => valid(e?.uri) && Number.isFinite(e.at)).slice(-400);
      } catch {}
      members = new Set([...hides.values()].flat());
    }
    function save(retry = false) {
      if (!storage) return;
      let text;
      try { text = JSON.stringify({ hides: [...hides], events, trials:[...trials.values()] }); } catch { return; }
      try { storage.setItem(key, text); } catch {
        if (!retry) return;
        // One synchronous retry finishes a bulk event after a transient failure. Persistent
        // denial or quota keeps the prior snapshot untouched; no truncated fallback is written.
        try { storage.setItem(key, text); } catch {}
      }
    }
    function syncHides() {
      members = new Set([...hides.values()].flat());
      why.clear();
    }
    function hide(key, uris = []) {
      if (closed || !valid(key)) return;
      hides.set(key, uris.filter(valid).slice(0, 100));
      syncHides();
      save();
    }
    function unhide(key) {
      if (closed || !hides.delete(key)) return;
      syncHides();
      save();
    }
    function hidden(item) {
      if (!item || !valid(item.uri)) return true;
      if (!hides.size) return false;
      return hides.has(item.uri) || hides.has(item.kind) || (!item.kind && hides.has(item.uri.split(':')[1])) ||
        hides.has(item.source) || hides.has(item.shelf) || hides.has(item.album) ||
        (members.has(item.uri) && item.source !== 'dj');
    }
    function record(e) {
      if (closed || !valid(e?.uri)) return false;
      if (e.type === 'hide') {
        hides.set(e.uri, []);
        syncHides();
        return true;
      }
      if (e.type === 'unhide') {
        if (!hides.delete(e.uri)) return false;
        syncHides();
        return true;
      }
      if (!['save', 'unsave', 'queue', 'skip', 'finish'].includes(e.type)) return false;
      const at = Number.isFinite(e.at) ? e.at : now();
      const prior = trials.get(e.uri);
      if (prior && (e.type === 'save' || e.type === 'unsave')) prior.saved = e.type === 'save';
      if (e.discovery && Number.isFinite(e.heard) && valid(e.artist)) {
        const lastSave = events.findLast(x => x.uri === e.uri && (x.type === 'save' || x.type === 'unsave'));
        const trial = outcome(prior,{ ...e, at },lastSave ? lastSave.type === 'save' : !!(prior?.saved || e.discovery.saved));
        trials.delete(e.uri);
        trials.set(e.uri,trial);
        if (trials.size > 96) trials.delete(trials.keys().next().value);
      }
      events.push({ type: e.type, uri: e.uri, at,
        artist: e.artist, genre: e.genre, album: e.album });
      if (events.length > 400) events.shift();
      model = null;
      return true;
    }
    function feedback(e) {
      if (record(e)) save();
    }
    // A bulk library operation changes many URIs in one go. Record each event in order exactly
    // as feedback() would (trials, timestamps and the 400 cap), then write the stored state once.
    function feedbackMany(list) {
      if (closed || !Array.isArray(list)) return;
      let changed = false;
      for (const e of list) {
        try { if (record(e)) changed = true; } catch {}
      }
      if (changed) save(true);
    }
    // Hides are choices, not history: clearing what was heard must not bring back what the listener sent away.
    function erase() {
      if (closed) return;
      events = [];
      trials.clear();
      model = null;
      sidebar.clear();
      why.clear();
      if (hides.size) save();
      else try { storage?.removeItem(key); } catch {}
    }
    load();
    const off = listening?.subscribe?.(({ type }) => {
      if (type === 'erase') erase();
      else if (type !== 'progress') model = null;
    });
    function snapshot() {
      const time = now();
      if (!model || time < model.now || time - model.now >= 60000 ||
          new Date(time).getHours() !== new Date(model.now).getHours()) {
        model = learn(listening?.recent?.(1536) || [], events, time, useModel);
      }
      return model;
    }
    function explain(rows) {
      for (const { item, reason } of rows) why.set(item.uri, reason);
      while (why.size > 4096) why.delete(why.keys().next().value);
      return rows;
    }
    function order(items, options = {}) {
      if (closed || !Array.isArray(items)) return [];
      const { surface = 'home', limit = surface === 'dial' ? 12 : items.length } = options;
      if (!(limit > 0)) return [];
      const side = surface === 'sidebar';
      const list = items.filter(item => !hidden(item));
      if (surface === 'dial' && window.TessDialPick) {
        const m = snapshot();
        const ring = window.TessDialPick.pickDialItems(list, {
          now: m.now, currentUri: options.currentUri, slots: limit, dialHistory: options.dialHistory,
          personalize: item => score(item, m, true),
        });
        return explain(ring.map(item => ({ item, score: item.score, reason: item.reason })));
      }
      // While open, freeze existing positions even across Spotify refreshes
      // that return new objects or a different input order. Append newcomers.
      const locked = [], fresh = [], seen = new Map();
      let m;
      for (const item of list) {
        if (seen.has(item.uri)) continue;
        seen.set(item.uri, item);
        if (!side || !sidebar.has(item.uri)) fresh.push(score(item, m ||= snapshot()));
      }
      fresh.sort(descending);
      if (side) {
        // Map insertion order is the frozen order. Stop after the visible picks instead of sorting the library.
        for (const [uri, old] of sidebar) {
          const item = seen.get(uri);
          if (item) locked.push({ item, score: old.score, reason: old.reason });
          if (locked.length >= limit) break;
        }
        for (const row of fresh) sidebar.set(row.item.uri, { score: row.score, reason: row.reason });
      }
      return explain(locked.concat(fresh).slice(0, limit));
    }
    function session({ seed, pool = [], mood, length = 12, offset = 0, landing,
      recent = [], avoided = [], replay } = {}) {
      if (closed || !Array.isArray(pool) || !(length > 0)) return [];
      const m = snapshot(), own = [], radio = [], returns = [];
      const explore = m.explore ||= discoveryFit(trials,m.now);
      const seedUri = typeof seed === 'string' ? seed : seed?.uri;
      const used = new Set([seedUri]), recordings = new Set();
      const skips = m.skips.slice(-2);
      const trail = recent.slice(-5);
      const artists = m.artists ||= artistPairs(m);
      const rest = new Set(avoided.map(artistOf));
      let prev = typeof seed === 'string' ? pool.find(t => t.uri === seed) : seed;
      for (const item of pool) {
        if (!isTrack(item?.uri) || used.has(item.uri) || hidden(item) || !artistOf(item)) continue;
        const r = m.rows.get(item.uri);
        if (r && (r.today >= 3 || m.now - r.skipped < DAY || m.now - r.last < 40 * 60000)) continue;
        if (skips.some(e => e.artist && e.artist === artistOf(item))) continue;
        const row = score(item, m);
        if (skips.length === 2 && skips.some(e => (e.genre && e.genre === item.genre) ||
          (e.album && e.album === item.album))) row.score -= 60;
        const trial = trials.get(item.uri);
        const discovery = item.source === 'radio' || item.source === 'related';
        // A successful first listen also enters the ordinary listening
        // pool. Route both copies through the same spacing rule.
        if (trial && m.now - trial.at <= 30 * DAY) {
          if (hidden(trial)) continue;
          if (due(trial,m.now) && (!r || m.now - r.last >= DAY)) {
            row.score += trial.saved || trial.replayed ? 18 : 8 * trial.share;
            row.reason = trial.saved ? 'A discovery you saved' : trial.replayed ? 'A discovery you replayed' : 'Another listen from Tess DJ';
            returns.push(row);
            continue;
          }
          if (discovery || m.now - trial.at < (trial.early ? 14 : 7) * DAY) continue;
        }
        // A skip rests the artist even after a good song breaks the skip
        // streak. A replay nudges the next few choices towards that sound.
        if (rest.has(artistOf(item))) row.score -= 48;
        if (replay && !skips.length) {
          if (artistOf(item) === artistOf(replay)) row.score += 14;
          if (item.genre && item.genre === replay.genre) row.score += 7;
        }
        if (discovery) {
          if (r?.heard) continue;
          row.score += explore.score(item);
        }
        (discovery ? radio : own).push(row);
      }
      own.sort(descending);
      radio.sort(descending);
      returns.sort(descending);
      // Without genres or eras, take the second skip as a request to
      // leave the current cluster of favourites for a different one.
      if (skips.length === 2 && own.length > 2 && !skips.some(e => e.genre)) {
        const pivot = Math.min(12, Math.floor(own.length / 2));
        for (let i = 0; i < pivot; i++) own[i].score -= 35;
        own.sort(descending);
      }
      const picks = [];
      const count = Math.min(100, Math.floor(length));
      const base = mood === 'calm' ? 0.25 : mood === 'upbeat' ? 0.65 : 0.42;
      const energyCost = (song, target) => Number.isFinite(song.energy) ? 26 * Math.abs(song.energy - target) : 0;
      function distance(a,b) {
        if (!a || !b) return 0;
        let cost = 0;
        if (Number.isFinite(a.energy) && Number.isFinite(b.energy)) cost += 14 * Math.abs(a.energy - b.energy);
        if (a.tempo && b.tempo) cost += Math.min(20, Math.abs(a.tempo - b.tempo) * 0.65);
        if (a.year && b.year) cost += Math.min(24, Math.abs(a.year - b.year) * 0.8);
        if (a.genre && b.genre && a.genre !== b.genre) cost += 14;
        return cost;
      }
      // Reserve a familiar ending near the low end of the arc, then
      // choose the penultimate song to connect the two sides of the gap.
      let close = landing && own.find(r => r.item.uri === landing)?.item;
      if (!close && count >= 5 && own.length >= count) {
        let best = -Infinity;
        for (const row of own.slice(1,13)) {
          const value = row.score - energyCost(row.item,base);
          if (value > best) { best = value; close = row.item; }
        }
      }
      for (let i = 0; i < count; i++) {
        const slot = i + offset;
        const land = i === count - 1;
        const target = base + Math.sin(Math.PI * slot / Math.max(1, count + offset - 1)) * 0.28;
        const follows = m.pairs.get(prev?.uri || seedUri || m.last);
        const related = (!skips.length || i) && artists.get(artistOf(prev));
        function choose(list) {
          let best, max = -Infinity, tried = 0;
          for (const row of list) {
            const x = row.item;
            if (used.has(x.uri) || recordings.has(x.recording) || sameArtist(x,prev)) continue;
            const returningArtist = trail.some(t => sameArtist(x,t));
            if (list !== own && (returningArtist || rest.has(artistOf(x)) || distance(prev,x) >= 24)) continue;
            // Keep a deep library cheap. Look beyond a run of ineligible
            // artists, but smooth only among the strongest viable songs.
            if (++tried > 128) break;
            let fit = row.score + 16 * Math.log1p(follows?.get(x.uri) || 0);
            if (related) fit += Math.min(12, 8 * Math.log1p(related.get(artistOf(x)) || 0));
            // After two skips, matching the rejected song is a poor guide.
            if (skips.length < 2 || i) fit -= distance(prev,x);
            fit -= energyCost(x,target);
            if (returningArtist) fit -= 22;
            if (x.album && trail.some(t => t.album === x.album)) fit -= 8;
            if (i === count - 2 && close) fit -= distance(x,close);
            if (land || !slot) fit += (m.rows.get(x.uri)?.heard || x.saved) ? 8 : 0;
            if (close && x.uri === close.uri) fit += land ? 50 : -50;
            if (close && i === count - 2 && sameArtist(close,x)) fit -= 20;
            if (fit > max) { best = row; max = fit; }
          }
          return best;
        }
        const retry = slot % 12 === 6;
        const surprise = slot % 12 === 3 || (slot % 12 === 8 && !explore.cautious);
        const discovery = !land && !skips.length && (retry || surprise) && choose(retry ? returns : radio);
        // A discovery needs a familiar song to come back to.
        const best = discovery && own.some(r => !used.has(r.item.uri) && !recordings.has(r.item.recording) &&
          !sameArtist(r.item,discovery.item))
          ? discovery : choose(own);
        if (!best) break;
        used.add(best.item.uri);
        if (best.item.recording) recordings.add(best.item.recording);
        const reason = best === discovery ? best.reason : follows?.get(best.item.uri) >= 0.5 ? 'You’ve played this next' :
          replay && !skips.length && artistOf(best.item) === artistOf(replay) ? 'More from an artist you replayed' :
          related && related.get(artistOf(best.item)) >= 0.5 ? 'You’ve played these artists together' : best.reason;
        picks.push({ uri: best.item.uri, reason, ...(best === discovery && { discovery:true }) });
        why.set(best.item.uri, reason);
        prev = best.item;
        trail.push(prev);
        if (trail.length > 5) trail.shift();
      }
      return picks;
    }
    return {
      rediscover() {
        const time = now();
        return closed ? [] : [...trials.values()].filter(row => due(row,time)).map(row => ({ ...row }));
      },
      order, session, feedback, feedbackMany, hide, unhide, hidden, hides: () => [...hides.keys()],
      explain: uri => why.get(uri) || '', refreshSidebar: () => sidebar.clear(), erase,
      dispose() { closed = true; off?.(); model = null; sidebar.clear(); why.clear(); },
    };
  }

  // One shared instance per signed-in account. Before identity arrives the
  // fallback is in memory only. There is no shared anonymous history on disk.
  let current, bound;
  function active() {
    const pair = window.__tessListening;
    if (!current || bound !== pair) {
      current?.dispose();
      bound = pair;
      let storage;
      if (pair?.account) { try { storage = window.localStorage; } catch {} }
      current = create({ listening: pair?.store, storage, account: pair?.account });
    }
    return current;
  }
  window.TessTaste?.dispose?.();
  const api = { create, dispose() { current?.dispose(); current = bound = null; } };
  for (const name of ['order', 'session', 'rediscover', 'feedback', 'feedbackMany', 'hide', 'unhide', 'hidden', 'hides', 'explain', 'erase', 'refreshSidebar'])
    api[name] = (...args) => active()[name](...args);
  window.TessTaste = api;
})();
