// The real Windows installer, updater and uninstaller on a fake Spotify in a scratch folder, with the real patcher and
// a throwaway signing key. Nothing here touches a real Spotify.
// Run on Windows: node tools/test-windows.mjs
// Against a copy of a real Spotify instead of a fake one (install, then uninstall back byte for byte). The real one is
// only read: node tools/test-windows.mjs --copy "$env:APPDATA\Spotify"
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, workerData, parentPort } from 'node:worker_threads';
import { zip } from './spa.mjs';
import { writeThemePart } from './theme-part.mjs';
import { writeWindowsPackage } from './windows-package.mjs';

if (process.platform !== 'win32') { console.log('test-windows: skipped (needs Windows)'); process.exit(0); }
const root = fileURLToPath(new URL('..', import.meta.url));
const box = workerData ? join(workerData.parentBox, workerData.group) : mkdtempSync(join(tmpdir(), 'tess-win-'));
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const signFile = (file, sigFile) => writeFileSync(sigFile, sign(null, readFileSync(file), privateKey).toString('base64') + '\n');
const powershell = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];
const ask = (command) => execFileSync('powershell.exe', [...powershell, '-Command', command], { encoding: 'utf8' }).trim();
let passed = 0;
const check = async (name, body) => {
  try { await body(); } catch (error) { throw new Error(name, { cause: error }); }
  passed++;
  console.log(`${name} ... ok`);
};

// --- the release ---------------------------------------------------------------------------------------------------
// Build once. Workers read the same packages but publish into separate channels.
function buildFixtures() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
  const build = `${box}/build/`;
  mkdirSync(build, { recursive: true });
  const pkg = writeWindowsPackage({ root, build, publicKey: pub });
  const verifier = join(build, 'windows', 'tess-verify.exe');
  execFileSync('node', [join(root, 'tools/build.mjs')], { stdio: 'inherit' });
  const loader = readFileSync(join(root, 'theme/loader/loader.js'), 'utf8').replace('__TESS_PUBLIC_KEY__', pub);
  const css = readFileSync(join(root, 'theme/Tess/user.css'), 'utf8');
  const themeTar = (name, js) => {
    const dir = `${box}/theme-${name}/`;
    writeThemePart({ root, build: dir, loader, stamped: js, css });
    if (name === 'broken') writeFileSync(`${dir}Tess/theme.js`, '// no baseline\n');
    execFileSync('tar', ['-czf', '../' + name + '.tar.gz', 'Tess'], { cwd: dir });
    return join(box, `${name}.tar.gz`);
  };
  const themes = { one: themeTar('one', '// release one'), two: themeTar('two', '// release two'), broken: themeTar('broken', '') };
  return { privateKey, pkg, verifier, themes, systemRoot: process.env.SystemRoot };
}

const fixtures = workerData?.fixtures ?? buildFixtures();
const { privateKey, pkg, verifier, themes, systemRoot } = fixtures;
const dist = join(box, 'dist');
const channel = join(dist, 'dev', 'dist');
mkdirSync(channel, { recursive: true });
const publish = (rev, theme) => {
  const script = join(channel, 'tess-windows.ps1');
  cpSync(join(root, 'installer/windows/tess.ps1'), script);
  signFile(script, join(channel, 'tess-windows.sig'));
  const list = join(channel, 'components-windows.txt');
  const line = (name, file) => `${name} ${sha(file)} ${file} src-${basename(file)}`;
  writeFileSync(list, [line('patcher', pkg), line('theme', theme), line('script', script), `version 3.0.${rev}`, `rev ${rev}`, ''].join('\n'));
  signFile(list, join(channel, 'components-windows.sig'));
};

