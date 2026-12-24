// How fast Tess starts, and how much work it does afterwards, on the stand-in Spotify page (tools/page/). The numbers
// compare two builds on one Mac; they are not what the real app shows. Close other work first, and build before it.
// Usage: node tools/build.mjs && node tools/measure-page.mjs [runs=3] [--json]
import { findChrome, openBrowser } from './page/browser.mjs';

const runs = Number(process.argv.find((a) => /^\d+$/.test(a))) || 3;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const SLOW = 4; // about an older Mac

const watch = `{
  const seen = window.__seen = {};
  const wanted = { bar: '#tess-bar', library: '#tess-timeline .tt-item', dial: '#tess-dial' };
  new MutationObserver(() => {
    for (const name in wanted) if (!(name in seen) && document.querySelector(wanted[name])) seen[name] = Math.round(performance.now());
  }).observe(document, { childList: true, subtree: true });
  window.__long = [];
  new PerformanceObserver((l) => l.getEntries().forEach((e) => __long.push(e.duration))).observe({ type: 'longtask', buffered: true });
}`;

// A page the size of a real one, whose rows come and go the way Spotify's do while you scroll.
const crowd = `{
  const main = document.querySelector('#main-view') || document.querySelector('#main');
  const list = document.createElement('div');
  const row = (i) => '<div role="row"><button aria-label="Play Song ' + i + '"><svg width="16" height="16"></svg></button><a href="#">Song ' + i + '</a><span>Artist</span><button aria-label="Add to playlist"><svg width="16" height="16"></svg></button><button aria-label="More options"><svg width="16" height="16"></svg></button></div>';
  list.innerHTML = Array.from({ length: 400 }, (_, i) => row(i)).join('');
  main.append(list);
  window.__scroll = () => { let i = 400; return setInterval(() => { for (let n = 0; n < 4; n++) { list.firstElementChild.remove(); list.insertAdjacentHTML('beforeend', row(i++)); } }, 50); };
}`;

const browser = await openBrowser(findChrome());
const cpu = async (page) => Object.fromEntries((await page.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
const work = async (page, ms) => {
  const before = await cpu(page);
  await wait(ms);
  const after = await cpu(page);
  const perSecond = (name) => (after[name] - before[name]) * 1000 / (ms / 1000);
  return { script: perSecond('ScriptDuration'), style: perSecond('RecalcStyleDuration') + perSecond('LayoutDuration') };
};

const results = {};
const note = (name, value) => (results[name] ||= []).push(value);
try {
  for (let n = 0; n < runs; n++) {
    for (const scenario of ['normal', 'late-services']) {
      const page = await browser.open(scenario, { first: watch, slow: SLOW });
      await page.until('window.__tessReady && __seen.bar && __seen.library', 15000);
      const seen = await page.run('__seen');
      note(`${scenario}: bar appears (ms)`, seen.bar);
      note(`${scenario}: library appears (ms)`, seen.library);
      if (scenario === 'normal') {
        note('normal: home dial appears (ms)', seen.dial);
        note('normal: longest freeze while starting (ms)', Math.max(0, ...await page.run('__long')));
        await page.send('Performance.enable');
        await page.run(crowd);
        await wait(1500);
        const still = await work(page, 3000);
        note('playing, nothing touched: script (ms of each second)', still.script);
        note('playing, nothing touched: style and layout (ms of each second)', still.style);
        await page.run('window.__scrolling = __scroll(); 0');
        const moving = await work(page, 3000);
        note('scrolling a long list: script (ms of each second)', moving.script);
        note('scrolling a long list: style and layout (ms of each second)', moving.style);
      }
      page.close();
    }
  }
} finally { await browser.close(); }

const table = Object.fromEntries(Object.entries(results).map(([name, list]) => [name, { middle: Math.round(middle(list) * 10) / 10, lowest: Math.round(Math.min(...list) * 10) / 10, highest: Math.round(Math.max(...list) * 10) / 10 }]));
if (process.argv.includes('--json')) console.log(JSON.stringify(table));
else console.table(table);
