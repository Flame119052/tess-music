// Uninstall must leave Spotify clean, or leave everything needed to repair it (#226). Sandbox only: a fake Spotify, a
// fake patcher, and fake launchctl/pgrep/osascript. Run: node tools/test-uninstall.mjs
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { spa, zip } from './spa.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const VERSION = '1.3.14.3042';
const JOBS = ['music.tess.guard', 'music.tess.wake', 'music.tess.mini', 'music.tess.rescue'];
const plist = (v) => `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.spotify.client</string><key>CFBundleShortVersionString</key><string>${v}</string></dict></plist>`;

function sandbox() {
  const box = mkdtempSync(join(tmpdir(), 'tess-uninstall-'));
  // names people really have: a space, an accent and an apostrophe in every path
  const at = (...p) => join(box, "Zoë's Mac", ...p);
  const s = {
    box, home: at('home'), tess: at('home/Tess'), config: at('home/config'), backup: at('home/state'), agents: at('home/Library/LaunchAgents'),
    bin: at('bin'), spotify: at('Spotify.app'), log: at('launchctl.log'), loaded: at('loaded'), running: at('spotify-running'), env: {},
  };
  s.apps = join(s.spotify, 'Contents/Resources/Apps');
  s.original = join(s.tess, `original-${VERSION}`);
  for (const d of [s.home, join(s.tess, 'bin/patcher'), s.original, s.backup, s.config, s.agents, s.bin, s.loaded, join(s.apps, 'xpui')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(s.spotify, 'Contents/Info.plist'), plist(VERSION));
  writeFileSync(join(s.apps, 'xpui/index.html'), 'spicetifyWrapper');
  writeFileSync(join(s.original, 'xpui.spa'), spa('stock from safety copy'));
  writeFileSync(join(s.original, 'login.spa'), spa('stock login'));
  writeFileSync(join(s.backup, 'xpui.spa'), spa('stock from backup'));
  writeFileSync(join(s.config, 'config-xpui.ini'), `[Backup]\nversion = ${VERSION}\nwith    = 2.46.4\n`);
  writeFileSync(join(s.tess, 'updater.env'), `SPOTIFY='${s.spotify.replaceAll("'", "'\\''")}'\n`);
  for (const job of JOBS) { writeFileSync(join(s.agents, `${job}.plist`), 'job'); writeFileSync(join(s.loaded, job), ''); }
  const script = (path, text) => { writeFileSync(path, `#!/bin/sh\n${text}`); chmodSync(path, 0o755); };
  script(join(s.tess, 'bin/patcher/tess-patcher'), `
echo "patcher $*" >> "$FAKE_LOG"
[ "$1" = linger ] && sleep 15
[ "$1" = swap-apps ] || exit 0
case "$FAKE_SWAP" in
  blocked) exit 3 ;;
  lies) cp "$3/xpui.spa" "$2/xpui.spa"; exit 0 ;;
esac
rm -rf "$2" && cp -R "$3" "$2"
[ "$FAKE_SWAP" = grumbles ] && exit 1
exit 0
`);
  script(join(s.bin, 'launchctl'), `
echo "$*" >> "$FAKE_LOG"
label=\${2##*/}
case "$1" in
  print) [ -f "$FAKE_LOADED/$label" ] || exit 113 ;;
  bootout) [ "$label" = "$FAKE_STUCK" ] && exit 5; rm -f "$FAKE_LOADED/$label" ;;
  bootstrap) [ -n "$FAKE_NO_BOOTSTRAP" ] && exit 5; l=\${3##*/}; : > "$FAKE_LOADED/\${l%.plist}" ;;
esac
exit 0
`);
  script(join(s.bin, 'pgrep'), '[ -f "$FAKE_RUNNING" ]\n');
  script(join(s.bin, 'osascript'), 'echo "osascript $*" >> "$FAKE_LOG"; [ -n "$FAKE_STUBBORN" ] || rm -f "$FAKE_RUNNING"; exit 0\n');
  writeFileSync(s.log, '');
  return s;
}
const uninstall = (s) => new Promise((resolve) => {
  writeFileSync(join(s.box, 'uninstall.sh'), readFileSync(join(root, 'installer/uninstall.sh')));
  execFile('/bin/sh', [join(s.box, 'uninstall.sh')], {
    encoding: 'utf8', timeout: 20000,
    env: {
      ...process.env, HOME: s.home, TESS_TEST: '1', TESS_WAIT: '1', TESS_HOME: s.tess, TESS_CONFIG: s.config, SPICETIFY_STATE: s.backup, TESS_SPOTIFY: s.spotify,
      TESS_LAUNCH_AGENTS: s.agents, FAKE_LOG: s.log, FAKE_LOADED: s.loaded, FAKE_RUNNING: s.running, PATH: `${s.bin}:${process.env.PATH}`, ...s.env,
    },
  }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, out: stdout + stderr }));
});
const loaded = (s) => JOBS.filter((j) => existsSync(join(s.loaded, j)));
const says = (s) => readFileSync(s.log, 'utf8');
const isClean = (apps) => existsSync(join(apps, 'xpui.spa')) && !existsSync(join(apps, 'xpui'));

