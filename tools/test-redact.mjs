// The one privacy filter every report path uses, run against real-looking samples.
// Proves: nothing personal survives it, ordinary words are left alone, and the four copies cannot drift.
// Run: node tools/test-redact.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const FILES = ['installer/redact.sh', 'installer/tess-install.sh', 'installer/doctor.sh', 'installer/rescue.sh'];
const Home = '/Users/sam.jones';
const box = mkdtempSync(join(tmpdir(), 'tess-redact-test-'));
const bin = join(box, 'bin');
mkdirSync(bin);
// a Mac that is not the test machine: one account name, two computer names
writeFileSync(join(bin, 'id'), '#!/bin/sh\n[ "$1" = -un ] && printf "%s\\n" "${TEST_ACCOUNT:-sam.jones}"\nexit 0\n');
writeFileSync(join(bin, 'scutil'), '#!/bin/sh\n[ "$1" = --get ] || exit 1\ncase "$2" in\n  ComputerName) echo "Sam\'s MacBook Pro" ;;\n  LocalHostName) echo "Sams-MacBook-Pro" ;;\nesac\n');
for (const f of ['id', 'scutil']) chmodSync(join(bin, f), 0o755);

// The function as it stands in a file, so the test runs the shipped copy rather than a copy written here.
function extract(file) {
  const text = readFileSync(join(root, file), 'utf8');
  const start = text.indexOf('\ntess_redact() {');
  assert.ok(start > 0, `${file} defines tess_redact`);
  const end = text.indexOf('\n}\n', start + 1);
  assert.ok(end > start, `${file} closes tess_redact`);
  return text.slice(start + 1, end + 2);
}
const redact = (fn, input, home = Home, account = 'sam.jones') => execFileSync('/bin/sh', ['-c', `${fn}\ntess_redact`], {
  input, encoding: 'utf8', env: { ...process.env, HOME: home, TEST_ACCOUNT: account, PATH: `${bin}:${process.env.PATH}` },
});

// Home folders that a pattern of "ordinary" letters stops inside, each with the account name macOS would give it.
// [what is in the report, what may leave the Mac, home folder, account]
const HOMES = [
  ['/Users/sam jones/Library/x', '~/Library/x', '/Users/sam jones', 'sam'],
  ['ls: /Users/sam jones/a: No such file', 'ls: ~/a: No such file', '/Users/sam jones', 'sam'],
  ['/Users/zoë/Music', '~/Music', '/Users/zoë', 'zoe'],
  ["/Users/pat o'neil/Music", '~/Music', "/Users/pat o'neil", 'pat'],
  ['/Users/back\\nslash/Music', '~/Music', '/Users/back\\nslash', 'zz'],
  ['/Users/tom&jerry/Music', '~/Music', '/Users/tom&jerry', 'tomjerry'],
  ["cp '/Users/ann lee/a' '/Users/bo wu/b'", "cp '~/a' '~/b'", Home, 'sam.jones'],
  ['from /Users/ann lee to /Users/bo wu/b', 'from ~~/b', Home, 'sam.jones'],
  ['/Users//ann lee/b', '~/b', Home, 'sam.jones'],
  ['/Users/ann lee was here', '~ (withheld)', Home, 'sam.jones'],
  ['saw "/Users/ann lee"', 'saw "~ (withheld)', Home, 'sam.jones'],
  [Home, '~', Home, 'sam.jones'],
  [`HOME=${Home}`, 'HOME=~', `${Home}/`, 'sam.jones'],
  // a home outside /Users, and one whose name another folder starts with
  ['/Volumes/Big Disk/kim/Music and /Volumes/Big Disk/kimberly/Music', '~/Music and ~/Music', '/Volumes/Big Disk/kim', 'zz'],
  ['/Volumes/Big Disk/kimberly', '~ (withheld)', '/Volumes/Big Disk/kim', 'zz'],
  ['/Volumes/Old Mac/Users/ann lee/Music', '/Volumes/Old Mac~/Music', Home, 'sam.jones'],
  ['/users/ann lee/Music and /USERS/bo wu/Music', '~/Music and ~/Music', Home, 'sam.jones'],
  ['/volumes/big disk/KIM/Music', '~/Music', '/Volumes/Big Disk/kim', 'zz'],
  ['ls /Users/ and /Users', 'ls ~/Users', Home, 'sam.jones'],
  ['ls /Users/', 'ls /Users/', Home, 'sam.jones'],
];

