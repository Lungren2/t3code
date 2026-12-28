import { type MessageId, type RunAttemptId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as EventSink from "./EventSink.ts";

// The agent list returns short previews; a targeted read returns the full text.
export const GROUP_READ_PREVIEW_CHARS = 480;

export const readersFor = Effect.fn("GroupChat.readersFor")(function* (
  sql: SqlClient.SqlClient,
  room: string,
  seqs: readonly number[],
) {
  const bySeq = new Map<number, ThreadId[]>();
  if (!seqs.length) return bySeq;
  const rows = yield* sql<{ seq: number; reader: ThreadId | null }>`
 SELECT m.seq,r.thread_id AS reader FROM group_chat_messages m
 LEFT JOIN group_chat_reads r ON r.seq=m.seq
 WHERE m.room=${room} AND m.from_user=1 AND m.seq IN ${sql.in(seqs)}
 ORDER BY m.seq,r.thread_id`;
  for (const { seq, reader } of rows) {
    const readers = bySeq.get(seq) ?? [];
    if (reader !== null) readers.push(reader);
    bySeq.set(seq, readers);
  }
  return bySeq;
});

// Do not use the catch-up cursor: it can span summarized, omitted or unread messages.
// Reads are historical facts, independent of later compaction or a member leaving.
export const saveReads = Effect.fn("GroupChat.saveReads")(function* (
  sql: SqlClient.SqlClient,
  room: string,
  reader: ThreadId,
  seqs: readonly number[],
) {
  if (!seqs.length) return false;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      let changed = false;
      for (let index = 0; index < seqs.length; index += 400) {
        const added = yield* sql`INSERT OR IGNORE INTO group_chat_reads(seq,thread_id)
     SELECT seq,${reader} FROM group_chat_messages WHERE room=${room} AND from_user=1
     AND ${sql.in("seq", seqs.slice(index, index + 400))} RETURNING seq`;
        if (added.length) changed = true;
      }
      if (changed)
        yield* sql`UPDATE group_chat_heads SET receipt_version=receipt_version+1 WHERE room=${room}`;
      return changed;
    }),
  );
});

// The provider can confirm a steer before steerTurn returns. Register before sending,
// scoped to the live attempt; neither acceptance alone nor a rejected completion is a read.
type Sink = EventSink.EventSinkV2["Service"];
const pending = new WeakMap<Sink, Map<RunAttemptId, Map<MessageId, Effect.Effect<void>>>>();
export function trackGroupSteer(
  sink: Sink,
  attempt: RunAttemptId,
  id: MessageId,
  receipt: Effect.Effect<void>,
) {
  const runs = pending.get(sink) ?? new Map();
  pending.set(sink, runs);
  const messages = runs.get(attempt) ?? new Map();
  runs.set(attempt, messages);
  messages.set(id, receipt);
  return () => {
    messages.delete(id);
  };
}

export function settleGroupSteer(
  sink: Sink,
  attempt: RunAttemptId,
  update: { messageId: MessageId; status: string; atPromptStart?: boolean | undefined },
) {
  if (update.status === "pending") return Effect.void;
  const messages = pending.get(sink)?.get(attempt);
  const read = messages?.get(update.messageId);
  messages?.delete(update.messageId);
  return read && update.status === "completed" && update.atPromptStart ? read : Effect.void;
}

export function clearGroupSteers(sink: Sink, attempt: RunAttemptId) {
  return Effect.sync(() => {
    pending.get(sink)?.delete(attempt);
  });
}
