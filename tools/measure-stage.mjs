// Build first. Timings are for the stand-in page, including its other visible UI.
// CDP script and style timers exclude worker drawing and GPU rasterization.
import { findChrome, openBrowser } from './page/browser.mjs';
import { setTimeout as wait } from 'node:timers/promises';
import { writeFileSync } from 'node:fs';

const browser = await openBrowser(findChrome());
try {
  const page = await browser.open('long-queue', { first: `
    window.longTasks = [];
    new PerformanceObserver(l => longTasks.push(...l.getEntries().map(e => e.duration))).observe({type:'longtask'});
    window.counts = {};
    const raf = requestAnimationFrame;
    window.requestAnimationFrame = f => raf(t => {
      counts[f.name] = (counts[f.name] || 0) + 1;
      f(t);
    });
  ` });
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await page.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const heap = async () => {
    await page.send('HeapProfiler.collectGarbage');
    const { JSHeapUsedSize, Nodes } = await metrics();
    return { heapKiB: Math.round(JSHeapUsedSize / 1024), nodes: Nodes };
  };
  if (!await page.until('window.__tessReady && document.querySelector(".tess-side-look")')) throw Error(page.errors.join('\n'));
  await page.run(`window.tap = s => document.querySelector(s).click(); tap('.tess-side-look [data-look=vinyl]')`);
  await wait(1400);
  console.log('before opening', await heap());
  console.log('open', await page.run(`(async () => {
    longTasks = [];
    const start = performance.now();
    tap('.tb-art');
    const handler = performance.now() - start;
    await new Promise(requestAnimationFrame);
    return { handler, nextFrame: performance.now() - start, open: document.querySelector('#tess-np.open') !== null };
  })()`));
  const measure = async (label, scroll = false) => {
    await wait(1050);
    const before = await metrics();
    const [frames, callbacks] = await page.run(`(async () => {
      const row = document.querySelector('.tn-track'), from = row.scrollLeft;
      const start = performance.now();
      window.counts = {};
      let n = 0;
      while (performance.now() - start < 2000) {
        await new Promise(requestAnimationFrame);
        n++;
        if (${scroll}) row.scrollLeft = from + 2100 * Math.sin((performance.now() - start) / 315);
      }
      return [n,counts];
    })()`);
    const after = await metrics();
    const per = k => (after[k] - before[k]) * 1000 / frames;
    console.log(label, { fps: +(frames / (after.Timestamp - before.Timestamp)).toFixed(1), scriptMs: +per('ScriptDuration').toFixed(3),
      styleMs: +(per('RecalcStyleDuration') + per('LayoutDuration')).toFixed(3), taskMs: +per('TaskDuration').toFixed(3),
      playerFrames: callbacks.loop || 0, rendererFrames: callbacks.tick || 0, queueFrames: callbacks.drawQueue || callbacks.layoutFlow || 0 });
    if (process.env.SHOTS) writeFileSync(process.env.SHOTS + '/' + label + '.png', await page.screenshot());
  };
  await wait(700);
  console.log('long tasks while opening (ms)', await page.run('longTasks.splice(0)'));
  await measure('vinyl');
  await page.run('__fake.setPaused(true)');
  await measure('paused');
  await page.run(`__fake.setPaused(false); tap('.tn-q')`);
  await wait(1050);
  console.log('long tasks while the queue opens (ms)', await page.run('longTasks.splice(0)'));
  await measure('queue', true);
  await page.run(`tap('.tn-close')`);
  await measure('closed');
  console.log('after closing', await heap(), 'long tasks (ms)', await page.run('longTasks'), 'errors', page.errors);
  page.close();
} finally { await browser.close(); }