// --- a fake Spotify ------------------------------------------------------------------------------------------------
const stockFiles = (tag) => ({
  'xpui.spa': zip({ 'index.html': '<!DOCTYPE html><html><head><link href="xpui.css" rel="stylesheet"></head><body class="encore-dark-theme"><script defer src="xpui.js"></script></body></html>', 'xpui.js': `// player ${tag}`, 'xpui.css': '' }),
  'login.spa': zip({ 'index.html': '<!DOCTYPE html><html><head></head><body><script src="/login.js"></script></body></html>', 'login.js': `// sign in ${tag}`, 'login.css': '' }),
});
let count = 0;
function sandbox() {
  // spaces and a non-ASCII letter, as in many people's account folders
  const at = join(box, `pc ${++count} é`);
  const s = { at, spotify: join(at, 'Spotify'), home: join(at, 'Tess'), appdata: join(at, 'Roaming') };
  s.apps = join(s.spotify, 'Apps');
  s.files = stockFiles('v1');
  mkdirSync(s.apps, { recursive: true });
  for (const [name, bytes] of Object.entries(s.files)) writeFileSync(join(s.apps, name), bytes);
  // any program with a version number stands in for Spotify.exe
  cpSync(join(systemRoot, 'System32', 'notepad.exe'), join(s.spotify, 'Spotify.exe'));
  const version = ask(`$v=(Get-Item -LiteralPath '${join(s.spotify, 'Spotify.exe').replaceAll("'", "''")}').VersionInfo; '{0}.{1}.{2}.{3}' -f $v.FileMajorPart,$v.FileMinorPart,$v.FileBuildPart,$v.FilePrivatePart`);
  s.version = version;
  writeFileSync(join(s.spotify, 'prefs'), `app.last-launched-version="${version}.g0abc123"\n`);
  // someone's old Spicetify, which Tess must never move or delete
  s.sentinel = join(s.appdata, 'profile', '.spicetify', 'mine.txt');
  mkdirSync(join(s.appdata, 'profile', '.spicetify'), { recursive: true });
  writeFileSync(s.sentinel, 'mine');
  s.env = { ...process.env, TESS_TEST: '1', TESS_HOME: s.home, TESS_SPOTIFY: s.spotify, TESS_APPDATA: s.appdata, TESS_DIST_BASE: dist, TESS_CHANNEL: 'dev', TESS_VERIFY: verifier };
  delete s.env.TESS_TEST_TASK;
  s.run = (action, extra = {}) => {
    const script = action === 'install' ? join(channel, 'tess-windows.ps1') : join(s.home, 'tess.ps1');
    const r = spawnSync('powershell.exe', [...powershell, '-File', script, action], { env: { ...s.env, ...extra }, encoding: 'utf8' });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  s.ok = (action, extra) => { const r = s.run(action, extra); assert.equal(r.status, 0, `${action}\n${r.out}\n${s.log()}`); return r; };
  s.log = () => existsSync(join(s.home, 'state/update.log')) ? readFileSync(join(s.home, 'state/update.log'), 'utf8') : '';
  s.state = (name) => existsSync(join(s.home, 'state', name)) ? readFileSync(join(s.home, 'state', name), 'utf8') : '';
  return s;
}
const assertStock = (s, what, files = s.files) => {
  assert.deepEqual(readdirSync(s.apps).sort(), Object.keys(files).sort(), `${what}: Apps holds more or less than Spotify's own files`);
  for (const [name, bytes] of Object.entries(files)) assert.ok(readFileSync(join(s.apps, name)).equals(bytes), `${what}: ${name} is not byte for byte`);
  assert.deepEqual(readdirSync(s.spotify).filter((n) => n.startsWith('Apps.')), [], `${what}: left-over folders beside Apps`);
};
const themeIn = (s) => readFileSync(join(s.apps, 'xpui/extensions/theme.js'), 'utf8');
const assertTess = (s, release) => {
  assert.match(readFileSync(join(s.apps, 'xpui/index.html'), 'utf8'), /spicetifyWrapper/);
  assert.match(themeIn(s), new RegExp(`release ${release}`));
  assert.ok(existsSync(join(s.apps, 'login/index.html')), 'the sign-in screen is still there');
};
// Holds a file open the way a running program does: others may read it, nobody may move its folder.
async function hold(file) {
  const child = spawn('powershell.exe', [...powershell, '-Command', `$f=[IO.File]::Open('${file.replaceAll("'", "''")}','Open','Read','Read'); Write-Host held; Start-Sleep 600`]);
  await new Promise((resolve, reject) => { child.stdout.on('data', (d) => String(d).includes('held') && resolve()); child.on('exit', () => reject(new Error('could not hold the file'))); });
  return async () => { const gone = new Promise((r) => child.on('exit', r)); child.kill(); await gone; };
}

const stub = readFileSync(join(root, 'installer/install.ps1'), 'utf8');
const pin = /^ {2}\$pin = '([0-9a-f]{64})'/m.exec(stub)[1];
// The install line as people run it: the script's text piped to iex.
const line = (s, extra) => {
  const r = spawnSync('powershell.exe', [...powershell, '-Command', `Get-Content -LiteralPath '${join(root, 'installer/install.ps1')}' -Raw | Invoke-Expression`], { env: { ...s.env, ...extra }, encoding: 'utf8' });
  return r.stdout + r.stderr;
};

async function refusals() {
  await check('install line: the pinned checker refuses an installer signed with another key', () => {
    const s = sandbox();
    const out = line(s, { TESS_TEST_VERIFIER: join(root, 'installer/verify', pin), TESS_TEST_PIN: pin });
    assert.match(out, /did not pass its signature check/);
    assertStock(s, 'refused install');
  });
  await check('install line: a checker that does not match its pin is never run', () => {
    const s = sandbox();
    assert.match(line(s, { TESS_TEST_VERIFIER: verifier, TESS_TEST_PIN: pin }), /does not match its pinned checksum/);
    assertStock(s, 'refused checker');
  });

  await check('install line: a checker Windows cannot start counts as a failed check', () => {
    const s = sandbox();
    const dud = join(box, 'dud.exe');
    writeFileSync(dud, 'not a program');
    assert.match(line(s, { TESS_TEST_VERIFIER: dud, TESS_TEST_PIN: sha(dud) }), /did not pass its signature check/);
    assertStock(s, 'unstartable checker');
  });
  await check('install: prefs from another build of the same version are refused', () => {
    const s = sandbox();
    writeFileSync(join(s.spotify, 'prefs'), `app.last-launched-version="${s.version.replace(/\d+$/, (n) => +n + 1)}.g0abc123"\n`);
    const r = s.run('install');
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /Open Spotify once/);
    assertStock(s, 'stale prefs');
  });
  await check('install: a Spotify changed by another tool is refused, untouched', () => {
    const s = sandbox();
    rmSync(join(s.apps, 'xpui.spa'));
    mkdirSync(join(s.apps, 'xpui'));
    writeFileSync(join(s.apps, 'xpui', 'index.html'), 'someone else');
    const r = s.run('install');
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /changed by Spicetify or another tool/);
    assert.equal(readFileSync(join(s.apps, 'xpui', 'index.html'), 'utf8'), 'someone else');
  });
}

