// Run with exclusive access to Chrome after node tools/build.mjs.
// Use the big-library fixture so no Spotify account or real library is read.
import assert from 'node:assert/strict';
import { openBrowser, findChrome } from './page/browser.mjs';
const browser = await openBrowser(findChrome());
try {
  const page = await browser.open('big-library', { first: `
    window.longTasks = [];
    new PerformanceObserver(entries => longTasks.push(...entries.getEntries().map(e => e.duration)))
      .observe({ type: 'longtask' });` });
  assert.ok(await page.until('__tessReady && __tess.debug.libState().count === 1007 && document.querySelector(".tt-list .tt-item")'));
  await page.run(`(() => {
    const side = document.getElementById('Desktop_LeftSidebar_Id');
    side.style.display = 'flex';
    side.style.flexDirection = 'column';
    side.style.overflow = 'hidden';
    window.resizeLibrary = width => {
      side.style.width = width + 'px';
      document.getElementById('main').style.left = width + 'px';
    };
  })()`);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  await wait(1200);
  console.log('Initial library apply (ms), rows and page long tasks',
    await page.run('[__tess.debug.libState().lastApplyMs, document.querySelectorAll(".tt-list .tt-item").length, longTasks]'));
  // Start at the same point in a frame on every run. Read the actual first
  // sleeve geometry, then report the following frame separately.
  for (let i = 0; i < 5; i++) {
    const result = await page.run(`(async () => {
      await new Promise(requestAnimationFrame);
      const start = performance.now();
      window.longTasks.length = 0;
      const ready = new Promise(resolve => {
        const observer = new MutationObserver(() => {
          const sleeve = document.querySelector('.ts-sleeve');
          if (!sleeve || !sleeve.getBoundingClientRect().width) return;
          observer.disconnect();
          resolve(performance.now() - start);
        });
        observer.observe(document.querySelector('.tt-list'), {childList:true,subtree:true});
      });
      resizeLibrary(960);
      const layout = await Promise.race([ready, new Promise(r => setTimeout(() => r(null), 8000))]);
      await new Promise(requestAnimationFrame);
      const frame = performance.now() - start;
      return { layout, frame, rows: document.querySelectorAll('.ts-sleeve').length };
    })()`);
    assert.ok(result.layout);
    await wait(300);
    console.log('Open (ms)', { ...result, longTasks: await page.run('longTasks.slice()') });
    await page.run('resizeLibrary(320)');
    assert.ok(await page.until('!document.querySelector(".ts-sleeve")'));
    await wait(300);
  }
  console.log('Scroll (ms)', await page.run(`(async () => {
    const list = document.querySelector('.tt-list');
    const timings = [];
    longTasks.length = 0;
    let last = await new Promise(requestAnimationFrame);
    for (let i = 1; i <= 90; i++) {
      list.scrollTop = i * 112;
      const now = await new Promise(requestAnimationFrame);
      timings.push(now-last);
      last = now;
    }
    timings.sort((a,b) => a-b);
    return {median:timings[45], p95:timings[85], longTasks, rows:list.querySelectorAll('.tt-item').length};
  })()`));
  assert.deepEqual(page.errors, []);
  page.close();
} finally { await browser.close(); }
