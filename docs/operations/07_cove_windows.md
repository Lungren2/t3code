# Cove on Windows

Use these workflows in **Lungren2/t3code**, not the upstream T3 release runbook. Windows x64 is a paired build: Cove is packaged with the runtime verified for the checked-out source. The historical standalone Codex releases and runtime-input drafts are not inputs.

## Build and inspect

- **Fork Windows desktop** runs on pushes to `main`, `integration/**` and `sync/**`. It checks Cove, builds an unsigned unpacked desktop, checks the embedded binaries and exercises app-server and isolated text generation against a loopback response. Push builds do not upload the desktop or enable the updater.
- A T3 sync runs both comparisons on the integration branch. Linux checks the full change from the pre-sync Cove parent, including shell, systemd and symlink fixtures. Windows checks the downstream changes from the T3 parent, exercises native-only paths and runs the usual Cove and runtime checks. Main uses those same comparisons when the push contains a T3 merge; ordinary pushes compare against the previous commit on the branch. A Codex subtree merge is never the T3 comparison base.
- Dispatch the same workflow with **signing_preflight** enabled for the committed version with no key and no desktop upload. Leave it off only to request a downloadable unsigned preview. A preview is a public Actions artifact for seven days, not an installer or an update.
- The job summary records both commits: the Cove revision and the producer of the runtime. The latter also appears in `resources/codex/latest/revision.txt`. They can differ on a cache hit. Do not use the CLI version as proof of a match.

The reusable **Windows Codex runtime** workflow builds the four binaries alongside the test helpers. On a miss it checks the config schema and runs the core, protocol, features, models, rollout and skills tests in four Windows partitions. The cache key includes the entire Codex tree, the Windows build workflow and its PowerShell helper. Keep all build inputs under those paths or extend the key first.

A successful same-branch run with those exact inputs can supply its immutable artifact across any number of intervening Cove commits. A new branch or changed input, an expired artifact, or no successful producer means a fresh build. A producer mismatch, failed download or digest mismatch stops packaging. Investigate it rather than substituting another ZIP. Runtimes are retained for 60 days; they are not a permanent release archive.

## Request a private draft

1. Commit the next stable `X.Y.Z` in `.github/codex-dev-draft.version`. Verify and promote that change. A push, including a large upstream merge, cannot request signing.
2. When authorized, the repository owner dispatches **Codex Dev - private Windows signing** on `main`, entering that exact version. It repeats the unsigned pipeline on the selected commit. A version with an existing release tag is refused before the approval step. The version, runtime artifact ID and archive SHA-256 must match.
3. Review the full commit and preflight results before approving the protected `codex-dev-windows-signing` environment. Reject the request if the source or artifact is wrong. The signing job downloads the same verified input before loading the key. The installer and upgrade checks still run before it creates an unpublished draft.

A draft is not permission to publish. Verify on an approved device before any separately authorized publication. Never reuse a published version for different bits, or point a preview at the stable updater.
