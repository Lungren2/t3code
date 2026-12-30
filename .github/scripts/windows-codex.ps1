# The runtime is independently reusable. Only a verified run on this same branch can
# supply an older build. Upload IDs, not "latest" names, cross the signing boundary.
$CodexFiles = @('codex.exe', 'codex-code-mode-host.exe', 'codex-command-runner.exe', 'codex-windows-sandbox-setup.exe')

function Get-CodexBuildKey([string] $Ref = 'HEAD') {
    # The subtree includes Cargo.lock, the toolchain and V8 pins. The workflow owns
    # the runner image, target, build flags, helper list and test selection.
    $ids = @(git rev-parse "$($Ref):runtime/codex" "$($Ref):.github/workflows/windows-codex.yml" "$($Ref):.github/scripts/windows-codex.ps1")
    if ($LASTEXITCODE -or $ids.Count -ne 3 -or ($ids -cnotmatch '^[0-9a-f]{40}$')) {
        throw "Missing Codex build inputs at $Ref"
    }
    return 'codex-win-x64-dev-small-' + ($ids -join '-')
}

function Get-ActionJson([string] $Endpoint) {
    $raw = gh api "repos/$env:GITHUB_REPOSITORY/actions/$Endpoint"
    if ($LASTEXITCODE) { throw "Cannot read $Endpoint" }
    $raw | ConvertFrom-Json
}

function Test-CodexProducer($Artifact, [string] $Key, [switch] $AllowCurrent) {
    $origin = $Artifact.workflow_run
    if ($Artifact.expired -or $Artifact.name -cne $Key -or $Artifact.digest -cnotmatch '^sha256:[a-f0-9]{64}$' -or
        !$origin -or $origin.head_sha -cnotmatch '^[a-f0-9]{40}$' -or
        $origin.repository_id -ne $env:GITHUB_REPOSITORY_ID -or $origin.head_repository_id -ne $env:GITHUB_REPOSITORY_ID -or
        $origin.head_branch -cne $env:GITHUB_REF_NAME) { return $false }
    if ($origin.id -eq $env:GITHUB_RUN_ID) {
        return $AllowCurrent.IsPresent -and $origin.head_sha -ceq $env:GITHUB_SHA
    }
    $run = Get-ActionJson "runs/$($origin.id)"
    return $run.conclusion -ceq 'success' -and $run.head_sha -ceq $origin.head_sha -and
        $run.event -cin @('push', 'workflow_dispatch') -and
        $run.path -cin @('.github/workflows/fork-windows-desktop.yml', '.github/workflows/private-windows-signing.yml')
}

function Find-CodexRuntime {
    $key = Get-CodexBuildKey
    Write-Host "Runtime key: $key"
    $list = Get-ActionJson "artifacts?name=$key&per_page=100"
    foreach ($artifact in $list.artifacts) {
        if (!(Test-CodexProducer $artifact $key)) { continue }
        # Do not trust a producer's choice of archive name as proof of its source.
        $commit = $artifact.workflow_run.head_sha
        git fetch --quiet --no-tags --filter=blob:none --depth=1 origin $commit
        if ($LASTEXITCODE -or (Get-CodexBuildKey $commit) -cne $key) { throw 'Producer input mismatch' }
        Write-Host "Reusing verified runtime $($artifact.id) from $commit"
        return $artifact.id
    }
    Write-Host 'No verified runtime for these inputs. Building and testing Codex.'
}

function Save-CodexRuntime([string] $Source) {
    $key = Get-CodexBuildKey
    $dest = (New-Item -ItemType Directory "$env:RUNNER_TEMP/runtime").FullName
    $hashes = @{}
    foreach ($name in $CodexFiles) {
        $hashes[$name] = (Get-FileHash -LiteralPath "$Source/$name").Hash
        Copy-Item -LiteralPath "$Source/$name" -Destination $dest
    }
    @{ key=$key; producer=$env:GITHUB_SHA; files=$hashes } | ConvertTo-Json |
        Set-Content -LiteralPath "$dest/provenance.json" -Encoding utf8
    "key=$key" >> $env:GITHUB_OUTPUT
}

