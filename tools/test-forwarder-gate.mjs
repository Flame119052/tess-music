// The public install line may run a downloaded file only after tess-verify accepts it, and it never
// fetches an installer from main. The old gate only named two fallback paths and still said #77 allowed
// them. Run: node tools/test-forwarder-gate.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

const blocked = (body, why) => {
  const r = run(body);
  assert.notEqual(r.status, 0, why);
  assert.match(r.out, /forwarder-blocked/, why);
};

let r = run(accepted);
assert.equal(r.status, 0, r.out);
assert.match(r.out, /forwarder-ok/, 'the verified installer is the one shell of a download');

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

r = run(readFileSync(join(root, 'installer/install.sh'), 'utf8'));
assert.equal(r.status, 0, r.out);
assert.match(r.out, /forwarder-ok/, 'installer/install.sh passes the gate');

// The real public install line is also pinned by SHA-256 so no shell spelling can slip past
// forwarder_problem (part of #92). Tests operate only on scratch copies, never installer/install.sh.
const realInstall = readFileSync(join(root, 'installer/install.sh'));
const runPin = (file, env) => {
  try {
    const out = execFileSync('/bin/sh', [join(root, 'tools/check-safety.sh'), '--install-pin', file], {
      encoding: 'utf8',
      ...(env ? { env } : {}),
    });
    return { status: 0, out };
  } catch (e) {
    return { status: e.status ?? 1, out: `${e.stdout || ''}${e.stderr || ''}` };
  }
};

