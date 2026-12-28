# tess-role: windows
# Tess Music for Windows: install, update, repair, uninstall and status in one signed script.
# Installed as %LOCALAPPDATA%\Tess\tess.ps1 and run through tess.cmd beside it. ASCII only: Windows PowerShell 5.1
# reads a script without a byte-order mark as ANSI.
param([string]$Action = 'install')

# >>> tess script guard (issue #107) >>>
# Never act on a real PC when nobody meant it: dot-sourced, run as text, or run from a git checkout.
if ($MyInvocation.InvocationName -eq '.') {
  Write-Host 'Tess: this file was dot-sourced, so it did nothing. Run it as its own command.'
  return
}
$deliberate = $env:TESS_TEST -or ($env:TESS_REAL_INSTALL -ceq '1')
if (-not $PSCommandPath -and -not $deliberate) {
  Write-Host 'Tess: not run. This script''s text was handed to PowerShell, so its own checks cannot see it. Use Tess''s published install line.'
  return
}
if ($PSCommandPath -and -not $deliberate) {
  $walk = Split-Path -Parent $PSCommandPath
  while ($walk -and $walk -ne $HOME) {
    if (Test-Path -LiteralPath (Join-Path $walk '.git')) {
      Write-Host 'Tess: not run. This copy is inside a git checkout, which is for developing and sandboxed tests, not for changing a real PC.'
      exit 1
    }
    $walk = Split-Path -Parent $walk
  }
}
# <<< tess script guard <<<

$ErrorActionPreference = 'Stop'
# Windows PowerShell started from a program that PowerShell 7 started inherits 7's module folders and then cannot find
# its own basic commands (Get-FileHash, the scheduled task ones). Give it its own folders back.
if ($PSVersionTable.PSEdition -ne 'Core') {
  $env:PSModulePath = [Environment]::GetEnvironmentVariable('PSModulePath', 'Machine') + ';' + (Join-Path $PSHOME 'Modules')
}
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
if ($Action -eq 'selftest') { exit 0 }

$Repo = 'Flame119052/tess-music'
$Utf8 = New-Object Text.UTF8Encoding $false
$Test = [bool]$env:TESS_TEST
$TaskName = 'Tess Music updater'

