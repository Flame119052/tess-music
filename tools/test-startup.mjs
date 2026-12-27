// Measures and asserts the #200 startup targets (A, B, C, D) on the stand-in Spotify page with the real loader,
// verified cache, slow update check, late Spotify bar + Home, and delayed Dial API data.
// Usage: lockf -k /tmp/tess-chrome.lock node tools/test-startup.mjs [--runs=10] [--measure-only] [--json]
// Linux: flock -x /tmp/tess-chrome.lock env CHROME=/usr/bin/google-chrome node tools/test-startup.mjs --trace
// --trace includes the first three seconds after paint. Use the same switches on both sides of a comparison.
import { watchCache, startupTrace } from './page/startup-trace.mjs';
import assert from 'node:assert/strict';
import { findChrome, openBrowser } from './page/browser.mjs';

const args = process.argv.slice(2);
const runsArg = args.find((a) => a.startsWith('--runs='));
const RUNS = runsArg ? Number(runsArg.split('=')[1]) : 10;
const trace = args.includes('--trace');
const measureOnly = args.includes('--measure-only');
const jsonOut = args.includes('--json');

const middle = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const worst = (list) => Math.max(...list);
const round1 = (n) => Math.round(n * 10) / 10;

// Injected before any script on the page runs.
const WATCH = `(() => {
  const M = window.__startM = {
    frame: 0,
    spotifyBarAt: 0,
    spotifyBarFrame: -1,
    tessBarAt: 0,
    tessBarFrame: -1,
    homeAt: 0,
    homeFrame: -1,
    dialAt: 0,
    dialFrame: -1,
    plainSpotifyFrames: 0,
    blankBarFrames: 0,
    dialInitialUris: null,
    dialInitialSelected: null,
    dialInitialNodes: null,
    longTasks: [],
  };
  let barVisibleChecked = false;
  const tick = () => {
    M.frame++;
    const stockBar = document.querySelector('[data-testid="now-playing-bar"]');
    const tessBar = document.getElementById('tess-bar');
    if (stockBar && !tessBar) {
      const op = parseFloat(getComputedStyle(stockBar).opacity || '1');
      if (op > 0.05) M.plainSpotifyFrames++;
      else M.blankBarFrames++;
    } else if (stockBar && tessBar && !barVisibleChecked) {
      barVisibleChecked = true;
    }
    if (!window.__tessReady || M.frame < 120) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  const check = () => {
    const now = performance.now();
    if (!M.spotifyBarAt && document.querySelector('[data-testid="now-playing-bar"]')) {
      M.spotifyBarAt = now;
      M.spotifyBarFrame = M.frame;
    }
    if (!M.tessBarAt && document.getElementById('tess-bar')) {
      M.tessBarAt = now;
      if (${trace}) {
        performance.mark('startup:bar');
        // This fixture installs the same CSS as the cached release. Either sheet supplies the look.
        if (![...document.styleSheets].some(s => !s.disabled && s.ownerNode?.matches('.userCSS, #tess-css'))) {
          throw Error('Tess mounted without a stylesheet');
        }
      }
      M.tessBarFrame = M.frame;
    }
    if (!M.homeAt && document.querySelector('[data-testid="home-page"]')) {
      M.homeAt = now;
      M.homeFrame = M.frame;
    }
    if (!M.dialAt) {
      const covers = document.querySelectorAll('#tess-dial .td-cover');
      if (covers.length >= 4) {
        M.dialAt = now;
        M.dialFrame = M.frame;
        M.dialInitialUris = [...covers].map((c) => c.dataset.uri);
        M.dialInitialSelected = document.querySelector('#tess-dial .td-cover.on')?.dataset.uri || null;
        window.__dialInitialNodes = [...covers];
      }
    }
  };
  new MutationObserver(check).observe(document, { childList: true, subtree: true });

  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) M.longTasks.push({ name: e.name, start: e.startTime, dur: e.duration });
    }).observe({ type: 'longtask', buffered: true });
  } catch {}
})();`;

