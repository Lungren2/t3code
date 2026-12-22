import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowUpIcon, SquareIcon } from "lucide-react";
import { useEffect } from "react";
import { Button } from "~/components/ui/button";
import { ComposerSurface } from "../chat/ComposerSurface";
import { observeResize } from "~/lib/observeResize";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { isCodeProjectLocked, useCodeProjectLocked } from "./codeProjectLock";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import {
  type EditFile,
  editKey,
  parseCodeEdit,
  startCodeEdit,
  useCodeEdits,
  clearCodeEdit,
} from "./codeEditDraft";

function measureOverlay(overlay: HTMLDivElement | null) {
  const surface = overlay?.parentElement;
  if (!overlay || !surface) return;
  const scroller = surface.querySelector<HTMLElement>(".file-preview-virtualizer");
  const sync = () => {
    const atEnd =
      scroller &&
      scroller.scrollHeight > scroller.clientHeight &&
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 2;
    surface.style.setProperty("--edit-inset", overlay.offsetHeight + 12 + "px");
    if (scroller && atEnd) scroller.scrollTop = scroller.scrollHeight;
  };
  sync();
  const stop = observeResize(overlay, sync);
  return () => {
    stop();
    surface.style.removeProperty("--edit-inset");
  };
}

export function CodeEditBar(
  props: EditFile & {
    readBuffer: () => string | null;
    applyBuffer: (expected: string, next: string) => boolean;
  },
) {
  const gt = useGT();
  const { environmentId, cwd, relativePath, applyBuffer, readBuffer } = props;
  const key = editKey(props);
  const draft = useCodeEdits((s) => s[key]);
  const text = draft?.text ?? "";
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const canWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const canRun = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const locked = useCodeProjectLocked(environmentId, cwd);
  const allowed = canRead && canWrite && canRun && !locked;
  const conflict = gt`File changed. Check the range and retry.`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- deliver a pending result to the mounted Pierre editor, including after a tab switch
  useEffect(() => {
    if (!draft?.ready || useCodeEdits.getState()[key] !== draft) return;
    const { expected, next } = draft.ready;
    if (!allowed || readBuffer() !== expected || !applyBuffer(expected, next)) {
      useCodeEdits.setState({ [key]: { text, error: conflict } });
    } else clearCodeEdit(key);
  }, [key, draft, allowed, applyBuffer, readBuffer, conflict, text]);
  if (!allowed) return null;
  const pending = Boolean(draft?.request);
  const cancel = () => {
    if (!pending) return;
    clearCodeEdit(key);
    useCodeEdits.setState({ [key]: { text } });
  };
  const submit = () => {
    if (pending || draft?.ready || !text.trim() || isCodeProjectLocked(environmentId, cwd)) return;
    const contents = readBuffer();
    if (contents === null) {
      useCodeEdits.setState({ [key]: { text, error: conflict } });
      return;
    }
    const range = parseCodeEdit(text, contents);
    if (!range) {
      useCodeEdits.setState({ [key]: { text, error: gt`Use /lines 12-28 followed by an edit.` } });
      return;
    }
    void startCodeEdit(
      key,
      text,
      contents,
      async (signal) => {
        if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) throw new Error();
        const result = await runAtomCommand(
          appAtomRegistry,
          projectEnvironment.editFile,
          {
            environmentId,
            input: { cwd, relativePath, contents, ...range },
          },
          { signal },
        );
        if (result._tag !== "Success") throw squashAtomCommandFailure(result);
        return (
          contents.slice(0, range.start) + result.value.replacement + contents.slice(range.end)
        );
      },
      (cause) =>
        cause && typeof cause === "object" && "reason" in cause && cause.reason === "context"
          ? gt`This file and its dependencies exceed the model's context window.`
          : gt`Edit failed. Check the text generation model and retry.`,
    );
  };
  const file = relativePath.split("/").at(-1) ?? relativePath;
  const label = gt`Edit ${{ file }}`;
  return (
    <div
      data-code-edit-overlay=""
      ref={measureOverlay}
      className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-3"
    >
      <ComposerSurface.Shell className="pointer-events-auto">
        <ComposerSurface.Host>
          <ComposerSurface.Form
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <ComposerSurface.Frame>
              <ComposerSurface.Panel>
                <ComposerSurface.Body>
                  <textarea
                    key={key}
                    rows={1}
                    className="block max-h-[min(28dvh,12rem)] min-h-7 w-full resize-none bg-transparent text-sm leading-5 outline-none [field-sizing:content] placeholder:text-muted-foreground"
                    aria-label={label}
                    placeholder={gt`Edit ${{ file }} or use /lines 12-28`}
                    value={text}
                    readOnly={pending}
                    aria-busy={pending}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => useCodeEdits.setState({ [key]: { text: e.target.value } })}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return;
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        submit();
                      }
                      if (e.key === "Escape" && pending) {
                        e.preventDefault();
                        cancel();
                      }
                    }}
                  />
                </ComposerSurface.Body>
                <ComposerSurface.Footer
                  leading={
                    <span
                      className="block max-w-[50cqw] truncate px-1 text-xs text-muted-foreground"
                      aria-label={relativePath}
                    >
                      {file}
                    </span>
                  }
                >
                  {pending ? (
                    <>
                      <span
                        role="status"
                        className="text-xs text-muted-foreground"
                      >{gt`Working`}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={gt`Cancel`}
                        onClick={cancel}
                      >
                        <SquareIcon />
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="submit"
                      variant="default"
                      size="icon-sm-pill"
                      aria-label={label}
                      disabled={!text.trim()}
                    >
                      <ArrowUpIcon />
                    </Button>
                  )}
                </ComposerSurface.Footer>
                {draft?.error && (
                  <div role="alert" className="px-1 pb-1 text-xs text-destructive">
                    {draft.error}
                  </div>
                )}
              </ComposerSurface.Panel>
            </ComposerSurface.Frame>
          </ComposerSurface.Form>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
      <ComposerSurface.BottomInset />
    </div>
  );
}
