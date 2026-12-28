# Porting Tess to Windows (28 December 2026)

Status: built (draft #346), not released. Facts about Windows come from this repo's code and public pages; anything that
needs a real Windows PC is marked **unproven**. `tools/test-windows.mjs` proves the scripts on GitHub's Windows Server
machines against a fake Spotify.

## Where Spotify lives

| Install | Location | Tess |
| --- | --- | --- |
| Spotify's own installer | `%APPDATA%\Spotify\Spotify.exe`, interface in `%APPDATA%\Spotify\Apps\*.spa`, settings `%APPDATA%\Spotify\prefs` (this is what the patcher already looks for: `patcher/src/utils/config.go`, `winApp`) | Supported |
| Microsoft Store | Under `%ProgramFiles%\WindowsApps\SpotifyAB.SpotifyMusic_*`, which the user cannot write to | Refused with a plain message; nothing changed. Spicetify's "partly supported" route starts a second copy of the interface from a shortcut, which would break the Start menu tile, so Tess does not use it |

## Patcher

Apply and restore already work on Windows upstream, but Tess's safe folder switch did not build there
(`swap-at.go` is Unix-only). Windows needs its own `swapApps`.

* **No atomic directory exchange.** NTFS has none that is supported (Transactional NTFS is deprecated). So the switch is
  the same two renames the Mac code falls back to on drives without exchange: build and check `Apps.tess-new`, rename
  `Apps` to `Apps.tess-old`, rename `Apps.tess-new` to `Apps`. A failed second rename puts the original back.
* **The gap.** If the PC loses power between the renames, `Apps` is missing until the next run puts `Apps.tess-old`
  back. Every swap does that first, and the scheduled task runs at logon. This is weaker than the Mac and is the
  one place the safety promise needs that wording.
  * Rejected: making `Apps` a junction and retargeting it. It changes Spotify's layout under its own updater and needs
    the same two steps to set up.
* **Locked files.** Windows refuses to rename a folder while a file in it is open without delete sharing, so a running
  Spotify makes the first rename fail and nothing changes. Virus scanners can hold a file for a moment, so renames are
  retried for a few seconds.
* **`can-write`** creates and removes one file, as on the Mac. Windows has no App Management, so the only codes are
  0, 4 (access denied, which includes Controlled Folder Access) and 1.
* **Guard rails kept:** the destination must be named `Apps`, sit beside a `Spotify.exe`, and neither may be a link or
  junction. The Mac's descriptor-relative walk protects a permission macOS granted to the signed program; Windows grants
  Tess nothing the user does not already have.
* Upstream's `MigrateConfigFolder` moves `%USERPROFILE%\.spicetify` into the patcher's folder and deletes the original.
  Tess's fork must not do that to someone's Spicetify.

## Updater

A per-user scheduled task (no admin) in place of the LaunchAgent: at logon and every 30 minutes. It verifies the
signed parts list, downloads only changed parts, and touches Spotify only when Spotify is not running (Windows gives no
dependable "is music playing" answer for a window hidden in the tray, so the background task never closes it). It runs
through `conhost.exe --headless` so no console window flashes (**unproven** on real desktops).

Found while testing, and fixed: PowerShell 5.1 started from a chain that includes PowerShell 7 loses basic commands
until its module path is reset; and Windows can spell one folder two ways (`RUNNER~1`), which made the first version
delete its own new safety copy.

Spotify's updater: the background task waits while Spotify is open, until the newly updated Spotify has been opened once
(the patcher reads the version from `prefs`), and until Spotify's files have been still for two minutes. The theme
itself keeps updating through the loader, as on the Mac.

One lock for installer, updater and uninstaller: a named mutex, which Windows releases if the owner dies.

## Signatures without macOS tools

Windows PowerShell 5.1 has no Ed25519. The same Go checker the Mac uses (`patcher/tessverify`), built for Windows, is
committed under `installer/verify/`, and the install line runs it only after `Get-FileHash` matches the pinned SHA-256.
Same release key, same channels, same `rev` floor. The Windows parts list is a second signed file
(`components-windows.txt`), so Macs read exactly what they read today.

The binaries are not Authenticode-signed (Tess has no certificate). Files fetched by PowerShell carry no
"downloaded from the internet" mark, so SmartScreen should not prompt, but a virus scanner may still object
(**unproven**).

## Theme

One set of sources. A `tess-win` class is set only on Windows; every Windows rule is behind it.

| Assumption | Windows |
| --- | --- |
| `-apple-system` / SF Pro stack | Segoe UI Variable added after the Apple fonts, so a Mac resolves as before |
| Traffic lights top left | None; window buttons are top **right**, drawn over the page, so the full-screen player's top-right controls move down (**unproven** on a real title bar) |
| `⌘` in hints | `Ctrl` (the key handlers already accept Ctrl) |
| "this Mac", "Terminal", `curl … \| sh` | "this PC", "PowerShell", the Windows line |
| Tess Mini on `127.0.0.1:38411` | Not tried; the built-in picture-in-picture miniplayer is used |
| Blur cost | Unmeasured on Windows GPUs (**unproven**) |

## Left out

Tess Mini (Swift, macOS only), the rescue line and its wake check, health reports and the doctor, and Tess Support.
Windows gets `tess status | update | repair | uninstall`.

## Release

`tools/release.mjs` also cross-builds the Windows patcher and checker, signs `install-windows.ps1` and
`components-windows.txt`, and publishes them beside the Mac files. `declare` and `promote` already copy `dist/` whole.

## The advisor's review of the finished code (GPT-6.3 Astra, 28 Dec)

It found seven faults; all were fixed before the draft left.

| Fault | Fix |
| --- | --- |
| A power cut in the very first install left no task to repair Spotify | The task is registered before the first switch; a repair run puts the folder back before it needs the network |
| An empty `Apps` recreated by Spotify hid, and then lost, the good copy | Recovery requires a player in `Apps`, otherwise the set-aside copy goes back |
| Tess ran the user's own `spicetify restore`, outside the checked switch | Removed. A Spotify changed by another tool is refused, untouched |
| Versions were compared on three numbers | All four must match |
| Spotify could update itself during a successful apply | The patcher checks `Spotify.exe` again just before the switch |
| A program Windows would not start inherited the last success | The exit code is reset before each call |
| A cut-off self-update could stop updates for good | The old folder is put back; the script is replaced in one step |

The pinned `installer/verify/<sha>` for Windows rebuilds bit for bit on Linux with Go 1.26.0, but not on the macOS or
Windows runners (cause unknown). CI checks the property that matters instead: it accepts a genuine release signature and
refuses a changed file.

## What still needs a real PC

In an ordinary (not administrator) PowerShell window:

1. Look, without changing anything:
   ```powershell
   $s = "$env:APPDATA\Spotify"; (Get-Item "$s\Spotify.exe").VersionInfo.FileVersion; Get-ChildItem "$s\Apps"
   Get-AppxPackage *SpotifyMusic* | Select-Object Version
   ```
2. Test on a copy (needs Git, Node and Go; only reads the real Spotify): check out `port/windows`, then
   `node tools\test-windows.mjs --copy "$env:APPDATA\Spotify"`.
3. After the merge puts a build on `dev`, with the owner's word:
   `$env:TESS_CHANNEL='dev'; irm https://raw.githubusercontent.com/Flame119052/tess-music/main/installer/install.ps1 | iex`
   Undo: `& "$env:LOCALAPPDATA\Tess\tess.cmd" uninstall`
4. By eye: every page and the full-screen player (window buttons top right), fonts, Ctrl+K, the miniplayer, blur
   smoothness. Then quit Spotify and check `tess.cmd status`, let Spotify update itself, restart the PC, and confirm no
   console window flashes when the task runs.
