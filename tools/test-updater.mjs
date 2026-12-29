// Sandbox updater tests: signed part success, blocked/failed Spotify writes, rollback/no-retry, playing deferral,
// and the signed `invite` part (`bin/tess-invite`, used for the macOS App Management permission card).
// Usage: node tools/test-updater.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { isMainThread, Worker, workerData } from 'node:worker_threads';

const root = fileURLToPath(new URL('..', import.meta.url));
import { boxes, installDist, installerEnv, sandbox } from './updater-sandbox.mjs';
const sha = (text) => createHash('sha256').update(text).digest('hex');

const waitFor = (file, what) => {
  const deadline = Date.now() + 15000;
  while (!existsSync(file) && Date.now() < deadline) execFileSync('/bin/sleep', ['0.05']);
  assert.ok(existsSync(file), what);
};

const launchLog = (s) => (existsSync(join(s.box, 'launchctl.log')) ? readFileSync(join(s.box, 'launchctl.log'), 'utf8') : '');

async function locks() {
  for (const loseOwnership of [false, true]) {
    const s = sandbox({ realDoctor: true });
    const pause = join(s.box, 'curl-pause');
    const lock = join(s.tess, '.installing');
    const child = spawn('/bin/zsh', [join(s.tess, 'updater.sh')], {
      env: { ...s.env, TESS_CURL_PAUSE: pause }, stdio: 'ignore',
    });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    try {
      const deadline = Date.now() + 10000;
      while (!existsSync(pause + '.entered') && Date.now() < deadline) {
        execFileSync('/bin/sleep', ['0.05']);
      }
      assert.ok(existsSync(pause + '.entered'), 'first updater holds the lock during download');
      if (loseOwnership) {
        writeFileSync(lock, 'installer');
      } else {
        const owner = readFileSync(lock, 'utf8');
        const old = new Date(Date.now() - 60 * 60 * 1000);
        utimesSync(lock, old, old);
        execFileSync('/bin/zsh', [join(s.tess, 'doctor.sh'), '--validate'], { env: s.env });
        assert.ok(existsSync(lock), 'doctor does not remove a live but aged lock');
        const before = readFileSync(join(s.box, 'curl.log'), 'utf8');
        s.run();
        s.run();
        assert.equal(readFileSync(join(s.box, 'curl.log'), 'utf8'), before, 'neither the second nor third updater starts downloading');
        assert.equal(readFileSync(lock, 'utf8'), owner, 'the first updater keeps ownership after sleep');
        assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), 'old installed installer\n');
      }
    } finally {
      writeFileSync(pause + '.release', '');
      await exited;
    }
    if (loseOwnership) {
      assert.equal(readFileSync(lock, 'utf8'), 'installer', 'a run that lost ownership cannot delete the next owner’s marker');
      assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), 'old installed installer\n', 'lost ownership stops before installation');
    } else {
      assert.ok(!existsSync(lock), 'the owner releases the marker when it finishes');
      assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), s.asset);
    }
  }
  // --- one lock rule for installing, updating and removing (#229) ---
  {
    // An install beside a running update: it must refuse, download nothing and leave the update's lock alone.
    const s = sandbox({ realDoctor: true });
    const dist = installDist(s);
    const pause = join(s.box, 'update-pause');
    const lock = join(s.tess, '.installing');
    const updater = spawn('/bin/zsh', [join(s.tess, 'updater.sh')], { env: { ...s.env, TESS_CURL_PAUSE: pause }, stdio: 'ignore' });
    const exited = new Promise((resolve) => updater.once('exit', resolve));
    try {
      waitFor(pause + '.entered', 'the update is in its download');
      const owner = readFileSync(lock, 'utf8');
      const curlBefore = readFileSync(join(s.box, 'curl.log'), 'utf8');
      const launchBefore = launchLog(s);
      const refused = spawnSync('/bin/sh', [join(s.box, 'install.sh')], {
        env: installerEnv(s, dist, { TESS_WAIT: '0' }), encoding: 'utf8', timeout: 30000,
      });
      assert.notEqual(refused.status, 0, 'the install line refuses while an update holds the lock: ' + refused.stdout + refused.stderr);
      assert.match(refused.stdout, /already (installing|updating)/i, 'it says what is running');
      assert.equal(readFileSync(lock, 'utf8'), owner, 'the install never takes over the update\'s lock');
      assert.equal(readFileSync(join(s.box, 'curl.log'), 'utf8'), curlBefore, 'the refused install downloads nothing');
      assert.equal(launchLog(s), launchBefore, 'the refused install changes no launch job');
    } finally {
      writeFileSync(pause + '.release', '');
      await exited;
    }
    assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), s.asset, 'the update the install waited for still finishes');
    assert.ok(!existsSync(lock), 'and leaves no lock behind');
  }
  {
    // An update beside a running install: it must find the lock held and leave.
    const s = sandbox({ realDoctor: true });
    const dist = installDist(s);
    const pause = join(s.box, 'install-pause');
    const lock = join(s.tess, '.installing');
    const installer = spawn('/bin/sh', [join(s.box, 'install.sh')], {
      env: installerEnv(s, dist, { TESS_LIST_PAUSE: pause, TZ: 'HST10', LC_ALL: 'en_US.UTF-8' }), stdio: 'ignore',
    });
    const exited = new Promise((resolve) => installer.once('exit', resolve));
    try {
      waitFor(pause + '.entered', 'the install is in its download');
      assert.match(readFileSync(lock, 'utf8'), /^installer:/, 'the install holds the lock before it downloads');
      const curlBefore = readFileSync(join(s.box, 'curl.log'), 'utf8');
      s.run({ TZ: 'UTC0', LC_ALL: 'C' });
      assert.equal(readFileSync(join(s.box, 'curl.log'), 'utf8'), curlBefore, 'no update starts while the install runs');
    } finally {
      writeFileSync(pause + '.release', '');
      await exited;
    }
    s.run();
    assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), s.asset, 'the update runs once the install has finished');
  }
  {
    // An update killed half way leaves its marker behind; the next update must still work.
    const s = sandbox();
    const pause = join(s.box, 'killed-pause');
    const lock = join(s.tess, '.installing');
    const updater = spawn('/bin/zsh', [join(s.tess, 'updater.sh')], { env: { ...s.env, TESS_CURL_PAUSE: pause }, stdio: 'ignore' });
    const exited = new Promise((resolve) => updater.once('exit', resolve));
    try {
      waitFor(pause + '.entered', 'the update is in its download');
      updater.kill('SIGKILL');
      await exited;
      assert.ok(existsSync(lock), 'a killed update leaves its marker behind');
    } finally {
      writeFileSync(pause + '.release', '');
      await exited;
    }
    // The download it started can still hold the lock's descriptor for a moment.
    let free = false;
    for (let i = 0; i < 200 && !free; i++) {
      free = spawnSync('/usr/bin/lockf', ['-k', '-t', '0', lock + '.guard', '/usr/bin/true']).status === 0;
      if (!free) execFileSync('/bin/sleep', ['0.05']);
    }
    assert.ok(free, 'the kernel releases the update lock when the last process holding it exits');
    s.run();
    assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), s.asset, 'the next update works after a killed one');
    assert.ok(!existsSync(lock), 'and its owner clears the marker');
  }
  {
    // An install killed half way must not keep the next update waiting.
    const s = sandbox({ realDoctor: true });
    const dist = installDist(s);
    const pause = join(s.box, 'install-pause');
    const lock = join(s.tess, '.installing');
    const installer = spawn('/bin/sh', [join(s.box, 'install.sh')], {
      env: installerEnv(s, dist, { TESS_LIST_PAUSE: pause }), stdio: 'ignore',
    });
    const exited = new Promise((resolve) => installer.once('exit', resolve));
    try {
      waitFor(pause + '.entered', 'the install is in its download');
      assert.match(readFileSync(lock, 'utf8'), /^installer:/, 'the install holds the lock');
      installer.kill('SIGKILL');
      await exited;
      assert.ok(existsSync(lock), 'a killed install leaves its marker behind');
    } finally {
      writeFileSync(pause + '.release', '');
      await exited;
    }
    s.run();
    assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), s.asset, 'a killed install does not block the next update');
  }
  {
    // A running update gets a fair time to finish: the install waits for it instead of turning the person away, and
    // stops the helpers so nothing new starts while it works.
    const s = sandbox({ stock: true, realDoctor: true });
    const dist = installDist(s);
    const pause = join(s.box, 'fair-pause');
    // the update has already tried this Spotify version, so it leaves Spotify alone and the install that follows has
    // a stock Spotify to work on
    writeFileSync(join(s.state, '.reapply-tried-prefs-1.3.9.2055'), '');
    const updater = spawn('/bin/zsh', [join(s.tess, 'updater.sh')], { env: { ...s.env, TESS_CURL_PAUSE: pause }, stdio: 'ignore' });
    const exited = new Promise((resolve) => updater.once('exit', resolve));
    waitFor(pause + '.entered', 'the update is in its download');
    const installLog = join(s.box, 'install.log');
    const out = openSync(installLog, 'w');
    const installer = spawn('/bin/sh', [join(s.box, 'install.sh')], {
      env: installerEnv(s, dist, { TESS_WAIT: '30' }), stdio: ['ignore', out, out],
    });
    const installed = new Promise((resolve) => installer.once('exit', resolve));
    execFileSync('/bin/sleep', ['1']);
    writeFileSync(pause + '.release', '');
    await exited;
    closeSync(out);
    assert.equal(await installed, 0, 'the install goes ahead once the update has finished: ' + readFileSync(installLog, 'utf8'));
    assert.match(launchLog(s), /bootout \S*music\.tess\.guard/, 'the install stops the update helper');
    assert.match(launchLog(s), /bootout \S*music\.tess\.wake/, 'and the wake check');
    assert.ok(!existsSync(join(s.tess, '.installing')), 'no lock is left behind');
  }
  {
    // An install that fails after it stopped the helpers leaves the Mac as it found it: they run again, and no lock
    // of its own is left behind.
    const s = sandbox({ realDoctor: true });
    const dist = installDist(s);
    const r = spawnSync('/bin/sh', [join(s.box, 'install.sh')], {
      env: installerEnv(s, dist, { TESS_WAIT: '1' }), encoding: 'utf8', timeout: 120000,
    });
    assert.notEqual(r.status, 0, 'this install fails: ' + r.stdout + r.stderr);
    assert.ok(existsSync(join(s.loaded, 'music.tess.guard')), 'the update helper runs again');
    assert.ok(existsSync(join(s.loaded, 'music.tess.wake')), 'and the wake check');
    assert.ok(!existsSync(join(s.tess, '.installing')), 'and no lock is left behind');
  }
  {
    // …and when the update never finishes, the install stops with a clear message and changes nothing.
    const s = sandbox({ realDoctor: true });
    const dist = installDist(s);
    const pause = join(s.box, 'stuck-pause');
    const lock = join(s.tess, '.installing');
    const updater = spawn('/bin/zsh', [join(s.tess, 'updater.sh')], { env: { ...s.env, TESS_CURL_PAUSE: pause }, stdio: 'ignore' });
    const exited = new Promise((resolve) => updater.once('exit', resolve));
    try {
      waitFor(pause + '.entered', 'the update is in its download');
      const owner = readFileSync(lock, 'utf8');
      const curlBefore = readFileSync(join(s.box, 'curl.log'), 'utf8');
      const launchBefore = launchLog(s);
      const refused = spawnSync('/bin/sh', [join(s.box, 'install.sh')], {
        env: installerEnv(s, dist, { TESS_WAIT: '1' }), encoding: 'utf8', timeout: 60000,
      });
      assert.notEqual(refused.status, 0, 'the install refuses while an update is still running: ' + refused.stdout + refused.stderr);
      assert.match(refused.stdout, /already updating/i, 'it says what is running');
      assert.equal(readFileSync(lock, 'utf8'), owner, 'the update keeps its lock');
      assert.equal(readFileSync(join(s.box, 'curl.log'), 'utf8'), curlBefore, 'the refused install downloads nothing');
      assert.equal(launchLog(s), launchBefore, 'and changes no launch job');
    } finally {
      writeFileSync(pause + '.release', '');
      await exited;
    }
  }
  {
    // An updater started by hand through a relative path is noticed: it keeps the marker and the kernel lock.
    const s = sandbox({ realDoctor: true });
    const dist = installDist(s);
    const pause = join(s.box, 'relative-pause');
    const lock = join(s.tess, '.installing');
    const updater = spawn('/bin/zsh', ['updater.sh'], { cwd: s.tess, env: { ...s.env, TESS_CURL_PAUSE: pause }, stdio: 'ignore' });
    const exited = new Promise((resolve) => updater.once('exit', resolve));
    try {
      waitFor(pause + '.entered', 'the hand-started update is in its download');
      const owner = readFileSync(lock, 'utf8');
      const refused = spawnSync('/bin/sh', [join(s.box, 'install.sh')], {
        env: installerEnv(s, dist, { TESS_WAIT: '0' }), encoding: 'utf8', timeout: 60000,
      });
      assert.notEqual(refused.status, 0, 'the install refuses beside a hand-started update: ' + refused.stdout + refused.stderr);
      assert.equal(readFileSync(lock, 'utf8'), owner, 'the update keeps its lock');
    } finally {
      writeFileSync(pause + '.release', '');
      await exited;
    }
  }
  // Markers that older versions leave. An empty one names nobody, so it must not block; a three-field one is judged
  // by the process it names, so a live one is not taken over and a dead one does not wedge the install.
  for (const [what, line] of [
    ['an empty marker from an older Tess', ''],
    ['a dead three-field owner', 'updater:999999:abc123\n'],
  ]) {
    const s = sandbox({ stock: true, realDoctor: true });
    const dist = installDist(s);
    writeFileSync(join(s.tess, '.installing'), line);
    const r = spawnSync('/bin/sh', [join(s.box, 'install.sh')], {
      env: installerEnv(s, dist, { TESS_WAIT: '1' }), encoding: 'utf8', timeout: 120000,
    });
    assert.equal(r.status, 0, what + ' does not block the install: ' + r.stdout + r.stderr);
    assert.ok(!existsSync(join(s.tess, '.installing')), what + ' leaves no lock behind');
  }
  {
    const s = sandbox({ realDoctor: true });
    const dist = installDist(s);
    const lock = join(s.tess, '.installing');
    const owner = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
    try {
      const line = 'updater:' + owner.pid + ':abc123\n';
      writeFileSync(lock, line);
      const refused = spawnSync('/bin/sh', [join(s.box, 'install.sh')], {
        env: installerEnv(s, dist, { TESS_WAIT: '0' }), encoding: 'utf8', timeout: 60000,
      });
      assert.notEqual(refused.status, 0, 'a live three-field owner is not taken over: ' + refused.stdout + refused.stderr);
      assert.equal(readFileSync(lock, 'utf8'), line, 'its marker is left alone');
    } finally { owner.kill('SIGKILL'); }
  }
  {
    // The same rule for an update: an older update that is still alive is not taken over, a dead one does not wedge it.
    const s = sandbox();
    const lock = join(s.tess, '.installing');
    const owner = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
    try {
      const line = 'updater:' + owner.pid + ':abc123\n';
      writeFileSync(lock, line);
      s.run();
      assert.equal(existsSync(lock) ? readFileSync(lock, 'utf8') : '', line, 'an older update that is still alive is not taken over');
    } finally { owner.kill('SIGKILL'); }
    writeFileSync(lock, 'updater:999999:abc123\n');
    s.run();
    assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), s.asset, 'a dead older update does not wedge this one');
    assert.ok(!existsSync(lock), 'and its own marker is cleared');
  }
  {
    // Two installs at the same moment: the marker is taken in one step, so only one of them can own it.
    const s = sandbox({ stock: true, realDoctor: true });
    const dist = installDist(s);
    const a = join(s.box, 'pause-a'), b = join(s.box, 'pause-b');
    const first = spawn('/bin/sh', [join(s.box, 'install.sh')], { env: installerEnv(s, dist, { TESS_LIST_PAUSE: a, TESS_WAIT: '3' }), stdio: 'ignore' });
    const second = spawn('/bin/sh', [join(s.box, 'install.sh')], { env: installerEnv(s, dist, { TESS_LIST_PAUSE: b, TESS_WAIT: '3' }), stdio: 'ignore' });
    const codes = Promise.all([new Promise((r) => first.once('exit', r)), new Promise((r) => second.once('exit', r))]);
    const deadline = Date.now() + 15000;
    while (!existsSync(a + '.entered') && !existsSync(b + '.entered') && Date.now() < deadline) execFileSync('/bin/sleep', ['0.05']);
    assert.ok(existsSync(a + '.entered') || existsSync(b + '.entered'), 'one install reaches its download');
    execFileSync('/bin/sleep', ['4']);
    const entered = [a, b].filter((p) => existsSync(p + '.entered'));
    assert.equal(entered.length, 1, 'only one install owns the marker');
    writeFileSync(entered[0] + '.release', '');
    const [ca, cb] = await codes;
    assert.equal([ca, cb].filter((c) => c === 0).length, 1, 'exactly one install finishes');
    assert.ok(!existsSync(join(s.tess, '.installing')), 'and the owner takes its marker with it');
  }
  {
    // tess repair, the rescue line's repair order and its update order all finish: none of them may wait on the shell
    // that started it, whose own command line names the script it started.
    const verifyOf = (s) => join(s.tess, 'bin', 'patcher', 'tess-verify');
    const installerIn = (s) => {
      const installer = join(s.tess, 'installer.sh');
      writeFileSync(installer, readFileSync(join(root, 'installer', 'tess-install.sh')));
      return installer;
    };
    // the rescue line runs an order as a background job of a shell whose own arguments name the script
    const order = (s, dist, cmd) => spawnSync('/bin/sh', ['-c', 'set -m; "$@" >> "$0" 2>&1 < /dev/null & pid=$!; while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done; wait "$pid"; exit $?', join(s.box, 'order.log'), ...cmd], {
      env: installerEnv(s, dist, { TESS_WAIT: '1' }), encoding: 'utf8', timeout: 180000,
    });
    {
      const s = sandbox({ stock: true, realDoctor: true });
      const dist = installDist(s);
      const repair = order(s, dist, ['/usr/bin/env', 'TESS_CHANNEL=stable', 'TESS_VERIFY=' + verifyOf(s), '/bin/sh', installerIn(s)]);
      assert.equal(repair.status, 0, "the rescue line's repair order finishes: " + repair.stdout + repair.stderr + readFileSync(join(s.box, 'order.log'), 'utf8'));
    }
    {
      const s = sandbox({ stock: true, realDoctor: true });
      const dist = installDist(s);
      const tess = spawnSync('/bin/sh', ['-c', 'exec /usr/bin/env TESS_CHANNEL=stable TESS_VERIFY="$1" /bin/sh "$2"', '_', verifyOf(s), installerIn(s)], {
        env: installerEnv(s, dist, { TESS_WAIT: '1' }), encoding: 'utf8', timeout: 180000,
      });
      assert.equal(tess.status, 0, 'tess repair finishes: ' + tess.stdout + tess.stderr);
    }
    {
      const s = sandbox({ realDoctor: true });
      const dist = installDist(s);
      const update = order(s, dist, ['/usr/bin/env', 'TESS_FORCE=1', '/bin/zsh', join(s.tess, 'updater.sh')]);
      assert.equal(update.status, 0, "the rescue line's update order finishes: " + update.stdout + update.stderr + readFileSync(join(s.box, 'order.log'), 'utf8'));
    }
  }
  {
    // A stop order must not leave the marker behind, and must never remove another run's.
    const s = sandbox({ realDoctor: true });
    const pause = join(s.box, 'term-pause');
    const lock = join(s.tess, '.installing');
    const updater = spawn('/bin/zsh', [join(s.tess, 'updater.sh')], { env: { ...s.env, TESS_CURL_PAUSE: pause }, stdio: 'ignore', detached: true });
    const exited = new Promise((resolve) => updater.once('exit', resolve));
    waitFor(pause + '.entered', 'the update is in its download');
    assert.match(readFileSync(lock, 'utf8'), /^updater:/, 'the update holds the marker');
    process.kill(-updater.pid, 'SIGTERM');
    await exited;
    assert.ok(!existsSync(lock), 'a stopped update takes its own marker with it');
  }
  {
    const s = sandbox({ realDoctor: true });
    const pause = join(s.box, 'term-pause');
    const lock = join(s.tess, '.installing');
    const updater = spawn('/bin/zsh', [join(s.tess, 'updater.sh')], { env: { ...s.env, TESS_CURL_PAUSE: pause }, stdio: 'ignore', detached: true });
    const exited = new Promise((resolve) => updater.once('exit', resolve));
    waitFor(pause + '.entered', 'the update is in its download');
    const foreign = 'installer:4242:ThuJan101:00:002026:abc123\n';
    writeFileSync(lock, foreign);
    process.kill(-updater.pid, 'SIGTERM');
    await exited;
    assert.equal(readFileSync(lock, 'utf8'), foreign, "a stopped update never removes another run's marker");
  }
  {
    // …and a folder swap is never cut off, even when the whole process group is told to stop.
    const s = sandbox({ stock: true });
    const pause = join(s.box, 'swap-pause');
    const updater = spawn('/bin/zsh', [join(s.tess, 'updater.sh')], {
      env: { ...s.env, TESS_APPLY_FAIL: '1', TESS_SWAP_PAUSE: pause }, stdio: 'ignore', detached: true,
    });
    const exited = new Promise((resolve) => updater.once('exit', resolve));
    waitFor(pause + '.entered', 'the rollback swap has started');
    process.kill(-updater.pid, 'SIGTERM');
    execFileSync('/bin/sleep', ['0.5']);
    assert.ok(!existsSync(pause + '.done'), 'the swap is still held when the stop order arrives');
    writeFileSync(pause + '.release', '');
    await exited;
    assert.ok(existsSync(pause + '.done'), 'the swap finished although the update was told to stop');
    assert.ok(!existsSync(join(s.tess, '.installing')), 'and the stopped update left no marker behind');
  }
}

