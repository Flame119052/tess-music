// #28: macOS App Management blocking Tess from changing Spotify, simulated on a GitHub macOS runner.
//
// A real App Management prompt is a TCC window that only exists while the signed patcher is actually denied by macOS;
// no runner can raise it. What a runner *can* reproduce is the kernel's answer every write inside Spotify gets while
// the permission is off: an immutable directory (chflags uchg) makes a create fail with EPERM, and tess-patcher's
// can-write maps EPERM to 3 — the same branch App Management takes (a chmod-only block is EACCES/4, a different branch).
// So this test drives the real installer/updater.sh and the real built tess-patcher against a real Spotify.app copy:
//   (a) blocked: one prompt, no retry loop, the Apps folder byte-identical after every attempt;
//   (b) a simulated Spotify update (bumped Info.plist version) while still blocked: still one prompt per version;
//   (c) the block lifted while the card waits (the person turns tess-patcher on and clicks Apply): the patch applies;
//   (d) a later Spotify update after that approval: the patch applies again with no prompt at all.
//
// Never touches /Applications: the app comes from the caller's copy, and every run happens in a scratch box.
// Usage: TESS_TEST_SPOTIFY_SOURCE=<Spotify.app> TESS_TEST_PATCHER=<tess-patcher> node tools/test-app-management.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = process.env.TESS_TEST_SPOTIFY_SOURCE || '';
const patcherBinary = process.env.TESS_TEST_PATCHER || '';
const scratch = process.env.TESS_TEST_SCRATCH || tmpdir();
const boxes = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

mkdirSync(scratch, { recursive: true });
for (const [name, value] of [['TESS_TEST_SPOTIFY_SOURCE', source], ['TESS_TEST_PATCHER', patcherBinary]]) {
  if (!value) {
    assert.fail(`${name} is required; run this through .github/workflows/blocked-mac.yml (it fetches Spotify.app and builds the patcher)`);
  }
}
assert.ok(existsSync(join(source, 'Contents', 'Resources', 'Apps', 'xpui.spa')), `${source} is not a stock Spotify.app`);
assert.ok(existsSync(patcherBinary), `${patcherBinary} is not a built tess-patcher`);
// The whole point is that nobody's real Spotify is involved.
for (const path of [source, patcherBinary, scratch]) {
  assert.ok(!path.startsWith('/Applications/'), `${path} must not be /Applications (this test never touches the real Spotify)`);
}

const clone = (from, to) => {
  try {
    execFileSync('/bin/cp', ['-Rc', from, to]); // APFS clone: the 200 MB bundle is not copied byte for byte
  } catch {
    execFileSync('/usr/bin/ditto', [from, to]);
  }
};
const chflags = (flag, path) => execFileSync('/usr/bin/chflags', [flag, path]);
const probe = (apps) => spawnSync(patcherBinary, ['can-write', apps]).status;

// The whole folder, byte for byte: every file's bytes, every symlink's target, every empty folder.
function treeDigest(dir) {
  const lines = [];
  const walk = (rel) => {
    for (const name of readdirSync(join(dir, rel)).sort()) {
      const entry = rel ? `${rel}/${name}` : name;
      const st = lstatSync(join(dir, entry));
      if (st.isDirectory()) {
        lines.push(`d ${entry}`);
        walk(entry);
      } else if (st.isSymbolicLink()) {
        lines.push(`l ${entry} -> ${readlinkSync(join(dir, entry))}`);
      } else {
        lines.push(`f ${entry} ${createHash('sha256').update(readFileSync(join(dir, entry))).digest('hex')}`);
      }
    }
  };
  walk('');
  return lines.join('\n');
}

