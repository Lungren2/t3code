import { GroupChatMessage, groupChatKey, type GroupChatRoom } from "@t3tools/contracts/groupChat";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(GroupChatMessage));
const windowSize = 128;
const replyLimit = 6;

// A busy room can push a direct reply beyond the discussion preview.
export const latestSharedReply = Effect.fn("GroupDiscussion.latestSharedReply")(function* (
  sql: SqlClient.SqlClient,
  room: GroupChatRoom,
  focus: GroupChatMessage,
  before = Number.MAX_SAFE_INTEGER,
) {
  if (!("groupId" in room) || (!focus.mentionAll && focus.mentions.length < 2)) return;
  const [row] = yield* sql<{ payload: string; seq: number }>`
    SELECT seq,payload FROM group_chat_messages
    WHERE room=${groupChatKey(room)} AND seq>${focus.seq} AND seq<${before}
      AND json_extract(payload,'$.reply.id')=${focus.id}
    ORDER BY seq DESC LIMIT 1`;
  if (row) return { ...(yield* decode(row.payload)), seq: row.seq };
});

// The caller has already authorized the focus. Following links must not advance
// awareness or create receipts, even when a reply contains the full text.
export const groupFollowUps = Effect.fn("GroupDiscussion.followUps")(function* (
  sql: SqlClient.SqlClient,
  room: GroupChatRoom,
  focus: GroupChatMessage,
) {
  const key = groupChatKey(room);
  // Bound the indexed scan before matching links. Siblings count only when
  // their common parent belongs to this room, not a quoted private exchange.
  const rows = yield* sql<{
    id: string;
    replyTo: string | null;
    seq: number;
    parent: string | null;
  }>`
    SELECT id,seq,json_extract(payload,'$.reply.id') AS replyTo,
      (SELECT p.id FROM group_chat_messages p WHERE p.room=${key}
        AND p.id=${focus.reply?.id ?? null} AND p.seq<${focus.seq}) AS parent
    FROM group_chat_messages WHERE room=${key} AND seq>${focus.seq}
    ORDER BY seq DESC LIMIT ${windowSize + 1}`;
  const linked = new Set([focus.id]);
  if (rows[0]?.parent) linked.add(rows[0].parent);
  const replies: number[] = [];
  for (const row of rows.slice(0, windowSize).reverse()) {
    if (!row.replyTo || !linked.has(row.replyTo)) continue;
    linked.add(row.id);
    replies.push(row.seq);
  }
  const selected = replies.slice(-replyLimit);
  const bodies = selected.length
    ? yield* sql<{ seq: number; payload: string }>`
      SELECT seq,payload FROM group_chat_messages
      WHERE room=${key} AND seq IN ${sql.in(selected)} ORDER BY seq`
    : [];
  return {
    messages: yield* Effect.forEach(bodies, (row) =>
      Effect.map(decode(row.payload), (message) => ({ ...message, seq: row.seq })),
    ),
    ...(replies.length > replyLimit && { omittedInWindow: replies.length - replyLimit }),
    ...(rows.length > windowSize && {
      incomplete: `Only the latest ${windowSize} later room messages were searched; earlier links may be missing.`,
    }),
  };
});
