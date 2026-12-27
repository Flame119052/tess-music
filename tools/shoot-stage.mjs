// Pictures of the full-screen player on the stand-in page, with generated covers. Build first.
// node tools/shoot-stage.mjs stills <folder> [regex]   every look, mode and window size
// SWIFTSHADER=1 draws the real 3D record in software on a machine with no graphics card; without it, that machine
// shows the plain fallback.
// node tools/shoot-stage.mjs moves  <folder> [regex]   a sheet of frames of each transition (needs ffmpeg)
import { findChrome, openBrowser } from './page/browser.mjs';
import { setTimeout as wait } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [kind = 'stills', out = '.build/stage/shots', filter = ''] = process.argv.slice(2);
const wanted = (name) => new RegExp(filter).test(name);
mkdirSync(out, { recursive: true });
const SIZES = { small: [800, 600], normal: [1440, 900], large: [2560, 1440] };
const noGL = `for (const C of [HTMLCanvasElement, window.OffscreenCanvas].filter(Boolean)) {
  const get = C.prototype.getContext;
  C.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : get.call(this, t, ...a); };
} window.Worker = undefined;`;
const tap = (s) => `document.querySelector(${JSON.stringify(s)}).click()`;
const look = (l) => tap(`#tess-np .tn-look [data-look=${l}]`);

const browser = await openBrowser(findChrome());
async function open(scenario, size, options) {
  const page = await browser.open(scenario, options);
  const [width, height] = SIZES[size];
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  if (!await page.until('window.__tessReady && document.querySelector(".tess-side-look")', 20000)) throw Error('no start ' + page.errors);
  await wait(700);
  return page;
}
// Two pages side by side: faster, without crowding out other work on the machine.
const jobs = [];
const still = (name, ...rest) => { if (wanted(name)) jobs.push(() => shootStill(name, ...rest)); };
const move = (name, ...rest) => { if (wanted(name)) jobs.push(() => shootMove(name, ...rest)); };
async function shootStill(name, scenario, size, steps, options) {
  const page = await open(scenario, size, options);
  for (const s of steps) { await page.run(s + ';0'); await wait(900); }
  // Until the drawn record is ready a plain one stands in for it, for seconds on a machine with no graphics card.
  const drawn = `[...document.querySelectorAll(document.getElementById('tess-np')?.checkVisibility() ? '#tess-np .tn-wax' : '.tess-cover-wrap .tn-wax')].every(w => !w.checkVisibility({ opacityProperty: true }) || w.parentElement.classList.contains('pressed'))`;
  if (!await page.until(drawn, 25000)) console.log(name, 'THE RECORD WAS NEVER DRAWN');
  await wait(1000);
  writeFileSync(join(out, name + '.png'), await page.screenshot());
  console.log(name, page.errors.length ? page.errors : '');
  page.close();
}
// The page's timers and animations stand still while each frame is taken, so a slow machine still gets true ones.
const HOLD = `{ const later = window.setTimeout; let held = [];
  window.setTimeout = (f, ms, ...a) => window.__hold && ms >= 200 ? held.push(f) + 1e6 : later(f, ms, ...a); }`;