if ($Test) {
  if (-not ($env:TESS_HOME -and $env:TESS_SPOTIFY -and $env:TESS_APPDATA)) { Write-Host 'TESS_TEST needs TESS_HOME, TESS_SPOTIFY and TESS_APPDATA'; exit 1 }
  # A sandbox must not reach the real Spotify, the real patcher settings or anyone's Spicetify.
  $real = Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Spotify'
  if ([IO.Path]::GetFullPath($env:TESS_SPOTIFY).TrimEnd('\') -ieq $real) { Write-Host 'TESS_TEST refuses the real Spotify'; exit 1 }
  $env:APPDATA = $env:TESS_APPDATA
  $env:USERPROFILE = Join-Path $env:TESS_APPDATA 'profile'
  $env:LOCALAPPDATA = Join-Path $env:TESS_APPDATA 'local'
}
Remove-Item Env:SPICETIFY_CONFIG, Env:SPICETIFY_STATE -ErrorAction SilentlyContinue
$TessHome = if ($env:TESS_HOME) { $env:TESS_HOME } else { Join-Path $env:LOCALAPPDATA 'Tess' }
$State = Join-Path $TessHome 'state'
$PatcherDir = Join-Path $TessHome 'bin\patcher'
$Patcher = Join-Path $PatcherDir 'tess-patcher.exe'
$Script = Join-Path $TessHome 'tess.ps1'
$Conf = Join-Path $env:APPDATA 'tess-patcher'
$ThemeDir = Join-Path $Conf 'Themes\Tess'
$SpotifyDir = if ($env:TESS_SPOTIFY) { $env:TESS_SPOTIFY } else { Join-Path $env:APPDATA 'Spotify' }
$Apps = Join-Path $SpotifyDir 'Apps'
$Prefs = Join-Path $SpotifyDir 'prefs'

function Say($text) { Write-Host "  $text" }
function Read-State($name) {
  $p = Join-Path $State $name
  if (Test-Path -LiteralPath $p) { return ([IO.File]::ReadAllText($p)).Trim() }
  return ''
}
function Write-State($name, $value) {
  New-Item -ItemType Directory -Force -Path $State | Out-Null
  [IO.File]::WriteAllText((Join-Path $State $name), [string]$value, $Utf8)
}
function Clear-State($name) { Remove-Item -LiteralPath (Join-Path $State $name) -Force -ErrorAction SilentlyContinue }
function Write-Log($text) {
  New-Item -ItemType Directory -Force -Path $State | Out-Null
  $log = Join-Path $State 'update.log'
  if ((Test-Path -LiteralPath $log) -and (Get-Item -LiteralPath $log).Length -gt 200kb) { Move-Item -LiteralPath $log "$log.old" -Force }
  Add-Content -LiteralPath $log -Value ('{0} {1}' -f (Get-Date -Format s), $text) -Encoding UTF8
}

# Runs the patcher and returns its exit code; its words are kept for the log. PowerShell 5.1 turns a native program's
# error output into a terminating error under 'Stop', so it is lowered for the call.
function Invoke-Patcher {
  param([string]$exe, [string[]]$arguments)
  if (Test-Admin) { $arguments = @('--bypass-admin') + $arguments }
  $ErrorActionPreference = 'Continue'
  # A program Windows refuses to start must not inherit the last one's success.
  $global:LASTEXITCODE = -1
  try { $script:PatcherSaid = (& $exe @arguments 2>&1 | ForEach-Object { "$_" }) -join "`n" }
  catch { $script:PatcherSaid = $_.Exception.Message; return -1 }
  return $LASTEXITCODE
}
function Invoke-Checked($what, [string[]]$arguments) {
  $code = Invoke-Patcher $Patcher $arguments
  if ($code -ne 0) { Write-Log "$what failed ($code): $script:PatcherSaid"; throw "$what failed: $(($script:PatcherSaid -split "`n" | Select-Object -Last 3) -join ' ')" }
}
function Test-Admin {
  $me = [Security.Principal.WindowsIdentity]::GetCurrent()
  return (New-Object Security.Principal.WindowsPrincipal $me).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# --- downloads and signatures --------------------------------------------------------------------------------------
function Get-Channel {
  $ch = if ($env:TESS_CHANNEL) { $env:TESS_CHANNEL } else { Read-State 'channel' }
  if (-not $ch) { $ch = 'stable' }
  if ($ch -cnotin @('stable', 'beta', 'dev')) { throw "TESS_CHANNEL must be stable, beta or dev (got $ch)." }
  return $ch
}
function Save-Url($url, $out, $headers) {
  # TESS_TEST reads a folder on this PC instead of GitHub.
  if ($Test -and (Test-Path -LiteralPath $url)) { Copy-Item -LiteralPath $url $out -Force; return }
  if ($url -notmatch '^https://') { throw "Refusing to download from $url" }
  $options = @{ Uri = $url; OutFile = $out; UseBasicParsing = $true; TimeoutSec = 300 }
  if ($headers) { $options.Headers = $headers }
  Invoke-WebRequest @options
}
function Get-Dist($name, $channel, $out) {
  if ($env:TESS_DIST_BASE -and $Test) { Save-Url (Join-Path $env:TESS_DIST_BASE "$channel\dist\$name") $out; return }
  try { Save-Url "https://api.github.com/repos/$Repo/contents/dist/${name}?ref=$channel" $out @{ Accept = 'application/vnd.github.raw'; 'User-Agent' = 'tess' } }
  catch { Save-Url "https://raw.githubusercontent.com/$Repo/$channel/dist/$name" $out }
}
function Test-Signature($verify, $file, $sigFile) {
  $ErrorActionPreference = 'Continue'
  $global:LASTEXITCODE = -1
  try { & $verify $file ([IO.File]::ReadAllText($sigFile)).Trim() 2>&1 | Out-Null } catch { return $false }
  return ($LASTEXITCODE -eq 0)
}
# The signed parts list for this channel, or an error. Never older than what this PC already installed (rev floor).
function Get-Parts($channel, $verify, $tmp) {
  $list = Join-Path $tmp 'components-windows.txt'
  $sig = Join-Path $tmp 'components-windows.sig'
  Get-Dist 'components-windows.txt' $channel $list
  Get-Dist 'components-windows.sig' $channel $sig
  if (-not (Test-Signature $verify $list $sig)) { throw "Tess's download didn't pass its signature check." }
  $parts = @{}
  foreach ($line in [IO.File]::ReadAllLines($list)) {
    $f = $line.Split(' ')
    if ($f.Count -ge 4) { $parts[$f[0]] = @{ sha = $f[1]; url = $f[2] } }
    elseif ($f.Count -eq 2) { $parts[$f[0]] = $f[1] }
  }
  foreach ($need in @('patcher', 'theme', 'script', 'version', 'rev')) { if (-not $parts[$need]) { throw "Tess's parts list has no $need." } }
  $floor = 0; $old = Read-State "rev-$channel"
  if ($old) { $floor = [long]$old }
  if ([long]$parts.rev -lt $floor) { throw 'This release is older than the one already installed.' }
  return $parts
}
function Get-Part($parts, $name, $tmp, $file) {
  $out = Join-Path $tmp $file
  Save-Url $parts[$name].url $out
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $out).Hash -ine $parts[$name].sha) { throw "The $name download doesn't match its signed checksum." }
  return $out
}
function Expand-Part($file, $into) {
  New-Item -ItemType Directory -Force -Path $into | Out-Null
  # The tar that comes with Windows 10 and 11; another tar on PATH may read "C:" as a host name.
  & (Join-Path $env:SystemRoot 'System32\tar.exe') -xzf $file -C $into
  if ($LASTEXITCODE -ne 0) { throw 'A download could not be unpacked.' }
}
# Tess's own folders only: the new copy is complete before the old one is moved aside.
# A replacement cut off between its two moves left only the old one: put it back.
function Repair-Folder($to) {
  if (-not (Test-Path -LiteralPath $to) -and (Test-Path -LiteralPath "$to.old")) { Move-Item -LiteralPath "$to.old" $to }
}
function Set-Folder($from, $to) {
  $new = "$to.new"; $old = "$to.old"
  Repair-Folder $to
  Remove-Item -LiteralPath $new, $old -Recurse -Force -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $to) | Out-Null
  Copy-Item -LiteralPath $from $new -Recurse
  if (Test-Path -LiteralPath $to) { Move-Item -LiteralPath $to $old }
  try { Move-Item -LiteralPath $new $to }
  catch { if (Test-Path -LiteralPath $old) { Move-Item -LiteralPath $old $to }; throw }
  Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue
}

# The script that the task runs is swapped in one step, so there is never half a script or none.
function Set-Script($from) {
  Copy-Item -LiteralPath $from "$Script.new" -Force
  if (Test-Path -LiteralPath $Script) { [IO.File]::Replace("$Script.new", $Script, "$Script.old") }
  else { Move-Item -LiteralPath "$Script.new" $Script }
}

# --- Spotify ---------------------------------------------------------------------------------------------------------
function Test-Spotify { return (Test-Path -LiteralPath (Join-Path $SpotifyDir 'Spotify.exe')) }
function Assert-Spotify {
  if (Test-Spotify) { return }
  if (-not $Test -and (Get-AppxPackage -Name 'SpotifyAB.SpotifyMusic' -ErrorAction SilentlyContinue)) {
    throw 'This is the Microsoft Store version of Spotify, which cannot be changed. Uninstall it, install Spotify from https://www.spotify.com/download/windows/, then run this again. Nothing was changed.'
  }
  throw 'Spotify isn''t installed. Get it from https://www.spotify.com/download/windows/, open it once and sign in, then run this again.'
}
function Get-SpotifyVersion {
  $v = (Get-Item -LiteralPath (Join-Path $SpotifyDir 'Spotify.exe')).VersionInfo
  return '{0}.{1}.{2}.{3}' -f $v.FileMajorPart, $v.FileMinorPart, $v.FileBuildPart, $v.FilePrivatePart
}
# Changes when Spotify replaces itself, so nothing built or kept for one build is switched into another.
function Get-Stamp {
  $exe = Get-Item -LiteralPath (Join-Path $SpotifyDir 'Spotify.exe')
  return '{0}|{1}|{2}' -f (Get-SpotifyVersion), $exe.Length, $exe.LastWriteTimeUtc.Ticks
}
# The same facts the patcher checks again just before it switches folders.
function Set-SwitchStamp {
  $exe = Get-Item -LiteralPath (Join-Path $SpotifyDir 'Spotify.exe')
  $env:TESS_SPOTIFY_STAMP = '{0}|{1}' -f $exe.Length, ($exe.LastWriteTimeUtc - (New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc))).Ticks
}
function Assert-SameSpotify($stamp) { if ((Get-Stamp) -ne $stamp) { throw 'Spotify changed while Tess was working. Wait for its update to finish and run this again.' } }
# The patcher takes Spotify's version from its prefs file, which is only current once the new Spotify has been opened.
function Test-PrefsCurrent {
  if (-not (Test-Path -LiteralPath $Prefs)) { return $false }
  $line = Select-String -LiteralPath $Prefs -Pattern '^app\.last-launched-version="?(\d+\.\d+\.\d+\.\d+)(\.g\w+)?"?\s*$' | Select-Object -First 1
  if (-not $line) { return $false }
  return $line.Matches[0].Groups[1].Value -eq (Get-SpotifyVersion)
}
function Test-Stock { return (Test-Path -LiteralPath (Join-Path $Apps 'xpui.spa')) -and -not (Test-Path -LiteralPath (Join-Path $Apps 'xpui')) }
function Test-Applied {
  $page = Join-Path $Apps 'xpui\index.html'
  return (Test-Path -LiteralPath $page) -and ([IO.File]::ReadAllText($page).Contains('spicetifyWrapper'))
}
function Get-SpotifyProcess {
  if ($Test) { if ($env:TESS_TEST_SPOTIFY_RUNNING -eq '1') { return 'simulated' }; return }
  Get-Process -Name Spotify -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith((Get-Item -LiteralPath $SpotifyDir).FullName + '\', 'OrdinalIgnoreCase') }
}
# Only for a person at the keyboard. The background updater never closes Spotify: Windows gives no dependable answer to
# "is music playing?" for a window hidden in the tray.
function Close-Spotify {
  if (-not (Get-SpotifyProcess)) { return $false }
  if ($Test) { throw 'Spotify is running.' }
  # A playing Spotify titles its window "Artist - Song"; an idle one "Spotify ...".
  for ($i = 0; $i -lt 60; $i++) {
    $playing = Get-SpotifyProcess | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle -notmatch '^Spotify' }
    if (-not $playing) { break }
    if ($i -eq 0) { Say 'Please pause Spotify. Tess continues as soon as you do (up to three minutes).' }
    Start-Sleep -Seconds 3
  }
  if ($playing) { throw 'Spotify is still playing. Pause it and run this again.' }
  Say 'Closing Spotify'
  Get-SpotifyProcess | ForEach-Object { $_.CloseMainWindow() | Out-Null }
  for ($i = 0; $i -lt 10 -and (Get-SpotifyProcess); $i++) { Start-Sleep -Milliseconds 500 }
  Get-SpotifyProcess | Stop-Process -Force -ErrorAction SilentlyContinue
  for ($i = 0; $i -lt 20 -and (Get-SpotifyProcess); $i++) { Start-Sleep -Milliseconds 500 }
  if (Get-SpotifyProcess) { throw 'Spotify would not close. Quit it from the tray and run this again.' }
  return $true
}
function Start-SpotifyApp { if (-not $Test) { Start-Process (Join-Path $SpotifyDir 'Spotify.exe') } }

# A switch cut off between its two renames leaves Apps missing; this puts the original back and needs nothing else.
function Restore-Interrupted($exe) {
  if (-not (Test-Path -LiteralPath $SpotifyDir)) { return }
  if ((Invoke-Patcher $exe @('recover-apps', $Apps)) -ne 0) { throw "Spotify's interface folder needs attention: $script:PatcherSaid" }
}

# Spotify's own interface files, kept per version.
function Save-Original {
  $version = Get-SpotifyVersion
  $orig = Join-Path $TessHome "original-$version"
  $staged = Join-Path $env:TEMP ('tess-orig-' + [guid]::NewGuid())
  New-Item -ItemType Directory -Path $staged | Out-Null
  try {
    Copy-Item -Path (Join-Path $Apps '*.spa') -Destination $staged
    if (-not (Test-Path -LiteralPath (Join-Path $staged 'xpui.spa'))) { throw 'Spotify''s files look incomplete. Reinstall Spotify and run this again.' }
    Set-Folder $staged $orig
  } finally { Remove-Item -LiteralPath $staged -Recurse -Force -ErrorAction SilentlyContinue }
  # by name: Windows may spell one folder two ways (a short alias in the environment, the long name from a listing)
  Get-ChildItem -LiteralPath $TessHome -Directory -Filter 'original-*' | Where-Object { $_.Name -ne "original-$version" } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
}
# Puts stock files back through the checked switch. Returns $true when Apps is stock afterwards.
function Restore-Stock {
  if (Test-Stock) { return $true }
  $stamp = Get-Stamp
  $version = Get-SpotifyVersion
  $staged = $null
  try {
    if (Test-Path -LiteralPath (Join-Path $Apps 'xpui.spa')) {
      # Spotify updated itself over Tess: the archives beside the old unpacked files are its new, own ones.
      $staged = Join-Path $env:TEMP ('tess-stock-' + [guid]::NewGuid())
      New-Item -ItemType Directory -Path $staged | Out-Null
      Copy-Item -Path (Join-Path $Apps '*.spa') -Destination $staged
      $from = $staged
    } else {
      $from = Join-Path $TessHome "original-$version"
      Repair-Folder $from
      if (-not (Test-Path -LiteralPath (Join-Path $from 'xpui.spa'))) {
        # the patcher's own backup, only when it is for this very version
        $from = Join-Path $Conf 'Backup'
        $ini = Join-Path $Conf 'config-xpui.ini'
        if (-not ((Test-Path -LiteralPath (Join-Path $from 'xpui.spa')) -and (Test-Path -LiteralPath $ini) -and (Select-String -LiteralPath $ini -Pattern ('^version\s*=\s*' + [regex]::Escape($version) + '(\.g\w+)?\s*$') -Quiet))) { return $false }
      }
    }
    Set-SwitchStamp
    Assert-SameSpotify $stamp
    $code = Invoke-Patcher $Patcher @('swap-apps', $Apps, $from)
    if ($code -ne 0) { Write-Log "restore failed ($code): $script:PatcherSaid" }
    return (Test-Stock)
  } finally { if ($staged) { Remove-Item -LiteralPath $staged -Recurse -Force -ErrorAction SilentlyContinue } }
}

# --- the patcher's settings and apply --------------------------------------------------------------------------------
function Set-PatcherConfig {
  # Running it once creates the settings file.
  Invoke-Patcher $Patcher @('-c') | Out-Null
  foreach ($pair in @(@('spotify_path', $SpotifyDir), @('prefs_path', $Prefs), @('current_theme', 'Tess'), @('color_scheme', 'base'),
      @('inject_theme_js', '1'), @('check_spicetify_update', '0'), @('home_config', '0'))) {
    Invoke-Checked 'Saving settings' @('config', $pair[0], $pair[1])
  }
}
# Builds Tess into a copy of Spotify's interface and switches it in; on any failure Spotify keeps what it had.
function Invoke-Apply([string[]]$steps) {
  $stamp = Get-Stamp
  Set-SwitchStamp
  $code = Invoke-Patcher $Patcher ($steps + @('--no-restart'))
  if ($code -eq 0 -and (Test-Applied)) { return }
  Write-Log "apply failed ($code): $script:PatcherSaid"
  Assert-SameSpotify $stamp
  if (-not (Test-Applied) -and -not (Restore-Stock)) {
    throw 'Tess couldn''t put Spotify''s files back, so Spotify may not open. Run the install line again, or reinstall Spotify; your account and library are kept.'
  }
  throw "Couldn't apply Tess to Spotify $(Get-SpotifyVersion). Spotify was left as it was."
}

# --- the background task -----------------------------------------------------------------------------------------------
function Get-TaskName {
  if (-not $Test) { return $TaskName }
  return $env:TESS_TEST_TASK
}
function Register-Updater {
  $name = Get-TaskName
  if (-not $name) { return }
  # conhost --headless keeps the console window from flashing up every half hour.
  $arguments = '--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{0}" update' -f $Script
  if ($Test) {
    # the task starts from the user's own environment, so the sandbox is named again
    $set = foreach ($v in 'TESS_TEST', 'TESS_HOME', 'TESS_SPOTIFY', 'TESS_APPDATA', 'TESS_DIST_BASE') { '$env:{0}=''{1}''' -f $v, ([Environment]::GetEnvironmentVariable($v) -replace "'", "''") }
    $inner = ($set -join ';') + (";& '{0}' update" -f ($Script -replace "'", "''"))
    $arguments = '--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ' + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($inner))
  }
  $what = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\conhost.exe') -Argument $arguments
  $every = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(30) -RepetitionInterval (New-TimeSpan -Minutes 30)
  $logon = New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 20)
  try { Register-ScheduledTask -TaskName $name -Action $what -Trigger @($every, $logon) -Settings $settings -Force | Out-Null }
  catch {
    # some PCs let only an administrator add a logon trigger
    Write-Log "no logon trigger: $($_.Exception.Message)"
    Register-ScheduledTask -TaskName $name -Action $what -Trigger $every -Settings $settings -Force | Out-Null
  }
  if (-not (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue)) { throw 'Windows did not keep Tess''s scheduled task, so Spotify was left alone.' }
}
function Unregister-Updater {
  $name = Get-TaskName
  if ($name) { Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue }
}

# --- actions -----------------------------------------------------------------------------------------------------------
function Install-Tess {
  Write-Host ''; Write-Host 'Tess Music'; Write-Host ''
  if ((Test-Admin) -and -not $Test) { throw 'Run this in an ordinary PowerShell window, not "as administrator": Spotify could not read files changed that way. Nothing was changed.' }
  if (-not [Environment]::Is64BitOperatingSystem) { throw 'Tess needs 64-bit Windows 10 or 11.' }
  Assert-Spotify
  Repair-Folder $PatcherDir
  $verify = $env:TESS_VERIFY
  if (-not $verify -or -not (Test-Path -LiteralPath $verify)) { $verify = Join-Path $PatcherDir 'tess-verify.exe' }
  if (-not (Test-Path -LiteralPath $verify)) { throw 'The installer was started without the signature checker from the install line, so nothing was installed.' }
  $channel = Get-Channel
  $tmp = Join-Path $env:TEMP ('tess-' + [guid]::NewGuid())
  New-Item -ItemType Directory -Path $tmp | Out-Null
  $closed = $false
  try {
    Repair-Folder $ThemeDir
    # An earlier switch that was cut off is put back first; that needs no network.
    if (Test-Path -LiteralPath $Patcher) { Restore-Interrupted $Patcher }
    Say 'Downloading Tess'
    $parts = Get-Parts $channel $verify $tmp
    Expand-Part (Get-Part $parts 'patcher' $tmp 'patcher.tar.gz') (Join-Path $tmp 'p')
    $newPatcher = Join-Path $tmp 'p\tess-patcher.exe'
    if (-not (Test-Path -LiteralPath $newPatcher) -or -not (Test-Path -LiteralPath (Join-Path $tmp 'p\tess-verify.exe'))) { throw 'The patcher download is incomplete. Spotify was left alone.' }
    Restore-Interrupted $newPatcher
    if (-not (Test-Path -LiteralPath $Apps)) { throw "Spotify's interface folder is missing. Reinstall Spotify, then run this again." }
    if ((Invoke-Patcher $newPatcher @('can-write', $Apps)) -ne 0) { throw 'Windows is not letting Tess change Spotify''s folder. If "Controlled folder access" is on, allow tess-patcher, then run this again.' }
    Expand-Part (Get-Part $parts 'theme' $tmp 'theme.tar.gz') (Join-Path $tmp 'theme')
    if (-not (Test-Path -LiteralPath (Join-Path $tmp 'theme\Tess\theme.js'))) { throw 'The theme download is incomplete. Spotify was left alone.' }
    $newScript = Get-Part $parts 'script' $tmp 'tess.ps1'
    Set-Folder (Join-Path $tmp 'p') $PatcherDir
    Set-Script $newScript
    [IO.File]::WriteAllText((Join-Path $TessHome 'tess.cmd'), "@powershell.exe -NoProfile -ExecutionPolicy Bypass -File ""%~dp0tess.ps1"" %* & call exit /b %%errorlevel%%`r`n", [Text.Encoding]::ASCII)
    Write-State 'channel' $channel
    # Before anything of Spotify's is touched: if this PC loses power mid-switch, the task puts the folder back.
    Register-Updater

    $closed = Close-Spotify
    if (-not (Test-PrefsCurrent)) { throw 'Open Spotify once (sign in if asked), quit it, then run this again.' }
    $version = Get-SpotifyVersion
    if ([version]$version -lt [version]'1.2.40') { throw "Spotify $version is too old for Tess. Update Spotify, then run this again." }
    Say "Spotify $version"
    Set-PatcherConfig
    # Already unpacked with no archive beside it: an earlier Tess, or Spicetify. Back to stock first.
    if (-not (Test-Path -LiteralPath (Join-Path $Apps 'xpui.spa')) -and -not (Restore-Stock)) {
      throw 'Spotify has been changed by Spicetify or another tool. Run "spicetify restore" (or reinstall Spotify), then run this again. Nothing was changed.'
    }
    Save-Original
    Say 'Installing Tess into Spotify'
    Set-Folder (Join-Path $tmp 'theme\Tess') $ThemeDir
    Invoke-Apply @('backup', 'apply')
    Write-State 'patcher' $parts.patcher.sha
    Write-State 'theme' $parts.theme.sha
    Write-State 'script' $parts.script.sha
    Write-State 'version' $parts.version
    Write-State "rev-$channel" $parts.rev
    Clear-State 'pending'; Clear-State 'failed'
    Write-Host ''
    Say 'Tess is installed. It updates itself.'
    Say "To remove it: `"$TessHome\tess.cmd`" uninstall"
    Start-SpotifyApp
  } catch {
    # A first install that failed leaves no task behind, as long as Spotify has its player.
    if (-not (Read-State 'version') -and ((Test-Path -LiteralPath (Join-Path $Apps 'xpui.spa')) -or (Test-Path -LiteralPath (Join-Path $Apps 'xpui\index.html')))) { Unregister-Updater }
    if ($closed) { Start-SpotifyApp }
    throw
  } finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}

function Update-Tess {
  Repair-Folder $PatcherDir
  Repair-Folder $ThemeDir
  if (-not (Test-Path -LiteralPath $Patcher) -or -not (Test-Spotify)) { return }
  # First, and without the network: never leave Apps missing.
  Restore-Interrupted $Patcher
  $channel = Get-Channel
  $verify = Join-Path $PatcherDir 'tess-verify.exe'
  $tmp = Join-Path $env:TEMP ('tess-' + [guid]::NewGuid())
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    $pending = Read-State 'pending'
    try {
      $parts = Get-Parts $channel $verify $tmp
      if ($parts.patcher.sha -ine (Read-State 'patcher')) {
        Expand-Part (Get-Part $parts 'patcher' $tmp 'patcher.tar.gz') (Join-Path $tmp 'p')
        if ((Invoke-Patcher (Join-Path $tmp 'p\tess-patcher.exe') @('-v')) -ne 0) { throw 'the new patcher does not run' }
        Set-Folder (Join-Path $tmp 'p') $PatcherDir
        Write-State 'patcher' $parts.patcher.sha
        $pending = 'patcher'; Write-State 'pending' $pending
        Write-Log 'patcher updated'
      }
      if ($parts.theme.sha -ine (Read-State 'theme')) {
        Expand-Part (Get-Part $parts 'theme' $tmp 'theme.tar.gz') (Join-Path $tmp 'theme')
        Set-Folder (Join-Path $tmp 'theme\Tess') $ThemeDir
        Write-State 'theme' $parts.theme.sha
        if (-not $pending) { $pending = 'theme'; Write-State 'pending' $pending }
        Write-Log 'theme downloaded'
      }
      if ($parts.script.sha -ine (Read-State 'script')) {
        $new = Get-Part $parts 'script' $tmp 'tess.ps1'
        $ErrorActionPreference = 'Continue'
        $global:LASTEXITCODE = -1
        & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $new selftest 2>&1 | Out-Null
        $ok = $LASTEXITCODE -eq 0
        $ErrorActionPreference = 'Stop'
        if (-not $ok) { throw 'the new script does not run' }
        Set-Script $new
        Write-State 'script' $parts.script.sha
        Write-Log 'script updated'
      }
      Write-State 'version' $parts.version
      Write-State "rev-$channel" $parts.rev
    } catch { Write-Log "download: $($_.Exception.Message)" }

    $stockOrMixed = Test-Path -LiteralPath (Join-Path $Apps 'xpui.spa')
    if (-not $stockOrMixed -and -not $pending) { return }
    if (Get-SpotifyProcess) { Write-Log 'waiting for Spotify to close'; return }
    if (-not (Test-PrefsCurrent)) { Write-Log 'waiting for the updated Spotify to be opened once'; return }
    # Spotify's own updater may still be writing.
    $newest = @(Join-Path $SpotifyDir 'Spotify.exe') + @(Get-ChildItem -LiteralPath $Apps -Filter '*.spa' | ForEach-Object { $_.FullName }) |
      ForEach-Object { (Get-Item -LiteralPath $_).LastWriteTimeUtc } | Sort-Object -Descending | Select-Object -First 1
    $settle = if ($Test) { 0 } else { 120 }
    if (([DateTime]::UtcNow - $newest).TotalSeconds -lt $settle) { Write-Log 'Spotify just changed; next time'; return }
    # One try per Spotify build and release, never a loop.
    $attempt = (Get-Stamp) + '|' + (Read-State 'patcher') + '|' + (Read-State 'theme')
    if ((Read-State 'failed') -eq $attempt) { return }
    try {
      Set-PatcherConfig
      if ($stockOrMixed) { Save-Original; Invoke-Apply @('backup', 'apply') }
      elseif ($pending -eq 'patcher') { Invoke-Apply @('restore', 'backup', 'apply') }
      else { Invoke-Apply @('apply') }
      Clear-State 'pending'; Clear-State 'failed'
      Write-Log "applied to Spotify $(Get-SpotifyVersion)"
    } catch { Write-State 'failed' $attempt; Write-Log $_.Exception.Message; throw }
  } finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}

function Uninstall-Tess {
  Write-Host ''; Write-Host 'Removing Tess Music'; Write-Host ''
  if ((Test-Admin) -and -not $Test) { throw 'Run this in an ordinary PowerShell window, not "as administrator". Nothing was changed.' }
  Repair-Folder $PatcherDir
  if (Test-Spotify) {
    $keep = 'Everything Tess needs to repair Spotify is still on this PC.'
    if (-not (Test-Path -LiteralPath $Patcher)) { throw "The part of Tess that changes Spotify is missing. Run the install line, then uninstall. $keep" }
    Restore-Interrupted $Patcher
    if (-not (Test-Stock)) {
      Close-Spotify | Out-Null
      if (-not (Restore-Stock)) { throw "Spotify could not be put back to normal (close it and try again; if Tess has no copy for this Spotify version, reinstall Spotify first). Tess was not removed. $keep" }
    }
  }
  Unregister-Updater
  Remove-Item -LiteralPath $Conf -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $TessHome -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $TessHome) { Say "Some of Tess's files are still in use; delete $TessHome after a restart." }
  Say 'Tess is removed and Spotify is back to normal. Your account, library and downloads were never touched.'
}

