// The theme part of a release: the folder the updater stages into Spotify, and the fingerprint that decides whether a
// Mac downloads it again. Used by tools/release.mjs; checked by node tools/test-theme-part.mjs.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

// What a Mac gets only through this part. theme.js and user.css also reach it through the loader, so a change to them
// alone need not download it again; the loader and the sign-in stylesheet have no other way in.
const SOURCES = ['theme/loader/loader.js', 'theme/Tess/login.css'];

export function writeThemePart({ root, build, loader, stamped, css }) {
  mkdirSync(`${build}Tess`, { recursive: true });
  writeFileSync(`${build}Tess/theme.js`, `${loader}\nfunction TESS_BASELINE() {\n${stamped}\n}\n`);
  writeFileSync(`${build}Tess/user.css`, css);
  cpSync(`${root}theme/Tess/color.ini`, `${build}Tess/color.ini`);
  cpSync(`${root}theme/Tess/login.css`, `${build}Tess/login.css`);
  const src = createHash('sha256');
  for (const f of SOURCES) src.update(readFileSync(root + f));
  return { file: `${build}tess-theme.tar.gz`, src: src.digest('hex') };
}
