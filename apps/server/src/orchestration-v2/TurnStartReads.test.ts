import { assert, it } from "@effect/vitest";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { derive } from "@t3tools/provider-core/server/IdAllocator";
import { fromRunner } from "@t3tools/provider-core/server/textGenerationOperations";
import {
  CheckpointScopeId,
  NodeId,
  EventId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2AppThread,
  type OrchestrationV2Run,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import { TextGeneration } from "../textGeneration/TextGeneration.ts";
import { makeGroupChatCatchUp } from "./GroupChatCatchUp.ts";

const layerDatabase = Layer.mergeAll(
  SqlitePersistence.layerMemory,
  ProjectionStore.layer.pipe(
    Layer.provide(NodeCrypto.layerDigest),
    Layer.provide(SqlitePersistence.layerMemory),
  ),
);

it.effect.each(["sqlite"] as const)(
  "loads startup state without obsolete transcript payloads in %s",
  (storage) =>
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const now = yield* DateTime.now;
      const threadId = ThreadId.make("thread:completion-reads");
      const runId = RunId.make("run:completion-reads");
      const messageId = MessageId.make("message:completion-reads");
      const instanceId = ProviderInstanceId.make("codex");
      const thread: OrchestrationV2AppThread = {
        id: threadId,
        projectId: ProjectId.make("project:completion-reads"),
        title: "Completion controls",
        providerInstanceId: instanceId,
        modelSelection: { instanceId, model: "test" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        activeProviderThreadId: null,
        lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
        forkedFrom: null,
        createdBy: "user",
        creationSource: "web",
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        lastVisitedAt: null,
        deletedAt: null,
      };
      const run: OrchestrationV2Run = {
        id: runId,
        threadId,
        ordinal: 2,
        providerInstanceId: instanceId,
        modelSelection: thread.modelSelection,
        providerThreadId: null,
        userMessageId: messageId,
        rootNodeId: NodeId.make("startup:root"),
        activeAttemptId: null,
        status: "queued",
        requestedAt: now,
        startedAt: null,
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      };
      const putThread = (value: OrchestrationV2AppThread) =>
        store.apply({
          id: EventId.make(`event:thread:${value.id}`),
          type: "thread.created",
          threadId: value.id,
          occurredAt: now,
          payload: value,
        });
      const putRun = (value: OrchestrationV2Run) =>
        store.apply({
          id: EventId.make(`event:run:${value.id}:${value.status}`),
          type: "run.updated",
          threadId,
          runId: value.id,
          occurredAt: now,
          payload: value,
        });
      yield* putThread(thread);
      yield* putRun(run);
      const scopeId = CheckpointScopeId.make("startup:shared-scope");
      yield* store.apply({
        id: EventId.make("startup:root-event"),
        type: "node.updated",
        threadId,
        occurredAt: now,
        payload: {
          id: run.rootNodeId!,
          threadId,
          runId,
          parentNodeId: null,
          rootNodeId: run.rootNodeId!,
          kind: "root_turn",
          status: "pending",
          countsForRun: true,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          runtimeRequestId: null,
          checkpointScopeId: scopeId,
          startedAt: null,
          completedAt: null,
        },
      });
      yield* store.apply({
        id: EventId.make("startup:scope-event"),
        type: "checkpoint-scope.created",
        threadId,
        occurredAt: now,
        payload: {
          id: scopeId,
          threadId,
          runId: RunId.make("run:old"),
          nodeId: NodeId.make("startup:earlier-root"),
          parentScopeId: null,
          providerThreadId: null,
          kind: "root_run",
          ordinalWithinParent: 0,
          advancesAppRunCount: true,
          cwd: "/repo/worktree",
          createdAt: now,
        },
      });
      const message = {
        id: messageId,
        threadId,
        runId,
        nodeId: null,
        role: "user" as const,
        text: "Continue",
        attachments: [],
        streaming: false,
        createdBy: "agent" as const,
        creationSource: "server" as const,
        createdAt: now,
        updatedAt: now,
        delegatedCompletion: { parentRunId: RunId.make("parent-run"), generation: 1, taskIds: [] },
      };
      yield* store.apply({
        id: EventId.make("event:input"),
        type: "message.updated",
        threadId,
        runId,
        occurredAt: now,
        payload: message,
      });
      const oldRunId = RunId.make("run:old");
      yield* putRun({ ...run, id: oldRunId, ordinal: 1, status: "completed" });
      const item = {
        id: TurnItemId.make("item:history"),
        threadId,
        runId: oldRunId,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "completed" as const,
        title: "old command",
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "command_execution" as const,
        input: "echo history",
        output: "historical result",
      };
      yield* store.apply({
        id: EventId.make("item-event"),
        type: "turn-item.updated",
        threadId,
        runId: oldRunId,
        occurredAt: now,
        payload: item,
      });
      if (storage === "sqlite") {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json)
          VALUES ('obsolete-history', ${threadId}, NULL, NULL, 'assistant', 0,
            ${DateTime.formatIso(now)}, ${DateTime.formatIso(now)}, '{"obsolete":true}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id, thread_id, run_id, node_id, provider_thread_id, provider_turn_id,
            type, status, ordinal, updated_at, payload_json)
          VALUES ('obsolete-tool', ${threadId}, ${oldRunId}, NULL, NULL, NULL,
            'tool_call', 'completed', 2, ${DateTime.formatIso(now)}, '{"obsolete":true}')`;
        assert.equal((yield* Effect.exit(store.getThreadProjection(threadId)))._tag, "Failure");
      }
      const selected = yield* store.getThreadRecords(threadId, ["runs", "messages"], {
        runIds: [runId],
        messageIds: [messageId],
      });
      assert.deepEqual(Object.keys(selected).sort(), ["messages", "runs", "thread"]);
      assert.deepEqual(
        selected.runs.map((r) => r.id),
        [runId],
      );
      assert.deepEqual(
        selected.messages.map((m) => m.id),
        [messageId],
      );
      assert.deepEqual(
        (yield* store.getThreadRecords(threadId, ["messages"], { messageIds: [] })).messages,
        [],
      );
      assert.deepEqual(
        (yield* store.getThreadRecords(threadId, ["turnItems"], {
          turnItemTypes: ["command_execution"],
          turnItemRunId: oldRunId,
        })).turnItems,
        [item],
      );
      assert.deepEqual(
        (yield* store.getThreadRecords(threadId, ["turnItems"], {
          turnItemTypes: ["command_execution"],
          turnItemRunId: runId,
        })).turnItems,
        [],
      );
      assert.equal(yield* store.getNextTurnItemOrdinal(threadId), storage === "sqlite" ? 3 : 2);
      assert.equal(yield* store.getMessageCount(threadId), storage === "sqlite" ? 2 : 1);
      assert.deepEqual(
        (yield* store.getThreadRecords(threadId, ["messages"], {
          messageRunIds: [runId],
        })).messages.map((message) => message.id),
        [messageId],
      );
      assert.deepEqual(
        (yield* store.getThreadRecords(threadId, ["messages"], { messageRunIds: [] })).messages,
        [],
      );
      assert.deepEqual(
        (yield* store.getThreadRecords(threadId, ["turnItems"], {
          turnItemTypes: ["command_execution"],
          turnItemRunIds: [oldRunId],
        })).turnItems,
        [item],
      );
      assert.deepEqual(
        (yield* store.getThreadRecords(threadId, ["turnItems"], { turnItemRunIds: [] })).turnItems,
        [],
      );
      assert.deepEqual(yield* store.getThreadAttachmentIds(threadId), []);
      if (storage === "sqlite") {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE orchestration_v2_projection_messages SET payload_json = json_object('text', ${"x".repeat(512_000)}, 'attachments', json_array(json_object('id', 'attachment:old'))) WHERE message_id = 'obsolete-history'`;
        assert.deepEqual(yield* store.getThreadAttachmentIds(threadId), ["attachment:old"]);
      }
      const page = yield* store.getTimelinePage(threadId, { view: "activity", limit: 1 });
      assert.deepEqual(
        page.items.map((row) => row.item),
        [item],
      );
      assert.equal(page.hasMore, storage === "sqlite");
      assert.equal(page.totalItems, storage === "sqlite" ? 2 : 1);
      assert.deepEqual(
        (yield* store.getTimelinePage(threadId, { view: "messages", limit: 1 })).items,
        [],
      );
      const context = yield* store.getTurnStartContext(threadId, runId);
      assert.equal(context.thread.id, threadId);
      assert.deepEqual(
        context.checkpointScopes.map((scope) => scope.id),
        [scopeId],
      );
      assert.equal(context.messages.find((m) => m.id === messageId)?.text, "Continue");
      assert.isTrue(context.hasConversation);
      assert.deepEqual(context.turnItems, []);
      assert.deepEqual(yield* store.getTurnStartHistory(threadId), [item]);
      assert.deepEqual(yield* store.getTurnStartHistory(threadId, [oldRunId]), [item]);
      assert.deepEqual(yield* store.getTurnStartHistory(threadId, [runId]), []);
      assert.deepEqual(yield* store.getTurnStartHistory(threadId, []), []);
      const resultId = TurnItemId.make("interrupt-result");
      assert.isTrue(yield* store.hasUnpairedRunInterruptRequest(threadId, item.id, resultId));
      assert.isFalse(yield* store.hasUnpairedRunInterruptRequest(threadId, resultId, item.id));
      assert.isFalse(
        yield* store.hasUnpairedRunInterruptRequest(
          ThreadId.make("other-thread"),
          item.id,
          resultId,
        ),
      );
      yield* store.apply({
        id: EventId.make("interrupt-result-event"),
        type: "turn-item.updated",
        threadId,
        runId: oldRunId,
        occurredAt: now,
        payload: { ...item, id: resultId },
      });
      assert.isFalse(yield* store.hasUnpairedRunInterruptRequest(threadId, item.id, resultId));
      if (storage === "sqlite") {
        const sql = yield* SqlClient.SqlClient;
        const original = yield* sql<{ payload_json: string }>`SELECT payload_json
          FROM orchestration_v2_projection_turn_items WHERE turn_item_id = ${item.id}`;
        yield* sql`UPDATE orchestration_v2_projection_turn_items
          SET payload_json = 'invalid JSON' WHERE turn_item_id = ${item.id}`;
        assert.isTrue(
          yield* store.hasUnpairedRunInterruptRequest(
            threadId,
            item.id,
            TurnItemId.make("absent-result"),
          ),
        );
        yield* sql`UPDATE orchestration_v2_projection_turn_items
          SET payload_json = ${original[0]!.payload_json} WHERE turn_item_id = ${item.id}`;
      }
      yield* store.apply({
        id: EventId.make("cancel-interrupt-result"),
        type: "turn-item.updated",
        threadId,
        runId: oldRunId,
        occurredAt: now,
        payload: { ...item, id: resultId, status: "cancelled" },
      });
      assert.isTrue(yield* store.hasUnpairedRunInterruptRequest(threadId, item.id, resultId));
      yield* store.apply({
        id: EventId.make("cancel-interrupt-request"),
        type: "turn-item.updated",
        threadId,
        runId: oldRunId,
        occurredAt: now,
        payload: { ...item, status: "cancelled" },
      });
      assert.isFalse(yield* store.hasUnpairedRunInterruptRequest(threadId, item.id, resultId));
      for (const text of ["/compact", " \t/COMPACT\n", "\u00a0/compact\u3000"]) {
        yield* store.apply({
          id: EventId.make("compact-input"),
          type: "message.updated",
          threadId,
          runId,
          occurredAt: now,
          payload: { ...message, text },
        });
        assert.isFalse((yield* store.getTurnStartContext(threadId, runId)).hasConversation);
      }
      const marker = {
        ...message,
        id: MessageId.make("old-compact"),
        runId: oldRunId,
        text: "\t/COMPACT\n",
      };
      yield* store.apply({
        id: EventId.make("old-compact-input"),
        type: "message.updated",
        threadId,
        runId: oldRunId,
        occurredAt: now,
        payload: marker,
      });
      assert.include(
        (yield* store.getTurnStartContext(threadId, runId)).messages.map((m) => m.id),
        marker.id,
      );
      const originalId = MessageId.make("unsent-original");
      yield* store.apply({
        id: EventId.make("unsent-original-event"),
        type: "message.updated",
        threadId,
        runId: oldRunId,
        occurredAt: now,
        payload: { ...message, id: originalId, runId: oldRunId, text: "Original request" },
      });
      yield* putRun({
        ...run,
        id: oldRunId,
        ordinal: 1,
        status: "interrupted",
        userMessageId: originalId,
      });
      const retryId = RunId.make("unsent-retry");
      yield* putRun({ ...run, ordinal: 3, manualContinuationOfRunId: retryId });
      yield* putRun({
        ...run,
        id: retryId,
        ordinal: 2,
        status: "interrupted",
        manualContinuationOfRunId: oldRunId,
      });
      assert.equal(
        (yield* store.getTurnStartContext(threadId, runId)).messages.find(
          (m) => m.id === originalId,
        )?.text,
        "Original request",
      );
      const runsBefore = (yield* store.getTurnStartContext(threadId, runId)).runs;
      yield* putRun({
        ...run,
        id: retryId,
        ordinal: 2,
        status: "failed",
        manualContinuationOfRunId: oldRunId,
      });
      const runsAfter = (yield* store.getTurnStartContext(threadId, runId)).runs;
      assert.equal(runsAfter.find((r) => r.id === retryId)?.status, "failed");
      assert.strictEqual(
        runsAfter.find((r) => r.id === oldRunId),
        runsBefore.find((r) => r.id === oldRunId),
      );
      const other = ThreadId.make("other");
      yield* putThread({ ...thread, id: other });
      assert.deepEqual((yield* store.getTurnStartContext(other, runId)).messages, []);
      assert.deepEqual(yield* store.getTurnStartHistory(other, [oldRunId]), []);
      assert.isFalse((yield* store.getTurnStartContext(other, runId)).hasConversation);
      assert.instanceOf(
        yield* store.getTurnStartContext(ThreadId.make("missing"), runId).pipe(Effect.flip),
        ProjectionStore.ProjectionStoreThreadNotFoundError,
      );
      const file = {
        type: "file" as const,
        id: "message-file",
        name: "notes.pdf",
        mimeType: "application/pdf",
        sizeBytes: 12,
      };
      yield* store.apply({
        id: EventId.make("attachment:message-event"),
        type: "message.updated",
        threadId,
        runId,
        occurredAt: now,
        payload: { ...message, attachments: [file] },
      });
      yield* store.apply({
        id: EventId.make("attachment:question-event"),
        type: "turn-item.updated",
        threadId,
        runId: oldRunId,
        occurredAt: now,
        payload: {
          ...item,
          id: TurnItemId.make("attachment:question"),
          type: "user_input_request",
          requestId: RuntimeRequestId.make("attachment:request"),
          questions: [],
          questionAnswer: {
            requestId: "attachment:request",
            answers: { document: ["See document"], image: ["See image"] },
            attachmentsByQuestionId: {
              document: [{ ...file, id: "answer-document" }],
              image: [
                {
                  type: "image",
                  id: "answer-image",
                  name: "photo.png",
                  mimeType: "image/png",
                  sizeBytes: 8,
                },
              ],
            },
          },
        },
      });
      const recordingId = "thread-completion-reads-0b9f6c1e-3c1d-4f7a-9d2e-5a6b7c8d9e0f-webm";
      yield* store.apply({
        id: EventId.make("attachment:recording-event"),
        type: "turn-item.updated",
        threadId,
        runId: oldRunId,
        occurredAt: now,
        payload: {
          ...item,
          id: TurnItemId.make("attachment:recording"),
          type: "dynamic_tool",
          toolName: "mcp__t3-code__preview_recording_stop",
          input: {},
          output: [
            { type: "text", text: JSON.stringify({ id: recordingId, mimeType: "video/webm" }) },
          ],
        },
      });
      assert.deepEqual((yield* store.getThreadAttachmentIds(threadId)).toSorted(), [
        "answer-document",
        "answer-image",
        "attachment:old",
        "message-file",
        recordingId,
      ]);

      const sql = yield* SqlClient.SqlClient;
      const group = { id: "release", name: "Release" };
      const providerThreadId = ProviderThreadId.make("provider:release");
      yield* store.apply({
        id: EventId.make("join"),
        type: "thread.metadata-updated",
        threadId,
        occurredAt: now,
        payload: { ...thread, group },
      });
      const work = { revision: 1, coordinatorId: threadId, paused: false, items: [] };
      yield* sql`INSERT INTO group_chat_heads(room,last,version,work_json,work_revision)
        VALUES('group:release',0,1,${JSON.stringify(work)},1)`;
      const catchUp = yield* makeGroupChatCatchUp.pipe(
        Effect.provideService(
          TextGeneration,
          fromRunner("unused", () => Effect.die("unexpected inference")),
        ),
        Effect.provide(
          ServerSettings.layerTest({ threadGroupsEnabled: true }).pipe(
            Layer.provideMerge(NodeFileSystem.layer),
          ),
        ),
      );
      const ordinaryTurn = {
        thread: {
          ...thread,
          titlePolicy: { mode: "automatic" as const, revision: 1, activity: "Shipping build 42" },
        },
        run: { ...run, providerThreadId, ordinal: 3 },
        contextBoundary: 0,
      };
      const request = {
        threadId,
        messageId,
        attemptId: RunAttemptId.make("release"),
        naturalGroup: group.id,
        prompt: "Review the release",
        ordinaryTurn,
      };
      assert.isUndefined(yield* catchUp({ ...request, naturalGroup: "old-group" }));
      const initial = yield* catchUp(request);
      assert.include(initial!.text, "t3_thread_report");
      assert.include(initial!.text, 't3_thread_report {"context":');
      assert.notInclude(initial!.text, "expectedRevision");
      assert.notInclude(initial!.text, "Shipping build 42");
      assert.notInclude(initial!.text, "activity");
      assert.notInclude(initial!.text, "t3_group_work");
      assert.notInclude(initial!.text, "after compaction");
      const post = {
        id: "ping",
        seq: 1,
        author: { threadId: null, title: "You" },
        at: 1,
        mentions: [threadId],
        reactions: [],
        undelivered: [],
        text: request.prompt,
      };
      yield* sql`INSERT INTO group_chat_messages(room,id,payload,from_user)
        VALUES('group:release','ping',${JSON.stringify(post)},1)`;
      const need = {
        ...post,
        id: "first-day",
        text: "Why did the deploy miss a subscriber?",
        introduction: { threadId, name: "Rowan", status: "guided" },
      };
      const intro = { ...post, id: "invite", text: "Look at the missing release note." };
      const response = { ...post, id: "reply", text: "I found a second delivery channel." };
      yield* sql`INSERT INTO group_chat_messages(room,id,payload,from_user)
        VALUES('group:release','first-day',${JSON.stringify(need)},1),
              ('group:release','invite',${JSON.stringify(intro)},0),
              ('group:release','reply',${JSON.stringify(response)},0)`;
      yield* sql`INSERT INTO group_introductions(room,thread_id,request_seq,guide_seq,contribution_seq,runtime_mode,interaction_mode)
        VALUES('group:release',${threadId},2,3,4,'full-access','default')`;
      const ping = { ...request, messageId: MessageId.make("group-chat:ping:" + threadId) };
      const steer = yield* catchUp({ ...ping, steer: true });
      assert.notInclude(steer!.text, "t3_group_work");
      assert.notInclude(steer!.text, "t3_thread_report");
      for (const status of ["running", "failed", "completed"] as const) {
        yield* store.apply({
          id: EventId.make("compact:" + status),
          type: "turn-item.updated",
          threadId,
          runId,
          occurredAt: now,
          payload: {
            ...item,
            type: "compaction",
            id: derive.runSignalTurnItem({ runId, signal: "background-compaction" }),
            nodeId: run.rootNodeId,
            runId,
            providerThreadId,
            driver: null,
            status,
          },
        });
        const delivery = yield* catchUp(ping);
        assert.include(delivery!.text, "T3 group mention");
        assert.notInclude(delivery!.text, "t3_group_work");
        assert.equal(delivery!.text.includes("after compaction"), status === "completed");
        assert.equal(delivery!.text.includes(response.text), status === "completed");
      }
      const fixed = yield* catchUp({
        ...ping,
        ordinaryTurn: { ...ordinaryTurn, thread: { ...thread, titleRenamed: true } },
      });
      assert.include(fixed!.text, "Keep the title");
      assert.notInclude(fixed!.text, "t3_thread_report");
      assert.include(fixed!.text, need.text);
      assert.include(fixed!.text, intro.text);
      assert.include(fixed!.text, response.text);
      assert.notInclude(fixed!.text, "after compaction");
      yield* store.apply({
        id: EventId.make("completed-request"),
        type: "message.updated",
        threadId,
        runId,
        occurredAt: now,
        payload: { ...message, createdBy: "user", text: request.prompt },
      });
      yield* putRun({ ...run, ordinal: 3, providerThreadId, status: "completed" });
      const next = {
        ...ordinaryTurn,
        run: { ...ordinaryTurn.run, id: RunId.make("next"), ordinal: 4 },
      };
      assert.notInclude(
        (yield* catchUp({ ...ping, ordinaryTurn: next }))!.text,
        "after compaction",
      );
      assert.notInclude((yield* catchUp({ ...ping, ordinaryTurn: next }))!.text, response.text);
      // A native in-turn compaction, unlike a pre-prompt switch, is first visible on the next run.
      yield* store.apply({
        id: EventId.make("native-compaction"),
        type: "turn-item.updated",
        threadId,
        runId,
        occurredAt: now,
        payload: {
          ...item,
          type: "compaction",
          id: TurnItemId.make("native"),
          nodeId: run.rootNodeId,
          runId,
          providerThreadId,
          ordinal: 80,
          driver: null,
        },
      });
      assert.include((yield* catchUp({ ...ping, ordinaryTurn: next }))!.text, "after compaction");
      yield* putRun({ ...run, ordinal: 3, providerThreadId, status: "rolled_back" });
      assert.notInclude(
        (yield* catchUp({ ...ping, ordinaryTurn: next }))!.text,
        "after compaction",
      );
    }).pipe(Effect.provide(layerDatabase)),
);

