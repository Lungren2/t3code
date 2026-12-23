import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  derivePendingThreadRequests,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@t3tools/client-runtime/state/thread-requests";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import { useMessages } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentThreadDetails } from "../../state/threads";

// Read only what this client already knows. Opening the briefing must not open
// conversations, mark them visited or keep their timelines streaming.
function cachedProjection(thread: EnvironmentThreadShell) {
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const projection = appAtomRegistry.get(environmentThreadDetails.threadAtom(ref))?.projection;
  return projection?.thread.id === thread.id ? projection : null;
}

function decision(
  thread: EnvironmentThreadShell,
  kind: NonNullable<ReturnType<typeof resolveThreadRequest>>,
  m: MessageResolver,
) {
  if (kind === "action") {
    return thread.pendingBackgroundTasks?.find((task) => task.needsUserAction)?.description;
  }
  const request = thread.source.pendingRuntimeRequest;
  if (kind === "request" || !request || request.userOnly) return null;
  const projection = cachedProjection(thread);
  if (!projection) return null;
  const { approvals, userInputs } = derivePendingThreadRequests(projection);
  if (kind === "input") {
    const input = userInputs.find((entry) => entry.requestId === request.id);
    return input?.questions.map(({ question }) => question).join("\n");
  }
  const approval = approvals.find((entry) => entry.requestId === request.id);
  if (approval?.pushHooks) return m(PUSH_HOOKS_APPROVAL_QUESTION);
  return approval?.detail?.trim() || approval?.reason;
}

function excerpt(thread: EnvironmentThreadShell) {
  if (thread.source.latestRunQuiet || thread.source.pendingRuntimeRequest) return null;
  const run = thread.latestRun;
  const active = thread.source.activeRunId;
  if (!active && run?.status !== "completed") return null;
  const projection = cachedProjection(thread);
  const answer = projection?.visibleTurnItems.findLast(
    ({ item, sourceThreadId }) =>
      sourceThreadId === thread.id &&
      item.runId === (active ?? run?.runId) &&
      item.type === "assistant_message" &&
      !item.streaming &&
      (active != null || !item.delivery) &&
      (active != null || !item.phase || item.phase === "final_answer"),
  )?.item;
  if (answer?.type === "assistant_message") {
    const text =
      answer.text ||
      projection?.messages.findLast(
        (m) => m.id === answer.messageId && m.role === "assistant" && !m.streaming,
      )?.text;
    if (text?.trim()) return text;
  }
  if (active || !run) return null;
  const visible = thread.source.latestVisibleMessage;
  return visible?.role === "assistant" && run.assistantMessageId === visible.id
    ? visible.text
    : null;
}

export function useThreadExcerpt(thread: EnvironmentThreadShell) {
  const m = useMessages();
  const kind = resolveThreadRequest(thread);
  if (kind) {
    return decision(thread, kind, m);
  }
  const answer = excerpt(thread)?.trim();
  if (!answer) return null;
  const text = answer
    .split(/\n\s*\n/u, 1)[0]
    ?.replace(/^#{1,6}\s+/u, "")
    .replace(/!?\[([^\]\n]+)\]\([^\n)]*\)/gu, "$1")
    .replace(/\*\*|\x60/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (!text || text.length > 900 || text === thread.title || text === thread.dmName) return null;
  return text;
}
