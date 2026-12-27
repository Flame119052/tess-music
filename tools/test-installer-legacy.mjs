// Older promoted channels must remain installable when newer optional parts are absent.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spa } from './spa.mjs';
const root = fileURLToPath(new URL('..', import.meta.url));
const withCommand = process.argv.includes('--command');
// A real archive: the uninstaller only puts back a copy that opens and holds its page and script.
const STOCK = spa('stock');
const box = mkdtempSync(join(tmpdir(), 'tess-legacy-install-'));
try {
  const home = join(box, 'home'), fixtures = join(box, 'fixtures'), bin = join(box, 'bin');
  const tess = join(home, 'Tess'), config = join(home, 'config');
  const source = join(box, 'fake-source.app'), spotify = join(box, 'Spotify.app');
  for (const dir of [home, fixtures, bin, join(source, 'Contents/Resources/Apps'), join(source, 'Contents/MacOS'), join(home, 'Library/Application Support/Spotify'), join(fixtures, 'p'), join(fixtures, 'theme/Tess')]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(home, 'Library/Application Support/Spotify/prefs'), '');
  writeFileSync(join(source, 'Contents/Info.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>1.3.9.2055</string></dict></plist>');
  writeFileSync(join(source, 'Contents/Resources/Apps/xpui.spa'), STOCK);
  cpSync(source, spotify, { recursive: true });
  const script = (path, text) => { writeFileSync(path, text); chmodSync(path, 0o755); };
  script(join(fixtures, 'p/tess-verify'), '#!/bin/sh\nexit 0\n');
  script(join(fixtures, 'p/tess-patcher'), `#!/bin/sh
case "$*" in
  *config*) mkdir -p "$TESS_CONFIG"; touch "$TESS_CONFIG/config-xpui.ini" ;;
  swap-apps*) rm -rf "$2" && cp -R "$3" "$2" ;;
  *restore*) rm -rf "$TESS_SPOTIFY/Contents/Resources/Apps/xpui" ;;
  *"backup apply"*) mkdir -p "$TESS_SPOTIFY/Contents/Resources/Apps/xpui"; echo spicetifyWrapper > "$TESS_SPOTIFY/Contents/Resources/Apps/xpui/index.html" ;;
esac
exit 0
`);
  writeFileSync(join(fixtures, 'theme/Tess/theme.js'), 'TESS_BASELINE');
  execFileSync('tar', ['-czf', join(fixtures, 'patcher.tgz'), '-C', join(fixtures, 'p'), '.']);
  execFileSync('tar', ['-czf', join(fixtures, 'theme.tgz'), '-C', join(fixtures, 'theme'), 'Tess']);
  writeFileSync(join(fixtures, 'updater.sh'), readFileSync(join(root, 'installer/updater.sh')));
  const parts = [['patcher', 'patcher.tgz'], ['theme', 'theme.tgz'], ['updater', 'updater.sh']];
  if (withCommand) {
    writeFileSync(join(fixtures, 'command.sh'), readFileSync(join(root, 'installer/tess-command.sh')));
    parts.push(['command', 'command.sh']);
  }
  writeFileSync(join(fixtures, 'components.txt'), parts.map(([n, f]) => `${n} ${createHash('sha256').update(readFileSync(join(fixtures, f))).digest('hex')} test://${f} source`).join('\n') + '\nversion 1.0.0\n');
  writeFileSync(join(fixtures, 'components.sig'), 'fixture-signature');
  script(join(bin, 'curl'), `#!/bin/sh
out=""; url=""
while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift 2 ;; *://*) url=$1; shift ;; *) shift ;; esac; done
case "$url" in
  *components.txt*) cp "$FIXTURES/components.txt" "$out" ;;
  *components.sig*) cp "$FIXTURES/components.sig" "$out" ;;
  test://*) cp "$FIXTURES/\${url#test://}" "$out" ;;
  *) exit 22 ;;
esac
`);
  script(join(bin, 'pgrep'), '#!/bin/sh\nexit 1\n');
  script(join(bin, 'launchctl'), '#!/bin/sh\necho "$@" >> "$FIXTURES/launchctl.log"\n[ "$1" = print ] && exit 113\nexit 0\n');
  cpSync(join(root, 'installer/tess-install.sh'), join(box, 'install.sh'));
  const output = execFileSync('/bin/sh', [join(box, 'install.sh')], { env: { ...process.env, HOME: home, TESS_TEST: '1', TESS_HOME: tess, TESS_CONFIG: config, TESS_SPOTIFY: spotify, TESS_VERIFY: join(fixtures, 'p/tess-verify'), FIXTURES: fixtures, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' });
  assert.match(output, /Test install.*finished/);
  assert.match(output, /The Tess rescue line isn't set up on this Mac\./, 'no rescue line yet: the notice says so');
  assert.ok(!existsSync(join(tess, 'state', 'rescue-notice-shown')), 'a missing rescue line is not marked as disclosed');
  assert.match(readFileSync(join(spotify, 'Contents/Resources/Apps/xpui/index.html'), 'utf8'), /spicetifyWrapper/);
  for (const part of ['installer', 'uninstall', 'wake', ...(withCommand ? [] : ['command'])]) assert.ok(!existsSync(join(tess, 'state', part)), `${part} absent, no false installed state`);
  assert.equal(readFileSync(join(tess, 'tess'), 'utf8'), readFileSync(join(root, 'installer/tess-command.sh'), 'utf8'), 'installer installs signed command');
  assert.equal(readFileSync(join(tess, 'uninstall.sh'), 'utf8'), readFileSync(join(root, 'installer/uninstall.sh'), 'utf8'), 'built-in uninstaller stays current');
  assert.deepEqual(readFileSync(join(source, 'Contents/Resources/Apps/xpui.spa')), STOCK);
  const env = { ...process.env, HOME: home, TESS_TEST: '1', TESS_HOME: tess, TESS_CONFIG: config, TESS_SPOTIFY: spotify, FIXTURES: fixtures, PATH: `${bin}:${process.env.PATH}` };
  mkdirSync(join(tess, 'rescue'), { recursive: true });
  script(join(tess, 'rescue/rescue.sh'), '#!/bin/zsh\nhead -1 "$TMP/o" | grep -qx "tess-rescue 2" || exit 1\n');
  const repair = execFileSync('/bin/sh', [join(tess, 'tess'), 'repair'], { env, encoding: 'utf8' });
  assert.match(repair, /Test install.*finished/);
  assert.match(repair, /remotely run five Tess actions on this Mac, without asking/, 'with a current rescue line, repair shows the five-action notice');
  assert.ok(existsSync(join(tess, 'state', 'rescue-notice-shown')), 'the five-action notice records that this Mac was told');
  assert.doesNotMatch(repair, /older Tess rescue line/, 'a current rescue line is not described as the old script format');
  assert.match(readFileSync(join(fixtures, 'launchctl.log'), 'utf8'), /enable .*music.tess.rescue/, 'reinstall enables rescue');
  script(join(tess, 'rescue/rescue.sh'), '#!/bin/zsh\nexit 0\n');
  const older = execFileSync('/bin/sh', [join(tess, 'tess'), 'repair'], { env, encoding: 'utf8' });
  assert.match(older, /older Tess rescue line/, 'an older rescue script is named as older');
  assert.match(older, /can run any script on this Mac as you, without asking/, 'an older rescue script says it can run scripts');
  assert.doesNotMatch(older, /five Tess actions/, 'an older rescue script does not claim the five-action limit');
  writeFileSync(join(fixtures, 'launchctl.log'), '');
  const uninstall = execFileSync('/bin/sh', [join(tess, 'tess'), 'uninstall'], { env, encoding: 'utf8' });
  assert.match(uninstall, /Spotify is back to normal/);
  assert.ok(!existsSync(join(spotify, 'Contents/Resources/Apps/xpui')), 'Tess is out of Spotify');
  assert.deepEqual(readFileSync(join(spotify, 'Contents/Resources/Apps/xpui.spa')), STOCK);
  assert.match(readFileSync(join(fixtures, 'launchctl.log'), 'utf8'), /enable .*music.tess.rescue/, 'uninstall clears disabled state');
  assert.ok(!existsSync(tess), 'tess uninstall removes TESS_HOME');
  assert.ok(!existsSync(config), 'tess uninstall removes sandbox config');
  console.log('legacy repair and uninstall actually ran in sandbox; TESS_HOME removed');
  if (withCommand) console.log('signed command sandbox install passed');
  else console.log('legacy channel sandbox install passed (copied fake Spotify; list contains only patcher/theme/updater; installer/uninstall/wake/command absent; remote rescue notice shown)');
} finally { rmSync(box, { recursive: true, force: true }); }
