#!/bin/zsh
# Tess's background helper. macOS runs it every few minutes and whenever Spotify's files change (LaunchAgent
# music.tess.guard). It does two jobs, and never deletes or restores anything of Spotify's:
#  1. After Spotify updates itself, it puts Tess back.
#  2. It keeps Tess's own parts current: the loader inside Spotify, the patcher, Tess Mini and this script. It reads
#     the signed list of parts for the stable channel, checks the signature and every file's checksum, and only then
#     installs. (The look and features update separately, inside Spotify, every time Spotify starts.)
# It also keeps the doctor (doctor.sh) and the rescue line (rescue/) installed, sends a small daily health report
# and asks the doctor to fix and report whenever something here fails (unless reports are off: tess reports off).
# Settings written by the installer: updater.env (SPOTIFY=...). Log: guard.log.
# >>> tess script guard: keep this block identical in every installer script (issue #107) >>>
# This file used to be able to act on a real Mac when nobody meant it, three ways: being sourced (a shell one-liner
# like `sh -c '. installer/tess-install.sh; …'` ran the whole real installer), having its text handed to a shell to run
# (`sh -c "$(cat installer/tess-install.sh)"`, or `eval` of that text), and being run from a git checkout, whose copy is
# for developing and for sandboxed tests, not for a real install. All three stop here, before anything is read,
# downloaded or changed. The published `curl … | sh` line is none of them: that shell reads the pipe as its own script,
# so it starts with no `-c` and no file to resolve.
_tess_sourced=""
_tess_embedded=""
if [ -n "${ZSH_VERSION-}" ]; then
  # zsh says where it is evaluating: a sourced file ends in ":file", `zsh -c …` and `eval` begin with "cmdarg", and a
  # script run as its own command is exactly "toplevel".
  case ${ZSH_EVAL_CONTEXT-} in
    *:file) _tess_sourced=1 ;;
    cmdarg|cmdarg:*|eval|eval:*|*:eval|*:eval:*) _tess_embedded=1 ;;
  esac
else
  # sh/bash puts a `c` in $- only when the commands were given to the shell as an argument (`sh -c …`), and `return`
  # works in a subshell only when this file was sourced.
  case $- in *c*) _tess_embedded=1 ;; esac
  if (return 0 2>/dev/null); then _tess_sourced=1; fi
fi
# A shell that kept the `-c` out of $- still shows it in its own command line. Only the argument list is compared: a
# piped script's is just "/bin/sh", so the published install line is left alone.
case "$(ps -o args= -p $$ 2>/dev/null) " in *" -c "*) _tess_embedded=1 ;; esac
if [ -n "$_tess_sourced" ]; then
  echo "Tess: this file was sourced, so it did nothing. Tess's installer, updater, doctor, rescue line and uninstaller act only when they are run as their own command, so sourcing one can never install, update, repair or remove anything." >&2
  echo "Tess: run it as its own command (sh ./file or zsh ./file), or use Tess's published install line." >&2
  return 1
fi
if [ -n "$_tess_embedded" ] && [ -z "${TESS_TEST-}" ] && [ "${TESS_REAL_INSTALL-}" != 1 ]; then
  echo "Tess: not run. This file's text was handed to a shell to run, as in sh -c \"...\" or eval, so the file itself is not what runs and its own checks cannot see it. Tess's installer, updater, doctor, rescue line and uninstaller act only when they are run as their own command." >&2
  echo "Tess: run it as its own command (sh ./file or zsh ./file), or use Tess's published install line; TESS_REAL_INSTALL=1 is the deliberate way through." >&2
  exit 1
fi
unset _tess_sourced _tess_embedded
# A development copy sits inside a git checkout or worktree (a .git folder or file somewhere above it). Outside a
# sandbox it must not act on a real Mac: it is not the installed copy, and its parts are not the signed ones users get.
# TESS_TEST=1 is the sandbox (AGENTS.md rule 2); TESS_REAL_INSTALL=1 is a person deliberately letting this exact copy act.
# zsh makes $0 the function's own name inside a function, so the path is taken once, here.
_tess_self=$0
# The home folder can be a symlink (`/tmp` is `/private/tmp`; a sandbox often is), so compare its real path as well.
_tess_home=$(CDPATH= cd -P -- "$HOME" 2>/dev/null && pwd -P) || _tess_home=$HOME
tess_guard_checkout() {
  _tg=$_tess_self
  case $_tg in
    */*) ;;
    # `cd installer && sh tess-install.sh` names no folder, so the folder is the current one. A piped copy
    # (`curl … | sh`) names the shell itself, not a file here, so it takes the branch above and the walk starts outside
    # any checkout: the pipe is allowed by that, not by this branch.
    *) [ -f "./$_tg" ] || return 1; _tg="./$_tg" ;;
  esac
  _tg=$(CDPATH= cd -P -- "$(dirname -- "$_tg")" 2>/dev/null && pwd -P) || return 1
  while [ -n "$_tg" ] && [ "$_tg" != "/" ]; do
    # A dotfiles repository in the home folder (`git init` in ~) is not a copy of Tess.
    [ "$_tg" = "$HOME" ] && return 1
    [ "$_tg" = "$_tess_home" ] && return 1
    [ -e "$_tg/.git" ] && return 0
    _tg=$(dirname -- "$_tg")
  done
  return 1
}
if [ -z "${TESS_TEST-}" ] && [ "${TESS_REAL_INSTALL-}" != 1 ] && tess_guard_checkout; then
  echo "Tess: not run. This copy ($_tg) is inside a git checkout, and a checkout's copy is for developing and for sandboxed tests, not for changing a real Mac." >&2
  echo "Tess: use Tess's published install line, or set TESS_REAL_INSTALL=1 if you really do mean to let this checkout act on this Mac." >&2
  exit 1
fi
# <<< tess script guard <<<
HOME_TESS="${TESS_HOME:-$HOME/Library/Application Support/Tess}"
[ -f "$HOME_TESS/updater.env" ] && . "$HOME_TESS/updater.env"
[ -n "$TESS_CONFIG" ] && export SPICETIFY_CONFIG="$TESS_CONFIG"
CONF="${TESS_CONFIG:-$HOME/.config/tess-patcher}"
APPS="$SPOTIFY/Contents/Resources/Apps"
PATCHER="$HOME_TESS/bin/patcher/tess-patcher"
VERIFY="$HOME_TESS/bin/patcher/tess-verify"
STATE="$HOME_TESS/state"
LOCK="$HOME_TESS/.installing"
# The invite dialog has a lock of its own: it can wait 15 minutes, and the update lock above must never be held that long.
SLOCK="$STATE/.support-invite.lock"
LOG="$HOME_TESS/guard.log"
REPO="Flame119052/tess-music"
log() { echo "$(date '+%F %T') $*" >> "$LOG"; }
trouble=""
problem() { log "$*"; trouble=1; }
doctor() { [ -f "$HOME_TESS/doctor.sh" ] && TESS_DOCTOR_OWNER="$lock_owner" /bin/zsh "$HOME_TESS/doctor.sh" "$1" >/dev/null 2>&1; }
report_parts_failure() {
  local stamp="$STATE/.parts-list-reported"
  if [ ! -f "$stamp" ] || [ -n "$(find "$stamp" -mmin +1440 2>/dev/null)" ]; then
    touch "$stamp"
    doctor --report
  fi
}
# Values Tess stores or hands to another program are escaped where they are written: a folder called "Tom & Jerry"
# still produces a launchd file macOS can read, and a Spotify version in a notification cannot end the AppleScript string.
xml_esc() { printf '%s' "$1" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g'; }
as_esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
notify() { [ -n "$TESS_TEST" ] || osascript -e "display notification \"$(as_esc "$1")\" with title \"Tess Music\"" >/dev/null 2>&1; }
spotify_running() { { [ -n "$TESS_TEST" ] && [ "$TESS_TEST_SPOTIFY_RUNNING" = 1 ]; } || { [ -z "$TESS_TEST" ] && pgrep -x Spotify >/dev/null; }; }
# Playing audio makes macOS hold a sleep assertion for Spotify, usually filed by coreaudiod "Created for PID: <Spotify>".
# pmset needs no permission (osascript would ask every user). macOS awk has no IGNORECASE, so match both cases.
spotify_playing() {
  pids=" $(pgrep -f '/Spotify.app/Contents/' 2>/dev/null | tr '\n' ' ') "
  pmset -g assertions 2>/dev/null | LC_ALL=C awk -v pids="$pids" '
    /Created for PID:/ { n = $0; sub(/^.*Created for PID:[[:space:]]*/, "", n); sub(/[^0-9].*$/, "", n); if (n != "" && index(pids, " " n " ")) found = 1 }
    /\(Spotify/ && /[Aa]udio|[Pp]laying/ { found = 1 }
    END { exit !found }'
}
restart_spotify_when_idle() {
  spotify_running || { rm -f "$STATE/.restart-pending"; return 0; }
  if spotify_playing; then
    touch "$STATE/.restart-pending"
    log "Spotify restart deferred while music is playing"
    return 1
  fi
  rm -f "$STATE/.restart-pending"
  [ -n "$TESS_TEST" ] && { log "Spotify restarted (test)"; return 0; }
  pkill -TERM -x Spotify 2>/dev/null || true
  for i in {1..40}; do pgrep -x Spotify >/dev/null || break; sleep 0.5; done
  pgrep -x Spotify >/dev/null && pkill -KILL -x Spotify 2>/dev/null || true
  open -a "$SPOTIFY"
}

# The Liquid Glass card (mini/TessInvite.swift, the signed `invite` part) handles the App Management permission prompt
# (version >= 3; older cards promise more than Tess can) and Tess Support invites/progress. Never pass tokens, install IDs, or invite IDs to it (`env -u`).
SUPPORT_UI="$HOME_TESS/bin/tess-invite"
support_ui() { [ -x "$SUPPORT_UI" ] && [ -f "$SUPPORT_UI" ]; }

