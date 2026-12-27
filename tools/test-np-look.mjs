// Full-screen Artwork / Video / Vinyl regression checks — node --test compatible, no deps.
// Run: node tools/test-np-look.mjs

import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

const source = readFileSync(new URL('../theme/Tess/src/core.js', import.meta.url), 'utf8');

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} exists in core.js`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (!depth) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unclosed ${name}`);
}

function node() {
  const classes = new Set();
  return {
    dataset: {},
    style: { setProperty() {} },
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle: (name, force) => {
        const on = force === undefined ? !classes.has(name) : !!force;
        on ? classes.add(name) : classes.delete(name);
        return on;
      },
    },
    pause() {},
  };
}

function harness() {
  const bar = node();
  const np = node();
  const nodes = new Map();
  const q = (root, selector) => {
    const key = `${root === bar ? 'bar' : 'np'} ${selector}`;
    if (!nodes.has(key)) nodes.set(key, node());
    return nodes.get(key);
  };
  const settings = { npStyle: 'cover', coverVideo: true };
  const playCanvasCalls = [];
  let resolveLookup;
  const lookup = new Promise((resolve) => { resolveLookup = resolve; });
  const sandbox = {
    bar, np, q, settings, performance, Promise,
    stale: () => false,
    songKey: () => '',
    // the look derivation syncTrack may use; mirrors npLook() in core.js
    npLook: () => (settings.npStyle === 'vinyl' ? 'vinyl' : settings.coverVideo ? 'canvas' : 'cover'),
    meta: () => ({ title: 'Song', artist_name: 'Artist', album_title: 'Album' }),
    item: () => ({ uri: 'spotify:track:test' }),
    setArt: (img, url) => { img.src = url; },
    artUrl: () => 'https://example.test/art.jpg',
    loadArt: () => Promise.resolve(null),
    paintGlow: () => {},
    html: node(),
    accentOf: () => '#fff',
    relight: () => {},
    setBackdrop: () => {},
    paletteOf: () => null,
    paintAurora: () => {},
    songVideo: () => lookup,
    playCanvas: (video, fileId) => {
      playCanvasCalls.push(fileId);
      if (!fileId) {
        delete video.dataset.fileId;
        return Promise.resolve(false);
      }
      video.dataset.fileId = fileId;
      return Promise.resolve(true);
    },
    loadLyrics: () => {},
    renderFlow: () => {},
    markDjCard: () => {},
    watchSongDetails: () => {},
    syncSideCover: () => {},
    syncState: () => {},
    requestAnimationFrame: () => {},
    fitMarquees: () => {},
    npOpen: false,
    npArt: null,
    songColors: null,
    artistColors: null,
    auroraColors: null,
  };
  const { syncTrack } = vm.runInNewContext(`${extractFunction('syncTrack')}\n({ syncTrack })`, sandbox, { filename: 'core.js' });
  return { syncTrack, settings, np, playCanvasCalls, resolveLookup };
}

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

test('a Canvas lookup started before Artwork is chosen cannot cover the artwork afterwards', async () => {
  const h = harness();
  h.syncTrack();
  assert.deepEqual(h.playCanvasCalls, [], 'the first lookup is still waiting on Spotify');

  h.settings.npStyle = 'cover';
  h.settings.coverVideo = false;
  h.syncTrack();
  await flush();
  assert.deepEqual(h.playCanvasCalls, [''], 'choosing Artwork clears the current Canvas');

  h.resolveLookup('canvas-file-1');
  await flush();
  assert.deepEqual(h.playCanvasCalls, [''], 'the stale lookup is discarded instead of loading video over the artwork');
  assert.equal(h.np.classList.contains('has-canvas'), false, 'the square artwork stays visible');
});

test('a Canvas lookup started before Vinyl is chosen does not load the hidden video afterwards', async () => {
  const h = harness();
  h.syncTrack();
  // Vinyl leaves coverVideo alone, so the old guard alone would let this through.
  h.settings.npStyle = 'vinyl';
  h.syncTrack();
  await flush();
  h.resolveLookup('canvas-file-1');
  await flush();
  assert.ok(!h.playCanvasCalls.includes('canvas-file-1'), 'the stale lookup is discarded instead of fetching a video Vinyl never shows');
  assert.equal(h.np.classList.contains('has-canvas'), false, 'the record stays visible');
});
