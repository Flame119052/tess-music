#!/usr/bin/env node
// Local-first dev loop for Tess Music: iterate in seconds from this checkout,
// then push to GitHub once everything works end-to-end on your Mac.
//
// Usage:
//   node tools/dev.mjs [status]          Show local dev state (branch, Spotify CDP, Mini)
//   node tools/dev.mjs theme [--watch]   Build theme/Tess/src/* and hot-load into running Spotify
//   node tools/dev.mjs mini              Compile local Tess Mini (.build/dev-mini/) and restart it
//   node tools/dev.mjs restore           Switch back from local dev Mini to ~/Applications/Tess Mini.app
//   node tools/dev.mjs worker [--dev]    Run local Worker tests (or --dev for wrangler dev)
//   node tools/dev.mjs all               Run theme + mini in one pass
//   node tools/dev.mjs check             Run full pre-push verification gate locally
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, watch, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TESS_HOME = join(homedir(), 'Library', 'Application Support', 'Tess');
const DEV_MINI_APP = join(ROOT, '.build', 'dev-mini', 'Tess Mini.app');
const INSTALLED_MINI_APP = join(homedir(), 'Applications', 'Tess Mini.app');

const args = process.argv.slice(2);
const cmd = args[0] && !args[0].startsWith('-') ? args[0] : 'status';
const flags = new Set(args.filter((a) => a.startsWith('-')));

function run(bin, argv, opts = {}) {
  return execFileSync(bin, argv, { cwd: ROOT, stdio: 'inherit', ...opts });
}

