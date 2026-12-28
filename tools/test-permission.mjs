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
{
  const s = themed();
  s.at(T0, { TESS_PLAYING: '1', TESS_TEST_SPOTIFY_RUNNING: '1' });
  assert.equal(s.shown(), 1, 'a blocked theme update asks, even while music plays');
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

for (const dir of boxes) rmSync(dir, { recursive: true, force: true });
console.log('permission tests passed (schedule, grant while playing, manual retry, old markers, offline, theme updates, status, locks, installer wait)');
