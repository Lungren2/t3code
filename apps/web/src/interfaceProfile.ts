// Grok Build uses the cursor driver. Old environments can also report grok.
const hiddenDrivers = new Set([
  "claudeAgent",
  "antigravity",
  "pi",
  "opencode",
  "cursor",
  "grok",
  "muse",
]);

const hiddenRegistryAgents = new Set([
  "antigravity-acp",
  "claude-acp",
  "grok-build",
  "muse-code",
  "opencode",
  "opencode-v2",
  "pi-acp",
]);

export const isVisibleRegistryAgent = (id: string) => !hiddenRegistryAgents.has(id);

export function isVisibleDriver(driver: string, config?: unknown) {
  if (driver !== "acpRegistry") return !hiddenDrivers.has(driver);
  if (!config || typeof config !== "object" || ("source" in config && config.source === "local"))
    return true;
  return (
    !("agentId" in config && typeof config.agentId === "string") ||
    isVisibleRegistryAgent(config.agentId)
  );
}

export const interfaceProfile = {
  connect: false,
  tailscale: false,
  telemetry: false,
};
