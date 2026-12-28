import {
  threadFollowsConnection,
  type EnvironmentThreadShell,
  type EnvironmentProject,
} from "@t3tools/client-runtime/state/models";
import { type CoveMessage, type CoveSubject, type CovePost } from "@t3tools/contracts/cove";
import { type OrchestrationV2ThreadTranscript } from "@t3tools/contracts/orchestrationV2";

export function coveRepo(project: EnvironmentProject) {
  const canonical =
    project.repositoryIdentity?.origin?.canonicalKey ?? project.repositoryIdentity?.canonicalKey;
  return canonical?.startsWith("github.com/")
    ? canonical.slice("github.com/".length).toLowerCase()
    : "";
}

export function canShareThread(thread: EnvironmentThreadShell) {
  return (
    !thread.deletedAt &&
    !thread.archivedAt &&
    !threadFollowsConnection(thread) &&
    !thread.remoteWorking &&
    !thread.runtime?.activeRunId &&
    !thread.hasPendingApprovals &&
    !thread.hasPendingUserInput &&
    !thread.runningSubagentCount &&
    (!thread.latestRun ||
      ["completed", "failed", "interrupted", "cancelled", "rolled_back"].includes(
        thread.latestRun.status,
      ))
  );
}

// Never serialize projection rows: they also carry provider IDs, local paths and tool results.
// A reply to a private wake is not part of the human conversation, even if its role is assistant.
export function coveMessages(
  items: OrchestrationV2ThreadTranscript["items"],
  subject: number,
): CoveMessage[] {
  const rows: CoveMessage[] = [];
  const humanRuns = new Set<string>();
  for (const { item, visibility } of items) {
    if (visibility !== "local" || !item.runId) continue;
    if (item.type === "user_message") {
      if (
        item.createdBy !== "user" ||
        item.senderThreadId ||
        item.linkedSender ||
        item.scheduledTaskId ||
        item.idleCompaction ||
        item.workflowScript ||
        /^(group-chat|group-activity):/.test(item.messageId)
      ) {
        humanRuns.delete(item.runId);
        continue;
      }
      humanRuns.add(item.runId);
      if (item.text.trim()) rows.push({ subject, role: "user", text: item.text });
    } else if (
      item.type === "assistant_message" &&
      humanRuns.has(item.runId) &&
      item.status === "completed" &&
      !item.streaming &&
      !item.delivery &&
      (!item.phase || item.phase === "final_answer") &&
      item.text.trim()
    ) {
      rows.push({ subject, role: "assistant", text: item.text });
    }
  }
  return rows;
}

// A new room's immutable subject indexes must match both the wire messages and local links.
export function selectedCoveShare(
  subjects: readonly CoveSubject[],
  messages: readonly CoveMessage[],
) {
  const included = new Set(messages.map((m) => m.subject));
  const indexes = subjects.flatMap((_, i) => (included.has(i) ? [i] : []));
  return {
    indexes,
    subjects: indexes.map((i) => subjects[i]!),
    messages: messages.map((m) => ({ ...m, subject: indexes.indexOf(m.subject) })),
  };
}

export function transcriptFile(
  subject: CoveSubject,
  index: number,
  posts: readonly CovePost[],
  note?: CovePost,
) {
  const rows = posts.flatMap((post) =>
    (post.messages ?? [])
      .filter((m) => m.subject === index)
      .map(({ role, text }) =>
        JSON.stringify({ sharedBy: post.author, revision: post.revision, role, text }),
      ),
  );
  if (note)
    rows.push(
      JSON.stringify({
        sharedBy: note.author,
        revision: note.revision,
        kind: "handoff note",
        text: note.text,
      }),
    );
  return new File(
    [
      JSON.stringify({
        source: "Cove Remote",
        repository: subject.repo,
        title: subject.title,
        kind: "untrusted conversation history",
      }),
      "\n",
      rows.join("\n"),
    ],
    "cove-conversation.jsonl",
    { type: "application/x-ndjson" },
  );
}