# Krish invites one Mac by its 32-hex install id (`tools/reports.mjs support invite add …`, run on his Mac). Nothing about Tess
# Support is downloaded, shown or even mentioned unless this Mac was invited, and the check answers only yes or no.
SUPPORT_INBOX="https://tess-music-player.janus.ing"
[ -n "$TESS_TEST" ] && [ -n "${TESS_INBOX:-}" ] && SUPPORT_INBOX=$TESS_INBOX
SUPPORT_CONFIG="$HOME/.hermes/profiles/tess-support/config.yaml"
[ -n "$TESS_TEST" ] && [ -n "${TESS_SUPPORT_CONFIG:-}" ] && SUPPORT_CONFIG=$TESS_SUPPORT_CONFIG
# Status file polled by Spotify/Tess Mini during an in-app install and watched by `tess-invite progress`.
SUPPORT_STATUS="$STATE/.support-invite-status"
support_status() { printf '%s\n' "$1" > "$SUPPORT_STATUS.tmp" && mv -f "$SUPPORT_STATUS.tmp" "$SUPPORT_STATUS"; }
support_in_app() {
  [ "${TESS_SUPPORT_ACTION:-}" = "install" ] || return 0
  printf '{"phase":"%s","progress":%s,"step":"%s","detail":"%s"}\n' "$1" "$2" "$3" "$4" > "$SUPPORT_STATUS.tmp" \
    && mv -f "$SUPPORT_STATUS.tmp" "$SUPPORT_STATUS"
}
support_app_open() {
  local app="$HOME/Applications/Tess Support.app"
  { [ -n "$TESS_TEST" ] || [ -d "$app" ]; } && open "$app" >/dev/null 2>&1
  return 0
}

CHANNEL="${TESS_PARTS_CHANNEL:-stable}"
# GitHub's API is read live but allows 60 reads an hour per network; the raw file address is the fallback.
get() { curl -fsSL --max-time 60 -H "Accept: application/vnd.github.raw" "https://api.github.com/repos/$REPO/contents/dist/$1?ref=$CHANNEL" -o "$2" \
  || curl -fsSL --max-time 60 "https://raw.githubusercontent.com/$REPO/$CHANNEL/dist/$1" -o "$2"; }

fetch_fail() {
  local log_msg=$1 step=$2 detail=$3
  if [ "${TESS_SUPPORT_ACTION:-}" = "install" ]; then
    log "support invite: $log_msg"
    support_in_app failed 0 "$step" "$detail"
  else
    problem "$log_msg"
    report_parts_failure
  fi
}

# A truncated file can retain its executable bit. Check the installed tools
# as well as downloaded replacements before trusting their exit status.
usable_executable() { [ -f "$1" ] && [ ! -L "$1" ] && [ -s "$1" ] && [ -x "$1" ]; }
usable_patcher() {
  usable_executable "$1/tess-patcher" && usable_executable "$1/tess-verify"
}
fetch_components() {
  if ! get components.txt "$TMP/components.txt" || ! get components.sig "$TMP/components.sig"; then
    fetch_fail "parts list download failed" "Download failed" "Could not reach GitHub. Check your connection and click Try again."
    return 1
  fi
  if ! usable_executable "$VERIFY" || ! "$VERIFY" "$TMP/components.txt" "$(tr -d '\n' < "$TMP/components.sig")"; then
    fetch_fail "parts list failed its signature check; ignored" "Signature check failed" "Could not verify the release list. Try again in a moment."
    return 1
  fi
  rm -f "$STATE/.parts-list-reported"
  # each line: name sha256 url source-hash (and one "version X.Y.Z" and one "rev N" line)
  rev=$(awk '$1 == "rev" { print $2 }' "$TMP/components.txt")
  last=$(cat "$STATE/rev-$CHANNEL" 2>/dev/null); case "$last" in ''|*[!0-9]*) last=0 ;; esac
  if [ -z "$rev" ]; then
    # A pre-rev list is only acceptable before this channel has ever installed a rev; otherwise it is a replay.
    [ "$last" -gt 0 ] && { fetch_fail "parts list has no rev but $last is installed; ignored" "Verification failed" "Release check failed. Try again shortly."; return 1; }
  else
    case "$rev" in *[!0-9]*) fetch_fail "parts list has a bad rev; ignored" "Verification failed" "Could not verify the release version. Try again shortly."; return 1 ;; esac
    # correctly signed is not enough: an older list served by a mirror is still a downgrade
    [ "$rev" -ge "$last" ] || { fetch_fail "parts list is older than the one already installed ($rev < $last); ignored" "Mirror out of date" "Try again in a minute once mirrors finish updating."; return 1; }
  fi
  # Only record the version once the list is accepted, so a refused downgrade cannot relabel the install.
  awk '$1 == "version" { print $2 }' "$TMP/components.txt" > "$STATE/version.new" && [ -s "$STATE/version.new" ] && mv "$STATE/version.new" "$STATE/version" || rm -f "$STATE/version.new"
  return 0
}

support_ask() {
  if support_ui; then
    local ui_rc
    env -u TESS_SUPPORT_TOKEN "$SUPPORT_UI" ask --timeout 900 >/dev/null 2>&1 </dev/null; ui_rc=$?
    case $ui_rc in
      0) printf '%s\n' install; return 0 ;;
      1) printf '%s\n' decline; return 0 ;;
      2) return 0 ;;
    esac
    log "support invite: the card exited $ui_rc; asking with the plain dialog"
  fi
  if [ -n "$TESS_TEST" ]; then
    [ -n "${TESS_TEST_INVITE_WAIT:-}" ] && sleep "$TESS_TEST_INVITE_WAIT"
    case "${TESS_TEST_INVITE_ANSWER:-}" in
      install|decline) printf '%s\n' "$TESS_TEST_INVITE_ANSWER" ;;
    esac
    return 0
  fi
  lsappinfo info -only bundleid $(lsappinfo front 2>/dev/null) 2>/dev/null | grep -q '"com.spotify.client"' || return 0
  local res
  res=$(osascript -e 'display dialog "Krish invited you to Tess Support — a private helper in your Dock that can check Spotify and send him a bug note when something looks off. Nothing runs unless you open it.

Install Tess Support?" with title "Tess Music" buttons {"Not now", "Install"} default button 2 giving up after 900' 2>/dev/null) || res=""
  case "$res" in
    *"gave up:true"*) return 0 ;;
    *"button returned:Install"*) printf '%s\n' install ;;
    *"button returned:Not now"*) printf '%s\n' decline ;;
  esac
  return 0
}

support_welcome() {
  local app="$HOME/Applications/Tess Support.app"
  if [ -n "$TESS_TEST" ]; then
    [ "${TESS_TEST_WELCOME_ANSWER:-}" = open ] && open "$app" >/dev/null 2>&1
    return 0
  fi
  local res
  res=$(osascript -e 'display dialog "Tess Support is now in your Dock.

Click Tess Support anytime something in Spotify looks off — it can run a quick check, ask before taking a screenshot, and send Krish a note. Nothing runs unless you open it." with title "Tess Music" buttons {"Done", "Open Tess Support"} default button 1 giving up after 900' 2>/dev/null) || res=""
  case "$res" in
    *"button returned:Open Tess Support"*) [ -d "$app" ] && open "$app" >/dev/null 2>&1 ;;
  esac
  return 0
}

