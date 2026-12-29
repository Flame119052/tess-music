// #28: what a person is asked, and when, while macOS's App Management protection blocks Tess. Everything runs on a
// sandbox copy with a fake patcher, card, launchd and clock. Run: node tools/test-permission.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, rmSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandbox, boxes, installDist, installerEnv } from './updater-sandbox.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const sha = (data) => createHash('sha256').update(data).digest('hex');
const DAY = 86400;
const T0 = 2_000_000_000;
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
const lines = (file) => read(file).split('\n').filter(Boolean);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, test) {
  for (let i = 0; i < 600; i++) { if (test()) return; await sleep(50); }
  assert.fail(`timed out waiting until ${what}`);
}

// A sandbox whose patcher is blocked while the file `blocked` exists, and counts every time it is asked.
function box(options) {
  const s = sandbox(options);
  s.blocked = join(s.box, 'blocked');
  s.prompts = join(s.box, 'prompts.log');
  s.probes = join(s.box, 'probes.log');
  s.perm = join(s.state, 'permission');
  writeFileSync(s.blocked, '');
  const patcher = join(s.tess, 'bin', 'patcher', 'tess-patcher');
  const fake = readFileSync(patcher, 'utf8');
  const probe = '*can-write*) exit "${TESS_CAN_WRITE:-0}" ;;';
  assert.ok(fake.includes(probe), 'the sandbox patcher still answers can-write as expected');
  writeFileSync(patcher, fake.replace(probe,
    `*can-write*) echo probe >> "${s.probes}"; [ -f "${s.blocked}" ] && exit 3; exit "\${TESS_CAN_WRITE:-0}" ;;`));
  s.env.TESS_TEST_PROMPT_LOG = s.prompts;
  s.at = (now, extra = {}) => s.run({ TESS_TEST_NOW: String(now), ...extra });
  s.shown = () => lines(s.prompts).filter((l) => l.startsWith('prompt ')).length;
  s.state_ = () => Object.fromEntries(lines(s.perm).map((l) => l.split('=')));
  s.applied = () => lines(join(s.box, 'patcher.log')).filter((l) => l === 'apply').length;
  return s;
}
// A stand-in for the signed card. `script` runs when it is opened and its exit code is the person's answer.
function card(s, script, version = 3) {
  const file = join(s.tess, 'bin', 'tess-invite');
  mkdirSync(join(s.tess, 'bin'), { recursive: true });
  writeFileSync(file, `#!/bin/sh
[ "$1" = --check ] && { echo "tess-invite ${version}"; exit 0; }
echo "$@" >> "${join(s.box, 'card.log')}"
${script}
`);
  chmodSync(file, 0o755);
  s.env.TESS_TEST_PERMISSION_UI = '1';
}

function themed() {
  const s = box();
  const dist = join(s.box, 'theme-dist');
  mkdirSync(join(s.box, 'theme-src', 'Tess'), { recursive: true });
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(s.box, 'theme-src', 'Tess', 'theme.js'), 'TESS_BASELINE new\n');
  writeFileSync(join(s.box, 'theme-src', 'Tess', 'user.css'), 'new css\n');
  execFileSync('tar', ['-czf', join(dist, 'theme.tgz'), '-C', join(s.box, 'theme-src'), 'Tess']);
  writeFileSync(s.env.TESS_COMPONENTS, `theme ${sha(readFileSync(join(dist, 'theme.tgz')))} test://theme.tgz src\nversion 9.9.9\n`);
  s.env.TESS_INSTALL_DIST = dist;
  s.live = join(s.apps, 'xpui', 'extensions', 'theme.js');
  return s;
}

