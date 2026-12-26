// Each failure runs independently so a regression in the first case cannot hide the others.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { boxes, installDist, installerEnv, sandbox } from './updater-sandbox.mjs';

afterEach(() => {
  for (const box of boxes.splice(0)) rmSync(box, { recursive: true, force: true });
});

const text = path => readFileSync(path, 'utf8');
const stub = (s, name, script) => writeFileSync(join(s.bin, name), '#!/bin/sh\n' + script + '\n', { mode: 0o755 });
const stock = s => assert.equal(text(join(s.apps, 'xpui.spa')), 'stock Spotify interface\n');
const tried = s => existsSync(join(s.state, '.reapply-tried-prefs-1.3.9.2055'));
const noApply = s => {
  stock(s);
  assert.ok(!existsSync(join(s.box, 'patcher.log')), 'no patch attempt');
  assert.ok(!tried(s), 'no lost attempt');
};

test('a live installer in another time zone still owns the marker after sleep', () => {
  const s = sandbox();
  const lock = join(s.tess, '.installing');
  const start = execFileSync('ps', ['-o', 'lstart=', '-p', String(process.pid)], {
    env: { ...s.env, TZ: 'UTC0', LC_ALL: 'C' }, encoding: 'utf8',
  }).trim().replace(/[ :]/g, '');
  const owner = 'installer:' + process.pid + ':' + start + ':abcd\n';
  writeFileSync(lock, owner);
  s.run({ TZ: 'HST10', LC_ALL: 'en_US.UTF-8' });
  assert.equal(text(lock), owner);
  assert.ok(!existsSync(join(s.box, 'curl.log')));
});

