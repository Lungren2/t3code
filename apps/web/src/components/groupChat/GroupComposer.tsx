import {
  type EnvironmentId,
  type GroupChatRoom,
  type GroupChatInput,
  type GroupChatMessage,
  type ThreadId,
  groupChatKey,
} from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { T, useGT, useMessages } from "gt-react";
import { AtSignIcon, ArrowUpIcon, SmileIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { create } from "zustand";
import { randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";
import { quickEmoji } from "./ConversationMessage";

interface Draft {
  text: string;
  mentions: readonly ThreadId[];
  reply?: { room: GroupChatRoom; message: GroupChatMessage } | undefined;
}
const blank: Draft = { text: "", mentions: [] };
const drafts = create<Record<string, Draft | undefined>>(() => ({}));
function draftKey(environmentId: EnvironmentId, room: GroupChatRoom) {
  return JSON.stringify([environmentId, groupChatKey(room)]);
}
export function replyIn(environmentId: EnvironmentId, room: GroupChatRoom, reply: Draft["reply"]) {
  const key = draftKey(environmentId, room);
  drafts.setState((s) => ({ [key]: { ...(s[key] ?? blank), reply } }));
}

export function GroupComposer({
  environmentId,
  room,
  names,
  send,
}: {
  environmentId: EnvironmentId;
  room: GroupChatRoom;
  names: ReadonlyMap<ThreadId, string>;
  send: (action: GroupChatInput["action"]) => Promise<void>;
}) {
  const gt = useGT(),
    m = useMessages();
  const ref = useRef<HTMLTextAreaElement>(null);
  const key = draftKey(environmentId, room);
  const draft = drafts((s) => s[key] ?? blank);
  const { reply, text, mentions } = draft;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const canSend = !busy && mentions.length <= 8 && (mentions.length > 0 || text.trim() !== "");
  const match = dismissed || mentions.length >= 8 ? null : text.match(/(?:^|\s)@([^@\n]*)$/u);
  const matches = match
    ? Array.from(names)
        .filter(
          ([id, title]) =>
            !mentions.includes(id) &&
            title.toLocaleLowerCase().includes((match[1] ?? "").toLocaleLowerCase()),
        )
        .slice(0, 10)
    : [];
  const edit = (change: Partial<Draft>) => {
    setSelected(0);
    setDismissed(false);
    setError(null);
    drafts.setState({ [key]: { ...draft, ...change } });
  };
  const mention = (id: ThreadId) => {
    edit({ text: text.slice(0, text.lastIndexOf("@")), mentions: [...mentions, id] });
    ref.current?.focus();
  };
  const submit = async () => {
    if (!canSend) return;
    if (matches.length > 0 && matches[selected]) {
      mention(matches[selected][0]);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await send({
        type: "post",
        id: randomUUID(),
        text: text.trim(),
        mentions,
        ...(reply ? { reply: { id: reply.message.id, room: reply.room } } : {}),
      });
      if (drafts.getState()[key] === draft) drafts.setState({ [key]: undefined });
    } catch (cause) {
      setError(thrownErrorMessage(cause, m) ?? gt`Message not sent.`);
    } finally {
      setBusy(false);
      ref.current?.focus();
    }
  };
  return (
    <div className="relative mx-auto w-full max-w-3xl shrink-0 px-3 pb-4 pt-2 sm:px-6">
      {matches.length > 0 && (
        <div className="absolute inset-x-4 bottom-full z-10 max-h-60 overflow-y-auto overscroll-contain rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg">
          <p className="px-2 py-1 text-xs text-muted-foreground">
            <T>Mention a thread to notify it now</T>
          </p>
          {matches.map(([id, title], n) => (
            <button
              key={id}
              type="button"
              onClick={() => mention(id)}
              aria-pressed={n === selected}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-start text-sm hover:bg-accent aria-pressed:bg-accent"
            >
              <AtSignIcon className="size-4" />
              <span className="truncate">{title}</span>
              <span className="ms-auto text-xs text-muted-foreground">{id.slice(-5)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="rounded-2xl border border-border bg-background p-1.5 shadow-sm focus-within:border-ring/50">
        {reply && (
          <div className="mb-1 flex items-center gap-2 rounded-lg border-s-2 border-info bg-muted px-3 py-1.5 text-xs">
            <div className="min-w-0 flex-1">
              <b className="block truncate">
                {reply.message.author.threadId ? reply.message.author.title : gt`You`}
              </b>
              <span className="block truncate text-muted-foreground">{reply.message.text}</span>
            </div>
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Cancel reply`}
              onClick={() => edit({ reply: undefined })}
            >
              <XIcon />
            </Button>
          </div>
        )}
        {mentions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 p-1">
            {mentions.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => edit({ mentions: mentions.filter((x) => x !== id) })}
                className="flex max-w-full cursor-pointer items-center gap-1 rounded-full bg-info/10 px-2 py-1 text-xs text-info-foreground"
              >
                <span className="truncate">@{names.get(id) ?? id}</span>
                <XIcon className="size-3" />
              </button>
            ))}
            <span className="ms-1 text-xs text-muted-foreground">
              <T>Notifies now · can start a turn</T>
            </span>
          </div>
        )}
        <div className="flex items-end gap-1">
          <Menu>
            <MenuTrigger
              render={<Button size="icon" variant="ghost-muted" aria-label={gt`Insert emoji`} />}
            >
              <SmileIcon />
            </MenuTrigger>
            <MenuPopup align="start" className="grid grid-cols-5">
              {quickEmoji.map((e) => (
                <MenuItem
                  key={e}
                  onClick={() => {
                    edit({ text: text + e });
                    ref.current?.focus();
                  }}
                >
                  {e}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
          <textarea
            id="group-message"
            ref={ref}
            rows={1}
            dir="auto"
            maxLength={8000}
            disabled={busy}
            value={text}
            onChange={(e) => edit({ text: e.target.value })}
            className="max-h-44 min-h-9 flex-1 resize-none bg-transparent py-2 text-sm leading-5 wrap-anywhere outline-none [field-sizing:content]"
            aria-label={gt`Message`}
            placeholder={gt`Message · @ to notify`}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (matches.length && e.key === "Escape") {
                e.preventDefault();
                setDismissed(true);
                return;
              }
              if (matches.length && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                e.preventDefault();
                setSelected(
                  (selected + (e.key === "ArrowUp" ? -1 : 1) + matches.length) % matches.length,
                );
                return;
              }
              if (
                (e.key === "Enter" && !e.shiftKey) ||
                (matches.length && e.key === "Tab" && !e.shiftKey)
              ) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          <Button
            size="icon"
            variant="ghost-muted"
            aria-label={gt`Mention a thread`}
            disabled={busy || mentions.length >= 8 || !names.size}
            onClick={() => {
              edit({ text: text + (text && !/\s$/.test(text) ? " @" : "@") });
              ref.current?.focus();
            }}
          >
            <AtSignIcon />
          </Button>
          <Button
            size="icon"
            aria-label={gt`Send message`}
            disabled={!canSend}
            onClick={() => void submit()}
          >
            <ArrowUpIcon />
          </Button>
        </div>
      </div>
      {error && (
        <div className="p-1 text-sm text-destructive-foreground" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