function prompts() {
  // 1. Now, a day later, three days after that, then never again by itself, and no probing in between.
  {
    const s = box({ stock: true });
    s.at(T0);
    assert.equal(s.shown(), 1, 'asked at once');
    assert.equal(read(join(s.apps, 'xpui.spa')), 'stock Spotify interface\n', 'Spotify is untouched');
    s.at(T0 + 60);
    s.at(T0 + DAY - 1);
    assert.equal(s.shown(), 1, 'not again before a day');
    s.at(T0 + DAY);
    assert.equal(s.shown(), 2, 'again a day later');
    s.at(T0 + DAY + 3 * DAY - 1);
    assert.equal(s.shown(), 2, 'not again before three more days');
    s.at(T0 + 4 * DAY);
    assert.equal(s.shown(), 3, 'a third time');
    const probed = lines(s.probes).length;
    s.at(T0 + 40 * DAY);
    s.at(T0 + 80 * DAY);
    assert.equal(s.shown(), 3, 'then it stops');
    assert.equal(lines(s.probes).length, probed, 'and nothing automatic touches Spotify, so macOS posts no more notices');
  }

  // 2. Music playing does not hide the question.
  {
    const s = box({ stock: true });
    s.at(T0, { TESS_PLAYING: '1', TESS_TEST_SPOTIFY_RUNNING: '1' });
    assert.equal(s.shown(), 1, 'asked while music plays');
  }

  // 3. The third prompt, access granted while music plays: the helper exits, and the first run after a pause finishes.
  {
    const s = box({ stock: true });
    s.at(T0);
    s.at(T0 + DAY);
    card(s, `rm -f "${s.blocked}"; exit 0`);
    s.at(T0 + 4 * DAY, { TESS_PLAYING: '1', TESS_TEST_SPOTIFY_RUNNING: '1' });
    assert.equal(s.shown(), 3, 'the third prompt');
    assert.equal(s.state_().granted, '1', 'the grant is remembered');
    assert.equal(s.state_().used, '3', 'without resetting the count');
    assert.equal(s.applied(), 0, 'nothing is written under the music');
    s.at(T0 + 4 * DAY + 3600);
    assert.equal(s.applied(), 1, 'the next ordinary run after a pause applies Tess');
    assert.equal(s.shown(), 3, 'with no fourth prompt');
    assert.ok(!existsSync(s.perm), 'and the request is gone');
    s.at(T0 + 4 * DAY + 7200);
    assert.equal(s.applied(), 1, 'once');
  }

  // 4. Granted, then refused again before the music paused: quiet, and `tess update` is still the way back.
  {
    const s = box({ stock: true });
    s.at(T0);
    s.at(T0 + DAY);
    card(s, `rm -f "${s.blocked}"; exit 0`);
    s.at(T0 + 4 * DAY, { TESS_PLAYING: '1', TESS_TEST_SPOTIFY_RUNNING: '1' });
    writeFileSync(s.blocked, '');
    s.at(T0 + 5 * DAY);
    assert.equal(s.shown(), 3, 'no new prompt');
    assert.equal(s.state_().granted, '0', 'the grant is withdrawn');
    const probed = lines(s.probes).length;
    s.at(T0 + 90 * DAY);
    assert.equal(lines(s.probes).length, probed, 'and automatic runs stop again');

    // `tess update` asks the helper, not the terminal, to look
    const command = join(s.tess, 'tess');
    writeFileSync(command, readFileSync(join(root, 'installer/tess-command.sh')));
    execFileSync('/bin/sh', [command, 'update'], { env: s.env });
    assert.match(read(join(s.box, 'launchctl.log')), /kickstart gui\/\d+\/music\.tess\.guard/, 'the helper is started');
    assert.ok(existsSync(join(s.state, 'permission-retry')), 'with a retry request');
    s.at(T0 + 91 * DAY);
    assert.match(read(s.prompts), /notice: Tess is still blocked/, 'it says so');
    assert.equal(s.shown(), 3, 'without another prompt');
    rmSync(s.blocked);
    writeFileSync(join(s.state, 'permission-retry'), '');
    s.at(T0 + 92 * DAY);
    assert.equal(s.applied(), 1, 'a grant after the last prompt is picked up by tess update, with no card at all');
    assert.ok(!existsSync(s.perm));
  }

  // 5. Old markers: only a recorded prompt counts as one.
  {
    const s = box({ stock: true });
    const asked = join(s.state, '.asked-1.3.9.2055');
    writeFileSync(asked, '');
    writeFileSync(join(s.state, '.reapply-tried-prefs-1.3.9.2055'), '');
    utimesSync(asked, T0 - 2 * DAY, T0 - 2 * DAY);
    s.at(T0);
    assert.equal(s.shown(), 1, 'a due request is not held back by the old tried marker');
    assert.equal(s.state_().used, '2', 'and the earlier prompt is counted');
    assert.ok(!existsSync(asked));

    const ordinary = box({ stock: true });
    writeFileSync(join(ordinary.state, '.reapply-tried-prefs-1.3.9.2055'), '');
    ordinary.at(T0);
    assert.equal(ordinary.shown(), 0, 'a lone tried marker is an ordinary failure, not a prompt');
    assert.equal(lines(ordinary.probes).length, 0);
  }

  // 6. Offline: the parts list cannot be fetched, and the person is still asked.
  {
    const s = box({ stock: true });
    s.at(T0, { TESS_LIST_FAIL: '1' });
    assert.equal(s.shown(), 1, 'an early exit still asks');
  }

  // 7. A Tess theme update is a pending write too.
  {
    const s = themed();
    s.at(T0, { TESS_PLAYING: '1', TESS_TEST_SPOTIFY_RUNNING: '1' });
    assert.equal(s.shown(), 1, 'a blocked theme update asks, even while music plays');
    assert.doesNotMatch(read(join(s.box, 'curl.log')), /test:\/\/theme\.tgz/, 'but nothing is fetched or staged under it');
    assert.equal(read(s.live), 'TESS_BASELINE\n', 'Spotify is untouched');
    s.at(T0 + 60);
    assert.equal(s.shown(), 1);
    rmSync(s.blocked);
    writeFileSync(join(s.state, 'permission-retry'), '');
    s.at(T0 + 120);
    assert.equal(read(s.live), 'TESS_BASELINE new\n', 'applied once allowed');
    assert.ok(!existsSync(s.perm));
    assert.match(read(join(s.state, 'theme-valid')), new RegExp(`^9\\.9\\.9 beta ${sha('TESS_BASELINE new\n')}`));

    // tess status: three different facts, and "unknown" without fresh proof
    const command = join(s.tess, 'tess');
    writeFileSync(command, readFileSync(join(root, 'installer/tess-command.sh')));
    const status = (extra = {}) => execFileSync('/bin/sh', [command, 'status'], { env: { ...s.env, ...extra }, encoding: 'utf8' });
    writeFileSync(join(s.state, 'version'), '10.0.0\n');
    const now = Math.floor(Date.now() / 1000);
    writeFileSync(join(s.state, 'running'), `9.9.8 ${now}\n`);
    let out = status({ TESS_TEST_SPOTIFY_RUNNING: '1' });
    assert.match(out, /Latest release seen: +10\.0\.0 \(beta\)/);
    assert.match(out, /Installed theme files: +from 9\.9\.9/);
    assert.match(out, /Running in Spotify: +9\.9\.8 \(seen \d+ s ago\)/);
    writeFileSync(join(s.state, 'running'), `9.9.8 ${now - 200}\n`);
    assert.match(status({ TESS_TEST_SPOTIFY_RUNNING: '1' }), /Running in Spotify: +unknown/, 'silence is unknown');
    assert.match(status(), /unknown \(Spotify is not running\)/);
    writeFileSync(s.live, 'something else\n');
    assert.match(status(), /Installed theme files: +unknown/, 'changed files are not claimed');
    rmSync(join(s.apps, 'xpui'), { recursive: true });
    writeFileSync(join(s.apps, 'xpui.spa'), 'stock');
    assert.match(status(), /Installed theme files: +none \(Spotify is stock\)/);
  }
  {
    // the staged copy is refused but Spotify's own folder is writable: not a permission problem, so no guidance
    const s = themed();
    rmSync(s.blocked);
    s.at(T0, { TESS_SWAP_EXIT: '3' });
    assert.equal(s.shown(), 0);
    assert.ok(!existsSync(s.perm));
    assert.equal(read(s.live), 'TESS_BASELINE\n');
  }
}

