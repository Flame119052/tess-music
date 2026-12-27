// Fixed synthetic holdout. Predict, then reveal one event to every method.
// Run with node tools/evaluate-taste.mjs. Never opens Spotify or a user store.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const window = {};
for (const name of ['dial-pick', 'taste'])
  Function('window', readFileSync(new URL('../theme/Tess/src/' + name + '.js', import.meta.url), 'utf8'))(window);

function random(seed) {
  return () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
}

const people = ['Album', 'Morning/night', 'Hopper', 'Explorer', 'New', 'Changed taste'];
const methods = ['Most recent','Most played','Previous Dial','Online softmax','Rules only','Tess Taste'];
const total = new Map(), profiles = new Map();
const rank = (pool, value) => pool.slice().sort((a,b) => value(b) - value(a));
function measure(key, top, truth, skipped, prior) {
  if (!total.has(key)) total.set(key, { n:0, hit:[0,0,0], rr:0, variety:0, windows:0, repeats:0, pairs:0, skips:0 });
  const result = total.get(key);
  const position = top.slice(0,12).findIndex(x => x.uri === truth.uri);
  result.n++;
  if (position >= 0) result.rr += 1 / (position + 1);
  [1,5,12].forEach((k,i) => result.hit[i] += +(position >= 0 && position < k));
  const first = top[0].uri;
  if (prior.length) { result.pairs++; result.repeats += +(prior.at(-1) === first); }
  prior.push(first);
  if (prior.length >= 12) { result.windows++; result.variety += new Set(prior.slice(-12)).size; }
  result.skips += +skipped.has(first);
}

// Multinomial logistic regression. A weight for each item and feature.
// Inputs are the time bucket, weekend flag, previous selection and bias.
// Each outcome gets one gradient step. Skips are negative evidence.
function online(pool) {
  const weights = new Map();
  return (at, previous) => {
    const features = ['bias', 'hour' + at.getHours(), 'weekend' + (at.getDay()%6 === 0), previous?.uri || 'start'];
    const vectors = features.map(f => {
      if (!weights.has(f)) weights.set(f, new Float64Array(pool.length));
      return weights.get(f);
    });
    const logits = pool.map((_,i) => Math.exp(vectors.reduce((v,w) => v + w[i], 0)));
    const sum = logits.reduce((a,b) => a+b);
    return {
      order: rank(pool, x => logits[x.id]),
      observe(item, skipped) {
        for (const w of vectors) for (let i=0; i<w.length; i++) {
          const error = +(i === item.id) - logits[i]/sum;
          w[i] = 0.995*w[i] + (skipped ? -0.07 : 0.13)*error;
        }
      },
    };
  };
}

