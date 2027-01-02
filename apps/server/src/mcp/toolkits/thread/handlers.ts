import { graphemePrefixByCodePoints } from "@t3tools/shared/graphemes";

import {
  type CommandId,
  MessageId,
  type RuntimeRequestId,
  ThreadId,
  type RunId,
} from "@t3tools/contracts/baseSchemas";
import { type GroupWorkChange } from "@t3tools/contracts/groupChat";
import { type ProviderUserInputAnswers } from "@t3tools/contracts/providerPolicy";
import { threadTitlePolicyOf } from "@t3tools/contracts/threadTitle";
import { type OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { type OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { INDEFINITE_SNOOZE_UNTIL } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { GROUP_READ_PREVIEW_CHARS } from "../../../orchestration-v2/GroupChatReads.ts";
import { chatMessage, conversationAround, statementPreview } from "./groupConversation.ts";
import { groupChat } from "../../../orchestration-v2/GroupChat.ts";
import { memberAddresses } from "../memberAddress.ts";
import { sidebarContext } from "../conversationContext.ts";
import { changeThreadTitlePolicy } from "../../../orchestration-v2/ThreadTitlePolicy.ts";
import { fencingLinkOrigin } from "../../linkOrigin.ts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { findProviderModel } from "@t3tools/shared/listedModels";
import { findProviderOptionConflict, modelSelectionCommandType } from "@t3tools/shared/model";
import { topOfPinnedRunOrderKey } from "@t3tools/shared/pinOrderKey";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import {
  dispatchFailure,
  newCommandId,
  readCaller,
  readThread,
  unavailable,
} from "../../threadAccess.ts";
import { providerOptionDescriptors, refuseAgentModePick } from "../../delegatedTaskModes.ts";
import { firstLineTitle } from "../../firstLineTitle.ts";
import { assertNotLinked } from "../../linkOrigin.ts";
import * as CaptainClaims from "../../../peer/CaptainClaims.ts";
import * as RemoteDelegation from "../../../peer/RemoteDelegation.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import { withVisibleDel } from "../../../orchestration-v2/ContextHandoffDelivery.ts";
import type * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadMessageIntake from "../../../orchestration-v2/ThreadMessageIntake.ts";
import * as ThreadSearch from "../../../orchestration-v2/ThreadSearch.ts";
import * as ScheduledTasks from "../../../scheduledTasks/ScheduledTaskService.ts";
import { queuedRunsInDeliveryOrder } from "../../../orchestration-v2/QueuedRunOrder.ts";
import { rejectionText } from "../../../orchestration-v2/runOutput.ts";
import { ThreadToolkit } from "./tools.ts";

function cutQueuedText(text: string, limit: number) {
  const kept = graphemePrefixByCodePoints(text, limit);
  return { text: kept, truncated: kept.length < text.length };
}

export function queueEntry(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
  runId: RunId,
  limit: number,
) {
  const run = projection.runs.find((run) => run.id === runId && run.status === "queued");
  const message = projection.messages.find((message) => message.id === run?.userMessageId);
  if (run === undefined || message === undefined) return undefined;
  return { queuedRunId: run.id, ...cutQueuedText(withVisibleDel(message.text), limit) };
}
const dispatch = Effect.fn("mcp.dispatchThreadCommand")(function* (
  threadId: ThreadId | undefined,
  command: (common: { commandId: CommandId; threadId: ThreadId }) => OrchestrationV2Command,
) {
  const { threads, projection } = yield* readThread(threadId);
  const result = yield* threads
    .dispatch(command({ commandId: yield* newCommandId(), threadId: projection.thread.id }))
    .pipe(Effect.mapError(dispatchFailure));
  return { sequence: result.sequence };
});

/**
 * Places an agent pin at the top of the Pinned section, as a client pin is placed.
 * Without a key the sidebar sorts the pin below every keyed pin. Ordering is
 * best effort: if the index cannot be read, the pin still lands, keyless.
 */
const topOfPinnedRunKey = Effect.fn("mcp.topOfPinnedRunKey")(function* (
  threads: Pick<ThreadManagement.ThreadManagementService["Service"], "listActiveShellIndex">,
) {
  const index = yield* threads.listActiveShellIndex().pipe(Effect.orElseSucceed(() => null));
  if (index === null) return undefined;
  const pinnedKeys = index.flatMap((entry) => (entry.pinnedAt == null ? [] : [entry.pinOrderKey]));
  return topOfPinnedRunOrderKey(pinnedKeys) ?? undefined;
});

const decodeQuotedQuestionId = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.String));

