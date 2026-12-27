#!/bin/sh
# Removes Tess Music and puts Spotify back to stock.
# Installed as a signed Tess part; run with: ~/Library/Application\ Support/Tess/tess uninstall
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
# A piped copy is whatever is on main right now, and it is not signed. Removal runs the signed script already on
# this Mac. $0 is the shell itself when the file arrives on stdin (`curl … | sh`); a real run names uninstall.sh.
case "$0" in
  *uninstall.sh) ;;
  *)
    if [ -z "${TESS_TEST-}" ]; then
      echo "Tess: this download does not remove Tess. It is not the signed uninstaller." >&2
      echo "Tess: run \"$HOME/Library/Application Support/Tess/tess\" uninstall" >&2
      exit 1
    fi
    ;;
esac
# A sandbox names every folder itself: a copied Tess folder still says where the real Spotify is.
if [ -n "$TESS_TEST" ] && { [ -z "$TESS_HOME" ] || [ -z "$TESS_CONFIG" ] || [ -z "$TESS_SPOTIFY" ]; }; then
  echo "TESS_TEST needs TESS_HOME, TESS_CONFIG and TESS_SPOTIFY"; exit 1
fi
HOME_TESS="${TESS_HOME:-$HOME/Library/Application Support/Tess}"
[ -f "$HOME_TESS/updater.env" ] && . "$HOME_TESS/updater.env"
CONF="${TESS_CONFIG:-$HOME/.config/tess-patcher}"
[ -n "$TESS_CONFIG" ] && export SPICETIFY_CONFIG="$TESS_CONFIG"
PATCHER="$HOME_TESS/bin/patcher/tess-patcher"
BACKUP="${SPICETIFY_STATE:-$HOME/.local/state/tess-patcher/Backup}"
LA="$HOME/Library/LaunchAgents"
WAIT=30
if [ -n "$TESS_TEST" ]; then
  BACKUP="${SPICETIFY_STATE:-$TESS_CONFIG/state}"; LA="${TESS_LAUNCH_AGENTS:-$TESS_HOME/LaunchAgents}"; WAIT="${TESS_WAIT:-2}"
fi
echo; printf '\033[1m%s\033[0m\n\n' "Removing Tess Music"
# A launchd label is per user, and so is the running Spotify. A sandbox must reach neither: it may only use stand-ins.
real() { [ -n "$TESS_TEST" ] && [ "$(command -v "$1")" = "$2" ]; }
lctl() { real launchctl /bin/launchctl && return 1; launchctl "$@" >/dev/null 2>&1; }
spotify_open() { real pgrep /usr/bin/pgrep && return 1; pgrep -x Spotify >/dev/null; }
quit_spotify() { real osascript /usr/bin/osascript && return 1; osascript -e 'tell application "Spotify" to quit' >/dev/null 2>&1; }

# Anything of Tess's that can write to Spotify's folder, including a patcher that outlived the updater that started it.
busy() {
  ps -axww -o command= 2>/dev/null | TESS_DIR="$HOME_TESS" LC_ALL=C awk '
    BEGIN { n = split("/updater.sh /installer.sh /doctor.sh /bin/patcher/tess-patcher", name, " ") }
    { for (i = 1; i <= n; i++) if (index($0, ENVIRON["TESS_DIR"] name[i])) found = 1 }
    END { exit !found }' && return 0
  # An updater keeps a kernel lock on .installing.guard for its whole run, so one started by hand, or one that has only
  # just started, is noticed even before it writes the marker. Probed, never held: this script takes that lock only
  # for the moment it takes the marker.
  [ -e "$HOME_TESS/.installing.guard" ] || return 1
  _bl=0
  /bin/zsh -c 'zmodload zsh/system 2>/dev/null || exit 2; zsystem flock -t 0 -f fd "$1" 2>/dev/null || exit 0; exit 1' _ "$HOME_TESS/.installing.guard" || _bl=$?
  [ "$_bl" -eq 0 ]
}
wait_until_idle() { _n=0; while busy; do [ "$_n" -ge "$WAIT" ] && return 1; sleep 1; _n=$((_n + 1)); done; }

