import type { ServerProvider, UsageLimitSourceSnapshot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as UsageLimitSources from "../usage/UsageLimitSources.ts";

export const layerBudgetSnapshots = (
  providers: readonly ServerProvider[] = [],
  sources: readonly UsageLimitSourceSnapshot[] = [],
) =>
  Layer.merge(
    Layer.effect(
      ProviderRegistry.ProviderRegistry,
      Effect.map(ProviderRegistry.ProviderRegistry, (registry) => ({
        ...registry,
        getProviders: Effect.succeed(providers),
        refreshUsageLimits: () => Effect.die("Budget checks must not refresh providers."),
      })),
    ).pipe(Layer.provide(ProviderRegistry.layerEmpty)),
    Layer.succeed(UsageLimitSources.UsageLimitSources, {
      current: Effect.succeed(sources),
      streamChanges: Stream.empty,
      refresh: Effect.die("Budget checks must not refresh hubs."),
      consumeResetCredit: () => Effect.die("Budget checks must not spend reset credits."),
    }),
  );
