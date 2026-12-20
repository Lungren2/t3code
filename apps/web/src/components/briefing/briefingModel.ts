import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell as Thread } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";

export const threadKey = (t: Thread) => scopedThreadKey(scopeThreadRef(t.environmentId, t.id));
const stamp = (s: string | null | undefined) => (s ? Date.parse(s) || 0 : 0);
export type Story = {
  thread: Thread;
  at: number;
  kind:
    | "action"
    | "approval"
    | "input"
    | "request"
    | "failed"
    | "limited"
    | "completed"
    | "working"
    | "waiting"
    | "resume";
};

export function briefing(
  threads: readonly Thread[],
  visits: Readonly<Record<string, string>>,
  since: number,
  now: string,
) {
  const attention: Story[] = [],
    finished: Story[] = [],
    running: Story[] = [],
    resume: Story[] = [];
  for (const thread of threads) {
    if (thread.archivedAt || thread.deletedAt || effectiveSnoozed(thread, { now })) continue;
    const lastVisitedAt = resolveThreadLastVisitedAt(
      thread.lastVisitedAt,
      visits[threadKey(thread)],
    );
    const status = resolveThreadListRowStatus({ ...thread, lastVisitedAt });
    const run = thread.latestRun;
    const end = stamp(run?.completedAt);
    const at =
      stamp(thread.pendingUserInputAt) || end || stamp(run?.startedAt) || stamp(thread.updatedAt);
    if (
      status === "action" ||
      status === "approval" ||
      status === "input" ||
      status === "request" ||
      status === "failed" ||
      status === "limited"
    ) {
      attention.push({ thread, kind: status, at });
      continue;
    }
    if (status === "working" || status === "preparing" || status === "waiting") {
      running.push({
        thread,
        kind: status === "waiting" ? "waiting" : "working",
        at: stamp(run?.startedAt) || at,
      });
    } else if (run?.status === "completed" && !thread.source?.latestRunQuiet && end > since) {
      finished.push({ thread, kind: "completed", at: end });
    }
    const visited = stamp(lastVisitedAt);
    if (visited && !thread.settledAt && thread.settledOverride !== "settled")
      resume.push({ thread, kind: "resume", at: visited });
  }
  const newest = (a: Story, b: Story) => b.at - a.at;
  const priority = (row: Story) => Number(row.kind === "failed" || row.kind === "limited");
  return {
    attention: attention.sort((a, b) => priority(a) - priority(b) || newest(a, b)),
    finished: finished.sort(newest),
    running: running.sort(newest),
    resume: resume.sort(newest),
  };
}
