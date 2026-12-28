import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2ShellSnapshot } from "@t3tools/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentSnapshotAtom } from "~/state/shell";

function pathKey(path: string) {
  const key = path.replaceAll("\\", "/").replace(/\/+$/, "");
  return /^[a-z]:/i.test(key) ? key.toLowerCase() : key;
}

export function lockedRoots(snapshot: OrchestrationV2ShellSnapshot) {
  // Archiving hides a thread; it doesn't stop an active writer.
  const threads = [...snapshot.threads, ...snapshot.archivedThreads];
  const busy = new Set(
    threads
      .filter((thread) =>
        ["queued", "preparing", "starting", "running", "waiting"].includes(
          thread.activityRunStatus ?? thread.status,
        ),
      )
      .map((thread) => thread.projectId),
  );
  const roots = new Set<string>();
  for (const project of snapshot.projects)
    if (busy.has(project.id)) roots.add(pathKey(project.workspaceRoot));
  for (const thread of threads)
    if (thread.worktreePath && busy.has(thread.projectId)) roots.add(pathKey(thread.worktreePath));
  return roots;
}

const locks = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const snapshot = get(environmentSnapshotAtom(id));
    return snapshot ? lockedRoots(snapshot) : null;
  }),
);

export function useCodeProjectLocked(environmentId: EnvironmentId, cwd: string) {
  return useAtomValue(locks(environmentId))?.has(pathKey(cwd)) ?? true;
}
export function isCodeProjectLocked(environmentId: EnvironmentId, cwd: string) {
  return appAtomRegistry.get(locks(environmentId))?.has(pathKey(cwd)) ?? true;
}
export function subscribeCodeProjectLock(
  environmentId: EnvironmentId,
  cwd: string,
  listener: () => void,
) {
  let last = isCodeProjectLocked(environmentId, cwd);
  return appAtomRegistry.subscribe(locks(environmentId), (value) => {
    const next = value?.has(pathKey(cwd)) ?? true;
    if (next !== last) {
      last = next;
      listener();
    }
  });
}
