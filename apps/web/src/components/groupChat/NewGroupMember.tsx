import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { type ThreadGroup, GROUP_CHAT_MESSAGE_MAX_CHARS } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, SquarePenIcon } from "lucide-react";
import { useState } from "react";
import { newMessageId, newThreadId } from "../../lib/utils";
import { useProjects } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { toastManager } from "../ui/toast";

export function NewGroupMember({
  group,
  members,
  initialPrompt,
  onStarted,
  close,
}: {
  group: ThreadGroup;
  members: readonly EnvironmentThreadShell[];
  initialPrompt: string;
  onStarted: (text: string) => void;
  close: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const [source, setSource] = useState(members[0]?.id);
  const [prompt, setPrompt] = useState(initialPrompt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [threadId] = useState(newThreadId);
  const [messageId] = useState(newMessageId);
  const start = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const template = members.find((t) => t.id === source);
  const submit = async () => {
    if (!template || !prompt.trim() || busy) return;
    setBusy(true);
    const createdAt = new Date().toISOString();
    const text = prompt.trim();
    const title = deriveThreadTitleSeed({ text, attachments: [], fallbackLabels: [] }, m);
    const { environmentId, projectId, modelSelection, runtimeMode } = template;
    const result = await start({
      environmentId,
      input: {
        threadId,
        message: {
          messageId,
          role: "user",
          text,
          attachments: [],
          context: { version: 1, records: [], groupCatchUp: group.id },
        },
        titleSeed: title,
        modelSelection,
        runtimeMode,
        interactionMode: "default",
        bootstrap: {
          createThread: {
            projectId,
            title,
            modelSelection,
            runtimeMode,
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdAt,
            group,
          },
        },
        createdAt,
      },
    });
    if (result._tag === "Failure") {
      setError(
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not start the thread.`,
      );
      setBusy(false);
      return;
    }
    toastManager.add({ type: "success", title: gt`Thread started in ${{ name: group.name }}` });
    onStarted(text);
    close();
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) close();
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <span className="flex items-center gap-2">
                <SquarePenIcon className="size-4" />
                <T>New member from prompt</T>
              </span>
            </DialogTitle>
            <DialogDescription>
              <T>
                The new thread sees recent group messages with your first prompt. Its title comes
                from your prompt as usual.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <textarea
              className="w-full resize-y rounded-lg border bg-muted/40 p-3 text-sm"
              rows={4}
              required
              maxLength={GROUP_CHAT_MESSAGE_MAX_CHARS}
              aria-label={gt`First message`}
              placeholder={gt`What should this thread work on?`}
              value={prompt}
              disabled={busy}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <p className="my-2 text-xs text-muted-foreground">
              <T>
                Use a member’s project, model and permissions. Private thread history stays
                separate.
              </T>
            </p>
            <div className="max-h-48 overflow-y-auto">
              {members.map((t) => (
                <button
                  type="button"
                  key={t.id}
                  aria-pressed={source === t.id}
                  disabled={busy}
                  onClick={() => setSource(t.id)}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-md p-2 text-start hover:bg-accent aria-pressed:bg-accent"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{t.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {
                        projects.find(
                          (p) => p.environmentId === t.environmentId && t.projectId === p.id,
                        )?.title
                      }{" "}
                      · {t.modelSelection.model} · {t.runtimeMode}
                    </span>
                  </span>
                  {source === t.id && <CheckIcon className="size-4" />}
                </button>
              ))}
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive-foreground">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy || !prompt.trim() || !template}>
              <T>Start thread</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
