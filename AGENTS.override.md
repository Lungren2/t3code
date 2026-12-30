# Cove workspace

This is a routing page, not a replacement for the project rules. Codex loads this file in preference to the adjacent AGENTS.md so the two workspaces' guides do not truncate each other.

- **Cove, shared code, or work across both:** read the root [AGENTS.md](AGENTS.md) in full before working. Its instructions, required area guides, surface parity, testing, evals and documentation rules apply. For the Windows build and upstreams, read [the fork runbook](docs/operations/06_cove.md).
- **Codex:** follow [runtime/codex/AGENTS.md](runtime/codex/AGENTS.md) in full, including any more specific guides. Resolve paths in Codex instructions and existing plans (including `codex-rs/` and `sdk/`) relative to `runtime/codex/`. Run Cargo and Just there, not at the Cove root.
- **One Git repository:** keep changes in the same checkout. Do not submit this checkout to the standalone Codex repository or its historical verification branches. Use [Cove's Windows workflows](docs/operations/07_cove_windows.md). Before an authorized push, run `vp run check:changed` from the root; that does not replace scoped Codex checks. No PR without an explicit request.

## Shared safeguards

- Preserve unrelated work. Never write to or clean up the live install, `~/.t3/userdata`, accounts or sessions. Use separate homes and copied test data. Never set `VITE_HTTP_URL` or `VITE_WS_URL` for dev.
- Never kill by pattern, name, path or worktree. Only stop a PID you captured at spawn, or the owner of your own port after verifying its working directory.
- Bound time, memory and replay counts. Use hosted CI for heavy builds. Follow the root guide's resource limits, process lifecycle and worktree rules.
- Never change signing, release or updater state without explicit authorization. If a rule conflicts with the task, raise it before proceeding.