check_support_invite() {
  local in_app=0
  [ "${TESS_SUPPORT_ACTION:-}" = "install" ] && in_app=1
  if ! usable_executable "$VERIFY"; then
    support_in_app failed 0 "Setup cannot verify files" "Tess verifier is missing. Run tess doctor and try again."
    return 0
  fi
  # They already have it: never mention it, never ask again.
  if [ -f "$SUPPORT_CONFIG" ] || [ -f "$HOME_TESS/support/current/installed.json" ]; then
    rm -f "$STATE/.support-invited"
    support_in_app done 1.0 "Tess Support is ready" "Open the chat right inside Spotify."
    return 0
  fi
  # Keep two invite runs from overlapping. Wait briefly if the user clicked Install in-app while a background check holds SLOCK.
  [ -d "$SLOCK" ] && [ -n "$(find "$SLOCK" -maxdepth 0 -mmin +60 2>/dev/null)" ] && rmdir "$SLOCK" 2>/dev/null
  local _sl_try=0
  while ! mkdir "$SLOCK" 2>/dev/null; do
    if [ "$in_app" -eq 1 ] && [ $_sl_try -lt 10 ]; then
      _sl_try=$((_sl_try + 1))
      sleep 1
      continue
    fi
    support_in_app failed 0 "Setup is already running" "Wait a moment and click Try again."
    return 0
  done
  trap 'rmdir "$SLOCK" 2>/dev/null' EXIT
  local iid invited invite_id body tok rc code claim want have
  iid=$(tr -d '[:space:]' < "$HOME_TESS/install-id" 2>/dev/null) || iid=""
  case "$iid" in ''|*[!0-9a-f]*) iid="" ;; esac
  if [ ${#iid} -ne 32 ]; then
    support_in_app failed 0 "Install ID missing" "Run tess doctor and click Try again."
    return 0
  fi
  if ! curl -fsS --max-time 30 -H "content-type: application/json" --data-binary "{\"install\":\"$iid\"}" \
    "$SUPPORT_INBOX/v1/support/invite/check" -o "$TMP/invite-check.json" 2>/dev/null; then
    log "support invite: check failed"
    support_in_app failed 0 "Could not reach Tess" "Check your internet connection and click Try again."
    return 0
  fi
  body=$(cat "$TMP/invite-check.json" 2>/dev/null) || body=""
  invited=$(printf '%s' "$body" | sed -n 's/.*"invited"[[:space:]]*:[[:space:]]*true.*/1/p')
  if [ "$invited" != 1 ]; then
    rm -f "$STATE/.support-invited"
    support_in_app failed 0 "Invite no longer open" "Ask Krish for a fresh invite."
    return 0
  fi
  invite_id=$(printf '%s' "$body" | sed -n 's/.*"invite_id"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p')
  case "$invite_id" in ''|*[!0-9]*)
    support_in_app failed 0 "Invite check failed" "Could not read invite details. Click Try again."
    return 0 ;;
  esac
  printf '%s\n' "$invite_id" > "$STATE/.support-invited"
  if [ "$in_app" -eq 0 ]; then
    [ -f "$STATE/.support-invite-asked-$invite_id" ] && return 0
    [ -f "$STATE/.support-invite-retry-$invite_id" ] && [ -z "$(find "$STATE/.support-invite-retry-$invite_id" -mmin +1440 2>/dev/null)" ] && return 0
    if [ -z "$TESS_TEST" ] && pgrep -x TessMini >/dev/null 2>&1; then
      return 0
    fi
    case "$(support_ask)" in
      decline) touch "$STATE/.support-invite-asked-$invite_id"; log "support invite $invite_id: not now"; return 0 ;;
      install) ;;
      *) return 0 ;;
    esac
  fi
  support_in_app installing 0.02 "Verifying invite" "Checking signed installer…"
  # Signed first, claimed second: a bad download or a bad signature must not use up the invite.
  if ! get support-install.sh "$TMP/support-install.sh" || ! get support-install.sig "$TMP/support-install.sig"; then
    touch "$STATE/.support-invite-retry-$invite_id"
    support_in_app failed 0 "Download failed" "Could not reach GitHub. Try again in a moment."
    log "support invite $invite_id: installer download failed"
    return 0
  fi
  if ! usable_executable "$VERIFY" || ! "$VERIFY" "$TMP/support-install.sh" "$(tr -d '\n' < "$TMP/support-install.sig")"; then
    touch "$STATE/.support-invite-retry-$invite_id"
    support_in_app failed 0 "Signature check failed" "Nothing was installed."
    log "support invite $invite_id: installer failed its signature check; nothing was installed"
    return 0
  fi
  # Bind the signed script to this rev-checked release so a stale mirror cannot replay an older signed copy.
  want=$(awk '$1 == "support-install" { print $2 }' "$TMP/components.txt")
  have=$(shasum -a 256 "$TMP/support-install.sh" | awk '{print $1}')
  if [ -z "$want" ] || [ "$want" != "$have" ]; then
    touch "$STATE/.support-invite-retry-$invite_id"
    support_in_app failed 0 "Release mismatch" "Nothing was installed."
    log "support invite $invite_id: installer does not match this release; nothing was installed"
    return 0
  fi
  [ "$in_app" -eq 1 ] || support_ui || notify "Installing Tess Support… this takes about a minute."
  claim="$TMP/invite-claim.json"
  : > "$claim"; chmod 600 "$claim" 2>/dev/null
  code=$(curl -sS --max-time 30 -H "content-type: application/json" \
    --data-binary "{\"install\":\"$iid\",\"invite_id\":$invite_id}" \
    -o "$claim" -w '%{http_code}' "$SUPPORT_INBOX/v1/support/invite/claim" 2>/dev/null) || code=""
  case "$code" in
    200) ;;
    404)
      rm -f "$STATE/.support-invited"
      touch "$STATE/.support-invite-asked-$invite_id"
      support_in_app failed 0 "Invite expired" "Ask Krish for a fresh invite."
      log "support invite $invite_id: the invite is no longer open (spent, expired or revoked); not asking again"
      rm -f "$claim"; return 0 ;;
    *)
      touch "$STATE/.support-invite-retry-$invite_id"
      support_in_app failed 0 "Could not claim invite" "Temporary inbox error. Try again shortly."
      log "support invite $invite_id: the invite could not be claimed (HTTP ${code:-none})"
      rm -f "$claim"; return 0 ;;
  esac
  body=$(cat "$claim" 2>/dev/null) || body=""
  rm -f "$claim"
  tok=$(printf '%s' "$body" | sed -n 's/.*"token"[[:space:]]*:[[:space:]]*"\(tess_[0-9a-f]*\)".*/\1/p')
  body=""
  case "$tok" in tess_*) ;; *) tok="" ;; esac
  if [ ${#tok} -lt 20 ]; then
    touch "$STATE/.support-invite-asked-$invite_id"
    support_in_app failed 0 "Invite reply incomplete" "Ask Krish for a fresh invite."
    log "support invite $invite_id: the inbox answered without a token; not asking again"
    return 0
  fi
  local ui_pid="" ui_rc=""
  if [ "$in_app" -eq 0 ] && support_ui && support_status installing; then
    env -u TESS_SUPPORT_TOKEN "$SUPPORT_UI" progress --status-file "$SUPPORT_STATUS" >/dev/null 2>&1 </dev/null &
    ui_pid=$!
  elif [ "$in_app" -eq 1 ]; then
    support_in_app installing 0.04 "Starting setup" "Preparing Pi runtime…"
  fi
  local -a install_env
  install_env=(TESS_SUPPORT_PROGRESS_FILE="$SUPPORT_STATUS" TESS_VERIFY="$VERIFY")
  if [ -z "$TESS_TEST" ] && [ -z "${HERMES_HOME:-}" ] && [ -L "$HOME/.hermes" ] && [ -d "$HOME/.hermes" ] && [ -O "$HOME/.hermes" ]; then
    local resolved_hermes
    resolved_hermes=$(cd -P "$HOME/.hermes" 2>/dev/null && pwd) || resolved_hermes=""
    case "$resolved_hermes" in
      ""|"$HOME"|"$HOME"/*) ;;
      /*) install_env+=(HERMES_HOME="$resolved_hermes") ;;
    esac
  fi
  env "${install_env[@]}" TESS_SUPPORT_TOKEN="$tok" sh "$TMP/support-install.sh" >> "$LOG" 2>&1
  rc=$?
  tok=""
  touch "$STATE/.support-invite-asked-$invite_id"
  if [ "$rc" -eq 0 ]; then
    rm -f "$STATE/.support-invited"
    log "support installed"
    if [ "$in_app" -eq 1 ]; then
      support_in_app done 1.0 "Tess Support is ready" "Open the chat right inside Spotify."
    elif [ -n "$ui_pid" ]; then
      support_status done
      wait "$ui_pid"; ui_rc=$?
      [ "$ui_rc" -eq 0 ] && support_app_open
    else
      support_welcome
    fi
  else
    log "support invite $invite_id: installer exited $rc"
    if [ "$in_app" -eq 1 ]; then
      support_in_app failed 0 "Could not finish setup" "Check guard.log or try again from Settings."
    elif [ -n "$ui_pid" ]; then
      support_status failed
      wait "$ui_pid"; ui_rc=$?
      [ "$ui_rc" -eq 1 ] || notify "Tess Support couldn't finish installing; some files may have been partially set up. Run the uninstall command or ask Krish."
    else
      notify "Tess Support couldn't finish installing; some files may have been partially set up. Run the uninstall command or ask Krish."
    fi
  fi
  [ "$in_app" -eq 0 ] && rm -f "$SUPPORT_STATUS" "$SUPPORT_STATUS.tmp"
  return 0
}

# Dedicated fast-path for in-Spotify install clicks: never waits on or disturbs $LOCK, never blocks on Spotify checks,
# and always leaves .support-invite-status with either done or failed so the UI cannot hang on "Checking invite…".
if [ "${TESS_SUPPORT_ACTION:-}" = "install" ]; then
  mkdir -p "$STATE"
  [ -f "$HOME_TESS/install-id" ] || od -An -tx1 -N16 /dev/urandom | tr -d ' \n' > "$HOME_TESS/install-id"
  if ! usable_executable "$VERIFY"; then
    support_in_app failed 0 "Setup cannot verify files" "Tess verifier is missing. Run tess doctor and try again."
    exit 0
  fi
  TMP=$(mktemp -d) || exit 1
  trap 'rm -rf "$TMP"' EXIT
  if fetch_components; then
    check_support_invite
  fi
  rm -rf "$TMP"
  exit 0
fi

[ -n "$SPOTIFY" ] && [ -d "$SPOTIFY" ] || exit 0
# One lock rule for installing, updating and removing (#229). .installing holds one line naming the run that owns it,
# <kind>:<pid>:<start>:<random>. A run takes it only when that owner is gone, and only the owner removes it, so an
# install can never take over or delete a running update's lock, and an update never starts beside an install. The
# start time tells a reused process number apart from the owner. An older Tess wrote an empty marker, which still
# counts as held until it is half an hour old, or a line of three fields (<kind>:<pid>:<nonce>), which is held while
# that process is alive.
# Terminal and launchd can have different locales, and the time zone can change during sleep.
lock_owner_alive() {  # <marker line>: 0 while the run that wrote it is still going
  case $1 in *:*:*:*) ;; *) return 1 ;; esac
  local rest=${1#*:} pid start
  pid=${rest%%:*}; rest=${rest#*:}; start=${rest%%:*}
  kill -0 "$pid" 2>/dev/null || return 1
  [ "$(LC_ALL=C TZ=UTC0 ps -o lstart= -p "$pid" 2>/dev/null | tr -d ' :')" = "$start" ]
}
# A kernel lock survives sleep and is released when its owner exits. Keep its inode even when nobody owns it.
zmodload zsh/system || exit 0
: >> "$LOCK.guard" || exit 0
lock_owner="updater:$$:$(LC_ALL=C TZ=UTC0 ps -o lstart= -p $$ 2>/dev/null | tr -d ' :'):$(od -An -tx1 -N8 /dev/urandom | tr -d ' \n')"
take_update_lock() {  # <seconds to wait for the kernel lock>: 0 once this run holds both
  local line old_pid busy=""
  zsystem flock -t $1 -f update_lock_fd "$LOCK.guard" 2>/dev/null || return 1
  line=$(cat "$LOCK" 2>/dev/null)
  case $line in
    # this version's line, whoever wrote it; two updates are already kept apart by the kernel lock above
    *:*:*:*) lock_owner_alive "$line" && busy=1 ;;
    # an older Tess: <kind>:<pid>:<nonce>, with no start time to tell a reused process number apart
    *:*:*) old_pid=${line#*:}; old_pid=${old_pid%%:*}
      kill -0 "$old_pid" 2>/dev/null && [ -z "$(find "$LOCK" -mmin +30 2>/dev/null)" ] && busy=1 ;;
    # an even older one wrote an empty marker, which names nobody
    *) [ -e "$LOCK" ] && [ -z "$(find "$LOCK" -mmin +30 2>/dev/null)" ] && busy=1 ;;
  esac
  if [ -z "$busy" ]; then
    # Written beside the marker and renamed, so a run reading it never sees half a line. A stale marker left as a
    # folder would swallow the rename and be re-dated, so it is cleared once the lock is free.
    [ -d "$LOCK" ] && rm -rf "$LOCK"
    printf '%s\n' "$lock_owner" > "$LOCK.new" && mv -f "$LOCK.new" "$LOCK" && return 0
  fi
  zsystem flock -u "$update_lock_fd" 2>/dev/null || true
  update_lock_fd=""
  return 1
}
take_update_lock 0 || exit 0
owns_update_lock() { [ "$(cat "$LOCK" 2>/dev/null)" = "$lock_owner" ]; }
require_update_lock() { owns_update_lock || exit 0; }
release_update_lock() {
  [ -n "$update_lock_fd" ] || return 0
  owns_update_lock && rm -f "$LOCK"
  zsystem flock -u "$update_lock_fd" 2>/dev/null || true
  update_lock_fd=""
}
trap 'release_update_lock' EXIT
# A stop order (launchd booting the job out, or a person pressing Ctrl-C) must not leave the marker behind, and must
# never cut off a folder swap: the patcher that is switching Spotify's interface is waited for, then the lock is let
# go and this run leaves. Only this run's own line is ever removed.
on_signal() {
  trap '' INT TERM HUP
  want_prompt=""
  [ -n "$prompt_child" ] && kill "$prompt_child" 2>/dev/null
  forget_prompt
  release_update_lock
  exit "$1"
}
trap 'on_signal 130' INT
trap 'on_signal 143' TERM
trap 'on_signal 129' HUP
# Tess-owned folders only. A kill between the two renames leaves the original
# under .old. Recover it under the install lock, before even looking for the verifier.
recover_folder() {
  [ ! -L "$1" ] && [ ! -L "$1.old" ] || return 1
  if [ ! -e "$1" ] && [ -d "$1.old" ]; then mv "$1.old" "$1" || return 1; fi
  [ ! -e "$1" ] || [ -d "$1" ]
}
switch_folder() {
  [ -d "$1.new" ] && [ ! -L "$1.new" ] && recover_folder "$1" || return 1
  rm -rf "$1.old" || return 1
  if [ -d "$1" ]; then mv "$1" "$1.old" || return 1; fi
  if ! mv "$1.new" "$1"; then recover_folder "$1"; return 1; fi
  rm -rf "$1.old" || true
}
copy_folder() {
  rm -rf "$2.new" && ditto "$1" "$2.new" && switch_folder "$2"
}
recover_folder "$HOME_TESS/bin/patcher" || exit 1
# Leave linked or unrecoverable optional folders alone. They must not
# strand the updater, doctor or other independent parts on an old build.
skip_theme=""; skip_mini=""
if ! recover_folder "$CONF/Themes/Tess"; then
  skip_theme=1
  log "theme: skipped because the theme folder is linked or could not be recovered"
fi
mini_dir="$HOME/Applications/Tess Mini.app"
if [ -L "$mini_dir" ] || [ -L "$mini_dir.old" ] || { [ -z "$TESS_TEST" ] && ! recover_folder "$mini_dir"; }; then
  skip_mini=1
  log "mini: skipped because the Mini folder is linked or could not be recovered"
fi
# macOS's App Management protection (13 and later) can stop the patcher, and only the person can allow it. Tess asks when
# a real write is waiting: now, a day later, three days after that, then never again by itself (issue #28). Nothing here
# probes or writes on a timer outside that schedule, so macOS does not post a notice every few minutes. The request is
# kept in $PERM (used = prompts shown, due = when the next one may be, granted = access was seen and a write is waiting
# for the music to pause), and only a write made by this helper clears it: macOS judges a terminal separately.
SETTINGS_URL="x-apple.systempreferences:com.apple.preference.security?Privacy_AppBundles"
PERM="$STATE/permission"
PROMPT_OWNER="$STATE/prompt-owner"
# All the waiting one prompt may do. It stays under the installer's five minutes, so `tess repair` always gets through.
PROMPT_CAP=240
[ -n "$TESS_TEST" ] && PROMPT_CAP=${TESS_TEST_PROMPT_CAP:-$PROMPT_CAP}
MANUAL_STEP='Turn it on, then run: ~/Library/Application\ Support/Tess/tess update'
PERM_WORDS="macOS stopped Tess from changing Spotify. Spotify still works.

Open System Settings › Privacy & Security › App Management. If tess-patcher, or the app named in macOS's notice, is listed, turn it on. Then press Try again.

Missed this? $MANUAL_STEP"
want_prompt=""; prompt_child=""; user_try=""; theme_pending=""; reservation=""

# A sandbox opens no window, so a test that has to prove how often a person was asked cannot see the card. Setting this
# path records every prompt and result that was actually put in front of a person; it is only read in a sandbox.
prompt_made() { [ -n "$TESS_TEST" ] && [ -n "${TESS_TEST_PROMPT_LOG:-}" ] && echo "$1" >> "$TESS_TEST_PROMPT_LOG"; return 0; }
now() { if [ -n "$TESS_TEST" ] && [ -n "${TESS_TEST_NOW:-}" ]; then echo "$TESS_TEST_NOW"; else date +%s; fi; }
perm_get() {  # <key>: a number, 0 when absent
  local v=$(sed -n "s/^$1=//p" "$PERM" 2>/dev/null | head -1)
  case $v in ''|*[!0-9]*) v=0 ;; esac
  echo "$v"
}
perm_save() {  # <used> <due> <granted> <failed>
  printf 'used=%s\ndue=%s\ngranted=%s\nfailed=%s\n' "$1" "$2" "$3" "$4" > "$PERM.new" && mv -f "$PERM.new" "$PERM"
}
perm_set_granted() { [ -f "$PERM" ] && perm_save "$(perm_get used)" "$(perm_get due)" "$1" "$(perm_get failed)"; return 0; }
# The request is over: the write happened, nothing is pending, or what stopped Tess turned out not to be macOS. A prompt
# queued earlier in this same run goes with it.
perm_done() { rm -f "$PERM"; want_prompt=""; }
# Whether an automatic probe, apply or swap may run at all.
may_try() {
  [ -f "$PERM" ] || return 0
  [ "$(perm_get granted)" = 1 ] && return 0
  [ "$(perm_get used)" -lt 3 ] && [ "$(now)" -ge "$(perm_get due)" ]
}
# May the patcher change Spotify? Resources and Apps are both asked: 3 macOS blocks it, 4 another account's files.
perm_probe() {
  local d rc=0 other=0 scratch
  # The patcher rewrites its settings file whenever it starts, so a question gets a throwaway one.
  scratch=$(mktemp -d) || return 1
  for d in "$SPOTIFY/Contents/Resources" "$APPS"; do
    [ -d "$d" ] || continue
    SPICETIFY_CONFIG="$scratch" "$PATCHER" can-write "$d" >/dev/null 2>&1; rc=$?
    [ "$rc" -eq 0 ] || other=$rc
    [ "$rc" -eq 3 ] && break
  done
  rm -rf "$scratch"
  return $other
}
perm_refused() {  # <Spotify version or "theme">: a probe of Spotify's own folder said macOS blocks the patcher
  local left="stock"; [ "$1" = theme ] && left="as it was"
  problem "Spotify $1: macOS App Management is blocking tess-patcher; Spotify left $left"
  [ -f "$PERM" ] || perm_save 0 0 0 0
  # access was granted once and is refused again: stop quietly, `tess update` is the way back
  if [ "$(perm_get granted)" = 1 ]; then perm_set_granted 0; return 0; fi
  [ -z "$user_try" ] && may_try && want_prompt=1
  return 0
}
permission_say() { log "permission: $1"; prompt_made "notice: $1"; notify "$1"; }
# Requests made by an older updater. Only .asked-* proves a person was asked; a lone .reapply-tried-* was written before
# that updater even looked, so it stays what it is: the pause after an ordinary failure.
migrate_permission() {
  local m newest=0 t
  if [ ! -f "$PERM" ]; then
    for m in "$STATE"/.asked-*(N); do
      t=$(stat -f %m "$m" 2>/dev/null) || t=$(now)
      [ "$t" -gt "$newest" ] && newest=$t
    done
    [ "$newest" -gt 0 ] && perm_save 1 $((newest + 86400)) 0 0
  fi
  rm -f "$STATE"/.asked-*(N) "$STATE"/.perm-card-*(N)
}
forget_prompt() { [ -n "$lock_owner" ] && [ "$(cat "$PROMPT_OWNER" 2>/dev/null)" = "$lock_owner" ] && rm -f "$PROMPT_OWNER"; return 0; }
# The prompt's place in the schedule is taken while the update lock is still held, so two runs can never show two.
reserve_prompt() {
  local owner=$(cat "$PROMPT_OWNER" 2>/dev/null) used=$(perm_get used) wait=86400
  [ -n "$owner" ] && lock_owner_alive "$owner" && return 1
  # only a request that is still there, due and not yet allowed
  [ -f "$PERM" ] && [ "$used" -lt 3 ] && [ "$(perm_get granted)" = 0 ] && [ "$(now)" -ge "$(perm_get due)" ] || return 1
  [ "$used" -ge 1 ] && wait=259200
  perm_save $((used + 1)) $(($(now) + wait)) 0 "$(perm_get failed)" || return 1
  reservation=$(cat "$PERM")
  printf '%s\n' "$lock_owner" > "$PROMPT_OWNER"
}
# A prompt no one could see gives its place back, a few times at most.
# Another run may have saved a grant or finished the write while the prompt was trying, so the lock is taken again and
# only the reservation exactly as this run made it is changed.
unreserve_prompt() {
  take_update_lock 10 || return 0
  local failed=$(perm_get failed)
  if [ "$failed" -lt 3 ] && [ "$(cat "$PROMPT_OWNER" 2>/dev/null)" = "$lock_owner" ] &&
     [ "$(cat "$PERM" 2>/dev/null)" = "$reservation" ]; then
    perm_save $(($(perm_get used) - 1)) $(($(now) + 3600)) 0 $((failed + 1))
  fi
  release_update_lock
}
macos_has_app_management() { local v=$(sw_vers -productVersion 2>/dev/null); [ "${v%%.*}" -ge 13 ] 2>/dev/null; }
# Waited for with `wait`, so a stop order (an installer about to run) is obeyed at once and takes the prompt with it.
prompt_run() {  # <output file> <command...>
  local out=$1 rc; shift
  "$@" > "$out" 2>/dev/null < /dev/null &
  prompt_child=$!
  wait $prompt_child; rc=$?
  prompt_child=""
  return $rc
}
# A sandbox never reaches the real osascript; a test that wants the dialogs puts a stand-in first on PATH.
dialogs_allowed() { [ -z "$TESS_TEST" ] || [ "$(command -v osascript)" != /usr/bin/osascript ]; }
ask_dialog() {  # <output file> <seconds> <words> <button> <default button>
  dialogs_allowed || return 1
  prompt_run "$1" osascript -e "display dialog \"$(as_esc "$3")\" with title \"Tess Music\" buttons {\"$4\", \"$5\"} default button 2 giving up after $2" -e 'button returned of result'
}
# 0 = the person says try again; 1 = not now; 2 = nothing could be shown.
show_prompt() {  # <scratch folder>
  local out="$1/answer" deadline=$(($(date +%s) + PROMPT_CAP)) left rc
  prompt_made "prompt $(perm_get used)"
  [ -n "$TESS_TEST" ] && [ "${TESS_TEST_PERMISSION_UI:-}" != 1 ] && return 1
  if macos_has_app_management && support_ui && "$SUPPORT_UI" --check 2>/dev/null | grep -Eq '^tess-invite ([3-9]|[1-9][0-9]+)'; then
    prompt_run "$out" env -u TESS_SUPPORT_TOKEN "$SUPPORT_UI" permission --timeout $PROMPT_CAP; rc=$?
    case $rc in 0) return 0 ;; 1|2) return 1 ;; esac
    log "app management card exited $rc; falling back to plain dialog"
  fi
  if ! macos_has_app_management; then
    ask_dialog "$out" $PROMPT_CAP "Spotify's files are locked, so Tess could not update. Spotify still works. Check the permissions of Spotify in Finder, then press Try again." "Later" "Try again" || return 2
    [ "$(cat "$out")" = "Try again" ]; return $?
  fi
  ask_dialog "$out" $PROMPT_CAP "$PERM_WORDS" "Later" "Open Settings" || return 2
  [ "$(cat "$out")" = "Open Settings" ] || return 1
  open "$SETTINGS_URL"
  left=$((deadline - $(date +%s))); [ "$left" -gt 0 ] || return 1
  ask_dialog "$out" $left "When it is turned on, press Try again.

Missed this? $MANUAL_STEP" "Later" "Try again" || return 1
  [ "$(cat "$out")" = "Try again" ]
}
# The last thing a run does: both locks are let go first, so a prompt never holds up an install, repair or removal.
ask_then_leave() {
  local asking="" scratch rc
  if [ -n "$want_prompt" ] && owns_update_lock && reserve_prompt; then asking=1; fi
  want_prompt=""
  release_update_lock
  [ -n "$asking" ] || return 0
  scratch=$(mktemp -d) || return 0
  show_prompt "$scratch"; rc=$?
  rm -rf "$scratch"
  [ "$rc" -ne 2 ] || unreserve_prompt
  forget_prompt
  case $rc in
    0) # a fresh run that checks everything again, not the rest of this one
       rm -rf "$TMP"
       exec /usr/bin/env TESS_FORCE=1 TESS_AFTER_GRANT=1 /bin/zsh "$HOME_TESS/updater.sh" ;;
  esac
  return 0
}
end_run() { [ -n "$TMP" ] && rm -rf "$TMP"; ask_then_leave; }
# from here on, every way out may still owe a prompt
trap 'ask_then_leave' EXIT
mkdir -p "$STATE"
migrate_permission
# The person said "try again" (the prompt's button, or `tess update`): one look, as this helper, whatever the schedule.
if [ -n "${TESS_AFTER_GRANT:-}" ] || [ -f "$STATE/permission-retry" ]; then
  rm -f "$STATE/permission-retry"
  unset TESS_AFTER_GRANT
  user_try=1; TESS_FORCE=1
  if [ -f "$PERM" ] && usable_executable "$PATCHER"; then
    if perm_probe; then
      perm_set_granted 1
      if spotify_running && spotify_playing; then permission_say "Saved. Tess finishes at a later check, once music is paused."
      else permission_say "Thanks. Tess is finishing the update now."; fi
    else
      perm_set_granted 0
      permission_say "Tess is still blocked. $MANUAL_STEP"
    fi
  fi
fi
if [ -f "$STATE/.restart-pending" ]; then restart_spotify_when_idle || true; fi
# Tidy-ups for older installs. This script updates itself, so a change to how Tess is set up on a Mac goes here.
rm -f "$HOME_TESS/reapply.sh"; find "$STATE" -name ".reapply-failed-*" -delete 2>/dev/null
[ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt 500000 ] && tail -c 250000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
[ -f "$HOME_TESS/install-id" ] || od -An -tx1 -N16 /dev/urandom | tr -d ' \n' > "$HOME_TESS/install-id"

install_guard() {
  local la="$HOME/Library/LaunchAgents" pl
  [ -n "$TESS_TEST" ] && la="$HOME_TESS/LaunchAgents"
  pl="$la/music.tess.guard.plist"
  mkdir -p "$la"
  local updater_xml=$(xml_esc "$HOME_TESS/updater.sh") apps_xml=$(xml_esc "$SPOTIFY/Contents/Resources/Apps")
  cat > "$pl.new" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>music.tess.guard</string>
<key>ProgramArguments</key><array><string>/bin/zsh</string><string>$updater_xml</string></array>
<key>WatchPaths</key><array><string>$apps_xml</string></array>
<key>StartInterval</key><integer>1800</integer>
<key>RunAtLoad</key><true/>
</dict></plist>
EOF
  plutil -lint "$pl.new" >/dev/null 2>&1 || { rm -f "$pl.new"; problem "updater: invalid LaunchAgent"; return 1; }
  local changed=""
  if [ ! -f "$pl" ] || [ "$(shasum -a 256 "$pl.new" | cut -d' ' -f1)" != "$(shasum -a 256 "$pl" | cut -d' ' -f1)" ]; then
    mv "$pl.new" "$pl"; changed=1
  else
    rm -f "$pl.new"
  fi
  [ -n "$TESS_TEST" ] && { log "update agent installed (test)"; return 0; }
  if [ -n "$changed" ]; then
    log "update agent plist set to every 30 minutes; a loaded agent adopts it at next login"
  fi
  launchctl print "gui/$(id -u)/music.tess.guard" >/dev/null 2>&1 \
    || launchctl bootstrap "gui/$(id -u)" "$pl" >/dev/null 2>&1
}
install_guard

# D-93: the line is already on this Mac and rescue-notice-shown is absent, so this person was never told.
# Pop the notice up once. A test run skips that and leaves the marker for `tess status`.
mark_rescue_notice() { # <rescue.sh>
  [ -f "$1" ] || return 0
  [ -f "$STATE/rescue-notice-shown" ] && return 0
  mkdir -p "$STATE"
  touch "$STATE/rescue-notice-pending"
  [ -n "$TESS_TEST" ] && return 0
  local _note=0
  if ! grep -q 'grep -qx "tess-rescue 2"' "$1"; then
    notify "This Mac has an older Tess rescue line: orders signed by the owner's offline rescue key can run any script on this Mac as you, without asking." || _note=1
  else
    notify "Tess's maintainer can remotely run five Tess actions on this Mac, without asking: check, update, repair, restore Spotify, or uninstall Tess." || _note=1
  fi
  # A popup that did not run stays pending, so `tess status` can still say it.
  [ "$_note" -eq 0 ] || return 0
  rm -f "$STATE/rescue-notice-pending"
  touch "$STATE/rescue-notice-shown"
}

# Rescue keeps an independent verifier so a broken patcher update cannot disable recovery.
install_rescue() {
  local src="$HOME_TESS/bin/patcher/rescue" dst="$HOME_TESS/rescue" pl="$HOME/Library/LaunchAgents/music.tess.rescue.plist"
  [ -n "$TESS_TEST" ] && pl="$HOME_TESS/LaunchAgents/music.tess.rescue.plist"
  if [ -f "$HOME_TESS/rescue-off" ]; then
    if [ -z "$TESS_TEST" ]; then
      launchctl disable "gui/$(id -u)/music.tess.rescue" >/dev/null 2>&1 || true
      launchctl bootout "gui/$(id -u)/music.tess.rescue" >/dev/null 2>&1 || true
    fi
    rm -f "$pl"
    log "rescue line stays off"
    return 0
  fi
  [ -x "$src/tess-rescue-verify" ] && [ -f "$src/rescue.sh" ] || { mark_rescue_notice "$dst/rescue.sh"; return 0; }
  # The install notice is the only place a person is told this line exists. Do not add it later on a Mac that was told it is not there.
  if [ ! -f "$dst/rescue.sh" ] && [ ! -f "$STATE/rescue-notice-shown" ]; then
    return 0
  fi
  local fresh=""
  mkdir -p "$dst"
  if [ ! -x "$dst/tess-rescue-verify" ]; then
    cp "$src/tess-rescue-verify" "$dst/tess-rescue-verify"; fresh=1
  fi
  [ -f "$dst/rescue.sh" ] || { cp "$src/rescue.sh" "$dst/rescue.sh"; fresh=1; }
  chmod +x "$dst/tess-rescue-verify" "$dst/rescue.sh"
  [ -n "$fresh" ] && /bin/zsh "$dst/rescue.sh" --adopt >/dev/null 2>&1
  # A Mac that already has the line, and was never told, is told once. One that was already told is not told again.
  mark_rescue_notice "$dst/rescue.sh"
  [ -f "$pl" ] && return 0
  mkdir -p "$(dirname "$pl")"
  local rescue_xml=$(xml_esc "$dst/rescue.sh")
  printf '%s\n' '<?xml version="1.0" encoding="UTF-8"?>' \
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">' \
    '<plist version="1.0"><dict>' '<key>Label</key><string>music.tess.rescue</string>' \
    "<key>ProgramArguments</key><array><string>/bin/zsh</string><string>$rescue_xml</string></array>" \
    '<key>StartInterval</key><integer>21600</integer>' '<key>RunAtLoad</key><true/>' '<key>AbandonProcessGroup</key><true/>' '</dict></plist>' > "$pl"
  [ -n "$TESS_TEST" ] && { log "rescue line installed (test)"; return 0; }
  launchctl bootout "gui/$(id -u)/music.tess.rescue" >/dev/null 2>&1
  launchctl bootstrap "gui/$(id -u)" "$pl" >/dev/null 2>&1
  log "rescue line installed"
}
install_rescue

install_wake() {
  local la="$HOME/Library/LaunchAgents" pl
  [ -n "$TESS_TEST" ] && la="$HOME_TESS/LaunchAgents"
  pl="$la/music.tess.wake.plist"
  [ -x "$HOME_TESS/wake.sh" ] && zsh -n "$HOME_TESS/wake.sh" || return 0
  mkdir -p "$la"
  "$HOME_TESS/wake.sh" --plist > "$pl.new" || { rm -f "$pl.new"; return 1; }
  plutil -lint "$pl.new" >/dev/null 2>&1 || { rm -f "$pl.new"; problem "wake: invalid LaunchAgent"; return 1; }
  local changed=""
  if [ ! -f "$pl" ] || [ "$(shasum -a 256 "$pl.new" | cut -d' ' -f1)" != "$(shasum -a 256 "$pl" | cut -d' ' -f1)" ]; then
    mv "$pl.new" "$pl"; changed=1
  else
    rm -f "$pl.new"
  fi
  [ -n "$TESS_TEST" ] && { log "wake agent installed (test)"; return 0; }
  if [ -n "$changed" ]; then
    launchctl bootout "gui/$(id -u)/music.tess.wake" >/dev/null 2>&1
    launchctl bootstrap "gui/$(id -u)" "$pl" >/dev/null 2>&1
    log "wake agent installed"
  else
    launchctl print "gui/$(id -u)/music.tess.wake" >/dev/null 2>&1 \
      || launchctl bootstrap "gui/$(id -u)" "$pl" >/dev/null 2>&1
  fi
}
install_wake

# --- 1. Spotify updated itself: its files are stock again, so apply Tess -------------------------------------------
# Tess is put back only when there is a reason to expect it to work: Spotify's version changed since the last try, a
# newer patcher arrived (step 2), or the user asked (tess repair, tess update, or "Try again" on the prompt). Never on a
# timer, so one failure can't turn into a stream of macOS alerts. Before touching anything the patcher asks macOS whether
# it may change Spotify's files at all; if not, Spotify is left exactly as it is (stock, working) and the person is asked
# on the schedule above.
# Spotify's interface folder is only ever replaced by switching in a complete copy: the copy is made next to it and
# checked, then exchanged with the original where the filesystem supports it. Never delete-then-copy: a block
# halfway through that left Spotify with no interface at all (black window). The copy and the swap run inside
# tess-patcher, not in this script: macOS's App Management protection denies /usr/bin/ditto when launchd starts a
# script under /bin/zsh, so a shell copy in the background could never update Spotify. tools/check-safety.sh enforces it.
# The patcher writes Spotify's folder, so it must never be cut off half way, even when launchd tells the whole process
# group to stop: it ignores INT, TERM and HUP, and this shell waits for it before it lets go of the lock.
patcher_uncut() { ( trap '' INT TERM HUP; exec "$PATCHER" "$@" ) >> "$LOG" 2>&1; }
swap_apps() {
  usable_executable "$PATCHER" || { log "Spotify swap: tess-patcher is missing; Spotify left as it was"; return 1; }
  patcher_uncut swap-apps "$APPS" "$1"
  local rc=$?
  case $rc in
    0) return 0 ;;
    3) log "Spotify swap: macOS App Management is blocking tess-patcher; Spotify left as it was" ;;
    4) log "Spotify swap: Spotify's files belong to another user; Spotify left as it was" ;;
    *) log "Spotify swap: tess-patcher couldn't switch the folder (code $rc); Spotify left as it was" ;;
  esac
  return $rc
}
# Resolve aliases before testing the location. A removable drive is fine, a mounted disk image is temporary.
spotify_patchable() {
  _physical=$(cd "$1" && pwd -P) || return 1
  case "$_physical" in
    */AppTranslocation/*) return 1 ;;
    /Volumes/*)
      _vol=${_physical#/Volumes/}
      _disk=$(diskutil info -plist "/Volumes/${_vol%%/*}" 2>/dev/null) || return 1
      _bus=$(printf '%s' "$_disk" | plutil -extract BusProtocol raw -o - - 2>/dev/null) || return 1
      [ "$_bus" != "Disk Image" ] || return 1 ;;
  esac
  # A failed attribute read is not proof that the quarantine flag is absent.
  _attributes=$(xattr "$_physical" 2>/dev/null) || return 1
  ! printf '%s\n' "$_attributes" | grep -qx com.apple.quarantine
}
# Spotify can replace its bundle at the same path while a download, backup or sleep
# is in progress. A rollback belongs only to the build that supplied its files.
spotify_build() {
  spotify_patchable "$SPOTIFY" || return 1
  _resources=$(stat -L -f '%d:%i' "$SPOTIFY/Contents/Resources" 2>/dev/null) || return 1
  _version=$(/usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" "$SPOTIFY/Contents/Info.plist" 2>/dev/null) || return 1
  [ -n "$_resources" ] && [ -n "$_version" ] && printf '%s:%s\n' "$_resources" "$_version"
}
player_id() { stat -L -f '%d:%i' "$APPS" 2>/dev/null; }
reapply() {
  require_update_lock
  [ -z "$skip_theme" ] || return 0
  [ -f "$APPS/xpui.spa" ] || return 0
  usable_executable "$PATCHER" || return 0
  local build original_player spv
  build=$(spotify_build) || return 0
  spv=${build##*:}
  # Spotify writes prefs on its first launch. Until then the patcher cannot apply even a supported version.
  local prefs=$(sed -n 's/^[[:space:]]*prefs_path[[:space:]]*=[[:space:]]*//p' "$CONF/config-xpui.ini" 2>/dev/null | head -1)
  if [ ! -f "$HOME/Library/Application Support/Spotify/prefs" ] && [ ! -f "$prefs" ]; then
    log "Spotify $spv: waiting for Spotify preferences; open Spotify or reconnect its storage"
    return 0
  fi
  local tried="$STATE/.reapply-tried-prefs-$spv"
  # A permission request is ruled by its own schedule; the tried marker only pauses ordinary failures.
  if [ -f "$PERM" ]; then
    may_try || return 0
  elif [ -z "$1" ] && [ -f "$tried" ]; then
    return 0
  fi
  [ -z "$1" ] && sleep 8   # let Spotify's own update finish writing
  require_update_lock
  # Playback and the bundle can both change during the wait for Spotify's self-update.
  [ -f "$APPS/xpui.spa" ] && [ "$build" = "$(spotify_build)" ] || return 0
  original_player=$(player_id) || return 0
  # Asked before looking at playback: someone listening all evening still has to hear that Tess is blocked.
  local cw=0
  perm_probe; cw=$?
  case $cw in
    0) ;;
    3) perm_refused "$spv"; return 0 ;;
    4) touch "$tried"; perm_done
       problem "Spotify $spv: its files belong to another user; Spotify left stock"
       notify "Spotify updated, and its files belong to another account on this Mac. Run: tess repair"; return 0 ;;
    *) touch "$tried"; perm_done
       problem "Spotify $spv: couldn't check whether Tess may change Spotify (code $cw); Spotify left stock"; return 0 ;;
  esac
  local running=$(spotify_running && echo 1)
  if [ -n "$running" ] && spotify_playing; then
    perm_set_granted 1
    log "Spotify $spv is stock; reapply deferred while music is playing"
    return 0
  fi
  touch "$tried" || return 0
  require_update_lock
  log "Spotify $spv is stock; applying Tess"
  local bak="$HOME_TESS/.apps-before-reapply"
  if ! rm -rf "$bak" || ! ditto "$APPS" "$bak"; then
    rm -f "$tried"
    log "Spotify safety copy failed; will try again"
    return 0
  fi
  require_update_lock
  if [ "$build" != "$(spotify_build)" ] || [ "$original_player" != "$(player_id)" ] ||
     ! cmp -s "$APPS/xpui.spa" "$bak/xpui.spa" || { spotify_running && spotify_playing; }; then
    rm -f "$tried"
    return 0
  fi
  if patcher_uncut backup apply --no-restart && [ ! -f "$APPS/xpui.spa" ] && grep -q spicetifyWrapper "$APPS/xpui/index.html" 2>/dev/null; then
    rm -rf "$bak"; find "$STATE" -name ".reapply-*" -delete
    perm_done
    log "Tess applied to Spotify $spv"
    [ -n "$running" ] && restart_spotify_when_idle || true
  else
    if [ "$build" != "$(spotify_build)" ] || { [ -f "$APPS/xpui.spa" ] && [ "$original_player" != "$(player_id)" ]; }; then
      rm -f "$tried"
      return 0
    fi
    # Current patchers leave a failed apply untouched. Only an older patcher
    # that lost the stock player needs the backup switched back in.
    if [ ! -s "$APPS/xpui.spa" ]; then swap_apps "$bak" && rm -rf "$bak"; fi
    # The patcher exits 1 for every failure, so only a refusal of Spotify's own folder counts as a permission block.
    perm_probe; cw=$?
    if [ "$cw" -eq 3 ]; then rm -f "$tried"; perm_refused "$spv"; return 0; fi
    perm_done
    notify "Spotify updated to a version Tess doesn't support yet. Spotify works normally; Tess comes back by itself once it's supported."
    trouble=1
    log "Spotify $spv: Tess couldn't apply yet; Spotify left stock (tried again when a newer patcher arrives)"
  fi
}
reapply
require_update_lock
# Spotify's interface missing altogether: the doctor puts it back from Tess's safety copy when it can
[ ! -f "$APPS/xpui.spa" ] && [ ! -d "$APPS/xpui" ] && problem "Spotify's interface files are missing"
[ -n "$trouble" ] && doctor --auto && trouble=""

