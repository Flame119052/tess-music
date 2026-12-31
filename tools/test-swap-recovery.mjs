// Kill the real patcher between the steps of its swap, then prove the next attempt restores the sandboxed Spotify Apps.
// The swap lives in tess-patcher (#108): macOS denies /usr/bin/ditto under /bin/zsh, so a shell can no longer do it.
// Usage: node tools/test-swap-recovery.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, symlinkSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spa } from './spa.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const box = mkdtempSync(join(tmpdir(), 'tess-swap-test-'));
const bin = join(box, 'tess-patcher');
const apps = join(box, 'Spotify.app', 'Contents', 'Resources', 'Apps');
const staged = join(box, 'staged');
// Restore and swap-apps take only whole archives, so these are real ones.
const original = spa('original Spotify interface');
const replacement = spa('replacement interface');

const config = join(box, 'config');
const state = join(box, 'state');
const env = { ...process.env, HOME: box, SPICETIFY_CONFIG: config, SPICETIFY_STATE: state,
  TESS_TEST: '1', TESS_HOME: join(box, 'tess'), TESS_CONFIG: config, TESS_SPOTIFY: join(box, 'Spotify.app') };

const runSwap = (src) => {
  try {
    execFileSync(bin, ['swap-apps', apps, src], { env, stdio: 'pipe' });
    return 0;
  } catch (e) {
    return e.status ?? 1;
  }
};

