// Usage: flock -x /tmp/tess-chrome.lock env CHROME=/usr/bin/google-chrome IDLE_RUNS=3 node tools/test-activity.mjs
// SOAK_MINUTES=10 SOAK_PAGES=3 runs only the memory test. CHANGES=1200 exercises an hour's worth
// of rapid skips at three seconds per song, accelerated to one per frame. Use INTERVAL=3000 for wall time.
import assert from 'node:assert/strict';
import { findChrome, openBrowser } from './page/browser.mjs';
import { duration } from './page/startup-trace.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const browser = await openBrowser(findChrome());
const results = {};
async function scenario(name, run) {
  const page = await browser.open(name);
  try {
    assert.ok(await page.until('window.__tessReady', 15000));
    await page.send('Performance.enable');
    await wait(1200);
    await run(page);
    assert.deepEqual(page.errors, []);
  } finally { page.close(); }
}

async function measure(page, name, action, settle = 400) {
  const metrics = async () => Object.fromEntries((await page.send('Performance.getMetrics')).metrics.map(({name, value}) => [name, value]));
  await page.startTrace('devtools.timeline,blink.user_timing,v8,disabled-by-default-devtools.timeline.stack');
  const before = await metrics();
  const work = await page.run(`(async () => {
    const frame = () => new Promise(requestAnimationFrame);
    const start = () => performance.mark('interaction');
    const before = __tess.debug.pending().flushes, reads = __fake.volumeReads || 0;
    window.longTasks = [];
    window.tasks = new PerformanceObserver(l => longTasks.push(...l.getEntries().map(e => e.duration)));
    tasks.observe({type:'longtask'});
    ${action};
    await new Promise(resolve => setTimeout(resolve, ${settle}));
    tasks.disconnect();
    return { flushes: __tess.debug.pending().flushes - before, reads: (__fake.volumeReads || 0) - reads,
      longTasks: longTasks.length, maxLongTask: Math.max(0, ...longTasks) };
  })()`);
  const after = await metrics();
  const events = (await page.stopTrace()).sort((a,b) => a.ts - b.ts);
  const mark = events.find(e => e.name === 'interaction');
  const main = events.filter(e => e.pid === mark.pid && e.tid === mark.tid && e.ts >= mark.ts);
  const select = name => main.filter(e => e.name === name);
  const paints = select('Paint');
  const delays = select('interaction').map(e => (paints.find(p => p.ts >= e.ts)?.ts - e.ts) / 1000).filter(Number.isFinite);
  const round = n => Math.round(n * 10) / 10;
  const forced = {};
  for (const e of select('Layout')) {
    const fn = e.args.beginData?.stackTrace?.[0]?.functionName;
    if (fn) forced[fn] = (forced[fn] || 0) + 1;
  }
  results[name] = {
    ...work, events: select('interaction').length, paints: paints.length,
    worstToPaint: delays.length ? round(Math.max(...delays)) : null, frames: select('FireAnimationFrame').length,
    taskMs: round(1000 * (after.TaskDuration - before.TaskDuration)), elapsedMs: round(1000 * (after.Timestamp - before.Timestamp)),
    layoutMs: duration(select('Layout')), layouts: select('Layout').length,
    styleMs: duration(select('UpdateLayoutTree')), forced,
  };
}

async function sample(page) {
  await page.send('HeapProfiler.collectGarbage');
  const { usedSize } = await page.send('Runtime.getHeapUsage');
  const { nodes, jsEventListeners } = await page.send('Memory.getDOMCounters');
  const spotifyListeners = await page.run(`(() => {
    const s = __fake.state;
    const handlers = [...Object.values(Spicetify.Player.eventListeners), ...s.libEvents.values(), ...s.playlistEvents.values(), ...s.playerEvents.values()];
    return handlers.reduce((sum, list) => sum + list.length, s.historyListeners.size);
  })()`);
  return { heapKiB: Math.round(usedSize / 1024), nodes, jsEventListeners, spotifyListeners };
}

const scroll = (selector) => `
  const list = document.querySelector('${selector}');
  if (list.scrollHeight <= list.clientHeight) throw Error('List cannot scroll');
  for (let i = 0; i < 20; i++) {
    await frame();
    start();
    list.scrollTop += 280;
  }`;

// Return to the same route before each collection. Keep the fixture's own activity logs out of the samples.
async function soak(minutes, offset) {
  const samples = [];
  await wait(offset * 400);
  await scenario('normal', async page => {
    const visit = async i => page.run(`{
      __fake.setPath(['/search', '/playlist/pl1', '/artist/art1', '/'][${i} % 4]);
      __fake.setTrack(${i} % 2 ? __fake.tracks.t1 : __fake.tracks.t2);
      __fake.logs.length = 0;
      __fake.apiCalls.length = 0;
      __fake.state.history.length = 0;
    }`);
    for (let i = 0; i < 4; i++) { await visit(i); await wait(1000); }
    const start = performance.now();
    for (let i = 0; i <= minutes * 12; i++) {
      await wait(Math.max(0, start + i * 5000 - performance.now()));
      if (i % 12 === 0) samples.push({ changes: i, ...await sample(page) });
      if (i < minutes * 12) await visit(i);
    }
  });
  return samples;
}

