import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ThreadId } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { cn } from "../../lib/utils";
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
  className,
  onOpen,
}: {
  thread: EnvironmentThreadShell;
  className: string | undefined;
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
          aria-label={thread.title}
          onClick={() => onOpen(thread.id)}
          className="group/sender mb-1 flex max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-start text-xs focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
        />
      }
    >
      <span
        dir="auto"
        className={cn("truncate font-semibold group-hover/sender:underline", className)}
      >
        {thread.title}
      </span>
      <span className="max-w-[min(40%,9rem)] shrink-0 truncate text-3xs text-muted-foreground">
        {model.modelLabel}
      </span>
      <ArrowUpRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
    </ThreadHoverCardTrigger>
  );
}