let pinCases = 0;
const pinBox = mkdtempSync(join(tmpdir(), 'tess-install-pin-'));
try {
  const unchanged = join(pinBox, 'install.sh');
  writeFileSync(unchanged, realInstall);
  pinCases++;
  let p = runPin(unchanged);
  assert.equal(p.status, 0, `unchanged copy of installer/install.sh passes the pin: ${p.out}`);
  assert.match(p.out, /install-pin-ok/, 'unchanged copy prints install-pin-ok');

  const forms = [
    ['/bin/sh "$D/x.sh"', 'full path /bin/sh'],
    ['/usr/bin/env sh "$D/x.sh"', 'full path /usr/bin/env sh'],
    ['sh -x "$D/x.sh"', 'shell option sh -x'],
    ['sh -- "$D/x.sh"', 'shell option sh --'],
    ['sh < "$D/x.sh"', 'shell stdin redirect sh <'],
    ['"$D/x.sh"', 'direct execution of downloaded file'],
    ['exec "$D/x.sh"', 'exec of downloaded file'],
    ['sh "${D}/x.sh"', 'braced variable spelling ${D}'],
    ['\\sh "$D/x.sh"', 'backslash-escaped \\sh'],
    ['`cat "$D/x.sh"`', 'backticks execution'],
    ['while sh "$D/x.sh"; do break; done', 'shell after while'],
    ['if false; then :; elif sh "$D/x.sh"; then :; fi', 'shell after elif'],
    ['printf \'%s\\n\' "$D/x.sh" | xargs sh', 'xargs launcher'],
    ['sudo sh "$D/x.sh"', 'sudo launcher'],
    ['caffeinate sh "$D/x.sh"', 'caffeinate launcher'],
    ['builtin eval "$(cat "$D/x.sh")"', 'builtin eval launcher'],
    ['exec sh "$D/x.sh"', 'exec wrapper'],
    ['env -i FOO=1 sh "$D/x.sh"', 'env -i FOO=1 wrapper'],
    ['nice -n 10 sh "$D/x.sh"', 'nice -n 10 wrapper'],
    ['command -- sh "$D/x.sh"', 'command -- wrapper'],
    ['exec -a fake sh "$D/x.sh"', 'exec -a wrapper'],
    ['nohup sh "$D/x.sh"', 'nohup wrapper'],
    ['time -p sh "$D/x.sh"', 'time -p wrapper'],
  ];
  for (const [line, label] of forms) {
    const mutated = join(pinBox, 'mutated.sh');
    writeFileSync(mutated, Buffer.concat([realInstall, Buffer.from(`\n${line}\n`)]));
    pinCases++;
    p = runPin(mutated);
    assert.notEqual(p.status, 0, `${label} must be refused by the install pin`);
    assert.match(p.out, /SAFETY CHECK FAILED/, `${label} reports SAFETY CHECK FAILED`);
    assert.match(p.out, /review.*pin|pin.*review/i, `${label} explains review and new pin`);
  }

  // Flip a single byte in a comment so syntax and forwarder_problem both stay valid.
  const oneByte = Buffer.from(realInstall);
  const idx = oneByte.indexOf(Buffer.from('Tess Music install line'));
  assert.ok(idx >= 0, 'comment anchor exists in installer/install.sh');
  oneByte[idx] = oneByte[idx] === 0x54 ? 0x74 : 0x54;
  const flipped = join(pinBox, 'one-byte.sh');
  writeFileSync(flipped, oneByte);
  pinCases++;
  p = runPin(flipped);
  assert.notEqual(p.status, 0, 'one changed byte must be refused by the install pin');
  assert.match(p.out, /SAFETY CHECK FAILED/, 'one changed byte reports SAFETY CHECK FAILED');

  // Missing file and missing argument must fail.
  pinCases++;
  p = runPin(join(pinBox, 'does-not-exist.sh'));
  assert.notEqual(p.status, 0, 'missing file must fail the install pin');
  assert.match(p.out, /SAFETY CHECK FAILED/, 'missing file reports SAFETY CHECK FAILED');

  pinCases++;
  p = runPin('');
  assert.notEqual(p.status, 0, 'empty file argument must fail the install pin');
  assert.match(p.out, /SAFETY CHECK FAILED/, 'empty file argument reports SAFETY CHECK FAILED');

  // sha256sum fallback passes on hosts that have sha256sum without shasum.
  let sha256sumPath = '';
  try {
    sha256sumPath = execFileSync('/bin/sh', ['-c', 'command -v sha256sum'], { encoding: 'utf8' }).trim();
  } catch {}
  if (sha256sumPath) {
    const shaOnlyBin = join(pinBox, 'sha256sum-only');
    mkdirSync(shaOnlyBin);
    const dirnamePath0 = execFileSync('/bin/sh', ['-c', 'command -v dirname'], { encoding: 'utf8' }).trim();
    symlinkSync(dirnamePath0, join(shaOnlyBin, 'dirname'));
    symlinkSync(sha256sumPath, join(shaOnlyBin, 'sha256sum'));
    pinCases++;
    p = runPin(unchanged, { ...process.env, PATH: shaOnlyBin });
    assert.equal(p.status, 0, `sha256sum fallback passes on unchanged copy: ${p.out}`);
    assert.match(p.out, /install-pin-ok/, 'sha256sum fallback prints install-pin-ok');
  }

  // Failing hash command must fail (not silently pass or ignore exit code).
  const badBin = join(pinBox, 'bad-bin');
  mkdirSync(badBin);
  const badShasum = join(badBin, 'shasum');
  writeFileSync(badShasum, '#!/bin/sh\nexit 1\n');
  chmodSync(badShasum, 0o755);
  pinCases++;
  p = runPin(unchanged, { ...process.env, PATH: `${badBin}:${process.env.PATH}` });
  assert.notEqual(p.status, 0, 'failed shasum must fail the install pin');
  assert.match(p.out, /SAFETY CHECK FAILED/, 'failed shasum reports SAFETY CHECK FAILED');

  // Hash command that prints garbage and exits 0 must still fail.
  const junkBin = join(pinBox, 'junk-bin');
  mkdirSync(junkBin);
  const junkShasum = join(junkBin, 'shasum');
  writeFileSync(junkShasum, '#!/bin/sh\necho "not-a-digest"\n');
  chmodSync(junkShasum, 0o755);
  pinCases++;
  p = runPin(unchanged, { ...process.env, PATH: `${junkBin}:${process.env.PATH}` });
  assert.notEqual(p.status, 0, 'invalid digest output must fail the install pin');
  assert.match(p.out, /SAFETY CHECK FAILED/, 'invalid digest output reports SAFETY CHECK FAILED');

  // No hash tool on PATH must fail (keep dirname so check-safety.sh reaches the pin check).
  const emptyBin = join(pinBox, 'empty-bin');
  mkdirSync(emptyBin);
  const dirnamePath = execFileSync('/bin/sh', ['-c', 'command -v dirname'], { encoding: 'utf8' }).trim();
  symlinkSync(dirnamePath, join(emptyBin, 'dirname'));
  pinCases++;
  p = runPin(unchanged, { ...process.env, PATH: emptyBin });
  assert.notEqual(p.status, 0, 'missing hash tools must fail the install pin');
  assert.match(p.out, /SAFETY CHECK FAILED/, 'missing hash tools reports SAFETY CHECK FAILED');
  assert.match(p.out, /SHA-256/i, 'missing hash tools explains no SHA-256 tool was found');
} finally {
  rmSync(pinBox, { recursive: true, force: true });
}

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

console.log(`forwarder gate tests passed (12 forwarder fixtures + ${pinCases} install-pin cases + 3 stable-notice checks)`);