function Install-CodexRuntime([string] $ArtifactId, [string] $ExpectedDigest) {
    if ($ArtifactId -cnotmatch '^[1-9][0-9]*$') { throw 'Missing runtime artifact ID' }
    $key = Get-CodexBuildKey
    $info = Get-ActionJson "artifacts/$ArtifactId"
    if ($info.id -ne $ArtifactId -or !(Test-CodexProducer $info $key -AllowCurrent)) {
        throw 'Unverified Codex runtime producer'
    }
    if ($ExpectedDigest -and $info.digest -cne $ExpectedDigest) { throw 'Runtime differs from preflight' }

    $zip = "$env:RUNNER_TEMP/codex-runtime.zip"
    gh api "repos/$env:GITHUB_REPOSITORY/actions/artifacts/$ArtifactId/zip" > $zip
    if ($LASTEXITCODE -or "sha256:$((Get-FileHash -LiteralPath $zip).Hash)" -ne $info.digest) {
        throw 'Wrong Codex archive digest'
    }
    $archive = [IO.Compression.ZipFile]::OpenRead($zip)
    try {
        if ((Compare-Object ($CodexFiles + 'provenance.json') $archive.Entries.FullName -CaseSensitive) -or
            ($archive.Entries | Where-Object { !$_.Length })) { throw 'Unexpected Codex archive contents' }
    } finally { $archive.Dispose() }

    $src = "$env:RUNNER_TEMP/runtime-input"
    Expand-Archive -LiteralPath $zip -DestinationPath $src
    $manifest = Get-Content "$src/provenance.json" -Raw | ConvertFrom-Json -AsHashTable
    if ($manifest.key -cne $key -or $manifest.producer -cne $info.workflow_run.head_sha) {
        throw 'Runtime manifest does not match the build'
    }
    $root = "$env:RUNNER_TEMP/desktop-codex"
    $dest = (New-Item -ItemType Directory "$root/latest" -Force).FullName
    foreach ($name in $CodexFiles) {
        if ((Get-FileHash -LiteralPath "$src/$name").Hash -cne $manifest.files[$name]) {
            throw "Runtime checksum mismatch: $name"
        }
        Copy-Item -LiteralPath "$src/$name" -Destination $dest
    }
    Set-Content -LiteralPath "$dest/revision.txt" -Value $manifest.producer -Encoding ascii
    "CODEX_DEV_RUNTIME_DIR=$root" >> $env:GITHUB_ENV
    "CODEX_RUNTIME_PRODUCER=$($manifest.producer)" >> $env:GITHUB_ENV
    "digest=$($info.digest)" >> $env:GITHUB_OUTPUT
    Write-Host "Verified $ArtifactId $($info.digest) from $($manifest.producer) for $key"
}

function Initialize-CodexTests {
    # Windows runners do not reliably have unzip for install-action's just archive.
    $archive = Join-Path $env:RUNNER_TEMP 'just.zip'
    $bin = Join-Path $env:RUNNER_TEMP 'just-bin'
    Invoke-WebRequest 'https://github.com/casey/just/releases/download/1.51.0/just-1.51.0-x86_64-pc-windows-msvc.zip' -OutFile $archive
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne '09d1138b6845e73f04bff5e26be3f57663bddca25e36fe6241d28a5aa310b64e') {
      throw 'Unexpected just archive checksum'
    }
    Expand-Archive -LiteralPath $archive -DestinationPath $bin
    & (Join-Path $bin 'just.exe') --version
    $env:Path = "$bin;$env:Path"

    # This case carries over 2 MiB of tool metadata through three compaction attempts.
    # It took 73s alone in dev-small. Reserve the worker and bound only that case.
    @'
[[profile.local.overrides]]
filter = 'package(=codex-core) & test(=compact::tests::local_compaction_retries_preserve_instructions_and_tool_metadata::metadata_enabled)'
threads-required = "num-test-threads"
slow-timeout = { period = "1m", terminate-after = 2 }
'@ | Set-Content -LiteralPath "$env:RUNNER_TEMP/cove-nextest.toml" -Encoding utf8

    # Elevated runners can default new SQLite journals to BUILTIN\Administrators.
    # Use the running user as creator-owner, just like a normal desktop. Keep all ACL checks.
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent([Security.Principal.TokenAccessLevels]'Query, AdjustDefault')
    if (!$identity.Owner.Equals($identity.User)) {
      Write-Host "Using the runner user rather than its group as default object owner"
      Add-Type -TypeDefinition @'
    using System;
    using System.Runtime.InteropServices;
    using System.Security.Principal;
    public static class FixtureOwner {
        [DllImport("advapi32.dll", SetLastError=true)]
        private static extern bool SetTokenInformation(IntPtr token, int kind, ref IntPtr owner, int size);
        public static void UseCurrentUser(WindowsIdentity identity) {
            var sid = new byte[identity.User.BinaryLength];
            identity.User.GetBinaryForm(sid, 0);
            var pin = GCHandle.Alloc(sid, GCHandleType.Pinned);
            try {
                var owner = pin.AddrOfPinnedObject();
                if (!SetTokenInformation(identity.Token, 4 /* TokenOwner */, ref owner, IntPtr.Size))
                    throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            } finally { pin.Free(); }
        }
    }
'@
      [FixtureOwner]::UseCurrentUser($identity)
    }
    $identity.Dispose()
    # Elevated sandbox fixtures need an inheriting directory outside the runner user profile.
    $env:TEMP = $env:TMP = (New-Item -ItemType Directory (Join-Path $env:RUNNER_TEMP "sandbox-fixtures")).FullName
}
