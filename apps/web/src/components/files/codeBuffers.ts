import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AuthFilesystemReadScope, AuthFilesystemWriteScope } from "@t3tools/contracts";
import { normalizeLineBreaks } from "@pierre/diffs";
import { Cause } from "effect";
import { AsyncResult } from "effect/reactivity";
import { getMessages, msg } from "gt-react";
import { create } from "zustand";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { readEnvironmentScope } from "~/state/session";
import { toastManager } from "../ui/toast";
import { editKey, type EditFile } from "./codeEditDraft";
import { isCodeProjectLocked, subscribeCodeProjectLock } from "./codeProjectLock";
import { FileSaveCoordinator } from "./fileSaveCoordinator";
import {
  confirmProjectFileQueryData,
  getUnsavedProjectFileQueryData,
  setProjectFileQueryData,
} from "./projectFilesQueryState";

interface CodeBuffer {
  base: string;
  text: string;
  saving: boolean;
  failed: boolean;
}

export const useCodeBuffers = create<Record<string, CodeBuffer>>(() => ({}));

// A file owns its queue, not the mounted tab. Leaving Code can't lose an edit
// which was waiting for an agent to finish.
const queues = new Map<string, { writer: FileSaveCoordinator; unsubscribe: () => void }>();

function clearBuffer(key: string) {
  const queue = queues.get(key);
  queues.delete(key);
  queue?.unsubscribe();
  useCodeBuffers.setState(({ [key]: _discarded, ...rest }) => rest, true);
}

export function discardCodeBuffer(key: string) {
  if (!useCodeBuffers.getState()[key]?.saving) clearBuffer(key);
}

export function flushCodeBuffer(key: string) {
  queues.get(key)?.writer.flush();
}

function createQueue(target: EditFile) {
  const { environmentId, cwd, relativePath } = target;
  const key = editKey(target);
  const current = () => useCodeBuffers.getState()[key];
  const locked = () => isCodeProjectLocked(environmentId, cwd);
  const writable = () =>
    !locked() &&
    readEnvironmentScope(environmentId, AuthFilesystemReadScope) &&
    readEnvironmentScope(environmentId, AuthFilesystemWriteScope) &&
    !getUnsavedProjectFileQueryData(environmentId, cwd, relativePath);
  const unavailable = () => AsyncResult.failure(Cause.fail("File unavailable or changed"));
  const writer: FileSaveCoordinator = new FileSaveCoordinator<unknown, unknown>({
    debounceMs: 500,
    canPersist: () => queues.get(key)?.writer === writer && !locked(),
    persist: async (contents) => {
      const before = current();
      if (!before || !writable()) return unavailable();
      useCodeBuffers.setState({ [key]: { ...before, saving: true } });
      const input = { cwd, relativePath };
      const disk = await executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.readFile({ environmentId, input }),
        { refresh: true, reportFailure: false },
      );
      if (
        disk._tag !== "Success" ||
        disk.value.truncated ||
        disk.value.readOnly ||
        disk.value.exists === false ||
        disk.value.contents !== before.base ||
        !writable()
      )
        return unavailable();
      return runAtomCommand(
        appAtomRegistry,
        projectEnvironment.writeFile,
        { environmentId, input: { ...input, contents } },
        { reportFailure: false },
      );
    },
    onConfirmed: (contents) => {
      const latest = current();
      if (!latest) return;
      if (!getUnsavedProjectFileQueryData(environmentId, cwd, relativePath)) {
        setProjectFileQueryData(environmentId, cwd, relativePath, contents);
        confirmProjectFileQueryData(environmentId, cwd, relativePath, contents);
      }
      if (latest.text === contents) clearBuffer(key);
      else
        useCodeBuffers.setState({
          [key]: { ...latest, base: contents, saving: false, failed: false },
        });
    },
    onPendingChange: () => {},
    onFailed: () => {
      const latest = current();
      if (!latest) return;
      const failed = !locked();
      useCodeBuffers.setState({ [key]: { ...latest, saving: false, failed } });
      if (failed && !latest.failed)
        void getMessages().then((m) => {
          if (!current()?.failed) return;
          toastManager.add({
            type: "error",
            title: m(msg("Could not save file")),
            description: m(
              msg("The file changed or is unavailable. Your edits are still in this tab."),
            ),
          });
        });
    },
  });
  const unsubscribe = subscribeCodeProjectLock(environmentId, cwd, () => {
    if (!locked()) writer.flush();
  });
  return { writer, unsubscribe };
}

export function updateCodeBuffer(target: EditFile, original: string, text: string) {
  const key = editKey(target);
  const buffer = useCodeBuffers.getState()[key];
  const base = buffer?.base ?? original;
  if (!buffer?.saving && normalizeLineBreaks(base) === normalizeLineBreaks(text)) {
    if (buffer) clearBuffer(key);
    return;
  }
  const queue = queues.get(key) ?? createQueue(target);
  queues.set(key, queue);
  useCodeBuffers.setState({
    [key]: { base, text, saving: buffer?.saving ?? false, failed: buffer?.failed ?? false },
  });
  queue.writer.change(text);
}