function updates() {
  {
    const s = sandbox({ realDoctor: true });
    s.run();
    const doctor = (mode) => execFileSync('/bin/zsh', [join(s.tess, 'doctor.sh'), mode], { env: s.env, encoding: 'utf8' });
    const report = () => { doctor('--heartbeat'); return JSON.parse(readFileSync(join(s.tess, 'last-report.json'), 'utf8')); };
    doctor('--validate');
    assert.match(report().status, /spotify=tess/, 'healthy Spotify is reported as running Tess');
    for (const css of ['user.css', 'colors.css']) {
      const file = join(s.apps, 'xpui', css);
      rmSync(file);
      assert.doesNotMatch(report().status, /spotify=tess/, 'missing ' + css + ' is reported');
      assert.throws(() => doctor('--validate'), 'missing ' + css + ' is a problem');
      writeFileSync(file, 'css');
    }
    writeFileSync(join(s.apps, 'xpui.spa'), 'new stock Spotify');
    assert.match(report().status, /spotify=mixed/, 'mixed files are reported');
    assert.throws(() => doctor('--validate'), 'mixed files are a problem');
    s.run();
    assert.ok(!existsSync(join(s.apps, 'xpui.spa')), 'updater repairs the mixed state');
    doctor('--validate');

    rmSync(s.spotify, { recursive: true });
    writeFileSync(join(s.tess, 'updater.env'), "SPOTIFY=''\n");
    rmSync(join(s.box, 'patcher.log'), { force: true });
    assert.match(report().status, /spotify=missing/);
    assert.ok(!existsSync(join(s.box, 'patcher.log')), 'doctor does not change the patcher config without Spotify');
  }
  {
    const s = sandbox({ stock: true, firstOpen: true });
    s.run();
    assert.ok(existsSync(join(s.apps, 'xpui.spa')), 'Spotify stays stock until first open');
    assert.ok(!existsSync(join(s.state, '.reapply-tried-prefs-1.3.9.2055')), 'first open does not consume the retry');
    assert.ok(!existsSync(join(s.box, 'patcher.log')), 'patcher is not called before prefs exists');
    assert.doesNotMatch(readFileSync(join(s.tess, 'guard.log'), 'utf8'), /couldn't apply yet/);
    writeFileSync(s.prefs, '');
    s.run();
    assert.ok(existsSync(join(s.apps, 'xpui', 'index.html')), 'Tess applies once Spotify creates prefs');
  }
  {
    const s = sandbox({ stock: true });
    const support = dirname(s.prefs);
    const drive = join(s.box, 'disconnected-drive');
    rmSync(support, { recursive: true });
    symlinkSync(drive, support);
    s.run();
    assert.ok(!existsSync(join(s.state, '.reapply-tried-prefs-1.3.9.2055')), 'unplugged storage does not consume the retry');
    assert.match(readFileSync(join(s.tess, 'guard.log'), 'utf8'), /reconnect its storage/);
    mkdirSync(drive);
    writeFileSync(join(drive, 'prefs'), '');
    s.run();
    assert.ok(existsSync(join(s.apps, 'xpui', 'index.html')), 'Tess applies after the drive returns');
  }
  {
    const s = sandbox({ stock: true, realDoctor: true, firstOpen: true });
    const doctor = () => execFileSync('/bin/zsh', [join(s.tess, 'doctor.sh'), 'check'], {
      env: s.env, encoding: 'utf8',
    });
    assert.match(doctor(), /open Spotify once/i, 'doctor says what a new Spotify needs');
    const support = dirname(s.prefs);
    rmSync(support, { recursive: true });
    symlinkSync(join(s.box, 'unplugged'), support);
    const report = doctor();
    assert.match(report, /reconnect.*storage/i, 'doctor identifies unavailable linked storage');
    assert.doesNotMatch(report, /within 5 minutes/);
  }
  {
    // #254: a mixed Spotify is put right by the updater, but only when it may try again and macOS lets the patcher
    // write. `tess doctor` clears the marker for this version and names App Management when it is in the way, exactly
    // as it does for a stock Spotify; the doctor's own runs from the updater leave the marker alone.
    const s = sandbox({ realDoctor: true });
    writeFileSync(join(s.apps, 'xpui.spa'), 'new stock Spotify');
    const doctor = (mode, extra = {}) => execFileSync('/bin/zsh', [join(s.tess, 'doctor.sh'), mode], {
      env: { ...s.env, ...extra }, encoding: 'utf8',
    });
    const marker = join(s.state, '.reapply-tried-1.3.9.2055');
    const currentMarker = join(s.state, '.reapply-tried-prefs-1.3.9.2055');
    writeFileSync(currentMarker, '');
    writeFileSync(marker, '');
    doctor('--heartbeat');
    assert.ok(existsSync(currentMarker), 'automatic checks keep the current marker');
    assert.ok(existsSync(marker), 'the doctor run the updater makes does not give a mixed Spotify a new attempt');
    doctor('check');
    assert.ok(!existsSync(marker), 'tess doctor lets a mixed Spotify try again');
    assert.ok(!existsSync(currentMarker), 'doctor also clears the marker the updater reads now');
    assert.match(doctor('check', { TESS_CAN_WRITE: '3' }), /macOS is blocking tess-patcher/, 'App Management is named for a mixed Spotify');
  }
  {
    const s = sandbox({ stock: true });
    writeFileSync(join(s.state, '.reapply-tried-1.3.9.2055'), '');
    s.run({ TESS_APPLY_FAIL: '1' });
    const patcherLog = join(s.box, 'patcher.log');
    assert.equal(readFileSync(patcherLog, 'utf8'), 'apply\n', 'old failed attempt gets one new attempt');
    s.run({ TESS_APPLY_FAIL: '1' });
    assert.equal(readFileSync(patcherLog, 'utf8'), 'apply\n', 'a genuine failure does not retry again');
  }
  const doctorCalls = (s) => {
    const file = join(s.box, 'doctor.log');
    return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
  };
  {
    const s = sandbox({ realDoctor: true });
    s.run();
    assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), s.asset, 'signed part installed');
    assert.equal(readFileSync(join(s.tess, 'installer.last-good'), 'utf8'), 'old installed installer\n');
    assert.equal(readFileSync(join(s.state, 'installer'), 'utf8').trim(), s.assetSha);
    assert.match(readFileSync(join(s.tess, 'guard.log'), 'utf8'), /installer: updated/);
    const guard = readFileSync(join(s.tess, 'LaunchAgents', 'music.tess.guard.plist'), 'utf8');
    assert.match(guard, /<integer>1800<\/integer>/);
    assert.match(guard, /<key>WatchPaths<\/key>/);
  }

  {
    // A Tess folder whose name carries & and < still has to produce launchd files macOS can read (SEC-19).
    const s = sandbox({ tessName: 'Tom & Jerry <Tess>' });
    s.run();
    for (const name of ['music.tess.guard.plist', 'music.tess.wake.plist']) {
      const pl = join(s.tess, 'LaunchAgents', name);
      assert.ok(existsSync(pl), `${name} was written for a folder name with & and <`);
      const xml = readFileSync(pl, 'utf8');
      assert.match(xml, /&amp;/, `${name} escapes &`);
      assert.match(xml, /&lt;/, `${name} escapes <`);
      execFileSync('/usr/bin/plutil', ['-lint', pl]);
    }
    // The same escaping for an AppleScript string, which would otherwise end the notification early.
    const asEsc = readFileSync(join(root, 'installer', 'updater.sh'), 'utf8').match(/^as_esc\(\) \{.*\}$/m);
    assert.ok(asEsc, 'updater defines as_esc');
    assert.equal(execFileSync('/bin/sh', ['-c', `${asEsc[0]}\nas_esc 'Spotify 1.3.9 "beta" \\ ok'`], { encoding: 'utf8' }),
      'Spotify 1.3.9 \\"beta\\" \\\\ ok');
  }

  {
    const s = sandbox({ fresh: true });
    rmSync(join(s.tess, 'installer.sh'));
    s.run();
    assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), s.asset, 'fresh state installs part');
    assert.ok(existsSync(join(s.tess, 'LaunchAgents', 'music.tess.wake.plist')), 'fresh state installs wake agent');
  }

  {
    const s = sandbox();
    writeFileSync(join(s.tess, 'doctor.sh'), '#!/bin/zsh\nexit 1\n');
    s.run();
    assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), s.asset, 'pre-existing health failure does not ban good part');
    assert.ok(!existsSync(join(s.state, `bad-installer-${s.assetSha}`)));
  }

  {
    const s = sandbox();
    const command = readFileSync(join(root, 'installer', 'tess-command.sh'), 'utf8');
    writeFileSync(join(s.tess, 'uninstall.sh'), '#!/bin/sh\nexit 0\n');
    writeFileSync(join(s.fixtures, 'installer.sh'), command);
    writeFileSync(join(s.fixtures, 'components.txt'), `command ${sha(command)} test://installer source\n`);
    s.run();
    assert.equal(readFileSync(join(s.tess, 'tess'), 'utf8'), command, 'existing Mac receives signed command');
    assert.match(execFileSync('/bin/sh', [join(s.tess, 'tess'), 'status'], { env: s.env, encoding: 'utf8' }), /Wake check:/);
  }

  {
    // installer, uninstall and the command can arrive together. If the installer download fails, the command
    // must stay uninstalled and unrecorded, or the Mac keeps a tess whose installer.sh is missing until a later
    // parts list happens to change the command's sha.
    const s = sandbox();
    rmSync(join(s.tess, 'installer.sh'));
    const command = '#!/bin/sh\necho tess-command\n';
    const installer = '#!/bin/sh\necho new installer\n';
    const uninstall = '#!/bin/sh\necho new uninstall\n';
    writeFileSync(join(s.fixtures, 'command.sh'), command);
    writeFileSync(join(s.fixtures, 'new-installer.sh'), installer);
    writeFileSync(join(s.fixtures, 'uninstall.sh'), uninstall);
    writeFileSync(join(s.fixtures, 'components.txt'), [
      `installer ${sha(installer)} test://new-installer source`,
      `uninstall ${sha(uninstall)} test://uninstall source`,
      `command ${sha(command)} test://command source`,
      '',
    ].join('\n'));
    writeFileSync(join(s.box, 'fake-bin', 'curl'), `#!/bin/sh
echo "$@" >> "$TESS_CURL_LOG"
out=""; url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out=$2; shift 2 ;;
    *://*) url=$1; shift ;;
    *) shift ;;
  esac
done
case "$url" in
  *components.txt*) cp "$TESS_COMPONENTS" "$out" ;;
  *components.sig*) cp "$TESS_SIGNATURE" "$out" ;;
  test://new-installer) [ -f "$TESS_INSTALLER_FAIL" ] && exit 22; cp "$TESS_INSTALLER_ASSET" "$out" ;;
  test://uninstall) cp "$TESS_UNINSTALL_ASSET" "$out" ;;
  test://command) cp "$TESS_COMMAND_ASSET" "$out" ;;
  *) exit 22 ;;
esac
`);
    chmodSync(join(s.box, 'fake-bin', 'curl'), 0o755);
    const fail = join(s.box, 'installer-fail');
    writeFileSync(fail, '');
    const extra = {
      TESS_INSTALLER_FAIL: fail,
      TESS_INSTALLER_ASSET: join(s.fixtures, 'new-installer.sh'),
      TESS_UNINSTALL_ASSET: join(s.fixtures, 'uninstall.sh'),
      TESS_COMMAND_ASSET: join(s.fixtures, 'command.sh'),
    };
    s.run(extra);
    assert.ok(!existsSync(join(s.tess, 'installer.sh')), 'a failed installer download leaves the script missing');
    assert.equal(readFileSync(join(s.tess, 'uninstall.sh'), 'utf8'), uninstall, 'the uninstall part in the same update still installs');
    assert.ok(!existsSync(join(s.tess, 'tess')), 'the command is held back while installer.sh is missing');
    assert.ok(!existsSync(join(s.state, 'command')), 'the held-back command sha is not recorded');
    assert.match(readFileSync(join(s.tess, 'guard.log'), 'utf8'), /command: waiting for installer\/uninstall parts/);
    rmSync(fail);
    s.run(extra);
    assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), installer, 'the next run installs the installer');
    assert.equal(readFileSync(join(s.tess, 'tess'), 'utf8'), command, 'the next run installs the command once both scripts exist');
    assert.equal(readFileSync(join(s.state, 'command'), 'utf8').trim(), sha(command), 'the command sha is recorded only once it is installed');
  }

  {
    const s = sandbox({ stock: true });
    s.run({ TESS_CAN_WRITE: '3' });
    assert.equal(readFileSync(join(s.apps, 'xpui.spa'), 'utf8'), 'stock Spotify interface\n', 'blocked write leaves Spotify stock');
    assert.ok(!existsSync(join(s.box, 'patcher.log')), 'blocked write never applies');
    assert.match(readFileSync(join(s.state, 'permission'), 'utf8'), /^used=1$/m, 'the request is recorded, with one prompt counted');
    assert.ok(doctorCalls(s).includes('--auto'), 'a blocked Spotify write still asks the doctor to repair Spotify');
  }

  {
    const s = sandbox({ stock: true });
    s.run({ TESS_APPLY_FAIL: '1' });
    assert.equal(readFileSync(join(s.apps, 'xpui.spa'), 'utf8'), 'stock Spotify interface\n', 'failed apply restores complete stock Apps');
    assert.ok(!existsSync(join(s.apps, 'xpui')), 'partial Apps removed');
  }

  {
    const s = sandbox();
    const newDoctor = '#!/bin/zsh\nexit 1\n';
    const installer = '#!/bin/sh\necho new installer\n';
    writeFileSync(join(s.fixtures, 'doctor.sh'), newDoctor);
    writeFileSync(join(s.fixtures, 'installer.sh'), installer);
    writeFileSync(join(s.fixtures, 'components.txt'), `doctor ${sha(newDoctor)} test://doctor source\ninstaller ${sha(installer)} test://installer source\n`);
    writeFileSync(join(s.tess, 'doctor.sh'), '#!/bin/zsh\nexit 0\n');
    s.run({ TESS_DOCTOR_ASSET: join(s.fixtures, 'doctor.sh') });
    assert.equal(readFileSync(join(s.tess, 'doctor.sh'), 'utf8'), newDoctor, 'a stricter doctor is not rolled back against the previous doctor');
    assert.ok(!existsSync(join(s.state, `bad-doctor-${sha(newDoctor)}`)), 'a stricter doctor is not banned');
    assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), installer, 'later parts use the new doctor as the baseline');
    assert.ok(!existsSync(join(s.state, `bad-installer-${sha(installer)}`)), 'a pre-existing doctor failure does not ban the next part');
  }

  {
    const s = sandbox();
    const src = join(s.tess, 'bin', 'patcher', 'rescue');
    mkdirSync(src);
    writeFileSync(join(src, 'tess-rescue-verify'), '#!/bin/sh\nexit 0\n');
    writeFileSync(join(src, 'rescue.sh'), '#!/bin/zsh\nexit 0\n');
    chmodSync(join(src, 'tess-rescue-verify'), 0o755);
    chmodSync(join(src, 'rescue.sh'), 0o755);
    s.run();
    assert.ok(!existsSync(join(s.tess, 'rescue', 'rescue.sh')), 'updater does not add a rescue line the notice never described');
    writeFileSync(join(s.state, 'rescue-notice-shown'), '');
    s.run();
    assert.equal(readFileSync(join(s.tess, 'rescue', 'rescue.sh'), 'utf8'), '#!/bin/zsh\nexit 0\n', 'updater may restore a rescue line after the notice');
    assert.ok(!existsSync(join(s.state, 'rescue-notice-pending')), 'a Mac that was already told is not told again');
    s.run();
    assert.ok(!existsSync(join(s.state, 'rescue-notice-pending')), 'a later update does not mark a Mac that was already told');
  }

  {
    // The line is already on the Mac and rescue-notice-shown is absent: this person was never told.
    // The updater marks that once. A test run does not pop a notification; status prints it, records
    // that it was shown, and the next update does not mark it again.
    const s = sandbox();
    const src = join(s.tess, 'bin', 'patcher', 'rescue');
    const dst = join(s.tess, 'rescue');
    mkdirSync(src, { recursive: true });
    mkdirSync(dst, { recursive: true });
    const script = '#!/bin/zsh\ngrep -qx "tess-rescue 2" >/dev/null 2>&1 || true\nexit 0\n';
    const verify = '#!/bin/sh\nexit 0\n';
    for (const dir of [src, dst]) {
      writeFileSync(join(dir, 'rescue.sh'), script);
      writeFileSync(join(dir, 'tess-rescue-verify'), verify);
      chmodSync(join(dir, 'rescue.sh'), 0o755);
      chmodSync(join(dir, 'tess-rescue-verify'), 0o755);
    }
    const popped = join(s.box, 'popup');
    writeFileSync(join(s.box, 'fake-bin', 'osascript'), `#!/bin/sh\ntouch ${JSON.stringify(popped)}\nexit 0\n`);
    chmodSync(join(s.box, 'fake-bin', 'osascript'), 0o755);
    const updater = readFileSync(join(root, 'installer', 'updater.sh'), 'utf8');
    assert.match(updater, /notify "This Mac has an older Tess rescue line:/);
    assert.match(updater, /notify "Tess's maintainer can remotely run five Tess actions/);
    s.run();
    assert.ok(existsSync(join(s.state, 'rescue-notice-pending')), 'a Mac that has the line and was never told is marked');
    assert.ok(!existsSync(join(s.state, 'rescue-notice-shown')), 'the test run has not shown the notice yet');
    assert.ok(!existsSync(popped), 'a test run does not pop the notice up');
    writeFileSync(join(s.tess, 'tess'), readFileSync(join(root, 'installer', 'tess-command.sh')));
    chmodSync(join(s.tess, 'tess'), 0o755);
    const status = () => execFileSync('/bin/sh', [join(s.tess, 'tess'), 'status'], { env: s.env, encoding: 'utf8' });
    const first = status();
    assert.match(first, /Rescue notice: Tess's maintainer can remotely run five Tess actions on this Mac, without asking/);
    assert.match(first, /This notice is shown once/);
    assert.ok(!existsSync(join(s.state, 'rescue-notice-pending')), 'status clears the marker once it has printed the notice');
    assert.ok(existsSync(join(s.state, 'rescue-notice-shown')), 'status records that this Mac was told');
    assert.doesNotMatch(status(), /Rescue notice:/, 'status shows the notice once');
    s.run();
    assert.ok(!existsSync(join(s.state, 'rescue-notice-pending')), 'a later update does not mark a Mac that was already told');
  }

  {
    const s = sandbox();
    writeFileSync(join(s.box, 'reject'), '');
    const before = readFileSync(join(s.tess, 'installer.sh'), 'utf8');
    s.run();
    assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), before, 'doctor rejection restores last good');
    assert.ok(existsSync(join(s.state, `bad-installer-${s.assetSha}`)), 'bad part marked');
    assert.ok(existsSync(join(s.box, 'reported')), 'rollback reported');
    const downloads = () => readFileSync(join(s.box, 'curl.log'), 'utf8').split('\n').filter((line) => line.includes('test://installer')).length;
    const firstDownloads = downloads();
    rmSync(join(s.box, 'reject'));
    s.run();
    assert.equal(downloads(), firstDownloads, 'known bad sha is not downloaded or retried');
    assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), before);
  }

  {
    const s = sandbox({ stock: true });
    s.run({ TESS_TEST_SPOTIFY_RUNNING: '1', TESS_PLAYING: '1' });
    assert.ok(!existsSync(join(s.box, 'patcher.log')), 'playing defers Spotify apply');
    assert.ok(!existsSync(join(s.state, '.reapply-tried-1.3.9.2055')), 'playing does not consume the legacy retry');
    assert.ok(!existsSync(join(s.state, '.reapply-tried-prefs-1.3.9.2055')), 'playing does not consume the retry');
    assert.equal(readFileSync(join(s.tess, 'installer.sh'), 'utf8'), s.asset, 'downloads continue while playing');
    s.run({ TESS_TEST_SPOTIFY_RUNNING: '1', TESS_PLAYING: '0' });
    assert.match(readFileSync(join(s.apps, 'xpui', 'index.html'), 'utf8'), /spicetifyWrapper/, 'idle run applies Tess');
    assert.match(readFileSync(join(s.tess, 'guard.log'), 'utf8'), /Spotify restarted \(test\)/);
  }

  {
    const s = sandbox();
    s.run({ TESS_LIST_FAIL: '1' });
    assert.ok(existsSync(join(s.state, '.parts-list-reported')), 'list failure report is rate-limited');
    assert.ok(existsSync(join(s.box, 'reported')), 'list failure reported');
    const reports = () => readFileSync(join(s.box, 'doctor.log'), 'utf8').split('\n').filter((line) => line === '--report').length;
    const first = reports();
    s.run({ TESS_LIST_FAIL: '1' });
    assert.equal(reports(), first, 'list failure reports only once a day');
  }

  {
    const s = sandbox();
    s.run({ TESS_VERIFY_FAIL: '1' });
    assert.ok(existsSync(join(s.state, '.parts-list-reported')), 'signature failure report is rate-limited');
    assert.ok(existsSync(join(s.box, 'reported')), 'signature failure reported');
  }

  {
    const s = sandbox();
    rmSync(join(s.tess, 'bin/patcher/tess-patcher'));
    execFileSync('go', ['build', '-o', join(s.tess, 'bin/patcher/tess-patcher'), '.'], { cwd: join(root, 'patcher') });
    const prefs = join(s.box, 'prefs'), backup = join(s.box, 'backup');
    mkdirSync(backup);
    writeFileSync(join(backup, 'xpui.spa'), 'sandbox backup');
    writeFileSync(prefs, 'app.last-launched-version=1.3.9.2055\n');
    const originalConfig = `[Setting]\nspotify_path=${join(s.spotify, 'Contents/Resources')}\nprefs_path=${prefs}\ncurrent_theme=Tess\ncolor_scheme=base\ninject_css=1\ninject_theme_js=1\nreplace_colors=1\n[Backup]\nversion=1.3.9.2055\n`;
    writeFileSync(join(s.config, 'config-xpui.ini'), originalConfig);
    const theme = join(s.fixtures, 'Tess');
    mkdirSync(theme);
    writeFileSync(join(theme, 'theme.js'), 'TESS_BASELINE new theme');
    writeFileSync(join(theme, 'user.css'), 'body { color: red; }');
    writeFileSync(join(theme, 'color.ini'), '[base]\ntext=123456\n');
    const archive = join(s.fixtures, 'theme.tgz');
    execFileSync('tar', ['-czf', archive, '-C', s.fixtures, 'Tess']);
    writeFileSync(join(s.fixtures, 'components.txt'), `theme ${sha(readFileSync(archive))} test://installer source\n`);
    s.run({ TESS_ASSET: archive, SPICETIFY_STATE: backup });
    assert.match(readFileSync(join(s.apps, 'xpui/colors.css'), 'utf8'), /18, ?52, ?86|123456/);
    assert.equal(JSON.parse(readFileSync(join(s.apps, 'xpui/spicetify-config.json'), 'utf8')).schemes.base.text, '123456');
    assert.match(readFileSync(join(s.apps, 'xpui/extensions/theme.js'), 'utf8'), /new theme/);
    assert.equal(readFileSync(join(s.config, 'config-xpui.ini'), 'utf8'), originalConfig, 'staged refresh preserves live config');
    console.log('theme update ran real patcher refresh on staged sandbox; colors and config generated');
  }

  {
    // #293: the new patcher's download fails while the new theme arrives. The old patcher ignores login.css and the theme
    // is recorded. Once the patcher arrives the theme is staged once more, so the sign-in screen is not left behind.
    const s = sandbox();
    mkdirSync(join(s.apps, 'login'));
    const page = join(s.apps, 'login/index.html');
    const stockPage = '<html><head></head><body><script src="/login.js"></script></body></html>';
    writeFileSync(page, stockPage);
    writeFileSync(join(s.apps, 'login/login.js'), '// sign in');
    const prefs = join(s.box, 'prefs'), backup = join(s.box, 'backup'), dist = join(s.box, 'dist'), next = join(s.box, 'next');
    for (const dir of [backup, dist, next]) mkdirSync(dir);
    writeFileSync(join(backup, 'xpui.spa'), 'sandbox backup');
    writeFileSync(prefs, 'app.last-launched-version=1.3.9.2055\n');
    writeFileSync(join(s.config, 'config-xpui.ini'), `[Setting]\nspotify_path=${join(s.spotify, 'Contents/Resources')}\nprefs_path=${prefs}\ncurrent_theme=Tess\ncolor_scheme=base\ninject_css=1\ninject_theme_js=1\nreplace_colors=1\n[Backup]\nversion=1.3.9.2055\n`);
    const theme = join(s.fixtures, 'Tess');
    mkdirSync(theme);
    writeFileSync(join(theme, 'theme.js'), 'TESS_BASELINE sign-in theme');
    writeFileSync(join(theme, 'user.css'), 'body { color: red; }');
    writeFileSync(join(theme, 'login.css'), '.App { color: red; }');
    writeFileSync(join(theme, 'color.ini'), '[base]\ntext=123456\n');
    execFileSync('tar', ['-czf', join(dist, 'theme.tgz'), '-C', s.fixtures, 'Tess']);
    execFileSync('go', ['build', '-o', join(next, 'tess-patcher'), '.'], { cwd: join(root, 'patcher') });
    copyFileSync(join(s.tess, 'bin/patcher/tess-verify'), join(next, 'tess-verify'));
    chmodSync(join(next, 'tess-verify'), 0o755);
    const patcher = join(s.box, 'patcher.tgz');
    execFileSync('tar', ['-czf', patcher, '-C', next, '.']);
    writeFileSync(join(s.fixtures, 'components.txt'), `patcher ${sha(readFileSync(patcher))} test://patcher.tgz source\ntheme ${sha(readFileSync(join(dist, 'theme.tgz')))} test://theme.tgz source\n`);
    const run = () => s.run({ TESS_INSTALL_DIST: dist, SPICETIFY_STATE: backup });
    const themed = () => readFileSync(join(s.tess, 'guard.log'), 'utf8').split('theme: updated').length - 1;

    run();
    assert.match(readFileSync(join(s.tess, 'guard.log'), 'utf8'), /patcher: download failed/);
    assert.equal(themed(), 1, 'the theme itself arrived');
    assert.equal(readFileSync(page, 'utf8'), stockPage, 'the old patcher leaves sign-in alone');

    copyFileSync(patcher, join(dist, 'patcher.tgz'));
    run();
    assert.match(readFileSync(page, 'utf8'), /tess-login\.css/, 'the new patcher styled the sign-in screen');
    assert.equal(readFileSync(join(s.apps, 'login/tess-login.css'), 'utf8'), '.App { color: red; }');
    assert.equal(themed(), 2);

    run();
    assert.equal(themed(), 2, 'staged again once, not on every run');
  }

  {
    // #323: while music plays a new theme is neither fetched nor staged; the next quiet run takes it.
    const s = sandbox();
    writeFileSync(join(s.fixtures, 'components.txt'), `theme ${'0'.repeat(64)} test://installer source\n`);
    const fetched = () => readFileSync(join(s.box, 'curl.log'), 'utf8').split('\n').filter((line) => line.includes('test://installer')).length;
    s.run({ TESS_TEST_SPOTIFY_RUNNING: '1', TESS_PLAYING: '1' });
    assert.equal(fetched(), 0, 'nothing is fetched under music');
    s.run({ TESS_FORCE: '1', TESS_TEST_SPOTIFY_RUNNING: '1', TESS_PLAYING: '0' });
    assert.equal(fetched(), 1, 'fetched once it is quiet');
  }

  {
    // #293: a theme whose install cannot be recorded is not switched in, or it would be switched in again every run.
    const s = sandbox();
    const theme = join(s.fixtures, 'Tess');
    mkdirSync(theme);
    writeFileSync(join(theme, 'theme.js'), 'TESS_BASELINE unrecorded theme');
    writeFileSync(join(theme, 'user.css'), 'body { color: red; }');
    const archive = join(s.fixtures, 'theme.tgz');
    execFileSync('tar', ['-czf', archive, '-C', s.fixtures, 'Tess']);
    writeFileSync(join(s.fixtures, 'components.txt'), `theme ${sha(readFileSync(archive))} test://installer source\n`);
    // A folder where the record goes: it cannot be written.
    mkdirSync(join(s.state, 'theme-staged'), { recursive: true });
    s.run({ TESS_ASSET: archive });
    s.run({ TESS_ASSET: archive });
    assert.equal(readFileSync(join(s.apps, 'xpui/extensions/theme.js'), 'utf8'), 'TESS_BASELINE\n', 'Spotify was not switched');
    assert.ok(!existsSync(join(s.state, 'theme')), 'and the theme is not recorded');
    assert.match(readFileSync(join(s.tess, 'guard.log'), 'utf8'), /theme: could not record the install/);
  }

  {
    // #293: nor is it switched in again and again when only the final rename of the record fails.
    const s = sandbox();
    const theme = join(s.fixtures, 'Tess');
    mkdirSync(theme);
    writeFileSync(join(theme, 'theme.js'), 'TESS_BASELINE unrenamed theme');
    writeFileSync(join(theme, 'user.css'), 'body { color: red; }');
    const archive = join(s.fixtures, 'theme.tgz');
    execFileSync('tar', ['-czf', archive, '-C', s.fixtures, 'Tess']);
    writeFileSync(join(s.fixtures, 'components.txt'), `theme ${sha(readFileSync(archive))} test://installer source\n`);
    writeFileSync(join(s.bin, 'mv'), '#!/bin/sh\nfor last; do :; done\ncase $last in */theme-staged) exit 1 ;; esac\nexec /bin/mv "$@"\n');
    chmodSync(join(s.bin, 'mv'), 0o755);
    s.run({ TESS_ASSET: archive });
    s.run({ TESS_ASSET: archive });
    const log = readFileSync(join(s.tess, 'guard.log'), 'utf8');
    assert.equal(log.split('theme: updated').length - 1, 1, 'switched in once');
    assert.match(log, /theme: could not record the install; not repeating it/);
  }

  {
    // #108: a theme swap that tess-patcher cannot do leaves Spotify exactly as it was and is not recorded as installed.
    const s = sandbox();
    const theme = join(s.fixtures, 'Tess');
    mkdirSync(theme);
    writeFileSync(join(theme, 'theme.js'), 'TESS_BASELINE staged theme');
    writeFileSync(join(theme, 'user.css'), 'body { color: red; }');
    const archive = join(s.fixtures, 'theme.tgz');
    execFileSync('tar', ['-czf', archive, '-C', s.fixtures, 'Tess']);
    writeFileSync(join(s.fixtures, 'components.txt'), `theme ${sha(readFileSync(archive))} test://installer source\n`);
    s.run({ TESS_ASSET: archive, TESS_SWAP_FAIL: '1' });
    assert.equal(readFileSync(join(s.apps, 'xpui/extensions/theme.js'), 'utf8'), 'TESS_BASELINE\n', 'a failed swap left Spotify exactly as it was');
    assert.ok(!existsSync(join(s.state, 'theme')), 'a failed swap is not recorded as installed');
    assert.match(readFileSync(join(s.tess, 'guard.log'), 'utf8'), /theme: checked Spotify swap failed/);
    assert.ok(!existsSync(`${s.apps}.tess-old`) && !existsSync(`${s.apps}.tess-new`), 'a failed swap left nothing behind');
  }

  {
    // #108: the background helper made its copy with /usr/bin/ditto, which macOS App Management denies when launchd
    // starts a script under /bin/zsh, so every background theme update failed. tess-patcher swap-apps makes the same
    // checked copy inside the signed binary, which is allowed, and the theme reaches Spotify.
    const s = sandbox({ denyDitto: true });
    rmSync(join(s.tess, 'bin/patcher/tess-patcher'));
    execFileSync('go', ['build', '-o', join(s.tess, 'bin/patcher/tess-patcher'), '.'], { cwd: join(root, 'patcher') });
    const prefs = join(s.box, 'prefs'), backup = join(s.box, 'backup');
    mkdirSync(backup);
    writeFileSync(join(backup, 'xpui.spa'), 'sandbox backup');
    writeFileSync(prefs, 'app.last-launched-version=1.3.9.2055\n');
    writeFileSync(join(s.config, 'config-xpui.ini'), `[Setting]\nspotify_path=${join(s.spotify, 'Contents/Resources')}\nprefs_path=${prefs}\ncurrent_theme=Tess\ncolor_scheme=base\ninject_css=1\ninject_theme_js=1\nreplace_colors=1\n[Backup]\nversion=1.3.9.2055\n`);
    const theme = join(s.fixtures, 'Tess');
    mkdirSync(theme);
    writeFileSync(join(theme, 'theme.js'), 'TESS_BASELINE background theme');
    writeFileSync(join(theme, 'user.css'), 'body { color: blue; }');
    writeFileSync(join(theme, 'color.ini'), '[base]\ntext=654321\n');
    const archive = join(s.fixtures, 'theme.tgz');
    execFileSync('tar', ['-czf', archive, '-C', s.fixtures, 'Tess']);
    writeFileSync(join(s.fixtures, 'components.txt'), `theme ${sha(readFileSync(archive))} test://installer source\n`);
    // the sandbox really does refuse that write, or this case proves nothing
    let denied = false;
    try {
      execFileSync('ditto', [theme, join(s.apps, 'should-not-exist')], { env: s.env, stdio: 'pipe' });
    } catch {
      denied = true;
    }
    assert.ok(denied, 'the sandbox denies ditto a write inside Spotify.app');
    assert.ok(!existsSync(join(s.apps, 'should-not-exist')), 'the denied copy left nothing');
    rmSync(join(s.box, 'ditto.log'), { force: true }); // from here on, only the updater's own calls are recorded
    s.run({ TESS_ASSET: archive, SPICETIFY_STATE: backup });
    assert.match(readFileSync(join(s.apps, 'xpui/extensions/theme.js'), 'utf8'), /background theme/, 'the theme update reached Spotify while ditto was denied');
    assert.match(readFileSync(join(s.tess, 'guard.log'), 'utf8'), /theme: updated/);
    assert.equal(readFileSync(join(s.state, 'theme'), 'utf8').trim(), sha(readFileSync(archive)), 'the theme sha is recorded only after the swap');
    assert.ok(!existsSync(join(s.box, 'ditto.log')), 'the update itself never called ditto inside Spotify.app');
    assert.ok(!existsSync(`${s.apps}.tess-old`) && !existsSync(`${s.apps}.tess-new`), 'no swap leftovers');
    console.log('theme update succeeded with ditto denied inside Spotify.app (#108)');
  }

  {
    // A repair that fails has to say why: the doctor used to throw away both the patcher's own line and its exit code,
    // so a blocked swap read as "nothing happened". A block must read as a block. (Grok review, #110.)
    const s = sandbox({ realDoctor: true });
    rmSync(s.apps, { recursive: true, force: true });
    mkdirSync(s.apps, { recursive: true });
    const copy = join(s.tess, 'original-1.3.9.2055');
    mkdirSync(copy, { recursive: true });
    writeFileSync(join(copy, 'xpui.spa'), "Spotify's own interface\n");
    const out = execFileSync('/bin/zsh', [join(s.tess, 'doctor.sh'), 'check'],
      { env: { ...s.env, TESS_SWAP_EXIT: '3' }, encoding: 'utf8' });
    assert.match(out, /macOS denied the copy/, "the doctor shows the patcher's own line");
    assert.match(out, /macOS is blocking tess-patcher/, 'a blocked swap is named as App Management');
    assert.equal(readFileSync(join(copy, 'xpui.spa'), 'utf8'), "Spotify's own interface\n", 'the safety copy is untouched');
    console.log('doctor repair names why a swap failed (#110)');
  }

  {
    // Unknown or retired parts in components.txt (such as `record` or `support-kit` on older channels)
    // must be skipped by the updater without downloading or calling doctor --auto.
    const s = sandbox();
    writeFileSync(join(s.fixtures, 'components.txt'), [
      `installer ${s.assetSha} test://installer test-source`,
      `record ${'a'.repeat(64)} test://record-should-not-fetch test-source`,
      'version 9.9.9',
      '',
    ].join('\n'));
    // Leftover Support invite state markers from older Tess versions are tidied up automatically.
    writeFileSync(join(s.state, '.support-invited'), '7\n');
    writeFileSync(join(s.state, '.support-invite-asked-7'), '');
    writeFileSync(join(s.state, '.support-invite-retry-7'), '');
    writeFileSync(join(s.state, '.support-invite-status'), 'done\n');
    mkdirSync(join(s.state, '.support-invite.lock'));
    s.run();
    const curlLog = readFileSync(join(s.box, 'curl.log'), 'utf8');
    assert.equal(curlLog.includes('record-should-not-fetch'), false, 'unknown part was not downloaded');
    assert.doesNotMatch(curlLog, /\/v1\/support\//, 'updater no longer polls retired Support routes');
    assert.equal(existsSync(join(s.state, 'record')), false, 'unknown part was not recorded in state');
    for (const stale of ['.support-invited', '.support-invite-asked-7', '.support-invite-retry-7', '.support-invite-status', '.support-invite.lock']) {
      assert.equal(existsSync(join(s.state, stale)), false, `leftover ${stale} was cleaned up`);
    }
    const doctorLog = existsSync(join(s.box, 'doctor.log')) ? readFileSync(join(s.box, 'doctor.log'), 'utf8') : '';
    assert.equal(doctorLog.includes('--auto'), false, 'unknown part did not trigger doctor --auto');
  }

  // ---- Signed `invite` part (`bin/tess-invite`, used for the macOS App Management permission card) -----------------
  {
    // The signed `invite` part installs to bin/tess-invite, executable, with the doctor's check after it.
    const s = sandbox({ fresh: true });
    const text = '#!/bin/sh\necho "tess-invite 3"\n';
    writeFileSync(join(s.fixtures, 'invite.bin'), text);
    writeFileSync(join(s.fixtures, 'components.txt'), `invite ${sha(text)} test://invite src\nversion 9.9.9\n`);
    s.run({ TESS_INVITE_ASSET: join(s.fixtures, 'invite.bin') });
    assert.equal(readFileSync(join(s.tess, 'bin', 'tess-invite'), 'utf8'), text, 'the invite part is installed to bin/tess-invite');
    assert.ok(statSync(join(s.tess, 'bin', 'tess-invite')).mode & 0o100, 'and it is executable');
    assert.equal(readFileSync(join(s.state, 'invite'), 'utf8').trim(), sha(text), 'and its checksum is recorded');
    assert.match(readFileSync(join(s.tess, 'guard.log'), 'utf8'), /invite: updated/);
    assert.ok(doctorCalls(s).includes('--validate'), 'the doctor checked it');
    assert.ok(!existsSync(join(s.tess, 'bin', 'tess-invite.new')), 'no half-written copy is left behind');
  }

  {
    // A part that cannot say what it is (--check) is never put in place, and the Mac keeps what it had.
    const s = sandbox({ fresh: true });
    const text = '#!/bin/sh\nexit 1\n';
    writeFileSync(join(s.fixtures, 'invite.bin'), text);
    writeFileSync(join(s.fixtures, 'components.txt'), `invite ${sha(text)} test://invite src\nversion 9.9.9\n`);
    s.run({ TESS_INVITE_ASSET: join(s.fixtures, 'invite.bin') });
    assert.ok(!existsSync(join(s.tess, 'bin', 'tess-invite')), 'a file that fails --check is not installed');
    assert.ok(!existsSync(join(s.state, 'invite')), 'and is not recorded as current');
    assert.match(readFileSync(join(s.tess, 'guard.log'), 'utf8'), /invite: bad file/);
  }

  {
    // The doctor rejects a new card. With an older card on the Mac it comes back; without one the file is removed, so
    // the plain dialog (never a rejected binary) is what the next permission prompt uses.
    const bad = '#!/bin/sh\n# BADINVITE\necho "tess-invite 3"\n';
    const doctor = '#!/bin/zsh\necho "$1" >> "$TESS_DOCTOR_LOG"\nif [ "$1" = --validate ] && [ -f "$TESS_HOME/bin/tess-invite" ] && grep -q BADINVITE "$TESS_HOME/bin/tess-invite"; then exit 1; fi\nexit 0\n';
    const prepare = (s) => {
      writeFileSync(join(s.tess, 'doctor.sh'), doctor, { mode: 0o755 });
      writeFileSync(join(s.fixtures, 'invite.bin'), bad);
      writeFileSync(join(s.fixtures, 'components.txt'), `invite ${sha(bad)} test://invite src\nversion 9.9.9\n`);
    };
    const first = sandbox({ fresh: true });
    prepare(first);
    first.run({ TESS_INVITE_ASSET: join(first.fixtures, 'invite.bin') });
    assert.ok(!existsSync(join(first.tess, 'bin', 'tess-invite')), 'a rejected first install leaves no card behind');
    assert.ok(existsSync(join(first.state, `bad-invite-${sha(bad)}`)), 'the rejected build is marked bad');
    assert.match(readFileSync(join(first.tess, 'guard.log'), 'utf8'), /invite: doctor rejected/);
    first.run({ TESS_INVITE_ASSET: join(first.fixtures, 'invite.bin') });
    assert.match(readFileSync(join(first.tess, 'guard.log'), 'utf8'), /invite: skipped known bad/, 'and is not tried again');

    const older = sandbox({ fresh: true });
    prepare(older);
    const good = '#!/bin/sh\necho "tess-invite 3"\n';
    mkdirSync(join(older.tess, 'bin'), { recursive: true });
    writeFileSync(join(older.tess, 'bin', 'tess-invite'), good, { mode: 0o755 });
    older.run({ TESS_INVITE_ASSET: join(older.fixtures, 'invite.bin') });
    assert.equal(readFileSync(join(older.tess, 'bin', 'tess-invite'), 'utf8'), good, 'a rejected update puts the previous card back');
    assert.ok(!existsSync(join(older.tess, 'bin', 'tess-invite.restore')), 'with no half-written copy left');
  }

  {
    // Source guards for the App Management permission card.
    const release = readFileSync(join(root, 'tools', 'release.mjs'), 'utf8');
    assert.match(release, /invite: \{ file: `\$\{build\}tess-invite`/, 'the release lists the invite part');
    assert.match(release, /codesign\(`\$\{build\}tess-invite`, 'music\.tess\.invite'\)/, 'signs it as music.tess.invite');
    assert.match(release, /`\$\{build\}tess-invite`/, 'and uploads it as a release asset');
  }
}

const groups = { locks, updates };
if (isMainThread && process.env.CI) {
  // Each worker owns its sandbox list. Keep the competing processes in each lock test together.
  const results = await Promise.allSettled(Object.keys(groups).map(async (name) => {
    console.time(name);
    const worker = new Worker(new URL(import.meta.url), { workerData: name });
    const [code] = await once(worker, 'exit');
    console.timeEnd(name);
    assert.equal(code, 0, name + ' worker exited unsuccessfully');
  }));
  const failures = results.filter((r) => r.status === 'rejected');
  if (failures.length) throw new AggregateError(failures.map((r) => r.reason), 'updater tests failed');
} else {
  try {
    if (isMainThread) {
      for (const test of Object.values(groups)) await test();
    } else {
      await groups[workerData]();
    }
  } finally {
    for (const box of boxes) rmSync(box, { recursive: true, force: true });
  }
}

if (isMainThread) console.log('updater tests passed (success, fresh, blocked, failed swap, rollback/no-retry, playing/idle, list reports, theme swap with ditto denied, invite card part install/rollback, stale support marker tidy-up, one owner for installing, updating and removing)');
