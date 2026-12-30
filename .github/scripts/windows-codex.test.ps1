$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/windows-codex.ps1"

# Do not use network access or credentials in this test.
$env:GITHUB_REPOSITORY_ID = '42'
$env:GITHUB_RUN_ID = '100'
$env:GITHUB_SHA = 'a' * 40
$env:GITHUB_REF_NAME = 'main'
$key = 'codex-win-x64-dev-small-fixture'
$origin = @{ id=99; head_branch='main'; head_sha=('b' * 40); repository_id=42; head_repository_id=42 }
$artifact = @{ id=77; name=$key; expired=$false; digest=('sha256:' + ('c' * 64)); workflow_run=$origin }
$run = @{ event='push'; path='.github/workflows/fork-windows-desktop.yml'; head_sha=$origin.head_sha; conclusion='success' }
function Get-ActionJson([string] $Endpoint) {
    if ($Endpoint -eq 'runs/99') { return $run }
    throw "Unexpected lookup: $Endpoint"
}

if (!(Test-CodexProducer $artifact $key)) { throw 'A previous verified runtime was rejected' }
if (Test-CodexProducer $artifact 'different-key') { throw 'Wrong source or recipe accepted' }
foreach ($case in @(
    @{ object=$artifact; name='expired'; value=$true },
    @{ object=$artifact; name='digest'; value=$null },
    @{ object=$origin; name='head_branch'; value='integration/other' },
    @{ object=$origin; name='head_repository_id'; value=7 },
    @{ object=$origin; name='head_sha'; value=('e' * 40) },
    @{ object=$run; name='event'; value='pull_request' },
    @{ object=$run; name='path'; value='.github/workflows/other.yml' },
    @{ object=$run; name='conclusion'; value='failure' }
)) {
    $old = $case.object[$case.name]
    $case.object[$case.name] = $case.value
    if (Test-CodexProducer $artifact $key) { throw "Accepted invalid $($case.name)" }
    $case.object[$case.name] = $old
}
$origin.id = 100
if (Test-CodexProducer $artifact $key -AllowCurrent) { throw 'Wrong current commit accepted' }
$origin.head_sha = $env:GITHUB_SHA
if (Test-CodexProducer $artifact $key) { throw 'An incomplete run was treated as a cache hit' }
if (!(Test-CodexProducer $artifact $key -AllowCurrent)) { throw 'Current job output rejected' }