function makeBox(appSource, patcher) {
  const box = mkdtempSync(join(scratch, 'blocked-mac-'));
  boxes.push(box);
  const tess = join(box, 'tess');
  const state = join(tess, 'state');
  const config = join(box, 'config');
  const fakeBin = join(box, 'fake-bin');
  const spotify = join(box, 'Spotify.app');
  const apps = join(spotify, 'Contents', 'Resources', 'Apps');
  const pristine = join(box, 'pristine-apps');
  for (const dir of [state, join(config, 'Themes', 'Tess'), fakeBin, join(tess, 'bin', 'patcher'), join(tess, 'LaunchAgents')]) {
    mkdirSync(dir, { recursive: true });
  }
  clone(appSource, spotify);
  clone(apps, pristine);

  writeFileSync(join(tess, 'updater.sh'), readFileSync(join(root, 'installer', 'updater.sh')), { mode: 0o755 });
  writeFileSync(join(tess, 'updater.env'), `SPOTIFY='${spotify}'\nTESS_CONFIG='${config}'\n`);
  writeFileSync(join(config, 'Themes', 'Tess', 'theme.js'), 'TESS_BASELINE sandbox theme\n');
  writeFileSync(join(config, 'Themes', 'Tess', 'user.css'), 'body { color: red; }\n');
  writeFileSync(join(config, 'Themes', 'Tess', 'color.ini'), '[base]\ntext=123456\n');
  writeFileSync(join(box, 'prefs'), 'app.last-launched-version=1.3.13.2972\n');
  writeFileSync(join(config, 'config-xpui.ini'), `[Setting]
spotify_path=${join(spotify, 'Contents', 'Resources')}
prefs_path=${join(box, 'prefs')}
current_theme=Tess
color_scheme=base
inject_css=1
inject_theme_js=1
replace_colors=1
check_spicetify_update=0
[Backup]
version=
`);

  // The real binary, behind a one-line recorder, so every can-write / backup apply the updater makes is countable.
  writeFileSync(join(tess, 'bin', 'patcher', 'tess-patcher'), `#!/bin/zsh
echo "$*" >> "$TESS_TEST_PATCHER_LOG"
exec "$TESS_TEST_REAL_PATCHER" "$@"
`, { mode: 0o755 });
  // The Liquid Glass permission card (tess-invite 2), stood in for by a script that records every time it is opened and
  // can wait for the person to turn tess-patcher on before answering "Apply".
  writeFileSync(join(tess, 'bin', 'tess-invite'), `#!/bin/sh
case "$1" in
  --check) echo "tess-invite 2"; exit 0 ;;
  permission)
    printf '%s\\n' "$*" >> "$TESS_FAKE_DIR/permissions.log"
    if [ -n "\${TESS_FAKE_APPROVE:-}" ]; then
      i=0
      while [ "$i" -lt "\${TESS_FAKE_WAIT_STEPS:-300}" ]; do
        [ -f "$TESS_FAKE_APPROVE" ] && exit 0
        sleep 0.2; i=$((i + 1))
      done
      exit 1
    fi
    exit "\${TESS_FAKE_PERM_RC:-1}" ;;
esac
exit 2
`, { mode: 0o755 });

  writeFileSync(join(fakeBin, 'pmset'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  for (const name of ['launchctl', 'open']) {
    writeFileSync(join(fakeBin, name), `#!/bin/sh\necho "$@" >> "$TESS_FAKE_DIR/${name}.log"\nexit 0\n`, { mode: 0o755 });
  }
  // A dialog in a sandbox is never shown (the updater returns before osascript when TESS_TEST is set); writing down any
  // call proves the test itself did not silently fall back to one.
  writeFileSync(join(fakeBin, 'osascript'), '#!/bin/sh\necho "$@" >> "$TESS_TEST_OSASCRIPT_LOG"\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(tess, 'doctor.sh'), '#!/bin/zsh\necho "$1" >> "$TESS_DOCTOR_LOG"\nexit 0\n', { mode: 0o755 });

  const env = {
    ...process.env,
    PATH: `${fakeBin}:${process.env.PATH}`,
    TESS_TEST: '1',
    TESS_HOME: tess,
    TESS_CONFIG: config,
    TESS_SPOTIFY: spotify,
    TESS_TEST_SPOTIFY: spotify,
    TESS_FORCE: '1',
    TESS_TEST_PERMISSION_UI: '1',
    TESS_TEST_PROMPT_LOG: join(box, 'prompts.log'),
    TESS_TEST_PATCHER_LOG: join(box, 'patcher.log'),
    TESS_TEST_REAL_PATCHER: patcher,
    TESS_TEST_OSASCRIPT_LOG: join(box, 'osascript.log'),
    TESS_DOCTOR_LOG: join(box, 'doctor.log'),
    TESS_FAKE_DIR: box,
    SPICETIFY_STATE: state,
  };
  const updater = join(tess, 'updater.sh');
  const run = (extra = {}) => execFileSync('/bin/zsh', [updater], { env: { ...env, ...extra }, encoding: 'utf8', timeout: 240000 });
  const runInBackground = (extra = {}) => spawn('/bin/zsh', [updater], { env: { ...env, ...extra }, stdio: 'pipe' });

  return { box, tess, state, config, spotify, apps, pristine, env, run, runInBackground };
}

const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);

// A simulated Spotify update: its interface folder is stock again, and its version moved on.
function spotifyUpdate(box, version) {
  chflags('nouchg', box.apps);
  rmSync(box.apps, { recursive: true, force: true });
  clone(box.pristine, box.apps);
  execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleShortVersionString ${version}`, join(box.spotify, 'Contents', 'Info.plist')]);
  writeFileSync(join(box.box, 'prefs'), `app.last-launched-version=${version}\n`);
}

function waitFor(what, predicate, ms) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + ms;
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() > deadline) return reject(new Error(`timed out waiting for ${what}`));
      setTimeout(tick, 100);
    };
    tick();
  });
}

function waitChild(child, ms) {
  return new Promise((resolve, reject) => {
    let out = '';
    child.stdout?.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { out += d; });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`the updater did not finish within ${ms} ms\n${out}`));
    }, ms);
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`the updater exited ${code}\n${out}`));
    });
  });
}

let failed = false;
try {
  const b = makeBox(source, patcherBinary);
  const promptLog = join(b.box, 'prompts.log');
  const prompts = () => lines(promptLog);
  const cardCalls = () => lines(join(b.box, 'permissions.log'));
  const patcherCalls = () => lines(join(b.box, 'patcher.log'));
  const ran = (needle) => patcherCalls().filter((line) => line.includes(needle)).length;
  const guardLog = () => (existsSync(join(b.tess, 'guard.log')) ? readFileSync(join(b.tess, 'guard.log'), 'utf8') : '');
  const stock = treeDigest(b.apps);
  assert.equal(probe(b.apps), 0, 'a writable Spotify copy answers 0');

  // ---- (a) App Management blocks the write ------------------------------------------------------------------------
  // chmod-only is a different denial (another user's files, EACCES/q4); the kernel's App Management answer is EPERM/q3,
  // and an immutable folder reproduces that answer exactly.
  chmodSync(b.apps, 0o555);
  assert.equal(probe(b.apps), 4, 'an unwritable (not App-Management) block is q4, not the q3 path this test simulates');
  chmodSync(b.apps, 0o755);
  chflags('uchg', b.apps);
  assert.equal(probe(b.apps), 3, 'an immutable Apps folder is denied like macOS App Management');

  b.run({ TESS_FAKE_PERM_RC: '1' }); // the person saw the card and clicked Later
  assert.equal(prompts().length, 1, 'the first blocked run asks exactly once');
  assert.equal(cardCalls().length, 1, 'the permission card is opened exactly once');
  assert.equal(treeDigest(b.apps), stock, 'the Apps folder is byte-identical after the failed attempt');
  assert.equal(ran('backup apply'), 0, 'a blocked run never applies');
  assert.equal((guardLog().match(/macOS App Management is blocking/g) || []).length, 1, 'the block is logged once');

  // Later every-20-minute runs are quiet: same Spotify version, already asked, nothing new to say.
  for (let i = 0; i < 4; i += 1) b.run({ TESS_FAKE_PERM_RC: '1' });
  assert.equal(prompts().length, 1, 'four later runs do not ask again');
  assert.equal(cardCalls().length, 1, 'and do not reopen the card');
  assert.equal(ran('can-write'), 1, 'only the first attempt ever probed, so there is no retry loop');
  assert.equal(ran('backup apply'), 0, 'still no apply');
  assert.equal(treeDigest(b.apps), stock, 'the Apps folder stayed byte-identical after every failed attempt');
  assert.equal(lines(join(b.box, 'osascript.log')).length, 0, 'no plain dialog was used behind the card');
  console.log('blocked: one prompt, no loop, Spotify untouched');

  // ---- (b) a Spotify update arrives while still blocked -----------------------------------------------------------
  spotifyUpdate(b, '1.3.14.3001');
  assert.equal(treeDigest(b.apps), stock, 'the simulated update put stock files back');
  chflags('uchg', b.apps);
  const approve = join(b.box, 'approve');
  const child = b.runInBackground({ TESS_FAKE_APPROVE: approve, TESS_FAKE_WAIT_STEPS: '900' });
  await waitFor('the permission card', () => prompts().length === 2 && cardCalls().length === 2, 60000);
  assert.equal(prompts().length, 2, 'the new Spotify version asks exactly once');
  assert.equal(cardCalls().length, 2, 'and opens the card once');
  assert.equal(treeDigest(b.apps), stock, 'the failed attempt ran before the person answered, Spotify still untouched');

  // ---- (c) the block is lifted; the person turns tess-patcher on and clicks Apply on the card ---------------------
  chflags('nouchg', b.apps);
  assert.equal(probe(b.apps), 0, 'the simulated permission is now on');
  writeFileSync(approve, '');
  await waitChild(child, 240000);
  assert.equal(ran('backup apply'), 1, 'the approval applies Tess once');
  assert.match(readFileSync(join(b.apps, 'xpui', 'index.html'), 'utf8'), /spicetifyWrapper/, 'Spotify now runs Tess');
  assert.match(readFileSync(join(b.apps, 'xpui', 'extensions', 'theme.js'), 'utf8'), /TESS_BASELINE/, 'the theme reached Spotify');
  assert.equal(prompts().length, 2, 'no extra prompt on the way back');
  for (const stamp of ['.asked-1.3.14.3001', '.reapply-tried-1.3.14.3001', '.perm-card-v2-1.3.14.3001']) {
    assert.ok(!existsSync(join(b.state, stamp)), `a successful apply clears the permission stamp ${stamp}`);
  }
  console.log('approved: patched once, stamps cleared');

  // ---- (d) Spotify updates again, now that tess-patcher is allowed -------------------------------------------------
  spotifyUpdate(b, '1.3.15.3010');
  b.run();
  assert.equal(prompts().length, 2, 'an allowed Mac is not asked again after a Spotify update');
  assert.equal(cardCalls().length, 2, 'and the card is not reopened');
  assert.equal(ran('backup apply'), 2, 'Tess applies again by itself after the update');
  assert.match(readFileSync(join(b.apps, 'xpui', 'index.html'), 'utf8'), /spicetifyWrapper/, 'the patch survives the simulated update');
  assert.match(readFileSync(join(b.apps, 'xpui', 'extensions', 'theme.js'), 'utf8'), /TESS_BASELINE/);
  assert.match(guardLog(), /Tess applied to Spotify 1.3.15.3010/, 'the run logged the new version');
  b.run();
  assert.equal(prompts().length, 2, 'a later run stays quiet too');
  assert.equal(ran('backup apply'), 2, 'and does not re-apply an already patched Spotify');
  console.log('after approval: later Spotify update patched with no prompt');

  console.log('App Management simulation passed (#28): ask once, no loop, untouched while blocked, applies when allowed, survives updates');
} catch (error) {
  failed = true;
  console.error(error?.stack || error);
  for (const box of boxes) {
    const files = ['guard.log', 'prompts.log', 'permissions.log', 'patcher.log', 'osascript.log', 'doctor.log'];
    for (const file of files) {
      const path = join(box, file);
      if (existsSync(path)) console.error(`--- ${path} ---\n${readFileSync(path, 'utf8')}`);
      else if (file === 'guard.log') {
        const tessLog = join(box, 'tess', 'guard.log');
        if (existsSync(tessLog)) console.error(`--- ${tessLog} ---\n${readFileSync(tessLog, 'utf8')}`);
      }
    }
    const config = join(box, 'config', 'config-xpui.ini');
    if (existsSync(config)) console.error(`--- ${config} ---\n${readFileSync(config, 'utf8')}`);
  }
  console.error(`scratch boxes kept for inspection: ${boxes.join(', ')}`);
} finally {
  // An immutable folder cannot be removed until the flag is cleared; never leave a scratch box behind on a pass.
  if (!failed) {
    for (const box of boxes) {
      spawnSync('/usr/bin/chflags', ['-R', 'nouchg', box]);
      rmSync(box, { recursive: true, force: true });
    }
  }
}
if (failed) process.exit(1);