function unwrapQuotedQuestionId(key: string, questionIds: ReadonlySet<string>): string | undefined {
  if (key.length < 2 || !key.startsWith('"') || !key.endsWith('"')) return undefined;
  const parsed = decodeQuotedQuestionId(key);
  if (Option.isSome(parsed) && questionIds.has(parsed.value)) {
    return parsed.value;
  }
  const stripped = key.slice(1, -1);
  return questionIds.has(stripped) ? stripped : undefined;
}

/**
 * Some MCP tool-call harnesses (such as Antigravity/Gemini) wrap non-identifier object keys
 * like `"0"` or full-sentence question IDs in literal double quotes (`"\"0\""`).
 * When a key does not match a pending question ID directly, unwrap one pair of quotes if doing so
 * unambiguously matches a question ID not already answered directly.
 */
export function normalizeAnswerKeys(
  answers: ProviderUserInputAnswers,
  questionIds: ReadonlySet<string>,
): ProviderUserInputAnswers {
  const remapped = new Map<string, string>();
  const targetCounts = new Map<string, number>();

  for (const key of Object.keys(answers)) {
    if (questionIds.has(key)) continue;
    const unwrapped = unwrapQuotedQuestionId(key, questionIds);
    if (unwrapped === undefined || Object.hasOwn(answers, unwrapped)) continue;
    remapped.set(key, unwrapped);
    targetCounts.set(unwrapped, (targetCounts.get(unwrapped) ?? 0) + 1);
  }

  if (remapped.size === 0) return answers;

  let changed = false;
  const normalized = Object.fromEntries(
    Object.entries(answers).map(([key, value]) => {
      const target = remapped.get(key);
      if (target !== undefined && targetCounts.get(target) === 1) {
        changed = true;
        return [target, value] as const;
      }
      return [key, value] as const;
    }),
  );
  return changed ? normalized : answers;
}

const readQuestion = Effect.fn("mcp.readQuestion")(function* (input: {
  threadId?: ThreadId | undefined;
  requestId: RuntimeRequestId;
}) {
  const context = yield* readThread(input.threadId, ["runtimeRequests", "turnItems"], {
    turnItemRequestIds: [input.requestId],
  });
  const request = context.projection.runtimeRequests.find(
    (request) => request.id === input.requestId && request.kind === "user_input",
  );
  const item = context.projection.turnItems.find(
    (item) => item.type === "user_input_request" && item.requestId === input.requestId,
  );
  if (request === undefined || item?.type !== "user_input_request")
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "The pending user-input request was not found.",
    });
  if (request.status !== "pending")
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message:
        request.status === "resolved"
          ? "The user-input request was already answered."
          : `The user-input request is no longer pending (${request.status}).`,
    });
  return { ...context, request, item };
});
/** A field the chosen action needs. `null` counts as given, as in `beforeRunId: null`. */
const required = <A>(value: A | undefined, name: string) =>
  value === undefined
    ? Effect.fail(
        new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `This action needs \`${name}\`.`,
        }),
      )
    : Effect.succeed(value);
const writesThread = <P extends { readonly threadId?: ThreadId | undefined }, A, E, R>(
  handle: (params: P) => Effect.Effect<A, E, R>,
) => McpToolAccess.writesThreads((params: P) => [params.threadId], handle);

// The tool is hidden while the setting is off. A call that still arrives is refused here too.
const threadGroupsOn = McpInvocationContext.McpInvocationContext.pipe(
  Effect.flatMap((scope) =>
    scope.threadGroups === true
      ? Effect.void
      : Effect.fail(
          new OrchestratorMcpFailure({
            code: "capability_denied",
            message:
              "Thread groups is off on this machine. The user can turn it on in its Settings → Labs.",
          }),
        ),
  ),
);

const chatJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const localGroupCaller = Effect.fn("mcp.localGroupCaller")(function* () {
  yield* threadGroupsOn;
  const { threads, caller, scope } = yield* readCaller();
  if (!caller || scope.client || caller.archivedAt !== null || fencingLinkOrigin({ scope, caller }))
    return yield* invalid("An active local thread is required.");
  return { threads, caller };
});

