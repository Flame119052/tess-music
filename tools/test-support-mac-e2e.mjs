// The smallest end-to-end path a person uses, in one sandbox (#121):
// piped install line -> Tess Support.app + Dock tile -> click the icon (the launcher runs
// a fake Hermes that posts like Hermes's transport, or a fake `open` for the desktop app)
// -> a chat that reaches a fake gate on 127.0.0.1 -> revoke refused -> uninstall.
// Fake HOME, fake Hermes, fake Dock, fake disk tools, fake Node download, fake gate.
// Never the real home, Dock, /Applications, live inbox, a real Mac, or a real token.
// Runs on Linux and macOS. Usage: node tools/test-support-mac-e2e.mjs
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('..', import.meta.url));
const install = join(root, 'support/mac/install.sh');
const chat = join(root, 'support/mac/chat.mjs');
const installText = readFileSync(install, 'utf8');
const profileCommit = installText.match(/^PROFILE_COMMIT=([0-9a-f]{40})$/m)[1];
const hermesTeam = installText.match(/^HERMES_TEAM='([A-Z0-9]{10})'$/m)[1];
const hermesId = installText.match(/^HERMES_ID='([^']+)'$/m)[1];
const cliUrl = installText.match(/^CLI_URL=(\S+)$/m)[1];
const nodeVersion = installText.match(/^NODE_VERSION=(v\d+\.\d+\.\d+)$/m)[1];
const token = `tess_${'0123456789abcdef'.repeat(4)}`;
const decoy = 'sk-opencode-this-must-not-be-written';
const REFUSED = 'This support code is not active. Ask Krish for a new one.';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// A TMPDIR under the login home would make the installer refuse its own scratch, so
// scratch stays outside the real home (the same rule test-support-mac.mjs uses).
const loginHome = () => {
  try {
    const user = execFileSync('/usr/bin/id', ['-un'], { encoding: 'utf8' }).trim();
    if (!/^[\w.-]+$/.test(user)) return '';
    try {
      const out = execFileSync('/usr/bin/dscl', ['.', '-read', `/Users/${user}`, 'NFSHomeDirectory'], { encoding: 'utf8' });
      return out.split('\n').find((l) => l.startsWith('NFSHomeDirectory:'))?.slice('NFSHomeDirectory:'.length).trim() || '';
    } catch {
      const row = execFileSync('getent', ['passwd', user], { encoding: 'utf8' }).split('\n')[0] || '';
      return row.split(':')[5] || '';
    }
  } catch { return ''; }
};
const scratchBase = () => {
  const raw = tmpdir();
  try {
    const home = realpathSync(loginHome());
    const real = realpathSync(raw);
    if (real === home || real.startsWith(`${home}/`)) return '/tmp';
  } catch { /* keep tmpdir() */ }
  return raw;
};
const tempRoot = scratchBase();

const serveDir = mkdtempSync(join(tempRoot, 'tess-support-e2e-serve-'));
const fakeNode = join(serveDir, 'node');
writeFileSync(fakeNode, '#!/bin/sh\nprintf \'%s\\n\' tess-support-node\n');
chmodSync(fakeNode, 0o755);
const fakeRecord = join(serveDir, 'tess-record');
writeFileSync(fakeRecord, '#!/bin/sh\nprintf \'%s\\n\' tess-record\n');
chmodSync(fakeRecord, 0o755);

const packNode = (arch) => {
  const dir = mkdtempSync(join(tempRoot, `tess-support-e2e-node-${arch}-`));
  const top = `node-${nodeVersion}-darwin-${arch}`;
  mkdirSync(join(dir, top, 'bin'), { recursive: true });
  mkdirSync(join(dir, top, 'lib', 'npm', 'bin'), { recursive: true });
  writeFileSync(join(dir, top, 'bin', 'node'), readFileSync(fakeNode));
  chmodSync(join(dir, top, 'bin', 'node'), 0o755);
  writeFileSync(join(dir, top, 'lib', 'should-not-land'), 'no\n');
  const archive = join(dir, `${top}.tar.gz`);
  execFileSync('tar', ['-czf', archive, '-C', dir, top]);
  const bytes = readFileSync(archive);
  rmSync(dir, { recursive: true, force: true });
  return bytes;
};
const armTar = packNode('arm64');
const x64Tar = packNode('x64');
const armHash = sha256(armTar);
const x64Hash = sha256(x64Tar);

