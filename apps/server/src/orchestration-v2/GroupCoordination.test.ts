import { expect, it } from "@effect/vitest";
import {
  DEFAULT_GROUP_COORDINATION,
  ProviderInstanceId,
  ThreadId,
  type GroupWorkChange,
  type MessageId,
  type GroupCoordination,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import chat from "../persistence/Migrations/136_GroupChat.ts";
import work from "../persistence/Migrations/142_GroupWork.ts";
import budget from "../persistence/Migrations/143_GroupActivationBudget.ts";
import coordination from "../persistence/Migrations/144_GroupCoordination.ts";
import * as ServerSettings from "../serverSettings.ts";
import { layerBudgetSnapshots } from "./GroupActivationBudget.testkit.ts";
import { sweepGroupCoordination } from "./GroupCoordination.ts";
import { changeGroupWork, readGroupWork, recordGroupRequest, saveGroupWork } from "./GroupWork.ts";

const owner = ThreadId.make("owner");
const review = ThreadId.make("review");
const layer = Layer.mergeAll(
  NodeSqliteClient.layer({ filename: ":memory:" }),
  layerBudgetSnapshots(),
  ServerSettings.layerTest({ threadGroupsEnabled: true }),
);

const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettings.ServerSettingsService;
  yield* chat;
  yield* sql`CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT, payload_json TEXT, archived_at TEXT, deleted_at TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_runs(run_id TEXT,status TEXT,thread_id TEXT)`;
  yield* sql`CREATE TABLE orchestration_v2_projection_messages(message_id TEXT,thread_id TEXT,run_id TEXT)`;
  yield* work;
  yield* budget;
  yield* coordination;
  for (const id of [owner, review]) {
    yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,payload_json)
      VALUES(${id},'{"group":{"id":"team"}}')`;
  }
  const calls: ThreadId[] = [];
  let busy = false;
  let plans = 0;
  const threads = {
    getThreadShell: (id: ThreadId) =>
      Effect.succeed({
        id,
        title: id,
        projectId: "project",
        group: { id: "team" },
        lineage: { relationshipToParent: null },
        status: busy ? "running" : "completed",
        runtimeMode: "approval-required",
        interactionMode: "default",
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "fixture" },
      }),
    sendToThread: ({
      threadId,
      messageId,
      mode,
    }: {
      threadId: ThreadId;
      messageId: MessageId;
      mode: string;
    }) =>
      Effect.gen(function* () {
        expect(mode).toBe("queue");
        calls.push(threadId);
        yield* sql`INSERT INTO orchestration_v2_projection_messages VALUES(${messageId},${threadId},${messageId})`;
        yield* sql`INSERT INTO orchestration_v2_projection_runs VALUES(${messageId},'running',${threadId})`;
      }),
  } as unknown as Parameters<typeof sweepGroupCoordination>[1];
  const read = () => readGroupWork(sql, "team");
  const update = (change: GroupWorkChange, actor?: ThreadId) =>
    Effect.gen(function* () {
      return yield* changeGroupWork(sql, "team", (yield* read()).revision, change, actor);
    });
  const config = (mode: GroupCoordination["mode"], paused = false, dailyLimit = 6) =>
    update({
      type: "coordination",
      config: { ...DEFAULT_GROUP_COORDINATION, mode, paused, dailyLimit },
    });
  const post = (id: string) =>
    Effect.gen(function* () {
      yield* sql`INSERT INTO group_chat_messages(room,id,payload,from_user)
      VALUES('group:team',${id},json_object('id',${id},'seq',0,'at',0,'text','Build and review',
      'author',json_object('threadId',NULL,'title','You'),'mentions',json_array(),'reactions',json_array(),'undelivered',json_array()),1)`;
      yield* recordGroupRequest(sql, "team", id);
    });
  const tick = sweepGroupCoordination(sql, threads, settings.getSettings, () =>
    Effect.sync(() => {
      plans++;
      return [
        { title: "Build", ownerId: owner, dependencies: [] },
        { title: "Review", ownerId: review, dependencies: [0] },
      ];
    }),
  );
  return {
    read,
    update,
    config,
    post,
    tick,
    calls,
    plans: () => plans,
    setBusy: (v: boolean) => {
      busy = v;
    },
    finish: sql`UPDATE orchestration_v2_projection_runs SET status='completed'`,
  };
});

it.effect(
  "a proposal never runs before approval; accepted prerequisites release the next owner exactly once",
  () =>
    Effect.gen(function* () {
      const f = yield* setup;
      yield* f.post("note");
      yield* f.tick;
      expect(f.plans()).toBe(0);
      yield* f.config("assisted");
      yield* f.post("feature");
      yield* f.config("autonomous");
      yield* f.tick;
      yield* f.tick;
      const proposal = yield* f.read();
      expect(proposal.requests?.[0]?.state).toBe("proposed");
      expect(f.calls).toEqual([]);
      const id = proposal.items[0]!.id;
      const approve = {
        type: "reviewPlan",
        sourceMessageId: "feature",
        action: "approve",
      } as const;
      expect(yield* Effect.isFailure(f.update(approve, owner))).toBe(true);
      yield* f.update(approve);
      f.setBusy(true);
      yield* f.tick;
      expect((yield* f.read()).items[0]?.activation?.state).toBe("deferred");
      f.setBusy(false);
      yield* f.tick;
      yield* f.tick;
      expect(f.calls).toEqual([owner]);
      yield* f.update({ type: "update", id, status: "ready", evidence: ["Tests passed"] }, owner);
      yield* f.finish;
      yield* f.tick;
      yield* f.tick;
      expect(f.calls).toEqual([owner]);
      yield* f.update({ type: "update", id, status: "accepted" });
      yield* f.tick;
      yield* f.tick;
      expect(f.calls).toEqual([owner, review]);
      expect(f.plans()).toBe(1);
    }).pipe(Effect.provide(layer)),
);

it.effect("recovers an interrupted start from its run without replaying ambiguous work", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const f = yield* setup;
    yield* f.config("autonomous");
    yield* f.post("feature");
    yield* f.tick;
    yield* f.tick;
    const started = yield* f.read();
    expect(f.calls).toEqual([owner]);
    const first = started.items[0]!;
    // Simulate shutdown between persisting the dispatch command and acknowledging it.
    yield* saveGroupWork(sql, "group:team", {
      ...started,
      revision: started.revision + 1,
      items: started.items.map((item) => ({
        ...item,
        activation: {
          ...item.activation!,
          state: "starting",
          messageId: item.activation!.messageId ?? "missing",
        },
      })),
    });
    yield* f.tick;
    const reconciled = yield* f.read();
    expect(reconciled.items[0]?.activation).toEqual(first.activation);
    expect(reconciled.items[1]?.activation?.state).toBe("failed");
    yield* f.post("other");
    yield* f.tick;
    expect(f.plans()).toBe(1);
    yield* f.finish;
    yield* TestClock.adjust("30 seconds");
    yield* f.tick;
    yield* f.tick;
    expect(f.plans()).toBe(2);
    expect(f.calls).toEqual([owner]);
  }).pipe(Effect.provide(layer)),
);

it.effect("autonomous work respects the shared planning budget and pause across sweeps", () =>
  Effect.gen(function* () {
    const f = yield* setup;
    yield* f.config("autonomous", false, 1);
    yield* f.post("feature");
    yield* f.tick;
    yield* f.tick;
    expect((yield* f.read()).requests?.[0]?.state).toBe("approved");
    expect((yield* f.read()).items[0]?.activation?.reason).toContain("limit");
    expect(f.calls).toEqual([]);
    yield* f.config("autonomous", true, 1);
    yield* TestClock.adjust("24 hours");
    yield* f.tick;
    expect(f.calls).toEqual([]);
    yield* f.config("autonomous", false, 1);
    yield* f.tick;
    expect(f.calls).toEqual([owner]);
    yield* f.config("passive");
    yield* f.finish;
    yield* f.tick;
    const final = yield* f.read();
    expect(final.items[0]?.activation?.state).toBe("finished");
    expect(final.items[0]?.status).toBe("open");
    expect(final.items[1]?.activation).toBeUndefined();
    expect(f.plans()).toBe(1);
  }).pipe(Effect.provide(layer)),
);
