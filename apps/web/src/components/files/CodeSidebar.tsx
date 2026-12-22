import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useRef } from "react";
import { CheckIcon, ChevronsUpDownIcon, LockKeyholeIcon } from "lucide-react";
import { useCodeProjectLocked } from "./codeProjectLock";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { mountExplorer } from "./codeWorkspace";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Button } from "../ui/button";

type Project = ReturnType<typeof useProjects>[number];

function ProjectLabel({ project, cwd }: { project: Project; cwd: string }) {
  const gt = useGT();
  const locked = useCodeProjectLocked(project.environmentId, cwd);
  return (
    <>
      <SharedTooltipTrigger
        label={cwd}
        render={<span className="min-w-0 flex-1 truncate text-left" />}
      >
        {project.title}
      </SharedTooltipTrigger>
      {locked && (
        <SharedTooltipTrigger
          label={gt`Read-only while an agent is working`}
          render={
            <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground" />
          }
        >
          <LockKeyholeIcon className="size-3.5" />
          <span className="sr-only">{gt`Read-only while an agent is working`}</span>
          <span aria-hidden>{gt`Read-only`}</span>
        </SharedTooltipTrigger>
      )}
    </>
  );
}

export function CodeSidebar() {
  const gt = useGT();
  const router = useRouter();
  const { activeThread, activeDraftThread, handleNewThread } = useHandleNewThread();
  const active = activeThread ?? activeDraftThread;
  const projects = useProjects().filter((project) => project.archivedAt == null);
  const selected = projects.find(
    (p) => p.environmentId === active?.environmentId && p.id === active.projectId,
  );
  const threads = useVisibleThreadShells();
  const visited = useRef(new Map<string, string>());
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-2 pb-1">
        <Menu>
          <MenuTrigger
            render={<Button variant="ghost" size="sm" className="w-full min-w-0 justify-start" />}
          >
            {selected ? (
              <ProjectLabel
                project={selected}
                cwd={active?.worktreePath ?? selected.workspaceRoot}
              />
            ) : (
              gt`Projects`
            )}
            <ChevronsUpDownIcon className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
          </MenuTrigger>
          <MenuPopup align="start" aria-label={gt`Projects`} className="min-w-(--anchor-width)">
            {projects.map((project) => {
              const { environmentId, id } = project;
              const current = environmentId === active?.environmentId && id === active.projectId;
              const key = JSON.stringify([environmentId, id]);
              return (
                <MenuItem
                  key={key}
                  aria-current={current ? "true" : undefined}
                  onClick={() => {
                    if (current) return;
                    if (active)
                      visited.current.set(
                        JSON.stringify([active.environmentId, active.projectId]),
                        router.state.location.href,
                      );
                    const href = visited.current.get(key);
                    if (href) {
                      void router.navigate({ href });
                      return;
                    }
                    const last = threads
                      .filter(
                        (t) =>
                          t.environmentId === environmentId &&
                          t.projectId === id &&
                          !t.archivedAt &&
                          !t.deletedAt &&
                          t.lastVisitedAt,
                      )
                      .sort(
                        (a, b) =>
                          Date.parse(b.lastVisitedAt ?? "") - Date.parse(a.lastVisitedAt ?? ""),
                      )[0];
                    if (last)
                      void router.navigate({
                        to: "/$environmentId/$threadId",
                        params: { environmentId, threadId: last.id },
                      });
                    else void handleNewThread(scopeProjectRef(environmentId, id));
                  }}
                >
                  <ProjectLabel
                    project={project}
                    cwd={
                      current
                        ? (active.worktreePath ?? project.workspaceRoot)
                        : project.workspaceRoot
                    }
                  />
                  {current && <CheckIcon />}
                </MenuItem>
              );
            })}
          </MenuPopup>
        </Menu>
      </div>
      <div className="flex min-h-0 flex-1 flex-col" ref={mountExplorer} />
    </div>
  );
}