# Only what is in Spotify's folder says whether it is clean. The patcher can fail and leave it clean, or the reverse.
stock() { [ -f "$1/xpui.spa" ] && [ -s "$1/xpui.spa" ] && [ ! -e "$1/xpui" ]; }
# An archive that opens, passes its checksums, and holds its page and the scripts that page loads. A cut-off one would
# leave Spotify a blank window. unzip is on every Mac.
sound() {  # <.spa>
  [ -f "$1" ] && unzip -tqq "$1" >/dev/null 2>&1 || return 1
  # Read as one line, so a tag split across lines is still found.
  _page=$(unzip -p "$1" index.html 2>/dev/null | LC_ALL=C tr '\n\r\t' '   ')
  # Spotify's pages end with </html>. One that does not was cut off, however many scripts it had got through.
  case ${_page%"${_page##*[![:space:]]}"} in *"</"[Hh][Tt][Mm][Ll]">") ;; *) return 1 ;; esac
  _own=""
  for _js in $(printf '%s\n' "$_page" | grep -o "<script[^>]*[[:space:]]src[[:space:]]*=[[:space:]]*[\"'][^\"']*[\"'][^>]*>" |
    sed "s/.*[[:space:]]src[[:space:]]*=[[:space:]]*[\"']//; s/[\"'].*//; s/[?#].*//"); do
    case $_js in *://*|//*|*xpui-modules.js) continue ;; esac
    [ "$(unzip -p "$1" "${_js#/}" 2>/dev/null | wc -c)" -gt 0 ] || return 1
    _own=1
  done
  [ -n "$_own" ]
}
# A copy that can restore this Spotify: a whole player, and a whole sign-in app when there is one to put back.
whole() {
  stock "$1" && sound "$1/xpui.spa" || return 1
  [ -e "$1/login.spa" ] || [ -e "$APPS/login" ] || [ -e "$APPS/login.spa" ] || return 0
  sound "$1/login.spa"
}

LOADED=""; lock_owner=""; STAGED=""
LOCK="$HOME_TESS/.installing"
# One lock rule for installing, updating and removing (#229). .installing holds one line naming the run that owns it,
# <kind>:<pid>:<start>:<random>. A run takes it only when that owner is gone, and only the owner removes it, so a
# removal can never take over or delete a running update's lock. The start time tells a reused process number apart
# from the owner. An older Tess wrote an empty marker, or a line of three fields (<kind>:<pid>:<nonce>); an empty one
# names nobody and is left alone, because the process check above already proved nothing runs.
# Terminal and launchd can have different locales, and the time zone can change during sleep.
lock_owner_alive() {  # <marker line>: 0 while the run that wrote it is still going
  case $1 in *:*:*:*) ;; *) return 1 ;; esac
  _lo=${1#*:}; _lp=${_lo%%:*}; _lo=${_lo#*:}; _ls=${_lo%%:*}
  kill -0 "$_lp" 2>/dev/null || return 1
  [ "$(LC_ALL=C TZ=UTC0 ps -o lstart= -p "$_lp" 2>/dev/null | tr -d ' :')" = "$_ls" ]
}
marker_held() {  # <marker line>: 0 while the run that wrote it could still be going
  case $1 in
    *:*:*:*) lock_owner_alive "$1" && return 0 ;;
    # an older Tess: <kind>:<pid>:<nonce>, with no start time to tell a reused process number apart
    *:*:*) _mh=${1#*:}; _mh=${_mh%%:*}
      kill -0 "$_mh" 2>/dev/null && [ -z "$(find "$LOCK" -mmin +30 2>/dev/null)" ] && return 0 ;;
  esac
  return 1
}
# Take the marker in one step, under the updater's kernel lock, so two runs can never both decide they own it:
# whoever holds the lock looks at the marker again and writes its own line. The lock is held for this moment only.
#   $1 the marker line that was judged free. 0 taken; 1 it changed while we looked; 2 another run holds the lock;
#   3 could not write
claim_lock() {
  : >> "$LOCK.guard" 2>/dev/null || return 3
  _cl_rc=0
  /bin/zsh -c '
    zmodload zsh/system 2>/dev/null || exit 3
    zsystem flock -t 0 -f fd "$1" 2>/dev/null || exit 2
    [ -d "$2" ] && rm -rf "$2"
    [ "$(cat "$2" 2>/dev/null)" = "$4" ] || exit 1
    printf "%s\n" "$3" > "$2.new" && mv -f "$2.new" "$2" || exit 3
  ' _ "$LOCK.guard" "$LOCK" "$lock_owner" "$1" || _cl_rc=$?
  return "$_cl_rc"
}
release_lock() {
  [ -n "$lock_owner" ] && [ "$(cat "$LOCK" 2>/dev/null)" = "$lock_owner" ] && rm -f "$LOCK"
  return 0
}
stop() {  # what went wrong, then what to do about it
  trap '' HUP INT TERM
  [ -n "$STAGED" ] && rm -rf "$STAGED"
  release_lock
  _off=""
  for a in $LOADED; do
    # launchd can still be letting go of the old one for a moment
    for _try in 1 2 3; do lctl bootstrap "gui/$(id -u)" "$LA/$a.plist" && break; sleep 1; done
    lctl print "gui/$(id -u)/$a" && continue
    case $a in *.guard) _what="automatic updates" ;; *.wake) _what="the quick update check" ;; *) _what="Tess Mini" ;; esac
    _off="${_off:+$_off, }$_what"
  done
  echo "  Tess was not removed. $1"
  echo "  $2"
  [ -n "$_off" ] && echo "  Turned off for now: $_off. To turn that back on, run \"$HOME_TESS/tess\" doctor, or log out and in."
  echo "  Everything Tess needs to repair Spotify is still on this Mac."
  echo
  exit 1
}
trap 'stop "It was interrupted." "Run it again to finish."' HUP INT TERM

