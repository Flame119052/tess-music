// The public install line may run a downloaded file only after tess-verify accepts it, and it never
// fetches an installer from main. The old gate only named two fallback paths and still said #77 allowed
// them. Run: node tools/test-forwarder-gate.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const gate = readFileSync(join(root, 'tools/check-safety.sh'), 'utf8');
assert.doesNotMatch(gate, /#77/, 'the #77 fallback comment is gone');
assert.match(gate, /forwarder_problem/, 'the gate checks how the install line runs a download');

const accepted = `"$D/tess-verify" "$D/install.sh" "sig" || fail "no"
TESS_CHANNEL="$CH" TESS_VERIFY="$D/tess-verify" sh "$D/install.sh"
`;

const run = (body) => {
  const dir = mkdtempSync(join(tmpdir(), 'tess-fwd-'));
  const file = join(dir, 'fixture.sh');
  writeFileSync(file, body);
  try {
    const out = execFileSync('sh', [join(root, 'tools/check-safety.sh'), '--forwarder-fixture', file], { encoding: 'utf8' });
    return { status: 0, out };
  } catch (e) {
    return { status: e.status ?? 1, out: `${e.stdout || ''}${e.stderr || ''}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

let cases = 0;
const ok = (body, why) => {
  cases++;
  const r = run(body);
  assert.equal(r.status, 0, `${why}: ${r.out}`);
  assert.match(r.out, /forwarder-ok/, why);
};

const blocked = (body, why) => {
  cases++;
  const r = run(body);
  assert.notEqual(r.status, 0, why);
  assert.match(r.out, /forwarder-blocked/, why);
};

ok(accepted, 'the verified installer is the one shell of a download');

blocked('sh "$D/install.sh"\n', 'a shell before tess-verify is refused');
blocked(`${accepted}sh "$D/legacy.sh"\n`, 'a second downloaded script is refused');
blocked('curl -fsSL "$BASE/main/dist/install.sh" -o "$D/install.sh"\n' + accepted, 'an installer from main/dist is refused');
blocked('curl -fsSL "$BASE/main/installer/legacy.sh" -o "$D/x"\n' + accepted, 'the old legacy fallback is refused');
blocked('curl -fsSL "$BASE/main/installer/tess-install.sh" -o "$D/x"\n' + accepted, 'the old tess-install fallback is refused');
blocked('curl -fsSL -H "Accept: application/vnd.github.raw" "$API/contents/dist/install.sh?ref=main" -o "$D/install.sh"\n' + accepted, 'ref=main is refused');
blocked('"$D/tess-verify" "$D/install.sh" "sig" || true\nsh "$D/install.sh"\n', 'a verify that does not exit still refuses');
blocked('curl -fsSL "$BASE/$CH/dist/install.sh" | sh\n' + accepted, 'a pipe into a shell is refused');
blocked('curl "$BASE/main/installer/verify/x" -o "$D/install.sh"\n' + accepted, 'a verifier path written over the installer is refused');
blocked('M=main\ncurl -fsSL "$API/contents/dist/install.sh?ref=$M" -o "$D/install.sh"\n' + accepted, 'a ref variable set to main is refused');

// Transparent command wrappers must not hide a shell (issue #92).
for (const prefix of ['exec', 'command', 'env', 'nohup', 'nice', 'time']) {
  blocked(`${prefix} sh "$D/install.sh"\n`, `${prefix} before tess-verify is refused`);
  blocked(`${accepted}${prefix} sh "$D/other.sh"\n`, `${prefix}-prefixed shell of a download is refused`);
}
blocked(`${accepted}exec sh "$D/install.sh"\n`, 'a second verified installer run via exec is refused');

// Wrapper flags, option arguments, end-of-options markers, and chained wrappers.
blocked(`${accepted}env -i FOO=1 sh "$D/other.sh"\n`, 'env -i FOO=1 hiding a shell is refused');
blocked(`${accepted}env -u PATH -i FOO=1 BAR=2 sh "$D/other.sh"\n`, 'env -u PATH -i with assignments hiding a shell is refused');
blocked(`${accepted}env -- FOO=1 sh "$D/other.sh"\n`, 'env -- FOO=1 hiding a shell is refused');
blocked(`${accepted}env - sh "$D/other.sh"\n`, 'env - hiding a shell is refused');
blocked(`${accepted}env -P /usr/bin sh "$D/other.sh"\n`, 'env -P altpath hiding a shell is refused');
blocked(`${accepted}env -S "sh $D/other.sh"\n`, 'env -S split-string hiding a shell is refused');
blocked(`${accepted}env -iS "sh $D/other.sh"\n`, 'env -iS split-string hiding a shell is refused');
blocked(`${accepted}env --split-string="sh $D/other.sh"\n`, 'env --split-string hiding a shell is refused');
blocked('curl -fsSL "$BASE/$CH/dist/install.sh" | env -S "sh"\n' + accepted, 'a pipe into env -S sh is refused');
blocked(`${accepted}nice -n 10 sh "$D/other.sh"\n`, 'nice -n 10 hiding a shell is refused');
blocked(`${accepted}nice -n -5 sh "$D/other.sh"\n`, 'nice -n -5 hiding a shell is refused');
blocked(`${accepted}nice -10 sh "$D/other.sh"\n`, 'nice -10 hiding a shell is refused');
blocked(`${accepted}command -- sh "$D/other.sh"\n`, 'command -- hiding a shell is refused');
blocked(`${accepted}command -p -- sh "$D/other.sh"\n`, 'command -p -- hiding a shell is refused');
blocked(`${accepted}command -v sh; sh "$D/other.sh"\n`, 'command -v followed by a forbidden shell is refused');
blocked(`${accepted}exec -a fake sh "$D/other.sh"\n`, 'exec -a name hiding a shell is refused');
blocked(`${accepted}exec -cl -a fake -- sh "$D/other.sh"\n`, 'exec -cl -a name -- hiding a shell is refused');
blocked(`${accepted}nohup -- sh "$D/other.sh"\n`, 'nohup -- hiding a shell is refused');
blocked(`${accepted}time -p sh "$D/other.sh"\n`, 'time -p hiding a shell is refused');
blocked(`${accepted}time -o /tmp/t sh "$D/other.sh"\n`, 'time -o file hiding a shell is refused');
blocked(`${accepted}env -i FOO=1 nice -n 10 command -- sh "$D/other.sh"\n`, 'chained wrappers hiding a shell are refused');
blocked(`${accepted}time -p nohup env -u HOME FOO=1 exec -a sneaky sh "$D/other.sh"\n`, 'deeply chained wrappers hiding a shell are refused');
blocked('curl -fsSL "$BASE/$CH/dist/install.sh" | env sh\n' + accepted, 'a pipe into env sh is refused');
blocked('curl -fsSL "$BASE/$CH/dist/install.sh" | env -i FOO=1 nice -n 10 sh\n' + accepted, 'a pipe into chained wrappers around sh is refused');
blocked(`${accepted}env -i FOO=1 bash "$D/install.sh"\n`, 'env -i hiding bash is refused');
blocked(`${accepted}nice -n 5 sh -c 'echo x'\n`, 'nice -n 5 hiding sh -c is refused');
blocked(`${accepted}command -- . "$D/other.sh"\n`, 'command -- hiding dot-source of a download is refused');

// Harmless wrapper uses, ordinary allowed commands, and quoted text must still pass.
ok(`env -i FOO=1 curl -fsSL "$BASE/$CH/dist/x" -o "$D/x"\n${accepted}`, 'env around an ordinary allowed command passes');
ok(`env -S "FOO=1 true"\n${accepted}`, 'env -S around an ordinary command passes');
ok(`nice -n 10 true\n${accepted}`, 'nice around an ordinary command passes');
ok(`time -p nohup true\n${accepted}`, 'chained wrappers around an ordinary command pass');
ok(`command -v sh >/dev/null\n${accepted}`, 'command -v query passes');
ok(`command -p true\n${accepted}`, 'command -p around an ordinary command passes');
ok(`exec 2>/dev/null\n${accepted}`, 'exec redirection with no command passes');
ok(`echo "exec sh $D/other.sh"\n${accepted}`, 'double-quoted wrapper text passes');
ok(`echo 'env -i FOO=1 nice -n 10 sh $D/other.sh'\n${accepted}`, 'single-quoted wrapper text passes');

ok(readFileSync(join(root, 'installer/install.sh'), 'utf8'), 'installer/install.sh passes the gate');

// origin/stable is still the pre-Release-B build, so a missing installer is a notice.
// A missing ref stays quiet. A channel that already has dist/install.sh stays quiet.
const notice = (repo) => {
  try {
    const out = execFileSync('sh', [join(root, 'tools/check-safety.sh'), '--stable-notice', repo], { encoding: 'utf8' });
    return { status: 0, out };
  } catch (e) {
    return { status: e.status ?? 1, out: `${e.stdout || ''}${e.stderr || ''}` };
  }
};
const initStable = (withInstaller) => {
  const box = mkdtempSync(join(tmpdir(), 'tess-stable-notice-'));
  const origin = join(box, 'origin.git');
  const repo = join(box, 'repo');
  const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  git(box, ['init', '-q', '--bare', origin]);
  git(box, ['init', '-q', repo]);
  writeFileSync(join(repo, 'README.md'), 'x\n');
  if (withInstaller) {
    mkdirSync(join(repo, 'dist'));
    writeFileSync(join(repo, 'dist/install.sh'), '#!/bin/sh\nexit 0\n');
  }
  git(repo, ['add', '.']);
  git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'stable']);
  git(repo, ['branch', '-M', 'stable']);
  git(repo, ['remote', 'add', 'origin', origin]);
  git(repo, ['push', '-q', 'origin', 'stable']);
  git(repo, ['fetch', '-q', 'origin']);
  return { box, repo };
};

const missing = initStable(false);
let n = notice(missing.repo);
rmSync(missing.box, { recursive: true, force: true });
assert.equal(n.status, 0, n.out);
assert.match(n.out, /new installs are refused until the first promote/, 'a stable channel with no installer is a notice, not a failure');
assert.doesNotMatch(n.out, /SAFETY CHECK FAILED/, 'the notice does not fail the check');

const present = initStable(true);
n = notice(present.repo);
rmSync(present.box, { recursive: true, force: true });
assert.equal(n.status, 0, n.out);
assert.doesNotMatch(n.out, /notice:/, 'a stable channel that has dist/install.sh stays quiet');

const bare = mkdtempSync(join(tmpdir(), 'tess-stable-noref-'));
try {
  execFileSync('git', ['init', '-q', bare]);
  n = notice(bare);
  assert.equal(n.status, 0, n.out);
  assert.equal(n.out.trim(), '', 'no origin/stable means no notice');
} finally {
  rmSync(bare, { recursive: true, force: true });
}

console.log(`forwarder gate tests passed (${cases} fixture cases + 3 stable-notice checks)`);
