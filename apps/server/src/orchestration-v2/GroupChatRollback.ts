import {
  CommandId,
  type CheckpointId,
  type CheckpointScopeId,
  type MessageId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { GroupChatError } from "@t3tools/contracts/groupChat";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import type { ThreadManagementService } from "./ThreadManagementService.ts";

type Threads = Partial<
  Pick<
    ThreadManagementService["Service"],
    "getThreadRecords" | "dispatch" | "streamStoredEventsFrom"
  >
>;
type Target = {
  threadId: ThreadId;
  title: string;
  turnCount: number;
  latestRunId: RunId;
  scopeId: CheckpointScopeId;
  checkpointId: CheckpointId;
};
type Delivery = { threadId: ThreadId; runId: RunId | null; messageId: MessageId | null };
const blocked = () =>
  new GroupChatError({
    message:
      "This edit could remove unrelated DM work or interrupt a turn. Edit a more recent message instead.",
  });

export const planGroupRollback = Effect.fn("GroupChat.planRollback")(function* (
  sql: SqlClient.SqlClient,
  threads: Threads,
  room: string,
  fromSeq: number,
) {
  // Resolve actual deliveries, not today's membership or the mention list. The prefix range
  // uses the message ID index even for @all, without treating chat IDs as LIKE patterns.
  const direct = yield* sql<Delivery>`
    SELECT m.thread_id AS threadId, m.run_id AS runId, m.message_id AS messageId
    FROM group_chat_messages p CROSS JOIN orchestration_v2_projection_messages m
    LEFT JOIN orchestration_v2_projection_runs r ON r.thread_id=m.thread_id AND r.run_id=m.run_id
    WHERE p.room=${room} AND p.seq>=${fromSeq}
      AND m.message_id >= 'group-chat:' || p.id || ':' AND m.message_id < 'group-chat:' || p.id || ';'
      AND m.message_id='group-chat:' || p.id || ':' || m.thread_id
      AND m.role='user' AND r.status IS NOT 'rolled_back'`;
  const assignments = yield* sql<Delivery>`
    SELECT m.thread_id AS threadId, m.run_id AS runId, m.message_id AS messageId
    FROM group_chat_messages p CROSS JOIN orchestration_v2_projection_messages m
    LEFT JOIN orchestration_v2_projection_runs r ON r.thread_id=m.thread_id AND r.run_id=m.run_id
    WHERE p.room=${room} AND p.seq>=${fromSeq}
      AND m.message_id >= 'group-work:' || p.seq || ':' AND m.message_id < 'group-work:' || p.seq || ';'
      AND m.role='user' AND r.status IS NOT 'rolled_back'`;
  const notices = yield* sql<Delivery & { created: string; cut: number }>`
    SELECT m.thread_id AS threadId, m.run_id AS runId, m.message_id AS messageId,
      m.created_at AS created, json_extract(p.payload,'$.at') AS cut
    FROM group_chat_messages p CROSS JOIN orchestration_v2_projection_messages m
    LEFT JOIN orchestration_v2_projection_runs r ON r.thread_id=m.thread_id AND r.run_id=m.run_id
    WHERE p.room=${room} AND p.seq=${fromSeq} AND m.message_id GLOB 'group-activity:*'
      AND substr(m.message_id,-length(':' || p.room || ':' || m.thread_id))=':' || p.room || ':' || m.thread_id
      AND m.role='user' AND r.status IS NOT 'rolled_back'`;
  const deliveries = new Map<ThreadId, Map<RunId, MessageId>>();
  const add = ({ threadId, runId, messageId }: Delivery) => {
    if (!runId || !messageId) return false;
    const runs = deliveries.get(threadId) ?? new Map<RunId, MessageId>();
    if (runs.has(runId)) return false;
    runs.set(runId, messageId);
    deliveries.set(threadId, runs);
    return true;
  };
  for (const row of direct) if (!add(row)) return yield* blocked();
  for (const row of assignments) if (!add(row)) return yield* blocked();
  for (const row of notices) {
    const range = /^group-activity:\d+:(\d+)-(\d+):/u.exec(row.messageId ?? "");
    if (!range) {
      // Legacy batches lost their source rows. A timestamp can rule one out, never prove ownership.
      if (Date.parse(row.created) < row.cut) continue;
      return yield* blocked();
    }
    if (Number(range[2]) < fromSeq) continue;
    if (Number(range[1]) < fromSeq || !add(row)) return yield* blocked();
  }

  // A new member can receive the edited history as part of an unrelated first prompt.
  // Only a receipt belonging to an independently identified delivery is safe to rewind.
  const receipts = yield* sql<Delivery>`
    SELECT d.thread_id AS threadId, a.run_id AS runId, json_extract(i.payload_json,'$.messageId') AS messageId
    FROM group_chat_receipts d
    LEFT JOIN orchestration_v2_projection_run_attempts a ON a.attempt_id=d.attempt_id AND a.thread_id=d.thread_id
    LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=a.run_id AND r.thread_id=d.thread_id
    LEFT JOIN orchestration_v2_projection_turn_items i ON i.turn_item_id=d.turn_item_id
      AND i.thread_id=d.thread_id AND i.run_id=a.run_id
    WHERE d.room=${room} AND d.through_seq>=${fromSeq} AND r.status IS NOT 'rolled_back'`;
  for (const { threadId, runId, messageId } of receipts) {
    if (!runId || !messageId || deliveries.get(threadId)?.get(runId) !== messageId)
      return yield* blocked();
  }
  const plan: Target[] = [];
  for (const [threadId, affected] of deliveries) {
    if (!threads.getThreadRecords) return yield* blocked();
    const { thread, runs, turnItems, providerThreads, checkpoints, checkpointScopes } =
      yield* threads.getThreadRecords(
        threadId,
        ["runs", "turnItems", "providerThreads", "checkpoints", "checkpointScopes"],
        {
          turnItemTypes: ["user_message"],
          turnItemRunIds: [...affected.keys()],
        },
      );
    const provider = providerThreads.find((p) => p.id === thread.activeProviderThreadId);
    const live = runs.filter((r) => r.status !== "rolled_back");
    const first = live.findIndex((r) => affected.has(r.id));
    const latest = live.at(-1);
    if (
      !provider ||
      !provider.providerSessionId ||
      thread.archivedAt ||
      thread.deletedAt ||
      (room !== "thread:" + threadId && room !== "group:" + thread.group?.id) ||
      !latest ||
      first < 0 ||
      live.length - first !== affected.size ||
      live.some((r) => r.completedAt === null) ||
      live
        .slice(first)
        .some(
          (r) =>
            r.status !== "completed" ||
            r.providerThreadId !== provider.id ||
            affected.get(r.id) !== r.userMessageId,
        ) ||
      turnItems.length !== affected.size ||
      turnItems.some(
        (item) =>
          item.type !== "user_message" ||
          !item.runId ||
          item.status !== "completed" ||
          (item.inputIntent !== "turn_start" && item.inputIntent !== "queued_turn") ||
          affected.get(item.runId) !== item.messageId,
      )
    )
      return yield* blocked();
    const previous = live[first - 1];
    if (previous && previous.providerThreadId !== provider.id) return yield* blocked();
    const checkpoint = checkpoints.findLast(
      (c) =>
        c.status !== "stale" &&
        (previous
          ? c.runId === previous.id && c.appRunOrdinal === previous.ordinal
          : c.runId === null && c.ordinalWithinScope === 0 && c.appRunOrdinal === null) &&
        checkpointScopes.some((s) => s.id === c.scopeId && s.kind === "root_run"),
    );
    if (!checkpoint) return yield* blocked();
    plan.push({
      threadId,
      title: thread.title,
      turnCount: affected.size,
      latestRunId: latest.id,
      scopeId: checkpoint.scopeId,
      checkpointId: checkpoint.id,
    });
  }
  return plan.sort((a, b) => a.threadId.localeCompare(b.threadId));
});

export const applyGroupRollback = Effect.fn("GroupChat.applyRollback")(function* (
  threads: Threads,
  plan: readonly Target[],
  replacementId: string,
) {
  for (const { threadId, scopeId, checkpointId, latestRunId } of plan) {
    if (!threads.dispatch || !threads.streamStoredEventsFrom) return yield* blocked();
    const commandId = CommandId.make("group-edit:" + replacementId + ":" + threadId);
    const { sequence } = yield* threads.dispatch({
      type: "checkpoint.rollback",
      commandId,
      threadId,
      scopeId,
      checkpointId,
      expectedLatestRunId: latestRunId,
      restoreFiles: false,
    });
    // Dispatch only commits intent. Replay from its sequence to include even a fast provider.
    const result = yield* threads
      .streamStoredEventsFrom({ threadId, afterSequence: sequence })
      .pipe(
        Stream.map(({ event }) => event),
        Stream.filter(
          (e) =>
            (e.type === "run.updated" &&
              e.payload.id === latestRunId &&
              e.payload.status === "rolled_back") ||
            (e.type === "thread.metadata-updated" &&
              (e.payload.rollbackFailure?.requestId === commandId ||
                e.payload.rollbackRequestId !== commandId)),
        ),
        Stream.runHead,
        Effect.timeoutOption("60 seconds"),
      );
    if (
      Option.isNone(result) ||
      Option.isNone(result.value) ||
      result.value.value.type !== "run.updated"
    ) {
      return yield* new GroupChatError({
        message: "Could not confirm all DM rewinds. Check the affected threads before retrying.",
      });
    }
  }
});
