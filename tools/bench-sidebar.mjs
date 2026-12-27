// Usage after node tools/build.mjs:
// env CHROME=/usr/bin/google-chrome node tools/bench-sidebar.mjs    (RUNS=5; run it alone, timings suffer under load)
// Opens a fresh stand-in library of 1,007 items each run, with ten weeks of generated listening where the
// build records it, then times library changes, expanding the library and scrolling it.
// No Spotify account or real library is read.
import assert from 'node:assert/strict';
import { findChrome, openBrowser } from './page/browser.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
// A build without the listening record (before #181) simply has no store to fill.
const history = `(async () => {
  const store = window.__tessListening?.store;
  if (!store) return false;
  await store.ready;
  const now = store.week().start;
  for (let week = 0; week < 10; week++) for (let play = 0; play < 140; play++) store.note({
    uri: 'spotify:track:bench' + play % 40, name: 'Song ' + play % 40, cover: location.origin + '/art/r' + play % 40 + '.svg',
    context: 'spotify:playlist:big' + String(play % 12).padStart(4, '0'), ms: 180000,
    at: now - week * 604800000 + Math.floor(play / 20) * 86400000 + 28800000 + play % 20 * 200000,
  });
  return true;
})()`;
const median = values => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];
const round = value => Math.round(value * 10) / 10;
const runs = Number(process.env.RUNS || 5);
assert.ok(Number.isInteger(runs) && runs > 0, 'RUNS must be a positive integer');

async function measure(page) {
  assert.ok(await page.until('__tessReady && __tess.debug.libState().count === 1007 && document.querySelector(".tt-list .tt-item")', 15000));
  await page.run(`(() => {
    const side = document.getElementById('Desktop_LeftSidebar_Id');
    side.style.display = 'flex';
    side.style.flexDirection = 'column';
    side.style.overflow = 'hidden';
    window.resizeLibrary = width => {
      side.style.width = width + 'px';
      document.getElementById('main').style.left = width + 'px';
    };
    window.longTasks = [];
    new PerformanceObserver(entries => longTasks.push(...entries.getEntries()))
      .observe({ type: 'longtask' });
  })()`);
  const recorded = await page.run(history);
  await wait(1200);
  const initial = await page.run('__tess.debug.libState().lastApplyMs');
  const update = async action => {
    const before = await page.run('__tess.debug.libState().applies');
    await page.run(action);
    assert.ok(await page.until(`__tess.debug.libState().applies > ${before}`));
    return page.run('__tess.debug.libState().lastApplyMs');
  };
  const rename = await update(`__fake.renamePlaylist('big0003', 'Big Renamed', { event: 'root' })`);
  const pin = await update(`__fake.pin('spotify:playlist:big0501', true)`);
  const unpin = await update(`__fake.pin('spotify:playlist:big0501', false)`);
  await wait(300);

  // Resize at the same point in a frame. Measure the first usable sleeve
  // (including style and layout), then the next animation frame separately.
  const open = await page.run(`(async () => {
    await new Promise(requestAnimationFrame);
    const start = performance.now();
    const layout = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Library did not open')), 8000);
      const observer = new MutationObserver(() => {
        const sleeve = document.querySelector('.ts-sleeve');
        if (!sleeve?.getBoundingClientRect().width) return;
        observer.disconnect();
        clearTimeout(timeout);
        resolve(performance.now() - start);
      });
      observer.observe(document.querySelector('.tt-list'), { childList: true, subtree: true });
      resizeLibrary(960);
    });
    await new Promise(requestAnimationFrame);
    return { start, layout, frame: performance.now() - start, sleeves: document.querySelectorAll('.ts-sleeve').length };
  })()`);
  const tasksSince = async start => {
    // Give the observer a turn to report work that ended on the last frame.
    await wait(300);
    return page.run(`longTasks.filter(t => t.startTime >= ${start}).map(t => t.duration)`);
  };
  const openingTasks = await tasksSince(open.start);
  await page.run('resizeLibrary(320)');
  assert.ok(await page.until('!document.querySelector(".ts-sleeve")'));
  await wait(300);
  const scroll = await page.run(`(async () => {
    const list = document.querySelector('.tt-list'), timings = [];
    let last = await new Promise(requestAnimationFrame);
    const start = performance.now();
    for (let i = 1; i <= 90; i++) {
      list.scrollTop = i * 112;
      const now = await new Promise(requestAnimationFrame);
      timings.push(now - last);
      last = now;
    }
    timings.sort((a,b) => a - b);
    return { start, top: list.scrollTop, median: timings[45], p95: timings[85], rows: list.querySelectorAll('.tt-item').length };
  })()`);
  assert.equal(scroll.top, 90 * 112, 'the list actually scrolled');
  const scrollingTasks = await tasksSince(scroll.start);
  assert.deepEqual(page.errors, []);
  return {
    recorded: Number(recorded), initial, rename, pin, unpin, layout: open.layout, frame: open.frame, sleeves: open.sleeves,
    scrollMedian: scroll.median, scrollP95: scroll.p95, rows: scroll.rows, openingTasks, scrollingTasks,
  };
}

const browser = await openBrowser(findChrome());
try {
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const page = await browser.open('big-library');
    try {
      const result = await measure(page);
      samples.push(result);
      console.log(JSON.stringify(result, (_, v) => typeof v === 'number' ? round(v) : v));
    } finally { page.close(); }
  }
  console.log('Minimum / median / maximum in milliseconds or mounted items');
  for (const [key, value] of Object.entries(samples[0])) {
    const values = samples.map(s => s[key]);
    if (Array.isArray(value)) console.log(key, values.flat().length, 'long tasks');
    else console.log(key, [Math.min(...values), median(values), Math.max(...values)].map(round).join(' / '));
  }
} finally { await browser.close(); }
