// A Spotify copy, fake launchd and local downloads shared by the updater and failure tests.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
export const boxes = [];
const sha = (text) => createHash('sha256').update(text).digest('hex');
const INSTALL_ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

export function sandbox({ stock = false, fresh = false, realDoctor = false, tessName = 'Tess', denyDitto = false, firstOpen = false } = {}) {
  const box = mkdtempSync(join(tmpdir(), 'tess-updater-test-'));
  boxes.push(box);
  const tess = join(box, tessName);
  const state = join(tess, 'state');
  const bin = join(box, 'fake-bin');
  const spotify = join(box, 'Spotify.app');
  const apps = join(spotify, 'Contents', 'Resources', 'Apps');
  const config = join(box, 'config');
  const fixtures = join(box, 'fixtures');
  const home = join(box, 'home');
  const prefs = join(home, 'Library/Application Support/Spotify/prefs');
  mkdirSync(dirname(prefs), { recursive: true });
  if (!firstOpen) writeFileSync(prefs, '');
  const loaded = join(box, 'loaded');
  const agents = join(home, 'Library/LaunchAgents');
  for (const dir of [state, bin, apps, config, fixtures, loaded, agents, join(tess, 'bin', 'patcher')]) mkdirSync(dir, { recursive: true });
  for (const job of ['music.tess.guard', 'music.tess.wake', 'music.tess.mini']) { writeFileSync(join(loaded, job), ''); writeFileSync(join(agents, job + '.plist'), 'job'); }

  writeFileSync(join(spotify, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.spotify.client</string><key>CFBundleShortVersionString</key><string>1.3.9.2055</string></dict></plist>
`);
  mkdirSync(join(spotify, 'Contents', 'MacOS'));
  writeFileSync(join(spotify, 'Contents', 'MacOS', 'Spotify'), '');
  if (stock) {
    writeFileSync(join(apps, 'xpui.spa'), 'stock Spotify interface\n');
  } else {
    mkdirSync(join(apps, 'xpui', 'extensions'), { recursive: true });
    writeFileSync(join(apps, 'xpui', 'index.html'), 'spicetifyWrapper\n');
    writeFileSync(join(apps, 'xpui', 'extensions', 'theme.js'), 'TESS_BASELINE\n');
    writeFileSync(join(apps, 'xpui', 'user.css'), 'old css\n');
    writeFileSync(join(apps, 'xpui', 'colors.css'), 'old colors\n');
  }

  writeFileSync(join(box, 'install.sh'), readFileSync(join(root, 'installer', 'tess-install.sh')));
  writeFileSync(join(tess, 'updater.sh'), readFileSync(join(root, 'installer', 'updater.sh')));
  writeFileSync(join(tess, 'wake.sh'), readFileSync(join(root, 'installer', 'wake.sh')));
  chmodSync(join(tess, 'updater.sh'), 0o755);
  chmodSync(join(tess, 'wake.sh'), 0o755);
  // A known id, so an invite for this Mac can be made in a test (#137).
  writeFileSync(join(tess, 'install-id'), INSTALL_ID);
  writeFileSync(join(tess, 'updater.env'), `SPOTIFY='${spotify}'\nTESS_CONFIG='${config}'\nTESS_PARTS_CHANNEL='beta'\n`);
  writeFileSync(join(tess, 'doctor.sh'), realDoctor ? readFileSync(join(root, 'installer', 'doctor.sh')) : `#!/bin/zsh
echo "$1" >> "$TESS_DOCTOR_LOG"
if [ "$1" = --validate ] && [ -f "$TESS_REJECT" ] && grep -q "new installer" "$TESS_HOME/installer.sh"; then exit 1; fi
if [ "$1" = --report ]; then touch "$TESS_REPORTED"; fi
exit 0
`);
  chmodSync(join(tess, 'doctor.sh'), 0o755);
  writeFileSync(join(tess, 'installer.sh'), 'old installed installer\n');
  chmodSync(join(tess, 'installer.sh'), 0o755);
  if (!fresh) writeFileSync(join(state, 'installer'), `${sha('old installed installer\n')}\n`);
  writeFileSync(join(state, '.heartbeat'), '');

  writeFileSync(join(tess, 'bin', 'patcher', 'tess-verify'), `#!/bin/sh
[ "$TESS_VERIFY_FAIL" = 1 ] && exit 1
case "$1" in
  *support-install.sh) [ "$TESS_VERIFY_INSTALL_FAIL" = 1 ] && exit 1 ;;
esac
exit 0
`);
  writeFileSync(join(tess, 'bin', 'patcher', 'tess-patcher'), `#!/bin/zsh
APPS="$TESS_TEST_SPOTIFY/Contents/Resources/Apps"
case "$*" in
  *can-write*) exit "\${TESS_CAN_WRITE:-0}" ;;
  # The same checked swap the Go patcher does: copy beside Apps, check it, switch with two renames.
  *"swap-apps"*)
    # a test can hold a swap in the middle, to prove that a stop order never cuts one off
    [ -n "$TESS_SWAP_PAUSE" ] && { touch "$TESS_SWAP_PAUSE.entered"; while [ ! -f "$TESS_SWAP_PAUSE.release" ]; do sleep 0.05; done; }
    [ -n "$TESS_SWAP_EXIT" ] && { echo "tess-patcher: macOS denied the copy" >&2; exit "$TESS_SWAP_EXIT"; }
    [ "$TESS_SWAP_FAIL" = 1 ] && exit 1
    dest=$2; src=$3
    [ -d "$src" ] || exit 1
    old="$dest.tess-old"; new="$dest.tess-new"
    if [ ! -d "$dest" ] && [ -d "$old" ]; then mv "$old" "$dest" || exit 1; fi
    rm -rf "$new"; mkdir -p "$new" || exit 3
    cp -R "$src"/. "$new"/ || { rm -rf "$new"; exit 1; }
    { [ -s "$new/xpui.spa" ] || [ -s "$new/xpui/index.html" ]; } || { rm -rf "$new"; exit 1; }
    rm -rf "$old"
    if [ -d "$dest" ]; then mv "$dest" "$old" || { rm -rf "$new"; exit 1; }; fi
    mv "$new" "$dest" || { [ -d "$old" ] && mv "$old" "$dest"; rm -rf "$new"; exit 1; }
    rm -rf "$old"; [ -n "$TESS_SWAP_PAUSE" ] && touch "$TESS_SWAP_PAUSE.done"; exit 0 ;;
  *"backup apply"*)
    echo apply >> "$TESS_PATCHER_LOG"
    stage="$APPS.tess-fake"; rm -rf "$stage"; mkdir -p "$stage/xpui/extensions"
    echo spicetifyWrapper > "$stage/xpui/index.html"
    echo TESS_BASELINE > "$stage/xpui/extensions/theme.js"
    echo css > "$stage/xpui/user.css"
    echo colors > "$stage/xpui/colors.css"
    if [ "$TESS_APPLY_FAIL" = 1 ]; then
      echo partial > "$stage/xpui/index.html"
      rm -rf "$APPS"; mv "$stage" "$APPS"; exit 1
    fi
    rm -rf "$APPS"; mv "$stage" "$APPS"; exit 0 ;;
  *" -v"*|-v) exit 0 ;;
  config*)
    echo "$@" >> "$TESS_PATCHER_LOG"
    if [ "$2" = spotify_path ] && [ "$SPICETIFY_CONFIG" != "$TESS_CONFIG" ]; then
      echo "$3" > "$SPICETIFY_CONFIG/target"
    fi
    exit 0 ;;
  refresh*)
    [ "$TESS_SKIP_REFRESH" = 1 ] && exit 0
    target=$(cat "$SPICETIFY_CONFIG/target") || exit 1
    [ "$target" = "\${SPICETIFY_CONFIG%/*}/theme-spotify" ] || exit 1
    cp "$SPICETIFY_CONFIG/Themes/Tess/theme.js" "$target/Apps/xpui/extensions/theme.js" || exit 1
    cp "$SPICETIFY_CONFIG/Themes/Tess/user.css" "$target/Apps/xpui/user.css" || exit 1
    exit 0 ;;