export const layer = McpToolAccess.toLayer(ThreadToolkit, {
  t3_thread_report: McpToolAccess.writesThreads(
    () => [undefined],
    (input) =>
      Effect.gen(function* () {
        const { threads, caller } = yield* localGroupCaller();
        if (!caller.group) return yield* invalid("This thread is not in a group.");
        if (input.activity === undefined && input.title === undefined)
          return yield* invalid("Provide a title or activity.");
        const runId = caller.activeRunId;
        const expectedRevision = threadTitlePolicyOf(caller).revision;
        if (!runId || input.context !== sidebarContext(caller.id, runId, expectedRevision))
          return yield* invalid(
            "That sidebar context is stale. Leave the newer activity unchanged.",
          );
        const change = {
          action: "report" as const,
          runId,
          expectedRevision,
          activity: input.activity,
          title: input.title,
        };
        // Never rebase a late reply onto an intervening manual edit. The
        // orchestrator checks these same run and revision values under lock.
        const projected = changeThreadTitlePolicy(caller, change);
        if (typeof projected === "string") return yield* invalid(projected);
        yield* threads
          .dispatch({
            type: "thread.metadata.update",
            commandId: yield* newCommandId(),
            threadId: caller.id,
            titlePolicyChange: change,
          })
          .pipe(Effect.mapError(dispatchFailure));
        return {
          visibility: projected
            ? "Sidebar updated; nobody was messaged. If someone is waiting on a decision, contact them directly."
            : "Sidebar unchanged. No message sent.",
          context: sidebarContext(
            caller.id,
            runId,
            projected?.titlePolicy.revision ?? expectedRevision,
          ),
        };
      }),
  ),
  t3_group_handoff: McpToolAccess.writesThreads(
    () => [undefined],
    (input) =>
      Effect.gen(function* () {
        const { threads, caller } = yield* localGroupCaller();
        if (!caller.group) return yield* invalid("This thread is not in a group.");
        const groupId = caller.group.id;
        const { id, action, text, revision, imageMessageId } = input;
        const sql = yield* SqlClient.SqlClient;
        const request = (change?: GroupWorkChange, expected?: number) =>
          groupChat(
            sql,
            threads,
            {
              room: { groupId },
              action: { type: "work", change, revision: expected },
            },
            caller.id,
          ).pipe(Effect.mapError((e) => invalid(e.message)));
        let change: GroupWorkChange | undefined;
        if (imageMessageId && action !== "ready")
          return yield* invalid("Only ready reports can link an image.");
        if (action !== "inspect") {
          if (revision === undefined || !text)
            return yield* invalid("Inspect first, then provide revision and text.");
          change =
            action === "accept"
              ? { type: "update", id, status: "accepted", reviewObservation: text }
              : action === "blocked"
                ? { type: "update", id, status: "blocked", blocker: text }
                : { type: "update", id, status: "ready", evidence: [text], imageMessageId };
        }
        const result = (yield* request(change, revision)).work;
        const item = result?.items.find((i) => i.id === id);
        if (!item) return yield* invalid("Handoff not found.");
        return {
          message: chatJson({
            id,
            revision: result?.revision,
            ownerId: item.ownerId,
            scope: item.title,
            status: item.status,
            blocker: item.blocker,
            observations: item.evidence,
            sourceMessageId: item.sourceMessageId,
            review: item.review,
            runtime: item.imageReceipt
              ? { ...item.imageReceipt, kind: "shared_image", coverage: "unknown" }
              : null,
          }),
        };
      }),
  ),
  t3_group_chat: McpToolAccess.writesThreads(
    (input) => [...(input.mentions ?? []).filter((id) => id !== "@all"), input.toThreadId],
    (input) =>
      Effect.gen(function* () {
        const { threads, caller } = yield* localGroupCaller();
        const sql = yield* SqlClient.SqlClient;
        const group = caller.group ? { groupId: caller.group.id } : null;
        const room =
          input.room === "inbox" || input.action === "favorites" ? { threadId: caller.id } : group;
        if (!room) return yield* invalid("This thread is not in a group.");
        const apply = (request: Parameters<typeof groupChat>[2]) =>
          groupChat(sql, threads, request, caller.id).pipe(
            Effect.mapError((e) => invalid(e.message)),
          );
        if (input.shareItemId && (input.action !== "post" || input.room === "inbox" || !input.text))
          return yield* invalid("Share an output with a caption in a group post.");
        if (input.handoffScope && (input.action !== "post" || input.room === "inbox"))
          return yield* invalid("Use a group post for a handoff.");
        if (input.action === "favorite" || input.action === "unfavorite") {
          if (!input.messageId) return yield* invalid("Provide the messageId of the response.");
          yield* apply({
            room,
            action: { type: "favorite", id: input.messageId, saved: input.action === "favorite" },
          });
          return {
            message:
              input.action === "favorite" ? "Saved to your thread inbox." : "Removed your star.",
          };
        }
        if (input.action === "favorites") {
          const result = yield* apply({
            room,
            action: { type: "favorites", ...(input.before ? { before: input.before } : {}) },
          });
          const saved = result.favorites ?? [];
          return {
            message: chatJson({
              favorites: saved.map((f) => ({
                messageId: f.messageId,
                room: "groupId" in f.source ? "group" : "inbox",
                author: f.author.title.slice(0, 80),
                text: f.text.slice(0, GROUP_READ_PREVIEW_CHARS),
                truncated: f.text.length > GROUP_READ_PREVIEW_CHARS,
                images: f.attachments?.length,
                starredByYou: f.agentSaved,
              })),
              before: result.more ? saved.at(-1)?.seq : undefined,
            }),
          };
        }
        if (input.action === "read") {
          const read = apply({
            room,
            action: {
              type: "read",
              ...(input.messageId ? { messageId: input.messageId } : {}),
              ...(input.before === undefined ? {} : { before: input.before }),
            },
          });
          const result = yield* read;
          const focus = input.messageId ? result.messages[0] : undefined;
          const conversation = focus
            ? yield* sql.withTransaction(conversationAround(sql, room, focus)).pipe(
                Effect.orElseSucceed(() => ({
                  unavailable: "Could not load surrounding replies.",
                })),
              )
            : undefined;
          const members = result.members ?? [];
          const notes = result.messages;
          const followUp =
            "threadId" in room
              ? "Inbox only. Don't relay private material. Answer the sender directly if they need your decision."
              : conversation &&
                  ("unavailable" in conversation ||
                    "incomplete" in conversation ||
                    "omittedInWindow" in conversation ||
                    "parentUnavailable" in conversation)
                ? "Partial exchange. Check the original and later decisions before acting; don't infer agreement from missing replies."
                : focus
                  ? "Reading doesn't answer the sender. If they need a decision, reply here with replyTo or DM private details."
                  : notes.some((m) => m.text.length > GROUP_READ_PREVIEW_CHARS)
                    ? "Previews only. Read the relevant messageId before acting or answering."
                    : undefined;
          return {
            message: chatJson({
              followUp,
              members: members.slice(0, 30).map(({ id, title, responsibility }) => ({
                id,
                title: title.slice(0, 80),
                ...(responsibility && {
                  responsibility: {
                    request: statementPreview(responsibility),
                    ...(responsibility.response && {
                      memberResponse: statementPreview(responsibility.response),
                    }),
                  },
                }),
              })),
              ...(members.length > 30 && { omittedMembers: members.length - 30 }),
              messages: result.messages.map((m) => chatMessage(m, focus ? "full" : "list")),
              conversation,
              before: result.more ? result.messages[0]?.seq : undefined,
            }),
          };
        }
        if (input.action === "react") {
          if (!input.messageId)
            return yield* invalid("Provide messageId. Omit emoji to remove your reaction.");
          yield* apply({
            room,
            action: { type: "react", id: input.messageId, emoji: input.emoji ?? null },
          });
          return {
            message: "Reaction updated without starting a turn. It doesn't answer a question.",
          };
        }
        const id = yield* newCommandId();
        if (input.action === "forward") {
          if (!group || !input.messageId)
            return yield* invalid("Provide a message from your group or inbox.");
          const dest = input.toThreadId ? { threadId: input.toThreadId } : group;
          if ("groupId" in room === "groupId" in dest)
            return yield* invalid("Choose a different destination.");
          if ("threadId" in dest) {
            const target = yield* threads
              .getThreadShell(dest.threadId)
              .pipe(Effect.mapError(unavailable));
            if (target?.group?.id !== group.groupId)
              return yield* invalid("Choose a member of this group.");
          }
          yield* apply({
            room: dest,
            action: { type: "forward", id, source: { room, id: input.messageId } },
          });
          return {
            message: chatJson({
              id,
              forwardedTo: "groupId" in dest ? "group" : "thread inbox",
              delivery: "Text forwarded without waking anyone.",
            }),
          };
        }
        if (!input.text && !input.mentions?.length)
          return yield* invalid("Provide text or mentions.");
        const all = input.mentions?.some((id) => id === "@all");
        if (all && input.mentions?.length !== 1)
          return yield* invalid("Use @all by itself, not with thread IDs.");
        if ("threadId" in room && input.mentions?.some((id) => id.startsWith("@") && id !== "@all"))
          return yield* invalid(
            "Named mentions are for the shared room. Use a thread ID in the inbox.",
          );
        const mentions = all
          ? "all"
          : yield* memberAddresses(input.mentions ?? [], { room: "group", replyTo: input.replyTo });
        const posted = yield* apply({
          room,
          replyAfter: input.replyAfter,
          action: {
            type: "post",
            id,
            text: input.text ?? "",
            exampleIds: input.exampleIds,
            shareItemId: input.shareItemId,
            handoffScope: input.handoffScope,
            mentions,
            ...(input.replyTo ? { reply: { room, id: input.replyTo } } : {}),
          },
        });
        const message = posted.messages[0];
        const missed = message?.undelivered ?? [];
        return {
          message: chatJson({
            id,
            handoffScope: input.handoffScope,
            posted: true,
            audience: "groupId" in room ? "group" : "thread inbox",
            mentions,
            delivery: missed.length
              ? "No confirmed wake for notWoken. Don't retry or bypass limits. If this blocks the work, tell the requester who still needs to respond."
              : all || mentions.length
                ? "Posted. No missed wakes reported; reading and acceptance are unconfirmed."
                : input.replyTo && "groupId" in room
                  ? "Reply posted. The author may catch up later. No immediate response guaranteed."
                  : "Posted without a mention. No immediate response requested.",
            notWoken: missed,
          }),
        };
      }),
  ),
  run_scheduled_task_now: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const scheduler = yield* ScheduledTasks.ScheduledTaskService;
      const { tasks } = yield* scheduler.list().pipe(Effect.mapError(unavailable));
      if (!tasks.some((task) => task.id === input.taskId))
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The scheduled task was not found.",
        });
      const { task, threadId } = yield* scheduler
        .runNow({ id: input.taskId })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
          ),
        );
      const scope = yield* McpInvocationContext.McpInvocationContext;
      return {
        taskId: task.id,
        threadId,
        ...(threadId === null
          ? {}
          : {
              link: McpInvocationContext.threadLinkFor(scope, threadId),
            }),
        lastRunStatus:
          task.lastRunStatus === "succeeded" && (task.lastRunQueued || task.lastRunInProgress)
            ? "running"
            : task.lastRunStatus,
        ...(task.lastRunQueued ? { lastRunQueued: true } : {}),
        lastRunError: task.lastRunError,
        runCount: task.runCount,
        nextRunAt: task.nextRunAt,
      };
    }),
  ),
  t3_thread_search: McpToolAccess.readsHistory((input) =>
    Effect.gen(function* () {
      const { caller } = yield* readCaller();
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const threadSearch = yield* ThreadSearch.ThreadSearch;
      const { matches } = yield* threadSearch
        .searchThreads({ ...input, projectId: input.projectId ?? caller?.projectId })
        .pipe(Effect.mapError(unavailable));
      return {
        currentThreadId: scope.thread?.threadId ?? null,
        matches: matches.map((match) => {
          const title = withVisibleDel(match.title);
          return {
            ...match,
            title,
            link: McpInvocationContext.threadLinkFor(scope, match.threadId, title),
            ...(match.snippet === undefined ? {} : { snippet: withVisibleDel(match.snippet) }),
          };
        }),
      };
    }),
  ),
  t3_thread_transfer: McpToolAccess.either(
    (input) => input.action === "status",
    McpToolAccess.reads((input) =>
      Effect.gen(function* () {
        const { projection } = yield* readThread(input.threadId, ["contextTransfers"]);
        return {
          transfers: projection.contextTransfers.map(
            ({ id, sourceThreadId, targetThreadId, status }) => ({
              id,
              sourceThreadId,
              targetThreadId,
              status,
            }),
          ),
        };
      }),
    ),
    McpToolAccess.writesThreads(
      (input) => [input.threadId, input.targetThreadId],
      (input) =>
        Effect.gen(function* () {
          const sourcePoint = input.sourcePoint ?? { type: "latest_stable" as const };
          const { threads, projection } = yield* readThread(input.threadId);
          const commandId = yield* newCommandId();
          if (input.action === "merge_back") {
            const targetThreadId = yield* required(input.targetThreadId, "targetThreadId");
            yield* readThread(targetThreadId);
            const result = yield* threads
              .dispatch({
                type: "thread.merge_back",
                commandId,
                sourceThreadId: projection.thread.id,
                targetThreadId,
                sourcePoint,
                createdBy: "agent",
                creationSource: "mcp",
              })
              .pipe(Effect.mapError(dispatchFailure));
            return { sequence: result.sequence, targetThreadId };
          }
          const targetThreadId = ThreadId.make(`${commandId}:fork`);
          const title = firstLineTitle(input.title);
          const result = yield* threads
            .dispatch({
              type: "thread.fork",
              commandId,
              sourceThreadId: projection.thread.id,
              targetThreadId,
              sourcePoint,
              ...(title === undefined ? {} : { title }),
              createdBy: "agent",
              creationSource: "mcp",
            })
            .pipe(Effect.mapError(dispatchFailure));
          return { sequence: result.sequence, targetThreadId };
        }),
    ),
  ),
  t3_thread_configure: McpToolAccess.either(
    (input) => input.modelSelection === undefined,
    McpToolAccess.reads((input) =>
      Effect.gen(function* () {
        const {
          projection: { thread },
        } = yield* readThread(input.threadId);
        return {
          threadId: thread.id,
          modelSelection: thread.modelSelection,
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
        };
      }),
    ),
    writesThread((input) =>
      Effect.gen(function* () {
        const modelSelection = yield* required(input.modelSelection, "modelSelection");
        const {
          threads,
          projection: { thread },
        } = yield* readThread(input.threadId);
        const providers = yield* (yield* ProviderRegistry.ProviderRegistry).getProviders;
        const provider = providers.find(
          (candidate) => candidate.instanceId === modelSelection.instanceId,
        );
        const conflict =
          provider &&
          findProviderOptionConflict(
            findProviderModel(provider, modelSelection.model)?.capabilities?.optionDescriptors ??
              [],
            modelSelection.options ?? [],
          );
        if (conflict) {
          const [left, right] = conflict;
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: `Model ${modelSelection.model} rejected options: ${left.id}=${left.value} cannot run with ${right.id}=${right.value}.`,
          });
        }
        yield* refuseAgentModePick({
          callerRuntimeMode: (yield* readCaller()).limits.runtimeMode,
          picked: modelSelection.options,
          descriptors: providerOptionDescriptors(provider),
          held:
            thread.modelSelection.instanceId === modelSelection.instanceId
              ? thread.modelSelection.options
              : undefined,
        });
        const type = modelSelectionCommandType(thread.providerInstanceId, modelSelection);
        const result = yield* threads
          .dispatch({ type, threadId: thread.id, commandId: yield* newCommandId(), modelSelection })
          .pipe(Effect.mapError(dispatchFailure));
        return { sequence: result.sequence };
      }),
    ),
  ),
  t3_pending_request: McpToolAccess.afterForwarding(
    McpToolAccess.either(
      (input) => input.action !== "respond",
      McpToolAccess.reads((input) =>
        Effect.gen(function* () {
          if (input.action === "list") {
            const { projection } = yield* readThread(input.threadId, ["runtimeRequests"], {
              runtimeRequestStatuses: ["pending"],
            });
            return {
              requestIds: projection.runtimeRequests
                .filter((request) => request.kind === "user_input" && request.status === "pending")
                .map((request) => request.id),
            };
          }
          const requestId = yield* required(input.requestId, "requestId");
          const { item } = yield* readQuestion({ threadId: input.threadId, requestId });
          return { requestId, questions: item.questions };
        }),
      ),
      writesThread((input) =>
        Effect.gen(function* () {
          const requestId = yield* required(input.requestId, "requestId");
          const answers = yield* required(input.answers, "answers");
          const scope = yield* McpInvocationContext.McpInvocationContext;
          const answeredBy = McpInvocationContext.callerThread(scope);
          const { threads, projection, item } = yield* readQuestion({
            threadId: input.threadId,
            requestId,
          });
          const questionIds = new Set(item.questions.map((question) => question.id));
          const { sequence, storedEvents } = yield* threads
            .dispatch({
              type: "runtime-request.respond",
              threadId: projection.thread.id,
              commandId: yield* newCommandId(),
              requestId,
              answers: normalizeAnswerKeys(answers, questionIds),
              createdBy: "agent",
              creationSource: "mcp",
              ...(answeredBy === undefined ? {} : { answeredBy }),
            })
            .pipe(Effect.mapError(dispatchFailure));
          if (scope.client?.linked !== true) return { sequence };
          const events = storedEvents.map(({ event }) => event);
          const run = events.find((event) => event.type === "run.created")?.payload;
          const message = events
            .filter((event) => event.type === "message.updated")
            .find(({ payload }) => payload.id === run?.userMessageId)?.payload;
          if (run === undefined || message === undefined) return { sequence };
          return {
            sequence,
            started: { runId: run.id, status: run.status, message: message.text },
          };
        }),
      ),
    ),
    // The answer started its run on the other machine. Only this side can record it as a task.
    ({ threadId, requestId }, environmentId, answered) =>
      Effect.gen(function* () {
        if (
          !("started" in answered) ||
          answered.started === undefined ||
          threadId === undefined ||
          requestId === undefined
        )
          return answered;
        const { runId, status, message } = answered.started;
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const remote = yield* RemoteDelegation.RemoteDelegation;
        const { taskId } = yield* remote.followUp(
          scope,
          environmentId,
          { message, answeredRequestId: requestId },
          {
            threadId,
            messageId: MessageId.make(`async-answer:${requestId}`),
            runId,
            status,
            delivery: status === "queued" ? "queued" : "started",
          },
        );
        return { sequence: answered.sequence, ...(taskId === undefined ? {} : { taskId }) };
      }),
  ),
  t3_submit_output: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { scope, threads } = yield* readCaller();
      if (scope.thread === undefined) return yield* unavailable();
      return yield* threads
        .submitRunOutput({
          threadId: scope.thread.threadId,
          commandId: yield* newCommandId(),
          json: input.json,
        })
        .pipe(
          Effect.mapError((error) =>
            error._tag === "ThreadManagementRunOutputRejectedError"
              ? new OrchestratorMcpFailure({
                  code: "invalid_request",
                  // The agent wrote the value, so it is told what in it did not fit.
                  message: rejectionText(error),
                })
              : unavailable(),
          ),
        );
    }),
  ),
  t3_thread_delegation_claims: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        if (scope.client?.linked !== true)
          return yield* new OrchestratorMcpFailure({
            code: "capability_denied",
            message: "Only a linked environment can review the threads that claim its parents.",
          });
        const remote = yield* RemoteDelegation.RemoteDelegation;
        return yield* remote.delegationClaims(scope, input);
      }),
    // The service keeps a fenced link to the threads it started.
    { linkedCallers: "allowed" },
  ),
  t3_thread_captain_claim: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const claims = yield* CaptainClaims.CaptainClaims;
        return yield* claims.claim(input);
      }),
    // The service holds a fenced link to the threads it started.
    { linkedCallers: "allowed" },
  ),
  t3_queue: McpToolAccess.either(
    (input) => input.action === "list" || input.action === "read",
    McpToolAccess.reads((input) =>
      Effect.gen(function* () {
        const { threads, projection: queued } = yield* readThread(input.threadId, ["runs"], {
          runStatuses: input.action === "list" ? ["queued", "running"] : ["queued"],
        });
        const messages = yield* threads
          .getMessagesById(
            queued.thread.id,
            queued.runs.filter((run) => run.status === "queued").map((run) => run.userMessageId),
          )
          .pipe(Effect.mapError(unavailable));
        const projection = { runs: queued.runs, messages: [...messages.values()] };
        if (input.action === "list") {
          const active = queued.runs.find((run) => run.status === "running");
          const runs = queuedRunsInDeliveryOrder(projection);
          const cursor = input.cursor ?? 0;
          const end = cursor + (input.limit ?? 20);
          return {
            ...(active?.activeAttemptId
              ? { targetRunId: active.id, restartForSkillAttemptId: active.activeAttemptId }
              : {}),
            items: runs.slice(cursor, end).flatMap((run) => {
              const entry = queueEntry(projection, run.id, 1000);
              return entry === undefined ? [] : [entry];
            }),
            nextCursor: end < runs.length ? end : null,
          };
        }
        const queuedRunId = yield* required(input.queuedRunId, "queuedRunId");
        return (
          queueEntry(projection, queuedRunId, 16000) ??
          (yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "The queued message was not found.",
          }))
        );
      }),
    ),
    writesThread((input) =>
      Effect.gen(function* () {
        const runId = yield* required(input.queuedRunId, "queuedRunId");
        switch (input.action) {
          case "edit": {
            const text = yield* required(input.text, "text");
            const { threads, projection } = yield* readThread(input.threadId);
            // An agent must not turn a person's queued message into a provider sign-out.
            const command = yield* ThreadMessageIntake.withQueuedAttachmentsOnSignOutText({
              type: "queued-run.edit",
              commandId: yield* newCommandId(),
              threadId: projection.thread.id,
              runId,
              text,
            }).pipe(
              Effect.mapError((error) =>
                error._tag === "EnvironmentAuthorizationError"
                  ? new OrchestratorMcpFailure({
                      code: "invalid_request",
                      message: "A queued message cannot be edited into a provider sign-out.",
                    })
                  : dispatchFailure(error),
              ),
            );
            const result = yield* threads
              .dispatch({ ...command, keepContextLinks: true })
              .pipe(Effect.mapError(dispatchFailure));
            return { sequence: result.sequence };
          }
          case "reorder": {
            const beforeRunId = yield* required(input.beforeRunId, "beforeRunId");
            return yield* dispatch(input.threadId, (common) => ({
              ...common,
              type: "queued-run.reorder",
              runId,
              beforeRunId,
            }));
          }
          case "promote_to_steer": {
            const { restartForSkillAttemptId } = input;
            const targetRunId =
              restartForSkillAttemptId === undefined
                ? input.targetRunId
                : yield* required(input.targetRunId, "targetRunId");
            if (targetRunId === undefined) {
              const { threads, projection } = yield* readThread(input.threadId);
              const steered = yield* threads
                .steerQueuedRun({
                  threadId: projection.thread.id,
                  commandId: yield* newCommandId(),
                  queuedRunId: runId,
                })
                .pipe(Effect.mapError(dispatchFailure));
              if (steered) return { delivery: "steered" as const };
              return yield* new OrchestratorMcpFailure({
                code: "invalid_request",
                message:
                  "The thread has no running turn that can take this message now, so it stays queued.",
              });
            }
            return yield* dispatch(input.threadId, (common) => ({
              ...common,
              type: "queued-message.promote-to-steer",
              queuedRunId: runId,
              targetRunId,
              ...(restartForSkillAttemptId === undefined ? {} : { restartForSkillAttemptId }),
            }));
          }
          default:
            return yield* dispatch(input.threadId, (common) => ({
              ...common,
              type: "queued-run.cancel",
              runId,
            }));
        }
      }),
    ),
  ),
  t3_thread_organize: writesThread((input) =>
    Effect.gen(function* () {
      const { threads, projection, caller } = yield* readThread(input.threadId);
      const common = { commandId: yield* newCommandId(), threadId: projection.thread.id };
      const byOwnAgent = caller?.id === projection.thread.id;
      if (input.action === "settle" || (input.action === "archive" && byOwnAgent)) {
        return yield* threads
          .closeThread({ ...common, action: input.action, byOwnAgent })
          .pipe(Effect.mapError(dispatchFailure));
      }
      let command: OrchestrationV2Command;
      switch (input.action) {
        case "snooze":
          command = {
            ...common,
            type: "thread.snooze",
            snoozedUntil: input.snoozedUntil ?? INDEFINITE_SNOOZE_UNTIL,
          };
          break;
        case "unsnooze":
        case "unsettle":
          command = { ...common, type: `thread.${input.action}`, reason: "user" };
          break;
        case "mark_unread":
          command = { ...common, type: "thread.mark-unread" };
          break;
        case "pin": {
          // Always send a key, as the client does: the reducer ignores it for a
          // thread that is already pinned, and a projection read before this
          // command can be stale if an unpin commits in between.
          const orderKey = yield* topOfPinnedRunKey(threads);
          command = { ...common, type: "thread.pin", ...(orderKey ? { orderKey } : {}) };
          break;
        }
        default:
          command = { ...common, type: `thread.${input.action}` };
      }
      const result = yield* threads.dispatch(command).pipe(Effect.mapError(dispatchFailure));
      return { sequence: result.sequence };
    }),
  ),
  t3_captain_thread: writesThread((input) =>
    Effect.gen(function* () {
      const { caller, scope } = yield* readCaller();
      if (caller === undefined || caller.captain == null) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Only a captain can take over or give back threads.",
        });
      }
      if (input.environmentId !== undefined && input.environmentId !== scope.environmentId) {
        // The takeover runs as this environment, past the check other calls to a link get.
        yield* assertNotLinked({ scope, caller }, "use this environment's links");
        const claims = yield* CaptainClaims.CaptainClaims;
        const { settled } = yield* claims
          .move({
            captainThreadId: caller.id,
            environmentId: input.environmentId,
            threadId: input.threadId,
            move: input.action === "take_over" ? "take" : "give_back",
            byCaptain: true,
          })
          .pipe(
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({
                  code: error.reason === "unreachable" ? "orchestration_error" : "invalid_request",
                  message:
                    error.reason === "link_missing" ||
                    error.reason === "link_expired" ||
                    error.reason === "link_access"
                      ? `${error.message} Call t3_environment_link for it with full access.`
                      : error.message,
                }),
            ),
          );
        if (!settled) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "You do not run this thread, so you cannot give it back.",
          });
        }
        const { threads } = yield* readCaller();
        const sequence = yield* threads
          .getThreadEventSequence(caller.id)
          .pipe(Effect.mapError(unavailable));
        return { sequence };
      }
      const { threads, projection } = yield* readThread(input.threadId);
      const { id, lineage } = projection.thread;
      if (input.action === "give_back" && lineage.parentThreadId !== caller.id) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "You do not run this thread, so you cannot give it back.",
        });
      }
      const result = yield* threads
        .dispatch({
          type: "thread.captain.assign",
          commandId: yield* newCommandId(),
          threadId: id,
          byCaptain: true,
          ...(input.action === "take_over"
            ? { captainThreadId: caller.id }
            : { captainThreadId: null, expectedCaptainThreadId: caller.id }),
        })
        .pipe(Effect.mapError(dispatchFailure));
      return { sequence: result.sequence };
    }),
  ),
  t3_thread_group: writesThread((input) =>
    Effect.gen(function* () {
      yield* threadGroupsOn;
      const { threads, projection } = yield* readThread(input.threadId);
      const common = { commandId: yield* newCommandId(), threadId: projection.thread.id };
      const current = projection.thread.group ?? null;
      if (input.action === "group" && !input.group) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "group requires `group` with an id and name.",
        });
      }
      // Repeating a call, or renaming the thread's own group, is safe. Moving is the user's call.
      if (input.action === "group" && current !== null && current.id !== input.group?.id) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `Thread is already in the group "${current.name}" (${current.id}). Use ungroup first to move it.`,
        });
      }
      const icon =
        input.group?.icon ?? (current?.id === input.group?.id ? current?.icon : undefined);
      const result = yield* threads
        .dispatch(
          input.action === "group" && input.group
            ? {
                ...common,
                type: "thread.group.set",
                group: { ...input.group, ...(icon ? { icon } : {}) },
                expectedGroup: current,
              }
            : { ...common, type: "thread.group.set", group: null },
        )
        .pipe(Effect.mapError(dispatchFailure));
      return { sequence: result.sequence };
    }),
  ),
});