function capture(bin, argv, opts = {}) {
  try {
    return execFileSync(bin, argv, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
  } catch {
    return '';
  }
}

async function cdpReady() {
  try {
    const res = await fetch('http://127.0.0.1:9222/json/list', { signal: AbortSignal.timeout(800) });
    return res.ok;
  } catch {
    return false;
  }
}

async function miniRunning() {
  const out = capture('pgrep', ['-af', 'TessMini']);
  if (!out) return null;
  const line = out.split('\n')[0] || '';
  const isDev = line.includes('.build/dev-mini');
  return { line, isDev };
}

async function showStatus() {
  const branch = capture('git', ['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown';
  const sha = capture('git', ['rev-parse', '--short', 'HEAD']) || 'unknown';
  const dirty = capture('git', ['status', '--short']);
  const cdp = await cdpReady();
  const mini = await miniRunning();
  const installedVer = existsSync(join(TESS_HOME, 'state', 'version'))
    ? readFileSync(join(TESS_HOME, 'state', 'version'), 'utf8').trim()
    : 'not installed';

  console.log(`Tess local dev (${ROOT.replace(/\/$/, '')})`);
  console.log(`  git:      ${branch} @ ${sha}${dirty ? ` (${dirty.split('\n').length} modified)` : ' (clean)'}`);
  console.log(`  installed:${installedVer}`);
  console.log(`  Spotify:  ${cdp ? 'DevTools ready on :9222' : 'DevTools not open (run: node tools/dev.mjs theme --launch)'}`);
  console.log(`  Mini:     ${mini ? (mini.isDev ? 'local dev build' : 'installed app') : 'not running'}`);
}

async function doTheme() {
  if (flags.has('--launch')) {
    console.log('Restarting Spotify with --remote-debugging-port=9222…');
    capture('osascript', ['-e', 'tell application "Spotify" to quit']);
    await new Promise((r) => setTimeout(r, 1200));
    run('open', ['-a', 'Spotify', '--args', '--remote-debugging-port=9222']);
    for (let i = 0; i < 20; i++) {
      if (await cdpReady()) break;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  if (!(await cdpReady())) {
    console.error('Spotify DevTools (:9222) is not open. Run:\n  node tools/dev.mjs theme --launch');
    process.exit(1);
  }
  const reload = () => {
    run('node', [join(ROOT, 'tools', 'hot.mjs')]);
    run('node', ['--check', join(ROOT, 'theme', 'Tess', 'theme.js')]);
  };
  reload();
  if (flags.has('--watch')) {
    console.log('Watching theme/Tess/src/ for changes (Ctrl-C to stop)…');
    let timer = null;
    watch(join(ROOT, 'theme', 'Tess', 'src'), { recursive: true }, (_ev, file) => {
      if (!file || file.startsWith('.')) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        console.log(`\n[${new Date().toLocaleTimeString()}] changed ${file} → hot-reloading…`);
        try { reload(); } catch (err) { console.error(err.message); }
      }, 150);
    });
  }
}

async function doMini() {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  const contents = join(DEV_MINI_APP, 'Contents');
  const macos = join(contents, 'MacOS');
  mkdirSync(macos, { recursive: true });
  console.log(`Compiling local Tess Mini (${arch})…`);
  run('swiftc', [
    '-O', '-parse-as-library',
    '-target', `${arch}-apple-macos13.0`,
    join(ROOT, 'mini', 'MiniGate.swift'),
    join(ROOT, 'mini', 'TessMini.swift'),
    '-o', join(macos, 'TessMini'),
  ]);
  const plist = readFileSync(join(ROOT, 'mini', 'Info.plist'), 'utf8').replace('__VERSION__', '0.0.0-dev');
  writeFileSync(join(contents, 'Info.plist'), plist);
  capture('pkill', ['-x', 'TessMini']);
  await new Promise((r) => setTimeout(r, 400));
  run('open', ['-n', DEV_MINI_APP]);
  console.log(`Launched local dev Tess Mini from ${DEV_MINI_APP}. Run 'node tools/dev.mjs restore' when done.`);
}

async function doRestore() {
  capture('pkill', ['-x', 'TessMini']);
  await new Promise((r) => setTimeout(r, 400));
  if (existsSync(INSTALLED_MINI_APP)) {
    run('open', [INSTALLED_MINI_APP]);
    console.log(`Restored signed installed Tess Mini from ${INSTALLED_MINI_APP}.`);
  } else {
    console.log('Stopped local dev Tess Mini (no installed Tess Mini found).');
  }
}

async function doWorker() {
  if (flags.has('--dev')) {
    console.log('Starting local Cloudflare Worker dev server (Ctrl-C to stop)…');
    const child = spawn('npx', ['-y', 'wrangler@4', 'dev'], { cwd: join(ROOT, 'inbox'), stdio: 'inherit' });
    await new Promise((resolve) => child.on('exit', resolve));
    return;
  }
  run('node', ['--check', join(ROOT, 'inbox', 'worker.js')]);
  run('node', [join(ROOT, 'tools', 'test-inbox.mjs')]);
  run('node', [join(ROOT, 'tools', 'test-inbox-support.mjs')]);
}

async function doCheck() {
  const cleanEnv = { ...process.env };
  delete cleanEnv.ANTIGRAVITY_SOURCE_METADATA;
  console.log('Running full local pre-push check…');
  run('node', [join(ROOT, 'tools', 'build.mjs')], { env: cleanEnv });
  run('node', ['--check', join(ROOT, 'theme', 'Tess', 'theme.js')], { env: cleanEnv });
  run('node', ['--check', join(ROOT, 'inbox', 'worker.js')], { env: cleanEnv });
  run('node', [join(ROOT, 'tools', 'test-inbox-support.mjs')], { env: cleanEnv });
  run('node', [join(ROOT, 'tools', 'test-inbox.mjs')], { env: cleanEnv });
  run('node', [join(ROOT, 'tools', 'test-updater.mjs')], { env: cleanEnv });
  run('/bin/bash', [join(ROOT, 'tools', 'check-safety.sh')], { env: cleanEnv });
  console.log('\nAll local pre-push checks passed. Ready for a single push to GitHub.');
}

switch (cmd) {
  case 'status':
    await showStatus();
    break;
  case 'theme':
  case 'hot':
    await doTheme();
    break;
  case 'mini':
    await doMini();
    break;
  case 'restore':
    await doRestore();
    break;
  case 'worker':
    await doWorker();
    break;
  case 'all':
    await doTheme();
    await doMini();
    break;
  case 'check':
    await doCheck();
    break;
  default:
    console.error(`Unknown command: ${cmd}\nRun: node tools/dev.mjs [status|theme|mini|worker|all|check|restore]`);
    process.exit(1);
}