async function activity() {
  await scenario('normal', async page => {
    await measure(page, 'playPause', `for (let i = 0; i < 5; i++) {
      start(); document.querySelector('#tess-bar .tb-play').click(); await frame(); await frame();
    }`);
    await wait(800);
    const idle = async name => {
      const samples = [];
      for (let i = 0; i < Number(process.env.IDLE_RUNS || 1); i++) {
        await measure(page, name, 'start()', 3400);
        samples.push(results[name]);
      }
      results[name] = samples;
    };
    await idle('paused');
    await page.run('__fake.setPaused(false)');
    await wait(1000);
    await idle('playing');
    // Simulate Spotify minimising without freezing the renderer, so even stray timers count.
    await page.run(`Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'))`);
    await wait(500);
    await idle('hidden');
    await page.run(`delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))`);
    await wait(1200);
    await measure(page, 'songs', `for (let i = 0; i < 10; i++) {
      start();
      __fake.setTrack(i % 2 ? __fake.tracks.t1 : __fake.tracks.t2);
      __fake.emitPlayerEvent('update', {});
      await frame(); await frame();
    }`);
    await measure(page, 'page', "start(); __fake.setPath('/search')", 800);
    await measure(page, 'typing', `const input = document.querySelector('#global-nav-bar input');
      input.focus();
      for (const c of 'test search') {
        start(); input.value += c; input.dispatchEvent(new Event('input',{bubbles:true}));
        document.querySelector('[data-testid="search-page"] p').textContent = input.value;
        await frame();
      }`);
    await measure(page, 'panel', `const panel = document.querySelector('.Root__right-sidebar-peek'), host = panel.parentNode;
      for(let i = 0; i < 3; i++) {
        start(); panel.remove(); await frame(); await frame();
        start(); host.append(panel); await frame(); await frame();
      }`);
    results.reload = [await sample(page)];
    for (let i = 0; i < 3; i++) {
      await page.run(`new Promise(resolve => {
        window.__tessReady = false;
        const script = document.createElement('script');
        script.onload = () => { script.remove(); resolve(); };
        script.src = '/theme.js'; document.head.append(script);
      })`);
      assert.ok(await page.until('window.__tessReady'));
      await wait(800);
      results.reload.push(await sample(page));
    }
    const changes = Number(process.env.CHANGES || 0);
    if (changes) {
      results.memory = [];
      for (let first = 0; first < changes;) {
        const end = Math.min(changes, first + Math.ceil(changes / 4));
        await page.run(`(async () => {
          for (let i = ${first}; i < ${end}; i++) {
            const t = i % 2 ? __fake.tracks.t1 : __fake.tracks.t2;
            __fake.setTrack({...t, uri:'spotify:track:skip'+i});
            __fake.logs.length = 0; __fake.apiCalls.length = 0;
            await new Promise(resolve => ${process.env.INTERVAL ? 'setTimeout(resolve,' + Number(process.env.INTERVAL) + ')' : 'requestAnimationFrame(resolve)'});
          }
        })()`);
        first = end;
        await wait(1200);
        results.memory.push({ changes: end, ...await sample(page) });
      }
    }
  });
  await scenario('tracklist', async page => {
    await page.run(`__fake.setPath('/playlist/pl1')`);
    assert.ok(await page.until('document.querySelector(".stock-list") !== null'));
    await page.run(`{
      const list = document.querySelector('.stock-list'), row = list.lastElementChild;
      for (let i = 40; i < 1000; i++) list.append(row.cloneNode(true));
    }`);
    await wait(1200);
    await measure(page, 'playlistScroll', scroll('.main-view-container__scroll-node'));
  });
  await scenario('big-library', async page => {
    assert.ok(await page.until('document.querySelectorAll(".tt-item").length >= 1000', 15000));
    await page.run(`{
      const side = document.getElementById('Desktop_LeftSidebar_Id');
      side.style.cssText = 'display:flex;flex-direction:column;overflow:hidden';
      document.getElementById('tess-timeline').style.minHeight = '0';
    }`);
    await wait(1000);
    await measure(page, 'libraryScroll', scroll('#tess-timeline .tt-list'));
  });
}

try {
  const minutes = Number(process.env.SOAK_MINUTES || 0);
  if (minutes) {
    const count = Number(process.env.SOAK_PAGES || 1);
    results.soak = await Promise.all(Array.from({ length: count }, (_, i) => soak(minutes, i)));
  } else await activity();
  console.log(JSON.stringify(results, null, 2));
} finally { await browser.close(); }
