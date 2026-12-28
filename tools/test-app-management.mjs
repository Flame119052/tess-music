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
//   (d) a later Spotify update after that approval: the patch applies again with no prompt at all;
//   (e) a read-only Apps folder (mode 0555): the another-user branch (can-write 4), no card, no apply;
//   (f) an ACL deny on the Apps folder: the kernel refuses the probe, and the updater refuses on whichever branch
//       macOS's answer maps to, with Spotify byte-identical and no swap leftovers;
//   (g) the real installer against an immutable Spotify: it refuses up front with the App Management wording,
//       nothing half-written is recorded, and the same install succeeds once the block lifts; with the Apps
//       folder missing entirely but Tess's safety copy present, it puts the copy back and installs (there is
//       no folder for its can-write probe to ask about, and the signed swap handles a missing folder);
//   (h) the real doctor against an immutable Spotify: its health report names appmgmt=blocked.
//
// Never touches /Applications: the app comes from the caller's copy, and every run happens in a scratch box.
// Usage: TESS_TEST_SPOTIFY_SOURCE=<Spotify.app> TESS_TEST_PATCHER=<tess-patcher> node tools/test-app-management.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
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

  copyFileSync(join(root, 'installer', 'tess-install.sh'), join(box, 'install.sh'));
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
  // The Liquid Glass permission card (tess-invite 3), stood in for by a script that records every time it is opened and
  // can wait for the person to turn tess-patcher on before answering "Try again".
  writeFileSync(join(tess, 'bin', 'tess-invite'), `#!/bin/sh
case "$1" in
  --check) echo "tess-invite 3"; exit 0 ;;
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
  writeFileSync(join(fakeBin, 'open'), '#!/bin/sh\necho "$@" >> "$TESS_FAKE_DIR/open.log"\n', { mode: 0o755 });
  // An unloaded job must stay gone after bootout. Otherwise every installer stops
  // at the busy-helper check before reaching the real filesystem denial.
  writeFileSync(join(fakeBin, 'launchctl'), `#!/bin/sh
echo "$@" >> "$TESS_FAKE_DIR/launchctl.log"
label=\${2##*/}
case "$1" in
  print) [ -f "$TESS_FAKE_DIR/$label.loaded" ] || exit 113 ;;
  bootout) rm -f "$TESS_FAKE_DIR/$label.loaded" ;;
  bootstrap) job=\${3##*/}; touch "$TESS_FAKE_DIR/\${job%.plist}.loaded" ;;
esac
exit 0
`, { mode: 0o755 });
  // A dialog in a sandbox is never shown (the updater returns before osascript when TESS_TEST is set); writing down any
  // call proves the test itself did not silently fall back to one.
  writeFileSync(join(fakeBin, 'osascript'), '#!/bin/sh\necho "$@" >> "$TESS_TEST_OSASCRIPT_LOG"\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(tess, 'doctor.sh'), '#!/bin/zsh\necho "$1" >> "$TESS_DOCTOR_LOG"\nexit 0\n', { mode: 0o755 });

  const env = {
    ...process.env,
    PATH: `${fakeBin}:${process.env.PATH}`,
    TESS_TEST: '1',
    HOME: box,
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
  const prompts = () => lines(promptLog).filter((line) => line.startsWith('prompt '));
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
  assert.equal(ran('can-write'), 2, 'only the first attempt ever probed (Resources, then Apps), so there is no retry loop');
  assert.equal(ran('backup apply'), 0, 'still no apply');
  assert.equal(treeDigest(b.apps), stock, 'the Apps folder stayed byte-identical after every failed attempt');
  assert.equal(lines(join(b.box, 'osascript.log')).length, 0, 'no plain dialog was used behind the card');
  console.log('blocked: one prompt, no loop, Spotify untouched');

  // ---- (b) a Spotify update arrives while still blocked -----------------------------------------------------------
  spotifyUpdate(b, '1.3.14.3001');
  assert.equal(treeDigest(b.apps), stock, 'the simulated update put stock files back');
  chflags('uchg', b.apps);
  const approve = join(b.box, 'approve');
  // the request carries over to the new version, so the next question comes on schedule, a day later
  b.run({ TESS_FAKE_PERM_RC: '1' });
  assert.equal(prompts().length, 1, 'a Spotify update does not reset the schedule');
  const tomorrow = String(Math.floor(Date.now() / 1000) + 90000);
  const child = b.runInBackground({ TESS_FAKE_APPROVE: approve, TESS_FAKE_WAIT_STEPS: '900', TESS_TEST_NOW: tomorrow });
  await waitFor('the permission card', () => prompts().length === 2 && cardCalls().length === 2, 60000);
  assert.equal(prompts().length, 2, 'the second prompt comes a day later');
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
  for (const stamp of ['permission', 'prompt-owner', '.reapply-tried-prefs-1.3.14.3001']) {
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

  // ---- (e) read-only Apps: another user's files (can-write 4), the managed-Mac shape ------------------------------
  spotifyUpdate(b, '1.3.16.3020');
  assert.equal(treeDigest(b.apps), stock, 'the simulated update put stock files back');
  // A mode denial exercises the same kernel error without changing ownership on the runner.
  // test-install.mjs independently tests both owner IDs with a stubbed stat.
  chmodSync(b.apps, 0o555);
  assert.equal(probe(b.apps), 4, 'a read-only Apps folder answers 4 (another user), not the App Management 3');
  const applyBeforeRoot = ran('backup apply');
  const promptsBeforeRoot = prompts().length;
  const doctorAutoBeforeRoot = lines(join(b.box, 'doctor.log')).filter((line) => line === '--auto').length;
  b.run();
  assert.match(guardLog(), /its files belong to another user; Spotify left stock/, 'the another-user block is named in the log');
  assert.equal(prompts().length, promptsBeforeRoot, 'another-user block opens no permission card');
  assert.equal(ran('backup apply'), applyBeforeRoot, 'another-user block never applies');
  assert.equal(lines(join(b.box, 'doctor.log')).filter((line) => line === '--auto').length, doctorAutoBeforeRoot + 1, 'the doctor is asked to look at the blocked Spotify');
  assert.equal(treeDigest(b.apps), stock, 'the read-only blocked attempt left Spotify byte-identical');
  assert.ok(!existsSync(`${b.apps}.tess-new`) && !existsSync(`${b.apps}.tess-old`), 'no half-written swap is left behind');
  chmodSync(b.apps, 0o755);
  assert.equal(probe(b.apps), 0, 'write permissions restored for the next phase');
  console.log('read-only: another-user refusal, no card, Spotify untouched');

  // ---- (f) an ACL deny on Apps: the kernel refuses the probe, the updater refuses on the matching branch -------------
  spotifyUpdate(b, '1.3.17.3030');
  assert.equal(treeDigest(b.apps), stock, 'the simulated update put stock files back');
  let aclCode = 0;
  const aclTried = [];
  const me = execFileSync('/usr/bin/id', ['-un'], { encoding: 'utf8' }).trim();
  for (const spec of [`${me} deny add_file,add_subdirectory,delete_child`, `${me} deny write_data,append_data,delete_child`]) {
    try {
      execFileSync('/bin/chmod', ['+a', spec, b.apps]);
    } catch {
      aclTried.push(`${spec} (chmod refused)`);
      continue;
    }
    aclCode = probe(b.apps);
    if (aclCode !== 0) break;
    aclTried.push(`${spec} (applied but did not deny)`);
    spawnSync('/bin/chmod', ['-N', b.apps]);
  }
  assert.ok(aclCode === 3 || aclCode === 4, `an ACL deny must refuse the can-write probe (tried: ${aclTried.join('; ') || 'none'}), got ${aclCode}`);
  const applyBeforeAcl = ran('backup apply');
  const promptsBeforeAcl = prompts().length;
  b.run();
  assert.equal(ran('backup apply'), applyBeforeAcl, 'ACL-blocked run never applies');
  assert.equal(treeDigest(b.apps), stock, 'the ACL-blocked attempt left Spotify byte-identical');
  assert.ok(!existsSync(`${b.apps}.tess-new`) && !existsSync(`${b.apps}.tess-old`), 'no half-written swap is left behind');
  if (aclCode === 3) {
    assert.equal(prompts().length, promptsBeforeAcl + 1, 'an EPERM ACL denial takes the App Management branch: one prompt');
    assert.match(guardLog(), /macOS App Management is blocking tess-patcher/, 'and the log names App Management');
  } else {
    assert.equal(prompts().length, promptsBeforeAcl, 'an EACCES ACL denial takes the another-user branch: no card');
    assert.match(guardLog(), /its files belong to another user; Spotify left stock/, 'and the log names the other user');
  }
  execFileSync('/bin/chmod', ['-N', b.apps]);
  assert.equal(probe(b.apps), 0, 'the ACL is cleared for the next phase');
  console.log(`ACL deny: probe ${aclCode}, refused cleanly, Spotify untouched`);

  // ---- (g) the real installer against an immutable Spotify, then the same install allowed ---------------------------
  let distServer;
  try {
    const ib = makeBox(source, patcherBinary);
    const ibStock = treeDigest(ib.apps);
    const ibHome = join(ib.box, 'home');
    mkdirSync(join(ibHome, 'Library', 'Application Support', 'Spotify'), { recursive: true });
    writeFileSync(join(ibHome, 'Library', 'Application Support', 'Spotify', 'prefs'), '');
    const www = join(ib.box, 'www');
    const distDir = join(www, 'stable', 'dist');
    mkdirSync(distDir, { recursive: true });
    const pdir = join(ib.box, 'patcher-dist');
    mkdirSync(pdir, { recursive: true });
    copyFileSync(patcherBinary, join(pdir, 'tess-patcher'));
    const helpers = join(root, 'patcher/prebuilt/spicetify-2.46.4');
    clone(join(helpers, 'jsHelper'), join(pdir, 'jsHelper'));
    copyFileSync(join(helpers, 'css-map.json'), join(pdir, 'css-map.json'));
    chmodSync(join(pdir, 'tess-patcher'), 0o755);
    writeFileSync(join(pdir, 'tess-verify'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    execFileSync('/usr/bin/tar', ['-czf', join(distDir, 'patcher.tgz'), '-C', pdir, '.']);
    execFileSync('/usr/bin/tar', ['-czf', join(distDir, 'theme.tgz'), '-C', join(ib.config, 'Themes'), 'Tess']);
    writeFileSync(join(distDir, 'updater.sh'), readFileSync(join(root, 'installer', 'updater.sh')));
    writeFileSync(join(distDir, 'doctor.sh'), readFileSync(join(root, 'installer', 'doctor.sh')));
    distServer = createServer((req, res) => {
      const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
      const file = join(www, urlPath);
      if (!file.startsWith(`${www}/`) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200); res.end(readFileSync(file));
    });
    await new Promise((resolve) => distServer.listen(0, '127.0.0.1', resolve));
    const distOrigin = `http://127.0.0.1:${distServer.address().port}`;
    const shaFile = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
    writeFileSync(join(distDir, 'components.txt'), [
      `patcher ${shaFile(join(distDir, 'patcher.tgz'))} ${distOrigin}/stable/dist/patcher.tgz src`,
      `theme ${shaFile(join(distDir, 'theme.tgz'))} ${distOrigin}/stable/dist/theme.tgz src`,
      `updater ${shaFile(join(distDir, 'updater.sh'))} ${distOrigin}/stable/dist/updater.sh src`,
      `doctor ${shaFile(join(distDir, 'doctor.sh'))} ${distOrigin}/stable/dist/doctor.sh src`,
      'version 9.9.9',
      'rev 1',
      '',
    ].join('\n'));
    writeFileSync(join(distDir, 'components.sig'), 'test-signature\n');
    const verifier = join(ib.box, 'verify-stub');
    writeFileSync(verifier, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const installerEnv = {
      ...ib.env, HOME: ibHome, TESS_VERIFY: verifier, TESS_DIST_BASE: distOrigin, TESS_CHANNEL: 'stable',
      NO_PROXY: `${process.env.NO_PROXY || ''},127.0.0.1,localhost`, no_proxy: `${process.env.no_proxy || ''},127.0.0.1,localhost`,
    };
    // Async, unlike the updater runs above: a synchronous spawn would freeze this process's event loop, and with it
    // the local dist server the installer downloads from (its curl would time out after 60s with 0 bytes received).
    const runInstaller = (runEnv = installerEnv) => new Promise((resolve) => {
      const child = spawn('/bin/sh', [join(runEnv.TESS_HOME, '..', 'install.sh')], { env: runEnv });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { out += d; });
      const timer = setTimeout(() => child.kill('SIGKILL'), 180000);
      child.on('error', (error) => { clearTimeout(timer); resolve({ status: -1, output: `${out}\n${error}` }); });
      child.on('close', (status) => { clearTimeout(timer); resolve({ status, output: out }); });
    });
    const resources = join(ib.spotify, 'Contents', 'Resources');
    const resourcesBefore = readdirSync(resources).sort().join('\n');
    chflags('uchg', ib.apps);
    assert.equal(probe(ib.apps), 3, 'the installer sandbox is denied like App Management');
    const blockedInstall = await runInstaller();
    const blockedOut = blockedInstall.output;
    writeFileSync(join(ib.box, 'installer-blocked.log'), blockedOut);
    assert.notEqual(blockedInstall.status, 0, `a blocked installer must refuse, not succeed\n${blockedOut}`);
    assert.match(blockedOut, /macOS blocked Tess from updating Spotify\. Open System Settings > Privacy & Security > App Management\. If your terminal app.*is listed, turn it on/, `the installer names the permission and where to turn it on; output was:\n${blockedOut}`);
    assert.doesNotMatch(blockedOut, /may not open|couldn't put Spotify's files back/, 'and does not scare the person with a put-back failure it never attempted');
    assert.equal(treeDigest(ib.apps), ibStock, 'the blocked install left Spotify byte-identical');
    assert.equal(readdirSync(resources).sort().join('\n'), resourcesBefore, 'nothing beside Apps was left behind');
    assert.ok(!existsSync(join(ib.tess, '.installing')), 'no install lock is left behind');
    assert.ok(!existsSync(join(ib.tess, 'state', 'version')), 'a refused install records no success');
    assert.ok(!existsSync(join(ib.apps, 'xpui')), 'and never unpacked Spotify');
    chflags('nouchg', ib.apps);
    const allowedInstall = await runInstaller();
    const allowedOut = allowedInstall.output;
    writeFileSync(join(ib.box, 'installer-allowed.log'), allowedOut);
    assert.equal(allowedInstall.status, 0, `the same install succeeds once the block lifts\n${allowedOut}`);
    assert.match(readFileSync(join(ib.apps, 'xpui', 'index.html'), 'utf8'), /spicetifyWrapper/, 'Spotify now runs Tess');
    assert.match(readFileSync(join(ib.apps, 'xpui', 'extensions', 'theme.js'), 'utf8'), /TESS_BASELINE/, 'the theme reached Spotify');
    assert.ok(!existsSync(`${ib.apps}.tess-new`) && !existsSync(`${ib.apps}.tess-old`), 'no swap leftovers after the allowed install');
    console.log('installer: clean App Management refusal while blocked, untouched Spotify, applies when allowed');

    // ---- (g2) Apps missing entirely, but Tess's safety copy for this version is present -------------------------------
    // The installer's early can-write probe has no folder to ask about here (the patcher answers a meaningless
    // code 1 for a missing folder); the checked swap that puts the safety copy back is the safe step, exactly as
    // the updater and doctor only ever probe an Apps folder that is there.
    const rb = makeBox(source, patcherBinary);
    const rbVersion = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleShortVersionString', join(rb.spotify, 'Contents', 'Info.plist')], { encoding: 'utf8' }).trim();
    clone(rb.pristine, join(rb.tess, `original-${rbVersion}`));
    rmSync(rb.apps, { recursive: true, force: true });
    assert.ok(!existsSync(rb.apps), 'the repair sandbox starts with no Apps folder at all');
    const rbHome = join(rb.box, 'home');
    mkdirSync(join(rbHome, 'Library', 'Application Support', 'Spotify'), { recursive: true });
    writeFileSync(join(rbHome, 'Library', 'Application Support', 'Spotify', 'prefs'), '');
    const repairInstall = await runInstaller({
      ...rb.env, HOME: rbHome, TESS_VERIFY: verifier, TESS_DIST_BASE: distOrigin, TESS_CHANNEL: 'stable',
      NO_PROXY: `${process.env.NO_PROXY || ''},127.0.0.1,localhost`, no_proxy: `${process.env.no_proxy || ''},127.0.0.1,localhost`,
    });
    writeFileSync(join(rb.box, 'installer-repair.log'), repairInstall.output);
    assert.equal(repairInstall.status, 0, `a missing Apps folder with a safety copy is repaired and installed\n${repairInstall.output}`);
    assert.match(readFileSync(join(rb.apps, 'xpui', 'index.html'), 'utf8'), /spicetifyWrapper/, 'Spotify now runs Tess');
    assert.match(readFileSync(join(rb.apps, 'xpui', 'extensions', 'theme.js'), 'utf8'), /TESS_BASELINE/, 'the theme reached Spotify');
    assert.ok(!existsSync(`${rb.apps}.tess-new`) && !existsSync(`${rb.apps}.tess-old`), 'no swap leftovers after the repair install');
    console.log('installer repair: missing Apps restored from the safety copy and installed');
  } finally {
    if (distServer) await new Promise((resolve) => distServer.close(resolve));
  }

  // ---- (h) the real doctor: its health report names the block ---------------------------------------------------------
  const db = makeBox(source, patcherBinary);
  const dbStock = treeDigest(db.apps);
  chflags('uchg', db.apps);
  assert.equal(probe(db.apps), 3, 'the doctor sandbox is denied like App Management');
  db.run({ TESS_FAKE_PERM_RC: '1' });
  assert.equal(lines(join(db.box, 'prompts.log')).length, 1, 'the blocked updater asked once');
  assert.match(readFileSync(join(db.tess, 'guard.log'), 'utf8'), /macOS App Management is blocking tess-patcher; Spotify left stock/, 'the helper log names the block');
  // The real doctor and a stub verifier go in only now: with a verifier present the updater above would have
  // fetched live release parts, which is not what this phase is about.
  writeFileSync(join(db.tess, 'doctor.sh'), readFileSync(join(root, 'installer', 'doctor.sh')), { mode: 0o755 });
  writeFileSync(join(db.tess, 'bin', 'patcher', 'tess-verify'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const doctorRun = spawnSync('/bin/zsh', [join(db.tess, 'doctor.sh'), '--report'], { env: db.env, encoding: 'utf8', timeout: 180000 });
  const doctorOut = `${doctorRun.stdout || ''}${doctorRun.stderr || ''}`;
  assert.equal(doctorRun.status, 0, `the doctor report run finishes\n${doctorOut}`);
  assert.match(doctorOut, /macOS is blocking tess-patcher: open System Settings › Privacy & Security › App Management/, 'the doctor names the block for the person');
  const reportPath = join(db.tess, 'last-report.json');
  assert.ok(existsSync(reportPath), 'the sandbox doctor writes its health report where the test can read it');
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.match(report.status, /appmgmt=blocked/, 'the health report status names the block');
  assert.match(report.body, /macOS is blocking tess-patcher/, 'the health report body names the block');
  assert.match(report.body, /macOS App Management is blocking tess-patcher; Spotify left stock/, 'and carries the helper log line that names it');
  assert.equal(treeDigest(db.apps), dbStock, 'the doctor left Spotify byte-identical');
  assert.ok(!existsSync(`${db.apps}.tess-new`) && !existsSync(`${db.apps}.tess-old`), 'no swap leftovers from the doctor run');
  console.log('doctor: health report names appmgmt=blocked, Spotify untouched');

  console.log('App Management simulation passed (#28): asked on schedule, no loop, untouched while blocked (immutable, read-only and ACL), installer refuses cleanly and repairs a missing Apps folder, doctor reports the block, applies when allowed, survives updates');
} catch (error) {
  failed = true;
  for (const box of boxes) {
    const files = ['guard.log', 'prompts.log', 'permissions.log', 'patcher.log', 'osascript.log', 'doctor.log', 'installer-blocked.log', 'installer-allowed.log', 'installer-repair.log', 'open.log'];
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
  console.error(error?.stack || error);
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
