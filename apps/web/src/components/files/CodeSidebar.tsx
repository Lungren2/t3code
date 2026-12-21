import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useRef } from "react";
import { motion, useReducedMotion } from "motion/react";
import { spring } from "~/lib/springs";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { mountExplorer } from "./codeWorkspace";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";

export function CodeSidebar() {
  const gt = useGT();
  const reduced = useReducedMotion();
  const router = useRouter();
  const { activeThread, activeDraftThread, handleNewThread } = useHandleNewThread();
  const active = activeThread ?? activeDraftThread;
  const projects = useProjects().filter((project) => project.archivedAt == null);
  const threads = useVisibleThreadShells();
  const visited = useRef(new Map<string, string>());
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <motion.div
        className="shrink-0 overflow-hidden"
        initial={reduced ? false : { height: 0, opacity: 0 }}
        animate={{ height: "auto", opacity: 1 }}
        transition={spring.moderate}
      >
        <ScrollArea hideScrollbars>
          <nav className="flex w-max gap-1 px-3 pb-1" aria-label={gt`Projects`}>
            {projects.map((project) => {
              const { environmentId, id } = project;
              const current = environmentId === active?.environmentId && id === active.projectId;
              const key = JSON.stringify([environmentId, id]);
              return (
                <Button
                  key={key}
                  ref={
                    current
                      ? (node) => {
                          node?.scrollIntoView({ block: "nearest", inline: "nearest" });
                        }
                      : undefined
                  }
                  variant={current ? "default" : "ghost"}
                  size="xs"
                  aria-pressed={current}
                  title={
                    current ? (active.worktreePath ?? project.workspaceRoot) : project.workspaceRoot
                  }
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
                  <span className="max-w-36 truncate">{project.title}</span>
                </Button>
              );
            })}
          </nav>
        </ScrollArea>
      </motion.div>
      <div className="flex min-h-0 flex-1 flex-col" ref={mountExplorer} />
    </div>
  );
}