function replay(person, seed, compareOnly = false) {
  let delta = 0;
  const rand = random(seed), day = 86400000;
  let time, previous;
  const pool = Array.from({ length:32 }, (_, id) => ({
    id, uri:'spotify:track:' + id, title:'Song ' + String.fromCharCode(65 + id), kind:'track',
    source:'library', artist:'Artist ' + (id%9), album:'spotify:album:' + (id>>2),
    addedAt:+new Date(2026,0,1) - rand()*90*day, pinned:rand() < 0.04, count:0,
  }));
  const shuffled = rank(pool.map(x => ({ x, value:rand() })), pair => pair.value).map(pair => pair.x);
  const likes = shuffled.map(() => rand());
  const plays = [], history = [], prior = methods.map(() => []);
  const make = useModel => window.TessTaste.create({ listening:{ recent:() => plays }, now:() => time, useModel });
  const brain = make(true), rules = make(false);
  const fit = online(pool);
  const start = person === 'New' ? 0 : 80;
  for (let i=0; i<(person === 'New' ? 1 : 200); i++) {
    const date = new Date(2026,0,5 + Math.floor(i/8), i%8 < 4 ? 8 : 21, (i%4)*5);
    time = +date;
    const target = (() => {
      switch (person) {
        case 'Album': return shuffled[i%4];
        case 'Morning/night': return shuffled[(date.getHours() < 12 ? 0 : 8) + Math.floor(rand()*3)];
        case 'Hopper': return shuffled[(Math.floor(i/4)%4)*4 + i%4];
        case 'Explorer': return shuffled[Math.floor(rand()*32)];
        case 'New': return rand() < 0.5 ? pool.find(x => x.pinned) || shuffled[0] : shuffled[0];
        case 'Changed taste': return shuffled[(i < 110 ? 0 : 16) + Math.floor(rand()*5)];
      }
    })();
    const truth = rand() < 0.14 ? shuffled[Math.floor(rand()*32)] : target;
    // A simulator can generate potential skips for EVERY candidate. Real
    // logs reveal only what actually played. Never train on alternatives.
    const skipped = new Set(shuffled.filter((x,j) => {
      const match = person === 'Explorer' || x.album === target.album || x === target;
      return rand() < (match ? 0.04 : 0.25) + likes[j]*0.22;
    }).map(x => x.uri));
    const model = !compareOnly && fit(date, previous);
    if (i >= start) {
      assert.ok(plays.every(p => p.at + p.ms <= time));
      const predictions = compareOnly ? [] : [
        rank(pool, x => x.lastPlayedAt || 0),
        rank(pool, x => x.count),
        window.TessDialPick.pickDialItems(pool, { now:time, dialHistory:history }),
        model.order,
      ];
      predictions.push(
        rules.order(pool, { surface:'home', limit:12 }).map(r => r.item),
        brain.order(pool, { surface:'home', limit:12 }).map(r => r.item),
      );
      const hit = list => +list.slice(0,5).includes(truth);
      delta += hit(predictions.at(-1)) - hit(predictions.at(-2));
      if (!compareOnly) {
        predictions.forEach((list,k) => {
          assert.equal(list.slice(0,12).length, 12);
          measure(methods[k], list, truth, skipped, prior[k]);
        });
        const p = profiles.get(person) || [0,0,0,0,0];
        p[0]++;
        const rankOf = predictions.at(-1).indexOf(truth);
        if (rankOf >= 0) {
          p[1] += +(rankOf === 0);
          p[2] += +(rankOf < 5);
          p[3]++;
          p[4] += 1/(rankOf+1);
        }
        profiles.set(person,p);
      }
    }
    const skip = skipped.has(truth.uri);
    const ms = skip ? 8000 : 180000;
    plays.push({ uri:truth.uri, context:truth.album, album:truth.album, at:time, ms, durationMs:180000 });
    if (skip) for (const method of [brain,rules]) method.feedback({ type:'skip', uri:truth.uri, at:time+ms });
    history.push({ uri:truth.uri, playedAt:time });
    truth.lastPlayedAt = time;
    truth.count++;
    if (model) model.observe(truth,skip);
    previous = truth;
  }
  return delta;
}
for (const [j,person] of people.entries()) {
  for (let n=0; n<(person === 'New' ? 480 : 4); n++)
    replay(person, 8705031 + 177013*j + 19937*n);
}
const pct = n => (n*100).toFixed(1) + '%';
console.log('| Method | Hit 1 | Hit 5 | Hit 12 | MRR@12 | Variety | Repeat | Skip |');
console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const [name,r] of total) {
  assert.equal(r.n,2880);
  console.log('| ' + [name,...r.hit.map(n => pct(n/r.n)),(r.rr/r.n).toFixed(3),
    (r.variety/r.windows).toFixed(2),pct(r.repeats/r.pairs),pct(r.skips/r.n)].join(' | ') + ' |');
}
console.log('\n| Taste by listener | Hit 1 | Hit 5 | Hit 12 | MRR@12 |\n| --- | ---: | ---: | ---: | ---: |');
for (const [name,[n,a,b,c,rr]] of profiles) console.log('| ' + [name,pct(a/n),pct(b/n),pct(c/n),(rr/n).toFixed(3)].join(' | ') + ' |');

// Pair predictions for the same people. Plays by one person are correlated,
// so resample whole listeners within each pattern, never individual songs.
const runs = 32;
const deltas = people.map((person,j) => Array.from({length:runs}, (_,i) => {
  const seed = 89103639 + j * 813151 + i * 6317;
  if (person !== 'New') return replay(person,seed,true) * 100 / 120;
  // No past events. Both predictors see exactly the same cold-start inputs.
  assert.equal(replay(person,seed,true),0);
  return 0;
}));
const mean = a => a.reduce((x,y) => x+y) / a.length;
const rand = random(174229);
const sample = () => mean(deltas.map(row => mean(row.map(() => row[Math.floor(rand()*row.length)]))));
const boot = Array.from({length:5000},sample).sort((x,y) => x-y);
console.log(`
| Pattern | Mean | Min | Max | Wins | Ties | Losses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |`);
for (const [j,row] of deltas.entries())
  console.log('| ' + [people[j],mean(row).toFixed(2),Math.min(...row).toFixed(2),Math.max(...row).toFixed(2),
    row.filter(d => d>0).length,row.filter(d => !d).length,row.filter(d => d<0).length].join(' | ') + ' |');
console.log('Equal-weight mean and paired 95% interval in points', ...[mean(deltas.flat()),boot[125],boot[4874]].map(x => x.toFixed(2)));
