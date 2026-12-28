import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { type ThreadTitlePolicy } from "@t3tools/contracts/threadTitle";
import { useGT, useMessages } from "gt-react";
import { threadNamingChange, type ThreadActionMenuId } from "../components/threadActionMenu.logic";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { readEnvironmentThreadGroupsEnabled, readThreadShell } from "../state/entities";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";

export function useThreadNaming() {
  const gt = useGT();
  const m = useMessages();
  const update = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  return async (
    ref: ScopedThreadRef,
    shown: ThreadTitlePolicy | undefined,
    action: ThreadActionMenuId,
  ) => {
    const change = threadNamingChange(action, shown);
    if (!change) return;
    // A menu can stay open across a rename. Never approve a newer suggestion in its place.
    const thread = readThreadShell(ref);
    if (
      thread?.titlePolicy?.revision !== change.expectedRevision ||
      ((change.action === "mode" || change.action === "accept") &&
        (!thread.group || !readEnvironmentThreadGroupsEnabled(ref.environmentId)))
    ) {
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: gt`Thread naming changed. Reopen the menu to review it.`,
        }),
      );
      return;
    }
    const result = await update({
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId, titlePolicyChange: change },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not update thread naming`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
        }),
      );
    }
  };
}
