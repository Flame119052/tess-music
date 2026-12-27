// Run after tools/build.mjs. Use --stand-in to check all four fixtures in a separate Chrome process.
// Without the flag the fixtures run in an isolated frame on the Spotify DevTools page.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

function measure(css) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;left:-2000px;top:0;width:1400px;height:800px;visibility:hidden';
  document.body.append(frame);
  try {
    const doc = frame.contentDocument;
    doc.documentElement.className = 'tess';
    const style = doc.createElement('style');
    style.textContent = css;
    doc.head.append(style);
    const sizes = [];
    for (const name of ['Root', 'Root__top-container']) {
      for (const banner of [false, true]) {
        doc.body.innerHTML = '<div><div style="grid-area:nav;height:64px"></div>' +
          '<div id="Desktop_LeftSidebar_Id" style="grid-area:library;min-height:0"></div>' +
          '<div id="main-view" style="grid-area:page;min-height:0"></div>' +
          '<aside data-testid="now-playing-bar" style="grid-area:player;height:72px"></aside></div>';
        const grid = doc.body.firstChild;
        grid.className = name;
        grid.style.cssText = 'display:grid;height:800px;grid-template:' +
          (banner ? '"banner banner" auto ' : '') + '"nav nav" auto "library page" 1fr "player player" auto / 300px 1fr';
        sizes.push({ name, banner, heights: [...grid.children].slice(1,3).map(el=>el.offsetHeight) });
      }
    }
    return sizes;
  } finally { frame.remove(); }
}

const css = readFileSync(new URL('../theme/Tess/user.css', import.meta.url), 'utf8');
const script = '(' + measure.toString() + ')(' + JSON.stringify(css) + ')';
let sizes;
if (process.argv.includes('--stand-in')) {
  const { openBrowser, findChrome } = await import('./page/browser.mjs');
  const browser = await openBrowser(findChrome());
  try {
    const page = await browser.open('layout');
    sizes = await page.run(script);
    page.close();
  } finally { await browser.close(); }
} else {
  sizes = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('cdp.mjs', import.meta.url)), 'eval', script], { encoding: 'utf8' }));
}
assert.equal(sizes.length, 4);
for (const result of sizes) {
  console.log(result);
  assert.deepEqual(result.heights,[736,736]);
}
