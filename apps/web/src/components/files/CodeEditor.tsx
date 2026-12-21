import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { FileCode2Icon, FolderIcon, SquarePenIcon, XIcon } from "lucide-react";
import { openCommandPalette } from "../../commandPaletteBus";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { lazy, Suspense, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useSidebarMobile, useSidebar } from "../ui/sidebar";
import { Button } from "../ui/button";
import { useCodeTabs, useCodeWorkspace } from "./codeWorkspace";

const FilePreviewPanel = lazy(() => import("./FilePreviewPanel"));
const FileBrowserPanel = lazy(() => import("./FileBrowserPanel"));
const CodeSearch = lazy(() =>
  import("./CodeSearch").then((module) => ({ default: module.CodeSearch })),
);

export function CodeTabs({
  environmentId,
  cwd,
  panelOpen,
}: {
  environmentId: EnvironmentId;
  cwd: string;
  panelOpen: boolean;
}) {
  const tabs = useCodeTabs(environmentId, cwd);
  const gt = useGT();
  return (
    <div className={panelOpen ? "min-w-0 flex-1 pr-10" : "min-w-0 flex-1 pr-24"}>
      <div
        className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none]"
        aria-label={gt`Open files`}
      >
        {tabs.paths.length === 0 && (
          <span className="truncate text-sm font-medium">{gt`Code`}</span>
        )}
        {tabs.paths.map((path) => {
          const name = path.split("/").pop();
          const duplicate = tabs.paths.some((p) => p !== path && p.split("/").pop() === name);
          const active = path === tabs.active;
          return (
            <div
              key={path}
              className={`flex shrink-0 items-center rounded-lg [-webkit-app-region:no-drag] ${active ? "bg-foreground/10" : "text-muted-foreground"}`}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  tabs.close(path);
                }
              }}
            >
              <Button
                variant="ghost"
                size="xs"
                title={path}
                aria-pressed={active}
                ref={
                  active
                    ? (el) => {
                        el?.scrollIntoView({ block: "nearest", inline: "nearest" });
                      }
                    : undefined
                }
                onClick={() => tabs.open(path)}
              >
                <FileCode2Icon />
                <span className="max-w-44 truncate">{duplicate ? path : name}</span>
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={gt`Close ${{ path }}`}
                onClick={() => tabs.close(path)}
              >
                <XIcon />
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

type Props = Pick<
  ComponentProps<typeof FilePreviewPanel>,
  | "environmentId"
  | "cwd"
  | "projectName"
  | "projectId"
  | "threadRef"
  | "composerDraftTarget"
  | "keybindings"
  | "availableEditors"
  | "workspaceMutationId"
  | "onAttachFile"
>;

export function CodeEditor(props: Props) {
  return <Workspace key={JSON.stringify([props.environmentId, props.cwd])} {...props} />;
}

function Workspace(props: Props) {
  const { environmentId, cwd, projectName, workspaceMutationId } = props;
  const gt = useGT();
  const tabs = useCodeTabs(environmentId, cwd);
  const host = useCodeWorkspace((s) => s.explorer);
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const { toggleSidebar, open } = useSidebar();
  const [search, setSearch] = useState<string | null>(null);
  const newThread = useNewThreadHandler();
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const onPendingChange = useStableCallback((path: string, value: boolean) =>
    setPending((previous) => {
      if (previous.has(path) === value) return previous;
      const next = new Set(previous);
      if (value) next.add(path);
      else next.delete(path);
      return next;
    }),
  );
  const openFile = (path: string, line?: number) => {
    tabs.open(path, line);
    if (isMobile) setOpenMobile(false);
  };
  return (
    <>
      {host &&
        createPortal(
          <Suspense fallback={null}>
            {search !== null ? (
              <CodeSearch
                environmentId={environmentId}
                cwd={cwd}
                onOpen={openFile}
                initialQuery={search}
                onClose={() => setSearch(null)}
              />
            ) : (
              <FileBrowserPanel
                environmentId={environmentId}
                cwd={cwd}
                projectName={projectName}
                selectedPath={tabs.active}
                selectedPathRevealId={tabs.revision}
                onOpenFile={(path) => openFile(path)}
                onSearchContents={setSearch}
                sidebarActions={
                  <>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      title={gt`Add project`}
                      aria-label={gt`Add project`}
                      onClick={() => {
                        if (isMobile) setOpenMobile(false);
                        openCommandPalette({ open: "add-project" });
                      }}
                    >
                      <FolderIcon />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      title={gt`New thread`}
                      aria-label={gt`New thread`}
                      disabled={!props.projectId}
                      onClick={() => {
                        if (!props.projectId) return;
                        if (isMobile) setOpenMobile(false);
                        useCodeWorkspace.setState({ returnTo: null });
                        void newThread(scopeProjectRef(environmentId, props.projectId));
                      }}
                    >
                      <SquarePenIcon />
                    </Button>
                  </>
                }
                workspaceMutationId={workspaceMutationId}
              />
            )}
          </Suspense>,
          host,
        )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-code-editor="">
        {tabs.active ? (
          <Suspense fallback={null}>
            <FilePreviewPanel
              {...props}
              relativePath={tabs.active}
              externalExplorer
              openInShortcutEnabled
              revealLine={tabs.line}
              revealRequestId={tabs.revision}
              onOpenFile={(path) => openFile(path)}
              onNavigateFolder={() => {
                setSearch(null);
                if (!open || isMobile) toggleSidebar();
              }}
              folderTrail={undefined}
              onPendingChange={onPendingChange}
              selectedFilePending={pending.has(tabs.active)}
            />
          </Suspense>
        ) : (
          <div className="m-auto flex flex-col items-center gap-3 text-muted-foreground">
            <FileCode2Icon className="size-8" />
            <span>{projectName}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch(null);
                if (!open || isMobile) toggleSidebar();
                else host?.querySelector<HTMLInputElement>("input")?.focus();
              }}
            >{gt`Open file`}</Button>
          </div>
        )}
      </div>
    </>
  );
}
