// The uninstaller's completeness check accepts the archives Spotify really ships: a check that was too strict would
// leave a Mac unable to remove Tess (#293). Only reads them. Run: node tools/test-real-archives.mjs <Spotify.app copy>
// (CI's blocked-mac job passes a fresh download in TESS_TEST_SPOTIFY_SOURCE.)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = process.argv[2] || process.env.TESS_TEST_SPOTIFY_SOURCE;
assert.ok(app && !app.startsWith('/Applications/'), 'give a copy of Spotify.app, never the installed one');
// Only the one function is taken out of the script; the script itself is never run or sourced.
const script = readFileSync(fileURLToPath(new URL('../installer/uninstall.sh', import.meta.url)), 'utf8');
const sound = script.match(/^sound\(\) \{.*?^\}$/ms)?.[0];
assert.ok(sound, 'uninstall.sh still has its archive check');
for (const name of ['xpui.spa', 'login.spa']) {
  const archive = join(app, 'Contents/Resources/Apps', name);
  const r = spawnSync('/bin/sh', ['-c', `${sound}\nsound "$1"`, 'sound', archive], { encoding: 'utf8' });
  assert.equal(r.status, 0, `Spotify's own ${name} was refused\n${r.stderr}`);
  console.log(`accepted Spotify's own ${name}`);
}
