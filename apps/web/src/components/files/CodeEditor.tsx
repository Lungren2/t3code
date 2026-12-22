import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { FileCode2Icon, XIcon } from "lucide-react";
import { lazy, Suspense, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { observeResize } from "~/lib/observeResize";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useSidebarMobile, useSidebar } from "../ui/sidebar";
import { Button } from "../ui/button";
import { useCodeBuffers } from "./codeBuffers";
import { editKey } from "./codeEditDraft";
import { useCodeTabs, useCodeWorkspace } from "./codeWorkspace";

const FilePreviewPanel = lazy(() => import("./FilePreviewPanel"));
const FileBrowserPanel = lazy(() => import("./FileBrowserPanel"));
const CodeSearch = lazy(() =>
  import("./CodeSearch").then((module) => ({ default: module.CodeSearch })),
);

function FileTab({
  environmentId,
  cwd,
  path,
  active,
  duplicate,
  open,
  close,
}: {
  environmentId: EnvironmentId;
  cwd: string;
  path: string;
  active: boolean;
  duplicate: boolean;
  open: (path: string) => void;
  close: (path: string) => void;
}) {
  const gt = useGT();
  const key = editKey({ environmentId, cwd, relativePath: path });
  const dirty = useCodeBuffers((state) => !!state[key]);
  const name = path.split("/").pop();
  return (
    <div
      className={`flex max-w-full shrink-0 items-center rounded-lg [-webkit-app-region:no-drag] ${active ? "bg-foreground/10" : "text-muted-foreground"}`}
      onMouseDown={(event) => {
        if (event.button === 1) {
          event.preventDefault();
          if (!dirty) close(path);
        }
      }}
    >
      <Button
        type="button"
        size="xs"
        variant="ghost"
        title={path}
        aria-pressed={active}
        aria-label={dirty ? gt`${{ path }} · Unsaved changes` : path}
        className="min-w-0 shrink"
        ref={
          active
            ? (el) => {
                if (!el) return;
                const reveal = () =>
                  el.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
                reveal();
                const viewport = el.parentElement?.parentElement;
                if (!viewport) return;
                return observeResize(viewport, reveal);
              }
            : undefined
        }
        onClick={() => open(path)}
      >
        <FileCode2Icon />
        <span className="max-w-44 truncate">{duplicate ? path : name}</span>
      </Button>
      {dirty ? (
        <span aria-hidden className="grid size-6 shrink-0 place-items-center">
          <span className="size-2 rounded-full bg-current" />
        </span>
      ) : (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={gt`Close ${{ path }}`}
          onClick={() => close(path)}
        >
          <XIcon />
        </Button>
      )}
    </div>
  );
}

export function CodeTabs({
  environmentId,
  cwd,
  panelOpen,
  actionsRef,
}: {
  environmentId: EnvironmentId;
  cwd: string;
  panelOpen: boolean;
  actionsRef: (node: HTMLDivElement | null) => void;
}) {
  const tabs = useCodeTabs(environmentId, cwd);
  const gt = useGT();
  return (
    <div className={`flex h-full min-w-0 flex-1 items-center ${panelOpen ? "pr-10" : "pr-24"}`}>
      <div
        className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
        aria-label={gt`Open files`}
      >
        {!tabs.paths.length && <span className="truncate text-sm font-medium">{gt`Code`}</span>}
        {tabs.paths.map((path) => (
          <FileTab
            key={path}
            environmentId={environmentId}
            cwd={cwd}
            path={path}
            active={path === tabs.active}
            duplicate={tabs.paths.some(
              (p) => p !== path && p.split("/").pop() === path.split("/").pop(),
            )}
            open={tabs.open}
            close={tabs.close}
          />
        ))}
      </div>
      <div aria-hidden className="min-w-5 flex-1 sm:min-w-12" />
      <div
        ref={actionsRef}
        className="flex shrink-0 items-center gap-1 empty:hidden [-webkit-app-region:no-drag]"
      />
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
  | "headerActionsHost"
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