function analyzeProfile(profile, barAtMs, stopNowMs) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of (n.children || [])) parent.set(c, n.id);
  const samples = profile.samples || [];
  const deltas = profile.timeDeltas || [];
  const isTessUrl = (url) => !!url && (url.startsWith('blob:') || url.includes('/loader.js'));

  let t = 0;
  let totalTessUs = 0;
  const bursts = [];
  let cur = null;
  for (let i = 0; i < samples.length; i++) {
    const dt = deltas[i] || 0;
    t += dt;
    let id = samples[i];
    let hasTess = false;
    let topFn = '', leaf = '';
    while (id != null) {
      const n = nodes.get(id);
      if (!n) break;
      if (isTessUrl(n.callFrame.url)) {
        hasTess = true;
        leaf ||= (n.callFrame.url.startsWith('blob:') ? 'theme' : 'loader') + ':' + (n.callFrame.lineNumber + 1)
          + ' ' + (n.callFrame.functionName || '(top level)');
        topFn = `${n.callFrame.functionName || '(anon)'}:${n.callFrame.lineNumber + 1}`;
      }
      id = parent.get(id);
    }
    if (hasTess) {
      totalTessUs += dt;
      // Continuous Tess task burst: samples within 2.5 ms gap belong to the same synchronous JS turn.
      if (!cur || (t - cur.end) > 2500) {
        if (cur) bursts.push(cur);
        cur = { start: t - dt, end: t, cpu: dt, fn: topFn, leaves: new Map() };
      } else {
        cur.end = t;
        cur.cpu += dt;
      }
      cur.leaves.set(leaf, (cur.leaves.get(leaf) || 0) + dt);
    }
  }
  if (cur) bursts.push(cur);
  // Align barAtMs (performance.now()) to the V8 profile timeline using stopNowMs captured right before Profiler.stop():
  // Profiler.start() runs before Page.navigate, so totalDelta vs stopNowMs removes navigation clock offset cleanly.
  const barUs = stopNowMs > 0 ? Math.max(0, t - (stopNowMs - barAtMs) * 1000) + 2000 : (barAtMs + 20) * 1000;
  const maxBurst = bursts.reduce((a, b) => (b.cpu > a.cpu ? b : a), { cpu: 0, fn: '' });
  // Blocking Tess bursts that started up to bar mount (+2 ms sample tolerance).
  const prePaintBursts = bursts.filter((b) => b.start <= barUs);
  const blockingBeforePaintMs = prePaintBursts.reduce((s, b) => s + b.cpu, 0) / 1000;
  return {
    blockingBeforePaintMs: round1(blockingBeforePaintMs),
    maxTessTaskMs: round1(maxBurst.cpu / 1000),
    maxTessTaskFn: maxBurst.fn,
    maxTessTaskFrames: [...(maxBurst.leaves || [])].sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([frame, us]) => ({ frame, ms: round1(us / 1000) })),
    totalTessMs: round1(totalTessUs / 1000),
  };
}

