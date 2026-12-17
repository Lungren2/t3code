if (
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Runs before the Effect runtime.
  process.platform === "win32" &&
  process.versions.electron &&
  require("electron").app.isPackaged
) {
  const path = require("node:path");
  const profile = process.env.T3CODE_HOME ?? "D:/dev/codex-dev/t3-profile";
  process.env.T3CODE_HOME = profile;
  // Only the separately signed installer opts into OTA. Keep portable builds offline,
  // and never override a caller's explicit disable flag.
  const metadata = require(path.join(require("electron").app.getAppPath(), "package.json"));
  if (metadata.name !== "codex-dev-desktop") process.env.T3CODE_DISABLE_AUTO_UPDATE = "true";
  process.env.T3CODE_DESKTOP_APP_USER_MODEL_ID = "local.codexdev.desktop";
  process.env.CODEX_HOME ??= path.join(require("node:os").homedir(), ".codex-dev");
}

require("./compileCache.cjs");
require("./main.cjs");