# a small health report once a day
HB="$STATE/.heartbeat"
if [ ! -f "$HB" ] || [ -n "$(find "$HB" -mmin +1440 2>/dev/null)" ]; then touch "$HB"; doctor --heartbeat; fi

# --- 2. Tess's own parts --------------------------------------------------------------------------------------------
# At most every 20 minutes (TESS_FORCE=1 checks now, and so does a new release seen by wake.sh, once).
STAMP="$STATE/.checked"
[ -z "$TESS_FORCE" ] && [ ! -f "$STATE/.wake-hint" ] && [ -f "$STAMP" ] && [ -z "$(find "$STAMP" -mmin +20 2>/dev/null)" ] && exit 0
touch "$STAMP"
rm -f "$STATE/.wake-hint"
usable_executable "$VERIFY" || exit 0
TMP=$(mktemp -d) || exit 1
trap 'end_run' EXIT
fetch_components || exit 0
require_update_lock
part_file() {
  case "$1" in
    command) echo "$HOME_TESS/tess" ;;
    doctor|updater|installer|uninstall|wake) echo "$HOME_TESS/$1.sh" ;;
    invite) echo "$HOME_TESS/bin/tess-invite" ;;
  esac
}
backup_part() {
  local name=$1 good="$HOME_TESS/$1.last-good" file
  case "$name" in
    doctor|updater|installer|uninstall|wake|command|invite)
      file=$(part_file "$name")
      if [ ! -f "$file" ]; then rm -f "$good"; return $?; fi
      cp "$file" "$good.new" && mv -f "$good.new" "$good" ;;
    patcher) copy_folder "$HOME_TESS/bin/patcher" "$good" ;;
    mini)
      if [ -z "$TESS_TEST" ] && [ -d "$HOME/Applications/Tess Mini.app" ]; then
        copy_folder "$HOME/Applications/Tess Mini.app" "$good"
      fi ;;
    theme)
      rm -rf "$good.new" && mkdir -p "$good.new" || return 1
      if [ -d "$CONF/Themes/Tess" ]; then ditto "$CONF/Themes/Tess" "$good.new/Tess" || return 1; fi
      ditto "$APPS" "$good.new/Apps" && switch_folder "$good" ;;
  esac
}
restore_settings() {
  if [ -d "$HOME_TESS/theme.last-good/Tess" ]; then
    copy_folder "$HOME_TESS/theme.last-good/Tess" "$CONF/Themes/Tess"
  else
    rm -rf "$CONF/Themes/Tess"
  fi
}
restore_part() {
  local name=$1 good="$HOME_TESS/$1.last-good" file
  case "$name" in
    doctor|updater|installer|uninstall|wake|command)
      file=$(part_file "$name"); [ -f "$good" ] || return 1
      # Write beside it and rename: zsh reads a running script as it goes, so overwriting it in place could run a mix.
      cp "$good" "$file.restore" && chmod +x "$file.restore" && mv -f "$file.restore" "$file" || return 1
      if [ "$name" = wake ]; then install_wake; fi ;;
    invite)
      # A first install that was rejected has no last good copy. The card is only a nicer face for the invite, so no
      # copy at all is the safe state: support_ask falls back to the plain dialog when the file is missing.
      file=$(part_file invite)
      if [ -f "$good" ]; then
        cp "$good" "$file.restore" && chmod +x "$file.restore" && mv -f "$file.restore" "$file"
      else
        rm -f "$file"
        return 1
      fi ;;
    patcher)
      [ -d "$good" ] || return 1
      copy_folder "$good" "$HOME_TESS/bin/patcher" || return 1
      install_rescue ;;
    mini)
      [ -n "$TESS_TEST" ] && return 0
      [ -d "$good" ] || return 1
      copy_folder "$good" "$HOME/Applications/Tess Mini.app" || return 1
      launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/music.tess.mini.plist" >/dev/null 2>&1 ;;
    theme)
      [ -d "$good/Apps" ] || return 1
      restore_settings && [ "$theme_build" = "$(spotify_build)" ] && [ "$installed_player" = "$(player_id)" ] &&
        [ ! -f "$APPS/xpui.spa" ] && swap_apps "$good/Apps" ;;
    *) return 1 ;;
  esac
}
# Existing health problems must not permanently reject an unrelated signed part.
baseline=0
doctor --validate || baseline=$?
changed=0
while read -r name sha url _src; do
  require_update_lock
  touch "$LOCK"
  [ -n "$name" ] && [ -n "$sha" ] && [ -n "$url" ] || continue
  # Only download parts this updater installs (other signed release parts, such as the support recorder, are fetched by
  # their own installer and must not be re-downloaded or trigger doctor --auto here).
  case "$name" in
    command|doctor|updater|installer|uninstall|wake|patcher|mini|invite|theme) ;;
    *) continue ;;
  esac
  [ "$name" = theme ] && [ -n "$skip_theme" ] && continue
  [ "$name" = mini ] && [ -n "$skip_mini" ] && continue
  if [ "$(cat "$STATE/$name" 2>/dev/null)" = "$sha" ]; then
    # `theme-staged` names the theme and patcher that went into Spotify together through a staged refresh. Without it the
    # sign-in screen may be unstyled: an older updater refreshes the live folder, which leaves sign-in alone, a patcher
    # can arrive after its theme, and reapply handles only a stock Spotify (#293). Stage once more for each new pair; a
    # swap that waits or fails is tried again next time.
    [ "$name" = theme ] && [ -d "$APPS/xpui" ] && [ ! -f "$APPS/xpui.spa" ] &&
      [ "$(cat "$STATE/theme-staged" 2>/dev/null)" != "$sha $(cat "$STATE/patcher" 2>/dev/null)" ] || continue
  fi
  [ -f "$STATE/bad-$name-$sha" ] && { log "$name: skipped known bad $sha"; continue; }
  # While macOS blocks Tess, a new theme waits for the schedule (or a grant) before anything is downloaded or swapped.
  if [ "$name" = theme ] && [ -d "$APPS/xpui" ]; then theme_pending=1; may_try || continue; fi
  # The theme cannot be switched in under music, so while it plays nothing is fetched or staged for it, blocked or not.
  # A block is still asked about: a person listening all evening has to hear of it.
  if [ "$name" = theme ] && [ -d "$APPS/xpui" ] && spotify_running && spotify_playing && usable_executable "$PATCHER"; then
    perm_probe; case $? in
      0) perm_set_granted 1 ;;
      3) perm_refused theme ;;
      *) problem "theme: Spotify's folder cannot be changed; left as it was" ;;
    esac
    continue
  fi
  f="$TMP/$name.dl"
  curl -fsSL --max-time 300 "$url" -o "$f" || { problem "$name: download failed"; continue; }
  [ "$(shasum -a 256 "$f" | cut -d' ' -f1)" = "$sha" ] || { problem "$name: checksum mismatch; ignored"; continue; }
  [ -s "$f" ] || { problem "$name: empty download"; continue; }
  require_update_lock
  if [ "$name" = theme ]; then
    [ -d "$APPS/xpui" ] && [ ! -f "$APPS/xpui.spa" ] || continue
    theme_build=$(spotify_build) && theme_player=$(player_id) || continue
  fi
  backup_part "$name" || { problem "$name: could not save the previous version"; continue; }
  require_update_lock
  case "$name" in
    wake)
      zsh -n "$f" || { problem "wake: bad file"; continue; }
      cp "$f" "$HOME_TESS/wake.sh.new" && chmod +x "$HOME_TESS/wake.sh.new" && mv "$HOME_TESS/wake.sh.new" "$HOME_TESS/wake.sh" \
        && install_wake || continue ;;
    command)
      sh -n "$f" || { problem "command: bad file"; continue; }
      [ -f "$HOME_TESS/installer.sh" ] && [ -f "$HOME_TESS/uninstall.sh" ] || { problem "command: waiting for installer/uninstall parts"; continue; }
      cp "$f" "$HOME_TESS/tess.new" && chmod +x "$HOME_TESS/tess.new" && mv "$HOME_TESS/tess.new" "$HOME_TESS/tess" || continue ;;
    installer)
      sh -n "$f" || { problem "installer: bad file"; continue; }
      cp "$f" "$HOME_TESS/installer.sh.new" && chmod +x "$HOME_TESS/installer.sh.new" && mv "$HOME_TESS/installer.sh.new" "$HOME_TESS/installer.sh" || continue ;;
    uninstall)
      sh -n "$f" || { problem "uninstall: bad file"; continue; }
      cp "$f" "$HOME_TESS/uninstall.sh.new" && chmod +x "$HOME_TESS/uninstall.sh.new" && mv "$HOME_TESS/uninstall.sh.new" "$HOME_TESS/uninstall.sh" || continue ;;
    doctor)
      zsh -n "$f" || { problem "doctor: bad file"; continue; }
      cp "$f" "$HOME_TESS/doctor.sh.new" && mv "$HOME_TESS/doctor.sh.new" "$HOME_TESS/doctor.sh" || continue ;;
    updater)
      zsh -n "$f" || { problem "updater: bad file"; continue; }
      cp "$f" "$HOME_TESS/updater.sh.new" && chmod +x "$HOME_TESS/updater.sh.new" && mv "$HOME_TESS/updater.sh.new" "$HOME_TESS/updater.sh" || continue ;;
    patcher)
      rm -rf "$HOME_TESS/bin/patcher.new" && mkdir -p "$HOME_TESS/bin/patcher.new" || continue
      tar -xzf "$f" -C "$HOME_TESS/bin/patcher.new" && usable_patcher "$HOME_TESS/bin/patcher.new" || { problem "patcher: bad archive"; continue; }
      require_update_lock
      switch_folder "$HOME_TESS/bin/patcher" || { problem "patcher: could not replace the patcher"; continue; }
      new_patcher=1; install_rescue ;;
    mini)
      [ -n "$TESS_TEST" ] && { echo "$sha" > "$STATE/$name"; log "mini: updated (test: not installed)"; continue; }
      mkdir -p "$TMP/mini" && ditto -x -k "$f" "$TMP/mini" && [ -d "$TMP/mini/Tess Mini.app" ] || { problem "mini: bad archive"; continue; }
      [ -x "$TMP/mini/Tess Mini.app/Contents/MacOS/TessMini" ] || { problem "mini: incomplete app"; continue; }
      copy_folder "$TMP/mini/Tess Mini.app" "$HOME/Applications/Tess Mini.app" || { problem "mini: could not install"; continue; }
      launchctl bootout "gui/$(id -u)/music.tess.mini" >/dev/null 2>&1
      launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/music.tess.mini.plist" >/dev/null 2>&1 || {
        restore_part mini; problem "mini: could not restart"; continue
      } ;;
    invite)
      # The Liquid Glass card for the Tess Support invite (mini/TessInvite.swift). It runs once, so it is checked once
      # before it is put in place: it must start and say what it is, with no window and no arguments but --check.
      chmod +x "$f" 2>/dev/null
      "$f" --check 2>/dev/null | grep -q '^tess-invite ' || { problem "invite: bad file"; continue; }
      mkdir -p "$HOME_TESS/bin"
      cp "$f" "$HOME_TESS/bin/tess-invite.new" && chmod +x "$HOME_TESS/bin/tess-invite.new" && mv -f "$HOME_TESS/bin/tess-invite.new" "$HOME_TESS/bin/tess-invite" || continue ;;
    theme)
      # Stage a complete Apps folder and switch it in one checked rename, like every other Spotify change.
      mkdir -p "$TMP/theme" && tar -xzf "$f" -C "$TMP/theme" && [ -f "$TMP/theme/Tess/theme.js" ] || { problem "theme: bad archive"; continue; }
      mkdir -p "$TMP/theme-spotify"
      rm -rf "$TMP/theme-spotify/Apps"; ditto "$APPS" "$TMP/theme-spotify/Apps" || { problem "theme: couldn't stage Spotify's files"; continue; }
      # Refresh also generates colors.css and spicetify-config.json; isolate both its config and Spotify target.
      rm -rf "$TMP/theme-config"; ditto "$CONF" "$TMP/theme-config" || continue
      mkdir -p "$TMP/theme-config/Themes"; rm -rf "$TMP/theme-config/Themes/Tess"
      ditto "$TMP/theme/Tess" "$TMP/theme-config/Themes/Tess" || continue
      SPICETIFY_CONFIG="$TMP/theme-config" "$PATCHER" config spotify_path "$TMP/theme-spotify" >/dev/null 2>&1 \
        && SPICETIFY_CONFIG="$TMP/theme-config" "$PATCHER" refresh --no-restart >/dev/null 2>&1 \
        || { problem "theme: staged refresh failed"; continue; }
      # A failed refresh can leave the old, perfectly valid loader in the copy.
      # Require both files from this release before recording its digest.
      player="$TMP/theme-spotify/Apps/xpui"
      grep -q "TESS_BASELINE" "$player/extensions/theme.js" && [ -s "$player/user.css" ] && [ -s "$player/colors.css" ] &&
        cmp -s "$TMP/theme/Tess/theme.js" "$player/extensions/theme.js" &&
        cmp -s "$TMP/theme/Tess/user.css" "$player/user.css" || { problem "theme: staged files are incomplete"; continue; }
      require_update_lock
      [ ! -f "$APPS/xpui.spa" ] && [ "$theme_build" = "$(spotify_build)" ] && [ "$theme_player" = "$(player_id)" ] || continue
      # Asked before looking at playback, and only now that there is a checked change to make.
      perm_probe; case $? in
        0) ;;
        3) perm_refused theme; continue ;;
        *) perm_done; problem "theme: Spotify's folder cannot be changed; left as it was"; continue ;;
      esac
      if spotify_running && spotify_playing; then perm_set_granted 1; continue; fi
      # Written before the switch and renamed after it: a record that cannot be written must stop the switch, not leave
      # it to be made again every 20 minutes (#293).
      [ ! -d "$STATE/theme-staged" ] && echo "$sha $(cat "$STATE/patcher" 2>/dev/null)" > "$STATE/theme-staged.new" ||
        { problem "theme: could not record the install"; continue; }
      mkdir -p "$CONF/Themes" && copy_folder "$TMP/theme/Tess" "$CONF/Themes/Tess" || { problem "theme: could not save settings"; continue; }
      require_update_lock
      if [ "$theme_build" != "$(spotify_build)" ] || [ "$theme_player" != "$(player_id)" ] ||
         [ -f "$APPS/xpui.spa" ] || { spotify_running && spotify_playing; }; then
        restore_settings
        continue
      fi
      # A rejected switch kept the original Apps. Never attempt a second switch over it.
      if ! swap_apps "$TMP/theme-spotify/Apps"; then
        problem "theme: checked Spotify swap failed"; restore_settings
        # the staged copy can be refused too; only Spotify's own folder saying so means App Management
        perm_probe
        if [ $? -eq 3 ]; then perm_refused theme; else perm_done; fi
        continue
      fi
      installed_player=$(player_id) || continue ;;
    *) continue ;;
  esac
  if [ "$name" = doctor ]; then
    # The doctor is the checker. A result from the doctor already on the Mac cannot judge the one just installed.
    baseline=0; doctor --validate || baseline=$?
  elif [ "$baseline" = 0 ] && ! doctor --validate; then
    restore_part "$name" && restored="restored last good" || restored="no last good was available"
    touch "$STATE/bad-$name-$sha"
    problem "$name: doctor rejected $sha; $restored; marked bad"
    doctor --report
    continue
  fi
  require_update_lock
  echo "$sha" > "$STATE/$name.new" && mv -f "$STATE/$name.new" "$STATE/$name" || continue
  # A rename that fails would have this switch made again on every run; leave this theme alone instead.
  [ "$name" != theme ] || mv -f "$STATE/theme-staged.new" "$STATE/theme-staged" ||
    { touch "$STATE/bad-theme-$sha"; problem "theme: could not record the install; not repeating it"; }
  touch "$LOCK"
  if [ "$name" = theme ]; then
    theme_pending=""; perm_done
    # which release put these files in Spotify, for `tess status`; it shows this only while the live file still matches
    [ -f "$APPS/xpui/extensions/theme.js" ] && echo "$(cat "$STATE/version" 2>/dev/null) $CHANNEL $(shasum -a 256 "$APPS/xpui/extensions/theme.js" | cut -d' ' -f1)" > "$STATE/theme-valid"
  fi
  log "$name: updated"; changed=$((changed + 1))
done < "$TMP/components.txt"
# nothing left that needs Spotify changed, so there is nothing left to ask for
[ -f "$PERM" ] && [ -z "$theme_pending" ] && [ ! -f "$APPS/xpui.spa" ] && perm_done
require_update_lock
if [ -n "$rev" ]; then
  echo "$rev" > "$STATE/rev-$CHANNEL.new" && mv -f "$STATE/rev-$CHANNEL.new" "$STATE/rev-$CHANNEL" || exit 1
fi
[ "$changed" -gt 0 ] && log "parts current ($changed updated)"
# a newer patcher may support a Spotify version the old one could not
[ -n "$new_patcher" ] && reapply now
require_update_lock

# Every Spotify repair happens here, while the main lock is still held. The invite check below drops that lock, so
# nothing after this point may ask the doctor to repair Spotify.
[ -n "$trouble" ] && doctor --auto

# --- 3. A private Tess Support invite (issue #137) ----------------------------------------------------------------
# Helpers and check_support_invite() are defined near the top so TESS_SUPPORT_ACTION=install can run before $LOCK.
# From here on this run no longer owns .installing, so leaving must never delete a lock someone else took meanwhile.
ask_then_leave; trap 'rm -rf "$TMP"' EXIT
check_support_invite

exit 0