async function installation() {
  // 8. While a prompt waits, no lock is held, no second prompt appears, and an installer closes it instead of waiting.
  {
    const s = box({ stock: true });
    card(s, 'exec sleep 60');
    const first = spawn('/bin/zsh', [join(s.tess, 'updater.sh')], { env: { ...s.env, TESS_TEST_NOW: String(T0) }, stdio: 'ignore' });
    const ended = new Promise((resolve) => first.once('exit', resolve));
    try {
      await until('the card is open', () => existsSync(join(s.box, 'card.log')));
      assert.ok(!existsSync(join(s.tess, '.installing')), 'the update lock is let go before asking');
      s.at(T0 + 10 * DAY);
      assert.equal(s.shown(), 1, 'an overlapping run shows no second prompt');
      rmSync(s.blocked);
      const dist = installDist(s);
      const installed = spawnSync('/bin/sh', [join(s.box, 'install.sh')], { env: installerEnv(s, dist, { TESS_WAIT: '5' }), encoding: 'utf8', timeout: 60000 });
      assert.equal(installed.status, 0, `the installer does not wait for a person:\n${installed.stdout}${installed.stderr}`);
      assert.equal(await ended, 143, 'the waiting updater was told to close');
      assert.ok(!existsSync(join(s.state, 'prompt-owner')));
    } finally {
      first.kill('SIGKILL');
    }
  }

  // 9. The installer at a terminal waits at the safe check, carries on when allowed, and fails at once with no terminal.
  function installing() {
    const s = box({ stock: true });
    const dist = installDist(s);
    s.args = [join(s.box, 'install.sh')];
    s.envFor = (extra) => installerEnv(s, dist, extra);
    return s;
  }
  {
    const s = installing();
    const piped = spawnSync('/bin/sh', s.args, { env: s.envFor(), input: '\n\n', encoding: 'utf8', timeout: 60000 });
    assert.notEqual(piped.status, 0, 'no terminal: no waiting, and stdin is never read');
    assert.match(piped.stdout, /App Management/);
    assert.equal(read(join(s.apps, 'xpui.spa')), 'stock Spotify interface\n');
  }
  {
    const s = installing();
    const terminal = join(s.box, 'terminal');
    execFileSync('mkfifo', [terminal]);
    const run = spawn('/bin/sh', s.args, { env: s.envFor({ TESS_TEST_TTY: terminal }), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    run.stdout.on('data', (d) => { out += d; });
    run.stderr.on('data', (d) => { out += d; });
    const ended = new Promise((resolve) => run.once('exit', resolve));
    try {
      await until('the installer waits', () => out.includes('Press Return'));
      assert.ok(!existsSync(join(s.tess, '.installing')), 'nothing is held while waiting');
      assert.match(read(join(s.state, 'prompt-owner')), /^installer:/, 'and the helper will not ask at the same time');
      rmSync(s.blocked);
      spawnSync('/bin/sh', ['-c', 'echo > "$1"', '_', terminal], { timeout: 10000 });
      assert.equal(await ended, 0, out);
      assert.ok(!existsSync(join(s.state, 'prompt-owner')));
      assert.ok(existsSync(join(s.apps, 'xpui', 'index.html')), 'installed after the grant');
    } finally {
      run.kill('SIGKILL');
    }
  }
  {
    const s = installing();
    const terminal = join(s.box, 'terminal');
    execFileSync('mkfifo', [terminal]);
    const run = spawn('/bin/sh', s.args, { env: s.envFor({ TESS_TEST_TTY: terminal, TESS_TEST_PERMISSION_WAIT: '2' }), stdio: 'ignore' });
    const ended = new Promise((resolve) => run.once('exit', resolve));
    // a writer that never presses Return, so the deadline is what ends the wait
    const holder = spawn('/bin/sh', ['-c', 'exec sleep 30 > "$1"', '_', terminal], { stdio: 'ignore' });
    try {
      assert.notEqual(await ended, 0, 'the wait has a deadline');
      assert.ok(!existsSync(join(s.state, 'prompt-owner')));
      assert.equal(read(join(s.apps, 'xpui.spa')), 'stock Spotify interface\n');
    } finally {
      holder.kill('SIGKILL');
      run.kill('SIGKILL');
    }
  }

  // 10. An old card promises more than Tess can, so it is never shown for this.
  {
    const s = box({ stock: true });
    card(s, 'exit 1', 2);
    s.at(T0);
    assert.ok(!existsSync(join(s.box, 'card.log')), 'the version 2 card is not opened');
  }

  // 11. A patcher that arrives in the same run and gets through leaves nothing to ask about.
  {
    const s = box({ stock: true });
    const dist = join(s.box, 'new-patcher');
    mkdirSync(dist);
    // the same stand-in without the block, as a signed patcher part
    const next = join(s.box, 'next-patcher');
    mkdirSync(next);
    const bin = join(s.tess, 'bin', 'patcher');
    writeFileSync(join(next, 'tess-patcher'), read(join(bin, 'tess-patcher')).replace(`[ -f "${s.blocked}" ] && exit 3; `, ''));
    writeFileSync(join(next, 'tess-verify'), read(join(bin, 'tess-verify')));
    chmodSync(join(next, 'tess-patcher'), 0o755);
    chmodSync(join(next, 'tess-verify'), 0o755);
    execFileSync('tar', ['-czf', join(dist, 'patcher.tgz'), '-C', next, '.']);
    writeFileSync(s.env.TESS_COMPONENTS, `patcher ${sha(readFileSync(join(dist, 'patcher.tgz')))} test://patcher.tgz src\nversion 9.9.9\n`);
    s.at(T0, { TESS_INSTALL_DIST: dist });
    assert.equal(s.applied(), 1, 'the new patcher applied Tess');
    assert.equal(s.shown(), 0, 'so nobody is asked for anything');
    assert.ok(!existsSync(s.perm), 'and no request is left behind');
  }

  // 12. After a grant, a failure that is not macOS's is an ordinary one again: once, not on every run.
  for (const [what, extra] of [['an unsupported version', { TESS_APPLY_FAIL: '1' }], ["another account's files", { TESS_CAN_WRITE: '4' }]]) {
    const s = box({ stock: true });
    s.at(T0);
    rmSync(s.blocked);
    writeFileSync(join(s.state, 'permission-retry'), '');
    if (extra.TESS_CAN_WRITE) {
      // allowed when the helper is asked to look, another account's by the time it writes
      s.at(T0 + 60, { TESS_PLAYING: '1', TESS_TEST_SPOTIFY_RUNNING: '1' });
      assert.equal(s.state_().granted, '1');
    }
    s.at(T0 + 120, extra);
    const log = () => lines(join(s.tess, 'guard.log')).filter((l) => /couldn't apply yet|belong to another user/.test(l)).length;
    assert.equal(log(), 1, `${what} is reported`);
    s.at(T0 + 180, extra);
    s.at(T0 + 10 * DAY, extra);
    assert.equal(log(), 1, `${what} is not retried or announced again by scheduled runs`);
    assert.ok(!existsSync(s.perm), 'the permission request is over');
  }

  // 13. A prompt that could not be shown gives its turn back only if nothing changed while it was trying.
  for (const [what, change, check] of [
    ['nothing', ':', (s) => assert.equal(s.state_().used, '0', 'the turn is given back')],
    ['a saved grant', `printf 'used=1\\ndue=5\\ngranted=1\\nfailed=0\\n' > "$PERM"`, (s) => {
      assert.equal(s.state_().granted, '1', 'a grant saved meanwhile is kept');
      assert.equal(s.state_().used, '1');
    }],
    ['a finished write', 'rm -f "$PERM"', (s) => assert.ok(!existsSync(s.perm), 'a finished request is not brought back')],
  ]) {
    const s = box({ stock: true });
    s.env.TESS_TEST_PERMISSION_UI = '1';
    writeFileSync(join(s.bin, 'osascript'), `#!/bin/sh\nPERM="${s.perm}"\n${change}\nexit 1\n`);
    chmodSync(join(s.bin, 'osascript'), 0o755);
    s.at(T0);
    assert.equal(s.shown(), 1, `${what}: the dialog was tried`);
    check(s);
    assert.ok(!existsSync(join(s.state, 'prompt-owner')));
  }

  // 14. A helper that cannot be started: the request stays for it, and the terminal does not look in its place.
  function refusedKickstart(s, command) {
    const before = lines(s.probes).length;
    const r = spawnSync('/bin/sh', [command, 'update'], { env: { ...s.env, TESS_KICKSTART_FAIL: '1', TESS_TEST_NOW: String(T0 + 60) }, encoding: 'utf8' });
    assert.notEqual(r.status, 0, 'it does not claim to have checked');
    assert.match(r.stdout, /couldn't start its background helper/);
    assert.ok(existsSync(join(s.state, 'permission-retry')), 'the request waits for the helper');
    assert.equal(lines(s.probes).length, before, 'and the terminal asked macOS nothing');
    const status = () => execFileSync('/bin/sh', [command, 'status'], { env: s.env, encoding: 'utf8' });
    assert.match(status(), /needs your OK/);
    writeFileSync(s.perm, 'used=1\ndue=5\ngranted=1\nfailed=0\n');
    assert.match(status(), /Waiting: +Tess is allowed; it finishes once music is paused/);
  }
  {
    const s = box({ stock: true });
    s.at(T0);
    const command = join(s.tess, 'tess');
    writeFileSync(command, readFileSync(join(root, 'installer/tess-command.sh')));
    refusedKickstart(s, command);
  }
  {
    // the copy of `tess` that the installer writes
    const s = installing();
    rmSync(s.blocked);
    const installed = spawnSync('/bin/sh', s.args, { env: s.envFor(), encoding: 'utf8', timeout: 60000 });
    assert.equal(installed.status, 0, installed.stdout + installed.stderr);
    writeFileSync(s.perm, 'used=1\ndue=5\ngranted=0\nfailed=0\n');
    refusedKickstart(s, join(s.tess, 'tess'));
  }

  // 15. A Mac on the public 0.2.61 updater: its first pass, then this build's next ordinary run.
  const oldUpdater = readFileSync(join(root, 'tools/fixtures/upgrade/0.2.61/tess-updater.sh'));
  assert.equal(sha(oldUpdater), '02428d82453a09edbabfe07b16f4fb4409d8b891d720f3663abb88011e90575a', 'the pinned 0.2.61 release asset');
  const newUpdater = readFileSync(join(root, 'installer/updater.sh'));
  function publicMac(s, dist) {
    writeFileSync(join(s.tess, 'updater.sh'), oldUpdater);
    writeFileSync(join(dist, 'updater.sh'), newUpdater);
    s.env.TESS_INSTALL_DIST = dist;
    // the public run, and then ordinary ones: nothing forced
    s.env.TESS_FORCE = '';
  }
  const aged = (s) => { const stamp = join(s.state, '.checked'); if (existsSync(stamp)) utimesSync(stamp, 1, 1); };
  {
    // blocked and stock: the old markers are real, and one helper does not download the first time
    const s = box({ stock: true });
    const dist = join(s.box, 'release');
    mkdirSync(dist);
    publicMac(s, dist);
    card(s, 'exit 1', 2);
    // the plain dialog this build uses instead: the person presses Later
    writeFileSync(join(s.bin, 'osascript'), '#!/bin/sh\necho Later\n');
    chmodSync(join(s.bin, 'osascript'), 0o755);
    const doctor = read(join(s.tess, 'doctor.sh')) + '# next\n';
    writeFileSync(s.env.TESS_COMPONENTS, `doctor ${sha(doctor)} test://doctor.sh src\nupdater ${sha(newUpdater)} test://updater.sh src\nversion 9.9.9\n`);
    s.run();
    for (const marker of ['.asked-1.3.9.2055', '.reapply-tried-1.3.9.2055', '.perm-card-v2-1.3.9.2055']) {
      assert.ok(existsSync(join(s.state, marker)), `0.2.61 left ${marker}`);
    }
    assert.equal(sha(readFileSync(join(s.tess, 'updater.sh'))), sha(newUpdater), 'and installed this build');
    assert.ok(!existsSync(join(s.state, 'doctor')), 'while the doctor did not download');
    const asked = lines(join(s.box, 'card.log')).length;

    writeFileSync(join(dist, 'doctor.sh'), doctor);
    const now = Math.floor(Date.now() / 1000);
    aged(s);
    s.at(now);
    assert.equal(s.state_().used, '1', 'the next run counts the old prompt');
    assert.equal(s.shown(), 0, 'and does not ask again the same day');
    assert.equal(read(join(s.state, 'doctor')).trim(), sha(doctor), 'and finishes the partial download');
    s.at(now + DAY + 60);
    assert.equal(s.shown(), 1, 'asked again a day later');
    assert.equal(s.state_().used, '2');
    assert.equal(lines(join(s.box, 'card.log')).length, asked, 'never on the old card');
    rmSync(s.blocked);
    writeFileSync(join(s.state, 'permission-retry'), '');
    s.at(now + DAY + 120);
    assert.equal(s.applied(), 1, 'allowed: applied');
    assert.ok(!existsSync(s.perm));
  }
  {
    // the old updater recorded the theme; this build stages that same digest once more (#293), with no new release
    const s = themed();
    rmSync(s.blocked);
    publicMac(s, s.env.TESS_INSTALL_DIST);
    writeFileSync(s.env.TESS_COMPONENTS, `${read(s.env.TESS_COMPONENTS)}updater ${sha(newUpdater)} test://updater.sh src\n`);
    const release = read(s.env.TESS_COMPONENTS);
    s.run();
    const digest = read(join(s.state, 'theme')).trim();
    assert.ok(digest, '0.2.61 recorded the theme');
    assert.ok(!existsSync(join(s.state, 'theme-staged')));
    writeFileSync(s.blocked, '');
    aged(s);
    s.at(T0);
    assert.equal(s.shown(), 1, 'the restage is blocked, so the person is asked');
    rmSync(s.blocked);
    writeFileSync(join(s.state, 'permission-retry'), '');
    s.at(T0 + 60);
    assert.match(read(join(s.state, 'theme-staged')), new RegExp(`^${digest} `), 'staged once allowed');
    assert.ok(!existsSync(s.perm));
    assert.equal(read(s.env.TESS_COMPONENTS), release, 'with no new release');
    const staged = () => lines(join(s.tess, 'guard.log')).filter((l) => l.endsWith('theme: updated')).length;
    const count = staged();
    aged(s);
    s.at(T0 + 120);
    assert.equal(staged(), count, 'and only once');
  }
}

// CI starts both groups on the same Mac. Each process owns its sandbox directories.
const group = process.argv[2];
assert.ok(process.argv.length === 2 || (process.argv.length === 3 && ['--prompts', '--installation'].includes(group)),
  'usage: node tools/test-permission.mjs [--prompts|--installation]');
try {
  if (group !== '--installation') prompts();
  if (group !== '--prompts') await installation();
} finally {
  for (const dir of boxes) rmSync(dir, { recursive: true, force: true });
}
console.log('permission tests passed', group ?? '(prompts and installation)');
