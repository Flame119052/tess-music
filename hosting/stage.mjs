import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { channels, lists, macFiles, themeFiles, validHash } from './paths.mjs';

const releaseOrigin = 'https://github.com/Flame119052/tess-music/releases/download/';
const limit = 25 * 1024 * 1024;

function releasePartURL(url, file) {
  if (!url?.startsWith(releaseOrigin)) return false;
  const [tag, name, extra] = url.slice(releaseOrigin.length).split('/');
  return /^v\d+\.\d+\.\d+$/.test(tag) && name === file && extra === undefined;
}

export async function stageSnapshot(destination, readDist, download) {
  // A new directory means a partial or superseded snapshot cannot be included by accident.
  await mkdir(destination);
  const downloads = new Map();
  const write = async (path, bytes) => {
    if (bytes.length > limit) throw new Error(path + ' exceeds the Workers Static Assets file size limit');
    const file = join(destination, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes, { flag: 'wx' });
  };
  const writePart = async (channel, file, hash, bytes) => {
    if (!validHash(hash) || createHash('sha256').update(bytes).digest('hex') !== hash) {
      throw new Error(channel + '/' + file + ' checksum mismatch');
    }
    await write(channel + '/parts/' + hash + '/' + file, bytes);
  };

  for (const channel of channels) {
    const channelLists = new Map(lists.map((name) => [name, readDist(channel, name)]));
    const manifest = JSON.parse(channelLists.get('manifest.json'));
    if (manifest.channel !== channel || manifest.js !== 'theme.js' || manifest.css !== 'user.css') {
      throw new Error(channel + ' has an unexpected theme manifest');
    }
    for (const [file, field] of Object.entries(themeFiles)) {
      await writePart(channel, file, manifest[field], readDist(channel, file));
    }
    for (const line of channelLists.get('components.txt').toString().split('\n')) {
      const [name, hash, url] = line.trim().split(/\s+/);
      if (!Object.hasOwn(macFiles, name)) continue;
      const file = macFiles[name];
      if (!releasePartURL(url, file)) throw new Error(channel + '/' + name + ' has an unexpected release URL');
      if (!downloads.has(url)) downloads.set(url, await download(url));
      await writePart(channel, file, hash, downloads.get(url));
    }
    for (const [file, bytes] of channelLists) await write(channel + '/dist/' + file, bytes);
  }
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error('GitHub release download failed with HTTP ' + response.status + ' for ' + url);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error(url + ' exceeds the Workers Static Assets file size limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv[2]) throw new Error('Give a new output directory for the three channel snapshots');
  const readDist = (channel, file) => execFileSync('git', ['show', 'refs/remotes/origin/' + channel + ':dist/' + file]);
  await stageSnapshot(resolve(process.argv[2]), readDist, download);
}