it.effect("reads only a run node's errors for the rejected-input check", () =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const now = yield* DateTime.now;
    const threadId = ThreadId.make("thread:node-errors");
    const runId = RunId.make("run:node-errors");
    const otherRunId = RunId.make("run:node-errors-other");
    const rootNodeId = NodeId.make("node:node-errors-root");
    const childNodeId = NodeId.make("node:node-errors-child");
    const base = {
      threadId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      startedAt: now,
      completedAt: now,
      updatedAt: now,
    };
    const error = (id: string, runId: RunId, nodeId: NodeId, ordinal: number) => ({
      ...base,
      id: TurnItemId.make(id),
      runId,
      nodeId,
      ordinal,
      status: "failed" as const,
      title: "Rejected",
      type: "error" as const,
      failure: {
        class: "provider_error" as const,
        message: "invalid_encrypted_content",
        code: "invalid_encrypted_content",
        retryable: null,
      },
    });
    const wanted = error("item:root-error", runId, rootNodeId, 1);
    const items = [
      wanted,
      error("item:child-error", runId, childNodeId, 2),
      error("item:other-run-error", otherRunId, rootNodeId, 3),
      {
        ...base,
        id: TurnItemId.make("item:root-command"),
        runId,
        nodeId: rootNodeId,
        ordinal: 4,
        status: "completed" as const,
        title: "cmd",
        type: "command_execution" as const,
        input: "ls",
        output: "",
      },
    ];
    for (const payload of items) {
      yield* store.apply({
        id: EventId.make(`event:${payload.id}`),
        type: "turn-item.updated",
        threadId,
        runId: payload.runId,
        occurredAt: now,
        payload,
      });
    }
    assert.deepEqual(yield* store.getNodeErrorItems(threadId, runId, rootNodeId), [wanted]);
  }).pipe(Effect.provide(layerDatabase)),
);

