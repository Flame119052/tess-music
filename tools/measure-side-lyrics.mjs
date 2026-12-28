// What the side panel's lyrics card costs while a line is sung, on the stand-in page. Usage: node tools/measure-side-lyrics.mjs
// (build first; about 40 s). Main-thread paint/style/script and raster time per second of song, card on screen and hidden.
import { findChrome, openBrowser } from './page/browser.mjs';
import { setTimeout as wait } from 'node:timers/promises';

const browser = await openBrowser(findChrome());
try {
  const page = await browser.open('lyrics-gap');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  if (!await page.until('window.__tessReady && document.querySelectorAll(".tess-side-lyrics .tn-line").length === 2')) throw Error(page.errors.join('\n'));
  await page.send('Performance.enable');
  await wait(3000);
  const measure = async () => {
    const sum = { paints: 0, paintMs: 0, rasterMs: 0, styleMs: 0, scriptMs: 0, mainBusyMs: 0 };
    const RUNS = 4, SECONDS = 3.5;
    for (let n = 0; n < RUNS; n++) {
      await page.run('Spicetify.Player.seek(100); Spicetify.Player.play(); __tess.debug.npTick()');
      await wait(300);
      const busy = async () => (await page.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value;
      const before = await busy();
      await page.startTrace('devtools.timeline,disabled-by-default-devtools.timeline');
      await wait(SECONDS * 1000);
      for (const e of await page.stopTrace()) {
        if (e.ph !== 'X') continue;
        const ms = (e.dur || 0) / 1000;
        if (e.name === 'Paint') { sum.paints++; sum.paintMs += ms; }
        else if (e.name === 'RasterTask') sum.rasterMs += ms;
        else if (e.name === 'UpdateLayoutTree') sum.styleMs += ms;
        else if (e.name === 'FunctionCall' || e.name === 'TimerFire') sum.scriptMs += ms;
      }
      sum.mainBusyMs += (await busy() - before) * 1000;
      await page.run('Spicetify.Player.pause()');
    }
    return Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, +(v / RUNS / SECONDS).toFixed(2)]));
  };
  console.log('per second, card on screen', await measure());
  await page.run('document.querySelector(".tess-side-lyrics").style.display = "none"');
  await wait(500);
  console.log('per second, card hidden', await measure());
} finally { await browser.close(); }
