// oxlint-disable-next-line t3code/no-global-process-runtime -- Select the packaged Windows profile before the Effect runtime starts.
if (process.platform === "win32" && process.versions.electron && require("electron").app.isPackaged) {
  const path = require("node:path");
  const profile = process.env.T3CODE_HOME ?? "D:/dev/codex-dev/t3-profile";
  process.env.T3CODE_HOME = profile;
  process.env.T3CODE_DISABLE_AUTO_UPDATE = "true";
  process.env.T3CODE_DESKTOP_APP_USER_MODEL_ID = "local.codexdev.desktop";
  process.env.CODEX_HOME ??= path.join(require("node:os").homedir(), ".codex-dev");
}

require("./compileCache.cjs");
require("./main.cjs");
