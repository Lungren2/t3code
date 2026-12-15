import {
  CommandId,
  GroupChatMessage,
  MessageId,
  ProviderInteractionMode,
  RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import { DispatchModeLimit, exceededDispatchModeLimit } from "./DispatchModeLimit.ts";
import { ordinaryChatWrite } from "./GroupChatEdit.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

const mode = Schema.fromJsonString(
  Schema.Struct({ runtimeMode: RuntimeMode, interactionMode: ProviderInteractionMode }),
);
const encodeMode = Schema.encodeSync(mode);
const decodeMode = Schema.decodeUnknownSync(mode);
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(GroupChatMessage));

type Sql = SqlClient.SqlClient;
type Threads = Pick<
  ThreadManagement.ThreadManagementService["Service"],
  "getThreadShell" | "sendToThread"
>;
const batchMs = 15_000;

export const noteGroupActivity = (sql: Sql, room: string, threadId: ThreadId, seq: number) =>
  sql`INSERT INTO group_chat_awareness(room,thread_id,through_seq)
        VALUES(${room},${threadId},${seq}) ON CONFLICT(room,thread_id)
        DO UPDATE SET through_seq=MAX(through_seq,excluded.through_seq)`.pipe(
    Effect.asVoid,
    Effect.catch(() => Effect.logWarning("Could not save group activity notice.")),
  );

export const recordAttention = Effect.fn("GroupChat.recordAttention")(function* (
  sql: Sql,
  room: string,
  threadId: ThreadId,
  seq: number,
  actorId: ThreadId | null,
  kind: "reply" | "reaction" | "remove",
) {
  const actor = actorId ?? "";
  if (kind !== "reply") {
    yield* sql`DELETE FROM group_chat_attention WHERE room=${room} AND thread_id=${threadId}
      AND seq=${seq} AND kind='reaction' AND actor=${actor}`;
    if (kind === "remove") return;
  }
  // An asynchronous agent reply must never acquire the server's permissions.
  const limit = yield* DispatchModeLimit;
  if (actorId && !limit) return;
  const due = (yield* Clock.currentTimeMillis) + batchMs;
  yield* sql`INSERT INTO group_chat_attention(room,thread_id,seq,kind,actor,generation,due_at,ceiling)
    VALUES(${room},${threadId},${seq},${kind},${actor},
      (SELECT COALESCE(MAX(seq),0) FROM group_chat_messages WHERE room=${room} AND from_user=1),
      ${due},${limit ? encodeMode(limit) : null})`;
});

type Pending = {
  id: number;
  seq: number;
  kind: "reaction" | "reply";
  actor: string;
  generation: number;
  ceiling: string | null;
  payload: string;
};

const preview = (text: string) => text.replace(/\s+/gu, " ").trim().slice(0, 240);
function describe(row: Pending) {
  const message = decode(row.payload);
  if (row.kind === "reply")
    return message.author.title.slice(0, 80) + " replied: " + preview(message.text);
  const reaction = message.reactions.find((r) => (r.author.threadId ?? "") === row.actor);
  return reaction
    ? reaction.author.title.slice(0, 80) +
        " reacted " +
        reaction.emoji +
        " to: " +
        preview(message.text)
    : null;
}