async function runSeries(browser, slow) {
  const rows = [];
  for (let i = 0; i < RUNS; i++) {
    const page = await browser.open('real-start', {
      first: trace ? watchCache + WATCH : WATCH,
      trace,
      slow,
      loader: true,
      profile: true,
      query: 'updateDelay=600&barDelay=120',
    });
    try {
      const booted = await page.until(
        'window.__tessReady && document.getElementById("tess-bar") && document.querySelectorAll("#tess-dial .td-cover").length >= 4',
        15000,
      );
      if (!booted) {
        const diag = await page.run(`({
          ready: window.__tessReady, ver: window.__tessVersion, bar: !!document.getElementById('tess-bar'),
          stockBar: !!document.querySelector('[data-testid="now-playing-bar"]'),
          home: !!document.querySelector('[data-testid="home-page"]'),
          dial: !!document.getElementById('tess-dial'),
          covers: document.querySelectorAll('#tess-dial .td-cover').length,
          reads: window.__tessHome?.debug?.reads?.(),
          net: window.__loaderNet,
          hasSubtle: !!window.crypto?.subtle,
          isSecure: window.isSecureContext,
        })`);
        throw new Error(`run ${i + 1} (slow=${slow}x) did not boot: ${JSON.stringify(diag)}; errors=${page.errors.join('; ')}`);
      }
      // Wait for the delayed Dial API refresh (400ms) and background update check (manifest + files, 2 * 600ms) to settle.
      await page.until('window.__tessHome?.debug?.reads?.().dial === "done"', 2000);
      await page.until('(() => { try { return JSON.parse(localStorage.getItem("tess:bundle") || "null")?.rev === 6; } catch { return false; } })()', 3000);
      await new Promise((r) => setTimeout(r, 120));

      if (trace) await page.run('new Promise(resolve => setTimeout(resolve, Math.max(0, __startM.tessBarAt + 3500 - performance.now())))');
      const stopNow = await page.run('performance.now()');
      const { profile } = await page.send('Profiler.stop');
      const breakdown = trace ? startupTrace(await page.stopTrace()) : null;
      const m = await page.run(`(() => {
        const M = window.__startM;
        const covers = [...document.querySelectorAll('#tess-dial .td-cover')];
        const finalUris = covers.map((c) => c.dataset.uri);
        const finalSelected = document.querySelector('#tess-dial .td-cover.on')?.dataset.uri || null;
        const init = M.dialInitialUris || [];
        const initNodes = window.__dialInitialNodes || [];
        let reshuffled = 0;
        let nodesReused = 0;
        let overlap = 0;
        for (let k = 0; k < init.length; k++) {
          const u = init[k];
          const at = finalUris.indexOf(u);
          if (at >= 0) {
            overlap++;
            if (at !== k) reshuffled++;
            else if (covers[k] === initNodes[k]) nodesReused++;
          }
        }
        const storedBundle = (() => { try { return JSON.parse(localStorage.getItem('tess:bundle') || 'null'); } catch { return null; } })();
        return {
          spotifyBarAt: M.spotifyBarAt,
          tessBarAt: M.tessBarAt,
          barLagMs: M.tessBarAt - M.spotifyBarAt,
          barSameFrame: M.tessBarFrame === M.spotifyBarFrame,
          homeAt: M.homeAt,
          dialAt: M.dialAt,
          dialLagMs: M.dialAt - M.homeAt,
          dialSameFrame: M.dialFrame === M.homeFrame,
          plainSpotifyFrames: M.plainSpotifyFrames,
          blankBarFrames: M.blankBarFrames,
          dialSelectedSame: !!M.dialInitialSelected && M.dialInitialSelected === finalSelected,
          dialRefreshed: window.__tessHome?.debug?.reads?.().dial === 'done',
          dialReshuffled: reshuffled,
          dialOverlap: overlap,
          dialNodesReused: nodesReused,
          runningVersion: window.__tessVersion,
          stagedVersion: storedBundle?.version || null,
          stagedRev: storedBundle?.rev || 0,
          netFinishedAt: window.__loaderNet?.finishedAt || 0,
          longTasks: M.longTasks,
          errors: [],
        };
      })()`);
      assert.deepEqual(page.errors, [], `no page errors on run ${i + 1}`);
      const prof = analyzeProfile(profile, m.tessBarAt, stopNow);
      rows.push({
        ...(trace && { breakdown: { ...breakdown, longTasksAfter1s: m.longTasks.filter((t) => t.start > m.tessBarAt + 1000).length } }),
        barLagMs: round1(m.barLagMs),
        barSameFrame: m.barSameFrame,
        blockingBeforePaintMs: prof.blockingBeforePaintMs,
        maxTessTaskMs: prof.maxTessTaskMs,
        maxTessTaskFn: prof.maxTessTaskFn,
        maxTessTaskFrames: prof.maxTessTaskFrames,
        totalTessMs: prof.totalTessMs,
        dialLagMs: round1(m.dialLagMs),
        dialSameFrame: m.dialSameFrame,
        dialSelectedSame: m.dialSelectedSame,
        dialRefreshed: m.dialRefreshed,
        dialReshuffled: m.dialReshuffled,
        dialOverlap: m.dialOverlap,
        dialNodesReused: m.dialNodesReused,
        plainSpotifyFrames: m.plainSpotifyFrames,
        blankBarFrames: m.blankBarFrames,
        runningVersion: m.runningVersion,
        stagedRev: m.stagedRev,
      });
    } finally {
      page.close();
    }
  }
  return {
    slow,
    runs: RUNS,
    barLagMs: { middle: middle(rows.map((r) => r.barLagMs)), worst: worst(rows.map((r) => r.barLagMs)) },
    barSameFrameAll: rows.every((r) => r.barSameFrame),
    blockingBeforePaintMs: { middle: middle(rows.map((r) => r.blockingBeforePaintMs)), worst: worst(rows.map((r) => r.blockingBeforePaintMs)) },
    maxTessTaskMs: { middle: middle(rows.map((r) => r.maxTessTaskMs)), worst: worst(rows.map((r) => r.maxTessTaskMs)), worstFn: rows.reduce((a, b) => (b.maxTessTaskMs > a.maxTessTaskMs ? b : a)).maxTessTaskFn },
    totalTessMs: { middle: middle(rows.map((r) => r.totalTessMs)), worst: worst(rows.map((r) => r.totalTessMs)) },
    dialLagMs: { middle: middle(rows.map((r) => r.dialLagMs)), worst: worst(rows.map((r) => r.dialLagMs)) },
    dialSameFrameAll: rows.every((r) => r.dialSameFrame),
    dialSelectedSameAll: rows.every((r) => r.dialSelectedSame),
    dialRefreshedAll: rows.every((r) => r.dialRefreshed),
    dialReshuffledMax: worst(rows.map((r) => r.dialReshuffled)),
    dialNodesReusedAll: rows.every((r) => r.dialOverlap > 0 && r.dialNodesReused === r.dialOverlap),
    plainSpotifyFramesMax: worst(rows.map((r) => r.plainSpotifyFrames)),
    blankBarFramesMax: worst(rows.map((r) => r.blankBarFrames)),
    stagedNextAll: rows.every((r) => r.runningVersion === '0.2.72' && r.stagedRev === 6),
    ...(trace && { breakdown: Object.fromEntries(Object.keys(rows[0].breakdown).map((name) => {
      const values = rows.map((r) => r.breakdown[name]);
      return [name, { middle: middle(values), worst: worst(values) }];
    })) }),
    raw: rows,
  };
}

