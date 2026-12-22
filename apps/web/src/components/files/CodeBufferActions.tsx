import { useGT } from "gt-react";
import { RefreshCwIcon, Undo2Icon, WrapTextIcon } from "lucide-react";
import { useEffect, useEffectEvent } from "react";
import { createPortal } from "react-dom";
import { ensureLocalApi } from "~/localApi";
import { discardCodeBuffer, flushCodeBuffer, useCodeBuffers } from "./codeBuffers";
import { clearCodeEdit, editKey, type EditFile } from "./codeEditDraft";
import { FileSurfaceAction } from "./fileSurfaceChrome";
export function CodeBufferActions(
  props: EditFile & {
    host: HTMLDivElement | null;
    wordWrap: boolean;
    toggleWrap: () => void;
  },
) {
  const gt = useGT();
  const { relativePath, host, wordWrap } = props;
  const key = editKey(props);
  const buffer = useCodeBuffers((state) => state[key]);
  const discard = async () => {
    if (!buffer || buffer.saving) return;
    if (
      (await ensureLocalApi().dialogs.confirm(
        gt`Discard unsaved changes to ${{ relativePath }}?`,
      )) &&
      useCodeBuffers.getState()[key] === buffer
    ) {
      clearCodeEdit(key);
      discardCodeBuffer(key);
    }
  };
  const onSave = useEffectEvent(() => flushCodeBuffer(key));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- intercept the window save shortcut only while this Code file is mounted.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== "s" ||
        event.isComposing ||
        event.defaultPrevented
      )
        return;
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      void onSave();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const actions = (
    <>
      <FileSurfaceAction
        label={wordWrap ? gt`Disable word wrap` : gt`Enable word wrap`}
        pressed={wordWrap}
        onPress={props.toggleWrap}
      >
        <WrapTextIcon className="size-3.5" />
      </FileSurfaceAction>
      {buffer?.failed && (
        <FileSurfaceAction
          label={gt`Discard changes`}
          disabled={buffer.saving}
          onPress={() => void discard()}
        >
          <Undo2Icon className="size-3.5" />
        </FileSurfaceAction>
      )}
      {buffer?.failed && (
        <FileSurfaceAction
          label={gt`Retry`}
          disabled={buffer.saving}
          onPress={() => flushCodeBuffer(key)}
        >
          <RefreshCwIcon className="size-3.5" />
        </FileSurfaceAction>
      )}
    </>
  );
  return host ? createPortal(actions, host) : <div className="flex justify-end">{actions}</div>;
}