function Show-Status {
  Say "Release:  $(Read-State 'version') ($(Get-Channel))"
  if (-not (Test-Spotify)) { Say 'Spotify:  not installed' }
  elseif (Test-Applied) { Say "Spotify:  $(Get-SpotifyVersion), with Tess" }
  else { Say "Spotify:  $(Get-SpotifyVersion), without Tess (run: tess.cmd repair)" }
  if (Read-State 'pending') { Say 'Waiting:  a Tess update finishes the next time Spotify is closed' }
  $name = Get-TaskName
  if ($name) {
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { Say 'Updater:  scheduled' } else { Say 'Updater:  not scheduled (run: tess.cmd repair)' }
  }
}

# One Tess at a time. Windows frees the mutex itself if its owner dies.
function Invoke-Locked([int]$waitSeconds, [scriptblock]$body) {
  $suffix = ''
  if ($Test) { $suffix = '-' + [Math]::Abs($TessHome.ToLowerInvariant().GetHashCode()) }
  $mutex = New-Object Threading.Mutex $false, "Local\TessMusic$suffix"
  $held = $false
  try {
    try { $held = $mutex.WaitOne($waitSeconds * 1000) } catch [Threading.AbandonedMutexException] { $held = $true }
    if (-not $held) {
      if ($waitSeconds -eq 0) { return }
      throw 'Tess is already updating or repairing itself. Wait a few minutes, then run this again.'
    }
    & $body
  } finally {
    if ($held) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
  }
}

try {
  switch ($Action) {
    'install' { Invoke-Locked 300 { Install-Tess } }
    'repair' { Invoke-Locked 300 { Install-Tess } }
    'update' { Invoke-Locked 0 { Update-Tess } }
    'uninstall' { Invoke-Locked 300 { Uninstall-Tess } }
    'status' { Show-Status }
    default { Write-Host 'usage: tess.cmd status | update | repair | uninstall' }
  }
} catch {
  Write-Host ''; Write-Host "  x $($_.Exception.Message)" -ForegroundColor Red; Write-Host ''
  exit 1
}
exit 0