const flush = Effect.fn("GroupChat.flushAttention")(function* (
  sql: Sql,
  threads: Threads,
  room: string,
  threadId: ThreadId,
  now: number,
) {
  const target = yield* threads.getThreadShell(threadId);
  if (
    !target ||
    target.archivedAt ||
    target.deletedAt ||
    !target.group ||
    "group:" + target.group.id !== room
  ) {
    yield* sql`DELETE FROM group_chat_attention WHERE room=${room} AND thread_id=${threadId}`;
    return;
  }
  if (
    target.activeRunId ||
    target.pendingRuntimeRequest ||
    target.blockedOnThreadWait ||
    target.activityRunStatus ||
    target.snoozedAt ||
    target.status === "queued" ||
    target.status === "waiting" ||
    target.status === "preparing" ||
    target.status === "starting" ||
    target.status === "running"
  ) {
    yield* sql`UPDATE group_chat_attention SET due_at=${now + batchMs}
      WHERE room=${room} AND thread_id=${threadId} AND due_at<=${now}`;
    return;
  }
  const [last] = yield* sql<{ generation: number }>`SELECT last_prompt AS generation
    FROM group_chat_mentions WHERE room=${room} AND thread_id=${threadId}`;
  const rows = yield* sql<
    Pending & { total: number }
  >`SELECT a.id,a.seq,a.kind,a.actor,a.generation,a.ceiling,m.payload,
      COUNT(*) OVER () AS total
    FROM group_chat_attention a JOIN group_chat_messages m ON m.seq=a.seq AND m.room=a.room
    WHERE a.room=${room} AND a.thread_id=${threadId}
      AND (a.actor='' OR a.generation>${last?.generation ?? -1}) ORDER BY a.id DESC LIMIT 32`;
  const through = rows[0]?.id;
  if (through === undefined) {
    yield* sql`DELETE FROM group_chat_attention WHERE room=${room} AND thread_id=${threadId}
      AND actor<>'' AND generation<=${last?.generation ?? -1}`;
    return;
  }
  const clear = sql`DELETE FROM group_chat_attention WHERE room=${room}
    AND thread_id=${threadId} AND id<=${through}`;
  const eligible = rows.filter(
    (row) =>
      !row.actor ||
      (row.ceiling !== null && !exceededDispatchModeLimit(decodeMode(row.ceiling), target)),
  );
  const batch = eligible
    .map((row) => ({ seq: row.seq, line: describe(row) }))
    .filter(({ line }) => line !== null)
    .slice(0, 8)
    .reverse();
  if (batch.length) {
    // The attention rows are deleted after dispatch. Keep the source range for edit previews.
    const sources = batch.map(({ seq }) => seq);
    const lines = batch.map(({ line }) => line);
    const id = `group-activity:${through}:${Math.min(...sources)}-${Math.max(...sources)}:${room}:${threadId}`;
    // Queue rather than steer if a real turn starts between the idle check and dispatch.
    yield* threads
      .sendToThread({
        projectId: target.projectId,
        threadId,
        messageId: MessageId.make(id),
        commandId: CommandId.make(id),
        text:
          "↳ " +
          target.group.name +
          " · " +
          (rows[0]!.total > lines.length ? `Latest activity (${rows[0]!.total} in total)\n` : "") +
          lines.join("\n"),
        mode: "queue",
        attachments: [],
        createdBy: "system",
        creationSource: "server",
      })
      .pipe(
        Effect.provideService(DispatchModeLimit, {
          runtimeMode: target.runtimeMode,
          interactionMode: target.interactionMode,
        }),
      );
    const generation = Math.max(...eligible.map((r) => r.generation));
    yield* sql`INSERT INTO group_chat_mentions(room,thread_id,last_prompt)
      VALUES(${room},${threadId},${generation}) ON CONFLICT(room,thread_id)
      DO UPDATE SET last_prompt=MAX(last_prompt,excluded.last_prompt)`;
  }
  yield* clear;
});

export const sweepAttention = Effect.fn("GroupChat.sweepAttention")(function* (
  sql: Sql,
  threads: Threads,
  settings: ServerSettings.ServerSettingsService["Service"]["getSettings"],
) {
  const now = yield* Clock.currentTimeMillis;
  const due = yield* sql<{
    room: string;
    threadId: ThreadId;
  }>`SELECT DISTINCT room,thread_id AS threadId
    FROM group_chat_attention WHERE due_at<=${now} ORDER BY due_at LIMIT 32`;
  if (!due.length || !(yield* settings).threadGroupsEnabled) return;
  for (const { room, threadId } of due) {
    yield* ordinaryChatWrite(flush(sql, threads, room, threadId, now)).pipe(
      Effect.catch(() =>
        sql`UPDATE group_chat_attention SET due_at=${now + 60_000}
        WHERE room=${room} AND thread_id=${threadId} AND due_at<=${now}`.pipe(
          Effect.andThen(Effect.logWarning("Group notification deferred.", { threadId })),
        ),
      ),
    );
  }
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const scheduler = yield* Scheduler.Scheduler;
    const sql = yield* SqlClient.SqlClient;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* scheduler.register(
      "group-chat-attention",
      sweepAttention(sql, threads, settings.getSettings),
    );
  }),
);
