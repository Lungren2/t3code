import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type ThreadId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";
import { useProject } from "../../state/entities";
import { useEnvironmentIdentities, useEnvironmentMachines } from "../../state/environments";
import { useThreadRunningTerminalIds } from "../../state/terminalSessions";
import { sidebarProviderEntriesAtom } from "../Sidebar";
import {
  SidebarThreadTooltip,
  threadModelDetails,
  type SidebarProviderEntry,
} from "../sidebar/SidebarThreadRow";
import { ThreadHoverCardTrigger } from "../ThreadHoverCard";
import { terminalStatusFromRunningIds } from "../ThreadStatusIndicators";

const noProviders: ReadonlyMap<string, SidebarProviderEntry> = new Map();

// Resolve machine, workspace and terminal state only for the open hover card.
function SenderDetails({
  thread,
  model,
}: {
  thread: EnvironmentThreadShell;
  model: ReturnType<typeof threadModelDetails>;
}) {
  const { environmentId, projectId, id } = thread;
  const project = useProject(scopeProjectRef(environmentId, projectId));
  const host = useEnvironmentIdentities().find((env) => env.environmentId === environmentId);
  const machine = useEnvironmentMachines().get(environmentId);
  const terminals = useThreadRunningTerminalIds(scopeThreadRef(environmentId, id));
  const messages = useMessages();
  return (
    <SidebarThreadTooltip
      thread={thread}
      project={project ?? null}
      projectDisplayName={project?.title ?? null}
      projectIconFallbacks={[]}
      environmentLabel={host?.label ?? null}
      environmentMachine={machine ?? "server"}
      {...model}
      branchMismatch={null}
      terminalStatus={terminalStatusFromRunningIds(terminals, messages)}
      terminalProcessCount={terminals.length}
    />
  );
}

export function GroupSender({
  thread,
  onOpen,
}: {
  thread: EnvironmentThreadShell;
  onOpen: (id: ThreadId) => void;
}) {
  const providers =
    useAtomValue(sidebarProviderEntriesAtom).get(thread.environmentId) ?? noProviders;
  const model = threadModelDetails(thread, providers);
  return (
    <ThreadHoverCardTrigger
      side="top"
      card={<SenderDetails thread={thread} model={model} />}
      render={
        <button
          type="button"
          aria-label={thread.dmName ?? thread.title}
          onClick={() => onOpen(thread.id)}
          className="block min-h-6 max-w-full min-w-6 cursor-pointer truncate rounded-sm text-start hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-current"
        />
      }
    >
      <span dir="auto">{thread.dmName ?? thread.title}</span>
    </ThreadHoverCardTrigger>
  );
}