async function shootMove(name, scenario, before, action, { size = 'normal', at = [40, 110, 190, 280, 390, 510], options } = {}) {
  const page = await open(scenario, size, { first: HOLD, ...options });
  for (const s of before) { await page.run(s + ';0'); await wait(1000); }
  const dir = mkdtempSync(join(tmpdir(), 'tess-move-'));
  await page.send('Animation.enable');
  await page.send('Animation.setPlaybackRate', { playbackRate: 0 });
  await page.run(`(async () => { const old = new Set(document.getAnimations()); __hold = true; ${action};
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    window.__held = document.getAnimations().filter(a => !old.has(a)); })()`);
  for (const [i, t] of at.entries()) {
    await page.run(`for (const a of __held) a.currentTime = ${t}; new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(0))))`);
    writeFileSync(join(dir, i + '.png'), await page.screenshot());
  }
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', join(dir, '%d.png'), '-vf', 'scale=720:-1,tile=2x3:padding=6', '-frames:v', '1', join(out, name + '.png')]);
  rmSync(dir, { recursive: true });
  console.log(name, page.errors.length ? page.errors : '');
  page.close();
}
const song = (art) => `__fake.setTrack({ ...Spicetify.Player.data.item, uri: 'spotify:track:n1', name: 'Another Song', metadata: { ...Spicetify.Player.data.item.metadata, title: 'Another Song', image_xlarge_url: location.origin + '/art/${art}.svg' } })`;
const np = tap('.tb-art'), lyr = tap('.tn-lyr'), q = tap('.tn-q');
try {
  const NEXT = song('2');
  if (kind === 'stills') {
    for (const size of Object.keys(SIZES)) {
      still(`${size}-artwork-lyrics`, 'long-queue', size, [np, look('cover')]);
      still(`${size}-artwork`, 'long-queue', size, [np, look('cover'), lyr]);
      still(`${size}-vinyl-lyrics`, 'long-queue', size, [np, look('vinyl')]);
      still(`${size}-vinyl`, 'long-queue', size, [np, look('vinyl'), lyr]);
      still(`${size}-queue`, 'long-queue', size, [np, q]);
      still(`${size}-video`, 'canvas', size, [np, look('canvas')]);
      still(`${size}-video-alone`, 'canvas', size, [np, look('canvas'), lyr]);
    }
    for (const art of ['light', 'dark', 'photo']) for (const l of ['cover', 'vinyl']) still(`${art}-${l}`, 'long-queue', 'normal', [np, look(l), song(art), 'new Promise(r => setTimeout(r, 1800))']);
    // The stand-in's video has no picture of its own, so a test pattern shows where it plays.
    const FILM = `document.head.insertAdjacentHTML('beforeend', '<style>#tess-np .tn-cover video { background: linear-gradient(160deg, #1d3b4a, #b5653a 55%, #f0d9a8) }</style>')`;
    still('film', 'canvas', 'normal', [np, look('canvas'), FILM]);
    still('film-tall', 'canvas', 'normal', [np, look('canvas'), FILM, `document.getElementById('tess-np').classList.add('no-lyrics')`]);
    still('film-tall-small', 'canvas', 'small', [np, look('canvas'), FILM, `document.getElementById('tess-np').classList.add('no-lyrics')`]);
    still('panel-vinyl', 'long-queue', 'normal', [tap('.tess-side-look [data-look=vinyl]')]);
    still('paused-vinyl', 'long-queue', 'normal', [np, look('vinyl'), lyr, '__fake.setPaused(true)']);
    still('paused-artwork', 'long-queue', 'normal', [np, look('cover'), '__fake.setPaused(true)']);
    still('long-title', 'long-title', 'small', [np, look('vinyl')]);
    still('no-art', 'no-art', 'normal', [np, look('vinyl')]);
    still('no-lyrics-vinyl', 'lyrics-none', 'normal', [np, look('vinyl')]);
    still('reduced-vinyl', 'long-queue', 'normal', [np, look('vinyl')], { reduced: true });
    still('reduced-queue', 'long-queue', 'normal', [np, q], { reduced: true });
    still('no-webgl-vinyl', 'long-queue', 'normal', [np, look('vinyl')], { first: noGL });
    // Without a worker the page owns the drawing context, so it can be taken away before the record changes size.
    still('webgl-lost-vinyl', 'long-queue', 'normal', [np, look('vinyl'), `for (const g of __gls) g.getExtension('WEBGL_lose_context').loseContext()`, lyr], { first: `
      window.Worker = undefined; window.__gls = []; const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (t, ...a) { const c = get.call(this, t, ...a); if (/webgl/.test(t) && c && !__gls.includes(c)) __gls.push(c); return c; };` });
  } else {
    move('open-artwork', 'long-queue', [np, look('cover'), tap('.tn-close')], np);
    move('open-vinyl', 'long-queue', [np, look('vinyl'), tap('.tn-close')], np);
    move('close-vinyl', 'long-queue', [np, look('vinyl')], tap('.tn-close'));
    move('artwork-to-vinyl', 'long-queue', [np, look('cover')], look('vinyl'));
    move('lyrics-off', 'long-queue', [np, look('vinyl')], lyr);
    move('lyrics-to-queue', 'long-queue', [np, look('cover')], q);
    move('vinyl-to-queue', 'long-queue', [np, look('vinyl')], q);
    move('queue-to-lyrics', 'long-queue', [np, look('cover'), q], lyr);
    move('close-queue', 'long-queue', [np, look('cover'), q], tap('.tn-close'));
    move('next-vinyl', 'long-queue', [np, look('vinyl')], NEXT);
  }
  await Promise.all(Array.from({ length: 2 }, async () => { while (jobs.length) await jobs.shift()(); }));
} finally { await browser.close(); }