esac
exit 0
`);
  chmodSync(join(tess, 'bin', 'patcher', 'tess-verify'), 0o755);
  chmodSync(join(tess, 'bin', 'patcher', 'tess-patcher'), 0o755);

  writeFileSync(join(bin, 'pmset'), '#!/bin/sh\n[ "$TESS_PLAYING" = 1 ] && echo \'pid 42(Spotify): PreventUserIdleSystemSleep named: "Spotify playing audio"\'\n');
  // A launchd that keeps its state, so a job that is booted out is really gone and one that is bootstrapped is there:
  // the installer waits until the helpers it stopped are gone before it takes the marker.
  writeFileSync(join(bin, 'launchctl'), `#!/bin/sh
echo "$@" >> "$TESS_LAUNCH_LOG"
label=\${2##*/}
case "$1" in
  print) [ -f "$TESS_LOADED_DIR/$label" ] || exit 113 ;;
  bootout) [ "$label" = "$TESS_STUCK_JOB" ] && exit 5; rm -f "$TESS_LOADED_DIR/$label" ;;
  kickstart) [ -n "$TESS_KICKSTART_FAIL" ] && exit 5 ;;
  bootstrap) [ -n "$TESS_NO_BOOTSTRAP" ] && exit 5; l=\${3##*/}; : > "$TESS_LOADED_DIR/\${l%.plist}" ;;
esac
exit 0
`);
  writeFileSync(join(bin, 'open'), '#!/bin/sh\necho "$@" >> "$TESS_OPEN_LOG"\nexit 0\n');
  writeFileSync(join(bin, 'curl'), `#!/bin/sh
echo "$@" >> "$TESS_CURL_LOG"
[ "$TESS_LIST_FAIL" = 1 ] && exit 22
out=""; url=""; fmt=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out=$2; shift 2 ;;
    -w) fmt=$2; shift 2 ;;
    *://*) url=$1; shift ;;
    *) shift ;;
  esac
