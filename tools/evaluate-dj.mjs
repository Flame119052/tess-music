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
      brain.feedback({ ...song, type:skip ? 'skip':'finish', at:now });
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