async function lifecycle() {
  const pc = sandbox();
  await check('install line: a whole install', () => {
    const out = line(pc, { TESS_TEST_VERIFIER: verifier, TESS_TEST_PIN: sha(verifier) });
    assert.match(out, /Tess is installed/, out);
    assertTess(pc, 'one');
    for (const [name, bytes] of Object.entries(pc.files)) assert.ok(readFileSync(join(pc.home, `original-${pc.version}`, name)).equals(bytes), 'safety copy');
    assert.ok(existsSync(join(pc.home, 'tess.cmd')));
    assert.equal(readFileSync(pc.sentinel, 'utf8'), 'mine');
  });
  await check('tess.cmd status', () => {
    const out = execFileSync('cmd.exe', ['/d', '/c', 'call', join(pc.home, 'tess.cmd'), 'status'], { env: pc.env, encoding: 'utf8' });
    assert.match(out, /Release: {2}3\.0\.1 \(dev\)/);
    assert.match(out, /with Tess/);
  });
  await check('update: an open Spotify is left alone, and finishes once closed', () => {
    publish(2, themes.two);
    pc.ok('update', { TESS_TEST_SPOTIFY_RUNNING: '1' });
    assertTess(pc, 'one');
    assert.match(pc.log(), /waiting for Spotify to close/);
    pc.ok('update');
    assertTess(pc, 'two');
  });
  await check('update: an older release is refused', () => {
    publish(1, themes.one);
    pc.ok('update');
    assertTess(pc, 'two');
    assert.match(pc.log(), /older than the one already installed/);
    publish(2, themes.two);
  });
  await check('update: a release that cannot be applied leaves Spotify as it was, and is tried once', () => {
    const before = themeIn(pc);
    publish(3, themes.broken);
    assert.equal(pc.run('update').status, 1);
    assert.equal(themeIn(pc), before);
    pc.ok('update');
    publish(4, themes.two);
    pc.ok('update');
    assertTess(pc, 'two');
  });
  await check('update: Spotify replacing itself gets Tess back, and its new files are the ones kept', () => {
    pc.files = stockFiles('v2');
    for (const [name, bytes] of Object.entries(pc.files)) writeFileSync(join(pc.apps, name), bytes);
    pc.ok('update');
    assertTess(pc, 'two');
    assert.ok(readFileSync(join(pc.home, `original-${pc.version}`, 'xpui.spa')).equals(pc.files['xpui.spa']));
  });
  await check('update: a switch cut off between its two renames is put back, even offline', () => {
    renameSync(pc.apps, `${pc.apps}.tess-old`);
    pc.ok('update', { TESS_DIST_BASE: join(box, 'nowhere') });
    assertTess(pc, 'two');
  });
  await check('update: an empty Apps made after a cut-off switch gives way to the original', () => {
    renameSync(pc.apps, `${pc.apps}.tess-old`);
    mkdirSync(pc.apps);
    pc.ok('update', { TESS_DIST_BASE: join(box, 'nowhere') });
    assertTess(pc, 'two');
  });
  await check('repair: puts a cut-off switch back before it needs the network', () => {
    renameSync(pc.apps, `${pc.apps}.tess-old`);
    assert.equal(pc.run('repair', { TESS_DIST_BASE: join(box, 'nowhere'), TESS_VERIFY: '' }).status, 1);
    assertTess(pc, 'two');
  });
  await check('update: Tess cut off while replacing its own patcher recovers', () => {
    const patcher = join(pc.home, 'bin', 'patcher');
    renameSync(patcher, `${patcher}.old`);
    pc.ok('update');
    assert.ok(existsSync(join(patcher, 'tess-patcher.exe')));
  });
  await check('uninstall: refused while Spotify holds its files, with nothing removed', async () => {
    const release = await hold(join(pc.apps, 'xpui/index.html'));
    try {
      assert.equal(pc.run('uninstall').status, 1);
      assertTess(pc, 'two');
      assert.ok(existsSync(join(pc.home, 'tess.ps1')));
    } finally { await release(); }
  });
  await check('uninstall: stock files byte for byte, Tess gone, Spicetify untouched', () => {
    pc.ok('uninstall');
    assertStock(pc, 'uninstall');
    assert.equal(existsSync(pc.home), false);
    assert.equal(existsSync(join(pc.appdata, 'tess-patcher')), false);
    assert.equal(readFileSync(pc.sentinel, 'utf8'), 'mine');
  });
}