// What a report actually carries out of a broken install: paths, an ls owner column, both computer names, addresses.
const input = [
  '== /Applications/Spotify.app',
  `drwxr-xr-x  12 sam.jones  staff  384 15 Nov 12:00 ${Home}/Library/Application Support/Tess`,
  '/Users/other.person/Applications/Spotify.app',
  '/Users/sam.joneson/Library/x',
  "ComputerName Sam's MacBook Pro; LocalHostName Sams-MacBook-Pro.local",
  'mail sam.jones@example.com and bob_b@mail.co.uk',
  'macOS 15.1.1  staff  Applications Support  Spotify.app  sam.jones.bak',
  `${Home}/Library/Caches/com.spotify&co|pipe`,
  'files: $HOME and $(id -un) were printed by the shell, not by us',
].join('\n') + '\n';
const want = [
  '== /Applications/Spotify.app',
  'drwxr-xr-x  12 user  staff  384 15 Nov 12:00 ~/Library/Application Support/Tess',
  '~/Applications/Spotify.app',
  '~/Library/x',
  'ComputerName this-mac; LocalHostName this-mac.local',
  'mail (email) and (email)',
  'macOS 15.1.1  staff  Applications Support  Spotify.app  user.bak',
  '~/Library/Caches/com.spotify&co|pipe',
  'files: $HOME and $(id -un) were printed by the shell, not by us',
].join('\n') + '\n';

try {
  const copies = FILES.map((f) => extract(f));
  const unique = new Set(copies);
  assert.equal(unique.size, 1, 'every report path carries the same filter, byte for byte');

  for (const [i, file] of FILES.entries()) {
    assert.equal(redact(copies[i], input), want, `${file} removes exactly what it should`);
  }

  for (const [text, left, home, account] of HOMES) {
    assert.equal(redact(copies[0], `${text}\n`, home, account), `${left}\n`, `home folder ${home}: ${text}`);
  }

  // What the installer really sends: its own report_failure, with curl replaced by a file, and with ls and ps answering
  // for a made-up Mac so the result never depends on this one.
  const sent = join(box, 'sent.json'), mac = join(box, 'mac');
  mkdirSync(mac);
  writeFileSync(join(bin, 'curl'), `#!/bin/sh\ncat > '${sent}'\n`);
  writeFileSync(join(bin, 'ls'), '#!/bin/sh\nfor f; do case $f in -*) ;; *) echo "$f:"; echo "drwxr-xr-x  12 sam  staff  384 15 Nov 12:00 xpui" ;; esac; done\n');
  writeFileSync(join(bin, 'ps'), '#!/bin/sh\necho "/Users/sam jones/Applications/Spotify.app/Contents/MacOS/Spotify"\n');
  for (const f of ['curl', 'ls', 'ps']) chmodSync(join(bin, f), 0o755);
  const installer = readFileSync(join(root, 'installer/tess-install.sh'), 'utf8');
  const lift = (re) => { const m = installer.match(re); assert.ok(m, `the installer still has ${re}`); return m[0]; };
  const send = [lift(/^jstr\(\) \{.*$/m), copies[1], lift(/^report_failure\(\) \{[\s\S]*?^\}$/m)].join('\n');
  const failure = (message) => {
    execFileSync('/bin/sh', ['-c', `set -e\n${send}\nreport_failure "$1"`, 'sh', message], {
      encoding: 'utf8',
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: '/Users/sam jones', TEST_ACCOUNT: 'sam', HOME_TESS: mac, INBOX: 'http://test.invalid' },
    });
    return JSON.parse(readFileSync(sent, 'utf8'));
  };
  const report = failure("Can't write to /Users/sam jones/Applications/Spotify.app");
  assert.equal(report.status, "Can't write to ~/Applications/Spotify.app\n", 'the status line is filtered like the report under it');
  assert.match(report.body, /12 user  staff/, 'the report carries the folder listing');
  assert.match(report.body, /^~\/Applications\/Spotify\.app\/Contents\/MacOS\/Spotify$/m, 'and what is running');
  assert.ok(!/sam|jones/i.test(JSON.stringify(report).replaceAll(box, '')), 'no part of the name is anywhere in the report');
  // the 300-character limit falls inside a folder name: filtered first, nothing of the name is left at the edge
  const long = failure(`${'x'.repeat(285)} /Users/sam jones/a`);
  assert.ok(!/sam|jones/.test(long.status), 'a shortened status holds no piece of a name');

  // The three scripts that report must actually call it, and none may keep the old one-sided sed from SEC-10.
  for (const file of ['installer/tess-install.sh', 'installer/doctor.sh', 'installer/rescue.sh']) {
    const text = readFileSync(join(root, file), 'utf8');
    assert.match(text, /tess_redact/, `${file} uses the filter`);
    assert.ok(!text.includes('s|/Users/$(id -un)|~|g'),
      `${file} does not keep the old home-only redaction the installer had while the doctor did better`);
  }

  // Nothing is invented either: a line with no personal detail comes back unchanged.
  const plain = '== tess\nspotify: /Applications/Spotify.app\n1 problem(s), 0 fixed.\n';
  for (const [i, file] of FILES.entries()) assert.equal(redact(copies[i], plain), plain, `${file} leaves a plain report alone`);

  console.log('redact tests passed (four identical copies; homes of any account whatever the folder is called, the status line of the installer, account name, both computer names, emails removed; plain lines kept)');
} finally {
  rmSync(box, { recursive: true, force: true });
}
