import { groupChatKey } from "@t3tools/contracts/groupChat";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { useId, useRef, useState } from "react";
import { XIcon } from "lucide-react";
import { useVisibleThreadShells } from "../../state/entities";
import type { ComposerPromptEditorHandle } from "../ComposerPromptEditorTiptap";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { GroupComposer } from "./GroupComposer";
import { GroupPicture } from "./GroupPicture";
import { useChatCommand, useRoomSnapshot } from "./useGroupChat";

type Props = {
  environmentId: EnvironmentId;
  source: string;
  prompt: string;
  onPrompt: (value: string) => void;
};

export function GroupShortcut({ environmentId, source, prompt, onPrompt }: Props) {
  const gt = useGT();
  const list = useId();
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const threads = useVisibleThreadShells().filter(
    (t) => t.environmentId === environmentId && t.archivedAt === null && t.group,
  );
  const groups = new Map(threads.map((t) => [t.group!.id, t.group!]));
  const value = prompt.slice("/group:".length);
  const colon = value.indexOf(":");
  const query = (colon < 0 ? value : value.slice(0, colon)).trim().toLowerCase();
  const body = colon < 0 ? "" : value.slice(colon + 1).trimStart();
  const matches = [...groups.values()].filter((g) => g.name.toLowerCase().includes(query));
  const exact = matches.filter((g) => g.name.toLowerCase() === query);
  const [chosen, setChosen] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const active = matches[highlight] ?? matches[0];
  const group = chosen
    ? groups.get(chosen)
    : colon >= 0 && exact.length === 1
      ? exact[0]
      : undefined;
  const snapshot = useRoomSnapshot(environmentId, group ? groupChatKey({ groupId: group.id }) : "");
  const enabled = snapshot.enabled;
  const run = useChatCommand(environmentId);
  const close = () => onPrompt("");
  function select(id: string) {
    const target = groups.get(id);
    if (!target) return;
    setChosen(id);
    onPrompt(`/group:${target.name}:${body}`);
  }
  const cancel = (
    <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Cancel`} onClick={close}>
      <XIcon />
    </Button>
  );
  if (enabled && group) {
    const room = { groupId: group.id };
    const members = threads.filter((t) => t.group?.id === group.id);
    return (
      <GroupComposer
        key={group.id}
        shortcut={{ source, initialText: body, close }}
        environmentId={environmentId}
        room={room}
        members={members}
        editorRef={editorRef}
        names={new Map(members.map((t) => [t.id, t.dmName ?? t.title]))}
        pinned={members.find((t) => t.id === snapshot.head?.pinnedThreadId)}
        send={async (action) => {
          if (action.type !== "post") return;
          await run({ room, action });
          toastManager.add({ type: "success", title: gt`Sent` + " · " + group.name });
          close();
        }}
      />
    );
  }
  return (
    <div className="p-2">
      <div id={list} role="listbox" className="max-h-56 overflow-y-auto">
        {enabled && matches.length ? (
          matches.map((g, i) => (
            <button
              type="button"
              role="option"
              key={g.id}
              id={list + "-" + i}
              aria-selected={g === active}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-sm hover:bg-accent aria-selected:bg-primary/10"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => select(g.id)}
            >
              <GroupPicture id={g.id} name={g.name} />
              <span className="truncate">{g.name}</span>
              <span className="ms-auto truncate text-xs text-muted-foreground">
                {threads
                  .filter((t) => t.group?.id === g.id)
                  .map((t) => t.dmName ?? t.title)
                  .join(", ")}
              </span>
            </button>
          ))
        ) : (
          <p className="p-3 text-sm text-muted-foreground">{gt`No results found.`}</p>
        )}
      </div>
      <div className="flex items-center gap-2 px-2 pt-2">
        <span className="font-mono text-sm text-muted-foreground">/group:</span>
        <Input
          autoFocus
          role="combobox"
          aria-label={gt`Group name`}
          aria-expanded={true}
          aria-controls={list}
          aria-activedescendant={active ? list + "-" + matches.indexOf(active) : undefined}
          value={value}
          onChange={(e) => {
            setHighlight(0);
            setChosen(null);
            onPrompt("/group:" + e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape" || (e.key === "Backspace" && !value)) {
              e.preventDefault();
              close();
              return;
            }
            if (!enabled || !active) return;
            if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
              e.preventDefault();
              select(active.id);
            }
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const next =
                (matches.indexOf(active) + (e.key === "ArrowUp" ? -1 : 1) + matches.length) %
                matches.length;
              setHighlight(next);
              e.currentTarget.ownerDocument
                .getElementById(list + "-" + next)
                ?.scrollIntoView({ block: "nearest" });
            }
          }}
        />
        {cancel}
      </div>
    </div>
  );
}
