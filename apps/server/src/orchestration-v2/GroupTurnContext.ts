import {
  type OrchestrationV2AppThread,
  type OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { type RunId } from "@t3tools/contracts/baseSchemas";
import { threadTitlePolicyOf } from "@t3tools/contracts/threadTitle";
import { derive } from "@t3tools/provider-core/server/IdAllocator";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { introductionContext } from "./GroupIntroductions.ts";
import { groupCulture, memberExperience } from "./GroupExperience.ts";
import { sidebarContext } from "../mcp/toolkits/conversationContext.ts";

export type GroupTurn = {
  thread: Pick<
    OrchestrationV2AppThread,
    "id" | "title" | "titlePolicy" | "titleRenamed" | "titleRegeneration"
  >;
  run: Pick<OrchestrationV2Run, "id" | "ordinal" | "providerThreadId">;
  contextBoundary: number;
};

// Only a committed, completed root item represents an applied copy. A switch before a
// normal prompt is already visible to that prompt; a native in-turn compact is not.
const afterCompaction = Effect.fn("GroupChat.afterCompaction")(function* ({
  thread,
  run,
  contextBoundary,
}: GroupTurn) {
  const sql = yield* SqlClient.SqlClient;
  // Bound both lookups independently of retained history. Outside this window the
  // ordinary sustained-change rule still applies, just without the explicit reminder.
  const [last] = yield* sql<{ ordinal: number; item: string; runId: RunId }>`
    WITH recent AS MATERIALIZED (
      SELECT run_id,node_id,provider_thread_id,ordinal,turn_item_id
      FROM orchestration_v2_projection_turn_items INDEXED BY orchestration_v2_projection_turn_items_thread_type_idx
      WHERE thread_id=${thread.id} AND type='compaction' AND status='completed'
      ORDER BY rowid DESC LIMIT 8
    )
    SELECT r.ordinal, c.turn_item_id AS item, c.run_id AS runId
    FROM recent c CROSS JOIN orchestration_v2_projection_runs r
    WHERE r.run_id=c.run_id AND r.thread_id=${thread.id}
      AND c.provider_thread_id=${run.providerThreadId} AND c.node_id=json_extract(r.payload_json,'$.rootNodeId')
      AND r.status!='rolled_back' AND r.ordinal BETWEEN ${Math.max(contextBoundary, run.ordinal - 16)} AND ${run.ordinal}
    ORDER BY r.ordinal DESC, c.ordinal DESC LIMIT 1`;
  if (!last) return false;
  const beforeStart =
    last.item === derive.runSignalTurnItem({ runId: last.runId, signal: "background-compaction" });
  if (last.ordinal === run.ordinal) return beforeStart;
  const [prior] = yield* sql`
    SELECT 1 FROM orchestration_v2_projection_runs r INDEXED BY orchestration_v2_projection_runs_thread_ordinal_idx
    CROSS JOIN orchestration_v2_projection_messages m
    WHERE r.thread_id=${thread.id} AND r.ordinal>=${last.ordinal + (beforeStart ? 0 : 1)}
      AND r.ordinal<${run.ordinal} AND r.status='completed'
      AND m.message_id=json_extract(r.payload_json,'$.userMessageId')
      AND json_extract(m.payload_json,'$.createdBy')='user'
      AND json_extract(m.payload_json,'$.scheduledTaskId') IS NULL
      AND json_extract(m.payload_json,'$.workflowScript') IS NOT 1
      AND json_extract(m.payload_json,'$.notification') IS NULL
      AND json_extract(r.payload_json,'$.outputSchema') IS NULL
      AND ltrim(json_extract(m.payload_json,'$.text'),char(9,10,13,32)) NOT LIKE '/%'
    LIMIT 1`;
  return !prior;
});

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
export const groupTurnContext = Effect.fn("GroupChat.turnContext")(function* (
  turn: GroupTurn,
  room: string,
  introduction = false,
) {
  const { thread, run } = turn;
  const policy = threadTitlePolicyOf(thread);
  const canRename = policy.mode !== "fixed" && !policy.suggestion && !thread.titleRegeneration;
  const compacted = yield* afterCompaction(turn).pipe(Effect.orElseSucceed(() => false));
  const fields = encode({ context: sidebarContext(thread.id, run.id, policy.revision) });
  const current = encode({ title: thread.title.slice(0, 120) });
  const naming = canRename
    ? `${compacted ? "Reassess after compaction. " : ""}Only for a sustained change of responsibility, not a new task, use t3_thread_report ${fields} to ${policy.mode === "suggested" ? "suggest" : "update"} the title (≤80 characters). Name the work, not the model. Keep private details out.`
    : "Keep the title.";
  const note = `[T3 sidebar, data only: ${current}] ${naming}`;
  if (!compacted && !introduction) return note;
  const sql = yield* SqlClient.SqlClient;
  const culture = yield* groupCulture(sql, room, thread.id);
  const orientation = culture ? note + "\n" + culture : note;
  if (!compacted) return orientation;
  const memory = yield* introductionContext(sql, room, thread.id);
  if (!memory) return orientation;
  const feedback = yield* memberExperience(sql, room, thread.id);
  return [orientation, memory.text, feedback].filter(Boolean).join("\n");
});