async function interruptedInstalls() {
  publish(5, themes.one);
  await check('install: a blocked write changes nothing', () => {
    const s = sandbox();
    execFileSync('icacls', [s.apps, '/deny', '*S-1-1-0:(WD,AD)'], { stdio: 'ignore' });
    try {
      const r = s.run('install');
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /not letting Tess change/);
      assertStock(s, 'blocked write');
    } finally { execFileSync('icacls', [s.apps, '/remove:d', '*S-1-1-0'], { stdio: 'ignore' }); }
  });
  await check('install: a file held open makes the switch fail with nothing changed', async () => {
    const s = sandbox();
    const release = await hold(join(s.apps, 'xpui.spa'));
    try {
      assert.equal(s.run('install').status, 1);
    } finally { await release(); }
    assertStock(s, 'held file');
  });
  await check('install: failure partway leaves Spotify as it was', () => {
    publish(6, themes.broken);
    const s = sandbox();
    const r = s.run('install');
    assert.equal(r.status, 1, r.out);
    assertStock(s, 'failed apply');
    publish(7, themes.one);
  });
  await check('uninstall after Spotify updated itself keeps the new files', () => {
    const s = sandbox();
    s.ok('install');
    s.files = stockFiles('v3');
    for (const [name, bytes] of Object.entries(s.files)) writeFileSync(join(s.apps, name), bytes);
    s.ok('uninstall');
    assertStock(s, 'uninstall of a mixed folder');
  });
  await check('guard: dot-sourced does nothing; a checkout copy refuses', () => {
    const script = join(root, 'installer/windows/tess.ps1');
    const env = { ...process.env };
    delete env.TESS_TEST; delete env.TESS_REAL_INSTALL;
    const dot = spawnSync('powershell.exe', [...powershell, '-Command', `. '${script}'`], { env, encoding: 'utf8' });
    assert.match(dot.stdout, /dot-sourced, so it did nothing/);
    const run = spawnSync('powershell.exe', [...powershell, '-File', script, 'uninstall'], { env, encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stdout, /git checkout/);
  });
}

