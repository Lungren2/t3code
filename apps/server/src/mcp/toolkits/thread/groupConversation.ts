import { GroupChatMessage, groupChatKey, type GroupChatRoom } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { GROUP_READ_PREVIEW_CHARS } from "../../../orchestration-v2/GroupChatReads.ts";

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(GroupChatMessage));
const windowSize = 128;
const replyLimit = 6;

export function chatMessage(m: GroupChatMessage, mode: "list" | "full" | "reply") {
  const full = mode === "full";
  return {
    id: m.id,
    handoffScope: m.handoffScope,
    introduction: m.introduction,
    exampleIds: m.exampleIds,
    author: m.author.title.slice(0, 80),
    ...(mode !== "list" && {
      authorKind: m.author.threadId === null ? "human" : "agent",
      authorThreadId: m.author.threadId,
    }),
    text: full ? m.text : m.text.slice(0, GROUP_READ_PREVIEW_CHARS),
    ...(m.attachments?.length ? { images: m.attachments.length } : {}),
    ...(m.text.length > GROUP_READ_PREVIEW_CHARS && !full ? { truncated: true } : {}),
    replyTo: m.reply?.id,
    forwarded: m.forwarded?.author.title,
    mentions: m.mentionAll ? ["@all"] : m.mentions,
    ...(mode !== "list" && { routedToPin: m.routedToPin }),
    reactions: m.reactions.map((r) => r.emoji).slice(0, 12),
  };
}

// Only after groupChat has authorized and read the focus. Context is not another
// explicit read: never advance catch-up or issue receipts for these excerpts.
export const conversationAround = Effect.fn("mcp.conversationAround")(function* (
  sql: SqlClient.SqlClient,
  room: GroupChatRoom,
  focus: GroupChatMessage,
) {
  const key = groupChatKey(room);
  const [current] = yield* sql`SELECT 1 FROM group_chat_messages
    WHERE room=${key} AND id=${focus.id} AND seq=${focus.seq}`;
  if (!current) return { unavailable: "Message changed during read." };
  const parentId = focus.reply?.id;
  const [parent] = parentId
    ? yield* sql<{ payload: string }>`SELECT payload FROM group_chat_messages
    WHERE room=${key} AND id=${parentId} AND seq<${focus.seq}`
    : [];
  // Limit indexed room rows before matching replies. A busy room can have years
  // of unrelated traffic and no index on the reply embedded in the payload.
  const rows = yield* sql<{ id: string; replyTo: string | null; seq: number }>`
    SELECT id,seq,json_extract(payload,'$.reply.id') AS replyTo FROM group_chat_messages
    WHERE room=${key} AND seq>${focus.seq} ORDER BY seq DESC LIMIT ${windowSize + 1}`;
  const linked = new Set([focus.id]);
  if (parent && parentId) linked.add(parentId);
  const replies: number[] = [];
  for (const row of rows.slice(0, windowSize).reverse()) {
    if (!row.replyTo || !linked.has(row.replyTo)) continue;
    linked.add(row.id);
    replies.push(row.seq);
  }
  const selected = replies.slice(-replyLimit);
  const bodies = selected.length
    ? yield* sql<{ payload: string }>`
    SELECT payload FROM group_chat_messages WHERE room=${key} AND seq IN ${sql.in(selected)} ORDER BY seq`
    : [];
  return {
    parent: parent ? chatMessage(yield* decode(parent.payload), "full") : undefined,
    ...(parentId && !parent && { parentUnavailable: true }),
    laterReplies: yield* Effect.forEach(bodies, (row) =>
      Effect.map(decode(row.payload), (m) => chatMessage(m, "reply")),
    ),
    ...(replies.length > replyLimit && { omittedInWindow: replies.length - replyLimit }),
    ...(rows.length > windowSize && {
      incomplete: `Only the latest ${windowSize} later room messages were searched; earlier links may be missing.`,
    }),
  };
});
