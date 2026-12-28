import { GroupChatError, type GroupChatEditPreview } from "@t3tools/contracts/groupChat";
import { type ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type * as SqlClient from "effect/sql/SqlClient";
import { planGroupRollback } from "./GroupChatRollback.ts";

// Normal posts can overlap, but no delivery or cross-room copy may race an edit
// between the last dependency check and replacing the suffix. Never hold a SQL
// transaction while waiting for a provider checkpoint.
const fingerprintJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const capacity = 64;
const writes = Semaphore.makeUnsafe(capacity);
export const ordinaryChatWrite = writes.withPermits(1);
export const exclusiveChatEdit = writes.withPermits(capacity);

export const planEdit = Effect.fn("GroupChat.planEdit")(function* (
  sql: SqlClient.SqlClient,
  threads: Parameters<typeof planGroupRollback>[1],
  key: string,
  fromSeq: number,
  members: readonly { id: ThreadId; title: string }[],
) {
  const [head] = yield* sql<{ version: number; workRevision: number; messageCount: number }>`
 SELECT version,work_revision AS workRevision,(SELECT COUNT(*) FROM group_chat_messages WHERE room=${key} AND seq>=${fromSeq}) AS messageCount
 FROM group_chat_heads WHERE room=${key}`;
  if (!head?.messageCount)
    return yield* new GroupChatError({ message: "Message no longer available." });
  // Copies in another audience are not owned by this room. Never silently
  // rewrite that conversation, or leave an apparently live quote of a deleted post.
  const [copy] = yield* sql`SELECT 1 FROM group_chat_messages other
 WHERE other.room<>${key} AND other.seq>${fromSeq}
 AND EXISTS(SELECT 1 FROM group_chat_messages original WHERE original.room=${key}
 AND original.seq>=${fromSeq} AND original.id IN (
 json_extract(other.payload,'$.reply.id'), json_extract(other.payload,'$.forwarded.id'))) LIMIT 1`;
  if (copy)
    return yield* new GroupChatError({
      message:
        "A later message in another chat quotes or forwards this conversation. Editing would affect that chat.",
    });
  const plan = yield* planGroupRollback(sql, threads, key, fromSeq);
  const fingerprint = fingerprintJson([
    key,
    fromSeq,
    head.version,
    head.workRevision,
    plan,
    members.map(({ id, title }) => [id, title]).sort(([a], [b]) => a!.localeCompare(b!)),
  ]);
  const token = yield* Effect.promise(async () => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprint));
    return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
  });
  const preview: GroupChatEditPreview = {
    token,
    messageCount: head.messageCount,
    threads: plan.map(({ threadId, title, turnCount }) => ({ threadId, title, turnCount })),
  };
  return { plan, preview };
});

export const removeSuffix = Effect.fn("GroupChat.removeSuffix")(function* (
  sql: SqlClient.SqlClient,
  key: string,
  seq: number,
) {
  yield* sql`DELETE FROM group_chat_attention WHERE room=${key} AND (seq>=${seq} OR generation>=${seq})`;
  yield* sql`DELETE FROM group_chat_receipts WHERE room=${key} AND through_seq>=${seq}`;
  yield* sql`DELETE FROM group_chat_summaries WHERE room=${key} AND through_seq>=${seq}`;
  yield* sql`UPDATE group_chat_heads SET favorite_version=favorite_version+1 WHERE room IN (
    SELECT 'thread:'||f.inbox FROM group_chat_messages m JOIN group_chat_favorites f ON f.group_seq=m.seq
    WHERE m.room=${key} AND m.seq>=${seq})`;
  yield* sql`DELETE FROM group_chat_messages WHERE room=${key} AND seq>=${seq}`;
  // AUTOINCREMENT guarantees the replacement is above every prior unread,
  // awareness and mention cursor, including on clients reconnecting later.
});
