// Tess must keep working when a part of Spotify is missing, failing or late (#235). Runs the built theme on a stand-in
// Spotify page in headless Chrome, several pages at once. Build first: node tools/build.mjs
// Run: node tools/test-page.mjs   (about 20 s; set CHROME to pick the browser, SHOTS=<folder> to keep screenshots,
// SLOW=6 to slow the page down to about the speed of GitHub's machines, ONLY='<words|words>' to run just those tests)
// Run with --list to print matching runnable names without building the theme or starting Chrome.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { judge, measureSource } from './size-check.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Waits, then lets every running transition finish: how long one takes depends on the machine.
const settle = async (page, ms) => {
  await wait(ms);
  await page.run(`(async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const moving = document.getAnimations().filter((a) => a instanceof CSSTransition && a.playState === 'running');
      if (!moving.length) return;
      await Promise.all(moving.map((a) => a.finished.catch(() => {})));
    }
  })()`);
};
// The welcome (side A) and the walk round the real controls (side B)
const SCREENS = ['needle', 'look', 'lyrics', 'dial', 'run', 'dj', 'mini', 'window'];
const onScreen = 'document.getElementById("tess-welcome").dataset.page';
const nextScreen = 'document.querySelector("#tess-welcome .ob-next").click()';
const stepAt = 'document.getElementById("tess-guide")?.dataset.step';
const stepReady = 'document.getElementById("tess-guide")?.classList.contains("on")';
// everything the stand-in was asked to do that a listener would hear or find changed
const ACCOUNT = 'JSON.stringify({ logs: (__fake.logs || []).filter((l) => /^(play|pause|togglePlay|toggle|next|back|seek|skipTo|set|increase|decrease|LibraryAPI\\.(add|remove)|PlayerAPI|addToQueue|Spicetify\\.addToQueue|playlistAdd|playUri|clipboard|origin\\.play|spotify-miniplayer|mini\\.fetch|devices-button|queue-button|dj-stock)/.test(l)), paused: __fake.state.paused })';
// a real pointer, as Chrome sends it
const hands = (page) => {
  const mouse = (type, x, y) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const box = (sel, fx = 0.5, fy = 0.5) => page.run(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left + r.width * ${fx}, r.top + r.height * ${fy}]; })()`);
  const drag = async ([x, y], [x2, y2]) => {
    await mouse('mousePressed', x, y);
    for (let i = 1; i <= 8; i++) await mouse('mouseMoved', x + (x2 - x) * i / 8, y + (y2 - y) * i / 8);
    await mouse('mouseReleased', x2, y2);
  };
  const click = async (sel) => { const at = await box(sel); await mouse('mousePressed', ...at); await mouse('mouseReleased', ...at); };
  return { box, drag, click };
};
const dragArm = (page, sel, toAngle) => page.run(`(() => {
  const arm = document.querySelector('${sel}');
  const p = arm.parentElement.getBoundingClientRect();
  const w = arm.clientWidth, h = arm.clientHeight;
  const cs = getComputedStyle(arm);
  const left = parseFloat(cs.left) || (p.width - w), top = parseFloat(cs.top) || 0;
  const cx = p.left + left + w / 2, cy = p.top + top + h * 0.1;
  const now = parseFloat((arm.style.transform.match(/-?[\\d.]+/) || [-28])[0]);
  const at = (a) => ({ clientX: cx - 80 * Math.sin(a * Math.PI / 180), clientY: cy + 80 * Math.cos(a * Math.PI / 180) });
  const fire = (type, pt) => arm.dispatchEvent(new PointerEvent(type, { ...pt, pointerId: 1, bubbles: true, cancelable: true }));
  fire('pointerdown', at(now));
  fire('pointermove', at(${toAngle}));
  fire('pointerup', at(${toAngle}));
})()`);
const holdArm = (page, sel, toAngle) => page.run(`(() => {
  const arm = document.querySelector('${sel}');
  const p = arm.parentElement.getBoundingClientRect();
  const w = arm.clientWidth, h = arm.clientHeight;
  const cs = getComputedStyle(arm);
  const left = parseFloat(cs.left) || (p.width - w), top = parseFloat(cs.top) || 0;
  const cx = p.left + left + w / 2, cy = p.top + top + h * 0.1;
  const now = parseFloat((arm.style.transform.match(/-?[\\d.]+/) || [-28])[0]);
  const at = (a) => ({ clientX: cx - 80 * Math.sin(a * Math.PI / 180), clientY: cy + 80 * Math.cos(a * Math.PI / 180) });
  const fire = (type, pt) => arm.dispatchEvent(new PointerEvent(type, { ...pt, pointerId: 1, bubbles: true, cancelable: true }));
  fire('pointerdown', at(now));
  fire('pointermove', at(${toAngle}));
})()`);
const releaseArm = (page, sel) => page.run(`document.querySelector('${sel}').dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true, cancelable: true }))`);
const armMove = (page, sel, pointerId, toAngle) => page.run(`(() => {
  const arm = document.querySelector('${sel}');
  const p = arm.parentElement.getBoundingClientRect();
  const w = arm.clientWidth, h = arm.clientHeight;
  const cs = getComputedStyle(arm);
  const left = parseFloat(cs.left) || (p.width - w), top = parseFloat(cs.top) || 0;
  const cx = p.left + left + w / 2, cy = p.top + top + h * 0.1;
  const a = ${toAngle} * Math.PI / 180;
  arm.dispatchEvent(new PointerEvent('pointermove', { clientX: cx - 80 * Math.sin(a), clientY: cy + 80 * Math.cos(a), pointerId: ${pointerId}, bubbles: true, cancelable: true }));
})()`);
const armUp = (page, sel, pointerId) => page.run(`document.querySelector('${sel}').dispatchEvent(new PointerEvent('pointerup', { pointerId: ${pointerId}, bubbles: true, cancelable: true }))`);
const armState = (page, sel) => page.run(`(() => {
  const a = document.querySelector('${sel}');
  const m = a.style.transform.match(/-?[\\d.]+/);
  return { held: a.classList.contains('held'), angle: m ? parseFloat(m[0]) : null, paused: __fake.state.paused, logs: __fake.logs.slice() };
})()`);
const armInsidePanel = (page, sel) => page.run(`(() => {
  const p = document.querySelector('.Root__right-sidebar-peek').getBoundingClientRect();
  const a = document.querySelector('${sel}').getBoundingClientRect();
  return { panel: { left: p.left, right: p.right, top: p.top, bottom: p.bottom }, arm: { left: a.left, right: a.right, top: a.top, bottom: a.bottom } };
})()`);
const clickAt = async (page, x, y) => {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
};
const hoverSleeve = async (page, name) => {
  for (let i = 0; i < 5; i++) {
    const r = await page.run(`(() => {
      const s = [...document.querySelectorAll('.ts-shelfrow .ts-sleeve')].find((n) => n.dataset.name === ${JSON.stringify(name)});
      if (!s) return null;
      const b = s.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    })()`);
    if (!r) return false;
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
    await settle(page, 140);
    if (await page.run(`[...document.querySelectorAll('.ts-shelfrow .ts-sleeve')].some((n) => n.dataset.name === ${JSON.stringify(name)} && n.matches(':hover'))`)) return true;
  }
  return false;
};
// The average colour the screen shows in a part of the page.
const colourAt = async (page, { x, y, w, h }) => {
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  return page.run(`(async () => {
    const i = new Image(); i.src = 'data:image/png;base64,${data}'; await i.decode();
    const c = document.createElement('canvas'); c.width = c.height = 1;
    const s = i.width / innerWidth, g = c.getContext('2d');
    g.drawImage(i, ${x} * s, ${y} * s, ${w} * s, ${h} * s, 0, 0, 1, 1);
    return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3);
  })()`);
};
const openArtist = async (page) => {
  await page.run('__fake.setPath("/artist/art1")');
  assert.ok(await page.until('document.documentElement.classList.contains("tess-artist") && document.querySelector(".tess-hero-bg")', 6000), 'the artist header is up');
};
// Each block under the header of an artist page: where it is and what paints it.
const artistBlocks = `[...document.querySelectorAll('[data-testid="artist-page"] .contentSpacing:not([data-testid="action-bar"]) > *')].filter((n) => n.childElementCount || n.textContent.trim()).map((n) => {
  const r = n.getBoundingClientRect(), s = getComputedStyle(n);
  return { left: Math.round(r.left), width: Math.round(r.width), top: Math.round(r.top), bottom: Math.round(r.bottom), radius: s.borderTopLeftRadius, painted: s.backgroundColor === 'rgb(40, 40, 42)' && s.backgroundImage === 'none' };
})`;
// WCAG contrast of an element's text (or icon) colour against what is really painted behind it: the text is made
// invisible, the screen is captured, and the pixels under it are read. `part` is a pseudo-element such as ::placeholder.
const contrast = (page, selector, part = '') => (async () => {
  const q = JSON.stringify(selector);
  const seen = await page.run(`(() => {
    const n = document.querySelector(${q});
    if (!n) return null;
    const ink = getComputedStyle(n, ${JSON.stringify(part || null)}).color;
    const r = n.getBoundingClientRect();
    const hide = document.createElement('style');
    hide.id = '__ink';
    hide.textContent = ${part
      ? `'${selector.replaceAll("'", "\\'")}${part} { color: transparent !important; }'`
      : `'${selector.replaceAll("'", "\\'")}, ${selector.replaceAll("'", "\\'")} * { color: transparent !important; text-shadow: none !important; transition: none !important; fill: transparent !important; stroke: transparent !important; caret-color: transparent !important; }'`};
    document.head.appendChild(hide);
    return { ink, rect: { x: r.left, y: r.top, w: r.width, h: r.height }, width: innerWidth };
  })()`);
  assert.ok(seen && seen.rect.w > 0 && seen.rect.h > 0, `${selector} is on screen`);
  await page.run('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  const shot = (await page.screenshot()).toString('base64');
  return page.run(`(async () => {
    const img = new Image();
    img.src = 'data:image/png;base64,${shot}';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    const k = img.width / ${seen.width};
    const r = ${JSON.stringify(seen.rect)};
    const d = x.getImageData(Math.max(0, r.x * k), Math.max(0, r.y * k), Math.max(1, r.w * k), Math.max(1, r.h * k)).data;
    const bg = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) bg[j] += d[i + j] / (d.length / 4);
    const [red, green, blue, alpha = 1] = '${seen.ink}'.match(/[\\d.]+/g).map(Number);
    const ink = [red, green, blue].map((v, j) => v * alpha + bg[j] * (1 - alpha));
    const lum = (rgb) => rgb.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((t, v, j) => t + v * [0.2126, 0.7152, 0.0722][j], 0);
    const [hi, lo] = [lum(ink), lum(bg)].sort((a, b) => b - a);
    document.getElementById('__ink')?.remove();
    return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
  })()`);
})();
const readable = async (page, what, least = 4.5, part = '') => {
  const ratio = await contrast(page, what, part);
  assert.ok(ratio >= least, `${what}${part} reads at ${ratio}:1, needs ${least}:1`);
};
// ---------- every Tess control does its own job and nothing else ----------
// What would be heard or seen as a change: the music moving, or another page opening.
const MOVED = /^(next|back|togglePlay|play$|play |pause|playUri|seek|skipTo|origin\.play|PlayerAPI\.play|addToQueue|PlayerAPI\.addToQueue|toggleShuffle|toggleRepeat|setShuffle|setRepeat|push|goBack|queue-button|devices-button|dj-button|spotify-miniplayer|saved|hid)\b/;
// Spotify's own corner of its bar as it really is: the save button is marked, and "Hide in this playlist", which skips
// the song, can stand before it.
const spotifyCorner = (page, label = 'Add to Liked Songs') => page.run(`(() => {
  const w = document.querySelector('[data-testid="now-playing-widget-v2"]');
  const press = (b, f) => b.addEventListener('click', f);
  w.innerHTML = '<button aria-label="Hide in this playlist"></button><button data-testid="add-button" aria-checked="false" aria-label="${label}"></button>';
  press(w.firstChild, () => { (__fake.logs ||= []).push('hid'); Spicetify.Player.next(); });
  press(w.lastChild, () => { (__fake.logs ||= []).push('saved'); });
})()`);
// Where a press on each edge and the middle of a control really lands.
const covered = (page, selector) => page.run(`(() => {
  const n = document.querySelector(${JSON.stringify(selector)}), r = n.getBoundingClientRect();
  return [['centre', .5, .5], ['top', .5, .15], ['bottom', .5, .85], ['left', .15, .5], ['right', .85, .5]].flatMap(([name, x, y]) => {
    const hit = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y);
    return n === hit || n.contains(hit) ? [] : [name + ' is under ' + (hit?.outerHTML.slice(0, 80) || 'nothing')];
  });
})()`);
const pressed = async (page, selector) => {
  const at = await page.run(`(() => {
    const n = document.querySelector(${JSON.stringify(selector)});
    if (!n?.checkVisibility({ visibilityProperty: true })) return null;
    const r = n.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  assert.ok(at, `${selector} is on screen`);
  const before = await page.run('(__fake.logs || []).length');
  await clickAt(page, at.x, at.y);
  await page.run('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  await wait(80);
  return (await page.run(`(__fake.logs || []).slice(${before})`)).filter((l) => MOVED.test(l)).map((l) => l.split(' ')[0]);
};
const only = process.env.ONLY && new RegExp(process.env.ONLY, 'i');
const shardMatch = /^(\d+)\/(\d+)$/.exec(process.env.SHARD || '');
const shard = shardMatch ? { index: Number(shardMatch[1]) - 1, total: Number(shardMatch[2]) } : null;

function pageTests() {
  let testIdx = 0;
  const webglOnly = !!process.env.WEBGL_ONLY;
  const changes = (logs) => logs.filter((line) => !line.includes('/color-lyrics/'));
  const it = (name, scenario, run, { errors = true, first = '', reduced = false, needs = true, webgl = false } = {}) => {
    const idx = testIdx++;
    if (shard && idx % shard.total !== shard.index) return;
    if (webglOnly && !webgl) return;
    if (only && !only.test(name)) return;
    const ok = needs && (!webgl || process.platform !== 'linux' || !!process.env.SWIFTSHADER);
    return { name, scenario, run, errors, first, reduced, ok };
  };
  // A shard starts its slow cases first, while its other tabs still have work.
  const slow = (...args) => {
    const slowCase = it(...args);
    if (slowCase) slowCase.slow = true;
    return slowCase;
  };

  const unloadWithArmHeld = async (page, sel) => {
    const songBeforeUnload = await armState(page, sel);
    // The preceding seek can leave the arm at 20 degrees. Drag well away from its actual position.
    await holdArm(page, sel, songBeforeUnload.angle < 14 ? 32 : -30);
    const held = await armState(page, sel);
    assert.ok(held.held && Math.abs(held.angle - songBeforeUnload.angle) > 5, 'the arm moved away from the song');
    await page.run(`window.__arm = document.querySelector('${sel}')`);
    await page.run('__tess.dispose()');
    await page.run(oneFrame);
    const afterUnload = await page.run(`(() => {
      const a = window.__arm, m = a.style.transform.match(/-?[\\d.]+/);
      return { held: a.classList.contains('held'), angle: m ? parseFloat(m[0]) : null, paused: __fake.state.paused, logs: __fake.logs.filter((l) => /^(pause|play|seek)/.test(l)) };
    })()`);
    assert.equal(afterUnload.held, false, 'unload lets go');
    assert.equal(afterUnload.paused, false, 'unload changes nothing about playback');
    assert.deepEqual(changes(afterUnload.logs), [], 'unload does not seek or pause');
    assert.ok(Math.abs(afterUnload.angle - songBeforeUnload.angle) < 5 && Math.abs(afterUnload.angle - held.angle) > 4, `unload puts the arm back where the song is (${songBeforeUnload.angle} -> ${afterUnload.angle})`);
  };

  const title = 'document.querySelector("#tess-bar .tb-title span").textContent';
  // where the n-th letter of a line made of several text pieces is, as a Range wants it
  const letterAt = `((line, n) => { const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT); let node; while ((node = walk.nextNode()) && n > node.length) n -= node.length; return [node, n]; })`;
  // The CSS box is visible before ResizeObserver draws the first frame into the canvas.
  const shelfDrawn = `(() => {
    const canvas = document.querySelector('#tess-shelf .sh-stage canvas');
    return canvas?.clientWidth > 100 && canvas.width === Math.round(canvas.clientWidth * Math.min(2, devicePixelRatio))
      && canvas.height === Math.round(canvas.clientHeight * Math.min(2, devicePixelRatio));
  })()`;
  const rows = 'document.querySelectorAll("#tess-timeline .tt-item").length';
  // Loading listening history starts a writer and can reorder the Dial after the first library read.
  const homeReady = async (page) => {
    assert.ok(await page.until('!!window.__tessListening?.store?.ready', 10000));
    await page.run('__tessListening.store.ready.then(() => true)');
    assert.ok(await page.until(homeRead, 10000));
  };
  const homeRead = '__tessHome.debug.reads().dial !== "pending"';
  const windows = { first: "Object.defineProperty(navigator, 'platform', { value: 'Win32' })" };
  const shown = (what) => `document.querySelector('${what}').checkVisibility()`;
  const lyricLines = 'document.querySelectorAll("#tess-np .tn-line").length';
  const barWatch = `window.__barAt = 0;
    new MutationObserver(() => { if (!window.__barAt && document.getElementById('tess-bar')) window.__barAt = performance.now(); })
      .observe(document, { childList: true, subtree: true });`;
  // One frame after the change, as the page draws it: placement runs in the animation frame the mutation schedules.
  const oneFrame = `(async () => { await Promise.resolve(); await new Promise((r) => requestAnimationFrame(r)); })()`;
  // Sends an event / change and waits for the first frame where the check is true, reporting frames and ms.
  const frameTime = (page, action, check, limit = 15) => page.run(`(async () => {
    const t0 = performance.now();
    ${action};
    let frames = 0, ok = false;
    while (frames < ${limit}) {
      await new Promise((r) => requestAnimationFrame(r));
      frames++;
      try { ok = !!(${check}); } catch { ok = false; }
      if (ok) break;
    }
    return { ok, frames, ms: performance.now() - t0 };
  })()`);
  const atRate = async (page, rate, action, check) => {
    await page.send('Emulation.setCPUThrottlingRate', { rate });
    const res = await frameTime(page, action, check);
    res.rate = rate;
    return res;
  };
  const expectNextFrame = (res, label, maxFrames = 2) => {
    if (process.env.TIMINGS) console.log(`#279 ${label} @${res.rate || 1}x: ${res.frames} frame(s), ${res.ms.toFixed(1)} ms`);
    assert.ok(res.ok, `${label}: reached the screen (${res.frames} frames, ${res.ms.toFixed(1)} ms)`);
    assert.ok(res.frames <= maxFrames, `${label}: next drawn frame (${res.frames} frames, ${res.ms.toFixed(1)} ms)`);
    return res;
  };
  const track4 = JSON.stringify({ type: 'track', uri: 'spotify:track:t4', name: 'Fresh Song', duration: { milliseconds: 180000 }, artists: [{ name: 'Fresh Artist', uri: 'spotify:artist:art9' }], album: { uri: 'spotify:album:alb4', images: [{ url: '/art/4.svg' }] }, release: { isoString: '2024-01-01T00:00:00Z' } });
  // Does this change to the page schedule placement work? Asked before anything else on the page can run: observers answer
  // at the end of the current step, so other work Tess does meanwhile cannot be mistaken for it.
  const schedules = (change) => `(async () => {
    while (__tess.debug.pending().queued) await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    ${change};
    await Promise.resolve(); await Promise.resolve();
    return __tess.debug.pending().queued;
  })()`;
  const openSettings = async (page) => {
    await page.run('__fake.setPath("/preferences")');
    assert.ok(await page.until('document.querySelector("[data-tess-set] > .tess-set-nav [aria-current]")', 3000), 'Settings is up');
  };
  const size = (page, width) => page.send('Emulation.setDeviceMetricsOverride', { width, height: { 1920: 1080, 1440: 900, 1100: 750, 800: 600 }[width], deviceScaleFactor: 1, mobile: false });
  // the colour of the page at named points, read from a screenshot
  const sample = async (page, points) => {
    const shot = (await page.screenshot()).toString('base64');
    return page.run(`(async () => {
      const i = new Image(); i.src = 'data:image/png;base64,${shot}'; await i.decode();
      const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
      const x = c.getContext('2d'); x.drawImage(i, 0, 0);
      return Object.fromEntries(Object.entries(${points}).map(([k, p]) => [k, [...x.getImageData(p[0], p[1], 1, 1).data].slice(0, 3)]));
    })()`);
  };
  const playCover = (page, colour, n) => page.run(`(() => {
    const c = document.createElement('canvas'); c.width = c.height = 300;
    const x = c.getContext('2d'); x.fillStyle = '${colour}'; x.fillRect(0, 0, 300, 300);
    const t = __fake.tracks.t1, url = c.toDataURL();
    __fake.setTrack({ ...t, uri: 'spotify:track:c${n}', metadata: { ...t.metadata, image_xlarge_url: url }, album: { ...t.album, images: [{ url }] } });
  })()`);
  const openPlayer = async (page) => {
    await page.run('document.querySelector("#tess-bar .tb-lyrics").click()');
    assert.ok(await page.until('document.getElementById("tess-np").classList.contains("open")', 1500), 'the full-screen player opens');
  };

  const openQueue = async (page) => {
    await openPlayer(page);
    await page.run('document.querySelector("#tess-np .tn-q").click()');
    assert.ok(await page.until('document.querySelector("#tess-np .tn-card[data-when=now]")?.checkVisibility()', 3000), 'the queue opens');
  };
  // how far the song playing is from the middle of the window
  const offCentre = '(() => { const n = document.querySelector("#tess-np .tn-card[data-when=now]"); const t = n.closest(".tn-track"); return n.offsetLeft + n.offsetWidth / 2 - t.scrollLeft - t.clientWidth / 2; })()';
  const sideBtn = (look) => `document.querySelector('.tess-cover-wrap .tess-side-look button[data-look=${look}]')`;
  const sideReady = async (page) => assert.ok(await page.until(`${sideBtn('cover')}?.checkVisibility()`, 4000), 'the panel switcher is there');
  const sideState = `(() => {
    const w = document.querySelector('.tess-cover-wrap'), v = w.querySelector('video');
    const checked = (root) => document.querySelector(root + ' button[aria-checked="true"]')?.dataset.look;
    return { video: w.querySelector('.tess-side-cover').classList.contains('has-canvas') && !!v.getAttribute('src'), record: w.classList.contains('vinyl'), loaded: !!v.getAttribute('src'), panel: checked('.tess-side-look'), full: checked('#tess-np .tn-look') };
  })()`;
  // Spotify's related music videos row, as its own code builds it, with its own style rules: every card 210px wide.
  const videoRow = (page, count, label = 'Related music videos') => page.run(`(() => {
    document.getElementById('videos-css') || document.head.insertAdjacentHTML('beforeend', '<style id="videos-css">.sp-vid{margin-inline-start:-8px;margin-bottom:300px;--full-bleed-gap:16px}.sp-vid h2{padding-inline-start:var(--full-bleed-gap)}.sp-shelf{display:flex;overflow-x:auto}.sp-grid{display:flex;gap:16px;margin:0;padding-inline-start:2px}.sp-card{width:210px;margin-inline:-8px}.sp-art{width:100%;aspect-ratio:16/9;background:hsl(200 50% 45%);border-radius:8px}</style>');
    document.querySelector('.sp-vid')?.remove();
    const rows = Array.from({ length: ${count} }, (_, i) => '<div role="row"><div role="gridcell"><div class="sp-card" data-carousel-item="true" role="presentation"><div data-video-preview-card="true"><div class="sp-art"></div><p>Video ' + (i + 1) + '</p></div></div></div></div>').join('');
    document.querySelector('.npv-col').insertAdjacentHTML('beforeend', '<div class="sp-vid"><div><h2>${label}</h2></div><div role="presentation"><div class="sp-shelf"><div><div role="grid" class="sp-grid" aria-label="${label}">' + rows + '</div></div></div></div></div>');
    document.querySelector('.sp-vid').scrollIntoView({ block: 'center' });
  })()`);
  // the cards' widths against the space the row has, and whether the block is on screen
  const videoSizes = `(() => {
    const sec = document.querySelector('.sp-vid'), shelf = sec.querySelector('.sp-shelf'), box = shelf.getBoundingClientRect();
    const cards = [...sec.querySelectorAll('[data-video-preview-card]')].map((c) => c.getBoundingClientRect());
    // Spotify indents the heading by 16px; the cards keep the same edge on both sides
    const room = box.width - 32, edge = (cards[0]?.left ?? 0) - box.left;
    return { shown: sec.checkVisibility(), room, edge, widths: cards.map((c) => Math.round(c.width)), wholly: cards.filter((c) => c.left >= box.left - 1 && c.right <= box.right + 1).length, more: shelf.scrollWidth - shelf.clientWidth };
  })()`;
  // Spotify's miniplayer, or Tess's own floating one: whichever window is open now
  const pipDoc = 'document.querySelector(".fake-pip")?.contentDocument';
  const miniRoot = `${pipDoc}?.querySelector('.tess-mini')?.shadowRoot`;
  const mm = (sel) => `${miniRoot}?.querySelector('${sel}')`;
  const openSpotifyMini = async (page) => {
    await page.run('document.querySelector(\'[data-testid="pip-toggle-button"]\').click()');
    assert.ok(await page.until(`${mm('.m-text b')}?.textContent`, 4000), "Spotify's miniplayer opens with Tess's face");
    assert.ok(await page.until(`!!${pipDoc}.querySelector('[data-testid="spotify-devices"]')`, 2000), "and Spotify's own view under it");
  };
  // a picture of the small window alone
  const shot = async (page, name) => {
    if (!process.env.SHOTS) return;
    await page.send('Emulation.setScrollbarsHidden', { hidden: true });
    const [width, height] = await page.run('(() => { const f = document.querySelector(".fake-pip"); return [f.offsetWidth, f.offsetHeight]; })()');
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
    await settle(page, 600);
    writeFileSync(join(process.env.SHOTS, name), await page.screenshot());
    await page.send('Emulation.clearDeviceMetricsOverride');
  };

  const parts = ['normal', 'no-playbackapi', 'no-playerapi', 'no-libraryapi', 'fail-LibraryAPI', 'no-graphql', 'fail-GraphQL', 'no-cosmos',
    'fail-CosmosAsync', 'no-queue', 'no-userapi', 'fail-UserAPI', 'no-recentlyplayed', 'late-spicetify', 'late-player', 'late-history'];
  return [
    it('startup: the first click works with the previous loader and optional APIs initialise only on demand', 'real-start', async (page) => {
      assert.equal(await page.run('__clickedBeforeRest'), true, 'the test clicked before the rest of the player was built');
      assert.ok(await page.until('document.querySelector("#tess-np.open") !== null'), 'the first click opened the player');
      assert.equal(await page.run('__fake.logs.filter(s => s === "next").length'), 1, 'transport runs once');
      assert.deepEqual(await page.run('__lazyAtBar'), [true, true, true, true], 'nothing post-paint is compiled when the bar appears');
      assert.ok(await page.run(`['TessListening', 'TessRecord3D'].every(name => {
        const api = window[name];
        return typeof api.create === 'function' && window[name] === api;
      })`), 'each lazy API returns the same instance on the next read');
    }, { first: `window.__tessLoader = 1; window.__tessVersion = '0.1.0';
      const firstBar = new MutationObserver(() => {
        const bar = document.getElementById('tess-bar');
        if (!bar) return;
        firstBar.disconnect();
        window.__lazyAtBar = ['TessListening', 'TessRecord3D', 'TessSidebar', 'TessTour'].map(name => typeof Object.getOwnPropertyDescriptor(window, name)?.get === 'function');
        window.__clickedBeforeRest = !document.getElementById('tess-np');
        bar.querySelector('.tb-next').click();
        bar.querySelector('.tb-art').click();
      });
      firstBar.observe(document, { childList: true, subtree: true });` }),
    it('startup: the player still finishes if the browser cancels a yield or has no scheduler', 'real-start', async page => {
      assert.equal(await page.run('window.__yieldCancelled'), true);
      assert.ok(await page.run('!!window.__tess.debug'), 'the remaining steps ran on timers');
    }, { first: `Object.defineProperty(window, 'scheduler', { configurable: true, value: {
      yield() {
        window.__yieldCancelled = true;
        Object.defineProperty(window, 'scheduler', { value: undefined });
        return Promise.reject(new Error('cancelled'));
      }
    } });` }),
    it('live updates: song, pause and player events share one read before the next frame', 'normal', async page => {
      const result = await page.run(`(async () => {
        const reads = __fake.volumeReads || 0;
        __fake.setTrack(__fake.tracks.t2, { paused: true });
        __fake.emitPlayerEvent('update', {});
        await Promise.resolve();
        return [__fake.volumeReads - reads, ${title}, document.documentElement.classList.contains('tess-playing')];
      })()`);
      assert.deepEqual(result, [1, 'Paper Planes', false]);
    }),
    it('a picked tab is lit at once (#376)', 'normal', async (page) => {
      const tab = 'document.querySelector("#t376")';
      await page.run(`document.querySelector('.Root__right-sidebar-peek').insertAdjacentHTML('afterbegin', '<button id="t376" data-encore-id="tabItem" aria-selected="false">Queue</button>')`);
      await page.run(`getComputedStyle(${tab}).backgroundColor; ${tab}.setAttribute('aria-selected', 'true')`);
      // where the change stands after 170 ms of its own time, however busy the machine is
      const seen = await page.run(`(() => { const n = ${tab}; getComputedStyle(n).backgroundColor; for (const a of n.getAnimations()) { a.pause(); a.currentTime = 170; } return getComputedStyle(n).backgroundColor; })()`);
      const lit = await page.run(`(() => { const n = ${tab}; for (const a of n.getAnimations()) a.finish(); return getComputedStyle(n).backgroundColor; })()`);
      assert.equal(seen, lit);
    }),
    it('new and returning lyrics are already in place, and only following the song glides (#377)', 'normal', async (page) => {
      // where the lines are in the first frames after a change, and once everything has stopped
      const place = (act) => page.run(`(async () => {
        const L = document.querySelector('#tess-np .tn-lines');
        const y = () => Math.round(new DOMMatrix(getComputedStyle(L).transform).m42);
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        ${act};
        await frame(); await frame();
        const first = y();
        for (const a of L.getAnimations()) a.finish();
        return { first, settled: y() };
      })()`);
      const later = 'Spicetify.Player.seek(61000)';
      await page.run(later);
      await openPlayer(page);
      assert.ok(await page.until('document.querySelector("#tess-np .tn-line.on")', 3000));
      await settle(page, 300);
      const followed = await place('Spicetify.Player.seek(1000); await new Promise((r) => setTimeout(r, 250))');
      assert.notEqual(followed.first, followed.settled, 'a seek still glides');
      await page.run(later);
      await settle(page, 1200);
      const changed = await place(`__fake.setTrack(__fake.tracks.t2); for (let i = 0; i < 100 && !document.querySelector('#tess-np .tn-line.on, #tess-np .tn-line'); i++) await frame()`);
      assert.equal(changed.first, changed.settled, 'a new song');
      for (const [away, back, how] of [
        ['.tn-close', '#tess-bar .tb-lyrics', 'reopened'],
        ['#tess-np .tn-q', '#tess-np .tn-lyr', 'back from the queue'],
      ]) {
        await page.run(later);
        await settle(page, 1200);
        await page.run(`document.querySelector('${away}').click()`);
        await settle(page, 900);
        await page.run('Spicetify.Player.seek(1000)');
        await settle(page, 900);
        const seen = await place(`document.querySelector('${back}').click()`);
        assert.equal(seen.first, seen.settled, how);
      }
    }),

    it('a press during a cover or library animation reaches its control (#378)', 'normal', async (page) => {
      const { box } = hands(page);
      const at = await box('#tess-bar .tb-play');
      const toggles = () => page.run('(__fake.logs || []).filter((l) => /^(play|pause|togglePlay|toggle)\\b/.test(l)).length');
      const press = async () => {
        for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
        await settle(page, 100);
      };
      await press();
      const once = await toggles();
      assert.ok(once > 0, 'a press on Play is heard');
      // held still, so the press lands during the animation however slow the machine is
      const running = 'document.getAnimations().filter((a) => a.effect.pseudoElement?.startsWith("::view-transition"))';
      await page.run(`document.querySelector('#Desktop_LeftSidebar_Id button[aria-label*="Your Library"]').click()`);
      assert.ok(await page.until(`${running}.length`, 3000), 'the library morphs');
      await page.run(`${running}.forEach((a) => a.pause())`);
      await press();
      assert.equal(await toggles() - once, once, 'the press during the morph reached Play, once');
      assert.equal(await page.run(`${running}.length`), 0, 'and ended the animation');
    }),

    it('with less motion asked for, the library changes size at once (#378)', 'normal', async (page) => {
      await page.run(`window.__morphs = 0; const start = document.startViewTransition.bind(document); document.startViewTransition = (f) => { __morphs++; return start(f); }`);
      await page.run(`document.querySelector('#Desktop_LeftSidebar_Id button[aria-label*="Your Library"]').click()`);
      await settle(page, 300);
      assert.equal(await page.run('__morphs'), 0);
    }, { reduced: true }),

    it('every control answers a press the same way (#379)', 'normal', async (page) => {
      await page.send('DOM.enable');
      await page.send('CSS.enable');
      const pressed = async (selector, on = selector) => {
        const { root } = await page.send('DOM.getDocument', { depth: 0 });
        const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector });
        assert.ok(nodeId, selector);
        await page.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['active'] });
        const size = await page.run(`(() => { const n = document.querySelector(${JSON.stringify(on)}); getComputedStyle(n).transform; for (const a of n.getAnimations()) a.finish(); const s = getComputedStyle(n); return s.scale !== 'none' ? Number(s.scale) : Math.round(new DOMMatrix(s.transform).a * 100) / 100; })()`);
        await page.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
        return size;
      };
      assert.ok(await page.until('document.querySelector("#tess-dial .td-cover.on img") && document.querySelector(".tsl-open")', 6000));
      assert.equal(await pressed('#tess-dial .td-cover.on', '#tess-dial .td-cover.on img'), 0.96, 'the front cover of the Dial');
      for (const s of ['.tsl-open', '.tess-side-mini', '#tess-bar .tb-play']) assert.equal(await pressed(s), 0.96, s);
      await openPlayer(page);
      assert.equal(await pressed('#tess-np .tn-sync button[data-d]'), 0.96, 'the lyric timing buttons');
    }),

    it('Home: visits never add a scroll listener', 'normal', async page => {
      const { result } = await page.send('Runtime.evaluate', {
        expression: 'document.querySelector(".main-view-container__scroll-node")',
      });
      const scrollCount = async () => {
        await page.run(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        const { listeners } = await page.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
        return listeners.filter(event => event.type === 'scroll').length;
      };
      const count = await scrollCount();
      for (let i = 0; i < 3; i++) {
        await page.run("__fake.setPath('/search')");
        assert.ok(await scrollCount() <= count);
        await page.run("__fake.setPath('/')");
        assert.equal(await scrollCount(), count);
      }
    }),
    it('shelf arrows follow scrolling after Tess reloads on the same page', 'normal', async page => {
      await page.run(`(() => {
        const shelf = window.__shelf = document.createElement('section');
        shelf.dataset.testid = 'component-shelf';
        shelf.innerHTML = '<div style="width:160px;overflow:auto"><div style="width:800px;height:20px"></div></div><button>Next</button>';
        document.querySelector('#main-view').append(shelf);
        const timeline = new ScrollTimeline({ source: shelf.firstChild, axis: 'inline' });
        shelf.lastChild.animate({ opacity: [1, 0] }, { timeline });
      })()`);
      assert.ok(await page.until('__shelf.hasAttribute("data-at-start")', 4000));
      await page.run(`{
        __tess.dispose();
        window.__clean = !__shelf.hasAttribute('data-tess-arrows') && !__shelf.__tessArrows;
        window.__tessReady = false;
        const script = document.createElement('script');
        script.onload = () => script.remove();
        script.src = '/theme.js';
        document.head.append(script);
      }`);
      assert.ok(await page.until('window.__tessReady && __shelf.hasAttribute("data-tess-arrows")', 5000));
      assert.deepEqual(await page.run(`(() => {
        __shelf.firstChild.scrollLeft = 1000;
        __shelf.firstChild.dispatchEvent(new Event('scroll'));
        return {clean:__clean, end:__shelf.hasAttribute('data-at-end'), start:__shelf.hasAttribute('data-at-start')};
      })()`), {clean:true, end:true, start:false});
    }),
    it('live updates: reloading Tess releases old views and keeps one set of Spotify listeners', 'normal', async page => {
      const counts = () => page.run(`(() => {
        const s = __fake.state;
        return [s.historyListeners.size, ...[Object.values(Spicetify.Player.eventListeners),
          s.libEvents.values(), s.playlistEvents.values(), s.playerEvents.values()]
          .map(lists => [...lists].reduce((sum, list) => sum + list.length, 0))];
      })()`);
      const before = await counts();
      const filling = 'document.querySelector(".tess-side-lyrics .tn-line.on .tn-word")?.getAnimations().length';
      for (let i = 0; i < 5; i++) {
        assert.ok(await page.until(filling), 'the current copy animates the words');
        await page.run(`{
          (window.oldViews ??= []).push(new WeakRef(__tess), new WeakRef(__tessHome));
          window.__tessReady = false;
          const script = document.createElement('script');
          script.onload = () => script.remove();
          script.src = '/theme.js';
          document.head.append(script);
        }`);
        assert.ok(await page.until('window.__tessReady', 14000));
        assert.deepEqual(await counts(), before);
      }
      assert.ok(await page.until(filling), 'the replacement still animates the words');
      // Give one-shot timers from the last copy time to finish, then check reachability directly.
      await wait(2000);
      await page.send('HeapProfiler.collectGarbage');
      assert.equal(await page.run('oldViews.filter(ref => ref.deref()).length'), 0, 'old player and Home copies were collected');
      await page.run('__fake.setTrack(__fake.tracks.t2, { paused: true })');
      assert.ok(await page.until(`${title} === "Paper Planes"`));
      await page.run('__fake.save("NewAlbum")');
      const saved = `document.querySelector('.tt-item[data-uri="spotify:album:NewAlbum"]')`;
      assert.ok(await page.until(saved), 'the new library follows saves');
      await page.run(`${saved}.click()`);
      assert.ok(await page.until(`${saved}?.classList.contains('here')`), 'the new library follows navigation');
    }),
    it('library: changing one playing title checks only its row', 'normal', async page => {
      const result = await page.run(`(async () => {
        const list = document.createElement('div');
        list.innerHTML = '<div data-encore-id="listRow"><span data-encore-id="listRowTitle">Song</span></div>'.repeat(1000);
        document.getElementById('Desktop_LeftSidebar_Id').append(list);
        await Promise.resolve();
        await new Promise(requestAnimationFrame);
        const row = list.children[500];
        let calls = 0;
        const query = Element.prototype.querySelector;
        Element.prototype.querySelector = function(sel) {
          if (this.parentElement === list && sel.includes('listRowTitle')) calls++;
          return query.call(this, sel);
        };
        try {
          row.firstChild.classList.add('bright-accent');
          await Promise.resolve();
          await new Promise(requestAnimationFrame);
          return [calls, row.hasAttribute('data-tess-row-playing')];
        } finally { Element.prototype.querySelector = query; }
      })()`);
      assert.deepEqual(result, [1, true]);
    }),
    it('the side panel artist scrolls when it is too long', 'long-title', async (page) => {
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-marquee") && document.querySelector(".npv-artist").hasAttribute("data-tess-scrolling")', 4000), 'the long artist line becomes a scrolling marquee');
      const info = await page.run(`(() => {
        const box = document.querySelector('.npv-artist'), line = box.querySelector('[data-tess-marquee-text]');
        return { overflow: line.scrollWidth - box.clientWidth, shift: parseFloat(box.style.getPropertyValue('--tess-marquee-shift')), anim: getComputedStyle(line).animationName, clip: getComputedStyle(box).overflowX, lineDisplay: getComputedStyle(line).display };
      })()`);
      assert.ok(info.overflow > 4, 'the artist name is wider than its line');
      assert.ok(info.shift < -20, 'the marquee travels by the hidden amount');
      assert.match(info.anim, /tess-marquee/);
      assert.equal(info.clip, 'hidden');
      assert.equal(info.lineDisplay, 'inline-block');
    }),
    it('a short side panel artist name stays still', 'normal', async (page) => {
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-marquee")', 4000), 'the artist line is handled');
      await settle(page, 250);
      const info = await page.run(`(() => { const box = document.querySelector('.npv-artist'), line = box.querySelector('[data-tess-marquee-text]'); return { scrolling: box.hasAttribute('data-tess-scrolling'), anim: getComputedStyle(line).animationName }; })()`);
      assert.equal(info.scrolling, false);
      assert.equal(info.anim, 'none');
    }),
    it('three artist links in one line scroll together', 'normal', async (page) => {
      await page.run(`(() => {
        Spicetify.Player.data.item.artists = ['a1', 'a2', 'a3'].map((id) => ({ uri: 'spotify:artist:' + id }));
        const clip = document.querySelector('.npv-artist');
        clip.innerHTML = '<div><a href="/artist/a1">Artist One With A Very Long Name</a>, <a href="/artist/a2">Artist Two With A Very Long Name</a>, <a href="/artist/a3">Artist Three With A Very Long Name</a></div>';
      })()`);
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-scrolling")', 4000), 'the line scrolls');
      const info = await page.run(`(() => {
        const clip = document.querySelector('.npv-artist'), line = clip.firstElementChild;
        const links = [...clip.querySelectorAll('a[href^="/artist/"]')];
        return { boxIsClip: clip.hasAttribute('data-tess-marquee'), lineMarked: line.hasAttribute('data-tess-marquee-text'), anim: getComputedStyle(line).animationName, overflow: line.scrollWidth - clip.clientWidth, allInLine: links.every((a) => line.contains(a)), lineDisplay: getComputedStyle(line).display, linkDisplays: links.map((a) => getComputedStyle(a).display) };
      })()`);
      assert.ok(info.boxIsClip && info.lineMarked, 'the clipping parent and the whole line are marked');
      assert.match(info.anim, /tess-marquee/);
      assert.ok(info.overflow > 4);
      assert.ok(info.allInLine, 'all three links are inside the moving line');
      assert.equal(info.lineDisplay, 'inline-block');
      assert.ok(info.linkDisplays.every((d) => d === 'inline'), 'links stay inline');
    }),
    it('three artist links each in their own inline span stay on one line and scroll together', 'normal', async (page) => {
      await page.run(`(() => {
        Spicetify.Player.data.item.artists = ['a1', 'a2', 'a3'].map((id) => ({ uri: 'spotify:artist:' + id }));
        const clip = document.querySelector('.npv-artist');
        clip.innerHTML = '<div><span><a href="/artist/a1">Artist One With A Very Long Name</a></span>, <span><a href="/artist/a2">Artist Two With A Very Long Name</a></span>, <span><a href="/artist/a3">Artist Three With A Very Long Name</a></span></div>';
      })()`);
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-scrolling")', 4000), 'the line scrolls');
      const info = await page.run(`(() => {
        const clip = document.querySelector('.npv-artist'), line = clip.firstElementChild;
        const spans = [...line.querySelectorAll('span')];
        const links = [...line.querySelectorAll('a[href^="/artist/"]')];
        return { boxIsClip: clip.hasAttribute('data-tess-marquee'), lineMarked: line.hasAttribute('data-tess-marquee-text'), anim: getComputedStyle(line).animationName, overflow: line.scrollWidth - clip.clientWidth, allInLine: links.every((a) => line.contains(a)), spanDisplays: spans.map((s) => getComputedStyle(s).display), tops: new Set(spans.map((s) => Math.round(s.getBoundingClientRect().top))).size, lineHeight: line.getBoundingClientRect().height };
      })()`);
      assert.ok(info.boxIsClip && info.lineMarked, 'the clipping parent and the whole line are marked');
      assert.match(info.anim, /tess-marquee/);
      assert.ok(info.overflow > 4);
      assert.ok(info.allInLine);
      assert.ok(info.spanDisplays.every((d) => d === 'inline'), 'the spans stay inline, not block');
      assert.equal(info.tops, 1, 'the artists stay on one line');
      assert.ok(info.lineHeight < 40, 'the line is one text line tall');
    }),
    it('changing from a long artist line to a short one stops the scroll, and an unrecognised structure loses all marks', 'long-title', async (page) => {
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-scrolling")', 4000));
      await page.run('__fake.setTrack(__fake.tracks.t1)');
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-marquee") && !document.querySelector(".npv-artist").hasAttribute("data-tess-scrolling")', 3000), 'the short artist line stops scrolling');
      assert.equal(await page.run(`getComputedStyle(document.querySelector('.npv-artist [data-tess-marquee-text]')).animationName`), 'none');
      await page.run(`(() => { const clip = document.querySelector('.npv-artist'); window.__oldClip = clip; window.__oldLine = clip.firstElementChild; clip.innerHTML = '<a href="/artist/x">X</a>, <a href="/artist/y">Y</a>'; })()`);
      await settle(page, 400);
      const gone = await page.run(`({
        oldBox: window.__oldClip.hasAttribute('data-tess-marquee') || window.__oldClip.hasAttribute('data-tess-scrolling'),
        oldLine: window.__oldLine.hasAttribute('data-tess-marquee-text'),
        anyBox: document.querySelectorAll('.Root__right-sidebar-peek [data-tess-marquee]').length,
        anyLine: document.querySelectorAll('.Root__right-sidebar-peek [data-tess-marquee-text]').length,
      })`);
      assert.deepEqual(gone, { oldBox: false, oldLine: false, anyBox: 0, anyLine: 0 }, 'marks come off when the structure does not match');
    }),
    it('unloading Tess removes side artist marquee marks', 'long-title', async (page) => {
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-marquee")', 4000));
      await page.run('__tess.dispose()');
      assert.equal(await page.run(`document.querySelectorAll('[data-tess-marquee], [data-tess-marquee-text]').length`), 0);
    }),
    it('the artist line follows the title block, not an earlier artist link', 'long-title', async (page) => {
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-scrolling")', 4000));
      await page.run(`(() => {
        const col = document.querySelector('.tess-npv-col');
        const other = document.createElement('div');
        other.className = 'npv-line npv-other';
        other.innerHTML = '<div><a href="/artist/other"><span>Unrelated Earlier Artist With A Long Name</span></a></div>';
        col.insertBefore(other, col.firstElementChild);
      })()`);
      await page.run(oneFrame);
      const info = await page.run(`({
        artistMarked: document.querySelector('.npv-artist').hasAttribute('data-tess-marquee'),
        artistScrolling: document.querySelector('.npv-artist').hasAttribute('data-tess-scrolling'),
        otherMarked: !!document.querySelector('.npv-other [data-tess-marquee], .npv-other [data-tess-marquee-text]'),
        otherScrolling: !!document.querySelector('.npv-other [data-tess-scrolling]'),
      })`);
      assert.equal(info.otherMarked, false, 'the earlier unrelated artist link is not marked');
      assert.equal(info.otherScrolling, false, 'the earlier unrelated artist link does not scroll');
      assert.equal(info.artistMarked, true, 'the song artist line stays marked');
      assert.equal(info.artistScrolling, true, 'the song artist line scrolls');
      await page.run(`(() => {
        const line = document.querySelector('.npv-artist');
        const raw = document.createElement('a');
        raw.href = '/artist/raw';
        raw.textContent = 'Raw Unrelated Artist With A Long Name';
        line.parentElement.insertBefore(raw, line);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run(`document.querySelector('.npv-artist').hasAttribute('data-tess-marquee') && document.querySelector('.npv-artist').hasAttribute('data-tess-scrolling')`), true, 'a raw unrelated link before the line does not take the mark');
      assert.equal(await page.run(`document.querySelector('a[href="/artist/raw"]').hasAttribute('data-tess-marquee') || document.querySelector('a[href="/artist/raw"]').hasAttribute('data-tess-marquee-text')`), false);
    }),
    it('with no artist line, a recommended artist below the song is left alone', 'long-title', async (page) => {
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-scrolling")', 4000));
      await page.run(`(() => {
        const line = document.querySelector('.npv-artist');
        const other = document.createElement('div');
        other.className = 'npv-line npv-recommended';
        other.innerHTML = '<div><a href="/artist/recommended"><span>A Recommended Artist With A Very Long Name Indeed</span></a></div>';
        line.after(other);
        line.remove();
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run(`document.querySelectorAll('.Root__right-sidebar-peek [data-tess-marquee], .Root__right-sidebar-peek [data-tess-marquee-text]').length`), 0);
    }),
    it('changing the title anchor clears the old artist line mark', 'long-title', async (page) => {
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-marquee")', 4000));
      await page.run(`(() => {
        const col = document.querySelector('.tess-npv-col');
        window.__oldBox = document.querySelector('.npv-artist');
        window.__oldLine = window.__oldBox.firstElementChild;
        Spicetify.Player.data.item.artists = [{ uri: 'spotify:artist:new' }];
        const meta = document.createElement('div');
        meta.className = 'npv-meta2';
        meta.innerHTML = '<div class="npv-line npv-title2"><div><a href="/album/new"><span>New Song</span></a></div></div><div class="npv-line npv-artist2"><div><a href="/artist/new"><span>New Artist With A Very Long Name That Scrolls</span></a></div></div>';
        const oldTitle = col.querySelector('.npv-title');
        const oldArtist = col.querySelector('.npv-artist');
        col.insertBefore(meta, oldTitle);
        oldTitle.remove();
        oldArtist.remove();
      })()`);
      assert.ok(await page.until('document.querySelector(".npv-artist2")?.hasAttribute("data-tess-marquee") && document.querySelector(".npv-artist2").hasAttribute("data-tess-scrolling")', 3000), 'the new artist line is marked');
      const info = await page.run(`({
        oldBox: window.__oldBox.hasAttribute('data-tess-marquee') || window.__oldBox.hasAttribute('data-tess-scrolling'),
        oldLine: window.__oldLine.hasAttribute('data-tess-marquee-text'),
        oldShift: window.__oldBox.style.getPropertyValue('--tess-marquee-shift'),
      })`);
      assert.deepEqual(info, { oldBox: false, oldLine: false, oldShift: '' }, 'the old mark is cleared when the title anchor changes');
    }),
    it('the artist line refits when its text changes in place', 'long-title', async (page) => {
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-scrolling")', 4000));
      await page.run(`document.querySelector('.npv-artist a span').firstChild.nodeValue = 'Short'`);
      assert.ok(await page.until('!document.querySelector(".npv-artist").hasAttribute("data-tess-scrolling")', 1500), 'the short name stops scrolling');
      assert.equal(await page.run(`getComputedStyle(document.querySelector('.npv-artist [data-tess-marquee-text]')).animationName`), 'none');
    }),
    it('the artist line refits when its text node is replaced, so a name that fits is never faded', 'long-title', async (page) => {
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-scrolling")', 4000));
      await settle(page, 300);
      await page.run(`document.querySelector('.npv-artist a span').textContent = 'Short'`);
      assert.ok(await page.until('!document.querySelector(".npv-artist").hasAttribute("data-tess-scrolling")', 1500), 'the short name is not faded');
    }),
    it('the artist line refits when its panel box resizes', 'long-title', async (page) => {
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-scrolling")', 4000));
      await page.run(`(() => { const p = document.querySelector('.Root__right-sidebar-peek'); p.style.width = '1000px'; document.getElementById('main').style.right = '1000px'; })()`);
      assert.ok(await page.until(`(() => { const b = document.querySelector('.npv-artist'), l = b.querySelector('[data-tess-marquee-text]'); return b.clientWidth > l.scrollWidth && !b.hasAttribute('data-tess-scrolling'); })()`, 1500), 'the wider box stops scrolling');
      assert.equal(await page.run(`getComputedStyle(document.querySelector('.npv-artist [data-tess-marquee-text]')).animationName`), 'none');
      await page.run(`(() => { const p = document.querySelector('.Root__right-sidebar-peek'); p.style.width = '280px'; document.getElementById('main').style.right = '280px'; })()`);
      assert.ok(await page.until('document.querySelector(".npv-artist")?.hasAttribute("data-tess-scrolling")', 1500), 'the narrower box scrolls again');
    }),
    // ---- Artwork, Video and Vinyl in the Now Playing panel (#196) ----
    it('the panel switches between Artwork, Video and Vinyl and agrees with full screen', 'canvas', async (page) => {
      await sideReady(page);
      assert.ok(await page.until(`${sideState}.video`, 5000), 'Video, the starting look, plays in the panel');
      for (const [look, want] of [['cover', { video: false, record: false, loaded: false }], ['vinyl', { video: false, record: true, loaded: false }], ['canvas', { video: true, record: false, loaded: true }]]) {
        await page.run(`${sideBtn(look)}.click()`);
        assert.ok(await page.until(`${sideState}.video === ${want.video}`, 5000), `${look}: the panel follows`);
        await settle(page, 150);
        assert.deepEqual(await page.run(sideState), { ...want, panel: look, full: look }, `${look} in the panel and in full screen`);
        if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, `196-panel-${look}.png`), await page.screenshot());
      }
      await openPlayer(page);
      await page.run('document.querySelector("#tess-np .tn-look button[data-look=vinyl]").click()');
      assert.ok(await page.until(`${sideState}.record && ${sideState}.panel === 'vinyl'`, 2000), 'a choice made full screen reaches the panel');
      await page.run('document.querySelector("#tess-np .tn-look button[data-look=canvas]").click()');
      assert.ok(await page.until('document.getElementById("tess-np").classList.contains("has-canvas")', 5000), 'the full-screen video plays too');
    }),
    it("video plays where Spicetify has no GraphQL.Request and only Spotify's own loader answers (1.3.14)", "loader-canvas", async (page) => {
      await sideReady(page);
      assert.ok(await page.until(`${sideState}.video`, 5000), "the panel plays it");
      await openPlayer(page);
      assert.ok(await page.until('document.getElementById("tess-np").classList.contains("has-canvas")', 5000), "so does full screen");
    }),
    it('the chosen look is still chosen after a restart', 'normal', async (page) => {
      await sideReady(page);
      await page.run(`${sideBtn('vinyl')}.click()`);
      const url = await page.run('location.href');
      const loaded = page.loaded();
      await page.send('Page.navigate', { url: url + '&keep=1' });
      await loaded;
      assert.ok(await page.until('window.__tessReady && document.querySelector(".tess-cover-wrap.vinyl .tess-side-look")?.checkVisibility()', 14000), 'the panel comes back as a record');
      assert.equal(await page.run(sideState + '.full'), 'vinyl');
    }),
    it('choosing Video in the panel works even if panel video was off in Settings', 'artist-video', async (page) => {
      await sideReady(page);
      await page.run(`${sideBtn('canvas')}.click()`);
      assert.ok(await page.until(`${sideState}.video`, 5000), 'the video plays');
      assert.equal(await page.run('JSON.parse(localStorage.getItem("tess:settings")).panelVideo'), true);
    }),
    it('the switcher fits inside a narrow panel', 'normal', async (page) => {
      await sideReady(page);
      await page.run(`document.querySelector('.Root__right-sidebar-peek').style.width = '220px'; document.getElementById('main').style.right = '220px'`);
      await settle(page, 500);
      for (const look of ['cover', 'vinyl']) {
        await page.run(`${sideBtn(look)}.click()`);
        await settle(page, 300);
        const m = await page.run(`(() => { const p = document.querySelector('.Root__right-sidebar-peek').getBoundingClientRect(), s = document.querySelector('.tess-side-look').getBoundingClientRect(); return { inside: s.left >= p.left && s.right <= p.right, width: s.width, panel: p.width }; })()`);
        assert.ok(m.inside, `${look}: ${JSON.stringify(m)}`);
      }
    }),
    it('Windows keeps More and Expand clear of the look switch on a narrow panel', 'normal', async (page) => {
      await sideReady(page);
      await page.run(`(() => {
        const panel = document.querySelector('.Root__right-sidebar-peek');
        panel.setAttribute('data-npv-root', '');
        panel.style.top = '96px';
        panel.insertAdjacentHTML('beforeend', '<div class="main-nowPlayingView-headerButtonWrapperWrapper" ' +
          'style="position:absolute;top:16px;right:16px;width:0;overflow:clip;display:flex;justify-content:flex-end;z-index:1">' +
          '<button style="flex:none;width:32px;height:32px">More</button>' +
          '<button style="flex:none;width:32px;height:32px">Expand</button></div>');
      })()`);
      const actions = '.main-nowPlayingView-headerButtonWrapperWrapper button';
      await settle(page, 300);
      assert.deepEqual(await page.run(`(() => {
        const controls = [...document.querySelectorAll('${actions}, .tess-side-look button')];
        const switcher = document.querySelector('.tess-side-look').getBoundingClientRect();
        return controls.filter(b => {
          const r = b.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return !b.contains(hit) || (b.matches('${actions}') && r.bottom > switcher.top);
        }).map(b => b.textContent);
      })()`), []);
    }, windows),
    // ---- related music videos in the side panel (#192) ----
    it('one related video fills the panel, two share it, more scroll with the next one showing', 'normal', async (page) => {
      await videoRow(page, 1);
      assert.ok(await page.until(`Math.abs(${videoSizes}.widths[0] - ${videoSizes}.room) <= 2`, 2000), 'one video is as wide as the row: ' + JSON.stringify(await page.run(videoSizes)));
      assert.equal(await page.run(videoSizes + '.edge'), 16, 'and starts where the heading does');
      if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, '192-one.png'), await page.screenshot());
      await videoRow(page, 2);
      await settle(page, 200);
      let m = await page.run(videoSizes);
      assert.ok(m.widths[0] === m.widths[1] && m.wholly === 2 && m.more <= 1 && m.widths[0] * 2 >= m.room - 10, 'two share the row: ' + JSON.stringify(m));
      if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, '192-two.png'), await page.screenshot());
      await videoRow(page, 5);
      await settle(page, 200);
      m = await page.run(videoSizes);
      assert.ok(new Set(m.widths).size === 1 && m.wholly === 2 && m.more > 100 && m.widths[0] * 2 < m.room - 10, 'two whole, the third showing, the rest to scroll to: ' + JSON.stringify(m));
      if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, '192-several.png'), await page.screenshot());
      // a narrower and a wider panel
      for (const width of [220, 420]) {
        await page.run(`document.querySelector('.Root__right-sidebar-peek').style.width = '${width}px'; document.getElementById('main').style.right = '${width}px'`);
        await videoRow(page, 1);
        await settle(page, 300);
        m = await page.run(videoSizes);
        assert.ok(Math.abs(m.widths[0] - m.room) <= 2, `one video fills a ${width}px panel: ${JSON.stringify(m)}`);
      }
      const at = await page.run(`(() => { const r = document.querySelector('.sp-vid [data-video-preview-card]').getBoundingClientRect(); window.__opened = 0; document.querySelector('.sp-vid [data-video-preview-card]').addEventListener('click', () => window.__opened++); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await clickAt(page, at.x, at.y);
      assert.ok(await page.until('window.__opened === 1', 1000), 'a click still reaches the video');
    }),
    it('with no related videos the block is not there, and comes back when they arrive, in any language', 'normal', async (page) => {
      await videoRow(page, 0);
      assert.ok(await page.until(`!${videoSizes}.shown`, 2000), 'no heading over nothing');
      if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, '192-none.png'), await page.screenshot());
      await page.run(`document.querySelector('.sp-grid').insertAdjacentHTML('beforeend', '<div role="row"><div role="gridcell"><div class="sp-card" data-carousel-item="true"><div data-video-preview-card="true"><div class="sp-art"></div></div></div></div></div>')`);
      assert.ok(await page.until(`${videoSizes}.shown`, 2000), 'the block comes back');
      await videoRow(page, 1, 'Ähnliche Musikvideos');
      assert.ok(await page.until(`Math.abs(${videoSizes}.widths[0] - ${videoSizes}.room) <= 2`, 2000), 'found by its video cards, whatever it is called');
      assert.equal(await page.run('document.querySelector(".npv-col").checkVisibility()'), true, 'nothing else in the panel is hidden');
    }),
    it("Spotify's panel header does not take the clicks of the look switch", 'normal', async (page) => {
      assert.ok(await page.until(`${sideBtn('vinyl')}`, 4000));
      // the real app's shape: #Desktop_PanelContainer_Id > div > [header strip, content], the strip lying over the
      // switch from a little below its top edge
      await page.run(`(() => {
        const root = document.querySelector('.tess-npv-root');
        const host = document.createElement('div'), box = document.createElement('div'), strip = document.createElement('div'), rest = document.createElement('div');
        host.id = 'Desktop_PanelContainer_Id'; box.style.position = 'relative';
        host.style.marginTop = '90px';   // clear of the stand-in's own top bar
        root.before(host); host.append(box); box.append(strip, rest); rest.append(root);
        const top = ${sideBtn('vinyl')}.getBoundingClientRect().top - box.getBoundingClientRect().top;
        // unseen at first: the real strip is not where a hit test can be relied on to find it
        strip.style.cssText = 'position:absolute;z-index:100;left:0;right:0;height:64px;visibility:hidden;top:' + (top + 5) + 'px';
        window.__strip = strip;
      })()`);
      assert.ok(await page.until('window.__strip.hasAttribute("data-tess-npv-head")', 3000), 'the header strip is marked');
      await page.run('window.__strip.style.visibility = "visible"');
      assert.ok(await page.until(`(() => { const b = ${sideBtn('vinyl')}, r = b.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === b; })()`, 3000), 'the switch is clickable');
    }),
    it('the side record keeps turning under the pointer at a calm speed', 'normal', async (page) => {
      assert.ok(await page.until('document.querySelector(".tess-cover-wrap .tess-side-look button[data-look=vinyl]")', 4000));
      await page.run('document.querySelector(".tess-cover-wrap .tess-side-look button[data-look=vinyl]").click()');
      assert.ok(await page.until('document.querySelector(".tess-cover-wrap.vinyl .tess-side-cover")', 2000));
      await settle(page, 300);
      const r = await page.run('(() => { const b = document.querySelector(".tess-side-cover").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()');
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
      await settle(page, 200);
      const read = () => page.run(`(() => {
        const c = document.querySelector('.tess-side-cover'), s = getComputedStyle(c);
        const m = s.transform.match(/matrix\\(([^)]+)\\)/);
        return { hover: c.matches(':hover'), animation: s.animationName, duration: parseFloat(s.animationDuration), timing: s.animationTimingFunction, play: s.animationPlayState, scale: parseFloat(s.scale) || 1, angle: m ? Math.atan2(parseFloat(m[1].split(',')[1]), parseFloat(m[1].split(',')[0])) : null };
      })()`);
      const a = await read();
      await settle(page, 350);
      const b = await read();
      assert.ok(a.hover, 'the pointer is on the record');
      assert.equal(a.animation, 'tn-spin');
      assert.ok(a.duration >= 6, `one turn every ${a.duration}s is calmer than 3.4s`);
      assert.equal(a.timing, 'linear');
      assert.equal(a.play, 'running');
      assert.ok(a.scale > 1.005, 'hover lifts it with a separate scale, not the spin transform');
      assert.notEqual(a.angle, b.angle, 'it keeps turning under the pointer');
    }),
    it('the side record has the same arm: lift pauses, drop plays from there', 'normal', async (page) => {
      assert.ok(await page.until('document.querySelector(".tess-cover-wrap .tess-side-look button[data-look=vinyl]")', 4000));
      await page.run('document.querySelector(".tess-cover-wrap .tess-side-look button[data-look=vinyl]").click()');
      assert.ok(await page.until('document.querySelector(".tess-cover-wrap.vinyl .tn-arm") && getComputedStyle(document.querySelector(".tess-cover-wrap.vinyl .tn-arm")).display !== "none" && document.querySelector(".tess-cover-wrap.vinyl .tn-arm").getBoundingClientRect().width > 0', 3000), 'the arm is on the side record');
      assert.ok(await page.until('document.querySelector(".tess-cover-wrap.vinyl .tn-arm").style.transform.includes("rotate")', 2000), 'the arm is placed');
      assert.equal(await page.run('__fake.state.paused'), false);
      await page.run('__fake.logs.length = 0');
      await dragArm(page, '.tess-cover-wrap .tn-arm', -40);
      assert.equal(await page.run('__fake.state.paused'), true, 'lifting the arm off pauses');
      assert.ok(await page.run('__fake.logs.includes("pause")'));
      await page.run('__fake.logs.length = 0');
      await dragArm(page, '.tess-cover-wrap .tn-arm', 12);
      assert.equal(await page.run('__fake.state.paused'), false, 'dropping it on the record plays');
      const logs = await page.run('__fake.logs');
      assert.ok(logs.some((l) => l.startsWith('seek ')), 'it seeks to where the arm was set down');
      assert.ok(logs.includes('play'), 'and starts playback');
      const seeked = Number(logs.find((l) => l.startsWith('seek ')).split(' ')[1]);
      assert.ok(seeked > 20000 && seeked < 190000, `seeked to a point inside the song (${seeked}ms)`);
    }),
    it('the side arm stays inside the panel at rest and playing, at narrow and wide widths', 'normal', async (page) => {
      assert.ok(await page.until('document.querySelector(".tess-cover-wrap .tess-side-look button[data-look=vinyl]")', 4000));
      await page.run('document.querySelector(".tess-cover-wrap .tess-side-look button[data-look=vinyl]").click()');
      assert.ok(await page.until('document.querySelector(".tess-cover-wrap.vinyl .tn-arm")?.style.transform.includes("rotate")', 3000), 'the arm is placed');
      const inside = (m, where) => assert.ok(m.arm.left >= m.panel.left - 0.5 && m.arm.right <= m.panel.right + 0.5 && m.arm.top >= m.panel.top - 0.5 && m.arm.bottom <= m.panel.bottom + 0.5, `the arm stays inside the panel ${where} (arm ${JSON.stringify(m.arm)}, panel ${JSON.stringify(m.panel)})`);
      for (const width of [220, 460]) {
        await page.run(`document.querySelector('.Root__right-sidebar-peek').style.width = '${width}px'; document.getElementById('main').style.right = '${width}px'`);
        await settle(page, 650);
        await page.run('__fake.setPaused(false)');
        await settle(page, 500);
        inside(await armInsidePanel(page, '.tess-cover-wrap .tn-arm'), `while playing at ${width}px`);
        await page.run('__fake.setPaused(true)');
        await settle(page, 550);
        inside(await armInsidePanel(page, '.tess-cover-wrap .tn-arm'), `at rest at ${width}px`);
        await page.run('__fake.setPaused(false)');
        await settle(page, 400);
        await holdArm(page, '.tess-cover-wrap .tn-arm', -90);
        await settle(page, 120);
        inside(await armInsidePanel(page, '.tess-cover-wrap .tn-arm'), `held at its furthest lifted angle at ${width}px`);
        await releaseArm(page, '.tess-cover-wrap .tn-arm');
        assert.equal(await page.run('__fake.state.paused'), true, `releasing at the lifted rest pauses at ${width}px`);
      }
    }),
    it('the side arm ends up inside the panel when the panel widens with a transition', 'normal', async (page) => {
      assert.ok(await page.until('document.querySelector(".tess-cover-wrap .tess-side-look button[data-look=vinyl]")', 4000));
      await page.run(`(() => { const p = document.querySelector('.Root__right-sidebar-peek'); p.style.transition = 'none'; p.style.width = '60px'; document.getElementById('main').style.right = '60px'; })()`);
      await page.run('document.querySelector(".tess-cover-wrap .tess-side-look button[data-look=vinyl]").click()');
      assert.ok(await page.until('document.querySelector(".tess-cover-wrap.vinyl .tn-arm")?.style.transform.includes("rotate")', 3000), 'the arm is placed');
      await page.run(`(async () => {
        const arm = document.querySelector('.tess-cover-wrap .tn-arm');
        await new Promise((resolve) => {
          const mo = new MutationObserver(() => { mo.disconnect(); resolve(); });
          mo.observe(arm, { attributes: true, attributeFilter: ['style'] });
        });
        arm.style.transition = 'none';
        const p = document.querySelector('.Root__right-sidebar-peek');
        __fake.setPaused(true);
        p.style.transition = 'width 80ms linear';
        p.style.width = '460px';
        document.getElementById('main').style.right = '460px';
      })()`);
      await settle(page, 0);
      const m = await armInsidePanel(page, '.tess-cover-wrap .tn-arm');
      assert.ok(m.arm.left >= m.panel.left - 0.5 && m.arm.right <= m.panel.right + 0.5 && m.arm.top >= m.panel.top - 0.5 && m.arm.bottom <= m.panel.bottom + 0.5, `the arm ends up inside the widened panel (arm ${JSON.stringify(m.arm)}, panel ${JSON.stringify(m.panel)})`);
    }),
    // the arm tests read logs through `changes`: the next song's words are fetched ahead (core.js lyricsAhead) at any moment
    it('the side arm lets go on cancel, lost capture, blur, hiding and unload without changing playback', 'normal', async (page) => {
      const sel = '.tess-cover-wrap .tn-arm';
      assert.ok(await page.until('document.querySelector(".tess-cover-wrap .tess-side-look button[data-look=vinyl]")', 4000));
      await page.run('document.querySelector(".tess-cover-wrap .tess-side-look button[data-look=vinyl]").click()');
      assert.ok(await page.until('document.querySelector(".tess-cover-wrap.vinyl .tn-arm")?.style.transform.includes("rotate")', 3000), 'the arm is placed');
      await page.run('__fake.setPaused(false)');
      await settle(page, 250);
      const before = await armState(page, sel);
      assert.equal(before.paused, false);
      const checkBack = async (why) => {
        const s = await armState(page, sel);
        assert.equal(s.held, false, `${why}: the arm lets go`);
        assert.equal(s.paused, false, `${why}: playback stays playing`);
        assert.deepEqual(changes(s.logs), [], `${why}: playback was not changed`);
        assert.ok(Math.abs(s.angle - before.angle) < 5 && Math.abs(s.angle - 20) > 4, `${why}: the arm returns to the song position (${before.angle} -> ${s.angle})`);
      };
      const reset = () => page.run('__fake.logs.length = 0');
      await reset();
      await holdArm(page, sel, 20);
      assert.equal(await page.run(`document.querySelector('${sel}').classList.contains('held')`), true, 'the arm is held');
      await page.run(`document.querySelector('${sel}').dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }))`);
      await checkBack('pointercancel');
      await reset();
      await holdArm(page, sel, 20);
      await page.run(`document.querySelector('${sel}').dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1, bubbles: true }))`);
      await checkBack('lostpointercapture');
      await reset();
      await holdArm(page, sel, 20);
      await page.run(`window.dispatchEvent(new Event('blur'))`);
      await checkBack('window blur');
      await reset();
      await holdArm(page, sel, 20);
      await page.run(`Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange'))`);
      await checkBack('window hiding');
      await page.run(`Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange'))`);
      await reset();
      await holdArm(page, sel, 20);
      await armMove(page, sel, 2, -20);
      assert.ok((await armState(page, sel)).angle > 10, 'another pointer cannot move the held arm');
      await armUp(page, sel, 2);
      assert.equal(await page.run(`document.querySelector('${sel}').classList.contains('held')`), true, 'another pointer cannot drop the held arm');
      assert.equal(await page.run('__fake.state.paused'), false);
      assert.deepEqual(changes(await page.run('__fake.logs')), []);
      await page.run(`document.querySelector('${sel}').dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }))`);
      await checkBack('ignored pointer then cancel');
      await reset();
      await holdArm(page, sel, 12);
      await armUp(page, sel, 1);
      await page.run(`document.querySelector('${sel}').dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1, bubbles: true }))`);
      const dropped = await armState(page, sel);
      assert.equal(dropped.paused, false, 'the normal drop keeps playing');
      assert.equal(dropped.held, false, 'the normal drop lets go');
      assert.ok(dropped.logs.some((l) => l.startsWith('seek ')), 'a normal pointerup seeks');
      assert.equal(dropped.logs.filter((l) => l === 'pause').length, 0, 'lost capture after pointerup does not undo the drop');
      await reset();
      await unloadWithArmHeld(page, sel);
    }),
    it('the full-screen arm lets go on cancel, lost capture, blur, hiding and unload without changing playback', 'normal', async (page) => {
      const sel = '#tess-np .tn-arm';
      await openPlayer(page);
      await page.run('document.querySelector("#tess-np .tn-look button[data-look=vinyl]").click()');
      assert.ok(await page.until('getComputedStyle(document.getElementById("tess-np")).transform === "none" && document.querySelector("#tess-np .tn-arm").style.transform.includes("rotate")', 3000), 'the arm is placed');
      await page.run('__fake.setPaused(false)');
      await settle(page, 250);
      const before = await armState(page, sel);
      assert.equal(before.paused, false);
      const checkBack = async (why) => {
        const s = await armState(page, sel);
        assert.equal(s.held, false, `${why}: the arm lets go`);
        assert.equal(s.paused, false, `${why}: playback stays playing`);
        assert.deepEqual(changes(s.logs), [], `${why}: playback was not changed`);
        assert.ok(Math.abs(s.angle - before.angle) < 5 && Math.abs(s.angle - 20) > 4, `${why}: the arm returns to the song position (${before.angle} -> ${s.angle})`);
      };
      const reset = () => page.run('__fake.logs.length = 0');
      await reset();
      await holdArm(page, sel, 20);
      await page.run(`document.querySelector('${sel}').dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }))`);
      await checkBack('pointercancel');
      await reset();
      await holdArm(page, sel, 20);
      await page.run(`document.querySelector('${sel}').dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1, bubbles: true }))`);
      await checkBack('lostpointercapture');
      await reset();
      await holdArm(page, sel, 20);
      await page.run(`window.dispatchEvent(new Event('blur'))`);
      await checkBack('window blur');
      await reset();
      await holdArm(page, sel, 20);
      await page.run(`Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange'))`);
      await checkBack('window hiding');
      await page.run(`Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange'))`);
      await reset();
      await unloadWithArmHeld(page, sel);
    }),
    it('the full-screen arm still lifts to pause and drops to play', 'normal', async (page) => {
      await openPlayer(page);
      await page.run('document.querySelector("#tess-np .tn-look button[data-look=vinyl]").click()');
      assert.ok(await page.until('document.querySelector("#tess-np.vinyl .tn-arm") && getComputedStyle(document.querySelector("#tess-np.vinyl .tn-arm")).display !== "none"', 2000));
      assert.ok(await page.until('getComputedStyle(document.getElementById("tess-np")).transform === "none" && document.querySelector("#tess-np .tn-arm").style.transform.includes("rotate")', 3000), 'the player settles and the arm is placed');
      await page.run('__fake.logs.length = 0');
      await dragArm(page, '#tess-np .tn-arm', -40);
      assert.equal(await page.run('__fake.state.paused'), true, 'lifting the arm off pauses');
      await page.run('__fake.logs.length = 0');
      await dragArm(page, '#tess-np .tn-arm', 12);
      assert.equal(await page.run('__fake.state.paused'), false, 'dropping it on the record plays');
      const logs = await page.run('__fake.logs');
      assert.ok(logs.some((l) => l.startsWith('seek ')), 'it seeks to where the arm was set down');
      assert.ok(logs.includes('play'), 'and starts playback');
    }),

    it('listening record: loading, first listen, episodes, account switch and erase confirmation', 'layout', async page => {
      assert.ok(await page.until('window.releaseRead && document.querySelector(".tw-line span")?.textContent.includes("Loading")'));
      await page.run('releaseRead()');
      assert.ok(await page.until('document.querySelector(".tw-line span").textContent.includes("Play a song")'));
      assert.equal(await page.run('document.querySelector(".tw-line b").textContent'), '');
      assert.equal(await page.run('document.querySelectorAll(".tt-list .tt-disc:not([hidden])").length'), 0);
      await page.run(`(() => {
        const { store } = window.__tessListening;
        window.firstStore = store;
        store.note({uri:'spotify:episode:test', context:'spotify:show:sh1', at:store.week().start + 100, ms:600000, name:'Studio session'});
      })()`);
      assert.ok(await page.until('document.querySelector(".tw-line span").textContent.includes("Podcasts")'));
      assert.equal(await page.run('__tessListening.store.week().totalMs'), 0);
      assert.ok(await page.run(`document.querySelector('.tt-item[data-uri="spotify:show:sh1"] small').textContent.includes('10')`));
      await page.run(`Spicetify.Platform.UserAPI.getUser = async () => ({username: 'second'});
        window.dispatchEvent(new Event('focus'))`);
      assert.ok(await page.until(`__tessListening?.account === 'second' && document.querySelector('.tw-line span').textContent.includes('Play a song')`));
      assert.ok(await page.run('firstStore !== __tessListening.store && __tessListening.store.week().podcasts.totalMs === 0'));
      await page.run(`(() => {
        const { store } = __tessListening;
        store.note({uri:'spotify:track:saved', at:store.week().start + 500, ms:7200000});
        __fake.setPath('/preferences');
      })()`);
      assert.ok(await page.until('document.querySelector(".tw-confirm") && document.querySelector(".tw-line b").textContent.includes("2")'));
      await page.run(`document.querySelector('.tw-erase').click()`);
      assert.ok(await page.run('document.querySelector(".tw-confirm").open'));
      assert.match(await page.run('getComputedStyle(document.querySelector(".tw-confirm")).backgroundColor'), /^rgb\(/, 'the question hides the rows under it');
      await page.press('Escape');
      assert.ok(await page.until('!document.querySelector(".tw-confirm").open'));
      assert.equal(await page.run('__tessListening.store.week().totalMs'), 7200000);
      await page.run(`document.querySelector('.tw-erase').click();
        document.querySelector('.tw-confirm button[value="erase"]').click()`);
      assert.ok(await page.until(`document.querySelector('.tw-status').textContent.includes('erased') && !document.querySelector('.tw-line b').textContent`));
      assert.equal(await page.run('__tessListening.store.week().totalMs'), 0);
      await page.run('__tess.dispose()');
      assert.equal(await page.run('!!window.__tessListening'), false);
    }, { first: `const openDB = indexedDB.open.bind(indexedDB);
      indexedDB.open = (name, ...args) => {
        if (!name.startsWith('tess:listening:') || window.releaseRead) return openDB(name, ...args);
        const pending = {};
        window.releaseRead = () => {
          const request = openDB(name,...args);
          for (const key of ['onupgradeneeded','onsuccess','onerror']) request[key] = () => {
            pending.result = request.result;
            pending[key]?.();
          };
        };
        return pending;
      };` }),

    it('listening record: groove, keyboard, day pin, reduced motion and a browser without WebGL', 'layout', async page => {
      assert.ok(await page.until('window.__tessListening && document.querySelector(".tw-line span")?.textContent.includes("Play a song")'));
      await page.run(`(() => {
        const { store } = __tessListening;
        const days = store.week().days;
        for (let i=0; i<2; i++) store.note({uri:'spotify:track:day'+i, name:'Song '+i, context:'spotify:playlist:pl'+(i+1),
          cover:location.origin + '/art/demo'+i+'.svg', at:days[i].start + 3600000, ms:(2-i)*3600000});
        // A second song from the same playlist, straight after: one sitting.
        store.note({uri:'spotify:track:next', name:'Next song', context:'spotify:playlist:pl1', at:days[0].start + 3 * 3600000, ms:60000});
        // A song played from nowhere in the library keeps its own name.
        store.note({uri:'spotify:track:loose', name:'Loose song', at:days[0].start + 6 * 3600000, ms:60000});
      })()`);
      assert.ok(await page.until(`document.querySelector('.tw-line b').textContent.includes('3')`));
      const button = 'document.querySelector(".tw-turn")';
      const text = 'document.querySelector(".tw-tracks b")?.textContent';
      assert.ok(await page.until(`(() => { const c = ${button}.querySelector('canvas'); return c.width > 30 && c.getContext('2d').getImageData(c.width/2,c.height/3,1,1).data[3] > 0; })()`));
      const sample = () => page.run(`${button}.querySelector('canvas').toDataURL()`);
      // a day's rows are named from the library: have it listed before pointing at the record
      assert.ok(await page.until(`[...document.querySelectorAll('#tess-timeline .tt-item')].some((n) => n.textContent.includes('Test Playlist'))`), 'the library is listed');
      await settle(page, 600);
      const resting = await sample();
      const [x,y] = await page.run(`(() => { const r = ${button}.getBoundingClientRect();return [r.left + r.width*.91, r.top + r.height*.5]; })()`);
      await page.send('Input.dispatchMouseEvent', { type:'mouseMoved', x,y });
      const firstDay = await page.run(`new Intl.DateTimeFormat(undefined,{weekday:'long'}).format(__tessListening.store.week().days[0].start)`);
      assert.ok(await page.until(`document.querySelector('.tw-line span').textContent === ${JSON.stringify(firstDay)}`), 'the outer groove names the first day');
      assert.ok(await page.run('document.querySelector(".tt-list").checkVisibility() && document.querySelector(".tw-detail").hidden'), 'pointing at the record leaves the library where it is');
      await settle(page, 300);
      assert.notEqual(await sample() === resting, true, 'the other grooves dim');
      await clickAt(page,x,y);
      const opened = await page.until(`${text} === 'Test Playlist'`);
      // failed once on GitHub's Mac and never here: say what was on screen instead
      const seen = opened ? '' : JSON.stringify(await page.run(`({ pressed: ${button}.getAttribute('aria-pressed'), label: ${button}.getAttribute('aria-label'), rows: [...document.querySelectorAll('.tw-tracks b')].map((n) => n.textContent), heading: document.querySelector('.tw-detail h3')?.textContent })`));
      assert.ok(opened, `a click opens that day ${seen}`);
      assert.deepEqual(await page.run(`[...document.querySelectorAll('.tw-tracks b')].map(n => n.textContent)`), ['Test Playlist', 'Loose song'], 'songs from one playlist are one sitting');
      assert.ok(await page.until(`document.querySelector('.tw-tracks small').textContent.includes(' · ')`));
      await page.send('Input.dispatchMouseEvent', { type:'mouseMoved', x:680,y:400 });
      assert.equal(await page.run(`${button}.getAttribute('aria-pressed')`), 'true');
      await page.press('ArrowRight');
      assert.ok(await page.until(`${text} === 'Saved Mix'`));
      assert.ok(await page.run(`${button}.getAttribute('aria-label').includes(new Intl.DateTimeFormat(undefined,{weekday:'long'}).format(__tessListening.store.week().days[1].start))`));
      await page.press('Escape');
      assert.ok(await page.until('!document.querySelector(".tw-day") && document.querySelector(".tt-list").checkVisibility()'));
      await settle(page, 400);
      const still = await sample();
      await wait(300);
      assert.equal(still === await sample(), true, 'reduced motion has no spin');
      const slides = await page.run(`[...document.querySelectorAll('.tt-list .tt-disc:not([hidden])')].map(n => parseFloat(n.style.transform.slice(11)))`);
      assert.ok(slides.length === 2 && slides[0] > slides[1] && slides[1] > 0);
    // The test writes plays on this week's Monday and Tuesday, which early on a Monday have not happened yet. Its page
    // gets a clock that starts on a fixed Friday noon, so both days are always behind it.
    }, { reduced: true, first: `{ const Real = Date, ahead = new Real(2027, 0, 8, 12).getTime() - Real.now();
      window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + ahead); } static now() { return Real.now() + ahead; } }; }
      window.Worker=undefined;
      const context=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(kind,...args) {return kind.startsWith('webgl') ? null : context.call(this,kind,...args)};` }),

    it('a playlist Spotify mixed shows as one wave: real loudness when there is some, songs and joins to click', 'layout', async page => {
      await page.run(`(() => {
        const songs = [1,2,3,4].map(i => ({ type:'track', uid:'m'+i, uri:'spotify:track:m'+i, name:'Mixed '+i, artists:[{name:'Artist '+i}], album:{images:[{url:location.origin+'/art/m'+i+'.svg'}]}, duration:{milliseconds:i*60000},
          threeBandWaveform: i === 1 ? undefined : { lows:Array.from({length:200},(_,n)=>n%50), mids:Array(200).fill(20), highs:Array(200).fill(9) } }));
        const api = Spicetify.Platform.PlaylistAPI;
        window.__played = []; window.__asked = [];
        api.getMetadata = async () => ({ formatListData:{ attributes:{ mix: window.__unmixed ? 'false' : 'true' } } });
        api.getContents = async (uri, options) => { __asked.push(options.trackExtensions || null); return { items: options.offset ? [] : songs, totalLength:4 }; };
        Spicetify.Platform.PlayerAPI.play = async (...args) => { __played.push(args[2].skipTo.uid); };
        __fake.setPath('/playlist/pl1');
      })()`);
      assert.ok(await page.until('window.__tessPlaylist?.debug.shelf()?.mode === "mix" && __tessPlaylist.debug.shelf().width > 100'));
      assert.deepEqual(await page.run('[__tessPlaylist.debug.shelf().songs, __tessPlaylist.debug.shelf().shaped, __asked.at(-1)]'), [4, 3, [237]]);
      assert.equal(await page.run('document.querySelectorAll("#tess-shelf").length'), 0);
      const box = await page.run('(() => { const r = document.querySelector(".mx-stage").getBoundingClientRect(); return [r.left, r.top, r.width]; })()');
      await clickAt(page, box[0] + box[2] * 0.2, box[1] + 70); // 1, 2, 3 and 4 minutes: the second song runs from 10% to 30%
      assert.deepEqual(await page.run('__played'), ['m2']);
      await page.send('Input.dispatchMouseEvent', { type:'mouseMoved', x: box[0] + box[2] * 0.3, y: box[1] + 70 });
      assert.ok(await page.until('document.querySelector("#tess-mix .sh-say").textContent === "Mixed 2 into Mixed 3"'));
      await page.run('window.__unmixed = true; __fake.setPath("/playlist/pl2")');
      assert.ok(await page.until('document.querySelector("#tess-shelf") && !document.querySelector("#tess-mix")'), 'an ordinary playlist gets the shelf');
    }),

    it('playlist shelves prune stale covers in one pass and keep retained cover images', 'normal', async page => {
      await page.run(`__fake.setPath('/playlist/pl1')`);
      assert.ok(await page.until('window.__tessPlaylist?.debug.shelf()?.mode === "run" && __tessPlaylist.debug.shelf().songs === 3', 5000), 'ordinary playlist shelf is up');
      await page.run(`(() => {
        const RealImage = window.Image;
        window.__images = [];
        window.Image = function (...args) {
          const img = new RealImage(...args);
          window.__images.push(img);
          return img;
        };
        window.Image.prototype = RealImage.prototype;
        window.__art = (name) => location.origin + '/art/' + name + '.svg';
        window.__imgCount = (url) => window.__images.filter((img) => (img.getAttribute('src') || '') === url).length;
        window.__items = (covers, tag) => covers.map((name, i) => ({
          type: 'track', uri: 'spotify:track:' + tag + i, uid: tag + i, name: 'Song ' + tag + i,
          artists: [{ name: 'Artist ' + i }],
          album: { uri: 'spotify:album:' + tag + i, name: 'Album', images: name ? [{ url: window.__art(name) }] : [] },
          duration: { milliseconds: 180000 },
        }));
        window.__pcList = [];
        window.__updateShelf = async (items, countSome = false) => {
          window.__pcList = items;
          const stage = document.querySelector('#tess-shelf .sh-stage, #tess-mix .mx-stage');
          let someCalls = 0;
          const realSome = Array.prototype.some;
          if (countSome) {
            Array.prototype.some = function (...args) {
              if (Array.isArray(this) && this.length === items.length && this[0] && 'cover' in this[0] && 'ms' in this[0]) someCalls++;
              return realSome.apply(this, args);
            };
          }
          try {
            const done = new Promise((resolve, reject) => {
              const obs = new MutationObserver(() => {
                if (window.__tessPlaylist.debug.shelf()?.songs === items.length) { obs.disconnect(); resolve(); }
              });
              obs.observe(stage, { attributes: true, attributeFilter: ['aria-valuemax'] });
              setTimeout(() => { obs.disconnect(); reject(new Error('shelf did not update')); }, 3000);
            });
            __fake.emitPlaylistEvent('update', { uri: 'spotify:playlist:' + Spicetify.Platform.History.location.pathname.split('/')[2] });
            await done;
          } finally { if (countSome) Array.prototype.some = realSome; }
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          return someCalls;
        };
        const api = Spicetify.Platform.PlaylistAPI;
        api.getMetadata = async () => ({ formatListData: { attributes: { mix: window.__pcMix ? 'true' : 'false' } } });
        api.getContents = async (uri, options = {}) => ({ items: options.offset ? [] : window.__pcList, totalLength: window.__pcList.length });
      })()`);
      const run = await page.run(`(async () => {
        const art = window.__art;
        const counts = () => ({ a: __imgCount(art('a')), b: __imgCount(art('b')), c: __imgCount(art('c')), d: __imgCount(art('d')), e: __imgCount(art('e')), empty: __images.filter((img) => !img.getAttribute('src')).length });
        const c1 = await __updateShelf(__items(['a', 'a', 'b', ''], 'a1'), true);
        await new Promise((resolve) => {
          const end = performance.now() + 3000;
          const tick = () => {
            if ((__imgCount(art('a')) > 0 && __imgCount(art('b')) > 0) || performance.now() >= end) resolve();
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        const afterA = counts();
        const c2 = await __updateShelf(__items(['a', 'c', 'c', 'a', ''], 'b1'), true);
        const afterB = counts();
        const c3 = await __updateShelf(__items(['b', 'a', 'b', 'c', '', 'b'], 'c1'), true);
        const afterC = counts();
        await __updateShelf(__items(['d', 'd', 'd', 'd'], 'd1'));
        const afterD = counts();
        await __updateShelf(__items(['e', 'e', 'e', 'e', 'e'], 'e1'));
        const afterE = counts();
        await __updateShelf(__items(['d', 'd', 'd', 'd'], 'f1'));
        const afterF = counts();
        const c7 = await __updateShelf(__items(['d', 'd', 'd', 'd', 'd', 'd'], 'g1'), true);
        const afterG = counts();
        window.__pcList = __items(['d', 'd', 'd', 'd', 'd', 'd'], 'g1');
        __fake.emitPlaylistEvent('update', { uri: 'spotify:playlist:pl1' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const afterRepeat = counts();
        return { some: [c1, c2, c3, c7], afterA, afterB, afterC, afterD, afterE, afterF, afterG, afterRepeat };
      })()`);
      assert.deepEqual(run.afterA, { a: 1, b: 1, c: 0, d: 0, e: 0, empty: 0 }, 'repeated covers share one image and an empty cover loads none');
      assert.deepEqual(run.afterB, { a: 1, b: 1, c: 1, d: 0, e: 0, empty: 0 }, 'kept covers stay as the same image while the removed cover is pruned');
      assert.deepEqual(run.afterC, { a: 1, b: 2, c: 1, d: 0, e: 0, empty: 0 }, 'a pruned cover loads again when it returns, while kept covers do not');
      assert.deepEqual(run.afterD, { a: 1, b: 2, c: 1, d: 1, e: 0, empty: 0 }, 'moving to a single cover keeps the old images out of use');
      assert.deepEqual(run.afterE, { a: 1, b: 2, c: 1, d: 1, e: 1, empty: 0 }, 'a one-cover cache swaps to the new cover');
      assert.deepEqual(run.afterF, { a: 1, b: 2, c: 1, d: 2, e: 1, empty: 0 }, 'the replaced single cover loads fresh when it comes back');
      assert.deepEqual(run.afterG, { a: 1, b: 2, c: 1, d: 2, e: 1, empty: 0 }, 'a retained single cover is not loaded again');
      assert.deepEqual(run.afterRepeat, run.afterG, 'a repeated identical list changes no covers');
      assert.ok(run.some.every((n) => n <= 1), 'multi-cover updates do not scan the songs once per cached cover: ' + run.some.join());
      await page.run(`(() => {
        window.__pcMix = true;
        window.__pcList = window.__items(['m0', 'm1', 'm2', 'm3'], 'mix0');
        __fake.setPath('/playlist/pl2');
      })()`);
      assert.ok(await page.until('window.__tessPlaylist?.debug.shelf()?.mode === "mix" && __tessPlaylist.debug.shelf().width > 100 && __tessPlaylist.debug.shelf().songs === 4', 6000), 'mixed playlist wave is up');
      const mix = await page.run(`(async () => {
        const art = window.__art;
        const counts = () => ({ m0: __imgCount(art('m0')), m1: __imgCount(art('m1')), m2: __imgCount(art('m2')), m3: __imgCount(art('m3')), m4: __imgCount(art('m4')), empty: __images.filter((img) => !img.getAttribute('src')).length });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const filled = counts();
        const c1 = await __updateShelf(__items(['m0', 'm2', 'm3', 'm4', ''], 'mix1'), true);
        const afterA = counts();
        const c2 = await __updateShelf(__items(['m0', 'm1', 'm1', 'm2', 'm3', 'm4'], 'mix2'), true);
        const afterB = counts();
        return { filled, some: [c1, c2], afterA, afterB };
      })()`);
      assert.deepEqual(mix.filled, { m0: 1, m1: 1, m2: 1, m3: 1, m4: 0, empty: 0 }, 'the mix wave loads each cover once');
      assert.deepEqual(mix.afterA, { m0: 1, m1: 1, m2: 1, m3: 1, m4: 1, empty: 0 }, 'pruning one mix cover keeps the rest as the same images and an empty cover loads none');
      assert.deepEqual(mix.afterB, { m0: 1, m1: 2, m2: 1, m3: 1, m4: 1, empty: 0 }, 'a removed mix cover loads fresh when it returns');
      assert.ok(mix.some.every((n) => n <= 1), 'mix updates do not scan the songs once per cached cover: ' + mix.some.join());
    }),

    it('listening record: nothing draws while the window is hidden, and the new total lands on return', 'layout', async page => {
      assert.ok(await page.until('window.__tessListening && document.querySelector(".tw-line span")?.textContent.includes("Play a song")'));
      assert.ok(await page.run('document.getElementById("tess-timeline").classList.contains("tw-new")'), 'a library with no record gives each name the whole row');
      await page.run(`__tessListening.store.note({uri:'spotify:track:a', context:'spotify:playlist:pl1', cover:location.origin + '/art/a.svg', at:__tessListening.store.week().start + 500, ms:3600000})`);
      assert.ok(await page.until(`document.querySelector('.tw-line b').textContent.includes('1') && !document.getElementById('tess-timeline').classList.contains('tw-new')`));
      await settle(page, 600);
      await page.run(`(() => {
        window.__draws = 0;
        const draw = CanvasRenderingContext2D.prototype.drawImage;
        CanvasRenderingContext2D.prototype.drawImage = function (...args) {
          if (this.canvas.closest?.('#tess-timeline')) __draws++;
          return draw.apply(this, args);
        };
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        const { store } = __tessListening;
        store.note({uri:'spotify:track:b', context:'spotify:playlist:pl2', cover:location.origin + '/art/b.svg', at:store.week().start + 7200000, ms:3600000});
        document.querySelector('.tw-turn').dispatchEvent(new PointerEvent('pointerenter'));
      })()`);
      await wait(600);
      assert.equal(await page.run('__draws'), 0, 'a hidden window draws nothing');
      await page.run(`delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))`);
      assert.ok(await page.until(`__draws > 0 && document.querySelector('.tw-line b').textContent.includes('2')`), 'the record catches up once shown');
    }),

    it('listening record: a new play keeps focus in Most played and the open day', 'layout', async page => {
      assert.ok(await page.until('window.__tessListening && document.querySelector(".tw-line span")?.textContent.includes("Play a song")'));
      await page.run(`(() => {
        const { store } = __tessListening;
        const start = store.week().start;
        window.__note = i => store.note({uri:'spotify:track:s'+i, name:'Song '+i, context:'spotify:playlist:pl'+(1+i%2),
          at:start + i*120000, ms:60000});
        for (let i=0; i<31; i++) __note(i);
        const nav = document.querySelector('.Root__nav-bar');
        nav.querySelector('[aria-label="Expand Your Library"]').setAttribute('aria-label', 'Minimize Your Library');
        nav.style.setProperty('--left-sidebar-width','900');
        window.__tracks = document.querySelector('.tw-tracks');
      })()`);
      assert.ok(await page.until('__tracks.querySelectorAll(".tt-item").length === 2'));
      await page.run(`window.__top = __tracks.firstChild; __top.focus(); __note(32)`);
      assert.ok(await page.until('__tracks.querySelector("small").textContent.includes("17")'));
      const top = await page.run('document.activeElement === __top && __tracks.firstChild === __top');
      await page.run('document.querySelector(".tw-turn").click()');
      assert.ok(await page.until('__tracks.scrollHeight > 1200 && __tracks.clientHeight > 0'));
      await page.run('__tracks.scrollTop = 560');
      assert.ok(await page.until('parseFloat(__tracks.firstChild.style.height) > 0'));
      await page.run(`window.__row = __tracks.querySelectorAll('.tt-item')[5]; __row.focus({preventScroll:true}); __note(33)`);
      assert.ok(await page.until('document.querySelector(".tw-caption p").textContent.includes("33")'));
      assert.deepEqual(await page.run(`({ top: ${top}, day: document.activeElement === __row, scroll: __tracks.scrollTop })`),
        {top:true, day:true, scroll:560});
    }),

    it('listening record: independent shelf sorts, past weeks, rail and short windows', 'layout', async page => {
      assert.ok(await page.until('window.__tessListening && document.querySelector(".tw-line span")?.textContent.includes("Play a song")'));
      await page.run(`(() => {
        const { store } = __tessListening;
        store.note({uri:'spotify:track:old', context:'spotify:album:alb1', at:store.week(-1).start+1000, ms:3600000});
        store.note({uri:'spotify:track:now', context:'spotify:playlist:pl2', at:store.week().start+1000, ms:7200000});
        window.nav = document.querySelector('.Root__nav-bar');
        nav.querySelector('[aria-label="Expand Your Library"]').setAttribute('aria-label', 'Minimize Your Library');
        nav.style.setProperty('--left-sidebar-width','900');
      })()`);
      assert.ok(await page.until('document.querySelector(".tw-weeks button") && document.querySelector(".ts-sleeve")'));
      const top = 'document.querySelector(".tw-tracks b")?.textContent';
      assert.equal(await page.run(top), 'Saved Mix');
      await page.run('document.querySelector(".tw-weeks button").click()');
      assert.equal(await page.run(top), 'Test Album One');
      await page.press('Escape');
      assert.ok(await page.until(`${top} === 'Saved Mix'`));
      const sort = (s,v) => page.run(`(() => {const e=document.querySelector('[aria-label="Sort ${s}"]'); e.value='${v}';e.dispatchEvent(new Event('change'));})()`);
      await sort('Playlists','name');
      await sort('Albums','played');
      const first = 'document.querySelector(".ts-shelfrow b").textContent';
      assert.equal(await page.run(first), 'Local Files');
      await sort('Playlists','played');
      assert.equal(await page.run(first), 'Saved Mix');
      await sort('Playlists','recent');
      assert.equal(await page.run(first), 'Test Playlist');
      assert.equal(await page.run(`document.querySelector('[aria-label="Sort Albums"]').value`), 'played');
      assert.equal(await page.run(`document.querySelector('[aria-label="Sort Blends"]').value`), 'recent');
      await page.run('nav.style.setProperty("--left-sidebar-width","72")');
      assert.ok(await page.until('!document.querySelector(".tw-turn").checkVisibility() && document.querySelector(".rail-covers").checkVisibility()'));
      await page.run('nav.style.setProperty("--left-sidebar-width","288")');
      const change = height => page.send('Emulation.setDeviceMetricsOverride',{width:1440,height,deviceScaleFactor:1,mobile:false});
      await change(640);
      assert.ok(await page.until('document.querySelector(".tw-turn").offsetWidth === 76'));
      await change(480);
      assert.ok(await page.until('document.querySelector(".tw-turn").offsetWidth === 48 && document.querySelector(".tt-list").offsetHeight > 120'));
    }),

    it('listening record: For you now stays still under the pointer and hiding a pick keeps the library item', 'normal', async page => {
      assert.ok(await page.until('document.querySelector(".tt-pick")'));
      const pick = 'document.querySelector(".tt-pick .tt-item")';
      const [x,y] = await page.run(`(() => { const r = ${pick}.getBoundingClientRect();return [r.left + 16, r.top + 16]; })()`);
      await page.send('Input.dispatchMouseEvent', {type:'mouseMoved', x,y});
      const before = await page.run(`${pick}.dataset.uri`);
      await page.run('window.reverse = true; __fake.renamePlaylist("pl1","New title",{event:"root"})');
      assert.ok(await page.until('document.querySelector(".tt-item b").textContent === "New title"'));
      assert.equal(await page.run(`${pick}.dataset.uri`),before);
      await page.send('Input.dispatchMouseEvent', {type:'mouseMoved', x:600,y:4});
      assert.ok(await page.until(`${pick}.dataset.uri !== "${before}"`));
      await page.run('document.querySelector(".tt-hide").click()');
      assert.ok(await page.run(`!!hiddenPick && [...document.querySelectorAll('.tt-list .tt-item')].some(n=>n.dataset.uri===hiddenPick && !n.closest('.tt-pick'))`));
    }, {first:`const standIn = {
      order(items,options) {
        const {surface,limit} = options;
        if (surface!=='sidebar') return real.order(items,options);
        if (!limit) throw Error();
        return items.filter(i => i.uri === (window.reverse?'spotify:album:alb1':'spotify:playlist:pl2') && i.uri!==window.hiddenPick).map(item=>({item,reason:'Fixture'}));
      },
      hide(uri) { window.hiddenPick=uri; }
    };
    let real;
    Object.defineProperty(window, 'TessTaste', { get: () => ({ ...real, ...standIn }), set(value) { real = value; } });`}),

    it('shelf names are readable before hover and Local Files stays in its own space', 'normal', async page => {
      await page.run('document.getElementById("Desktop_LeftSidebar_Id").style.width = "820px"; document.getElementById("main").style.left = "820px"');
      assert.ok(await page.until('document.querySelectorAll(".ts-shelfrow .ts-sleeve").length >= 3'));
      await page.run(`document.querySelector('.ts-shelf').scrollIntoView()`);
      const positions = () => page.run(`[...document.querySelectorAll('.ts-shelfrow .ts-sleeve')].slice(0, 3).map(row => {
        const name = row.querySelector('b'), b = row.getBoundingClientRect();
        const art = row.querySelector('.tt-art').getBoundingClientRect();
        return [name.textContent, name.checkVisibility({opacityProperty:true}), getComputedStyle(name).writingMode,
          b.left, b.right, art.left >= b.left && art.right <= b.right, art.width, art.height];
      })`);
      const before = await positions();
      assert.equal(before.length, 3);
      for (const [name, visible, direction, , , inside, w, h] of before) {
        assert.ok(visible && inside && direction === 'horizontal-tb' && w === h && w >= 100);
        assert.ok(await hoverSleeve(page, name));
        await settle(page, 100);
        assert.deepEqual(await positions(), before, 'hover never shifts or covers a neighbour');
      }
      assert.equal(before[2][0], 'Local Files');
      const [x, y] = await page.run(`(() => { const r = document.querySelector('.ts-sleeve:hover').getBoundingClientRect(); return [r.x + 32, r.y + 32]; })()`);
      await clickAt(page, x, y);
      assert.ok(await page.until('__fake.logs.includes("push /collection/local-files")', 1500));
    }),

    ...[false, true].map((reduced) => slow(`moving along the shelf opens every item once${reduced ? ', with less motion too' : ''}`, 'normal', async (page) => {
      await page.run('document.getElementById("Desktop_LeftSidebar_Id").style.width = "820px"; document.getElementById("main").style.left = "820px"');
      assert.ok(await page.until('document.documentElement.classList.contains("tess-lib-wide") && document.querySelectorAll(".ts-shelfrow .ts-sleeve").length >= 3', 4000), 'the full-size shelf shows');
      await settle(page, 500);
      await page.run(`document.querySelector('.ts-shelf').scrollIntoView()`);
      const row = await page.run(`(() => {
        const el = document.querySelector('.ts-shelfrow'), r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, y: r.top + r.height / 2, names: [...el.querySelectorAll('.ts-sleeve')].map((s) => s.dataset.name) };
      })()`);
      const seq = [];
      const end = Math.min(row.right - 5, row.left + 600);
      for (let x = row.left + 5; x <= end; x += 8) {
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: row.y });
        await wait(35);
        seq.push(await page.run(`[...document.querySelector('.ts-shelfrow').querySelectorAll('.ts-sleeve')].filter((s) => s.matches(':hover')).map((s) => s.dataset.name).join(',') || null`));
      }
      const runs = [];
      for (const name of seq) if (name !== null && runs[runs.length - 1] !== name) runs.push(name);
      assert.equal(new Set(runs).size, runs.length, `no item opens twice while crossing (${runs.join(' -> ')})`);
      assert.ok(runs.length <= row.names.length, `the open item changed at most once per item crossed (${runs.join(' -> ')})`);
      assert.ok(row.names.every((n) => runs.includes(n)), `every item opened while crossing (${runs.join(' -> ')})`);
    }, { reduced })),

    ...parts.map((scenario) => it(`${scenario}: the song, the library and the full-screen player are there`, scenario, async (page) => {
      assert.equal(await page.run(title), 'Midnight City Lights');
      assert.ok(await page.until(`${rows} > 3`), 'the library lists something');
      await openPlayer(page);
      await wait(2300); // Tess's slowest steady timer
    })),
    ...[['podcast', 'Episode One: A Very Long Podcast'], ['local-file', 'Local Demo'], ['ads', 'Advertisement'], ['missing-artist-album', 'Just A Title'], ['no-art', 'Midnight City Lights']]
      .map(([scenario, name]) => it(`${scenario} plays without an error`, scenario, async (page) => {
        assert.equal(await page.run(title), name);
        await openPlayer(page);
      })),

    it('everything Spotify has late is picked up once it is there', 'late-services', async (page) => {
      await page.run('__fake.arrive()');
      assert.ok(await page.until(`${rows} > 3 && ${lyricLines} === 4`, 12000), 'the library and the lyrics fill in');
      assert.ok(await page.until('document.querySelector(".thm-title").textContent.endsWith(", Alex")', 3000), 'the greeting learns the name');
      await page.run('__fake.save("Just Saved")');
      assert.ok(await page.until('document.getElementById("tess-timeline").textContent.includes("Just Saved")', 2000), 'and library changes are followed');
    }),
    it('late services: Tess starts before they arrive', 'late-services', async (page) => {
      assert.ok((await page.run('window.__barAt')) < 6000, 'Tess starts without it, well before the 8 s limit');
    }, { first: barWatch }),
    it('late CosmosAsync: starts at once and lyrics fill in when it arrives', 'late-cosmos', async (page) => {
      assert.ok((await page.run('window.__barAt')) < 6000, 'Tess starts without it, well before the 8 s limit');
      await page.run('__fake.arrive()');
      assert.ok(await page.until(`${lyricLines} === 4`, 4000), 'lyrics load once CosmosAsync arrives');
    }, { first: barWatch }),
    it('late CosmosAsync: track Canvas asks for its video once Cosmos arrives', 'late-cosmos', async (page) => {
      await page.run('__fake.arrive()');
      assert.ok(await page.until('__fake.logs.some((l) => l.startsWith("CosmosAsync.get") && l.includes("/manifests/v9/json/sources/vid1"))', 4000), 'the track Canvas asks for its manifest');
    }),
    it('late CosmosAsync: canvas still retries when lyrics were already there', 'late-cosmos-lyrics', async (page) => {
      assert.ok(await page.until(`${lyricLines} > 0`, 4000), 'fallback lyrics are on screen');
      await page.run('__fake.arrive()');
      assert.ok(await page.until('__fake.logs.some((l) => l.startsWith("CosmosAsync.get") && l.includes("/manifests/v9/json/sources/vid1"))', 4000), 'the track Canvas asks for its manifest');
    }),
    it('late CosmosAsync: artist video starts once Cosmos arrives', 'late-cosmos-artist', async (page) => {
      await page.run('__fake.setPath("/artist/art1")');
      await page.run('__fake.arrive()');
      assert.ok(await page.until('__fake.logs.some((l) => l.startsWith("CosmosAsync.get") && l.includes("/manifests/v9/json/sources/vid1"))', 4000), 'the artist video asks for its manifest');
    }),
    it('late GraphQL: artist video and a missing cover fill in when it arrives', 'late-graphql', async (page) => {
      assert.ok((await page.run('window.__barAt')) < 6000, 'Tess starts without it, well before the 8 s limit');
      await page.run('__fake.setPath("/artist/art1")');
      await page.run('__fake.arrive()');
      assert.ok(await page.until('document.querySelector(".tess-hero-switch")', 8000), 'artist video controls appear after GraphQL arrives');
      assert.ok(await page.until('(document.querySelector(".tt-item[data-uri=\\"spotify:album:alb1\\"] .tt-art")?.style.backgroundImage || "").includes("/art/")', 3000), 'the missing cover fills in');
    }, { first: barWatch }),
    it('late LibraryAPI: the library fills in and follows changes', 'late-libraryapi', async (page) => {
      await page.run('__fake.arrive()');
      assert.ok(await page.until('__fake.logs.some((l) => l.startsWith("LibraryAPI.getContents"))', 4000), 'the library is read once LibraryAPI arrives');
      assert.ok(await page.until(`${rows} > 3`, 2000), 'the library lists something');
      await page.run('__fake.save("Just Saved")');
      assert.ok(await page.until('document.getElementById("tess-timeline").textContent.includes("Just Saved")', 2000), 'library changes are followed');
    }),
    it('Home stops an old Liked Songs scan when the next one finishes first', 'normal', async (page) => {
      assert.ok(await page.until('__tessHome.debug.reads().otd === "done"', 10000));
      const refresh = "window.dispatchEvent(new Event('tess:library-change'))";
      await page.run(`(() => {
        __fake.pages = [];
        Spicetify.Platform.LibraryAPI.getTracks = ({ offset }) => {
          __fake.pages.push(offset);
          if (__fake.pages.length === 1) return new Promise(resolve => {
            __fake.finishOld = () => resolve({ items: Array(500).fill(__fake.tracks.t1) });
          });
          return { items: [] };
        };
        ${refresh};
      })()`);
      assert.ok(await page.until('!!__fake.finishOld', 3000));
      await page.run(refresh);
      assert.ok(await page.until('__fake.pages.length === 2 && __tessHome.debug.reads().otd === "done"', 3000));
      await page.run('new Promise(resolve => { __fake.finishOld(); requestAnimationFrame(() => resolve(true)); })');
      assert.deepEqual(await page.run('__fake.pages'), [0, 0]);
    }),
    it('late LibraryAPI: Home retries its unfinished reads and does not repeat finished ones', 'late-libraryapi', async (page) => {
      assert.ok(await page.until('__tessHome.debug.reads().dial === "incomplete" && __tessHome.debug.reads().otd === "incomplete"', 10000), 'Home tried while LibraryAPI was missing');
      // Count and arrive in one step: a retry already queued can run (and fail) between two separate calls, which adds a read.
      const before = await page.run('(() => { const reads = __tessHome.debug.reads(); __fake.arrive(); return reads; })()');
      assert.ok(await page.until('__tessHome.debug.reads().dial === "done" && __tessHome.debug.reads().otd === "done"', 8000), 'Home reads finish once LibraryAPI arrives');
      assert.ok(await page.run('!document.getElementById("tess-otd").hidden && document.querySelectorAll("#tess-otd .otd-song").length > 0'), 'On this day shows its songs');
      const done = await page.run('__tessHome.debug.reads()');
      assert.equal(done.dialReads, before.dialReads + 1, 'the dial read retried once');
      // The library arriving can ask twice (the retry, then the change event); what matters is that it stops once read.
      assert.ok(done.otdReads > before.otdReads && done.otdReads <= before.otdReads + 2, `On this day read retried (${before.otdReads} -> ${done.otdReads})`);
      await page.run(`(async () => {
        __fake.setPath('/playlist/pl1');
        await new Promise((r) => requestAnimationFrame(r));
        __fake.setPath('/');
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        await new Promise((r) => requestIdleCallback(() => requestIdleCallback(r, { timeout: 2500 }), { timeout: 2500 }));
      })()`);
      const after = await page.run('__tessHome.debug.reads()');
      assert.equal(after.dialReads, done.dialReads, 'a finished dial read is not repeated');
      assert.equal(after.otdReads, done.otdReads, 'a finished On this day read is not repeated');
    }),
    it('a Spotify list that never answers does not re-pick the dial on every visit to Home', 'no-recentlyplayed', async (page) => {
      assert.ok(await page.until('__tessHome.debug.reads().dial === "incomplete" && document.querySelectorAll("#tess-dial img").length > 0', 10000), 'the dial fills from what did answer');
      const before = await page.run('__tessHome.debug.reads().dialReads');
      await page.run(`(async () => {
        __fake.setPath('/playlist/pl1');
        await new Promise((r) => requestAnimationFrame(r));
        __fake.setPath('/');
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        await new Promise((r) => requestIdleCallback(() => requestIdleCallback(r, { timeout: 2500 }), { timeout: 2500 }));
      })()`);
      assert.equal(await page.run('__tessHome.debug.reads().dialReads'), before);
    }),
    it('the Dial stands there from the first moment with the covers from last time', 'lists-hang', async (page) => {
      assert.ok(await page.until('window.__tessListening?.account', 6000));
      await page.run(`localStorage.setItem('tess:dialRing:' + __tessListening.account, JSON.stringify([{ uri: 'spotify:playlist:kept', title: 'Kept From Last Time', img: 'https://i.scdn.co/image/kept', kind: 'playlist' }]))`);
      // the next launch, with Spotify's own lists not answering yet
      const again = page.loaded();
      await page.send('Page.navigate', { url: await page.run('(() => { const u = new URL(location.href); u.searchParams.set("keep", "1"); u.searchParams.set("n", Date.now()); return u.href; })()') });
      await again;
      assert.ok(await page.until('window.__tessReady && document.querySelector("#tess-dial .td-title")?.textContent === "Kept From Last Time"', 5000), 'shown before any list has answered');
      // Spotify's own band of page colour is gone at once on any page but an artist's, never faded out over the next
      assert.deepEqual(await page.run(`(() => { const host = document.querySelector('#main-view main') || document.querySelector('#main-view').appendChild(document.createElement('main')); const box = document.createElement('div'); box.innerHTML = '<div style="background-color: rgb(120, 0, 0); transition: background-color 1s"></div>'; host.appendChild(box); const s = getComputedStyle(box.firstChild); const out = [s.backgroundColor, s.transitionDuration]; box.remove(); return out; })()`), ['rgba(0, 0, 0, 0)', '0s']);
    }),
    it('a Spotify list that is asked and never answers does not keep the dial empty', 'recents-hang', async (page) => {
      assert.ok(await page.until('document.querySelectorAll("#tess-dial img").length > 0', 12000), 'the dial fills from what did answer');
      assert.equal(await page.run('__tessHome.debug.reads().dial'), 'incomplete');
    }),
    it('late Menu: the walk joins the account menu when it arrives', 'late-menu', async (page) => {
      assert.equal(await page.run('(Spicetify.__menuItems || []).length'), 0, 'Tess started before the menu was there');
      await page.run('__fake.arrive()');
      assert.ok(await page.until('(Spicetify.__menuItems || []).length === 1', 4000), 'the walk is added once; Settings is already Spotify\u2019s own item');
      await page.run('__tess.dispose()');
      assert.equal(await page.run('Spicetify.__menuItems.length'), 0, 'and goes away with Tess');
    }),
    it('late UserAPI: the greeting learns the name when it arrives', 'late-userapi', async (page) => {
      await page.run('__fake.arrive()');
      assert.ok(await page.until('document.querySelector(".thm-title").textContent.endsWith(", Alex")', 5000), 'the greeting shows the name');
    }),
    it('word highlights keep the original lyric, follow syllables and seek in both directions', 'lyrics-words', async (page) => {
      await openPlayer(page);
      const at = (ms) => page.run(`(() => {
        Spicetify.Player.pause(); Spicetify.Player.seek(${ms}); __tess.debug.npTick();
        const line = document.querySelector('#tess-np .tn-line.on');
        return [line.textContent, [...line.querySelectorAll('.tn-word.sung')].map(w => w.textContent).join('').trim()];
      })()`);
      assert.ok(await page.until(`${lyricLines} === 3`, 3000));
      assert.deepEqual(await at(1600), ['One two, three', 'One two,']);
      assert.deepEqual(await at(4500), ['One two, three', 'One two, three']);
      assert.deepEqual(await at(700), ['One two, three', 'One']);
      // only the line is timed here, so its three words take as long as they take to sing, not the six seconds to the next
      assert.deepEqual(await at(8200), ['Four five six', 'Four five six']);
      assert.deepEqual(await at(13000), ['• • •', '']);
    }),
    // ---- the player as Krish saw it on a MacBook ----
    it('a line with a long break after it is not spread over the break, and each word fills as it is sung', 'lyrics-gap', async (page) => {
      await openPlayer(page);
      assert.ok(await page.until(`${lyricLines} === 2`, 3000));
      const at = (ms) => page.run(`(() => {
        Spicetify.Player.pause(); Spicetify.Player.seek(${ms}); __tess.debug.npTick();
        const words = [...document.querySelectorAll('#tess-np .tn-line.on .tn-word')];
        return { sung: words.filter((w) => w.classList.contains('sung')).length,
          fill: words.map((w) => { const a = w.getAnimations()[0]; return a ? Math.round(100 - parseFloat(getComputedStyle(w).backgroundPositionX)) : null; }) };
      })()`);
      const early = await at(400);
      assert.equal(early.fill[0] > 0 && early.fill[0] < 100, true, 'the first word is part way filled: ' + early.fill);
      assert.equal(early.fill[3], 0, 'the last has not begun: ' + early.fill);
      assert.equal((await at(4000)).sung, 4, 'all four words are sung in four seconds, not held back until the next line');
      await page.run('Spicetify.Player.seek(100); Spicetify.Player.play(); __tess.debug.npTick()');
      const fill = 'parseFloat(getComputedStyle(document.querySelector("#tess-np .tn-line.on .tn-word")).backgroundPositionX)';
      const first = await page.run(fill);
      await settle(page, 200);
      assert.ok(await page.run(fill) < first, 'the fill moves on its own while the song plays');
    }),
    it('clicking a word jumps to that word, and to the start of its line where words have no times', 'lyrics-words', async (page) => {
      await openPlayer(page);
      assert.ok(await page.until(`${lyricLines} === 3`, 3000));
      const click = (line, word) => page.run(`(() => {
        Spicetify.Player.pause(); document.querySelectorAll('#tess-np .tn-line')[${line}].querySelectorAll('.tn-word')[${word}].click();
        return Math.round(Spicetify.Player.getProgress());
      })()`);
      assert.equal(await click(0, 1), 1201, 'the word "two," has its own time');
      assert.equal(await click(0, 2), 4001);
      assert.equal(await click(1, 2), 6001, 'no word times: the line starts over');
    }),
    it('changing playlists stops the old queue after the pending page', 'window-queue', async (page) => {
      await page.run(`Spicetify.Platform.PlayerAPI.getState().context.uri = 'spotify:playlist:old'; __fake.queueSongs(411); __fake.holdPlaylist = 1`);
      await openQueue(page);
      assert.ok(await page.until('__fake.waiting() === 1', 2000), 'the first playlist page is in flight');
      await page.run(`Spicetify.Platform.PlayerAPI.getState().context.uri = 'spotify:playlist:new'; __fake.queueSongs(0)`);
      assert.ok(await page.until(`__fake.logs.includes('PlaylistAPI.getContents spotify:playlist:new 500')`, 3000), 'the new playlist finishes');
      await page.run(`(async () => { __fake.answer(); await new Promise(r => requestAnimationFrame(r)); })()`);
      assert.deepEqual(await page.run(`__fake.logs.filter(l => l.startsWith('PlaylistAPI.getContents spotify:playlist:old '))`),
        ['PlaylistAPI.getContents spotify:playlist:old 0']);
      assert.equal(await page.run('document.querySelectorAll("#tess-np .tn-card[data-when=played]").length'), 30);
    }),
    it('going back along the queue reaches the first song of the list, though Spotify hands over only the last three', 'window-queue', async (page) => {
      await openQueue(page);
      assert.ok(await page.until('document.querySelector("#tess-np .tn-card b").textContent === "Running order song 0"', 3000), 'the row starts at the start of the list');
      assert.equal(await page.run('document.querySelectorAll("#tess-np .tn-card[data-when=played]").length'), 30);
      assert.ok(await page.until(`Math.abs(${offCentre}) < 3`, 3000), 'and still sits on the song playing');
    }),
    it('the bar starts at the cover: its left end and its progress line, and the artist line fades instead of cutting a letter', 'normal', async (page) => {
      const box = (s) => page.run(`(() => { const r = document.querySelector('${s}').getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom }; })()`);
      const [bar, art, line] = [await box('#tess-bar'), await box('#tess-bar .tb-art'), await box('#tess-bar .tb-prog')];
      assert.ok(Math.abs(art.left - bar.left) < 1 && Math.abs(art.bottom - bar.bottom) < 1, `the cover is the bar's end: ${JSON.stringify([bar, art])}`);
      assert.ok(Math.abs(line.left - art.right) < 1, `the line begins where the cover ends: ${line.left} and ${art.right}`);
      const sub = await page.run(`(() => { const s = document.querySelector('#tess-bar .tb-sub'); s.classList.add('scrolling'); return { mask: getComputedStyle(s).webkitMaskImage, room: parseFloat(getComputedStyle(s).paddingLeft) }; })()`);
      assert.match(sub.mask, /^linear-gradient\(90deg, (transparent|rgba\(0, 0, 0, 0\))/);
      assert.ok(sub.room >= 10, 'with room to fade in');
    }),
    it("every cover gives the app its colour, and grey words still read on the window's light", 'normal', async (page) => {
      const cover = (bg, dot) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="${bg}"/><circle cx="150" cy="150" r="90" fill="${dot}"/></svg>`)}`;
      const seen = {};
      for (const [n, [name, bg, dot]] of Object.entries(Object.entries({ black: ['#050505', '#101010'], white: ['#ffffff', '#eeeeee'], grey: ['#808080', '#9a9a9a'], sky: ['#8fa9bc', '#e9a9ad'], neon: ['#00ff66', '#ff00cc'], yellow: ['#ffee00', '#ffd000'], red: ['#ff0000', '#c00000'] }).map(([k, v]) => [k, ...v]))) {
        const url = cover(bg, dot);
        await page.run(`(() => { window.__prevAmb = document.querySelector('#tess-ambient canvas.on'); const t = __fake.tracks.t1, url = ${JSON.stringify(url)}; __fake.setTrack({ ...t, uri: 'spotify:track:col${n}', metadata: { ...t.metadata, image_xlarge_url: url }, album: { ...t.album, images: [{ url }] } }); })()`);
        await page.until(`document.querySelector('#tess-ambient canvas.on') && document.querySelector('#tess-ambient canvas.on') !== window.__prevAmb`, 2500);
        await settle(page, 180);
        seen[name] = await page.run(`(() => {
          const c = document.querySelector('#tess-ambient canvas.on'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          const lum = (r, g, b) => [r, g, b].map((v) => (v / 255 + 0.055) / 1.055).reduce((t, v, i) => t + v ** 2.4 * [0.2126, 0.7152, 0.0722][i], 0);
          let worst = 99, spread = 0;
          for (let i = 0; i < d.length; i += 4) {
            const under = [d[i], d[i + 1], d[i + 2]].map((v) => v * 0.945 + 14);
            worst = Math.min(worst, (lum(...under.map((v) => v * 0.38 + 158)) + 0.05) / (lum(...under) + 0.05));
            spread = Math.max(spread, Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]));
          }
          return { accent: document.documentElement.style.getPropertyValue('--tess-accent'), worst, spread, line: getComputedStyle(document.querySelector('#tess-bar .tb-prog i')).backgroundColor };
        })()`);
      }
      for (const [name, s] of Object.entries(seen)) assert.ok(s.worst >= 4.5, `${name}: grey words read at ${s.worst.toFixed(2)}:1`);
      for (const name of ['black', 'white', 'grey']) assert.equal(seen[name].accent, '#fff', `${name} has no colour to give`);
      for (const name of ['sky', 'neon', 'yellow', 'red']) {
        assert.match(seen[name].accent, /^rgb/, `${name} gives an accent`);
        assert.ok(seen[name].spread > (name === 'sky' ? 25 : 55), // a dusty blue stays dusty
           `${name} lights the window richly: ${seen[name].spread}`);
      }
      assert.notEqual(seen.neon.line, seen.red.line, 'the progress line follows the song');
      // the full-screen line, the volume line and the look switch wear it too
      await openPlayer(page);
      const [scrub, look] = await page.run(`[getComputedStyle(document.querySelector('#tess-np .tn-scrub i')).backgroundColor, getComputedStyle(document.querySelector('#tess-np .tn-look button[aria-checked=true]')).backgroundColor]`);
      await settle(page, 1000);
      assert.match(await page.run('getComputedStyle(document.querySelector("#tess-np .tn-vol")).backgroundImage'), /linear-gradient/);
      assert.deepEqual([scrub !== 'rgba(255, 255, 255, 0.88)', look !== 'rgba(255, 255, 255, 0.92)'], [true, true]);
    }),
    it('no cover and no tile of Spotify\'s ever lights the window with a gradient of several hues', 'normal', async (page) => {
      const field = `(() => {
        const c = document.querySelector('#tess-ambient canvas.on'); if (!c) return null;
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, hues = [];
        let chroma = 0;
        for (let i = 0; i < d.length; i += 4) {
          const [r, g, b] = [d[i], d[i + 1], d[i + 2]], hi = Math.max(r, g, b), c = hi - Math.min(r, g, b);
          chroma = Math.max(chroma, c);
          if (c > 14) hues.push(60 * (hi === r ? ((g - b) / c + 6) % 6 : hi === g ? (b - r) / c + 2 : (r - g) / c + 4));
        }
        const apart = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
        return { chroma, spread: Math.round(Math.max(0, ...hues.map((h) => apart(h, hues[0])))), accent: document.documentElement.style.getPropertyValue('--tess-accent') };
      })()`;
      const two = (a, b) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="${a}"/><rect y="170" width="300" height="130" fill="${b}"/></svg>`)}`;
      const covers = { tile: '/art/liked.svg', dusk: '/art/photo.svg', violet: two('#7a3cff', '#5a20c8'), 'blue and purple': two('#2450d8', '#9a30d0'), 'red and green': two('#d02a20', '#1f9a4a'), orange: two('#e8702a', '#c85a18') };
      const seen = {};
      let n = 0;
      for (const [name, url] of Object.entries(covers)) {
        await page.run(`(() => { window.__prevAmb = document.querySelector('#tess-ambient canvas.on'); const t = __fake.tracks.t1, url = new URL(${JSON.stringify(url)}, location.origin).href; __fake.setTrack({ ...t, uri: 'spotify:track:hue${n++}', metadata: { ...t.metadata, image_xlarge_url: url }, album: { ...t.album, images: [{ url }] } }); })()`);
        assert.ok(await page.until(`document.querySelector('#tess-ambient canvas.on') && document.querySelector('#tess-ambient canvas.on') !== window.__prevAmb`, 3000), `${name} lit the window`);
        seen[name] = await page.run(field);
      }
      for (const [name, s] of Object.entries(seen)) assert.ok(s.spread <= 25, `${name}: one hue, not ${s.spread} degrees of them`);
      for (const name of ['violet', 'red and green', 'orange']) {
        assert.ok(seen[name].chroma > 45, `${name} lights the window in its colour: ${seen[name].chroma}`);
        assert.match(seen[name].accent, /^rgb/);
      }
      // the Liked Songs page asks for its tile's light, and Home's Dial for its patch: the orange song keeps the window
      await page.run('__tess.light("https://misc.scdn.co/liked-songs/liked-songs-300.jpg")');
      await settle(page, 1300);
      assert.deepEqual(await page.run(field), seen.orange, 'the song still lights it');
      for (const url of ['https://misc.scdn.co/liked-songs/liked-songs-300.jpg', 'https://daily-mix.scdn.co/covers/1.jpg', 'https://pickasso.spotifycdn.com/image/x']) assert.equal(await page.run(`__tess.tintOf(${JSON.stringify(url)})`), '', url);
      assert.equal(await page.run(`__tess.tintOf(${JSON.stringify(two('#1f9a4a', '#177a3a'))})`), '', 'no green patch on an orange window');
      assert.match(await page.run(`__tess.tintOf(${JSON.stringify(two('#d8501a', '#b04010'))})`), /^rgb/, 'one of the same hue is welcome');
    }),
    it('a picture the browser may not read never turns the covers after it grey', 'normal', async (page) => {
      // Some mix and collage tiles come from servers that give no leave to read them. Sampling one locks the canvas
      // it is drawn on, so that canvas must not be used again.
      const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
      const { createServer } = await import('node:http');
      const server = createServer((req, res) => { res.writeHead(200, { 'content-type': 'image/png' }); res.end(dot); });
      await new Promise((done) => server.listen(0, '127.0.0.1', done));
      try {
        assert.equal(await page.run(`__tess.tintOf('http://127.0.0.1:${server.address().port}/tile.png').then(() => 'read')`), 'read');
        await page.run(`(() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.fillStyle = '#a89ad0'; x.fillRect(0, 0, 64, 64);
          const t = __fake.tracks.t1, url = c.toDataURL(); __fake.setTrack({ ...t, uri: 'spotify:track:after', metadata: { ...t.metadata, image_xlarge_url: url }, album: { ...t.album, images: [{ url }] } }); })()`);
        assert.ok(await page.until(`document.documentElement.style.getPropertyValue('--tess-accent').startsWith('rgb')`, 4000), 'the next cover still gives its colour');
      } finally { server.close(); }
    }),
    slow('a lavender cover with skin and dark hair gives lavender everywhere, never royal blue or brown, and a cover of several colours keeps them in full screen', 'normal', async (page) => {
      // the shares of a portrait on a coloured ground: what the owner saw go blue and brown in full screen, and black elsewhere
      const portrait = (ground) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="${ground}"/><ellipse cx="150" cy="130" rx="55" ry="85" fill="#2b211f"/><ellipse cx="150" cy="120" rx="30" ry="42" fill="#d9a88a"/><rect x="85" y="200" width="130" height="100" fill="#cf9c7c"/><rect x="110" y="280" width="80" height="20" fill="#4c9aa8"/></svg>`)}`;
      // hue and strength as the eye sees them (OKLCH), and how the quietest words of each place read
      // `shade` is what the words are made of (white unless given), `start` how far across the window they begin
      const field = (canvas, words, shade = [255, 255, 255], start = 0) => page.run(`(() => {
        const c = document.querySelector('${canvas}'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const lin = (v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        const lum = (rgb) => rgb.reduce((t, v, i) => t + lin(v) * [0.2126, 0.7152, 0.0722][i], 0);
        let from = 999, to = -999, strongest = 0, worst = 99;
        for (let i = 0; i < d.length; i += 4) {
          const rgb = [d[i], d[i + 1], d[i + 2]], [r, g, b] = rgb.map(lin);
          if (i / 4 % c.width < c.width * ${start}) continue;
          const l = Math.cbrt(.4122 * r + .5363 * g + .0514 * b), m = Math.cbrt(.2119 * r + .6807 * g + .1074 * b), s = Math.cbrt(.0883 * r + .2817 * g + .63 * b);
          const x = 1.978 * l - 2.4286 * m + .4506 * s, y = .0259 * l + .7828 * m - .8087 * s, h = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
          from = Math.min(from, h); to = Math.max(to, h); strongest = Math.max(strongest, Math.hypot(x, y));
          worst = Math.min(worst, (lum(rgb.map((v, n) => v * (1 - ${words}) + ${JSON.stringify(shade)}[n] * ${words})) + .05) / (lum(rgb) + .05));
        }
        return { from: Math.round(from), to: Math.round(to), strongest, worst };
      })()`);
      const play = (url, n) => page.run(`(() => { const t = __fake.tracks.t1, url = ${JSON.stringify(url)}; __fake.setTrack({ ...t, uri: 'spotify:track:port${n}', metadata: { ...t.metadata, image_xlarge_url: url }, album: { ...t.album, images: [{ url }] } }); })()`);
      await play(portrait('#8c7fc4'), 0);
      await settle(page, 1300);
      const window = await field('#tess-ambient canvas.on', 0.6);
      await openPlayer(page);
      await settle(page, 300);
      const room = await field('#tess-np .tn-glow', 0.74);
      for (const [name, f] of Object.entries({ window, room })) {
        assert.ok(f.from >= 280 && f.to <= 312, `${name}: lavender from edge to edge, got hues ${f.from} to ${f.to}`);
        assert.ok(f.strongest > 0.05 && f.strongest < 0.12, `${name}: seen, and not neon: ${f.strongest.toFixed(3)}`);
        assert.ok(f.worst >= 4.5, `${name}: the quietest words read at ${f.worst.toFixed(1)}:1`);
      }
      const accent = (await page.run(`document.documentElement.style.getPropertyValue('--tess-accent')`)).match(/\d+/g).map(Number);
      assert.ok(accent[2] > accent[0] && accent[0] >= accent[1] - 2 && accent[2] - accent[1] > 40, `what is on is lavender too: ${accent}`);
      // every other kind of cover: the room's words read on it
      for (const [n, ground] of ['#e9e4f7', '#d8b98a', '#e01525', '#0a0a0c', '#fbfbfb', '#ffe000', '#00d0ff'].entries()) {
        await play(portrait(ground), n + 1);
        await settle(page, 60);
        await page.until(`!document.querySelector('#tess-np .tn-previous')?.getAnimations().length`, 3000);
        const f = await field('#tess-np .tn-glow', 0.74);
        assert.ok(f.worst >= 4.5, `${ground}: ${f.worst.toFixed(1)}:1`);
        // waiting lyrics, on the brightest spot of the half they stand on: white with a third of the accent, at half strength
        const accent = await page.run(`document.documentElement.style.getPropertyValue('--tess-accent')`), ink = accent.startsWith('rgb') ? accent.match(/\d+/g).map(Number) : [255, 255, 255];
        const lines = await field('#tess-np .tn-glow', 0.5, ink.map((v) => 0.32 * v + 0.68 * 255), 0.5);
        assert.ok(lines.worst >= 3, `${ground}: waiting lyrics at ${lines.worst.toFixed(2)}:1`);
      }
      // the room is the picture: blue sky above red sand stays blue above and red below, with no hue of its own between
      await play(`data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="150" fill="#3f8fd0"/><rect y="150" width="300" height="150" fill="#c8452f"/></svg>')}`, 20);
      await settle(page, 60);
      const [above, below] = await page.run(`(() => { const x = document.querySelector('#tess-np .tn-glow').getContext('2d'); return [[7, 2], [7, 25]].map(([u, v]) => [...x.getImageData(u, v, 1, 1).data].slice(0, 3)); })()`);
      assert.ok(above[2] > above[0] + 25, `blue above: ${above}`);
      assert.ok(below[0] > below[2] + 25, `red below: ${below}`);
    }),
    it('the full-screen room is lit from behind the artwork, falls into shadow, stands still, and the light goes where the artwork goes', 'normal', async (page) => {
      const url = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#8c7fc4"/></svg>')}`;
      await page.run(`(() => { const t = __fake.tracks.t1, url = ${JSON.stringify(url)}; __fake.setTrack({ ...t, uri: 'spotify:track:lit', metadata: { ...t.metadata, image_xlarge_url: url }, album: { ...t.album, images: [{ url }] } }); })()`);
      await settle(page, 300);
      await openPlayer(page);
      await settle(page, 1200);
      // where the brightest point is across the window, and how much light is left in the corner furthest from it
      const room = () => page.run(`(() => {
        const c = document.querySelector('#tess-np .tn-glow'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const light = (x, y) => { const i = (y * c.width + x) * 4; return d[i] + d[i + 1] + d[i + 2]; };
        let most = 0, sum = 0, n = 0;
        for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) most = Math.max(most, light(x, y));
        for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (light(x, y) >= most - 2) { sum += x; n++; }
        return { at: (sum / n + 0.5) / c.width, corner: light(c.width - 1, c.height - 1) / most };
      })()`);
      const art = () => page.run(`(() => { const r = document.querySelector('#tess-np .tn-cover').getBoundingClientRect(); return (r.left + r.width / 2) / innerWidth; })()`);
      const beside = await room();
      assert.ok(Math.abs(beside.at - await art()) < 0.06, `the light stands behind the artwork: ${beside.at.toFixed(2)} and ${(await art()).toFixed(2)}`);
      assert.ok(beside.corner > 0.4 && beside.corner < 0.75, `the far corner is in shadow, not black: ${beside.corner.toFixed(2)}`);
      await page.run('document.querySelector("#tess-np .tn-lyr").click()');
      await settle(page, 1200);
      const alone = await room();
      assert.ok(Math.abs(alone.at - 0.5) < 0.04 && Math.abs(await art() - 0.5) < 0.04, `without the words both stand in the middle: ${alone.at.toFixed(2)}`);
      assert.ok(await page.until('document.querySelector("#tess-np .tn-previous").hidden && document.querySelector("#tess-np .tn-previous").width === 0', 2000), 'the old light is let go');
      assert.equal(await page.run('document.querySelector("#tess-np .tn-bg").getAnimations({ subtree: true }).length'), 0, 'once lit, nothing behind the words runs');
      assert.equal(await page.run('getComputedStyle(document.querySelector("#tess-np .tn-glow")).filter'), 'none', 'and nothing is blurred by the page');
    }),
    // ---- the things that should feel real ----
    it('the record has weight, catches the light, and turns under the hand on the progress line', 'long-queue', async (page) => {
      await openPlayer(page);
      await page.run('document.querySelector("#tess-np [data-look=vinyl]").click()');
      const spin = 'document.querySelector("#tess-np .tn-rotor").getAnimations()[0]';
      assert.ok(await page.until(`document.querySelector("#tess-np .tn-platter").classList.contains("turning") && ${spin}?.playState === "running" && ${spin}.playbackRate === 1`, 6000), 'up to speed');
      assert.equal(await page.run('getComputedStyle(document.querySelector("#tess-np .tn-sheen")).animationPlayState'), 'running', 'the light moves on it');
      assert.ok(await page.run('!!document.querySelector("#tess-np .tn-rotor .tn-dust")'), 'and there is dust to see it turn by');
      // A slow machine can leave over a second between frames, so no reading part-way down is certain. What holds
      // everywhere: switching off does not stop it dead, and it does run down.
      const atPause = await page.run(`(async () => { __fake.setPaused(true); await new Promise((r) => setTimeout(r, 0)); return ${spin}.playbackRate; })()`);
      assert.ok(atPause > 0, `switched off it does not stop dead (${atPause})`);
      const ranDown = await page.until(`${spin}?.playbackRate < 1`, 20000);
      const seen = ranDown ? '' : await page.run(`(async () => { let frames = 0; const t = performance.now(); await new Promise((r) => { const f = () => { frames++; performance.now() - t < 3000 ? requestAnimationFrame(f) : r(); }; requestAnimationFrame(f); });
        const a = document.querySelector('#tess-np .tn-rotor').getAnimations()[0]; return JSON.stringify({ frames, ms: Math.round(performance.now() - t), rate: a.playbackRate, state: a.playState, pending: a.pending, playing: Spicetify.Player.isPlaying(), hidden: document.hidden, turning: document.querySelector('#tess-np .tn-platter').className }); })()`);
      assert.ok(ranDown, `it runs down ${seen}`);
      assert.ok(await page.until('!document.querySelector("#tess-np .tn-platter").classList.contains("turning")', 20000), 'and stops');
      const at = (f, type) => `(() => { const s = document.querySelector('#tess-np .tn-scrub'), r = s.getBoundingClientRect();
        s.dispatchEvent(new PointerEvent('${type}', { button: 0, pointerId: 1, clientX: r.left + r.width * ${f}, bubbles: true })); })()`;
      await page.run(at(0.2, 'pointerdown'));
      await wait(700);
      const before = await page.run(`${spin}.currentTime`);
      await page.run(at(0.3, 'pointermove'));
      const turned = await page.run(`${spin}.currentTime`) - before;
      assert.ok(Math.abs(turned - 0.1 * 3 * 8000) < 60, `a tenth of the song turns it a tenth of three turns (${turned})`);
      const line = () => page.run(`(() => { const s = document.querySelector('#tess-np .tn-scrub'), w = s.getBoundingClientRect().width; return [s.querySelector('i').getBoundingClientRect().width / w, s.querySelector('b').style.left, s.classList.contains('held'), s.classList.contains('settling')]; })()`);
      const [width, knob, held, settling] = await line();
      assert.ok(Math.abs(width - 0.3) < 0.01, `the line is under the pointer at once (${width})`);
      assert.deepEqual([parseFloat(knob), held, settling], [30, true, false]);
      await page.run(at(1.2, 'pointermove'));
      assert.match(await page.run('document.querySelector("#tess-np .tn-scrub").style.transform'), /scaleX\(1\.0/, 'pulled past the end it gives');
      await page.run(at(0.5, 'pointerup'));
      assert.equal(await page.run('document.querySelector("#tess-np .tn-scrub").style.transform'), '', 'and springs back');
      // the words ease to the new place first
      await settle(page, 900);
      assert.deepEqual(await page.run('document.querySelector("#tess-np").getAnimations({ subtree: true }).filter((a) => a.playState === "running" && a.animationName !== "tess-marquee" && a.animationName !== "tess-drift").map((a) => a.animationName || a.transitionProperty)'), [], 'paused and let go, nothing moves');
    }),
    it('a line lights a fifth of a second before it is sung, in the side panel and full screen', 'lyrics-gap', async (page) => {
      // where the song is when the second line (sung at 20 s) lights up
      const litAt = async (list) => {
        await page.run(`(() => {
          Spicetify.Player.seek(18300); Spicetify.Player.play();
          window.__lit = 0;
          const line = document.querySelectorAll('${list} .tn-line')[1];
          new MutationObserver((_, seen) => { if (line.classList.contains('on')) { window.__lit = Spicetify.Player.getProgress(); seen.disconnect(); } })
            .observe(line, { attributes: true });
        })()`);
        assert.ok(await page.until('window.__lit > 0', 4000), `${list}: the line lights`);
        return page.run('window.__lit');
      };
      assert.ok(await page.until('document.querySelectorAll(".tess-side-lyrics .tn-line").length === 2', 4000), 'the side panel has the words');
      const side = await litAt('.tess-side-lyrics');
      assert.ok(side > 19700 && side < 19870, `side panel: lit at ${Math.round(side)} ms for a line sung at 20000`);
      await openPlayer(page);
      assert.ok(await page.until(`${lyricLines} === 2`, 3000));
      const full = await litAt('#tess-np');
      assert.ok(full > 19700 && full < 19870, `full screen: lit at ${Math.round(full)} ms for a line sung at 20000`);
    }),
    it('the side card fills the sung word gradually, one at a time, and rests when out of sight', 'lyrics-gap', async (page) => {
      const card = 'document.querySelector(".tess-side-lyrics")';
      const words = `[...${card}.querySelectorAll('.tn-line.on .tn-word')]`;
      const fills = () => page.run(`${words}.map((w) => Math.round(100 - parseFloat(getComputedStyle(w).backgroundPositionX)))`);
      const running = () => page.run(`${card}.getAnimations({ subtree: true }).filter((a) => a.effect.target.matches('.tn-word') && a.playState === 'running').length`);
      assert.ok(await page.until(`${card}.querySelectorAll('.tn-line').length === 2`, 4000), 'the side card has the words');
      await page.run('Spicetify.Player.seek(400); Spicetify.Player.pause()');
      assert.ok(await page.until(`${words}[0]?.getAnimations().length === 1`, 4000));
      const early = await fills();
      assert.ok(early[0] > 0 && early[0] < 100 && early[3] === 0, 'the first word is part way filled: ' + early);
      assert.equal(await page.run(`getComputedStyle(${words}[0]).color`), 'rgba(0, 0, 0, 0)', 'the gradient is what shows, also once the word counts as sung');
      await page.run('Spicetify.Player.seek(100); Spicetify.Player.play()');
      assert.ok(await page.until(`${words}[2].getAnimations()[0]?.playState === 'running'`, 8000), 'later words start by themselves');
      assert.equal(await running(), 1, 'only the word being sung moves');
      // out of sight: nothing is left animating
      await page.run(`Spicetify.Player.seek(100); ${card}.style.display = 'none'`);
      assert.ok(await page.until(`${card}.getAnimations({ subtree: true }).filter((a) => a.effect.target.matches('.tn-word')).length === 0`, 4000), 'hidden, the fill is dropped');
      await page.run(`${card}.style.display = ''`);
      assert.ok(await page.until(`${words}[0].getAnimations().length === 1`, 4000), 'back again');
      // paused in full screen and closed: the card shows how far the line got, though no clock is ticking
      await openPlayer(page);
      await page.run('Spicetify.Player.seek(5000); Spicetify.Player.pause()');
      await page.run('document.querySelector("#tess-np .tn-close").click()');
      assert.ok(await page.until(`!document.documentElement.classList.contains('tess-np-open') && ${words}[3].getAnimations().length === 1`, 4000));
      assert.deepEqual(await fills(), [100, 100, 100, 100]);
    }),
    it('the side card in the floating panel drops its fill when closed and redraws it on reopen or docking', 'layout', async (page) => {
      await size(page, 800);
      const card = 'document.querySelector(".tess-side-lyrics")';
      const fills = `${card}.getAnimations({ subtree: true }).filter((a) => a.effect.target.matches('.tn-word')).length`;
      const first = `Math.round(100 - parseFloat(getComputedStyle(${card}.querySelector('.tn-line.on .tn-word')).backgroundPositionX))`;
      const toggle = () => page.run('document.querySelector("#tess-bar .tb-queue").click()');
      const sheet = (state) => page.until(`document.documentElement.dataset.tessSheet === ${state}`, 4000);
      // this page's panel holds only the queue: give it Spotify's lyrics preview, which Tess puts its card in place of
      await page.run(`document.querySelector('.Root__right-sidebar-peek aside').insertAdjacentHTML('beforeend', '<div data-testid="lyrics-npv-section"></div>')`);
      assert.ok(await page.until(`${card}?.querySelectorAll('.tn-line').length === 4`, 6000), 'the side card has the words');
      await page.run('Spicetify.Player.pause(); Spicetify.Player.seek(5000)');
      await toggle();
      assert.ok(await sheet('"open"') && await page.until(`${fills} > 0 && ${first} === 100`, 4000), 'open: the first word is sung');
      for (const back of ['reopen', 'dock']) {
        await page.press('Escape');
        assert.ok(await sheet('"closed"') && await page.until(`${fills} === 0`, 4000), 'closed: no fill is left');
        await page.run('Spicetify.Player.seek(150)');
        if (back === 'reopen') await toggle(); else await size(page, 1440);
        assert.ok(await page.until(`${fills} > 0 && ${first} > 0 && ${first} < 100`, 4000), `${back}: the first word is part way filled`);
        if (back === 'reopen') await page.run('Spicetify.Player.seek(5000); __tess.debug.npTick()');
      }
    }),
    it('late PlayerAPI: the open player fills its queue when it arrives', 'late-playerapi', async (page) => {
      await openPlayer(page);
      await page.run('document.querySelector("#tess-np .tn-q").click(); __fake.arrive()');
      assert.ok(await page.until('document.querySelectorAll("#tess-np .tn-flow .tn-card").length === 3', 5000), 'queue cards appear once PlayerAPI arrives');
    }),
    it('the queue reads the player, so it does not wait for Spicetify.Queue', 'late-queue', async (page) => {
      await openPlayer(page);
      await page.run('document.querySelector("#tess-np .tn-q").click()');
      assert.ok(await page.until('document.querySelectorAll("#tess-np .tn-flow .tn-card").length === 3', 3000), 'previous, playing and next are there');
    }),
    it('where the player has no getQueue, the queue falls back to Spicetify.Queue', 'old-queue', async (page) => {
      await openQueue(page);
      assert.deepEqual(await page.run('[...document.querySelectorAll("#tess-np .tn-card[data-when=coming] b")].map((b) => b.textContent)'), ['Queued Song', 'Another Queued']);
    }),
    // ---- the full-screen queue (#173) ----
    it('the queue holds every song and scrolls both ways from the one playing', 'long-queue', async (page) => {
      await openQueue(page);
      const songs = await page.run(`[...document.querySelectorAll('#tess-np .tn-card')].map((c) => ({ name: c.querySelector('b').textContent, when: c.dataset.when }))`);
      assert.equal(songs.length, 88, '30 played, the one playing and 57 coming; the marker and the DJ narration are not songs');
      assert.equal(await page.run('document.querySelector("#tess-np .tn-lyrics").checkVisibility()'), false, 'no lyrics under the queue');
      assert.deepEqual([songs[0].name, songs[30].name, songs[30].when, songs[87].name], ['Running order song 0', 'Midnight City Lights', 'now', 'Running order song 89']);
      assert.deepEqual([songs[31].name, songs[31].when], ['Tape on my disk', 'coming'], 'a local file is a song, and what was added by hand comes next');
      assert.ok(await page.until(`Math.abs(${offCentre}) < 3`, 3000), 'the song playing sits in the middle');
      assert.equal(await page.run(`document.querySelector('#tess-np .tn-card[data-when="now"] small').textContent`), 'Playing now · The Testers');
      assert.ok(await page.until('getComputedStyle(document.querySelector("#tess-np .tn-disc")).opacity === "0"', 2000), 'the row takes the record’s place');
      assert.equal(await page.run('document.querySelector("#tess-np .tn-flow-now").hidden'), true);
      const onScreen = (n) => `(() => { const r = document.querySelectorAll('#tess-np .tn-card')[${n}].getBoundingClientRect(); return r.right > 0 && r.left < innerWidth && getComputedStyle(document.querySelectorAll('#tess-np .tn-card')[${n}]).visibility === 'visible'; })()`;
      await page.run(`document.querySelector('#tess-np .tn-track').scrollLeft = 0`);
      assert.ok(await page.until(onScreen(0), 2000), 'the first song played can be reached on the left');
      assert.ok(await page.until('!document.querySelector("#tess-np .tn-flow-now").hidden', 1000), 'a way back appears');
      await page.run(`document.querySelector('#tess-np .tn-track').scrollLeft = 1e7`);
      assert.ok(await page.until(onScreen(87), 2000), 'the last song coming can be reached on the right');
      await page.run('document.querySelector("#tess-np .tn-flow-now").click()');
      assert.ok(await page.until(`Math.abs(${offCentre}) < 3`, 3000), 'Back to now returns');
      // a mouse wheel only turns up and down
      const moved = await page.run(`(async () => { const t = document.querySelector('#tess-np .tn-track'), a = t.scrollLeft; t.dispatchEvent(new WheelEvent('wheel', { deltaY: 300, bubbles: true, cancelable: true })); return t.scrollLeft - a; })()`);
      assert.ok(moved > 250, `the wheel moves along the row (${moved})`);
    }),
    it('covers in the queue are solid, so a nearer one hides what is behind it', 'long-queue', async (page) => {
      await openQueue(page);
      const see = `[...document.querySelectorAll('#tess-np .tn-card')].filter((c) => c.style.visibility !== 'hidden').map((c) => +getComputedStyle(c).opacity)`;
      assert.ok(await page.until(`${see}.every((o) => o === 1)`, 3000), 'no cover is see-through: ' + await page.run(see));
      const z = await page.run(`(() => { const all = [...document.querySelectorAll('#tess-np .tn-card')]; const i = all.findIndex((c) => c.dataset.when === 'now'); return [0, 1, 2].map((d) => +getComputedStyle(all[i + d]).zIndex); })()`);
      assert.ok(z[0] > z[1] && z[1] > z[2], 'nearer covers sit on top: ' + z);
    }),
    it('the queue row leaves room for the whole shadow of a cover, at every window size', 'long-queue', async (page) => {
      await openQueue(page);
      for (const [width, height] of [[1440, 900], [1024, 680], [800, 600]]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        const room = `(() => { const card = document.querySelector('#tess-np .tn-card[data-when=now]'); const [x, y, blur] = getComputedStyle(card).boxShadow.match(/-?[\\d.]+px/g).map(parseFloat);
          return card.closest('.tn-track').getBoundingClientRect().bottom - card.getBoundingClientRect().bottom - y - blur; })()`;
        assert.ok(await page.until(`${room} >= 0`, 3000), `the row cuts the shadow off at ${width}x${height}: ` + await page.run(room));
      }
    }),
    it("the queue row covers none of the player's buttons, at every window size", "long-queue", async (page) => {
      await openQueue(page);
      for (const [width, height] of [[1440, 900], [1024, 680], [800, 600]]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        await settle(page, 0);
        const hidden = await page.run(`[...document.querySelectorAll("#tess-np button")].filter((b) => !b.closest(".tn-flow") && b.checkVisibility({ visibilityProperty: true })).filter((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".tn-flow"); }).map((b) => b.getAttribute("aria-label") || b.className)`);
        assert.deepEqual(hidden, [], `under the queue row at ${width}x${height}`);
      }
    }),
    it('clicking a song in the queue starts that song, without pressing Next over and over', 'long-queue', async (page) => {
      await openQueue(page);
      await settle(page, 0);
      await page.run('__fake.logs.length = 0');
      // the card right of the middle, clicked with the pointer as a person does
      const at = await page.run(`(() => { const r = document.querySelector('#tess-np .tn-card[data-key="u31#1"]').getBoundingClientRect(); return { x: r.left + r.width * 0.7, y: r.top + r.height / 2 }; })()`);
      await clickAt(page, at.x, at.y);
      assert.ok(await page.until('__fake.logs.some((l) => l.startsWith("skipTo "))', 2000), 'the click reaches the card');
      assert.ok(await page.until(`Math.abs(${offCentre}) < 3 && document.querySelector('#tess-np .tn-card[data-when="now"]').dataset.key === 'u31#1'`, 3000), 'the row slides to it');
      // several ahead, and the same song twice told apart
      await page.run('__fake.logs.length = 0; document.querySelector(\'#tess-np .tn-card[data-key="u33#1"]\').click()');
      assert.ok(await page.until('__fake.logs.some((l) => l.startsWith("skipTo "))', 2000));
      await settle(page, 200);
      assert.deepEqual(await page.run('__fake.logs.filter((l) => /^(skipTo|next|back|playUri|PlayerAPI)/.test(l))'), ['skipTo spotify:track:q5 u33']);
      // back to one already played: the same list starts again from it
      await page.run('__fake.logs.length = 0; document.querySelector(\'#tess-np .tn-card[data-key="u28#1"]\').click()');
      assert.ok(await page.until('__fake.logs.some((l) => l.startsWith("PlayerAPI.play"))', 2000));
      assert.deepEqual(await page.run('__fake.logs.filter((l) => /^(skipTo|next|back|playUri|PlayerAPI)/.test(l))'),
        ['PlayerAPI.play {"uri":"spotify:playlist:pl1"} {"skipTo":{"uri":"spotify:track:q28","uid":"u28"}}']);
    }),
    it('songs added to the queue show up without moving what you were looking at', 'long-queue', async (page) => {
      await openQueue(page);
      await settle(page, 0);
      await page.run(`document.querySelector('#tess-np .tn-track').scrollLeft = 1200`);
      await settle(page, 200);
      const middle = () => page.run(`[...document.querySelectorAll('#tess-np .tn-card')].find((c) => { const r = c.getBoundingClientRect(); return r.left < innerWidth / 2 + 80 && r.right > innerWidth / 2 - 80; }).dataset.key`);
      const was = await middle();
      await page.run('__fake.queueSongs(3)');
      assert.ok(await page.until('document.querySelectorAll("#tess-np .tn-card").length === 91', 2000), 'the three new songs are in the row');
      assert.equal(await middle(), was, 'the row did not jump');
    }),
    // Everything a person can do to the player, one on top of the other before the last one has finished. What is on
    // screen just before each press must be exactly where it is just after it, and the player must end up at rest.
    slow('interrupting the player never makes the record jump, and it always settles', 'long-queue', async (page) => {
      await page.run(`(() => {
        const np = document.getElementById('tess-np'), $ = (s) => np.querySelector(s);
        const tap = (s) => () => $(s).click();
        const song = (n) => () => __fake.setTrack({ ...Spicetify.Player.data.item, uri: 'spotify:track:skip' + n, name: 'Skip ' + n,
          metadata: { ...Spicetify.Player.data.item.metadata, image_xlarge_url: location.origin + '/art/' + (n % 4 + 1) + '.svg' } });
        const opens = () => document.querySelector('#tess-bar .tb-art').click();
        window.__acts = { open: opens, close: tap('.tn-close'), lyrics: tap('.tn-lyr'), queue: tap('.tn-q'), vinyl: tap('[data-look=vinyl]'), cover: tap('[data-look=cover]'),
          canvas: tap('[data-look=canvas]'), skip1: song(1), skip2: song(2), skip3: song(3), pause: () => __fake.setPaused(true), play: () => __fake.setPaused(false),
          resize: () => window.dispatchEvent(new Event('resize')) };
        // the parts a person is looking at, where they are drawn right now
        window.__where = () => {
          const out = {}, seen = (n) => n && n.checkVisibility({ opacityProperty: true, visibilityProperty: true });
          for (const [k, n] of Object.entries({ record: $('.tn-platter'), cover: $('.tn-cover'), controls: $('.tn-controls'), now: $('.tn-card[data-when=now]') })) {
            if (!seen(n)) continue;
            const r = n.getBoundingClientRect();
            out[k] = [r.left, r.top, r.width, r.height, Number(getComputedStyle(n).opacity)];
          }
          return out;
        };
        window.__press = async (name) => {
          const jumps = [], before = __where();
          __acts[name]();
          // the opening move starts in the frame callback, before anything is painted
          await new Promise(requestAnimationFrame);
          const after = __where();
          for (const k of Object.keys(before)) {
            if (!after[k]) continue;
            const off = Math.max(...before[k].slice(0, 4).map((v, i) => Math.abs(v - after[k][i])));
            jumps.push([name, k, +off.toFixed(1), before[k].map(Math.round).join(), after[k].map(Math.round).join()]);
          }
          return jumps;
        };
      })()`);
      await page.send('Animation.enable');
      await page.run('__acts.open()');
      await page.until('document.getElementById("tess-np").classList.contains("open")', 3000);
      await settle(page, 250);
      const runs = [
        ['vinyl', ['close', 'open', 'close', 'open']],
        ['vinyl', ['lyrics', 'lyrics', 'lyrics', 'lyrics']],
        ['cover', ['queue', 'queue', 'queue', 'lyrics']],
        ['vinyl', ['skip1', 'skip2', 'skip3', 'pause', 'play']],
        ['vinyl', ['skip1', 'lyrics', 'resize', 'skip2', 'close', 'open']],
        ['cover', ['vinyl', 'canvas', 'vinyl', 'cover', 'resize', 'vinyl']],
        ['cover', ['queue', 'skip3', 'close', 'open', 'queue', 'close', 'open']],
      ];
      for (const [look, steps] of runs) {
        await page.run(`__acts.${look}()`);
        await settle(page, 200);
        const bad = [];
        for (const step of steps) {
          // Time stands still while each press is measured, so a slow machine cannot pass movement off as a jump.
          await page.send('Animation.setPlaybackRate', { playbackRate: 0 });
          bad.push(...(await page.run(`__press('${step}')`)).filter((j) => j[2] > 3));
          await page.send('Animation.setPlaybackRate', { playbackRate: 0.5 });
          await wait(90);
        }
        await page.send('Animation.setPlaybackRate', { playbackRate: 1 });
        assert.deepEqual(bad, [], `nothing jumps in ${look}: ${steps.join(' > ')}`);
        await page.run('document.getElementById("tess-np").classList.contains("open") || __acts.open()');
        await page.run('document.getElementById("tess-np").classList.contains("mode-lyrics") || __acts.lyrics()');
        const rest = `(() => {
          const np = document.getElementById('tess-np'), d = np.querySelector('.tn-disc').getBoundingClientRect(), b = np.querySelector('.tn-body').getBoundingClientRect();
          const moving = np.getAnimations({ subtree: true }).filter((a) => a.playState === 'running' && !['tn-spin', 'tn-sheen', 'tess-marquee', 'tess-drift'].includes(a.animationName));
          return { moving: moving.map((a) => (a.effect.target.className.baseVal ?? a.effect.target.className) + ' ' + (a.transitionProperty || a.animationName || 'move')), old: np.querySelectorAll('.tn-old-label').length,
            faces: np.querySelectorAll('.tn-wax canvas').length, stray: [...np.classList].filter((c) => ['asleep', 'nowhere', 'cover-home', 'cover-back', 'landing'].includes(c)),
            cards: np.querySelectorAll('.tn-card, .tn-words-leaving').length, onDeck: Math.abs(d.left - b.left) + Math.abs(d.width - b.width) < 1,
            arm: np.querySelector('.tn-arm').classList.contains('held'), words: Number(getComputedStyle(np.querySelector('.tn-lyrics')).opacity) };
        })()`;
        assert.ok(await page.until(`(() => { const s = ${rest}; return !s.moving.length && !s.cards && s.words === 1 && s.faces <= 1; })()`, 5000), `it comes to rest after ${steps.join(' > ')}: ${JSON.stringify(await page.run(rest))}`);
        const s = await page.run(rest);
        assert.deepEqual({ old: s.old, stray: s.stray, onDeck: s.onDeck, arm: s.arm }, { old: 0, stray: [], onDeck: true, arm: false }, `nothing is left over after ${steps.join(' > ')}`);
        assert.ok(s.faces <= 1, `one record face, not ${s.faces}`);
      }
    }),
    it('the words stay readable while the queue comes in and are back before it has gone', 'long-queue', async (page) => {
      await openPlayer(page);
      assert.ok(await page.until(`${lyricLines} > 2`, 4000), 'the words are there');
      await settle(page, 700);
      await page.send('Animation.enable');
      await page.send('Animation.setPlaybackRate', { playbackRate: 0 });
      const words = (t) => page.run(`(async () => {
        const np = document.getElementById('tess-np');
        for (const a of np.getAnimations({ subtree: true })) if (a.animationName !== 'tn-spin') a.currentTime = ${t};
        await new Promise(requestAnimationFrame);
        const all = [...np.querySelectorAll('.tn-lyrics, .tn-words-leaving')], l = all.find((n) => n.checkVisibility()) || all[0];
        return { shown: l.checkVisibility(), words: Number(getComputedStyle(l).opacity), covers: Number(getComputedStyle(np.querySelector('.tn-flow')).opacity), y: Math.round(l.getBoundingClientRect().top), copies: all.length };
      })()`);
      const top = (await words(0)).y;
      for (const [press, way] of [['.tn-q', 'in'], ['.tn-lyr', 'out']]) {
        await page.run(`document.querySelector('#tess-np ${press}').click()`);
        const early = await words(90), late = await words(way === 'in' ? 260 : 460);
        assert.ok(early.shown && early.words > 0.05 && early.words < 1, `${way}: the words fade, they do not blink out (${JSON.stringify(early)})`);
        assert.ok(way === 'in' ? late.words < early.words : late.words > early.words, `${way}: and keep going the same way (${early.words} -> ${late.words})`);
        assert.equal(early.y, top, `${way}: they stay on their lines`);
        await page.send('Animation.setPlaybackRate', { playbackRate: 1 });
        await settle(page, 700);
        await page.send('Animation.setPlaybackRate', { playbackRate: 0 });
      }
    }),
    it('closing the queue releases the covers held by its animations', 'long-queue', async (page) => {
      await openPlayer(page);
      const count = await page.run(`(() => {
        const player = document.getElementById('tess-np');
        player.querySelector('.tn-q').click();
        window.__coverMoves = [...player.querySelectorAll('.tn-card')].flatMap(c => c.getAnimations()).filter(a => a.constructor === Animation);
        player.querySelector('.tn-lyr').click();
        return __coverMoves.length;
      })()`);
      assert.ok(count > 0, 'caught the animations while the queue was opening');
      assert.ok(await page.until('!document.querySelector("#tess-np .tn-card")', 4000), 'the covers left the player');
      assert.equal(await page.run('__coverMoves.filter(a => a.effect?.target || a.onfinish).length'), 0, 'discarded animations release their targets and callbacks');
    }),
    it('opening and closing the player over and over leaves no canvas, drawing context, timer frame or listener behind', 'long-queue', async (page) => {
      const lap = `(async () => {
        const $ = (s) => document.querySelector(s).click(), pause = (ms) => new Promise((r) => setTimeout(r, ms));
        document.querySelector('#tess-bar .tb-art').click(); await pause(60);
        $('#tess-np [data-look=vinyl]'); await pause(60); $('#tess-np .tn-q'); await pause(60);
        for (const card of document.querySelectorAll('#tess-np .tn-card')) __queueCards.push(new WeakRef(card));
        $('#tess-np .tn-lyr'); await pause(60); $('#tess-np .tn-close'); await pause(40);
      })()`;
      const count = async () => {
        assert.ok(await page.until('document.getElementById("tess-np").classList.contains("asleep") && !document.querySelector("#tess-np .tn-wax canvas")', 4000), 'closed, the player sleeps and gives its record back');
        await wait(700);
        // A busy renderer can still hold the detached queue and its click handlers after the first collection.
        // Require the cards to go away before either snapshot, even if their listener counts would match.
        assert.ok(await page.run('__queueCards.length > 0'), 'the queue showed cards');
        for (let attempt = 0; ; attempt++) {
          await page.send('HeapProfiler.collectGarbage');
          if (await page.run('__queueCards.every(ref => !ref.deref())')) break;
          assert.ok(attempt < 10, 'the closed player released all queue cards');
          await wait(100);
        }
        await page.run('__queueCards.length = 0');
        const { jsEventListeners } = await page.send('Memory.getDOMCounters');
        return { listeners: jsEventListeners, ...await page.run(`({ canvases: document.querySelectorAll('canvas').length, cards: document.querySelectorAll('.tn-card').length, gl: window.__gl, workers: window.__workers, nodes: document.querySelectorAll('#tess-np *').length })`) };
      };
      await homeReady(page);
      for (let i = 0; i < 2; i++) await page.run(lap);
      const first = await count();
      for (let i = 0; i < 6; i++) await page.run(lap);
      const last = await count();
      assert.ok(last.listeners <= first.listeners + 2, `listeners: ${first.listeners} -> ${last.listeners}`);
      assert.deepEqual({ ...last, listeners: 0 }, { ...first, listeners: 0 }, 'nothing piles up');
    }, { first: `window.__gl = 0; window.__workers = 0; window.__queueCards = [];
      for (const C of [HTMLCanvasElement, OffscreenCanvas]) { const get = C.prototype.getContext, had = new WeakSet(); C.prototype.getContext = function (t, ...a) { const c = get.call(this, t, ...a); if (/webgl/.test(t) && c && !had.has(this)) { had.add(this); __gl++; } return c; }; }
      window.Worker = class extends Worker { constructor(...a) { super(...a); __workers++; } };` }),
    it('without WebGL the record is still drawn and still has its arm', 'long-queue', async (page) => {
      await openPlayer(page);
      await page.run('document.querySelector("#tess-np [data-look=vinyl]").click()');
      const face = `(() => {
        const c = document.querySelector('#tess-np .tn-platter.pressed .tn-wax canvas');
        if (!c?.width) return 0;
        const d = c.getContext('2d').getImageData(0, c.height / 2 | 0, c.width, 1).data;
        let inked = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 200) inked++;
        return inked / c.width;
      })()`;
      assert.ok(await page.until(`${face} > 0.8`, 6000), 'a whole record is drawn without WebGL');
      assert.equal(await page.run('TessRecord3D.supported()'), false);
      assert.ok(await page.run('document.querySelector("#tess-np .tn-arm").checkVisibility()'));
      await page.run('document.querySelector("#tess-np .tn-lyr").click()');
      await settle(page, 700);
      assert.ok(await page.until(`${face} > 0.8`, 4000), 'and again at a new size');
    }, { first: `for (const C of [HTMLCanvasElement, OffscreenCanvas]) { const get = C.prototype.getContext; C.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : get.call(this, t, ...a); }; } window.Worker = undefined;` }),
    it('a page too busy to report in time still gets its record on the deck', 'long-queue', async (page) => {
      await openPlayer(page);
      await page.run('document.querySelector("#tess-np [data-look=vinyl]").click()');
      assert.ok(await page.until('document.querySelector("#tess-np .tn-platter.pressed")', 6000), 'the record is drawn');
      assert.ok(await page.run('__batched > 0'), 'the old and new reports came together');
    }, { first: `window.__batched = 0; window.IntersectionObserver = class extends IntersectionObserver {
      constructor(f, o) {
        const held = new Map();
        // Each element's reports wait for the first "visible" one, then arrive together, as they do after a long task.
        super((news, me) => { for (const e of news) {
          const all = [...held.get(e.target) || [], e];
          if (!e.isIntersecting) { held.set(e.target, all); continue; }
          held.delete(e.target);
          if (all.length > 1) __batched++;
          f(all, me);
        } }, o);
      }
    };` }),
    it('losing WebGL while the player is open keeps a whole record on the deck', 'long-queue', async (page) => {
      await openPlayer(page);
      await page.run('document.querySelector("#tess-np [data-look=vinyl]").click()');
      const inked = `(() => {
        const c = document.querySelector('#tess-np .tn-wax canvas');
        if (!c?.width) return 0;
        const d = c.getContext('2d').getImageData(0, c.height / 2 | 0, c.width, 1).data;
        let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 200) n++;
        return n / c.width;
      })()`;
      assert.ok(await page.until(`${inked} > 0.8 && __gls.length`, 6000), 'drawn with WebGL');
      await page.run(`for (const g of __gls) g.getExtension('WEBGL_lose_context').loseContext()`);
      await wait(200);
      assert.ok(await page.run(`${inked} > 0.8`), 'the record on screen stays');
      await page.run('document.querySelector("#tess-np .tn-lyr").click()');
      await settle(page, 700);
      assert.ok(await page.until(`${inked} > 0.8`, 4000), 'and a new size is drawn too');
    }, { webgl: true, first: `window.Worker = undefined; window.__gls = []; { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { const c = get.call(this, t, ...a); if (/webgl/.test(t) && c && !__gls.includes(c)) __gls.push(c); return c; }; }` }),
    it('paused, hidden or closed, the player draws nothing when the subtitle fits', 'long-queue', async (page) => {
      // The default artist and album overflow on some Macs. A visible long line should keep scrolling.
      await page.run(`{ const t = __fake.tracks.t1; __fake.setTrack({ ...t, metadata: { ...t.metadata, album_title: '' } }); }`);
      await openPlayer(page);
      await page.run('document.querySelector("#tess-np [data-look=vinyl]").click()');
      assert.ok(await page.until('document.querySelector("#tess-np .tn-platter.pressed")', 6000), 'the record is drawn');
      const hide = (on) => page.run(`Object.defineProperty(document, 'hidden', { value: ${on}, configurable: true }); document.dispatchEvent(new Event('visibilitychange'))`);
      const busy = async (expectSpin = false) => {
        // Wait for the vinyl platter's coast-up / coast-down ramp (including the side panel record when closed) to reach steady state.
        const spinReady = expectSpin
          ? `document.querySelector('#tess-np .tn-rotor')?.getAnimations()[0]?.playbackRate === 1`
          : `(() => {
              if (document.hidden) return true;
              if (document.getElementById('tess-np').classList.contains('open')) {
                return document.querySelector('#tess-np .tn-rotor')?.getAnimations().every((a) => a.playState !== 'running');
              }
              const side = document.querySelector('.tess-cover-wrap .tess-disc')?.getAnimations({ subtree: true }).filter((a) => a.animationName === 'tn-spin' || a.animationName === 'tn-sheen') || [];
              return !side.length || side.every((a) => a.playState !== 'running' || a.playbackRate === 1);
            })()`;
        assert.ok(await page.until(spinReady, 3000), 'the record reached its steady speed');
        await settle(page, 0);
        // A slow worker can finish the initial print after the CSS transition ends.
        assert.ok(await page.until('performance.now() - __lastFrame >= 150', 3000), 'the player settled');
        return page.run(`(async () => {
          window.__frames = []; let changes = 0;
          const np = document.getElementById('tess-np'), mo = new MutationObserver((l) => { changes += l.length; });
          mo.observe(np, { subtree: true, attributes: true, childList: true, characterData: true });
          await new Promise((r) => setTimeout(r, 450));
          mo.disconnect();
          return { frames: __frames.slice(), changes, moving: document.hidden ? [] : np.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').map((a) => a.animationName || a.transitionProperty || 'move') };
        })()`);
      };
      const nothing = { frames: [], changes: 0, moving: [] };
      const playing = await busy(true);
      assert.ok(playing.moving.includes('tn-spin'), 'playing, the record turns');
      assert.deepEqual(playing.frames, [], 'and turning costs the page no frame callbacks');
      await page.run('__fake.setPaused(true)');
      assert.deepEqual(await busy(false), nothing, 'paused');
      await page.run('__fake.setPaused(false)');
      await page.until(`document.querySelector('#tess-np .tn-rotor')?.getAnimations()[0]?.playState === 'running'`, 2000);
      await hide(true);
      assert.deepEqual(await busy(false), nothing, 'hidden');
      await hide(false);
      assert.ok((await busy(true)).moving.includes('tn-spin'), 'back in view it turns again');
      await page.run('document.querySelector("#tess-np .tn-close").click()');
      await page.until('document.getElementById("tess-np").classList.contains("asleep")', 3000);
      assert.deepEqual(await busy(false), nothing, 'closed');
    }, { first: `window.__frames = []; window.__lastFrame = 0; { const raf = window.requestAnimationFrame; window.requestAnimationFrame = (f) => raf.call(window, (t) => { __lastFrame = performance.now(); __frames.push(f.name || String(f).slice(0, 60)); f(t); }); }` }),
    it('the queue shows in all three looks and gives the record back when closed', 'normal', async (page) => {
      await openQueue(page);
      for (const look of ['cover', 'canvas', 'vinyl']) {
        await page.run(`document.querySelector('#tess-np .tn-look button[data-look=${look}]').click()`);
        assert.ok(await page.until('document.querySelector("#tess-np .tn-track").checkVisibility() && getComputedStyle(document.querySelector("#tess-np .tn-disc")).visibility === "hidden"', 2000), `the row shows in the ${look} look`);
      }
      await page.run('document.querySelector("#tess-np .tn-q").click()');
      assert.ok(await page.until('getComputedStyle(document.querySelector("#tess-np .tn-disc")).opacity === "1" && !document.querySelector("#tess-np .tn-track").checkVisibility()', 2000), 'the record is back');
    }),
    it('with the DJ on, its next songs are in the queue and the side panel no longer says there is none', 'dj-queue', async (page) => {
      assert.ok(await page.until('getComputedStyle(document.querySelector(".npv-dj")).display === "none"', 4000), 'Spotify’s “no queue” card goes, in any language');
      await openQueue(page);
      assert.equal(await page.run('document.querySelectorAll("#tess-np .tn-card[data-when=coming]").length'), 59);
      await page.run('Spicetify.Platform.PlayerAPI.getState().context.uri = "spotify:playlist:pl1"; __fake.queueSongs(0)');
      assert.ok(await page.until('getComputedStyle(document.querySelector(".npv-dj")).display !== "none"', 2000), 'and comes back when the DJ stops');
    }),
    it('when the DJ has nothing lined up, the queue says so and invents nothing', 'dj-empty', async (page) => {
      await openQueue(page);
      assert.deepEqual(await page.run('({ coming: document.querySelectorAll("#tess-np .tn-card[data-when=coming]").length, cards: document.querySelectorAll("#tess-np .tn-card").length, note: document.querySelector("#tess-np .tn-flow-note")?.textContent })'),
        { coming: 0, cards: 12, note: 'The DJ picks each song as it goes, so there is nothing lined up yet.' });
      assert.equal(await page.run('getComputedStyle(document.querySelector(".npv-dj")).display'), 'block', 'Spotify’s own card stays');
    }),
    it('Spotify 1.3.14 only (#259): queue (queued before nextUp + live event), GraphQLLoader and Snackbar work without Spicetify wrappers', 'normal', async (page) => {
      assert.deepEqual(await page.run('TessLink.debug.sources()'), { queue: 'spotify', graphql: 'spotify', notify: 'spotify' });
      assert.equal(await page.run('Spicetify.Queue === undefined && Spicetify.GraphQL.Request === undefined && Spicetify.showNotification === undefined'), true);
      await openQueue(page);
      const titles = await page.run('[...document.querySelectorAll("#tess-np .tn-card[data-when=coming] b")].map((n) => n.textContent)');
      assert.deepEqual(titles, ['Queued Song', 'Another Queued'], 'queued plays before nextUp');
      await page.run(`__fake.setNativeQueue({ queued: [{ uri: 'spotify:track:q9', uid: 'u9', name: 'Added Live', artists: [{ name: 'Live Artist' }], images: [] }] })`);
      assert.ok(await page.until('[...document.querySelectorAll("#tess-np .tn-card[data-when=coming] b")][0]?.textContent === "Added Live"', 1500), 'queue updates immediately from PlayerAPI queue_update event');
      // Search via Platform.GraphQLLoader
      await page.run(`(() => {
        document.querySelector('#global-nav-bar form[role="search"] input').dispatchEvent(new Event('focusin', { bubbles: true }));
        const inp = document.querySelector('#tess-spot input');
        inp.value = 'Midnight';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      assert.ok(await page.until('document.querySelector("#tess-spot .ts-results").textContent.includes("Midnight City Lights")', 2500), 'search returns results via GraphQLLoader');
      assert.ok(await page.run('__fake.logs.some((l) => l === "GraphQL.source spotify searchModalResults")'), 'used Spotify GraphQLLoader');
      // Notification via Spicetify.Snackbar.enqueueSnackbar
      assert.equal(await page.run('TessLink.ui.notify("Copied")'), true);
      assert.ok(await page.run('__fake.logs.some((l) => l.startsWith("snackbar Copied"))'), 'used Spotify Snackbar');
      // Add to queue via PlayerAPI.addToQueue
      assert.equal(await page.run('TessLink.queue.add([{ uri: "spotify:track:t2" }])'), true);
      assert.ok(await page.run('__fake.logs.some((l) => l.startsWith("PlayerAPI.addToQueue"))'), 'used Spotify PlayerAPI.addToQueue');
    }),
    it('Spicetify only (#259): queue, GraphQL.Request and showNotification still work as backup', 'spicetify-only-three', async (page) => {
      assert.deepEqual(await page.run('TessLink.debug.sources()'), { queue: 'spicetify', graphql: 'spicetify', notify: 'spicetify' });
      await openQueue(page);
      const titles = await page.run('[...document.querySelectorAll("#tess-np .tn-card[data-when=coming] b")].map((n) => n.textContent)');
      assert.deepEqual(titles, ['Queued Song', 'Another Queued']);
      await page.run(`(() => {
        document.querySelector('#global-nav-bar form[role="search"] input').dispatchEvent(new Event('focusin', { bubbles: true }));
        const inp = document.querySelector('#tess-spot input');
        inp.value = 'Midnight';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      assert.ok(await page.until('document.querySelector("#tess-spot .ts-results").textContent.includes("Midnight City Lights")', 2500), 'search returns results via Spicetify.GraphQL.Request');
      assert.ok(await page.run('__fake.logs.some((l) => l === "GraphQL.source spicetify searchModalResults")'), 'used Spicetify backup');
      assert.equal(await page.run('TessLink.ui.notify("Copied")'), true);
      assert.ok(await page.run('__fake.logs.includes("notification Copied")'), 'used Spicetify.showNotification');
      assert.equal(await page.run('TessLink.queue.add([{ uri: "spotify:track:t2" }])'), true);
      assert.ok(await page.run('__fake.logs.some((l) => l.startsWith("Spicetify.addToQueue"))'), 'used Spicetify.addToQueue');
    }),
    it('both missing (#259): queue, GraphQL and notifications degrade cleanly without errors', 'no-three', async (page) => {
      assert.deepEqual(await page.run('TessLink.debug.sources()'), { queue: 'missing', graphql: 'missing', notify: 'missing' });
      await openQueue(page);
      assert.equal(await page.run('document.querySelectorAll("#tess-np .tn-card[data-when=coming]").length'), 0);
      assert.ok(await page.run('document.querySelector("#tess-np .tn-flow-note")?.textContent.includes(\'Nothing queued\')'), 'empty queue note shows');
      await page.run(`(() => {
        document.querySelector('#global-nav-bar form[role="search"] input').dispatchEvent(new Event('focusin', { bubbles: true }));
        const inp = document.querySelector('#tess-spot input');
        inp.value = 'Midnight';
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      assert.ok(await page.until('document.querySelector("#tess-spot .ts-results").textContent.includes("See all results")', 2500), 'search falls back to full Spotify search link');
      assert.equal(await page.run('TessLink.ui.notify("Copied")'), false);
      assert.equal(await page.run('TessLink.queue.add([{ uri: "spotify:track:t2" }])'), false);
    }),
    it('late arrival (#259): Spotify 1.3.14 queue, GraphQLLoader and Snackbar start working once they arrive', 'late-three', async (page) => {
      assert.deepEqual(await page.run('TessLink.debug.sources()'), { queue: 'missing', graphql: 'missing', notify: 'missing' });
      await openQueue(page);
      assert.equal(await page.run('document.querySelectorAll("#tess-np .tn-card[data-when=coming]").length'), 0, 'queue starts empty');
      await page.run('__fake.arrive()');
      assert.ok(await page.until('document.querySelectorAll("#tess-np .tn-card[data-when=coming]").length === 2', 4000), 'queue fills once PlayerAPI.getQueue arrives');
      assert.ok(await page.until('TessLink.graphql.has("canvas")', 4000), 'GraphQLLoader is picked up');
      assert.equal(await page.run('TessLink.ui.notify("Arrived")'), true);
      assert.ok(await page.run('__fake.logs.some((l) => l.startsWith("snackbar Arrived"))'), 'Snackbar works once present');
    }),
    it('late PlaybackAPI: the volume fills in when it arrives', 'late-playbackapi', async (page) => {
      await page.run('__fake.arrive()');
      assert.ok(await page.until('Math.abs(parseFloat(document.querySelector("#tess-bar .tb-vol input").value) - 0.7) < 0.01', 5000), 'volume shows once PlaybackAPI arrives');
    }),
    it('late PlaylistAPI: playlist analysis fills in when it arrives', 'late-playlistapi', async (page) => {
      await page.run('__fake.setPath("/playlist/pl1")');
      await page.run('__fake.arrive()');
      assert.ok(await page.until('document.getElementById("tess-shelf") && document.querySelector(".sh-stage")', 11000), 'playlist DNA and cover wall appear once PlaylistAPI arrives');
    }),
    it('late player bar: Tess shows its bar first and works once Spotify’s arrives', 'late-bar', async (page) => {
      assert.equal(await page.run('__stockBarAtTess'), false, 'Tess did not wait for Spotify’s player bar');
      assert.ok(await page.until('!!document.querySelector("[data-testid=\\"now-playing-bar\\"]")', 4000), 'the bar arrives');
      assert.equal(await page.run(title), 'Midnight City Lights');
      assert.ok(await page.until(`${rows} > 3 && ${lyricLines} === 4`, 4000), 'library and lyrics fill in');
    }, { first: `const seen = new MutationObserver(() => {
        if (!document.getElementById('tess-bar')) return;
        seen.disconnect();
        window.__stockBarAtTess = !!document.querySelector('[data-testid="now-playing-bar"]');
      });
      seen.observe(document, { childList: true, subtree: true });` }),
    it('very late player bar: Tess starts without it and picks it up when it arrives', 'very-late-bar', async (page) => {
      assert.ok(await page.until('!!document.querySelector("[data-testid=\\"now-playing-bar\\"]")', 11000), 'the bar arrives');
      assert.equal(await page.run(title), 'Midnight City Lights');
      assert.ok(await page.until('!!document.querySelector("[data-testid=\\"now-playing-bar\\"] .dj-stock").style.transform', 3000), 'Spotify’s DJ button is moved behind Tess’s');
    }),
    it('icons: a late button gets Tess’s icon by the next frame', 'normal', async (page) => {
      await page.run(`(() => {
        const b = document.createElement('button');
        b.id = 'test-late-icon'; b.setAttribute('aria-label', 'Queue');
        b.innerHTML = '<svg width="16" height="16"><path d="M0 0"/></svg>';
        document.querySelector('#main-view').appendChild(b);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.querySelector("#test-late-icon svg[data-tess-ico]")?.dataset.tessIco'), 'Queue');
      assert.equal(await page.run('document.querySelector("#test-late-icon svg:not([data-tess-ico])")?.getAttribute("data-tess-orig-ico")'), '1');
    }),
    it('icons: relabelling a button in place updates its icon by the next frame', 'normal', async (page) => {
      assert.equal(await page.run('document.querySelector(\'#global-nav-bar button[aria-label="Home"] svg[data-tess-ico]\')?.dataset.tessIco'), 'Home');
      await page.run('document.querySelector(\'#global-nav-bar button[aria-label="Home"]\').setAttribute("aria-label", "Queue")');
      await page.run(oneFrame);
      assert.equal(await page.run('document.querySelector(\'#global-nav-bar button[aria-label="Queue"] svg[data-tess-ico]\')?.dataset.tessIco'), 'Queue');
      await page.run('document.querySelector(\'#global-nav-bar button[aria-label="Queue"]\').setAttribute("aria-label", "Something else")');
      await page.run(oneFrame);
      assert.equal(await page.run('document.querySelector(\'#global-nav-bar button[aria-label="Something else"] svg[data-tess-ico]\')'), null);
      assert.equal(await page.run('document.querySelector(\'#global-nav-bar button[aria-label="Something else"] svg:not([data-tess-ico])\').hasAttribute("data-tess-orig-ico")'), false);
    }),
    it('icons: replacing a button or its SVG keeps one Tess icon by the next frame', 'normal', async (page) => {
      await page.run(`(() => {
        const old = document.querySelector('#global-nav-bar button[aria-label="Go back"]');
        const fresh = old.cloneNode(true);
        fresh.setAttribute('aria-label', 'Go forward');
        fresh.querySelectorAll('svg[data-tess-ico]').forEach((n) => n.remove());
        fresh.querySelector('svg:not([data-tess-ico])')?.removeAttribute('data-tess-orig-ico');
        old.replaceWith(fresh);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.querySelectorAll(\'#global-nav-bar button[aria-label="Go forward"] svg[data-tess-ico]\').length'), 1);
      assert.equal(await page.run('document.querySelector(\'#global-nav-bar button[aria-label="Go forward"] svg[data-tess-ico]\').dataset.tessIco'), 'Go forward');
      await page.run(`(() => {
        const b = document.querySelector('#global-nav-bar button[aria-label="Go forward"]');
        const orig = b.querySelector('svg:not([data-tess-ico])');
        const next = orig.cloneNode(true);
        next.removeAttribute('data-tess-orig-ico');
        orig.replaceWith(next);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.querySelectorAll(\'#global-nav-bar button[aria-label="Go forward"] svg[data-tess-ico]\').length'), 1);
      assert.equal(await page.run('document.querySelector(\'#global-nav-bar button[aria-label="Go forward"] svg:not([data-tess-ico])\').getAttribute("data-tess-orig-ico")'), '1');
    }),
    it('icons: a button moved into the page gets its icon by the next frame', 'normal', async (page) => {
      await page.run(`(() => {
        const b = document.createElement('button');
        b.id = 'test-move-icon'; b.setAttribute('aria-label', 'Queue');
        b.innerHTML = '<svg width="16" height="16"></svg>';
        document.getElementById('tess-bar').appendChild(b);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.querySelector("#test-move-icon svg[data-tess-ico]")'), null);
      await page.run('document.querySelector("#main-view").appendChild(document.getElementById("test-move-icon"))');
      await page.run(oneFrame);
      assert.equal(await page.run('document.querySelector("#test-move-icon svg[data-tess-ico]")?.dataset.tessIco'), 'Queue');
    }),
    it('marks: late and replaced home cards and panel links are marked by the next frame', 'normal', async (page) => {
      await page.run(`(() => {
        const card = document.createElement('div');
        card.setAttribute('data-encore-id', 'card');
        card.innerHTML = '<a href="/album/new"><img id="test-late-art" src="/art/x.svg"></a><div data-encore-id="cardTitle">New</div>';
        document.querySelector('[data-testid="home-page"] .main-home-content').appendChild(card);
        const wrap = document.createElement('div'); wrap.id = 'test-peek-wrap';
        wrap.innerHTML = '<div><a href="/album/newalbum" id="test-peek-link">New</a></div>';
        document.querySelector('.Root__right-sidebar-peek').appendChild(wrap);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.querySelector("#test-late-art").parentElement.hasAttribute("data-tess-art")'), true);
      assert.equal(await page.run('document.querySelector("#test-peek-wrap").hasAttribute("data-tess-mask")'), true);
      await page.run(`(() => {
        const old = document.querySelector('#test-peek-wrap');
        const wrap = document.createElement('div'); wrap.id = 'test-peek-wrap2';
        wrap.innerHTML = '<div><a href="/album/newalbum2">New 2</a></div>';
        old.replaceWith(wrap);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.querySelector("#test-peek-wrap2").hasAttribute("data-tess-mask")'), true);
    }),
    it('layout bugs: Home list rows keep a description of links and commas to one even line', 'normal', async (page) => {
      await page.run(`(() => {
        const names = ['indie', 'soul', 'bollywood', 'slowcore', 'alternative'];
        const text = 'Alone music for you. Also try ' + names.map((n) => '<a href="/playlist/' + n + '">' + n + '</a>').join(', ');
        const card = (i) => '<div data-encore-id="card"><a href="/playlist/r' + i + '"><img src="/art/x.svg"></a><p data-encore-id="cardTitle">Alone Mix ' + i + '</p>'
          + '<div data-encore-id="cardSubtitle"><span style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden"><div><div data-encore-id="text">' + (i === 2 ? 'Gracie Abrams' : text) + '</div></div></span></div></div>';
        const home = document.querySelector('[data-testid="home-page"] .main-home-content');
        for (const name of ['Jump back in', 'Made For You', 'Something else'])
          home.insertAdjacentHTML('afterbegin', '<section data-testid="component-shelf" class="t-rows" style="width:700px"><h2>' + name + '</h2>' + [1, 2, 3, 4, 5].map(card).join('') + '</section>');
      })()`);
      assert.ok(await page.until('document.querySelector(\'.t-rows[data-tess-row="list"]\')', 4000), 'the row is a list');
      const rows = await page.run(`[...document.querySelectorAll('.t-rows[data-tess-row="list"] [data-encore-id="card"]')].map((c) => {
        const s = c.querySelector('[data-encore-id="cardSubtitle"]'), line = parseFloat(getComputedStyle(s).lineHeight) || 18;
        return { lines: Math.round(s.getBoundingClientRect().height / line), height: Math.round(c.getBoundingClientRect().height) };
      })`);
      assert.equal(rows.length, 5);
      assert.deepEqual([...new Set(rows.map((r) => r.lines))], [1], `description lines: ${rows.map((r) => r.lines)}`);
      assert.equal(new Set(rows.map((r) => r.height)).size, 1, `row heights: ${rows.map((r) => r.height)}`);
    }),
    it('layout bugs: an empty playlist has no band of colour across its search field', 'empty-playlist', async (page) => {
      assert.ok(await page.until('document.querySelector(".main-actionBarBackground-background")', 4000));
      assert.equal(await page.run('getComputedStyle(document.querySelector(".main-actionBarBackground-background")).display'), 'none');
    }),
    it('layout bugs: the artist sheet keeps every figure inside its tile, all of one width', 'normal', async (page) => {
      await page.run('__fake.openArtistDetails()');
      assert.ok(await page.until('document.querySelector("dialog[data-tess-artist-sheet] [data-tess-sheet-figures]")', 4000));
      await settle(page, 300);
      const tiles = await page.run(`[...document.querySelector('[data-tess-sheet-figures]').children].map((t) => {
        const r = t.getBoundingClientRect(), range = document.createRange(), out = [];
        for (const n of t.querySelectorAll('*')) {
          range.selectNodeContents(n);
          for (const b of range.getClientRects()) out.push(Math.max(r.left - b.left, b.right - r.right, r.top - b.top, b.bottom - r.bottom));
        }
        return { width: Math.round(r.width), spill: Math.round(Math.max(...out)) };
      })`);
      assert.deepEqual(tiles.filter((t) => t.spill > 0), [], `words outside their tile: ${JSON.stringify(tiles)}`);
      assert.equal(new Set(tiles.map((t) => t.width)).size, 1, `tile widths: ${tiles.map((t) => t.width)}`);
    }),
    it('layout bugs: search and Home are comfortably large', 'layout', async (page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await settle(page, 600);
      const size = await page.run(`['button[aria-label="Home"]', 'form[role="search"]', 'form[role="search"] input', 'button[aria-label="Home"] > span > svg:not([style*="none"])'].map((s) => {
        const all = [...document.querySelectorAll('#global-nav-bar ' + s)], n = all.find((x) => x.getBoundingClientRect().width > 0);
        return n ? [Math.round(n.getBoundingClientRect().width), Math.round(n.getBoundingClientRect().height)] : null;
      })`);
      assert.deepEqual(size[0], [44, 44], 'Home');
      assert.equal(size[1][1], 44, 'search field');
      assert.equal(size[2][1], 44, 'the whole field takes a click');
      assert.deepEqual(size[3], [22, 22], 'the house');
    }),
    it('layout bugs: a suggested song in the side panel keeps the whole artist name', 'normal', async (page) => {
      await page.run(`(() => {
        const peek = document.querySelector('.Root__right-sidebar-peek');
        peek.insertAdjacentHTML('beforeend', '<div role="grid"><div role="row" id="t-sug"><div><a href="/track/x">And Then Some</a><span style="display:inline-block"><span><a href="/artist/sampson">Alex Sampson</a></span></span></div></div></div>'
          + '<ul><li id="t-sug2"><div><span><a href="/artist/lewis">Lewis Capaldi</a></span></div></li></ul><div id="t-npv"><div><a href="/artist/np">Now Playing Artist</a></div></div>');
      })()`);
      assert.ok(await page.until('document.querySelector("#t-npv[data-tess-mask], #t-npv [data-tess-mask]")', 3000), 'the Now Playing line still has its fade');
      assert.equal(await page.run('document.querySelectorAll("#t-sug [data-tess-mask], #t-sug2 [data-tess-mask], #t-sug2[data-tess-mask], #t-sug[data-tess-mask]").length'), 0);
    }),
    it('marks: home artwork turns round when its card’s artist link arrives, and square when it goes', 'normal', async (page) => {
      await page.run(`(() => {
        const card = document.createElement('div');
        card.id = 'test-card-link'; card.setAttribute('data-encore-id', 'card');
        card.innerHTML = '<a href="/album/new"><img id="test-card-art" src="/art/x.svg"></a>';
        document.querySelector('[data-testid="home-page"] .main-home-content').appendChild(card);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.getElementById("test-card-art").parentElement.getAttribute("data-tess-art")'), '');
      await page.run(`(() => {
        const a = document.createElement('a'); a.href = '/artist/art9'; a.textContent = 'Artist';
        document.getElementById('test-card-link').appendChild(a);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.getElementById("test-card-art").parentElement.getAttribute("data-tess-art")'), 'round');
      await page.run(`document.querySelector('#test-card-link a[href="/artist/art9"]').remove()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.getElementById("test-card-art").parentElement.getAttribute("data-tess-art")'), '', 'and square again when the link goes');
    }),
    it('marks: relabelled and re-ordered library rows are marked by the next frame', 'normal', async (page) => {
      await page.run(`(() => {
        const lib = document.getElementById('Desktop_LeftSidebar_Id');
        const row = document.createElement('div');
        row.id = 'test-lib-row'; row.setAttribute('data-encore-id', 'listRow');
        row.innerHTML = '<span data-encore-id="listRowTitle" class="bright-accent">Playing</span>';
        lib.appendChild(row);
        for (const [id, cls] of [['test-row-a', 'bright-accent'], ['test-row-b', '']]) {
          const r = document.createElement('div');
          r.id = id; r.setAttribute('data-encore-id', 'listRow');
          r.innerHTML = '<span data-encore-id="listRowTitle" class="' + cls + '">' + id + '</span>';
          lib.appendChild(r);
        }
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.getElementById("test-lib-row").hasAttribute("data-tess-row-playing")'), true);
      assert.equal(await page.run('document.getElementById("test-row-a").hasAttribute("data-tess-row-playing")'), true);
      assert.equal(await page.run('document.getElementById("test-row-b").hasAttribute("data-tess-row-playing")'), false);
      await page.run('document.querySelector("#test-lib-row [data-encore-id=\\"listRowTitle\\"]").classList.remove("bright-accent")');
      await page.run(oneFrame);
      assert.equal(await page.run('document.getElementById("test-lib-row").hasAttribute("data-tess-row-playing")'), false);
      await page.run(`(() => {
        const a = document.querySelector('#test-row-a [data-encore-id="listRowTitle"]');
        const b = document.querySelector('#test-row-b [data-encore-id="listRowTitle"]');
        const ra = a.parentElement, rb = b.parentElement;
        ra.appendChild(b);
        rb.appendChild(a);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.getElementById("test-row-a").hasAttribute("data-tess-row-playing")'), false);
      assert.equal(await page.run('document.getElementById("test-row-b").hasAttribute("data-tess-row-playing")'), true);
    }),
    it('attributes: a style and class change no step reads does not schedule a frame', 'normal', async (page) => {
      await page.run(`(() => {
        const d = document.createElement('div'); d.id = 'test-attr-storm';
        document.querySelector('#main-view').appendChild(d);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run(schedules(`const d = document.getElementById('test-attr-storm');
        d.style.color = 'red'; d.className = 'one'; d.style.color = 'blue'; d.className = 'two'`)), false, 'no placement work for unrelated attributes');
      assert.equal(await page.run(schedules(`document.querySelector('#main-view').append(document.createElement('div'))`)), true, 'a new element does schedule some');
    }),
    it('artist page: styles changing while it scrolls run no placement work', 'normal', async (page) => {
      await page.run(`(() => {
        const d = document.createElement('div'); d.setAttribute('data-testid', 'artist-page');
        d.innerHTML = '<div id="test-artist-inner"></div>';
        document.querySelector('#main-view').appendChild(d);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run(schedules(`const n = document.getElementById('test-artist-inner'); n.style.opacity = 0.5; n.className = 'x'`)), false);
    }),
    it('library: a sidebar Spotify draws again keeps its clear background by the next frame', 'normal', async (page) => {
      const marked = 'document.getElementById("tess-timeline").parentElement.hasAttribute("data-tess-clear-bg")';
      assert.equal(await page.run(marked), true);
      await page.run(`(() => {
        const old = document.getElementById('tess-timeline').parentElement;
        const next = old.cloneNode(true);
        next.removeAttribute('data-tess-clear-bg'); next.querySelector('#tess-timeline').remove();
        next.removeAttribute('data-tess-sized');
        old.replaceWith(next);
      })()`);
      await page.run(oneFrame);
      assert.ok(await page.run('document.getElementById("tess-timeline")?.isConnected'), 'the timeline is back');
      assert.equal(await page.run(marked), true);
    }),
    it('library: a header added inside the sidebar gets its clear background by the next frame', 'normal', async (page) => {
      await page.run(`(() => {
        const lib = document.getElementById('Desktop_LeftSidebar_Id');
        const wrap = document.createElement('div'); wrap.className = 'lib-head-wrap';
        lib.querySelector('.lib-head-wrap').replaceWith(wrap);
      })()`);
      await page.run(oneFrame);
      await page.run(`(() => {
        const wrap = document.querySelector('#Desktop_LeftSidebar_Id .lib-head-wrap');
        const h = document.createElement('header');
        h.innerHTML = '<div role="listbox"></div>';
        wrap.appendChild(h);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.querySelector("#Desktop_LeftSidebar_Id .lib-head-wrap").hasAttribute("data-tess-clear-bg")'), true);
    }),
    it('hidden window: changes collapse to one full pass when visible again', 'normal', async (page) => {
      const out = await page.run(`(async () => {
        // a frame asked for before the window hides would still run, and count as work done while hidden
        while (__tess.debug.pending().queued) await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
        let hidden = true;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
        const before = __tess.debug.pending().flushes;
        const main = document.querySelector('#main-view');
        const btn = document.createElement('button');
        btn.id = 'test-hidden-icon'; btn.setAttribute('aria-label', 'Queue');
        btn.innerHTML = '<svg width="16" height="16"></svg>';
        main.appendChild(btn);
        for (let i = 0; i < 300; i++) { const d = document.createElement('div'); main.appendChild(d); d.remove(); }
        await new Promise((r) => setTimeout(r, 0));
        const whileHidden = __tess.debug.pending();
        hidden = false;
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const after = __tess.debug.pending();
        const icon = !!document.querySelector('#test-hidden-icon svg[data-tess-ico]');
        if (desc) Object.defineProperty(document, 'hidden', desc); else delete document.hidden;
        btn.remove();
        return { before, whileHidden, after, icon };
      })()`);
      assert.ok(out.whileHidden.full, 'hidden changes collapse to a full pass');
      assert.ok(out.whileHidden.records <= 2, `hidden records stay bounded (${out.whileHidden.records})`);
      assert.equal(out.whileHidden.queued, false, 'no placement is scheduled while hidden');
      assert.equal(out.whileHidden.flushes, out.before, 'and none runs');
      assert.equal(out.after.full, false, 'the full pass runs once when visible');
      assert.equal(out.icon, true, 'nodes changed while hidden are placed when visible');
    }),
    it('hidden window: a frame queued just before hiding is cancelled and runs once on show', 'normal', async (page) => {
      const out = await page.run(`(async () => {
        while (__tess.debug.pending().queued) await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
        let hidden = false;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
        const before = __tess.debug.pending().flushes;
        const b = document.createElement('button');
        b.id = 'test-hide-queued'; b.setAttribute('aria-label', 'Queue');
        b.innerHTML = '<svg width="16" height="16"></svg>';
        document.querySelector('#main-view').appendChild(b);
        await Promise.resolve(); await Promise.resolve();
        const queued = __tess.debug.pending().queued;
        hidden = true;
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise((r) => requestAnimationFrame(r));
        const whileHidden = __tess.debug.pending();
        const iconWhileHidden = !!document.querySelector('#test-hide-queued svg[data-tess-ico]');
        hidden = false;
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        while (__tess.debug.pending().queued) await new Promise((r) => requestAnimationFrame(r));
        const after = __tess.debug.pending();
        const iconAfter = !!document.querySelector('#test-hide-queued svg[data-tess-ico]');
        if (desc) Object.defineProperty(document, 'hidden', desc); else delete document.hidden;
        b.remove();
        return { before, queued, whileHidden, iconWhileHidden, after, iconAfter };
      })()`);
      assert.equal(out.queued, true, 'a frame is queued before hiding');
      assert.equal(out.whileHidden.flushes, out.before, 'no placement ran while hidden');
      assert.equal(out.whileHidden.full, true, 'the queued frame became one full pass');
      assert.equal(out.whileHidden.records, 0, 'queued records were dropped');
      assert.equal(out.whileHidden.queued, false, 'the queued frame was cancelled');
      assert.equal(out.iconWhileHidden, false, 'the change waits until visible');
      // One pass runs on show. The regular 3 second pass can also fall inside this wait on a slow machine, never more.
      assert.ok(out.after.flushes <= out.before + 2, 'showing the window does not start a burst of passes');
      assert.equal(out.after.full, false);
      assert.equal(out.iconAfter, true);
    }),
    it('unload: a queued frame is cancelled and its records are cleared', 'normal', async (page) => {
      const out = await page.run(`(async () => {
        while (__tess.debug.pending().queued) await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        const before = __tess.debug.pending().flushes;
        const b = document.createElement('button');
        b.id = 'test-unload-queued'; b.setAttribute('aria-label', 'Queue');
        b.innerHTML = '<svg width="16" height="16"></svg>';
        document.querySelector('#main-view').appendChild(b);
        await Promise.resolve(); await Promise.resolve();
        const queued = __tess.debug.pending().queued;
        __tess.dispose();
        const afterDispose = __tess.debug.pending();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const after = __tess.debug.pending();
        return { before, queued, afterDispose, after };
      })()`);
      assert.equal(out.queued, true, 'a frame is queued before unloading');
      assert.equal(out.afterDispose.queued, false, 'the queued frame is cancelled');
      assert.equal(out.afterDispose.records, 0, 'queued records are cleared');
      assert.equal(out.afterDispose.full, false, 'no full pass is left behind');
      assert.equal(out.after.flushes, out.before, 'nothing runs after unload');
    }),
    it('watchers: a watched node leaving disconnects its observer at once, a moved node keeps it', 'normal', async (page) => {
      const count = '__tess.debug.watchers()';
      const start = await page.run(count);
      await page.run(`(() => {
        const b = document.createElement('div'); b.className = 'before-scroll-node'; b.id = 'test-watch-node';
        document.querySelector('#main-view').appendChild(b);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run(count), start + 1);
      await page.run('document.body.appendChild(document.getElementById("test-watch-node"))');
      await page.run(oneFrame);
      assert.equal(await page.run(count), start + 1, 'a moved node keeps its observer');
      const after = await page.run(`(async () => {
        const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.getElementById('test-watch-node').remove();
        await new Promise((r) => setTimeout(r, 0));
        const n = __tess.debug.watchers();
        if (desc) Object.defineProperty(document, 'hidden', desc); else delete document.hidden;
        return n;
      })()`);
      assert.equal(after, start, 'a removed node disconnects its observer while hidden');
    }),
    it('marks: the artist hero host is marked when .before-scroll-node is a sibling of the artist page', 'normal', async (page) => {
      await page.run(`(() => {
        const holder = document.createElement('div'); holder.id = 'test-artist-holder';
        const artistPage = document.createElement('div'); artistPage.setAttribute('data-testid', 'artist-page');
        const before = document.createElement('div'); before.className = 'before-scroll-node';
        const wrap = document.createElement('div'); wrap.id = 'test-hero-wrap';
        const hero = document.createElement('div'); hero.id = 'test-hero'; wrap.appendChild(hero); before.appendChild(wrap);
        holder.append(artistPage, before);
        document.querySelector('#main-view').appendChild(holder);
      })()`);
      await page.run(oneFrame);
      await page.run('document.getElementById("test-hero").classList.add("tess-hero-bg")');
      await page.run(oneFrame);
      assert.equal(await page.run('document.getElementById("test-hero-wrap").hasAttribute("data-tess-hero-host")'), true);
    }),
    it('popups in body: a late-filled popup is dressed by the next frame', 'normal', async (page) => {
      await page.run(`(() => {
        const popup = document.createElement('div'); popup.id = 'test-popup';
        document.body.appendChild(popup);
      })()`);
      await wait(100);
      await page.run(`(() => {
        document.getElementById('test-popup').innerHTML =
          '<button id="test-popup-btn" aria-label="Queue"><svg width="16" height="16"><path d="M0 0"/></svg></button>' +
          '<div class="main-contextMenu-menu"><li><button class="main-contextMenu-menuItemButton"><div><span>Log out</span></div></button></li></div>';
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.querySelector("#test-popup-btn svg[data-tess-ico]")?.dataset.tessIco'), 'Queue');
      assert.equal(await page.run('document.querySelector("#test-popup .main-contextMenu-menu").classList.contains("tess-account-menu")'), true);
      assert.equal(await page.run('!!document.querySelector("#test-popup .main-contextMenu-menu .tess-mi-head")'), true);
    }),
    // ---------- Settings: Spotify's and Tess's in one place ----------
    ...['settings', 'settings-foreign', 'settings-before'].map((scenario) => it(`settings: every one of Spotify's controls is in a group you can open (${scenario})`, scenario, async (page) => {
      await openSettings(page);
      const seen = await page.run(`(async () => {
        const mine = () => [...document.querySelectorAll('[data-settings-row] :is(input, select, button)')];
        const all = mine(), found = new Map(), groups = {};
        for (const b of document.querySelectorAll('.tess-set-nav button')) {
          if (!b.checkVisibility()) continue;
          b.click();
          groups[b.dataset.group] = [...document.querySelectorAll('[data-tess-set] h2')].filter((h) => h.checkVisibility()).map((h) => h.textContent);
          for (const n of all) if (n.closest('[data-settings-row]').checkVisibility()) found.set(n, (found.get(n) || 0) + 1);
        }
        return { all: all.length, once: all.filter((n) => found.get(n) === 1).length, same: mine().every((n, i) => n === all[i]), groups,
          changed: __fake.logs.filter((l) => /^setting/.test(l)) };
      })()`);
      assert.ok(seen.all >= 8);
      assert.equal(seen.once, seen.all, 'each control shows in exactly one group');
      assert.ok(seen.same, 'they are the controls Spotify made, where Spotify put them');
      assert.deepEqual(seen.changed, [], 'and no value was touched');
      const count = Object.fromEntries(Object.entries(seen.groups).map(([id, titles]) => [id, titles.length]));
      assert.deepEqual(count, scenario === 'settings-before'
        ? { display: 3, playback: 2, library: 1, privacy: 2, account: 1, app: 3 }
        : { display: 3, playback: 4, library: 2, privacy: 3, account: 2, app: 4, other: 1 }, JSON.stringify(seen.groups));
    })),
    it('settings: a section that names itself late leaves Other, and one nobody knows stays in it', 'settings', async (page) => {
      await openSettings(page);
      await page.run(`(() => {
        const s = document.createElement('div'); s.id = 'late';
        s.innerHTML = '<h2>Something</h2><div data-settings-row="true"><div><label>Row</label></div><div></div></div>';
        document.querySelector('[data-tess-set]').append(s);
      })()`);
      const group = 'document.getElementById("late").dataset.tessPane';
      assert.ok(await page.until(`${group} === 'other'`, 2000), 'nothing to know it by yet');
      await page.run(`document.querySelector('#late [data-settings-row] > :last-child').innerHTML = '<select id="desktop.settings.downloadQuality2"></select>'`);
      assert.ok(await page.until(`${group} === 'playback'`, 2000), 'its control says what it is');
    }),
    it('settings: a box that held one section and then two hides neither', 'settings', async (page) => {
      await openSettings(page);
      const section = (id, control) => `<div id="${id}"><h2>${id}</h2><div data-settings-row="true"><div><label>Row</label></div><div>${control}</div></div></div>`;
      await page.run(`document.querySelector('[data-tess-set]').insertAdjacentHTML('beforeend', '<div id="box">' + ${JSON.stringify(section('sound', '<select id="desktop.settings.downloadQuality2"></select>'))} + '</div>')`);
      assert.ok(await page.until('document.getElementById("box").dataset.tessPane === "playback" && document.getElementById("box").hasAttribute("data-tess-away")', 2000), 'alone, the box is the section');
      await page.run(`document.getElementById('box').insertAdjacentHTML('beforeend', ${JSON.stringify(section('unknown', '<button type="button">Open</button>'))})`);
      assert.ok(await page.until('document.getElementById("unknown").dataset.tessPane === "other"', 2000));
      const seen = () => page.run(`(() => {
        const out = {};
        for (const b of document.querySelectorAll('.tess-set-nav button')) {
          b.click();
          for (const id of ['sound', 'unknown']) if (document.getElementById(id)?.checkVisibility()) (out[id] ??= []).push(b.dataset.group);
        }
        return out;
      })()`);
      assert.deepEqual(await seen(), { sound: ['playback'], unknown: ['other'] });
      await page.run('document.getElementById("unknown").remove()');
      assert.ok(await page.until('document.getElementById("box").dataset.tessPane === "playback" && !document.querySelector("#box [data-tess-pane]")', 2000), 'alone again, it is one section, marked once');
      assert.deepEqual(await seen(), { sound: ['playback'] });
    }),
    it('settings: a page an older Tess had marked is grouped all the same', 'settings', async (page) => {
      // up to 3.1.9 Tess put this class on Spotify's sections and left it there; an update can arrive with Settings open
      await page.run(`__fake.setPath('/preferences'); for (const h of document.querySelectorAll('[data-testid="settings-page"] h2')) h.parentElement.classList.add('tess-set-card')`);
      await page.run(oneFrame);
      assert.equal(await page.run('[...document.querySelectorAll("[data-settings-row]")].every((n) => n.closest("[data-tess-pane]"))'), true);
      assert.equal(await page.run('[...document.querySelectorAll(".tess-set-nav button")].filter((b) => b.checkVisibility()).length'), 7);
    }),
    it('settings: works on a page that has lost its test name', 'normal', async (page) => {
      await page.run(`__fake.setPath('/preferences'); document.querySelector('[data-testid="settings-page"]').removeAttribute('data-testid')`);
      await page.run(oneFrame);
      assert.ok(await page.run('!!document.querySelector("[data-tess-set] > .tess-set-nav") && !!document.querySelector(".tess-set-own")'));
    }),
    it('settings: one search finds Spotify\u2019s rows and Tess\u2019s, and a group clears it', 'settings', async (page) => {
      await openSettings(page);
      const search = (words) => page.run(`(() => { const i = document.querySelector('[role="search"] input'); i.focus(); i.value = ${JSON.stringify(words)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      const lines = 'JSON.stringify([...document.querySelectorAll("[data-tess-set] :is([data-settings-row] label[data-encore-id], .tess-set-title)")].filter((n) => n.checkVisibility()).map((n) => n.textContent).sort())';
      const finds = async (words, expected, why) => { await search(words); assert.ok(await page.until(`${lines} === ${JSON.stringify(JSON.stringify(expected.sort()))}`, 2000), `${why}: ${await page.run(lines)}`); };
      await finds('canvas', ['Canvas', 'Moving artwork in full screen', 'Moving artwork in the side panel', 'Moving picture on artist pages'], 'both kinds, from any group');
      assert.equal(await page.run('document.querySelectorAll(".tess-set-nav [aria-current]").length'), 0, 'no group is the one shown');
      await finds('dimmer', ['Dimmer at night'], 'only Tess has it');
      assert.equal(await page.run('document.querySelector(\'[data-testid="no-filter-matches"]\').checkVisibility()'), false, 'so it does not say there is nothing');
      await finds('permanently', [], 'the words of a question not asked yet are not found');
      await finds('zzz', [], 'nobody has it');
      assert.deepEqual(await page.run('[...document.querySelectorAll("[data-tess-set] h2")].filter((h) => h.checkVisibility()).map((h) => h.textContent)'), ['No results'], 'and no emptied section is left standing');
      assert.equal(await page.run('document.querySelector(\'[data-testid="no-filter-matches"]\').checkVisibility()'), true);
      await finds('dreams', ['Record dreams'], 'a section nobody knows is found too');
      await page.run('document.querySelector(\'.tess-set-nav [data-group="library"]\').click()');
      assert.ok(await page.until(`${lines} === ${JSON.stringify(JSON.stringify(['Bring music over', 'Offline songs folder', 'Show local files']))}`, 2000), `the rows Spotify made again are in their group: ${await page.run(lines)}`);
      assert.equal(await page.run('document.querySelector(\'[role="search"] input\').value'), '');
    }),
    it('settings: a link to one row opens its group with the row in focus', 'settings', async (page) => {
      await page.run(`__fake.setPath('/preferences?highlight=publish_listening_activity')`);
      const current = 'document.querySelector(".tess-set-nav [aria-current]")?.dataset.group';
      assert.ok(await page.until(`document.activeElement.id === 'desktop.settings.shareListeningActivityInChats' && ${current} === 'privacy'`, 3000));
      assert.equal(await page.run('document.activeElement.closest("[data-settings-row]").checkVisibility()'), true);
      await page.run(`__fake.setPath('/preferences?highlight=gone.next.year')`);
      await wait(400);
      assert.equal(await page.run('[...document.querySelectorAll("[data-settings-row]")].every((n) => n.checkVisibility())'), true, 'a row Tess cannot find hides nothing');
      await page.run(`__fake.setPath('/home'); __fake.setPath('/preferences')`);
      assert.ok(await page.until(`${current} === 'display'`, 2000), 'and the next visit starts at the top');
    }),
    it('settings: a link opens the group it names, whatever else takes the focus', 'settings', async (page) => {
      const current = 'document.querySelector(".tess-set-nav [aria-current]")?.dataset.group';
      const wander = 'document.getElementById("tess.settings.coverVideo").focus()';
      await page.run(`__fake.setPath('/preferences?highlight=publish_listening_activity')`);
      assert.ok(await page.until('document.getElementById("tess.settings.coverVideo")', 2000));
      await page.run(wander);
      assert.ok(await page.until(`document.activeElement.id === 'desktop.settings.shareListeningActivityInChats' && ${current} === 'privacy'`, 2000), 'the row Spotify focuses later is there to take it');
      assert.equal(await page.run('document.activeElement.checkVisibility()'), true);

      await page.run(`__fake.setPath('/preferences?highlight=crossfade')`);
      assert.ok(await page.until('document.getElementById("tess.settings.coverVideo")?.checkVisibility()', 2000));
      await page.run(wander);
      await wait(300);
      assert.equal(await page.run(`${current} || ''`), '', 'the row is not made yet: nothing is chosen and nothing hidden');
      await page.run(`(() => {
        const row = document.createElement('div'); row.setAttribute('data-settings-row', 'true');
        row.innerHTML = '<div><label>Crossfade</label></div><div><input type="checkbox" id="desktop.settings.crossfadeTracks"></div>';
        document.getElementById('desktop.settings.gapless').closest('[data-settings-row]').after(row);
      })()`);
      assert.ok(await page.until(`${current} === 'playback'`, 2000), 'then its group opens');

      await page.run(`__fake.setPath('/preferences?highlight=publish_new_playlists')`);
      assert.ok(await page.until(`${current} === 'privacy' && document.getElementById('desktop.settings.newPlaylistsPublic').checkVisibility()`, 2000), 'also for the row Spotify never focuses');
    }),
    it('settings: a link with a word JavaScript itself knows hides nothing', 'settings', async (page) => {
      for (const word of ['constructor', 'toString', '__proto__']) {
        await openSettings(page);
        await page.run('document.querySelector(\'.tess-set-nav [data-group="privacy"]\').click()');
        // the page is kept while the address changes, so only Tess's own answer to the link is seen
        const seen = await page.run(`(() => {
          const { History } = Spicetify.Platform, kept = document.querySelector('[data-tess-set]');
          __fake.keepPage = true;
          try { History.push('/preferences?highlight=${word}'); } finally { __fake.keepPage = false; }
          return { same: document.querySelector('[data-tess-set]') === kept, away: kept.querySelectorAll('[data-tess-pane][data-tess-away]').length };
        })()`);
        assert.deepEqual(seen, { same: true, away: 0 }, word);
        await page.run('__fake.setPath("/home")');
      }
    }),
    it('settings: closing it lets go of its controls', 'settings', async (page) => {
      await openSettings(page);
      await page.run('window.__old = ["tess.settings.coverVideo", "tess.settings.early"].map((id) => new WeakRef(document.getElementById(id))); __fake.setPath("/home")');
      assert.ok(await page.until('!document.querySelector(".tess-set-own")', 2000));
      let held;
      for (let i = 0; i < 20; i++) {
        await wait(50);
        await page.send('HeapProfiler.collectGarbage');
        held = await page.run('__old.filter((ref) => ref.deref()).length');
        if (!held) break;
      }
      assert.equal(held, 0);
      await openSettings(page);
      assert.equal(await page.run('document.getElementById("tess.settings.panelVideo").checked'), true, 'and the next visit has them again');
    }),
    it('settings: all of it by keyboard', 'settings', async (page) => {
      await openSettings(page);
      const at = () => page.run('document.activeElement.dataset.group || document.activeElement.id');
      await page.run('document.querySelector(".tess-set-nav button").focus()');
      await page.press('ArrowDown');
      assert.equal(await at(), 'playback');
      assert.equal(await page.run('document.getElementById("desktop.settings.normalize").checkVisibility({ opacityProperty: false })'), true, 'the arrow opens the group');
      await page.press('ArrowUp');
      await page.press('ArrowUp');
      assert.equal(await at(), 'other', 'and goes round');
      await page.press('ArrowDown');
      for (let i = 0; i < 7; i++) await page.press('Tab');
      assert.equal(await at(), 'tess.settings.coverVideo', 'then Tab reaches the rows');
      const on = () => page.run('document.activeElement.checked');
      const was = await on();
      await page.press('Enter');
      assert.equal(await on(), !was, 'Return turns a switch');
      assert.equal(await page.run('JSON.parse(localStorage.getItem("tess:settings") || "{}").coverVideo'), !was, 'and it is kept');
      assert.ok(await page.run(`(() => { const a = document.activeElement; return document.getElementById(a.getAttribute('aria-labelledby')).textContent + '|' + document.getElementById(a.getAttribute('aria-describedby')).textContent; })()`), 'it says its name and what it does');
      // the player bar is not drawn here, so Tab must not stop in it
      assert.ok(await page.until('[...document.querySelectorAll("#tess-bar button")].every((b) => !b.checkVisibility({ visibilityProperty: true }))', 2000));
    }),
    it('settings: a link at the end of a row is a button, one inside a sentence is not', 'settings', async (page) => {
      await openSettings(page);
      await page.run('document.querySelector(\'.tess-set-nav [data-group="library"]\').click()');
      const look = (n) => page.run(`(() => { const s = getComputedStyle(document.querySelector('[data-tess-pane="library"] ${n}')); return [s.paddingLeft, s.backgroundColor !== 'rgba(0, 0, 0, 0)']; })()`);
      assert.deepEqual(await look('#library-import\\\\.settings\\\\.title'), ['14px', true]);
      assert.deepEqual(await look('span > a'), ['0px', false]);
    }),
    it('settings: leaving Tess leaves Spotify\u2019s page as it was', 'settings', async (page) => {
      await openSettings(page);
      await page.run('document.querySelector(\'.tess-set-nav [data-group="app"]\').click()');
      await page.run('__tess.dispose()');
      assert.deepEqual(await page.run(`({ mine: document.querySelectorAll('.tess-set-nav, .tess-set-own, [data-tess-pane], [data-tess-away], [data-tess-set], [data-tess-set-head], [data-tess-wide]').length,
        shown: [...document.querySelectorAll('[data-settings-row]')].every((n) => n.checkVisibility()) })`), { mine: 0, shown: true });
    }),
    ...[1440, 1100, 800].map((width) => it(`settings: nothing is cut or overlaps at ${width}`, 'layout', async (page) => {
      await size(page, width);
      await openSettings(page);
      await settle(page, 300);
      const wrong = await page.run(`(() => {
        const out = [];
        for (const b of document.querySelectorAll('.tess-set-nav button')) {
          b.click();
          const box = document.querySelector('[data-tess-set]').getBoundingClientRect();
          for (const row of document.querySelectorAll('[data-tess-set] :is([data-settings-row], .tess-set-row)')) {
            if (!row.checkVisibility() || row.hasAttribute('data-tess-wide')) continue;
            const [text, control] = [...row.children].map((n) => n.getBoundingClientRect());
            if (control.width && (control.right > box.right + 1 || text.right > control.left + 1)) out.push(b.dataset.group + ': ' + row.textContent);
          }
        }
        return out;
      })()`);
      assert.deepEqual(wrong, []);
    })),
    it('glass: completing a filter does not schedule another layout pass', 'normal', async (page) => {
      assert.ok(await page.until(`!!document.querySelector('filter[id^="tess-glass-"]')`));
      const queued = await page.run(`(async () => {
        while (__tess.debug.pending().queued) await new Promise((r) => requestAnimationFrame(r));
        const first = document.querySelector('filter[id^="tess-glass-"]');
        const next = first.cloneNode(true);
        next.id = 'tess-glass-late';
        first.parentNode.appendChild(next);
        await Promise.resolve();
        const added = __tess.debug.pending().queued;
        next.remove();
        await Promise.resolve();
        return [added, __tess.debug.pending().queued];
      })()`);
      assert.deepEqual(queued, [false, false], 'adding and evicting lens maps are internal to the glass');
    }),
    it('glass: search loses its filter only behind the opaque player and gets it back on close', 'normal', async (page) => {
      const filter = 'getComputedStyle(document.querySelector("#global-nav-bar form[role=search]")).backdropFilter';
      assert.ok(await page.until(`${filter}.startsWith("url")`), 'the search lens is ready');
      assert.match(await page.run(`(document.querySelector("#tess-bar .tb-lyrics").click(), ${filter})`), /^url/, 'the lens stays during opening');
      assert.ok(await page.until(`${filter} === "none"`, 2000), 'the hidden lens stops drawing');
      assert.equal(await page.run('getComputedStyle(document.querySelector(".tn-bg")).opacity'), '1');
      await page.run('document.querySelector("#tess-np .tn-close").click()');
      assert.match(await page.run(filter), /^url/, 'the lens is back before the closing fade');
    }),
    it('glass: a search form in the top nav that gains role="search" is dressed by the next frame', 'normal', async (page) => {
      await page.run(`(() => {
        const old = document.querySelector('#global-nav-bar form');
        const form = document.createElement('form'); form.innerHTML = '<input placeholder="Search">';
        old.replaceWith(form);
      })()`);
      await page.run(oneFrame);
      assert.equal(await page.run('document.querySelector("#global-nav-bar form").classList.contains("tess-liquid")'), false);
      await page.run('document.querySelector("#global-nav-bar form").setAttribute("role", "search")');
      await page.run(oneFrame);
      assert.equal(await page.run('document.querySelector("#global-nav-bar form").classList.contains("tess-liquid")'), true);
    }),
    it('the Mini button sends the token it got from Mini', 'mini-connected', async (page) => {
      await page.run('document.querySelector("#tess-bar .tb-mini").click()');
      assert.ok(await page.until('__fake.logs.includes("mini.fetch http://127.0.0.1:38411/toggle?k=test")'), 'Mini receives the authenticated toggle');
    }),

    ...['library-down', 'empty-library-both'].map((scenario) => it(`${scenario}: Spotify's own library shows when Tess has nothing to list`, scenario, async (page) => {
      assert.ok(await page.until(`${shown('.lib-list')} && !${shown('#tess-timeline .tt-list')}`), "Spotify's list is not hidden behind an empty one");
      if (scenario === 'empty-library-both') {
        assert.ok(await page.until(`${shown('.tw-turn')} && document.querySelector('.tw-line span').textContent.includes('Play a song')`));
      }
    })),
    it('a library that never answers', 'library-hangs', async (page) => {
      assert.ok(await page.run(`${shown('.lib-list')} && !${shown('#tess-timeline')}`), "Spotify's list shows while Tess waits");
      assert.ok(await page.until(`${rows} > 3`, 12000), 'the playlists show instead');
      assert.ok(await page.run(`!${shown('.lib-list')} && ${shown('#tess-timeline')}`), 'and take its place');
    }),
    it('one failed read keeps the library on screen', 'normal', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      const before = await page.run(rows);
      await page.run('__fake.libraryDown = true; __fake.emitLibEvent("update")');
      await wait(300);
      assert.equal(await page.run(rows), before);
      assert.ok(await page.run(`${shown('#tess-timeline')} && !${shown('.lib-list')}`));
    }),

    // #185: a new playlist shows in Tess's sidebar even when Spotify sends no library event, stays after its
    // first song, and leaves when deleted; a rootlist change is heard too.
    it('a new playlist shows in the sidebar when Spotify announces it', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.createPlaylist('new1', 'Fresh Mix', { event: true, inLibrary: true })`);
      assert.ok(await page.until('document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:new1"]\')', 2000), 'the new playlist row appears');
    }),
    it('a new playlist with no library event shows from the route change, stays after its first song and leaves when deleted', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.createPlaylist('new1', 'Fresh Mix', { event: false, inLibrary: false })`);
      assert.ok(await page.until('document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:new1"]\')', 2000), 'route change + rootlist brings it in');
      await page.run(`__fake.emitLibEvent('update')`);
      await wait(400);
      assert.ok(await page.run('!!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:new1"]\')'), 'stays while LibraryAPI lags');
      await page.run(`document.querySelector('.main-trackList-rowAddToPlaylistButton').click()`);
      assert.ok(await page.until('__fake.playlistContents("new1").length === 1', 1000), 'the song lands on the playlist');
      await wait(500);
      assert.ok(await page.run('!!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:new1"]\')'), 'row stays after its first song');
      await page.run(`__fake.deletePlaylist('new1', { event: false })`);
      assert.ok(await page.until('!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:new1"]\')', 2000), 'deleted playlist leaves');
    }),
    it('a rootlist event removes a playlist the rootlist no longer lists', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.createPlaylist('new8', 'Gone Mix', { event: false, inLibrary: false })`);
      assert.ok(await page.until('document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:new8"]\')', 2000));
      await page.run(`__fake.removeFromRootlist('new8')`);
      assert.ok(await page.until('!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:new8"]\')', 2000), 'the deleted playlist leaves on the rootlist event');
    }),
    it('late RootlistAPI: playlist changes are followed once it arrives', 'late-rootlistapi', async (page) => {
      await page.run('__fake.arrive()');
      assert.ok(await page.until('__fake.logs.includes("RootlistAPI.addListener")', 3000), 'Tess follows it once it is there');
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.createPlaylist('new8', 'Gone Mix', { event: false, inLibrary: false })`);
      assert.ok(await page.until('document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:new8"]\')', 2000));
      await page.run(`__fake.removeFromRootlist('new8')`);
      assert.ok(await page.until('!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:new8"]\')', 2000), 'the deleted playlist leaves on the rootlist event');
    }),
    it('opening an unknown public playlist leaves a healthy library and its folder children alone', 'normal', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      assert.ok(await page.until(homeRead, 10000), 'the home page has finished its own library read');
      await page.run(`__fake.addRootFolder('f1', ['Folder Mix One', 'Folder Mix Two'])`);
      const before = await page.run('[...document.querySelectorAll("#tess-timeline .tt-item")].map((n) => n.dataset.uri).sort()');
      const libCalls = await page.run('__fake.logs.filter((l) => l.startsWith("LibraryAPI.getContents")).length');
      const rootReads = await page.run('__fake.logs.filter((l) => l === "RootlistAPI.getContents").length');
      await page.run(`__fake.setPath('/playlist/public1')`);
      assert.ok(await page.until(`__fake.logs.filter((l) => l === "RootlistAPI.getContents").length > ${rootReads}`, 3000), 'the rootlist is read for the public playlist');
      await page.run(oneFrame);
      const after = await page.run('[...document.querySelectorAll("#tess-timeline .tt-item")].map((n) => n.dataset.uri).sort()');
      assert.deepEqual(after, before, 'the rows do not change');
      assert.equal(await page.run('__fake.logs.filter((l) => l.startsWith("LibraryAPI.getContents")).length'), libCalls, 'the full library is not reread');
      assert.ok(!after.some((u) => u.includes('folder') || u.includes('f1')), 'folder and nested playlists are not added');
    }),
    it('once the library answers, nothing of the stand-in list from the account playlists stays behind', 'library-down', async (page) => {
      await page.run(`__fake.addRootFolder('f1', ['Folder Mix One', 'Folder Mix Two']); __fake.rootsBack = true; __fake.emitLibEvent('update')`);
      assert.ok(await page.until(`${rows} > 3`), 'the account playlists stand in');
      assert.ok(await page.until('document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:folder:f1"]\')', 2000), 'with its folder');
      await page.run(`__fake.libraryBack = true; __fake.emitLibEvent('update')`);
      const uris = '[...document.querySelectorAll("#tess-timeline .tt-item")].map((n) => n.dataset.uri)';
      const left = `${uris}.filter((u) => /:folder:f1$|:playlist:f1-/.test(u))`;
      await wait(500);
      assert.deepEqual(await page.run(left), []);
      assert.ok(await page.run(`${rows} > 3`), 'the library shows');
    }),
    it('an empty answer about the account playlists removes nothing', 'normal', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.emitRootEvent('update')`);
      await wait(200);
      const before = await page.run(rows);
      await page.run(`__fake.rootsEmpty = true; __fake.emitRootEvent('update')`);
      await wait(300);
      assert.equal(await page.run(rows), before);
    }),
    it('an owned playlist the rootlist omits from the start stays in a healthy library', 'partial-rootlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      assert.ok(await page.run('!!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:pl1"]\')'));
      await page.run(`__fake.emitRootEvent('update')`);
      await wait(400);
      assert.ok(await page.run('!!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:pl1"]\')'), 'stays when the rootlist answer never had it');
      await page.run(`__fake.setPath('/playlist/public1')`);
      await wait(400);
      assert.ok(await page.run('!!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:pl1"]\')'), 'still there after an unknown route');
    }),
    it('a partial rootlist answer keeps a saved playlist and asks LibraryAPI again', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      assert.ok(await page.until(homeRead, 10000), 'the home page has finished its own library read');
      const rootReads = await page.run('__fake.logs.filter((l) => l === "RootlistAPI.getContents").length');
      await page.run(`__fake.emitRootEvent('update')`);
      assert.ok(await page.until(`__fake.logs.filter((l) => l === "RootlistAPI.getContents").length > ${rootReads}`, 3000), 'the rootlist lists the playlist');
      const libReads = await page.run('__fake.logs.filter((l) => l.startsWith("LibraryAPI.getContents")).length');
      await page.run(`__fake.removeFromRootlist('pl1')`);
      assert.ok(await page.until(`__fake.logs.filter((l) => l.startsWith("LibraryAPI.getContents")).length > ${libReads}`, 3000), 'LibraryAPI is asked again');
      assert.ok(await page.run('!!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:pl1"]\')'), 'the saved playlist stays');
    }),
    it('a saved playlist omitted by the rootlist leaves after LibraryAPI drops it without a library event', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      const rootReads = await page.run('__fake.logs.filter((l) => l === "RootlistAPI.getContents").length');
      await page.run(`__fake.emitRootEvent('update')`);
      assert.ok(await page.until(`__fake.logs.filter((l) => l === "RootlistAPI.getContents").length > ${rootReads}`, 3000), 'the rootlist lists the playlist');
      await page.run(`__fake.setPath('/playlist/pl1')`);
      assert.ok(await page.until('document.querySelector(\'[data-testid="playlist-page"]\')', 2000));
      await page.run(`__fake.deletePlaylist('pl1', { event: false })`);
      assert.ok(await page.until('!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:pl1"]\')', 4000), 'the deleted row leaves');
    }),
    it('a saved playlist leaves promptly with a library event', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.setPath('/playlist/pl1')`);
      assert.ok(await page.until('document.querySelector(\'[data-testid="playlist-page"]\')', 2000));
      await page.run(`__fake.deletePlaylist('pl1', { event: true })`);
      assert.ok(await page.until('!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:pl1"]\')', 4000), 'the deleted row leaves');
    }),
    it('a new playlist from the rootlist leaves promptly with a library event', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.createPlaylist('new7', 'Event Mix', { event: false, inLibrary: false })`);
      assert.ok(await page.until('document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:new7"]\')', 3000));
      await page.run(`__fake.deletePlaylist('new7', { event: true })`);
      assert.ok(await page.until('!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:new7"]\')', 4000), 'the deleted row leaves');
    }),
    it('a library reload keeps route playlists in rootlist order with fresh names and first duplicates, and keeps them when the rootlist read fails', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      assert.ok(await page.until(homeRead, 10000), 'the home page has finished its own library read');
      await page.run(`(() => {
        __fake.addRootFolder('df', ['Dup First', 'Dup Second']);
        __fake.addRootPlaylist('r1', 'Order One');
        __fake.addRootPlaylist('r2', 'Order Two');
        __fake.addRootPlaylist('r3', 'Order Three');
        __fake.addRootPlaylist('df-0', 'Root Duplicate');
        // a route-added row for a URI that also appears nested in the folder
        __fake.emitRootEvent('operation_complete', { operation: 'add', items: [{ uri: 'spotify:playlist:df-0', name: 'Root Duplicate', type: 'playlist', isOwnedBySelf: true, owner: { name: 'Alex Test' }, images: [] }] });
      })()`);
      for (const id of ['r3', 'r2', 'r1']) {
        await page.run(`__fake.setPath('/playlist/${id}')`);
        assert.ok(await page.until(`__tess.debug.libItems().some((i) => i.uri === 'spotify:playlist:${id}')`, 3000), `${id} joins from its route`);
      }
      await page.run(`__fake.findRootItem('r2').name = 'Fresh Order Two'`);
      const rowsOf = `(() => {
        const want = ['spotify:playlist:df-0', 'spotify:playlist:r1', 'spotify:playlist:r2', 'spotify:playlist:r3'];
        return __tess.debug.libItems().filter((i) => want.includes(i.uri)).map((i) => i.uri + '=' + i.name);
      })()`;
      const reload = () => page.run(`(async () => {
        const reads = __fake.logs.filter((l) => l.startsWith('LibraryAPI.getContents')).length;
        __fake.emitLibEvent('update', { list: 'playlists' });
        const end = performance.now() + 5000;
        while (performance.now() < end && __fake.logs.filter((l) => l.startsWith('LibraryAPI.getContents')).length < reads + 1) await new Promise((r) => setTimeout(r, 5));
        await new Promise((r) => setTimeout(r, 50));
      })()`);
      const sorted = [
        'spotify:playlist:df-0=Root Duplicate',
        'spotify:playlist:r3=Order Three',
        'spotify:playlist:r2=Fresh Order Two',
        'spotify:playlist:r1=Order One',
      ];
      await reload();
      assert.deepEqual(await page.run(rowsOf), sorted, 'rootlist order, fresh name and first duplicate win');
      assert.equal(await page.run(`__tess.debug.libItems().some((i) => i.uri === 'spotify:playlist:df-1')`), false, 'a folder-only playlist is not added');
      await page.run('__fake.rootFail = 1');
      await reload();
      assert.ok(await page.run('__fake.logs.includes("RootlistAPI.fail")'), 'the rootlist read fails');
      assert.deepEqual(await page.run(rowsOf), sorted, 'a failed rootlist read keeps route rows in order');
    }),
    it('a playlist omitted from the account playlists leaves the fallback list', 'library-down', async (page) => {
      await page.run(`__fake.rootsBack = true; __fake.emitLibEvent('update')`);
      assert.ok(await page.until(`${rows} > 3`, 4000), 'the account playlists stand in');
      await page.run(`__fake.removeFromRootlist('pl1')`);
      assert.ok(await page.until('!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:pl1"]\')', 3000), 'the omitted fallback row leaves');
    }),
    it('an overtaken playlist read never leaves the stand-in list blank', 'empty-library', async (page) => {
      assert.ok(await page.until(`${rows} > 3`), 'the account playlists stand in');
      assert.ok(await page.until(homeRead, 10000), 'the home page has finished its own library read');
      await page.run(`__fake.holdRoots = 1; __fake.emitLibEvent('update')`);
      assert.ok(await page.until('__fake.waiting() > 0', 3000), 'the reload waits for the account playlists');
      const reads = await page.run('__fake.logs.filter((l) => l === "RootlistAPI.getContents").length');
      await page.run(`__fake.emitRootEvent('update')`);
      assert.ok(await page.until(`__fake.logs.filter((l) => l === "RootlistAPI.getContents").length > ${reads}`, 3000), 'a newer read overtakes it');
      const libReads = await page.run('__fake.logs.filter((l) => l.startsWith("LibraryAPI.getContents")).length');
      await page.run('__fake.answer()');
      assert.ok(await page.until(`__fake.logs.filter((l) => l.startsWith("LibraryAPI.getContents")).length > ${libReads}`, 3000), 'the overtaken reload asks again');
      await page.run(oneFrame);
      assert.ok(await page.run(`${rows} > 3`), 'the list stays');
      await page.run(`__fake.addRootPlaylist('late1', 'Late Mix'); __fake.emitLibEvent('update')`);
      assert.ok(await page.until('document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:late1"]\')', 4000), 'and still follows the account');
    }),
    it('an empty playlist answer keeps the stand-in list, and deleting the last playlist still empties it', 'empty-library', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      assert.ok(await page.until(homeRead, 10000), 'the home page has finished its own library read');
      const reads = '__fake.logs.filter((l) => l.startsWith("LibraryAPI.getContents")).length';
      const before = await page.run(reads);
      await page.run(`__fake.rootsEmpty = true; __fake.emitLibEvent('update')`);
      assert.ok(await page.until(`${reads} > ${before}`, 3000), 'the library is read again');
      await settle(page, 100);
      assert.ok(await page.run(`${rows} > 3`), 'the list stays');
      await page.run(`__fake.rootsEmpty = false; __fake.keepOnlyRootPlaylist('pl1'); __fake.emitLibEvent('update')`);
      assert.ok(await page.until(`${rows} === 1`, 3000), 'one playlist left');
      await page.run(`__fake.rootsEmpty = true; __fake.emitLibEvent('update')`);
      assert.ok(await page.until(`${rows} === 0`, 3000), 'and then none');
    }),
    it('a failed playlist read keeps the stand-in list', 'empty-library', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.rootFail = 1; __fake.emitLibEvent('update')`);
      assert.ok(await page.until('__fake.logs.includes("RootlistAPI.fail")', 3000), 'the read fails');
      await page.run(oneFrame);
      assert.ok(await page.run(`${rows} > 3`), 'the list stays');
    }),
    it('someone else with the same display name does not count as the owner', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.addRootPlaylist('twin1', 'Twin Mix', { isOwnedBySelf: undefined, owner: { displayName: 'Alex Test', username: 'another_alex' } }); __fake.addRootPlaylist('twin2', 'Nameless Twin', { isOwnedBySelf: undefined, owner: { displayName: 'Alex Test' } })`);
      const reads = await page.run('__fake.logs.filter((l) => l === "RootlistAPI.getContents").length');
      await page.run(`__fake.setPath('/playlist/twin1')`);
      assert.ok(await page.until(`__fake.logs.filter((l) => l === "RootlistAPI.getContents").length > ${reads}`, 3000));
      await page.run(oneFrame);
      assert.equal(await page.run('!!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:twin1"]\')'), false);
      const reads2 = await page.run('__fake.logs.filter((l) => l === "RootlistAPI.getContents").length');
      await page.run(`__fake.setPath('/playlist/twin2')`);
      assert.ok(await page.until(`__fake.logs.filter((l) => l === "RootlistAPI.getContents").length > ${reads2}`, 3000));
      await page.run(oneFrame);
      assert.equal(await page.run('!!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:twin2"]\')'), false, 'nor does one without an account id');
    }),
    it('an older rootlist answer cannot bring a deleted playlist back', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.holdRoots = 1; __fake.createPlaylist('new1', 'Fresh Mix', { event: false, inLibrary: false })`);
      assert.ok(await page.until('__fake.waiting() > 0', 2000), 'the route rootlist answer is held');
      await page.run(`__fake.deletePlaylist('new1', { event: false, navigate: false }); __fake.emitRootEvent('update')`);
      assert.ok(await page.until('__fake.logs.filter((l) => l === "RootlistAPI.getContents").length >= 2', 2000), 'the newer rootlist answer runs');
      await page.run(oneFrame);
      const back = await page.run(`(async () => { __fake.answer(); for (let i = 0; i < 10; i++) await Promise.resolve(); return !!document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:new1"]'); })()`);
      assert.equal(back, false, 'the older answer changes nothing');
    }),
    it('an unknown route answer only adds while that route is still open', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.holdRoots = 1; __fake.createPlaylist('new1', 'Fresh Mix', { event: false, inLibrary: false })`);
      assert.ok(await page.until('__fake.waiting() > 0', 2000), 'the route rootlist answer is held');
      await page.run(`__fake.setPath('/playlist/pl1')`);
      const back = await page.run(`(async () => { __fake.answer(); for (let i = 0; i < 10; i++) await Promise.resolve(); return !!document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:new1"]'); })()`);
      assert.equal(back, false, 'a playlist the route left is not added');
    }),
    it('a failed newer rootlist read still lets the next route recover the playlist', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.holdRoots = 1; __fake.createPlaylist('new1', 'Fresh Mix', { event: false, inLibrary: false })`);
      assert.ok(await page.until('__fake.waiting() > 0', 2000), 'the route rootlist answer is held');
      await page.run(`__fake.rootFail = 1; __fake.emitRootEvent('update')`);
      assert.ok(await page.until('__fake.logs.includes("RootlistAPI.fail")', 2000), 'the newer read fails');
      const back = await page.run(`(async () => { __fake.answer(); for (let i = 0; i < 10; i++) await Promise.resolve(); return !!document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:new1"]'); })()`);
      assert.equal(back, false, 'the older answer is discarded');
      await page.run(`__fake.setPath('/')`);
      await page.run(`__fake.setPath('/playlist/new1')`);
      assert.ok(await page.until('document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:new1"]\')', 3000), 'the next route recovers it');
    }),
    it('the route shortcut adds only owned playlists; followed ones still come through LibraryAPI', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.addRootPlaylist('mine2', 'Mine', { isOwnedBySelf: undefined, owner: { uri: 'spotify:user:alex_test' } })`);
      await page.run(`__fake.setPath('/playlist/mine2')`);
      assert.ok(await page.until('document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:mine2"]\')', 3000), 'an owned playlist is added');
      await page.run(`__fake.addRootPlaylist('unknown1', 'Unknown', { isOwnedBySelf: undefined, owner: {} })`);
      const reads = await page.run('__fake.logs.filter((l) => l === "RootlistAPI.getContents").length');
      await page.run(`__fake.setPath('/playlist/unknown1')`);
      assert.ok(await page.until(`__fake.logs.filter((l) => l === "RootlistAPI.getContents").length > ${reads}`, 2000), 'the rootlist is read for the route');
      await page.run(oneFrame);
      assert.equal(await page.run('!!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:unknown1"]\')'), false, 'unknown ownership is not added');
      await page.run(`__fake.addRootPlaylist('follow1', 'Followed Mix', { isOwnedBySelf: false, owner: { name: 'Someone Else' } })`);
      const reads2 = await page.run('__fake.logs.filter((l) => l === "RootlistAPI.getContents").length');
      await page.run(`__fake.setPath('/playlist/follow1')`);
      assert.ok(await page.until(`__fake.logs.filter((l) => l === "RootlistAPI.getContents").length > ${reads2}`, 2000), 'the rootlist is read again');
      await page.run(oneFrame);
      assert.equal(await page.run('!!document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:follow1"]\')'), false, 'a followed playlist is not added by the route shortcut');
      await page.run(`__fake.addLibraryPlaylist('follow1', 'Followed Mix', { isOwnedBySelf: false, owner: { name: 'Someone Else' } })`);
      assert.ok(await page.until('document.querySelector(\'#tess-timeline .tt-item[data-uri="spotify:playlist:follow1"]\')', 3000), 'LibraryAPI still brings a followed playlist in');
    }),
    it('ordinary playlist song rows with an Add to playlist button are never marked for the add-songs layout', 'normal', async (page) => {
      await page.run(`__fake.setPath('/playlist/pl1')`);
      assert.ok(await page.until('document.querySelector(\'[data-testid="playlist-page"] .main-trackList-trackListRow .main-trackList-rowAddToPlaylistButton\')'));
      await wait(300);
      assert.equal(await page.run('document.querySelectorAll("[data-tess-add-row]").length'), 0);
    }),
    it('normal playlist and album headers keep the styles they had before the empty-cover rules', 'normal', async (page) => {
      const styles = `(() => {
        const page = document.querySelector('[data-testid="playlist-page"], [data-testid="album-page"]');
        const hdr = page.querySelector('.main-entityHeader-container');
        const imgWrap = page.querySelector('.main-entityHeader-imageContainer');
        const title = page.querySelector('.main-entityHeader-container h1');
        const hs = getComputedStyle(hdr), is = getComputedStyle(imgWrap), ts = getComputedStyle(title);
        return { minHeight: hdr.computedStyleMap().get('min-height')?.toString(), bg: hs.backgroundColor, imgBg: is.backgroundImage, imgShadow: is.boxShadow, titleSize: ts.fontSize, titleWeight: ts.fontWeight, marked: hdr.hasAttribute('data-tess-empty-cover') };
      })()`;
      await page.run(`__fake.setPath('/playlist/pl1')`);
      assert.ok(await page.until('document.querySelector(\'[data-testid="playlist-page"] .main-entityHeader-container\')'));
      const playlist = await page.run(styles);
      const own = { minHeight: '0px', bg: 'rgba(0, 0, 0, 0)', imgBg: 'none', imgShadow: 'rgba(0, 0, 0, 0.7) 0px 30px 54px -18px, rgba(0, 0, 0, 0.25) 0px 4px 12px 0px', titleSize: '40.96px', titleWeight: '700', marked: false };
      assert.deepEqual(playlist, own);
      await page.run(`__fake.setPath('/album/alb1')`);
      assert.ok(await page.until('document.querySelector(\'[data-testid="album-page"] .main-entityHeader-container\')'));
      const album = await page.run(styles);
      assert.deepEqual(album, own);
    }),

    // #279: every change updates Tess on Spotify's own event, in the next drawn frame, without rebuilding rows;
    // measured at normal and 4x slowed CPU. A slow backup only catches a missed event.
    it('library: playlist made, renamed, given a cover, pinned, unpinned, moved and deleted update the sidebar in the next frame at normal and 4x CPU', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      const rowSel = (id) => `document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:${id}"]')`;
      const groupOfRow = (id) => `(() => { const row = ${rowSel(id)}; if (!row) return null; let p = row.previousElementSibling; while (p && !p.classList.contains('tt-group')) p = p.previousElementSibling; return p ? p.textContent : null; })()`;
      for (const rate of [1, 4]) {
        const id = `live${rate}`;
        const name = `Live Mix ${rate}`;
        const made = await atRate(page, rate, `__fake.addRootPlaylist('${id}', '${name}'); __fake.emitRootEvent('operation_complete', { operation: 'add', items: [{ ...__fake.findRootItem('${id}') }] })`, `${rowSel(id)}?.querySelector('b')?.textContent === '${name}'`);
        expectNextFrame(made, `playlist made @${rate}x`);
        assert.equal(await page.run(`__tess.debug.libItems().some(i => i.uri === 'spotify:playlist:${id}')`), true, 'made playlist joins the library');
        await page.run(`window.__liveRow${rate} = ${rowSel(id)}; window.__liveRow${rate}.scrollIntoView({block:'center'})`);
        const pos = await page.run(`(() => { const b = ${rowSel(id)}.getBoundingClientRect(); return { x: b.left + 20, y: b.top + b.height / 2 }; })()`);
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x, y: pos.y });
        await settle(page, 80);
        assert.equal(await page.run(`${rowSel(id)}.matches(':hover')`), true, 'the new row is hovered');
        const renamed = await atRate(page, rate, `__fake.renamePlaylist('${id}', '${name} Renamed', { event: 'root' })`, `${rowSel(id)}?.querySelector('b')?.textContent === '${name} Renamed'`);
        expectNextFrame(renamed, `playlist renamed @${rate}x`);
        const afterRename = await page.run(`({ same: ${rowSel(id)} === window.__liveRow${rate}, hover: ${rowSel(id)}.matches(':hover') })`);
        assert.equal(afterRename.same, true, 'rename keeps the row node');
        assert.equal(afterRename.hover, true, 'rename keeps hover on the row');
        const coverUrl = `location.origin + '/art/newcover${rate}.svg'`;
        const cover = await atRate(page, rate, `__fake.setPlaylistCover('${id}', ${coverUrl}, { event: 'root' })`, `(${rowSel(id)}?.querySelector('.tt-art')?.style.backgroundImage || '').includes('/art/newcover${rate}.svg')`);
        expectNextFrame(cover, `new cover @${rate}x`);
        const afterCover = await page.run(`({ same: ${rowSel(id)} === window.__liveRow${rate}, hover: ${rowSel(id)}.matches(':hover') })`);
        assert.equal(afterCover.same, true, 'cover change keeps the row node');
        assert.equal(afterCover.hover, true, 'cover change keeps hover on the row');
        const position = `(() => {
          const row = ${rowSel(id)}, box = row.getBoundingClientRect();
          return [${groupOfRow(id)}, box.x, box.y, row.matches(':hover'), row === window.__liveRow${rate}];
        })()`;
        const beforePin = await page.run(position);
        assert.notEqual(beforePin[0], 'Pinned');
        const pinned = await atRate(page, rate, `__fake.pin('spotify:playlist:${id}', true)`,
          `__tess.debug.libItems().find(i => i.uri === 'spotify:playlist:${id}')?.pinned === true`);
        expectNextFrame(pinned, `pin saved @${rate}x`);
        await page.run(oneFrame);
        assert.deepEqual(await page.run(position), beforePin, 'the pinned row stays under the pointer');
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 650, y: 120 });
        const moved = await atRate(page, rate, '', `${groupOfRow(id)} === 'Pinned' && ${rowSel(id)} === window.__liveRow${rate}`);
        expectNextFrame(moved, `row joins Pinned on pointer leave @${rate}x`);
        const unpinned = await atRate(page, rate, `__fake.pin('spotify:playlist:${id}', false)`, `(${groupOfRow(id)} !== null && ${groupOfRow(id)} !== 'Pinned')`);
        expectNextFrame(unpinned, `unpinned @${rate}x`);
        assert.equal(await page.run(`__tess.debug.libItems().find(i => i.uri === 'spotify:playlist:${id}')?.pinned`), false, 'unpinned state kept');
        const folderId = `f${rate}`;
        const movedIn = await atRate(page, rate, `__fake.addRootFolder('${folderId}', ['Nested ${rate}']); __fake.movePlaylist('${id}', '${folderId}')`, `__tess.debug.libItems().find(i => i.uri === 'spotify:playlist:${id}')?.folder === 'spotify:folder:${folderId}'`);
        expectNextFrame(movedIn, `moved into a folder @${rate}x`);
        const movedOut = await atRate(page, rate, `__fake.movePlaylist('${id}', null)`, `__tess.debug.libItems().find(i => i.uri === 'spotify:playlist:${id}')?.folder === null`);
        expectNextFrame(movedOut, `moved out of the folder @${rate}x`);
        const deleted = await atRate(page, rate, `__fake.deletePlaylist('${id}', { event: false, navigate: false }); __fake.emitLibEvent('update', { list: 'playlists' })`, `!${rowSel(id)}`);
        expectNextFrame(deleted, `deleted @${rate}x`);
        assert.equal(await page.run(`__tess.debug.libItems().some(i => i.uri === 'spotify:playlist:${id}')`), false, 'deleted playlist stays gone');
      }
      await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }),

    it('library: saved albums, podcasts and followed artists appear and leave, and liked updates, in the next frame at normal and 4x CPU', 'normal', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      for (const rate of [1, 4]) {
        const albumUri = `spotify:album:freshA${rate}`;
        const album = await atRate(page, rate, `__fake.saveItem({ uri: '${albumUri}', name: 'Fresh Album ${rate}', type: 'album', artists: [{ name: 'New Artist' }], images: [{ url: location.origin + '/art/alb1.svg' }] }, 'albums')`, `document.querySelector('#tess-timeline .tt-item[data-uri="${albumUri}"] b')?.textContent === 'Fresh Album ${rate}'`);
        expectNextFrame(album, `album saved @${rate}x`);
        const albumGone = await atRate(page, rate, `__fake.removeItem('${albumUri}', 'albums')`, `!document.querySelector('#tess-timeline .tt-item[data-uri="${albumUri}"]')`);
        expectNextFrame(albumGone, `album removed @${rate}x`);
        const artistUri = `spotify:artist:freshR${rate}`;
        const artist = await atRate(page, rate, `__fake.saveItem({ uri: '${artistUri}', name: 'Fresh Artist ${rate}', type: 'artist', images: [{ url: location.origin + '/art/artist1.svg' }] }, 'artists')`, `document.querySelector('#tess-timeline .tt-item[data-uri="${artistUri}"] b')?.textContent === 'Fresh Artist ${rate}'`);
        expectNextFrame(artist, `artist followed @${rate}x`);
        const artistGone = await atRate(page, rate, `__fake.removeItem('${artistUri}', 'artists')`, `!document.querySelector('#tess-timeline .tt-item[data-uri="${artistUri}"]')`);
        expectNextFrame(artistGone, `artist unfollowed @${rate}x`);
        const showUri = `spotify:show:freshS${rate}`;
        const show = await atRate(page, rate, `__fake.saveItem({ uri: '${showUri}', name: 'Fresh Podcast ${rate}', type: 'show', owner: { name: 'Pod Co' }, images: [{ url: location.origin + '/art/sh1.svg' }] }, 'podcasts')`, `document.querySelector('#tess-timeline .tt-item[data-uri="${showUri}"] b')?.textContent === 'Fresh Podcast ${rate}'`);
        expectNextFrame(show, `podcast saved @${rate}x`);
        const showGone = await atRate(page, rate, `__fake.removeItem('${showUri}', 'podcasts')`, `!document.querySelector('#tess-timeline .tt-item[data-uri="${showUri}"]')`);
        expectNextFrame(showGone, `podcast removed @${rate}x`);
        const likedOn = await atRate(page, rate, `__fake.setLiked(true)`, `document.querySelector('#tess-bar .tb-heart')?.classList.contains('active')`);
        expectNextFrame(likedOn, `liked on @${rate}x`);
        const likedOff = await atRate(page, rate, `__fake.setLiked(false)`, `!document.querySelector('#tess-bar .tb-heart')?.classList.contains('active')`);
        expectNextFrame(likedOff, `liked off @${rate}x`);
      }
      await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }),

    it('playlist page: songs added, removed and reordered update the DNA and cover wall in the next frame at normal and 4x CPU', 'normal', async (page) => {
      await page.run(`__fake.setPath('/playlist/pl1')`);
      assert.ok(await page.until(`document.getElementById('tess-shelf') && document.querySelector('.sh-stage')`, 5000));
      await page.run(`window.__dna = document.getElementById('tess-shelf'); window.__wall = document.querySelector('.sh-stage')`);
      const sameNodes = `document.getElementById('tess-shelf') === window.__dna && document.querySelector('.sh-stage') === window.__wall`;
      for (const rate of [1, 4]) {
        const added = await atRate(page, rate, `__fake.playlistAdd('pl1', ${track4})`, `String(window.__tessPlaylist?.debug.shelf()?.songs) === '4'`);
        expectNextFrame(added, `song added @${rate}x`);
        assert.equal(await page.run(sameNodes), true, 'DNA and wall nodes are updated in place on add');
        const removed = await atRate(page, rate, `__fake.playlistRemove('pl1', 'spotify:track:t4')`, `String(window.__tessPlaylist?.debug.shelf()?.songs) === '3'`);
        expectNextFrame(removed, `song removed @${rate}x`);
        assert.equal(await page.run(sameNodes), true, 'DNA and wall nodes are updated in place on remove');
      }
      const firstSong = '__tessPlaylist.debug.shelf()?.first';
      const reordered = await atRate(page, 1, `__fake.playlistReorder('pl1', 0, 2)`, `${firstSong} === 'spotify:track:t2'`);
      expectNextFrame(reordered, 'playlist reordered');
      assert.equal(await page.run(sameNodes), true, 'reorder keeps the same DNA and wall nodes');
      const reorderedBack = await atRate(page, 4, `__fake.playlistReorder('pl1', 2, 0)`, `${firstSong} === 'spotify:track:t1'`);
      expectNextFrame(reorderedBack, 'playlist reordered back at 4x CPU');
      assert.equal(await page.run(sameNodes), true, 'reorder back keeps the same DNA and wall nodes');
      await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }),

    it("the Dial opens a card's page without the row number Spotify puts on its id", 'normal', async (page) => {
      assert.ok(await page.until('document.querySelector("#tess-dial .td-open") && document.querySelector("[id^=card-title-spotify]")', 5000));
      await settle(page, 600);
      const paths = [];
      for (let i = 0; i < 14; i++) {
        await page.run(`document.querySelector('#tess-dial .td-open').click()`);
        paths.push(await page.run('Spicetify.Platform.History.location.pathname'));
        await page.run(`__fake.setPath('/')`);
        assert.ok(await page.until('document.querySelector("#tess-dial .td-open")?.checkVisibility()', 4000));
        await page.run(`document.getElementById('tess-dial').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
        await wait(120);
      }
      assert.ok(paths.some((p) => /\/(jump1|alb1|daily1|daily2|rec1)\b/.test(p)), 'a card from Home was opened: ' + paths);
      assert.deepEqual(paths.filter((p) => /-\d+$/.test(p)), [], 'no row number in any address');
    }),

    it('playlist run: pointing along a short playlist moves nothing and leaves no gap', 'normal', async (page) => {
      await page.run(`__fake.setPath('/playlist/pl1')`);
      assert.ok(await page.until(shelfDrawn, 5000));
      // which columns of the drawing hold a song, along its foot
      const painted = `(() => { const c = document.querySelector('#tess-shelf canvas'), d = c.getContext('2d').getImageData(0, c.height - 6, c.width, 1).data;
        let out = ''; for (let x = 0; x < c.width; x += 2) out += d[x * 4 + 3] ? '1' : '0'; return out; })()`;
      const rest = await page.run(painted);
      assert.ok(rest.split('0').join('').length > rest.length * 0.95, 'the songs fill the whole width');
      const box = await page.run('(() => { const r = document.querySelector("#tess-shelf .sh-stage").getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()');
      for (const at of [0.1, 0.55, 0.9]) {
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box[0] + box[2] * at, y: box[1] + box[3] - 8 });
        await wait(400);
        const over = await page.run(painted);
        assert.ok([...over].filter((v, i) => v !== rest[i]).length <= 3, `nothing moves with the pointer at ${at}`);
      }
      assert.equal(await page.run('document.querySelectorAll("#tess-shelf .sh-stage img").length'), 0, 'no cover pops up over the songs');
    }),

    it('playlist run: drag through it and let go to play; dragged away, nothing plays', 'normal', async (page) => {
      await page.run(`__fake.setPath('/playlist/pl1')`);
      assert.ok(await page.until('window.__tessPlaylist?.debug.shelf()?.mode === "run"', 5000));
      await page.run(`window.__played = []; Spicetify.Platform.PlayerAPI.play = async (...a) => { __played.push(a[2].skipTo.uri); }`);
      await wait(300);
      const box = await page.run('(() => { const r = document.querySelector("#tess-shelf .sh-stage").getBoundingClientRect(); return [r.left, r.top + r.height / 2, r.width]; })()');
      const mouse = (type, share, y = box[1]) => page.send('Input.dispatchMouseEvent', { type, x: box[0] + box[2] * share, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
      // 214, 240 and 300 seconds
      await mouse('mousePressed', 0.1);
      await mouse('mouseMoved', 0.45);
      assert.ok(await page.until('document.querySelector("#tess-shelf .sh-say").textContent.startsWith("Paper Planes")'), 'it says what is under the drag');
      assert.deepEqual(await page.run('__played'), [], 'nothing plays until you let go');
      await mouse('mouseMoved', 0.9);
      await mouse('mouseReleased', 0.9);
      assert.ok(await page.until('__played.length === 1'));
      assert.deepEqual(await page.run('__played'), ['spotify:track:t3']);
      await mouse('mousePressed', 0.1);
      await mouse('mouseMoved', 0.1, box[1] + 300);
      await mouse('mouseReleased', 0.1, box[1] + 300);
      await wait(200);
      assert.equal(await page.run('__played.length'), 1, 'let go far away: nothing');
      // the artist with two songs is named under it, and plays from their first
      assert.equal(await page.run('document.querySelector("#tess-shelf .sh-cast button").textContent'), 'The Testers2');
      await page.run('document.querySelector("#tess-shelf .sh-cast button").click()');
      assert.ok(await page.until('__played.at(-1) === "spotify:track:t1"'));
    }),

    it('library: what Spotify remembers fills the panel, without minutes, and erasing hides it', 'spotify-stats', async (page) => {
      const spot = 'document.querySelector("#tess-timeline .tw-spot")';
      assert.ok(await page.until(`${spot} && !${spot}.hidden && ${spot}.textContent.includes('Top Song 1') && ${spot}.textContent.includes('Favourite 1')`, 6000), 'the top lists show');
      assert.ok(await page.run(`!!${spot}.querySelector('.tw-recent .tw-song')`), 'and what was played lately');
      assert.doesNotMatch(await page.run(`${spot}.textContent`), /\d+\s*(min|hr|sec)/, 'no minutes Spotify never gave');
      assert.equal(await page.run(`__fake.logs.some((l) => l.includes('api.spotify.com/v1/me/'))`), false, 'the public Web API is not used');
      await page.run(`__tessListening.store.erase()`);
      assert.ok(await page.until(`${spot}.hidden`, 3000), 'erasing the record takes it away');
    }),

    it('library: without the top-list query, recent artists and On Repeat fill in, named for what they are', 'spotify-fallback', async (page) => {
      const spot = 'document.querySelector("#tess-timeline .tw-spot")';
      assert.ok(await page.until(`${spot}?.querySelector('.tw-artists h3').textContent === 'Artists played lately' && ${spot}.querySelector('.tw-top h3').textContent === 'On Repeat'`, 6000));
      assert.ok(await page.run(`${spot}.textContent.includes('Lately 1') && !!${spot}.querySelector('.tw-top .tw-song')`));
      assert.doesNotMatch(await page.run(`${spot}.textContent`), /four weeks/);
    }),

    it('library: what refuses with "too many requests" is asked once and then left alone', 'spotify-limited', async (page) => {
      const asked = `[__fake.logs.filter((l) => l.startsWith('GraphQL.Request userTopContent')).length, __fake.logs.filter((l) => l.includes('artist_limit=10')).length]`;
      assert.ok(await page.until(`${asked}.join() === '1,1'`, 6000), 'each is asked');
      await page.run(`(() => { const now = Date.now; Date.now = () => now() + 86400000; })()`); // a day later
      await page.run(`__tessListening.store.note({ uri: 'spotify:track:a', at: __tessListening.store.week().start + 500, ms: 60000 })`);
      await page.run(`__tessListening.store.erase()`);
      await wait(800);
      assert.equal((await page.run(asked)).join(), '1,1');
      assert.equal(await page.run('document.querySelector("#tess-timeline .tw-artists").hidden && document.querySelector("#tess-timeline .tw-top").hidden'), true);
    }),

    it('library: an opened day starts right under its record, not halfway down an empty panel', 'normal', async (page) => {
      assert.ok(await page.until('window.__tessListening && document.querySelector(".tw-line span")?.textContent.includes("Play a song")'));
      await page.run(`__tessListening.store.note({uri:'spotify:track:a', context:'spotify:playlist:pl1', name:'One', at:__tessListening.store.week().start + 500, ms:120000})`);
      assert.ok(await page.until(`!document.querySelector('.tw-turn').disabled`));
      await page.run(`document.querySelector('.tw-turn').click()`);
      assert.ok(await page.until(`document.querySelector('.tw-tracks .tt-item')`, 3000));
      const gap = await page.run(`document.querySelector('.tw-detail').getBoundingClientRect().top - document.querySelector('.tw-turn').getBoundingClientRect().bottom`);
      assert.ok(gap < 48, `the day is ${Math.round(gap)} points under the record`);
    }),

    it('playlist page: an older contents answer cannot overwrite a newer one', 'normal', async (page) => {
      await page.run(`__fake.setPath('/playlist/pl1')`);
      assert.ok(await page.until(`document.getElementById('tess-shelf') && document.querySelector('.sh-stage')`, 5000));
      await page.run(`__fake.holdPlaylist = 1; __fake.playlistAdd('pl1', ${track4})`);
      assert.ok(await page.until('__fake.waiting() > 0', 2000), 'the older answer is held');
      await page.run(`__fake.playlistRemove('pl1', 'spotify:track:t4')`);
      assert.ok(await page.until(`String(window.__tessPlaylist?.debug.shelf()?.songs) === '3'`, 2500), 'the newer answer shows');
      const after = await page.run(`(async () => { __fake.answer(); for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise(r => requestAnimationFrame(r)); return String(window.__tessPlaylist?.debug.shelf()?.songs); })()`);
      assert.ok(after === '3', 'the older answer changes nothing');
    }),

    it('queue and player: remote queue, song, pause, resume, seek, shuffle, repeat and volume changes update in the next frame at normal and 4x CPU', 'normal', async (page) => {
      await openPlayer(page);
      await page.run(`document.querySelector('#tess-np .tn-q').click()`);
      assert.ok(await page.until(`document.querySelectorAll('#tess-np .tn-card[data-when=coming]').length === 2`, 2000));
      await page.run(`window.__qrow = document.querySelector('#tess-np .tn-card[data-when=coming]')`);
      const q = (uri, title) => `{ contextTrack: { uri: 'spotify:track:${uri}', uid: '${uri}', metadata: { title: '${title}', artist_name: 'Queue Artist', image_url: location.origin + '/art/2.svg' } } }`;
      const queue1 = await atRate(page, 1, `__fake.setQueue([${q('q1', 'Queued Song')}, ${q('q3', 'Added Later')}])`, `document.querySelectorAll('#tess-np .tn-card[data-when=coming]').length === 2 && document.getElementById('tess-np').textContent.includes('Added Later')`);
      expectNextFrame(queue1, 'queue changed');
      assert.equal(await page.run(`document.querySelector('#tess-np .tn-card[data-when=coming]') === window.__qrow`), true, 'an unchanged queue row is kept');
      const queue4 = await atRate(page, 4, `__fake.setQueue([${q('q1', 'Queued Song')}, ${q('q4', 'Later Still')}])`, `document.querySelectorAll('#tess-np .tn-card[data-when=coming]').length === 2 && document.getElementById('tess-np').textContent.includes('Later Still')`);
      expectNextFrame(queue4, 'queue changed at 4x CPU');
      assert.equal(await page.run(`document.querySelector('#tess-np .tn-card[data-when=coming]') === window.__qrow`), true, 'an unchanged queue row is kept at 4x CPU');
      const song1 = await atRate(page, 1, `__fake.remoteState({ item: __fake.tracks.t2 })`, `document.querySelector('#tess-bar .tb-title span')?.textContent === 'Paper Planes'`);
      expectNextFrame(song1, 'song changed on another device');
      const song4 = await atRate(page, 4, `__fake.remoteState({ item: __fake.tracks.t3 })`, `document.querySelector('#tess-bar .tb-title span')?.textContent === 'Long Song'`);
      expectNextFrame(song4, 'song changed on another device at 4x CPU');
      for (const rate of [1, 4]) {
        const paused = await atRate(page, rate, `__fake.remoteState({ paused: true })`, `document.getElementById('tess-np').classList.contains('paused')`);
        expectNextFrame(paused, `paused on another device @${rate}x`);
        const resumed = await atRate(page, rate, `__fake.remoteState({ paused: false })`, `!document.getElementById('tess-np').classList.contains('paused')`);
        expectNextFrame(resumed, `resumed on another device @${rate}x`);
      }
      const seek1 = await atRate(page, 1, `__fake.remoteState({ position: 120000 })`, `document.querySelector('#tess-np .tn-cur')?.textContent === '2:00'`);
      expectNextFrame(seek1, 'seeked on another device');
      const seek4 = await atRate(page, 4, `__fake.remoteState({ position: 60000 })`, `document.querySelector('#tess-np .tn-cur')?.textContent === '1:00'`);
      expectNextFrame(seek4, 'seeked on another device at 4x CPU');
      const shuffle1 = await atRate(page, 1, `__fake.remoteState({ shuffle: true })`, `document.querySelector('#tess-bar .tb-shuffle')?.classList.contains('active')`);
      expectNextFrame(shuffle1, 'shuffle on');
      const shuffle4 = await atRate(page, 4, `__fake.remoteState({ shuffle: false })`, `!document.querySelector('#tess-bar .tb-shuffle')?.classList.contains('active')`);
      expectNextFrame(shuffle4, 'shuffle off at 4x CPU');
      const repeat1 = await atRate(page, 1, `__fake.remoteState({ repeat: 2 })`, `document.querySelector('#tess-bar .tb-repeat')?.classList.contains('active') && document.querySelector('#tess-bar .tb-repeat')?.classList.contains('one')`);
      expectNextFrame(repeat1, 'repeat on');
      const repeat4 = await atRate(page, 4, `__fake.remoteState({ repeat: 0 })`, `!document.querySelector('#tess-bar .tb-repeat')?.classList.contains('active')`);
      expectNextFrame(repeat4, 'repeat off at 4x CPU');
      const vol1 = await atRate(page, 1, `__fake.remoteState({ volume: 0.4 })`, `Math.abs(parseFloat(document.querySelector('#tess-bar .tb-vol input').value) - 0.4) < 0.01`);
      expectNextFrame(vol1, 'volume changed');
      const vol4 = await atRate(page, 4, `__fake.remoteState({ volume: 0.35 })`, `Math.abs(parseFloat(document.querySelector('#tess-bar .tb-vol input').value) - 0.35) < 0.01`);
      expectNextFrame(vol4, 'volume changed at 4x CPU');
      await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }),

    it('hidden window: library, playlist, player and queue events while hidden do no work, then catch up when shown', 'normal', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.setPath('/playlist/pl1')`);
      assert.ok(await page.until(`document.getElementById('tess-shelf') && document.querySelector('.sh-stage')`, 5000));
      await openPlayer(page);
      await page.run(`document.querySelector('#tess-np .tn-q').click()`);
      assert.ok(await page.until(`document.querySelectorAll('#tess-np .tn-card[data-when=coming]').length === 2`, 2000));
      const before = await page.run(`(() => {
        const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
        window.__hiddenDesc = desc;
        let hidden = true;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
        window.__setHidden = (v) => { hidden = v; document.dispatchEvent(new Event('visibilitychange')); };
        document.dispatchEvent(new Event('visibilitychange'));
        __fake.logs.length = 0;
        return {
          row: document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:pl1"] b').textContent,
          dna: String(window.__tessPlaylist?.debug.shelf()?.songs),
          title: document.querySelector('#tess-bar .tb-title span').textContent,
          paused: document.getElementById('tess-np').classList.contains('paused'),
          shuffle: document.querySelector('#tess-bar .tb-shuffle').classList.contains('active'),
          queue: [...document.querySelectorAll('#tess-np .tn-card[data-when=coming]')].map((n) => n.textContent).join('|'),
        };
      })()`);
      await page.run(`(() => {
        __fake.renamePlaylist('pl1', 'Hidden Rename', { event: 'root' });
        __fake.playlistAdd('pl1', ${track4});
        __fake.remoteState({ item: __fake.tracks.t2, paused: true, shuffle: true, volume: 0.3 });
        __fake.setQueue([{ contextTrack: { uri: 'spotify:track:hq', uid: 'hq', metadata: { title: 'Hidden Queue Song', artist_name: 'Queue Artist', image_url: location.origin + '/art/2.svg' } } }]);
      })()`);
      await wait(350);
      const whileHidden = await page.run(`({
        row: document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:pl1"] b').textContent,
        dna: String(window.__tessPlaylist?.debug.shelf()?.songs),
        title: document.querySelector('#tess-bar .tb-title span').textContent,
        paused: document.getElementById('tess-np').classList.contains('paused'),
        shuffle: document.querySelector('#tess-bar .tb-shuffle').classList.contains('active'),
        queue: [...document.querySelectorAll('#tess-np .tn-card[data-when=coming]')].map((n) => n.textContent).join('|'),
        reads: __fake.logs.filter(l => l.startsWith('LibraryAPI.getContents') || l === 'RootlistAPI.getContents' || l.startsWith('PlaylistAPI.getContents')).length,
      })`);
      assert.equal(whileHidden.row, before.row, 'a hidden library change waits');
      assert.equal(whileHidden.dna, before.dna, 'a hidden playlist change waits');
      assert.equal(whileHidden.title, before.title, 'a hidden song change waits');
      assert.equal(whileHidden.paused, before.paused, 'a hidden pause waits');
      assert.equal(whileHidden.shuffle, before.shuffle, 'a hidden player state change waits');
      assert.equal(whileHidden.queue, before.queue, 'a hidden queue change waits');
      assert.equal(whileHidden.reads, 0, 'no Spotify reads while hidden');
      const shown = await page.run(`(async () => {
        const t0 = performance.now();
        __setHidden(false);
        let ok = false, frames = 0;
        while (frames < 15) {
          await new Promise((r) => requestAnimationFrame(r));
          frames++;
          ok = document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:pl1"] b')?.textContent === 'Hidden Rename'
            && String(window.__tessPlaylist?.debug.shelf()?.songs) === '4'
            && document.querySelector('#tess-bar .tb-title span')?.textContent === 'Paper Planes'
            && document.getElementById('tess-np').classList.contains('paused')
            && document.querySelector('#tess-bar .tb-shuffle')?.classList.contains('active')
            && Math.abs(parseFloat(document.querySelector('#tess-bar .tb-vol input').value) - 0.3) < 0.01
            && document.getElementById('tess-np').textContent.includes('Hidden Queue Song');
          if (ok) break;
        }
        const d = window.__hiddenDesc;
        if (d) Object.defineProperty(document, 'hidden', d); else delete document.hidden;
        return { ok, frames, ms: performance.now() - t0 };
      })()`);
      expectNextFrame(shown, 'catch up when shown', 3);
    }),

    it('network back: online resyncs the sidebar, playlist page, player and queue', 'normal', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.setPath('/playlist/pl1')`);
      assert.ok(await page.until(`document.getElementById('tess-shelf') && document.querySelector('.sh-stage')`, 5000));
      await openPlayer(page);
      await page.run(`document.querySelector('#tess-np .tn-q').click()`);
      assert.ok(await page.until(`document.querySelectorAll('#tess-np .tn-card[data-when=coming]').length === 2`, 2000));
      const shown = await page.run(`(async () => {
        __fake.renamePlaylist('pl1', 'Online Rename', { event: 'none' });
        __fake.playlistAddSilent('pl1', ${track4});
        __fake.state.shuffle = true;
        Spicetify.Platform.PlaybackAPI._volume = 0.25;
        __fake.setQueue([{ contextTrack: { uri: 'spotify:track:oq', uid: 'oq', metadata: { title: 'Online Queued', artist_name: 'Queue Artist', image_url: location.origin + '/art/2.svg' } } }], false);
        const t0 = performance.now();
        window.dispatchEvent(new Event('online'));
        let ok = false, frames = 0;
        while (frames < 15) {
          await new Promise((r) => requestAnimationFrame(r));
          frames++;
          ok = document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:pl1"] b')?.textContent === 'Online Rename'
            && String(window.__tessPlaylist?.debug.shelf()?.songs) === '4'
            && Math.abs(parseFloat(document.querySelector('#tess-bar .tb-vol input').value) - 0.25) < 0.01
            && document.querySelector('#tess-bar .tb-shuffle')?.classList.contains('active')
            && document.getElementById('tess-np').textContent.includes('Online Queued');
          if (ok) break;
        }
        return { ok, frames, ms: performance.now() - t0 };
      })()`);
      expectNextFrame(shown, 'online catch up', 3);
    }),

    it('idle: nothing is read or redrawn while paused and nothing changes', 'normal', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await homeReady(page);
      await page.run(`__fake.setPaused(true); __fake.setPath('/playlist/pl1')`);
      assert.ok(await page.until(shelfDrawn, 5000));
      await settle(page, 250);
      await page.run(`(() => {
        __fake.logs.length = 0;
        window.__idleReads = __fake.volumeReads || 0;
        window.__idleMut = 0;
        window.__mo = new MutationObserver(r => { __idleMut += r.length; });
        for (const id of ['tess-timeline', 'tess-shelf']) __mo.observe(document.getElementById(id), { childList: true, subtree: true, attributes: true });
      })()`);
      await wait(1300);
      const after = await page.run(`(() => { window.__mo.disconnect(); return { logs: __fake.logs.filter(l => /LibraryAPI|RootlistAPI|PlaylistAPI|GraphQL/.test(l)), reads: (__fake.volumeReads || 0) - window.__idleReads, mutations: window.__idleMut }; })()`);
      assert.deepEqual(after.logs, [], 'no Spotify reads while idle');
      assert.equal(after.reads, 0, 'no volume reads while paused');
      assert.equal(after.mutations, 0, 'no DOM churn while idle');
    }),

    it('1000 playlists: search reuses the library index and keeps filters and saves current', 'big-library', async page => {
      assert.ok(await page.until('__tess.debug.libState().count === 1007 && document.querySelector(".tt-item")', 15000));
      const work = await page.run(`(() => {
        const search = document.querySelector('.tt-search input');
        const chips = new MutationObserver(() => {});
        chips.observe(document.querySelector('.tt-chips'), { subtree: true, attributes: true, childList: true });
        const set = Map.prototype.set;
        let indexed = 0;
        Map.prototype.set = function (key, value) {
          if (typeof key === 'string' && key.startsWith('spotify:') && value?.uri === key) indexed++;
          return set.call(this, key, value);
        };
        try {
          for (const term of ['Big Playlist 9', 'Big Playlist 99', 'Big Playlist 999']) {
            search.value = term;
            search.dispatchEvent(new Event('input'));
          }
          return { indexed, changes: chips.takeRecords().length };
        } finally { Map.prototype.set = set; chips.disconnect(); }
      })()`);
      assert.deepEqual(work, { indexed: 0, changes: 0 });
      assert.equal(await page.run(`${rows} === 1 && document.querySelector('.tt-item b').textContent`), 'Big Playlist 999');
      await page.run('document.querySelector(".tt-none").click()');
      assert.equal(await page.run(rows), 0);
      await page.run('document.querySelector(".tt-all").click()');
      assert.equal(await page.run(rows), 1);
      const albumCount = `[...document.querySelectorAll('.tt-chip')].find(n => n.textContent.startsWith('Albums')).querySelector('small').textContent`;
      await page.run(`window.changes = [];
        window.addEventListener('tess:library-change', e => changes.push(e.detail.uris));
        __fake.saveItem({ uri: 'spotify:album:extra', type: 'album', name: 'Big Playlist 999 album' })`);
      assert.ok(await page.until(`${rows} === 2 && ${albumCount} === '2'`));
      await page.run('__fake.removeItem("spotify:album:extra")');
      assert.ok(await page.until(`${rows} === 1 && ${albumCount} === '1'`));
      assert.deepEqual(await page.run('changes'), [['spotify:album:extra'], ['spotify:album:extra']]);
      await page.run('__fake.renamePlaylist("big0999", "Renamed")');
      assert.ok(await page.until(`${rows} === 0`));
      assert.deepEqual(await page.run('changes.at(-1)'), [], 'a rename still notifies Home without adding a URI');
    }),

    it('1000 playlists: scrolling one row inserts just one row and keeps focus', 'big-library', async page => {
      assert.ok(await page.until('__tess.debug.libState().count === 1007 && document.querySelector(".tt-item")', 15000));
      await page.run(`(() => {
        const side = document.getElementById('Desktop_LeftSidebar_Id');
        side.style.display = 'flex'; side.style.flexDirection = 'column'; side.style.overflow = 'hidden';
        document.getElementById('tess-timeline').style.minHeight = '0';
        window.__list = document.querySelector('.tt-list');
        __list.scrollTop = 5600;
      })()`);
      assert.ok(await page.until('parseFloat(__list.firstChild.style.height) > 5000'));
      const result = await page.run(`(() => {
        const row = __list.querySelectorAll('.tt-item')[6];
        row.focus({preventScroll:true});
        const changes = new MutationObserver(() => {});
        changes.observe(__list, {childList:true});
        __list.scrollTop += 56;
        __list.onscroll();
        const inserted = changes.takeRecords().reduce((n,r) => n + r.addedNodes.length, 0);
        changes.disconnect();
        return {inserted, focused:document.activeElement === row, scroll:__list.scrollTop};
      })()`);
      assert.deepEqual(result, {inserted:1, focused:true, scroll:5656});
    }),
    it('1000 playlists: one change updates only its row, under 10 ms median, and keeps scroll and the rest of the list', 'big-library', async (page) => {
      assert.ok(await page.until('__tess.debug.libState().count === 1007 && document.querySelector(".tt-item")', 15000), 'all playlists are loaded');
      assert.ok(await page.run(`${rows} < 50`), 'offscreen items have no DOM cost');
      await page.run(`(() => {
        const side = document.getElementById('Desktop_LeftSidebar_Id');
        side.style.display = 'flex'; side.style.flexDirection = 'column'; side.style.overflow = 'hidden';
        document.getElementById('tess-timeline').style.minHeight = '0';
        const list = document.querySelector('#tess-timeline .tt-list');
        list.scrollTop = 80;
        window.__list = list;
        window.__keepRow = document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:big0001"]');
        window.__bigRow = document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:big0003"]');
      })()`);
      await settle(page, 300);
      assert.ok(await page.run('!!(__keepRow && __bigRow)'), 'the rows under test are mounted');
      const geom = await page.run(`({ client: window.__list.clientHeight, scroll: window.__list.scrollHeight, top: window.__list.scrollTop })`);
      assert.ok(geom.scroll > geom.client, 'the sidebar list really scrolls');
      assert.equal(geom.top, 80, 'scroll starts where the test put it');
      const samples = new Map();
      const measure = async (label, action, check) => {
        const before = await page.run('__tess.debug.libState().applies');
        const res = await atRate(page, 1, action, check);
        expectNextFrame(res, label);
        const state = await page.run(`({
          ms: __tess.debug.libState().lastApplyMs,
          applies: __tess.debug.libState().applies,
          scroll: window.__list.scrollTop,
          keep: document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:big0001"]') === window.__keepRow,
        })`);
        assert.equal(state.applies, before + 1, `${label}: one coalesced apply`);
        assert.equal(state.scroll, 80, `${label}: scroll position is kept`);
        assert.equal(state.keep, true, `${label}: an unaffected row keeps its node`);
        if (!samples.has(label)) samples.set(label, []);
        samples.get(label).push(state.ms);
      };
      // Check every frame, row and scroll position. Measure each operation separately so a single
      // scheduling pause does not decide the 10 ms budget for the entire library.
      for (let i = 0; i < 5; i++) {
        await measure('1000-playlist rename', `__fake.renamePlaylist('big0003', 'Big Renamed ${i}', { event: 'root' })`, `document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:big0003"] b')?.textContent === 'Big Renamed ${i}'`);
        assert.equal(await page.run(`document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:big0003"]') === window.__bigRow`), true, 'rename keeps the changed row node');
        await measure('1000-playlist pin', `__fake.pin('spotify:playlist:big0501', true)`, `__tess.debug.libItems().find(i => i.uri === 'spotify:playlist:big0501')?.pinned === true`);
        await measure('1000-playlist unpin', `__fake.pin('spotify:playlist:big0501', false)`, `__tess.debug.libItems().find(i => i.uri === 'spotify:playlist:big0501')?.pinned === false`);
        await measure('1000-playlist add', `__fake.addRootPlaylist('biglive${i}', 'Big Live ${i}'); __fake.emitRootEvent('operation_complete', { operation: 'add', items: [{ ...__fake.findRootItem('biglive${i}') }] })`, `__tess.debug.libItems().some(i => i.name === 'Big Live ${i}')`);
        await measure('1000-playlist delete', `__fake.deletePlaylist('biglive${i}', { event: false, navigate: false }); __fake.emitLibEvent('operation_complete', { operation: 'delete', items: [{ uri: 'spotify:playlist:biglive${i}' }] })`, `!__tess.debug.libItems().some(i => i.name === 'Big Live ${i}')`);
        const show = i ? `spotify:show:sample${i}` : 'spotify:show:sh1';
        if (i) {
          const restore = await frameTime(page, `__fake.saveItem({ uri: '${show}', type: 'show', name: 'Test Podcast', images: [] }, 'podcasts')`,
            `__tess.debug.libItems().some(item => item.uri === '${show}')`);
          expectNextFrame(restore, 'restore saved show');
        }
        await measure('1000-playlist remove saved show', `__fake.removeItem('${show}', 'podcasts')`, `!__tess.debug.libItems().some(i => i.uri === '${show}')`);
      }
      for (const [label, times] of samples) {
        const median = times.sort((a, b) => a - b)[Math.floor(times.length / 2)];
        const report = `${label}: median apply ${median.toFixed(2)} ms (samples ${times.map(ms => ms.toFixed(2)).join(', ')})`;
        if (process.env.TIMINGS) console.log(report);
        assert.ok(median < 10, report);
      }
      for (const [label, action, check] of [
        ['1000-playlist pin at 4x CPU', `__fake.pin('spotify:playlist:big0502', true)`, `__tess.debug.libItems().find(i => i.uri === 'spotify:playlist:big0502')?.pinned === true`],
        ['1000-playlist rename at 4x CPU', `__fake.renamePlaylist('big0004', 'Big Slow', { event: 'root' })`, `document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:big0004"] b')?.textContent === 'Big Slow'`],
      ]) {
        const res = await atRate(page, 4, action, check);
        expectNextFrame(res, label);
        const state = await page.run(`({ scroll: window.__list.scrollTop, keep: document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:big0001"]') === window.__keepRow })`);
        assert.equal(state.scroll, 80, `${label}: scroll position is kept`);
        assert.equal(state.keep, true, `${label}: an unaffected row keeps its node`);
      }
      await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }),

    it('library events: bulk save, unsave and remove feedback record in order with one write, and the older API path still works', 'normal', async (page) => {
      assert.ok(await page.until('window.__tessListening?.account && typeof TessTaste.feedbackMany === "function"', 6000));
      const result = await page.run(`(() => {
        const key = 'tess:taste:1:' + __tessListening.account;
        const originalSet = Storage.prototype.setItem;
        const writes = [];
        Storage.prototype.setItem = function (k, v) {
          if (String(k) === key) writes.push(String(v));
          return originalSet.apply(this, arguments);
        };
        const uris = n => Array.from({ length: n }, (_, i) => 'spotify:track:bulk' + String(i).padStart(4, '0') + 'Xy9'.repeat(5));
        const reset = () => {
          writes.length = 0;
          try { localStorage.removeItem(key); } catch {}
          TessTaste.dispose();
        };
        try {
          reset();
          const all = uris(500);
          __fake.emitLibEvent('operation_complete', { operation: 'unsave', uris: all });
          const unsaved = JSON.parse(writes[0]);
          const unsave = { writes: writes.length, events: unsaved.events.length,
            ordered: unsaved.events.every((e, i) => e.type === 'unsave' && e.uri === all[100 + i] &&
              Number.isFinite(e.at)) };
          reset();
          __fake.emitLibEvent('operation_complete', { operation: 'save', uris: uris(3), uri: uris(3)[1] });
          const saved = JSON.parse(writes[0]);
          const save = { writes: writes.length, events: saved.events.map(e => [e.type, e.uri]) };
          reset();
          const two = uris(2);
          __fake.emitLibEvent('operation_complete', { operation: 'remove', items: [{ uri: two[0] }, { uri: two[0] }], uris: [two[1]] });
          const removed = JSON.parse(writes[0]);
          const remove = { writes: writes.length, events: removed.events.map(e => [e.type, e.uri]) };
          reset();
          const real = TessTaste;
          let calls = 0;
          window.TessTaste = { feedback(e) { calls++; real.feedback(e); } };
          __fake.emitLibEvent('operation_complete', { operation: 'unsave', uris: uris(3) });
          window.TessTaste = real;
          const legacy = { calls, writes: writes.length,
            events: JSON.parse(localStorage.getItem(key)).events.length };
          reset();
          __fake.emitLibEvent('operation_complete', { operation: 'save', uri: uris(1)[0] });
          const one = { writes: writes.length, event: JSON.parse(writes[0]).events.map(e => [e.type, e.uri]) };
          return { unsave, save, remove, legacy, one };
        } finally {
          Storage.prototype.setItem = originalSet;
        }
      })()`);
      const uris = n => Array.from({ length: n }, (_, i) => 'spotify:track:bulk' + String(i).padStart(4, '0') + 'Xy9'.repeat(5));
      assert.equal(result.unsave.writes, 1, '500 URIs write the taste record once');
      assert.equal(result.unsave.events, 400, 'the 400 cap stays');
      assert.equal(result.unsave.ordered, true, 'the newest 400 events stay in arrival order with timestamps');
      assert.deepEqual(result.save, { writes: 1, events: uris(3).map(uri => ['save', uri]) },
        'a save event records each unique URI once in order');
      assert.deepEqual(result.remove, { writes: 1, events: [['unsave', uris(2)[1]], ['unsave', uris(2)[0]]] },
        'remove maps to unsave and mixed duplicates fold before recording');
      assert.deepEqual(result.legacy, { calls: 3, writes: 3, events: 3 },
        'an older TessTaste with feedback() only still receives every URI');
      assert.deepEqual(result.one, { writes: 1, event: [['save', uris(1)[0]]] },
        'a one-URI library event still writes once immediately');
    }),

    it('a superseded library refresh stops after the page already in flight', 'big-library', async (page) => {
      assert.ok(await page.until('__tess.debug.libState().count === 1007', 15000));
      // Home also reads offset zero. Hold the next page, which only the library requests.
      const reload = "__fake.emitLibEvent('update', { list: 'playlists' })";
      const start = await page.run('__fake.logs.length');
      await page.run(`__fake.holdLibAt = 100; __fake.holdLib = 1; ${reload}`);
      assert.ok(await page.until('__fake.waiting() > 0', 2000));
      await page.run("window.dispatchEvent(new Event('tess:library-change'))");
      const renamed = `__tess.debug.libItems().some(i => i.uri === 'spotify:playlist:big0100' && i.name === 'New name')`;
      await page.run(`__fake.renamePlaylist('big0100', 'New name', { event: 'none' })`);
      assert.equal(await page.run(renamed), false);
      await page.run(reload);
      assert.ok(await page.until(renamed, 3000), 'the new refresh commits');
      await page.run('new Promise(resolve => { __fake.answer(); requestAnimationFrame(() => resolve(true)); })');
      const pages = await page.run(`__fake.logs.slice(${start}).filter(l => l.startsWith('LibraryAPI.getContents '))
        .map(l => Number(l.split(' ')[1])).filter(offset => offset > 100)`);
      assert.deepEqual(pages, [200, 300, 400, 500, 600, 700, 800, 900, 1000]);
      assert.equal(await page.run(renamed), true, 'the stale answer cannot replace the new name');
      assert.equal(await page.run('__tess.debug.libState().count'), 1007);
    }),

    it('200 changes at once: coalesce to one update and appear together without rebuilding existing rows', 'big-library', async (page) => {
      assert.ok(await page.until('__tess.debug.libState().count === 1007 && document.querySelector(".tt-item")', 15000), 'all playlists are loaded');
      assert.ok(await page.run(`${rows} < 50`), 'offscreen items have no DOM cost');
      await settle(page, 300);
      await page.run(`window.__keep = document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:big0001"]'); window.__applies = __tess.debug.libState().applies;
        window.addEventListener('tess:library-change', e => window.__added = e.detail.uris, { once: true });`);
      const action = `(() => {
        const items = [];
        for (let i = 0; i < 200; i++) {
          const id = 'burst' + i;
          __fake.addRootPlaylist(id, 'Burst ' + i);
          items.push({ ...__fake.findRootItem(id) });
        }
        __fake.emitRootEvent('operation_complete', { operation: 'add', items });
      })()`;
      const burst = await atRate(page, 1, action, `__tess.debug.libItems().filter(i => i.uri.startsWith('spotify:playlist:burst')).length === 200`);
      expectNextFrame(burst, '200 changes at once');
      const state = await page.run(`({ applies: __tess.debug.libState().applies, same: document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:big0001"]') === window.__keep, count: __tess.debug.libState().count })`);
      assert.equal(state.applies, (await page.run('window.__applies')) + 1, 'all 200 changes are one update');
      assert.equal(state.same, true, 'unaffected rows keep their nodes');
      assert.equal(state.count, 1207, 'all rows are present');
      assert.equal(await page.run('new Set(__added).size'), 200, 'Home hears about every new playlist');
      await page.run(`(() => { const input = document.querySelector('.tt-search input'); input.value = 'Burst 199'; input.dispatchEvent(new Event('input')); })()`);
      assert.ok(await page.until(`document.querySelector('.tt-list .tt-item b')?.textContent === 'Burst 199'`));
    }),

    it('bulk save: new items prepend in reverse, first duplicate wins, one update, and a tombstone clears', 'normal', async (page) => {
      assert.ok(await page.until('__tess.debug.libState().count === 7', 10000), 'the library is loaded');
      await page.run(`__fake.setPath('/search')`);
      await page.run(oneFrame); await page.run(oneFrame);
      const reads = () => page.run(`__fake.logs.filter(l => l.startsWith('LibraryAPI.getContents')).length`);
      const beforeDeleteReads = await reads();
      await page.run(`__fake.emitLibEvent('operation_complete', { operation: 'delete', items: [{ uri: 'spotify:show:sh1' }] })`);
      assert.ok(await page.until(`__fake.logs.filter(l => l.startsWith('LibraryAPI.getContents')).length > ${beforeDeleteReads}`, 3000), 'the delete asks for a fresh read');
      await page.run(oneFrame); await page.run(oneFrame);
      assert.equal(await page.run(`__tess.debug.libItems().some(i => i.uri === 'spotify:show:sh1')`), false, 'the deleted show is gone');
      const beforeSaveReads = await reads();
      const result = await page.run(`(async () => {
        const items = [
          { uri: 'spotify:show:sh1', name: 'First Name', type: 'show' },
          { uri: 'spotify:album:n1', name: 'N1', type: 'album' },
          { uri: 'spotify:show:sh1', name: 'Second Name', type: 'show' },
          { uri: 'spotify:artist:n2', name: 'N2', type: 'artist' },
          { uri: 'spotify:album:n1', name: 'N1 Again', type: 'album' },
        ];
        const before = __tess.debug.libState().applies;
        __fake.emitLibEvent('operation_complete', { operation: 'save', items });
        const immediate = __tess.debug.libItems().map(i => i.uri + '|' + i.name);
        for (let i = 0; i < 60 && __tess.debug.libState().applies <= before; i++) await new Promise(r => requestAnimationFrame(r));
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return { immediate, applies: __tess.debug.libState().applies - before, count: __tess.debug.libState().count,
          dom: { n2: document.querySelector('#tess-timeline .tt-item[data-uri="spotify:artist:n2"] b')?.textContent,
                 sh1: document.querySelector('#tess-timeline .tt-item[data-uri="spotify:show:sh1"] b')?.textContent } };
      })()`);
      const expected = ['spotify:artist:n2|N2', 'spotify:album:n1|N1', 'spotify:show:sh1|First Name',
        'spotify:playlist:pl1|Test Playlist', 'spotify:playlist:pl2|Saved Mix', 'spotify:album:alb1|Test Album One',
        'spotify:artist:art1|The Testers', 'spotify:playlist:37i9dQZF1EJblend|Blend', 'spotify:local-files|Local Files'];
      assert.deepEqual(result.immediate, expected, 'new items are prepended in reverse and first duplicate wins');
      assert.equal(result.count, 9);
      assert.equal(result.applies, 1, 'the whole batch is one coalesced update');
      assert.deepEqual(result.dom, { n2: 'N2', sh1: 'First Name' }, 'the rows show the new items');
      assert.equal(await reads(), beforeSaveReads, 'a successful save does not ask for a full reload');
      // The show was tombstoned by the delete; the explicit save cleared that tombstone, so a normal
      // library read can bring it back. The fake library still holds the original seven items.
      await page.run(`__fake.emitLibEvent('update', { list: 'shows' })`);
      assert.ok(await page.until('__tess.debug.libState().count === 7 && __tess.debug.libItems().some(i => i.uri === "spotify:show:sh1")', 3000), 'the tombstone is cleared and the show returns on a read');
      const ops = await page.run(`(async () => {
        const out = [];
        for (const [operation, items] of [['follow', [{ uri: 'spotify:artist:f1', name: 'F1' }, { uri: 'spotify:artist:f2', name: 'F2' }]],
          ['add', [{ uri: 'spotify:album:a1', name: 'A1' }]]]) {
          const before = __tess.debug.libState().applies;
          __fake.emitLibEvent('operation_complete', { operation, items });
          for (let i = 0; i < 60 && __tess.debug.libState().applies <= before; i++) await new Promise(r => requestAnimationFrame(r));
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          out.push({ operation, front: __tess.debug.libItems().slice(0, 3).map(i => i.uri), applies: __tess.debug.libState().applies - before });
        }
        return out;
      })()`);
      assert.deepEqual(ops, [
        { operation: 'follow', front: ['spotify:artist:f2', 'spotify:artist:f1', 'spotify:playlist:pl1'], applies: 1 },
        { operation: 'add', front: ['spotify:album:a1', 'spotify:artist:f2', 'spotify:artist:f1'], applies: 1 },
      ], 'follow and add take the same bulk path and prepend reversed');
    }),

    it('bulk save: duplicate-only and malformed batches report no change, keep tombstones, and reload', 'normal', async (page) => {
      assert.ok(await page.until('__tess.debug.libState().count === 7', 10000), 'the library is loaded');
      await page.run(`__fake.setPath('/search')`);
      await page.run(oneFrame); await page.run(oneFrame);
      const reads = () => page.run(`__fake.logs.filter(l => l.startsWith('LibraryAPI.getContents')).length`);
      const initial = await page.run(`__tess.debug.libItems().map(i => i.uri)`);
      const applies0 = await page.run(`__tess.debug.libState().applies`);
      const read0 = await reads();
      // Every URI is already in the library: false (which falls through to a normal reload), nothing added
      // or moved, and no render pass.
      const duplicate = await page.run(`(async () => {
        const before = __tess.debug.libState().applies;
        __fake.emitLibEvent('operation_complete', { operation: 'save', items: [
          { uri: 'spotify:playlist:pl1', name: 'New Name' },
          { uri: 'spotify:album:alb1', name: 'Other' },
          { uri: 'spotify:playlist:pl1', name: 'Third' },
        ] });
        const immediate = __tess.debug.libItems().map(i => i.uri + '|' + i.name);
        return { immediate, appliesNow: __tess.debug.libState().applies - before };
      })()`);
      assert.deepEqual(duplicate.immediate, await page.run(`__tess.debug.libItems().map(i => i.uri + '|' + i.name)`));
      assert.equal(duplicate.immediate[0], 'spotify:playlist:pl1|Test Playlist', 'a duplicate never renames or moves an item');
      assert.ok(await page.until(`__fake.logs.filter(l => l.startsWith('LibraryAPI.getContents')).length > ${read0}`, 3000), 'false falls through to a reload');
      await page.run(oneFrame); await page.run(oneFrame);
      assert.deepEqual(await page.run(`__tess.debug.libItems().map(i => i.uri)`), initial, 'the library stays in the same order');
      assert.equal(await page.run(`__tess.debug.libState().applies`), applies0, 'a duplicate-only batch does not render again');
      // Malformed payloads: null, empty, non-array items, entries without a uri, and a valid entry mixed
      // with one missing its name. None adds anything.
      for (const [label, payload] of [['null', 'null'], ['no items', '{}'], ['string items', "{ operation: 'save', items: 'nope' }"],
        ['only invalid entries', "{ operation: 'save', items: [null, {}, { uri: '', name: 'x' }, { name: 'No URI' }] }"],
        ['one missing name', "{ operation: 'save', items: [{ uri: 'spotify:album:bad1', name: 'Bad1' }, { uri: 'spotify:show:sh1', name: '' }] }"]]) {
        const readBefore = await reads();
        const result = await page.run(`(() => { __fake.emitLibEvent('operation_complete', ${payload}); return __tess.debug.libState().count; })()`);
        assert.equal(result, 7, `${label}: nothing was added`);
        assert.ok(await page.until(`__fake.logs.filter(l => l.startsWith('LibraryAPI.getContents')).length > ${readBefore}`, 3000), `${label}: false asks for a reload`);
        await page.run(oneFrame); await page.run(oneFrame);
        assert.equal(await page.run(`__tess.debug.libItems().some(i => i.uri.startsWith('spotify:album:bad1'))`), false);
      }
      // A malformed batch must not clear a tombstone. Delete a show, then send a malformed save that names it.
      const read1 = await reads();
      await page.run(`__fake.emitLibEvent('operation_complete', { operation: 'delete', items: [{ uri: 'spotify:show:sh1' }] })`);
      assert.ok(await page.until(`__fake.logs.filter(l => l.startsWith('LibraryAPI.getContents')).length > ${read1}`, 3000), 'delete reloads');
      await page.run(oneFrame); await page.run(oneFrame);
      assert.equal(await page.run(`__tess.debug.libState().count`), 6);
      const read2 = await reads();
      await page.run(`__fake.emitLibEvent('operation_complete', { operation: 'save', items: [{ uri: 'spotify:album:bad2', name: 'Bad2' }, { uri: 'spotify:show:sh1' }] })`);
      assert.ok(await page.until(`__fake.logs.filter(l => l.startsWith('LibraryAPI.getContents')).length > ${read2}`, 3000), 'malformed save reloads');
      await page.run(oneFrame); await page.run(oneFrame);
      assert.equal(await page.run(`__tess.debug.libItems().some(i => i.uri === 'spotify:show:sh1' || i.uri === 'spotify:album:bad2')`), false, 'the malformed save neither added bad2 nor cleared sh1 tombstone');
      // Entries without a uri are ignored, while valid entries in the same batch still add once.
      const before = await page.run(`__tess.debug.libState().applies`);
      await page.run(`__fake.emitLibEvent('operation_complete', { operation: 'save', items: [
        { uri: 'spotify:album:ok1', name: 'Ok1' }, null, {}, { uri: '', name: 'Empty' }, { name: 'No Uri' }, { uri: 'spotify:album:ok1', name: 'Dup' },
      ] })`);
      assert.ok(await page.until(`__tess.debug.libState().applies > ${before}`, 2000), 'the valid entry renders');
      await page.run(oneFrame); await page.run(oneFrame);
      const after = await page.run(`({ count: __tess.debug.libState().count, front: __tess.debug.libItems()[0] })`);
      assert.equal(after.count, 7);
      assert.deepEqual({ uri: after.front.uri, name: after.front.name }, { uri: 'spotify:album:ok1', name: 'Ok1' });
    }),

    it('bulk save: a new batch survives an older held library refresh', 'normal', async (page) => {
      assert.ok(await page.until('__tess.debug.libState().count === 7', 10000), 'the library is loaded');
      await page.run(`__fake.setPath('/search')`);
      await page.run(oneFrame); await page.run(oneFrame);
      const reads = await page.run(`__fake.logs.filter(l => l.startsWith('LibraryAPI.getContents')).length`);
      await page.run(`__fake.holdLibAt = 0; __fake.holdLib = 1; __fake.emitLibEvent('update', { list: 'albums' })`);
      assert.ok(await page.until('__fake.waiting() > 0', 2000), 'the older library read is held');
      const saved = await page.run(`(async () => {
        const items = [{ uri: 'spotify:album:new1', name: 'New 1' }, { uri: 'spotify:album:new2', name: 'New 2' }, { uri: 'spotify:album:new3', name: 'New 3' }];
        const before = __tess.debug.libState().applies;
        __fake.emitLibEvent('operation_complete', { operation: 'save', items });
        const immediate = __tess.debug.libItems().slice(0, 4).map(i => i.uri);
        for (let i = 0; i < 60 && __tess.debug.libState().applies <= before; i++) await new Promise(r => requestAnimationFrame(r));
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return { immediate, count: __tess.debug.libState().count, applies: __tess.debug.libState().applies - before };
      })()`);
      assert.deepEqual(saved, { immediate: ['spotify:album:new3', 'spotify:album:new2', 'spotify:album:new1', 'spotify:playlist:pl1'], count: 10, applies: 1 });
      // Let the older read answer: its generation is stale, so it must stop and leave the new batch alone.
      const afterAnswer = await page.run(`(async () => {
        __fake.answer();
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        for (let i = 0; i < 20; i++) await Promise.resolve();
        return { count: __tess.debug.libState().count, front: __tess.debug.libItems().slice(0, 3).map(i => i.uri) };
      })()`);
      assert.deepEqual(afterAnswer, { count: 10, front: ['spotify:album:new3', 'spotify:album:new2', 'spotify:album:new1'] }, 'the stale answer is dropped');
      const lines = await page.run(`__fake.logs.filter(l => l.startsWith('LibraryAPI.getContents')).slice(${reads})`);
      assert.deepEqual(lines, ['LibraryAPI.getContents 0'], 'the stale read stops after its page in flight');
    }),

    it('bulk save: 500 new albums on 10,000 stay under a frame and coalesce to one update', 'normal', async (page) => {
      await page.run(`__fake.setPath('/search')`);
      await page.run(oneFrame); await page.run(oneFrame);
      const seeded = await page.run(`(async () => {
        const items = Array.from({ length: 9993 }, (_, i) => ({
          uri: 'spotify:album:seed' + i, name: 'Seed Album ' + i, type: 'album',
          artists: [{ name: 'Seed Artist' }], images: [{ url: location.origin + '/art/alb1.svg' }],
          lastPlayedAt: new Date(Date.now() - (i + 1) * 60000).toISOString(), pinned: false,
        }));
        __fake.saveItems(items, 'albums', { event: false });
        const before = __tess.debug.libState().applies;
        __fake.emitLibEvent('operation_complete', { operation: 'add', items });
        for (let i = 0; i < 120 && __tess.debug.libState().applies <= before; i++) await new Promise(r => requestAnimationFrame(r));
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return __tess.debug.libState().count;
      })()`);
      assert.equal(seeded, 10000, 'ten thousand items are loaded');
      const res = await page.run(`(async () => {
        const items = Array.from({ length: 500 }, (_, i) => ({
          uri: 'spotify:album:batch' + i, name: 'Batch Album ' + i, type: 'album',
          artists: [{ name: 'Batch Artist' }], images: [{ url: location.origin + '/art/alb1.svg' }],
          lastPlayedAt: new Date(Date.now() - (i + 1) * 1000).toISOString(), pinned: false,
        }));
        __fake.saveItems(items, 'albums', { event: false });
        const before = __tess.debug.libState();
        const t0 = performance.now();
        __fake.emitLibEvent('operation_complete', { operation: 'add', items });
        const ms = performance.now() - t0;
        const immediate = { count: __tess.debug.libState().count, front: __tess.debug.libItems().slice(0, 502).map(i => i.uri) };
        for (let i = 0; i < 120 && __tess.debug.libState().applies <= before.applies; i++) await new Promise(r => requestAnimationFrame(r));
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        return { ms, immediate, applies: __tess.debug.libState().applies - before.applies, count: __tess.debug.libState().count };
      })()`);
      assert.ok(res.ms < 25, `500 new albums on 10,000 stay under 25 ms (${res.ms.toFixed(2)} ms)`);
      assert.equal(res.immediate.count, 10500);
      assert.equal(res.immediate.front[0], 'spotify:album:batch499', 'the last new album comes first');
      assert.equal(res.immediate.front[499], 'spotify:album:batch0', 'the first new album comes last among the new items');
      assert.equal(res.immediate.front[500], 'spotify:album:seed9992', 'the existing library follows the new items');
      assert.equal(res.applies, 1, 'the whole batch is one coalesced update');
      assert.equal(res.count, 10500);
    }),

    it('missed events correct themselves from the slow backup', 'normal', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run(`__fake.setPath('/playlist/pl1')`);
      assert.ok(await page.until(`document.getElementById('tess-shelf') && document.querySelector('.sh-stage')`, 5000));
      await openPlayer(page);
      await page.run(`document.querySelector('#tess-np .tn-q').click()`);
      assert.ok(await page.until(`document.querySelectorAll('#tess-np .tn-card[data-when=coming]').length === 2`, 2000));
      await page.run(`__fake.renamePlaylist('pl1', 'Missed Rename', { event: 'none' })`);
      assert.ok(await page.until(`document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:pl1"] b')?.textContent === 'Missed Rename'`, 3000), 'the library backup catches a missed rename');
      await page.run(`__fake.playlistAddSilent('pl1', ${track4})`);
      assert.ok(await page.until(`String(window.__tessPlaylist?.debug.shelf()?.songs) === '4'`, 3000), 'the playlist backup catches a missed song');
      await page.run(`__fake.state.shuffle = true; __fake.state.repeat = 2; __fake.state.timestamp = Date.now()`);
      assert.ok(await page.until(`document.querySelector('#tess-bar .tb-shuffle')?.classList.contains('active') && document.querySelector('#tess-bar .tb-repeat')?.classList.contains('one')`, 3000), 'the player backup catches a missed state');
      await page.run(`__fake.state.item = __fake.tracks.t2; __fake.state.duration = 240000; __fake.state.position = 0; __fake.state.timestamp = Date.now(); __fake.syncPlayerData()`);
      assert.ok(await page.until(`document.querySelector('#tess-bar .tb-title span')?.textContent === 'Paper Planes'`, 3500), 'the player backup catches a missed song change');
      await page.run(`__fake.setQueue([{ contextTrack: { uri: 'spotify:track:mq', uid: 'mq', metadata: { title: 'Missed Queue Song', artist_name: 'Queue Artist', image_url: location.origin + '/art/2.svg' } } }], false)`);
      assert.ok(await page.until(`document.getElementById('tess-np').textContent.includes('Missed Queue Song')`, 3000), 'the player backup catches a missed queue change');
    }, { first: `(() => { const real = window.setInterval; window.setInterval = (fn, ms, ...a) => real(fn, ms >= 30000 ? 250 : ms, ...a); })();` }),

    it('missed Home event: the slow library backup refreshes the Dial', 'normal', async (page) => {
      assert.ok(await page.until(homeRead, 10000));
      await settle(page, 200);
      const before = await page.run('__tessHome.debug.reads().dialReads');
      await page.run(`__fake.saveItem({ uri: 'spotify:album:missedhome', name: 'Missed Home Album', type: 'album', images: [{ url: location.origin + '/art/alb1.svg' }] }, 'albums', { event: false })`);
      assert.ok(await page.until(`__tessHome.debug.reads().dialReads > ${before}`, 3000), 'the library backup refreshes Home after a missed event');
    }, { first: `(() => { const real = window.setInterval; window.setInterval = (fn, ms, ...a) => real(fn, ms >= 30000 ? 250 : ms, ...a); })();` }),

    it('late PlaylistAPI: playlist changes are followed once it arrives', 'late-playlistapi', async (page) => {
      await page.run(`__fake.setPath('/playlist/pl1')`);
      await page.run('__fake.arrive()');
      assert.ok(await page.until(`document.getElementById('tess-shelf') && document.querySelector('.sh-stage')`, 11000), 'playlist DNA and cover wall appear once PlaylistAPI arrives');
      const added = await atRate(page, 1, `__fake.playlistAdd('pl1', ${track4})`, `String(window.__tessPlaylist?.debug.shelf()?.songs) === '4'`);
      expectNextFrame(added, 'late PlaylistAPI add');
      const removed = await atRate(page, 4, `__fake.playlistRemove('pl1', 'spotify:track:t4')`, `String(window.__tessPlaylist?.debug.shelf()?.songs) === '3'`);
      expectNextFrame(removed, 'late PlaylistAPI remove at 4x CPU');
      await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }),

    it('late PlayerAPI: remote state changes are followed once it arrives', 'late-playerapi', async (page) => {
      await openQueue(page);
      await page.run('__fake.arrive()');
      assert.ok(await page.until(`document.querySelectorAll('#tess-np .tn-flow .tn-card').length === 3`, 5000));
      const song = await atRate(page, 1, `__fake.remoteState({ item: __fake.tracks.t2 })`, `document.querySelector('#tess-bar .tb-title span')?.textContent === 'Paper Planes'`);
      expectNextFrame(song, 'late PlayerAPI song');
      const paused = await atRate(page, 4, `__fake.remoteState({ paused: true })`, `document.getElementById('tess-np').classList.contains('paused')`);
      expectNextFrame(paused, 'late PlayerAPI pause at 4x CPU');
      await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }),

    it('events in the wrong order: an older answer cannot revive a deleted playlist, and a stale save stays blocked', 'new-playlist', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      const pl1 = `document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:pl1"]')`;
      const reads = `__fake.logs.filter(l => l.startsWith('LibraryAPI.getContents')).length`;
      await page.run(`__fake.holdLib = 1; __fake.emitLibEvent('update', { list: 'playlists' })`);
      assert.ok(await page.until('__fake.waiting() > 0', 2000), 'the older library read is held');
      const deleted = await atRate(page, 1, `__fake.deletePlaylist('pl1', { event: false, navigate: false }); __fake.emitLibEvent('operation_complete', { operation: 'delete', items: [{ uri: 'spotify:playlist:pl1' }] })`, `!${pl1}`);
      expectNextFrame(deleted, 'deleted playlist leaves on the delete event');
      assert.equal(await page.run(`__tess.debug.libItems().some(i => i.uri === 'spotify:playlist:pl1')`), false, 'deleted playlist is gone from the library');
      assert.ok(await page.run(`${rows} >= 3`), 'the other rows stay');
      const back = await page.run(`(async () => { __fake.answer(); for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise(r => requestAnimationFrame(r)); await new Promise(r => requestAnimationFrame(r)); return !!${pl1}; })()`);
      assert.equal(back, false, 'the older answer cannot bring the deleted playlist back');
      const beforeReads = await page.run(reads);
      await page.run(`__fake.saveItem({ uri: 'spotify:playlist:pl1', name: 'Zombie Playlist', type: 'playlist', isOwnedBySelf: true, owner: { name: 'Alex Test' }, images: [] }, 'playlists')`);
      assert.ok(await page.until(`${reads} > ${beforeReads}`, 2000), 'the stale listing is read');
      await page.run(oneFrame); await page.run(oneFrame);
      assert.equal(await page.run(`!!${pl1}`), false, 'a stale library listing cannot revive the deleted playlist');
      assert.equal(await page.run(`__tess.debug.libItems().some(i => i.uri === 'spotify:playlist:pl1')`), false, 'the deleted playlist stays out of the library');
      const revived = await atRate(page, 4, `__fake.addRootPlaylist('pl1', 'Back Again'); __fake.emitLibEvent('operation_complete', { operation: 'add', items: [{ ...__fake.findRootItem('pl1') }] })`, `${pl1}?.querySelector('b')?.textContent === 'Back Again'`);
      expectNextFrame(revived, 'explicit add clears the tombstone at 4x CPU');
      const pl2 = `document.querySelector('#tess-timeline .tt-item[data-uri="spotify:playlist:pl2"]')`;
      const rootDeleted = await atRate(page, 4, `__fake.deletePlaylist('pl2', { event: false, navigate: false }); __fake.emitRootEvent('operation_complete', { operation: 'delete', items: [{ uri: 'spotify:playlist:pl2' }] })`, `!${pl2}`);
      expectNextFrame(rootDeleted, 'rootlist delete at 4x CPU');
      assert.equal(await page.run(`__tess.debug.libItems().some(i => i.uri === 'spotify:playlist:pl2')`), false, 'rootlist delete removes the playlist');
      await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }),

    it('open shelf: a rename updates its sleeve in the next frame without closing the shelf, losing hover or replaying the arrival', 'normal', async (page) => {
      await page.run('document.getElementById("Desktop_LeftSidebar_Id").style.width = "820px"; document.getElementById("main").style.left = "820px"');
      assert.ok(await page.until('document.documentElement.classList.contains("tess-lib-wide") && document.querySelectorAll(".ts-shelfrow .ts-sleeve").length >= 3', 4000), 'the full-size shelf shows');
      assert.ok(await page.until('!document.getElementById("tess-timeline").classList.contains("arriving")', 4000), 'the arrival animation finishes');
      await page.run(`document.querySelector('.ts-shelf').scrollIntoView()`);
      assert.ok(await hoverSleeve(page, 'Test Playlist'), 'Test Playlist is hovered');
      await settle(page, 400);
      await page.run(`(() => {
        const open = [...document.querySelectorAll('.ts-shelfrow .ts-sleeve')].find((n) => n.dataset.name === 'Test Playlist');
        const other = [...document.querySelectorAll('.ts-shelfrow .ts-sleeve')].find((n) => n.dataset.name === 'Saved Mix');
        window.__openSleeve = open;
        window.__otherSleeve = other;
        window.__openShelf = open.closest('.ts-shelf');
        window.__shelfCount = document.querySelectorAll('.ts-shelf').length;
      })()`);
      const renamed = await atRate(page, 1, `__fake.renamePlaylist('pl2', 'Saved Renamed', { event: 'root' })`, `window.__otherSleeve?.querySelector('.ts-name b')?.textContent === 'Saved Renamed'`);
      expectNextFrame(renamed, 'shelf rename');
      const after = await page.run(`({
        openSame: [...document.querySelectorAll('.ts-shelfrow .ts-sleeve')].find((n) => n.dataset.name === 'Test Playlist') === window.__openSleeve,
        openHover: window.__openSleeve.matches(':hover'),
        openShelf: window.__openSleeve.closest('.ts-shelf') === window.__openShelf,
        otherSame: window.__otherSleeve.isConnected,
        otherName: window.__otherSleeve.querySelector('.ts-name b').textContent,
        otherRunning: window.__otherSleeve.getAnimations().some((a) => a.playState === 'running'),
        arriving: document.getElementById('tess-timeline').classList.contains('arriving'),
        shelfCount: document.querySelectorAll('.ts-shelf').length,
      })`);
      assert.equal(after.openSame, true, 'the open sleeve keeps its node');
      assert.equal(after.openHover, true, 'the open sleeve stays hovered');
      assert.equal(after.openShelf, true, 'the shelf stays in place');
      assert.equal(after.otherSame, true, 'the renamed sleeve is updated in place');
      assert.equal(after.otherName, 'Saved Renamed', 'the renamed sleeve shows the new name');
      assert.equal(after.otherRunning, false, 'the arrival animation is not replayed');
      assert.equal(after.arriving, false, 'the shelf does not replay its arrival');
      assert.equal(after.shelfCount, await page.run('window.__shelfCount'), 'the shelf layout is unchanged');
    }),

    it('Taste on Home: the current song stays in reach and Tess DJ waits for personal additions', 'layout', async page => {
      await size(page, 1440);
      assert.ok(await page.until(homeRead, 8000));
      // Tess's picks step aside while Spotify's own grid is there; this is about the picks
      await page.run(`document.querySelector('.view-homeShortcutsGrid-shortcuts')?.remove(); document.getElementById('tess-home-picks').classList.remove('spare')`);
      const capture = async name => {
        await settle(page, 350);
        if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS,name + '.png'), await page.screenshot());
      };
      const firstScreen = `(() => {
        const card = document.querySelector('.th-current');
        card.scrollIntoView({ block: 'center' });
        const box = card.getBoundingClientRect(), bar = document.getElementById('tess-bar').getBoundingClientRect();
        return card.checkVisibility() && box.top > 0 && box.bottom < bar.top &&
          card.contains(document.elementFromPoint(box.left + 20,box.top + 20));
      })()`;
      const writes = '__fake.logs.filter(x => x.startsWith("playUri") || x.startsWith("addToQueue"))';
      assert.deepEqual(await page.run(writes), []);
      for (const width of [1440,800]) {
        await size(page,width);
        await capture('191-playing-' + width);
        assert.equal(await page.run(firstScreen),true);
        const covers = await page.run(`Array.from(document.querySelectorAll('#tess-home-picks .th-pick img'),
          img => img.src).filter(Boolean)`);
        assert.ok(covers.length >= 2);
        assert.equal(new Set(covers).size, covers.length, 'distinct artwork even with repeated album covers');
      }
      await size(page,1440);
      const choices = await page.run(`[...document.querySelectorAll('.th-choice .th-pick')].map(b => b.dataset.uri)`);
      assert.ok(!choices.includes('spotify:artist:art1') || !choices.includes('spotify:album:alb1'),
        'the artist and album have the same artwork under different URLs');
      await page.run(`const cover = document.querySelector('.th-choice img').src;
        __fake.setTrack({ ...__fake.tracks.t2, metadata:{ image_url:cover + '?size=64' } }, { context:null })`);
      assert.equal(await page.run(`(() => {
        const covers = [...document.querySelectorAll('#tess-home-picks .th-pick img')].map(img => img.src.split('?')[0]);
        return covers.length === new Set(covers).size;
      })()`),true,'changing songs cannot repeat a shortcut cover');
      await page.run(`__fake.setTrack(__fake.tracks.t2, { context:null });
        document.querySelector('.th-dj').click()`);
      assert.ok(await page.until(`document.querySelector('.th-why').textContent === 'Your queue plays first'`, 4000));
      assert.equal(await page.run(`document.querySelector('.th-current b').textContent`),'Paper Planes');
      assert.deepEqual(await page.run(writes), []);
      await page.run(`document.querySelector('.th-dj').click();
        __fake.setNativeQueue({queued:[]});
        document.querySelector('.th-dj').click()`);
      assert.ok(await page.until(writes + '.length === 1', 4000));
      await page.run(`(() => {
        const uri = ${writes}[0].split(' ').at(-1);
        __fake.setTrack({ ...__fake.tracks.t1, uri });
      })()`);
      assert.ok(await page.until(`document.querySelector('.th-why').textContent.includes('From your library')`, 4000));
      await capture('191-dj');
      await page.run("document.querySelector('.th-dj').click()");
      assert.equal(await page.run(`document.querySelector('.th-dj').textContent`),'Start Tess DJ');
      assert.equal(await page.run(writes + '.length'),1);
    }),
    it('Tess DJ shares history across the bar, media keys, full screen and queue', 'layout', async page => {
      await size(page,1440);
      assert.ok(await page.until(homeRead,8000));
      const writes = '__fake.logs.filter(x => x.startsWith("playUri")).map(x => x.split(" ").at(-1))';
      const click = selector => page.run(`document.querySelector('${selector}').click()`);
      const accept = async n => {
        assert.ok(await page.until(writes + '.length === ' + n,2000), 'single play ' + n);
        return page.run(`(() => {
          const uri = ${writes}.at(-1);
          __fake.setTrack({ ...__fake.tracks.t1, uri, name:'Song ${n}' }, {context:null, paused:true});
          return uri;
        })()`);
      };
      await page.run('__fake.setNativeQueue({queued:[],nextUp:[]})');
      await click('.th-dj');
      const first = await accept(1);
      assert.match(await page.run("document.querySelector('.dj-next').textContent"),/^Next up.+/);
      await page.run("document.querySelector('.th-why').scrollIntoView({block:'center'})");
      await settle(page,350);
      if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS,'310-home.png'),await page.screenshot());
      await click('.tb-next');
      const second = await accept(2);
      await click('.tb-prev');
      assert.equal(await accept(3),first);
      await page.run("window.dispatchEvent(new KeyboardEvent('keydown',{key:'MediaTrackNext'}))");
      assert.equal(await accept(4),second);
      await openQueue(page);
      assert.equal(await page.run("document.querySelectorAll('.tn-card[data-when=played]').length"),1);
      assert.match(await page.run("document.querySelector('.tn-card[data-when=coming]').title"),/library|saved|played/);
      await page.run(`document.querySelector('.tn-track').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}))`);
      assert.ok(await page.until("!!document.querySelector('.tn-card[data-centre][data-when=coming]')",2000));
      await settle(page,500);
      if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS,'310-queue.png'),await page.screenshot());
      await click('.tn-prev');
      assert.equal(await accept(5),first);
      await click('.tn-next');
      assert.equal(await accept(6),second);
      await click('.tn-card[data-when=played]');
      assert.equal(await accept(7),first);
      await click('.tn-card[data-when=coming]');
      assert.equal(await accept(8),second);
      await click('.th-dj');
      await click('.tb-prev');
      assert.equal(await page.run(`__fake.logs.filter(x => x === 'back').length`),1);
      assert.deepEqual(await page.run(`__fake.logs.filter(x => /^(addToQueue|skipTo)/.test(x))`),[]);
    }),
    it('Taste on Home: Spotify DJ keeps its own button and handler', 'normal', async page => {
      const writes = '__fake.logs.filter(x => x.startsWith("playUri") || x.startsWith("addToQueue"))';
      await page.run(`window.__stockDJ = document.querySelector('.dj-stock');
        __fake.setNativeQueue({queued:[]});
        document.querySelector('.th-dj').click()`);
      assert.ok(await page.until(writes + '.length === 1', 4000));
      await page.run("document.querySelector('.th-dj').click()");
      assert.equal(await page.run(`__stockDJ && __stockDJ === document.querySelector('.dj-stock')`),true);
      await page.run('__stockDJ.click()');
      assert.equal(await page.run(`__fake.logs.filter(x => x === 'dj-stock-click').length`),1);
      assert.equal(await page.run(writes + '.length'),1,'Spotify DJ kept its own click handler');
    }),
    it('Taste on Home: hides teach the mix, survive a remount and reset with the right account', 'normal', async page => {
      assert.ok(await page.until(homeRead, 8000));
      await page.run(`window.__switchListener = account => {
        window.__tessListening = { store:TessListening.create({ storage:null }), account };
        window.dispatchEvent(new Event('tess:listening-ready'));
      };
      __switchListener('fixture-191');
      __tessListening.store.note({ uri:'spotify:track:fixture', at:Date.now()-400000, ms:180000,
        durationMs:180000, context:'spotify:playlist:daily1' });`);
      const dial = `document.querySelector('#tess-dial [data-uri="spotify:playlist:daily1"]')`;
      const hidden = `document.querySelector('[data-testid="component-shelf"]')?.hasAttribute('data-tess-home-hidden')`;
      assert.ok(await page.until(dial, 6000));
      await page.run("document.querySelector('.th-hide').click()");
      assert.equal(await page.run(hidden),true);
      assert.ok(await page.run(`!${dial} && !document.querySelector('#tess-home-picks [data-uri="spotify:playlist:daily1"]')`));
      await page.run(`__fake.setPath('/album/alb1'); __fake.setPath('/');`);
      assert.ok(await page.until(hidden, 4000));
      await settle(page,350);
      if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS,'191-hidden.png'),await page.screenshot());
      await page.run(`__switchListener('different-fixture-191')`);
      assert.equal(await page.run(hidden),false);
      await page.run(`__switchListener('fixture-191')`);
      assert.equal(await page.run(hidden),true);
      await page.run("document.querySelector('.th-restore').click()");
      assert.equal(await page.run(hidden),false);
      assert.ok(await page.until(dial,6000));
      await page.run(`const shelf = document.querySelector('[data-testid="component-shelf"]');
        const replacement = document.createElement('section');
        replacement.dataset.testid = 'component-shelf';
        replacement.innerHTML = '<h2>A late shelf</h2>';
        shelf.replaceWith(replacement);`);
      assert.ok(await page.until(`document.querySelector('button[aria-label="Hide A late shelf"]')`,4000));
      await page.run("document.querySelector('.th-less').click()");
      assert.ok(await page.run("TessTaste.hides().some(key => key.startsWith('pick:'))"));
      await page.run('__tessListening.store.erase()');
      assert.ok(await page.run("TessTaste.hides().some(key => key.startsWith('pick:'))"), 'clearing history keeps what was hidden');
      assert.equal(await page.run("document.querySelector('.th-restore').hidden"),false);
      await page.run("document.querySelector('.th-restore').click()");
      assert.deepEqual(await page.run('TessTaste.hides()'),[]);
      assert.equal(await page.run("document.querySelector('.th-restore').hidden"),true);
    }),
    it('the song keeps the window while the Dial is browsed; the Dial tints itself, then lets go', 'normal', async (page) => {
      await size(page, 1440);
      assert.ok(await page.until('document.querySelectorAll("#tess-dial .td-cover").length >= 4 && document.querySelector("#tess-ambient canvas.on")', 8000));
      await settle(page, 1300);
      const light = `document.querySelector('#tess-ambient canvas.on').toDataURL()`;
      const before = await page.run(light);
      const glowing = `document.querySelector('#tess-dial .td-glow').classList.contains('on')`;
      // The ring's order changes with the date, and the DJ's card never tints (its picture cannot be read): step past it.
      await page.run(`(() => {
        const right = () => document.querySelector('#tess-dial').dispatchEvent(new KeyboardEvent('keydown', { key:'ArrowRight', bubbles:true }));
        right();
        if (/DJ-/.test(document.querySelector('#tess-dial .td-cover.on img').src)) right();
      })()`);
      assert.ok(await page.until(glowing, 3000), 'the Dial takes a tint of the chosen cover');
      await settle(page, 900);
      if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, 'dial-browsing.png'), await page.screenshot());
      assert.equal(await page.run(light), before, 'the window stays lit by the song');
      assert.ok(await page.until(`!${glowing}`, 7000), 'the tint leaves when browsing stops');
    }),
    it('Tess DJ has its own card on Home: calm when idle, alive with the set, nothing left running', 'normal', async (page) => {
      await size(page, 1440);
      const card = `document.querySelector('#tess-dj')`;
      assert.ok(await page.until(`${card}?.querySelector('.dj-sleeves img')`, 8000), 'saved songs stand on the card at rest');
      assert.equal(await page.run(`${card}.previousElementSibling.id + ' ' + ${card}.dataset.status`), 'tess-dial idle');
      const shot = async (name) => {
        if (!process.env.SHOTS) return;
        await page.run(`${card}.scrollIntoView({ block:'center' })`);
        await settle(page, 1200);
        writeFileSync(join(process.env.SHOTS, name), await page.screenshot());
      };
      await shot('dj-idle.png');
      await page.run(`__fake.setNativeQueue({queued:[]}); document.querySelector('.th-dj').click()`);
      const writes = '__fake.logs.filter(x => x.startsWith("playUri"))';
      assert.ok(await page.until(writes + '.length === 1', 6000));
      await page.run(`__fake.setTrack({ ...__fake.tracks.t2, uri:${writes}[0].split(' ').at(-1) })`);
      assert.ok(await page.until(`${card}.dataset.status === 'playing'`, 4000));
      assert.match(await page.run(`${card}.querySelector('.dj-song').textContent`), /^Playing nowPaper Planes/);
      assert.equal(await page.run(`${card}.querySelector('.th-next').hidden`), false);
      await page.run(`__fake.setNativeQueue({ queued:[{ type:'track', uri:'spotify:track:qq', uid:'qq', name:'My Own Pick', artists:[{ name:'Me' }], metadata:{}, images:[{ url:'/art/2.svg' }], provider:'queue' }] })`);
      assert.ok(await page.until(`${card}.querySelector('.dj-next span').textContent === 'My Own Pick · Me · From your queue'`, 3000), 'a song you queued is named as next');
      await shot('dj-playing.png');
      await page.run('Spicetify.Player.pause()');
      assert.ok(await page.until(`${card}.querySelector('.dj-song b').textContent === 'Paused'`, 3000));
      for (const width of [1100, 800]) { await size(page, width); await shot(`dj-${width}.png`); }
      await page.run("document.querySelector('.th-dj').click()");
      assert.equal(await page.run(`${card}.dataset.status + ' ' + ${card}.querySelector('.dj-song').hidden`), 'idle true');
      assert.equal(await page.run(`document.getAnimations().filter(a => a.effect?.target?.closest?.('#tess-dj') && a.playState === 'running' && a.effect.getTiming().iterations === Infinity).length`), 0);
    }),
    it('Taste on Home: empty music never claims a habit or starts a song', 'nothing-playing', async page => {
      await page.run(`Spicetify.Platform.LibraryAPI.getTracks = async () => ({items:[]});
        __fake.setNativeQueue({ queued:[], nextUp:[] });
        document.querySelector('.th-dj').click()`);
      assert.ok(await page.until(`document.querySelector('.th-why').textContent.includes('Save or play')`,5000));
      assert.equal(await page.run("document.querySelector('.th-current').hidden"),true);
      assert.equal(await page.run(`/hour|keep coming back|played most/.test(document.getElementById('tess-home-picks').textContent)`),false);
      assert.equal(await page.run(`__fake.logs.some(x => x.startsWith('playUri'))`),false);
    }),
    it('Home: a library change refreshes the Dial in the next frame at normal and 4x CPU', 'normal', async (page) => {
      assert.ok(await page.until(homeRead, 10000));
      await settle(page, 200);
      for (const rate of [1, 4]) {
        const before = await page.run('__tessHome.debug.reads().dialReads');
        const uri = `spotify:album:home${rate}`;
        const refreshed = await atRate(page, rate, `__fake.saveItem({ uri: '${uri}', name: 'Home Album ${rate}', type: 'album', images: [{ url: location.origin + '/art/alb1.svg' }] }, 'albums')`, `__tessHome.debug.reads().dialReads > ${before}`);
        expectNextFrame(refreshed, `Home Dial refresh @${rate}x`, 3);
      }
      await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }),

    it('hidden Home: a library change waits, then refreshes the Dial when shown', 'normal', async (page) => {
      assert.ok(await page.until(homeRead, 10000));
      await settle(page, 200);
      const before = await page.run('__tessHome.debug.reads().dialReads');
      await page.run(`(() => {
        const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
        window.__homeHiddenDesc = desc;
        let hidden = true;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
        window.__setHomeHidden = (v) => { hidden = v; document.dispatchEvent(new Event('visibilitychange')); };
        document.dispatchEvent(new Event('visibilitychange'));
        __fake.logs.length = 0;
        __fake.saveItem({ uri: 'spotify:album:hiddenhome', name: 'Hidden Home Album', type: 'album', images: [{ url: location.origin + '/art/alb1.svg' }] }, 'albums');
      })()`);
      await wait(350);
      const whileHidden = await page.run(`({ reads: __tessHome.debug.reads().dialReads, logs: __fake.logs.filter(l => l.startsWith('LibraryAPI.getContents') || l === 'RootlistAPI.getContents').length })`);
      assert.equal(whileHidden.reads, before, 'the Dial waits while hidden');
      assert.equal(whileHidden.logs, 0, 'no library reads while hidden');
      const shown = await page.run(`(async () => {
        const t0 = performance.now();
        __setHomeHidden(false);
        let ok = false, frames = 0;
        while (frames < 20) {
          await new Promise((r) => requestAnimationFrame(r));
          frames++;
          ok = __tessHome.debug.reads().dialReads > ${before};
          if (ok) break;
        }
        const d = window.__homeHiddenDesc;
        if (d) Object.defineProperty(document, 'hidden', d); else delete document.hidden;
        return { ok, frames, ms: performance.now() - t0 };
      })()`);
      expectNextFrame(shown, 'Home catch up when shown', 4);
    }),

    it('network back: Home refreshes the Dial after a missed library change', 'normal', async (page) => {
      assert.ok(await page.until(homeRead, 10000));
      await settle(page, 200);
      const before = await page.run('__tessHome.debug.reads().dialReads');
      const shown = await page.run(`(async () => {
        __fake.saveItem({ uri: 'spotify:album:onlinehome', name: 'Online Home Album', type: 'album', images: [{ url: location.origin + '/art/alb1.svg' }] }, 'albums', { event: false });
        const t0 = performance.now();
        window.dispatchEvent(new Event('online'));
        let ok = false, frames = 0;
        while (frames < 20) {
          await new Promise((r) => requestAnimationFrame(r));
          frames++;
          ok = __tessHome.debug.reads().dialReads > ${before};
          if (ok) break;
        }
        return { ok, frames, ms: performance.now() - t0 };
      })()`);
      expectNextFrame(shown, 'Home online catch up', 4);
    }),

    it('an empty playlist header is marked for the placeholder and the mark follows the cover in the next frame at normal and 4x CPU', 'empty-playlist', async (page) => {
      const mark = `document.querySelector('[data-testid="playlist-page"] .main-entityHeader-container[data-tess-empty-cover]')`;
      assert.ok(await page.until(mark, 3000), 'the placeholder header is marked');
      const noCover = await atRate(page, 1, `__fake.addCover()`, `!${mark}`);
      expectNextFrame(noCover, 'placeholder mark removed when cover arrives');
      const hasCover = await atRate(page, 4, `__fake.removeCover()`, `!!${mark}`);
      expectNextFrame(hasCover, 'placeholder mark restored when cover goes at 4x CPU');
      const noCoverSlow = await atRate(page, 4, `__fake.addCover()`, `!${mark}`);
      expectNextFrame(noCoverSlow, 'placeholder mark removed when cover arrives at 4x CPU');
      const hasCoverNormal = await atRate(page, 1, `__fake.removeCover()`, `!!${mark}`);
      expectNextFrame(hasCoverNormal, 'placeholder mark restored when cover goes');
      await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    }),

    // #185: the empty playlist page has a readable title, a Tess placeholder and usable Add / Name and details.
    it('an empty playlist page looks finished and its actions look available', 'empty-playlist', async (page) => {
      assert.ok(await page.until(`(() => {
        const page = document.querySelector('[data-testid="playlist-page"]'), css = (sel) => getComputedStyle(page.querySelector(sel));
        return parseFloat(css('.main-entityHeader-container h1').fontSize) !== 24 && +css('[data-testid="action-bar"] button[aria-label="Add"]').opacity >= 0.95;
      })()`), 'Tess dresses the empty playlist');
      const info = await page.run(`(() => {
        const page = document.querySelector('[data-testid="playlist-page"]');
        const title = page.querySelector('.main-entityHeader-container h1');
        const ts = getComputedStyle(title);
        const ph = page.querySelector('.main-entityHeader-imagePlaceholder');
        const ps = getComputedStyle(ph);
        const svg = ph.querySelector('svg').getBoundingClientRect();
        const bg = getComputedStyle(page.querySelector('.main-entityHeader-backgroundColor'));
        const add = page.querySelector('[data-testid="action-bar"] button[aria-label="Add"]');
        const det = page.querySelector('[data-testid="action-bar"] button[aria-label="Name and details"]');
        const st = (b) => { const s = getComputedStyle(b); return { opacity: +s.opacity, color: s.color, radius: parseFloat(s.borderRadius), disabled: b.disabled }; };
        return {
          title: { size: parseFloat(ts.fontSize), family: ts.fontFamily, weight: +ts.fontWeight },
          placeholder: { radius: parseFloat(ps.borderRadius), image: ps.backgroundImage, icon: { w: svg.width, h: svg.height } },
          bg: { color: bg.backgroundColor, image: bg.backgroundImage },
          add: st(add), det: st(det),
        };
      })()`);
      assert.ok(info.title.size >= 28 && info.title.size <= 32, `title is readable (${info.title.size}px)`);
      assert.match(info.title.family, /-apple-system|SF Pro|Helvetica/);
      assert.equal(info.title.weight, 700);
      assert.ok(info.placeholder.radius >= 8, 'placeholder has Tess corner radius');
      assert.ok(!info.placeholder.image.includes('201, 203, 212'), 'placeholder is not the pale block');
      assert.ok(info.placeholder.icon.w <= 90 && info.placeholder.icon.h <= 90, `note icon fits (${info.placeholder.icon.w}px)`);
      assert.ok(/rgba\(0, 0, 0, 0\)|transparent/.test(info.bg.color) && info.bg.image === 'none', 'no washed-out header block');
      for (const [name, b] of [['Add', info.add], ['Name and details', info.det]]) {
        assert.equal(b.disabled, false);
        assert.ok(b.opacity >= 0.95, `${name} is not dimmed (opacity ${b.opacity})`);
        const m = b.color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        assert.ok(m && +m[1] > 200 && +m[2] > 200 && +m[3] > 200, `${name} is readable (${b.color})`);
        assert.ok(b.radius >= 8, `${name} is a Tess control`);
      }
      await page.run(`document.querySelector('[data-testid="action-bar"] button[aria-label="Add"]').click()`);
      await page.run(`document.querySelector('[data-testid="action-bar"] button[aria-label="Name and details"]').click()`);
      assert.ok(await page.run('__fake.logs.includes("action-bar Add") && __fake.logs.includes("action-bar Name and details")'), 'the buttons still respond');
    }),

    // #186: long titles and artists in Suggested songs are readable, the rows are Tess's own design, adding and
    // filtering still work.
    it('suggested songs keep long titles and artists readable, add songs and filter', 'suggested-long', async (page) => {
      assert.ok(await page.until('document.querySelectorAll(".main-trackList-trackListRow").length >= 4'));
      assert.ok(await page.until('document.querySelectorAll("[data-tess-add-row]").length >= 4', 3000), 'the add-songs rows are marked');
      const rowsInfo = await page.run(`(() => [...document.querySelectorAll('[data-tess-add-row]')].map((row) => {
        const title = row.querySelector('.main-trackList-rowTitle');
        const sub = row.querySelector('.main-trackList-rowSubTitle');
        const btn = row.querySelector('.main-trackList-rowAddToPlaylistButton');
        const info = (el) => { const s = getComputedStyle(el); return { text: el.textContent, clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1, whiteSpace: s.whiteSpace, textOverflow: s.textOverflow, height: el.getBoundingClientRect().height, fontSize: parseFloat(s.fontSize) }; };
        const rs = getComputedStyle(row); const bs = getComputedStyle(btn);
        return { title: info(title), sub: info(sub), row: { height: row.getBoundingClientRect().height, radius: parseFloat(rs.borderRadius), bg: rs.backgroundColor }, btn: { w: btn.getBoundingClientRect().width, radius: parseFloat(bs.borderRadius), visible: btn.checkVisibility() } };
      }))()`);
      assert.equal(rowsInfo.length, 4);
      for (const r of rowsInfo) {
        for (const [kind, el] of [['title', r.title], ['artist', r.sub]]) {
          assert.ok(!el.clipped, `${kind} "${el.text}" is not cut off`);
          assert.notEqual(el.textOverflow, 'ellipsis');
          assert.notEqual(el.whiteSpace, 'nowrap');
        }
      }
      const long = rowsInfo[0];
      assert.ok(long.title.height >= long.title.fontSize * 2.2, `long title wraps to a second line (${long.title.height}px)`);
      assert.ok(long.sub.height >= long.sub.fontSize * 2.2, 'long artist wraps');
      for (const r of rowsInfo) {
        assert.ok(r.row.radius >= 8, 'row has Tess rounding');
        assert.ok(r.btn.visible && r.btn.w >= 28 && r.btn.radius >= 14, 'plus button is a Tess round button');
        assert.ok(r.row.height >= 48 && r.row.height <= 110, `row has a readable height (${r.row.height}px)`);
      }
      await page.run(`document.querySelector('[data-tess-add-row] .main-trackList-rowAddToPlaylistButton').click()`);
      assert.ok(await page.until('__fake.playlistContents("pl1").includes("spotify:track:s1")', 1000), 'the song is added');
      assert.ok(await page.run('__fake.logs.some((l) => l.startsWith("playlistAdd"))'));
      await page.run(`(() => { const i = document.querySelector('.playlist-inlineSearchBox-filterInput'); i.value = 'paper'; i.dispatchEvent(new Event('input')); })()`);
      const visible = await page.run(`[...document.querySelectorAll('[data-tess-add-row]')].filter((r) => r.checkVisibility()).length`);
      assert.equal(visible, 1, 'search narrows the list to the matching song');
      assert.ok(await page.run(`document.querySelector('[data-tess-add-row]:not([hidden]) .main-trackList-rowTitle').textContent === 'Paper Planes'`));
      await page.run(`(() => { const i = document.querySelector('.playlist-inlineSearchBox-filterInput'); i.value = ''; i.dispatchEvent(new Event('input')); })()`);
      assert.equal(await page.run(`[...document.querySelectorAll('[data-tess-add-row]')].filter((r) => r.checkVisibility()).length`), 4, 'clearing shows all again');
    }),
    it('suggested-song marks follow reused rows and clear on unload', 'suggested-long', async (page) => {
      assert.ok(await page.until('document.querySelectorAll("[data-tess-add-row]").length >= 4', 3000));
      const dropped = await page.run(`(() => {
        const rows = [...document.querySelectorAll('.playlist-playlist-recommendedTrackList .main-trackList-trackListRow')];
        const gone = rows[0];
        gone.querySelector('.main-trackList-rowAddToPlaylistButton').remove();
        const fresh = document.createElement('div');
        fresh.className = 'main-trackList-trackListRow'; fresh.id = 'test-fresh-suggest-row';
        fresh.innerHTML = '<div class="main-trackList-rowMainContent"><div class="main-trackList-rowTitle">Fresh</div></div><button class="main-trackList-rowAddToPlaylistButton" aria-label="Add Fresh">+</button>';
        document.querySelector('.playlist-playlist-recommendedTrackList .main-trackList-trackList').appendChild(fresh);
        document.body.click();
        return gone.dataset.uri;
      })()`);
      assert.ok(await page.until(`!document.querySelector('.main-trackList-trackListRow[data-uri="${dropped}"]').hasAttribute('data-tess-add-row')`, 3000), 'a row that no longer qualifies loses its mark');
      assert.ok(await page.until('document.getElementById("test-fresh-suggest-row").hasAttribute("data-tess-add-row")', 3000), 'a row that newly qualifies gets its mark');
      await page.run('__tessPlaylist.dispose()');
      assert.equal(await page.run('document.querySelectorAll("[data-tess-add-row]").length'), 0, 'unload clears every mark');
    }),

    it('the miniplayer button asks Spotify once when there is no floating window', 'normal', async (page) => {
      await page.run(`Object.defineProperty(window, 'documentPictureInPicture', { value: undefined, configurable: true });
        document.querySelector('#tess-bar .tb-mini').click()`);
      await wait(400);
      assert.equal(await page.run('__fake.pipClicks'), 1, 'one click, not a loop');
      assert.ok(await page.run('__fake.logs.includes("spotify-miniplayer")'), "Spotify's own miniplayer gets it");
    }),
    // ---- Spotify's own miniplayer (#174) ----
    it("Spotify's miniplayer button opens Spotify's own, which gets Tess's face", 'pip', async (page) => {
      await openSpotifyMini(page);
      assert.ok(await page.run('__fake.logs.includes("spotify-miniplayer")'), 'the press reaches Spotify');
      await page.run('Spicetify.Player.seek(31000)');
      assert.ok(await page.until(`${mm('.m-lyric')}?.textContent.length > 0`, 3000), 'the line being sung is there');
      const face = await page.run(`(() => { const r = ${miniRoot}; return {
        art: !!r.querySelector('.m-art img').getAttribute('src'), title: r.querySelector('.m-text b').textContent,
        controls: ['.m-prev', '.m-play', '.m-next'].every((c) => r.querySelector(c).checkVisibility()), strip: r.querySelector('.m-face').classList.contains('strip') }; })()`);
      assert.deepEqual(face, { art: true, title: 'Midnight City Lights', controls: true, strip: false });
      assert.equal(await page.run(`${pipDoc}.elementFromPoint(150, 120).className`), 'tess-mini', "it covers Spotify's view");
      await shot(page, '174-spotify-square.png');
      await page.run(`document.querySelector('.fake-pip').style.cssText += ';width:420px;height:150px'`);
      assert.ok(await page.until(`${mm('.m-face')}.classList.contains('strip')`, 2000), 'a short wide window becomes a strip');
      const inside = await page.run(`(() => { const r = ${miniRoot}; return ['.m-text', '.m-prog', '.m-play', '.m-next', '.m-swap'].filter((c) => { const b = r.querySelector(c).getBoundingClientRect(); return b.top < 0 || b.left < 0 || b.right > 420 || b.bottom > 150; }); })()`);
      assert.deepEqual(inside, [], 'nothing is cut off in the strip');
      const row = await page.run(`(() => { const r = ${miniRoot}, t = r.querySelector('.m-text').getBoundingClientRect(), c = r.querySelector('.m-ctl').getBoundingClientRect(); return { line: r.querySelector('.m-text b').textContent, beside: c.left >= t.right && c.top < t.bottom && c.bottom > t.top }; })()`);
      assert.deepEqual(row, { line: 'Second line is here', beside: true }, 'the strip shows the line being sung, with the controls beside it');
      const overlap = await page.run(`(() => { const r = ${miniRoot}, a = r.querySelector('.m-next').getBoundingClientRect(), b = r.querySelector('.m-swap').getBoundingClientRect(); return a.right > b.left && a.bottom > b.top && a.top < b.bottom; })()`);
      assert.equal(overlap, false, 'the two buttons stay apart');
      await shot(page, '174-spotify-strip.png');
      await page.run(`document.querySelector('.fake-pip').style.cssText += ';width:300px;height:300px'`);
      assert.ok(await page.until(`${mm('.m-text b')}.textContent === 'Midnight City Lights'`, 2000), 'square again, the title is back');
      await page.run(`__fake.logs.length = 0; ${mm('.m-next')}.click()`);
      assert.ok(await page.run('__fake.logs.includes("next")'), 'Next reaches the player');
      await page.run('__fake.setTrack({ ...Spicetify.Player.data.item, uri: "spotify:track:other", name: "Another song" })');
      assert.ok(await page.until(`${mm('.m-text b')}.textContent === 'Another song'`, 3000), 'the title follows the music');
    }),
    it("Spotify's own controls are one press away, and a video is left to Spotify", 'pip', async (page) => {
      await openSpotifyMini(page);
      const devices = `(() => { const r = ${pipDoc}.querySelector('[data-testid="spotify-devices"]').getBoundingClientRect(); return ${pipDoc}.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.dataset.testid || ''; })()`;
      await page.run(`${mm('.m-swap')}.click()`);
      assert.ok(await page.until(`${devices} === 'spotify-devices'`, 2000), "Spotify's controls can be used");
      await page.run(`${mm('.m-swap')}.click()`);
      assert.ok(await page.until(`${devices} === ''`, 2000), "and Tess's face comes back");
      await page.run(`${pipDoc}.body.insertAdjacentHTML('beforeend', '<div data-testid="video-player-document-pip"></div>')`);
      assert.ok(await page.until(`!${mm('.m-face')}.checkVisibility() && !${mm('.m-swap')}.checkVisibility()`, 2000), 'the video is not covered');
      await page.run(`${pipDoc}.querySelector('[data-testid="video-player-document-pip"]').remove()`);
      assert.ok(await page.until(`${mm('.m-face')}.checkVisibility()`, 2000));
      await page.run(`__fake.setTrack({ ...Spicetify.Player.data.item, uri: 'spotify:ad:ad1', type: 'ad', name: 'Advertisement' })`);
      assert.ok(await page.until(`!${mm('.m-face')}.checkVisibility() && !${mm('.m-swap')}.checkVisibility()`, 2000), 'nor is an advert');
    }),
    it("the panel's cover offers Spotify's miniplayer, which Tess's bar hides", 'pip', async (page) => {
      assert.ok(await page.until('document.querySelector(".tess-side-mini")?.getBoundingClientRect().width > 0', 4000), 'the cover has the button');
      await settle(page, 500);
      const at = await page.run(`(() => { const r = document.querySelector('.tess-side-mini').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await clickAt(page, at.x, at.y);
      assert.ok(await page.until(`__fake.logs.includes("spotify-miniplayer") && !!${mm('.m-text b')}?.textContent`, 4000), 'a real press on it opens the dressed window');
      if (process.env.SHOTS) { await page.run(`document.querySelector('.fake-pip').remove()`); await settle(page, 300); writeFileSync(join(process.env.SHOTS, '174-entry.png'), await page.screenshot()); }
    }),
    it('closing one small player leaves the other working', 'pip', async (page) => {
      await openSpotifyMini(page);
      await page.run(`document.querySelector('#tess-bar .tb-mini').click()`);
      assert.ok(await page.until(`${pipDoc}?.querySelector('body > .m-art')`, 3000), "Tess's own button still opens the floating one");
      await wait(300);
      assert.equal(await page.run(`${pipDoc}.querySelectorAll('.tess-mini').length`), 0, 'which is not dressed a second time');
      await page.run(`document.querySelector('.fake-pip').style.cssText += ';width:340px;height:340px'`);
      await wait(300);
      await shot(page, '174-floating-square.png');
      await page.run(`document.querySelector('.fake-pip').style.cssText += ';width:420px;height:150px'`);
      await wait(400);
      await shot(page, '174-floating-strip.png');
      await openSpotifyMini(page);
      await page.run(`document.querySelector('.fake-pip').remove(); Spicetify.Player.seek(1000)`);
      await page.run(`document.querySelector('#tess-bar .tb-mini').click()`);
      assert.ok(await page.until(`${pipDoc}?.querySelector('body > .m-art')`, 3000), 'the floating one opens after Spotify\'s was closed');
      await page.run(`document.querySelector('.fake-pip').remove()`);
      await openSpotifyMini(page);
      await page.run('__tess.dispose()');
      assert.equal(await page.run(`${pipDoc}.querySelectorAll('.tess-mini').length`), 0, "unloading Tess gives Spotify's window back");
    }),

    it('lyrics go when the music is cleared', 'normal', async (page) => {
      assert.ok(await page.until(`${lyricLines} === 4`));
      await page.run('__fake.setTrack(null, { context: null })');
      assert.ok(await page.until(`${lyricLines} === 0 && !document.querySelector(".tess-side-lyrics:not([hidden])")`, 2500));
    }),
    it('lyrics stay when the player looks empty for a moment', 'normal', async (page) => {
      assert.ok(await page.until(`${lyricLines} === 4`));
      await page.run(`window.fewest = 4; setInterval(() => { fewest = Math.min(fewest, ${lyricLines}); }, 20);
        __fake.setTrack(null); setTimeout(() => __fake.setTrack(__fake.tracks.t1), 300)`);
      await wait(1700);
      assert.equal(await page.run('fewest'), 4);
    }),
    it('two short gaps in a row do not add up to a cleared player', 'normal', async (page) => {
      assert.ok(await page.until(`${lyricLines} === 4`));
      await page.run(`window.fewest = 4; setInterval(() => { fewest = Math.min(fewest, ${lyricLines}); }, 20);
        const gap = (at) => { setTimeout(() => __fake.setTrack(null), at); setTimeout(() => __fake.setTrack(__fake.tracks.t1), at + 600); };
        gap(0); gap(800)`);
      await wait(2800);
      assert.equal(await page.run('fewest'), 4);
    }),
    it('nothing playing: the player opens with its no-lyrics layout', 'nothing-playing', async (page) => {
      await openPlayer(page);
      assert.ok(await page.until('document.getElementById("tess-np").classList.contains("no-lyrics")', 2000));
    }),

    // ---- #246: no song, and text that vanishes ----
    it('no song: the bar is calm, with Play, no picture, no plus and nothing asked about it', 'nothing-playing', async (page) => {
      await page.run(`(() => {
        window.__asked = { heart: 0, resize: 0 };
        const real = Spicetify.Player.getHeart;
        Spicetify.Player.getHeart = () => { window.__asked.heart++; return real(); };
        addEventListener('resize', () => window.__asked.resize++);
      })()`);
      await wait(2400); // past the shared 2 s state sync
      const bar = await page.run(`(() => {
        const seen = (s) => document.querySelector(s).checkVisibility({ checkVisibilityCSS: true });
        const stock = document.querySelector('.save-btn');
        return {
          playIsPause: !!document.querySelector('#tess-bar .tb-play rect'),
          plus: seen('#tess-bar .tb-heart') || seen('#tess-bar .tb-dj'),
          playerPlus: seen('#tess-np .tn-heart') && getComputedStyle(document.querySelector('#tess-np .tn-heart')).display !== 'none',
          picture: seen('#tess-bar .tb-art img'),
          src: document.querySelector('#tess-bar .tb-art img').getAttribute('src'),
          title: document.querySelector('#tess-bar .tb-title span').textContent,
          line: seen('#tess-bar .tb-prog') ? new DOMMatrix(getComputedStyle(document.querySelector('#tess-bar .tb-prog i')).transform).a : 0,
          playing: document.documentElement.classList.contains('tess-playing'),
          stockMoved: stock.style.transform,
          asked: window.__asked,
        };
      })()`);
      assert.equal(bar.playIsPause, false, 'it shows Play, not Pause');
      assert.equal(bar.plus, false, 'no plus, from the heart or from a copy of Spotify\'s button');
      assert.equal(bar.playerPlus, false, 'nor in the full-screen player');
      assert.equal(bar.picture, false, 'no broken picture');
      assert.equal(bar.src, null);
      assert.equal(bar.title, 'Nothing playing');
      assert.equal(bar.line, 0, 'the progress line is empty');
      assert.equal(bar.playing, false, 'nothing animates as if music played');
      assert.equal(bar.stockMoved, '', 'Spotify\'s save button is left where it is');
      assert.deepEqual(bar.asked, { heart: 0, resize: 0 }, 'Tess asks nothing about no song and does not make Spotify redraw');
      await openPlayer(page);
      assert.deepEqual(await page.run('[document.querySelector("#tess-np .tn-cur").textContent, document.querySelector("#tess-np .tn-rem").textContent]'), ['0:00', '-0:00']);
    }),
    it('the line on the bar follows the song, holds still under a drag and jumps on release', 'normal', async (page) => {
      const at = () => page.run(`new DOMMatrix(getComputedStyle(document.querySelector('#tess-bar .tb-prog i')).transform).a`);
      const box = await page.run(`(() => { const r = document.querySelector('#tess-bar .tb-prog').getBoundingClientRect(); return { x: r.left, w: r.width, y: r.top + 1 }; })()`);
      const near = async (want) => { const t = Date.now(); let a; do { a = await at(); if (Math.abs(a - want) < 0.03) return true; await wait(100); } while (Date.now() - t < 3000); return `at ${a}, want ${want}`; };
      for (const part of [0.5, 0.8]) {
        await page.run(`Spicetify.Player.seek(Math.round(Spicetify.Player.getDuration() * ${part}))`);
        assert.equal(await near(part), true, 'the line goes where the song is');
      }
      const mouse = (type, part, buttons) => page.send('Input.dispatchMouseEvent', { type, x: box.x + box.w * part, y: box.y, button: 'left', buttons, clickCount: 1 });
      await mouse('mousePressed', 0.3, 1);
      await mouse('mouseMoved', 0.2, 1);
      await wait(1200);
      assert.equal(await near(0.2), true, 'held, it stays under the pointer');
      assert.ok(await page.run('Spicetify.Player.getProgress() / Spicetify.Player.getDuration() > 0.7'), 'and the song has not moved yet');
      await mouse('mouseReleased', 0.2, 0);
      assert.equal(await near(0.2), true);
      assert.ok(await page.run('Math.abs(Spicetify.Player.getProgress() / Spicetify.Player.getDuration() - 0.2) < 0.03'), 'let go, the song jumps there');
    }),
    it('a song ending with nothing after it empties the bar, and the next song fills it again', 'normal', async (page) => {
      assert.ok(await page.until(`${title} === 'Midnight City Lights'`));
      await page.run('__fake.setTrack(null)');
      assert.ok(await page.until(`${title} === 'Nothing playing' && document.querySelector('#tess-bar').classList.contains('empty')`, 3000), 'the bar empties');
      await page.run('__fake.setTrack(__fake.tracks.t2)');
      assert.ok(await page.until(`${title} === 'Paper Planes' && !document.querySelector('#tess-bar').classList.contains('empty')`, 3000), 'and fills again');
      assert.ok(await page.run('document.querySelector("#tess-bar .tb-art img").checkVisibility({ checkVisibilityCSS: true })'));
    }),
    it('a pale playlist header reads on the window, its own buttons stay readable', 'header-pale', async (page) => {
      await settle(page, 600);
      assert.equal(await page.run('document.querySelector(".main-entityHeader-container").hasAttribute("data-tess-ink")'), false, 'nothing pale is painted behind the words, so they stay light');
      const head = '[data-testid="playlist-page"] .main-entityHeader-';
      for (const part of ['title h1', 'creatorWrapper a', 'metaData span', 'pretitle']) await readable(page, head.slice(0, -1) + '-' + part);
      for (const tool of ['.tool-add > span', '.tool-mix > span', '.tool-name > span']) await readable(page, tool);
    }),
    it('a dark playlist header keeps light text', 'header-dark', async (page) => {
      await settle(page, 400);
      assert.equal(await page.run('document.querySelector(".main-entityHeader-container").hasAttribute("data-tess-ink")'), false);
      const head = '[data-testid="playlist-page"] .main-entityHeader-';
      for (const part of ['title h1', 'creatorWrapper a', 'metaData span']) await readable(page, head.slice(0, -1) + '-' + part);
      assert.equal(await page.run('getComputedStyle(document.querySelector(".main-entityHeader-title h1")).color'), 'rgb(255, 255, 255)');
      for (const tool of ['.tool-add > span', '.tool-mix > span', '.tool-name > span']) await readable(page, tool);
    }),
    it('a confirmation from Spotify reads on Tess\'s dark glass', 'header-dark', async (page) => {
      await page.run('__fake.openDialog()');
      await settle(page, 200);
      for (const text of ['.GenericModal h2', '.GenericModal p', '.dialog-cancel']) await readable(page, text);
      await readable(page, '.dialog-delete > span', 3);
    }),
    it('pop-ups: menus, pickers, dialogs, tooltips and small messages share one glass', 'header-dark', async (page) => {
      await page.run('__fake.openPops()');
      assert.ok(await page.until('document.querySelectorAll("[data-tess-pop]").length === 3', 3000), 'the picker, the menu and the dialog are found');
      await settle(page, 400);
      const boxes = await page.run(`[...document.querySelectorAll('[data-tess-pop], #tess-menu')].filter((n) => n.matches('[data-tess-pop]')).map((n) => getComputedStyle(n).backgroundImage.split('(')[0] + ' ' + getComputedStyle(n).backdropFilter)`);
      assert.equal(new Set(boxes).size, 1, `one material: ${boxes}`);
      assert.match(boxes[0], /^linear-gradient blur/);
      // nothing inside paints a band, a footer or a scroll fade of its own
      const bands = await page.run(`[...document.querySelectorAll('[data-tess-pop] :is(.x1head, .x1foot, ul)')].map((n) => getComputedStyle(n)).filter((s) => s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none' || s.boxShadow !== 'none').length`);
      assert.equal(bands, 0, 'no darker header, grey footer or inner box');
      assert.equal(await page.run(`getComputedStyle(document.querySelector('#pop-add .x1scroll'), '::after').backgroundImage`), 'none', 'no fade band');
      assert.equal(await page.run('getComputedStyle(document.querySelector("#pop-add input")).borderTopLeftRadius'), '999px', 'the search field is the top bar\'s shape');
      const rings = '[...document.querySelectorAll("#pop-add .x1ring")]';
      assert.deepEqual(await page.run(`${rings}.map((n) => n.hasAttribute('data-tess-check') && getComputedStyle(n).backgroundImage !== 'none')`), [false, true], 'only the chosen circle is ticked');
      await page.run('document.querySelector("#pop-add [role=menuitemcheckbox]").setAttribute("aria-checked", "true")');
      assert.notEqual(await page.run(`getComputedStyle(${rings}[0]).backgroundImage`), 'none', 'a newly ticked row follows');
      assert.equal(await page.run('getComputedStyle(document.querySelector("#notistack-snackbar")).borderTopLeftRadius'), '999px');
      assert.equal(await page.run('getComputedStyle(document.querySelector("#pop-tip [role=tooltip]")).borderTopLeftRadius'), '10px');
      assert.equal(await page.run('document.querySelector(".ReactModal__Overlay").hasAttribute("data-tess-scrim")'), true);
      for (const text of ['#pop-add p', '#pop-add [role=menuitemcheckbox] > span', '#pop-menu [role=menuitem]', '#notistack-snackbar', '.ReactModal__Overlay h1']) await readable(page, text);
      // the light follows the playing cover
      const before = await page.run('getComputedStyle(document.querySelector("#context-menu")).backgroundImage');
      await page.run('document.documentElement.style.setProperty("--tess-accent", "rgb(255, 90, 40)")');
      assert.notEqual(await page.run('getComputedStyle(document.querySelector("#context-menu")).backgroundImage'), before);
      assert.equal(await page.run('document.querySelector(".ReactModal__Overlay input[type=checkbox] + span").hasAttribute("data-tess-check")'), false, 'a tick box Spotify shows is left as it is');
      if (process.env.SHOTS) {
        await page.run('document.documentElement.style.setProperty("--tess-accent", "rgb(120, 190, 255)"); document.querySelector("#pop-add [role=menuitemcheckbox]").setAttribute("aria-checked", "false")');
        await settle(page, 300);
        writeFileSync(join(process.env.SHOTS, 'popups.png'), await page.screenshot());
      }
    }),
    it('pop-ups: a hover card is one box, with its whole name and no fade', 'header-dark', async (page) => {
      await page.run('__fake.openHoverCard()');
      assert.ok(await page.until('document.querySelectorAll("[data-tess-tip]").length === 2', 3000), 'the card and the bare tooltip are found');
      await settle(page, 300);
      const inner = await page.run(`[...document.querySelectorAll('[data-tess-tip] :is(div, span)')].map((n) => getComputedStyle(n)).filter((s) => s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.maskImage !== 'none').length`);
      assert.equal(inner, 0, 'no second rectangle and no faded letter');
      assert.ok(await page.run(`[...document.querySelectorAll('#pop-card [role=tooltip] div div')].every((n) => n.scrollWidth <= n.clientWidth + 1)`), 'nothing is cut off');
      assert.ok(await page.run('document.querySelector("#pop-card .tippy-box").offsetWidth <= 320'), 'a long name wraps');
      await readable(page, '#pop-card [role=tooltip] span');
      if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, 'hover-card.png'), await page.screenshot());
    }),
    it('a light artist picture: Follow, shuffle and the Video switch stay readable', 'artist-light-video', async (page) => {
      await page.run('__fake.setPath("/artist/art1")');
      assert.ok(await page.until('document.querySelector(".tess-hero-switch") && document.documentElement.classList.contains("tess-hero-light")', 6000));
      await settle(page, 900);
      await readable(page, '.page-follow');
      await readable(page, '.page-shuffle', 3);
      await readable(page, '.tess-hero-switch button[aria-checked="true"]');
      await readable(page, '.tess-hero-switch button[aria-checked="false"]');
      await readable(page, '[data-testid="artist-page"] .main-entityHeader-headerText h1', 3);
    }),
    it('the artist name stays legible below a picture with a bright band', 'artist-band', async (page) => {
      await page.run('__fake.setPath("/artist/art1")');
      assert.ok(await page.until('document.querySelector(".tess-hero-bg")', 6000));
      await settle(page, 900);
      await readable(page, '[data-testid="artist-page"] .main-entityHeader-headerText h1', 3);
      await readable(page, '.page-follow');
    }),
    it('a light photo with a dark foot: the play row stays readable below the photo', 'artist-half', async (page) => {
      await page.run('__fake.setPath("/artist/art1")');
      assert.ok(await page.until('document.querySelector(".tess-hero-bg")', 6000));
      await settle(page, 900);
      await readable(page, '.page-follow');
      await readable(page, '.page-shuffle', 3);
      await readable(page, '[data-testid="artist-page"] .main-entityHeader-headerText h1', 3);
    }),
    it('the library hint and labels read on the panel', 'layout', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await settle(page, 400);
      await readable(page, '#tess-timeline .tt-search input', 4.5, '::placeholder');
      await readable(page, '#tess-timeline .tt-group');
      await readable(page, '#tess-timeline .tt-item:not(.here) small');
    }),
    it('a light cover lights the window without washing out the library', 'layout', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      await page.run('__fake.setTrack({ ...__fake.tracks.t2, metadata: { ...__fake.tracks.t2.metadata, image_xlarge_url: location.origin + "/art/light.svg" } })');
      assert.ok(await page.until('document.querySelector("#tess-bar .tb-art img").src.endsWith("/art/light.svg")', 3000));
      await settle(page, 700);
      await readable(page, '#tess-timeline .tt-search input', 4.5, '::placeholder');
      await readable(page, '#tess-timeline .tt-group');
      await readable(page, '#tess-timeline .tt-item:not(.here) small');
      assert.ok(await page.run('!!document.querySelector("#tess-ambient canvas.on")'), 'the window is lit by the cover');
    }),
    it('a light cover: the full-screen player and the bar stay readable', 'normal', async (page) => {
      await page.run('__fake.setTrack({ ...__fake.tracks.t2, metadata: { ...__fake.tracks.t2.metadata, image_xlarge_url: location.origin + "/art/light.svg" } })');
      await openPlayer(page);
      // the room's colours are held dark enough whatever the cover: read where the words are
      assert.ok(await page.until('document.querySelector("#tess-np .tn-cover img")?.src.endsWith("/art/light.svg")', 4000));
      await settle(page, 0);
      await readable(page, '#tess-np .tn-text h2');
      await readable(page, '#tess-np .tn-text p', 3);
      await readable(page, '#tess-np .tn-cur', 3);
    }),
    it('the Home button sits level with the search field', 'normal', async (page) => {
      await settle(page, 200);
      const off = await page.run(`(() => {
        const mid = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.top + r.height / 2; };
        return mid('#global-nav-bar button[aria-label="Home"]') - mid('#global-nav-bar form[role="search"]');
      })()`);
      assert.ok(Math.abs(off) <= 1, `Home is ${off}px off the search field's centre`);
    }),
    it('a long description stays under the Dial\'s covers and inside the Dial at 1440 wide', 'normal', async (page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      assert.ok(await page.until(`${homeRead} && document.querySelector('#tess-dial .td-cover')`, 6000));
      const gap = await page.run(`(async () => {
        const sub = document.querySelector('#tess-dial .td-sub');
        sub.textContent = 'A long description that says a great deal about what this playlist holds and why it is on your Dial today';
        await new Promise((r) => setTimeout(r, 700));
        const words = sub.getBoundingClientRect(), dial = document.getElementById('tess-dial').getBoundingClientRect();
        const covers = Math.max(...[...document.querySelectorAll('#tess-dial .td-cover')].map((c) => c.getBoundingClientRect().bottom));
        return { gap: words.top - covers, inside: words.left >= dial.left && words.right <= dial.right };
      })()`);
      assert.ok(gap.gap >= 8 && gap.inside, `the description clears the covers: ${JSON.stringify(gap)}`);
    }),

    // ---- the welcome and What's New (side A) and the walk round the real controls (side B), src/tour.js
    it('the welcome keeps the keyboard inside, the needle opens it and Escape leaves', 'welcome', async (page) => {
      assert.ok(await page.until('document.getElementById("tess-welcome")'));
      const inside = 'document.getElementById("tess-welcome").contains(document.activeElement)';
      assert.ok(await page.run(inside), 'it has the keyboard from the start');
      assert.ok(await page.run('document.getElementById("tess-welcome").classList.contains("dark")'), 'dark until the needle is down');
      await page.press('Enter');
      assert.ok(await page.until('document.getElementById("tess-welcome").classList.contains("lit")'), 'Enter drops the needle');
      assert.equal(await page.run(onScreen), 'needle', 'and does not skip past the welcome it opens');
      const seen = new Set();
      for (const name of [...SCREENS, 'done']) {
        assert.equal(await page.run(onScreen), name);
        const stops = await page.run('[...document.querySelectorAll("#tess-welcome :is(button, input, [tabindex=\'0\'])")].filter((n) => !n.closest("[inert]")).length');
        for (let n = 0; n < Math.min(stops + 1, 11); n++) {
          await page.press('Tab', n === stops);
          assert.ok(await page.run(inside), `Tab ${n} on ${name} stays inside`);
          assert.ok(await page.run('document.activeElement.checkVisibility({ visibilityProperty: true })'), `the keyboard is never on something unseen (${name})`);
          seen.add(await page.run('(({ className, dataset }) => dataset.v || dataset.key || dataset.line || dataset.dj || className)(document.activeElement)'));
        }
        if (name !== 'done') await page.run(nextScreen);
      }
      for (const control of ['ob-skip', 'ob-next', 'ob-back', 'canvas', 'sideLyrics', '2', 'ob-ring', 'ob-strip', 'ob-dj-skip', 'tess', 'ob-mini', 'ob-flipside']) assert.ok(seen.has(control), `Tab reaches ${control}: ${[...seen]}`);
      await page.press('Escape');
      assert.ok(await page.until('!document.getElementById("tess-welcome")', 1500));
      assert.equal(await page.run('localStorage.getItem("tess:onboarded")'), '1');
      assert.ok(await page.run('!!localStorage.getItem("tess:seen-release")'), 'a new user is not shown What\'s New next');
    }),
    it('every demonstration answers the pointer, and none of it reaches the account', 'welcome', async (page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      assert.ok(await page.until('document.getElementById("tess-welcome")'));
      const before = await page.run(ACCOUNT), { box, drag, click } = hands(page), title = 'document.querySelector("#tess-welcome h1").textContent';
      const ready = 'document.getElementById("tess-welcome").classList.contains("ready")';
      assert.equal(await page.run(ready), false);
      await wait(500);
      // let go short of the record: the arm goes back and nothing is lit
      const head = await box('#tess-welcome .tn-arm', 0.5, 0.9);
      await drag(head, [head[0] - 12, head[1]]);
      assert.ok(await page.run('document.getElementById("tess-welcome").classList.contains("dark")'), 'a needle let go in the air lands nowhere');
      await wait(1000);
      await drag(head, await box('#tess-welcome .ob-obj', 0.72, 0.68));
      assert.ok(await page.until(ready), 'the needle lights the room');
      assert.equal(await page.run(title), 'Welcome to Tess.');
      await page.run(nextScreen);
      const was = await page.run('document.querySelector("#tess-welcome .ob-choices [aria-checked=true]").dataset.v');
      await wait(1100);
      const [x, y] = await box('#tess-welcome .ob-turn');
      await drag([x - 60, y], [x + 130, y]);
      assert.ok(await page.until(`document.querySelector('#tess-welcome .ob-choices [aria-checked=true]').dataset.v !== '${was}'`), 'a drag flips to the next look');
      assert.ok(await page.run(ready));
      await page.run(nextScreen);
      await wait(700);
      await click('#tess-welcome [data-line="2"]');
      assert.ok(await page.until(ready));
      assert.ok(await page.until(`+getComputedStyle(document.querySelectorAll('#tess-welcome .ob-lyrics button')[2].firstElementChild).opacity > .9`, 3000), 'the clicked line lights');
      assert.ok(await page.run(`+getComputedStyle(document.querySelectorAll('#tess-welcome .ob-lyrics button')[3].lastElementChild).opacity < .5`), 'the next one waits');
      await page.run(nextScreen);
      await wait(900);
      const front = 'document.querySelector("#tess-welcome .ob-ring").getAttribute("aria-valuenow")', first = await page.run(front);
      const ring = await box('#tess-welcome .ob-ring', 0.6, 0.4);
      await drag(ring, [ring[0] - 260, ring[1]]);
      assert.notEqual(await page.run(front), first, 'the Dial turns');
      assert.ok(await page.run(ready));
      await page.run(nextScreen);
      await wait(700);
      await drag(await box('#tess-welcome .ob-strip', 0.3, 0.8), await box('#tess-welcome .ob-strip', 0.6, 0.8));
      assert.ok(+await page.run('document.querySelector("#tess-welcome .ob-strip").getAttribute("aria-valuenow")') > 20, 'the playlist follows the finger');
      assert.ok(await page.run(ready));
      await page.run(nextScreen);
      const said = 'document.querySelector("#tess-welcome .ob-djbar p").textContent';
      await click('#tess-welcome .ob-dj-skip');
      assert.equal(await page.run(ready), false, 'one skip is not two');
      await wait(700);
      await click('#tess-welcome .ob-dj-skip');
      assert.equal(await page.run(said), 'Two skips, so it changes direction');
      assert.ok(await page.run('document.querySelector("#tess-welcome .ob-under").textContent.includes("Still in development.")'));
      await page.run('document.querySelector("#tess-welcome [data-dj=spotify]").click()');
      assert.ok(await page.run('document.querySelector("#tess-welcome .ob-dj-skip").disabled'));
      await page.run(nextScreen);
      await wait(900);
      const from = await box('#tess-welcome .ob-mini');
      await drag(from, [from[0] - 160, from[1] - 90]);
      await settle(page, 0);
      const to = await box('#tess-welcome .ob-mini');
      assert.ok(from[0] - to[0] > 120 && from[1] - to[1] > 60, 'the little player stays where it is put');
      assert.ok(await page.run(ready));
      await drag(to, [-300, -300]);
      await settle(page, 0);
      assert.ok((await box('#tess-welcome .ob-mini', 0, 0)).every((v) => v >= 0), 'and cannot be thrown out of the window');
      assert.equal(await page.run(ACCOUNT), before, 'nothing was played, paused, sought or saved');
    }),
    it('the tour saves what is chosen in it, works by keys alone and leaves nothing running', 'welcome', async (page) => {
      assert.ok(await page.until('document.getElementById("tess-welcome")'));
      await page.press('ArrowRight');
      await page.press('ArrowRight');
      assert.equal(await page.run(onScreen), 'look');
      await page.run('document.querySelector("#tess-welcome [data-v=vinyl]").click()');
      assert.ok(await page.until('document.querySelector("#tess-welcome .ob-obj").dataset.look === "vinyl"'));
      await page.run('document.querySelector("#tess-welcome [data-v=vinyl]").focus()');
      await page.press('ArrowLeft');
      assert.equal(await page.run('document.activeElement.dataset.v'), 'canvas', 'arrows choose between the looks');
      assert.equal(await page.run(onScreen), 'look', 'and do not leave the screen');
      await page.run('document.querySelector("#tess-welcome [data-v=vinyl]").click()');
      for (const [name, control, key] of [['dial', '.ob-ring', 'ArrowRight'], ['run', '.ob-strip', 'ArrowLeft'], ['mini', '.ob-mini', 'ArrowUp']]) {
        for (let n = 0; n < 8 && await page.run(onScreen) !== name; n++) await page.run(nextScreen);
        await page.run(`document.querySelector('#tess-welcome ${control}').focus()`);
        await page.press(key);
        assert.equal(await page.run(onScreen), name);
        assert.ok(await page.run('document.getElementById("tess-welcome").classList.contains("ready")'), `${name} answers the arrows`);
      }
      await page.run(nextScreen);
      await page.run('document.querySelector("#tess-welcome [data-key=circadian]").click()');
      await page.run(nextScreen);
      await page.run(nextScreen);
      assert.ok(await page.until('!document.getElementById("tess-welcome")', 1500));
      const saved = await page.run('JSON.parse(localStorage.getItem("tess:settings"))');
      assert.equal(saved.npStyle, 'vinyl');
      assert.equal(saved.circadian, false);
      assert.ok(await page.run('document.getElementById("tess-np").classList.contains("vinyl")'), 'the player took it');
      // the keys are Spotify's again
      assert.ok(await page.run('document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }))'));
      assert.equal(await page.run('document.getAnimations().filter((a) => a.effect?.target?.closest?.("#tess-welcome")).length'), 0);
    }),
    it('the tour comes to rest on every screen', 'welcome', async (page) => {
      assert.ok(await page.until('document.getElementById("tess-welcome")'));
      const endless = `document.getAnimations().filter((a) => a.effect.target?.closest?.('#tess-welcome') && a.effect.getComputedTiming().iterations === Infinity).length`;
      await page.run(`(() => { window.__frames = 0; const real = window.requestAnimationFrame; window.requestAnimationFrame = (fn) => real((t) => { if (/chase|put/.test(fn.name)) __frames++; fn(t); }); })()`);
      await page.run(nextScreen);
      for (const name of [...SCREENS, 'done']) {
        assert.equal(await page.run(onScreen), name);
        assert.equal(await page.run(endless), 0, `${name} has nothing that moves for ever`);
        if (name === 'dial') {
          await page.run('document.querySelector("#tess-welcome .ob-ring").focus()');
          await page.press('ArrowRight');
          let last = -1;
          assert.ok(await page.until('__frames > 3'), 'the Dial settles over some frames');
          for (let n = 0; n < 30 && last !== await page.run('__frames'); n++) { last = await page.run('__frames'); await wait(300); }
          assert.equal(await page.run('__frames'), last, 'then asks for no more');
        }
        if (name !== 'done') await page.run(nextScreen);
      }
    }),
    ...[[900, 640], [640, 520]].map(([width, height]) => it(`the tour fits a ${width}x${height} window`, 'welcome', async (page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      assert.ok(await page.until('document.getElementById("tess-welcome")'));
      await page.run(nextScreen);
      for (const name of [...SCREENS, 'done']) {
        assert.equal(await page.run(onScreen), name);
        // This is a layout check. The preceding test watches the actual motion through to rest.
        await page.run(`document.getElementById('tess-welcome').getAnimations({ subtree: true })
          .filter(a => a.effect.getComputedTiming().endTime < Infinity).forEach(a => a.finish())`);
        await page.run(oneFrame);
        const bad = await page.run(`(() => {
          const sheet = document.getElementById('tess-welcome'), words = sheet.querySelector('.ob-words').getBoundingClientRect(), line = sheet.querySelector('.ob-line').getBoundingClientRect();
          const shown = (n) => { const r = n.getBoundingClientRect(); return r.width && r.height && n.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && r; };
          const cut = [...sheet.querySelectorAll('.ob-words :is(h1, p, button, label), .ob-scene.on :is(button, .ob-cap b), .ob-skip')].filter((n) => { const r = shown(n); return r && (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight); });
          const under = [...sheet.querySelectorAll('.ob-scene.on :is(button, .ob-ring, .ob-cap, .ob-strip, .ob-djbar, .ob-app), .ob-skip')].filter((n) => { const r = shown(n); return r && r.left < words.right && r.right > words.left && r.bottom > words.top + 1 && r.top < words.bottom; });
          return [...cut.map((n) => 'cut ' + n.tagName + '.' + n.className), ...under.map((n) => 'under the words ' + n.tagName + '.' + n.className), ...(words.bottom > line.top ? ['words over the line'] : [])];
        })()`);
        assert.deepEqual(bad, [], `${name}: nothing covers the words or is cut off`);
        if (name !== 'done') await page.run(nextScreen);
      }
    })),
    it('the tour holds still when the Mac asks for less motion', 'welcome', async (page) => {
      assert.ok(await page.until('document.getElementById("tess-welcome")'));
      const moving = `document.getAnimations().filter((a) => a.effect.target?.closest?.("#tess-welcome") && a.playState === "running").map((a) => a.effect.target.className + " " + (a.effect.pseudoElement || "") + " " + (a.animationName || a.transitionProperty))`;
      await page.run(nextScreen);
      assert.ok(await page.until('document.getElementById("tess-welcome").classList.contains("lit")'));
      for (const name of SCREENS) {
        assert.equal(await page.run(onScreen), name);
        if (name === 'look') await page.run('document.querySelector("#tess-welcome [data-v=canvas]").click()');
        if (name === 'dj') await page.run('document.querySelector("#tess-welcome .ob-dj-skip").click()');
        assert.deepEqual(await page.run(moving), [], name);
        await page.run(nextScreen);
      }
    }, { reduced: true }),
    it('with nothing playing the tour still works', 'nothing-playing', async (page) => {
      await page.run('__tess.debug.whatsNew()');
      assert.ok(await page.until('document.getElementById("tess-welcome")'));
      for (let n = 0; n < 12 && await page.run('!!document.getElementById("tess-welcome") && !document.querySelector("#tess-welcome.bye")'); n++) await page.run(nextScreen);
      assert.ok(await page.until('!document.getElementById("tess-welcome")', 1500));
    }),
    it('the welcome leaves out a song whose cover will not load', 'welcome', async (page) => {
      assert.ok(await page.until('document.getElementById("tess-welcome")', 14000));
      await page.run(`(() => {
        Spicetify.Player.data.nextItems = ['f', 'gone', 'h'].map((n) => ({ uri: 'spotify:track:' + n, metadata: { title: n, artist_name: 'x', image_url: location.origin + (n === 'gone' ? '/no-such-cover.jpg' : '/art/' + n + '.svg') } }));
        for (const redraw of Spicetify.Player.eventListeners.songchange) redraw({ data: Spicetify.Player.data });
      })()`);
      assert.ok(await page.until(`document.querySelector('#tess-welcome .ob-cover img[src*="/art/h"]') && !document.querySelector('#tess-welcome img[src*="no-such-cover"]')`, 5000));
      assert.deepEqual(await page.run(`[...document.querySelectorAll('#tess-welcome img[src]')].filter((i) => i.complete && !i.naturalWidth).map((i) => i.src)`), []);
    }),
    it('side B lights real controls, answers when they are tried and puts things back', 'normal', async (page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await settle(page, 600);
      const { box, drag, click } = hands(page);
      await page.run('__fake.setPath("/playlist/pl1")');
      const before = await page.run(ACCOUNT);
      await page.run('__tess.debug.guide()');
      const visited = [], tried = 'document.getElementById("tess-guide").classList.contains("tried")';
      for (let n = 0; n < 18; n++) {
        assert.ok(await page.until(`!document.getElementById("tess-guide") || ${stepReady}`, 9000), `after ${visited.at(-1)}`);
        const id = await page.run(stepAt);
        if (!id) break;
        visited.push(id);
        assert.ok(await page.run(`(() => { const r = document.querySelector('#tess-guide .tg-card').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`), `the card for ${id} is inside the window`);
        // a press anywhere on the lit control, which would play, pause or navigate if it got through
        if (!['open', 'full'].includes(id)) { const [x, y] = await box('#tess-guide .tg-spot'); await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); }
        if (id === 'dial') { const [x, y] = await box('#tess-dial .td-wheel', 0.6, 0.7); await drag([x, y], [x - 240, y]); assert.ok(await page.until(tried), 'turning the real Dial is noticed'); }
        if (id === 'menu') {
          const [x, y] = await box('#tess-guide .tg-spot');
          for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'right', clickCount: 1 });
          assert.ok(await page.until(tried), 'a right-click is noticed');
          assert.ok(await page.run('!document.getElementById("tess-menu")?.checkVisibility()'), 'and opens nothing');
        }
        if (id === 'search') {
          for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'k', code: 'KeyK', modifiers: 4 });
          assert.ok(await page.until(tried), 'the shortcut is noticed');
          assert.ok(await page.run('!document.querySelector("#tess-spot")?.checkVisibility()'), 'and opens nothing');
        }
        if (id === 'open') { await click('#tess-bar .tb-art'); assert.ok(await page.until(`${stepAt} === 'full'`), 'the real cover opens the real player'); continue; }
        if (id === 'full') { await page.run('document.querySelector("#tess-guide .tg-show").click()'); assert.ok(await page.until(tried), 'Show me changes the look'); }
        await page.press('ArrowRight');
      }
      for (const id of ['dial', 'dj', 'library', 'menu', 'search', 'bar', 'mini', 'open', 'full', 'lyrics', 'queue', 'end']) assert.ok(visited.includes(id), `${id} is shown (${visited})`);
      assert.ok(await page.until('!document.getElementById("tess-guide")', 1500));
      assert.equal(await page.run(ACCOUNT), before, 'nothing was played, paused or changed');
      assert.ok(await page.run('!document.getElementById("tess-np").classList.contains("open")'), 'the player is closed again');
      assert.equal(await page.run('__fake.state.path'), '/playlist/pl1', 'back where it started');
      assert.equal(await page.run('document.querySelectorAll(".tg-peek").length'), 0);
    }),
    it('side B passes over what is not there, and Escape or Leave ends it', 'normal', async (page) => {
      await settle(page, 600);
      await page.run('document.getElementById("tess-timeline").remove()');
      await page.run('__tess.debug.guide()');
      const visited = [];
      for (let n = 0; n < 16; n++) {
        assert.ok(await page.until(`!document.getElementById("tess-guide") || ${stepReady}`, 9000));
        const id = await page.run(stepAt);
        if (!id || visited.includes(id)) break;
        visited.push(id);
        if (id === 'bar') break;
        await page.run('document.querySelector("#tess-guide .tg-next").click()');
      }
      assert.ok(!visited.includes('library') && !visited.includes('menu') && visited.includes('bar'), `${visited}`);
      await page.press('Escape');
      assert.ok(await page.until('!document.getElementById("tess-guide")', 1500));
      await page.run('__tess.debug.guide()');
      assert.ok(await page.until(stepReady, 8000));
      await page.run('document.querySelector("#tess-guide .tg-skip").click()');
      assert.ok(await page.run('!document.getElementById("tess-guide")'));
      assert.ok(await page.run('document.body.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }))'), 'the keys are Spotify\'s again');
    }),
    it('side B: Back with nowhere to go never leaves the window dark', 'normal', async (page) => {
      await settle(page, 600);
      // while the first step is still being looked for
      await page.run('__tess.debug.guide()');
      assert.equal(await page.run(stepReady), false, 'the first step is not up yet');
      await page.press('ArrowLeft');
      assert.ok(await page.until(`${stepReady} && ${stepAt} === 'dial'`, 5000), 'the first step still arrives');
      await page.press('ArrowRight');
      assert.ok(await page.until(`${stepReady} && ${stepAt} !== 'dial'`, 9000));
      const second = await page.run(stepAt);
      // the only step before this one has gone from the page since
      await page.run('document.getElementById("tess-dial").style.display = "none"');
      await page.run('document.querySelector("#tess-guide .tg-back").click()');
      assert.equal(await page.run(stepReady), false, 'it looks for the step before');
      assert.ok(await page.until(`${stepReady} && ${stepAt} === '${second}'`, 5000), 'and comes back to where it was');
      assert.ok(await page.run('document.querySelector("#tess-guide .tg-back").hidden'), 'Back is not offered again');
      await page.press('ArrowLeft');
      await settle(page, 200);
      assert.ok(await page.run(stepReady), 'and the key changes nothing');
    }),
    it('unloading Tess while side A fades never starts side B', 'welcome', async (page) => {
      assert.ok(await page.until('document.getElementById("tess-welcome")', 14000));
      for (let n = 0; n < 12 && await page.run(onScreen) !== 'done'; n++) await page.run(nextScreen);
      await page.run('document.querySelector("#tess-welcome .ob-flipside").click()');
      assert.ok(await page.until('document.querySelector("#tess-welcome.bye")', 4000), 'the sheet is fading');
      await page.run('__tess.dispose()');
      assert.ok(await page.run('!document.getElementById("tess-welcome")'), 'the sheet goes with Tess');
      await settle(page, 700);
      assert.ok(await page.run('!document.getElementById("tess-guide")'), 'side B does not start');
      assert.ok(await page.run('document.body.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true }))'), 'and nothing holds the page');
    }),
    it('What\'s New is side A, shown once, and flips to side B', 'whatsnew-auto', async (page) => {
      assert.ok(await page.until('document.getElementById("tess-welcome")?.dataset.kind === "update"'));
      assert.equal(await page.run('document.querySelectorAll("#tess-welcome .ob-line i").length'), 9);
      await page.press('Enter');
      assert.ok(await page.until('document.querySelector("#tess-welcome h1").textContent === "Welcome to Tess 3."'));
      for (let n = 0; n < 8; n++) await page.press('ArrowRight');
      assert.equal(await page.run(onScreen), 'done');
      await page.run('document.querySelector("#tess-welcome .ob-flipside").click()');
      assert.ok(await page.until(stepReady, 9000), 'the record turns over to side B');
      assert.ok(await page.run('!document.getElementById("tess-welcome")'));
      await page.press('Escape');
      const again = page.loaded();
      await page.send('Page.navigate', { url: await page.run('location.href + "&keep=1"') });
      await again;
      assert.ok(await page.until('window.__tessReady', 14000));
      await wait(500);
      assert.ok(await page.run('!document.getElementById("tess-welcome")'), 'closed once, it does not come back');
    }),
    it('Tess 3 gives everyone the whole welcome once, whatever they saw or turned off before, and keeps their settings', 'whatsnew-auto', async (page) => {
      const kept = { circadian: false, sideLyrics: false, artistVideo: true, npStyle: 'vinyl', coverVideo: false, updateNotes: false };
      const reload = async () => {
        const again = page.loaded();
        await page.send('Page.navigate', { url: await page.run('(() => { const u = new URL(location.href); u.searchParams.set("keep", "1"); u.searchParams.set("n", Date.now()); return u.href; })()') });
        await again;
        assert.ok(await page.until('window.__tessReady', 14000));
      };
      const saved = async () => { const all = await page.run('JSON.parse(localStorage.getItem("tess:settings"))'); return Object.fromEntries(Object.keys(kept).map((k) => [k, all[k]])); };
      // someone who took the last tour, and then pressed Never show again on an update card
      await page.run(`localStorage.setItem('tess:settings', ${JSON.stringify(JSON.stringify(kept))}); localStorage.setItem('tess:seen-release', 'redesign-2026-12')`);
      await reload();
      assert.ok(await page.until('document.getElementById("tess-welcome")', 4000), 'they get it too');
      assert.ok(await page.run('!document.querySelector("#tess-welcome .ob-never")'), 'and are not asked again what they have already turned off');
      const visited = [];
      for (let n = 0; n < 12; n++) {
        const at = await page.run(onScreen);
        if (!visited.includes(at)) visited.push(at);
        if (at === 'window') {
          assert.deepEqual(await page.run('Object.fromEntries([...document.querySelectorAll("#tess-welcome input[data-key]")].map((n) => [n.dataset.key, n.checked]))'), { circadian: false, artistVideo: true, sideLyrics: false }, 'the switches stand where they were left');
          if (process.env.SHOTS) { await settle(page, 1500); writeFileSync(join(process.env.SHOTS, 'tess3-switches.png'), await page.screenshot()); }
        }
        if (at === 'done') break;
        await page.press('ArrowRight');
      }
      assert.deepEqual(visited, ['needle', 'look', 'lyrics', 'dial', 'run', 'dj', 'mini', 'window', 'done']);
      assert.ok(await page.run('document.querySelector("#tess-welcome .ob-flipside").checkVisibility()'), 'side B is offered');
      assert.equal(await page.run('document.getElementById("tess-update")'), null, 'no card on top of it');
      await page.press('Escape');
      assert.ok(await page.until('!document.getElementById("tess-welcome")', 1500));
      assert.deepEqual(await saved(), kept, 'nothing they had chosen changed');
      await reload();
      await settle(page, 500);
      assert.equal(await page.run('document.querySelector("#tess-welcome, #tess-update")'), null, 'closed once, neither comes back');
      assert.deepEqual(await saved(), kept);
    }, { first: 'window.__tessVersion = "3.0.0";' }),
    it('both sides are found again by searching for tess', 'normal', async (page) => {
      const pick = async (name) => {
        await page.run('document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true, cancelable: true }))');
        assert.ok(await page.until('document.querySelector("#tess-spot input")'));
        await page.run('(() => { const i = document.querySelector("#tess-spot input"); i.value = "tess"; i.dispatchEvent(new Event("input", { bubbles: true })); })()');
        const row = `[...document.querySelectorAll('#tess-spot .ts-results *')].find((n) => n.childElementCount === 0 && n.textContent === ${JSON.stringify(name)})`;
        assert.ok(await page.until(row, 3000), `${name} is offered`);
        await page.run(`${row}.click()`);
      };
      await pick('Show me around Tess');
      assert.ok(await page.until(stepReady, 9000));
      await page.press('Escape');
      await pick('Play with Tess');
      assert.ok(await page.until('document.getElementById("tess-welcome")'));
      await page.press('Escape');
      assert.ok(await page.until('!document.getElementById("tess-welcome")', 1500));
    }),

    it('unloading Tess ends its wait for the account name', 'no-userapi', async (page) => {
      await page.run(`window.asked = 0; __tessHome.dispose(); __tess.dispose();
        Spicetify.Platform.UserAPI = { getUser: async () => { asked++; return { displayName: 'Alex Test', username: 'alex_test' }; } }`);
      await wait(1200);
      assert.equal(await page.run('asked'), 0);
    }),
    // Artist video may answer after Tess has been unloaded.
    ...[
      ['artist-video', '/artist/art1', '.tess-hero-switch', '.tess-hero-switch, .tess-hero-video, .tess-hero-made, .tess-hero-bg'],
    ].flatMap(([scenario, path, piece, pieces]) => {
      const there = `document.querySelectorAll('${pieces}').length`;
      const unload = '__tess.dispose(); __tessHome.dispose(); __tessPlaylist.dispose()';
      const open = async (page) => {
        await page.run(`__fake.setPath('${path}')`);
        assert.ok(await page.until('__fake.waiting() > 0'), 'Tess asks');
        await wait(1500);
      };
      return [
        it(`${scenario}: shows once answered, and unloading Tess removes it`, scenario, async (page) => {
          await open(page);
          await page.run('__fake.answer()');
          assert.ok(await page.until(`document.querySelector('${piece}')`), 'it shows');
          await page.run(unload);
          assert.equal(await page.run(there), 0);
        }),
        it(`${scenario}: an answer after Tess is unloaded changes nothing`, scenario, async (page) => {
          await open(page);
          await page.run(unload);
          await page.run('__fake.answer()');
          await wait(1500);
          assert.equal(await page.run(there), 0);
          assert.equal(await page.run('document.documentElement.className'), '');
        }),
      ];
    }),
    // Artist header video (#178): the still shows at once, the video streams from its first segment, reopening is
    // cached within a fixed memory budget, and leaving or choosing Photo cancels what is still downloading.
    ...(() => {
      const segs = '__fake.logs.filter((l) => l.startsWith("fetch.seg")).length';
      const lookups = '__fake.logs.filter((l) => l.startsWith("GraphQL.Request queryArtistOverview")).length';
      const manifests = '__fake.logs.filter((l) => l.startsWith("CosmosAsync.get") && l.includes("/manifests/")).length';
      const startHero = `(() => {
        window.__m = { t0: performance.now(), picture: null, play: null, segAtPlay: null };
        const tick = () => {
          const bg = document.querySelector('.tess-hero-made .tess-hero-bg');
          if (bg && parseFloat(getComputedStyle(bg).opacity) > 0.9 && bg.checkVisibility() && window.__m.picture == null) {
            window.__m.picture = performance.now() - window.__m.t0;
          }
          const v = document.querySelector('.tess-hero-video.ready');
          if (v && window.__m.play == null) {
            window.__m.play = performance.now() - window.__m.t0;
            window.__m.segAtPlay = __fake.logs.filter((l) => l.startsWith('fetch.seg')).length;
          }
          if (window.__m.picture == null || window.__m.play == null) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        const auto = setInterval(() => { if (__fake.waiting()) { clearInterval(auto); __fake.answer(); } }, 5);
        __fake.setPath('/artist/art1');
      })()`;
      return [
        it('artist-video: the still shows at once and the video starts on its first segment', 'artist-video', async (page) => {
          await page.run(startHero);
          assert.ok(await page.until('window.__m.play != null', 1200), 'the video becomes playable before the clip is all in');
          assert.ok(await page.until('__fake.logs.includes("MediaSource.endOfStream")', 3000), 'the rest streams in behind it');
          const m = await page.run(`(() => {
            const logs = __fake.logs;
            return { ...window.__m, total: ${segs}, loop: document.querySelector('.tess-hero-video')?.loop,
              playAt: logs.findIndex((l) => l.startsWith('video.play')),
              lastSegAt: logs.map((l) => l.startsWith('fetch.seg')).lastIndexOf(true) };
          })()`);
          assert.ok(m.picture != null && m.picture < m.play, `the still is up before the video (still ${Math.round(m.picture)} ms, video ${Math.round(m.play)} ms)`);
          assert.ok(m.playAt > 0 && m.playAt < m.lastSegAt, 'playback starts before the remaining segments are fetched');
          assert.equal(m.total, 5, 'all five segments are fetched eventually');
          assert.equal(m.loop, true, 'the finished clip loops');
        }),
        it('artist-video: the video waits for a frame before fading in', 'artist-video', async (page) => {
          await page.run(`(() => {
            __fake.autoVideoReady = false;
            const auto = setInterval(() => { if (__fake.waiting()) { clearInterval(auto); __fake.answer(); } }, 5);
            __fake.setPath('/artist/art1');
          })()`);
          assert.ok(await page.until('document.querySelector(".tess-hero-video") && __fake.blobUrls.open.size === 1', 2500), 'the video is attached');
          assert.ok(await page.until('__fake.logs.some((l) => l.startsWith("video.play"))', 1500), 'playback started');
          const before = await page.run(`({ ready: !!document.querySelector('.tess-hero-video.ready'), videoReady: document.querySelector('.tess-hero-bg')?.classList.contains('video-ready'), still: parseFloat(getComputedStyle(document.querySelector('.tess-hero-bg')).opacity) > 0.9, state: document.querySelector('.tess-hero-video').readyState })`);
          assert.equal(before.state, 0, 'no decoded frame yet');
          assert.equal(before.ready, false, 'not faded in before a frame is ready');
          assert.equal(before.videoReady, false, 'the still keeps the slow zoom');
          assert.equal(before.still, true, 'the still is shown');
          await page.run('__fake.markVideoReady(document.querySelector(".tess-hero-video"))');
          assert.ok(await page.until('document.querySelector(".tess-hero-video.ready") && document.querySelector(".tess-hero-bg").classList.contains("video-ready")', 800), 'fades in once ready');
        }),
        it('artist-video: a stream that fails before the header mounts is not shown', 'artist-video', async (page) => {
          await page.run(`(() => {
            __fake.failSegAt = 3;
            const auto = setInterval(() => { if (__fake.waiting()) { clearInterval(auto); __fake.answer(); } }, 5);
            __fake.setPath('/artist/art1');
            document.querySelector('.before-scroll-node .artist-bg')?.remove();
            document.querySelector('[data-testid="artist-page"] .main-entityHeader-container img')?.remove();
          })()`);
          assert.ok(await page.until('__fake.blobUrls.created === 1 && __fake.blobUrls.open.size === 0 && __fake.logs.some((l) => l.startsWith("MediaSource.revoke"))', 2500), 'the stream fails and frees its URL before mount');
          await page.run(`(() => {
            const holder = document.querySelector('.before-scroll-node');
            const div = document.createElement('div');
            div.className = 'artist-bg';
            div.style.backgroundImage = "url('/art/artist1.svg')";
            holder.appendChild(div);
          })()`);
          assert.ok(await page.until('document.querySelector(".tess-hero-bg") && document.querySelector(".tess-hero-switch")', 2500), 'the header mounts');
          await page.run(oneFrame);
          const state = await page.run(`({ ready: !!document.querySelector('.tess-hero-video.ready'), videoReady: document.querySelector('.tess-hero-bg')?.classList.contains('video-ready'), src: document.querySelector('.tess-hero-video')?.src || '' })`);
          assert.equal(state.ready, false, 'the failed video is not marked ready');
          assert.equal(state.videoReady, false, 'the header stays on the still');
          assert.equal(state.src, '', 'no source is attached');
        }),
        it('artist-video: rerunning the same artist keeps the running video', 'artist-video', async (page) => {
          await page.run(startHero);
          assert.ok(await page.until('window.__m.play != null && __fake.logs.includes("MediaSource.endOfStream")', 3500), 'the video loads');
          const before = await page.run(`(() => {
            window.__v = document.querySelector('.tess-hero-video');
            return { created: __fake.blobUrls.created, plays: __fake.logs.filter((l) => l.startsWith('video.play')).length, url: window.__v._tessUrl };
          })()`);
          await page.run('document.querySelector(".tess-hero-switch [data-v=video]").click()');
          await page.run('__tess.debug.onRoute()');
          await settle(page, 0);
          const after = await page.run(`({ same: document.querySelector('.tess-hero-video') === window.__v, url: document.querySelector('.tess-hero-video')?._tessUrl, created: __fake.blobUrls.created, plays: __fake.logs.filter((l) => l.startsWith('video.play')).length, ready: document.querySelector('.tess-hero-video')?.classList.contains('ready'), videoReady: document.querySelector('.tess-hero-bg')?.classList.contains('video-ready'), open: __fake.blobUrls.open.size })`);
          assert.equal(after.same, true, 'the same video element stays attached');
          assert.equal(after.url, before.url, 'its blob URL is kept');
          assert.equal(after.created, before.created, 'no new video URL is made');
          assert.equal(after.plays, before.plays, 'playback is not restarted');
          assert.equal(after.ready, true, 'the video stays ready');
          assert.equal(after.videoReady, true, 'the header keeps the video');
          assert.equal(after.open, 1, 'the existing URL stays open');
        }),
        it('artist-video: a lost Photo/Video switch comes back without restarting the video', 'artist-video', async (page) => {
          await page.run(startHero);
          assert.ok(await page.until('window.__m.play != null && __fake.logs.includes("MediaSource.endOfStream")', 3500), 'the video loads');
          await page.run('window.__v = document.querySelector(".tess-hero-video"); document.querySelector(".tess-hero-switch").remove(); __tess.debug.onRoute()');
          assert.ok(await page.until('document.querySelectorAll(".tess-hero-switch").length === 1', 1500), 'the switch is back');
          assert.equal(await page.run('document.querySelector(".tess-hero-video") === window.__v && __fake.blobUrls.created'), 1, 'the video was left alone');
          await page.run('document.querySelector(".tess-hero-switch [data-v=photo]").click()');
          assert.ok(await page.until('!document.querySelector(".tess-hero-video")', 1000), 'and the switch works');
        }),
        it('artist-video: a real artist or Photo/Video change restarts the header video', 'artist-video', async (page) => {
          await page.run(startHero);
          assert.ok(await page.until('window.__m.play != null && __fake.logs.includes("MediaSource.endOfStream")', 3500), 'the video loads');
          const first = await page.run(`({ v: (window.__v1 = document.querySelector('.tess-hero-video')), created: __fake.blobUrls.created })`);
          await page.run('document.querySelector(".tess-hero-switch [data-v=photo]").click()');
          assert.ok(await page.until('__fake.blobUrls.open.size === 0 && !document.querySelector(".tess-hero-video")', 1000), 'Photo removes the video');
          await page.run('document.querySelector(".tess-hero-switch [data-v=video]").click()');
          assert.ok(await page.until('document.querySelector(".tess-hero-video.ready") && __fake.blobUrls.open.size === 1', 2000), 'Video starts again');
          assert.ok(await page.run(`document.querySelector('.tess-hero-video') !== window.__v1 && __fake.blobUrls.created > ${first.created}`), 'a new stream is made');
          await page.run(`(() => {
            const auto = setInterval(() => { if (__fake.waiting()) { clearInterval(auto); __fake.answer(); } }, 5);
            window.__v2 = document.querySelector('.tess-hero-video');
            __fake.setPath('/artist/art2');
          })()`);
          assert.ok(await page.until('document.querySelector(".tess-hero-video.ready") && document.querySelector(".tess-hero-video") !== window.__v2', 2500), 'another artist gets a new video');
          assert.equal(await page.run('__fake.blobUrls.open.size'), 1, 'only the new URL is open');
        }),
        it('artist-video: a rerun starts a video that never began', 'artist-video', async (page) => {
          await page.run(`window.__gql = Spicetify.GraphQL; Spicetify.GraphQL = undefined; __fake.setPath('/artist/art1')`);
          assert.ok(await page.until('document.querySelector(".tess-hero-bg")', 1500), 'the still header is up');
          assert.ok(!await page.run('!!document.querySelector(".tess-hero-video")'));
          await page.run(`(() => {
            Spicetify.GraphQL = window.__gql;
            const auto = setInterval(() => { if (__fake.waiting()) { clearInterval(auto); __fake.answer(); } }, 5);
            __tess.debug.onRoute();
          })()`);
          assert.ok(await page.until('document.querySelector(".tess-hero-video.ready")', 2500), 'the video starts on the retry');
        }),
        it('artist-video: opening the same artist again is near instant with no new download', 'artist-video', async (page) => {
          await page.run(startHero);
          assert.ok(await page.until('window.__m.play != null && __fake.logs.includes("MediaSource.endOfStream")', 3500), 'the first open finishes');
          const before = await page.run(`({ qa: ${lookups}, manifests: ${manifests}, segs: ${segs} })`);
          await page.run('__fake.setPath("/")');
          await wait(150);
          await page.run(startHero);
          assert.ok(await page.until('window.__m.play != null', 1000), 'the second open plays from remembered data');
          const after = await page.run(`({ ...window.__m, qa: ${lookups}, manifests: ${manifests}, segs: ${segs}, waiting: __fake.waiting() })`);
          assert.equal(after.qa, before.qa, 'the artist lookup was remembered');
          assert.equal(after.manifests, before.manifests, 'the manifest was remembered');
          assert.equal(after.segs, before.segs, 'the downloaded segments were reused');
          assert.ok(after.picture != null && after.picture <= after.play, 'the still is there first again');
          assert.equal(after.waiting, 0, 'nothing is left waiting on Spotify');
        }),
        it('artist-video: leaving the page stops the remaining segment downloads', 'artist-video', async (page) => {
          await page.run(startHero);
          assert.ok(await page.until(`${segs} >= 1`, 1500), 'the first segment is requested');
          await page.run('__fake.setPath("/")');
          await wait(80);
          const at = await page.run(segs);
          await wait(1200);
          assert.equal(await page.run(segs), at, 'no more segments are fetched after leaving');
        }),
        it('artist-video: choosing Photo stops downloads and is remembered; Video still works', 'artist-video', async (page) => {
          await page.run(startHero);
          assert.ok(await page.until('document.querySelector(".tess-hero-switch [data-v=photo]")', 2000), 'the switch shows');
          assert.ok(await page.until(`${segs} >= 1`, 1500), 'downloads have started');
          await page.run('document.querySelector(".tess-hero-switch [data-v=photo]").click()');
          await wait(80);
          const at = await page.run(segs);
          await wait(1200);
          assert.equal(await page.run(segs), at, 'choosing Photo stops the rest');
          assert.equal(await page.run('JSON.parse(localStorage.getItem("tess:heroPref") || "{}")["spotify:artist:art1"]'), 'photo');
          assert.ok(await page.run('!document.querySelector(".tess-hero-video")'), 'the video is gone');
          assert.ok(await page.run('parseFloat(getComputedStyle(document.querySelector(".tess-hero-bg")).opacity) > 0.9'), 'the still stays');
          await page.run('document.querySelector(".tess-hero-switch [data-v=video]").click()');
          assert.ok(await page.until('document.querySelector(".tess-hero-video.ready")', 2500), 'Video still works');
          assert.equal(await page.run('JSON.parse(localStorage.getItem("tess:heroPref") || "{}")["spotify:artist:art1"]'), undefined);
        }),
        it('artist-video: leaving after the video loads revokes its blob URL', 'artist-video', async (page) => {
          await page.run(startHero);
          assert.ok(await page.until('window.__m.play != null && __fake.logs.includes("MediaSource.endOfStream")', 3500), 'the video loads');
          assert.ok(await page.run('__fake.blobUrls.created === 1 && __fake.blobUrls.open.size === 1'), 'one blob URL is open');
          await page.run('__fake.setPath("/")');
          assert.ok(await page.until('__fake.blobUrls.open.size === 0', 800), 'leaving revokes the blob URL');
          assert.equal(await page.run('__fake.blobUrls.revoked'), 1);
        }),
        it('artist-video: leaving mid-download stops and revokes its blob URL', 'artist-video', async (page) => {
          await page.run(startHero);
          assert.ok(await page.until('__fake.blobUrls.open.size === 1 && __fake.logs.filter((l) => l.startsWith("fetch.seg")).length >= 1', 1500), 'the video is loading');
          await page.run('__fake.setPath("/")');
          assert.ok(await page.until('__fake.blobUrls.open.size === 0', 800), 'leaving mid-download revokes the blob URL');
          assert.equal(await page.run('__fake.blobUrls.revoked'), 1);
        }),
        it('artist-video: choosing Photo revokes the blob URL loaded or mid-download', 'artist-video', async (page) => {
          await page.run(startHero);
          assert.ok(await page.until('window.__m.play != null && __fake.logs.includes("MediaSource.endOfStream")', 3500), 'the video loads');
          await page.run('document.querySelector(".tess-hero-switch [data-v=photo]").click()');
          assert.ok(await page.until('__fake.blobUrls.open.size === 0', 800), 'Photo revokes the loaded video URL');
          await page.run('document.querySelector(".tess-hero-switch [data-v=video]").click()');
          assert.ok(await page.until('__fake.blobUrls.created === 2 && __fake.blobUrls.open.size === 1', 1500), 'Video starts a new stream');
          await page.run('document.querySelector(".tess-hero-switch [data-v=photo]").click()');
          assert.ok(await page.until('__fake.blobUrls.open.size === 0', 800), 'Photo revokes the loading video URL');
          assert.equal(await page.run('__fake.blobUrls.created'), await page.run('__fake.blobUrls.revoked'));
        }),
        it('artist-video: unloading Tess revokes a loaded header video URL', 'artist-video', async (page) => {
          await page.run(startHero);
          assert.ok(await page.until('window.__m.play != null && __fake.logs.includes("MediaSource.endOfStream")', 3500), 'the video loads');
          await page.run('__tess.dispose(); __tessHome.dispose(); __tessPlaylist.dispose()');
          assert.equal(await page.run('__fake.blobUrls.open.size'), 0, 'unloading revokes the loaded URL');
          assert.equal(await page.run('__fake.blobUrls.created'), await page.run('__fake.blobUrls.revoked'));
        }),
        it('artist-video: unloading Tess revokes a loading header video URL', 'artist-video', async (page) => {
          await page.run(startHero);
          assert.ok(await page.until('__fake.blobUrls.open.size === 1 && __fake.logs.filter((l) => l.startsWith("fetch.seg")).length >= 1', 1500), 'the video is loading');
          await page.run('__tess.dispose(); __tessHome.dispose(); __tessPlaylist.dispose()');
          assert.equal(await page.run('__fake.blobUrls.open.size'), 0, 'unloading revokes the loading URL');
          assert.equal(await page.run('__fake.blobUrls.created'), await page.run('__fake.blobUrls.revoked'));
        }),
        it('artist-video: a failed later segment keeps the still', 'artist-video', async (page) => {
          await page.run(`__fake.failSegAt = 3; __fake.holdFailure = true; ${startHero}`);
          assert.ok(await page.until('window.__m.play != null && __fake.waiting() > 0', 4000), 'the first frame plays');
          await page.run('__fake.answer()');
          assert.ok(await page.until('!document.querySelector(".tess-hero-video.ready")', 1500), 'the video falls back');
          const state = await page.run(`(() => {
            const bg = document.querySelector('.tess-hero-bg');
            return { bg: !!bg, opacity: bg && getComputedStyle(bg).opacity, videoReady: bg?.classList.contains('video-ready'), ready: !!document.querySelector('.tess-hero-video.ready') };
          })()`);
          assert.ok(state.bg && Number(state.opacity) > 0.9, 'the still header is still there');
          assert.equal(state.videoReady, false, 'the slow zoom returns');
          assert.equal(state.ready, false, 'the failed video is hidden');
        }),
        it('artist-video: a stalled later segment falls back to the still and returns when it plays', 'artist-video', async (page) => {
          await page.run(startHero);
          assert.ok(await page.until('window.__m.play != null', 4000), 'the first frame plays');
          await page.run(`document.querySelector('.tess-hero-video.ready').dispatchEvent(new Event('waiting'))`);
          assert.ok(await page.until('!document.querySelector(".tess-hero-video.ready")', 1500), 'a stalled video shows the still');
          assert.ok(await page.run('parseFloat(getComputedStyle(document.querySelector(".tess-hero-bg")).opacity) > 0.9'));
          await page.run(`document.querySelector('.tess-hero-video').dispatchEvent(new Event('playing'))`);
          assert.ok(await page.until('document.querySelector(".tess-hero-video.ready")', 800), 'playing brings the video back');
        }),
        it('artist-video: a broken sourceopen wait ends and releases the URL', 'artist-video', async (page) => {
          for (const trigger of ['sourceclose', 'sourceended', 'video-error']) {
            await page.run(`(() => {
              __fake.autoSourceOpen = false;
              window.__v = document.createElement('video');
              window.__pDone = undefined;
              __tess.debug.playCanvas(window.__v, 'open-test').then((ok) => { window.__pDone = ok; });
            })()`);
            assert.ok(await page.until('__fake.blobUrls.open.size === 1', 1500), `the URL waits for sourceopen (${trigger})`);
            await page.run(trigger === 'video-error'
              ? `window.__v.dispatchEvent(new Event('error'))`
              : `__fake.mediaSources.at(-1).dispatchEvent(new Event('${trigger}'))`);
            assert.ok(await page.until('window.__pDone !== undefined', 800), `the wait ends on ${trigger}`);
            assert.equal(await page.run('window.__pDone'), false, `the stream gives up on ${trigger}`);
            assert.equal(await page.run('__fake.blobUrls.open.size'), 0, `the URL is released on ${trigger}`);
            assert.equal(await page.run('__fake.blobUrls.created'), await page.run('__fake.blobUrls.revoked'));
          }
        }),
        it('artist-video: a broken stream while appending falls back to the still', 'artist-video', async (page) => {
          await page.run(`(() => {
            __fake.autoAppend = false;
            const auto = setInterval(() => { if (__fake.waiting()) { clearInterval(auto); __fake.answer(); } }, 5);
            __fake.setPath('/artist/art1');
          })()`);
          const appends = '__fake.logs.filter((l) => l.startsWith("MediaSource.append")).length';
          assert.ok(await page.until(`${appends} >= 1`, 2500), 'init is being appended');
          await page.run('__fake.mediaSources.at(-1).buffer.finish()');
          assert.ok(await page.until(`${appends} >= 2`, 2000), 'first segment is being appended');
          await page.run('__fake.mediaSources.at(-1).buffer.finish()');
          assert.ok(await page.until('document.querySelector(".tess-hero-video.ready")', 1500), 'the first frame plays');
          assert.ok(await page.until(`${appends} >= 3`, 2000), 'a later segment is being appended');
          await page.run('__fake.mediaSources.at(-1).dispatchEvent(new Event("sourceended"))');
          assert.ok(await page.until('!document.querySelector(".tess-hero-video.ready") && __fake.blobUrls.open.size === 0', 1500), 'the broken stream falls back and frees its URL');
          assert.ok(await page.run('parseFloat(getComputedStyle(document.querySelector(".tess-hero-bg")).opacity) > 0.9'), 'the still stays');
        }),
        it('artist-video: a lookup before GraphQL arrives is not remembered', 'artist-video', async (page) => {
          await page.run(`window.__gql = Spicetify.GraphQL; Spicetify.GraphQL = undefined; __fake.setPath('/artist/art1')`);
          await wait(150);
          assert.ok(await page.run('!document.querySelector(".tess-hero-switch")'));
          await page.run('Spicetify.GraphQL = window.__gql; __fake.setPath("/")');
          await wait(100);
          await page.run(startHero);
          assert.ok(await page.until('window.__m.play != null', 1500), 'asks again once GraphQL arrives');
        }),
        it('artist-video: only the uncovered, visible header plays', 'artist-video', async page => {
          await openPlayer(page);
          await page.run(startHero);
          assert.ok(await page.until('document.querySelector(".tess-hero-video")?.src', 3000));
          const close = 'document.querySelector("#tess-np .tn-close").click()';
          await page.run(`window.__hero = document.querySelector('.tess-hero-video');
            window.__scroller = __hero.closest('.main-view-container__scroll-node')`);
          assert.ok(await page.run('__hero.paused'), 'opening the artist under the player never starts playback');
          await page.run(close);
          assert.ok(await page.until('__hero.readyState >= 2 && !__hero.paused'));
          await openPlayer(page);
          assert.ok(await page.run('__hero.paused'), 'opening full screen pauses a running header');
          await page.run('__scroller.scrollTop = 1600');
          assert.ok(await page.until('document.documentElement.classList.contains("tess-hero-past")'));
          await page.run(close);
          assert.ok(await page.run('__hero.paused'), 'closing the player leaves a scrolled-away header paused');
          await page.run('__scroller.scrollTop = 0');
          assert.ok(await page.until('!__hero.paused'));
          await page.run(`Object.defineProperty(document, 'hidden', { value:true, configurable:true });
            document.dispatchEvent(new Event('visibilitychange'))`);
          assert.ok(await page.run('__hero.paused'));
          await page.run('delete document.hidden; document.dispatchEvent(new Event("visibilitychange"))');
          assert.ok(await page.until('!__hero.paused'));
        }),
        it('canvas: the last visibility report decides whether the side preview plays', 'canvas', async page => {
          await sideReady(page);
          await page.run(`window.__preview = document.querySelector('.tess-side-cover video');
            window.__wrap = __preview.closest('.tess-cover-wrap');
            __wrap.style.setProperty('display', 'none', 'important')`);
          assert.ok(await page.until('document.querySelector(".tess-side-cover.has-canvas")', 3000));
          assert.ok(await page.until('__preview.paused', 3000), 'an invisible preview stays paused on its first segment');
          await page.run('__wrap.style.removeProperty("display")');
          assert.ok(await page.until('!__preview.paused'));
          await page.run('__wrap.style.transform = "translateY(200vh)"');
          assert.ok(await page.until('__preview.paused'), 'scrolling away stops the preview');
          await page.run('__wrap.style.transform = ""');
          assert.ok(await page.until('!__preview.paused'));
          await openPlayer(page);
          assert.ok(await page.run('__preview.paused'));
          await page.run('document.querySelector("#tess-np .tn-close").click()');
          assert.ok(await page.until('!__preview.paused'));
        }, {first:`window.IntersectionObserver = class extends IntersectionObserver {
          constructor(callback, options) {
            super((entries, observer) => {
              const last = entries.at(-1);
              if (last.target.matches('.tess-side-cover, .tess-video')) {
                callback([{target:last.target, isIntersecting:!last.isIntersecting}, last], observer);
              } else callback(entries, observer);
            }, options);
          }
        }`}),
        it('canvas: late details for the same song leave the full-screen video playing', 'canvas', async page => {
          await openPlayer(page);
          await page.run('window.__film = document.querySelector("#tess-np .tn-cover video")');
          assert.ok(await page.until('__film.readyState >= 2 && !__film.paused', 3000));
          const url = await page.run('__film.src');
          await page.run(`(() => {
            const t = __fake.state.item;
            __fake.setTrack({...t, metadata:{...t.metadata, album_title:'Late album'}});
          })()`);
          assert.ok(await page.until('document.querySelector("#tess-np.has-canvas .tn-text p").textContent.includes("Late album")'));
          assert.deepEqual(await page.run('[__film.src, __film.paused]'), [url, false]);
        }),
        it('canvas: two players share one download and one cache entry', 'canvas', async page => {
          assert.ok(await page.until('document.querySelector("#tess-np.has-canvas") && document.querySelector(".tess-side-cover.has-canvas")', 3000));
          assert.ok(await page.run('!__fake.logs.includes("MediaSource.endOfStream")'), 'both start before the last segment');
          assert.ok(await page.until('__fake.logs.filter(l => l === "MediaSource.endOfStream").length === 2', 4000));
          assert.deepEqual(await page.run(`[${manifests}, ${segs}, __tess.debug.canvasCache()]`), [1, 5, {entries:1, bytes:5120}]);
        }),
        it('canvas: leaving a shared download stops only the last request', 'canvas', async page => {
          assert.ok(await page.until('__fake.logs.filter(l => l === "MediaSource.endOfStream").length === 2', 4000));
          await page.run(`(() => {
            const fetch = window.fetch;
            window.__signals = [];
            window.fetch = (url, opts) => {
              if (String(url).includes('/seg/')) __signals.push(opts.signal);
              return fetch(url, opts);
            };
            __fake.failSegAt = __fake.segCount + 2;
            __fake.holdFailure = true;
            window.__a = document.createElement('video');
            window.__b = document.createElement('video');
            __tess.debug.playCanvas(__a, 'shared').then(ok => { window.__left = !ok; });
          })()`);
          assert.ok(await page.until('__fake.waiting() === 1'));
          const appends = '__fake.logs.filter(l => l.startsWith("MediaSource.append")).length';
          const before = await page.run(appends);
          await page.run(`void __tess.debug.playCanvas(__b, 'shared').then(ok => { window.__last = !ok; })`);
          assert.ok(await page.until(`${appends} > ${before} || __fake.waiting() > 1`));
          await page.run('__tess.debug.playCanvas(__a, "")');
          assert.deepEqual(await page.run('[__signals.length, __signals.at(-1).aborted, !!window.__left]'), [2, false, true]);
          await page.run('__tess.debug.playCanvas(__b, "")');
          assert.deepEqual(await page.run('[__signals.at(-1).aborted, !!window.__last]'), [true, true]);
          await page.run('__fake.answer()');
        }),
        it('canvas: the full-screen player and side panel start on the first segment and loop', 'canvas', async (page) => {
          assert.ok(await page.until('document.getElementById("tess-np").classList.contains("has-canvas") && document.querySelector(".tess-side-cover.has-canvas")', 1200), 'both surfaces play');
          assert.ok(await page.until('__fake.logs.filter((l) => l === "MediaSource.endOfStream").length >= 2', 3000), 'both finish streaming');
          assert.ok(await page.run('[...document.querySelectorAll("video")].filter((v) => v.loop).length >= 2'), 'both loop');
        }),
        it('canvas: a failed or empty Canvas lookup is asked again', 'canvas', async (page) => {
          await page.run(`(() => {
            window.__realReq = Spicetify.Platform.GraphQLLoader;
            window.__fail = true;
            Spicetify.Platform.GraphQLLoader = (def, vars) => window.__fail ? Promise.reject(new Error('GraphQL not ready')) : __realReq(def, vars);
            __fake.setTrack(__fake.tracks.t2);
          })()`);
          await wait(250);
          assert.ok(await page.run('!document.getElementById("tess-np").classList.contains("has-canvas")'));
          await page.run('window.__fail = false; __fake.setTrack(__fake.tracks.t2)');
          assert.ok(await page.until('document.getElementById("tess-np").classList.contains("has-canvas")', 2000), 'the same song is asked again once GraphQL answers');
        }),
        it('canvas: a late Canvas lookup after unloading makes no blob URLs', 'canvas', async (page) => {
          assert.ok(await page.until('document.getElementById("tess-np").classList.contains("has-canvas") && __fake.logs.some((l) => l.startsWith("CosmosAsync.get") && l.includes("/manifests/"))', 2000), 'the manifest is cached');
          await page.run(`__fake.holdCanvasFor = 'spotify:track:t2'; __fake.setTrack(__fake.tracks.t2)`);
          assert.ok(await page.until('__fake.waiting() > 0', 1500), 'the new song lookup is held');
          await page.run('__tess.dispose(); __tessHome.dispose(); __tessPlaylist.dispose()');
          const before = await page.run('({ created: __fake.blobUrls.created, revoked: __fake.blobUrls.revoked, open: __fake.blobUrls.open.size })');
          assert.equal(before.open, 0, 'unloading releases the old videos');
          await page.run('__fake.answer()');
          await settle(page, 0);
          const after = await page.run('({ created: __fake.blobUrls.created, revoked: __fake.blobUrls.revoked, open: __fake.blobUrls.open.size })');
          assert.equal(after.created, before.created, 'no new blob URL is made after unload');
          assert.equal(after.open, 0, 'nothing stays open');
          assert.equal(after.revoked, after.created);
        }),
        it('canvas: switching to Artwork mid-download releases both blob URLs', 'canvas', async (page) => {
          assert.ok(await page.until('__fake.blobUrls.open.size === 2 && __fake.logs.filter((l) => l.startsWith("fetch.seg")).length >= 2', 1500), 'both surfaces are streaming');
          await page.run('document.querySelector("#tess-np .tn-look [data-look=cover]").click()');
          assert.ok(await page.until('__fake.blobUrls.open.size === 0', 800), 'aborted streams release their blob URLs');
          assert.equal(await page.run('__fake.blobUrls.created'), await page.run('__fake.blobUrls.revoked'));
        }),
        it('canvas: a newer stream on the same element keeps its own blob URL', 'canvas', async (page) => {
          assert.ok(await page.until('__fake.blobUrls.open.size === 2 && __fake.logs.filter((l) => l.startsWith("fetch.seg")).length >= 2', 1500), 'both surfaces are streaming');
          assert.ok(await page.until('[...document.querySelectorAll("#tess-np video, .tess-side-cover video")].filter((v) => v.readyState >= 2).length === 1', 3000), 'the side panel already shows a frame');
          await page.run('__fake.canvasFiles[__fake.tracks.t2.uri] = "vid2"; __fake.setTrack(__fake.tracks.t2)');
          assert.ok(await page.until('__fake.blobUrls.created === 4 && __fake.blobUrls.revoked === 2 && __fake.blobUrls.open.size === 2', 1500), 'the old URLs are revoked and the new streams stay open');
          await page.run('document.querySelector("#tess-np .tn-look [data-look=cover]").click()');
          assert.ok(await page.until('__fake.blobUrls.open.size === 0', 800), 'closing releases the newer URLs');
          assert.equal(await page.run('__fake.blobUrls.created'), await page.run('__fake.blobUrls.revoked'));
        }),
        it('canvas: unloading Tess mid-download releases both blob URLs', 'canvas', async (page) => {
          assert.ok(await page.until('__fake.blobUrls.open.size === 2 && __fake.logs.filter((l) => l.startsWith("fetch.seg")).length >= 2', 1500), 'both surfaces are streaming');
          await page.run('__tess.dispose(); __tessHome.dispose(); __tessPlaylist.dispose()');
          assert.equal(await page.run('__fake.blobUrls.open.size'), 0, 'unloading releases the shared videos');
          assert.equal(await page.run('__fake.blobUrls.created'), await page.run('__fake.blobUrls.revoked'));
        }),
        it('canvas: downloaded video data stays within a small fixed limit', 'canvas', async (page) => {
          assert.ok(await page.until('document.getElementById("tess-np").classList.contains("has-canvas") && document.querySelector(".tess-side-cover.has-canvas") && __fake.logs.filter((l) => l === "MediaSource.endOfStream").length >= 2', 3000), 'the page starts settled');
          await page.run(`(() => {
            __fake.segBytes = 600000;
            window.__segFetches = 0;
            window.__realFetch = window.fetch;
            window.fetch = (url, opts) => {
              if (String(url).includes('/seg/')) { window.__segFetches++; return Promise.resolve(new Response(new Uint8Array(600000))); }
              return window.__realFetch(url, opts);
            };
          })()`);
          const play = async id => {
            const ends = '__fake.logs.filter(l => l === "MediaSource.endOfStream").length';
            const before = await page.run(ends);
            assert.ok(await page.run(`__tess.debug.playCanvas(document.createElement('video'), '${id}')`), `${id} started`);
            assert.ok(await page.until(`${ends} > ${before}`), `${id} finished downloading`);
          };
          for (const id of ['m1', 'm2', 'm3']) await play(id);
          const stats = await page.run('__tess.debug.canvasCache()');
          assert.ok(stats.entries < 3, `the oldest clip was evicted (${stats.entries} kept)`);
          assert.ok(stats.bytes <= 8 * 1024 * 1024, `memory stays under the fixed limit (${stats.bytes} bytes)`);
          const before = await page.run('window.__segFetches');
          await play('m1');
          assert.ok(await page.run('window.__segFetches') > before, 'the evicted clip downloads again');
          const afterM1 = await page.run('window.__segFetches');
          await play('m3');
          assert.equal(await page.run('window.__segFetches'), afterM1, 'the kept clip is reused');
        }),
      ];
    })(),
    it('the artist page is one surface down to the bottom, with no boxes on it', 'artist-full', async (page) => {
      await openArtist(page);
      assert.ok(await page.until('document.querySelector("[data-tess-artist-body]") && getComputedStyle(document.querySelector("[data-tess-artist-body]")).backgroundImage === "none"', 4000), 'the artist page stays neutral');
      const blocks = await page.run(artistBlocks);
      assert.ok(blocks.length >= 6, `releases, videos, shows and about are all there (${blocks.length})`);
      assert.equal(new Set(blocks.map((b) => `${b.left} ${b.width} ${b.radius}`)).size, 1, 'every block has the same edges and corners');
      assert.ok(blocks.every((b) => !b.painted), 'no block sits in a box of its own');
      const gaps = blocks.slice(1).map((b, i) => b.top - blocks[i].bottom);
      assert.equal(new Set(gaps).size, 1, `the blocks are evenly spaced (${gaps})`);
      assert.equal(await page.run(`new Set([...document.querySelectorAll('.contentSpacing h2')].map((h) => getComputedStyle(h).fontSize)).size`), 1, 'one heading size');
      assert.equal(await page.run(`[...document.querySelectorAll('[data-testid="action-bar"] > *')].map((n) => getComputedStyle(n).backgroundImage).join()`), 'none', 'the Play and Follow row is not a card');
      assert.equal(await page.run(`getComputedStyle(document.querySelector('a[href^="/concert/"] > time')).borderTopLeftRadius`), '12px', 'show dates are small glass tiles');
      assert.equal(await page.run(`getComputedStyle(document.querySelector('.contentSpacing:not([data-testid="action-bar"]) > div:empty')).backgroundImage`), 'none', 'an empty block gets no card');
      // the bottom of the page: it used to be plain black
      await page.run('document.querySelector(".main-view-container__scroll-node").scrollTop = 1e5');
      await settle(page, 600);
      const card = await page.run(`(() => { const r = document.querySelector('a[href^="/concert/"]').closest('.contentSpacing > *').getBoundingClientRect(); return { x: r.left - 12, y: Math.max(40, r.top + 60), w: 6, h: 60 }; })()`);
      const [r, g, b] = await colourAt(page, card);
      assert.ok(Math.max(r, g, b) > 10 && Math.max(r, g, b) < 90, `the lower page is lit, not black, and dark enough to read on (${r},${g},${b})`);
      const gap = await page.run(`(() => { const r = [...document.querySelectorAll('[data-tess-artist-body] > :not(:empty)')].at(-2).getBoundingClientRect(); return { x: r.left + 40, y: r.bottom + 4, w: r.width - 80, h: 8, seen: r.bottom > 40 && r.bottom < innerHeight - 140 }; })()`);
      assert.ok(gap.seen, 'the sampled gap is on screen and above the player bar');
      const through = await colourAt(page, gap);
      await page.run('document.querySelector(".tess-hero-bg").style.visibility = "hidden"');
      await settle(page, 200);
      assert.deepEqual(await colourAt(page, gap), through, `the photo does not tint the gap (${through})`);
      await page.run('document.querySelector(".tess-hero-bg").style.visibility = ""');
      // leaving the artist takes the colour with it, at once: a slow fade reads as colour left behind
      await page.run('__fake.setPath("/")');
      assert.ok(await page.until('document.querySelector("#tess-ambient.cut")', 3000), 'the old light is cut, not faded');
      assert.ok(await page.until('!document.querySelector("[data-tess-artist-body]")', 2000));
    }),
    ...['artist-bare', 'artist-full-nophoto'].map((scenario) => it(`${scenario}: the artist page still looks finished`, scenario, async (page) => {
      await openArtist(page);
      assert.ok(await page.until('document.querySelector("[data-tess-artist-body]") && getComputedStyle(document.querySelector("[data-tess-artist-body]")).backgroundImage === "none"', 4000), 'the artist page stays neutral');
      const blocks = await page.run(artistBlocks);
      assert.ok(blocks.length >= 4 && blocks.every((b) => !b.painted), 'no block sits in a box of its own');
      assert.equal(new Set(blocks.slice(1).map((b, i) => b.top - blocks[i].bottom)).size, 1, 'no hole where shows or videos are missing');
    })),
    it('an artist\'s full discography keeps its own page, without the cards', 'artist-full', async (page) => {
      await page.run('__fake.setPath("/artist/art1/discography")');
      await settle(page, 300);
      assert.equal(await page.run(`getComputedStyle(document.querySelector('.contentSpacing > div')).backgroundImage`), 'none');
      // Spotify paints its pinned artist name with this: see-through, the releases scroll through the words
      assert.equal(await page.run(`getComputedStyle(document.querySelector('[data-testid="artist-page"] > div')).getPropertyValue('--background-base').trim()`), '#1a1a1c');
    }),
    it('the artist video is found through Spotify\'s own loader when Spicetify has no Request (#259)', 'artist-video&gql=loader', async (page) => {
      await openArtist(page);
      assert.ok(await page.until('__fake.logs.includes("GraphQLLoader queryArtistOverview")', 4000), 'the loader is asked');
      await page.run('__fake.answer()');
      assert.ok(await page.until('document.querySelector("video.tess-hero-video.ready") && document.querySelector(".tess-hero-switch")', 6000), 'the video plays, with its Photo/Video switch');
    }),
    it('with no way to ask Spotify for videos the artist page still looks finished', 'artist-full&gql=none', async (page) => {
      await openArtist(page);
      assert.ok(await page.until('document.querySelector("[data-tess-artist-body]") && getComputedStyle(document.querySelector("[data-tess-artist-body]")).backgroundImage === "none"', 4000), 'the artist page stays neutral');
      assert.ok((await page.run(artistBlocks)).every((b) => !b.painted));
      assert.equal(await page.run('!!document.querySelector(".tess-hero-switch")'), false, 'no switch for a video that cannot be had');
    }),
    it('the artist page\'s Photo/Video choice is a pill in the song\'s colour with dark words', 'artist-video', async (page) => {
      await openArtist(page);
      await page.run('__fake.answer()');
      assert.ok(await page.until('document.querySelector(".tess-hero-switch [aria-checked=true]")', 6000), 'the switch shows');
      const s = await page.run(`(() => { const s = getComputedStyle(document.querySelector('.tess-hero-switch [aria-checked="true"]')); return [s.backgroundColor, s.color]; })()`);
      // the colour of the song's cover, which here is white
      const accent = await page.run(`(() => { const i = document.createElement('i'); i.style.color = 'var(--tess-accent)'; document.body.appendChild(i); const c = getComputedStyle(i).color; i.remove(); return c; })()`);
      assert.deepEqual(s, [accent, 'rgb(17, 17, 17)']);
    }),
    it('the About the artist card is its photo, a name and one line, with the biography left to the sheet', 'about-card', async (page) => {
      const cover = 'getComputedStyle(document.querySelector("[data-tess-about-head]"), "::after").backgroundImage';
      assert.ok(await page.until(`document.querySelector("[data-tess-about-head]") && ${cover}.includes("url(")`, 6000), 'the photo covers the card');
      const info = await page.run(`(() => {
        const card = document.querySelector('[data-tess-about]'), bio = card.querySelector('[data-tess-about-bio]');
        const c = card.getBoundingClientRect(), b = card.querySelector('[data-tess-about-body]').getBoundingClientRect();
        return { bio: getComputedStyle(bio).display, inside: b.bottom <= c.bottom + 1 && b.left >= c.left - 1 && b.right <= c.right + 1, painted: getComputedStyle(card).backgroundColor !== 'rgba(0, 0, 0, 0)', body: getComputedStyle(card.querySelector('[data-tess-about-body]')).backgroundColor, credits: document.querySelector('.stock-credits').closest('[data-tess-about]') };
      })()`);
      assert.equal(info.bio, 'none', 'no biography on the card');
      assert.ok(info.inside, 'the name stands on the photo');
      assert.ok(info.painted && info.body === 'rgba(0, 0, 0, 0)', 'one surface, no grey box under the photo');
      assert.equal(info.credits, null, 'the credits card is not taken for it');
      assert.equal(await page.run(`(() => { const c = document.querySelector('[data-tess-about]'); return [c, c.firstElementChild].map((n) => getComputedStyle(n).maskImage).join(); })()`), 'none,none', 'the card keeps its side edges');
    }),
    it('the artist sheet is one photo with a few lines on it, and the rest waits behind More and Details', 'normal', async (page) => {
      await page.run('__fake.openArtistDetails()');
      assert.ok(await page.until('document.querySelector("dialog[data-tess-artist-sheet][open] .tess-s-head") && document.querySelector(".tess-s-more-details")', 4000), 'the sheet is built');
      const read = () => page.run(`(() => {
        const d = document.querySelector('dialog'), bio = d.querySelector('[data-tess-sheet-bio]'), scroll = d.querySelector('.stock-scroll');
        return { shown: getComputedStyle(d).opacity, name: d.querySelector('.tess-s-head strong').textContent, lines: getComputedStyle(bio).webkitLineClamp, clipped: bio.scrollHeight - bio.clientHeight, wide: scroll.scrollWidth - scroll.clientWidth,
          figures: getComputedStyle(d.querySelector('[data-tess-figure]')).display, card: getComputedStyle(d.querySelector('[data-tess-sheet-card]')).display, facts: d.querySelector('.tess-s-facts') && getComputedStyle(d.querySelector('.tess-s-facts')).display };
      })()`);
      const closed = await read();
      assert.equal(closed.shown, '1', 'the sheet is not left invisible behind its backdrop');
      assert.equal(closed.name, 'The Testers');
      assert.equal(closed.lines, '4', 'four lines of biography to start');
      assert.ok(closed.wide <= 0, `nothing runs off the side (${closed.wide})`);
      assert.equal(closed.card, 'none', 'Spotify’s facts wait behind Details');
      await page.run('document.querySelector(".tess-s-more-story")?.click(); document.querySelector(".tess-s-more-details").click()');
      const open = await read();
      assert.ok(open.clipped <= 0, `More shows the whole biography (${open.clipped})`);
      assert.equal(open.card, 'block');
      assert.ok(open.facts !== 'none');
    }),
    ...[1, 0].map((images) => it(`the details sheet keeps its design for an artist with no biography${images ? '' : ' and no photos'}`, 'normal', async (page) => {
      await page.run(`__fake.openArtistDetails({ images: ${images}, bio: false })`);
      assert.ok(await page.until('document.querySelector("dialog[data-tess-artist-sheet] [data-tess-sheet-card]") && document.querySelector("dialog [data-tess-sheet-figures]")', 3000));
    })),
    it('the details sheet also works for an artist with no photos, and other dialogs are left alone', 'normal', async (page) => {
      await page.run('__fake.openArtistDetails({ images: 0 })');
      assert.ok(await page.until('document.querySelector("dialog [data-tess-sheet-story]")', 4000));
      await page.run(`document.querySelector('dialog').remove();
        document.body.insertAdjacentHTML('beforeend', '<dialog aria-label="Edit details" open><div><div><input></div><div><div dir="auto">Name</div></div></div></dialog>')`);
      await settle(page, 300);
      assert.equal(await page.run('document.querySelector("dialog").matches("[data-tess-artist-sheet]") || !!document.querySelector("[data-tess-sheet-story]")'), false);
    }),
    it('down a song list only the strip with the page name is pinned: the column names scroll away', 'tracklist', async (page) => {
      await page.run('__fake.setPath("/playlist/pl1")');
      assert.ok(await page.until('document.querySelector(".main-trackList-trackListHeader")', 6000));
      await settle(page, 400);
      const read = `(() => { const h = document.querySelector('.main-trackList-trackListHeader'), s = getComputedStyle(h), b = getComputedStyle(h, '::before');
        return { ink: getComputedStyle(h.querySelector('[role="columnheader"]')).color, fill: s.backgroundColor, before: b.content === 'none' || b.backdropFilter === 'none', y: h.getBoundingClientRect().top }; })()`;
      const rest = await page.run(read);
      assert.deepEqual([rest.fill, rest.before, rest.ink], ['rgba(0, 0, 0, 0)', true, 'rgba(255, 255, 255, 0.82)'], 'nothing is painted behind it, and it reads');
      await page.run('document.querySelector(".main-view-container__scroll-node").scrollTop = 700');
      await settle(page, 400);
      const down = await page.run(read);
      assert.ok(down.y < rest.y - 500, `it left with the page (${rest.y} to ${down.y})`);
    }),
    // An open side panel narrows Home while the window stays wide: the Dial has to go by its own width (#266).
    ...[420, 488, 600, 900].map((width) => it(`the Dial at ${width} points wide covers none of its words or buttons`, 'normal', async (page) => {
      assert.ok(await page.until('document.querySelectorAll("#tess-dial .td-cover").length >= 4', 4000), 'the Dial has its ring');
      await page.run(`(() => { const d = document.getElementById('tess-dial'); d.style.flex = '0 0 ${width}px'; d.style.width = d.style.maxWidth = '${width}px';
        d.querySelector('.td-title').textContent = 'Late Night Drives Through The City Volume Two'; })()`);
      await settle(page, 900);
      const look = await page.run(`(() => {
        const dial = document.getElementById('tess-dial');
        dial.scrollIntoView({ block: 'start' });
        const box = (n) => n.getBoundingClientRect();
        const meets = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
        const art = [...dial.querySelectorAll('.td-cover, .td-record')].map(box);
        const words = ['.td-title', '.td-sub', '.td-play', '.td-open'].map((sel) => [sel, box(dial.querySelector(sel))]);
        const whole = box(dial);
        const inside = (r) => r.left >= whole.left - 1 && r.right <= whole.right + 1 && r.top >= whole.top - 1 && r.bottom <= whole.bottom + 1;
        const hit = (sel) => { const n = dial.querySelector(sel), r = box(n); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!at && n.contains(at); };
        return {
          width: Math.round(whole.width),
          covered: words.filter(([, r]) => art.some((a) => meets(a, r))).map(([sel]) => sel),
          cut: [...words.filter(([, r]) => !inside(r)).map(([sel]) => sel), ...(art.every(inside) ? [] : ['ring'])],
          clickable: [hit('.td-play'), hit('.td-open')],
          room: Math.round(box(dial.querySelector('.td-title')).width),
        };
      })()`);
      assert.equal(look.width, width);
      assert.deepEqual(look.covered, [], 'nothing lies over the words or buttons');
      assert.deepEqual(look.cut, [], 'nothing runs out of the Dial');
      assert.deepEqual(look.clickable, [true, true], 'Play and Open can be clicked');
      assert.ok(look.room >= 220, `the title has ${look.room} points`);
    })),
    // Unloaded at the worst moment: a page change, a new song and a library read have all just started.
    ...['/', '/playlist/pl1', '/artist/art1'].map((path) => it(`unloading Tess while ${path} opens leaves nothing of it`, 'normal', async (page) => {
      assert.ok(await page.until(`${rows} > 3`));
      const onPage = `[document.documentElement.className, document.documentElement.style.getPropertyValue('--tess-window'), document.documentElement.style.getPropertyValue('--tess-panel'), document.documentElement.getAttribute('data-tess-narrow') ?? '', ...[...document.querySelectorAll('#tess-bar, #tess-np, #tess-timeline, #tess-dial, #tess-shelf, .tess-side-lyrics')].map((n) => n.id || n.className)].join(' ').trim()`;
      await page.run('__fake.setPath("/preferences")');
      await wait(200);
      const left = await page.run(`(async () => {
        __fake.setPath('${path}'); __fake.setTrack(__fake.tracks.t2); __fake.emitLibEvent('update');
        document.querySelector('#tess-bar .tb-shuffle').click();
        await Promise.resolve();
        __tess.dispose(); __tessHome.dispose(); __tessPlaylist.dispose(); __fake.logs.length = 0;
        return ${onPage};
      })()`);
      assert.equal(left, '');
      await wait(3400);
      assert.equal(await page.run(onPage), '', 'nothing comes back');
      assert.deepEqual(await page.run('__fake.logs.filter((l) => l.startsWith("LibraryAPI"))'), [], 'and it asks Spotify nothing more');
    })),
    // A button clicked with the mouse kept the focus: Space after Next skipped again, and did nothing in full screen.
    it('Space pauses after the player\u2019s buttons, and a page chosen in search leaves full screen', 'long-queue', async (page) => {
      const { click } = hands(page);
      const key = async (key, code, vk, text) => {
        for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, ...(type === 'keyDown' && text ? { text } : {}) });
        await wait(150);
      };
      const space = () => key(' ', 'Space', 32, ' ');
      const heard = () => page.run(`(__fake.logs || []).filter((l) => /^(next|togglePlay)/.test(l)).map((l) => l.split(' ')[0])`);
      const fresh = () => page.run('__fake.logs = []');
      const open = 'document.getElementById("tess-np").classList.contains("open")';
      const focus = 'document.activeElement.className || document.activeElement.tagName';
      await fresh();
      await click('#tess-bar .tb-next');
      await space();
      assert.deepEqual(await heard(), ['next'], 'Space does not press Next again');
      await click('#tess-bar .tb-lyrics');
      assert.ok(await page.until(open, 2000));
      await settle(page, 700);
      await fresh();
      await space();
      assert.deepEqual(await heard(), ['togglePlay'], 'Space pauses in full screen');
      await click('#tess-np .tn-next');
      await fresh();
      await space();
      assert.deepEqual(await heard(), ['togglePlay']);
      await click('#tess-np .tn-q');
      assert.ok(await page.until('document.querySelector("#tess-np .tn-card[data-when=now]")?.checkVisibility()', 3000));
      await settle(page, 900);
      await click('#tess-np .tn-card[data-when=now]');
      await wait(300);
      await fresh();
      await space();
      assert.deepEqual(await heard(), ['togglePlay'], 'after a queue card too');
      await key('ArrowRight', 'ArrowRight', 39);
      assert.equal(await page.run(focus), 'tn-card', 'the arrows still move along the queue');
      await page.press('Escape');
      await settle(page, 900);
      // from the keyboard the focus comes into the player and goes back
      await page.run('document.querySelector("#tess-bar .tb-lyrics").focus()');
      await key('Enter', 'Enter', 13, '\r');
      assert.ok(await page.until(`${open} && document.activeElement.classList.contains('tn-play')`, 2000), 'Play has the focus');
      await page.press('Escape');
      assert.equal(await page.run(focus), 'tb-lyrics');
      await click('#tess-bar .tb-art');
      assert.ok(await page.until(open, 2000));
      await settle(page, 700);
      await page.run('document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }))');
      await page.run(`(() => { const i = document.querySelector('#tess-spot input'); i.value = 'test'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      const all = '[...document.querySelectorAll("#tess-spot .ts-row")].find((r) => r.dataset.name.startsWith("See all results"))';
      assert.ok(await page.until(`!!${all}`, 3000), 'the all-results row');
      await page.run(`${all}.click()`);
      assert.ok(await page.until(`!${open}`, 2000), 'the page chosen is not left behind the player');
    }),
    // ---------- sizes and spacing (#268), on a copy of Spotify's own frame ----------
    ...[[1440, 900, 288], [1100, 750, 288], [800, 600, 72]].map(([width, height, library]) => slow(`sizes and spacing at ${width}: every control, gap and margin follows the rules`, 'layout', async (page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      // at this width Spotify itself folds the library into its 72px rail
      await page.run(`document.querySelector('.Root__nav-bar').style.setProperty('--left-sidebar-width', '${library}')`);
      const failed = [];
      const check = async (view, note = '') => {
        await settle(page, 700);
        await page.run('__tess.debug.place()');
        await settle(page, 500);
        const { lines, fails } = judge(JSON.parse(await page.run(`JSON.stringify(${measureSource(view)})`)));
        if (process.env.SIZE_REPORT) appendFileSync(process.env.SIZE_REPORT, `== ${view}${note} at ${width}: ${lines.length} checks, ${fails.length} failed\n${lines.join('\n')}\n`);
        if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, `layout-${view}${note.replace(/\W+/g, '-')}-${width}.png`), await page.screenshot());
        failed.push(...fails.map((f) => `${view}${note}: ${f}`));
        assert.ok(lines.length > 10, `${view} has controls to measure`);
      };
      await check('home');
      await page.run('__fake.setPath("/playlist/pl1")');
      assert.ok(await page.until('document.getElementById("tess-shelf")', 6000), 'the playlist card is there to be measured');
      await check('playlist');
      if (width < 1000) {
        // too narrow to dock the queue: open its floating sheet and measure that as well
        await page.run('__fake.setPath("/"); document.querySelector("#tess-bar .tb-queue").click()');
        await wait(700);
        assert.equal(await page.run('document.documentElement.dataset.tessSheet'), 'open');
        await check('home', ' with the queue floating');
        await page.run('document.querySelector("#tess-bar .tb-queue").click()');
        await wait(600);
      }
      await page.run('__fake.setPath("/artist/art1")');
      await check('artist');
      await page.run('document.querySelector("#tess-bar .tb-art").click()');
      assert.ok(await page.until('document.getElementById("tess-np").classList.contains("open")', 1500));
      await wait(900);
      await check('full');
      assert.deepEqual(failed, []);
    })),
    it('in a small window, with the side panel floating, a pop-up is still dressed', 'layout', async (page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
      assert.ok(await page.until('document.documentElement.dataset.tessSheet', 4000), 'the panel floats');
      await page.run(`document.body.insertAdjacentHTML('beforeend', '<div role="dialog" id="probe" style="position:fixed;left:100px;top:100px;width:320px;height:200px;background:#222"><h2>Probe</h2><button>OK</button></div>')`);
      assert.ok(await page.until('document.querySelector("#probe[data-tess-pop], #probe [data-tess-pop]")', 4000));
    }),
    it('Windows keeps the spinning record during resize and redraws it at the final size', 'layout', async (page) => {
      await openPlayer(page);
      await page.run('document.querySelector("#tess-np [data-look=vinyl]").click()');
      const platter = 'document.querySelector("#tess-np .tn-platter.pressed")';
      assert.ok(await page.until(`${platter}?.getAnimations({ subtree: true }).some(a => a.animationName === 'tn-spin' && a.playbackRate > 0)`, 12000), 'the first record is turning');
      // Inspect the same paint as the resize. Even a slow machine can take longer than the settling time between frames.
      const drag = await page.run(`new Promise(resolve => {
        const disc = ${platter}, face = disc.querySelector('.tn-wax'), first = face.firstElementChild;
        const spin = disc.getAnimations({ subtree: true }).find(a => a.animationName === 'tn-spin');
        const wanted = disc.offsetWidth - 48;
        const check = new ResizeObserver(() => {
          check.disconnect();
          resolve({ wanted, size: disc.offsetWidth, kept: face.childElementCount === 1 && face.firstElementChild === first,
            turning: spin?.playState === 'running' && spin.playbackRate > 0 });
        });
        check.observe(disc);
        disc.closest('.tn-player').style.width = wanted + 'px';
      })`);
      assert.equal(drag.size, drag.wanted);
      assert.ok(drag.turning, 'the same animation keeps running');
      assert.ok(drag.kept, 'no new canvas on the resize frame');
      assert.ok(await page.until(`(() => {
        const face = ${platter}?.querySelector('.tn-wax');
        return face?.childElementCount === 1 && face.firstElementChild.width === Math.round(${drag.wanted} * devicePixelRatio);
      })()`, 12000), 'the final canvas matches the new size');
    }, windows),
    it('Windows keeps the full-screen corner controls aligned without moving the lyrics', 'layout', async (page) => {
      await openPlayer(page);
      for (const width of [1440, 1120, 1640]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 820, deviceScaleFactor: 1, mobile: false });
        await settle(page, 400);
        const view = await page.run(`(() => {
          const player = document.querySelector('#tess-np .tn-player');
          const button = document.querySelector('#tess-np .tn-pill.tl');
          return { left: button.offsetLeft, edge: player.offsetLeft, window: document.querySelector('#tess-np').offsetWidth,
            inherited: getComputedStyle(document.querySelector('#tess-np .tn-lyrics')).getPropertyValue('--np-left') };
        })()`);
        assert.equal(view.left, Math.max(24, view.edge < view.window / 4 ? view.edge : 0) - 8);
        assert.equal(view.inherited, '');
      }
    }, windows),
    it('Windows keeps caption space, clickable controls and both players centred through a resize', 'layout', async (page) => {
      await page.run(`document.head.insertAdjacentHTML('afterbegin', '<style>.main-globalNav-contentRight { padding-right:135px }</style>')`);
      for (const width of [1600, 900, 1260, 1600]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
        await settle(page, 450);
        const view = await page.run(`(() => {
          const box = s => document.querySelector(s).getBoundingClientRect();
          const centre = s => { const r = box(s); return Math.round(r.x + r.width / 2); };
          const buttons = [...document.querySelectorAll('#global-nav-bar button, #global-nav-bar input')];
          return {
            caption: innerWidth - box('[data-testid="user-widget-link"]').right,
            missed: buttons.filter(b => {
              const r = b.getBoundingClientRect();
              return getComputedStyle(b).webkitAppRegion !== 'no-drag' ||
                !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
            }).map(b => b.ariaLabel),
            main: centre('#main-view'), bar: centre('#tess-bar'), stock: centre('[data-testid="now-playing-bar"]'),
            mainWidth: box('#main-view').width, barWidth: box('#tess-bar').width,
            inherited: getComputedStyle(document.querySelector('#main-view')).getPropertyValue('--tess-col-c')
          };
        })()`);
        assert.ok(view.caption >= 135, JSON.stringify(view));
        assert.deepEqual(view.missed, [], width + 'px');
        assert.equal(view.main, view.bar);
        assert.equal(view.main, view.stock);
        assert.equal(view.barWidth, Math.min(920, Math.round(view.mainWidth - 32)));
        assert.equal(view.inherited, '');
      }
    }, windows),
    it('side panels keep any width that leaves the page 640, and only the dragged one gives way', 'layout', async (page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      const widths = `[Math.round(document.querySelector('.Root__nav-bar').getBoundingClientRect().width), Math.round(document.querySelector('.Root__right-sidebar').getBoundingClientRect().width), Math.round(document.querySelector('.Root__main-view').getBoundingClientRect().width)]`;
      const lib = (w) => `document.querySelector('.Root__nav-bar').style.setProperty('--left-sidebar-width', '${w}')`;
      const side = (w) => `document.querySelector('.main-nowPlayingView-container').style.width = '${w}px'`;
      const at = async (change) => { await page.run(change); await settle(page, 500); return page.run(widths); };
      await settle(page, 1200);
      let [l, r] = await at(`${lib(420)}, ${side(340)}`);
      assert.deepEqual([l, r], [420, 340], 'both wide and both fit: neither is capped');
      const [l2, r2, m2] = await at(side(420));
      assert.equal(l2, 420, 'the panel not being dragged stays put');
      assert.ok(r2 < 420 && m2 >= 640, `the dragged one stops where the page reaches 640 (side ${r2}, page ${m2})`);
      const [, , m3] = await at(lib(460));
      assert.ok(m3 >= 640, `a library dragged past 440 is still not the expanded view (page ${m3})`);
    }),
    // A little show-through is wanted, so this is a ceiling and not a neutrality claim. Both readings are reported: the
    // glass alone over a flat colour, and the glass over page content, which the panel's fade has already softened.
    it('the glass bar stays nearly neutral over bright green and white content', 'layout', async (page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await settle(page, 1500);
      for (const [colour, under] of [['#1ed760', 'glass alone'], ['#ffffff', 'glass alone'], ['#1ed760', 'page content'], ['#ffffff', 'page content']]) {
        const spot = await page.run(`(() => {
          let block = document.getElementById('under');
          if (!block) { block = document.createElement('div'); block.id = 'under'; }
          document.querySelector('${under === 'glass alone' ? 'body' : '.main-view-container__scroll-node-child'}').appendChild(block);
          block.style.zIndex = '${under === 'glass alone' ? 40 : 'auto'}';
          const bar = document.getElementById('tess-bar').getBoundingClientRect();
          Object.assign(block.style, { position: 'fixed', left: bar.left - 40 + 'px', top: bar.top - 40 + 'px', width: bar.width + 80 + 'px', height: bar.height + 60 + 'px', background: '${colour}' });
          return [Math.round(bar.left + 110), Math.round(bar.top + 8)]; // past the cover, above the title
        })()`);
        await settle(page, 600);
        const shot = (await page.screenshot()).toString('base64');
        if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, `glass-over-${colour.slice(1)}.png`), Buffer.from(shot, 'base64'));
        const [r, g, b] = await page.run(`(async () => {
          const i = new Image(); i.src = 'data:image/png;base64,${shot}'; await i.decode();
          const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
          const x = c.getContext('2d'); x.drawImage(i, 0, 0);
          return [...x.getImageData(${spot[0]}, ${spot[1]}, 1, 1).data].slice(0, 3);
        })()`);
        const lum = (rgb) => rgb.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
        // the bar's secondary text is white at 74% over whatever the glass turns out to be
        const contrast = (lum([r, g, b].map((v) => 0.74 * 255 + 0.26 * v)) + 0.05) / (lum([r, g, b]) + 0.05);
        if (process.env.SIZE_REPORT) appendFileSync(process.env.SIZE_REPORT, `glass over ${colour} (${under}): rgb(${r},${g},${b}), channel spread ${Math.max(r, g, b) - Math.min(r, g, b)}, secondary text ${contrast.toFixed(1)}:1\n`);
        assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 14, `glass over ${colour} stays nearly neutral, got rgb(${r},${g},${b})`);
        assert.ok(contrast >= 4.5, `text on glass over ${colour} reads, ${contrast.toFixed(1)}:1`);
      }
    }),
    // ---------- colour: the window takes its light from the cover, and small grey words always read on it ----------
    slow('every cover lights the window in its own colour, dark enough to read on', 'layout', async (page) => {
      await size(page, 1440);
      // no page content under the bar: what shows through glass is measured separately
      await page.run(`(() => { const s = document.createElement('style'); s.textContent = '*, *::before, *::after { transition: none !important; } .main-view-container__scroll-node, .before-scroll-node { visibility: hidden; }'; document.head.appendChild(s); })()`);
      const covers = { grey: '#808080', white: '#ffffff', black: '#000000', red: '#d21f1f', blue: '#1f56d2', yellow: '#f2d41b' };
      const hues = { red: 0, blue: 221, yellow: 52 };
      const report = [], seen = {};
      let n = 0;
      const lum = (rgb) => rgb.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
      const hueOf = ([r, g, b]) => { const max = Math.max(r, g, b), c = max - Math.min(r, g, b); return !c ? 0 : (60 * (max === r ? (g - b) / c : max === g ? (b - r) / c + 2 : (r - g) / c + 4) + 360) % 360; };
      const lit = (name, where, rgb) => {
        report.push(`${name} ${where}: rgb(${rgb})`);
        // the quietest words are white at 60%
        const words = (lum(rgb.map((v) => 0.6 * 255 + 0.4 * v)) + 0.05) / (lum(rgb) + 0.05);
        assert.ok(words >= 4.5, `${name} cover: small grey words read on ${where}, ${words.toFixed(1)}:1 on rgb(${rgb})`);
        // an artist's page lights the window with the artist's photo, not with the playing cover
        if (where.startsWith('artist')) return;
        const chroma = Math.max(...rgb) - Math.min(...rgb);
        if (!(name in hues)) assert.ok(chroma <= 8, `${name} cover: ${where} takes on no colour the cover does not have, got rgb(${rgb})`);
        else if (chroma > 12) assert.ok(Math.abs(((hueOf(rgb) - hues[name] + 540) % 360) - 180) <= 25, `${name} cover: ${where} keeps its hue, got rgb(${rgb})`);
        (seen[where] ||= {})[name] = chroma;
      };
      for (const [name, colour] of Object.entries(covers)) {
        await page.run(`window.__prevAmb = document.querySelector('#tess-ambient canvas.on')`);
        await playCover(page, colour, ++n);
        await page.until(`document.querySelector('#tess-ambient canvas.on') && document.querySelector('#tess-ambient canvas.on') !== window.__prevAmb`, 2500);
        await settle(page, 180);
        const inWindow = await sample(page, `(() => {
          const r = (s) => document.querySelector(s).getBoundingClientRect();
          const low = (s) => { const b = r(s); return [b.left + 6, b.bottom - 40]; };
          return { windowTop: [innerWidth / 2, 6], window: [3, innerHeight / 2], library: low('.Root__nav-bar'), page: low('.Root__main-view'), side: low('.Root__right-sidebar'), bar: [r('#tess-bar').left + 110, r('#tess-bar').top + 8] };
        })()`);
        await page.run('document.querySelector("#tess-bar .tb-art").click()');
        await page.until('document.getElementById("tess-np").classList.contains("open")', 2500);
        await settle(page, 120);
        const inPlayer = await sample(page, '({ fullTop: [innerWidth / 2, 90], fullCorner: [12, innerHeight - 12], fullMiddle: [innerWidth / 2, innerHeight / 2] })');
        await page.run('document.querySelector("#tess-np .tn-close").click()');
        await page.until('!document.getElementById("tess-np").classList.contains("open")', 2500);
        await settle(page, 100);
        await page.run(`window.__prevAmb = document.querySelector('#tess-ambient canvas.on'); __fake.setPath('/artist/art1')`);
        await page.until(`document.documentElement.classList.contains('tess-artist') && document.querySelector('#tess-ambient canvas.on') !== window.__prevAmb`, 2500);
        await settle(page, 180);
        const onArtist = await sample(page, `({ artistWindow: [3, innerHeight / 2], artistSide: [document.querySelector('.Root__right-sidebar').getBoundingClientRect().left + 6, innerHeight - 60] })`);
        await page.run(`__fake.setPath('/')`);
        await page.until(`!document.documentElement.classList.contains('tess-artist')`, 2500);
        await settle(page, 100);
        for (const [where, rgb] of Object.entries({ ...inWindow, ...onArtist })) lit(name, where, rgb);
        for (const [where, rgb] of Object.entries(inPlayer)) {
          const max = Math.max(...rgb), chroma = max - Math.min(...rgb), [r, g, b] = rgb;
          const hue = !chroma ? 0 : (60 * (max === r ? (g - b) / chroma : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4) + 360) % 360;
          report.push(`${name} ${where}: rgb(${rgb})`);
          if (!(name in hues)) assert.ok(chroma <= 4, `${name} cover: ${where} is neutral, got rgb(${rgb})`);
          // a dark yellow leans to amber: kept at its own hue it reads as olive
          else assert.ok(chroma >= 4 && Math.abs(((hue - hues[name] + 540) % 360) - 180) <= (name === 'yellow' ? 20 : 12), `${name} cover: ${where} keeps hue ${hues[name]}, got rgb(${rgb})`);
        }
      }
      for (const name of Object.keys(hues)) assert.ok(seen.windowTop[name] >= 16, `a ${name} cover is seen in the window (${JSON.stringify(seen.windowTop)})`);
      // the floating queue
      await size(page, 800);
      await page.run('document.querySelector("#tess-bar .tb-queue").click()');
      await settle(page, 200);
      for (const [name, colour] of [['red', '#d21f1f'], ['blue', '#1f56d2']]) {
        await page.run(`window.__prevAmb = document.querySelector('#tess-ambient canvas.on')`);
        await playCover(page, colour, ++n);
        await page.until(`document.querySelector('#tess-ambient canvas.on') && document.querySelector('#tess-ambient canvas.on') !== window.__prevAmb`, 2500);
        await settle(page, 180);
        lit(name, 'floating queue', (await sample(page, `(() => { const b = document.querySelector('.Root__right-sidebar').getBoundingClientRect(); return { q: [b.left + 6, b.bottom - 40] }; })()`)).q);
      }
      if (process.env.SIZE_REPORT) appendFileSync(process.env.SIZE_REPORT, `== colour\n${report.join('\n')}\n`);
    }),
    it('search adds a song to the queue with Shift+Return and finds settings and updates', 'normal', async (page) => {
      const type = async (words, row) => {
        await page.run(`(() => { const i = document.querySelector('#tess-spot input'); i.value = '${words}'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
        assert.ok(await page.until(`[...document.querySelectorAll('#tess-spot .ts-row')].some((r) => r.dataset.name === '${row}')`, 3000), row);
      };
      const press = (more) => page.run(`document.querySelector('#tess-spot input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ${more} }))`);
      const added = () => page.run('(__fake.logs || []).filter((l) => /addToQueue/.test(l)).length');
      await page.run('document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }))');
      await type('test', 'Test Album One');
      await press('shiftKey: true');
      await wait(300);
      assert.equal(await added(), 0, 'an album is not queued');
      await type('midnight', 'Midnight City Lights');
      await press('shiftKey: true');
      assert.ok(await page.until('(__fake.logs || []).some((l) => /addToQueue/.test(l))', 3000), 'the song is added');
      assert.equal(await page.run('document.getElementById("tess-spot").hidden'), false, 'and the search stays open');
      await type('update', 'Check for updates');
      await type('settings', 'Settings');
      await press('');
      assert.ok(await page.until('(__fake.logs || []).some((l) => l === "push /preferences")', 3000), 'settings open');
    }),
    // ---------- the second round of review (#268) ----------
    ...[[1440, 900, 288], [1100, 750, 288], [800, 600, 72]].map(([width, height, library]) => slow(`panel, bar, greeting and Dial at ${width}`, 'layout', async (page) => {
      await size(page, width);
      await page.run(`document.querySelector('.Root__nav-bar').style.setProperty('--left-sidebar-width', '${library}')`);
      assert.ok(await page.until('document.querySelector("#tess-dial .td-cover.on")', 8000));
      await settle(page, 1800);
      const failed = [];
      const check = (ok, text) => { if (process.env.SIZE_REPORT) appendFileSync(process.env.SIZE_REPORT, `${ok ? 'ok  ' : 'FAIL'} ${width}: ${text}\n`); if (!ok) failed.push(text); };
      const m = await page.run(`(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        const panel = r('#main-view'), bar = r('#tess-bar'), dial = r('#tess-dial'), on = r('#tess-dial .td-cover.on');
        return { left: bar.left - panel.left, right: panel.right - bar.right, above: on.top - dial.top, inPage: !!document.querySelector('.main-home-content > #tess-home-masthead') };
      })()`);
      check(Math.abs(m.left - m.right) <= 1, `bar inset in the page panel: ${m.left} left, ${m.right} right (want equal)`);
      check(m.inPage, 'the greeting is part of the page and scrolls away with it');
      check(m.above >= 16, `space above the selected record: ${Math.round(m.above * 10) / 10} (want at least 16)`);
      // the ring round the selected record, playing or not, and the record's pulse: no colour in any shadow
      const shadows = await page.run(`(async () => {
        const dial = document.getElementById('tess-dial'), on = dial.querySelector('.td-cover.on');
        dial.classList.add('live', 'pulse');
        const style = document.createElement('style'); style.textContent = '#tess-dial * { transition: none !important; }'; document.head.appendChild(style);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const out = [on, dial.querySelector('.td-record')].map((e) => getComputedStyle(e).boxShadow);
        dial.classList.remove('live', 'pulse'); style.remove();
        return out;
      })()`);
      const coloured = shadows.join(' ').match(/rgba?\([^)]*\)/g).filter((c) => { const v = c.match(/[\d.]+/g).slice(0, 3).map(Number); return Math.max(...v) - Math.min(...v) > 4; });
      check(!coloured.length, `colour in the selected record's ring or the record's pulse: ${coloured.join(' ') || 'none'}`);
      for (const path of ['/', '/playlist/pl1', '/artist/art1']) {
        await page.run(`__fake.setPath('${path}')`);
        await settle(page, 1200);
        if (path.startsWith('/artist/')) check(await page.run(`getComputedStyle(document.querySelector('#main-view'), '::after').content === 'none'`), `${path} nothing drawn over the artist photo at the top`);
        // the page has no box: beside its content the window's own light shows, with no edge between them
        const box = await page.run(`(() => { const s = getComputedStyle(document.querySelector('#main-view')); return [s.backgroundColor, s.borderTopWidth, s.boxShadow]; })()`);
        check(/, 0\)$|transparent/.test(box[0]) && box[2] === 'none', `${path} the page has no box of its own: ${box}`);
        // the filters scroll away with the greeting instead of floating over the covers
        if (path === '/') check(await page.run(`(() => { const row = document.querySelector('.tess-home-sticky'); return !row || getComputedStyle(row).position === 'relative'; })()`), 'the filters are not pinned');
        // nothing under the bar: bright rows scrolled behind it end before the panel does
        await page.run(`(() => { const c = document.querySelector('.main-view-container__scroll-node-child'); const p = document.createElement('div'); p.id = 'rows'; p.style.cssText = 'height:2000px;background:#fff'; c.appendChild(p); const n = document.querySelector('.main-view-container__scroll-node'); n.scrollTop += p.getBoundingClientRect().top - n.getBoundingClientRect().top; })()`);
        await settle(page, 600);
        const under = await sample(page, `(() => { const p = document.querySelector('#main-view').getBoundingClientRect(), b = document.getElementById('tess-bar').getBoundingClientRect();
          return { below1: [p.left + 40, p.bottom - 4], below2: [p.left + p.width / 2, p.bottom - 4], above: [p.left + 40, b.top - 48] }; })()`);
        for (const k of ['below1', 'below2']) check(under[k].every((v) => v <= 90), `${path} strip under the bar is clear of the page: rgb(${under[k]})`);
        check(under.above[0] >= 225, `${path} the page is not faded well above the bar: rgb(${under.above})`);
        const end = await page.run(`(async () => { const n = document.querySelector('.main-view-container__scroll-node'); n.scrollTop = n.scrollHeight; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const gap = document.getElementById('tess-bar').getBoundingClientRect().top - document.getElementById('rows').getBoundingClientRect().bottom; document.getElementById('rows').remove(); n.scrollTop = 0; return gap; })()`);
        check(end >= 16, `${path} the last row ends ${Math.round(end)} above the bar (want at least 16)`);
      }
      assert.deepEqual(failed, []);
    })),
    it('a Dial cover that fails to load shows a placeholder, never a broken image', 'layout', async (page) => {
      assert.ok(await page.until('document.querySelector("#tess-dial .td-cover img")?.complete', 8000));
      await settle(page, 1500);
      await page.run(`document.querySelector('#tess-dial .td-cover img').src = '/nothing-here.png'`);
      await wait(600);
      assert.deepEqual(await page.run(`(() => { const c = document.querySelector('#tess-dial .td-cover'); return [getComputedStyle(c.querySelector('img')).visibility, c.classList.contains('noart'), getComputedStyle(c).backgroundImage.startsWith('url(')]; })()`), ['hidden', true, true]);
    }),
    ...[800, 1440, 1920].map((width) => it(`playlist pictures stay clear of labels and an artist's name reads on the photo at ${width}`, 'layout', async (page) => {
      await size(page, width);
      await page.run('__fake.setPath("/playlist/pl1")');
      assert.ok(await page.until('document.querySelector("#tess-shelf .sh-stage canvas")', 5000));
      await settle(page, 1400);
      assert.equal(await page.run('!!document.querySelector(".tp-disc")'), false, 'the record belongs to an album page');
      await page.run('__fake.setPath("/album/alb1")');
      assert.ok(await page.until('document.querySelector(".tp-disc")', 5000));
      await settle(page, 1400);
      const covers = await page.run(`(() => {
        const box = (n) => n.getBoundingClientRect(), title = box(document.querySelector('.main-entityHeader-headerText h1')), disc = box(document.querySelector('.tp-disc'));
        return { separate: disc.right <= title.left || disc.bottom <= title.top };
      })()`);
      assert.deepEqual(covers, { separate: true });
      await openArtist(page);
      await settle(page, 1200);
      // the name lies on the foot of the photo, which is darkened there: the photo is seen and the name still reads
      const photo = await page.run(`(() => {
        const frame = document.querySelector('.tess-hero-made'), img = frame.querySelector('.tess-hero-bg'), h1 = document.querySelector('.main-entityHeader-headerText h1');
        const text = h1.getBoundingClientRect(), box = frame.getBoundingClientRect();
        h1.style.visibility = 'hidden';
        return { visible: frame.clientHeight > 120 && getComputedStyle(img).backgroundImage.startsWith('url('), faceClear: text.top - box.top > box.height * 0.4,
          under: Object.fromEntries([0.05, 0.35, 0.65, 0.95].flatMap((u) => [0.2, 0.8].map((v) => [u + '_' + v, [text.left + u * Math.min(text.width, 320), text.top + v * text.height]]))) };
      })()`);
      assert.ok(photo.visible, 'the photo is there');
      assert.ok(photo.faceClear, 'the name stays in the lower part of the photo, off the face');
      const lum = (rgb) => rgb.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
      await settle(page, 200);
      for (const [where, rgb] of Object.entries(await sample(page, JSON.stringify(photo.under)))) {
        const reads = 1.05 / (lum(rgb) + 0.05);
        assert.ok(reads >= 4.5, `the artist's name reads on the photo at ${where}: ${reads.toFixed(1)}:1 on rgb(${rgb})`);
      }
    })),
    it('the expanded library and Settings align with their own content', 'layout', async (page) => {
      await size(page, 1440);
      await page.run(`(() => {
        const nav = document.querySelector('.Root__nav-bar');
        nav.querySelector('[aria-label="Expand Your Library"]').setAttribute('aria-label', 'Collapse Your Library');
        nav.style.setProperty('--left-sidebar-width', '1040');
      })()`);
      assert.ok(await page.until('document.querySelector(".ts-sleeve.playing")', 6000));
      await settle(page, 1500);
      const shelf = await page.run(`(() => {
        const lib = document.querySelector('.Root__nav-bar').getBoundingClientRect();
        const bar = document.querySelector('#tess-bar').getBoundingClientRect();
        const spine = document.querySelector('.ts-sleeve.playing');
        return { delta: (lib.left + lib.right - bar.left - bar.right) / 2, shadow: getComputedStyle(spine).boxShadow,
          paint: getComputedStyle(spine).backgroundColor, title: getComputedStyle(spine.querySelector('b')).color };
      })()`);
      assert.ok(Math.abs(shelf.delta) <= 1, `the player is centred on the shelf (off by ${shelf.delta})`);
      assert.doesNotMatch(shelf.shadow, /30, 215, 96/);
      assert.doesNotMatch(shelf.paint, /30, 215, 96/);
      assert.deepEqual(await page.run(`[...document.querySelectorAll('.ts-heading')].map(h => h.querySelector('h3').textContent)`), ['Playlists', 'Blends', 'Albums', 'Artists', 'Podcasts & books']);
      assert.notEqual(shelf.title, shelf.paint);
      await page.run(`document.querySelector('.Root__nav-bar').style.setProperty('--left-sidebar-width','288'); __fake.setPath('/preferences')`);
      assert.ok(await page.until('document.querySelector(".tess-set-nav") && document.querySelector(".tess-set-own")', 6000));
      await settle(page, 500);
      const offsets = await page.run(`['.tess-set-nav','.tess-set-own'].map(s => document.querySelector(s).getBoundingClientRect().top)`);
      assert.ok(Math.abs(offsets[0] - offsets[1]) <= 1, `Settings start together (${offsets})`);
    }),
    it('the resting artist line stays between words after the opening zoom finishes', 'layout', async (page) => {
      await size(page, 800);
      await page.run('document.querySelector("#tess-bar .tb-art").click()');
      assert.ok(await page.until(`getComputedStyle(document.querySelector('#tess-np.open')).transform === 'none'`));
      const stops = await page.run(`(() => {
        const p = document.querySelector('#tess-np .tn-text p'), span = p.firstElementChild;
        const animation = span.getAnimations()[0];
        animation.pause(); animation.currentTime = 2500;
        const edge = p.getBoundingClientRect().left + parseFloat(getComputedStyle(p).getPropertyValue('--tess-word-edge'));
        const range = document.createRange(), at = ${letterAt};
        return [...span.textContent.matchAll(/\\S+/g)].map(({ index, 0: word }) => {
          range.setStart(...at(span, index)); range.setEnd(...at(span, index + word.length));
          const r = range.getBoundingClientRect();
          return r.right <= edge ? 'whole' : r.left >= edge ? 'hidden' : 'cut';
        });
      })()`);
      assert.ok(stops.includes('whole') && stops.includes('hidden') && !stops.includes('cut'), stops.join(', '));
    }),
    it('a long artist line in full screen rests at its start and fades at both edges', 'layout', async (page) => {
      await size(page, 800);
      await settle(page, 1200);
      await page.run(`(() => { const t = __fake.tracks.t1; __fake.setTrack({ ...t, uri: 'spotify:track:long', metadata: { ...t.metadata, artist_name: 'An Artist With A Very Long Name Indeed And Friends', album_title: 'An Album Title That Also Goes On' } }); })()`);
      await page.run('document.querySelector("#tess-bar .tb-art").click()');
      assert.ok(await page.until('document.querySelector("#tess-np .tn-text p").classList.contains("scrolling")', 4000));
      await page.run('__fake.setPaused(true)');
      assert.ok(await page.run(`document.querySelector('#tess-np .tn-text p span').getAnimations()
        .some(a => a.animationName === 'tess-marquee' && a.playState === 'running')`), 'the visible artist line keeps moving while paused');
      const m = await page.run(`(() => { const p = document.querySelector('#tess-np .tn-text p'), span = p.firstElementChild, a = span.getAnimations()[0];
        a.pause(); a.currentTime = 2500;
        // The text ranges and the mask must be compared at the same point in the opening animation.
        const bounds = p.getBoundingClientRect();
        const edge = bounds.left + parseFloat(getComputedStyle(p).getPropertyValue('--tess-word-edge')) * bounds.width / p.offsetWidth;
        const range = document.createRange(), at = ${letterAt};
        const cut = [...span.textContent.matchAll(/\\S+/g)].some(({ index, 0: word }) => {
          range.setStart(...at(span, index)); range.setEnd(...at(span, index + word.length));
          const r = range.getBoundingClientRect();
          return r.left < edge && r.right > edge;
        });
        return { edge, cut, offset: span.getBoundingClientRect().left - p.parentElement.getBoundingClientRect().left, mask: getComputedStyle(p).maskImage || getComputedStyle(p).webkitMaskImage, rest: a.effect.getTiming().duration }; })()`);
      assert.ok(m.edge > 0 && !m.cut, 'the resting fade ends between words');
      assert.ok(Math.abs(m.offset) <= 1, `after 2.5s it still rests on the column's edge (${m.offset})`);
      assert.match(m.mask, /^linear-gradient\(90deg, (transparent|rgba\(0, 0, 0, 0\)).*(transparent|rgba\(0, 0, 0, 0\))[^,]*\)$/, 'both edges fade');
    }),
    // Spotify's own bar links the song's names and has the song menu on right-click; Tess's bar had neither.
    it('the song\u2019s names open their pages and right-click asks Spotify for its song menu', 'normal', async (page) => {
      const { click } = hands(page);
      const pushes = () => page.run(`(__fake.logs || []).filter((l) => l.startsWith('push'))`);
      const titleBefore = await page.run(title);
      await page.run('__fake.logs = []');
      await click('#tess-bar .tb-sub a');
      assert.deepEqual(await pushes(), ['push /artist/artt1']);
      await click('#tess-bar .tb-title a');
      assert.deepEqual((await pushes()).slice(1), ['push /album/albt1']);
      assert.equal(await page.run(title), titleBefore, 'the words are the same');
      await click('#tess-bar .tb-lyrics');
      assert.ok(await page.until('document.getElementById("tess-np").classList.contains("open")', 2000));
      await settle(page, 700);
      await click('#tess-np .tn-text p a');
      assert.ok(await page.until('!document.getElementById("tess-np").classList.contains("open")', 2000), 'the player makes way for the page');
      assert.deepEqual((await pushes()).slice(2), ['push /artist/artt1']);
      const rightClick = `document.querySelector('#tess-bar .tb-title').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 400, clientY: 500 }))`;
      await page.run(`(() => { const w = document.querySelector('[data-testid^="now-playing-widget"]');
        window.__asked = 0;
        w.addEventListener('contextmenu', (e) => { e.preventDefault(); __asked++; document.body.insertAdjacentHTML('beforeend', '<div id="context-menu">Spotify menu</div>'); }); })()`);
      await page.run(rightClick);
      await wait(400);
      assert.equal(await page.run('__asked'), 1, 'Spotify is asked for its menu');
      assert.equal(await page.run('document.getElementById("tess-menu").hidden'), true, 'and Tess adds none of its own');
      // a Spotify that does not answer leaves Tess's small menu
      await page.run(`document.getElementById('context-menu').remove(); document.querySelector('[data-testid^="now-playing-widget"]').remove()`);
      await page.run(rightClick);
      assert.ok(await page.until('!document.getElementById("tess-menu").hidden', 2000));
      assert.ok(await page.run('[...document.querySelectorAll("#tess-menu button")].some((b) => b.textContent === "Add to queue")'));
    }),
    // ---------- artwork is shown as it is: nothing drawn over the still cover (#268, the owner's word) ----------
    slow('the bar, playlist header and full-screen covers show the source picture pixel for pixel', 'layout', async (page) => {
      await size(page, 1440);
      await settle(page, 1500);
      // flat quarters in mid tones, so any sheen, tint, edge line or filter moves a number
      await page.run(`(() => {
        const c = document.createElement('canvas'); c.width = c.height = 600; const x = c.getContext('2d');
        ['#c02828', '#28a050', '#2848c0', '#808080'].forEach((f, i) => { x.fillStyle = f; x.fillRect((i % 2) * 300, Math.floor(i / 2) * 300, 300, 300); });
        window.__art = c.toDataURL();
        const t = __fake.tracks.t1;
        __fake.setTrack({ ...t, uri: 'spotify:track:art', metadata: { ...t.metadata, image_xlarge_url: __art }, album: { ...t.album, images: [{ url: __art }] } });
      })()`);
      const failed = [];
      // inside the straight edges, away from the rounded corners: by each edge, in each quarter, and where a sheen falls
      // off the middle lines, where the picture's own quarters meet and half a pixel of rounding picks the other colour
      const spots = [[0.45, 0.03], [0.03, 0.45], [0.97, 0.45], [0.45, 0.97], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8], [0.3, 0.1], [0.1, 0.3]];
      const compare = async (name, selector) => {
        await settle(page, 700);
        const box = await page.run(`(() => { const b = document.querySelector('${selector}').getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; })()`);
        const points = Object.fromEntries(spots.map(([u, v], i) => [i, [Math.floor(box[0] + u * box[2]), Math.floor(box[1] + v * box[3])]]));
        const seen = await sample(page, JSON.stringify(points));
        const want = await page.run(`(async () => { const i = new Image(); i.src = __art; await i.decode(); const c = document.createElement('canvas'); c.width = c.height = 600; const x = c.getContext('2d'); x.drawImage(i, 0, 0);
          return ${JSON.stringify(spots)}.map(([u, v]) => [...x.getImageData(Math.min(599, u * 600), Math.min(599, v * 600), 1, 1).data].slice(0, 3)); })()`);
        const off = spots.map((spot, i) => [spot, seen[i], want[i]]).filter(([, a, b]) => a.some((v, k) => Math.abs(v - b[k]) > 3));
        if (process.env.SIZE_REPORT) appendFileSync(process.env.SIZE_REPORT, `${off.length ? 'FAIL' : 'ok  '} ${name} artwork: ${spots.length - off.length} of ${spots.length} points match the source\n`);
        if (off.length) failed.push(`${name}: ${off.map(([s, a, b]) => `at ${s} rgb(${a}), source rgb(${b})`).join('; ')}`);
      };
      await compare('bar', '#tess-bar .tb-art img');
      await page.run('__fake.setPath("/playlist/pl1")');
      await settle(page, 1500);
      await page.run(`document.querySelector('#main-view .main-entityHeader-imageContainer img').src = __art`);
      await compare('playlist header', '#main-view .main-entityHeader-imageContainer img');
      await page.run('document.querySelector("#tess-bar .tb-art").click()');
      await wait(1500);
      await page.run(`document.querySelector('#tess-np [data-look="cover"]')?.click()`);
      await wait(900);
      await compare('full screen', '#tess-np .tn-cover');
      assert.deepEqual(failed, []);
    }),
    it('top bar, search fields and queue header, with a white cover', 'layout', async (page) => {
      await size(page, 1440);
      assert.ok(await page.until('document.querySelector("#tess-dial .td-cover:not(.on) img")?.complete', 8000));
      await playCover(page, '#ffffff', 'w');
      await settle(page, 1800);
      const failed = [];
      const check = (ok, text) => { if (process.env.SIZE_REPORT) appendFileSync(process.env.SIZE_REPORT, `${ok ? 'ok  ' : 'FAIL'} ${text}\n`); if (!ok) failed.push(text); };
      const home = await page.run(`(() => { const b = document.querySelector('#global-nav-bar button[aria-label="Home"]'), r = b.getBoundingClientRect();
        return [...b.querySelectorAll('svg')].filter((s) => s.checkVisibility()).map((s) => { const g = s.getBoundingClientRect(); return Math.hypot(g.left + g.width / 2 - r.left - r.width / 2, g.top + g.height / 2 - r.top - r.height / 2); }); })()`);
      check(home.length === 1 && home[0] <= 1, `Home shows ${home.length} icon(s), ${home.map((d) => Math.round(d)).join(', ')}px off centre (want one, centred)`);
      // Spotify swaps in a fresh house on Home. Read at once, before any of Tess's scripts can run, as in a hidden window;
      // whether it lands before Tess's icon or after it, one house shows
      const swapped = await page.run(`(() => { const b = document.querySelector('#global-nav-bar button[aria-label="Home"]');
        const old = b.querySelector('svg:not([data-tess-ico])'), mine = b.querySelector('svg[data-tess-ico]'), box = mine.parentElement;
        const shown = () => [...b.querySelectorAll('svg')].filter((s) => s.checkVisibility()).length;
        const fresh = old.cloneNode(true); fresh.removeAttribute('data-tess-orig-ico'); old.remove();
        box.appendChild(fresh); const after = shown();
        box.insertBefore(fresh, mine); const before = shown();
        return [after, before]; })()`);
      check(swapped.join() === '1,1', `Home icons showing right after Spotify swaps in a new one (after, before Tess's): ${swapped.join(', ')}`);
      // drawn pixels against what surrounds them: an icon or a placeholder has to stand out
      const contrast = async (name, box) => {
        const [x, y, w, h] = await page.run(box);
        const points = {};
        for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) points[`${i}_${j}`] = [Math.floor(x) + i, Math.floor(y) + j];
        const light = Object.values(await sample(page, JSON.stringify(points))).map((c) => c.map((v) => (v /= 255, v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))).map(([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b).sort((p, q) => p - q);
        const ratio = (light.at(-1) + 0.05) / (light[light.length >> 1] + 0.05);
        check(ratio >= 4.5, `${name} contrast ${ratio.toFixed(1)}:1 (want 4.5)`);
      };
      for (const label of ['Search', 'Browse']) await contrast(`${label} button`, `(() => { const s = [...document.querySelectorAll('#global-nav-bar form button[aria-label="${label}"] svg')].find((e) => e.checkVisibility()).getBoundingClientRect(); return [s.left, s.top, s.width, s.height]; })()`);
      await contrast('library search placeholder', `(() => { const r = document.querySelector('.tt-search input').getBoundingClientRect(); return [r.left, r.top, 44, r.height]; })()`);
      const q = await page.run(`(() => {
        const side = document.querySelector('.Root__right-sidebar').getBoundingClientRect();
        const seen = (s) => [...document.querySelectorAll(s)].filter((e) => e.checkVisibility());
        const heights = (s) => seen(s).map((e) => Math.round(e.getBoundingClientRect().height));
        return { header: heights('.main-nowPlayingView-headerContainer button'), top: heights('.main-globalNav-contentRight button'),
          tab: seen('.Root__right-sidebar [data-encore-id="tabItem"]')[0].getBoundingClientRect().left - side.left, row: document.querySelector('#queue-panel .q-row img').getBoundingClientRect().left - side.left };
      })()`);
      check(new Set(q.header).size === 1, `queue header button heights: ${q.header.join(', ')}`);
      check(new Set(q.top).size === 1, `top right button heights: ${q.top.join(', ')}`);
      check(Math.abs(q.tab - q.row) <= 1, `"Queue" starts ${q.tab}px into the panel, the rows ${q.row}px`);
      assert.deepEqual(failed, []);
    }),
    ...[1440, 1100, 800].map((width) => it(`every Dial cover shows its own picture at ${width}, at two angles of the spinning record`, 'layout', async (page) => {
      // tall enough that neither the pinned header nor the bar lies over the card
      await page.send('Emulation.setDeviceMetricsOverride', { width, height: 1100, deviceScaleFactor: 1, mobile: false });
      assert.ok(await page.until('document.querySelectorAll("#tess-dial .td-cover img").length === 12 && [...document.querySelectorAll("#tess-dial .td-cover img")].every((i) => i.complete)', 8000));
      await page.run(`document.getElementById('tess-dial').scrollIntoView({ block: 'center' })`);
      await homeReady(page);
      const failed = [];
      // nothing left out: the selected cover and the ones beside it, right up to the straight edges and in from the corners
      for (const turn of [0.25, 0.75]) {
        await page.run(`(() => { const r = document.querySelector('#tess-dial .td-record'), a = r.getAnimations()[0]; a.pause(); a.currentTime = a.effect.getTiming().duration * ${turn}; })()`);
        await settle(page, 400);
        // Home can refresh the ring between the two screenshots. Read the expected pixels from
        // the covers actually on screen at this angle.
        const covers = await page.run(`(() => [...document.querySelectorAll('#tess-dial .td-cover')].filter((c) => Number(c.style.zIndex) >= 20).map((c, n) => { // the far half stands behind the record
          const img = c.querySelector('img'), r = img.getBoundingClientRect();
          if (!img.complete || !img.naturalWidth) return { name: c.getAttribute('aria-label'), broken: img.getAttribute('src'), spots: [] };
          const round = c.classList.contains('round');
          const k = document.createElement('canvas'); k.width = Math.round(r.width); k.height = Math.round(r.height);
          const x = k.getContext('2d'); x.drawImage(img, 0, 0, k.width, k.height);
          const steps = [0.06, 0.2, 0.35, 0.5, 0.65, 0.8, 0.94];
          const spots = steps.flatMap((u) => steps.map((v) => [u, v])).filter(([u, v]) => (round ? Math.hypot(u - 0.5, v - 0.5) < 0.45 : !((u < 0.1 || u > 0.9) && (v < 0.1 || v > 0.9))));
          const out = [];
          for (const [u, v] of spots) {
            const px = Math.floor(r.left + u * r.width), py = Math.floor(r.top + v * r.height);
            // the covers stand in a row, one behind the other: only what is in front counts, clear of its neighbour's soft shadow
            if ([[0, 0], [-24, 0], [24, 0], [0, -46]].some(([dx, dy]) => { const o = document.elementFromPoint(px + dx, py + dy)?.closest('.td-cover'); return dx || dy ? o && o !== c && Number(o.style.zIndex) > Number(c.style.zIndex) : o !== c; })) continue;
            const data = x.getImageData(Math.floor(px + 0.5 - r.left) - 1, Math.floor(py + 0.5 - r.top) - 1, 3, 3).data;
            const near = [...Array(9)].map((_, i) => [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]);
            // a point on an edge inside the picture itself says nothing about what is drawn over it
            if (near.every((p) => p.every((q, i) => Math.abs(q - near[4][i]) <= 2))) out.push({ at: [u, v], point: [px, py], want: near[4] });
          }
          return { name: c.getAttribute('aria-label'), on: c.classList.contains('on'), spots: out };
        }))()`);
        // Spotify's own DJ picture comes from the internet, which this browser cannot reach: it shows Tess's placeholder
        assert.deepEqual(covers.filter((c) => c.broken !== undefined && !c.broken.startsWith('https://lexicon-assets.spotifycdn.com/')).map((c) => `${c.name}: ${c.broken}`), [], 'every stand-in cover loads');
        for (let n = covers.length - 1; n >= 0; n--) if (covers[n].broken !== undefined) covers.splice(n, 1);
        const counts = covers.map((c) => c.spots.length);
        assert.ok(covers.find((c) => c.on).spots.length >= 10 && counts.filter((n) => n >= 5).length >= 4, `enough flat points in view on the covers: ${counts.join(', ')}`);
        const seen = await sample(page, JSON.stringify(Object.fromEntries(covers.flatMap((c, n) => c.spots.map((s, i) => [`${n}_${i}`, s.point])))));
        covers.forEach((c, n) => {
          const off = c.spots.map((s, i) => [s, seen[`${n}_${i}`]]).filter(([s, got]) => s.want.some((v, k) => Math.abs(v - got[k]) > 3));
          if (process.env.SIZE_REPORT) appendFileSync(process.env.SIZE_REPORT, `${off.length ? 'FAIL' : 'ok  '} ${width}: Dial cover ${n}${c.on ? ' (selected)' : ''}, record at ${turn} turn: ${c.spots.length - off.length} of ${c.spots.length} points match\n`);
          if (off.length) failed.push(`${turn} turn, cover ${n}${c.on ? ' (selected)' : ''}: ${off.length} of ${c.spots.length} off, first at ${off[0][0].at} rgb(${off[0][1]}), picture rgb(${off[0][0].want})`);
        });
      }
      assert.deepEqual(failed, []);
      // the chosen cover is the one in the middle, in front of all the others and the largest
      const front = await page.run(`(() => { const w = document.querySelector('#tess-dial .td-wheel').getBoundingClientRect(), all = [...document.querySelectorAll('#tess-dial .td-cover')];
        const at = (c) => { const b = c.getBoundingClientRect(); return { on: c.classList.contains('on'), off: Math.abs(b.left + b.width / 2 - w.left - w.width / 2), width: b.width, z: Number(c.style.zIndex) }; };
        const on = at(all.find((c) => c.classList.contains('on'))), rest = all.map(at).filter((c) => !c.on);
        return { off: on.off, largest: rest.every((c) => c.width < on.width), front: rest.every((c) => c.z < on.z) }; })()`);
      assert.ok(front.off <= 1 && front.largest && front.front, `the chosen cover stands in the middle, in front: ${JSON.stringify(front)}`);
    })),
    it('blurred lyrics have room at the left, so their edge is not cut flat', 'layout', async (page) => {
      await page.run('document.querySelector("#tess-bar .tb-art").click()');
      assert.ok(await page.until('document.querySelectorAll("#tess-np .tn-line").length > 1', 6000));
      for (const width of [1440, 800]) {
        await size(page, width);
        await settle(page, 900);
        const room = await page.run(`document.querySelector('#tess-np .tn-line').getBoundingClientRect().left - document.querySelector('#tess-np .tn-lyrics').getBoundingClientRect().left`);
        assert.ok(room >= 15.5, `${width}: ${room}px left of the lyric text inside its clipped box`);
        // the sung line is drawn larger: its column keeps room for that, and the timing pill lies on no line
        const fit = await page.run(`(() => { const r = (q) => document.querySelector('#tess-np ' + q).getBoundingClientRect(); const c = r('.tn-lyrics'), l = r('.tn-lines'), p = r('.tn-sync'); return { spare: c.right - l.left - l.width * 1.02, over: p.left < c.right && p.right > c.left && p.top < c.bottom && p.bottom > c.top }; })()`);
        assert.ok(fit.spare >= 0 && !fit.over, `${width}: ${JSON.stringify(fit)}`);
      }
    }),
    it('the Play triangle is black on playlist and artist pages', 'layout', async (page) => {
      for (const path of ['/playlist/pl1', '/artist/art1']) {
        await page.run(`__fake.setPath('${path}')`);
        await settle(page, 1200);
        assert.equal(await page.run(`getComputedStyle(document.querySelector('#main-view [data-testid="action-bar-row"] [data-encore-id="buttonPrimary"] svg')).color`), 'rgb(0, 0, 0)', path);
      }
    }),
    it('the plus saves the song: it never hides it or skips', 'normal', async (page) => {
      for (const label of ['Add to Liked Songs', 'Add to Your Library', 'Hinzufügen']) {
        await spotifyCorner(page, label);
        assert.deepEqual(await pressed(page, '#tess-bar .tb-heart'), ['saved'], `bar, "${label}"`);
      }
      await page.run(`document.querySelector('#tess-bar .tb-lyrics').click()`);
      await settle(page, 900);
      assert.deepEqual(await pressed(page, '#tess-np .tn-heart'), ['saved'], 'full screen');
      // nothing to save with: the plus does nothing at all
      await page.run(`document.querySelector('[data-testid="now-playing-widget-v2"] [data-testid="add-button"]').remove()`);
      assert.deepEqual(await pressed(page, '#tess-np .tn-heart'), []);
    }),
    it('the plus shows saved when Spotify says the song is saved', 'normal', async (page) => {
      await spotifyCorner(page);
      await page.run(`document.querySelector('[data-testid="add-button"]').setAttribute('aria-checked', 'true'); __fake.setTrack(__fake.tracks.t2)`);
      assert.ok(await page.until(`document.querySelector('#tess-bar .tb-heart').classList.contains('active')`, 4000));
    }),
    ...[[1920, 1080], [1440, 900], [1100, 750], [800, 600]].map(([width, height]) => slow(`bar and full-screen controls at ${width}: none is covered, and each does only its own job`, 'layout', async (page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await spotifyCorner(page);
      await page.run(`(() => {
        const bar = document.querySelector('[data-testid="now-playing-bar"]');
        const press = (sel, name) => bar.querySelector(sel).addEventListener('click', () => (__fake.logs ||= []).push(name));
        press('[data-testid="control-button-queue"]', 'queue-button');
        press('[aria-label="Connect to a device"]', 'devices-button');
        press('[data-testid="pip-toggle-button"]', 'spotify-miniplayer');
        const dj = document.createElement('button');
        dj.innerHTML = '<svg></svg>';
        dj.addEventListener('click', () => (__fake.logs ||= []).push('dj-button'));
        bar.append(dj);
        window.dispatchEvent(new Event('resize'));
        __fake.setTrack(__fake.tracks.t1);
      })()`);
      assert.ok(await page.until(`document.querySelector('#tess-bar').dataset.fit && !document.querySelector('#tess-bar .tb-dj').hidden`, 4000));
      await settle(page, 600);
      const wrong = [];
      // [control, what it may set off]
      const job = async (selector, may = []) => {
        for (const where of await covered(page, selector)) wrong.push(`${selector}: ${where}`);
        const did = await pressed(page, selector);
        if (did.join() !== may.join()) wrong.push(`${selector} did [${did}], its job is [${may}]`);
      };
      const known = (root, list) => page.run(`[...document.querySelectorAll('${root} button')]
        .filter((b) => b.checkVisibility({ visibilityProperty: true }) && !b.matches(${JSON.stringify(list.join())}))
        .map((b) => b.className)`);
      const bar = { heart: ['saved'], shuffle: ['toggleShuffle'], prev: ['back'], play: ['togglePlay'], next: ['next'], repeat: ['toggleRepeat'], dj: ['dj-button'], queue: ['queue-button'], devices: ['devices-button'], mini: null, lyrics: null, art: null, more: null };
      assert.deepEqual(await known('#tess-bar', Object.keys(bar).map((k) => '.tb-' + k)), [], 'every bar button has a job listed here');
      for (const [name, may] of Object.entries(bar)) {
        if (may && await page.run(`document.querySelector('#tess-bar .tb-${name}').checkVisibility()`)) await job('#tess-bar .tb-' + name, may);
      }
      if (await page.run(`document.querySelector('#tess-bar .tb-more').checkVisibility()`)) {
        await job('#tess-bar .tb-more');
        for (const k of await page.run(`[...document.querySelectorAll('#tess-more button:not([hidden])')].map((b) => b.dataset.k)`)) {
          if (!await page.run(`!document.getElementById('tess-more').hidden`)) await pressed(page, '#tess-bar .tb-more');
          if (bar[k]) await job(`#tess-more button[data-k="${k}"]`, bar[k]);
        }
        if (await page.run(`!document.getElementById('tess-more').hidden`)) await pressed(page, '#tess-bar .tb-more');
      }
      for (const open of ['.tb-art', '.tb-lyrics']) {
        if (!await page.run(`document.querySelector('#tess-bar ${open}').checkVisibility()`)) continue;
        await job('#tess-bar ' + open);
        await page.until('document.getElementById("tess-np").classList.contains("open")', 2500);
        await settle(page, 180);
        await pressed(page, '#tess-np .tn-close');
        await page.until('!document.getElementById("tess-np").classList.contains("open")', 2500);
        await settle(page, 180);
      }
      await job('#tess-bar .tb-art');
      await page.until('document.getElementById("tess-np").classList.contains("open")', 2500);
      await settle(page, 180);
      for (const [name, may] of [['heart', ['saved']], ['shuffle', ['toggleShuffle']], ['prev', ['back']], ['play', ['togglePlay']], ['next', ['next']], ['repeat', ['toggleRepeat']], ['q', []], ['heart', ['saved']], ['play', ['togglePlay']], ['q', []], ['lyr', []], ['lyr', []], ['devices', ['devices-button']]]) {
        await job('#tess-np .tn-' + name, may);
        await settle(page, 120);
      }
      for (const sel of ['#tess-np .tn-sync button[data-d="-0.5"]', '#tess-np .tn-sync button[data-d="0.5"]']) {
        if (await page.run(`document.querySelector('${sel}').checkVisibility({ visibilityProperty: true, opacityProperty: true })`)) await job(sel);
      }
      for (const look of await page.run(`[...document.querySelectorAll('#tess-np .tn-look button')].filter((b) => b.checkVisibility()).map((b) => b.dataset.look)`)) {
        await job(`#tess-np .tn-look button[data-look="${look}"]`);
        await settle(page, 180);
      }
      await job('#tess-np .tn-more', ['push']);
      assert.deepEqual(wrong, []);
    })),
    it('Home and the library: hiding, choosing and opening never start the music', 'layout', async (page) => {
      assert.ok(await page.until(`${rows} > 3 && document.querySelector('.th-choice') && document.querySelectorAll('#tess-dial .td-cover').length > 2`, 8000));
      await settle(page, 800);
      const wrong = [];
      const job = async (selector, may = []) => {
        await page.run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`);
        await settle(page, 200);
        // some buttons only show once the pointer is there
        const { x, y } = await page.run(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await settle(page, 300);
        for (const where of await covered(page, selector)) wrong.push(`${selector}: ${where}`);
        const did = await pressed(page, selector);
        if (did.join() !== may.join()) wrong.push(`${selector} did [${did}], its job is [${may}]`);
      };
      await job('.th-choice .th-less');
      await job('#tess-dial .td-open', ['push']);
      await page.run(`__fake.setPath('/')`);
      await settle(page, 800);
      if (await page.run(`!!document.querySelector('.th-hide')?.checkVisibility()`)) await job('.th-hide');
      await job('#tess-timeline .tt-item', ['push']);
      await page.run(`__fake.setPath('/')`);
      await settle(page, 800);
      if (await page.run(`!!document.querySelector('#tess-timeline .tt-hide')`)) {
        await page.run(`document.querySelector('#tess-timeline .tt-hide').focus()`);
        await job('#tess-timeline .tt-hide');
      }
      assert.deepEqual(wrong, []);
    }),
    it('the Dial: a quick second click plays only the cover the first one was on', 'layout', async (page) => {
      assert.ok(await page.until(`document.querySelectorAll('#tess-dial .td-cover').length > 3`, 8000));
      await settle(page, 600);
      // two quick clicks, the second counted by the browser as a double click
      const press = (i, detail) => page.run(`document.querySelectorAll('#tess-dial .td-cover')[${i}].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: ${detail} }))`);
      const played = () => page.run(`(__fake.logs || []).filter((l) => /^(playUri|togglePlay|PlayerAPI.play)/.test(l)).length`);
      await press(1, 1);
      await press(2, 2);
      await wait(400);
      assert.equal(await played(), 0, 'the ring turned under the pointer: nothing plays');
      await press(3, 1);
      await press(3, 2);
      await wait(400);
      assert.equal(await played(), 1, 'a double click on one cover still plays it');
    }),
    slow('the panel, library tools, settings and full-screen queue and words: nothing moves the music unasked', 'normal', async (page) => {
      const wrong = [];
      const job = async (selector, may = []) => {
        const did = await pressed(page, selector);
        if (did.join() !== may.join()) wrong.push(`${selector} did [${did}], its job is [${may}]`);
      };
      const shows = (selector) => page.run(`!!document.querySelector(${JSON.stringify(selector)})?.checkVisibility({ visibilityProperty: true })`);
      assert.ok(await page.until(`${rows} > 3 && document.querySelector('.tess-side-cover')`, 8000));
      await settle(page, 800);
      await job('.tt-filter');
      for (const chip of ['.tt-none', '.tt-all', '.tt-chips button']) if (await shows(chip)) await job(chip);
      await job('.tt-filter');
      for (const look of ['cover', 'canvas', 'vinyl', 'cover']) if (await shows(`.tess-side-look button[data-look="${look}"]`)) await job(`.tess-side-look button[data-look="${look}"]`);
      for (const sel of ['.tsl-open', '.tess-side-cover']) {
        if (!await shows(sel)) continue;
        await job(sel);
        await settle(page, 900);
        await pressed(page, '#tess-np .tn-close');
        await settle(page, 700);
      }
      await page.run(`document.querySelector('#tess-bar .tb-lyrics').click()`);
      await settle(page, 900);
      // a line of the words jumps there, and only there
      assert.ok(await page.until(`document.querySelectorAll('#tess-np .tn-line').length > 3`));
      const line = await page.run(`(() => { const r = document.querySelector('#tess-np .tn-line.active, #tess-np .tn-line').getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; })()`);
      const from = await page.run('(__fake.logs || []).length');
      await clickAt(page, line.x, line.y);
      await wait(300);
      assert.deepEqual((await page.run(`(__fake.logs || []).slice(${from})`)).filter((l) => MOVED.test(l)).map((l) => l.split(' ')[0]), ['seek'], 'a line of the words');
      await job('#tess-np .tn-q');
      await settle(page, 900);
      // a waiting cover in the queue plays that song; the other buttons there do not
      if (await shows('#tess-np .tn-flow-now')) await job('#tess-np .tn-flow-now');
      await job('#tess-np .tn-gear', ['push']);
      await settle(page, 900);
      for (const sel of await page.run(`[...document.querySelectorAll('.tess-set-nav button, .tess-set-switch')].map((b, i) => (b.dataset.sweep = i, '[data-sweep="' + i + '"]'))`)) {
        if (!await shows(sel)) continue;
        await page.run(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`);
        await job(sel);
      }
      assert.deepEqual(wrong, []);
    }),
    it('Home play buttons start what they name and nothing else', 'layout', async (page) => {
      assert.ok(await page.until(`document.querySelector('.th-choice .th-pick') && document.querySelectorAll('#tess-dial .td-cover').length > 2 && !document.querySelector('.th-current').hidden`, 8000));
      await settle(page, 800);
      const wrong = [];
      for (const [selector, may] of [['.th-current', ['togglePlay']], ['.th-choice .th-pick', ['playUri']], ['#tess-dial .td-play', null], ['#tess-otd .otd-song', ['PlayerAPI.play']]]) {
        if (!await page.run(`!!document.querySelector(${JSON.stringify(selector)})?.checkVisibility()`)) continue;
        await page.run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`);
        await settle(page, 300);
        const did = await pressed(page, selector);
        if (may ? did.join() !== may.join() : !(did.length === 1 && /^(playUri|togglePlay)$/.test(did[0]))) wrong.push(`${selector} did [${did}]`);
      }
      assert.deepEqual(wrong, []);
    }),
    ...[[1440, 900], [1100, 750]].map(([width, height]) => it(`transport buttons at ${width}: each glyph sits in the middle of its circle, evenly spaced round Play`, 'layout', async (page) => {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      const measure = (prefix, column) => page.run(`(() => {
        const mid = (r) => r.left + r.width / 2;
        const out = {};
        for (const name of ['shuffle', 'prev', 'play', 'next', 'repeat']) {
          const b = document.querySelector('${prefix}' + name);
          const shapes = [...b.querySelectorAll('svg path, svg rect')].map((n) => n.getBoundingClientRect());
          const left = Math.min(...shapes.map((r) => r.left)), right = Math.max(...shapes.map((r) => r.right));
          out[name] = { glyph: (left + right) / 2 - mid(b.getBoundingClientRect()), at: mid(b.getBoundingClientRect()) };
        }
        out.column = mid(document.querySelector('${column}').getBoundingClientRect());
        return out;
      })()`);
      const check = async (prefix, column, where) => {
        const m = await measure(prefix, column);
        // Play's triangle leans right on purpose: a triangle centred by its box looks left of centre
        for (const [name, most] of [['shuffle', .1], ['prev', .1], ['play', .25], ['next', .1], ['repeat', .1]]) {
          assert.ok(Math.abs(m[name].glyph) <= most, `${where} ${name} is ${m[name].glyph.toFixed(2)}px off centre`);
        }
        assert.ok(Math.abs(m.play.at - m.column) < .1, `${where}: Play is ${(m.play.at - m.column).toFixed(2)}px off the middle`);
        assert.ok(Math.abs((m.play.at - m.prev.at) - (m.next.at - m.play.at)) < .1, `${where}: Previous and Next are evenly spaced`);
        assert.ok(Math.abs((m.play.at - m.shuffle.at) - (m.repeat.at - m.play.at)) < .1, `${where}: Shuffle and Repeat are evenly spaced`);
      };
      assert.ok(await page.until('document.querySelector("#tess-bar").dataset.fit', 4000));
      await settle(page, 600);
      await check('#tess-bar .tb-', '#tess-bar', 'bar');
      await page.run(`document.querySelector('#tess-bar .tb-art').click()`);
      await settle(page, 1800);
      await check('#tess-np .tn-', '#tess-np .tn-scrub', 'full screen');
    })),
    it('full-screen Shuffle and Repeat switch, and show it, all the way round', 'normal', async (page) => {
      await page.run(`document.querySelector('#tess-bar .tb-lyrics').click()`);
      await settle(page, 900);
      // what a person can see of one button: its colour against "off", the dot, and the "1" for one song
      const look = (name) => page.run(`(() => {
        const b = document.querySelector('#tess-np .tn-${name}');
        const dot = getComputedStyle(b, '::before'), one = getComputedStyle(b, '::after');
        // the dot is placed from the button's own box, so the button must be what it is placed in
        return { color: getComputedStyle(b).color, dot: dot.content !== 'none' && parseFloat(dot.width) > 0 && getComputedStyle(b).position === 'relative', one: one.content === '"1"' };
      })()`);
      // a cover with a colour of its own, so "on" has one to show
      await page.run(`document.documentElement.style.setProperty('--tess-accent', 'rgb(250, 80, 120)')`);
      const press = async (name) => {
        assert.deepEqual(await pressed(page, '#tess-np .tn-' + name), [name === 'shuffle' ? 'toggleShuffle' : 'toggleRepeat']);
        // off the button, so the colour read is not the hover one
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 120 });
        await settle(page, 150);
        return look(name);
      };
      const off = { shuffle: await look('shuffle'), repeat: await look('repeat') };
      assert.deepEqual([off.shuffle.dot, off.repeat.dot, off.repeat.one], [false, false, false]);
      const on = { color: 'rgb(250, 80, 120)', dot: true, one: false };
      assert.deepEqual(await press('shuffle'), on, 'shuffle on');
      assert.deepEqual(await press('shuffle'), off.shuffle, 'shuffle off again');
      assert.deepEqual(await press('repeat'), on, 'repeat all');
      assert.deepEqual(await press('repeat'), { ...on, one: true }, 'repeat one');
      assert.deepEqual(await press('repeat'), off.repeat, 'repeat off again');
      // Spotify changes it from somewhere else (its own menu, a phone): the buttons follow
      await page.run(`Spicetify.Player.setShuffle(true); __fake.emitPlayerEvent('update', { data: Spicetify.Player.data })`);
      assert.ok(await page.until(`document.querySelector('#tess-np .tn-shuffle').classList.contains('active')`, 4000), 'follows a change made elsewhere');
    }),
    it('update card: once per release, after an update and for a staged one, and never after opting out (#323)', 'normal', async (page) => {
      const card = 'document.getElementById("tess-update")';
      const text = `(${card}?.textContent || '').replace(/\\s+/g, ' ')`;
      const reload = async () => {
        // keep=1: the stand-in page otherwise empties Tess's storage on every load
        const url = await page.run('(() => { const u = new URL(location.href); u.searchParams.set("keep", "1"); u.searchParams.set("n", Date.now()); return u.href; })()');
        const loaded = page.loaded();
        await page.send('Page.navigate', { url });
        await loaded;
        assert.ok(await page.until('window.__tessReady && document.getElementById("tess-bar")', 14000), 'Tess starts again');
      };
      const offer = (o) => page.run(`window.__applied = []; window.__tessUpdate = { offer: ${JSON.stringify(o)}, apply: async (v) => { __applied.push(v); return ${o.ok !== false}; } }; window.dispatchEvent(new Event('tess:update'))`);
      assert.ok(await page.until(`${card}?.checkVisibility()`, 4000), 'the first run of a release says what changed');
      assert.match(await page.run(text), /Tess, updated\..*9\.0\.1.*Skip this time.*Never show again/);
      assert.equal(await page.run(`${card}.querySelector('.tu-now, .tu-later, p')`), null, 'nothing to apply');
      assert.ok(await page.run(`!${card}.contains(document.activeElement)`), 'takes no focus');
      assert.ok(await page.until(`${card}.querySelector('.tu-record.on canvas').width > 0`, 3000), 'its record is wound');
      assert.ok(await page.run(`${card}.offsetHeight < 64 && !${card}.querySelector('ul').checkVisibility()`), 'a strip until it is opened');
      for (const [width, height, open] of [[1440, 900], [900, 640], [900, 640, true], [1440, 900, true]]) {
        if (open) await page.run(`${card}.querySelector('.tu-open').click()`);
        await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await settle(page, 900);
        assert.deepEqual(await page.run(`(() => { const c = ${card}.getBoundingClientRect(); return [...document.querySelectorAll('#tess-bar button, #tess-bar input, #tess-dial button, .tn-look button')].filter((n) => n.checkVisibility()).filter((n) => { const r = n.getBoundingClientRect(); return r.width && r.left < c.right && r.right > c.left && r.top < c.bottom && r.bottom > c.top; }).map((n) => n.className + n.textContent); })()`), [], `covers no music control at ${width}${open ? ', open' : ''}`);
      }
      assert.ok(await page.run(`${card}.querySelector('ul').checkVisibility() && ${card}.querySelector('.tu-skip').checkVisibility()`), 'opened, it says the rest');
      assert.ok(await page.run(`(() => { const r = ${card}.getBoundingClientRect(); return innerWidth - r.right <= 24 && r.right <= innerWidth && r.bottom <= innerHeight; })()`), 'it sits against the right edge, inside the window');
      if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, 'update-landed.png'), await page.screenshot());
      await reload();
      assert.equal(await page.run(card), null, 'shown once');

      // an offer nobody answered is still owed after a restart; only an answer puts it away
      await offer({ version: '9.0.2', notes: ['one'] });
      assert.ok(await page.until(`${card}?.dataset.offer === '9.0.2'`, 3000));
      await reload();
      await offer({ version: '9.0.2', notes: ['<b>one</b>', 'two', 'three', 'four'] });
      assert.match(await page.run(text), /A new Tess is ready.*9\.0\.2.*next time Spotify starts.*On next restart/);
      assert.equal(await page.run(`${card}.querySelectorAll('li').length`), 3);
      assert.equal(await page.run(`${card}.querySelector('li b, .tu-now')`), null, 'notes are text, and no live swap unless the loader says so');
      await offer({ version: '9.0.3', notes: ['newer'], live: true, seconds: 3.2 });
      await settle(page, 600);
      await page.run(`${card}.querySelector('.tu-min').click()`);
      assert.ok(await page.run(`${card}.offsetWidth < 70 && ${card}.offsetHeight < 70`), 'minimized without opening');
      await page.run(`${card}.querySelector('.tu-open').click()`);
      assert.ok(await page.run(`!${card}.classList.contains('open') && !${card}.classList.contains('min')`), 'a click brings the strip back, not the whole card');
      const from = await page.run(`(() => { const r = ${card}.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2, left: r.left, top: r.top }; })()`);
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x - 200, y: from.y - 150, button: 'left', buttons: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: from.x - 200, y: from.y - 150, button: 'left', buttons: 0, clickCount: 1 });
      const moved = await page.run(`(() => { const r = ${card}.getBoundingClientRect(); return { left: r.left, top: r.top, open: ${card}.classList.contains('open') }; })()`);
      assert.ok(Math.abs(moved.left - (from.left - 200)) < 3 && Math.abs(moved.top - (from.top - 150)) < 3 && !moved.open, 'dragged without opening: ' + JSON.stringify({ from, moved }));
      assert.equal(await page.run('document.querySelectorAll("#tess-update").length'), 1, 'a newer release replaces the card');
      assert.match(await page.run(text), /about 4 seconds\. Music keeps playing/);
      if (process.env.SHOTS) {
        for (const [n, colour] of [['warm', '#c2502a'], ['pale', '#f4f1e8'], ['saturated', '#00d5ff'], ['grey', '#777777']]) {
          await playCover(page, colour, n);
          await settle(page, 1500);
          writeFileSync(join(process.env.SHOTS, `update-offer-${n}.png`), await page.screenshot());
        }
      }
      await page.run(`${card}.querySelector('.tu-now').click(); ${card}?.querySelector('.tu-now')?.click()`);
      assert.ok(await page.until(`!${card}`, 2000), 'closes once applied: ' + await page.run(`JSON.stringify({ applied: __applied, card: ${card}?.outerHTML.slice(0, 300) })`));
      assert.deepEqual(await page.run('__applied'), ['9.0.3'], 'a second click does nothing');
      await offer({ version: '9.0.3', notes: ['newer'] });
      assert.equal(await page.run(card), null, 'not offered twice');

      await offer({ version: '9.0.4', notes: ['x'], live: true, ok: false });
      await page.run(`${card}.querySelector('.tu-now').click()`);
      assert.ok(await page.until(`${card}.querySelector('p').textContent.includes('didn')`, 2000), 'a failed swap says so');
      assert.doesNotMatch(await page.run(text), /seconds|Update now/);
      await page.run(`${card}.querySelector('.tu-never').click()`);
      await offer({ version: '9.0.5', notes: ['x'] });
      assert.equal(await page.run(card), null, 'opted out');
      await reload();
      assert.equal(await page.run(card), null, 'and it stays that way');
      assert.equal(await page.run('JSON.parse(localStorage.getItem("tess:settings")).updateNotes'), false);
    }, { first: 'window.__tessVersion = "9.0.1";' }),
    it('update card: the What\'s New tour carries Never show again for a returning user, and no second screen follows (#323)', 'whatsnew-auto', async (page) => {
      assert.ok(await page.until('document.querySelector("#tess-welcome[data-kind=update] .ob-never")?.checkVisibility()', 4000));
      assert.equal(await page.run('document.getElementById("tess-update")'), null);
      assert.equal(await page.run('localStorage.getItem("tess:update-seen:stable")'), null, 'not spent before the person has chosen');
      if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, 'update-whatsnew.png'), await page.screenshot());
      await page.run('document.querySelector("#tess-welcome .ob-never").click()');
      assert.ok(await page.until('!document.getElementById("tess-welcome") && localStorage.getItem("tess:update-seen:stable") === "9.0.1"', 3000));
      assert.equal(await page.run('document.getElementById("tess-update")'), null, 'no second screen');
      assert.equal(await page.run('JSON.parse(localStorage.getItem("tess:settings")).updateNotes'), false);
    }, { first: 'window.__tessVersion = "9.0.1";' }),
    it('update card: not on top of the welcome (#323)', 'welcome', async (page) => {
      assert.ok(await page.until('document.getElementById("tess-welcome")', 4000));
      assert.equal(await page.run('document.getElementById("tess-update")'), null);
      // an offer that arrives during the welcome waits for it, with no further event
      await page.run(`window.__tessUpdate = { offer: { version: '9.0.2', notes: ['x'] } }; window.dispatchEvent(new Event('tess:update'))`);
      assert.equal(await page.run('document.getElementById("tess-update")'), null);
      await page.run('document.getElementById("tess-welcome").remove()');
      assert.ok(await page.until('document.getElementById("tess-update")?.textContent.includes("Tess 9.0.2")', 2000), 'shown when the welcome goes');
      // and one the loader withdraws takes its card with it
      await page.run(`window.__tessUpdate = { offer: null }; window.dispatchEvent(new Event('tess:update'))`);
      assert.equal(await page.run('document.getElementById("tess-update")'), null);
    }, { first: 'window.__tessVersion = "9.0.1";' }),
    it('Home skips unchanged Dial history writes and retries a failed save', 'normal', async (page) => {
      assert.ok(await page.until('window.__tessListening?.account && __tessHome.debug.reads().dial === "done" && document.querySelectorAll("#tess-dial .td-cover").length > 3', 10000));
      const result = await page.run(`(() => {
        const key = 'tess:dialHistory:' + __tessListening.account;
        const wheel = document.querySelector('#tess-dial .td-wheel');
        const turn = (steps) => wheel.dispatchEvent(new WheelEvent('wheel', { deltaX: steps * 60, cancelable: true }));
        const count = wheel.querySelectorAll('.td-cover').length;
        turn(count);
        const saved = localStorage.getItem(key);
        const set = Storage.prototype.setItem;
        let writes = 0, blocked = false;
        Storage.prototype.setItem = function (k, v) {
          if (k === key) {
            writes++;
            if (blocked) throw new DOMException('full', 'QuotaExceededError');
          }
          return set.call(this, k, v);
        };
        try {
          turn(count);
          const repeat = writes;
          set.call(localStorage, key, '[]');
          blocked = true;
          turn(1);
          blocked = false;
          turn(1);
          turn(1);
          return { count, repeat, writes, restored: !!saved && saved !== '[]' && localStorage.getItem(key) === saved };
        } finally { Storage.prototype.setItem = set; }
      })()`);
      assert.ok(result.count > 3);
      assert.equal(result.repeat, 0, 'a second rotation writes nothing');
      assert.equal(result.writes, 2, 'one failed write and one retry');
      assert.ok(result.restored, 'the retry restores the externally changed history');
    }),
    it('the smaller desktop stylesheet keeps every rule in source order', 'normal', async page => {
      const read = file => readFileSync(new URL('../theme/Tess/' + file, import.meta.url), 'utf8');
      const source = ['core', 'tour', 'sidebar', 'home', 'playlist'].map(name => read('src/' + name + '.css')).join('\n');
      const built = read('user.css');
      const rules = css => page.run(`(() => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(${JSON.stringify(css)});
        return Array.from(sheet.cssRules, rule => rule.cssText);
      })()`);
      const expected = await rules(source);
      assert.ok(expected.length > 0);
      const actual = await rules(built);
      assert.equal(actual.length, expected.length);
      expected.forEach((rule, i) => assert.equal(actual[i], rule, 'rule ' + (i + 1)));
      assert.equal(built.split('\n').length, source.split('\n').length + 1, 'one extra line for the banner');
      assert.ok(Buffer.byteLength(built) < Buffer.byteLength(source), 'smaller even with the banner and ASCII escapes');
    }),
  ].filter(Boolean);
}

const cases = pageTests();
const runnable = cases.filter((c) => c.ok);
if (process.env.WEBGL_ONLY) assert.ok(runnable.length, 'WEBGL_ONLY needs at least one runnable WebGL test');
if (only && !shard) assert.ok(runnable.length, 'ONLY matched no runnable tests. Use --list to see available names.');

if (process.argv.includes('--list')) {
  for (const { name } of runnable) console.log(name);
} else {
  const { default: test } = await import('node:test');
  const { findChrome, openBrowser } = await import('./page/browser.mjs');
  const chrome = findChrome();
  const skip = !chrome && !process.env.CI && 'no Chrome on this Mac; set CHROME to its program file';
  // Overlap animation waits on the four-core Linux runners. Keep local and unsharded runs unchanged.
  const cores = availableParallelism();
  const concurrency = process.env.GITHUB_ACTIONS && shard && cores === 4 ? 5 : Math.max(1, Math.min(6, cores));
  // The shard keeps the same cases. Only the order they start in changes, never the order --list prints.
  const order = shard ? [...cases].sort((a, b) => !!b.slow - !!a.slow) : cases;
  test('the theme on a stand-in Spotify', { skip, concurrency }, async (t) => {
    assert.ok(chrome, 'Chrome is installed');
    if (shard) t.diagnostic(`Running up to ${concurrency} pages at once on ${cores} available CPUs`);
    const browser = await openBrowser(chrome);
    t.after(() => browser.close());
    await Promise.all(order.map(({ name, scenario, run, errors, first, reduced, ok }) =>
      t.test(name, { skip: !ok && 'needs WebGL: SWIFTSHADER=1' }, async () => {
        const page = await browser.open(scenario, { first, reduced, slow: Number(process.env.SLOW) || 1 });
        try {
          assert.ok(await page.until('window.__tessReady && document.getElementById("tess-bar")', 14000), `Tess starts; errors: ${page.errors.join('\n')}`);
          await run(page);
          if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, `${scenario}.png`), await page.screenshot());
          if (errors) assert.deepEqual(page.errors, [], 'nothing threw');
        } finally { page.close(); }
      })
    ));
  });
}
