// Pictures of every screen of the welcome and What's New tour on the stand-in page, at 1440x900 and 900x640.
// Usage: node tools/build.mjs && TESS_ART=<folder of .jpg covers> node tools/shoot-onboarding.mjs <out folder>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findChrome, openBrowser } from './page/browser.mjs';

const out = process.argv[2];
if (!out) { console.error('usage: node tools/shoot-onboarding.mjs <out folder>'); process.exit(1); }
mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await openBrowser(findChrome());
// Stands in for a song's Canvas: the cover's colours drifting in a tall frame, recorded here in the page.
const FILM = `(async () => {
  const art = document.querySelector('#tess-welcome .ob-art');
  const c = document.createElement('canvas'); c.width = 360; c.height = 640; const x = c.getContext('2d');
  const rec = new MediaRecorder(c.captureStream(30)), parts = [];
  rec.ondataavailable = (e) => parts.push(e.data);
  const done = new Promise((r) => { rec.onstop = r; });
  rec.start();
  for (let i = 0; i < 20; i++) { x.drawImage(art, art.naturalWidth * (.4 - i * .004), art.naturalHeight * .2, art.naturalWidth * .45, art.naturalHeight * .8, 0, 0, 360, 640); await new Promise((r) => setTimeout(r, 40)); }
  rec.stop(); await done;
  const video = document.querySelector('#tess-welcome .ob-still video');
  video.src = URL.createObjectURL(new Blob(parts, { type: 'video/webm' })); video.muted = true; video.loop = true;
  await video.play();
  document.querySelector('#tess-welcome .ob-look').classList.add('has-film');
})()`;
const sizes = [[1440, 900], [900, 640]];
try {
  for (const [width, height] of sizes) {
    let n = 0;
    for (const [kind, scenario] of [['new', 'welcome'], ['update', 'whatsnew-auto']]) {
      const page = await browser.open(scenario);
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      if (!await page.until('window.__tessReady && document.getElementById("tess-welcome")', 14000)) throw new Error(`no tour: ${page.errors.join('\n')}`);
      // the stand-in's own scrollbar is not part of the tour
      await page.run(`document.head.insertAdjacentHTML('beforeend', '<style>::-webkit-scrollbar { display: none }</style>')`);
      // a queue of different covers, so the demonstrations have what a real queue gives them
      await page.run(`(() => {
        Spicetify.Player.data.nextItems = ['1', '2', '3', '5', '6', '7'].map((n) => ({ uri: 'spotify:track:' + n, metadata: { image_url: location.origin + '/art/' + n + '.svg' } }));
        for (const redraw of Spicetify.Player.eventListeners.songchange) redraw({ data: Spicetify.Player.data });
      })()`);
      await wait(600);
      const names = await page.run('[...document.querySelectorAll("#tess-welcome .ob-page")].map((p) => p.dataset.page)');
      for (let i = 0; i < names.length; i++) {
        const shots = names[i] === 'look' ? ['cover', 'canvas', 'vinyl'] : [''];
        for (const look of shots) {
          if (look) await page.run(`document.querySelector('#tess-welcome [data-v="${look}"]').click()`);
          if (look === 'canvas') await page.run(FILM);
          // long enough for the demonstration to be part of the way through
          await wait(names[i] === 'lyrics' ? 5600 : 2600);
          await page.run('document.activeElement?.blur()');
          await wait(250);
          const file = `${width}x${height}-${kind}-${String(++n).padStart(2, '0')}-${names[i]}${look ? '-' + ({ cover: 'artwork', canvas: 'video', vinyl: 'vinyl' })[look] : ''}.png`;
          writeFileSync(join(out, file), await page.screenshot());
          console.log(join(out, file));
        }
        if (i < names.length - 1) await page.run('document.querySelector("#tess-welcome .ob-next").click()');
      }
      if (page.errors.length) throw new Error(page.errors.join('\n'));
      page.close();
    }
  }
} finally {
  await browser.close();
}
