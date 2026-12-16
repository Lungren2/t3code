import type {
  GroupCoordination,
  ModelSelection,
  OrchestrationV2ThreadShell,
  ServerProvider,
  ServerProviderUsageLimits,
  UsageWorkSchedule,
} from "@t3tools/contracts";
import { exhaustedUsageWindow, hubRoutes, instanceHubs, paceOf } from "@t3tools/shared/usageLimits";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageLimitSources from "../usage/UsageLimitSources.ts";

const day = 86_400_000;
const deferred = (reason: string) => ({ allowed: false, reason }) as const;

function exceedsPace(
  provider: ServerProvider,
  limits: ServerProviderUsageLimits,
  model: string,
  now: number,
  schedule: UsageWorkSchedule,
) {
  // Treat an ahead-of-pace window as spent for discretionary work only. Reuse the
  // provider's actual pool selection (e.g. Codex plan windows vs. extra credits).
  const windows = limits.windows.map((window) =>
    paceOf(window, now, schedule) === "ahead" ? { ...window, usedPercent: 100 } : window,
  );
  return exhaustedUsageWindow({ ...provider, usageLimits: { ...limits, windows } }, now, model);
}

const overBudget = Effect.fn("GroupActivationBudget.overBudget")(function* (
  selection: ModelSelection,
  now: number,
  schedule: UsageWorkSchedule,
) {
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const sources = yield* UsageLimitSources.UsageLimitSources;
  const { instanceId, model } = selection;
  const provider = (yield* registry.getProviders).find((entry) => entry.instanceId === instanceId);
  const snapshots = yield* sources.current;
  for (const source of snapshots) {
    if (source.kind !== "http") continue;
    for (const account of source.quotaAccounts ?? []) {
      if (account.providerInstanceId !== instanceId) continue;
      if (
        account.windows.some(
          (window) =>
            (!window.resetsAt || Date.parse(window.resetsAt) > now) &&
            (window.usedPercent >= 100 || paceOf(window, now, schedule) === "ahead"),
        )
      )
        return true;
    }
  }
  if (!provider) return false;
  if (provider.usageLimits && exceedsPace(provider, provider.usageLimits, model, now, schedule))
    return true;
  const hubs = instanceHubs(provider, snapshots);
  const routes = hubRoutes(hubs, provider.driver, model);
  // The proxy, not T3, picks a serving account. Don't gamble on a different route.
  return hubs.some((hub) =>
    hub.accounts.some(
      (account) =>
        routes(account) &&
        exceedsPace(
          { ...provider, driver: account.driver },
          account.usageLimits,
          model,
          now,
          schedule,
        ),
    ),
  );
});

export const reserveGroupActivation = Effect.fn("GroupActivationBudget.reserve")(function* (
  sql: SqlClient.SqlClient,
  groupId: string,
  config: GroupCoordination,
  key: string,
  target: Pick<OrchestrationV2ThreadShell, "modelSelection" | "usageLimitResetAt"> | null,
  planningModel?: ModelSelection,
) {
  if (config.mode === "passive" || config.paused)
    return deferred("Group coordination is disabled or paused.");
  const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings;
  if (!settings.threadGroupsEnabled) return deferred("Thread groups are disabled.");
  const now = yield* Clock.currentTimeMillis;
  if (target?.usageLimitResetAt && Date.parse(target.usageLimitResetAt) > now)
    return deferred("Waiting for the provider usage limit to reset.");
  const selection =
    target?.modelSelection ?? planningModel ?? settings.textGenerationModelSelection;
  if (yield* overBudget(selection, now, settings.usageWorkSchedule))
    return deferred("Provider usage is ahead of pace or at its limit.");

  // One conditional write: two planners racing for the final slot cannot both spend it.
  const [reserved] =
    yield* sql`INSERT INTO group_activation_budget(group_id,activation_key,reserved_at)
    SELECT ${groupId},${key},${now}
    WHERE (SELECT COUNT(*) FROM group_activation_budget
      WHERE group_id=${groupId} AND reserved_at>${now - day}) < ${config.dailyLimit}
    ON CONFLICT(group_id,activation_key) DO NOTHING RETURNING 1`;
  if (reserved) return { allowed: true } as const;
  const [prior] = yield* sql`SELECT 1 FROM group_activation_budget
    WHERE group_id=${groupId} AND activation_key=${key}`;
  return prior
    ? deferred("This activation has already been reserved.")
    : deferred("Group activation limit reached for the last 24 hours.");
});
