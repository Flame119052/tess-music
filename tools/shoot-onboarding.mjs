// Pictures (and a film) of both sides of the welcome on the stand-in page, by really using it with a pointer.
// ONLY=dial,dj takes just those screens of side A.
// Usage: node tools/build.mjs && TESS_ART=<folder of .jpg covers> node tools/shoot-onboarding.mjs <out folder> [new|update|b] [1440x900|900x640|...] [film]
//        film writes frames and a list.txt: ffmpeg -f concat -i list.txt -vf fps=30 out.mp4
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findChrome, openBrowser } from './page/browser.mjs';

const [out, part = 'new', size = '1440x900', film] = process.argv.slice(2);
const only = process.env.ONLY?.split(','); // ONLY=dial,dj: just those screens of side A
if (!out) { console.error('usage: node tools/shoot-onboarding.mjs <out folder> [new|update|b] [1440x900] [film]'); process.exit(1); }
const [width, height] = size.split('x').map(Number);
mkdirSync(out, { recursive: true });
const SLOW = film ? 4 : 1; // a film is played in slow motion and sped up again, so a slow machine still gives a smooth one
const wait = (ms) => new Promise((r) => setTimeout(r, ms * SLOW));
const browser = await openBrowser(findChrome());
// Names for the stand-in's queue, so the demonstrations have what a real queue gives them. All made up.
const QUEUE = [['Salt Air', 'The Longshore'], ['Paper Lanterns', 'Ola Vey'], ['Night Bus', 'Ivy Arden'], ['Field Notes', 'Pale Hours'], ['Embers', 'Aldous'], ['Afterglow', 'Neve Ito'], ['Second Summer', 'Mara Kell'], ['Slow Ferry', 'The Longshore']];
// Stands in for a song's own video: its cover drifting in a tall frame, recorded here in the page.
const FILM = `(async () => {
  const art = document.querySelector('#tess-welcome .ob-still .ob-art'), c = document.createElement('canvas'), x = c.getContext('2d');
  c.width = 360; c.height = 640;
  const rec = new MediaRecorder(c.captureStream(30)), parts = [], done = new Promise((r) => { rec.onstop = r; });
  rec.ondataavailable = (e) => parts.push(e.data);
  rec.start();
  for (let i = 0; i < ${film ? 16 : 40}; i++) { x.drawImage(art, art.naturalWidth * (.3 - i * .003), art.naturalHeight * .2, art.naturalWidth * .45, art.naturalHeight * .8, 0, 0, 360, 640); await new Promise((r) => setTimeout(r, 40)); }
  rec.stop(); await done;
  const video = document.querySelector('#tess-welcome .ob-still video');
  video.src = URL.createObjectURL(new Blob(parts, { type: 'video/webm' })); video.muted = video.loop = true; video.playbackRate = ${film ? 0.25 : 1};
  await video.play();
  document.querySelector('#tess-welcome .ob-obj').classList.add('has-film');
})()`;
// The stand-in's own filler is unstyled; hide it so only what Tess draws is in the picture.
const TIDY = ['::-webkit-scrollbar { display: none }',
  '#Desktop_LeftSidebar_Id, .Root__right-sidebar-peek, #main { top: 56px !important; height: calc(100vh - 56px) !important }',
  '#main .main-view-container, #main .main-view-container__scroll-node { height: 100% !important }',
  '[data-testid="user-widget-link"], .lib-head-wrap, .main-topBar-container, #global-nav-bar > button, aside[data-testid="now-playing-bar"] { visibility: hidden !important }',
  '.tb-dj { display: none !important }'].join('');
