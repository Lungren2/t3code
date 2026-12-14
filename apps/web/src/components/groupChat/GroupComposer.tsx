import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  GROUP_CHAT_MESSAGE_MAX_CHARS,
  type EnvironmentId,
  type GroupChatRoom,
  type GroupChatInput,
  type GroupChatMessage,
  type ThreadId,
  groupChatKey,
} from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { T, useGT, useMessages } from "gt-react";
import { AtSignIcon, ReplyIcon, SmileIcon, SquarePenIcon, XIcon } from "lucide-react";
import { useId, useState, type RefObject } from "react";
import { create } from "zustand";
import { randomUUID } from "../../lib/utils";
import {
  collapseExpandedComposerCursor,
  composerSubmissionIntentForKey,
} from "../../composer-logic";
import { useClientSettings } from "../../hooks/useSettings";
import { useSoftwareKeyboardOpen } from "../../hooks/useSoftwareKeyboardOpen";
import { useTheme } from "../../hooks/useTheme";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { EMPTY_COMPOSER_CONTEXT_RECORDS } from "../composerContextPresentation";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";
import { ComposerBanner } from "../chat/ComposerBanner";
import {
  ComposerCommandMenu,
  composerSuggestionOptionId,
  type ComposerCommandItem,
} from "../chat/ComposerCommandMenu";
import { DeferredComposerCommandMenuLayer } from "../chat/ComposerCommandMenuLayer";
import { ComposerControl, ComposerControlIcon } from "../chat/ComposerControl";
import { ComposerSendButton } from "../chat/ComposerPrimaryActions";
import { ComposerPromptLengthValidation } from "../chat/ComposerPromptLengthValidation";
import { ComposerSurface } from "../chat/ComposerSurface";
import { getComposerLengthWarning } from "../chat/composerSubmission";
import { NewGroupMember } from "./NewGroupMember";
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
  members,
  editorRef,
}: {
  environmentId: EnvironmentId;
  room: GroupChatRoom;
  names: ReadonlyMap<ThreadId, string>;
  members: readonly EnvironmentThreadShell[];
  editorRef: RefObject<ComposerPromptEditorHandle | null>;
  send: (action: GroupChatInput["action"]) => Promise<void>;
}) {
  const gt = useGT(),
    m = useMessages();
  const { resolvedTheme } = useTheme();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const sendShortcut = useClientSettings((s) => s.sendShortcut);
  const richText = useClientSettings((s) => s.composerRichTextEnabled);
  const isSoftwareKeyboardOpen = useSoftwareKeyboardOpen();
  const key = draftKey(environmentId, room);
  const draft = drafts((s) => s[key] ?? blank);
  const { reply, text, mentions } = draft;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const [creating, setCreating] = useState<Draft | null>(null);
  const group = "groupId" in room ? members[0]?.group : null;
  const listId = useId();
  const position = Math.min(cursor ?? text.length, text.length);
  const lengthWarning = getComposerLengthWarning(
    text.trim().length,
    GROUP_CHAT_MESSAGE_MAX_CHARS,
    m,
  );
  const canSend =
    !busy && !lengthWarning && mentions.length <= 8 && (mentions.length > 0 || text.trim() !== "");
  const prefix = text.slice(0, position);
  const match = dismissed || mentions.length >= 8 ? null : prefix.match(/(?:^|\s)@([^@\n]*)$/u);
  const items: ComposerCommandItem[] = match
    ? Array.from(names)
        .filter(
          ([id, title]) =>
            !mentions.includes(id) &&
            title.toLocaleLowerCase().includes((match[1] ?? "").toLocaleLowerCase()),
        )
        .slice(0, 10)
        .map(([id, title], _, matches) => ({
          id,
          type: "thread",
          thread: scopeThreadRef(environmentId, id),
          label: title,
          description: matches.some(([other, name]) => other !== id && name === title)
            ? id.slice(-5)
            : "",
        }))
    : [];
  const active = items.find((item) => item.id === selected) ?? items[0];

  const edit = (change: Partial<Draft>) => {
    setSelected(null);
    setDismissed(false);
    setError(null);
    drafts.setState({ [key]: { ...draft, ...change } });
  };
  const insert = (value: string) => {
    const { start, end } = editorRef.current?.readSelectionRange() ?? {
      start: position,
      end: position,
    };
    edit({ text: text.slice(0, start) + value + text.slice(end) });
    setCursor(start + value.length);
    editorRef.current?.focus();
  };
  const mention = (item: ComposerCommandItem) => {
    if (!match || item.type !== "thread") return;
    const start = prefix.lastIndexOf("@");
    edit({
      text: text.slice(0, start) + text.slice(position),
      mentions: [...mentions, item.thread.threadId],
    });
    setCursor(start);
    editorRef.current?.focus();
  };
  const clear = (sent: Draft) => {
    if (drafts.getState()[key] !== sent) return;
    drafts.setState({ [key]: undefined });
    setCursor(null);
    setSelected(null);
    setDismissed(false);
  };
  const submit = async () => {
    if (!canSend) return;
    if (active) {
      mention(active);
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
      clear(draft);
    } catch (cause) {
      setError(thrownErrorMessage(cause, m) ?? gt`Message not sent.`);
    } finally {
      setBusy(false);
      editorRef.current?.focus();
    }
  };
  const commandKey = (key: string, event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return false;
    if (active) {
      if (key === "Escape") {
        setDismissed(true);
        return true;
      }
      if (key === "ArrowUp" || key === "ArrowDown") {
        const next =
          (items.indexOf(active) + (key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
        setSelected(items[next]!.id);
        return true;
      }
      if ((key === "Tab" || key === "Enter") && !event.shiftKey) {
        mention(active);
        return true;
      }
    }
    if (
      composerSubmissionIntentForKey({
        event,
        keybindings,
        context: {},
        isSoftwareKeyboardOpen,
        isDraftThread: false,
        sendShortcut,
        prompt: text,
      }) !== "foreground"
    )
      return false;
    void submit();
    return true;
  };
  const tools = (
    <div className="flex items-center">
      <Menu>
        <MenuTrigger
          render={<ComposerControl type="button" disabled={busy} aria-label={gt`Insert emoji`} />}
        >
          <ComposerControlIcon icon={SmileIcon} />
        </MenuTrigger>
        <MenuPopup align="start" className="grid grid-cols-5">
          {quickEmoji.map((e) => (
            <MenuItem key={e} onClick={() => insert(e)}>
              {e}
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
      <ComposerControl
        aria-label={gt`Mention a thread`}
        title={gt`Mention a thread to notify it now`}
        disabled={busy || mentions.length >= 8 || !names.size}
        onClick={() => insert(prefix && !/\s$/.test(prefix) ? " @" : "@")}
      >
        <ComposerControlIcon icon={AtSignIcon} />
      </ComposerControl>
    </div>
  );
  const createMember = group ? (
    <ComposerControl
      title={gt`New member from prompt`}
      aria-label={gt`New member from prompt`}
      disabled={busy || !!lengthWarning}
      onClick={() => setCreating(draft)}
    >
      <ComposerControlIcon icon={SquarePenIcon} />
      <span data-composer-control-label="" className="@max-[300px]/composer-surface:hidden">
        <T>New member</T>
      </span>
    </ComposerControl>
  ) : null;
  return (
    <div className="chat-composer-lane w-full shrink-0 pt-2">
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <ComposerSurface.Form
            id="group-message"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            {reply && (
              <ComposerBanner.Dock>
                <ComposerBanner.Column>
                  <ComposerBanner.Attachment>
                    <ComposerBanner.Root variant="info">
                      <ComposerBanner.Row>
                        <ComposerBanner.Icon>
                          <ReplyIcon />
                        </ComposerBanner.Icon>
                        <ComposerBanner.Content>
                          <strong>
                            {reply.message.author.threadId ? reply.message.author.title : gt`You`}
                          </strong>
                          <ComposerBanner.Separator />
                          <span className="truncate">{reply.message.text}</span>
                        </ComposerBanner.Content>
                        <ComposerBanner.Actions>
                          <ComposerBanner.Dismiss
                            type="button"
                            aria-label={gt`Cancel reply`}
                            onClick={() => edit({ reply: undefined })}
                          />
                        </ComposerBanner.Actions>
                      </ComposerBanner.Row>
                    </ComposerBanner.Root>
                  </ComposerBanner.Attachment>
                </ComposerBanner.Column>
              </ComposerBanner.Dock>
            )}
            <ComposerSurface.Frame>
              <ComposerSurface.Panel>
                <ComposerSurface.Body ref={setAnchor}>
                  <DeferredComposerCommandMenuLayer open={items.length > 0} anchor={anchor}>
                    <ComposerCommandMenu
                      listId={listId}
                      listLabel={gt`Mention a thread to notify it now`}
                      items={items}
                      resolvedTheme={resolvedTheme}
                      isLoading={false}
                      triggerKind={null}
                      activeItemId={active?.id ?? null}
                      onHighlightedItemChange={setSelected}
                      onSelect={mention}
                    />
                  </DeferredComposerCommandMenuLayer>
                  {mentions.length > 0 && (
                    <div className="mb-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                      {mentions.map((id) => (
                        <ComposerControl
                          size="xs"
                          key={id}
                          className="max-w-full bg-accent"
                          onClick={() => edit({ mentions: mentions.filter((x) => x !== id) })}
                        >
                          <span className="truncate">@{names.get(id) ?? id}</span>
                          <ComposerControlIcon size="xs" icon={XIcon} />
                        </ComposerControl>
                      ))}
                      <T>Notifies now · can start a turn</T>
                    </div>
                  )}
                  <ComposerPromptEditorTiptap
                    editorRef={editorRef}
                    draftKey={key}
                    value={text}
                    cursor={collapseExpandedComposerCursor(text, position)}
                    contextRecords={EMPTY_COMPOSER_CONTEXT_RECORDS}
                    skills={[]}
                    richTextEnabled={richText}
                    disabled={busy}
                    ariaLabel={gt`Message`}
                    placeholder={gt`Message · @ to notify`}
                    suggestionListId={listId}
                    activeSuggestionId={
                      active ? composerSuggestionOptionId(listId, active.id) : undefined
                    }
                    onChange={(value, _cursor, expanded, _adjacent, _ids, changed) => {
                      setCursor(expanded);
                      if (changed) edit({ text: value });
                    }}
                    onCommandKeyDown={commandKey}
                    onPaste={() => undefined}
                  />
                </ComposerSurface.Body>
                <ComposerPromptLengthValidation message={lengthWarning ?? error} />
                <ComposerSurface.Footer leading={tools} controls={createMember}>
                  <ComposerSendButton label={gt`Send message`} busy={busy} disabled={!canSend} />
                </ComposerSurface.Footer>
              </ComposerSurface.Panel>
            </ComposerSurface.Frame>
          </ComposerSurface.Form>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
      <ComposerSurface.BottomInset />
      {creating && group && (
        <NewGroupMember
          group={group}
          members={members}
          initialPrompt={creating.reply || creating.mentions.length ? "" : creating.text.trim()}
          onStarted={(prompt) => {
            if (!creating.reply && !creating.mentions.length && prompt === creating.text.trim())
              clear(creating);
          }}
          close={() => setCreating(null)}
        />
      )}
    </div>
  );
}