it.effect(
  "turn start reads keep a thread's decoded runs when another thread starts in between",
  () =>
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const now = yield* DateTime.now;
      const instanceId = ProviderInstanceId.make("codex");
      const seed = Effect.fn(function* (name: string) {
        const threadId = ThreadId.make(`thread:${name}`);
        const runId = RunId.make(`run:${name}`);
        yield* store.apply({
          id: EventId.make(`event:thread:${name}`),
          type: "thread.created",
          threadId,
          occurredAt: now,
          payload: {
            id: threadId,
            projectId: ProjectId.make("project:alternating"),
            title: name,
            providerInstanceId: instanceId,
            modelSelection: { instanceId, model: "test" },
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            activeProviderThreadId: null,
            lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
            forkedFrom: null,
            createdBy: "user",
            creationSource: "web",
            createdAt: now,
            updatedAt: now,
            archivedAt: null,
            settledOverride: null,
            settledAt: null,
            lastVisitedAt: null,
            deletedAt: null,
          },
        });
        yield* store.apply({
          id: EventId.make(`event:run:${name}`),
          type: "run.updated",
          threadId,
          runId,
          occurredAt: now,
          payload: {
            id: runId,
            threadId,
            ordinal: 1,
            providerInstanceId: instanceId,
            modelSelection: { instanceId, model: "test" },
            providerThreadId: null,
            userMessageId: MessageId.make(`message:${name}`),
            rootNodeId: NodeId.make(`root:${name}`),
            activeAttemptId: null,
            status: "completed",
            requestedAt: now,
            startedAt: now,
            completedAt: now,
            checkpointId: null,
            contextHandoffId: null,
          },
        });
        return { threadId, runId };
      });
      const a = yield* seed("alternating-a");
      const b = yield* seed("alternating-b");

      const first = yield* store.getTurnStartContext(a.threadId, a.runId);
      yield* store.getTurnStartContext(b.threadId, b.runId);
      const again = yield* store.getTurnStartContext(a.threadId, a.runId);

      assert.strictEqual(again.runs[0], first.runs[0]);
    }).pipe(Effect.provide(layerDatabase)),
);