async function scheduledTasks() {
  await check('scheduled task: a failed first install leaves none behind', () => {
    publish(8, themes.broken);
    const s = sandbox();
    const task = `TessTestFail-${process.pid}`;
    s.env.TESS_TEST_TASK = task;
    try {
      assert.equal(s.run('install').status, 1);
      assert.equal(ask(`[bool](Get-ScheduledTask -TaskName '${task}' -ErrorAction SilentlyContinue)`), 'False');
      assertStock(s, 'failed first install');
    } finally { ask(`Unregister-ScheduledTask -TaskName '${task}' -Confirm:$false -ErrorAction SilentlyContinue; 'done'`); }
    publish(9, themes.one);
  });
  await check('scheduled task: registered, runs the updater, removed by uninstall', async () => {
    const s = sandbox();
    const task = `TessTest-${process.pid}`;
    s.env.TESS_TEST_TASK = task;
    const registered = () => ask(`[bool](Get-ScheduledTask -TaskName '${task}' -ErrorAction SilentlyContinue)`) === 'True';
    try {
      s.ok('install');
      assert.ok(registered(), 'task registered');
      for (const [name, bytes] of Object.entries(s.files)) writeFileSync(join(s.apps, name), bytes); // Spotify "updated"
      ask(`Start-ScheduledTask -TaskName '${task}'`);
      for (let i = 0; i < 90 && !/applied to Spotify/.test(s.log()); i++) await new Promise((r) => setTimeout(r, 1000));
      assert.match(s.log(), /applied to Spotify/, ask(`Get-ScheduledTaskInfo -TaskName '${task}' | Out-String`));
      assertTess(s, 'one');
      s.ok('uninstall');
      assert.equal(registered(), false);
    } finally { ask(`Unregister-ScheduledTask -TaskName '${task}' -Confirm:$false -ErrorAction SilentlyContinue; 'done'`); }
  });
}

const groups = { refusals, lifecycle, interruptedInstalls, scheduledTasks };
function runGroup(group) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { group, parentBox: box, fixtures } });
    let count;
    worker.once('message', n => { count = n; });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code === 0 && count > 0) resolve(count);
      else reject(new Error(`${group} exited with code ${code}, completed checks: ${count}`));
    });
  });
}

try {
  if (process.argv[2] === '--copy') {
    publish(1, themes.one);
    const source = process.argv[3];
    const s = sandbox();
    rmSync(s.spotify, { recursive: true, force: true });
    mkdirSync(s.apps, { recursive: true });
    // Only the program and its interface: no account data, no caches. Of prefs, only the version line.
    for (const name of readdirSync(source)) if (/^(spotify\.(exe|dll)|v8_context_snapshot.*\.bin)$/i.test(name)) cpSync(join(source, name), join(s.spotify, name));
    for (const name of readdirSync(join(source, 'Apps'))) if (name.endsWith('.spa')) cpSync(join(source, 'Apps', name), join(s.apps, name));
    const line = readFileSync(join(source, 'prefs'), 'utf8').split(/\r?\n/).find((l) => l.startsWith('app.last-launched-version='));
    writeFileSync(join(s.spotify, 'prefs'), `${line}\n`);
    s.files = Object.fromEntries(readdirSync(s.apps).map((n) => [n, readFileSync(join(s.apps, n))]));
    await check(`copy of a real Spotify (${line}): install`, () => { s.ok('install'); assertTess(s, 'one'); });
    await check('copy of a real Spotify: uninstall gives back its files byte for byte', () => { s.ok('uninstall'); assertStock(s, 'uninstall'); });
    console.log(`test-windows: ${passed} checks passed on the copy`);
  } else if (workerData) {
    publish(1, themes.one);
    await groups[workerData.group]();
    parentPort.postMessage(passed);
  } else {
    // Let every group clean up its files and scheduled tasks before removing the shared packages.
    const results = await Promise.allSettled(Object.keys(groups).map(runGroup));
    const failed = results.filter(r => r.status === 'rejected');
    if (failed.length) throw new AggregateError(failed.map(r => r.reason), 'Windows checks failed');
    console.log(`test-windows: ${results.reduce((n, r) => n + r.value, 0)} checks passed`);
  }
} finally {
  try { rmSync(box, { recursive: true, force: true }); } catch {}
}