const chrome = findChrome();
assert.ok(chrome, 'Chrome is installed');
const browser = await openBrowser(chrome);
let normal, slowed;
try {
  normal = await runSeries(browser, 1);
  slowed = await runSeries(browser, 4);
} finally {
  await browser.close();
}

const summary = { normal, slowed };
if (jsonOut) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  for (const s of [normal, slowed]) {
    console.log(`\n=== Startup (${s.slow}x CPU, ${s.runs} runs) ===`);
    if (trace) console.table(s.breakdown);
    console.table({
      'A. Bar lag after Spotify bar (ms)': s.barLagMs,
      'A. Bar same frame (all runs)': { middle: s.barSameFrameAll, worst: s.barSameFrameAll },
      'B. Blocking Tess CPU before bar paint (ms)': s.blockingBeforePaintMs,
      'B. Longest Tess task during start-up (ms)': { middle: s.maxTessTaskMs.middle, worst: s.maxTessTaskMs.worst, fn: s.maxTessTaskMs.worstFn },
      'B. Total Tess CPU during start-up (ms)': s.totalTessMs,
      'C. Dial lag after Home (ms)': s.dialLagMs,
      'C. Dial same frame (all runs)': { middle: s.dialSameFrameAll, worst: s.dialSameFrameAll },
      'C. Dial refreshed / no jump / no reshuffle / DOM reused': { refreshedAll: s.dialRefreshedAll, selectedSame: s.dialSelectedSameAll, reshuffledMax: s.dialReshuffledMax, reusedAll: s.dialNodesReusedAll },
      'D. Plain Spotify / blank bar frames': { plainMax: s.plainSpotifyFramesMax, blankMax: s.blankBarFramesMax },
      'Loader: ran cached rev 5, staged rev 6': { all: s.stagedNextAll },
    });
  }
}

if (!measureOnly) {
  const failures = [];
  for (const s of [normal, slowed]) {
    const label = `${s.slow}x CPU`;
    if (!s.barSameFrameAll) failures.push(`[${label}] A: bar not in same frame as Spotify bar`);
    if (s.barLagMs.worst > 10) failures.push(`[${label}] A: bar lag worst ${s.barLagMs.worst} ms > 10 ms`);
    if (s.slow === 1 && s.blockingBeforePaintMs.worst > 10) failures.push(`[${label}] B: blocking CPU before bar paint worst ${s.blockingBeforePaintMs.worst} ms > 10 ms`);
    if (s.slow === 1 && s.maxTessTaskMs.worst > 10) failures.push(`[${label}] B: longest Tess task worst ${s.maxTessTaskMs.worst} ms (${s.maxTessTaskMs.worstFn}) > 10 ms`);
    if (!s.dialSameFrameAll) failures.push(`[${label}] C: dial not drawn in same frame as Home (lag middle=${s.dialLagMs.middle}ms, worst=${s.dialLagMs.worst}ms)`);
    if (!s.dialRefreshedAll) failures.push(`[${label}] C: dial never refreshed from fresh API data`);
    if (!s.dialSelectedSameAll) failures.push(`[${label}] C: dial selection jumped on refresh`);
    if (s.dialReshuffledMax > 0) failures.push(`[${label}] C: dial reshuffled (${s.dialReshuffledMax} items moved)`);
    if (!s.dialNodesReusedAll) failures.push(`[${label}] C: dial recreated existing DOM nodes on refresh`);
    if (s.plainSpotifyFramesMax > 0) failures.push(`[${label}] D: flash of plain Spotify (${s.plainSpotifyFramesMax} frames)`);
    if (s.blankBarFramesMax > 0) failures.push(`[${label}] D: blank bar frames (${s.blankBarFramesMax} frames)`);
    if (!s.stagedNextAll) failures.push(`[${label}] Loader: did not run cached rev 5 and stage rev 6`);
  }
  if (failures.length) {
    console.error('\nFAILURES:\n' + failures.map((f) => '  - ' + f).join('\n'));
    process.exit(1);
  }
  console.log('\nAll #200 startup targets PASSED (normal + 4x CPU, 10 runs each).');
}
