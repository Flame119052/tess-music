// The lines of a signed parts list: `name sha256 url source-hash`. A part whose source did not change keeps pointing at
// the release that first shipped it, so computers only download (and restart) what actually changed.
// Used by tools/release.mjs for the Mac list and the Windows list.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function prevLine(line = '') {
  const [, sha, url, src] = line.split(' ');
  return src ? { sha, url, src } : undefined;
}

export function previousParts(file) {
  const prev = {};
  try {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const part = prevLine(line);
      if (part) prev[line.split(' ')[0]] = part;
    }
  } catch {}
  return prev;
}

export function partLines(parts, prev, version) {
  return Object.entries(parts).map(([name, part]) => {
    const old = prev[name];
    if (old?.src === part.src) return `${name} ${old.sha} ${old.url} ${part.src}`;
    const sha = createHash('sha256').update(readFileSync(part.file)).digest('hex');
    return `${name} ${sha} https://github.com/Flame119052/tess-music/releases/download/v${version}/${part.file.split(/[\\/]/).pop()} ${part.src}`;
  }).join('\n');
}
