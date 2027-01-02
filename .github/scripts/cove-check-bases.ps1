# Check the same upstream import across retries even if the latest push only changes one file.
$ErrorActionPreference = 'Stop'
$sync = $env:GITHUB_REF_NAME -like 'sync/*'
$before = $env:BEFORE
if ($before -notmatch '^[a-f0-9]{40}$' -or $before -eq ('0' * 40)) { $before = $null }

# Main only needs the merges in this push. A Codex subtree parent isn't T3,
# and a merge from another Cove branch contains the runtime itself.
if ($sync -or ($before -and $env:GITHUB_REF_NAME -eq 'main')) {
    $range = if ($sync) { 'HEAD' } else { "$before..HEAD" }
    $merges = git rev-list --first-parent --merges $range
    if ($LASTEXITCODE) { throw "Cannot inspect $range" }
    foreach ($merge in $merges) {
        $paths = git ls-tree --name-only "$merge^2" -- apps/server/package.json runtime/codex
        if ($LASTEXITCODE) { throw "Cannot inspect merge $merge" }
        if ('apps/server/package.json' -notin $paths -or 'runtime/codex' -in $paths) { continue }
        $windows = git rev-parse "$merge^2"
        if ($LASTEXITCODE) { throw 'Missing T3 parent' }
        $posix = if ($sync) { git rev-parse "$merge^1" } else { $before }
        if ($LASTEXITCODE -or !$posix) { throw 'Missing pre-sync Cove parent' }
        "windows=$windows" >> $env:GITHUB_OUTPUT
        "posix=$posix" >> $env:GITHUB_OUTPUT
        return
    }
}

if (!$before -and $env:GITHUB_REF_NAME -ne 'main') {
    git fetch --no-tags --filter=blob:none origin main
    if ($LASTEXITCODE) { throw 'Cannot fetch the main comparison base' }
    $before = git merge-base HEAD FETCH_HEAD
    if ($LASTEXITCODE) { throw 'Missing merge base with main' }
}
if (!$before) { $before = git rev-parse HEAD^1 }
if ($LASTEXITCODE -or !$before) { throw 'Missing Cove comparison base' }
"windows=$before" >> $env:GITHUB_OUTPUT