// The fake Hermes command-line installer the Intel path downloads (checksum-pinned in
// the test env). It writes a fake `hermes` whose `webapp` makes the one chat turn
// Hermes's transport makes: installed config base_url + key_env bearer, streamed.
const hermesFake = `#!${process.execPath}
const { readFileSync, appendFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
if (process.env.TESS_FAKE_LOG) appendFileSync(join(process.env.TESS_FAKE_LOG, 'hermes-argv'), args.join(' ') + '\\n');
if (args[0] === '--version') { console.log('hermes 0.22.0'); process.exit(0); }
if (!(args[0] === '-p' && args[1] === 'tess-support' && args[2] === 'webapp')) {
  console.error('unexpected hermes argv: ' + args.join(' '));
  process.exit(9);
}
(async () => {
  const prof = join(process.env.HERMES_HOME, 'profiles', 'tess-support');
  const cfg = readFileSync(join(prof, 'config.yaml'), 'utf8');
  const prov = cfg.split(/^providers:/m)[1].split(/^\\S/m)[0];
  const base = prov.match(/base_url:\\s*(\\S+)/)[1];
  const keyEnv = prov.match(/key_env:\\s*(\\S+)/)[1];
  const model = cfg.split(/^model:/m)[1].match(/default:\\s*(\\S+)/)[1];
  const dot = Object.fromEntries(readFileSync(join(prof, '.env'), 'utf8').split('\\n')
    .filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  const url = base.replace(/\\$\\{(\\w+)\\}/g, (_, n) => dot[n] || '').replace(/\\/$/, '') + '/chat/completions';
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + dot[keyEnv], 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: 'the lyrics are two seconds late' }],
      stream: true,
      stream_options: { include_usage: true },
    }),
  });
  if (!res.ok) {
    let msg = 'HTTP ' + res.status;
    try { msg = JSON.parse(await res.text()).error.message; } catch { /* keep the status */ }
    console.error(msg);
    process.exit(3);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    for (const line of dec.decode(value, { stream: true }).split('\\n')) {
      if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
      const piece = JSON.parse(line.slice(6)).choices?.[0]?.delta?.content;
      if (piece) out += piece;
    }
  }
  process.stdout.write(out + '\\n');
})().catch((e) => { console.error(String(e && e.message || e)); process.exit(4); });
`;
const cliStubPath = join(serveDir, 'hermes-install.sh');
writeFileSync(cliStubPath, `#!/bin/sh
printf '%s\\n' "$*" > "$TESS_FAKE_LOG/cli-args"
if [ -n "\${TESS_SUPPORT_TOKEN:-}" ]; then printf '%s\\n' leak >> "$TESS_FAKE_LOG/env-leak"; fi
mkdir -p "$HOME/.local/bin" "$HERMES_HOME/hermes-agent"
cat > "$HOME/.local/bin/hermes" <<'TESS_HERMES_EOF'
${hermesFake}TESS_HERMES_EOF
chmod +x "$HOME/.local/bin/hermes"
printf '%s\\n' agent > "$HERMES_HOME/hermes-agent/README"
exit 0
`);
const cliHash = sha256(readFileSync(cliStubPath));

