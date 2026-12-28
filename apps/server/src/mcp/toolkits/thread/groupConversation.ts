import { GroupChatMessage, groupChatKey, type GroupChatRoom } from "@t3tools/contracts/groupChat";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { GROUP_READ_PREVIEW_CHARS } from "../../../orchestration-v2/GroupChatReads.ts";
import { groupFollowUps, latestSharedReply } from "../../../orchestration-v2/GroupDiscussion.ts";

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(GroupChatMessage));

export function statementPreview({
  text,
  sourceMessageId,
}: {
  text: string;
  sourceMessageId: string;
}) {
  return {
    quote: text.slice(0, 160),
    sourceMessageId,
    ...(text.length > 160 && { truncated: true }),
  };
}

export function chatMessage(m: GroupChatMessage, mode: "list" | "full" | "reply") {
  const full = mode === "full";
  return {
    id: m.id,
    handoffScope: m.handoffScope,
    introduction: m.introduction,
    exampleIds: m.exampleIds,
    output:
      m.output?.kind === "html"
        ? { kind: "html", title: m.output.title }
        : m.output
          ? { kind: "plan", markdown: full ? m.output.markdown : undefined }
          : undefined,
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
  const { messages, ...coverage } = yield* groupFollowUps(sql, room, focus);
  const latest = yield* latestSharedReply(sql, room, focus);
  return {
    ...(latest && {
      replyAfter: latest.id,
      guidance:
        "Check the latest direct reply. If you still have something to add, pass replyAfter unchanged when posting to this message.",
      ...(!messages.some((m) => m.id === latest.id) && {
        latestDirectReply: chatMessage(latest, "reply"),
      }),
    }),
    parent: parent ? chatMessage(yield* decode(parent.payload), "full") : undefined,
    ...(parentId && !parent && { parentUnavailable: true }),
    laterReplies: messages.map((message) => chatMessage(message, "reply")),
    ...coverage,
  };
});
