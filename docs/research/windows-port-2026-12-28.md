# Porting Tess to Windows (28 December 2026)

Status: plan. "Checked" below means read in this repo's code or on a public page; anything that needs a real Windows PC
is marked **unproven**.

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
