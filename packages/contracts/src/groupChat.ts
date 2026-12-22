import * as Schema from "effect/Schema";
import {
  NonNegativeInt,
  PositiveInt,
  RunId,
  TurnItemId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import {
  ChatFileAttachment,
  ChatImageAttachment,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
} from "./chatAttachment.ts";
import { ModelSelection } from "./modelSelection.ts";
import { RuntimeMode } from "./providerPolicy.ts";

const Id = TrimmedNonEmptyString.check(Schema.isMaxLength(160));
export const GROUP_CHAT_MESSAGE_MAX_CHARS = 8000;
const Text = TrimmedNonEmptyString.check(Schema.isMaxLength(GROUP_CHAT_MESSAGE_MAX_CHARS));
export const GroupVoiceNote = Schema.Struct({
  attachment: ChatFileAttachment.check(
    Schema.makeFilter(
      (file) => file.mimeType === "audio/wav" && file.sizeBytes > 44 && file.sizeBytes <= 9_600_044,
    ),
  ),
  durationMs: PositiveInt.check(Schema.isLessThanOrEqualTo(300_000)),
  peaks: Schema.Array(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }))).check(
    Schema.isMinLength(36),
    Schema.isMaxLength(36),
  ),
  transcript: Text,
});
export type GroupVoiceNote = typeof GroupVoiceNote.Type;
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
const Excerpt = Schema.Struct({
  id: Id,
  author: Author,
  text: Schema.String,
  voiceDurationMs: Schema.optional(PositiveInt),
});
export const GroupChatReaction = Schema.Struct({ author: Author, emoji: Schema.String });
const Reference = Schema.Struct({ room: GroupChatRoom, id: Id });
export const GroupChatMentions = Schema.Array(ThreadId).check(Schema.isMaxLength(8));
export const GroupIntroductionExamples = Schema.Array(Id).check(Schema.isMaxLength(3));
const Introduction = Schema.Struct({
  threadId: ThreadId,
  name: TrimmedNonEmptyString,
  status: Schema.Literals(["waiting", "guided", "independent", "missed"]),
});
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
export function groupPinStatus(target: {
  settledAt?: unknown;
  settledOverride?: string | null | undefined;
  activeRunId?: string | null | undefined;
  pendingRuntimeRequest?: unknown;
  blockedOnThreadWait?: boolean | undefined;
  activityRunStatus?: string | null | undefined;
  pendingBackgroundTasks?: readonly unknown[] | undefined;
  runningSubagentCount?: number | undefined;
  snoozedAt?: unknown;
  status?: string | undefined;
}) {
  if (target.settledAt || target.settledOverride === "settled") return "settled";
  return target.activeRunId ||
    target.pendingRuntimeRequest ||
    target.blockedOnThreadWait ||
    target.activityRunStatus ||
    target.pendingBackgroundTasks?.length ||
    target.runningSubagentCount ||
    target.snoozedAt ||
    target.status === "queued" ||
    target.status === "waiting" ||
    target.status === "preparing" ||
    target.status === "starting" ||
    target.status === "running"
    ? "busy"
    : "idle";
}