try {
  const page = await browser.open(part === 'b' ? 'normal' : part === 'new' ? 'welcome' : 'whatsnew-auto');
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  let n = 0;
  const shot = async (name) => { if (film) return; const file = join(out, `${part}-${size}-${String(++n).padStart(2, '0')}-${name}.png`); writeFileSync(file, await page.screenshot()); console.log(file); };
  const mouse = (type, x, y, extra = {}) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
  const box = (sel, fx = 0.5, fy = 0.5) => page.run(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left + r.width * ${fx}, r.top + r.height * ${fy}]; })()`);
  const drag = async ([x, y], [x2, y2], steps = 14, mid) => {
    await mouse('mousePressed', x, y);
    for (let i = 1; i <= steps; i++) { await mouse('mouseMoved', x + (x2 - x) * i / steps, y + (y2 - y) * i / steps); await wait(28); }
    if (mid) await mid();
    await mouse('mouseReleased', x2, y2);
  };
  const click = async (sel) => { const [x, y] = await box(sel); await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); };
  const next = () => click('#tess-welcome .ob-next');
  if (!await page.until('window.__tessReady', 14000)) throw new Error(page.errors.join('\n'));
  await page.run(`document.head.insertAdjacentHTML('beforeend', ${JSON.stringify(`<style>${TIDY}</style>`)})`);
  await page.run(`(() => {
    Object.assign(Spicetify.Player.data.item.metadata, { title: 'Low Tide', artist_name: 'Mara Kell' });
    Spicetify.Player.data.nextItems = ${JSON.stringify(QUEUE)}.map(([title, artist_name], n) => ({ uri: 'spotify:track:q' + n, metadata: { title, artist_name, image_url: location.origin + '/art/' + 'fhibdecj'[n] + '.svg' } }));
    for (const redraw of Spicetify.Player.eventListeners.songchange) redraw({ data: Spicetify.Player.data });
  })()`);
  let filming;
  if (film) {
    // slowing the clock sets it back, which would play the opening again later on: let that finish and be gone first
    await page.until('document.querySelector("#tess-welcome .pressed, #tess-bar")');
    await wait(400);
    await page.run('for (const a of document.getAnimations()) a.cancel()');
    await page.send('Animation.enable');
    await page.send('Animation.setPlaybackRate', { playbackRate: 1 / SLOW });
    await page.run(`(() => { const later = setTimeout, frame = requestAnimationFrame, clock = performance.now.bind(performance), from = clock();
      const at = (t) => from + (t - from) / ${SLOW};
      window.setTimeout = (fn, ms = 0, ...rest) => later(fn, ms * ${SLOW}, ...rest);
      window.requestAnimationFrame = (fn) => frame(() => fn(at(clock()))); // the time Chrome passes is slowed already
      performance.now = () => at(clock()); })()`);
    const frames = join(out, `frames-${part}`);
    mkdirSync(frames, { recursive: true });
    let k = 0, on = true;
    const began = Date.now(), log = [];
    const loop = (async () => { while (on) { const at = Date.now() - began; const png = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 }); const file = `${String(++k).padStart(5, '0')}.jpg`; writeFileSync(join(frames, file), Buffer.from(png.data, 'base64')); log.push([file, at]); } })();
    filming = async () => { on = false; await loop; writeFileSync(join(frames, 'list.txt'), log.map(([f, at], i) => `file '${f}'\nduration ${(((log[i + 1]?.[1] ?? at + 100) - at) / 1000 / SLOW).toFixed(3)}`).join('\n')); };
  }
  if (part !== 'b') {
    if (!await page.until('document.getElementById("tess-welcome")', 14000)) throw new Error(`no tour: ${page.errors.join('\n')}`);
    await page.until('document.querySelector("#tess-welcome .pressed")', 9000);
    await wait(900);
    await shot('needle-dark');
    // take the arm by its head and carry it onto the record
    const [ax, ay] = await box('#tess-welcome .tn-arm', 0.5, 0.9), [bx, by] = await box('#tess-welcome .ob-obj', 0.72, 0.68);
    await drag([ax, ay], [bx, by], 16, async () => { if (!film) await shot('needle-held'); });
    await wait(1000);
    await shot('needle-landing');
    await wait(1900);
    await shot('needle-lit');
    const go = { look: async () => {
      const [x, y] = await box('#tess-welcome .ob-turn');
      for (const look of ['artwork', 'video', 'vinyl']) {
        if (look === 'artwork') await page.run('document.querySelector("#tess-welcome [data-v=cover]").click()');
        else await drag([x - 80, y], [x + 120, y], 10, async () => { if (look === 'video' && !film) await shot('look-mid-flip'); });
        await wait(1500);
        if (look === 'video') { await page.run(FILM); await wait(900); }
        await shot('look-' + look);
      }
    }, lyrics: async () => { await wait(2600); await click('#tess-welcome [data-line="2"]'); await wait(1500); await shot('lyrics'); },
    dial: async () => { await wait(900); await shot('dial'); const [x, y] = await box('#tess-welcome .ob-ring', 0.6, 0.4); await drag([x, y], [x - 330, y], 22); await wait(1300); await shot('dial-turned'); },
    run: async () => { await wait(1100); const [x, y] = await box('#tess-welcome .ob-strip', 0.3, 0.8), [x2] = await box('#tess-welcome .ob-strip', 0.62); await drag([x, y], [x2, y], 24); await wait(1000); await shot('run'); },
    dj: async () => { await wait(1300); await shot('dj'); await click('#tess-welcome .ob-dj-skip'); await wait(900); await click('#tess-welcome .ob-dj-skip'); await wait(1300); await shot('dj-skipped'); await click('#tess-welcome [data-dj="spotify"]'); await wait(900); await shot('dj-spotify'); await click('#tess-welcome [data-dj="tess"]'); await wait(600); },
    mini: async () => { await wait(1200); await shot('mini'); const [x, y] = await box('#tess-welcome .ob-mini'); await drag([x, y], [x - width * 0.1, y - height * 0.16], 18); await wait(900); await shot('mini-moved'); },
    window: async () => { await wait(1100); for (const key of ['circadian', 'sideLyrics']) await page.run(`(() => { const i = document.querySelector('#tess-welcome [data-key=${key}]'); if (i.checked) i.click(); })()`); await wait(900); await shot('window-off'); for (const key of ['circadian', 'sideLyrics']) await click(`#tess-welcome [data-key="${key}"]`); await wait(1000); await shot('window-on'); },
    done: async () => { await wait(1500); await shot('done'); await click('#tess-welcome .ob-flipside'); await wait(780); await shot('side-b-turning'); } };
    for (const name of part === 'new' ? ['look', 'lyrics', 'dial', 'run', 'dj', 'mini', 'window', 'done'] : ['look', 'lyrics', 'dial', 'run', 'dj', 'mini', 'done']) { await next(); if (only && !only.includes(name)) continue; await wait(film ? 700 : 300); await go[name](); }
  }
  if (part === 'b') {
    await wait(900);
    await page.run('__tess.debug.guide()');
    for (let i = 0; i < 18; i++) {
      if (!await page.until('!document.getElementById("tess-guide") || document.getElementById("tess-guide").classList.contains("on")', 9000)) throw new Error('side B is stuck');
      const id = await page.run('document.getElementById("tess-guide")?.dataset.step');
      if (!id) break;
      await wait(700);
      await shot(id);
      if (id === 'dial') { const [x, y] = await box('#tess-dial .td-wheel', 0.6, 0.7); await drag([x, y], [x - 260, y], 16); await wait(900); await shot('dial-tried'); }
      if (id === 'open') { await click('#tess-bar .tb-art'); await wait(1200); continue; }
      if (id === 'full') { await click('#tess-np .tn-look [data-look="vinyl"]'); await wait(1200); await shot('full-tried'); }
      await click('#tess-guide .tg-next');
      await wait(120);
    }
  }
  if (filming) await filming();
  if (page.errors.length) throw new Error(page.errors.join('\n'));
  page.close();
} finally {
  await browser.close();
}
