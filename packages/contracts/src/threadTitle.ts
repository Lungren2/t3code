import * as Schema from "effect/Schema";

import {
  CommandId,
  IsoDateTime,
  NonNegativeInt,
  RunId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

export const ThreadTitleMode = Schema.Literals(["automatic", "suggested", "fixed"]);
export type ThreadTitleMode = typeof ThreadTitleMode.Type;

const singleLine = TrimmedNonEmptyString.check(
  Schema.isPattern(/^[^\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]+$/u),
);
const responsibility = singleLine.check(Schema.isMaxLength(80));
const activity = singleLine.check(Schema.isMaxLength(120));

export const ThreadTitlePolicy = Schema.Struct({
  mode: ThreadTitleMode,
  revision: NonNegativeInt,
  suggestion: Schema.optional(responsibility),
  undoTitle: Schema.optional(TrimmedNonEmptyString),
  activity: Schema.optional(activity),
});
export type ThreadTitlePolicy = typeof ThreadTitlePolicy.Type;

export function threadTitlePolicyOf(thread: {
  readonly titlePolicy?: ThreadTitlePolicy | undefined;
  readonly titleRenamed?: boolean | undefined;
}): ThreadTitlePolicy {
  return thread.titlePolicy ?? { mode: thread.titleRenamed ? "fixed" : "automatic", revision: 0 };
}

export const ThreadTitlePolicyChange = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("mode"),
    expectedRevision: NonNegativeInt,
    mode: ThreadTitleMode,
  }),
  Schema.Struct({
    action: Schema.Literals(["accept", "decline", "undo", "clearActivity"]),
    expectedRevision: NonNegativeInt,
  }),
  Schema.Struct({
    action: Schema.Literal("report"),
    expectedRevision: NonNegativeInt,
    runId: RunId,
    title: Schema.optional(responsibility),
    activity: Schema.optional(Schema.NullOr(activity)),
  }),
]);
export type ThreadTitlePolicyChange = typeof ThreadTitlePolicyChange.Type;

export const ThreadTitleRegeneration = Schema.Struct({
  requestId: CommandId,
  startedAt: IsoDateTime,
});
export type ThreadTitleRegeneration = typeof ThreadTitleRegeneration.Type;

export const ThreadTitleRegenerationStatus = Schema.Literals(["renamed", "unchanged", "failed"]);
export type ThreadTitleRegenerationStatus = typeof ThreadTitleRegenerationStatus.Type;

export const ThreadTitleRegenerationOutcome = Schema.Struct({
  status: ThreadTitleRegenerationStatus,
  message: Schema.optional(Schema.String),
});
export type ThreadTitleRegenerationOutcome = typeof ThreadTitleRegenerationOutcome.Type;

export const LastThreadTitleRegeneration = Schema.Struct({
  ...ThreadTitleRegenerationOutcome.fields,
  requestId: CommandId,
  completedAt: IsoDateTime,
});
export type LastThreadTitleRegeneration = typeof LastThreadTitleRegeneration.Type;
