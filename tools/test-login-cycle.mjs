// The real patcher on a fake Spotify (#293): backup, apply, refresh and restore, then uninstall from each of its two
// copies. Every original archive comes back byte for byte, the sign-in screen is styled only by apply and the staged
// refresh, and a backup that lost the sign-in app is refused. Nothing here touches a real Spotify.
// Run: node tools/test-login-cycle.mjs   (the uninstall cases need /bin/zsh, so they run on macOS)
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const VERSION = '1.3.9.2055';

// A zip with stored entries: enough for an .spa, without needing a zip tool.
const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const body = [], dir = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), data = Buffer.from(text);
    const head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt32LE(crc(data), 14);
    head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt32LE(crc(data), 16);
    entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(at, 42);
    body.push(head, n, data); dir.push(entry, n);
    at += 30 + n.length + data.length;
  }
  const end = Buffer.alloc(22), count = dir.length / 2;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
  end.writeUInt32LE(Buffer.concat(dir).length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, ...dir, end]);
}

const PAGE = '<!DOCTYPE html><html><head><title>Sign in</title></head><body><script src="/login.js"></script></body></html>';
const STOCK = {
  'xpui.spa': zip({ 'index.html': '<!DOCTYPE html><html><head><link href="xpui.css" rel="stylesheet"></head><body class="encore-dark-theme"><script defer src="xpui.js"></script></body></html>', 'xpui.js': '', 'xpui.css': '' }),
  'login.spa': zip({ 'index.html': PAGE, 'login.js': '', 'login.css': '' }),
  'extra.spa': zip({ 'index.html': 'another part of Spotify' }),
};
const SHEET = '.App[data-testid="login-app"]{color:#fff}\n';

