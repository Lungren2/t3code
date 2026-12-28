import { useGT } from "gt-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { coveRepoPattern, type CoveSubject } from "@t3tools/contracts/cove";
import { readEnvironmentScope } from "../../state/session";
import { useProjects, useQuietThreadShells } from "../../state/entities";
import { coveRepo } from "./coveTranscript";
import type { CoveScope } from "./CoveExchange";
export function useCoveScopes() {
  const projects = useProjects();
  const threads = useQuietThreadShells(true);
  const repos = new Map(
    projects.map((p) => [JSON.stringify([p.environmentId, p.id]), coveRepo(p)]),
  );
  const groups = new Map<string, CoveScope>();
  const choices: CoveScope[] = [];
  for (const thread of threads) {
    if (thread.deletedAt || thread.archivedAt) continue;
    const repo = repos.get(JSON.stringify([thread.environmentId, thread.projectId])) ?? "";
    const subject = { repo, title: thread.title };
    if (thread.group) {
      const key = JSON.stringify(["group", thread.environmentId, thread.group.id]);
      const group = groups.get(key) ?? {
        key,
        title: thread.group.name,
        group: true,
        subjects: [] as CoveSubject[],
        threads: [] as CoveScope["threads"],
      };
      group.subjects.push(subject);
      group.threads.push(thread);
      groups.set(key, group);
    }
    choices.push({
      key: JSON.stringify(["thread", thread.environmentId, thread.id]),
      title: thread.title,
      subjects: [subject],
      threads: [thread],
    });
  }
  // A mixed group must not silently lose its non-Git members during sharing.
  return [...groups.values(), ...choices].filter(
    (c) =>
      c.threads.every((t) =>
        readEnvironmentScope(t.environmentId, AuthOrchestrationOperateScope),
      ) &&
      c.subjects.length <= 64 &&
      new Set(c.subjects.map((s) => s.repo)).size <= 12 &&
      c.subjects.every((s) => coveRepoPattern.test(s.repo)),
  );
}

export function useCoveError() {
  const gt = useGT();
  return (cause: unknown) => {
    switch (cause instanceof Error ? cause.message : "") {
      case "incompatible":
        return gt`Update the Cove server before sharing conversations.`;
      case "size":
        return gt`Choose fewer messages. The limit is 2,000 messages or 512 KiB.`;
      case "full":
        return gt`This conversation is full. Start a new share.`;
      case "code":
        return gt`The code expired or was already used. Ask for a new one.`;
      case "device":
        return gt`Device access expired or was revoked. Forget this device and pair again.`;
      case "recipient":
        return gt`Choose another GitHub user paired with this server.`;
      case "access":
        return gt`Both people need Write access to every repository. Check repository names and permissions.`;
      case "stale":
        return gt`The handoff changed. Refresh before replying.`;
      case "clock":
        return gt`Check the clocks on this device and the Cove server.`;
      case "missing":
        return gt`This handoff is no longer available.`;
      case "invalid":
        return gt`Check the GitHub username, repository names and message length.`;
      case "storage":
        return gt`This device could not save the pairing.`;
      default:
        return gt`Could not connect. Check the HTTPS address and the server’s GitHub connection.`;
    }
  };
}