done
# <body> <status>: the body goes where -o points, and -w '%{http_code}' prints the status, as curl does.
send() {
  if [ -n "$out" ]; then printf '%s' "$1" > "$out"; else printf '%s' "$1"; fi
  [ "$fmt" = '%{http_code}' ] && printf '%s' "$2"
  return 0
}
case "$url" in
  *components.txt*)
    if [ -n "$TESS_LIST_PAUSE" ]; then
      touch "$TESS_LIST_PAUSE.entered"
      while [ ! -f "$TESS_LIST_PAUSE.release" ]; do sleep 0.05; done
    fi
    cp "$TESS_COMPONENTS" "$out" ;;
  test://patcher.tgz) cp "$TESS_INSTALL_DIST/patcher.tgz" "$out" ;;
  test://theme.tgz) cp "$TESS_INSTALL_DIST/theme.tgz" "$out" ;;
  test://updater.sh) cp "$TESS_INSTALL_DIST/updater.sh" "$out" ;;
  test://doctor.sh) cp "$TESS_INSTALL_DIST/doctor.sh" "$out" ;;
  *components.sig*) cp "$TESS_SIGNATURE" "$out" ;;
  */v1/support/invite/check)
    [ "$TESS_INVITE_CHECK_FAIL" = 1 ] && exit 22
    send "\${TESS_INVITE_CHECK_JSON-{\\"invited\\":false}}" 200 ;;
  */v1/support/invite/claim)
    # A network miss is an exit code, not a status: it must never look like an answer.
    [ "$TESS_INVITE_CLAIM_FAIL" = 1 ] && exit 22
    send "\${TESS_INVITE_CLAIM_JSON-{\\"error\\":\\"not found\\"}}" "\${TESS_INVITE_CLAIM_STATUS:-200}" ;;
  *support-install.sig)
    [ "$TESS_SUPPORT_ASSET_FAIL" = 1 ] && exit 22
    cp "$TESS_SUPPORT_SIG" "$out" ;;
  *support-install.sh)
    [ "$TESS_SUPPORT_ASSET_FAIL" = 1 ] && exit 22
    cp "$TESS_SUPPORT_INSTALL" "$out" ;;
  *dist/manifest.json) send '{"version":"10.0.0"}' 200 ;;
  test://doctor) cp "$TESS_DOCTOR_ASSET" "$out" ;;
  test://installer)
    if [ -n "$TESS_CURL_PAUSE" ]; then
      touch "$TESS_CURL_PAUSE.entered"
      while [ ! -f "$TESS_CURL_PAUSE.release" ]; do sleep 0.05; done
    fi
    cp "$TESS_ASSET" "$out" ;;
  test://invite) cp "$TESS_INVITE_ASSET" "$out" ;;
  *) exit 22 ;;
esac
`);
  for (const name of ['pmset', 'launchctl', 'curl', 'open']) chmodSync(join(bin, name), 0o755);
  if (denyDitto) {
    // macOS App Management, as the kernel enforces it for a script launchd started under /bin/zsh: /usr/bin/ditto
    // may not create anything inside Spotify.app. Copying *out* of Spotify is allowed, which is what the staging does.
    writeFileSync(join(bin, 'ditto'), `#!/bin/sh