function removed(s, r) {
  assert.equal(r.code, 0, r.out);
  assert.ok(!existsSync(s.tess), 'Tess is gone');
  assert.ok(!existsSync(s.config), 'its settings are gone');
  assert.deepEqual(loaded(s), [], 'no helper is left running');
  for (const job of JOBS) assert.ok(!existsSync(join(s.agents, `${job}.plist`)), `${job} is gone`);
}
function kept(s, r, advice, jobs = JOBS) {
  assert.notEqual(r.code, 0, 'a failure is an error');
  assert.doesNotMatch(r.out, /back to normal/);
  assert.match(r.out, advice);
  assert.ok(existsSync(s.original), 'the safety copy is kept');
  assert.ok(existsSync(join(s.config, 'config-xpui.ini')), 'settings are kept');
  assert.ok(existsSync(join(s.tess, 'bin/patcher')), 'the patcher folder is kept');
  assert.ok(!existsSync(join(s.tess, '.installing')) || s.busy, 'no lock of ours is left behind');
  for (const job of JOBS) assert.ok(existsSync(join(s.agents, `${job}.plist`)), `${job} is kept`);
  assert.deepEqual(loaded(s).sort(), [...jobs].sort(), 'helpers that ran before run again, and no others');
}
test('uninstall', { concurrency: 6 }, async (t) => {
  const it = (name, run) => t.test(name, async () => { const s = sandbox(); try { await run(s); } finally { rmSync(s.box, { recursive: true, force: true }); } });
  await Promise.all([
    it('puts back the safety copy, then removes Tess', async (s) => {
      const r = await uninstall(s);
      removed(s, r);
      assert.match(r.out, /back to normal/);
      assert.deepEqual(readFileSync(join(s.apps, 'xpui.spa')), spa('stock from safety copy'));
      assert.deepEqual(readFileSync(join(s.apps, 'login.spa')), spa('stock login'));
      assert.ok(isClean(s.apps));
    }),
    it('leaves an already clean Spotify untouched', async (s) => {
      rmSync(join(s.apps, 'xpui'), { recursive: true });
      writeFileSync(join(s.apps, 'xpui.spa'), 'newer stock');
      removed(s, await uninstall(s));
      assert.equal(readFileSync(join(s.apps, 'xpui.spa'), 'utf8'), 'newer stock');
      assert.doesNotMatch(says(s), /swap-apps/);
    }),
    it('Spotify was deleted: Tess still goes', async (s) => {
      rmSync(s.spotify, { recursive: true });
      const r = await uninstall(s);
      removed(s, r);
      assert.match(r.out, /isn't on this Mac/);
      assert.doesNotMatch(r.out, /back to normal/);
    }),
    it('Spotify is there but its interface folder is gone: the safety copy brings it back', async (s) => {
      rmSync(s.apps, { recursive: true });
      const r = await uninstall(s);
      removed(s, r);
      assert.match(r.out, /back to normal/);
      assert.deepEqual(readFileSync(join(s.apps, 'xpui.spa')), spa('stock from safety copy'));
    }),
    it('Spotify is there, its interface folder is gone and macOS blocks the change', async (s) => {
      rmSync(s.apps, { recursive: true });
      s.env.FAKE_SWAP = 'blocked';
      kept(s, await uninstall(s), /App Management/);
    }),
    ...[['has nothing inside', (s) => { rmSync(s.spotify, { recursive: true }); mkdirSync(s.spotify); }], ["can't be looked into", (s) => chmodSync(join(s.spotify, 'Contents'), 0)]]
      .map(([what, spoil]) => it(`a Spotify that is there but ${what} is not a deleted one`, async (s) => {
        spoil(s);
        try { kept(s, await uninstall(s), /[Rr]einstall/); } finally { if (existsSync(join(s.spotify, 'Contents'))) chmodSync(join(s.spotify, 'Contents'), 0o755); }
      })),
    it('a helper that will not stop', async (s) => {
      s.env.FAKE_STUCK = 'music.tess.wake';
      kept(s, await uninstall(s), /[Rr]estart your Mac/);
      assert.doesNotMatch(says(s), /swap-apps/);
    }),
    it("Tess's folder can't be written to", async (s) => {
      chmodSync(s.tess, 0o555);
      try {
        kept(s, await uninstall(s), /can't be written to/);
        assert.doesNotMatch(says(s), /swap-apps/);
      } finally { chmodSync(s.tess, 0o755); }
    }),
    it('helpers that cannot be started again are named', async (s) => {
      // uninstall.sh retries bootstrap 3 times per helper with `sleep 1`; keep all 3 retries without burning 9 s.
      writeFileSync(join(s.bin, 'sleep'), '#!/bin/sh\n[ "$1" = 1 ] && exec /bin/sleep 0.05\nexec /bin/sleep "$@"\n', { mode: 0o755 });
      s.env.FAKE_SWAP = 'blocked';
      s.env.FAKE_NO_BOOTSTRAP = '1';
      const r = await uninstall(s);
      kept(s, r, /App Management/, ['music.tess.rescue']);
      assert.match(r.out, /Turned off for now: automatic updates, the quick update check, Tess Mini\./);
    }),
    it('helpers that did start again are not reported as off', async (s) => {
      s.env.FAKE_SWAP = 'blocked';
      const r = await uninstall(s);
      assert.doesNotMatch(r.out, /Turned off/);
    }),
    it("a sandbox never reaches the person's own files", async (s) => {
      const person = join(s.box, 'person'), agents = join(person, 'Library/LaunchAgents'), theirs = join(person, 'Applications/Spotify.app/Contents/Resources/Apps');
      for (const d of [agents, join(theirs, 'xpui'), join(person, '.config/tess-patcher')]) mkdirSync(d, { recursive: true });
      for (const job of JOBS) writeFileSync(join(agents, `${job}.plist`), 'theirs');
      rmSync(s.spotify, { recursive: true });
      Object.assign(s.env, { HOME: person, TESS_LAUNCH_AGENTS: '' });
      const r = await uninstall(s);
      assert.equal(r.code, 0, r.out);
      assert.ok(!existsSync(s.tess), 'the sandbox is removed');
      for (const job of JOBS) assert.ok(existsSync(join(agents, `${job}.plist`)), `their ${job} stays`);
      assert.ok(existsSync(join(theirs, 'xpui')) && existsSync(join(person, '.config/tess-patcher')), 'their Spotify and settings stay');
      assert.doesNotMatch(says(s), /swap-apps/);
    }),
    ...['TESS_HOME', 'TESS_CONFIG', 'TESS_SPOTIFY'].map((name) => it(`a sandbox without ${name} does nothing`, async (s) => {
      s.env[name] = '';
      kept(s, await uninstall(s), /TESS_TEST needs/);
      assert.equal(says(s), '');
    })),
    it('Spotify was moved: the moved one is cleaned', async (s) => {
      mkdirSync(join(s.home, 'Applications'));
      s.env.TESS_APPLICATIONS = join(s.home, 'Applications');
      const moved = join(s.home, 'Applications/Spotify.app');
      renameSync(s.spotify, moved);
      removed(s, await uninstall(s));
      assert.ok(isClean(join(moved, 'Contents/Resources/Apps')));
    }),
    it('Spotify is on a drive that is not connected', async (s) => {
      s.env.TESS_SPOTIFY = '/Volumes/tess-test-no-such-drive/Spotify.app';
      kept(s, await uninstall(s), /[Cc]onnect/);
    }),
    it('an open Spotify is closed first', async (s) => {
      writeFileSync(s.running, '');
      removed(s, await uninstall(s));
      assert.match(says(s), /osascript[\s\S]*swap-apps/);
    }),
    it('Spotify will not close', async (s) => {
      writeFileSync(s.running, '');
      s.env.FAKE_STUBBORN = '1';
      kept(s, await uninstall(s), /[Qq]uit Spotify/);
      assert.doesNotMatch(says(s), /swap-apps/);
    }),
    it('macOS blocks the change', async (s) => {
      s.env.FAKE_SWAP = 'blocked';
      kept(s, await uninstall(s), /App Management/);
      assert.ok(existsSync(join(s.apps, 'xpui/index.html')), 'Spotify is as it was');
    }),
    it('the patcher says it worked but Spotify is still mixed', async (s) => {
      s.env.FAKE_SWAP = 'lies';
      kept(s, await uninstall(s), /still/);
    }),
    it('the patcher says it failed but Spotify is clean', async (s) => {
      s.env.FAKE_SWAP = 'grumbles';
      removed(s, await uninstall(s));
    }),
    it('the patcher is missing', async (s) => {
      rmSync(join(s.tess, 'bin/patcher/tess-patcher'));
      kept(s, await uninstall(s), /repair/);
    }),
    it('no copy for this Spotify version: nothing older is put back', async (s) => {
      writeFileSync(join(s.spotify, 'Contents/Info.plist'), plist('1.4.0.1'));
      kept(s, await uninstall(s), /[Rr]einstall/);
      assert.doesNotMatch(says(s), /swap-apps/);
    }),
    ...[['empty', (s) => writeFileSync(join(s.original, 'xpui.spa'), '')], ['mixed', (s) => mkdirSync(join(s.original, 'xpui'))], ['missing', (s) => rmSync(s.original, { recursive: true })],
      ['folder-shaped', (s) => { rmSync(join(s.original, 'xpui.spa')); mkdirSync(join(s.original, 'xpui.spa')); }]]
      .map(([what, spoil]) => it(`${what} safety copy: the patcher's backup of the same version is used`, async (s) => {
        spoil(s);
        removed(s, await uninstall(s));
        assert.deepEqual(readFileSync(join(s.apps, 'xpui.spa')), spa('stock from backup'));
        assert.ok(isClean(s.apps));
      })),
    // Spotify's sign-in app (#293): a copy without it must not count, or nobody could sign in afterwards.
    it('a safety copy without the sign-in app Spotify has: the backup that has it is used', async (s) => {
      mkdirSync(join(s.apps, 'login'));
      writeFileSync(join(s.apps, 'login/index.html'), 'sign in');
      rmSync(join(s.original, 'login.spa'));
      writeFileSync(join(s.backup, 'login.spa'), spa('stock login from backup'));
      removed(s, await uninstall(s));
      assert.deepEqual(readFileSync(join(s.apps, 'xpui.spa')), spa('stock from backup'));
      assert.deepEqual(readFileSync(join(s.apps, 'login.spa')), spa('stock login from backup'));
    }),
    it('no copy with the sign-in app Spotify has: nothing is changed', async (s) => {
      mkdirSync(join(s.apps, 'login'));
      writeFileSync(join(s.apps, 'login/index.html'), 'sign in');
      rmSync(join(s.original, 'login.spa'));
      kept(s, await uninstall(s), /[Rr]einstall/);
      assert.doesNotMatch(says(s), /swap-apps/);
    }),
    // Cut off, or a page without its script: switching either in leaves a blank window (#293).
    ...[['a cut-off player', 'xpui.spa', spa('x').subarray(0, 60)], ['a cut-off sign-in app', 'login.spa', spa('x').subarray(0, 60)],
      ['a sign-in page without its script', 'login.spa', zip({ 'index.html': '<html><body><script src="/login.js"></script></body></html>' })],
      ['a sign-in page cut off at its script tag', 'login.spa', zip({ 'index.html': '<html><body><script', 'login.js': 'x' })],
      ['a sign-in page cut off after a whole script', 'login.spa', zip({ 'index.html': '<html><body><script src="/login.js"></script><script', 'login.js': 'x' })]]
      .flatMap(([what, file, bytes]) => [
        it(`${what} in the safety copy: the patcher's backup is used`, async (s) => {
          writeFileSync(join(s.original, file), bytes);
          writeFileSync(join(s.backup, 'login.spa'), spa('stock login from backup'));
          removed(s, await uninstall(s));
          assert.deepEqual(readFileSync(join(s.apps, 'xpui.spa')), spa('stock from backup'));
          assert.deepEqual(readFileSync(join(s.apps, 'login.spa')), spa('stock login from backup'));
        }),
        it(`${what} in both copies: nothing is changed`, async (s) => {
          writeFileSync(join(s.original, file), bytes);
          writeFileSync(join(s.backup, file), bytes);
          kept(s, await uninstall(s), /[Rr]einstall/);
          assert.doesNotMatch(says(s), /swap-apps/);
        }),
      ]),
    it('a backup from another version is never used', async (s) => {
      writeFileSync(join(s.original, 'xpui.spa'), '');
      writeFileSync(join(s.config, 'config-xpui.ini'), '[Backup]\nversion = 1.3.9.2055\n');
      kept(s, await uninstall(s), /[Rr]einstall/);
      assert.doesNotMatch(says(s), /swap-apps/);
    }),
    ...[['a fresh', 0], ['an old', 60]].map(([age, minutes]) => it(`${age} lock with nothing running does not block`, async (s) => {
      const lock = join(s.tess, '.installing'), when = new Date(Date.now() - minutes * 60000);
      writeFileSync(lock, '');
      utimesSync(lock, when, when);
      removed(s, await uninstall(s));
    })),
    it('an update that is really running is not interrupted', async (s) => {
      writeFileSync(join(s.tess, 'updater.sh'), 'sleep 15\n');
      writeFileSync(join(s.tess, '.installing'), '');
      s.busy = true;
      const updater = spawn('/bin/sh', [join(s.tess, 'updater.sh')], { stdio: 'ignore', detached: true });
      try {
        kept(s, await uninstall(s), /updat/);
        assert.ok(existsSync(join(s.tess, '.installing')), 'its lock is left alone');
        assert.doesNotMatch(says(s), /swap-apps/);
      } finally { process.kill(-updater.pid); }
    }),
    it('a patcher that outlived its updater is not raced', async (s) => {
      const left = spawn(join(s.tess, 'bin/patcher/tess-patcher'), ['linger'], { stdio: 'ignore', detached: true, env: { ...process.env, FAKE_LOG: s.log } });
      try {
        kept(s, await uninstall(s), /updat/);
        assert.doesNotMatch(says(s), /swap-apps/);
      } finally { process.kill(-left.pid); }
    }),
    it('rescue is unloaded last, and only when Spotify is clean', async (s) => {
      removed(s, await uninstall(s));
      const log = says(s);
      assert.ok(log.indexOf('swap-apps') < log.indexOf('bootout') + log.slice(log.indexOf('bootout')).indexOf('music.tess.rescue'), 'rescue goes after the swap');
      assert.ok(log.search(/bootout \S*music\.tess\.guard/) < log.indexOf('swap-apps'), 'the updater goes before the swap');
    }),
    it('a failure never unloads rescue', async (s) => {
      s.env.FAKE_SWAP = 'blocked';
      kept(s, await uninstall(s), /App Management/);
      assert.doesNotMatch(says(s), /bootout \S*music\.tess\.rescue/);
    }),
    it('a helper that was turned off stays off after a failure', async (s) => {
      for (const job of ['music.tess.rescue', 'music.tess.mini']) rmSync(join(s.loaded, job));
      s.env.FAKE_SWAP = 'blocked';
      kept(s, await uninstall(s), /App Management/, ['music.tess.guard', 'music.tess.wake']);
      assert.doesNotMatch(says(s), /^enable/m);
    }),
    it('a live owner of the lock that no process check can see stops the removal', async (s) => {
      // An install from the public line is not one of the paths the process check knows, so only the lock says it runs.
      const owner = spawn('/bin/sleep', ['15'], { stdio: 'ignore' });
      try {
        const start = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(owner.pid)], { env: { ...process.env, TZ: 'UTC0', LC_ALL: 'C' }, encoding: 'utf8' }).trim().replace(/[ :]/g, '');
        const line = `installer:${owner.pid}:${start}:abc123\n`;
        writeFileSync(join(s.tess, '.installing'), line);
        s.busy = true;
        kept(s, await uninstall(s), /still installing, updating or removing/);
        assert.equal(readFileSync(join(s.tess, '.installing'), 'utf8'), line, 'its lock is left alone');
      } finally { owner.kill('SIGKILL'); }
    }),
    it('an older three-field marker is respected while its owner is alive and does not wedge after', async (s) => {
      const owner = spawn('/bin/sleep', ['15'], { stdio: 'ignore' });
      try {
        const line = `updater:${owner.pid}:abc123\n`;
        writeFileSync(join(s.tess, '.installing'), line);
        s.busy = true;
        kept(s, await uninstall(s), /still installing, updating or removing/);
        assert.equal(readFileSync(join(s.tess, '.installing'), 'utf8'), line, 'its lock is left alone');
      } finally { owner.kill('SIGKILL'); }
      // the same marker now names a dead process: the next removal is not wedged
      removed(s, await uninstall(s));
    }),
  ]);
});

test('the copy built into the installer is the same script', () => {
  const installer = readFileSync(join(root, 'installer/tess-install.sh'), 'utf8');
  const built = installer.split("<<'TESS_UNINSTALL'\n")[1].split('\nTESS_UNINSTALL\n')[0] + '\n';
  assert.equal(built, readFileSync(join(root, 'installer/uninstall.sh'), 'utf8'));
});
