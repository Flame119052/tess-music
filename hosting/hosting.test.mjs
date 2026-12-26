import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { stageSnapshot } from './stage.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hash = 'a'.repeat(64);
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
    'version 0.2.1',
    'rev 1',
  ].join('\n'),
  'theme.js': js,
  'user.css': css,
}[file]);

async function withDirectory(run) {
  const directory = await mkdtemp(join(tmpdir(), 'tess-parts-'));
  try { await run(join(directory, 'assets')); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

test('a snapshot publishes only hash-addressed files from every channel', async () => {
  await withDirectory(async (destination) => {
    const downloaded = [];
    await stageSnapshot(destination, makeDist, async (url) => {
      downloaded.push(url);
      return assets.get(url);
    });
    assert.deepEqual(downloaded, [updaterURL, patcherURL], 'shared parts need one upstream download');
    for (const channel of ['dev', 'beta', 'stable']) {
      await assert.rejects(readFile(join(destination, channel, 'dist', 'components.txt')), { code: 'ENOENT' });
      assert.deepEqual(await readFile(join(destination, channel, 'parts', sha(js), 'theme.js')), js);
      assert.deepEqual(await readFile(join(destination, channel, 'parts', sha(updater), 'tess-updater.sh')), updater);
      assert.deepEqual(await readFile(join(destination, channel, 'parts', sha(patcher), 'tess-patcher-macos-universal.tar.gz')), patcher);
    }
  });
});

test('support-only parts in a channel list are skipped', async () => {
  await withDirectory(async (destination) => {
    const supportParts = [
      ['invite', 'tess-invite'],
      ['record', 'tess-record'],
      ['support-kit', 'tess-support-kit.tar.gz'],
      ['support-install', 'tess-support-install.sh'],
    ];
    const withSupport = (channel, file) => file === 'components.txt'
      ? Buffer.from([
        makeDist(channel, file).toString(),
        ...supportParts.map(([part, name]) => `${part} ${hash} ${github}v0.2.1/${name} source`),
      ].join('\n'))
      : makeDist(channel, file);
    await stageSnapshot(destination, withSupport, async (url) => {
      assert.ok(assets.has(url), 'no support file is requested: ' + url);
      return assets.get(url);
    });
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

test('only immutable asset paths receive long caching and all assets can be read from Spotify', async () => {
  await withDirectory(async (destination) => {
    await stageSnapshot(destination, makeDist, async (url) => assets.get(url));
    const headers = await readFile(join(destination, '_headers'), 'utf8');
    assert.match(headers, /\/\*\n  Access-Control-Allow-Origin: \*\n  X-Content-Type-Options: nosniff/);
    assert.match(headers, /\/:channel\/parts\/\*\n  Cache-Control: public, max-age=31536000, immutable/);
  });
});