// Only resolved, displayable output crosses the room boundary. Never transport a tool
// payload, thread capability, or MCP app bridge with a post.
export const GroupMessageOutput = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("plan"), markdown: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("html"),
    attachmentId: Schema.String,
    title: Schema.String,
    height: Schema.Number,
    heights: Schema.optionalKey(Schema.Array(Schema.Tuple([Schema.Number, Schema.Number]))),
  }),
]);
export type GroupMessageOutput = typeof GroupMessageOutput.Type;
export const GroupChatMessage = Schema.Struct({
  output: Schema.optional(GroupMessageOutput),
  voice: Schema.optional(GroupVoiceNote),
  id: Id,
  seq: Schema.Number,
  author: Author,
  text: Text,
  attachments: Schema.optional(Images),
  imageOnly: Schema.optional(Schema.Literal(true)),
  at: Schema.Number,
  mentions: GroupChatMentions,
  handoffScope: Schema.optional(Id),
  routedToPin: Schema.optional(ThreadId),
  introduction: Schema.optional(Introduction),
  exampleIds: Schema.optional(GroupIntroductionExamples),
  inlineMentions: Schema.optional(InlineMentions),
  mentionAll: Schema.optional(Schema.Literal(true)),
  mentionOnly: Schema.optional(Schema.Literal(true)),
  reply: Schema.optional(Excerpt),
  forwarded: Schema.optional(Schema.Struct({ id: Id, author: Author })),
  reactions: Schema.Array(GroupChatReaction),
  undelivered: Schema.Array(ThreadId),
  notificationFailures: Schema.optional(
    Schema.Array(
      Schema.Struct({
        threadId: ThreadId,
        reason: Schema.Literals(["unavailable", "permissions", "duplicate", "failed"]),
      }),
    ),
  ),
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
export const GroupCoordination = Schema.Struct({
  mode: Schema.Literals(["passive", "assisted", "autonomous"]),
  paused: Schema.Boolean,
  dailyLimit: PositiveInt.check(Schema.isLessThanOrEqualTo(100)),
  maxParallel: PositiveInt.check(Schema.isLessThanOrEqualTo(5)),
});
export type GroupCoordination = typeof GroupCoordination.Type;
export const DEFAULT_GROUP_COORDINATION: GroupCoordination = {
  mode: "passive",
  paused: false,
  dailyLimit: 6,
  maxParallel: 1,
};
export const GroupWorkRequest = Schema.Struct({
  sourceMessageId: Id,
  state: Schema.Literals(["pending", "planning", "proposed", "approved", "dismissed", "failed"]),
  reason: Schema.optional(Detail),
  key: Schema.optional(Detail),
  itemIds: Schema.optional(Schema.Array(Id).check(Schema.isMaxLength(6))),
  requiresApproval: Schema.optional(Schema.Boolean),
});
export type GroupWorkRequest = typeof GroupWorkRequest.Type;
export const GroupWorkActivation = Schema.Struct({
  key: Detail,
  messageId: Schema.optional(TrimmedNonEmptyString),
  state: Schema.Literals(["queued", "starting", "started", "deferred", "failed", "finished"]),
  reason: Schema.optional(Detail),
});
export type GroupWorkActivation = typeof GroupWorkActivation.Type;
export const GroupWorkItem = Schema.Struct({
  id: Id,
  kind: Schema.optional(GroupWorkKind),
  title: Id,
  ownerId: Schema.NullOr(ThreadId),
  status: GroupWorkStatus,
  dependencies: Dependencies,
  // Legacy text is an observation, never a runtime receipt.
  evidence: Evidence,
  imageReceipt: Schema.optional(
    Schema.Struct({ messageId: Id, seq: PositiveInt, submittedRevision: PositiveInt }),
  ),
  review: Schema.optional(
    Schema.Struct({ reviewer: ThreadId, observation: Detail, reviewedRevision: PositiveInt }),
  ),

  sourceMessageId: Schema.NullOr(Id),
  blocker: Schema.NullOr(Detail),
  activation: Schema.optional(GroupWorkActivation),
  revision: PositiveInt,
});
export type GroupWorkItem = typeof GroupWorkItem.Type;
export const GROUP_WORK_MAX_ITEMS = 100;
export const GroupWork = Schema.Struct({
  revision: NonNegativeInt,
  coordination: Schema.optional(GroupCoordination),
  requests: Schema.optional(Schema.Array(GroupWorkRequest).check(Schema.isMaxLength(100))),
  pinnedThreadId: Schema.optional(Schema.NullOr(ThreadId)),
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
  Schema.Struct({ type: Schema.Literal("pin"), threadId: Schema.NullOr(ThreadId) }),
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
    imageMessageId: Schema.optional(Id),
    reviewObservation: Schema.optional(Detail),
  }),
  Schema.Struct({ type: Schema.Literal("remove"), id: Id }),
  Schema.Struct({ type: Schema.Literal("coordination"), config: GroupCoordination }),
  Schema.Struct({
    type: Schema.Literal("reviewPlan"),
    sourceMessageId: Id,
    action: Schema.Literals(["approve", "dismiss", "retry"]),
  }),
  Schema.Struct({
    type: Schema.Literal("activation"),
    id: Id,
    action: Schema.Literals(["queue", "cancel"]),
  }),
]);
export type GroupWorkChange = typeof GroupWorkChange.Type;
export const ChatFavorite = Schema.Struct({
  voice: Schema.optional(GroupVoiceNote),
  seq: PositiveInt,
  source: GroupChatRoom,
  messageId: TrimmedNonEmptyString,
  author: Author,
  text: Schema.String,
  attachments: Schema.optional(Images),
  userSaved: Schema.Boolean,
  agentSaved: Schema.Boolean,
  savedAt: NonNegativeInt,
});
export type ChatFavorite = typeof ChatFavorite.Type;
const BriefingPreferences = Schema.optional(Schema.String.check(Schema.isMaxLength(600)));
export const ChapterDiagram = Schema.Struct({
  caption: TrimmedNonEmptyString.check(Schema.isMaxLength(160)),
  steps: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(72))).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(4),
  ),
});
export const GroupBriefing = Schema.Struct({
  throughSeq: NonNegativeInt,
  sections: Schema.Array(
    Schema.Struct({
      text: TrimmedNonEmptyString.check(Schema.isMaxLength(960)),
      sourceIds: Schema.Array(Id).check(Schema.isMaxLength(6)),
      commits: Schema.optional(
        Schema.Array(
          Schema.Struct({ project: Schema.String, hash: Schema.String, subject: Schema.String }),
        ).check(Schema.isMaxLength(6)),
      ),
      diagram: Schema.optional(ChapterDiagram),
      figureId: Schema.optional(Id),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
});
export type GroupBriefing = typeof GroupBriefing.Type;
export const GroupChatInput = Schema.Struct({
  room: GroupChatRoom,
  action: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("briefing"),
      since: NonNegativeInt,
      preferences: BriefingPreferences,
      today: Schema.optional(NonNegativeInt),
      yesterday: Schema.optional(NonNegativeInt),
    }),
    Schema.Struct({
      type: Schema.Literal("favorite"),
      id: TrimmedNonEmptyString,
      saved: Schema.Boolean,
    }),
    Schema.Struct({ type: Schema.Literal("favorites"), before: Schema.optional(PositiveInt) }),
    Schema.Struct({ type: Schema.Literal("favoriteIds") }),
    Schema.Struct({ type: Schema.Literal("removeFavorite"), seq: PositiveInt }),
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
      briefingSince: Schema.optional(NonNegativeInt),
      briefingPreferences: BriefingPreferences,
      briefingToday: Schema.optional(NonNegativeInt),
      briefingYesterday: Schema.optional(NonNegativeInt),
    }),
    Schema.Struct({
      type: Schema.Literal("previewEdit"),
      id: Id,
    }),
    Schema.Struct({
      type: Schema.Literal("introduce"),
      id: Id,
      text: Text,
      threadId: ThreadId,
      guideId: Schema.NullOr(ThreadId),
      create: Schema.optional(
        Schema.Struct({
          source: ThreadId,
          modelSelection: ModelSelection,
          runtimeMode: RuntimeMode,
        }),
      ),
    }),
    Schema.Struct({
      type: Schema.Literal("post"),
      shareItemId: Schema.optional(TurnItemId),
      // The pin shown at submit time; null is an intentional post without a wake.
      expectedPin: Schema.optional(Schema.NullOr(ThreadId)),
      voice: Schema.optional(GroupVoiceNote),
      exampleIds: Schema.optional(GroupIntroductionExamples),
      handoffScope: Schema.optional(Id),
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
      includeVoice: Schema.optional(Schema.Literal(true)),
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
  voiceNotes: Schema.optional(Schema.Literal(true)),
  briefingHasCommits: Schema.optional(Schema.Boolean),
  briefingPartial: Schema.optional(Schema.Boolean),
  briefingSupported: Schema.optional(Schema.Boolean),
  briefing: Schema.optional(GroupBriefing),
  favorites: Schema.optional(Schema.Array(ChatFavorite)),
  favoriteIds: Schema.optional(Schema.Array(Schema.String)),
  work: Schema.optional(GroupWork),
  receipts: Schema.optional(
    Schema.Array(Schema.Struct({ seq: PositiveInt, seenBy: Schema.Array(ThreadId) })),
  ),
  editPreview: Schema.optional(GroupChatEditPreview),
  members: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: ThreadId,
        title: Schema.String,
        responsibility: Schema.optional(
          Schema.Struct({
            text: Text,
            sourceMessageId: Id,
            response: Schema.optional(Schema.Struct({ text: Text, sourceMessageId: Id })),
          }),
        ),
      }),
    ),
  ),
  followUps: Schema.optional(Schema.Array(GroupChatMessage).check(Schema.isMaxLength(6))),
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
    favoriteVersion: Schema.optional(NonNegativeInt),
    pinnedThreadId: Schema.optional(Schema.NullOr(ThreadId)),
    introducing: Schema.optional(Schema.Array(ThreadId)),
    workRevision: Schema.optional(NonNegativeInt),
    rewindSeq: Schema.optional(PositiveInt),
    // Transient provider acceptances, not messages. Match against the live thread shell.
    responding: Schema.optional(Schema.Array(Schema.Struct({ threadId: ThreadId, runId: RunId }))),
    // Only shared rooms have previews. Older hosts still send just the counters.
    preview: Schema.optional(
      Schema.Struct({
        at: Schema.optional(NonNegativeInt),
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
