// Test the installed tess rescue switch and status command with sandbox folders and a fake launchctl.
// Usage: node tools/test-rescue-control.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const installer = readFileSync(join(root, 'installer', 'tess-install.sh'), 'utf8');
const command = readFileSync(join(root, 'installer', 'tess-command.sh'), 'utf8');
// Channels that have no signed command part get the command from a heredoc copy in the installer, so the copy has to be
// the same file: otherwise those Macs run a different `tess` than the one the command part installs.
const embedded = installer.match(/cat > "\$HOME_TESS\/tess\.new" <<'TESS_COMMAND'\n([\s\S]*?)\nTESS_COMMAND\n/);
assert.ok(embedded, 'the installer carries a copy of the tess command');
assert.doesNotMatch(command, /pgrep -f/, 'the rescue command path is matched literally');
assert.doesNotMatch(command, /awk .* -v t=/, 'awk must read the Tess path without interpreting escapes');
assert.equal(embedded[1] + '\n', command, "the installer's copy of the tess command is tess-command.sh, byte for byte");
for (const name of ['README.md', 'installer/README.md', 'SECURITY.md']) {
  const text = readFileSync(join(root, name), 'utf8');
  assert.match(text, /before 13 Nov 2026/, `${name} names the older rescue scripts`);
  assert.match(text, /any script/, `${name} says an older order can run a script`);
}
assert.match(readFileSync(join(root, 'README.md'), 'utf8'), /Application\\ Support\/Tess\/tess rescue off/);
assert.match(readFileSync(join(root, 'installer/README.md'), 'utf8'), /Application\\ Support\/Tess\/tess rescue off/);
assert.match(installer, /remotely run five Tess actions on this Mac, without asking/);
assert.match(installer, /signed by the owner's offline rescue key/);
assert.match(installer, /older Tess rescue line/);
assert.match(installer, /can run any script on this Mac as you, without asking/);
assert.match(installer, /rescue off/);

const box = mkdtempSync(join(tmpdir(), 'tess-rescue-control-'));
const tess = join(box, 'Tess[box]\\test');
const state = join(tess, 'state');
const rescue = join(tess, 'rescue');
const agents = join(tess, 'LaunchAgents');
const bin = join(box, 'bin');
const launchLog = join(box, 'launchctl.log');
const loadedRescue = join(box, 'rescue-loaded');
const loadedGuard = join(box, 'guard-loaded');
const spotify = join(box, 'Spotify.app');
const config = join(box, 'config');
// Process groups the tests start, so a failed assertion never leaves one running.
const kids = [];

try {
  mkdirSync(state, { recursive: true });
  mkdirSync(rescue, { recursive: true });
  mkdirSync(agents, { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(tess, 'tess'), command);
  chmodSync(join(tess, 'tess'), 0o755);
  writeFileSync(join(state, 'version'), '1.2.3\n');
  writeFileSync(join(tess, 'updater.env'), `SPOTIFY='${spotify}'\nTESS_CONFIG='${config}'\nTESS_PARTS_CHANNEL='beta'\n`);
  writeFileSync(join(rescue, 'tess-rescue-verify'), 'test rescue verifier\n');
  chmodSync(join(rescue, 'tess-rescue-verify'), 0o755);
  writeFileSync(join(agents, 'music.tess.rescue.plist'), '<plist>music.tess.rescue</plist>\n');
  mkdirSync(join(spotify, 'Contents', 'Resources', 'Apps', 'xpui'), { recursive: true });
  writeFileSync(join(spotify, 'Contents', 'Resources', 'Apps', 'xpui', 'index.html'), 'spicetifyWrapper\n');
  writeFileSync(loadedRescue, '');
  writeFileSync(loadedGuard, '');
  writeFileSync(join(bin, 'launchctl'), `#!/bin/sh
echo "$@" >> "$TESS_TEST_BOX/launchctl.log"
case "$1:$2" in
  print:*music.tess.guard) [ -f "$TESS_TEST_BOX/guard-loaded" ] ;;
  print:*music.tess.rescue) [ -f "$TESS_TEST_BOX/rescue-loaded" ] ;;
  bootout:*music.tess.rescue) rm -f "$TESS_TEST_BOX/rescue-loaded" ;;
  disable:*) touch "$TESS_TEST_BOX/rescue-disabled" ;;
  enable:*) rm -f "$TESS_TEST_BOX/rescue-disabled" ;;
  login:*)
    [ -f "$TESS_TEST_BOX/rescue-disabled" ] || [ ! -f "$TESS_LAUNCH_AGENTS/music.tess.rescue.plist" ] || touch "$TESS_TEST_BOX/rescue-loaded"
    exit 0 ;;
  print:*music.tess.wake) exit 1 ;;
  bootstrap:*) touch "$TESS_TEST_BOX/rescue-loaded" ;;
esac
`);
  chmodSync(join(bin, 'launchctl'), 0o755);

  const env = {
    ...process.env,
    TESS_HOME: tess,
    TESS_CONFIG: config,
    TESS_SPOTIFY: spotify,
    TESS_TEST: '1',
    TESS_LAUNCH_AGENTS: agents,
    TESS_TEST_BOX: box,
    PATH: `${bin}:${process.env.PATH}`,
  };
  const run = (...args) => execFileSync('/bin/sh', [join(tess, 'tess'), ...args], { env, encoding: 'utf8' });
  const fingerprint = createHash('sha256').update('test rescue verifier\n').digest('hex');
  // A process this test started stays a zombie until Node reaps it, and `kill -0` still succeeds on a zombie, so
  // liveness is read from ps: an empty stat or a "Z" one is gone.
  const alive = (pid) => {
    try {
      const stat = execFileSync('/bin/ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).trim();
      return stat !== '' && !stat.startsWith('Z');
    } catch { return false; }
  };
  const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const gone = (pid) => { for (let i = 0; i < 40 && alive(pid); i++) pause(50); return !alive(pid); };

  let out = run('status');
  assert.match(out, /Latest release seen: +1\.2\.3 \(beta\)/);
  assert.match(out, /Updater: running/);
  // "Loaded" is the launchd job. A person asking status wants to know whether an order is in progress, so that is said.
  assert.match(out, new RegExp(`Rescue: on, loaded; no order is running \\(verifier SHA-256 ${fingerprint}\\)`));
  assert.match(out, /Reports: on/);
  assert.match(out, /Wake check: stopped/);
  assert.doesNotMatch(out, /Rescue format: older/);

  // The install id is the only thing that links this Mac's reports over time; a new one must break that link.
  out = run('reports', 'new-id');
  const firstId = readFileSync(join(tess, 'install-id'), 'utf8').trim();
  assert.match(firstId, /^[0-9a-f]{32}$/, 'a new install id is written');
  assert.match(out, /New install id/);
  out = run('reports', 'new-id');
  const secondId = readFileSync(join(tess, 'install-id'), 'utf8').trim();
  assert.match(secondId, /^[0-9a-f]{32}$/);
  assert.notEqual(secondId, firstId, 'the next id is different');
  assert.match(out, /can no longer be linked/);

  out = run('rescue', 'off');
  assert.match(out, /rescue line is off/i);
  assert.ok(existsSync(join(tess, 'rescue-off')), 'off marker written');
  assert.ok(!existsSync(loadedRescue), 'rescue agent unloaded');
  assert.match(readFileSync(launchLog, 'utf8'), /bootout .*music\.tess\.rescue/);
  const offStatus = run('status');
  assert.match(offStatus, /Rescue: off \(verifier SHA-256/);
  assert.doesNotMatch(offStatus, /still loaded/);
  assert.ok(!existsSync(join(agents, 'music.tess.rescue.plist')), 'off removes login plist');
  assert.ok(existsSync(join(box, 'rescue-disabled')), 'off persists in launchd disabled state');
  execFileSync(join(bin, 'launchctl'), ['login'], { env });
  assert.ok(!existsSync(loadedRescue), 'simulated login cannot start old rescue script');

  const packagedRescue = join(tess, 'bin', 'patcher', 'rescue');
  mkdirSync(packagedRescue, { recursive: true });
  writeFileSync(join(packagedRescue, 'tess-rescue-verify'), '#!/bin/sh\nexit 0\n');
  writeFileSync(join(packagedRescue, 'rescue.sh'), '#!/bin/zsh\nexit 0\n');
  chmodSync(join(packagedRescue, 'tess-rescue-verify'), 0o755);
  chmodSync(join(packagedRescue, 'rescue.sh'), 0o755);
  writeFileSync(join(tess, 'updater.sh'), readFileSync(join(root, 'installer', 'updater.sh')));
  writeFileSync(join(agents, 'music.tess.rescue.plist'), 'stale login plist');
  execFileSync('/bin/zsh', [join(tess, 'updater.sh')], { env: { ...env, TESS_TEST: '1' }, encoding: 'utf8' });
  assert.ok(existsSync(join(tess, 'rescue-off')), 'update kept the off marker');
  assert.ok(!existsSync(loadedRescue), 'update did not reload rescue');
  assert.ok(!existsSync(join(agents, 'music.tess.rescue.plist')), 'updater removes stale rescue plist');
  assert.match(readFileSync(join(tess, 'guard.log'), 'utf8'), /rescue line stays off/);

  writeFileSync(join(tess, 'reports-off'), '');
  assert.match(run('status'), /Reports: off/);

  writeFileSync(join(rescue, 'rescue.sh'), '#!/bin/zsh\nexit 1\n');
  chmodSync(join(rescue, 'rescue.sh'), 0o755);
  assert.throws(() => run('rescue', 'on'), /Command failed/);
  assert.ok(existsSync(join(tess, 'rescue-off')), 'failed adoption stays off');
  assert.ok(!existsSync(loadedRescue), 'failed adoption does not start agent');
  writeFileSync(join(rescue, 'rescue.sh'), '#!/bin/zsh\nexit 0\n');
  mkdirSync(join(tess, '.installing'));
  writeFileSync(join(tess, 'updater.sh'), '#!/bin/zsh\necho unexpected-update >&2; exit 99\n');
  out = run('rescue', 'on');
  assert.match(out, /rescue line is on/i);
  assert.match(out, /including one sent while it was off/);
  assert.ok(!existsSync(join(box, 'rescue-disabled')), 'on enables launchd job');
  assert.ok(!existsSync(join(tess, 'rescue-off')), 'off marker removed');
  assert.ok(existsSync(loadedRescue), 'rescue agent loaded despite updater lock');
  execFileSync('/usr/bin/plutil', ['-lint', join(agents, 'music.tess.rescue.plist')]);
  assert.equal(readFileSync(join(rescue, 'tess-rescue-verify'), 'utf8'), 'test rescue verifier\n', 'ordinary update preserves independent rescue verifier');
  assert.match(readFileSync(launchLog, 'utf8'), /bootstrap .*music\.tess\.rescue\.plist/);

  // A line that was already on must not be switched off just because a check while offline could not read the order.
  writeFileSync(join(rescue, 'rescue.sh'), '#!/bin/zsh\nexit 1\n');
  chmodSync(join(rescue, 'rescue.sh'), 0o755);
  assert.throws(() => run('rescue', 'on'), /Command failed/);
  assert.ok(!existsSync(join(tess, 'rescue-off')), 'an offline "rescue on" leaves an already-on line on');
  assert.ok(existsSync(join(agents, 'music.tess.rescue.plist')), 'an offline "rescue on" keeps the login plist');
  assert.ok(existsSync(loadedRescue), 'an offline "rescue on" keeps the agent loaded');
  writeFileSync(join(rescue, 'rescue.sh'), '#!/bin/zsh\nexit 0\n');

  // A current script: status prints the five-action notice once and records that this Mac was told.
  writeFileSync(join(rescue, 'rescue.sh'), '#!/bin/zsh\ngrep -qx "tess-rescue 2" >/dev/null 2>&1 || true\nexit 0\n');
  chmodSync(join(rescue, 'rescue.sh'), 0o755);
  writeFileSync(join(state, 'rescue-notice-pending'), '');
  const noticed = run('status');
  assert.match(noticed, /Rescue notice: Tess's maintainer can remotely run five Tess actions on this Mac, without asking/);
  assert.match(noticed, /It accepts only orders signed by the owner's offline rescue key/);
  assert.match(noticed, /This notice is shown once/);
  assert.ok(!existsSync(join(state, 'rescue-notice-pending')), 'the notice is cleared once shown');
  assert.ok(existsSync(join(state, 'rescue-notice-shown')), 'showing the notice records that this Mac was told');
  assert.doesNotMatch(run('status'), /Rescue notice:/);

  // An older script gets the installer's older-script wording, not the five-action claim.
  rmSync(join(state, 'rescue-notice-shown'));
  writeFileSync(join(rescue, 'rescue.sh'), '#!/bin/zsh\nexit 0\n');
  chmodSync(join(rescue, 'rescue.sh'), 0o755);
  writeFileSync(join(state, 'rescue-notice-pending'), '');
  const olderNotice = run('status');
  assert.match(olderNotice, /Rescue notice: this Mac has an older Tess rescue line: orders signed by the owner's offline rescue key can run any script on this Mac as you, without asking/);
  assert.doesNotMatch(olderNotice, /five Tess actions/);
  assert.ok(existsSync(join(state, 'rescue-notice-shown')), 'the older notice records that this Mac was told');
  assert.doesNotMatch(run('status'), /Rescue notice:/);

  // A notice only belongs to a line that is on and installed. After `rescue off`, or with no verifier, the text would be
  // false, and marking it seen would mean the Mac was never told when the line came back (#116).
  writeFileSync(join(state, 'rescue-notice-pending'), '');
  rmSync(join(state, 'rescue-notice-shown'), { force: true });
  run('rescue', 'off');
  assert.doesNotMatch(run('status'), /Rescue notice:/, 'a line that is off says nothing about a notice');
  assert.ok(existsSync(join(state, 'rescue-notice-pending')), 'the notice keeps waiting while the line is off');
  assert.ok(!existsSync(join(state, 'rescue-notice-shown')), 'a turned-off line is not marked as told');
  rmSync(join(rescue, 'tess-rescue-verify'));
  assert.doesNotMatch(run('status'), /Rescue notice:/, 'a line that is not installed says nothing about a notice');
  assert.ok(existsSync(join(state, 'rescue-notice-pending')), 'the notice keeps waiting with no verifier');
  writeFileSync(join(rescue, 'tess-rescue-verify'), 'test rescue verifier\n');
  chmodSync(join(rescue, 'tess-rescue-verify'), 0o755);
  assert.match(run('rescue', 'on'), /rescue line is on/i);
  const backNotice = run('status');
  assert.match(backNotice, /Rescue notice: this Mac has an older Tess rescue line/, 'the line coming back shows the notice it never used');
  assert.ok(!existsSync(join(state, 'rescue-notice-pending')), 'the notice is used once the line is back');
  assert.ok(existsSync(join(state, 'rescue-notice-shown')));

  // `rescue off` stops an order that had already started; a stale number that is not Tess's is never signalled.
  const started = (pid) => execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' }).trim();
  const writeOrderPid = (pid, when = started(pid)) => writeFileSync(join(rescue, 'order.pid'), `${pid}\n${when}\n`);
  const foreign = spawn('/bin/sh', ['-c', 'sleep 300'], { detached: true, stdio: 'ignore' });
  kids.push(foreign);
  writeOrderPid(foreign.pid);
  const offForeign = run('rescue', 'off');
  assert.ok(alive(foreign.pid), 'a pid that is not one of Tess\'s is not signalled');
  assert.ok(!existsSync(join(rescue, 'order.pid')), 'a stale order number is removed');
  assert.ok(!existsSync(join(rescue, 'order.stop')), 'a pid that is not Tess\'s does not record a stop');
  assert.doesNotMatch(offForeign, /had already started was stopped/);
  assert.match(run('rescue', 'on'), /rescue line is on/i);

  const orderScript = join(tess, 'order-test.sh');
  const childPidFile = join(box, 'order-child.pid');
  // An order runs as a group of its own whose leader's command is the action's own path, as run_bounded starts it with
  // `set -m`. A plain `sh -c` does not stand in for that: the shell replaces itself with the last command, so the path in
  // the group leader's command line disappears. A script inside Tess's folder, with a child of its own, does.
  writeFileSync(orderScript, `#!/bin/sh\nsleep 300 &\necho $! > "${childPidFile}"\nsleep 300\n`);
  chmodSync(orderScript, 0o755);
  const order = spawn('/bin/sh', [orderScript], { detached: true, stdio: 'ignore' });
  kids.push(order);
  for (let i = 0; i < 40 && !existsSync(childPidFile); i++) pause(50);
  const childPid = Number(readFileSync(childPidFile, 'utf8').trim());
  writeOrderPid(order.pid, 'Thu Jan  1 00:00:00 1970');
  const offStale = run('rescue', 'off');
  assert.ok(alive(order.pid), 'a pid whose start time does not match is not signalled');
  assert.ok(alive(childPid), 'a mismatched start time leaves the order\'s child alone');
  assert.doesNotMatch(offStale, /had already started was stopped/);
  assert.ok(!existsSync(join(rescue, 'order.stop')), 'a mismatched start time does not record a stop');
  assert.match(run('rescue', 'on'), /rescue line is on/i);
  writeOrderPid(order.pid);
  assert.match(run('status'), /an order is running now/, 'status says an order is in progress, not just that the job is loaded');
  const offRunning = run('rescue', 'off');
  assert.match(offRunning, /had already started was stopped/, 'off says it stopped the order');
  assert.equal(readFileSync(join(rescue, 'order.stop'), 'utf8').trim(), 'off', 'off records the stop before the signal');
  assert.ok(gone(order.pid), 'the order that had already started is stopped');
  assert.ok(gone(childPid), 'the order stops its own child too');
  assert.ok(!existsSync(join(rescue, 'order.pid')), 'a stopped order leaves no number behind');

  // When rescue.sh has already died, `rescue off` must not spend its 40 s wait on a stop file nobody will read (#116).
  rmSync(childPidFile, { force: true });
  const deadOrder = spawn('/bin/sh', [orderScript], { detached: true, stdio: 'ignore' });
  kids.push(deadOrder);
  for (let i = 0; i < 40 && !existsSync(childPidFile); i++) pause(50);
  const deadChild = Number(readFileSync(childPidFile, 'utf8').trim());
  writeOrderPid(deadOrder.pid);
  const deadStart = Date.now();
  const offDead = run('rescue', 'off');
  const deadTook = (Date.now() - deadStart) / 1000;
  assert.match(offDead, /had already started was stopped/);
  assert.ok(deadTook < 10, `off does not wait 40 s with no rescue.sh running (took ${deadTook.toFixed(1)}s)`);
  assert.ok(gone(deadOrder.pid), 'the order with no rescue.sh watching is stopped');
  assert.ok(gone(deadChild), 'and its child too');
  assert.ok(!existsSync(join(rescue, 'order.pid')));

  // A group can outlive its leader: status must still see the order, and off must stop what is left (#116).
  const lingerChildFile = join(box, 'linger-child.pid');
  const lingerChildScript = join(tess, 'linger-child.sh');
  const lingerLeaderScript = join(tess, 'linger-leader.sh');
  writeFileSync(lingerChildScript, '#!/bin/sh\nsleep 300\n');
  writeFileSync(lingerLeaderScript, `#!/bin/sh\n"${lingerChildScript}" &\necho $! > "${lingerChildFile}"\nsleep 1\n`);
  chmodSync(lingerChildScript, 0o755);
  chmodSync(lingerLeaderScript, 0o755);
  const linger = spawn('/bin/sh', [lingerLeaderScript], { detached: true, stdio: 'ignore' });
  kids.push(linger);
  // Reap the leader, so it is really gone from the process table while the child it started keeps its group.
  linger.on('exit', () => {});
  for (let i = 0; i < 40 && !existsSync(lingerChildFile); i++) pause(50);
  const lingeringPid = Number(readFileSync(lingerChildFile, 'utf8').trim());
  writeOrderPid(linger.pid);
  assert.ok(gone(linger.pid), 'the group leader has exited');
  assert.ok(alive(lingeringPid), 'its child kept running');
  assert.match(run('rescue', 'on'), /rescue line is on/i);
  assert.match(run('status'), /an order is running now/, 'status sees the order its leader left behind');
  const offLinger = run('rescue', 'off');
  assert.match(offLinger, /had already started was stopped/, 'off says it stopped the order the leader left behind');
  assert.ok(gone(lingeringPid), `off stops the child the leader left behind (pid ${lingeringPid} still ran)`);
  assert.ok(!existsSync(join(rescue, 'order.pid')));

  // A record can outlive its whole group, and the number can then name a later group: that group must never be
  // read as the order. A real wraparound cannot be scheduled, so ps is stood in for these readings, with a real
  // child left alive in the group the dead leader started.
  const reuseChildFile = join(box, 'reuse-child.pid');
  const reuseChildScript = join(tess, 'reuse-child.sh');
  const reuseLeaderScript = join(tess, 'reuse-leader.sh');
  writeFileSync(reuseChildScript, '#!/bin/sh\nsleep 300\n');
  writeFileSync(reuseLeaderScript, `#!/bin/sh\n"${reuseChildScript}" &\necho $! > "${reuseChildFile}"\nexit 0\n`);
  chmodSync(reuseChildScript, 0o755);
  chmodSync(reuseLeaderScript, 0o755);
  const reuseLeader = spawn('/bin/sh', [reuseLeaderScript], { detached: true, stdio: 'ignore' });
  kids.push(reuseLeader);
  for (let i = 0; i < 40 && !existsSync(reuseChildFile); i++) pause(50);
  const reuseChild = Number(readFileSync(reuseChildFile, 'utf8').trim());
  assert.ok(gone(reuseLeader.pid), 'the leader whose number the later readings reuse has exited');
  assert.ok(alive(reuseChild), 'its child kept running');
  assert.match(run('rescue', 'on'), /rescue line is on/i);
  const savedLocale = env.LC_ALL;
  env.LC_ALL = 'en_US.UTF-8';
  const fakePs = (stat, startTime, etime) => {
    writeFileSync(join(bin, 'ps'), `#!/bin/sh
case " $* " in
  *"etime="*) printf '%s\\n' '${reuseLeader.pid} S+ ${etime} /bin/sh ${reuseChildScript}'; exit 0 ;;
esac
case " $* " in
  *" -p ${reuseLeader.pid} "*)
    case " $* " in
      *"stat="*) if [ -n "${stat}" ]; then echo "${stat}"; fi ;;
      *"lstart="*) [ "$LC_ALL" = C ] || exit 1; echo "${startTime}" ;;
      *) exec /bin/ps "$@" ;;
    esac
    exit 0 ;;
esac
exec /bin/ps "$@"
`);
    chmodSync(join(bin, 'ps'), 0o755);
  };
  // Gone leader, and the member carrying the number started long after any order could still be running.
  fakePs('', 'Thu Jan  1 00:00:00 2026', '1-03:46:39');
  writeOrderPid(reuseLeader.pid, 'Thu Jan  1 00:00:00 2026');
  assert.doesNotMatch(run('status'), /an order is running now/, 'a member older than the longest order is not read as the order');
  assert.ok(alive(reuseChild), 'and is left alone');
  // A young member cannot make an expired order current again.
  fakePs('', 'Thu Jan  1 00:00:00 2026', '00:10');
  assert.doesNotMatch(run('status'), /an order is running now/, 'an expired order stays expired even with a young member');
  const recentStart = execFileSync('/bin/date', ['-r', String(Math.floor(Date.now() / 1000) - 20), '+%a %b %e %T %Y'], { env: { ...env, LC_ALL: 'C' }, encoding: 'utf8' }).trim();
  writeOrderPid(reuseLeader.pid, recentStart);
  fakePs('', '', '00:45');
  assert.doesNotMatch(run('status'), /an order is running now/, 'a member that predates the order is ignored');
  fakePs('', '', '00:10');
  assert.match(run('status'), /an order is running now/, 'a member inside the order window is recognized with literal path matching');
  // Zombie leader whose recorded start does not match is a number that moved on, not the order.
  fakePs('Z+', 'Thu Jan  1 00:00:00 2026', '00:10');
  writeOrderPid(reuseLeader.pid, 'Fri Jan  2 00:00:00 2026');
  assert.doesNotMatch(run('status'), /an order is running now/, 'a zombie whose start does not match the record is not the order');
  // Zombie leader with the recorded start: the order, as before.
  writeOrderPid(reuseLeader.pid, 'Thu Jan  1 00:00:00 2026');
  assert.match(run('status'), /an order is running now/, 'a zombie leader with the recorded start is the order');
  rmSync(join(bin, 'ps'), { force: true });
  if (savedLocale === undefined) delete env.LC_ALL; else env.LC_ALL = savedLocale;
  try { process.kill(reuseChild, 'SIGKILL'); } catch {}

  writeFileSync(join(tess, 'rescue-off'), '');
  writeFileSync(loadedRescue, '');
  writeFileSync(join(agents, 'music.tess.rescue.plist'), '<plist>music.tess.rescue</plist>\n');
  const stillLoaded = run('status');
  assert.match(stillLoaded, /Rescue: off, but the agent is still loaded; run: tess rescue off/);
  assert.match(stillLoaded, new RegExp(`verifier SHA-256 ${fingerprint}`));
  assert.match(stillLoaded, /Rescue format: older \(a signed order can run any script as you/);
  writeFileSync(join(bin, 'curl'), '#!/bin/sh\nexit 22\n');
  chmodSync(join(bin, 'curl'), 0o755);
  writeFileSync(join(tess, 'doctor.sh'), readFileSync(join(root, 'installer', 'doctor.sh')));
  chmodSync(join(tess, 'doctor.sh'), 0o755);
  const doctorOut = execFileSync('/bin/zsh', [join(tess, 'doctor.sh')], { env, encoding: 'utf8' });
  assert.match(doctorOut, /stopped the rescue line you turned off/);
  assert.ok(!existsSync(loadedRescue), 'doctor unloads a rescue agent that is still running while off');
  assert.ok(!existsSync(join(agents, 'music.tess.rescue.plist')), 'doctor removes the rescue login plist while off');
  assert.ok(existsSync(join(box, 'rescue-disabled')), 'doctor disables the rescue job while off');
  const stopped = run('status');
  assert.match(stopped, /Rescue: off \(verifier SHA-256/);
  assert.doesNotMatch(stopped, /still loaded/);

  rmSync(loadedRescue, { force: true });
  rmSync(join(box, 'rescue-disabled'), { force: true });
  writeFileSync(join(tess, 'rescue-off'), '');
  writeFileSync(join(agents, 'music.tess.rescue.plist'), 'leftover plist\n');
  const unloaded = execFileSync('/bin/zsh', [join(tess, 'doctor.sh')], { env, encoding: 'utf8' });
  assert.match(unloaded, /removed the rescue line's login file/);
  assert.doesNotMatch(unloaded, /stopped the rescue line you turned off/);
  assert.ok(!existsSync(join(agents, 'music.tess.rescue.plist')), 'doctor removes a rescue login plist that is not loaded');
  assert.ok(existsSync(join(box, 'rescue-disabled')), 'doctor disables rescue even when the job is not loaded');

  rmSync(join(rescue, 'tess-rescue-verify'));
  rmSync(join(tess, 'rescue-off'), { force: true });
  const missing = run('status');
  assert.match(missing, /Rescue: not installed/);
  assert.doesNotMatch(missing, /Rescue: on/);
  writeFileSync(join(tess, 'rescue-off'), '');
  const missingOff = run('status');
  assert.match(missingOff, /Rescue: not installed/);
  assert.doesNotMatch(missingOff, /Rescue: off \(/);

  const predicate = readFileSync(join(root, 'installer', 'doctor.sh'), 'utf8').match(/real_launchctl\(\) \{[^}]+\}/);
  assert.ok(predicate, 'doctor defines the sandbox launchctl guard');
  const predict = (path) => execFileSync('/bin/sh', ['-c', `
${predicate[0]}
if ! real_launchctl && launchctl print "gui/1/music.tess.rescue"; then echo CALLED; else echo SKIPPED; fi
`], { env: { ...env, TESS_TEST: '1', PATH: path }, encoding: 'utf8' });
  const probeBin = join(box, 'probe-bin');
  mkdirSync(probeBin);
  writeFileSync(join(probeBin, 'launchctl'), '#!/bin/sh\necho "$@"\nexit 0\n');
  chmodSync(join(probeBin, 'launchctl'), 0o755);
  assert.match(predict(`/bin:${probeBin}`), /SKIPPED/, 'TESS_TEST does not call /bin/launchctl');
  const called = predict(`${probeBin}:/bin`);
  assert.match(called, /print gui\/1\/music.tess.rescue/, 'a fake launchctl is still used in the sandbox');
  assert.match(called, /CALLED/);

  console.log('rescue control tests passed (notice once and only for an on, installed line, offline on keeps an on line, off stops a started order, off does not wait with no rescue.sh, status and off see a group outliving its leader, status says loaded, off/on persistence, status fingerprint, loaded-while-off, sandbox launchctl, reports new-id)');
} finally {
  for (const k of kids ?? []) { try { process.kill(-k.pid, 'SIGKILL'); } catch {} }
  rmSync(box, { recursive: true, force: true });
}