last=""
for a in "$@"; do case "$a" in -*) ;; *) last=$a ;; esac; done
case "$last" in
  "$TESS_TEST_SPOTIFY"/Contents/Resources/*)
    echo "ditto: $last: Operation not permitted" >&2
    echo "$last" >> "$TESS_DITTO_LOG"
    exit 71 ;;
esac
exec /usr/bin/ditto "$@"
`);
    chmodSync(join(bin, 'ditto'), 0o755);
  }

  const asset = '#!/bin/sh\necho new installer\n';
  const assetSha = sha(asset);
  const supportInstall = `#!/bin/sh
printf '%s' "\${TESS_SUPPORT_TOKEN-}" > "$TESS_INSTALL_TOKEN_OUT"
printf '%s' "$*" > "$TESS_INSTALL_ARGV_OUT"
[ -n "\${TESS_INSTALL_SLEEP-}" ] && sleep "$TESS_INSTALL_SLEEP"
exit "\${TESS_INSTALL_EXIT:-0}"
`;
  const supportInstallSha = sha(supportInstall);
  writeFileSync(join(fixtures, 'installer.sh'), asset);
  writeFileSync(join(fixtures, 'components.txt'), `installer ${assetSha} test://installer test-source\nversion 9.9.9\nsupport-install ${supportInstallSha}\n`);
  writeFileSync(join(fixtures, 'components.sig'), 'test-signature\n');
  // The signed Tess Support installer (real one: support/mac/install.sh). The sandbox stands in for it with a stub that
  // records the token it was handed, so the test can prove how it arrived.
  writeFileSync(join(fixtures, 'support-install.sh'), supportInstall);
  writeFileSync(join(fixtures, 'support-install.sig'), 'support-signature\n');

  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    TESS_TEST: '1',
    HOME: home,
    TESS_HOME: tess,
    TESS_SPOTIFY: spotify,
    TESS_CONFIG: config,
    TESS_TEST_SPOTIFY: spotify,
    TESS_FORCE: '1',
    TESS_COMPONENTS: join(fixtures, 'components.txt'),
    TESS_SIGNATURE: join(fixtures, 'components.sig'),
    TESS_ASSET: join(fixtures, 'installer.sh'),
    TESS_CURL_LOG: join(box, 'curl.log'),
    TESS_DOCTOR_LOG: join(box, 'doctor.log'),
    TESS_PATCHER_LOG: join(box, 'patcher.log'),
    TESS_LAUNCH_LOG: join(box, 'launchctl.log'),
    TESS_LOADED_DIR: loaded,
    TESS_DITTO_LOG: join(box, 'ditto.log'),
    TESS_REJECT: join(box, 'reject'),
    TESS_REPORTED: join(box, 'reported'),
    // The invite check and the support installer (#137). The inbox here is the fake curl's own address, so a sandbox
    // can never reach the real Worker.
    TESS_INBOX: 'test://inbox',
    TESS_SUPPORT_CONFIG: join(box, 'hermes', 'profiles', 'tess-support', 'config.yaml'),
    TESS_SUPPORT_INSTALL: join(fixtures, 'support-install.sh'),
    TESS_SUPPORT_SIG: join(fixtures, 'support-install.sig'),
    TESS_INSTALL_TOKEN_OUT: join(box, 'support-token.out'),
    TESS_INSTALL_ARGV_OUT: join(box, 'support-argv.out'),
    TESS_OPEN_LOG: join(box, 'open.log'),
  };
  const run = (extra = {}) => execFileSync('/bin/zsh', [join(tess, 'updater.sh')], { env: { ...env, ...extra }, encoding: 'utf8' });
  return { box, bin, tess, state, spotify, apps, config, fixtures, env, asset, assetSha, prefs, run, loaded, agents };
}

// A dist the real installer can install from, so a test can run the installer itself beside a running update.
export const installDist = (s) => {
  const dist = join(s.box, 'install-dist');
  const theme = join(s.box, 'install-theme', 'Tess');
  mkdirSync(dist, { recursive: true });
  mkdirSync(theme, { recursive: true });
  writeFileSync(join(theme, 'theme.js'), '// theme\n');
  execFileSync('tar', ['-czf', join(dist, 'patcher.tgz'), '-C', join(s.tess, 'bin', 'patcher'), '.']);
  execFileSync('tar', ['-czf', join(dist, 'theme.tgz'), '-C', join(s.box, 'install-theme'), 'Tess']);
  writeFileSync(join(dist, 'updater.sh'), readFileSync(join(root, 'installer', 'updater.sh')));
  writeFileSync(join(dist, 'doctor.sh'), readFileSync(join(root, 'installer', 'doctor.sh')));
  const h = (f) => sha(readFileSync(join(dist, f)));
  writeFileSync(join(dist, 'components.txt'), [
    `patcher ${h('patcher.tgz')} test://patcher.tgz src`,
    `theme ${h('theme.tgz')} test://theme.tgz src`,
    `updater ${h('updater.sh')} test://updater.sh src`,
    `doctor ${h('doctor.sh')} test://doctor.sh src`,
    'version 9.9.9',
  ].join('\n') + '\n');
  return dist;
};
export const installerEnv = (s, dist, extra = {}) => ({
  ...s.env,
  TESS_DIST_BASE: 'test://dist',
  TESS_CHANNEL: 'stable',
  TESS_VERIFY: join(s.tess, 'bin', 'patcher', 'tess-verify'),
  TESS_COMPONENTS: join(dist, 'components.txt'),
  TESS_INSTALL_DIST: dist,
  ...extra,
});
