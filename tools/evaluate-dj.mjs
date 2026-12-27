// Fixed synthetic listeners. Pass a saved copy of taste.js to run exactly
// this exercise on an earlier picker. No Spotify, network or user data.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const window = {};
const source = process.argv[2] || new URL('../theme/Tess/src/taste.js',import.meta.url);
Function('window',readFileSync(source,'utf8'))(window);

function exercise(metadata) {
  let total = 0, pairs = 0, repeats = 0, returns = 0, skips = 0, discoveries = 0;
  let bpm = 0, jump = 0, years = 0, genres = 0, edge = 0, middle = 0;
  for (let listener=1; listener<=80; listener++) {
    let seed = listener;
    const random = () => (seed = Math.imul(1664525,seed) + 1013904223 >>> 0) / 4294967296;
    let now = Date.UTC(2026,8,21,12);
    const brain = window.TessTaste.create({ now:() => now });
    // Saved in small batches by artist. Neighbours in the library can
    // be from different eras. Several songs share a discovery artist.
    const pool = [];
    for (let a=0; a<40; a++) {
      const genre = Math.floor(random()*4);
      const year = 1985 + Math.floor(random()*40);
      for (let j=0; j<5; j++) {
        const energy = 0.1 + random()*0.85;
        pool.push({ uri:'spotify:track:' + pool.length, artist:'Artist ' + a,
          album:'spotify:album:' + a, saved:a<32, source:a<32 ? 'library':'related',
          ...(metadata && { energy, tempo:Math.round(70 + 65*energy + random()*24), year, genre:'Genre ' + genre }) });
      }
    }
    // A listener has tired of some artists for this session. Reveal that
    // preference only after the song starts. Both pickers get identical
    // potential outcomes for each song, including occasional one-off skips.
    const tired = new Set(pool.filter((_,i) => i%5 === 0 && random()<0.25).map(x => x.artist));
    const pass = new Set(pool.filter(x => tired.has(x.artist) || random()<0.05));
    const history = [], heard = new Set(), skipped = [];
    let landing;
    for (let i=0; i<36; i++) {
      const offset = i%12;
      if (!offset) landing = null;
      const prev = history.at(-1);
      const plan = brain.session({ seed:prev, pool:pool.filter(x => !heard.has(x.uri)), offset,
        length:12-offset, landing, recent:history.slice(-5), avoided:skipped.slice(-12) });
      if (!offset) landing = plan.at(-1)?.uri;
      const song = pool.find(x => x.uri === plan[0]?.uri);
      assert.ok(song,'three full sets');
      total++;
      repeats += +heard.has(song.uri);
      discoveries += +!song.saved;
      if (prev) {
        pairs++;
        returns += +history.slice(-5).some(x => x.artist === song.artist);
        if (metadata) {
          bpm += Math.abs(song.tempo - prev.tempo);
          jump += Math.abs(song.energy - prev.energy);
          years += Math.abs(song.year - prev.year);
          genres += +(song.genre !== prev.genre);
        }
      }
      if (metadata && [0,1,10,11].includes(offset)) edge += song.energy;
      if (metadata && [4,5,6,7].includes(offset)) middle += song.energy;
      const skip = pass.has(song);
      if (skip) { skips++; skipped.push(song); }
      now += skip ? 5000 : 180000;
      brain.feedback({ ...song, type:skip ? 'skip':'finish', at:now, heard:skip ? 5000 : 180000,
        duration:180000, discovery:plan[0].discovery ? song : undefined });
      history.push(song);
      heard.add(song.uri);
    }
  }
  const mean = x => +(x/pairs).toFixed(3);
  return { total, repeats, returns, skips, discoveries, ...(metadata && {
    bpm:mean(bpm), energy:mean(jump), years:mean(years), genreChanges:genres,
    edge:+(3*edge/total).toFixed(3), middle:+(3*middle/total).toFixed(3),
  }) };
}
for (const metadata of [false,true]) console.log(metadata ? 'With metadata' : 'Artist + album',exercise(metadata));

