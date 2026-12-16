import * as Schema from "effect/Schema";
import {
  NonNegativeInt,
  PositiveInt,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ChatImageAttachment, PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "./chatAttachment.ts";

const Id = TrimmedNonEmptyString.check(Schema.isMaxLength(160));
export const GROUP_CHAT_MESSAGE_MAX_CHARS = 8000;
const Text = TrimmedNonEmptyString.check(Schema.isMaxLength(GROUP_CHAT_MESSAGE_MAX_CHARS));
const Images = Schema.Array(ChatImageAttachment).check(
  Schema.isMaxLength(PROVIDER_SEND_TURN_MAX_ATTACHMENTS),
);
export const GroupChatRoom = Schema.Union([
  Schema.Struct({ groupId: Id }),
  Schema.Struct({ threadId: ThreadId }),
]);
export type GroupChatRoom = typeof GroupChatRoom.Type;
export function groupChatKey(room: GroupChatRoom) {
  return "groupId" in room ? "group:" + room.groupId : "thread:" + room.threadId;
}
const Author = Schema.Struct({ threadId: Schema.NullOr(ThreadId), title: Schema.String });
const Excerpt = Schema.Struct({ id: Id, author: Author, text: Schema.String });
export const GroupChatReaction = Schema.Struct({ author: Author, emoji: Schema.String });
const Reference = Schema.Struct({ room: GroupChatRoom, id: Id });
export const GroupChatMentions = Schema.Array(ThreadId).check(Schema.isMaxLength(8));
export const GROUP_CHAT_MAX_INLINE_MENTIONS = 32;
/** UTF-16 [start, end) in the trimmed message, including @. A null target is @all. */
export const GroupChatInlineMention = Schema.Struct({
  start: NonNegativeInt,
  end: PositiveInt,
  threadId: Schema.NullOr(ThreadId),
});
export type GroupChatInlineMention = typeof GroupChatInlineMention.Type;
const InlineMentions = Schema.Array(GroupChatInlineMention).check(
  Schema.isMaxLength(GROUP_CHAT_MAX_INLINE_MENTIONS),
);
export const GroupChatMessage = Schema.Struct({
  id: Id,
  seq: Schema.Number,
  author: Author,
  text: Text,
  attachments: Schema.optional(Images),
  imageOnly: Schema.optional(Schema.Literal(true)),
  at: Schema.Number,
  mentions: GroupChatMentions,
  inlineMentions: Schema.optional(InlineMentions),
  mentionAll: Schema.optional(Schema.Literal(true)),
  mentionOnly: Schema.optional(Schema.Literal(true)),
  reply: Schema.optional(Excerpt),
  forwarded: Schema.optional(Schema.Struct({ id: Id, author: Author })),
  reactions: Schema.Array(GroupChatReaction),
  undelivered: Schema.Array(ThreadId),
  // Only returned to the human client. Omitted on older servers.
  seenBy: Schema.optional(Schema.Array(ThreadId)),
});
export type GroupChatMessage = typeof GroupChatMessage.Type;
export const GroupChatEditPreview = Schema.Struct({
  token: Id,
  messageCount: PositiveInt,
  threads: Schema.Array(
    Schema.Struct({ threadId: ThreadId, title: Schema.String, turnCount: NonNegativeInt }),
  ),
});
export type GroupChatEditPreview = typeof GroupChatEditPreview.Type;
export const GroupWorkKind = Schema.Literals(["task", "decision", "constraint"]);
export type GroupWorkKind = typeof GroupWorkKind.Type;
export const GroupWorkStatus = Schema.Literals([
  "open",
  "working",
  "blocked",
  "ready",
  "accepted",
  "stale",
]);
export type GroupWorkStatus = typeof GroupWorkStatus.Type;
const Dependencies = Schema.Array(Id).check(Schema.isMaxLength(20));
const Detail = TrimmedNonEmptyString.check(Schema.isMaxLength(512));
const Evidence = Schema.Array(Detail).check(Schema.isMaxLength(12));
export const GroupWorkItem = Schema.Struct({
  id: Id,
  kind: Schema.optional(GroupWorkKind),
  title: Id,
  ownerId: Schema.NullOr(ThreadId),
  status: GroupWorkStatus,
  dependencies: Dependencies,
  evidence: Evidence,
  sourceMessageId: Schema.NullOr(Id),
  blocker: Schema.NullOr(Detail),
  revision: PositiveInt,
});
export type GroupWorkItem = typeof GroupWorkItem.Type;
export const GROUP_WORK_MAX_ITEMS = 100;
export const GroupWork = Schema.Struct({
  revision: NonNegativeInt,
  coordinatorId: Schema.NullOr(ThreadId),
  paused: Schema.Boolean,
  items: Schema.Array(GroupWorkItem).check(Schema.isMaxLength(GROUP_WORK_MAX_ITEMS)),
});
export type GroupWork = typeof GroupWork.Type;
const workFields = {
  id: Id,
  ownerId: Schema.optional(Schema.NullOr(ThreadId)),
  sourceMessageId: Schema.optional(Schema.NullOr(Id)),
  dependencies: Schema.optional(Dependencies),
};
export const GroupWorkChange = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("coordinator"),
    threadId: Schema.NullOr(ThreadId),
    paused: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("create"),
    ...workFields,
    title: Id,
    kind: Schema.optional(GroupWorkKind),
  }),
  Schema.Struct({
    type: Schema.Literal("update"),
    ...workFields,
    title: Schema.optional(Id),
    status: Schema.optional(GroupWorkStatus),
    blocker: Schema.optional(Schema.NullOr(Detail)),
    evidence: Schema.optional(Evidence),
  }),
  Schema.Struct({ type: Schema.Literal("remove"), id: Id }),
]);
export type GroupWorkChange = typeof GroupWorkChange.Type;
export const GroupChatInput = Schema.Struct({
  room: GroupChatRoom,
  action: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("work"),
      revision: Schema.optional(NonNegativeInt),
      change: Schema.optional(GroupWorkChange),
    }),
    Schema.Struct({
      type: Schema.Literal("receipts"),
      seqs: Schema.Array(PositiveInt).check(Schema.isMaxLength(200)),
    }),
    Schema.Struct({
      type: Schema.Literal("read"),
      before: Schema.optional(Schema.Number),
      messageId: Schema.optional(Id),
      omitWork: Schema.optional(Schema.Boolean),
    }),
    Schema.Struct({
      type: Schema.Literal("previewEdit"),
      id: Id,
    }),
    Schema.Struct({
      type: Schema.Literal("post"),
      edit: Schema.optional(Schema.Struct({ id: Id, token: Id })),
      id: Id,
      text: Schema.Union([Text, Schema.Literal("")]),
      attachments: Schema.optional(Images),
      reply: Schema.optional(Reference),
      mentions: Schema.Union([GroupChatMentions, Schema.Literal("all")]),
      inlineMentions: Schema.optional(InlineMentions),
    }),
    Schema.Struct({
      type: Schema.Literal("forward"),
      id: Id,
      source: Reference,
      // Older clients explicitly promise a text-only forward.
      includeImages: Schema.optional(Schema.Literal(true)),
    }),
    Schema.Struct({
      type: Schema.Literal("share"),
      id: Id,
      text: Text,
      threadId: ThreadId,
      messageId: Id,
      user: Schema.Boolean,
    }),
    Schema.Struct({
      type: Schema.Literal("react"),
      id: Id,
      emoji: Schema.NullOr(TrimmedNonEmptyString.check(Schema.isMaxLength(32))),
    }),
  ]),
});
export type GroupChatInput = typeof GroupChatInput.Type;
export const GroupChatResult = Schema.Struct({
  work: Schema.optional(GroupWork),
  receipts: Schema.optional(
    Schema.Array(Schema.Struct({ seq: PositiveInt, seenBy: Schema.Array(ThreadId) })),
  ),
  editPreview: Schema.optional(GroupChatEditPreview),
  members: Schema.optional(Schema.Array(Schema.Struct({ id: ThreadId, title: Schema.String }))),
  messages: Schema.Array(GroupChatMessage),
  more: Schema.Boolean,
});
export type GroupChatResult = typeof GroupChatResult.Type;
export const GroupChatHeads = Schema.Array(
  Schema.Struct({
    room: Schema.String,
    last: Schema.Number,
    version: Schema.Number,
    receiptVersion: Schema.optional(NonNegativeInt),
    workRevision: Schema.optional(NonNegativeInt),
    rewindSeq: Schema.optional(PositiveInt),
    // Transient provider acceptances, not messages. Match against the live thread shell.
    responding: Schema.optional(Schema.Array(Schema.Struct({ threadId: ThreadId, runId: RunId }))),
    // Only shared rooms have previews. Older hosts still send just the counters.
    preview: Schema.optional(
      Schema.Struct({
        sender: Schema.NullOr(Schema.String),
        text: Schema.String,
        byThread: Schema.Record(Schema.String, Schema.String),
      }),
    ),
  }),
);
export class GroupChatError extends Schema.TaggedError<GroupChatError>()("GroupChatError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