// Small standalone servers, each in its own process: the installer is run synchronously,
// and a server in this process could not answer while it waits.
const readPort = (child, label) => new Promise((resolve, reject) => {
  let buf = '';
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    const end = buf.indexOf('\n');
    if (end !== -1) resolve(buf.slice(0, end).trim());
  });
  child.on('exit', (code) => reject(new Error(`${label} exited ${code}`)));
});
const nodeServerFile = join(serveDir, 'node-server.mjs');
writeFileSync(nodeServerFile, `import { createServer } from 'node:http';
const arm = Buffer.from(process.env.ARM_B64, 'base64');
const x64 = Buffer.from(process.env.X64_B64, 'base64');
const sumsFor = (version) => ['arm64', 'x64'].map((arch) => {
  const name = 'node-' + version + '-darwin-' + arch + '.tar.gz';
  return (arch === 'arm64' ? process.env.ARM_HASH : process.env.X64_HASH) + '  ' + name;
}).join('\\n') + '\\n';
const server = createServer((req, res) => {
  const match = (req.url || '').split('?')[0].match(/^\\/dist\\/(v\\d+\\.\\d+\\.\\d+)\\/(.+)$/);
  if (!match) { res.writeHead(404); res.end('no'); return; }
  const [, version, name] = match;
  if (name === 'SHASUMS256.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(sumsFor(version)); return; }
  const darwin = name.endsWith('darwin-arm64.tar.gz') ? 'darwin-arm64' : name.endsWith('darwin-x64.tar.gz') ? 'darwin-x64' : '';
  const body = darwin === 'darwin-arm64' ? arm : darwin === 'darwin-x64' ? x64 : null;
  if (!body || name !== 'node-' + version + '-' + darwin + '.tar.gz') { res.writeHead(404); res.end('no'); return; }
  res.writeHead(200); res.end(body);
});
server.listen(0, '127.0.0.1', () => process.stdout.write(String(server.address().port) + '\\n'));
`);
const nodeChild = spawn(process.execPath, [nodeServerFile], {
  env: {
    ...process.env,
    ARM_B64: armTar.toString('base64'), X64_B64: x64Tar.toString('base64'),
    ARM_HASH: armHash, X64_HASH: x64Hash,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const nodePort = await readPort(nodeChild, 'fake nodejs.org');

// The fake gate. It is the whole Worker contract this slice needs: the bearer is the
// per-person code, a revoked code gets D-108's 401 words, and a streamed reply streams.
const gateLog = join(serveDir, 'gate.log');
const gateRevoked = join(serveDir, 'gate.revoked');
writeFileSync(gateLog, '');
const gateFile = join(serveDir, 'gate.mjs');
writeFileSync(gateFile, `import { createServer } from 'node:http';
import { appendFileSync, existsSync } from 'node:fs';
const token = process.env.FAKE_GATE_TOKEN;
const logFile = process.env.FAKE_GATE_LOG;
const revokedFlag = process.env.FAKE_GATE_REVOKED;
const REFUSED = ${JSON.stringify(REFUSED)};
const entry = (o) => appendFileSync(logFile, JSON.stringify(o) + '\\n');
const server = createServer((req, res) => {
  const parts = [];
  req.on('data', (c) => parts.push(c));
  req.on('end', () => {
    let parsed = {};
    try { parsed = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { /* recorded below */ }
    const auth = req.headers.authorization || '';
    const seen = { method: req.method, url: req.url, auth, model: parsed.model || '', stream: parsed.stream === true };
    if (req.method !== 'POST' || req.url !== '/v1/support/chat/completions') {
      entry({ ...seen, status: 404 }); res.writeHead(404); res.end('no'); return;
    }
    if (existsSync(revokedFlag) || auth !== 'Bearer ' + token) {
      entry({ ...seen, status: 401 });
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: REFUSED, type: 'authentication_error', code: 'invalid_api_key' } }));
      return;
    }
    entry({ ...seen, status: 200 });
    if (parsed.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const frame = (delta, extra = {}) => 'data: ' + JSON.stringify({ choices: [{ index: 0, delta, ...extra }] }) + '\\n\\n';
      res.end(frame({ role: 'assistant', content: 'Hello from ' })
        + frame({ content: 'the fake gate.' }, { finish_reason: 'stop' })
        + 'data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 20, completion_tokens: 3, total_tokens: 23 } }) + '\\n\\n'
        + 'data: [DONE]\\n\\n');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: 'Hello from the fake gate.' } }] }));
  });
});
server.listen(0, '127.0.0.1', () => process.stdout.write(String(server.address().port) + '\\n'));
`);
const gateChild = spawn(process.execPath, [gateFile], {
  env: { ...process.env, FAKE_GATE_TOKEN: token, FAKE_GATE_LOG: gateLog, FAKE_GATE_REVOKED: gateRevoked },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const gatePort = await readPort(gateChild, 'fake gate');
const gateUrl = `http://127.0.0.1:${gatePort}`;
const gateEntries = () => readFileSync(gateLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const resetGate = () => { writeFileSync(gateLog, ''); rmSync(gateRevoked, { force: true }); };

const writeBin = (dir, name, body) => {
  const path = join(dir, name);
  writeFileSync(path, body);
  chmodSync(path, 0o755);
};

// Every regular file under dir (symlinked folders are not descended), as paths whose
// bytes contain needle. The gate's own log lives outside the scanned trees on purpose:
// a gate necessarily sees the bearer; the person's Mac must hold it in .env alone.
const filesContaining = (dir, needle) => {
  const hits = [];
  const walk = (current) => {
    if (!existsSync(current)) return;
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      const info = lstatSync(path);
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) walk(path);
      else if (readFileSync(path).includes(needle)) hits.push(path);
    }
  };
  walk(dir);
  return hits;
};

const urlsInDock = (plist) => {
  if (!existsSync(plist)) return [];
  const raw = existsSync('/usr/bin/plutil')
    ? execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist], { encoding: 'utf8' })
    : execFileSync('python3', ['-c', `
import json, plistlib, sys
with open(sys.argv[1], 'rb') as handle:
    print(json.dumps(plistlib.load(handle)))
`, plist], { encoding: 'utf8' });
  const data = JSON.parse(raw);
  return (data['persistent-apps'] || []).map((tile) => tile?.['tile-data']?.['file-data']?._CFURLString || '');
};

const layout = (name) => {
  const box = mkdtempSync(join(tempRoot, `tess-support-e2e-${name}-`));
  const bin = join(box, 'bin');
  const log = join(box, 'log');
  mkdirSync(bin);
  mkdirSync(log);
  const leak = `
if [ -n "\${TESS_SUPPORT_TOKEN:-}" ]; then printf '%s\\n' leak >> "$TESS_FAKE_LOG/env-leak"; fi
`;
  // The piped install downloads the profile from GitHub. Here those files come from this checkout.
  writeBin(bin, 'curl', `#!/bin/sh
{
  printf 'argv'
  for a in "$@"; do printf ' <%s>' "$a"; done
  printf '\\n'
} >> "$TESS_FAKE_LOG/curl.log"
${leak}
out=
prev=
url=
for a in "$@"; do
  if [ "$prev" = "-o" ]; then out=$a; fi
  prev=$a
  case $a in
    -*) ;;
    *) url=$a ;;
  esac
done
[ -n "$out" ] || exit 2
case $url in
  https://raw.githubusercontent.com/Flame119052/tess-music/${profileCommit}/*)
    rel=\${url#https://raw.githubusercontent.com/Flame119052/tess-music/${profileCommit}/}
    case $rel in *..*) exit 1 ;; esac
    [ -f "$TESS_FAKE_REPO/$rel" ] || exit 22
    cp "$TESS_FAKE_REPO/$rel" "$out"
    ;;
  *stable-mac.yml)
    payload="$TESS_FAKE_LOG/payload"
    printf 'dmg!!' > "$payload"
    hash=$(/usr/bin/openssl dgst -sha512 -binary "$payload" | /usr/bin/openssl base64 | tr -d '\\n')
    printf '%s\\n' "version: 9.9.9" "files:" "  - url: /releases/tag/v9.9.9/HermesBundled-9.9.9-mac-arm64.dmg" "    sha512: $hash" "    size: 5" > "$out"
    ;;
  *.dmg)
    printf 'dmg!!' > "$out"
    ;;
  https://nodejs.org/dist/*)
    case $url in
      *..*) exit 1 ;;
    esac
    rel=\${url#https://nodejs.org}
    /usr/bin/curl -fsSL --proto '=http' --retry 0 -o "$out" "http://127.0.0.1:\${TESS_NODE_PORT}\${rel}"
    ;;
  ${cliUrl})
    cp "$TESS_FAKE_CLI_STUB" "$out"
    ;;
  *)
    printf 'bad url %s\\n' "$url" >> "$TESS_FAKE_LOG/curl.log"
    exit 1
    ;;
esac
exit 0
`);
  writeBin(bin, 'hdiutil', `#!/bin/sh
{
  printf 'argv'
  for a in "$@"; do printf ' <%s>' "$a"; done
  printf '\\n'
} >> "$TESS_FAKE_LOG/hdiutil.log"
${leak}
if [ "$1" = "detach" ]; then exit 0; fi
mp=
prev=
for a in "$@"; do
  if [ "$prev" = "-mountpoint" ]; then mp=$a; fi
  prev=$a
done
[ -n "$mp" ] || exit 2
mkdir -p "$mp/Hermes Agent.app/Contents/MacOS"
printf '%s\\n' '#!/bin/sh' 'exit 0' > "$mp/Hermes Agent.app/Contents/MacOS/Hermes"
chmod +x "$mp/Hermes Agent.app/Contents/MacOS/Hermes"
cat > "$mp/Hermes Agent.app/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>0.22.0</string></dict></plist>
EOF
exit 0
`);
  // ditto is the Mac copy. The sandbox uses cp so this check does not need a Mac.
  writeBin(bin, 'ditto', `#!/bin/sh
case \${2:-} in
  /Applications|/Applications/*)
    printf '%s\\n' 'refusing real Applications' >> "$TESS_FAKE_LOG/ditto.log"
    exit 99
    ;;
esac
${leak}
[ "$#" = 2 ] || exit 2
cp -R "$1" "$2"
`);
  const appleBuddy = '/usr/libexec/PlistBuddy';
  writeBin(bin, 'PlistBuddy', `#!/bin/sh
if [ -x ${appleBuddy} ]; then
  exec ${appleBuddy} "$@"
fi
exec python3 ${join(root, 'tools/plist-buddy.py')} "$@"
`);
  writeBin(bin, 'codesign', `#!/bin/sh
{
  printf 'argv'
  for a in "$@"; do printf ' <%s>' "$a"; done
  printf '\\n'
} >> "$TESS_FAKE_LOG/codesign.log"
${leak}
exit 0
`);
  writeBin(bin, 'spctl', `#!/bin/sh
{
  printf 'argv'
  for a in "$@"; do printf ' <%s>' "$a"; done
  printf '\\n'
} >> "$TESS_FAKE_LOG/spctl.log"
${leak}
exit 0
`);
  writeBin(bin, 'killall', `#!/bin/sh
printf '%s\\n' "$*" >> "$TESS_FAKE_LOG/killall.log"
${leak}
[ "$1" = "Dock" ]
`);
  // The desktop launcher's `open`. Records argv, one per line, and opens nothing.
  writeBin(bin, 'open', `#!/bin/sh
printf '%s\\n' "$@" > "$TESS_FAKE_LOG/open.log"
${leak}
exit 0
`);
  writeBin(bin, 'defaults', `#!/bin/sh
plist="$TESS_FAKE_LOG/dock.plist"
{
  printf 'argv'
  for a in "$@"; do printf ' <%s>' "$a"; done
  printf '\\n'
} >> "$TESS_FAKE_LOG/defaults.log"
${leak}
cmd=$1
domain=$2
[ "$domain" = "com.apple.dock" ] || exit 2
case $cmd in
  read)
    [ "$3" = "persistent-apps" ] || exit 2
    [ -f "$plist" ] || exit 1
    PlistBuddy -c 'Print :persistent-apps' "$plist"
    ;;
  write)
    [ "$3" = "persistent-apps" ] && [ "$4" = "-array-add" ] || exit 2
    url=$(printf '%s' "$5" | sed -n 's/.*_CFURLString<\\/key><string>\\([^<]*\\)<\\/string>.*/\\1/p' | head -1)
    [ -n "$url" ] || exit 2
    if [ ! -f "$plist" ]; then
      printf '%s\\n' '<?xml version="1.0" encoding="UTF-8"?>' '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">' '<plist version="1.0"><dict/></plist>' > "$plist"
    fi
    if ! PlistBuddy -c 'Print :persistent-apps' "$plist" >/dev/null 2>&1; then
      PlistBuddy -c 'Add :persistent-apps array' "$plist"
    fi
    count=0
    while PlistBuddy -c "Print :persistent-apps:\${count}" "$plist" >/dev/null 2>&1; do
      count=$((count + 1))
    done
    PlistBuddy -c "Add :persistent-apps:\${count} dict" "$plist"
    PlistBuddy -c "Add :persistent-apps:\${count}:tile-type string file-tile" "$plist"
    PlistBuddy -c "Add :persistent-apps:\${count}:tile-data dict" "$plist"
    PlistBuddy -c "Add :persistent-apps:\${count}:tile-data:file-label string Tess Support" "$plist"
    PlistBuddy -c "Add :persistent-apps:\${count}:tile-data:file-data dict" "$plist"
    PlistBuddy -c "Add :persistent-apps:\${count}:tile-data:file-data:_CFURLString string \${url}" "$plist"
    PlistBuddy -c "Add :persistent-apps:\${count}:tile-data:file-data:_CFURLStringType integer 15" "$plist"
    ;;
  export)
    [ -f "$plist" ] || exit 1
    cp "$plist" "$3"
    ;;
  import)
    cp "$3" "$plist"
    ;;
  *)
    exit 2
    ;;
esac
`);
  return { box, bin, log, plist: join(log, 'dock.plist') };
};

const baseEnv = (place, extra) => ({
  PATH: `${place.bin}:/usr/bin:/bin:/usr/sbin`,
  HOME: join(place.box, 'home'),
  HERMES_HOME: join(place.box, 'hermes'),
  TESS_APPLICATIONS: join(place.box, 'Applications'),
  TMPDIR: join(place.box, 'tmp'),
  TESS_FAKE_LOG: place.log,
  TESS_FAKE_REPO: root,
  TESS_FAKE_CLI_STUB: cliStubPath,
  TESS_TEST: '1',
  TESS_SUPPORT_TOKEN: token,
  TESS_INBOX: gateUrl,
  TESS_NODE_PORT: String(nodePort),
  TESS_NODE_SHA_ARM64: armHash,
  TESS_NODE_SHA_X64: x64Hash,
  TESS_HERMES_CLI_SHA: cliHash,
  TESS_RECORD_TEST_FILE: fakeRecord,
  OPENCODE_GO_API_KEY: decoy,
  LANG: 'C',
  ...extra,
});

// The person's line, piped: no checkout beside the script, so the profile files are
// downloaded (from the fake curl, which serves this checkout at the pinned commit).
const runInstall = (args, env, cwd) => {
  const r = spawnSync('/bin/sh', ['-s', '--', ...args], {
    encoding: 'utf8', env, cwd, input: installText,
  });
  return { status: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' };
};

const assertOnlyEnv = (place, env) => {
  const envPath = join(env.HERMES_HOME, 'profiles', 'tess-support', '.env');
  assert.deepEqual(filesContaining(env.HERMES_HOME, token), [envPath], 'the code is only in the profile .env');
  assert.equal(filesContaining(env.HOME, token).length, 0, 'the code reached the home folder');
  assert.equal(filesContaining(env.TESS_APPLICATIONS, token).length, 0, 'the code reached Applications');
  assert.equal(statSync(envPath).mode & 0o777, 0o600);
  assert.equal(filesContaining(env.HERMES_HOME, decoy).length, 0, 'the decoy key was written into the profile');
  assert.equal(existsSync(join(place.log, 'env-leak')), false, 'a fake tool saw the code in its environment');
  for (const name of ['curl.log', 'hdiutil.log', 'codesign.log', 'spctl.log', 'defaults.log', 'killall.log', 'cli-args', 'hermes-argv', 'open.log']) {
    const path = join(place.log, name);
    if (existsSync(path)) {
      const text = readFileSync(path, 'utf8');
      assert.equal(text.includes(token), false, `${name} holds the code`);
      assert.equal(text.includes(decoy), false, `${name} holds the decoy key`);
    }
  }
};

// Sentinels an install and an uninstall must never touch. The other-profile sentinel is
// seeded after install: creating HERMES_HOME before it would make the run a reinstall,
// not the fresh install a person gets.
const seedSentinels = (env) => {
  const spotify = join(env.TESS_APPLICATIONS, 'Spotify.app', 'Contents', 'Resources', 'Apps', 'xpui.spa');
  mkdirSync(dirname(spotify), { recursive: true });
  writeFileSync(spotify, 'spotify sentinel\n');
  const tess = join(env.HOME, 'Library', 'Application Support', 'Tess', 'guard.log');
  mkdirSync(dirname(tess), { recursive: true });
  writeFileSync(tess, 'tess sentinel\n');
  const other = join(env.HERMES_HOME, 'profiles', 'other', 'keep.txt');
  return { spotify, other, tess };
};
const seedOtherProfile = (other) => {
  mkdirSync(dirname(other), { recursive: true });
  writeFileSync(other, 'another profile\n');
};
const assertSentinels = ({ spotify, other, tess }) => {
  assert.equal(readFileSync(spotify, 'utf8'), 'spotify sentinel\n');
  assert.equal(readFileSync(other, 'utf8'), 'another profile\n');
  assert.equal(readFileSync(tess, 'utf8'), 'tess sentinel\n');
};

const assertApp = (env, appName) => {
  const app = join(env.HOME, 'Applications', 'Tess Support.app');
  const plist = readFileSync(join(app, 'Contents', 'Info.plist'), 'utf8');
  assert.match(plist, new RegExp(`<key>CFBundleName</key>\\s*<string>${appName}</string>`));
  assert.match(plist, /<key>CFBundleIdentifier<\/key>\s*<string>ing\.janus\.tess\.support<\/string>/);
  assert.match(plist, /<key>CFBundleIconFile<\/key>\s*<string>AppIcon<\/string>/);
  assert.ok(
    readFileSync(join(app, 'Contents', 'Resources', 'AppIcon.icns'))
      .equals(readFileSync(join(root, 'support/mac/AppIcon.icns'))),
    'Tess Support.app carries the pinned Dock icon',
  );
  return app;
};

const chatEnv = (place, env) => ({
  PATH: `${dirname(process.execPath)}:${place.bin}:/usr/bin:/bin:/usr/sbin`,
  HOME: env.HOME,
  HERMES_HOME: env.HERMES_HOME,
  TESS_FAKE_LOG: place.log,
  LANG: 'C',
});

const boxes = [];
const shown = [];
try {
  // --- Intel: the CLI launcher execs hermes, and that hermes posts to the gate. ---
  resetGate();
  const intel = layout('intel');
  boxes.push(intel.box);
  mkdirSync(join(intel.box, 'tmp'));
  const intelEnv = baseEnv(intel, { TESS_ARCH: 'x86_64' });
  const sentinels = seedSentinels(intelEnv);
  const intelProfile = join(intelEnv.HERMES_HOME, 'profiles', 'tess-support');

  const intelInstall = runInstall([], intelEnv, intel.box);
  assert.equal(intelInstall.status, 0, intelInstall.stderr);
  seedOtherProfile(sentinels.other);
  assert.match(intelInstall.stdout, /Tess Support is in the Dock/);
  assert.equal(readFileSync(join(intelEnv.HERMES_HOME, 'tess-support-we-installed'), 'utf8').trim(), 'cli');
  assert.equal(readFileSync(join(intelEnv.HERMES_HOME, 'active_profile'), 'utf8').trim(), 'tess-support');
  assert.equal(
    readFileSync(join(intelProfile, 'config.yaml'), 'utf8'),
    readFileSync(join(root, 'support/mac/config.yaml'), 'utf8'),
    'the installed profile config is the shipped config',
  );
  assert.equal(readFileSync(join(intelProfile, '.env'), 'utf8'), `TESS_SUPPORT_TOKEN=${token}\nTESS_INBOX=${gateUrl}\n`);
  assert.ok(readFileSync(join(intelProfile, 'runtime', 'node', 'bin', 'node')).equals(readFileSync(fakeNode)));
  assert.equal(readFileSync(join(intelProfile, 'runtime', 'node', 'VERSION'), 'utf8').trim(), nodeVersion);
  assert.equal(existsSync(join(intelProfile, 'runtime', 'node', 'lib', 'should-not-land')), false, 'only bin/node landed');
  assert.ok(readFileSync(join(intelProfile, 'runtime', 'bin', 'tess-record')).equals(readFileSync(fakeRecord)));
  const intelApp = assertApp(intelEnv, 'Tess Support');
  const intelLaunch = readFileSync(join(intelApp, 'Contents', 'MacOS', 'launch'), 'utf8');
  const intelHermes = realpathSync(join(intelEnv.HOME, '.local', 'bin', 'hermes'));
  assert.match(intelLaunch, new RegExp(`exec '${intelHermes.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}' -p tess-support webapp`));
  assert.equal(urlsInDock(intel.plist).filter((u) => u.includes('Tess%20Support.app')).length, 1, 'one Dock tile');
  assertOnlyEnv(intel, intelEnv);
  assertSentinels(sentinels);
  shown.push('intel: piped install → profile (code only in .env, mode 600), Tess Support.app, one Dock tile');

  // Click the icon: the launcher execs the fake hermes, which posts the turn to the gate.
  const intelLaunchRun = spawnSync(join(intelApp, 'Contents', 'MacOS', 'launch'), [], {
    encoding: 'utf8', env: chatEnv(intel, intelEnv),
  });
  assert.equal(intelLaunchRun.status, 0, intelLaunchRun.stderr);
  assert.match(intelLaunchRun.stdout, /Hello from the fake gate\./);
  const hermesArgv = readFileSync(join(intel.log, 'hermes-argv'), 'utf8').trim().split('\n');
  assert.deepEqual(hermesArgv, ['--version', '-p tess-support webapp'], 'the installer checked the version, then the Dock icon opened the webapp chat');
  let entries = gateEntries();
  assert.equal(entries.length, 1);
  assert.deepEqual(
    { method: entries[0].method, url: entries[0].url, auth: entries[0].auth, model: entries[0].model, stream: entries[0].stream, status: entries[0].status },
    { method: 'POST', url: '/v1/support/chat/completions', auth: `Bearer ${token}`, model: 'deepseek-v4.1-flash', stream: true, status: 200 },
  );
  shown.push('intel: Dock launcher → hermes -p tess-support webapp → gate saw POST /v1/support/chat/completions with the per-person code');

  // The profile's own one-shot check against the same installed profile and gate.
  const chatRun = spawnSync(process.execPath, [chat, 'is the gate up'], {
    encoding: 'utf8', env: { ...chatEnv(intel, intelEnv), TESS_TEST: '1' },
  });
  assert.equal(chatRun.status, 0, chatRun.stderr);
  assert.equal(JSON.parse(chatRun.stdout).choices[0].message.content, 'Hello from the fake gate.');
  entries = gateEntries();
  assert.equal(entries.filter((e) => e.status === 200).length, 2);
  shown.push('intel: support/mac/chat.mjs on the installed profile → plain reply, counted at the gate');

  // Revoke at the gate: the next turns are refused with words the person can act on.
  writeFileSync(gateRevoked, 'revoked\n');
  const refusedLaunch = spawnSync(join(intelApp, 'Contents', 'MacOS', 'launch'), [], {
    encoding: 'utf8', env: chatEnv(intel, intelEnv),
  });
  assert.notEqual(refusedLaunch.status, 0);
  assert.match(refusedLaunch.stderr, new RegExp(REFUSED.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const refusedChat = spawnSync(process.execPath, [chat, 'still late'], {
    encoding: 'utf8', env: { ...chatEnv(intel, intelEnv), TESS_TEST: '1' },
  });
  assert.equal(refusedChat.status, 1);
  assert.equal(refusedChat.stderr.trim(), 'The support token was refused. Ask for a new one. Nothing else was sent.');
  entries = gateEntries();
  assert.equal(entries.filter((e) => e.status === 200).length, 2, 'a revoked code got a reply');
  assert.equal(entries.filter((e) => e.status === 401).length, 2);
  shown.push('intel: after revoke both paths refused (401, D-108 words) and no reply was sent');

  // Uninstall: profile, icon and tile go; Hermes stays until the person says yes.
  rmSync(gateRevoked, { force: true });
  const { TESS_SUPPORT_TOKEN: _drop, ...intelEnvNoToken } = intelEnv;
  const intelGone = runInstall(['--uninstall'], intelEnvNoToken, intel.box);
  assert.equal(intelGone.status, 0, intelGone.stderr);
  assert.match(intelGone.stdout, /Ask Krish to revoke your code/);
  assert.match(intelGone.stdout, /Hermes is still installed/);
  assert.equal(existsSync(intelProfile), false);
  assert.equal(existsSync(intelApp), false);
  assert.equal(existsSync(join(intelEnv.HOME, '.local', 'bin', 'hermes')), true, 'Hermes was left in place');
  assert.equal(urlsInDock(intel.plist).some((u) => u.includes('Tess%20Support.app')), false, 'Dock tile removed');
  assert.equal(filesContaining(intelEnv.HERMES_HOME, token).length, 0, 'the code is gone with the profile');
  assert.equal(filesContaining(intelEnv.HOME, token).length, 0);
  assertSentinels(sentinels);
  const intelHermesGone = runInstall(['--uninstall'], { ...intelEnvNoToken, TESS_UNINSTALL_HERMES: 'yes' }, intel.box);
  assert.equal(intelHermesGone.status, 0, intelHermesGone.stderr);
  assert.match(intelHermesGone.stdout, /Hermes was removed/);
  assert.equal(existsSync(join(intelEnv.HOME, '.local', 'bin', 'hermes')), false);
  assert.equal(existsSync(join(intelEnv.HERMES_HOME, 'tess-support-we-installed')), false);
  assertSentinels(sentinels);
  shown.push('intel: uninstall removed profile, icon, tile and code; Hermes removed only on yes; Spotify/Tess/other profile untouched');

  // --- Apple Silicon: the launcher opens the downloaded Hermes app on this profile. ---
  resetGate();
  const arm = layout('arm');
  boxes.push(arm.box);
  mkdirSync(join(arm.box, 'tmp'));
  const armEnv = baseEnv(arm, { TESS_ARCH: 'arm64' });
  const armSentinels = seedSentinels(armEnv);
  const armProfile = join(armEnv.HERMES_HOME, 'profiles', 'tess-support');

  const armInstall = runInstall([], armEnv, arm.box);
  assert.equal(armInstall.status, 0, armInstall.stderr);
  seedOtherProfile(armSentinels.other);
  assert.equal(existsSync(join(armEnv.TESS_APPLICATIONS, 'Hermes Agent.app')), true);
  assert.equal(readFileSync(join(armEnv.HERMES_HOME, 'tess-support-we-installed'), 'utf8').trim(), 'app');
  assert.equal(readFileSync(join(armEnv.HERMES_HOME, 'tess-support-app-name'), 'utf8').trim(), 'Hermes Agent.app');
  assert.equal(readFileSync(join(armEnv.HERMES_HOME, 'active_profile'), 'utf8').trim(), 'tess-support');
  const desk = join(armEnv.HOME, 'Library', 'Application Support', 'Hermes', 'active-profile.json');
  assert.equal(JSON.parse(readFileSync(desk, 'utf8')).profile, 'tess-support');
  const signed = readFileSync(join(arm.log, 'codesign.log'), 'utf8');
  assert.ok(signed.includes(`certificate leaf[subject.OU] = "${hermesTeam}"`), signed);
  assert.ok(signed.includes(`identifier "${hermesId}"`), signed);
  const armApp = assertApp(armEnv, 'Tess Support');
  const armLaunch = readFileSync(join(armApp, 'Contents', 'MacOS', 'launch'), 'utf8');
  const hermesAppPath = join(armEnv.TESS_APPLICATIONS, 'Hermes Agent.app');
  assert.match(armLaunch, /open -a /);
  assert.ok(armLaunch.includes(hermesAppPath), armLaunch);
  assert.match(armLaunch, /--args --profile=tess-support/);
  assert.equal(urlsInDock(arm.plist).filter((u) => u.includes('Tess%20Support.app')).length, 1, 'one Dock tile');
  assertOnlyEnv(arm, armEnv);
  assertSentinels(armSentinels);
  shown.push('apple silicon: piped install → checked Hermes app copied in, Tess Support.app opens it with --profile=tess-support, one Dock tile');

  // Click the icon: the launcher's open carries the app path and the profile argument.
  const armLaunchRun = spawnSync(join(armApp, 'Contents', 'MacOS', 'launch'), [], {
    encoding: 'utf8', env: chatEnv(arm, armEnv),
  });
  assert.equal(armLaunchRun.status, 0, armLaunchRun.stderr);
  assert.deepEqual(
    readFileSync(join(arm.log, 'open.log'), 'utf8').trim().split('\n'),
    ['-a', realpathSync(hermesAppPath), '--args', '--profile=tess-support'],
  );
  assert.equal(existsSync(realpathSync(hermesAppPath)), true, 'the app the launcher opens is installed');

  // The installed profile still reaches the gate (the desktop app would post the same way).
  const armChat = spawnSync(process.execPath, [chat, 'is the gate up'], {
    encoding: 'utf8', env: { ...chatEnv(arm, armEnv), TESS_TEST: '1' },
  });
  assert.equal(armChat.status, 0, armChat.stderr);
  assert.equal(JSON.parse(armChat.stdout).choices[0].message.content, 'Hello from the fake gate.');
  entries = gateEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].auth, `Bearer ${token}`);
  shown.push('apple silicon: Dock launcher → open -a <Hermes Agent.app> --args --profile=tess-support; chat.mjs reached the gate on the installed profile');

  const { TESS_SUPPORT_TOKEN: _drop2, ...armEnvNoToken } = armEnv;
  const armGone = runInstall(['--uninstall'], armEnvNoToken, arm.box);
  assert.equal(armGone.status, 0, armGone.stderr);
  assert.match(armGone.stdout, /Hermes is still installed/);
  assert.equal(existsSync(armProfile), false);
  assert.equal(existsSync(armApp), false);
  assert.equal(existsSync(hermesAppPath), true, 'Hermes was left in place');
  assert.equal(urlsInDock(arm.plist).some((u) => u.includes('Tess%20Support.app')), false, 'Dock tile removed');
  assert.equal(filesContaining(armEnv.HERMES_HOME, token).length, 0);
  assert.equal(filesContaining(armEnv.HOME, token).length, 0);
  assertSentinels(armSentinels);
  const armHermesGone = runInstall(['--uninstall'], { ...armEnvNoToken, TESS_UNINSTALL_HERMES: 'yes' }, arm.box);
  assert.equal(armHermesGone.status, 0, armHermesGone.stderr);
  assert.match(armHermesGone.stdout, /Hermes was removed/);
  assert.equal(existsSync(hermesAppPath), false);
  assertSentinels(armSentinels);
  shown.push('apple silicon: uninstall removed profile, icon, tile and code; Hermes removed only on yes');
} finally {
  nodeChild.kill();
  gateChild.kill();
  rmSync(serveDir, { recursive: true, force: true });
  for (const box of boxes) rmSync(box, { recursive: true, force: true });
}

console.log('support mac e2e: all checks passed\n');
for (const line of shown) console.log(`  · ${line}`);
console.log('');