test('a translocated Spotify is refused before downloading or opening it', () => {
  const s = sandbox({ stock: true });
  const dir = join(s.box, 'AppTranslocation', 'random', 'd');
  mkdirSync(dir, { recursive: true });
  const app = join(dir, 'Spotify.app');
  renameSync(s.spotify, app);
  const r = spawnSync('/bin/sh', [join(s.box, 'install.sh')], {
    env: { ...s.env, TESS_SPOTIFY: app, TESS_DIST_BASE: 'test://dist' }, encoding: 'utf8', timeout: 30000,
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /Install Spotify\.app/);
  assert.ok(!existsSync(join(s.box, 'curl.log')));
  assert.ok(!existsSync(join(s.box, 'open.log')));
  assert.equal(text(join(app, 'Contents/Resources/Apps/xpui.spa')), 'stock Spotify interface\n');
});

for (const isStock of [true, false]) {
  test('quarantine leaves ' + (isStock ? 'stock' : 'working') + ' Spotify untouched and helpers current', () => {
    const s = sandbox({ stock: isStock });
    execFileSync('xattr', ['-w', 'com.apple.quarantine', '0081;5f8d1e2c;Safari;', s.spotify]);
    s.run();
    if (isStock) noApply(s);
    else {
      assert.equal(text(join(s.apps, 'xpui/extensions/theme.js')), 'TESS_BASELINE\n');
      assert.doesNotMatch(text(join(s.tess, 'guard.log')), /quarantine|DMG/);
    }
    assert.equal(text(join(s.tess, 'installer.sh')), s.asset);
    assert.equal(execFileSync('xattr', ['-p', 'com.apple.quarantine', s.spotify], { encoding: 'utf8' }).trim(), '0081;5f8d1e2c;Safari;');
  });
}

test('music starting while the updater waits for Spotify files defers apply', () => {
  const s = sandbox({ stock: true });
  stub(s, 'pmset', 'if [ -f "$TESS_HOME/audio" ]; then echo "pid 42(Spotify): playing audio"; fi');
  stub(s, 'sleep', 'if [ "$1" = 8 ]; then touch "$TESS_HOME/audio"; else exec /bin/sleep "$@"; fi');
  s.run({ TESS_TEST_SPOTIFY_RUNNING: '1' });
  assert.ok(existsSync(join(s.tess, 'audio')));
  noApply(s);
});

test('no room for the original copy leaves stock Spotify retryable', () => {
  const s = sandbox({ stock: true });
  stub(s, 'ditto', 'case "$2" in *.apps-before-reapply*) exit 28 ;; esac\nexec /usr/bin/ditto "$@"');
  s.run();
  noApply(s);
});

test('a short download cannot replace an installed helper', () => {
  const s = sandbox();
  writeFileSync(s.env.TESS_ASSET, s.asset.slice(0, -3));
  s.run();
  assert.equal(text(join(s.tess, 'installer.sh')), 'old installed installer\n');
  assert.match(text(join(s.tess, 'guard.log')), /checksum mismatch/);
});

test('a patcher archive missing the verifier cannot strand future updates', () => {
  const s = sandbox();
  const dir = join(s.tess, 'bin/patcher');
  const archive = join(s.fixtures, 'patcher.tgz');
  execFileSync('tar', ['-czf', archive, '-C', dir, 'tess-patcher']);
  const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
  writeFileSync(s.env.TESS_COMPONENTS, 'patcher ' + digest + ' test://installer src\n');
  const before = text(join(dir, 'tess-verify'));
  s.run({ TESS_ASSET: archive });
  assert.equal(text(join(dir, 'tess-verify')), before);
  assert.ok(!existsSync(join(s.state, 'patcher')));
});

test('an empty stylesheet fails the same health check as a missing one', () => {
  const s = sandbox({ realDoctor: true });
  s.run(); // Install the two helper plists before testing a healthy doctor.
  const validate = () => spawnSync('/bin/zsh', [join(s.tess, 'doctor.sh'), '--validate'], { env: s.env }).status;
  assert.equal(validate(), 0);
  writeFileSync(join(s.apps, 'xpui/user.css'), '');
  assert.notEqual(validate(), 0);
});

test('coreaudiod names the playing Spotify PID among other numbers', () => {
  const s = sandbox({ stock: true });
  stub(s, 'pgrep', 'echo 742');
  stub(s, 'pmset', 'echo "pid 89(coreaudiod): [0x1000] Audio Device Created for PID: 742."');
  stub(s, 'sleep', 'exit 0');
  s.run({ TESS_TEST_SPOTIFY_RUNNING: '1' });
  noApply(s);
});

test('a failed last-good copy keeps both the installed script and the prior backup', () => {
  const s = sandbox();
  const prior = join(s.tess, 'installer.last-good');
  writeFileSync(prior, 'prior backup');
  stub(s, 'cp', 'case "$2" in *.last-good*) exit 28 ;; esac\nexec /bin/cp "$@"');
  s.run();
  assert.equal(text(join(s.tess, 'installer.sh')), 'old installed installer\n');
  assert.equal(text(prior), 'prior backup');
});

test('an interruption between patcher renames is recovered before verifying updates', () => {
  const s = sandbox();
  const dir = join(s.tess, 'bin/patcher');
  renameSync(dir, dir + '.old');
  s.run();
  assert.ok(existsSync(join(dir, 'tess-verify')));
  assert.equal(text(join(s.tess, 'installer.sh')), s.asset);
});

function offer(s, part, folder, entry) {
  const archive = join(s.fixtures, part + '.tgz');
  execFileSync('tar', ['-czf', archive, '-C', folder, entry]);
  const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
  writeFileSync(s.env.TESS_COMPONENTS, part + ' ' + digest + ' test://installer src\n');
  s.run({ TESS_ASSET: archive });
  assert.ok(!existsSync(join(s.state, part)), 'a failed replacement is never marked installed');
}

test('a failed patcher rename leaves both executables in service', () => {
  const s = sandbox();
  const dir = join(s.tess, 'bin/patcher');
  const before = ['tess-patcher', 'tess-verify'].map(name => text(join(dir, name)));
  stub(s, 'mv', 'case "$1" in */patcher.new) exit 28 ;; esac\nexec /bin/mv "$@"');
  offer(s, 'patcher', dir, '.');
  assert.deepEqual(['tess-patcher', 'tess-verify'].map(name => text(join(dir, name))), before);
});

test('out of space staging a new theme keeps the old settings and player', () => {
  const s = sandbox();
  const theme = join(s.config, 'Themes/Tess');
  const incoming = join(s.fixtures, 'Tess');
  mkdirSync(theme, { recursive: true });
  mkdirSync(incoming);
  writeFileSync(join(theme, 'theme.js'), 'TESS_BASELINE old');
  writeFileSync(join(incoming, 'theme.js'), 'TESS_BASELINE new');
  writeFileSync(join(incoming, 'user.css'), 'body { color: red; }');
  stub(s, 'ditto', 'case "$2" in "$TESS_CONFIG"/Themes/Tess*) touch "$TESS_HOME/no-space"; exit 28 ;; esac\nexec /usr/bin/ditto "$@"');
  offer(s, 'theme', s.fixtures, 'Tess');
  assert.ok(existsSync(join(s.tess, 'no-space')));
  assert.equal(text(join(theme, 'theme.js')), 'TESS_BASELINE old');
  assert.equal(text(join(s.apps, 'xpui/extensions/theme.js')), 'TESS_BASELINE\n');
});

for (const fault of ['missing verifier', 'failed copy', 'old revision', 'another owner', 'valid repair']) {
  test('doctor handles ' + fault + ' without losing its verifier', () => {
    const s = sandbox({ realDoctor: true });
    const dir = join(s.tess, 'bin/patcher');
    const before = text(join(dir, 'tess-verify'));
    const archive = join(s.fixtures, 'repair.tgz');
    execFileSync('tar', ['-czf', archive, '-C', dir, fault === 'missing verifier' ? 'tess-patcher' : '.']);
    const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
    writeFileSync(s.env.TESS_COMPONENTS, 'patcher ' + digest + ' test://installer src\nrev 12\n');
    if (fault === 'old revision') writeFileSync(join(s.state, 'rev-beta'), '13\n');
    if (fault === 'another owner') writeFileSync(join(s.tess, '.installing'), 'installer:1:busy:abcd\n');
    if (fault === 'failed copy') stub(s, 'ditto', 'exit 28');
    rmSync(join(dir, 'tess-patcher'));
    const r = spawnSync('/bin/zsh', [join(s.tess, 'doctor.sh'), 'check'], {
      env: { ...s.env, TESS_ASSET: archive }, encoding: 'utf8', timeout: 30000,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /the patcher is damaged/);
    assert.equal(text(join(dir, 'tess-verify')), before);
    if (fault === 'valid repair') {
      assert.match(r.stdout, /downloaded the patcher again/);
      assert.ok(existsSync(join(dir, 'tess-patcher')));
    } else {
      assert.doesNotMatch(r.stdout, /downloaded the patcher again/);
      assert.ok(!existsSync(join(dir, 'tess-patcher')));
    }
  });
}

test('an executable bit does not make an empty verifier usable', () => {
  const s = sandbox();
  const file = join(s.tess, 'bin/patcher/tess-verify');
  const before = text(file);
  const incoming = join(s.fixtures, 'patcher');
  mkdirSync(incoming);
  writeFileSync(join(incoming, 'tess-patcher'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(incoming, 'tess-verify'), '', { mode: 0o755 });
  offer(s, 'patcher', incoming, '.');
  assert.equal(text(file), before);
});

test('a refresh returning success with old files is never committed', () => {
  const s = sandbox();
  const incoming = join(s.fixtures, 'Tess');
  mkdirSync(incoming);
  writeFileSync(join(incoming, 'theme.js'), 'TESS_BASELINE new');
  writeFileSync(join(incoming, 'user.css'), 'body { color: red; }');
  s.env.TESS_SKIP_REFRESH = '1';
  offer(s, 'theme', s.fixtures, 'Tess');
  assert.equal(text(join(s.apps, 'xpui/extensions/theme.js')), 'TESS_BASELINE\n');
  assert.equal(text(join(s.apps, 'xpui/user.css')), 'old css\n');
});

// Spotify can finish its own update while Tess is copying a large player or sleeping.
// Leave the new player as evidence so the assertions distinguish it from the backup.
const newPlayer = `
app="$TESS_SPOTIFY/Contents"
mv "$app/Resources/Apps" "$app/Resources/previous" || exit 1
/usr/bin/ditto "$app/Resources/previous" "$app/Resources/Apps" || exit 1
echo newer > "$app/Resources/Apps/replacement"`;
function changeDuringCopy(s, destination, change) {
  stub(s, 'ditto', `/usr/bin/ditto "$@" || exit 1
case "$2" in
  *${destination}) ${change}
    touch "$TESS_HOME/changed" ;;
esac`);
  stub(s, 'sleep', 'exit 0');
}

for (const change of ['new player', 'quarantine']) {
  test('updater defers on ' + change + ' during the safety copy', () => {
    const s = sandbox({ stock: true });
    changeDuringCopy(s, '.apps-before-reapply', change === 'new player'
      ? newPlayer : 'xattr -w com.apple.quarantine "0081;5f8d1e2c;Safari;" "$TESS_SPOTIFY" || exit 1');
    s.run();
    assert.ok(existsSync(join(s.tess, 'changed')));
    noApply(s);
    if (change === 'new player') assert.equal(text(join(s.apps, 'replacement')), 'newer\n');
  });
}

test('installer stops if Spotify updates during the safety copy', () => {
  const s = sandbox({ stock: true });
  changeDuringCopy(s, 'original-*.new', newPlayer);
  const r = spawnSync('/bin/sh', [join(s.box, 'install.sh')], {
    env: installerEnv(s, installDist(s)), encoding: 'utf8', timeout: 30000,
  });
  assert.ok(existsSync(join(s.tess, 'changed')), r.stderr + r.stdout);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /Spotify changed/);
  stock(s);
  assert.equal(text(join(s.apps, 'replacement')), 'newer\n');
  assert.ok(!existsSync(join(s.state, 'version')));
});

test('a failed apply never rolls back over a new Spotify version', () => {
  const s = sandbox({ stock: true });
  const patcher = join(s.tess, 'bin/patcher/tess-patcher');
  renameSync(patcher, patcher + '.real');
  writeFileSync(patcher, `#!/bin/sh
  if [ "$1" = backup ]; then
    ${newPlayer}
    /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString 1.4.0" "$app/Info.plist" || exit 1
    exit 1
  fi
  exec "$0.real" "$@"`, { mode: 0o755 });
  stub(s, 'sleep', 'exit 0');
  s.run();
  assert.match(text(join(s.spotify, 'Contents/Info.plist')), /1\.4\.0/);
  assert.equal(text(join(s.apps, 'replacement')), 'newer\n');
  assert.ok(!tried(s));
});

test('a prepared theme never replaces a different player at the same path', () => {
  const s = sandbox();
  const incoming = join(s.fixtures, 'Tess');
  mkdirSync(incoming);
  writeFileSync(join(incoming, 'theme.js'), 'TESS_BASELINE new');
  writeFileSync(join(incoming, 'user.css'), 'body { color: red; }');
  changeDuringCopy(s, 'theme-spotify/Apps', newPlayer);
  offer(s, 'theme', s.fixtures, 'Tess');
  assert.ok(existsSync(join(s.tess, 'changed')));
  assert.equal(text(join(s.apps, 'replacement')), 'newer\n');
  assert.equal(text(join(s.apps, 'xpui/extensions/theme.js')), 'TESS_BASELINE\n');
});

test('doctor catches an installed verifier that was truncated in place', () => {
  const s = sandbox({ realDoctor: true });
  const validate = () => spawnSync('/bin/zsh', [join(s.tess, 'doctor.sh'), '--validate'], { env: s.env }).status;
  s.run();
  assert.equal(validate(), 0);
  writeFileSync(join(s.tess, 'bin/patcher/tess-verify'), '');
  assert.notEqual(validate(), 0);
});

test('the updater cannot use a truncated installed verifier', () => {
  const s = sandbox();
  writeFileSync(join(s.tess, 'bin/patcher/tess-verify'), '');
  s.run();
  assert.equal(text(join(s.tess, 'installer.sh')), 'old installed installer\n');
  assert.ok(!existsSync(join(s.box, 'curl.log')));
});

test('repair cannot use a truncated installed verifier', () => {
  const s = sandbox({ stock: true });
  const dist = installDist(s);
  writeFileSync(join(s.tess, 'bin/patcher/tess-verify'), '');
  const r = spawnSync('/bin/sh', [join(s.box, 'install.sh')], {
    env: installerEnv(s, dist), encoding: 'utf8', timeout: 30000,
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /signature checker/);
  stock(s);
  assert.ok(!existsSync(join(s.state, 'version')));
});

for (const kind of ['dead', 'empty', 'garbled', 'live', 'legacy live', 'garbled new']) {
  test('doctor with a damaged updater and a ' + kind + ' marker', () => {
    const s = sandbox({ realDoctor: true });
    const file = join(s.tess, 'updater.sh');
    const lock = join(s.tess, '.installing');
    const start = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(process.pid)], {
      env: { ...s.env, TZ: 'UTC0', LC_ALL: 'C' }, encoding: 'utf8',
    }).trim().replace(/[ :]/g, '');
    const exited = spawnSync('/usr/bin/true');
    assert.equal(exited.status, 0);
    const marker = {
      empty: '', garbled: 'upd#4 1x', 'garbled new': 'upd#4 1x', dead: 'updater:' + exited.pid + ':' + start + ':abcd\n',
      live: 'installer:' + process.pid + ':' + start + ':abcd\n',
      'legacy live': 'installer:' + process.pid + ':abcd\n',
    }[kind];
    const good = readFileSync(file);
    const sha = createHash('sha256').update(good).digest('hex');
    writeFileSync(s.env.TESS_ASSET, good);
    writeFileSync(s.env.TESS_COMPONENTS, 'updater ' + sha + ' test://installer src\nrev 12\n');
    writeFileSync(lock, marker);
    // Nobody can be named from a damaged line, so only its age says the run is gone.
    if (kind === 'garbled') { const old = Date.now() / 1000 - 3600; utimesSync(lock, old, old); }
    writeFileSync(file, 'if then\n');
    const r = spawnSync('/bin/zsh', [join(s.tess, 'doctor.sh'), 'check'], {
      env: s.env, encoding: 'utf8', timeout: 30000,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /the updater is damaged/);
    if (kind.endsWith('live') || kind === 'garbled new') {
      assert.equal(text(lock), marker);
      assert.equal(text(file), 'if then\n');
    } else {
      assert.match(r.stdout, /downloaded the updater again/);
      assert.deepEqual(readFileSync(file), good);
      assert.ok(!existsSync(lock));
    }
  });
}

for (const part of ['theme', 'mini']) {
  test('a linked ' + part + ' folder leaves other updates working', () => {
    const s = sandbox({ stock: part === 'theme' });
    const dir = part === 'theme' ? join(s.config, 'Themes') : join(s.env.HOME, 'Applications');
    const link = join(dir, part === 'theme' ? 'Tess' : 'Tess Mini.app');
    const target = join(s.box, 'outside');
    mkdirSync(dir, { recursive: true });
    mkdirSync(target);
    writeFileSync(join(target, 'marker'), 'unchanged');
    symlinkSync(target, link, 'dir');
    writeFileSync(s.env.TESS_COMPONENTS, part + ' ' + s.assetSha + ' test://installer src\n' + text(s.env.TESS_COMPONENTS));
    s.run();
    assert.equal(text(join(s.tess, 'installer.sh')), s.asset);
    assert.ok(!existsSync(join(s.state, part)));
    assert.equal(text(join(link, 'marker')), 'unchanged');
    assert.match(text(join(s.tess, 'guard.log')), new RegExp(part + ': .*skipp', 'i'));
    if (part === 'theme') noApply(s);
  });
}

for (const pause of [true, false]) {
  test('an interactive install ' + (pause ? 'continues after pausing' : 'times out without touching Spotify'), () => {
    const s = sandbox({ stock: true });
    const dist = installDist(s);
    stub(s, 'pmset', 'if [ ! -f "$TESS_HOME/paused" ]; then echo "pid 42(Spotify): playing audio"; fi');
    stub(s, 'sleep', 'echo "$1" >> "$TESS_HOME/waits"\n' + (pause ? 'touch "$TESS_HOME/paused"' : 'exit 0'));
    // A real pseudo-terminal exercises the same stdout check as the public install line. macOS's script gives up when
    // its input is the socket Node passes by default, so it reads an empty file.
    writeFileSync(join(s.box, 'input'), '');
    const input = openSync(join(s.box, 'input'), 'r');
    const r = spawnSync('/usr/bin/script', ['-q', '/dev/null', '/bin/sh', join(s.box, 'install.sh')], {
      env: installerEnv(s, dist, { TESS_TEST_SPOTIFY_RUNNING: '1' }),
      encoding: 'utf8', timeout: 30000, cwd: s.box, stdio: [input, 'pipe', 'pipe'],
    });
    closeSync(input);
    assert.ok(!r.error, r.error?.message);
    assert.match(r.stdout, /pause Spotify/i, r.stderr);
    assert.equal(r.stdout.match(/pause Spotify/gi).length, 1, 'ask just once');
    const seconds = text(join(s.tess, 'waits')).trim().split('\n').map(Number).reduce((a, b) => a + b, 0);
    if (pause) {
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.ok(seconds > 0 && seconds <= 15);
      assert.match(text(join(s.apps, 'xpui/index.html')), /spicetifyWrapper/);
      assert.ok(existsSync(join(s.state, 'version')));
    } else {
      assert.ok(seconds >= 120 && seconds <= 300, 'wait a few minutes before stopping');
      assert.match(r.stdout, /still playing/i);
      noApply(s);
      assert.ok(!existsSync(join(s.state, 'version')));
    }
  });
}