# --- which Spotify ---
SPOTIFY="${TESS_SPOTIFY:-$SPOTIFY}"
# The app itself, whatever state it is in: a swap that was cut off can leave its interface folder missing, and Tess's copy
# is then the only way back. Only an app that is not there at all counts as deleted.
is_app() { [ -n "$1" ] && [ -e "$1" ]; }
if ! is_app "$SPOTIFY"; then
  case "$SPOTIFY" in
    /Volumes/*)
      _drive=${SPOTIFY#/Volumes/}; _drive=${_drive%%/*}
      [ -d "/Volumes/$_drive" ] || stop "Spotify is on the drive \"$_drive\", which is not connected." "Connect that drive, then run this again." ;;
  esac
  SPOTIFY=""
  if [ -n "$TESS_TEST" ]; then set -- "$TESS_APPLICATIONS"; else set -- /Applications "$HOME/Applications"; fi
  for d in "$@"; do [ -z "$SPOTIFY" ] && [ -n "$d" ] && is_app "$d/Spotify.app" && SPOTIFY="$d/Spotify.app"; done
fi
APPS="$SPOTIFY/Contents/Resources/Apps"

# --- nothing else may write to Spotify from here on ---
wait_until_idle || true
# Rescue is not in this list: it may be what started this script, and a Mac that could not be cleaned still needs it.
for a in music.tess.guard music.tess.wake music.tess.mini; do
  lctl print "gui/$(id -u)/$a" || continue
  LOADED="$LOADED $a"
  lctl bootout "gui/$(id -u)/$a"
  # bootout can return before the job is gone; one that stays could update Tess in the middle of this
  _n=0
  while lctl print "gui/$(id -u)/$a"; do
    [ "$_n" -ge "$WAIT" ] && stop "One of Tess's background helpers would not stop." "Restart your Mac, then run this again."
    sleep 1; _n=$((_n + 1))
  done
done
wait_until_idle || stop "Tess is still updating or repairing itself." "Wait a few minutes, then run this again."
# With nothing running, a lock is only what a run that died left behind — unless its owner is still alive.
if [ -d "$HOME_TESS" ]; then
  lock_line=$(cat "$LOCK" 2>/dev/null)
  if marker_held "$lock_line"; then stop "Tess is still installing, updating or removing itself." "Wait a few minutes, then run this again."; fi
  lock_owner="uninstaller:$$:$(LC_ALL=C TZ=UTC0 ps -o lstart= -p $$ 2>/dev/null | tr -d ' :'):$(od -An -tx1 -N8 /dev/urandom | tr -d ' \n')"
  _cl=0; claim_lock "$lock_line" || _cl=$?
  case $_cl in
    0) ;;
    1|2) stop "Tess is still installing, updating or removing itself." "Wait a few minutes, then run this again." ;;
    *) stop "Tess's own folder can't be written to." "Check that your disk is not full and that you own \"$HOME_TESS\", then run this again." ;;
  esac
fi

# --- put Spotify back ---
if [ -n "$SPOTIFY" ] && ! stock "$APPS"; then
  if spotify_open; then
    quit_spotify
    _n=0; while spotify_open && [ "$_n" -lt "$((WAIT / 2 + 1))" ]; do sleep 1; _n=$((_n + 1)); done
    spotify_open && stop "Spotify is still open." "Quit Spotify, then run this again."
  fi
  [ -x "$PATCHER" ] || stop "The part of Tess that changes Spotify is missing." "Run \"$HOME_TESS/tess\" repair, then run this again."
  # Files from another version would leave Spotify unable to start, so only an exact match is ever used.
  SPV=$(/usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" "$SPOTIFY/Contents/Info.plist" 2>/dev/null) || SPV=""
  _from=""
  if [ -n "$SPV" ] && whole "$HOME_TESS/original-$SPV"; then
    _from="$HOME_TESS/original-$SPV"
  elif [ -n "$SPV" ] && whole "$BACKUP" && [ "$(awk -F' *= *' '/^\[/ { in_backup = ($0 ~ /^\[Backup\]/) } in_backup && $1 == "version" { print $2; exit }' "$CONF/config-xpui.ini" 2>/dev/null)" = "$SPV" ]; then
    STAGED=$(mktemp -d) && cp "$BACKUP"/*.spa "$STAGED/" && _from="$STAGED"
  fi
  [ -n "$_from" ] || stop "Tess has no copy of Spotify's own files for version ${SPV:-unknown}." "Reinstall Spotify from https://www.spotify.com/download/mac/ (or move it to the Trash if you no longer want it), then run this again."
  _rc=0; "$PATCHER" swap-apps "$APPS" "$_from" >/dev/null 2>&1 || _rc=$?
  if ! stock "$APPS"; then
    case $_rc in
      3) stop "macOS did not let Tess change Spotify." "Open System Settings > Privacy & Security > App Management, turn on tess-patcher, then run this again." ;;
      4) stop "Spotify's files belong to another user of this Mac." "Run this from the account that installed Spotify, or reinstall Spotify." ;;
      *) stop "Tess's changes are still in Spotify." "Run this again. If that does not help, reinstall Spotify from https://www.spotify.com/download/mac/, then run this again." ;;
    esac
  fi
fi

# --- Spotify is clean: remove Tess ---
trap '' HUP INT TERM
[ -n "$STAGED" ] && rm -rf "$STAGED"
[ -z "$TESS_TEST" ] && rm -rf "$HOME/Applications/Tess Mini.app"
rm -rf "$HOME_TESS" "$CONF"
if [ -n "$SPOTIFY" ]; then
  echo "  Spotify is back to normal. (Your Spotify account, library and downloads were never touched.)"
else
  echo "  Tess is removed. Spotify isn't on this Mac, so there was nothing to put back."
fi
echo
for a in music.tess.guard music.tess.wake music.tess.mini music.tess.rescue; do rm -f "$LA/$a.plist"; done
# "tess rescue off" is remembered by launchd, so a later install would start with rescue off for no visible reason.
lctl enable "gui/$(id -u)/music.tess.rescue"
lctl bootout "gui/$(id -u)/music.tess.rescue"
exit 0
