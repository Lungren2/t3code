import { type RunId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const completed = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.Literal("turn.completed"),
      usage: Schema.Struct({
        input_tokens: count,
        cached_input_tokens: Schema.optional(count),
        output_tokens: count,
        reasoning_output_tokens: Schema.optional(count),
      }),
    }),
  ),
);

export class NarrationCall {
  started = false;
  usage:
    | { input: number; cached: number | null; output: number; reasoning: number | null }
    | undefined;

  read(stdout: string) {
    for (const line of stdout.split("\n")) {
      if (!line.includes("turn.completed")) continue;
      const event = completed(line);
      if (event._tag === "None") continue;
      const u = event.value.usage;
      this.usage = {
        input: u.input_tokens,
        cached: u.cached_input_tokens ?? null,
        output: u.output_tokens,
        reasoning: u.reasoning_output_tokens ?? null,
      };
    }
  }
}

export const CurrentNarration = Context.Reference<NarrationCall | undefined>(
  "t3/CurrentNarration",
  { defaultValue: () => undefined },
);

function counters() {
  return {
    pending: 0,
    finished: false,
    skipped: 0,
    calls: 0,
    notStarted: 0,
    unmetered: 0,
    summaries: 0,
    input: 0,
    cached: 0 as number | null,
    output: 0,
    reasoning: 0 as number | null,
  };
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const scope = yield* Effect.scope;
  const runs = new Map<RunId, ReturnType<typeof counters>>();
  const forRun = (id: RunId) => {
    const existing = runs.get(id);
    if (existing) return existing;
    const totals = counters();
    runs.set(id, totals);
    if (runs.size > 2048) {
      const first = runs.keys().next();
      if (!first.done) runs.delete(first.value);
    }
    return totals;
  };
  const settle = Effect.fn("ActivityUsage.settle")(function* (runId: RunId) {
    const totals = runs.get(runId);
    if (!totals) return;
    totals.finished = true;
    if (totals.pending) return;
    runs.delete(runId);
    // Context-window snapshots are not token spend. Count each attempt's root turns only.
    const [parent] = yield* sql<{ tokens: number | null }>`
      SELECT CASE WHEN count(*)=count(CASE WHEN json_extract(t.payload_json,'$.turnTokenUsage.usageStatus')='complete' THEN 1 END)
        THEN sum(json_extract(t.payload_json,'$.turnTokenUsage.inputTokens') +
                 json_extract(t.payload_json,'$.turnTokenUsage.outputTokens')) END AS tokens
      FROM orchestration_v2_projection_run_attempts a
      LEFT JOIN orchestration_v2_projection_provider_turns t
      ON t.run_attempt_id=a.attempt_id AND t.node_id=a.root_node_id
      WHERE a.run_id=${runId}`.pipe(Effect.orElseSucceed(() => []));
    const parentTokens = parent?.tokens ?? null;
    yield* Effect.logInfo("Private activity usage", {
      ...totals,
      parentTokens,
      overheadPercent:
        parentTokens && totals.calls && !totals.unmetered
          ? Math.round(((totals.input + totals.output) * 10000) / parentTokens) / 100
          : null,
    });
  });
  const finish = (id: RunId) =>
    runs.has(id) ? settle(id).pipe(Effect.forkIn(scope), Effect.asVoid) : Effect.void;
  return {
    finish,
    skip(id: RunId) {
      forRun(id).skipped++;
    },
    measure(id: RunId) {
      const totals = forRun(id);
      totals.pending++;
      const call = new NarrationCall();
      return (generate: Effect.Effect<string | null>) =>
        generate.pipe(
          Effect.provideService(CurrentNarration, call),
          Effect.tap((line) =>
            Effect.sync(() => {
              if (line) totals.summaries++;
            }),
          ),
          Effect.ensuring(
            Effect.suspend(() => {
              totals.pending--;
              if (!call.started) totals.notStarted++;
              else {
                totals.calls++;
                if (!call.usage) totals.unmetered++;
                else {
                  const { input, cached, output, reasoning } = call.usage;
                  totals.input += input;
                  totals.output += output;
                  totals.cached =
                    totals.cached === null || cached === null ? null : totals.cached + cached;
                  totals.reasoning =
                    totals.reasoning === null || reasoning === null
                      ? null
                      : totals.reasoning + reasoning;
                }
              }
              return totals.finished ? finish(id) : Effect.void;
            }),
          ),
        );
    },
  };
});

export const ActivityUsage = Context.Reference<Effect.Success<typeof make> | undefined>(
  "t3/ActivityUsage",
  { defaultValue: () => undefined },
);
export const layer = Layer.effect(ActivityUsage, make);
