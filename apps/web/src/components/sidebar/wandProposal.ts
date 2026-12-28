import { groupPinStatus } from "@t3tools/contracts/groupChat";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import type { EnvironmentThreadShell as Thread } from "@t3tools/client-runtime/state/models";
import { randomUUID } from "../../lib/utils";

export type Change = {
  thread?: Thread;
  suggestedProject?: string;
  id: ThreadId;
  title: string;
  why: string;
  group: ThreadGroup | null;
  settle: boolean;
};
export function protectedThread(t: Thread) {
  return !!(
    t.archivedAt ||
    t.deletedAt ||
    t.pinnedAt ||
    t.remoteWorking ||
    t.pendingSubagentRequest ||
    t.pendingGuestMessageCount ||
    t.hasActionableProposedPlan ||
    t.limitRecovery ||
    groupPinStatus({
      ...t,
      status: t.runtime?.status,
      activeRunId: t.runtime?.activeRunId,
      pendingRuntimeRequest: t.hasPendingApprovals || t.hasPendingUserInput,
    }) !== "idle" ||
    (t.latestRun &&
      !["completed", "interrupted", "failed", "cancelled", "rolled_back"].includes(
        t.latestRun.status,
      ))
  );
}

export function proposal(
  summary: string,
  threads: readonly Thread[],
  existing: readonly ThreadGroup[],
  titlesOnly = false,
) {
  const suggestions: unknown = JSON.parse(summary);
  if (!Array.isArray(suggestions)) throw new Error();
  const known = new Map<string, Change>(
    threads.map((thread) => [
      thread.id,
      {
        thread,
        id: thread.id,
        title: thread.title,
        why: "",
        group: thread.group ?? null,
        settle: false,
      },
    ]),
  );
  const groups = new Map(existing.map((g) => [g.name.toLowerCase(), g]));
  const used = new Set<string>();
  for (const item of suggestions) {
    if (!item || typeof item !== "object" || typeof item.why !== "string") throw new Error();
    const current = known.get(item.id);
    if (item.id !== undefined && (!current || used.has(item.id))) throw new Error();
    if (current) used.add(current.id);
    if (item.settle === true) {
      if (!current) throw new Error();
      if (
        !titlesOnly &&
        current.thread?.latestRun?.status === "completed" &&
        !current.thread.autoSettleDisabledAt
      )
        known.set(current.id, { ...current, why: item.why, settle: true });
      continue;
    }
    if (
      typeof item.group !== "string" ||
      !item.group.trim() ||
      item.group.length > 80 ||
      /\p{Cc}/u.test(item.group)
    )
      throw new Error();
    const name = item.group.trim();
    const key = name.toLowerCase();
    const group: ThreadGroup = groups.get(key) ?? {
      id: randomUUID(),
      name,
      icon: {
        kind: "emoji",
        emoji:
          typeof item.icon === "string" && /^\p{Extended_Pictographic}\uFE0F?$/u.test(item.icon)
            ? item.icon
            : "📁",
      },
    };
    groups.set(key, group);
    if (current) known.set(current.id, { ...current, group, why: item.why });
    else {
      if (typeof item.title !== "string" || !item.title.trim() || /\p{Cc}/u.test(item.title))
        throw new Error();
      const id = ThreadId.make(randomUUID());
      known.set(id, {
        id,
        ...(typeof item.project === "string" ? { suggestedProject: item.project } : {}),
        title: item.title.trim(),
        why: item.why,
        group,
        settle: false,
      });
    }
  }
  return { items: [...known.values()], groups: [...groups.values()] };
}
export const changed = (c: Change) => !c.thread || c.settle || c.group?.id !== c.thread.group?.id;