const box = mkdtempSync(join(tmpdir(), 'tess-login-cycle-'));
try {
  const bin = join(box, 'patcher');
  mkdirSync(bin);
  execFileSync('go', ['build', '-o', join(bin, 'tess-patcher'), '.'], { cwd: join(root, 'patcher') });
  cpSync(join(root, 'patcher/prebuilt/spicetify-2.46.4/jsHelper'), join(bin, 'jsHelper'), { recursive: true });
  cpSync(join(root, 'patcher/prebuilt/spicetify-2.46.4/css-map.json'), join(bin, 'css-map.json'));

  const sandbox = (name) => {
    const at = join(box, name);
    const s = { at, spotify: join(at, 'Spotify.app'), config: join(at, 'config'), tess: join(at, 'Tess'), home: join(at, 'home') };
    s.apps = join(s.spotify, 'Contents/Resources/Apps');
    s.backup = join(s.home, '.local/state/tess-patcher/Backup'); // where an installed Tess keeps it
    s.theme = join(s.config, 'Themes/Tess');
    for (const d of [s.apps, s.theme, s.home, s.tess]) mkdirSync(d, { recursive: true });
    for (const [file, bytes] of Object.entries(STOCK)) writeFileSync(join(s.apps, file), bytes);
    // On a Mac the patcher reads Spotify's program to tell its build before it backs up.
    mkdirSync(join(s.spotify, 'Contents/MacOS'));
    writeFileSync(join(s.spotify, 'Contents/MacOS/Spotify'), '');
    writeFileSync(join(s.spotify, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.spotify.client</string><key>CFBundleShortVersionString</key><string>${VERSION}</string></dict></plist>`);
    writeFileSync(join(at, 'prefs'), `app.last-launched-version=${VERSION}\n`);
    writeFileSync(join(s.config, 'config-xpui.ini'), `[Setting]\nspotify_path = ${join(s.spotify, 'Contents/Resources')}\nprefs_path = ${join(at, 'prefs')}\ncurrent_theme = Tess\ncolor_scheme = base\ninject_css = 1\ninject_theme_js = 1\nreplace_colors = 1\n`);
    writeFileSync(join(s.theme, 'theme.js'), '// TESS_BASELINE\n');
    writeFileSync(join(s.theme, 'user.css'), 'body{}\n');
    writeFileSync(join(s.theme, 'color.ini'), '[base]\ntext = ffffff\n');
    writeFileSync(join(s.theme, 'login.css'), SHEET);
    s.env = { ...process.env, HOME: s.home, SPICETIFY_CONFIG: s.config };
    for (const key of ['SPICETIFY_STATE', 'XDG_STATE_HOME', 'XDG_CONFIG_HOME']) delete s.env[key];
    s.patcher = (...args) => spawnSync(join(bin, 'tess-patcher'), [...args, '--no-restart'], { env: s.env, encoding: 'utf8' });
    s.ok = (...args) => { const r = s.patcher(...args); assert.equal(r.status, 0, `${args.join(' ')}\n${r.stdout}${r.stderr}`); return r; };
    return s;
  };
  const page = (apps) => readFileSync(join(apps, 'login/index.html'), 'utf8');
  const stock = (apps, what) => {
    assert.deepEqual(readdirSync(apps).sort(), Object.keys(STOCK).sort(), `${what}: Apps holds more or less than Spotify's own files`);
    for (const [file, bytes] of Object.entries(STOCK)) assert.ok(readFileSync(join(apps, file)).equals(bytes), `${what}: ${file} is not byte for byte`);
  };
  const styled = (apps) => {
    assert.equal(page(apps), PAGE.replace('</head>', '<link rel="stylesheet" href="tess-login.css"></head>'));
    assert.equal(readFileSync(join(apps, 'login/tess-login.css'), 'utf8'), SHEET);
    assert.ok(readFileSync(join(apps, 'extra.spa')).equals(STOCK['extra.spa']), 'the other part of Spotify was kept');
  };

  {
    const s = sandbox('cycle');
    s.ok('backup', 'apply');
    styled(s.apps);

    // `apply` again builds from the unpacked stock files: one link, and the good backup is untouched.
    s.ok('apply');
    styled(s.apps);
    stock(s.backup, 'the backup after two applies');

    // A plain refresh writes in place, so it leaves the installed sign-in screen alone.
    writeFileSync(join(s.theme, 'login.css'), 'changed');
    s.ok('refresh');
    styled(s.apps);

    // The updater's refresh, on a staged copy outside any app bundle, restyles it.
    const staged = join(s.at, 'staged');
    cpSync(s.apps, join(staged, 'Apps'), { recursive: true });
    const config = join(s.at, 'staged-config');
    cpSync(s.config, config, { recursive: true });
    const env = { ...s.env, SPICETIFY_CONFIG: config };
    for (const args of [['config', 'spotify_path', staged], ['refresh', '--no-restart']]) {
      const r = spawnSync(join(bin, 'tess-patcher'), args, { env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stdout + r.stderr);
    }
    assert.equal(readFileSync(join(staged, 'Apps/login/tess-login.css'), 'utf8'), 'changed');
    styled(s.apps);

    s.ok('restore');
    stock(s.apps, 'restore');
  }

  {
    const s = sandbox('incomplete');
    s.ok('backup', 'apply');
    rmSync(join(s.backup, 'login.spa'));
    const before = page(s.apps);
    assert.notEqual(s.patcher('restore').status, 0, 'a backup without the sign-in app passed as complete');
    assert.equal(page(s.apps), before, 'the refused restore changed Spotify');
    // apply builds from the unpacked copy, which still has the sign-in app.
    s.ok('apply');
    styled(s.apps);
  }

  if (existsSync('/bin/zsh')) {
    for (const source of ['safety copy', 'patcher backup']) {
      const s = sandbox(`uninstall ${source}`);
      const original = join(s.tess, `original-${VERSION}`);
      cpSync(s.apps, original, { recursive: true });
      s.ok('backup', 'apply');
      if (source === 'patcher backup') rmSync(join(original, 'login.spa')); // incomplete, so the other copy is used
      mkdirSync(join(s.tess, 'bin/patcher'), { recursive: true });
      cpSync(join(bin, 'tess-patcher'), join(s.tess, 'bin/patcher/tess-patcher'));
      chmodSync(join(s.tess, 'bin/patcher/tess-patcher'), 0o755);
      writeFileSync(join(s.tess, 'updater.env'), `SPOTIFY='${s.spotify}'\n`);
      const fake = join(s.at, 'bin');
      mkdirSync(fake);
      for (const [name, text] of Object.entries({ launchctl: '[ "$1" = print ] && exit 113; exit 0', pgrep: 'exit 1', osascript: 'exit 0' })) {
        writeFileSync(join(fake, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
      }
      writeFileSync(join(s.at, 'uninstall.sh'), readFileSync(join(root, 'installer/uninstall.sh')));
      const r = spawnSync('/bin/sh', [join(s.at, 'uninstall.sh')], {
        encoding: 'utf8', timeout: 30000,
        env: { ...s.env, TESS_TEST: '1', TESS_WAIT: '1', TESS_HOME: s.tess, TESS_CONFIG: s.config, TESS_SPOTIFY: s.spotify, SPICETIFY_STATE: s.backup,
          TESS_LAUNCH_AGENTS: join(s.at, 'agents'), PATH: `${fake}:${process.env.PATH}` },
      });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      stock(s.apps, `uninstall from the ${source}`);
    }
    console.log('login cycle passed (backup, apply, refresh, restore, incomplete backup, uninstall from both copies)');
  } else {
    console.log('login cycle passed (backup, apply, refresh, restore, incomplete backup); uninstall cases skipped: no /bin/zsh');
  }
} finally {
  rmSync(box, { recursive: true, force: true });
}
