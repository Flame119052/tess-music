import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import worker from './worker.mjs';
import { stageSnapshot } from './stage.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hash = 'a'.repeat(64);
const host = 'https://updates.janus.ing';
const ask = (path, options) => worker.fetch(new Request(host + path, options), {
  ASSETS: {
    fetch(request) {
      assert.equal(request.method, 'GET');
      assert.equal(request.headers.get('cookie'), null);
      if (request.url.endsWith('/user.css')) return new Response('', { status: 404 });
      return new Response('asset', { headers: { 'content-type': 'application/octet-stream' } });
    },
  },
});

test('only GET can read files', async () => {
  for (const method of ['HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS']) {
    const res = await ask('/stable/dist/manifest.json', { method });
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('allow'), 'GET');
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
});

test('only the fixed channels, filenames and hash paths reach the assets', async () => {
  for (const path of [
    '/', '/rescue/dist/manifest.json', '/stable/dist/.env', '/beta/dist/theme.js',
    '/stable/dist/manifest.json?debug=1', '/stable/dist/%6danifest.json',
    '/dev/parts/abcd/theme.js', '/beta/parts/' + hash + '/tess-record',
    '/stable/parts/' + hash + '/nested/theme.js',
  ]) {
    assert.equal((await ask(path)).status, 404, path);
  }
});

test('lists have a short cache and can be read from Spotify', async () => {
  for (const channel of ['dev', 'beta', 'stable']) {
    const res = await ask('/' + channel + '/dist/manifest.json', { headers: { cookie: 'session=one' } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=30');
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.equal(await res.text(), 'asset');
  }
});

test('hash-named files have a long cache', async () => {
  const res = await ask('/stable/parts/' + hash + '/theme.js');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
});

test('a missing hash-named file is never cached as immutable', async () => {
  const res = await ask('/stable/parts/' + hash + '/user.css');
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

const js = Buffer.from('theme');
const css = Buffer.from('style');
const updater = Buffer.from('updater');
const patcher = Buffer.from('patcher');
const github = 'https://github.com/Flame119052/tess-music/releases/download/';
const updaterURL = github + 'v0.2.1/tess-updater.sh';
const patcherURL = github + 'v0.1.0/tess-patcher-macos-universal.tar.gz';
const assets = new Map([[updaterURL, updater], [patcherURL, patcher]]);
const makeDist = (channel, file) => Buffer.from({
  'manifest.json': JSON.stringify({ channel, rev: 1, js: 'theme.js', css: 'user.css', jsSha: sha(js), cssSha: sha(css) }),
  'components.txt': [
    'updater ' + sha(updater) + ' ' + updaterURL + ' src',
    'patcher ' + sha(patcher) + ' ' + patcherURL + ' src',
    'record ' + hash + ' https://example.invalid/rejected src',
    'version 0.2.1',
    'rev 1',
  ].join('\n'),
  'components.sig': 'signature',
  'install.sh': 'installer',
  'install.sig': 'signature',
  'theme.js': js,
  'user.css': css,
}[file]);

async function withDirectory(run) {
  const directory = await mkdtemp(join(tmpdir(), 'tess-parts-'));
  try { await run(join(directory, 'assets')); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

test('a snapshot copies signed lists byte for byte and stages hashes from every channel', async () => {
  await withDirectory(async (destination) => {
    const downloaded = [];
    await stageSnapshot(destination, makeDist, async (url) => {
      downloaded.push(url);
      return assets.get(url);
    });
    assert.deepEqual(downloaded, [updaterURL, patcherURL], 'shared parts need one upstream download');
    for (const channel of ['dev', 'beta', 'stable']) {
      assert.deepEqual(await readFile(join(destination, channel, 'dist', 'components.txt')), makeDist(channel, 'components.txt'));
      assert.deepEqual(await readFile(join(destination, channel, 'parts', sha(js), 'theme.js')), js);
      assert.deepEqual(await readFile(join(destination, channel, 'parts', sha(updater), 'tess-updater.sh')), updater);
      assert.deepEqual(await readFile(join(destination, channel, 'parts', sha(patcher), 'tess-patcher-macos-universal.tar.gz')), patcher);
    }
  });
});

test('the snapshot refuses wrong bytes from a GitHub release', async () => {
  await withDirectory(async (destination) => {
    await assert.rejects(stageSnapshot(destination, makeDist, async () => Buffer.from('corrupt')), /checksum/);
  });
});

test('the snapshot refuses a component URL outside the fixed GitHub release path', async () => {
  await withDirectory(async (destination) => {
    const wrongURL = (channel, file) => file === 'components.txt'
      ? Buffer.from(makeDist(channel, file).toString().replace(updaterURL, 'https://example.invalid/tess-updater.sh'))
      : makeDist(channel, file);
    await assert.rejects(stageSnapshot(destination, wrongURL, async () => assert.fail('unexpected download')), /release URL/);
  });
});
