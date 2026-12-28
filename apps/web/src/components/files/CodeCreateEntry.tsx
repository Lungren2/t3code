import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AuthFilesystemWriteScope } from "@t3tools/contracts/auth";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { FileTree, FileTreeRenamingConfig } from "@pierre/trees";
import { useGT } from "gt-react";
import { FolderPlusIcon, SquarePenIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentScope } from "~/state/session";
import { isCodeProjectLocked, useCodeProjectLocked } from "./codeProjectLock";

type Kind = "file" | "directory";
export function useCodeCreation(
  environmentId: EnvironmentId,
  cwd: string,
  onCreated: (parent: string, path: string, kind: Kind) => void,
) {
  const gt = useGT();
  const locked = useCodeProjectLocked(environmentId, cwd);
  const writable = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ tree: FileTree; source: string; parent: string; kind: Kind } | null>(
    null,
  );
  const failed = useStableCallback(() => {
    toastManager.add({
      type: "error",
      title: gt`Could not create. Check the name and whether it already exists.`,
    });
  });
  const create = useStableCallback(async (path: string) => {
    const draft = pending.current;
    if (!draft) return;
    pending.current = null;
    const { parent, kind, tree } = draft;
    setBusy(true);
    // Pierre moves its temporary row synchronously after onRename. Remove it
    // before the authoritative directory listing supplies the real entry.
    await Promise.resolve();
    const row = path + (kind === "directory" ? "/" : "");
    if (tree.getItem(row)) tree.remove(row);
    if (parent) tree.getItem(parent + "/")?.select();
    const name = path.slice(parent ? parent.length + 1 : 0);
    if (
      !name.trim() ||
      name === "." ||
      name === ".." ||
      /[\\/]/.test(name) ||
      !writable ||
      isCodeProjectLocked(environmentId, cwd)
    ) {
      setBusy(false);
      failed();
      return;
    }
    const result = await runAtomCommand(
      appAtomRegistry,
      projectEnvironment.createEntry,
      { environmentId, input: { cwd, relativePath: path, kind } },
      { reportFailure: false },
    );
    setBusy(false);
    if (result._tag !== "Success") {
      failed();
      return;
    }
    if (tree.getFileTreeContainer()?.isConnected)
      onCreated(parent, result.value.relativePath, kind);
  });
  const renaming: FileTreeRenamingConfig = {
    canRename: ({ path }) => pending.current?.source === path,
    onError: () => {
      const draft = pending.current;
      pending.current = null;
      if (draft) draft.tree.remove(draft.source + (draft.kind === "directory" ? "/" : ""));
      failed();
    },
    onRename: ({ destinationPath }) => {
      void create(destinationPath);
    },
  };
  const start = (tree: FileTree, parent: string, kind: Kind) => {
    tree.closeSearch();
    // A whitespace-only leaf sorts first; Pierre treats an untouched name as cancellation.
    let source = (parent ? parent + "/" : "") + " ";
    while (tree.getItem(source) || tree.getItem(source + "/")) source += " ";
    const row = source + (kind === "directory" ? "/" : "");
    pending.current = { tree, source, parent, kind };
    tree.add(row);
    if (!tree.startRenaming(row, { removeIfCanceled: true })) {
      tree.remove(row);
      pending.current = null;
      return;
    }
    tree.scrollToPath(row, { focus: false, offset: "nearest" });
  };
  return { renaming, start, busy, locked, writable };
}

export function CodeCreateButtons({
  tree,
  getParent,
  creation,
}: {
  tree: FileTree;
  getParent: () => string;
  creation: ReturnType<typeof useCodeCreation>;
}) {
  const gt = useGT();
  const { busy, locked, writable, start } = creation;
  return (
    writable &&
    (["directory", "file"] as const).map((kind) => {
      const Icon = kind === "file" ? SquarePenIcon : FolderPlusIcon;
      const label = kind === "file" ? gt`New file` : gt`New folder`;
      return (
        <SharedTooltipTrigger
          key={kind}
          label={locked ? gt`Read-only while an agent is working` : label}
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={locked || busy}
              aria-label={label}
              onClick={() => start(tree, getParent(), kind)}
            />
          }
        >
          <Icon className="size-3.5" />
        </SharedTooltipTrigger>
      );
    })
  );
}
