# Tess Music install line for Windows:
#   irm https://raw.githubusercontent.com/Flame119052/tess-music/main/installer/install.ps1 | iex
# The signature checker is fetched from main and checked against the pin below; that checker verifies the channel's
# installer before it runs. A channel or mirror can change the installer but cannot make this PC run an unsigned one.
# Everything is inside one block: under `iex` an `exit` would close the person's window.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $pin = '5051f909c1169cc8f2caeb1a042226ef14ce4a0417d8fc7ed3de7b8f4f609b64'
  $repo = 'Flame119052/tess-music'
  $test = [bool]$env:TESS_TEST
  # >>> tess script guard (issue #107) >>>
  if ($PSCommandPath -and -not $test -and ($env:TESS_REAL_INSTALL -cne '1')) {
    $walk = Split-Path -Parent $PSCommandPath
    while ($walk -and $walk -ne $HOME) {
      if (Test-Path -LiteralPath (Join-Path $walk '.git')) { Write-Host 'Tess: not run. This copy is inside a git checkout. Use the published install line.'; return }
      $walk = Split-Path -Parent $walk
    }
  }
  # <<< tess script guard <<<
  $tmp = Join-Path $env:TEMP ('tess-install-' + [guid]::NewGuid())
  $modules = $env:PSModulePath
  try {
    # Windows PowerShell started from a program that PowerShell 7 started inherits 7's module folders and then cannot find
    # its own basic commands (Get-FileHash, the scheduled task ones). Give it its own folders back.
    if ($PSVersionTable.PSEdition -ne 'Core') {
      $env:PSModulePath = [Environment]::GetEnvironmentVariable('PSModulePath', 'Machine') + ';' + (Join-Path $PSHOME 'Modules')
    }
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $channel = if ($env:TESS_CHANNEL) { $env:TESS_CHANNEL } else { 'stable' }
    if ($channel -cnotin @('stable', 'beta', 'dev')) { throw "TESS_CHANNEL must be stable, beta or dev (got $channel)." }
    New-Item -ItemType Directory -Path $tmp | Out-Null
    function save($url, $out, $headers) {
      if ($test -and (Test-Path -LiteralPath $url)) { Copy-Item -LiteralPath $url $out -Force; return }
      $options = @{ Uri = $url; OutFile = $out; UseBasicParsing = $true; TimeoutSec = 300 }
      if ($headers) { $options.Headers = $headers }
      Invoke-WebRequest @options
    }
    $verify = Join-Path $tmp 'tess-verify.exe'
    $from = "https://raw.githubusercontent.com/$repo/main/installer/verify/$pin"
    if ($test -and $env:TESS_TEST_VERIFIER) { $from = $env:TESS_TEST_VERIFIER; $pin = $env:TESS_TEST_PIN }
    save $from $verify
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $verify).Hash -ine $pin) { throw 'The signature checker does not match its pinned checksum, so nothing was run.' }
    $installer = Join-Path $tmp 'tess.ps1'
    $sig = Join-Path $tmp 'tess.sig'
    # Both files from one place: GitHub's live API first, the raw address if that is down or rate limited.
    if ($test -and $env:TESS_DIST_BASE) {
      save (Join-Path $env:TESS_DIST_BASE "$channel\dist\tess-windows.ps1") $installer
      save (Join-Path $env:TESS_DIST_BASE "$channel\dist\tess-windows.sig") $sig
    } else {
      try {
        $api = @{ Accept = 'application/vnd.github.raw'; 'User-Agent' = 'tess' }
        save "https://api.github.com/repos/$repo/contents/dist/tess-windows.ps1?ref=$channel" $installer $api
        save "https://api.github.com/repos/$repo/contents/dist/tess-windows.sig?ref=$channel" $sig $api
      } catch {
        save "https://raw.githubusercontent.com/$repo/$channel/dist/tess-windows.ps1" $installer
        save "https://raw.githubusercontent.com/$repo/$channel/dist/tess-windows.sig" $sig
      }
    }
    $ErrorActionPreference = 'Continue'
    # A program Windows refuses to start must not inherit an earlier success.
    $global:LASTEXITCODE = -1
    # Windows PowerShell stops here, before any exit code, when the file cannot be started at all.
    try { & $verify $installer ([IO.File]::ReadAllText($sig)).Trim(); $ok = $LASTEXITCODE -eq 0 } catch { $ok = $false }
    $ErrorActionPreference = 'Stop'
    if (-not $ok) { throw 'The installer did not pass its signature check, so nothing was run.' }
    # The same key signs the Mac installer; this one must say it is the Windows one.
    if ((Get-Content -LiteralPath $installer -TotalCount 1) -cne '# tess-role: windows') { throw 'That is not the Windows installer, so nothing was run.' }
    $env:TESS_VERIFY = $verify
    $env:TESS_CHANNEL = $channel
    $global:LASTEXITCODE = -1
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installer install
    if ($LASTEXITCODE -ne 0) { Write-Host 'Tess was not installed.' }
  } catch {
    Write-Host "Tess was not installed: $($_.Exception.Message)" -ForegroundColor Red
  } finally {
    $env:PSModulePath = $modules
    Remove-Item Env:TESS_VERIFY -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}