try {
  execFileSync('go', ['build', '-o', bin, '.'], { cwd: join(root, 'patcher') });
  mkdirSync(apps, { recursive: true });
  mkdirSync(staged, { recursive: true });
  // swap-apps only takes a real-shaped Spotify bundle: the path check reads the identifier before it moves anything.
  writeFileSync(join(box, 'Spotify.app', 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.spotify.client</string></dict></plist>
`);
  writeFileSync(join(apps, 'xpui.spa'), original);
  writeFileSync(join(staged, 'xpui.spa'), replacement);
  // A FIFO blocks inside the copy (opening it waits for a writer), so the kill lands in the middle of the copy with
  // Apps still untouched — the same window a real crash or a full disk falls into.
  execFileSync('mkfifo', [join(staged, 'zz-fifo')]);

  const child = spawn(bin, ['swap-apps', apps, staged], { env, stdio: 'ignore' });
  const deadline = Date.now() + 10000;
  while (!existsSync(`${apps}.tess-new`) && Date.now() < deadline) {
    // spin: the copy has started once the new folder appears beside Apps
  }
  assert.ok(existsSync(`${apps}.tess-new`), 'the swap started and copied beside Spotify, not into it');
  child.kill('SIGKILL');
  await new Promise((resolve) => child.on('close', resolve));
  assert.deepEqual(readFileSync(join(apps, 'xpui.spa')), original, 'a kill during the copy left Spotify exactly as it was');
  assert.ok(existsSync(`${apps}.tess-new`), 'the killed run left its half-made folder beside Spotify');

  // The next run, whose own staged copy is gone, must still put Spotify's folder back and then fail cleanly.
  assert.notEqual(runSwap(join(box, 'missing')), 0, 'a missing staged folder is still a failure');
  assert.deepEqual(readFileSync(join(apps, 'xpui.spa')), original, 'the next run left Spotify exactly as it was');
  assert.ok(!existsSync(`${apps}.tess-new`), 'the next run cleared the half-made folder');

  // And a good staged folder finishes the job.
  rmSync(join(staged, 'zz-fifo'));
  assert.equal(runSwap(staged), 0, 'a good staged folder swaps in');
  assert.deepEqual(readFileSync(join(apps, 'xpui.spa')), replacement, 'the replacement is in place');
  for (const leftover of [`${apps}.tess-old`, `${apps}.tess-new`]) {
    assert.ok(!existsSync(leftover), `no leftover at ${leftover}`);
  }

  // The exact state a kill between the two renames leaves: Apps gone, the original in .tess-old, a partial copy.
  renameSync(apps, `${apps}.tess-old`);
  mkdirSync(`${apps}.tess-new`, { recursive: true });
  writeFileSync(join(`${apps}.tess-new`, 'xpui.spa'), 'partial interface\n');
  assert.notEqual(runSwap(join(box, 'missing')), 0, 'a failed replacement remains a failure');
  assert.deepEqual(readFileSync(join(apps, 'xpui.spa')), replacement, 'the next run restored Apps from .tess-old');
  assert.equal(runSwap(staged), 0, 'the run after that swaps the good copy in');
  assert.deepEqual(readFileSync(join(apps, 'xpui.spa')), replacement);

  // The old Apply switched in the raw files first. A failed overlay then left
  // an incomplete player live even though the command reported a failure.
  const theme = join(config, 'Themes/Tess');
  const raw = join(state, 'Raw/xpui');
  const themed = join(state, 'Themed/xpui');
  for (const dir of [theme, raw, themed]) mkdirSync(dir, { recursive: true });
  cpSync(join(root, 'patcher/prebuilt/spicetify-2.46.4/jsHelper'), join(box, 'jsHelper'), { recursive: true });
  writeFileSync(join(state, 'xpui.spa'), original);
  writeFileSync(join(raw, 'index.html'), '<html><body>spicetifyWrapper</body></html>');
  writeFileSync(join(theme, 'theme.js'), 'TESS_BASELINE sandbox');
  writeFileSync(join(theme, 'user.css'), 'body { color: red; }');
  writeFileSync(join(theme, 'color.ini'), '[base]\ntext=123456\n');
  writeFileSync(join(box, 'prefs'), 'app.last-launched-version=1.3.9.2055\n');
  writeFileSync(join(config, 'config-xpui.ini'), `[Setting]
spotify_path=${join(apps, '..')}
prefs_path=${join(box, 'prefs')}
current_theme=Tess
color_scheme=base
inject_theme_js=1
inject_css=1
replace_colors=1
check_spicetify_update=0
[Backup]
with=Dev
version=1.3.9.2055
`);
  const patch = action => execFileSync(bin, [action, '--no-restart'], { env, stdio: 'pipe' });
  const broken = join(themed, 'broken.js');
  symlinkSync(join(box, 'no-such-file'), broken);
  assert.throws(() => patch('apply'), 'the unreadable overlay must stop apply');
  assert.deepEqual(readFileSync(join(apps, 'xpui.spa')), replacement, 'failed apply kept the original');
  unlinkSync(broken);
  // A nonempty HTML page or loader alone is insufficient. Neither case may
  // displace stock Spotify when the page cannot actually start the loader.
  writeFileSync(join(raw, 'index.html'), '<html><body>spicetifyWrapper');
  assert.throws(() => patch('apply'), 'an unlinked loader must stop apply');
  assert.deepEqual(readFileSync(join(apps, 'xpui.spa')), replacement);
  writeFileSync(join(raw, 'index.html'), '<html><body>spicetifyWrapper</body></html>');
  writeFileSync(join(theme, 'theme.js'), 'truncated loader');
  assert.throws(() => patch('apply'), 'a missing baseline must stop apply');
  assert.deepEqual(readFileSync(join(apps, 'xpui.spa')), replacement);
  writeFileSync(join(theme, 'theme.js'), 'TESS_BASELINE sandbox');
  patch('apply');
  assert.equal(readFileSync(join(apps, 'xpui/extensions/theme.js'), 'utf8'), 'TESS_BASELINE sandbox');
  assert.equal(readFileSync(join(apps, 'xpui/user.css'), 'utf8'), 'body { color: red; }');
  // The same inputs must give the same files after retry. This lets interrupted
  // runs be checked byte for byte against a complete replacement.
  const colors = readFileSync(join(apps, 'xpui/colors.css'));
  patch('apply');
  assert.ok(colors.equals(readFileSync(join(apps, 'xpui/colors.css'))), 'retry changed the generated stylesheet');
  const metadata = join(apps, 'xpui/spicetify-config.json');
  rmSync(metadata);
  mkdirSync(metadata);
  assert.throws(() => patch('refresh'), 'a failed configuration write must stop a staged refresh');
  patch('restore');
  assert.deepEqual(readFileSync(join(apps, 'xpui.spa')), original);
  assert.ok(!existsSync(join(apps, 'xpui')));
  console.log('swap recovery passed (kill during copy, legacy recovery, failed overlay, real apply and restore)');
} finally {
  rmSync(box, { recursive: true, force: true });
}
