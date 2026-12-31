/// The current Codex CLI version as embedded at compile time.
#[cfg(not(test))]
pub const CODEX_CLI_VERSION: &str = env!("CARGO_PKG_VERSION");

// Upstream's TUI fixtures model a source build. The version affects wrapping and
// daemon notices before the snapshot is taken, so replacing the rendered text is too late.
#[cfg(test)]
pub const CODEX_CLI_VERSION: &str = "0.0.0";
