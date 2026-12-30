# Working on Cove

Cove and its Windows Codex runtime have one source of truth: `Lungren2/t3code`. The Cove application stays at the root. The tracked files under `runtime/codex/` retain the history of the standalone fork. There is no submodule to initialize and no second repository to push. A change to both belongs in one commit and reverts as one change.

## Two workspaces, one commit

- Use `vp` at the root for Cove. The root test runner, formatter, linter and changed-file checks exclude the imported workspace. They do not validate Rust.
- In `runtime/codex/codex-rs`, use the pinned Rust toolchain and Codex's `just` commands. On Windows use **Windows Codex runtime** in Actions to run one Cargo package, optionally a single integration test binary. This does not create a distributable runtime. Use [Windows CI](07_cove_windows.md) for the full Windows gates.
- The optional Codex TypeScript SDK has its own lockfile. From `runtime/codex`, run `pnpm install --filter @openai/codex-sdk --frozen-lockfile --ignore-scripts` and `pnpm --dir sdk/typescript run build` if you need those samples.
- Git's root is **Cove**, even from a Codex subdirectory. Resolve Codex tooling inputs from `runtime/codex`, not the result of `git rev-parse --show-toplevel` alone. Check staged paths at the root. Do not use the historical standalone push or release instructions embedded in the import.

## Project instructions

Codex reads one guide per directory and shares a single byte budget across the path. The short root `AGENTS.override.md` routes application work to the complete `AGENTS.md` and leaves room for the imported guide and its more specific descendants. Keep both full guides intact. To check what actually reaches a runtime agent, run `codex debug prompt-input` from the affected directory with an isolated home; do not publish the entire prompt.

## Updating either upstream

Use full history for integration. In a shallow checkout, deepen it until both merge bases are available. Keep the remotes separate: `origin` is Lungren2/t3code, `upstream` is pingdotgg/t3code, and `openai` is openai/codex. Add only missing remotes. Avoid fetching Codex tags into Cove's release namespace.

```sh
git remote add --no-tags -t main openai https://github.com/openai/codex.git
git fetch --no-tags openai
git fetch --no-tags upstream main
vp run upstream:check --details
```

The report reads local refs only. It compares each fork to its own base, so the Codex import is not counted as thousands of Cove patches. Overlap is not a conflict count. Without `openai/main` only the T3 comparison is available.

Work in an isolated integration worktree off the current Cove tip. Inspect and merge one upstream at a time:

```sh
# From the root of the integration worktree. Run only the update you intend.
git merge --no-ff upstream/main
git subtree merge --prefix=runtime/codex openai/main
```

**Never alternate squashed fork imports with squashed OpenAI snapshots.** That can remove the downstream delta without a conflict. Do not merge OpenAI at the root. Review the result against both parents: an OpenAI-only update should not edit files outside the prefix. For a T3 update, preserve existing migration identities and check the migration report. Keep the runtime tree unchanged unless a paired change is intentional.

Run focused checks, then `vp run check:changed` before an explicit push to a reviewed `sync/` or `integration/` branch on Lungren2. Wait for the whole Windows workflow, including the runtime tests, not just the upload. Promote a verified descendant without rewriting history. If a change fails after promotion, revert the bad change, not both upstream histories.