// Ten daily restarts with a changing Radio shelf. The old picker can
// already replay discoveries through listening history and Liked Songs.
// Keep those routes open in both runs. Count a second listen only if the
// listener actually stays for at least 70% on another day.
function discoveryTrial(metadata) {
  let tries = 0, hits = 0, early = 0, repeats = 0, saves = 0, failedReturns = 0;
  for (let listener=1; listener<=40; listener++) {
    let seed = 9842 + listener;
    const random = () => (seed = Math.imul(1664525,seed) + 1013904223 >>> 0) / 4294967296;
    const tracks = new Map(), plays = [], first = new Map(), repeated = new Set();
    const library = Array.from({ length:36 }, (_,i) => ({
      uri:'spotify:track:l'+i, artist:'Library '+i, saved:true, source:'library',
    }));
    const artists = Array.from({ length:12 }, (_,i) => ({
      artist:'Guest '+i, genre:'Style '+i%4, year:1980 + (i%3)*10, affinity:random(),
    }));
    const data = new Map();
    const storage = { getItem:k => data.get(k), setItem:(k,v) => data.set(k,v) };
    for (let day=0; day<10; day++) {
      const morning = day%2 === 0;
      let now = new Date(2026,8,1+day,morning ? 8 : 20).getTime();
      const brain = window.TessTaste.create({ storage, account:'generated', now:() => now,
        listening:{ recent:() => plays } });
      const pool = new Map(library.map(x => [x.uri,x]));
      for (const p of plays) if (p.ms >= 30000 && !pool.has(p.uri))
        pool.set(p.uri,{uri:p.uri, artist:p.artist, source:'listening'});
      for (const row of brain.rediscover?.() || []) if (!pool.has(row.uri)) pool.set(row.uri,row);
      // The draw is fixed before each set and independent of either
      // picker's decisions. Every candidate has its own potential outcome.
      for (let j=0; j<12; j++) {
        const a = artists[(j+day*5)%12];
        const uri = 'spotify:track:d'+day+'a'+j;
        const x = { uri, artist:a.artist, source:j<3?'radio':'related',
          ...(metadata && {genre:a.genre, year:a.year}) };
        pool.set(uri,x);
        const likedStyle = a.genre === 'Style '+((listener + (morning?1:0))%4);
        const likedEra = a.year === 1980 + listener%3*10;
        const chance = 0.06 + 0.57*a.affinity + 0.27*likedStyle + 0.1*likedEra;
        const like = random() < chance;
        tracks.set(uri,{ like, ms:like ? 165000 : random()<0.75 ? 3000 + Math.floor(random()*17000) : 63000,
          save:like && random()<0.25, again:random() < (like ? 0.85 : 0.12) });
      }
      const history = [], avoided = [];
      let landing;
      for (let offset=0; offset<12; offset++) {
        const plan = brain.session({pool:[...pool.values()], offset, length:12-offset,
          seed:history.at(-1), recent:history.slice(-5), avoided, landing});
        if (!offset) landing = plan.at(-1)?.uri;
        const song = pool.get(plan[0]?.uri);
        assert.ok(song);
        const outcome = tracks.get(song.uri);
        const returning = first.has(song.uri);
        const ms = !outcome ? 180000 : !returning ? outcome.ms : outcome.again ? 160000 : 10000;
        const skip = ms < 25000;
        if (outcome && !returning) {
          tries++;
          early += +skip;
          hits += +(ms >= 0.7*180000);
          first.set(song.uri,day);
          if (outcome.save) {
            saves++;
            brain.feedback({type:'save',uri:song.uri,at:now+30000});
            library.push({...song,source:'library',saved:true});
          }
        } else if (returning && first.get(song.uri)<day) {
          if (ms >= 0.7*180000) repeated.add(song.uri);
          if (skip) failedReturns++;
        }
        plays.push({uri:song.uri,artist:song.artist,at:now,ms,durationMs:180000});
        now += ms;
        brain.feedback({ ...song, type:skip?'skip':'finish', at:now, heard:ms, duration:180000,
          discovery:plan[0].discovery ? song : undefined });
        if (skip) avoided.push(song);
        history.push(song);
        pool.delete(song.uri);
      }
      brain.dispose();
    }
    repeats += repeated.size;
  }
  const rate = n => +(100*n/tries).toFixed(1);
  return { tries, hits, hitPercent:rate(hits), early, earlyPercent:rate(early),
    repeats, repeatPercent:rate(repeats), saves, failedReturns };
}
for (const metadata of [false,true]) console.log(metadata ? 'Discovery with genre and era' : 'Discovery with artist only',discoveryTrial(metadata));
