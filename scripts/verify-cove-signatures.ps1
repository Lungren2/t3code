# Executed after removing the private key, first on the installer and then
# against the installed files. Do not install our private root on the runner.
[CmdletBinding(DefaultParameterSetName='Installer')]
param(
  [Parameter(Mandatory,ParameterSetName='Installer')][string]$Installer,
  [Parameter(Mandatory,ParameterSetName='Installed')][string]$AppDirectory
)

$ErrorActionPreference = 'Stop'
$receipts = @{}
foreach ($line in Get-Content -LiteralPath $env:CODEX_DEV_SIGNING_LOG) {
  $row = ConvertFrom-Json -InputObject $line
  $receipts.Add($row.relative, $row)
}

function Confirm-Binary([string]$path, [string]$relative) {
  $row = $receipts[$relative]
  if (!$row -or $row.relative -cne $relative -or
      (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $row.sha256) {
    throw "Unaccounted or modified binary: $relative"
  }
  if ($row.action -ceq 'verify') {
    & $env:CODEX_DEV_SIGNTOOL verify /pa /all /q $path
    if ($LASTEXITCODE) { throw "Invalid vendor signature: $relative" }
  } elseif ($row.action -ceq 'sign') {
    $sig = Get-AuthenticodeSignature -LiteralPath $path
    # The exact hash from successful SignTool signing must match above.
    # The disposable VM need not trust the pinned, self-signed publisher.
    if (!$sig.SignerCertificate -or $sig.SignerCertificate.GetCertHashString('SHA256') -cne $env:EXPECTED_SHA256 -or
        !$sig.TimeStamperCertificate -or $sig.Status -notin 'Valid','NotTrusted','UnknownError') {
      throw "Wrong Cove signer, timestamp or signature: $relative"
    }
  } else {
    throw "Unknown signing action for $relative"
  }
  $receipts.Remove($relative)
}

$setup = "Cove-$env:T3CODE_DESKTOP_VERSION-x64.exe"
if ($PSCmdlet.ParameterSetName -eq 'Installer') {
  if ($receipts[$setup].action -cne 'sign') { throw 'Missing installer signature' }
  Confirm-Binary $Installer $setup
  return
}

$receipts.Remove($setup)
foreach ($name in 'Cove.exe','Uninstall Cove.exe','resources/codex/latest/codex.exe') {
  if ($receipts[$name].action -cne 'sign') { throw "Missing required Cove binary: $name" }
}
$files = Get-ChildItem -LiteralPath $AppDirectory -Recurse -Force -File |
  Where-Object Extension -in '.exe','.dll','.node'
foreach ($file in $files) {
  $relative = [IO.Path]::GetRelativePath($AppDirectory, $file.FullName).Replace('\','/')
  Confirm-Binary $file.FullName $relative
}
if ($receipts.Count) { throw "Missing installed files: $($receipts.Keys -join ', ')" }
Write-Host "Verified signatures and signing-time digests for $($files.Count) installed binaries."
