// A release that only restyles the sign-in screen must reach installed Macs: the theme part's fingerprint changes and
// the archive carries exactly that stylesheet (#293). Run: node tools/test-theme-part.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeThemePart } from './theme-part.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const box = mkdtempSync(join(tmpdir(), 'tess-theme-part-'));
try {
  const root = `${box}/repo/`;
  mkdirSync(`${root}theme/loader`, { recursive: true });
  mkdirSync(`${root}theme/Tess`, { recursive: true });
  for (const f of ['theme/loader/loader.js', 'theme/Tess/color.ini', 'theme/Tess/login.css']) copyFileSync(join(repo, f), root + f);
  const release = (name) => {
    const build = `${box}/${name}/`;
    const part = writeThemePart({ root, build, loader: 'loader', stamped: 'js', css: 'css' });
    execFileSync('tar', ['-C', build, '-czf', part.file, 'Tess']);
    return { ...part, login: execFileSync('tar', ['-xzOf', part.file, 'Tess/login.css'], { encoding: 'utf8' }) };
  };
  const before = release('before');
  assert.equal(before.login, readFileSync(`${root}theme/Tess/login.css`, 'utf8'));
  assert.equal(release('again').src, before.src, 'an unchanged release is not downloaded again');
  writeFileSync(`${root}theme/Tess/login.css`, '.App{color:#fff}\n');
  const after = release('after');
  assert.notEqual(after.src, before.src, 'a new sign-in look is downloaded');
  assert.equal(after.login, '.App{color:#fff}\n');
  assert.match(readFileSync(join(repo, 'tools/release.mjs'), 'utf8'), /const theme = writeThemePart\([\s\S]*\n  theme,\n\};/, 'the release builds the theme part this way');
  console.log('theme part tests passed (sign-in stylesheet packed; a change to it alone is delivered)');
} finally {
  rmSync(box, { recursive: true, force: true });
}
