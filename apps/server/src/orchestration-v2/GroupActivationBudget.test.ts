import { expect, it } from "@effect/vitest";
import {
  DEFAULT_GROUP_COORDINATION,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type UsageLimitSourceSnapshot,
  UsageLimitSourceId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import migration from "../persistence/Migrations/143_GroupActivationBudget.ts";
import * as ServerSettings from "../serverSettings.ts";
import { layerBudgetSnapshots } from "./GroupActivationBudget.testkit.ts";
import { reserveGroupActivation } from "./GroupActivationBudget.ts";

const config = { ...DEFAULT_GROUP_COORDINATION, mode: "assisted", dailyLimit: 2 } as const;
const modelSelection = { instanceId: ProviderInstanceId.make("direct"), model: "test" };
const layer = (providers: ServerProvider[] = [], sources: UsageLimitSourceSnapshot[] = []) =>
  Layer.mergeAll(
    NodeSqliteClient.layer({ filename: ":memory:" }),
    ServerSettings.layerTest({
      threadGroupsEnabled: true,
      textGenerationModelSelection: modelSelection,
    }),
    layerBudgetSnapshots(providers, sources),
  );

it.effect(
  "shares one rolling budget across planning and execution and cannot replay a spent key",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* migration;
      for (const disabled of [DEFAULT_GROUP_COORDINATION, { ...config, paused: true }]) {
        expect((yield* reserveGroupActivation(sql, "alpha", disabled, "plan", null)).allowed).toBe(
          false,
        );
      }
      const plan = reserveGroupActivation(sql, "alpha", config, "plan", null);
      const settings = yield* ServerSettings.ServerSettingsService;
      yield* settings.updateSettings({ threadGroupsEnabled: false });
      expect((yield* plan).allowed).toBe(false);
      yield* settings.updateSettings({ threadGroupsEnabled: true });
      expect((yield* plan).allowed).toBe(true);
      expect((yield* plan).allowed).toBe(false);
      yield* TestClock.adjust("2 hours");
      const race = yield* Effect.forEach(
        ["a", "b"],
        (key) => reserveGroupActivation(sql, "alpha", config, key, { modelSelection }),
        { concurrency: 2 },
      );
      expect(race.filter((entry) => entry.allowed)).toHaveLength(1);
      expect((yield* reserveGroupActivation(sql, "beta", config, "plan", null)).allowed).toBe(true);
      const retry = reserveGroupActivation(sql, "alpha", config, "retry", null);
      yield* TestClock.adjust("21 hours");
      expect((yield* retry).allowed).toBe(false);
      yield* TestClock.adjust("1 hour");
      expect((yield* plan).allowed).toBe(false);
      expect((yield* retry).allowed).toBe(true);
      expect((yield* reserveGroupActivation(sql, "alpha", config, "third", null)).allowed).toBe(
        false,
      );
    }).pipe(Effect.provide(layer())),
);

it.effect(
  "uses cached pace for the chosen model and workspace, leaving blocked keys unspent",
  () => {
    // 08:00 on Wednesday: 10% of the 07:00–17:00 workday, but 33% of the calendar day.
    const now = DateTime.makeZonedUnsafe("2026-12-16T08:00:00Z", {
      timeZone: DateTime.zoneMakeLocal(),
      adjustForTimeZone: true,
    });
    const reset = DateTime.add(now, { hours: 16 });
    const checkedAt = DateTime.formatIso(now);
    const resetsAt = DateTime.formatIso(reset);
    const driver = ProviderDriverKind.make("codex");
    const proxy = { instanceId: ProviderInstanceId.make("proxy"), model: "test" };
    const origin = "http://127.0.0.1:8317";
    const usageLimits = {
      checkedAt,
      windows: [
        {
          id: "primary",
          label: "Plan",
          kind: "session" as const,
          usedPercent: 25,
          resetsAt,
          windowDurationMins: 1440,
        },
      ],
    };
    const provider: ServerProvider = {
      instanceId: modelSelection.instanceId,
      driver,
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt,
      models: [],
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt,
        windows: [
          {
            id: "secondary",
            label: "Weekly",
            kind: "weekly",
            usedPercent: 100,
            resetsAt,
            modelIds: ["limited"],
          },
        ],
      },
    };
    const hub: UsageLimitSourceSnapshot = {
      id: UsageLimitSourceId.make("local"),
      kind: "cliproxy",
      label: "Local",
      origin,
      checkedAt,
      accounts: [
        { id: "work", driver, models: ["test"], usageLimits },
        { id: "other", driver, models: ["other"], usageLimits: { checkedAt, windows: [] } },
      ],
    };
    return Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* migration;
      yield* TestClock.setTime(DateTime.toEpochMillis(now));
      const plan = reserveGroupActivation(sql, "alpha", config, "plan", null, proxy);
      expect((yield* plan).allowed).toBe(false);
      const start = reserveGroupActivation(sql, "alpha", config, "start", {
        modelSelection: proxy,
      });
      const limited = reserveGroupActivation(sql, "gamma", config, "start", {
        modelSelection: { ...modelSelection, model: "limited" },
      });
      const recovering = reserveGroupActivation(sql, "gamma", config, "recover", {
        modelSelection,
        usageLimitResetAt: resetsAt,
      });
      expect((yield* limited).allowed).toBe(false);
      expect((yield* recovering).allowed).toBe(false);
      expect((yield* start).allowed).toBe(false);
      expect((yield* reserveGroupActivation(sql, "beta", config, "plan", null)).allowed).toBe(true);
      expect(
        (yield* reserveGroupActivation(sql, "beta", config, "other", null, {
          ...proxy,
          model: "other",
        })).allowed,
      ).toBe(true);
      yield* TestClock.adjust("3 hours");
      expect((yield* plan).allowed).toBe(true);
      expect((yield* start).allowed).toBe(true);
      yield* TestClock.setTime(DateTime.toEpochMillis(reset));
      expect((yield* limited).allowed).toBe(true);
      expect((yield* recovering).allowed).toBe(true);
    }).pipe(
      Effect.provide(
        layer(
          [
            provider,
            {
              ...provider,
              instanceId: proxy.instanceId,
              auth: { ...provider.auth, endpoint: origin },
            },
          ],
          [hub],
        ),
      ),
    );
  },
);
