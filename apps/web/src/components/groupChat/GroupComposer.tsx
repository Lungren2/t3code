import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  GROUP_CHAT_MESSAGE_MAX_CHARS,
  GROUP_CHAT_MAX_INLINE_MENTIONS,
  type EnvironmentId,
  type GroupChatRoom,
  type GroupChatInput,
  type GroupChatMessage,
  type ThreadId,
  groupChatKey,
} from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { isInsideMarkdownCode } from "@t3tools/shared/composerContextReferences";
import { T, useGT, useMessages } from "gt-react";
import { SquarePenIcon } from "lucide-react";
import { useId, useState, type RefObject } from "react";
import { create } from "zustand";
import { cn, randomUUID } from "../../lib/utils";
import { projectColor } from "../../projectIdentity";
import { projectIconColorClassName } from "../../projectIconColors";
import {
  collapseExpandedComposerCursor,
  composerSubmissionIntentForKey,
  detectComposerTrigger,
} from "../../composer-logic";
import { useClientSettings } from "../../hooks/useSettings";
import { useSoftwareKeyboardOpen } from "../../hooks/useSoftwareKeyboardOpen";
import { useTheme } from "../../hooks/useTheme";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { EMPTY_COMPOSER_CONTEXT_RECORDS } from "../composerContextPresentation";
import {
  ComposerInlineReferences,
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
import {
  type MemberDraft,
  newMemberDraft,
  MemberSource,
  MemberModel,
  useStartGroupMember,
} from "./NewGroupMember";
import { ReplyPreview } from "./ReplyPreview";
import {
  GROUP_MENTION_KIND,
  insertGroupMention,
  resolveGroupMentions,
  type MentionTargets,
} from "./inlineMentions";

interface Draft {
  text: string;
  targets: MentionTargets;
  member?: MemberDraft | undefined;
  reply?: { room: GroupChatRoom; message: GroupChatMessage } | undefined;
}
const blank: Draft = { text: "", targets: new Map() };
const drafts = create<Record<string, Draft | undefined>>(() => ({}));
function draftKey(environmentId: EnvironmentId, room: GroupChatRoom) {
  return JSON.stringify([environmentId, groupChatKey(room)]);
}
export function replyIn(environmentId: EnvironmentId, room: GroupChatRoom, reply: Draft["reply"]) {
  const key = draftKey(environmentId, room);
  drafts.setState((s) => {
    const draft = s[key] ?? blank;
    return {
      [key]: { ...draft, text: draft.member?.returnText ?? draft.text, member: undefined, reply },
    };
  });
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
  const { reply, text, targets, member } = draft;
  const post = resolveGroupMentions(text.trim(), targets, names);
  const hasMentions = post.inlineMentions.length > 0;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const group = "groupId" in room ? members[0]?.group : null;
  const startMember = useStartGroupMember();
  const template = member && members.find((t) => t.id === member.source);
  const canCreate = !!group && !member && !reply && !hasMentions;
  const listId = useId();
  const position = Math.min(cursor ?? text.length, text.length);
  const lengthWarning = getComposerLengthWarning(post.text.length, GROUP_CHAT_MESSAGE_MAX_CHARS, m);
  const canSend = !busy && !lengthWarning && !!post.text && (!member || (!!template && !!group));
  const prefix = text.slice(0, position);
  const trigger =
    !dismissed && canCreate && text.startsWith("/") ? detectComposerTrigger(text, position) : null;
  const command =
    trigger?.kind === "slash-command" &&
    trigger.rangeStart === 0 &&
    "member".startsWith(trigger.query.toLowerCase())
      ? trigger
      : null;
  const query =
    dismissed || member || post.inlineMentions.length >= GROUP_CHAT_MAX_INLINE_MENTIONS
      ? null
      : prefix.match(/(?:^|\s)@([^@\n]*)$/u);
  const match = query && !isInsideMarkdownCode(text, position) ? query : null;
  const items: ComposerCommandItem[] = match
    ? Array.from(names)
        .filter(
          ([id, title]) =>
            (post.recipients.size < 8 || post.recipients.has(id)) &&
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
  if (group && match && "all".startsWith(match[1]?.toLowerCase() ?? "")) {
    items.unshift({
      id: "@all",
      type: "action",
      label: "@all",
      description: gt`Notify everyone (${{ count: names.size }})`,
    });
  }
  if (command)
    items.push({
      id: "/member",
      type: "action",
      label: "/member",
      description: gt`New member from prompt`,
    });
  const active = items.find((item) => item.id === selected) ?? items[0];

  const edit = (change: Partial<Draft>) => {
    setSelected(null);
    setDismissed(false);
    setError(null);
    drafts.setState({ [key]: { ...draft, ...change } });
  };
  const beginMember = (prompt: string, returnText: string) => {
    if (!canCreate || !members[0]) return;
    edit({ member: newMemberDraft(members[0], returnText), text: prompt });
    setCursor(prompt.length);
    editorRef.current?.focus();
  };
  const cancelMember = () => {
    if (!member || busy) return;
    edit({ member: undefined, text: member.returnText });
    setCursor(member.returnText.length);
    editorRef.current?.focus();
  };
  const mention = (source: string, end: number, threadId: ThreadId | null) => {
    const contextId = randomUUID();
    const label = threadId === null ? "@all" : `@${names.get(threadId) ?? threadId}`;
    const start = source.lastIndexOf("@", end - 1);
    const inserted = insertGroupMention(source, start, end, contextId, label);
    edit({ text: inserted.text, targets: new Map(targets).set(contextId, threadId) });
    setCursor(inserted.cursor);
    editorRef.current?.focus();
  };
  const select = (item: ComposerCommandItem) => {
    if (item.type === "action" && item.id === "/member" && command) {
      beginMember(text.slice(command.rangeEnd).trimStart(), "");
      return;
    }
    if (!match || (item.type !== "thread" && item.type !== "action")) return;
    mention(text, position, item.type === "thread" ? item.thread.threadId : null);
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
      select(active);
      return;
    }
    if (!member && group && /^\/member(?:\s|$)/iu.test(text)) {
      if (canCreate) beginMember(text.slice(7).trimStart(), "");
      else setError(gt`Clear the reply and mentions before starting a thread.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (member) {
        if (!template || !group) return;
        const failure = await startMember(group, template, member, text.trim());
        if (failure) {
          setError(failure);
          return;
        }
      } else {
        await send({
          type: "post",
          id: randomUUID(),
          text: post.text,
          mentions: post.all ? "all" : [...post.recipients],
          ...(hasMentions ? { inlineMentions: post.inlineMentions } : {}),
          ...(reply ? { reply: { id: reply.message.id, room: reply.room } } : {}),
        });
      }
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
        select(active);
        return true;
      }
    }
    if (member && key === "Escape") {
      cancelMember();
      return true;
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
  const changeMember = (next: MemberDraft) => edit({ member: next });
  const memberSource = member ? (
    <MemberSource draft={member} busy={busy} members={members} change={changeMember} />
  ) : hasMentions ? (
    <span className="text-xs text-muted-foreground">
      {post.all ? (
        gt`Notify everyone (${{ count: names.size }})`
      ) : (
        <T>Notifies now · can start a turn</T>
      )}
    </span>
  ) : null;
  const inlineReferences = {
    render: (kind: string, contextId: string) => {
      const threadId = targets.get(contextId);
      if (kind !== GROUP_MENTION_KIND || threadId === undefined) return null;
      return (
        <span
          contentEditable={false}
          className={cn(
            "max-w-64 truncate rounded-md bg-foreground/5 px-1 font-medium",
            threadId === null
              ? "text-info-foreground"
              : projectIconColorClassName(projectColor(threadId)),
          )}
        >
          {threadId === null ? "@all" : `@${names.get(threadId) ?? threadId}`}
        </span>
      );
    },
    clipboardText: (value: string) => resolveGroupMentions(value, targets, names).text,
  };
  const controls =
    member && template ? (
      <MemberModel draft={member} busy={busy} template={template} change={changeMember} />
    ) : canCreate ? (
      <ComposerControl
        title={gt`New member from prompt`}
        aria-label={gt`New member from prompt`}
        disabled={busy || !!lengthWarning}
        onClick={() =>
          beginMember(
            text.replace(/^\/member(?:\s|$)/iu, ""),
            text.startsWith("/member") ? "" : text,
          )
        }
      >
        <ComposerControlIcon icon={SquarePenIcon} />
        <span data-composer-control-label="" className="@max-[300px]/composer-surface:hidden">
          {"/member"}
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
            {(reply || member) && (
              <ComposerBanner.Dock>
                <ComposerBanner.Column>
                  <ComposerBanner.Attachment>
                    <ComposerBanner.Root variant="info">
                      <ComposerBanner.Row>
                        {member && (
                          <ComposerBanner.Icon>
                            <SquarePenIcon />
                          </ComposerBanner.Icon>
                        )}
                        <ComposerBanner.Content>
                          {member ? (
                            <>
                              <strong>
                                <T>New member</T>
                              </strong>
                              <ComposerBanner.Separator />
                              <span className="truncate">
                                <T>First message goes to the new thread only</T>
                              </span>
                            </>
                          ) : (
                            reply && <ReplyPreview message={reply.message} names={names} />
                          )}
                        </ComposerBanner.Content>
                        <ComposerBanner.Actions>
                          <ComposerBanner.Dismiss
                            type="button"
                            aria-label={member ? gt`Cancel` : gt`Cancel reply`}
                            disabled={busy}
                            onClick={member ? cancelMember : () => edit({ reply: undefined })}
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
                      listLabel={command ? gt`Commands` : gt`Mention a thread to notify it now`}
                      items={items}
                      resolvedTheme={resolvedTheme}
                      isLoading={false}
                      triggerKind={command ? "slash-command" : null}
                      activeItemId={active?.id ?? null}
                      onHighlightedItemChange={setSelected}
                      onSelect={select}
                    />
                  </DeferredComposerCommandMenuLayer>
                  <ComposerInlineReferences value={inlineReferences}>
                    <ComposerPromptEditorTiptap
                      editorRef={editorRef}
                      draftKey={key}
                      value={text}
                      cursor={collapseExpandedComposerCursor(text, position)}
                      contextRecords={EMPTY_COMPOSER_CONTEXT_RECORDS}
                      skills={[]}
                      richTextEnabled={richText}
                      disabled={busy}
                      ariaLabel={member ? gt`First message` : gt`Message`}
                      placeholder={
                        member ? gt`What should this thread work on?` : gt`Message · @ to notify`
                      }
                      suggestionListId={listId}
                      activeSuggestionId={
                        active ? composerSuggestionOptionId(listId, active.id) : undefined
                      }
                      onChange={(value, _cursor, expanded, _adjacent, _ids, changed) => {
                        if (changed && canCreate && /^\/member\s/iu.test(value)) {
                          beginMember(value.slice(7).trimStart(), "");
                          return;
                        }
                        const before = value.slice(0, expanded);
                        if (
                          changed &&
                          group &&
                          match?.[1]?.toLowerCase() === "all" &&
                          before === prefix + " "
                        ) {
                          mention(value, expanded, null);
                          return;
                        }
                        setCursor(expanded);
                        if (changed) edit({ text: value });
                      }}
                      onCommandKeyDown={commandKey}
                      onPaste={() => undefined}
                    />
                  </ComposerInlineReferences>
                </ComposerSurface.Body>
                <ComposerPromptLengthValidation message={lengthWarning ?? error} />
                <ComposerSurface.Footer leading={memberSource} controls={controls}>
                  <ComposerSendButton
                    label={member ? gt`Start thread` : gt`Send message`}
                    busy={busy}
                    disabled={!canSend}
                  />
                </ComposerSurface.Footer>
              </ComposerSurface.Panel>
            </ComposerSurface.Frame>
          </ComposerSurface.Form>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
      <ComposerSurface.BottomInset />
    </div>
  );
}
