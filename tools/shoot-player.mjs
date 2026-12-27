// Pictures of the bar, Home, and the full-screen player on the stand-in Spotify, under three very different covers.
// Usage: node tools/build.mjs && node tools/shoot-player.mjs <folder> [label]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findChrome, openBrowser } from './page/browser.mjs';

const [out = '.build/player-shots', label = 'after'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const art = (body) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600">${body}</svg>`)}`;
const covers = {
  sky: art('<rect width="600" height="600" fill="#8fa9bc"/><path d="M80 0L330 420" stroke="#667" stroke-width="10"/><ellipse cx="340" cy="360" rx="90" ry="170" fill="#e9a9ad" transform="rotate(-24 340 360)"/><circle cx="300" cy="190" r="55" fill="#2b1d1a"/>'),
  neon: art('<rect width="600" height="600" fill="#12002e"/><circle cx="220" cy="240" r="200" fill="#ff1fa8"/><circle cx="430" cy="400" r="160" fill="#19f0ff"/>'),
  mono: art('<rect width="600" height="600" fill="#101010"/><circle cx="300" cy="300" r="190" fill="#d8d8d8"/><circle cx="300" cy="300" r="60" fill="#333"/>'),
};

const browser = await openBrowser(findChrome());
try {
  for (const [name, url] of Object.entries(covers)) {
    const page = await browser.open('lyrics-words');
    const shot = async (what) => writeFileSync(join(out, `${label}-${name}-${what}.png`), await page.screenshot());
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.until('window.__tessReady && document.getElementById("tess-bar")', 14000);
    await page.run(`(() => { const t = __fake.tracks.t1, url = ${JSON.stringify(url)};
      __fake.setTrack({ ...t, uri: 'spotify:track:shot', name: 'stupid song', metadata: { ...t.metadata, title: 'stupid song', artist_name: 'Olivia Rodrigo', album_title: 'you seem pretty sad for a girl so in love', image_xlarge_url: url }, album: { ...t.album, images: [{ url }] } });
      Spicetify.Player.seek(52000); })()`);
    await wait(2600);
    await shot('home');
    await page.run('document.querySelector("#tess-bar .tb-lyrics").click()');
    await wait(1200);
    await page.run('Spicetify.Player.pause(); Spicetify.Player.seek(1900); Spicetify.Player.play()');
    await wait(500);
    await shot('full');
    await page.run('document.querySelector("#tess-np .tn-q").click()');
    await wait(1500);
    await shot('queue');
    page.close();
  }
} finally { browser.close(); }
console.log(`pictures in ${out}`);
